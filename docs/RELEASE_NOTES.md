# Release notes — 2.0.0

Date: 2026-12-07. Version 2.0.0 is prepared (versions set, verification complete); the `v2.0.0` tag is
created only after approval. It has **not** been deployed to the production server, and production
deployment stays disabled until it is explicitly approved. It supersedes 2.0.0-rc.1, which was not tagged
or deployed. Verified status of every area, with evidence:
[../ACCEPTANCE_REPORT.md](../ACCEPTANCE_REPORT.md).

## What changed

### The legacy Express service is retired

- FastAPI (`/api/v1`) now serves the whole application. The Express server (`server/`), the FastAPI
  fallthrough proxy to it, its systemd unit (`ai-club-legacy.service`), its Windows task (`AIClub-Legacy`),
  its tests and its Node dependencies have been removed.
- Every one of the 170 Express routes is accounted for in
  [API_PARITY_MATRIX.md](API_PARITY_MATRIX.md): 141 replaced, 15 merged into other `/api/v1` endpoints and
  14 intentionally dropped, each with a reason. The parity check (`scripts/dev/parity-check.py`) runs in CI
  and fails the build if a route is unmapped or the frontend calls a retired path.
- Unknown `/api/*` paths now answer `404` with a JSON body instead of being forwarded.
- Scheduled jobs (sessions, assessment expiry, community clean-up, the 06:00 IST and 30-minute news collection) run only in
  the FastAPI worker (`ai-club-worker`).

### Automated news (2026-12-07)

- News is collected at 06:00 IST every day, and every 30 minutes for sources whose interval has elapsed. Failed
  sources are retried and then rested; their health is shown under Admin, News, Sources.
- Administrators manage categories and keywords, archive and restore articles, refresh one source, allow publisher
  images per source (only with the publisher's permission) and see each run's mode and results.
- Articles move to the public archive after 90 days and are never deleted automatically.
- The public News page adds a featured story, topics and tag filters, an archive view and an article preview that
  links to the original publisher.
- Details and test evidence: [../NEWS_ARCHITECTURE_REPORT.md](../NEWS_ARCHITECTURE_REPORT.md).

### New

- **Notifications and email page** for administrators (`/admin/notifications`): send a notification to all
  students, selected students (by department, year, batch, section or group), all staff or everyone, after
  reviewing the recipient count (optionally also by email); recall a sent notification;
  see whether email delivery is configured (and which settings are missing); view, retry or cancel queued
  emails.
- **`python -m app.cli create-super-admin`** creates the first super administrator of a new installation. It
  replaces the bootstrap accounts that Express created on startup. The password is prompted for without echo
  (or read from standard input with `--password-stdin`), checked against the password policy, and never
  printed or logged. It refuses to run when an active super administrator already exists.
- **Staging check** (`scripts/dev/staging-check.sh`): builds the release artifact and installs it in a clean
  Ubuntu 24.04 container exactly as `setup.sh` and `deploy.sh` would (systemd units, Nginx site, migrations,
  first administrator), then checks the running site through Nginx.
- **WebKit** browser tests can run in the official Playwright container (`scripts/dev/e2e.sh --docker`).

### Fixed

- **Nginx could not read the website after a deployment.** `/srv/ai-club` and `releases/` were mode `750`,
  and the unpacked release directory kept the `0700` mode of the build's temporary directory, so Nginx
  answered `403` for every page. Releases are now unpacked by root with `--no-same-owner` and mode `755`;
  `/srv/ai-club` and `releases/` are `751` (Nginx may pass through but not list); `storage/`, `backups/`
  and the log directory stay `750` and are never readable by Nginx. Found by the new staging check.

### Removed

- Node.js is no longer needed at run time (it is still needed to **build** the frontend).
- Settings no longer read: `LEGACY_API_UPSTREAM`, `PORT`, `NODE_ENV`, `PG_POOL_MAX`, `MAX_UPLOAD_BYTES`,
  `LOG_DIRECTORY`, `BOOTSTRAP_*`, `DEMO_*`, `MEDIA_FALLBACK` and `NEWS_*`.
- Old hosted-preview configuration (`vercel.json`, `render.yaml`, `.railwayignore`) and obsolete test scripts.

### Fixed after 2.0.0-rc.1

- The CI parity gate failed on a clean runner because importing the app required a configured database
  setting; the gate only reads the route table and now uses placeholders when no environment is set.
- The staging check expected an `error` field in the 404 body; FastAPI answers `{"detail": "Not Found"}`.
  The check now verifies the status, the JSON content type and a parseable body.

### Security, reliability and interface (2026-12-06 audit)

- **Sign-in on a shared network.** A single IP address (for example the college Wi-Fi) can no longer lock
  every student out. Failed passwords now cause growing delays for that account only (none for the first five,
  then 1, 2, 4 … seconds, at most 60), a correct password is never blocked because of the network, and
  administrators have an **Unlock sign-in** action on the Students and Administrator accounts pages.
- **Access codes** on a busy network only slow down a student who has failed at least three times.
- **Placeholder secrets:** production refuses to start with a placeholder `SESSION_SECRET`.
- **Busy server:** a database pool timeout answers `503 SERVER_BUSY` with `Retry-After`; the exam page,
  sign-in, start and submit retry such answers safely.
- **Migration `0012`** (add-only, safe while running): sign-in delay bookkeeping and 17 foreign-key indexes.
  Follow the safe migration order in [DEPLOYMENT.md](DEPLOYMENT.md).
- **Interface redesign:** one design system for light and dark (legacy stylesheets removed), glass panels,
  neumorphic controls, a glass 3D hero that loads only on the home page (static image with reduced motion),
  tiles and quick actions on the dashboards, a "⋯" menu for table row actions, no chat button over
  administration tables or the exam, and WCAG AA contrast in both themes.
- **Capacity on a two-CPU server:** 500 simultaneous students passed (0 errors, 0 lost answers), but sign-in
  p95 is about 40 s; use 4+ CPUs or staggered sign-in for large examinations
  ([PERFORMANCE_REPORT.md](PERFORMANCE_REPORT.md)).

### Operations, hosting and fixes (2026-12-07)

- **Blank home page in production builds** fixed (chunk order); the build now fails if a vendor chunk imports an
  application chunk. Error boundaries show a Reload message instead of a blank page; a failing 3D scene falls back
  to the static image.
- No sideways scrolling on live monitoring, review and backups with real data at 320, 768 and 1024 px.
- Browser tests run against the production build behind the real Nginx configuration (`scripts/dev/e2e.sh
  --dist`, CI job `e2e-dist`).
- `python -m app.cli reset-super-admin-password` replaces a lost super administrator password (local or online
  database); all sessions are signed out and the reset is logged.
- A hosted PostgreSQL is used when `ONLINE_DATABASE_URL` is set; the frontend and backend can be deployed as
  separate Vercel projects, with the limitations in [deployment/VERCEL.md](deployment/VERCEL.md).
- Space Grotesk from Google Fonts (CSP updated in Nginx, the API's static server and `vercel.json`).

### Security

- `npm audit` (frontend): 0 vulnerabilities. `pip-audit` (backend): no known vulnerabilities. The six moderate
  findings in the Express dependencies are gone with Express.

## Upgrading an existing Ubuntu server

Data is preserved: the upgrade does not touch the database contents, uploaded media or backups.

1. Take and verify a backup (the deploy also takes a pre-deploy backup automatically).
2. Deploy as root, outside examination windows:
   ```bash
   cd /opt/ai-club-src
   sudo git fetch origin
   sudo scripts/deploy.sh --ref origin/main                                   # review the plan
   sudo scripts/deploy.sh --ref origin/main --execute --confirm-production
   ```
   The deploy stops, disables and removes `ai-club-legacy.service` if it exists.
3. Re-run `sudo scripts/setup.sh --prod` (with the same `--domain`/`--email` if used) once, to apply the new
   directory modes. It never overwrites the env file, the database or stored data.
4. Optionally delete `LEGACY_API_UPSTREAM` and `PORT` from `/etc/ai-club/production.env`; they are ignored.
5. Check: `scripts/status.sh` and `scripts/health.sh`.

On Windows, `deploy.ps1` and `setup.ps1` remove the `AIClub-Legacy` scheduled task if present.

**Rolling back** to a release from before the Express retirement needs that release's
`ai-club-legacy.service` re-installed and `LEGACY_API_UPSTREAM` restored; rolling forward is preferred.

**Manual env additions on an existing server** (`setup.sh` never rewrites the env file): add
`TRUST_EDGE_REQUEST_START=true` (behind Nginx) and, when the club approves Sheets, the `GOOGLE_SHEETS_*` lines
from `.env.example`. Before the first upgrade, check the production database (backup, `alembic current`, a
rehearsal on a copy); it has not been inspected.

## New installations

Follow [DEPLOYMENT.md](DEPLOYMENT.md). After the first deployment, create the first administrator with
`python -m app.cli create-super-admin` (the exact command is in DEPLOYMENT.md and is printed by `setup.sh`).

## Known limitations and open items

- **Google Sheets** sync is verified only against a mocked Google API. A real run needs the approved
  spreadsheet, a service-account key and written approval.
- **Windows** scripts parse cleanly in PowerShell 7 but have not been executed on a Windows host.
- **Ubuntu deployment** is verified in a clean Ubuntu 24.04 container (29/29 staging checks; systemd unit
  files verified, services started directly because the container does not run systemd as PID 1), not on
  the real server.
- The **official logo** is still to be confirmed; the current logo is kept.
- **500 students from one IP address through Nginx** fail on the per-IP rate limits (about 4 % refused; no
  answers lost). Raising the limits is the owner's decision ([PERFORMANCE_REPORT.md](PERFORMANCE_REPORT.md)).
- **Production deployment** has not been performed and needs explicit approval.
