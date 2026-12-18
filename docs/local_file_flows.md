# Local-file Flows

> New Flows are Python Flows: **Create flow** offers **Python scripts** and
> **HTML report** only, and the server refuses any other source. This page
> describes the file Flows saved before that; they keep running on their
> schedules and can still be edited, paused and deleted.

A file Flow uses one exact CSV or Excel file as its source: an absolute local
or UNC path, with the same schedule (including **More triggers**), owner,
transformation, and SQL append/replace options used by other Flows.

The background worker reads the path with its Windows service account. There
is an optional path policy in System > Settings > Paths: when enforcement is enabled the
source must be under the root's Local directory. The account must also be able
to read the configured file. A missing, inaccessible, changing, encrypted, malformed,
or incorrectly labelled file fails before transformation or SQL starts.

## Supported files

- CSV: `.csv`. The worksheet field is not used.
- Legacy Excel: `.xls`, `.xlt`.
- Binary Excel: `.xlsb`.
- OOXML Excel: `.xlsx`, `.xlsm`, `.xltx`, `.xltm`.

Excel Flows require one worksheet title. Matching is exact and preserves case
and whitespace. Only that worksheet is loaded; physical row 1 supplies the
headers, headers must be non-blank and unique ignoring case, and at least one
data row is required. The declared extension must match the detected content
family. In particular, HTML or text renamed to `.xls` is rejected.

## Snapshots and unchanged files

A producing run keeps the exact source bytes under `source/<original-name>`
and writes a separate normalized CSV for transformation and SQL. These are
worker-private artifacts, not files published to a user-selected output
folder. The newest three producing snapshots are retained.

Scheduled runs skip transformation and SQL when the source
identity is unchanged. A manual **Run** always forces another snapshot and
reprocesses it. An unchanged check creates no run folder and advances the last
execution-success timestamp without changing the last producing-success
timestamp.

Proving that a file is unchanged requires two complete reads whose byte count
and SHA-256 agree. Size and modification time can suggest that a file changed,
but cannot prove a no-op. Large workbooks on network shares therefore incur at
least two complete network reads on every scheduled check.

## Recovery

File-source runs cannot be resumed because each producing run is a single
atomic snapshot. If transformation or SQL fails after the normalized CSV is
saved, **Retry SQL** can reuse that private CSV while the receipt still matches
the Flow's current path, worksheet, configuration revision, and latest
successful identity. Changing the path or worksheet invalidates older retries.

## Appliance verification

After updating the Windows appliance, validate both a UNC CSV and workbook
using the real worker service account: scheduled processing, unchanged no-op,
manual force, SQL insertion, and an intentionally inaccessible-path failure.
