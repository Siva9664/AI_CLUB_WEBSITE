"""Public website reads (docs/API_CONTRACT_V1.md, "Public site"). Only published content is returned."""

from typing import Literal

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session
from app.services.content import public, site
from app.services.content.common import not_found
from app.services.news import queries as news

router = APIRouter()
PREFIX = "/public"
TAGS = ["public"]
CACHE = "public, max-age=60"

AlbumKind = Literal["event", "achievement", "general"]


def _cache(response: Response) -> None:
    response.headers["Cache-Control"] = CACHE


@router.get("/site")
async def get_site(response: Response, db: AsyncSession = Depends(get_session)) -> dict:
    _cache(response)
    return await site.public_site(db)


@router.get("/home")
async def get_home(response: Response, db: AsyncSession = Depends(get_session)) -> dict:
    _cache(response)
    return await public.home(db)


@router.get("/gallery/albums")
async def list_albums(response: Response, kind: AlbumKind | None = None, q: str | None = Query(None, max_length=200),
                      page: int = Query(1, ge=1, le=10000), page_size: int = Query(12, ge=1, le=50),
                      db: AsyncSession = Depends(get_session)) -> dict:
    _cache(response)
    return await public.albums(db, kind=kind, q=q, page=page, page_size=page_size)


@router.get("/gallery/albums/{slug}")
async def get_album(slug: str, response: Response, db: AsyncSession = Depends(get_session)) -> dict:
    found = await public.album_detail(db, slug[:100]) if len(slug) <= 100 else None
    if not found:
        raise not_found("Album")
    _cache(response)
    return found


@router.get("/gallery/items")
async def list_gallery_items(response: Response, kind: AlbumKind | None = None, media: Literal["photo", "video"] | None = None,
                             album: str | None = Query(None, max_length=100), year: int | None = Query(None, ge=1990, le=2200),
                             q: str | None = Query(None, max_length=200), page: int = Query(1, ge=1, le=10000),
                             page_size: int = Query(24, ge=1, le=50), db: AsyncSession = Depends(get_session)) -> dict:
    _cache(response)
    return await public.gallery_items(db, kind=kind, media=media, album=album, year=year, q=q, page=page, page_size=page_size)


@router.get("/news")
async def list_news(response: Response, category: str | None = Query(None, max_length=60), q: str | None = Query(None, max_length=200),
                    source: str | None = Query(None, max_length=60), page: int = Query(1, ge=1, le=10000),
                    page_size: int = Query(12, ge=1, le=50), db: AsyncSession = Depends(get_session)) -> dict:
    _cache(response)
    return await news.public_list(db, category=category, q=q, source=source, page=page, page_size=page_size)


@router.get("/news/trending")
async def trending_news(response: Response, db: AsyncSession = Depends(get_session)) -> dict:
    _cache(response)
    return {"items": await news.trending(db, 6)}


@router.get("/news/categories")
async def news_categories(response: Response, db: AsyncSession = Depends(get_session)) -> dict:
    _cache(response)
    return {"items": await news.categories(db)}
