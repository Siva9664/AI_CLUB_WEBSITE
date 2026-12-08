# Existing server deployment guide

For the shared Ubuntu 24.04 server that already runs the AI Club database and other services:

| Item | Value on this server |
|---|---|
| Repository checkout | `/home/techpark-9/AI_CLUB_WEBSITE` (owner `techpark-9`) |
| PostgreSQL | cluster `16/main`, **port 5433**, `127.0.0.1` only |
| Platform database / role | `aiclub_assessment_db` / `ai_club_user` (already at `0014_news_discovery`, super administrator exists) |
| Old databases (kept, never touched) | `aiclub_db`, `ai_club_production` (also `interview_db`, `siet_db` belong to other applications) |
| Test cluster (isolated) | port 5434, `.local-runtime/pg-test` |
| LAN addresses | `192.168.76.17` (Ethernet), `10.10.16.197` (Wi-Fi) |
| Development processes | uvicorn `127.0.0.1:8000`, scheduler, Vite `127.0.0.1:5174` (user `techpark-9`) |
| Retired Express service | `ai-club.service` (`node /opt/ai-club/server/index.js`), Nginx site `ai-club` (also lists the public address `14.102.45.138`) |
| Other Nginx sites (kept) | `default` (the only `default_server`), `portfolio` |
| Other services (never touched) | Docker, Ollama, MySQL, SSH, AnyDesk, the portfolio app on port 3000 |
| New production layout | `/srv/ai-club` (releases, current, storage, backups), `/etc/ai-club/production.env` |

Each step below is copy-paste ready. Run them in order. Steps 1, 4 and the plans (`--dry-run`) change nothing.
Steps 5, 6 and 7 change the server and need an approval from the person responsible for the server. Do not run
them during an examination.

All commands start in the checkout:

```bash
cd /home/techpark-9/AI_CLUB_WEBSITE
export PATH="/usr/lib/postgresql/16/bin:$PATH"   # initdb/pg_ctl for the isolated test cluster
```

`sudo env "PATH=$PATH"` passes your `PATH` (with `uv` and `node`) to root. The scripts run `git` and the
frontend build as `techpark-9`, never as root.

## 0. Bring the checkout to the verified commit

```bash
git fetch origin
git status                              # must be clean, on main
git log -1 --format='%H %s' origin/main # compare with the SHA in PRODUCTION_DEPLOYMENT_VERIFICATION_REPORT.md
git merge --ff-only origin/main
SHA="$(git rev-parse origin/main)"; echo "${SHA}"
```

Every later deploy command uses `--expect-sha "${SHA}"`, so only that commit can be installed.

## 1. Preflight verification (read-only)

```bash
# What the existing env file points at (names and redacted targets only; no value is printed):
sudo python3 -I scripts/lib/envtool.py inspect /etc/ai-club/production.env
python3 -I scripts/lib/envtool.py inspect .env.development

# Full read-only check with the credentials that log in as ai_club_user (normally .env.development):
sudo env "PATH=$PATH" scripts/preflight.sh --pg-port 5433 --db-name aiclub_assessment_db --db-user ai_club_user \
     --env /home/techpark-9/AI_CLUB_WEBSITE/.env.development \
     --server-name 192.168.76.17 --server-name 10.10.16.197 --retire-site ai-club
```

Expected before the migration: `WARN` for the development processes on port 8000, for the missing
`EXPECTED_DATABASE_*` pins and (if not yet created) the `aiclub` user. Anything marked `FAIL` must be fixed
first. The preflight prints the connection budget: with `max_connections=100` it sizes the API to the free
connections instead of restarting PostgreSQL.

`.env.development` currently defines `DATABASE_URL` twice (same target). The scripts and the API both use the
**last** one; `envtool inspect` reports duplicates. Remove the duplicate when convenient.

## 2. Existing database backup

Two independent backups before anything changes: the platform's own (verified by restoring it into the isolated
test cluster), and a superuser dump of each AI Club database.

```bash
scripts/test-db.sh start                                     # isolated cluster on 5434 (restore target)
AICLUB_MODE=dev scripts/backup.sh --label pre-production --verify-restore
# → prints the backup directory; "Isolated restore check PASSED" and "Row counts match" must appear

sudo install -d -m 700 -o postgres -g postgres /var/backups/ai-club-manual
for db in aiclub_assessment_db aiclub_db ai_club_production; do
  sudo -u postgres pg_dump -h /var/run/postgresql -p 5433 -Fc -d "${db}" -f "/var/backups/ai-club-manual/${db}-$(date +%F-%H%M).dump"
done
sudo ls -l /var/backups/ai-club-manual
```

## 3. Production environment migration

Report first (nothing is written), then approve. The source must contain a `DATABASE_URL` that logs in as
`ai_club_user`. If step 1 showed that `/etc/ai-club/production.env` points elsewhere (for example the old
`ai_club_production` database), use `--source /home/techpark-9/AI_CLUB_WEBSITE/.env.development`: from a
non-production file only the database credentials are taken and a new session secret is generated.

```bash
sudo env "PATH=$PATH" scripts/migrate-env.sh --source /etc/ai-club/production.env \
     --db-host 127.0.0.1 --db-port 5433 --db-name aiclub_assessment_db --db-user ai_club_user \
     --server-name 192.168.76.17 --server-name 10.10.16.197 --http
# review the report (key names only), then:
sudo env "PATH=$PATH" scripts/migrate-env.sh --source /etc/ai-club/production.env \
     --db-host 127.0.0.1 --db-port 5433 --db-name aiclub_assessment_db --db-user ai_club_user \
     --server-name 192.168.76.17 --server-name 10.10.16.197 --http --approve
sudo ls -l /etc/ai-club /etc/ai-club/backup
```

- The new file is verified **before** it replaces anything: the credentials must log in, and the database must be
  `aiclub_assessment_db` on port 5433 as `ai_club_user`, with a known migration revision.
- Conflicting `DATABASE_URL` / `POSTGRES_URL` / `ONLINE_DATABASE_URL` stop the migration; choose with
  `--prefer DATABASE_URL`. `ONLINE_DATABASE_URL` is never carried over.
- The original is kept as `/etc/ai-club/backup/production.env.<time>.orig` (root, 0600). Express-only keys
  (`NODE_ENV`, `PORT`, `PG_POOL_MAX`, `BOOTSTRAP_*`) stay only in that backup; their names are listed.
- Result: `/etc/ai-club/production.env`, `root:aiclub 0640` (the group exists after step 5; until then `root`).
- `--http` is for the **temporary** LAN test phase. For official assessments use HTTPS (step 7).

## 4. Installer dry run (changes nothing)

```bash
sudo env "PATH=$PATH" scripts/install.sh --dry-run \
     --pg-port 5433 --db-name aiclub_assessment_db --db-user ai_club_user --reuse-existing-db --create-restore-role \
     --server-name 192.168.76.17 --server-name 10.10.16.197 --http --expect-sha "${SHA}"
```

Read the plan: no `CREATE DATABASE`, no password change, no `ALTER SYSTEM`, no PostgreSQL restart, no Nginx site
removed, no unit enabled or started.

## 5. Approved production installation

```bash
sudo env "PATH=$PATH" scripts/install.sh \
     --pg-port 5433 --db-name aiclub_assessment_db --db-user ai_club_user --reuse-existing-db --create-restore-role \
     --server-name 192.168.76.17 --server-name 10.10.16.197 --http --expect-sha "${SHA}"
```

What it does, and nothing more:

1. Installs only missing packages (never PostgreSQL), creates the `aiclub` system user (no shell, no home),
   `/srv/ai-club` (the files already in `/srv/ai-club/storage` and `backups` are handed to `aiclub`),
   `/var/log/ai-club`.
2. Verifies `aiclub_assessment_db` and `ai_club_user` exist on 5433 and changes neither.
3. Creates `aiclub_restore` (LOGIN, CREATEDB, 5 connections, no other right; password sent only as a SCRAM
   verifier) for the isolated restore check, and adds `RESTORE_ADMIN_URL` to the env file.
4. Sizes `API_WORKERS`, `DB_POOL_SIZE`, `DB_MAX_OVERFLOW` to the free connections (the defaults 4 × 30 do not fit
   `max_connections=100`); the env file is resized if needed (backup kept).
5. Installs `ai-club-api`, `ai-club-worker`, `ai-club.target` into `/etc/systemd/system` (not enabled, not
   started) and stages `/etc/nginx/sites-available/ai-club-platform.conf` (not enabled).
6. Deploys `${SHA}`: build as `techpark-9`, database target check, **backup + isolated restore into a scratch
   database `aiclub_restore_check_*` on 5433 (dropped afterwards)**, `uv sync --locked`, `alembic upgrade head`
   (nothing to do at `0014_news_discovery`), switch `/srv/ai-club/current`. The services are not started.
7. Skips the super administrator (one exists).

The site is still served by the development processes and nothing on port 80 changed.

## 6. Development-to-production cutover

Plan, then go live (a short interruption of the development API on port 8000):

```bash
sudo env "PATH=$PATH" scripts/cutover.sh --dry-run --retire-site ai-club
sudo env "PATH=$PATH" scripts/cutover.sh --approve --retire-site ai-club
```

In order, stopping and undoing everything at the first failure:

1. A verified backup (`pre-cutover`, isolated restore check).
2. Stops the development uvicorn and scheduler of this checkout (only processes whose command line is
   `uvicorn app.main:app` / `app.workers.run` outside `/srv/ai-club`; an unknown process on port 8000 stops the
   cutover before any change). Vite on 5174 is left running.
3. `systemctl disable --now ai-club.service` (the retired Express unit; its file and `/opt/ai-club` stay).
4. `systemctl enable --now ai-club.target ai-club-api ai-club-worker`, waits for readiness and for **exactly
   one** scheduler holding the leader lock (no duplicate API, no duplicate scheduler).
5. Nginx activation (step 7) and the full health check.

Undo later, back to the state before the cutover: `sudo env "PATH=$PATH" scripts/cutover.sh --rollback --approve`
(restarts the development API and scheduler as `techpark-9`).

## 7. Nginx activation

Done by the cutover. To run it separately (for example after changing names or certificates):

```bash
sudo scripts/nginx-site.sh check --retire-site ai-club                 # duplicate default_server, name conflicts
sudo scripts/nginx-site.sh activate --approve --retire-site ai-club --verify-api
sudo scripts/nginx-site.sh rollback                                    # put back the files of the last activation
```

- Only `sites-enabled/ai-club` (the retired Express site) is disabled; `sites-available/ai-club`, `default` and
  `portfolio` stay. The new site has explicit `server_name 192.168.76.17 10.10.16.197` and no
  `default_server`; the public address `14.102.45.138` is no longer routed to the AI Club site.
- Every changed file is saved first (`/var/backups/ai-club/nginx/<time>-activate`), then `nginx -t`, reload, and a
  check through Nginx with each Host name. Any failure restores the files and reloads again.

**HTTPS for official assessments.** Students' browsers must trust the certificate, and it must list both
addresses as IP SANs (issued by the institution's CA; a public CA cannot issue for private IPs). Install it, then:

```bash
sudo install -d -m 750 /etc/ssl/aiclub
sudo install -m 644 fullchain.pem /etc/ssl/aiclub/fullchain.pem
sudo install -m 600 privkey.pem /etc/ssl/aiclub/privkey.pem
sudo env "PATH=$PATH" scripts/migrate-env.sh --tls-cert /etc/ssl/aiclub/fullchain.pem --tls-key /etc/ssl/aiclub/privkey.pem --approve
sudo scripts/nginx-site.sh activate --approve --verify-api
sudo systemctl restart ai-club-api ai-club-worker
```

This switches `ALLOW_INSECURE_HTTP` off, sets `https://` origins and `Secure` cookies, and redirects HTTP to HTTPS.

## 8. LAN access verification

On the server:

```bash
curl -fsS --resolve 192.168.76.17:80:127.0.0.1 http://192.168.76.17/ | grep -c 'id="root"'
curl -fsS --resolve 10.10.16.197:80:127.0.0.1 http://10.10.16.197/api/v1/health/ready
curl -s -H 'Host: 14.102.45.138' http://127.0.0.1/ | head -3     # must NOT be the AI Club page
sudo ufw status verbose                                           # read-only; no firewall change is made
```

From a laptop on each network (Ethernet `192.168.76.0/23`, Wi-Fi `10.10.16.0/22`): open
`http://192.168.76.17/` and `http://10.10.16.197/`, sign in, open an assessment as a test student, and check
`curl -I http://<address>/api/v1/health/ready` returns `200`.

## 9. Production health verification

```bash
sudo scripts/health.sh
systemctl status ai-club-api ai-club-worker --no-pager
journalctl -u ai-club-api -u ai-club-worker --since "15 min ago" --no-pager | tail -50
sudo ss -ltnp 'sport = :8000'          # only the ai-club-api uvicorn workers
systemctl is-enabled ai-club.service   # disabled
```

## 10. Backup restoration verification

```bash
sudo scripts/backup.sh --label verify --verify-restore
sudo ls /srv/ai-club/backups/
sudo scripts/restore.sh --isolated /srv/ai-club/backups/<aiclub-…-verify>
```

The restore goes into a scratch database on 5433 as `aiclub_restore` and is dropped; the live database is never a
target. `restore.sh --target-primary` (replacing the live data) is a separate, explicit operation.

## 11. Assessment load testing

The load test never uses the production database: it builds a scratch database on the isolated test cluster and
starts its own API. Run it with the production pool sizes from the env file and through the production Nginx
configuration (Docker), outside teaching hours (it uses CPU on the same machine):

```bash
scripts/test-db.sh start
eval "$(sudo grep -E '^(API_WORKERS|DB_POOL_SIZE|DB_MAX_OVERFLOW)=' /etc/ai-club/production.env | sed 's/^/export /')"
uv --directory backend run python ../tests/load/exam_load.py --workers "${API_WORKERS}" --via-nginx --stages 10,50,100,250,500
```

Results: `.local-runtime/load/<time>/summary.md`. Accept only if every stage reports all answers stored, one
attempt per student and every attempt graded. A real-device rehearsal on both LANs is still required before an
official assessment.

## 12. Future updates

```bash
cd /home/techpark-9/AI_CLUB_WEBSITE && git fetch origin && git merge --ff-only origin/main
SHA="$(git rev-parse origin/main)"
sudo env "PATH=$PATH" scripts/deploy.sh --ref origin/main --expect-sha "${SHA}"                          # plan
sudo env "PATH=$PATH" scripts/deploy.sh --ref origin/main --expect-sha "${SHA}" --execute --confirm-production
```

The deploy refuses a different database, a revision the release does not know, and any commit not on
`origin/main`; it backs up and restore-tests first, migrates upgrade-only, restarts and checks health, and puts
the previous release back if the health check fails (it says so; a failed first deployment is reported as
having nothing to roll back to). Database migrations are never reverted automatically.

## 13. Rollback

```bash
sudo scripts/rollback.sh --list
sudo scripts/rollback.sh --to <release-name> --yes                    # code only
sudo env "PATH=$PATH" scripts/cutover.sh --rollback --approve         # back to the development/Express state
sudo scripts/nginx-site.sh rollback                                   # Nginx files of the last activation
sudo cp -p /etc/ai-club/backup/production.env.<time>.orig /etc/ai-club/production.env   # previous env file
```

Database: only after an explicit decision, from the pre-deploy backup
(`sudo scripts/restore.sh --target-primary --i-understand-this-replaces-data /srv/ai-club/backups/<dir>`), which
takes its own safety backup first. Previous unit files are kept in `/var/backups/ai-club/systemd/`.

## Assumptions and what is not yet verified

- `.env.development` (or the existing production env) holds working credentials for `ai_club_user`.
- The new release runs the same schema (`0014_news_discovery`); no migration runs on the first deploy.
- `max_connections=100` stays; the API is sized to about 75 free connections. If the 500-student load test shows
  pool timeouts, raise `max_connections` in a maintenance window: `setup.sh … --approve-pg-settings
  --approve-pg-restart 16-main` (restarts PostgreSQL, which also serves the other applications).
- `TRUST_EDGE_REQUEST_START=true`: uvicorn listens on `127.0.0.1:8000` only, so only local users could bypass
  Nginx. Keep shell access to the server restricted.
- Not run on this server by the repository work: steps 2–13 (they need `sudo`). See
  PRODUCTION_DEPLOYMENT_VERIFICATION_REPORT.md for what was verified and how.
