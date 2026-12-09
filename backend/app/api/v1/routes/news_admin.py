"""Administrator news management: sources, refresh, history, items and publication."""

from typing import Any, Literal

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import NO_STORE, require_permission
from app.core import ratelimit
from app.core.audit import audit
from app.core.database import get_session, scalar
from app.services.content.common import not_found
from app.services.content.crud import list_revisions
from app.services.news import admin, category_admin, discovery_admin, feeds, overview, queries, service
from app.services.news.reports import analytics

router = APIRouter()
PREFIX = "/admin/content/news"
TAGS = ["admin-news"]
editor = require_permission("content:news")


class SourceToggle(BaseModel):
    enabled: bool


class SourceTest(BaseModel):
    url: str = Field(min_length=1, max_length=500)


class SourceImages(BaseModel):
    show_images: bool


class DiscoveryDomain(BaseModel):
    domain: str = Field(min_length=3, max_length=253)
    list: Literal["allow", "block"]
    note: str | None = Field(default=None, max_length=200)


class CollectRequest(BaseModel):
    # refresh: every source whose own polling interval has passed (and administrator-added feeds at once);
    # research: the full daily run now, every feed plus the discovery searches.
    mode: Literal["refresh", "research"] = "refresh"


class ApproveEligible(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=overview.MAX_ELIGIBLE)


RESEARCH_BUDGET_SECONDS = 75  # inside Nginx's 120-second proxy read timeout, images included


class NewsBulk(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=200)
    action: Literal["hide", "publish", "unpublish", "delete", "archive", "unarchive"]


@router.get("/categories")
async def categories(response: Response, user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    return {"items": await category_admin.list_all(db)}


@router.post("/categories", status_code=201)
async def create_category(body: dict[str, Any] = Body(...), user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    result = await category_admin.create(db, user, body)
    await db.commit()
    return result


@router.patch("/categories/{key}")
async def update_category(key: str, body: dict[str, Any] = Body(...), user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    result = await category_admin.update(db, user, key, body)
    await db.commit()
    return result


@router.delete("/categories/{key}")
async def delete_category(
    key: str, reassign_to: str | None = Query(None, max_length=60), user: dict = Depends(editor), db: AsyncSession = Depends(get_session)
) -> dict:
    result = await category_admin.delete(db, user, key, reassign_to)
    await db.commit()
    return result


@router.get("/discovery/domains")
async def discovery_domains(response: Response, user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    return await discovery_admin.domains(db)


@router.post("/discovery/domains", status_code=201)
async def add_discovery_domain(body: DiscoveryDomain, user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    return await discovery_admin.add_domain(db, user, body.domain, body.list, body.note)


@router.delete("/discovery/domains/{domain}", status_code=204)
async def remove_discovery_domain(domain: str, user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> Response:
    await discovery_admin.remove_domain(db, user, domain)
    return Response(status_code=204)


@router.get("/sources")
async def sources(response: Response, user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    return {"items": await admin.sources(db)}


@router.put("/sources/{source_id}")
async def toggle_source(source_id: str, body: SourceToggle, user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    result = await admin.set_source(db, user, source_id, body.enabled)
    await db.commit()
    return result


@router.put("/sources/{source_id}/images")
async def source_images(source_id: str, body: SourceImages, user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    result = await admin.set_source_images(db, user, source_id, body.show_images)
    await db.commit()
    return result


@router.post("/sources/{source_id}/collect")
async def collect_source(source_id: str, user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    await ratelimit.enforce(db, ratelimit.bucket_key("news-collect", user["id"]), 2, 60, "Collection was triggered recently. Try again in a minute.")
    await ratelimit.enforce(db, ratelimit.bucket_key("news-collect-hour"), 10, 3600, "Too many manual collections this hour.")
    enabled = await scalar(db, "SELECT enabled FROM news_sources WHERE id = :id", {"id": source_id})
    if not enabled:
        await db.commit()
        raise HTTPException(status_code=409, detail="Enable this source before refreshing it.", headers={"X-Error-Code": "SOURCE_DISABLED"})
    result = await service.collect(db, trigger="admin", mode="source", only=source_id, actor_id=user["id"])
    if result["status"] == "skipped" and result.get("reason"):
        await db.commit()
        raise HTTPException(status_code=409, detail=result["reason"], headers={"X-Error-Code": "COLLECTION_RUNNING"})
    await audit(db, user["id"], "news.collection", "news_run", result["id"], {"status": result["status"], "source": source_id})
    await db.commit()
    return result


@router.post("/sources", status_code=201)
async def create_source(body: dict[str, Any] = Body(...), user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    result = await admin.create_source(db, user, body)
    await db.commit()
    return result


@router.post("/sources/test")
async def test_source(body: SourceTest, user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    await ratelimit.enforce(db, ratelimit.bucket_key("news-source-test", user["id"]), 10, 60, "Too many feed tests. Try again in a minute.")
    await db.commit()
    try:
        url = feeds.validate_feed_url(body.url)
    except ValueError as error:
        raise HTTPException(status_code=422, detail={"error": str(error), "code": "VALIDATION_ERROR", "issues": []}) from None
    return await service.test_feed(url)


@router.patch("/sources/{source_id}")
async def update_source(
    source_id: str, body: dict[str, Any] = Body(...), user: dict = Depends(editor), db: AsyncSession = Depends(get_session)
) -> dict:
    result = await admin.update_source(db, user, source_id, body)
    await db.commit()
    return result


@router.delete("/sources/{source_id}", status_code=204)
async def delete_source(source_id: str, user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> Response:
    await admin.delete_source(db, user, source_id)
    await db.commit()
    return Response(status_code=204)


@router.get("/runs")
async def runs(
    response: Response,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    user: dict = Depends(editor),
    db: AsyncSession = Depends(get_session),
) -> dict:
    response.headers.update(NO_STORE)
    return await admin.runs(db, page, page_size)


@router.get("/overview")
async def news_overview(response: Response, user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    return await overview.overview(db)


@router.get("/analytics")
async def news_analytics(response: Response, user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    """Database-backed news and report metrics for the Analytics tab."""
    response.headers.update(NO_STORE)
    return await analytics.news_analytics(db)


@router.get("/review/eligible")
async def review_eligible(response: Response, user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    items = await overview.eligible(db)
    return {"items": items, "total": len(items)}


@router.post("/review/approve-eligible")
async def approve_eligible(body: ApproveEligible, user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    await ratelimit.enforce(db, ratelimit.bucket_key("news-approve-eligible", user["id"]), 5, 300, "Too many bulk approvals. Try again shortly.")
    result = await overview.approve_eligible(db, user, body.ids)
    await db.commit()
    return result


@router.post("/collect")
async def collect(body: CollectRequest | None = Body(default=None), user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    research = bool(body and body.mode == "research")
    await ratelimit.enforce(db, ratelimit.bucket_key("news-collect", user["id"]), 2, 60, "Collection was triggered recently. Try again in a minute.")
    await ratelimit.enforce(db, ratelimit.bucket_key("news-collect-hour"), 10, 3600, "Too many manual collections this hour.")
    if research:
        # A full research run polls every publisher at once, so it is limited more tightly than a refresh.
        await ratelimit.enforce(db, ratelimit.bucket_key("news-research"), 1, 600, "News research ran in the last 10 minutes. Try again later.")
        await ratelimit.enforce(db, ratelimit.bucket_key("news-research-day"), 6, 86400, "News research already ran 6 times today.")
        result = await service.collect(db, trigger="admin", mode="daily", actor_id=user["id"], time_budget=RESEARCH_BUDGET_SECONDS, image_budget=15)
    else:
        result = await service.collect(db, trigger="admin", mode="manual", actor_id=user["id"])
    if result["status"] == "skipped" and result.get("reason"):
        await db.commit()
        raise HTTPException(status_code=409, detail=result["reason"], headers={"X-Error-Code": "COLLECTION_RUNNING"})
    await audit(db, user["id"], "news.collection", "news_run", result["id"], {"status": result["status"], "mode": result.get("mode")})
    await db.commit()
    return result


@router.get("/items")
async def list_items(
    response: Response,
    approval: Literal["pending", "approved", "rejected"] | None = None,
    status: Literal["draft", "published", "hidden"] | None = None,
    category: str | None = Query(None, max_length=60),
    source: str | None = Query(None, max_length=60),
    q: str | None = Query(None, max_length=200),
    trending: bool = False,
    archived: Literal["active", "archived"] | None = None,
    tag: str | None = Query(None, max_length=40),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    user: dict = Depends(editor),
    db: AsyncSession = Depends(get_session),
) -> dict:
    response.headers.update(NO_STORE)
    return await queries.admin_list(
        db,
        approval=approval,
        status=status,
        category=category,
        source=source,
        q=q,
        trending_only=trending,
        archived=archived,
        tag=tag,
        page=page,
        page_size=page_size,
    )


@router.post("/items", status_code=201)
async def create_item(body: dict[str, Any] = Body(...), user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    result = await admin.create(db, user, body)
    await db.commit()
    return result


@router.post("/items/bulk")
async def bulk(body: NewsBulk, user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    results = []
    for entry_id in dict.fromkeys(body.ids):
        try:
            if body.action == "delete":
                await admin.delete(db, user, entry_id)
            else:
                await admin.moderate(db, user, entry_id, body.action)
            results.append({"id": entry_id, "ok": True})
        except HTTPException as error:
            results.append({"id": entry_id, "ok": False, "error": error.detail if isinstance(error.detail, str) else "Failed."})
    await db.commit()
    return {"results": results, "succeeded": sum(1 for item in results if item["ok"])}


@router.get("/items/{entry_id}")
async def get_item(entry_id: str, response: Response, user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    item = await queries.admin_get(db, entry_id)
    if not item:
        raise not_found("News entry")
    return item


@router.patch("/items/{entry_id}")
async def update_item(entry_id: str, body: dict[str, Any] = Body(...), user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    result = await admin.update(db, user, entry_id, body)
    await db.commit()
    return result


@router.delete("/items/{entry_id}", status_code=204)
async def delete_item(entry_id: str, user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> Response:
    await admin.delete(db, user, entry_id)
    await db.commit()
    return Response(status_code=204)


@router.post("/items/{entry_id}/{action}")
async def moderate(
    entry_id: str,
    action: Literal["approve", "reject", "hide", "publish", "unpublish", "archive", "unarchive"],
    user: dict = Depends(editor),
    db: AsyncSession = Depends(get_session),
) -> dict:
    result = await admin.moderate(db, user, entry_id, action)
    await db.commit()
    return result


@router.get("/items/{entry_id}/revisions")
async def revisions(entry_id: str, response: Response, user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    return {"items": await list_revisions(db, "news", entry_id)}


@router.post("/items/{entry_id}/revisions/{revision}/restore")
async def restore(entry_id: str, revision: int, user: dict = Depends(editor), db: AsyncSession = Depends(get_session)) -> dict:
    result = await admin.restore(db, user, entry_id, revision)
    await db.commit()
    return result
