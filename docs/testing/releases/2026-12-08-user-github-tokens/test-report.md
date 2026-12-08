# 2026-12-08: GitHub tokens in Users, read by Flow scripts and described at /llms.txt: test report

- Plan: [test-plan.md](test-plan.md)
- Change/PR: link in the PR's testing section
- Evidence cutoff (UTC): 2026-12-08 06:14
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
- The token is masked in the live run log and in what the worker reports.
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
| G-01 to G-12, G-15 | The `python tools/check.py verify` command in the plan | Working tree on `b55c5b1`, Linux | PASS: 87 passed, 0 failed, 11 skipped, 49.7 s. The 11 skips are every test in `tests/test_users_browser.py` (see the next row). 2 warnings, both deprecation notices from the installed Starlette test client | `.test-runs/20261208T061303971Z-3541-b8d72401/result.json` |
| G-13, G-14 and the nine existing Users browser tests | `.venv/bin/python -m pytest tests/test_users_browser.py` with a scratch plugin (kept outside the repository) that starts this container's Chromium with `--no-sandbox` | Working tree, Chromium 158, 1440 × 1000 | PASS: 11 passed, 0 skipped, 20.7 s | Console output; three screenshots kept outside the repository |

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

## Merge evidence

Final-head CI is pending at this cutoff. The PR's testing section records the
`Merge ready` run URL, the tested head SHA and its result before the
head-pinned merge.
