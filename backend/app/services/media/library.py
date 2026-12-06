"""Media library: validated uploads, listing, usage totals and safe deletion."""

import asyncio
import re
from pathlib import Path
from typing import Any

from fastapi import HTTPException, UploadFile

from app.core.audit import audit
from app.core.database import Executor, execute, one, rows, scalar
from app.services.content.common import envelope, like, media_url, new_id, not_found, page_params
from app.services.media import storage
from app.services.media.access import public_reference_sql
from app.services.media.validation import MediaRejected, process_image, resolve_type, size_limit, validate_document, validate_video

CHUNK = 1024 * 1024

REFERENCE_COUNT_SQL = """(
  (SELECT count(*) FROM gallery_items g WHERE g.file_id = f.id OR g.thumbnail_file_id = f.id)
  + (SELECT count(*) FROM gallery_albums a WHERE a.cover_file_id = f.id)
  + (SELECT count(*) FROM achievements x WHERE x.file_id = f.id OR x.certificate_file_id = f.id)
  + (SELECT count(*) FROM cms_people p WHERE p.photo_file_id = f.id)
  + (SELECT count(*) FROM cms_projects p WHERE p.image_file_id = f.id)
  + (SELECT count(*) FROM cms_events e WHERE e.image_file_id = f.id)
  + (SELECT count(*) FROM guests gu WHERE gu.photo_file_id = f.id)
  + (SELECT count(*) FROM cms_site_profile s WHERE s.draft->>'logo_file_id' = f.id OR s.published->>'logo_file_id' = f.id)
)"""


def safe_original_name(name: str | None) -> str:
    base = Path(str(name or "")).name
    base = "".join(char for char in base if ord(char) >= 32 and char not in '\\/"<>|:*?')
    return (base.strip() or "upload")[:200]


def _write_chunk(handle, chunk: bytes) -> None:
    handle.write(chunk)


async def store_upload(db: Executor, actor: dict, upload: UploadFile) -> dict:
    original = safe_original_name(upload.filename)
    head = await upload.read(8192)
    try:
        media = resolve_type(head, original)
    except MediaRejected as error:
        raise _http(error) from None
    limit = size_limit(media.kind)
    temp = storage.incoming_path()
    size = len(head)
    try:
        handle = await asyncio.to_thread(temp.open, "xb")
        try:
            await asyncio.to_thread(_write_chunk, handle, head)
            while chunk := await upload.read(CHUNK):
                size += len(chunk)
                if size > limit:
                    raise MediaRejected(f"The {media.kind} exceeds the {limit // (1024 * 1024)} MB limit.", status=413, code="MEDIA_TOO_LARGE")
                await asyncio.to_thread(_write_chunk, handle, chunk)
        finally:
            await asyncio.to_thread(handle.close)
        if size > limit:
            raise MediaRejected(f"The {media.kind} exceeds the {limit // (1024 * 1024)} MB limit.", status=413, code="MEDIA_TOO_LARGE")
        width = height = None
        if media.kind == "image":
            data = await asyncio.to_thread(temp.read_bytes)
            encoded, width, height = await asyncio.to_thread(process_image, data, media)
            key, stored_name, final_size, digest = await asyncio.to_thread(storage.commit, None, encoded, media.extension)
            await asyncio.to_thread(storage.discard, temp)
        else:
            validator = validate_video if media.kind == "video" else validate_document
            await asyncio.to_thread(validator, temp, media)
            key, stored_name, final_size, digest = await asyncio.to_thread(storage.commit, temp, None, media.extension)
    except MediaRejected as error:
        await asyncio.to_thread(storage.discard, temp)
        raise _http(error) from None
    except BaseException:
        await asyncio.to_thread(storage.discard, temp)
        raise
    file_id = new_id()
    try:
        await execute(
            db,
            """INSERT INTO files (id, original_name, stored_name, mime_type, size, storage_key, public_url, kind, is_public,
                               purpose, created_at, updated_at, uploaded_by, sha256, width, height)
                             VALUES (:id, :name, :stored, :mime, :size, :key, :url, :kind, FALSE, 'cms', NOW(), NOW(), :actor, :sha, :w, :h)""",
            {
                "id": file_id,
                "name": original,
                "stored": stored_name,
                "mime": media.mime,
                "size": final_size,
                "key": key,
                "url": media_url(file_id),
                "kind": media.kind,
                "actor": actor["id"],
                "sha": digest,
                "w": width,
                "h": height,
            },
        )
        await audit(db, actor["id"], "media.uploaded", "file", file_id, {"name": original, "kind": media.kind, "size": final_size})
    except BaseException:
        await asyncio.to_thread(storage.remove, key)
        raise
    return await get(db, file_id)


def _http(error: MediaRejected) -> HTTPException:
    return HTTPException(status_code=error.status, detail=error.message, headers={"X-Error-Code": error.code})


def _view(row: dict) -> dict:
    return {
        "id": row["id"],
        "original_name": row["original_name"],
        "mime_type": row["mime_type"],
        "kind": row["kind"],
        "size": int(row["size"]),
        "width": row.get("width"),
        "height": row.get("height"),
        "url": media_url(row["id"]),
        "is_public": bool(row.get("live_public")),
        "reference_count": int(row.get("reference_count") or 0),
        "uploaded_by": row.get("uploaded_by"),
        "uploaded_by_name": row.get("uploaded_by_name"),
        "created_at": row["created_at"],
    }


LIST_COLUMNS = f"""f.*, u.name AS uploaded_by_name, {REFERENCE_COUNT_SQL} AS reference_count, {public_reference_sql("f.id")} AS live_public"""


async def list_files(db: Executor, *, kind: str | None, q: str | None, unused: bool, page: int, page_size: int) -> dict:
    page, page_size, offset = page_params(page, page_size, 100)
    clauses = ["f.purpose = 'cms'"]
    params: dict[str, Any] = {}
    if kind:
        params["kind"] = kind
        clauses.append("f.kind = :kind")
    if q:
        params["q"] = like(q.strip())
        clauses.append("f.original_name ILIKE :q")
    if unused:
        clauses.append(f"{REFERENCE_COUNT_SQL} = 0")
    where = " AND ".join(clauses)
    total = await scalar(db, f"SELECT count(*) FROM files f WHERE {where}", params)
    found = await rows(
        db,
        f"""SELECT {LIST_COLUMNS} FROM files f LEFT JOIN users u ON u.id = f.uploaded_by WHERE {where}
                              ORDER BY f.created_at DESC, f.id LIMIT :limit OFFSET :offset""",
        {**params, "limit": page_size, "offset": offset},
    )
    return envelope([_view(row) for row in found], total, page, page_size)


async def get(db: Executor, file_id: str) -> dict:
    row = await one(
        db, f"SELECT {LIST_COLUMNS} FROM files f LEFT JOIN users u ON u.id = f.uploaded_by WHERE f.id = :id AND f.purpose = 'cms'", {"id": file_id}
    )
    if not row:
        raise not_found("File")
    return _view(row)


async def usage(db: Executor) -> dict:
    by_kind = await rows(
        db,
        """SELECT purpose, kind, count(*) AS count, COALESCE(sum(size), 0) AS bytes FROM files
                               GROUP BY purpose, kind ORDER BY purpose, kind""",
    )
    items = [{"purpose": row["purpose"], "kind": row["kind"], "count": int(row["count"]), "bytes": int(row["bytes"])} for row in by_kind]
    return {
        "total_bytes": sum(item["bytes"] for item in items),
        "file_count": sum(item["count"] for item in items),
        "by_kind": items,
        "limits": {"image": size_limit("image"), "document": size_limit("document"), "video": size_limit("video")},
    }


async def delete(db: Executor, actor: dict, file_id: str) -> str | None:
    """Delete the row; returns the storage key to remove from disk after the transaction commits."""
    row = await one(
        db, f"SELECT f.*, {REFERENCE_COUNT_SQL} AS refs FROM files f WHERE f.id = :id AND f.purpose = 'cms' FOR UPDATE OF f", {"id": file_id}
    )
    if not row:
        raise not_found("File")
    if int(row["refs"] or 0) > 0:
        raise HTTPException(
            status_code=409, detail="This file is used by content. Remove or replace the reference first.", headers={"X-Error-Code": "MEDIA_IN_USE"}
        )
    await execute(db, "DELETE FROM files WHERE id = :id", {"id": file_id})
    await audit(db, actor["id"], "media.deleted", "file", file_id, {"name": row["original_name"]})
    key = row["storage_key"]
    return key if re.match(r"^cms/\d{4}-\d{2}/[a-f0-9]{32}\.[a-z0-9]{2,5}$", key or "") else None
