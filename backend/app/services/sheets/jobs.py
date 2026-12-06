"""Scheduled Sheets sync: incremental every 5 minutes, full reconcile at 03:00 IST."""

from sqlalchemy.ext.asyncio import AsyncSession

from app.services.sheets import service
from app.services.sheets.config import get_config, is_ready
from app.workers.scheduler import daily_ist, every


async def _run(kind: str) -> dict:
    if not is_ready(get_config()):
        return {"skipped": "disabled or not configured"}
    status = await service.run_now(kind)
    return {"status": status or "skipped: another run in progress"}


@every("sheets.incremental", 300)
async def incremental(db: AsyncSession) -> dict:
    return await _run("incremental")


@daily_ist("sheets.reconcile", 3, 0)
async def reconcile(db: AsyncSession) -> dict:
    return await _run("reconcile")
