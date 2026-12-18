# Outlook attachment flows

> New Flows are Python Flows: **Create flow** offers **Python scripts** and
> **HTML report** only, and the server refuses any other source. This page
> describes the Outlook Flows saved before that; they keep running on their
> schedules and can still be edited, paused and deleted.

An Outlook Flow acquires emailed flat files through the
signed-in user's desktop Outlook profile. The flow stores a free-text subject
substring, an automatically created managed folder, an optional transformation, the existing
daily/weekly/monthly schedule, and the normal optional SQL handoff.

When the sender has no fixed delivery time, add **More triggers** in the
Schedule step (for example weekdays at 08:00, 11:00 and 14:00). Each trigger
checks the Inbox; a check that finds no new attachment is the no-op described
below, so only the first new file runs the transformation, SQL and email
steps. Inherited Source freshness follows the main schedule (trigger 1).

## Message selection

- Only the default profile's top-level Inbox is searched. Subfolders and other
  mailboxes are not included.
- Subject matching is a case-insensitive substring match.
- Messages are inspected newest first. Messages with no supported attachment
  are skipped. Supported files are `.csv`, legacy `.xls`/`.xlt`, binary
  `.xlsb`, and OOXML `.xlsx`/`.xlsm`/`.xltx`/`.xltm` workbooks.
- The newest message with supported data must have exactly one supported
  attachment. More than one fails with an actionable error. Other attachment
  types do not count.
- Excel add-ins (`.xla`, `.xlam`, `.xll`) and password-protected/encrypted
  workbooks are unsupported. Macro-capable workbooks are read as stored cell
  values only; Metronome never executes VBA.
- Salesforce and similar systems sometimes put an HTML or XML data table in a
  file named `.xls`. For Outlook `.xls`/`.xlt` attachments only, Metronome
  recognizes UTF-8 and UTF-16 variants, preserves the attachment unchanged,
  and extracts the largest valid first-row-header table to the normalized CSV.
  HTML without a usable data table is rejected; portal HTML responses and HTML
  files named `.csv` remain errors so login pages cannot be loaded into SQL.
- Text-based Salesforce exports may also use tabs or semicolons despite their
  `.xls` name. Outlook normalization selects a delimiter only when it produces
  a structurally consistent table, so commas inside names and descriptions do
  not become extra columns. The resulting artifact is always a properly quoted
  UTF-8 CSV; no manual copy/paste or Excel resave is required.

The attachment identity is a SHA-256 receipt over the Outlook store, message,
attachment position, and original attachment name. Metronome advances that
receipt only after a producing run succeeds, including its SQL transaction. A
failed run remains eligible for safe reprocessing. An SQL-only retry cannot
roll receipt state backward past a newer successful message.

## No-op and storage behavior

A scheduled run succeeds as a no-op when no qualifying message exists or the
newest qualifying attachment matches the last successful receipt. A no-op does
not create/register a run folder, execute retention work, transform a file,
invoke SQL, or advance `last_success_at`. Pending retention work waits until the
next producing run. Clicking **Run** is an explicit force-reprocess operation,
including when it re-pokes an existing queued scheduled run.

After a new attachment is acquired locally, the worker creates and registers
an owned `#<run_id>_<dd-mm-yyyy>` folder and applies the keep-newest-three
protocol. In **Run folders** mode that folder is visible under the configured
target. In **Direct files** mode it lives in the worker profile's hashed private
artifact store; after the single attachment validates, the original workbook
or primary CSV is journal-published into the configured target. Outlook keeps
the attachment's original safe basename in v1, so only an identical basename
is replaced and dated attachment names accumulate. A no-op publishes nothing.

Outlook CSV is normalized in artifact storage; every Excel format keeps the
verified original and adds a `_normalized.csv` sibling used by transformations
and SQL. Normalized and transformed files remain private in Direct mode. This
is source-specific: ASAP CSV keeps its normalized configured filename as the
primary artifact and also records a byte-exact `_raw.csv` sibling.

## Flat-file validation

Outlook files do not use ASAP's preamble detection. The physical first row is
the header. A one-column file is valid, but blank or case-insensitively
duplicated headers, data beyond the declared headers, and header-only files are
rejected. Every populated Excel worksheet follows the same rule, and populated
worksheets must resolve to the same normalized header list before their rows
are streamed into one CSV.

## Desktop execution

The resident headless Flow worker still claims Outlook jobs and continues to
hold its persistent Edge profile lock. For acquisition it creates a distinct
interactive task named `Metronome_Outlook_Flow_<run_id>`, exchanges request and
result JSON with `tools/outlook_flow_attachment.ps1`, validates the returned
path and identity, and deletes only that task. The helper reads Outlook and
saves the selected attachment; it does not move, delete, flag, or mark mail as
read. The per-run task name cannot clobber the separate failure-alert email
task.
