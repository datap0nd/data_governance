"""
Scan runner: orchestrates a full scan.

1. Link Flows to the PostgreSQL relations they write
2. Read PostgreSQL lineage and schedules
3. Probe source freshness
4. Run the governance checks
5. Record the scan run
"""

import logging
import os
import re
import sqlite3
import tempfile
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from app.config import (
    DB_PATH,
    UPLOAD_PGHOST,
    UPLOAD_PGPORT,
)
from app.database import get_db
from app.scanner.control import ScannerWorkCancelled, assert_not_cancelled, current_cancel_generation
from app.scanner.lifecycle import (
    component_has_warning,
    component_result,
    finish_scan_run,
    normalize_scan_status,
    terminal_status_for_components,
)
from app.scanner import jobs as scanner_jobs
from app.asset_visibility import get_active_source_ids
from app.source_identity import (
    postgres_server_identity,
    reconcile_all_flow_targets,
)

logger = logging.getLogger(__name__)


def _postgres_work_is_required(db) -> bool:
    """Return the current, not start-snapshot, PostgreSQL obligation."""
    active_source_ids = get_active_source_ids(db)
    postgres_source_ids = {
        int(row["id"])
        for row in db.execute(
            """SELECT id FROM sources
               WHERE LOWER(COALESCE(type, '')) = 'postgresql'
                 AND COALESCE(archived, 0) = 0"""
        ).fetchall()
    }
    active_postgres_sources = bool(active_source_ids & postgres_source_ids)
    sql_flow_targets = bool(
        db.execute(
            """SELECT EXISTS(
                   SELECT 1 FROM flows
                   WHERE COALESCE(sql_handoff_enabled, 0) = 1
               ) AS required"""
        ).fetchone()["required"]
    )
    return bool(active_postgres_sources or sql_flow_targets)


_BACKUP_NAME = re.compile(r"^governance_\d{8}_\d{6}\.db$")


def _copy_sqlite_database(source: Path, destination: Path) -> None:
    """Write a consistent copy of a live, WAL-mode SQLite database.

    A plain file copy misses committed pages that still live in the ``-wal``
    file and can tear under a concurrent writer. SQLite's online backup API
    reads one transactionally consistent snapshot instead (the technique
    ``tools/backup_sqlite.py`` uses for the updater). The destination only
    appears once the copy is complete and passes ``PRAGMA quick_check``.

    Unlike the updater, the app is running: the whole database is copied in
    one step, because a paged backup restarts from the first page whenever
    another connection writes between steps and might never finish. In WAL
    mode the single read transaction does not block those writers.
    """
    temp_fd, temp_name = tempfile.mkstemp(
        prefix=f".{destination.name}.", suffix=".tmp", dir=destination.parent
    )
    os.close(temp_fd)
    temp_path = Path(temp_name)
    try:
        with closing(sqlite3.connect(str(source), timeout=30)) as source_db:
            source_db.execute("PRAGMA busy_timeout = 30000")
            with closing(sqlite3.connect(str(temp_path), timeout=30)) as backup_db:
                source_db.backup(backup_db)
                backup_db.commit()
                quick_check = backup_db.execute("PRAGMA quick_check").fetchone()
                if not quick_check or str(quick_check[0]).casefold() != "ok":
                    detail = quick_check[0] if quick_check else "no result"
                    raise sqlite3.DatabaseError(
                        f"SQLite backup integrity check failed: {detail}"
                    )
        # Windows needs a writable descriptor to flush before the rename.
        with temp_path.open("rb+") as backup_file:
            os.fsync(backup_file.fileno())
        os.replace(temp_path, destination)
    finally:
        try:
            temp_path.unlink(missing_ok=True)
        except OSError:
            pass


def _prune_backups(backup_dir: Path, keep: int) -> None:
    """Delete all but the newest *keep* timestamped backups (at least one)."""
    backups = sorted(
        item for item in backup_dir.iterdir()
        if item.is_file() and _BACKUP_NAME.match(item.name)
    )
    for old_backup in backups[: -max(1, int(keep))]:
        old_backup.unlink()
        logger.info("Removed old database backup %s", old_backup)


# How many timestamped backups to keep. 0 keeps every one, which is the
# built-in behaviour: deleting backups is the owner's choice on the Settings page.
KEEP_ALL_BACKUPS = 0


def _backups_to_keep() -> int | None:
    """How many backups to keep (Settings); None keeps them all."""
    from app.scanner import limits

    keep = int(limits.value("backups.keep", KEEP_ALL_BACKUPS))
    return keep if keep > 0 else None


def _backup_db(keep: int | None = None) -> None:
    """Backup governance.db before scanning.

    Every backup is kept unless the Settings page says how many to keep. Pass
    ``keep`` to retain only the newest ``keep`` timestamped backups once the
    new one has been written.
    """
    db_file = Path(DB_PATH)
    if not db_file.exists():
        return
    if keep is None:
        keep = _backups_to_keep()

    backup_dir = db_file.parent / "backups"
    backup_dir.mkdir(parents=True, exist_ok=True)

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    backup_path = backup_dir / f"governance_{timestamp}.db"

    try:
        _copy_sqlite_database(db_file, backup_path)
        logger.info("Database backed up to %s", backup_path)
        if keep is not None:
            _prune_backups(backup_dir, keep)
    except Exception as e:
        logger.warning("Failed to backup database: %s", e)


def run_scan(
    *,
    cancel_generation: int | None = None,
    run_followup_probe: bool = True,
    run_followups: bool = True,
    operation_id: int | None = None,
    initial_components: dict | None = None,
) -> dict:
    """Run a full scan and store results.

    Returns a summary dict with scan statistics.
    """
    generation = current_cancel_generation() if cancel_generation is None else cancel_generation
    assert_not_cancelled(generation, "Scan")

    if operation_id is None:
        operation_id = scanner_jobs.create_job(
            "full_scan",
            trigger_source="system",
            current_step="Preparing full scan",
            message="Creating a database backup before the scan.",
        )
    from app.scanner import modules as scanner_modules

    scanner_jobs.mark_running(
        operation_id,
        current_step="Preparing full scan",
        message="Creating a database backup before the scan.",
    )

    try:
        _backup_db()
    except Exception as exc:
        scanner_jobs.finish_job(
            operation_id,
            status="failed",
            result={"status": "failed", "error": str(exc)},
            message="The pre-scan database backup failed; review server logs.",
        )
        raise

    now = datetime.now(timezone.utc).isoformat()

    with get_db() as db:
        cursor = db.execute(
            "INSERT INTO scan_runs (started_at, status) VALUES (?, 'running')",
            (now,),
        )
        scan_id = cursor.lastrowid
    scanner_jobs.attach_scan_run(operation_id, int(scan_id))

    active_source_count = 0
    changed_queries = 0
    log_text = "Scan did not complete its first step."
    postgres_required = False
    components = dict(initial_components or {})
    components["core"] = {
        "status": "running",
        "requested": True,
        "required": True,
    }

    def _mapping_result(value):
        if isinstance(value, dict):
            return value
        return {"status": "completed", "result": value}

    try:
        assert_not_cancelled(generation, "Scan")
        scanner_jobs.heartbeat(
            operation_id,
            current_step="Linking Flows to their tables",
            message="Matching each Flow's SQL destination to the relation it writes.",
        )
        with get_db() as db:
            # Exact links only; an ambiguous target stays unlinked.
            reconcile_all_flow_targets(
                db,
                server=postgres_server_identity(UPLOAD_PGHOST, UPLOAD_PGPORT),
            )

            # Set initial "unknown" status for any source without a probe
            assert_not_cancelled(generation, "Scan")
            sourceless = db.execute("""
                SELECT s.id FROM sources s
                WHERE NOT EXISTS (
                    SELECT 1 FROM source_probes sp WHERE sp.source_id = s.id
                )
            """).fetchall()
            for row in sourceless:
                db.execute(
                    "INSERT INTO source_probes (source_id, probed_at, status, message) VALUES (?, ?, 'unknown', 'Initial scan — no probe data yet')",
                    (row["id"], now),
                )

            # Capture core counters, but leave the scan row running until every
            # requested component has completed.
            assert_not_cancelled(generation, "Scan")
            active_source_count = len(get_active_source_ids(db))
            postgres_required = _postgres_work_is_required(db)
            log_text = f"{active_source_count} active source(s) in the catalog."

        components["core"] = component_result(
            {"status": "completed", "sources_found": active_source_count},
            required=True,
        )
        scanner_jobs.heartbeat(
            operation_id,
            current_step="Refreshing PostgreSQL lineage",
            message="Reading materialized-view dependencies for required databases.",
            progress_current=None,
            progress_total=None,
        )

        # Scan PostgreSQL MV dependencies
        dep_module_run_id = None
        assert_not_cancelled(generation, "Scan")
        if run_followups:
            dep_module_run_id = scanner_modules.create_module_run(
                "postgres_lineage", scanner_job_id=operation_id, scan_run_id=scan_id
            )
            try:
                from app import html_report_sources
                from app.scanner.pg_deps import scan_pg_dependencies

                # Confirm what HTML reports read before their views are scanned.
                html_report_sources.reconcile_quietly()
                dep_result = scan_pg_dependencies(
                    scan_run_id=scan_id,
                    operation_id=operation_id,
                    cancel_generation=generation,
                )
                dep_result = _mapping_result(dep_result)
                logger.info("PG dependency scan completed: %s", dep_result.get("status"))
            except Exception as e:
                dep_result = {"status": "failed", "error": str(e)}
                logger.exception("PG dependency scan failed: %s", e)
        else:
            dep_result = {"status": "not_requested"}
        dep_status = normalize_scan_status(dep_result.get("status"))
        # Deferred report relinks can make the core-stage snapshot stale, while
        # an unidentified active PostgreSQL source can still require attention
        # even when pg_deps has no catalog target. Recompute actual final work
        # instead of trusting either snapshot or status in isolation.
        with get_db() as db:
            postgres_required = _postgres_work_is_required(db)
        if run_followups:
            dep_requested = not (
                not postgres_required and dep_status in {"skipped", "not_requested"}
            )
        else:
            postgres_required = False
            dep_requested = False
        dep_component = component_result(
            dep_result,
            requested=dep_requested,
            required=postgres_required,
        )
        components["postgres_dependencies"] = dep_component
        if dep_module_run_id is not None:
            scanner_modules.finish_module_run(
                dep_module_run_id,
                status=dep_component.get("status") or "completed",
                summary=(
                    f"Found {int(dep_component.get('mvs_found') or 0)} materialized view(s) "
                    f"and {int(dep_component.get('deps_created') or 0)} dependency edge(s)."
                ),
                details=dep_component,
                log=dep_component.get("log") or dep_component.get("query_change_log"),
            )

        # Scan pg_cron for MV refresh schedules
        scanner_jobs.heartbeat(
            operation_id,
            current_step="Reading PostgreSQL schedules",
            message="Checking pg_cron materialized-view refresh schedules.",
        )
        cron_module_run_id = None
        assert_not_cancelled(generation, "Scan")
        if run_followups:
            cron_module_run_id = scanner_modules.create_module_run(
                "postgres_schedules", scanner_job_id=operation_id, scan_run_id=scan_id
            )
            try:
                from app.scanner.pg_cron import scan_pg_cron

                cron_result = scan_pg_cron()
                cron_result = _mapping_result(cron_result)
                logger.info("pg_cron scan completed: %s", cron_result.get("status"))
            except Exception as e:
                cron_result = {"status": "failed", "error": str(e)}
                logger.exception("pg_cron scan failed: %s", e)
        else:
            cron_result = {"status": "not_requested"}
        cron_status = normalize_scan_status(cron_result.get("status"))
        cron_requested = run_followups and not (
            not postgres_required and cron_status in {"skipped", "not_requested"}
        )
        cron_component = component_result(
            cron_result,
            requested=cron_requested,
            required=postgres_required,
        )
        components["postgres_schedules"] = cron_component
        if cron_module_run_id is not None:
            scanner_modules.finish_module_run(
                cron_module_run_id,
                status=cron_component.get("status") or "completed",
                summary=(cron_component.get("message") or "PostgreSQL schedules checked."),
                details=cron_component,
                log=cron_component.get("log"),
            )

        # Probe after dependency and cron discovery so all freshness and
        # data-quality decisions use the current graph.
        probe_result = None
        probe_module_run_id = None
        if run_followups and run_followup_probe:
            probe_module_run_id = scanner_modules.create_module_run(
                "source_freshness", scanner_job_id=operation_id, scan_run_id=scan_id
            )
            scanner_jobs.heartbeat(
                operation_id,
                current_step="Probing source freshness",
                message="Checking file and PostgreSQL source freshness.",
            )
            try:
                from app.scanner.prober import run_probe

                probe_result = run_probe(
                    cancel_generation=generation,
                    operation_id=operation_id,
                )
                probe_result = _mapping_result(probe_result)
                logger.info("Freshness and data-quality checks completed after scan")
            except ScannerWorkCancelled:
                raise
            except Exception as e:
                probe_result = {"status": "failed", "error": str(e)}
                logger.exception("Probe failed after scan: %s", e)
            probe_component = component_result(probe_result)
        else:
            probe_component = component_result(requested=False)
        components["probe"] = probe_component
        if probe_module_run_id is not None:
            scanner_modules.finish_module_run(
                probe_module_run_id,
                status=probe_component.get("status") or "completed",
                summary=(probe_component.get("message") or "Source freshness checked."),
                details=probe_component,
                log=probe_component.get("log"),
            )

        # Persist governance findings as owned actions with automatic closure
        # when the next scan proves the condition has cleared.
        scanner_jobs.heartbeat(
            operation_id,
            current_step="Evaluating governance checks",
            message="Checking schedules and documentation coverage.",
        )
        governance_results = {}
        governance_module_run_id = None
        if run_followups:
            governance_module_run_id = scanner_modules.create_module_run(
                "governance", scanner_job_id=operation_id, scan_run_id=scan_id
            )
            try:
                from app.routers.schedules import run_schedule_discrepancy_scan

                governance_results["schedule_discrepancies"] = run_schedule_discrepancy_scan(persist=True)
            except Exception as e:
                governance_results["schedule_discrepancies"] = {"status": "failed", "error": str(e)}
                logger.exception("Schedule discrepancy scan failed: %s", e)
            try:
                from app.routers.documentation import sync_documentation_completeness_actions

                governance_results["documentation"] = sync_documentation_completeness_actions()
            except Exception as e:
                governance_results["documentation"] = {"status": "failed", "error": str(e)}
                logger.exception("Documentation completeness scan failed: %s", e)

        governance_components = {}
        for name, result in governance_results.items():
            governance_components[name] = component_result(_mapping_result(result))
        failed_governance = [
            name for name, item in governance_components.items()
            if normalize_scan_status(item.get("status")) == "failed"
        ]
        governance_status = (
            "failed" if failed_governance else
            "completed_with_warnings"
            if any(component_has_warning(item) for item in governance_components.values())
            else "completed"
        ) if run_followups else "not_requested"
        governance_component = component_result(
            {
                "status": governance_status,
                **governance_components,
            },
            requested=run_followups,
        )
        components["governance"] = governance_component
        if governance_module_run_id is not None:
            scanner_modules.finish_module_run(
                governance_module_run_id,
                status=governance_status,
                summary=(
                    "Failed sub-checks: " + ", ".join(failed_governance)
                    if failed_governance else "Governance checks completed."
                ),
                details=governance_component,
                log="\n".join(
                    f"{name}: {item.get('status', 'unknown')}"
                    for name, item in governance_components.items()
                ),
            )

        mv_changed_queries = int(dep_component.get("changed_queries") or 0)
        changed_queries += mv_changed_queries
        auxiliary_log = [
            f"PostgreSQL dependencies: {dep_component.get('status', 'unknown')}",
            f"PostgreSQL schedules: {cron_component.get('status', 'unknown')}",
        ]
        if dep_component.get("definition_status") == "skipped":
            auxiliary_log.append(
                "PostgreSQL MV query history: skipped; dependency discovery continued"
            )
        auxiliary_log.append(f"Source probe: {probe_component.get('status', 'unknown')}")
        if dep_component.get("query_change_log"):
            auxiliary_log.append(dep_component["query_change_log"])
        for name, result in governance_components.items():
            auxiliary_log.append(f"Governance {name}: {result.get('status', 'unknown')}")
        final_log = "\n".join([log_text, *auxiliary_log])
        overall_status = terminal_status_for_components(components)
        scanner_jobs.heartbeat(
            operation_id,
            current_step="Finalizing full scan",
            message="Saving the component summary and final counters.",
        )
        with get_db() as db:
            stored_status = finish_scan_run(
                db,
                scan_id,
                status=overall_status,
                reports_scanned=0,
                sources_found=active_source_count,
                new_sources=0,
                changed_queries=changed_queries,
                broken_refs=0,
                components=components,
                log=final_log,
            )

        summary = {
            "scan_id": scan_id,
            "sources_found": active_source_count,
            "changed_queries": changed_queries,
            "components": components,
            "probe": probe_component,
            "postgres_dependencies": dep_component,
            "postgres_schedules": cron_component,
            "governance": governance_components,
            "status": stored_status,
            "log": final_log,
        }
        scanner_jobs.finish_job(
            operation_id,
            status=stored_status,
            result=summary,
            message=(
                f"Scan finished with {active_source_count} active source(s)."
            ),
        )
        logger.info("Scan completed: %s", summary)
        return summary

    except ScannerWorkCancelled as e:
        logger.info("Scan stopped: %s", e)
        scanner_modules.finish_active_runs_for_scan(
            scan_id,
            status="stopped",
            summary=str(e),
            details={"status": "stopped", "message": str(e)},
        )
        if normalize_scan_status(components.get("core", {}).get("status")) == "running":
            components["core"] = component_result(
                {"status": "stopped", "message": str(e)}, required=True
            )
        else:
            components["cancellation"] = component_result(
                {"status": "stopped", "message": str(e)}, required=True
            )
        stopped_log = f"STOPPED: {e}"
        with get_db() as db:
            stored_status = finish_scan_run(
                db,
                scan_id,
                status="stopped",
                reports_scanned=0,
                sources_found=active_source_count,
                new_sources=0,
                changed_queries=changed_queries,
                broken_refs=0,
                components=components,
                log=stopped_log,
            )
        scanner_jobs.finish_job(
            operation_id,
            status="stopped",
            result={"status": stored_status, "message": str(e), "components": components},
            message=str(e),
        )
        return {
            "scan_id": scan_id,
            "status": stored_status,
            "message": str(e),
            "components": components,
        }

    except Exception as e:
        logger.exception("Scan failed")
        scanner_modules.finish_active_runs_for_scan(
            scan_id,
            status="failed",
            summary="Module interrupted by scanner orchestration failure.",
            details={"status": "failed", "error": str(e)},
        )
        core_status = normalize_scan_status(components.get("core", {}).get("status"))
        if core_status == "running":
            components["core"] = component_result(
                {"status": "failed", "error": str(e)}, required=True
            )
            terminal_status = "failed"
        else:
            components["runner"] = component_result(
                {"status": "failed", "error": str(e)}, required=True
            )
            terminal_status = "completed_with_warnings"
        failure_log = (
            "The scan failed at its first step; review server logs."
            if terminal_status == "failed"
            else "An auxiliary scan component failed; review server logs."
        )
        with get_db() as db:
            stored_status = finish_scan_run(
                db,
                scan_id,
                status=terminal_status,
                reports_scanned=0,
                sources_found=active_source_count,
                new_sources=0,
                changed_queries=changed_queries,
                broken_refs=0,
                components=components,
                log=failure_log,
            )
        scanner_jobs.finish_job(
            operation_id,
            status=stored_status,
            result={
                "status": stored_status,
                "error": "Redacted; review server logs.",
                "components": components,
            },
            message=failure_log,
        )
        return {
            "scan_id": scan_id,
            "status": stored_status,
            "error": "Redacted; review server logs.",
            "components": components,
        }
