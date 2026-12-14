# 2026-12-14: The Flows page stays current without a reload; HTML Reports schedule controls answer at once: test plan

- Change/PR: link in the PR's testing section. The owner reported three things
  on the Flows page: the HTML Reports tab is unresponsive when choosing daily or
  weekly or changing a schedule; adding one creates a duplicate "ghost" line
  that disappears on refresh; and the page has to be reloaded to see changes
  take effect, Run history in particular showing an old extraction instead of
  live runs. The owner asked for safe changes. Only the page script changes; no
  endpoint, no stored data and no Flow behaviour changes.
- Code baseline: `main` at `cbe7bec`
- Related report: [test-report.md](test-report.md)
- Intended environments: Linux, Python 3.13 checkout-owned `.venv`, Node 22,
  Chromium; synthetic fixtures only. The browser walk runs against a local
  preview with fictional Flows in which a slow network share, a worker and a
  second computer are simulated. No work PC, no portal and no real Flow is used.

## Causes, as read in the code and reproduced in the walk on unchanged `main`

1. **Schedule controls.** A choice was sent and the line waited for the answer
   before it changed: no weekday boxes, no feedback. Each save is the whole
   Flow save, which writes to the Flow folder, so on a network share the wait
   is seconds. Every change sent its own request with no order kept, so of
   several quick changes the last answer to arrive won; in the walk a ticked
   weekday was lost. A time box was replaced on every part typed.
2. **Ghost line.** A new report's save is committed before its files are
   written and the request answers. The tab's own poll sees the new Flow in
   that window and loads the list; the answer then appended the same report a
   second time. The next list load, or a page reload, removed it.
3. **Stale Run history.** The tab drew the runs loaded with the page and never
   asked again: not on opening, not while open. The Flows list patched run
   status only; a Flow added, renamed, rescheduled or deleted elsewhere showed
   only after a reload.

## Test cases

| ID | Prerequisites and exact actions | Expected result | Evidence |
| --- | --- | --- | --- |
| R-01 | Draw a line with a choice being saved: weekly with a day and a time; a view just chosen; "after a view" with no view yet; nothing pending | The line shows the choice, the day, the time and **Saving…**; nothing is preselected before a view is chosen; no note when nothing is pending | `tests/test_flows_live_state.mjs`, "A line shows the choice at once" |
| R-02 | A list holding the same report twice; read the add path | One line for each report; an added report replaces a line already there and is never appended | Same file, "A report is one line" |
| R-03 | Three changes to one line while the first save has not answered; the list replaced meanwhile; then the answers | One request in flight; the answer lands on the list as it is now; one more request carries every later change; one redraw at the end | Same file, "Saving: one request at a time" |
| R-04 | A time changed three times within the pause | One request, with the last time | Same file |
| R-05 | A save the server refuses | The reason is shown, the pending choice is dropped, the line shows what the server holds | Same file |
| R-06 | "After a view refreshes" with no view chosen, then send | Nothing is sent | Same file |
| R-07 | The tab's poll: two calls at once; a list that was asked for before a save finished; a hidden tab | One request; the older list is dropped and asked for again; nothing is asked while hidden | Same file, "The poll never puts back" |
| R-08 | Run history: two loads answered out of order; the same runs drawn twice; an activity snapshot with a run that moved; one with a run that ended and a new one; leaving the view; a refresh with two pages on screen, one holding a run that ended; a last page that is not full | Only the newest answer is drawn; an unchanged table is not replaced; status and progress move without asking for the runs; a started or ended run brings the list; the poll stops on leaving; every page on screen is asked for again and the ended run shows its result, without duplicates | Same file, "Run history" |
| R-09 | Flows list: a snapshot without runs; a run that only moves; a run that ends while a Flow was renamed and another added; a change that alters nothing visible; a dropdown, a More menu or a dialog in use; a list asked for before a save from the page answered; a save in flight | No request for the first two; one reload, the Flow keeps its object and its run fields, one redraw; no redraw when nothing reads differently; no redraw while in use, then one when free; the older list is dropped; nothing asked during a save | Same file, "The Flows list follows" |
| R-10 | Existing page contracts: activity polling, list filters and groups, HTML Reports display, save without test and the others | Unchanged | `for f in tests/*.mjs; do node "$f"; done` |
| R-11 | Existing real-browser tests of the Flows page and the pytest files that read the page script | Unchanged | The verifier command below |
| R-12 | Browser walk (steps under Usability evidence), on the changed code and, for comparison, on unchanged `main` | As described there | Console output of the walk; screenshots outside the repository |

## Automated checks

```bash
python tools/check.py verify \
  --test tests/test_dubai_time_policy.py --test tests/test_email_sending_switch.py \
  --test tests/test_flow_local_file.py --test tests/test_flow_owners_preview.py \
  --test tests/test_flow_triggers_preview.py --test tests/test_flows.py \
  --test tests/test_python_scripts_preview.py --test tests/test_users_browser.py \
  --syntax app/static/app.js --syntax tests/test_flows_live_state.mjs
for f in tests/*.mjs; do node "$f"; done
```

The pytest files are the ones that read `app/static/app.js` or drive the Flows
page in a browser. Final-head CI is the full regression.

## Usability evidence

No screen, step or decision is added or removed; the same controls answer
sooner and the same lists stay current. The one visible addition is the word
**Saving…** where **Saved** already appears. The walk covers every changed
control, including failure and recovery: each schedule choice with a slow
answer, quick repeated changes, a typed time, a refused save, "after a view"
before a view is chosen, adding a report with a slow answer, a refresh from
queue to result, Run history opened and left open while runs move, its
filters, and the Flows list while Flows change elsewhere, while a switch is
being saved, and while a menu is open.

## Acceptance and cleanup

Accepted when every case passes and final-head CI is green. After updating the
running app, reload the page once so the browser takes the new script
(`app.js?v=96`). Rollback: revert the commit; nothing is stored differently.
