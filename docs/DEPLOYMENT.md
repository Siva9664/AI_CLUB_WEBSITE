# Deployment guide — Ubuntu 24.04 LTS

Target architecture: **React build → Nginx → FastAPI (uvicorn) → native PostgreSQL + local disk storage**,
managed by systemd: `ai-club-api` (uvicorn) and `ai-club-worker` (scheduled jobs, `JOBS_OWNER=fastapi`). The
legacy Express API has been retired; its unit (`ai-club.service` or `ai-club-legacy.service`, only when it really
runs `node /opt/ai-club`) is stopped and disabled by the approved cutover (`scripts/cutover.sh`), never by
`setup.sh` or `deploy.sh`. Its unit file and `/opt/ai-club` are kept.

**A server that already hosts other sites, databases or an earlier installation** (for example PostgreSQL on
port 5433, the default and portfolio Nginx sites, the retired Express site): follow
[EXISTING_SERVER_DEPLOYMENT_GUIDE.md](../EXISTING_SERVER_DEPLOYMENT_GUIDE.md). It has the exact commands.

Nothing deploys automatically. Pushing to `main` runs CI only. The old Vercel and Render configuration files
(which pointed at the Express service) have been removed.

## Layout on the server

| Path | Purpose | Owner / mode |
|---|---|---|
| `/srv/ai-club`, `/srv/ai-club/releases` | application root and release directories | aiclub, 751 |
| `/srv/ai-club/releases/<timestamp>-<sha>` | unpacked releases (5 kept); files owned by root, read-only to the service | root, 755 |
| `/srv/ai-club/current` | symlink to the active release | |
| `/srv/ai-club/storage` | uploaded media (private; never served directly by Nginx) | aiclub, 750 |
| `/srv/ai-club/backups` | database + media backups | aiclub, 750 |
| `/etc/ai-club/production.env` | secrets and settings | root:aiclub, 640 |
| `/var/log/ai-club` | application logs (also in journald) | aiclub, 750 |

## First installation in one command

On a new Ubuntu 24.04 server (with Node.js 22+ installed and this repository cloned). The PostgreSQL port,
database and role are always given explicitly; nothing assumes port 5432.

```bash
git clone https://github.com/Siva9664/AI_CLUB_WEBSITE.git ~/AI_CLUB_WEBSITE && cd ~/AI_CLUB_WEBSITE
sudo env "PATH=$PATH" scripts/install.sh --dry-run --pg-port 5432 --db-name aiclub_assessment_db --db-user aiclub_app \
     --create-db --server-name 192.168.1.10 --tls-cert /etc/ssl/aiclub/fullchain.pem --tls-key /etc/ssl/aiclub/privkey.pem
# the same without --dry-run; add --cutover to start the services and enable the Nginx site at the end
```

`install.sh` runs `setup.sh --prod` (packages that are missing, the `aiclub` user, `/srv/ai-club`, the role and
database with a random password sent to PostgreSQL only as a SCRAM verifier, the restore role, the env file, the
systemd units and the staged Nginx site), the first `deploy.sh`, and creates the first super administrator only
when there is none (it asks for the sign-in ID, email, name and the password, twice and without echo). Running it
again is safe. Going live is `scripts/cutover.sh --approve` (or `--cutover`): it enables and starts the
services, activates the Nginx site with automatic rollback, and checks health.

- **Every boot** (after the cutover): the services start by themselves. `scripts/status.sh`, `scripts/start.sh`,
  `scripts/stop.sh` manage them.
- **Every update**: `sudo env "PATH=$PATH" scripts/deploy.sh --ref origin/main --expect-sha <sha> --execute --confirm-production`
  checks the database target, backs up and restore-tests the database, applies only the new migrations and restarts.

## 1. Prepare the server (once)

```bash
# Node.js 22+ is needed to build the frontend; Ubuntu 24.04 ships Node 18, so install the
# NodeSource 22.x (or 24.x) package first: https://github.com/nodesource/distributions
sudo env "PATH=$PATH" scripts/setup.sh --prod --dry-run --pg-port 5432 --db-name aiclub_assessment_db --db-user aiclub_app --create-db \
     --server-name 192.168.1.10 --http
```

`setup.sh --prod` (see the header of the script for every option) never restarts PostgreSQL, never changes its
settings without `--approve-pg-settings`, never removes another Nginx site and never enables or starts the
services. It sizes the API workers and database pools to the free connections of the cluster (`API_WORKERS`,
`DB_POOL_SIZE`, `DB_MAX_OVERFLOW`) and pins the database the scripts may act on (`EXPECTED_DATABASE_HOST`,
`_PORT`, `_NAME`, `_USER`): deploy, backup, restore and cutover refuse any other database.

### HTTPS and plain HTTP

- **HTTPS (official assessments)**: `--tls-cert FILE --tls-key FILE`. For LAN addresses the certificate must list
  them as IP SANs and be issued by a CA the students' browsers trust (the institution's CA). For a public domain,
  obtain a Let's Encrypt certificate first (for example `certbot certonly --webroot -w /var/www/certbot -d <domain>`
  while the HTTP site is active), then point `--tls-cert`/`--tls-key` at `/etc/letsencrypt/live/<domain>/`.
- **Plain HTTP (temporary private-network testing only)**: `--http`. Only private addresses are accepted and
  `ALLOW_INSECURE_HTTP=true` is written: the API accepts `http://` origins only for private, loopback or `.local`
  addresses and drops the `Secure` cookie flag.

Switching from HTTP to HTTPS later: `sudo env "PATH=$PATH" scripts/migrate-env.sh --tls-cert … --tls-key … --approve`,
then `sudo scripts/nginx-site.sh activate --approve` and `sudo systemctl restart ai-club-api ai-club-worker`.

### Students behind one address (campus NAT)

Nginx limits requests per student (session cookie, or before sign-in the browser) and, as a ceiling, per IP
address (`deploy/nginx/ai-club-ratelimit.conf`). On the campus LAN every device has its own address and
nothing needs to be set. When a whole hall reaches the server through **one** public address (NAT, a proxy),
list that address so its per-address ceiling fits a full hall; otherwise about 4 % of 500 students who sign in
at once are refused:

```bash
echo "203.0.113.7 1;" | sudo tee -a /etc/nginx/snippets/ai-club-campus-networks.conf   # your campus address or range
sudo nginx -t && sudo systemctl reload nginx
```

Only list addresses you control. The per-student limits and the API's own protection against password
guessing (progressive waits per account after failed sign-ins, stricter when one address has many failures)
apply to listed addresses too. `setup.sh` installs this file once and never overwrites it.

### Optional settings in `/etc/ai-club/production.env`

| Variable | Effect |
|---|---|
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM`, `EMAIL_DELIVERY_ENABLED=true` | real email delivery (otherwise emails stay queued as "held") |
| `CHAT_PROVIDER` (`faq`, `openai`, `anthropic`, `gemini`, `local`), `CHAT_MODEL`, the matching `*_API_KEY` / `LOCAL_LLM_URL` | chatbot provider; FAQ fallback when unset |
| `BACKUP_RETAIN_COUNT` | retention for manual/operator backups if enabled; routine backups are **not** scheduled (pre-deploy and pre-restore backups are never pruned) |

Keys go only in this file. Never paste them into chat, tickets or the repository.

## 2. Deploy a release

```bash
cd /opt/ai-club-src
sudo git fetch origin
sudo scripts/deploy.sh --ref origin/main                                   # plan only (dry run)
sudo scripts/deploy.sh --ref origin/main --execute --confirm-production    # deploy
```

Run `deploy.sh` and `rollback.sh` as root: they write into `/srv/ai-club/releases` (owned by `aiclub`) and
restart the units. Release files are unpacked owned by root (`--no-same-owner`) with world-readable modes,
so the `aiclub` service user and Nginx can read the code but cannot change it; `/srv/ai-club` and
`releases/` are `751` (Nginx may pass through, not list), while `storage/` and `backups/` stay `750` and are
never readable by Nginx.

Steps performed: verify the commit is on `origin/main` → `scripts/build.sh` (clean `git archive`, `npm ci`,
production build, locked Python environment check) → **pre-deploy backup** → unpack into a new release
directory → `uv sync --locked --no-dev` → `alembic upgrade head` → atomic switch of `/srv/ai-club/current` →
stop and disable the retired Express unit if present → restart services → `scripts/health.sh` → on failure, automatic **code** rollback to the previous release →
prune old releases.

Schedule deployments outside examination windows.

### Safe migration order

`deploy.sh` always applies database migrations in this order, and changes must be written to fit it:

1. **Backup first.** The pre-deploy backup is taken before anything changes; the deploy stops if it fails.
2. **Migrate while the old code is still running.** `alembic upgrade head` runs from the new release
   *before* `current` is switched, so for a short time the **previous** code runs against the **new**
   schema. Every migration must therefore be backward compatible ("expand"): add tables, nullable columns or
   columns with defaults, and indexes; never rename or drop something the previous release still reads.
3. **Switch the code, restart, health check.** On a failed health check the code is rolled back
   automatically; the schema stays migrated, which is safe because of rule 2.
4. **Remove old structures one release later ("contract").** Dropping or renaming a column or table happens
   in a later release, after no deployed or rollback-candidate release uses it.

Further rules:

- Never run `alembic upgrade` by hand while a deploy is running, and never run two deploys at once.
- Migrations are numbered (`0001` … `0012`) and applied strictly in order; never edit one that has been
  released — add a new one.
- Index builds lock writes to their table while they run. The current tables are small, so this takes well
  under a second; for a table with millions of rows use `CREATE INDEX CONCURRENTLY` in its own migration.
- Rolling back **code** past a migration is safe for expand-only migrations. To undo a migration itself,
  restore the `pre-deploy` backup (see section 4); `alembic downgrade` exists for the newer revisions but
  is meant for development, and the baseline (`0001`) cannot be downgraded.
- Before the first production deploy of a release, run its migrations against a restored copy of the
  production backup (`scripts/restore.sh` creates an isolated scratch database) and check the row counts.

Release 2.0.0 adds migration `0012` (a column with a default on `rate_limit_counters` and foreign-key
indexes): additive only, safe with the previous release running.

### First administrator (new installations)

A new database has no accounts. After the first deployment, create the first super administrator once; the
password is prompted for without echo and is never printed, logged or stored in plain text:

```bash
cd /srv/ai-club/current/backend
sudo -u aiclub env ENV_FILE=/etc/ai-club/production.env .venv/bin/python -m app.cli create-super-admin \
  --member-id ADMIN-01 --email admin@example.org --name "Club Administrator"
```

The command refuses to run when an active super administrator already exists. Further administrators are
created on the **Staff Accounts** page. An existing database keeps its accounts.

### Lost super administrator password

Set a new password for an existing super administrator from the server (no web access needed):

```bash
cd /srv/ai-club/current/backend
sudo -u aiclub env ENV_FILE=/etc/ai-club/production.env .venv/bin/python -m app.cli reset-super-admin-password \
  --member-id ADMIN-01
```

- Both commands first check that the database is at the latest migration. On an empty database, an old
  (pre-Alembic, Express-era) database or one a release behind they stop, name the database and print the fix
  (back up, then `alembic upgrade head`) instead of failing on a missing column. `/api/v1/health/ready` answers
  503 with `"schema": "legacy" | "behind" | "empty"` in the same situations. A database newer than the code
  (after an automatic code rollback) is accepted: migrations are expand-only.
- It acts on the database the API uses: `ONLINE_DATABASE_URL` when set (a hosted PostgreSQL), otherwise
  `DATABASE_URL`. The first line of output names it (`Database: local (…)` or `Database: online (…)`, host
  and database only, never the credentials); press Ctrl+C there if it is the wrong one.
- `--member-id` or `--email` chooses the account; without either, the only super administrator is used (with
  several, the command lists them and asks you to choose). Only accounts holding the super-administrator
  permission can be reset this way; other staff are reset on the Staff Accounts page.
- The new password is asked twice without echo (or read from the first line of standard input with
  `--password-stdin`), must meet the password policy and must differ from the current one. It is stored only
  as a scrypt hash and is never printed or logged.
- Only the password changes: role, permissions, status, name, email and IDs stay as they are (a suspended
  account stays suspended). Every session of the account is signed out, unused password-reset links are
  cancelled, recent failed sign-ins are forgotten, and the reset is recorded in the activity log as
  `staff.password_reset` (source `app.cli reset-super-admin-password`, without the password).

### Rolling back past the Express retirement

Releases older than the Express retirement still expect `ai-club-legacy.service`. Rolling back to one of
them needs that unit re-installed from the old release (`deploy/systemd/ai-club-legacy.service`) and
`LEGACY_API_UPSTREAM` restored; prefer rolling forward instead.

## 3. Operate

```bash
scripts/status.sh                 # unit state + health summary
scripts/health.sh                 # liveness, readiness, website, database, job freshness, disk
scripts/logs.sh api|worker|nginx|all
sudo scripts/restart.sh
```

`ai-club.target` groups the services: `systemctl start|stop ai-club.target`. Units restart automatically on
failure and are sandboxed (`ProtectSystem=strict`, `NoNewPrivileges`, write access only to storage and logs).

## 4. Backups and restore

- Backups are taken **only** when an authorised administrator clicks **Take Backup** on the admin
  Backup and Restore page (full or incremental; see [BACKUP_SYSTEM.md](BACKUP_SYSTEM.md)). There is no
  scheduled backup.
- `scripts/backup.sh` is an operator tool (used by `deploy.sh` for its pre-deploy safety backup): `pg_dump`
  (custom format), per-table row counts, media archive, `SHA256SUMS` and a manifest. It does not change the
  application's backup checkpoint.
- Verify a backup without touching the live database:
  `scripts/restore.sh /srv/ai-club/backups/<backup>` (restores into a scratch database, compares row counts
  with the manifest, drops the scratch database).
- Replace the live database (destructive; stops the services and takes a safety backup first):
  `scripts/restore.sh --target-primary --i-understand-this-replaces-data /srv/ai-club/backups/<backup>`.

Copy backups off the server regularly; a backup on the same disk does not protect against disk loss.

### Encrypted backups

Backups are encrypted with a GPG **public** key, so a copied backup is useless without the private key,
which never needs to be on the server.

1. On a trusted computer (not the server), create the key pair and export the public half:
   ```bash
   gpg --quick-gen-key "SIET AI Club backups" ed25519 cert never
   gpg --quick-add-key <FINGERPRINT> cv25519 encr never
   gpg --armor --export <FINGERPRINT> > backup-public-key.asc
   gpg --armor --export-secret-keys <FINGERPRINT> > backup-secret-key.asc   # keep offline, e.g. two USB drives
   ```
2. Install the public key on the server and require encryption:
   ```bash
   sudo install -m 640 -o root -g aiclub backup-public-key.asc /etc/ai-club/backup-public-key.asc
   # in /etc/ai-club/production.env
   BACKUP_GPG_RECIPIENT_FILE=/etc/ai-club/backup-public-key.asc
   BACKUP_ENCRYPTION=required
   ```
   From then on `db.dump.gpg` and `media.tar.gz.gpg` replace the plaintext files; `SHA256SUMS` covers the
   encrypted files and `manifest.json` records the key fingerprint.
3. Restore checks: without the private key, `scripts/restore.sh` (and **Verify** in the admin Backup page)
   checks the checksums and the encrypted packet structure and reports the restore test as **blocked**
   (exit status 3). To run full isolated restore tests on the server, also install the secret key
   (`BACKUP_GPG_SECRET_KEY_FILE`, mode 600, plus `BACKUP_GPG_PASSPHRASE_FILE` if it has a passphrase) —
   a trade-off: whoever can read that file can decrypt backups.
4. Restoring a backup on another machine: copy the backup directory and run
   `BACKUP_GPG_SECRET_KEY_FILE=backup-secret-key.asc scripts/restore.sh <dir>`.

## 5. Roll back

```bash
sudo scripts/rollback.sh --list
sudo scripts/rollback.sh --to <release>      # switches the code and restarts
```

Rollback changes code only. If the failed release ran database migrations, restore its `pre-deploy` backup.
