"""The dashboard's own-data view: failed production Flows, and every SQL table
and materialized view with when it last changed and how far its data goes.

**Last refreshed** is what Metronome already records: the last write PostgreSQL
reports for the relation at each freshness check (for a materialized view, its
last refresh), or a later refresh Metronome ran itself.

**Data up to** cannot be read from PostgreSQL's own bookkeeping: which column of
which table says how far the data goes differs for every table. The team keeps
that logic in one SQL script, the "super view": a query that returns one row per
table or view with its name and its date. The script's path is a setting.
Metronome reads the file, takes the query out of it and runs that query in a
read-only session; it never creates or refreshes anything in PostgreSQL.
"""
from __future__ import annotations

import logging
import re
import threading
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from app import flow_validation, freshness, html_reports, settings_registry
from app.database import get_db

logger = logging.getLogger(__name__)

SCRIPT = "overview.up_to_script"
DATABASE = "overview.up_to_database"
MINUTES = "overview.up_to_minutes"
DEFAULT_MINUTES = 60
_MAX_SCRIPT_BYTES = 2_000_000
_MAX_ROWS = 5000
_KINDS = {"table": "table", "materialized_view": "view"}
_reading = threading.Lock()


class ScriptError(ValueError):
    """The script cannot give the dates; the message says why, for the dashboard."""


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


# --- The super view script ------------------------------------------------------------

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


_CREATE_VIEW = re.compile(
    r"""^CREATE\s+(?:OR\s+REPLACE\s+)?(?:MATERIALIZED\s+)?VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?
        (?:"[^"]+"|[\w$]+)(?:\s*\.\s*(?:"[^"]+"|[\w$]+))?      # the view's name
        (?:\s*\([^)]*\))?                                       # its column names
        (?:\s+USING\s+[\w$]+)?(?:\s+WITH\s*\([^)]*\))?(?:\s+TABLESPACE\s+[\w$]+)?
        \s+AS\s+(?P<query>.+)$""",
    re.IGNORECASE | re.DOTALL | re.VERBOSE)
_WITH_DATA = re.compile(r"\s+WITH\s+(?:NO\s+)?DATA\s*$", re.IGNORECASE)
_QUERY = re.compile(r"^\(*\s*(SELECT|WITH|TABLE|VALUES)\b", re.IGNORECASE)


def query_of(script: str) -> str:
    """The one query to run: the body of the script's CREATE ... VIEW, else its last SELECT."""
    selects = []
    for statement in _statements(script):
        created = _CREATE_VIEW.match(statement)
        if created:
            return _WITH_DATA.sub("", created.group("query")).strip()
        if _QUERY.match(statement):
            selects.append(statement)
    if not selects:
        raise ScriptError("The script holds no SELECT and no CREATE VIEW ... AS SELECT.")
    return selects[-1]


def read_script() -> str | None:
    """The query from the file named in Settings; None when no file is set."""
    path = str(settings_registry.get(SCRIPT) or "").strip()
    if not path:
        return None
    file = Path(path)
    try:
        if file.stat().st_size > _MAX_SCRIPT_BYTES:
            raise ScriptError(f"{file.name} is larger than 2 MB.")
        text = file.read_text(encoding="utf-8-sig", errors="replace")
    except OSError as exc:
        raise ScriptError(f"The script file cannot be read: {path} ({exc.strerror or exc}).") from None
    return query_of(text)


def _connect(database: str | None):
    """A read-only session on the Flow SQL server, else on the probe server."""
    from app.scanner import prober
    return prober._get_flow_pg_connection(database) or prober._get_pg_connection(database)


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
    try:
        return _as_date(datetime.fromisoformat(text.replace("Z", "+00:00"))) if len(text) > 10 else date.fromisoformat(text).isoformat()
    except ValueError:
        return None


def rows_of(columns: list[str], rows: list[tuple]) -> list[tuple[str, str | None]]:
    """``(name, data up to)`` from what the script returned, whatever its columns are called.

    The date is the first column that holds dates. The name is the first text
    column; when the script returns the schema in a column of its own, the two
    are joined.
    """
    def all_are(position, test):
        values = [row[position] for row in rows if row[position] is not None]
        return bool(values) and all(test(value) for value in values)

    positions = range(len(columns))
    dates = [index for index in positions if all_are(index, lambda value: isinstance(value, (date, datetime)))]
    texts = [index for index in positions if index not in dates and all_are(index, lambda value: isinstance(value, str))]
    if not dates:
        # Dates returned as text, for instance by to_char.
        dates = [index for index in texts if all_are(index, lambda value: _as_date(value) is not None)]
        texts = [index for index in texts if index not in dates[:1]]
    if not rows:
        return []
    if not dates or not texts:
        raise ScriptError("The script must return a column with the table or view name and a column with a date. "
                          f"It returned: {', '.join(columns) or 'no columns'}.")
    schema = next((index for index in texts if "schema" in columns[index].lower()), None)
    name = next((index for index in texts if index != schema), None)
    if name is None:
        raise ScriptError("The script returns a schema column but no column with the table or view name.")
    found = {}
    for row in rows:
        if row[name] is None or not str(row[name]).strip():
            continue
        label = str(row[name]).strip()
        if schema is not None and row[schema] and "." not in label:
            label = f"{str(row[schema]).strip()}.{label}"
        found[label] = _as_date(row[dates[0]])
    return list(found.items())


def read_up_to(connect=None) -> dict:
    """Run the script's query now and keep its answer. Never raises; returns the state."""
    with _reading:
        started, error, pairs = _now(), None, None
        try:
            query = read_script()
            if query is None:
                return state()
            database = str(settings_registry.get(DATABASE) or "").strip() or None
            connection = (connect or _connect)(database)
            if connection is None:
                raise ScriptError("PostgreSQL could not be reached to run the script. "
                                  "Check System > Settings > Connections.")
            try:
                cursor = connection.cursor()
                cursor.execute(query)
                columns = [item[0] for item in cursor.description or []]
                rows = cursor.fetchmany(_MAX_ROWS)
            finally:
                connection.close()
            pairs = rows_of(columns, rows)
        except ScriptError as exc:
            error = str(exc)
        except Exception as exc:  # the database's own refusal, shown as it was given
            error = (str(exc).strip().splitlines() or [type(exc).__name__])[0][:300]
            logger.warning("The data-up-to script failed: %s", error)
        with get_db() as db:
            if pairs is not None:
                db.execute("DELETE FROM data_up_to")
                db.executemany("INSERT INTO data_up_to (name_key, name, up_to, read_at) VALUES (?, ?, ?, ?)",
                               [(_key(name), name, up_to, started) for name, up_to in pairs])
            db.execute(
                """INSERT INTO data_up_to_state (id, read_at, error, row_count) VALUES (1, ?, ?, ?)
                   ON CONFLICT(id) DO UPDATE SET read_at=excluded.read_at, error=excluded.error,
                       row_count=CASE WHEN excluded.row_count IS NULL THEN row_count ELSE excluded.row_count END""",
                (started, error, None if pairs is None else len(pairs)))
        return state()


def state() -> dict:
    with get_db() as db:
        row = db.execute("SELECT read_at, error, row_count FROM data_up_to_state WHERE id=1").fetchone()
    configured = bool(str(settings_registry.get(SCRIPT) or "").strip())
    return {"configured": configured, "read_at": row["read_at"] if row else None,
            "error": (row["error"] if row else None) if configured else None,
            "rows": row["row_count"] if row else None}


def _due(current: dict) -> bool:
    if not current["configured"]:
        return False
    read_at = freshness.parse_source_timestamp(current["read_at"])
    minutes = int(settings_registry.get(MINUTES) or DEFAULT_MINUTES)
    return read_at is None or datetime.now(timezone.utc) - read_at >= timedelta(minutes=minutes)


def read_if_due() -> None:
    """Start a read in the background when the last one is older than the setting allows."""
    if _reading.locked() or not _due(state()):
        return
    threading.Thread(target=read_up_to, name="data-up-to", daemon=True).start()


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
    up_to = {row["name_key"]: row for row in db.execute("SELECT name_key, name, up_to FROM data_up_to")}
    several_databases = len({row["database_name"] for row in rows}) > 1

    def flow_of(row):
        return by_source.get(row["source_id"]) or by_name.get(
            (_key(row["database_name"]), _key(row["schema_name"]), _key(row["relation_name"])))

    owners, behind = lineage or _lineage(db, flows)
    states = _flow_states(db) if states is None else states
    matched, items = set(), []
    for row in rows:
        database, schema, relation = row["database_name"], row["schema_name"], row["relation_name"]
        flow = flow_of(row)
        seen, here = _utc(row["last_data_at"]), _utc(row["refreshed_here"])
        refreshed, source = (here, "Refreshed by a Flow") if here and (not seen or here > seen) else (
            seen, "Last write PostgreSQL reported at the latest freshness check")
        # The script may name a relation with or without its schema or database.
        dated = next((up_to[key] for key in (_key(f"{database}.{schema}.{relation}"), _key(f"{schema}.{relation}"),
                                            _key(relation)) if key in up_to), None)
        if dated is not None:
            matched.add(dated["name_key"])
        items.append({
            "name": f"{database}.{schema}.{relation}" if several_databases else f"{schema}.{relation}",
            "database": database, "kind": _KINDS[row["relation_kind"]],
            "last_refreshed": refreshed, "refreshed_from": source if refreshed else None,
            "data_up_to": dated["up_to"] if dated is not None else None,
            "flow_id": flow["id"] if flow else None, "flow_name": flow["name"] if flow else None,
            "flow_failed": bool(flow and flow["id"] in failed),
            "issues": int(issues.get(flow["id"], 0)) if flow else 0,
            "owner_ids": sorted(owners.get(row["source_id"], ())),
            "source_id": row["source_id"],
            "attention": _attention(behind.get(row["source_id"], ()), states),
        })
    # What the script names and no scan has listed is still shown, so nothing it returns is hidden.
    for key, row in sorted(up_to.items()):
        if key not in matched:
            items.append({"name": row["name"], "database": None, "kind": "other", "last_refreshed": None,
                          "refreshed_from": None, "data_up_to": row["up_to"], "flow_id": None, "flow_name": None,
                          "flow_failed": False, "issues": 0, "owner_ids": [], "source_id": None, "attention": []})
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
        dated = sorted(listed[source]["data_up_to"] for source in sources
                       if source in listed and listed[source]["data_up_to"])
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


def overview() -> dict:
    current = state()
    with get_db() as db:
        lineage = _lineage(db, flows_loading(db))
        states = _flow_states(db)
        items = objects(db, lineage, states)
        html = reports(db, items, lineage[1], states)
        failed = failed_flows(db)
        scanned = db.execute("SELECT MAX(probed_at) FROM source_probes").fetchone()[0]
        people = [dict(row) for row in db.execute("SELECT id, name FROM people ORDER BY name COLLATE NOCASE, id")]
    return {
        # Everyone the dashboard can be narrowed to; the page filters by owner.
        "people": people,
        "failed_flows": failed,
        "reports": html,
        "objects": {
            "items": items, "checked_at": _utc(scanned),
            "up_to_configured": current["configured"], "up_to_error": current["error"],
            "up_to_read_at": current["read_at"],
        },
    }
