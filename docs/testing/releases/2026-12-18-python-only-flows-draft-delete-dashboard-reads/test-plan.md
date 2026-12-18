# New Flows are Python-only, delete all draft Flows, Dashboard report rows fit the page: test plan

- Change/PR: one pull request with three owner requests of 18 December 2026.
  1. **New Flows are Python-only.** **Create flow** offers **Python scripts** and
     **HTML report** (a Python Flow that runs a repository's script). `POST
     /api/flows` refuses every other source type with HTTP 400 and the reason,
     and `POST /api/flows/recordings/draft` refuses outright. Website (catalog
     and recorded), Outlook and file Flows saved earlier keep running and stay
     editable.
  2. **Delete all draft flows.** On **Flows > Draft flows**, one confirmed dialog
     deletes every draft shown.
  3. **Dashboard.** Under **HTML reports**, a report names the first three tables
     it reads with the rest behind **and N more**, and the list no longer needs a
     horizontal scroll bar.
- Code baseline: `75bdbf9` (`main`); implementation `85f218f`, with one more browser check in `144db7e`.
- Related report: [test-report.md](test-report.md)
- Intended environments: Linux with Python 3.13 and the locked `.venv`, Node 22,
  and headless Chromium for the synthetic browser checks. Final-head CI runs the
  full collection on Ubuntu and Windows.

## Prerequisites and test data

`python tools/check.py setup` once. Every case uses a temporary SQLite database
and Flows folder with fictional Flows, scripts, people and table names. The
browser checks are synthetic: T-06 to T-10 drive the production Flows page
against the real Flows routes and that temporary database; T-11 and T-12 drive
the production Dashboard with fictional HTTP responses.

## Test cases

| ID | Prerequisites and exact actions | Expected result | Evidence |
| --- | --- | --- | --- |
| T-01 | `POST /api/flows` with a complete Outlook, file, website (catalog), recorded website body, and a website body with no `source_type` | HTTP 400, detail "New Flows are created from Python scripts. Existing website, Outlook and file Flows keep running and can still be edited."; no Flow row saved | `tests/test_flow_python_only.py` |
| T-02 | `POST /api/flows/recordings/draft` for an ASAP site | HTTP 400 with the same detail; no Flow and no report row saved | same file |
| T-03 | `POST /api/flows` with a Python Flow | HTTP 200, the Flow and its folder exist | same file |
| T-04 | `PUT /api/flows/{id}` on an Outlook Flow saved earlier, then build its job | HTTP 200, the change is saved, the job is still an Outlook job | same file |
| T-05 | `PUT` a Python Flow with an Outlook body | HTTP 409; the Flow stays Python | same file |
| T-06 | Flows page: **Create flow** | Two cards, **Python scripts** and **HTML report**; no Outlook, From file, Record a portal flow or Website report card; Python scripts opens the Python builder; a direct Outlook `POST` from the page is refused and saves nothing | `tests/test_flow_drafts_delete_browser.py`, `tests/test_python_scripts_preview.py` |
| T-07 | Flows page with one production and three draft Flows (two Python, one Outlook, one of them active). Open **Draft flows**, **Delete all draft flows**, type `delete`, then `DELETE`, then **Cancel** | The button is absent on **Production**. The dialog is titled "Delete 3 draft flows?", names the three, says folders and files stay on disk and that the active one is paused first; the delete button stays disabled until `DELETE` is typed exactly; Cancel deletes nothing | `tests/test_flow_drafts_delete_browser.py` |
| T-08 | As T-07, confirm | The three drafts are gone from the database, the production Flow remains, the three Flow folders are still on disk, the page stays on **Draft flows** and says "No draft flows", the button is gone | same file |
| T-09 | One draft has a queued run. Open the dialog and confirm | The dialog names that Flow as kept, deletes the other two, and the kept Flow is still saved | same file |
| T-10 | The server refuses one delete with HTTP 409 | "2 of 3 deleted. Not deleted: Trial inbox: A recording is in progress for this Flow."; the input and delete button are hidden, **Close** returns to **Draft flows** where the kept Flow is listed and the button is offered again | same file |
| T-14 | Open the dialog and press Escape. Open it again, confirm, and send Escape while the first delete is still in progress | Before deleting, Escape closes the dialog and nothing is deleted. While deleting, a line reads "Deleting 1 of 3: Trial inbox", Cancel and the delete button are disabled and Escape leaves the dialog open; the three drafts are then deleted | same file |
| T-11 | Dashboard at 1280 and 1600 px wide with reports reading 1, 14 and 30 tables. Open **HTML reports**; click **and 27 more**, then **Show fewer** | The first three tables are named and the rest are not; a report reading one table has no button; opening names all 30, keeps the keyboard on the button and leaves the other report closed; in every state the list and the page need no horizontal scroll | `tests/test_dashboard_reads_browser.py`, `tests/test_data_overview_page.mjs` |
| T-12 | Dashboard: search for a table that sits behind **and N more** | The report is the one row left and names that table | same files |
| T-13 | Recorded-Flow suites whose set-up used the draft route | They pass unchanged in what they assert, building the recorded Flow through `recorded_draft` in `tests/test_flow_recordings.py` | `tests/test_recording_templates.py`, `tests/test_recording_startup.py`, `tests/test_audit_replay_recording.py`, `tests/test_recording_controls.py`, `tests/test_flow_recordings.py` |

## Automated checks

```bash
python tools/check.py verify \
  --test tests/test_flow_python_only.py \
  --test tests/test_flow_drafts_delete_browser.py \
  --test tests/test_dashboard_reads_browser.py \
  --test tests/test_python_scripts_preview.py \
  --test tests/test_recording_templates.py \
  --test tests/test_recording_startup.py \
  --test tests/test_audit_replay_recording.py \
  --test tests/test_flow_local_file.py::test_file_builder_exposes_conditional_sheet_and_portal_only_controls \
  --syntax app/routers/flows.py --syntax app/routers/flow_recordings.py \
  --syntax app/static/app.js --syntax app/static/data_overview.js --syntax app/static/flow_recordings.js
for test_file in tests/test_data_overview_page.mjs tests/test_flow_builder_contract.mjs \
  tests/test_flow_list_filters.mjs tests/test_flow_groups.mjs tests/test_flows_display.mjs \
  tests/test_html_reports_display.mjs tests/test_flows_live_state.mjs; do node "$test_file"; done
```

`tests/test_flow_recordings.py` and `tests/test_recording_controls.py` hold
cases that need Microsoft Edge or Google Chrome; those run in final-head CI.

## Usability evidence

Walk each changed control in a real browser: the two-card picker; the draft
delete button, dialog, typed confirmation, Cancel, progress, the refused Flow and
Close; **and N more** and **Show fewer** by mouse with the keyboard focus
checked. The owner asked for each of the three changes in this task, so they are
built as asked without a preview pause; the report records the browser evidence.

## Acceptance and cleanup

Accepted when T-01 to T-14 pass locally where a browser is available and the
final-head `Merge ready` check passes. Nothing to clean up: all data is
temporary. Rollback is a revert of the pull request; no schema or stored data
changes, and no existing Flow is altered by the change.
