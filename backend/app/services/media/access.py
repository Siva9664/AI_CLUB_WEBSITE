"""Who may read a stored CMS file.

A file is public only while it is attached to published public content. The
expressions below are the single source of truth for that rule; they are also
used to keep the legacy ``files.is_public`` flag in sync for the Express service.
"""

from collections.abc import Iterable

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import Executor, execute, scalar
from app.core.permissions import has_permission
from app.services.content.common import (
    achievement_public,
    achievement_student,
    album_visible,
    gallery_item_visible,
    live,
)

ADMIN_MEDIA_PERMISSIONS = (
    "media:manage",
    "content:site",
    "content:about",
    "content:events",
    "content:projects",
    "content:gallery",
    "content:news",
    "awards:verify",
)


def public_reference_sql(ref: str) -> str:
    return f"""(
      EXISTS (SELECT 1 FROM gallery_items g LEFT JOIN gallery_albums a ON a.id = g.album_id
              WHERE (g.file_id = {ref} OR g.thumbnail_file_id = {ref}) AND {gallery_item_visible("g", "a", "public")})
      OR EXISTS (SELECT 1 FROM gallery_albums a WHERE a.cover_file_id = {ref} AND {album_visible("a", "public")})
      OR EXISTS (SELECT 1 FROM achievements x WHERE x.file_id = {ref} AND {achievement_public("x")})
      OR EXISTS (SELECT 1 FROM cms_people p WHERE p.photo_file_id = {ref} AND {live("p")})
      OR EXISTS (SELECT 1 FROM cms_projects p WHERE p.image_file_id = {ref} AND {live("p")})
      OR EXISTS (SELECT 1 FROM cms_events e WHERE e.image_file_id = {ref} AND {live("e")})
      OR EXISTS (SELECT 1 FROM cms_site_profile s WHERE s.published->>'logo_file_id' = {ref})
      OR EXISTS (SELECT 1 FROM guests gu WHERE gu.photo_file_id = {ref} AND gu.status = 'published' AND gu.is_public = TRUE)
    )"""


def student_reference_sql(ref: str) -> str:
    linked = "EXISTS (SELECT 1 FROM achievement_students own WHERE own.achievement_id = x.id AND own.student_id = :user_id)"
    return f"""(
      EXISTS (SELECT 1 FROM gallery_items g LEFT JOIN gallery_albums a ON a.id = g.album_id
              WHERE (g.file_id = {ref} OR g.thumbnail_file_id = {ref}) AND {gallery_item_visible("g", "a", "students")})
      OR EXISTS (SELECT 1 FROM gallery_albums a WHERE a.cover_file_id = {ref} AND {album_visible("a", "students")})
      OR EXISTS (SELECT 1 FROM achievements x WHERE x.file_id = {ref} AND {achievement_student("x")})
      OR EXISTS (SELECT 1 FROM achievements x WHERE x.certificate_file_id = {ref} AND x.status = 'published' AND {linked})
    )"""


def is_media_admin(user: dict | None) -> bool:
    return bool(user) and any(has_permission(user, permission) for permission in ADMIN_MEDIA_PERMISSIONS)


async def is_public(db: AsyncSession, file_id: str) -> bool:
    return bool(await scalar(db, f"SELECT {public_reference_sql(':file_id')}", {"file_id": file_id}))


async def student_can_read(db: AsyncSession, file_id: str, user_id: str) -> bool:
    return bool(await scalar(db, f"SELECT {student_reference_sql(':file_id')}", {"file_id": file_id, "user_id": user_id}))


async def sync_public_flags(db: Executor, file_ids: Iterable[str | None]) -> None:
    """Mirror current public reachability into ``files.is_public`` (read by the legacy service)."""
    ids = sorted({file_id for file_id in file_ids if file_id})
    if not ids:
        return
    await execute(
        db,
        f"""UPDATE files f SET is_public = {public_reference_sql("f.id")}, updated_at = NOW()
            WHERE f.id = ANY(:ids) AND f.purpose = 'cms'""",
        {"ids": ids},
    )
