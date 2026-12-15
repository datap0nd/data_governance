# 2026-12-15: Dashboard shows failed Flows, every table and view with last refreshed and data up to, and the data issues: test report

- Plan: [test-plan.md](test-plan.md)
- Change/PR: link in the PR's testing section
- Evidence cutoff (UTC): 2026-12-15 07:15
- Tested code revision: the branch head that carries this file, on `main` at
  `a7b46e8`. The 56-step browser walk ran before the failed-load handling was
  added; that addition has its own walk (U-02)
- Environment: Linux 6.18 (cloud container), Python 3.13.18 checkout-owned
  `.venv`, Node 22.23, Playwright driving the container's Chromium (build
  1243). No work PC, no PostgreSQL server, no network share, no real worker
- Overall finding: every planned case passes (automated, synthetic). Nothing
  was run against the owner's PostgreSQL, super view script or real runs; see
  limitations.

## What was asked

A validation layer that "runs all possible checks (try to avoid false
positives)" after Flows run and lists each suspect item to accept or mark
wrong, with "hyperlinks to the necessary folders, quick starter query to go on
sql", "clearly mark what you believe is wrong", without "subtitles everywhere
and unnecessary wording". Then: "Metronome is supposed to open to dashboard.
Should show the amount of failed flows (in production). We need to see the last
refreshed date of all materialized views in SQL, then the data issues (we're
merging dashboard and this new data validator tab). We need to be able to see
last refreshed at per SQL table and MV and we need to see data up to. […] We
already have a script that generates an MV, called super view, but I want to
integrate that into metronome. Add references in settings so I can put that
script there." On the first card layout: "I want a more VERTICAL kind of card,
needs to be more visual." And: "build and merge to main, ensure the
functionality is good."

## Change

- **Dashboard.** Opens first. Three numbers (failed production Flows with
  names, data issues to review, marked wrong and not fixed), then **Tables and
  materialized views** (last refreshed, data up to, the Flow that loads each,
  what is marked; marked rows first; sort, search, type), then **Data issues**,
  then the former dashboard under **Power BI reports and sources**.
- **Last refreshed** is the last write PostgreSQL reported at the latest
  freshness check, or a later refresh a Flow ran. No new query runs for it.
- **Data up to** comes from the super view script named in System > Settings >
  Freshness and alerts > Data up to (dashboard): a file path, the database, and
  the interval. Metronome takes one query from the file (the body of its
  `CREATE [MATERIALIZED] VIEW ... AS`, else its last `SELECT`) and runs only
  that in a read-only session. A failed read is stated on the page and the last
  dates stay.
- **Checks.** Seven, on every succeeded production run, with the guards listed
  in [docs/data_validation.md](../../../data_validation.md).
- **Cards.** Tall, with a picture of what is off on top, the reason with the
  suspect values marked, folder buttons, run log, **Copy SQL**, and **Wrong** /
  **Accept**. Tabs **To review**, **Wrong**, **Closed**; an **Owner** filter.
- **Menu.** The count sits beside **Dashboard**; there is no separate entry.

Unchanged: how a Flow runs, succeeds, fails and loads; the freshness checks.
Nothing is written to PostgreSQL.

## Executed checks

| Check/case IDs | Command or procedure | Revision/environment | Result/counts/duration | Evidence |
| --- | --- | --- | --- | --- |
| V-01 to V-14, D-01 to D-09, R-01 | The `python tools/check.py verify` command in the plan, with `PLAYWRIGHT_BROWSERS_PATH` pointing at links to the container's Chromium | Working tree committed as the branch head, Linux | PASS: 432 passed, 0 failed, 0 skipped, 12 warnings (Starlette and anyio deprecations in the test client), 102.4 s; all ten syntax checks pass. 31 of the tests are `tests/test_flow_validation.py`, 14 `tests/test_data_overview.py` | `.test-runs/20261215T070913459Z-3696-da01d6fb/result.json` |
| R-01, pages with their own browser fixtures | `python -m pytest tests/test_flow_excel_ui.py tests/test_auditor_browser.py tests/test_flow_list_browser.py` with a short temporary folder | The same tree | PASS: 12 passed, 62.8 s. Through the verifier these stop before they start in this container; see findings | Console output |
| P-01, P-02, R-01 | `for f in tests/*.mjs; do node "$f"; done` | The same tree, Node 22.23 | PASS: 34 of 35 files, the two new ones among them. `tests/test_gemini_extension.mjs` stops on a missing `pg` package in this container and does the same on unchanged `main` | Console output |
| U-01 | Playwright script (outside the repository) against `uvicorn` on `127.0.0.1` with a scratch database of fictional Flows, owners, runs, tables and views; issues come from the real checks; a stand-in session answers the script's query; preview-only routes change the script path, refuse a save and add a run | The application files before the failed-load handling, Chromium, 1440 × 1000 and 1000 × 900 | PASS: 56 of 56 checks, no script errors | Console output; screenshots outside the repository |
| U-02 | The same preview with `/api/overview` answered 503 by the browser script, then let through | The branch head's application files, Chromium, 1440 × 1000 | PASS: 7 of 7 checks, no script errors | Console output |
| CI on the earlier head `f21e467` (the separate tab) | GitHub Actions | `f21e467` | FAIL: shard 1, six teardown errors in `tests/test_flow_excel_ui.py`; see findings. Fixed on this head | The PR's checks |

## Unperformed or blocked in-scope checks

| IDs | Status | Reason | Next action |
| --- | --- | --- | --- |
| Full regression | NOT RUN | Final-head CI runs after this file is committed | Record the `Merge ready` run URL and head SHA in the PR before merging |

## Usability evidence

Synthetic: fictional Flow, owner, file, folder, table and view names.

| Step | Result |
| --- | --- |
| 1. Open the app | The dashboard, **Dashboard 5** in the menu, no Data validation entry. "1 Failed Flows in production" with the Flow's name, "5 Data issues to review", "1 Marked wrong, not fixed". Order down the page: numbers, tables and views, data issues, Power BI |
| 2. Tables and views, no script set | Every row has its last refresh ("15 Dec, 08:57 · 2 h ago"); **Data up to** reads "Not known"; one line: "Data up to needs the super view script: System > Settings > Freshness and alerts.", linking to that section |
| 3. Script set, **Read now** | Dates appear ("13 Dec 2026"); a view the script does not cover stays "Not known"; a name only the script knows is listed; "Last refreshed checked 2 h ago · data up to read just now" |
| 4. Marked rows | First in the list: the table whose Flow failed reads "Flow failed", a table with an open issue "1 data issue" |
| 5. Sort, search, type | Last refreshed sorts oldest first; Data up to both ways; the box finds a table by name or by its Flow; "Materialized views" narrows the list |
| 6. Script path that cannot be read, **Read now** | "Data up to was not read. The script file cannot be read: …"; the earlier dates stay; after the path is corrected, **Read now** clears the message |
| 7. The numbers | "Marked wrong" opens that tab of the cards; "Failed Flows" opens Flows |
| 8. A card | 320 × 424 px. Picture: the 100 KB file as a 4 px bar beside "The other 49 · 200 MB" at 286 px. "Suspiciously small download", the Flow, "Ana Costa · 15 Dec, 09:17" (Dubai time), the reason with the first sentence marked. **Downloads** copies the run's folder path (not the Metronome computer here); **Copy SQL** puts `SELECT COUNT(*) AS rows FROM "staging"."sell_out_raw";` and `SELECT * FROM "staging"."sell_out_raw" LIMIT 100;` on the clipboard; **Run log** opens the run. Each of the other checks has its own picture |
| 9. **Owner** | Narrows the cards to that person's Flows; the choice survives a reload |
| 10. **Accept** | The card leaves; **To review 4**; the number at the top and in the menu follow; the table of that Flow is no longer marked; "Accepted: … Undo"; **Undo** puts it back |
| 11. **Wrong**, **Fixed**, **Back to review**, **Closed**, **Reopen** | The card moves to **Wrong** ("Wrong · Ana Costa · 15 Dec, 10:57"); Fixed and Back to review empty that tab; Closed lists "Accepted · Ana Costa" and "Fixed · Ana Costa"; Reopen returns a card |
| 12. Failure and recovery on a card | A refused save keeps the card with "Not saved. The database is busy. Try again." above its buttons, and the second try goes through; a double click sends one request; a card someone else decided reads "Not saved. Ana Costa already decided this one. Reload the list." |
| 13. A run ends with a problem while the page is open | Its card and the number at the top appear within 30 s, without a reload |
| 14. Empty queue | "Nothing to review. Each Flow run is checked when it succeeds."; the number is 0 and not red; the menu count is gone |
| 15. Power BI part | Reports, sources and alerts follow under their heading |
| 16. Old address, narrow window | `#validation` leads to the dashboard. At 1000 px nothing runs off the side |
| 17. The new part fails to load (U-02) | "Flows, tables and data issues could not be loaded. The database is busy." with **Try again**; the Power BI part is on the page. A double click on **Try again** sends one request; while it still fails the message stays; once the server answers, the numbers, table and cards appear and work |

Window width: at 900 px the page runs 13 px past the edge. That is the menu
bar's theme switch, which runs 12 px past on unchanged `main`; the dashboard's
own content fits.

## Findings, limitations and retests

- Automated review of the earlier head found two real defects in the checks,
  both fixed here with a test each: a small newest period that was listed and
  not accepted was later read as "the newest period always starts small" and
  silenced (V-03); files of different exports that share a period shared one
  identity, so exports were compared with each other and a card could be
  attached to the wrong file (V-11, V-08).
- CI on the earlier head failed in `tests/test_flow_excel_ui.py`: its fixture
  answers a fixed list of requests and fails on any other, and the menu count
  is a new request on every page load. The request was added to the list, as
  in `tests/test_users_browser.py` and `tests/test_settings_sections_browser.py`.
  `tests/test_users_browser.py` opens the dashboard, so it also lists the
  dashboard's two new requests. No assertion was changed or removed.
- Found in review of the page and fixed: a failed load of the new part took
  the whole dashboard down, Power BI part included. It is now a message with
  **Try again** (P-02, U-02).
- Found by the settings test and fixed: a validity check on the script path
  made a mistyped path read as "no script set", so the dashboard would have
  asked for a script instead of naming the unreadable file. The path is kept
  as typed and the read reports the problem (D-07, D-09).
- Found by the walk and fixed: **Read now** stayed visible when no script was
  set.
- `tests/test_flow_excel_ui.py`, `tests/test_auditor_browser.py` and
  `tests/test_flow_list_browser.py` cannot start the browser through the
  verifier in this container (its per-run temporary folder makes a socket path
  longer than the browser accepts). Run with a short temporary folder, all
  twelve pass. The cause is the container; CI runs them normally.
- All evidence is synthetic. Not observed: the owner's PostgreSQL servers,
  whether `track_commit_timestamp` is on there (without it **Last refreshed**
  reads "Not known" unless a Flow ran the refresh), the real super view script
  and how long its query takes, and how many issues the first pass lists on
  real runs. The thresholds, the script path and the interval are settings.
- The script setting is a file path because a setting holds one line. The file
  must be readable from the Metronome computer.
- A run-only Python script is judged from files written under the script's own
  folder during the run. Downloads it saves elsewhere are not seen.
- The folder buttons open a folder only on the Metronome computer; elsewhere
  they copy the path. Opening was exercised with a stand-in, since this
  container has no desktop.
- **Wrong** records the decision and keeps the card; it sends no email and
  reruns nothing.

## Merge evidence

Pending: final-head CI. The PR's testing section records the `Merge ready` run
URL and the tested head SHA before the merge.
