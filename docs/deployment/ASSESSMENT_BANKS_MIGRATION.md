# Migration 0018: per-bank assessment allocations — apply and roll back

Applies to the LAN deployment (`.env.development`, PostgreSQL on `127.0.0.1:5433`, database `aiclub_assessment_db`)
and to any other installation. Migrations `0016_news_reports` and `0017_news_illustrations` are applied in the same
`alembic upgrade head` when the database is still at `0015_news_topics`.

## What changes

- `assessments`: new `bank_allocation` (`pooled` by default, every existing assessment) and `bank_plan` (JSONB, the
  per-bank allocation frozen at publication; required for published `per_bank` assessments).
- `assessment_source_banks`: new per-bank columns (`difficulty_mode`, `easy_count`, `medium_count`, `hard_count`,
  `question_count`, `created_at`, `updated_at`) with a check constraint, and a unique index on
  `(assessment_id, position)`.
- Nothing is rewritten: existing assessments, attempts, served questions, answers and marks are untouched, and pooled
  assessments behave exactly as before.

## Before applying

1. Confirm the target: `psql "$DATABASE_URL" -XAtc "select current_database(), inet_server_port(), version_num from alembic_version"`.
2. Confirm no attempt is running and no assessment is open:
   `select count(*) from assessment_attempts where status = 'in_progress'` must be 0. If it is not, wait until the
   assessments finish; do not interrupt them.
3. Back up: `ENV_FILE=.env.development scripts/backup.sh --label pre-0018-multibank`, then
   `sha256sum -c SHA256SUMS` in the backup directory. Backups live in `server/data/backups/` (ignored by Git).
4. Rehearse on a copy: restore `db.dump` into a scratch database on the test cluster
   (`pg_restore --no-owner --no-privileges -d <scratch-url> db.dump`), run `alembic upgrade head` against it and
   compare the counts of assessments, attempts, attempt questions, answers, students and the sum of obtained marks
   with the live database. Drop the scratch database afterwards.

## Apply

```bash
cd backend
ENV_FILE=../.env.development uv run alembic upgrade head
ENV_FILE=../.env.development uv run alembic current   # 0018_assessment_bank_allocations (head)
```

Then rebuild the frontend and restart the backend, worker and frontend preview. On the LAN preview deployment use
`scripts/lan-redeploy.sh` (a dry run that checks for running attempts and lists the processes it will restart), then
`scripts/lan-redeploy.sh --yes`: it builds into `frontend/.dist-next` while the live site keeps serving
`frontend/dist`, backs up and migrates only if migrations are pending, stops only the AI Club backend, worker and
preview, swaps the builds (the previous one is kept as `frontend/.dist-prev`), restarts with the same commands and
checks readiness, the API proxy and the new build. If the new frontend does not come up it puts the previous build
back. Browser tests (`scripts/dev/e2e.sh --dist`) build into their own directory and never touch `frontend/dist`.

Applied to the LAN deployment on 2026-12-10 (0015 → 0018) after a backup and a rehearsal on a restored copy; all
counts and the sum of obtained marks were unchanged and the three existing assessments became `pooled`.

## Roll back

- **Code only** (schema stays at 0018): check out the previous commit and restart. The previous code ignores the new
  columns; pooled assessments keep working. Per-bank assessments created in the meantime would be treated as pooled by
  the old code, so do not roll back code while per-bank assessments are open.
- **Schema**: `uv run alembic downgrade 0017_news_illustrations` removes only what 0018 added. It refuses to run
  while any `per_bank` assessment exists, because downgrading would silently change those assessments' question
  counts. In that case restore the pre-migration backup instead.
- **Frontend only**: stop the preview, move `frontend/.dist-prev` back to `frontend/dist`, start the preview.
- **Full restore** (last resort, replaces data written since the backup): stop the services, then
  `scripts/restore.sh --target-primary --i-understand-this-replaces-data server/data/backups/<pre-0018 backup>`
  (it takes a safety backup first), and restart.
