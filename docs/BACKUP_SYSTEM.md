# Backup and restore

Backups are taken **only when an authorised administrator clicks Take Backup** on the admin
**Backup/Restore** page. Nothing is scheduled. Backups are written to local disk, optionally encrypted, and
every run is recorded in PostgreSQL.

## Full and incremental backups

| Type | Contents |
|---|---|
| **Full** | `pg_dump` (custom format) of the whole database taken from an exported snapshot, plus an archive of every uploaded file under `STORAGE_ROOT` |
| **Incremental** | Only the records **added, changed or deleted** since the last successful backup, one JSON-lines file per table (`upsert` with the full row, or `delete` with the primary key), plus the uploaded files referenced by new or changed file records |

The first backup is always full, even if incremental was requested. A full backup is also taken instead of
an incremental one when the database schema changed since the last full backup (a migration ran) or when
the full backup the chain depends on is missing. The run records the reason in its note.

### How changes are tracked

Migration `0008_backup_change_tracking` installs a row trigger on every application table. Each insert,
update, delete or truncate appends the table name, the primary key and the operation to
`backup_change_log`, together with the transaction id. Volatile tables (sessions, rate-limit counters, job
runs, the email queue) and the backup/Sheets bookkeeping tables are excluded. A table added by a later
migration is covered by calling `SELECT backup_track_table('new_table')` in that migration; the dashboard
shows a **change tracking gap** warning for any table that is not covered.

### The checkpoint

`backup_checkpoint` holds the last successful run, the highest change-log id it covered and the snapshot's
`xmin`. An incremental backup reads every change after that point (including transactions that were still
in flight when the previous snapshot was taken, so nothing committed late is missed) from a single
repeatable-read snapshot.

The checkpoint is advanced **in the same transaction** that marks the run succeeded, and only after every
file has been written, encrypted, checksummed and flushed to disk. A failed or interrupted run never moves
it, and its partial directory is removed, so the next incremental backup still contains everything since
the last good one. Change-log entries are pruned only once a successful backup has covered them.

Only one backup runs at a time across all API workers (PostgreSQL advisory lock). If the server stops in
the middle of a run, the run is marked *Interrupted* the next time someone takes a backup.

## What is on disk

```
<BACKUP_DIRECTORY>/runs/aiclub-<UTC timestamp>-<full|incremental>-<run id prefix>/
  manifest.json            kind, parent run, change range, schema version, per-table row counts,
                           SHA-256 and size of every file, key fingerprint
  db.dump(.gpg)            full backups
  media.tar.gz(.gpg)       full: all uploaded files; incremental: changed files only
  tables/<table>.jsonl(.gpg)   incremental backups
```

The SHA-256 of `manifest.json` itself is stored on the run, so a replaced manifest is detected.

`BACKUP_DIRECTORY` may be any local path (absolute, or relative to the repository). Defaults:
`/srv/ai-club/backups` in production, `~/aiclub-backups` in development. On Windows use a path such as
`D:\aiclub-backups`.

## Encryption

Set `BACKUP_GPG_RECIPIENT_FILE` to an exported GPG **public** key. Every file is then encrypted before the
manifest is written and the plaintext is deleted; a copied backup is useless without the private key, which
does not need to be on the server. `BACKUP_ENCRYPTION=required` makes a backup fail (without touching the
checkpoint) when no key is configured. Key creation is described in [DEPLOYMENT.md](DEPLOYMENT.md#encrypted-backups).

## Restore tests (isolated)

**Test restore** on a successful run restores its whole chain (the full backup and each incremental backup
after it, in order) into a **new scratch database**, then compares the row count of every table with the
manifest of the run being tested, checks that the media archives open and hold the expected number of
files, and drops the scratch database. The live database is never touched.

| Result | Meaning |
|---|---|
| **passed** | the chain restored and every table's row count matched |
| **failed** | a checksum did not match, a file is missing, the restore failed or counts differ (the reason is shown) |
| **blocked** | file integrity was verified, but a restore could not be attempted on this server: `RESTORE_ADMIN_URL` is not set, or the backups are encrypted and `BACKUP_GPG_SECRET_KEY_FILE` is not available |

`RESTORE_ADMIN_URL` is a connection URL for a role that may create databases (`setup.sh --prod` creates
`aiclub_restore` with `LOGIN CREATEDB` only). Applying incrementals inserts parents before children and
deletes children before parents, so foreign keys stay valid without superuser rights.

Restoring over the live database is an operator task on the server (`scripts/restore.sh
--target-primary`), never a button in the web interface.

## Google Sheets step

When **Also update Google Sheets** is ticked (the default), a successful database backup is followed by a
Sheets synchronisation: the first one sends every member, later ones send only changed members (the
transactional outbox, migration `0010_sheets_outbox`). **Rebuild the spreadsheet in full** forces a complete
rewrite. The Sheets result is recorded on the run; a Sheets failure never fails the backup, never moves the
backup checkpoint and leaves the outbox entries pending, so **Retry Sheets** (or the next backup) sends them.
See [GOOGLE_SHEETS_SYNC.md](GOOGLE_SHEETS_SYNC.md).

## Permissions and audit

| Permission | Allows |
|---|---|
| `backup:run` | the Backup/Restore page, Take Backup, retry, restore tests, Sheets status and history |
| `backup:recover` | controlled account recovery from a members spreadsheet (preview, then apply selected rows) |
| `backup:manage` | legacy key; grants both of the above |

Super administrators have all of them; the super administrator grants them to other administrators on the
Roles page. Requests, starts, successes, failures, retries and restore tests are written to the audit log.

## API (`/api/v1/admin/backups`)

| Method and path | Purpose |
|---|---|
| `GET /` | last successful backup, pending changes (new/modified/deleted per table), running run, encryption and restore-test availability, Sheets status |
| `POST /` `{"kind": "full"\|"incremental", "sync_sheets": true, "full_resync": false}` | Take Backup → 202 with the run; 409 when a backup is already running |
| `GET /runs?page=&page_size=&status=` | history |
| `GET /runs/{id}` | one run (progress step, counts, size, encryption, Sheets status, restore-test result) |
| `POST /runs/{id}/retry` | retry a failed run with the same options |
| `POST /runs/{id}/sheets/retry` | re-run only the Sheets step of a successful run |
| `POST /runs/{id}/verify` | isolated restore test of the run's chain |
| `GET /sheets`, `GET /sheets/runs` | Sheets status and history (each run links to its backup) |
| `POST /recovery/preview`, `POST /recovery/apply` | account recovery (`backup:recover`) |

## Operator tools

`scripts/backup.sh` and `scripts/restore.sh` remain for operators (for example the pre-deploy safety backup
taken by `scripts/deploy.sh`). They do not change the application's backup checkpoint.

## Tests

`backend/tests/operations/test_ops_backups.py` and `backend/tests/sheets/test_backup_step.py` cover: first
incremental becomes full; incremental captures exactly the added, changed and deleted rows; nothing changed
→ empty incremental; a failure (simulated before sealing) leaves the checkpoint and removes the partial
directory, and retry succeeds; one backup at a time; interrupted runs; a full + two incrementals chain
restored in a scratch database with matching counts and the scratch database removed; tampered file →
failed; no restore role → blocked; encrypted chain blocked without the secret key and passing with it;
`BACKUP_ENCRYPTION=required` without a key fails safely; Sheets step skipped, succeeded, failed without
failing the backup, and retried.
