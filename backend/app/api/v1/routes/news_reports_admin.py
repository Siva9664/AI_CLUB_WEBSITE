"""Administrator news reports: generate, preview, edit, review, publish, versions, schedules and generation history.

All endpoints require ``content:news`` (the permission that already governs news, sources and approvals). Every
change is audit-logged by the service. Generation is rate-limited per administrator and per hour, because a narrative
report calls a paid provider.
"""

from typing import Any, Literal

from fastapi import APIRouter, Body, Depends, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import NO_STORE, require_permission
from app.core import ratelimit
from app.core.config import settings
from app.core.database import get_session
from app.services.news.reports import narrative, store

router = APIRouter()
PREFIX = "/admin/content/news/reports"
TAGS = ["admin-news-reports"]
editor = require_permission("content:news")
Kind = Literal["daily", "weekly", "monthly", "category", "research"]


class Action(BaseModel):
    note: str | None = Field(default=None, max_length=1000)
    version: int | None = Field(default=None, ge=1)


class Regenerate(BaseModel):
    method: Literal["digest", "narrative"] = "digest"
    version: int | None = Field(default=None, ge=1)


async def _limit_generation(db: AsyncSession, user: dict) -> None:
    await ratelimit.enforce(
        db, ratelimit.bucket_key("news-report-generate", user["id"]), 6, 60, "Reports were generated recently. Try again in a minute."
    )
    await ratelimit.enforce(db, ratelimit.bucket_key("news-report-generate-hour"), 60, 3600, "Too many reports were generated this hour.")
    await db.commit()


def _kind(body: dict) -> str:
    kind = body.get("kind")
    return kind if isinstance(kind, str) else ""


@router.get("")
async def list_reports(
    response: Response,
    status: Literal["draft", "in_review", "approved", "rejected", "published", "unpublished", "archived"] | None = None,
    kind: Kind | None = None,
    q: str | None = Query(None, max_length=200),
    page: int = Query(1, ge=1, le=10000),
    page_size: int = Query(20, ge=1, le=100),
    user: dict = Depends(editor),
    db: AsyncSession = Depends(get_session),
) -> dict:
    response.headers.update(NO_STORE)
    return await store.admin_list(db, status=status, kind=kind, q=q, page=page, page_size=page_size)


@router.post("", status_code=201)
async def generate(
    response: Response, body: dict[str, Any] = Body(...), user: dict = Depends(editor), db: AsyncSession = Depends(get_session)
) -> dict:
    kind = _kind(body)
    period, scope, category = await store.request_scope(db, kind, body)
    method = store.request_method(body)
    title = store.request_title(body)
    await _limit_generation(db, user)
    result = await store.generate(db, period, scope, method, trigger="admin", actor_id=user["id"], title=title, category=category)
    if result["status"] == "duplicate":
        raise store.fail(
            409, f"A {kind} report for this period already exists ({result['slug']}). Open it to regenerate or edit it.", "REPORT_EXISTS"
        )
    if result["status"] == "empty":
        raise store.fail(422, "No published articles match this period and scope, so there is nothing to report.", "NO_ARTICLES")
    response.headers.update(NO_STORE)
    report = await store.admin_get(db, result["report_id"])
    return {**report, "fallback_reason": result.get("fallback_reason")}


@router.post("/preview")
async def preview(
    response: Response, body: dict[str, Any] = Body(...), user: dict = Depends(editor), db: AsyncSession = Depends(get_session)
) -> dict:
    period, scope, category = await store.request_scope(db, _kind(body), body)
    method = store.request_method(body)
    title = store.request_title(body)
    await _limit_generation(db, user)
    response.headers.update(NO_STORE)
    return await store.preview(db, period, scope, method, actor_id=user["id"], title=title, category=category)


@router.get("/schedules")
async def schedules(response: Response, user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    provider = narrative.configured()
    return {
        "items": await store.schedules(db),
        "provider": {
            "configured": provider,
            "model": narrative.model_for(provider) if provider else None,
            "daily_call_limit": settings.news_report_daily_llm_calls,
            "calls_last_day": await store.llm_calls_last_day(db),
        },
    }


@router.put("/schedules/{kind}")
async def update_schedule(
    kind: Literal["daily", "weekly", "monthly"],
    body: dict[str, Any] = Body(...),
    user: dict = Depends(editor),
    db: AsyncSession = Depends(get_session),
) -> dict:
    result = await store.update_schedule(db, kind, body, user["id"])
    await db.commit()
    return result


@router.get("/runs")
async def runs(
    response: Response,
    page: int = Query(1, ge=1, le=10000),
    page_size: int = Query(20, ge=1, le=100),
    user: dict = Depends(editor),
    db: AsyncSession = Depends(get_session),
) -> dict:
    response.headers.update(NO_STORE)
    return await store.runs(db, page, page_size)


@router.get("/{report_id}")
async def get_report(
    report_id: str,
    response: Response,
    version: int | None = Query(None, ge=1),
    user: dict = Depends(editor),
    db: AsyncSession = Depends(get_session),
) -> dict:
    response.headers.update(NO_STORE)
    return await store.admin_get(db, report_id[:100], version)


@router.patch("/{report_id}")
async def edit_report(
    report_id: str, body: dict[str, Any] = Body(...), user: dict = Depends(editor), db: AsyncSession = Depends(get_session)
) -> dict:
    result = await store.edit(db, report_id[:100], body, user["id"])
    await db.commit()
    return {**await store.admin_get(db, report_id[:100]), "saved_version": result["version"]}


@router.post("/{report_id}/regenerate")
async def regenerate(report_id: str, body: Regenerate, user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    if body.method == "narrative":
        store.request_method({"method": "narrative"})
    await _limit_generation(db, user)
    result = await store.regenerate(db, report_id[:100], body.method, user["id"], body.version)
    return {**await store.admin_get(db, report_id[:100]), "fallback_reason": result.get("fallback_reason")}


@router.post("/{report_id}/{action}")
async def transition(
    report_id: str,
    action: Literal["submit", "approve", "reject", "publish", "unpublish", "archive", "restore"],
    body: Action | None = Body(default=None),
    user: dict = Depends(editor),
    db: AsyncSession = Depends(get_session),
) -> dict:
    body = body or Action()
    await store.transition(db, report_id[:100], action, user["id"], note=body.note, version=body.version)
    await db.commit()
    return await store.admin_get(db, report_id[:100])
