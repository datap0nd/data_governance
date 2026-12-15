"""Shared controls for scanner refresh work.

The app runs scanner work from HTTP request threads and APScheduler threads.
SQLite rows can outlive those threads after a restart, so this module keeps a
small in-process cancellation generation and also clears stale DB state.
"""

from __future__ import annotations

import logging
import threading
from datetime import datetime, timezone

from app.database import get_db

logger = logging.getLogger(__name__)

_CANCEL_LOCK = threading.Lock()
_CANCEL_GENERATION = 0


class ScannerWorkCancelled(RuntimeError):
    """Raised when older scanner work should stop because newer work started."""


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def current_cancel_generation() -> int:
    with _CANCEL_LOCK:
        return _CANCEL_GENERATION


def request_stop_existing_work(
    reason: str, *, exclude_scanner_job_id: int | None = None
) -> dict:
    """Signal in-process work to stop without preempting atomic finalization.

    Active scan runners observe the generation change and write their terminal
    counters, components, log, and stopped status together. Truly orphaned rows
    are recovered during application startup.
    """
    global _CANCEL_GENERATION
    now = _now_iso()
    log_note = f"STOPPED: {reason}"
    result = {
        "status": "stopped",
        "generation": None,
        "scan_runs_stopped": 0,
        "scanner_jobs_stopped": 0,
        "module_runs_stopped": 0,
        "probe_runs_stopped": 0,
    }
    with _CANCEL_LOCK:
        _CANCEL_GENERATION += 1
        result["generation"] = _CANCEL_GENERATION

    try:
        from app.scanner.jobs import stop_active_jobs

        result["scanner_jobs_stopped"] = stop_active_jobs(
            reason,
            finished_at=now,
            exclude_job_id=exclude_scanner_job_id,
        )
        with get_db() as db:
            scan_row = db.execute(
                """SELECT COUNT(*) AS count FROM scan_runs
                   WHERE LOWER(COALESCE(status, '')) = 'running'"""
            ).fetchone()
            result["scan_runs_stopped"] = int(scan_row["count"] or 0)

            probe_cursor = db.execute(
                """UPDATE probe_runs
                   SET finished_at = ?,
                       status = 'stopped',
                       log = CASE
                           WHEN log IS NULL OR TRIM(log) = '' THEN ?
                           ELSE log || char(10) || ?
                       END
                   WHERE LOWER(COALESCE(status, '')) = 'running'""",
                (now, log_note, log_note),
            )
            result["probe_runs_stopped"] = probe_cursor.rowcount if probe_cursor.rowcount != -1 else 0

            exclusion = " AND scanner_job_id != ?" if exclude_scanner_job_id is not None else ""
            module_cursor = db.execute(
                f"""UPDATE scanner_module_runs
                       SET finished_at=?, heartbeat_at=?, status='stopped',
                           summary=COALESCE(summary, ?)
                     WHERE status IN ('queued','running'){exclusion}""",
                (
                    (now, now, log_note, int(exclude_scanner_job_id))
                    if exclude_scanner_job_id is not None
                    else (now, now, log_note)
                ),
            )
            result["module_runs_stopped"] = (
                module_cursor.rowcount if module_cursor.rowcount != -1 else 0
            )

    except Exception:
        logger.exception("Could not mark existing scanner work as stopped")
        result["status"] = "partial"

    return result


def assert_not_cancelled(generation: int | None, label: str = "Scanner work") -> None:
    if generation is None:
        return
    if current_cancel_generation() != generation:
        raise ScannerWorkCancelled(f"{label} stopped because newer refresh work started.")


def stop_scanner_work(
    reason: str = "Stop requested by user.",
    *,
    exclude_scanner_job_id: int | None = None,
) -> dict:
    """Stop running scanner work and say how much was stopped."""
    scanner_stop = request_stop_existing_work(
        reason, exclude_scanner_job_id=exclude_scanner_job_id
    )
    stopped = (
        scanner_stop.get("scanner_jobs_stopped", 0)
        + scanner_stop.get("scan_runs_stopped", 0)
        + scanner_stop.get("probe_runs_stopped", 0)
    )
    return {
        "status": "stopped" if stopped else "idle",
        "message": (
            f"Stop requested: {stopped} scanner item(s) stopped."
            if stopped else "No running scanner work was found."
        ),
        "scanner": scanner_stop,
    }
