# 2026-12-15: Dashboard opens on the user's own Flows, tables and views; an Owner box shows others or All: test plan

- Change/PR: link in the PR's testing section. Owner request: "the dashboard
  section needs to default to the user, showing user's flows, user's tables and
  MVs. But it should allow to filter for other users or 'All'."
- Code baseline: `main` at `f2c48d3`
- Related report: [test-report.md](test-report.md)
- Feature description: [docs/dashboard.md](../../../dashboard.md), section "Whose"
- Intended environments: Linux, Python 3.13 checkout-owned `.venv`, Node 22,
  Chromium; synthetic fixtures only. The browser walk runs against a local
  preview with fictional users, Flows, tables and views. No work PC, no
  PostgreSQL server and no real Flow is used.

## What changes

- An **Owner** box at the top of the dashboard governs the failed-Flows number,
  the tables and materialized views, the data issue cards and their counts. It
  opens on the person using the browser; **All**, another user or **No owner**
  can be chosen. The choice holds while the tab stays open.
- A table belongs to the owner of every Flow that loads it; a materialized view
  to the owners of the tables it is built on (through plain and materialized
  views alike) and of a Flow that refreshes it; an owner named on the Sources page counts. The table
  has an **Owner** column.
- The Owner box that sat in the cards' heading is gone. The cards' counts and
  the count beside **Dashboard** are now those of the owner shown, where they
  were everyone's.
- `/api/overview` carries `people`, each failed Flow's `owner_id` and each
  row's `owner_ids`; `/api/validation/count` takes `owner`.
- Unchanged: the checks, the decisions, the super view script, the Power BI
  part (not narrowed), and what anyone may see or decide.

## Test cases

| ID | Prerequisites and exact actions | Expected result | Evidence |
| --- | --- | --- | --- |
| O-01 | Tables loaded by Flows of two owners, by a Flow nobody owns and by a draft; views built on one, on several, through another view, and on nothing | Each table has its Flow's owner; a view has the owners of everything it reads; a draft Flow and an unowned Flow give no owner; the answer lists every user | `tests/test_data_overview.py::test_a_table_belongs_to_the_owner_of_its_flow_and_a_view_to_the_owners_of_what_it_reads` |
| O-02 | A view a production Flow refreshed and a draft Flow refreshed; a table whose owner on the Sources page is a user's name, and one whose owner is not a user | The production Flow's owner and the named user count; the draft and the unknown name do not | `::test_a_view_a_flow_refreshes_and_an_owner_named_on_the_sources_page_count_too` |
| O-07 | One table loaded by Flows of two owners and of nobody; a materialized view reading it through a plain view; a view reading an archived table whose owner is named on the Sources page | The table has both owners while the Flow column still names one Flow; the materialized view has both; the plain view is not listed; the archived table's owner passes on | `::test_every_flow_that_loads_a_table_gives_it_an_owner_and_a_plain_view_passes_owners_on` |
| O-03 | A name only the super view script returns; a failed Flow | No owner; the failed Flow carries its owner | `::test_what_only_the_script_names_has_no_owner`, `::test_failed_flows_are_production_flows_whose_last_finished_run_failed` |
| O-04 | Issues of two owners and of a Flow nobody owns; list and count asked for each owner, for nobody, for all, and with a malformed owner | The cards and all three counts are the owner's; the menu count likewise; a malformed owner is refused with 400 | `tests/test_flow_validation.py::test_the_list_is_newest_run_first_with_counts_and_can_be_narrowed_to_one_owner` |
| O-05 | The cards script: the menu count with nobody chosen on the browser, with a stored choice, with a chosen person; opening; a new owner set | Everyone's, the stored one, the person's; the cards open on the person; no second Owner box; the choice is kept for the tab | `node tests/test_data_validation_page.mjs` |
| O-06 | The dashboard script: the Owner box's options; rows, failed Flows and sorting per owner; a user with nothing; **Show all**; changing the box; a stored owner who is no longer a user; re-opening once someone says who they are | The person first, then All, the others, No owner; a shared view in both lists; the empty list says whose and offers everything; the box applies to what is loaded without a new overview request; a removed user falls back to All | `node tests/test_data_overview_page.mjs` |
| R-01 | Existing behaviour: the rest of the two suites, the Power BI dashboard endpoints, and the real-browser tests of the pages that share the menu | Unchanged | The verifier command below; `for f in tests/*.mjs; do node "$f"; done` |
| U-01 | Browser walk (steps under Usability evidence) | As described there | Console output of the walk; screenshots outside the repository |

## Automated checks

```bash
python tools/check.py verify \
  --test tests/test_flow_validation.py --test tests/test_data_overview.py \
  --test tests/test_dashboard.py --test tests/test_users_browser.py \
  --test tests/test_settings_sections_browser.py \
  --syntax app/flow_validation.py --syntax app/data_overview.py \
  --syntax app/routers/validation.py --syntax app/static/data_validation.js \
  --syntax app/static/data_overview.js --syntax app/static/app.js \
  --syntax tests/test_data_validation_page.mjs --syntax tests/test_data_overview_page.mjs
for f in tests/*.mjs; do node "$f"; done
```

The two suites cover the changed modules; the two real-browser files open the
page shell, whose fixtures list every request it makes. Final-head CI is the
full regression.

## Usability evidence

The walk covers the new control and everything it governs, with failure and
recovery: the default before and after someone is chosen on the browser; the
options; the person's numbers, rows, cards, tab counts and menu count; a shared
view; another user; All; No owner; a user with nothing and **Show all**; a
reload, another page and a new tab; a decision under one owner; the cards
failing to load for a new owner and the recovery; search and sorting inside an
owner's list; a 1000 px window.

## Acceptance and cleanup

Accepted when every case passes and final-head CI is green. After updating the
running app, reload the page once so the browser takes the new files
(`app.js?v=98`). Nothing is stored differently; the choice lives in the browser
tab. Rollback: revert the commit.
