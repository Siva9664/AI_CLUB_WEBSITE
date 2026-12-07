# SIET AI Club — website and assessment platform

Official website, student portal, administrator portal and assessment platform of the
**SIET AI Club**, Sri Shakthi Institute of Engineering and Technology, Coimbatore, Tamil Nadu, India.

```
Browser ──► Nginx (HTTPS, static React build, rate limits)
              └─► FastAPI (uvicorn, /api/v1)  ──► native PostgreSQL
                                              └─► local disk storage (private media)
Scheduler worker (python -m app.workers.run): email queue, news at 06:00 IST, cleanup
```

| Path | Contents |
|---|---|
| `frontend/` | React + Vite + Tailwind; public site, student portal, admin portal |
| `backend/` | FastAPI, Pydantic, SQLAlchemy (psycopg), Alembic, managed with `uv` |
| `backend/alembic/legacy_sql/` | the 20 historical SQL migrations, applied and checksummed by Alembic `0001` |
| `server/data/` | git-ignored local development data (uploads, backups); the Express API that used to live in `server/` has been retired |
| `scripts/` | the management scripts (setup, start, stop, restart, status, logs, test, build, health, deploy, backup, restore, rollback, clean) — see [docs/SCRIPTS.md](docs/SCRIPTS.md); Windows equivalents in `scripts/windows/` ([docs/WINDOWS_DEPLOYMENT.md](docs/WINDOWS_DEPLOYMENT.md)) |
| `deploy/` | systemd units and Nginx configuration for Ubuntu 24.04 |
| `frontend/vercel.json`, `backend/pyproject.toml` (`[tool.vercel]`) | Vercel configuration when frontend and backend are hosted as separate projects ([docs/deployment/VERCEL.md](docs/deployment/VERCEL.md)) |
| `docs/` | guides and references ([docs/README.md](docs/README.md)); `docs/deployment/` hosting guides; `docs/evidence/` screenshots behind the root reports |
| `tests/load/` | the 500-student load test harness |
| `.github/workflows/ci.yml` | CI: frontend, backend (including the API parity gate) and shell-script jobs. It never deploys. |

## Requirements

- Node.js ≥ 22.12 (CI uses 24) and npm, to build the frontend
- Python 3.12 and [uv](https://docs.astral.sh/uv/)
- PostgreSQL 16+ (native; client tools `psql`, `pg_dump`, `pg_restore`, `initdb`, `pg_ctl`)

## Development quick start

```bash
cp .env.example .env.development       # then set DATABASE_URL and SESSION_SECRET (≥ 32 chars)
scripts/setup.sh                       # npm ci (frontend), uv sync --locked, isolated test PostgreSQL on :5434
scripts/setup.sh --migrate             # optional: verified backup, then alembic upgrade head
scripts/start.sh                       # API :8000, scheduler worker, Vite :5174
scripts/status.sh                      # process state and health
scripts/stop.sh
```

Open http://127.0.0.1:5174. API documentation (non-production only): http://127.0.0.1:8000/api/v1/docs.

A new database has no accounts. Create the first super administrator once (the password is prompted for and
never printed or stored in plain text):

```bash
uv --directory backend run python -m app.cli create-super-admin --member-id ADMIN-01 --email you@example.org --name "Your Name"
```

There is no public registration. Administrators create student accounts individually or by CSV/Excel
import; every new account must change its temporary password at first sign-in.

## Tests

```bash
scripts/test.sh            # lint, unit and integration tests, production build, audits
scripts/test.sh --quick    # without build and audits
scripts/test.sh --all      # also slow tests (real 60-second code rotation) and browser e2e
```

Backend tests run against a separate native PostgreSQL cluster (`scripts/test-db.sh`, port 5434, restricted
role without superuser rights); every pytest run creates and drops its own database. The test harness refuses
to run against the application database.

## Configuration

All settings are environment variables; see [.env.example](.env.example). Development reads
`.env.development`; production reads `/etc/ai-club/production.env` (created by `scripts/setup.sh --prod`).
Secrets (database password, session secret, SMTP and chatbot API keys) live only in those files and are never
committed. Email delivery stays disabled until SMTP is configured; in development messages are written to
`.local-runtime/mailbox/`. The chatbot answers from the FAQ until an AI provider key is configured.

## Deployment

Production deployment is manual and explicit — see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) (Ubuntu, the
complete option) or [docs/deployment/VERCEL.md](docs/deployment/VERCEL.md) (frontend and backend as separate
Vercel projects with a hosted PostgreSQL; uploads, scheduled jobs and the backups page need extra services
there). The backend uses `ONLINE_DATABASE_URL` (a hosted PostgreSQL) when it is set, and `DATABASE_URL`
otherwise.
Pushing to `main` runs CI only; no hosting provider deploys automatically.

## Status

The verified state of the platform, with evidence and the open items before production, is in
[ACCEPTANCE_REPORT.md](ACCEPTANCE_REPORT.md). Release notes: [docs/CHANGELOG.md](docs/CHANGELOG.md).
