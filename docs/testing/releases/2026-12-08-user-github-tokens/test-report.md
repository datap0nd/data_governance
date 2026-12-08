# 2026-12-08: GitHub tokens in Users, read by Flow scripts and described at /llms.txt: test report

- Plan: [test-plan.md](test-plan.md)
- Change/PR: link in the PR's testing section
- Evidence cutoff (UTC): 2026-12-08 06:21
- Tested code revision: the commit that adds this package, on `main` at
  `b55c5b1` (tested as the working tree before commit)
- Environment: Linux 6.18 (cloud container), Python 3.13.18 checkout-owned
  `.venv`, Node 22.23, Playwright 1.62.0 driving Chromium 158. No Windows, no
  GitHub Enterprise server
- Overall finding: every planned case passes (automated, synthetic). No real
  token, GitHub server or Windows desktop session is exercised; see the
  limitations.

## What was asked

The owner asked for two things: people can put their GitHub Enterprise token
in Metronome's Users and reference it in their scripts; and when someone sends
Metronome's address to their coding assistant, the assistant quickly finds
where the token is and references it properly.

## Change

- **Users** has a **GitHub token** column. A person saves, replaces or clears
  their own from their row (no SQL username needed); the host PC does it for
  anyone in the profile editor. The token is kept in the settings file as
  `DG_USER_GITHUB_TOKEN_<person id>`, shows only as asterisks, is never
  returned by the API, is logged without its value and is removed with the
  person.
- Every script of a Python-script Flow, in both modes, is handed its Flow
  owner's token as `METRONOME_GITHUB_TOKEN`, read from the settings file when
  the step starts. Every `DG_USER_GITHUB_TOKEN_*` name is removed from the
  script's environment, so it gets its owner's token and nobody else's. No
  owner or no saved token means no variable; nothing is substituted.
- The job names the Flow owner (`flow.owner_person_id`). A step started in the
  signed-in Windows session is told the owner id; the launcher reads the token
  from the settings file itself, so the token is not written into the step
  request on disk.
- A token a script prints is replaced with `[redacted]` where the output is
  first read: in `flow_python.run_process` for a script the worker starts, and
  in the desktop launcher's relay for one started in the signed-in session.
  Nothing after that point (live log, step records, failure messages, spool
  files, a generated `run_flow.py`'s logs) holds it. The live log and worker
  reports also mask it, as a second layer.
- `GET /llms.txt` is a short Markdown guide for coding assistants: where the
  token is saved, the variable, an example, the rules (never print, hardcode
  or ask for it in chat) and, from the computer that asks, who is signed in
  and whether their token is saved. `index.html` opens with a note pointing to
  it, plus a `rel="help"` link and a `<noscript>` pointer, because the page
  itself is a JavaScript app an assistant cannot read.
- `README.md` and `docs/python_script_flows.md` describe all of it.

## Executed checks

| Check/case IDs | Command or procedure | Revision/environment | Result/counts/duration | Evidence |
| --- | --- | --- | --- | --- |
| G-01 to G-12, G-15 (first head) | The `python tools/check.py verify` command in the plan, without `app/flow_desktop_host.py` | Working tree on `b55c5b1`, committed as `b1041d1`, Linux | PASS: 87 passed, 0 failed, 11 skipped, 49.7 s | `.test-runs/20261208T061303971Z-3541-b8d72401/result.json` |
| G-13, G-14 and the nine existing Users browser tests | `.venv/bin/python -m pytest tests/test_users_browser.py` with a scratch plugin (kept outside the repository) that starts this container's Chromium with `--no-sandbox` | Working tree committed as `b1041d1`, Chromium 158, 1440 × 1000. No file the page loads changed afterwards | PASS: 11 passed, 0 skipped, 20.7 s | Console output; three screenshots kept outside the repository |
| G-01 to G-12, G-15 to G-17 (after the review fix) | The `python tools/check.py verify` command in the plan | Working tree on `b1041d1`, Linux | PASS: 89 passed, 0 failed, 11 skipped, 48.2 s. The 11 skips are every test in `tests/test_users_browser.py` (previous row). 2 warnings, both deprecation notices from the installed Starlette test client | `.test-runs/20261208T061959805Z-6591-837c0672/result.json` |

## Unperformed or blocked in-scope checks

| IDs | Status | Reason | Next action |
| --- | --- | --- | --- |
| Full regression | NOT RUN | Final-head CI runs after this file is committed | Record the `Merge ready` run URL and head SHA in the PR before merging |

## Usability evidence

G-13 and G-14 are the walk, on the real Users page with fictional responses.

1. Colleague, own row: **Add GitHub token** opens **Your GitHub token** with
   the field focused, typed as a password, and help naming
   `METRONOME_GITHUB_TOKEN`.
2. **Save token** with nothing typed: "Paste your GitHub token." beside the
   button. With "two words": "A GitHub token cannot contain spaces, line
   breaks or control characters." Nothing is sent.
3. A failed save: "Could not save. Your entry is still here." and the entry is
   still in the field; the second **Save token** succeeds.
4. Saved: "Your GitHub token was saved.", the row shows asterisks, focus
   returns to the row's button, now **Change GitHub token**, and the token is
   nowhere in the page.
5. **Clear GitHub token**: "Your GitHub token was cleared. Scripts of your
   Flows no longer receive METRONOME_GITHUB_TOKEN." and the row reads
   **Not set**.
6. Host PC, **Edit**: the same refusal for a token with a space; a failed
   request reads "Sofia Rivera was saved, but the GitHub token was not" with
   the entry kept; the retry saves; reopening shows an empty field with
   "saved · type to replace"; **Clear GitHub token** returns the row to
   **Not set** and removes the button.

No page error on any load. After the first walk the `/llms.txt` link under the
table was given the teal accent colour instead of the browser default, and the
browser tests were rerun on that code.

## Findings, limitations and retests

- The automated review of the first head (`b1041d1`) found two ways a script
  that prints its token could leave it in a record, and both were real. A
  generated `run_flow.py` writes progress events, with script output, straight
  to its log without the worker's reporting-step redaction. And on Windows the
  launcher rereads the settings file for each step while the worker's
  redaction knew only the token saved when the run began. The token is now
  masked where the output is first read (G-16, G-17), which closes both
  without depending on a later step. One new test first failed because its
  script printed the token at the end of a 70,000-character line, which the
  existing 8,000-byte line cap cuts off entirely; the test now prints a short
  line and passes.
- A line longer than 8,000 bytes is cut by the existing cap before masking, so
  a token straddling that cut would leave its first part in the log.

- The Users browser tests are skipped by `tools/check.py` in this container:
  its Chromium starts only without its sandbox, which the shared launch helper
  does not request. They were run directly instead (second row above).
  Final-head CI runs them with its own browser.
- Synthetic only. No real token was used and no GitHub Enterprise server was
  contacted, so nothing here proves a token authenticates. The signed-in
  Windows session is stood in for by the real launcher started as a separate
  process on Linux.
- Removing other people's tokens from a script's environment prevents
  accidents, not a determined script: a script runs as the Metronome account,
  which can read the settings file. This is the existing trust model for
  Python-script Flows ("configure trusted scripts only") and the docs say so.
- Metronome does not store the GitHub Enterprise address; scripts name it.
- A worker from before this change does not set `METRONOME_GITHUB_TOKEN`, so a
  script that needs it fails on the missing name until that worker is updated.
- `/llms.txt` tells an assistant who is signed in by the computer's address
  when the request carries no browser key. An assistant that fetches from a
  different computer than the user's browser is told nobody is signed in, and
  to ask the user.
- Only Python-script Flows receive the token. Transformation scripts of
  portal, Outlook and file Flows are unchanged.

## CI on the first head and the date-dependent test

- On `b1041d1`, run 48000692456 failed in Python shard 0 on
  `tests/test_log_housekeeping.py::test_anyone_sees_log_usage_but_only_the_host_pc_cleans_up`
  (`assert (2, 3145728, 0) == (1, 2097152, 1048576)`), so `Merge ready` failed.
- The same test has failed on `main` in every scheduled run since at least
  2026-12-03, and fails on an unchanged checkout of `b55c5b1`. It is not
  caused by this change.
- Cause: the test stamps its files relative to a fixed 2026-11-11, but the
  route it calls prunes against the real clock. Since 2026-11-25 the "current"
  log is older than the 14 kept days, so the prune correctly deletes it too.
  The application is behaving as designed; the test's dates expired.
- Fix: that one test now stamps its files relative to the real clock. Its
  assertions are unchanged. `python tools/check.py verify --test
  tests/test_log_housekeeping.py`: 16 passed
  (`.test-runs/20261208T062212019Z-7619-5afbf6ff/result.json`).

## Merge evidence

Final-head CI is pending at this cutoff. The PR's testing section records the
`Merge ready` run URL, the tested head SHA and its result before the
head-pinned merge.
