"""Manual Sheets sync helpers; no automatic scheduler registration."""

from sqlalchemy.ext.asyncio import AsyncSession

from app.services.sheets import service
from app.services.sheets.config import get_config, is_ready


async def _run(kind: str) -> dict:
    if not is_ready(get_config()):
        return {"skipped": "disabled or not configured"}
    status = await service.run_now(kind)
    return {"status": status or "skipped: another run in progress"}


async def incremental(db: AsyncSession) -> dict:
    return await _run("incremental")


async def reconcile(db: AsyncSession) -> dict:
    return await _run("reconcile")
