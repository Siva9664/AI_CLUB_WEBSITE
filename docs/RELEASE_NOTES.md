# Release notes — 2.0.0-rc.1 (release candidate)

Date: 2026-12-06. This is a **release candidate**. It has not been deployed to the production server, and
production deployment stays disabled until it is explicitly approved. Verified status of every area, with
evidence: [../ACCEPTANCE_REPORT.md](../ACCEPTANCE_REPORT.md).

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
- Scheduled jobs (sessions, assessment expiry, community clean-up, the 06:00 IST news publication) run only in
  the FastAPI worker (`ai-club-worker`).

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

## New installations

Follow [DEPLOYMENT.md](DEPLOYMENT.md). After the first deployment, create the first administrator with
`python -m app.cli create-super-admin` (the exact command is in DEPLOYMENT.md and is printed by `setup.sh`).

## Known limitations and open items

- **Google Sheets** sync is verified only against a mocked Google API. A real run needs the approved
  spreadsheet, a service-account key and written approval.
- **Windows** scripts parse cleanly in PowerShell 7 but have not been executed on a Windows host.
- **Ubuntu deployment** is verified in a clean Ubuntu 24.04 container (systemd unit files verified, services
  started directly because the container does not run systemd as PID 1), not on the real server.
- The **official logo** is still to be confirmed; the current logo is kept.
- **Production deployment** has not been performed and needs explicit approval.
