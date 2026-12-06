"""Private student profile pictures.

Images are validated and re-encoded (see app.services.system.images), stored
privately under ``settings.storage_root/profile-avatars`` and served only to
the owner and to administrators who manage students.
"""

import asyncio
import uuid

from app.core.audit import audit
from app.core.config import settings
from app.core.database import Executor, execute, one
from app.services.system import images, storage
from app.services.system.common import fail

AVATAR_SIDE = 512


async def current_file(db: Executor, user_id: str) -> dict | None:
    return await one(
        db,
        """SELECT f.id, f.storage_key, f.mime_type, f.size FROM student_profiles p
           JOIN files f ON f.id = p.avatar_file_id
           WHERE p.user_id = :id AND f.purpose = 'profile-avatar' AND f.is_public = FALSE""",
        {"id": user_id},
    )


async def read_avatar(db: Executor, user_id: str) -> tuple[bytes, str]:
    record = await current_file(db, user_id)
    data = await storage.read(record["storage_key"]) if record else None
    if not record or data is None:
        raise fail(404, "Profile photo not found.", "NOT_FOUND")
    return data, record["mime_type"]


async def replace_avatar(db: Executor, user: dict, upload: bytes) -> tuple[str, str, str | None]:
    """Store a new avatar inside the caller's transaction.

    Returns (file_id, new storage key, old storage key). The caller deletes the
    old key after commit, or the new key if the commit fails.
    """
    try:
        processed = await asyncio.to_thread(images.process, upload, max_bytes=settings.max_image_bytes, max_side=AVATAR_SIDE)
    except images.ImageRejected as error:
        raise fail(422, str(error), "INVALID_IMAGE") from None
    key = await storage.save("profile-avatars", processed.data, ".webp")
    try:
        file_id = str(uuid.uuid4())
        await execute(db, "INSERT INTO student_profiles (user_id) VALUES (:id) ON CONFLICT (user_id) DO NOTHING", {"id": user["id"]})
        old = await one(
            db,
            """SELECT f.id, f.storage_key FROM student_profiles p JOIN files f ON f.id = p.avatar_file_id
                               WHERE p.user_id = :id FOR UPDATE OF p""",
            {"id": user["id"]},
        )
        await execute(
            db,
            """INSERT INTO files (id, original_name, stored_name, mime_type, size, storage_key, public_url, kind, is_public,
                 purpose, uploaded_by, created_at, updated_at)
               VALUES (:id, 'profile-photo.webp', :stored, 'image/webp', :size, :key, '/api/v1/me/avatar', 'image', FALSE,
                 'profile-avatar', :user, NOW(), NOW())""",
            {"id": file_id, "stored": key.rsplit("/", 1)[-1], "size": len(processed.data), "key": key, "user": user["id"]},
        )
        await execute(
            db, "UPDATE student_profiles SET avatar_file_id = :file, updated_at = NOW() WHERE user_id = :id", {"file": file_id, "id": user["id"]}
        )
        if old:
            await execute(db, "DELETE FROM files WHERE id = :id", {"id": old["id"]})
        await audit(
            db,
            user["id"],
            "profile.photo_updated",
            "student-profile",
            user["id"],
            {"fileId": file_id, "width": processed.width, "height": processed.height},
        )
    except BaseException:
        await storage.remove(key)
        raise
    return file_id, key, (old["storage_key"] if old else None)


async def remove_avatar(db: Executor, user: dict) -> str | None:
    old = await one(
        db,
        """SELECT f.id, f.storage_key FROM student_profiles p JOIN files f ON f.id = p.avatar_file_id
                           WHERE p.user_id = :id FOR UPDATE OF p""",
        {"id": user["id"]},
    )
    if not old:
        return None
    await execute(db, "UPDATE student_profiles SET avatar_file_id = NULL, updated_at = NOW() WHERE user_id = :id", {"id": user["id"]})
    await execute(db, "DELETE FROM files WHERE id = :id", {"id": old["id"]})
    await audit(db, user["id"], "profile.photo_removed", "student-profile", user["id"], {"fileId": old["id"]})
    return old["storage_key"]
