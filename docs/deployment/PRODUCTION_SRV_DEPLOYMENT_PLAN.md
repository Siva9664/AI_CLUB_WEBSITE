# Production deployment plan: /srv/ai-club on the existing server

Status: **prepared, not executed.** Nothing in this plan has been run against `/srv`, systemd, Nginx or the
production environment file. Steps marked **CHANGES THE SERVER** need a separate approval from the person
responsible for the server, given for this plan and this commit. Do not run them during an examination.

This plan turns [EXISTING_SERVER_DEPLOYMENT_GUIDE.md](../../EXISTING_SERVER_DEPLOYMENT_GUIDE.md) into one
ordered run for the release that includes technology news. Each script it uses is described in its own header
and in [DEPLOYMENT.md](../DEPLOYMENT.md).

## Current state (read-only checks, 2026-12-09)

| Item | State |
|---|---|
| PostgreSQL | cluster `16/main`, port **5433**, online; `aiclub_assessment_db`, role `ai_club_user` |
| Schema | **`0015_news_topics`** (applied 2026-12-09 after a verified backup; the guide's mention of 0014 is out of date) |
| Data to preserve | 2 assessments, 2 question banks (151 questions), 2 submitted attempts, 31 answers, 790 news articles (777 published, 13 waiting for review), 3 user accounts (one is the suspended synthetic test student `NEWS-CHECK-001`) |
| Running now (development) | uvicorn `127.0.0.1:8000` and the scheduler worker (`python -m app.workers.run`, leader lock held), both from this checkout as `techpark-9`; Vite dev `127.0.0.1:5174`; Vite preview **`0.0.0.0:5175`** |
| `/srv/ai-club` | exists, owned by `techpark-9`; `storage/` has empty sub-folders, `backups/` is empty; no `releases/` or `current` yet |
| Development media | `STORAGE_ROOT=./server/data/local-storage`: 91 files, 408 KiB |
| systemd | `ai-club.service` (retired Express) enabled but inactive; `ai-club-tunnel.service` and `ai-club-deploy.timer` present, inactive; no `ai-club-api` or `ai-club-worker` unit yet |
| Nginx | active on port 80; sites `ai-club` (retired), `default` (the only `default_server`), `portfolio` |
| Capacity | 24 CPUs, 31 GiB RAM, 343 GiB free on `/` |

## Go / no-go before starting

- No assessment window open or scheduled during the change (check the admin assessments page; the plan stops
  the development API for a few seconds during the cutover).
- CI is green for the exact commit to deploy. Record it once and use it everywhere:
  ```bash
  cd /home/techpark-9/AI_CLUB_WEBSITE && git fetch origin && SHA="$(git rev-parse origin/main)" && echo "$SHA"
  gh run list --branch main --commit "$SHA" --limit 1      # must show: completed success
  export PATH="/usr/lib/postgresql/16/bin:$PATH"
  ```
- A second person is available to confirm the go-live checks on a LAN client.
- Rollback owner and window agreed (section 9).

## 1. Preflight (read-only)

```bash
sudo env "PATH=$PATH" scripts/preflight.sh --pg-port 5433 --db-name aiclub_assessment_db --db-user ai_club_user \
     --env .env.development --server-name 192.168.76.17 --server-name 10.10.16.197 --retire-site ai-club
```

Go on only with no FAIL. Expected WARNs: the development processes on 8000 (they are stopped by the cutover) and
the retired `ai-club` site.

## 2. Database backup and isolated restore verification

```bash
scripts/backup.sh --label pre-production-${SHA:0:12} --verify-restore
```

The output must include "Isolated restore check PASSED" and "Row counts match". The isolated check restores into
a scratch database `aiclub_restore_check_<time>` and drops it; it never touches the application database. Write
down the backup directory. Keep this backup until the release has run for at least a week.

For an independent check of the same backup (also read-only towards the application database):

```bash
scripts/restore.sh --isolated <backup-directory>
```

## 3. Production environment file (**CHANGES THE SERVER**: writes `/etc/ai-club/production.env`)

```bash
sudo scripts/migrate-env.sh --source .env.development --db-host 127.0.0.1 --db-port 5433 \
     --db-name aiclub_assessment_db --db-user ai_club_user \
     --server-name 192.168.76.17 --server-name 10.10.16.197 --http --dry-run
# review the report (key names only, no values), then the same command with --approve instead of --dry-run
```

The result points `STORAGE_ROOT` at `/srv/ai-club/storage` and keeps the database credentials. It is written
`root:aiclub 0640`; any earlier file is kept under `/etc/ai-club/backup/` (0600). Plain HTTP is accepted for the
private LAN addresses only; for official assessments use `--tls-cert`/`--tls-key` instead of `--http`.

## 4. Installation (**CHANGES THE SERVER**, but the site does not go live)

```bash
sudo env "PATH=$PATH" scripts/install.sh --dry-run \
     --pg-port 5433 --db-name aiclub_assessment_db --db-user ai_club_user --reuse-existing-db --create-restore-role \
     --env-from /etc/ai-club/production.env \
     --server-name 192.168.76.17 --server-name 10.10.16.197 --http --expect-sha "${SHA}"
# then the same without --dry-run
```

This installs missing packages (never PostgreSQL), the `aiclub` user and `/srv/ai-club` permissions, creates the
least-privilege `aiclub_restore` role (LOGIN, CREATEDB only), sizes the API to the free PostgreSQL connections,
installs `ai-club-api`, `ai-club-worker` and `ai-club.target` (not enabled), stages the Nginx site (not enabled)
and deploys `${SHA}` to `/srv/ai-club/releases/…` with its own pre-deploy backup and isolated restore check.
`alembic upgrade head` applies **`0016_news_reports`** (code from 2026-12-09 onwards): five new, empty report tables and
the Quantum Computing and Technology Startups categories (skipped if a category with that key or name exists). It
changes no existing row, takes well under a second, and runs after the deploy's own verified backup. No service
starts. **This is a schema change to the live database and needs its own approval**. If it is not approved, deploy
`231c94f` (the last commit at `0015_news_topics`, before the reports work).

## 5. Storage migration (**CHANGES THE SERVER**: copies files into `/srv/ai-club/storage`)

The development media stays where it is, untouched, as the fallback. Copy it without deleting or overwriting
anything at the destination:

```bash
SRC=/home/techpark-9/AI_CLUB_WEBSITE/server/data/local-storage
sudo rsync -a --ignore-existing --chown=aiclub:aiclub "$SRC"/ /srv/ai-club/storage/
sudo find /srv/ai-club/storage -type d -exec chmod 750 {} + ; sudo find /srv/ai-club/storage -type f -exec chmod 640 {} +
# verify: the same files with the same content
( cd "$SRC" && find . -type f -print0 | sort -z | xargs -0 sha256sum ) > /tmp/storage-src.sha256
sudo sh -c 'cd /srv/ai-club/storage && find . -type f -print0 | sort -z | xargs -0 sha256sum' > /tmp/storage-dst.sha256
diff /tmp/storage-src.sha256 /tmp/storage-dst.sha256 && echo "storage identical (91 files expected)"
```

Repeat the same `rsync` (with `--ignore-existing`) **immediately after the cutover** (step 7) to pick up any file
uploaded in the minutes in between; it never overwrites a file the production API has already written.

## 6. Cutover plan (read-only)

```bash
sudo env "PATH=$PATH" scripts/cutover.sh --dry-run --retire-site ai-club
```

Check the plan lists **both** development processes of this checkout as `api` and `worker` (the uvicorn on
8000 and `python -m app.workers.run`): two scheduler workers must never run at once. If the worker is not listed,
stop: the news scheduler would otherwise run twice (the database leader lock would still keep only one active,
but the plan must be explicit).

## 7. Cutover (**CHANGES THE SERVER**: goes live)

```bash
sudo env "PATH=$PATH" scripts/cutover.sh --approve --retire-site ai-club
```

In order: verified `pre-cutover` backup with isolated restore; stop the development API and worker; disable the
retired Express unit (only if it really runs `/opt/ai-club`; its files stay); enable and start `ai-club.target`,
`ai-club-api`, `ai-club-worker`; wait for readiness and **exactly one scheduler leader**; activate the Nginx site
(snapshot, `nginx -t`, reload, Host-header check, automatic restore on failure); full health check. Any failure
undoes the steps already done in reverse order and reports what was restored.

Then: the catch-up `rsync` from step 5, and stop the Vite preview on `0.0.0.0:5175` (it serves a development build
to the LAN and is not part of production).

## 8. Verification after go-live

```bash
scripts/health.sh                                    # API, website through Nginx, database, disk, job freshness
systemctl status ai-club-api ai-club-worker --no-pager
journalctl -u ai-club-worker --since "-10 min" | grep scheduler_leader
```

| Check | Expected |
|---|---|
| `curl -s http://192.168.76.17/api/v1/health/ready` from a LAN client | `{"status":"ready","database":"available"}` |
| `http://192.168.76.17/news` and `http://10.10.16.197/news` | articles, category chips with counts, Trending with at most 2 per publisher and at most 1 event |
| `/student/news` with a student account | the same articles; signed out, `/api/v1/student/news` answers 401 |
| Admin › Content › News overview | scheduler "running", leader true, no failing sources, next daily run 06:00 IST |
| Scheduler | exactly one row in `pg_locks` for the leader key; a `news.incremental` row in `job_runs` within 30 minutes; `news.collect` at 06:00 IST the next morning |
| Archiving | `archive_days` 90 in the overview; nothing archived until articles are 90 days old |
| Technology reports | `/news/reports` loads (empty until a report is published); Admin › News › Scheduling lists daily, weekly and monthly at 07:00 IST and the narrative option marked "falls back to the digest: no provider" unless `NEWS_REPORT_PROVIDER` is set; the next morning a `news.reports` run creates the previous day's draft (Admin › News › Reports), nothing is published automatically |
| Sitemap and robots | `curl -s http://192.168.76.17/sitemap.xml` lists the public pages and published reports; `/robots.txt` disallows `/admin`, `/student` and `/api/` |
| Assessments | row counts equal the pre-cutover backup manifest (assessments, banks, questions, attempts, answers, users); a teacher opens the reports of both assessments; a test student (synthetic, suspended again afterwards) opens the dashboard |
| Media | an existing gallery or profile image loads through the site |

Read-only row-count check against the manifest of the pre-cutover backup (`B` is the directory the cutover
printed). Both lists must be identical:

```bash
B=/srv/ai-club/backups/<pre-cutover-directory>
T="assessments assessment_banks assessment_bank_questions assessment_questions assessment_attempts assessment_answers users"
for t in $T; do grep -P "^$t\t" "$B/row-counts.tsv"; done
for t in $T; do printf '%s\t' "$t"; sudo -u postgres psql -p 5433 -d aiclub_assessment_db -XAtc \
  "SET default_transaction_read_only = on; SELECT count(*) FROM $t"; done
```

## 9. Rollback procedures

Choose the smallest one that fixes the problem. None of them deletes data.

| Problem | Action |
|---|---|
| Cutover failed part-way | nothing to do: `cutover.sh` already restored the previous state and printed what it restored |
| Live, but must return to the development setup | `sudo env "PATH=$PATH" scripts/cutover.sh --rollback --approve`: stops the production units, re-enables what was running before, restores the Nginx snapshot |
| Only the Nginx site is wrong | `sudo scripts/nginx-site.sh rollback` (puts back the files of the last activation and reloads) |
| The new code is wrong, data fine | `sudo scripts/rollback.sh --list`, then `sudo scripts/rollback.sh --to <release> --yes` (code only; the database keeps its schema) |
| Data damaged (explicit decision by the server owner only) | `sudo scripts/restore.sh --target-primary --i-understand-this-replaces-data <backup-directory>`: takes a safety backup first and stops the services; everything written after the backup is lost |
| Media | the development copy in `server/data/local-storage` is never modified by this plan; production writes go to `/srv/ai-club/storage` only |

Migrations `0015_news_topics` and `0016_news_reports` only add categories and new tables; they do not need to be
reversed for a code rollback (older code ignores the report tables). The Nginx locations for `/sitemap.xml` and
`/robots.txt` are part of `deploy/nginx/ai-club-common.conf` and roll back with the Nginx snapshot.

## 10. What this plan does not change

PostgreSQL settings or restarts, firewall rules, the `default` and `portfolio` Nginx sites, Docker, MySQL, Ollama,
the portfolio app on port 3000, `ai-club-tunnel.service`, `ai-club-deploy.timer`, the old databases (`aiclub_db`,
`ai_club_production`) and other applications' databases.

## Known limitations at the time of writing

- GDELT discovery answers 429 to this server's address and stays disabled; Hacker News discovery is used.
- Feed categorisation is keyword based: a few stories land in a neighbouring category (for example a smartphone
  market report under Semiconductors and VLSI). Administrators can move an article from the review screen.
- Plain HTTP is acceptable on the private LAN addresses only; use HTTPS for official assessments.
- `max_connections=100` is shared with the other applications; the API is sized to the free connections.
  Raising it needs a PostgreSQL restart and a maintenance window (not part of this plan).
