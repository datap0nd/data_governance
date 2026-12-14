# 2026-12-14: Pipelines shows what each HTML report reads, down to the Flows: test plan

- Change/PR: link in the PR's testing section. On **Pipelines**, an HTML
  report showed only *Repository → Flow → HTML report → Published site* and the
  note "Metronome does not read the sources this report's script extracts
  from". The owner asked for the full lineage: every source of each HTML
  report, down to the Flows. After this change the page shows the relations a
  report reads, the views and tables those depend on, and the Flows that load
  them, in the same columns Power BI reports use.
- Code baseline: `main` at `0adcba6`
- Related report: [test-report.md](test-report.md)
- Intended environments: Linux, Python 3.13 checkout-owned `.venv`, Node 22,
  Git 2.43, Chromium; synthetic fixtures only. Repositories are local Git
  repositories created by the tests. The PostgreSQL catalog is a fake object
  in the tests; no PostgreSQL server, no GitHub server, no Windows worker and
  no production Flow is used.

## How it works, for the tester

1. After each pull, and before the report's script starts, the runner reads the
   repository's text files and prints the relation names it finds as
   `METRONOME_SOURCE` lines on the run's console. A script may print the same
   line for a relation it queries with SQL built at run time.
2. The server reads those lines as untrusted input, keeps at most 400 names per
   report, and treats each as a candidate only.
3. A candidate becomes a source of the report only when it matches a relation
   Metronome already knows exactly, or when PostgreSQL's catalog, read with the
   read-only account, confirms it. The rest are listed as not confirmed.
4. A report scheduled *after a view refreshes* has that view as a source from
   the moment the schedule is saved.
5. Confirmed relations are stored as the report's tables, so the existing
   dependency scan and the existing Flow matching apply to them unchanged.

## Test cases

| ID | Prerequisites and exact actions | Expected result | Evidence |
| --- | --- | --- | --- |
| S-01 | Parse relation names: plain, schema-qualified, three-part, quoted, mixed case, too many parts, empty parts, unsafe characters | One to three parts; unquoted names fold to lower case, quoted names keep their spelling; anything else is refused | `test_a_name_is_one_to_three_plain_parts` (parametrized) |
| S-02 | Feed console lines: a good line, one for another report, malformed JSON, unknown fields, a name over the limit, more than 400 names | Only the used fields are read; lines for another report are ignored; malformed lines and names over the limit are counted, never stored | `test_only_the_used_fields_of_a_line_are_read` |
| S-03 | A report whose run prints three names: a materialized view with two upstream tables one of which a Flow loads, a table, and a name that does not exist; finish the run with a catalog that confirms the first two | The report gains the two relations as tables linked to sources; the lineage response holds the view, its upstream tables and the loading Flow; the third name is listed as not found; evidence names the file and line | `test_a_refresh_links_the_report_down_to_the_flows` |
| S-04 | Run the same report again with one name gone and one new; then a failed run that printed only part of the list; then a run that printed nothing | A complete reading replaces the earlier one; a failed, incomplete reading adds but removes nothing; a run that reports nothing changes nothing; rows a person added by hand stay | `test_a_later_refresh_replaces_what_an_earlier_one_found` |
| S-04a | A complete reading, then one that stopped at a limit before reaching one of the queries | The second adds its names and removes none; the page data says the reading is incomplete and names its commit | `test_a_reading_that_stopped_early_removes_nothing` |
| S-04b | A relation a person linked to the report by hand, which the report's files also query; then a refresh without that query | The row stays the person's, before and after | `test_a_link_made_by_hand_stays_when_the_report_also_reads_it` |
| S-05 | Post the last console lines after the run's result | They are recorded | `test_lines_that_arrive_after_the_result_still_count` |
| S-06 | Finish a run while the catalog cannot be read, after an earlier run was confirmed | Earlier links stay; new names are "unverified", not removed and not linked | `test_an_unreadable_catalog_keeps_what_was_confirmed` |
| S-07 | A name that exists in another database under one known relation; the same name known in two other databases | Linked in the first case; "ambiguous" and not linked in the second | `test_names_in_another_database_link_only_when_one_relation_has_them` |
| S-08 | Save an *after a view refreshes* schedule on a report that never ran; change it to a daily time | The view is a source at once, marked as coming from the schedule; it goes when the schedule no longer names it | `test_the_view_a_report_waits_for_is_a_source_before_any_refresh` |
| S-09 | Run the Power BI identity repair and the pipeline-insights candidate builder with an HTML report present | Both leave the HTML report's rows alone | `test_scanners_treat_an_html_report_as_already_identified` |
| S-10 | Runner: read names from Python, SQL, JSON and JavaScript text, including `FROM`/`JOIN`, quoted identifiers, function calls, CTE names, `from x import y`, file names and prose | Relations are read as PostgreSQL would read them; calls, imports, file names and common words are not names | `test_relation_names_are_read_as_postgresql_reads_them` |
| S-11 | Runner: a real pull of a local repository whose files query four relations | The console holds `METRONOME_SOURCE` lines with file and line, then the complete marker with the commit, before the script's own output; exit code and push unchanged | `test_the_pull_reports_what_the_repository_reads` |
| S-12 | Runner: a file over the size limit, more files than the limit, a clock past the time limit, an unreadable file, a reader that raises | Reading stops at each limit, says so, marks the reading `partial` when files were left unread, and never stops or fails the refresh | `test_reading_is_bounded_and_never_stops_a_refresh` |
| S-13 | Existing HTML report, live console, lineage depth, PostgreSQL identity, scan lifecycle and token-guide behaviour | Unchanged | The other files in the verifier command below |
| S-14 | Page contract in Node: the note for each state (never refreshed, waiting for a view, all confirmed, some not confirmed, list cut at 400); the chain; the report card; the columns; the evidence text; the renderer uses them | As asserted | `node tests/test_lineage_html_report.mjs` |
| S-15 | Browser walk of **Pipelines** with four fictional HTML reports (steps under Usability evidence) | As described there | Console output of the walk; screenshots outside the repository |

## Automated checks

```bash
python tools/check.py verify \
  --test tests/test_html_report_sources.py --test tests/test_html_report_runner.py \
  --test tests/test_html_reports.py --test tests/test_lineage_depth.py \
  --test tests/test_pg_identity_hardening.py --test tests/test_report_source_identity_repair.py \
  --test tests/test_pipeline_insights.py --test tests/test_flow_live_output.py \
  --test tests/test_flow_diagnostics.py --test tests/test_modular_scanner.py \
  --test tests/test_scan_lifecycle.py --test tests/test_user_github_tokens.py \
  --test tests/test_audit_scanner.py --test tests/test_scanner_observability.py \
  --syntax app/html_report_sources.py --syntax app/html_report_runner.py \
  --syntax app/html_reports.py --syntax app/routers/flows.py \
  --syntax app/routers/lineage.py --syntax app/routers/scanner.py \
  --syntax app/scanner/pg_deps.py --syntax app/scanner/runner.py \
  --syntax app/scanner/report_source_identities.py --syntax app/scanner/pipeline_insights.py \
  --syntax app/database.py --syntax app/github_tokens.py \
  --syntax app/static/app.js --syntax tests/test_lineage_html_report.mjs
for f in tests/*.mjs; do node "$f"; done
```

Final-head CI is the full regression.

## Usability evidence

The page and its controls are the ones Power BI reports already use; an HTML
report now fills the same columns instead of showing an empty state. No screen,
step or decision is added, so this is not a materially changed journey. The
walk covers each state a person can meet: a refreshed report with everything
confirmed; a report that only waits for a view and never ran; a report with a
name PostgreSQL does not have; a report that never ran. It also covers the
existing controls on the new content: tracing a source, the edge explanation,
hiding a column, **Recheck lineage**, and the two refresh buttons that stay
unavailable for an HTML report.

## Acceptance and cleanup

Accepted when every case passes and final-head CI is green. After updating the
running app: an *after a view refreshes* report shows its view at once; every
other HTML report shows its sources after its next refresh, because the reading
happens on the worker during the pull. **Recheck lineage** asks PostgreSQL
again for names not yet confirmed. Rollback: revert the commit. The new table
`html_report_references` and the column `reports.html_sources_json` are inert
without the code; the report tables the change wrote carry a source expression
that starts with `HTML report:` and can be left in place.
