# 2026-12-08: HTML Reports tab; Metronome pulls, the repository's script does the rest: test report

- Plan: [test-plan.md](test-plan.md)
- Change/PR: link in the PR's testing section
- Evidence cutoff (UTC): 2026-12-08 12:05
- Tested code revision: the commit that adds this package, on `main` at
  `11b77a7` (tested as the working tree before commit)
- Environment: Linux 6.18 (cloud container), Python 3.13.18 checkout-owned
  `.venv`, Node 22.23, Git 2.43.0, Playwright 1.63.0 driving the container's
  Chromium. No Windows, no GitHub server, no PostgreSQL server
- Overall finding: every planned case passes (automated, synthetic). No real
  token, GitHub repository or Windows worker is exercised; see the limitations.

## What was asked

The owner asked for an **HTML Reports** tab inside Flows where a repository is
added by pasting its link, each repository is one line, and the refresh time is
chosen on the line: a schedule, or after a chosen materialized view is
refreshed. The person who adds a report owns it and the owner's GitHub token is
used. A setting names the script in each repository. In the owner's words:
"Metronome pulls, then its script. That's it", so the script also runs
standalone from a manually pulled clone, and scripts read credentials from
Metronome's environment. The Test button and the separate controller go.
`/llms.txt` gets a lean section on the script.

## Change

- New tab **Flows > HTML Reports** (`app/static/app.js`, `style.css`): add by
  link, one line per report, inline **Manual only / Daily / Weekly / After a
  view refreshes**, Run, Stop, Run history, Remove. HTML reports no longer
  appear in the main Flows list; the **HTML report** card under **Create flow**
  opens the tab.
- New runner `app/html_report_runner.py`: clone or reset Metronome's copy to
  the default branch, then run the repository's script; the exit code is the
  script's. Git is signed in with the owner's token through environment
  configuration scoped to the repository's host, inherited by the script.
- `app/html_reports.py`, `app/routers/flows.py`: the command is built on the
  server from the link and the one setting; a report needs an owner with a
  saved token to be added or run; dry run, live mode and the controller
  preview are removed; an HTML report has no remote test.
- View trigger: after Metronome refreshes a materialized view (Flow SQL step,
  source Refresh button, pipeline run) the reports waiting for it are queued
  with trigger type `view`.
- Settings: one **Refresh script in each repository** replaces the six
  controller settings, which a migration deletes.
- `/llms.txt`, `docs/html_reports.md` (with a template script), `README.md`,
  `docs/python_script_flows.md` and the preview describe the new design.

## Executed checks

| Check/case IDs | Command or procedure | Revision/environment | Result/counts/duration | Evidence |
| --- | --- | --- | --- | --- |
| H-01 to H-18, H-21 | The `python tools/check.py verify` command in the plan | Working tree on `11b77a7`, Linux | PASS: 238 passed, 0 failed, 1 skipped, 54.7 s. 2 warnings, both deprecation notices from the installed Starlette test client | `.test-runs/20261208T114542638Z-3330-43c4a30a/result.json` |
| H-19 and the other Node contract tests | `for f in tests/*.mjs; do node "$f"; done` | Working tree on `11b77a7`, Node 22.23 | PASS: 30 of 31 files. `tests/test_gemini_extension.mjs` fails; see findings | Console output |
| H-20 | Playwright script (kept outside the repository) against `uvicorn app.main:app` on `127.0.0.1` with a scratch database and settings file | Working tree on `11b77a7`, Chromium, 1360 × 900 | PASS: every step below as expected, no page or console error | Console output; two screenshots kept outside the repository |
| Preview | Open `docs/previews/html-report-git-refresh.html`, press Run | Working tree | PASS: no Test button, no page error | Console output |

## Unperformed or blocked in-scope checks

| IDs | Status | Reason | Next action |
| --- | --- | --- | --- |
| Full regression | NOT RUN | Final-head CI runs after this file is committed | Record the `Merge ready` run URL and head SHA in the PR before merging |

## Usability evidence

H-20, on the real tab with fictional people and a fictional link.

1. Host PC with no person chosen: "Choose your name in Metronome first: a
   report needs an owner." Pressing **Add report** repeats it and adds nothing.
2. Signed in as Omar, who has no token: "Save your GitHub token in Users first.
   Metronome pulls this report with its owner's token."
3. Signed in as Ana: "You become the report's owner. Every refresh pulls the
   repository with the owner's GitHub token." "not a link" is refused with an
   example link and stays in the field. A `.git` link is added as
   `sales_daily_html` with "added with you as its owner. Press Run to refresh
   it now, or choose when it refreshes." The same link again:
   "sales_daily_html is already in the list."
4. **Daily** shows a time field and **Saved**; 06:30, then **Weekly** with
   Wednesday checked and Monday unchecked. The server holds weekly, 06:30,
   Wednesday, active, owner Ana.
5. **After a view refreshes** with no scanned views: "Metronome knows no
   materialized views yet. Run the PostgreSQL scan first." Nothing is saved
   until a view is chosen; the server still holds the weekly schedule.
6. **Run** asks: `Refresh "sales_daily_html" now?` and "Metronome pulls the
   repository, then runs refresh_and_deploy.py, which can commit and push the
   report." Cancel: "Run cancelled. Nothing was queued." Confirm: the line
   shows QUEUED, **Open the live log** and **Stop**.
7. **Stop**: the line shows CANCELLED with "Cancelled by user before a worker
   started this run." and **Run** returns.
8. The main Flows list does not show the report; **Run history** opens with
   its run; **Reports** lists it as kind HTML with Ana as owner.
9. **Create flow > HTML report** opens the HTML Reports tab.
10. **Remove**, typing the name: back on the tab with "No HTML reports yet.
    Paste a repository link above to add the first one."

## Findings, limitations and retests

- `tests/test_html_reports.py` and `tests/test_html_reports_display.mjs` were
  rewritten where they asserted the controller design the owner asked to
  replace (controller settings, dry run and live, the three-step builder).
  Tests of behaviour that stays (stage parsing, timeline, Reports entry, Power
  BI isolation) are kept with their assertions.
- The automated review of the first head (`843cef9`) found two real gaps in
  the tab, both fixed in the next commit and covered by new assertions in
  `tests/test_html_reports_display.mjs` (rerun: pass). A monthly schedule or
  extra trigger times saved by the earlier builder were shown as **Manual
  only** while still running; the line now shows **Monthly, day N** and "Plus N
  more saved time(s)" and keeps them until another option is chosen. And a
  scheduled or view-triggered refresh skipped after an earlier success hid its
  reason; the line now shows it under the last result.
- `tests/test_flow_activity_polling.mjs` failed during development because the
  shared workspace binding called the new tab's binder and a new line shadowed
  the one it inspects. The tab now binds itself and the test passes unchanged.
- `tests/test_gemini_extension.mjs` fails in this container on an unchanged
  checkout of `11b77a7` as well; this change touches nothing it reads.
- The one skip is `tests/test_python_scripts_preview.py`'s browser walk: the
  `.venv` Playwright has no matching browser in this container. Final-head CI
  runs it.
- Synthetic only. The pull and push were proven against local bare
  repositories over file paths; the token header was checked as environment
  configuration, not against a GitHub server, so nothing here proves a real
  token authenticates or that the company GitHub accepts the Basic header
  form. No run was executed by a Windows worker in the signed-in session.
- A view refreshed outside Metronome does not trigger a report; Metronome does
  not see it. The docs say so.
- The script runs with the worker's Python and whatever is installed in it;
  Metronome installs no requirements.
- Existing HTML report Flows keep their line but need the script in their
  repository and a saved owner token before their next run succeeds.
- Metronome's copy is reset on every run: anything a script leaves unpushed is
  discarded by the next run, by design.

## Merge evidence

Final-head CI is pending at this cutoff. The PR's testing section records the
`Merge ready` run URL, the tested head SHA and its result before the
head-pinned merge.
