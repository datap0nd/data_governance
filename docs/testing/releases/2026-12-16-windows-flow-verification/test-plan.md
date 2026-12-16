# Test plan for Windows checks, scheduled outputs and data issues

Start from a checkout with Python 3.13 and Node 24. Use the checkout environment
and disposable fixtures. On Windows, choose a short writable temporary folder
outside the checkout and a private lock directory in the test process if needed.
See the [test report](test-report.md) for results by command.

## Checks and expected results

1. Windows. Exercise protected storage round trips, failure handling, newline
   handling and Dubai scheduling when the host lacks `tzset`. Check the workflow
   matrix and coverage audit. An application PR must run the entire Python suite
   on both operating systems. Missing, duplicated or failing work must block merge.
2. Scheduling. Make two different Flows due for a single SQL target or direct
   output directory. Only the first can write. Check the original due time, wait
   message and owner alert after grace. Release the first and check the second
   queues once. Repeat with a pause and expect no queued work. Check owner,
   paths, other triggers, progress and the handover writer.
3. Validation. Repeat the same download three times. A third identical result
   must leave Fixed unavailable and the API must refuse it. Exercise incomplete
   evidence, missing files or weeks, duplicates, size and row comparisons, volume
   changes, old issues, reopening and recovery. Only matching evidence from a
   later complete check should allow a fix and identify its run.
4. Browser. With synthetic data, check the existing Flow status and Data issues
   controls during a wait, recovery, rejected save and successful retry.
   Keep the note on rejection. Show the verifying run on the Fixed tab.
5. Check both release indexes, links and whitespace. Confirm the required
   Merge ready result and exact tested revision on the pull request.

## Repeatable commands

Run setup, then the three focused sets and final regression in order. The report
also identifies the smaller reruns used to diagnose Windows environment failures.

```powershell
python tools/check.py setup
python tools/check.py verify --test tests/test_ai_key_protection.py --test tests/test_ai_settings.py --test tests/test_user_github_tokens.py --test tests/test_user_sql_passwords.py --test tests/test_html_reports.py --test tests/test_ci_sharding.py --test tests/test_ci_merge_gate.py --test tests/test_setup_fast_path.py::test_installer_scripts_are_checked_on_windows_before_merge
python tools/check.py verify --test tests/test_flows.py::test_scheduler_queues_only_one_flow_per_physical_sql_target --test tests/test_flows.py::test_direct_flows_share_a_folder_lock_even_with_different_sql_targets --test tests/test_flows.py::test_due_scheduler_queues_once_and_advances_next_run --test tests/test_flow_triggers.py --test tests/test_audit_flows_api.py --test tests/test_flow_ownership.py::test_scheduled_run_without_owner_credentials_fails_closed --test tests/test_flow_paths.py::test_scheduler_skips_outside_flow_without_blocking_other_schedules --test tests/test_flow_activity.py --test tests/test_email_alert_summary.py --test tests/test_alert_occurrences.py --syntax app/database.py --syntax app/routers/flows.py --syntax app/routers/actions.py --syntax app/routers/email.py
python tools/check.py verify --test tests/test_flow_validation.py --test tests/test_data_overview.py --syntax app/database.py --syntax app/flow_validation.py
python tools/check.py verify --test tests/test_flow_validation.py --test tests/test_flows.py::test_scheduler_queues_only_one_flow_per_physical_sql_target --test tests/test_flows.py::test_direct_flows_share_a_folder_lock_even_with_different_sql_targets --test tests/test_flow_handover.py::test_worker_reports_do_not_wait_on_flow_files --syntax app/flow_handover.py --syntax app/flow_validation.py
node --check app/static/app.js
node --check app/static/data_validation.js
foreach ($name in @('flows_live_state','flows_display','flow_list_filters','flow_groups','flow_activity_polling','html_reports_display','flow_triggers','data_validation_page','data_overview_page')) {
    node "tests/test_$name.mjs"
    if ($LASTEXITCODE) { throw $name }
}
git diff --check origin/main
```

## Upgrade and rollback

Normal startup adds nullable `schedule_wait_reason` and `verified_run_id`.
Open issues from before the upgrade require a new qualifying run. No backfill
is needed. For rollback restore the prior application and workflow together,
preserve the database and leave the unused columns in place. Check the due
Flows before resuming schedules because the old scheduler can skip a conflict.
Keep temporary test paths separate from application data.
