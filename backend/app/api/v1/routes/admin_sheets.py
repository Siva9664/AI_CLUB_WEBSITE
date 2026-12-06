"""Google Sheets backup status and manual sync (backup:manage)."""

from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_permission
from app.core.audit import audit
from app.core.database import get_session
from app.services.sheets import service
from app.services.sheets.config import get_config, is_ready

router = APIRouter()
manage = require_permission("backup:manage")


class SyncInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["incremental", "reconcile"]


@router.get("")
async def sheets_status(_: dict = Depends(manage)) -> dict:
    return await service.status_report()


@router.post("/sync", status_code=202)
async def trigger_sync(body: SyncInput, background: BackgroundTasks, actor: dict = Depends(manage),
                       db: AsyncSession = Depends(get_session)) -> dict:
    if not is_ready(get_config()):
        raise HTTPException(400, "Google Sheets sync is disabled or not configured")
    handle = await service.begin_run(body.kind)
    if handle is None:
        raise HTTPException(409, "A Sheets sync is already running")
    try:
        await audit(db, actor["id"], "sheets.sync_requested", "sheets_sync", handle.run_id, {"kind": body.kind})
        await db.commit()
    finally:
        background.add_task(service.execute_run, handle)
    return {"run_id": handle.run_id}


@router.get("/runs")
async def sheets_runs(page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100), _: dict = Depends(manage)) -> dict:
    return await service.list_runs(page, page_size)


PREFIX = "/admin/backups/sheets"
TAGS = ["admin: backups"]
