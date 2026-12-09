"""Public website reads (docs/API_CONTRACT_V1.md, "Public site"). Only published content is returned."""

from typing import Literal
from urllib.parse import quote
from xml.sax.saxutils import escape

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Response
from fastapi.responses import FileResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import get_session
from app.services.content import public, site
from app.services.content.common import not_found
from app.services.news import illustrations as news_illustrations
from app.services.news import images as news_images
from app.services.news import queries as news
from app.services.news.reports import store as reports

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
async def list_albums(
    response: Response,
    kind: AlbumKind | None = None,
    q: str | None = Query(None, max_length=200),
    page: int = Query(1, ge=1, le=10000),
    page_size: int = Query(12, ge=1, le=50),
    db: AsyncSession = Depends(get_session),
) -> dict:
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
async def list_gallery_items(
    response: Response,
    kind: AlbumKind | None = None,
    media: Literal["photo", "video"] | None = None,
    album: str | None = Query(None, max_length=100),
    year: int | None = Query(None, ge=1990, le=2200),
    q: str | None = Query(None, max_length=200),
    page: int = Query(1, ge=1, le=10000),
    page_size: int = Query(24, ge=1, le=50),
    db: AsyncSession = Depends(get_session),
) -> dict:
    _cache(response)
    return await public.gallery_items(db, kind=kind, media=media, album=album, year=year, q=q, page=page, page_size=page_size)


@router.get("/news")
async def list_news(
    response: Response,
    category: str | None = Query(None, max_length=60),
    q: str | None = Query(None, max_length=200),
    source: str | None = Query(None, max_length=60),
    tag: str | None = Query(None, max_length=40),
    archived: bool = False,
    type: Literal["research", "listing"] | None = None,
    page: int = Query(1, ge=1, le=10000),
    page_size: int = Query(12, ge=1, le=50),
    db: AsyncSession = Depends(get_session),
) -> dict:
    _cache(response)
    return await news.public_list(db, category=category, q=q, source=source, tag=tag, archived=archived, kind=type, page=page, page_size=page_size)


@router.get("/news/trending")
async def trending_news(response: Response, db: AsyncSession = Depends(get_session)) -> dict:
    _cache(response)
    return {"items": await news.trending(db, 6)}


@router.get("/news/featured")
async def featured_news(response: Response, db: AsyncSession = Depends(get_session)) -> dict:
    _cache(response)
    return {"items": await news.featured(db, 3)}


@router.get("/news/tags")
async def news_tags(response: Response, db: AsyncSession = Depends(get_session)) -> dict:
    _cache(response)
    return {"items": await news.tags(db, 20)}


@router.get("/news/images/{name}")
async def news_image(name: str = Path(max_length=60), db: AsyncSession = Depends(get_session)) -> FileResponse:
    path = news_images.path_for(name)
    if path is None or not await news.image_visible(db, name):
        raise not_found("Image")
    return FileResponse(
        path,
        media_type=news_images.media_type(name),
        headers={
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
            "Cross-Origin-Resource-Policy": "same-origin",
            "Cache-Control": "public, max-age=86400",
        },
    )


@router.get("/news/illustrations/{name}")
async def news_illustration(name: str = Path(max_length=60), db: AsyncSession = Depends(get_session)) -> FileResponse:
    """A stored AI-generated illustration, served while a visible article uses it."""
    path = news_illustrations.path_for(name)
    if path is None or not await news.illustration_visible(db, name):
        raise not_found("Image")
    return FileResponse(
        path,
        media_type=news_illustrations.media_type(name),
        headers={
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
            "Cross-Origin-Resource-Policy": "same-origin",
            "Cache-Control": "public, max-age=86400",
        },
    )


@router.get("/news/feed")
async def news_feed(
    response: Response,
    category: str | None = Query(None, max_length=60),
    q: str | None = Query(None, max_length=200),
    tag: str | None = Query(None, max_length=40),
    type: Literal["research", "listing"] | None = None,
    before: str | None = Query(None, max_length=200),
    limit: int = Query(12, ge=1, le=news.FEED_MAX),
    db: AsyncSession = Depends(get_session),
) -> dict:
    """Current stories newest first (the first item of the first page is the lead); ``before`` continues the feed."""
    _cache(response)
    try:
        return await news.feed(db, category=category, q=q, tag=tag, kind=type, before=before, limit=limit)
    except ValueError:
        raise HTTPException(status_code=422, detail={"error": "Invalid cursor.", "code": "VALIDATION_ERROR", "issues": []}) from None


@router.get("/news/feed/head")
async def news_feed_head(
    response: Response,
    category: str | None = Query(None, max_length=60),
    q: str | None = Query(None, max_length=200),
    tag: str | None = Query(None, max_length=40),
    type: Literal["research", "listing"] | None = None,
    db: AsyncSession = Depends(get_session),
) -> dict:
    """The newest story's id and date, polled by readers to offer "New stories available"."""
    response.headers["Cache-Control"] = "public, max-age=30"
    return await news.feed_head(db, category=category, q=q, tag=tag, kind=type)


@router.get("/news/items/{entry_id}")
async def news_item(response: Response, entry_id: str = Path(max_length=100), db: AsyncSession = Depends(get_session)) -> dict:
    item = await news.public_get(db, entry_id)
    if not item:
        raise not_found("News article")
    _cache(response)
    return item


@router.get("/news/items/{entry_id}/related")
async def related_news(response: Response, entry_id: str = Path(max_length=100), db: AsyncSession = Depends(get_session)) -> dict:
    _cache(response)
    return {"items": await news.related(db, entry_id, 4)}


@router.get("/news/items/{entry_id}/reports")
async def news_item_reports(response: Response, entry_id: str = Path(max_length=100), db: AsyncSession = Depends(get_session)) -> dict:
    """Published technology reports that cite this article."""
    _cache(response)
    return {"items": await reports.citing(db, entry_id)}


@router.get("/sitemap.xml", include_in_schema=False)
async def sitemap(db: AsyncSession = Depends(get_session)) -> Response:
    """Public pages and published reports (served at /sitemap.xml by Nginx). Portal and admin pages are never listed."""
    base = settings.public_site_url.rstrip("/")
    entries = [(f"{base}{path}", None) for path in ("/", "/news", "/news/reports", "/gallery", "/contact")]
    entries += [(f"{base}/news/reports/{quote(row['slug'])}", row["updated"]) for row in await reports.sitemap_entries(db)]
    body = "".join(
        f"<url><loc>{escape(loc)}</loc>{f'<lastmod>{updated.date().isoformat()}</lastmod>' if updated else ''}</url>" for loc, updated in entries
    )
    xml = f'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{body}</urlset>'
    return Response(xml, media_type="application/xml", headers={"Cache-Control": "public, max-age=3600"})


@router.get("/robots.txt", include_in_schema=False)
async def robots() -> Response:
    """Served at /robots.txt by Nginx: the portal, the administration and the API are not for search engines."""
    base = settings.public_site_url.rstrip("/")
    text = (
        "User-agent: *\nDisallow: /admin\nDisallow: /student\nDisallow: /api/\nDisallow: /login\nDisallow: /forgot-password\n"
        f"Disallow: /reset-password\n\nSitemap: {base}/sitemap.xml\n"
    )
    return Response(text, media_type="text/plain", headers={"Cache-Control": "public, max-age=3600"})


@router.get("/news/categories")
async def news_categories(response: Response, db: AsyncSession = Depends(get_session)) -> dict:
    _cache(response)
    return {"items": await news.categories(db)}
