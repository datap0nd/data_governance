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
  **After a view refreshes** (with a materialized view from the list). Each
  change is saved at once and the line says **Saved**. Times are Dubai time.
- **Last refresh**: the latest run's result and when it ended, or the live
  status and **Open the live log** while a run is queued or running.
- **Run** asks for confirmation and queues a refresh now; **Stop** stops the
  active one; **Run history** has the stages and the console; **Remove** deletes
  the line after typing the report's name. Removing a line does not touch the
  repository on GitHub.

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

`/llms.txt` on the running app carries a short version of this contract for an
AI assistant writing the script.

## What a run does

The run is an ordinary **Just run the scripts** Python run (see
[python_script_flows.md](python_script_flows.md)) whose one script is
Metronome's own runner, `app/html_report_runner.py`. The server builds its
command when the report is saved and again when each run is queued; the browser
never supplies a script path or arguments.

1. **Pull repository.** The first run clones into `repository` inside the
   report's Flow folder. Later runs fetch, check out the default branch at
   GitHub's commit, reset and remove untracked files. The token is sent as a
   header for the repository's host only: it is in no command line, remote URL
   or file, and it is masked in the console.
2. **Run `refresh_and_deploy.py`** with the worker's Python, in the repository's
   top folder. The console records the commit and the script's SHA-256. If the
   account has no Git author configured, commits are made as `Metronome`.

The run's exit code is the script's exit code. When the pull fails, or the
script is not in the top folder, nothing is run and the run fails with exit
code 2 and the reason in the console. Only one refresh per report can be queued
or running at a time. A report whose saved link cannot be used does not run:
remove it and add it again.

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
- **Pipelines** shows the chain *Flow → HTML report → published site*.
  Metronome does not read the script's data sources, so an HTML report's
  lineage starts at its Flow.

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
