"""Community moderation (community:moderate)."""

from typing import Literal

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import NO_STORE, require_permission
from app.core import ratelimit
from app.core.database import get_session
from app.services.community import media, moderation

router = APIRouter()
moderate = require_permission("community:moderate")


async def moderator(user: dict = Depends(moderate), db: AsyncSession = Depends(get_session)) -> dict:
    await ratelimit.enforce(db, ratelimit.bucket_key("community-moderation", user["id"]), 100, 60, "Please slow down and try again shortly.")
    return user


class Reason(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    reason: str = Field(min_length=3, max_length=500)


class Resolve(Reason):
    status: Literal["resolved", "dismissed"]


class PostAction(Reason):
    action: Literal["hide", "remove", "restore", "lock", "unlock"]


class CommentAction(Reason):
    action: Literal["hide", "remove", "restore"]


@router.get("/summary")
async def summary(response: Response, _: dict = Depends(moderate), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    return await moderation.queue_summary(db)


@router.get("/reports")
async def reports(response: Response, status: Literal["open", "resolved", "dismissed", "all"] = "open",
                  limit: int = Query(20, ge=1, le=50), cursor: str | None = Query(None, max_length=1200),
                  user: dict = Depends(moderate), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    return await moderation.reports(db, user, status=status, limit=limit, cursor=cursor)


@router.post("/reports/{report_id}/resolve")
async def resolve(report_id: str, body: Resolve, user: dict = Depends(moderator), db: AsyncSession = Depends(get_session)) -> dict:
    await moderation.resolve_report(db, user, report_id, body.status, body.reason)
    await db.commit()
    return {"ok": True}


@router.get("/posts")
async def posts(response: Response, status: Literal["hidden", "removed"] = "hidden", limit: int = Query(20, ge=1, le=50),
                cursor: str | None = Query(None, max_length=1200), user: dict = Depends(moderate),
                db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    return await moderation.content(db, user, "post", status=status, limit=limit, cursor=cursor)


@router.get("/posts/{post_id}")
async def post_detail(post_id: str, response: Response, user: dict = Depends(moderate), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    return {"post": await moderation.post_detail(db, user, post_id)}


@router.get("/comments")
async def comments(response: Response, status: Literal["hidden", "removed"] = "hidden", limit: int = Query(20, ge=1, le=50),
                   cursor: str | None = Query(None, max_length=1200), user: dict = Depends(moderate),
                   db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    return await moderation.content(db, user, "comment", status=status, limit=limit, cursor=cursor)


@router.post("/posts/{post_id}/moderate")
async def moderate_post(post_id: str, body: PostAction, user: dict = Depends(moderator), db: AsyncSession = Depends(get_session)) -> dict:
    result = await moderation.moderate(db, user, "post", post_id, body.action, body.reason)
    await db.commit()
    return result


@router.post("/comments/{comment_id}/moderate")
async def moderate_comment(comment_id: str, body: CommentAction, user: dict = Depends(moderator),
                           db: AsyncSession = Depends(get_session)) -> dict:
    result = await moderation.moderate(db, user, "comment", comment_id, body.action, body.reason)
    await db.commit()
    return result


@router.put("/posts/{post_id}/pin")
async def pin_post(post_id: str, body: Reason, user: dict = Depends(moderator), db: AsyncSession = Depends(get_session)) -> dict:
    await moderation.pin(db, user, post_id, body.reason, True)
    await db.commit()
    return {"ok": True}


@router.delete("/posts/{post_id}/pin")
async def unpin_post(post_id: str, body: Reason, user: dict = Depends(moderator), db: AsyncSession = Depends(get_session)) -> dict:
    await moderation.pin(db, user, post_id, body.reason, False)
    await db.commit()
    return {"ok": True}


def _image(data: bytes) -> Response:
    return Response(content=data, media_type="image/webp", headers={**NO_STORE, "X-Content-Type-Options": "nosniff"})


@router.get("/media/{media_id}")
async def media_image(media_id: str, user: dict = Depends(moderate), db: AsyncSession = Depends(get_session)) -> Response:
    return _image(await media.read(db, user, media_id, "image", moderation=True))


@router.get("/media/{media_id}/thumbnail")
async def media_thumbnail(media_id: str, user: dict = Depends(moderate), db: AsyncSession = Depends(get_session)) -> Response:
    return _image(await media.read(db, user, media_id, "thumbnail", moderation=True))


PREFIX = "/admin/community"
TAGS = ["admin: community moderation"]
