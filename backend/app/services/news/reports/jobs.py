"""Scheduled report drafts: daily, weekly and monthly, at each schedule's time in India time (07:00 by default).

One job, ``news.reports``, runs every 10 minutes in the worker's scheduler (the single leader; no second scheduler).
Each tick, for every enabled schedule, it takes the most recent period whose report is due (``periods.due``) and
generates it unless:

* a report for that period already exists (the period's unique index makes this idempotent, also against an
  administrator generating the same period by hand);
* an earlier run found no articles for it (``skipped``), or it already failed ``MAX_FAILURES`` times;
* news collection holds its lease right now (the report then waits for the collection to finish, so the 06:00 research
  run is complete before the 07:00 report; the data cutoff is the end of the period);
* students are taking an examination (``assessment_attempts`` in progress): generation waits up to ``EXAM_GRACE``
  past the due time, then runs anyway (a digest is one bounded query; a narrative waits on the network, not the
  database).

A run missed while the worker was stopped is caught up on the next tick, for the most recent due period of each kind.
The ``reports`` lease in ``news_ingestion_leases`` keeps the scheduled run and the cron endpoint from overlapping.
Drafts are published automatically only for headline-digest schedules with automatic publication switched on.
"""

import logging
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import execute, rows, scalar
from app.services.news import service as news_service
from app.services.news.reports import periods, store
from app.workers.scheduler import every

logger = logging.getLogger("ai_club.news")
TICK_SECONDS = 600
MAX_FAILURES = 3
EXAM_GRACE = timedelta(hours=6)
LEASE_SECONDS = 900


async def active_attempts(db: AsyncSession) -> int:
    return int(await scalar(db, "SELECT count(*) FROM assessment_attempts WHERE status = 'in_progress' AND expires_at > NOW()") or 0)


async def _settled(db: AsyncSession, period: periods.Period) -> str | None:
    """Why the period needs no run now: it has a report, was empty, or failed too often."""
    if await store.period_report(db, period):
        return "exists"
    found = await rows(
        db,
        """SELECT status, count(*) AS count FROM news_report_runs WHERE kind = :kind AND period_start = :start AND period_end = :end
             AND trigger_type = 'scheduler' AND NOT COALESCE((detail->>'preview')::boolean, FALSE) GROUP BY status""",
        {"kind": period.kind, "start": period.start, "end": period.end},
    )
    counts = {row["status"]: int(row["count"]) for row in found}
    if counts.get("skipped"):
        return "empty"
    if counts.get("failed", 0) >= MAX_FAILURES:
        return "failed"
    return None


async def run_due(db: AsyncSession, now: datetime | None = None, trigger: str = "scheduler") -> dict:
    now = now or datetime.now(UTC)
    schedules = await rows(db, "SELECT kind, run_at, method, auto_publish, max_articles FROM news_report_schedules WHERE enabled ORDER BY kind")
    due = []
    for schedule in schedules:
        period = periods.due(schedule["kind"], now, schedule["run_at"])
        if not await _settled(db, period):
            due.append((schedule, period))
    await db.rollback()
    if not due:
        return {"generated": [], "deferred": None}
    if await news_service.collection_running(db):
        await db.rollback()
        return {"generated": [], "deferred": "news collection is running"}
    deferred = None
    if await active_attempts(db):
        # Only reports that have waited less than EXAM_GRACE past their due time wait for the examination to end.
        waiting = [item for item in due if now - periods.due_at(item[1], item[0]["run_at"]) < EXAM_GRACE]
        if waiting:
            deferred = "an examination is in progress"
            due = [item for item in due if item not in waiting]
    await db.rollback()
    if not due:
        return {"generated": [], "deferred": deferred}
    owner = f"reports-{uuid.uuid4()}"
    if not await news_service.reserve(db, "reports", owner, LEASE_SECONDS):
        return {"generated": [], "deferred": "another report run holds the lease"}
    generated = []
    try:
        for schedule, period in due:
            scope = {"categories": [], "category_keys": [], "sources": [], "max_articles": schedule["max_articles"]}
            try:
                result = await store.generate(
                    db, period, scope, schedule["method"], trigger=trigger, actor_id=None, auto_publish=schedule["auto_publish"]
                )
            except Exception as error:  # noqa: BLE001 - recorded in the run; the other kinds still run
                logger.exception("news_report_failed", extra={"kind": period.kind})
                generated.append({"kind": period.kind, "status": "failed", "error": str(error)[:200]})
                continue
            generated.append({"kind": period.kind, "period": periods.label(period), "status": result["status"], "slug": result.get("slug")})
    finally:
        await execute(db, "DELETE FROM news_ingestion_leases WHERE id = 'reports' AND owner = :owner", {"owner": owner})
        await db.commit()
    return {"generated": generated, "deferred": deferred}


@every("news.reports", seconds=TICK_SECONDS)
async def generate_reports(db: AsyncSession) -> dict:
    return await run_due(db)
