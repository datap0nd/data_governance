# 2026-12-14: The Flows page stays current without a reload; HTML Reports schedule controls answer at once: test report

- Plan: [test-plan.md](test-plan.md)
- Change/PR: link in the PR's testing section
- Evidence cutoff (UTC): 2026-12-14 14:34
- Tested code revision: the branch head that carries this file, on `main` at
  `cbe7bec`. The verifier run, the new contract test and steps 9 to 12 of the
  walk are of the tree after the review fix below; the other Node files and
  the other walk steps are of `7a1ac97`, before it (the fix touches only how
  Run history is asked for again)
- Environment: Linux 6.18 (cloud container), Python 3.13.18 checkout-owned
  `.venv`, Node 22.23, Playwright 1.63.0 driving the container's Chromium
  (build 1243). No work PC, no network share, no real worker
- Overall finding: every planned case passes (automated, synthetic). The three
  symptoms were reproduced on unchanged `main` in the same walk and are gone
  on the changed code. The owner's own computer was not used; see limitations.

## What was asked

"HTML Reports section is a bit unresponsive when clicking on daily, or weekly,
or changing schedules for a html report. ALSO, I noticed that when adding a
flow, it creates duplicate lines, like a ghost line that then disappears on
refresh. Honestly, the whole web interaction with the flows section is kinda
iffy: we need to refresh the page to see stuff being in effect, it's like it
doesnt hold live data sometimes. For example run history is a stale extraction
instead of live runs, I need to refresh page. Focus on this (try not to break
anything, be safe with the changes)."

## Change

Only `app/static/app.js` (and its version in `index.html`):

- **HTML Reports, schedule controls.** A choice shows on the line at once with
  **Saving…**, then **Saved**. One save at a time for each report; a change
  made meanwhile is sent when the first has answered, carrying every later
  change, so the last choice is the one kept. A typed time is saved after a
  0.7 s pause and its box is never replaced while it has the focus. A refused
  save says why and the line goes back to what the server holds.
- **HTML Reports, the list.** An added report replaces a line the poll already
  brought in; a report is drawn once whatever the list holds. A list that was
  asked for before a save or an add finished is dropped. The poll makes one
  request at a time, stops while the browser tab is hidden, and no longer
  reloads every Flow every five seconds while a control has the focus. A
  redraw nobody asked for leaves the line whose dropdown or time box is in use.
- **Run history.** Asked for again each time it opens. While open, every 5 s
  the light activity snapshot moves the status and progress of the runs on
  screen; the runs are asked for again only when one was queued, started or
  ended. Only the table is replaced, and only when it would read differently,
  so the filters keep their focus. An older answer never replaces a newer one.
  **Resume** and **Retry view refresh** stay on Run history.
- **Flows list.** When a run ends or the set of Flows changes, the Flows are
  asked for again and the list is redrawn if it would read differently and no
  dropdown, menu or dialog is in use. A change being saved from the page
  (switch, owner, browser, classification) is never overwritten by an older
  answer.
- A **Remove** that was cancelled on HTML Reports no longer sends a later save
  back to that tab.

Unchanged: every endpoint and what it stores; schedules and their Dubai-time
maths; who may change a line; the 5 s activity poll of the Flows list; the
builder, which still reloads the page after a save.

## Executed checks

| Check/case IDs | Command or procedure | Revision/environment | Result/counts/duration | Evidence |
| --- | --- | --- | --- | --- |
| R-11 | The `python tools/check.py verify` command in the plan, with `PLAYWRIGHT_BROWSERS_PATH` pointing at links to the container's Chromium (see findings) | `7a1ac97` with the review fix, Linux | PASS: 237 passed, 0 failed, 0 skipped, 61.0 s; both syntax checks pass | `.test-runs/20261214T143224315Z-20111-58dbbe05/result.json` |
| R-11, before the review fix | The same command | Working tree on `cbe7bec`, committed as `7a1ac97` | PASS: 237 passed, 0 failed, 0 skipped, 60.4 s | `.test-runs/20261214T142532480Z-16872-e236bad0/result.json` |
| R-11, first run | The same command without that variable | Working tree on `cbe7bec`, Linux | PASS with skips: 217 passed, 0 failed, 20 skipped, 37.5 s. The 20 are the real-browser tests, skipped by their own rule when no browser launches | `.test-runs/20261214T142219241Z-16107-9e9b5908/result.json` |
| R-01 to R-10 | `for f in tests/*.mjs; do node "$f"; done` | Working tree on `cbe7bec`, Node 22.23 | PASS: 32 of 33 files, the new `tests/test_flows_live_state.mjs` among them. `tests/test_gemini_extension.mjs` stops on a missing `pg` package in this container and does the same on unchanged `main` | Console output |
| R-01 to R-09, strength of the new test | Each of ten fixes removed in turn from a copy of the script, the new test run against it | Working tree on `cbe7bec` | Ten of ten removals make the test fail. An eleventh, a second guard that repeats the first, changes no behaviour and is not detected | Console output |
| R-12 | Playwright script (outside the repository) against `uvicorn` on `127.0.0.1` with a scratch database of fictional Flows. Preview-only routes hold back the answer to a save after it is committed, move a run as a worker would, and change Flows as a second computer would | Working tree on `cbe7bec`, Chromium, 1500 × 950 | PASS: every step below. The only console error is the 409 of the refused save the walk asks for | Console output; screenshots outside the repository |
| R-12, comparison | The same script against unchanged `main` (`cbe7bec`), page script only | Chromium, 1500 × 950 | Reproduces the three symptoms; see the last column of the steps | Console output |

## Unperformed or blocked in-scope checks

| IDs | Status | Reason | Next action |
| --- | --- | --- | --- |
| Full regression | NOT RUN | Final-head CI runs after this file is committed | Record the `Merge ready` run URL and head SHA in the PR before merging |

## Usability evidence

Synthetic: fictional Flow and report names, simulated delay, worker and second
computer.

| Step | On the changed code | On unchanged `main` |
| --- | --- | --- |
| 1. Choose **Weekly**; the answer takes 2.5 s | After 150 ms the line shows Weekly, Monday ticked and **Saving…**; then **Saved** | After 150 ms: no weekday boxes and no note; they appear when the answer arrives |
| 2. Tick three more days within half a second | All four stay ticked; two saves reach the server one after the other; the server holds all four | The server ends with three days: Thursday is lost. The focus is lost |
| 3. Type a time part by part | One save after the pause; the box typed in is still the one on the page, with the focus; server holds 09:45 | The box is replaced while typing |
| 4. Choose **Daily**; the answer takes 6.5 s, longer than the poll | **Daily** with **Saving…** for six seconds, then **Saved**; never back to Weekly | Daily, with no note until the answer |
| 5. A save the server refuses (409) | "returns_html not saved: … Another Flow process is using this flow"; the line shows Daily again | Same message |
| 6. **After a view refreshes**, no view chosen | The view box shows; nothing is saved | Same |
| 7. Add a report; the answer takes 7 s | Lines with its name, each second: 0 0 0 0 1 1 1 1 1 1 1 | 0 0 0 0 1 1 1 2 2 2 2: the ghost line |
| 8. **Run**, then a worker takes it, then it ends | Queued and "Waiting for a worker"; Running with the worker; the pane hides, the line shows Succeeded and **Run** is back; no reload | Not compared |
| 9. Open **Run history** after a run was queued | The runs are asked for once; the queued run is listed | The runs are not asked for |
| 10. Leave it open: a worker takes the run, it fails, another Flow is queued | Running, then Failed, then the new run on top, each within about 5 s; the filter that had the focus keeps it | Not compared: the walk reads the table through a marker only the changed page has |
| 11. Filter **Status = queued**; the queued run starts | The filter keeps its value and focus; the run leaves the filtered list | Not compared |
| 12. All statuses; eleven idle seconds | Both runs with their results; no run list asked for while nothing moves | Not compared |
| 13. Flows list: another computer adds a Flow, then renames one | Each shows within about 6 s; a group opened by hand stays open | Not compared |
| 14. Pause a Flow with its switch; the answer takes 6.5 s while a run ends elsewhere | The switch stays off for the thirteen seconds watched; the server holds off | Not compared |
| 15. Open a **More** menu; a Flow is renamed elsewhere | The menu stays open and the list is not redrawn; the new name shows after the menu closes | Not compared |

## Findings, limitations and retests

- The first verifier run skipped the 20 real-browser tests: the checkout's
  Playwright looks for a Chromium build in a folder layout the container's
  newer build does not use. For the second run a folder of links to that
  build, outside the repository, was named in `PLAYWRIGHT_BROWSERS_PATH`. No
  test was changed. All 20 pass.
- An existing contract test, `tests/test_flow_activity_polling.mjs`, failed
  against the first version of the list change: it answers the activity
  request with a snapshot that lists no runs, and the new follow-up read that
  list without checking it was there, which the page then showed as
  "Reconnecting…". The follow-up now does nothing for such a snapshot. The
  test was not changed and passes.
- The automated review of the PR (`c167a25`) reported that after **Show
  more**, a run on an older page that ended kept reading as running: only the
  newest page was asked for again, and the activity snapshot no longer lists
  a run that ended. Confirmed by reading the code. Fixed: every page on screen
  is asked for again, newest first, up to ten pages. R-08 now covers a run
  that ends on the second page, and steps 9 to 12 of the walk were repeated
  and pass.
- Opening Run history at first asked for the runs twice. Found in the walk,
  fixed, and step 9 shows one request.
- The walk's check that another Flow's changed time also arrived (inside step
  14) proves nothing: the list's Schedule cell reads "Daily" without the time.
  It is not counted above.
- The delay, the worker and the second computer are simulated. The owner's
  own page, on the work PC with its network share and real workers, was not
  observed; how slow a save is there was not measured. The save itself is as
  slow as before: what changes is that the page no longer waits for it.
- The Flows list picks up a change made elsewhere when a run ends or a Flow is
  added, deleted or renamed. A schedule or owner changed on another computer
  with no run ending shows at the next of those events, or on a reload.
- A redraw that lands at the instant of a click can still take that click.
  The page now redraws only when something would read differently.

## Merge evidence

Pending: final-head CI. The PR's testing section records the `Merge ready` run
URL and the tested head SHA before the merge.
