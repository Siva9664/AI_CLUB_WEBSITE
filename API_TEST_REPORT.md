# API Test Report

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
