"""Dashboard > HTML reports: a report that reads many tables keeps the list as wide as the page.

Synthetic: the production page in a real browser, with fictional HTTP
responses from a small stand-in for the server. No live app, database or
PostgreSQL access. tests/test_data_overview_page.mjs covers the row markup.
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


def _tables(count):
    return [f"reporting.mv_sell_out_weekly_region_{number:02d}" for number in range(1, count + 1)]


def _report(report_id, name, tables, attention=()):
    return {"id": report_id, "name": name, "kind": "report", "flow_id": 100 + report_id, "flow_name": f"{name} refresh",
            "owner_ids": [1], "last_refreshed": "2026-12-14T02:00:00Z",
            "refreshed_from": "Last refresh that published the report", "data_up_to": "2026-12-12",
            "reads": _tables(tables), "attention": list(attention)}


OVERVIEW = {
    "people": [{"id": 1, "name": "Ana Costa"}],
    "failed_flows": {"count": 0, "flows": []},
    "objects": {"items": [], "checked_at": "2026-12-14T06:00:00Z", "hidden_databases": []},
    "reports": [
        _report(1, "Sell-out weekly", 1),
        _report(2, "Inventory aging and channel stock cover", 14, [
            {"kind": "review", "count": 2, "flow_id": 1, "flow_name": "Channel stock weekly load", "owner_id": 1}]),
        _report(3, "Global supply overview", 30),
    ],
}
RESPONSES = {
    "/api/me": {"person_id": 1, "name": "Ana Costa", "is_local": True, "is_host": True, "is_admin": True},
    "/api/version": {"version": "dashboard-reads-fixture", "up_to_date": True},
    "/api/system/remote-flow-control": {"enabled": False},
    "/api/validation/count": {"open": 0},
    "/api/validation/issues": {"issues": [], "people": [],
                               "counts": {"open": 0, "wrong": 0, "fixed": 0, "invalid": 0, "fixed_recently": 0}},
    "/api/overview": OVERVIEW,
}


def _respond(unexpected, route):
    path = urlsplit(route.request.url).path
    if path not in RESPONSES:
        unexpected.append((route.request.method, path))
        route.fulfill(status=404, json={"detail": "Unexpected fixture request"})
        return
    route.fulfill(status=200, json=RESPONSES[path])


@pytest.fixture(params=[1280, 1600])
def dashboard(request, tmp_path):
    class QuietHandler(SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(ROOT / "app")))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    evidence = Path(os.environ.get("DASHBOARD_EVIDENCE_DIR") or tmp_path)
    evidence.mkdir(parents=True, exist_ok=True)
    try:
        with sync_playwright() as playwright:
            browser = launch(playwright)
            page = browser.new_page(viewport={"width": request.param, "height": 900})
            errors, unexpected = [], []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.route("**/api/**", partial(_respond, unexpected))
            page.goto(f"http://127.0.0.1:{server.server_port}/static/index.html")
            page.locator('[data-toggle="report"]').click()
            page.locator("#ov-group-report .ov-table").wait_for()
            yield page, evidence / f"dashboard-reads-{request.param}"
            assert not errors, errors
            assert not unexpected, unexpected
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def fits(page):
    """The list needs no sideways scroll, and neither does the page."""
    sizes = page.evaluate("""() => { const wrap = document.querySelector('#ov-group-report .ov-table-wrap');
        return {table: wrap.scrollWidth, room: wrap.clientWidth, page: document.documentElement.scrollWidth, window: innerWidth}; }""")
    assert sizes["table"] <= sizes["room"], sizes
    assert sizes["page"] <= sizes["window"], sizes


def test_a_report_reading_thirty_tables_names_three_and_the_list_fits_the_page(dashboard):
    page, shot = dashboard
    row = page.locator("#ov-group-report tbody tr", has_text="Global supply overview")
    reads = row.locator(".ov-reads")
    expect(reads).to_contain_text("Reads reporting.mv_sell_out_weekly_region_01, reporting.mv_sell_out_weekly_region_02, "
                                  "reporting.mv_sell_out_weekly_region_03")
    expect(reads).not_to_contain_text("region_04")
    more = row.get_by_role("button", name="and 27 more")
    expect(more).to_have_attribute("aria-expanded", "false")
    # One table is named as it is, with no button.
    expect(page.locator("#ov-group-report tbody tr", has_text="Sell-out weekly").get_by_role("button")).to_have_count(0)
    fits(page)
    page.screenshot(path=f"{shot}.png", full_page=True)

    more.click()
    fewer = row.get_by_role("button", name="Show fewer")
    expect(fewer).to_be_focused()
    expect(fewer).to_have_attribute("aria-expanded", "true")
    expect(reads).to_contain_text("reporting.mv_sell_out_weekly_region_30")
    # The other report stays as it was, and every name wraps inside its column.
    expect(page.get_by_role("button", name="and 11 more")).to_be_visible()
    fits(page)
    page.screenshot(path=f"{shot}-opened.png", full_page=True)

    fewer.click()
    expect(row.get_by_role("button", name="and 27 more")).to_be_focused()
    expect(reads).not_to_contain_text("region_04")
    fits(page)


def test_searching_for_a_table_behind_the_button_shows_it(dashboard):
    page, _ = dashboard
    page.get_by_label("Find a report, view, table or Flow").fill("region_29")
    rows = page.locator("#ov-group-report tbody tr")
    expect(rows).to_have_count(1)
    expect(rows.first).to_contain_text("Global supply overview")
    expect(rows.first.locator(".ov-reads")).to_contain_text("reporting.mv_sell_out_weekly_region_29")
    fits(page)
