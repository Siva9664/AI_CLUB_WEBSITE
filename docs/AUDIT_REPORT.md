# AI Club Website QA Audit

> **Historical snapshot (2026-11-29).** Current checkout review is in [FINAL_COMPREHENSIVE_AUDIT_REPORT.md](FINAL_COMPREHENSIVE_AUDIT_REPORT.md) and [COMPLETE_FUNCTIONAL_TEST_REPORT.md](COMPLETE_FUNCTIONAL_TEST_REPORT.md). Historical test/deployment claims below are not current release acceptance.


**Date:** 2026-11-29  
**Scope:** Local application QA and deployment readiness review. QA used the repository's isolated PGlite demo/test databases; no configured or production database was used.

## Summary

The project starts in its portable local demo, the production frontend build succeeds, the maintained automated suite passes 82/82 under supported Node 24, and browser QA recorded 164/164 passing checks across 12 routes and six viewport sizes. The demo is not a production deployment. Production infrastructure, secrets, database, object storage, and recovery procedures were not available for verification.

## Areas reviewed

- React/Vite frontend routes for guest, admin, and student flows.
- Express API health, authentication, authorization, CSRF, community, student/member, and assessment paths.
- PostgreSQL migrations and isolated database test setup.
- Browser console/runtime errors and horizontal overflow at mobile, tablet, laptop, and desktop sizes.
- Build, lint, package engine compatibility, QA scripts, and Railway start/health configuration.

## Findings

| Priority | Finding | State |
| --- | --- | --- |
| High | The old browser acceptance runner embedded credentials, defaulted to a shared local PostgreSQL database, and printed its connection URL. | Retired and replaced with a fail-closed notice; use `npm run qa:browser`. |
| Medium | Helmet's Content Security Policy is disabled. | Open hardening item; test an appropriate CSP against the app before enabling it. |
| Medium | The application trusts one proxy hop. | Confirm this matches the production ingress topology before deployment. |
| Medium | The generated JavaScript bundle is 555.76 kB minified, over Vite's 500 kB warning threshold. | Build succeeds; consider route-level code splitting. |
| Low | Lint exits successfully but reports existing unused imports/variables and React hook/render warnings. | Open cleanup item. |
| Release gate | Production database, secrets, HTTPS, storage, backups/restores, and live-host health checks were unavailable. | Deployment readiness remains **not approved**. |

## Evidence

See [command results](docs/qa-evidence/command-results.md) and [browser results](docs/qa-evidence/browser-results.json). The generated screenshots were removed at the user's request.
