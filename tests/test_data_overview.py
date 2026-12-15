"""Dashboard data: failed production Flows, tables and materialized views, data up to.

Synthetic fixtures only: a disposable SQLite database with fictional Flows,
sources and probe results, a temporary .sql file standing in for the super
view script, and a stand-in for the PostgreSQL session. No PostgreSQL server
is contacted.
"""
from __future__ import annotations

import json
from datetime import date, datetime, timedelta, timezone

import pytest

from app import data_overview as overview, database, flow_validation as validation, settings_registry
from app.routers import overview as api
from app.scanner import prober
from test_flow_validation import KB, MB, START, _make_flow, _run, _weeks, first_pass_done, flow_db  # noqa: F401  (fixtures)

pytestmark = pytest.mark.usefixtures("skip_flow_files")


def _relation(schema, relation, kind="table", *, last_write=None, database_name="analytics", archived=0):
    """One relation as the PostgreSQL scan records it, with one freshness check result."""
    with database.get_db() as db:
        source = db.execute("INSERT INTO sources (name, type, discovered_by, archived) VALUES (?, 'postgresql', 'pg_deps', ?)",
                            (f"{database_name}.{schema}.{relation}", archived)).lastrowid
        db.execute(
            """INSERT INTO source_postgres_identities (source_id, server_name, database_name, schema_name, relation_name, relation_kind)
               VALUES (?, 'bi-sql:5432', ?, ?, ?, ?)""", (source, database_name, schema, relation, kind))
        if last_write:
            db.execute("INSERT INTO source_probes (source_id, probed_at, last_data_at, row_count, status) VALUES (?, ?, ?, 10, 'fresh')",
                       (source, "2026-12-14T06:00:00", last_write))
    return source


def _items():
    return {item["name"]: item for item in overview.overview()["objects"]["items"]}


class _Session:
    """What a read-only PostgreSQL session returns for the script's query."""
    def __init__(self, columns, rows, error=None):
        self.columns, self.rows, self.error, self.queries, self.closed = columns, rows, error, [], False

    def cursor(self):
        return self

    @property
    def description(self):
        return [(name,) for name in self.columns]

    def execute(self, query):
        self.queries.append(query)
        if self.error:
            raise RuntimeError(self.error)

    def fetchmany(self, size):
        return self.rows[:size]

    def close(self):
        self.closed = True


@pytest.fixture
def script(tmp_path):
    """The super view script saved in Settings, as a team would write it."""
    file = tmp_path / "super_view.sql"
    file.write_text(
        "-- how far each table goes; maintained by the BI team\n"
        "DROP MATERIALIZED VIEW IF EXISTS public.super_view;\n"
        "CREATE MATERIALIZED VIEW public.super_view AS\n"
        "SELECT 'staging.sales_raw' AS object_name, max(week_end) AS up_to FROM staging.sales_raw\n"
        "UNION ALL SELECT 'mv_sales', max(week_end) FROM reporting.mv_sales\n"
        "WITH DATA;\n"
        "CREATE INDEX ON public.super_view (object_name);\n", encoding="utf-8")
    settings_registry.save({overview.SCRIPT: str(file)})
    return file


# --- Failed Flows ------------------------------------------------------------------

def test_failed_flows_are_production_flows_whose_last_finished_run_failed(flow_db):
    failing = _make_flow(1, "Sales weekly")
    _run(failing, status="succeeded", day=0, check=False)
    _run(failing, status="failed", day=1, check=False)
    _run(failing, status="running", day=2, check=False)     # a rerun in progress does not clear it
    recovered = _make_flow(2, "Stock daily")
    _run(recovered, status="failed", day=0, check=False)
    _run(recovered, status="succeeded", day=1, check=False)
    draft = _make_flow(3, "Being built", classification="draft")
    _run(draft, status="failed", day=1, check=False)
    tested = _make_flow(4, "Tested remotely")
    _run(tested, status="succeeded", day=0, check=False)
    _run(tested, status="failed", day=1, trigger="remote_test", check=False)
    _make_flow(5, "Never ran")

    found = overview.overview()["failed_flows"]
    assert found["count"] == 1
    assert [(item["id"], item["name"]) for item in found["flows"]] == [(1, "Sales weekly")]
    assert found["flows"][0]["failed_at"] == "2026-12-02T05:30:00Z"
    assert (found["flows"][0]["owner_id"], found["flows"][0]["html_report"]) == (None, False)


# --- Whose ---------------------------------------------------------------------------------

def _people(*names):
    with database.get_db() as db:
        return [db.execute("INSERT INTO people (name, role) VALUES (?, 'BI')", (name,)).lastrowid for name in names]


def _reads(view, *relations):
    """The view is built on these relations, as the dependency scan records it."""
    with database.get_db() as db:
        db.executemany("INSERT INTO source_dependencies (source_id, depends_on_id) VALUES (?, ?)",
                       [(view, relation) for relation in relations])


def test_a_table_belongs_to_the_owner_of_its_flow_and_a_view_to_the_owners_of_what_it_reads(flow_db):
    ana, omar, sara = _people("Ana Costa", "Omar Haddad", "Sara Nasser")
    sales = _relation("staging", "sales_raw")
    stock = _relation("staging", "stock")
    _relation("staging", "untouched")
    unowned = _relation("staging", "targets")
    _make_flow(1, "Sales weekly", owner_person_id=ana, sql_target_source_id=sales)
    _make_flow(2, "Stock daily", owner_person_id=omar, sql_table="stock")
    _make_flow(3, "Targets", sql_table="targets")                                   # a Flow nobody owns
    _make_flow(4, "Being built", owner_person_id=sara, sql_table="untouched", classification="draft")
    mv_sales = _relation("reporting", "mv_sales", "materialized_view")
    mv_cover = _relation("reporting", "mv_stock_cover", "materialized_view")
    mv_top = _relation("reporting", "mv_board", "materialized_view")
    mv_alone = _relation("reporting", "mv_calendar", "materialized_view")
    _reads(mv_sales, sales)
    _reads(mv_cover, sales, stock, unowned)
    _reads(mv_top, mv_cover)                                                         # through another view
    _reads(mv_alone, mv_alone)                                                       # a loop in the scan is harmless

    owners = {name: item["owner_ids"] for name, item in _items().items()}
    assert owners == {
        "staging.sales_raw": [ana], "staging.stock": [omar], "staging.targets": [], "staging.untouched": [],
        "reporting.mv_sales": [ana], "reporting.mv_stock_cover": [ana, omar], "reporting.mv_board": [ana, omar],
        "reporting.mv_calendar": [],
    }
    data = overview.overview()
    assert data["people"] == [{"id": ana, "name": "Ana Costa"}, {"id": omar, "name": "Omar Haddad"}, {"id": sara, "name": "Sara Nasser"}]


def test_a_view_a_flow_refreshes_and_an_owner_named_on_the_sources_page_count_too(flow_db):
    ana, omar = _people("Ana Costa", "Omar Haddad")
    _relation("reporting", "mv_sales", "materialized_view")
    named = _relation("staging", "manual_targets")
    _relation("staging", "someone_else")
    flow = _make_flow(1, "Sales weekly", owner_person_id=ana, sql_table="not_scanned")
    run = _run(flow, check=False)
    draft_run = _run(_make_flow(2, "Draft", owner_person_id=omar, classification="draft", sql_table="x"), check=False)
    with database.get_db() as db:
        for number, (run_id, status) in enumerate([(run, "succeeded"), (draft_run, "succeeded")]):
            db.execute(
                """INSERT INTO flow_run_view_refreshes (run_id, sequence_no, database_name, schema_name, view_name, status, finished_at)
                   VALUES (?, ?, 'analytics', 'reporting', 'MV_Sales', ?, '2026-12-14T08:30:00')""", (run_id, number, status))
        db.execute("UPDATE sources SET owner=' omar haddad ' WHERE id=?", (named,))
        db.execute("UPDATE sources SET owner='Someone who is not a user' WHERE name='analytics.staging.someone_else'")

    owners = {name: item["owner_ids"] for name, item in _items().items()}
    assert owners == {"reporting.mv_sales": [ana], "staging.manual_targets": [omar], "staging.someone_else": []}


def test_every_flow_that_loads_a_table_gives_it_an_owner_and_a_plain_view_passes_owners_on(flow_db):
    ana, omar, sara = _people("Ana Costa", "Omar Haddad", "Sara Nasser")
    shared = _relation("staging", "sales_raw")
    _make_flow(1, "Sales EU", owner_person_id=ana, sql_target_source_id=shared)
    _make_flow(2, "Sales US", owner_person_id=omar)                                  # the same table, found by name
    _make_flow(3, "Sales, nobody's")
    plain = _relation("reporting", "v_sales_clean", "view")
    through = _relation("reporting", "mv_sales_by_week", "materialized_view")
    _reads(plain, shared)
    _reads(through, plain)                                                           # table -> plain view -> materialized view
    retired = _relation("staging", "old_targets", archived=1)
    with database.get_db() as db:
        db.execute("UPDATE sources SET owner='Sara Nasser' WHERE id=?", (retired,))
    still = _relation("reporting", "mv_targets", "materialized_view")
    _reads(still, retired)

    items = _items()
    assert sorted(items) == ["reporting.mv_sales_by_week", "reporting.mv_targets", "staging.sales_raw"]   # the plain view is not listed
    assert items["staging.sales_raw"]["owner_ids"] == [ana, omar]
    assert items["staging.sales_raw"]["flow_name"] == "Sales EU", "the Flow column still names one Flow"
    assert items["reporting.mv_sales_by_week"]["owner_ids"] == [ana, omar]
    assert items["reporting.mv_targets"]["owner_ids"] == [sara], "what a view reads counts even when that table is no longer listed"


# --- What needs someone ------------------------------------------------------------------------

def _reasons(item):
    return [(reason["kind"], reason["flow_name"], reason.get("count")) for reason in item["attention"]]


def test_a_table_and_every_view_built_on_it_say_which_flow_behind_them_needs_someone(flow_db):
    sales = _relation("staging", "sales_raw")
    stock = _relation("staging", "stock")
    _relation("staging", "untouched")
    [omar] = _people("Omar Haddad")
    selling = _make_flow(1, "Sales weekly", sql_target_source_id=sales, owner_person_id=omar)
    stocking = _make_flow(2, "Stock daily", sql_table="stock")
    plain = _relation("reporting", "v_sales_clean", "view")
    weekly = _relation("reporting", "mv_sales_by_week", "materialized_view")
    cover = _relation("reporting", "mv_stock_cover", "materialized_view")
    _relation("reporting", "mv_calendar", "materialized_view")
    _reads(plain, sales)
    _reads(weekly, plain)
    _reads(cover, weekly, stock)
    _run(selling, _weeks(50, w17=100 * KB))                 # one issue to review
    _run(stocking, status="failed", check=False)

    items = _items()
    assert _reasons(items["staging.sales_raw"]) == [("review", "Sales weekly", 1)]
    assert _reasons(items["staging.stock"]) == [("failed", "Stock daily", None)]
    assert _reasons(items["reporting.mv_sales_by_week"]) == [("review", "Sales weekly", 1)], "through a plain view"
    assert _reasons(items["reporting.mv_stock_cover"]) == [("review", "Sales weekly", 1), ("failed", "Stock daily", None)]
    assert items["staging.untouched"]["attention"] == [] and items["reporting.mv_calendar"]["attention"] == []
    # Each reason says whose Flow it is, so the page can show that person's cards.
    assert [reason["owner_id"] for reason in items["reporting.mv_stock_cover"]["attention"]] == [omar, None]
    assert items["staging.stock"]["attention"][0]["html_report"] is False, "an ordinary Flow is in the Flows list"

    # A valid issue still to fix keeps the mark, with its own word; fixed or invalid, it goes.
    [issue] = validation.listing("open")["issues"]
    validation.decide(issue["id"], "valid", "Ana Costa")
    assert _reasons(_items()["reporting.mv_sales_by_week"]) == [("fix", "Sales weekly", 1)]
    _run(selling, _weeks(50), day=1)
    validation.decide(issue["id"], "fixed", "Ana Costa", "Week 17 downloaded again")
    _run(stocking, status="succeeded", day=1, check=False)
    assert all(item["attention"] == [] for item in _items().values())


def _html_report(name, flow_id, *sources, owner=None, published="2026-12-14T05:00:00", last="succeeded", archived=0):
    """An HTML report as its refresh Flow records it, with one finished refresh and what it reads."""
    _make_flow(flow_id, name, owner_person_id=owner, sql_handoff_enabled=0,
               html_report_json=json.dumps({"report_key": name}))
    job = json.dumps({"html_report": {"report_key": name, "publishes": 1}})
    with database.get_db() as db:
        report = db.execute(
            "INSERT INTO reports (name, report_kind, refresh_flow_id, archived) VALUES (?, 'html', ?, ?)",
            (name, flow_id, archived)).lastrowid
        db.executemany("INSERT INTO report_tables (report_id, table_name, source_id) VALUES (?, ?, ?)",
                       [(report, f"t{source}", source) for source in sources])
        if published:
            db.execute("INSERT INTO flow_runs (flow_id, status, trigger_type, job_json, finished_at) VALUES (?, 'succeeded', 'schedule', ?, ?)",
                       (flow_id, job, published))
        if last != "succeeded":
            db.execute("INSERT INTO flow_runs (flow_id, status, trigger_type, job_json, finished_at) VALUES (?, ?, 'schedule', ?, '2026-12-14T09:00:00')",
                       (flow_id, last, job))
    return report


def test_an_html_report_shows_its_last_publish_how_far_its_data_goes_and_what_behind_it_needs_someone(flow_db, script, monkeypatch):
    [ana] = _people("Ana Costa")
    sales = _relation("staging", "sales_raw")
    stock = _relation("staging", "stock")
    view = _relation("reporting", "mv_sales", "materialized_view")
    _reads(view, sales)
    _make_flow(1, "Sales weekly", sql_target_source_id=sales)
    _run(1, _weeks(50, w17=100 * KB))
    monkeypatch.setattr(overview, "_connect", lambda _database: _Session(
        ["object_name", "up_to"], [("mv_sales", date(2026, 12, 13)), ("staging.stock", date(2026, 11, 30))]))
    overview.read_up_to()
    _html_report("Inflow outflow", 10, view, stock, owner=ana)
    _html_report("Price watch", 11, stock, last="failed")
    _html_report("Never refreshed", 12, published=None)
    _html_report("Retired", 13, view, archived=1)

    found = {item["name"]: item for item in overview.overview()["reports"]}
    assert list(found) == ["Inflow outflow", "Never refreshed", "Price watch"]
    inflow = found["Inflow outflow"]
    assert (inflow["kind"], inflow["owner_ids"], inflow["last_refreshed"]) == ("report", [ana], "2026-12-14T05:00:00Z")
    assert inflow["reads"] == ["reporting.mv_sales", "staging.stock"]
    assert inflow["data_up_to"] == "2026-11-30", "as current as the oldest thing it reads"
    assert _reasons(inflow) == [("review", "Sales weekly", 1)], "the Flow behind the view it reads"
    assert _reasons(found["Price watch"]) == [("failed", "Price watch", None)]
    # A failed report refresh is shown on Flows > HTML Reports, so the page is told it is one.
    assert found["Price watch"]["attention"][0]["html_report"] is True
    assert [(item["name"], item["html_report"]) for item in overview.overview()["failed_flows"]["flows"]] == [("Price watch", True)]
    assert found["Price watch"]["last_refreshed"] == "2026-12-14T05:00:00Z", "the failed refresh published nothing"
    never = found["Never refreshed"]
    assert (never["last_refreshed"], never["data_up_to"], never["reads"], never["attention"], never["owner_ids"]) == (None, None, [], [], [])


def test_what_only_the_script_names_has_no_owner(flow_db, script, monkeypatch):
    monkeypatch.setattr(overview, "_connect", lambda database_name: _Session(["object_name", "up_to"], [("staging.legacy", date(2026, 12, 1))]))
    overview.read_up_to()
    assert _items()["staging.legacy"]["owner_ids"] == []


# --- Tables and materialized views ----------------------------------------------------

def test_every_table_and_materialized_view_is_listed_with_its_last_write(flow_db):
    table = _relation("staging", "sales_raw", last_write="2026-12-14T03:10:00")
    _relation("reporting", "mv_sales", "materialized_view", last_write="2026-12-14 04:00:00")
    _relation("reporting", "v_sales", "view")                           # a plain view holds no data of its own
    _relation("staging", "retired", last_write="2026-01-01T00:00:00", archived=1)
    _relation("staging", "never_probed")
    with database.get_db() as db:
        # A later check that could not read the table does not erase what was seen.
        db.execute("INSERT INTO source_probes (source_id, probed_at, status, message) VALUES (?, '2026-12-14T09:00:00', 'unknown', 'x')", (table,))

    items = _items()
    assert sorted(items) == ["reporting.mv_sales", "staging.never_probed", "staging.sales_raw"]
    assert (items["staging.sales_raw"]["kind"], items["staging.sales_raw"]["last_refreshed"]) == ("table", "2026-12-14T03:10:00Z")
    assert (items["reporting.mv_sales"]["kind"], items["reporting.mv_sales"]["last_refreshed"]) == ("view", "2026-12-14T04:00:00Z")
    assert items["staging.never_probed"]["last_refreshed"] is None
    assert overview.overview()["objects"]["checked_at"] == "2026-12-14T09:00:00Z"


def test_a_refresh_metronome_ran_after_the_last_check_is_the_last_refresh(flow_db):
    _relation("reporting", "mv_sales", "materialized_view", last_write="2026-12-14T04:00:00")
    run = _run(_make_flow(), check=False)
    with database.get_db() as db:
        for sequence, (status, finished) in enumerate([("succeeded", "2026-12-14T08:30:00"), ("failed", "2026-12-14T11:00:00")]):
            db.execute(
                """INSERT INTO flow_run_view_refreshes (run_id, sequence_no, database_name, schema_name, view_name, status, finished_at)
                   VALUES (?, ?, 'analytics', 'reporting', 'mv_sales', ?, ?)""", (run, sequence, status, finished))
    item = _items()["reporting.mv_sales"]
    assert item["last_refreshed"] == "2026-12-14T08:30:00Z"      # the failed attempt at 11:00 refreshed nothing
    assert item["refreshed_from"] == "Refreshed by a Flow"


def test_a_table_names_the_flow_that_loads_it_and_what_is_wrong_with_it(flow_db):
    by_id = _relation("staging", "sales_raw")
    _relation("staging", "stock")
    _relation("staging", "untouched")
    sales = _make_flow(1, "Sales weekly", sql_table="anything", sql_target_source_id=by_id)
    stock = _make_flow(2, "Stock daily", sql_table="STOCK")                       # found by its table name
    _run(sales, _weeks(50, w17=100 * KB))                                        # one data issue
    _run(stock, status="failed", check=False)

    items = _items()
    assert (items["staging.sales_raw"]["flow_name"], items["staging.sales_raw"]["issues"], items["staging.sales_raw"]["flow_failed"]) == ("Sales weekly", 1, False)
    assert (items["staging.stock"]["flow_name"], items["staging.stock"]["issues"], items["staging.stock"]["flow_failed"]) == ("Stock daily", 0, True)
    assert (items["staging.untouched"]["flow_name"], items["staging.untouched"]["issues"]) == (None, 0)

    [issue] = validation.listing("open")["issues"]
    validation.decide(issue["id"], "invalid", "Ana Costa", "Week 17 is a short week")
    assert _items()["staging.sales_raw"]["issues"] == 0, "an accepted issue no longer marks the table"


def test_two_databases_are_told_apart_by_name(flow_db):
    _relation("staging", "sales_raw")
    _relation("staging", "sales_raw", database_name="archive")
    assert sorted(_items()) == ["analytics.staging.sales_raw", "archive.staging.sales_raw"]


# --- The super view script ------------------------------------------------------------

def test_only_the_scripts_query_is_taken_never_its_create_drop_or_index():
    assert overview.query_of(
        "/* header; with a semicolon */ DROP MATERIALIZED VIEW IF EXISTS s.v;\n"
        'CREATE MATERIALIZED VIEW IF NOT EXISTS "s"."super view" (name, up_to) AS\n'
        "  SELECT 'a;b' AS name, max(d) FROM \"x;y\" -- trailing; comment\n"
        "  UNION ALL SELECT 'c', max(d) FROM t\nWITH NO DATA;\nREFRESH MATERIALIZED VIEW s.v;"
    ) == "SELECT 'a;b' AS name, max(d) FROM \"x;y\" \n  UNION ALL SELECT 'c', max(d) FROM t"
    assert overview.query_of("create or replace view v as with x as (select 1) select * from x;") == "with x as (select 1) select * from x"
    assert overview.query_of("SET search_path = reporting; SELECT 1; SELECT name, up_to FROM super_view;") == "SELECT name, up_to FROM super_view"
    for nothing_to_run in ("", "REFRESH MATERIALIZED VIEW s.v;", "DELETE FROM t; DROP TABLE t;", "-- SELECT 1"):
        with pytest.raises(overview.ScriptError, match="no SELECT"):
            overview.query_of(nothing_to_run)


def test_name_and_date_are_found_whatever_the_columns_are_called():
    day, instant = date(2026, 12, 13), datetime(2026, 12, 13, 4, 5, tzinfo=timezone.utc)
    assert overview.rows_of(["object_name", "up_to"], [("staging.sales", day), ("mv", None)]) == [("staging.sales", "2026-12-13"), ("mv", None)]
    # Extra columns, the schema in its own column, a timestamp at midnight and one with a zone.
    assert overview.rows_of(["table_schema", "tbl", "row_count", "latest"],
                            [("staging", "sales", 5, datetime(2026, 12, 13)), ("public", "mv", 7, instant)]
                            ) == [("staging.sales", "2026-12-13"), ("public.mv", "2026-12-13T04:05:00Z")]
    assert overview.rows_of(["d", "t"], [("2026-12-01", "a"), ("2026-12-02", "b")]) == [("a", "2026-12-01"), ("b", "2026-12-02")]
    assert overview.rows_of(["name", "up_to"], []) == []
    with pytest.raises(overview.ScriptError, match="It returned: a, b"):
        overview.rows_of(["a", "b"], [(1, 2)])
    with pytest.raises(overview.ScriptError, match="a column with a date"):
        overview.rows_of(["name", "note"], [("staging.sales", "not a date")])


def test_the_script_gives_data_up_to_for_each_table_and_view(flow_db, script):
    _relation("staging", "sales_raw", last_write="2026-12-14T03:10:00")
    _relation("reporting", "mv_sales", "materialized_view")
    _relation("staging", "not_in_script")
    session = _Session(["object_name", "up_to"], [("Staging.Sales_Raw", date(2026, 12, 13)), ("mv_sales", date(2026, 12, 12)),
                                                 ("staging.unknown_to_scans", date(2025, 1, 31))])
    asked = []
    overview.read_up_to(lambda database_name: asked.append(database_name) or session)

    assert asked == [None], "an empty database setting means the connection's own database"
    [query] = session.queries
    assert query.startswith("SELECT 'staging.sales_raw' AS object_name") and query.endswith("FROM reporting.mv_sales")
    assert "CREATE" not in query and "DROP" not in query and "INDEX" not in query
    assert session.closed
    items = _items()
    assert items["staging.sales_raw"]["data_up_to"] == "2026-12-13"            # schema and name, any letter case
    assert items["reporting.mv_sales"]["data_up_to"] == "2026-12-12"           # the name alone
    assert items["staging.not_in_script"]["data_up_to"] is None
    # What the script names and no scan has listed is still shown.
    assert (items["staging.unknown_to_scans"]["kind"], items["staging.unknown_to_scans"]["data_up_to"]) == ("other", "2025-01-31")
    objects = overview.overview()["objects"]
    assert objects["up_to_configured"] is True and objects["up_to_error"] is None and objects["up_to_read_at"]

    settings_registry.save({overview.DATABASE: "warehouse"})
    overview.read_up_to(lambda database_name: asked.append(database_name) or session)
    assert asked[-1] == "warehouse"


def test_a_failed_read_keeps_the_last_dates_and_says_why(flow_db, script):
    _relation("staging", "sales_raw")
    overview.read_up_to(lambda _database: _Session(["object_name", "up_to"], [("staging.sales_raw", date(2026, 12, 13))]))

    overview.read_up_to(lambda _database: _Session([], [], error='relation "staging.sales_raw" does not exist\nLINE 4: ...'))
    objects = overview.overview()["objects"]
    assert objects["up_to_error"] == 'relation "staging.sales_raw" does not exist'
    assert _items()["staging.sales_raw"]["data_up_to"] == "2026-12-13"

    overview.read_up_to(lambda _database: None)
    assert overview.overview()["objects"]["up_to_error"].startswith("PostgreSQL could not be reached to run the script.")

    script.write_text("REFRESH MATERIALIZED VIEW public.super_view;", encoding="utf-8")
    overview.read_up_to(lambda _database: pytest.fail("a script without a query is never sent"))
    assert overview.overview()["objects"]["up_to_error"] == "The script holds no SELECT and no CREATE VIEW ... AS SELECT."

    script.unlink()
    overview.read_up_to(lambda _database: pytest.fail("no file, nothing to send"))
    assert overview.overview()["objects"]["up_to_error"].startswith("The script file cannot be read:")
    assert _items()["staging.sales_raw"]["data_up_to"] == "2026-12-13"

    # A good read clears the message.
    script.write_text("SELECT 1", encoding="utf-8")
    overview.read_up_to(lambda _database: _Session(["object_name", "up_to"], [("staging.sales_raw", date(2026, 12, 14))]))
    assert overview.overview()["objects"]["up_to_error"] is None
    assert _items()["staging.sales_raw"]["data_up_to"] == "2026-12-14"


def test_without_a_script_nothing_is_run_and_the_dashboard_says_so(flow_db):
    _relation("staging", "sales_raw")
    overview.read_up_to(lambda _database: pytest.fail("nothing is configured"))
    objects = overview.overview()["objects"]
    assert (objects["up_to_configured"], objects["up_to_error"], objects["up_to_read_at"]) == (False, None, None)
    assert overview._due(overview.state()) is False


def test_the_script_runs_in_a_read_only_session_on_the_flow_sql_server_first(monkeypatch):
    import inspect
    # Both helpers force the session read-only; the module opens no connection of its own.
    assert "psycopg2" not in inspect.getsource(overview)
    for helper in (prober._get_flow_pg_connection, prober._get_pg_connection):
        assert "set_session(readonly=True" in inspect.getsource(helper)
    opened = []
    monkeypatch.setattr(prober, "_get_flow_pg_connection", lambda database_name=None: opened.append(("flow", database_name)) or "flow session")
    monkeypatch.setattr(prober, "_get_pg_connection", lambda database_name=None: opened.append(("probe", database_name)) or "probe session")
    assert overview._connect("analytics") == "flow session" and opened == [("flow", "analytics")]
    monkeypatch.setattr(prober, "_get_flow_pg_connection", lambda database_name=None: None)
    assert overview._connect(None) == "probe session"


def test_the_script_is_read_again_when_the_setting_says_it_is_due(flow_db, script, monkeypatch):
    assert overview._due(overview.state()) is True                     # never read
    overview.read_up_to(lambda _database: _Session(["object_name", "up_to"], []))
    assert overview._due(overview.state()) is False
    with database.get_db() as db:
        db.execute("UPDATE data_up_to_state SET read_at=?",
                   ((datetime.now(timezone.utc) - timedelta(minutes=61)).isoformat(),))
    assert overview._due(overview.state()) is True
    settings_registry.save({overview.MINUTES: 120})
    assert overview._due(overview.state()) is False

    started = []
    monkeypatch.setattr(overview.threading, "Thread", lambda **kwargs: type("T", (), {"start": lambda self: started.append(kwargs["target"])})())
    settings_registry.save({overview.MINUTES: 60})
    api.overview()
    assert started == [overview.read_up_to], "opening the dashboard starts the read in the background"


def test_the_three_settings_sit_under_freshness_and_a_wrong_path_is_kept_to_be_reported(flow_db, tmp_path):
    for key, kind in ((overview.SCRIPT, "path"), (overview.DATABASE, "text"), (overview.MINUTES, "int")):
        setting = settings_registry.definition(key)
        assert (setting.section, setting.group, setting.kind) == ("freshness", "Data up to (dashboard)", kind)
    # A path whose file is not there yet is saved: the dashboard names the problem instead of reading as unset.
    settings_registry.save({overview.SCRIPT: str(tmp_path / "missing.sql")})
    overview.read_up_to(lambda _database: pytest.fail("no file, nothing to send"))
    objects = overview.overview()["objects"]
    assert objects["up_to_configured"] is True and objects["up_to_error"].startswith("The script file cannot be read:")
    with pytest.raises(settings_registry.SettingsRejected):
        settings_registry.save({overview.SCRIPT: "super_view.sql"})        # a path must be absolute


def test_read_now_runs_the_script_and_returns_the_dashboard(flow_db, script, monkeypatch):
    _relation("staging", "sales_raw")
    monkeypatch.setattr(overview, "_connect", lambda _database: _Session(["object_name", "up_to"], [("staging.sales_raw", date(2026, 12, 13))]))
    answer = api.refresh()
    assert answer["objects"]["items"][0]["data_up_to"] == "2026-12-13"
    assert answer["failed_flows"] == {"count": 0, "flows": []}
