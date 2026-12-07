# Deploying on Vercel (frontend and backend as separate projects)

The website can run on Vercel as two projects from this one repository, with a hosted PostgreSQL database
(Neon, Supabase, Vercel Postgres or any provider with a `postgresql://` URL). The Ubuntu installation
([DEPLOYMENT.md](../DEPLOYMENT.md)) is unchanged and remains the complete, verified option; read
[What does not work on Vercel](#what-does-not-work-on-vercel) before choosing Vercel.

```
Browser ──► frontend project (static React build, security headers)
              └─ /api/* rewritten ──► backend project (FastAPI as a Vercel Function) ──► hosted PostgreSQL
```

The browser only ever talks to the frontend address. Vercel forwards `/api/*` to the backend, so the session
cookie stays first-party and the backend's origin and CSRF checks work exactly as behind Nginx.

## 1. Database

1. Create a PostgreSQL 16 (or newer) database with your provider and copy its connection URL.
   Prefer the **direct** URL. A pooled URL (Neon `-pooler` host, Supabase port 6543) also works: the backend
   detects it and turns off prepared statements; the database time zone must then be UTC (the default on
   Neon and Supabase).
2. Apply the migrations once from your computer (and again after every release that adds one):

   ```bash
   ONLINE_DATABASE_URL='postgresql://…' uv --directory backend run alembic upgrade head
   ```

3. Create the first super administrator the same way (the password is prompted for, never stored):

   ```bash
   ONLINE_DATABASE_URL='postgresql://…' uv --directory backend run python -m app.cli create-super-admin \
       --member-id ADMIN-01 --email admin@example.org --name "Club Administrator"
   ```

A lost super administrator password is replaced the same way, from your computer:
`ONLINE_DATABASE_URL='postgresql://…' uv --directory backend run python -m app.cli reset-super-admin-password --member-id ADMIN-01`
(it prints `Database: online (…)` first; details in [DEPLOYMENT.md](../DEPLOYMENT.md#lost-super-administrator-password)).

## 2. Backend project

Create a Vercel project from this repository with **Root Directory `backend`**. Vercel installs the
dependencies from `pyproject.toml`/`uv.lock` and serves `app.main:app` (`[tool.vercel]` in
`backend/pyproject.toml`). Set these environment variables in the project settings (never in the
repository):

| Variable | Value |
|---|---|
| `APP_ENV` | `production` |
| `ONLINE_DATABASE_URL` | the database URL from step 1 (`DATABASE_URL` or `POSTGRES_URL` from a Vercel integration also work) |
| `SESSION_SECRET` | a new random value: `openssl rand -hex 32` |
| `ALLOWED_ORIGINS` | the frontend address, e.g. `https://siet-ai-club.vercel.app` (comma-separated if there is also a custom domain) |
| `PUBLIC_SITE_URL` | the frontend address |
| `STORAGE_ROOT` | `/tmp/ai-club-storage` (see the limitations below) |

Optional: SMTP and chatbot settings as in [.env.example](../../.env.example). Leave
`TRUST_EDGE_REQUEST_START` unset (false) on Vercel, and do not set `ALLOW_INSECURE_HTTP`.

On Vercel the backend detects `VERCEL=1` and keeps no connection pool between invocations (each request opens
its connection), which suits serverless hosting and the connection limits of hosted databases.

Check the deployment: `https://<backend>.vercel.app/api/v1/health/ready` answers `{"status":"ready","database":"available"}`.

## 3. Frontend project

Create a second Vercel project from the same repository with **Root Directory `frontend`**.
Before the first deployment, edit `frontend/vercel.json` and replace `YOUR-BACKEND-PROJECT.vercel.app` in the
`/api/:path*` rewrite with the backend's address, then commit. Vercel reads rewrites before building, so this
address cannot come from an environment variable; `scripts/vercel-check.mjs` stops the build while the
placeholder is still there or if the address is not HTTPS.

`frontend/vercel.json` also sends the same security headers as the Nginx configuration (CSP, frame and
content-type protection, HSTS), caches the hashed `/assets/` files for a year and serves `index.html` for the
application's routes.

## What does not work on Vercel

These follow from serverless hosting, not from the code; the Ubuntu installation does not have them. They
were not changed, because each would need new functionality (and your approval):

| Area | On Vercel |
|---|---|
| **Uploaded files** (media library, gallery, profile photos, question attachments) | Vercel Functions have no persistent disk. With `STORAGE_ROOT=/tmp/…` uploads succeed but disappear when the function instance is recycled and are not shared between instances. Persistent uploads need object storage (for example Vercel Blob), which the backend does not support yet. Request bodies are also limited to 4.5 MB. |
| **Scheduled jobs** (email queue, news collection at 06:00 IST, clean-up) | Not run: there is no worker process. Run `python -m app.workers.run` on another machine against the same database, or accept that these jobs do not run. |
| **Backups page** | Needs `pg_dump`/`pg_restore` and a persistent backup directory, which Vercel Functions do not have. Use the database provider's backups (e.g. Neon point-in-time restore) or run `scripts/backup.sh` elsewhere. |
| **Access-code timing under load** | Behind Nginx the arrival time is taken from Nginx (`TRUST_EDGE_REQUEST_START`); Vercel has no equivalent, so the 10 s grace window applies as without Nginx. |
| **Sign-in rate limits** | Limits are per client address. Behind Vercel's rewrite the backend may see Vercel's addresses rather than each student's, so many students can share one limit (the same situation as a campus network behind one public address). |
| **500 concurrent students** | Verified on the Ubuntu stack only ([PERFORMANCE_REPORT.md](../PERFORMANCE_REPORT.md)); not tested on Vercel, where cold starts and the database's connection limit apply. |

## Local check of the Vercel configuration

- Backend in the same mode (no pool, hosted URL, production checks):
  `VERCEL=1 APP_ENV=production ONLINE_DATABASE_URL=… ALLOWED_ORIGINS=https://… uv --directory backend run uvicorn app.main:app`
- Frontend guard: `node frontend/scripts/vercel-check.mjs`.

Nothing in this repository deploys to Vercel automatically; deployments happen only when you create and
connect the two projects.
