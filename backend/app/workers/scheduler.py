"""Single-owner job scheduler.

Run as its own process (``python -m app.workers.run``). A session-level
PostgreSQL advisory lock guarantees at most one active scheduler per database,
so extra workers or a second host simply stand by.
"""

import asyncio
import logging
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import SessionFactory, as_json, engine, execute

logger = logging.getLogger("ai_club.jobs")
IST = ZoneInfo("Asia/Kolkata")
LEADER_LOCK = 742918999

JobFunc = Callable[[AsyncSession], Awaitable[dict | None]]


@dataclass
class Job:
    key: str
    func: JobFunc
    every: timedelta | None = None
    daily_at_ist: time | None = None
    next_run: datetime = field(default_factory=lambda: datetime.now(UTC))

    def schedule_next(self, now: datetime) -> None:
        if self.every:
            self.next_run = now + self.every
            return
        assert self.daily_at_ist is not None
        local = now.astimezone(IST)
        candidate = datetime.combine(local.date(), self.daily_at_ist, tzinfo=IST)
        if candidate <= local:
            candidate += timedelta(days=1)
        self.next_run = candidate.astimezone(UTC)


REGISTRY: dict[str, Job] = {}


def every(key: str, seconds: int) -> Callable[[JobFunc], JobFunc]:
    def register(func: JobFunc) -> JobFunc:
        REGISTRY[key] = Job(key=key, func=func, every=timedelta(seconds=seconds))
        return func

    return register


def daily_ist(key: str, hour: int, minute: int = 0) -> Callable[[JobFunc], JobFunc]:
    def register(func: JobFunc) -> JobFunc:
        job = Job(key=key, func=func, daily_at_ist=time(hour, minute))
        job.schedule_next(datetime.now(UTC))
        REGISTRY[key] = job
        return func

    return register


async def run_job(job: Job, owner: str) -> str:
    run_id = str(uuid.uuid4())
    async with SessionFactory() as db:
        await execute(db, "INSERT INTO job_runs (id, job_key, owner) VALUES (:id, :key, :owner)", {"id": run_id, "key": job.key, "owner": owner})
        await db.commit()
    status, detail = "succeeded", {}
    try:
        async with SessionFactory() as db:
            detail = await job.func(db) or {}
            await db.commit()
    except Exception as error:  # noqa: BLE001 - every failure is recorded
        logger.exception("job_failed", extra={"job": job.key})
        status, detail = "failed", {"error": str(error)[:500]}
    async with SessionFactory() as db:
        await execute(
            db,
            """UPDATE job_runs SET status = :status, finished_at = NOW(), detail = CAST(:detail AS jsonb)
                             WHERE id = :id""",
            {"status": status, "detail": as_json(detail), "id": run_id},
        )
        await db.commit()
    return status


async def run_forever(owner: str = "fastapi-worker", tick_seconds: float = 1.0) -> None:
    async with engine.connect() as leader:
        while True:
            acquired = (await leader.execute(text("SELECT pg_try_advisory_lock(:key)"), {"key": LEADER_LOCK})).scalar()
            await leader.commit()
            if acquired:
                break
            logger.info("scheduler_standby")
            await asyncio.sleep(15)
        logger.info("scheduler_leader", extra={"jobs": sorted(REGISTRY)})
        running: set[str] = set()
        tasks: set[asyncio.Task] = set()
        while True:
            now = datetime.now(UTC)
            for job in REGISTRY.values():
                if job.next_run <= now and job.key not in running:
                    running.add(job.key)
                    job.schedule_next(now)
                    task = asyncio.create_task(run_job(job, owner))
                    tasks.add(task)
                    task.add_done_callback(lambda finished, key=job.key: (running.discard(key), tasks.discard(finished)))
            # Keep the leader connection alive so the lock is not lost silently.
            await leader.execute(text("SELECT 1"))
            await leader.commit()
            await asyncio.sleep(tick_seconds)
