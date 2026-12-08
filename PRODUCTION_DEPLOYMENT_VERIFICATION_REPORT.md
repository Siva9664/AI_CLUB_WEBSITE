# Production deployment verification report

Date: 2026-12-08. Baseline commit: `a0c566e`. This report covers the installer
work described in `PRODUCTION_INSTALLER_AUDIT_REPORT.md`.

**Status: NOT production-ready yet.** The installer, the deploy scripts and the
application pass every automated test listed below. The checks that make a
release production-ready have **not** been run on the real server. They are the
production install, the cutover from the Express app, LAN access from client
machines, a restore of a real backup, and a concurrent assessment load test.
Each of these changes the live server, so each one needs the operator's approval.

## 1. What was verified, and how

| Area | How it was verified | Result |
|---|---|---|
| Backend application | `uv run pytest` (full suite, PostgreSQL test cluster on 5434) | 418 passed, 1 deselected |
| Slow backend test | `RUN_SLOW=1 uv run pytest -m slow` | 1 passed (skipped by design in the default run) |
| Scheduler recovery (new) | `backend/tests/operations/test_scheduler_recovery.py` | 4 passed: lock reacquired after `pg_terminate_backend`; a standby takes over with no overlap; an unreachable database at start does not end the worker; losing the lock cancels running jobs |
| Frontend unit tests | `npm test` (vitest) | 326 passed; the jsdom "Not implemented: navigation" warning is gone |
| Frontend lint | `oxlint` | clean |
| Python lint | `ruff check` and `ruff format --check` (backend and `scripts/lib`) | clean |
| Shell syntax | `bash -n` on every script and test stub | clean |
| ShellCheck | Patterns fixed by hand; the local run was not permitted in this session | **Enforced by the CI `scripts` job** |
| Browser tests | `scripts/dev/e2e.sh --browsers chromium,firefox,webkit` | see section 2 |
| Deployment regression suite (new) | `tests/deploy/run.sh` on an isolated test cluster and a fake system root | 16 cases, 166 checks, all passing |

### Deployment regression cases (`tests/deploy/run.sh`)

All 16 cases run against throwaway `aiclub_dt_*` databases and roles on the
test cluster. The runner refuses to use port 5433. System commands such as
systemctl, nginx, sudo and apt-get are replaced with recording stubs under a
temporary `AICLUB_SYSROOT`. After every run I checked that no databases, roles
or directories were left behind, and that the real dev processes and the main
database were untouched.

1. `shell_quality`: syntax check of every script; no secrets in argv.
2. `connection_budget`: pool sizing for 100 connections; refuses a budget that cannot fit.
3. `dry_run_changes_nothing`: each `--dry-run` leaves the system root and the database byte-identical.
4. `fresh_installation`: `--create-db` creates the role (with a SCRAM verifier), the database, the env file and the least-privilege restore role.
5. `existing_database_reuse`: `--reuse-existing-db` keeps the data, the owner, the password and the super administrator.
6. `incorrect_target_rejected`: wrong port, name, user, revision or a missing port aborts before any change.
7. `environment_migration`: restricted backup, last-wins duplicates, conflict detection, no secret printed.
8. `nginx_preservation_and_lan`: `default` and `portfolio` are kept; both LAN IPs in `server_name`; no `default_server`.
9. `duplicate_default_server`: activation refused, and the previous Nginx state restored.
10. `port_8000_conflict`: the dev API (including the `--reload` child) is detected; an unknown process aborts the cutover.
11. `legacy_service_cutover`: Express is disabled only with `--approve`; a failed cutover undoes every step in reverse.
12. `backup_and_isolated_restore`: the restore goes into a scratch database, never the active one.
13. `first_deployment_failure`: reported as a failure with no previous release; no false rollback report.
14. `deployment_rollback`: the previous release is restored and its health is reported accurately.
15. `repeated_installation`: a second run is idempotent and resizes oversized pools.
16. `real_nginx_precedence`: a real unprivileged `nginx` checks that `/api/` and `/media/` beat static regex locations, and that the rate limit returns 429.

## 2. Browser test run

See the "Browser test result" line at the end of this report.

## 3. Read-only facts gathered from the server

* The only PostgreSQL cluster is `16/main` on port 5433, with `max_connections=100`. About 16 connections were in use.
* `aiclub_assessment_db` is owned by `ai_club_user` and is at `0014_news_discovery`. The databases `aiclub_db`, `ai_club_production`, `interview_db` and `siet_db` exist and are left alone.
* Nginx sites: `default` (the `default_server`), `portfolio`, and the retired `ai-club` site, which serves `/opt/ai-club/dist` and proxies to port 3002.
* `ai-club.service` (Express) is installed and inactive.
* `/etc/ai-club/production.env` has mode 600 and is owned by root. **It was not read.**
* Port 8000 is used by the development uvicorn (with `--reload`) and port 5174 by Vite. A development scheduler holds the advisory lock.

## 4. Not verified (needs approval on the real server)

| Operation | Why it was not run | Command (see `EXISTING_SERVER_DEPLOYMENT_GUIDE.md`) |
|---|---|---|
| Production install (`aiclub` user, units, env migration) | It changes the system and `/etc` | Steps 3–5 |
| Cutover: stop dev, disable Express, start the units | It interrupts the running service | Step 6 |
| Nginx activation for the LAN site | It reloads the live Nginx | Step 7 |
| LAN access from client machines on 192.168.76.0/23 and 10.10.16.0/22 | Needs the cutover and client devices | Step 8 |
| Backup restore check with the real `RESTORE_ADMIN_URL` | Needs the restore role on the main cluster | Steps 2 and 10 |
| Concurrent assessment load test against the production stack | Needs the cutover; it generates load | Step 11 |
| Trusted HTTPS | No certificate is available; HTTP is for temporary private testing only | Guide, HTTPS section |
| Container-based `e2e --dist` (nginx:1.24 image) | The image is not on this machine | CI job `e2e-dist` |

## 5. Blockers and assumptions

* **HTTPS.** Official assessments need a trusted certificate (an internal CA or a public certificate) before they run. Until then, use `--http` only on the private LAN.
* **The env file contents are unknown.** `migrate-env.sh` reports conflicts by key name only, so the operator must review its dry-run output.
* **Connection budget.** With 100 connections and about 16 used elsewhere, the installer sizes 4 API workers so that the PostgreSQL settings do not need to change. Raising `max_connections` needs `--approve-pg-settings` and a restart approved with `--approve-pg-restart 16/main`.
* **Public IP.** `14.102.45.138` appears in the retired site. The new site does not serve it unless it is passed explicitly. Firewall rules were not changed.
* **ShellCheck** was not run locally. CI runs it.

## Browser test result

Local run of `scripts/dev/e2e.sh --browsers chromium,firefox,webkit`: still running when this was committed. 167 of 306 tests had passed, with no failures. The final count is added in a follow-up commit, and the CI `e2e` jobs run the same suite.
