"""The administrator's news overview and the "approve all eligible" action.

``overview`` answers the questions an administrator asks first: how many articles are published, waiting, rejected or
archived; when research last succeeded and when it runs next; whether the scheduler is alive; and which sources are
failing. ``eligible`` lists the articles waiting for review that an administrator may publish in one step, and
``approve_eligible`` publishes exactly the list the administrator confirmed (it refuses if the list changed meanwhile).
"""

from datetime import UTC, datetime, timedelta

from fastapi import HTTPException

from app.core.audit import audit
from app.core.config import settings
from app.core.database import Executor, one, rows, scalar
from app.services.news import admin, catalog, discovery
from app.services.news import jobs as _jobs  # noqa: F401 - registers news.collect (06:00 IST) in REGISTRY
from app.services.news.service import INCREMENTAL_SECONDS
from app.workers.scheduler import IST, LEADER_LOCK, REGISTRY

DAILY_JOB = "news.collect"  # registered by importing ``jobs`` (06:00 IST)
INCREMENTAL_JOB = "news.incremental"
MAX_ELIGIBLE = 500
# The incremental job runs every 30 minutes; one missed run is tolerated before the scheduler counts as late.
LATE_AFTER = timedelta(seconds=2 * INCREMENTAL_SECONDS + 300)


def next_daily(now: datetime) -> datetime:
    """The next 06:00 India time after ``now`` (the daily research run)."""
    local = now.astimezone(IST)
    candidate = datetime.combine(local.date(), REGISTRY[DAILY_JOB].daily_at_ist, tzinfo=IST)
    if candidate <= local:
        candidate += timedelta(days=1)
    return candidate.astimezone(UTC)


async def _scheduler(db: Executor, now: datetime) -> dict:
    leader = bool(
        await scalar(
            db,
            "SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND granted AND classid = 0 AND objid = :key AND objsubid = 1)",
            {"key": LEADER_LOCK},
        )
    )
    jobs = {
        row["job_key"]: row
        for row in await rows(
            db,
            """SELECT DISTINCT ON (job_key) job_key, status, started_at, finished_at FROM job_runs
               WHERE job_key IN (:daily, :incremental) ORDER BY job_key, started_at DESC""",
            {"daily": DAILY_JOB, "incremental": INCREMENTAL_JOB},
        )
    }
    last_incremental = jobs.get(INCREMENTAL_JOB)
    if not leader:
        state = "stopped"
    elif last_incremental and now - last_incremental["started_at"] > LATE_AFTER:
        state = "late"
    else:
        state = "running"
    next_incremental = last_incremental["started_at"] + timedelta(seconds=INCREMENTAL_SECONDS) if last_incremental else None
    if next_incremental and next_incremental < now:
        next_incremental = now if leader else None
    return {
        "state": state,
        "leader": leader,
        "last_daily": _job_view(jobs.get(DAILY_JOB)),
        "last_incremental": _job_view(last_incremental),
        "next_daily_at": next_daily(now),
        "next_incremental_at": next_incremental,
    }


def _job_view(row: dict | None) -> dict | None:
    return {"status": row["status"], "started_at": row["started_at"], "finished_at": row["finished_at"]} if row else None


async def overview(db: Executor, now: datetime | None = None) -> dict:
    now = now or datetime.now(UTC)
    counts = await one(
        db,
        """SELECT
             count(*) FILTER (WHERE c.status = 'published' AND n.approval = 'approved' AND NOT n.archived) AS published,
             count(*) FILTER (WHERE n.approval = 'pending' AND NOT n.archived) AS pending,
             count(*) FILTER (WHERE n.approval = 'rejected') AS rejected,
             count(*) FILTER (WHERE n.archived) AS archived,
             count(*) FILTER (WHERE c.status <> 'published' AND n.approval = 'approved' AND NOT n.archived) AS unpublished,
             count(*) AS total
           FROM news_details n JOIN content_entries c ON c.id = n.content_id WHERE c.page_key = 'news'""",
    )
    # A run "succeeded" only when at least one source was actually fetched; runs with nothing due are not research.
    last_success = await one(
        db,
        """SELECT id, mode, finished_at FROM news_ingestion_runs
           WHERE status IN ('success', 'partial') AND jsonb_typeof(results) = 'array'
             AND EXISTS (SELECT 1 FROM jsonb_array_elements(results) r WHERE r->>'status' = 'success')
           ORDER BY finished_at DESC NULLS LAST LIMIT 1""",
    )
    last_run = await one(
        db, "SELECT id, mode, trigger_type, status, started_at, finished_at FROM news_ingestion_runs ORDER BY started_at DESC LIMIT 1"
    )
    sources = await rows(
        db,
        """SELECT id, name, enabled, is_custom, consecutive_failures, last_success_at, last_failure_at, last_error
           FROM news_sources WHERE enabled ORDER BY id""",
    )
    failing = [
        {
            "id": row["id"],
            "name": row["name"] or (catalog.source(row["id"]) or {}).get("name") or row["id"],
            "consecutive_failures": int(row["consecutive_failures"]),
            "last_failure_at": row["last_failure_at"],
            "last_success_at": row["last_success_at"],
            "last_error": row["last_error"],
        }
        for row in sources
        if int(row["consecutive_failures"] or 0) > 0
    ]
    return {
        "counts": {key: int(value or 0) for key, value in dict(counts or {}).items()},
        "last_successful_research_at": last_success["finished_at"] if last_success else None,
        "last_run": dict(last_run) if last_run else None,
        "scheduler": await _scheduler(db, now),
        "sources": {"enabled": len(sources), "available": len(catalog.APPROVED_IDS), "failing": failing},
        "archive_days": settings.news_archive_days,
    }


async def _blocked(db: Executor) -> set[str]:
    found = await rows(db, "SELECT domain FROM news_discovery_domains WHERE list = 'block'")
    return {row["domain"] for row in found}


async def eligible(db: Executor) -> list[dict]:
    """Articles waiting for review that may be published together: not archived, inside the archive window, from an
    enabled reviewed source, and not from a blocked publisher (blocked after they were queued)."""
    found = await rows(
        db,
        """SELECT n.content_id AS id, c.title, n.publisher, n.source_id, n.canonical_url
           FROM news_details n
           JOIN content_entries c ON c.id = n.content_id AND c.page_key = 'news'
           JOIN news_sources s ON s.id = n.source_id AND s.enabled
           WHERE n.approval = 'pending' AND NOT n.archived AND n.canonical_url LIKE 'https://%'
             AND COALESCE(n.published_at, c.published_at, c.created_at) > NOW() - make_interval(days => :days)
           ORDER BY n.collected_at, n.content_id
           LIMIT :limit""",
        {"days": settings.news_archive_days, "limit": MAX_ELIGIBLE},
    )
    blocked = await _blocked(db)
    result = []
    for row in found:
        if not (row["source_id"] and (catalog.approved(row["source_id"]) or await _custom(db, row["source_id"]))):
            continue
        domain = row["publisher"] or discovery.publisher_of(row["canonical_url"])
        if discovery.listed(domain, discovery.BLOCKLIST) or discovery.listed(domain, blocked):
            continue
        result.append({"id": row["id"], "title": row["title"], "publisher": domain})
    return result


async def _custom(db: Executor, source_id: str) -> bool:
    return bool(await scalar(db, "SELECT 1 FROM news_sources WHERE id = :id AND is_custom", {"id": source_id}))


async def approve_eligible(db: Executor, actor: dict, ids: list[str]) -> dict:
    """Publish exactly the confirmed articles. If the eligible list changed since the administrator looked (another
    administrator acted, a domain was blocked, a run added articles), nothing is changed and 409 asks them to look again."""
    current = [item["id"] for item in await eligible(db)]
    if sorted(current) != sorted(dict.fromkeys(ids)):
        raise HTTPException(
            status_code=409,
            detail="The articles waiting for review changed. Review the list again before approving.",
            headers={"X-Error-Code": "ELIGIBLE_CHANGED"},
        )
    for entry_id in current:
        await admin.moderate(db, actor, entry_id, "approve")  # each approval is audit-logged and versioned
    await audit(db, actor["id"], "news.approve_eligible", "news", None, {"approved": len(current), "ids": current[:200]})
    return {"approved": len(current), "ids": current}
