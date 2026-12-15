"""Which physical output a Flow run writes, and whether another run holds it.

Two Flow runs must not write one PostgreSQL relation or one folder at the same
time. These helpers name the output a run writes and find the run that holds
it. The table ``pipeline_resource_locks`` comes from the full-pipeline refresh
that ended in a Power BI refresh; nothing takes a lock there any more, and a
row left in it is cleared at start-up.
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException

from app.config import UPLOAD_PGHOST, UPLOAD_PGPORT
from app import flow_capacity
from app.source_identity import (
    file_flow_target,
    normalize_server,
    postgres_server_identity,
)
from app.flow_publish import normalize_target_path


def _flow_server_identity() -> str:
    return postgres_server_identity(UPLOAD_PGHOST, UPLOAD_PGPORT)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(value: datetime | None = None) -> str:
    return (value or _now()).isoformat(timespec="seconds")


def _loads(value: str | None, default):
    try:
        return json.loads(value) if value else default
    except (TypeError, ValueError):
        return default


def _worker_readiness(db, modes: set[str]) -> list[dict]:
    # The same window every other page uses to call a worker online (Settings).
    cutoff = _iso(_now() - timedelta(seconds=flow_capacity.online_seconds()))
    result = []
    for mode in sorted(modes):
        identities = [flow_capacity.worker_id(slot, mode) for slot in range(1, flow_capacity.capacity(db, mode) + 1)]
        rows = [db.execute("SELECT worker_id, display_name, status, last_seen_at FROM flow_workers WHERE worker_id=?", (identity,)).fetchone() for identity in identities]
        online = [row for row in rows if row and row["last_seen_at"] and row["last_seen_at"] >= cutoff and row["status"] != 'offline']
        row = online[0] if online else next((row for row in rows if row), None)
        worker_id = row['worker_id'] if row else identities[0]
        ready = bool(online)
        result.append({
            "mode": mode, "worker_id": worker_id, "ready": ready,
            "configured_capacity": len(identities), "online_capacity": len(online),
            "status": row["status"] if row else "not_registered",
            "last_seen_at": row["last_seen_at"] if row else None,
            "action": None if ready else "will_start_before_queueing",
        })
    return result


def _flow_target_resource_key(
    *, server: str | None = None, database: str | None, schema: str | None, relation: str | None
) -> str | None:
    """Return the canonical lock key for one physical Flow SQL target."""
    coordinates = (
        normalize_server(server if server is not None else _flow_server_identity()),
        (database or "").strip(),
        (schema or "").strip(),
        (relation or "").strip(),
    )
    if not all(coordinates[1:]):
        return None
    return "|".join(coordinates)


def _flow_job_server_identity(target: dict) -> str:
    """Normalize a durable job's endpoint, including pre-port-aware jobs.

    Older jobs stored only the normalized hostname even when the configured
    Flow connection used a non-default port.  The SQL worker uses the current
    configured endpoint, so those still-active jobs must contend for the same
    lock as newly queued work on that endpoint.  An explicit port in a newer
    job remains authoritative.
    """
    configured = _flow_server_identity()
    if "server" not in target:
        return configured
    frozen = normalize_server(target.get("server"))
    if not frozen:
        return configured
    if postgres_server_identity(target.get("server"), UPLOAD_PGPORT) == configured:
        return configured
    return frozen


def _flow_target_key_for_id(db, flow_id: int | str) -> str | None:
    row = db.execute(
        """SELECT sql_handoff_enabled, sql_database, sql_schema, sql_table,
                   target_folder, filename_template, output_mode
           FROM flows WHERE id=?""",
        (flow_id,),
    ).fetchone()
    if not row:
        return None
    if row["sql_handoff_enabled"]:
        return _flow_target_resource_key(
            database=row["sql_database"], schema=row["sql_schema"], relation=row["sql_table"]
        )
    if row["output_mode"] == "private_snapshot":
        return None
    return _file_flow_target_resource_key(row)


def _file_flow_target_resource_key(flow) -> str | None:
    target = file_flow_target(flow)
    normalized = target.get("normalized_path")
    return f"file|{normalized}" if normalized else None


def flow_target_resource_key_from_job(job_or_json) -> str | None:
    """Return the physical SQL or file target frozen into a durable Flow job."""
    job = _loads(job_or_json, {}) if isinstance(job_or_json, str) else (job_or_json or {})
    target = job.get("sql_handoff") or {}
    if target.get("enabled"):
        return _flow_target_resource_key(
            server=_flow_job_server_identity(target),
            database=target.get("database"),
            schema=target.get("schema"),
            relation=target.get("table"),
        )
    downloads = job.get("downloads") or {}
    if downloads.get("output_mode") == "private_snapshot":
        return None
    return _file_flow_target_resource_key({
        "target_folder": downloads.get("target_folder"),
        "filename_template": downloads.get("filename_template"),
    })


def flow_publish_resource_key_from_job(job_or_json) -> str | None:
    """Folder-wide lock for direct publishers, independent of SQL targets."""
    job = _loads(job_or_json, {}) if isinstance(job_or_json, str) else (job_or_json or {})
    if job.get("job_type") in {"sql_retry", "view_retry"}:
        return None
    downloads = job.get("downloads") or {}
    if downloads.get("output_mode", "run_folders") != "direct_replace":
        return None
    folder = normalize_target_path(downloads.get("target_folder") or "")
    return f"file-folder|{folder}" if folder else None


def active_flow_publish_run(
    db, publish_resource_key: str | None, *, exclude_run_id: int | None = None,
):
    if not publish_resource_key:
        return None
    rows = db.execute(
        """SELECT fr.id, fr.flow_id, fr.job_json, f.name AS flow_name
           FROM flow_runs fr JOIN flows f ON f.id=fr.flow_id
           WHERE fr.status IN ('queued','claimed','running') ORDER BY fr.id"""
    ).fetchall()
    for row in rows:
        if exclude_run_id is not None and int(row["id"]) == int(exclude_run_id):
            continue
        if flow_publish_resource_key_from_job(row["job_json"]) == publish_resource_key:
            return row
    return None


def assert_no_active_flow_publish_run(
    db, job_or_json, *, exclude_run_id: int | None = None,
) -> None:
    key = flow_publish_resource_key_from_job(job_or_json)
    active = active_flow_publish_run(db, key, exclude_run_id=exclude_run_id)
    if active:
        raise HTTPException(
            409,
            "Direct Flow output folder is already reserved by "
            f"Flow '{active['flow_name']}' run #{active['id']}.",
        )


def active_flow_target_run(
    db, target_resource_key: str | None, *, exclude_run_id: int | None = None
):
    """Find an active run whose immutable job writes the physical target."""
    if not target_resource_key:
        return None
    rows = db.execute(
        """SELECT fr.id, fr.flow_id, fr.job_json, f.name AS flow_name
           FROM flow_runs fr
           JOIN flows f ON f.id=fr.flow_id
           WHERE fr.status IN ('queued','claimed','running')
           ORDER BY fr.id"""
    ).fetchall()
    for row in rows:
        if exclude_run_id is not None and int(row["id"]) == int(exclude_run_id):
            continue
        if flow_target_resource_key_from_job(row["job_json"]) == target_resource_key:
            return row
    return None


def assert_flow_target_available(
    db, target_resource_key: str | None, *, exclude_run_id: int | None = None
) -> None:
    """Block pipeline locks and active Flow jobs for one physical SQL target."""
    if not target_resource_key:
        return
    owner = resource_lock_owner(db, "flow_target", target_resource_key)
    if owner is not None:
        raise HTTPException(409, f"Flow output is reserved by full-pipeline run #{owner}.")
    assert_no_active_flow_target_run(
        db, target_resource_key, exclude_run_id=exclude_run_id
    )


def assert_no_active_flow_target_run(
    db, target_resource_key: str | None, *, exclude_run_id: int | None = None
) -> None:
    """Block an existing direct/pipeline Flow job without inspecting pipeline locks."""
    active = active_flow_target_run(
        db, target_resource_key, exclude_run_id=exclude_run_id
    )
    if active is not None:
        raise HTTPException(
            409,
            f"Flow output is already being written by Flow "
            f"'{active['flow_name']}' run #{active['id']}.",
        )


def resource_lock_owner(db, resource_type: str, resource_key: str) -> int | None:
    row = db.execute(
        "SELECT run_id FROM pipeline_resource_locks WHERE resource_type=? AND resource_key=?",
        (resource_type, str(resource_key)),
    ).fetchone()
    return int(row["run_id"]) if row else None


def assert_resource_unlocked(db, resource_type: str, resource_key: str) -> None:
    owner = resource_lock_owner(db, resource_type, resource_key)
    if owner is not None:
        raise HTTPException(409, f"Resource is reserved by full-pipeline run #{owner}.")
    # Every existing manual Flow mutation/start path calls this helper with the
    # Flow ID. Also honor a full-pipeline lock held by another Flow that writes
    # the same physical PostgreSQL relation.
    if resource_type == "flow":
        target_key = _flow_target_key_for_id(db, resource_key)
        if target_key:
            target_owner = resource_lock_owner(db, "flow_target", target_key)
            if target_owner is not None:
                raise HTTPException(
                    409,
                    f"Flow output is reserved by full-pipeline run #{target_owner}.",
                )
