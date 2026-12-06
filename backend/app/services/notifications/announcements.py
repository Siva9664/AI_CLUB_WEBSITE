"""Announcements: draft → (scheduled) → published ⇄ unpublished.

Publishing fans the announcement out to the audience's inboxes (and, when
requested, queues ``announcement.general`` emails). Unpublishing removes the
delivered inbox entries; publishing again re-delivers to the audience as it is
at that moment. Queued emails are not recalled.
"""

import uuid
from datetime import UTC, datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.audit import audit
from app.core.database import Executor, as_json, execute, from_json, one, rows, scalar
from app.services.notifications import dispatch
from app.services.notifications.audience import Audience
from app.services.system.common import PageParams, fail, iso, like_pattern


def aware(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is None:
        raise ValueError("Include a timezone offset in publish_at.")
    return value


class AnnouncementInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    title: str = Field(min_length=3, max_length=180)
    body: str = Field(min_length=1, max_length=5000)
    link: str = Field(default="/notifications", max_length=512)
    audience: Audience
    send_email: bool = False
    publish_at: datetime | None = None
    publish_now: bool = False

    @field_validator("link")
    @classmethod
    def _link(cls, value: str) -> str:
        return dispatch.safe_link(value)

    _aware = field_validator("publish_at")(classmethod(lambda cls, v: aware(v)))


class AnnouncementUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    title: str | None = Field(default=None, min_length=3, max_length=180)
    body: str | None = Field(default=None, min_length=1, max_length=5000)
    link: str | None = Field(default=None, max_length=512)
    audience: Audience | None = None
    send_email: bool | None = None
    publish_at: datetime | None = None

    _link = field_validator("link")(classmethod(lambda cls, v: v if v is None else dispatch.safe_link(v)))
    _aware = field_validator("publish_at")(classmethod(lambda cls, v: aware(v)))


SELECT = """SELECT a.*, c.name AS created_by_name FROM announcements a LEFT JOIN users c ON c.id = a.created_by"""


def dto(row: dict) -> dict:
    audience = from_json(row["audience"], {}) or {}
    try:
        label = Audience.model_validate(audience).describe()
    except ValueError:
        label = "Unknown audience"
    return {
        "id": row["id"],
        "title": row["title"],
        "body": row["body"],
        "link": row["link"],
        "audience": audience,
        "audience_label": label,
        "send_email": bool(row["send_email"]),
        "status": row["status"],
        "publish_at": iso(row["publish_at"]),
        "published_at": iso(row["published_at"]),
        "unpublished_at": iso(row["unpublished_at"]),
        "recipient_count": row["recipient_count"],
        "email_count": row["email_count"],
        "created_by": row["created_by"],
        "created_by_name": row.get("created_by_name"),
        "created_at": iso(row["created_at"]),
        "updated_at": iso(row["updated_at"]),
    }


async def get(db: Executor, announcement_id: str, *, lock: bool = False) -> dict:
    row = await one(db, SELECT + " WHERE a.id = :id" + (" FOR UPDATE OF a" if lock else ""), {"id": announcement_id})
    if not row:
        raise fail(404, "Announcement not found.", "NOT_FOUND")
    return row


SORTS = {
    "created_at": "a.created_at",
    "updated_at": "a.updated_at",
    "publish_at": "a.publish_at",
    "published_at": "a.published_at",
    "title": "lower(a.title)",
    "status": "a.status",
}


async def list_announcements(
    db: Executor, params: PageParams, status: str | None, q: str | None, sort: str = "created_at", order: str = "desc"
) -> tuple[list[dict], int]:
    where, values = [], {}
    if status:
        where.append("a.status = :status")
        values["status"] = status
    if q:
        where.append("(a.title ILIKE :q OR a.body ILIKE :q)")
        values["q"] = like_pattern(q)
    clause = (" WHERE " + " AND ".join(where)) if where else ""
    total = await scalar(db, f"SELECT count(*) FROM announcements a{clause}", values)
    found = await rows(
        db,
        f"{SELECT}{clause} ORDER BY {SORTS.get(sort, SORTS['created_at'])} {'ASC' if order == 'asc' else 'DESC'} NULLS LAST, "
        "a.created_at DESC, a.id DESC LIMIT :limit OFFSET :offset",
        {**values, "limit": params.page_size, "offset": params.offset},
    )
    return [dto(row) for row in found], int(total or 0)


async def create(db: Executor, actor: dict, data: AnnouncementInput) -> dict:
    if data.publish_at and data.publish_now:
        raise fail(422, "Choose either publish now or a schedule.", "VALIDATION_ERROR")
    if data.publish_at and data.publish_at <= datetime.now(UTC):
        raise fail(422, "The scheduled time must be in the future.", "VALIDATION_ERROR")
    announcement_id = str(uuid.uuid4())
    status = "scheduled" if data.publish_at else "draft"
    await execute(
        db,
        """INSERT INTO announcements (id, title, body, link, audience, send_email, status, publish_at, created_by, updated_by)
           VALUES (:id, :title, :body, :link, CAST(:audience AS jsonb), :send_email, :status, :publish_at, :actor, :actor)""",
        {
            "id": announcement_id,
            "title": data.title,
            "body": data.body,
            "link": data.link,
            "audience": as_json(data.audience.model_dump()),
            "send_email": data.send_email,
            "status": status,
            "publish_at": data.publish_at,
            "actor": actor["id"],
        },
    )
    await audit(
        db,
        actor["id"],
        "announcement.created",
        "announcement",
        announcement_id,
        {"title": data.title, "status": status, "audience": data.audience.describe(), "sendEmail": data.send_email},
    )
    if data.publish_now:
        return await publish(db, actor["id"], announcement_id)
    return dto(await get(db, announcement_id))


async def update(db: Executor, actor: dict, announcement_id: str, data: AnnouncementUpdate) -> dict:
    current = await get(db, announcement_id, lock=True)
    if current["status"] == "published":
        raise fail(409, "Unpublish the announcement before editing it.", "ANNOUNCEMENT_PUBLISHED")
    changes = data.model_dump(exclude_unset=True)
    if "publish_at" in changes and changes["publish_at"] is not None and changes["publish_at"] <= datetime.now(UTC):
        raise fail(422, "The scheduled time must be in the future.", "VALIDATION_ERROR")
    values = {key: changes[key] for key in ("title", "body", "link", "send_email", "publish_at") if key in changes}
    if any(key in values and values[key] is None for key in ("title", "body", "link", "send_email")):
        raise fail(422, "Title and body cannot be empty.", "VALIDATION_ERROR")
    if "audience" in changes and data.audience is not None:
        values["audience"] = as_json(data.audience.model_dump())
    if "publish_at" in changes:
        values["status"] = "scheduled" if changes["publish_at"] else ("draft" if current["status"] == "scheduled" else current["status"])
    if values:
        assignments = ", ".join(f"{key} = CAST(:{key} AS jsonb)" if key == "audience" else f"{key} = :{key}" for key in values)
        await execute(
            db,
            f"UPDATE announcements SET {assignments}, updated_by = :actor, updated_at = NOW() WHERE id = :id",
            {**values, "actor": actor["id"], "id": announcement_id},
        )
        await audit(db, actor["id"], "announcement.updated", "announcement", announcement_id, {"fields": sorted(changes)})
    return dto(await get(db, announcement_id))


async def publish(db: Executor, actor_id: str | None, announcement_id: str) -> dict:
    row = await get(db, announcement_id, lock=True)
    if row["status"] == "published":
        raise fail(409, "The announcement is already published.", "ANNOUNCEMENT_PUBLISHED")
    audience = Audience.model_validate(from_json(row["audience"], {}))
    sender = actor_id or row["created_by"]
    result = await dispatch.fan_out(
        db,
        kind="announcement",
        title=row["title"],
        body=row["body"],
        link=row["link"],
        audience=audience,
        actor_id=sender,
        announcement_id=announcement_id,
        send_email=row["send_email"],
    )
    await execute(
        db,
        """UPDATE announcements SET status = 'published', published_at = NOW(), unpublished_at = NULL,
             recipient_count = :n, email_count = email_count + :e, updated_at = NOW() WHERE id = :id""",
        {"n": result["recipient_count"], "e": result["email_count"], "id": announcement_id},
    )
    await audit(
        db,
        actor_id,
        "announcement.published",
        "announcement",
        announcement_id,
        {"recipients": result["recipient_count"], "emailsQueued": result["email_count"], "scheduled": actor_id is None},
    )
    return dto(await get(db, announcement_id))


async def unpublish(db: Executor, actor: dict, announcement_id: str) -> dict:
    row = await get(db, announcement_id, lock=True)
    if row["status"] != "published":
        raise fail(409, "Only published announcements can be unpublished.", "ANNOUNCEMENT_NOT_PUBLISHED")
    removed = await execute(
        db,
        "DELETE FROM notification_events WHERE dispatch_id IN (SELECT id FROM notification_dispatches WHERE announcement_id = :id)",
        {"id": announcement_id},
    )
    await execute(db, "DELETE FROM notification_dispatches WHERE announcement_id = :id", {"id": announcement_id})
    await execute(
        db, "UPDATE announcements SET status = 'unpublished', unpublished_at = NOW(), updated_at = NOW() WHERE id = :id", {"id": announcement_id}
    )
    await audit(db, actor["id"], "announcement.unpublished", "announcement", announcement_id, {"inboxEntriesRemoved": removed})
    return dto(await get(db, announcement_id))


async def delete(db: Executor, actor: dict, announcement_id: str) -> None:
    row = await get(db, announcement_id, lock=True)
    if row["status"] == "published":
        raise fail(409, "Unpublish the announcement before deleting it.", "ANNOUNCEMENT_PUBLISHED")
    await execute(db, "DELETE FROM announcements WHERE id = :id", {"id": announcement_id})
    await audit(db, actor["id"], "announcement.deleted", "announcement", announcement_id, {"title": row["title"]})


async def publish_due(db: Executor, limit: int = 20) -> dict:
    due = await rows(
        db,
        """SELECT id FROM announcements WHERE status = 'scheduled' AND publish_at <= NOW()
           ORDER BY publish_at LIMIT :limit FOR UPDATE SKIP LOCKED""",
        {"limit": limit},
    )
    published = 0
    for item in due:
        await publish(db, None, item["id"])
        published += 1
    return {"published": published}
