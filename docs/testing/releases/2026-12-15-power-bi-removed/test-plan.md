# 2026-12-15: Power BI removed from Metronome: test plan

- Change/PR: link in the PR's testing section. Owner request: "I need powerbi
  itself to be removed from metronome. I don't need to see power bi reports
  anymore. All the powerbi functionalities can be removed"
- Code baseline: `main` at `016ee3a`
- Related report: [test-report.md](test-report.md)
- Intended environments: Linux, Python 3.13 checkout-owned `.venv`, Node 22,
  Chromium; synthetic fixtures only. The browser walk runs against a local
  preview with fictional users, Flows, tables, views and HTML reports, plus one
  stored Power BI report to upgrade. No work PC, no PostgreSQL server, no Power
  BI tenant and no real Flow is used.

## What changes

- **Gone from the app.** The Power BI scan of `.pbix` and TMDL folders, the
  Power BI service sign-in, sync and usage import, Premium Viewers, Recurrences
  (visual export emails), the report best-practices checker, "Refresh report"
  and "Refresh full pipeline" with their run engine, manual Report creation,
  the hold on scheduled emails until a fresh Power BI sync, and every Power BI
  setting. Their addresses under `/api` are no longer served.
- **Dashboard.** Only the part added this month remains: the three numbers and
  the lists of HTML reports, materialized views and tables. The older part
  under it (stat cards, health bar, trend, alerts table, fix-first, user
  activity) is removed.
- **Reports** lists HTML reports only. **Pipelines** traces an HTML report to
  its sources, their PostgreSQL dependencies and the Flows that load them.
  **Scanner** keeps the full scan and its modules for PostgreSQL lineage,
  schedules, samples, explanations, freshness and governance; one button stops
  running work (`POST /api/scanner/stop`). Create, Email, Export, FAQ and the
  Settings rail lose their Power BI parts.
- **Upgrade.** At the first start after the update, once: stored Power BI
  reports are archived, their open alerts are closed, sources that nothing
  reads any more are archived (PostgreSQL tables and views stay), unfinished
  full-pipeline runs are closed, and what was archived is written to the table
  `power_bi_retirement_log`. No report, source, alert or run is deleted. The
  Microsoft sign-in the Power BI connection saved on the PC (`pbi_token.json`)
  is deleted. A new HTML report may take the name of a retired report.
- **Kept and renamed.** The outbound proxy setting is `conn.proxy` in the group
  Network; it still reads `DG_PBI_PROXY`, so an install that set it keeps
  working.
- Unchanged: Flows, HTML reports, data issues, the freshness probe, PostgreSQL
  lineage and schedules, alerts by email, users, updates, the AI assistant.

## Test cases

| ID | Prerequisites and exact actions | Expected result | Evidence |
| --- | --- | --- | --- |
| X-01 | A database as an install with Power BI left it: a Power BI report and an HTML report, a file source only the Power BI report reads, a PostgreSQL table, a source a Flow writes, open alerts of both kinds, an unfinished full-pipeline run and a held resource lock; run the upgrade step, then again | The Power BI report and its file source are archived and logged; its alerts are closed with a note; the HTML report, the table, the Flow's source and their alerts are untouched; the run is closed and the lock released; the second run changes nothing | `tests/test_power_bi_removal.py::test_the_upgrade_takes_power_bi_out_of_the_live_pages_once` |
| X-05 | A saved sign-in file; run the upgrade step; again with no file; again with a path that cannot be deleted | The file is deleted the first time; the other two runs finish and report nothing deleted | `::test_the_upgrade_deletes_the_sign_in_the_power_bi_connection_saved` |
| X-02 | A stored Power BI report next to an HTML report; `GET /api/reports`, with and without archived; open the retired one by id | Only the HTML report is listed either way; the retired report still opens by id | `::test_reports_lists_html_reports_only_and_a_retired_one_still_opens_by_id` |
| X-03 | A retired Power BI report holds a name; save an HTML report Flow with that name | The Flow is saved and its report takes the name; the retired row is renamed and stays archived | `::test_an_html_report_can_take_the_name_of_a_retired_report` |
| X-04 | The served addresses of the app | None under Power BI sync, sign-in, usage, recurrences, full-pipeline refresh, report refresh or visuals; `POST /api/scanner/stop` is served | `::test_no_power_bi_address_is_served_any_more` |
| S-01 | The scan with nothing to discover from report files: lifecycle, components, failure and stop | The scan runs its remaining steps (Flow targets, PostgreSQL dependencies and schedules, probe, governance), reports each component, redacts a failure, and stops when told | `tests/test_scan_lifecycle.py`, `tests/test_scan_status_consumers.py`, `tests/test_scanner_observability.py`, `tests/test_audit_scanner.py`, `tests/test_modular_scanner.py`, `tests/test_tmdl_checker_retired.py` |
| S-02 | Settings: the catalogue, the registry, the connection and scanner groups, the environment names read at start | Exactly the settings that remain, with the proxy under Network; the old proxy environment name still sets it | `tests/test_settings_registry.py`, `tests/test_settings_connections.py`, `tests/test_settings_scanner.py`, `tests/test_settings_scanner_schedules.py`, `tests/test_settings_flows.py`, `tests/test_config_refresh.py`, `tests/test_audit_probes.py` |
| S-03 | Flow output locks, view refresh, updates waiting for running work, Flow diagnostics and lineage without the full-pipeline run engine | A Flow still cannot write a target another run holds; an update still waits for running work; diagnostics and lineage answer for HTML reports | `tests/test_pipelines.py`, `tests/test_view_refresh.py`, `tests/test_auto_update.py`, `tests/test_flow_diagnostics.py`, `tests/test_lineage_depth.py`, `tests/test_tmdl_quoted_sql_lineage.py` |
| S-04 | Alerts and email without Power BI: occurrences, the alert email, the sending switch, scheduled emails, Dubai times, who may change host settings | As before for everything that remains; the alert email has no Views column and no Power BI refresh error | `tests/test_alert_occurrences.py`, `tests/test_email_alert_summary.py`, `tests/test_email_sending_switch.py`, `tests/test_dubai_time_policy.py`, `tests/test_audit_access.py`, `tests/test_audit_replay_recording.py` |
| S-05 | HTML reports and what they read | Unchanged | `tests/test_html_reports.py`, `tests/test_html_report_sources.py`, `tests/test_pg_identity_hardening.py`, `tests/test_query_history.py`, `tests/test_sources.py` |
| P-01 | The page scripts: dashboard, Pipelines columns and graph, Scanner, Settings rail and old addresses, AI operations display | The dashboard is the new part only; Pipelines has four switchable columns and ends in the HTML report; Settings has three moved pages | `node tests/test_data_overview_page.mjs`, `test_lineage_display.mjs`, `test_lineage_html_report.mjs`, `test_scan_status_display.mjs`, `test_settings_sections.mjs`, `test_settings_page_loading.mjs`, `test_ai_operations_display.mjs`, `test_flow_diagnostics_display.mjs` |
| R-01 | Everything else | Unchanged | The whole Python suite and every `tests/*.mjs` file, run once locally as a diagnostic; final-head CI |
| U-01 | Browser walk (steps under Usability evidence in the report) | As described there | Console output of the walk; screenshots outside the repository |

## Automated checks

```bash
python tools/check.py verify --test tests/test_power_bi_removal.py \
  --test tests/<each changed Python test file; the report lists them> \
  --syntax app/main.py --syntax app/power_bi_retirement.py --syntax app/outbound_proxy.py \
  --syntax app/settings_catalog.py --syntax app/scanner/runner.py --syntax app/routers/scanner.py \
  --syntax app/routers/reports.py --syntax app/html_reports.py --syntax app/static/app.js
python -m pytest tests/test_managed_flow_editor.py tests/test_flow_excel_ui.py \
  tests/test_auditor_browser.py tests/test_flow_list_browser.py
for f in tests/*.mjs; do node "$f"; done
```

The removal touches most modules, so the whole Python suite is also run once
locally, split in four, to find anything the removal broke outside the changed
test files. Final-head CI is the authoritative full regression.

## Acceptance and cleanup

Accepted when every case passes and final-head CI is green. After updating the
running app, reload the page once so the browser takes the new files
(`app.js?v=100`). The upgrade step runs by itself at the first start; what it
archived is in `power_bi_retirement_log` and in the start-up log. Rollback:
revert the commit. The archived reports and sources stay archived after a
rollback and can be restored one by one with **Show Archived**; the closed
alerts open again at the next scan if their cause is still there.
