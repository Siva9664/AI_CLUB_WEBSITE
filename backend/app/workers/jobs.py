"""Core scheduled jobs. Domain modules register their own jobs with the same decorators."""

from sqlalchemy.ext.asyncio import AsyncSession

from app.core import ratelimit
from app.core.database import execute
from app.services import email
from app.workers.scheduler import every


@every("email.deliver", seconds=30)
async def deliver_email(db: AsyncSession) -> dict:
    return await email.deliver_due(db)


@every("sessions.cleanup", seconds=3600)
async def cleanup_sessions(db: AsyncSession) -> dict:
    removed = await execute(db, "DELETE FROM sessions WHERE expires_at <= NOW()")
    tokens = await execute(db, "DELETE FROM password_reset_tokens WHERE expires_at < NOW() - INTERVAL '7 days'")
    return {"sessions": removed, "reset_tokens": tokens}


@every("ratelimit.purge", seconds=3600)
async def purge_rate_limits(db: AsyncSession) -> dict:
    return {"purged": await ratelimit.purge_expired(db)}


@every("jobs.history.trim", seconds=86400)
async def trim_job_history(db: AsyncSession) -> dict:
    return {"removed": await execute(db, "DELETE FROM job_runs WHERE started_at < NOW() - INTERVAL '60 days'")}
