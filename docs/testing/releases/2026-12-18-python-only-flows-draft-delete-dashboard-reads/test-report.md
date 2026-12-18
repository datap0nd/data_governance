# New Flows are Python-only, delete all draft Flows, Dashboard report rows fit the page: test report

- Plan: [test-plan.md](test-plan.md)
- Change/PR: the pull request that carries this package; its testing section records the final CI run.
- Evidence cutoff (UTC): 2026-12-18 06:52
- Tested code revision: `144db7e157c32ff20ccdafac4f320277f75afc2f`. It is `85f218f` (the application and its tests)
  plus one added browser check; the application files are identical in both.
- Environment: Ubuntu 24.04.5, Python 3.13.18 in the checkout-owned `.venv`
  (pytest 9.1.1, FastAPI 0.141.1, Playwright 1.62.0), Node 22.23.5, headless
  Chrome for Testing 158.0.8127.88.
- Overall finding: every automated and synthetic browser check that this
  container can run passed on `144db7e`. Six recorded-Flow cases that need
  Microsoft Edge or Google Chrome could not start here, on this change or on
  unmodified `main`; they are left to final-head CI.

## Executed checks

| Check/case IDs | Command or procedure | Revision/environment | Result/counts/duration | Evidence |
| --- | --- | --- | --- | --- |
| T-01 to T-14 except the Edge/Chrome cases | The `tools/check.py verify` command in the plan | `144db7e`, environment above | PASS, 98 passed, 0 skipped, 2 warnings, 31.0 s | `.test-runs/20261218T065108730Z-9720-87882c72/result.json` |
| The same command before T-14 was added | as above | `85f218f` | PASS, 97 passed, 2 warnings, 32.0 s | `.test-runs/20261218T064834447Z-7701-c59f8407/result.json` |
| Syntax | `--syntax` on the two routers and three scripts, same command | `144db7e` | PASS | same result |
| T-06, T-11, T-12 and neighbouring list and display contracts | The seven `node tests/test_*.mjs` files in the plan | `144db7e`, Node 22.23.5 | PASS, 7 of 7 files | console |
| T-13, full recorded-Flow files | `verify` with the five recorded-Flow files and the rest of the affected set | working tree later committed unchanged as `85f218f` | 159 passed, 6 failed: all six are browser launches of Edge or Chrome, which this container does not have | `.test-runs/20261218T064540108Z-4372-d0e5baa2/result.json` |
| Baseline for those six | The same six test IDs on unmodified `75bdbf9` | `75bdbf9` | 6 failed in the same way | `.test-runs/20261218T064634106Z-5674-e3220be6/result.json` |
| Neighbouring suites | `verify` with `tests/test_flow_owners_preview.py`, `tests/test_flow_triggers_preview.py`, `tests/test_settings_dashboard_browser.py`, `tests/test_html_reports.py`, `tests/test_data_overview.py` | working tree later committed unchanged as `85f218f` | PASS, 93 passed | `.test-runs/20261218T064729718Z-5903-59a4cbec/result.json` |
| T-14 red before green | The T-14 case with the dialog's Escape guard switched off | working tree, guard disabled | FAIL, 1 of 1, as intended: Escape closed the dialog mid-delete | console |
| T-11 red before green | `tests/test_dashboard_reads_browser.py` with the stylesheet of `75bdbf9` put back | working tree, old `data_validation.css` | FAIL, 4 of 4, as intended: the list is wider than its panel | `.test-runs/20261218T064514530Z-3595-9abd39ce/result.json` |

The two warnings are the known deprecation notices of the Starlette test client
(`httpx` and `anyio.abc.BlockingPortal`), which other suites here also raise.
All Flows, scripts, people and table names are fictional, and every browser
check is synthetic. The local Chromium is build 1243, one build newer than the
one Playwright 1.62.0 downloads; CI uses its own installed browsers.

## Unperformed or blocked in-scope checks

| IDs | Status | Reason | Next action |
| --- | --- | --- | --- |
| Six Edge/Chrome cases of T-13: `test_flow_recordings.py::test_same_portable_pipeline_runs_real_download_on_both_browsers[msedge]`, `::test_ui_can_review_gscm_without_code_and_keeps_portal_default_date`, `::test_ui_repairs_a_recycled_gscm_row_as_an_exact_bookmark_target`, `::test_ui_prefills_the_recorded_bookmark_text_when_choosing_the_favorite_target`, `test_recording_controls.py::test_review_controls_survive_polling_errors_and_finish_without_closing_chrome`, `::test_worker_icon_moves_and_respects_reduced_motion` | BLOCKED | No Microsoft Edge or Google Chrome in this container | Final-head CI installs both and runs them |
| `tests/test_gemini_extension.mjs` | BLOCKED | Its Node packages are not installed in this container; the extension is not changed by this pull request | Final-head CI runs it after `npm ci` |
| Full regression on Ubuntu and Windows | NOT RUN | Runs on the pull request's final head | Record the `Merge ready` run and head SHA in the PR testing section |

## Usability evidence

Synthetic browser walks on `144db7e`, headless Chrome for Testing 158.

- **Create flow** (1440 px): two cards, **Python scripts** and **HTML report**,
  under "Choose what the flow runs"; the line beside the heading says existing
  website, Outlook and file flows keep running. Python scripts opens the Python
  builder; Cancel returns to the list.
- **Delete all draft flows** (1440 px): the button sits at the right of the
  filters on **Draft flows** only. The dialog names the Flows, says what stays on
  disk, and arms its red button only when `DELETE` is typed exactly; Cancel and
  Escape close it with nothing deleted. While deleting, a line says which Flow is
  in progress and the dialog cannot be closed. Success closes it, shows "3 draft
  flows deleted; files on disk were kept." and leaves the page on **Draft
  flows**. A refused Flow is named with the server's reason and **Close** takes
  the keyboard.
- **Dashboard** (1280 and 1600 px): with a report reading 30 tables the list was
  9,536 px wide in a 1,214 px panel before the change and is 1,214 px after it,
  closed and opened. **and N more** and **Show fewer** keep the keyboard focus.

## Findings, limitations and retests

- A first run of the new Dashboard assertions failed: the button's
  `aria-expanded` was empty when nothing was searched. Fixed before commit; the
  assertion and the browser check now pass.
- A first run of T-07 expected the dialog in creation order; the list is in the
  order the Flows page shows, by name. The expectation was corrected, not the
  product.
- Assertions changed because the behaviour changed, each on purpose:
  `tests/test_flow_local_file.py` now requires that the **From file** card is
  absent, and `tests/test_python_scripts_preview.py` expects two picker cards
  instead of six. No test was removed, skipped or loosened.
- Recorded-Flow tests no longer call the draft route for set-up, because it now
  refuses. `recorded_draft` in `tests/test_flow_recordings.py` builds the same
  Flow through the same internal functions; one case in
  `tests/test_recording_templates.py` now reaches the template list's own
  ASAP/GSCM guard instead of the route's.
- The builders for website, Outlook and file Flows are kept for editing the
  Flows that exist. Their new-Flow branches (for example **Start from an existing
  flow** in the website builder) can no longer be reached from the page and the
  server refuses what they would send; they are not removed here because earlier
  preview walks still exercise them.
- Not changed, and affected: the separate Gemini command-line extension
  (`integrations/metronome-gemini`) creates recorded, Outlook and file Flows
  through these two routes. It will now be told the reason by the server; its
  tools, documentation and tests still describe creating them.
- Deleting drafts keeps each Flow's folder, as a single delete always has. A new
  Flow cannot take the name of a deleted one while that folder is still there
  (HTTP 409, "A folder with this name already exists").

## Merge evidence

Final-head CI is pending at this cutoff. The pull request's testing section
records the `Merge ready` run URL, the tested head SHA and the result; its merge
record supplies the merge SHA.
