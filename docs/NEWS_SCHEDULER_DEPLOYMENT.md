# News collection scheduler — FastAPI worker

**Current target: 06:00 Asia/Kolkata (IST), once daily.**

The active scheduler lives in `backend/app/workers/run.py` and imports
`backend/app/services/news/jobs.py`, where `@daily_ist("news.collect", 6, 0)`
registers the collection job. The worker is started with
`uv --directory backend run python -m app.workers.run` and
`JOBS_OWNER=fastapi`. Its PostgreSQL advisory leader lock prevents two
copies of this worker from running jobs against the same database.
The news service has a separate collection lease so admin-triggered and
scheduled collection do not overlap.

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
