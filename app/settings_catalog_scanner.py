"""Scanner, freshness and update settings read by the web service.

Imported by ``app.settings_catalog``. Declare a setting here only together
with the code that reads it through ``settings_registry.get``.

Each default is the constant of the module that uses the value, so the page
and the code show the same number. Those ``app/main.py`` owns are written out
here instead, because this module cannot import it without a cycle;
``tests/test_settings_scanner_schedules.py`` holds each of them to its
constant.

The code reads these through ``app.scanner.limits``, which asks the registry
at the moment of use.
"""
from __future__ import annotations

from app import data_overview, freshness
from app.scanner import jobs, prober, runner
from app.settings_registry import Setting, register, subscribe

# --- Scanner ---------------------------------------------------------------------

SCHEDULE = "Schedule"
TROUBLE = "When a scan has trouble"
POSTGRES = "Read-only PostgreSQL checks"

register(Setting(
    key="scan.late_start_hours", section="scanner", group=SCHEDULE,
    # Under a day, so one day's refresh is never still waiting when the next is due.
    label="Start a late daily refresh within", kind="int", default=6, minimum=1, maximum=23, unit="hours",
    help="If Metronome was off, busy or updating at the scheduled time, the refresh still starts once "
         "that clears, up to this long afterwards.",
))
register(Setting(
    key="scan.retry_minutes", section="scanner", group=SCHEDULE,
    label="Try a refused daily refresh again every", kind="int", default=5, minimum=1, maximum=120,
    unit="minutes",
    help="When the refresh cannot start because other scanner work or an update is in progress, it tries "
         "again this often until its late-start time runs out.",
))


register(Setting(
    key="scan.stalled_after_seconds", section="scanner", group=TROUBLE, label="Show a scan as stalled after",
    kind="int", default=jobs.DEFAULT_STALE_AFTER_SECONDS, minimum=60, maximum=3600, unit="seconds",
    env=("DG_SCANNER_STALE_AFTER_SECONDS",),
    help="A running scan with no progress for this long is marked stalled on the Scanner page and the "
         "people listed for scan failures are emailed; the scan itself is not stopped.",
))

register(Setting(
    key="probe.connect_timeout_seconds", section="scanner", group=POSTGRES, label="Wait to connect",
    kind="int", default=prober.CONNECT_TIMEOUT_SECONDS, minimum=1, maximum=120, unit="seconds",
    help="How long a check waits for the PostgreSQL server to accept the connection before it gives up.",
))
register(Setting(
    key="probe.lock_timeout_seconds", section="scanner", group=POSTGRES, label="Wait for a locked table",
    kind="int", default=prober.LOCK_TIMEOUT_SECONDS, minimum=1, maximum=600, unit="seconds",
    help="A check that waits this long for a table locked by other work gives up on that table.",
))
register(Setting(
    key="probe.statement_timeout_seconds", section="scanner", group=POSTGRES,
    label="Longest a single query may run", kind="int", default=prober.STATEMENT_TIMEOUT_SECONDS,
    minimum=30, maximum=900, unit="seconds", env=("DG_PG_SCAN_STATEMENT_TIMEOUT_SECONDS",),
    help="A freshness or lineage query that runs longer than this is cancelled, so one slow table cannot "
         "hold up the whole scan.",
))

# --- Freshness and alerts --------------------------------------------------------

OUTDATED = "Outdated sources"

register(Setting(
    key="freshness.grace_hours", section="freshness", group=OUTDATED,
    label="Time allowed after a scheduled refresh", kind="int", default=freshness.GRACE_HOURS,
    minimum=0, maximum=168, unit="hours",
    help="A source or Flow with a set refresh time counts as late only once this long has passed since "
         "that time without new data.",
))
register(Setting(
    key="freshness.alert_severity", section="freshness", group=OUTDATED,
    label="Alert level for an outdated source", kind="choice", default=prober.FRESHNESS_ALERT_SEVERITY,
    choices=prober.FRESHNESS_ALERT_SEVERITIES, choice_labels=("Critical", "Warning"), applies="next_scan",
    help="Used for alerts raised from the next freshness check on; alerts that are already open keep "
         "their level.",
))
register(Setting(
    key="freshness.probe_history_days", section="freshness", group=OUTDATED,
    label="Keep freshness check history for", kind="int", default=prober.SOURCE_PROBE_RETENTION_DAYS,
    minimum=7, maximum=3650, unit="days", applies="next_scan",
    help="Older results are deleted after each freshness check; the latest result for every source is "
         "always kept.",
))

# --- Dashboard: data up to ----------------------------------------------------------

UP_TO = "Data up to (dashboard)"

register(Setting(
    key=data_overview.SCRIPT, section="freshness", group=UP_TO,
    label="Super view script", kind="path", default="", optional=True,
    placeholder=r"D:\Scripts\super_view.sql",
    help="The .sql file that returns one row per table or materialized view with its name and the date its "
         "data goes up to. Metronome runs only the script's query, read-only: the body of its CREATE VIEW, "
         "or its last SELECT. The dashboard says so when the file cannot be read or run.",
))
register(Setting(
    key=data_overview.DATABASE, section="freshness", group=UP_TO,
    label="Database the script runs in", kind="text", default="", optional=True,
    placeholder="The Flow upload database",
    help="Leave empty to use the database of the Flow upload connection.",
))
register(Setting(
    key=data_overview.MINUTES, section="freshness", group=UP_TO,
    label="Run the script again every", kind="int", default=data_overview.DEFAULT_MINUTES,
    minimum=5, maximum=1440, unit="minutes",
    help="While the dashboard is open. Read now on the dashboard runs it at once.",
))

# The grace is used for every source and Flow row a page lists, so the
# freshness module keeps it in memory and reads it again when it is saved.
subscribe(("freshness.grace_hours",), freshness.refresh_grace_period)

# --- Updates, backups and logs ---------------------------------------------------

UPDATES = "Updates"
BACKUPS = "Backups"

register(Setting(
    key="updates.check_seconds", section="updates", group=UPDATES, label="Check for a new version every",
    kind="int", default=90, minimum=60, maximum=86400, unit="seconds",
    help="How often Metronome asks GitHub whether a newer version has been released.",
))
register(Setting(
    key="updates.retry_minutes", section="updates", group=UPDATES,
    label="After a failed install, try the same version again after", kind="int", default=30,
    minimum=5, maximum=1440, unit="minutes",
    help="Stops a version that fails to install from being tried again at every check; choosing Install "
         "on the Updates page is never held back.",
))

register(Setting(
    key="backups.daily_time", section="updates", group=BACKUPS, label="Daily database backup", kind="time",
    default="06:00",
    help="When Metronome copies its own database each day.",
))
register(Setting(
    key="backups.keep", section="updates", group=BACKUPS, label="Backups to keep", kind="int",
    default=runner.KEEP_ALL_BACKUPS, minimum=0, maximum=3650, unit="backups",
    help="After each backup, before a scan or at the daily time, older copies beyond this number are "
         "deleted; 0 keeps every backup.",
))
