# Regression test report

`npm test` passed all 83 test cases on 2026-12-04 using the repository's isolated test runner and an ephemeral PGlite-compatible database. The configured/production database was not accessed. Tests exercise existing authentication, account/profile/media boundaries, news, notifications, community, assessment workflows, PostgreSQL migrations, backup helpers and other current modules.

Tests were updated for the two added PostgreSQL migrations, maintenance-mode public shell behavior, the grouped student navigation, the new student news route, and the private-linked achievement test. The achievement integration scenario confirms anonymous/admin denial, linked-student access, no public leakage and private image ownership delivery.

**Acceptance gap:** automated regression success is not the requested browser matrix or native PostgreSQL/staging acceptance. The exact 50 Easy / 40 Medium / 30 Hard question-bank workflow, all module CRUD browser workflows, multi-viewport/device tests and production restoration are NOT TESTED.
