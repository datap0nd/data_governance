# Test report for Windows checks, scheduled outputs and data issues

On 16 December 2026 Codex ran the [test plan](test-plan.md) on Windows with
Python 3.13.15, the locked checkout environment, Node 24.21.0 and isolated
test data. Work started from `ad10231`. The Windows changes correspond to
`15a7ecf`, scheduling to `ed16b40` and `faa035b`, and the final code to
`ce78180`. Replaying commits onto the GitHub workflow change preserved the
tested tree. The final regression covers the later validation and handover edits.

## Automated checks

| Plan step or rerun | Local result ID | Seconds | Result |
| --- | --- | ---: | --- |
| Setup | 20261216T185817416Z-37056-4b99c183 | 30.6 | PASS, locked environment |
| Windows | 20261216T185857329Z-31000-be2887d9 | 35.8 | FAIL, 117 passed, 18 path failures |
| W1 | 20261216T185949056Z-36372-69e427ca | 16.1 | FAIL, 43 passed, 4 lock permissions failures |
| W2 | 20261216T190021795Z-22088-1c6f2faf | 4.2 | PASS, 4 passed |
| Scheduling | 20261216T190254076Z-7648-d612de28 | 71.8 | FAIL, 86 passed, 2 deep temporary paths |
| S1 | 20261216T190341991Z-39816-304e744b | 3.1 | PASS, 1 extended pause test |
| S2 | 20261216T190432615Z-39536-ede61e53 | 3.6 | PASS, 2 passed |
| Validation | 20261216T190606859Z-34320-baa4af70 | 54.9 | PASS, 74 passed |
| Final regression | 20261216T190815835Z-33344-827cca7d | 33.2 | PASS, 46 passed |

All six previously failing Windows cases passed. The long checkout path caused
file creation failures. W1 moved temporary storage to a shorter root and included
the report suite for context. W2 used a writable private `DG_FLOW_LOCK_ROOT`
because Windows denied access to shared locks. S2 used a still shorter
`LOCALAPPDATA` under `C:\Temp` and isolated locks for deeply nested CSV
paths. All failing cases passed on rerun. These counts overlap. No tests skipped.
Warnings concerned the Starlette/httpx test client and AnyIO BlockingPortal.
No test expectations were relaxed.

Reruns W1, W2, S1 and S2, in order, used these commands with those test paths.

```powershell
python tools/check.py verify --test tests/test_user_github_tokens.py::test_job_names_the_flow_owner --test tests/test_html_reports.py
python tools/check.py verify --test tests/test_html_reports.py::test_the_browser_never_chooses_the_command --test tests/test_html_reports.py::test_a_run_stops_when_the_owner_token_is_gone --test tests/test_html_reports.py::test_only_the_owner_or_host_edits_and_anyone_may_run --test tests/test_html_reports.py::test_reports_lists_each_html_report_with_its_refresh_health
python tools/check.py verify --test tests/test_flows.py::test_direct_flows_share_a_folder_lock_even_with_different_sql_targets
python tools/check.py verify --test tests/test_flow_activity.py::test_parallel_row_counts_real_workers_and_heartbeats_preserve_actions --test tests/test_flow_activity.py::test_five_parallel_exports_have_independent_worker_progress
```

PASS for the selected Python syntax checks, both JavaScript syntax checks and
all nine Node contract files in the plan. The Node checks ran again on `ce78180`.

## Synthetic Chrome check

PASS on the same application code as `ce78180`. An isolated local page used
the Flow status helper and Data issues UI with fictional API responses. Waiting
named the blocking run. Verification pending disabled Fixed. After simulated
recovery the wait cleared and Fixed became available. A rejected save retained
the typed explanation. A retry moved the issue to Fixed with a link to run 43
and the explanation. This exercise covered rendering and interaction. The
Python tests exercise actual scheduler and validation logic separately.

## Final checks

At package preparation the full GitHub Actions check was **NOT RUN**.
The pull request testing section records the authoritative run, head and result.
