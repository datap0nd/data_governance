"""Regression tests for the replay and recording audit findings.

Every test here failed on the code it was written against and pins the
corrected behaviour. Fixtures are synthetic: no portal or
mailbox is reached, and every host name is a reserved example name.
"""

import base64
import json
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest

from app import flow_replay, flow_worker


# ── F-02: network replay is keyed by the Flow and its report filters ──


TASK_KEY = json.dumps({"export_view": None, "period_key": "2026-W30"}, sort_keys=True)
EXPORT_URL = "https://portal.example.internal/export/csv"


def _replay_job(selections=None, flow_id=11):
    job = {
        "site": {"id": 7, "name": "ASAP", "adapter": "asap_portal"},
        "report": {"id": 42, "name": "Weekly sell-out"},
        "downloads": {"file_format": "csv"},
    }
    if flow_id is not None:
        job["flow"] = {"id": flow_id, "name": "Weekly sell-out"}
    if selections is not None:
        job["selections"] = selections
    return job


def _store_recipe(profile: Path, job: dict) -> None:
    staged = profile / "staged.csv"
    profile.mkdir(parents=True, exist_ok=True)
    staged.write_text("week,region,qty\n" + "2026-W30,MENA,5\n" * 40, encoding="utf-8")
    recorder = SimpleNamespace(best_request=lambda: {
        "url": EXPORT_URL, "method": "POST",
        "headers": {"content-type": "application/x-www-form-urlencoded"},
        "post_b64": base64.b64encode(b"region=MENA").decode("ascii"),
    })
    assert flow_replay.store_capture(profile, job, TASK_KEY, recorder, staged)


def test_f02_same_selections_in_another_order_share_one_recipe_key():
    saved = _replay_job({"region": ["MENA", "EU"], "channel": "Retail", "brand": ["B", "A"]})
    reordered = _replay_job({"brand": ["A", "B"], "channel": "Retail", "region": ["EU", "MENA"]})

    assert flow_replay.recipe_key(saved, TASK_KEY) == flow_replay.recipe_key(reordered, TASK_KEY)


@pytest.mark.parametrize("other", [
    {"region": ["MENA"], "channel": "Retail"},
    {"region": ["MENA", "EU"], "channel": "Online"},
    {"region": ["MENA", "EU"]},
    {},
])
def test_f02_different_selections_never_share_a_recipe_key(other):
    saved = _replay_job({"region": ["MENA", "EU"], "channel": "Retail"})

    assert flow_replay.recipe_key(saved, TASK_KEY) != flow_replay.recipe_key(
        _replay_job(other), TASK_KEY,
    )


def test_f02_two_flows_on_one_report_never_share_a_recipe_key():
    selections = {"region": ["MENA"]}

    assert flow_replay.recipe_key(_replay_job(selections, flow_id=11), TASK_KEY) != (
        flow_replay.recipe_key(_replay_job(selections, flow_id=12), TASK_KEY)
    )
    # A job without a Flow section still produces a stable key of its own.
    orphan = flow_replay.recipe_key(_replay_job(selections, flow_id=None), TASK_KEY)
    assert orphan == flow_replay.recipe_key(_replay_job(selections, flow_id=None), TASK_KEY)
    assert orphan != flow_replay.recipe_key(_replay_job(selections, flow_id=11), TASK_KEY)


def test_f02_recipe_stored_for_one_selection_set_is_not_loaded_for_another(tmp_path):
    recorded = _replay_job({"region": ["MENA", "EU"]})
    _store_recipe(tmp_path, recorded)

    assert flow_replay.load_recipe(tmp_path, recorded, TASK_KEY)["url"] == EXPORT_URL
    assert flow_replay.load_recipe(
        tmp_path, _replay_job({"region": ["EU", "MENA"]}), TASK_KEY,
    )["url"] == EXPORT_URL
    assert flow_replay.load_recipe(tmp_path, _replay_job({"region": ["EU"]}), TASK_KEY) is None
    assert flow_replay.load_recipe(tmp_path, _replay_job({}), TASK_KEY) is None
    assert flow_replay.load_recipe(
        tmp_path, _replay_job({"region": ["MENA", "EU"]}, flow_id=12), TASK_KEY,
    ) is None


def test_f02_recipe_keyed_without_the_flow_filters_is_never_found_again(tmp_path):
    """A recipe saved by the old key simply stops matching: the browser re-records."""
    job = _replay_job({"region": ["MENA"]})
    old_key = json.dumps({
        "site": 7, "report": 42, "task": TASK_KEY, "asap_download_type": None,
        "export_report_title": None, "export_filter_details": None,
    }, sort_keys=True)
    tmp_path.joinpath(flow_replay.RECIPES_FILENAME).write_text(json.dumps({old_key: {
        "version": 2, "url": EXPORT_URL, "method": "GET", "headers": {}, "post_b64": None,
        "captured_at": datetime.now(timezone.utc).isoformat(), "expected_kind": "text",
    }}), encoding="utf-8")

    assert flow_replay.load_recipe(tmp_path, job, TASK_KEY) is None


def test_f02_worker_does_not_replay_another_filter_selection(tmp_path, monkeypatch):
    """The run with edited filters drives the browser instead of the stale request."""
    target = tmp_path / "target"
    target.mkdir()
    profile = tmp_path / "profile"

    def job(selections):
        return {
            "flow": {"id": 1, "name": "Weekly"},
            "site": {"id": 7, "name": "ASAP", "adapter": "asap_portal"},
            "report": {"id": 42, "name": "Weekly", "filters": [], "export_views": []},
            "selections": selections,
            "downloads": {
                "periods": [None], "target_folder": str(target), "file_format": "csv",
                "filename_template": "weekly_export.csv",
            },
        }

    recorded = job({"region": ["MENA"]})
    profile.mkdir()
    (profile / flow_replay.RECIPES_FILENAME).write_text(json.dumps({
        flow_replay.recipe_key(recorded, flow_worker._export_task_key(None, None)): {
            "version": flow_replay.RECIPE_VERSION, "url": EXPORT_URL, "method": "GET",
            "headers": {}, "post_b64": None,
            "captured_at": datetime.now(timezone.utc).isoformat(),
            "expected_kind": "text", "baseline_bytes": 10_000,
        },
    }), encoding="utf-8")

    replayed = []

    class Fetcher:
        def fetch(self, url, **kwargs):
            replayed.append(url)
            body = ("week,region,qty\n" + "2026-W30,MENA,5\n" * 100).encode()
            return SimpleNamespace(ok=True, body=lambda: body, dispose=lambda: None)

    class Context:
        request = Fetcher()
        pages = []

        def on(self, *_args):
            pass

        def remove_listener(self, *_args):
            pass

    monkeypatch.setattr(flow_worker, "_asap_open_report", lambda *_args: object())
    monkeypatch.setattr(
        flow_worker, "_asap_activate_export_view", lambda _page, frame, label: (frame, label),
    )
    monkeypatch.setattr(flow_worker, "_asap_apply_configuration", lambda *_args: None)
    monkeypatch.setattr(flow_worker, "_has_named_control", lambda *_args: False)

    def browser_download(_page, _frame, _job, staging_dir, **_kwargs):
        path = Path(staging_dir) / "source.csv"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("week,region,qty\n2026-W30,EU,1\n", encoding="utf-8")
        return path, []

    monkeypatch.setattr(flow_worker, "_asap_download", browser_download)

    artifacts, _timings = flow_worker.execute_job(
        SimpleNamespace(context=Context()), job({"region": ["EU"]}), lambda *_args: None,
        profile, tmp_path / "staging", run_id=9, register_folder=lambda _folder: {"ops": []},
    )

    assert replayed == []
    assert [item["export_transport"] for item in artifacts] == ["browser"]
    assert "EU" in Path(artifacts[0]["file_path"]).read_text(encoding="utf-8-sig")


# ── F-13: copying a recording keeps the source's own recording version ──


from app import database, flow_recording  # noqa: E402
from app.routers import flow_recordings as recording_routes  # noqa: E402
from test_flows import flow_db, _request  # noqa: E402,F401
from test_flow_recordings import definition as plain_definition, draft_job  # noqa: E402

_DOWNLOAD_STEP = {
    "id": "download", "action": "download", "page": "page", "locator": [],
    "steps": [{"id": "trigger", "action": "click", "page": "page", "locator": [
        {"method": "get_by_role", "args": ["button"], "kwargs": {"name": "Export"}}]}],
    "output": {"format": "xlsx"},
}
_HANDLE = [
    {"method": "locator", "args": ["#week-prompt"], "kwargs": {}},
    {"method": "get_by_role", "args": ["slider"], "kwargs": {"name": "Week end"}},
]


def _range_control_definition(kind="week"):
    """A recording with a ``set_range`` step: version 4 for weeks, 5 for months."""
    unit, fmt, offset = (
        ("month", "%Y%m", "offset_months") if kind == "month" else ("week", "%G-W%V", "offset_weeks")
    )
    end = {"mode": "calculated", "expression": "latest_selectable", offset: 0}
    start = (
        {"mode": "calculated", "expression": "oldest_selectable", offset: 0}
        if kind == "month" else {"mode": "portal_default"}
    )
    return {
        "version": 2, "timezone": "Asia/Dubai",
        "parameters": {
            "start": {"step_id": "range", "role": "start", "unit": unit, "format": fmt, **start},
            "end": {"step_id": "range", "role": "end", "unit": unit, "format": fmt, **end},
        },
        "steps": [
            {"id": "open", "action": "new_page", "page": "page"},
            {"id": "range", "action": "set_range", "page": "page",
             "locator": [{"method": "locator", "args": ["#week-prompt"], "kwargs": {}}],
             "range": {"kind": kind, "anchor_locator": _HANDLE, "container_ancestor_levels": 1,
                       "source_step": {"id": "range", "action": "click", "page": "page",
                                       "locator": _HANDLE, "args": [], "kwargs": {}}}},
            _DOWNLOAD_STEP,
        ],
    }


def _week_box_definition():
    """A recording with a ``select_range`` step, which needs version 3."""
    return {
        "version": 2, "timezone": "Asia/Dubai", "parameters": {},
        "steps": [
            {"id": "open", "action": "new_page", "page": "page"},
            {"id": "weeks", "action": "select_range", "page": "page",
             "locator": [{"method": "locator", "args": ["#weeks"], "kwargs": {}}],
             "range": {"unit": "week", "start": "2026-W32", "end": "latest_selectable",
                       "selection": "inclusive", "cell_selector": "button.week",
                       "selected_state": "aria-pressed", "navigation": {"kind": "scroll"}}},
            _DOWNLOAD_STEP,
        ],
    }


def _save_recording(flow_id, value):
    return recording_routes.save_revision(
        flow_id, recording_routes.RevisionWrite(definition=value),
    )["revision_id"]


def _stored_definition(revision_id):
    with database.get_db() as db:
        return json.loads(db.execute(
            "SELECT definition_json FROM flow_recording_revisions WHERE id=?", (revision_id,),
        ).fetchone()[0])


def _destination_flow(site_id, name="Second flow"):
    return recording_routes.create_draft(recording_routes.RecordingDraft(
        name=name, site_id=site_id, report_url="http://localhost/other"), _request())


@pytest.mark.parametrize(("build", "version", "action"), [
    (_week_box_definition, 3, "select_range"),
    (_range_control_definition, 4, "set_range"),
    (lambda: _range_control_definition("month"), 5, "set_range"),
])
def test_f13_copying_a_recording_with_a_range_step_keeps_its_version(flow_db, build, version, action):
    source, job = draft_job()
    revision = _save_recording(source["id"], build())
    assert _stored_definition(revision)["version"] == version
    destination = _destination_flow(job["site"]["id"])

    copied = recording_routes.copy_template(
        destination["id"], recording_routes.TemplateCopy(source_flow_id=source["id"]),
    )

    stored = _stored_definition(copied["revision_id"])
    assert stored["version"] == version and stored["timezone"] == "Asia/Dubai"
    assert stored["steps"] == _stored_definition(revision)["steps"]
    assert stored["parameters"] == _stored_definition(revision)["parameters"]
    assert any(step["action"] == action for step in flow_recording.walk_steps(stored["steps"]))
    # The copy is a usable draft: it still passes activation-strength validation.
    flow_recording.validate_definition(stored)


def test_f13_plain_copy_is_not_downgraded_and_still_forces_dubai_time(flow_db):
    source, job = draft_job()
    revision = _save_recording(source["id"], plain_definition())
    recorded = _stored_definition(revision)
    assert recorded["version"] == 4  # what a new recording is imported as
    with database.get_db() as db:
        db.execute(
            "UPDATE flow_recording_revisions SET definition_json=? WHERE id=?",
            (flow_recording.canonical({**recorded, "timezone": "Europe/Lisbon"}), revision),
        )
    destination = _destination_flow(job["site"]["id"])

    copied = recording_routes.copy_template(
        destination["id"], recording_routes.TemplateCopy(source_flow_id=source["id"]),
    )

    stored = _stored_definition(copied["revision_id"])
    assert stored["version"] == 4
    assert stored["timezone"] == "Asia/Dubai"


# ── F-16: recording sessions do not leave unsanitised files behind ──


import logging  # noqa: E402
import os  # noqa: E402

from app import flow_browser_state, flow_portable, flow_recording_runtime  # noqa: E402
from app import flow_recorder_worker as recorder  # noqa: E402
from test_flow_recordings import CODEGEN  # noqa: E402

_TYPED_SECRET = "typed-fixture-secret"


def _record_session(tmp_path, monkeypatch, *, outcome, scan_id=12):
    """Run ``recorder.record`` against a fake codegen CLI that ends as ``outcome``."""
    source = CODEGEN
    if outcome == "password_typed":
        source = source.replace(
            '    page.get_by_role("button", name="Generate").click()',
            f'    page.get_by_label("Password").fill("{_TYPED_SECRET}")\n'
            '    page.get_by_role("button", name="Generate").click()',
        )
    else:
        source = source.replace('"2026-01-01"', f'"{_TYPED_SECRET}"')
    assert _TYPED_SECRET in source

    class Context:
        def storage_state(self, **kwargs):
            return {"cookies": [{"name": "session", "value": "fixture-cookie"}], "origins": []}

        def close(self):
            pass

    class Process:
        def __init__(self, command, stdout=None, **kwargs):
            self.returncode = 1 if outcome == "crashed" else None
            self.pid = 12345
            stdout.write("recorder output\n")
            Path(command[command.index("--output") + 1]).write_text(source, encoding="utf-8")

        def poll(self):
            return self.returncode

    def close(process):
        if process.poll() is None:
            process.returncode = -1

    monkeypatch.setattr(recorder, "authenticate", lambda *args, **kwargs: None)
    monkeypatch.setattr(recorder, "_close_recorder", close)
    monkeypatch.setattr(recorder.subprocess, "Popen", Process)
    monkeypatch.setattr(recorder.time, "sleep", lambda seconds: None)
    monkeypatch.setattr(flow_browser_state, "protect_temporary_folder", lambda path: None)
    monkeypatch.setattr(flow_worker, "_api", lambda *args, **kwargs: {
        "status": "running",
        "finish_requested": outcome in {"finished", "password_typed"},
        "cancel_requested": outcome == "cancelled",
    })
    scan = {"id": scan_id, "job": {
        "site": {"adapter": "asap_portal"}, "browser_channel": "chrome",
        "report_url": "http://localhost/report",
    }}
    return recorder.record(None, "worker", scan, None, Context(), tmp_path, lambda *args, **kwargs: None)


def _plain_text_files_holding(root, needle):
    return sorted(
        str(path.relative_to(root)) for path in root.rglob("*")
        if path.is_file() and not path.is_symlink()
        and needle in path.read_text(encoding="utf-8", errors="ignore")
    )


@pytest.mark.parametrize(("outcome", "error", "message"), [
    ("cancelled", recorder.RecordingCancelled, "Recording cancelled"),
    ("password_typed", ValueError, "Authentication inputs cannot be included"),
])
def test_f16_cancelled_or_rejected_session_leaves_no_raw_script_log_or_state(
        tmp_path, monkeypatch, outcome, error, message):
    with pytest.raises(error, match=message):
        _record_session(tmp_path, monkeypatch, outcome=outcome)

    session = tmp_path / "recordings" / "12"
    assert not (session / "codegen.py").exists()
    assert not (session / "recorder.log").exists()
    assert not list(tmp_path.rglob("state.json")) and not list(tmp_path.rglob("codegen-auth-*"))
    # The value typed during the session is in no file left under the profile.
    assert _plain_text_files_holding(tmp_path, _TYPED_SECRET) == []
    assert not list(session.iterdir())


def test_f16_crashed_recorder_drops_its_raw_script_but_keeps_the_log_it_points_to(tmp_path, monkeypatch):
    with pytest.raises(RuntimeError, match="Check the local recorder log"):
        _record_session(tmp_path, monkeypatch, outcome="crashed")

    session = tmp_path / "recordings" / "12"
    assert not (session / "codegen.py").exists()
    assert (session / "recorder.log").read_text(encoding="utf-8") == "recorder output\n"
    assert _plain_text_files_holding(tmp_path, _TYPED_SECRET) == []


def test_f16_session_start_removes_plain_text_state_left_by_a_killed_worker(tmp_path, monkeypatch):
    killed = tmp_path / "recordings" / "7" / "codegen-auth-killed"
    killed.mkdir(parents=True)
    (killed / "state.json").write_text('{"cookies":[{"value":"leftover-cookie"}]}', encoding="utf-8")
    kept = tmp_path / "recordings" / "7" / "codegen.py"
    kept.write_text("# an earlier accepted recording\n", encoding="utf-8")
    # Anything reached through a link is outside these directories: never followed.
    outside = tmp_path / "outside" / "codegen-auth-elsewhere"
    outside.mkdir(parents=True)
    (outside / "state.json").write_text("not ours", encoding="utf-8")
    linked = True
    try:
        os.symlink(outside, tmp_path / "recordings" / "7" / "codegen-auth-link", target_is_directory=True)
        os.symlink(tmp_path / "outside", tmp_path / "recordings" / "8", target_is_directory=True)
    except OSError:
        linked = False

    result = _record_session(tmp_path, monkeypatch, outcome="finished")

    assert result["definition"]["steps"]
    assert not killed.exists()
    assert _plain_text_files_holding(tmp_path, "leftover-cookie") == []
    assert kept.is_file()
    assert (outside / "state.json").read_text(encoding="utf-8") == "not ours"
    if linked:
        assert (tmp_path / "recordings" / "7" / "codegen-auth-link").is_symlink()
    # An accepted session keeps its own script and log, as before.
    assert (tmp_path / "recordings" / "12" / "codegen.py").is_file()
    assert not list(tmp_path.rglob("recordings/12/codegen-auth-*"))


def _validate_recording_test(tmp_path, monkeypatch, scan_id, *, fail=False):
    job = {
        "recording": {"engine_hash": "recording-engine", "revision": 7},
        "execution": {},
        "paths": {"flow_folder": str(tmp_path / "flow")},
        "downloads": {},
        "sql_handoff": {"enabled": False},
    }
    monkeypatch.setattr(flow_portable, "execution_hash", lambda: "recording-engine")
    monkeypatch.setattr(flow_worker, "_code_version", lambda: "tested-worker")
    monkeypatch.setattr(recorder, "authenticate", lambda *args: None)
    page = SimpleNamespace(context=SimpleNamespace(
        browser=SimpleNamespace(version="browser-1"),
        tracing=SimpleNamespace(
            start=lambda **kwargs: None,
            stop=lambda path: Path(path).write_bytes(b"trace"),
        ),
    ))

    def execute(_page, validation_job, _progress, _profile, *args, state, **kwargs):
        if fail:
            raise RuntimeError("the recorded step failed")
        state["artifacts"] = [{
            "status": "saved", "export_view": "download", "filename": "validated.csv",
            "checksum": "a" * 64, "row_count": 1,
        }]

    monkeypatch.setattr(flow_recording_runtime, "execute_recorded_flow", execute)
    return recorder.validate(
        {"id": scan_id, "job": {"validation_job": job, "configuration_hash": "tested-config"}},
        page, tmp_path / "profile", lambda *args: None,
    )


def _seed_validation_folders(tmp_path, names):
    root = tmp_path / "flow" / ".recording-validation"
    for name in names:
        (root / name / "run").mkdir(parents=True)
        (root / name / "trace.zip").write_bytes(b"old trace")
        (root / name / "run" / "export.csv").write_text("a,b\n1,2\n", encoding="utf-8")
    return root


@pytest.mark.parametrize("fail", [False, True])
def test_f16_only_the_newest_three_validation_folders_are_kept(tmp_path, monkeypatch, fail):
    root = _seed_validation_folders(tmp_path, ["3", "9", "10", "11", "operator-notes"])
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "keep.txt").write_text("not a validation folder", encoding="utf-8")
    linked = True
    try:
        os.symlink(outside, root / "2", target_is_directory=True)
    except OSError:
        linked = False

    if fail:
        with pytest.raises(RuntimeError, match="the recorded step failed"):
            _validate_recording_test(tmp_path, monkeypatch, 12, fail=True)
    else:
        result = _validate_recording_test(tmp_path, monkeypatch, 12)
        assert result["trace_path"] == str(root / "12" / "trace.zip")

    assert (root / "12" / "trace.zip").read_bytes() == b"trace"
    remaining = sorted(entry.name for entry in root.iterdir() if not entry.is_symlink())
    # 12 is this test, 11 and 10 the two before it; 9 and 3 are removed whole.
    assert remaining == ["10", "11", "12", "operator-notes"]
    assert (root / "11" / "run" / "export.csv").is_file()
    assert (outside / "keep.txt").read_text(encoding="utf-8") == "not a validation folder"
    if linked:
        assert (root / "2").is_symlink()


def test_f16_a_failed_delete_is_a_logged_warning_not_a_failed_session(tmp_path, monkeypatch, caplog):
    root = _seed_validation_folders(tmp_path, ["8", "9", "10", "11"])

    def locked(path, *args, **kwargs):
        raise PermissionError(13, "The trace is open in another program", str(path))

    monkeypatch.setattr(recorder.shutil, "rmtree", locked)
    with caplog.at_level(logging.WARNING, logger=recorder.logger.name):
        result = _validate_recording_test(tmp_path, monkeypatch, 12)

    assert result["outputs"][0]["filename"] == "validated.csv"
    assert sorted(entry.name for entry in root.iterdir()) == ["10", "11", "12", "8", "9"]
    warnings = [record.getMessage() for record in caplog.records if record.levelno == logging.WARNING]
    assert len(warnings) == 2 and all("PermissionError" in text for text in warnings)
    assert all(".recording-validation/" in text for text in warnings)


# ── F-18: a recycled row slot or a folder is never clicked as the bookmark ──


from app import flow_recording_gscm_bookmark as bookmarks  # noqa: E402
from test_recording_gscm_bookmark import (  # noqa: E402
    FakeGrid, FakePage, entry as bookmark_entry, long_list, step as bookmark_step, wire,
)


class _RepaintingGrid(FakeGrid):
    """Scrolls by ``shift`` rows between the first read of its rows and the next."""

    def __init__(self, rows, *, shift, **kwargs):
        super().__init__(rows, **kwargs)
        self.shift = shift

    def rendered(self):
        self.reads += 1
        if self.reads == 2:
            self.start += self.shift
        return super().rendered()


@pytest.mark.parametrize(("shift", "description"), [
    (1, "the bookmark now sits in another slot; its old slot shows the next row"),
    (5, "the bookmark has scrolled out of the rendered rows"),
])
def test_f18_row_that_moved_before_the_click_is_not_clicked(monkeypatch, shift, description):
    grid = _RepaintingGrid(long_list(target_at=3), shift=shift)
    wire(monkeypatch, grid, [bookmark_entry("Saved report", "bookmark-1")])

    with pytest.raises(bookmarks.BookmarkSelectionError, match="moved while its row was being selected") as info:
        bookmarks.select(FakePage(), bookmark_step(scope="Public"))

    assert info.value.diagnostic["bookmark"]["reason"] == "rendered_changed"
    assert grid.clicked == [], description


def test_f18_settled_row_is_read_again_and_then_clicked(monkeypatch):
    grid = FakeGrid(long_list(target_at=3))
    wire(monkeypatch, grid, [bookmark_entry("Saved report", "bookmark-1")])
    waits = []

    class Page(FakePage):
        def wait_for_timeout(self, ms):
            waits.append(ms)

    reads = []
    rendered = grid.rendered
    monkeypatch.setattr(bookmarks.flow_gscm, "favorite_tree_rows", lambda page: reads.append(1) or rendered())

    result = bookmarks.select(Page(), bookmark_step(scope="Public"))

    assert result["strategy"] == "favorite-visible-row" and result["reason"] is None
    assert len(reads) == 2 and waits == [bookmarks.RENDER_POLL_MS]
    assert [row["text"] for row in grid.clicked] == ["Saved report"]


def test_f18_folder_with_the_bookmark_name_is_never_clicked(monkeypatch):
    # The bookmark's own folder is collapsed: only a folder of the same name renders.
    rows = [("Saved report", None)] + [("Report " + str(index), ["Saved report"]) for index in range(20)]
    grid = FakeGrid(rows)
    wire(monkeypatch, grid, [bookmark_entry("Saved report", "bookmark-1")])

    with pytest.raises(bookmarks.BookmarkSelectionError, match="was not rendered") as info:
        bookmarks.select(FakePage(), bookmark_step())

    assert info.value.diagnostic["bookmark"]["reason"] == "end_confirmed"
    assert grid.clicked == []


def test_f18_bookmark_under_a_folder_of_the_same_name_is_clicked_not_the_folder(monkeypatch):
    rows = [("Saved report", None), ("Saved report", ["Saved report"])]
    rows += [("Report " + str(index), ["Saved report"]) for index in range(5)]
    grid = FakeGrid(rows)
    wire(monkeypatch, grid, [bookmark_entry("Saved report", "bookmark-1", folder=("Saved report",))])

    result = bookmarks.select(FakePage(), bookmark_step())

    assert result["rendered"] and result["reason"] is None
    assert [(row["text"], row["is_folder"], row["id"]) for row in grid.clicked] == [
        ("Saved report", False, "grd_bookmark.body.gridrow_1"),
    ]


# ── F-23(a): a saved bookmark named like portal chrome is still a bookmark ──


from app import flow_gscm  # noqa: E402

_CHROME_NAMES = ["Dashboard", "Latest", "Layout", "Setting", "Go", "Public"]


def test_f23a_dataset_bookmarks_named_like_portal_chrome_are_kept(monkeypatch):
    names = [*_CHROME_NAMES, "Regional sales"]
    monkeypatch.setattr(flow_gscm, "bookmark_dataset_rows", lambda page: [
        {"userreportid": f"RC_{index}", "userreportname": name, "scope": "AS",
         "publicscope": "Private", "menugroupname": "Sales", "menuname": "Actual sales",
         "menuid": "M1", "userid": "analyst", "originuserid": "analyst"}
        for index, name in enumerate(names)
    ] + [{"userreportid": "RC_BLANK", "userreportname": "  ", "scope": "AS"}])

    entries = flow_gscm.bookmark_dataset_entries(object())

    # Only the row with no name at all is dropped.
    assert [entry["name"] for entry in entries] == names
    assert [entry["bookmark_id"] for entry in entries] == [f"RC_{index}" for index in range(len(names))]
    assert all(entry["source"] == "gds_bookmark" for entry in entries)


def test_f23a_rendered_tree_still_ignores_portal_chrome_labels(monkeypatch):
    labels = [*_CHROME_NAMES, "Regional sales"]
    monkeypatch.setattr(flow_gscm, "favorite_tree_rows", lambda page: [
        (None, {"id": f"row_{index}", "text": label, "x": 20, "y": 30 * index, "w": 100, "is_folder": False})
        for index, label in enumerate(labels)
    ])

    assert [entry["name"] for entry in flow_gscm.read_favorite_tree(object())] == ["Regional sales"]


# ── F-22: the not-signed-in error names no portal host ──


def test_f22_not_signed_in_error_carries_no_portal_address():
    import re

    message = str(flow_gscm._not_signed_in_error())

    # Still actionable: the command, its flags and the adapter are all there.
    assert "GSCM is not signed in" in message and "separate portals" in message
    assert "--authenticate-url <the GSCM site's sign-in address> --authenticate-adapter gscm_portal" in message
    # No address of any kind: neither a URL scheme nor a dotted host name.
    assert "://" not in message
    hosts = [
        word for word in re.findall(r"[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+", message)
        if word not in {"flow_worker.py", "setup.ps1"}
    ]
    assert hosts == []


# ── F-23(b): a week box that never reaches its end is not verified as complete ──


def test_f23b_week_box_scan_fails_closed_when_it_never_reaches_the_last_screen(monkeypatch):
    """Every screen shows the same two selected weeks at a new scroll position."""
    position = {"top": 0}

    class Container:
        def wait_for(self, **kwargs):
            pass

        def evaluate(self, script, *args):
            return {"top": position["top"], "height": 1_000_000, "client": 96}

    def snapshots(container, selector, selected_state):
        visible = [
            {"index": index, "label": label, "signal": "aria-pressed", "selected": True,
             "enabled": True, "visible": True}
            for index, label in enumerate(["2026-W32", "2026-W33"])
        ]
        return None, visible, {2026}

    def scroll(container, *, reset=False):
        before = position["top"]
        position["top"] = 0 if reset else before + 76
        return {"before": before, "after": position["top"]}

    monkeypatch.setattr(flow_recording_runtime, "_range_cell_snapshots", snapshots)
    monkeypatch.setattr(flow_recording_runtime, "_range_scroll", scroll)
    step = {"id": "weeks", "action": "select_range", "range": {
        "unit": "week", "start": "2026-W32", "end": "latest_selectable", "selection": "inclusive",
        "cell_selector": "button.week", "selected_state": "aria-pressed",
        "navigation": {"kind": "scroll"},
    }}
    updates = []

    with pytest.raises(RuntimeError, match="did not reach its last weeks within 200 screens"):
        flow_recording_runtime._select_week_range(
            Container(), step, lambda message, detail: updates.append(detail),
        )

    assert updates[-1] == {"range_movement": 200}


# ── F-23(c): the navigation URL guard refuses credentials, not report codes ──


def _navigation_definition(url):
    return {"version": 2, "timezone": "Asia/Dubai", "parameters": {}, "steps": [
        {"id": "open", "action": "new_page", "page": "page"},
        {"id": "go", "action": "goto", "page": "page", "locator": [], "args": [url], "kwargs": {}},
    ]}


@pytest.mark.parametrize("parameter", [
    "token", "access_token", "id_token", "password", "secret", "client_secret", "ticket",
    "code", "auth_code", "authorization_code",
    # Spellings the narrower rule must keep refusing too.
    "CODE", "authCode", "authorizationCode", "passcode", "sessionToken", "refresh-token",
])
def test_f23c_navigation_url_with_a_credential_parameter_is_refused(parameter):
    for url in (
        f"https://portal.example.internal/report?{parameter}=fixture-value",
        f"https://portal.example.internal/report?menu=7&{parameter}=fixture-value&view=2",
    ):
        with pytest.raises(ValueError, match="without authentication parameters"):
            flow_recording.validate_definition(_navigation_definition(url), activation=False)


@pytest.mark.parametrize("parameter", [
    "reportCode", "menuCode", "zipcode", "ZipCode", "countrycode", "barcode", "itemCode",
    "decode", "encoded", "report", "menu",
])
def test_f23c_navigation_url_with_an_ordinary_code_parameter_is_accepted(parameter):
    for url in (
        f"https://portal.example.internal/report?{parameter}=A17",
        f"https://portal.example.internal/report?menu=7&{parameter}=A17&view=2",
    ):
        definition = flow_recording.validate_definition(_navigation_definition(url), activation=False)
        assert definition["steps"][1]["args"] == [url]


# ── F-23(d): a date slider can travel several years and still has a hard cap ──


from datetime import date, timedelta  # noqa: E402

from app import flow_range_slider  # noqa: E402


class _DateHandle:
    def __init__(self, day):
        self.day = day
        self.presses = 0

    def press(self, key):
        self.presses += 1
        self.day += timedelta(days=1 if key == "ArrowRight" else -1)

    def get_attribute(self, name):
        return self.day.strftime("%Y%m%d") if name == "aria-valuenow" else None

    def inner_text(self):
        return ""


def test_f23d_date_slider_travels_past_a_thousand_days_and_stops_at_the_cap():
    assert flow_range_slider.MAX_KEY_PRESSES == 5_000
    start = date(2020, 1, 1)
    handle = _DateHandle(start)

    target = start + timedelta(days=1_500)
    flow_range_slider.move_slider(handle, target.strftime("%Y%m%d"), "date")
    assert handle.day == target and handle.presses == 1_500

    edge = target - timedelta(days=5_000)
    flow_range_slider.move_slider(handle, edge.strftime("%Y%m%d"), "date")
    assert handle.day == edge and handle.presses == 6_500

    beyond = edge + timedelta(days=5_001)
    with pytest.raises(RuntimeError, match=r"Date slider target is more than 5,000 steps from its current value\."):
        flow_range_slider.move_slider(handle, beyond.strftime("%Y%m%d"), "date")
    # Refused before a single key press: the handle has not moved.
    assert handle.day == edge and handle.presses == 6_500
