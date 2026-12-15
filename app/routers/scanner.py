import logging
import subprocess
import sys
import threading
from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel
from app.config import DB_PATH, PGHOST, PGDATABASE, PGUSER
from app import html_report_sources
from app.database import get_db
from app.local_access import require_app_access
from app.routers.people import require_host
from app.scanner.control import ScannerWorkCancelled, assert_not_cancelled
from app.scanner.control import current_cancel_generation, stop_scanner_work
from app.scanner import jobs as scanner_jobs
from app.scanner.runner import run_scan
from app.scanner.prober import run_probe
from app.models import ScanRunOut
from app.scanner.lifecycle import parse_components, redact_component_payload
from app.scanner.lifecycle import (
    component_result,
    normalize_scan_status,
)
from app.scanner import modules as scanner_modules
from app.scanner import notifications as scanner_notifications

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/scanner", tags=["scanner"])

_job_executor: ThreadPoolExecutor | None = None
_job_futures: dict[int, Future] = {}
_job_future_lock = threading.Lock()


def _executor() -> ThreadPoolExecutor:
    global _job_executor
    with _job_future_lock:
        if _job_executor is None:
            # Scanner mutations are deliberately serialized. A focused lineage
            # recheck and a full scan must never reconcile the catalog at once.
            _job_executor = ThreadPoolExecutor(
                max_workers=1, thread_name_prefix="scanner-operation"
            )
        return _job_executor


def _submit_job(job_id: int, worker, *args) -> None:
    def guarded_worker():
        try:
            result = worker(int(job_id), *args)
        except Exception as exc:
            # This is a last-resort durability boundary. Individual workers
            # retain their richer failure messages, but a crash before their
            # try/except (for example while marking the row running) must not
            # leave Scanner permanently blocked by a phantom active job.
            scanner_jobs.finish_job(
                job_id,
                status="failed",
                result={
                    "status": "failed",
                    "error_type": type(exc).__name__,
                },
                message="Scanner worker crashed before it recorded a terminal result.",
            )
            raise
        current = scanner_jobs.get_job(job_id)
        if current is not None and current.get("active"):
            scanner_jobs.finish_job(
                job_id,
                status="failed",
                result={"status": "failed", "error_type": "IncompleteWorkerExit"},
                message="Scanner worker exited without recording a terminal result.",
            )
        return result

    try:
        future = _executor().submit(guarded_worker)
    except Exception as exc:
        scanner_jobs.finish_job(
            job_id,
            status="failed",
            result={"status": "failed", "error_type": type(exc).__name__},
            message="Scanner worker could not be started.",
        )
        raise
    with _job_future_lock:
        _job_futures[int(job_id)] = future

    def forget(done: Future) -> None:
        try:
            done.result()
        except Exception:
            logger.exception("Scanner background job %s crashed", job_id)
        finally:
            with _job_future_lock:
                _job_futures.pop(int(job_id), None)

    future.add_done_callback(forget)


def _cancel_queued_jobs() -> None:
    # Future.cancel() may invoke callbacks synchronously. Copy under the lock,
    # then cancel outside it so the callback can safely remove its registry row.
    with _job_future_lock:
        futures = list(_job_futures.values())
    for future in futures:
        future.cancel()


def shutdown_scanner_executor() -> None:
    global _job_executor
    _cancel_queued_jobs()
    with _job_future_lock:
        executor = _job_executor
        _job_executor = None
    if executor is not None:
        executor.shutdown(wait=False, cancel_futures=True)


def _execute_full_scan_job(job_id: int, generation: int | None, stop_result: dict | None = None) -> dict:
    """Run the full scan for a pre-reserved durable job."""
    scanner_jobs.mark_running(
        job_id,
        current_step="Starting the scan",
        message="Starting PostgreSQL lineage, schedules and the freshness probe.",
    )
    try:
        scan_result = run_scan(
            cancel_generation=generation,
            run_followup_probe=True,
            operation_id=job_id,
        )
        scanner_notifications.notify_full_refresh_failures(job_id)
        return scan_result
    except ScannerWorkCancelled as exc:
        scanner_jobs.finish_job(
            job_id,
            status="stopped",
            result={"status": "stopped", "message": str(exc)},
            message=str(exc),
        )
        return {"status": "stopped", "message": str(exc)}
    except Exception as exc:
        logger.exception("Background full scan failed")
        scanner_jobs.finish_job(
            job_id,
            status="failed",
            result={"status": "failed", "error": str(exc)},
            message="Full scan failed; review server logs.",
        )
        scanner_notifications.notify_full_refresh_failures(job_id)
        return redact_component_payload({"status": "failed", "error": str(exc)})


def _execute_probe_job(job_id: int, generation: int | None) -> None:
    module_run_id = scanner_modules.create_module_run(
        "source_freshness", scanner_job_id=job_id
    )
    scanner_jobs.mark_running(
        job_id,
        current_step="Probing source freshness",
        message="Checking file and PostgreSQL sources.",
    )
    try:
        result = run_probe(cancel_generation=generation, operation_id=job_id)
        scanner_modules.finish_module_run(
            module_run_id,
            status=result.get("status") or "completed",
            summary=result.get("message") or "Source freshness checked.",
            details=result,
            log=result.get("log"),
        )
        scanner_jobs.finish_job(job_id, status=result.get("status") or "completed", result=result)
        scanner_notifications.notify_standalone_failure(module_run_id)
    except ScannerWorkCancelled as exc:
        scanner_modules.finish_module_run(
            module_run_id, status="stopped", summary=str(exc),
            details={"status": "stopped", "message": str(exc)},
        )
        scanner_jobs.finish_job(
            job_id,
            status="stopped",
            result={"status": "stopped", "message": str(exc)},
            message=str(exc),
        )
    except Exception as exc:
        logger.exception("Background source probe failed")
        scanner_modules.finish_module_run(
            module_run_id, status="failed", summary="Source freshness probe failed.",
            details={"status": "failed", "error": str(exc)},
        )
        scanner_jobs.finish_job(
            job_id,
            status="failed",
            result={"status": "failed", "error": str(exc)},
            message="Source probe failed; review server logs.",
        )
        scanner_notifications.notify_standalone_failure(module_run_id)


def _execute_postgres_cron_job(job_id: int, generation: int | None) -> None:
    from app.scanner.pg_cron import scan_pg_cron

    module_run_id = scanner_modules.create_module_run(
        "postgres_schedules", scanner_job_id=job_id
    )
    scanner_jobs.mark_running(
        job_id,
        current_step="Reading PostgreSQL schedules",
        message="Checking pg_cron materialized-view refresh schedules.",
    )
    try:
        assert_not_cancelled(generation, "PostgreSQL schedule scan")
        result = scan_pg_cron()
        assert_not_cancelled(generation, "PostgreSQL schedule scan")
        scanner_modules.finish_module_run(
            module_run_id,
            status=result.get("status") or "completed",
            summary=result.get("message") or "PostgreSQL schedules checked.",
            details=result,
            log=result.get("log"),
        )
        scanner_jobs.finish_job(
            job_id,
            status=result.get("status") or "completed",
            result=result,
        )
        scanner_notifications.notify_standalone_failure(module_run_id)
    except ScannerWorkCancelled as exc:
        scanner_modules.finish_module_run(
            module_run_id, status="stopped", summary=str(exc),
            details={"status": "stopped", "message": str(exc)},
        )
        scanner_jobs.finish_job(
            job_id,
            status="stopped",
            result={"status": "stopped", "message": str(exc)},
            message=str(exc),
        )
    except Exception as exc:
        logger.exception("Background PostgreSQL schedule scan failed")
        scanner_modules.finish_module_run(
            module_run_id, status="failed", summary="PostgreSQL schedule scan failed.",
            details={"status": "failed", "error": str(exc)},
        )
        scanner_jobs.finish_job(
            job_id,
            status="failed",
            result={"status": "failed", "error": str(exc)},
            message="PostgreSQL schedule scan failed; review server logs.",
        )
        scanner_notifications.notify_standalone_failure(module_run_id)


def _execute_postgres_lineage_job(job_id: int, generation: int | None) -> None:
    from app.scanner.pg_deps import scan_pg_dependencies

    job = scanner_jobs.get_job(job_id) or {}
    context = job.get("context") if isinstance(job.get("context"), dict) else {}
    report_id = context.get("report_id")
    try:
        report_id = int(report_id) if report_id is not None else None
    except (TypeError, ValueError):
        report_id = None
    module_run_id = scanner_modules.create_module_run(
        "postgres_lineage", scanner_job_id=job_id,
        details={"report_id": report_id} if report_id is not None else None,
    )
    scanner_jobs.mark_running(
        job_id,
        current_step="Preparing PostgreSQL lineage recheck",
        message=(
            f"Repairing report #{report_id}'s source identity before catalog discovery."
            if report_id is not None
            else "Resolving the databases required by reports and Flow targets."
        ),
    )
    try:
        # Names an HTML report's repository reads are confirmed first, so the
        # catalog scan below finds their views and tables already linked.
        html_sources = html_report_sources.reconcile_quietly(report_id)
        result = scan_pg_dependencies(
            report_id=report_id,
            operation_id=job_id,
            cancel_generation=generation,
        )
        if isinstance(result, dict) and html_sources is not None:
            result["html_report_sources"] = html_sources
        scanner_modules.finish_module_run(
            module_run_id,
            status=result.get("status") or "completed",
            summary=result.get("message") or "PostgreSQL lineage refreshed.",
            details=result,
            log=result.get("log") or result.get("query_change_log"),
        )
        scanner_jobs.finish_job(job_id, status=result.get("status") or "completed", result=result)
        scanner_notifications.notify_standalone_failure(module_run_id)
    except ScannerWorkCancelled as exc:
        scanner_modules.finish_module_run(
            module_run_id, status="stopped", summary=str(exc),
            details={"status": "stopped", "message": str(exc)},
        )
        scanner_jobs.finish_job(
            job_id, status="stopped",
            result={"status": "stopped", "message": str(exc)}, message=str(exc),
        )
    except Exception as exc:
        logger.exception("Background PostgreSQL lineage recheck failed")
        scanner_modules.finish_module_run(
            module_run_id, status="failed", summary="PostgreSQL lineage scan failed.",
            details={"status": "failed", "error": str(exc)},
        )
        scanner_jobs.finish_job(
            job_id, status="failed",
            result={"status": "failed", "error": str(exc)},
            message="PostgreSQL lineage recheck failed; review server logs.",
        )
        scanner_notifications.notify_standalone_failure(module_run_id)


def _execute_pipeline_insights_module_job(
    job_id: int, generation: int | None, module_key: str
) -> dict:
    from app.scanner.pipeline_insights import (
        run_pipeline_explanations,
        run_relation_samples,
    )

    runners = {
        "relation_samples": run_relation_samples,
        "pipeline_explanations": run_pipeline_explanations,
    }
    runner = runners[module_key]
    module_run_id = scanner_modules.create_module_run(
        module_key, scanner_job_id=job_id
    )
    definition = scanner_modules.MODULES_BY_KEY[module_key]
    scanner_jobs.mark_running(
        job_id,
        current_step=f"Running {definition['label']}",
        message=definition["description"],
    )
    try:
        result = runner(operation_id=job_id, cancel_generation=generation)
        scanner_modules.finish_module_run(
            module_run_id,
            status=result.get("status") or "failed",
            summary=result.get("message") or f"{definition['label']} finished.",
            details=result,
        )
        scanner_jobs.finish_job(
            job_id,
            status=result.get("status") or "failed",
            result=result,
            message=result.get("message"),
        )
        if result.get("status") not in {"completed", "not_requested", "skipped"}:
            scanner_notifications.notify_standalone_failure(module_run_id)
        return result
    except ScannerWorkCancelled as exc:
        scanner_modules.finish_module_run(
            module_run_id, status="stopped", summary=str(exc),
            details={"status": "stopped", "message": str(exc)},
        )
        scanner_jobs.finish_job(
            job_id, status="stopped",
            result={"status": "stopped", "message": str(exc)}, message=str(exc),
        )
        return {"status": "stopped", "message": str(exc)}
    except Exception as exc:
        logger.exception("%s module failed", definition["label"])
        scanner_modules.finish_module_run(
            module_run_id, status="failed",
            summary=f"{definition['label']} failed.",
            details={"status": "failed", "error": str(exc)},
        )
        scanner_jobs.finish_job(
            job_id, status="failed",
            result={"status": "failed", "error": str(exc)},
            message=f"{definition['label']} failed; review server logs.",
        )
        scanner_notifications.notify_standalone_failure(module_run_id)
        return {"status": "failed", "error": str(exc)}


def _execute_relation_samples_job(job_id: int, generation: int | None) -> dict:
    return _execute_pipeline_insights_module_job(
        job_id, generation, "relation_samples"
    )


def _execute_pipeline_explanations_job(job_id: int, generation: int | None) -> dict:
    return _execute_pipeline_insights_module_job(
        job_id, generation, "pipeline_explanations"
    )


def _execute_weekly_pipeline_insights_job(
    job_id: int, generation: int | None, module_keys: tuple[str, ...]
) -> dict:
    from app.scanner.pipeline_insights import (
        run_pipeline_explanations,
        run_relation_samples,
    )

    runners = {
        "relation_samples": run_relation_samples,
        "pipeline_explanations": run_pipeline_explanations,
    }
    results = {}
    try:
        scanner_jobs.mark_running(
            job_id,
            current_step="Starting weekly Pipeline Insights",
            message="Running scheduled relation samples before Pipeline explanations.",
        )
        for module_key in module_keys:
            assert_not_cancelled(generation, "Weekly Pipeline Insights")
            definition = scanner_modules.MODULES_BY_KEY[module_key]
            module_run_id = scanner_modules.create_module_run(
                module_key, scanner_job_id=job_id, trigger_source="scheduled"
            )
            scanner_jobs.heartbeat(
                job_id,
                current_step=f"Running {definition['label']}",
                message=definition["description"],
            )
            try:
                result = runners[module_key](
                    operation_id=job_id, cancel_generation=generation
                )
            except ScannerWorkCancelled:
                scanner_modules.finish_module_run(
                    module_run_id, status="stopped",
                    summary="Weekly Pipeline Insights was stopped.",
                    details={"status": "stopped"},
                )
                raise
            except Exception as exc:
                logger.exception("Scheduled %s failed", definition["label"])
                result = {"status": "failed", "error": str(exc),
                          "message": f"{definition['label']} failed."}
            scanner_modules.finish_module_run(
                module_run_id,
                status=result.get("status") or "failed",
                summary=result.get("message") or f"{definition['label']} finished.",
                details=result,
            )
            results[module_key] = result
            if result.get("status") not in {"completed", "not_requested", "skipped"}:
                scanner_notifications.notify_standalone_failure(module_run_id)

        statuses = {str(item.get("status")) for item in results.values()}
        if "failed" in statuses:
            status = "failed" if all(value == "failed" for value in statuses) else "completed_with_warnings"
        elif "completed_with_warnings" in statuses:
            status = "completed_with_warnings"
        else:
            status = "completed"
        result = {"status": status, "modules": results,
                  "message": "Weekly Pipeline Insights finished."}
        scanner_jobs.finish_job(job_id, status=status, result=result)
        return result
    except ScannerWorkCancelled as exc:
        scanner_jobs.finish_job(
            job_id, status="stopped",
            result={"status": "stopped", "message": str(exc)}, message=str(exc),
        )
        return {"status": "stopped", "message": str(exc)}


def _run_governance_subscans() -> dict:
    results = {}
    try:
        from app.routers.schedules import run_schedule_discrepancy_scan
        results["schedule_discrepancies"] = run_schedule_discrepancy_scan(persist=True)
    except Exception as exc:
        results["schedule_discrepancies"] = {"status": "failed", "error": str(exc)}
    try:
        from app.routers.documentation import sync_documentation_completeness_actions
        results["documentation"] = sync_documentation_completeness_actions()
    except Exception as exc:
        results["documentation"] = {"status": "failed", "error": str(exc)}
    normalized = {
        name: component_result(value if isinstance(value, dict) else {"status": "completed", "result": value})
        for name, value in results.items()
    }
    failed = [
        name for name, value in normalized.items()
        if normalize_scan_status(value.get("status")) == "failed"
    ]
    return {
        "status": "failed" if failed else "completed",
        "failed_subscans": failed,
        **normalized,
    }


def _execute_governance_job(job_id: int, generation: int | None) -> None:
    module_run_id = scanner_modules.create_module_run(
        "governance", scanner_job_id=job_id
    )
    scanner_jobs.mark_running(
        job_id, current_step="Evaluating governance checks",
        message="Running schedule and documentation checks.",
    )
    try:
        assert_not_cancelled(generation, "Governance checks")
        result = _run_governance_subscans()
        assert_not_cancelled(generation, "Governance checks")
        failed = result.get("failed_subscans") or []
        summary = (
            "Failed sub-checks: " + ", ".join(failed)
            if failed else "Governance checks completed."
        )
        scanner_modules.finish_module_run(
            module_run_id, status=result["status"], summary=summary,
            details=result,
            log="\n".join(
                f"{name}: {result.get(name, {}).get('status', 'unknown')}"
                for name in ("schedule_discrepancies", "documentation")
            ),
        )
        scanner_jobs.finish_job(job_id, status=result["status"], result=result, message=summary)
        scanner_notifications.notify_standalone_failure(module_run_id)
    except ScannerWorkCancelled as exc:
        scanner_modules.finish_module_run(
            module_run_id, status="stopped", summary=str(exc),
            details={"status": "stopped", "message": str(exc)},
        )
        scanner_jobs.finish_job(job_id, status="stopped", result={"status": "stopped", "message": str(exc)})
    except Exception as exc:
        logger.exception("Governance module failed")
        scanner_modules.finish_module_run(
            module_run_id, status="failed", summary="Governance checks failed.",
            details={"status": "failed", "error": str(exc)},
        )
        scanner_jobs.finish_job(job_id, status="failed", result={"status": "failed", "error": str(exc)})
        scanner_notifications.notify_standalone_failure(module_run_id)


def _require_scan_access(request: Request):
    """Compatibility hook for scan actions that used to require elevated access."""
    require_app_access(request)


@router.post("/run")
def do_scan(request: Request):
    """Compatibility alias for the durable, non-blocking full-scan job."""
    return start_full_scan_job(request)


@router.post("/probe")
def do_probe(request: Request):
    """Compatibility alias for the durable, non-blocking source-probe job."""
    return start_probe_job(request)


def _job_start_response(job: dict, *, accepted: bool, reused: bool, message: str) -> dict:
    return {
        "accepted": accepted,
        "reused": reused,
        "message": message,
        "job": job,
        "job_id": job["id"],
        "status": job["status"],
    }


@router.get("/jobs")
def list_scanner_jobs(limit: int = 30):
    """Return authoritative current/recent scanner work with stale health."""
    return scanner_jobs.list_jobs(limit=limit)


@router.get("/jobs/{job_id}")
def get_scanner_job(job_id: int):
    job = scanner_jobs.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Scanner job not found")
    return job


def _legacy_module_run(module_key: str) -> dict | None:
    definition = scanner_modules.MODULES_BY_KEY[module_key]
    component_key = definition.get("legacy_component")
    if not component_key:
        return None
    with get_db() as db:
        rows = db.execute(
            """SELECT * FROM scan_runs
                WHERE components_json IS NOT NULL
                ORDER BY id DESC LIMIT 30"""
        ).fetchall()
    for row in rows:
        components = parse_components(row["components_json"]) or {}
        component = components.get(component_key)
        if not isinstance(component, dict):
            continue
        return {
            "id": f"legacy-scan-{row['id']}-{module_key}",
            "module_key": module_key,
            "status": normalize_scan_status(component.get("status")),
            "display_status": normalize_scan_status(component.get("status")),
            "summary": component.get("message"),
            "details": component,
            "log": row["log"],
            "trigger_source": "legacy",
            "started_at": row["started_at"],
            "finished_at": row["finished_at"],
            "active": False,
            "legacy": True,
        }
    return None


@router.get("/modules")
def list_scanner_modules():
    result = scanner_modules.module_definitions_with_runs()
    for item in result:
        if item.get("last_run") is None:
            item["last_run"] = _legacy_module_run(item["key"])
    active = next((job for job in scanner_jobs.list_jobs(limit=10) if job.get("active")), None)
    return {"modules": result, "active_job": active}


@router.get("/modules/{module_key}/runs")
def list_scanner_module_runs(module_key: str, limit: int = 20):
    if module_key not in scanner_modules.MODULES_BY_KEY:
        raise HTTPException(status_code=404, detail="Scanner module not found")
    return scanner_modules.list_module_runs(module_key, limit=limit)


@router.get("/module-runs/{module_run_id}")
def get_scanner_module_run(module_run_id: int):
    result = scanner_modules.get_module_run(module_run_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Scanner module run not found")
    return result


_MODULE_WORKERS = {
    "postgres_lineage": _execute_postgres_lineage_job,
    "postgres_schedules": _execute_postgres_cron_job,
    "source_freshness": _execute_probe_job,
    "governance": _execute_governance_job,
    "relation_samples": _execute_relation_samples_job,
    "pipeline_explanations": _execute_pipeline_explanations_job,
}


@router.post("/modules/{module_key}/runs")
def start_scanner_module_run(module_key: str, request: Request):
    _require_scan_access(request)
    worker = _MODULE_WORKERS.get(module_key)
    if worker is None:
        raise HTTPException(status_code=404, detail="Scanner module not found")
    definition = scanner_modules.MODULES_BY_KEY[module_key]
    job, created = scanner_jobs.reserve_job(
        module_key,
        trigger_source="manual",
        current_step="Queued",
        message=f"{definition['label']} accepted and waiting for its worker.",
        context={"module_key": module_key},
    )
    if not created:
        return _job_start_response(
            job,
            accepted=False,
            reused=job.get("job_type") == module_key,
            message="Another scanner module is active; wait for it or stop it first.",
        )
    job_id = int(job["id"])
    stop_result = stop_scanner_work(
        f"New {definition['label']} run started.",
        exclude_scanner_job_id=job_id,
    )
    _cancel_queued_jobs()
    generation = (stop_result.get("scanner") or {}).get("generation")
    _submit_job(job_id, worker, generation)
    return _job_start_response(
        scanner_jobs.get_job(job_id),
        accepted=True,
        reused=False,
        message=f"{definition['label']} started. Progress is available on the Scanner page.",
    )


class ScannerNotificationSettingsRequest(BaseModel):
    recipients: list[str]


@router.get("/notification-settings")
def get_scanner_notification_settings():
    return scanner_notifications.get_notification_settings()


@router.put("/notification-settings")
def update_scanner_notification_settings(
    body: ScannerNotificationSettingsRequest,
    request: Request,
):
    require_host(request, "Only the host PC can change who is told about failed scans.")
    try:
        result = scanner_notifications.save_notification_settings(body.recipients)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    try:
        from app.routers.eventlog import log_event
        with get_db() as db:
            log_event(
                db, "app_settings", None, "Scanner failure recipients", "updated",
                f"{len(result['recipients'])} recipient(s)",
                getattr(request.state, "actor", None),
            )
    except Exception:
        logger.exception("Could not audit scanner notification settings")
    return result


@router.post("/notification-settings/test")
def test_scanner_notification_settings(request: Request):
    _require_scan_access(request)
    try:
        return scanner_notifications.queue_test_notification()
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/jobs/full-scan")
def start_full_scan_job(request: Request):
    """Start a durable full scan without holding the browser request open."""
    _require_scan_access(request)
    job, created = scanner_jobs.reserve_job(
        "full_scan",
        trigger_source="manual",
        current_step="Queued",
        message="Full scan accepted and waiting for its worker.",
    )
    if not created:
        same_job = job["job_type"] == "full_scan"
        return _job_start_response(
            job,
            accepted=False,
            reused=same_job,
            message=(
                "This full scan is already running."
                if same_job
                else "Another scanner operation is active; wait for it or stop it first."
            ),
        )

    job_id = int(job["id"])
    stop_result = stop_scanner_work(
        "New scanner refresh started.", exclude_scanner_job_id=job_id
    )
    _cancel_queued_jobs()
    generation = (stop_result.get("scanner") or {}).get("generation")
    _submit_job(job_id, _execute_full_scan_job, generation, stop_result)
    return _job_start_response(
        scanner_jobs.get_job(job_id),
        accepted=True,
        reused=False,
        message="Full scan started. Progress is available on the Scanner page.",
    )


def start_scheduled_full_scan_job() -> dict:
    """Reserve and submit the daily refresh through the same global lane."""
    job, created = scanner_jobs.reserve_job(
        "full_scan",
        trigger_source="scheduled",
        current_step="Queued",
        message="Scheduled full scan accepted and waiting for its worker.",
    )
    if not created:
        return _job_start_response(
            job,
            accepted=False,
            reused=job["job_type"] == "full_scan",
            message="Scheduled scan skipped because scanner work is already active.",
        )

    job_id = int(job["id"])
    stop_result = stop_scanner_work(
        "New scheduled overall refresh started.",
        exclude_scanner_job_id=job_id,
    )
    _cancel_queued_jobs()
    generation = (stop_result.get("scanner") or {}).get("generation")
    _submit_job(job_id, _execute_full_scan_job, generation, stop_result)
    return _job_start_response(
        scanner_jobs.get_job(job_id),
        accepted=True,
        reused=False,
        message="Scheduled full scan started; live progress is on the Scanner page.",
    )


def start_scheduled_pipeline_insights_job(module_keys: tuple[str, ...]) -> dict:
    """Submit the complete weekly sample/explanation sequence to the scanner lane."""
    job, created = scanner_jobs.reserve_job(
        "pipeline_insights_weekly",
        trigger_source="scheduled",
        current_step="Queued",
        message="Weekly Pipeline Insights is waiting for its worker.",
        context={"module_keys": list(module_keys)},
    )
    if not created:
        return _job_start_response(
            job, accepted=False, reused=False,
            message="Weekly Pipeline Insights is waiting because scanner work is active.",
        )
    job_id = int(job["id"])
    _submit_job(
        job_id, _execute_weekly_pipeline_insights_job,
        current_cancel_generation(), tuple(module_keys),
    )
    return _job_start_response(
        scanner_jobs.get_job(job_id), accepted=True, reused=False,
        message="Weekly Pipeline Insights started.",
    )


@router.post("/jobs/probe")
def start_probe_job(request: Request):
    """Start a durable source probe without holding the browser request open."""
    _require_scan_access(request)
    job, created = scanner_jobs.reserve_job(
        "source_probe",
        trigger_source="manual",
        current_step="Queued",
        message="Source probe accepted and waiting for its worker.",
    )
    if not created:
        same_job = job["job_type"] == "source_probe"
        return _job_start_response(
            job,
            accepted=False,
            reused=same_job,
            message=(
                "This source probe is already running."
                if same_job
                else "Another scanner operation is active; wait for it or stop it first."
            ),
        )

    job_id = int(job["id"])
    stop_result = stop_scanner_work(
        "New source probe started.", exclude_scanner_job_id=job_id
    )
    _cancel_queued_jobs()
    generation = (stop_result.get("scanner") or {}).get("generation")
    _submit_job(job_id, _execute_probe_job, generation)
    return _job_start_response(
        scanner_jobs.get_job(job_id),
        accepted=True,
        reused=False,
        message="Source probe started. Progress is available on the Scanner page.",
    )


@router.post("/jobs/postgres-lineage")
def start_postgres_lineage_job(request: Request, report_id: int | None = None):
    """Start/reuse a durable focused PostgreSQL lineage recheck."""
    _require_scan_access(request)
    job, created = scanner_jobs.reserve_job(
        "postgres_lineage",
        trigger_source="pipeline_recheck",
        current_step="Queued",
        message="PostgreSQL lineage recheck accepted and waiting for its worker.",
        context={"report_id": report_id} if report_id is not None else {},
    )
    if not created:
        existing_context = (
            job.get("context") if isinstance(job.get("context"), dict) else {}
        )
        existing_report_id = existing_context.get("report_id")
        try:
            existing_report_id = (
                int(existing_report_id) if existing_report_id is not None else None
            )
        except (TypeError, ValueError):
            existing_report_id = None
        requested_report_id = int(report_id) if report_id is not None else None
        compatible = job["job_type"] == "full_scan" or (
            job["job_type"] == "postgres_lineage"
            and existing_report_id == requested_report_id
        )
        return _job_start_response(
            job,
            accepted=False,
            reused=compatible,
            message=(
                "Existing full scan will refresh PostgreSQL lineage."
                if job["job_type"] == "full_scan"
                else "This report's PostgreSQL lineage recheck is already running."
                if compatible
                else (
                    "A PostgreSQL lineage recheck for another report is active. "
                    "Wait for it to finish, then recheck this report."
                )
                if job["job_type"] == "postgres_lineage"
                else "A source probe is active; wait for it or stop it before rechecking lineage."
            ),
        )

    job_id = int(job["id"])
    _submit_job(job_id, _execute_postgres_lineage_job, current_cancel_generation())
    return _job_start_response(
        scanner_jobs.get_job(job_id),
        accepted=True,
        reused=False,
        message="PostgreSQL lineage recheck started. Progress is available on the Scanner page.",
    )


@router.post("/jobs/postgres-schedules")
def start_postgres_schedule_job(request: Request):
    """Start/reuse a durable pg_cron schedule discovery job."""
    _require_scan_access(request)
    job, created = scanner_jobs.reserve_job(
        "postgres_schedules",
        trigger_source="manual",
        current_step="Queued",
        message="PostgreSQL schedule scan accepted and waiting for its worker.",
    )
    if not created:
        return _job_start_response(
            job,
            accepted=False,
            reused=job["job_type"] == "postgres_schedules",
            message="Another scanner operation is active; wait for it or stop it first.",
        )
    job_id = int(job["id"])
    _submit_job(job_id, _execute_postgres_cron_job, current_cancel_generation())
    return _job_start_response(
        scanner_jobs.get_job(job_id),
        accepted=True,
        reused=False,
        message="PostgreSQL schedule scan started. Progress is on the Scanner page.",
    )


@router.get("/probe/runs")
def list_probe_runs():
    """List all probe runs, most recent first."""
    with get_db() as db:
        rows = db.execute(
            "SELECT * FROM probe_runs ORDER BY started_at DESC LIMIT 20"
        ).fetchall()
    return [dict(r) for r in rows]


@router.post("/stop")
def stop_scanner(request: Request):
    """Stop running scanner work."""
    _require_scan_access(request)
    result = stop_scanner_work()
    _cancel_queued_jobs()
    return result


def _scan_run_out(row) -> ScanRunOut:
    data = dict(row)
    data["components"] = parse_components(data.pop("components_json", None))
    return ScanRunOut(**data)


@router.get("/runs", response_model=list[ScanRunOut])
def list_scan_runs():
    """List all scan runs, most recent first."""
    with get_db() as db:
        rows = db.execute(
            "SELECT * FROM scan_runs ORDER BY started_at DESC LIMIT 20"
        ).fetchall()
    return [_scan_run_out(r) for r in rows]


@router.get("/runs/{run_id}", response_model=ScanRunOut)
def get_scan_run(run_id: int):
    with get_db() as db:
        r = db.execute("SELECT * FROM scan_runs WHERE id = ?", (run_id,)).fetchone()
    if not r:
        raise HTTPException(status_code=404, detail="Scan run not found")
    return _scan_run_out(r)


@router.post("/pg-deps")
def do_pg_deps(request: Request):
    """Compatibility alias for durable PostgreSQL lineage discovery."""
    return start_postgres_lineage_job(request)


@router.post("/pg-cron")
def do_pg_cron(request: Request):
    """Compatibility alias for durable PostgreSQL schedule discovery."""
    return start_postgres_schedule_job(request)


class OpenPathRequest(BaseModel):
    path: str


@router.post("/open-path")
def open_path(body: OpenPathRequest, request: Request):
    """Open the containing folder of a file path in the OS file explorer."""
    _require_scan_access(request)
    # Explorer opens on the host PC's own desktop, so only the host may ask:
    # another computer must not make this machine probe an arbitrary path.
    require_host(request, "Only the host PC can open folders.")
    target = Path(body.path)

    # If it's a file, open its parent folder; if directory, open it directly
    folder = target.parent if target.is_file() else target
    if not folder.exists():
        # Try the path as-is even if we can't verify (network paths)
        folder = target.parent if not target.suffix == "" else target

    try:
        if sys.platform == "win32":
            if target.is_file():
                # Select the file in Explorer
                subprocess.Popen(["explorer", "/select,", str(target)])
            else:
                subprocess.Popen(["explorer", str(folder)])
        elif sys.platform == "darwin":
            subprocess.Popen(["open", str(folder)])
        else:
            subprocess.Popen(["xdg-open", str(folder)])
        return {"status": "ok", "opened": str(folder)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to open path: {e}")


@router.get("/diagnostic")
def diagnostic_report():
    """Generate a comprehensive diagnostic report for debugging."""
    import os
    import platform
    from pathlib import Path

    report = {}

    # ── Environment ──
    report["environment"] = {
        "python_version": sys.version,
        "platform": platform.platform(),
        "db_path": DB_PATH,
        "db_exists": Path(DB_PATH).exists(),
        "db_size_kb": round(Path(DB_PATH).stat().st_size / 1024) if Path(DB_PATH).exists() else 0,
        "pghost": PGHOST or "(not set)",
        "pgdatabase": PGDATABASE or "(not set)",
        "pguser": PGUSER or "(not set)",
    }

    with get_db() as db:
        # ── Table Row Counts ──
        tables = [
            "sources", "reports", "report_tables",
            "source_probes", "probe_runs", "scan_runs",
            "source_dependencies", "alerts", "actions", "checks",
            "upstream_systems", "tasks", "event_log", "people",
        ]
        counts = {}
        for t in tables:
            try:
                row = db.execute(f"SELECT COUNT(*) AS c FROM {t}").fetchone()
                counts[t] = row["c"]
            except Exception:
                counts[t] = "TABLE_NOT_FOUND"
        report["row_counts"] = counts

        # ── Sources Summary ──
        src_rows = db.execute("""
            SELECT s.id, s.name, s.type, s.discovered_by,
                   sp.status AS probe_status,
                   (SELECT COUNT(*) FROM report_tables rt WHERE rt.source_id = s.id) AS report_count,
                   (SELECT COUNT(*) FROM source_dependencies sd WHERE sd.source_id = s.id) AS dep_from_count,
                   (SELECT COUNT(*) FROM source_dependencies sd WHERE sd.depends_on_id = s.id) AS dep_to_count
            FROM sources s
            LEFT JOIN (
                SELECT source_id, status,
                       ROW_NUMBER() OVER (PARTITION BY source_id ORDER BY probed_at DESC) AS rn
                FROM source_probes
            ) sp ON sp.source_id = s.id AND sp.rn = 1
            WHERE s.archived = 0
            ORDER BY s.name
        """).fetchall()
        report["sources"] = [
            {
                "id": r["id"], "name": r["name"], "type": r["type"],
                "discovered_by": r["discovered_by"], "probe_status": r["probe_status"] or "unknown",
                "report_count": r["report_count"],
                "dep_from_count": r["dep_from_count"], "dep_to_count": r["dep_to_count"],
            }
            for r in src_rows
        ]

        # ── Source Name Issues ──
        # Sources with IP prefix still in name
        ip_sources = db.execute(
            "SELECT id, name FROM sources WHERE name LIKE '%.%.%.%/%' AND archived = 0"
        ).fetchall()
        report["sources_with_ip_prefix"] = [{"id": r["id"], "name": r["name"]} for r in ip_sources]

        # Potential duplicate source names (same table, different prefix)
        dup_check = db.execute("""
            SELECT s1.id AS id1, s1.name AS name1, s2.id AS id2, s2.name AS name2
            FROM sources s1
            JOIN sources s2 ON s1.id < s2.id
                AND s1.type = s2.type
                AND s1.archived = 0 AND s2.archived = 0
            WHERE (
                s1.name LIKE '%.' || SUBSTR(s2.name, INSTR(s2.name, '.') + 1)
                OR s2.name LIKE '%.' || SUBSTR(s1.name, INSTR(s1.name, '.') + 1)
            )
            LIMIT 50
        """).fetchall()
        report["potential_duplicate_sources"] = [
            {"id1": r["id1"], "name1": r["name1"], "id2": r["id2"], "name2": r["name2"]}
            for r in dup_check
        ]

        # ── Broken FK References ──
        broken_fks = {}

        # report_tables pointing to non-existent sources
        broken = db.execute("""
            SELECT rt.id, rt.report_id, rt.table_name, rt.source_id
            FROM report_tables rt
            WHERE rt.source_id IS NOT NULL
              AND rt.source_id NOT IN (SELECT id FROM sources)
        """).fetchall()
        broken_fks["report_tables_missing_source"] = [dict(r) for r in broken]

        # source_dependencies pointing to non-existent sources
        broken = db.execute("""
            SELECT sd.id, sd.source_id, sd.depends_on_id
            FROM source_dependencies sd
            WHERE sd.source_id NOT IN (SELECT id FROM sources)
               OR sd.depends_on_id NOT IN (SELECT id FROM sources)
        """).fetchall()
        broken_fks["source_deps_missing_source"] = [dict(r) for r in broken]

        report["broken_fk_references"] = broken_fks

        # ── Source Dependencies ──
        dep_rows = db.execute("""
            SELECT sd.source_id, s1.name AS source_name,
                   sd.depends_on_id, s2.name AS depends_on_name,
                   sd.discovered_by
            FROM source_dependencies sd
            LEFT JOIN sources s1 ON s1.id = sd.source_id
            LEFT JOIN sources s2 ON s2.id = sd.depends_on_id
            ORDER BY s1.name
        """).fetchall()
        report["source_dependencies"] = [
            {
                "source_id": r["source_id"], "source_name": r["source_name"],
                "depends_on_id": r["depends_on_id"], "depends_on_name": r["depends_on_name"],
                "discovered_by": r["discovered_by"],
            }
            for r in dep_rows
        ]

        # ── Reports with No Sources ──
        no_src = db.execute("""
            SELECT r.id, r.name
            FROM reports r
            WHERE NOT EXISTS (
                SELECT 1 FROM report_tables rt
                WHERE rt.report_id = r.id AND rt.source_id IS NOT NULL
            )
        """).fetchall()
        report["reports_with_no_sources"] = [{"id": r["id"], "name": r["name"]} for r in no_src]

        # ── Recent Scan Runs ──
        scans = db.execute(
            "SELECT id, started_at, finished_at, status, reports_scanned, sources_found, new_sources, changed_queries, broken_refs, log FROM scan_runs ORDER BY id DESC LIMIT 5"
        ).fetchall()
        report["recent_scans"] = [dict(r) for r in scans]

        # ── Source Type Distribution ──
        type_dist = db.execute(
            "SELECT type, COUNT(*) AS count FROM sources WHERE archived = 0 GROUP BY type ORDER BY count DESC"
        ).fetchall()
        report["source_type_distribution"] = {r["type"]: r["count"] for r in type_dist}

        # ── Probe Status Distribution ──
        probe_dist = db.execute("""
            SELECT sp.status, COUNT(*) AS count
            FROM sources s
            JOIN (
                SELECT source_id, status,
                       ROW_NUMBER() OVER (PARTITION BY source_id ORDER BY probed_at DESC) AS rn
                FROM source_probes
            ) sp ON sp.source_id = s.id AND sp.rn = 1
            WHERE s.archived = 0
            GROUP BY sp.status
        """).fetchall()
        report["probe_status_distribution"] = {r["status"]: r["count"] for r in probe_dist}

    return report
