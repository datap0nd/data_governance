# 2026-12-15: One "data up to" query per table or view, and a Dashboard tab in Settings: test plan

- Change/PR: link in the PR's testing section. Owner request: "one specific
  value from one column, that we can get from sql, using a query … one query
  per table or materialized view, that either we can run manually with a
  button OR its triggered automatically by default after the flow that writes
  to it (or that refreshes it …) … in settings, exclude this from being
  monitored … in settings, to decide what database I want to see in my
  dashboard. ALL dashboard related settings should be in general settings, in
  a new tab called dashboard"
- Code baseline: `main` at `fefff22`
- Related report: [test-report.md](test-report.md)
- Feature description: [docs/dashboard.md](../../../dashboard.md), sections
  "Data up to: one query per table or view" and "Which databases are listed"
- Intended environments: Linux, Python 3.13 checkout-owned `.venv`, Node 22,
  Chromium; synthetic fixtures only. The browser walk runs against a local
  preview with fictional users, Flows, tables and views and a stand-in for the
  PostgreSQL session. What a query may do to the database is asked of a real,
  disposable PostgreSQL holding one made-up table: a local PostgreSQL 16, and
  versions 14 and 18 in CI. No work PC, none of the owner's PostgreSQL servers
  and no real Flow is used.

## What changes

- **Data up to** comes from one query per table or materialized view, a single
  `SELECT` that returns one value (a date, an instant, or text such as a week
  number). The super view script, its three settings and its timed re-read are
  removed.
- A query runs when someone presses **Read** on its dashboard row or **Read
  all**, and by itself after a Flow run succeeds, for the table that run wrote
  and each materialized view it refreshed. Opening the dashboard runs nothing.
- **System > Settings > Dashboard** is a new tab: **Databases on the
  dashboard**, **Read data up to after a Flow run**, the list of every table
  and view with its query (**Test**, **Save and read**, **Monitored**), and
  the five data issue checks, which moved here from the Flows tab with their
  keys and values unchanged.
- A table marked not monitored shows **Not monitored** and its query is not
  run. A table without a query shows **Set a query**, which opens its editor.
- New: table `data_up_to_queries`; endpoints `GET /api/overview/up-to`,
  `PUT /api/overview/up-to/{source_id}`, `POST …/read`, `POST …/try`;
  settings `dashboard.databases` and `dashboard.up_to_after_flow`.
- A query is one statement with no semicolon inside it. Each runs in a
  read-only transaction of its own that is rolled back, on the PostgreSQL
  server its table was scanned on: the probe account on the probe server, the
  Flow upload account on the Flow server, no session for any other server.
- CI's disposable-PostgreSQL job also runs
  `tests/test_data_overview_postgres.py`, and runs when
  `app/data_overview.py` or that file changes.
- Unchanged: Last refreshed, who owns what, what needs attention, the data
  issue cards and their checks.

## Test cases

| ID | Prerequisites and exact actions | Expected result | Evidence |
| --- | --- | --- | --- |
| Q-01 | Texts offered as a query: a SELECT with one or several trailing semicolons, a WITH, nothing, two statements, UPDATE, REFRESH, DROP, 20,001 characters, a semicolon inside quotes, a semicolon before a closing comment, and two texts that hide further statements from a reader of quotes and comments (an identifier ending in `$b$`, a comment inside a comment) | The first two are accepted without their semicolons; nothing means no query; each of the others is refused with its reason, every text with a semicolon inside it among them | `tests/test_data_overview.py::test_a_query_is_one_select_and_nothing_else` |
| Q-02 | Four relations with queries returning a date, a midnight timestamp, an instant with a zone and a week text; one relation without a query; read all | Date, date, UTC instant, the text as returned; "none" for the one without; one session for the database, closed again | `::test_each_table_and_view_gets_the_one_value_its_own_query_returns` |
| Q-03 | A query returning two columns, two rows, no row, NULL, and one PostgreSQL refuses | Each is recorded as failed with the sentence that says which rule failed, or PostgreSQL's first line | `::test_a_query_that_does_not_return_one_value_says_why` |
| Q-04 | A good read, then PostgreSQL unreachable, then a refused sign-in, then a good read | The last value stays with the reason beside it; the next good read clears the reason | `::test_a_failed_read_keeps_the_last_value_and_says_why` |
| Q-05 | Save the same query again, a changed one, an empty one, a refused one | Same: answer kept. Changed: answer forgotten. Empty: no query. Refused: nothing changes. Who saved is recorded | `::test_a_changed_query_forgets_the_old_answer_and_the_same_one_keeps_it` |
| Q-06 | Mark a table not monitored, read all and read it by name, bring it back | Its query is not run either way; the dashboard shows it as left out; brought back it has its query and last value | `::test_a_table_that_needs_no_value_is_left_out_and_its_query_is_not_run` |
| Q-07 | A plain view, an archived table and an unknown id | None can have or try a query | `::test_only_a_listed_table_or_materialized_view_can_have_a_query` |
| Q-08 | Try a good query, a two-column one, an empty one and a TRUNCATE | Value; reason; refused; refused without opening a session; nothing stored | `::test_a_query_can_be_tried_before_it_is_saved` |
| Q-09 | A probe server and a Flow server with a database of the same name; a table scanned on each, one on a third server, one with no server; the probe server down; one machine set up as both | Each table is asked on its own server, with or without the default port in its name; a server that is down is not replaced by the other; a server that is not set up gets no session and the row says so; on one machine the probe account is tried first | `::test_a_relation_is_read_on_the_server_it_was_scanned_on`, `::test_each_server_and_database_is_asked_in_its_own_session`, `::test_a_table_on_a_server_that_is_not_set_up_is_not_asked_anywhere` |
| Q-10 | Three queries read in one pass, the first changing the session's read-only default, the second failing | Each is sent between `BEGIN TRANSACTION READ ONLY` and `ROLLBACK`, on one session | `::test_each_query_runs_in_a_read_only_transaction_of_its_own_that_is_rolled_back` |
| Q-11 | A session whose rollback fails; a session that cannot start a transaction | It is closed and the next query gets a new session; a query is never sent outside a transaction | `::test_a_session_that_cannot_be_rolled_back_is_not_used_again` |
| G-01 | Real PostgreSQL, sessions opened by the application as the Flow upload account: read `max(week_end)` of a real table | The date | `tests/test_data_overview_postgres.py::test_a_query_returns_the_value_of_a_real_table` |
| G-02 | Real PostgreSQL, one pass: a query that sets `default_transaction_read_only` off, then one that deletes through `WITH … DELETE … RETURNING`, then one that reads the default, then a plain read | The delete is refused as a read-only transaction; the default reads `on` again; both rows are still there | `::test_a_query_cannot_make_the_session_writable_for_the_query_after_it` |
| G-03 | Real PostgreSQL: a query that sets `transaction_read_only` off; an INSERT and an UPDATE inside `WITH`; `nextval`; `SELECT … FOR UPDATE` | Each is refused by PostgreSQL; the table is unchanged | `::test_a_query_cannot_write_or_leave_its_read_only_transaction` |
| G-04 | Real PostgreSQL: a query that lifts `statement_timeout`, then one that reads it | The limit is back for the second query | `::test_a_time_limit_a_query_lifts_is_back_for_the_next_one` |
| G-05 | Real PostgreSQL: the two texts of Q-01 that hide a COMMIT and a DELETE, saved and tried | Refused before anything is sent; the table is unchanged | `::test_text_that_hides_a_second_statement_is_refused_before_it_is_sent` |
| W-01 | The CI workflow file after adding the new test file to its PostgreSQL job | The workflow's own contract tests pass | `tests/test_ci_sharding.py`, `tests/test_ci_browser_install.py`, `tests/test_setup_fast_path.py` |
| F-01 | A run of a Flow that writes a table (found by name) and refreshed two views, one refresh failed, one view without a query; a Flow that names its table by source; a Flow without a SQL step | Only the table written and the view refreshed are read; the failed refresh and other tables are not | `::test_after_a_run_the_table_it_wrote_and_the_views_it_refreshed_are_read_again` |
| F-02 | The setting off; a table not monitored; the lookup raising; PostgreSQL raising | Nothing is read; nothing is read; nothing is raised; the reason is recorded | `::test_reading_after_a_run_can_be_switched_off_and_never_fails_the_run` |
| F-03 | A worker reports a failed run, then a succeeded one, through the worker endpoint | The read is started for the succeeded run only | `::test_a_worker_reporting_a_succeeded_run_starts_the_read_and_a_failed_one_does_not` |
| D-01 | Two databases; the setting naming one in another letter case, both, an unknown name, none | Only the named ones are listed, by `schema.table` when one remains; the rest are named as hidden; Read all asks only what is listed; Settings lists all | `::test_the_dashboard_lists_only_the_databases_chosen_in_settings` |
| D-02 | An HTML report reading a table of a hidden database and a shown one | The report lists what is shown and takes its date from it | `::test_an_html_report_reading_a_hidden_database_does_not_break` |
| D-03 | A report reading a view, a table and a table whose value is a week | The report shows the oldest date; the week is left out of the comparison | `::test_an_html_report_shows_its_last_publish_how_far_its_data_goes_and_what_behind_it_needs_someone` |
| S-01 | The settings registry | The Dashboard section holds exactly the two new settings and the five data issue checks; no `overview.*` setting is left | `::test_every_dashboard_setting_sits_in_the_dashboard_section`, `tests/test_settings_flows.py::test_the_catalog_declares_exactly_these_settings_with_ranges_units_and_plain_help` |
| S-02 | The endpoints: try, save, read, list, not monitored, a bad query, an unknown id; Read all; the served paths | As Q-01 to Q-08 through HTTP handlers, with 400 and 404 where refused; opening the dashboard runs nothing | `::test_the_endpoints_save_try_and_read_one_query`, `::test_read_all_runs_every_query_and_returns_the_dashboard`, `::test_the_served_app_has_the_query_endpoints` |
| P-01 | The dashboard script: each state of the column; Read on one row twice, its answer, its failure, a refused request; Read all; Set a query; the hidden-database note | As described in "What changes"; one request per click; the row keeps its value on failure | `node tests/test_data_overview_page.mjs` |
| P-02 | Settings > Dashboard in a browser with fictional responses: order of the tab, the list and its states, find, Test, a refused save, Save and read, a failing read, Cancel, Monitored off, on and refused, someone away from the host PC, an unknown database name, a failed load and an empty list, arriving from Set a query | As described; every state is in words | `tests/test_settings_dashboard_browser.py` (7 tests) |
| R-01 | Existing behaviour: the other settings suites, data validation, the pages that share the menu | Unchanged | The verifier command below; the browser files run directly; `for f in tests/test_*.mjs; do node "$f"; done` |
| U-01 | Browser walk (steps under Usability evidence) | As described there | Console output of the walk; screenshots outside the repository |

## Automated checks

```bash
python tools/check.py verify \
  --test tests/test_data_overview.py --test tests/test_flow_validation.py \
  --test tests/test_settings_connections.py --test tests/test_settings_dashboard_browser.py \
  --test tests/test_settings_flows.py --test tests/test_settings_flows_worker.py \
  --test tests/test_settings_registry.py --test tests/test_settings_scanner.py \
  --test tests/test_settings_scanner_schedules.py --test tests/test_settings_sections_browser.py \
  --test tests/test_users_browser.py --test tests/test_audit_flows_api.py \
  --syntax app/data_overview.py --syntax app/routers/overview.py --syntax app/routers/flows.py \
  --syntax app/settings_catalog_scanner.py --syntax app/settings_catalog_flows.py \
  --syntax app/settings_registry.py --syntax app/database.py --syntax app/flow_validation.py \
  --syntax app/static/settings.js --syntax app/static/data_overview.js \
  --syntax tests/test_data_overview_page.mjs
python -m pytest tests/test_managed_flow_editor.py tests/test_flow_excel_ui.py \
  tests/test_auditor_browser.py tests/test_flow_list_browser.py
for f in tests/test_*.mjs; do node "$f"; done
METRONOME_TEST_POSTGRES_DSN=postgresql+psycopg2://postgres@127.0.0.1:<port>/metronome_test_upto \
  python tools/check.py verify \
  --test tests/test_data_overview.py --test tests/test_data_overview_postgres.py \
  --test tests/test_ci_sharding.py --test tests/test_ci_browser_install.py \
  --test tests/test_setup_fast_path.py --test tests/test_audit_flows_api.py \
  --syntax app/data_overview.py
```

The last command is the rerun after the review findings: the changed module,
its real-PostgreSQL cases against a disposable local cluster, the tests that
read the CI workflow file, and the worker endpoint that starts a read.

The first command covers the changed modules and every settings suite; the
second runs the browser files that load the page shell and cannot start their
browser through the verifier in the cloud container. Final-head CI is the full
regression.

## Usability evidence

The walk covers every new control with failure and recovery: each state of the
Data up to column; **Read** on one row; **Read all**; **Set a query** and
where it lands; **Test** with a wrong column and with several rows; a refused
save; **Save and read**; **Monitored** off and what the dashboard then shows;
a Flow run finishing; the after-run read switched off; choosing databases, a
mistyped name, what the dashboard says is not listed and the way back; where
the data issue checks now are; a refused **Read** and the next one working.

## Acceptance and cleanup

Accepted when every case passes and final-head CI is green. After updating the
running app, reload the page once so the browser takes the new files. The
update adds the table `data_up_to_queries` by itself. The dates the old script
gave are not carried over: until a query is written for a table, its row reads
**Set a query**. The saved values of the three removed settings stay in the
database unused. Rollback: revert the commit; the new table is then ignored.
