# 2026-12-08: GitHub tokens in Users, read by Flow scripts and described at /llms.txt: test plan

- Change/PR: link in the PR's testing section. Each person saves a GitHub
  Enterprise token in **Users**. Python scripts of a Flow that person owns read
  it as `METRONOME_GITHUB_TOKEN`. Metronome's address points a coding assistant
  to `/llms.txt`, which says where the token is and how to reference it.
- Code baseline: `main` at `b55c5b1`
- Related report: [test-report.md](test-report.md)
- Intended environments: Linux, Python 3.13 checkout-owned `.venv`, Node 22,
  Chromium; synthetic fixtures only. Every token is fictional and no GitHub
  server is contacted.

## Prerequisites and test data

Each test builds its own SQLite database and a temporary settings file.
People (Maya, Omar, Sofia) and tokens (`ghe_fictional…`) are invented. Scripts
run with the test interpreter; the signed-in Windows session is replaced by
starting the real launcher (`app/flow_desktop_host.py`) as a separate process,
as `tests/test_flow_desktop_session.py` already does.

## Test cases

| ID | Prerequisites and exact actions | Expected result | Evidence |
| --- | --- | --- | --- |
| G-01 | Host PC saves a token pasted with surrounding spaces and a line break, lists people, reads `/llms.txt`, then clears it | The settings file gains one `DG_USER_GITHUB_TOKEN_<id>` line holding the trimmed token and keeps its other lines and line endings; no response or Event Log entry contains the token; clearing removes the line | `test_token_is_saved_in_the_settings_file_and_never_returned` |
| G-02 | Save a token with a space, a line break, a tab, only spaces, nothing, 1025 characters; save and clear for a person who does not exist | 422 each time, 404 for the missing person, nothing written | `test_token_must_be_one_word_and_the_person_must_exist` |
| G-03 | A colleague signed in as Maya saves her token, tries Omar's, and a computer signed in as nobody tries Maya's | Maya's saves and is logged under her name; the others answer 403 naming the host PC and write nothing | `test_people_change_only_their_own_token` |
| G-04 | Change the SQL username of a person with both a SQL password and a token; delete the person | The password is cleared and the token kept; deleting removes the token line | `test_token_survives_profile_changes_and_goes_with_the_person` |
| G-05 | Save with no settings file, then with one that does not exist | 409 with the reason; no file is created | `test_without_a_settings_file_a_token_is_refused_not_lost` |
| G-06 | Build a step environment from one holding two people's tokens, a leftover `METRONOME_GITHUB_TOKEN` and a leftover owner id; for an owner, no owner, and an owner without a token; in both modes | The owner's token is the only one present, under `METRONOME_GITHUB_TOKEN`; without an owner or a token the variable is absent; the step request names the owner id, never the token | `test_a_step_gets_its_owners_token_and_nobody_elses` |
| G-07 | A run-only job on a worker whose own environment holds a stale token: run before the owner saves one, after, for an unassigned Flow, and after clearing; then mask a line that prints the token | `None`, the saved token (no restart), `None`, `None`; the live log and worker reports show `[redacted]` | `test_worker_reads_the_owners_token_at_run_time_and_masks_it` |
| G-08 | A file-producing script writes what it sees | The owner's token and no `DG_USER_GITHUB_TOKEN_*` name | `test_file_producing_scripts_get_the_owners_token_too` |
| G-09 | Save a Python-script Flow with an owner and build its job; read the owner of a job queued before this change | `job["flow"]["owner_person_id"]` is the owner; the older job has no owner and so gets no token | `test_job_names_the_flow_owner` |
| G-10 | A run-only job through the desktop launcher, whose session has its own `METRONOME_GITHUB_TOKEN`; the settings file holds two people's tokens; owner 7, no owner, owner 11 | The script sees owner 7's token from the settings file, then nothing, then nothing; never the session's value or another person's | `test_session_script_gets_the_flow_owners_github_token_read_from_the_settings_file` |
| G-11 | `GET /` and `GET /llms.txt` | The page starts with a note naming `/llms.txt` and the variable, and carries a `rel="help"` link and a `<noscript>` pointer; the guide is Markdown with the `os.environ` line, the Users address and the checks | `test_the_address_leads_an_assistant_to_the_guide` |
| G-12 | `/llms.txt` from a computer signed in as nobody; from Maya's computer without a browser key before and after she saves a token | "has not chosen a person"; then her name and id with "have not saved" and "do not paste"; then "is saved"; never the token | `test_guide_says_whose_token_applies_from_this_computer` |
| G-13 | Users page as a colleague without a SQL username: add a token, submit empty, submit one with a space, fail the save once, save, change, clear | Column **GitHub token**; each refusal is said beside the button and the entry kept; saved shows asterisks and the token is not in the page; cleared shows **Not set** | `test_colleague_saves_and_clears_only_their_own_github_token` |
| G-14 | Users page as the host PC: save a token for someone, fail the request once, retry, reopen, clear | "…was saved, but the GitHub token was not" with the entry kept; then asterisks; **Clear GitHub token** returns the row to **Not set** | `test_host_saves_and_clears_a_github_token_for_someone` |
| G-16 | A run-only script prints its token to stdout and stderr, exits 0 and then non-zero, with the worker's reporting-step redaction switched off (as for a generated `run_flow.py`, which logs progress events directly) | No progress event and no failure message contains the token; both show `[redacted]` | `test_a_script_that_prints_its_token_leaves_it_in_no_record` |
| G-17 | The desktop launcher relays output in which the token arrives whole, twice, cut across two and three reads, or only begun; and output with no token | Every occurrence is `[redacted]`, also when cut by a read; other output is unchanged and is not held back | `test_the_desktop_launcher_masks_a_token_cut_in_two_by_a_read`; the `raw [redacted]` line in G-10 |
| G-15 | Existing Users, SQL password, desktop-session and Python-script Flow tests | Unchanged behaviour | Files listed under Automated checks |

## Automated checks

```bash
python tools/check.py verify \
  --test tests/test_user_github_tokens.py --test tests/test_users_browser.py \
  --test tests/test_user_sql_passwords.py --test tests/test_people.py \
  --test tests/test_flow_desktop_session.py --test tests/test_flow_python.py \
  --syntax app/github_tokens.py --syntax app/flow_python.py --syntax app/flow_worker.py \
  --syntax app/flow_desktop_host.py \
  --syntax app/routers/people.py --syntax app/routers/flows.py --syntax app/main.py \
  --syntax app/models.py --syntax app/static/users.js
```

Final-head CI (`Merge ready`) is the full regression.

## Usability evidence

The token follows the SQL password already on the Users page: one more column,
one more button on a person's own row, one more field in the host PC's editor.
No screen or step is added and nobody has to decide anything new, so this is
not a materially changed journey. G-13 and G-14 walk every changed control in
Chromium against the real `app/static` page with fictional responses, including
the refusals, a failed save and its retry.

## Acceptance and cleanup

Accepted when G-01 to G-17 pass and final-head CI passes. Nothing to clean up:
every fixture is temporary. Rollback: revert the PR. Saved
`DG_USER_GITHUB_TOKEN_<id>` lines then stay in the settings file; an older
build does not use them, and they can be deleted by hand.
