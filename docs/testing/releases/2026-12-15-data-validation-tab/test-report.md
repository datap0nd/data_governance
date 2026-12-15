# 2026-12-15: Data validation tab: every succeeded Flow run is checked, suspect items wait for a person: test report

- Plan: [test-plan.md](test-plan.md)
- Change/PR: link in the PR's testing section
- Evidence cutoff (UTC): 2026-12-15 06:31
- Tested code revision: the branch head that carries this file, on `main` at
  `a7b46e8`. The browser walk ran on the same application files, before two
  browser-test fixtures were extended (see findings)
- Environment: Linux 6.18 (cloud container), Python 3.13.18 checkout-owned
  `.venv`, Node 22.23, Playwright driving the container's Chromium (build
  1243). No work PC, no PostgreSQL server, no network share, no real worker
- Overall finding: every planned case passes (automated, synthetic). The
  checks have not been run on the owner's real runs; see limitations.

## What was asked

"I want like a data validation layer, that runs all those checks, AFTER flows
run. It runs all possible checks (try to avoid false positives), and then
creates a section where people go in manually and review (can be filtered by
flow owner, but everyone can check). […] Create data validation tab, put each
suspect issue there, and allow people to either accept, which removes the item
from the queue (as in, false positive, or not enough to rerun), negative which
means its wrong and needs investigation. Each issue will have hyperlinks to
the necessary folders, quick starter query to go on sql. Keep it light […]
clearly mark what you believe is wrong." Then: "a hyperlink to the folder with
the downloads", and "Build the tab, ensure its usable and doesnt have a lot of
the AI SLOP that it usually has, like subtitles everywhere and unnecessary
wording."

## Change

- **Checks.** When a worker reports a production run as succeeded, seven
  checks compare what Metronome already records about it (each file's size,
  rows and checksum, the rows loaded, the same for earlier runs): a
  suspiciously small download, far fewer rows than the other files, the same
  content in more than one file, fewer files than usual, far less or far more
  data than usual, nothing changed since the last run. Each has guards against
  false positives, listed in [docs/data_validation.md](../../../data_validation.md).
  A script that only runs is judged from the files written under its own
  folder during the run.
- **Queue.** One issue per Flow, check and subject; a repeat updates it; an
  accepted one returns only when clearly worse.
- **Page.** **Data validation** in the menu with the number waiting. A card
  per issue: title, reason with the suspect values marked, Flow, owner, run
  time, folder buttons, run log, starter query with Copy, and **Accept** /
  **Wrong**. Tabs **To review**, **Wrong**, **Closed**; an **Owner** filter.
- **Settings.** Five, under System > Settings > Flows > Data validation.
- **Menu bar.** Tighter spacing between 769 and 1000 px.

Unchanged: how a Flow runs, succeeds, fails and loads. Nothing is written to
PostgreSQL.

## Executed checks

| Check/case IDs | Command or procedure | Revision/environment | Result/counts/duration | Evidence |
| --- | --- | --- | --- | --- |
| V-01 to V-15, V-17 | The `python tools/check.py verify` command in the plan, with `PLAYWRIGHT_BROWSERS_PATH` pointing at links to the container's Chromium | Working tree on `a7b46e8`, committed as the branch head, Linux | PASS: 394 passed, 0 failed, 0 skipped, 12 warnings (Starlette and anyio deprecations in the test client), 89.8 s; all six syntax checks pass. 28 of the tests are the new `tests/test_flow_validation.py` | `.test-runs/20261215T062937841Z-12274-86fc8e62/result.json` |
| V-17, first run | The same command, before the fixtures were extended | Working tree on `a7b46e8` | FAIL: 394 passed, 30 errors, all in the teardown of the two real-browser files; see findings | `.test-runs/20261215T062332973Z-3225-23abfc68/result.json` |
| V-17, other pages in a real browser | `python -m pytest tests/test_auditor_browser.py tests/test_flow_list_browser.py` with a short temporary folder | The same tree | PASS: 6 passed, 45.6 s. Through the verifier these six stop before they start in this container; see findings | Console output |
| V-16, V-17 | `for f in tests/*.mjs; do node "$f"; done` | The same tree, Node 22.23 | PASS: 33 of 34 files, the new `tests/test_data_validation_page.mjs` among them. `tests/test_gemini_extension.mjs` stops on a missing `pg` package in this container and does the same on unchanged `main` | Console output |
| V-16, strength of the new page test | Each of eight safeguards removed in turn from a copy of the page script, the test run against it | The same tree | Eight of eight removals make the test fail | Console output |
| V-18 | Playwright script (outside the repository) against `uvicorn` on `127.0.0.1` with a scratch database of fictional Flows, owners and runs; each issue is produced by the real checks. Preview-only routes refuse a save and add a run | The same application files, Chromium, 1400 × 950 and 900 × 950 | PASS: 33 of 33 checks, no script errors | Console output; screenshots outside the repository |

## Unperformed or blocked in-scope checks

| IDs | Status | Reason | Next action |
| --- | --- | --- | --- |
| Full regression | NOT RUN | Final-head CI runs after this file is committed | Record the `Merge ready` run URL and head SHA in the PR before merging |

## Usability evidence

Synthetic: fictional Flow, owner, file, folder and table names; issues produced
by the real checks from fabricated run records.

| Step | Result |
| --- | --- |
| 1. Open the app | The menu entry shows 5. The page opens on **To review 5 · Wrong 1 · Closed** with five cards |
| 2. Read the first card | "Suspiciously small download"; "sell_out_W17.csv is 100 KB. The other 49 downloads in this run are 200 MB.", the first sentence marked; "ASAP sell-out by week · Ana Costa · 15 Dec, 08:40" (Dubai time) |
| 3. Click **Downloads** | From a browser that is not the Metronome computer's own session: the run's download folder path is copied and the card says so |
| 4. **Copy** on the query | The clipboard holds `SELECT COUNT(*) AS rows FROM "staging"."sell_out_raw";` and `SELECT * FROM "staging"."sell_out_raw" LIMIT 100;` |
| 5. **Run log** | Opens the run's page (200) |
| 6. **Owner** | Narrows the cards to that person's Flows; the tab counts stay for everyone; "No owner" can be picked; the choice survives a reload |
| 7. **Accept** | The card leaves; **To review 4**; "Accepted: Nothing changed since the last run · ASAP returns daily" with **Undo**; the menu count follows; **Undo** puts it back |
| 8. **Wrong** | The card moves to **Wrong**, which shows "Wrong · Ana Costa · 15 Dec, 10:20" |
| 9. **Fixed**, **Back to review** | The Wrong tab empties; one card closed, one back in the queue |
| 10. **Closed**, **Reopen** | Lists "Accepted · Ana Costa" and "Fixed · Ana Costa"; Reopen returns a card to the queue |
| 11. A save the server refuses | The card stays; "Not saved. The database is busy. Try again." beside the buttons; the buttons work again and the second try goes through |
| 12. Double click on **Accept** | One request |
| 13. A card someone else decided meanwhile | "Not saved. Ana Costa already decided this one. Reload the list." |
| 14. A run ends with a problem while the page is open | Its card is first in the list within 30 s, without a reload |
| 15. Empty queue | "Nothing to review. Each Flow run is checked when it succeeds."; the menu count is gone |
| 16. Window 900 px wide | Nothing runs off the side; the System menu opens inside the window and its entries navigate |

Window widths measured separately: the menu bar fits from 880 px. At 820 px it
runs 31 px past the edge; before this change it ran 92 px past at that width.

## Findings, limitations and retests

- The first verifier run ended with 30 errors in `tests/test_users_browser.py`
  and `tests/test_settings_sections_browser.py`. Both answer every request of
  the page from a fixed list and fail on any other; the menu count is a new
  request the page makes on every load (`GET /api/validation/count`). The
  request was added to both lists, answering zero. No assertion was changed
  or removed. Retest: 394 passed, no errors.
- `tests/test_auditor_browser.py` and `tests/test_flow_list_browser.py` cannot
  start Chromium through the verifier in this container: its per-run
  temporary folder makes a socket path longer than the browser accepts
  ("Socket path too long"). Run with a short temporary folder, all six pass.
  The cause is the container, not the change; CI runs them normally.
- Found while writing the tests and fixed before this evidence: a problem
  that repeated a third time was read as "normal for this Flow" and no longer
  updated its card; an accepted issue that got much worse stayed hidden; a
  fixed issue that returned stayed hidden. V-09 covers all three.
- The first design kept a marker in the settings table, which would have made
  Metronome rewrite every Flow's files on first use. It is kept in the
  validation tables instead.
- All evidence is synthetic. The checks have not run on the owner's real
  Flows; how many items the first pass lists there, and whether the default
  thresholds suit those Flows, is not known. The thresholds are settings.
- A run-only Python script is judged from files written under the script's
  own folder during the run. Downloads it saves elsewhere are not seen, and
  such a Flow gets a starter query only if it loads through Metronome's SQL
  step.
- The folder buttons open a folder only on the Metronome computer; elsewhere
  they copy the path. Opening was exercised with a stand-in, since this
  container has no desktop.
- **Wrong** records the decision and keeps the card; it sends no email and
  reruns nothing.

## Merge evidence

Pending: final-head CI. The PR's testing section records the `Merge ready` run
URL and the tested head SHA before the merge.
