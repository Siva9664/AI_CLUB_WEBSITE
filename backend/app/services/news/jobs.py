"""Scheduled news collection: daily at 06:00 Asia/Kolkata (IST) and incrementally every 30 minutes.

The scheduler process holds a leader lock, and ``collect`` additionally takes the ``collection`` lease in
``news_ingestion_leases`` so a manual admin run, the cron endpoint and the scheduled runs can never overlap.
The incremental run fetches only sources whose own polling interval has elapsed; both runs archive articles
older than NEWS_ARCHIVE_DAYS (90).
"""

import asyncio

from sqlalchemy.ext.asyncio import AsyncSession

from app.services.news import illustrations, service
from app.workers.scheduler import daily_ist, every


def _summary(result: dict) -> dict:
    return {
        "run_id": result["id"],
        "status": result["status"],
        "mode": result.get("mode"),
        "inserted": sum(item.get("inserted", 0) for item in result.get("results", [])),
        "archived": result.get("archived", 0),
    }


@daily_ist("news.collect", 6, 0)
async def collect_news(db: AsyncSession, wait_seconds: float = 15, tries: int = 20) -> dict:
    # An incremental run may hold the lease at 06:00; the daily run waits for it (up to 5 minutes) instead of
    # being skipped.
    for _ in range(tries):
        running = await service.collection_running(db)
        await db.rollback()  # no transaction stays open while waiting
        if not running:
            break
        await asyncio.sleep(wait_seconds)
    return _summary(await service.collect(db, trigger="scheduler", mode="daily", time_budget=240))


@every("news.incremental", seconds=service.INCREMENTAL_SECONDS)
async def collect_news_incrementally(db: AsyncSession) -> dict:
    return _summary(await service.collect(db, trigger="scheduler", mode="incremental"))


@every("news.illustrations", seconds=300)
async def illustrate_news(db: AsyncSession) -> dict:
    """AI illustrations for new articles without a publisher image (off unless a provider and model are configured).
    Separate from collection, so a slow image provider never delays an article's publication."""
    result = await illustrations.run(db)
    removed = await illustrations.remove_unused_files(db)
    return {
        "status": result["status"],
        "ready": sum(1 for item in result["results"] if item["status"] == "ready"),
        "failed": sum(1 for item in result["results"] if item["status"] == "failed"),
        "files_removed": removed,
    }
