# 2026-12-08: HTML reports: live progress on the tab, a local folder for the copies, shallow pulls: test plan

- Change/PR: link in the PR's testing section. Follow-up to the HTML Reports
  tab. (1) The tab shows **Reports refreshing now** at its top, with the worker,
  steps and current stage updated in place, as the Flows list does. (2) A new
  setting keeps each report's repository copy on a local disk of the worker
  instead of inside the Flow folder; a second setting deletes the copy after
  each run. (3) Pulls are shallow. (4) A removed report can be added again.
- Code baseline: `main` at `1f101a3`
- Related report: [test-report.md](test-report.md)
- Intended environments: Linux, Python 3.13 checkout-owned `.venv`, Node 22,
  Git 2.43, Chromium; synthetic fixtures only. Repositories are local bare Git
  repositories created by the tests. No GitHub server, no Windows worker, no
  network share and no production Flow is used.

## Why

On the work PC the Flows root is a network path. A report's script started
`npm` through `cmd.exe`, which does not accept a network working folder, ran
from `C:\Windows` and failed. The pull before it took about four minutes
because the repository's whole history was fetched. Both were reported by the
owner from a real run; neither can be reproduced in this environment.

## Test cases

| ID | Prerequisites and exact actions | Expected result | Evidence |
| --- | --- | --- | --- |
| L-01 | Read the defaults; save the local folder as a UNC path (both slash forms), a relative path, a path with braces, a path under a file; then a good path with spaces around it; clear it; change either setting as a colleague | Defaults are empty and off; each bad value is refused with its reason, the UNC one naming cmd.exe; the good one is trimmed and created; only the host PC changes them; the tab is told the script name only | `test_the_local_folder_is_a_writable_folder_on_a_local_disk` |
| L-02 | Queue a run with no setting; with only delete on; with a local folder and delete on; with delete off; with the folder cleared; build a command from a UNC value | Arguments unchanged by default and with delete alone; `<local>/<report>` plus `--local-root` (and `--delete-after`) when set; back to the Flow folder when cleared; a UNC value stops the run | `test_the_copy_lives_in_the_local_folder_only_when_one_is_set` |
| L-03 | Remove a report whose folder holds files, add the same repository again | A new folder named with the Flow number; the earlier folder untouched | `test_a_removed_report_can_be_added_again` |
| L-04 | Run twice against a `file://` repository with four commits | The copy is shallow after both runs and holds one fetched commit plus the script's own; both pushes arrive | `test_the_copy_holds_only_the_newest_commit` |
| L-05 | Rename the default branch upstream between two runs | The second run follows the new branch and pushes to it | `test_a_renamed_default_branch_is_followed` |
| L-06 | Run with `--local-root`; run without | "Using local copy at ..." both times; "Kept the local copy ..." only with a local folder | `test_a_local_folder_holds_the_copy_and_the_console_names_it` |
| L-07 | `--delete-after` on a succeeding and on a failing script, with a neighbour folder present | The copy is gone both times, the exit code is the script's, the neighbour and the local folder stay | `test_delete_after_removes_only_this_reports_copy_on_success_and_failure` |
| L-08 | A folder not directly inside the local folder; delete a copy elsewhere, the local folder itself, a plain folder, then a real copy inside | Refused before anything runs; only the real copy inside is deleted | `test_nothing_outside_the_local_folder_is_ever_deleted` |
| L-09 | Point a second repository at a report folder that holds another repository's copy | Exit 2, nothing run, the first copy kept | `test_two_reports_cannot_share_one_local_folder` |
| L-10 | Existing runner behaviour: clone and push, leftovers discarded, exit code, missing script, foreign folder, missing repository, token header and masking, inherited sign-in | Unchanged | The remaining tests of `tests/test_html_report_runner.py` |
| L-11 | Tab contract in Node: active HTML runs only; pane markup with worker count, progress, Live log and Stop; hidden when idle; the line shows the stage | As asserted | `node tests/test_html_reports_display.mjs` |
| L-12 | Browser walk of the pane (steps under Usability evidence) | As described there | Console output of the walk; one screenshot outside the repository |

## Automated checks

```bash
python tools/check.py verify \
  --test tests/test_html_reports.py --test tests/test_html_report_runner.py \
  --test tests/test_settings_flows.py --test tests/test_settings_registry.py \
  --test tests/test_flow_python.py --test tests/test_flows.py \
  --syntax app/html_reports.py --syntax app/html_report_runner.py \
  --syntax app/routers/flows.py --syntax app/settings_catalog_flows.py
for f in tests/*.mjs; do node "$f"; done
```

Final-head CI is the full regression.

## Usability evidence

The owner asked for live updates "same as flows on the top with a worker,
instead of forcing to run history". The pane reuses the Flows list's own
progress block. The walk covers: hidden when idle; Run; queued; a worker
picking it up; a stage change patched in place; a lost and recovered
connection; Stop.

## Acceptance and cleanup

Accepted when every case passes and final-head CI is green. On the work PC
after updating: set **Local folder for report copies** (for example
`D:\MetronomeHtml`) and run the report again. Rollback: clear the setting, or
revert; copies in the local folder are inert and can be deleted by a person.
