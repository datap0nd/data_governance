"""Power BI is retired: what the upgrade does to the rows it left behind.

Synthetic fixtures only: a disposable SQLite database with fictional reports,
sources, alerts and pipeline runs. Nothing outside the test database is read.
"""
from __future__ import annotations

import json

import pytest

from app import database, html_reports, power_bi_retirement as retirement
from app.main import app
from app.routers import reports as reports_api
from test_flows import flow_db  # noqa: F401  (fixture)

pytestmark = pytest.mark.usefixtures("skip_flow_files")
NOW = "2026-12-15T06:00:00+00:00"


def _seed_power_bi_install(db):
    """What an install that scanned Power BI holds before the upgrade."""
    db.execute("INSERT INTO reports (id, name, tmdl_path, powerbi_url) VALUES (1, 'Sales weekly', 'C:/reports/sales', 'https://example.test/pbi/1')")
    db.execute("INSERT INTO reports (id, name, report_kind) VALUES (2, 'Stock cover', 'html')")
    db.execute("INSERT INTO reports (id, name, tmdl_path, archived) VALUES (3, 'Old margin', 'C:/reports/margin', 1)")
    # 10: an Excel file only the Power BI report read. 11: a table both reports read.
    # 12: a table only the Power BI report read. 13: a file a person added by hand.
    db.execute("INSERT INTO sources (id, name, type, discovered_by) VALUES (10, 'targets.xlsx', 'excel', 'scan')")
    db.execute("INSERT INTO sources (id, name, type, discovered_by) VALUES (11, 'analytics.reporting.mv_stock', 'postgresql', 'scan')")
    db.execute("INSERT INTO sources (id, name, type, discovered_by) VALUES (12, 'analytics.staging.sales_raw', 'postgresql', 'scan')")
    db.execute("INSERT INTO sources (id, name, type, discovered_by) VALUES (13, 'manual notes.csv', 'csv', 'manual')")
    for source, relation in ((11, "mv_stock"), (12, "sales_raw")):
        db.execute(
            """INSERT INTO source_postgres_identities (source_id, server_name, database_name, schema_name, relation_name, relation_kind)
               VALUES (?, 'bi-sql:5432', 'analytics', 'staging', ?, 'table')""", (source, relation))
    db.execute("INSERT INTO report_tables (report_id, table_name, source_id) VALUES (1, 'Targets', 10)")
    db.execute("INSERT INTO report_tables (report_id, table_name, source_id) VALUES (1, 'Sales', 12)")
    db.execute("INSERT INTO report_tables (report_id, table_name, source_id) VALUES (1, 'Stock', 11)")
    db.execute("INSERT INTO report_tables (report_id, table_name, source_id) VALUES (2, 'reporting.mv_stock', 11)")
    db.execute("INSERT INTO actions (id, report_id, type, status) VALUES (1, 1, 'refresh_failed', 'open')")
    db.execute("INSERT INTO actions (id, type, status) VALUES (2, 'pbi_reconnect', 'acknowledged')")
    db.execute("INSERT INTO actions (id, source_id, type, status) VALUES (3, 10, 'stale_source', 'open')")
    db.execute("INSERT INTO actions (id, source_id, type, status) VALUES (4, 11, 'stale_source', 'open')")
    db.execute("INSERT INTO actions (id, report_id, type, status) VALUES (5, 2, 'documentation_missing', 'open')")
    db.execute("INSERT INTO actions (id, report_id, type, status) VALUES (6, 1, 'changed_query', 'expected')")
    db.execute("INSERT INTO alerts (id, source_id, severity, message) VALUES (1, 10, 'warning', 'targets.xlsx is stale')")
    db.execute(
        """INSERT INTO pipeline_runs (id, report_id, status, stage, plan_hash, plan_json)
           VALUES (1, 1, 'running', 'flows', 'hash', '{}')""")
    db.execute(
        """INSERT INTO pipeline_runs (id, report_id, status, stage, plan_hash, plan_json, error)
           VALUES (2, 1, 'failed', 'powerbi', 'hash', '{}', 'Dataset refresh failed')""")
    db.execute("INSERT INTO pipeline_resource_locks (resource_type, resource_key, run_id) VALUES ('flow_target', 'sql:analytics.staging.sales_raw', 1)")


def _retire_again(db):
    db.execute("DELETE FROM app_settings WHERE key=?", (retirement.MARKER,))
    return retirement.initialize(db)


def test_the_upgrade_takes_power_bi_out_of_the_live_pages_once(flow_db):
    with database.get_db() as db:
        # init_db already ran the step on the empty database and left its marker.
        assert retirement.initialize(db) is None
        _seed_power_bi_install(db)
        summary = _retire_again(db)

        assert {k: summary[k] for k in ("reports_archived", "alerts_resolved", "sources_archived", "pipeline_runs_closed")} == {
            # Two alerts close as Power BI's own; the third closes with its archived source.
            "reports_archived": 1, "alerts_resolved": 2, "sources_archived": 1, "pipeline_runs_closed": 1,
        }
        reports = {row["id"]: dict(row) for row in db.execute("SELECT id, name, archived, tmdl_path, powerbi_url FROM reports")}
        assert [reports[i]["archived"] for i in (1, 2, 3)] == [1, 0, 1]
        # Nothing is deleted: the retired report keeps what Power BI recorded.
        assert reports[1]["tmdl_path"] == "C:/reports/sales" and reports[1]["powerbi_url"] == "https://example.test/pbi/1"
        assert db.execute("SELECT COUNT(*) FROM report_tables WHERE report_id=1").fetchone()[0] == 3

        actions = {row["id"]: dict(row) for row in db.execute("SELECT id, status, notes FROM actions")}
        assert actions[1]["status"] == "resolved" and actions[1]["notes"].endswith(retirement.NOTE)
        assert actions[2]["status"] == "resolved"
        assert actions[3]["status"] == "resolved", "the alert of a source that was archived closes with it"
        assert actions[4]["status"] == "open", "a table the HTML report still reads keeps its alert"
        assert actions[5]["status"] == "open", "an HTML report's own alert is not touched"
        assert actions[6]["status"] == "expected", "a decision someone already made stays as it was"

        sources = {row["id"]: row["archived"] for row in db.execute("SELECT id, archived FROM sources")}
        assert sources == {10: 1, 11: 0, 12: 0, 13: 0}, (
            "only the file nothing reads any more is archived; PostgreSQL relations stay for the dashboard")
        assert db.execute("SELECT resolution_status FROM alerts WHERE id=1").fetchone()[0] == "resolved"

        runs = {row["id"]: dict(row) for row in db.execute("SELECT id, status, error, finished_at FROM pipeline_runs")}
        assert runs[1]["status"] == "failed" and "removed with Power BI" in runs[1]["error"] and runs[1]["finished_at"]
        assert runs[2]["error"] == "Dataset refresh failed", "a run that had already ended keeps its own result"
        assert db.execute("SELECT COUNT(*) FROM pipeline_resource_locks").fetchone()[0] == 0

        log = [(row["entity_type"], row["entity_id"], row["entity_name"])
               for row in db.execute("SELECT entity_type, entity_id, entity_name FROM power_bi_retirement_log ORDER BY id")]
        assert log == [("report", 1, "Sales weekly"), ("source", 10, "targets.xlsx")]
        assert json.loads(db.execute("SELECT value FROM app_settings WHERE key=?", (retirement.MARKER,)).fetchone()[0])["reports_archived"] == 1

        # A later start changes nothing, also for a report someone brings back by hand.
        db.execute("UPDATE reports SET archived=0 WHERE id=1")
        assert retirement.initialize(db) is None
        assert db.execute("SELECT archived FROM reports WHERE id=1").fetchone()[0] == 0


def test_the_upgrade_deletes_the_sign_in_the_power_bi_connection_saved(flow_db, tmp_path, monkeypatch):
    saved = tmp_path / "pbi_token.json"
    saved.write_text("{}", encoding="utf-8")
    monkeypatch.setenv("DG_PBI_TOKEN_CACHE", str(saved))
    assert retirement.saved_sign_in_path() == saved
    with database.get_db() as db:
        assert _retire_again(db)["saved_sign_in_removed"] is True
    assert not saved.exists()
    # Nothing to delete the next time, and that is not an error.
    with database.get_db() as db:
        assert _retire_again(db)["saved_sign_in_removed"] is False
    # A file that cannot be deleted never stops the start-up.
    folder = tmp_path / "held"
    folder.mkdir()
    monkeypatch.setenv("DG_PBI_TOKEN_CACHE", str(folder))
    with database.get_db() as db:
        assert _retire_again(db)["saved_sign_in_removed"] is False
    assert folder.is_dir()


def test_reports_lists_html_reports_only_and_a_retired_one_still_opens_by_id(flow_db):
    with database.get_db() as db:
        _seed_power_bi_install(db)
        _retire_again(db)

    assert [report.name for report in reports_api.list_reports(include_archived=False)] == ["Stock cover"]
    assert [report.name for report in reports_api.list_reports(include_archived=True)] == ["Stock cover"], (
        "Show archived brings back archived HTML reports, never the retired Power BI ones")
    retired = reports_api.get_report(1)
    assert (retired.name, retired.archived, retired.kind) == ("Sales weekly", True, "powerbi")
    assert not hasattr(retired, "powerbi_url") and not hasattr(retired, "pbi_refresh_status")


def test_an_html_report_can_take_the_name_of_a_retired_report(flow_db):
    with database.get_db() as db:
        _seed_power_bi_install(db)
        _retire_again(db)
        db.execute("INSERT OR IGNORE INTO flow_sites (id, name, adapter, base_url) VALUES (90, 'Portal', 'web_export', 'https://example.test')")
        db.execute("INSERT OR IGNORE INTO flow_reports (id, site_id, name, report_url) VALUES (1, 90, 'Export', 'https://example.test/export')")
        config = json.dumps({"report_key": "sales-weekly", "repository_url": "https://example.test/repo", "site_url": "https://example.test/site"})
        db.execute(
            """INSERT INTO flows (id, name, site_id, report_id, target_folder, filename_template, html_report_json)
               VALUES (7, 'Sales weekly', 90, 1, 'D:/Flows/Sales', 'sales.csv', ?)""", (config,))
        assert html_reports.saved_config(config), "the stand-in Flow is an HTML report refresh"

        report_id = html_reports.sync_report(db, 7, now=NOW)

        new = dict(db.execute("SELECT name, report_kind, refresh_flow_id, archived FROM reports WHERE id=?", (report_id,)).fetchone())
        assert new == {"name": "Sales weekly", "report_kind": "html", "refresh_flow_id": 7, "archived": 0}
        old = dict(db.execute("SELECT name, archived, tmdl_path FROM reports WHERE id=1").fetchone())
        assert old == {"name": "Sales weekly (retired 1)", "archived": 1, "tmdl_path": "C:/reports/sales"}


def test_no_power_bi_address_is_served_any_more():
    paths = set(app.openapi()["paths"])
    gone = [path for path in paths if any(part in path for part in (
        "/pbi-", "/api/recurrences", "/api/usage", "/api/pipelines/", "/all-measures", "/all-columns", "/visuals", "/unused",
        "/api/scanner/diagnose", "/api/create/report"))]
    assert gone == []
    assert "/api/reports/{report_id}/refresh" not in paths
    assert "/api/scanner/stop" in paths, "stopping scanner work has its own address now"
    assert "/api/lineage/report/{report_id}/diagram" in paths and "/api/reports/{report_id}/tables" in paths
