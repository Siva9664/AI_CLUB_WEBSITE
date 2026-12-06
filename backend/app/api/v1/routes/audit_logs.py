"""Audit log search and export (audit:read)."""

from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import NO_STORE, require_permission
from app.core.audit import audit
from app.core.database import get_session
from app.services.system import audit_logs
from app.services.system.common import PageParams, date_range, page_params, paged, table_download

router = APIRouter()
read = require_permission("audit:read")
EXPORT_HEADERS = ["Time (UTC)", "Status", "Action", "Entity type", "Entity ID", "Actor", "Actor member ID", "Actor ID", "Details"]


def audit_filters(
    q: str | None = Query(None, max_length=100),
    actor_id: str | None = Query(None, max_length=64),
    action: str | None = Query(None, max_length=100),
    entity_type: str | None = Query(None, max_length=60),
    entity_id: str | None = Query(None, max_length=200),
    status: Literal["success", "failure", "blocked"] | None = None,
    date_from: date | None = Query(None, alias="from"),
    date_to: date | None = Query(None, alias="to"),
) -> dict:
    start, end = date_range(date_from, date_to)
    return {
        "q": q,
        "actor_id": actor_id,
        "action": action,
        "entity_type": entity_type,
        "entity_id": entity_id,
        "status": status,
        "start": start,
        "end": end,
    }


@router.get("")
async def search(
    response: Response,
    params: PageParams = Depends(page_params),
    filters: dict = Depends(audit_filters),
    sort: Literal["created_at", "action", "actor", "entity_type", "status"] = "created_at",
    order: Literal["asc", "desc"] = "desc",
    _: dict = Depends(read),
    db: AsyncSession = Depends(get_session),
) -> dict:
    response.headers.update(NO_STORE)
    items, total = await audit_logs.search(db, params, filters, sort, order)
    return paged(items, total, params)


@router.get("/facets")
async def facets(_: dict = Depends(read), db: AsyncSession = Depends(get_session)) -> dict:
    return await audit_logs.facets(db)


@router.get("/export")
async def export(
    format: Literal["csv", "xlsx"] = "csv",
    filters: dict = Depends(audit_filters),
    actor: dict = Depends(read),
    db: AsyncSession = Depends(get_session),
) -> Response:
    import json

    items = await audit_logs.export_rows(db, filters)
    await audit(
        db,
        actor["id"],
        "audit.exported",
        "audit-log",
        None,
        {"format": format, "count": len(items), "filters": {k: str(v) for k, v in filters.items() if v}},
    )
    await db.commit()
    rows = [
        [
            item["created_at"],
            item["status"],
            item["action"],
            item["entity_type"],
            item["entity_id"] or "",
            item["actor_name"] or "",
            item["actor_member_id"] or "",
            item["actor_id"] or "",
            json.dumps(item["details"], sort_keys=True, default=str),
        ]
        for item in items
    ]
    return table_download(format, "audit-log", "Audit log", EXPORT_HEADERS, rows)


PREFIX = "/admin/audit-logs"
TAGS = ["admin: audit"]
