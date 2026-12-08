# 2026-12-08: HTML reports: live progress on the tab, a local folder for the copies, shallow pulls: test report

- Plan: [test-plan.md](test-plan.md)
- Change/PR: link in the PR's testing section
- Evidence cutoff (UTC): 2026-12-08 14:05
- Tested code revision: the commit that adds this package, on `main` at
  `1f101a3` (tested as the working tree before commit)
- Environment: Linux 6.18 (cloud container), Python 3.13.18 checkout-owned
  `.venv`, Node 22.23, Git 2.43.0, Playwright 1.63.0 driving the container's
  Chromium. No Windows, no network share, no GitHub server
- Overall finding: every planned case passes (automated, synthetic). The
  Windows failure this change answers was not reproduced here; see limitations.

## What was asked

Two things from the owner after the first real runs. Live updates on the HTML
Reports tab "same as flows on the top with a worker, instead of forcing to run
history". And a written task: keep each report's repository copy on a local
disk of the worker through a new setting (default unchanged), validate it,
make pulls shallow, optionally delete the copy after each run, print the folder
used, keep two reports from colliding, with tests and docs.

## Change

- `app/static/app.js`, `style.css`: **Reports refreshing now** at the top of
  the tab, built from the Flows list's progress block and the same activity
  snapshot, polled every 2 s while a report is active and 5 s otherwise; the
  line's Last refresh cell shows the current stage.
- `app/html_reports.py`, `app/settings_catalog_flows.py`: settings **Local
  folder for report copies** (empty by default) and **Delete the copy after
  each run** (off), read when a run is queued. With a folder set the copy is
  `<folder>/<report name>`.
- `app/html_report_runner.py`: shallow clone and fetch; the default branch is
  asked for by name so a renamed one is followed; "Using local copy at ...";
  `--local-root` and `--delete-after`; a folder holding another repository is
  refused; deletion only of a repository copy directly inside the local folder.
- `app/routers/flows.py`: a removed HTML report can be added again (found
  during the browser walk; see findings).
- `docs/html_reports.md`.

Unchanged: schedule and view-trigger logic, the controller-removal migration,
token handling, the `METRONOME_STAGE` format, other Flow types and the Flows
root. No managed-folder check needed loosening: the runner's `--folder` is an
argument of Metronome's own script, which `flow_paths` does not inspect, and
it is built on the server only.

## Executed checks

| Check/case IDs | Command or procedure | Revision/environment | Result/counts/duration | Evidence |
| --- | --- | --- | --- | --- |
| L-01 to L-10 and neighbours | The `python tools/check.py verify` command in the plan | Working tree on `1f101a3`, Linux | PASS: 325 passed, 0 failed, 0 skipped, 51.2 s. 2 warnings, both deprecation notices from the installed Starlette test client | `.test-runs/20261208T140146861Z-3743-d1346234/result.json` |
| L-11 and the other Node contract tests | `for f in tests/*.mjs; do node "$f"; done` | Working tree on `1f101a3`, Node 22.23 | PASS: 30 of 31 files. `tests/test_gemini_extension.mjs` fails on unchanged `main` here too | Console output |
| L-12 | Playwright script (outside the repository) against `uvicorn app.main:app` on `127.0.0.1` with a scratch database. No worker runs in this container, so the worker's part of `/api/flows/activity` (status, runner, steps, stage) was filled in by the script for a really queued run | Working tree on `1f101a3`, Chromium, 1360 × 900 | PASS: every step below, no page error | Console output; one screenshot outside the repository |

## Unperformed or blocked in-scope checks

| IDs | Status | Reason | Next action |
| --- | --- | --- | --- |
| Full regression | NOT RUN | Final-head CI runs after this file is committed | Record the `Merge ready` run URL and head SHA in the PR before merging |

## Usability evidence

1. Nothing refreshing: the pane is hidden.
2. **Run**, confirmed: "Refresh of sales_daily_html queued. Its worker and
   progress show at the top of this tab." The pane appears with QUEUED and
   "Waiting for a worker"; the line shows the same.
3. A worker takes it: RUNNING, "1 worker", the worker's name, "0 / 2 steps",
   "Pull repository".
4. The stage changes: "1 / 2 steps" and "Run refresh_and_deploy.py" in the pane
   and on the line, with the worker's bar kept in place rather than redrawn.
5. The activity request fails: "Reconnecting…" beside the heading; it clears
   when the request succeeds again.
6. **Stop** in the pane: the pane hides, the line shows CANCELLED and **Run**
   returns.

## Findings, limitations and retests

- The walk found that a report removed from the tab could not be added again:
  removing keeps the Flow folder, and a new report of the same name was
  refused with "A folder with this name already exists". The previous
  release's documentation tells people to remove and add again. Fixed (L-03)
  and the walk rerun.
- `tests/test_html_report_runner.py`'s fixture script numbered its commits by
  counting history, which a shallow copy cannot do. It now keeps the number in
  the file it writes, so one expected label changed from "Refresh 3" to
  "Refresh 2". What that test proves (leftovers discarded, the colleague's
  commit kept, the push arriving) is unchanged.
- A first version of the shallow fetch named the branch only on the command
  line; L-05 then failed because the script's `git push` had no upstream after
  a rename. The runner now sets the remote's branch before fetching.
- The automated review of the first head (`246bb23`) found a real defect: with
  **Delete the copy after each run** on, a folder that the pull had just
  refused because it held another repository was then deleted by the cleanup.
  L-09 had not checked that the refused folder survived. The runner now
  deletes only a copy that this run itself pulled; L-09 asserts the other
  repository's copy and a refused folder of plain files both stay. The test
  fails on the first head and passes on the fix
  (`.test-runs/20261208T140632682Z-5358-412367bd/result.json`, 14 passed).
- Synthetic only. `cmd.exe`, `npm` and a network share do not exist here, so
  the reported failure was not reproduced and the fix is proven only as "the
  copy and the working folder are where the setting says". The drive-letter
  rule runs only on Windows; here the same code path accepts absolute POSIX
  paths. Shallow pulls were proven over `file://`, not against GitHub.
- The write check on save runs where the Metronome service runs. A worker on a
  different PC needs the same folder there.
- A mapped drive letter that points at a network share passes the check;
  `cmd.exe` accepts those, but a service account may not have the mapping.
- Report names differing only in letter case would share a folder on Windows;
  the runner refuses the second repository rather than overwrite (L-09).
- The pane's worker data in L-12 was supplied by the test script, as stated.

## Merge evidence

Final-head CI is pending at this cutoff. The PR's testing section records the
`Merge ready` run URL, the tested head SHA and its result before the
head-pinned merge.
