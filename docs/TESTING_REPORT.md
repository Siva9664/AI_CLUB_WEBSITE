# PostgreSQL source release — testing report

> **Historical snapshot (2026-11-29).** Current checkout review is in [FINAL_COMPREHENSIVE_AUDIT_REPORT.md](FINAL_COMPREHENSIVE_AUDIT_REPORT.md) and [COMPLETE_FUNCTIONAL_TEST_REPORT.md](COMPLETE_FUNCTIONAL_TEST_REPORT.md). Historical test/deployment claims below are not current release acceptance.


## Verified scope

This source-only release retains the pre-MongoDB PostgreSQL website, updated assessment and student pages, public Login navigation, analytics, notifications, news and community. All fresh database tests used synthetic records in disposable environments. No production database was contacted or migrated.

| Verification | Result | Evidence |
| --- | --- | --- |
| Production frontend build | PASS | Vite exit 0; large-chunk warning remains |
| Lint | PASS | Exit 0; 62 warnings, zero errors |
| Fresh native PostgreSQL 16.16 selected regression | PASS | 11/11, exit 0 |
| PostgreSQL migrations | PASS | Nine migrations applied; second run applied zero |
| Analytics and reports | PASS | Selected native API test |
| Authentication, CSRF, roles and revocation | PASS | Selected native tests |
| MCQ assessment, Excel preview, immutable snapshots, attempts and hidden results | PASS | Selected native API test |
| Student CSV/XLSX import, atomic validation and first-login change | PASS | Selected native API test with generated fixture credentials |
| Public navigation and migration-readiness tests | PASS | Embedded isolated runner, 5/5, exit 0 |
| Prior administrator/student browser and restart qualification | PASS (prior isolated candidate) | Actual native PostgreSQL browser login, forced password change, role dashboards, logout, session expiry and application restart |
| Complete browser and assessment acceptance | NOT VERIFIED | All six question types, recovery, deadline enforcement, evaluation, result publication and all UI buttons require complete independent qualification |
| Live PostgreSQL and college infrastructure | NOT VERIFIED | Existing deployment environment not qualified |
| Production deployment / real examination | NO-GO | Full security, performance, recovery and college IT approval remain outstanding |

The fresh native suite completed and stopped its disposable PostgreSQL server. The embedded runner is PostgreSQL-compatible, not a substitute for native PostgreSQL or a load test. Native harness, local backups, raw test evidence and deployment-specific QA scripts are intentionally retained privately outside the public source release. The later standalone bootstrap CLI was not included because its new runtime test was not completed; the tested startup seed remains the administrator initialization method.

## Publication review

This is a single source snapshot relative to the existing remote main, preserving its Git history. Experimental MongoDB code, unpublished intermediate local commits, local configuration and database files are excluded. Newly introduced credential-pattern matches were removed or replaced with runtime-generated fixture data. Existing historical repository content is not rewritten; the heuristic review is not comprehensive secret clearance.

Vercel main auto-deployment is disabled in repository configuration. The live API and production database are unverified; do not manually deploy this revision. The current name-derived temporary-password behavior in bulk student import is only appropriate for synthetic demonstrations and must be replaced with unique secure credentials before real student use.
