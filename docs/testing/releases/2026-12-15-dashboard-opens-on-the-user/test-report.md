# 2026-12-15: Dashboard opens on the user's own Flows, tables and views; an Owner box shows others or All: test report

- Plan: [test-plan.md](test-plan.md)
- Change/PR: link in the PR's testing section
- Evidence cutoff (UTC): 2026-12-15 07:36
- Tested code revision: the branch head that carries this file, on `main` at
  `f2c48d3`. The browser walk and the directly-run browser tests ran on the
  first head, `0b2f8c2`; the only application change since is who owns a
  relation (`app/data_overview.py`), covered by O-01, O-02 and O-07
- Environment: Linux 6.18 (cloud container), Python 3.13.18 checkout-owned
  `.venv`, Node 22.23, Playwright driving the container's Chromium (build
  1243). No work PC, no PostgreSQL server, no real worker
- Overall finding: every planned case passes (automated, synthetic). Who owns
  what on the owner's real Flows, tables and views was not observed; see
  limitations.

## What was asked

"the dashboard section needs to default to the user, showing user's flows,
user's tables and MVs. But it should allow to filter for other users or 'All'."

## Change

- **Owner** box at the top of the dashboard. It opens on the person using the
  browser ("Ana Costa (you)"), then offers **All**, every other user and **No
  owner**. It governs the failed-Flows number, the tables and materialized
  views, the data issue cards with their tab counts, and the count beside
  **Dashboard** in the menu. The choice holds while the tab stays open; a new
  tab opens on the person again. Where nobody has been chosen on the browser,
  everything is shown.
- **What belongs to a person**: the Flows they own; the tables those Flows
  load; the materialized views built on those tables, through plain and
  materialized views alike,
  or refreshed by their Flows; and anything whose owner on the Sources page is
  their name. The table has an **Owner** column.
- A user with no table or view gets a line saying so, what "belongs" means, and
  **Show all**.
- The cards' own Owner box is removed; their counts are now the shown owner's.

Unchanged: the checks, the decisions, the super view script and the Power BI
part. Anyone can still see and decide everything.

## Executed checks

| Check/case IDs | Command or procedure | Revision/environment | Result/counts/duration | Evidence |
| --- | --- | --- | --- | --- |
| O-01 to O-04, O-07, R-01 | The `python tools/check.py verify` command in the plan, with `PLAYWRIGHT_BROWSERS_PATH` pointing at links to the container's Chromium | Working tree committed as the branch head, Linux | PASS: 80 passed, 0 failed, 0 skipped, 52.6 s; all eight syntax checks pass | `.test-runs/20261215T073459898Z-7601-dd0814a3/result.json` |
| O-01 to O-04, R-01, first head | The same command | `0b2f8c2` | PASS: 79 passed, 0 failed, 53.2 s | `.test-runs/20261215T072914013Z-1335-856be403/result.json` |
| R-01, pages with their own browser fixtures | `python -m pytest tests/test_flow_excel_ui.py tests/test_auditor_browser.py tests/test_flow_list_browser.py` with a short temporary folder | `0b2f8c2` | PASS: 12 passed, 2 deprecation warnings, 59.4 s. Through the verifier these cannot start the browser in this container (its temporary folder makes a socket path longer than the browser accepts); CI runs them normally | Console output |
| O-05, O-06, R-01 | `for f in tests/*.mjs; do node "$f"; done` | The same tree, Node 22.23 | PASS: 34 of 35 files. `tests/test_gemini_extension.mjs` stops on a missing `pg` package in this container and does the same on unchanged `main` | Console output |
| U-01 | Playwright script (outside the repository) against `uvicorn` on `127.0.0.1` with a scratch database of three fictional users, their Flows, runs, tables and views with recorded dependencies; issues come from the real checks | The application files of `0b2f8c2`, Chromium, 1440 × 1000 and 1000 × 900 | PASS: 36 of 36 checks, no script errors | Console output; screenshots outside the repository |

## Unperformed or blocked in-scope checks

| IDs | Status | Reason | Next action |
| --- | --- | --- | --- |
| Full regression | NOT RUN | Final-head CI runs after this file is committed | Record the `Merge ready` run URL and head SHA in the PR before merging |

## Usability evidence

Synthetic: fictional users (Ana Costa, Omar Haddad, Sara Nasser), Flows, tables
and views.

| Step | Result |
| --- | --- |
| 1. Open the app on a browser where nobody is chosen; then choose Ana Costa | Before: **All**, no "(you)". After: the dashboard opens again on "Ana Costa (you)". The box sits above the numbers and lists "Ana Costa (you), All, Omar Haddad, Sara Nasser, No owner" |
| 2. Her view | "1 Failed Flows in production" (hers), "2 Data issues to review", "0 Marked wrong"; her four tables and the four views built on them; her two cards; tabs "To review 2 · Wrong 0"; the menu shows 2. A view built on her and Omar's tables reads "Ana Costa, Omar Haddad" under **Owner**; the heading's tooltip says what "belongs" means |
| 3. **Omar Haddad** | "0 Failed Flows", "2 to review", "1 Marked wrong"; his three tables and the two shared views; his two cards; the menu shows 2; "Marked wrong" opens his Wrong tab with one card |
| 4. **All**, **No owner** | All: 1 / 5 / 1, twelve rows, five cards, menu 5. No owner: the one table and the one card of the Flow nobody owns |
| 5. **Sara Nasser**, who owns nothing | "No table or materialized view belongs to Sara Nasser. A table belongs to the owner of the Flow that loads it, a materialized view to the owners of the tables it reads." with **Show all**; all three numbers 0 and not red; "Nothing to review"; no menu count. **Show all** shows everything and the box reads All |
| 6. Reload; another page and back; a new tab | The choice survives the reload; on Flows the menu count is still the chosen owner's; back on the dashboard the choice holds; a new tab opens on Ana Costa again |
| 7. **Accept** a card under her name, then **Undo** | Her "to review" number, the tab count and the menu count drop to 1 and the table of that Flow is no longer marked; Undo restores them |
| 8. The cards cannot be read for a newly chosen owner | "Could not load. The database is busy." above the cards; the table and the failed Flows already show the new owner; choosing again reads the cards and clears the message |
| 9. Search and sorting | The search narrows her list only; the **Owner** column sorts |
| 10. Window 1000 px wide | Nothing runs off the side |

## Findings, limitations and retests

- Automated review of the first head found two real gaps in who owns a
  relation, both fixed with O-07: a table loaded by Flows of several owners
  got only one of them, and a materialized view that reads a table through a
  plain view got none, because plain views were left out of the dependency
  walk. Every Flow that loads a table now counts, and every scanned relation
  takes part in the walk; only tables and materialized views are listed.

- `tests/test_flow_validation.py::test_the_list_is_newest_run_first_with_counts_and_can_be_narrowed_to_one_owner`
  asserted that the counts under an owner filter were everyone's. That is the
  behaviour this change replaces on purpose, so the assertion now states the
  new rule (the counts are the shown owner's) and is extended to the menu count
  and to a malformed owner on both endpoints. Nothing else in the suite was
  changed; four tests were added to `tests/test_data_overview.py`.
- The fixture of `tests/test_users_browser.py` answers `/api/overview`; its
  answer gained the new `people` list.
- The choice is kept per browser tab on purpose, so the dashboard "defaults to
  the user" on every new visit. Someone who always wants **All** picks it once
  per tab.
- If the cards fail to load right after another owner is chosen, the cards and
  the two issue numbers still show the previous owner until the next read, under
  the "Could not load" message (step 8).
- All evidence is synthetic. Not observed: which of the owner's real Flows have
  an owner, and whether the dependency scan has recorded what each real
  materialized view reads. A view with no recorded dependency, and a table no
  production Flow loads through the SQL step, belong to nobody and appear under
  **All** and **No owner** only.
- The Power BI part of the dashboard is not narrowed by the box.

## Merge evidence

Pending: final-head CI. The PR's testing section records the `Merge ready` run
URL and the tested head SHA before the merge.
