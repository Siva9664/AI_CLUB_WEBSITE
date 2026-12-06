"""Scheduled community maintenance."""

from sqlalchemy.ext.asyncio import AsyncSession

from app.services.community import media
from app.workers.scheduler import every


@every("community.staged_media.cleanup", seconds=900)
async def cleanup_staged_media(db: AsyncSession) -> dict:
    return await media.cleanup_expired(db)
