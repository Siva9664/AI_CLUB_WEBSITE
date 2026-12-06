"""Announcements with audience targeting, scheduling and optional email (announcements:manage)."""

from typing import Literal

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_permission
from app.core import ratelimit
from app.core.database import get_session
from app.services.notifications import announcements
from app.services.notifications.announcements import AnnouncementInput, AnnouncementUpdate
from app.services.system.common import PageParams, page_params, paged

router = APIRouter()
manage = require_permission("announcements:manage")


@router.get("")
async def list_announcements(params: PageParams = Depends(page_params),
                             status: Literal["draft", "scheduled", "published", "unpublished"] | None = None,
                             q: str | None = Query(None, max_length=100),
                             sort: Literal["created_at", "updated_at", "publish_at", "published_at", "title", "status"] = "created_at",
                             order: Literal["asc", "desc"] = "desc", _: dict = Depends(manage),
                             db: AsyncSession = Depends(get_session)) -> dict:
    items, total = await announcements.list_announcements(db, params, status, q, sort, order)
    return paged(items, total, params)


@router.post("", status_code=201)
async def create_announcement(body: AnnouncementInput, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    if body.publish_now:
        await ratelimit.enforce(db, ratelimit.bucket_key("announcement-publish", actor["id"]), 30, 3600,
                                "Too many announcements published. Try again later.")
    item = await announcements.create(db, actor, body)
    await db.commit()
    return {"announcement": item}


@router.get("/{announcement_id}")
async def get_announcement(announcement_id: str, _: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    return {"announcement": announcements.dto(await announcements.get(db, announcement_id))}


@router.patch("/{announcement_id}")
async def update_announcement(announcement_id: str, body: AnnouncementUpdate, actor: dict = Depends(manage),
                              db: AsyncSession = Depends(get_session)) -> dict:
    item = await announcements.update(db, actor, announcement_id, body)
    await db.commit()
    return {"announcement": item}


@router.post("/{announcement_id}/publish")
async def publish_announcement(announcement_id: str, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    await ratelimit.enforce(db, ratelimit.bucket_key("announcement-publish", actor["id"]), 30, 3600,
                            "Too many announcements published. Try again later.")
    item = await announcements.publish(db, actor["id"], announcement_id)
    await db.commit()
    return {"announcement": item}


@router.post("/{announcement_id}/unpublish")
async def unpublish_announcement(announcement_id: str, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    item = await announcements.unpublish(db, actor, announcement_id)
    await db.commit()
    return {"announcement": item}


@router.delete("/{announcement_id}", status_code=204)
async def delete_announcement(announcement_id: str, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> Response:
    await announcements.delete(db, actor, announcement_id)
    await db.commit()
    return Response(status_code=204)


PREFIX = "/admin/announcements"
TAGS = ["admin: announcements"]
