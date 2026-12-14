# Management scripts

All scripts live in `scripts/`, use `bash` strict mode, share `scripts/lib/common.sh`, and detect the mode
automatically: **prod** when `/srv/ai-club/current` is a symlink and `/etc/ai-club/production.env` exists,
otherwise **dev**. Override with `AICLUB_MODE=dev|prod`. Every script that changes something accepts
`--dry-run` (print the commands only); confirmations can be pre-answered with `--yes`.

| Script | Dev mode | Prod mode | Safety notes |
|---|---|---|---|
| `install.sh` | — (production only) | root: `setup.sh --prod` (all its options), the first `deploy.sh` when no release exists, the first super administrator only when none exists, then `cutover.sh` with `--cutover` | safe to re-run; `--dry-run` changes nothing |
| `setup.sh` | `npm ci` (frontend), `uv sync --locked`, isolated test PostgreSQL; `--browsers` installs Playwright browsers; `--migrate` backs up (with restore verification) then runs `alembic upgrade head` | `--prod` (root): missing packages, `aiclub` user, directories, explicit PostgreSQL target (`--pg-host/--pg-port/--db-name/--db-user`, `--reuse-existing-db` or `--create-db`), connection budget, env file (via `migrate-env.sh`), systemd units (not enabled), staged Nginx site | never resets a password, re-owns or recreates a database; never restarts PostgreSQL or changes its settings without `--approve-pg-settings`/`--approve-pg-restart`; never removes another Nginx site |
| `start.sh [svc…]` | background processes `api` (uvicorn :8000, reload), `worker` (scheduler), `web` (Vite :5174) | `systemctl start` on the units, then `health.sh` | refuses to start a service that is already running |
| `stop.sh [svc…]` | stops the recorded process group | `systemctl stop` | only signals a process whose PID **and kernel start time** match what `start.sh` recorded |
| `restart.sh [svc…]` | stop + start | `systemctl restart` | schedule outside examination windows |
| `status.sh` | process state + health summary | unit state + health summary | read-only |
| `logs.sh [api\|worker\|web\|nginx\|all] [--no-follow] [-n N]` | `.local-runtime/logs/*.log` | journald / Nginx logs | read-only |
| `health.sh [--quiet] [--url BASE]` | API liveness/readiness, website, database query, scheduled-job freshness (26 h), disk usage of storage and backups | same, website through Nginx | non-zero exit on any critical failure |
| `test.sh [--all\|--quick\|--e2e\|--slow]` | every quality gate: oxlint, the API parity gate, ruff, pytest (isolated PostgreSQL), vitest, production build, npm audit; `--all` adds slow tests and browser e2e | — | never uses the application database |
| `test-db.sh init\|start\|stop\|status\|clean-orphans` | private PostgreSQL cluster in `.local-runtime/pg-test` (port 5434, non-superuser role) | — | `clean-orphans` skips databases whose pytest process is still alive |
| `dev/news-acceptance.sh [--keep-db] [--out FILE]` | real-source acceptance of news collection and technology reports: a scratch database on the test cluster, its own API, reviewed feeds over the network, reports, review, public and student visibility, an API restart, the scheduled job twice and an assessment-data comparison; JSON results in `.local-runtime/news-acceptance.json` | — | refuses port 5433; no report provider, so nothing is sent to an AI service; the scratch database is dropped afterwards |
| `build.sh [--ref REF] [--no-package]` | release tarball from a clean `git archive` (uncommitted changes are excluded): `npm ci`, production build, `uv lock --check` | used by `deploy.sh` | output in `.local-runtime/artifacts/` |
| `deploy.sh [--ref R] [--expect-sha SHA] [--artifact F] [--execute --confirm-production]` | plan only | build (as the checkout owner) → verify artifact commit → database target and revision check → pre-deploy backup + isolated restore check → locked install → migrate (upgrade only) → atomic switch → restart + health with code rollback when the services run; before the cutover the release is only staged | dry run unless **both** flags are given; only commits on `origin/main`; a failed first deployment is reported as such (nothing to roll back) |
| `backup.sh [--label L] [--no-media] [--verify-restore]` | `pg_dump -Fc`, row counts, media archive, `SHA256SUMS`, `manifest.json`, retention; GPG public-key encryption when `BACKUP_GPG_RECIPIENT_FILE` is set | same (operator tool and pre-deploy backup; routine backups are taken from the admin page); set `BACKUP_ENCRYPTION=required` | `flock` prevents concurrent runs; pre-deploy/pre-restore backups are never pruned; plaintext is removed after encryption |
| `restore.sh [--isolated] DIR` | restores into a scratch database, compares row counts with the manifest, drops it; decrypts with `BACKUP_GPG_SECRET_KEY_FILE` | same | default never touches the live database; encrypted backup without the key → integrity only, exit 3 (blocked) |
| `restore.sh --target-primary --i-understand-this-replaces-data DIR` | replaces the database (and media) | same, stops services first | takes a safety backup first; single-transaction restore |
| `rollback.sh [--list] [--to RELEASE]` | — | switches `/srv/ai-club/current` back and restarts the units that run | code only — migrations are never reverted; warns when the database is newer than the target release |
| `preflight.sh` | — | read-only: tools, clusters, target database and revision, env-file conflicts and permissions, connection budget, port 8000/80/443 users, development processes, retired and production units, Nginx default_server and name conflicts | changes nothing |
| `migrate-env.sh` | — | writes `/etc/ai-club/production.env` from an existing file's verified credentials (or a new password), pins the database target, carries over settings the API understands | refuses conflicting `DATABASE_URL`/`POSTGRES_URL`/`ONLINE_DATABASE_URL` without `--prefer`; verifies by connecting before writing; original kept root-only (0600) in `/etc/ai-club/backup/`; new file root:aiclub 0640, atomic |
| `nginx-site.sh render\|check\|stage\|activate\|rollback` | — | the site with explicit server names (no `default_server`), staged in `sites-available`, activated with `--approve` | snapshot of every file it changes; `nginx -t`, reload and a Host-header check, with automatic restore on any failure; only the retired AI Club site can be disabled |
| `cutover.sh [--dry-run\|--approve\|--rollback --approve]` | — | verified backup → stop the development API/scheduler of a checkout → disable the retired Express unit → enable/start the production units → one scheduler leader → Nginx activation → health | refuses an unknown process on the API port; any failure undoes the completed steps and reports exactly what was restored |
| `lan-systemd-install.sh [--start] [--force] [--hotspot NAME\|--no-hotspot] [--uninstall]` | root: installs the LAN deployment as systemd units (`ai-club-lan-api`, `-worker`, `-web`, `ai-club-lan.target`) running as the checkout owner with `.env.development`, enables them and PostgreSQL at boot, a sudoers rule limited to these units, Hotspot autoconnect; `--start` takes over from terminal-launched copies | — | refuses `--start` during an assessment attempt without `--force`; never builds, migrates or pulls; see `deployment/LAN_SYSTEMD.md` |
| `lan-service.sh status\|check\|start\|stop\|restart\|logs [api\|worker\|web] [--force]` | manages the LAN units; `check` tests readiness on every LAN address | — | `stop`/`restart` refused during an assessment attempt without `--force` |
| `lan-redeploy.sh [--yes] [--skip-build]` | staged LAN redeploy: build beside the live site, backup + migrate if needed, swap, restart (through `systemctl` when the LAN units are installed) | — | refused during an assessment attempt; frontend rolled back automatically if the new build is not served |
| `clean.sh [--yes] [--deps]` | lists build outputs, caches and logs older than 14 days; removes them only with `--yes`; `--deps` adds `node_modules`/`.venv` | same | never touches backups, storage, env files or databases |

## Process tracking (dev mode)

`start.sh` launches each service with `setsid`, so it leads its own process group, and writes
`.local-runtime/run/<service>.pid` containing the PID and its start time from `/proc/<pid>/stat`. A service
is "running" only if both still match. `stop.sh` sends `SIGTERM` to the process group (escalating to
`SIGKILL` after 5 seconds), so child processes such as Vite or uvicorn reloaders stop too. A stale PID
file — after a reboot, or when the PID was reused — never causes an unrelated process to be signalled.

Verified behaviours (functional test with dummy services): start; duplicate start refused; stop terminates
the whole group; stale PID file pointing at an unrelated live process is ignored; legacy PID file without a
start time is ignored; a service that exits immediately is reported as a failed start.

## Windows

`scripts\windows\*.ps1` mirror the scripts above for Windows 10/11 and Windows Server (PowerShell 5.1 or 7,
shared helpers in `scripts\windows\lib\Common.psm1`). Same names, with `-DryRun` instead of `--dry-run`,
`-Yes` instead of `--yes`, and the same dev/prod detection. Production uses two Scheduled Tasks
(`AIClub-API`, `AIClub-Worker`) instead of systemd (the retired `AIClub-Legacy` task is removed by `setup.ps1` and
`deploy.ps1` when present), the API serves the built website itself
(`FRONTEND_DIST`), and the `current` release is a directory junction. `test-db.ps1` and `run-service.ps1` are
extra helpers. Dev process tracking uses `.local-runtime\run\<service>.json` holding the PID and process start
time; `stop.ps1` terminates a process tree only when both still match. Full guide: [WINDOWS_DEPLOYMENT.md](WINDOWS_DEPLOYMENT.md).

