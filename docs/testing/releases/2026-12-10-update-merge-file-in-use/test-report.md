# 2026-12-10: Update no longer stops on a file in use without naming it: test report

- Plan: [test-plan.md](test-plan.md)
- Change/PR: link in the PR's testing section
- Evidence cutoff (UTC): 2026-12-10 10:15
- Tested code revision: the commit that adds this package, on `main` at
  `c3e698c` (tested as the working tree before commit)
- Environment: Linux 6.18 (cloud container), Python 3.13.18 checkout-owned
  `.venv`, PowerShell 7.4.6 for the parse check only. No Windows and no
  `robocopy.exe` in the container
- Overall finding: the text contracts and the parse of both scripts pass here.
  The PowerShell cases U-02 and U-03 run only in the Windows CI job and are
  pending at this cutoff.

## Change

- `setup.ps1`: the robocopy command is unchanged. It now runs up to four
  times, ten seconds apart, until its exit code is below 8. After a last
  failure setup asks `Get-MetronomeUnmergedFiles` which update files the code
  folder does not hold. With none, it prints one line and continues. With
  some, it stops and names up to ten of them and what to do. With an older
  helper file that lacks the function, it stops with the earlier message.
- `setup.ps1`: after asking the auditor reader to stop, setup waits up to 30
  seconds for it and continues with a warning if it has not stopped.
- `tools/setup_fast_path.ps1`: `Get-MetronomeUnmergedFiles` compares every
  file of the update with the code folder by length and SHA-256 and returns
  the relative paths that are missing, different or unreadable.

## Executed checks

| Check/case IDs | Command or procedure | Revision/environment | Result/counts/duration | Evidence |
| --- | --- | --- | --- | --- |
| U-01, R-01, parse of both scripts | The plan's `verify` command | Working tree on `c3e698c`, Linux | PASS: 71 passed, 57 skipped (Windows PowerShell cases), 14 s | `.test-runs/20261210T101244823Z-646-981563c4/result.json` |
| Helper logic, informal | `Get-MetronomeUnmergedFiles` on two folders under `/tmp` with a same, a changed, a same-length changed and a missing file, then again after copying | PowerShell 7.4.6 on Linux | Listed the three expected files, then none | Console output only; not a substitute for U-02 |

## Unperformed or blocked in-scope checks

| IDs | Status | Reason | Next action |
| --- | --- | --- | --- |
| U-02, U-03 | NOT RUN | Need Windows PowerShell 5.1 and `robocopy.exe` | The pull-request "Windows verifier contracts" job runs them |
| Final-head CI | NOT RUN | Pending at this cutoff | Recorded in the PR's testing section before merge |

## Findings, limitations and retests

- The file that was held on the work PC had not been identified at this
  cutoff. If it differs from the update and stays held, setup still stops,
  now naming it.
- First pull-request run, head `8817322`: the "Windows verifier contracts" job
  failed U-02 and U-03. The helper called `Get-FileHash`, which Windows
  PowerShell could not load in that job, so every file was reported as
  unmerged. The helper now hashes with `Get-MetronomeFileSha256`, which this
  file already had for that reason. The retest is the next pull-request run.
- A first `verify` run named a test that does not exist and ran without
  PowerShell on the path, so it stopped before testing. The command in the
  plan replaced it.

## Merge evidence

Final-head CI is pending at this cutoff. Before the head-pinned merge, the
PR's testing section records the `Merge ready` run URL, the tested head SHA
and its result.
