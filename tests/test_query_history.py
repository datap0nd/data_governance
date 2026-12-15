import pytest
from fastapi import HTTPException

from app import database
from app.query_history import (
    MATERIALIZED_VIEW_KIND,
    REPORT_M_KIND,
    observe_query,
    report_artifact_key,
)
from app.routers.actions import list_actions
from app.routers.query_history import compare_query_versions, report_query_history
from app.scanner import pg_deps, runner
from app.source_identity import upsert_postgres_identity


@pytest.fixture
def query_db(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "DB_PATH", str(tmp_path / "query-history.db"))
    # The scanner imports its backup path separately; keep backup I/O inside
    # this synthetic fixture as well as its SQL writes.
    monkeypatch.setattr(runner, "DB_PATH", str(tmp_path / "query-history.db"))
    database.init_db()
    return tmp_path


def _observe_m(db, table_name: str, query_text: str | None, detected_at: str):
    """One observation of a report table's M expression (report 1)."""
    return observe_query(
        db,
        artifact_kind=REPORT_M_KIND,
        artifact_key=report_artifact_key(1, table_name),
        report_id=1,
        source_id=None,
        artifact_name=table_name,
        language="m",
        query_text=query_text,
        scan_run_id=None,
        detected_at=detected_at,
    )


def _stub_scan_side_effects(monkeypatch):
    from app.routers import documentation, schedules
    from app.scanner import pg_cron

    monkeypatch.setattr(pg_deps, "scan_pg_dependencies", lambda scan_run_id=None, **_kwargs: {
        "status": "completed", "changed_queries": 0, "query_change_log": "",
    })
    monkeypatch.setattr(pg_cron, "scan_pg_cron", lambda: {"status": "completed"})
    monkeypatch.setattr(schedules, "run_schedule_discrepancy_scan", lambda persist=True: {"status": "completed"})
    monkeypatch.setattr(documentation, "sync_documentation_completeness_actions", lambda: {"status": "completed"})


def test_multiple_m_changes_ignore_whitespace(query_db):
    def observe(db, expressions, detected_at):
        return [
            _observe_m(db, table_name, expression, detected_at)
            for table_name, expression in expressions.items()
        ]

    with database.get_db() as db:
        db.execute("INSERT INTO reports (id, name, archived) VALUES (1, 'Grouped Report', 0)")
        observe(db, {
            "One": "let\n    Source = 1\nin\n    Source",
            "Two": "let Source = 2 in Source",
        }, "2026-08-01T10:00:00+00:00")

        # Outer/trailing whitespace and CRLF changes normalize away.
        unchanged = observe(db, {
            "One": "  \r\n  let\r\n    Source = 1   \r\nin\r\n    Source\r\n  ",
            "Two": "let Source = 2 in Source",
        }, "2026-08-02T10:00:00+00:00")
        assert sum(item.changed for item in unchanged) == 0

        changed = observe(db, {
            "One": "let\n    Source = 10\nin\n    Source",
            "Two": "// keep this comment\nlet Source = 20 in Source",
        }, "2026-08-03T10:00:00+00:00")
        assert sum(item.changed for item in changed) == 2
        recorded = db.execute(
            "SELECT artifact_name FROM query_versions WHERE is_baseline=0 ORDER BY artifact_name"
        ).fetchall()
    assert [row["artifact_name"] for row in recorded] == ["One", "Two"]


def test_query_history_supports_reverts_and_same_artifact_diff(query_db):
    with database.get_db() as db:
        db.execute("INSERT INTO reports (id, name, archived) VALUES (1, 'History Report', 0)")
        first = observe_query(
            db,
            artifact_kind=REPORT_M_KIND,
            artifact_key=report_artifact_key(1, "Sales"),
            report_id=1,
            source_id=None,
            artifact_name="Sales",
            language="m",
            query_text="let Source = 1 in Source",
            scan_run_id=None,
            detected_at="2026-08-01T10:00:00+00:00",
        )
        second = observe_query(
            db,
            artifact_kind=REPORT_M_KIND,
            artifact_key=report_artifact_key(1, "Sales"),
            report_id=1,
            source_id=None,
            artifact_name="Sales",
            language="m",
            query_text="let Source = 2 in Source",
            scan_run_id=None,
            detected_at="2026-08-02T10:00:00+00:00",
        )
        reverted = observe_query(
            db,
            artifact_kind=REPORT_M_KIND,
            artifact_key=report_artifact_key(1, "Sales"),
            report_id=1,
            source_id=None,
            artifact_name="Sales",
            language="m",
            query_text="let Source = 1 in Source",
            scan_run_id=None,
            detected_at="2026-08-03T10:00:00+00:00",
        )
    assert not first.changed
    assert second.changed and reverted.changed
    assert reverted.version_id != first.version_id

    history = report_query_history(1)
    assert [version.id for version in history[0].versions] == [
        reverted.version_id, second.version_id, first.version_id,
    ]
    diff = compare_query_versions(second.version_id, reverted.version_id)
    assert any(row.kind == "changed" for row in diff.rows)

    with database.get_db() as db:
        db.execute("INSERT INTO reports (id, name, archived) VALUES (2, 'Other', 0)")
        other = observe_query(
            db,
            artifact_kind=REPORT_M_KIND,
            artifact_key=report_artifact_key(2, "Other"),
            report_id=2,
            source_id=None,
            artifact_name="Other",
            language="m",
            query_text="let Source = 1 in Source",
            scan_run_id=None,
            detected_at="2026-08-03T10:00:00+00:00",
        )
    with pytest.raises(HTTPException) as exc:
        compare_query_versions(first.version_id, other.version_id)
    assert exc.value.status_code == 409
    with pytest.raises(HTTPException) as exc:
        compare_query_versions(first.version_id, 999999)
    assert exc.value.status_code == 404

    with database.get_db() as db:
        db.execute("UPDATE reports SET archived=1 WHERE id=1")
    assert report_query_history(1)[0].versions[-1].id == first.version_id


def test_m_query_removal_restoration_and_rerun_are_ordered_and_idempotent(query_db):
    with database.get_db() as db:
        db.execute("INSERT INTO reports (id, name, archived) VALUES (1, 'Removal Report', 0)")
        assert not _observe_m(db, "Sales", "let Source = 1 in Source", "2026-08-01T10:00:00+00:00").changed

        assert _observe_m(db, "Sales", None, "2026-08-02T10:00:00+00:00").changed

        assert _observe_m(db, "Sales", "let Source = 1 in Source", "2026-08-03T10:00:00+00:00").changed
        assert not _observe_m(db, "Sales", "let Source = 1 in Source", "2026-08-04T10:00:00+00:00").changed

    history = report_query_history(1)[0].versions
    assert len(history) == 3
    assert [version.is_baseline for version in history] == [False, False, True]


def test_mv_changes_are_included_in_overall_scan_count_and_log(query_db, monkeypatch):
    _stub_scan_side_effects(monkeypatch)
    monkeypatch.setattr(pg_deps, "scan_pg_dependencies", lambda scan_run_id=None, **_kwargs: {
        "status": "completed",
        "changed_queries": 1,
        "query_change_log": "CHANGED MV QUERY: public.sales_mv",
    })
    result = runner.run_scan(run_followup_probe=False)
    assert result["changed_queries"] == 1
    with database.get_db() as db:
        scan = db.execute(
            "SELECT changed_queries, log FROM scan_runs ORDER BY id DESC LIMIT 1"
        ).fetchone()
    assert scan["changed_queries"] == 1
    assert "CHANGED MV QUERY: public.sales_mv" in scan["log"]


class _CatalogCursor:
    def __init__(self, dependencies, definitions):
        self.dependencies = dependencies
        self.definitions = definitions
        self.result = []

    def execute(self, sql):
        self.result = self.definitions if "FROM pg_matviews" in sql else self.dependencies

    def fetchall(self):
        return list(self.result)


class _CatalogConnection:
    def __init__(self, dependencies, definitions):
        self.cursor_value = _CatalogCursor(dependencies, definitions)
        self.closed = False

    def cursor(self):
        return self.cursor_value

    def close(self):
        self.closed = True


def test_mv_definition_change_alerts_the_tracked_mv(query_db, monkeypatch):
    with database.get_db() as db:
        db.execute(
            """INSERT INTO sources (id, name, type, connection_info, owner, discovered_by, archived)
               VALUES (10, 'public.sales_mv', 'postgresql', 'public.sales_mv', 'MV Owner', 'scan', 0)"""
        )
        db.execute("INSERT INTO reports (id, name, archived) VALUES (1, 'MV Report', 0)")
        db.execute(
            "INSERT INTO report_tables (report_id, table_name, source_id) VALUES (1, 'Sales', 10)"
        )
        upsert_postgres_identity(
            db,
            source_id=10,
            server=pg_deps.PGHOST,
            database=pg_deps.PGDATABASE,
            schema="public",
            relation="sales_mv",
            relation_kind="materialized_view",
        )

    dependencies = [("public", "sales_mv", "public", "sales", "r")]
    first_connection = _CatalogConnection(
        dependencies,
        [("public", "sales_mv", "SELECT id, amount FROM public.sales")],
    )
    monkeypatch.setattr(pg_deps, "_get_pg_connection", lambda: first_connection)
    baseline = pg_deps.scan_pg_dependencies()
    assert baseline["changed_queries"] == 0

    second_connection = _CatalogConnection(
        dependencies,
        [("public", "sales_mv", "SELECT id, amount, region FROM public.sales")],
    )
    monkeypatch.setattr(pg_deps, "_get_pg_connection", lambda: second_connection)
    changed = pg_deps.scan_pg_dependencies()
    assert changed["changed_queries"] == 1
    assert "public.sales_mv" in changed["query_change_log"]

    with database.get_db() as db:
        action = db.execute(
            "SELECT id, source_id, report_id, assigned_to FROM actions WHERE type='changed_query' AND status='open'"
        ).fetchone()
        versions = db.execute(
            "SELECT artifact_kind, artifact_name, action_id FROM query_versions WHERE source_id=10 ORDER BY id"
        ).fetchall()
    assert dict(action) == {
        "id": action["id"],
        "source_id": 10,
        "report_id": None,
        "assigned_to": "MV Owner",
    }
    assert len(versions) == 2
    assert versions[-1]["artifact_kind"] == MATERIALIZED_VIEW_KIND
    assert versions[-1]["action_id"] == action["id"]


def test_mv_revert_to_expected_fingerprint_resolves_intermediate_alert(
    query_db,
    monkeypatch,
):
    with database.get_db() as db:
        db.execute(
            """INSERT INTO sources
                   (id, name, type, connection_info, discovered_by, archived)
               VALUES (10, 'public.sales_mv', 'postgresql',
                       'public.sales_mv', 'scan', 0)"""
        )
        db.execute("INSERT INTO reports (id, name, archived) VALUES (1, 'MV Report', 0)")
        db.execute(
            "INSERT INTO report_tables (report_id, table_name, source_id) VALUES (1, 'Sales', 10)"
        )
        upsert_postgres_identity(
            db,
            source_id=10,
            server=pg_deps.PGHOST,
            database=pg_deps.PGDATABASE,
            schema="public",
            relation="sales_mv",
            relation_kind="materialized_view",
        )

    dependencies = [("public", "sales_mv", "public", "sales", "r")]

    def scan(sql):
        connection = _CatalogConnection(
            dependencies,
            [("public", "sales_mv", sql)],
        )
        monkeypatch.setattr(pg_deps, "_get_pg_connection", lambda: connection)
        return pg_deps.scan_pg_dependencies()

    assert scan("SELECT id FROM public.sales")["changed_queries"] == 0
    assert scan("SELECT id, amount FROM public.sales")["changed_queries"] == 1
    with database.get_db() as db:
        expected_id = int(
            db.execute(
                """SELECT id FROM actions
                    WHERE type='changed_query' AND status='open'"""
            ).fetchone()["id"]
        )
        db.execute(
            """UPDATE actions
                  SET status='expected', resolved_at=CURRENT_TIMESTAMP
                WHERE id=?""",
            (expected_id,),
        )

    assert scan("SELECT id, amount, region FROM public.sales")["changed_queries"] == 1
    assert scan("SELECT id, amount FROM public.sales")["changed_queries"] == 1

    with database.get_db() as db:
        actions = db.execute(
            """SELECT id, status FROM actions
                WHERE type='changed_query' ORDER BY id"""
        ).fetchall()
    assert [(row["id"], row["status"]) for row in actions] == [
        (expected_id, "expected"),
        (expected_id + 1, "resolved"),
    ]


def test_mv_action_resolves_when_source_leaves_active_dependency_closure(
    query_db,
    monkeypatch,
):
    monkeypatch.setattr(pg_deps, "PGHOST", "db.internal")
    monkeypatch.setattr(pg_deps, "PGPORT", 5432)
    monkeypatch.setattr(pg_deps, "PGDATABASE", "warehouse")
    monkeypatch.setattr(pg_deps, "UPLOAD_PGHOST", "db.internal")
    monkeypatch.setattr(pg_deps, "UPLOAD_PGPORT", 5432)
    with database.get_db() as db:
        for source_id, relation in ((10, "consumer_mv"), (11, "upstream_mv")):
            db.execute(
                """INSERT INTO sources
                       (id, name, type, connection_info, discovered_by, archived)
                   VALUES (?, ?, 'postgresql', ?, 'scan', 0)""",
                (source_id, f"public.{relation}", f"public.{relation}"),
            )
            upsert_postgres_identity(
                db,
                source_id=source_id,
                server=pg_deps.PGHOST,
                database=pg_deps.PGDATABASE,
                schema="public",
                relation=relation,
                relation_kind="materialized_view",
            )
        db.execute("INSERT INTO reports (id, name, archived) VALUES (1, 'MV Report', 0)")
        db.execute(
            """INSERT INTO report_tables(report_id, table_name, source_id)
               VALUES (1, 'Consumer', 10)"""
        )

    dependency = [
        ("public", "consumer_mv", "public", "upstream_mv", "m"),
    ]

    def scan(dependencies, upstream_sql):
        connection = _CatalogConnection(
            dependencies,
            [
                ("public", "consumer_mv", "SELECT * FROM public.upstream_mv"),
                ("public", "upstream_mv", upstream_sql),
            ],
        )
        monkeypatch.setattr(pg_deps, "_get_pg_connection", lambda: connection)
        return pg_deps.scan_pg_dependencies()

    assert scan(dependency, "SELECT id FROM public.orders")["changed_queries"] == 0
    assert scan(dependency, "SELECT id, amount FROM public.orders")["changed_queries"] == 1
    with database.get_db() as db:
        action_id = int(
            db.execute(
                """SELECT id FROM actions
                    WHERE source_id=11 AND type='changed_query' AND status='open'"""
            ).fetchone()["id"]
        )

    removed = scan([], "SELECT id, amount FROM public.orders")

    assert removed["status"] == "completed"
    assert removed["databases"][pg_deps.PGDATABASE][
        "inactive_changed_query_actions_resolved"
    ] == 1
    with database.get_db() as db:
        status = db.execute(
            "SELECT status FROM actions WHERE id=?",
            (action_id,),
        ).fetchone()["status"]
    assert status == "resolved"


def test_upstream_mv_uses_linked_report_owner_and_impact_context(query_db, monkeypatch):
    with database.get_db() as db:
        db.execute(
            """INSERT INTO sources (id, name, type, connection_info, discovered_by, archived)
               VALUES (10, 'public.consumer_mv', 'postgresql', 'public.consumer_mv', 'scan', 0)"""
        )
        db.execute(
            """INSERT INTO sources (id, name, type, connection_info, discovered_by, archived)
               VALUES (11, 'public.sales_mv', 'postgresql', 'public.sales_mv', 'scan', 0)"""
        )
        db.execute(
            "INSERT INTO reports (id, name, owner, archived) VALUES (1, 'Impact Report', 'Report Owner', 0)"
        )
        db.execute(
            "INSERT INTO report_tables (report_id, table_name, source_id) VALUES (1, 'Consumer', 10)"
        )
        upsert_postgres_identity(
            db,
            source_id=10,
            server=pg_deps.PGHOST,
            database=pg_deps.PGDATABASE,
            schema="public",
            relation="consumer_mv",
            relation_kind="materialized_view",
        )
        upsert_postgres_identity(
            db,
            source_id=11,
            server=pg_deps.PGHOST,
            database=pg_deps.PGDATABASE,
            schema="public",
            relation="sales_mv",
            relation_kind="materialized_view",
        )

    dependencies = [("public", "consumer_mv", "public", "sales_mv", "m")]
    baseline_connection = _CatalogConnection(dependencies, [
        ("public", "consumer_mv", "SELECT * FROM public.sales_mv"),
        ("public", "sales_mv", "SELECT id, amount FROM public.sales"),
    ])
    monkeypatch.setattr(pg_deps, "_get_pg_connection", lambda: baseline_connection)
    assert pg_deps.scan_pg_dependencies()["changed_queries"] == 0

    changed_connection = _CatalogConnection(dependencies, [
        ("public", "consumer_mv", "SELECT * FROM public.sales_mv"),
        ("public", "sales_mv", "SELECT id, amount, region FROM public.sales"),
    ])
    monkeypatch.setattr(pg_deps, "_get_pg_connection", lambda: changed_connection)
    assert pg_deps.scan_pg_dependencies()["changed_queries"] == 1

    mv_action = next(action for action in list_actions(status="open") if action.type == "changed_query")
    assert mv_action.source_id == 11
    assert mv_action.assigned_to == "Report Owner"
    assert mv_action.report_names == ["Impact Report"]


def test_startup_restores_counter_dropped_by_the_retired_removal(query_db):
    # Databases that ran the late-August removal lost this column, and the
    # scanner and Alert analysis read it again.
    with database.get_db() as db:
        db.execute("ALTER TABLE scan_runs DROP COLUMN changed_queries")
    database.init_db()
    with database.get_db() as db:
        db.execute("INSERT INTO scan_runs (status, changed_queries) VALUES ('completed', 2)")
        assert db.execute(
            "SELECT changed_queries FROM scan_runs ORDER BY id DESC LIMIT 1"
        ).fetchone()["changed_queries"] == 2
