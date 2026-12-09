"""Scheduler trigger for hosts without a worker process (Vercel Cron, or any external scheduler).

``GET /api/v1/internal/cron/news/daily`` and ``.../incremental`` run the same collection as the worker's jobs.
They exist only when ``NEWS_CRON_SECRET`` (or ``CRON_SECRET``, the name Vercel uses) is set, and require
``Authorization: Bearer <secret>`` (compared in constant time). Vercel Cron sends exactly that header and uses
GET. The collection lease still prevents overlap with the worker or a manual refresh, per-source polling
intervals still apply, and at most 60 calls an hour are accepted.
"""

import hmac
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import NO_STORE
from app.core import ratelimit
from app.core.config import settings
from app.core.database import get_session
from app.services.news import service
from app.services.news.reports import jobs as report_jobs

router = APIRouter()
PREFIX = "/internal/cron"
TAGS = ["internal"]


def _authorised(header: str | None) -> None:
    secret = settings.news_cron_secret
    if not secret:
        raise HTTPException(status_code=404, detail="Not found.")
    expected = f"Bearer {secret}".encode()
    if not header or not hmac.compare_digest(header.encode(), expected):
        raise HTTPException(status_code=401, detail="Missing or invalid scheduler credentials.", headers={"WWW-Authenticate": "Bearer"})


@router.get("/news/reports", include_in_schema=False)
async def cron_reports(response: Response, authorization: str | None = Header(None), db: AsyncSession = Depends(get_session)) -> dict:
    """Generate the report drafts that are due (the same work as the worker's ``news.reports`` job)."""
    _authorised(authorization)
    response.headers.update(NO_STORE)
    await ratelimit.enforce(db, ratelimit.bucket_key("news-cron-reports"), 12, 3600, "Too many scheduler calls this hour.")
    await db.commit()
    return await report_jobs.run_due(db, trigger="scheduler")


@router.get("/news/{mode}", include_in_schema=False)
async def cron_news(
    mode: Literal["daily", "incremental"],
    response: Response,
    authorization: str | None = Header(None),
    db: AsyncSession = Depends(get_session),
) -> dict:
    _authorised(authorization)
    response.headers.update(NO_STORE)
    await ratelimit.enforce(db, ratelimit.bucket_key("news-cron"), 60, 3600, "Too many scheduler calls this hour.")
    await db.commit()
    # Serverless functions have a time limit: fetch for at most 35 s and download images for at most 15 s more.
    result = await service.collect(db, trigger="cron", mode=mode, time_budget=35, image_budget=15)
    return {
        "run_id": result["id"],
        "mode": result.get("mode"),
        "status": result["status"],
        "reason": result.get("reason"),
        "inserted": sum(item.get("inserted", 0) for item in result.get("results", [])),
        "failed_sources": sum(1 for item in result.get("results", []) if item.get("status") == "failed"),
        "archived": result.get("archived", 0),
    }
