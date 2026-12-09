# News collection scheduler — FastAPI worker

**Current target: a full run at 06:00 Asia/Kolkata (IST) every day, and an incremental run every 30 minutes.**

The active scheduler lives in `backend/app/workers/run.py` and imports `backend/app/services/news/jobs.py`:

| Job | Registration | What it does |
|---|---|---|
| `news.collect` | `@daily_ist("news.collect", 6, 0)` | `mode="daily"`: every enabled source whose polling interval is at most 24 hours is fetched even if its interval has not elapsed; sources with longer intervals keep them. If an incremental run holds the lease at 06:00, the daily run waits for it (up to 5 minutes). |
| `news.incremental` | `@every("news.incremental", seconds=1800)` | `mode="incremental"`: only sources whose own polling interval (`intervalHours`, 1–168 h) has elapsed are fetched. |
| `news.reports` | `@every("news.reports", seconds=600)` (in `services/news/reports/jobs.py`) | Generates the technology report drafts that are due: daily 07:00 IST (previous day), weekly Monday 07:00 (previous week), monthly on the 1st at 07:00 (previous month), as configured in `news_report_schedules`. Waits while a collection runs or an examination is in progress (up to 6 h), holds the `reports` lease, and never creates a second report for a period. See [NEWS_REPORTS.md](NEWS_REPORTS.md#scheduling). |

Both runs archive published articles older than `NEWS_ARCHIVE_DAYS` (default 90; nothing is deleted). The worker is
started with `uv --directory backend run python -m app.workers.run` and `JOBS_OWNER=fastapi`: on Ubuntu by
`ai-club-worker.service`, on Windows by the `AIClub-worker` scheduled task (`scripts/windows/run-service.ps1 -Service
worker`). Its PostgreSQL advisory leader lock prevents two copies of this worker from running jobs against the same
database. The news service has a separate collection lease (`news_ingestion_leases`) so administrator refreshes, the
cron endpoint and scheduled collection never overlap.

**Hosted PostgreSQL:** the leader lock is a session-level advisory lock, which a transaction-pooling proxy (PgBouncer,
Supavisor, Neon `-pooler` hosts) does not keep. Point the worker at the direct (non-pooler) connection string. The
collection lease is an ordinary row and works through any pooler.

**Hosts without a worker (Vercel):** see [deployment/VERCEL.md](deployment/VERCEL.md#scheduled-news-collection-on-vercel):
`GET /api/v1/internal/cron/news/daily`, `/incremental` and `/reports`, protected by `NEWS_CRON_SECRET` (`CRON_SECRET`).

This document **supersedes** the legacy Express/Railway instructions that
used `server/scripts/collect-news.js` and the optional
`ai-club-news-collect.timer` at 05:00. Do not enable those old timers while
the FastAPI scheduler is active; doing so could schedule duplicate collection.
The files may still exist for migration/rollback compatibility.

## Pre-deployment inspection (no changes to live services)

```bash
# Confirm the configured job and the single worker's environment.
grep -R 'daily_ist("news.collect"' backend/app/services/news/jobs.py
systemctl cat ai-club-worker.service
systemctl list-timers --all | grep -E 'ai-club-news-collect|ai-club-backup' || true
```

Before cutover, an authorized operator should confirm the existing worker is
running exactly once, `JOBS_OWNER=fastapi`, and the legacy news timer is not
enabled. If an old timer is present, disable it deliberately under the standard
deployment change approval, rather than silently changing live configuration.

## Functional verification

- News sources must first be reviewed and enabled by an authorized administrator.
- The daily trigger must be verified against `Asia/Kolkata` including the
  UTC offset and next-day rollover.
- Verify `news_ingestion_runs`, job audit history, attribution and public
  publishing behavior after an actual run.
- A source outage or unauthorized collection must be visible as a failure,
  without interrupting exams or sign-in.
- Run manual collection through the secured admin News screen when needed.

The matching schedule test is
`backend/tests/content/test_content_news.py::test_daily_schedule_is_0600_ist`.
A successful local lint/build does not prove that an actual Ubuntu service or
scheduled collection is functioning. Deployment changes are manual.
