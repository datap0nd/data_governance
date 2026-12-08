# 2026-12-08: HTML Reports tab; Metronome pulls, the repository's script does the rest: test plan

- Change/PR: link in the PR's testing section. **Flows > HTML Reports** lists
  one line per report repository, added by pasting its link. Each line chooses
  when it refreshes: manually, daily, weekly, or after a chosen materialized
  view is refreshed by Metronome. A refresh pulls Metronome's copy of the
  repository with the owner's GitHub token, then runs the repository's
  `refresh_and_deploy.py` (name set in **Settings > Flows > HTML reports**),
  which reads, builds, commits and pushes. The separate controller, its six
  settings, dry run and live modes and the HTML builder are removed.
- Code baseline: `main` at `11b77a7`
- Related report: [test-report.md](test-report.md)
- Intended environments: Linux, Python 3.13 checkout-owned `.venv`, Node 22,
  Git 2.43, Chromium; synthetic fixtures only. Repositories are local bare Git
  repositories created by the tests, tokens and people are fictional, and no
  GitHub server, PostgreSQL server or Windows desktop session is contacted.

## Prerequisites and test data

Each Python test builds its own SQLite database, settings file and Flows root.
`tests/test_html_report_runner.py` creates a bare repository in a temporary
folder and runs the real runner against it with the real `git`. The browser
walk uses a scratch app instance on `127.0.0.1` with two invented people: Ana
(token saved) and Omar (none).

## Test cases

| ID | Prerequisites and exact actions | Expected result | Evidence |
| --- | --- | --- | --- |
| H-01 | Save the script-name setting as a plain name, a path, a name with spaces, a non-`.py` name; as a colleague | Only one plain `.py` file name is accepted; only the host PC changes it | `test_the_script_name_is_one_plain_file_name`, `test_only_the_host_pc_changes_the_script_name` |
| H-02 | Start on a database holding the six controller settings | They are deleted; other settings stay | `test_the_settings_of_the_removed_controller_are_deleted_on_start` |
| H-03 | Save reports with a good link, a `.git` link, a link with credentials, braces, no owner/name path, a legacy block with `mode`, a block without a link | The name comes from the link; unusable links are refused; `mode` is dropped; a saved block without a link is unusable and never runs | `test_a_report_is_its_repository_link` |
| H-04 | Save a report while sending a script path, arguments and a Python path from the client | The saved command is Metronome's runner with server-built, individually quoted arguments | `test_the_browser_never_chooses_the_command`, `test_every_argument_survives_as_one_value` |
| H-05 | Add a report with no owner, and as a person without a token; remove the owner's token and queue; run the schedule | Refused with the reason; a scheduled run records it; no other person's token is used | `test_a_report_needs_an_owner_with_a_saved_token`, `test_a_run_stops_when_the_owner_token_is_gone` |
| H-06 | A colleague edits another person's report, then runs it | Edit refused, run allowed | `test_only_the_owner_or_host_edits_and_anyone_may_run` |
| H-07 | Change the script name between two runs; queue a damaged report; request a remote test | Each run uses the current setting; a damaged report answers 409; an HTML report has no remote test | `test_each_run_rebuilds_the_command_and_fails_closed`, `test_an_html_report_has_no_remote_test` |
| H-08 | Queue the same report twice | The second is refused while the first is queued or running | `test_one_refresh_per_report_at_a_time` |
| H-09 | Refresh a view two reports wait for, one already running, one paused, one for another view | Only the idle, active report for that view is queued, with trigger `view`; the skipped one records why; the refresh itself succeeds | `test_a_refreshed_view_queues_the_reports_waiting_for_it` |
| H-10 | Refresh a view whose report's owner has no token | Nothing is queued and the line says why | `test_a_view_refresh_never_runs_a_report_without_its_owner_token` |
| H-11 | A Flow's SQL step reports the same refreshed view in several progress posts | The waiting report is queued once | `test_a_flow_view_refresh_reports_each_view_once` |
| H-12 | First run against an empty folder with a script that commits and pushes | Clone, script runs in the repository, the push reaches the bare repository, exit 0, both stages reported | `test_a_first_run_clones_then_the_script_pushes` |
| H-13 | Leave a local commit, a modified file and an untracked file; push a new commit upstream; run again | The copy equals upstream; all three leftovers are gone | `test_a_later_run_discards_what_an_earlier_run_left_behind` |
| H-14 | Script exits 7 | The runner exits 7 and the run stage is `failed` | `test_the_scripts_exit_code_is_the_result` |
| H-15 | Repository without the script; folder holding unrelated files; repository that does not exist | Exit 2, nothing is run, unrelated files untouched, the reason on stderr | `test_a_repository_without_the_script_runs_nothing`, `test_a_folder_that_is_not_the_repository_is_left_alone`, `test_a_missing_repository_fails_before_anything_runs` |
| H-16 | Build the Git environment for an https repository with and without a token | The header is scoped to that host, saved sign-ins are disabled, prompts are off, no token means a refusal; the token is masked in output | `test_git_signs_in_with_the_owners_token_for_that_host_only` |
| H-17 | Script prints its Git environment and commits without a configured author | It inherits the sign-in variables and commits as `Metronome` | `test_the_script_inherits_the_sign_in_and_gets_a_commit_author` |
| H-18 | Stage parsing, timeline, history line, Reports entry, Power BI sync isolation (existing behaviour, tests kept) | Unchanged apart from wording without dry run or live | The remaining tests of `tests/test_html_reports.py` |
| H-19 | Tab contract in Node: payload for each schedule choice, add blockers, row rendering for owner and non-owner, run log section | As asserted | `node tests/test_html_reports_display.mjs` |
| H-20 | Browser walk of the real tab (steps under Usability evidence) | As described there | Console output of the walk; screenshots outside the repository |
| H-21 | Neighbours: Users tokens, Python Flow preview, Flow settings, view refresh, pipelines, ownership | Pass unchanged | Suites named in the command below |

## Automated checks

```bash
python tools/check.py verify \
  --test tests/test_html_reports.py --test tests/test_html_report_runner.py \
  --test tests/test_user_github_tokens.py --test tests/test_python_scripts_preview.py \
  --test tests/test_settings_flows.py --test tests/test_settings_registry.py \
  --test tests/test_flow_sql_view_refresh.py --test tests/test_view_refresh.py \
  --test tests/test_pipelines.py --test tests/test_flow_python.py --test tests/test_flow_ownership.py \
  --syntax app/html_reports.py --syntax app/html_report_runner.py --syntax app/routers/flows.py \
  --syntax app/routers/materialized_views.py --syntax app/routers/pipelines.py --syntax app/routers/lineage.py \
  --syntax app/settings_catalog_flows.py --syntax app/database.py --syntax app/github_tokens.py --syntax app/main.py
for f in tests/*.mjs; do node "$f"; done
```

Final-head CI is the full regression.

## Usability evidence

The journey was agreed with the owner on the clickable fake-data preview
`docs/previews/html-report-git-refresh.html`, then changed at the owner's
request before implementation: the script, not Metronome, commits and pushes,
and the Test button is gone. The preview is updated to match. The walk on the
real tab covers: no person chosen; a person without a token; a bad link (entry
kept); add; duplicate; daily, weekly and view choices with their saved
feedback; a view list that is empty; Run cancelled and confirmed; Stop; Run
history; the **HTML report** card under **Create flow**; Remove.

## Acceptance and cleanup

Accepted when every case above passes and final-head CI is green. The tests
leave nothing behind. On the real installation after updating: each existing
HTML report needs `refresh_and_deploy.py` in its repository and a saved token
for its owner before its next run; until then its runs fail with the reason.
Rollback: pause every HTML report first, then revert; the removed controller
settings would have to be entered again (see `docs/html_reports.md`).
