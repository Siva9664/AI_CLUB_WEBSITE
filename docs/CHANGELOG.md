# Changelog

## 2026-12-04 — administrator portal integration work (unreleased)

- Added grouped admin routes/pages for gallery/catalog records, operations/settings/files/audit/health, and administrator accounts/permission presets.
- Added public events/achievements/guests/contact routes and a student news feed; added linked-student achievement API with private image authorization.
- Removed confirmed static demo datasets and placeholder editorial photographs/fallbacks.
- Added PostgreSQL migrations 013 and 014 for login audit metadata and operation status.
- Added dry-run-first targeted mock CMS cleanup script and systemd daily news timer/service configuration.
- Updated React Router to 7.18.7 and split page routes with lazy loading. The historical 83/83 suite result predates current source changes; latest `npm test` was blocked before execution by sandbox `listen EPERM`. Lint passes with zero warnings; the build passes with all JavaScript chunks below 300 kB. Full portal release gate remains blocked by missing modules, unverified FastAPI account/API behavior, browser/native PostgreSQL verification and production acceptance.
