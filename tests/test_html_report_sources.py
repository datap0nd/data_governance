"""What an HTML report reads: names from its refresh, checked and linked as sources for Pipelines.

Synthetic fixtures only: a disposable SQLite database, fictional relations and
people, console lines posted the way a worker posts them, and a stand-in for
the PostgreSQL catalog that answers from a dictionary. No repository and no
database server is contacted.
"""
from __future__ import annotations

import json

import pytest

from app import config, database, html_report_sources as sources
from app.routers import flows, lineage
from app.scanner import pg_deps, report_source_identities
from app.scanner import pipeline_insights as insights_scanner
from app.source_identity import upsert_postgres_identity
from test_flows import _request, flow_db  # noqa: F401  (fixture)
from test_html_reports import KEY, VIEW, WORKER, _configure, _flow, _post, _report_block, _running, queue, tokens  # noqa: F401

pytestmark = pytest.mark.usefixtures("skip_flow_files")

SERVER = "db.example.test"
DATABASE = "analytics"


@pytest.fixture(autouse=True)
def reporting_database(monkeypatch):
    """One fictional server holds both the reporting database and the Flow targets."""
    for name, value in (("PGHOST", SERVER), ("PGPORT", "5432"), ("PGDATABASE", DATABASE),
                        ("UPLOAD_PGHOST", SERVER), ("UPLOAD_PGPORT", "5432")):
        monkeypatch.setattr(config, name, value)
        if hasattr(lineage, name):
            monkeypatch.setattr(lineage, name, value)
    # No test starts a background check: each calls reconcile itself.
    monkeypatch.setattr(sources, "start_catalog_check", lambda report_id: None)


class Catalog:
    """Answers the two read-only catalog queries from a dictionary of relations."""

    def __init__(self, relations, search_path=("reporting",)):
        self.relations, self.search_path, self.asked, self.closed = relations, search_path, [], False

    def cursor(self):
        return self

    def execute(self, sql, parameters):
        assert "pg_catalog.pg_class" in sql and not any(
            word in sql.upper() for word in ("INSERT", "UPDATE ", "DELETE", "CREATE", "DROP", "ALTER", "REFRESH"))
        self.asked.append(parameters)
        self.rows = []
        if len(parameters) == 2:
            for ordinal, pair in enumerate(zip(*parameters), start=1):
                if pair in self.relations:
                    self.rows.append((ordinal, *pair, self.relations[pair]))
        else:
            for ordinal, name in enumerate(parameters[0], start=1):
                for schema in self.search_path:
                    if (schema, name) in self.relations:
                        self.rows.append((ordinal, schema, name, self.relations[(schema, name)]))
                        break

    def fetchall(self):
        return self.rows

    def close(self):
        self.closed = True


def _source(db, source_id, schema, relation, kind="table", database_name=DATABASE):
    db.execute(
        """INSERT INTO sources (id, name, type, connection_info, discovered_by, archived)
           VALUES (?, ?, 'postgresql', ?, 'pg_deps', 0)""",
        (source_id, f"{schema}.{relation}" + ("" if database_name in (DATABASE, "finance_db") else f" [{database_name}]"),
         f"{SERVER}/{database_name}/{schema}.{relation}"),
    )
    upsert_postgres_identity(db, source_id=source_id, server=SERVER, database=database_name,
                             schema=schema, relation=relation, relation_kind=kind)


def _warehouse():
    """A materialized view built from a table that a Flow loads."""
    with database.get_db() as db:
        _source(db, 10, "public", "mv_trade_in_value", "materialized_view")
        _source(db, 11, "staging", "trade_in_raw")
        db.execute(
            "INSERT INTO source_dependencies (source_id, depends_on_id, discovered_by) VALUES (10, 11, 'pg_matviews')")
        db.execute("""INSERT INTO flow_sites (id, name, adapter, base_url) VALUES (90, 'Portal', 'web_export', 'https://example.test')""")
        db.execute("""INSERT INTO flow_reports (id, site_id, name, report_url)
                      VALUES (1, 90, 'Trade-in export', 'https://example.test/trade-in')""")
        db.execute(
            """INSERT INTO flows (id, name, site_id, report_id, target_folder, filename_template,
                                  sql_handoff_enabled, sql_database, sql_schema, sql_table, last_status)
               VALUES (500, 'Trade-in loader', 90, 1, '/tmp', 'trade_in.csv', 1, ?, 'staging', 'trade_in_raw', 'succeeded')""",
            (DATABASE,),
        )


def _line(relations=None, *, report=KEY, found_by="scan", complete=False, **extra):
    payload = {"version": 1, "report": report, **extra}
    if found_by:
        payload["found_by"] = found_by
    if relations is not None:
        payload["relations"] = relations
    if complete:
        payload.update(scan="complete", commit="0123456789abcdef0123456789abcdef01234567")
    return "METRONOME_SOURCE " + json.dumps(payload)


def _refresh(flow_id, lines, status="succeeded"):
    """One refresh as a worker reports it: console lines, then the run's result."""
    run_id = flows.queue_flow_run(flow_id, actor="Analyst")["id"]
    _running(run_id)
    _post(run_id, [(index, "stdout", text) for index, text in enumerate(lines)])
    flows.update_run(WORKER, run_id, flows.WorkerProgress(status=status, progress={"stage": "python_complete"}))
    return run_id


def _report_id(flow_id):
    with database.get_db() as db:
        return int(db.execute("SELECT id FROM reports WHERE refresh_flow_id=?", (flow_id,)).fetchone()["id"])


def _tables(report_id):
    with database.get_db() as db:
        return {row["table_name"]: (row["source_id"], row["source_expression"]) for row in db.execute(
            "SELECT table_name, source_id, source_expression FROM report_tables WHERE report_id=?", (report_id,))}


def _statuses(report_id):
    with database.get_db() as db:
        return {row["reference"]: row["status"] for row in db.execute(
            "SELECT reference, status FROM html_report_references WHERE report_id=?", (report_id,))}


# --- Names -----------------------------------------------------------------------

@pytest.mark.parametrize("text, parts", [
    ("sales.daily_summary", ("sales", "daily_summary")),
    ("Sales.Daily_Summary", ("sales", "daily_summary")),          # PostgreSQL folds unquoted names
    ('"Ops"."Weekly KPI"', ("Ops", "Weekly KPI")),                # quoted names keep their spelling
    ("analytics.public.mv_trade_in_value", ("analytics", "public", "mv_trade_in_value")),
    ("daily_totals", ("daily_totals",)),
    ("a.b.c.d", None), ("sales.", None), ("sales..x", None), ("1abc.x", None), ("x;drop table y", None),
    ('sales."a""b"', None), ("sales.x y", None), ("", None), (None, None), (["sales.x"], None),
])
def test_a_name_is_one_to_three_plain_parts(text, parts):
    assert sources.parse_reference(text) == parts
    if parts:
        assert sources.parse_reference(sources.canonical(parts)) == parts


def test_only_the_used_fields_of_a_line_are_read():
    state = sources.empty_state()
    assert sources.apply_line(state, "An ordinary line", KEY) is False
    assert sources.apply_line(state, _line(["sales.orders", {"name": "Ops.KPI", "file": "queries/kpi.sql:4"},
                                            {"name": "x;drop"}, 7], status="succeeded"), KEY) is True
    assert sources.apply_line(state, _line(["ops.kpi"], found_by=None), KEY) is True   # the files' evidence stays
    assert sources.apply_line(state, _line(["sales.other"], report="another_html"), KEY) is True
    assert sources.apply_line(state, _line(["sales.other"], version=2), KEY) is True
    assert sources.apply_line(state, "METRONOME_SOURCE {truncated", KEY) is True
    assert sources.apply_line(state, "METRONOME_SOURCES are documented", KEY) is True
    assert sources.apply_line(state, _line("sales.orders"), KEY) is True
    assert state["relations"] == {
        "sales.orders": {"file": "", "found_by": "scan"},
        "ops.kpi": {"file": "queries/kpi.sql:4", "found_by": "scan"},
    }
    assert (state["malformed"], state["ignored"], state["complete"]) == (5, 2, False)
    sources.apply_line(state, _line([{"name": "sales.late", "file": "token=abc123secret refresh.py"}],
                                    found_by=None), KEY)
    assert state["relations"]["sales.late"] == {"file": "token=[redacted] refresh.py", "found_by": "script"}
    sources.apply_line(state, _line(complete=True, dropped=3), KEY)
    assert state["complete"] is True and state["commit"].startswith("0123456") and state["dropped"] == 3
    # A run never keeps more names than the limit, whatever a script prints.
    sources.apply_line(state, _line([f"bulk.t{index}" for index in range(450)], found_by=None), KEY)
    assert len(state["relations"]) == sources.MAX_REFERENCES and state["dropped"] > 3
    assert sources.load_state(json.loads(json.dumps(state)))["relations"] == state["relations"]


# --- A refresh links what the catalog confirms -----------------------------------

def test_a_refresh_links_the_report_down_to_the_flows(flow_db, queue):
    _configure()
    _warehouse()
    saved = flows.create_flow(_flow(), _request())
    report_id = _report_id(saved["id"])
    before = lineage.get_lineage_diagram(report_id)
    assert before["html_sources"]["read"] is False and before["tables"] == [] and before["sources"] == []

    lines = [
        _line([{"name": "public.mv_trade_in_value", "file": "refresh_and_deploy.py:14"},
               {"name": "sales.orders", "file": "queries/orders.sql:2"},
               {"name": "os.path", "file": "refresh_and_deploy.py:3"},
               {"name": "daily_totals", "file": "refresh_and_deploy.py:20"}]),
        _line(complete=True),
    ]
    run_id = _refresh(saved["id"], lines)
    # Straight after the run, without asking PostgreSQL: the view Metronome
    # already knows is linked, the rest wait.
    assert _statuses(report_id) == {"public.mv_trade_in_value": "linked", "sales.orders": "unverified",
                                    "os.path": "unverified", "daily_totals": "unverified"}
    assert _tables(report_id) == {
        "public.mv_trade_in_value": (10, "HTML report: read in the repository at refresh_and_deploy.py:14")}
    diagram = lineage.get_lineage_diagram(report_id)
    assert [item["name"] for item in diagram["sources"]] == ["public.mv_trade_in_value", "staging.trade_in_raw"]
    assert [(item["source_id"], item["depends_on_id"]) for item in diagram["source_deps"]] == [(10, 11)]
    assert [(item["name"], item["target_source_ids"]) for item in diagram["flows"]] == [("Trade-in loader", [11])]
    assert diagram["refresh_flow"]["name"] == "Trade-in value"
    block = diagram["html_sources"]
    assert (block["read"], block["run_id"], block["complete"]) == (True, run_id, True)
    assert block["commit"].startswith("0123456") and block["counts"]["linked"] == 1
    assert diagram["tables"][0]["html_source"] == {"found_by": "scan", "evidence": "refresh_and_deploy.py:14"}
    assert flows.get_run(run_id)["html_report"]["sources"] == {
        "names": 4, "complete": True, "malformed": 0, "ignored": 0, "dropped": 0}

    # The catalog confirms a table Metronome had never seen and resolves the
    # name without a schema through the account's search path.
    catalog = Catalog({("public", "mv_trade_in_value"): "m", ("sales", "orders"): "r",
                       ("reporting", "daily_totals"): "v"})
    result = sources.reconcile(report_id, connect=lambda: catalog)
    assert (result["status"], result["catalog"], result["linked"], result["not_found"]) == ("completed", "read", 3, 1)
    assert catalog.closed and len(catalog.asked) == 2
    assert _statuses(report_id) == {"public.mv_trade_in_value": "linked", "sales.orders": "linked",
                                    "os.path": "not_found", "daily_totals": "linked"}
    tables = _tables(report_id)
    assert set(tables) == {"public.mv_trade_in_value", "sales.orders", "reporting.daily_totals"}
    with database.get_db() as db:
        created = {row["name"]: dict(row) for row in db.execute(
            """SELECT s.name, s.discovered_by, spi.relation_kind, spi.database_name,
                      (SELECT message FROM source_probes WHERE source_id=s.id) AS message
                 FROM sources s JOIN source_postgres_identities spi ON spi.source_id=s.id WHERE s.id > 11""")}
    assert created["sales.orders"] == {"name": "sales.orders", "discovered_by": "pg_deps", "relation_kind": "table",
                                       "database_name": DATABASE, "message": "Read by an HTML report"}
    assert created["reporting.daily_totals"]["relation_kind"] == "view"
    # "os.path" was never made a source.
    assert "os.path" not in created and len(created) == 2
    assert len(lineage.get_lineage_diagram(report_id)["sources"]) == 4


def test_a_later_refresh_replaces_what_an_earlier_one_found(flow_db, queue):
    _configure()
    _warehouse()
    saved = flows.create_flow(_flow(), _request())
    report_id = _report_id(saved["id"])
    with database.get_db() as db:
        _source(db, 12, "sales", "orders")
        _source(db, 13, "sales", "returns")
        db.execute("INSERT INTO sources (id, name, type, discovered_by) VALUES (14, 'Budget workbook', 'excel', 'manual')")
        db.execute("""INSERT INTO report_tables (report_id, table_name, source_id, source_expression)
                      VALUES (?, 'Budget workbook', 14, 'manual entry')""", (report_id,))
    _refresh(saved["id"], [_line(["public.mv_trade_in_value", "sales.orders"]), _line(complete=True),
                           _line(["sales.returns"], found_by=None)])
    assert set(_tables(report_id)) == {"Budget workbook", "public.mv_trade_in_value", "sales.orders", "sales.returns"}
    assert _tables(report_id)["sales.returns"][1] == "HTML report: declared by the refresh script"

    # A failed refresh read the repository again, but its script never got to
    # say what it reads: the declared name stays, the dropped query goes.
    _refresh(saved["id"], [_line(["public.mv_trade_in_value"]), _line(complete=True)], status="failed")
    assert set(_tables(report_id)) == {"Budget workbook", "public.mv_trade_in_value", "sales.returns"}

    # A refresh that never read the repository (the pull failed) changes nothing.
    _refresh(saved["id"], ["Metronome could not prepare the repository"], status="failed")
    assert set(_tables(report_id)) == {"Budget workbook", "public.mv_trade_in_value", "sales.returns"}

    # A successful one is the whole truth: the script declared nothing this time.
    _refresh(saved["id"], [_line(["public.mv_trade_in_value"]), _line(complete=True)])
    assert set(_tables(report_id)) == {"Budget workbook", "public.mv_trade_in_value"}
    assert _tables(report_id)["Budget workbook"] == (14, "manual entry")   # a hand-made link is never removed


def test_a_reading_that_stopped_early_removes_nothing(flow_db, queue):
    _configure()
    _warehouse()
    saved = flows.create_flow(_flow(), _request())
    report_id = _report_id(saved["id"])
    with database.get_db() as db:
        _source(db, 12, "sales", "orders")
        _source(db, 13, "sales", "returns")
    _refresh(saved["id"], [_line(["public.mv_trade_in_value", "sales.orders"]), _line(complete=True)])
    # The next reading hit the file or time limit before it reached the query on sales.orders.
    run_id = _refresh(saved["id"], [_line(["sales.returns"]),
                                    _line(scan="partial", commit="89abcdef0123456789abcdef0123456789abcdef")])
    assert set(_tables(report_id)) == {"public.mv_trade_in_value", "sales.orders", "sales.returns"}
    with database.get_db() as db:
        block = sources.lineage_block(db, report_id)
    assert (block["run_id"], block["complete"], block["commit"][:8]) == (run_id, False, "89abcdef")


def test_a_link_made_by_hand_stays_when_the_report_also_reads_it(flow_db, queue):
    _configure()
    _warehouse()
    saved = flows.create_flow(_flow(), _request())
    report_id = _report_id(saved["id"])
    with database.get_db() as db:
        _source(db, 12, "sales", "orders")
        db.execute("""INSERT INTO report_tables (report_id, table_name, source_id, source_expression)
                      VALUES (?, 'sales.orders', 12, 'manual entry')""", (report_id,))
    _refresh(saved["id"], [_line(["sales.orders", "public.mv_trade_in_value"]), _line(complete=True)])
    assert _tables(report_id)["sales.orders"] == (12, "manual entry")
    # The query goes away; the link a person made does not.
    _refresh(saved["id"], [_line(["public.mv_trade_in_value"]), _line(complete=True)])
    assert _tables(report_id)["sales.orders"] == (12, "manual entry")
    assert set(_tables(report_id)) == {"sales.orders", "public.mv_trade_in_value"}


def test_lines_that_arrive_after_the_result_still_count(flow_db, queue):
    _configure()
    _warehouse()
    saved = flows.create_flow(_flow(), _request())
    report_id = _report_id(saved["id"])
    run_id = flows.queue_flow_run(saved["id"], actor="Analyst")["id"]
    _running(run_id)
    flows.update_run(WORKER, run_id, flows.WorkerProgress(status="succeeded", progress={"stage": "python_complete"}))
    assert _tables(report_id) == {}
    final = flows.WorkerLive(final=True, lines=[
        flows.LiveLine(line_no=1, stream="stdout", text=_line(["public.mv_trade_in_value"]), pid=7,
                       at="2026-11-17T08:00:01+00:00"),
        flows.LiveLine(line_no=2, stream="stdout", text=_line(complete=True), pid=7, at="2026-11-17T08:00:02+00:00"),
    ])
    assert flows.update_run_live(WORKER, run_id, final)["accepted"] is True
    assert set(_tables(report_id)) == {"public.mv_trade_in_value"}


def test_an_unreadable_catalog_keeps_what_was_confirmed(flow_db, queue):
    _configure()
    _warehouse()
    saved = flows.create_flow(_flow(), _request())
    report_id = _report_id(saved["id"])
    _refresh(saved["id"], [_line(["sales.orders", "public.mv_trade_in_value"]), _line(complete=True)])
    sources.reconcile(report_id, connect=lambda: Catalog({("sales", "orders"): "r", ("public", "mv_trade_in_value"): "m"}))
    assert set(_tables(report_id)) == {"public.mv_trade_in_value", "sales.orders"}

    class Broken(Catalog):
        def execute(self, sql, parameters):
            raise RuntimeError("connection reset password=hunter2")

    for connect in (lambda: None, lambda: Broken({})):
        result = sources.reconcile(report_id, connect=connect)
        assert (result["status"], result["catalog"]) == ("completed_with_warnings", "unavailable")
        assert set(_tables(report_id)) == {"public.mv_trade_in_value", "sales.orders"}
    # A relation that was dropped is unlinked once the catalog answers again.
    sources.reconcile(report_id, connect=lambda: Catalog({("public", "mv_trade_in_value"): "m"}))
    assert _statuses(report_id)["sales.orders"] == "linked"   # still a known source of the database
    with database.get_db() as db:
        db.execute("UPDATE sources SET archived=1 WHERE name='sales.orders'")
    sources.reconcile(report_id, connect=lambda: Catalog({("public", "mv_trade_in_value"): "m"}))
    assert _statuses(report_id)["sales.orders"] == "not_found" and set(_tables(report_id)) == {"public.mv_trade_in_value"}
    assert sources.reconcile_quietly(report_id)["catalog"] in ("unavailable", "read")


def test_names_in_another_database_link_only_when_one_relation_has_them(flow_db, queue):
    _configure()
    with database.get_db() as db:
        _source(db, 20, "finance", "ledger", database_name="finance_db")
        _source(db, 21, "shared", "calendar", database_name="finance_db")
        _source(db, 22, "shared", "calendar", database_name="ops_db")
    saved = flows.create_flow(_flow(), _request())
    report_id = _report_id(saved["id"])
    _refresh(saved["id"], [_line(["finance.ledger", "shared.calendar", "ops_db.shared.calendar"]), _line(complete=True)])
    assert _statuses(report_id) == {"finance.ledger": "linked", "shared.calendar": "ambiguous",
                                    "ops_db.shared.calendar": "linked"}
    catalog = Catalog({})
    sources.reconcile(report_id, connect=lambda: catalog)
    # Only names of the reporting database are asked there.
    assert catalog.asked == [(["finance", "shared"], ["ledger", "calendar"])]
    assert _tables(report_id) == {
        "finance_db.finance.ledger": (20, "HTML report: read in the repository"),
        "ops_db.shared.calendar": (22, "HTML report: read in the repository"),
    }
    assert lineage.get_lineage_diagram(report_id)["html_sources"]["waiting"] == ["shared.calendar"]


def test_the_view_a_report_waits_for_is_a_source_before_any_refresh(flow_db, queue):
    _configure()
    _warehouse()
    saved = flows.create_flow(_flow(schedule_type="manual", html_report=_report_block(after_view=VIEW)), _request())
    report_id = _report_id(saved["id"])
    assert _tables(report_id) == {
        "public.mv_trade_in_value": (10, "HTML report: refreshes after this materialized view")}
    diagram = lineage.get_lineage_diagram(report_id)
    assert diagram["html_sources"]["read"] is False
    assert [item["name"] for item in diagram["flows"]] == ["Trade-in loader"]
    # The repository's own evidence replaces the schedule's once a refresh ran.
    _refresh(saved["id"], [_line([{"name": "public.mv_trade_in_value", "file": "refresh_and_deploy.py:9"}]),
                           _line(complete=True)])
    assert _tables(report_id)["public.mv_trade_in_value"][1].endswith("refresh_and_deploy.py:9")
    # Another schedule drops the view only when nothing else names it.
    flows.update_flow(saved["id"], _flow(), _request())
    assert set(_tables(report_id)) == {"public.mv_trade_in_value"}
    _refresh(saved["id"], [_line(complete=True)])
    assert _tables(report_id) == {}


def test_scanners_treat_an_html_report_as_already_identified(flow_db, queue, monkeypatch):
    _configure()
    _warehouse()
    saved = flows.create_flow(_flow(), _request())
    report_id = _report_id(saved["id"])
    _refresh(saved["id"], [_line(["public.mv_trade_in_value"]), _line(complete=True)])
    # The Power BI source-expression repair has nothing to repair or to warn about.
    result = report_source_identities.reconcile_report_postgres_identities(report_id)
    assert (result["status"], result["rows_examined"], result["issues"]) == ("completed", 0, [])
    # No AI explanation is requested for a "semantic model" an HTML report does not have.
    with database.get_db() as db:
        db.execute("INSERT INTO reports (id, name) VALUES (900, 'Sell-out Overview')")
        db.execute("""INSERT INTO report_tables (report_id, table_name, source_id, source_expression)
                      VALUES (900, 'Trade in', 10, 'let Source = ...')""")
    kinds = {(item["edge_kind"], item.get("report_id")) for item in insights_scanner.build_edge_candidates(schemas={}, definitions={})}
    assert ("report_table_source", 900) in kinds and ("report_table_source", report_id) not in kinds
    assert ("postgres_dependency", None) in kinds
    # An unreferenced relation a report once read is cleaned up like any scanner source.
    sources.reconcile(report_id, connect=lambda: Catalog({("public", "mv_trade_in_value"): "m"}))
    with database.get_db() as db:
        _source(db, 30, "sales", "orphan")
        removed = pg_deps._cleanup_database_orphans(db, server=SERVER, database=DATABASE)
        assert removed == 1 and db.execute("SELECT 1 FROM sources WHERE id=10").fetchone()
