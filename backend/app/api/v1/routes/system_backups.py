"""Administrator-triggered backups (backup:run): Take Backup (full or incremental), history, retry, restore tests.

There is no scheduled backup. Restore tests only ever use a scratch database; nothing here can write to the
live database except the run bookkeeping.
"""

import asyncio
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_permission
from app.core.audit import audit
from app.core.database import get_session, one, rows, scalar
from app.services.backup import runner, verify
from app.services.backup.config import backup_root, encryption_required, get_config, recipient_file, secret_key_file
from app.services.sheets import service as sheets

router = APIRouter()
run_backups = require_permission("backup:run")

RUN_COLUMNS = """id::text AS id, kind, requested_kind, status, step, requested_by, started_at, finished_at,
                 parent_id::text AS parent_id, full_base_id::text AS full_base_id, counts, size_bytes, encrypted,
                 error, note, verify_status, verify_detail, verified_at, sync_sheets, full_resync,
                 retry_of::text AS retry_of, sheets_status, sheets_error, sheets_run_id"""


class TakeBackup(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["full", "incremental"]
    sync_sheets: bool = True
    full_resync: bool = False


async def _run(db: AsyncSession, run_id: str) -> dict:
    run = await one(db, f"SELECT {RUN_COLUMNS} FROM backup_runs WHERE id::text = :id", {"id": run_id})
    if run is None:
        raise HTTPException(404, "Backup run not found")
    return run


@router.get("")
async def overview(_: dict = Depends(run_backups), db: AsyncSession = Depends(get_session)) -> dict:
    checkpoint = await one(db, """SELECT last_successful_run_id::text AS run_id, last_success_at FROM backup_checkpoint WHERE id = 1""")
    running = await one(db, f"SELECT {RUN_COLUMNS} FROM backup_runs WHERE status = 'running' ORDER BY started_at DESC LIMIT 1")
    last = await one(db, f"SELECT {RUN_COLUMNS} FROM backup_runs WHERE id::text = :id", {"id": (checkpoint or {}).get("run_id")})
    pending = await asyncio.to_thread(runner.pending_changes)
    cfg = get_config()
    return {
        "last_success_at": checkpoint["last_success_at"] if checkpoint else None,
        "last_backup": last,
        "running": running,
        "pending": pending,
        "directory": str(runner.runs_root()),
        "encryption": {"enabled": recipient_file() is not None, "required": encryption_required()},
        "restore_test": {"available": bool((cfg.restore_admin_url or "").strip()),
                         "can_decrypt": secret_key_file() is not None},
        "sheets": await sheets.status_report(),
        "storage_root": str(backup_root()),
    }


@router.get("/runs")
async def list_runs(page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100),
                    status: Literal["running", "succeeded", "failed"] | None = None,
                    _: dict = Depends(run_backups), db: AsyncSession = Depends(get_session)) -> dict:
    where = "WHERE status = :status" if status else ""
    params = {"status": status, "l": page_size, "o": (page - 1) * page_size}
    total = await scalar(db, f"SELECT count(*) FROM backup_runs {where}", params)
    items = await rows(db, f"SELECT {RUN_COLUMNS} FROM backup_runs {where} ORDER BY started_at DESC LIMIT :l OFFSET :o", params)
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.get("/runs/{run_id}")
async def get_run(run_id: str, _: dict = Depends(run_backups), db: AsyncSession = Depends(get_session)) -> dict:
    return {"run": await _run(db, run_id)}


async def _start(db: AsyncSession, actor: dict, kind: str, sync_sheets: bool, full_resync: bool, retry_of: str | None = None) -> dict:
    try:
        run_id = await runner.start(actor["id"], kind, sync_sheets=sync_sheets, full_resync=full_resync, retry_of=retry_of)
    except runner.Busy:
        raise HTTPException(409, "A backup is already running") from None
    return {"run": await _run(db, run_id)}


@router.post("", status_code=202)
async def take_backup(body: TakeBackup, actor: dict = Depends(run_backups), db: AsyncSession = Depends(get_session)) -> dict:
    await audit(db, actor["id"], "backup.requested", "backup_run", None,
                {"kind": body.kind, "sync_sheets": body.sync_sheets, "full_resync": body.full_resync})
    await db.commit()
    return await _start(db, actor, body.kind, body.sync_sheets, body.full_resync)


@router.post("/runs/{run_id}/retry", status_code=202)
async def retry(run_id: str, actor: dict = Depends(run_backups), db: AsyncSession = Depends(get_session)) -> dict:
    failed = await _run(db, run_id)
    if failed["status"] != "failed":
        raise HTTPException(409, "Only a failed backup can be retried")
    await audit(db, actor["id"], "backup.retry_requested", "backup_run", run_id, {"kind": failed["requested_kind"]})
    await db.commit()
    return await _start(db, actor, failed["requested_kind"], failed["sync_sheets"], failed["full_resync"], retry_of=run_id)


@router.post("/runs/{run_id}/sheets/retry", status_code=202)
async def retry_sheets(run_id: str, actor: dict = Depends(run_backups), db: AsyncSession = Depends(get_session)) -> dict:
    run = await _run(db, run_id)
    if run["status"] != "succeeded" or run["sheets_status"] not in ("failed", "skipped"):
        raise HTTPException(409, "Only a failed or skipped Sheets step of a successful backup can be retried")
    await audit(db, actor["id"], "backup.sheets_retry_requested", "backup_run", run_id, {})
    await db.commit()
    await runner.retry_sheets(run_id)
    return {"run": run}


@router.post("/runs/{run_id}/verify", status_code=202)
async def verify_run(run_id: str, actor: dict = Depends(run_backups), db: AsyncSession = Depends(get_session)) -> dict:
    await _run(db, run_id)
    await audit(db, actor["id"], "backup.restore_test_requested", "backup_run", run_id, {"mode": "isolated"})
    await db.commit()
    try:
        await verify.start(run_id, actor["id"])
    except verify.VerifyBusy as error:
        raise HTTPException(409, str(error)) from None
    return {"run": await _run(db, run_id)}


PREFIX = "/admin/backups"
TAGS = ["admin: backups"]
