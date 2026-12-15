from __future__ import annotations

import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

import app.database as database
from app.database import get_db, init_db
from app.routers import materialized_views
from app.scanner import pg_deps, prober, runner
from app.scanner.report_source_identities import reconcile_report_postgres_identities
from app.scanner.tmdl_parser import SourceInfo, _parse_m_expression, resolve_parameters
from app.source_identity import (
    exact_identity_rows,
    normalize_server,
    postgres_server_identity,
    upsert_postgres_identity,
)


NOW = "2026-08-27T12:00:00+00:00"


def test_postgres_server_identity_keeps_non_default_ports_distinct():
    assert postgres_server_identity("DB.INTERNAL:5432") == "db.internal"
    assert postgres_server_identity("db.internal") == "db.internal"
    assert postgres_server_identity("DB.INTERNAL", 5433) == "db.internal:5433"
    assert postgres_server_identity("db.internal:5433") == "db.internal:5433"
    assert postgres_server_identity("db.internal:5433") != postgres_server_identity(
        "db.internal:5434"
    )


@pytest.mark.parametrize(
    "value",
    ["db.internal:abc", "db.internal:99999", "db.internal:", "[::1]:abc"],
)
def test_postgres_server_identity_rejects_invalid_explicit_ports(value):
    assert postgres_server_identity(value) == ""


@pytest.mark.parametrize("port", ["abc", 0, 65536])
def test_postgres_server_identity_rejects_invalid_separate_ports(port):
    assert postgres_server_identity("db.internal", port) == ""


@pytest.mark.parametrize(
    ("value", "port", "expected"),
    [
        ("[::1]", None, "[::1]"),
        ("[::1]:5432", None, "[::1]"),
        ("::1", None, "[::1]"),
        ("::1", 5433, "[::1]:5433"),
        ("postgresql://[2001:db8::10]:5433/warehouse", None, "[2001:db8::10]:5433"),
    ],
)
def test_postgres_ipv6_server_identity_is_canonical_and_idempotent(
    value,
    port,
    expected,
):
    identity = postgres_server_identity(value, port)

    assert identity == expected
    assert normalize_server(identity) == expected
    assert postgres_server_identity(identity) == expected


@pytest.fixture()
def identity_db(monkeypatch):
    with tempfile.TemporaryDirectory() as temp_dir:
        db_path = str(Path(temp_dir) / "governance.db")
        monkeypatch.setattr(database, "DB_PATH", db_path)
        init_db()
        yield db_path


def _source(db, source_id: int, name: str, *, schedule: str | None = None) -> None:
    db.execute(
        """INSERT INTO sources
               (id, name, type, connection_info, discovered_by, archived,
                refresh_schedule, created_at, updated_at)
           VALUES (?, ?, 'postgresql', ?, 'test', 0, ?, ?, ?)""",
        (source_id, name, name, schedule, NOW, NOW),
    )


def _identity(
    db,
    source_id: int,
    *,
    database_name: str,
    relation: str = "orders",
    kind: str = "table",
) -> None:
    result = upsert_postgres_identity(
        db,
        source_id=source_id,
        server="db.internal",
        database=database_name,
        schema="sales",
        relation=relation,
        relation_kind=kind,
        verified_at=NOW,
    )
    assert result["status"] in {"claimed", "refreshed"}


def test_source_resolution_ignores_fuzzy_labels_and_is_database_aware(identity_db):
    with get_db() as db:
        _source(db, 1, "sales.orders")
        _source(db, 2, "staging sales.orders")
        _identity(db, 2, database_name="staging")

        resolved = pg_deps._find_or_create_source(
            db,
            server="DB.INTERNAL:5432",
            database="warehouse",
            schema="sales",
            table="orders",
            now=NOW,
        )
        resolved_again = pg_deps._find_or_create_source(
            db,
            server="db.internal",
            database="warehouse",
            schema="sales",
            table="orders",
            now=NOW,
        )

        assert resolved == resolved_again
        assert resolved not in {1, 2}
        assert db.execute("SELECT COUNT(*) FROM sources").fetchone()[0] == 3
        assert len(
            exact_identity_rows(
                db,
                server="db.internal",
                database="warehouse",
                schema="sales",
                relation="orders",
            )
        ) == 1
        staging = db.execute(
            "SELECT database_name FROM source_postgres_identities WHERE source_id=2"
        ).fetchone()
        assert staging["database_name"] == "staging"


def test_source_resolution_fails_on_ambiguous_exact_identity(identity_db):
    with get_db() as db:
        _source(db, 1, "orders one")
        _source(db, 2, "orders two")
        _identity(db, 1, database_name="warehouse")
        _identity(db, 2, database_name="warehouse")
        before = db.execute("SELECT COUNT(*) FROM sources").fetchone()[0]

        with pytest.raises(pg_deps.PostgresIdentityResolutionError, match="Ambiguous"):
            pg_deps._find_or_create_source(
                db,
                server="db.internal",
                database="warehouse",
                schema="sales",
                table="orders",
                now=NOW,
            )

        assert db.execute("SELECT COUNT(*) FROM sources").fetchone()[0] == before


def test_probe_routes_same_relation_to_each_exact_database_and_endpoint(
    identity_db,
    monkeypatch,
):
    from app.checks import data_quality

    monkeypatch.setattr(prober, "PGHOST", "primary.internal")
    monkeypatch.setattr(prober, "PGPORT", 5432)
    monkeypatch.setattr(prober, "UPLOAD_PGHOST", "flow.internal")
    monkeypatch.setattr(prober, "UPLOAD_PGPORT", 5432)
    monkeypatch.setattr(data_quality, "run_quality_checks", lambda: {})

    class SqlExpression:
        def __init__(self, value=""):
            self.value = value

        def format(self, *_args):
            return self

    fake_sql = SimpleNamespace(
        SQL=lambda value: SqlExpression(value),
        Identifier=lambda value: SqlExpression(value),
    )
    monkeypatch.setitem(sys.modules, "psycopg2", SimpleNamespace(sql=fake_sql))

    class Cursor:
        def __init__(self, row_count):
            self.row_count = row_count

        def execute(self, _query):
            return None

        def fetchone(self):
            return (datetime.now(timezone.utc), self.row_count)

    class Connection:
        def __init__(self, row_count):
            self.row_count = row_count
            self.closed = False

        def cursor(self):
            return Cursor(self.row_count)

        def close(self):
            self.closed = True

    primary_counts = {"warehouse": 101, "staging": 202}
    flow_counts = {"flow_db": 303}
    calls = []

    def primary_connection(*, database=None):
        calls.append(("primary", database))
        return Connection(primary_counts[database])

    def flow_connection(*, database=None):
        calls.append(("flow", database))
        return Connection(flow_counts[database])

    monkeypatch.setattr(prober, "_get_pg_connection", primary_connection)
    monkeypatch.setattr(prober, "_get_flow_pg_connection", flow_connection)

    identities = (
        (1, "primary.internal", "warehouse"),
        (2, "primary.internal", "staging"),
        (3, "flow.internal", "flow_db"),
        (4, "other.internal", "other_db"),
    )
    with get_db() as db:
        for source_id, server, database_name in identities:
            _source(db, source_id, f"sales.orders [{database_name}]")
            result = upsert_postgres_identity(
                db,
                source_id=source_id,
                server=server,
                database=database_name,
                schema="sales",
                relation="orders",
                relation_kind="table",
                verified_at=NOW,
            )
            assert result["status"] in {"claimed", "refreshed"}

    result = prober.run_probe()

    assert result["probed"] == 4
    assert set(calls) == {
        ("primary", "warehouse"),
        ("primary", "staging"),
        ("flow", "flow_db"),
    }
    with get_db() as db:
        probes = {
            int(row["source_id"]): (row["status"], row["row_count"], row["message"])
            for row in db.execute(
                """SELECT source_id, status, row_count, message
                     FROM source_probes ORDER BY source_id, id"""
            ).fetchall()
        }
    assert probes[1][1] == 101
    assert probes[2][1] == 202
    assert probes[3][1] == 303
    assert probes[4][0] == "unknown"
    assert probes[4][1] is None
    assert "not configured" in probes[4][2]


def test_guarded_claim_never_overwrites_an_existing_physical_identity(identity_db):
    with get_db() as db:
        _source(db, 1, "sales.orders")
        _identity(db, 1, database_name="staging")

        with pytest.raises(pg_deps.PostgresIdentityResolutionError, match="different"):
            pg_deps._claim_identity(
                db,
                source_id=1,
                server="db.internal",
                database="warehouse",
                schema="sales",
                relation="orders",
                relation_kind="table",
                verified_at=NOW,
            )

        row = db.execute(
            """SELECT server_name, database_name, schema_name, relation_name
               FROM source_postgres_identities WHERE source_id=1"""
        ).fetchone()
        assert tuple(row) == ("db.internal", "staging", "sales", "orders")


def test_materialized_view_refresh_identity_is_source_and_database_aware(
    identity_db, monkeypatch
):
    monkeypatch.setattr(materialized_views, "UPLOAD_PGHOST", "db.internal")

    with get_db() as db:
        _source(db, 1, "warehouse MV")
        _identity(
            db,
            1,
            database_name="warehouse",
            relation="orders_mv",
            kind="materialized_view",
        )
        _source(db, 2, "staging MV")
        _identity(
            db,
            2,
            database_name="staging",
            relation="orders_mv",
            kind="materialized_view",
        )

    warehouse = materialized_views._materialized_view_identity(1)
    staging = materialized_views._materialized_view_identity(2)

    assert warehouse["database_name"] == "warehouse"
    assert staging["database_name"] == "staging"
    assert warehouse["relation_name"] == staging["relation_name"] == "orders_mv"


def test_materialized_view_refresh_rejects_a_non_materialized_source(
    identity_db, monkeypatch
):
    monkeypatch.setattr(materialized_views, "UPLOAD_PGHOST", "db.internal")

    with get_db() as db:
        _source(db, 1, "orders table")
        _identity(
            db,
            1,
            database_name="warehouse",
            relation="orders",
            kind="table",
        )

    with pytest.raises(HTTPException, match="not a materialized view") as exc_info:
        materialized_views._materialized_view_identity(1)
    assert exc_info.value.status_code == 400


class _PgCursor:
    def __init__(self, dependency_rows):
        self._dependency_rows = dependency_rows
        self._definition_query = False

    def execute(self, sql):
        self._definition_query = "FROM pg_matviews" in sql

    def fetchall(self):
        return [] if self._definition_query else list(self._dependency_rows)


class _PgConnection:
    def __init__(self, dependency_rows):
        self._dependency_rows = dependency_rows
        self.closed = False

    def cursor(self):
        return _PgCursor(self._dependency_rows)

    def close(self):
        self.closed = True


def test_pg_scan_reconciles_once_after_the_complete_identity_batch(
    identity_db, monkeypatch
):
    monkeypatch.setattr(pg_deps, "PGHOST", "db.internal")
    monkeypatch.setattr(pg_deps, "PGDATABASE", "warehouse")
    monkeypatch.setattr(pg_deps, "UPLOAD_PGHOST", "db.internal")
    connection = _PgConnection(
        [("sales", "report_mv", "sales", "orders", "r")]
    )
    monkeypatch.setattr(pg_deps, "_get_pg_connection", lambda: connection)
    reconciliations = []
    monkeypatch.setattr(
        pg_deps,
        "_reconcile_database_flows",
        lambda db, database, **kwargs: reconciliations.append(database) or {},
    )

    with get_db() as db:
        _source(db, 1, "Report MV")
        _identity(
            db,
            1,
            database_name="warehouse",
            relation="report_mv",
            kind="materialized_view",
        )
        db.execute("INSERT INTO flow_sites(id, name) VALUES (9011, 'Portal')")
        db.execute(
            """INSERT INTO flow_reports(id, site_id, name, report_url)
               VALUES (9011, 9011, 'Orders', 'https://example.test/orders')"""
        )
        db.execute(
            """INSERT INTO flows
                   (id, name, site_id, report_id, target_folder,
                    filename_template, sql_handoff_enabled, sql_database,
                    sql_schema, sql_table)
               VALUES (9011, 'Orders', 9011, 9011, '.', 'orders.csv', 1,
                       'warehouse', 'sales', 'orders')"""
        )

    result = pg_deps.scan_pg_dependencies()

    assert result["status"] == "completed"
    assert result["mvs_found"] == 1
    assert result["deps_created"] == 1
    assert reconciliations == ["warehouse"]
    assert connection.closed
    with get_db() as db:
        dependency = db.execute(
            "SELECT source_id, depends_on_id FROM source_dependencies"
        ).fetchone()
        assert dependency["source_id"] == 1
        target = exact_identity_rows(
            db,
            server="db.internal",
            database="warehouse",
            schema="sales",
            relation="orders",
        )
        assert [int(row["source_id"]) for row in target] == [dependency["depends_on_id"]]


def test_pg_scan_rolls_back_when_a_tracked_mv_identity_is_ambiguous(
    identity_db, monkeypatch
):
    monkeypatch.setattr(pg_deps, "PGHOST", "db.internal")
    monkeypatch.setattr(pg_deps, "PGDATABASE", "warehouse")
    connection = _PgConnection(
        [("sales", "report_mv", "sales", "orders", "r")]
    )
    monkeypatch.setattr(pg_deps, "_get_pg_connection", lambda: connection)

    with get_db() as db:
        _source(db, 1, "Report MV one")
        _source(db, 2, "Report MV two")
        _source(db, 3, "Prior dependency")
        for source_id in (1, 2):
            _identity(
                db,
                source_id,
                database_name="warehouse",
                relation="report_mv",
                kind="materialized_view",
            )
        _identity(db, 3, database_name="warehouse", relation="prior_orders")
        db.execute(
            """INSERT INTO source_dependencies
                   (source_id, depends_on_id, discovered_by, created_at)
               VALUES (1, 3, 'pg_matviews', ?)""",
            (NOW,),
        )

    result = pg_deps.scan_pg_dependencies()

    assert result["status"] == "failed"
    assert "Ambiguous PostgreSQL identity" in result["error"]
    assert connection.closed
    with get_db() as db:
        edges = db.execute(
            """SELECT source_id, depends_on_id FROM source_dependencies
               WHERE discovered_by='pg_matviews'"""
        ).fetchall()
        assert [tuple(row) for row in edges] == [(1, 3)]


def _stub_runner_followups(monkeypatch) -> None:
    from app.routers import documentation, schedules
    from app.scanner import pg_cron

    monkeypatch.setattr(runner, "_backup_db", lambda: None)
    monkeypatch.setattr(
        pg_deps,
        "scan_pg_dependencies",
        lambda scan_run_id=None, **_kwargs: {
            "status": "completed",
            "changed_queries": 0,
            "query_change_log": "",
        },
    )
    monkeypatch.setattr(pg_cron, "scan_pg_cron", lambda: {"status": "completed"})
    monkeypatch.setattr(
        schedules,
        "run_schedule_discrepancy_scan",
        lambda persist=True: {"status": "completed"},
    )
    monkeypatch.setattr(
        documentation,
        "sync_documentation_completeness_actions",
        lambda: {"status": "completed"},
    )


# The full scan no longer reads report files: that step went with Power BI. What
# it stored - a report table, its M expression and the source the parser named
# for it - is still read by the report identity repair of the PostgreSQL lineage
# scan (app.scanner.report_source_identities), which is where an expression is
# now turned into a physical identity or refused. The tests below keep their
# parser checks and seat the stored rows on that repair.


def _stored_report_table(
    db,
    name: str,
    expression: str,
    *,
    source_id: int | None,
    table_name: str = "Model",
) -> int:
    """One report table with its M expression and source link; returns the report id."""
    report = db.execute("SELECT id FROM reports WHERE name=?", (name,)).fetchone()
    report_id = (
        report["id"]
        if report
        else db.execute(
            "INSERT INTO reports(name, archived) VALUES (?, 0)", (name,)
        ).lastrowid
    )
    db.execute(
        """INSERT INTO report_tables
               (report_id, table_name, source_id, source_expression)
           VALUES (?, ?, ?, ?)""",
        (report_id, table_name, source_id, expression),
    )
    return int(report_id)


def _repair_report(name: str, expression: str, *, table_name: str = "Model") -> dict:
    """Repair one report table linked to the source the parser names for it.

    The source carries the parser's name and connection text for the
    expression and no physical identity yet.
    """
    parsed = _parse_m_expression(expression)
    with get_db() as db:
        source_id = db.execute(
            """INSERT INTO sources
                   (name, type, connection_info, source_query, discovered_by,
                    archived, created_at, updated_at)
               VALUES (?, ?, ?, ?, 'scan', 0, ?, ?)""",
            (
                parsed.display_name,
                parsed.source_type,
                parsed.connection_info,
                expression,
                NOW,
                NOW,
            ),
        ).lastrowid
        report_id = _stored_report_table(
            db, name, expression, source_id=source_id, table_name=table_name
        )
    return reconcile_report_postgres_identities(report_id)


def test_full_scan_reparses_quoted_native_query_and_remaps_generic_report_source(
    identity_db, monkeypatch
):
    expression = (
        'let Source = PostgreSQL.Database("db.internal", "warehouse"), '
        'Rows = Value.NativeQuery(Source, '
        '"SELECT * FROM ""bi_reporting"".""inflow_outflow_mv""") in Rows'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.sql_table == "bi_reporting.inflow_outflow_mv"
    other_expression = (
        'let Source = PostgreSQL.Database("db.internal", "warehouse"), '
        'Rows = Source{[Schema="bi_reporting", Item="stock_mv"]}[Data] in Rows'
    )

    with get_db() as db:
        # This represents the pre-fix parse: the report was attached to a
        # generic PostgreSQL connection with no physical relation identity.
        # One connection served every relation read through it, so a second
        # table of the report shares the source.
        _source(db, 1, "unresolved_pg_query_legacy")
        db.execute(
            "INSERT INTO reports(id, name, archived) VALUES (1, 'Inflow outflow', 0)"
        )
        _stored_report_table(db, "Inflow outflow", expression, source_id=1)
        _stored_report_table(
            db, "Inflow outflow", other_expression, table_name="Stock", source_id=1
        )

    result = reconcile_report_postgres_identities(1)

    assert result["status"] == "completed"
    with get_db() as db:
        mapped = db.execute(
            """SELECT rt.source_id, rt.source_expression,
                      spi.server_name, spi.database_name,
                      spi.schema_name, spi.relation_name
                 FROM report_tables rt
                 JOIN source_postgres_identities spi ON spi.source_id=rt.source_id
                WHERE rt.report_id=1 AND rt.table_name='Model'"""
        ).fetchone()
        old_source = db.execute("SELECT id FROM sources WHERE id=1").fetchone()

    assert int(mapped["source_id"]) != 1
    assert mapped["source_expression"] == expression
    assert (
        mapped["server_name"],
        mapped["database_name"],
        mapped["schema_name"],
        mapped["relation_name"],
    ) == (
        "db.internal",
        "warehouse",
        "bi_reporting",
        "inflow_outflow_mv",
    )
    # The repair safely remaps this report table; it does not need to delete
    # the old generic source to repair current lineage.
    assert old_source is not None


def test_full_scan_never_assumes_public_for_unqualified_native_postgres_sql(
    identity_db,
    monkeypatch,
):
    expression = (
        'let Source = PostgreSQL.Database("db.internal", "warehouse"), '
        'Rows = Value.NativeQuery(Source, '
        '"SELECT * FROM inflow_outflow_mv") in Rows'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.sql_table == "inflow_outflow_mv"
    assert parsed.postgres_relation_exact is False
    assert parsed.postgres_identity_is_exact is False

    result = _repair_report("Search path report", expression)

    assert result["status"] == "completed_with_warnings"
    assert result["unresolved"] == 1
    with get_db() as db:
        row = db.execute(
            """SELECT s.name, s.connection_info, spi.source_id,
                      rt.source_expression
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN sources s ON s.id=rt.source_id
                 LEFT JOIN source_postgres_identities spi ON spi.source_id=s.id
                WHERE r.name='Search path report'"""
        ).fetchone()
    assert row["name"].startswith("unresolved_pg_query_")
    assert row["connection_info"].startswith("unresolved/")
    assert row["source_id"] is None
    assert row["source_expression"] == expression


def test_full_scan_never_assumes_public_for_unqualified_postgres_navigation(
    identity_db,
    monkeypatch,
):
    expression = (
        'let Source = PostgreSQL.Database("db.internal", "warehouse"), '
        'Rows = Source{[Name="orders", Kind="Table"]}[Data] in Rows'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.sql_table == "orders"
    assert parsed.sql_query is None
    assert parsed.postgres_relation_exact is False
    assert parsed.postgres_identity_is_exact is False

    result = _repair_report("Bare navigation report", expression)

    assert result["status"] == "completed_with_warnings"
    assert result["unresolved"] == 1
    with get_db() as db:
        row = db.execute(
            """SELECT s.name, spi.source_id
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN sources s ON s.id=rt.source_id
                 LEFT JOIN source_postgres_identities spi ON spi.source_id=s.id
                WHERE r.name='Bare navigation report'"""
        ).fetchone()
    assert row["name"].startswith("unresolved_pg_query_")
    assert row["source_id"] is None


def test_full_scan_never_chooses_one_of_multiple_native_postgres_queries(
    identity_db,
    monkeypatch,
):
    expression = (
        'let Source = PostgreSQL.Database("db.internal", "warehouse"), '
        'A = Value.NativeQuery(Source, "SELECT * FROM sales.orders"), '
        'B = Value.NativeQuery(Source, "SELECT * FROM finance.orders"), '
        'Rows = if UseSales then A else B in Rows'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.postgres_single_native_query is False
    assert parsed.postgres_identity_is_exact is False
    assert parsed.sql_table is None

    result = _repair_report("Branched native report", expression)

    assert result["status"] == "completed_with_warnings"
    assert result["unresolved"] == 1
    with get_db() as db:
        row = db.execute(
            """SELECT s.name, spi.source_id
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN sources s ON s.id=rt.source_id
                 LEFT JOIN source_postgres_identities spi ON spi.source_id=s.id
                WHERE r.name='Branched native report'"""
        ).fetchone()
    assert row["name"].startswith("unresolved_pg_query_")
    assert row["source_id"] is None


def test_full_scan_never_uses_navigation_fallback_for_dynamic_connector_query(
    identity_db,
    monkeypatch,
):
    expression = (
        'let Source = PostgreSQL.Database("db.internal", "warehouse", '
        '[Query=SqlParameter]), '
        'Fallback = Source{[Schema="sales", Item="orders"]}[Data] '
        'in if UseFallback then Fallback else Source'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.sql_query is None
    assert parsed.sql_table is None
    assert parsed.postgres_native_query_exact is False
    assert parsed.postgres_identity_is_exact is False

    result = _repair_report("Dynamic connector query report", expression)

    assert result["status"] == "completed_with_warnings"
    assert result["unresolved"] == 1
    with get_db() as db:
        row = db.execute(
            """SELECT s.name, spi.source_id
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN sources s ON s.id=rt.source_id
                 LEFT JOIN source_postgres_identities spi ON spi.source_id=s.id
                WHERE r.name='Dynamic connector query report'"""
        ).fetchone()
    assert row["name"].startswith("unresolved_pg_query_")
    assert row["source_id"] is None


def test_full_scan_reads_query_after_another_connector_option(
    identity_db,
    monkeypatch,
):
    expression = (
        'let Source = PostgreSQL.Database("db.internal", "warehouse", '
        '[CreateNavigationProperties=false, Query="SELECT * FROM sales.orders"]), '
        'Fallback = Source{[Schema="fallback", Item="wrong"]}[Data] '
        'in Source'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.sql_query == "SELECT * FROM sales.orders"
    assert parsed.sql_table == "sales.orders"
    assert parsed.postgres_identity_is_exact is True

    result = _repair_report("Multi-option query report", expression)

    assert result["status"] == "completed"
    with get_db() as db:
        identity = db.execute(
            """SELECT spi.schema_name, spi.relation_name
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN source_postgres_identities spi ON spi.source_id=rt.source_id
                WHERE r.name='Multi-option query report'"""
        ).fetchone()
    assert tuple(identity) == ("sales", "orders")


def test_full_scan_ignores_commented_navigation_target(identity_db, monkeypatch):
    expression = (
        'let Source = PostgreSQL.Database("db.internal", "warehouse"),\n'
        '// old: Source{[Schema="wrong", Item="orders"]}[Data]\n'
        'Real = Source{[Schema="sales", Item="orders"]}[Data]\n'
        'in Real'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.sql_table == "sales.orders"
    assert parsed.postgres_identity_is_exact is True

    result = _repair_report("Commented navigation report", expression)

    assert result["status"] == "completed"
    with get_db() as db:
        identity = db.execute(
            """SELECT spi.schema_name, spi.relation_name
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN source_postgres_identities spi ON spi.source_id=rt.source_id
                WHERE r.name='Commented navigation report'"""
        ).fetchone()
    assert tuple(identity) == ("sales", "orders")


def test_full_scan_leaves_conditional_navigation_targets_unresolved(
    identity_db,
    monkeypatch,
):
    expression = (
        'let Source = PostgreSQL.Database("db.internal", "warehouse"), '
        'A = Source{[Schema="sales", Item="orders"]}[Data], '
        'B = Source{[Schema="sales", Item="customers"]}[Data] '
        'in if UseA then A else B'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.sql_table is None
    assert parsed.postgres_identity_is_exact is False

    result = _repair_report("Conditional navigation report", expression)

    assert result["status"] == "completed_with_warnings"
    assert result["unresolved"] == 1
    with get_db() as db:
        row = db.execute(
            """SELECT s.name, spi.source_id
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN sources s ON s.id=rt.source_id
                 LEFT JOIN source_postgres_identities spi ON spi.source_id=s.id
                WHERE r.name='Conditional navigation report'"""
        ).fetchone()
    assert row["name"].startswith("unresolved_pg_query_")
    assert row["source_id"] is None


def test_full_scan_leaves_dynamic_navigation_branch_unresolved(
    identity_db,
    monkeypatch,
):
    expression = (
        'let Source = PostgreSQL.Database("db.internal", "warehouse"), '
        'A = Source{[Schema="sales", Item="orders"]}[Data], '
        'B = Source{[Schema=SchemaParam, Item=TableParam]}[Data] '
        'in if UseA then A else B'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.sql_table is None
    assert parsed.postgres_identity_is_exact is False

    result = _repair_report("Dynamic navigation branch report", expression)

    assert result["status"] == "completed_with_warnings"
    assert result["unresolved"] == 1
    with get_db() as db:
        row = db.execute(
            """SELECT s.name, spi.source_id
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN sources s ON s.id=rt.source_id
                 LEFT JOIN source_postgres_identities spi ON spi.source_id=s.id
                WHERE r.name='Dynamic navigation branch report'"""
        ).fetchone()
    assert row["name"].startswith("unresolved_pg_query_")
    assert row["source_id"] is None


def test_full_scan_leaves_dynamic_navigation_key_unresolved(
    identity_db,
    monkeypatch,
):
    expression = (
        'let Source = PostgreSQL.Database("db.internal", "warehouse"), '
        'A = Source{[Schema="sales", Item="orders"]}[Data], '
        'B = Source{NavigationKey}[Data], '
        'Choice = if UseA then A else B in Choice'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.sql_table is None
    assert parsed.postgres_identity_is_exact is False

    result = _repair_report("Dynamic navigation key report", expression)

    assert result["status"] == "completed_with_warnings"
    assert result["unresolved"] == 1
    with get_db() as db:
        row = db.execute(
            """SELECT s.name, spi.source_id
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN sources s ON s.id=rt.source_id
                 LEFT JOIN source_postgres_identities spi ON spi.source_id=s.id
                WHERE r.name='Dynamic navigation key report'"""
        ).fetchone()
    assert row["name"].startswith("unresolved_pg_query_")
    assert row["source_id"] is None


def test_full_scan_ignores_commented_connector_when_selecting_postgres(
    identity_db,
    monkeypatch,
):
    expression = (
        'let\n// old: Sql.Database("legacy", "old")\n'
        'Source = PostgreSQL.Database("db.internal", "warehouse"),\n'
        'Real = Source{[Schema="sales", Item="orders"]}[Data]\n'
        'in Real'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.source_type == "postgresql"
    assert parsed.postgres_identity_is_exact is True

    result = _repair_report("Commented connector report", expression)

    assert result["status"] == "completed"
    with get_db() as db:
        identity = db.execute(
            """SELECT spi.server_name, spi.database_name,
                      spi.schema_name, spi.relation_name
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN source_postgres_identities spi ON spi.source_id=rt.source_id
                WHERE r.name='Commented connector report'"""
        ).fetchone()
    assert tuple(identity) == ("db.internal", "warehouse", "sales", "orders")


def test_full_scan_never_treats_commented_plain_sql_as_live(identity_db, monkeypatch):
    expression = (
        'let\nSource = PostgreSQL.Database("db.internal", "warehouse"),\n'
        '// removed native query: SELECT * FROM wrong.orders\n'
        'Result = Table.FirstN(Source, 10)\n'
        'in Result'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.sql_query is None
    assert parsed.sql_table is None
    assert parsed.postgres_identity_is_exact is False

    result = _repair_report("Commented SQL report", expression)

    assert result["status"] == "completed_with_warnings"
    assert result["unresolved"] == 1
    with get_db() as db:
        row = db.execute(
            """SELECT s.name, spi.source_id
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN sources s ON s.id=rt.source_id
                 LEFT JOIN source_postgres_identities spi ON spi.source_id=s.id
                WHERE r.name='Commented SQL report'"""
        ).fetchone()
    assert row["name"].startswith("unresolved_pg_query_")
    assert row["source_id"] is None


def test_full_scan_native_postgres_sql_wins_over_navigation_step(
    identity_db,
    monkeypatch,
):
    expression = (
        'let Source = PostgreSQL.Database("db.internal", "warehouse"), '
        'Nav = Source{[Schema="finance", Item="orders"]}[Data], '
        'Rows = Value.NativeQuery(Source, "SELECT * FROM sales.orders") in Rows'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.sql_query == "SELECT * FROM sales.orders"
    assert parsed.sql_table == "sales.orders"
    assert parsed.postgres_identity_is_exact is True

    result = _repair_report("Mixed navigation report", expression)

    assert result["status"] == "completed"
    with get_db() as db:
        identity = db.execute(
            """SELECT spi.schema_name, spi.relation_name
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN source_postgres_identities spi ON spi.source_id=rt.source_id
                WHERE r.name='Mixed navigation report'"""
        ).fetchone()
    assert tuple(identity) == ("sales", "orders")


def test_full_scan_leaves_conditional_native_and_navigation_unresolved(
    identity_db,
    monkeypatch,
):
    expression = (
        'let Source = PostgreSQL.Database("db.internal", "warehouse"), '
        'A = Value.NativeQuery(Source, "SELECT * FROM sales.orders"), '
        'B = Source{[Schema="finance", Item="orders"]}[Data] '
        'in if UseNative then A else B'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.postgres_native_query_exact is False
    assert parsed.sql_table is None
    assert parsed.postgres_identity_is_exact is False

    result = _repair_report("Mixed query mechanism report", expression)

    assert result["status"] == "completed_with_warnings"
    assert result["unresolved"] == 1
    with get_db() as db:
        row = db.execute(
            """SELECT s.name, spi.source_id
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN sources s ON s.id=rt.source_id
                 LEFT JOIN source_postgres_identities spi ON spi.source_id=s.id
                WHERE r.name='Mixed query mechanism report'"""
        ).fetchone()
    assert row["name"].startswith("unresolved_pg_query_")
    assert row["source_id"] is None


def test_full_scan_leaves_assigned_conditional_query_mechanisms_unresolved(
    identity_db,
    monkeypatch,
):
    expression = (
        'let Source = PostgreSQL.Database("db.internal", "warehouse"), '
        'A = Value.NativeQuery(Source, "SELECT * FROM sales.orders"), '
        'B = Source{[Schema="finance", Item="orders"]}[Data], '
        'Choice = if UseNative then A else B in Choice'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.postgres_native_query_exact is False
    assert parsed.sql_table is None

    result = _repair_report("Assigned mixed mechanism report", expression)

    assert result["status"] == "completed_with_warnings"
    assert result["unresolved"] == 1
    with get_db() as db:
        row = db.execute(
            """SELECT s.name, spi.source_id
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN sources s ON s.id=rt.source_id
                 LEFT JOIN source_postgres_identities spi ON spi.source_id=s.id
                WHERE r.name='Assigned mixed mechanism report'"""
        ).fetchone()
    assert row["name"].startswith("unresolved_pg_query_")
    assert row["source_id"] is None


def test_full_scan_leaves_try_fallback_query_mechanisms_unresolved(
    identity_db,
    monkeypatch,
):
    expression = (
        'let Source = PostgreSQL.Database("db.internal", "warehouse"), '
        'A = Value.NativeQuery(Source, "SELECT * FROM sales.orders"), '
        'B = Source{[Schema="finance", Item="orders"]}[Data], '
        'Choice = try A otherwise B in Choice'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.postgres_native_query_exact is False
    assert parsed.sql_table is None

    result = _repair_report("Try fallback mechanism report", expression)

    assert result["status"] == "completed_with_warnings"
    assert result["unresolved"] == 1
    with get_db() as db:
        row = db.execute(
            """SELECT s.name, spi.source_id
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN sources s ON s.id=rt.source_id
                 LEFT JOIN source_postgres_identities spi ON spi.source_id=s.id
                WHERE r.name='Try fallback mechanism report'"""
        ).fetchone()
    assert row["name"].startswith("unresolved_pg_query_")
    assert row["source_id"] is None


def test_full_scan_leaves_try_catch_query_mechanisms_unresolved(
    identity_db,
    monkeypatch,
):
    expression = (
        'let Source = PostgreSQL.Database("db.internal", "warehouse"), '
        'A = Value.NativeQuery(Source, "SELECT * FROM sales.orders"), '
        'B = Source{[Schema="finance", Item="orders"]}[Data], '
        'Choice = try A catch ()=>B in Choice'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.postgres_native_query_exact is False
    assert parsed.sql_table is None

    result = _repair_report("Try catch mechanism report", expression)

    assert result["status"] == "completed_with_warnings"
    assert result["unresolved"] == 1
    with get_db() as db:
        row = db.execute(
            """SELECT s.name, spi.source_id
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN sources s ON s.id=rt.source_id
                 LEFT JOIN source_postgres_identities spi ON spi.source_id=s.id
                WHERE r.name='Try catch mechanism report'"""
        ).fetchone()
    assert row["name"].startswith("unresolved_pg_query_")
    assert row["source_id"] is None


def test_full_scan_ignores_query_decoys_outside_connector_options(
    identity_db,
    monkeypatch,
):
    expression = (
        'let Note = "Query = ""SELECT * FROM finance.orders""", '
        '// Query = "SELECT * FROM finance.orders"\n'
        'Source = PostgreSQL.Database("db.internal", "warehouse"), '
        'Rows = Source{[Schema="sales", Item="orders"]}[Data] in Rows'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.sql_query is None
    assert parsed.sql_table == "sales.orders"

    result = _repair_report("Comment decoy report", expression)

    assert result["status"] == "completed"
    with get_db() as db:
        identity = db.execute(
            """SELECT spi.schema_name, spi.relation_name
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN source_postgres_identities spi ON spi.source_id=rt.source_id
                WHERE r.name='Comment decoy report'"""
        ).fetchone()
    assert tuple(identity) == ("sales", "orders")


@pytest.mark.parametrize("with_parameters", [False, True])
def test_full_scan_never_persists_unresolved_postgres_parameters_as_identity(
    identity_db,
    monkeypatch,
    with_parameters,
):
    expression = (
        "let Source = PostgreSQL.Database(ServerParameter, DatabaseParameter), "
        'Rows = Value.NativeQuery(Source, "SELECT * FROM sales.orders") in Rows'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.postgres_identity_is_exact is False
    if with_parameters:
        # The report's own parameter values make the parsed source exact.
        resolve_parameters(
            parsed,
            {
                "ServerParameter": "db.internal",
                "DatabaseParameter": "warehouse",
            },
        )

    # The stored expression still names the parameters either way, and that
    # expression is all the repair reads.

    result = _repair_report("Parameterized report", expression, table_name="Orders")

    assert result["status"] == "completed_with_warnings"
    assert result["unresolved"] == 1
    with get_db() as db:
        row = db.execute(
            """SELECT s.name, s.connection_info, spi.server_name,
                      spi.database_name, spi.schema_name, spi.relation_name
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN sources s ON s.id=rt.source_id
                 LEFT JOIN source_postgres_identities spi ON spi.source_id=s.id
                WHERE r.name='Parameterized report'"""
        ).fetchone()

    if with_parameters:
        assert parsed.postgres_identity_is_exact is True
        assert (parsed.display_name, parsed.connection_info) == (
            "sales.orders",
            "db.internal/warehouse/sales.orders",
        )
    assert row["name"].startswith("unresolved_pg_query_")
    assert row["connection_info"].startswith("unresolved/")
    assert row["server_name"] is None
    assert row["database_name"] is None
    assert row["schema_name"] is None
    assert row["relation_name"] is None


@pytest.mark.parametrize(
    ("expression", "parameters"),
    [
        (
            "let Source = if UseProd then "
            'PostgreSQL.Database("prod.internal", "warehouse") else '
            'PostgreSQL.Database("dev.internal", "warehouse"), '
            'Rows = Value.NativeQuery(Source, "SELECT * FROM sales.orders") in Rows',
            {},
        ),
        (
            "let Source = if UseProd then "
            "PostgreSQL.Database(ServerParameter, DatabaseParameter) else "
            'PostgreSQL.Database("dev.internal", "warehouse"), '
            'Rows = Value.NativeQuery(Source, "SELECT * FROM sales.orders") in Rows',
            {
                "ServerParameter": "prod.internal",
                "DatabaseParameter": "warehouse",
            },
        ),
    ],
)
def test_full_scan_never_chooses_one_branch_of_conditional_postgres_connection(
    identity_db,
    monkeypatch,
    expression,
    parameters,
):
    parsed = _parse_m_expression(expression)
    assert parsed.postgres_identity_is_exact is False
    # The report's own parameter values never pick a branch either.
    assert resolve_parameters(parsed, parameters).postgres_identity_is_exact is False

    result = _repair_report(
        "Conditional endpoint report", expression, table_name="Orders"
    )

    assert result["status"] == "completed_with_warnings"
    assert result["unresolved"] == 1
    with get_db() as db:
        row = db.execute(
            """SELECT s.name, spi.source_id
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN sources s ON s.id=rt.source_id
                 LEFT JOIN source_postgres_identities spi ON spi.source_id=s.id
                WHERE r.name='Conditional endpoint report'"""
        ).fetchone()
    assert row["name"].startswith("unresolved_pg_query_")
    assert row["source_id"] is None


def test_runner_legacy_cleanup_preserves_identified_database_sources(
    identity_db, monkeypatch
):
    _stub_runner_followups(monkeypatch)

    expected_names = {
        1: "warehouse.sales.orders",
        3: "sales.customers [warehouse@db.internal]",
        4: "sales.(quoted_orders)",
        5: "db.internal/warehouse/sales.products",
        7: "sales.inventory",
    }
    with get_db() as db:
        for source_id, name in expected_names.items():
            _source(db, source_id, name)
            _identity(
                db,
                source_id,
                database_name="warehouse",
                relation={
                    1: "orders",
                    3: "customers",
                    4: "quoted_orders",
                    5: "products",
                    7: "inventory",
                }[source_id],
            )
        # This unidentified source has the normalized label that source 1's
        # legacy database prefix would otherwise collide and merge into.
        _source(db, 2, "sales.orders")
        # The reverse direction is equally unsafe: an unidentified prefixed
        # source must not merge into an identified normalized-name source.
        _source(db, 6, "warehouse.sales.inventory")
        db.execute(
            "INSERT INTO reports(id, name, archived) VALUES (1, 'Existing report', 0)"
        )
        db.execute(
            """INSERT INTO report_tables(report_id, table_name, source_id)
               VALUES (1, 'Orders', 1)"""
        )
        db.execute(
            """INSERT INTO report_tables(report_id, table_name, source_id)
               VALUES (1, 'Inventory', 6)"""
        )

    result = runner.run_scan(run_followup_probe=False)

    assert result["status"] == "completed"
    with get_db() as db:
        identified = db.execute(
            """SELECT id, name, archived FROM sources
               WHERE id IN (1, 3, 4, 5, 7) ORDER BY id"""
        ).fetchall()
        report_sources = {
            row["table_name"]: int(row["source_id"])
            for row in db.execute(
                """SELECT table_name, source_id FROM report_tables
                   WHERE report_id=1 ORDER BY table_name"""
            ).fetchall()
        }

    assert {int(row["id"]): row["name"] for row in identified} == expected_names
    assert all(int(row["archived"]) == 0 for row in identified)
    assert report_sources == {"Inventory": 6, "Orders": 1}


def test_postgres_connection_key_preserves_identifiers_and_normalizes_only_host():
    first = SourceInfo(
        source_type="postgresql",
        server="DB.INTERNAL:5432",
        database='"Warehouse"',
        sql_table='"Sales"."Orders"',
    )
    host_alias = SourceInfo(
        source_type="postgresql",
        server="db.internal",
        database='"Warehouse"',
        sql_table='"Sales"."Orders"',
    )
    different_case = SourceInfo(
        source_type="postgresql",
        server="db.internal",
        database='"warehouse"',
        sql_table='"sales"."orders"',
    )

    assert first.connection_key == host_alias.connection_key
    assert first.connection_key != different_case.connection_key
    assert '"Warehouse"' in first.connection_key
    assert '"Sales"."Orders"' in first.connection_key


def _pg_report(db, name: str, database_name: str, *, source_id: int | None) -> int:
    """A stored report whose Orders table reads sales.orders in one database."""
    expression = (
        f'let Source = PostgreSQL.Database("db.internal", "{database_name}"), '
        'Rows = Source{[Schema="sales", Item="orders"]}[Data] in Rows'
    )
    return _stored_report_table(
        db, name, expression, table_name="Orders", source_id=source_id
    )


def test_full_scan_metadata_refresh_preserves_mv_kind_when_catalog_fails(
    identity_db,
    monkeypatch,
):
    _stub_runner_followups(monkeypatch)
    monkeypatch.setattr(
        pg_deps,
        "scan_pg_dependencies",
        lambda scan_run_id=None, **_kwargs: {
            "status": "failed",
            "databases": {
                "warehouse": {"status": "failed", "stage": "fetch"},
            },
            "changed_queries": 0,
            "query_change_log": "",
        },
    )
    with get_db() as db:
        _source(db, 1, "sales.orders")
        _identity(
            db,
            1,
            database_name="warehouse",
            relation="orders",
            kind="materialized_view",
        )
        _source(db, 2, "sales.raw_orders")
        _identity(db, 2, database_name="warehouse", relation="raw_orders")
        db.execute(
            """INSERT INTO source_dependencies
                   (source_id, depends_on_id, discovered_by, created_at)
               VALUES (1, 2, 'pg_matviews', ?)""",
            (NOW,),
        )
        report_id = _pg_report(db, "MV report", "warehouse", source_id=1)

    # The report's metadata is refreshed by the identity repair, which records
    # a relation it claims as a table; the view it already knows stays a view.
    repair = reconcile_report_postgres_identities(report_id)
    result = runner.run_scan(run_followup_probe=False)

    assert (repair["status"], repair["confirmed"]) == ("completed", 1)
    assert result["components"]["postgres_dependencies"]["status"] == "failed"
    with get_db() as db:
        kind = db.execute(
            """SELECT relation_kind FROM source_postgres_identities
                WHERE source_id=1"""
        ).fetchone()[0]
        edge = db.execute(
            """SELECT source_id, depends_on_id FROM source_dependencies
                WHERE source_id=1 AND discovered_by='pg_matviews'"""
        ).fetchone()
    assert kind == "materialized_view"
    assert tuple(edge) == (1, 2)


def test_tmdl_scan_does_not_claim_unidentified_same_display_source(
    identity_db, monkeypatch
):
    with get_db() as db:
        _source(db, 1, "sales.orders")
        report_ids = [
            _pg_report(db, "Warehouse report", "warehouse", source_id=None),
            _pg_report(db, "Staging report", "staging", source_id=None),
        ]

    first = [reconcile_report_postgres_identities(report_id) for report_id in report_ids]
    second = [reconcile_report_postgres_identities(report_id) for report_id in report_ids]

    assert [item["status"] for item in first] == ["completed", "completed"]
    assert sum(item["created"] for item in first) == 2
    assert [item["status"] for item in second] == ["completed", "completed"]
    assert sum(item["created"] for item in second) == 0
    with get_db() as db:
        legacy_identity = db.execute(
            "SELECT 1 FROM source_postgres_identities WHERE source_id=1"
        ).fetchone()
        exact_sources = {
            row["database_name"]: int(row["source_id"])
            for row in db.execute(
                """SELECT database_name, source_id
                   FROM source_postgres_identities
                   WHERE server_name='db.internal'
                     AND schema_name='sales' AND relation_name='orders'"""
            ).fetchall()
        }
        report_sources = {
            row["name"]: int(row["source_id"])
            for row in db.execute(
                """SELECT r.name, rt.source_id
                   FROM reports r JOIN report_tables rt ON rt.report_id=r.id
                   WHERE rt.table_name='Orders'"""
            ).fetchall()
        }
        source_count = db.execute("SELECT COUNT(*) FROM sources").fetchone()[0]

    assert legacy_identity is None
    assert exact_sources.keys() == {"warehouse", "staging"}
    assert 1 not in exact_sources.values()
    assert exact_sources["warehouse"] != exact_sources["staging"]
    assert report_sources == {
        "Warehouse report": exact_sources["warehouse"],
        "Staging report": exact_sources["staging"],
    }
    assert source_count == 3


@pytest.mark.parametrize(
    "expression",
    [
        (
            'let Source = PostgreSQL.Database("db.internal", "warehouse"), '
            'Pg = Value.NativeQuery(Source, "SELECT * FROM sales.orders"), '
            'Local = #table({"id"}, {{1}}), '
            'Choice = if UsePg then Pg else Local in Choice'
        ),
        (
            'let Source = PostgreSQL.Database("db.internal", "warehouse"), '
            'Pg = Source{[Schema="sales", Item="orders"]}[Data], '
            'Local = #table({"id"}, {{1}}), '
            'Choice = try Pg otherwise Local in Choice'
        ),
    ],
)
def test_full_scan_leaves_postgres_or_local_output_unresolved(
    identity_db,
    monkeypatch,
    expression,
):
    parsed = _parse_m_expression(expression)
    assert parsed.postgres_conditional_output_exact is False
    assert parsed.postgres_identity_is_exact is False

    result = _repair_report("Postgres or local report", expression)

    assert result["status"] == "completed_with_warnings"
    assert result["unresolved"] == 1
    with get_db() as db:
        row = db.execute(
            """SELECT s.name, spi.source_id
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN sources s ON s.id=rt.source_id
                 LEFT JOIN source_postgres_identities spi ON spi.source_id=s.id
                WHERE r.name='Postgres or local report'"""
        ).fetchone()
    assert row["name"].startswith("unresolved_pg_query_")
    assert row["source_id"] is None


def test_full_scan_keeps_lineage_for_conditional_row_transform(
    identity_db,
    monkeypatch,
):
    expression = (
        'let Source = PostgreSQL.Database("db.internal", "warehouse"), '
        'Orders = Source{[Schema="sales", Item="orders"]}[Data], '
        'Added = Table.AddColumn(Orders, "Flag", '
        'each if [amount] > 0 then "positive" else "other") in Added'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.sql_table == "sales.orders"
    assert parsed.postgres_conditional_output_exact is True
    assert parsed.postgres_identity_is_exact is True

    result = _repair_report("Conditional column report", expression)

    assert result["status"] == "completed"
    with get_db() as db:
        identity = db.execute(
            """SELECT spi.schema_name, spi.relation_name
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN source_postgres_identities spi ON spi.source_id=rt.source_id
                WHERE r.name='Conditional column report'"""
        ).fetchone()
    assert tuple(identity) == ("sales", "orders")


def test_full_scan_leaves_wrapped_postgres_or_local_conditional_unresolved(
    identity_db,
    monkeypatch,
):
    expression = (
        'let Source = PostgreSQL.Database("db.internal", "warehouse"), '
        'Pg = Source{[Schema="sales", Item="orders"]}[Data], '
        'Local = #table({"id"}, {{1}}), '
        'Choice = Table.Buffer(if UsePg then Pg else Local) in Choice'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.postgres_conditional_output_exact is False
    assert parsed.postgres_identity_is_exact is False

    result = _repair_report("Wrapped conditional report", expression)

    assert result["status"] == "completed_with_warnings"
    assert result["unresolved"] == 1
    with get_db() as db:
        row = db.execute(
            """SELECT s.name, spi.source_id
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN sources s ON s.id=rt.source_id
                 LEFT JOIN source_postgres_identities spi ON spi.source_id=s.id
                WHERE r.name='Wrapped conditional report'"""
        ).fetchone()
    assert row["name"].startswith("unresolved_pg_query_")
    assert row["source_id"] is None


def test_full_scan_leaves_invoked_table_lambda_conditional_unresolved(
    identity_db,
    monkeypatch,
):
    expression = (
        'let Source = PostgreSQL.Database("db.internal", "warehouse"), '
        'Pg = Source{[Schema="sales", Item="orders"]}[Data], '
        'Local = #table({"id"}, {{1}}), '
        'Choice = Function.Invoke((x) => if x then Pg else Local, {UsePg}) '
        'in Choice'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.postgres_conditional_output_exact is False
    assert parsed.postgres_identity_is_exact is False

    result = _repair_report("Invoked table lambda report", expression)

    assert result["status"] == "completed_with_warnings"
    assert result["unresolved"] == 1
    with get_db() as db:
        row = db.execute(
            """SELECT s.name, spi.source_id
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN sources s ON s.id=rt.source_id
                 LEFT JOIN source_postgres_identities spi ON spi.source_id=s.id
                WHERE r.name='Invoked table lambda report'"""
        ).fetchone()
    assert row["name"].startswith("unresolved_pg_query_")
    assert row["source_id"] is None


def test_full_scan_leaves_conditional_table_input_unresolved(
    identity_db,
    monkeypatch,
):
    expression = (
        'let Source = PostgreSQL.Database("db.internal", "warehouse"), '
        'Pg = Source{[Schema="sales", Item="orders"]}[Data], '
        'Local = #table({"id"}, {{1}}), '
        'Choice = Table.AddColumn('
        '(() => if UsePg then Pg else Local)(), '
        '"Flag", each 1) in Choice'
    )
    parsed = _parse_m_expression(expression)
    assert parsed.postgres_conditional_output_exact is False

    result = _repair_report("Conditional table input report", expression)

    assert result["status"] == "completed_with_warnings"
    assert result["unresolved"] == 1
    with get_db() as db:
        row = db.execute(
            """SELECT s.name, spi.source_id
                 FROM reports r
                 JOIN report_tables rt ON rt.report_id=r.id
                 JOIN sources s ON s.id=rt.source_id
                 LEFT JOIN source_postgres_identities spi ON spi.source_id=s.id
                WHERE r.name='Conditional table input report'"""
        ).fetchone()
    assert row["name"].startswith("unresolved_pg_query_")
    assert row["source_id"] is None
