"""Per-user notification inbox over the legacy ``notification_events`` /
``notification_reads`` tables. Visibility rule (unchanged from Express): an
event is visible to a user when it is addressed to them or is a broadcast
(no recipient), and they are not its actor."""

from app.core.database import Executor, execute, one, rows, scalar
from app.services.system.common import PageParams, iso

VISIBLE = "(n.recipient_id IS NULL OR n.recipient_id = :uid) AND n.actor_id IS DISTINCT FROM :uid"


def notification_dto(row: dict) -> dict:
    return {
        "id": row["id"],
        "type": row["type"],
        "category": "announcement" if row.get("dispatch_kind") == "announcement" else row["type"],
        "title": row["title"],
        "body": row["body"],
        "link": row["link"],
        "actor_name": row.get("actor_name"),
        "created_at": iso(row["created_at"]),
        "read": row["read_at"] is not None,
        "read_at": iso(row["read_at"]),
    }


async def list_inbox(db: Executor, user_id: str, params: PageParams, unread_only: bool) -> tuple[list[dict], int, int]:
    unread_filter = " AND r.event_id IS NULL" if unread_only else ""
    found = await rows(
        db,
        f"""SELECT n.id, n.type, n.title, n.body, n.link, n.created_at, r.read_at, u.name AS actor_name, d.kind AS dispatch_kind
            FROM notification_events n
            LEFT JOIN notification_reads r ON r.event_id = n.id AND r.user_id = :uid
            LEFT JOIN users u ON u.id = n.actor_id
            LEFT JOIN notification_dispatches d ON d.id = n.dispatch_id
            WHERE {VISIBLE}{unread_filter}
            ORDER BY n.created_at DESC, n.id DESC LIMIT :limit OFFSET :offset""",
        {"uid": user_id, "limit": params.page_size, "offset": params.offset},
    )
    counts = await one(
        db,
        f"""SELECT count(*)::int AS total, count(*) FILTER (WHERE r.event_id IS NULL)::int AS unread
            FROM notification_events n LEFT JOIN notification_reads r ON r.event_id = n.id AND r.user_id = :uid
            WHERE {VISIBLE}""",
        {"uid": user_id},
    )
    total = counts["unread"] if unread_only else counts["total"]
    return [notification_dto(row) for row in found], int(total), int(counts["unread"])


async def unread_count(db: Executor, user_id: str) -> int:
    value = await scalar(
        db,
        f"""SELECT count(*) FROM notification_events n
            WHERE {VISIBLE} AND NOT EXISTS (SELECT 1 FROM notification_reads r WHERE r.event_id = n.id AND r.user_id = :uid)""",
        {"uid": user_id},
    )
    return int(value or 0)


async def mark_read(db: Executor, user_id: str, event_id: str) -> bool:
    visible = await one(db, f"SELECT n.id FROM notification_events n WHERE n.id = :id AND {VISIBLE}", {"id": event_id, "uid": user_id})
    if not visible:
        return False
    await execute(
        db,
        """INSERT INTO notification_reads (user_id, event_id) VALUES (:uid, :id)
                         ON CONFLICT (user_id, event_id) DO NOTHING""",
        {"uid": user_id, "id": event_id},
    )
    return True


async def mark_all_read(db: Executor, user_id: str) -> int:
    return await execute(
        db,
        f"""INSERT INTO notification_reads (user_id, event_id)
            SELECT :uid, n.id FROM notification_events n WHERE {VISIBLE}
            ON CONFLICT (user_id, event_id) DO NOTHING""",
        {"uid": user_id},
    )
