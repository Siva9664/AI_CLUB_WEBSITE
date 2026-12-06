"""Private community images (ported from server/community-media.js).

Uploads are validated and re-encoded to WebP (image ≤ 2048 px, thumbnail ≤ 640 px),
staged for 24 hours until attached to a post, and served only to the
uploader (while staged), to members (while the post is visible) and to
moderators (for hidden or removed posts).
"""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta

from app.core.audit import audit
from app.core.database import Executor, execute, one, rows
from app.services.system import images, storage
from app.services.system.common import fail, is_uuid

MAX_BYTES = 5 * 1024 * 1024
MAX_PIXELS = 20_000_000
STAGED_COUNT_LIMIT = 12
STAGED_BYTES_LIMIT = 50 * 1024 * 1024
TOTAL_BYTES_LIMIT = 250 * 1024 * 1024
STAGE_TTL = timedelta(hours=24)
_processing = asyncio.Semaphore(2)


async def upload(db: Executor, user: dict, data: bytes) -> tuple[dict, list[str]]:
    """Stage an image inside the caller's transaction; returns (dto, stored keys to remove if the commit fails)."""
    if _processing.locked():
        raise fail(503, "Image processing is busy. Try again shortly.", "BUSY")
    async with _processing:
        try:
            processed = await asyncio.to_thread(images.process, data, max_bytes=MAX_BYTES, max_side=2048, thumbnail_side=640, max_pixels=MAX_PIXELS)
        except images.ImageRejected:
            raise fail(
                400, "Choose a valid, static JPEG, PNG, or WebP image (5 MB, 20 megapixels, 8192 px maximum).", "INVALID_COMMUNITY_IMAGE"
            ) from None
    variants = {"image": processed.data, "thumbnail": processed.thumbnail}
    total = sum(len(value) for value in variants.values())
    usage = await one(
        db,
        """SELECT count(*) FILTER (WHERE state = 'staged')::int AS staged_count,
                                    coalesce(sum(size) FILTER (WHERE state = 'staged'), 0)::bigint AS staged_size,
                                    coalesce(sum(size), 0)::bigint AS stored
                             FROM community_media WHERE owner_id = :uid""",
        {"uid": user["id"]},
    )
    if (
        usage["staged_count"] >= STAGED_COUNT_LIMIT
        or usage["staged_size"] + total > STAGED_BYTES_LIMIT
        or usage["stored"] + total > TOTAL_BYTES_LIMIT
    ):
        raise fail(429, "Your private image quota is full. Remove unused uploads or contact a moderator.", "QUOTA_EXCEEDED")
    keys = []
    try:
        for name, content in variants.items():
            keys.append((name, await storage.save("community-private", content, ".webp"), len(content)))
        media_id = str(uuid.uuid4())
        expires_at = datetime.now(UTC) + STAGE_TTL
        await execute(
            db,
            """INSERT INTO community_media (id, owner_id, size, width, height, created_at, expires_at)
                             VALUES (:id, :owner, :size, :width, :height, NOW(), :expires)""",
            {"id": media_id, "owner": user["id"], "size": total, "width": processed.width, "height": processed.height, "expires": expires_at},
        )
        for name, key, size in keys:
            await execute(
                db,
                """INSERT INTO community_media_variants (media_id, variant, storage_key, mime_type, size)
                                 VALUES (:id, :variant, :key, 'image/webp', :size)""",
                {"id": media_id, "variant": name, "key": key, "size": size},
            )
    except BaseException:
        for _, key, _ in keys:
            await storage.remove(key)
        raise
    dto = {
        "id": media_id,
        "width": processed.width,
        "height": processed.height,
        "description": "",
        "url": f"/api/v1/community/media/{media_id}",
        "thumbnail_url": f"/api/v1/community/media/{media_id}/thumbnail",
        "expires_at": expires_at.isoformat(),
    }
    return dto, [key for _, key, _ in keys]


async def read(db: Executor, user: dict, media_id: str, variant: str, *, moderation: bool = False) -> bytes:
    if not is_uuid(media_id):
        raise fail(404, "Image is unavailable.", "NOT_FOUND")
    media = await one(
        db,
        """SELECT m.*, a.post_id, p.status AS post_status FROM community_media m
                             LEFT JOIN community_post_attachments a ON a.media_id = m.id
                             LEFT JOIN community_posts p ON p.id = a.post_id WHERE m.id = :id""",
        {"id": media_id},
    )
    staged = bool(media) and media["state"] == "staged" and media["owner_id"] == user["id"] and media["expires_at"] > datetime.now(UTC)
    attached = (
        bool(media)
        and media["state"] == "attached"
        and bool(media["post_id"])
        and (media["post_status"] == "visible" or (moderation and media["post_status"] in ("hidden", "removed")))
    )
    if not staged and not attached:
        raise fail(404, "Image is unavailable.", "NOT_FOUND")
    record = await one(
        db, "SELECT storage_key FROM community_media_variants WHERE media_id = :id AND variant = :variant", {"id": media_id, "variant": variant}
    )
    data = await storage.read(record["storage_key"]) if record else None
    if data is None:
        raise fail(404, "Image is unavailable.", "NOT_FOUND")
    return data


async def discard(db: Executor, user: dict, media_id: str) -> list[str]:
    media = await one(
        db,
        "SELECT id FROM community_media WHERE id = :id AND owner_id = :uid AND state = 'staged' FOR UPDATE",
        {"id": media_id if is_uuid(media_id) else "", "uid": user["id"]},
    )
    if not media:
        raise fail(404, "Staged upload is unavailable.", "NOT_FOUND")
    keys = [row["storage_key"] for row in await rows(db, "SELECT storage_key FROM community_media_variants WHERE media_id = :id", {"id": media_id})]
    await execute(db, "DELETE FROM community_media WHERE id = :id", {"id": media_id})
    await audit(db, user["id"], "community.upload_discarded", "community-media", media_id, {})
    return keys


async def cleanup_expired(db: Executor, limit: int = 50) -> dict:
    expired = await rows(
        db,
        """SELECT id FROM community_media WHERE state = 'staged' AND expires_at <= NOW()
                                ORDER BY expires_at LIMIT :limit FOR UPDATE SKIP LOCKED""",
        {"limit": limit},
    )
    keys: list[str] = []
    for media in expired:
        keys += [
            row["storage_key"] for row in await rows(db, "SELECT storage_key FROM community_media_variants WHERE media_id = :id", {"id": media["id"]})
        ]
        await execute(db, "DELETE FROM community_media WHERE id = :id AND state = 'staged'", {"id": media["id"]})
    await db.commit()
    for key in keys:
        await storage.remove(key)
    return {"removed": len(expired)}
