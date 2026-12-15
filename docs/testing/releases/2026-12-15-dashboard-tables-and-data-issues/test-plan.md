# 2026-12-15: Dashboard shows failed Flows, every table and view with last refreshed and data up to, and the data issues: test plan

- Change/PR: link in the PR's testing section. Two requests in one change.
  First, a validation layer that checks every Flow run after it succeeds
  ("all possible checks (try to avoid false positives)") and lists each
  suspect item for a person to accept or mark wrong, with the folders and a
  starter SQL query. Then: "Metronome is supposed to open to dashboard. Should
  show the amount of failed flows (in production). We need to see the last
  refreshed date of all materialized views in SQL, then the data issues (we're
  merging dashboard and this new data validator tab). We need to be able to
  see last refreshed at per SQL table and MV and we need to see data up to",
  the latter from the team's super view script, referenced in settings. The
  first card layout was rejected: "a more VERTICAL kind of card, needs to be
  more visual".
- Code baseline: `main` at `a7b46e8`
- Related report: [test-report.md](test-report.md)
- Feature descriptions: [docs/dashboard.md](../../../dashboard.md),
  [docs/data_validation.md](../../../data_validation.md)
- Intended environments: Linux, Python 3.13 checkout-owned `.venv`, Node 22,
  Chromium; synthetic fixtures only. The browser walk runs against a local
  preview with fictional Flows, runs, tables and views; a stand-in answers for
  PostgreSQL. No work PC, no portal, no PostgreSQL server and no real Flow is
  used.

## What changes

- **Checks and queue** (`app/flow_validation.py`, `app/routers/validation.py`,
  tables `flow_validation_issues`, `flow_validation_runs`, five settings): a
  run reported as succeeded is checked after its transaction commits
  (`app/routers/flows.py`); deleting a Flow deletes its issues.
- **Dashboard** (`app/data_overview.py`, `app/routers/overview.py`,
  `app/static/data_overview.js`): three numbers; tables and materialized views
  with last refreshed, data up to, the Flow that loads each and what is marked
  on it; the data issue cards (`app/static/data_validation.js`, `.css`); the
  former dashboard content below, under **Power BI reports and sources**.
- **Super view script**: three settings under System > Settings > Freshness and
  alerts; tables `data_up_to`, `data_up_to_state`. Metronome runs the script's
  query only, in a read-only session.
- **Menu**: no separate Data validation entry; the number waiting sits beside
  **Dashboard**. The address `#validation` leads to the dashboard.
- Unchanged: how a Flow runs, succeeds, fails or loads; the freshness checks;
  the Power BI part of the dashboard. Nothing is written to PostgreSQL.

## Test cases

| ID | Prerequisites and exact actions | Expected result | Evidence |
| --- | --- | --- | --- |
| V-01 | A run with 49 downloads of 200 MB and one of 100 KB, loading a table | One issue "Suspiciously small download"; the reason names the file, its size and the others; the downloads folder, the starter query and the picture (the file beside the others) are attached | `tests/test_flow_validation.py::test_one_download_of_100_kb_among_49_of_200_mb_is_listed_with_its_reason_folder_and_query` |
| V-02 | A Flow that loads no table; names with quotes and spaces | No query; names quoted so the query is valid | `::test_a_flow_that_loads_no_table_gets_no_query_and_odd_names_are_quoted` |
| V-03 | False positives of the size check: an ordinary spread; too few files; tiny files; a file small in every run; the newest period when it always starts small; a small newest period nobody accepted | Nothing listed; the newest period is listed when earlier runs show it at full size, and a low nobody accepted is not taken as how it looks | `::test_an_ordinary_spread_of_sizes_is_not_listed`, `::test_too_few_files_or_tiny_files_are_not_compared`, `::test_a_file_that_is_small_in_every_run_is_not_listed`, `::test_the_latest_period_is_listed_only_when_earlier_runs_show_it_at_full_size`, `::test_a_small_latest_period_that_nobody_accepted_is_not_taken_as_how_the_latest_period_looks` |
| V-04 | One file with far fewer rows, also small | One issue, not two | `::test_far_fewer_rows_in_one_file_is_listed_once_and_not_twice_for_a_small_file` |
| V-05 | Two periods with identical content; tiny identical files; a repeated name | The first is listed, the others are not | `::test_two_periods_with_identical_content_are_listed_but_not_tiny_or_repeated_names` |
| V-06 | Fewer files than each recent run | Listed, naming what is missing | `::test_fewer_files_than_every_recent_run_names_what_is_missing` |
| V-07 | Half the usual rows; no rows; a regular weekly low; more than double the largest run; no load recorded; fewer than three earlier runs | Drop and spike listed; the weekly low is not; the measure falls back to file rows, then file size; too little history lists nothing | `::test_half_the_usual_rows_or_none_is_listed_and_a_weekly_low_is_not`, `::test_more_than_double_the_largest_recent_run_is_listed`, `::test_volume_falls_back_to_file_rows_then_file_size_and_needs_three_earlier_runs` |
| V-08 | The previous run's files again in a Flow whose content normally changes; several files per period | Listed; not for a Flow that repeats, or within 12 hours; every file of a period is compared | `::test_the_same_files_as_the_previous_run_are_listed_when_content_normally_changes`, `::test_nothing_changed_is_judged_on_every_file_of_a_period_not_the_last_one_recorded` |
| V-09 | The same problem in a later run; an accepted issue seen again, then clearly worse; a fixed issue that returns; an open drop followed by another low run | One issue updated; accepted stays closed until worse; fixed returns as new; the low run is not taken as normal | `::test_a_later_run_that_shows_it_again_updates_the_issue_instead_of_adding_one`, `::test_an_accepted_issue_is_not_raised_again_unless_it_gets_clearly_worse`, `::test_a_drop_that_is_still_open_is_not_taken_as_normal_by_the_next_run` |
| V-10 | Draft Flow, failed run, SQL retry, remote test, nothing to do, checks off, the same run twice; a resumed run | None checked, a run checked once; a resumed run is compared file against file only | `::test_what_is_not_checked`, `::test_a_resumed_run_is_checked_file_against_file_but_not_against_whole_runs` |
| V-11 | Two exports per period, one small by nature; a small file inside one export | The export that is small by nature is not listed; a small file inside one export is, and its card is about that export's file, not the whole period | `::test_exports_that_share_a_period_are_separate_files_compared_within_their_own_export` |
| V-12 | Thresholds changed in settings; a worker reports a run as succeeded through the real endpoint; first start with existing runs | The checks follow the settings; the issue exists when the request has answered; the newest run of each production Flow is checked once | `::test_the_thresholds_come_from_settings`, `::test_a_run_a_worker_reports_as_succeeded_is_checked_at_once`, `::test_the_first_pass_checks_the_newest_run_of_every_production_flow_once`, `tests/test_settings_flows.py` |
| V-13 | A script that only runs; an HTML report Flow; an unreachable folder | Files written during the run are compared; the other two are read without error | `::test_a_script_that_only_runs_has_the_files_it_wrote_during_the_run_compared`, `::test_an_html_report_and_an_unreachable_folder_are_read_without_error` |
| V-14 | The queue endpoints: list, owner filter, counts; accept, wrong, fixed, reopen; a second, different decision; a folder asked for from another computer; a Flow deleted | Newest run first; who and when recorded; 409 naming who decided; the path is returned to copy; the Flow's issues are gone | The five `tests/test_flow_validation.py` endpoint tests |
| D-01 | Production Flows whose last finished run failed, succeeded, was a remote test; a draft | Only the production Flows whose last finished run failed are counted and named | `tests/test_data_overview.py::test_failed_flows_are_production_flows_whose_last_finished_run_failed` |
| D-02 | Scanned tables, materialized views and a plain view, with and without a recorded last write; a refresh Metronome ran after the last check | Tables and materialized views listed with the last write; the later refresh wins; a plain view is left out; no value reads as not known | `::test_every_table_and_materialized_view_is_listed_with_its_last_write`, `::test_a_refresh_metronome_ran_after_the_last_check_is_the_last_refresh` |
| D-03 | A table loaded by a Flow that failed and has open issues; two databases | The row names the Flow, says it failed and counts its issues; names carry the database only when there are several | `::test_a_table_names_the_flow_that_loads_it_and_what_is_wrong_with_it`, `::test_two_databases_are_told_apart_by_name` |
| D-04 | Scripts: `CREATE MATERIALIZED VIEW ... AS` with `DROP`, `CREATE INDEX`, comments, quoted semicolons, `WITH DATA`; a plain `SELECT`; no query | Only the view's query, or the last `SELECT`, is taken; a script without one is refused with a reason | `::test_only_the_scripts_query_is_taken_never_its_create_drop_or_index` |
| D-05 | Answers with differently named columns, a schema column, dates as text | Name and date are found | `::test_name_and_date_are_found_whatever_the_columns_are_called` |
| D-06 | The script read with a stand-in session: matching by full, schema and bare name; a name no scan lists; the database setting | Each table and view gets its date; the unknown name is still shown; the session is opened on the named database | `::test_the_script_gives_data_up_to_for_each_table_and_view` |
| D-07 | A read that fails (file missing, query refused); no script configured | The last dates stay and the reason is returned; without a script nothing is run and the answer says it is not configured | `::test_a_failed_read_keeps_the_last_dates_and_says_why`, `::test_without_a_script_nothing_is_run_and_the_dashboard_says_so` |
| D-08 | Which session runs the script | A read-only session, the Flow SQL server first, then the probe server; the code holds no write or DDL | `::test_the_script_runs_in_a_read_only_session_on_the_flow_sql_server_first` |
| D-09 | The interval setting; **Read now**; the settings in the registry | Read again only when due, in the background; the endpoint reads at once; three settings under Freshness and alerts, and a wrong path is kept so the dashboard can report it | `::test_the_script_is_read_again_when_the_setting_says_it_is_due`, `::test_read_now_runs_the_script_and_returns_the_dashboard`, `::test_the_three_settings_sit_under_freshness_and_a_wrong_path_is_kept_to_be_reported`, `tests/test_settings_registry.py`, `tests/test_settings_scanner.py` |
| P-01 | The cards script: a card's content and picture for each check; three clicks on one button; the 30-second reload during a decision; Undo; a refused decision; a hidden tab; a late answer; folder and Copy SQL buttons; leaving the page | Escaped text, suspect words marked, Dubai time; one request; no redraw under the click; the card stays with the reason; the reload stops | `node tests/test_data_validation_page.mjs` |
| P-02 | The dashboard script: numbers, rows, default order, sorting, search, type; notes for no script and a failed read; a load that fails, then **Try again** clicked twice; **Read now** clicked twice and failing; following a decision on a card; the 60-second reload; leaving the page; the menu wiring | Marked rows first; the failed load is a message with **Try again**, never an error thrown into the page; one request per double click; a failed read is shown and the rows stay; numbers and rows follow the cards; no reload while hidden or while typing in the search box | `node tests/test_data_overview_page.mjs` |
| R-01 | Existing behaviour: the former dashboard endpoints, Flow endpoints, Python Flows, HTML report sources, parallel Flows, and the real-browser tests of the pages that share the menu | Unchanged | The verifier command below; `for f in tests/*.mjs; do node "$f"; done` |
| U-01 | Browser walk (steps under Usability evidence) | As described there | Console output of the walk; screenshots outside the repository |

## Automated checks

```bash
python tools/check.py verify \
  --test tests/test_flow_validation.py --test tests/test_data_overview.py \
  --test tests/test_settings_flows.py --test tests/test_settings_registry.py \
  --test tests/test_settings_scanner.py --test tests/test_dashboard.py \
  --test tests/test_flows.py --test tests/test_flow_python.py \
  --test tests/test_html_report_sources.py --test tests/test_flow_parallel.py \
  --test tests/test_users_browser.py --test tests/test_settings_sections_browser.py \
  --syntax app/flow_validation.py --syntax app/data_overview.py \
  --syntax app/routers/overview.py --syntax app/routers/validation.py \
  --syntax app/routers/flows.py --syntax app/static/data_validation.js \
  --syntax app/static/data_overview.js --syntax app/static/app.js \
  --syntax tests/test_data_validation_page.mjs --syntax tests/test_data_overview_page.mjs
for f in tests/*.mjs; do node "$f"; done
```

The pytest files cover the two new modules, the settings they declare, the
endpoint the checks hook into, the Flow kinds they read differently, the
endpoints behind the kept Power BI part, and the two real-browser files whose
fixtures list every request the page shell makes. `tests/test_flow_excel_ui.py`
has such a fixture too and needs a Chrome the verifier cannot start in the
cloud container; it is run directly there (see the report). Final-head CI is
the full regression.

## Usability evidence

The first page of the app changes, so the walk covers every new control with
failure and recovery: the three numbers and where they lead; the table's
columns, order, sorting, search and type filter; the note without a script and
its link to settings; **Read now**; a script that cannot be read and the
recovery; the new part failing to load, **Try again**, and the Power BI part
staying usable meanwhile; a card's picture, text, folder button, **Copy SQL** and run log; the
owner filter and its memory; Accept with Undo; Wrong, Fixed, Back to review;
Closed and Reopen; a refused save and the retry; a double click; a decision
someone else took; an issue that arrives while the page is open; the empty
queue; the Power BI part; the old address; a 1000 px window.

## Acceptance and cleanup

Accepted when every case passes and final-head CI is green. After updating the
running app, reload the page once so the browser takes the new files
(`app.js?v=97`). The four tables are created on start. Rollback: revert the
commit; the tables stay unused and nothing else is stored differently.
