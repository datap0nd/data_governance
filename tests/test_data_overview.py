"""Dashboard data: failed production Flows, tables and materialized views, data up to.

Synthetic fixtures only: a disposable SQLite database with fictional Flows,
sources and probe results, and a stand-in for the read-only PostgreSQL
session that answers each query from a table of made-up results. No
PostgreSQL server is contacted; ``test_data_overview_postgres.py`` asks a real,
disposable one where one is offered.
"""
from __future__ import annotations

import json
from datetime import date, datetime, timedelta, timezone

import pytest
from fastapi import HTTPException

from app import data_overview as overview, database, flow_validation as validation, settings_registry
from app.routers import overview as api
from app.scanner import prober
from test_audit_flows_api import quiet_worker, sql_runs  # noqa: F401  (fixtures)
from test_flow_validation import KB, MB, START, _make_flow, _run, _weeks, first_pass_done, flow_db  # noqa: F401  (fixtures)

pytestmark = pytest.mark.usefixtures("skip_flow_files")


def _relation(schema, relation, kind="table", *, last_write=None, database_name="analytics", archived=0, server="bi-sql:5432"):
    """One relation as the PostgreSQL scan records it, with one freshness check result."""
    with database.get_db() as db:
        source = db.execute("INSERT INTO sources (name, type, discovered_by, archived) VALUES (?, 'postgresql', 'pg_deps', ?)",
                            (f"{database_name}.{schema}.{relation}", archived)).lastrowid
        db.execute(
            """INSERT INTO source_postgres_identities (source_id, server_name, database_name, schema_name, relation_name, relation_kind)
               VALUES (?, ?, ?, ?, ?, ?)""", (source, server, database_name, schema, relation, kind))
        if last_write:
            db.execute("INSERT INTO source_probes (source_id, probed_at, last_data_at, row_count, status) VALUES (?, ?, ?, 10, 'fresh')",
                       (source, "2026-12-14T06:00:00", last_write))
    return source


def _items():
    return {item["name"]: item for item in overview.overview()["objects"]["items"]}


class _Postgres:
    """Read-only PostgreSQL sessions that answer each query from ``answers``.

    An answer is one value (one column, one row), a ``(columns, rows)`` pair,
    or an exception PostgreSQL would raise. Every session opened, the server
    it was opened on, every query and every statement sent are recorded.
    ``stuck`` is a query after which the session cannot be rolled back.
    """
    def __init__(self, answers=None, unreachable=False, stuck=None):
        self.answers, self.unreachable, self.stuck = dict(answers or {}), unreachable, stuck
        self.sessions, self.servers, self.queries, self.statements, self.closed = [], [], [], [], 0

    def __call__(self, server_name, database_name):
        self.sessions.append(database_name)
        self.servers.append(server_name)
        return None if self.unreachable else _Session(self, database_name, len(self.sessions))


class _Session:
    def __init__(self, server, database_name, number=1):
        self.server, self.database_name, self.number, self.last = server, database_name, number, None

    def cursor(self):
        return self

    def execute(self, query):
        self.server.statements.append((self.number, query))
        if query in ("BEGIN TRANSACTION READ ONLY", "ROLLBACK"):
            if query == "ROLLBACK" and self.last == self.server.stuck:
                raise RuntimeError("server closed the connection unexpectedly")
            return
        self.last = query
        self.server.queries.append((self.database_name, query))
        answer = self.server.answers[query]
        if isinstance(answer, Exception):
            raise answer
        self.columns, self.rows = answer if isinstance(answer, tuple) else (["max"], [(answer,)])

    @property
    def description(self):
        return [(name,) for name in self.columns]

    def fetchmany(self, size):
        return self.rows[:size]

    def close(self):
        self.server.closed += 1


def _query(relation, column="week_end"):
    return f"SELECT max({column}) FROM {relation}"


def _saved(source, query, monitored=True):
    return overview.save(source, query, monitored, "Ana Costa")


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


def test_an_html_report_shows_its_last_publish_how_far_its_data_goes_and_what_behind_it_needs_someone(flow_db):
    [ana] = _people("Ana Costa")
    sales = _relation("staging", "sales_raw")
    stock = _relation("staging", "stock")
    view = _relation("reporting", "mv_sales", "materialized_view")
    _reads(view, sales)
    _make_flow(1, "Sales weekly", sql_target_source_id=sales)
    _run(1, _weeks(50, w17=100 * KB))
    weekly = _relation("staging", "weekly_plan")
    for source, relation in ((view, "reporting.mv_sales"), (stock, "staging.stock"), (weekly, "staging.weekly_plan")):
        _saved(source, _query(relation))
    overview.read(connect=_Postgres({_query("reporting.mv_sales"): date(2026, 12, 13), _query("staging.stock"): date(2026, 11, 30),
                                     _query("staging.weekly_plan"): "2026-W01"}))
    _html_report("Inflow outflow", 10, view, stock, weekly, owner=ana)
    _html_report("Price watch", 11, stock, last="failed")
    _html_report("Never refreshed", 12, published=None)
    _html_report("Retired", 13, view, archived=1)

    found = {item["name"]: item for item in overview.overview()["reports"]}
    assert list(found) == ["Inflow outflow", "Never refreshed", "Price watch"]
    inflow = found["Inflow outflow"]
    assert (inflow["kind"], inflow["owner_ids"], inflow["last_refreshed"]) == ("report", [ana], "2026-12-14T05:00:00Z")
    assert inflow["reads"] == ["reporting.mv_sales", "staging.stock", "staging.weekly_plan"]
    # A week number cannot be compared with a date, so it is left out.
    assert inflow["data_up_to"] == "2026-11-30", "as current as the oldest date among what it reads"
    assert _reasons(inflow) == [("review", "Sales weekly", 1)], "the Flow behind the view it reads"
    assert _reasons(found["Price watch"]) == [("failed", "Price watch", None)]
    # A failed report refresh is shown on Flows > HTML Reports, so the page is told it is one.
    assert found["Price watch"]["attention"][0]["html_report"] is True
    assert [(item["name"], item["html_report"]) for item in overview.overview()["failed_flows"]["flows"]] == [("Price watch", True)]
    assert found["Price watch"]["last_refreshed"] == "2026-12-14T05:00:00Z", "the failed refresh published nothing"
    never = found["Never refreshed"]
    assert (never["last_refreshed"], never["data_up_to"], never["reads"], never["attention"], never["owner_ids"]) == (None, None, [], [], [])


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


# --- Data up to: one query per table or materialized view ------------------------------

def test_a_query_is_one_select_and_nothing_else():
    assert overview.checked_query("  SELECT max(week_end) FROM staging.sales_raw;  ") == "SELECT max(week_end) FROM staging.sales_raw"
    assert overview.checked_query("-- newest week\nWITH w AS (SELECT 1) SELECT max(x) FROM w").startswith("-- newest week")
    assert overview.checked_query("SELECT max(week_end) FROM staging.sales_raw ; ;\n") == "SELECT max(week_end) FROM staging.sales_raw"
    assert overview.checked_query("") is None and overview.checked_query("  -- nothing yet\n") is None
    for text, reason in (
            ("SELECT 1; DROP TABLE staging.sales_raw", "more than one statement"),
            # PostgreSQL splits statements at a semicolon wherever this module's own reading of quotes
            # and comments puts it, so none is let through: an identifier ending in $b$ is no quote to
            # PostgreSQL, and a comment inside a comment ends later for PostgreSQL than it seems to.
            ("SELECT ';' || max(note) FROM t", "cannot contain a semicolon"),
            ("SELECT 1 AS a$b$; COMMIT; SET default_transaction_read_only = off; COMMIT; DELETE FROM t RETURNING 1 AS x$b$",
             "cannot contain a semicolon"),
            ("SELECT 1 /* /* */ ' */ ; COMMIT; DELETE FROM t; --'", "cannot contain a semicolon"),
            ("SELECT max(week_end) FROM t; -- newest week", "cannot contain a semicolon"),
            ("UPDATE staging.sales_raw SET week_end = now()", "must be a SELECT"),
            ("REFRESH MATERIALIZED VIEW reporting.mv_sales", "must be a SELECT"),
            ("DROP TABLE staging.sales_raw", "must be a SELECT"),
            ("SELECT '" + "x" * 20_001 + "'", "longer than 20,000")):
        with pytest.raises(overview.QueryError, match=reason):
            overview.checked_query(text)


def test_each_table_and_view_gets_the_one_value_its_own_query_returns(flow_db):
    sales = _relation("staging", "sales_raw")
    view = _relation("reporting", "mv_sales", "materialized_view")
    loaded = _relation("staging", "loaded")
    plan = _relation("staging", "plan")
    _relation("staging", "no_query")
    queries = {sales: _query("staging.sales_raw"), view: _query("reporting.mv_sales"),
               loaded: _query("staging.loaded", "loaded_at"), plan: _query("staging.plan", "iso_week")}
    for source, query in queries.items():
        assert _saved(source, query)["state"] == "pending", "saved, not asked yet"
    postgres = _Postgres({
        queries[sales]: date(2026, 12, 13),
        queries[view]: datetime(2026, 12, 12),                                             # midnight: a date in practice
        queries[loaded]: datetime(2026, 12, 14, 0, 30, tzinfo=timezone(timedelta(hours=4))),   # an instant, kept in UTC
        queries[plan]: "2026-W50"})                                                        # not a date: shown as it came
    assert overview.read(connect=postgres) == {"read": 4, "failed": 0}

    items = _items()
    assert {name: (item["data_up_to"], item["up_to_state"]) for name, item in items.items()} == {
        "staging.sales_raw": ("2026-12-13", "value"), "reporting.mv_sales": ("2026-12-12", "value"),
        "staging.loaded": ("2026-12-13T20:30:00Z", "value"), "staging.plan": ("2026-W50", "value"),
        "staging.no_query": (None, "none")}
    assert items["staging.sales_raw"]["up_to_read_at"].endswith("Z") and items["staging.no_query"]["up_to_read_at"] is None
    # One read-only session for the database, each query sent as written, the session closed again.
    assert postgres.sessions == ["analytics"] and postgres.closed == 1
    assert sorted(query for _database, query in postgres.queries) == sorted(queries.values())


def test_a_query_that_does_not_return_one_value_says_why(flow_db):
    source = _relation("staging", "sales_raw")
    query = _query("staging.sales_raw")
    _saved(source, query)
    for answer, reason in (
            ((["id", "week_end"], [(1, date(2026, 12, 13))]), "The query must return one column. It returned 2: id, week_end."),
            ((["week_end"], [(date(2026, 12, 13),), (date(2026, 12, 6),)]), "The query must return one row. It returned more; use max(...) or LIMIT 1."),
            ((["max"], []), "The query returned no value."),
            ((["max"], [(None,)]), "The query returned no value."),
            (RuntimeError('column "week_endd" does not exist\nLINE 1: SELECT max(week_endd)'), 'column "week_endd" does not exist')):
        assert overview.read(connect=_Postgres({query: answer})) == {"read": 1, "failed": 1}
        item = _items()["staging.sales_raw"]
        assert (item["up_to_state"], item["up_to_error"], item["data_up_to"]) == ("error", reason, None)


def test_a_failed_read_keeps_the_last_value_and_says_why(flow_db):
    source = _relation("staging", "sales_raw")
    query = _query("staging.sales_raw")
    _saved(source, query)
    overview.read(connect=_Postgres({query: date(2026, 12, 13)}))
    first = _items()["staging.sales_raw"]["up_to_read_at"]

    assert overview.read(connect=_Postgres(unreachable=True)) == {"read": 1, "failed": 1}
    item = _items()["staging.sales_raw"]
    assert (item["data_up_to"], item["up_to_state"]) == ("2026-12-13", "error")
    assert item["up_to_error"] == "PostgreSQL could not be reached. Check System > Settings > Connections."
    assert item["up_to_read_at"] >= first

    def refused(_server, _database):
        raise RuntimeError("password authentication failed for user \"metronome_ro\"\nDETAIL: hidden")
    overview.read(connect=refused)
    assert _items()["staging.sales_raw"]["up_to_error"] == 'password authentication failed for user "metronome_ro"'

    overview.read(connect=_Postgres({query: date(2026, 12, 20)}))
    item = _items()["staging.sales_raw"]
    assert (item["data_up_to"], item["up_to_state"], item["up_to_error"]) == ("2026-12-20", "value", None)


def test_a_changed_query_forgets_the_old_answer_and_the_same_one_keeps_it(flow_db):
    source = _relation("staging", "sales_raw")
    query = _query("staging.sales_raw")
    _saved(source, query)
    overview.read(connect=_Postgres({query: date(2026, 12, 13)}))
    assert _saved(source, query + ";")["data_up_to"] == "2026-12-13", "the same query saved again"
    changed = _saved(source, _query("staging.sales_raw", "order_date"))
    assert (changed["state"], changed["data_up_to"], changed["read_at"]) == ("pending", None, None)
    cleared = _saved(source, "   ")
    assert (cleared["state"], cleared["query"]) == ("none", None)
    with database.get_db() as db:
        row = db.execute("SELECT updated_by, updated_at FROM data_up_to_queries WHERE source_id=?", (source,)).fetchone()
    assert row["updated_by"] == "Ana Costa" and row["updated_at"]
    with pytest.raises(overview.QueryError):
        _saved(source, "DELETE FROM staging.sales_raw")
    assert overview.up_to_of(source)["query"] is None, "a refused query changes nothing"


def test_a_table_that_needs_no_value_is_left_out_and_its_query_is_not_run(flow_db):
    mapping = _relation("staging", "channel_mapping")
    sales = _relation("staging", "sales_raw")
    _saved(mapping, _query("staging.channel_mapping", "updated_on"))
    _saved(sales, _query("staging.sales_raw"))
    overview.read(connect=_Postgres({_query("staging.channel_mapping", "updated_on"): date(2026, 1, 5),
                                     _query("staging.sales_raw"): date(2026, 12, 13)}))

    off = _saved(mapping, _query("staging.channel_mapping", "updated_on"), monitored=False)
    assert (off["state"], off["monitored"], off["data_up_to"]) == ("off", False, None)
    postgres = _Postgres({_query("staging.sales_raw"): date(2026, 12, 13)})
    assert overview.read(connect=postgres) == {"read": 1, "failed": 0}
    assert overview.read([mapping], connect=postgres) == {"read": 0, "failed": 0}, "asked for by name, still left out"
    assert [query for _database, query in postgres.queries] == [_query("staging.sales_raw")]
    item = _items()["staging.channel_mapping"]
    assert (item["up_to_state"], item["data_up_to"], item["up_to_read_at"]) == ("off", None, None)
    # Without a query at all it can be left out too, and brought back with what it had.
    other = _relation("staging", "country_codes")
    assert _saved(other, None, monitored=False)["state"] == "off"
    back = _saved(mapping, _query("staging.channel_mapping", "updated_on"), monitored=True)
    assert (back["state"], back["data_up_to"]) == ("value", "2026-01-05")


def test_only_a_listed_table_or_materialized_view_can_have_a_query(flow_db):
    plain = _relation("reporting", "v_sales", "view")
    retired = _relation("staging", "retired", archived=1)
    for source in (plain, retired, 9999):
        with pytest.raises(LookupError, match="no longer listed"):
            _saved(source, "SELECT 1")
        with pytest.raises(LookupError):
            overview.try_query(source, "SELECT 1", connect=_Postgres())


def test_a_query_can_be_tried_before_it_is_saved(flow_db):
    source = _relation("staging", "sales_raw")
    query = _query("staging.sales_raw")
    postgres = _Postgres({query: date(2026, 12, 13), "SELECT * FROM staging.sales_raw": (["id", "week_end"], [(1, None)])})
    assert overview.try_query(source, query, connect=postgres) == {"data_up_to": "2026-12-13", "error": None}
    tried = overview.try_query(source, "SELECT * FROM staging.sales_raw", connect=postgres)
    assert tried == {"data_up_to": None, "error": "The query must return one column. It returned 2: id, week_end."}
    with pytest.raises(overview.QueryError, match="Write the query first"):
        overview.try_query(source, "  ", connect=postgres)
    with pytest.raises(overview.QueryError, match="must be a SELECT"):
        overview.try_query(source, "TRUNCATE staging.sales_raw", connect=postgres)
    assert postgres.sessions == ["analytics", "analytics"], "a refused query opens no session"
    assert overview.up_to_of(source) == {"query": None, "monitored": True, "state": "none", "data_up_to": None,
                                         "error": None, "read_at": None}, "trying stores nothing"


def _two_servers(monkeypatch, probe=("bi-sql", "5432"), flow=("bi-load", "5433")):
    """The probe server and the Flow upload server as Settings would name them; every session opened is recorded."""
    opened = []
    for name, value in (("PGHOST", probe[0]), ("PGPORT", probe[1]), ("UPLOAD_PGHOST", flow[0]), ("UPLOAD_PGPORT", flow[1])):
        monkeypatch.setattr(prober, name, value)
    monkeypatch.setattr(prober, "_get_pg_connection", lambda database_name=None: opened.append(("probe", database_name)) or "probe session")
    monkeypatch.setattr(prober, "_get_flow_pg_connection", lambda database_name=None: opened.append(("flow", database_name)) or "flow session")
    return opened


def test_a_relation_is_read_on_the_server_it_was_scanned_on(monkeypatch):
    import inspect
    # Both helpers force the session read-only; the module opens no connection of its own.
    assert "psycopg2" not in inspect.getsource(overview)
    for helper in (prober._get_flow_pg_connection, prober._get_pg_connection):
        assert "set_session(readonly=True" in inspect.getsource(helper)

    opened = _two_servers(monkeypatch)
    assert overview._connect("bi-sql:5432", "analytics") == "probe session"
    assert overview._connect("BI-SQL", "analytics") == "probe session", "the default port may be left out"
    assert overview._connect("bi-load:5433", "analytics") == "flow session"
    assert opened == [("probe", "analytics"), ("probe", "analytics"), ("flow", "analytics")]

    # The same database name on both servers never sends one server's table to the other.
    monkeypatch.setattr(prober, "_get_pg_connection", lambda database_name=None: None)
    assert overview._connect("bi-sql:5432", "analytics") is None, "the probe server is down; the Flow server is another machine"
    for server in ("elsewhere:5432", "bi-load:5432", "", None):
        with pytest.raises(overview.QueryError, match="not one of the two in System > Settings > Connections"):
            overview._connect(server, "analytics")
    assert opened == [("probe", "analytics"), ("probe", "analytics"), ("flow", "analytics")], "no session for a server that is not set up"

    # One machine set up as both: the probe account first, the Flow account when the probe account cannot sign in.
    opened = _two_servers(monkeypatch, flow=("bi-sql", "5432"))
    assert overview._connect("bi-sql:5432", "analytics") == "probe session" and opened == [("probe", "analytics")]
    monkeypatch.setattr(prober, "_get_pg_connection", lambda database_name=None: None)
    assert overview._connect("bi-sql:5432", "analytics") == "flow session"


def test_each_server_and_database_is_asked_in_its_own_session(flow_db):
    here = _relation("staging", "sales_raw")
    there = _relation("history", "sales_2019", database_name="archive")
    other = _relation("staging", "sales_loaded", server="bi-load:5433")          # the same database name, another machine
    _saved(here, _query("staging.sales_raw"))
    _saved(there, _query("history.sales_2019"))
    _saved(other, _query("staging.sales_loaded"))
    postgres = _Postgres({_query("staging.sales_raw"): date(2026, 12, 13), _query("history.sales_2019"): date(2019, 12, 29),
                          _query("staging.sales_loaded"): date(2026, 12, 14)})
    assert overview.read(connect=postgres) == {"read": 3, "failed": 0}
    assert list(zip(postgres.servers, postgres.sessions)) == [
        ("bi-load:5433", "analytics"), ("bi-sql", "analytics"), ("bi-sql", "archive")] and postgres.closed == 3   # 5432 is the default port
    assert postgres.queries == [("analytics", _query("staging.sales_loaded")), ("analytics", _query("staging.sales_raw")),
                                ("archive", _query("history.sales_2019"))]
    assert overview.up_to_of(other)["data_up_to"] == "2026-12-14" and overview.up_to_of(here)["data_up_to"] == "2026-12-13"

    tried = _Postgres({"SELECT 1": 1})
    overview.try_query(other, "SELECT 1", connect=tried)
    assert tried.servers == ["bi-load:5433"], "a query being tried goes to the same server"


def test_a_table_on_a_server_that_is_not_set_up_is_not_asked_anywhere(flow_db, monkeypatch):
    opened = _two_servers(monkeypatch)
    source = _relation("staging", "sales_raw", server="old-sql:5432")
    _saved(source, _query("staging.sales_raw"))
    assert overview.read() == {"read": 1, "failed": 1} and opened == []
    item = _items()["staging.sales_raw"]
    assert item["up_to_error"] == "This table's PostgreSQL server is not one of the two in System > Settings > Connections."


def test_each_query_runs_in_a_read_only_transaction_of_its_own_that_is_rolled_back(flow_db):
    first, second, third = (_relation("staging", name) for name in ("a_first", "b_second", "c_third"))
    switch = "SELECT set_config('default_transaction_read_only', 'off', false)"
    broken = _query("staging.b_second", "week_endd")
    _saved(first, switch)
    _saved(second, broken)
    _saved(third, _query("staging.c_third"))
    postgres = _Postgres({switch: "off", broken: RuntimeError('column "week_endd" does not exist'),
                          _query("staging.c_third"): date(2026, 12, 13)})
    assert overview.read(connect=postgres) == {"read": 3, "failed": 1}
    # What one query sets, the session's read-only default included, is undone before the next one starts.
    assert postgres.statements == [
        (1, "BEGIN TRANSACTION READ ONLY"), (1, switch), (1, "ROLLBACK"),
        (1, "BEGIN TRANSACTION READ ONLY"), (1, broken), (1, "ROLLBACK"),
        (1, "BEGIN TRANSACTION READ ONLY"), (1, _query("staging.c_third")), (1, "ROLLBACK")]
    assert postgres.sessions == ["analytics"] and postgres.closed == 1


def test_a_session_that_cannot_be_rolled_back_is_not_used_again(flow_db):
    first, second = _relation("staging", "a_first"), _relation("staging", "b_second")
    _saved(first, _query("staging.a_first"))
    _saved(second, _query("staging.b_second"))
    postgres = _Postgres({_query("staging.a_first"): date(2026, 12, 6), _query("staging.b_second"): date(2026, 12, 13)},
                         stuck=_query("staging.a_first"))
    assert overview.read(connect=postgres) == {"read": 2, "failed": 0}
    assert [number for number, statement in postgres.statements if statement.startswith("SELECT")] == [1, 2]
    assert postgres.sessions == ["analytics", "analytics"] and postgres.closed == 2
    assert overview.up_to_of(second)["data_up_to"] == "2026-12-13"

    class _NoTransaction(_Session):
        def execute(self, query):
            raise RuntimeError("terminating connection due to administrator command")
    opened = []
    assert overview.read(connect=lambda _server, name: opened.append(name) or _NoTransaction(postgres, name)) == {"read": 2, "failed": 2}
    assert len(opened) == 2, "a session that cannot start a transaction runs nothing and is replaced"
    assert _items()["staging.b_second"]["up_to_error"] == "terminating connection due to administrator command"


# --- After a Flow run ------------------------------------------------------------------

class _Inline:
    """Runs what would be a background thread at once, so the test sees its effect."""
    def __init__(self, target, args=(), **_kwargs):
        self.target, self.args = target, args

    def start(self):
        self.target(*self.args)


def _refreshed(run, *views, status="succeeded"):
    with database.get_db() as db:
        for sequence, (schema, view) in enumerate(views, start=1):
            db.execute(
                """INSERT INTO flow_run_view_refreshes (run_id, sequence_no, database_name, schema_name, view_name, status, finished_at)
                   VALUES (?, ?, 'analytics', ?, ?, ?, '2026-12-14T08:30:00')""", (run, sequence + 10 * (status != "succeeded"), schema, view, status))


def test_after_a_run_the_table_it_wrote_and_the_views_it_refreshed_are_read_again(flow_db, monkeypatch):
    sales = _relation("staging", "sales_raw")
    view = _relation("reporting", "mv_sales", "materialized_view")
    failed_view = _relation("reporting", "mv_stock", "materialized_view")
    other = _relation("staging", "stock")
    unset = _relation("reporting", "mv_no_query", "materialized_view")
    queries = {sales: _query("staging.sales_raw"), view: _query("reporting.mv_sales"),
               failed_view: _query("reporting.mv_stock"), other: _query("staging.stock")}
    for source, query in queries.items():
        _saved(source, query)
    postgres = _Postgres({query: date(2026, 12, 13) for query in queries.values()})
    monkeypatch.setattr(overview, "_connect", postgres)
    monkeypatch.setattr(overview.threading, "Thread", _Inline)

    run = _run(_make_flow(1, "Sales weekly", sql_table="SALES_RAW"), check=False)        # found by its table name
    _refreshed(run, ("reporting", "mv_sales"), ("reporting", "mv_no_query"))
    _refreshed(run, ("reporting", "mv_stock"), status="failed")
    with database.get_db() as db:
        assert overview.sources_of_run(db, run) == {sales, view, unset}
    overview.after_run(run)
    assert sorted(query for _database, query in postgres.queries) == sorted([queries[sales], queries[view]])
    states = {name: item["up_to_state"] for name, item in _items().items()}
    assert states == {"staging.sales_raw": "value", "reporting.mv_sales": "value", "reporting.mv_stock": "pending",
                      "staging.stock": "pending", "reporting.mv_no_query": "none"}

    # A Flow that names its table by source, and one that writes no table.
    by_source = _run(_make_flow(2, "Stock daily", sql_table="anything", sql_target_source_id=other), check=False)
    no_sql = _run(_make_flow(3, "Files only", sql_handoff_enabled=0), check=False)
    with database.get_db() as db:
        assert overview.sources_of_run(db, by_source) == {other}
        assert overview.sources_of_run(db, no_sql) == set() and overview.sources_of_run(db, 9999) == set()


def test_reading_after_a_run_can_be_switched_off_and_never_fails_the_run(flow_db, monkeypatch):
    sales = _relation("staging", "sales_raw")
    _saved(sales, _query("staging.sales_raw"))
    run = _run(_make_flow(), check=False)
    postgres = _Postgres({_query("staging.sales_raw"): date(2026, 12, 13)})
    monkeypatch.setattr(overview, "_connect", postgres)
    monkeypatch.setattr(overview.threading, "Thread", _Inline)

    assert settings_registry.get(overview.AFTER_FLOW) is True, "on unless someone switches it off"
    settings_registry.save({overview.AFTER_FLOW: False})
    overview.after_run(run)
    assert postgres.queries == [] and _items()["staging.sales_raw"]["up_to_state"] == "pending"

    settings_registry.save({overview.AFTER_FLOW: True})
    _saved(sales, _query("staging.sales_raw"), monitored=False)
    overview.after_run(run)
    assert postgres.queries == [], "a table that is not monitored is not asked"

    _saved(sales, _query("staging.sales_raw"))
    found = overview.sources_of_run
    monkeypatch.setattr(overview, "sources_of_run", lambda _db, _run_id: 1 / 0)
    overview.after_run(run)                                              # logged, not raised
    monkeypatch.setattr(overview, "sources_of_run", found)
    monkeypatch.setattr(overview, "_connect", lambda _server, _database: 1 / 0)
    overview.after_run(run)
    assert _items()["staging.sales_raw"]["up_to_error"] == "division by zero"


def test_a_worker_reporting_a_succeeded_run_starts_the_read_and_a_failed_one_does_not(sql_runs, monkeypatch):  # noqa: F811
    asked = []
    monkeypatch.setattr(overview, "after_run", asked.append)
    flow = sql_runs.flow()
    failed = sql_runs.finish(flow["id"], status="failed")
    assert asked == []
    succeeded = sql_runs.finish(flow["id"], status="succeeded")
    assert asked == [succeeded] and failed != succeeded


# --- Which databases the dashboard lists -----------------------------------------------

def test_the_dashboard_lists_only_the_databases_chosen_in_settings(flow_db):
    here = _relation("staging", "sales_raw")
    there = _relation("history", "sales_2019", database_name="Archive")
    _saved(here, _query("staging.sales_raw"))
    _saved(there, _query("history.sales_2019"))
    answers = {_query("staging.sales_raw"): date(2026, 12, 13), _query("history.sales_2019"): date(2019, 12, 29)}

    assert sorted(_items()) == ["Archive.history.sales_2019", "analytics.staging.sales_raw"]
    assert overview.overview()["objects"]["hidden_databases"] == []

    settings_registry.save({overview.DATABASES: ["ANALYTICS"]})              # names are matched whatever their case
    objects = overview.overview()["objects"]
    assert [item["name"] for item in objects["items"]] == ["staging.sales_raw"]
    assert objects["hidden_databases"] == ["Archive"]
    # Read all asks only what is listed; one table can still be asked for by name.
    postgres = _Postgres(answers)
    assert overview.read(connect=postgres) == {"read": 1, "failed": 0} and postgres.sessions == ["analytics"]
    assert overview.read([there], connect=postgres) == {"read": 1, "failed": 0}
    # Settings still lists every database, so a hidden one can be set up or brought back.
    listed = overview.queries()
    assert listed["databases"] == [{"name": "analytics", "relations": 1, "shown": True},
                                   {"name": "Archive", "relations": 1, "shown": False}]
    assert [(item["database"], item["name"], item["kind"], item["data_up_to"]) for item in listed["items"]] == [
        ("analytics", "staging.sales_raw", "table", "2026-12-13"), ("Archive", "history.sales_2019", "table", "2019-12-29")]
    assert listed["after_flow"] is True

    settings_registry.save({overview.DATABASES: ["analytics", "archive"]})
    assert len(_items()) == 2 and overview.overview()["objects"]["hidden_databases"] == []
    settings_registry.save({overview.DATABASES: ["nowhere"]})
    objects = overview.overview()["objects"]
    assert objects["items"] == [] and objects["hidden_databases"] == ["analytics", "Archive"]
    settings_registry.save({overview.DATABASES: []})
    assert len(_items()) == 2


def test_an_html_report_reading_a_hidden_database_does_not_break(flow_db):
    hidden = _relation("history", "sales_2019", database_name="archive")
    shown = _relation("staging", "sales_raw")
    _saved(shown, _query("staging.sales_raw"))
    overview.read(connect=_Postgres({_query("staging.sales_raw"): date(2026, 12, 13)}))
    _html_report("Long view", 10, hidden, shown)
    settings_registry.save({overview.DATABASES: ["analytics"]})
    [report] = overview.overview()["reports"]
    assert (report["reads"], report["data_up_to"]) == (["staging.sales_raw"], "2026-12-13")


# --- Settings > Dashboard ----------------------------------------------------------------

def test_every_dashboard_setting_sits_in_the_dashboard_section(flow_db):
    assert "dashboard" in settings_registry.SECTION_IDS
    found = {setting.key: (setting.group, setting.kind, setting.default)
             for setting in settings_registry.all_settings() if setting.section == "dashboard"}
    assert found == {
        "dashboard.databases": ("What is listed", "list", []),
        "dashboard.up_to_after_flow": ("Data up to", "bool", True),
        "flows.validation_enabled": ("Data issues", "bool", True),
        "flows.validation_small_percent": ("Data issues", "int", 5),
        "flows.validation_min_files": ("Data issues", "int", 4),
        "flows.validation_volume_percent": ("Data issues", "int", 50),
        "flows.validation_history_runs": ("Data issues", "int", 10),
    }
    # The script the dashboard read before is gone from Settings.
    keys = {setting.key for setting in settings_registry.all_settings()}
    assert not {key for key in keys if key.startswith("overview.")}
    [section] = [item for item in settings_registry.describe() if item["id"] == "dashboard"]
    assert section["name"] == "Dashboard"
    assert [group["title"] for group in section["groups"]] == ["Data issues", "What is listed", "Data up to"]


# --- The endpoints -----------------------------------------------------------------------

class _Request:
    def __init__(self, actor="Ana Costa"):
        self.state = type("State", (), {"actor": actor})()


def test_the_endpoints_save_try_and_read_one_query(flow_db, monkeypatch):
    source = _relation("staging", "sales_raw")
    query = _query("staging.sales_raw")
    postgres = _Postgres({query: date(2026, 12, 13)})
    monkeypatch.setattr(overview, "_connect", postgres)

    assert api.try_query(source, api.TriedQuery(query=query)) == {"data_up_to": "2026-12-13", "error": None}
    saved = api.save(source, api.UpToQuery(query=query), _Request("Omar Haddad"))
    assert (saved["query"], saved["state"], saved["monitored"]) == (query, "pending", True)
    with database.get_db() as db:
        assert db.execute("SELECT updated_by FROM data_up_to_queries WHERE source_id=?", (source,)).fetchone()[0] == "Omar Haddad"
    read = api.read(source)
    assert (read["data_up_to"], read["state"]) == ("2026-12-13", "value")
    assert api.queries()["items"][0]["data_up_to"] == "2026-12-13"
    assert api.save(source, api.UpToQuery(query=query, monitored=False), _Request())["state"] == "off"

    for call, status in ((lambda: api.save(source, api.UpToQuery(query="DROP TABLE x"), _Request()), 400),
                         (lambda: api.try_query(source, api.TriedQuery(query="  ")), 400),
                         (lambda: api.save(9999, api.UpToQuery(query=query), _Request()), 404),
                         (lambda: api.read(9999), 404),
                         (lambda: api.try_query(9999, api.TriedQuery(query=query)), 404)):
        with pytest.raises(HTTPException) as refused:
            call()
        assert refused.value.status_code == status


def test_read_all_runs_every_query_and_returns_the_dashboard(flow_db, monkeypatch):
    source = _relation("staging", "sales_raw")
    _saved(source, _query("staging.sales_raw"))
    monkeypatch.setattr(overview, "_connect", _Postgres({_query("staging.sales_raw"): date(2026, 12, 13)}))
    assert api.overview()["objects"]["items"][0]["up_to_state"] == "pending", "opening the dashboard runs nothing"
    answer = api.refresh()
    assert answer["objects"]["items"][0]["data_up_to"] == "2026-12-13"
    assert answer["failed_flows"] == {"count": 0, "flows": []}


def test_the_served_app_has_the_query_endpoints(flow_db):
    from app.main import app
    paths = app.openapi()["paths"]
    assert {"put"} <= set(paths["/api/overview/up-to/{source_id}"])
    assert {"post"} <= set(paths["/api/overview/up-to/{source_id}/read"])
    assert {"post"} <= set(paths["/api/overview/up-to/{source_id}/try"])
    assert {"get"} <= set(paths["/api/overview/up-to"])
