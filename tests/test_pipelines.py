import json
from datetime import datetime, timezone

import pytest
from fastapi import HTTPException

import app.database as database
import app.settings as settings
from app.database import get_db
from app.flow_diagnostics import (
    build_flow_diagnostics,
    diagnostic_blocker_messages,
    included_flow_ids,
)
from app.routers import pipelines
from app.source_identity import (
    exact_identity_rows,
    reconcile_flow_target,
    upsert_postgres_identity,
)
from app.scanner.tmdl_parser import _extract_table_navigation


@pytest.fixture
def pipeline_db(tmp_path, monkeypatch):
    path = str(tmp_path / "pipelines.db")
    monkeypatch.setattr(database, "DB_PATH", path)
    monkeypatch.setattr(settings, "DB_PATH", path)
    database.init_db()
    return path


def _seed_pipeline(pipeline_db, monkeypatch):
    now = datetime.now(timezone.utc).isoformat()
    server = "warehouse.example.test"
    database_name = "analytics"
    with get_db() as db:
        db.execute(
            "INSERT INTO reports(id, name, owner, report_kind) VALUES (1, 'inflow outflow', ' Report Owner ', 'html')"
        )
        for source_id, name in (
            (10, "bi_reporting.inflow_outflow_mv"),
            (11, "bi_reporting.inflow"),
            (12, "bi_reporting.outflow"),
            (99, "bi_reporting.unrelated"),
        ):
            db.execute(
                "INSERT INTO sources(id, name, type, archived) VALUES (?, ?, 'postgresql', 0)",
                (source_id, name),
            )
        upsert_postgres_identity(
            db, source_id=10, server=server, database=database_name,
            schema="bi_reporting", relation="inflow_outflow_mv",
            relation_kind="materialized_view", verified_at=now,
        )
        for source_id, relation in ((11, "inflow"), (12, "outflow"), (99, "unrelated")):
            upsert_postgres_identity(
                db, source_id=source_id, server=server, database=database_name,
                schema="bi_reporting", relation=relation, verified_at=now,
            )
        db.execute("INSERT INTO report_tables(report_id, table_name, source_id) VALUES (1, 'Model', 10)")
        db.execute("INSERT INTO source_dependencies(source_id, depends_on_id) VALUES (10, 11)")
        db.execute("INSERT INTO source_dependencies(source_id, depends_on_id) VALUES (10, 12)")
        db.execute(
            "INSERT INTO flow_sites(id, name, adapter, base_url) VALUES (10, 'Portal', 'web_export', 'https://example.test')"
        )
        db.execute(
            "INSERT INTO flow_reports(id, site_id, name, report_url) VALUES (10, 10, 'Export', 'https://example.test/export')"
        )
        for flow_id, name, relation, source_id in (
            (20, "inflow", "inflow", 11),
            (21, "outflow", "outflow", 12),
            (22, "unrelated", "unrelated", 99),
        ):
            db.execute(
                """INSERT INTO flows
                       (id, name, site_id, report_id, target_folder, filename_template,
                        sql_handoff_enabled, sql_mode, sql_database, sql_schema, sql_table,
                        sql_target_source_id, browser_mode)
                   VALUES (?, ?, 10, 10, 'C:\\Exports', '{flow}.csv', 1, 'append', ?,
                           'bi_reporting', ?, ?, 'headless')""",
                (flow_id, name, database_name, relation, source_id),
            )

    monkeypatch.setattr(pipelines, "UPLOAD_PGHOST", server)


def _report_flow_diagnostics(db):
    """Flow diagnostics for the seeded report: its source and what that reads."""
    return build_flow_diagnostics(
        db,
        [10, 11, 12],
        server=pipelines._flow_server_identity(),
        report_root_source_ids=[10],
        report_id=1,
    )


def _sql_job(table: str, *, database_name: str = "analytics", schema: str = "bi_reporting"):
    return json.dumps({
        "sql_handoff": {
            "enabled": True,
            "database": database_name,
            "schema": schema,
            "table": table,
        }
    })


def test_exact_identity_keeps_quoted_case_and_database_collisions(pipeline_db):
    now = datetime.now(timezone.utc).isoformat()
    with get_db() as db:
        db.execute("INSERT INTO sources(id, name, type, archived) VALUES (1, 'Sales.Order', 'postgresql', 0)")
        db.execute("INSERT INTO sources(id, name, type, archived) VALUES (2, 'Sales.Order [other]', 'postgresql', 0)")
        upsert_postgres_identity(
            db, source_id=1, server="DB.EXAMPLE.TEST", database="Primary",
            schema="Sales", relation="Order", verified_at=now,
        )
        upsert_postgres_identity(
            db, source_id=2, server="db.example.test", database="Other",
            schema="Sales", relation="Order", verified_at=now,
        )
        primary = exact_identity_rows(
            db, server="db.example.test", database="Primary", schema="Sales", relation="Order"
        )
        wrong_case = exact_identity_rows(
            db, server="db.example.test", database="Primary", schema="sales", relation="order"
        )
    assert [row["source_id"] for row in primary] == [1]
    assert wrong_case == []


def test_tmdl_navigation_retains_quoted_identifier_spelling():
    relation = _extract_table_navigation(
        'Source{[Schema="Sales Data", Item="Order Details"]}[Data]'
    )
    assert relation == '"Sales Data"."Order Details"'


def test_flow_backfill_requires_one_exact_identity(pipeline_db, monkeypatch):
    now = datetime.now(timezone.utc).isoformat()
    with get_db() as db:
        db.execute("INSERT INTO flow_sites(id, name) VALUES (100, 'Site')")
        db.execute("INSERT INTO flow_reports(id, site_id, name, report_url) VALUES (100, 100, 'Report', 'https://example.test')")
        db.execute("INSERT INTO sources(id, name, type, archived) VALUES (1, 'public.Target', 'postgresql', 0)")
        db.execute("INSERT INTO sources(id, name, type, archived) VALUES (2, 'public.Target duplicate', 'postgresql', 0)")
        for source_id in (1, 2):
            upsert_postgres_identity(
                db, source_id=source_id, server="db", database="analytics",
                schema="public", relation="Target", verified_at=now,
            )
        db.execute(
            """INSERT INTO flows
                   (id, name, site_id, report_id, target_folder, filename_template,
                    sql_handoff_enabled, sql_mode, sql_database, sql_schema, sql_table)
               VALUES (100, 'Writer', 100, 100, 'C:\\Exports', 'x.csv', 1, 'append',
                       'analytics', 'public', 'Target')"""
        )
        ambiguous = reconcile_flow_target(db, 100, server="db")
        db.execute("DELETE FROM source_postgres_identities WHERE source_id=2")
        confirmed = reconcile_flow_target(db, 100, server="db")
    assert ambiguous["status"] == "ambiguous"
    assert confirmed == {"status": "confirmed", "source_id": 1, "matches": [1]}


def test_diagnostics_use_unique_effective_flow_target_without_mutating(pipeline_db, monkeypatch):
    _seed_pipeline(pipeline_db, monkeypatch)
    original_timestamp = "2001-02-03T04:05:06+00:00"
    with get_db() as db:
        db.execute(
            "UPDATE flows SET sql_target_source_id=NULL, updated_at=? WHERE id=20",
            (original_timestamp,),
        )

    with get_db() as db:
        diagnostics = _report_flow_diagnostics(db)
        target_resource_key = pipelines._flow_target_key_for_id(db, 20)

    inflow = next(item for item in diagnostics["items"] if item["id"] == 20)
    assert inflow["executable"] is True
    assert inflow["effective_source_id"] == 11
    assert inflow["persisted_source_id"] is None
    assert target_resource_key == (
        "warehouse.example.test|analytics|bi_reporting|inflow"
    )
    with get_db() as db:
        row = db.execute(
            "SELECT sql_target_source_id, updated_at FROM flows WHERE id=20"
        ).fetchone()
    assert row["sql_target_source_id"] is None
    assert row["updated_at"] == original_timestamp


def test_diagnostics_preserve_valid_stored_selection_when_exact_identity_is_duplicated(
    pipeline_db, monkeypatch
):
    _seed_pipeline(pipeline_db, monkeypatch)
    now = datetime.now(timezone.utc).isoformat()
    with get_db() as db:
        db.execute(
            "INSERT INTO sources(id, name, type, archived) VALUES (13, 'duplicate inflow', 'postgresql', 0)"
        )
        upsert_postgres_identity(
            db, source_id=13, server="warehouse.example.test", database="analytics",
            schema="bi_reporting", relation="inflow", verified_at=now,
        )

    with get_db() as db:
        diagnostics = _report_flow_diagnostics(db)

    assert diagnostic_blocker_messages(diagnostics) == []
    inflow = next(item for item in diagnostics["items"] if item["id"] == 20)
    assert inflow["executable"] is True
    assert inflow["effective_source_id"] == 11
    assert inflow["persisted_source_id"] == 11


def test_duplicate_physical_target_across_distinct_source_ids_has_one_resource_key(
    pipeline_db, monkeypatch
):
    _seed_pipeline(pipeline_db, monkeypatch)
    now = datetime.now(timezone.utc).isoformat()
    with get_db() as db:
        db.execute(
            "INSERT INTO sources(id, name, type, archived) VALUES (13, 'duplicate inflow', 'postgresql', 0)"
        )
        upsert_postgres_identity(
            db, source_id=13, server="warehouse.example.test", database="analytics",
            schema="bi_reporting", relation="inflow", verified_at=now,
        )
        db.execute("INSERT INTO source_dependencies(source_id, depends_on_id) VALUES (10, 13)")
        db.execute(
            """INSERT INTO flows
                   (id, name, site_id, report_id, target_folder, filename_template,
                    sql_handoff_enabled, sql_mode, sql_database, sql_schema, sql_table,
                    sql_target_source_id, browser_mode)
               VALUES (23, 'inflow duplicate writer', 10, 10, 'C:\\Exports', 'x.csv',
                       1, 'append', 'analytics', 'bi_reporting', 'inflow', 13, 'headless')"""
        )
        first_key = pipelines._flow_target_key_for_id(db, 20)
        duplicate_key = pipelines._flow_target_key_for_id(db, 23)

    assert first_key == "warehouse.example.test|analytics|bi_reporting|inflow"
    assert duplicate_key == first_key


def test_standalone_run_on_same_physical_target_blocks_flow_output(pipeline_db, monkeypatch):
    _seed_pipeline(pipeline_db, monkeypatch)
    now = datetime.now(timezone.utc).isoformat()
    with get_db() as db:
        db.execute(
            "INSERT INTO sources(id, name, type, archived) VALUES (13, 'duplicate inflow', 'postgresql', 0)"
        )
        upsert_postgres_identity(
            db, source_id=13, server="warehouse.example.test", database="analytics",
            schema="bi_reporting", relation="inflow", verified_at=now,
        )
        db.execute(
            """INSERT INTO flows
                   (id, name, site_id, report_id, target_folder, filename_template,
                    sql_handoff_enabled, sql_mode, sql_database, sql_schema, sql_table,
                    sql_target_source_id, browser_mode)
               VALUES (23, 'standalone inflow writer', 10, 10, 'C:\\Exports', 'x.csv',
                       1, 'append', 'analytics', 'bi_reporting', 'inflow', 13, 'headless')"""
        )
        cursor = db.execute(
            """INSERT INTO flow_runs(flow_id, trigger_type, status, job_json)
               VALUES (23, 'manual', 'running', ?)""",
            (_sql_job("inflow"),),
        )
        active_run_id = int(cursor.lastrowid)
        # Flow 20 writes the same relation through another source row.
        target_key = pipelines._flow_target_key_for_id(db, 20)
        active = pipelines.active_flow_target_run(db, target_key)
        with pytest.raises(HTTPException) as exc:
            pipelines.assert_flow_target_available(db, target_key)

    assert int(active["id"]) == active_run_id
    assert int(active["flow_id"]) == 23
    assert exc.value.status_code == 409
    assert f"standalone inflow writer' run #{active_run_id}" in str(exc.value.detail)


def test_legacy_host_only_active_job_matches_current_non_default_port(
    pipeline_db,
    monkeypatch,
):
    _seed_pipeline(pipeline_db, monkeypatch)
    monkeypatch.setattr(pipelines, "UPLOAD_PGPORT", "5433")
    legacy_job = json.dumps(
        {
            "sql_handoff": {
                "enabled": True,
                "server": "warehouse.example.test",
                "database": "analytics",
                "schema": "bi_reporting",
                "table": "inflow",
            }
        }
    )
    current_key = pipelines._flow_target_resource_key(
        database="analytics",
        schema="bi_reporting",
        relation="inflow",
    )

    with get_db() as db:
        cursor = db.execute(
            """INSERT INTO flow_runs(flow_id, trigger_type, status, job_json)
               VALUES (20, 'manual', 'running', ?)""",
            (legacy_job,),
        )
        active_run_id = int(cursor.lastrowid)
        active = pipelines.active_flow_target_run(db, current_key)

    assert current_key == "warehouse.example.test:5433|analytics|bi_reporting|inflow"
    assert pipelines.flow_target_resource_key_from_job(legacy_job) == current_key
    assert active is not None
    assert int(active["id"]) == active_run_id

    explicit_other_port = pipelines.flow_target_resource_key_from_job(
        {
            "sql_handoff": {
                "enabled": True,
                "server": "warehouse.example.test:5434",
                "database": "analytics",
                "schema": "bi_reporting",
                "table": "inflow",
            }
        }
    )
    assert explicit_other_port != current_key


def test_active_run_job_target_is_used_after_flow_configuration_changes(
    pipeline_db, monkeypatch
):
    _seed_pipeline(pipeline_db, monkeypatch)
    with get_db() as db:
        db.execute(
            """INSERT INTO flows
                   (id, name, site_id, report_id, target_folder, filename_template,
                    sql_handoff_enabled, sql_mode, sql_database, sql_schema, sql_table,
                    browser_mode)
               VALUES (23, 'reconfigured writer', 10, 10, 'C:\\Exports', 'x.csv',
                       0, 'append', 'analytics', 'bi_reporting', 'outflow', 'headless')"""
        )
        cursor = db.execute(
            """INSERT INTO flow_runs(flow_id, trigger_type, status, job_json)
               VALUES (23, 'manual', 'running', ?)""",
            (_sql_job("inflow"),),
        )
        active_run_id = int(cursor.lastrowid)
        # The saved Flow no longer names the inflow table; its running job does.
        assert pipelines._flow_target_key_for_id(db, 23) != pipelines._flow_target_key_for_id(db, 20)
        target_key = pipelines._flow_target_key_for_id(db, 20)
        active = pipelines.active_flow_target_run(db, target_key)
        with pytest.raises(HTTPException) as exc:
            pipelines.assert_no_active_flow_target_run(db, target_key)

    assert int(active["id"]) == active_run_id
    assert exc.value.status_code == 409
    assert f"reconfigured writer' run #{active_run_id}" in str(exc.value.detail)


def test_flow_resource_check_honors_physical_target_lock(pipeline_db, monkeypatch):
    _seed_pipeline(pipeline_db, monkeypatch)
    with get_db() as db:
        cursor = db.execute(
            """INSERT INTO pipeline_runs(report_id, status, stage, plan_hash, plan_json, dataset_id)
               VALUES (1, 'queued', 'queued', 'hash', '{}', 'dataset')"""
        )
        run_id = int(cursor.lastrowid)
        target_key = pipelines._flow_target_key_for_id(db, 20)
        db.execute(
            """INSERT INTO pipeline_resource_locks(resource_type, resource_key, run_id)
               VALUES ('flow_target', ?, ?)""",
            (target_key, run_id),
        )
        with pytest.raises(HTTPException) as exc:
            pipelines.assert_resource_unlocked(db, "flow", "20")
        pipelines.assert_resource_unlocked(db, "flow", "21")
    assert exc.value.status_code == 409
    assert "Flow output" in str(exc.value.detail)


def test_file_flow_is_visible_candidate_but_not_executable(pipeline_db, monkeypatch):
    with get_db() as db:
        db.execute(
            "INSERT INTO reports(id, name, owner, report_kind) VALUES (1, 'Workbook report', 'Owner', 'html')"
        )
        db.execute(
            """INSERT INTO sources(id, name, type, connection_info, archived)
               VALUES (30, 'daily.xlsx', 'excel', 'C:/Exports/daily.xlsx', 0)"""
        )
        db.execute(
            "INSERT INTO report_tables(report_id, table_name, source_id) VALUES (1, 'Model', 30)"
        )
        db.execute(
            "INSERT INTO flow_sites(id, name, adapter) VALUES (10, 'Portal', 'web_export')"
        )
        db.execute(
            """INSERT INTO flow_reports(id, site_id, name, report_url)
               VALUES (10, 10, 'Daily export', 'https://example.test/export')"""
        )
        db.execute(
            """INSERT INTO flows
                   (id, name, site_id, report_id, target_folder, filename_template,
                    sql_handoff_enabled, browser_mode)
               VALUES (30, 'Daily workbook Flow', 10, 10, 'c:\\exports',
                       'DAILY.xlsx', 0, 'headless')"""
        )

    with get_db() as db:
        diagnostics = build_flow_diagnostics(
            db,
            [30],
            server=pipelines._flow_server_identity(),
            report_root_source_ids=[30],
            report_id=1,
        )

    assert diagnostic_blocker_messages(diagnostics) == []
    assert included_flow_ids(diagnostics) == set()
    diagnostic = next(
        item for item in diagnostics["items"] if item["id"] == 30
    )
    assert diagnostic["target_kind"] == "file"
    assert diagnostic["match_strategy"] == "exact_path"
    assert diagnostic["effective_source_id"] == 30
    assert diagnostic["scope_status"] == "candidate_in_report"
    assert diagnostic["reason_code"] == "file_output_candidate"
    assert diagnostic["executable"] is False
    assert pipelines.flow_target_resource_key_from_job({
        "downloads": {
            "target_folder": r"C:\Exports",
            "filename_template": "daily.xlsx",
        },
        "sql_handoff": {"enabled": False},
    }) == r"file|c:\exports\daily.xlsx"
    with get_db() as db:
        saved_link = db.execute(
            "SELECT sql_target_source_id FROM flows WHERE id=30"
        ).fetchone()[0]
    assert saved_link is None
