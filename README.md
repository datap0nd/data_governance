# Metronome

For Gemini CLI, install the external [reporting extension](integrations/metronome-gemini/README.md)
to use `/metronome` and `/html_replicate "<report folder>"`. It leaves the application
logic unchanged and keeps generated reports in your reporting folder.

Configure Flow folders in **System > Settings > Paths**. See
[Flow paths](docs/flow_paths.md) for staged enforcement and migration behavior.
New builder flows receive stable folders with Downloads and Scripts automatically.

For release verification, start with [testing instructions and reports](docs/testing/README.md).
Every main merge includes a test plan, recorded results and outstanding live checks.

A web-based panel that monitors your Power BI reports, tracks data sources, and validates data quality.

## Quick Start (Windows)

### 1. Install Python

Download Python 3.13 from [python.org](https://www.python.org/downloads/). During install, check "Add Python to PATH". The application, CI and the local
verifier all pin 3.13.

### 2. Set up the project

Open a terminal in this folder. The verifier creates the checkout-owned `.venv`
and installs the exact locked dependencies:

```powershell
.\tools\check.ps1 -Mode Setup
```

```bash
python tools/check.py setup      # Linux, macOS, or Windows without PowerShell
```

To run the app itself rather than the tests, install the runtime requirements
into that environment:

```powershell
.venv\Scripts\python -m pip install -r requirements.txt
```

### 3. Configure TMDL path

Set where your TMDL report exports live. By default it looks at:
```
%USERPROFILE%\documents\projects\data_governance\reports\
```

To change it, set the environment variable before running:
```bash
set DG_TMDL_ROOT=C:\Users\YourName\documents\projects\data_governance
```

Metronome uses Dubai time for schedules, calendar calculations and displayed
instants. Saved clock times are preserved on upgrade: 09:00 means 09:00 Dubai.
Monitoring timestamps remain UTC; the worker/server/browser location does not
change the application clock. No timezone setting is required.

Freshness evidence and monitoring baselines are stored as UTC instants.

### 4. Run the app

```bash
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Open your browser to `http://localhost:8000`

For other people on the network to access it, they go to `http://YOUR_COMPUTER_IP:8000`

### Access

Everyone on the network can use Metronome, and each browser chooses its person from Users. One thing is reserved for the host PC, the computer running Metronome: changing app-wide configuration. That covers the settings in **System > Settings** and its AI, Paths and Flow workers sections, Users, SQL passwords and portal sign-in details. A request counts as coming from the host PC when it arrives from one of that computer's own addresses and asks for one of its own names: `localhost`, `127.0.0.1`, its IP addresses or its computer name. If the host PC is reached under another name, list it in the `DG_HOST_NAMES` environment variable (comma separated). Other computers can read Settings but not change them; the Premium Viewers list is the one section any computer can save.

### Settings

**System > Settings** holds the app-wide connections, folders, limits, schedules and options in one place. Each setting shows where its value comes from (set here, the settings file, a Windows variable, or the default), when a change takes effect (immediately, at the next scan, or for new runs) and its allowed range. A value saved on the page wins over the Windows environment variable it replaces, and **Reset to default** hands control back to that variable. Nothing needs a restart. Every change is recorded in the Event Log with who made it.

**Connections and passwords.** The probe database, the Flow upload database and its shared account, the Power BI workspace and service principal, the proxy and the GitHub token are edited under **Connections**. They are written to the protected settings file (`.env`, one level above the code folder), because the worker processes read them too; the web service applies a change at once and each worker picks it up on its next loop. A password or token can be replaced or cleared but is never sent to a browser, and a change is logged without its value. **Test connection** signs in with the saved values and reports what happened; the probe test also fails if that account is able to write. The ASAP and GSCM login is set under **Portal sign-in**; Metronome also keeps an encrypted copy of it, for the Windows account the services run as, which Flow scripts read. Each person's SQL user and password stay on **Users**, the AI assistant's endpoint and key in the **AI** section of the same page, and the Microsoft account for Power BI on **System > Scanner**; the Settings page links to each.

Worker limits (download waits, SQL time limits, attempts) are copied into each run when it is queued, so a change applies to new runs and never alters one in progress.

**Turning email off.** **Send emails** at the top of **Email** stops Metronome emailing anyone while it is off: owner alert summaries (scheduled or sent from the Email page), Power BI email recurrences, a Flow's **Email the final file** step, Flow failure and host-change notices, scanner failure notices and full-pipeline summaries. Each one records that it was not sent and why, in its own run history or the Event Log; nothing is queued, so turning it back on does not release a backlog. A scheduled summary or recurrence moves on to its next occurrence, and a Flow file or pipeline summary can be sent again from its run once sending is back on. **Create Outlook Draft** still works, because a draft only opens on the host PC. An email already handed to Outlook before the switch was turned off is not recalled.

**AI, Paths, Flow workers and Premium Viewers.** These used to be entries of the System menu and are now sections of the Settings page, listed under **More settings** in its left rail. Each keeps its own form and its own Save button, so the shared **Save changes** bar, **Reset to default** and the "where does this value come from" labels do not apply to them; the search box finds them by name. Their old addresses (`#ai`, `#paths`, `#flow-settings`, `#premiumviewers`) open the matching section. Every section has an address of the form `#settings/<section>`, for example `#settings/paths`. Scanner and Updates remain System menu pages because they are mainly for running and watching work.

[docs/settings.md](docs/settings.md) explains how a setting is declared and read.

### Automatic main updates

Production installs watch the GitHub `main` branch every 90 seconds by
default. When a new commit appears, Metronome immediately starts one
pre-registered elevated Windows task. That task validates the exact
40-character commit and runs the same `setup.ps1` used for manual installs in
unattended mode. `setup.ps1` remains the only installer: it preserves the
database and existing Windows service credentials, replaces the code with the
detected commit, installs dependencies, restarts Metronome, and verifies the
local `/api/version` health check. GitHub Tests and currently active work remain
visible in **System > Updates** for awareness, but they do not delay the update.

Run `setup.ps1` interactively once after deploying this version so it can
register the fixed `Metronome_Auto_Update` task using the existing service
account. After that, use **System > Updates** to enable/disable automatic
installs, force a check, install manually, or inspect the latest durable
attempt. Private-repository installs must expose `DG_GITHUB_TOKEN` to the
service account.

An automatic update skips work whose inputs have not changed since the last
successful setup: installing dependencies (same `requirements.txt` and bundled
wheels), re-applying Windows service settings, re-registering the 32
visible-worker tasks, the recursive permission pass over the Flows folder and
the RDP guard install. The record is `updates\setup_state.json`; deleting it
makes the next update do everything again. Running `setup.ps1` by hand never
skips anything, so it remains the repair path. Each stage prints a
`[timing]` line into the attempt's log under `updates\logs`, which is where
to look when an update feels slow.

### One installation per PC

`setup.ps1` installs into the folder it is run from and keeps `governance.db`,
`.env`, `logs` and the portable Python beside that folder. Always run it from
the installed code folder. Run from a second copy of the code (a fresh
download, or an archive extracted one folder too deep) it would build a
second, empty Metronome and point the services at it, so the app opens with no
users and no data while the real database sits unused on disk.

Setup checks for this before it changes anything. It prints the code folder
and the one database path it will use, with the file's size or the fact that
no file is there, then compares them with what the installed service uses:

- The folder is Metronome's data folder (it holds `governance.db` and a
  subfolder that is the code folder): setup stops and names the `setup.ps1`
  inside that subfolder. The database lives one folder above the code folder,
  so a copy of the code beside the database looks one folder too high.
- The folder has no database and the installed one is somewhere else: setup
  stops with `SETUP STOPPED`, names both locations and the `setup.ps1` to run
  instead.
- Both folders have a database: setup shows the two files with their sizes and
  last-changed times and continues only when you type `SWITCH`. An unattended
  update never switches.
- `update_app.ps1` always updates the installed copy, wherever the file itself
  sits.

If a second copy was installed before this check existed, run `setup.ps1` from
the code folder that sits beside the database holding your data, check that it
prints `This file exists` with the size you expect under `Database:`, and type
`SWITCH` when it shows
the two databases. To install in a new folder on purpose with a new empty
database, set `DG_SETUP_NEW_DATABASE` to `1` for that run.

### Service logs

Each Windows service writes its output to `logs` beside the code folder. A
log is rotated when it reaches 10 MB, while the service runs and when it
starts, and Metronome deletes rotated logs itself: every log nobody has
written to for 14 days, then the oldest rotated logs until the folder is under
1 GB. The clean-up runs two minutes after start-up and every six hours;
`POST /api/system/logs/prune` from the host PC runs it at once and
`GET /api/system/logs` shows what the folder holds. The limits are the
`logs.keep_days` and `logs.max_total_mb` settings.

The request log keeps failed requests and successful requests that change
something. Page refreshes and the workers' own polling are left out; set
`logs.request_log` to `all` to record every request while diagnosing, or
`errors` for failures only. A message that repeats identically is written
five times a minute at most, with a count of the rest.

### Read-only Operations Investigator

**Alerts is the operational inbox.** Every active Alert evidence revision is automatically queued for an overall read-only review. Expanding an Alert shows whether the current evidence confirms, likely supports, contradicts, or is insufficient to judge the Alert, followed by a concise explanation and suggested next step. Flow and Pipeline failures also retain immutable run occurrences and optional exact-run analysis under evidence history.

Overall analysis is pinned on the server to the Alert and its current evidence revision. The bounded Qwen3.8-27B tool loop receives a redacted operational neighbourhood for the linked source, report, Flow, check, scanner state, and exact run when one exists. It never receives credentials, connection strings, raw query/file contents, local paths, or email recipients. When a current assessment is complete, its conclusion and first suggestion are included in the Outlook Alert summary; if Qwen is pending or unavailable, the deterministic Alert email still goes out and says so explicitly. If the Alert gains newer evidence, is resolved, or is marked expected, the old analysis becomes historical and cannot supply current email advice.

The investigator cannot run, resume, retry, stop, refresh, edit, publish, browse, execute SQL, access the shell, change an Alert, or send email. Its only writes are its own durable run/step/evidence records. A recommendation such as Resume or Retry SQL is text only and is accepted only when the shared server preflight says it is currently eligible; the normal operational control revalidates again before queueing anything.

Without a configured model endpoint, Metronome shows a clearly labelled deterministic preview using recorded state and recovery preflight only. To connect Qwen through an OpenAI-compatible vLLM/SGLang endpoint, set:

```text
DG_AI_API_URL=http://QWEN_HOST:8000/v1
DG_AI_MODEL=Qwen/Qwen3.8-27B
DG_AI_PROVIDER_PROFILE=qwen_vllm
DG_AI_REASONING_EFFORT=medium
DG_AI_PIPELINE_EXPLANATIONS_ENABLED=true
```

The server must expose native OpenAI-compatible `tool_calls` with the Qwen reasoning and tool-call parsers enabled. Raw `<think>` or `<tool_call>` text is rejected rather than executed. Optional bounded tuning variables are `DG_AI_AGENT_MAX_TOOL_CALLS`, `DG_AI_AGENT_MAX_MODEL_TURNS`, `DG_AI_AGENT_MAX_SECONDS`, `DG_AI_AGENT_HTTP_TIMEOUT_SECONDS`, and `DG_AI_AGENT_MAX_OUTPUT_TOKENS`.

See [the AI agent plan](docs/ai_agent_plan.md) for the implemented boundary and later evaluation-gated modes.

For live Flow troubleshooting on the work PC with a command-line assistant, see [the field-agent workflow](docs/gemini_field_agent.md): `tools/diagnose_run.py` writes a redacted diagnosis bundle for one run, and the playbooks under `.gemini/commands/metronome/` reproduce, probe and retest without touching application code, SQL or private data.

Pipeline Insights stores rebuildable 15-row PostgreSQL previews and validated
two-paragraph, analyst-oriented connection explanations in `pipeline_insights.db`
beside `governance.db`. Explanations describe the evidenced business purpose and
the exact joins, columns, filters, and transformations; missing evidence is stated
rather than guessed. Every answer is checked against a mechanical digest of the
SQL or Power Query definition (joins, join columns, WHERE predicates, grouping,
calculated columns): an answer that skips any of them is sent back once with the
exact gaps and, if still generic, replaced by a description derived from the
definition itself that names the reason no AI text exists. Views whose SQL the
catalog scan has not stored are read once through the read-only route. Use
`DG_PIPELINE_INSIGHTS_DB_PATH` to place that non-backed-up sidecar elsewhere.
The default weekly run is Sunday at 10:00 host time and is configurable under
**System > Refresh Schedule**; both complete modules are also independently
runnable from **Scanner**. Pipeline hover requests read only this local cache.

### Unattended Power BI sync

The sync picks the first available auth mode, in this order:

1. **Service principal** (`DG_PBI_TENANT_ID` + `DG_PBI_CLIENT_ID` + `DG_PBI_CLIENT_SECRET`): fully unattended, requires tenant-admin setup.
2. **Saved Microsoft account (recommended when no tenant access exists)**: open the panel, go to Scanner, click **Connect Power BI**, and enter the shown code at microsoft.com/devicelogin from any device (your own laptop or phone works). After this one-time sign-in, every sync runs headless inside the app with a silently refreshed token: no PowerShell window, no account picker, and it works while the PC is locked or the RDP session is disconnected.
3. **Interactive fallback**: the legacy scheduled-task flow that opens a PowerShell window plus the Microsoft account picker in the sync user's session. Only used when neither of the above is configured.

#### Saved Microsoft account details

- The sign-in is stored in `pbi_token.json` next to the app, encrypted with Windows DPAPI for the account that runs the service. Treat the file as a credential; it is gitignored and `Disconnect account` on the Scanner page deletes it.
- The refresh token rotates on every sync, so daily syncs keep the sign-in alive indefinitely. If the org forces a re-auth (password change, revocation, or a conditional-access sign-in frequency policy), the sync fails with a clear "reconnect" message, raises a critical alert on the dashboard, and the Scanner page shows a **Reconnect needed** badge. Click Connect Power BI again to fix it; nothing hangs.
- The default sign-in client is Microsoft's first-party Azure CLI public app, pre-consented in nearly every tenant. If your tenant blocks it or blocks the device code flow, set `DG_PBI_PUBLIC_CLIENT_ID` (the Azure PowerShell client `1950a258-227b-4e31-a9cf-717495945fc2` is a common alternative).
- Proxy handling: the app resolves the outbound proxy automatically, in this order: `DG_PBI_PROXY`, standard `HTTPS_PROXY`/`HTTP_PROXY` env vars, then the Windows system proxy settings (including a configured PAC "setup script"), then direct. Set `DG_PBI_PROXY=http://proxyhost:port` only if auto-detection picks the wrong route; a `.pac` script URL itself is not a valid proxy value. Connect failures show which proxy was used.
- Usage sync (activity events) still requires the signed-in account to hold the Power BI/Fabric administrator role, same as before.

#### Interactive fallback (legacy)

Without a saved account or service principal, the sync needs an active, unlocked interactive session so the Microsoft account picker can be selected.

For RDP-heavy machines, setup installs an automatic RDP console guard. The guard runs every five minutes, also runs after RDP disconnect events, and runs once immediately before a Power BI sync starts. It targets the configured sync Windows user and transfers that user's disconnected RDP session back to the console with `tscon`, so the sync does not depend on every RDP user remembering a manual step.

This is a workaround for delegated interactive auth, not a secure headless design. Use it only on a controlled machine where leaving the sync user's desktop available at the console is acceptable.

Set the target sync user if the service account is not the same account used during setup:

```bash
DG_PBI_SYNC_WINDOWS_USER=<windows-user-name>
```

The guard only repairs disconnected sessions by default. It does not kick an actively connected RDP user. If the sync user is actively connected through RDP, that counts as ready because the account picker is visible in that session. If someone is actively using a different account at the sync time, the sync may still have to wait or fail cleanly. That case needs an operating rule, such as reserving the sync window or running the sync under a dedicated service account that users do not RDP into.

If multiple Microsoft accounts are cached, set this environment variable for the service account so the picker chooses the expected account:

```bash
DG_PBI_ACCOUNT=<user@example.com>
```

The sync scripts also check for a locked/disconnected session before interactive sign-in and record a failed sync instead of hanging overnight. If sign-in reaches the account picker but does not finish, the process is stopped after `DG_PBI_CONNECT_TIMEOUT_SECONDS`, defaulting to `120`.

The current RDP guard diagnostics are available at:

```text
http://localhost:8000/api/scanner/pbi-sync/status
```

Scheduled emails are blocked by default if the latest completed Power BI refresh sync is older than `DG_EMAIL_MAX_PBI_SYNC_AGE_HOURS` hours, defaulting to `24`. After the configured overall refresh time plus `DG_EMAIL_PBI_SYNC_GRACE_MINUTES`, defaulting to `30`, emails require that day's sync to have completed. If PBI is stale, the email is deferred and retried after `DG_EMAIL_PBI_STALE_RETRY_MINUTES`, defaulting to `30`. Set `DG_EMAIL_REQUIRE_FRESH_PBI=false` only if stale PBI metadata is acceptable.

If service-principal access is later approved, set `DG_PBI_TENANT_ID`, `DG_PBI_CLIENT_ID`, and `DG_PBI_CLIENT_SECRET` to run the sync without an interactive account picker.

Users can change the daily overall refresh time from System > Refresh Schedule. The job runs the Power BI refresh sync, report and lineage scan, PostgreSQL dependency and cron discovery, source probe, configured data-quality checks, governance checks, configured usage CSV import, and Power BI usage sync. The default can also be set with `DG_OVERALL_REFRESH_HOUR` and `DG_OVERALL_REFRESH_MINUTE`.

### Data quality checks

Tools > Data Quality manages read-only rules for governed sources. Row-count range and row-count-change rules use the source probe history. Null-rate, duplicate-key, and numeric value-range rules run against PostgreSQL using the existing read-only probe connection. Checks run automatically after every source probe and can also be run individually or as a group from the page.

A failed or errored check stores a result, opens one owned dashboard action, and creates an alert. A later passing result resolves that action and alert automatically. Disabling a check also closes its active incident while retaining the check and result history.

### Configurable report-download flows

Tools > Flows stores website discovery settings, the discovered report/filter catalog, flow selections, download behavior, filenames, folders, schedules, and execution timings in the local Metronome SQLite database. Repository code contains only the generic scanner and flow engine. Authentication credentials and report-specific configuration are not stored in Git.

For ASAP, choose the `ASAP` website type, the visible top-level menus to scan, and a weekend scan schedule. The BI desktop worker traverses those menus and discovers report paths, every visible export view, filters, control types, and available options. Scans run weekly by default and upsert the local catalog. If a later complete scan cannot find an existing report or filter, Metronome marks it stale instead of deleting it. Flow creation only permits currently discovered entries.

The same worker navigates through the signed-in portal, activates each exact export view selected by the flow, scopes prompt controls inside ASAP's `content-frame`, applies week members in `YYYYWW` form when the view has a week prompt, and selects one of ASAP's five exact Export Wizard choices: Excel with plain text, CSV file format, Excel with formatting, HTML, or Plain text. It can also enforce Export Report Title and Export filter details. Existing migrated Flows inherit the portal's checkbox state until a detailed scan observes a consistent value; new Flows default both checked. Raw-data export views use their rendered table information menu, but the direct Excel shortcut is restricted to inherited options and Excel with plain text. A transient report-load HTTP 500 is retried once by returning through the portal menu. Opaque MicroStrategy object IDs and prompt payloads are never required or stored. See [ASAP export options](docs/asap_export_options.md).

Embedded HTML dashboards such as M Tracker use their catalogued download links instead of MicroStrategy's Export Wizard. Metronome follows in-page and popup download controls, treats Edge's native event as proof that the transfer started, and finishes from the stable, locally staged file. It detaches popup listeners without synchronously closing a half-detached download page, allowing the existing validated staging-to-target copy to run even when Edge never emits its separate terminal notification. For a download-only dashboard flow, a completed XLSX is ZIP/CRC validated locally, checksummed while it is copied, and immediately recorded as the finished artifact; Metronome does not silently stream the entire workbook into an unused CSV afterward.

ASAP Flows can download both Excel modes, CSV, HTML, or Plain text. Excel originals are preserved and normalized to a UTF-8 CSV for downstream work. ASAP CSV preserves the byte-exact portal response as `_raw.csv` while keeping the normalized configured filename as the primary artifact for compatibility. HTML and Plain text are validated download-only artifacts; transformation and SQL are rejected. Download-only HTML dashboards retain validated workbooks directly. Every normalized artifact receives a `Metronome Export View` lineage column. A bundled flow finishes and validates every selected export before one downstream SQL transaction starts, so a partial download bundle never replaces the target. Append validates each artifact against an existing target before writing. Managed snapshot refresh builds the ordered union of columns across the bundle, loads every artifact into one transaction-scoped staging table, and atomically creates a missing target or preserves an existing target while adding new nullable `TEXT` columns and replacing its prior rows. Columns absent from one export become null for that export's rows. Older target columns remain available and become null when absent from the current snapshot, so grants, indexes, constraints, and dependent objects are not discarded. A failed staging load or promotion rolls the entire transaction back. Duplicate normalized names, incompatible required columns, PostgreSQL errors, and worker restarts fail closed with a staged diagnostic record.

GSCM bookmark runs activate Setting, Favorite, scope tabs, and Go through their owning Nexacro components when rendered caption clicks do not dispatch framework events. A failed GSCM export attempt reloads the portal component tree before retrying so an empty virtual bookmark grid cannot leak into the next attempt.

Outlook attachment flows search the signed-in user's default, top-level Inbox for a case-insensitive subject substring. The newest qualifying message must contain exactly one CSV or XLSX attachment; messages without a supported attachment are skipped and multiple supported attachments on the newest qualifying message fail the run. Scheduled runs treat no match and an already-processed attachment as successful no-ops without creating a run folder or invoking SQL. Manual Run forces the current attachment to be processed again. CSV and XLSX headers must be in the physical first row, cannot be blank or duplicated, and must have at least one data row. See [Outlook attachment flows](docs/outlook_attachment_flows.md).

Python-script flows run one or more Python scripts in the saved order on the headless worker with its own interpreter. The first script receives `--output`; every later script receives the previous step's file as `--input` and its own `--output`, with `METRONOME_FLOW_*` environment variables describing the step, the run and the configured final file type. The last script writes the final CSV or XLSX file, which is validated and either kept as the Flow's deliverable (run folders or fixed file path) or, as CSV, inserted into a SQL table with the usual materialized-view refresh. Scripts run in place and are never copied; every script must exist and end in `.py` before the run starts, a non-zero exit, a missing output or a 3600-second timeout fails the run with the script name, step number and stderr, and each step records the script's SHA-256. Each script row can carry an arguments line, added to the command exactly as typed before `--input`/`--output` with `{flow}`, `{run_id}`, `{date}` and `{value}` tokens, and a list of values that runs the script once per value; every run of the last script is a deliverable, so a last row with several values produces a bundle of final files named with `{value}` or `{index}`. These runs cannot be resumed, but Retry SQL reuses the saved final CSV. A Python Flow set to **Just run the scripts** instead runs each script exactly as typed with the computer's Python, and starts it through the `Metronome_Python_Desktop` scheduled task in the signed-in BI desktop session with the account's standard rights, so Excel and other COM programs, mapped drives and the account's environment behave as they do when the script is run from PowerShell. See [Python-script flows](docs/python_script_flows.md).

HTML reports are static reports kept in their own Git repositories and published as sites. **Flows > HTML Reports** lists one line per repository, added by pasting its link; the person who adds it becomes its owner. Each line chooses when it refreshes: manually, daily, weekly, or after a chosen materialized view is refreshed by Metronome. A refresh pulls Metronome's copy of the repository with the owner's GitHub token (saved in **Users**), then runs the repository's own `refresh_and_deploy.py` (the name is set in **Settings > Flows > HTML reports**), which reads its credentials from the environment, rebuilds the report, commits and pushes. A report without an owner or whose owner saved no token does not run. `METRONOME_STAGE` lines become a stage timeline in the run log, the exit code decides the result, and each report is listed in Reports and Pipelines. See [HTML reports](docs/html_reports.md).

Automatic execution is controlled from the Flows list with an Active/Inactive switch. The builder stores a daily, weekly, or monthly day-of-month schedule but does not activate it. Months that do not contain the configured day are skipped. Under **Schedule and owner > More triggers**, a scheduled Flow can add up to 23 more triggers, each daily, weekly, or monthly at its own Dubai time; the Flow runs at whichever trigger comes next, the list shows the count (for example `Daily + 2 more triggers`), and choosing **Manual** removes them. A trigger that comes due while the Flow already has a queued or running run is skipped, and the next trigger is scheduled. Outlook and file Flows finish as a no-op when nothing new has arrived, so several triggers a day can check for a file that has no fixed delivery time. The Flow's own health requires a successful run after its most recent due trigger; the freshness rule that output Sources inherit follows the main schedule (trigger 1) only. Run history provides an Expanded logs link for each run. New runs retain every progress event, phase timing, source export view, downloaded artifact, SQL target and mode, final error, and complete worker traceback in the local SQLite database. Long portal waits stay visible there: while a report renders or a download transfers, the worker posts a `report_rendering`, `download_waiting`, `download_progress` or `download_stall_warning` event every 5 minutes with the file name, its size and the bytes added since the last check. A growing download is never capped, however long it takes; the worker gives up only after 15 minutes (three 5-minute checks) without any growth, and a report keeps rendering as long as its page stays open.

The Flows list groups Flows by source (ASAP, GSCM, Outlook, Local, Python and Web) and lists every Flow of a source directly under it. Next to **User**, filters narrow the list by **Source**, **Active** (active or inactive), **Last run** (succeeded or failed), **Scheduled** (today, tomorrow or the next 3 days by Dubai date; a paused Flow is not scheduled) and **Database** (each SQL database a Flow writes to, or no SQL output). Choosing a filter opens the sources that have a match, the line under the filters says how many of the tab's Flows are shown, and **Clear filters** brings every Flow back; the browser tab remembers the filters. Topic groups saved by earlier versions stay in the database but no longer appear: their Flows are listed with the rest of their source.

All new Flows receive a managed folder under the configured Flows root and source module (for example, GSCM). Edit Flow has no destination picker. Saving or recording a legacy flow adopts a managed folder without moving historical files. Each Flow chooses an **Output files** mode. The default, **Separate runs · keep last 3**, keeps the existing `#<run>_<dd-mm-yyyy>` folders visible under the configured target and retains the newest three unpinned runs. **Fixed file path · replace previous output** keeps those same immutable run artifacts in `<browser-profile>/run_artifacts/<target-hash>` and publishes only the validated configured deliverables into the target folder. Use a filename without date or period tokens for a Power BI or Excel file connection. An identical resolved filename is replaced; filename tokens such as `{date}` and `{week}` deliberately create additional stable files, and a changed extension leaves the older basename untouched with a warning in the run log. Outlook v1 retains the attachment's original basename, so dated attachment names accumulate. Changing mode, target, or template never deletes prior stable files or visible run folders.

Direct publication is serialized per normalized target folder. Metronome verifies the complete bundle, copies it into dot-prefixed same-directory staging files, journals backups, and atomically installs each filename. A normal failure restores the previous bundle. If Excel or another process locks restoration, the owned backup and journal remain for the next serialized run to reconcile; unrelated user files are never scanned or deleted. Publication happens before transformation and SQL, matching the existing rule that a later downstream failure does not erase successfully downloaded deliverables.

Direct mode's private run folders preserve Resume, SQL Retry, diagnostics, normalized CSVs, and transformation outputs without exposing those working files in the target folder. The worker advertises an opaque identity for that machine/profile store: Resume revalidates files and downloads missing work again, while SQL Retry can be claimed only by the matching store and verifies size/checksum before SQL. Moving or reinstalling the profile therefore makes those cached artifacts unavailable rather than silently selecting another run. Budget local profile disk for three full unpinned runs per configured target; active Resume/SQL Retry pins can temporarily retain more.

Flows can optionally run one local transformation script per downloaded CSV before SQL insertion. The script is selected through the flow builder and copied into the BI desktop's local, gitignored `flow_scripts` folder. Metronome calls it with `--input` and `--output`, requires one non-empty CSV result under the immutable run folder's `script_results` subfolder, and passes only those transformed results to SQL. Original downloads are never overwritten inside artifact storage; the whole owned run folder is removed only after it ages out of the keep-newest-three cleanup and has no recovery pin. See [the transformation script contract](docs/flow_transformation_contract.md).

Every scan and download records total duration and phase timings. Scan phases include portal navigation, report discovery, report navigation, and filter inspection. Download phases include navigation, configuration, report execution, CSV export, file transfer, optional transformation, and optional SQL insertion. The UI estimates the next scan and download from the median of up to ten comparable successful operations; before history exists, it clearly labels a conservative fallback.

Metronome queues each run for a browser worker on the BI desktop. Website flows have a Browser mode setting. Headless runs use the resident `MXFlowsWorker` Windows service and are appropriate for routine and scheduled downloads. Headed runs start the on-demand `Metronome_Flows_Headed` interactive task and open Edge in the signed-in BI desktop so a flow can be built or debugged visibly. Outlook flows are routed to the headless worker; that worker still owns its persistent Edge context, then launches a distinct per-run interactive Windows task so Outlook COM executes in the signed-in user's desktop session.

ASAP credentials are enrolled once in the website dialog and stored only on the BI desktop as a Windows DPAPI-encrypted blob beside the default automation browser profile. The API reports only whether a credential is configured and never returns its values. When ASAP redirects to SSO because a session expired, the worker detects the password form, fills it with Playwright DOM APIs, signs in, and resumes the scan or download. Credentials are not stored in SQLite, logs, or the repository.

**Portal sign-in.** Flow workers sign in to ASAP and GSCM with one user ID and password: `DG_PORTAL_USER` and `DG_PORTAL_PASSWORD` in the settings file (`.env`, one level above the code folder), in plain text. They can be edited under **System > Settings > Connections > Portal sign-in** or by hand in the file, also while Metronome is stopped, and are read again at every sign-in, so nothing needs restarting. The file is readable by SYSTEM, Administrators and the installing account only; anyone who can read it can read this password. While either line is empty, an encrypted sign-in saved by an earlier version is used instead.

Flow scripts read the sign-in from the encrypted file `.asap_credentials` in the `.metronome-flow-browser` folder of the Windows account the services run as. While the settings file holds the sign-in, Metronome keeps that file as a copy of it: the file is rewritten when the web service starts, when a worker starts, when the sign-in is changed in Settings, and within seconds of the settings file being edited while a worker is running. A script therefore never reads an older password than the workers use. The copy is not edited on its own; change the sign-in and the copy follows. Removing the sign-in from the settings file removes the copy. An encrypted sign-in saved by an earlier version, with nothing in the settings file, is left as it is.

A sign-in is never repeated into a lockout. Only one worker submits at a time. A sign-in the portal refuses is not submitted again by any worker, browser profile or portal, and one that was submitted twice without the portal opening is not submitted a third time; Flows that need it fail with that reason, and setup stops its browser sign-in step. Correcting the user ID or password makes it a new sign-in that is tried again. If they were right all along (a prompt nobody answered, a portal outage), **Try again** on the same page lifts the pause.

When `DG_SVC_PASSWORD` is supplied to `setup.ps1`, setup also refreshes the saved ASAP/GSCM SSO password before browser authentication, preserving the enrolled portal user ID. This applies to interactive and unattended setup; unattended setup still does not open browsers. The password stays in the inherited process environment and encrypted credential file, and is not passed to the helper on its command line or printed. If no portal user ID is enrolled, setup asks you to enroll it once through Flows > Catalog > ASAP. Without the variable, the saved portal credential is unchanged. A credential read/write failure stops setup before portal sign-in; repair the saved credential through the same website dialog and rerun setup. While the settings file holds the portal sign-in this refresh does nothing, because the encrypted file is then a copy of that sign-in.

The two workers use separate persistent browser profiles to prevent Edge profile contention. Both read the same Windows DPAPI-protected ASAP credential stored locally for the BI desktop account. Headed runs require that account to be signed in to the desktop. No website credentials or flow configuration are committed to GitHub.

For diagnostics, the same worker can still be started manually:

```powershell
python -m app.flow_worker --server http://BI_DESKTOP:8000 --worker-id authorized-browser --name "Authorized browser" --headed
```

The setup script installs both worker modes. Run by hand, it signs in the first two background and the first two visible worker browsers for each portal, not every slot; **Worker browsers signed in during setup** under **System > Settings > Flows** changes that number. Every other worker signs in by itself, with the saved portal sign-in, the first time a Flow needs a portal. Rerun setup after updating Metronome so the interactive headed task is registered. Do not run headed schedules unless the BI desktop user will be signed in at the scheduled time.

Do not copy browser tokens or credentials between Windows accounts. Enterprise policy may still require the local worker to remain headed.

Within immutable artifact storage the worker never overwrites an existing file: name collisions receive a numbered suffix. Run-folder mode keeps the newest three visible run folders. Direct mode replaces only exact public destination filenames through its ownership journal while retaining the newest three private run folders. In both modes, the server assigns cleanup only for run folders it recorded itself; normal user files are never retention candidates. Optional SQL handoff can append to an existing target or perform the managed snapshot refresh described above.

### Power BI email recurrences

Tools > Recurrences creates scheduled Outlook emails from the summarized data behind a live Power BI table or matrix visual. The builder selects a report from the configured workspace, then an exact page and visual, previews its current columns, applies optional row rules, and saves a daily, weekday, weekly, or monthly schedule. Each recurrence can include an optional alert message for definitions, key actions, warnings, ownership, or other recipient context; the email displays it in an information box above the results. Recipient emails show the report name in the report summary and the selected Power BI visual title above the result table. Visual discovery reads the rendered title property instead of treating generic descriptor values such as `matrix` or `tableEx` as titles. Supported expression-based titles are evaluated from their semantic-model measure under the recurrence's current filter context. Existing saved recurrences refresh their visual title on the next draft or send run, and an unavailable title falls back to `Alert results`. Numeric output follows each field or measure format unless Power BI reports an explicitly configured visual decimal-place override; default or `Auto` visual values do not replace field formatting. Delivery can send all eligible rows to one recipient list or split rows into separate emails by a subgroup column. A delivery with no matching rows sends nothing.

Recurrences deliberately reuse the saved Microsoft account connected from Scanner. The bearer token stays inside the Metronome server process and is silently refreshed through the existing token cache. Service-principal-only authentication is not used for visual export. Microsoft Edge and the Playwright package from `requirements.txt` host Microsoft's official embedded client so Metronome can locate the exact saved visual and read its current field bindings. Metronome does not click the Power BI export menu or scrape the report DOM. A connected saved account and an Outlook profile for the Windows account running Metronome are also required.

Metronome first calls the official JavaScript `visual.exportData` summarized export. Microsoft restricts that API for some visuals that use semantic-model or report measures. When Power BI returns `Error running visual data query`, Metronome reads the selected visual's current columns, measures, formatting strings, report/page/visual filters, and slicer selections, builds an escaped DAX query, and calls the official Power BI Execute Queries REST endpoint with the same cached account. This fallback requires semantic-model Read and Build permission plus the tenant setting `Dataset Execute Queries REST API`. It does not require a separate token or sign-in.

The scheduler checks for due recurrences every minute and interprets the saved time in the Windows host's local timezone. Before every draft or send run, Metronome queries Power BI Service for the semantic model's latest refresh attempt using the same cached Microsoft account. The run continues only when the live status is `Completed`. A failed, cancelled, running, missing, or unavailable refresh check blocks the visual export and sends no alert data.

Each recurrence has an alert owner. New recurrences default to the selected report's owner, and the owner's current email is resolved from Users. The builder requires a valid user email before saving. When an actual send run fails before delivery is launched, Metronome sends that owner a separate failure email with the reason, latest refresh status when available, the report/page/visual, and a link to the Power BI report. Draft-test failures are recorded but do not notify the owner. Failure notifications use the same Outlook delivery path, so if Outlook itself is unavailable the notification attempt is recorded in the run detail but cannot be delivered by email.

### Users, sign-in and Flow ownership

The first time someone opens Metronome, they choose their name from **Users**.
The choice is remembered for that browser and IP address. Only the host PC (the
machine running Metronome, opened at `http://localhost:8000` or its own address)
can sign a computer out again, from the person's profile in Users. The host PC
can also continue without choosing a person. Upgrading clears the old typed-name
sign-ins once, so everyone chooses again.

Everyone can read **Users**; only the host PC adds, edits or deletes profiles.
Each profile has a name, role, email, optional SQL username and SQL password.
Each person sets or clears their own SQL password with **Change SQL password**
on their row (once the host PC has added their SQL username), and the host PC
can set anyone's. Metronome keeps the password in the project `.env`
settings file as `DG_USER_SQL_PASSWORD_<person id>` (written in place, so the
file keeps the access list setup gave it) and shows it only as asterisks.
Changing a person's SQL username clears their saved password. Deleting a user
removes their password and sign-ins, keeps their Flows and makes those Flows
unassigned.

Each person can also save a GitHub Enterprise token: **Add GitHub token** on
their own row, or the host PC saves it in their profile. It is kept in `.env` as
`DG_USER_GITHUB_TOKEN_<person id>`, shows only as asterisks and is removed with
the user. The Python scripts of a Flow that person owns read it from the
environment variable `METRONOME_GITHUB_TOKEN`; see
[Python-script Flows](docs/python_script_flows.md#github-token). Someone working
with a coding assistant gives it Metronome's address: the page points the
assistant to `/llms.txt`, which explains how to reference the token and never
contains it.

A Flow belongs to the person who created it. Its owner and the host PC can
change it; everyone else can view and run it. The host PC can create a Flow for
anyone and reassign any Flow from the owner list in **Flows** or in the builder,
and the **User** filter above the Flows list shows one person's Flows or the
unassigned ones. When the host PC changes or deletes a Flow assigned to someone
else, Metronome emails that person through Outlook with each changed setting
(before and after), who made the change and the date in Dubai time.
Create Artifacts now manages assets only. TMDL Checker is retired from navigation
and scans; PBIX/TMDL parsing for report metadata and lineage remains active.
The existing Dashboard is unchanged.

See the [feature inventory](docs/metronome-feature-inventory.md),
[release testing guide](docs/testing/releases/2026-09-08-users-refresh-reliability/test-plan.md),
and [materialized-view backup discussion](docs/materialized-view-backup-options.md).

`Create drafts` runs the complete refresh, export, and filtering path without sending alert emails, while `Run now` sends immediately after confirmation. Scheduled runs send automatically through the existing Outlook implementation.

The saved source uses Power BI's technical page and visual identifiers. Renaming or moving the visual, and adding or removing non-rule columns, does not require editing the recurrence. Every run reads the visual's current fields, so newly added standard columns or measures appear automatically in the HTML table. Static visual field format strings are applied by the REST fallback. The primary summarized-export path also reads those formats and safely normalizes fields formatted as whole numbers before previewing, filtering, grouping, or emailing the rows. Richer currency, percentage, locale, and dynamic formats remain Power BI's responsibility. If the visual is deleted, export is disabled, a configured subgroup/rule column disappears, the row limit would truncate the result, or the visual uses a construct that cannot be reproduced safely, the run fails closed and sends no email. The current fallback supports normal columns, explicit column aggregations, measures, basic filters, advanced filters, and standard slicer selections. Visual calculations, hierarchies, percent-of-grand-total fields, Top N filters, relative date/time filters, identity filters, and multi-field filters are rejected rather than approximated. Summarized export is capped at 30,000 rows. The timeout and lower row limit can be configured with `DG_PBI_VISUAL_EXPORT_TIMEOUT_SECONDS` and `DG_PBI_VISUAL_EXPORT_MAX_ROWS`.

### Flow SQL and materialized-view refresh

A Flow assigned to a person inserts into SQL as that person: it signs in with their SQL username from Users and the SQL password saved there (by that person or the host PC), read from `.env` when the worker connects (so a new password applies to the next run without a restart). If the owner has no SQL username or saved password, the run is refused before it starts (a scheduled run records the reason as the Flow's last error); it never falls back to another account. Its post-SQL materialized-view refresh uses the same SQL user. Workers must advertise `sql_person_credentials_v1`; update them before relying on this. Unassigned Flows, the SQL catalog and the Pipelines refreshes use the dedicated write credentials `DG_UPLOAD_PGUSER` and `DG_UPLOAD_PGPASSWORD`. Fill them in in the project `.env` file beside `governance.db`, then restart Metronome. Setup creates this file from `.env.example` only when it is missing. Non-empty values in `.env` override Windows environment variables; blank placeholders are ignored. Set the target server with `DG_UPLOAD_PGHOST`, `DG_UPLOAD_PGPORT`, and `DG_UPLOAD_PGDATABASE`; host and database fall back to the read-only probe connection values when omitted. Each Flow stores its own database, schema, table, and append or managed-snapshot behavior.
The Flow builder's **Set SQL table owner from Flow owner** option is on by default for existing and new Flows. Because the load already signs in as the owner, a table it creates belongs to the owner; the option additionally hands an existing target table to the owner's role, which needs that role to own the table already or inherit its owner's privileges. Turn it off to leave existing tables with their current owner. The owner's SQL user needs the normal privileges to create or load the target table.

**Refresh materialized views** is an optional step directly below SQL insertion (Off by default). Automatic mode starts from the exact SQL server, database, schema and table, walks the PostgreSQL dependency metadata the Pipelines feature maintains through every downstream relation (ordinary views included), and refreshes each physical materialized view once, upstream first; the list is recalculated when a run is queued and frozen into that run. The editor shows the discovered list and metadata timestamp, and distinguishes a verified empty list from missing, incomplete, stale or cyclic lineage, with actions to refresh the metadata or switch to Manual. Manual mode refreshes exactly the chosen views (catalog picker or an explicit database, schema and view name), verified against PostgreSQL for existence, type and refresh permission and ordered by dependency. The Flow's SQL account may refresh a view when it belongs to the role that owns it or, on PostgreSQL 17 and later, holds the `MAINTAIN` privilege on it. The refresh runs only after PostgreSQL confirmed the insertion commit, never during **Test recording**, and each view commits separately; a failing view stops the run, keeps the committed insertion, records every view's status, duration and error, and offers **Retry view refresh**, which refreshes only the unfinished views from the frozen plan without downloading, transforming or inserting again. Full-pipeline runs take over each Flow's configured views and refresh them once after every upstream Flow. Workers must advertise `post_sql_refresh_v1`; generated scripts carry the frozen list (`--dry-run` prints it), honour `--no-sql` for both stages and support `--retry-views` from a local checkpoint.

**Email the final file** is an optional last step (Off by default) that can coexist with SQL insertion or run without it. After every successful producing run, including scheduled, pipeline and recovery runs, Metronome hands one Outlook email to the BI desktop with the same file(s) SQL insertion receives attached: the normalized CSV of each download, or the transformation result when a script runs. Recipients are validated addresses separated by semicolons; the subject defaults to `Metronome flow file: <flow> (run #N)` and can be replaced. When the files exceed 20 MB in total the email is still sent and names the file location instead of attaching it. Nothing is sent when a run fails (the owner failure alert still goes out) or finds nothing new. The hand-off is asynchronous: Run history and the run log show `handed to Outlook`, then Outlook's receipt (`submitted`, `failed` or `unknown` after 24 hours) once the Outlook watchdog reconciles it, and the run log offers **Send again**. A failed hand-off never changes the run status, which keeps the SQL result and freshness intact. Recipients stay in the Metronome database: recording, script and handover hashes ignore the step and generated standalone scripts never email.

**Choose from template** in the recording editor copies another Flow's saved recording (same portal module: ASAP or GSCM) into the current Flow as an independent draft, including parameters, output settings, checks, waits and GSCM bookmark targets but no test evidence or activation; testing the copy is optional, the previous steps remain reachable through Undo and Saved versions, and later edits or deletion of the source never touch the copy. **Replicate flow** includes the source recording by default and creates a new draft revision on the paused new flow.

The Pipelines lineage view can also refresh a resolved PostgreSQL materialized view with these credentials. That action preserves the existing Pipeline resource lock and exact source-identity checks. Metronome no longer provides a standalone file-import page or generates Prefect import scripts.

Pipeline Flow lineage is report-scoped. An exact Flow SQL target is matched by
server, database, schema, and table through the report's full recursive source
dependency graph, so an upstream table such as `asap_import` remains visible
when it feeds an intermediate materialized view. Static Excel/CSV output names
can appear as dashed **Possible file link** evidence, including a static
direct-file output, but they are deliberately not run automatically.
Executable Pipeline identity and governance for file-output Flows is a
separate feature; this release does not change `included_flow_ids` or legacy
source matching.

Portable recorded-Flow recovery retains a confirmed SQL commit until every
configured view finishes. `--retry-views` requires the matching SQL target and
original ordered view list in both the journal and checkpoint. If a script was
regenerated with a different plan, use the original script; missing, older or
corrupt recovery records require reconciliation before rerunning. Do not delete
them to bypass the SQL replay protection.

### 5. Run the scanner

Click "Run Scan Now" on the Scanner page, or hit the API:
```bash
curl -X POST http://localhost:8000/api/scanner/jobs/full-scan
curl http://localhost:8000/api/scanner/jobs/JOB_ID
```

Scanner mutations share one durable worker lane. The Scanner page and job API
show the active phase, source/database progress, heartbeat, failures, and recent
completed work; a second request reuses or reports the active job instead of
silently overlapping it. The older `/api/scanner/run`, `/probe`, `/pg-deps`, and
`/pg-cron` endpoints are non-blocking aliases for the same durable jobs.

## PostgreSQL "Last Updated" Probing

To show when PostgreSQL tables were last updated:

1. Export the query results from pgAdmin as a CSV named `latest_upload_date.csv`
2. Place it in the `data_governance` project root (same level as `app/`)
3. CSV must have columns: `schema_name, table_name, last_activity` (with a header row)
4. Run a scan - the prober runs automatically after each scan

You can also trigger a probe independently:
```bash
curl -X POST http://localhost:8000/api/scanner/probe
```

### Debugging probe matching

If "Last Updated" shows empty, open this URL in your browser to see what the CSV contains vs what's stored:
```
http://localhost:8000/api/scanner/probe/debug
```

Or paste this into Chrome DevTools Console (F12 → Console):
```js
fetch("/api/scanner/probe/debug").then(r=>r.json()).then(d=>console.log(d))
```

This shows `csv_samples` (what the CSV has) and `postgresql_sources` (what's in the database) side-by-side so you can spot the mismatch.

## Running Tests

Use the verifier with an explicit focused selection; it isolates the database,
temporary, browser-profile and Flow paths and records a JSON result under
`.test-runs/`:

```bash
python tools/check.py verify \
  --test tests/test_flows.py::test_safe_output_path_never_overwrites \
  --syntax app/flow_worker.py
```

```powershell
.\tools\check.ps1 -Mode Verify `
  -TestPath tests/test_flows.py::test_safe_output_path_never_overwrites `
  -SyntaxPath app/flow_worker.py
```

The full regression belongs to CI. See
[testing instructions and reports](docs/testing/README.md) for the release
package every merge to `main` carries.

## Service management (Windows install)

`setup.ps1` installs two NSSM services: `MXAnalytics` (the web app) and
`MXFlowsWorker` (the headless Flow worker). From inside the code folder:

```powershell
.\tools\nssm.exe status MXAnalytics
.\tools\nssm.exe restart MXAnalytics
.\tools\nssm.exe stop MXFlowsWorker
.\tools\nssm.exe start MXFlowsWorker
.\tools\nssm.exe remove MXAnalytics confirm   # uninstall
```

Headed Flow runs use the on-demand `Metronome_Flows_Headed` interactive task
instead of a service. "Just run" Python Flows start their scripts through the
`Metronome_Python_Desktop` interactive task (standard rights), which needs the
BI desktop account signed in; a locked or disconnected session is fine. To run
the app manually, stop `MXAnalytics` first, then:

```powershell
$env:DG_REPORTS_PATH = "\\MX-SHARE\Users\METOMX\Desktop\BI Report Originals"
$env:DG_DB_PATH = "..\governance.db"
$env:DG_AI_MOCK = "true"
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000
```

To let other machines reach the panel, open the port once:

```powershell
New-NetFirewallRule -DisplayName "Metronome" -Direction Inbound -LocalPort 8000 -Protocol TCP -Action Allow
```

## Environment variables

Set by `setup.ps1`; override them only for a manual run.

| Variable | Purpose |
| --- | --- |
| `DG_DB_PATH` | SQLite database file; defaults to `governance.db` beside the code folder |
| `DG_REPORTS_PATH` / `DG_TMDL_ROOT` | Where report exports and `.pbix` originals live |
| `DG_FLOWS_ROOT` | Root of the per-Flow folders; see [Flow paths](docs/flow_paths.md) |
| `DG_AI_MOCK`, `DG_AI_API_URL`, `DG_AI_API_KEY`, `DG_AI_MODEL` | Assistant provider settings |
| `PGHOST`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` | Read-only probe connection to PostgreSQL |
| `DG_UPLOAD_PGHOST`, `DG_UPLOAD_PGPORT`, `DG_UPLOAD_PGDATABASE`, `DG_UPLOAD_PGUSER`, `DG_UPLOAD_PGPASSWORD` | Separate write credentials used only by Flow SQL handoffs; the user and password apply to unassigned Flows |
| `DG_USER_SQL_PASSWORD_<person id>` | A person's SQL password, saved by the host PC from Users; assigned Flows sign in with it |
| `DG_USER_GITHUB_TOKEN_<person id>` | A person's GitHub Enterprise token, saved from Users; Python scripts of Flows that person owns read it as `METRONOME_GITHUB_TOKEN` |
| `DG_PORTAL_USER`, `DG_PORTAL_PASSWORD` | The company sign-on Flow workers use for ASAP and GSCM, in plain text. Edited under **System > Settings > Connections > Portal sign-in** or by hand in the settings file; read again at every sign-in |

`endpoint_url.txt`, placed in the project root one level above the code folder,
holds the assistant endpoint URL on a single line and takes priority over
`DG_AI_API_URL`.

### PostgreSQL is read-only

The `PG*` credentials are for `SELECT` only — never `INSERT`, `UPDATE`,
`DELETE`, `DROP`, `CREATE`, `ALTER` or `TRUNCATE`. The prober enforces this at
the connection level with `SET default_transaction_read_only = ON`, and the code
must contain no write query against them either. Flow SQL writes never use
them: they go to the `DG_UPLOAD_PG*` server and database, signed in as the Flow
owner's own SQL user or, for an unassigned Flow, the `DG_UPLOAD_PGUSER` account.

## Expected Folder Structure for TMDL Exports

```
{DG_TMDL_ROOT}/
└── reports/
    ├── Weekly_Sales/
    │   └── Weekly_Sales.SemanticModel/
    │       └── Definition/
    │           ├── Tables/
    │           │   ├── Main.tmdl
    │           │   ├── SKU Master.tmdl
    │           │   └── ...
    │           └── expressions.tmdl  (optional, for parameters)
    ├── Monthly_KPI/
    │   └── ...
    └── ...
```

## What it does

- **TMDL Scanner**: Parses your Power BI TMDL files to auto-detect all data sources (SQL Server, Excel, CSV)
- **Source Registry**: Tracks every data source, deduplicates across reports
- **Report Inventory**: Lists all reports with their upstream sources
- **Lineage Map**: Shows which sources feed which reports
- **Alerts**: Flags stale sources and broken references
- **Dashboard**: Opens first, on what belongs to the person using it. Failed production Flows, then HTML reports, materialized views and tables as lists that open and close, each saying how many rows need attention and why, with when each was last refreshed and the date its data goes up to (from the team's super view script), and the data issues to review. See [docs/dashboard.md](docs/dashboard.md).
- **Data validation**: Checks every Flow run that succeeds for common-sense problems (a download far smaller than the others, far fewer rows than usual, missing or repeated files) and shows each one on the dashboard as a card to mark as a valid issue (to fix, then closed as fixed once the Flow has run clean) or an invalid one (with why), with the folders and a starter query. See [docs/data_validation.md](docs/data_validation.md).
- **AI data auditor**: Optional on-demand or overnight inspection for silent download/insertion inconsistencies, with restricted reads and evidence-backed alerts. Requires separate administrator setup; see [configuration and security boundaries](docs/data_auditor.md).

See [PRODUCT.md](PRODUCT.md) for the product context and
[docs/production_hardening_plan.md](docs/production_hardening_plan.md) for the
current architecture and roadmap. The original build plan is kept as history in
[docs/archive/](docs/archive/README.md).
