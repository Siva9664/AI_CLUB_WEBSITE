"""Gallery media replacement: swap an item's file while keeping the previous one in the revision history."""

from fastapi import UploadFile

from app.core.database import Executor, one
from app.services.content import crud
from app.services.content.common import bad_request, not_found
from app.services.content.entities import SPECS
from app.services.media import library


async def replace_media(db: Executor, actor: dict, item_id: str, upload: UploadFile) -> dict:
    spec = SPECS["gallery-items"]
    item = await one(db, "SELECT media_type FROM gallery_items WHERE id = :id", {"id": item_id})
    if not item:
        raise not_found(spec.label)
    if item["media_type"] == "external_video":
        raise bad_request("External videos have no uploaded file to replace; edit the link instead.", "NOT_REPLACEABLE")
    stored = await library.store_upload(db, actor, upload)
    expected = "image" if item["media_type"] == "photo" else "video"
    if stored.get("kind") != expected:
        raise bad_request(f"Upload a {expected} to replace this {item['media_type']}.", "MEDIA_TYPE_MISMATCH")
    return await crud.update(db, spec, actor, item_id, {"file_id": stored["id"]}, action="replace")
