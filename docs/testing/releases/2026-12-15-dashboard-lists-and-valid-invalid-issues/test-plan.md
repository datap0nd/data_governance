# 2026-12-15: Dashboard lists that open with red counts; data issues decided as valid, invalid or fixed: test plan

- Change/PR: link in the PR's testing section. Owner request: a conversation
  between the owner and their manager about the dashboard, summarised under
  "What was asked" in the report.
- Code baseline: `main` at `87a97ca`
- Related report: [test-report.md](test-report.md)
- Feature descriptions: [docs/dashboard.md](../../../dashboard.md) and
  [docs/data_validation.md](../../../data_validation.md), section "The cards"
- Intended environments: Linux, Python 3.13 checkout-owned `.venv`, Node 22,
  Chromium; synthetic fixtures only. The browser walk runs against a local
  preview with fictional users, Flows, runs, tables, views and HTML reports. No
  work PC, no PostgreSQL server and no real Flow is used.

## What changes

- **Cards.** **Wrong** and **Accept** become **Invalid issue** (the check was
  wrong) and **Valid issue** (the data is wrong). Invalid asks why and needs a
  few words. A valid issue sits in **To fix** with its folders, run log and
  query; **Fixed** asks how and is taken only when the checks have looked at a
  later run of the Flow than the one that showed the issue. Tabs: To review, To fix,
  Fixed, Invalid. The Invalid tab copies every invalid detection with its
  reason as text.
- **Dashboard lists.** One table becomes three lists that open and close, HTML
  reports, Materialized views and Tables, each heading with its row count and
  in red how many rows need attention. A row names why: a Flow behind it
  failed, has issues to review, or has valid issues still to fix. HTML reports
  are new on the dashboard, with last published and data up to.
- **Numbers.** The third is "Fixed in the last 24 hours". The failed-Flows
  number, and "Flow failed" on a row, open Flows with **Last run** set to
  **Failed** for the owner shown.
- **API.** `POST /api/validation/issues/{id}/decision` takes `valid`,
  `invalid`, `fixed`, `reopen` and a `comment`; the list views are `open`,
  `wrong`, `fixed`, `invalid`; counts gain `fixed`, `invalid`,
  `fixed_recently` and lose `closed`. `/api/overview` gains `reports` and an
  `attention` list on every row. Two columns are added to
  `flow_validation_issues`: `comment`, `fixed_run_id`.
- Unchanged: what the checks look for and when they run, who owns what, the
  super view script, the Power BI part, and that anyone may decide any card.

## Test cases

| ID | Prerequisites and exact actions | Expected result | Evidence |
| --- | --- | --- | --- |
| D-01 | Three open issues: one invalid with a comment typed over two lines, one valid; the four views; reopen the invalid one | Each lands in its view with who and when; the comment is kept as one tidy line; the counts follow; reopen clears who, when and the comment | `tests/test_flow_validation.py::test_valid_invalid_fixed_and_reopen_move_an_issue_and_record_who_decided` |
| D-02 | Invalid with no comment, an empty one, blanks and two characters; Fixed with none; a comment over 1,000 characters; the old decision name `accept` | Refused with 400 and what to write, nothing decided; the long comment and the old name are rejected by the request model | `::test_an_invalid_issue_and_a_fix_each_need_a_few_words` |
| D-03 | A valid issue; Fixed at once; a rerun that shows it again; then, each followed by Fixed: a failed run, a clean remote test, SQL retry, view-refresh retry, resumed run and run with nothing new, a clean run not yet checked, and the checks switched off; a clean checked rerun; Fixed; then its decision dated two weeks back | Refused every time before the clean checked rerun, naming the run it waits on (the newer one after the rerun) or, with the checks off, where to switch them on; taken after the clean checked run, recording that run; counted as fixed recently, and no longer once it is older than a day | `::test_fixed_is_taken_only_once_the_flow_has_run_again_without_showing_it` |
| D-04 | One owner's issue fixed; the count asked for that owner, another owner and everyone | `fixed_recently` is 1, 0 and 1 | `::test_fixed_in_the_last_day_is_counted_for_the_owner_shown` |
| D-05 | The earlier decision rules with the new words: an invalid issue stays quiet unless clearly worse; a fixed one that returns is a new card; a second decision is refused; the owner filter | As before | The rest of `tests/test_flow_validation.py` |
| L-01 | Two tables with Flows (one with an issue to review, one failed), views built on them directly, through a plain view and on both; then valid, then fixed | Each row lists the Flows behind it with the reason and whose Flow it is; "review" becomes "fix"; fixed and a succeeded run clear every row | `tests/test_data_overview.py::test_a_table_and_every_view_built_on_it_say_which_flow_behind_them_needs_someone` |
| L-02 | HTML reports: one reading a view and a table, one whose last refresh failed, one never published that reads nothing, one archived | Last published (a failed refresh publishes nothing), the earliest data up to among what it reads, its Flow's owner, the Flow behind the view it reads; the failed refresh is its reason and is marked as a report refresh, in the reason and among the failed Flows; the unpublished one has no dates and no reasons; the archived one is not listed | `::test_an_html_report_shows_its_last_publish_how_far_its_data_goes_and_what_behind_it_needs_someone` |
| P-01 | The cards script: the two buttons; the question for Invalid; too few words; typing while the list is read again; a failed save; Cancel; an issue arriving while a comment is open, then Cancel; a card decided elsewhere; Fixed refused by the server; the Invalid tab's copy | One request per decision; nothing sent without words; the words survive a redraw and a failed save; what arrived meanwhile is drawn at the next read after Cancel; the refusal is shown on the card; the copied text names check, Flow, run, detection and reason | `node tests/test_data_validation_page.mjs` |
| P-02 | The dashboard script: the three numbers; rows and reasons; the three headings with counts per owner; closed by default, opened and remembered; search; empty lists; reasons and numbers leading on; reading again after a decision; keyboard focus | As described in the dashboard document | `node tests/test_data_overview_page.mjs` |
| P-03 | The Flows list: the hand-over from the dashboard for everyone, one person and nobody; the hand-over for a failed report refresh | Last run is Failed, the user is set, other filters are cleared, the list says it is filtered and offers Clear filters; for a report refresh the HTML Reports tab is asked for and the list's filters are left alone | `node tests/test_flow_list_filters.mjs` |
| R-01 | Existing behaviour: the rest of the suites above, the Power BI dashboard endpoints, HTML reports, and the real-browser tests of the pages that share the menu and `app.js` | Unchanged | The verifier command below; the three browser files run directly; `for f in tests/*.mjs; do node "$f"; done` |
| U-01 | Browser walk (steps under Usability evidence in the report) | As described there | Console output of the walk; screenshots outside the repository |

## Automated checks

```bash
python tools/check.py verify \
  --test tests/test_flow_validation.py --test tests/test_data_overview.py \
  --test tests/test_dashboard.py --test tests/test_html_reports.py \
  --test tests/test_users_browser.py --test tests/test_settings_sections_browser.py \
  --syntax app/flow_validation.py --syntax app/data_overview.py \
  --syntax app/routers/validation.py --syntax app/database.py \
  --syntax app/static/data_validation.js --syntax app/static/data_overview.js \
  --syntax app/static/app.js --syntax tests/test_data_validation_page.mjs \
  --syntax tests/test_data_overview_page.mjs --syntax tests/test_flow_list_filters.mjs
python -m pytest tests/test_flow_excel_ui.py tests/test_auditor_browser.py tests/test_flow_list_browser.py
for f in tests/*.mjs; do node "$f"; done
```

The two suites cover the changed modules; the real-browser files load the page
shell and the Flows page that `app.js` serves. Final-head CI is the full
regression.

## Acceptance and cleanup

Accepted when every case passes and final-head CI is green. After updating the
running app, reload the page once so the browser takes the new files
(`app.js?v=99`). The database gains two columns on start; issues already
accepted appear under **Invalid** without a comment, and issues already marked
wrong appear under **To fix**. Rollback: revert the commit; the two columns are
then unused.
