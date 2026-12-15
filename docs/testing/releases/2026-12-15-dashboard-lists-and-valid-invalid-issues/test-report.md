# 2026-12-15: Dashboard lists that open with red counts; data issues decided as valid, invalid or fixed: test report

- Plan: [test-plan.md](test-plan.md)
- Change/PR: link in the PR's testing section
- Evidence cutoff (UTC): 2026-12-15 08:20
- Tested code revision: the branch head that carries this file, on `main` at
  `87a97ca`. The first head, `df3fa17`, was tested the same way before the
  automated review; the rows below are the reruns after its three findings were
  fixed
- Environment: Linux 6.18 (cloud container), Python 3.13.18 checkout-owned
  `.venv`, Node 22.23, Playwright driving the container's Chromium. No work PC,
  no PostgreSQL server, no real worker
- Overall finding: every planned case passes (automated, synthetic). The page
  was not shown to the owner before the merge, and nothing was observed on the
  owner's real Flows, tables or reports; see limitations.

## What was asked

The owner and their manager talked through a screenshot of the dashboard. Taken
from that conversation:

1. The failed-Flows number should lead to Flows with the last run filtered to
   failed, not to a separate section.
2. The third number should be how many issues were fixed in the last 24 hours,
   not "marked wrong, not fixed".
3. "Wrong and accept are not good buttons": classify each detection as a
   **valid issue** (needs fixing) or an **invalid issue** (picked up wrongly),
   and make a short comment mandatory on invalid, so the bad detections can be
   reviewed and fed back to improve the checks.
4. A valid issue stays usable for the investigation, then is flagged **fixed**
   with "how did you fix it", with a sense check so that Fixed is not a way to
   clear the list.
5. Reports, materialized views and tables as sections that expand and collapse,
   each with a number in red for what needs attention; opening a report shows
   which Flow failed or which data issue is behind it, and its data up to.
6. Checks during the night on the tables themselves, using the super view. The
   conversation does not settle what those would check. Not built; see
   limitations.

## Change

- **Cards**: **Invalid issue** on the left, **Valid issue** on the right.
  Invalid asks "Why is this not an issue?" and Fixed asks "How did you fix
  it?"; neither is saved without at least five characters. Tabs **To review**,
  **To fix**, **Fixed**, **Invalid**. Fixed and Invalid cards show who, when and
  the words; a fixed card also links the run that came out clean.
- **The sense check on Fixed**: it is refused until the checks have looked at
  a later run of the Flow than the last one that showed the issue. Every run is
  checked as it ends, so a rerun that still shows the issue moves the card to
  that run and Fixed keeps being refused; a clean rerun lets it through. Runs
  the checks pass over (failed, SQL or view-refresh retry, nothing new, remote
  test, resumed, or still being read) do not count. The refusal names the run
  it is waiting on.
- **Invalid tab**: **Copy all with comments** puts every invalid detection shown
  on the clipboard as text (check, Flow, run, what was detected, why a person
  disagreed).
- **Lists**: HTML reports, Materialized views and Tables, each under a heading
  that opens and closes, closed on a first visit and remembered per browser.
  The heading shows the row count for the owner shown and "N need attention"
  with the number in red. A row names each reason with its Flow: **Flow
  failed**, **N data issues to review**, **N data issues to fix**, for the Flow
  that loads the table and for every Flow behind what a view or report reads.
  A reason is a link: to Flows on the failed ones, or to the cards.
- **HTML reports** are listed with last published, data up to (the earliest
  among what the report reads), what it reads, its Flow and owner.
- **Numbers**: "Failed Flows in production", "Data issues to review", "Fixed in
  the last 24 hours". The first opens Flows with **Last run: Failed** and the
  **User** shown on the dashboard, other filters cleared. A failed report
  refresh is not in that list, so its "Flow failed" opens **Flows > HTML
  Reports**, and so does the number when report refreshes are all that failed.

Stored statuses are unchanged (`wrong` is a valid issue still to fix,
`accepted` an invalid one), so issues decided before this change keep their
place.

## Executed checks

| Check/case IDs | Command or procedure | Revision/environment | Result/counts/duration | Evidence |
| --- | --- | --- | --- | --- |
| D-01 to D-05, L-01, L-02, R-01 | The `python tools/check.py verify` command in the plan, with `PLAYWRIGHT_BROWSERS_PATH` pointing at links to the container's Chromium | Branch head, Linux | PASS: 132 passed, 0 failed, 0 skipped, 53.2 s; all ten syntax checks pass | `.test-runs/20261215T081337766Z-19774-30c3f02f/result.json` |
| R-01, pages with their own browser fixtures | `python -m pytest tests/test_flow_excel_ui.py tests/test_auditor_browser.py tests/test_flow_list_browser.py` with a short temporary folder | Branch head | PASS: 12 passed, 2 deprecation warnings. Through the verifier these cannot start the browser in this container (its temporary folder makes a socket path longer than the browser accepts); CI runs them normally | Console output |
| P-01 to P-03, R-01 | `for f in tests/*.mjs; do node "$f"; done` | Branch head, Node 22.23 | PASS: 34 of 35 files. `tests/test_gemini_extension.mjs` stops on a missing `pg` package in this container and does the same on unchanged `main` | Console output |
| U-01 | Playwright script (outside the repository) against `uvicorn` on `127.0.0.1` with a scratch database of three fictional users, their Flows, runs, tables, views with recorded dependencies and five HTML reports; issues come from the real checks; a stand-in answers for the super view script | Application files of the branch head, Chromium, 1440 × 1000 and 1024 × 800 | PASS: 48 of 48 checks, no script errors | Console output; screenshots outside the repository |

## Unperformed or blocked in-scope checks

| IDs | Status | Reason | Next action |
| --- | --- | --- | --- |
| Full regression | NOT RUN | Final-head CI runs after this file is committed | Record the `Merge ready` run URL and head SHA in the PR before merging |
| Owner review of the changed page before merge | NOT RUN | The owner said to keep going; the page is merged for them to try on `main` | Owner looks at it after updating; changes follow as a new PR |

## Usability evidence

Synthetic: fictional users (Ana Costa, Omar Haddad, Sara Nasser), Flows,
tables, views and reports.

| Step | Result |
| --- | --- |
| 1. Open as Ana Costa | "2 Failed Flows in production · 2 Data issues to review · 0 Fixed in the last 24 hours". Three closed headings: "HTML reports 2 · 2 need attention", "Materialized views 4 · 4 need attention", "Tables 4 · 3 need attention"; the number is a red pill with the words beside it; no rows drawn |
| 2. Open HTML reports, then Tables; reload; keyboard | A report row shows what it reads, last published, data up to, its Flow, owner and "1 data issue to review · ASAP sell-out by week"; a report whose refresh failed lists "Flow failed · Price watch" first. Both lists are open again after a reload. Enter on a heading opens and closes it and the heading keeps the focus |
| 3. Click the failed-Flows number | Flows opens with **Last run: Failed** and **User: Ana Costa**; the failed Flow is in view with its source open; **Clear filters** is offered |
| 4. Click "Flow failed · GSCM customer master" on a table row; then "Flow failed · Price watch" on a report | The same place for the table's Flow. For the report, **Flows > HTML Reports** opens, where Price watch is listed |
| 5. **Invalid issue** | Asks "Why is this not an issue?" with the box focused. Saving with nothing written: "Say in a few words why this is not an issue." **Cancel** puts the two buttons back. A save the server fails: "Not saved. The database is busy. Try again." with the words still in the box. Saved: the card leaves, **Undo** is offered, "to review" drops to 1 and the reason leaves the rows |
| 6. **Invalid** tab | The card reads "Invalid issue · Ana Costa · time" with the words under it. **Copy all with comments** copies two detections, each as three lines: title, Flow, check and run; "Detected: …"; "Why invalid: … (who, when)" |
| 7. **Valid issue**, then **Fixed** | The card moves to **To fix** with its folders, run log and query; the rows now say "1 data issue to fix"; the menu count is gone. **Fixed** asks "How did you fix it?"; saving is refused with "No run of this Flow has been checked since run 1, which shows this. Run the Flow again, then mark it fixed." and the words stay. After a clean run of the Flow the same save is taken: "1 Fixed in the last 24 hours", the table row is clean, and the third number opens **Fixed**, where the card shows how and "clean in run 29" |
| 8. A reason that belongs to another person's Flow; other owners | From Ana's view, a reason on Omar's Flow changes the Owner box to **All** and shows the card. As Omar, "1 data issue to fix · NASCA shipments" opens his **To fix** tab. Sara has one clean report; her empty Tables list says "None of these belong to Sara Nasser." with **Show all**, which works |
| 9. Search | "stock" opens all three lists on the one match each; a search with no match shows three headings with 0 and nothing open |
| 10. Window 1024 px wide, lists open | Nothing runs off the side |

## Findings, limitations and retests

- **Automated review of the first head: three findings, all real, all fixed
  with a test.** (1) Fixed accepted any later successful run, including ones
  the checks pass over (an SQL or view-refresh retry, a run with nothing new)
  or have not finished reading, so an issue could be closed as "clean" without
  its data being looked at again. It now needs a later run the checks recorded,
  and a resumed run does not count either (D-03). (2) Cancelling a comment
  recorded the latest list as drawn although only one card had been redrawn, so
  an issue that arrived while the comment was open stayed hidden until the data
  changed again. Cancel now leaves that record alone and the next read draws it
  (P-01; the new assertion fails without the fix). (3) "Flow failed" on an HTML
  report, and the number when only report refreshes had failed, opened the
  Flows list, which does not hold report refreshes. They now open **Flows >
  HTML Reports** (L-02, P-02, P-03, walk step 4).
- **Assertions changed on purpose.** The decisions `accept` and `wrong` and the
  count `closed` no longer exist, so the tests that used them now use `invalid`
  (with a comment), `valid`, and the counts `fixed`, `invalid` and
  `fixed_recently`: in `tests/test_flow_validation.py` the decision test (now
  `test_valid_invalid_fixed_and_reopen_…`), the second-decision test, the
  owner-filter counts, and the "fixed, and it happened again" test, which now
  runs the Flow clean before marking fixed because Fixed requires it. The two
  page tests were rewritten for the new page: every behaviour that remains is
  still asserted; the assertions on the removed type filter and on the single
  table went with them. Nothing was skipped or deleted to get a pass.
- The fixture of `tests/test_users_browser.py` answers `/api/overview` and
  `/api/validation/issues`; its answers gained `reports` and the new counts.
- **Not built: checks during the night on the tables themselves.** The
  conversation raises it and does not say what such a check would compare.
  Today every check runs when a Flow run ends, on that run's files and row
  counts; nothing looks inside a table.
- **Fixed looks at Flow runs, not at the table.** It needs a later checked run
  that no longer shows the issue. A fix made by hand in SQL without
  rerunning the Flow cannot be marked fixed; the card stays in To fix until the
  Flow runs again.
- The failed-Flows number counts every production Flow, HTML report refreshes
  included. When ordinary Flows and report refreshes have both failed, the
  number opens the Flows list, which holds only the ordinary ones; the failed
  report refreshes are under **Flows > HTML Reports** and on the dashboard's
  HTML reports list, each with its own link there. A Flow that is running again at that moment is not in the filtered list
  until it finishes.
- A report's data up to needs the super view script to name the tables or views
  the report reads; otherwise it reads **Not known**.
- The owner did not see the changed page before the merge.
- All evidence is synthetic. Not observed: the owner's real HTML reports and
  what the scans recorded as their sources.

## Merge evidence

Pending: final-head CI. The PR's testing section records the `Merge ready` run
URL and the tested head SHA before the merge.
