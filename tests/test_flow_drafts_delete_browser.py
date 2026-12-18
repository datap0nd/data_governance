"""Synthetic full-stack browser checks: Create flow offers Python only, and Draft flows can be cleared in one step.

The production Flows page in a real browser against the real Flows routes and
a temporary SQLite database. The Flows are fictional; no portal, Outlook,
PostgreSQL server or worker is contacted.
"""
import os
import socket
import threading
from pathlib import Path

import pytest
import uvicorn
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from playwright.sync_api import expect, sync_playwright

from app import database
from app.routers import flow_recordings, flows
from test_flow_triggers_preview import launch
from test_flows import _request, flow_db  # noqa: F401

pytestmark = pytest.mark.usefixtures("skip_flow_files")

ROOT = Path(__file__).resolve().parents[1]


def _python(tmp_path, name, **changes):
    script = tmp_path / "scripts" / f"{name.replace(' ', '_').lower()}.py"
    script.parent.mkdir(exist_ok=True)
    script.write_text("print('ok')\n", encoding="utf-8")
    return flows.create_flow(flows.FlowWrite(
        name=name, source_type="python", python_scripts=[str(script)], python_run_mode="run", **changes), _request())


def _draft(flow):
    with database.get_db() as db:
        db.execute("UPDATE flows SET classification='draft' WHERE id=?", (flow["id"],))
    return flow


def _names():
    with database.get_db() as db:
        return sorted(row[0] for row in db.execute("SELECT name FROM flows"))


@pytest.fixture
def ui(flow_db, tmp_path, monkeypatch):  # noqa: F811
    monkeypatch.setattr(flows, "launch_local_worker", lambda mode="headless": {"status": "launched", "mode": mode})
    seeded = {
        "production": _python(tmp_path, "Orders daily"),
        "first": _draft(_python(tmp_path, "Trial orders")),
        # Saved before new Flows became Python-only: such a draft is deleted like any other.
        "outlook": _draft(flows.create_flow(flows.FlowWrite(
            name="Trial inbox", source_type="outlook", outlook_subject_contains="CODE 42"), _request())),
        "active": _draft(_python(tmp_path, "Trial stock", enabled=True, schedule_type="daily", schedule_time="08:00")),
    }
    app = FastAPI()
    app.include_router(flows.router)
    app.include_router(flow_recordings.router)
    app.mount("/static", StaticFiles(directory=ROOT / "app" / "static"))
    app.mount("/fixture", StaticFiles(directory=ROOT / "tests" / "fixtures" / "flow-drafts", html=True))
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    url = f"http://127.0.0.1:{sock.getsockname()[1]}/fixture/"
    server = uvicorn.Server(uvicorn.Config(app, log_level="error"))
    thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
    thread.start()
    evidence = Path(os.environ.get("FLOW_DRAFTS_EVIDENCE_DIR") or tmp_path)
    evidence.mkdir(parents=True, exist_ok=True)
    try:
        with sync_playwright() as pw:
            browser = launch(pw)
            page = browser.new_page(viewport={"width": 1440, "height": 1000})
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto(url)
            page.locator('body[data-ready="true"]').wait_for()
            yield page, seeded, evidence
            assert not errors, errors
            browser.close()
    finally:
        server.should_exit = True
        thread.join(timeout=5)
        sock.close()


def open_drafts(page):
    page.get_by_role("tab", name="Draft flows").click()
    expect(page.get_by_role("tab", name="Draft flows")).to_have_attribute("aria-selected", "true")


def open_dialog(page):
    open_drafts(page)
    page.get_by_role("button", name="Delete all draft flows", exact=True).click()
    dialog = page.get_by_role("dialog")
    expect(dialog).to_be_visible()
    return dialog


def test_create_flow_offers_python_scripts_and_html_report_and_the_server_refuses_the_rest(ui):
    page, _, evidence = ui
    page.get_by_role("button", name="Create flow", exact=True).click()
    cards = page.locator(".flow-source-card")
    expect(cards).to_have_count(2)
    expect(cards.nth(0)).to_contain_text("Python scripts")
    expect(cards.nth(1)).to_contain_text("HTML report")
    for gone in ("Outlook", "From file", "Record a portal flow", "Website report"):
        expect(page.locator(".flow-source-card", has_text=gone)).to_have_count(0)
    page.screenshot(path=str(evidence / "create-flow-picker.png"), full_page=True)
    page.locator("#flow-source-python").click()
    expect(page.locator("#flow-builder-form")).to_have_attribute("data-source-type", "python")
    # A client that still asks for another source is told why, and nothing is saved.
    refused = page.evaluate("""async () => {
        const response = await fetch('/api/flows', {method: 'POST', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({name: 'Inbox data', source_type: 'outlook', outlook_subject_contains: 'CODE 42'})});
        return {status: response.status, body: await response.json()};
    }""")
    assert refused["status"] == 400
    assert refused["body"]["detail"].startswith("New Flows are created from Python scripts.")
    assert "Inbox data" not in _names()


def test_delete_all_is_offered_on_draft_flows_only_and_cancel_keeps_everything(ui):
    page, _, evidence = ui
    expect(page.get_by_role("button", name="Delete all draft flows")).to_have_count(0)
    dialog = open_dialog(page)
    expect(dialog.get_by_role("heading")).to_have_text("Delete 3 draft flows?")
    expect(dialog.locator(".flow-drafts-delete-list li")).to_have_text(["Trial inbox", "Trial orders", "Trial stock"])
    expect(dialog).to_contain_text("Flow folders, downloaded files and scripts will stay on disk.")
    expect(dialog).to_contain_text("1 of these flows is active. Metronome will pause it immediately before deletion.")
    submit = dialog.get_by_role("button", name="Permanently delete 3 draft flows")
    expect(submit).to_be_disabled()
    # The word must be typed exactly; lower case does not arm the button.
    dialog.get_by_label("Type DELETE to confirm").fill("delete")
    expect(submit).to_be_disabled()
    dialog.get_by_label("Type DELETE to confirm").fill("DELETE")
    expect(submit).to_be_enabled()
    page.screenshot(path=str(evidence / "drafts-delete-dialog.png"), full_page=True)
    dialog.get_by_role("button", name="Cancel").click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    assert _names() == ["Orders daily", "Trial inbox", "Trial orders", "Trial stock"]


def test_confirming_deletes_every_draft_keeps_production_and_leaves_the_folders(ui):
    page, seeded, evidence = ui
    folders = [Path(seeded[key]["flow_folder"]) for key in ("first", "outlook", "active")]
    assert all(folder.is_dir() for folder in folders)
    dialog = open_dialog(page)
    dialog.get_by_label("Type DELETE to confirm").fill("DELETE")
    dialog.get_by_role("button", name="Permanently delete 3 draft flows").click()
    expect(page.locator("#fixture-toast")).to_have_text("3 draft flows deleted; files on disk were kept.")
    expect(page.get_by_role("dialog")).to_have_count(0)
    # The list was read again and is still on Draft flows, now empty, with nothing left to delete.
    expect(page.get_by_role("tab", name="Draft flows")).to_have_attribute("aria-selected", "true")
    expect(page.locator("#flow-workspace")).to_contain_text("No draft flows")
    expect(page.get_by_role("button", name="Delete all draft flows")).to_have_count(0)
    page.screenshot(path=str(evidence / "drafts-deleted.png"), full_page=True)
    assert _names() == ["Orders daily"]
    assert all(folder.is_dir() for folder in folders), "deleting a Flow keeps its folder and files"


def test_a_draft_with_an_active_run_is_named_and_kept(ui):
    page, seeded, _ = ui
    flows.queue_run(seeded["first"]["id"], _request())
    page.reload()
    page.locator('body[data-ready="true"]').wait_for()
    dialog = open_dialog(page)
    expect(dialog.get_by_role("heading")).to_have_text("Delete 2 draft flows?")
    expect(dialog.locator(".flow-drafts-delete-list li")).to_have_text(["Trial inbox", "Trial stock"])
    expect(dialog.locator(".flow-delete-blocked")).to_have_text("1 draft flow has an active run and will be kept: Trial orders.")
    dialog.get_by_label("Type DELETE to confirm").fill("DELETE")
    dialog.get_by_role("button", name="Permanently delete 2 draft flows").click()
    expect(page.locator("#fixture-toast")).to_have_text("2 draft flows deleted; files on disk were kept.")
    assert _names() == ["Orders daily", "Trial orders"]


def test_a_flow_the_server_refuses_is_reported_with_its_reason_and_the_rest_are_deleted(ui):
    page, seeded, evidence = ui
    refused = seeded["outlook"]["id"]
    page.route(f"**/api/flows/{refused}", lambda route: route.fulfill(
        status=409, json={"detail": "A recording is in progress for this Flow."})
        if route.request.method == "DELETE" else route.continue_())
    dialog = open_dialog(page)
    dialog.get_by_label("Type DELETE to confirm").fill("DELETE")
    dialog.get_by_role("button", name="Permanently delete 3 draft flows").click()
    expect(dialog.get_by_role("alert")).to_have_text(
        "2 of 3 deleted. Not deleted: Trial inbox: A recording is in progress for this Flow.")
    expect(dialog.get_by_label("Type DELETE to confirm")).to_be_hidden()
    expect(dialog.get_by_role("button", name="Permanently delete 3 draft flows")).to_be_hidden()
    page.screenshot(path=str(evidence / "drafts-delete-partly-refused.png"), full_page=True)
    dialog.get_by_role("button", name="Close").click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    # The Flow that stayed is still listed under Draft flows and can be tried again.
    expect(page.locator(f'tr[data-flow-id="{refused}"]')).to_have_count(1)
    expect(page.get_by_role("button", name="Delete all draft flows", exact=True)).to_be_visible()
    assert _names() == ["Orders daily", "Trial inbox"]


def test_escape_closes_the_dialog_before_deleting_and_not_while_flows_are_being_deleted(ui):
    page, seeded, _ = ui
    dialog = open_dialog(page)
    page.keyboard.press("Escape")
    expect(page.get_by_role("dialog")).to_have_count(0)
    assert len(_names()) == 4
    # Hold the first delete so the dialog can be tried while the work is under way.
    held = []
    page.route(f"**/api/flows/{seeded['outlook']['id']}", lambda route: held.append(route)
               if route.request.method == "DELETE" else route.continue_())
    dialog = open_dialog(page)
    dialog.get_by_label("Type DELETE to confirm").fill("DELETE")
    dialog.get_by_role("button", name="Permanently delete 3 draft flows").click()
    expect(dialog.get_by_role("status")).to_have_text("Deleting 1 of 3: Trial inbox")
    expect(dialog.get_by_role("button", name="Cancel")).to_be_disabled()
    expect(dialog.get_by_role("button", name="Permanently delete 3 draft flows")).to_be_disabled()
    dialog.dispatch_event("keydown", {"key": "Escape"})
    expect(dialog).to_be_visible()
    held[0].continue_()
    expect(page.locator("#fixture-toast")).to_have_text("3 draft flows deleted; files on disk were kept.")
    expect(page.get_by_role("dialog")).to_have_count(0)
    assert _names() == ["Orders daily"]
