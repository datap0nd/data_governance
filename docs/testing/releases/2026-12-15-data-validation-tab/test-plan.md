# 2026-12-15: Data validation tab: every succeeded Flow run is checked, suspect items wait for a person: test plan

- Change/PR: link in the PR's testing section. The owner saw a run finish and
  load although one of its 50 downloads was 50 KB and the rest 200 MB, and
  asked for a validation layer that runs "all possible checks (try to avoid
  false positives)" after Flows run, and a **Data validation** tab where
  anyone reviews each suspect item with two buttons: accept (removed from the
  queue) or wrong (needs investigation). Each item states what is believed
  wrong, links the folders and carries a starter SQL query. The list can be
  filtered by Flow owner. "Keep it light", no subtitles or unnecessary wording.
- Code baseline: `main` at `a7b46e8`
- Related report: [test-report.md](test-report.md)
- Feature description: [docs/data_validation.md](../../../data_validation.md)
- Intended environments: Linux, Python 3.13 checkout-owned `.venv`, Node 22,
  Chromium; synthetic fixtures only. The browser walk runs against a local
  preview whose fictional Flows and runs trigger each check through the real
  checking code. No work PC, no portal, no PostgreSQL server and no real Flow
  is used.

## What changes

- New: `app/flow_validation.py` (checks and queue), `app/routers/validation.py`
  (`/api/validation`), the page (`app/static/data_validation.js`, `.css`), two
  tables (`flow_validation_issues`, `flow_validation_runs`), five settings.
- `app/routers/flows.py`: a run reported as succeeded is checked after its
  transaction commits; deleting a Flow deletes its issues.
- Menu: a **Data validation** entry with the number waiting. The menu bar's
  spacing is tighter between 769 and 1000 px so the extra entry fits.
- Unchanged: how a Flow runs, succeeds, fails or loads. A check never stops a
  run, and a failure inside the checks is logged and never reaches the worker.
  Nothing is written to PostgreSQL; the starter query is text to copy.

## Test cases

| ID | Prerequisites and exact actions | Expected result | Evidence |
| --- | --- | --- | --- |
| V-01 | A run with 49 downloads of 200 MB and one of 100 KB, loading a table | One issue "Suspiciously small download"; the reason names the file, its size and the others; the file is the marked part; the downloads folder and the starter query for that table are attached | `tests/test_flow_validation.py::test_one_download_of_100_kb_among_49_of_200_mb_is_listed_with_its_reason_folder_and_query` |
| V-02 | A Flow that loads no table; schema and table names with quotes and spaces | No query; names quoted so the query is valid | `::test_a_flow_that_loads_no_table_gets_no_query_and_odd_names_are_quoted` |
| V-03 | False positives of the size check: an ordinary spread; too few files; tiny files; a file small in every run; the newest period when it always starts small | Nothing listed; the newest period is listed only when earlier runs show it at full size | `::test_an_ordinary_spread_of_sizes_is_not_listed`, `::test_too_few_files_or_tiny_files_are_not_compared`, `::test_a_file_that_is_small_in_every_run_is_not_listed`, `::test_the_latest_period_is_listed_only_when_earlier_runs_show_it_at_full_size` |
| V-04 | One file with far fewer rows; the same file also small | One issue, not two | `::test_far_fewer_rows_in_one_file_is_listed_once_and_not_twice_for_a_small_file` |
| V-05 | Two periods with identical content; tiny identical files; a repeated name | The first is listed, the others are not | `::test_two_periods_with_identical_content_are_listed_but_not_tiny_or_repeated_names` |
| V-06 | Fewer files than each recent run | Listed, naming what is missing | `::test_fewer_files_than_every_recent_run_names_what_is_missing` |
| V-07 | Half the usual rows; no rows; a Flow with a regular weekly low; more than double the largest run; no load recorded; fewer than three earlier runs | Drop and spike listed; the weekly low is not; the measure falls back to file rows, then file size; too little history lists nothing | `::test_half_the_usual_rows_or_none_is_listed_and_a_weekly_low_is_not`, `::test_more_than_double_the_largest_recent_run_is_listed`, `::test_volume_falls_back_to_file_rows_then_file_size_and_needs_three_earlier_runs` |
| V-08 | The previous run's files again, in a Flow whose content normally changes | Listed; not for a Flow that repeats, or within 12 hours | `::test_the_same_files_as_the_previous_run_are_listed_when_content_normally_changes` |
| V-09 | The same problem in a later run; an accepted issue seen again, then clearly worse; a fixed issue that returns; an open drop followed by another low run | One issue updated; accepted stays closed until worse; fixed returns as new; the low run is not taken as normal | `::test_a_later_run_that_shows_it_again_updates_the_issue_instead_of_adding_one`, `::test_an_accepted_issue_is_not_raised_again_unless_it_gets_clearly_worse`, `::test_a_drop_that_is_still_open_is_not_taken_as_normal_by_the_next_run` |
| V-10 | Draft Flow, failed run, SQL retry, remote test, a run with nothing to do, checks switched off, the same run twice; a resumed run | None checked, a run checked once; a resumed run is compared file against file only | `::test_what_is_not_checked`, `::test_a_resumed_run_is_checked_file_against_file_but_not_against_whole_runs` |
| V-11 | Thresholds changed in settings; the settings exist in the registry with code that reads them | The checks follow the settings | `::test_the_thresholds_come_from_settings`, `tests/test_settings_flows.py`, `tests/test_settings_registry.py` |
| V-12 | A worker reports a run as succeeded through the real endpoint | The issue exists when the request has answered | `::test_a_run_a_worker_reports_as_succeeded_is_checked_at_once` |
| V-13 | A script that only runs writes files under its folder; an HTML report Flow; a folder that cannot be reached | Files written during the run are compared; the other two are read without error and list nothing | `::test_a_script_that_only_runs_has_the_files_it_wrote_during_the_run_compared`, `::test_an_html_report_and_an_unreachable_folder_are_read_without_error` |
| V-14 | First start with existing runs | The newest succeeded run of each production Flow is checked once | `::test_the_first_pass_checks_the_newest_run_of_every_production_flow_once` |
| V-15 | The endpoints: list, owner filter, counts; accept, wrong, fixed, reopen; a second, different decision; a folder asked for from another computer; a Flow deleted | Newest run first, counts for everyone; who and when recorded; 409 naming who decided; the path is returned to copy and only listed folders are answered; the Flow's issues are gone | `::test_the_list_is_newest_run_first_with_counts_and_can_be_narrowed_to_one_owner`, `::test_accept_wrong_fixed_and_reopen_move_an_issue_and_record_who_decided`, `::test_a_second_decision_on_the_same_issue_is_refused_and_the_same_one_is_harmless`, `::test_another_computer_gets_the_folder_path_to_copy_and_only_listed_folders_are_answered`, `::test_deleting_a_flow_removes_its_issues` |
| V-16 | The page script: a card's content; three clicks on one button; the 30-second reload during a decision; Undo; a refused decision; an unchanged list; a hidden tab; an answer for a view already left; folder and query buttons; leaving the page | Reason with the suspect words marked and escaped, Dubai time; one request; no redraw under the click; the card is back; the card stays with the reason; no redraw; no request; the late answer is dropped; path or query copied; the reload stops | `node tests/test_data_validation_page.mjs` |
| V-17 | Existing behaviour: Flow endpoints, Python Flows, HTML report sources, parallel Flows, and the real-browser tests of the pages that share the menu | Unchanged | The verifier command below; `for f in tests/*.mjs; do node "$f"; done` |
| V-18 | Browser walk (steps under Usability evidence) | As described there | Console output of the walk; screenshots outside the repository |

## Automated checks

```bash
python tools/check.py verify \
  --test tests/test_flow_validation.py --test tests/test_settings_flows.py \
  --test tests/test_settings_registry.py --test tests/test_flows.py \
  --test tests/test_flow_python.py --test tests/test_html_report_sources.py \
  --test tests/test_flow_parallel.py --test tests/test_users_browser.py \
  --test tests/test_settings_sections_browser.py \
  --syntax app/flow_validation.py --syntax app/routers/validation.py \
  --syntax app/routers/flows.py --syntax app/static/data_validation.js \
  --syntax app/static/app.js --syntax tests/test_data_validation_page.mjs
for f in tests/*.mjs; do node "$f"; done
```

The pytest files cover the new module, the settings it declares, the endpoint
it hooks into, the Flow kinds it reads differently, and the two real-browser
files whose fixtures list every request the page shell makes. Final-head CI is
the full regression.

## Usability evidence

A new page, so the walk covers every control on it, with failure and recovery:
the menu count; a card's reason, mark, Flow, owner and time; a folder link; the
query's Copy; the run log link; the owner filter and its memory; Accept with
Undo; Wrong, Fixed, Back to review; Closed and Reopen; a refused save and the
retry; a double click; a decision someone else already took; an issue that
arrives while the page is open; the empty queue; a 900 px window.

## Acceptance and cleanup

Accepted when every case passes and final-head CI is green. After updating the
running app, reload the page once so the browser takes the new files
(`app.js?v=97`). The two tables are created on start. Rollback: revert the
commit; the two tables stay unused and nothing else is stored differently.
