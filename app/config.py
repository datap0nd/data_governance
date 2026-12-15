import os
import sys
import threading
from pathlib import Path

from app import env_file
from app.flow_clock import TIMEZONE

# Base directory of the app
BASE_DIR = Path(__file__).resolve().parent.parent


def _load_env_file() -> tuple[Path | None, dict]:
    """Load local settings before module constants capture the environment.

    Diagnostics intentionally contain names and line numbers, never values.
    An explicit empty DG_ENV_FILE keeps tests and isolated tools independent of
    an installed Metronome settings file.
    """
    override = os.environ.get("DG_ENV_FILE")
    path = None if override == "" else Path(override) if override is not None else BASE_DIR.parent / ".env"
    values, status = env_file.read(path)
    os.environ.update(values)
    return path, status


# What the process was started with, before the settings file was applied. A
# name later removed from the file falls back to this, not to nothing.
_STARTING_ENVIRONMENT = dict(os.environ)
ENV_FILE, ENV_FILE_STATUS = _load_env_file()
_names_from_file = set(ENV_FILE_STATUS["loaded_names"])


def current_setting(name: str) -> str | None:
    """One setting as the settings file holds it now; the environment without a file.

    For values the host PC changes while Metronome runs (SQL passwords), so a
    save or clear applies without restarting the service or its workers.
    """
    if ENV_FILE is None:
        return os.environ.get(name) or None
    return env_file.read(ENV_FILE)[0].get(name) or None

# SQLite database file (the app's own database, not production)
DB_PATH = os.environ.get("DG_DB_PATH", str(BASE_DIR / "governance.db"))
PIPELINE_INSIGHTS_DB_PATH = os.environ.get(
    "DG_PIPELINE_INSIGHTS_DB_PATH",
    str(Path(DB_PATH).with_name("pipeline_insights.db")),
)

# Flow schedules are wall-clock values in one named timezone.  Persisted
# monitoring timestamps are UTC, so changing this setting does not reinterpret
# new evidence; it only changes future schedule occurrences.
FLOW_TIMEZONE = TIMEZONE

def _live_values(env) -> dict:
    """Connections, credentials and folders as ``env`` defines them.

    These are the values an operator changes on the Settings page. They are
    derived in one place so that start-up and ``refresh`` cannot disagree.
    """
    # PostgreSQL credentials for READ-ONLY freshness probing
    # WARNING: These credentials must ONLY be used for SELECT queries.
    # NEVER use them for INSERT, UPDATE, DELETE, DROP, or any write operation.
    pghost = env.get("PGHOST", "")
    pgport = env.get("PGPORT", "") or "5432"
    pgdatabase = env.get("PGDATABASE", "postgres")
    return {
        # Outbound proxy override for the GitHub update check and remote Flow
        # control, e.g. http://proxyhost:8080. When unset, the app uses
        # HTTPS_PROXY/HTTP_PROXY if present, then asks Windows to evaluate the
        # system proxy settings (including a configured PAC setup script), then
        # goes direct. A PAC URL itself is NOT a valid value here. The settings
        # file keeps the name this value was first given.
        "OUTBOUND_PROXY": env.get("DG_PBI_PROXY", ""),
        "PGHOST": pghost,
        "PGPORT": pgport,
        "PGUSER": env.get("PGUSER", ""),
        "PGPASSWORD": env.get("PGPASSWORD", ""),
        "PGDATABASE": pgdatabase,
        # PostgreSQL credentials for Flow SQL handoffs and explicit
        # materialized-view refreshes. Kept separate from the read-only probing
        # credentials above: user and password have no fallback, while
        # host/port/database may reuse the probing connection's location.
        "UPLOAD_PGHOST": env.get("DG_UPLOAD_PGHOST", "") or pghost,
        "UPLOAD_PGPORT": env.get("DG_UPLOAD_PGPORT", "") or pgport,
        "UPLOAD_PGDATABASE": env.get("DG_UPLOAD_PGDATABASE", "") or pgdatabase,
        "UPLOAD_PGUSER": env.get("DG_UPLOAD_PGUSER", ""),
        "UPLOAD_PGPASSWORD": env.get("DG_UPLOAD_PGPASSWORD", ""),
    }


_live = _live_values(os.environ)
LIVE_NAMES = tuple(_live)

OUTBOUND_PROXY = _live["OUTBOUND_PROXY"]

# How often to run scheduled scans and checks (in hours)
SCAN_INTERVAL_HOURS = int(os.environ.get("DG_SCAN_INTERVAL_HOURS", "24"))
CHECK_INTERVAL_HOURS = int(os.environ.get("DG_CHECK_INTERVAL_HOURS", "6"))

# AI configuration. Local models are reached through an OpenAI-compatible
# endpoint; the application itself never loads the checkpoint into the web process.
AI_MODEL = os.environ.get("DG_AI_MODEL", "Qwen/Qwen3.8-27B")
AI_API_KEY = os.environ.get("DG_AI_API_KEY", "")

# Read endpoint URL: endpoint_url.txt takes priority, then DG_AI_API_URL env var
_endpoint_file = BASE_DIR.parent / "endpoint_url.txt"
if _endpoint_file.exists():
    _ai_url = _endpoint_file.read_text(encoding="utf-8").strip().rstrip("/")
else:
    _ai_url = os.environ.get("DG_AI_API_URL", "").strip().rstrip("/")

if _ai_url:
    # Append /chat/completions if endpoint ends with /v1
    if _ai_url.endswith("/v1"):
        _ai_url += "/chat/completions"
    AI_API_URL = _ai_url
    AI_MOCK = False
else:
    AI_API_URL = "http://localhost:11434/v1/chat/completions"
    AI_MOCK = os.environ.get("DG_AI_MOCK", "true").lower() in ("true", "1", "yes")


def _bounded_int_env(name: str, default: int, minimum: int, maximum: int) -> int:
    try:
        return min(maximum, max(minimum, int(os.environ.get(name, str(default)))))
    except ValueError:
        return default


def _bounded_float_env(name: str, default: float, minimum: float, maximum: float) -> float:
    try:
        return min(maximum, max(minimum, float(os.environ.get(name, str(default)))))
    except ValueError:
        return default


AI_PROVIDER_PROFILE = os.environ.get("DG_AI_PROVIDER_PROFILE", "auto").strip() or "auto"
AI_REASONING_EFFORT = os.environ.get("DG_AI_REASONING_EFFORT", "medium").strip().casefold()
if AI_REASONING_EFFORT not in {"low", "medium", "xhigh"}:
    AI_REASONING_EFFORT = "medium"
AI_AGENT_MAX_TOOL_CALLS = _bounded_int_env("DG_AI_AGENT_MAX_TOOL_CALLS", 8, 1, 12)
AI_AGENT_MAX_MODEL_TURNS = _bounded_int_env("DG_AI_AGENT_MAX_MODEL_TURNS", 6, 1, 8)
AI_AGENT_MAX_SECONDS = _bounded_int_env("DG_AI_AGENT_MAX_SECONDS", 180, 30, 300)
AI_AGENT_HTTP_TIMEOUT_SECONDS = _bounded_float_env(
    "DG_AI_AGENT_HTTP_TIMEOUT_SECONDS", 90.0, 10.0, 180.0
)
AI_AGENT_MAX_OUTPUT_TOKENS = _bounded_int_env(
    "DG_AI_AGENT_MAX_OUTPUT_TOKENS", 4096, 512, 8192
)
AI_AGENT_TEMPERATURE = _bounded_float_env("DG_AI_AGENT_TEMPERATURE", 1.0, 0.0, 1.5)
AI_AGENT_TOP_P = _bounded_float_env("DG_AI_AGENT_TOP_P", 0.95, 0.1, 1.0)

# PostgreSQL credentials for READ-ONLY freshness probing
# WARNING: These credentials must ONLY be used for SELECT queries.
# NEVER use them for INSERT, UPDATE, DELETE, DROP, or any write operation.
PGHOST = _live["PGHOST"]
PGPORT = _live["PGPORT"]
PGUSER = _live["PGUSER"]
PGPASSWORD = _live["PGPASSWORD"]
PGDATABASE = _live["PGDATABASE"]
# Bound each read-only scanner statement so a broken PostgreSQL connection or
# catalog lock cannot leave lineage discovery invisible for half an hour.  The
# durable scanner heartbeat will flag a run sooner if it stops making progress.
PG_SCAN_STATEMENT_TIMEOUT_SECONDS = _bounded_int_env(
    "DG_PG_SCAN_STATEMENT_TIMEOUT_SECONDS", 180, 30, 900
)

# PostgreSQL credentials for Flow SQL handoffs and explicit materialized-view
# refreshes. Kept separate from the read-only probing credentials above:
# user and password have no fallback, while host/port/database may reuse the
# probing connection's location.
UPLOAD_PGHOST = _live["UPLOAD_PGHOST"]
UPLOAD_PGPORT = _live["UPLOAD_PGPORT"]
UPLOAD_PGDATABASE = _live["UPLOAD_PGDATABASE"]
UPLOAD_PGUSER = _live["UPLOAD_PGUSER"]
UPLOAD_PGPASSWORD = _live["UPLOAD_PGPASSWORD"]


# --- Changing these values while Metronome runs --------------------------------
#
# Most modules bind the names above at import (``from app.config import
# PGHOST``). ``refresh`` re-reads the settings file, recomputes them, and
# replaces the old value in every loaded Metronome module that still holds it,
# so a connection saved on the Settings page, or an edit to ``.env``, applies
# to the next query in the web service and in each worker without a restart.
# A module that was given a different value on purpose (a test, a script) is
# left alone, because only an attribute equal to the old value is replaced.

_refresh_lock = threading.Lock()
_env_file_signature: tuple | None = None
_APP_DIR = str(BASE_DIR / "app")


def _file_signature() -> tuple | None:
    if ENV_FILE is None:
        return None
    try:
        stat = Path(ENV_FILE).stat()
    except OSError:
        return None
    return (stat.st_mtime_ns, stat.st_size)


def settings_file_signature() -> tuple | None:
    """A value that changes whenever the settings file is written; None without one."""
    return _file_signature()


def _is_metronome_module(module) -> bool:
    name = getattr(module, "__name__", "") or ""
    if name == "app" or name.startswith("app."):
        return True
    # The worker runs app/flow_worker.py as a script, whose fallback imports
    # load sibling modules under their bare names.
    return str(getattr(module, "__file__", "") or "").startswith(_APP_DIR)


def refresh() -> list[str]:
    """Apply the settings file as it is now; return the names that changed."""
    global ENV_FILE_STATUS, _names_from_file, _env_file_signature
    with _refresh_lock:
        if ENV_FILE is not None:
            values, status = env_file.read(ENV_FILE)
            if status.get("error"):
                # Unreadable for a moment (being rewritten, locked): keep what
                # is in force rather than fall back to an empty file.
                return []
            for name in _names_from_file - set(values):
                if name in _STARTING_ENVIRONMENT:
                    os.environ[name] = _STARTING_ENVIRONMENT[name]
                else:
                    os.environ.pop(name, None)
            os.environ.update(values)
            _names_from_file = set(values)
            ENV_FILE_STATUS = status
            _env_file_signature = _file_signature()
        own = sys.modules[__name__]
        changed = []
        for name, value in _live_values(os.environ).items():
            old = getattr(own, name)
            if old == value:
                continue
            changed.append(name)
            setattr(own, name, value)
            for module in list(sys.modules.values()):
                if module is None or module is own or not _is_metronome_module(module):
                    continue
                held = module.__dict__.get(name, _refresh_lock)
                if type(held) is type(old) and held == old:
                    setattr(module, name, value)
        return changed


def refresh_if_changed() -> list[str]:
    """``refresh`` only when the settings file was written since the last look.

    Cheap enough to call on every worker loop and scheduler tick: one ``stat``.
    """
    if ENV_FILE is None or _file_signature() == _env_file_signature:
        return []
    return refresh()


_env_file_signature = _file_signature()
