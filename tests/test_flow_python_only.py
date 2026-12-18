"""New Flows are Python Flows; the Flows saved before that keep working.

Synthetic: a temporary SQLite database and Flows folder, fictional scripts and
mailbox subject, and HTTP requests through FastAPI's in-process test client.
No portal, Outlook, PostgreSQL server or worker is contacted.
"""
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import database
from app.routers import flow_recordings, flows
from test_flows import _asap_site, _flow, _mark_discovered, _request, _seed_catalog, flow_db  # noqa: F401

pytestmark = pytest.mark.usefixtures("skip_flow_files")

ROOT = Path(__file__).resolve().parents[1]
REFUSAL = ("New Flows are created from Python scripts. Existing website, Outlook and "
           "file Flows keep running and can still be edited.")


@pytest.fixture
def client(flow_db):  # noqa: F811
    app = FastAPI()
    app.include_router(flows.router)
    app.include_router(flow_recordings.router)
    return TestClient(app)


def _flow_count():
    with database.get_db() as db:
        return db.execute("SELECT COUNT(*) FROM flows").fetchone()[0]


def _outlook(**overrides):
    return {"name": "Inbox data", "source_type": "outlook", "outlook_subject_contains": "CODE 42",
            "schedule_type": "daily", "schedule_time": "08:00", **overrides}


def _website(**changes):
    """A complete, valid website Flow: only the Python-only rule can refuse it."""
    site, report = _seed_catalog()
    _mark_discovered(report["id"])
    body = _flow(site["id"], report["id"]).model_dump(mode="json", exclude_unset=True)
    return {**body, **changes}


def _recorded():
    site = flows.create_site(_asap_site(), _request())
    report = flows.create_report(flows.ReportWrite(
        site_id=site["id"], name="Sales recording", report_url="http://localhost/report",
        automation={"kind": "recorded_route"}), _request())
    return {"name": "Recorded sales", "site_id": site["id"], "report_id": report["id"], "execution_method": "recorded",
            "period_strategy": "none", "file_format": "xlsx", "filename_template": "{report}_{index}.xlsx",
            "browser_mode": "headed"}


def _older_client():
    """A client written before source types existed sends none: that was a website Flow."""
    body = _website()
    body.pop("source_type", None)
    return body


@pytest.mark.parametrize("build", [
    _outlook,
    lambda: {"name": "Local snapshot", "source_type": "file", "local_file_path": "/data/daily.csv"},
    _website, _recorded, _older_client,
], ids=["outlook", "file", "website", "recorded", "no source type"])
def test_creating_a_flow_that_is_not_python_is_refused_and_saves_nothing(client, build):
    body = build()
    # Each body is one the application accepted before the rule, so the rule is what refuses it.
    assert flows.FlowWrite(**body).source_type != "python"

    response = client.post("/api/flows", json=body)

    assert response.status_code == 400, response.text
    assert response.json() == {"detail": REFUSAL}
    assert _flow_count() == 0


def test_recording_a_new_portal_flow_is_refused_and_saves_no_flow_or_report(client):
    site = flows.create_site(_asap_site(), _request())

    response = client.post("/api/flows/recordings/draft",
                           json={"name": "Recorded sales", "site_id": site["id"], "report_url": "http://localhost/report"})

    assert response.status_code == 400
    assert response.json() == {"detail": REFUSAL}
    assert _flow_count() == 0
    with database.get_db() as db:
        assert db.execute("SELECT COUNT(*) FROM flow_reports WHERE site_id=?", (site["id"],)).fetchone()[0] == 0


def test_a_python_flow_is_still_created_over_http(client, tmp_path):
    script = tmp_path / "scripts" / "fetch_orders.py"
    script.parent.mkdir()
    script.write_text("print('orders')\n", encoding="utf-8")

    response = client.post("/api/flows", json={
        "name": "Python orders", "source_type": "python", "python_scripts": [str(script)],
        "python_run_mode": "run", "schedule_type": "daily", "schedule_time": "08:00"})

    assert response.status_code == 200, response.text
    saved = response.json()
    assert saved["source_type"] == "python" and saved["python_scripts"] == [str(script)]
    assert Path(saved["flow_folder"]).is_dir()
    assert _flow_count() == 1


def test_an_outlook_flow_saved_earlier_is_still_edited_and_still_builds_its_job(client):
    saved = flows.create_flow(flows.FlowWrite(**_outlook()), _request())

    response = client.put(f"/api/flows/{saved['id']}", json=_outlook(outlook_subject_contains="CODE 43"))

    assert response.status_code == 200, response.text
    assert response.json()["outlook_subject_contains"] == "CODE 43"
    with database.get_db() as db:
        job = flows._build_job(db, saved["id"])
    assert job["flow"]["source_type"] == "outlook"
    assert job["outlook_source"]["enabled"] is True


def test_a_python_flow_cannot_be_turned_into_another_source_by_editing(client, tmp_path):
    script = tmp_path / "fetch_orders.py"
    script.write_text("print('orders')\n", encoding="utf-8")
    saved = flows.create_flow(flows.FlowWrite(
        name="Python orders", source_type="python", python_scripts=[str(script)], python_run_mode="run"), _request())

    response = client.put(f"/api/flows/{saved['id']}", json=_outlook(name="Python orders"))

    assert response.status_code == 409, response.text
    with database.get_db() as db:
        assert db.execute("SELECT source_type FROM flows WHERE id=?", (saved["id"],)).fetchone()[0] == "python"


def test_create_flow_offers_python_scripts_and_html_report_only():
    """Reads app.js: the picker's cards and the entry points behind them."""
    source = (ROOT / "app" / "static" / "app.js").read_text(encoding="utf-8")
    picker = source[source.index("function _flowSourcePickerHtml"):source.index("function _flowListHtml")]

    assert picker.count('class="flow-source-card"') == 2
    assert 'id="flow-source-python"' in picker and 'id="flow-source-html"' in picker
    for gone in ("flow-source-outlook", "flow-source-file", "flow-source-record", "flow-source-portal"):
        assert gone not in source, gone
    # Nothing opens the builder on a new Outlook, file or recorded Flow any more.
    assert '_source_type: "outlook"' not in source and '_source_type: "file"' not in source
    recordings = (ROOT / "app" / "static" / "flow_recordings.js").read_text(encoding="utf-8")
    assert "create" not in recordings
