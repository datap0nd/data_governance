"""Data validation: common-sense checks on succeeded Flow runs and their review queue.

Synthetic fixtures only: a disposable SQLite database, fictional Flows,
people, files and row counts written straight into the tables a real run
fills, and a temporary folder standing in for a script's download folder. No
portal, worker, share or PostgreSQL server is contacted.
"""
from __future__ import annotations

import json
import os
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app import database, flow_validation as validation, settings_registry
from app.routers import flows, validation as api
from test_flows import _flow, _mark_discovered, _request, _seed_catalog, flow_db  # noqa: F401  (fixture)

pytestmark = pytest.mark.usefixtures("skip_flow_files")

MB = 1024 * 1024
KB = 1024
WORKER = "validation-test-worker"
START = datetime(2026, 12, 1, 5, 0, 0)


@pytest.fixture(autouse=True)
def first_pass_done(flow_db):  # noqa: F811
    """The one-time first pass is its own subject; elsewhere it has already happened."""
    with database.get_db() as db:
        validation.mark_first_pass(db)
    return flow_db


def _make_flow(flow_id=1, name="Weekly sales", **columns):
    values = {
        "id": flow_id, "name": name, "site_id": 90, "report_id": 1, "target_folder": r"D:\Flows\Sales",
        "filename_template": "sales_{week}.csv", "classification": "production",
        "sql_handoff_enabled": 1, "sql_database": "analytics", "sql_schema": "staging", "sql_table": "sales_raw",
        "sql_mode": "replace", **columns,
    }
    with database.get_db() as db:
        db.execute("INSERT OR IGNORE INTO flow_sites (id, name, adapter, base_url) VALUES (90, 'Portal', 'web_export', 'https://example.test')")
        db.execute("INSERT OR IGNORE INTO flow_reports (id, site_id, name, report_url) VALUES (1, 90, 'Sales export', 'https://example.test/sales')")
        db.execute(f"INSERT INTO flows ({', '.join(values)}) VALUES ({', '.join('?' * len(values))})", list(values.values()))
    return flow_id


def _file(name, size=None, rows=None, checksum=None, period=None, folder=r"D:\Flows\Sales\runs\current"):
    return {"filename": name, "file_size": size, "row_count": rows, "checksum": checksum, "period_key": period,
            "file_path": folder + "\\" + name}


def _weeks(count=50, size=200 * MB, rows=None, first=1, **changed):
    """One file per week, all alike except the weeks named in ``changed`` (week -> size)."""
    files = []
    for week in range(first, first + count):
        files.append(_file(f"sales_W{week:02d}.csv", changed.get(f"w{week}", size + week * KB), rows,
                           f"sum-{week}-{changed.get(f'w{week}', size)}", f"2026-W{week:02d}"))
    return files


def _run(flow_id, files=(), *, day=0, rows_written=None, status="succeeded", trigger="schedule",
         progress=None, check=True):
    """One finished run with its recorded files, ``day`` days after the first."""
    started = START + timedelta(days=day)
    outcome = None if rows_written is None else json.dumps({"committed": True, "rows_written": rows_written})
    with database.get_db() as db:
        run_id = db.execute(
            """INSERT INTO flow_runs (flow_id, trigger_type, status, job_json, progress_json, sql_outcome_json,
                                      started_at, finished_at, run_folder)
               VALUES (?, ?, ?, '{}', ?, ?, ?, ?, ?)""",
            (flow_id, trigger, status, json.dumps(progress or {"stage": "complete"}), outcome,
             started.isoformat(), (started + timedelta(minutes=30)).isoformat(), r"D:\Flows\Sales\runs\current"),
        ).lastrowid
        for item in files:
            db.execute(
                """INSERT INTO flow_run_files (run_id, period_key, file_path, filename, file_size, checksum, row_count, status)
                   VALUES (?, ?, ?, ?, ?, ?, ?, 'saved')""",
                (run_id, item["period_key"], item["file_path"], item["filename"], item["file_size"],
                 item["checksum"], item["row_count"]),
            )
    if check:
        validation.check_run(run_id)
    return run_id


def _issues(view="open", owner=None):
    return validation.listing(view, owner)["issues"]


def _checks(view="open"):
    return [item["check"] for item in _issues(view)]


# --- One file far below the others ---------------------------------------------------

def test_one_download_of_100_kb_among_49_of_200_mb_is_listed_with_its_reason_folder_and_query(flow_db):
    flow = _make_flow()
    run_id = _run(flow, _weeks(50, w17=100 * KB), day=0)

    [issue] = _issues()
    assert issue["title"] == "Suspiciously small download"
    assert issue["reason"] == "sales_W17.csv is 100 KB. The other 49 downloads in this run are 200 MB."
    assert issue["mark"] == "sales_W17.csv is 100 KB"
    assert (issue["flow_name"], issue["run_id"], issue["status"]) == ("Weekly sales", run_id, "open")
    assert issue["facts"][0] == {"label": "This file", "value": "sales_W17.csv · 100 KB", "suspect": True}
    assert issue["facts"][1]["label"] == "Other 49" and "suspect" not in issue["facts"][1]
    assert issue["folders"][0] == {"label": "Downloads", "path": r"D:\Flows\Sales\runs\current"}
    assert issue["query"] == {
        "database": "analytics", "table": "staging.sales_raw", "replaced_each_run": True,
        "text": 'SELECT COUNT(*) AS rows FROM "staging"."sales_raw";\nSELECT * FROM "staging"."sales_raw" LIMIT 100;'}


def test_a_flow_that_loads_no_table_gets_no_query_and_odd_names_are_quoted(flow_db):
    flow = _make_flow(sql_handoff_enabled=0, sql_schema=None, sql_table=None)
    _run(flow, _weeks(10, w3=50 * KB))
    assert _issues()[0]["query"] is None
    odd = _make_flow(2, "Odd names", sql_schema="Sales Data", sql_table='weekly "final"', sql_mode="append")
    _run(odd, _weeks(10, w3=50 * KB), day=1)
    query = [item["query"] for item in _issues() if item["flow_id"] == 2][0]
    assert query["text"].endswith('SELECT * FROM "Sales Data"."weekly ""final""" LIMIT 100;')
    assert query["replaced_each_run"] is False


def test_an_ordinary_spread_of_sizes_is_not_listed(flow_db):
    flow = _make_flow()
    sizes = [1, 2, 3, 5, 8, 20, 40, 90, 200, 480]
    _run(flow, [_file(f"country_{index}.csv", size * MB, None, f"c{index}") for index, size in enumerate(sizes)])
    # The smallest is under 5% of the middle one, but the next one up is close to it.
    _run(flow, [_file(f"region_{index}.csv", size * MB, None, f"r{index}")
                for index, size in enumerate([1, 4, 60, 70, 80, 90, 100, 110, 120, 130])], day=1)
    assert _issues() == []


def test_too_few_files_or_tiny_files_are_not_compared(flow_db):
    flow = _make_flow()
    _run(flow, _weeks(3, w2=10 * KB))
    _run(flow, [_file(f"note_{index}.csv", size, None, f"n{index}") for index, size in enumerate([20_000, 21_000, 22_000, 30, 23_000])], day=1)
    assert _issues() == []


def test_a_file_that_is_small_in_every_run_is_not_listed(flow_db):
    flow = _make_flow()
    for day in range(2):
        _run(flow, _weeks(10, w4=80 * KB), day=day, check=False)
    _run(flow, _weeks(10, w4=90 * KB), day=2)
    assert _issues() == []


def test_the_latest_period_is_listed_only_when_earlier_runs_show_it_at_full_size(flow_db):
    filling = _make_flow(1, "Filling up")
    _run(filling, _weeks(10, w10=60 * KB))
    assert _issues() == []      # no history: the latest period may simply be starting

    usual = _make_flow(2, "Always complete")
    for day in range(2):
        _run(usual, _weeks(10, first=1 + day), day=day, check=False)
    _run(usual, _weeks(10, first=3, w12=60 * KB), day=2)
    assert [(item["flow_name"], item["check"]) for item in _issues()] == [("Always complete", "small_file")]

    partial = _make_flow(3, "Latest always partial")
    _run(partial, _weeks(10, first=1, w10=70 * KB), day=0, check=False)
    _run(partial, _weeks(10, first=2, w11=70 * KB), day=1, check=False)
    _run(partial, _weeks(10, first=3, w12=70 * KB), day=2)
    assert [item["flow_name"] for item in _issues()] == ["Always complete"]


def test_a_small_latest_period_that_nobody_accepted_is_not_taken_as_how_the_latest_period_looks(flow_db):
    flow = _make_flow()
    for day in range(2):
        _run(flow, _weeks(10, first=1 + day), day=day, check=False)
    _run(flow, _weeks(10, first=3, w12=100 * KB), day=2)
    [first] = _issues()
    assert first["reason"].startswith("sales_W12.csv is 100 KB.")

    # The same week again, smaller still: the card follows the newer run.
    again = _run(flow, _weeks(10, first=3, w12=10 * KB), day=3)
    [issue] = _issues()
    assert (issue["id"], issue["run_id"], issue["seen_count"]) == (first["id"], again, 2)
    assert issue["reason"].startswith("sales_W12.csv is 10 KB.")

    # The next week arrives small as well: a second card, not silence.
    _run(flow, _weeks(10, first=4, w13=10 * KB), day=4)
    assert sorted(item["reason"][:13] for item in _issues()) == ["sales_W12.csv", "sales_W13.csv"]

    # Accepted, a small latest week is how this Flow looks, and the next one is not listed.
    for item in _issues():
        validation.decide(item["id"], "invalid", "Ana Costa", "The latest week is always partial")
    _run(flow, _weeks(10, first=5, w14=10 * KB), day=5)
    assert _issues() == []


def _exports(weeks=10, first=1, *, orders=200 * MB, summary=90 * KB, tag="", **changed):
    """Two exports for every week: a large one and one that is small by nature."""
    files = []
    for week in range(first, first + weeks):
        period = f"2026-W{week:02d}"
        files.append(_file(f"orders_{period}.csv", changed.get(f"orders{week}", orders + week * KB), None,
                           f"orders-{week}{tag}", period))
        files.append(_file(f"summary_{period}.csv", changed.get(f"summary{week}", summary + week), None,
                           f"summary-{week}{tag}", period))
    return files


def test_exports_that_share_a_period_are_separate_files_compared_within_their_own_export(flow_db):
    quiet = _make_flow(1, "Two exports")
    _run(quiet, _exports())
    assert _issues() == []      # twenty files, each export alike within itself

    # One small export among ten large files is a different export, not a failed download.
    lone = _make_flow(2, "A summary beside the weeks")
    _run(lone, _weeks(10) + [_file("summary_2026-W10.csv", 90 * KB, None, "summary", "2026-W10")])
    assert _issues() == []

    broken = _make_flow(3, "One export short")
    _run(broken, _exports(orders5=100 * KB))
    [issue] = _issues()
    assert issue["flow_name"] == "One export short" and issue["check"] == "small_file"
    assert issue["reason"] == "orders_2026-W05.csv is 100 KB. The other 9 downloads in this run are 200 MB."
    # The summary of the same week is another file: the card stays about the orders export.
    with database.get_db() as db:
        subject = db.execute("SELECT subject FROM flow_validation_issues WHERE id=?", (issue["id"],)).fetchone()[0]
    assert subject == "2026-W05 · orders_#-w#.csv"


def test_nothing_changed_is_judged_on_every_file_of_a_period_not_the_last_one_recorded(flow_db):
    def day_files(orders, summary):
        return [_file("orders.csv", 6 * MB, None, orders, "2026-12"), _file("summary.csv", 6 * MB, None, summary, "2026-12")]

    flow = _make_flow()
    for day in range(4):
        _run(flow, day_files(f"o{day}", f"s{day}"), day=day, check=False)
    _run(flow, day_files("o4", "s3"), day=4)      # the summary repeats, the orders changed
    assert _issues() == []
    _run(flow, day_files("o4", "s3"), day=5)      # now both repeat
    [issue] = _issues()
    assert issue["reason"].startswith("All 2 files are byte for byte the same as in the previous run.")


def test_far_fewer_rows_in_one_file_is_listed_once_and_not_twice_for_a_small_file(flow_db):
    flow = _make_flow()
    files = [_file(f"store_{index}.xlsx", 3 * MB + index, 40_000 + index, f"s{index}") for index in range(12)]
    files[5]["row_count"] = 12
    _run(flow, files)
    [issue] = _issues()
    assert issue["title"] == "Far fewer rows than the other files"
    assert issue["reason"] == ("store_5.xlsx has 12 rows. The other 11 files in this run have 40,000 to 40,011 rows, "
                               "typically 40,006 rows.")

    both = _make_flow(2, "Small and empty")
    files = [_file(f"store_{index}.csv", 3 * MB + index, 40_000, f"b{index}") for index in range(12)]
    files[2].update(file_size=900, row_count=1)
    _run(both, files, day=1)
    assert [item["check"] for item in _issues() if item["flow_name"] == "Small and empty"] == ["small_file"]


# --- Same content twice --------------------------------------------------------------

def test_two_periods_with_identical_content_are_listed_but_not_tiny_or_repeated_names(flow_db):
    flow = _make_flow()
    files = _weeks(6)
    files[4]["checksum"] = files[1]["checksum"]
    files.append(_file("readme_a.txt", 200, None, "tiny", "note-a"))
    files.append(_file("readme_b.txt", 200, None, "tiny", "note-b"))
    _run(flow, files)
    [issue] = _issues()
    assert issue["title"] == "Same content in more than one file"
    assert issue["reason"].startswith("sales_W02.csv and sales_W05.csv are byte for byte the same file (200 MB).")
    assert [fact["value"] for fact in issue["facts"]] == ["sales_W02.csv", "sales_W05.csv"]


# --- Against the Flow's own history ----------------------------------------------------

def test_fewer_files_than_every_recent_run_names_what_is_missing(flow_db):
    flow = _make_flow()
    for day in range(3):
        _run(flow, _weeks(8), day=day, check=False)
    _run(flow, [item for item in _weeks(8) if item["period_key"] != "2026-W06"], day=3)
    [issue] = _issues()
    assert issue["title"] == "Fewer files than usual"
    assert issue["reason"] == "This run produced 7 files. Each of the last 3 runs produced 8. Missing: 2026-W06."

    varying = _make_flow(2, "Varying count")
    for day, count in enumerate([8, 6, 9]):
        _run(varying, _weeks(count), day=day, check=False)
    _run(varying, _weeks(4), day=3)
    assert [item["flow_name"] for item in _issues() if item["check"] == "missing_files"] == ["Weekly sales"]


def test_half_the_usual_rows_or_none_is_listed_and_a_weekly_low_is_not(flow_db):
    flow = _make_flow()
    for day, rows in enumerate([480_000, 495_000, 510_000, 500_000]):
        _run(flow, rows_written=rows, day=day, check=False)
    _run(flow, rows_written=12_400, day=4)
    [issue] = _issues()
    assert issue["title"] == "Far less data than usual"
    assert issue["reason"] == "This run loaded 12,400 rows. The last 4 runs loaded 480,000 to 510,000 rows."
    assert issue["mark"] == "This run loaded 12,400 rows"
    assert [fact["value"] for fact in issue["facts"]] == ["12,400 rows", "480,000 to 510,000 rows"]
    assert issue["history"][0]["text"] == "500,000 rows"

    empty = _make_flow(2, "Loaded nothing")
    for day in range(3):
        _run(empty, rows_written=9_000, day=day, check=False)
    _run(empty, rows_written=0, day=3)
    assert [item["reason"] for item in _issues() if item["flow_id"] == 2] == [
        "This run loaded no rows. The last 3 runs loaded 9,000 rows."]

    weekly = _make_flow(3, "Quiet on Sundays")
    for day, rows in enumerate([90_000, 88_000, 9_000, 91_000, 92_000]):
        _run(weekly, rows_written=rows, day=day, check=False)
    _run(weekly, rows_written=8_500, day=5)
    assert [item for item in _issues() if item["flow_id"] == 3] == []


def test_more_than_double_the_largest_recent_run_is_listed(flow_db):
    flow = _make_flow()
    for day in range(3):
        _run(flow, rows_written=100_000 + day, day=day, check=False)
    _run(flow, rows_written=200_010, day=3)
    [issue] = _issues()
    assert issue["title"] == "Far more data than usual"
    assert issue["reason"].endswith("A sharp rise can mean the same data was loaded twice.")


def test_volume_falls_back_to_file_rows_then_file_size_and_needs_three_earlier_runs(flow_db):
    by_rows = _make_flow(1, "File rows")
    for day in range(3):
        _run(by_rows, [_file("out.csv", 5 * MB, 70_000, f"a{day}")], day=day, check=False)
    _run(by_rows, [_file("out.csv", 5 * MB, 900, "a9")], day=3)
    by_size = _make_flow(2, "File size")
    for day in range(3):
        _run(by_size, [_file("out.xlsx", 40 * MB, None, f"b{day}")], day=day, check=False)
    _run(by_size, [_file("out.xlsx", 2 * MB, None, "b9")], day=3)
    young = _make_flow(3, "Two runs so far")
    for day in range(2):
        _run(young, rows_written=50_000, day=day, check=False)
    _run(young, rows_written=10, day=2)
    reasons = {item["flow_name"]: item["reason"] for item in _issues()}
    assert reasons == {
        "File rows": "The files of this run hold 900 rows. Those of the last 3 runs held 70,000 rows.",
        "File size": "The files of this run total 2.0 MB. Those of the last 3 runs totalled 40 MB.",
    }


def test_the_same_files_as_the_previous_run_are_listed_when_content_normally_changes(flow_db):
    flow = _make_flow()
    for day in range(4):
        _run(flow, [_file(f"stock_2026-12-{day + 1:02d}.csv", 6 * MB, 1000, f"day-{day}")], day=day, check=False)
    _run(flow, [_file("stock_2026-12-05.csv", 6 * MB, 1000, "day-3")], day=4)
    [issue] = _issues()
    assert issue["title"] == "Nothing changed since the last run"
    assert issue["reason"].startswith("The file is byte for byte the same as in the previous run.")
    assert issue["previous_run"]["run_id"] == issue["run_id"] - 1

    static = _make_flow(2, "Rarely changes")
    for day in range(5):
        _run(static, [_file("list.csv", 6 * MB, 1000, "same" if day != 1 else "other")], day=day, check=day == 4)
    rerun = _make_flow(3, "Run twice in a row")
    for day in range(4):
        _run(rerun, [_file("list.csv", 6 * MB, 1000, f"r{day}")], day=day, check=False)
    with database.get_db() as db:
        again = db.execute(
            """INSERT INTO flow_runs (flow_id, trigger_type, status, job_json, progress_json, started_at, finished_at)
               VALUES (3, 'manual', 'succeeded', '{}', '{}', ?, ?)""",
            ((START + timedelta(days=3, hours=1)).isoformat(), (START + timedelta(days=3, hours=2)).isoformat()),
        ).lastrowid
        db.execute("INSERT INTO flow_run_files (run_id, file_path, filename, file_size, checksum, status) VALUES (?, 'x', 'list.csv', ?, 'r3', 'saved')",
                   (again, 6 * MB))
    validation.check_run(again)
    assert [item["flow_name"] for item in _issues()] == ["Weekly sales"]


# --- One issue per subject, and what a decision changes --------------------------------

def test_a_later_run_that_shows_it_again_updates_the_issue_instead_of_adding_one(flow_db):
    flow = _make_flow()
    first = _run(flow, _weeks(10, w3=40 * KB))
    second = _run(flow, _weeks(10, w3=30 * KB), day=1)
    [issue] = _issues()
    assert (issue["first_run_id"], issue["run_id"], issue["seen_count"]) == (first, second, 2)
    assert issue["reason"].startswith("sales_W03.csv is 30 KB.")

    validation.decide(issue["id"], "valid", "Ana Costa")
    third = _run(flow, _weeks(10, w3=30 * KB), day=2)
    [flagged] = _issues("wrong")
    assert (flagged["run_id"], flagged["seen_count"], flagged["decided_by"]) == (third, 3, "Ana Costa")
    assert _issues() == []


def test_an_accepted_issue_is_not_raised_again_unless_it_gets_clearly_worse(flow_db):
    flow = _make_flow()
    _run(flow, _weeks(10, w3=400 * KB))
    validation.decide(_issues()[0]["id"], "invalid", "Omar Haddad", "Week 3 was a holiday week")
    _run(flow, _weeks(10, w3=380 * KB), day=1)
    assert _issues() == [] and len(_issues("invalid")) == 1

    _run(flow, _weeks(10, w3=20 * KB), day=2)
    [worse] = _issues()
    assert worse["reason"].startswith("sales_W03.csv is 20 KB.") and worse["seen_count"] == 1
    validation.decide(worse["id"], "valid", "Omar Haddad")
    _run(flow, _weeks(10), day=3)       # downloaded again, complete
    validation.decide(worse["id"], "fixed", "Omar Haddad", "Downloaded week 3 again")
    _run(flow, _weeks(10, w3=25 * KB), day=4)
    assert len(_issues()) == 1          # fixed, and it happened again: a new issue


def test_a_drop_that_is_still_open_is_not_taken_as_normal_by_the_next_run(flow_db):
    flow = _make_flow()
    for day in range(4):
        _run(flow, rows_written=300_000, day=day, check=False)
    first = _run(flow, rows_written=4_000, day=4)
    second = _run(flow, rows_written=4_100, day=5)
    [issue] = _issues()
    assert (issue["first_run_id"], issue["run_id"], issue["seen_count"]) == (first, second, 2)

    validation.decide(issue["id"], "invalid", "Ana Costa", "The campaign ended, 4,000 rows is right")
    _run(flow, rows_written=4_050, day=6)
    assert _issues() == []              # not an issue: 4,000 rows is now part of this Flow's range


def test_what_is_not_checked(flow_db):
    odd = _weeks(10, w3=20 * KB)
    draft = _make_flow(1, "Draft", classification="draft")
    _run(draft, odd)
    live = _make_flow(2, "Live")
    _run(live, odd, status="failed")
    _run(live, odd, trigger="sql_retry", day=1)
    _run(live, odd, trigger="remote_test", day=1)
    _run(live, odd, progress={"no_op": True}, day=2)
    assert _issues() == []
    with database.get_db() as db:
        assert db.execute("SELECT COUNT(*) FROM flow_validation_runs WHERE run_id<>0").fetchone()[0] == 0

    settings_registry.save({"flows.validation_enabled": False})
    switched_off = _run(live, odd, day=3)
    assert _issues() == []
    settings_registry.save({"flows.validation_enabled": True})
    assert len(validation.check_run(switched_off)) == 1
    assert validation.check_run(switched_off) == []      # a run is checked once
    assert _issues()[0]["seen_count"] == 1


def test_a_resumed_run_is_checked_file_against_file_but_not_against_whole_runs(flow_db):
    flow = _make_flow()
    for day in range(3):
        _run(flow, _weeks(12), rows_written=600_000, day=day, check=False)
    # Six files left to download: fewer files and fewer rows than a whole run, and that is expected.
    _run(flow, _weeks(6, first=7, w9=30 * KB), rows_written=250_000, trigger="resume", day=3)
    assert _checks() == ["small_file"]
    # The next whole run is compared with the whole runs before it, not with the resumed one.
    _run(flow, _weeks(12, w9=200 * MB), rows_written=590_000, day=4)
    assert _checks() == ["small_file"]


def test_the_thresholds_come_from_settings(flow_db):
    def parts(prefix):
        return [_file(f"{prefix}_{index}.csv", size * MB, None, f"{prefix}{index}")
                for index, size in enumerate([100, 100, 100, 100, 8])]

    _run(_make_flow(1, "Default share"), parts("a"))
    assert _issues() == []
    settings_registry.save({"flows.validation_small_percent": 10})
    _run(_make_flow(2, "Ten percent"), parts("b"))
    assert [item["flow_name"] for item in _issues()] == ["Ten percent"]
    settings_registry.save({"flows.validation_min_files": 6})
    _run(_make_flow(3, "Six files needed"), parts("c"))
    assert [item["flow_name"] for item in _issues()] == ["Ten percent"]

    settings_registry.save({"flows.validation_volume_percent": 80, "flows.validation_history_runs": 3})
    flow = _make_flow(4, "Three runs compared")
    for day, rows in enumerate([10, 1000, 1000, 1000]):
        _run(flow, rows_written=rows, day=day, check=False)
    _run(flow, rows_written=700, day=4)     # the run of 10 rows is outside the three compared
    assert [item["check"] for item in _issues() if item["flow_id"] == 4] == ["volume_drop"]


# --- A run reported by a worker, and a script that only runs ---------------------------

def test_a_run_a_worker_reports_as_succeeded_is_checked_at_once(flow_db, monkeypatch):
    monkeypatch.setattr(flows, "launch_local_worker", lambda *a, **k: {"status": "online"})
    site, report = _seed_catalog()
    _mark_discovered(report["id"])
    saved = flows.create_flow(_flow(site["id"], report["id"], classification="production"), _request())
    run_id = flows.queue_flow_run(saved["id"], actor="Analyst")["id"]
    flows.register_worker(flows.WorkerRegister(worker_id=WORKER, display_name="Test", capabilities={}))
    with database.get_db() as db:
        db.execute("UPDATE flow_runs SET status='running', worker_id=?, started_at=? WHERE id=?",
                   (WORKER, START.isoformat(), run_id))
    artifacts = [{"filename": item["filename"], "file_path": item["file_path"], "file_size": item["file_size"],
                  "checksum": item["checksum"], "period_key": item["period_key"], "status": "saved"}
                 for item in _weeks(50, w9=50 * KB)]
    flows.update_run(WORKER, run_id, flows.WorkerProgress(
        status="succeeded", progress={"stage": "complete"}, artifacts=artifacts))
    [issue] = _issues()
    assert (issue["title"], issue["run_id"]) == ("Suspiciously small download", run_id)
    assert issue["reason"].startswith("sales_W09.csv is 50 KB. The other 49 downloads")


def _script_flow(tmp_path, flow_id=1, **columns):
    script = tmp_path / "project" / "download_all.py"
    script.parent.mkdir(parents=True, exist_ok=True)
    script.write_text("print('fictional')\n", encoding="utf-8")
    return _make_flow(flow_id, source_type="python", python_run_mode="run", sql_handoff_enabled=0,
                      python_scripts_json=json.dumps([str(script)]), **columns), script.parent


def _write(path, size, when):
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "wb") as handle:
        handle.truncate(size)
    stamp = when.replace(tzinfo=timezone.utc).timestamp()
    os.utime(path, (stamp, stamp))


def test_a_script_that_only_runs_has_the_files_it_wrote_during_the_run_compared(flow_db, tmp_path):
    flow, project = _script_flow(tmp_path)
    during = START + timedelta(minutes=10)
    for index in range(12):
        _write(project / "downloads" / f"export_{index}.csv", 2 * MB + index, during)
    _write(project / "downloads" / "export_7.csv", 3 * KB, during)
    _write(project / "downloads" / "old_export.csv", 1 * KB, START - timedelta(days=3))     # not from this run
    _write(project / "downloads" / "run.log", 10, during)                                   # not data
    _write(project / ".git" / "objects" / "pack.bin", 10, during)                           # hidden folder
    for index in range(5):
        _write(project / "archive" / f"copy_{index}.csv", 2 * MB, during)                   # another folder, nothing odd
    run_id = _run(flow, check=False)
    assert validation.check_run(run_id, scan=False) == []       # left for the background read
    validation.check_run(run_id)
    [issue] = _issues()
    assert issue["reason"].startswith("export_7.csv is 3.0 KB. The other 11 downloads in this run are 2.0 MB")
    assert issue["folders"][0] == {"label": "Downloads", "path": str(project / "downloads")}
    assert issue["query"] is None


def test_an_html_report_and_an_unreachable_folder_are_read_without_error(flow_db, tmp_path):
    report, project = _script_flow(tmp_path, 1, html_report_json=json.dumps({"report_key": "fictional"}))
    for index in range(6):
        _write(project / f"page_{index}.html", (2 * MB if index else 100), START + timedelta(minutes=5))
    assert validation.check_run(_run(report, check=False)) == []
    gone = _make_flow(2, "Folder gone", source_type="python", python_run_mode="run",
                      python_scripts_json=json.dumps([str(tmp_path / "missing" / "job.py")]))
    assert validation.check_run(_run(gone, check=False, day=1)) == []
    assert _issues() == []


# --- First pass ------------------------------------------------------------------------

def test_the_first_pass_checks_the_newest_run_of_every_production_flow_once(flow_db):
    with database.get_db() as db:
        db.execute("DELETE FROM flow_validation_runs WHERE run_id=?", (validation.FIRST_PASS,))
    flow = _make_flow()
    _run(flow, _weeks(10, w2=10 * KB), day=0, check=False)          # an older run: left alone
    newest = _run(flow, _weeks(10, w5=10 * KB), day=1, check=False)
    _run(_make_flow(2, "Draft", classification="draft"), _weeks(10, w5=10 * KB), check=False)
    listed = api.issues()
    assert [(item["run_id"], item["reason"][:13]) for item in listed["issues"]] == [(newest, "sales_W05.csv")]
    assert listed["runs_checked"] == 1
    _run(flow, _weeks(10, w8=10 * KB), day=2, check=False)
    assert len(api.issues()["issues"]) == 1                         # the first pass does not repeat


# --- The page's API --------------------------------------------------------------------

def _people_and_issues():
    with database.get_db() as db:
        db.execute("INSERT INTO people (id, name, role) VALUES (1, 'Ana Costa', 'BI')")
        db.execute("INSERT INTO people (id, name, role) VALUES (2, 'Omar Haddad', 'BI')")
    _run(_make_flow(1, "Ana's sales", owner_person_id=1), _weeks(10, w2=10 * KB))
    _run(_make_flow(2, "Omar's stock", owner_person_id=2), _weeks(10, w3=10 * KB), day=1)
    _run(_make_flow(3, "Nobody's flow"), _weeks(10, w4=10 * KB), day=2)


def _state(actor="Ana Costa", **extra):
    return SimpleNamespace(state=SimpleNamespace(actor=actor), **extra)


def test_the_list_is_newest_run_first_with_counts_and_can_be_narrowed_to_one_owner(flow_db):
    _people_and_issues()
    everyone = api.issues()
    assert [item["flow_name"] for item in everyone["issues"]] == ["Nobody's flow", "Omar's stock", "Ana's sales"]
    assert everyone["counts"] == {"open": 3, "wrong": 0, "fixed": 0, "invalid": 0, "fixed_recently": 0}
    assert everyone["owners"] == [{"id": 1, "name": "Ana Costa", "open": 1}, {"id": 2, "name": "Omar Haddad", "open": 1},
                                  {"id": None, "name": None, "open": 1}]
    api.decide(everyone["issues"][1]["id"], api.Decision(decision="valid"), _state())
    assert api.issues()["owners"][1] == {"id": 2, "name": "Omar Haddad", "open": 0}     # still offered: one marked wrong
    api.decide(everyone["issues"][1]["id"], api.Decision(decision="reopen"), _state())
    assert [(item["flow_name"], item["owner_name"]) for item in api.issues(owner="2")["issues"]] == [("Omar's stock", "Omar Haddad")]
    assert [item["flow_name"] for item in api.issues(owner="none")["issues"]] == ["Nobody's flow"]
    # The counts are those of the owner shown, as is the number beside the menu entry.
    api.decide(everyone["issues"][1]["id"], api.Decision(decision="valid"), _state())
    assert (api.issues(owner="2")["counts"]["open"], api.issues(owner="2")["counts"]["wrong"]) == (0, 1)
    assert (api.issues(owner="none")["counts"]["open"], api.issues(owner="none")["counts"]["wrong"]) == (1, 0)
    assert api.issues(owner="all")["counts"] == api.issues()["counts"] == {"open": 2, "wrong": 1, "fixed": 0, "invalid": 0, "fixed_recently": 0}
    assert (api.count(), api.count(owner="all")) == ({"open": 2}, {"open": 2})
    assert (api.count(owner="1"), api.count(owner="2"), api.count(owner="none")) == ({"open": 1}, {"open": 0}, {"open": 1})
    for call in (api.issues, api.count):
        with pytest.raises(HTTPException) as refused:
            call(owner="1; DROP")
        assert refused.value.status_code == 400


def test_valid_invalid_fixed_and_reopen_move_an_issue_and_record_who_decided(flow_db):
    _people_and_issues()
    ana, omar, nobody = (item["id"] for item in reversed(api.issues()["issues"]))

    invalid = api.decide(ana, api.Decision(decision="invalid", comment="  Week 2 is a short week \n every year "), _state("Ana Costa"))
    assert (invalid["status"], invalid["decided_by"]) == ("accepted", "Ana Costa") and invalid["decided_at"]
    assert invalid["comment"] == "Week 2 is a short week every year"
    valid = api.decide(omar, api.Decision(decision="valid"), _state(None))
    assert (valid["status"], valid["decided_by"], valid["comment"]) == ("wrong", "Someone not signed in", "")
    assert api.issues()["counts"] == {"open": 1, "wrong": 1, "fixed": 0, "invalid": 1, "fixed_recently": 0}
    assert [item["id"] for item in api.issues(view="wrong")["issues"]] == [omar]
    assert [(item["id"], item["comment"]) for item in api.issues(view="invalid")["issues"]] == [(ana, "Week 2 is a short week every year")]
    assert api.issues(view="fixed")["issues"] == []

    reopened = api.decide(ana, api.Decision(decision="reopen"), _state("Omar Haddad"))
    assert (reopened["status"], reopened["decided_by"], reopened["decided_at"], reopened["comment"]) == ("open", None, None, "")
    assert api.issues()["counts"]["open"] == 2
    assert nobody in [item["id"] for item in api.issues()["issues"]]


def test_an_invalid_issue_and_a_fix_each_need_a_few_words(flow_db):
    _people_and_issues()
    issue = api.issues()["issues"][0]["id"]
    for words in (None, "", "   ", "ok"):
        with pytest.raises(HTTPException) as refused:
            api.decide(issue, api.Decision(decision="invalid", comment=words), _state())
        assert (refused.value.status_code, refused.value.detail) == (400, "Say in a few words why this is not an issue.")
    assert api.issues()["counts"]["open"] == 3, "nothing was decided"
    api.decide(issue, api.Decision(decision="valid"), _state())
    with pytest.raises(HTTPException) as refused:
        api.decide(issue, api.Decision(decision="fixed"), _state())
    assert (refused.value.status_code, refused.value.detail) == (400, "Say in a few words how it was fixed.")
    with pytest.raises(ValueError):
        api.Decision(decision="invalid", comment="x" * 1001)
    with pytest.raises(ValueError):
        api.Decision(decision="accept")


def test_fixed_is_taken_only_once_the_flow_has_run_again_without_showing_it(flow_db):
    flow = _make_flow()
    first = _run(flow, _weeks(10, w3=20 * KB))
    [issue] = _issues()
    validation.decide(issue["id"], "valid", "Ana Costa")
    with pytest.raises(ValueError) as early:
        validation.decide(issue["id"], "fixed", "Ana Costa", "Asked the portal team")
    assert str(early.value) == (f"No run of this Flow has been checked since run {first}, which shows this. "
                                "Run the Flow again, then mark it fixed.")

    # A rerun that still shows it moves the issue to that run: still not fixed.
    second = _run(flow, _weeks(10, w3=22 * KB), day=1)
    waiting = f"No run of this Flow has been checked since run {second}, which shows this"
    # Runs the checks pass over say nothing about the data: a failed one, a remote test, an SQL or
    # view-refresh retry, one that found nothing new to do, and a resumed run, which holds only
    # what the failed run left. Each succeeds and none is evidence.
    _run(flow, status="failed", day=2)
    for passed_over in ({"trigger": "remote_test"}, {"trigger": "sql_retry"}, {"trigger": "view_retry"},
                        {"trigger": "resume"}, {"progress": {"stage": "complete", "no_op": True}}):
        _run(flow, _weeks(10), day=2, **passed_over)
        with pytest.raises(ValueError, match=waiting):
            validation.decide(issue["id"], "fixed", "Ana Costa", "Asked the portal team")
    # Nor is a good run whose files are still being read when Fixed is pressed.
    _run(flow, _weeks(10), day=2, check=False)
    with pytest.raises(ValueError, match=waiting):
        validation.decide(issue["id"], "fixed", "Ana Costa", "Asked the portal team")
    assert _issues("wrong")[0]["seen_count"] == 2
    # With the checks switched off nothing can show it gone, and the refusal says where to switch them on.
    settings_registry.save({"flows.validation_enabled": False})
    with pytest.raises(ValueError, match="The checks are switched off.*System > Settings > Dashboard > Data issues"):
        validation.decide(issue["id"], "fixed", "Ana Costa", "Asked the portal team")
    settings_registry.save({"flows.validation_enabled": True})

    third = _run(flow, _weeks(10), day=3)
    fixed = validation.decide(issue["id"], "fixed", "Ana Costa", "Week 3 downloaded again, complete")
    assert (fixed["status"], fixed["fixed_run_id"], fixed["comment"]) == ("fixed", third, "Week 3 downloaded again, complete")
    counts = validation.listing("fixed")["counts"]
    assert (counts["wrong"], counts["fixed"], counts["fixed_recently"]) == (0, 1, 1)
    with database.get_db() as db:
        db.execute("UPDATE flow_validation_issues SET decided_at='2026-12-01T00:00:00' WHERE id=?", (issue["id"],))
    counts = validation.listing("fixed")["counts"]
    assert (counts["fixed"], counts["fixed_recently"]) == (1, 0), "fixed more than a day ago"


def _assert_verification_pending(issue_id):
    with pytest.raises(ValueError):
        validation.decide(issue_id, "fixed", "Ana Costa", "Reran the export")
    [issue] = _issues("wrong")
    assert issue["id"] == issue_id and issue["verification_pending"] is True
    assert issue["fixed_run_id"] is None


def _assert_recovery_verified(issue_id, run_id):
    [issue] = _issues("wrong")
    assert issue["id"] == issue_id and issue["verification_pending"] is False
    fixed = validation.decide(issue_id, "fixed", "Ana Costa", "Reran the export")
    assert (fixed["status"], fixed["fixed_run_id"]) == ("fixed", run_id)
    assert fixed["verification_pending"] is False


def test_fixed_requires_changed_content_for_the_same_complete_set_of_files(flow_db):
    flow = _make_flow()
    prices = _file("prices.csv", 2 * MB, checksum="prices")

    def stock(checksum):
        return _file("stock.csv", 6 * MB, checksum=checksum)

    for day, checksum in enumerate("ABCDD"):
        _run(flow, [stock(checksum), prices], day=day)
    [issue] = _issues()
    assert issue["check"] == validation.UNCHANGED
    validation.decide(issue["id"], "valid", "Ana Costa")

    # A third D no longer triggers the detector because the history now includes a repeat.
    for day, files in enumerate((
        [stock("D"), prices],
        [stock("E"), _file("prices.csv", 2 * MB)],
        [stock("E"), _file("sales.csv", 2 * MB, checksum="sales")],
        [stock("E")],
    ), start=5):
        _run(flow, files, day=day)
        _assert_verification_pending(issue["id"])
    recovered = _run(flow, [stock("E"), prices], day=9)
    _assert_recovery_verified(issue["id"], recovered)
    validation.decide(issue["id"], "reopen", "Ana Costa")
    validation.decide(issue["id"], "valid", "Ana Costa")
    _assert_verification_pending(issue["id"])


def test_fixed_requires_the_previously_small_file_to_be_present(flow_db):
    flow = _make_flow()
    _run(flow, _weeks(10, w3=20 * KB))
    [issue] = _issues()
    validation.decide(issue["id"], "valid", "Ana Costa")
    _run(flow, [item for item in _weeks(10) if item["period_key"] != "2026-W03"], day=1)
    _assert_verification_pending(issue["id"])
    recovered = _run(flow, _weeks(10), day=2)
    _assert_recovery_verified(issue["id"], recovered)


def test_fixed_requires_a_new_row_count_for_the_affected_file(flow_db):
    flow = _make_flow()
    files = _weeks(10, rows=40_000)
    files[2]["row_count"] = 12
    _run(flow, files)
    [issue] = _issues()
    assert issue["check"] == validation.FEW_ROWS
    validation.decide(issue["id"], "valid", "Ana Costa")
    files[2]["row_count"] = None
    _run(flow, files, day=1)
    _assert_verification_pending(issue["id"])
    recovered = _run(flow, _weeks(10, rows=40_000), day=2)
    _assert_recovery_verified(issue["id"], recovered)


def test_fixed_requires_distinct_checksums_for_every_original_duplicate(flow_db):
    flow = _make_flow()
    files = _weeks(6)
    files[1]["checksum"] = files[2]["checksum"] = files[0]["checksum"]
    _run(flow, files)
    [issue] = _issues()
    assert issue["check"] == validation.DUPLICATE
    validation.decide(issue["id"], "valid", "Ana Costa")
    _run(flow, _weeks(6, first=2), day=1)  # first member missing
    _assert_verification_pending(issue["id"])
    files[2]["checksum"] = "changed"  # two members still identical
    _run(flow, files, day=2)
    _assert_verification_pending(issue["id"])
    files[1]["checksum"] = None
    _run(flow, files, day=3)
    _assert_verification_pending(issue["id"])
    recovered = _run(flow, _weeks(6), day=4)
    _assert_recovery_verified(issue["id"], recovered)


@pytest.mark.parametrize("legacy", [False, True])
def test_fixed_requires_the_missing_week_even_when_the_file_count_recovers(flow_db, legacy):
    flow = _make_flow()
    for day in range(3):
        _run(flow, _weeks(8), day=day, check=False)
    _run(flow, _weeks(7), day=3)
    [issue] = _issues()
    assert issue["check"] == validation.MISSING_FILES
    validation.decide(issue["id"], "valid", "Ana Costa")
    if legacy:
        with database.get_db() as db:
            db.execute("UPDATE flow_validation_issues SET detail_json=json_remove(detail_json,'$.subjects','$.expected_count')")
    # A short rerun that includes a new week must not erase the original missing week.
    _run(flow, _weeks(6) + _weeks(1, first=9), day=4)
    _run(flow, _weeks(7) + _weeks(1, first=9), day=5)
    _assert_verification_pending(issue["id"])
    recovered = _run(flow, _weeks(8), day=6)
    _assert_recovery_verified(issue["id"], recovered)


@pytest.mark.parametrize("check, anomalous, opposite", [
    (validation.VOLUME_DROP, 10_000, 300_000),
    (validation.VOLUME_SPIKE, 300_000, 10_000),
])
def test_fixed_requires_the_original_volume_measure_to_recover(flow_db, check, anomalous, opposite):
    flow = _make_flow()
    files = [_file("stock.csv", 6 * MB, rows=100_000)]
    for day in range(3):
        _run(flow, files, rows_written=100_000, day=day, check=False)
    _run(flow, files, rows_written=anomalous, day=3)
    [issue] = _issues()
    assert issue["check"] == check
    validation.decide(issue["id"], "valid", "Ana Costa")
    _run(flow, [_file("stock.csv", 6 * MB, rows=anomalous)], day=4)
    _run(flow, files, day=5)  # rows in the file say nothing about rows loaded
    _assert_verification_pending(issue["id"])
    _run(flow, files, rows_written=opposite, day=6)
    _assert_verification_pending(issue["id"])
    recovered = _run(flow, files, rows_written=100_000, day=7)
    _assert_recovery_verified(issue["id"], recovered)


def test_fixed_requires_a_readable_script_folder_with_the_recovered_file(flow_db, tmp_path, monkeypatch):
    flow, project = _script_flow(tmp_path)
    folder = project / "downloads"
    scandir = os.scandir

    def unreadable(path):
        if os.fspath(path) == str(folder):
            raise PermissionError("Downloads unavailable")
        return scandir(path)

    def export(day):
        for index in range(12):
            size = 3 * KB if day == 0 and index == 7 else 2 * MB
            _write(folder / f"export_{index}.csv", size, START + timedelta(days=day, minutes=10))
        return _run(flow, day=day)

    export(0)
    [issue] = _issues()
    validation.decide(issue["id"], "valid", "Ana Costa")
    with monkeypatch.context() as patch:
        patch.setattr(os, "scandir", unreadable)
        export(1)
    _assert_verification_pending(issue["id"])
    recovered = export(2)
    _assert_recovery_verified(issue["id"], recovered)


def test_fixed_in_the_last_day_is_counted_for_the_owner_shown(flow_db):
    _people_and_issues()
    ana = api.issues(owner="1")["issues"][0]
    api.decide(ana["id"], api.Decision(decision="valid"), _state("Ana Costa"))
    _run(1, _weeks(10), day=5)
    api.decide(ana["id"], api.Decision(decision="fixed", comment="Reran after the portal recovered"), _state("Ana Costa"))
    assert api.issues(owner="1")["counts"]["fixed_recently"] == 1
    assert api.issues(owner="2")["counts"]["fixed_recently"] == 0
    assert api.issues()["counts"]["fixed_recently"] == 1


def test_a_second_decision_on_the_same_issue_is_refused_and_the_same_one_is_harmless(flow_db):
    _people_and_issues()
    issue = api.issues()["issues"][0]["id"]
    api.decide(issue, api.Decision(decision="invalid", comment="Not a problem here"), _state("Ana Costa"))
    again = api.decide(issue, api.Decision(decision="invalid", comment="Someone else's words"), _state("Omar Haddad"))
    assert (again["decided_by"], again["comment"]) == ("Ana Costa", "Not a problem here")
    with pytest.raises(HTTPException) as refused:
        api.decide(issue, api.Decision(decision="valid"), _state("Omar Haddad"))
    assert (refused.value.status_code, refused.value.detail) == (409, "Ana Costa already decided this one. Reload the list.")
    with pytest.raises(HTTPException) as missing:
        api.decide(9999, api.Decision(decision="valid"), _state())
    assert missing.value.status_code == 404


def test_another_computer_gets_the_folder_path_to_copy_and_only_listed_folders_are_answered(flow_db, monkeypatch):
    _people_and_issues()
    issue = api.issues()["issues"][0]
    monkeypatch.setattr(api, "is_local_request", lambda request: False)
    assert api.open_folder(issue["id"], 0, _state()) == {"path": r"D:\Flows\Sales\runs\current", "opened": False}
    with pytest.raises(HTTPException) as refused:
        api.open_folder(issue["id"], 7, _state())
    assert refused.value.status_code == 404

    monkeypatch.setattr(api, "is_local_request", lambda request: True)
    monkeypatch.setattr(api.flow_folder_access, "interactive_session", lambda: True)
    with pytest.raises(HTTPException) as gone:
        api.open_folder(issue["id"], 0, _state())
    assert gone.value.status_code == 409 and gone.value.detail.startswith("This folder is no longer there.")


def test_deleting_a_flow_removes_its_issues(flow_db, monkeypatch):
    monkeypatch.setattr(flows, "launch_local_worker", lambda *a, **k: {"status": "online"})
    site, report = _seed_catalog()
    _mark_discovered(report["id"])
    saved = flows.create_flow(_flow(site["id"], report["id"], classification="production"), _request())
    _run(saved["id"], _weeks(10, w2=10 * KB))
    assert len(_issues()) == 1
    with database.get_db() as db:
        db.execute("UPDATE flows SET enabled=0 WHERE id=?", (saved["id"],))
    flows.delete_flow(saved["id"], flows.FlowDeleteWrite(confirmation=saved["name"]), _request())
    assert _issues() == [] and api.count() == {"open": 0}
    with database.get_db() as db:
        assert db.execute("SELECT COUNT(*) FROM flow_validation_runs WHERE run_id<>0").fetchone()[0] == 0
