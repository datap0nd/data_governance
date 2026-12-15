"""One-time retirement of the Power BI catalogue.

Metronome no longer reads Power BI. What it collected stays in the database;
this step only takes it out of the live pages, once, on the first start after
the upgrade:

* every report that is not an HTML report is archived;
* the open alerts of those reports, and every open alert of a kind only Power
  BI raised, are resolved;
* a source nothing reads any more is archived, unless it is a PostgreSQL
  relation, which stays so the dashboard keeps listing the team's tables and
  materialized views;
* a full-pipeline refresh left unfinished is closed and its locks are dropped,
  so no Flow stays held by a run nothing will finish;
* the Microsoft sign-in the Power BI connection saved on this PC is deleted,
  because nothing reads it any more and the page that could remove it is gone.

Each archived row is written to ``power_bi_retirement_log``, so the change can
be traced and undone by hand. The ``app_settings`` marker keeps later starts
from repeating it.
"""

from __future__ import annotations

import json
import logging
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from app.archive_ops import archive_source
from app.asset_visibility import get_active_source_ids
from app.config import BASE_DIR

logger = logging.getLogger(__name__)

MARKER = "power_bi_retired_v1"
NOTE = " [auto-resolved: Power BI retired]"
REASON = "Power BI retired"
# Alert kinds only the Power BI catalogue, sync or refresh engine raised.
RETIRED_ACTION_TYPES = (
    "pbi_reconnect", "refresh_failed", "refresh_overdue", "pipeline_failed",
    "schedule_mismatch", "broken_ref",
)


def ensure_schema(conn: sqlite3.Connection) -> None:
    conn.execute(
        """CREATE TABLE IF NOT EXISTS power_bi_retirement_log (
               id          INTEGER PRIMARY KEY AUTOINCREMENT,
               entity_type TEXT NOT NULL,
               entity_id   INTEGER NOT NULL,
               entity_name TEXT,
               created_at  DATETIME NOT NULL
           )"""
    )


def saved_sign_in_path() -> Path:
    """Where the Power BI connection kept its Microsoft sign-in."""
    return Path(os.environ.get("DG_PBI_TOKEN_CACHE") or BASE_DIR / "pbi_token.json")


def _remove_saved_sign_in() -> bool:
    path = saved_sign_in_path()
    try:
        path.unlink()
    except FileNotFoundError:
        return False
    except OSError as exc:
        logger.warning("The saved Power BI sign-in could not be deleted; delete it by hand: %s (%s)", path, exc)
        return False
    logger.info("Deleted the saved Power BI sign-in: %s", path)
    return True


def initialize(conn: sqlite3.Connection) -> dict | None:
    """Take the stored Power BI catalogue out of the live pages, once.

    Returns the counts on the run that did it, otherwise None.
    """
    ensure_schema(conn)
    if conn.execute("SELECT 1 FROM app_settings WHERE key=?", (MARKER,)).fetchone():
        return None
    now = datetime.now(timezone.utc).isoformat()

    reports = conn.execute(
        """SELECT id, name FROM reports
            WHERE COALESCE(report_kind, '') <> 'html' AND COALESCE(archived, 0) = 0"""
    ).fetchall()
    for report in reports:
        conn.execute("UPDATE reports SET archived=1, updated_at=? WHERE id=?", (now, report["id"]))
        conn.execute(
            "INSERT INTO power_bi_retirement_log(entity_type, entity_id, entity_name, created_at) VALUES ('report', ?, ?, ?)",
            (report["id"], report["name"], now),
        )

    kinds = ",".join("?" * len(RETIRED_ACTION_TYPES))
    actions = conn.execute(
        f"""UPDATE actions
               SET status='resolved', resolved_at=?, updated_at=?, notes=COALESCE(notes, '') || ?
             WHERE status NOT IN ('resolved', 'expected')
               AND (type IN ({kinds})
                    OR report_id IN (SELECT id FROM reports WHERE COALESCE(report_kind, '') <> 'html'))""",
        (now, now, NOTE, *RETIRED_ACTION_TYPES),
    ).rowcount

    # With the reports archived, a source they alone used is no longer in use.
    active = get_active_source_ids(conn)
    sources = conn.execute(
        """SELECT s.id, s.name FROM sources s
            WHERE COALESCE(s.archived, 0) = 0
              AND NOT EXISTS (SELECT 1 FROM source_postgres_identities i WHERE i.source_id = s.id)"""
    ).fetchall()
    archived_sources = 0
    for source in sources:
        if int(source["id"]) in active:
            continue
        archive_source(conn, int(source["id"]), now, REASON, NOTE)
        conn.execute(
            "INSERT INTO power_bi_retirement_log(entity_type, entity_id, entity_name, created_at) VALUES ('source', ?, ?, ?)",
            (source["id"], source["name"], now),
        )
        archived_sources += 1

    runs = conn.execute(
        """UPDATE pipeline_runs
              SET status='failed', error=COALESCE(error, ?), finished_at=COALESCE(finished_at, ?),
                  lease_token=NULL, lease_expires_at=NULL, updated_at=?
            WHERE status NOT IN ('succeeded', 'failed')""",
        ("Full-pipeline refresh was removed with Power BI.", now, now),
    ).rowcount
    conn.execute("DELETE FROM pipeline_resource_locks")

    summary = {
        "at": now, "reports_archived": len(reports), "alerts_resolved": actions,
        "sources_archived": archived_sources, "pipeline_runs_closed": runs,
        "saved_sign_in_removed": _remove_saved_sign_in(),
    }
    conn.execute(
        "INSERT INTO app_settings(key, value) VALUES (?, ?)", (MARKER, json.dumps(summary)),
    )
    return summary
