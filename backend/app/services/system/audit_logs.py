"""Audit log search and export over ``activity_logs``."""

from datetime import datetime

from app.core.database import Executor, from_json, rows, scalar
from app.services.system.common import PageParams, iso, like_pattern

EXPORT_LIMIT = 50000
SELECT = """SELECT a.id, a.actor_id, a.action, a.entity_type, a.entity_id, a.details, a.status, a.created_at,
       u.name AS actor_name, u.member_id AS actor_member_id
FROM activity_logs a LEFT JOIN users u ON u.id = a.actor_id"""


def build_filters(
    *,
    q: str | None = None,
    actor_id: str | None = None,
    action: str | None = None,
    entity_type: str | None = None,
    entity_id: str | None = None,
    status: str | None = None,
    start: datetime | None = None,
    end: datetime | None = None,
) -> tuple[str, dict]:
    where, values = [], {}
    if q:
        where.append("(a.action ILIKE :q OR a.entity_id ILIKE :q OR u.name ILIKE :q OR u.member_id ILIKE :q)")
        values["q"] = like_pattern(q)
    if actor_id:
        where.append("a.actor_id = :actor_id")
        values["actor_id"] = actor_id
    if action:
        if action.endswith(".*"):
            where.append("a.action LIKE :action_prefix")
            values["action_prefix"] = action[:-1].replace("%", "\\%").replace("_", "\\_") + "%"
        else:
            where.append("a.action = :action")
            values["action"] = action
    if entity_type:
        where.append("a.entity_type = :entity_type")
        values["entity_type"] = entity_type
    if entity_id:
        where.append("a.entity_id = :entity_id")
        values["entity_id"] = entity_id
    if status:
        where.append("a.status = :status")
        values["status"] = status
    if start:
        where.append("a.created_at >= :start")
        values["start"] = start
    if end:
        where.append("a.created_at < :end")
        values["end"] = end
    return (" WHERE " + " AND ".join(where)) if where else "", values


def dto(row: dict) -> dict:
    return {
        "id": row["id"],
        "actor_id": row["actor_id"],
        "actor_name": row["actor_name"],
        "actor_member_id": row["actor_member_id"],
        "action": row["action"],
        "entity_type": row["entity_type"],
        "entity_id": row["entity_id"],
        "details": from_json(row["details"], {}) or {},
        "status": row["status"],
        "created_at": iso(row["created_at"]),
    }


SORTS = {"created_at": "a.created_at", "action": "a.action", "actor": "lower(u.name)", "entity_type": "a.entity_type", "status": "a.status"}


async def search(db: Executor, params: PageParams, filters: dict, sort: str = "created_at", order: str = "desc") -> tuple[list[dict], int]:
    clause, values = build_filters(**filters)
    direction = "ASC" if order == "asc" else "DESC"
    total = await scalar(db, f"SELECT count(*) FROM activity_logs a LEFT JOIN users u ON u.id = a.actor_id{clause}", values)
    found = await rows(
        db,
        f"{SELECT}{clause} ORDER BY {SORTS.get(sort, SORTS['created_at'])} {direction} NULLS LAST, a.created_at DESC, a.id DESC "
        "LIMIT :limit OFFSET :offset",
        {**values, "limit": params.page_size, "offset": params.offset},
    )
    return [dto(row) for row in found], int(total or 0)


async def export_rows(db: Executor, filters: dict) -> list[dict]:
    clause, values = build_filters(**filters)
    found = await rows(db, f"{SELECT}{clause} ORDER BY a.created_at DESC, a.id DESC LIMIT :limit", {**values, "limit": EXPORT_LIMIT})
    return [dto(row) for row in found]


async def facets(db: Executor) -> dict:
    actions = await rows(db, "SELECT action, count(*)::int AS count FROM activity_logs GROUP BY action ORDER BY action")
    entities = await rows(db, "SELECT entity_type, count(*)::int AS count FROM activity_logs GROUP BY entity_type ORDER BY entity_type")
    return {"actions": actions, "entity_types": entities, "statuses": ["success", "failure", "blocked"]}
