"""Scheduled jobs for announcements (registered with the single-owner scheduler)."""

from sqlalchemy.ext.asyncio import AsyncSession

from app.services.notifications import announcements
from app.workers.scheduler import every


@every("announcements.publish_due", seconds=60)
async def publish_scheduled_announcements(db: AsyncSession) -> dict:
    return await announcements.publish_due(db)
