"""Student portal content reads: gallery (BOTH/STUDENTS_ONLY), achievements (visible or linked) and news."""

from typing import Literal

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import NO_STORE, require_student
from app.core.database import get_session
from app.services.content import public
from app.services.content.common import not_found
from app.services.news import queries as news

router = APIRouter()
PREFIX = "/student"
TAGS = ["student-content"]


@router.get("/gallery")
async def student_gallery(response: Response, kind: Literal["event", "achievement", "general"] | None = None,
                          media: Literal["photo", "video"] | None = None, album: str | None = Query(None, max_length=100),
                          year: int | None = Query(None, ge=1990, le=2200), q: str | None = Query(None, max_length=200),
                          page: int = Query(1, ge=1, le=10000), page_size: int = Query(24, ge=1, le=50),
                          user: dict = Depends(require_student), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    return await public.gallery_items(db, kind=kind, media=media, album=album, year=year, q=q, page=page, page_size=page_size,
                                      audience="students")


@router.get("/gallery/albums")
async def student_albums(response: Response, kind: Literal["event", "achievement", "general"] | None = None,
                         q: str | None = Query(None, max_length=200), page: int = Query(1, ge=1, le=10000),
                         page_size: int = Query(12, ge=1, le=50), user: dict = Depends(require_student),
                         db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    return await public.albums(db, kind=kind, q=q, page=page, page_size=page_size, audience="students")


@router.get("/gallery/albums/{slug}")
async def student_album(slug: str, response: Response, user: dict = Depends(require_student),
                        db: AsyncSession = Depends(get_session)) -> dict:
    found = await public.album_detail(db, slug[:100], audience="students")
    if not found:
        raise not_found("Album")
    response.headers.update(NO_STORE)
    return found


@router.get("/achievements")
async def student_achievements(response: Response, page: int = Query(1, ge=1, le=10000), page_size: int = Query(24, ge=1, le=50),
                               user: dict = Depends(require_student), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    return await public.student_achievements(db, user["id"], page=page, page_size=page_size)


@router.get("/news")
async def student_news(response: Response, category: str | None = Query(None, max_length=60), q: str | None = Query(None, max_length=200),
                       source: str | None = Query(None, max_length=60), page: int = Query(1, ge=1, le=10000),
                       page_size: int = Query(12, ge=1, le=50), user: dict = Depends(require_student),
                       db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    return await news.public_list(db, category=category, q=q, source=source, page=page, page_size=page_size)
