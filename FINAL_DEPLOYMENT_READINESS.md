# Final Deployment Readiness

**Assessment date:** 2026-11-29  
**Decision:** **Not ready for production deployment.** Local demo and build are verified; production prerequisites are not.

## Verified

- Portable demo starts without using `DATABASE_URL` or `TEST_DATABASE_URL` and stores its database under ignored `server/data/portable-demo-postgres`.
- Frontend build succeeds and Railway config points to `npm start` with `/api/health` as its health check.
- Maintained automated and browser QA results are recorded in [command results](docs/qa-evidence/command-results.md).
- Legacy acceptance runner with hard-coded credentials/shared-database fallback has been retired.

## Required before deployment

1. Supply and validate production secrets and database connection settings in the hosting secret store; do not copy local demo credentials.
2. Confirm PostgreSQL availability, TLS, connection pool limits, migration plan, and rollback/restore procedure. Perform a restore rehearsal against a non-production target.
3. Configure the public origin, HTTPS termination, and trusted proxy count to match the actual hosting topology; verify secure cookies and CSRF behavior through that ingress.
4. Configure the production media/object-storage backend and validate upload access and lifecycle permissions.
5. Choose and test a Content Security Policy; CSP is currently disabled in Helmet.
6. Exercise the real hosted health check and smoke-test admin/student paths after deployment to a staging environment.
7. Consider splitting the 555.76 kB minified JavaScript chunk and resolve lint warnings in a follow-up.

No production deployment was attempted. The project was run locally using the isolated portable demo at `http://127.0.0.1:5175` (API on port 3003). The app process remains in the background session for this workspace.
