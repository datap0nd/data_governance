"""Data up to queries against a real PostgreSQL, in an explicitly disposable database.

What a query can and cannot do is PostgreSQL's own decision, so these ask it:
the sessions are the ones the application opens, on a table made for the test.
"""
from __future__ import annotations

import os
import uuid

import pytest
from sqlalchemy.engine import make_url

from app import data_overview as overview, database
from app.scanner import prober
from app.source_identity import postgres_server_identity
from test_flow_validation import flow_db  # noqa: F401  (fixture)

pytestmark = pytest.mark.usefixtures("skip_flow_files")


@pytest.fixture
def pg(flow_db, monkeypatch):  # noqa: F811
    dsn = os.environ.get("METRONOME_TEST_POSTGRES_DSN")
    if not dsn:
        pytest.skip("Dedicated disposable PostgreSQL fixture not configured; runs in PostgreSQL CI jobs.")
    import psycopg2

    url = make_url(dsn)
    assert url.host in {"127.0.0.1", "localhost"} and (url.database or "").startswith("metronome_test_"), \
        "Use only a local disposable test database."
    port = str(url.port or 5432)
    admin = psycopg2.connect(host=url.host, port=port, user=url.username, password=url.password, database=url.database)
    admin.autocommit = True
    schema = "up_to_" + uuid.uuid4().hex[:10]
    cursor = admin.cursor()
    cursor.execute(f"CREATE SCHEMA {schema}")
    cursor.execute(f"CREATE TABLE {schema}.sales (week_end date, note text)")
    cursor.execute(f"INSERT INTO {schema}.sales VALUES ('2026-12-06', 'a'), ('2026-12-13', 'b')")
    cursor.execute(f"CREATE SEQUENCE {schema}.ticket")

    # The Flow upload account is the one that may write, so the queries are sent as that account.
    for name, value in (("PGHOST", ""), ("UPLOAD_PGHOST", url.host), ("UPLOAD_PGPORT", port), ("UPLOAD_PGUSER", url.username),
                        ("UPLOAD_PGPASSWORD", url.password or ""), ("UPLOAD_PGDATABASE", url.database)):
        monkeypatch.setattr(prober, name, value)
    server = postgres_server_identity(url.host, port)

    def relation(name):
        with database.get_db() as db:
            source = db.execute("INSERT INTO sources (name, type, discovered_by) VALUES (?, 'postgresql', 'pg_deps')",
                                (f"{url.database}.{schema}.{name}",)).lastrowid
            db.execute(
                """INSERT INTO source_postgres_identities (source_id, server_name, database_name, schema_name, relation_name, relation_kind)
                   VALUES (?, ?, ?, ?, ?, 'table')""", (source, server, url.database, schema, name))
        return source

    def rows():
        cursor.execute(f"SELECT count(*) FROM {schema}.sales")
        return cursor.fetchone()[0]

    try:
        yield type("Pg", (), {"schema": schema, "relation": staticmethod(relation), "rows": staticmethod(rows)})
    finally:
        cursor.execute(f"DROP SCHEMA {schema} CASCADE")
        admin.close()


def _read(pg, *queries):
    """Save one query per relation, in this order, read them all in one pass and return each answer."""
    sources = [pg.relation(f"relation_{index}") for index in range(len(queries))]
    for source, query in zip(sources, queries):
        overview.save(source, query, True, "Ana Costa")
    overview.read(sources)
    return [overview.up_to_of(source) for source in sources]


def test_a_query_returns_the_value_of_a_real_table(pg):
    answer, = _read(pg, f"SELECT max(week_end) FROM {pg.schema}.sales")
    assert (answer["state"], answer["data_up_to"], answer["error"]) == ("value", "2026-12-13", None)


def test_a_query_cannot_make_the_session_writable_for_the_query_after_it(pg):
    switched, deleted, default, kept = _read(
        pg,
        "SELECT set_config('default_transaction_read_only', 'off', false)",
        f"WITH gone AS (DELETE FROM {pg.schema}.sales RETURNING 1) SELECT count(*) FROM gone",
        "SELECT current_setting('default_transaction_read_only')",
        f"SELECT max(week_end) FROM {pg.schema}.sales")
    assert switched["data_up_to"] == "off", "PostgreSQL accepts the setting inside the transaction"
    assert deleted["state"] == "error" and "read-only transaction" in deleted["error"]
    assert default["data_up_to"] == "on", "and the rollback takes it back"
    assert kept["data_up_to"] == "2026-12-13" and pg.rows() == 2


def test_a_query_cannot_write_or_leave_its_read_only_transaction(pg):
    answers = _read(
        pg,
        "SELECT set_config('transaction_read_only', 'off', true)",
        f"WITH new AS (INSERT INTO {pg.schema}.sales VALUES ('2027-01-03', 'c') RETURNING 1) SELECT count(*) FROM new",
        f"WITH changed AS (UPDATE {pg.schema}.sales SET note = 'x' RETURNING 1) SELECT count(*) FROM changed",
        f"SELECT nextval('{pg.schema}.ticket')",
        f"SELECT max(week_end) FROM {pg.schema}.sales FOR UPDATE",
        f"SELECT max(week_end) FROM {pg.schema}.sales")
    for answer in answers[:5]:
        assert answer["state"] == "error" and answer["data_up_to"] is None, answer
    assert "read-write mode must be set before any query" in answers[0]["error"]
    assert all("read-only transaction" in answer["error"] for answer in answers[1:4])
    assert answers[5]["data_up_to"] == "2026-12-13" and pg.rows() == 2


def test_a_time_limit_a_query_lifts_is_back_for_the_next_one(pg):
    lifted, limit = _read(pg, "SELECT set_config('statement_timeout', '0', false)", "SELECT current_setting('statement_timeout')")
    assert lifted["data_up_to"] == "0" and limit["data_up_to"] not in (None, "0")


def test_text_that_hides_a_second_statement_is_refused_before_it_is_sent(pg):
    source = pg.relation("relation_0")
    hidden = (f"SELECT 1 AS a$b$; COMMIT; SET default_transaction_read_only = off; COMMIT; "
              f"DELETE FROM {pg.schema}.sales RETURNING 1 AS x$b$")
    for text in (hidden, f"SELECT 1 /* /* */ ' */ ; COMMIT; DELETE FROM {pg.schema}.sales; --'"):
        with pytest.raises(overview.QueryError, match="cannot contain a semicolon"):
            overview.save(source, text, True, "Ana Costa")
        with pytest.raises(overview.QueryError, match="cannot contain a semicolon"):
            overview.try_query(source, text)
    assert pg.rows() == 2
