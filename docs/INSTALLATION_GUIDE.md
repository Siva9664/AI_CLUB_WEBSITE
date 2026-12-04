# Local installation (PostgreSQL)

Requirements: Node.js compatible with package.json (22.12+ recommended), npm, Git and an approved PostgreSQL 16 instance. Git LFS may be needed for original video assets. Use synthetic records for demonstrations.

1. Enter the release worktree. In a fresh independent checkout, run npm ci. On the prepared Windows worktree, dependencies are already available through a local junction; do not run npm ci over that junction.
2. Copy .env.example to .env.development. Edit it locally; never share it. Configure DATABASE_URL, the administrator ID, separate email and temporary password using ADMIN_LOGIN_SETUP.md. The example has no usable credentials.
3. Create an authorized empty PostgreSQL database using POSTGRESQL_SETUP.md.
4. Run npm run db:pg:migrate; the schema must be complete before startup.
5. Run npm run dev. Open http://127.0.0.1:5174/. The Vite frontend proxies to Express on port 3002. AI_CLUB_DEMO_MODE=1 binds the API to loopback for local use.
6. Sign in and complete the forced password change. Remove the temporary password from the local environment afterwards, retaining the configured identity.

Stop the local servers with Ctrl+C. Production settings are separate; do not use local demo credentials or demo mode in production.

Tests: npm run build; npm run lint; npm test. The embedded compatibility suite is distinct from native PostgreSQL tests. Native test harness and raw evidence are retained privately on the prepared development computer, not part of the public repository. See TESTING_REPORT.md. Do not execute live QA or legacy import/restore scripts against an existing database.
