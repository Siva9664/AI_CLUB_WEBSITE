# AI Club website

React/Vite frontend, Express API and PostgreSQL database for Sri Shakthi AI Club. Express remains the active API. An uncut FastAPI/SQLAlchemy/Alembic/uv candidate now exists under `backend/`, with health, authentication, selected public reads and administrator/student account operations. It has not been installed or tested against PostgreSQL and does not provide full API or administrator-portal parity. Do not treat this checkout as production-ready; see the audit reports below.

## Requirements

- Node.js 24 (declared in `package.json`; this checkout was locally exercised on Node 20.20.2 only).
- PostgreSQL 16 or a compatible native PostgreSQL installation.
- Linux/macOS/Windows shell with npm.

## Local development

1. Copy `.env.example` to `.env.development` and set a dedicated local `DATABASE_URL`, `SESSION_SECRET`, and one-time bootstrap administrator credentials. Never commit the resulting environment file.
2. Create a new local PostgreSQL database for development. Do not use production/student data.
3. Install dependencies with `npm ci`, then apply SQL migrations with `npm run db:pg:migrate`.
4. Start frontend and API with `npm run dev`; Vite uses port 5174 and the API uses port 3002 by default.

The full test script provisions a disposable in-memory PGlite-compatible database and local HTTP servers: `npm test`. It does not test a production database. Other useful checks are `npm run lint` and `npm run build`.

## Operational files

The existing Express deployment, Nginx, local storage, and backup scripts live under `deploy/`. The daily 05:00 Asia/Kolkata news timer is configured in `deploy/systemd/ai-club-news-collect.{service,timer}` but is **not installed or enabled**. Read [NEWS_SCHEDULER_DEPLOYMENT.md](NEWS_SCHEDULER_DEPLOYMENT.md) before any approved candidate-host setup.

## Current audit documents

- [Administrator module inventory](ADMIN_MODULE_INVENTORY.md)
- [Administrator implementation report](ADMIN_DASHBOARD_IMPLEMENTATION_REPORT.md)
- [Functional test report](COMPLETE_FUNCTIONAL_TEST_REPORT.md)
- [Security audit](SECURITY_AUDIT_REPORT.md)
- [Final current checkout report](FINAL_COMPREHENSIVE_AUDIT_REPORT.md)

Current checks: the latest `npm test` attempt was blocked before execution because the sandbox denied binding `127.0.0.1`; the historical 83-test pass is not current acceptance evidence. `npm run lint` passes with zero warnings. Route-level splitting reduces the app entry chunk to 29.09 kB; all JavaScript chunks are below 300 kB. `npm audit --audit-level=low` reported zero vulnerabilities. Native PostgreSQL, Node 24, browser cross-engine acceptance, FastAPI parity, staging, and production are not verified. No push or deployment was performed.
