"""HTML report refresh Flows: configuration, access, triggers, stage events, history and Reports.

Synthetic fixtures only: a disposable SQLite database, fictional people and
tokens, repositories that are never contacted, and console lines posted the way
a worker posts them. The runner that pulls a repository has its own tests in
test_html_report_runner.py.
"""
from __future__ import annotations

import json
import shutil
import time
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app import config, database, github_tokens, html_reports, settings_registry
from app.flow_script_live import LiveObserver
from app.routers import flows, lineage, reports, system_settings
from test_flows import _request, flow_db  # noqa: F401  (fixture)

# Saving a Flow here is set-up, not the subject: see skip_flow_files in conftest.py.
pytestmark = pytest.mark.usefixtures("skip_flow_files")

KEY = "smp_trade_in_value_html"
REPOSITORY = "https://github.example.com/team/smp_trade_in_value_html"
WORKER = "test-worker"
VIEW = {"database": "analytics", "schema": "public", "name": "mv_trade_in_value"}


@pytest.fixture
def queue(monkeypatch):
    """Queue runs without starting a worker process."""
    monkeypatch.setattr(flows, "launch_local_worker", lambda mode="headless": {"status": "online"})


@pytest.fixture(autouse=True)
def tokens(monkeypatch):
    """Ana (person 1) has saved a GitHub token; Omar (person 2) has not."""
    monkeypatch.setattr(config, "ENV_FILE", None)
    monkeypatch.setenv("DG_USER_GITHUB_TOKEN_1", "fictional-token-of-ana")
    monkeypatch.delenv("DG_USER_GITHUB_TOKEN_2", raising=False)


def _people():
    with database.get_db() as db:
        db.execute("INSERT OR IGNORE INTO people(id, name, role) VALUES (1, 'Ana Costa', 'BI')")
        db.execute("INSERT OR IGNORE INTO people(id, name, role) VALUES (2, 'Omar Haddad', 'Business')")


def _configure(tmp_path=None):
    """The people an HTML report needs: every report has an owner with a token."""
    _people()


def _flow(**overrides):
    values = {
        "name": "Trade-in value", "source_type": "python", "owner_person_id": 1,
        "html_report": {"report_key": KEY, "repository_url": REPOSITORY,
                        "site_url": "https://pages.example.com/team/smp-trade-in-value-html/"},
        "schedule_type": "daily", "schedule_time": "07:30",
    }
    values.update(overrides)
    return flows.FlowWrite(**values)


def _report_block(**overrides):
    return {"report_key": KEY, "repository_url": REPOSITORY, **overrides}


def _guest(person_id=2):
    return SimpleNamespace(state=SimpleNamespace(actor="Guest", person_id=person_id, is_host=False))


def _event(stage, status, duration=None, *, report=KEY, version=1):
    payload = {"version": version, "report": report, "stage": stage, "status": status}
    if duration is not None:
        payload["duration_seconds"] = duration
    return "METRONOME_STAGE " + json.dumps(payload)


def _running(run_id, started="2026-11-17T08:00:00"):
    flows.register_worker(flows.WorkerRegister(
        worker_id=WORKER, display_name="Test", capabilities={"adapters": ["python_script"]},
    ))
    with database.get_db() as db:
        db.execute("UPDATE flow_runs SET status='running', worker_id=?, started_at=? WHERE id=?",
                   (WORKER, started, run_id))


def _finish(run_id, status, finished="2026-11-17T08:02:00", error=None):
    with database.get_db() as db:
        db.execute("UPDATE flow_runs SET status=?, finished_at=?, error=? WHERE id=?",
                   (status, finished, error, run_id))


def _post(run_id, lines, first=1):
    """Console lines as a worker posts them: (seconds after 08:00 UTC, stream, text)."""
    body = flows.WorkerLive(lines=[
        flows.LiveLine(line_no=first + index, stream=stream, text=text, pid=7,
                       at=f"2026-11-17T08:{int(offset) // 60:02d}:{offset % 60:06.3f}+00:00")
        for index, (offset, stream, text) in enumerate(lines)
    ])
    return flows.update_run_live(WORKER, run_id, body)


# --- Configuration ---------------------------------------------------------------

def test_the_script_name_is_one_plain_file_name(flow_db):
    assert html_reports.refresh_settings()["script_name"] == "refresh_and_deploy.py"
    for bad in ("scripts/refresh.py", "..\\refresh.py", "refresh and deploy.py", "refresh.ps1", "{flow}.py", '"x".py'):
        with pytest.raises(settings_registry.SettingsRejected) as refused:
            settings_registry.save({html_reports.SCRIPT_NAME: bad})
        assert ".py file name without folders" in refused.value.errors[html_reports.SCRIPT_NAME], bad
    settings_registry.save({html_reports.SCRIPT_NAME: "build_report.py"})
    assert html_reports.public_settings()["script_name"] == "build_report.py"


def test_only_the_host_pc_changes_the_script_name(flow_db):
    with pytest.raises(flows.HTTPException) as refused:
        system_settings.save_settings(
            system_settings.SettingsWrite(values={html_reports.SCRIPT_NAME: "other.py"}), _guest(),
        )
    assert refused.value.status_code == 403
    assert settings_registry.get(html_reports.SCRIPT_NAME) == "refresh_and_deploy.py"


def test_the_settings_of_the_removed_controller_are_deleted_on_start(flow_db):
    with database.get_db() as db:
        db.execute("INSERT INTO app_settings(key, value) VALUES ('html_reports.controller_script', 'D:/x/refresh.py')")
    database.init_db()
    with database.get_db() as db:
        assert db.execute("SELECT count(*) FROM app_settings WHERE key LIKE 'html_reports.%'").fetchone()[0] == 0


def test_a_report_is_its_repository_link(flow_db):
    _configure()
    # The report's name comes from the end of the link when none is sent.
    saved = flows.create_flow(_flow(name="Sales", html_report={"repository_url": "https://github.example.com/team/sales_daily_html.git"}),
                              _request())
    assert saved["html_report"]["report_key"] == "sales_daily_html"
    assert saved["html_report"]["after_view"] is None
    for bad in ({"report_key": KEY},                                                  # no repository
                _report_block(repository_url="https://deploy:secret@github.example.com/team/r"),
                _report_block(repository_url="file:///C:/repo"),
                _report_block(repository_url="https://github.example.com/only-one-part"),
                _report_block(repository_url="https://github.example.com/team/{flow}"),
                _report_block(report_key="two words"),
                _report_block(command="evil.exe"),
                _report_block(site_url="https://user:pass@pages.example.com/"),
                _report_block(after_view={"schema": "public"})):
        with pytest.raises(ValidationError):
            _flow(html_report=bad)
    with pytest.raises(ValidationError):
        _flow(source_type="file", local_file_path="C:\\in.csv")
    assert [flow["name"] for flow in flows.list_flows()] == ["Sales"]


def test_the_browser_never_chooses_the_command(flow_db):
    _configure()
    saved = flows.create_flow(_flow(
        python_scripts=["C:\\evil\\payload.py"], python_script_arguments=["--wipe"],
        python_interpreter="C:\\evil\\python.exe", python_run_mode="outputs",
    ), _request())
    folder = str(Path(saved["flow_folder"]) / "repository")
    assert saved["python_scripts"] == [str(html_reports.RUNNER)] and html_reports.RUNNER.is_file()
    assert flows.flow_python.split_arguments(saved["python_script_arguments"][0]) == [
        "--repository", REPOSITORY, "--folder", folder, "--script", "refresh_and_deploy.py", "--report", KEY,
    ]
    assert saved["python_interpreter"] is None and saved["python_run_mode"] == "run"
    # A generic edit without the block keeps the Flow an HTML report refresh.
    body = _flow(html_report=None, python_scripts=["C:\\evil\\payload.py"])
    updated = flows.update_flow(saved["id"], body, _request())
    assert updated["html_report"]["report_key"] == KEY
    assert updated["python_scripts"] == [str(html_reports.RUNNER)]
    with database.get_db() as db:
        job = flows._build_job(db, saved["id"])
    assert job["python_source"]["scripts"] == [str(html_reports.RUNNER)]
    assert job["python_source"]["mode"] == "run" and job["python_source"]["interpreter"] == ""
    assert job["flow"]["source_type"] == "python" and job["flow"]["owner_person_id"] == 1
    assert job["html_report"] == {
        "report_key": KEY, "publishes": True, "repository_url": REPOSITORY,
        "site_url": "https://pages.example.com/team/smp-trade-in-value-html/", "script_name": "refresh_and_deploy.py",
    }


def test_every_argument_survives_as_one_value(flow_db):
    line = html_reports.command(_report_block(), {"script_name": "build.py"}, "D:\\Flow Files\\Python\\Trade in value")[1]
    rendered = flows.flow_python.render_arguments(line, flow_name="x", run_id=7, date="2026-11-17")
    assert flows.flow_python.split_arguments(rendered)[3] == str(Path("D:\\Flow Files\\Python\\Trade in value") / "repository")
    with pytest.raises(ValueError, match="brace"):
        html_reports.command(_report_block(), {"script_name": "build.py"}, "D:\\Flows\\{date}")
    with pytest.raises(ValueError, match="no folder"):
        html_reports.command(_report_block(), {"script_name": "build.py"}, None)


# --- Owner and token: no report runs as someone else -----------------------------------

def test_a_report_needs_an_owner_with_a_saved_token(flow_db, queue):
    _configure()
    with pytest.raises(flows.HTTPException) as refused:
        flows.create_flow(_flow(owner_person_id=None), _request())
    assert refused.value.status_code == 409 and "needs an owner" in refused.value.detail
    with pytest.raises(flows.HTTPException) as refused:
        flows.create_flow(_flow(owner_person_id=2), _request())
    assert refused.value.status_code == 409 and "has not saved a GitHub token" in refused.value.detail
    assert flows.list_flows() == []
    # A person adds a report for themselves: they become its owner.
    with pytest.raises(flows.HTTPException) as refused:
        flows.create_flow(_flow(owner_person_id=None), _guest(person_id=2))
    assert "has not saved a GitHub token" in refused.value.detail
    saved = flows.create_flow(_flow(owner_person_id=None, enabled=True), _guest(person_id=1))
    assert saved["owner_person_id"] == 1


def test_a_run_stops_when_the_owner_token_is_gone(flow_db, queue, monkeypatch):
    _configure()
    saved = flows.create_flow(_flow(enabled=True), _request())
    monkeypatch.delenv("DG_USER_GITHUB_TOKEN_1")
    # Someone else's token is never borrowed.
    monkeypatch.setenv("DG_USER_GITHUB_TOKEN_2", "fictional-token-of-omar")
    assert github_tokens.saved_ids() == {2}
    with pytest.raises(flows.HTTPException) as refused:
        flows.queue_flow_run(saved["id"], actor="Analyst")
    assert refused.value.status_code == 409 and "never uses another person's token" in refused.value.detail
    # A scheduled run is not queued either; the reason is kept on the Flow.
    with database.get_db() as db:
        db.execute("UPDATE flows SET next_run_at='2020-01-01T00:00:00' WHERE id=?", (saved["id"],))
    assert flows.queue_due_flows()["count"] == 0
    assert "has not saved a GitHub token" in flows.get_flow(saved["id"])["last_error"]
    # Its schedule can still be edited while the token is missing.
    assert flows.update_flow(saved["id"], _flow(schedule_time="09:15"), _request())["schedule_time"] == "09:15"


def test_only_the_owner_or_host_edits_and_anyone_may_run(flow_db, queue):
    _configure()
    saved = flows.create_flow(_flow(), _request())
    with pytest.raises(flows.HTTPException) as refused:
        flows.update_flow(saved["id"], _flow(name="Renamed"), _guest(person_id=2))
    assert refused.value.status_code == 403
    with pytest.raises(flows.HTTPException) as refused:
        flows.set_flow_enabled(saved["id"], flows.FlowEnabledWrite(enabled=False), _guest(person_id=2))
    assert refused.value.status_code == 403
    owner_edit = flows.update_flow(saved["id"], _flow(name="Renamed"), _guest(person_id=1))
    assert owner_edit["name"] == "Renamed"
    assert flows.queue_run(saved["id"], _guest(person_id=2))["status"] == "queued"


# --- Queuing: fail closed and one refresh per report ------------------------------------

def test_the_local_folder_is_a_writable_folder_on_a_local_disk(flow_db, tmp_path):
    settings = html_reports.refresh_settings()
    assert settings["local_folder"] == "" and settings["delete_copy"] is False
    blocked = tmp_path / "a file"
    blocked.write_text("x", encoding="utf-8")
    cases = {
        "\\\\MX-SHARE\\Reports\\html": "cmd.exe",          # UNC: the reason the setting exists
        "//mx-share/reports/html": "cmd.exe",
        "reports/html": "full path of a folder on a local disk",   # relative
        "..\\html": "full path of a folder on a local disk",
        str(tmp_path / "{date}"): "braces or quotes",
        str(blocked / "html"): "cannot create or write to",       # cannot be created
    }
    for bad, reason in cases.items():
        with pytest.raises(settings_registry.SettingsRejected) as refused:
            settings_registry.save({html_reports.LOCAL_FOLDER: bad})
        assert reason in refused.value.errors[html_reports.LOCAL_FOLDER], bad
    assert settings_registry.get(html_reports.LOCAL_FOLDER) == ""
    local = tmp_path / "MetronomeHtml"
    settings_registry.save({html_reports.LOCAL_FOLDER: f"  {local}  "})
    assert html_reports.refresh_settings()["local_folder"] == str(local) and local.is_dir()
    # The tab is told the script name only, never a folder on the worker.
    assert set(html_reports.public_settings()) == {"script_name", "settings_place"}
    settings_registry.save({html_reports.LOCAL_FOLDER: ""})
    assert html_reports.refresh_settings()["local_folder"] == ""
    for key in (html_reports.LOCAL_FOLDER, html_reports.DELETE_COPY):
        with pytest.raises(flows.HTTPException) as refused:
            system_settings.save_settings(system_settings.SettingsWrite(values={key: ""}), _guest())
        assert refused.value.status_code == 403


def test_the_copy_lives_in_the_local_folder_only_when_one_is_set(flow_db, queue, tmp_path):
    _configure()
    saved = flows.create_flow(_flow(enabled=True), _request())
    default = ["--repository", REPOSITORY, "--folder", str(Path(saved["flow_folder"]) / "repository"),
               "--script", "refresh_and_deploy.py", "--report", KEY]
    split = flows.flow_python.split_arguments

    def queued():
        run = flows.queue_flow_run(saved["id"], actor="Analyst")
        flows.stop_run(saved["id"], _request())
        return split(run["job"]["python_source"]["arguments"][0])

    assert queued() == default
    # Deleting applies to the local folder only: alone it changes nothing.
    settings_registry.save({html_reports.DELETE_COPY: True})
    assert queued() == default
    local = tmp_path / "Metronome Html"
    settings_registry.save({html_reports.LOCAL_FOLDER: str(local)})
    in_local = [*default[:3], str(local / KEY), *default[4:], "--local-root", str(local)]
    assert queued() == [*in_local, "--delete-after"]
    settings_registry.save({html_reports.DELETE_COPY: False})
    assert queued() == in_local
    # The setting is read when a run is queued; nothing was moved or deleted in the Flow folder.
    settings_registry.save({html_reports.LOCAL_FOLDER: ""})
    assert queued() == default
    # A value that is no longer a local path stops the run instead of falling back.
    with pytest.raises(ValueError, match="cmd.exe"):
        html_reports.command(_report_block(), {"script_name": "build.py", "local_folder": "\\\\srv\\share"}, "D:\\Flows\\x")


def test_a_removed_report_can_be_added_again(flow_db):
    _configure()
    first = flows.create_flow(_flow(), _request())
    # A run leaves files behind, so removing the report keeps its folder.
    kept = Path(first["flow_folder"]) / "repository" / "index.html"
    kept.parent.mkdir(parents=True)
    kept.write_text("earlier copy", encoding="utf-8")
    flows.delete_flow(first["id"], flows.FlowDeleteWrite(confirmation="Trade-in value"), _request())
    assert kept.exists()
    again = flows.create_flow(_flow(), _request())
    assert again["flow_folder"] != first["flow_folder"] and Path(again["flow_folder"]).is_dir()
    assert Path(again["flow_folder"]).name == f"Trade-in value {again['id']}"
    assert str(Path(again["flow_folder"]) / "repository") in again["python_script_arguments"][0]
    assert kept.read_text(encoding="utf-8") == "earlier copy"


def test_each_run_rebuilds_the_command_and_fails_closed(flow_db, queue):
    _configure()
    saved = flows.create_flow(_flow(enabled=True), _request())
    settings_registry.save({html_reports.SCRIPT_NAME: "build_report.py"})
    run = flows.queue_flow_run(saved["id"], actor="Analyst")
    assert "--script build_report.py" in run["job"]["python_source"]["arguments"][0]
    assert run["job"]["html_report"]["script_name"] == "build_report.py"
    flows.stop_run(saved["id"], _request())

    # A block saved for the removed controller has no repository: it never
    # runs, and stays an HTML report instead of becoming a plain script Flow.
    for block in ('{"report_key": "smp_trade_in_value_html", "mode": "live"}', '{"report_key": "two words"}', "not json"):
        with database.get_db() as db:
            db.execute("UPDATE flows SET html_report_json=? WHERE id=?", (block, saved["id"]))
        with pytest.raises(flows.HTTPException) as refused:
            flows.queue_flow_run(saved["id"], actor="Analyst")
        assert refused.value.status_code == 409 and "no usable repository link" in refused.value.detail
        assert flows.get_flow(saved["id"])["html_report"]["damaged"] is True
    assert html_reports.saved_config('{"report_key": "smp_trade_in_value_html", "mode": "live"}')["report_key"] == KEY


def test_an_html_report_has_no_remote_test(flow_db, queue):
    _configure()
    saved = flows.create_flow(_flow(), _request())
    with pytest.raises(flows.HTTPException) as refused:
        flows.queue_flow_run(saved["id"], actor="remote", trigger_type="remote_test")
    assert refused.value.status_code == 409 and "no remote test" in refused.value.detail
    assert flows.list_runs(flow_id=saved["id"], status=None, before_id=None, limit=10) == []


def test_one_refresh_per_report_at_a_time(flow_db, queue):
    _configure()
    first = flows.create_flow(_flow(), _request())
    second = flows.create_flow(_flow(name="Trade-in value copy"), _request())
    flows.queue_flow_run(first["id"], actor="Analyst")
    with pytest.raises(flows.HTTPException) as refused:
        flows.queue_flow_run(second["id"], actor="Analyst")
    assert refused.value.status_code == 409
    assert "already being refreshed by Flow 'Trade-in value'" in refused.value.detail


# --- Refresh after a materialized view ---------------------------------------------------

def _view_flow(**overrides):
    values = {"schedule_type": "manual", "schedule_time": None, "enabled": True,
              "html_report": _report_block(after_view=VIEW)}
    values.update(overrides)
    return _flow(**values)


def test_a_refreshed_view_queues_the_reports_waiting_for_it(flow_db, queue):
    _configure()
    waiting = flows.create_flow(_view_flow(), _request())
    other = flows.create_flow(_view_flow(name="Stock cover", html_report={
        "repository_url": "https://github.example.com/team/stock_cover_html",
        "after_view": {**VIEW, "name": "mv_stock_cover"}}), _request())
    paused = flows.create_flow(_view_flow(name="Paused", enabled=False, html_report={
        "repository_url": "https://github.example.com/team/paused_html", "after_view": VIEW}), _request())
    assert _report("Trade-in value").frequency == "After public.mv_trade_in_value refreshes"

    assert flows.queue_html_reports_after_views([]) == []
    assert flows.queue_html_reports_after_views([{"schema": "public"}, {**VIEW, "database": "other"}]) == []
    queued = flows.queue_html_reports_after_views([VIEW])
    assert len(queued) == 1
    run = flows.get_run(queued[0])
    assert (run["flow_id"], run["trigger_type"]) == (waiting["id"], "view")
    assert run["requested_by"] == "after analytics.public.mv_trade_in_value"
    for flow in (other, paused):
        assert flows.list_runs(flow_id=flow["id"], status=None, before_id=None, limit=10) == []
    # A second refresh while that run is still active queues nothing and says why.
    assert flows.queue_html_reports_after_views([VIEW]) == []
    assert "was skipped: This flow already has an active run." in flows.get_flow(waiting["id"])["last_error"]


def test_a_view_refresh_never_runs_a_report_without_its_owner_token(flow_db, queue, monkeypatch):
    _configure()
    saved = flows.create_flow(_view_flow(), _request())
    monkeypatch.delenv("DG_USER_GITHUB_TOKEN_1")
    assert flows.queue_html_reports_after_views([VIEW]) == []
    assert "has not saved a GitHub token" in flows.get_flow(saved["id"])["last_error"]


def test_a_flow_view_refresh_reports_each_view_once(flow_db, queue):
    _configure()
    waiting = flows.create_flow(_view_flow(), _request())
    source = flows.create_flow(_flow(name="Source", html_report=_report_block(report_key="source_html")), _request())
    run_id = flows.queue_flow_run(source["id"], actor="Analyst")["id"]
    progress = {"view_refresh": {"views": [{**VIEW, "status": "running"}]}}
    with database.get_db() as db:
        assert flows._record_view_refresh(db, run_id, progress, "2026-11-17T08:00:00") == []
        progress["view_refresh"]["views"][0]["status"] = "succeeded"
        assert flows._record_view_refresh(db, run_id, progress, "2026-11-17T08:00:05") == [VIEW]
        # The worker repeats its last report: the view is not announced twice.
        assert flows._record_view_refresh(db, run_id, progress, "2026-11-17T08:00:06") == []
    assert flows.list_runs(flow_id=waiting["id"], status=None, before_id=None, limit=10) == []


# --- Event parsing ---------------------------------------------------------------

@pytest.mark.parametrize(("line", "kind"), [
    ("plain console output", "none"),
    (" METRONOME_STAGE " + json.dumps({"version": 1}), "none"),  # must begin the line
    ("METRONOME_STAGE{}", "malformed"),
    ("METRONOME_STAGE {not json", "malformed"),
    ("METRONOME_STAGE [1, 2]", "malformed"),
    ("METRONOME_STAGE " + json.dumps({"version": "1", "report": KEY, "stage": "Build", "status": "started"}), "malformed"),
    ("METRONOME_STAGE " + json.dumps({"version": True, "report": KEY, "stage": "Build", "status": "started"}), "malformed"),
    (_event("Build", "started", version=2), "ignored"),
    (_event("Build", "paused"), "malformed"),
    (_event("", "started"), "malformed"),
    (_event("Build", "succeeded"), "malformed"),            # completion without duration_seconds
    (_event("Build", "failed", "12"), "malformed"),
    (_event("Build", "succeeded", -1), "malformed"),
    (_event("Build", "succeeded", True), "malformed"),
    ('METRONOME_STAGE {"version":1,"report":"r","stage":"Build","status":"failed","duration_seconds":NaN}', "malformed"),
    (_event("Build", "succeeded", 8 * 24 * 3600), "malformed"),
    (_event("Build", "started"), "event"),
    (_event("Build", "RUNNING"), "event"),
    (_event("Build", "failed", 0), "event"),
])
def test_parse_event_reads_only_well_formed_version_1_events(line, kind):
    assert html_reports.parse_event(line)[0] == kind


def test_only_the_used_fields_are_read_and_names_never_carry_credentials():
    kind, event = html_reports.parse_event("METRONOME_STAGE " + json.dumps({
        "version": 1, "report": KEY, "status": "succeeded", "duration_seconds": 4.25,
        "stage": "Push https://deploy:ghp_abcdefghijklmnopqrstuvwx@github.example.com/team/repo\twith token=abc123",
        "password": "hunter2", "message": "<script>alert(1)</script>", "started_at": "1999-01-01T00:00:00Z",
    }))
    assert kind == "event"
    assert event == {"report": KEY, "stage": event["stage"], "status": "succeeded", "duration_seconds": 4.25}
    assert "ghp_" not in event["stage"] and "deploy" not in event["stage"] and "abc123" not in event["stage"]
    assert event["stage"].startswith("Push https://[redacted]@github.example.com")
    assert html_reports.clean_text("Using ghp_" + "A" * 36) == "Using [redacted]"
    assert "abcdefghijkl" not in html_reports.clean_text("Authorization: Bearer abcdefghijkl")
    assert html_reports.clean_text("password=hunter2 then Build") == "password=[redacted] then Build"
    assert len(html_reports.clean_text("x" * 5000)) == html_reports.MAX_STAGE_NAME


# --- Live runs: timings, partial and malformed events --------------------------------

def test_live_lines_build_the_stage_timeline_once(flow_db, tmp_path, queue):
    _configure(tmp_path)
    saved = flows.create_flow(_flow(), _request())
    run_id = flows.queue_flow_run(saved["id"], actor="Analyst")["id"]
    _running(run_id)
    batch = [
        (0, "stdout", "Refreshing the report"),
        (1, "stdout", _event("Extract from meto_cloud", "started")),
        (2, "stderr", _event("Ignored on stderr", "started")),
        (3, "stdout", _event("Another report", "started", report="smp_stock_cover_html")),
        (43.5, "stdout", _event("Extract from meto_cloud", "succeeded", 42.4)),
        (44, "stdout", "METRONOME_STAGE {truncated"),
        (45, "stdout", _event("Validate data", "started")),
        (46, "stdout", _event("Validate data", "running")),  # a repeated start
    ]
    assert _post(run_id, batch)["accepted"] is True
    assert _post(run_id, batch)["accepted"] is True  # a retried post adds nothing
    run = flows.get_run(run_id)
    assert "stages_json" not in run
    block = run["html_report"]
    assert block["counts"] == {"events": 4, "malformed": 1, "ignored": 1, "duplicates": 1, "overflow": 0}
    assert [(stage["name"], stage["status"]) for stage in block["stages"]] == [
        ("Extract from meto_cloud", "succeeded"), ("Validate data", "running"),
    ]
    extract, validate = block["stages"]
    assert extract["started_at"] == "2026-11-17T08:00:01.000"
    assert extract["finished_at"] == "2026-11-17T08:00:43.500"
    assert extract["duration_seconds"] == 42.4  # the script's figure, bounds-checked
    assert validate["started_at"] == "2026-11-17T08:00:45.000" and validate["duration_seconds"] is None
    assert run["live"]["stage"] == "Validate data"
    assert run["status"] == "running" and block["total_seconds"] is None
    # Later lines continue the same record.
    _post(run_id, [(50, "stdout", _event("Validate data", "succeeded", 5))], first=len(batch) + 1)
    assert flows.get_run(run_id)["html_report"]["stages"][1]["status"] == "succeeded"
    # The console keeps every original line.
    assert flows.get_run_output(run_id, after_line=0, limit=50)["lines"][5]["text"] == "METRONOME_STAGE {truncated"


def test_worker_console_lines_reach_the_timeline(flow_db, tmp_path, queue):
    """The live observer's own line format, timestamps included, is what the server reads."""
    _configure(tmp_path)
    saved = flows.create_flow(_flow(), _request())
    run_id = flows.queue_flow_run(saved["id"], actor="Analyst")["id"]
    _running(run_id)
    posts = []
    observer = LiveObserver(lambda body: posts.append(body) or {"terminal": False},
                            lambda status, detail: None, {"GIT_TOKEN": "s3cret-value"})
    observer.line("stdout", _event("Build HTML", "started"), 7)
    observer.line("stdout", _event("Build HTML s3cret-value", "started"), 7)
    observer.line("stdout", _event("Build HTML", "succeeded", 2.5), 7)
    observer.flush(force=True)
    flows.update_run_live(WORKER, run_id, flows.WorkerLive(**posts[0]))
    stages = flows.get_run(run_id)["html_report"]["stages"]
    assert [(stage["name"], stage["status"]) for stage in stages] == [
        ("Build HTML", "succeeded"), ("Build HTML [redacted]", "running"),
    ]
    assert datetime.fromisoformat(stages[0]["started_at"]) <= datetime.fromisoformat(stages[0]["finished_at"])


def test_a_completion_without_its_start_is_placed_by_its_duration(monkeypatch):
    # Exercise both worker clocks everywhere. On Unix, also set the host to
    # Dubai so a conversion through local time cannot pass on a UTC runner.
    tzset = getattr(time, "tzset", None)
    try:
        with monkeypatch.context() as clock:
            if tzset:
                clock.setenv("TZ", "Asia/Dubai")
                tzset()
            for at in ("2026-11-17T08:01:00Z", "2026-11-17T12:01:00+04:00"):
                state = html_reports.apply_lines(
                    html_reports.empty_state(),
                    [{"line_no": 1, "stream": "stdout", "text": _event("Publish", "succeeded", 30), "at": at}],
                    KEY, received_at=datetime(2026, 11, 17, 9, 0),
                )
                stage = state["stages"][0]
                assert stage["started_at"] == "2026-11-17T08:00:30.000"
                assert stage["finished_at"] == "2026-11-17T08:01:00.000"
                assert stage["start_inferred"] is True
    finally:
        if tzset:
            tzset()
    # An unreadable capture time falls back to when the server received the line.
    state = html_reports.apply_lines(
        html_reports.empty_state(),
        [{"line_no": 1, "stream": "stdout", "text": _event("Build", "started"), "at": "yesterday"}],
        KEY, received_at=datetime(2026, 11, 17, 9, 0),
    )
    assert state["stages"][0]["started_at"] == "2026-11-17T09:00:00.000"
    # More than MAX_STAGES stages are counted, not stored.
    lines = [{"line_no": n, "stream": "stdout", "text": _event(f"Stage {n}", "started"), "at": "2026-11-17T08:00:00Z"}
             for n in range(1, html_reports.MAX_STAGES + 6)]
    state = html_reports.apply_lines(html_reports.empty_state(), lines, KEY, received_at=datetime(2026, 11, 17))
    assert len(state["stages"]) == html_reports.MAX_STAGES and state["overflow"] == 5


# --- Results: the exit code decides --------------------------------------------------

def _summary(status, lines, *, publishes=True, dropped=0):
    state = html_reports.apply_lines(html_reports.empty_state(), [
        {"line_no": n, "stream": "stdout", "text": text, "at": f"2026-11-17T08:00:{n:02d}Z"}
        for n, text in enumerate(lines, start=1)
    ], KEY, received_at=datetime(2026, 11, 17, 8))
    run = {"status": status, "started_at": "2026-11-17T08:00:00",
           "finished_at": None if status == "running" else "2026-11-17T08:01:30"}
    section = {"report_key": KEY, "publishes": publishes}
    return html_reports.summary(section, json.dumps(state), run, dropped=dropped)


def _texts(block):
    return " ".join(item["text"] for item in block["notices"])


def test_stage_events_never_turn_a_failed_or_stopped_run_into_a_success():
    every_stage_ok = [_event("Build", "started"), _event("Build", "succeeded", 1),
                      _event("Publish", "started"), _event("Publish", "succeeded", 1)]
    failed = _summary("failed", every_stage_ok)
    assert "exited with an error. The run is not a success." in _texts(failed)
    assert "GitHub Pages" not in _texts(failed)
    stopped = _summary("cancelled", [_event("Build", "started"), _event("Build", "succeeded", 1),
                                     _event("Publish", "started")])
    assert [stage["status"] for stage in stopped["stages"]] == ["succeeded", "incomplete"]
    assert stopped["stages"][1]["finished_at"] == "2026-11-17T08:01:30"
    assert stopped["incomplete_stages"] == ["Publish"]
    assert html_reports.history_line(stopped) == "1 of 2 stage(s) succeeded · stopped during Publish"
    assert stopped["total_seconds"] == 90


def test_a_success_with_a_doubtful_stage_record_says_so():
    failed_stage = _summary("succeeded", [_event("Validate", "started"), _event("Validate", "failed", 2)])
    assert "stage reported failure but the script exited with code 0" in _texts(failed_stage)
    unfinished = _summary("succeeded", [_event("Validate", "started")])
    assert "1 stage(s) never reported completion" in _texts(unfinished)
    silent = _summary("succeeded", ["no events at all"], dropped=3)
    assert "No stages were reported" in _texts(silent)
    assert "3 console line(s) were dropped" in _texts(silent)
    assert "GitHub Pages may still be deploying" in _texts(silent)
    # A run kept from the earlier controller design may have been a dry run.
    dry = _summary("succeeded", [], publishes=False)
    assert "Dry run: nothing was published." in _texts(dry)
    assert html_reports.history_line(dry) == "Dry run · no publishing · no stages reported"
    malformed = _summary("failed", ["METRONOME_STAGE {"])
    assert "1 METRONOME_STAGE line(s) could not be read" in _texts(malformed)
    assert html_reports.summary(None, None, {"status": "succeeded"}) is None


def test_history_shows_the_stage_summary_for_refreshes_only(flow_db, tmp_path, queue):
    _configure(tmp_path)
    saved = flows.create_flow(_flow(), _request())
    run_id = flows.queue_flow_run(saved["id"], actor="Analyst")["id"]
    _running(run_id)
    _post(run_id, [(1, "stdout", _event("Extract", "started")), (9, "stdout", _event("Extract", "succeeded", 8)),
                   (10, "stdout", _event("Validate", "started")), (12, "stdout", _event("Validate", "failed", 2))])
    _finish(run_id, "failed", error="refresh_and_deploy.py exited with code 1")
    script = tmp_path / "plain.py"
    script.write_text("print('ok')\n", encoding="utf-8")
    plain = flows.create_flow(flows.FlowWrite(name="Plain", source_type="python", python_scripts=[str(script)],
                                              python_run_mode="run"), _request())
    flows.queue_flow_run(plain["id"], actor="Analyst")
    history = {run["flow_id"]: run for run in flows.list_runs(flow_id=None, status=None, before_id=None, limit=10)}
    refresh = history[saved["id"]]
    assert "stages_json" not in refresh
    assert refresh["html_report"]["history"] == "1 of 2 stage(s) succeeded · failed at Validate"
    assert refresh["html_report"]["total_seconds"] == 120
    assert history[plain["id"]]["html_report"] is None
    assert flows.list_runs(flow_id=saved["id"], status="failed", before_id=None, limit=10)[0]["id"] == run_id


# --- Reports and lineage ----------------------------------------------------------------

def _report(name):
    return next(item for item in reports.list_reports(include_archived=True) if item.name == name)


def test_reports_lists_each_html_report_with_its_refresh_health(flow_db, tmp_path, queue):
    _people()
    _configure(tmp_path)
    saved = flows.create_flow(_flow(owner_person_id=1), _request())
    report = _report("Trade-in value")
    assert (report.kind, report.status, report.owner, report.frequency) == ("html", "unknown", "Ana Costa", "Daily 07:30 Dubai")
    assert report.site_url == "https://pages.example.com/team/smp-trade-in-value-html/"
    assert report.refresh_flow_name == "Trade-in value" and report.last_published is None

    # A dry run kept from the earlier controller design published nothing.
    dry = flows.queue_flow_run(saved["id"], actor="Analyst")["id"]
    with database.get_db() as db:
        db.execute("UPDATE flow_runs SET job_json=json_set(job_json, '$.html_report.publishes', json('false')) WHERE id=?", (dry,))
    _running(dry)
    _finish(dry, "succeeded", finished="2026-11-17T08:01:00")
    report = _report("Trade-in value")
    assert report.status == "healthy" and report.last_refresh_status == "succeeded"
    assert report.last_published is None

    live = flows.queue_flow_run(saved["id"], actor="Analyst")["id"]
    _running(live)
    _finish(live, "succeeded", finished="2026-11-17T09:00:00")
    assert _report("Trade-in value").last_published == "2026-11-17T09:00:00"

    failed = flows.queue_flow_run(saved["id"], actor="Analyst")["id"]
    _running(failed)
    _finish(failed, "failed", finished="2026-11-17T10:00:00")
    report = _report("Trade-in value")
    assert report.status == "degraded" and report.last_refresh_at == "2026-11-17T10:00:00"
    assert report.last_published == "2026-11-17T09:00:00"
    assert reports.get_report(report.id).kind == "html"

    diagram = lineage.get_lineage_diagram(report.id)
    assert diagram["report"]["kind"] == "html"
    assert diagram["refresh_flow"]["name"] == "Trade-in value" and diagram["refresh_flow"]["report_key"] == KEY
    assert diagram["refresh_flow"]["last_published_at"] == "2026-11-17T09:00:00"

    moved = flows.update_flow(saved["id"], _flow(html_report=_report_block(report_key="smp_stock_cover_html")), _request())
    report = _report("Trade-in value")
    assert (report.status, report.last_refresh_at, report.last_published) == ("unknown", None, None)
    assert lineage.get_lineage_diagram(report.id)["refresh_flow"]["last_status"] is None
    flows.update_flow(moved["id"], _flow(owner_person_id=1), _request())
    assert _report("Trade-in value").last_published == "2026-11-17T09:00:00"

    renamed = flows.update_flow(saved["id"], _flow(owner_person_id=1, name="Trade-in value v2",
                                                   schedule_type="weekly", schedule_days=["monday"]), _request())
    report = _report("Trade-in value v2")
    assert report.frequency == "Weekly Mon 07:30 Dubai" and report.refresh_flow_id == renamed["id"]


def test_report_names_never_merge_and_a_deleted_flow_leaves_an_archived_report(flow_db, tmp_path):
    _configure(tmp_path)
    # A report left from the retired Power BI catalog gives up its name: it is
    # renamed and archived, never merged into the Flow's HTML report.
    with database.get_db() as db:
        retired = db.execute("INSERT INTO reports(name, owner) VALUES ('Stock cover', 'Omar Haddad')").lastrowid
    stock = flows.create_flow(_flow(name="Stock cover", html_report=_report_block(
        report_key="smp_stock_cover_html", repository_url="https://github.example.com/team/smp_stock_cover_html",
    )), _request())
    with database.get_db() as db:
        rows = [tuple(row) for row in db.execute(
            "SELECT id, name, report_kind, archived, refresh_flow_id, owner FROM reports ORDER BY id")]
    html_id = _report("Stock cover").id
    assert rows == [(retired, f"Stock cover (retired {retired})", "powerbi", 1, None, "Omar Haddad"),
                    (html_id, "Stock cover", "html", 0, stock["id"], "Ana Costa")]
    assert html_id != retired
    assert [(item.name, item.kind) for item in reports.list_reports(include_archived=True)] == [("Stock cover", "html")]

    # Another Flow's HTML report keeps its name: the save is refused, not merged.
    with database.get_db() as db:
        db.execute("UPDATE reports SET name='Sell-out Overview' WHERE id=?", (html_id,))
    with pytest.raises(flows.HTTPException) as refused:
        flows.create_flow(_flow(name="Sell-out Overview"), _request())
    assert refused.value.status_code == 409 and "already has a report named" in refused.value.detail
    assert [(item.name, item.kind, item.refresh_flow_id) for item in reports.list_reports(include_archived=True)] == [
        ("Sell-out Overview", "html", stock["id"])]
    assert [flow["id"] for flow in flows.list_flows()] == [stock["id"]]

    saved = flows.create_flow(_flow(), _request())
    flows.delete_flow(saved["id"], flows.FlowDeleteWrite(confirmation="Trade-in value"), _request())
    report = _report("Trade-in value")
    assert report.archived is True and report.refresh_flow_id is None
    assert report.site_url  # links and history stay for governance
    # Deleting a Flow keeps its folder on disk; once someone removes it, a new
    # Flow of the same name takes the archived report back instead of a twin.
    shutil.rmtree(saved["flow_folder"])
    again = flows.create_flow(_flow(), _request())
    report = _report("Trade-in value")
    assert report.id is not None and report.archived is False and report.refresh_flow_id == again["id"]
    assert [(item.name, item.kind) for item in reports.list_reports(include_archived=True)] == [
        ("Sell-out Overview", "html"), ("Trade-in value", "html")]
