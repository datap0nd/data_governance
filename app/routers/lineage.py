import logging
from fastapi import APIRouter, HTTPException
from app import html_report_sources, html_reports
from app.config import PBI_WORKSPACE, UPLOAD_PGHOST, UPLOAD_PGPORT
from app.database import get_db
from app.flow_diagnostics import (
    build_flow_diagnostics,
    included_flow_ids,
    legacy_flow_suggestions as build_legacy_flow_suggestions,
)
from app.freshness_inheritance import source_freshness_payload
from app.models import LineageEdge
from app.source_identity import postgres_server_identity

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/lineage", tags=["lineage"])


@router.get("", response_model=list[LineageEdge])
def get_lineage():
    """Get all source-to-report lineage edges."""
    with get_db() as db:
        rows = db.execute("""
            SELECT DISTINCT
                s.id AS source_id,
                s.name AS source_name,
                s.type AS source_type,
                r.id AS report_id,
                r.name AS report_name,
                sp.status AS source_status,
                CAST(sp.last_data_at AS TEXT) AS source_last_data_at,
                sp.row_count AS source_row_count
            FROM report_tables rt
            JOIN sources s ON s.id = rt.source_id
            JOIN reports r ON r.id = rt.report_id
            LEFT JOIN (
                SELECT source_id, status, last_data_at, row_count,
                       ROW_NUMBER() OVER (PARTITION BY source_id ORDER BY probed_at DESC) AS rn
                FROM source_probes
            ) sp ON sp.source_id = s.id AND sp.rn = 1
            ORDER BY s.name, r.name
        """).fetchall()

    return [
        LineageEdge(
            source_id=r["source_id"],
            source_name=r["source_name"],
            source_type=r["source_type"],
            report_id=r["report_id"],
            report_name=r["report_name"],
            source_status=r["source_status"] or "unknown",
            source_last_data_at=r["source_last_data_at"],
            source_row_count=r["source_row_count"],
        )
        for r in rows
    ]


@router.get("/report/{report_id}/diagram")
def get_lineage_diagram(report_id: int):
    """Full lineage chain for a single report: visuals -> fields -> tables -> sources -> upstream."""
    with get_db() as db:
        # 1. Report info
        report = db.execute(
            """SELECT id, name, owner, business_owner, archived, pbi_dataset_id,
                      report_kind, refresh_flow_id, repository_url, site_url, last_published
               FROM reports WHERE id = ?""",
            (report_id,),
        ).fetchone()
        if not report:
            raise HTTPException(status_code=404, detail="Report not found")

        # Derive report status
        from app.routers.reports import _derive_report_status, _html_fields
        status, _ = _derive_report_status(report_id)
        # An HTML report is published by the Flow that refreshes it: that
        # Flow is its first upstream step, whatever sources are linked.
        refresh_flow = None
        if report["report_kind"] == html_reports.KIND_HTML:
            refresh = html_reports.report_refreshes(db).get(int(report_id))
            status = _html_fields(report, refresh, status)["status"]
            if refresh:
                saved = db.execute(
                    "SELECT html_report_json, last_run_at FROM flows WHERE id=?", (refresh["flow_id"],),
                ).fetchone()
                config = html_reports.saved_config(saved["html_report_json"] if saved else None) or {}
                refresh_flow = {
                    "id": refresh["flow_id"], "name": refresh["flow_name"],
                    "enabled": bool(refresh["enabled"]),
                    "report_key": config.get("report_key"),
                    "last_status": refresh.get("last_status"),
                    "last_finished_at": refresh.get("last_finished_at"),
                    "last_published_at": refresh.get("last_published_at"),
                    "last_run_at": saved["last_run_at"] if saved else None,
                }

        # 2. Pages / visuals / fields
        vis_rows = db.execute("""
            SELECT rp.page_name, rp.page_ordinal,
                   rv.id AS visual_db_id, rv.visual_id, rv.visual_type, rv.title,
                   vf.table_name, vf.field_name
            FROM report_pages rp
            JOIN report_visuals rv ON rv.page_id = rp.id
            LEFT JOIN visual_fields vf ON vf.visual_id = rv.id
            WHERE rp.report_id = ?
            ORDER BY rp.page_ordinal, rv.visual_type, vf.table_name, vf.field_name
        """, (report_id,)).fetchall()

        # Group into pages -> visuals -> fields
        pages = {}
        for r in vis_rows:
            pk = r["page_name"]
            if pk not in pages:
                pages[pk] = {
                    "page_name": r["page_name"],
                    "page_ordinal": r["page_ordinal"],
                    "visuals": {},
                }
            vk = r["visual_db_id"]
            if vk not in pages[pk]["visuals"]:
                pages[pk]["visuals"][vk] = {
                    "visual_db_id": r["visual_db_id"],
                    "visual_id": r["visual_id"],
                    "visual_type": r["visual_type"],
                    "title": r["title"],
                    "fields": [],
                }
            if r["table_name"]:
                pages[pk]["visuals"][vk]["fields"].append({
                    "table": r["table_name"],
                    "field": r["field_name"],
                })

        pages_list = []
        for p in sorted(pages.values(), key=lambda x: x["page_ordinal"]):
            pages_list.append({
                "page_name": p["page_name"],
                "page_ordinal": p["page_ordinal"],
                "visuals": list(p["visuals"].values()),
            })

        # 3. Tables with source linkage
        table_rows = db.execute("""
            SELECT rt.id, rt.table_name, rt.source_id, rt.source_expression
            FROM report_tables rt
            WHERE rt.report_id = ?
            ORDER BY rt.table_name
        """, (report_id,)).fetchall()

        tables = [
            {"id": r["id"], "table_name": r["table_name"], "source_id": r["source_id"], "source_expression": r["source_expression"]}
            for r in table_rows
        ]
        # An HTML report's tables are the relations its repository reads; say
        # where each one was found.
        html_sources = html_report_sources.lineage_block(db, report_id)
        if html_sources is not None:
            found = html_sources.pop("tables")
            for table in tables:
                table["html_source"] = found.get(table["table_name"])

        # 4. Follow every source dependency reachable from the report.
        # UNION (rather than UNION ALL) makes the closure terminate safely if
        # bad dependency data contains a cycle.
        direct_source_ids = sorted({r["source_id"] for r in table_rows if r["source_id"]})
        source_ids = list(direct_source_ids)
        if direct_source_ids:
            direct_ph = ",".join("?" * len(direct_source_ids))
            reachable_rows = db.execute(f"""
                WITH RECURSIVE reachable_sources(id) AS (
                    SELECT id
                    FROM sources
                    WHERE id IN ({direct_ph})

                    UNION

                    SELECT sd.depends_on_id
                    FROM source_dependencies sd
                    JOIN reachable_sources rs ON rs.id = sd.source_id
                )
                SELECT id
                FROM reachable_sources
                ORDER BY id
            """, direct_source_ids).fetchall()
            source_ids = [r["id"] for r in reachable_rows]

        # 5. Direct and recursively upstream sources with latest probe status
        sources = []
        if source_ids:
            placeholders = ",".join("?" * len(source_ids))
            source_rows = db.execute(f"""
                SELECT s.id, s.name, s.type, s.owner, s.upstream_id, s.connection_info,
                       s.refresh_schedule, s.custom_fresh_days,
                       s.freshness_rule_type, s.freshness_schedule_days,
                       s.freshness_mode, s.freshness_schedule_time,
                       s.freshness_schedule_day, s.freshness_timezone,
                       s.freshness_rule_origin, s.freshness_rule_status,
                       s.freshness_producer_flow_ids, s.freshness_conflicts_json,
                       s.freshness_warnings_json, s.freshness_effective_from_at,
                       spi.server_name, spi.database_name, spi.schema_name,
                       spi.relation_name, spi.relation_kind, spi.verified_at,
                       sp.status, CAST(sp.last_data_at AS TEXT) AS last_data_at,
                       sp.row_count
                FROM sources s
                LEFT JOIN source_postgres_identities spi ON spi.source_id=s.id
                LEFT JOIN (
                    SELECT source_id, status, last_data_at, row_count,
                           ROW_NUMBER() OVER (PARTITION BY source_id ORDER BY probed_at DESC) AS rn
                    FROM source_probes
                ) sp ON sp.source_id = s.id AND sp.rn = 1
                WHERE s.id IN ({placeholders})
                ORDER BY s.name
            """, source_ids).fetchall()
            sources = [
                {
                    "id": r["id"],
                    "name": r["name"],
                    "type": r["type"],
                    "connection_info": r["connection_info"],
                    "status": r["status"] or "unknown",
                    "last_data_at": r["last_data_at"],
                    "row_count": r["row_count"],
                    "owner": r["owner"],
                    "upstream_id": r["upstream_id"],
                    "refresh_schedule": r["refresh_schedule"],
                    "custom_fresh_days": r["custom_fresh_days"],
                    "freshness_rule_type": r["freshness_rule_type"],
                    "freshness_schedule_days": r["freshness_schedule_days"],
                    "freshness": source_freshness_payload(r),
                    "postgres_identity": (
                        {
                            "server": r["server_name"], "database": r["database_name"],
                            "schema": r["schema_name"], "relation": r["relation_name"],
                            "kind": r["relation_kind"], "verified_at": r["verified_at"],
                        }
                        if r["server_name"] is not None else None
                    ),
                }
                for r in source_rows
            ]

        # 6. Upstream systems linked to any source in the dependency chain
        upstream_ids = list({s["upstream_id"] for s in sources if s["upstream_id"]})
        upstreams = []
        if upstream_ids:
            placeholders = ",".join("?" * len(upstream_ids))
            up_rows = db.execute(f"""
                SELECT id, name, code, refresh_day
                FROM upstream_systems
                WHERE id IN ({placeholders})
            """, upstream_ids).fetchall()
            upstreams = [
                {"id": r["id"], "name": r["name"], "code": r["code"], "refresh_day": r["refresh_day"]}
                for r in up_rows
            ]

        # 7. Every source dependency in the reachable chain (MV -> upstream)
        source_deps = []
        if source_ids:
            dep_ph = ",".join("?" * len(source_ids))
            dep_rows = db.execute(f"""
                SELECT sd.source_id, sd.depends_on_id,
                       s.name AS depends_on_name, s.type AS depends_on_type,
                       s.custom_fresh_days AS depends_on_custom_fresh_days,
                       s.freshness_rule_type AS depends_on_freshness_rule_type,
                       s.freshness_schedule_days AS depends_on_freshness_schedule_days,
                       s.freshness_mode AS depends_on_freshness_mode,
                       s.freshness_rule_origin AS depends_on_freshness_origin,
                       s.freshness_rule_status AS depends_on_freshness_status,
                       sp.status AS depends_on_status,
                       CAST(sp.last_data_at AS TEXT) AS depends_on_last_data_at,
                       sp.row_count AS depends_on_row_count
                FROM source_dependencies sd
                JOIN sources s ON s.id = sd.depends_on_id
                LEFT JOIN (
                    SELECT source_id, status, last_data_at, row_count,
                           ROW_NUMBER() OVER (PARTITION BY source_id ORDER BY probed_at DESC) AS rn
                    FROM source_probes
                ) sp ON sp.source_id = sd.depends_on_id AND sp.rn = 1
                WHERE sd.source_id IN ({dep_ph})
                ORDER BY sd.source_id, sd.depends_on_id
            """, source_ids).fetchall()
            source_deps = [
                {
                    "source_id": r["source_id"],
                    "depends_on_id": r["depends_on_id"],
                    "depends_on_name": r["depends_on_name"],
                    "depends_on_type": r["depends_on_type"],
                    "depends_on_custom_fresh_days": r["depends_on_custom_fresh_days"],
                    "depends_on_freshness_rule_type": r["depends_on_freshness_rule_type"],
                    "depends_on_freshness_schedule_days": r["depends_on_freshness_schedule_days"],
                    "depends_on_freshness_mode": r["depends_on_freshness_mode"],
                    "depends_on_freshness_origin": r["depends_on_freshness_origin"],
                    "depends_on_freshness_status": r["depends_on_freshness_status"],
                    "depends_on_status": r["depends_on_status"] or "unknown",
                    "depends_on_last_data_at": r["depends_on_last_data_at"],
                    "depends_on_row_count": r["depends_on_row_count"],
                }
                for r in dep_rows
            ]

        materialized_source_ids = {dep["source_id"] for dep in source_deps}
        for source in sources:
            source["is_materialized_view"] = source["id"] in materialized_source_ids
            identity = source.get("postgres_identity") or {}
            source["postgres_ref"] = (
                {"schema": identity["schema"], "name": identity["relation"]}
                if source["is_materialized_view"] and identity
                else None
            )

        # 8. Flows that load a SQL target represented anywhere in this report
        # pipeline. A Flow is upstream of its target source.
        flow_diagnostics = build_flow_diagnostics(
            db,
            source_ids,
            server=postgres_server_identity(UPLOAD_PGHOST, UPLOAD_PGPORT),
            report_sources=sources,
            report_root_source_ids=direct_source_ids,
            report_id=report_id,
        )
        diagnostic_by_id = {
            int(item["id"]): item for item in flow_diagnostics["items"]
            if item.get("id") is not None
        }
        included_ids = included_flow_ids(flow_diagnostics)
        # File-output matches are useful evidence in the diagram, but the
        # current Flow worker writes each run beneath a versioned directory.
        # Show uniquely matched report candidates without treating them as
        # executable Pipeline inputs.
        visible_ids = included_ids | {
            int(item["id"])
            for item in flow_diagnostics.get("items", [])
            if item.get("target_kind") == "file"
            and item.get("scope_status") == "candidate_in_report"
            and item.get("effective_source_id") is not None
        }
        flows = []
        if visible_ids:
            flow_rows = db.execute(
                """SELECT f.*,
                          EXISTS(
                              SELECT 1 FROM flow_runs fr
                              WHERE fr.flow_id=f.id
                                AND fr.status IN ('queued','claimed','running')
                          ) AS has_active_run
                   FROM flows f
                   ORDER BY f.name"""
            ).fetchall()
            for row in flow_rows:
                flow = dict(row)
                if int(flow["id"]) not in visible_ids:
                    continue
                diagnostic = diagnostic_by_id[int(flow["id"])]
                effective_source_id = int(diagnostic["effective_source_id"])
                target_kind = diagnostic.get("target_kind") or "postgresql"
                last_success_at = flow.get("last_success_at")
                if not last_success_at and flow.get("last_status") == "succeeded":
                    last_success_at = flow.get("last_run_at")
                flows.append({
                    "id": flow["id"],
                    "name": flow["name"],
                    "target_kind": target_kind,
                    "match_strategy": diagnostic.get("match_strategy"),
                    "target": diagnostic.get("target"),
                    "target_source_ids": [effective_source_id],
                    "sql_database": flow.get("sql_database"),
                    "sql_schema": flow.get("sql_schema"),
                    "sql_table": flow.get("sql_table"),
                    "target_folder": flow.get("target_folder"),
                    "filename_template": flow.get("filename_template"),
                    "last_run_at": flow.get("last_run_at"),
                    "last_success_at": last_success_at,
                    "last_status": flow.get("last_status"),
                    "last_error": flow.get("last_error"),
                    "has_active_run": bool(flow.get("has_active_run")),
                    "sql_target_link_status": diagnostic["link_status"],
                    "sql_target_persisted": (
                        target_kind == "postgresql"
                        and diagnostic["persisted_source_id"] == effective_source_id
                    ),
                    "executable": bool(diagnostic.get("executable")),
                })
        legacy_flow_suggestions = build_legacy_flow_suggestions(flow_diagnostics)

        # Sidecar reads are local and bounded. If the rebuildable cache is
        # unavailable, deterministic UI descriptions remain sufficient.
        insights_unavailable = False
        try:
            from app.scanner.pipeline_insights import current_edge_insights
            insights = current_edge_insights()
        except Exception:
            logger.exception("Pipeline Insights cache could not be read for report %s", report_id)
            insights = {}
            insights_unavailable = True
        by_report_table = {
            item.get("report_table_id"): item for item in insights.values()
            if item.get("report_table_id") is not None
        }
        by_dependency = {
            (item.get("source_id"), item.get("depends_on_id")): item
            for item in insights.values()
            if item.get("source_id") is not None and item.get("depends_on_id") is not None
        }
        def compact_insight(item):
            if not item:
                return None
            return {
                key: item.get(key)
                for key in (
                    "key", "text", "origin", "confidence", "generated_at", "stale",
                    "error_code",
                )
            }
        for table in tables:
            table["edge_insight"] = compact_insight(
                by_report_table.get(table["id"])
            )
        for dependency in source_deps:
            dependency["edge_insight"] = compact_insight(
                by_dependency.get(
                    (dependency["source_id"], dependency["depends_on_id"])
                )
            )

    return {
        "report": {
            "id": report["id"],
            "name": report["name"],
            "status": status,
            "owner": report["owner"],
            "archived": bool(report["archived"]),
            "pbi_dataset_id": report["pbi_dataset_id"],
            "can_refresh": report["report_kind"] != html_reports.KIND_HTML
            and bool(report["pbi_dataset_id"] or PBI_WORKSPACE),
            "kind": report["report_kind"] or html_reports.KIND_POWER_BI,
            "repository_url": report["repository_url"],
            "site_url": report["site_url"],
        },
        "refresh_flow": refresh_flow,
        "html_sources": html_sources,
        "pages": pages_list,
        "tables": tables,
        "sources": sources,
        "source_deps": source_deps,
        "edge_insights_unavailable": insights_unavailable,
        "flows": flows,
        "legacy_flow_suggestions": legacy_flow_suggestions,
        "flow_diagnostics": flow_diagnostics,
        "upstreams": upstreams,
    }
