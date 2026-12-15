"""Scanner, probe and freshness limits on the Settings page.

Every setting is checked: a saved value is honoured by the code that does the
work. Fixtures are synthetic: files under ``tmp_path`` and a stand-in
PostgreSQL driver. Nothing here reaches a real portal or database.

The daily refresh, update and backup settings, the listeners and the host-only
routes are in ``tests/test_settings_scanner_schedules.py``.
"""
from __future__ import annotations

import os
import sys
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest

from app import config, database, freshness, settings, settings_registry as registry
from app.checks import data_quality
from app.scanner import (
    jobs,
    limits,
    modules,
    notifications,
    pg_deps,
    prober,
)

DUBAI = ZoneInfo("Asia/Dubai")
ENVIRONMENT_NAMES = (
    "DG_SCANNER_STALE_AFTER_SECONDS", "DG_PG_SCAN_STATEMENT_TIMEOUT_SECONDS",
)


@pytest.fixture
def app_db(tmp_path, monkeypatch):
    """A fresh app database for the registry, with no environment overrides."""
    path = tmp_path / "app.db"
    monkeypatch.setattr(database, "DB_PATH", str(path))
    monkeypatch.setattr(settings, "DB_PATH", str(path))
    database.init_db()
    for name in ENVIRONMENT_NAMES:
        monkeypatch.delenv(name, raising=False)
    # The grace is held in memory; start each test from an unread value and
    # give the earlier one back afterwards.
    monkeypatch.setattr(freshness, "_grace", None)
    return path


# --- Declarations ----------------------------------------------------------------

def test_constants_read_from_the_environment_agree_with_the_plain_defaults(app_db):
    # These are read from the environment at import, so compare only when unset there.
    if "DG_PG_SCAN_STATEMENT_TIMEOUT_SECONDS" not in config._STARTING_ENVIRONMENT:
        assert config.PG_SCAN_STATEMENT_TIMEOUT_SECONDS == prober.STATEMENT_TIMEOUT_SECONDS
    if "DG_SCANNER_STALE_AFTER_SECONDS" not in config._STARTING_ENVIRONMENT:
        assert jobs.STALE_AFTER_SECONDS == jobs.DEFAULT_STALE_AFTER_SECONDS


def test_values_set_through_the_old_environment_variables_are_kept(app_db, monkeypatch):
    monkeypatch.setenv("DG_SCANNER_STALE_AFTER_SECONDS", "120")
    monkeypatch.setenv("DG_PG_SCAN_STATEMENT_TIMEOUT_SECONDS", "300")

    assert jobs.stale_after_seconds() == 120
    assert prober.pg_session_limits()[1] == "-c statement_timeout=300000 -c lock_timeout=30000"
    # A value saved on the page then wins over the variable, the default included.
    registry.save({
        "scan.stalled_after_seconds": 600, "probe.statement_timeout_seconds": 180,
    })
    assert jobs.stale_after_seconds() == 600
    assert prober.pg_session_limits()[1] == "-c statement_timeout=180000 -c lock_timeout=30000"


def test_a_setting_that_cannot_be_read_never_stops_the_work(app_db, monkeypatch):
    def broken(_keys):
        raise RuntimeError("settings are unavailable")

    monkeypatch.setattr(registry, "snapshot", broken)

    assert limits.value("scan.stalled_after_seconds", 4) == 4
    assert jobs.stale_after_seconds() == 600
    assert prober.pg_session_limits() == (10, "-c statement_timeout=180000 -c lock_timeout=30000")


# --- When a scan has trouble -------------------------------------------------------

@pytest.fixture
def outlook(app_db, monkeypatch):
    """Record the stalled-scan email instead of handing it to Outlook."""
    from app.routers import email

    sent = []

    def launch(messages, mode, purpose):
        with database.get_db() as db:
            dispatch_id = db.execute(
                """INSERT INTO outlook_dispatches
                       (purpose, task_name, payload_path, receipt_path, status, message_count)
                   VALUES (?, ?, 'payload', 'receipt', 'pending', 1)""",
                (purpose, f"settings-test-{len(sent)}"),
            ).lastrowid
        sent.append(messages[0]["subject"])
        return {"id": int(dispatch_id), "status": "pending"}

    monkeypatch.setattr(email, "launch_outlook_dispatch", launch)
    notifications.save_notification_settings(["ops@example.com"])
    return sent


def test_one_stalled_threshold_drives_the_badges_and_the_email(outlook):
    job_id = jobs.create_job("full_scan")
    run_id = modules.create_module_run("postgres_lineage", scanner_job_id=job_id)
    quiet_since = (datetime.now(timezone.utc) - timedelta(minutes=5)).isoformat(timespec="seconds")
    with database.get_db() as db:
        db.execute("UPDATE scanner_jobs SET heartbeat_at=? WHERE id=?", (quiet_since, job_id))
        db.execute("UPDATE scanner_module_runs SET heartbeat_at=? WHERE id=?", (quiet_since, run_id))

    # Five quiet minutes are inside today's ten.
    job = jobs.get_job(job_id)
    assert (job["is_stale"], job["stale_after_seconds"]) == (False, 600)
    assert modules.get_module_run(run_id)["is_stalled"] is False
    assert notifications.notify_stalled_module_runs()["stalled"] == 0 and outlook == []

    registry.save({"scan.stalled_after_seconds": 120})

    job = jobs.get_job(job_id)
    assert (job["is_stale"], job["display_status"], job["stale_after_seconds"]) == (True, "stale", 120)
    assert [item["is_stale"] for item in jobs.list_jobs()] == [True]
    assert jobs.find_active_job({"full_scan"})["is_stale"] is True
    assert modules.get_module_run(run_id)["display_status"] == "stalled"
    assert [item["is_stalled"] for item in modules.runs_for_job(job_id)] == [True]
    assert [item["is_stalled"] for item in modules.list_module_runs("postgres_lineage")] == [True]
    lineage = next(item for item in modules.module_definitions_with_runs() if item["key"] == "postgres_lineage")
    assert lineage["current_run"]["is_stalled"] is True
    assert notifications.notify_stalled_module_runs()["stalled"] == 1
    assert len(outlook) == 1 and "stalled" in outlook[0].casefold()


# --- Read-only PostgreSQL checks ---------------------------------------------------

@pytest.fixture
def postgres(app_db, monkeypatch):
    """A stand-in driver that records how each read-only session is opened."""
    calls = []

    class Connection:
        def set_session(self, **kwargs):
            calls.append(("session", kwargs))

    def connect(**kwargs):
        calls.append(("connect", kwargs))
        return Connection()

    monkeypatch.setitem(sys.modules, "psycopg2", SimpleNamespace(connect=connect))
    for module in (prober, pg_deps):
        monkeypatch.setattr(module, "PGHOST", "db.internal")
        monkeypatch.setattr(module, "UPLOAD_PGHOST", "upload.internal")
    monkeypatch.setattr(prober, "PGUSER", "reader")
    monkeypatch.setattr(prober, "PGPASSWORD", "not-a-real-password")
    return calls


def _sessions(calls):
    """``(connect_timeout, options)`` of each connection, after proving it is read-only."""
    opened = [kwargs for kind, kwargs in calls if kind == "connect"]
    forced = [kwargs for kind, kwargs in calls if kind == "session"]
    assert forced == [{"readonly": True, "autocommit": True}] * len(opened)
    calls.clear()
    return [(kwargs["connect_timeout"], kwargs["options"]) for kwargs in opened]


def _open_every_probe_session():
    assert prober._get_pg_connection(database="warehouse") is not None
    assert prober._get_flow_pg_connection(database="warehouse") is not None
    assert pg_deps._flow_catalog_connection("warehouse") is not None


def test_probe_sessions_use_the_saved_timeouts_and_stay_read_only(postgres):
    _open_every_probe_session()
    today = "-c statement_timeout=180000 -c lock_timeout=30000"
    assert _sessions(postgres) == [
        (10, today), (10, today), (10, f"{today} -c application_name=Metronome_Lineage"),
    ]

    registry.save({
        "probe.connect_timeout_seconds": 25,
        "probe.lock_timeout_seconds": 5,
        "probe.statement_timeout_seconds": 600,
    })
    _open_every_probe_session()

    saved = "-c statement_timeout=600000 -c lock_timeout=5000"
    assert _sessions(postgres) == [
        (25, saved), (25, saved), (25, f"{saved} -c application_name=Metronome_Lineage"),
    ]


def test_data_quality_checks_open_their_session_with_the_same_limits(postgres, monkeypatch):
    from app.source_identity import postgres_server_identity

    monkeypatch.setattr(data_quality, "PGHOST", "db.internal")
    monkeypatch.setattr(data_quality, "UPLOAD_PGHOST", "")
    registry.save({"probe.statement_timeout_seconds": 45})
    source = {
        "server_name": postgres_server_identity("db.internal", data_quality.PGPORT),
        "database_name": "warehouse", "schema_name": "sales", "relation_name": "orders",
    }

    connection, error = data_quality._postgres_check_connection(source, {})

    assert error is None and connection is not None
    assert _sessions(postgres) == [(10, "-c statement_timeout=45000 -c lock_timeout=30000")]


# --- Freshness and alerts ----------------------------------------------------------

def _daily_rule_due_hours_ago(hours):
    """A daily rule whose latest occurrence fell due ``hours`` ago, in Dubai time."""
    due = datetime.now(DUBAI) - timedelta(hours=hours)
    return {"type": "daily", "time": due.strftime("%H:%M"), "days": [], "day": None, "timezone": "Asia/Dubai"}


def test_grace_after_a_scheduled_time_follows_the_setting(app_db):
    # Due 30 hours ago and again 6 hours ago; the last data is 40 hours old.
    rule = _daily_rule_due_hours_ago(30)
    last_data = datetime.now(timezone.utc) - timedelta(hours=40)
    flow = {
        "schedule_type": "daily", "schedule_time": rule["time"], "schedule_days": "[]", "schedule_day": None,
        "enabled": 1, "freshness_effective_from_at": None, "last_execution_success_at": last_data.isoformat(),
    }

    # Today's 24 hours: the run due 30 hours ago is past its grace and was missed.
    assert freshness.grace_period() == timedelta(hours=24)
    assert prober._compute_status_for_rule(last_data.isoformat(), rule) == "outdated"
    assert freshness.flow_freshness(flow)[1]["status"] == "overdue"

    registry.save({"freshness.grace_hours": 48})  # applied at once, no restart

    # Now only the run due 54 hours ago is past its grace, and the data is newer.
    assert freshness.grace_period() == timedelta(hours=48)
    assert prober._compute_status_for_rule(last_data.isoformat(), rule) == "fresh"
    assert freshness.flow_freshness(flow)[1]["status"] == "healthy"

    registry.save({"freshness.grace_hours": None})
    assert prober._compute_status_for_rule(last_data.isoformat(), rule) == "outdated"


def _file_source(db, source_id, path, *, age_days):
    path.write_text("id\n1\n2\n", encoding="utf-8")
    modified = (datetime.now(timezone.utc) - timedelta(days=age_days)).timestamp()
    os.utime(path, (modified, modified))
    db.execute(
        """INSERT INTO sources (id, name, type, connection_info, discovered_by, archived,
                                freshness_mode, freshness_rule_type, custom_fresh_days)
           VALUES (?, ?, 'csv', ?, 'test', 0, 'manual', 'custom', 1)""",
        (source_id, str(path), str(path)),
    )


def _probe(monkeypatch):
    monkeypatch.setattr(prober, "PGHOST", "")
    monkeypatch.setattr(prober, "UPLOAD_PGHOST", "")
    monkeypatch.setattr(data_quality, "run_quality_checks", lambda: {})
    return prober.run_probe()


def _freshness_alerts():
    with database.get_db() as db:
        return [
            (row["source_id"], row["severity"], row["resolution_status"])
            for row in db.execute(
                """SELECT source_id, severity, resolution_status FROM alerts
                    WHERE message LIKE 'Source data is outside freshness rule%' ORDER BY id"""
            )
        ]


def test_alert_level_for_an_outdated_source_follows_the_setting(app_db, tmp_path, monkeypatch):
    with database.get_db() as db:
        _file_source(db, 1, tmp_path / "orders.csv", age_days=10)

    _probe(monkeypatch)
    assert _freshness_alerts() == [(1, "critical", None)]  # today's level

    registry.save({"freshness.alert_severity": "warning"})
    with database.get_db() as db:
        _file_source(db, 2, tmp_path / "returns.csv", age_days=10)
    _probe(monkeypatch)

    # The new alert has the saved level; the open one keeps its own and is not raised twice.
    assert _freshness_alerts() == [(1, "critical", None), (2, "warning", None)]

    # Once the files are current again, alerts of either level close.
    for name in ("orders.csv", "returns.csv"):
        os.utime(tmp_path / name)
    _probe(monkeypatch)
    assert _freshness_alerts() == [(1, "critical", "resolved"), (2, "warning", "resolved")]


def test_freshness_history_is_kept_for_the_saved_number_of_days(app_db, tmp_path, monkeypatch):
    now = datetime.now(timezone.utc)

    def history():
        with database.get_db() as db:
            rows = db.execute("SELECT probed_at FROM source_probes WHERE source_id=1 ORDER BY probed_at")
            return [round((now - datetime.fromisoformat(row["probed_at"])).total_seconds() / 86400) for row in rows]

    with database.get_db() as db:
        _file_source(db, 1, tmp_path / "orders.csv", age_days=0)
        for age in (100, 40, 10):
            db.execute(
                """INSERT INTO source_probes (source_id, probed_at, last_data_at, row_count, status)
                   VALUES (1, ?, ?, 2, 'fresh')""",
                ((now - timedelta(days=age)).isoformat(), (now - timedelta(days=age)).isoformat()),
            )

    _probe(monkeypatch)
    assert history() == [40, 10, 0]  # today's ninety days

    registry.save({"freshness.probe_history_days": 30})
    _probe(monkeypatch)
    assert history() == [10, 0, 0]
