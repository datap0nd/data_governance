# 2026-12-15: Power BI removed from Metronome: test report

- Plan: [test-plan.md](test-plan.md)
- Change/PR: link in the PR's testing section
- Evidence cutoff (UTC): 2026-12-15 11:22
- Tested code revision: the branch head that carries this file, on `main` at
  `016ee3a`
- Environment: Linux 6.18 (cloud container), Python 3.13.18 checkout-owned
  `.venv`, Node 22.23, Playwright driving the container's Chromium. No work PC,
  no PostgreSQL server, no Power BI tenant, no real worker
- Overall finding: every planned case passes (automated, synthetic). The
  changed pages were not shown to the owner before the merge, and the upgrade
  step was not observed on the owner's real database; see limitations.

## What was asked

"I still see the old dashboard under power bi reports and sources. is that
normal? In the dashboard section. Also important: I need powerbi itself to be
removed from metronome. I don't need to see power bi reports anymore. All the
powerbi functionalities can be removed", then "build and merge to main".

## Change

- **Removed.** Reading `.pbix` and TMDL report files; the Power BI service
  sign-in, sync and usage import; Premium Viewers; Recurrences; the report
  best-practices checker; **Refresh report** and **Refresh full pipeline**;
  manual Report creation; the hold on scheduled emails until a fresh Power BI
  sync; 22 Power BI settings; the scheduler jobs that ran them. Thirteen
  application modules are deleted and `app/static/app.js` is 3,650 lines
  shorter, `style.css` 1,821.
- **Dashboard.** The page is the three numbers and the lists of HTML reports,
  materialized views and tables. The older part under them is gone, with its
  alerts table.
- **Reports** lists HTML reports only, with their schedule and last refresh.
  When there are none it says a report appears when a Flow that refreshes an
  HTML report is saved, and links to Flows.
- **Pipelines** draws Upstream systems, Flows, Source dependencies, Sources and
  the HTML report. The Tables and Visuals columns and the two refresh buttons
  are gone.
- **Scanner** keeps the full scan, its schedule, the failure emails and six
  modules. **Stop refresh work** is shown while work is running and posts to
  `POST /api/scanner/stop`.
- **Create, Email, Export, FAQ, Settings.** No Report form; no Views column and
  no Power BI refresh error in the alert email; no visuals, measures or columns
  export; FAQ rewritten; the Settings rail has no Premium Viewers.
- **Upgrade step** (`app/power_bi_retirement.py`, called once from the start-up
  database step, recorded under `power_bi_retired_v1`): archives every stored
  report that is not an HTML report, closes their open alerts and the alert
  kinds only Power BI raised, archives sources that nothing reads any more
  unless they are PostgreSQL relations the scans identified, closes unfinished
  full-pipeline runs and releases their locks. Each archived report and source
  is written to `power_bi_retirement_log`. No report, source, alert or run is
  deleted. The step also deletes `pbi_token.json`, the Microsoft sign-in the
  Power BI connection saved in the code folder: nothing reads it any more and
  the Scanner button that removed it is gone.
- **Names.** A stored Power BI report no longer blocks an HTML report Flow of
  the same name: the retired row is renamed "<name> (retired <id>)".
- **Proxy.** `app/outbound_proxy.py` holds the proxy lookup that GitHub and
  update requests use; the setting is `conn.proxy` under Network and still
  reads `DG_PBI_PROXY`.

## Executed checks

| Check/case IDs | Command or procedure | Revision/environment | Result/counts/duration | Evidence |
| --- | --- | --- | --- | --- |
| X-01 to X-05, S-01 to S-05 | `python tools/check.py verify` with `--test` for each of the 32 changed or new Python test files that the verifier can start here (every file named in the plan's S rows, plus `tests/test_power_bi_removal.py`, `tests/test_settings_sections_browser.py`, `tests/test_users_browser.py`), and `--syntax` for `app/main.py`, `app/power_bi_retirement.py`, `app/outbound_proxy.py`, `app/settings_catalog.py`, `app/scanner/runner.py`, `app/routers/scanner.py`, `app/routers/reports.py`, `app/html_reports.py`, `app/static/app.js`; `PLAYWRIGHT_BROWSERS_PATH` pointing at links to the container's Chromium | Branch head, Linux | PASS: 594 passed, 0 failed, 0 skipped, 86.7 s; all nine syntax checks pass | `.test-runs/20261215T111938176Z-14263-46a4f569/result.json` |
| S-01, S-02, S-05, after a whitespace fix | `python tools/check.py verify --test tests/test_alert_occurrences.py --test tests/test_html_reports.py --test tests/test_settings_flows.py`, after removing the blank last line CI's whitespace check (`git diff --check`) rejected in each of the three files | Branch head, Linux | PASS: 74 passed, 0 failed | `.test-runs/20261215T112917770Z-18713-03cd6e1d/result.json` |
| S-03, pages with their own browser fixtures | `python -m pytest tests/test_managed_flow_editor.py tests/test_flow_excel_ui.py tests/test_auditor_browser.py tests/test_flow_list_browser.py` with a short temporary folder | Application files of the branch head | PASS: 15 passed, 2 deprecation warnings. Through the verifier these cannot start the browser in this container (its temporary folder makes a socket path longer than the browser accepts); CI runs them normally | Console output |
| R-01, whole Python suite, diagnostic | Every `tests/test_*.py` file with the checkout's `.venv`, split over four processes with separate temporary folders. Reason for a whole-suite run: the removal touches most modules, so the affected set is close to the whole suite | Commit `458d106`; the changes after it (the sign-in deletion with its test, one help text, one renamed test, documentation) are covered by the first row | 2,879 passed, 96 skipped, 19 failed. The 19 are the BLOCKED rows below: no browser to start. No other failure | Console output |
| R-01, tools and documentation readers | `python -m pytest tests/test_diagnose_run.py tests/test_flow_handover.py tests/test_flow_shared_layout.py tests/test_setup_fast_path.py tests/test_unattended_update_scripts.py tests/test_ci_sharding.py tests/test_ci_merge_gate.py` after the documentation changes | Branch head | PASS: 76 passed, 27 skipped (Windows PowerShell cases) | Console output |
| P-01, R-01 | `for f in tests/*.mjs; do node "$f"; done` | Branch head, Node 22.23 | PASS: 33 of 34 files. `tests/test_gemini_extension.mjs` stops on a missing `pg` package in this container and does the same on unchanged `main` | Console output |
| U-01 | Playwright script (outside the repository) against `uvicorn` on `127.0.0.1` with a scratch database of fictional users, Flows, tables, views and HTML reports, and one stored Power BI report upgraded by the real step | Application files of commit `458d106`, Chromium, 1440 × 1000 | PASS: 29 of 29 checks, no script errors, no refused or missing request | Console output; screenshots outside the repository |

## Unperformed or blocked in-scope checks

| IDs | Status | Reason | Next action |
| --- | --- | --- | --- |
| Full regression | NOT RUN | Final-head CI runs after this file is committed | Record the `Merge ready` run URL and head SHA in the PR before merging |
| R-01, `tests/test_recording_ranges.py` (18 cases) and the Edge case of `tests/test_flow_recordings.py` | BLOCKED | This container has neither the browser build these tests start nor Microsoft Edge. Both files are unchanged by this PR | CI runs them |
| Owner review of the changed pages before merge | NOT RUN | The owner asked for the removal and said to build and merge | Owner looks at it after updating; changes follow as a new PR |

## Usability evidence

Synthetic: fictional users (Ana Costa, Omar Haddad, Sara Nasser), Flows,
tables, views and five HTML reports, plus one stored Power BI report
("Weekly sales (Power BI)") with a file source (`targets.xlsx`) and two open
alerts, upgraded by the real step when the preview starts.

| Step | Result |
| --- | --- |
| 0. Start the preview | The step reports 1 report archived, 1 source archived, 1 alert closed by kind (the other closes with its source); the log table lists the report and the source; no open alert is left on either |
| 1. Menu | Dashboard, Pipelines, Flows, Users, Data (Reports, Sources), Tools (Create Artifacts, Data Quality, Email, Full Export), System (Settings, Changelog, Event Log, FAQ, Scanner, Updates). No Recurrences; no health dot beside Dashboard |
| 2. Dashboard | The three numbers and the three lists. Nothing of the older part, and no text naming Power BI |
| 3. Reports | The five HTML reports; the retired report is not listed. Columns: Report, Data health, Sources, Doc %, Governance, Report owner, Business owner, Schedule, Last refresh, Lineage. No Sync buttons, no Views column |
| 4. Open a report | Its detail opens with no "View in Power BI", refresh error or Optimization part |
| 5. Reports with none stored (the list answered empty) | "No reports yet. A report appears here when a Flow that refreshes an HTML report is saved." with a link to Flows |
| 6. Pipelines, pick Stock cover | The selector offers the five HTML reports. The diagram draws the tables, the materialized view and the HTML report with their links. The Flows column is empty and the page says each Flow's saved target no longer matches, because the preview's made-up tables name a server the made-up Flows do not; unchanged `main` answers the same for this data, and the Flow link is asserted in `tests/test_lineage_depth.py` and `tests/test_html_report_sources.py`. Column switches: Upstream Systems, Flows, Source Dependencies, Sources. No Refresh report or Refresh full pipeline |
| 7. Sources | The PostgreSQL tables and views; `targets.xlsx` is gone from the list; no Views column |
| 8. Scanner | With nothing running there is no Stop button. With a running scan (stand-in answer for the job list) **Stop refresh work** appears; it asks "Stop all running or pending scanner refresh and probe work?"; Cancel sends nothing; OK posts and the server answers 200. No Power BI connection, sync or usage part |
| 9. Create, Email, Full Export, FAQ, Changelog, Settings | Create offers Data Source and Upstream System only. Email has no Views column. Export offers Reports, Data Sources and Diagnostics. FAQ has 16 questions, none naming Power BI. Changelog is a plain list. Settings rail: Connections, Folders, Scanner, Freshness and alerts, Flows, Email, Updates, backups and logs, AI, Paths, Flow workers |
| 10. Old bookmarks `#recurrences` and `#premiumviewers` | Each opens the dashboard |
| 11. Whole walk | No request was refused or went to a missing address; no script error |

## Findings, limitations and retests

- **Tests removed with the features they covered.** No test of behaviour that
  remains was removed, skipped or loosened; the count below is of test
  functions whose whole subject is gone.
  - Whole files: `tests/test_pbi_attempt_correlation.py`,
    `tests/test_pbi_fetch.py`, `tests/test_pbi_visual_query.py`,
    `tests/test_pbi_usage_reliability.py`, `tests/test_recurrences.py`,
    `tests/test_report_refresh.py`,
    `tests/test_audit_replay_recording_display.mjs` (Power BI fetch, sync,
    usage, visual queries, Recurrences and their page, report refresh).
  - `tests/test_audit_probes.py`: 16, on reading refresh schedules and history
    from Power BI, archiving reports a workspace no longer lists, the sign-in
    connectivity probe, the report-behind-source and overdue messages, and the
    usage import.
  - `tests/test_audit_scanner.py`: 15, on reading `.pbix` and TMDL files, the
    report, visual and measure catalogue, and the report walk inside the scan.
  - `tests/test_modular_scanner.py`: 10, on choosing between a `.pbix` and a
    TMDL copy of a report and on the report catalogue and Power BI modules.
  - `tests/test_settings_scanner.py`: 11, on the folder depth, skipped folders,
    `.pbix` size limit, Power BI request and sync waits, usage days and report
    lag settings.
  - `tests/test_audit_replay_recording.py`: the Recurrences sections (cut-off
    visual exports, the Execute Queries fallback, the failure notice).
  - `tests/test_settings_flows.py`: 5, on the visual export limits.
  - `tests/test_pipelines.py`, `tests/test_view_refresh.py`,
    `tests/test_auto_update.py`, `tests/test_flow_diagnostics.py`: the tests of
    the full-pipeline refresh plan, preview, run and summary. The tests of the
    Flow output locks stay.
  - `tests/test_query_history.py` 3, `tests/test_sources.py` 3,
    `tests/test_pg_identity_hardening.py` 1, `tests/test_html_reports.py` 1,
    `tests/test_alert_occurrences.py` 2, `tests/test_email_sending_switch.py`
    2, `tests/test_settings_registry.py` 2,
    `tests/test_settings_sections_browser.py` 2 and one parameter: each on a
    step of the report catalogue, a Power BI alert kind, a removed setting or
    the Premium Viewers page.
- **Tests moved onto what exists.** Where a test of kept behaviour reached it
  through Power BI, the setup changed and the assertions stayed: scans are
  started without a report folder; a failure is injected in the Flow target
  step instead of the report walk; settings tests use `conn.proxy`,
  `folders.python` and `scan.stalled_after_seconds` where they used a Power BI
  setting as the sample; 22 PostgreSQL identity tests store the report table
  and run the identity repair instead of discovering the report from a file.
- **Assertions changed on purpose.** The scan's fixed failure sentence is now
  "The scan failed at its first step; review server logs." (it named "Core
  discovery"); the alert email's header has no Views column and labels a
  report "Report"; a scheduled full scan records `scheduled` as its trigger;
  a name held by a retired Power BI report is given to the HTML report instead
  of refused, and the refusal is still asserted against another HTML report.
- **A saved sign-in was found left behind and is now deleted.** The Power BI
  connection kept a Microsoft sign-in in `pbi_token.json` beside the code. The
  removal took away the only button that deleted it, so the upgrade step
  deletes it (X-05). If the account or app registration was created only for
  Metronome, removing it in Microsoft Entra is a step for the owner.
- **No alert list in the app any more.** The alerts table (assign, acknowledge,
  AI analysis, notify) was part of the old dashboard and went with it. Alerts
  are still raised, sent by email and closed automatically, and the Email page
  still counts them per owner.
- **Saved recurrences are kept and never sent.** Their rows stay in the
  database; nothing reads them.
- **Scheduled alert and task emails are no longer held** until a fresh Power BI
  sync; they go at their time.
- **Left in the repository, unused, for a later cleanup:** the TMDL expression
  parser and the report-table identity repair (still tested), the handling of
  Power BI edges in Pipeline explanations, the database tables and columns,
  the AI assistant's read of stored full-pipeline runs, `setup.ps1` steps,
  `tools/pbi_*.ps1`, the pbixray wheel and requirement, and page helpers that
  only tests reach. `tools/ci/test_durations.json` still names the removed
  test files; the shard tool ignores names that are not collected.
- **AGENTS.md.** The invariant "Scheduled execution fails closed when a saved
  page, visual, column or rule disappears" described Recurrences. It is left as
  written for the owner to reword or drop.
- The owner did not see the changed pages before the merge.
- All evidence is synthetic. Not observed: the upgrade step on the owner's real
  database, where it will archive the real Power BI reports and their file
  sources.

## Merge evidence

Pending: final-head CI. The PR's testing section records the `Merge ready` run
URL and the tested head SHA before the merge.
