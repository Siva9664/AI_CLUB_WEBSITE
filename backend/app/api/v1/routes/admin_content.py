"""Administrator CMS: site profile, content entities, media library.

Every entity under ``/admin/content/{key}`` supports list (search, filters,
pagination), create, read, update, delete, preview, publish (optionally
scheduled), unpublish, archive, revisions (list/read/restore), reorder and bulk
actions. All writes are audited and recorded as revisions.
"""

import asyncio
from typing import Any

from fastapi import APIRouter, Body, Depends, File, HTTPException, Query, Request, Response, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import NO_STORE, require_permission
from app.core.config import settings
from app.core.database import get_session, rows
from app.services.content import crud, gallery, site
from app.services.content.common import envelope, like, page_params
from app.services.content.entities import SPECS, EntitySpec
from app.services.content.schemas import BulkIn, PublishIn, ReorderIn
from app.services.media import library, storage
from app.services.media.access import ADMIN_MEDIA_PERMISSIONS

router = APIRouter()
PREFIX = "/admin/content"
TAGS = ["admin-content"]

site_editor = require_permission("content:site", "content:about", any_of=True)
media_user = require_permission(*ADMIN_MEDIA_PERMISSIONS, any_of=True)
media_manager = require_permission("media:manage")


def _private(response: Response) -> None:
    response.headers.update(NO_STORE)


# --- site profile ---------------------------------------------------------

@router.get("/site")
async def get_site(response: Response, user: dict = Depends(site_editor), db: AsyncSession = Depends(get_session)) -> dict:
    _private(response)
    return await site.admin_get(db)


@router.patch("/site")
async def patch_site(body: dict[str, Any] = Body(...), user: dict = Depends(site_editor), db: AsyncSession = Depends(get_session)) -> dict:
    result = await site.admin_update(db, user, body)
    await db.commit()
    return result


@router.get("/site/preview")
async def preview_site(response: Response, user: dict = Depends(site_editor), db: AsyncSession = Depends(get_session)) -> dict:
    _private(response)
    return await site.preview(db)


@router.post("/site/publish")
async def publish_site(user: dict = Depends(site_editor), db: AsyncSession = Depends(get_session)) -> dict:
    result = await site.publish(db, user)
    await db.commit()
    return result


@router.post("/site/unpublish")
async def unpublish_site(user: dict = Depends(site_editor), db: AsyncSession = Depends(get_session)) -> dict:
    result = await site.unpublish(db, user)
    await db.commit()
    return result


@router.get("/site/revisions")
async def site_revisions(response: Response, user: dict = Depends(site_editor), db: AsyncSession = Depends(get_session)) -> dict:
    _private(response)
    return {"items": await crud.list_revisions(db, "site_profile", "site")}


@router.post("/site/revisions/{revision}/restore")
async def restore_site(revision: int, user: dict = Depends(site_editor), db: AsyncSession = Depends(get_session)) -> dict:
    result = await site.restore(db, user, revision)
    await db.commit()
    return result


# --- media library --------------------------------------------------------

@router.post("/media", status_code=201)
async def upload_media(request: Request, file: UploadFile = File(...), user: dict = Depends(media_user),
                       db: AsyncSession = Depends(get_session)) -> dict:
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > settings.max_video_bytes + 1024 * 1024:
        raise HTTPException(status_code=413, detail="The upload is too large.", headers={"X-Error-Code": "MEDIA_TOO_LARGE"})
    result = await library.store_upload(db, user, file)
    await db.commit()
    return result


@router.get("/media")
async def list_media(response: Response, kind: str | None = Query(None, pattern="^(image|video|document|other)$"),
                     q: str | None = Query(None, max_length=200), unused: bool = False, page: int = Query(1, ge=1),
                     page_size: int = Query(24, ge=1, le=100), user: dict = Depends(media_user), db: AsyncSession = Depends(get_session)) -> dict:
    _private(response)
    return await library.list_files(db, kind=kind, q=q, unused=unused, page=page, page_size=page_size)


@router.get("/media/usage")
async def media_usage(response: Response, user: dict = Depends(media_user), db: AsyncSession = Depends(get_session)) -> dict:
    _private(response)
    return await library.usage(db)


@router.get("/media/{file_id}")
async def get_media(file_id: str, response: Response, user: dict = Depends(media_user), db: AsyncSession = Depends(get_session)) -> dict:
    _private(response)
    return await library.get(db, file_id)


@router.delete("/media/{file_id}", status_code=204)
async def delete_media(file_id: str, user: dict = Depends(media_manager), db: AsyncSession = Depends(get_session)) -> Response:
    key = await library.delete(db, user, file_id)
    await db.commit()
    if key:
        await asyncio.to_thread(storage.remove, key)
    return Response(status_code=204)


# --- achievement student picker ------------------------------------------

@router.get("/achievements/students")
async def search_students(response: Response, q: str = Query("", max_length=100), user: dict = Depends(require_permission("awards:verify")),
                          db: AsyncSession = Depends(get_session)) -> dict:
    _private(response)
    page, page_size, _ = page_params(1, 20)
    found = await rows(db, """SELECT u.id, u.name, u.member_id, p.department, p.academic_year
                             FROM users u LEFT JOIN student_profiles p ON p.user_id = u.id
                             WHERE u.role = 'student' AND u.status = 'active'
                               AND (:q = '' OR u.name ILIKE :like OR u.member_id ILIKE :like OR p.academic_roll_number ILIKE :like)
                             ORDER BY u.name LIMIT 20""", {"q": q.strip(), "like": like(q.strip())})
    return envelope(found, len(found), page, page_size)


# --- gallery media replacement ---------------------------------------------

@router.post("/gallery-items/{item_id}/replace", name="gallery_items_replace")
async def replace_gallery_media(item_id: str, request: Request, file: UploadFile = File(...),
                                user: dict = Depends(require_permission("content:gallery")), db: AsyncSession = Depends(get_session)) -> dict:
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > settings.max_video_bytes + 1024 * 1024:
        raise HTTPException(status_code=413, detail="The upload is too large.", headers={"X-Error-Code": "MEDIA_TOO_LARGE"})
    result = await gallery.replace_media(db, user, item_id, file)
    await db.commit()
    return result


# --- generic entities ------------------------------------------------------

def register(spec: EntitySpec) -> None:
    guard = require_permission(spec.permission)
    base = f"/{spec.key}"
    model = spec.model

    @router.get(base, name=f"{spec.key}_list")
    async def list_entities(request: Request, response: Response, q: str | None = Query(None, max_length=200),
                            status: str | None = Query(None, pattern="^(draft|scheduled|published|archived|hidden)$"),
                            page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100),
                            user: dict = Depends(guard), db: AsyncSession = Depends(get_session)) -> dict:
        _private(response)
        filters = {key: value for key, value in request.query_params.items() if key in spec.filters or key in spec.custom_filters}
        return await crud.list_items(db, spec, q=q, status=status, page=page, page_size=page_size, filters=filters)

    @router.post(base, status_code=201, name=f"{spec.key}_create")
    async def create_entity(body: model, user: dict = Depends(guard), db: AsyncSession = Depends(get_session)) -> dict:  # type: ignore[valid-type]
        result = await crud.create(db, spec, user, body.model_dump(mode="json"))
        await db.commit()
        return result

    @router.post(f"{base}/reorder", name=f"{spec.key}_reorder")
    async def reorder_entities(body: ReorderIn, user: dict = Depends(guard), db: AsyncSession = Depends(get_session)) -> dict:
        result = await crud.reorder(db, spec, user, body.ids)
        await db.commit()
        return result

    @router.post(f"{base}/bulk", name=f"{spec.key}_bulk")
    async def bulk_entities(body: BulkIn, user: dict = Depends(guard), db: AsyncSession = Depends(get_session)) -> dict:
        result = await crud.bulk(db, spec, user, body.ids, body.action)
        await db.commit()
        return result

    @router.get(f"{base}/{{entity_id}}", name=f"{spec.key}_get")
    async def get_entity(entity_id: str, response: Response, user: dict = Depends(guard), db: AsyncSession = Depends(get_session)) -> dict:
        _private(response)
        return await crud.get_item(db, spec, entity_id)

    @router.patch(f"{base}/{{entity_id}}", name=f"{spec.key}_update")
    async def update_entity(entity_id: str, body: dict[str, Any] = Body(...), user: dict = Depends(guard),
                            db: AsyncSession = Depends(get_session)) -> dict:
        result = await crud.update(db, spec, user, entity_id, body)
        await db.commit()
        return result

    @router.delete(f"{base}/{{entity_id}}", status_code=204, name=f"{spec.key}_delete")
    async def delete_entity(entity_id: str, cascade: bool = False, user: dict = Depends(guard),
                            db: AsyncSession = Depends(get_session)) -> Response:
        await crud.delete(db, spec, user, entity_id, cascade=cascade)
        await db.commit()
        return Response(status_code=204)

    @router.get(f"{base}/{{entity_id}}/preview", name=f"{spec.key}_preview")
    async def preview_entity(entity_id: str, response: Response, user: dict = Depends(guard), db: AsyncSession = Depends(get_session)) -> dict:
        _private(response)
        return await crud.preview(db, spec, entity_id)

    @router.post(f"{base}/{{entity_id}}/publish", name=f"{spec.key}_publish")
    async def publish_entity(entity_id: str, body: PublishIn | None = None, user: dict = Depends(guard),
                             db: AsyncSession = Depends(get_session)) -> dict:
        result = await crud.change_status(db, spec, user, entity_id, "publish", body.publish_at if body else None)
        await db.commit()
        return result

    @router.post(f"{base}/{{entity_id}}/unpublish", name=f"{spec.key}_unpublish")
    async def unpublish_entity(entity_id: str, user: dict = Depends(guard), db: AsyncSession = Depends(get_session)) -> dict:
        result = await crud.change_status(db, spec, user, entity_id, "unpublish")
        await db.commit()
        return result

    @router.post(f"{base}/{{entity_id}}/archive", name=f"{spec.key}_archive")
    async def archive_entity(entity_id: str, user: dict = Depends(guard), db: AsyncSession = Depends(get_session)) -> dict:
        result = await crud.change_status(db, spec, user, entity_id, "archive")
        await db.commit()
        return result

    @router.get(f"{base}/{{entity_id}}/revisions", name=f"{spec.key}_revisions")
    async def entity_revisions(entity_id: str, response: Response, user: dict = Depends(guard), db: AsyncSession = Depends(get_session)) -> dict:
        _private(response)
        await crud.get_item(db, spec, entity_id)
        return {"items": await crud.list_revisions(db, spec.entity_type, entity_id)}

    @router.post(f"{base}/{{entity_id}}/revisions/{{revision}}/restore", name=f"{spec.key}_restore")
    async def restore_entity(entity_id: str, revision: int, user: dict = Depends(guard), db: AsyncSession = Depends(get_session)) -> dict:
        result = await crud.restore(db, spec, user, entity_id, revision)
        await db.commit()
        return result


for _spec in SPECS.values():
    register(_spec)
