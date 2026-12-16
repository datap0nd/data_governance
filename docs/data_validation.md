# Data validation

A Flow run can succeed and load while something in it is plainly off: one
download of 100 KB among forty-nine of 200 MB, half the usual rows, two periods
with the same content. Metronome checks every run the moment it succeeds and
puts anything suspect on the [dashboard](dashboard.md) as a card under **Data
issues**, where a person decides.

Nothing here stops, fails or reruns a Flow, and nothing is emailed.

## The cards

Each issue is one card, top to bottom:

- a picture of what is off: the suspect figure in red beside what it is compared
  with (the small file beside the others, this run beside the last runs, the
  missing file among the usual ones, the two identical files);
- what looks wrong, the Flow, its owner and when the run finished (Dubai time);
- the reason in one or two sentences, with the suspect values marked;
- buttons for the folders to look in, the run log, and **Copy SQL**: a starter
  query for the table the Flow loads;
- **Invalid issue** and **Valid issue**.

| Tab | What is there | What can be done |
| --- | --- | --- |
| To review | What the checks found and nobody has looked at | **Valid issue** or **Invalid issue** |
| To fix | Valid issues: the data is wrong and someone has to act | **Fixed**, or **Back to review** |
| Fixed | Issues that were fixed, with how and the run that came out clean | **Reopen** |
| Invalid | Detections a person said were wrong, with why | **Reopen**, **Copy all with comments** |

**Valid issue**: the data is wrong. The card moves to **To fix** and keeps its
folders, run log and query for the investigation. Every table, view and HTML
report behind that Flow stays marked on the dashboard until it is fixed.

**Invalid issue**: the check picked up something that is not a problem. The card
asks **Why is this not an issue?** and is not saved without a few words (five
characters at least). The same finding is not raised again unless it gets clearly
worse.

**Fixed** asks **How did you fix it?** and records the full run that verified
the correction. **Verification pending** keeps the issue in **To fix** until
the latest checked full run supplies evidence for this particular issue.

- Unchanged downloads need the same set of files with complete checksums and
  changed content. A duplicate group needs distinct checksums for every member.
- A small file or row count must recover against comparable files. An incomplete
  script scan cannot confirm a fix. A short delivery needs the expected number
  of files and any specifically identified missing periods.
- A volume drop or spike needs the original measure back within its bounds.
  For instance, file size cannot verify how many rows were loaded.

A further full check can put the card back into **Verification pending**.
Older open issues need a fresh check after upgrading. Runs the checks pass over
do not count: a failed run, an SQL or view-refresh retry, a run that found
nothing new, a remote test, a resumed run (it holds only the files the failed
run left), and a run whose files are still being read. With the checks switched
off in Settings, Fixed is refused and says so. A fixed issue that a later run shows again is a
new card in To review; if the data is right by then, that card is an invalid
issue.

**Copy all with comments** on the Invalid tab copies every invalid detection
shown as text: the check, the Flow and run, what was detected, and why a person
disagreed. Choose **All** in the Owner box first to get everyone's. It is meant
for whoever tunes the checks.

**Undo** follows each decision. The page records who decided and when. The cards
open on the Flows of the person using the browser; the dashboard's **Owner** box
shows someone else's or **All**, and anyone can decide any card. The count
beside **Dashboard** in the menu is the number waiting for review for the owner
shown.

A folder button opens the folder when the page is used on the Metronome computer
itself. From another computer it copies the path, because a browser will not
open a folder from a web page. Older run folders are removed as new runs arrive;
the button says so when the folder is gone.

**Copy SQL** appears when the Flow loads a table through its SQL step. A script
that loads its data by itself has none.

## What is checked

Checked: each succeeded run of a **production** Flow, once, as the worker reports
it. When the feature first starts, the newest succeeded run of every production
Flow is checked once.

Not checked: draft Flows, failed runs, runs that found nothing new to do, SQL
retries, view-refresh retries and remote tests. A **resumed** run downloads only
what the failed run left, so its files are compared with each other but never
with earlier runs, and it does not count as history for later ones.

| Issue | Raised when | Stays quiet when |
| --- | --- | --- |
| Suspiciously small download | A file is below 5% of the typical size of the run's other files of the same type, and well apart from the smallest of them | Fewer than 4 files of that type; the others are under 64 KB; more than one file in ten is small; the same file or period was just as small in earlier runs; it is the newest period and that period always starts small (a small newest period that was listed and not marked invalid does not count as that) |
| Far fewer rows than the other files | The same comparison on row counts | The same guards, with a floor of 200 rows |
| Same content in more than one file | Two or more files of one run are byte for byte identical | Files under 4 KB |
| Fewer files than usual | The last three to five runs all produced the same number of files and this one produced fewer; the missing periods or files are named | The count has varied; fewer than three earlier runs |
| Far less data than usual | Rows loaded are below 50% of the smallest of the last runs. Without a load, the rows in the files are used, then their total size | Fewer than three earlier runs; small volumes; earlier runs that carry an unresolved issue are not taken as normal |
| Far more data than usual | The same measure is above the largest of the last runs by the same factor (twice, at 50%) | The same guards |
| Nothing changed since the last run | Every file is identical to the previous run's, at least 12 hours later, in a Flow whose content changed in each of the three runs before | The Flow has recently repeated content; fewer than four earlier runs; a file without a checksum |

A Flow with several exports produces several files for one period. Each export
is compared within itself, never with another export, which may be a different
size by nature.

One issue is kept per Flow, check and subject. A later run that shows the same
thing updates the card and its run count instead of adding another. An invalid
issue is not raised again unless it gets clearly worse (less than half the value
it had when it was marked invalid). A fixed issue that comes back is a new card.

### Python scripts

A Flow that hands its results to Metronome is checked like any other. A script
set to **Just run the scripts** records no files, so Metronome reads the files
written under the script's own folder during the run (name and size only, never
content, three levels deep) and compares them folder by folder. Files the script
saves anywhere else are not seen. HTML report Flows are not read this way.

## Settings

**System > Settings > Dashboard > Data issues**:

| Setting | Default |
| --- | --- |
| Check each run that succeeds | On |
| A file is suspect below this share of the others | 5% |
| Files a run needs before they are compared with each other | 4 |
| A run is suspect below this share of its smallest recent run | 50% |
| Recent runs each run is compared with | 10 |

Switching the checks off keeps the issues already on the page.

## Relation to the AI data auditor

The [data auditor](data_auditor.md) is a separate, optional overnight inspection
that needs its own setup and reads the loaded tables. Data validation needs no
setup, uses only what Metronome already records about each run, and runs after
every run.

## Code

`app/flow_validation.py` holds the checks and the queue,
`app/routers/validation.py` the endpoints under `/api/validation`, and
`app/static/data_validation.js` the cards. The tables are
`flow_validation_issues` and `flow_validation_runs`.
