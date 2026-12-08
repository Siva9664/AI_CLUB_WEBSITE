# Production installer audit report

Scope: `scripts/install.sh`, `setup.sh`, `deploy.sh`, `build.sh`, `backup.sh`, `restore.sh`, `rollback.sh`,
`health.sh`, `test-db.sh`, `scripts/lib/common.sh`, `deploy/nginx/*`, `deploy/systemd/*` and the scheduler
(`backend/app/workers/scheduler.py`), audited against the shared Ubuntu 24.04 server described in
[EXISTING_SERVER_DEPLOYMENT_GUIDE.md](EXISTING_SERVER_DEPLOYMENT_GUIDE.md) (PostgreSQL 16 on port 5433, existing
`aiclub_assessment_db`, default + portfolio Nginx sites, retired Express service, development processes on 8000).
Baseline: commit `a0c566e`. The server itself was inspected read-only; nothing on it was changed.

## Findings and corrections

Severity: **Critical** = data loss, wrong database, or an outage of other services on the shared server;
**High** = failed or unsafe deployment; **Medium** = wrong report or weakened protection; **Low** = hygiene.

| # | Sev. | Finding (before) | Correction | Regression test |
|---|---|---|---|---|
| 1 | Critical | `setup.sh` wrote `DATABASE_URL` and `RESTORE_ADMIN_URL` with a fixed `127.0.0.1:5432`; this server's cluster is on 5433, so the API, backups and migrations would target a non-existent or another cluster. | Explicit `--pg-host/--pg-port/--db-name/--db-user` (port auto-detected only when exactly one cluster is online); the env pins `EXPECTED_DATABASE_HOST/PORT/NAME/USER`. | `fresh_installation`, `incorrect_target_rejected` |
| 2 | Critical | `sudo -u postgres psql`/`createdb` ran without `-p`, i.e. against the default 5432 cluster. | `pg_super PORT …` always passes the socket directory and the port. | `fresh_installation` |
| 3 | Critical | `setup.sh` ran `ALTER SYSTEM SET max_connections = 200` and `systemctl restart postgresql` (every cluster) whenever the limit was below 200 — an outage for the other applications on the cluster. | Connection budget: workers and pools are sized to the free connections (`envtool.py budget`); changing settings needs `--approve-pg-settings`, a restart needs `--approve-pg-restart <cluster>` and restarts only `postgresql@<cluster>`. | `connection_budget`, `fresh_installation` (no `ALTER SYSTEM`/restart) |
| 4 | Critical | Nothing checked that the database being migrated/backed up was the intended one; a wrong `DATABASE_URL` (or `ONLINE_DATABASE_URL`, which overrides it) would have been migrated. | `validate_db_target`: URL host/port/name/role equal the pins, the live connection reports the same database/role/port, schema `public` usable, a single Alembic revision that the release knows (or an explicitly allowed empty database). Used by migrate-env, deploy, cutover, primary restore. | `incorrect_target_rejected` |
| 5 | Critical | `setup.sh` deleted `/etc/nginx/sites-enabled/default`, and the HTTP site declared `listen 80 default_server` with `server_name _` (a duplicate default server next to the stock site; it would also answer for the public address and for unmatched names). | Explicit `server_name` list, no `default_server`; no other site is ever removed; only the retired AI Club site (identified by `/opt/ai-club` or `:3002`) can be disabled, during an approved activation. | `nginx_preservation_and_lan`, `duplicate_default_server`, `real_nginx_precedence` |
| 6 | High | Location precedence: the static-file regex `\.(png\|jpe?g\|webp\|svg\|ico\|woff2\|mp4\|webm)$` won over the `/api/` prefix, so API URLs ending in such an extension (media, attempt assets) got a 404 from disk. | `location ^~ /api/` and `^~ /api/v1/student/attempts/`; the sign-in limits are a nested regex inside `/api/`, with the same zones as before. | `real_nginx_precedence` (real Nginx; fails on the old file) |
| 7 | High | The retired unit on this server is `ai-club.service`; the scripts only knew `ai-club-legacy.service`, and `deploy.sh` disabled retired units on every deploy, outside any approval. | `RETIRED_UNITS=(ai-club.service ai-club-legacy.service)`, touched only by `cutover.sh --approve` and only if the unit runs `node … /opt/ai-club`. | `legacy_service_cutover` |
| 8 | High | `setup.sh` enabled `ai-club.target`, `ai-club-api` and `ai-club-worker` at once: a reboot before the cutover would start a second API (port 8000 conflict) and a second scheduler. | Units are installed, not enabled; `cutover.sh` enables and starts them after stopping the development processes and verifies exactly one scheduler leader. | `fresh_installation`, `legacy_service_cutover` |
| 9 | High | No detection of the development uvicorn on port 8000 or of the development scheduler; no transition procedure. | `cutover.sh`: identifies listeners (development uvicorn of a checkout, including its `--reload` child; production units by cgroup), refuses unknown processes, stops the development group, then starts production. | `port_8000_conflict`, `legacy_service_cutover` |
| 10 | High | Secrets on command lines: `psql -v pw=<password>` for new roles, and `psql/pg_dump/pg_restore "<URL with password>"` in backup, restore, health and deploy (visible to every local user in `ps`). | `with_pg` passes connections through `PG*` variables; new roles receive a SCRAM-SHA-256 verifier on stdin (the server never sees or logs the password); dry runs print redacted targets. `test-db.sh` likewise. | `fresh_installation`, `existing_database_reuse`, `backup_and_isolated_restore` (argument logs searched for the passwords) |
| 11 | High | The existing env file was kept as-is ("left unchanged"): the Express file would have been read by FastAPI (no pins, unknown `DATABASE_URL`, Express keys, possibly a weak secret). | `migrate-env.sh`: verified credentials, conflict detection, restricted backup, atomic write, ownership `root:aiclub 0640`; development sources lend only their credentials. | `environment_migration` |
| 12 | High | `deploy.sh` ran `git` (and the build's `npm ci`) as root in a user-owned checkout: git refuses ("dubious ownership") and package scripts ran as root. | `git` and `build.sh` run as the checkout's owner; the artifact's `RELEASE_COMMIT` must equal the deployed commit; `--expect-sha` pins the verified commit. | `deployment_rollback` (side branch, wrong SHA, foreign artifact refused) |
| 13 | High | A failed first deployment printed "failed and was rolled back" with nothing to roll back to; a failing rollback ended in a generic error. | Three explicit outcomes: rolled back and healthy / no previous release (services stopped) / rollback failed too. Migrations are never reverted automatically. | `first_deployment_failure`, `deployment_rollback` |
| 14 | High | The pre-deploy backup was never restore-tested, and `restore.sh` in production without `RESTORE_ADMIN_URL` used the postgres superuser on the default port. | Deploy and cutover require a backup with `--verify-restore` through the least-privilege `aiclub_restore` (LOGIN, CREATEDB, 5 connections) into a uniquely named scratch database that is dropped; `--use-postgres-superuser` is explicit only. | `backup_and_isolated_restore` |
| 15 | High | Scheduler: when the leader's connection dropped, `run_forever` crashed; jobs already running continued while a standby could take the lock (duplicate runs), and a cancelled leader returned its lock-holding session to the pool. | Lock verified in `pg_locks` every tick; on loss the running jobs are cancelled before competing again; a new leader waits a grace period; the lock session is closed, never pooled; back-off while the database is down. | `test_scheduler_recovery.py` (4 tests on PostgreSQL) |
| 16 | Medium | The production website health check requested `http://127.0.0.1/`, which on a shared server is the default site. | Checks every `NGINX_SERVER_NAMES` entry with its Host header, only when the site is enabled. | `legacy_service_cutover` (health after cutover) |
| 17 | Medium | The scripts read the **first** duplicate key of an env file, the API the **last**; `.env.development` has `DATABASE_URL` twice. | `load_env_file` uses last-wins like python-dotenv; `envtool inspect` reports duplicates and conflicts without values. | `environment_migration` |
| 18 | Medium | `limit_req_status 429` was in the `http{}` file, changing other sites' status code. | Moved into the AI Club server block. | `real_nginx_precedence` |
| 19 | Medium | uvicorn always ran 4 workers × (15 + 15) connections = 120 + the scheduler, more than this cluster's 100. | `API_WORKERS` (systemd `${API_WORKERS}`), `DB_POOL_SIZE`, `DB_MAX_OVERFLOW` from the budget; an existing env whose pools do not fit is resized. | `connection_budget`, `repeated_installation` |
| 20 | Medium | `apt-get install postgresql …` on a server that already has a cluster; `--domain/--email` requested Let's Encrypt certificates, impossible for LAN addresses. | Only missing packages, never PostgreSQL when a cluster exists; HTTPS through explicit `--tls-cert/--tls-key`; plain HTTP only with `--http` and private addresses. | `duplicate_default_server`, `nginx_preservation_and_lan` |
| 21 | Low | `AuditLogsPage.test.jsx` logged jsdom's "Not implemented: navigation to another Document" and left `URL.createObjectURL` replaced for later tests. | The anchor click is recorded with `vi.spyOn` (restored after each test) and the test now also checks the downloaded file name. | vitest |

## Behaviour that is deliberately unchanged

- All application functionality, the API, the assessment engine, rate-limit zones and values, security headers,
  `X-Request-Start`/`X-Forwarded-For` handling (now asserted against a real Nginx) and the systemd hardening.
- `deploy.sh` without `--execute --confirm-production` is a plan only.
- The slow real-time test (`tests/assessments/test_access_codes.py`, 60-second code rotation) stays opt-in
  (`RUN_SLOW=1`); it was run and passes.

## Residual risks and blockers

1. **Not executed on the server.** Installation, cutover, Nginx activation, LAN access, production backup
   restoration and the load test need `sudo` and an approval; they were exercised only in the isolated
   regression environment.
2. **HTTPS for official assessments** needs a certificate trusted by students' browsers that lists
   `192.168.76.17` and `10.10.16.197` (institution CA). Until then the site runs in temporary HTTP mode.
3. **Connection budget.** With `max_connections=100` the API gets smaller pools than the configuration verified
   for 500 concurrent students. Run the load test (guide, step 11) with the production sizes; raise
   `max_connections` only in an approved maintenance window.
4. **Credentials source.** `/etc/ai-club/production.env` is readable only by root and was not inspected; step 1
   of the guide decides whether it or `.env.development` provides the `ai_club_user` credentials.
5. **Firewall.** Not inspected (needs root) and not changed. Check that 80/443 are reachable from both LANs and
   that 5433/8000 are not exposed (both listen on 127.0.0.1 only).
6. **Local bypass of Nginx.** `TRUST_EDGE_REQUEST_START=true` trusts `X-Request-Start`; uvicorn listens on
   127.0.0.1, so only local accounts could forge it. Keep server shell access restricted.
7. The retired `ai-club.service` has a drop-in that systemd reports as changed on disk; the cutover only disables
   and stops it, which does not depend on a reload.
