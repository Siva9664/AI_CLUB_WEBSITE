"""Single-owner job scheduler.

Run as its own process (``python -m app.workers.run``). A session-level
PostgreSQL advisory lock guarantees at most one active scheduler per database,
so extra workers or a second host simply stand by.

Leadership is checked on every tick against ``pg_locks`` on the lock's own connection. When that connection
is lost (database restart, network interruption, a terminated backend) the server has already released the
lock, so another scheduler may take over at once: this process stops starting jobs immediately, cancels the
jobs it still has running (their transactions roll back) and only then competes for the lock again, with a
growing delay while the database is unreachable. Jobs therefore never run under two leaders at the same time.
"""

import asyncio
import logging
import uuid
from collections.abc import Awaitable, Callable
from contextlib import suppress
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


class LeadershipLost(Exception):
    """The advisory lock is no longer held by this scheduler's connection."""


async def _holds_lock(leader) -> bool:
    held = await leader.execute(
        text(
            """SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND granted AND pid = pg_backend_pid()
                     AND classid = 0 AND objid = CAST(:key AS oid) AND objsubid = 1)"""
        ),
        {"key": LEADER_LOCK},
    )
    return bool(held.scalar())


async def _stop_tasks(tasks: set[asyncio.Task], running: set[str]) -> None:
    for task in list(tasks):
        task.cancel()
    if tasks:
        await asyncio.gather(*tasks, return_exceptions=True)
    tasks.clear()
    running.clear()


async def lead_once(owner: str, tick_seconds: float, standby_seconds: float, takeover_grace_seconds: float | None = None) -> None:
    """Wait for the lock, then run due jobs until leadership or the connection is lost (raises).

    A previous leader notices a lost lock within one tick and then cancels its jobs; a new leader therefore
    waits ``takeover_grace_seconds`` (default three ticks) after acquiring the lock before it starts any job."""
    grace = 3 * tick_seconds if takeover_grace_seconds is None else takeover_grace_seconds
    running: set[str] = set()
    tasks: set[asyncio.Task] = set()
    async with engine.connect() as leader:
        try:
            while True:
                acquired = (await leader.execute(text("SELECT pg_try_advisory_lock(:key)"), {"key": LEADER_LOCK})).scalar()
                await leader.commit()
                if acquired:
                    break
                logger.info("scheduler_standby")
                await asyncio.sleep(standby_seconds)
            await asyncio.sleep(grace)
            if not await _holds_lock(leader):
                raise LeadershipLost("advisory lock lost during the takeover grace period")
            await leader.commit()
            logger.info("scheduler_leader", extra={"jobs": sorted(REGISTRY)})
            while True:
                # Verify leadership before starting anything: the lock lives exactly as long as this session.
                if not await _holds_lock(leader):
                    raise LeadershipLost("advisory lock no longer held")
                await leader.commit()
                now = datetime.now(UTC)
                for job in REGISTRY.values():
                    if job.next_run <= now and job.key not in running:
                        running.add(job.key)
                        job.schedule_next(now)
                        task = asyncio.create_task(run_job(job, owner))
                        tasks.add(task)
                        task.add_done_callback(lambda finished, key=job.key: (running.discard(key), tasks.discard(finished)))
                await asyncio.sleep(tick_seconds)
        finally:
            # Leaving leadership for any reason: nothing of ours may keep running once another scheduler can
            # lead, and the session that held the lock is closed rather than returned to the pool (a pooled
            # session would keep the lock and block every scheduler, this one included).
            await _stop_tasks(tasks, running)
            with suppress(Exception):
                await leader.invalidate()


async def run_forever(
    owner: str = "fastapi-worker",
    tick_seconds: float = 1.0,
    standby_seconds: float = 15.0,
    retry_seconds: float = 2.0,
    max_retry_seconds: float = 60.0,
    takeover_grace_seconds: float | None = None,
) -> None:
    delay = retry_seconds
    while True:
        started = asyncio.get_running_loop().time()
        try:
            await lead_once(owner, tick_seconds, standby_seconds, takeover_grace_seconds)
        except asyncio.CancelledError:
            raise
        except Exception as error:  # noqa: BLE001 - a lost database must never end the scheduler process
            logger.warning("scheduler_connection_lost", extra={"error": f"{type(error).__name__}: {str(error)[:200]}", "retry_in_seconds": delay})
        # A session that lasted a while was healthy: start the back-off again from the beginning.
        if asyncio.get_running_loop().time() - started > max_retry_seconds:
            delay = retry_seconds
        await asyncio.sleep(delay)
        delay = min(delay * 2, max_retry_seconds)
