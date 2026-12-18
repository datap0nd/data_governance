# Release testing index

Every merge to `main` has a package here. The five most recent are also listed
in [the testing workflow](../README.md); this file is the complete history.

| Release | What to test | Results |
| --- | --- | --- |
| 2026-12-18: New Flows are Python-only; delete all draft Flows; Dashboard report rows fit the page | [Test plan](2026-12-18-python-only-flows-draft-delete-dashboard-reads/test-plan.md) | [Test report](2026-12-18-python-only-flows-draft-delete-dashboard-reads/test-report.md) |
| 2026-12-16 Windows checks, scheduled outputs and data issues | [Test plan](2026-12-16-windows-flow-verification/test-plan.md) | [Test report](2026-12-16-windows-flow-verification/test-report.md) |
| 2026-12-15: One "data up to" query per table or view, and a Dashboard tab in Settings | [Test plan](2026-12-15-data-up-to-queries-and-dashboard-settings/test-plan.md) | [Test report](2026-12-15-data-up-to-queries-and-dashboard-settings/test-report.md) |
| 2026-12-15: Power BI removed from Metronome | [Test plan](2026-12-15-power-bi-removed/test-plan.md) | [Test report](2026-12-15-power-bi-removed/test-report.md) |
| 2026-12-15: Dashboard lists that open with red counts; data issues decided as valid, invalid or fixed | [Test plan](2026-12-15-dashboard-lists-and-valid-invalid-issues/test-plan.md) | [Test report](2026-12-15-dashboard-lists-and-valid-invalid-issues/test-report.md) |
| 2026-12-15: Dashboard opens on the user's own Flows, tables and views; an Owner box shows others or All | [Test plan](2026-12-15-dashboard-opens-on-the-user/test-plan.md) | [Test report](2026-12-15-dashboard-opens-on-the-user/test-report.md) |
| 2026-12-15: Dashboard shows failed Flows, every table and view with last refreshed and data up to, and the data issues | [Test plan](2026-12-15-dashboard-tables-and-data-issues/test-plan.md) | [Test report](2026-12-15-dashboard-tables-and-data-issues/test-report.md) |
| 2026-12-14: The Flows page stays current without a reload; HTML Reports schedule controls answer at once | [Test plan](2026-12-14-flows-page-stays-current/test-plan.md) | [Test report](2026-12-14-flows-page-stays-current/test-report.md) |
| 2026-12-14: Pipelines shows what each HTML report reads, down to the Flows | [Test plan](2026-12-14-html-report-sources-in-pipelines/test-plan.md) | [Test report](2026-12-14-html-report-sources-in-pipelines/test-report.md) |
| 2026-12-10: Update no longer stops on a file in use without naming it | [Test plan](2026-12-10-update-merge-file-in-use/test-plan.md) | [Test report](2026-12-10-update-merge-file-in-use/test-report.md) |
| 2026-12-10: View refresh check accepts the MAINTAIN privilege | [Test plan](2026-12-10-view-refresh-maintain/test-plan.md) | [Test report](2026-12-10-view-refresh-maintain/test-report.md) |
| 2026-12-08: HTML reports: live progress on the tab, a local folder for the copies, shallow pulls | [Test plan](2026-12-08-html-report-local-copy/test-plan.md) | [Test report](2026-12-08-html-report-local-copy/test-report.md) |
| 2026-12-08: HTML Reports tab; Metronome pulls, the repository's script does the rest | [Test plan](2026-12-08-html-reports-tab/test-plan.md) | [Test report](2026-12-08-html-reports-tab/test-report.md) |
| 2026-12-08: GitHub tokens in Users, read by Flow scripts and described at /llms.txt | [Test plan](2026-12-08-user-github-tokens/test-plan.md) | [Test report](2026-12-08-user-github-tokens/test-report.md) |
| 2026-11-17: HTML report Flows point at any repository | [Test plan](2026-11-17-html-report-any-repository/test-plan.md) | [Test report](2026-11-17-html-report-any-repository/test-report.md) |
| 2026-11-17: A slow worker start no longer stops setup | [Test plan](2026-11-17-setup-slow-service-start/test-plan.md) | [Test report](2026-11-17-setup-slow-service-start/test-report.md) |
| 2026-11-17: HTML report refresh Flows, their stages and their place in Reports | [Test plan](2026-11-17-html-report-refresh/test-plan.md) | [Test report](2026-11-17-html-report-refresh/test-report.md) |
| 2026-11-13: Send emails switch in Settings > Email | [Test plan](2026-11-13-send-emails-switch/test-plan.md) | [Test report](2026-11-13-send-emails-switch/test-report.md) |
| 2026-11-12: Encrypted sign-in file follows the settings file; setup signs in two workers of each kind | [Test plan](2026-11-12-sign-in-copy-and-setup-sign-ins/test-plan.md) | [Test report](2026-11-12-sign-in-copy-and-setup-sign-ins/test-report.md) |
| 2026-11-12: Portal sign-in in the settings file, and never repeated into a lockout | [Test plan](2026-11-12-portal-sign-in/test-plan.md) | [Test report](2026-11-12-portal-sign-in/test-report.md) |
| 2026-11-11: Settings holds the System configuration pages | [Test plan](2026-11-11-settings-holds-system-pages/test-plan.md) | [Test report](2026-11-11-settings-holds-system-pages/test-report.md) |
| 2026-11-11: Setup run from the data folder stops and names the code folder | [Test plan](2026-11-11-installer-data-folder/test-plan.md) | [Test report](2026-11-11-installer-data-folder/test-report.md) |
| 2026-11-11: A reused PowerShell window no longer makes setup skip its first half | [Test plan](2026-11-11-installer-relaunch-marker/test-plan.md) | [Test report](2026-11-11-installer-relaunch-marker/test-report.md) |
| 2026-11-11: Tests that prove nothing removed, with the leftover code they kept alive | [Test plan](2026-11-11-test-suite-pruning/test-plan.md) | [Test report](2026-11-11-test-suite-pruning/test-report.md) |
| 2026-11-11: Setup refuses to start a second, empty installation | [Test plan](2026-11-11-installer-one-installation/test-plan.md) | [Test report](2026-11-11-installer-one-installation/test-report.md) |
| 2026-11-11: Recorded-Flow saves no longer rebuild their source; tests stop paying fixed costs | [Test plan](2026-11-11-test-time-waste/test-plan.md) | [Test report](2026-11-11-test-time-waste/test-report.md) |
| 2026-11-11: Faster merge gate and no Vercel deployment | [Test plan](2026-11-11-faster-merge-gate-no-vercel/test-plan.md) | [Test report](2026-11-11-faster-merge-gate-no-vercel/test-report.md) |
| 2026-11-11: Installer no longer needs pandas before it installs pandas | [Test plan](2026-11-11-installer-bundled-wheels/test-plan.md) | [Test report](2026-11-11-installer-bundled-wheels/test-report.md) |
| 2026-11-11: Settings page, connections and passwords in the app | [Test plan](2026-11-11-settings-page/test-plan.md) | [Test report](2026-11-11-settings-page/test-report.md) |
| 2026-11-11: Audit fixes for Flows, scanners and access | [Test plan](2026-11-11-audit-fixes/test-plan.md) | [Test report](2026-11-11-audit-fixes/test-report.md) |
| 2026-11-11: Faster updates and bounded service logs | [Test plan](2026-11-11-faster-updates-bounded-logs/test-plan.md) | [Test report](2026-11-11-faster-updates-bounded-logs/test-report.md) |
| 2026-11-04: Film removed, media/ kept out of updates, quiet setup | [Test plan](2026-11-04-media-out-of-update/test-plan.md) | [Test report](2026-11-04-media-out-of-update/test-report.md) |
| 2026-11-04: ASAP week ranges past 105 weeks | [Test plan](2026-11-04-asap-weeks-past-105/test-plan.md) | [Test report](2026-11-04-asap-weeks-past-105/test-report.md) |
| 2026-10-29: Flows list filters and no sub-groups | [Test plan](2026-10-29-flow-list-filters/test-plan.md) | [Test report](2026-10-29-flow-list-filters/test-report.md) |
| 2026-10-27: Worker reports no longer time out on Flow files | [Test plan](2026-10-27-worker-report-timeouts/test-plan.md) | [Test report](2026-10-27-worker-report-timeouts/test-report.md) |
| 2026-10-26: Metronome starts promptly after an update | [Test plan](2026-10-26-startup-after-update/test-plan.md) | [Test report](2026-10-26-startup-after-update/test-report.md) |
| 2026-10-23: Python Flows write their own email body | [Test plan](2026-10-23-flow-script-email-body/test-plan.md) | [Test report](2026-10-23-flow-script-email-body/test-report.md) |
| 2026-10-19: People change their own SQL password | [Test plan](2026-10-19-own-sql-password/test-plan.md) | [Test report](2026-10-19-own-sql-password/test-report.md) |
| 2026-10-19: AGENTS.md Flow SQL write invariant | [Test plan](2026-10-19-agents-sql-invariant/test-plan.md) | [Test report](2026-10-19-agents-sql-invariant/test-report.md) |
| 2026-10-19: Users sign-in, Flow ownership and owner SQL users | [Test plan](2026-10-19-user-flow-ownership/test-plan.md) | [Test report](2026-10-19-user-flow-ownership/test-report.md) |
| 2026-10-12: Several schedule triggers per Flow | [Test plan](2026-10-12-flow-multiple-triggers/test-plan.md) | [Test report](2026-10-12-flow-multiple-triggers/test-report.md) |
| 2026-09-29: Clear problem statement and agent testing labels | [Test plan](2026-09-29-film-problem-statement/test-plan.md) | [Test report](2026-09-29-film-problem-statement/test-report.md) |
| 2026-09-29: Visual AI-to-Metronome connection | [Test plan](2026-09-29-film-ai-connection/test-plan.md) | [Test report](2026-09-29-film-ai-connection/test-report.md) |
| 2026-09-29: Two-column narrated closing comparison | [Test plan](2026-09-29-film-synced-closing/test-plan.md) | [Test report](2026-09-29-film-synced-closing/test-report.md) |
| 2026-09-29: Clear film comparison labels and dashboard removal | [Test plan](2026-09-29-film-comparison-labels/test-plan.md) | [Test report](2026-09-29-film-comparison-labels/test-report.md) |
| 2026-09-29: Natural narration and visible agent inspections | [Test plan](2026-09-29-narration-agent-motion/test-plan.md) | [Test report](2026-09-29-narration-agent-motion/test-report.md) |
| 2026-09-29: Visual Metronome film and MCP ending | [Test plan](2026-09-29-visual-film-mcp/test-plan.md) | [Test report](2026-09-29-visual-film-mcp/test-report.md) |
| 2026-09-29: Narrated Metronome film | [Test plan](2026-09-29-narrated-film/test-plan.md) | [Test report](2026-09-29-narrated-film/test-report.md) |
| 2026-09-28: In Sync film in GitHub | [Test plan](2026-09-28-in-sync-film/test-plan.md) | [Test report](2026-09-28-in-sync-film/test-report.md) |
| 2026-09-25: Excel UI test fixture queues Chrome's parallel connections | [Test plan](2026-09-25-excel-ui-fixture-backlog/test-plan.md) | [Test report](2026-09-25-excel-ui-fixture-backlog/test-report.md) |
| 2026-09-25: Python scripts run as from PowerShell; scripts in any folder | [Test plan](2026-09-25-python-desktop-session/test-plan.md) | [Test report](2026-09-25-python-desktop-session/test-report.md) |
| 2026-09-24: Python scheduler, .env credentials and script monitoring | [Test plan](2026-09-24-python-scheduler/test-plan.md) | [Test report](2026-09-24-python-scheduler/test-report.md) |
| 2026-09-21: optional Flow SQL table owner | [Test plan](2026-09-21-optional-flow-sql-owner/test-plan.md) | [Test report](2026-09-21-optional-flow-sql-owner/test-report.md) |
| 2026-09-20: automatic recorded month ranges | [Test plan](2026-09-20-recorded-month-range-import/test-plan.md) | [Test report](2026-09-20-recorded-month-range-import/test-report.md) |
| 2026-09-19: setup worker timestamp recovery | [Test plan](2026-09-19-setup-worker-timestamps/test-plan.md) | [Test report](2026-09-19-setup-worker-timestamps/test-report.md) |
| 2026-09-19: cross-platform Flow builder contract | [Test plan](2026-09-19-windows-contract-newlines/test-plan.md) | [Test report](2026-09-19-windows-contract-newlines/test-report.md) |
| 2026-09-19: managed auditor ACL recovery | [Test plan](2026-09-19-auditor-acl-recovery/test-plan.md) | [Test report](2026-09-19-auditor-acl-recovery/test-report.md) |
| 2026-09-19: monthly range controls in recorded Flows | [Test plan](2026-09-19-month-range-controls/test-plan.md) | [Test report](2026-09-19-month-range-controls/test-report.md) |
| 2026-09-17: date range controls in recorded Flows | [Test plan](2026-09-17-date-range-controls/test-plan.md) | [Test report](2026-09-17-date-range-controls/test-report.md) |
| 2026-09-17: Duplicate step in the recording editor | [Test plan](2026-09-17-duplicate-recording-step/test-plan.md) | [Test report](2026-09-17-duplicate-recording-step/test-report.md) |
| 2026-09-17: Python-script arguments and setup fixes | [Test plan](2026-09-17-python-script-arguments/test-plan.md) | [Test report](2026-09-17-python-script-arguments/test-report.md) |
| 2026-09-16: Python-script Flows | [Test plan](2026-09-16-python-script-flows/test-plan.md) | [Test report](2026-09-16-python-script-flows/test-report.md) |
| 2026-09-16: legacy Run History artifacts | [Test plan](2026-09-16-run-history-legacy-artifacts/test-plan.md) | [Test report](2026-09-16-run-history-legacy-artifacts/test-report.md) |
| 2026-09-15: automatic Flow auditor | [Test plan](2026-09-15-automatic-flow-auditor/test-plan.md) | [Test report](2026-09-15-automatic-flow-auditor/test-report.md) |
| 2026-09-15: Gemini install recovery and work folders | [Test plan](2026-09-15-gemini-install-workspace/test-plan.md) | [Test report](2026-09-15-gemini-install-workspace/test-report.md) |
| 2026-09-15: read-only data auditor | [Test plan](2026-09-15-read-only-data-auditor/test-plan.md) | [Test report](2026-09-15-read-only-data-auditor/test-report.md) |
| 2026-09-15: Gemini evidence-first flow authoring | [Test plan](2026-09-15-gemini-evidence-first/test-plan.md) | [Test report](2026-09-15-gemini-evidence-first/test-report.md) |
| 2026-09-14: isolated CI shards and Windows verifier gate | [Test plan](2026-09-14-ci-shards-windows/test-plan.md) | [Test report](2026-09-14-ci-shards-windows/test-report.md) |
| 2026-09-14: Gemini simple setup and database-wide reads | [Test plan](2026-09-14-gemini-simple-setup/test-plan.md) | [Test report](2026-09-14-gemini-simple-setup/test-report.md) |
| 2026-09-14: Gemini reporting extension | [Test plan](2026-09-14-gemini-reporting-extension/test-plan.md) | [Test report](2026-09-14-gemini-reporting-extension/test-report.md) |
| 2026-09-13: Flow topic groups | [Test plan](2026-09-13-flow-topic-groups/test-plan.md) | [Test report](2026-09-13-flow-topic-groups/test-report.md) |
| 2026-09-12: explicit Excel worksheet selection | [Test plan](2026-09-12-excel-worksheet-selection/test-plan.md) | [Test report](2026-09-12-excel-worksheet-selection/test-report.md) |
| 2026-09-12: agent guidance refresh and cross-platform verifier | [Test plan](2026-09-12-agent-guidance-refresh/test-plan.md) | [Test report](2026-09-12-agent-guidance-refresh/test-report.md) |
| 2026-09-12: Gemini field-agent workflow and diagnosis bundle tool | [Test plan](2026-09-12-gemini-field-agent/test-plan.md) | [Test report](2026-09-12-gemini-field-agent/test-report.md) |
| 2026-09-11: progress-based download and render waits; recorded-flow gate wording | [Test plan](2026-09-11-progress-based-download-waits/test-plan.md) | [Test report](2026-09-11-progress-based-download-waits/test-report.md) |
| 2026-09-11: optional recording tests | [Test plan](2026-09-11-optional-recording-tests/test-plan.md) | [Test report](2026-09-11-optional-recording-tests/test-report.md) |
| 2026-09-11: share copy settle wait and Outlook task command | [Test plan](2026-09-11-share-copy-settle-outlook-task-command/test-plan.md) | [Test report](2026-09-11-share-copy-settle-outlook-task-command/test-report.md) |
| 2026-09-11: Flow "Email the final file" step | [Test plan](2026-09-11-flow-email-file/test-plan.md) | [Test report](2026-09-11-flow-email-file/test-report.md) |
| 2026-09-11: troubleshootable Flow scripts | [Test plan](2026-09-11-troubleshootable-flow-scripts/test-plan.md) | [Test report](2026-09-11-troubleshootable-flow-scripts/test-report.md) |
| 2026-09-11: NASCA direct pywin32 reads | [Test plan](2026-09-11-nasca-direct-com-read/test-plan.md) | [Test report](2026-09-11-nasca-direct-com-read/test-report.md) |
| 2026-09-11: browser filename handoff | [Test plan](2026-09-11-browser-filename-handoff/test-plan.md) | [Test report](2026-09-11-browser-filename-handoff/test-report.md) |
| 2026-09-10: NASCA recorded-path preservation | [Test plan](2026-09-10-nasca-recorded-path/test-plan.md) | [Test report](2026-09-10-nasca-recorded-path/test-report.md) |
| 2026-09-10: NASCA browser-source recovery | [Test plan](2026-09-10-nasca-browser-source/test-plan.md) | [Test report](2026-09-10-nasca-browser-source/test-report.md) |
| 2026-09-10: NASCA active Excel session | [Test plan](2026-09-10-nasca-active-excel-session/test-plan.md) | [Test report](2026-09-10-nasca-active-excel-session/test-report.md) |
| 2026-09-10: NASCA recording validation parity | [Test plan](2026-09-10-nasca-recording-validation/test-plan.md) | [Test report](2026-09-10-nasca-recording-validation/test-report.md) |
| 2026-09-10: delivery foundation and merge gate | [Test plan](2026-09-10-delivery-foundation/test-plan.md) | [Test report](2026-09-10-delivery-foundation/test-report.md) |
| 2026-09-10: NASCA Excel-COM Flow recovery | [Test plan](2026-09-10-nasca-excel-com/test-plan.md) | [Test report](2026-09-10-nasca-excel-com/test-report.md) |
| 2026-09-10: recorded ASAP staging completion | [Test plan](2026-09-10-recorded-asap-staging-completion/test-plan.md) | [Test report](2026-09-10-recorded-asap-staging-completion/test-report.md) |
| 2026-09-10: recorded ASAP long-preamble recovery | [Test plan](2026-09-10-recorded-asap-long-preamble/test-plan.md) | [Test report](2026-09-10-recorded-asap-long-preamble/test-report.md) |
| 2026-09-10: recorded download processing regression | [Test plan](2026-09-10-recorded-download-processing-regression/test-plan.md) | [Test report](2026-09-10-recorded-download-processing-regression/test-report.md) |
| 2026-09-10: modern Excel open recovery | [Test plan](2026-09-10-modern-excel-open-recovery/test-plan.md) | [Test report](2026-09-10-modern-excel-open-recovery/test-report.md) |
| 2026-09-09: range setting on one recorded step | [Test plan](2026-09-09-range-step-advanced/test-plan.md) | [Test report](2026-09-09-range-step-advanced/test-report.md) |
| 2026-09-09: semantic week ranges and Excel-family downloads | [Test plan](2026-09-09-range-steps-excel-family/test-plan.md) | [Test report](2026-09-09-range-steps-excel-family/test-report.md) |
| 2026-09-09: Flow classification and replace-mode SQL recovery | [Test plan](2026-09-09-flow-classification-sql-recovery/test-plan.md) | [Test report](2026-09-09-flow-classification-sql-recovery/test-report.md) |
| 2026-09-09: opt-in live testing and post-#92 scope review | [Test plan](2026-09-09-testing-scope-post-92/test-plan.md) | [Test report](2026-09-09-testing-scope-post-92/test-report.md) |
| 2026-09-09: faster pull-request CI | [Test plan](2026-09-09-faster-ci/test-plan.md) | [Test report](2026-09-09-faster-ci/test-report.md) |
| 2026-09-09: discoverable recording replacement and template retargeting | [Test plan](2026-09-09-recording-replacement-retargeting/test-plan.md) | [Test report](2026-09-09-recording-replacement-retargeting/test-report.md) |
| 2026-09-09: SQL table ownership and binary recordings | [Test plan](2026-09-09-sql-table-owner/test-plan.md) | [Test report](2026-09-09-sql-table-owner/test-report.md) |
| 2026-09-09: Save recorded Flow without testing | [Test plan](2026-09-09-save-recording-without-test/test-plan.md) | [Test report](2026-09-09-save-recording-without-test/test-report.md) |
| 2026-09-09: recording dialog import | [Test plan](2026-09-09-recording-dialog-import/test-plan.md) | [Test report](2026-09-09-recording-dialog-import/test-report.md) |
| 2026-09-08: Users, TMDL Checker retirement and refresh recovery | [Test plan](2026-09-08-users-refresh-reliability/test-plan.md) | [Test report](2026-09-08-users-refresh-reliability/test-report.md) |
| 2026-09-07: Reusable recordings and downstream view refresh | [Test plan](2026-09-07-reusable-recordings-view-refresh/test-plan.md) | [Test report](2026-09-07-reusable-recordings-view-refresh/test-report.md) |
| 2026-09-07: setup shared SSO password | [Test plan](2026-09-07-setup-sso-password/test-plan.md) | [Test report](2026-09-07-setup-sso-password/test-report.md) |
| 2026-09-07: Pipeline explanation quality gate | [Test plan](2026-09-07-pipeline-explanation-quality/test-plan.md) | [Test report](2026-09-07-pipeline-explanation-quality/test-report.md) |
| 2026-09-07: Pipelines edges routed around cards | [Test plan](2026-09-07-pipeline-edge-routing/test-plan.md) | [Test report](2026-09-07-pipeline-edge-routing/test-report.md) |
| 2026-09-07: GSCM bookmark fallback navigation and import suggestion | [Test plan](2026-09-07-gscm-bookmark-fallback/test-plan.md) | [Test report](2026-09-07-gscm-bookmark-fallback/test-report.md) |
| 2026-09-06: GSCM bookmark recording | [Test plan](2026-09-06-gscm-bookmark-recording/test-plan.md) | [Test report](2026-09-06-gscm-bookmark-recording/test-report.md) |
| 2026-09-06: Luna GSCM investigation prompt | [Test plan](2026-09-06-luna-gscm-probe/test-plan.md) | [Test report](2026-09-06-luna-gscm-probe/test-report.md) |
| 2026-09-06: automatic Flow files | [Test plan](2026-09-06-automatic-flow-files/test-plan.md) | [Test report](2026-09-06-automatic-flow-files/test-report.md) |
| 2026-09-06: recorded click dispatch and technical logs | [Test plan](2026-09-06-recording-click-dispatch/test-plan.md) | [Test report](2026-09-06-recording-click-dispatch/test-report.md) |
| 2026-09-06: recording playback and diagnostics | [Test plan](2026-09-06-recording-playback/test-plan.md) | [Test report](2026-09-06-recording-playback/test-report.md) |
| 2026-09-06: optional recording checks | [Test plan](2026-09-06-optional-recording-checks/test-plan.md) | [Test report](2026-09-06-optional-recording-checks/test-report.md) |
| 2026-09-06: recording worker startup | [Test plan](2026-09-06-recording-startup/test-plan.md) | [Test report](2026-09-06-recording-startup/test-report.md) |
| 2026-09-06: managed Flow editor | [Test plan](2026-09-06-managed-editor/test-plan.md) | [Test report](2026-09-06-managed-editor/test-report.md) |
| 2026-09-06: intuitive recording | [Test plan](2026-09-06-intuitive-recording/test-plan.md) | [Test report](2026-09-06-intuitive-recording/test-report.md) |
| 2026-09-05: visual recording editor, increment 3 | [Start here: record, review, test and schedule](2026-09-05-visual-recording-editor/test-plan.md) | [Test report](2026-09-05-visual-recording-editor/test-report.md) |
| 2026-09-05: recording v2, redesign increment 2 | [Compatibility instructions](2026-09-05-recording-v2/test-plan.md) | [Test report](2026-09-05-recording-v2/test-report.md) |
| 2026-09-05: Dubai time, redesign increment 1 | [Time-policy instructions](2026-09-05-dubai-time/test-plan.md) | [Test report](2026-09-05-dubai-time/test-report.md) |
| 2026-09-05: Flows, PRs #67–#69 | [Work-PC test plan](2026-09-05-flows/test-plan.md): recording controls, dates, GSCM, browser settings, workers and portability | [Verified automated report](2026-09-05-flows/test-report.md); [live results worksheet](2026-09-05-flows/manual-results.csv), initially NOT RUN |
| 2026-09-05: testing documentation process, PR #70 | [Documentation checks](2026-09-05-testing-process/test-plan.md) | [Documentation report](2026-09-05-testing-process/test-report.md) |

Historical releases retain their original tests and results; the older
date-batching tests describe that historical release, not current supported
execution. Historical work-PC instructions are not a standing requirement.
