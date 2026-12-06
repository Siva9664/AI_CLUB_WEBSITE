"""Controlled user recovery from a members-sheet backup (backup:recover). Every action is audited."""

from fastapi import APIRouter, Depends, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel, ConfigDict, ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_permission
from app.core.audit import audit
from app.core.database import SessionFactory, get_session
from app.services.sheets import recovery, service
from app.services.sheets.client import SheetsError
from app.services.sheets.config import get_config, is_ready
from app.services.system.common import fail

router = APIRouter()
manage = require_permission("backup:recover")
NO_STORE = {"Cache-Control": "no-store"}


class SheetSource(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: str


class ApplyInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    preview_id: str
    user_ids: list[str]
    confirm: bool = False


@router.post("/preview")
async def preview(request: Request, response: Response, actor: dict = Depends(manage),
                  db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    if request.headers.get("content-type", "").startswith("multipart/"):
        form = await request.form()
        upload = form.get("file")
        if not isinstance(upload, UploadFile) and not hasattr(upload, "read"):
            raise fail(400, "Attach the members export as the file field.", "BAD_FILE")
        content = await upload.read(recovery.MAX_FILE_BYTES + 1)
        records = recovery.table_to_records(recovery.parse_table(upload.filename or "", content))
        source = "file"
    else:
        try:
            body = SheetSource.model_validate(await request.json())
        except (ValidationError, ValueError):
            raise fail(400, 'Send a members file, or {"source": "sheet"}.', "BAD_REQUEST") from None
        if body.source != "sheet":
            raise fail(400, 'source must be "sheet".', "BAD_REQUEST")
        cfg = get_config()
        if not is_ready(cfg):
            raise HTTPException(400, "Google Sheets sync is disabled or not configured")
        try:
            table = await service._client(cfg).read(cfg.worksheet_students)  # noqa: SLF001
        except SheetsError as exc:
            raise fail(502, str(exc), "SHEETS_UNAVAILABLE") from None
        records = recovery.table_to_records(table)
        source = "sheet"
    result = await recovery.build_preview(db, actor["id"], source, records)
    await db.commit()
    return result


@router.post("/apply")
async def apply(body: ApplyInput, response: Response, actor: dict = Depends(manage),
                db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    if body.confirm is not True:
        raise fail(400, "Confirmation is required to apply a recovery.", "CONFIRMATION_REQUIRED")
    try:
        found = await recovery.load_preview(db, body.preview_id, actor["id"])
        result = await recovery.apply_selected(db, actor["id"], found, body.user_ids)
        await db.commit()
    except Exception as exc:
        await db.rollback()
        status = exc.status_code if isinstance(exc, HTTPException) else 500
        async with SessionFactory() as audit_db:
            await audit(audit_db, actor["id"], "recovery.apply_failed", "user_recovery", body.preview_id,
                        {"status": status}, status="failure")
            await audit_db.commit()
        raise
    return result


PREFIX = "/admin/backups/recovery"
TAGS = ["admin: backups"]
