"""Technology reports in the student portal (signed-in students): the same published reports, never cached."""

from typing import Literal

from fastapi import APIRouter, Depends, Path, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import NO_STORE, require_student
from app.core.database import get_session
from app.services.content.common import not_found
from app.services.news.reports import store

router = APIRouter()
PREFIX = "/student/news/reports"
TAGS = ["student-content"]
Kind = Literal["daily", "weekly", "monthly", "category", "research"]


@router.get("")
async def list_reports(
    response: Response,
    kind: Kind | None = None,
    category: str | None = Query(None, max_length=60),
    q: str | None = Query(None, max_length=200),
    archived: bool = False,
    page: int = Query(1, ge=1, le=10000),
    page_size: int = Query(12, ge=1, le=50),
    user: dict = Depends(require_student),
    db: AsyncSession = Depends(get_session),
) -> dict:
    response.headers.update(NO_STORE)
    return await store.public_list(db, kind=kind, category=category, q=q, archived=archived, page=page, page_size=page_size)


@router.get("/latest")
async def latest(response: Response, user: dict = Depends(require_student), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    return await store.latest(db)


@router.get("/{slug}")
async def get_report(
    response: Response, slug: str = Path(max_length=120), user: dict = Depends(require_student), db: AsyncSession = Depends(get_session)
) -> dict:
    found = await store.public_get(db, slug)
    if not found:
        raise not_found("Report")
    response.headers.update(NO_STORE)
    return found
