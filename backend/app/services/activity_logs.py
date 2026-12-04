from __future__ import annotations

import json
from datetime import date
from typing import Any

from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


async def _has_status_column(session: AsyncSession) -> bool:
    result = await session.execute(
        text("""SELECT EXISTS (
                  SELECT 1 FROM information_schema.columns
                  WHERE table_schema=current_schema() AND table_name='activity_logs' AND column_name='status'
              )""")
    )
    return bool(result.scalar_one())


def _details(value: Any) -> Any:
    if isinstance(value, str):
        try:
            return json.loads(value)
        except json.JSONDecodeError:
            return {}
    return value if value is not None else {}


async def list_activity_logs(
    session: AsyncSession,
    *,
    page: int = 1,
    limit: int = 50,
    search: str | None = None,
    action: str | None = None,
    actor_id: str | None = None,
    module: str | None = None,
    outcome: str | None = None,
    from_date: date | None = None,
    to_date: date | None = None,
) -> dict[str, Any]:
    if from_date and to_date and from_date > to_date:
        raise HTTPException(status_code=400, detail="Enter a valid ordered date range.")
    has_status = await _has_status_column(session)
    if outcome and not has_status:
        raise HTTPException(status_code=400, detail="Status filtering is unavailable until the activity status migration is verified.")

    conditions: list[str] = []
    params: dict[str, Any] = {}
    if search and search.strip():
        params["search"] = f"%{search.strip()}%"
        conditions.append("(a.action ILIKE :search OR u.name ILIKE :search OR a.entity_id ILIKE :search)")
    if action and action.strip():
        params["action"] = action.strip()
        conditions.append("a.action = :action")
    if actor_id and actor_id.strip():
        params["actor_id"] = actor_id.strip()
        conditions.append("a.actor_id = :actor_id")
    if module and module.strip():
        params["module"] = module.strip()
        conditions.append("a.entity_type = :module")
    if outcome:
        params["status"] = outcome
        conditions.append("a.status = :status")
    if from_date:
        params["from_date"] = from_date
        conditions.append("a.created_at >= CAST(:from_date AS date)")
    if to_date:
        params["to_date"] = to_date
        conditions.append("a.created_at < (CAST(:to_date AS date) + INTERVAL '1 day')")
    where = f"WHERE {' AND '.join(conditions)}" if conditions else ""

    count = await session.execute(
        text(f"SELECT count(*) FROM activity_logs a LEFT JOIN users u ON u.id=a.actor_id {where}"),
        params,
    )
    total = int(count.scalar_one())
    page_params = {**params, "limit": limit, "offset": (page - 1) * limit}
    result = await session.execute(
        text(f"""SELECT a.*, u.name AS actor_name FROM activity_logs a
                  LEFT JOIN users u ON u.id=a.actor_id {where}
                  ORDER BY a.created_at DESC, a.id DESC LIMIT :limit OFFSET :offset"""),
        page_params,
    )
    items = []
    for raw in result.mappings().all():
        item = dict(raw)
        item["details"] = _details(item.get("details"))
        item.setdefault("status", "not-recorded")
        items.append(item)
    return {"items": items, "total": total, "page": page, "limit": limit}


async def recent_activity_logs(session: AsyncSession) -> list[dict[str, Any]]:
    has_status = await _has_status_column(session)
    result = await session.execute(
        text("""SELECT a.*, u.name AS actor_name FROM activity_logs a
                  LEFT JOIN users u ON u.id=a.actor_id
                  ORDER BY a.created_at DESC, a.id DESC LIMIT 100""")
    )
    items = []
    for raw in result.mappings().all():
        item = dict(raw)
        item["details"] = _details(item.get("details"))
        if not has_status:
            item["status"] = "not-recorded"
        items.append(item)
    return items
