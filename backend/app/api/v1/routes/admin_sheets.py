"""Google Sheets status and synchronisation history (backup:run).

Synchronisation only runs as a step of an administrator-triggered backup (see system_backups); there is no
scheduled or stand-alone sync.
"""


from fastapi import APIRouter, Depends, Query

from app.api.deps import require_permission
from app.services.sheets import service

router = APIRouter()
manage = require_permission("backup:run")


@router.get("")
async def sheets_status(_: dict = Depends(manage)) -> dict:
    return await service.status_report()


@router.get("/runs")
async def sheets_runs(page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100), _: dict = Depends(manage)) -> dict:
    return await service.list_runs(page, page_size)


PREFIX = "/admin/backups/sheets"
TAGS = ["admin: backups"]
