# 2026-12-10: View refresh check accepts the MAINTAIN privilege: test plan

- Change/PR: link in the PR's testing section. `inspect_views()` in
  `app/flow_view_refresh.py` reads the server version and, on PostgreSQL 17 or
  later, also asks `has_table_privilege(c.oid, 'MAINTAIN')`. A view passes when
  the SQL account is a member of the owner role or holds MAINTAIN.
- Code baseline: `main` at `0962b9e`
- Related report: [test-report.md](test-report.md)
- Intended environments: Linux container with the checkout-owned `.venv`;
  disposable local PostgreSQL 16 and 18 clusters; the pull-request PostgreSQL
  14 and 18 jobs.

## The defect

Flow 53 (MTracker Country Direct) downloaded and transformed its workbook, then
stopped with `Materialized view check failed before SQL insertion: The SQL
account cannot refresh ...; it is owned by ...`. The Flow's SQL account holds
MAINTAIN on the three configured views and can refresh them by hand, but does
not belong to the roles that own them.

The check before SQL insertion only asked
`pg_has_role(current_user, c.relowner, 'MEMBER')`. PostgreSQL 17 added the
MAINTAIN privilege, which also allows `REFRESH MATERIALIZED VIEW`, so the check
refused a refresh the server would have run. The full-pipeline preflight in
`app/routers/pipelines.py` already asked about MAINTAIN; the Flow check now
does the same.

## Test cases

| ID | Prerequisites and exact actions | Expected result | Evidence |
| --- | --- | --- | --- |
| M-01 | Synthetic engine reporting version 17; views owned by another role; MAINTAIN on one materialized view and one ordinary view, none on a second materialized view | The granted materialized view can refresh and passes `verify_views`. The other is refused and the message names the owner and the missing MAINTAIN privilege. MAINTAIN does not turn an ordinary view into a refreshable one. No REFRESH is sent | `tests/test_view_refresh.py::test_maintain_privilege_without_owner_membership_allows_the_refresh` |
| M-02 | Synthetic engine reporting version 14 and 16, which raises on any statement that names MAINTAIN | No statement names MAINTAIN. Owner membership decides, and the refusal keeps its earlier wording | `tests/test_view_refresh.py::test_servers_before_postgresql_17_are_never_asked_about_maintain` |
| M-03 | Real PostgreSQL. A login role that inherits one owner role. Three materialized views: one owned by that role, two owned by an unrelated role, with MAINTAIN granted on one of those where the server supports it | `can_refresh` is true for the owned view, true for the granted view on 17 or later and false before, false for the third. Every view the check allows is then really refreshed by that login, and every view it refuses really fails to refresh | `tests/test_sql_ownership_postgres.py::test_view_refresh_preflight_agrees_with_what_postgresql_allows` |
| R-01 | The existing view refresh suites | Pass | `tests/test_view_refresh.py`, `tests/test_flow_sql_view_refresh.py` |
| R-02 | The existing SQL ownership suite on real PostgreSQL | Pass | `tests/test_sql_ownership_postgres.py` |
| L-01 | Live, on the work PC after the update: run Flow 53 | The check passes, `bi_staging.asap_mtracker_country` matches the transformed file, and the three configured views refresh | Run history of Flow 53 |

M-01, M-02 and the two existing suites use synthetic engines. M-03 and R-02
use a real, disposable PostgreSQL server.

## Automated checks

```bash
python tools/check.py verify --test tests/test_view_refresh.py --test tests/test_flow_sql_view_refresh.py --syntax app/flow_view_refresh.py
METRONOME_TEST_POSTGRES_DSN=postgresql+psycopg2://postgres@127.0.0.1:<port>/metronome_test_ownership python tools/check.py verify --test tests/test_sql_ownership_postgres.py
```

The second command runs once per local PostgreSQL version. Final-head CI is the
full regression and runs the PostgreSQL suite on versions 14 and 18.

## Acceptance and cleanup

Accepted when M-01 to M-03, R-01 and R-02 pass on the final head and
`Merge ready` is green. L-01 is the owner's confirmation on the live database.
The local clusters live under `/tmp` and are discarded with the container.
Rollback: revert the PR; a Flow whose account has MAINTAIN without owner
membership is then refused again before SQL insertion.
