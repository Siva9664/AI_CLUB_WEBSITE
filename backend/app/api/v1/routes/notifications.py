"""Direct notifications to an audience (notifications:send)."""

from typing import Literal

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_permission
from app.core import ratelimit
from app.core.audit import audit
from app.core.database import execute, get_session, one
from app.services.notifications import audience as audience_service
from app.services.notifications import dispatch
from app.services.notifications.audience import Audience
from app.services.system.common import PageParams, fail, page_params, paged

router = APIRouter()
send = require_permission("notifications:send")


class NotificationInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    title: str = Field(min_length=3, max_length=180)
    body: str = Field(min_length=1, max_length=800)
    link: str = Field(default="/notifications", max_length=512)
    audience: Audience
    send_email: bool = False

    _link = field_validator("link")(classmethod(lambda cls, v: dispatch.safe_link(v)))


@router.get("")
async def list_notifications(params: PageParams = Depends(page_params), kind: Literal["direct", "announcement"] | None = None,
                             _: dict = Depends(send), db: AsyncSession = Depends(get_session)) -> dict:
    items, total = await dispatch.list_dispatches(db, kind=kind, limit=params.page_size, offset=params.offset)
    return paged(items, total, params)


@router.post("/audience-preview")
async def audience_preview(body: Audience, actor: dict = Depends(send), db: AsyncSession = Depends(get_session)) -> dict:
    return {"recipient_count": await audience_service.count(db, body, exclude_id=actor["id"]), "label": body.describe()}


@router.post("", status_code=201)
async def send_notification(body: NotificationInput, actor: dict = Depends(send), db: AsyncSession = Depends(get_session)) -> dict:
    await ratelimit.enforce(db, ratelimit.bucket_key("notifications-send", actor["id"]), 30, 3600,
                            "Too many notifications sent. Try again later.")
    result = await dispatch.fan_out(db, kind="direct", title=body.title, body=body.body, link=body.link, audience=body.audience,
                                    actor_id=actor["id"], send_email=body.send_email)
    await audit(db, actor["id"], "notification.sent", "notification", result["dispatch_id"],
                {"title": body.title, "audience": body.audience.describe(), "recipients": result["recipient_count"],
                 "emailsQueued": result["email_count"]})
    await db.commit()
    return result


@router.delete("/{dispatch_id}", status_code=204)
async def recall_notification(dispatch_id: str, actor: dict = Depends(send), db: AsyncSession = Depends(get_session)) -> Response:
    row = await one(db, "SELECT id, kind, title FROM notification_dispatches WHERE id = :id FOR UPDATE", {"id": dispatch_id})
    if not row:
        raise fail(404, "Notification not found.", "NOT_FOUND")
    if row["kind"] != "direct":
        raise fail(409, "Unpublish the announcement instead.", "USE_ANNOUNCEMENT")
    removed = await execute(db, "DELETE FROM notification_events WHERE dispatch_id = :id", {"id": dispatch_id})
    await execute(db, "DELETE FROM notification_dispatches WHERE id = :id", {"id": dispatch_id})
    await audit(db, actor["id"], "notification.recalled", "notification", dispatch_id, {"title": row["title"], "inboxEntriesRemoved": removed})
    await db.commit()
    return Response(status_code=204)


PREFIX = "/admin/notifications"
TAGS = ["admin: notifications"]
