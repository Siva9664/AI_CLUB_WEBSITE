"""Email templates, outbox and delivery log (email:manage)."""

from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_permission
from app.core import ratelimit
from app.core.database import get_session
from app.services.notifications import email_admin
from app.services.system.common import EMAIL_RE, PageParams, date_range, fail, page_params, paged

router = APIRouter()
manage = require_permission("email:manage")
OutboxStatus = Literal["queued", "sending", "sent", "failed", "held", "cancelled"]


class TemplateUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=2, max_length=120)
    subject: str = Field(min_length=1, max_length=300)
    body_text: str = Field(min_length=1, max_length=20000)


class TemplatePreview(BaseModel):
    model_config = ConfigDict(extra="forbid")

    subject: str | None = Field(default=None, max_length=300)
    body_text: str | None = Field(default=None, max_length=20000)
    context: dict[str, str] = Field(default_factory=dict, max_length=20)


@router.get("/summary")
async def email_summary(_: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    return await email_admin.summary(db)


@router.get("/templates")
async def list_templates(_: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    items = await email_admin.list_templates(db)
    return {"items": items, "total": len(items)}


@router.get("/templates/{key}")
async def get_template(key: str, _: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    return {"template": email_admin.template_dto(await email_admin.get_template(db, key))}


@router.put("/templates/{key}")
async def update_template(key: str, body: TemplateUpdate, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    template = await email_admin.update_template(db, actor, key, name=body.name, subject=body.subject, body=body.body_text)
    await db.commit()
    return {"template": template}


@router.post("/templates/{key}/preview")
async def preview_template(key: str, body: TemplatePreview, _: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    current = await email_admin.get_template(db, key)
    subject = body.subject if body.subject is not None else current["subject"]
    text = body.body_text if body.body_text is not None else current["body_text"]
    email_admin.validate_template(key, subject, text, current)
    return email_admin.preview(subject, text, body.context)


def _dates(date_from: date | None = Query(None, alias="from"), date_to: date | None = Query(None, alias="to")):
    return date_range(date_from, date_to)


@router.get("/outbox")
async def list_outbox(params: PageParams = Depends(page_params), status: OutboxStatus | None = None,
                      template_key: str | None = Query(None, max_length=60), q: str | None = Query(None, max_length=100),
                      dates=Depends(_dates), _: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    items, total = await email_admin.list_outbox(db, params, status=status, template_key=template_key, q=q, start=dates[0], end=dates[1])
    return paged(items, total, params)


@router.get("/outbox/{message_id}")
async def get_message(message_id: str, _: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    return {"message": await email_admin.get_message(db, message_id)}


class TestEmail(BaseModel):
    model_config = ConfigDict(extra="forbid")

    to: str = Field(min_length=3, max_length=254)


class OutboxBulk(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: Literal["retry", "cancel"]
    ids: list[str] = Field(min_length=1, max_length=email_admin.BULK_LIMIT)


@router.post("/test", status_code=201)
async def send_test_email(body: TestEmail, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    address = body.to.strip()
    if not EMAIL_RE.match(address):
        raise fail(422, "Enter a valid email address.", "VALIDATION_ERROR")
    await ratelimit.enforce(db, ratelimit.bucket_key("email-test", actor["id"]), 10, 3600, "Too many test emails. Try again later.")
    message = await email_admin.send_test(db, actor, address)
    await db.commit()
    return {"message": message}


@router.post("/outbox/bulk")
async def bulk_outbox(body: OutboxBulk, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    result = await email_admin.bulk(db, actor, body.action, sorted(set(body.ids)))
    await db.commit()
    return result


@router.post("/outbox/{message_id}/retry")
async def retry_message(message_id: str, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    message = await email_admin.retry(db, actor, message_id)
    await db.commit()
    return {"message": message}


@router.post("/outbox/{message_id}/cancel")
async def cancel_message(message_id: str, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    message = await email_admin.cancel(db, actor, message_id)
    await db.commit()
    return {"message": message}


@router.get("/delivery-logs")
async def delivery_logs(params: PageParams = Depends(page_params), outbox_id: str | None = Query(None, max_length=64),
                        to_status: OutboxStatus | None = None, dates=Depends(_dates), _: dict = Depends(manage),
                        db: AsyncSession = Depends(get_session)) -> dict:
    items, total = await email_admin.delivery_log(db, params, outbox_id=outbox_id, to_status=to_status, start=dates[0], end=dates[1])
    return paged(items, total, params)


PREFIX = "/admin/email"
TAGS = ["admin: email"]
