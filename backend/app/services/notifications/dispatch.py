"""Fan-out of a notification to an audience's inboxes (and optionally the email queue)."""

import uuid

from app.core.database import Executor, as_json, execute, rows, scalar
from app.services import email
from app.services.notifications.audience import Audience, recipients_clause
from app.services.system.common import iso

ANNOUNCEMENT_TYPE = "site_update"
DIRECT_TYPE = "direct_message"


def safe_link(link: str | None) -> str:
    link = (link or "/notifications").strip()
    if not link.startswith("/") or link.startswith("//") or "\\" in link or len(link) > 512 or any(ch.isspace() for ch in link):
        raise ValueError("Links must be same-site paths starting with '/'.")
    return link


async def fan_out(
    db: Executor,
    *,
    kind: str,
    title: str,
    body: str,
    link: str,
    audience: Audience,
    actor_id: str | None,
    announcement_id: str | None = None,
    send_email: bool = False,
    email_title: str | None = None,
    email_body: str | None = None,
) -> dict:
    dispatch_id = str(uuid.uuid4())
    await execute(
        db,
        """INSERT INTO notification_dispatches (id, kind, announcement_id, title, body, link, audience, created_by)
           VALUES (:id, :kind, :announcement, :title, :body, :link, CAST(:audience AS jsonb), :actor)""",
        {
            "id": dispatch_id,
            "kind": kind,
            "announcement": announcement_id,
            "title": title[:180],
            "body": body[:800],
            "link": link,
            "audience": as_json(audience.model_dump()),
            "actor": actor_id,
        },
    )
    clause, params = recipients_clause(audience)
    delivered = await execute(
        db,
        f"""INSERT INTO notification_events (id, type, title, body, link, actor_id, recipient_id, created_at, dispatch_id)
            SELECT gen_random_uuid()::text, :type, :title, :body, :link, :actor, u.id, NOW(), :dispatch
            FROM users u LEFT JOIN student_profiles p ON p.user_id = u.id
            WHERE {clause} AND u.id IS DISTINCT FROM :actor""",
        {
            **params,
            "type": ANNOUNCEMENT_TYPE if kind == "announcement" else DIRECT_TYPE,
            "title": title[:180],
            "body": body[:800],
            "link": link,
            "actor": actor_id,
            "dispatch": dispatch_id,
        },
    )
    queued = 0
    if send_email:
        recipients = await rows(
            db,
            f"""SELECT u.id, u.email, u.name FROM users u LEFT JOIN student_profiles p ON p.user_id = u.id
                WHERE {clause} AND u.id IS DISTINCT FROM :actor AND u.email IS NOT NULL AND u.email <> ''
                  AND COALESCE(u.preferences #>> '{{notifications,email_announcements}}', 'true') <> 'false'
                ORDER BY u.id""",
            {**params, "actor": actor_id},
        )
        for recipient in recipients:
            if await email.enqueue(
                db,
                "announcement.general",
                recipient["email"],
                {"name": recipient["name"], "title": email_title or title, "body": email_body or body},
                recipient_id=recipient["id"],
                created_by=actor_id,
            ):
                queued += 1
    await execute(
        db,
        "UPDATE notification_dispatches SET recipient_count = :n, email_count = :e WHERE id = :id",
        {"n": delivered, "e": queued, "id": dispatch_id},
    )
    return {"dispatch_id": dispatch_id, "recipient_count": delivered, "email_count": queued}


def dispatch_dto(row: dict) -> dict:
    return {
        "id": row["id"],
        "kind": row["kind"],
        "announcement_id": row["announcement_id"],
        "title": row["title"],
        "body": row["body"],
        "link": row["link"],
        "audience": row["audience"],
        "recipient_count": row["recipient_count"],
        "email_count": row["email_count"],
        "read_count": int(row.get("read_count") or 0),
        "created_by": row["created_by"],
        "created_by_name": row.get("created_by_name"),
        "created_at": iso(row["created_at"]),
    }


DISPATCH_SELECT = """SELECT d.*, u.name AS created_by_name,
       (SELECT count(*) FROM notification_events n JOIN notification_reads r ON r.event_id = n.id
        WHERE n.dispatch_id = d.id AND r.user_id = n.recipient_id) AS read_count
FROM notification_dispatches d LEFT JOIN users u ON u.id = d.created_by"""


async def list_dispatches(db: Executor, *, kind: str | None, limit: int, offset: int) -> tuple[list[dict], int]:
    where = " WHERE d.kind = :kind" if kind else ""
    total = await scalar(db, f"SELECT count(*) FROM notification_dispatches d{where}", {"kind": kind})
    found = await rows(
        db,
        f"{DISPATCH_SELECT}{where} ORDER BY d.created_at DESC, d.id DESC LIMIT :limit OFFSET :offset",
        {"kind": kind, "limit": limit, "offset": offset},
    )
    return [dispatch_dto(row) for row in found], int(total or 0)
