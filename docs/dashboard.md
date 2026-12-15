# Dashboard

Metronome opens on the dashboard. From the top:

1. **Three numbers**: production Flows whose last finished run failed (with
   their names; the number opens Flows), data issues waiting for review, and
   issues marked wrong and not yet fixed.
2. **Tables and materialized views**: every SQL table and materialized view
   Metronome knows, with **Last refreshed** and **Data up to**.
3. **Data issues**: one card for each thing the checks on Flow runs found; see
   [data validation](data_validation.md).
4. **Power BI reports and sources**: reports, sources, health trend and alerts,
   as before.

## Whose

The first three parts open on what belongs to the person using the browser: their
failed Flows, their tables and materialized views, the data issues of their
Flows. The **Owner** box at the top shows someone else's instead, **All**, or
**No owner**. The choice holds while the tab stays open; a new tab opens on the
person again. The count beside **Dashboard** in the menu follows the same
choice. On a browser where nobody has been chosen in Users, everything is shown.

What belongs to a person:

- a Flow they own;
- a table loaded by a Flow they own. A table two people's Flows load is in
  both lists;
- a materialized view built on such a table, directly or through other views
  (plain or materialized), or refreshed by a Flow they own. A view built on two
  people's tables is in both lists;
- a table or view whose owner on the Sources page is their name.

The **Owner** column names them. The Power BI part is not narrowed.

When the first three cannot be loaded, the page says so with **Try again** and the
Power BI part stays usable.

## Tables and materialized views

The list holds the tables and materialized views the PostgreSQL scans have
recorded, on the read-only probe server and the Flow upload server. Plain views
are left out: they hold no data of their own.

| Column | Where it comes from |
| --- | --- |
| Last refreshed | The last write PostgreSQL reports for the relation, read at each freshness check. For a materialized view that is its last refresh. A refresh a Flow ran after the latest check is used when it is newer. Needs `track_commit_timestamp = on` on the server; without it the column reads **Not known** |
| Data up to | The super view script, below |
| Flow | The production Flow that loads the table through its SQL step |
| Marked | **Flow failed** when that Flow's last finished run failed; the number of its data issues waiting for review |

Marked rows come first. A column heading sorts by that column; the box finds a
table by its name or its Flow. **Not known** means Metronome has no value, never
that the table is empty.

## Data up to: the super view script

How far the data of a table goes cannot be read from PostgreSQL's own
bookkeeping: the column that says it differs for every table. That logic stays
in one SQL script the team maintains. Metronome runs it and shows what it
returns.

Set it in **System > Settings > Freshness and alerts > Data up to (dashboard)**:

| Setting | Meaning |
| --- | --- |
| Super view script | The full path of the `.sql` file on the Metronome computer |
| Database the script runs in | Empty uses the database of the Flow upload connection |
| Run the script again every | Minutes, while a dashboard is open. **Read now** on the dashboard runs it at once |

What the script must return: one row per table or materialized view, with

- a text column holding its name: `schema.table`, `table` alone, or
  `database.schema.table`; a separate schema column is also understood;
- a date or timestamp column holding the date its data goes up to.

Column names and extra columns do not matter. A name the scans have not listed
is still shown, with **Last refreshed** not known.

```sql
CREATE MATERIALIZED VIEW reporting.super_view AS
SELECT 'staging.sales_raw' AS object_name, max(week_end) AS up_to FROM staging.sales_raw
UNION ALL
SELECT 'reporting.mv_sales_weekly', max(week_end) FROM reporting.mv_sales_weekly;
```

Metronome never creates, refreshes or drops anything. From the file it takes one
query and runs only that, in a read-only session (the Flow upload server, else
the probe server): the body of the `CREATE [MATERIALIZED] VIEW ... AS`, or, when
the file has none, its last `SELECT`. So the script that builds the view can be
used as it is, and so can a file that only reads the view the team already
refreshes:

```sql
SELECT object_name, up_to FROM reporting.super_view;
```

The first form computes the dates at each read; the second shows what the view
held at its last refresh.

When the file cannot be read, holds no query, or PostgreSQL refuses the query,
the dashboard says so above the list and keeps the dates of the last good read.

## Code

`app/data_overview.py` (failed Flows, the list, the script),
`app/routers/overview.py` (`/api/overview`), `app/static/data_overview.js` (the
page). The script's answer is kept in the tables `data_up_to` and
`data_up_to_state`.
