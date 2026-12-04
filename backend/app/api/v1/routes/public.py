import json

from fastapi import APIRouter, Depends, Query
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session

router = APIRouter()


@router.get("/content")
async def public_content(
    page: str | None = Query(default=None, max_length=80),
    entry_type: str | None = Query(default=None, alias="type", max_length=50),
    session: AsyncSession = Depends(get_session),
) -> dict:
    # News has its own approval and source allowlist rules; keep it out of this
    # generic CMS read until that service is migrated.
    clauses = ["status = 'published'", "page_key <> 'news'"]
    params: dict[str, str] = {}
    if page:
        clauses.append("page_key = :page")
        params["page"] = page
    if entry_type:
        clauses.append("type = :entry_type")
        params["entry_type"] = entry_type
    result = await session.execute(
        text(
            """SELECT id, type, page_key, section_key, title, excerpt, body, payload,
                      sort_order, published_at, updated_at
               FROM content_entries WHERE """
            + " AND ".join(clauses)
            + " ORDER BY page_key, sort_order, created_at"
        ),
        params,
    )
    return {"items": [dict(row) for row in result.mappings().all()]}


@router.get("/gallery")
async def public_gallery(session: AsyncSession = Depends(get_session)) -> dict:
    items = await session.execute(
        text(
            """SELECT g.*, c.name AS category_name, c.slug AS category_slug,
                      f.public_url, f.mime_type, f.original_name
               FROM gallery_items g
               LEFT JOIN gallery_categories c ON c.id = g.category_id
               JOIN files f ON f.id = g.file_id
               WHERE g.status = 'published' AND f.purpose = 'cms'
                 AND f.is_public = TRUE AND f.kind = 'image'
               ORDER BY g.sort_order, g.created_at DESC"""
        )
    )
    categories = await session.execute(text("SELECT * FROM gallery_categories ORDER BY name"))
    return {
        "items": [dict(row) for row in items.mappings().all()],
        "categories": [dict(row) for row in categories.mappings().all()],
    }


@router.get("/settings")
async def public_settings(session: AsyncSession = Depends(get_session)) -> dict:
    result = await session.execute(text("SELECT key, value FROM settings WHERE is_public = TRUE"))
    settings = {}
    for row in result.mappings().all():
        value = row["value"]
        if isinstance(value, str):
            try:
                value = json.loads(value)
            except json.JSONDecodeError:
                pass
        settings[row["key"]] = value
    return {"settings": settings}


@router.get("/achievements")
async def public_achievements(session: AsyncSession = Depends(get_session)) -> dict:
    result = await session.execute(
        text(
            """SELECT a.id, a.title, a.description, a.achievement_type, a.category,
                      a.event_name, a.event_date, a.award_details, a.position, a.created_at,
                      f.public_url AS photo_url, f.mime_type AS photo_mime
               FROM achievements a
               LEFT JOIN files f ON f.id = a.file_id AND f.is_public = TRUE AND f.purpose = 'cms'
               WHERE a.status = 'published' AND a.is_public = TRUE
               ORDER BY a.event_date DESC NULLS LAST, a.created_at DESC"""
        )
    )
    return {"items": [dict(row) for row in result.mappings().all()]}


@router.get("/guests")
async def public_guests(session: AsyncSession = Depends(get_session)) -> dict:
    result = await session.execute(
        text(
            """SELECT g.id, g.name, g.designation, g.organization, g.bio, g.event_name,
                      g.event_date, g.sort_order,
                      f.public_url AS photo_url, f.mime_type AS photo_mime
               FROM guests g
               LEFT JOIN files f ON f.id = g.photo_file_id AND f.is_public = TRUE AND f.purpose = 'cms'
               WHERE g.status = 'published' AND g.is_public = TRUE
               ORDER BY g.sort_order, g.event_date DESC NULLS LAST, g.created_at DESC"""
        )
    )
    return {"items": [dict(row) for row in result.mappings().all()]}
