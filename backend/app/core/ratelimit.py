"""PostgreSQL-backed fixed-window rate limiting for sensitive operations.

Counters live in the database so limits hold across every API worker. Bulk
GET traffic is limited at Nginx instead; this is for login, password reset,
access-code entry and other sensitive writes.
"""

import hashlib

from fastapi import HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import execute, one, scalar


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def bucket_key(*parts: str) -> str:
    return hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()


async def current_count(db: AsyncSession, bucket: str, window_seconds: int) -> int:
    value = await scalar(
        db,
        """SELECT count FROM rate_limit_counters
           WHERE bucket = :bucket
             AND window_start = to_timestamp(floor(extract(epoch FROM NOW()) / :window) * :window)""",
        {"bucket": bucket, "window": window_seconds},
    )
    return int(value or 0)


async def state(db: AsyncSession, bucket: str, window_seconds: int) -> tuple[int, float]:
    """Hits in the current window and seconds since the latest one (0 hits: infinity)."""
    row = await one(
        db,
        """SELECT count, extract(epoch FROM NOW() - updated_at)::float8 AS age FROM rate_limit_counters
           WHERE bucket = :bucket
             AND window_start = to_timestamp(floor(extract(epoch FROM NOW()) / :window) * :window)""",
        {"bucket": bucket, "window": window_seconds},
    )
    return (int(row["count"]), float(row["age"])) if row else (0, float("inf"))


async def clear(db: AsyncSession, *buckets: str) -> int:
    return await execute(db, "DELETE FROM rate_limit_counters WHERE bucket = ANY(:buckets)", {"buckets": list(buckets)})


async def hit(db: AsyncSession, bucket: str, window_seconds: int) -> int:
    """Increment a bucket in its own short transaction and return the new count."""
    value = await scalar(
        db,
        """INSERT INTO rate_limit_counters (bucket, window_start, count)
           VALUES (:bucket, to_timestamp(floor(extract(epoch FROM NOW()) / :window) * :window), 1)
           ON CONFLICT (bucket, window_start) DO UPDATE SET count = rate_limit_counters.count + 1, updated_at = NOW()
           RETURNING count""",
        {"bucket": bucket, "window": window_seconds},
    )
    return int(value or 0)


async def enforce(db: AsyncSession, bucket: str, limit: int, window_seconds: int, message: str) -> None:
    count = await hit(db, bucket, window_seconds)
    await db.commit()
    if count > limit:
        raise HTTPException(status_code=429, detail=message, headers={"Retry-After": str(window_seconds), "X-Error-Code": "RATE_LIMITED"})


async def purge_expired(db: AsyncSession) -> int:
    return await execute(db, "DELETE FROM rate_limit_counters WHERE window_start < NOW() - INTERVAL '2 days'")
