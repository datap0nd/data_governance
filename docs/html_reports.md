# HTML reports

An **HTML report** is a static report kept in its own Git repository and
published as a site (for example GitHub Pages on the company's GitHub).
**Flows > HTML Reports** refreshes such reports. Each report is one line, and
the report also appears in **Reports** and **Pipelines** next to the Power BI
reports.

A refresh does two things, in this order:

1. **Metronome pulls.** It brings its own copy of the repository to GitHub's
   version of the default branch, signed in with the GitHub token of the
   report's owner.
2. **The repository's script runs.** Metronome starts `refresh_and_deploy.py`
   from the repository's top folder. That script does everything else: read the
   data, rebuild the report, commit and push.

Metronome does not build, commit or push anything itself. The same script
therefore also works by hand, from a clone someone pulled themselves.

## The HTML Reports tab

- **Add a report**: paste the repository's https link and press **Add report**.
  The report takes its name from the end of the link, and the person who adds
  it becomes its owner. A link that is already in the list is refused.
- **Refreshes**: choose on the line itself, without opening anything:
  **Manual only**, **Daily** (with a time), **Weekly** (with days and a time) or
  **After a view refreshes** (with a materialized view from the list). A
  choice shows on the line at once with **Saving…**, then **Saved**; a change
  the server refuses is put back and the reason is shown above the list. A
  time is saved when typing pauses. Changes to one line are saved one after
  another, so the last choice is the one kept. Times are Dubai time.
- **Reports refreshing now**, at the top of the tab while anything is queued or
  running: each report with its status, the worker running it, the steps done
  and the current stage, updated in place every two seconds as on the Flows
  list, with **Live log** and **Stop**. Nobody has to open Run history to
  follow a refresh.
- **Last refresh**: the latest run's result and when it ended, or the live
  status and current stage while a run is queued or running.
- **Run** asks for confirmation and queues a refresh now; **Stop** stops the
  active one; **Run history** has the stages and the console; **Remove** deletes
  the line after typing the report's name. Removing a line does not touch the
  repository on GitHub.

The tab stays current without a page reload: a report added, changed or
removed from another computer shows within about a minute, and a refresh
that starts or ends shows within seconds. **Run history** asks for the runs
each time it opens and, while it is open, follows them: a queued run, a worker
taking it, its progress and its result appear in place. The Flows list picks up
a Flow added, renamed, rescheduled or deleted elsewhere when the set of Flows
changes or a run ends, and never redraws under an open menu, dropdown or
dialog.

Only the report's owner or the host PC can change or remove a line; anyone may
run it or read its history. Other people's lines show the schedule as text.

### Owner and GitHub token

Every HTML report has an owner, and every pull and push uses that owner's own
GitHub token, saved under **Users > GitHub token** (see
[Flow scripts and tokens](python_script_flows.md)). The tab says so before
anything is added:

- Without a person chosen on this computer, nothing can be added.
- A person without a saved token cannot add a report.
- A report whose owner later removes their token, or loses ownership, does not
  run. A scheduled or view-triggered run records the reason on the line.

Metronome never uses another person's token and never falls back to the Git
sign-in of the Windows account.

### After a view refreshes

The list holds the materialized views Metronome knows from the PostgreSQL scan.
The report is queued each time **Metronome itself** refreshes that view: after a
Flow's SQL insertion, from a source's **Refresh** button, or in a full pipeline
refresh. A view refreshed by something outside Metronome (a database job, a
person in a SQL client) does not start anything, because Metronome does not see
it. A report that cannot be queued at that moment (already running, owner
without a token) is skipped with the reason on its line; the view refresh that
triggered it is never failed by it.

## Setting up

1. **Git on the worker PC**, on `PATH` for the account that runs Flows.
2. **The owner's token** in **Users > GitHub token**, able to read and push the
   report's repository.
3. **The script in the repository**: `refresh_and_deploy.py` in the top folder of
   the default branch. **Settings > Flows > HTML reports > Refresh script in
   each repository** changes that name for every report; only the host PC can
   change it. It is one `.py` file name, never a path.
4. Whatever the script imports must be installed in the Python the worker uses
   (**Settings > Folders > Default Python for script Flows**).
5. **When the Flows root is a network path** (`\\server\share\...`), set
   **Settings > Flows > HTML reports > Local folder for report copies** to a
   folder on a local disk of the worker PC, for example `D:\MetronomeHtml`.
   See below.

### Local folder for report copies

By default each report's copy of its repository is `repository` inside its Flow
folder, under the Flows root. When that root is a network path, a script that
starts `npm` (or any `.cmd` tool) fails: such tools run through `cmd.exe`, which
does not accept a network path as its working folder, prints "UNC paths are not
supported. Defaulting to Windows directory." and runs the tool from
`C:\Windows`, where there is no `package-lock.json`. Git, Python and Node
themselves are unaffected, so the pull succeeds and the build then fails.

| Setting | Default | Effect |
| --- | --- | --- |
| **Local folder for report copies** | empty | Empty keeps today's place, `<Flow folder>\repository`. When set, a report's copy is `<local folder>\<report name>`. |
| **Delete the copy after each run** | off | Only with a local folder. On removes the report's copy when its script finishes, succeeded or failed, so every run pulls a fresh one. |

- The folder must be a full path on a local disk (a drive letter). A network
  path or a relative path is refused with the reason, and so is a folder
  Metronome cannot create or write to. Only the host PC can change either
  setting, and a change applies to runs queued after it.
- Each report has its own folder, named after the report. A folder there that
  holds another repository is refused instead of being overwritten.
- Deleting removes only a repository copy that sits directly inside the local
  folder. Nothing outside it is ever deleted, and the console says which folder
  was kept or deleted.
- Copies already made under the Flow folders are left where they are and are
  no longer used; a person may delete them.

## Writing `refresh_and_deploy.py`

The script reads its credentials from the environment, never from a file path
of its own. Under Metronome the variables come from Metronome's own settings;
by hand they come from whoever runs it.

| The script needs | Under Metronome | By hand |
| --- | --- | --- |
| PostgreSQL (read-only) | `PGHOST`, `PGDATABASE`, `PGUSER`, `PGPASSWORD` from Metronome's `.env` | The person's own variables |
| Git sign-in for `git push` | Already signed in as the report's owner | The person's own Git sign-in |
| Working folder | The repository's top folder | Wherever the clone is |

A template:

```python
"""Refresh this report and publish it. Run by Metronome after a pull, or by hand."""
import os
import subprocess
import sys
from pathlib import Path

import psycopg2

HERE = Path(__file__).resolve().parent


def git(*arguments):
    return subprocess.run(["git", *arguments], cwd=HERE, check=True,
                          capture_output=True, text=True).stdout


def main():
    # 1. Read: every credential comes from the environment.
    with psycopg2.connect(
        host=os.environ["PGHOST"], dbname=os.environ["PGDATABASE"],
        user=os.environ["PGUSER"], password=os.environ["PGPASSWORD"],
        port=os.environ.get("PGPORT", "5432"),
    ) as connection, connection.cursor() as cursor:
        cursor.execute("SELECT region, total FROM sales.daily_summary ORDER BY region")
        rows = cursor.fetchall()
    if not rows:
        print("The query returned no rows; the report was left as it is.", file=sys.stderr)
        return 1

    # 2. Build the report's files.
    body = "".join(f"<tr><td>{region}</td><td>{total}</td></tr>" for region, total in rows)
    (HERE / "index.html").write_text(f"<table>{body}</table>", encoding="utf-8")

    # 3. Publish: commit only when something changed, then push.
    git("add", "-A")
    if not git("status", "--porcelain").strip():
        print("Nothing changed; nothing to push.")
        return 0
    git("commit", "-m", "Refresh report")
    git("push")
    return 0


if __name__ == "__main__":
    sys.exit(main())
```

Rules for the script:

- **Do not pull and do not handle the token.** Metronome has already pulled, and
  Git is already signed in for the repository's host. A plain `git push` works.
- **Exit `0` only when the refresh worked.** Any other exit code fails the run;
  an uncaught exception does that by itself.
- **Never print a credential.** The worker masks known secret values, but the
  console keeps what was printed.
- **Expect a clean copy.** Each run starts from GitHub's version; files a
  previous run left behind, committed or not, are discarded. Keep nothing in
  Metronome's copy that is not pushed.
- Optionally report progress with `METRONOME_STAGE` lines (below).
- Write the relations you query with their schema (`FROM sales.daily_summary`),
  so Pipelines can show what the report is built from. When the SQL is built at
  run time, declare them with a `METRONOME_SOURCE` line
  ([What the report reads](#what-the-report-reads)).

`/llms.txt` on the running app carries a short version of this contract for an
AI assistant writing the script.

## What a run does

The run is an ordinary **Just run the scripts** Python run (see
[python_script_flows.md](python_script_flows.md)) whose one script is
Metronome's own runner, `app/html_report_runner.py`. The server builds its
command when the report is saved and again when each run is queued; the browser
never supplies a script path or arguments.

1. **Pull repository.** The console first names the folder ("Using local copy
   at ..."). The first run clones into it; later runs fetch, check out the
   default branch at GitHub's commit, reset and remove untracked files. Only
   the newest commit is fetched (a shallow copy), so a repository with a long
   or heavy history pulls quickly; a script that needs older commits fetches
   them itself. The token is sent as a
   header for the repository's host only: it is in no command line, remote URL
   or file, and it is masked in the console.
   Before the script starts, the pulled files are read for the relations the
   report queries ([What the report reads](#what-the-report-reads)); this is
   not a stage and cannot fail the run.
2. **Run `refresh_and_deploy.py`** with the worker's Python, in the repository's
   top folder. The console records the commit and the script's SHA-256. If the
   account has no Git author configured, commits are made as `Metronome`.

The run's exit code is the script's exit code. When the pull fails, or the
script is not in the top folder, nothing is run and the run fails with exit
code 2 and the reason in the console. Only one refresh per report can be queued
or running at a time. A report whose saved link cannot be used does not run:
remove it and add it again. Removing a report keeps its Flow folder, so the
report added again gets a new folder beside it, named with its Flow number.

## Stages, history and timings

The process **exit code decides the result**: `0` succeeded, anything else
failed. Stopping, a time limit or a worker failure also fail the run. Stage
events describe progress only; no event can make a run succeed.

Metronome reports the two stages above. A script may add its own as **stdout**
lines that begin with `METRONOME_STAGE`, a space and one JSON object:

```text
METRONOME_STAGE {"version":1,"report":"sales_daily_html","stage":"Extract","status":"started"}
METRONOME_STAGE {"version":1,"report":"sales_daily_html","stage":"Extract","status":"succeeded","duration_seconds":42.4}
```

| Field | Rule |
| --- | --- |
| `version` | The number `1`. Another number is ignored and counted; anything else is malformed. |
| `report` | The report's name as on its line: the end of the repository link. An event for another report is ignored and counted. |
| `stage` | The stage name, at most 200 characters once cleaned. |
| `status` | `started` (or `running`) opens a stage; `succeeded` or `failed` completes it. |
| `duration_seconds` | Required on `succeeded` and `failed`: a number from 0 to 604800. |

Every field is untrusted. Only the five fields above are read. Stage names lose
control characters and anything shaped like a credential. A stage's start time
is when the worker captured the line. Malformed lines are counted and the run
log says how many; the original lines stay in the console.

The expanded run log has an **HTML report refresh** section with the report,
its site and repository links, the result from the exit code, the total
duration and a table of each stage with its status, start time (Dubai) and
elapsed time. A successful run says that GitHub Pages may still be deploying: a
push is not a deployment, so open the site to confirm the new version. The
parsed record is stored once per run in `flow_runs.stages_json` (at most 100
stages).

## Reports and lineage

Adding an HTML report creates or updates its entry in **Reports**: kind
**HTML**, the report's name, its repository link, its schedule and its owner.

- **Data health** is the latest finished refresh (succeeded is healthy, failed
  or stopped is degraded), or unknown before the first one.
- A name that another report already uses is refused, so a Power BI report and
  an HTML report are never merged. Removing the line archives its report entry
  with its links, documentation and tasks; adding the same repository again
  takes that archived entry back.
- The Power BI sync never matches, refreshes or archives an HTML report, and
  Power BI usage is never attributed to one.
- **Pipelines** shows how the report is refreshed (*repository → Flow → HTML
  report → published site*) and, under it, what the report reads: its tables
  and views, the tables those views are built from, and the Flows that load
  them. See [What the report reads](#what-the-report-reads).

## What the report reads

Metronome learns an HTML report's sources from three places:

1. **The repository.** After every pull, before the script starts, Metronome
   reads the pulled files for the PostgreSQL relations they query: names after
   `FROM` and `JOIN`, and quoted `"schema.relation"` strings such as a list of
   tables. It reads `.py`, `.sql`, `.ipynb`, `.r`, `.js`, `.mjs`, `.cjs`, `.ts`,
   `.ps1`, `.sh`, `.bat`, `.cmd`, `.yaml`, `.yml`, `.toml`, `.json`, `.ini` and
   `.cfg` files, skips `.git`, `node_modules`, `dist`, `build` and virtual
   environments, and never changes a file. The console says how many names it
   read.
2. **The script.** A script that builds its SQL at run time, so that no file
   spells the relation out, declares it with one stdout line (below).
3. **The schedule.** A report set to refresh **after a view refreshes** reads
   that view, and shows it before its first refresh.

A name is only a candidate. It becomes a source when it is a relation Metronome
already knows by its exact server, database, schema and name, or when the
read-only catalog of the reporting database (`PGDATABASE`) confirms it exists.
Anything else, such as `os.path`, a CTE name or a file name in quotes, is never
turned into a source. The catalog check uses the probe account in a read-only
session and reads `pg_class` only. A name without a schema is resolved through
that account's search path, which is how the script, signed in as the same
account, reads it.

- Names are confirmed straight after a refresh, in the daily scan, and by
  **Recheck lineage** on the Pipelines page. Until PostgreSQL has answered, a
  name Metronome does not know yet is shown as not confirmed.
- Each successful refresh replaces what the previous one found, so a query
  removed from the repository leaves Pipelines at the next refresh. A failed
  refresh still updates what the files show, and keeps what the script had
  declared. A refresh that could not pull changes nothing.
- A relation in another database links only when exactly one relation
  Metronome knows carries that schema and name, or when the name is written
  with its database (`database.schema.relation`).
- Linked relations count as the report's sources everywhere: **Reports** shows
  them, their freshness is probed, and the report's data health is the worse of
  its latest refresh and its sources. A source someone linked by hand under
  **Sources** is kept.
- At most 400 names are kept per report; the page says when more were found.
- Reading stops after 3,000 files or 20 seconds. A reading that stopped early
  adds the names it found and removes none; the page says the list may be
  incomplete.

### Declaring a source from the script

```text
METRONOME_SOURCE {"version":1,"report":"sales_daily_html","relations":["sales.daily_summary","ops.weekly_kpi"]}
```

| Field | Rule |
| --- | --- |
| `version` | The number `1`. Another number is ignored and counted. |
| `report` | The report's name as on its line. A line for another report is ignored. |
| `relations` | A list of names: `relation`, `schema.relation` or `database.schema.relation`. Unquoted names are read in lower case, as PostgreSQL reads them; write `"Mixed Case"` in double quotes to keep the spelling. |

Every field is untrusted, as with `METRONOME_STAGE`: a declared name is checked
the same way as one read from a file, and no line can make a run succeed.

## Upgrading from the controller design

Earlier versions started a separately installed *dashboard refresh controller*.
That design is gone, with its six settings, the dry run and live modes and the
test run.

- An existing HTML report Flow that saved a repository link appears in the tab
  and runs the new way from its next run: pull, then the repository's script.
  Its repository therefore needs `refresh_and_deploy.py`, and its owner needs a
  saved token. Until then its runs fail with the reason; nothing else is run in
  its place.
- A monthly schedule or extra trigger times saved by the earlier builder keep
  running. The line shows them (**Monthly, day N**, "Plus N more saved times")
  and they stay until another option is chosen on the line.
- A Flow saved without a repository link is shown as unusable and never runs.
  Remove it and add the repository again.
- The controller's settings are deleted on start. The controller's own folder
  and the report clones under the old report root on the worker are not
  touched; Metronome no longer uses them and a person may delete them.

## Rollback

Pause every HTML report before reverting. Older code would start the saved
script, which is now Metronome's runner, with arguments it does not expect, and
the controller settings it needs are gone and would have to be entered again.
Metronome's copies of the repositories stay in the Flow folders and are inert.
