# Administrator dashboard implementation report

> **Historical report.** Times and results below describe the checkout at the time of writing. News collection now runs daily at **06:00 IST** in the FastAPI worker; see [NEWS_SCHEDULER_DEPLOYMENT.md](../NEWS_SCHEDULER_DEPLOYMENT.md) and the current [acceptance report](../../ACCEPTANCE_REPORT.md).

Date: 2026-12-04. Current source: branch `audit/production-readiness-2026-12-02`, base SHA `080afa1e6193238eff653b557e7c3d0a68d26383`.

> **Current checkout addendum (2026-12-04):** A separate FastAPI candidate now exists under `backend/` for health, authentication, selected public reads, and admin/student account operations. Express remains active; the candidate is not installed, cut over, or verified against PostgreSQL. The 83-test result below is historical: the latest `npm test` attempt stopped before execution with sandbox `listen EPERM`. Current lint passes with zero warnings. Route splitting reduces the app entry chunk to 29.09 kB; all JavaScript chunks are below 300 kB. See [MASTER_PROGRESS.md](MASTER_PROGRESS.md).

## Implemented in this checkout

- Grouped, permission-filtered administrator navigation and protected routes for content, events, news, gallery/categories, achievements, guests, projects, announcements, settings, activity, files, accounts, roles/presets, and health.
- New PostgreSQL-backed administration pages reuse existing Express endpoints for gallery/achievements/guests, files/settings/audit, and administrator accounts.
- Public Home/About/Gallery/News content now avoids the confirmed static demo collections and photo fallbacks. Removed the ten confirmed editorial placeholder photos and their data collections; CSS backgrounds use gradients.
- Added public events/achievement/guest/contact pages and a student news page backed by the same public news API.
- Added a student achievements API that returns public published records and published records linked to that student. Private linked images use an ownership-checked, no-store endpoint; certificates and student identifiers are not returned by the student feed.
- Added login audit timestamps/status migration support, an exact-match dry-run-first mock CMS cleanup script, and a 05:00 Asia/Kolkata systemd collection service/timer configuration.
- Updated React Router to 7.18.7 after `npm audit fix` reported zero vulnerabilities.

## Current limits

The administrator views are not all feature-complete. Gallery albums remain simple categories; CMS is generic rather than a structured/revisioned visual editor; projects/events/announcements lack their requested domain schemas; the role page displays presets instead of persistent roles; email/SMTP and admin backup modules are absent. See [ADMIN_MODULE_INVENTORY.md](/home/techpark-9/AI_CLUB_WEBSITE/ADMIN_MODULE_INVENTORY.md).

Express remains the active application. The FastAPI candidate does not provide full parity. The local runtime is Node 20.20.2, not the requested Node 24. No native production PostgreSQL, browser matrix, server installation, GitHub push, or deployment was performed.

## Historical checks

`npm test`: 83 passed, 0 failed, on an isolated disposable PGlite-compatible database. `npm run build`: passed; Vite reports the main JavaScript chunk exceeds 300 kB. `npm run lint`: exit 0 with warnings; six point to the newly added data-loading effects and the rest are existing warnings. `systemd-analyze calendar` accepts 05:00 Asia/Kolkata and the new unit files pass `systemd-analyze verify`. `git diff --check`: passed. `npm audit fix`: zero vulnerabilities; a later audit request failed because registry DNS was unavailable.

No production database cleanup was run. No commit, push, migration against a persistent database, systemd install, service activation, or deployment was performed. The release gate remains **BLOCKED**.
