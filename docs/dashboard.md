# Dashboard

Metronome opens on the dashboard. From the top:

1. **Three numbers**: production Flows whose last finished run failed (with
   their names), data issues waiting for review, and issues fixed in the last
   24 hours.
2. **HTML reports, Materialized views, Tables**: three lists that open and
   close, each with **Last refreshed** and **Data up to**, and in red how many
   of its rows need someone.
3. **Data issues**: one card for each thing the checks on Flow runs found; see
   [data validation](data_validation.md).

## Whose

The page opens on what belongs to the person using the browser: their
failed Flows, their HTML reports, tables and materialized views, the data issues
of their Flows. The **Owner** box at the top shows someone else's instead, **All**, or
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
- a table or view whose owner on the Sources page is their name;
- an HTML report refreshed by a Flow they own.

The **Owner** column names them.

When the page cannot be loaded, it says so with **Try again**.

## The numbers

| Number | Click |
| --- | --- |
| Failed Flows in production | Opens **Flows** with **Last run** set to **Failed** and **User** set to the owner shown on the dashboard; other filters are cleared and every source holding a failed Flow is open. **Clear filters** on that page goes back to all Flows. A failed HTML report refresh is counted here too and is listed under **Flows > HTML Reports**, not in the Flows list: when report refreshes are all that failed, that tab opens instead |
| Data issues to review | Opens the **To review** cards |
| Fixed in the last 24 hours | Opens the **Fixed** cards. It counts issues marked fixed in the last 24 hours, for the owner shown |

## HTML reports, materialized views and tables

Each list sits under a heading that opens and closes it. All three start closed;
what a browser left open is open the next time. The heading says how many rows
the list holds for the owner shown and, in red, how many **need attention**.
Typing in the search box opens the lists that hold a match: by name, by Flow, by
what a report reads, or by the Flow behind a reason.

Under its name a report says what it **Reads**. The first three tables or views
are named; **and N more** opens the rest and **Show fewer** closes them again.
A search that matches a table behind **and N more** shows the whole list. Names,
Flows and reasons wrap inside their column, so a long row gets taller and the
list stays as wide as the page.

A row needs attention when a production Flow behind it

- failed on its last finished run (**Flow failed**),
- has data issues waiting for review, or
- has valid data issues still to fix.

"Behind it" is the Flow that loads the table, and for a view or a report every
Flow that loads something it reads, through any number of views. The row names
each reason and its Flow. **Flow failed** opens Flows on the failed ones, or
**Flows > HTML Reports** when the Flow is a report refresh; a data issue reason
opens the cards on **To review** or **To fix**. When the Flow
belongs to someone other than the owner shown, the Owner box changes to **All**
so the card is there.

The tables and materialized views are the ones the PostgreSQL scans have
recorded, on the read-only probe server and the Flow upload server. Plain views
are left out: they hold no data of their own. HTML reports are the reports a
Flow refreshes (**Flows > HTML Reports**).

| Column | Where it comes from |
| --- | --- |
| Last refreshed | The last write PostgreSQL reports for the relation, read at each freshness check. For a materialized view that is its last refresh. A refresh a Flow ran after the latest check is used when it is newer. Needs `track_commit_timestamp = on` on the server; without it the column reads **Not known** |
| Last published (reports) | The last refresh run that published the report |
| Data up to | The one value its own query returns, below. A report is as current as the oldest thing it reads, so it shows the earliest date among its tables and views |
| Flow | The production Flow that loads the table through its SQL step, or refreshes the report |
| Needs attention | The reasons above |

A report also lists what it reads under its name. Rows that need attention come
first. A column heading sorts by that column. **Not known** means Metronome has
no value, never that the table is empty.

## Data up to: one query per table or view

How far the data of a table goes cannot be read from PostgreSQL's own
bookkeeping: the column that says it differs for every table. So each table or
materialized view has its own query, one `SELECT` that returns one value:

```sql
SELECT max(week_end) FROM staging.sales_raw
```

The value is usually a date. A timestamp is shown in Dubai time, and anything
else (a week such as `2026-W50`) is shown as the query returned it. Queries are
written in **System > Settings > Dashboard > Data up to queries**, where every
table and materialized view the scans know is listed. **Test** runs what is
typed without saving it; **Save and read** stores it and runs it once. Anyone
can write a query; the server accepts a single `SELECT` only.

A query runs:

- when someone presses **Read** on its row of the dashboard, or **Read all**
  above the lists (every query of the databases the dashboard lists);
- by itself after a Flow run succeeds, for the table that run wrote through its
  SQL step and for each materialized view it refreshed. **Read data up to after
  a Flow run** in the same settings tab switches this off.

Nothing runs on a timer, and opening the dashboard runs nothing.

On the dashboard the column shows the value with how long ago it was read, or:

| Shown | Meaning |
| --- | --- |
| Set a query | No query yet. The link opens that table's editor in Settings |
| Not read yet | A query is saved and has not run |
| Query failed | The last run of the query failed; the reason shows on hover and in Settings. The last good value stays beside it |
| Not monitored | Left out on purpose |

A table that needs no such value, a static mapping table for instance, is left
out by unticking **Monitored** on its row in Settings. Its query, if it has
one, is kept and no longer run.

Metronome never creates, refreshes or changes anything with these queries. Each
is one statement with no semicolon inside it, and runs in a read-only
transaction of its own that is rolled back, so a query can neither write nor
change the session for the query after it. It is sent to the PostgreSQL server
the table was scanned on, as the freshness check is: the probe account on the
probe server, the Flow upload account on the Flow server. A table on a server
that is not in **System > Settings > Connections** is not asked anywhere. The
time limit is **System > Settings > Scanner > Longest a single query may run**
(180 seconds unless changed). A query must return exactly one column and one
row that is not empty; otherwise the row says which of these failed.

## Which databases are listed

**System > Settings > Dashboard > Databases on the dashboard** takes the names
of the databases whose tables and materialized views the dashboard lists.
Empty lists every database the scans know; their names are shown under the
setting. With one database listed, rows read `schema.table`; with several,
`database.schema.table`. The dashboard names what is left out. Settings keeps
listing the tables of every database, so a query can be prepared before a
database is shown.

The same tab holds the checks behind the data issue cards
([data validation](data_validation.md)).

## Code

`app/data_overview.py` (failed Flows, the lists, the queries),
`app/routers/overview.py` (`/api/overview`), `app/static/data_overview.js` (the
page), `app/static/settings.js` (the Settings tab). Queries and their last
answers are kept in the table `data_up_to_queries`. The tables `data_up_to` and
`data_up_to_state` are left from the script the dashboard read before; nothing
reads them.
