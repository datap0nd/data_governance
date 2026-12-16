import sqlite3
from contextlib import contextmanager
from app.config import DB_PATH

SQLITE_BUSY_TIMEOUT_MS = 60000

SCHEMA = """
CREATE TABLE IF NOT EXISTS sources (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    name            TEXT UNIQUE NOT NULL,
    type            TEXT NOT NULL,
    connection_info TEXT,
    source_query    TEXT,
    owner           TEXT,
    refresh_schedule TEXT,
    tags            TEXT,
    discovered_by   TEXT DEFAULT 'manual',
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS source_probes (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id       INTEGER REFERENCES sources(id),
    probed_at       DATETIME DEFAULT CURRENT_TIMESTAMP,
    last_data_at    DATETIME,
    row_count       INTEGER,
    status          TEXT,
    message         TEXT
);

-- Sparse, durable history of actual source changes.  Ordinary probes are
-- intentionally pruned, but the investigator needs a long-lived cadence
-- baseline to distinguish a broken feed from a freshness rule that does not
-- fit an annual/monthly/reference source.  One row is stored only when the
-- observed data timestamp or row count changes.
CREATE TABLE IF NOT EXISTS source_activity_history (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id       INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    observed_at     DATETIME NOT NULL,
    last_data_at    DATETIME,
    row_count       INTEGER,
    status          TEXT,
    UNIQUE(source_id, last_data_at, row_count)
);

CREATE INDEX IF NOT EXISTS idx_source_activity_history_source
    ON source_activity_history(source_id, observed_at DESC);

CREATE TABLE IF NOT EXISTS reports (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    name            TEXT UNIQUE NOT NULL,
    tmdl_path       TEXT,
    owner           TEXT,
    business_owner  TEXT,
    recipients      TEXT,
    frequency       TEXT,
    last_published  DATETIME,
    powerbi_url     TEXT,
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS report_tables (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id       INTEGER REFERENCES reports(id),
    table_name      TEXT NOT NULL,
    source_id       INTEGER REFERENCES sources(id),
    source_expression TEXT,
    last_scanned    DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(report_id, table_name)
);

CREATE TABLE IF NOT EXISTS scan_runs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
    finished_at     DATETIME,
    reports_scanned INTEGER,
    sources_found   INTEGER,
    new_sources     INTEGER,
    changed_queries INTEGER,
    broken_refs     INTEGER,
    status          TEXT,
    components_json TEXT,
    log             TEXT
);

-- Durable, user-visible lifecycle for every scanner operation.  ``scan_runs``
-- keeps the domain result of a full catalog scan; this table also represents
-- focused lineage rechecks and source probes while they are still executing.
CREATE TABLE IF NOT EXISTS scanner_jobs (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    job_type         TEXT NOT NULL,
    trigger_source   TEXT NOT NULL DEFAULT 'manual',
    status           TEXT NOT NULL DEFAULT 'queued',
    current_step     TEXT,
    message          TEXT,
    progress_current INTEGER,
    progress_total   INTEGER,
    context_json     TEXT NOT NULL DEFAULT '{}',
    result_json      TEXT,
    scan_run_id      INTEGER REFERENCES scan_runs(id) ON DELETE SET NULL,
    created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    started_at       DATETIME,
    heartbeat_at     DATETIME,
    finished_at      DATETIME
);

CREATE INDEX IF NOT EXISTS idx_scanner_jobs_status
    ON scanner_jobs(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scanner_jobs_created
    ON scanner_jobs(created_at DESC);

CREATE TABLE IF NOT EXISTS scanner_module_runs (
    id                       INTEGER PRIMARY KEY AUTOINCREMENT,
    scanner_job_id           INTEGER REFERENCES scanner_jobs(id) ON DELETE SET NULL,
    scan_run_id              INTEGER REFERENCES scan_runs(id) ON DELETE SET NULL,
    module_key               TEXT NOT NULL,
    trigger_source           TEXT NOT NULL DEFAULT 'manual',
    status                   TEXT NOT NULL DEFAULT 'queued',
    summary                  TEXT,
    details_json             TEXT NOT NULL DEFAULT '{}',
    log                      TEXT,
    started_at               DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    heartbeat_at             DATETIME,
    finished_at              DATETIME,
    stalled_notified_at      DATETIME,
    notification_dispatch_id INTEGER REFERENCES outlook_dispatches(id) ON DELETE SET NULL,
    notification_status      TEXT,
    notification_error       TEXT
);

CREATE INDEX IF NOT EXISTS idx_scanner_module_runs_module
    ON scanner_module_runs(module_key, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_scanner_module_runs_job
    ON scanner_module_runs(scanner_job_id, id);

CREATE TABLE IF NOT EXISTS probe_runs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
    finished_at     DATETIME,
    sources_probed  INTEGER,
    fresh           INTEGER DEFAULT 0,
    stale           INTEGER DEFAULT 0,
    outdated        INTEGER DEFAULT 0,
    unknown         INTEGER DEFAULT 0,
    status          TEXT,
    log             TEXT
);

CREATE TABLE IF NOT EXISTS checks (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    name            TEXT,
    source_id       INTEGER REFERENCES sources(id),
    type            TEXT NOT NULL,
    config          TEXT NOT NULL,
    severity        TEXT DEFAULT 'critical',
    enabled         INTEGER DEFAULT 1,
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS check_results (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    check_id        INTEGER REFERENCES checks(id),
    ran_at          DATETIME DEFAULT CURRENT_TIMESTAMP,
    status          TEXT NOT NULL,
    value           REAL,
    message         TEXT
);

CREATE TABLE IF NOT EXISTS alerts (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    check_result_id     INTEGER REFERENCES check_results(id),
    source_id           INTEGER REFERENCES sources(id),
    scan_run_id         INTEGER REFERENCES scan_runs(id),
    severity            TEXT NOT NULL,
    message             TEXT NOT NULL,
    acknowledged        INTEGER DEFAULT 0,
    acknowledged_by     TEXT,
    created_at          DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS actions (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id       INTEGER REFERENCES sources(id),
    report_id       INTEGER REFERENCES reports(id),
    flow_id         INTEGER REFERENCES flows(id),
    type            TEXT NOT NULL,
    status          TEXT DEFAULT 'open',
    assigned_to     TEXT,
    notes           TEXT,
    fingerprint     TEXT,
    check_id        INTEGER REFERENCES checks(id),
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
    resolved_at     DATETIME
);

CREATE TABLE IF NOT EXISTS query_versions (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    artifact_kind       TEXT NOT NULL,
    artifact_key        TEXT NOT NULL,
    report_id           INTEGER REFERENCES reports(id),
    source_id           INTEGER REFERENCES sources(id),
    artifact_name       TEXT NOT NULL,
    language            TEXT NOT NULL,
    query_text          TEXT NOT NULL,
    query_hash          TEXT NOT NULL,
    previous_version_id INTEGER REFERENCES query_versions(id),
    scan_run_id         INTEGER REFERENCES scan_runs(id),
    action_id           INTEGER REFERENCES actions(id),
    is_baseline         INTEGER DEFAULT 0,
    detected_at         DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS upstream_systems (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    name            TEXT UNIQUE NOT NULL,
    code            TEXT NOT NULL,
    refresh_day     TEXT,
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS report_pages (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id       INTEGER REFERENCES reports(id),
    page_name       TEXT NOT NULL,
    page_ordinal    INTEGER DEFAULT 0,
    last_scanned    DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(report_id, page_name)
);

CREATE TABLE IF NOT EXISTS report_visuals (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    page_id         INTEGER REFERENCES report_pages(id),
    visual_id       TEXT NOT NULL,
    visual_type     TEXT,
    title           TEXT,
    last_scanned    DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(page_id, visual_id)
);

CREATE TABLE IF NOT EXISTS visual_fields (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    visual_id       INTEGER REFERENCES report_visuals(id),
    table_name      TEXT NOT NULL,
    field_name      TEXT NOT NULL,
    UNIQUE(visual_id, table_name, field_name)
);

CREATE TABLE IF NOT EXISTS report_measures (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id       INTEGER REFERENCES reports(id),
    table_name      TEXT NOT NULL,
    measure_name    TEXT NOT NULL,
    measure_dax     TEXT,
    UNIQUE(report_id, table_name, measure_name)
);

CREATE TABLE IF NOT EXISTS report_columns (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id       INTEGER REFERENCES reports(id),
    table_name      TEXT NOT NULL,
    column_name     TEXT NOT NULL,
    UNIQUE(report_id, table_name, column_name)
);

CREATE TABLE IF NOT EXISTS tasks (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT NOT NULL,
    description TEXT,
    status      TEXT DEFAULT 'backlog',
    priority    TEXT DEFAULT 'medium',
    assigned_to TEXT,
    due_date    TEXT,
    position    INTEGER DEFAULT 0,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at  DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS email_schedules (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    schedule_key    TEXT UNIQUE NOT NULL,
    person_id       INTEGER,
    content_types   TEXT DEFAULT 'tasks',
    enabled         INTEGER DEFAULT 0,
    recurrence      TEXT DEFAULT 'weekly',
    weekdays        TEXT DEFAULT 'monday',
    month_day       INTEGER,
    send_time       TEXT DEFAULT '09:00',
    recipients      TEXT,
    subject         TEXT,
    last_sent_at    DATETIME,
    next_run_at     DATETIME,
    last_error      TEXT,
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS pbi_recurrences (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    name                TEXT NOT NULL,
    enabled             INTEGER DEFAULT 0,
    workspace_id        TEXT NOT NULL,
    workspace_name      TEXT,
    report_id           TEXT NOT NULL,
    report_name         TEXT NOT NULL,
    report_url          TEXT,
    embed_url           TEXT NOT NULL,
    dataset_id          TEXT,
    page_name           TEXT NOT NULL,
    page_display_name   TEXT,
    visual_name         TEXT NOT NULL,
    visual_title        TEXT,
    visual_type         TEXT,
    owner_name          TEXT,
    delivery_mode       TEXT DEFAULT 'subgroups',
    recipients          TEXT,
    group_column        TEXT NOT NULL,
    subject_template    TEXT NOT NULL,
    alert_message       TEXT,
    recurrence          TEXT DEFAULT 'weekly',
    weekdays            TEXT DEFAULT 'monday',
    month_day           INTEGER,
    send_time           TEXT DEFAULT '08:00',
    next_run_at         DATETIME,
    last_run_at         DATETIME,
    last_sent_at        DATETIME,
    last_status         TEXT,
    last_error          TEXT,
    last_row_count      INTEGER,
    created_by          TEXT,
    created_at          DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at          DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS pbi_recurrence_groups (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    recurrence_id   INTEGER NOT NULL REFERENCES pbi_recurrences(id) ON DELETE CASCADE,
    match_value     TEXT NOT NULL,
    display_name    TEXT NOT NULL,
    recipients      TEXT NOT NULL,
    enabled         INTEGER DEFAULT 1,
    UNIQUE(recurrence_id, match_value)
);

CREATE TABLE IF NOT EXISTS pbi_recurrence_rules (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    recurrence_id   INTEGER NOT NULL REFERENCES pbi_recurrences(id) ON DELETE CASCADE,
    position        INTEGER DEFAULT 0,
    column_name     TEXT NOT NULL,
    operator        TEXT NOT NULL,
    compare_value   TEXT
);

CREATE TABLE IF NOT EXISTS pbi_recurrence_runs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    recurrence_id   INTEGER NOT NULL REFERENCES pbi_recurrences(id) ON DELETE CASCADE,
    trigger_type    TEXT NOT NULL,
    mode            TEXT NOT NULL,
    status          TEXT NOT NULL,
    started_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
    finished_at     DATETIME,
    exported_rows   INTEGER DEFAULT 0,
    matched_rows    INTEGER DEFAULT 0,
    email_count     INTEGER DEFAULT 0,
    detail          TEXT,
    error           TEXT
);

CREATE TABLE IF NOT EXISTS event_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_type TEXT NOT NULL,
    entity_id   INTEGER,
    entity_name TEXT,
    action      TEXT NOT NULL,
    detail      TEXT,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS scripts (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    path            TEXT UNIQUE NOT NULL,
    display_name    TEXT NOT NULL,
    owner           TEXT,
    last_modified   DATETIME,
    last_scanned    DATETIME,
    file_size       INTEGER,
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS script_tables (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    script_id       INTEGER NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
    table_name      TEXT NOT NULL,
    direction       TEXT NOT NULL,
    source_id       INTEGER REFERENCES sources(id),
    UNIQUE(script_id, table_name, direction)
);

CREATE INDEX IF NOT EXISTS idx_script_tables_script_id ON script_tables(script_id);
CREATE INDEX IF NOT EXISTS idx_script_tables_source_id ON script_tables(source_id);
CREATE INDEX IF NOT EXISTS idx_scripts_path ON scripts(path);

CREATE VIEW IF NOT EXISTS lineage AS
    SELECT DISTINCT source_id, report_id
    FROM report_tables
    WHERE source_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_source_probes_source_id ON source_probes(source_id);
CREATE INDEX IF NOT EXISTS idx_report_tables_source_id ON report_tables(source_id);
CREATE INDEX IF NOT EXISTS idx_report_tables_report_id ON report_tables(report_id);
CREATE INDEX IF NOT EXISTS idx_alerts_source_id ON alerts(source_id);
CREATE INDEX IF NOT EXISTS idx_alerts_acknowledged ON alerts(acknowledged);
CREATE INDEX IF NOT EXISTS idx_alerts_created_at ON alerts(created_at);
CREATE INDEX IF NOT EXISTS idx_event_log_created_at ON event_log(created_at);
CREATE INDEX IF NOT EXISTS idx_actions_source_id ON actions(source_id);
CREATE INDEX IF NOT EXISTS idx_actions_status ON actions(status);
CREATE INDEX IF NOT EXISTS idx_query_versions_artifact ON query_versions(artifact_key, id DESC);
CREATE INDEX IF NOT EXISTS idx_query_versions_report ON query_versions(report_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_query_versions_source ON query_versions(source_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_query_versions_action ON query_versions(action_id);
CREATE INDEX IF NOT EXISTS idx_email_schedules_key ON email_schedules(schedule_key);
CREATE INDEX IF NOT EXISTS idx_email_schedules_next_run ON email_schedules(enabled, next_run_at);
CREATE INDEX IF NOT EXISTS idx_pbi_recurrences_next_run ON pbi_recurrences(enabled, next_run_at);
CREATE INDEX IF NOT EXISTS idx_pbi_recurrence_groups_parent ON pbi_recurrence_groups(recurrence_id);
CREATE INDEX IF NOT EXISTS idx_pbi_recurrence_rules_parent ON pbi_recurrence_rules(recurrence_id, position);
CREATE INDEX IF NOT EXISTS idx_pbi_recurrence_runs_parent ON pbi_recurrence_runs(recurrence_id, started_at);
CREATE INDEX IF NOT EXISTS idx_report_pages_report_id ON report_pages(report_id);
CREATE INDEX IF NOT EXISTS idx_report_visuals_page_id ON report_visuals(page_id);
CREATE INDEX IF NOT EXISTS idx_visual_fields_visual_id ON visual_fields(visual_id);
CREATE INDEX IF NOT EXISTS idx_report_measures_report_id ON report_measures(report_id);
CREATE INDEX IF NOT EXISTS idx_report_columns_report_id ON report_columns(report_id);

CREATE TABLE IF NOT EXISTS pbi_usage_days (
    date TEXT PRIMARY KEY,
    synced_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS pbi_report_views (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_name TEXT NOT NULL,
    report_id INTEGER REFERENCES reports(id),
    view_date TEXT NOT NULL,
    view_count INTEGER DEFAULT 0,
    unique_users INTEGER DEFAULT 0,
    UNIQUE(report_name, view_date)
);

CREATE TABLE IF NOT EXISTS pbi_report_user_views (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_guid TEXT,
    report_name TEXT NOT NULL,
    report_id INTEGER REFERENCES reports(id),
    user_id TEXT NOT NULL,
    view_date TEXT NOT NULL,
    view_count INTEGER DEFAULT 0,
    UNIQUE(report_guid, report_name, user_id, view_date)
);

CREATE TABLE IF NOT EXISTS premium_viewers (
    email TEXT PRIMARY KEY,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS pbi_sync_runs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    sync_type   TEXT NOT NULL,
    attempt_id  TEXT,
    status      TEXT NOT NULL,
    started_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
    finished_at DATETIME,
    message     TEXT,
    details     TEXT
);

CREATE TABLE IF NOT EXISTS app_settings (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS flow_sites (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    name            TEXT UNIQUE NOT NULL,
    adapter         TEXT NOT NULL DEFAULT 'web_export',
    base_url        TEXT,
    auth_url        TEXT,
    discovery_enabled INTEGER NOT NULL DEFAULT 0,
    discovery_interval_hours INTEGER NOT NULL DEFAULT 168,
    discovery_scope_json TEXT NOT NULL DEFAULT '["Mobile"]',
    discovery_weekday TEXT NOT NULL DEFAULT 'saturday',
    discovery_time TEXT NOT NULL DEFAULT '06:00',
    next_scan_at    DATETIME,
    last_scan_at    DATETIME,
    last_scan_status TEXT,
    last_scan_error TEXT,
    enabled         INTEGER DEFAULT 1,
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS flow_reports (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    site_id             INTEGER NOT NULL REFERENCES flow_sites(id),
    name                TEXT NOT NULL,
    report_url          TEXT NOT NULL,
    ready_text          TEXT,
    open_export_text    TEXT,
    download_text       TEXT NOT NULL DEFAULT 'Download CSV',
    automation_json     TEXT NOT NULL DEFAULT '{}',
    notes               TEXT,
    discovery_key       TEXT,
    source_kind         TEXT NOT NULL DEFAULT 'manual',
    last_seen_at        DATETIME,
    stale               INTEGER NOT NULL DEFAULT 0,
    enabled             INTEGER DEFAULT 1,
    created_at          DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at          DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(site_id, name)
);

CREATE TABLE IF NOT EXISTS flow_report_filters (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id           INTEGER NOT NULL REFERENCES flow_reports(id),
    filter_key          TEXT NOT NULL,
    label               TEXT NOT NULL,
    control_label       TEXT NOT NULL,
    control_type        TEXT NOT NULL,
    options_json        TEXT NOT NULL DEFAULT '[]',
    automation_json     TEXT NOT NULL DEFAULT '{}',
    required            INTEGER DEFAULT 0,
    source_kind         TEXT NOT NULL DEFAULT 'manual',
    last_seen_at        DATETIME,
    stale               INTEGER NOT NULL DEFAULT 0,
    position            INTEGER DEFAULT 0,
    enabled             INTEGER DEFAULT 1,
    created_at          DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at          DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(report_id, filter_key)
);

CREATE TABLE IF NOT EXISTS flow_groups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    module TEXT NOT NULL,
    classification TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    UNIQUE(module, classification, name_key)
);

CREATE TABLE IF NOT EXISTS flow_group_members (
    flow_id INTEGER PRIMARY KEY REFERENCES flows(id) ON DELETE CASCADE,
    group_id INTEGER NOT NULL REFERENCES flow_groups(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_flow_group_members_group ON flow_group_members(group_id);

CREATE TRIGGER IF NOT EXISTS flow_group_member_removed AFTER DELETE ON flow_group_members
BEGIN
    UPDATE flow_groups SET version=version+1 WHERE id=OLD.group_id;
    DELETE FROM flow_groups WHERE id=OLD.group_id
        AND NOT EXISTS (SELECT 1 FROM flow_group_members WHERE group_id=OLD.group_id);
END;
CREATE TRIGGER IF NOT EXISTS flow_group_member_moved AFTER UPDATE OF group_id ON flow_group_members
WHEN OLD.group_id != NEW.group_id
BEGIN
    UPDATE flow_groups SET version=version+1 WHERE id IN (OLD.group_id,NEW.group_id);
    DELETE FROM flow_groups WHERE id=OLD.group_id
        AND NOT EXISTS (SELECT 1 FROM flow_group_members WHERE group_id=OLD.group_id);
END;

CREATE TABLE IF NOT EXISTS flows (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    name                TEXT UNIQUE NOT NULL,
    source_type         TEXT NOT NULL DEFAULT 'portal',
    site_id             INTEGER NOT NULL REFERENCES flow_sites(id),
    report_id           INTEGER NOT NULL REFERENCES flow_reports(id),
    outlook_subject_contains TEXT,
    outlook_last_identity TEXT,
    outlook_last_received_at DATETIME,
    outlook_last_attachment_name TEXT,
    outlook_last_subject TEXT,
    local_file_path     TEXT,
    local_file_worksheet TEXT,
    local_file_last_identity TEXT,
    local_file_config_revision INTEGER NOT NULL DEFAULT 1,
    python_scripts_json TEXT,
    python_script_arguments_json TEXT,
    python_script_values_json TEXT,
    export_views_json   TEXT NOT NULL DEFAULT '[]',
    download_links_json TEXT NOT NULL DEFAULT '[]',
    enabled             INTEGER DEFAULT 0,
    classification      TEXT NOT NULL DEFAULT 'production',
    selections_json     TEXT NOT NULL DEFAULT '{}',
    download_mode       TEXT NOT NULL DEFAULT 'single',
    period_strategy     TEXT NOT NULL DEFAULT 'fixed',
    window_weeks        INTEGER,
    file_format         TEXT NOT NULL DEFAULT 'csv',
    asap_download_type  TEXT,
    export_report_title INTEGER,
    export_filter_details INTEGER,
    excel_trim          TEXT NOT NULL DEFAULT 'none',
    excel_worksheets_json TEXT,
    browser_mode        TEXT NOT NULL DEFAULT 'headless',
    start_week          TEXT,
    end_week            TEXT,
    target_folder       TEXT NOT NULL,
    filename_template   TEXT NOT NULL,
    output_mode         TEXT NOT NULL DEFAULT 'run_folders',
    schedule_type       TEXT NOT NULL DEFAULT 'manual',
    schedule_time       TEXT,
    schedule_days       TEXT,
    schedule_day        INTEGER,
    next_run_at         DATETIME,
    last_run_at         DATETIME,
    last_success_at     DATETIME,
    last_status         TEXT,
    last_error          TEXT,
    transform_enabled   INTEGER NOT NULL DEFAULT 0,
    transform_script_path TEXT,
    sql_handoff_enabled INTEGER NOT NULL DEFAULT 0,
    sql_assign_owner   INTEGER NOT NULL DEFAULT 1,
    sql_mode            TEXT,
    sql_database        TEXT,
    sql_schema          TEXT,
    sql_table           TEXT,
    sql_uppercase       INTEGER NOT NULL DEFAULT 0,
    owner_person_id     INTEGER REFERENCES people(id) ON DELETE SET NULL,
    created_by          TEXT,
    created_at          DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at          DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS flow_runs (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    flow_id             INTEGER NOT NULL REFERENCES flows(id),
    trigger_type        TEXT NOT NULL,
    status              TEXT NOT NULL DEFAULT 'queued',
    requested_by        TEXT,
    worker_id           TEXT,
    job_json            TEXT NOT NULL,
    progress_json       TEXT,
    artifact_json       TEXT,
    error               TEXT,
    created_at          DATETIME DEFAULT CURRENT_TIMESTAMP,
    claimed_at          DATETIME,
    started_at          DATETIME,
    finished_at         DATETIME,
    heartbeat_at        DATETIME
);

-- Signed, non-executable remote test commands.  Deliberately retain only
-- opaque identifiers and safe reason codes; command bodies and Flow names
-- must never be persisted or sent back to GitHub.
CREATE TABLE IF NOT EXISTS remote_flow_commands (
    command_id           TEXT PRIMARY KEY,
    action               TEXT NOT NULL,
    flow_id              INTEGER,
    run_id               INTEGER,
    status               TEXT NOT NULL,
    reason_code          TEXT,
    issued_at            DATETIME,
    received_at          DATETIME NOT NULL,
    completed_at         DATETIME,
    navigation_expires_at DATETIME,
    navigation_ack_at    DATETIME
);

CREATE INDEX IF NOT EXISTS idx_remote_flow_commands_received
    ON remote_flow_commands(received_at DESC);
CREATE INDEX IF NOT EXISTS idx_remote_flow_commands_run
    ON remote_flow_commands(run_id);

CREATE TABLE IF NOT EXISTS flow_run_files (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id          INTEGER NOT NULL REFERENCES flow_runs(id),
    period_key      TEXT,
    file_path       TEXT NOT NULL,
    filename        TEXT NOT NULL,
    storage_scope   TEXT,
    artifact_store_id TEXT,
    file_size       INTEGER,
    checksum        TEXT,
    row_count       INTEGER,
    published_file_path TEXT,
    published_filename TEXT,
    publish_status  TEXT,
    status          TEXT NOT NULL,
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS flow_run_events (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id          INTEGER NOT NULL REFERENCES flow_runs(id),
    status          TEXT NOT NULL,
    stage           TEXT,
    message         TEXT,
    details_json    TEXT NOT NULL DEFAULT '{}',
    error           TEXT,
    traceback       TEXT,
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS flow_operation_timings (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    operation_type  TEXT NOT NULL,
    phase           TEXT NOT NULL,
    run_id          INTEGER REFERENCES flow_runs(id),
    scan_id         INTEGER REFERENCES flow_catalog_scans(id),
    site_id         INTEGER REFERENCES flow_sites(id),
    report_id       INTEGER REFERENCES flow_reports(id),
    duration_ms     INTEGER NOT NULL,
    item_count      INTEGER,
    status          TEXT NOT NULL,
    metadata_json   TEXT NOT NULL DEFAULT '{}',
    recorded_at     DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS flow_workers (
    worker_id       TEXT PRIMARY KEY,
    display_name    TEXT NOT NULL,
    capabilities_json TEXT NOT NULL DEFAULT '{}',
    status          TEXT NOT NULL DEFAULT 'offline',
    current_run_id  INTEGER REFERENCES flow_runs(id),
    current_scan_id INTEGER REFERENCES flow_catalog_scans(id),
    last_error      TEXT,
    last_seen_at    DATETIME,
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS flow_catalog_scans (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    site_id         INTEGER NOT NULL REFERENCES flow_sites(id),
    trigger_type    TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'queued',
    requested_by    TEXT,
    worker_id       TEXT,
    job_json        TEXT NOT NULL,
    progress_json   TEXT,
    result_json     TEXT,
    error           TEXT,
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
    claimed_at      DATETIME,
    started_at      DATETIME,
    finished_at     DATETIME,
    heartbeat_at    DATETIME
);

CREATE TABLE IF NOT EXISTS flow_run_fanout (
    run_id INTEGER PRIMARY KEY REFERENCES flow_runs(id),
    coordinator_id TEXT NOT NULL,
    coordinator_stopped INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT 'downloading',
    run_folder TEXT NOT NULL,
    matrix_json TEXT NOT NULL,
    run_date TEXT NOT NULL,
    finalizer_token TEXT,
    sql_started INTEGER NOT NULL DEFAULT 0,
    terminal_status TEXT,
    abort_deadline TEXT,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS flow_download_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id INTEGER NOT NULL REFERENCES flow_runs(id),
    task_key TEXT NOT NULL,
    ordinal INTEGER NOT NULL,
    state TEXT NOT NULL DEFAULT 'queued',
    attempt INTEGER NOT NULL DEFAULT 0,
    lease_token TEXT,
    worker_id TEXT,
    lease_expires_at TEXT,
    output_folder TEXT,
    progress_json TEXT NOT NULL DEFAULT '{}',
    artifact_json TEXT NOT NULL DEFAULT '[]',
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(run_id, task_key),
    UNIQUE(run_id, ordinal)
);
CREATE INDEX IF NOT EXISTS idx_flow_download_tasks_claim ON flow_download_tasks(state, run_id, ordinal);

CREATE TABLE IF NOT EXISTS flow_scan_events (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    scan_id         INTEGER NOT NULL REFERENCES flow_catalog_scans(id),
    status          TEXT NOT NULL,
    stage           TEXT,
    message         TEXT,
    details_json    TEXT NOT NULL DEFAULT '{}',
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS flow_sql_catalog (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    database_name   TEXT NOT NULL,
    schema_name     TEXT NOT NULL,
    table_name      TEXT NOT NULL,
    last_seen_at    DATETIME NOT NULL,
    stale           INTEGER NOT NULL DEFAULT 0,
    UNIQUE(database_name, schema_name, table_name)
);

CREATE TABLE IF NOT EXISTS flow_sql_catalog_state (
    id              INTEGER PRIMARY KEY CHECK (id = 1),
    status          TEXT NOT NULL DEFAULT 'never_scanned',
    last_scan_at    DATETIME,
    duration_ms     INTEGER,
    target_count    INTEGER NOT NULL DEFAULT 0,
    error           TEXT
);

CREATE INDEX IF NOT EXISTS idx_flow_reports_site ON flow_reports(site_id, enabled);
CREATE INDEX IF NOT EXISTS idx_flow_filters_report ON flow_report_filters(report_id, position);
CREATE INDEX IF NOT EXISTS idx_flows_schedule ON flows(enabled, next_run_at);
CREATE INDEX IF NOT EXISTS idx_flow_runs_queue ON flow_runs(status, created_at);
CREATE INDEX IF NOT EXISTS idx_flow_runs_flow ON flow_runs(flow_id, created_at);
CREATE INDEX IF NOT EXISTS idx_flow_run_files_run ON flow_run_files(run_id);
CREATE INDEX IF NOT EXISTS idx_flow_run_events_run ON flow_run_events(run_id, id);
CREATE INDEX IF NOT EXISTS idx_flow_scan_events_scan ON flow_scan_events(scan_id, id);
CREATE INDEX IF NOT EXISTS idx_flow_catalog_scans_queue ON flow_catalog_scans(status, created_at);
CREATE INDEX IF NOT EXISTS idx_flow_catalog_scans_site ON flow_catalog_scans(site_id, created_at);
CREATE INDEX IF NOT EXISTS idx_flow_sql_catalog_names ON flow_sql_catalog(database_name, schema_name, table_name, stale);
CREATE INDEX IF NOT EXISTS idx_flow_timings_operation ON flow_operation_timings(operation_type, phase, recorded_at);
CREATE INDEX IF NOT EXISTS idx_flow_timings_run ON flow_operation_timings(run_id);
CREATE INDEX IF NOT EXISTS idx_flow_timings_scan ON flow_operation_timings(scan_id);

CREATE INDEX IF NOT EXISTS idx_pbi_report_views_report_id ON pbi_report_views(report_id);
CREATE INDEX IF NOT EXISTS idx_pbi_report_views_date ON pbi_report_views(view_date);
CREATE INDEX IF NOT EXISTS idx_pbi_report_user_views_report_id ON pbi_report_user_views(report_id);
CREATE INDEX IF NOT EXISTS idx_pbi_report_user_views_date ON pbi_report_user_views(view_date);
CREATE INDEX IF NOT EXISTS idx_pbi_report_user_views_user ON pbi_report_user_views(user_id);
CREATE INDEX IF NOT EXISTS idx_pbi_sync_runs_type_status ON pbi_sync_runs(sync_type, status, finished_at);
"""


SCHEDULED_TASK_REBUILD_MIGRATIONS = [
    """CREATE TABLE IF NOT EXISTS scheduled_tasks_new (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        task_name       TEXT NOT NULL,
        task_path       TEXT NOT NULL,
        status          TEXT,
        last_run_time   DATETIME,
        last_result     TEXT,
        next_run_time   DATETIME,
        author          TEXT,
        run_as_user     TEXT,
        action_command  TEXT,
        action_args     TEXT,
        schedule_type   TEXT,
        enabled         INTEGER DEFAULT 1,
        script_id       INTEGER REFERENCES scripts(id),
        hostname        TEXT,
        machine_alias   TEXT,
        archived        INTEGER DEFAULT 0,
        last_scanned    DATETIME,
        created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(task_name, hostname)
    )""",
    """INSERT OR IGNORE INTO scheduled_tasks_new
        (id, task_name, task_path, status, last_run_time, last_result, next_run_time,
         author, run_as_user, action_command, action_args, schedule_type, enabled,
         script_id, hostname, machine_alias, archived, last_scanned, created_at, updated_at)
        SELECT id, task_name, task_path, status, last_run_time, last_result, next_run_time,
               author, run_as_user, action_command, action_args, schedule_type, enabled,
               script_id, hostname, machine_alias, archived, last_scanned, created_at, updated_at
        FROM scheduled_tasks""",
    "DROP TABLE scheduled_tasks",
    "ALTER TABLE scheduled_tasks_new RENAME TO scheduled_tasks",
    "CREATE INDEX IF NOT EXISTS idx_scheduled_tasks_script_id ON scheduled_tasks(script_id)",
]


MIGRATIONS = [
    "ALTER TABLE flows ADD COLUMN flow_folder TEXT",
    "ALTER TABLE flows ADD COLUMN execution_method TEXT NOT NULL DEFAULT 'catalog'",
    "ALTER TABLE flows ADD COLUMN recording_revision_id INTEGER",
    "ALTER TABLE flows ADD COLUMN recording_review_reason TEXT",
    """CREATE TABLE IF NOT EXISTS flow_recording_revisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        flow_id INTEGER NOT NULL REFERENCES flows(id),
        definition_json TEXT NOT NULL,
        config_hash TEXT,
        transformation_source TEXT,
        status TEXT NOT NULL DEFAULT 'draft',
        evidence_json TEXT,
        created_at TEXT NOT NULL,
        validated_at TEXT
    )""",
    """CREATE TABLE IF NOT EXISTS flow_recording_sessions (
        scan_id INTEGER PRIMARY KEY REFERENCES flow_catalog_scans(id),
        flow_id INTEGER NOT NULL REFERENCES flows(id),
        operation TEXT NOT NULL,
        revision_id INTEGER REFERENCES flow_recording_revisions(id)
    )""",
    "ALTER TABLE flows ADD COLUMN folder_slug TEXT",
    "ALTER TABLE flows ADD COLUMN download_parallelism INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE flows ADD COLUMN sql_reconciliation_required INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE flows ADD COLUMN classification TEXT NOT NULL DEFAULT 'production'",
    """CREATE TRIGGER IF NOT EXISTS recorded_flow_unknown_sql_commit
        AFTER UPDATE OF status ON flow_runs
        WHEN NEW.status IN ('failed','cancelled')
          AND json_extract(NEW.job_json, '$.flow.execution_method') = 'recorded'
          AND json_extract(NEW.job_json, '$.sql_handoff.enabled') = 1
          AND EXISTS (SELECT 1 FROM flow_run_events WHERE run_id=NEW.id AND stage='sql_insertion')
        BEGIN UPDATE flows SET sql_reconciliation_required=1 WHERE id=NEW.flow_id; END""",
    "ALTER TABLE flow_workers ADD COLUMN current_task_id INTEGER REFERENCES flow_download_tasks(id)",
    "ALTER TABLE flow_workers ADD COLUMN stop_requested_pid INTEGER",
    "ALTER TABLE flows ADD COLUMN folder_state TEXT NOT NULL DEFAULT 'unmanaged'",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_flows_folder ON flows(flow_folder)",
    """CREATE TABLE IF NOT EXISTS source_activity_history (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
           observed_at DATETIME NOT NULL,
           last_data_at DATETIME,
           row_count INTEGER,
           status TEXT,
           UNIQUE(source_id, last_data_at, row_count)
       )""",
    "CREATE INDEX IF NOT EXISTS idx_source_activity_history_source ON source_activity_history(source_id, observed_at DESC)",
    "ALTER TABLE reports ADD COLUMN business_owner TEXT",
    "ALTER TABLE reports ADD COLUMN powerbi_url TEXT",
    # Alert resolution workflow
    "ALTER TABLE alerts ADD COLUMN resolution_status TEXT",
    "ALTER TABLE alerts ADD COLUMN resolution_reason TEXT",
    "ALTER TABLE alerts ADD COLUMN resolved_at DATETIME",
    # Per-source custom freshness thresholds
    "ALTER TABLE sources ADD COLUMN custom_fresh_days INTEGER",
    "ALTER TABLE sources ADD COLUMN custom_stale_days INTEGER",
    "ALTER TABLE sources ADD COLUMN freshness_rule_type TEXT",
    "ALTER TABLE sources ADD COLUMN freshness_schedule_days TEXT",
    # Upstream system linkage
    "ALTER TABLE sources ADD COLUMN upstream_id INTEGER REFERENCES upstream_systems(id)",
    # Alert owner assignment
    "ALTER TABLE alerts ADD COLUMN assigned_to TEXT",
    # Manual entry tracking
    "ALTER TABLE reports ADD COLUMN discovered_by TEXT DEFAULT 'scanned'",
    "ALTER TABLE upstream_systems ADD COLUMN discovered_by TEXT DEFAULT 'scanned'",
    # Task email-owner flag
    "ALTER TABLE tasks ADD COLUMN email_owner INTEGER DEFAULT 0",
    # People table
    "CREATE TABLE IF NOT EXISTS people (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, role TEXT NOT NULL, email TEXT, include_all_alerts INTEGER DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)",
    "ALTER TABLE people ADD COLUMN email TEXT",
    "ALTER TABLE people ADD COLUMN include_all_alerts INTEGER DEFAULT 0",
    # Optional SQL principal mapping for future Flow-owner permissions. This
    # stores an identity only; profile writes never execute SQL grants.
    "ALTER TABLE people ADD COLUMN sql_username TEXT",
    # Scheduled tasks (Windows Task Scheduler)
    """CREATE TABLE IF NOT EXISTS scheduled_tasks (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        task_name       TEXT UNIQUE NOT NULL,
        task_path       TEXT NOT NULL,
        status          TEXT,
        last_run_time   DATETIME,
        last_result     TEXT,
        next_run_time   DATETIME,
        author          TEXT,
        run_as_user     TEXT,
        action_command  TEXT,
        action_args     TEXT,
        schedule_type   TEXT,
        enabled         INTEGER DEFAULT 1,
        script_id       INTEGER REFERENCES scripts(id),
        last_scanned    DATETIME,
        created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP
    )""",
    "CREATE INDEX IF NOT EXISTS idx_scheduled_tasks_script_id ON scheduled_tasks(script_id)",
    # Power BI refresh sync
    "ALTER TABLE reports ADD COLUMN pbi_dataset_id TEXT",
    "ALTER TABLE reports ADD COLUMN pbi_refresh_schedule TEXT",
    "ALTER TABLE reports ADD COLUMN pbi_last_refresh_at TEXT",
    "ALTER TABLE reports ADD COLUMN pbi_refresh_status TEXT",
    "ALTER TABLE reports ADD COLUMN pbi_refresh_error TEXT",
    # Archive support
    "ALTER TABLE sources ADD COLUMN archived INTEGER DEFAULT 0",
    "ALTER TABLE reports ADD COLUMN archived INTEGER DEFAULT 0",
    "ALTER TABLE scripts ADD COLUMN archived INTEGER DEFAULT 0",
    "ALTER TABLE upstream_systems ADD COLUMN archived INTEGER DEFAULT 0",
    "ALTER TABLE scheduled_tasks ADD COLUMN archived INTEGER DEFAULT 0",
    # Normalize source types: csv/folder -> excel
    "UPDATE sources SET type = 'excel' WHERE type IN ('csv', 'folder')",
    # Clear upstream_id (reset for manual population)
    "UPDATE sources SET upstream_id = NULL WHERE upstream_id IS NOT NULL",
    # Machine tracking for scheduled tasks - add columns and rebuild table to drop UNIQUE on task_name
    "ALTER TABLE scheduled_tasks ADD COLUMN hostname TEXT",
    "ALTER TABLE scheduled_tasks ADD COLUMN machine_alias TEXT",
    # Rebuild scheduled_tasks to replace UNIQUE(task_name) with UNIQUE(task_name, hostname)
    *SCHEDULED_TASK_REBUILD_MIGRATIONS,
    # Machine tracking for scripts
    "ALTER TABLE scripts ADD COLUMN hostname TEXT",
    "ALTER TABLE scripts ADD COLUMN machine_alias TEXT",
    # Task-entity linking
    """CREATE TABLE IF NOT EXISTS task_links (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id     INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        entity_type TEXT NOT NULL,
        entity_id   INTEGER NOT NULL,
        created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(task_id, entity_type, entity_id)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_task_links_task_id ON task_links(task_id)",
    "CREATE INDEX IF NOT EXISTS idx_task_links_entity ON task_links(entity_type, entity_id)",
    # Email summary schedules
    """CREATE TABLE IF NOT EXISTS email_schedules (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        schedule_key    TEXT UNIQUE NOT NULL,
        person_id       INTEGER,
        content_types   TEXT DEFAULT 'tasks',
        enabled         INTEGER DEFAULT 0,
        recurrence      TEXT DEFAULT 'weekly',
        weekdays        TEXT DEFAULT 'monday',
        month_day       INTEGER,
        send_time       TEXT DEFAULT '09:00',
        recipients      TEXT,
        subject         TEXT,
        last_sent_at    DATETIME,
        next_run_at     DATETIME,
        last_error      TEXT,
        created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP
    )""",
    "ALTER TABLE email_schedules ADD COLUMN person_id INTEGER",
    "ALTER TABLE email_schedules ADD COLUMN content_types TEXT DEFAULT 'tasks'",
    "CREATE INDEX IF NOT EXISTS idx_email_schedules_key ON email_schedules(schedule_key)",
    "CREATE INDEX IF NOT EXISTS idx_email_schedules_next_run ON email_schedules(enabled, next_run_at)",
    "CREATE INDEX IF NOT EXISTS idx_email_schedules_person ON email_schedules(person_id)",
    # Source-to-source dependencies (MV -> upstream tables)
    """CREATE TABLE IF NOT EXISTS source_dependencies (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        source_id       INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
        depends_on_id   INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
        discovered_by   TEXT DEFAULT 'pg_matviews',
        created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(source_id, depends_on_id)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_source_deps_source ON source_dependencies(source_id)",
    "CREATE INDEX IF NOT EXISTS idx_source_deps_depends ON source_dependencies(depends_on_id)",
    # Multi-user: IP-to-user mapping
    """CREATE TABLE IF NOT EXISTS user_ips (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        ip_address  TEXT NOT NULL UNIQUE,
        person_name TEXT NOT NULL,
        created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
    )""",
    "ALTER TABLE user_ips ADD COLUMN hostname TEXT",
    "ALTER TABLE user_ips ADD COLUMN client_key TEXT",
    "ALTER TABLE user_ips ADD COLUMN last_seen_at DATETIME",
    "ALTER TABLE user_ips ADD COLUMN updated_at DATETIME",
    """CREATE TABLE IF NOT EXISTS user_devices (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        client_key      TEXT NOT NULL UNIQUE,
        person_name     TEXT NOT NULL,
        last_ip_address TEXT,
        hostname        TEXT,
        created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
        last_seen_at    DATETIME DEFAULT CURRENT_TIMESTAMP
    )""",
    "CREATE INDEX IF NOT EXISTS idx_user_devices_client_key ON user_devices(client_key)",
    # Sign-ins name a person chosen from Users (see app.user_identity).
    "ALTER TABLE user_ips ADD COLUMN person_id INTEGER",
    "ALTER TABLE user_devices ADD COLUMN person_id INTEGER",
    # Power BI sync run tracking for stale-email safeguards
    """CREATE TABLE IF NOT EXISTS pbi_sync_runs (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        sync_type   TEXT NOT NULL,
        attempt_id  TEXT,
        status      TEXT NOT NULL,
        started_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
        finished_at DATETIME,
        message     TEXT,
        details     TEXT
    )""",
    "ALTER TABLE pbi_sync_runs ADD COLUMN attempt_id TEXT",
    "CREATE INDEX IF NOT EXISTS idx_pbi_sync_runs_type_status ON pbi_sync_runs(sync_type, status, finished_at)",
    """CREATE UNIQUE INDEX IF NOT EXISTS idx_pbi_sync_runs_attempt
       ON pbi_sync_runs(sync_type, attempt_id)
       WHERE attempt_id IS NOT NULL""",
    # App settings used by scheduler controls
    """CREATE TABLE IF NOT EXISTS app_settings (
        key        TEXT PRIMARY KEY,
        value      TEXT NOT NULL,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )""",
    # Multi-user: actor tracking in event log
    "ALTER TABLE event_log ADD COLUMN actor TEXT",
    # Remove non-user diagnostic rows created by a reverted scheduler debug build.
    "DELETE FROM event_log WHERE entity_type = 'scheduler'",
    # Power Automate flows (manual entry)
    """CREATE TABLE IF NOT EXISTS power_automate_flows (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        name                TEXT UNIQUE NOT NULL,
        description         TEXT,
        owner               TEXT,
        schedule            TEXT,
        source_url          TEXT,
        output_source_id    INTEGER REFERENCES sources(id),
        output_description  TEXT,
        status              TEXT DEFAULT 'active',
        account             TEXT,
        last_run_time       DATETIME,
        notes               TEXT,
        archived            INTEGER DEFAULT 0,
        created_at          DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at          DATETIME DEFAULT CURRENT_TIMESTAMP
    )""",
    "CREATE INDEX IF NOT EXISTS idx_pa_flows_status ON power_automate_flows(status)",
    # Custom Reports (recurring tasks with stakeholders/documentation)
    """CREATE TABLE IF NOT EXISTS custom_reports (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        name                TEXT UNIQUE NOT NULL,
        description         TEXT,
        frequency           TEXT,
        owner               TEXT,
        stakeholders        TEXT,
        steps               TEXT,
        data_sources        TEXT,
        output_description  TEXT,
        estimated_hours     REAL,
        status              TEXT DEFAULT 'active',
        last_completed      DATETIME,
        tags                TEXT,
        archived            INTEGER DEFAULT 0,
        created_at          DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at          DATETIME DEFAULT CURRENT_TIMESTAMP
    )""",
    # Documentation pages (pipeline docs with entity linking)
    """CREATE TABLE IF NOT EXISTS documentation (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        report_id       INTEGER REFERENCES reports(id),
        title           TEXT UNIQUE NOT NULL,
        business_purpose TEXT,
        business_audience TEXT,
        business_cadence TEXT,
        technical_lineage_mermaid TEXT,
        technical_sources TEXT,
        technical_transformations TEXT,
        technical_known_issues TEXT,
        information_tab TEXT,
        status          TEXT DEFAULT 'draft',
        created_by      TEXT,
        archived        INTEGER DEFAULT 0,
        created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP
    )""",
    """CREATE TABLE IF NOT EXISTS doc_entity_links (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        doc_id      INTEGER NOT NULL REFERENCES documentation(id) ON DELETE CASCADE,
        entity_type TEXT NOT NULL,
        entity_id   INTEGER NOT NULL,
        created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(doc_id, entity_type, entity_id)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_doc_entity_links_doc_id ON doc_entity_links(doc_id)",
    "CREATE INDEX IF NOT EXISTS idx_doc_entity_links_entity ON doc_entity_links(entity_type, entity_id)",
    # PBI usage / view count tracking
    """CREATE TABLE IF NOT EXISTS pbi_usage_days (
    date TEXT PRIMARY KEY,
    synced_at DATETIME DEFAULT CURRENT_TIMESTAMP
)""",
    """CREATE TABLE IF NOT EXISTS pbi_report_views (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_name TEXT NOT NULL,
    report_id INTEGER REFERENCES reports(id),
    view_date TEXT NOT NULL,
    view_count INTEGER DEFAULT 0,
    unique_users INTEGER DEFAULT 0,
    UNIQUE(report_name, view_date)
)""",
    """CREATE INDEX IF NOT EXISTS idx_pbi_report_views_report_id ON pbi_report_views(report_id)""",
    """CREATE INDEX IF NOT EXISTS idx_pbi_report_views_date ON pbi_report_views(view_date)""",
    """CREATE TABLE IF NOT EXISTS pbi_report_user_views (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_guid TEXT,
    report_name TEXT NOT NULL,
    report_id INTEGER REFERENCES reports(id),
    user_id TEXT NOT NULL,
    view_date TEXT NOT NULL,
    view_count INTEGER DEFAULT 0,
    UNIQUE(report_guid, report_name, user_id, view_date)
)""",
    """CREATE TABLE IF NOT EXISTS premium_viewers (
    email TEXT PRIMARY KEY,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)""",
    "CREATE INDEX IF NOT EXISTS idx_pbi_report_user_views_report_id ON pbi_report_user_views(report_id)",
    "CREATE INDEX IF NOT EXISTS idx_pbi_report_user_views_date ON pbi_report_user_views(view_date)",
    "CREATE INDEX IF NOT EXISTS idx_pbi_report_user_views_user ON pbi_report_user_views(user_id)",
    # Allow actions to be about scripts or scheduled tasks, not just sources/reports
    "ALTER TABLE actions ADD COLUMN scheduled_task_id INTEGER REFERENCES scheduled_tasks(id)",
    "ALTER TABLE actions ADD COLUMN script_id INTEGER REFERENCES scripts(id)",
    "ALTER TABLE actions ADD COLUMN flow_id INTEGER REFERENCES flows(id)",
    "CREATE INDEX IF NOT EXISTS idx_actions_scheduled_task_id ON actions(scheduled_task_id)",
    "CREATE INDEX IF NOT EXISTS idx_actions_script_id ON actions(script_id)",
    "CREATE INDEX IF NOT EXISTS idx_actions_flow_id ON actions(flow_id)",
    "ALTER TABLE flows ADD COLUMN last_success_at DATETIME",
    # Power BI recurrence delivery without subgroup splitting
    "ALTER TABLE pbi_recurrences ADD COLUMN delivery_mode TEXT DEFAULT 'subgroups'",
    "ALTER TABLE pbi_recurrences ADD COLUMN recipients TEXT",
    # Recurrence ownership and failure notification routing
    "ALTER TABLE pbi_recurrences ADD COLUMN owner_name TEXT",
    """UPDATE pbi_recurrences
       SET owner_name = (
           SELECT r.owner
           FROM reports r
           WHERE lower(trim(r.name)) = lower(trim(pbi_recurrences.report_name))
           ORDER BY r.id
           LIMIT 1
       )
       WHERE owner_name IS NULL OR trim(owner_name) = ''""",
    # Recipient-facing context or action displayed above recurrence alert results
    "ALTER TABLE pbi_recurrences ADD COLUMN alert_message TEXT",
    # Persistent scanner findings and data-quality action linkage
    "ALTER TABLE actions ADD COLUMN fingerprint TEXT",
    "ALTER TABLE actions ADD COLUMN check_id INTEGER REFERENCES checks(id)",
    "CREATE INDEX IF NOT EXISTS idx_actions_fingerprint ON actions(fingerprint)",
    "CREATE INDEX IF NOT EXISTS idx_actions_check_id ON actions(check_id)",
    # Durable Power Query / materialized-view definition history.
    """CREATE TABLE IF NOT EXISTS query_versions (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        artifact_kind       TEXT NOT NULL,
        artifact_key        TEXT NOT NULL,
        report_id           INTEGER REFERENCES reports(id),
        source_id           INTEGER REFERENCES sources(id),
        artifact_name       TEXT NOT NULL,
        language            TEXT NOT NULL,
        query_text          TEXT NOT NULL,
        query_hash          TEXT NOT NULL,
        previous_version_id INTEGER REFERENCES query_versions(id),
        scan_run_id         INTEGER REFERENCES scan_runs(id),
        action_id           INTEGER REFERENCES actions(id),
        is_baseline         INTEGER DEFAULT 0,
        detected_at         DATETIME DEFAULT CURRENT_TIMESTAMP
    )""",
    "CREATE INDEX IF NOT EXISTS idx_query_versions_artifact ON query_versions(artifact_key, id DESC)",
    "CREATE INDEX IF NOT EXISTS idx_query_versions_report ON query_versions(report_id, id DESC)",
    "CREATE INDEX IF NOT EXISTS idx_query_versions_source ON query_versions(source_id, id DESC)",
    "CREATE INDEX IF NOT EXISTS idx_query_versions_action ON query_versions(action_id)",
    # Data-quality check metadata. The original tables existed without a
    # usable runner or management surface.
    "ALTER TABLE checks ADD COLUMN name TEXT",
    "ALTER TABLE checks ADD COLUMN created_at DATETIME",
    "ALTER TABLE checks ADD COLUMN updated_at DATETIME",
    "UPDATE checks SET created_at = COALESCE(created_at, CURRENT_TIMESTAMP), updated_at = COALESCE(updated_at, CURRENT_TIMESTAMP)",
    # Complete probe accounting. Older runs remain valid with a zero default.
    "ALTER TABLE probe_runs ADD COLUMN no_rule INTEGER DEFAULT 0",
    # Website-specific report navigation stays local with the report catalog.
    "ALTER TABLE flow_reports ADD COLUMN automation_json TEXT NOT NULL DEFAULT '{}'",
    # Locally persisted ASAP catalog discovery. Scans only mark missing entries
    # stale; they never delete reports, filters, or saved flows.
    "ALTER TABLE flow_sites ADD COLUMN discovery_enabled INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE flow_sites ADD COLUMN discovery_interval_hours INTEGER NOT NULL DEFAULT 168",
    "ALTER TABLE flow_sites ADD COLUMN discovery_scope_json TEXT NOT NULL DEFAULT '[\"Mobile\"]'",
    "ALTER TABLE flow_sites ADD COLUMN discovery_weekday TEXT NOT NULL DEFAULT 'saturday'",
    "ALTER TABLE flow_sites ADD COLUMN discovery_time TEXT NOT NULL DEFAULT '06:00'",
    "ALTER TABLE flow_sites ADD COLUMN next_scan_at DATETIME",
    "ALTER TABLE flow_sites ADD COLUMN last_scan_at DATETIME",
    "ALTER TABLE flow_sites ADD COLUMN last_scan_status TEXT",
    "ALTER TABLE flow_sites ADD COLUMN last_scan_error TEXT",
    # Sites created before ASAP discovery existed used the generic adapter.
    # Upgrade only the canonical ASAP record (or its known portal host) so the
    # discovery endpoint works without asking users to edit an internal field.
    """UPDATE flow_sites SET adapter='asap_portal'
       WHERE adapter='web_export'
         AND (lower(trim(name))='asap'
              OR lower(COALESCE(auth_url, '')) LIKE '%asap.sec.samsung.net%'
              OR lower(COALESCE(base_url, '')) LIKE '%asap.sec.samsung.net%')""",
    "ALTER TABLE flow_reports ADD COLUMN discovery_key TEXT",
    "ALTER TABLE flow_reports ADD COLUMN source_kind TEXT NOT NULL DEFAULT 'manual'",
    "ALTER TABLE flow_reports ADD COLUMN last_seen_at DATETIME",
    "ALTER TABLE flow_reports ADD COLUMN stale INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE flow_report_filters ADD COLUMN source_kind TEXT NOT NULL DEFAULT 'manual'",
    "ALTER TABLE flow_report_filters ADD COLUMN last_seen_at DATETIME",
    "ALTER TABLE flow_report_filters ADD COLUMN stale INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE flow_workers ADD COLUMN current_scan_id INTEGER REFERENCES flow_catalog_scans(id)",
    """CREATE TABLE IF NOT EXISTS flow_catalog_scans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        site_id INTEGER NOT NULL REFERENCES flow_sites(id),
        trigger_type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        requested_by TEXT,
        worker_id TEXT,
        job_json TEXT NOT NULL,
        progress_json TEXT,
        result_json TEXT,
        error TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        claimed_at DATETIME,
        started_at DATETIME,
        finished_at DATETIME,
        heartbeat_at DATETIME
    )""",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_flow_reports_discovery_key ON flow_reports(site_id, discovery_key) WHERE discovery_key IS NOT NULL",
    "CREATE INDEX IF NOT EXISTS idx_flow_catalog_scans_queue ON flow_catalog_scans(status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_flow_catalog_scans_site ON flow_catalog_scans(site_id, created_at)",
    """CREATE TABLE IF NOT EXISTS flow_operation_timings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        operation_type TEXT NOT NULL,
        phase TEXT NOT NULL,
        run_id INTEGER REFERENCES flow_runs(id),
        scan_id INTEGER REFERENCES flow_catalog_scans(id),
        site_id INTEGER REFERENCES flow_sites(id),
        report_id INTEGER REFERENCES flow_reports(id),
        duration_ms INTEGER NOT NULL,
        item_count INTEGER,
        status TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        recorded_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )""",
    "CREATE INDEX IF NOT EXISTS idx_flow_timings_operation ON flow_operation_timings(operation_type, phase, recorded_at)",
    "CREATE INDEX IF NOT EXISTS idx_flow_timings_run ON flow_operation_timings(run_id)",
    "CREATE INDEX IF NOT EXISTS idx_flow_timings_scan ON flow_operation_timings(scan_id)",
    "ALTER TABLE flows ADD COLUMN browser_mode TEXT NOT NULL DEFAULT 'headless'",
    "ALTER TABLE flows ADD COLUMN period_strategy TEXT NOT NULL DEFAULT 'fixed'",
    "ALTER TABLE flows ADD COLUMN window_weeks INTEGER",
    "ALTER TABLE flows ADD COLUMN file_format TEXT NOT NULL DEFAULT 'csv'",
    "ALTER TABLE flows ADD COLUMN asap_download_type TEXT",
    "ALTER TABLE flows ADD COLUMN export_report_title INTEGER",
    "ALTER TABLE flows ADD COLUMN export_filter_details INTEGER",
    """UPDATE flows
          SET asap_download_type = CASE file_format
              WHEN 'xlsx' THEN 'excel_plain_text'
              WHEN 'xls' THEN 'excel_plain_text'
              WHEN 'csv' THEN 'csv_file_format'
              ELSE asap_download_type END
        WHERE asap_download_type IS NULL
          AND site_id IN (SELECT id FROM flow_sites WHERE adapter='asap_portal')""",
    "ALTER TABLE flows ADD COLUMN excel_trim TEXT NOT NULL DEFAULT 'none'",
    "ALTER TABLE flows ADD COLUMN excel_worksheets_json TEXT",
    "ALTER TABLE flows ADD COLUMN sql_mode TEXT",
    "ALTER TABLE flows ADD COLUMN sql_database TEXT",
    "ALTER TABLE flows ADD COLUMN sql_schema TEXT",
    "ALTER TABLE flows ADD COLUMN sql_table TEXT",
    "ALTER TABLE flows ADD COLUMN transform_enabled INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE flows ADD COLUMN transform_script_path TEXT",
    "ALTER TABLE flows ADD COLUMN export_views_json TEXT NOT NULL DEFAULT '[]'",
    "ALTER TABLE flows ADD COLUMN schedule_day INTEGER",
    """CREATE TABLE IF NOT EXISTS flow_run_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id INTEGER NOT NULL REFERENCES flow_runs(id),
        status TEXT NOT NULL,
        stage TEXT,
        message TEXT,
        details_json TEXT NOT NULL DEFAULT '{}',
        error TEXT,
        traceback TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )""",
    "CREATE INDEX IF NOT EXISTS idx_flow_run_events_run ON flow_run_events(run_id, id)",
    """CREATE TABLE IF NOT EXISTS flow_sql_catalog (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        database_name TEXT NOT NULL,
        schema_name TEXT NOT NULL,
        table_name TEXT NOT NULL,
        last_seen_at DATETIME NOT NULL,
        stale INTEGER NOT NULL DEFAULT 0,
        UNIQUE(database_name, schema_name, table_name)
    )""",
    """CREATE TABLE IF NOT EXISTS flow_sql_catalog_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        status TEXT NOT NULL DEFAULT 'never_scanned',
        last_scan_at DATETIME,
        duration_ms INTEGER,
        target_count INTEGER NOT NULL DEFAULT 0,
        error TEXT
    )""",
    "CREATE INDEX IF NOT EXISTS idx_flow_sql_catalog_names ON flow_sql_catalog(database_name, schema_name, table_name, stale)",
    # Best-practice findings remain available in their dedicated checker, but
    # they are not operational alerts. Retire any legacy action rows.
    """UPDATE actions
       SET status='resolved', resolved_at=COALESCE(resolved_at, CURRENT_TIMESTAMP),
           updated_at=CURRENT_TIMESTAMP,
           notes=COALESCE(notes, '') || ' [auto-resolved: best-practice alerts removed]'
       WHERE type='best_practice' AND status!='resolved'""",
    # Freshness went through several historical action names. Keep the oldest
    # active row per source so degradation history is preserved without
    # presenting the same operational issue multiple times.
    """UPDATE actions
       SET status='resolved', resolved_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP,
           notes=COALESCE(notes, '') || ' [auto-resolved: deduplicated freshness alert]'
       WHERE source_id IS NOT NULL
         AND type IN ('stale_source','outdated_source','error_source')
         AND status IN ('open','acknowledged','investigating')
         AND id NOT IN (
             SELECT MIN(id) FROM actions
             WHERE source_id IS NOT NULL
               AND type IN ('stale_source','outdated_source','error_source')
               AND status IN ('open','acknowledged','investigating')
             GROUP BY source_id
         )""",
    # Query-change history belongs in the event trail. Alerts expose only the
    # latest unresolved change for each source.
    """UPDATE actions
       SET status='resolved', resolved_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP,
           notes=COALESCE(notes, '') || ' [auto-resolved: superseded query change]'
       WHERE source_id IS NOT NULL AND type='changed_query'
         AND status IN ('open','acknowledged','investigating')
         AND id NOT IN (
             SELECT MAX(id) FROM actions
             WHERE source_id IS NOT NULL AND type='changed_query'
               AND status IN ('open','acknowledged','investigating')
             GROUP BY source_id
         )""",
    # Flow ownership and failure notification routing
    "ALTER TABLE flows ADD COLUMN owner_person_id INTEGER REFERENCES people(id) ON DELETE SET NULL",
    # Preserve the existing SQL ownership behavior for saved Flows.
    "ALTER TABLE flows ADD COLUMN sql_assign_owner INTEGER NOT NULL DEFAULT 1",
    # Live catalog-scan log: one row per worker progress post
    """CREATE TABLE IF NOT EXISTS flow_scan_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        scan_id INTEGER NOT NULL REFERENCES flow_catalog_scans(id),
        status TEXT NOT NULL,
        stage TEXT,
        message TEXT,
        details_json TEXT NOT NULL DEFAULT '{}',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )""",
    "CREATE INDEX IF NOT EXISTS idx_flow_scan_events_scan ON flow_scan_events(scan_id, id)",
    # HTML-dashboard flows select download links instead of export views
    "ALTER TABLE flows ADD COLUMN download_links_json TEXT NOT NULL DEFAULT '[]'",
    # GSCM is a second, independent portal: its own site, its own data, and a
    # Nexacro client that shares nothing structural with ASAP. Register it so
    # the bookmark scan and GSCM flows work without hand-editing an internal
    # adapter field. Discovery stays off until the automation browser profile
    # has a GSCM session.
    """UPDATE flow_sites SET adapter='gscm_portal'
       WHERE adapter='web_export'
         AND (lower(trim(name))='gscm'
              OR lower(COALESCE(auth_url, '')) LIKE '%mdscm.sec.samsung.net%'
              OR lower(COALESCE(base_url, '')) LIKE '%mdscm.sec.samsung.net%')""",
    """INSERT INTO flow_sites
           (name, adapter, base_url, auth_url, discovery_enabled, discovery_scope_json,
            enabled, created_at, updated_at)
       SELECT 'GSCM', 'gscm_portal', 'https://mdscm.sec.samsung.net/',
              'https://mdscm.sec.samsung.net/nexa/index.html', 0, '["Favorites"]',
              1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
       WHERE NOT EXISTS (
           SELECT 1 FROM flow_sites
           WHERE adapter='gscm_portal'
              OR lower(trim(name))='gscm'
              OR lower(COALESCE(base_url, '')) LIKE '%mdscm.sec.samsung.net%'
       )""",
    # Per-run download folders with keep-last-3 retention. The worker registers
    # the folder it created for a run; the server records it here and assigns
    # retention operations against these recorded paths only.
    "ALTER TABLE flow_runs ADD COLUMN run_folder TEXT",
    "ALTER TABLE flow_runs ADD COLUMN folder_key TEXT",
    "ALTER TABLE flow_runs ADD COLUMN folder_state TEXT",
    "ALTER TABLE flow_runs ADD COLUMN pruned_at DATETIME",
    "CREATE INDEX IF NOT EXISTS idx_flow_runs_folder_key ON flow_runs(folder_key, folder_state)",
    # Idempotent retention operations: the tombstone path is chosen before the
    # deletion is issued, so a worker crash at any point reconciles from here.
    """CREATE TABLE IF NOT EXISTS flow_retention_ops (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        source_run_id   INTEGER NOT NULL REFERENCES flow_runs(id),
        original_path   TEXT NOT NULL,
        tombstone_path  TEXT NOT NULL,
        state           TEXT NOT NULL DEFAULT 'issued',
        assigned_run_id INTEGER REFERENCES flow_runs(id),
        error           TEXT,
        created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP
    )""",
    "CREATE INDEX IF NOT EXISTS idx_flow_retention_ops_state ON flow_retention_ops(state, assigned_run_id)",
    "CREATE INDEX IF NOT EXISTS idx_flow_retention_ops_source ON flow_retention_ops(source_run_id)",
    # Consumer pinning: a queued resume or SQL retry references the run folders
    # its files live in, blocking retention assignment while it is not terminal.
    """CREATE TABLE IF NOT EXISTS flow_run_source_refs (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        consumer_run_id INTEGER NOT NULL REFERENCES flow_runs(id),
        source_run_id   INTEGER NOT NULL REFERENCES flow_runs(id),
        created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(consumer_run_id, source_run_id)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_flow_run_source_refs_source ON flow_run_source_refs(source_run_id)",
    "CREATE INDEX IF NOT EXISTS idx_flow_run_source_refs_consumer ON flow_run_source_refs(consumer_run_id)",
    # Per-flow artifact layout. Existing clients and databases retain the
    # versioned run-folder behavior until a user explicitly opts into stable
    # direct-file publication.
    "ALTER TABLE flows ADD COLUMN output_mode TEXT NOT NULL DEFAULT 'run_folders'",
    "ALTER TABLE flow_run_files ADD COLUMN storage_scope TEXT",
    "ALTER TABLE flow_run_files ADD COLUMN artifact_store_id TEXT",
    "ALTER TABLE flow_run_files ADD COLUMN published_file_path TEXT",
    "ALTER TABLE flow_run_files ADD COLUMN published_filename TEXT",
    "ALTER TABLE flow_run_files ADD COLUMN publish_status TEXT",
    # Explicit PostgreSQL relation identity.  Display names remain presentation
    # only; executable lineage is resolved through these exact coordinates.
    """CREATE TABLE IF NOT EXISTS source_postgres_identities (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        source_id       INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
        server_name     TEXT NOT NULL,
        database_name   TEXT NOT NULL,
        schema_name     TEXT NOT NULL,
        relation_name   TEXT NOT NULL,
        relation_kind   TEXT NOT NULL DEFAULT 'table',
        verified_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(source_id)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_source_pg_identity_exact ON source_postgres_identities(server_name, database_name, schema_name, relation_name)",
    "ALTER TABLE flows ADD COLUMN sql_target_source_id INTEGER REFERENCES sources(id) ON DELETE SET NULL",
    "CREATE INDEX IF NOT EXISTS idx_flows_sql_target_source ON flows(sql_target_source_id)",
    # Five-minute, server-side pipeline previews prevent a stale browser from
    # authorising a plan after lineage, ownership, or Power BI routing changes.
    """CREATE TABLE IF NOT EXISTS pipeline_plan_previews (
        token           TEXT PRIMARY KEY,
        report_id       INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
        requested_by    TEXT,
        plan_hash       TEXT NOT NULL,
        plan_json       TEXT NOT NULL,
        created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        expires_at      DATETIME NOT NULL
    )""",
    "CREATE INDEX IF NOT EXISTS idx_pipeline_previews_expiry ON pipeline_plan_previews(expires_at)",
    """CREATE TABLE IF NOT EXISTS pipeline_runs (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        report_id           INTEGER NOT NULL REFERENCES reports(id),
        status              TEXT NOT NULL DEFAULT 'queued',
        stage               TEXT NOT NULL DEFAULT 'queued',
        trigger_type        TEXT NOT NULL DEFAULT 'manual',
        requested_by        TEXT,
        recipient_name      TEXT,
        recipient_email     TEXT,
        recipient_source    TEXT,
        workspace_id        TEXT,
        dataset_id          TEXT,
        plan_hash           TEXT NOT NULL,
        plan_json           TEXT NOT NULL,
        error               TEXT,
        requires_inspection INTEGER NOT NULL DEFAULT 0,
        notification_status TEXT NOT NULL DEFAULT 'pending',
        notification_error  TEXT,
        lease_token         TEXT,
        lease_expires_at    DATETIME,
        created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        started_at          DATETIME,
        finished_at         DATETIME,
        updated_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )""",
    "CREATE INDEX IF NOT EXISTS idx_pipeline_runs_report ON pipeline_runs(report_id, id DESC)",
    "CREATE INDEX IF NOT EXISTS idx_pipeline_runs_status ON pipeline_runs(status, updated_at)",
    """CREATE TABLE IF NOT EXISTS pipeline_run_steps (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id              INTEGER NOT NULL REFERENCES pipeline_runs(id) ON DELETE CASCADE,
        step_type           TEXT NOT NULL,
        sequence_no         INTEGER NOT NULL,
        entity_type         TEXT,
        entity_id           TEXT,
        entity_name         TEXT,
        status              TEXT NOT NULL DEFAULT 'pending',
        flow_run_id         INTEGER REFERENCES flow_runs(id),
        external_request_id TEXT,
        operation_token     TEXT,
        started_at          DATETIME,
        finished_at         DATETIME,
        duration_ms         INTEGER,
        row_count           INTEGER,
        row_count_status    TEXT,
        details_json        TEXT NOT NULL DEFAULT '{}',
        error               TEXT,
        UNIQUE(run_id, step_type, sequence_no)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_pipeline_steps_run ON pipeline_run_steps(run_id, sequence_no)",
    "CREATE INDEX IF NOT EXISTS idx_pipeline_steps_flow_run ON pipeline_run_steps(flow_run_id)",
    """CREATE TABLE IF NOT EXISTS pipeline_resource_locks (
        resource_type   TEXT NOT NULL,
        resource_key    TEXT NOT NULL,
        run_id          INTEGER NOT NULL REFERENCES pipeline_runs(id) ON DELETE CASCADE,
        created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(resource_type, resource_key)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_pipeline_resource_locks_run ON pipeline_resource_locks(run_id)",
    # Durable hand-off from the app process to the elevated Windows updater.
    # ``active_slot`` is 1 only while an attempt is non-terminal; UNIQUE makes
    # scheduler/manual races reserve at most one install across all threads.
    """CREATE TABLE IF NOT EXISTS app_update_attempts (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        attempt_id      TEXT NOT NULL UNIQUE,
        from_commit     TEXT,
        target_commit   TEXT NOT NULL,
        trigger_source  TEXT NOT NULL,
        status          TEXT NOT NULL,
        stage           TEXT,
        message         TEXT,
        error           TEXT,
        active_slot     INTEGER UNIQUE,
        created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        launched_at     DATETIME,
        finished_at     DATETIME,
        updated_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )""",
    "CREATE INDEX IF NOT EXISTS idx_app_update_attempts_created ON app_update_attempts(id DESC)",
    "CREATE INDEX IF NOT EXISTS idx_app_update_attempts_status ON app_update_attempts(status, updated_at)",
    # Outlook reports submission to the local client, not SMTP delivery.
    """CREATE TABLE IF NOT EXISTS outlook_dispatches (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        pipeline_run_id INTEGER REFERENCES pipeline_runs(id) ON DELETE SET NULL,
        purpose         TEXT NOT NULL DEFAULT 'email',
        task_name       TEXT NOT NULL UNIQUE,
        payload_path    TEXT NOT NULL,
        receipt_path    TEXT NOT NULL,
        status          TEXT NOT NULL DEFAULT 'pending',
        message_count   INTEGER NOT NULL DEFAULT 0,
        error           TEXT,
        created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        submitted_at    DATETIME,
        processed_at    DATETIME,
        cleanup_at      DATETIME
    )""",
    "ALTER TABLE outlook_dispatches ADD COLUMN cleanup_at DATETIME",
    "CREATE INDEX IF NOT EXISTS idx_outlook_dispatches_status ON outlook_dispatches(status, created_at)",
    "INSERT OR IGNORE INTO app_settings(key, value) VALUES ('pipeline_full_refresh_enabled', '0')",
    "INSERT OR IGNORE INTO app_settings(key, value) VALUES ('pipeline_full_refresh_report_allowlist', '[]')",
    "INSERT OR IGNORE INTO app_settings(key, value) VALUES ('automatic_main_updates_enabled', '1')",
    # Outlook attachment flows use an internal site/report pair so all existing
    # flow history and lineage relationships stay non-null. The site is seeded;
    # the report anchor is created with the first Outlook flow. Catalog
    # responses hide the adapter from website administration and portal builders.
    "ALTER TABLE flows ADD COLUMN source_type TEXT NOT NULL DEFAULT 'portal'",
    "ALTER TABLE flows ADD COLUMN outlook_subject_contains TEXT",
    "ALTER TABLE flows ADD COLUMN outlook_last_identity TEXT",
    "ALTER TABLE flows ADD COLUMN outlook_last_received_at DATETIME",
    "ALTER TABLE flows ADD COLUMN outlook_last_attachment_name TEXT",
    "ALTER TABLE flows ADD COLUMN outlook_last_subject TEXT",
    """INSERT INTO flow_sites
           (name, adapter, base_url, auth_url, discovery_enabled, discovery_scope_json,
            enabled, created_at, updated_at)
       SELECT 'Outlook', 'outlook_attachment', NULL, NULL, 0, '[\"Inbox\"]',
              1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
       WHERE NOT EXISTS (SELECT 1 FROM flow_sites WHERE adapter='outlook_attachment')""",
    # The non-null report anchor is created lazily with the first Outlook flow.
    # Keeping an unused anchor out of flow_reports preserves the invariant that
    # an empty discovery catalog has no reports. Once referenced, it remains.
    """DELETE FROM flow_reports
       WHERE source_kind='system'
         AND site_id IN (SELECT id FROM flow_sites WHERE adapter='outlook_attachment')
         AND NOT EXISTS (SELECT 1 FROM flows WHERE source_type='outlook')""",
    "ALTER TABLE flows ADD COLUMN sql_uppercase INTEGER NOT NULL DEFAULT 0",
    # Per-component scan lifecycle details (NULL for legacy scan rows).
    "ALTER TABLE scan_runs ADD COLUMN components_json TEXT",
    # The query-change counter came back after the short-lived query-history
    # removal had dropped it from existing databases.
    "ALTER TABLE scan_runs ADD COLUMN changed_queries INTEGER",
    """CREATE TABLE IF NOT EXISTS scanner_module_runs (
        id                       INTEGER PRIMARY KEY AUTOINCREMENT,
        scanner_job_id           INTEGER REFERENCES scanner_jobs(id) ON DELETE SET NULL,
        scan_run_id              INTEGER REFERENCES scan_runs(id) ON DELETE SET NULL,
        module_key               TEXT NOT NULL,
        trigger_source           TEXT NOT NULL DEFAULT 'manual',
        status                   TEXT NOT NULL DEFAULT 'queued',
        summary                  TEXT,
        details_json             TEXT NOT NULL DEFAULT '{}',
        log                      TEXT,
        started_at               DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        heartbeat_at             DATETIME,
        finished_at              DATETIME,
        stalled_notified_at      DATETIME,
        notification_dispatch_id INTEGER REFERENCES outlook_dispatches(id) ON DELETE SET NULL,
        notification_status      TEXT,
        notification_error       TEXT
    )""",
    "CREATE INDEX IF NOT EXISTS idx_scanner_module_runs_module ON scanner_module_runs(module_key, started_at DESC)",
    "CREATE INDEX IF NOT EXISTS idx_scanner_module_runs_job ON scanner_module_runs(scanner_job_id, id)",
    # Canonical alert evidence. ``actions`` remains the user-facing incident
    # lifecycle while immutable occurrences retain the exact run that caused a
    # Flow/Pipeline failure. Legacy ``alerts`` rows stay readable.
    "ALTER TABLE actions ADD COLUMN evidence_revision INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE actions ADD COLUMN evidence_hash TEXT",
    # Repair any historical race duplicates before enforcing one active
    # occurrence of a managed fingerprint. Keep the oldest row/first-seen age,
    # but merge the strongest explicit lifecycle and ownership state into it so
    # cleanup cannot silently undo a person's expected/investigating decision.
    """WITH ranked AS (
           SELECT id, type, fingerprint, status, assigned_to, notes, resolved_at,
                  ROW_NUMBER() OVER (
                      PARTITION BY type, fingerprint
                      ORDER BY CASE status
                                 WHEN 'expected' THEN 4
                                 WHEN 'investigating' THEN 3
                                 WHEN 'acknowledged' THEN 2
                                 ELSE 1
                               END DESC,
                               CASE WHEN assigned_to IS NOT NULL AND TRIM(assigned_to) != ''
                                    THEN 1 ELSE 0 END DESC,
                               COALESCE(updated_at, created_at) DESC,
                               id DESC
                  ) AS state_rank
             FROM actions
            WHERE fingerprint IS NOT NULL
              AND status IN ('open', 'acknowledged', 'investigating', 'expected')
       ), survivors AS (
           SELECT type, fingerprint, MIN(id) AS survivor_id, MIN(created_at) AS first_created_at
             FROM actions
            WHERE fingerprint IS NOT NULL
              AND status IN ('open', 'acknowledged', 'investigating', 'expected')
            GROUP BY type, fingerprint
           HAVING COUNT(*) > 1
       ), merged AS (
           SELECT s.survivor_id, s.type, s.fingerprint, s.first_created_at,
                  winner.status AS winner_status,
                  winner.resolved_at AS winner_resolved_at,
                  COALESCE(
                      NULLIF(TRIM(winner.assigned_to), ''),
                      (SELECT NULLIF(TRIM(owner.assigned_to), '')
                         FROM ranked owner
                        WHERE owner.type=s.type AND owner.fingerprint=s.fingerprint
                          AND owner.assigned_to IS NOT NULL
                          AND TRIM(owner.assigned_to) != ''
                        ORDER BY owner.state_rank LIMIT 1)
                  ) AS merged_assigned_to,
                  COALESCE(
                      NULLIF(TRIM(winner.notes), ''),
                      (SELECT NULLIF(TRIM(noted.notes), '')
                         FROM ranked noted
                        WHERE noted.type=s.type AND noted.fingerprint=s.fingerprint
                          AND noted.notes IS NOT NULL AND TRIM(noted.notes) != ''
                        ORDER BY noted.state_rank LIMIT 1)
                  ) AS merged_notes
             FROM survivors s
             JOIN ranked winner
               ON winner.type=s.type AND winner.fingerprint=s.fingerprint
              AND winner.state_rank=1
       )
       UPDATE actions
          SET status=(SELECT winner_status FROM merged WHERE survivor_id=actions.id),
              assigned_to=COALESCE(
                  (SELECT merged_assigned_to FROM merged WHERE survivor_id=actions.id),
                  assigned_to
              ),
              notes=COALESCE(
                  (SELECT merged_notes FROM merged WHERE survivor_id=actions.id),
                  notes
              ),
              resolved_at=CASE
                  WHEN (SELECT winner_status FROM merged WHERE survivor_id=actions.id)='expected'
                  THEN COALESCE(
                      (SELECT winner_resolved_at FROM merged WHERE survivor_id=actions.id),
                      resolved_at,
                      CURRENT_TIMESTAMP
                  )
                  ELSE NULL
              END,
              created_at=COALESCE(
                  (SELECT first_created_at FROM merged WHERE survivor_id=actions.id),
                  created_at
              ),
              updated_at=CURRENT_TIMESTAMP
        WHERE id IN (SELECT survivor_id FROM merged)""",
    """UPDATE actions
       SET status='resolved', resolved_at=COALESCE(resolved_at, CURRENT_TIMESTAMP),
           updated_at=CURRENT_TIMESTAMP,
           notes=COALESCE(notes, '') || ' [auto-resolved: duplicate active alert]'
       WHERE fingerprint IS NOT NULL
         AND status IN ('open', 'acknowledged', 'investigating', 'expected')
         AND id NOT IN (
             SELECT MIN(id) FROM actions
              WHERE fingerprint IS NOT NULL
                AND status IN ('open', 'acknowledged', 'investigating', 'expected')
              GROUP BY type, fingerprint
         )""",
    """CREATE UNIQUE INDEX IF NOT EXISTS idx_actions_active_fingerprint
       ON actions(type, fingerprint)
       WHERE fingerprint IS NOT NULL
         AND status IN ('open', 'acknowledged', 'investigating', 'expected')""",
    """CREATE TABLE IF NOT EXISTS action_occurrences (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        action_id           INTEGER NOT NULL REFERENCES actions(id) ON DELETE CASCADE,
        evidence_revision   INTEGER NOT NULL,
        focus_type          TEXT NOT NULL,
        focus_id            TEXT NOT NULL,
        evidence_hash       TEXT NOT NULL,
        summary             TEXT NOT NULL,
        evidence_json       TEXT NOT NULL DEFAULT '{}',
        observed_at         DATETIME NOT NULL,
        created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(action_id, evidence_revision),
        UNIQUE(action_id, focus_type, focus_id)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_action_occurrences_action ON action_occurrences(action_id, evidence_revision DESC)",
    "CREATE INDEX IF NOT EXISTS idx_action_occurrences_focus ON action_occurrences(focus_type, focus_id)",
    # Read-only AI Operations Investigator. These append-oriented records keep
    # evidence and progress durable without giving the model any write tool.
    """CREATE TABLE IF NOT EXISTS agent_runs (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        mode                TEXT NOT NULL DEFAULT 'incident',
        question            TEXT NOT NULL,
        focus_type          TEXT NOT NULL,
        focus_id            TEXT NOT NULL,
        status              TEXT NOT NULL DEFAULT 'queued',
        actor               TEXT,
        model               TEXT NOT NULL,
        reasoning_effort    TEXT,
        provider_mode       TEXT NOT NULL,
        prompt_version      TEXT NOT NULL,
        cancel_requested    INTEGER NOT NULL DEFAULT 0,
        tool_call_count     INTEGER NOT NULL DEFAULT 0,
        final_json          TEXT,
        error_code          TEXT,
        error               TEXT,
        usage_json          TEXT NOT NULL DEFAULT '{}',
        created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        started_at          DATETIME,
        finished_at         DATETIME,
        updated_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )""",
    "CREATE INDEX IF NOT EXISTS idx_agent_runs_status ON agent_runs(status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_agent_runs_focus ON agent_runs(focus_type, focus_id, id DESC)",
    """CREATE TABLE IF NOT EXISTS agent_steps (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id              INTEGER NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
        sequence_no         INTEGER NOT NULL,
        tool_call_id        TEXT,
        tool_name           TEXT NOT NULL,
        arguments_json      TEXT NOT NULL DEFAULT '{}',
        status              TEXT NOT NULL DEFAULT 'running',
        result_json         TEXT,
        error               TEXT,
        started_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        finished_at         DATETIME,
        duration_ms         INTEGER,
        UNIQUE(run_id, sequence_no)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_agent_steps_run ON agent_steps(run_id, sequence_no)",
    """CREATE TABLE IF NOT EXISTS agent_evidence (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id              INTEGER NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
        step_id             INTEGER REFERENCES agent_steps(id) ON DELETE SET NULL,
        evidence_key        TEXT NOT NULL,
        entity_type         TEXT NOT NULL,
        entity_id           TEXT NOT NULL,
        label               TEXT NOT NULL,
        deep_link           TEXT,
        observed_at         DATETIME NOT NULL,
        UNIQUE(run_id, evidence_key)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_agent_evidence_run ON agent_evidence(run_id, id)",
    # Optional canonical-alert linkage. Null values preserve standalone run
    # investigations and all rows created before alert integration.
    "ALTER TABLE agent_runs ADD COLUMN action_id INTEGER REFERENCES actions(id) ON DELETE SET NULL",
    "ALTER TABLE agent_runs ADD COLUMN action_evidence_revision INTEGER",
    "ALTER TABLE agent_runs ADD COLUMN superseded_at DATETIME",
    "ALTER TABLE agent_runs ADD COLUMN superseded_reason TEXT",
    "ALTER TABLE agent_runs ADD COLUMN alert_context_hash TEXT",
    # Non-secret fingerprint of the effective model/runtime configuration.
    # Automatic Alert reviews use it as part of their freshness identity so a
    # model, endpoint, reasoning, or budget change cannot leave an older
    # assessment looking current.
    "ALTER TABLE agent_runs ADD COLUMN config_fingerprint TEXT",
    "CREATE INDEX IF NOT EXISTS idx_agent_runs_action ON agent_runs(action_id, id DESC)",
    "CREATE INDEX IF NOT EXISTS idx_agent_runs_config ON agent_runs(action_id, config_fingerprint, id DESC)",
    # Superseding is orthogonal to execution status: completed traces remain
    # auditable, but cannot be presented as the current alert recommendation.
    """CREATE TRIGGER IF NOT EXISTS trg_actions_revision_supersedes_agent_runs
       AFTER UPDATE OF evidence_revision ON actions
       WHEN NEW.evidence_revision != OLD.evidence_revision
       BEGIN
         UPDATE agent_runs
            SET superseded_at=COALESCE(superseded_at, CURRENT_TIMESTAMP),
                superseded_reason=COALESCE(superseded_reason, 'alert_evidence_changed')
          WHERE action_id=NEW.id
            AND COALESCE(action_evidence_revision, -1) != NEW.evidence_revision
            AND superseded_at IS NULL;
       END""",
    """CREATE TRIGGER IF NOT EXISTS trg_actions_closed_supersedes_agent_runs
       AFTER UPDATE OF status ON actions
       WHEN NEW.status IN ('resolved', 'expected')
        AND COALESCE(OLD.status, '') NOT IN ('resolved', 'expected')
       BEGIN
         UPDATE agent_runs
            SET superseded_at=COALESCE(superseded_at, CURRENT_TIMESTAMP),
                superseded_reason=COALESCE(
                    superseded_reason,
                    CASE NEW.status
                      WHEN 'resolved' THEN 'alert_resolved'
                      ELSE 'alert_expected'
                    END
                )
          WHERE action_id=NEW.id AND superseded_at IS NULL;
       END""",
    # Flow-schedule freshness. Existing operational timestamps retain their
    # legacy conventions; these monitoring timestamps are RFC 3339 UTC.
    "ALTER TABLE flows ADD COLUMN last_execution_success_at TEXT",
    "ALTER TABLE flows ADD COLUMN freshness_effective_from_at TEXT",
    "ALTER TABLE sources ADD COLUMN freshness_mode TEXT NOT NULL DEFAULT 'inherit'",
    "ALTER TABLE sources ADD COLUMN freshness_schedule_time TEXT",
    "ALTER TABLE sources ADD COLUMN freshness_schedule_day INTEGER",
    "ALTER TABLE sources ADD COLUMN freshness_timezone TEXT",
    "ALTER TABLE sources ADD COLUMN freshness_rule_origin TEXT",
    "ALTER TABLE sources ADD COLUMN freshness_rule_status TEXT",
    "ALTER TABLE sources ADD COLUMN freshness_producer_flow_ids TEXT NOT NULL DEFAULT '[]'",
    "ALTER TABLE sources ADD COLUMN freshness_conflicts_json TEXT NOT NULL DEFAULT '[]'",
    "ALTER TABLE sources ADD COLUMN freshness_warnings_json TEXT NOT NULL DEFAULT '[]'",
    "ALTER TABLE sources ADD COLUMN freshness_effective_from_at TEXT",
    """CREATE TABLE IF NOT EXISTS source_schedule_evidence (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        source_id           INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
        origin              TEXT NOT NULL,
        external_id         TEXT NOT NULL,
        raw_expression      TEXT NOT NULL,
        rule_type           TEXT,
        schedule_time       TEXT,
        schedule_days       TEXT,
        schedule_day        INTEGER,
        timezone            TEXT,
        supported           INTEGER NOT NULL DEFAULT 0,
        authoritative       INTEGER NOT NULL DEFAULT 0,
        active              INTEGER NOT NULL DEFAULT 1,
        scan_generation     TEXT,
        observed_at         TEXT NOT NULL,
        UNIQUE(source_id, origin, external_id)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_source_schedule_evidence_source ON source_schedule_evidence(source_id, active, authoritative)",
    """CREATE TABLE IF NOT EXISTS flow_file_source_bindings (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        flow_id             INTEGER NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
        source_id           INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
        target_path         TEXT NOT NULL,
        normalized_path     TEXT NOT NULL,
        origin              TEXT NOT NULL DEFAULT 'configured',
        active              INTEGER NOT NULL DEFAULT 1,
        confirmed_at        TEXT,
        created_at          TEXT NOT NULL,
        updated_at          TEXT NOT NULL,
        UNIQUE(flow_id, source_id, normalized_path)
    )""",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_flow_file_binding_active ON flow_file_source_bindings(flow_id) WHERE active=1",
    "CREATE INDEX IF NOT EXISTS idx_flow_file_binding_source ON flow_file_source_bindings(source_id, active)",
    # Filesystem-backed Flows use a separate internal adapter and receipt
    # namespace from output-to-catalog ``flow_file_source_bindings``. As with
    # Outlook, a hidden site/report pair preserves the existing non-null Flow
    # lineage shape without exposing a synthetic website in the catalog.
    "ALTER TABLE flows ADD COLUMN local_file_path TEXT",
    "ALTER TABLE flows ADD COLUMN local_file_worksheet TEXT",
    "ALTER TABLE flows ADD COLUMN local_file_last_identity TEXT",
    "ALTER TABLE flows ADD COLUMN local_file_config_revision INTEGER NOT NULL DEFAULT 1",
    """INSERT INTO flow_sites
           (name, adapter, base_url, auth_url, discovery_enabled, discovery_scope_json,
            enabled, created_at, updated_at)
       SELECT 'From file', 'local_file', NULL, NULL, 0, '[]',
              1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
       WHERE NOT EXISTS (SELECT 1 FROM flow_sites WHERE adapter='local_file')""",
    """DELETE FROM flow_reports
       WHERE source_kind='system'
         AND site_id IN (SELECT id FROM flow_sites WHERE adapter='local_file')
         AND NOT EXISTS (SELECT 1 FROM flows WHERE source_type='file')""",
    # Reusable recordings and downstream materialized-view refresh.
    "ALTER TABLE flow_recording_revisions ADD COLUMN template_source_json TEXT",
    "ALTER TABLE flows ADD COLUMN post_sql_refresh_json TEXT",
    "ALTER TABLE flow_runs ADD COLUMN sql_outcome_json TEXT",
    """CREATE TABLE IF NOT EXISTS flow_run_view_refreshes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id INTEGER NOT NULL REFERENCES flow_runs(id) ON DELETE CASCADE,
        sequence_no INTEGER NOT NULL,
        database_name TEXT NOT NULL,
        schema_name TEXT NOT NULL,
        view_name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        duration_ms INTEGER,
        error TEXT,
        started_at TEXT,
        finished_at TEXT,
        updated_at TEXT,
        UNIQUE(run_id, sequence_no)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_flow_run_view_refreshes_run ON flow_run_view_refreshes(run_id, sequence_no)",
    # A view refresh failure after a confirmed commit is not an uncertain
    # commit: the reconciliation flag applies only when the commit outcome is
    # unknown, which the sql_insertion_complete event rules out.
    "DROP TRIGGER IF EXISTS recorded_flow_unknown_sql_commit",
    """CREATE TRIGGER IF NOT EXISTS recorded_flow_unknown_sql_commit_v2
        AFTER UPDATE OF status ON flow_runs
        WHEN NEW.status IN ('failed','cancelled')
          AND json_extract(NEW.job_json, '$.flow.execution_method') = 'recorded'
          AND json_extract(NEW.job_json, '$.sql_handoff.enabled') = 1
          AND json_extract(NEW.job_json, '$.job_type') IS NOT 'view_retry'
          AND EXISTS (SELECT 1 FROM flow_run_events WHERE run_id=NEW.id AND stage='sql_insertion')
          AND NOT EXISTS (SELECT 1 FROM flow_run_events WHERE run_id=NEW.id AND stage='sql_insertion_complete')
        BEGIN UPDATE flows SET sql_reconciliation_required=1 WHERE id=NEW.flow_id; END""",
    # Replace-mode loads truncate and refill the table in one PostgreSQL
    # transaction. Repeating that transaction is the recovery path, so an
    # interrupted result must never permanently block the Flow. Keep the
    # reconciliation fence only for append mode, where a replay could duplicate
    # rows, and clear historical replace-mode flags created by older releases.
    "DROP TRIGGER IF EXISTS recorded_flow_unknown_sql_commit_v2",
    """CREATE TRIGGER IF NOT EXISTS recorded_flow_unknown_sql_commit_v3
        AFTER UPDATE OF status ON flow_runs
        WHEN NEW.status IN ('failed','cancelled')
          AND json_extract(NEW.job_json, '$.flow.execution_method') = 'recorded'
          AND json_extract(NEW.job_json, '$.sql_handoff.enabled') = 1
          AND json_extract(NEW.job_json, '$.sql_handoff.mode') = 'append'
          AND json_extract(NEW.job_json, '$.job_type') IS NOT 'view_retry'
          AND EXISTS (SELECT 1 FROM flow_run_events WHERE run_id=NEW.id AND stage='sql_insertion')
          AND NOT EXISTS (SELECT 1 FROM flow_run_events WHERE run_id=NEW.id AND stage='sql_insertion_complete')
        BEGIN UPDATE flows SET sql_reconciliation_required=1 WHERE id=NEW.flow_id; END""",
    "UPDATE flows SET sql_reconciliation_required=0 WHERE sql_reconciliation_required=1 AND LOWER(COALESCE(sql_mode,''))='replace'",
    # Optional final Email step: the Flow's saved recipients/subject and, per
    # run, the Outlook hand-off whose receipt is mirrored onto the run.
    "ALTER TABLE flows ADD COLUMN email_delivery_json TEXT",
    "ALTER TABLE flow_runs ADD COLUMN email_dispatch_id INTEGER",
    "ALTER TABLE flow_runs ADD COLUMN email_status TEXT",
    "ALTER TABLE flow_runs ADD COLUMN email_detail TEXT",
    "CREATE INDEX IF NOT EXISTS idx_flow_runs_email_dispatch ON flow_runs(email_dispatch_id)",
    # Python-script Flows run saved scripts in order on the worker. As with
    # Outlook and local files, a hidden site/report pair keeps the non-null
    # Flow lineage shape without exposing a synthetic website in the catalog.
    # flow_sites.name is UNIQUE and a user may already own a portal site called
    # "Python", so the internal name steps aside instead of failing init_db().
    "ALTER TABLE flows ADD COLUMN python_scripts_json TEXT",
    """INSERT INTO flow_sites
           (name, adapter, base_url, auth_url, discovery_enabled, discovery_scope_json,
            enabled, created_at, updated_at)
       SELECT CASE WHEN EXISTS (SELECT 1 FROM flow_sites WHERE name='Python')
                   THEN 'Python scripts (internal '
                        || (SELECT COALESCE(MAX(id), 0) + 1 FROM flow_sites) || ')'
                   ELSE 'Python' END,
              'python_script', NULL, NULL, 0, '[]',
              1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
       WHERE NOT EXISTS (SELECT 1 FROM flow_sites WHERE adapter='python_script')""",
    """DELETE FROM flow_reports
       WHERE source_kind='system'
         AND site_id IN (SELECT id FROM flow_sites WHERE adapter='python_script')
         AND NOT EXISTS (SELECT 1 FROM flows WHERE source_type='python')""",
    # Per-script arguments (one line each) and values (one run per value),
    # both JSON lists aligned index-by-index with python_scripts_json.
    "ALTER TABLE flows ADD COLUMN python_script_arguments_json TEXT",
    "ALTER TABLE flows ADD COLUMN python_script_values_json TEXT",
    # Run-only Python Flows keep the old output contract for NULL/outputs rows.
    "ALTER TABLE flows ADD COLUMN python_run_mode TEXT",
    "ALTER TABLE flows ADD COLUMN python_interpreter TEXT",
    "ALTER TABLE flows ADD COLUMN python_timeout_minutes INTEGER",
    # The latest bounded process/marker snapshot; console lines have their own
    # table so frequent live updates do not rewrite the whole run record.
    "ALTER TABLE flow_runs ADD COLUMN live_json TEXT",
    """CREATE TABLE IF NOT EXISTS flow_run_output (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           run_id INTEGER NOT NULL REFERENCES flow_runs(id) ON DELETE CASCADE,
           line_no INTEGER NOT NULL,
           stream TEXT NOT NULL,
           text TEXT NOT NULL,
           pid INTEGER,
           emitted_at TEXT NOT NULL,
           UNIQUE(run_id, line_no))""",
    "CREATE INDEX IF NOT EXISTS idx_flow_run_output_run ON flow_run_output(run_id, line_no)",
    # Triggers after the main schedule: [{type, time, days, day}], each adding
    # run times. The main schedule columns stay trigger 1 for older readers.
    "ALTER TABLE flows ADD COLUMN additional_triggers_json TEXT NOT NULL DEFAULT '[]'",
    # HTML report refresh Flows (app.html_reports): a run-only Python Flow
    # whose command the server builds from Settings and this block. NULL for
    # every other Flow. Each run keeps its parsed METRONOME_STAGE record.
    "ALTER TABLE flows ADD COLUMN html_report_json TEXT",
    "ALTER TABLE flow_runs ADD COLUMN stages_json TEXT",
    # Reports also lists HTML reports: report_kind 'html', refreshed by one
    # Flow, with their repository and published site. Power BI rows keep
    # 'powerbi' and the columns below stay NULL.
    "ALTER TABLE reports ADD COLUMN report_kind TEXT NOT NULL DEFAULT 'powerbi'",
    "ALTER TABLE reports ADD COLUMN refresh_flow_id INTEGER REFERENCES flows(id) ON DELETE SET NULL",
    "ALTER TABLE reports ADD COLUMN repository_url TEXT",
    "ALTER TABLE reports ADD COLUMN site_url TEXT",
    "CREATE INDEX IF NOT EXISTS idx_reports_refresh_flow ON reports(refresh_flow_id)",
    # The list of allowed HTML report IDs was removed: each Flow names its own.
    "DELETE FROM app_settings WHERE key='html_reports.allowed_reports'",
    # The separate refresh controller was removed: Metronome pulls each
    # report's repository and runs the script it carries.
    """DELETE FROM app_settings WHERE key IN (
           'html_reports.controller_repository', 'html_reports.controller_script', 'html_reports.report_root',
           'html_reports.arguments', 'html_reports.dry_run_arguments', 'html_reports.live_arguments')""",
    # What an HTML report reads (app.html_report_sources): relation names its
    # repository or script reported, each checked against PostgreSQL before it
    # is linked in report_tables. ``html_sources_json`` says when and from
    # which run the names were last read.
    """CREATE TABLE IF NOT EXISTS html_report_references (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        report_id       INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
        reference       TEXT NOT NULL,
        found_by        TEXT NOT NULL,
        evidence        TEXT,
        status          TEXT NOT NULL DEFAULT 'unverified',
        source_id       INTEGER REFERENCES sources(id) ON DELETE SET NULL,
        table_name      TEXT,
        run_id          INTEGER,
        first_seen_at   TEXT NOT NULL,
        last_seen_at    TEXT NOT NULL,
        checked_at      TEXT,
        UNIQUE(report_id, reference)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_html_report_references_source ON html_report_references(source_id)",
    "ALTER TABLE reports ADD COLUMN html_sources_json TEXT",
    # Data validation: what the checks on each succeeded Flow run found, for
    # people to accept or mark wrong, and which runs were already checked.
    """CREATE TABLE IF NOT EXISTS flow_validation_issues (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        flow_id         INTEGER NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
        run_id          INTEGER NOT NULL,
        first_run_id    INTEGER NOT NULL,
        check_key       TEXT NOT NULL,
        subject         TEXT NOT NULL DEFAULT '',
        title           TEXT NOT NULL,
        reason          TEXT NOT NULL,
        detail_json     TEXT NOT NULL,
        status          TEXT NOT NULL DEFAULT 'open',
        seen_count      INTEGER NOT NULL DEFAULT 1,
        decided_by      TEXT,
        decided_at      TEXT,
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL
    )""",
    "CREATE INDEX IF NOT EXISTS idx_flow_validation_issues_status ON flow_validation_issues(status)",
    "CREATE INDEX IF NOT EXISTS idx_flow_validation_issues_subject ON flow_validation_issues(flow_id, check_key, subject)",
    """CREATE TABLE IF NOT EXISTS flow_validation_runs (
        run_id          INTEGER PRIMARY KEY,
        flow_id         INTEGER NOT NULL,
        checked_at      TEXT NOT NULL,
        issues          INTEGER NOT NULL DEFAULT 0
    )""",
    # The few words a person gives when closing an issue, and the run that showed it gone.
    "ALTER TABLE flow_validation_issues ADD COLUMN comment TEXT",
    "ALTER TABLE flow_validation_issues ADD COLUMN fixed_run_id INTEGER",
    # Left from the super view script the dashboard read before each relation
    # had its own query. Nothing reads these two tables any more.
    """CREATE TABLE IF NOT EXISTS data_up_to (
        name_key    TEXT PRIMARY KEY,
        name        TEXT NOT NULL,
        up_to       TEXT,
        read_at     TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS data_up_to_state (
        id          INTEGER PRIMARY KEY CHECK (id = 1),
        read_at     TEXT,
        error       TEXT,
        row_count   INTEGER
    )""",
    # One query per table or materialized view that returns how far its data
    # goes, what it last returned, and whether the relation is monitored at all.
    """CREATE TABLE IF NOT EXISTS data_up_to_queries (
        source_id   INTEGER PRIMARY KEY REFERENCES sources(id) ON DELETE CASCADE,
        query       TEXT,
        monitored   INTEGER NOT NULL DEFAULT 1,
        up_to       TEXT,
        read_at     TEXT,
        error       TEXT,
        updated_by  TEXT,
        updated_at  TEXT
    )""",
    # Keep the original next_run_at while another writer holds the output.
    "ALTER TABLE flows ADD COLUMN schedule_wait_reason TEXT",
    # A rerun that verified this specific issue, before the person marks it fixed.
    "ALTER TABLE flow_validation_issues ADD COLUMN verified_run_id INTEGER",
]


def _scheduled_tasks_has_host_unique_key(conn):
    """Return whether the one-time scheduled_tasks rebuild already ran."""
    table = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='scheduled_tasks'"
    ).fetchone()
    if not table:
        return False
    for index in conn.execute("PRAGMA index_list(scheduled_tasks)").fetchall():
        if not index[2]:
            continue
        columns = [
            row[2]
            for row in conn.execute(f"PRAGMA index_info('{index[1]}')").fetchall()
        ]
        if columns == ["task_name", "hostname"]:
            return True
    return False


def init_db():
    """Create all tables if they don't exist, then run migrations."""
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute(f"PRAGMA busy_timeout = {SQLITE_BUSY_TIMEOUT_MS}")
    conn.execute("PRAGMA foreign_keys = ON")
    conn.executescript(SCHEMA)
    scheduled_tasks_rebuild_complete = _scheduled_tasks_has_host_unique_key(conn)
    for migration in MIGRATIONS:
        if scheduled_tasks_rebuild_complete and migration in SCHEDULED_TASK_REBUILD_MIGRATIONS:
            continue
        try:
            conn.execute(migration)
        except sqlite3.OperationalError as e:
            if "duplicate column" in str(e).lower() or "already exists" in str(e).lower():
                pass  # column already exists
            else:
                raise
    # The classification is data-dependent and therefore cannot be expressed
    # safely as a replayed ALTER/UPDATE migration. Its own app_settings marker
    # makes it atomic and idempotent across startup retries.
    from app.freshness_inheritance import initialize_freshness_data
    initialize_freshness_data(conn)
    from app.time_policy_migration import initialize_time_policy
    initialize_time_policy(conn)
    from app.recording_v2_migration import initialize_recording_v2
    initialize_recording_v2(conn)
    # Typed-name sign-ins are cleared once; everyone then picks from Users.
    from app.user_identity import initialize as initialize_user_identity
    initialize_user_identity(conn)
    # Power BI is retired: its stored reports and alerts leave the live pages once.
    from app.power_bi_retirement import initialize as retire_power_bi
    retire_power_bi(conn)
    # Old query-change actions were attached only to a deduplicated source and
    # cannot be mapped reliably to the report table whose M expression changed.
    # Any v2 action has at least one query_versions row, so this cleanup is safe
    # to run on every startup and also repairs partially-created legacy rows.
    conn.execute(
        """UPDATE actions
           SET status = 'resolved', resolved_at = COALESCE(resolved_at, CURRENT_TIMESTAMP),
               updated_at = CURRENT_TIMESTAMP,
               notes = COALESCE(notes, '') || ' [auto-resolved: legacy unattributed query change]'
           WHERE type = 'changed_query'
             AND status IN ('open', 'acknowledged', 'investigating')
             AND NOT EXISTS (
                 SELECT 1 FROM query_versions qv WHERE qv.action_id = actions.id
             )"""
    )
    conn.commit()
    conn.close()


@contextmanager
def get_db():
    """Yield a database connection with row_factory set for dict-like access."""
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute(f"PRAGMA busy_timeout = {SQLITE_BUSY_TIMEOUT_MS}")
    conn.execute("PRAGMA foreign_keys = ON")
    # Observe table and column names only, never SQL text/values. Mirrors run
    # after a successful commit and cannot change the transaction outcome.
    from app.flow_handover import RUN_STATE_COLUMNS, TABLES, after_commit, after_fence_trigger
    changed = set()
    fence_trigger = False
    def observe(action, table, column, database, trigger):
        nonlocal fence_trigger
        if action in (sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE) and table in TABLES:
            if table == 'flows' and column in RUN_STATE_COLUMNS:
                pass  # Run bookkeeping is not part of any Flow's files.
            elif table == 'flows' and column == 'sql_reconciliation_required' and trigger:
                # Compiled into every run status update; it rarely fires.
                fence_trigger = True
            else:
                changed.add(table)
        return sqlite3.SQLITE_OK
    conn.set_authorizer(observe)
    committed = False
    try:
        yield conn
        conn.commit()
        committed = True
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    if committed and changed:
        after_commit(DB_PATH)
    elif committed and fence_trigger:
        after_fence_trigger(DB_PATH)
