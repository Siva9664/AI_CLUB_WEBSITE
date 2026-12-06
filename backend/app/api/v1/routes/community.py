"""Community for signed-in members: feed, posts, comments, votes, reports and private images."""

from typing import Literal

from fastapi import APIRouter, Depends, File, Query, Response, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import NO_STORE, active_user
from app.core import ratelimit
from app.core.database import get_session
from app.services.community import media, posts
from app.services.community.common import CommentEdit, CommentInput, PostInput, ReportInput, Tag, VoteInput, can_moderate, post_dtos
from app.services.system import storage
from app.services.system.common import fail

router = APIRouter()
WRITE = (30, 60, "Please slow down and try again shortly.")
VOTE = (100, 60, "Please slow down and try again shortly.")
REPORT = (8, 600, "Please slow down and try again shortly.")
UPLOAD = (20, 600, "Upload limit reached. Please try again later.")


async def limit(db: AsyncSession, user: dict, name: str, rule: tuple[int, int, str]) -> None:
    await ratelimit.enforce(db, ratelimit.bucket_key(f"community-{name}", user["id"]), rule[0], rule[1], rule[2])


def _no_store(response: Response) -> None:
    response.headers.update(NO_STORE)


@router.get("/posts")
async def feed(response: Response, sort: Literal["new", "top", "popular"] = "new", tag: Tag | None = None,
               q: str = Query("", max_length=100), limit_: int = Query(20, alias="limit", ge=1, le=50),
               cursor: str | None = Query(None, max_length=1200), user: dict = Depends(active_user),
               db: AsyncSession = Depends(get_session)) -> dict:
    _no_store(response)
    return await posts.feed(db, user, sort=sort, tag=tag, q=q.strip(), limit=limit_, cursor=cursor)


@router.post("/posts", status_code=201)
async def create_post(body: PostInput, user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> dict:
    await limit(db, user, "write", WRITE)
    post_id = await posts.create_post(db, user, body)
    await db.commit()
    return {"post": (await post_dtos(db, [await posts.visible_post(db, post_id, user["id"])], user))[0]}


@router.get("/posts/{post_id}")
async def get_post(post_id: str, response: Response, user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> dict:
    _no_store(response)
    post = await posts.visible_post(db, post_id, user["id"])
    return {"post": (await post_dtos(db, [post], user))[0], "can_moderate": can_moderate(user)}


@router.patch("/posts/{post_id}")
async def edit_post(post_id: str, body: PostInput, user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> dict:
    await limit(db, user, "write", WRITE)
    await posts.edit_post(db, user, post_id, body)
    await db.commit()
    return {"post": (await post_dtos(db, [await posts.visible_post(db, post_id, user["id"])], user))[0]}


@router.delete("/posts/{post_id}", status_code=204)
async def delete_post(post_id: str, user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> Response:
    await limit(db, user, "write", WRITE)
    await posts.delete_post(db, user, post_id)
    await db.commit()
    return Response(status_code=204)


@router.get("/posts/{post_id}/comments")
async def list_comments(post_id: str, response: Response, parent_id: str | None = Query(None, max_length=36),
                        limit_: int = Query(20, alias="limit", ge=1, le=50), cursor: str | None = Query(None, max_length=1200),
                        user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> dict:
    _no_store(response)
    return await posts.list_comments(db, user, post_id, parent_id=parent_id, limit=limit_, cursor=cursor)


@router.post("/posts/{post_id}/comments", status_code=201)
async def create_comment(post_id: str, body: CommentInput, user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> dict:
    await limit(db, user, "write", WRITE)
    comment = await posts.create_comment(db, user, post_id, body.body, body.parent_id)
    await db.commit()
    return {"comment": comment}


@router.patch("/comments/{comment_id}")
async def edit_comment(comment_id: str, body: CommentEdit, user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> dict:
    await limit(db, user, "write", WRITE)
    await posts.edit_comment(db, user, comment_id, body.body)
    await db.commit()
    return {"ok": True}


@router.delete("/comments/{comment_id}", status_code=204)
async def delete_comment(comment_id: str, user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> Response:
    await limit(db, user, "write", WRITE)
    await posts.delete_comment(db, user, comment_id)
    await db.commit()
    return Response(status_code=204)


@router.put("/posts/{post_id}/vote")
async def vote_post(post_id: str, body: VoteInput, user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> dict:
    await limit(db, user, "vote", VOTE)
    result = await posts.vote(db, user, "post", post_id, body.value)
    await db.commit()
    return result


@router.put("/comments/{comment_id}/vote")
async def vote_comment(comment_id: str, body: VoteInput, user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> dict:
    await limit(db, user, "vote", VOTE)
    result = await posts.vote(db, user, "comment", comment_id, body.value)
    await db.commit()
    return result


@router.post("/reports", status_code=201)
async def report(body: ReportInput, user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> dict:
    await limit(db, user, "report", REPORT)
    report_id = await posts.report(db, user, body.target_type, body.target_id, body.reason)
    await db.commit()
    return {"id": report_id}


@router.post("/uploads", status_code=201)
async def upload_image(file: UploadFile = File(...), user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> dict:
    await limit(db, user, "upload", UPLOAD)
    data = await file.read(media.MAX_BYTES + 1)
    if len(data) > media.MAX_BYTES:
        raise fail(413, "Upload one image at a time, up to 5 MB.", "FILE_TOO_LARGE")
    image, keys = await media.upload(db, user, data)
    try:
        await db.commit()
    except BaseException:
        for key in keys:
            await storage.remove(key)
        raise
    return {"image": image}


@router.delete("/uploads/{media_id}", status_code=204)
async def discard_upload(media_id: str, user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> Response:
    keys = await media.discard(db, user, media_id)
    await db.commit()
    for key in keys:
        await storage.remove(key)
    return Response(status_code=204)


def _image_response(data: bytes) -> Response:
    return Response(content=data, media_type="image/webp", headers={**NO_STORE, "X-Content-Type-Options": "nosniff",
                                                                    "Cross-Origin-Resource-Policy": "same-origin"})


@router.get("/media/{media_id}")
async def media_image(media_id: str, user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> Response:
    return _image_response(await media.read(db, user, media_id, "image"))


@router.get("/media/{media_id}/thumbnail")
async def media_thumbnail(media_id: str, user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> Response:
    return _image_response(await media.read(db, user, media_id, "thumbnail"))


PREFIX = "/community"
TAGS = ["community"]
