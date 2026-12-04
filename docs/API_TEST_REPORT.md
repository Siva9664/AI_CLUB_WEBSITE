# API Test Report

> **Historical snapshot (2026-11-29).** Current checkout review is in [FINAL_COMPREHENSIVE_AUDIT_REPORT.md](FINAL_COMPREHENSIVE_AUDIT_REPORT.md) and [COMPLETE_FUNCTIONAL_TEST_REPORT.md](COMPLETE_FUNCTIONAL_TEST_REPORT.md). Historical test/deployment claims below are not current release acceptance.

> **Current candidate addendum (2026-12-04):** A separate FastAPI candidate and endpoint inventory are documented in [FASTAPI_IMPLEMENTATION_REPORT.md](FASTAPI_IMPLEMENTATION_REPORT.md) and [API_MIGRATION_MATRIX.md](API_MIGRATION_MATRIX.md). One synthetic Node/Python scrypt compatibility test passed. `npm test` could not start because this sandbox denied binding `127.0.0.1` (`listen EPERM`). No FastAPI HTTP or native PostgreSQL integration tests ran: dependencies are not installed, DNS resolution fails, and the PostgreSQL 16 cluster is stopped. No release acceptance is claimed.


**Date:** 2026-11-29
**Target:** Isolated portable local API and disposable PostgreSQL-compatible test database.

## Verified behavior

- `GET /api/health` returned HTTP 200.
- Guest access to a protected admin API was rejected.
- Authentication and CSRF behavior, role boundaries, session revocation, and production rejection of demo identities are covered by the maintained suite (**82 passed, 0 failed**).
- Browser smoke exercised admin and student login, admin student CRUD against temporary demo records, student profile/directory/community access, and assessment attempt flows.
- The maintained suite includes coverage for assessment creation/review/attempts, analytics, community posts/comments/votes/moderation, private image handling, rate limiting, and PostgreSQL migration/restore behavior using disposable databases.

## Not verified against production

The complete endpoint set was not exhaustively exercised against a production database or deployed host. Production TLS, proxy headers, external storage, email delivery, live backup/restore, and production migration execution remain release checks. Detailed automated/browser evidence is in [browser-results.json](docs/qa-evidence/browser-results.json) and [command results](docs/qa-evidence/command-results.md).
