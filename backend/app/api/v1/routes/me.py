"""Self-service for the signed-in account: profile, preferences, avatar, notification inbox."""

import json

from fastapi import APIRouter, Depends, File, Query, Request, Response, UploadFile
from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import NO_STORE, active_user
from app.core import ratelimit
from app.core.config import settings
from app.core.database import get_session
from app.services.accounts import avatars, profile
from app.services.accounts.users import remove_files_after_commit
from app.services.notifications import inbox
from app.services.system import storage
from app.services.system.common import PageParams, fail, is_uuid, page_params, paged

router = APIRouter()


def _students_only(user: dict) -> None:
    if user["role"] != "student":
        raise fail(403, "Profile editing here is available to student accounts.", "STUDENT_ONLY")


async def _json_object(request: Request) -> dict:
    try:
        payload = json.loads(await request.body() or b"null")
    except ValueError:
        raise fail(422, "Invalid request: body must be JSON.", "VALIDATION_ERROR") from None
    if not isinstance(payload, dict):
        raise fail(422, "Invalid request: body must be a JSON object.", "VALIDATION_ERROR")
    return payload


@router.get("/profile")
async def get_profile(response: Response, user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    return {"profile": await profile.get_profile(db, user["id"])}


@router.patch("/profile")
async def update_profile(request: Request, response: Response, user: dict = Depends(active_user),
                         db: AsyncSession = Depends(get_session)) -> dict:
    payload = await _json_object(request)
    protected = sorted(set(payload) & profile.PROTECTED_FIELDS)
    if protected:
        await profile.record_protected_attempt(db, user, protected)
        await db.commit()
        raise fail(403, "These fields are managed by administrators and cannot be changed here.", "PROTECTED_FIELD", fields=protected)
    _students_only(user)
    try:
        data = profile.ProfileUpdate.model_validate(payload)
    except ValidationError as error:
        raise RequestValidationError(error.errors(include_url=False, include_context=False)) from None
    await ratelimit.enforce(db, ratelimit.bucket_key("profile-update", user["id"]), 60, 3600, "Too many profile changes. Try again later.")
    await profile.update_profile(db, user, data)
    await db.commit()
    response.headers.update(NO_STORE)
    return {"profile": await profile.get_profile(db, user["id"])}


@router.get("/preferences")
async def get_preferences(user: dict = Depends(active_user)) -> dict:
    return {"preferences": profile.effective_preferences(user.get("preferences"))}


@router.patch("/preferences")
async def update_preferences(body: profile.PreferencesUpdate, user: dict = Depends(active_user),
                             db: AsyncSession = Depends(get_session)) -> dict:
    preferences = await profile.update_preferences(db, user["id"], body)
    await db.commit()
    return {"preferences": preferences}


@router.get("/avatar")
async def get_avatar(user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> Response:
    data, mime = await avatars.read_avatar(db, user["id"])
    return Response(content=data, media_type=mime,
                    headers={"X-Content-Type-Options": "nosniff", "Content-Disposition": "inline", **NO_STORE})


@router.put("/avatar")
async def put_avatar(file: UploadFile = File(...), user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> dict:
    _students_only(user)
    await ratelimit.enforce(db, ratelimit.bucket_key("avatar-upload", user["id"]), 20, 3600, "Too many photo uploads. Try again later.")
    data = await file.read(settings.max_image_bytes + 1)
    if len(data) > settings.max_image_bytes:
        raise fail(413, f"Profile photos must be {settings.max_image_bytes // (1024 * 1024)} MB or smaller.", "FILE_TOO_LARGE")
    file_id, new_key, old_key = await avatars.replace_avatar(db, user, data)
    try:
        await db.commit()
    except BaseException:
        await storage.remove(new_key)
        raise
    await remove_files_after_commit([old_key] if old_key else [])
    return {"avatar_url": f"/api/v1/me/avatar?v={file_id[:8]}"}


@router.delete("/avatar", status_code=204)
async def delete_avatar(user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> Response:
    _students_only(user)
    old_key = await avatars.remove_avatar(db, user)
    await db.commit()
    await remove_files_after_commit([old_key] if old_key else [])
    return Response(status_code=204)


@router.get("/notifications")
async def list_notifications(response: Response, params: PageParams = Depends(page_params), unread: bool = Query(False),
                             user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    items, total, unread_total = await inbox.list_inbox(db, user["id"], params, unread)
    return {**paged(items, total, params), "unread": unread_total}


@router.get("/notifications/unread-count")
async def unread_notifications(response: Response, user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    return {"unread": await inbox.unread_count(db, user["id"])}


@router.post("/notifications/read-all")
async def read_all(user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> dict:
    marked = await inbox.mark_all_read(db, user["id"])
    await db.commit()
    return {"ok": True, "marked": marked}


@router.post("/notifications/{event_id}/read")
async def read_one(event_id: str, user: dict = Depends(active_user), db: AsyncSession = Depends(get_session)) -> dict:
    if not is_uuid(event_id) or not await inbox.mark_read(db, user["id"], event_id):
        raise fail(404, "Notification not found.", "NOT_FOUND")
    await db.commit()
    return {"ok": True}


PREFIX = "/me"
TAGS = ["me"]
