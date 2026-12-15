"""Regression tests for the scanner/probe audit findings (S-10 to S-19, F-23).

Every test uses synthetic fixtures: a disposable SQLite database and fake
PostgreSQL clients. Nothing here reaches a live system.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from app import database


@pytest.fixture
def audit_db(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "DB_PATH", str(tmp_path / "governance.db"))
    database.init_db()
    yield


def _iso(delta: timedelta = timedelta(0)) -> str:
    return (datetime.now(timezone.utc) - delta).isoformat()


# ---------------------------------------------------------------------------
# S-19: proxy credentials, pg_cron run-history bound
# ---------------------------------------------------------------------------

def test_s19b_resolved_system_proxy_is_logged_without_credentials(monkeypatch, caplog):
    import logging
    from types import SimpleNamespace

    from app import outbound_proxy

    monkeypatch.setattr(outbound_proxy, "OUTBOUND_PROXY", "")
    for name in ("HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(outbound_proxy, "_PROXY_CACHE", {})
    monkeypatch.setattr(outbound_proxy.platform, "system", lambda: "Windows")
    monkeypatch.setattr(
        outbound_proxy.subprocess,
        "run",
        lambda *_args, **_kwargs: SimpleNamespace(
            stdout="http://svc-user:s3cr3t@proxy.internal:8080/\n"
        ),
    )

    with caplog.at_level(logging.INFO, logger=outbound_proxy.logger.name):
        proxy = outbound_proxy.resolve_proxy("https://api.github.com/repos")

    # The caller still gets the working address, credentials included.
    assert proxy == "http://svc-user:s3cr3t@proxy.internal:8080"
    assert "Outbound proxy for api.github.com: http://proxy.internal:8080" in caplog.text
    assert "s3cr3t" not in caplog.text
    assert "svc-user" not in caplog.text


@pytest.mark.parametrize(
    ("proxy", "shown"),
    [
        ("http://proxy.internal:8080", "http://proxy.internal:8080"),
        ("http://user:p@ss@proxy.internal:8080", "http://proxy.internal:8080"),
        ("user:secret@proxy.internal:8080", "proxy.internal:8080"),
        ("http://user@proxy.internal:8080/path", "http://proxy.internal:8080/path"),
        ("http://user:pa/ss@proxy.internal:8080", "http://proxy.internal:8080"),
        ("user:p://ss@proxy.internal:8080", "proxy.internal:8080"),
        (None, ""),
    ],
    ids=[
        "no-userinfo",
        "user-and-password",
        "no-scheme",
        "user-only",
        "slash-in-password",
        "scheme-like-password",
        "no-proxy",
    ],
)
def test_s19b_proxy_display_strips_only_the_userinfo(proxy, shown):
    from app import outbound_proxy

    assert outbound_proxy._proxy_for_display(proxy) == shown


def test_s19c_pg_cron_run_history_query_is_bounded_and_read_only(audit_db, monkeypatch):
    from app.scanner import pg_cron

    executed = []

    class Cursor:
        query = ""

        def execute(self, query):
            self.query = str(query)
            executed.append(self.query)

        def fetchone(self):
            if "FROM pg_extension" in self.query:
                return (True, True, True, True, True)
            if "current_setting('cron.timezone'" in self.query:
                return (None, "UTC")
            return None

        def fetchall(self):
            if "FROM cron.job ORDER BY" in self.query:
                return [
                    (
                        17,
                        "15 6 * * *",
                        'REFRESH MATERIALIZED VIEW "sales"."daily_totals"',
                        "staging",
                        "cron_user",
                        True,
                    )
                ]
            return []

    class Connection:
        def cursor(self):
            return Cursor()

        def close(self):
            pass

    monkeypatch.setattr(pg_cron, "PGHOST", "primary.internal")
    monkeypatch.setattr(pg_cron, "PGPORT", 5432)
    monkeypatch.setattr(pg_cron, "_get_pg_connection", lambda: Connection())

    pg_cron.scan_pg_cron()

    history = [query for query in executed if "cron.job_run_details" in query]
    assert len(history) == 1
    statement = " ".join(history[0].split())
    assert statement.startswith("SELECT DISTINCT ON (jobid)")
    assert "WHERE start_time >= now() - interval '7 days'" in statement
    for query in executed:
        assert query.lstrip().upper().startswith("SELECT")


# ---------------------------------------------------------------------------
# Prober fixtures shared by S-10, S-13 and S-14
# ---------------------------------------------------------------------------

PROBE_NOW = "2026-09-06T02:00:00+00:00"
# 21:30 UTC on 5 September is 01:30 on 6 September in Dubai (UTC+4, no DST).
LATE_EVENING_UTC = datetime(2026, 9, 5, 21, 30, tzinfo=timezone.utc)


def _seed_source(db, source_id, name, source_type="postgresql", **fields):
    columns = ["id", "name", "type", "connection_info", "discovered_by", "archived", *fields]
    values = [source_id, name, source_type, name, "test", 0, *fields.values()]
    db.execute(
        f"INSERT INTO sources ({', '.join(columns)}) VALUES ({', '.join('?' for _ in values)})",
        values,
    )


def _seed_probe(db, source_id, last_data_at, probed_at=PROBE_NOW, status="fresh", row_count=10):
    db.execute(
        """INSERT INTO source_probes (source_id, probed_at, last_data_at, row_count, status)
           VALUES (?, ?, ?, ?, ?)""",
        (source_id, probed_at, last_data_at, row_count, status),
    )


def _sql_text(query) -> str:
    """Render a psycopg2 composable without a live connection."""
    from psycopg2 import sql

    if isinstance(query, sql.Composed):
        return "".join(_sql_text(part) for part in query.seq)
    if isinstance(query, sql.Identifier):
        return ".".join(f'"{part}"' for part in query.strings)
    if isinstance(query, sql.SQL):
        return query.string
    return str(query)


class _ProbePgCursor:
    """Answers the prober's per-relation SELECTs from a relation -> row map."""

    def __init__(self, connection):
        self.connection = connection
        self.row = None

    def execute(self, query, params=None):
        text = _sql_text(query)
        self.connection.queries.append(text)
        for relation, answer in self.connection.answers.items():
            if f'"{relation}"' in text:
                self.row = answer(text) if callable(answer) else answer
                return
        raise AssertionError(f"Unexpected PostgreSQL query: {text}")

    def fetchone(self):
        return self.row


class _ProbePgConnection:
    def __init__(self, answers):
        self.answers = answers
        self.queries = []
        self.closed = False

    def cursor(self):
        return _ProbePgCursor(self)

    def close(self):
        self.closed = True


def _run_pg_probe(monkeypatch, connection):
    from app.checks import data_quality
    from app.scanner import prober

    monkeypatch.setattr(prober, "PGHOST", "primary.internal")
    monkeypatch.setattr(prober, "PGPORT", 5432)
    monkeypatch.setattr(prober, "UPLOAD_PGHOST", "")
    monkeypatch.setattr(prober, "_get_pg_connection", lambda *, database=None: connection)
    monkeypatch.setattr(data_quality, "run_quality_checks", lambda: {})
    return prober.run_probe()


def _seed_pg_source(db, source_id, relation, kind="table", **fields):
    from app.source_identity import upsert_postgres_identity

    _seed_source(db, source_id, f"primary.internal/warehouse/sales.{relation}", **fields)
    result = upsert_postgres_identity(
        db,
        source_id=source_id,
        server="primary.internal",
        database="warehouse",
        schema="sales",
        relation=relation,
        relation_kind=kind,
        verified_at=PROBE_NOW,
    )
    assert result["status"] in {"claimed", "refreshed"}


def _latest_probe(source_id) -> dict:
    with database.get_db() as db:
        return dict(
            db.execute(
                """SELECT status, row_count, message, CAST(last_data_at AS TEXT) AS last_data_at
                     FROM source_probes WHERE source_id = ? ORDER BY id DESC LIMIT 1""",
                (source_id,),
            ).fetchone()
        )


# ---------------------------------------------------------------------------
# S-10: alert and status text shows Dubai time; storage stays UTC
# ---------------------------------------------------------------------------

def test_s10_file_probe_message_shows_dubai_time_and_stores_utc(audit_db, tmp_path):
    import os

    from app.scanner import prober

    path = tmp_path / "orders.csv"
    path.write_text("id\n1\n2\n", encoding="utf-8")
    os.utime(path, (LATE_EVENING_UTC.timestamp(), LATE_EVENING_UTC.timestamp()))

    with database.get_db() as db:
        _seed_source(db, 1, str(path), source_type="csv")
        prober._probe_file_source(db, 1, str(path), PROBE_NOW, {"type": None})

    probe = _latest_probe(1)
    assert probe["message"].startswith("File modified: 2026-09-06 01:30 Dubai time (2 rows)")
    assert probe["message"].count("Dubai time") == 1
    assert probe["last_data_at"] == "2026-09-05T21:30:00+00:00"


def test_s10_postgres_probe_message_shows_dubai_time_not_the_session_zone(audit_db, monkeypatch):
    # The driver returns the commit timestamp in the database session's zone.
    session_zone = timezone(timedelta(hours=-5))
    last_write = LATE_EVENING_UTC.astimezone(session_zone)
    with database.get_db() as db:
        _seed_pg_source(db, 1, "orders")

    _run_pg_probe(monkeypatch, _ProbePgConnection({"orders": (last_write, 1234)}))

    probe = _latest_probe(1)
    assert probe["message"].startswith("Last write: 2026-09-06 01:30 Dubai time (1,234 rows)")
    assert probe["message"].count("Dubai time") == 1
    # Stored exactly as before: the instant as PostgreSQL returned it.
    assert probe["last_data_at"] == last_write.isoformat()


def test_s10_dependency_alert_shows_dubai_time_and_still_dedupes_and_resolves(audit_db):
    from app.scanner import prober

    with database.get_db() as db:
        _seed_source(db, 1, "primary.internal/warehouse/sales.daily_mv")
        _seed_source(db, 2, "primary.internal/warehouse/sales.orders")
        db.execute(
            """INSERT INTO source_dependencies (source_id, depends_on_id, discovered_by, created_at)
               VALUES (1, 2, 'test', ?)""",
            (PROBE_NOW,),
        )
        _seed_probe(db, 1, "2026-09-05T20:00:00+00:00")
        _seed_probe(db, 2, "2026-09-05T23:30:00+00:00")

        prober._check_dependency_freshness(db, PROBE_NOW, [])
        prober._check_dependency_freshness(db, PROBE_NOW, [])
        alerts = db.execute("SELECT message, resolution_status FROM alerts").fetchall()
        assert [(row["message"], row["resolution_status"]) for row in alerts] == [
            (
                "Upstream sales.orders has data from 2026-09-06 03:30 but MV sales.daily_mv "
                "last refreshed 2026-09-06 00:00 (Dubai time, 3h behind)",
                None,
            )
        ]

        # The materialized view catches up: the alert written above is found and closed.
        _seed_probe(db, 1, "2026-09-06T00:30:00+00:00", probed_at="2026-09-06T03:00:00+00:00")
        prober._check_dependency_freshness(db, "2026-09-06T03:00:00+00:00", [])
        assert db.execute("SELECT resolution_status FROM alerts").fetchone()[0] == "resolved"


# ---------------------------------------------------------------------------
# S-13: a timed rule that is not due yet is not "fresh" without any evidence
# ---------------------------------------------------------------------------

def _timed_rule(baseline: datetime) -> dict:
    return {
        "type": "daily",
        "time": "06:00",
        "days": [],
        "day": None,
        "timezone": "Asia/Dubai",
        "baseline_at": baseline.isoformat(),
        "description": "daily",
    }


def test_s13_pending_timed_rule_without_evidence_is_unknown_not_fresh():
    from app.scanner import prober

    now = datetime.now(timezone.utc)
    pending = _timed_rule(now)

    assert prober._compute_status_for_rule(None, pending) == "unknown"
    assert prober._compute_status_for_rule("", pending) == "unknown"


def test_s13_every_other_timed_rule_outcome_is_unchanged():
    from app.scanner import prober

    now = datetime.now(timezone.utc)
    pending = _timed_rule(now)
    enforced = _timed_rule(now - timedelta(days=5))

    # Still inside the first grace period, with evidence from before the
    # baseline: reported fresh, as before.
    assert prober._compute_status_for_rule((now - timedelta(days=30)).isoformat(), pending) == "fresh"
    assert prober._compute_status_for_rule(now.isoformat(), pending) == "fresh"
    # An occurrence is enforceable: missing or old evidence is outdated,
    # evidence after it is fresh.
    assert prober._compute_status_for_rule(None, enforced) == "outdated"
    assert prober._compute_status_for_rule((now - timedelta(days=30)).isoformat(), enforced) == "outdated"
    assert prober._compute_status_for_rule(now.isoformat(), enforced) == "fresh"


def test_s13_newly_mapped_rule_does_not_turn_an_evidence_free_probe_fresh(audit_db):
    from app import freshness_inheritance

    with database.get_db() as db:
        _seed_source(
            db,
            1,
            "primary.internal/warehouse/sales.orders",
            freshness_mode="inherit",
            freshness_rule_status="mapped",
            freshness_rule_type="daily",
            freshness_schedule_time="06:00",
            freshness_timezone="Asia/Dubai",
            freshness_effective_from_at=_iso(),
        )
        db.execute(
            """INSERT INTO source_probes (source_id, probed_at, status, message)
               VALUES (1, ?, 'unknown', 'Query failed on exact target')""",
            (_iso(),),
        )
        freshness_inheritance._recalculate_latest_probe(db, 1)

    assert _latest_probe(1)["status"] == "unknown"


# ---------------------------------------------------------------------------
# S-14: plain views and foreign tables are probed without xmin
# ---------------------------------------------------------------------------

def _relation_without_xmin(row_count):
    """Answer like PostgreSQL does for a relation that has no xmin column."""

    def answer(text):
        if "xmin" in text:
            raise RuntimeError('column "xmin" does not exist')
        return (row_count,)

    return answer


def test_s14_views_and_foreign_tables_record_row_count_without_commit_timestamps(
    audit_db, monkeypatch
):
    with database.get_db() as db:
        _seed_pg_source(db, 1, "orders", "table")
        _seed_pg_source(db, 2, "orders_view", "view", freshness_rule_type="daily", custom_fresh_days=1)
        _seed_pg_source(db, 3, "remote_orders", "foreign_table")
        _seed_pg_source(db, 4, "orders_mv", "materialized_view")
    connection = _ProbePgConnection(
        {
            "orders": (LATE_EVENING_UTC, 10),
            "orders_view": _relation_without_xmin(7),
            "remote_orders": _relation_without_xmin(3),
            "orders_mv": (LATE_EVENING_UTC, 5),
        }
    )

    result = _run_pg_probe(monkeypatch, connection)

    view = _latest_probe(2)
    assert view["status"] == "unknown"
    assert view["row_count"] == 7
    assert view["last_data_at"] is None
    assert view["message"] == (
        "A view carries no commit timestamps, so its freshness cannot be read here; "
        "set the freshness rule on the tables underneath (7 rows)"
    )
    foreign = _latest_probe(3)
    assert foreign["status"] == "unknown"
    assert foreign["row_count"] == 3
    assert foreign["message"].startswith("A foreign table carries no commit timestamps")
    assert result["statuses"]["unknown"] == 2

    # Tables and materialized views are probed exactly as before.
    for source_id, rows in ((1, 10), (4, 5)):
        probe = _latest_probe(source_id)
        assert probe["message"].startswith("Last write: ")
        assert probe["row_count"] == rows
        assert probe["last_data_at"] == LATE_EVENING_UTC.isoformat()

    by_relation = {
        relation: [query for query in connection.queries if f'"{relation}"' in query]
        for relation in ("orders", "orders_view", "remote_orders", "orders_mv")
    }
    assert by_relation["orders_view"] == ['SELECT COUNT(*) AS row_count FROM "sales"."orders_view"']
    assert by_relation["remote_orders"] == ['SELECT COUNT(*) AS row_count FROM "sales"."remote_orders"']
    assert "pg_xact_commit_timestamp(xmin)" in by_relation["orders"][0]
    assert "pg_xact_commit_timestamp(xmin)" in by_relation["orders_mv"][0]
    # The probe credentials stay read-only: nothing but SELECT is sent.
    assert all(query.startswith("SELECT ") for query in connection.queries)
    with database.get_db() as db:
        assert db.execute(
            "SELECT COUNT(*) FROM actions WHERE source_id IN (2, 3)"
        ).fetchone()[0] == 0


# ---------------------------------------------------------------------------
# S-11: no SQLite write transaction is open while a PostgreSQL check runs
# ---------------------------------------------------------------------------

def test_s11_quality_run_releases_the_sqlite_write_lock_before_each_postgres_query(
    audit_db, monkeypatch
):
    import json
    import sqlite3

    from app.checks import data_quality

    with database.get_db() as db:
        _seed_source(db, 1, "Orders file", source_type="excel")
        _seed_probe(db, 1, None, row_count=50)
        _seed_pg_source(db, 2, "orders")
        db.execute(
            """INSERT INTO checks (id, name, source_id, type, config, severity, enabled)
               VALUES (1, 'Enough rows', 1, 'row_count_range', ?, 'critical', 1)""",
            (json.dumps({"min_rows": 100}),),
        )
        for check_id in (2, 3):
            db.execute(
                """INSERT INTO checks (id, name, source_id, type, config, severity, enabled)
                   VALUES (?, 'Null rate', 2, 'null_rate', ?, 'warning', 1)""",
                (check_id, json.dumps({"column": "customer_id", "max_null_pct": 5})),
            )

    seen_during_postgres = []

    class Cursor:
        def execute(self, query, params=None):
            assert _sql_text(query).startswith("SELECT ")
            # What another writer (a Flow run, a scan heartbeat) would meet
            # while this PostgreSQL query is running.
            other = sqlite3.connect(database.DB_PATH, timeout=0)
            try:
                committed = other.execute(
                    "SELECT COUNT(*) FROM check_results"
                ).fetchone()[0]
                actions = other.execute(
                    "SELECT COUNT(*) FROM actions WHERE type = 'data_quality'"
                ).fetchone()[0]
                try:
                    other.execute("BEGIN IMMEDIATE")
                    other.rollback()
                    blocked = False
                except sqlite3.OperationalError:
                    blocked = True
            finally:
                other.close()
            seen_during_postgres.append((blocked, committed, actions))

        def fetchone(self):
            return (200, 50)

    class Connection:
        def cursor(self):
            return Cursor()

        def close(self):
            pass

    monkeypatch.setattr(data_quality, "PGHOST", "primary.internal")
    monkeypatch.setattr(data_quality, "PGPORT", 5432)
    monkeypatch.setattr(data_quality, "UPLOAD_PGHOST", "")
    monkeypatch.setattr(data_quality, "_get_pg_connection", lambda *, database=None: Connection())

    result = data_quality.run_quality_checks()

    assert result["total"] == 3
    assert result["fail"] == 3
    # During each PostgreSQL query the write lock is free and every earlier
    # check's result and incident are already committed together.
    assert seen_during_postgres == [(False, 1, 1), (False, 2, 2)]
    with database.get_db() as db:
        assert db.execute("SELECT COUNT(*) FROM check_results").fetchone()[0] == 3
        assert db.execute(
            "SELECT COUNT(*) FROM actions WHERE type = 'data_quality' AND status = 'open'"
        ).fetchone()[0] == 3
        assert db.execute(
            "SELECT COUNT(*) FROM checks WHERE updated_at = (SELECT MAX(ran_at) FROM check_results)"
        ).fetchone()[0] == 3


# ---------------------------------------------------------------------------
# S-12: the manual materialized-view refresh has lock and statement limits
# ---------------------------------------------------------------------------

class _PgError(Exception):
    """Shaped like a psycopg2 error: a message plus an SQLSTATE."""

    def __init__(self, message, pgcode):
        super().__init__(message)
        self.pgcode = pgcode


class _RefreshEngine:
    """Records what the manual refresh sends through the Flow SQL engine."""

    def __init__(self, refresh_error=None):
        self.statements = []
        self.refresh_error = refresh_error
        self.disposed = False

    def _connection(self):
        engine = self

        class Result:
            def fetchone(self):
                return (1,)

        class Connection:
            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc, traceback):
                return False

            def execute(self, statement, params=None):
                text = str(statement)
                engine.statements.append(text)
                if text.startswith("REFRESH") and engine.refresh_error is not None:
                    raise engine.refresh_error
                return Result()

        return Connection()

    def begin(self):
        return self._connection()

    def connect(self):
        return self._connection()

    def dispose(self):
        self.disposed = True


@pytest.fixture
def refreshable_view(audit_db, monkeypatch):
    from app import flow_sql
    from app.routers import materialized_views
    from app.source_identity import upsert_postgres_identity

    monkeypatch.setattr(materialized_views, "UPLOAD_PGHOST", "flow.internal")
    monkeypatch.setattr(materialized_views, "UPLOAD_PGPORT", 5432)
    with database.get_db() as db:
        _seed_source(db, 1, "flow.internal/warehouse/sales.daily_totals")
        upsert_postgres_identity(
            db,
            source_id=1,
            server="flow.internal",
            database="warehouse",
            schema="sales",
            relation="daily_totals",
            relation_kind="materialized_view",
            verified_at=PROBE_NOW,
        )

    def install(engine):
        databases = []

        def factory(database_name, credentials=None):
            databases.append(database_name)
            return engine

        # flow_sql._engine is the DG_UPLOAD_PG* connection, never the probe one.
        monkeypatch.setattr(flow_sql, "_engine", factory)
        return databases

    return install


def _refresh_request():
    from types import SimpleNamespace

    return SimpleNamespace(state=SimpleNamespace(actor="Test User"))


def test_s12_manual_view_refresh_sets_lock_and_statement_timeouts_first(refreshable_view):
    from app import flow_view_refresh
    from app.routers import materialized_views

    engine = _RefreshEngine()
    databases = refreshable_view(engine)

    result = materialized_views.refresh_materialized_view(1, _refresh_request())

    assert result == {"refreshed": "warehouse.sales.daily_totals", "source_id": 1}
    assert databases == ["warehouse"]
    assert engine.disposed is True
    assert engine.statements[-3:] == [
        f"SET LOCAL lock_timeout = '{flow_view_refresh.LOCK_TIMEOUT_MS}ms'",
        f"SET LOCAL statement_timeout = '{flow_view_refresh.STATEMENT_TIMEOUT_MS}ms'",
        'REFRESH MATERIALIZED VIEW "sales"."daily_totals"',
    ]


@pytest.mark.parametrize(
    ("error", "status_code", "explanation"),
    [
        (
            _PgError("canceling statement due to lock timeout", "55P03"),
            409,
            "kept the view locked for more than 10 minutes",
        ),
        (
            _PgError("canceling statement due to statement timeout", "57014"),
            504,
            "stopped after running for 60 minutes (statement timeout)",
        ),
    ],
    ids=["lock-timeout", "statement-timeout"],
)
def test_s12_view_refresh_timeout_is_explained(refreshable_view, error, status_code, explanation):
    from fastapi import HTTPException

    from app.routers import materialized_views

    engine = _RefreshEngine(refresh_error=error)
    refreshable_view(engine)

    with pytest.raises(HTTPException) as raised:
        materialized_views.refresh_materialized_view(1, _refresh_request())

    assert raised.value.status_code == status_code
    assert explanation in raised.value.detail
    assert "canceling statement" not in raised.value.detail
    assert engine.disposed is True


def test_s12_other_refresh_failures_keep_the_existing_502_message(refreshable_view):
    from fastapi import HTTPException

    from app.routers import materialized_views

    engine = _RefreshEngine(refresh_error=_PgError("permission denied for materialized view", "42501"))
    refreshable_view(engine)

    with pytest.raises(HTTPException) as raised:
        materialized_views.refresh_materialized_view(1, _refresh_request())

    assert raised.value.status_code == 502
    assert raised.value.detail.startswith("Materialized view refresh failed: ")
    assert "permission denied" in raised.value.detail


# ---------------------------------------------------------------------------
# F-23: trend buckets use the Dubai calendar date they are labelled with
# ---------------------------------------------------------------------------

def _dubai_yesterday_instants():
    """Two UTC instants on yesterday's Dubai date: 01:30 and 12:00 Dubai time."""
    from zoneinfo import ZoneInfo

    from app import flow_clock

    yesterday = flow_clock.dubai_today() - timedelta(days=1)
    zone = ZoneInfo(flow_clock.TIMEZONE)
    small_hours = datetime(yesterday.year, yesterday.month, yesterday.day, 1, 30, tzinfo=zone)
    midday = small_hours.replace(hour=12, minute=0)
    return yesterday, small_hours.astimezone(timezone.utc), midday.astimezone(timezone.utc)


def test_f23_alert_trend_counts_small_hours_events_on_their_dubai_day(audit_db):
    from app.routers import schedules

    yesterday, small_hours_utc, midday_utc = _dubai_yesterday_instants()
    # 01:30 in Dubai is still the previous calendar day in UTC.
    assert small_hours_utc.date() == yesterday - timedelta(days=1)
    with database.get_db() as db:
        db.execute(
            "INSERT INTO alerts (severity, message, created_at) VALUES ('warning', 'iso', ?)",
            (small_hours_utc.isoformat(),),
        )
        db.execute(
            "INSERT INTO alerts (severity, message, created_at) VALUES ('warning', 'legacy', ?)",
            ((small_hours_utc + timedelta(minutes=5)).strftime("%Y-%m-%d %H:%M:%S"),),
        )
        db.execute(
            "INSERT INTO alerts (severity, message, created_at) VALUES ('warning', 'midday', ?)",
            (midday_utc.isoformat(),),
        )

    trend = {item["day"]: item["count"] for item in schedules.get_alert_trend()}

    assert len(trend) == 30
    assert trend[yesterday.isoformat()] == 3
    assert trend[(yesterday - timedelta(days=1)).isoformat()] == 0


def test_f23_health_trend_places_a_small_hours_probe_on_its_dubai_day(audit_db):
    from app.routers import schedules

    yesterday, small_hours_utc, _midday_utc = _dubai_yesterday_instants()
    with database.get_db() as db:
        db.execute(
            """INSERT INTO probe_runs
                   (started_at, finished_at, sources_probed, fresh, stale,
                    outdated, unknown, no_rule, status, log)
               VALUES (?, ?, 4, 3, 0, 1, 0, 0, 'completed', '')""",
            (small_hours_utc.isoformat(), small_hours_utc.isoformat()),
        )

    trend = schedules.get_health_trend()

    # The series starts on the first Dubai day that has a probe, not the day before.
    assert trend[0] == {"day": yesterday.isoformat(), "healthy": 3, "degraded": 1, "unknown": 0}
    assert (yesterday - timedelta(days=1)).isoformat() not in {item["day"] for item in trend}
