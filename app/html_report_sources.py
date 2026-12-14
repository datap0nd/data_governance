"""What an HTML report reads: relation names from its repository, linked as sources.

An HTML report's refresh script queries PostgreSQL itself, so nothing in
Metronome's own configuration says which tables and views the report is built
from. Three things do:

* **The repository.** After each pull, Metronome's runner
  (``app/html_report_runner.py``) reads the pulled files for relation names and
  prints them as stdout lines::

      METRONOME_SOURCE {"version":1,"report":"<id>","found_by":"scan","relations":[{"name":"sales.daily","file":"refresh_and_deploy.py:12"}]}
      METRONOME_SOURCE {"version":1,"report":"<id>","found_by":"scan","scan":"complete","commit":"<sha>"}

* **The script.** A script that builds its SQL at run time prints the same line
  itself, with the names it read.
* **The schedule.** A report set to refresh after a materialized view reads
  that view.

Every field of a line is untrusted. A name is only ever a *candidate*: it is
linked when it is a relation Metronome already knows by its exact PostgreSQL
identity, or when the read-only catalog of the reporting database confirms it
exists. Anything else (``os.path``, a CTE name, a file name in quotes) is kept
as "not a relation" and never becomes a source. The catalog is read with the
probe account in a read-only session: ``pg_class`` and ``to_regclass`` only.

Linked relations are written to ``report_tables``, the same place a Power BI
report's tables live, so Pipelines, source health, freshness and Flow matching
treat an HTML report like any other report: its sources, the views and tables
those are built from, and the Flows that load them.
"""
from __future__ import annotations

import json
import logging
import re
import threading
from datetime import datetime, timezone
from typing import Any, Callable

from app import html_reports
from app.source_identity import exact_identity_rows, normalize_server, postgres_server_identity

logger = logging.getLogger(__name__)

EVENT_PREFIX = "METRONOME_SOURCE"
EVENT_VERSION = 1
# Names kept per run and per report. The runner sends at most this many.
MAX_REFERENCES = 400
MAX_LINE_RELATIONS = 500
MAX_EVIDENCE_CHARS = 200

FOUND_BY_SCAN = "scan"
FOUND_BY_SCRIPT = "script"
FOUND_BY_SCHEDULE = "schedule"

LINKED = "linked"
NOT_FOUND = "not_found"
UNVERIFIED = "unverified"
AMBIGUOUS = "ambiguous"

_BARE_PART = re.compile(r"[a-z_][a-z0-9_$]{0,62}")
_QUOTED_PART = re.compile(r"[A-Za-z0-9_$ -]{1,63}")
_NAME_TOKEN = re.compile(r'"[^"]*"|[^."]+')
_COMMIT = re.compile(r"[0-9a-f]{7,40}")
_RELATION_KINDS = {"r": "table", "p": "table", "m": "materialized_view", "v": "view", "f": "foreign_table"}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


# --- Names ---------------------------------------------------------------------

def parse_reference(value: Any) -> tuple[str, ...] | None:
    """The parts of a relation name as PostgreSQL reads it, or None.

    One to three parts (``relation``, ``schema.relation`` or
    ``database.schema.relation``). An unquoted part is folded to lower case; a
    quoted part keeps its spelling. Anything else is not a name Metronome will
    look up.
    """
    if not isinstance(value, str):
        return None
    text = value.strip()
    if not text or len(text) > 200:
        return None
    tokens = _NAME_TOKEN.findall(text)
    if ".".join(tokens) != text or not 1 <= len(tokens) <= 3:
        return None
    parts = []
    for token in tokens:
        if token.startswith('"'):
            inner = token[1:-1]
            if len(token) < 3 or not _QUOTED_PART.fullmatch(inner):
                return None
            parts.append(inner)
        else:
            folded = token.strip().lower()
            if not _BARE_PART.fullmatch(folded):
                return None
            parts.append(folded)
    return tuple(parts)


def canonical(parts: tuple[str, ...]) -> str:
    """One spelling per name: bare where PostgreSQL would read it the same, quoted otherwise."""
    return ".".join(part if _BARE_PART.fullmatch(part) else f'"{part}"' for part in parts)


# --- METRONOME_SOURCE lines ------------------------------------------------------

def empty_state() -> dict:
    return {"relations": {}, "complete": False, "commit": "", "dropped": 0, "malformed": 0, "ignored": 0}


def load_state(value: Any) -> dict:
    state = empty_state()
    if not isinstance(value, dict):
        return state
    for key in ("dropped", "malformed", "ignored"):
        if isinstance(value.get(key), int) and not isinstance(value.get(key), bool):
            state[key] = max(0, value[key])
    state["complete"] = value.get("complete") is True
    if isinstance(value.get("commit"), str) and _COMMIT.fullmatch(value["commit"]):
        state["commit"] = value["commit"]
    relations = value.get("relations")
    if isinstance(relations, dict):
        for name, item in list(relations.items())[:MAX_REFERENCES]:
            parts = parse_reference(name)
            if parts is None or not isinstance(item, dict):
                continue
            state["relations"][canonical(parts)] = {
                "file": html_reports.clean_text(item.get("file") or "", MAX_EVIDENCE_CHARS),
                "found_by": FOUND_BY_SCAN if item.get("found_by") == FOUND_BY_SCAN else FOUND_BY_SCRIPT,
            }
    return state


def apply_line(state: dict, text: str, report_key: str) -> bool:
    """Fold one console line into the run's record; False when it is not a METRONOME_SOURCE line.

    Only the version, report, relation names, the file each was found in, the
    scan marker and the commit are read. Nothing a line says links a source by
    itself: every name is checked later.
    """
    raw = str(text or "")
    if not raw.startswith(EVENT_PREFIX):
        return False
    rest = raw[len(EVENT_PREFIX):]
    try:
        payload = json.loads(rest.strip()) if rest[:1].isspace() else None
    except (TypeError, ValueError, RecursionError):
        payload = None
    version = payload.get("version") if isinstance(payload, dict) else None
    if not isinstance(payload, dict) or isinstance(version, bool) or not isinstance(version, int):
        state["malformed"] += 1
        return True
    if version != EVENT_VERSION or payload.get("report") != report_key:
        state["ignored"] += 1
        return True
    found_by = FOUND_BY_SCAN if payload.get("found_by") == FOUND_BY_SCAN else FOUND_BY_SCRIPT
    relations = payload.get("relations")
    if relations is not None and not isinstance(relations, list):
        state["malformed"] += 1
        return True
    for item in (relations or [])[:MAX_LINE_RELATIONS]:
        name = item.get("name") if isinstance(item, dict) else item
        parts = parse_reference(name)
        if parts is None:
            state["malformed"] += 1
            continue
        key = canonical(parts)
        if key not in state["relations"] and len(state["relations"]) >= MAX_REFERENCES:
            state["dropped"] += 1
            continue
        place = item.get("file") if isinstance(item, dict) and isinstance(item.get("file"), str) else ""
        known = state["relations"].get(key)
        # What the files show wins over a later declaration of the same name.
        if known and known["found_by"] == FOUND_BY_SCAN and found_by != FOUND_BY_SCAN:
            continue
        state["relations"][key] = {
            "file": html_reports.clean_text(place, MAX_EVIDENCE_CHARS), "found_by": found_by,
        }
    if found_by == FOUND_BY_SCAN and payload.get("scan") in ("complete", "partial"):
        # "partial" is a reading that stopped at a limit: it adds names and removes none.
        if payload["scan"] == "complete":
            state["complete"] = True
        commit = payload.get("commit")
        if isinstance(commit, str) and _COMMIT.fullmatch(commit):
            state["commit"] = commit
        dropped = payload.get("dropped")
        if isinstance(dropped, int) and not isinstance(dropped, bool) and dropped > 0:
            state["dropped"] += min(dropped, 1_000_000)
    return True


def summary(state: dict | None) -> dict:
    """The run log's short account of what the run reported."""
    state = load_state(state)
    return {"names": len(state["relations"]), "complete": state["complete"],
            "malformed": state["malformed"], "ignored": state["ignored"], "dropped": state["dropped"]}


# --- Stored references -----------------------------------------------------------

def _html_report(db, report_id: int):
    return db.execute(
        """SELECT r.id, r.refresh_flow_id, r.html_sources_json, f.html_report_json
             FROM reports r LEFT JOIN flows f ON f.id = r.refresh_flow_id
            WHERE r.id=? AND r.report_kind=?""",
        (int(report_id), html_reports.KIND_HTML),
    ).fetchone()


def _upsert_reference(db, report_id: int, reference: str, found_by: str, evidence: str,
                      run_id: int | None, now: str) -> None:
    db.execute(
        """INSERT INTO html_report_references
               (report_id, reference, found_by, evidence, status, run_id, first_seen_at, last_seen_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(report_id, reference) DO UPDATE SET
               found_by=excluded.found_by, evidence=excluded.evidence,
               run_id=excluded.run_id, last_seen_at=excluded.last_seen_at""",
        (report_id, reference, found_by, evidence, UNVERIFIED, run_id, now, now),
    )


def sync_schedule_reference(db, report_id: int, *, now: str | None = None) -> None:
    """A report that refreshes after a materialized view reads that view."""
    now = now or _now()
    report = _html_report(db, report_id)
    if report is None:
        return
    view = (html_reports.saved_config(report["html_report_json"]) or {}).get("after_view")
    wanted = None
    if view:
        wanted = canonical((view["database"], view["schema"], view["name"]))
        if parse_reference(wanted) is None:
            wanted = None
    db.execute(
        "DELETE FROM html_report_references WHERE report_id=? AND found_by=? AND reference IS NOT ?",
        (report_id, FOUND_BY_SCHEDULE, wanted),
    )
    if wanted:
        existing = db.execute(
            "SELECT found_by FROM html_report_references WHERE report_id=? AND reference=?",
            (report_id, wanted),
        ).fetchone()
        if existing is None:
            _upsert_reference(db, report_id, wanted, FOUND_BY_SCHEDULE,
                              "Refreshes after this materialized view", None, now)


def record_run(db, run_id: int, *, now: str | None = None) -> int | None:
    """Store what one finished refresh reported; returns the report id when anything was stored.

    A run whose runner finished reading the repository replaces the names an
    earlier reading found. Names the script declared are only replaced by a
    run that succeeded, because a failed script may not have reached them.
    A run that reported nothing (an older runner, a pull that failed) leaves
    the report's sources as they are.
    """
    now = now or _now()
    row = db.execute(
        """SELECT fr.id, fr.status, fr.stages_json, r.id AS report_id
             FROM flow_runs fr
             JOIN flows f ON f.id = fr.flow_id
             JOIN reports r ON r.refresh_flow_id = f.id AND r.report_kind=?
            WHERE fr.id=?
              AND json_extract(fr.job_json, '$.html_report.report_key')
                  = json_extract(f.html_report_json, '$.report_key')""",
        (html_reports.KIND_HTML, int(run_id)),
    ).fetchone()
    if row is None or row["status"] not in html_reports.TERMINAL:
        return None
    try:
        stages = json.loads(row["stages_json"] or "{}")
    except (TypeError, ValueError):
        stages = {}
    state = load_state(stages.get("sources") if isinstance(stages, dict) else None)
    if not state["relations"] and not state["complete"]:
        return None
    report_id = int(row["report_id"])
    names = state["relations"]
    replaced = []
    if state["complete"]:
        replaced.append(FOUND_BY_SCAN)
        if row["status"] == "succeeded":
            replaced.append(FOUND_BY_SCRIPT)
    for found_by in replaced:
        for stale in db.execute(
            "SELECT id, reference FROM html_report_references WHERE report_id=? AND found_by=?",
            (report_id, found_by),
        ).fetchall():
            if stale["reference"] not in names:
                db.execute("DELETE FROM html_report_references WHERE id=?", (stale["id"],))
    for reference, item in names.items():
        _upsert_reference(db, report_id, reference, item["found_by"], item["file"], int(run_id), now)
    db.execute(
        "UPDATE reports SET html_sources_json=? WHERE id=?",
        (json.dumps({
            "read_at": now, "run_id": int(run_id), "commit": state["commit"], "complete": state["complete"],
            "names": len(names), "dropped": state["dropped"],
        }), report_id),
    )
    sync_schedule_reference(db, report_id, now=now)
    link_references(db, report_id, catalog=None, now=now)
    return report_id


# --- Linking ---------------------------------------------------------------------

def _servers() -> tuple[str, str]:
    from app.config import PGHOST, PGPORT, UPLOAD_PGHOST, UPLOAD_PGPORT
    return postgres_server_identity(PGHOST, PGPORT), postgres_server_identity(UPLOAD_PGHOST, UPLOAD_PGPORT)


def _reporting_database() -> str:
    from app.config import PGDATABASE
    return str(PGDATABASE or "").strip()


def _known_source(db, parts: tuple[str, ...], *, servers: tuple[str, ...], database: str):
    """``(source_id, status)`` for a name Metronome already knows by exact identity.

    A name with a database is looked up there. A ``schema.relation`` is looked
    up in the reporting database first; when it is not known there, it links
    only if exactly one known relation anywhere carries that name.
    """
    if len(parts) == 1:
        return None, UNVERIFIED
    schema, relation = parts[-2], parts[-1]
    databases = [parts[0]] if len(parts) == 3 else ([database] if database else [])
    for wanted in databases:
        for server in dict.fromkeys(servers):
            rows = exact_identity_rows(db, server=server, database=wanted, schema=schema, relation=relation)
            if len(rows) == 1:
                return int(rows[0]["source_id"]), LINKED
            if len(rows) > 1:
                return None, AMBIGUOUS
    if len(parts) == 3:
        return None, UNVERIFIED
    rows = db.execute(
        """SELECT spi.source_id FROM source_postgres_identities spi
             JOIN sources s ON s.id = spi.source_id
            WHERE spi.schema_name=? AND spi.relation_name=? AND COALESCE(s.archived, 0)=0
            ORDER BY spi.source_id""",
        (schema, relation),
    ).fetchall()
    if len(rows) == 1:
        return int(rows[0]["source_id"]), LINKED
    return None, (AMBIGUOUS if rows else UNVERIFIED)


def _table_name(db, source_id: int, database: str) -> str:
    """The name a linked relation carries in the report's tables."""
    identity = db.execute(
        "SELECT database_name, schema_name, relation_name FROM source_postgres_identities WHERE source_id=?",
        (source_id,),
    ).fetchone()
    if identity is None:
        row = db.execute("SELECT name FROM sources WHERE id=?", (source_id,)).fetchone()
        return str(row["name"]) if row else f"source {source_id}"
    name = f"{identity['schema_name']}.{identity['relation_name']}"
    return name if identity["database_name"] == database else f"{identity['database_name']}.{name}"


def _evidence_text(row) -> str:
    place = str(row["evidence"] or "").strip()
    if row["found_by"] == FOUND_BY_SCHEDULE:
        return "HTML report: refreshes after this materialized view"
    if row["found_by"] == FOUND_BY_SCRIPT:
        return "HTML report: declared by the refresh script" + (f" ({place})" if place else "")
    return "HTML report: read in the repository" + (f" at {place}" if place else "")


def link_references(db, report_id: int, *, catalog: dict | None, now: str | None = None) -> dict:
    """Decide each stored name and rewrite the report's linked tables.

    ``catalog`` maps a reference to ``(schema, relation, kind)`` as the
    reporting database's catalog answered, and holds every name that was asked.
    ``None`` means the catalog was not read: names Metronome already knows are
    linked, the rest wait as unverified, and a name linked earlier keeps its
    link.
    """
    from app.scanner.pg_deps import PostgresIdentityResolutionError, _find_or_create_source

    now = now or _now()
    primary, flow_server = _servers()
    database = _reporting_database()
    result = {"report_id": int(report_id), LINKED: 0, NOT_FOUND: 0, UNVERIFIED: 0, AMBIGUOUS: 0}
    rows = db.execute(
        "SELECT * FROM html_report_references WHERE report_id=? ORDER BY id", (int(report_id),),
    ).fetchall()
    for row in rows:
        parts = parse_reference(row["reference"])
        source_id, status = None, UNVERIFIED
        answered = catalog is not None and row["reference"] in catalog
        found = catalog.get(row["reference"]) if answered else None
        if parts is None:
            status = NOT_FOUND
        elif found:
            schema, relation, kind = found
            try:
                source_id = _find_or_create_source(
                    db, server=primary, database=database, schema=schema, table=relation, now=now,
                    relation_kind=kind, probe_message="Read by an HTML report",
                )
                status = LINKED
            except PostgresIdentityResolutionError:
                status = AMBIGUOUS
        else:
            source_id, status = _known_source(db, parts, servers=(primary, flow_server), database=database)
            if status == UNVERIFIED and answered:
                status = NOT_FOUND
            elif status == UNVERIFIED and row["status"] == LINKED and row["source_id"] is not None:
                # The catalog was not read this time: keep what an earlier check confirmed.
                alive = db.execute(
                    "SELECT 1 FROM sources WHERE id=? AND COALESCE(archived, 0)=0", (row["source_id"],),
                ).fetchone()
                if alive:
                    source_id, status = int(row["source_id"]), LINKED
        result[status] += 1
        db.execute(
            """UPDATE html_report_references
                  SET status=?, source_id=?, checked_at=CASE WHEN ? THEN ? ELSE checked_at END
                WHERE id=?""",
            (status, source_id, int(answered), now, row["id"]),
        )
    _write_report_tables(db, int(report_id), database, now)
    return result


def _write_report_tables(db, report_id: int, database: str, now: str) -> None:
    """Make ``report_tables`` hold exactly the linked names; rows someone added by hand stay."""
    rows = db.execute(
        "SELECT * FROM html_report_references WHERE report_id=? ORDER BY id", (report_id,),
    ).fetchall()
    wanted: dict[str, tuple[int, str]] = {}
    for row in rows:
        if row["status"] != LINKED or row["source_id"] is None:
            continue
        name = _table_name(db, int(row["source_id"]), database)
        # What the files show is better evidence than the schedule for the same relation.
        if name not in wanted or row["found_by"] != FOUND_BY_SCHEDULE:
            wanted[name] = (int(row["source_id"]), _evidence_text(row))
        db.execute("UPDATE html_report_references SET table_name=? WHERE id=?", (name, row["id"]))
    db.execute(
        "UPDATE html_report_references SET table_name=NULL WHERE report_id=? AND (status<>? OR source_id IS NULL)",
        (report_id, LINKED),
    )
    owned = db.execute(
        "SELECT id, table_name FROM report_tables WHERE report_id=? AND source_expression LIKE 'HTML report:%'",
        (report_id,),
    ).fetchall()
    for row in owned:
        if row["table_name"] not in wanted:
            db.execute("DELETE FROM report_tables WHERE id=?", (row["id"],))
    for name, (source_id, evidence) in wanted.items():
        db.execute(
            """INSERT INTO report_tables (report_id, table_name, source_id, source_expression, last_scanned)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(report_id, table_name) DO UPDATE SET
                   source_id=excluded.source_id, source_expression=excluded.source_expression,
                   last_scanned=excluded.last_scanned
               WHERE report_tables.source_expression LIKE 'HTML report:%'""",
            (report_id, name, source_id, evidence, now),
        )


# --- The read-only catalog -------------------------------------------------------

_QUALIFIED_SQL = """
    SELECT ref.ordinal, n.nspname, c.relname, c.relkind
      FROM unnest(%s::text[], %s::text[]) WITH ORDINALITY AS ref(schema_name, relation_name, ordinal)
      JOIN pg_catalog.pg_namespace n ON n.nspname = ref.schema_name
      JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid AND c.relname = ref.relation_name
     WHERE c.relkind IN ('r', 'p', 'm', 'v', 'f')
       AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname !~ '^pg_'
"""
# A name without a schema is whatever the account's search path makes of it,
# which is how the report's script, signed in as the same account, reads it.
_UNQUALIFIED_SQL = """
    SELECT ref.ordinal, n.nspname, c.relname, c.relkind
      FROM unnest(%s::text[]) WITH ORDINALITY AS ref(relation_name, ordinal)
      JOIN pg_catalog.pg_class c ON c.oid = to_regclass(quote_ident(ref.relation_name))
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind IN ('r', 'p', 'm', 'v', 'f')
       AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname !~ '^pg_'
"""


def _default_connection():
    from app.scanner.prober import _get_pg_connection
    return _get_pg_connection(_reporting_database() or None)


def catalog_configured() -> bool:
    from app.config import PGHOST, PGPASSWORD, PGUSER
    return bool(PGHOST and PGUSER and PGPASSWORD)


def read_catalog(references: list[str], *, connect: Callable | None = None) -> dict | None:
    """Ask the reporting database which names are relations; None when it cannot be asked.

    Returns every asked name mapped to ``(schema, relation, kind)`` or None.
    Names that carry another database are not asked: one connection reads one
    database. Read-only catalog queries only.
    """
    database = _reporting_database()
    qualified: list[tuple[str, str, str]] = []
    unqualified: list[tuple[str, str]] = []
    for reference in references:
        parts = parse_reference(reference)
        if parts is None:
            continue
        if len(parts) == 1:
            unqualified.append((reference, parts[0]))
        elif len(parts) == 2 or parts[0] == database:
            qualified.append((reference, parts[-2], parts[-1]))
    if not qualified and not unqualified:
        return {}
    connection = (connect or _default_connection)()
    if connection is None:
        return None
    answers: dict[str, tuple[str, str, str] | None] = {}
    try:
        cursor = connection.cursor()
        if qualified:
            cursor.execute(_QUALIFIED_SQL, ([item[1] for item in qualified], [item[2] for item in qualified]))
            found = {int(row[0]): row for row in cursor.fetchall()}
            for ordinal, item in enumerate(qualified, start=1):
                row = found.get(ordinal)
                answers[item[0]] = (str(row[1]), str(row[2]), _RELATION_KINDS.get(str(row[3]), "table")) if row else None
        if unqualified:
            cursor.execute(_UNQUALIFIED_SQL, ([item[1] for item in unqualified],))
            found = {int(row[0]): row for row in cursor.fetchall()}
            for ordinal, item in enumerate(unqualified, start=1):
                row = found.get(ordinal)
                answers[item[0]] = (str(row[1]), str(row[2]), _RELATION_KINDS.get(str(row[3]), "table")) if row else None
    except Exception as exc:
        logger.warning("HTML report sources: the PostgreSQL catalog could not be read (%s).", exc.__class__.__name__)
        return None
    finally:
        try:
            connection.close()
        except Exception:
            pass
    return answers


def reconcile(report_id: int | None = None, *, connect: Callable | None = None) -> dict:
    """Check the stored names of one HTML report, or of all, against the catalog and link them."""
    from app.database import get_db

    now = _now()
    with get_db() as db:
        reports = [
            int(row["id"]) for row in db.execute(
                "SELECT id FROM reports WHERE report_kind=? AND (? IS NULL OR id=?) ORDER BY id",
                (html_reports.KIND_HTML, report_id, report_id),
            ).fetchall()
        ]
        for item in reports:
            sync_schedule_reference(db, item, now=now)
        references = sorted({
            row["reference"] for row in db.execute(
                f"SELECT reference FROM html_report_references WHERE report_id IN ({','.join('?' * len(reports)) or 'NULL'})",
                reports,
            ).fetchall()
        })
    summary_result = {"status": "not_requested", "reports": len(reports), "names": len(references),
                      LINKED: 0, NOT_FOUND: 0, UNVERIFIED: 0, AMBIGUOUS: 0, "catalog": "not_needed"}
    if not references:
        return summary_result
    catalog = read_catalog(references, connect=connect) if (connect or catalog_configured()) else None
    summary_result["catalog"] = "read" if catalog is not None else "unavailable"
    with get_db() as db:
        for item in reports:
            linked = link_references(db, item, catalog=catalog, now=now)
            for key in (LINKED, NOT_FOUND, UNVERIFIED, AMBIGUOUS):
                summary_result[key] += linked[key]
    summary_result["status"] = "completed" if catalog is not None else "completed_with_warnings"
    return summary_result


def reconcile_quietly(report_id: int | None = None) -> dict | None:
    """``reconcile`` for callers whose own work must never fail because of it."""
    try:
        return reconcile(report_id)
    except Exception:
        logger.exception("HTML report sources could not be checked")
        return None


def start_catalog_check(report_id: int) -> None:
    """After a refresh: confirm the names the catalog has not answered yet, off the request."""
    if not catalog_configured():
        return
    threading.Thread(
        target=reconcile_quietly, args=(int(report_id),), name=f"html-report-sources-{int(report_id)}", daemon=True,
    ).start()


# --- What Pipelines shows --------------------------------------------------------

def lineage_block(db, report_id: int) -> dict | None:
    """How an HTML report's sources were found, for the Pipelines page."""
    report = _html_report(db, report_id)
    if report is None:
        return None
    try:
        read = json.loads(report["html_sources_json"] or "null")
    except (TypeError, ValueError):
        read = None
    rows = db.execute(
        """SELECT reference, found_by, evidence, status, source_id, table_name
             FROM html_report_references WHERE report_id=? ORDER BY reference""",
        (int(report_id),),
    ).fetchall()
    counts = {LINKED: 0, NOT_FOUND: 0, UNVERIFIED: 0, AMBIGUOUS: 0}
    for row in rows:
        counts[row["status"] if row["status"] in counts else UNVERIFIED] += 1
    by_table: dict[str, dict] = {}
    for row in rows:
        if row["status"] == LINKED and row["table_name"]:
            item = by_table.setdefault(row["table_name"], {"found_by": row["found_by"], "evidence": row["evidence"] or ""})
            if item["found_by"] == FOUND_BY_SCHEDULE and row["found_by"] != FOUND_BY_SCHEDULE:
                item.update(found_by=row["found_by"], evidence=row["evidence"] or "")
    return {
        "read": isinstance(read, dict),
        "read_at": read.get("read_at") if isinstance(read, dict) else None,
        "run_id": read.get("run_id") if isinstance(read, dict) else None,
        "commit": read.get("commit") if isinstance(read, dict) else None,
        "complete": bool(read.get("complete")) if isinstance(read, dict) else False,
        "dropped": int(read.get("dropped") or 0) if isinstance(read, dict) else 0,
        "counts": counts,
        "tables": by_table,
        "waiting": [row["reference"] for row in rows if row["status"] in (UNVERIFIED, AMBIGUOUS)][:20],
    }
