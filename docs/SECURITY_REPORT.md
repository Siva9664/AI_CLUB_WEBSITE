# Security Review

> **Historical snapshot (2026-11-29).** Current checkout review is in [FINAL_COMPREHENSIVE_AUDIT_REPORT.md](reports/FINAL_COMPREHENSIVE_AUDIT_REPORT.md) and [COMPLETE_FUNCTIONAL_TEST_REPORT.md](reports/COMPLETE_FUNCTIONAL_TEST_REPORT.md). Historical test/deployment claims below are not current release acceptance.

> **FastAPI candidate addendum (2026-12-04):** Account operations now enforce active-admin access, student-management permission boundaries, admin-only privilege changes, session revocation, no-store one-time reset responses, and a transaction-serialized final-super-admin guard in code. The code has only passed Python syntax compilation; authorization/database behavior, concurrency, CSRF/CORS through HTTP, secret scanning, and penetration testing are NOT TESTED. Do not route production traffic to this candidate.


**Date:** 2026-11-29  
**Environment:** Isolated local demo and disposable test databases; no production secrets or database were used.

## Controls observed

- Passwords use Node's `scrypt`; session tokens are random and only their SHA-256 hashes are stored.
- Session cookies are `HttpOnly`, `SameSite=Strict`, and marked `Secure` in production; password changes revoke sessions.
- CSRF validation uses a cookie/header token pair and mutating-origin checks.
- Authentication has a dedicated rate limit; the API also has a global rate limit.
- Express uses Helmet, parameterized database queries, role/capability checks, request validation, bounded upload handling, and image decoding/metadata stripping for community media.
- Production login rejects demo identities.
- The browser QA uses local demo credentials stored in an ignored file with restrictive permissions; secret values were not included in QA output or reports.

## Findings and actions

| Severity | Finding | Action / requirement |
| --- | --- | --- |
| High | A legacy acceptance script contained fixed test credentials, selected a shared PostgreSQL fallback, and logged the database URL. | **Fixed:** script retired and made fail closed. The replacement QA runner uses the isolated portable demo. |
| Medium | Helmet Content Security Policy is disabled (`contentSecurityPolicy: false`). | Define and validate a CSP against real production pages/assets before enabling it. |
| Medium | `trust proxy` is set to one hop. | Ensure the production host has exactly the expected trusted proxy chain; otherwise adjust before exposing the app. |
| Medium | Production cookie/HTTPS behavior depends on `NODE_ENV` and correct proxy/TLS configuration. | Verify with the actual production ingress and secure origin before launch. |

## Limits

This was a source review and local functional/security smoke check, not a penetration test. No production hosting, TLS termination, secrets management, S3 credentials, backup target, or live database was available. Production authorization, cookie behavior, CSP, proxy trust, backup restore, and storage permissions still require deployment-environment verification.
