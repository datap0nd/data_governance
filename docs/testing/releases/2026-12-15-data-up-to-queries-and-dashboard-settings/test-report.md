# 2026-12-15: One "data up to" query per table or view, and a Dashboard tab in Settings: test report

- Plan: [test-plan.md](test-plan.md)
- Change/PR: link in the PR's testing section
- Evidence cutoff (UTC): 2026-12-15 12:10
- Tested code revision: the branch head that carries this file, on `main` at
  `fefff22`
- Environment: Linux 6.18 (cloud container), Python 3.13.18 checkout-owned
  `.venv`, Node 22.23, Playwright driving the container's Chromium, and a
  disposable local PostgreSQL 16.15 cluster made for this run with one
  made-up table. No work PC, none of the owner's PostgreSQL servers, no real
  worker
- Overall finding: every planned case passes (automated, synthetic). Two
  review findings on the first head were real and are fixed; see "Review
  findings". No query has run against the owner's PostgreSQL server; see
  limitations.

## What was asked

"one specific value from one column, that we can get from sql, using a query.
This is our 'up to' value … We are not going to have a static script we run
every night, we will have one query per table or materialized view, that
either we can run manually with a button OR its triggered automatically by
default after the flow that writes to it (or that refreshes it …). Some tables
we dont need this up to value (static channel mapping files), so we should be
able to, in settings, exclude this from being monitored. … I should be able
to, in settings, to decide what database I want to see in my dashboard. ALL
dashboard related settings should be in general settings, in a new tab called
dashboard"

## Change

- **One query per table or materialized view.** A single `SELECT` that returns
  one value. A date is shown as a date, an instant in Dubai time, anything
  else (a week such as `2026-W50`) as the query returned it.
- **When it runs.** **Read** on the table's dashboard row; **Read all** above
  the lists; and by itself after a Flow run succeeds, for the table that run
  wrote and for each materialized view it refreshed. Nothing runs on a timer
  or when the dashboard opens.
- **System > Settings > Dashboard**, a new tab, in this order: **Databases on
  the dashboard** with the names the scans know; **Read data up to after a
  Flow run** (on by default); **Data up to queries**, every table and view
  with its state, **Monitored**, and an editor with **Test**, **Save and
  read** and **Cancel**; then the five data issue checks, moved from the Flows
  tab.
- **Not monitored.** Unticking **Monitored** keeps the query and stops running
  it; the dashboard row reads **Not monitored**.
- **On the dashboard** the column shows the value and how long ago it was
  read, **Set a query** (opens that table's editor), **Not read yet**, or
  **Query failed** beside the last good value, with the reason on hover.
  Databases left out are named under the search with a link to the tab.
- **Removed.** The super view script: its three settings under Freshness and
  alerts, the timed re-read while a dashboard is open, and rows for names only
  the script knew.

## Review findings on the first head, and their fixes

The automated review of head `f4d8eb5` raised two findings. Both were
reproduced before anything was changed.

- **A query could make the session writable for the query after it.** The
  queries of one database shared a session whose read-only state was a session
  default. Reproduced on the local PostgreSQL: a first query
  `SELECT set_config('default_transaction_read_only', 'off', false)` followed
  by `WITH gone AS (DELETE … RETURNING 1) SELECT count(*) FROM gone` deleted
  both rows of the made-up table. While reproducing it a second way in was
  found that the review did not name: the check for "one statement" read
  quotes and comments itself, and PostgreSQL reads two things differently (an
  identifier ending in `$b$` is no quote to it, and a comment inside a comment
  ends later), so one text could hide `; COMMIT; …; DELETE …` and delete rows
  in a single read. Fix: a query may not contain a semicolon except at its
  end, which leaves PostgreSQL nothing to split on; and each query runs
  between `BEGIN TRANSACTION READ ONLY` and `ROLLBACK`, so whatever it sets is
  undone and it cannot write. A session that cannot be rolled back is closed.
  The same three attempts against the fixed code leave the table untouched
  (G-02, G-03, G-05); run against the code before the fix, three of the five
  real-PostgreSQL tests fail.
- **A table could be asked on the wrong server.** Queries went to the Flow
  upload server whenever it answered, whatever server the table was scanned
  on. With a database of the same name on both servers a probe-server table
  would have been given the other server's value. Fix: the same choice the
  freshness check makes, by the server recorded for the table (Q-09).

## Executed checks

| Check/case IDs | Command or procedure | Revision/environment | Result/counts/duration | Evidence |
| --- | --- | --- | --- | --- |
| Q-01 to Q-09, F-01 to F-03, D-01 to D-03, S-01, S-02, P-02, R-01 | The `python tools/check.py verify` command in the plan, with `PLAYWRIGHT_BROWSERS_PATH` pointing at links to the container's Chromium | Working tree committed as the branch head, Linux | PASS: 310 passed, 0 failed, 0 skipped, 72.4 s; all eleven syntax checks pass | `.test-runs/20261215T114938145Z-620-b465b110/result.json` |
| R-01, pages with their own browser fixtures | The `python -m pytest` command in the plan, with a short temporary folder | The same tree | PASS: 15 passed, 2 deprecation warnings, 59.8 s. Through the verifier these cannot start the browser in this container (its temporary folder makes a socket path longer than the browser accepts); CI runs them normally | Console output |
| P-01, R-01 | `for f in tests/test_*.mjs; do node "$f"; done` | The same tree, Node 22.23 | PASS: 33 of 34 files. `tests/test_gemini_extension.mjs` stops on a missing `pg` package in this container and does the same on unchanged `main` | Console output |
| Q-01, Q-09 to Q-11, G-01 to G-05, W-01, and Q-02 to Q-08, F-01 to F-03, D-01 to D-03, S-01, S-02 again, after the review fixes | The last `python tools/check.py verify` command in the plan, with the DSN of the local disposable PostgreSQL 16.15 | Working tree committed as the branch head, Linux | PASS: 118 passed, 0 failed, 26 skipped (all in `tests/test_setup_fast_path.py`: "needs Windows PowerShell"; CI's Windows job runs them), 15.6 s. `tests/test_data_overview.py` now holds 32 tests; the five real-PostgreSQL tests ran, none skipped | `.test-runs/20261215T120114372Z-6521-34afe0cc/result.json` |
| G-02, G-04, G-05 against the code before the fix | `python -m pytest tests/test_data_overview_postgres.py` with `app/data_overview.py` as it was at `f4d8eb5` | The same PostgreSQL | 3 failed, 2 passed, as expected: the tests see the fault they are there for | Console output |
| U-01 | Playwright script (outside the repository) against `uvicorn` on `127.0.0.1` with a scratch database of three fictional users, Flows, twelve tables and views in one database and two tables in a second, HTML reports, and a stand-in PostgreSQL session that answers each query as PostgreSQL would (a value, several rows, an unknown column) | The same application files, Chromium, 1440 × 1000 | PASS: 35 of 35 checks, no script error, no refused request other than the two the walk provokes | Console output; screenshots outside the repository |

## Unperformed or blocked in-scope checks

| IDs | Status | Reason | Next action |
| --- | --- | --- | --- |
| Full regression | NOT RUN | Final-head CI runs after this file is committed | Record the `Merge ready` run URL and head SHA in the PR before merging |
| G-01 to G-05 on PostgreSQL 14 and 18 | NOT RUN | CI's disposable-PostgreSQL job runs them on the final head | The same record |

## Usability evidence

Synthetic: fictional users (Ana Costa, Omar Haddad, Sara Nasser), Flows,
tables and views; the queries are answered by a stand-in for PostgreSQL.

| Step | Result |
| --- | --- |
| 1. Dashboard, Owner **All**, lists open | A table with a query shows "13 Dec 2026 · just now" and **Read**; one whose query returns a week shows "2027-W11"; a table left out reads **Not monitored** with no button; one without a query reads **Set a query**; a view whose query names a wrong column reads **Query failed** and **Read**, the reason `column "week_endd" does not exist` on hover; a report shows the oldest date among what it reads. No wording about a script is left |
| 2. **Read** on one table | Exactly that table's query is sent; the row reads "just now" |
| 3. **Read all** | The ten saved queries are sent; the table left out is not asked |
| 4. **Set a query** on a table without one | Settings opens on the Dashboard tab with that table's editor open and focused. The tab reads, in order: What is listed, Data up to, Data up to queries, Data issues. The rail has **Dashboard** after **Freshness and alerts** |
| 5. In the editor: **Test** a wrong column; a query returning several rows; **Save and read** a `DROP`; then a correct query | "The query failed: column "nope" does not exist", nothing saved; "The query must return one row. It returned more; use max(...) or LIMIT 1."; "Not saved. The query must be a SELECT that returns one value." with the text still in the box; "Saved. Up to 13 Dec 2026." and the row shows the value |
| 6. Untick **Monitored** on another table; back to the dashboard | The row reads **Not monitored** and its query button is locked; the dashboard shows the new value from step 5 and **Not monitored** for this one |
| 7. A Flow run finishes (the real after-run step is called) | Only the query of the table that Flow writes is sent; the dashboard shows the later date without anyone pressing Read |
| 8. Switch **Read data up to after a Flow run** off, save, finish another run | No query is sent. Switched on again afterwards |
| 9. **Databases on the dashboard**: the names shown; save "analytics, anlytics_old"; then "analytics" | "Scanned databases, with their tables and views: analytics (12), archive (2)"; after saving, "No scanned database is named anlytics_old."; with "analytics" alone the dashboard lists only its tables, as `schema.table`, and says "Not listed: archive. Settings > Dashboard", whose link opens the tab. Settings still lists the tables of archive |
| 10. Where the data issue checks are | On the Dashboard tab; no longer on the Flows tab; Freshness and alerts has no script setting |
| 11. **Read** is refused by the server, then works | "Not read. The server is busy." under the search, the value stays; the next **Read** works and the message goes |

## Findings, limitations and retests

- The owner asked to implement and merge, so the pause DESIGN.md asks for
  before a changed journey ("Pause for owner feedback before implementing a
  **materially changed journey**") was not taken; the owner sees this on the
  running app after updating.
- Nothing is carried over from the super view script. After the update every
  table reads **Set a query** until its query is written in Settings.
- Anyone using the app can write or change a query, as with the SQL checks on
  the Data Quality page; the row records who saved it last. The two settings
  and the data issue checks can be saved on the host PC only, like every
  setting. A query is a single read-only `SELECT`, run under the scanner's
  "Longest a single query may run" (180 seconds unless changed), so a query
  that scans a very large table without an index on its date column can be
  cancelled; the row then shows PostgreSQL's reason.
- A query cannot contain a semicolon, not even inside quotes; one at the end
  is dropped. A query that compares with the text `';'` has to be written
  another way, `chr(59)` for instance.
- A table is asked on the server it was scanned on. One scanned on a server
  that is no longer in Settings > Connections reads "This table's PostgreSQL
  server is not one of the two in System > Settings > Connections." until the
  next scan or the setting is put right. Where the probe server and the Flow
  server are the same machine, the probe account is used first, so that
  account needs SELECT on the tables, as it already does for Last refreshed.
- The browser walk (U-01) and the page tests were run on the first head and
  not again: the review fixes change `app/data_overview.py` only, no page file
  and no answer the pages receive.
- "After the Flow that writes to it" uses the table of the Flow's SQL step and
  the materialized views the run reports as refreshed. A table a Python
  script Flow writes on its own, without the SQL step, is not known to
  Metronome and is read with the button.
- The dashboard already open in another browser shows a value read after a
  Flow run at its next refresh, within a minute.
- Test files changed for behaviour this change replaces on purpose:
  `tests/test_data_overview.py` (the ten tests of the script are replaced by
  nineteen tests of the queries; the tests of owners, reasons, reports and
  Last refreshed are unchanged apart from where the report test gets its
  dates; after the review, the test of which server is asked first is replaced
  by three tests of asking the table's own server, two tests of the
  transaction are added, and the line that expected a semicolon inside quotes
  to be accepted now expects it refused), `tests/test_data_overview_page.mjs` (the column, the note and the
  button label), `tests/test_settings_flows.py` (the data issue checks are
  expected in the Dashboard section), `tests/test_flow_validation.py` (the
  message names the new tab), `tests/test_users_browser.py` (its fixture
  answer for `/api/overview`). No test was skipped or removed to pass.
- All evidence is synthetic; the real PostgreSQL is a disposable local one
  with a made-up table. Not observed: a query against the owner's PostgreSQL
  server, the time real queries take, and a real worker finishing a run.

## Merge evidence

Pending: final-head CI. The PR's testing section records the `Merge ready` run
URL and the tested head SHA before the merge.
