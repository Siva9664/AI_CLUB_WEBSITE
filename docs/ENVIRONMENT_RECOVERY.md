# Environment recovery steps — 2026-12-04

The current execution environment cannot resolve package/repository hosts. `resolvectl` and `ip route` are also blocked by the sandbox, so do not edit DNS files or replace the host's resolver configuration from this workspace. Ask the host administrator to restore the managed DNS/egress path or provide the approved proxy settings, then verify from the same host:

```bash
getent ahosts github.com registry.npmjs.org pypi.org astral.sh deb.nodesource.com files.pythonhosted.org
curl -I --max-time 10 https://github.com
curl -I --max-time 10 https://registry.npmjs.org
curl -I --max-time 10 https://pypi.org
```

The host already has Python 3.12.3 and uv 0.11.16. After connectivity is restored, install the locked backend dependencies from the repository root:

```bash
uv sync --locked --project backend
```

The application metadata requires Node.js 24. This machine currently has Node.js 20.20.2. On an authorized Ubuntu administrator shell, after confirming egress is restored, the NodeSource Ubuntu instructions configure the signed Node.js 24 apt repository and install its package:

```bash
curl -fsSL https://deb.nodesource.com/setup_24.x -o /tmp/nodesource_setup_24.x
sudo -E bash /tmp/nodesource_setup_24.x
sudo apt-get install -y nodejs
node --version
npm --version
```

NodeSource documents `setup_24.x` for the 24.x Debian package repository at [nodesource/distributions](https://github.com/nodesource/distributions/blob/master/scripts/deb/setup_24.x). Do not run this from the restricted workspace while DNS is failing.

Then run the project checks from the repository root:

```bash
npm ci
npm run lint
npm test
npm run build
npm audit
```

`npm test` and `nginx -t` both need local socket/listener permission. The current sandbox rejects those operations with `EPERM`; rerun these checks in an authorized host or CI environment that permits loopback listeners. Keep the tests intact and do not bypass the sandbox restriction.

```bash
cd backend
uv run --locked pytest tests
```

## Native PostgreSQL

This host reports PostgreSQL 16 `main` on port 5433, stopped, with owner `nobody`. The database name, connection role, data contents, and migration checksums are still unknown. The system service manager is not reachable in this sandbox. An administrator should first confirm that the configured cluster is the intended local instance and inspect its service state:

```bash
sudo pg_lsclusters
sudo systemctl status postgresql@16-main --no-pager
```

Only after that confirmation, the administrator can start the local cluster and verify the listening socket:

```bash
sudo systemctl start postgresql@16-main
pg_isready -h 127.0.0.1 -p 5433
```

Use the protected application environment to identify the configured database and role; do not print password-bearing environment values into a report. Before migration reconciliation, inspect the database read-only and save the recorded migration versions/checksums. The current code and cached remote branch both contain a conflicting migration numbered `014`, so do not stamp an Alembic baseline or apply either branch's `014` until the schema and checksums are compared on an isolated restored copy.

## Repository synchronization

After GitHub DNS and HTTPS work, refresh remote state before any merge or push:

```bash
git fetch origin
git ls-remote origin refs/heads/main
git log --all --graph --oneline -25
git diff --stat origin/main...audit/production-readiness-2026-12-02
```

The current cached remote `main` diverges from local `main`. Preserve the audit work, resolve migration conflicts on an integration branch, and keep deployment gated until API, native database, restore, browser, and security acceptance pass.
