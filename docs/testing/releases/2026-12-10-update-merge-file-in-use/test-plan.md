# 2026-12-10: Update no longer stops on a file in use without naming it: test plan

- Change/PR: link in the PR's testing section. `setup.ps1` repeats the update's
  file copy after a wait, accepts a copy failure when every file already
  matches the update, and otherwise names the files that could not be
  replaced. `Get-MetronomeUnmergedFiles` in `tools/setup_fast_path.ps1` does
  the comparison. Setup also waits for the auditor reader to stop.
- Code baseline: `main` at `c3e698c`
- Related report: [test-report.md](test-report.md)
- Intended environments: Linux container for the text contracts and the
  PowerShell parse; the pull-request "Windows verifier contracts" job
  (Windows PowerShell 5.1, real `robocopy.exe`) for the PowerShell cases.

## The defect

Reported from the work PC: an update ended with `SETUP FAILED: Update file
merge failed with robocopy exit code 10`, and again on a second run. Exit code
10 is 8 (at least one file could not be copied) plus 2 (the code folder holds
files the archive does not). Setup ran robocopy with its file list switched off
and its output discarded, retried a file in use for two seconds, and stopped
without saying which file. The archive gives every file the commit's time, so
robocopy tries to overwrite every file on every update, including one that is
in use and unchanged, such as `tools\nssm.exe` under a service wrapper that is
still exiting. The auditor reader was asked to stop but not waited for.

Which file was held on the work PC is not known at this plan's cutoff.

## Test cases

| ID | Prerequisites and exact actions | Expected result | Evidence |
| --- | --- | --- | --- |
| U-01 | Static check of `setup.ps1` | The copy is repeated up to four times, ten seconds apart, and stops repeating once robocopy succeeds. After a last failure setup compares the files. It continues when none differs. Otherwise it names up to ten files and says to close the program holding them, and the extracted copy is still on disk. The auditor reader is waited for | `tests/test_setup_fast_path.py::test_a_file_in_use_does_not_end_the_update_without_a_second_look` |
| U-02 | Windows PowerShell: an update folder and an installed folder with an identical file, a changed file of the same length, a changed file of another length, a file only in the update, a file only in the installed folder, an identical file held open the way a running program holds it, and an identical file locked against reading | The helper lists the added, the two changed and the unreadable file, with paths relative to the folder. It does not list the identical files, the held one included, or the operator's own file | `tests/test_setup_fast_path.py::test_unmerged_files_are_the_missing_the_different_and_the_unreadable` |
| U-03 | Windows PowerShell and real `robocopy.exe`: an identical file held open in the installed folder, with the archive's file time, plus one new file | Robocopy returns 8 or more (the defect, reproduced), the new file is copied, and the helper lists nothing, so setup continues | `tests/test_setup_fast_path.py::test_robocopy_fails_on_a_file_in_use_that_the_second_look_accepts` |
| R-01 | The other setup and update contract tests | Pass on Linux where they can run; the Windows job runs the rest | The `verify` command below |

All cases use synthetic folders. None touches an installed Metronome.

## Automated checks

```bash
python tools/check.py verify --test tests/test_setup_fast_path.py --test tests/test_setup_worker_health.py --test tests/test_setup_install_guard.py --test tests/test_unattended_update_scripts.py --test tests/test_setup_sign_in_browsers.py --test tests/test_auto_update.py --test tests/test_version_check.py --test tests/test_flows.py::test_setup_merges_new_nested_files_without_purging_local_files --syntax setup.ps1 --syntax tools/setup_fast_path.ps1
```

U-02 and U-03 need Windows and run in the pull-request "Windows verifier
contracts" job. Final-head CI is the full regression.

## Acceptance and cleanup

Accepted when U-01 to U-03 pass on the final head and `Merge ready` is green.
Nothing to clean up. The setup that is already installed performs the update
that brings this change, so the new behaviour starts with the update after it.
Rollback: revert the PR; setup then stops again on the first file it cannot
overwrite, without naming it.
