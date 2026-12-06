"""Authorised media delivery: ``GET /api/v1/media/{file_id}`` (with HTTP Range support)."""

import re
from urllib.parse import quote

from fastapi import APIRouter, Depends, Request
from fastapi.responses import FileResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import optional_user
from app.core.database import get_session, one
from app.services.content.common import not_found
from app.services.media import access, storage
from app.services.media.validation import TYPES

router = APIRouter()
PREFIX = "/media"
TAGS = ["media"]
FILE_ID = re.compile(r"^[A-Za-z0-9-]{1,64}$")
INLINE_TYPES = set(TYPES) | {"image/gif", "video/ogg"}


def _disposition(name: str, inline: bool) -> str:
    fallback = re.sub(r"[^A-Za-z0-9._-]+", "_", name)[:120].strip("._") or "file"
    return f"{'inline' if inline else 'attachment'}; filename=\"{fallback}\"; filename*=UTF-8''{quote(name[:200], safe='')}"


@router.api_route("/{file_id}", methods=["GET", "HEAD"])
async def serve(file_id: str, request: Request, user: dict | None = Depends(optional_user),
                db: AsyncSession = Depends(get_session)) -> FileResponse:
    if not FILE_ID.match(file_id):
        raise not_found("File")
    record = await one(db, "SELECT id, original_name, mime_type, storage_key FROM files WHERE id = :id AND purpose = 'cms'",
                       {"id": file_id})
    if not record:
        raise not_found("File")
    public = await access.is_public(db, file_id)
    if not public:
        allowed = access.is_media_admin(user) or (
            bool(user) and user["role"] == "student" and not user.get("must_change_password")
            and await access.student_can_read(db, file_id, user["id"]))
        if not allowed:
            raise not_found("File")  # never reveal that a private file exists
    path = storage.resolve(record["storage_key"])
    if path is None:
        raise not_found("File")
    inline = record["mime_type"] in INLINE_TYPES
    headers = {
        "Content-Disposition": _disposition(record["original_name"] or "file", inline),
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Cache-Control": "public, max-age=86400" if public else "private, no-store",
    }
    if not public:
        headers["Vary"] = "Cookie"
    return FileResponse(path, media_type=record["mime_type"] if inline else "application/octet-stream", headers=headers)
