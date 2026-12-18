# Testing instructions and reports

Every merge to `main` must have a reviewable testing guide and results report.
[AGENTS.md](../../AGENTS.md) states the rule; this file owns the procedure, the
templates and the result vocabulary.

## Recent releases

| Release | What to test | Results |
| --- | --- | --- |
| 2026-12-18: New Flows are Python-only; delete all draft Flows; Dashboard report rows fit the page | [Test plan](releases/2026-12-18-python-only-flows-draft-delete-dashboard-reads/test-plan.md) | [Test report](releases/2026-12-18-python-only-flows-draft-delete-dashboard-reads/test-report.md) |
| 2026-12-16 Windows checks, scheduled outputs and data issues | [Test plan](releases/2026-12-16-windows-flow-verification/test-plan.md) | [Test report](releases/2026-12-16-windows-flow-verification/test-report.md) |
| 2026-12-15: One "data up to" query per table or view, and a Dashboard tab in Settings | [Test plan](releases/2026-12-15-data-up-to-queries-and-dashboard-settings/test-plan.md) | [Test report](releases/2026-12-15-data-up-to-queries-and-dashboard-settings/test-report.md) |
| 2026-12-15: Power BI removed from Metronome | [Test plan](releases/2026-12-15-power-bi-removed/test-plan.md) | [Test report](releases/2026-12-15-power-bi-removed/test-report.md) |
| 2026-12-15: Dashboard lists that open with red counts; data issues decided as valid, invalid or fixed | [Test plan](releases/2026-12-15-dashboard-lists-and-valid-invalid-issues/test-plan.md) | [Test report](releases/2026-12-15-dashboard-lists-and-valid-invalid-issues/test-report.md) |
| 2026-12-15: Dashboard opens on the user's own Flows, tables and views; an Owner box shows others or All | [Test plan](releases/2026-12-15-dashboard-opens-on-the-user/test-plan.md) | [Test report](releases/2026-12-15-dashboard-opens-on-the-user/test-report.md) |
| 2026-12-15: Dashboard shows failed Flows, every table and view with last refreshed and data up to, and the data issues | [Test plan](releases/2026-12-15-dashboard-tables-and-data-issues/test-plan.md) | [Test report](releases/2026-12-15-dashboard-tables-and-data-issues/test-report.md) |
| 2026-12-14: The Flows page stays current without a reload; HTML Reports schedule controls answer at once | [Test plan](releases/2026-12-14-flows-page-stays-current/test-plan.md) | [Test report](releases/2026-12-14-flows-page-stays-current/test-report.md) |
| 2026-12-14: Pipelines shows what each HTML report reads, down to the Flows | [Test plan](releases/2026-12-14-html-report-sources-in-pipelines/test-plan.md) | [Test report](releases/2026-12-14-html-report-sources-in-pipelines/test-report.md) |
| 2026-12-10: Update no longer stops on a file in use without naming it | [Test plan](releases/2026-12-10-update-merge-file-in-use/test-plan.md) | [Test report](releases/2026-12-10-update-merge-file-in-use/test-report.md) |
| 2026-12-10: View refresh check accepts the MAINTAIN privilege | [Test plan](releases/2026-12-10-view-refresh-maintain/test-plan.md) | [Test report](releases/2026-12-10-view-refresh-maintain/test-report.md) |
| 2026-12-08: HTML reports: live progress on the tab, a local folder for the copies, shallow pulls | [Test plan](releases/2026-12-08-html-report-local-copy/test-plan.md) | [Test report](releases/2026-12-08-html-report-local-copy/test-report.md) |
| 2026-12-08: HTML Reports tab; Metronome pulls, the repository's script does the rest | [Test plan](releases/2026-12-08-html-reports-tab/test-plan.md) | [Test report](releases/2026-12-08-html-reports-tab/test-report.md) |
| 2026-12-08: GitHub tokens in Users, read by Flow scripts and described at /llms.txt | [Test plan](releases/2026-12-08-user-github-tokens/test-plan.md) | [Test report](releases/2026-12-08-user-github-tokens/test-report.md) |
| 2026-11-17: HTML report Flows point at any repository | [Test plan](releases/2026-11-17-html-report-any-repository/test-plan.md) | [Test report](releases/2026-11-17-html-report-any-repository/test-report.md) |
| 2026-11-17: A slow worker start no longer stops setup | [Test plan](releases/2026-11-17-setup-slow-service-start/test-plan.md) | [Test report](releases/2026-11-17-setup-slow-service-start/test-report.md) |
| 2026-11-17: HTML report refresh Flows, their stages and their place in Reports | [Test plan](releases/2026-11-17-html-report-refresh/test-plan.md) | [Test report](releases/2026-11-17-html-report-refresh/test-report.md) |
| 2026-11-13: Send emails switch in Settings > Email | [Test plan](releases/2026-11-13-send-emails-switch/test-plan.md) | [Test report](releases/2026-11-13-send-emails-switch/test-report.md) |
| 2026-11-12: Encrypted sign-in file follows the settings file; setup signs in two workers of each kind | [Test plan](releases/2026-11-12-sign-in-copy-and-setup-sign-ins/test-plan.md) | [Test report](releases/2026-11-12-sign-in-copy-and-setup-sign-ins/test-report.md) |
| 2026-11-12: Portal sign-in in the settings file, and never repeated into a lockout | [Test plan](releases/2026-11-12-portal-sign-in/test-plan.md) | [Test report](releases/2026-11-12-portal-sign-in/test-report.md) |
| 2026-11-11: Settings holds the System configuration pages | [Test plan](releases/2026-11-11-settings-holds-system-pages/test-plan.md) | [Test report](releases/2026-11-11-settings-holds-system-pages/test-report.md) |
| 2026-11-11: Setup run from the data folder stops and names the code folder | [Test plan](releases/2026-11-11-installer-data-folder/test-plan.md) | [Test report](releases/2026-11-11-installer-data-folder/test-report.md) |
| 2026-11-11: A reused PowerShell window no longer makes setup skip its first half | [Test plan](releases/2026-11-11-installer-relaunch-marker/test-plan.md) | [Test report](releases/2026-11-11-installer-relaunch-marker/test-report.md) |
| 2026-11-11: Tests that prove nothing removed, with the leftover code they kept alive | [Test plan](releases/2026-11-11-test-suite-pruning/test-plan.md) | [Test report](releases/2026-11-11-test-suite-pruning/test-report.md) |
| 2026-11-11: Setup refuses to start a second, empty installation | [Test plan](releases/2026-11-11-installer-one-installation/test-plan.md) | [Test report](releases/2026-11-11-installer-one-installation/test-report.md) |
| 2026-11-11: Recorded-Flow saves no longer rebuild their source; tests stop paying fixed costs | [Test plan](releases/2026-11-11-test-time-waste/test-plan.md) | [Test report](releases/2026-11-11-test-time-waste/test-report.md) |
| 2026-11-11: Faster merge gate and no Vercel deployment | [Test plan](releases/2026-11-11-faster-merge-gate-no-vercel/test-plan.md) | [Test report](releases/2026-11-11-faster-merge-gate-no-vercel/test-report.md) |
| 2026-11-11: Installer no longer needs pandas before it installs pandas | [Test plan](releases/2026-11-11-installer-bundled-wheels/test-plan.md) | [Test report](releases/2026-11-11-installer-bundled-wheels/test-report.md) |
| 2026-11-11: Settings page, connections and passwords in the app | [Test plan](releases/2026-11-11-settings-page/test-plan.md) | [Test report](releases/2026-11-11-settings-page/test-report.md) |
| 2026-11-11: Audit fixes for Flows, scanners and access | [Test plan](releases/2026-11-11-audit-fixes/test-plan.md) | [Test report](releases/2026-11-11-audit-fixes/test-report.md) |
| 2026-11-11: Faster updates and bounded service logs | [Test plan](releases/2026-11-11-faster-updates-bounded-logs/test-plan.md) | [Test report](releases/2026-11-11-faster-updates-bounded-logs/test-report.md) |
| 2026-11-04: Film removed, media/ kept out of updates, quiet setup | [Test plan](releases/2026-11-04-media-out-of-update/test-plan.md) | [Test report](releases/2026-11-04-media-out-of-update/test-report.md) |
| 2026-11-04: ASAP week ranges past 105 weeks | [Test plan](releases/2026-11-04-asap-weeks-past-105/test-plan.md) | [Test report](releases/2026-11-04-asap-weeks-past-105/test-report.md) |
| 2026-10-29: Flows list filters and no sub-groups | [Test plan](releases/2026-10-29-flow-list-filters/test-plan.md) | [Test report](releases/2026-10-29-flow-list-filters/test-report.md) |
| 2026-10-27: Worker reports no longer time out on Flow files | [Test plan](releases/2026-10-27-worker-report-timeouts/test-plan.md) | [Test report](releases/2026-10-27-worker-report-timeouts/test-report.md) |
| 2026-10-26: Metronome starts promptly after an update | [Test plan](releases/2026-10-26-startup-after-update/test-plan.md) | [Test report](releases/2026-10-26-startup-after-update/test-report.md) |
| 2026-10-23: Python Flows write their own email body | [Test plan](releases/2026-10-23-flow-script-email-body/test-plan.md) | [Test report](releases/2026-10-23-flow-script-email-body/test-report.md) |
| 2026-10-19: People change their own SQL password | [Test plan](releases/2026-10-19-own-sql-password/test-plan.md) | [Test report](releases/2026-10-19-own-sql-password/test-report.md) |
| 2026-10-19: AGENTS.md Flow SQL write invariant | [Test plan](releases/2026-10-19-agents-sql-invariant/test-plan.md) | [Test report](releases/2026-10-19-agents-sql-invariant/test-report.md) |
| 2026-10-19: Users sign-in, Flow ownership and owner SQL users | [Test plan](releases/2026-10-19-user-flow-ownership/test-plan.md) | [Test report](releases/2026-10-19-user-flow-ownership/test-report.md) |
| 2026-10-12: Several schedule triggers per Flow | [Test plan](releases/2026-10-12-flow-multiple-triggers/test-plan.md) | [Test report](releases/2026-10-12-flow-multiple-triggers/test-report.md) |
| 2026-09-29: Clear problem statement and agent testing labels | [Test plan](releases/2026-09-29-film-problem-statement/test-plan.md) | [Test report](releases/2026-09-29-film-problem-statement/test-report.md) |
| 2026-09-29: Visual AI-to-Metronome connection | [Test plan](releases/2026-09-29-film-ai-connection/test-plan.md) | [Test report](releases/2026-09-29-film-ai-connection/test-report.md) |
| 2026-09-29: Two-column narrated closing comparison | [Test plan](releases/2026-09-29-film-synced-closing/test-plan.md) | [Test report](releases/2026-09-29-film-synced-closing/test-report.md) |
| 2026-09-29: Clear film comparison labels and dashboard removal | [Test plan](releases/2026-09-29-film-comparison-labels/test-plan.md) | [Test report](releases/2026-09-29-film-comparison-labels/test-report.md) |
| 2026-09-29: Natural narration and visible agent inspections | [Test plan](releases/2026-09-29-narration-agent-motion/test-plan.md) | [Test report](releases/2026-09-29-narration-agent-motion/test-report.md) |
| 2026-09-29: Visual Metronome film and MCP ending | [Test plan](releases/2026-09-29-visual-film-mcp/test-plan.md) | [Test report](releases/2026-09-29-visual-film-mcp/test-report.md) |
| 2026-09-29: Narrated Metronome film | [Test plan](releases/2026-09-29-narrated-film/test-plan.md) | [Test report](releases/2026-09-29-narrated-film/test-report.md) |
| 2026-09-28: In Sync film in GitHub | [Test plan](releases/2026-09-28-in-sync-film/test-plan.md) | [Test report](releases/2026-09-28-in-sync-film/test-report.md) |
| 2026-09-25: Excel UI test fixture queues Chrome's parallel connections | [Test plan](releases/2026-09-25-excel-ui-fixture-backlog/test-plan.md) | [Test report](releases/2026-09-25-excel-ui-fixture-backlog/test-report.md) |
| 2026-09-25: Python scripts run as from PowerShell; scripts in any folder | [Test plan](releases/2026-09-25-python-desktop-session/test-plan.md) | [Test report](releases/2026-09-25-python-desktop-session/test-report.md) |
| 2026-09-24: Python scheduler, .env credentials and script monitoring | [Test plan](releases/2026-09-24-python-scheduler/test-plan.md) | [Test report](releases/2026-09-24-python-scheduler/test-report.md) |
| 2026-09-21: optional Flow SQL table owner | [Test plan](releases/2026-09-21-optional-flow-sql-owner/test-plan.md) | [Test report](releases/2026-09-21-optional-flow-sql-owner/test-report.md) |
| 2026-09-20: automatic recorded month ranges | [Test plan](releases/2026-09-20-recorded-month-range-import/test-plan.md) | [Test report](releases/2026-09-20-recorded-month-range-import/test-report.md) |
| 2026-09-19: setup worker timestamp recovery | [Test plan](releases/2026-09-19-setup-worker-timestamps/test-plan.md) | [Test report](releases/2026-09-19-setup-worker-timestamps/test-report.md) |
| 2026-09-19: cross-platform Flow builder contract | [Test plan](releases/2026-09-19-windows-contract-newlines/test-plan.md) | [Test report](releases/2026-09-19-windows-contract-newlines/test-report.md) |
| 2026-09-19: managed auditor ACL recovery | [Test plan](releases/2026-09-19-auditor-acl-recovery/test-plan.md) | [Test report](releases/2026-09-19-auditor-acl-recovery/test-report.md) |
| 2026-09-19: monthly range controls in recorded Flows | [Test plan](releases/2026-09-19-month-range-controls/test-plan.md) | [Test report](releases/2026-09-19-month-range-controls/test-report.md) |
| 2026-09-17: date range controls in recorded Flows | [Test plan](releases/2026-09-17-date-range-controls/test-plan.md) | [Test report](releases/2026-09-17-date-range-controls/test-report.md) |
| 2026-09-17: Duplicate step in the recording editor | [Test plan](releases/2026-09-17-duplicate-recording-step/test-plan.md) | [Test report](releases/2026-09-17-duplicate-recording-step/test-report.md) |
| 2026-09-17: Python-script arguments and setup fixes | [Test plan](releases/2026-09-17-python-script-arguments/test-plan.md) | [Test report](releases/2026-09-17-python-script-arguments/test-report.md) |
| 2026-09-16: Python-script Flows | [Test plan](releases/2026-09-16-python-script-flows/test-plan.md) | [Test report](releases/2026-09-16-python-script-flows/test-report.md) |
| 2026-09-16: legacy Run History artifacts | [Test plan](releases/2026-09-16-run-history-legacy-artifacts/test-plan.md) | [Test report](releases/2026-09-16-run-history-legacy-artifacts/test-report.md) |
| 2026-09-15: automatic Flow auditor | [Test plan](releases/2026-09-15-automatic-flow-auditor/test-plan.md) | [Test report](releases/2026-09-15-automatic-flow-auditor/test-report.md) |
| 2026-09-15: Gemini install recovery and work folders | [Test plan](releases/2026-09-15-gemini-install-workspace/test-plan.md) | [Test report](releases/2026-09-15-gemini-install-workspace/test-report.md) |
| 2026-09-15: read-only data auditor | [Test plan](releases/2026-09-15-read-only-data-auditor/test-plan.md) | [Test report](releases/2026-09-15-read-only-data-auditor/test-report.md) |
| 2026-09-15: flow-name folders and save-time Python refresh | [Test plan](releases/2026-09-15-flow-folder-names/test-plan.md) | [Test report](releases/2026-09-15-flow-folder-names/test-report.md) |
| 2026-09-15: Gemini evidence-first flow authoring | [Test plan](releases/2026-09-15-gemini-evidence-first/test-plan.md) | [Test report](releases/2026-09-15-gemini-evidence-first/test-report.md) |
| 2026-09-14: isolated CI shards and Windows verifier gate | [Test plan](releases/2026-09-14-ci-shards-windows/test-plan.md) | [Test report](releases/2026-09-14-ci-shards-windows/test-report.md) |
| 2026-09-14: Gemini simple setup and database-wide reads | [Test plan](releases/2026-09-14-gemini-simple-setup/test-plan.md) | [Test report](releases/2026-09-14-gemini-simple-setup/test-report.md) |
| 2026-09-14: Gemini reporting extension | [Test plan](releases/2026-09-14-gemini-reporting-extension/test-plan.md) | [Test report](releases/2026-09-14-gemini-reporting-extension/test-report.md) |
| 2026-09-13: Flow topic groups | [Test plan](releases/2026-09-13-flow-topic-groups/test-plan.md) | [Test report](releases/2026-09-13-flow-topic-groups/test-report.md) |
| 2026-09-12: explicit Excel worksheet selection | [Test plan](releases/2026-09-12-excel-worksheet-selection/test-plan.md) | [Test report](releases/2026-09-12-excel-worksheet-selection/test-report.md) |
| 2026-09-12: agent guidance refresh and cross-platform verifier | [Test plan](releases/2026-09-12-agent-guidance-refresh/test-plan.md) | [Test report](releases/2026-09-12-agent-guidance-refresh/test-report.md) |
| 2026-09-12: Gemini field-agent workflow and diagnosis bundle tool | [Test plan](releases/2026-09-12-gemini-field-agent/test-plan.md) | [Test report](releases/2026-09-12-gemini-field-agent/test-report.md) |
| 2026-09-11: progress-based download and render waits; recorded-flow gate wording | [Test plan](releases/2026-09-11-progress-based-download-waits/test-plan.md) | [Test report](releases/2026-09-11-progress-based-download-waits/test-report.md) |

The complete history is in [the release index](releases/INDEX.md). Historical
releases retain their original tests and results; their older date-batching
tests and work-PC instructions describe that release, not current execution.

## For each future main merge

1. Create `docs/testing/releases/YYYY-MM-DD-short-topic/` (add the PR number if
   a same-day name would collide). Copy the [plan](templates/test-plan.md) and
   [report](templates/test-report.md) templates, and add a row to
   [the index](releases/INDEX.md) and to the table above. Related follow-up PRs
   may update a package if each PR's scope, tested revision and results remain
   separately attributable.
2. Write the plan while implementing. Cover new behavior, affected existing
   behavior and realistic failures. Give cases stable IDs, explicit steps,
   observable expected results and evidence requirements. Include deployment
   prerequisites and cleanup, and keep a docs-only plan proportional.
3. Run the focused local verification described in
   [AGENTS.md](../../AGENTS.md#verification) and record what actually ran:
   exact commands, UTC date, code SHA, OS, runtime/browser versions, counts,
   skips, warnings and evidence links. A passing historical run keeps its
   original SHA.
4. Commit the plan and report with the implementation and link them in the PR.
   Reports hold the evidence available at their stated cutoff; mark later CI as
   pending until it finishes. After the final checks, update the **PR testing
   section** with its run URL, head SHA and result before merging — that avoids
   changing the commit just to document its own CI. Any code change invalidates
   older final-head evidence.
   Batch ready corrections before pushing: each push cancels the previous PR
   run. Keep post-commit CI results in the PR body instead of pushing a report
   update that restarts its own checks. Necessary code fixes still get fresh CI.
5. Merge after the final required checks pass. The PR records the actual merge
   SHA; do not predict a squash SHA. In the delivery reply link the plan and
   report and state the merge status.

## Local commands

The verifier exists twice — `tools/check.py` for Linux, macOS and Windows,
`tools/check.ps1` for Windows PowerShell. They take the same selectors and write
the same result schema, and either is acceptable evidence; cite the
`result.json` path it prints.

```bash
python tools/check.py setup
python tools/check.py preflight
python tools/check.py verify \
  --test tests/test_flows.py::test_safe_output_path_never_overwrites \
  --syntax app/flow_worker.py
```

```powershell
.\tools\check.ps1 -Mode Setup
.\tools\check.ps1 -Mode Preflight
.\tools\check.ps1 -Mode Verify `
  -TestPath tests/test_flows.py::test_safe_output_path_never_overwrites `
  -SyntaxPath app/flow_worker.py
```

Setup builds `.venv` from Python 3.13 and installs the exact
`requirements-ci.lock`. Every invocation writes a compact JSON result under a
unique ignored `.test-runs/` directory, after pointing the database,
browser-profile and evidence paths there so nothing touches real state.
`check.py` keeps pytest's temporary root in a per-run scratch directory outside
the checkout — the application refuses a Flows root inside it — and removes that
scratch when the run passes, keeping it for diagnosis when it fails.
[AGENTS.md](../../AGENTS.md#verification) carries the selection rules (focused
sets, `--full`/`-Full` diagnostics, `--reuse`/`-Reuse`).

Node contract tests run directly: `node tests/test_flow_builder_contract.mjs`.

## Merge gate and delivery states

Every workflow execution ends in one check named `Merge ready`. It accepts an
omitted job only when change classification explicitly excluded that job, and
rejects failed, cancelled, missing or unexpectedly skipped selected work. The PR
must contain current `main`, and its testing section must record the final run
URL and tested head SHA before a head-pinned merge.

Application PRs run the full Python collection on Ubuntu and Windows, with six
isolated runners per platform. The small Windows verifier job gives early
feedback on installer changes. Pushes to main run the full Windows regression.
Scheduled and manual runs cover both platforms. Within each runner tests remain
sequential, and all tests in a file
stay together. Assignment gives every runner about the same minutes of tests,
using the seconds each file took in a recorded run
(`tools/ci/test_durations.json`); a file never timed counts each of its tests
at the average. The slowest runner sets how long a pull request waits, so when
one runner has drifted well above the others, download the `python-*-results`
artifacts of a passing run and refresh the record with
`python tools/ci/record_durations.py --run <label> <each test-results.xml>`.
Every shard publishes its collection, selection, completed tests, exit status
and workflow revision. `Merge ready` audits their union for exact coverage per
platform and rejects missing, overlapping, unfinished or stale evidence.
Existing platform skips remain visible; assignment to the other shard is
deselection, and is verified by the coverage audit rather than counted as a skip.

When measuring performance, compare workflow creation to `Merge ready`
completion, and record shard/job durations separately from summed runner time.
Use existing JUnit artifacts for file timings. Do not claim a speedup from test
count balance alone: setup overhead, runner availability and file duration vary.

Report delivery as four distinct states: implementation ready, local checks
complete, CI complete and merged. A merge is not a deployment.

## Live testing is opt-in only

Work-PC, live portal, authentication and hardware checks happen only when the
owner requests them in the current task. When they are not requested, leave them
out of the plan, report, PR and reply entirely — no placeholder rows. When they
are requested, append dated results with deployed revisions and sanitized
evidence, preserving earlier failures and retests. Never invoke a
Metronome/live-fix skill for testing unless the owner names it in that task.

This is a repository delivery requirement and PR checklist. The application CI
does not independently enforce the presence or accuracy of these documents.

## Result meanings

| Status | Meaning |
| --- | --- |
| PASS | The specified check ran on the stated revision/environment and matched its expected result. |
| FAIL | It ran and an expected result was not met; link a defect and evidence. |
| BLOCKED | A named prerequisite prevents execution; record the reason and next action. |
| NOT RUN | No execution evidence exists yet. Correct for an in-scope automated check still waiting on final-head CI. |
| N/A | The case does not apply to this release/environment; explain why. It does not count as PASS. |

NOT RUN and BLOCKED describe work that is in scope and unfinished. A check that
was never in scope — unrequested live testing above all — is omitted, not
recorded as a placeholder.

Keep **automated**, **synthetic browser**, explicitly requested **work-PC live**
and **load benchmark** results separate. Report skips, warnings and known
limitations. CI installation of Chrome/Edge does not itself prove portal SSO or
browser equivalence.

## Evidence and repeatability

When live testing was explicitly requested, use the release worksheet or the
report template. For each manual attempt store case ID, UTC timestamp, tester,
app/worker SHA, browser version, run/session ID, expected versus actual result,
status and a sanitized evidence reference. Duplicate a row for another browser,
revision or attempt; never overwrite a failed attempt with a pass. Screenshots
and workbook comparisons belong in the existing protected storage when they
contain business data. Publish only the sanitized finding and opaque evidence ID
to GitHub.

Preserve useful aggregate CI evidence in the report because hosted logs can
expire. Do not upload credentials, protected browser state, private report
routes, report workbooks or raw Playwright traces to GitHub. Record what was
compared (identity, columns, periods, row counts) without publishing the data.

Canonical automated checks live in [.github/workflows/tests.yml](../../.github/workflows/tests.yml),
which remains the source of truth for the CI environment as dependencies change.
