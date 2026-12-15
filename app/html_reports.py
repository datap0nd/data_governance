"""HTML report refresh Flows: Metronome pulls the repository, then runs its script.

An HTML report is a static report kept in its own Git repository and published
as a site (GitHub Pages). The repository carries its own refresh script
(``refresh_and_deploy.py`` unless Settings names another), which extracts the
data, rebuilds the report and commits and pushes it.

A refresh is an ordinary Python **run-only** Flow whose single script is
Metronome's own runner (``app/html_report_runner.py``). The runner resets
Metronome's copy of the repository to GitHub's version, signed in with the Flow
owner's GitHub token, and then starts the repository's script, which does
everything else. The command is built here, on the server, when a run is
queued, so a browser never supplies a command line. A report without an owner,
or whose owner has saved no token, does not run; Metronome never uses another
person's token. Execution, Stop, time limit, live console and run history are
the existing run-only machinery.

The runner and the script report progress as stdout lines::

    METRONOME_STAGE {"version":1,"report":"<id>","stage":"<name>","status":"started"}
    METRONOME_STAGE {"version":1,"report":"<id>","stage":"<name>","status":"succeeded","duration_seconds":12.4}

Those lines are parsed on the server as the worker posts console output. Every
field is untrusted: only the version, report, stage name, status and duration
are read, names are cleaned of anything that looks like a credential, times are
the worker's own capture times, and nothing a line says can make a run
succeed. The process exit code alone decides the run's result.

``METRONOME_SOURCE`` lines, which name the relations the report reads, travel
the same way and are handled by ``app.html_report_sources``.
"""
from __future__ import annotations

import json
import math
import os
import re
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from app import flow_python

# --- Settings ----------------------------------------------------------------

SCRIPT_NAME = "html_reports.script_name"
# Where the copies of the repositories live; empty keeps each one in its Flow folder.
LOCAL_FOLDER = "html_reports.local_folder"
DELETE_COPY = "html_reports.delete_copy_after_run"
SETTING_KEYS = (SCRIPT_NAME, LOCAL_FOLDER, DELETE_COPY)
DEFAULT_SCRIPT_NAME = "refresh_and_deploy.py"
SETTINGS_PLACE = "Settings > Flows > HTML reports"
# One plain file name in the repository's top folder: no folders, spaces,
# quotes or braces, so it can never become a path or a second argument.
SCRIPT_NAME_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,95}\.py")

# Report identifiers: letters, digits, '_', '-' and '.', starting with a letter
# or digit. No spaces, quotes, slashes or braces, so an identifier can never
# become a second argument, a path or a token.
REPORT_KEY_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,99}")
MAX_URL_CHARS = 500

# Metronome's own script: pulls the repository, then starts the report's script.
RUNNER = Path(__file__).with_name("html_report_runner.py")
# Metronome's copy of the repository, inside the Flow's managed folder.
REPOSITORY_FOLDER = "repository"


def check_script_name(value: str) -> str:
    text = str(value or "").strip()
    if not SCRIPT_NAME_RE.fullmatch(text):
        raise ValueError(
            "Enter one .py file name without folders or spaces, such as refresh_and_deploy.py."
        )
    return text


LOCAL_FOLDER_EXAMPLE = "D:\\MetronomeHtml"
_NETWORK_FOLDER = (
    "Enter a folder on a local disk of the worker PC, such as " + LOCAL_FOLDER_EXAMPLE + ", not a network "
    "path (\\\\server\\share). Report scripts start npm and other tools through cmd.exe, which cannot "
    "work in a network path and silently runs them from C:\\Windows instead."
)


def _local_folder_path(value: str) -> str:
    """One absolute folder on a local disk; ``ValueError`` in plain language otherwise."""
    from app import flow_paths
    text = str(value or "").strip()
    if text.startswith(("\\\\", "//")):
        raise ValueError(_NETWORK_FOLDER)
    try:
        folder = flow_paths.clean_absolute(text)
    except flow_paths.PathOutsideRoot as exc:
        raise ValueError(
            f"Enter the full path of a folder on a local disk of the worker PC, such as {LOCAL_FOLDER_EXAMPLE}."
        ) from exc
    if os.name == "nt" and not re.match(r"^[A-Za-z]:\\", folder):
        raise ValueError(_NETWORK_FOLDER)
    if any(char in folder for char in '{}"'):
        raise ValueError("The folder's path cannot contain braces or quotes.")
    return folder


def check_local_folder(value: str) -> str:
    """The setting as saved: empty, or a local folder Metronome can create and write to."""
    if not str(value or "").strip():
        return ""
    folder = _local_folder_path(value)
    try:
        os.makedirs(folder, exist_ok=True)
        with tempfile.TemporaryFile(dir=folder):
            pass
    except OSError as exc:
        raise ValueError(f"Metronome cannot create or write to {folder}. Choose a folder its account can write to.") from exc
    return folder


def refresh_settings() -> dict:
    """The HTML report configuration as Settings holds it right now."""
    from app import settings_registry
    values = settings_registry.snapshot(SETTING_KEYS)
    return {"script_name": values[SCRIPT_NAME] or DEFAULT_SCRIPT_NAME,
            "local_folder": str(values[LOCAL_FOLDER] or "").strip(),
            "delete_copy": bool(values[DELETE_COPY])}


def public_settings() -> dict:
    """What the HTML Reports tab shows: the script every refresh runs."""
    return {"script_name": refresh_settings()["script_name"], "settings_place": SETTINGS_PLACE}


# --- Links ---------------------------------------------------------------------

def _has_credentials(url: str) -> bool:
    return bool(re.match(r"^[a-z][a-z0-9+.-]*://[^/?#]*@", url, re.IGNORECASE))


def clean_link(value: Any, label: str) -> str:
    """An optional http(s) link: never with a user name or token in it."""
    text = str(value or "").strip()
    if not text:
        return ""
    if len(text) > MAX_URL_CHARS or not flow_python._single_line(text) or any(char.isspace() for char in text):
        raise ValueError(f"{label} must be one web address of at most {MAX_URL_CHARS} characters.")
    if not re.match(r"^https?://[^/\s]+", text, re.IGNORECASE):
        raise ValueError(f"{label} must start with https:// (or http://).")
    if _has_credentials(text):
        raise ValueError(f"{label} must not contain a user name, password or token.")
    return text


def repository_name(link: str) -> str:
    """The last part of a repository link without ``.git``; '' when it is not a usable name."""
    name = re.sub(r"[?#].*$", "", str(link or "").strip()).rstrip("/").rsplit("/", 1)[-1]
    name = re.sub(r"\.git$", "", name, flags=re.IGNORECASE)
    return name if REPORT_KEY_RE.fullmatch(name) else ""


def clean_repository(value: Any) -> str:
    """The repository Metronome pulls: a required link with an owner and a name."""
    text = clean_link(value, "The report repository")
    example = "https://github.example.com/team/report-name"
    if not text:
        raise ValueError(f"Paste the report repository's link, such as {example}.")
    # A brace would be read as a token when the worker fills in the arguments.
    if any(char in text for char in '{}"') or not re.match(r"^https?://[^/]+/[^/]+/[^/]+", text, re.IGNORECASE):
        raise ValueError(f"Paste the report repository's link, such as {example}.")
    return text


# --- The Flow's own configuration --------------------------------------------

def normalize_config(value: Any) -> dict:
    """The shape of a Flow's ``html_report`` block."""
    if not isinstance(value, dict):
        raise ValueError("Paste the repository of the HTML report this Flow refreshes.")
    # ``mode`` (dry run or live) belonged to the earlier controller design.
    unknown = set(value) - {"report_key", "repository_url", "site_url", "after_view", "mode"}
    if unknown:
        raise ValueError("The HTML report settings contain fields Metronome does not accept.")
    repository_url = clean_repository(value.get("repository_url"))
    report_key = str(value.get("report_key") or "").strip() or repository_name(repository_url)
    if not REPORT_KEY_RE.fullmatch(report_key):
        raise ValueError(
            "The report's name comes from the end of the repository link and may hold only "
            "letters, digits, '_', '-' or '.'."
        )
    after_view = value.get("after_view")
    if after_view is not None:
        from app import flow_view_refresh
        after_view = flow_view_refresh.normalize_view(after_view)
        if after_view is None:
            raise ValueError("Choose the materialized view from the list.")
    return {
        "report_key": report_key,
        "repository_url": repository_url,
        "site_url": clean_link(value.get("site_url"), "The published site"),
        "after_view": after_view,
    }


def saved_config(raw: Any) -> dict | None:
    """A Flow's saved block, or None for every Flow that is not an HTML report refresh."""
    if raw in (None, ""):
        return None
    value = None
    try:
        value = json.loads(raw) if isinstance(raw, str) else raw
        return normalize_config(value)
    except (TypeError, ValueError):
        # A block that cannot be used (damaged, or saved for the earlier
        # controller without a repository) must not turn the Flow into an
        # ordinary script Flow: keep it recognisable so queuing fails closed.
        key = value.get("report_key") if isinstance(value, dict) else ""
        return {"report_key": key if isinstance(key, str) and REPORT_KEY_RE.fullmatch(key) else "",
                "repository_url": "", "site_url": "", "after_view": None, "damaged": True}


UNUSABLE = ("This HTML report has no usable repository link. Remove it and add it again "
            "in Flows > HTML Reports.")


def check_usable(config: dict) -> None:
    if config.get("damaged"):
        raise ValueError(UNUSABLE)


def command(config: dict, settings: dict, flow_folder: str | None) -> tuple[str, str]:
    """``(runner script, arguments line)`` for one run; ``ValueError`` when it may not run.

    Fails closed: a damaged report, a script name that is not one plain file
    name or a Flow without its managed folder stops the run. Every value is
    quoted as a single argument.
    """
    check_usable(config)
    script_name = check_script_name(settings.get("script_name"))
    if not flow_folder:
        raise ValueError("This HTML report has no folder on the worker. Remove it and add it again.")
    local = str(settings.get("local_folder") or "").strip()
    if local:
        # Checked again for every run: the report's name is one plain word, so
        # each report gets its own folder directly under the local folder.
        local = _local_folder_path(local)
        folder = os.path.join(local, config["report_key"])
        extra = ("--local-root", local, *(("--delete-after",) if settings.get("delete_copy") else ()))
    else:
        folder, extra = str(Path(flow_folder) / REPOSITORY_FOLDER), ()
    values = ("--repository", clean_repository(config["repository_url"]), "--folder", folder,
              "--script", script_name, "--report", config["report_key"], *extra)
    if any("{" in value or "}" in value for value in values):
        raise ValueError("The report's folder or repository link contains a brace, which Metronome cannot pass on.")
    line = " ".join(flow_python.quote_argument(value) for value in values)
    if len(line) > flow_python.MAX_ARGUMENT_CHARS:
        raise ValueError("The repository link or the report's folder is too long.")
    return str(RUNNER), line


def apply_to_flow(flow: dict, config: dict, settings: dict) -> dict:
    """The Flow as a Python run-only Flow whose one script is Metronome's runner."""
    script, arguments = command(config, settings, flow.get("flow_folder"))
    return {
        **flow,
        "python_scripts": [script],
        "python_script_arguments": [arguments],
        "python_script_values": [[]],
        "python_run_mode": "run",
        # The worker's configured Python (Settings > Folders > Default Python
        # for script Flows, DG_PYTHON_EXE), then the py launcher.
        "python_interpreter": None,
    }


def job_section(config: dict, settings: dict) -> dict:
    return {
        "report_key": config["report_key"],
        # The repository's script commits and pushes, so every run may publish.
        "publishes": True,
        "repository_url": config.get("repository_url") or "",
        "site_url": config.get("site_url") or "",
        "script_name": settings.get("script_name") or DEFAULT_SCRIPT_NAME,
    }


# --- METRONOME_STAGE events ----------------------------------------------------

EVENT_PREFIX = "METRONOME_STAGE"
EVENT_VERSION = 1
START_STATUSES = ("started", "running")
END_STATUSES = ("succeeded", "failed")
MAX_STAGES = 100
MAX_STAGE_NAME = 200
# Seven days: longer than any Flow time limit (24 hours); a larger figure is
# not a duration this run could have had.
MAX_DURATION_SECONDS = 7 * 24 * 3600

_SECRET_PATTERNS = (
    (re.compile(r"(?i)\b([a-z][a-z0-9+.-]*://)[^\s/@]+@"), r"\1[redacted]@"),
    (re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,})\b"), "[redacted]"),
    (re.compile(r"(?i)\b(bearer|basic|token)\s+[A-Za-z0-9._~+/=-]{8,}"), r"\1 [redacted]"),
    (re.compile(r"(?i)\b(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|authorization|credential)s?\s*[:=]\s*\S+"),
     r"\1=[redacted]"),
)


def clean_text(value: Any, limit: int = MAX_STAGE_NAME) -> str:
    """One display line: no control characters, nothing shaped like a credential."""
    text = "".join(" " if ord(char) < 32 or ord(char) == 127 or char in "\x85\u2028\u2029" else char
                   for char in str(value))
    for pattern, replacement in _SECRET_PATTERNS:
        text = pattern.sub(replacement, text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:limit].rstrip()


def parse_event(text: str) -> tuple[str, dict | None]:
    """Classify one console line.

    Returns ``("none", None)`` for an ordinary line, ``("malformed", None)``
    for a ``METRONOME_STAGE`` line that cannot be read, ``("ignored", None)``
    for a readable event of another version, and ``("event", event)`` with
    only the fields Metronome uses.
    """
    raw = str(text or "")
    if not raw.startswith(EVENT_PREFIX):
        return "none", None
    rest = raw[len(EVENT_PREFIX):]
    if not rest or not rest[0].isspace():
        return "malformed", None
    try:
        payload = json.loads(rest.strip())
    except (TypeError, ValueError, RecursionError):
        return "malformed", None
    if not isinstance(payload, dict):
        return "malformed", None
    version = payload.get("version")
    if isinstance(version, bool) or not isinstance(version, int):
        return "malformed", None
    if version != EVENT_VERSION:
        return "ignored", None
    report = payload.get("report")
    stage = payload.get("stage")
    status = payload.get("status")
    if not isinstance(report, str) or not isinstance(stage, str) or not isinstance(status, str):
        return "malformed", None
    name = clean_text(stage)
    status = status.strip().casefold()
    if not name or not report.strip():
        return "malformed", None
    if status not in START_STATUSES + END_STATUSES:
        return "malformed", None
    event = {"report": report.strip(), "stage": name, "status": status}
    if status in END_STATUSES:
        duration = payload.get("duration_seconds")
        if isinstance(duration, bool) or not isinstance(duration, (int, float)):
            return "malformed", None
        duration = float(duration)
        if not math.isfinite(duration) or duration < 0 or duration > MAX_DURATION_SECONDS:
            return "malformed", None
        event["duration_seconds"] = round(duration, 3)
    return "event", event


def _instant(value: Any, fallback: datetime) -> datetime:
    """A worker capture time as naive UTC; the fallback when it cannot be read."""
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return fallback
    if parsed.tzinfo is not None:
        parsed = parsed.astimezone(timezone.utc).replace(tzinfo=None)
    return parsed


def _stamp(value: datetime) -> str:
    return value.isoformat(timespec="milliseconds")


def _parse_stamp(value: Any) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed.astimezone(timezone.utc).replace(tzinfo=None) if parsed.tzinfo else parsed


def empty_state() -> dict:
    from app import html_report_sources
    return {"version": 1, "watermark": 0, "events": 0, "malformed": 0, "ignored": 0,
            "overflow": 0, "duplicates": 0, "stages": [],
            # METRONOME_SOURCE lines: the relations this run said the report reads.
            "sources": html_report_sources.empty_state()}


def load_state(raw: Any) -> dict:
    state = empty_state()
    try:
        value = json.loads(raw) if isinstance(raw, str) else raw
    except (TypeError, ValueError):
        value = None
    if isinstance(value, dict):
        for key in ("watermark", "events", "malformed", "ignored", "overflow", "duplicates"):
            if isinstance(value.get(key), int) and not isinstance(value.get(key), bool):
                state[key] = max(0, value[key])
        if isinstance(value.get("stages"), list):
            state["stages"] = [item for item in value["stages"] if isinstance(item, dict)][:MAX_STAGES]
        from app import html_report_sources
        state["sources"] = html_report_sources.load_state(value.get("sources"))
    return state


def apply_lines(state: dict, lines: list[dict], report_key: str, *, received_at: datetime) -> dict:
    """Fold newly posted console lines into the run's stage record.

    Only stdout lines numbered above the watermark are read, so a retried post
    never counts an event twice. Lines are read in their own order.
    ``METRONOME_SOURCE`` lines go to the run's source record
    (``app.html_report_sources``) under the same watermark.
    """
    from app import html_report_sources
    fresh = sorted(
        (line for line in lines if int(line.get("line_no") or 0) > state["watermark"]),
        key=lambda line: int(line.get("line_no") or 0),
    )
    for line in fresh:
        state["watermark"] = max(state["watermark"], int(line.get("line_no") or 0))
        if line.get("stream") != "stdout":
            continue
        if html_report_sources.apply_line(state["sources"], line.get("text") or "", report_key):
            continue
        kind, event = parse_event(line.get("text") or "")
        if kind == "none":
            continue
        if kind in ("malformed", "ignored"):
            state[kind] += 1
            continue
        if event["report"] != report_key:
            state["ignored"] += 1
            continue
        state["events"] += 1
        _apply_event(state, event, _instant(line.get("at"), received_at))
    return state


def _apply_event(state: dict, event: dict, at: datetime) -> None:
    stages = state["stages"]
    open_stage = next(
        (stage for stage in reversed(stages) if stage.get("name") == event["stage"] and stage.get("status") == "running"),
        None,
    )
    if event["status"] in START_STATUSES:
        if open_stage is not None:
            state["duplicates"] += 1
            return
        if len(stages) >= MAX_STAGES:
            state["overflow"] += 1
            return
        stages.append({"name": event["stage"], "status": "running", "started_at": _stamp(at),
                       "finished_at": None, "duration_seconds": None, "start_inferred": False})
        return
    duration = event["duration_seconds"]
    if open_stage is None:
        if len(stages) >= MAX_STAGES:
            state["overflow"] += 1
            return
        # A completion without its start: place the start where its duration
        # says it began, and say so on the page.
        open_stage = {"name": event["stage"], "status": "running",
                      "started_at": _stamp(at - timedelta(seconds=duration)),
                      "finished_at": None, "duration_seconds": None, "start_inferred": True}
        stages.append(open_stage)
    open_stage.update(status=event["status"], finished_at=_stamp(at), duration_seconds=duration)


def current_stage(state: dict) -> str | None:
    running = [stage for stage in state.get("stages", []) if stage.get("status") == "running"]
    return running[-1]["name"] if running else None


TERMINAL = ("succeeded", "failed", "cancelled")


def summary(job_section_value: dict | None, raw_state: Any, run: dict, *, dropped: int = 0) -> dict | None:
    """The run's HTML report block for the run log and run history.

    The run's own status, which follows the process exit code, is the result.
    Stage events only describe progress; they never turn a failed, stopped or
    unfinished run into a success, and a run that succeeded while its stage
    record looks wrong says so instead of hiding it.
    """
    if not isinstance(job_section_value, dict) or not job_section_value.get("report_key"):
        return None
    from app import html_report_sources
    state = load_state(raw_state)
    status = str(run.get("status") or "")
    terminal = status in TERMINAL
    stages = []
    for stage in state["stages"]:
        item = {key: stage.get(key) for key in ("name", "status", "started_at", "finished_at",
                                                 "duration_seconds", "start_inferred")}
        item["name"] = clean_text(item.get("name") or "")
        if item["status"] not in ("running",) + END_STATUSES:
            item["status"] = "running"
        if item["status"] == "running" and terminal:
            item["status"] = "incomplete"
            item["finished_at"] = run.get("finished_at")
        stages.append(item)
    started = _parse_stamp(run.get("started_at"))
    finished = _parse_stamp(run.get("finished_at"))
    total = (finished - started).total_seconds() if started and finished and finished >= started else None
    failed = [item["name"] for item in stages if item["status"] == "failed"]
    incomplete = [item["name"] for item in stages if item["status"] == "incomplete"]
    notices = []

    def notice(level: str, text: str) -> None:
        notices.append({"level": level, "text": text})

    if state["malformed"]:
        notice("attention", f"{state['malformed']} METRONOME_STAGE line(s) could not be read and were ignored. "
                            "The original lines are in the console below.")
    if state["ignored"]:
        notice("attention", f"{state['ignored']} stage event(s) named another report or event version and were ignored.")
    if state["duplicates"]:
        notice("attention", f"{state['duplicates']} repeated start event(s) were ignored.")
    if state["overflow"]:
        notice("attention", f"Only the first {MAX_STAGES} stages are shown; {state['overflow']} more event(s) were not recorded.")
    if dropped:
        notice("attention", f"{dropped} console line(s) were dropped while the run was busy, so stage events may be missing.")
    if terminal and not stages:
        notice("attention", "No stages were reported for this run.")
    if status == "succeeded":
        if failed:
            notice("attention", "A stage reported failure but the script exited with code 0. "
                                "The run result follows the exit code; check the stages and the console.")
        if incomplete:
            notice("attention", f"{len(incomplete)} stage(s) never reported completion.")
    elif status in ("failed", "cancelled") and stages and not failed and not incomplete:
        notice("failure", "Every reported stage succeeded, but the script "
                          + ("was stopped" if status == "cancelled" else "exited with an error")
                          + ". The run is not a success.")
    publishes = bool(job_section_value.get("publishes"))
    if status == "succeeded":
        notice("info", "The script finished. If it pushed a change, GitHub Pages may still be deploying; "
                       "open the site to confirm the new version."
               if publishes else "Dry run: nothing was published.")
    return {
        "report_key": job_section_value.get("report_key"),
        "publishes": publishes,
        "repository_url": job_section_value.get("repository_url") or "",
        "site_url": job_section_value.get("site_url") or "",
        "script_name": job_section_value.get("script_name") or "",
        "stages": stages,
        "counts": {key: state[key] for key in ("events", "malformed", "ignored", "duplicates", "overflow")},
        "total_seconds": total,
        "failed_stages": failed,
        "incomplete_stages": incomplete,
        "notices": notices,
        "sources": html_report_sources.summary(state["sources"]),
    }


def history_line(block: dict | None) -> str:
    """A short line for the run history table."""
    if not block:
        return ""
    stages = block.get("stages") or []
    done = sum(1 for stage in stages if stage.get("status") == "succeeded")
    # Runs of the earlier controller design could be dry runs.
    parts = [] if block.get("publishes") else ["Dry run · no publishing"]
    if stages:
        parts.append(f"{done} of {len(stages)} stage(s) succeeded")
    else:
        parts.append("no stages reported")
    if block.get("failed_stages"):
        parts.append("failed at " + block["failed_stages"][-1])
    elif block.get("incomplete_stages"):
        parts.append("stopped during " + block["incomplete_stages"][-1])
    return " · ".join(parts)


# --- Reports and lineage ---------------------------------------------------------
#
# Every HTML report refresh Flow has one row in Reports (``reports.report_kind``
# 'html', ``reports.refresh_flow_id`` the Flow). The row carries the report's
# repository and site links, its owner and schedule; its health comes from the
# Flow's runs and any sources linked to it.

KIND_HTML = "html"


class ReportNameTaken(ValueError):
    """Another report in Reports already has this Flow's name."""


def schedule_text(flow: dict) -> str:
    """The Flow's main schedule in words, as the Reports page shows it (Dubai time)."""
    kind = str(flow.get("schedule_type") or "manual")
    after_view = (saved_config(flow.get("html_report_json")) or {}).get("after_view")
    if kind == "manual" and after_view:
        return f"After {after_view['schema']}.{after_view['name']} refreshes"
    time = flow.get("schedule_time") or ""
    if kind == "daily":
        return f"Daily {time} Dubai".strip()
    if kind == "weekly":
        days = flow.get("schedule_days")
        if isinstance(days, str):
            try:
                days = json.loads(days)
            except ValueError:
                days = []
        names = ", ".join(str(day)[:3].title() for day in (days or []))
        return f"Weekly {names} {time} Dubai".replace("  ", " ").strip()
    if kind == "monthly":
        return f"Monthly on day {flow.get('schedule_day') or 1} {time} Dubai".strip()
    return "Manual"


def sync_report(db, flow_id: int, *, now: str) -> int | None:
    """Create or update the Reports row of one HTML report refresh Flow.

    Returns the report id, or None when the Flow is not an HTML report
    refresh. Raises ``ReportNameTaken`` when another Flow's HTML report already
    uses the Flow's name, so the caller can refuse the save instead of merging
    two reports. A retired (non-HTML) report of that name is renamed out of the
    way.
    """
    flow = db.execute(
        """SELECT f.id, f.name, f.html_report_json, f.schedule_type, f.schedule_time,
                  f.schedule_days, f.schedule_day, p.name AS owner_name
           FROM flows f LEFT JOIN people p ON p.id = f.owner_person_id WHERE f.id=?""",
        (flow_id,),
    ).fetchone()
    if not flow:
        return None
    config = saved_config(flow["html_report_json"])
    if config is None:
        return None
    linked = db.execute("SELECT id FROM reports WHERE refresh_flow_id=?", (flow_id,)).fetchone()
    holder = db.execute(
        "SELECT id, report_kind, refresh_flow_id FROM reports WHERE name=?", (flow["name"],),
    ).fetchone()
    if holder and holder["report_kind"] != KIND_HTML:
        # A retired report keeps its row but gives up its name.
        db.execute(
            "UPDATE reports SET name=?, archived=1, updated_at=? WHERE id=?",
            (f"{flow['name']} (retired {holder['id']})", now, holder["id"]),
        )
        holder = None
    if holder and (not linked or holder["id"] != linked["id"]):
        orphan = holder["report_kind"] == KIND_HTML and holder["refresh_flow_id"] is None
        if not orphan:
            raise ReportNameTaken(
                f"Reports already has a report named {flow['name']}. Give this Flow another name, "
                "so its HTML report has its own entry."
            )
        if linked:
            # The Flow moves onto the earlier entry of the same name; its own
            # entry is archived, never deleted, so its history stays readable.
            db.execute("UPDATE reports SET refresh_flow_id=NULL, archived=1, updated_at=? WHERE id=?",
                       (now, linked["id"]))
        linked = holder
    values = (
        flow["name"], KIND_HTML, flow_id, config.get("repository_url") or None,
        config.get("site_url") or None, schedule_text(dict(flow)), flow["owner_name"], now,
    )
    if linked:
        db.execute(
            """UPDATE reports SET name=?, report_kind=?, refresh_flow_id=?, repository_url=?, site_url=?,
                      frequency=?, owner=COALESCE(NULLIF(owner, ''), ?), archived=0, updated_at=?
               WHERE id=?""",
            (*values, linked["id"]),
        )
        return int(linked["id"])
    cursor = db.execute(
        """INSERT INTO reports (name, report_kind, refresh_flow_id, repository_url, site_url,
                                frequency, owner, discovered_by, archived, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'flow', 0, ?, ?)""",
        (*values, now),
    )
    return int(cursor.lastrowid)


def detach_report(db, flow_id: int, *, now: str) -> None:
    """A deleted Flow leaves its report archived in Reports, with its links and documentation."""
    db.execute(
        "UPDATE reports SET refresh_flow_id=NULL, archived=1, updated_at=? WHERE refresh_flow_id=?",
        (now, flow_id),
    )


def report_refreshes(db) -> dict[int, dict]:
    """Per HTML report: its Flow, the latest finished refresh and the latest published one."""
    rows = db.execute(
        """SELECT r.id AS report_id, f.id AS flow_id, f.name AS flow_name, f.enabled,
                  last.status AS last_status, last.finished_at AS last_finished_at,
                  last.error AS last_error,
                  (SELECT fr.finished_at FROM flow_runs fr
                    WHERE fr.flow_id=f.id AND fr.status='succeeded'
                      AND json_extract(fr.job_json, '$.html_report.publishes')=1
                      AND json_extract(fr.job_json, '$.html_report.report_key')
                          = json_extract(f.html_report_json, '$.report_key')
                    ORDER BY fr.id DESC LIMIT 1) AS last_published_at
           FROM reports r
           JOIN flows f ON f.id = r.refresh_flow_id
           -- Runs of a report ID the Flow refreshed before are not this report's history.
           LEFT JOIN flow_runs last ON last.id = (
               SELECT id FROM flow_runs
                WHERE flow_id=f.id AND status IN ('succeeded','failed','cancelled')
                  AND json_extract(job_json, '$.html_report.report_key')
                      = json_extract(f.html_report_json, '$.report_key')
                ORDER BY id DESC LIMIT 1)
           WHERE r.report_kind=?""",
        (KIND_HTML,),
    ).fetchall()
    return {int(row["report_id"]): dict(row) for row in rows}


def refresh_health(refresh: dict | None) -> str:
    """'healthy', 'degraded' or 'unknown' from the latest finished refresh."""
    if not refresh or not refresh.get("last_status"):
        return "unknown"
    return "healthy" if refresh["last_status"] == "succeeded" else "degraded"
