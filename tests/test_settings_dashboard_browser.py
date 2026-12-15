"""System > Settings > Dashboard: which databases are listed, and one "data up to" query per table or view.

Synthetic: the production page in a real browser, with fictional HTTP
responses from a small stand-in for the server. No live app, database or
PostgreSQL access. tests/test_data_overview.py covers the server side.
"""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import os
import threading
from urllib.parse import urlsplit

import pytest
from playwright.sync_api import expect, sync_playwright

from test_flow_triggers_preview import launch

ROOT = Path(__file__).resolve().parents[1]
HOST = {"person_id": 1, "name": "Ana Costa", "is_local": True, "is_host": True, "is_admin": True}
COLLEAGUE = {"person_id": 2, "name": "Omar Haddad", "is_local": False, "is_host": False, "is_admin": False}
GOOD = "SELECT max(order_date) FROM staging.open_orders"
WRONG_COLUMN = "SELECT max(order_datee) FROM staging.open_orders"


def _setting(key, label, kind, value, **extra):
    return {"key": key, "label": label, "help": "", "kind": kind, "unit": "", "minimum": None, "maximum": None,
            "choices": [], "choice_labels": [], "placeholder": "", "optional": False, "default": value, "value": value,
            "source": "default", "applies": "now", "applies_text": "Applies immediately", "source_text": "Default",
            "saved": None, **extra}


def _registry(state):
    # Groups come in the order the server registers them; the page puts them in reading order.
    return {"can_edit": state["me"]["is_host"], "sections": [
        {"id": "freshness", "name": "Freshness and alerts", "blurb": "Fixture thresholds.", "links": [],
         "groups": [{"title": "Thresholds", "settings": [_setting("freshness.days", "Days", "int", 3, minimum=1, maximum=9)], "test": None}]},
        {"id": "dashboard", "name": "Dashboard", "blurb": "Which databases the dashboard lists.", "links": [],
         "groups": [
             {"title": "Data issues", "test": None,
              "settings": [_setting("flows.validation_enabled", "Check each run that succeeds", "bool", True)]},
             {"title": "What is listed", "test": None,
              "settings": [_setting("dashboard.databases", "Databases on the dashboard", "list", state["databases"],
                                    placeholder="Every database")]},
             {"title": "Data up to", "test": None,
              "settings": [_setting("dashboard.up_to_after_flow", "Read data up to after a Flow run", "bool", True)]},
         ]},
    ]}


def _relation(source_id, database, name, kind="table", query=None, monitored=True, up_to=None, error=None):
    state = "off" if not monitored else "none" if not query else "error" if error else "value" if up_to else "pending"
    return {"source_id": source_id, "database": database, "name": name, "kind": kind, "query": query, "monitored": monitored,
            "state": state, "data_up_to": up_to, "error": error, "read_at": "2026-12-15T06:00:00Z" if up_to or error else None}


def _fresh_state(me, items=None):
    return {"me": dict(me), "calls": [], "unexpected": [], "fail": {}, "databases": [],
            # What PostgreSQL would answer for each query the page sends.
            "answers": {GOOD: "2026-12-14", WRONG_COLUMN: None},
            "items": items if items is not None else [
                _relation(11, "analytics", "reporting.mv_sell_out_weekly", "view",
                          "SELECT max(week_end) FROM reporting.mv_sell_out_weekly", up_to="2026-12-13"),
                _relation(12, "analytics", "staging.open_orders"),
                _relation(13, "analytics", "staging.price_list", query="SELECT max(valid_fromm) FROM staging.price_list",
                          error='column "valid_fromm" does not exist'),
                _relation(14, "analytics", "staging.channel_mapping", monitored=False),
                _relation(15, "archive", "history.sell_out_2019"),
            ]}


def _status(item):
    query, monitored = item["query"], item["monitored"]
    state = "off" if not monitored else "none" if not query else "error" if item["error"] else \
        "value" if item["data_up_to"] else "pending"
    return {"query": query, "monitored": monitored, "state": state,
            "data_up_to": item["data_up_to"] if monitored and query else None,
            "error": item["error"] if state == "error" else None,
            "read_at": item["read_at"] if monitored and query else None}


def _respond(state, route):
    request = route.request
    path, method = urlsplit(request.url).path, request.method
    body = request.post_data_json if method in {"PUT", "POST"} and request.post_data else None
    state["calls"].append((method, path, body))
    refusal = state["fail"].pop((method, path), None)
    if refusal:
        route.fulfill(status=refusal[0], json={"detail": refusal[1]})
        return
    parts = path.split("/")
    item = next((row for row in state["items"] if path.startswith(f"/api/overview/up-to/{row['source_id']}")), None)
    if path == "/api/me":
        payload = state["me"]
    elif path == "/api/version":
        payload = {"version": "settings-dashboard-fixture", "up_to_date": True}
    elif path == "/api/system/remote-flow-control":
        payload = {"enabled": False}
    elif path == "/api/validation/count":
        payload = {"open": 0}
    elif path == "/api/system/logs":
        payload = {"directory": "D:\\Metronome\\logs", "exists": False, "file_count": 0, "total_bytes": 0, "largest": []}
    elif path == "/api/system/settings/portal-login":
        payload = {"configured": False, "updated_at": None, "available": False, "source": None, "paused": False,
                   "paused_at": None, "paused_portal": None, "paused_refused": False, "failed_attempts": 0}
    elif path == "/api/system/settings" and method == "GET":
        payload = _registry(state)
    elif path == "/api/system/settings" and method == "PUT":
        state["databases"] = body["changes"]["dashboard.databases"] if "changes" in body else body["dashboard.databases"]
        payload = {"saved": [{"key": "dashboard.databases"}], **_registry(state)}
    elif path == "/api/overview/up-to" and method == "GET":
        names = sorted({row["database"] for row in state["items"]})
        payload = {"items": state["items"], "after_flow": True, "databases": [
            {"name": name, "relations": sum(row["database"] == name for row in state["items"]), "shown": True} for name in names]}
    elif item and method == "PUT" and len(parts) == 5:
        if body["query"] and not body["query"].lstrip().upper().startswith("SELECT"):
            route.fulfill(status=400, json={"detail": "The query must be a SELECT that returns one value."})
            return
        if body["query"] != item["query"]:
            item.update(data_up_to=None, error=None, read_at=None)
        item.update(query=body["query"], monitored=body["monitored"])
        payload = _status(item)
    elif item and method == "POST" and parts[-1] == "read":
        answer = state["answers"].get(item["query"])
        item.update(data_up_to=answer or item["data_up_to"], read_at="2026-12-15T09:00:00Z",
                    error=None if answer else 'column "order_datee" does not exist')
        payload = _status(item)
    elif item and method == "POST" and parts[-1] == "try":
        answer = state["answers"].get(body["query"])
        payload = {"data_up_to": answer, "error": None if answer else 'column "order_datee" does not exist'}
    else:
        state["unexpected"].append((method, path))
        route.fulfill(status=404, json={"detail": "Unexpected fixture request"})
        return
    route.fulfill(status=200, json=payload)


@pytest.fixture
def dashboard_settings():
    """Yields open(me=HOST, items=None, before=None) -> (page, state), on #settings/dashboard."""
    class QuietHandler(SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(ROOT / "app")))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{server.server_port}/static/index.html"
    opened = []
    try:
        with sync_playwright() as playwright:
            browser = launch(playwright)

            def open_page(me=HOST, items=None, before=None):
                state = _fresh_state(me, items)
                if before:
                    before(state)
                page = browser.new_page(viewport={"width": 1360, "height": 1000})
                errors = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.route("**/api/**", partial(_respond, state))
                page.goto(base + "#settings/dashboard")
                opened.append((page, state, errors))
                return page, state

            yield open_page
            for page, state, errors in opened:
                assert not errors, errors
                assert not state["unexpected"], state["unexpected"]
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def _shot(page, name):
    folder = os.environ.get("METRONOME_UI_EVIDENCE_DIR")
    if folder:
        Path(folder).mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(Path(folder) / f"settings-dashboard-{name}.png"), full_page=True)


def _row(page, source_id):
    return page.locator(f'[data-upto-row="{source_id}"]')


def _calls(state, method, path):
    return [body for called_method, called_path, body in state["calls"] if (called_method, called_path) == (method, path)]


def test_dashboard_is_a_settings_tab_in_reading_order_with_every_table_and_view(dashboard_settings):
    page, _state = dashboard_settings()
    expect(page.locator('#st-rail [data-st-section="dashboard"]')).to_have_attribute("aria-current", "true")
    expect(page.locator("#st-rail [data-st-section]")).to_have_text(["Freshness and alerts", "Dashboard", "AI", "Paths", "Flow workers"])
    panel = page.locator("#st-panel")
    expect(panel.get_by_role("heading", level=2)).to_have_text("Dashboard")
    # What is listed, then data up to with its queries, then the checks behind the data issues.
    expect(panel.get_by_role("heading", level=3)).to_have_text(["What is listed", "Data up to", "Data up to queries", "Data issues"])
    expect(panel.locator(".st-upto-known")).to_have_text("Scanned databases, with their tables and views: analytics (4), archive (1)")
    expect(panel.locator("#st-upto")).to_contain_text("5 tables and views · 2 with a query · 1 not monitored")

    rows = panel.locator(".st-upto-row")
    expect(rows).to_have_count(5)
    expect(rows.locator(".st-upto-name")).to_have_text([
        "analytics.reporting.mv_sell_out_weekly", "analytics.staging.open_orders", "analytics.staging.price_list",
        "analytics.staging.channel_mapping", "archive.history.sell_out_2019"])
    expect(rows.locator(".st-upto-kind")).to_have_text(["Materialized view", "Table", "Table", "Table", "Table"])
    # Each state is written, never only coloured.
    expect(rows.locator(".st-upto-state")).to_have_text([
        "Up to 13 Dec 2026", "No query", 'Query failed: column "valid_fromm" does not exist', "Not monitored", "No query"])
    expect(_row(page, 11).get_by_role("button")).to_have_text("Edit query")
    expect(_row(page, 12).get_by_role("button")).to_have_text("Add query")
    expect(_row(page, 14).get_by_role("checkbox", name="Monitored")).not_to_be_checked()
    expect(_row(page, 14).get_by_role("button", name="Add query")).to_be_disabled()
    assert page.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1"), \
        "the page scrolls sideways at 1360px"
    _shot(page, "list")

    page.get_by_label("Find a table or view").fill("PRICE")
    expect(rows.locator(".st-upto-name")).to_have_text(["analytics.staging.price_list"])
    expect(page.get_by_label("Find a table or view")).to_be_focused()
    page.get_by_label("Find a table or view").fill("nothing like this")
    expect(panel.locator("#st-upto-list")).to_have_text("Nothing matches.")


def test_a_query_is_tested_saved_and_read_and_a_wrong_one_says_why(dashboard_settings):
    page, state = dashboard_settings()
    row = _row(page, 12)
    row.get_by_role("button", name="Add query").click()
    editor = row.get_by_label("Query for staging.open_orders")
    expect(editor).to_be_focused()
    expect(row).to_contain_text("One SELECT that returns one value")

    # Test runs the query without saving it.
    editor.fill(WRONG_COLUMN)
    row.get_by_role("button", name="Test").click()
    expect(row.get_by_role("status")).to_have_text('The query failed: column "order_datee" does not exist')
    editor.fill(GOOD)
    row.get_by_role("button", name="Test").click()
    expect(row.get_by_role("status")).to_have_text("Returns 14 Dec 2026. Not saved yet.")
    assert _calls(state, "PUT", "/api/overview/up-to/12") == []
    expect(row.locator(".st-upto-state")).to_have_text("No query")

    # The server refuses what is not a SELECT: nothing is lost and the reason is shown.
    editor.fill("DELETE FROM staging.open_orders")
    row.get_by_role("button", name="Save and read").click()
    expect(row.get_by_role("status")).to_have_text("Not saved. The query must be a SELECT that returns one value.")
    expect(editor).to_have_value("DELETE FROM staging.open_orders")

    # Saved, then read at once.
    editor.fill(GOOD)
    row.get_by_role("button", name="Save and read").click()
    expect(row.get_by_role("status")).to_have_text("Saved. Up to 14 Dec 2026.")
    expect(row.locator(".st-upto-state")).to_have_text("Up to 14 Dec 2026")
    expect(row.locator("textarea")).to_have_count(0)
    expect(row.get_by_role("button")).to_have_text("Edit query")
    assert _calls(state, "PUT", "/api/overview/up-to/12")[-1] == {"query": GOOD, "monitored": True}
    assert _calls(state, "POST", "/api/overview/up-to/12/read") == [None]
    _shot(page, "saved")

    # A saved query whose read fails stays open with PostgreSQL's reason.
    row.get_by_role("button", name="Edit query").click()
    expect(row.get_by_label("Query for staging.open_orders")).to_have_value(GOOD)
    row.get_by_label("Query for staging.open_orders").fill(WRONG_COLUMN)
    row.get_by_role("button", name="Save and read").click()
    expect(row.get_by_role("status")).to_have_text('Saved. The query failed: column "order_datee" does not exist')
    expect(row.locator("textarea")).to_be_visible()
    # Cancel drops what was typed and keeps what is saved.
    row.get_by_label("Query for staging.open_orders").fill("SELECT 1")
    row.get_by_role("button", name="Cancel").click()
    expect(row.locator("textarea")).to_have_count(0)
    row.get_by_role("button", name="Edit query").click()
    expect(row.get_by_label("Query for staging.open_orders")).to_have_value(WRONG_COLUMN)


def test_a_table_is_left_out_of_monitoring_and_brought_back(dashboard_settings):
    page, state = dashboard_settings()
    row = _row(page, 11)
    row.get_by_role("checkbox", name="Monitored").uncheck()
    expect(row.locator(".st-upto-state")).to_have_text("Not monitored")
    expect(row.get_by_role("button", name="Edit query")).to_be_disabled()
    assert _calls(state, "PUT", "/api/overview/up-to/11") == [
        {"query": "SELECT max(week_end) FROM reporting.mv_sell_out_weekly", "monitored": False}]
    expect(page.locator("#st-upto")).to_contain_text("1 with a query · 2 not monitored")
    row.get_by_role("checkbox", name="Monitored").check()
    expect(row.locator(".st-upto-state")).to_have_text("Up to 13 Dec 2026")
    expect(row.get_by_role("button", name="Edit query")).to_be_enabled()

    # A refusal puts the tick back and says why.
    state["fail"][("PUT", "/api/overview/up-to/11")] = (503, "The database is busy. Try again.")
    row.get_by_role("checkbox", name="Monitored").click()          # one click; uncheck() would click again when the tick comes back
    expect(row.get_by_role("status")).to_have_text("Not saved. The database is busy. Try again.")
    expect(row.get_by_role("checkbox", name="Monitored")).to_be_checked()


def test_someone_away_from_the_host_pc_can_write_queries_but_not_change_the_settings(dashboard_settings):
    page, state = dashboard_settings(me=COLLEAGUE)
    expect(page.locator('#st-panel [data-st-key="dashboard.databases"]')).to_be_disabled()
    row = _row(page, 12)
    row.get_by_role("button", name="Add query").click()
    row.get_by_label("Query for staging.open_orders").fill(GOOD)
    row.get_by_role("button", name="Save and read").click()
    expect(row.locator(".st-upto-state")).to_have_text("Up to 14 Dec 2026")
    assert _calls(state, "PUT", "/api/system/settings") == []


def test_a_database_name_no_scan_knows_is_pointed_out(dashboard_settings):
    def chosen(state):
        state["databases"] = ["analytics", "anlytics_old"]
    page, _state = dashboard_settings(before=chosen)
    expect(page.locator(".st-upto-known")).to_be_visible()
    expect(page.locator("#st-panel")).to_contain_text("No scanned database is named anlytics_old.")
    # Tables of a database that is not listed stay here, so they can be set up or brought back.
    expect(_row(page, 15)).to_be_visible()


def test_the_list_says_when_it_cannot_load_and_when_there_is_nothing_yet(dashboard_settings):
    def broken(state):
        state["fail"][("GET", "/api/overview/up-to")] = (500, "The server is starting.")
    page, _state = dashboard_settings(before=broken)
    alert = page.locator("#st-panel").get_by_role("alert")
    expect(alert).to_have_text("The tables and views could not be loaded: The server is starting.")
    page.get_by_role("button", name="Try again").click()
    expect(page.locator(".st-upto-row")).to_have_count(5)

    empty, _state = dashboard_settings(items=[])
    expect(empty.locator("#st-upto-list")).to_have_text("No table or materialized view is listed yet. They appear after a full scan: Scanner.")
    expect(empty.locator("#st-upto-list").get_by_role("link", name="Scanner")).to_have_attribute("href", "#scanner")


def test_set_a_query_on_the_dashboard_opens_that_tables_editor(dashboard_settings):
    page, _state = dashboard_settings()
    expect(page.locator(".st-upto-row")).to_have_count(5)
    expect(page.locator(".st-upto-row textarea")).to_have_count(0)
    # The dashboard link stores the table's id and goes to this section; opening it again reads the list afresh.
    page.evaluate("window.settingsUpToAsked = 15")
    page.locator('#st-rail [data-st-section="freshness"]').click()
    page.locator('#st-rail [data-st-section="dashboard"]').click()
    expect(_row(page, 15).get_by_label("Query for history.sell_out_2019")).to_be_focused()
    expect(page.locator(".st-upto-row textarea")).to_have_count(1)
    assert page.evaluate("window.settingsUpToAsked") is None
