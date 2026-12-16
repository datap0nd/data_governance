"""Common-sense checks on each Flow run that succeeded, kept as a review queue.

A run can finish and load while something in it is plainly off: one download
of 100 KB among forty-nine of 200 MB, half the usual rows, two periods with
the same content. Nothing here stops a run. When one succeeds, the facts
Metronome already keeps about it (each file's size, row count and checksum,
the rows written to SQL, and the same facts for earlier runs) are compared,
and anything odd becomes an issue on the **Data validation** page, where a
person accepts it or marks it wrong.

Each check only speaks when the oddity stands clearly apart, and stays quiet
when a Flow's own history shows the same thing is normal for it. One issue is
kept per Flow, check and subject: a later run that shows it again updates the
issue instead of adding another, and an accepted one is not raised again
unless it gets clearly worse.

A script that only runs (**Just run the scripts**) records no files, so the
files it wrote into its own folders during the run are read from disk
instead: name and size only, never content.
"""
from __future__ import annotations

import json
import logging
import os
import re
import statistics
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path, PurePosixPath, PureWindowsPath
from typing import Any

from app.database import get_db

logger = logging.getLogger(__name__)

# What a person made of an issue. The page's words: to review (open), a valid issue still to fix
# (wrong), fixed, and an invalid issue: a detection that was not a problem (accepted).
OPEN, ACCEPTED, WRONG, FIXED = "open", "accepted", "wrong", "fixed"
STATUSES = (OPEN, ACCEPTED, WRONG, FIXED)
# flow_validation_runs holds one row per checked run. Run 0 is no run: its row
# says the first pass over the newest run of every Flow has been made. (Not an
# app_settings key: a write there makes Metronome rewrite every Flow's files.)
FIRST_PASS = 0

# Defaults of the settings under System > Settings > Dashboard > Data issues.
ENABLED = True
SMALL_PERCENT = 5
MIN_FILES = 4
VOLUME_PERCENT = 50
HISTORY_RUNS = 10

SMALL_FILE, FEW_ROWS, DUPLICATE = "small_file", "few_rows", "duplicate_content"
MISSING_FILES, VOLUME_DROP, VOLUME_SPIKE, UNCHANGED = "missing_files", "volume_drop", "volume_spike", "unchanged"
# Checks that compare a run with earlier runs. A run that still has one of
# these open or marked wrong is not used as "normal" for the runs after it.
HISTORY_CHECKS = (MISSING_FILES, VOLUME_DROP, VOLUME_SPIKE, UNCHANGED)
TITLES = {
    SMALL_FILE: "Suspiciously small download",
    FEW_ROWS: "Far fewer rows than the other files",
    DUPLICATE: "Same content in more than one file",
    MISSING_FILES: "Fewer files than usual",
    VOLUME_DROP: "Far less data than usual",
    VOLUME_SPIKE: "Far more data than usual",
    UNCHANGED: "Nothing changed since the last run",
}

# Below these a difference says nothing: tiny files and tiny tables vary by
# large factors for ordinary reasons.
_SIZE_FLOOR = 64 * 1024
_ROWS_FLOOR = 200
_VOLUME_ROWS_FLOOR = 50
_DUPLICATE_FLOOR = 4096
# A low value must also stand apart from the smallest normal one, so the
# bottom of an ordinary spread of sizes is not reported.
_GAP = 0.2
_COUNT_RUNS = 5
_UNCHANGED_HOURS = 12
_SCAN_DEPTH = 3
_SCAN_ENTRIES = 20000
_SCAN_SKIP_FOLDERS = {"__pycache__", "node_modules", "site-packages", "venv", "env", "logs", "log"}
_SCAN_SKIP_SUFFIXES = {".py", ".pyc", ".pyo", ".log", ".tmp", ".lock", ".ini", ".cfg", ".toml", ".bat", ".ps1", ".md"}
# Runs that are not a Flow's ordinary work: a retry of the SQL or view step
# alone, and a remote test. They are neither checked nor compared with.
_NOT_PRODUCING = ("sql_retry", "view_retry", "remote_test")
# A resumed run downloads only what the failed run left: its files are checked
# against each other, but it is not compared with whole runs, nor they with it.
_PARTIAL = ("resume",)
# An issue in one of these states says its runs were not normal. An accepted
# one says they were.
_NOT_NORMAL = (OPEN, WRONG, FIXED)


def _limit(key: str, default):
    try:
        from app import settings_registry
        return settings_registry.get(key)
    except Exception:
        return default


def limits() -> dict:
    return {
        "enabled": bool(_limit("flows.validation_enabled", ENABLED)),
        "small_percent": float(_limit("flows.validation_small_percent", SMALL_PERCENT)),
        "min_files": int(_limit("flows.validation_min_files", MIN_FILES)),
        "volume_percent": float(_limit("flows.validation_volume_percent", VOLUME_PERCENT)),
        "history_runs": int(_limit("flows.validation_history_runs", HISTORY_RUNS)),
    }


def _now() -> str:
    return datetime.now(timezone.utc).replace(tzinfo=None, microsecond=0).isoformat(timespec="seconds")


def _loads(value, default):
    try:
        loaded = json.loads(value) if value else default
    except (TypeError, ValueError):
        return default
    return default if loaded is None else loaded


def _parse(value) -> datetime | None:
    """A stored instant as naive UTC."""
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None
    return parsed.astimezone(timezone.utc).replace(tzinfo=None) if parsed.tzinfo else parsed


# --- Wording -----------------------------------------------------------------------

def size_text(value) -> str:
    value = float(value or 0)
    for unit, scale in (("GB", 1024 ** 3), ("MB", 1024 ** 2), ("KB", 1024)):
        if value >= scale:
            number = value / scale
            return f"{number:.0f} {unit}" if number >= 10 else f"{number:.1f} {unit}"
    return f"{int(value)} bytes"


def count_text(value, noun: str) -> str:
    value = int(value or 0)
    return f"{value:,} {noun if value == 1 else noun + 's'}"


def _range_text(values: list, text, short=None) -> str:
    """"180 MB to 210 MB", or "481,200 to 510,332 rows" where ``short`` drops the repeated unit."""
    low, high = min(values), max(values)
    return text(low) if text(low) == text(high) else f"{(short or text)(low)} to {text(high)}"


def _names(names: list[str], limit: int = 4) -> str:
    names = names[:limit] + ([f"{len(names) - limit} more"] if len(names) > limit else [])
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]


# --- Reading a run -----------------------------------------------------------------

def _run(db, run_id: int):
    return db.execute(
        """SELECT fr.id, fr.flow_id, fr.status, fr.trigger_type, fr.started_at, fr.finished_at,
                  fr.progress_json, fr.sql_outcome_json, fr.run_folder,
                  f.name AS flow_name, f.classification, f.source_type, f.python_run_mode,
                  f.python_scripts_json, f.html_report_json, f.flow_folder, f.target_folder,
                  f.sql_handoff_enabled, f.sql_database, f.sql_schema, f.sql_table, f.sql_mode
             FROM flow_runs fr JOIN flows f ON f.id = fr.flow_id
            WHERE fr.id=?""",
        (int(run_id),),
    ).fetchone()


def _files(db, run_ids: list[int]) -> dict[int, list[dict]]:
    found: dict[int, list[dict]] = {run_id: [] for run_id in run_ids}
    if not run_ids:
        return found
    marks = ",".join("?" * len(run_ids))
    for row in db.execute(
        f"""SELECT run_id, period_key, file_path, filename, file_size, checksum, row_count
              FROM flow_run_files WHERE run_id IN ({marks}) ORDER BY id""",
        run_ids,
    ):
        found[row["run_id"]].append(dict(row))
    for files in found.values():
        _name_subjects(files)
    return found


def _name_subjects(files: list[dict]) -> None:
    """Give each file the name it is recognised by in another run.

    The period when it has one. Otherwise the file name with its digits
    replaced, so a date in the name does not make every run's file new; when
    that makes two files of one run alike, the exact name is used.

    A Flow with several exports produces several files for one period. There
    the period alone would make them one file, so the name is added, and
    ``family`` keeps each export apart: its files are compared with each
    other, never with another export's, which may be a different size by
    nature.
    """
    loose = [re.sub(r"\d+", "#", str(item["filename"]).casefold()) for item in files]
    periods = [str(item.get("period_key") or "").strip() for item in files]
    pairs = list(zip(periods, loose))
    several_exports = any(period and periods.count(period) > 1 for period in periods)
    for item, name, period in zip(files, loose, periods):
        exact = str(item["filename"]).casefold()
        if not period:
            subject = name if loose.count(name) == 1 else exact
        elif periods.count(period) == 1:
            subject = period
        else:
            subject = f"{period} · {name if pairs.count((period, name)) == 1 else exact}"
        item["subject"] = subject
        item["period_alone"] = bool(period) and periods.count(period) == 1
        item["family"] = (_extension(item), name if several_exports else "")


def _extension(item: dict) -> str:
    return PurePosixPath(str(item["filename"]).replace("\\", "/")).suffix.casefold()


def _period_order(value: str) -> tuple:
    return tuple(int(part) for part in re.findall(r"\d+", value))


def _history(db, run, wanted: int, *, clean: bool) -> list:
    """Earlier succeeded runs of the same Flow that produced something, newest first.

    ``clean`` leaves out runs with an issue, from a check that compares runs,
    that nobody accepted, so a problem is not taken as the new normal.
    """
    rows = db.execute(
        f"""SELECT id, started_at, finished_at, sql_outcome_json FROM flow_runs
             WHERE flow_id=? AND id<? AND status='succeeded'
               AND trigger_type NOT IN ({",".join("?" * len(_NOT_PRODUCING + _PARTIAL))})
               AND COALESCE(json_extract(progress_json, '$.no_op'), 0) = 0
             ORDER BY id DESC LIMIT ?""",
        (run["flow_id"], run["id"], *_NOT_PRODUCING, *_PARTIAL, wanted * 3),
    ).fetchall()
    if clean:
        marks = ",".join("?" * len(HISTORY_CHECKS))
        doubtful = db.execute(
            f"""SELECT first_run_id, run_id FROM flow_validation_issues
                 WHERE flow_id=? AND status IN (?, ?, ?) AND check_key IN ({marks})""",
            (run["flow_id"], *_NOT_NORMAL, *HISTORY_CHECKS),
        ).fetchall()
        rows = [row for row in rows
                if not any(item["first_run_id"] <= row["id"] <= item["run_id"] for item in doubtful)]
    return rows[:wanted]


def _rows_written(row) -> int | None:
    outcome = _loads(row["sql_outcome_json"], None)
    if not isinstance(outcome, dict) or outcome.get("committed") is not True:
        return None
    rows = outcome.get("rows_written")
    return int(rows) if isinstance(rows, (int, float)) and not isinstance(rows, bool) else None


def _parent(path: str) -> str:
    path = str(path or "")
    if not path:
        return ""
    pure = PureWindowsPath(path) if ("\\" in path or re.match(r"^[A-Za-z]:", path)) else PurePosixPath(path)
    return str(pure.parent)


# --- The checks --------------------------------------------------------------------

def _low_outliers(values: list[float], percent: float) -> list[int]:
    """Positions of values far below the rest.

    Below ``percent`` of the middle value, no more than one in ten of the
    values, and clearly apart from the smallest of the others.
    """
    middle = statistics.median(values)
    if middle <= 0:
        return []
    low = [index for index, value in enumerate(values) if value < middle * percent / 100]
    if not low or len(low) > max(1, len(values) // 10):
        return []
    smallest_normal = min(value for index, value in enumerate(values) if index not in low)
    if max(values[index] for index in low) >= smallest_normal * _GAP:
        return []
    return low


def _usually_low(item: dict, key: str, check: str, earlier: list[tuple[int, list[dict]]], family: tuple,
                 config: dict, doubted: list) -> bool:
    """The same file was about this far below the others in the runs before.

    Runs where that was reported and nobody accepted it do not count: there,
    being low is the problem repeating, not proof that low is normal.
    """
    seen, values = [], []
    for run_id, files in earlier:
        if any(row["check_key"] == check and row["subject"] == item["subject"]
               and row["first_run_id"] <= run_id <= row["run_id"] for row in doubted):
            continue
        group = [other for other in files if other["family"] == family and other.get(key) is not None]
        mine = [other for other in group if other["subject"] == item["subject"]]
        if not mine or len(group) < config["min_files"]:
            continue
        middle = statistics.median(float(other[key]) for other in group)
        seen.append(float(mine[0][key]) < middle * config["small_percent"] / 100)
        values.append(float(mine[0][key]))
    # Half of its own smallest earlier value is no longer "as usual".
    return len(seen) >= 2 and all(seen) and float(item[key]) >= min(values) * 0.5


def _newest_period_is_usually_low(key: str, check: str, earlier: list[tuple[int, list[dict]]], family: tuple,
                                  config: dict, doubted: list) -> bool | None:
    """Whether the latest period was low in earlier runs too; None when history cannot say.

    A run whose low latest period was reported and not accepted does not
    count, as in ``_usually_low``.
    """
    answers = []
    for run_id, files in earlier:
        past = [item for item in files if item["family"] == family and item.get(key) is not None
                and str(item.get("period_key") or "").strip()]
        if len(past) < config["min_files"] or len({item["period_key"] for item in past}) != len(past):
            continue
        newest = max(past, key=lambda item: _period_order(str(item["period_key"])))
        if any(row["check_key"] == check and row["subject"] == newest["subject"]
               and row["first_run_id"] <= run_id <= row["run_id"] for row in doubted):
            continue
        middle = statistics.median(float(item[key]) for item in past)
        answers.append(float(newest[key]) < middle * config["small_percent"] / 100)
    return any(answers) if len(answers) >= 2 else None


def _apart_from_siblings(files: list[dict], earlier: list[tuple[int, list[dict]]], config: dict, *, key: str,
                         floor: float, check: str, text, already: set[str], doubted: list = (),
                         short=None) -> list[dict]:
    """Files far below the same run's other files of that type (and, with several exports, of that export)."""
    findings = []
    for family in sorted({item["family"] for item in files}):
        group = [item for item in files if item["family"] == family and item.get(key) is not None]
        if len(group) < config["min_files"]:
            continue
        values = [float(item[key]) for item in group]
        if statistics.median(values) < floor:
            continue
        low = _low_outliers(values, config["small_percent"])
        if not low:
            continue
        others = [value for index, value in enumerate(values) if index not in low]
        periods = [str(item.get("period_key") or "").strip() for item in group]
        ordered = all(periods) and len(set(periods)) == len(periods)
        for index in low:
            item = group[index]
            if item["subject"] in already:
                continue
            if _usually_low(item, key, check, earlier, family, config, doubted):
                continue
            if ordered and periods[index] == max(periods, key=_period_order):
                # The latest period is often still filling up. Report it only
                # when earlier runs show the latest period at full size.
                if _newest_period_is_usually_low(key, check, earlier, family, config, doubted) is not False:
                    continue
            usual = statistics.median(others)
            what = "download" if check == SMALL_FILE else "file"
            mark = f"{item['filename']} {'is' if check == SMALL_FILE else 'has'} {text(item[key])}"
            reason = (
                f"{mark}. The other {count_text(len(others), what)} in this run "
                f"{'are' if check == SMALL_FILE else 'have'} {_range_text(others, text, short)}"
                + (f", typically {text(usual)}." if text(min(others)) != text(max(others)) else ".")
            )
            findings.append({
                "check": check, "subject": item["subject"], "reason": reason, "value": float(item[key]),
                "mark": mark, "remember": True, "file": item,
                "visual": {"kind": "bars", "bars": [
                    {"label": item["filename"], "text": text(item[key]), "value": float(item[key]), "suspect": True},
                    {"label": f"The other {len(others)}", "text": text(usual), "value": float(usual)},
                ]},
                "facts": [
                    {"label": "This file", "value": f"{item['filename']} · {text(item[key])}", "suspect": True},
                    {"label": f"Other {len(others)}", "value": f"{_range_text(others, text, short)}, typically {text(usual)}"},
                ],
            })
    return findings


def _duplicates(files: list[dict]) -> list[dict]:
    by_checksum: dict[str, list[dict]] = {}
    for item in files:
        if item.get("checksum") and (item.get("file_size") or 0) >= _DUPLICATE_FLOOR:
            by_checksum.setdefault(str(item["checksum"]), []).append(item)
    findings = []
    for same in by_checksum.values():
        if len({item["subject"] for item in same}) < 2:
            continue
        names = [item["filename"] for item in same]
        shown = _names(names)
        findings.append({
            "check": DUPLICATE, "subject": " | ".join(sorted(item["subject"] for item in same))[:400],
            "subjects": sorted(item["subject"] for item in same),
            "reason": f"{shown} are byte for byte the same file ({size_text(same[0]['file_size'])}). "
                      "Different periods or files should not have identical content.",
            "mark": shown, "remember": True, "value": float(len(same)), "file": same[0],
            "visual": {"kind": "same", "names": names[:3], "more": max(0, len(names) - 3)},
            "facts": [{"label": "Identical", "value": name, "suspect": True} for name in names[:8]],
        })
    return findings


def _missing_files(files: list[dict], history_files: list[list[dict]]) -> list[dict]:
    counts = [len(item) for item in history_files[:_COUNT_RUNS]]
    if len(counts) < 3 or len(set(counts)) != 1 or counts[0] == 0 or len(files) >= counts[0]:
        return []
    before = {item["subject"]: item["filename"] for item in history_files[0]}
    now = {item["subject"] for item in files}
    missing_subjects = sorted(set(before) - now) if now <= set(before) else []
    # A period names itself; a file without one is named by its file name.
    missing = [subject if any(item["subject"] == subject and item["period_alone"]
                              for item in history_files[0]) else before[subject] for subject in missing_subjects]
    named = f" Missing: {', '.join(missing[:10])}." if 0 < len(missing) <= 10 else ""
    facts = [
        {"label": "This run", "value": count_text(len(files), "file"), "suspect": True},
        {"label": f"Last {len(counts)} runs", "value": f"{count_text(counts[0], 'file')} each"},
    ]
    if named:
        facts.append({"label": "Missing", "value": ", ".join(missing[:10]), "suspect": True})
    return [{
        "check": MISSING_FILES, "subject": "", "value": float(len(files)), "facts": facts,
        "subjects": missing_subjects, "expected_count": counts[0],
        "visual": {"kind": "count", "have": len(files), "usual": counts[0]},
        "mark": f"This run produced {count_text(len(files), 'file')}",
        "reason": f"This run produced {count_text(len(files), 'file')}. "
                  f"Each of the last {len(counts)} runs produced {counts[0]:,}.{named}",
    }]


# (name, noun for a count or None for bytes, floor, "This run ...", "The last N runs ...", how it is read)
def _file_total(items, key):
    return sum(int(item[key]) for item in items) if items and all(item.get(key) is not None for item in items) else None


_MEASURES = (
    ("rows loaded", "row", _VOLUME_ROWS_FLOOR, "This run loaded {}", "The last {} runs loaded {}",
     lambda row, items: _rows_written(row)),
    ("rows in the files", "row", _VOLUME_ROWS_FLOOR, "The files of this run hold {}", "Those of the last {} runs held {}",
     lambda row, items: _file_total(items, "row_count")),
    ("file size", None, _SIZE_FLOOR, "The files of this run total {}", "Those of the last {} runs totalled {}",
     lambda row, items: _file_total(items, "file_size")),
)


def _volume_measure(run, files: list[dict], history: list, history_files: dict) -> tuple | None:
    """The best figure this run and at least three earlier runs all have."""
    for measure in _MEASURES:
        read = measure[-1]
        value = read(run, files)
        if value is None:
            continue
        earlier = [(row, read(row, history_files[row["id"]])) for row in history]
        earlier = [(row, amount) for row, amount in earlier if amount is not None]
        if len(earlier) >= 3:
            return (*measure[:-1], value, earlier)
    return None


def _volume(run, files: list[dict], history: list, history_files: dict, config: dict) -> list[dict]:
    measure = _volume_measure(run, files, history, history_files)
    if measure is None:
        return []
    name, noun, floor, this_run, last_runs, value, earlier = measure
    amounts = [amount for _row, amount in earlier]
    text = (lambda amount: count_text(amount, noun)) if noun else size_text
    short = (lambda amount: f"{int(amount):,}") if noun else None
    share = config["volume_percent"] / 100
    if min(amounts) >= floor and value < min(amounts) * share:
        check, note = VOLUME_DROP, ""
    elif max(amounts) >= floor and value > max(amounts) / share:
        check, note = VOLUME_SPIKE, " A sharp rise can mean the same data was loaded twice."
    else:
        return []
    mark = this_run.format("no rows" if noun and value == 0 else text(value))
    usual = _range_text(amounts, text, short)
    return [{
        "check": check, "subject": "", "value": float(value), "mark": mark,
        "measure": name, "bounds": [min(amounts) * share, max(amounts) / share],
        "reason": f"{mark}. {last_runs.format(len(amounts), usual)}.{note}",
        "facts": [
            {"label": "This run", "value": text(value), "suspect": True},
            {"label": f"Last {len(amounts)} runs", "value": usual},
        ],
        "history": [{"run_id": row["id"], "at": row["finished_at"], "value": amount, "text": text(amount)}
                    for row, amount in earlier[:10]],
        # Oldest first, this run last: read left to right as time.
        "visual": {"kind": "runs", "bars": [
            *({"label": row["finished_at"], "text": text(amount), "value": float(amount)}
              for row, amount in reversed(earlier[:7])),
            {"label": "This run", "text": "none" if value == 0 else text(value), "value": float(value), "suspect": True},
        ]},
    }]


def _unchanged(run, files: list[dict], recent: list, recent_files: dict) -> list[dict]:
    """The files are the previous run's files again, for a Flow whose files normally change."""
    def print_of(items):
        if not items or any(not item.get("checksum") for item in items):
            return None
        return {item["subject"]: item["checksum"] for item in items}

    if len(recent) < 4:
        return []
    prints = [print_of(files)] + [print_of(recent_files[row["id"]]) for row in recent[:4]]
    if any(item is None for item in prints) or prints[0] != prints[1]:
        return []
    if any(prints[index] == prints[index + 1] for index in (1, 2, 3)):
        return []
    started, before = _parse(run["started_at"] or run["finished_at"]), _parse(recent[0]["finished_at"])
    if not started or not before or started - before < timedelta(hours=_UNCHANGED_HOURS):
        return []
    return [{
        "check": UNCHANGED, "subject": "", "value": float(len(files)), "mark": "byte for byte the same",
        "reason": f"{'The file is' if len(files) == 1 else f'All {len(files)} files are'} byte for byte the same as "
                  "in the previous run. In the runs before that, the content changed every time.",
        "facts": [
            {"label": "This run", "value": f"same content as run {recent[0]['id']}", "suspect": True},
            {"label": "Earlier runs", "value": "content changed each time"},
        ],
        "previous_run": {"run_id": recent[0]["id"], "at": recent[0]["finished_at"]},
        "visual": {"kind": "same", "names": ["Previous run", "This run"], "more": 0},
    }]


# --- Files a run-only script wrote --------------------------------------------------

def reads_folders(run) -> bool:
    """A script that only runs, and is not an HTML report: its files are read from disk."""
    return (run["source_type"] == "python" and run["python_run_mode"] == "run"
            and not run["html_report_json"] and bool(_loads(run["python_scripts_json"], [])))


def scan_script_folders(run) -> tuple[list[dict], bool]:
    """Return observed files and completeness. A partial scan can raise an issue, never clear one."""
    started, finished = _parse(run["started_at"]), _parse(run["finished_at"])
    if not started or not finished:
        return [], False
    window = (started - timedelta(seconds=5)).replace(tzinfo=timezone.utc).timestamp(), \
             (finished + timedelta(seconds=60)).replace(tzinfo=timezone.utc).timestamp()
    folders = []
    for script in _loads(run["python_scripts_json"], []):
        folder = Path(str(script)).parent
        if str(folder) not in {str(item) for item in folders}:
            folders.append(folder)
    found, visited, complete = [], 0, True
    for root in folders:
        pending = [(root, 0)]
        while pending and visited < _SCAN_ENTRIES:
            folder, depth = pending.pop()
            try:
                entries = list(os.scandir(folder))
            except OSError:
                complete = False
                continue
            for entry in entries:
                visited += 1
                if visited > _SCAN_ENTRIES:
                    return found, False
                name = entry.name
                try:
                    if entry.is_dir(follow_symlinks=False):
                        if depth < _SCAN_DEPTH and not name.startswith(".") and name.casefold() not in _SCAN_SKIP_FOLDERS:
                            pending.append((Path(entry.path), depth + 1))
                        continue
                    if not entry.is_file(follow_symlinks=False) or name.startswith((".", "~$")):
                        continue
                    if Path(name).suffix.casefold() in _SCAN_SKIP_SUFFIXES:
                        continue
                    stat = entry.stat(follow_symlinks=False)
                except OSError:
                    complete = False
                    continue
                if window[0] <= stat.st_mtime <= window[1]:
                    found.append({"period_key": None, "file_path": entry.path, "filename": name,
                                  "file_size": stat.st_size, "checksum": None, "row_count": None,
                                  "folder": str(Path(entry.path).parent)})
        if pending:
            complete = False
    return found, complete


def _scanned_findings(scanned: list[dict], config: dict) -> list[dict]:
    """Compare the files of each folder with each other; folders are separate downloads."""
    findings = []
    for folder in sorted({item["folder"] for item in scanned}):
        files = [item for item in scanned if item["folder"] == folder]
        _name_subjects(files)
        for finding in _apart_from_siblings(files, [], config, key="file_size", floor=_SIZE_FLOOR,
                                            check=SMALL_FILE, text=size_text, already=set()):
            finding["subject"] = finding["file"]["filename"].casefold()
            findings.append(finding)
    return findings


# --- Keeping what was found ---------------------------------------------------------

def starter_query(run) -> dict | None:
    """Two statements to start looking at the table this Flow loads."""
    if not run["sql_handoff_enabled"] or not run["sql_schema"] or not run["sql_table"]:
        return None

    def quoted(name):
        return '"' + str(name).replace('"', '""') + '"'

    table = f"{quoted(run['sql_schema'])}.{quoted(run['sql_table'])}"
    return {
        "database": run["sql_database"] or "", "table": f"{run['sql_schema']}.{run['sql_table']}",
        "replaced_each_run": (run["sql_mode"] or "append") == "replace",
        "text": f"SELECT COUNT(*) AS rows FROM {table};\nSELECT * FROM {table} LIMIT 100;",
    }


def _folders(run, finding: dict) -> list[dict]:
    folders, seen = [], set()

    def add(label, path):
        path = str(path or "").strip()
        if path and path.casefold() not in seen:
            seen.add(path.casefold())
            folders.append({"label": label, "path": path})

    file = finding.get("file") or {}
    add("Downloads", _parent(file.get("file_path")) if file else "")
    add("Downloads" if not folders else "Run folder", run["run_folder"])
    add("Flow folder", run["flow_folder"] or (run["target_folder"] if run["source_type"] != "file" else ""))
    return folders


def _keep(db, run, finding: dict, now: str) -> int | None:
    """Store one finding; returns the issue id, or None when an accepted one already covers it."""
    detail = {
        "facts": finding.get("facts") or [], "value": finding.get("value"),
        "folders": _folders(run, finding), "query": starter_query(run),
        "run_at": run["finished_at"], "mark": finding.get("mark") or "",
        **{key: finding[key] for key in ("history", "previous_run", "visual", "subjects", "expected_count",
                                         "measure", "bounds") if key in finding},
    }
    title = TITLES[finding["check"]]
    last = db.execute(
        """SELECT id, status, detail_json, run_id FROM flow_validation_issues
            WHERE flow_id=? AND check_key=? AND subject=? ORDER BY id DESC LIMIT 1""",
        (run["flow_id"], finding["check"], finding["subject"]),
    ).fetchone()
    if last is not None and last["status"] in (OPEN, WRONG):
        if last["run_id"] > run["id"]:
            return None  # An older folder scan finished late.
        # Recurrence updates the card, but must not lower the bar for closing it.
        previous = _loads(last["detail_json"], {})
        if finding["check"] == MISSING_FILES:
            subjects = _missing_subjects(db, last, previous)
            detail["subjects"] = (sorted(set(subjects) | set(detail["subjects"])) if subjects is not None else None)
            detail["expected_count"] = max(previous.get("expected_count", 0), detail["expected_count"])
        if finding["check"] in (VOLUME_DROP, VOLUME_SPIKE):
            detail["baseline_run"] = previous.get("baseline_run", last["run_id"])
            for key in ("measure", "bounds"):
                detail[key] = previous.get(key)
        db.execute(
            """UPDATE flow_validation_issues
                  SET run_id=?, title=?, reason=?, detail_json=?, seen_count=seen_count+1, updated_at=?, verified_run_id=NULL
                WHERE id=?""",
            (run["id"], title, finding["reason"], json.dumps(detail), now, last["id"]),
        )
        return int(last["id"])
    if last is not None and last["status"] == ACCEPTED and finding.get("remember"):
        accepted = _loads(last["detail_json"], {}).get("value")
        worse = (finding["check"] != DUPLICATE and isinstance(accepted, (int, float))
                 and finding.get("value") is not None and finding["value"] < accepted * 0.5)
        if not worse:
            return None
    cursor = db.execute(
        """INSERT INTO flow_validation_issues
           (flow_id, run_id, first_run_id, check_key, subject, title, reason, detail_json, status,
            seen_count, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)""",
        (run["flow_id"], run["id"], run["id"], finding["check"], finding["subject"], title,
         finding["reason"], json.dumps(detail), OPEN, now, now),
    )
    return int(cursor.lastrowid)


def find(db, run, config: dict, scanned: list[dict] | None = None) -> list[dict]:
    """Everything odd about one run, as findings not yet stored."""
    if scanned is not None:
        return _scanned_findings(scanned, config)
    files = _files(db, [run["id"]])[run["id"]]
    wanted = max(config["history_runs"], _COUNT_RUNS)
    recent = _history(db, run, wanted, clean=False)
    clean = _history(db, run, wanted, clean=True)
    history_files = _files(db, sorted({row["id"] for row in recent} | {row["id"] for row in clean}))
    earlier = [(row["id"], history_files[row["id"]]) for row in recent]
    doubted = db.execute(
        """SELECT check_key, subject, first_run_id, run_id FROM flow_validation_issues
            WHERE flow_id=? AND status IN (?, ?, ?)""",
        (run["flow_id"], *_NOT_NORMAL)).fetchall()
    findings = _apart_from_siblings(files, earlier, config, key="file_size", floor=_SIZE_FLOOR,
                                    check=SMALL_FILE, text=size_text, already=set(), doubted=doubted)
    findings += _apart_from_siblings(files, earlier, config, key="row_count", floor=_ROWS_FLOOR, check=FEW_ROWS,
                                     text=lambda value: count_text(value, "row"),
                                     short=lambda value: f"{int(value):,}",
                                     already={item["subject"] for item in findings}, doubted=doubted)
    findings += _duplicates(files)
    if run["trigger_type"] in _PARTIAL:
        return findings
    findings += _missing_files(files, [history_files[row["id"]] for row in clean])
    findings += _volume(run, files, clean[:config["history_runs"]], history_files, config)
    findings += _unchanged(run, files, recent, history_files)
    return findings


def _file_recovered(issue, detail, files, config, *, from_disk: bool) -> bool:
    """Require the suspect file itself and enough comparable peers, even if detection stayed quiet."""
    key, floor = ("file_size", _SIZE_FLOOR) if issue["check_key"] == SMALL_FILE else ("row_count", _ROWS_FLOOR)
    if from_disk:
        folder = next((f["path"] for f in detail.get("folders", []) if f["label"] == "Downloads"), None)
        files = [item for item in files if item["folder"] == folder]
    matches = [item for item in files
               if (item["filename"].casefold() if from_disk else item["subject"]) == issue["subject"]]
    if len(matches) != 1:
        return False
    item = matches[0]
    value = item.get(key)
    peers = [other[key] for other in files if other is not item and other["family"] == item["family"]
             and other.get(key) is not None]
    if value is None or not peers or len(peers) + 1 < config["min_files"]:
        return False
    typical = statistics.median(peers)
    return (typical >= floor and value > detail["value"]
            and value >= typical * config["small_percent"] / 100)


def _missing_subjects(db, issue, detail):
    if "subjects" in detail:
        return detail["subjects"]
    # Rebuild pre-upgrade cards from the last clean delivery, never from a truncated display label.
    original = _run(db, issue["run_id"])
    history = _history(db, original, _COUNT_RUNS, clean=True) if original else []
    if not history:
        return None
    files = _files(db, [original["id"], history[0]["id"]])
    before = {item["subject"] for item in files[history[0]["id"]]}
    then = {item["subject"] for item in files[original["id"]]}
    if len(before) != detail.get("visual", {}).get("usual") or len(then) != detail.get("value"):
        return None
    return sorted(before - then) if then <= before else []


def _volume_recovered(db, issue, detail, run, files, config) -> bool:
    # The absence of a row count cannot be made up for by a file of the usual size.
    measure, bounds = detail.get("measure"), detail.get("bounds")
    if not measure or not bounds:
        # Pre-upgrade cards have no saved measure. Reconstruct it from the original run.
        original = _run(db, detail.get("baseline_run", issue["run_id"]))
        if not original:
            return False
        history = _history(db, original, config["history_runs"], clean=True)
        recorded = _files(db, [original["id"], *(row["id"] for row in history)])
        prior = _volume_measure(original, recorded[original["id"]], history, recorded)
        if not prior:
            return False
        measure = prior[0]
        amounts = [value for _, value in prior[-1]]
        share = config["volume_percent"] / 100
        bounds = (min(amounts) * share, max(amounts) / share)
    read = next((entry[-1] for entry in _MEASURES if entry[0] == measure), None)
    value = read(run, files) if read else None
    return value is not None and bounds[0] <= value <= bounds[1]


def _recovered(db, issue, run, files, config, *, from_disk: bool) -> bool:
    check = issue["check_key"]
    detail = _loads(issue["detail_json"], {})
    if check in (SMALL_FILE, FEW_ROWS):
        return _file_recovered(issue, detail, files, config, from_disk=from_disk)
    if from_disk:
        return False
    if check in (VOLUME_DROP, VOLUME_SPIKE):
        return _volume_recovered(db, issue, detail, run, files, config)
    current = {item["subject"]: item["checksum"] for item in files}
    if not current or len(current) != len(files):
        return False
    if check == MISSING_FILES:
        expected = detail.get("expected_count") or detail.get("visual", {}).get("usual")
        subjects = _missing_subjects(db, issue, detail)
        return bool(expected and len(current) >= expected and subjects is not None and set(subjects) <= current.keys())
    if check == DUPLICATE:
        subjects = detail.get("subjects")
        if not subjects:  # Older issues kept only the group's display name.
            original = _files(db, [issue["run_id"]])[issue["run_id"]]
            subjects = next((group["subjects"] for group in _duplicates(original)
                             if group["subject"] == issue["subject"]), [])
        sums = {current.get(subject) for subject in subjects}
        return len(subjects) >= 2 and all(sums) and len(sums) == len(subjects)
    if check == UNCHANGED:
        original = _files(db, [issue["run_id"]])[issue["run_id"]]
        before = {item["subject"]: item["checksum"] for item in original}
        return (len(before) == len(original) and before.keys() == current.keys()
                and all(before.values()) and all(current.values()) and before != current)
    return False


def _verify_outstanding(db, run, config, scanned, complete) -> None:
    """The latest checked whole run must positively verify each outstanding finding."""
    issues = db.execute(
        """SELECT id, run_id, check_key, subject, detail_json FROM flow_validation_issues
            WHERE flow_id=? AND status IN (?, ?) AND run_id<?""",
        (run["flow_id"], OPEN, WRONG, run["id"])).fetchall()
    if not issues:
        return
    # Folder scans may finish out of order. Never certify using a superseded scan.
    if db.execute("SELECT 1 FROM flow_validation_runs WHERE flow_id=? AND run_id>? LIMIT 1",
                  (run["flow_id"], run["id"])).fetchone():
        return
    files = scanned if scanned is not None else _files(db, [run["id"]])[run["id"]]
    for issue in issues:
        verified = complete and _recovered(db, issue, run, files, config, from_disk=scanned is not None)
        db.execute("UPDATE flow_validation_issues SET verified_run_id=? WHERE id=?",
                   (run["id"] if verified else None, issue["id"]))


def check_run(run_id: int, *, scan: bool = True) -> list[int]:
    """Check one succeeded run once; returns the ids of the issues it raised or updated.

    ``scan=False`` leaves a run whose files must be read from disk unchecked,
    so the caller can do that part away from a request.
    """
    config = limits()
    if not config["enabled"]:
        return []
    with get_db() as db:
        run = _run(db, run_id)
        if (run is None or run["status"] != "succeeded" or run["classification"] != "production"
                or run["trigger_type"] in _NOT_PRODUCING or _loads(run["progress_json"], {}).get("no_op")):
            return []
        if db.execute("SELECT 1 FROM flow_validation_runs WHERE run_id=?", (run["id"],)).fetchone():
            return []
        from_disk = reads_folders(run)
    if from_disk and not scan:
        return []
    # Folders are read outside any transaction: a slow share must not hold the database.
    scanned, complete = scan_script_folders(run) if from_disk else (None, True)
    now = _now()
    with get_db() as db:
        db.execute("BEGIN IMMEDIATE")
        if db.execute("SELECT 1 FROM flow_validation_runs WHERE run_id=?", (run["id"],)).fetchone():
            return []
        findings = find(db, run, config, scanned)
        kept = [_keep(db, run, finding, now) for finding in findings]
        kept = [issue_id for issue_id in kept if issue_id is not None]
        if run["trigger_type"] not in _PARTIAL:
            _verify_outstanding(db, run, config, scanned, complete)
        db.execute(
            "INSERT INTO flow_validation_runs (run_id, flow_id, checked_at, issues) VALUES (?, ?, ?, ?)",
            (run["id"], run["flow_id"], now, len(kept)),
        )
    return kept


def _quietly(run_id: int) -> None:
    try:
        check_run(run_id)
    except Exception:
        logger.exception("Data validation could not check run %s", run_id)


def after_run(run_id: int) -> None:
    """Called when a run succeeds. Never fails or delays the run's own report."""
    try:
        with get_db() as db:
            run = _run(db, run_id)
        if run is None:
            return
        if reads_folders(run):
            threading.Thread(target=_quietly, args=(int(run_id),), name=f"flow-validation-{int(run_id)}",
                             daemon=True).start()
        else:
            check_run(run_id, scan=False)
    except Exception:
        logger.exception("Data validation could not check run %s", run_id)


def mark_first_pass(db) -> None:
    db.execute("INSERT OR IGNORE INTO flow_validation_runs (run_id, flow_id, checked_at, issues) VALUES (?, 0, ?, 0)",
               (FIRST_PASS, _now()))


def ensure_started() -> None:
    """Once, the first time the page or a run asks: check the newest succeeded run of every Flow."""
    try:
        with get_db() as db:
            if db.execute("SELECT 1 FROM flow_validation_runs WHERE run_id=?", (FIRST_PASS,)).fetchone():
                return
            mark_first_pass(db)
            newest = [row[0] for row in db.execute(
                f"""SELECT MAX(fr.id) FROM flow_runs fr JOIN flows f ON f.id = fr.flow_id
                     WHERE fr.status='succeeded' AND f.classification='production'
                       AND fr.trigger_type NOT IN ({",".join("?" * len(_NOT_PRODUCING))})
                       AND COALESCE(json_extract(fr.progress_json, '$.no_op'), 0) = 0
                     GROUP BY fr.flow_id""",
                _NOT_PRODUCING,
            )]
        for run_id in newest:
            after_run(run_id)
    except Exception:
        logger.exception("Data validation could not make its first pass")


# --- The page ----------------------------------------------------------------------

def _issue_out(row) -> dict:
    detail = _loads(row["detail_json"], {})
    return {
        "id": row["id"], "flow_id": row["flow_id"], "flow_name": row["flow_name"], "run_id": row["run_id"],
        "first_run_id": row["first_run_id"], "check": row["check_key"], "title": row["title"],
        "reason": row["reason"], "status": row["status"], "seen_count": row["seen_count"],
        "owner_id": row["owner_person_id"], "owner_name": row["owner_name"],
        "run_at": detail.get("run_at"), "mark": detail.get("mark") or "", "facts": detail.get("facts") or [],
        "folders": detail.get("folders") or [], "query": detail.get("query"),
        "history": detail.get("history") or [], "previous_run": detail.get("previous_run"),
        "visual": detail.get("visual"),
        "decided_by": row["decided_by"], "decided_at": row["decided_at"], "created_at": row["created_at"],
        "comment": row["comment"] or "", "fixed_run_id": row["fixed_run_id"],
        "verification_pending": row["status"] == WRONG and row["verified_run_id"] is None,
    }


_SELECT = """SELECT i.*, f.name AS flow_name, f.owner_person_id, p.name AS owner_name
               FROM flow_validation_issues i
               JOIN flows f ON f.id = i.flow_id
               LEFT JOIN people p ON p.id = f.owner_person_id"""
VIEWS = {"open": (OPEN,), "wrong": (WRONG,), "fixed": (FIXED,), "invalid": (ACCEPTED,)}


def _owned_by(owner: str | None) -> tuple[str, list]:
    """SQL for "the Flow belongs to this owner": a person id, ``none`` for Flows without one, else everyone."""
    if owner == "none":
        return "f.owner_person_id IS NULL", []
    if owner in (None, "", "all"):
        return "1=1", []
    return "f.owner_person_id=?", [int(owner)]


def listing(view: str = "open", owner: str | None = None, limit: int = 200) -> dict:
    """The issues of one view and the counts of each, for everyone or one owner's Flows."""
    statuses = VIEWS.get(view, VIEWS["open"])
    mine, mine_values = _owned_by(owner)
    where, values = [f"i.status IN ({','.join('?' * len(statuses))})", mine], [*statuses, *mine_values]
    order = "i.updated_at DESC, i.id DESC" if view in ("fixed", "invalid") else "i.run_id DESC, i.id DESC"
    with get_db() as db:
        rows = db.execute(f"{_SELECT} WHERE {' AND '.join(where)} ORDER BY {order} LIMIT ?",
                          (*values, int(limit))).fetchall()
        counts = {row["status"]: row["n"] for row in db.execute(
            f"""SELECT i.status, COUNT(*) AS n FROM flow_validation_issues i
                 JOIN flows f ON f.id = i.flow_id WHERE {mine} GROUP BY i.status""", mine_values)}
        day_ago = (datetime.now(timezone.utc) - timedelta(hours=24)).replace(tzinfo=None).isoformat(timespec="seconds")
        fixed_recently = db.execute(
            f"""SELECT COUNT(*) FROM flow_validation_issues i JOIN flows f ON f.id = i.flow_id
                 WHERE i.status=? AND i.decided_at>=? AND {mine}""", (FIXED, day_ago, *mine_values)).fetchone()[0]
        owners = [dict(row) for row in db.execute(
            """SELECT f.owner_person_id AS id, p.name AS name, SUM(i.status = 'open') AS open
                 FROM flow_validation_issues i
                 JOIN flows f ON f.id = i.flow_id
                 LEFT JOIN people p ON p.id = f.owner_person_id
                WHERE i.status IN (?, ?)
                GROUP BY f.owner_person_id ORDER BY (p.name IS NULL), p.name COLLATE NOCASE""",
            (OPEN, WRONG))]
        checked = db.execute(
            "SELECT COUNT(*) AS runs, MAX(checked_at) AS last FROM flow_validation_runs WHERE run_id<>?",
            (FIRST_PASS,)).fetchone()
    return {
        "issues": [_issue_out(row) for row in rows],
        "counts": {"open": counts.get(OPEN, 0), "wrong": counts.get(WRONG, 0), "fixed": counts.get(FIXED, 0),
                   "invalid": counts.get(ACCEPTED, 0), "fixed_recently": int(fixed_recently)},
        "owners": owners, "runs_checked": checked["runs"], "last_checked_at": checked["last"],
    }


def open_count(owner: str | None = None) -> int:
    mine, values = _owned_by(owner)
    with get_db() as db:
        return int(db.execute(
            f"""SELECT COUNT(*) FROM flow_validation_issues i JOIN flows f ON f.id = i.flow_id
                WHERE i.status=? AND {mine}""", (OPEN, *values)).fetchone()[0])


# decision -> (statuses it can be taken from, status it leaves)
DECISIONS = {
    "valid": ((OPEN,), WRONG),
    "invalid": ((OPEN, WRONG), ACCEPTED),
    "fixed": ((WRONG,), FIXED),
    "reopen": ((ACCEPTED, WRONG, FIXED), OPEN),
}
# These two close an issue, so each needs a few words: why the detection was not a problem (read
# later to improve the checks), or what was done to fix it.
COMMENTED = {"invalid": "Say in a few words why this is not an issue.", "fixed": "Say in a few words how it was fixed."}
COMMENT_MIN, COMMENT_MAX = 5, 1000


class CommentNeeded(ValueError):
    """The decision needs its few words."""


def decide(issue_id: int, decision: str, actor: str, comment: str | None = None) -> dict:
    """Record one person's decision. Raises LookupError or ValueError with a sentence to show."""
    if decision not in DECISIONS:
        raise ValueError("Unknown decision.")
    allowed, status = DECISIONS[decision]
    comment = " ".join(str(comment or "").split())[:COMMENT_MAX]
    if decision in COMMENTED and len(comment) < COMMENT_MIN:
        raise CommentNeeded(COMMENTED[decision])
    now = _now()
    with get_db() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute(f"{_SELECT} WHERE i.id=?", (int(issue_id),)).fetchone()
        if row is None:
            raise LookupError("This issue no longer exists.")
        if row["status"] not in allowed:
            if row["status"] == status:
                return _issue_out(row)
            raise ValueError(f"{row['decided_by'] or 'Someone'} already decided this one. Reload the list.")
        fixed_run = None
        if decision == "fixed":
            if not limits()["enabled"]:
                raise ValueError("The checks are switched off, so no run can show that this is gone. Switch them "
                                 "on in System > Settings > Dashboard > Data issues, run the Flow, then mark it fixed.")
            fixed_run = row["verified_run_id"]
            if not fixed_run and db.execute(
                    f"""SELECT 1 FROM flow_validation_runs v JOIN flow_runs r ON r.id=v.run_id
                         WHERE v.flow_id=? AND v.run_id>? AND r.trigger_type NOT IN ({",".join("?" * len(_PARTIAL))})
                         LIMIT 1""", (row["flow_id"], row["run_id"], *_PARTIAL)).fetchone():
                raise ValueError("Verification pending. The latest check could not confirm this issue was corrected. "
                                 "Check the affected data and run the full Flow again.")
            if not fixed_run:
                raise ValueError(f"No run of this Flow has been checked since run {row['run_id']}, which shows this. "
                                 "Run the Flow again, then mark it fixed.")
        db.execute(
            """UPDATE flow_validation_issues
                  SET status=?, decided_by=?, decided_at=?, comment=?, fixed_run_id=?, updated_at=?,
                      verified_run_id=CASE WHEN ? THEN NULL ELSE verified_run_id END WHERE id=?""",
            (status, None if status == OPEN else actor, None if status == OPEN else now,
             comment if decision in COMMENTED else None, fixed_run, now, decision == "reopen", int(issue_id)),
        )
        return _issue_out(db.execute(f"{_SELECT} WHERE i.id=?", (int(issue_id),)).fetchone())


def folder_of(issue_id: int, index: int) -> str:
    with get_db() as db:
        row = db.execute("SELECT detail_json FROM flow_validation_issues WHERE id=?", (int(issue_id),)).fetchone()
    if row is None:
        raise LookupError("This issue no longer exists.")
    folders = _loads(row["detail_json"], {}).get("folders") or []
    if not 0 <= index < len(folders):
        raise LookupError("This issue has no such folder.")
    return str(folders[index]["path"])
