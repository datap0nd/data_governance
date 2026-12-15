"""Regression tests for the scanner and scheduler audit findings."""

from __future__ import annotations

import json
import logging
import sqlite3
import threading
import types
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app import database, main, settings, user_identity
from app.routers import archive
from app.routers import scanner as scanner_router
from app.scanner import (
    jobs,
    modules,
    notifications,
    runner,
)
from app.scanner.tmdl_parser import ParsedTable, _parse_m_expression
from app.source_identity import (
    exact_identity_rows,
    postgres_server_identity,
    upsert_postgres_identity,
)


@pytest.fixture
def audit_db(tmp_path, monkeypatch):
    db_path = str(tmp_path / "governance.db")
    monkeypatch.setattr(database, "DB_PATH", db_path)
    monkeypatch.setattr(settings, "DB_PATH", db_path)
    monkeypatch.setattr(main, "DB_PATH", db_path)
    database.init_db()
    return db_path


# F-23: a view retry starts production work and must wait out an update drain.


def test_view_retry_is_refused_while_an_update_is_draining(audit_db, monkeypatch):
    monkeypatch.setattr(main, "_AUTO_UPDATE_ACTIVITY_LOCK", threading.Lock())
    drain = threading.Event()
    drain.set()
    monkeypatch.setattr(main, "_AUTO_UPDATE_DRAIN_EVENT", drain)
    monkeypatch.setattr(main, "_AUTO_UPDATE_ACTIVE_STARTS", 0)
    client = TestClient(main.app)

    views = client.post("/api/flows/runs/999/retry-views")
    sql = client.post("/api/flows/runs/999/retry-sql")

    assert sql.status_code == 503
    assert views.status_code == 503
    assert views.headers["retry-after"] == "60"
    assert "finishing active work" in views.json()["detail"]


# S-07: unrecognised Power Query text can carry a connection string.

_SECRET_M = (
    'let Source = Custom.Connector("Server=db.internal;Password=hunter2") in Source'
)


def test_unknown_tmdl_source_is_logged_without_its_power_query_text(caplog):
    from app.scanner import tmdl_parser

    with caplog.at_level(logging.DEBUG):
        parsed = tmdl_parser._parse_m_expression(_SECRET_M)

    assert parsed.source_type == "unknown"
    assert "hunter2" not in caplog.text
    assert "db.internal" not in caplog.text
    assert "Custom.Connector" in caplog.text
    assert f"expression length: {len(_SECRET_M)}" in caplog.text


# S-08: a PostgreSQL server that cannot be parsed has no exact identity.


def _run_scan(monkeypatch):
    """Run the core scan step without follow-up modules."""
    monkeypatch.setattr(runner, "_backup_db", lambda: None)
    return runner.run_scan(run_followups=False, run_followup_probe=False)


def test_unparseable_postgres_server_has_no_exact_identity():
    assert postgres_server_identity("[pg-prod]") == ""
    assert postgres_server_identity("[pg-prod]:5433") == ""
    assert postgres_server_identity("[::1]:5433") == "[::1]:5433"


# S-05: calculated and "Enter data" tables are classified as calculated.

_ENTER_DATA_M = (
    'let Source = Table.FromRows(Json.Document(Binary.Decompress('
    'Binary.FromText("i45WMlTSUTJSitWJVjIGskyUYmMB", BinaryEncoding.Base64), '
    'Compression.Deflate)), let _t = ((type nullable text) meta '
    '[Serialized.Text = true]) in type table [Region = _t]) in Source'
)
_CALENDAR_M = "let Source = List.Dates(#date(2024, 1, 1), 366, #duration(1, 0, 0, 0)) in Source"


def _m_table(table_name, expression):
    return ParsedTable(
        table_name=table_name,
        m_expression=expression,
        source=_parse_m_expression(expression),
    )


def test_enter_data_and_generated_tables_are_calculated_sources():
    tables = [
        _m_table("Regions", _ENTER_DATA_M),
        _m_table("Calendar", _CALENDAR_M),
    ]
    assert [table.source.source_type for table in tables] == ["calculated", "calculated"]


# S-06: the pre-scan backup must be a consistent copy of a WAL-mode database.


def _timestamped_backups(backup_dir):
    return sorted(
        path.name for path in backup_dir.iterdir()
        if path.name.startswith("governance_2") and path.suffix == ".db"
    )


def test_backup_includes_commits_still_in_the_write_ahead_log(tmp_path, monkeypatch):
    db_path = tmp_path / "governance.db"
    monkeypatch.setattr(runner, "DB_PATH", str(db_path))
    with closing(sqlite3.connect(db_path)) as writer:
        writer.execute("PRAGMA journal_mode = WAL")
        writer.execute("PRAGMA wal_autocheckpoint = 0")
        writer.execute("CREATE TABLE app_settings(key TEXT PRIMARY KEY, value TEXT)")
        writer.execute("INSERT INTO app_settings VALUES ('marker', 'committed')")
        writer.commit()
        # The committed row lives only in the -wal file while the app is up.
        assert (tmp_path / "governance.db-wal").stat().st_size > 0

        runner._backup_db()

        backup_dir = tmp_path / "backups"
        created = [path.name for path in backup_dir.iterdir()]
        assert created == _timestamped_backups(backup_dir) and len(created) == 1
        with closing(sqlite3.connect(backup_dir / created[0])) as backup:
            assert backup.execute("PRAGMA quick_check").fetchone()[0] == "ok"
            assert backup.execute(
                "SELECT value FROM app_settings WHERE key='marker'"
            ).fetchone()[0] == "committed"


def test_backup_finishes_while_another_connection_keeps_writing(tmp_path, monkeypatch):
    db_path = tmp_path / "governance.db"
    monkeypatch.setattr(runner, "DB_PATH", str(db_path))
    with closing(sqlite3.connect(db_path)) as setup:
        setup.execute("PRAGMA journal_mode = WAL")
        setup.execute("CREATE TABLE payload(id INTEGER PRIMARY KEY, body BLOB)")
        setup.execute("CREATE TABLE heartbeat(id INTEGER PRIMARY KEY, beat INTEGER)")
        setup.execute("INSERT INTO heartbeat VALUES (1, 0)")
        # Several megabytes: far more pages than one paged backup step copies.
        setup.executemany(
            "INSERT INTO payload(body) VALUES (?)", [(bytes(4096),)] * 1500
        )
        setup.commit()

    stop = threading.Event()

    def keep_writing():
        # Like workers and schedulers reporting progress during a scan.
        with closing(sqlite3.connect(db_path, timeout=30)) as writer:
            while not stop.is_set():
                writer.execute("UPDATE heartbeat SET beat = beat + 1 WHERE id = 1")
                writer.commit()

    writer_thread = threading.Thread(target=keep_writing, daemon=True)
    backup_thread = threading.Thread(target=runner._backup_db, daemon=True)
    writer_thread.start()
    try:
        backup_thread.start()
        backup_thread.join(60)
        still_running = backup_thread.is_alive()
    finally:
        stop.set()
        writer_thread.join(30)

    assert not still_running, "the backup never finished under concurrent writes"
    [backup_path] = (tmp_path / "backups").glob("governance_*.db")
    with closing(sqlite3.connect(backup_path)) as backup:
        assert backup.execute("PRAGMA quick_check").fetchone()[0] == "ok"
        assert backup.execute("SELECT COUNT(*) FROM payload").fetchone()[0] == 1500


def _database_with_old_backups(tmp_path, monkeypatch):
    db_path = tmp_path / "governance.db"
    monkeypatch.setattr(runner, "DB_PATH", str(db_path))
    with closing(sqlite3.connect(db_path)) as db:
        db.execute("CREATE TABLE app_settings(key TEXT PRIMARY KEY, value TEXT)")
        db.commit()
    backup_dir = tmp_path / "backups"
    backup_dir.mkdir()
    old = [
        "governance_20200101_000000.db",
        "governance_20200102_000000.db",
        "governance_20200103_000000.db",
    ]
    kept_by_hand = ["governance_before_migration.db", "notes.txt"]
    for name in old + kept_by_hand:
        (backup_dir / name).write_bytes(b"old")
    return backup_dir, old, kept_by_hand


def test_backup_keeps_every_earlier_backup_by_default(tmp_path, monkeypatch):
    backup_dir, old, kept_by_hand = _database_with_old_backups(tmp_path, monkeypatch)

    runner._backup_db()

    timestamped = _timestamped_backups(backup_dir)
    assert timestamped[:3] == old and len(timestamped) == 4
    assert all((backup_dir / name).exists() for name in kept_by_hand)


def test_backup_prunes_to_the_newest_when_keep_is_given(tmp_path, monkeypatch):
    backup_dir, old, kept_by_hand = _database_with_old_backups(tmp_path, monkeypatch)

    runner._backup_db(keep=2)

    timestamped = _timestamped_backups(backup_dir)
    assert len(timestamped) == 2
    assert timestamped[0] == old[-1]
    assert timestamped[1] > old[-1]
    # Only the app's own timestamped backups are ever pruned.
    assert all((backup_dir / name).exists() for name in kept_by_hand)

    # A misconfigured zero can never delete the backup that was just written.
    runner._backup_db(keep=0)

    assert len(_timestamped_backups(backup_dir)) == 1


def test_failed_backup_never_prunes_earlier_backups(tmp_path, monkeypatch):
    backup_dir, old, _kept_by_hand = _database_with_old_backups(tmp_path, monkeypatch)
    (tmp_path / "governance.db").write_bytes(b"not a database" * 64)

    runner._backup_db(keep=1)

    assert _timestamped_backups(backup_dir) == old
    assert not [path for path in backup_dir.iterdir() if path.suffix == ".tmp"]


def test_scan_backups_are_ignored_by_git():
    ignore_file = Path(__file__).resolve().parents[1] / ".gitignore"

    assert "backups/" in ignore_file.read_text(encoding="utf-8").splitlines()


# S-19: scan-run lookup, host-only folder opening.

COLLEAGUE = ("203.0.113.9", 50000)


def test_unknown_scan_run_is_a_404(audit_db):
    client = TestClient(main.app)
    with database.get_db() as db:
        scan_id = db.execute(
            "INSERT INTO scan_runs(started_at, status) VALUES ('2026-11-01T00:00:00+00:00', 'completed')"
        ).lastrowid

    missing = client.get(f"/api/scanner/runs/{scan_id + 1}")
    found = client.get(f"/api/scanner/runs/{scan_id}")

    assert missing.status_code == 404
    assert missing.json() == {"detail": "Scan run not found"}
    assert found.status_code == 200
    assert found.json()["id"] == scan_id


def test_only_the_host_pc_can_open_a_folder(audit_db, monkeypatch, tmp_path):
    monkeypatch.setattr(user_identity, "resolve_hostname", lambda ip: None)
    user_identity.clear_cache()
    launched = []
    monkeypatch.setattr(
        scanner_router.subprocess, "Popen", lambda command: launched.append(command)
    )
    probed = []
    real_is_file = Path.is_file
    monkeypatch.setattr(
        Path,
        "is_file",
        lambda self, **kwargs: probed.append(str(self)) or real_is_file(self, **kwargs),
    )
    body = {"path": str(tmp_path)}

    colleague = TestClient(main.app, client=COLLEAGUE).post("/api/scanner/open-path", json=body)

    assert colleague.status_code == 403
    assert colleague.json() == {
        "detail": "Only the host PC can open folders. On the host PC, open Metronome as http://localhost:8000."}
    assert launched == []
    assert str(tmp_path) not in probed

    host = TestClient(main.app).post("/api/scanner/open-path", json=body)

    assert host.status_code == 200
    assert host.json() == {"status": "ok", "opened": str(tmp_path)}
    assert len(launched) == 1 and launched[0][-1] == str(tmp_path)


# S-09: a stalled scanner module that then fails is notified once.


@pytest.fixture
def outlook(audit_db, monkeypatch):
    """Record scanner emails instead of handing them to Outlook."""
    from app.routers import email

    subjects = []

    def launch(messages, mode, purpose):
        with database.get_db() as db:
            dispatch_id = db.execute(
                """INSERT INTO outlook_dispatches
                       (purpose, task_name, payload_path, receipt_path, status, message_count)
                   VALUES (?, ?, 'payload', 'receipt', 'pending', 1)""",
                (purpose, f"scanner-test-{len(subjects)}"),
            ).lastrowid
        subjects.append(messages[0]["subject"])
        return {"id": int(dispatch_id), "status": "pending"}

    monkeypatch.setattr(email, "launch_outlook_dispatch", launch)
    notifications.save_notification_settings(["ops@example.com"])
    return subjects


def _stalled_then_failed_run(module_key, job_type):
    job_id = jobs.create_job(job_type)
    run_id = modules.create_module_run(module_key, scanner_job_id=job_id)
    quiet_since = (
        datetime.now(timezone.utc) - timedelta(seconds=modules.STALE_AFTER_SECONDS + 60)
    ).isoformat(timespec="seconds")
    with database.get_db() as db:
        db.execute(
            "UPDATE scanner_module_runs SET heartbeat_at=? WHERE id=?", (quiet_since, run_id)
        )
    assert notifications.notify_stalled_module_runs()["stalled"] == 1
    modules.finish_module_run(
        run_id,
        status="failed",
        summary="Report discovery failed.",
        details={"status": "failed", "error": "report root unavailable"},
    )
    return job_id, run_id


def test_full_scan_failure_email_follows_a_stall_email_once(outlook):
    job_id, run_id = _stalled_then_failed_run("postgres_lineage", "full_scan")

    first = notifications.notify_full_refresh_failures(job_id)
    second = notifications.notify_full_refresh_failures(job_id)

    assert outlook == ["Metronome: Scanner work stalled", "Metronome: Scanner module failure"]
    assert first["status"] == "pending"
    assert second == {"status": "not_applicable", "dispatch_id": None}
    assert modules.get_module_run(run_id)["notification_dispatch_id"] == first["dispatch_id"]
    assert notifications.notify_stalled_module_runs()["stalled"] == 0


def test_standalone_failure_email_follows_a_stall_email_once(outlook):
    _job_id, run_id = _stalled_then_failed_run("source_freshness", "source_freshness")

    first = notifications.notify_standalone_failure(run_id)
    second = notifications.notify_standalone_failure(run_id)

    assert outlook == ["Metronome: Scanner work stalled", "Metronome: Scanner module failure"]
    assert first["status"] == "pending"
    assert second == {"status": "not_applicable", "dispatch_id": None}


# S-01: archiving and restoring a PostgreSQL source must never break scans.

NOW = "2026-11-01T00:00:00+00:00"


def _operator():
    return types.SimpleNamespace(state=types.SimpleNamespace(actor="Operator"))


def _orders_sources():
    """Every source row holding the warehouse sales.orders identity."""
    with database.get_db() as db:
        return [
            (int(row["source_id"]), bool(row["archived"]))
            for row in exact_identity_rows(
                db,
                server="db.internal",
                database="warehouse",
                schema="sales",
                relation="orders",
                include_archived=True,
            )
        ]


def _two_sources_with_one_identity(*, first_archived):
    with database.get_db() as db:
        for source_id, name, archived in (
            (1, "sales.orders", int(first_archived)),
            (2, "sales.orders [warehouse@db.internal]", 0),
        ):
            db.execute(
                """INSERT INTO sources(id, name, type, discovered_by, archived)
                   VALUES (?, ?, 'postgresql', 'scan', ?)""",
                (source_id, name, archived),
            )
            claim = upsert_postgres_identity(
                db,
                source_id=source_id,
                server="db.internal",
                database="warehouse",
                schema="sales",
                relation="orders",
                verified_at=NOW,
            )
            assert claim["status"] == "claimed"


def test_archive_then_restore_of_a_postgres_source_keeps_every_scan_working(
    audit_db, monkeypatch
):
    with database.get_db() as db:
        orders_id = db.execute(
            """INSERT INTO sources(name, type, discovered_by, archived)
               VALUES ('sales.orders', 'postgresql', 'scan', 0)"""
        ).lastrowid
        claim = upsert_postgres_identity(
            db,
            source_id=orders_id,
            server="db.internal",
            database="warehouse",
            schema="sales",
            relation="orders",
            verified_at=NOW,
        )
        assert claim["status"] == "claimed"
        budget_id = db.execute(
            """INSERT INTO sources(name, type, connection_info, discovered_by, archived)
               VALUES ('budget.xlsx', 'excel', '//share/finance/budget.xlsx', 'scan', 0)"""
        ).lastrowid

    first = _run_scan(monkeypatch)
    assert _orders_sources() == [(orders_id, False)]

    # The operator archives both sources.
    for source_id in (orders_id, budget_id):
        assert archive.toggle_archive("source", source_id, _operator())["archived"] is True

    second = _run_scan(monkeypatch)

    # No twin: the PostgreSQL row is reused and stays archived, exactly like
    # the archived Excel row.
    assert _orders_sources() == [(orders_id, True)]
    with database.get_db() as db:
        assert db.execute("SELECT COUNT(*) FROM sources").fetchone()[0] == 2
        assert db.execute(
            "SELECT archived FROM sources WHERE id=?", (budget_id,)
        ).fetchone()["archived"] == 1

    assert archive.toggle_archive("source", orders_id, _operator())["archived"] is False

    third = _run_scan(monkeypatch)
    fourth = _run_scan(monkeypatch)

    assert [scan["status"] for scan in (first, second, third, fourth)] == ["completed"] * 4
    assert _orders_sources() == [(orders_id, False)]


def test_restoring_a_source_whose_identity_is_already_active_is_refused(audit_db):
    _two_sources_with_one_identity(first_archived=True)

    with pytest.raises(HTTPException) as refused:
        archive.toggle_archive("source", 1, _operator())

    assert refused.value.status_code == 409
    assert '"sales.orders [warehouse@db.internal]" (id 2)' in refused.value.detail
    assert _orders_sources() == [(1, True), (2, False)]

    # Once the operator archives the other row, the original can come back.
    assert archive.toggle_archive("source", 2, _operator())["archived"] is True
    assert archive.toggle_archive("source", 1, _operator())["archived"] is False
    assert _orders_sources() == [(1, False), (2, True)]


def test_restore_refusal_reaches_the_browser_as_a_409(audit_db):
    _two_sources_with_one_identity(first_archived=True)

    response = TestClient(main.app).post("/api/archive/source/1")

    assert response.status_code == 409
    assert "sales.orders [warehouse@db.internal]" in response.json()["detail"]
    assert _orders_sources() == [(1, True), (2, False)]


def test_core_scan_failure_still_rolls_back_and_is_redacted(audit_db, monkeypatch):
    # The ambiguous-identity abort used to cover this contract; keep it pinned.
    def fail(*_args, **_kwargs):
        raise RuntimeError("password=core-secret")

    monkeypatch.setattr(runner, "reconcile_all_flow_targets", fail)

    result = _run_scan(monkeypatch)

    assert result["status"] == "failed"
    assert result["error"] == "Redacted; review server logs."
    assert result["components"]["core"]["status"] == "failed"
    assert result["components"]["core"]["error"] == "Redacted; review server logs."
    with database.get_db() as db:
        assert db.execute("SELECT COUNT(*) FROM reports").fetchone()[0] == 0
        assert db.execute("SELECT COUNT(*) FROM sources").fetchone()[0] == 0
        scan = db.execute(
            "SELECT status, components_json, log FROM scan_runs WHERE id=?",
            (result["scan_id"],),
        ).fetchone()
    persisted_components = json.loads(scan["components_json"])
    assert scan["status"] == "failed"
    assert scan["log"] == "The scan failed at its first step; review server logs."
    assert persisted_components["core"]["status"] == "failed"
    assert persisted_components["core"]["error"] == "Redacted; review server logs."
