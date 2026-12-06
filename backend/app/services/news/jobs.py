"""Scheduled news collection: daily at 06:00 Asia/Kolkata (IST).

The scheduler process holds a leader lock, and ``collect`` additionally takes
the ``collection`` lease in ``news_ingestion_leases`` so a manual admin run and
the scheduled run can never overlap.
"""

from sqlalchemy.ext.asyncio import AsyncSession

from app.services.news import service
from app.workers.scheduler import daily_ist


@daily_ist("news.collect", 6, 0)
async def collect_news(db: AsyncSession) -> dict:
    result = await service.collect(db, trigger="scheduler")
    return {"run_id": result["id"], "status": result["status"],
            "inserted": sum(item.get("inserted", 0) for item in result.get("results", []))}
