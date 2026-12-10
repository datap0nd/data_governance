# 2026-12-10: View refresh check accepts the MAINTAIN privilege: test report

- Plan: [test-plan.md](test-plan.md)
- Change/PR: link in the PR's testing section
- Evidence cutoff (UTC): 2026-12-10 09:05
- Tested code revision: the commit that adds this package, on `main` at
  `0962b9e` (tested as the working tree before commit)
- Environment: Linux 6.18 (cloud container), Python 3.13.18 checkout-owned
  `.venv`; PostgreSQL 16.15 (Ubuntu package) and PostgreSQL 18.7 (PGDG
  package), each a disposable local cluster with trust authentication
- Overall finding: the automated cases pass on PostgreSQL 16 and 18. The live
  run of Flow 53 against `meto_db` has not been done.

## Change

- `app/flow_view_refresh.py`: `inspect_views()` reads `SHOW server_version_num`
  once per database. From version 17 the permission query also selects
  `has_table_privilege(c.oid, 'MAINTAIN')`, and a materialized view can refresh
  when the account is a member of the owner role or holds MAINTAIN. Older
  servers get the earlier query unchanged. On version 17 or later the refusal
  adds that the account has no MAINTAIN privilege on the view.
- The refresh itself is unchanged: `REFRESH MATERIALIZED VIEW`, one transaction
  per view, after the SQL commit.
- `README.md` states which accounts pass the check.
- Tests: two synthetic cases in `tests/test_view_refresh.py`, one real
  PostgreSQL case in `tests/test_sql_ownership_postgres.py`. Both synthetic
  engines now answer the version query.

## Executed checks

| Check/case IDs | Command or procedure | Revision/environment | Result/counts/duration | Evidence |
| --- | --- | --- | --- | --- |
| M-01, M-02, R-01 | The plan's first `verify` command | Working tree on `0962b9e`, Linux | PASS: 59 passed, 18 s | `.test-runs/20261210T090327489Z-3445-3938d8a3/result.json` |
| M-03 (before 17), R-02 | The plan's second command | Working tree on `0962b9e`, PostgreSQL 16.15 | PASS: 14 passed, 2 s | `.test-runs/20261210T090230595Z-763-1aff60bd/result.json` |
| M-03 (MAINTAIN), R-02 | The plan's second command | Working tree on `0962b9e`, PostgreSQL 18.7 | PASS: 14 passed, 2 s | `.test-runs/20261210T090308856Z-3050-0de9fa75/result.json` |

## Unperformed or blocked in-scope checks

| IDs | Status | Reason | Next action |
| --- | --- | --- | --- |
| L-01 | NOT RUN | The container cannot reach `meto_db` or the running Metronome | The owner runs Flow 53 after the app is updated from `main` |
| Final-head CI | NOT RUN | The change is not pushed at this cutoff | Recorded in the PR's testing section before merge |

## Findings, limitations and retests

- First local run: 16 cases of
  `tests/test_flow_sql_view_refresh.py::test_actual_loader_only_refreshes_after_commit`
  failed because that suite's synthetic engine could not answer the new version
  query. The engine now answers it; the 16 cases were rerun and pass, and the
  two files then passed together (the row above).
- The PostgreSQL version of `meto_db` was not read from here. MAINTAIN exists
  only from PostgreSQL 17, so an account that holds it implies that server is
  17 or later.
- Owner membership is still tested with `MEMBER`, as before, so nothing that
  passed the check earlier is refused now.
- The pull-request PostgreSQL job is selected by a list of paths that does not
  include `app/flow_view_refresh.py`. It runs for this PR because the PR
  changes `tests/test_sql_ownership_postgres.py`.

## Merge evidence

Final-head CI is pending at this cutoff. Before the head-pinned merge, the
PR's testing section records the `Merge ready` run URL, the tested head SHA
and its result.
