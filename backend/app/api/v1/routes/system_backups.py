"""Backups and isolated restore checks (backup:manage). Never restores into the primary database."""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_permission
from app.core.audit import audit
from app.core.database import get_session, rows
from app.services.system import backups

router = APIRouter()
manage = require_permission("backup:manage")


class BackupInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str = Field(default="manual", pattern=r"^[a-z0-9-]{1,40}$")


@router.get("")
async def list_backups(_: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    runs = await rows(db, """SELECT * FROM job_runs WHERE job_key IN ('backup.create', 'backup.verify')
                             ORDER BY started_at DESC LIMIT 20""")
    items = backups.list_backups()
    return {"directory": str(backups.backup_root()), "items": items, "total": len(items), "runs": [backups.run_dto(r) for r in runs]}


@router.post("", status_code=202)
async def create_backup(body: BackupInput, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    await audit(db, actor["id"], "backup.requested", "backup", None, {"label": body.label})
    run_id = await backups.create(db, body.label)
    return {"run": await backups.get_run(db, run_id)}


@router.post("/{name}/verify", status_code=202)
async def verify_backup(name: str, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    backups.resolve(name)
    await audit(db, actor["id"], "backup.restore_check_requested", "backup", name, {"mode": "isolated"})
    run_id = await backups.verify(db, name)
    return {"run": await backups.get_run(db, run_id)}


@router.get("/runs/{run_id}")
async def backup_run(run_id: str, _: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    return {"run": await backups.get_run(db, run_id)}


PREFIX = "/admin/backups"
TAGS = ["admin: backups"]
