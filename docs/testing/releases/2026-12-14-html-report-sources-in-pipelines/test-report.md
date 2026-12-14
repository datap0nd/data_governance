# 2026-12-14: Pipelines shows what each HTML report reads, down to the Flows: test report

- Plan: [test-plan.md](test-plan.md)
- Change/PR: link in the PR's testing section
- Evidence cutoff (UTC): 2026-12-14 14:02
- Tested code revision: the branch head that carries this file, on `main` at
  `0adcba6`. The pytest run below is of the working tree after the two review
  fixes; the Node run and the browser walk are of `dfefc59`, before them (the
  fixes change no page code)
- Environment: Linux 6.18 (cloud container), Python 3.13.18 checkout-owned
  `.venv`, Node 22.23, Git 2.43.0, Playwright 1.63.0 driving the container's
  Chromium. No PostgreSQL server, no GitHub server, no Windows worker
- Overall finding: every planned case passes (automated, synthetic). No real
  report repository and no real PostgreSQL catalog was read; see limitations.

## What was asked

"pipelines section didnt work properly, it doesn't show up the full lineage.
it should pick up all the sources of each html, down to the flows."

## Change

- `app/html_report_runner.py`: after the pull and before the script, the
  repository's text files are read for relation names (after `FROM`/`JOIN`,
  and schema-qualified names in string literals), bounded to 3,000 files,
  1 MB a file, 20 seconds and 400 names. They are printed as
  `METRONOME_SOURCE` lines. Reading never fails or delays a refresh beyond
  those limits.
- `app/html_report_sources.py` (new): reads those lines from the console as
  untrusted input; keeps candidates in `html_report_references`; links a
  candidate only when it matches an exact known relation or the read-only
  catalog confirms it; writes confirmed relations as the report's tables.
- `app/html_reports.py`, `app/routers/flows.py`: the lines are collected with
  the stages; a finished run records them; saving a schedule records the view
  a report waits for.
- `app/routers/lineage.py`, `app/static/app.js`, `style.css`: **Pipelines**
  shows an HTML report in the Flows, Upstream, Sources columns with a final
  **HTML report** column, the publishing chain above, and a note that says
  what was read, when, and which names are not confirmed.
- `app/routers/scanner.py`, `app/scanner/runner.py`: **Recheck lineage** and
  the full scan ask the catalog again before the dependency scan.
- `app/scanner/report_source_identities.py`, `pipeline_insights.py`: the two
  Power BI passes that guess a table's source skip HTML reports, whose links
  are already exact.
- `app/database.py`: one table, one index, one column.
- `docs/html_reports.md`, the `/llms.txt` guide: what is read, how to declare
  a source from a script.

Unchanged: the probe account stays read-only (two `SELECT`s on `pg_class`,
`pg_namespace` and `to_regclass`); the `METRONOME_STAGE` format; schedules;
token handling; Power BI lineage; Flow matching, which is still by exact SQL
target.

## Executed checks

| Check/case IDs | Command or procedure | Revision/environment | Result/counts/duration | Evidence |
| --- | --- | --- | --- | --- |
| S-01 to S-13 | The `python tools/check.py verify` command in the plan | Working tree on `dfefc59` with the two review fixes, Linux | PASS: 334 passed, 0 failed, 0 skipped, 50.9 s. 2 warnings, both deprecation notices raised when the installed Starlette test client is imported | `.test-runs/20261214T140032450Z-12164-8cb8e822/result.json` |
| S-01 to S-13 without S-04a and S-04b, first run | The same command | Working tree on `0adcba6` before the review fixes | PASS: 332 passed, 0 failed, 0 skipped, 47.5 s, the same 2 warnings | `.test-runs/20261214T135225977Z-7161-38761bd5/result.json` |
| S-14 and the other Node contract tests | `for f in tests/*.mjs; do node "$f"; done` | `dfefc59`, Node 22.23 | PASS: 31 of 32 files. `tests/test_gemini_extension.mjs` stops on a missing `pg` package in this container and does the same on unchanged `main` | Console output |
| S-15 | Playwright script (outside the repository) against `uvicorn` on `127.0.0.1` with a scratch database holding four fictional HTML reports. The preview started the app without its background runtime | `dfefc59`, Chromium, 1500 × 900 | PASS: every step below. One request failed with 500; see findings | Console output; five screenshots outside the repository |

## Unperformed or blocked in-scope checks

| IDs | Status | Reason | Next action |
| --- | --- | --- | --- |
| Full regression | NOT RUN | Final-head CI runs after this file is committed | Record the `Merge ready` run URL and head SHA in the PR before merging |

## Usability evidence

Synthetic: fictional report, relation and Flow names.

1. A refreshed report with everything confirmed: columns **Flows 3**,
   **Upstream 1 4**, **Sources 3**, **HTML report 1**; the chain *Repository →
   Flow → HTML report → Published site* above; the note says when the sources
   were read and from which commit.
2. Click a source: it, its upstream tables, the Flow that loads one of them and
   the report card are traced; everything else dims.
3. Hover an edge into the report card: "<report> reads <relation>: queried in
   refresh_and_deploy.py:31."
4. A report that waits for a view and never ran: the view, its two upstream
   tables and the loading Flow show, with a note that the rest appears after
   the first refresh.
5. A report with a name PostgreSQL does not have: one source shows, and the
   note reads "1 name is not confirmed yet (<name>). Recheck lineage asks
   PostgreSQL again."
6. A report that never ran and waits for no view: the chain and "Run the
   report once from Flows > HTML Reports".
7. Hide the Flows column: "Flows are hidden—Show Flows"; showing it restores
   the column. The Power BI Tables switch leaves the HTML report column alone.
8. **Refresh report** and **Refresh full pipeline** stay unavailable for an
   HTML report, with their existing explanation; **Recheck lineage** is
   available.

## Findings, limitations and retests

- During the walk, `/api/pipeline-insights/sources/{id}/sample` answered 500
  ("no such table: relation_samples") when a source was opened. The preview
  started the app without its background runtime, which is what creates that
  sidecar database; the endpoint is not part of this change and its own tests
  (`tests/test_pipeline_insights.py`) pass in the verifier run. Not retested in
  a preview with the runtime started.
- The automated review of the PR's first commit (`dfefc59`) reported two
  defects, both confirmed by reading the code. A reading that stopped at the
  file or time limit was still marked complete, so names found by an earlier
  refresh were removed. And a relation a person had linked by hand was taken
  over when the report's files also queried it, then removed with the query.
  Fixed: the runner marks such a reading `partial`, which adds and removes
  nothing; a row that is not the reader's own is never rewritten. S-04a and
  S-04b cover them and pass in the second pytest run.
- The first version of the name reader took `import` for a relation in
  `JOIN`-then-newline-`import` text and missed a name directly followed by a
  closing quote. Both were found by S-10 while it was being written, fixed,
  and S-10 passes.
- Reading is static. A relation whose name is built at run time is found only
  if the script prints a `METRONOME_SOURCE` line for it; `docs/html_reports.md`
  and `/llms.txt` say how. A name in a file that is never queried can be
  listed if PostgreSQL has a relation of that name; the note shows the file
  and line so a person can tell.
- An unqualified name is resolved as the read-only account's search path
  resolves it, which is how the script's own query resolves it when the script
  uses the same account.
- The catalog reader was exercised with a fake connection only. The two
  queries were not run against a PostgreSQL server here.
- An existing HTML report shows its sources after its next refresh on a worker
  that has this version of the runner.

## Merge evidence

Pending: final-head CI. The PR's testing section records the `Merge ready` run
URL and the tested head SHA before the merge.
