"""Scheduled assessment work (loaded by the worker: ``app.services.*.jobs``)."""

from sqlalchemy.ext.asyncio import AsyncSession

from app.services.assessments import attempts
from app.workers.scheduler import every


@every("assessments.expire_attempts", seconds=15)
async def expire_attempts(db: AsyncSession) -> dict:
    """Finalize attempts whose server deadline has passed, grading their saved answers."""
    total = 0
    while True:
        finalized = await attempts.settle_due(db, limit=200)
        total += finalized
        if finalized < 200:
            break
    return {"finalized": total}
