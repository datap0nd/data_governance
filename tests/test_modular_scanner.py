import tempfile
from datetime import datetime, timedelta, timezone

from app import database
from app.routers import scanner
from app.scanner import jobs, modules, notifications


def _fresh_database(monkeypatch):
    temp_dir = tempfile.TemporaryDirectory()
    monkeypatch.setattr(database, "DB_PATH", f"{temp_dir.name}/modular-scanner.db")
    from app import settings
    monkeypatch.setattr(settings, "DB_PATH", database.DB_PATH)
    database.init_db()
    return temp_dir


def test_module_runs_are_redacted_and_recovered(monkeypatch):
    temp_dir = _fresh_database(monkeypatch)
    try:
        job_id = jobs.create_job("governance")
        run_id = modules.create_module_run("governance", scanner_job_id=job_id)
        modules.finish_module_run(
            run_id,
            status="failed",
            summary="password=topsecret failed",
            details={"status": "failed", "error": "token=topsecret"},
            log="postgresql://admin:topsecret@db/catalog",
        )
        stored = modules.get_module_run(run_id)
        assert "topsecret" not in str(stored)
        assert stored["status"] == "failed"
        assert stored["details"]["diagnostic"] == {
            "facts": {},
            "health_impact": "error",
            "operator_summary": (
                "Governance failed; review the Metronome server log for this run."
            ),
            "reason_code": "module_execution_failed",
            "remediation": [
                "Review the Metronome server log for the module run and rerun after correcting the underlying issue."
            ],
        }
        assert "topsecret" not in stored["summary"]

        interrupted = modules.create_module_run("source_freshness", scanner_job_id=job_id)
        assert modules.recover_interrupted_module_runs() == 1
        assert modules.get_module_run(interrupted)["status"] == "stopped"
    finally:
        temp_dir.cleanup()


def test_module_details_are_bounded_without_losing_diagnostic(monkeypatch):
    temp_dir = _fresh_database(monkeypatch)
    try:
        job_id = jobs.create_job("governance")
        run_id = modules.create_module_run("governance", scanner_job_id=job_id)
        modules.finish_module_run(
            run_id,
            status="completed_with_warnings",
            summary="Lineage needs attention.",
            details={"status": "completed_with_warnings", "log": "detail\n" * 10000},
            log="line\n" * 10000,
        )
        stored = modules.get_module_run(run_id)
        with database.get_db() as db:
            raw = db.execute(
                "SELECT details_json, log FROM scanner_module_runs WHERE id=?", (run_id,)
            ).fetchone()
        assert len(raw["details_json"]) <= modules.MAX_DETAILS_CHARS
        assert len(raw["log"]) <= modules.MAX_LOG_CHARS
        assert stored["details"]["diagnostic"]["operator_summary"] == (
            "Lineage needs attention."
        )
    finally:
        temp_dir.cleanup()


def test_classified_diagnostic_survives_failed_payload_redaction(monkeypatch):
    temp_dir = _fresh_database(monkeypatch)
    try:
        job_id = jobs.create_job("postgres_schedules")
        run_id = modules.create_module_run("postgres_schedules", scanner_job_id=job_id)
        modules.finish_module_run(
            run_id,
            status="failed",
            summary="raw driver failure",
            details={
                "status": "failed",
                "error": "password=topsecret",
                "diagnostic": {
                    "health_impact": "error",
                    "reason_code": "pg_cron_permission_denied",
                    "operator_summary": "The scanner account cannot read cron.job.",
                    "remediation": ["Grant SELECT on cron.job."],
                    "facts": {"governed_mvs": 2, "unsafe": "discard me"},
                },
            },
        )
        stored = modules.get_module_run(run_id)
        assert stored["summary"] == "The scanner account cannot read cron.job."
        assert stored["details"]["error"] == "Redacted; review server logs."
        assert stored["details"]["diagnostic"]["reason_code"] == "pg_cron_permission_denied"
        assert stored["details"]["diagnostic"]["facts"] == {"governed_mvs": 2}
        assert "topsecret" not in str(stored)
    finally:
        temp_dir.cleanup()


def test_notification_recipients_normalize_and_disable(monkeypatch):
    temp_dir = _fresh_database(monkeypatch)
    try:
        saved = notifications.save_notification_settings(
            [" Admin@example.com ", "admin@EXAMPLE.com", "ops@example.com"]
        )
        assert saved == {
            "recipients": ["Admin@example.com", "ops@example.com"],
            "enabled": True,
        }
        assert notifications.save_notification_settings([])["enabled"] is False
    finally:
        temp_dir.cleanup()


def test_stalled_notification_is_queued_once_and_reconciled(monkeypatch):
    from app.routers import email

    temp_dir = _fresh_database(monkeypatch)
    try:
        notifications.save_notification_settings(["ops@example.com"])
        job_id = jobs.create_job("source_freshness")
        run_id = modules.create_module_run("source_freshness", scanner_job_id=job_id)
        old = (datetime.now(timezone.utc) - timedelta(minutes=11)).isoformat()
        with database.get_db() as db:
            db.execute(
                "UPDATE scanner_module_runs SET heartbeat_at=? WHERE id=?", (old, run_id)
            )

        def launch(messages, mode, purpose):
            with database.get_db() as db:
                cursor = db.execute(
                    """INSERT INTO outlook_dispatches
                           (purpose, task_name, payload_path, receipt_path, status, message_count)
                       VALUES (?, 'scanner-test', 'payload', 'receipt', 'pending', 1)""",
                    (purpose,),
                )
                dispatch_id = int(cursor.lastrowid)
            assert messages[0]["to"] == "ops@example.com"
            assert mode == "send"
            return {"id": dispatch_id, "status": "pending"}

        monkeypatch.setattr(email, "launch_outlook_dispatch", launch)

        first = notifications.notify_stalled_module_runs()
        second = notifications.notify_stalled_module_runs()
        assert first["stalled"] == 1
        assert second["stalled"] == 0
        stored = modules.get_module_run(run_id)
        assert stored["notification_status"] == "pending"
        modules.reconcile_notification_dispatch(
            stored["notification_dispatch_id"], "submitted", None
        )
        assert modules.get_module_run(run_id)["notification_status"] == "submitted"
    finally:
        temp_dir.cleanup()


def test_all_seven_modules_have_standalone_workers():
    assert set(scanner._MODULE_WORKERS) == set(modules.MODULES_BY_KEY)
