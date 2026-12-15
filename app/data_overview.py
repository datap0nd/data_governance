"""The dashboard's own-data view: failed production Flows, and every SQL table
and materialized view with when it last changed and how far its data goes.

**Last refreshed** is what Metronome already records: the last write PostgreSQL
reports for the relation at each freshness check (for a materialized view, its
last refresh), or a later refresh Metronome ran itself.

**Data up to** cannot be read from PostgreSQL's own bookkeeping: which column
says how far the data really goes differs for every table. So each table or
materialized view has its own query, one SELECT that returns one value. It is
run in a read-only transaction of its own, on the PostgreSQL server the
relation was scanned on, when someone asks for it and by default after a Flow
run that wrote the table or refreshed the view. A relation that needs no such
value, a static mapping table for instance, is marked as not monitored.
"""
from __future__ import annotations

import logging
import re
import threading
from datetime import date, datetime

from app import flow_validation, freshness, html_reports, settings_registry
from app.database import get_db
from app.source_identity import normalize_server, postgres_server_identity

logger = logging.getLogger(__name__)

DATABASES = "dashboard.databases"
AFTER_FLOW = "dashboard.up_to_after_flow"
_MAX_QUERY = 20_000
_MAX_VALUE = 60
_KINDS = {"table": "table", "materialized_view": "view"}
_reading = threading.Lock()


class QueryError(ValueError):
    """The query cannot be saved or gave no usable value; the message says why, for the page."""


def _now() -> str:
    return freshness.iso_utc(freshness.utc_now())


def _utc(value) -> str | None:
    return freshness.iso_utc(freshness.parse_source_timestamp(value))


# --- Failed Flows ------------------------------------------------------------------

def failed_flows(db) -> dict:
    """Production Flows whose most recent finished run failed. Remote tests do not count."""
    rows = db.execute(
        """SELECT f.id, f.name, r.finished_at, f.owner_person_id AS owner_id, p.name AS owner_name, f.html_report_json
             FROM flows f
             JOIN flow_runs r ON r.id=(
                  SELECT id FROM flow_runs
                   WHERE flow_id=f.id AND status IN ('succeeded','failed','cancelled')
                     AND trigger_type != 'remote_test'
                   ORDER BY id DESC LIMIT 1)
             LEFT JOIN people p ON p.id=f.owner_person_id
            WHERE f.classification='production' AND r.status='failed'
            ORDER BY r.finished_at DESC, f.id"""
    ).fetchall()
    return {"count": len(rows), "flows": [
        {"id": row["id"], "name": row["name"], "owner_id": row["owner_id"], "owner_name": row["owner_name"],
         "failed_at": _utc(row["finished_at"]),
         # A report refresh is listed under Flows > HTML Reports, not in the Flows list.
         "html_report": html_reports.saved_config(row["html_report_json"]) is not None}
        for row in rows]}


# --- Data up to: one query per table or materialized view ---------------------------

def _statements(script: str) -> list[str]:
    """Split SQL into statements, without comments; quotes are respected."""
    found, current, index, size = [], [], 0, len(script)
    while index < size:
        char, pair = script[index], script[index:index + 2]
        if pair == "--":
            end = script.find("\n", index)
            index = size if end < 0 else end
        elif pair == "/*":
            end = script.find("*/", index + 2)
            index = size if end < 0 else end + 2
            current.append(" ")
        elif char in "'\"":
            end = index + 1
            while end < size:
                if script[end] == char:
                    if script[end:end + 2] == char * 2:
                        end += 2
                        continue
                    break
                end += 1
            current.append(script[index:end + 1])
            index = end + 1
        elif char == "$" and (tag := re.match(r"\$[A-Za-z_]*\$", script[index:])):
            end = script.find(tag.group(0), index + len(tag.group(0)))
            end = size if end < 0 else end + len(tag.group(0))
            current.append(script[index:end])
            index = end
        elif char == ";":
            found.append("".join(current).strip())
            current = []
            index += 1
        else:
            current.append(char)
            index += 1
    found.append("".join(current).strip())
    return [item for item in found if item]


_QUERY = re.compile(r"^\(*\s*(SELECT|WITH|TABLE|VALUES)\b", re.IGNORECASE)


def checked_query(text: str | None) -> str | None:
    """The one read-only statement a relation's query may be; None when nothing was written."""
    statements = _statements(str(text or ""))
    if not statements:
        return None
    if len(statements) > 1:
        raise QueryError("Write one query. This holds more than one statement.")
    if not _QUERY.match(statements[0]):
        raise QueryError("The query must be a SELECT that returns one value.")
    query = re.sub(r"[;\s]+$", "", str(text).strip())
    # PostgreSQL starts a new statement only at a semicolon. With none left, what is sent is one
    # statement whatever its quotes and comments hide, so it cannot end the transaction it runs in.
    if ";" in query:
        raise QueryError("The query cannot contain a semicolon, except at its end.")
    if len(query) > _MAX_QUERY:
        raise QueryError("The query is longer than 20,000 characters.")
    return query


def _connect(server: str | None, database: str | None):
    """A read-only session on the PostgreSQL server the relation was scanned on.

    The same choice the freshness check makes: the probe account on the probe
    server, the Flow upload account on the Flow server, and never one server
    in place of the other. None when the server does not answer.
    """
    from app.scanner import prober
    server = normalize_server(server)
    probe = postgres_server_identity(prober.PGHOST, prober.PGPORT)
    flow = postgres_server_identity(prober.UPLOAD_PGHOST, prober.UPLOAD_PGPORT)
    if server and server == probe:
        return prober._get_pg_connection(database) or (prober._get_flow_pg_connection(database) if server == flow else None)
    if server and server == flow:
        return prober._get_flow_pg_connection(database)
    raise QueryError("This table's PostgreSQL server is not one of the two in System > Settings > Connections.")


_DATED = re.compile(r"\d{4}-\d\d-\d\d(?!\d)")


def _as_date(value) -> str | None:
    """A date stays a date; an instant becomes UTC."""
    if value is None:
        return None
    if isinstance(value, datetime):
        if value.tzinfo is None:
            # A timestamp without zone that sits on midnight is a date in practice.
            if value.time() == datetime.min.time():
                return value.date().isoformat()
            return value.replace(microsecond=0).isoformat()
        return freshness.iso_utc(value)
    if isinstance(value, date):
        return value.isoformat()
    text = str(value).strip()
    # Only a written-out date counts; "2026-W50" is a week and stays as it is.
    if not _DATED.match(text):
        return None
    try:
        return _as_date(datetime.fromisoformat(text.replace("Z", "+00:00"))) if len(text) > 10 else date.fromisoformat(text).isoformat()
    except ValueError:
        return None


def _value(cursor) -> str:
    """The one value the query returned: a date where it is one, otherwise its text (a week number, say)."""
    columns = [item[0] for item in cursor.description or []]
    if len(columns) != 1:
        raise QueryError("The query must return one column. It returned "
                         f"{len(columns)}: {', '.join(columns[:6]) or 'none'}.")
    rows = cursor.fetchmany(2)
    if len(rows) > 1:
        raise QueryError("The query must return one row. It returned more; use max(...) or LIMIT 1.")
    if not rows or rows[0][0] is None:
        raise QueryError("The query returned no value.")
    found = rows[0][0]
    return _as_date(found) or str(found).strip()[:_MAX_VALUE]


def _said(exc: Exception) -> str:
    """What PostgreSQL said, as it said it."""
    return (str(exc).strip().splitlines() or [type(exc).__name__])[0][:300]


def _answer(connection, query: str) -> tuple[tuple[str | None, str | None], bool]:
    """``(value, error)`` of one query, and whether the session can take another. Never raises.

    The query runs in a read-only transaction of its own that is rolled back,
    so nothing it sets, the session's read-only default included, reaches the
    next query. A session that cannot be rolled back is not used again.
    """
    try:
        cursor = connection.cursor()
        cursor.execute("BEGIN TRANSACTION READ ONLY")
    except Exception as exc:
        return (None, _said(exc)), False
    try:
        cursor.execute(query)
        answer = (_value(cursor), None)
    except QueryError as exc:
        answer = (None, str(exc))
    except Exception as exc:  # the database's own refusal, shown as it was given
        answer = (None, _said(exc))
    try:
        cursor.execute("ROLLBACK")
    except Exception:
        return answer, False
    return answer, True


def _relation(db, source_id: int):
    row = db.execute(
        """SELECT s.id AS source_id, i.server_name, i.database_name, i.schema_name, i.relation_name, i.relation_kind,
                  q.query, COALESCE(q.monitored, 1) AS monitored
             FROM sources s JOIN source_postgres_identities i ON i.source_id=s.id
             LEFT JOIN data_up_to_queries q ON q.source_id=s.id
            WHERE s.id=? AND COALESCE(s.archived, 0)=0 AND i.relation_kind IN ('table', 'materialized_view')""",
        (int(source_id),)).fetchone()
    if row is None:
        raise LookupError("This table or view is no longer listed.")
    return row


def save(source_id: int, query: str | None, monitored: bool, actor: str) -> dict:
    """Keep a relation's query and whether it is monitored. A changed query forgets the old answer."""
    checked = checked_query(query)
    with get_db() as db:
        row = _relation(db, source_id)
        same = (row["query"] or None) == checked
        db.execute(
            """INSERT INTO data_up_to_queries (source_id, query, monitored, updated_by, updated_at)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(source_id) DO UPDATE SET query=excluded.query, monitored=excluded.monitored,
                   updated_by=excluded.updated_by, updated_at=excluded.updated_at""",
            (int(source_id), checked, 1 if monitored else 0, actor, _now()))
        if not same:
            db.execute("UPDATE data_up_to_queries SET up_to=NULL, read_at=NULL, error=NULL WHERE source_id=?",
                       (int(source_id),))
    return up_to_of(source_id)


def up_to_of(source_id: int) -> dict:
    with get_db() as db:
        _relation(db, source_id)
        row = db.execute("SELECT * FROM data_up_to_queries WHERE source_id=?", (int(source_id),)).fetchone()
    return _up_to(row)


def _up_to(row) -> dict:
    """What the pages show for one relation: its value, or why there is none."""
    query = (row["query"] if row else None) or None
    monitored = bool(row["monitored"]) if row else True
    state = "off" if not monitored else "none" if not query else "error" if row["error"] else \
        "value" if row["up_to"] else "pending"
    return {"query": query, "monitored": monitored, "state": state,
            "data_up_to": row["up_to"] if row and monitored and query else None,
            "error": row["error"] if state == "error" else None,
            "read_at": row["read_at"] if row and monitored and query else None}


def try_query(source_id: int, query: str | None, connect=None) -> dict:
    """Run a query that is not saved yet and say what it returns. Stores nothing."""
    checked = checked_query(query)
    if checked is None:
        raise QueryError("Write the query first.")
    with get_db() as db:
        row = _relation(db, source_id)
    value, error = _run_in(row["server_name"], row["database_name"], [checked], connect)[0]
    return {"data_up_to": value, "error": error}


def _close(connection) -> None:
    try:
        connection.close()
    except Exception:
        pass


def _run_in(server: str, database: str, queries: list[str], connect=None) -> list[tuple[str | None, str | None]]:
    """Each query's ``(value, error)``, on a read-only session of that server and database."""
    answers, connection, refused = [], None, None
    try:
        for query in queries:
            if connection is None and refused is None:
                try:
                    connection = (connect or _connect)(server, database)
                except Exception as exc:
                    refused = _said(exc)
                else:
                    refused = None if connection is not None else \
                        "PostgreSQL could not be reached. Check System > Settings > Connections."
            if connection is None:
                answers.append((None, refused))
                continue
            answer, usable = _answer(connection, query)
            answers.append(answer)
            if not usable:  # the next query gets a session of its own
                _close(connection)
                connection = None
        return answers
    finally:
        if connection is not None:
            _close(connection)


def read(source_ids=None, connect=None) -> dict:
    """Run the saved query of each monitored relation now (all of them, or the ones named) and keep the answers.

    Never raises. Returns how many were read and how many failed.
    """
    with _reading:
        with get_db() as db:
            rows = db.execute(
                """SELECT q.source_id, q.query, i.server_name, i.database_name
                     FROM data_up_to_queries q
                     JOIN sources s ON s.id=q.source_id AND COALESCE(s.archived, 0)=0
                     JOIN source_postgres_identities i ON i.source_id=q.source_id
                    WHERE q.monitored=1 AND q.query IS NOT NULL
                    ORDER BY i.server_name, i.database_name, q.source_id""").fetchall()
        wanted = None if source_ids is None else {int(item) for item in source_ids}
        shown = shown_databases()
        rows = [row for row in rows if (row["source_id"] in wanted if wanted is not None
                                        else not shown or _key(row["database_name"]) in shown)]
        by_database: dict[tuple[str, str], list] = {}
        for row in rows:
            by_database.setdefault((normalize_server(row["server_name"]), row["database_name"]), []).append(row)
        failed = 0
        for (server, database), group in by_database.items():
            started = _now()
            answers = _run_in(server, database, [row["query"] for row in group], connect)
            with get_db() as db:
                for row, (value, error) in zip(group, answers):
                    failed += 1 if error else 0
                    # A failed read keeps the last value, so the page can still show it beside the reason.
                    db.execute(
                        """UPDATE data_up_to_queries SET up_to=COALESCE(?, up_to), read_at=?, error=?
                            WHERE source_id=? AND query=?""",
                        (value, started, error, row["source_id"], row["query"]))
        return {"read": len(rows), "failed": failed}


def sources_of_run(db, run_id: int) -> set[int]:
    """The table a Flow run wrote and the materialized views it refreshed."""
    run = db.execute(
        """SELECT r.id, f.sql_handoff_enabled, f.sql_target_source_id, f.sql_database, f.sql_schema, f.sql_table
             FROM flow_runs r JOIN flows f ON f.id=r.flow_id WHERE r.id=?""", (int(run_id),)).fetchone()
    if run is None:
        return set()
    names = {(_key(row["database_name"]), _key(row["schema_name"]), _key(row["view_name"]))
             for row in db.execute(
                 "SELECT database_name, schema_name, view_name FROM flow_run_view_refreshes "
                 "WHERE run_id=? AND status='succeeded'", (int(run_id),))}
    found = set()
    if run["sql_handoff_enabled"]:
        if run["sql_target_source_id"]:
            found.add(int(run["sql_target_source_id"]))
        elif run["sql_table"]:
            names.add((_key(run["sql_database"] or ""), _key(run["sql_schema"] or ""), _key(run["sql_table"])))
    if names:
        for row in db.execute(
                """SELECT i.source_id, i.database_name, i.schema_name, i.relation_name
                     FROM source_postgres_identities i JOIN sources s ON s.id=i.source_id
                    WHERE COALESCE(s.archived, 0)=0"""):
            if (_key(row["database_name"]), _key(row["schema_name"]), _key(row["relation_name"])) in names:
                found.add(int(row["source_id"]))
    return found


def after_run(run_id: int) -> None:
    """Called when a Flow run succeeds: read data up to for what it wrote or refreshed.

    Never fails or delays the run's own report.
    """
    try:
        if not settings_registry.get(AFTER_FLOW):
            return
        with get_db() as db:
            sources = sources_of_run(db, run_id)
            if sources:
                marks = ",".join("?" * len(sources))
                sources = {row[0] for row in db.execute(
                    f"SELECT source_id FROM data_up_to_queries WHERE monitored=1 AND query IS NOT NULL "
                    f"AND source_id IN ({marks})", tuple(sources))}
        if sources:
            threading.Thread(target=_quietly, args=(sources,), name=f"data-up-to-{int(run_id)}", daemon=True).start()
    except Exception:
        logger.exception("Data up to could not be read after run %s", run_id)


def _quietly(sources) -> None:
    try:
        read(sources)
    except Exception:
        logger.exception("Data up to could not be read")


def shown_databases() -> set[str]:
    """The databases the dashboard is limited to; empty means every database."""
    return {_key(item) for item in (settings_registry.get(DATABASES) or []) if str(item).strip()}


# --- Tables and materialized views ----------------------------------------------------

def _key(name: str) -> str:
    return str(name).replace('"', "").strip().casefold()


def _spread(reads: dict[int, set[int]], held: dict[int, set[int]]) -> None:
    """Give every relation what the relations it reads hold, however many views lie between."""
    changed = True
    while changed:
        changed = False
        for source, below in reads.items():
            gained = set().union(*(held[item] for item in below)) - held[source]
            if gained:
                held[source] |= gained
                changed = True


def _lineage(db, flows) -> tuple[dict[int, set[int]], dict[int, set[int]]]:
    """Per scanned PostgreSQL relation, by source id: who it belongs to, and the Flows behind it.

    The Flows behind a table are the production Flows that load it; behind a
    view, those behind everything it is built on, through plain and
    materialized views alike. A relation belongs to the owners of those Flows,
    to the owner of a Flow that refreshes it, and to an owner named on the
    Sources page. Every scanned relation takes part, so a plain view between a
    table and a materialized view passes both on.
    """
    people = {str(row["name"]).strip().casefold(): row["id"] for row in db.execute("SELECT id, name FROM people")}
    relations = db.execute(
        """SELECT s.id AS source_id, s.owner AS named_owner, i.database_name, i.schema_name, i.relation_name
             FROM sources s JOIN source_postgres_identities i ON i.source_id=s.id""").fetchall()
    owners: dict[int, set[int]] = {row["source_id"]: set() for row in relations}
    behind: dict[int, set[int]] = {row["source_id"]: set() for row in relations}
    by_relation: dict[tuple, list[int]] = {}
    for row in relations:
        by_relation.setdefault(
            (_key(row["database_name"]), _key(row["schema_name"]), _key(row["relation_name"])), []).append(row["source_id"])
        named = people.get(str(row["named_owner"] or "").strip().casefold())
        if named:
            owners[row["source_id"]].add(named)
    for flow in flows:
        loads = set(by_relation.get(
            (_key(flow["sql_database"] or ""), _key(flow["sql_schema"] or ""), _key(flow["sql_table"] or "")), ()))
        if flow["sql_target_source_id"] in owners:
            loads.add(flow["sql_target_source_id"])
        for source in loads:
            behind[source].add(flow["id"])
            if flow["owner_person_id"]:
                owners[source].add(flow["owner_person_id"])
    for row in db.execute(
            """SELECT DISTINCT v.database_name, v.schema_name, v.view_name, f.owner_person_id
                 FROM flow_run_view_refreshes v
                 JOIN flow_runs r ON r.id=v.run_id JOIN flows f ON f.id=r.flow_id
                WHERE v.status='succeeded' AND f.classification='production' AND f.owner_person_id IS NOT NULL"""):
        for source in by_relation.get((_key(row["database_name"]), _key(row["schema_name"]), _key(row["view_name"])), ()):
            owners[source].add(row["owner_person_id"])
    reads: dict[int, set[int]] = {}
    for row in db.execute("SELECT source_id, depends_on_id FROM source_dependencies"):
        if row["source_id"] in owners and row["depends_on_id"] in owners:
            reads.setdefault(row["source_id"], set()).add(row["depends_on_id"])
    _spread(reads, owners)
    _spread(reads, behind)
    return owners, behind


def _flow_states(db) -> dict[int, dict]:
    """Per production Flow that needs someone: its name, whether its last run failed, its issues."""
    states: dict[int, dict] = {}

    def state(flow_id, name, owner_id):
        return states.setdefault(flow_id, {"name": name, "owner_id": owner_id, "failed": False, "html_report": False,
                                           "review": 0, "fix": 0})

    for item in failed_flows(db)["flows"]:
        state(item["id"], item["name"], item["owner_id"]).update(failed=True, html_report=item["html_report"])
    for row in db.execute(
            """SELECT i.flow_id, f.name, f.owner_person_id, SUM(i.status=?) AS review, SUM(i.status=?) AS fix
                 FROM flow_validation_issues i JOIN flows f ON f.id=i.flow_id
                WHERE i.status IN (?, ?) GROUP BY i.flow_id""",
            (flow_validation.OPEN, flow_validation.WRONG, flow_validation.OPEN, flow_validation.WRONG)):
        entry = state(row["flow_id"], row["name"], row["owner_person_id"])
        entry["review"], entry["fix"] = int(row["review"] or 0), int(row["fix"] or 0)
    return states


def _attention(flow_ids, states: dict[int, dict]) -> list[dict]:
    """Why something needs a person: each Flow behind it that failed or has data issues."""
    reasons = []
    for flow_id in sorted(flow_ids, key=lambda item: (states.get(item, {}).get("name", "").casefold(), item)):
        entry = states.get(flow_id)
        if entry is None:
            continue
        named = {"flow_id": flow_id, "flow_name": entry["name"], "owner_id": entry["owner_id"]}
        if entry["failed"]:
            reasons.append({"kind": "failed", "html_report": entry["html_report"], **named})
        if entry["review"]:
            reasons.append({"kind": "review", "count": entry["review"], **named})
        if entry["fix"]:
            reasons.append({"kind": "fix", "count": entry["fix"], **named})
    return reasons


def flows_loading(db) -> list:
    """The production Flows that load a table through their SQL step."""
    return db.execute(
        """SELECT id, name, owner_person_id, sql_target_source_id, sql_database, sql_schema, sql_table
             FROM flows WHERE sql_handoff_enabled=1 AND classification='production' ORDER BY id"""
    ).fetchall()


def objects(db, lineage=None, states=None) -> list[dict]:
    """Every table and materialized view the scans know, with its Flow, its owners and what Metronome saw last."""
    rows = db.execute(
        """SELECT s.id AS source_id,
                  i.server_name, i.database_name, i.schema_name, i.relation_name, i.relation_kind,
                  (SELECT last_data_at FROM source_probes
                    WHERE source_id=s.id AND last_data_at IS NOT NULL ORDER BY id DESC LIMIT 1) AS last_data_at,
                  (SELECT MAX(finished_at) FROM flow_run_view_refreshes v
                    WHERE v.status='succeeded' AND v.database_name=i.database_name
                      AND v.schema_name=i.schema_name AND v.view_name=i.relation_name) AS refreshed_here
             FROM sources s JOIN source_postgres_identities i ON i.source_id=s.id
            WHERE COALESCE(s.archived, 0)=0 AND i.relation_kind IN ('table', 'materialized_view')
            ORDER BY i.database_name, i.schema_name, i.relation_name"""
    ).fetchall()
    flows = flows_loading(db)
    by_source = {row["sql_target_source_id"]: row for row in reversed(flows) if row["sql_target_source_id"]}
    by_name = {(_key(row["sql_database"] or ""), _key(row["sql_schema"] or ""), _key(row["sql_table"] or "")): row
               for row in reversed(flows)}
    failed = {item["id"] for item in failed_flows(db)["flows"]}
    issues = {row["flow_id"]: row["open"] for row in db.execute(
        "SELECT flow_id, COUNT(*) AS open FROM flow_validation_issues WHERE status=? GROUP BY flow_id",
        (flow_validation.OPEN,))}
    up_to = {row["source_id"]: row for row in db.execute("SELECT * FROM data_up_to_queries")}
    shown = shown_databases()
    if shown:
        rows = [row for row in rows if _key(row["database_name"]) in shown]
    several_databases = len({row["database_name"] for row in rows}) > 1

    def flow_of(row):
        return by_source.get(row["source_id"]) or by_name.get(
            (_key(row["database_name"]), _key(row["schema_name"]), _key(row["relation_name"])))

    owners, behind = lineage or _lineage(db, flows)
    states = _flow_states(db) if states is None else states
    items = []
    for row in rows:
        database, schema, relation = row["database_name"], row["schema_name"], row["relation_name"]
        flow = flow_of(row)
        seen, here = _utc(row["last_data_at"]), _utc(row["refreshed_here"])
        refreshed, source = (here, "Refreshed by a Flow") if here and (not seen or here > seen) else (
            seen, "Last write PostgreSQL reported at the latest freshness check")
        dated = _up_to(up_to.get(row["source_id"]))
        items.append({
            "name": f"{database}.{schema}.{relation}" if several_databases else f"{schema}.{relation}",
            "database": database, "kind": _KINDS[row["relation_kind"]],
            "last_refreshed": refreshed, "refreshed_from": source if refreshed else None,
            "data_up_to": dated["data_up_to"], "up_to_state": dated["state"], "up_to_error": dated["error"],
            "up_to_read_at": _utc(dated["read_at"]),
            "flow_id": flow["id"] if flow else None, "flow_name": flow["name"] if flow else None,
            "flow_failed": bool(flow and flow["id"] in failed),
            "issues": int(issues.get(flow["id"], 0)) if flow else 0,
            "owner_ids": sorted(owners.get(row["source_id"], ())),
            "source_id": row["source_id"],
            "attention": _attention(behind.get(row["source_id"], ()), states),
        })
    return items


def reports(db, items: list[dict], behind: dict[int, set[int]], states: dict[int, dict]) -> list[dict]:
    """Every HTML report with what it reads: its last published refresh, how far its data goes, and
    each Flow behind it that needs someone."""
    listed = {item["source_id"]: item for item in items if item["source_id"] is not None}
    reads: dict[int, list[int]] = {}
    for row in db.execute("SELECT report_id, source_id FROM report_tables WHERE source_id IS NOT NULL"):
        reads.setdefault(row["report_id"], []).append(row["source_id"])
    refreshes = html_reports.report_refreshes(db)
    found = []
    for row in db.execute(
            """SELECT r.id, r.name, f.id AS flow_id, f.name AS flow_name, f.owner_person_id
                 FROM reports r JOIN flows f ON f.id=r.refresh_flow_id
                WHERE r.report_kind=? AND COALESCE(r.archived, 0)=0 ORDER BY r.name COLLATE NOCASE""",
            (html_reports.KIND_HTML,)):
        refresh = refreshes.get(row["id"]) or {}
        sources = reads.get(row["id"], [])
        flows_behind = set().union(*(behind.get(source, set()) for source in sources)) if sources else set()
        attention = _attention(flows_behind | {row["flow_id"]}, states)
        # Its own refresh failing comes first, whichever of the two records says so.
        others = [reason for reason in attention
                  if not (reason["kind"] == "failed" and reason["flow_id"] == row["flow_id"])]
        if refresh.get("last_status") == "failed" or len(others) != len(attention):
            attention = [{"kind": "failed", "html_report": True, "flow_id": row["flow_id"],
                          "flow_name": row["flow_name"], "owner_id": row["owner_person_id"]}, *others]
        # A report is as current as the oldest thing it reads.
        # Only dates can be compared; a week number or other text is left out.
        dated = sorted(listed[source]["data_up_to"] for source in sources
                       if source in listed and _DATED.match(listed[source]["data_up_to"] or ""))
        found.append({
            "id": row["id"], "name": row["name"], "kind": "report", "flow_id": row["flow_id"],
            "flow_name": row["flow_name"], "owner_ids": [row["owner_person_id"]] if row["owner_person_id"] else [],
            "last_refreshed": _utc(refresh.get("last_published_at")),
            "refreshed_from": "Last refresh that published the report" if refresh.get("last_published_at") else None,
            "data_up_to": dated[0] if dated else None,
            "reads": sorted(listed[source]["name"] for source in sources if source in listed),
            "attention": attention,
        })
    return found


def databases(db) -> list[dict]:
    """Every database the scans know, with how many tables and views each holds and whether it is shown."""
    shown = shown_databases()
    return [{"name": row["database_name"], "relations": row["relations"],
             "shown": not shown or _key(row["database_name"]) in shown}
            for row in db.execute(
                """SELECT i.database_name, COUNT(*) AS relations
                     FROM sources s JOIN source_postgres_identities i ON i.source_id=s.id
                    WHERE COALESCE(s.archived, 0)=0 AND i.relation_kind IN ('table', 'materialized_view')
                    GROUP BY i.database_name ORDER BY i.database_name COLLATE NOCASE""")]


def queries() -> dict:
    """For Settings > Dashboard: every table and view of every database with its query and what it last gave."""
    with get_db() as db:
        saved = {row["source_id"]: row for row in db.execute("SELECT * FROM data_up_to_queries")}
        rows = db.execute(
            """SELECT s.id AS source_id, i.database_name, i.schema_name, i.relation_name, i.relation_kind
                 FROM sources s JOIN source_postgres_identities i ON i.source_id=s.id
                WHERE COALESCE(s.archived, 0)=0 AND i.relation_kind IN ('table', 'materialized_view')
                ORDER BY i.database_name COLLATE NOCASE, i.schema_name COLLATE NOCASE, i.relation_name COLLATE NOCASE"""
        ).fetchall()
        known = databases(db)
    items = []
    for row in rows:
        state = _up_to(saved.get(row["source_id"]))
        items.append({"source_id": row["source_id"], "database": row["database_name"],
                      "name": f'{row["schema_name"]}.{row["relation_name"]}', "kind": _KINDS[row["relation_kind"]],
                      **state, "read_at": _utc(state["read_at"])})
    return {"items": items, "databases": known, "after_flow": bool(settings_registry.get(AFTER_FLOW))}


def overview() -> dict:
    with get_db() as db:
        lineage = _lineage(db, flows_loading(db))
        states = _flow_states(db)
        items = objects(db, lineage, states)
        html = reports(db, items, lineage[1], states)
        failed = failed_flows(db)
        scanned = db.execute("SELECT MAX(probed_at) FROM source_probes").fetchone()[0]
        people = [dict(row) for row in db.execute("SELECT id, name FROM people ORDER BY name COLLATE NOCASE, id")]
        known = databases(db)
    return {
        # Everyone the dashboard can be narrowed to; the page filters by owner.
        "people": people,
        "failed_flows": failed,
        "reports": html,
        "objects": {
            "items": items, "checked_at": _utc(scanned),
            # Databases the scans know and Settings > Dashboard leaves out.
            "hidden_databases": [item["name"] for item in known if not item["shown"]],
        },
    }
