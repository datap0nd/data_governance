from fastapi import APIRouter, HTTPException, Query
from app import html_reports
from app.database import get_db
from app.models import ReportOut, ReportUpdate, ReportTableOut

router = APIRouter(prefix="/api/reports", tags=["reports"])


@router.get("", response_model=list[ReportOut])
def list_reports(include_archived: bool = Query(False)):
    with get_db() as db:
        # Reports are HTML reports. A row of any other kind is left from the
        # Power BI catalog Metronome no longer reads, and is never listed.
        archive_filter = "" if include_archived else "AND r.archived = 0"
        rows = db.execute(f"""
            SELECT r.*,
                   (SELECT COUNT(DISTINCT rt.source_id)
                    FROM report_tables rt WHERE rt.report_id = r.id AND rt.source_id IS NOT NULL
                   ) AS source_count,
                   (SELECT COUNT(*) FROM task_links tl
                    JOIN tasks t ON t.id = tl.task_id
                    WHERE tl.entity_type = 'report' AND tl.entity_id = r.id
                    AND t.status != 'done'
                   ) AS linked_task_count
            FROM reports r
            WHERE r.report_kind = ? {archive_filter}
            ORDER BY r.name
        """, (html_reports.KIND_HTML,)).fetchall()

        # Batch: derive report status for all reports in one query
        status_map = _batch_report_statuses(db)

        refreshes = html_reports.report_refreshes(db)

    results = []
    for r in rows:
        rid = r["id"]
        status, worst_date = status_map.get(rid, ("unknown", None))
        html = _html_fields(r, refreshes.get(rid), status)
        if html:
            status = html.pop("status")
        results.append(ReportOut(
            id=rid,
            name=r["name"],
            owner=r["owner"],
            business_owner=r["business_owner"],
            recipients=r["recipients"],
            frequency=r["frequency"],
            last_published=html.pop("last_published", r["last_published"]),
            status=status,
            source_count=r["source_count"],
            worst_source_updated=worst_date,
            linked_task_count=r["linked_task_count"],
            archived=bool(r["archived"]),
            created_at=r["created_at"],
            updated_at=r["updated_at"],
            **html,
        ))
    return results


def _html_fields(row, refresh: dict | None, source_status: str) -> dict:
    """The extra fields of an HTML report; {} for a row of any other kind.

    Health is the worse of its linked sources and its latest refresh, and
    "last published" is the latest live refresh that succeeded. A push is
    not proof that GitHub Pages has deployed: the site link is where to check.
    """
    if row["report_kind"] != html_reports.KIND_HTML:
        return {}
    refresh_status = html_reports.refresh_health(refresh)
    if "degraded" in (refresh_status, source_status):
        status = "degraded"
    elif "healthy" in (refresh_status, source_status):
        status = "healthy"
    else:
        status = "unknown"
    return {
        "kind": html_reports.KIND_HTML,
        "refresh_flow_id": row["refresh_flow_id"],
        "refresh_flow_name": (refresh or {}).get("flow_name"),
        "repository_url": row["repository_url"],
        "site_url": row["site_url"],
        "last_refresh_status": (refresh or {}).get("last_status"),
        "last_refresh_at": (refresh or {}).get("last_finished_at"),
        "last_published": (refresh or {}).get("last_published_at") or row["last_published"],
        "status": status,
    }


@router.get("/{report_id}", response_model=ReportOut)
def get_report(report_id: int):
    with get_db() as db:
        r = db.execute("""
            SELECT r.*,
                   (SELECT COUNT(DISTINCT rt.source_id)
                    FROM report_tables rt WHERE rt.report_id = r.id AND rt.source_id IS NOT NULL
                   ) AS source_count
            FROM reports r
            WHERE r.id = ?
        """, (report_id,)).fetchone()

    if not r:
        raise HTTPException(status_code=404, detail="Report not found")

    status, worst_date = _derive_report_status(r["id"])
    with get_db() as db:
        refresh = html_reports.report_refreshes(db).get(int(r["id"]))
    html = _html_fields(r, refresh, status)
    if html:
        status = html.pop("status")
    else:
        html = {"kind": r["report_kind"]}
    return ReportOut(
        id=r["id"],
        name=r["name"],
        owner=r["owner"],
        business_owner=r["business_owner"],
        recipients=r["recipients"],
        frequency=r["frequency"],
        last_published=html.pop("last_published", r["last_published"]),
        status=status,
        source_count=r["source_count"],
        worst_source_updated=worst_date,
        archived=bool(r["archived"]),
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        **html,
    )


@router.patch("/{report_id}", response_model=ReportOut)
def update_report(report_id: int, update: ReportUpdate):
    with get_db() as db:
        existing = db.execute("SELECT id FROM reports WHERE id = ?", (report_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Report not found")

        fields = []
        values = []
        for field_name, value in update.model_dump(exclude_unset=True).items():
            fields.append(f"{field_name} = ?")
            values.append(value)

        if fields:
            values.append(report_id)
            db.execute(
                f"UPDATE reports SET {', '.join(fields)} WHERE id = ?",
                values,
            )

    return get_report(report_id)


@router.get("/{report_id}/tables", response_model=list[ReportTableOut])
def get_report_tables(report_id: int):
    with get_db() as db:
        rows = db.execute("""
            SELECT rt.*, s.name AS source_name
            FROM report_tables rt
            LEFT JOIN sources s ON s.id = rt.source_id
            WHERE rt.report_id = ?
            ORDER BY rt.table_name
        """, (report_id,)).fetchall()

    return [
        ReportTableOut(
            id=r["id"],
            report_id=r["report_id"],
            table_name=r["table_name"],
            source_id=r["source_id"],
            source_name=r["source_name"],
            source_expression=r["source_expression"],
            last_scanned=r["last_scanned"],
        )
        for r in rows
    ]


def _derive_report_status(report_id: int) -> tuple[str, str | None]:
    """Derive report status and worst source date from its sources' latest probe statuses.

    Returns (status, worst_source_updated) tuple.
    """
    with get_db() as db:
        result = _batch_report_statuses(db)
    return result.get(report_id, ("unknown", None))


def _batch_report_statuses(db) -> dict[int, tuple[str, str | None]]:
    """Compute report statuses for all reports in a single query.

    Returns {report_id: (status, worst_source_updated)}.
    """
    rows = db.execute("""
        SELECT rt.report_id, sp.status, CAST(sp.last_data_at AS TEXT) AS last_data_at
        FROM report_tables rt
        JOIN sources s ON s.id = rt.source_id
        JOIN source_probes sp ON sp.source_id = rt.source_id
        WHERE sp.id = (
            SELECT sp2.id FROM source_probes sp2
            WHERE sp2.source_id = rt.source_id
            ORDER BY sp2.probed_at DESC LIMIT 1
        )
        AND COALESCE(sp.status, 'unknown') NOT IN ('unknown', 'no_connection', 'no_rule')
        AND COALESCE(s.archived, 0) = 0
    """).fetchall()

    # Group by report_id
    report_data: dict[int, list] = {}
    for r in rows:
        report_data.setdefault(r["report_id"], []).append(r)

    result = {}
    for rid, probes in report_data.items():
        statuses = [p["status"] for p in probes]
        dates = [p["last_data_at"] for p in probes if p["last_data_at"]]
        worst_date = min(dates) if dates else None

        if "outdated" in statuses or "error" in statuses or "stale" in statuses:
            result[rid] = ("degraded", worst_date)
        else:
            result[rid] = ("healthy", worst_date)

    return result
