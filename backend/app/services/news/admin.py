"""Administrator news management: manual items, publication, trending and sources."""

from datetime import datetime

from fastapi import HTTPException
from pydantic import Field, field_validator

from app.core.audit import audit
from app.core.database import Executor, as_json, execute, one, rows, scalar
from app.services.content.common import bad_request, envelope, new_id, not_found, page_params, plain_text
from app.services.content.crud import get_revision, record_revision, validate_model
from app.services.content.schemas import Strict
from app.services.news import catalog, category_admin, feeds, images, queries
from app.services.news.categories import safe_news_url, title_key
from app.services.news.figures import FigureIn
from app.services.news.tags import MAX_TAG_LENGTH, normalise_tags

MAX_ARTICLE_TAGS = 8


def _category_text(value: str) -> str:
    text = str(value or "").strip()
    if not text or len(text) > 60:
        raise ValueError("Choose a news category.")
    return text


class NewsIn(Strict):
    title: str = Field(min_length=1, max_length=220)
    summary: str = Field(default="", max_length=600)
    body: str = Field(default="", max_length=10000)
    category: str = "AI News"
    source_url: str | None = Field(default=None, max_length=2000)
    featured: bool = False
    trending: bool = False
    trending_boost: int = Field(default=0, ge=-100, le=100)
    expires_at: datetime | None = None
    auto_archive: bool = True
    archived: bool = False
    tags: list[str] = Field(default_factory=list, max_length=20)
    # A verified two-way data table drawn as an interactive 3D figure (club articles only; see figures.py).
    figure: FigureIn | None = None

    _category = field_validator("category")(_category_text)

    @field_validator("tags")
    @classmethod
    def clean_tags(cls, value: list[str]) -> list[str]:
        if any(len(str(tag)) > MAX_TAG_LENGTH for tag in value):
            raise ValueError(f"Each tag has at most {MAX_TAG_LENGTH} characters.")
        return normalise_tags(value, MAX_ARTICLE_TAGS)

    @field_validator("source_url")
    @classmethod
    def public_url(cls, value: str | None) -> str | None:
        if not value:
            return None
        safe = safe_news_url(value)
        if not safe:
            raise ValueError("Use a public HTTPS URL.")
        return safe

    @field_validator("expires_at")
    @classmethod
    def aware(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.tzinfo is None:
            raise ValueError("Timestamps must include a timezone offset.")
        return value


EDITABLE = tuple(NewsIn.model_fields)
AGGREGATED_FIXED = {"body", "source_url", "figure"}


def _values(item: dict) -> dict:
    return {
        "title": item["title"],
        "summary": item["summary"],
        "body": item["body"],
        "category": item["category_label"],
        "source_url": item["original_url"],
        "featured": item["featured"],
        "trending": item["trending"],
        "trending_boost": item["trending_boost"],
        "expires_at": item["expires_at"],
        "auto_archive": item["auto_archive"],
        "archived": item["archived"],
        "tags": item.get("tags") or [],
        "figure": item.get("figure"),
    }


async def _get(db: Executor, entry_id: str) -> dict:
    item = await queries.admin_get(db, entry_id)
    if not item:
        raise not_found("News entry")
    return item


async def _snapshot(db: Executor, entry_id: str, action: str, actor_id: str) -> int:
    item = await _get(db, entry_id)
    return await record_revision(db, "news", entry_id, action, {**_values(item), "status": item["status"], "approval": item["approval"]}, actor_id)


def _content_type(category: str) -> str:
    return "hackathon" if category == "Hackathons" else "event" if category == "Events and Opportunities" else "manual"


async def _write(db: Executor, entry_id: str, data: NewsIn, actor_id: str, *, aggregated: bool, existing: dict | None) -> None:
    payload = {
        "category": data.category,
        "featured": data.featured,
        "figure": None if aggregated or data.figure is None else data.figure.model_dump(),
    }
    await execute(
        db,
        """UPDATE content_entries SET title = :title, excerpt = :summary, body = :body,
                           payload = COALESCE(payload, '{}'::jsonb) || CAST(:payload AS jsonb), updated_by = :actor, updated_at = NOW()
                         WHERE id = :id""",
        {
            "id": entry_id,
            "title": plain_text(data.title, 220),
            "summary": plain_text(data.summary, 600),
            "body": "" if aggregated else (data.body or ""),
            "payload": as_json(payload),
            "actor": actor_id,
        },
    )
    params = {
        "id": entry_id,
        "url": existing["original_url"] if aggregated else data.source_url,
        "category": data.category,
        "content_type": (existing or {}).get("content_type") if aggregated else _content_type(data.category),
        "featured": data.featured,
        "trending": data.trending,
        "boost": data.trending_boost,
        "archived": data.archived,
        "auto_archive": data.auto_archive,
        "expires": data.expires_at,
        "title_key": title_key(data.title),
        "tags": data.tags,
    }
    await execute(
        db,
        """INSERT INTO news_details (content_id, canonical_url, category, content_type, approval, featured, trending,
                           trending_boost, archived, archived_at, auto_archive, expires_at, title_key, tags)
                         VALUES (:id, :url, :category, :content_type, 'approved', :featured, :trending, :boost, :archived,
                                 CASE WHEN :archived THEN NOW() END, :auto_archive, :expires, :title_key, CAST(:tags AS text[]))
                         ON CONFLICT (content_id) DO UPDATE SET canonical_url = EXCLUDED.canonical_url, category = EXCLUDED.category,
                           content_type = EXCLUDED.content_type, featured = EXCLUDED.featured, trending = EXCLUDED.trending,
                           trending_boost = EXCLUDED.trending_boost, archived = EXCLUDED.archived,
                           archived_at = CASE WHEN EXCLUDED.archived THEN COALESCE(news_details.archived_at, NOW()) END,
                           auto_archive = EXCLUDED.auto_archive,
                           expires_at = EXCLUDED.expires_at, title_key = EXCLUDED.title_key, tags = EXCLUDED.tags, updated_at = NOW()""",
        params,
    )


async def _url_conflict(db: Executor, url: str | None, entry_id: str) -> None:
    if url and await scalar(db, "SELECT 1 FROM news_details WHERE canonical_url = :url AND content_id <> :id", {"url": url, "id": entry_id}):
        raise HTTPException(status_code=409, detail="This source URL already exists.", headers={"X-Error-Code": "DUPLICATE_URL"})


async def create(db: Executor, actor: dict, body: dict) -> dict:
    data = validate_model(NewsIn, body, "news entry")
    data.category = await category_admin.resolve(db, data.category)
    entry_id = new_id()
    await _url_conflict(db, data.source_url, entry_id)
    await execute(
        db,
        """INSERT INTO content_entries (id, type, page_key, section_key, title, excerpt, body, payload, status, updated_by)
                         VALUES (:id, 'news', 'news', :id, :title, '', '', '{}'::jsonb, 'draft', :actor)""",
        {"id": entry_id, "title": plain_text(data.title, 220), "actor": actor["id"]},
    )
    await _write(db, entry_id, data, actor["id"], aggregated=False, existing=None)
    await _snapshot(db, entry_id, "create", actor["id"])
    await audit(db, actor["id"], "news.created", "news", entry_id, {"category": data.category})
    return await _get(db, entry_id)


async def update(db: Executor, actor: dict, entry_id: str, patch: dict, *, action: str = "update") -> dict:
    await execute(db, "SELECT id FROM content_entries WHERE id = :id AND page_key = 'news' FOR UPDATE", {"id": entry_id})
    item = await _get(db, entry_id)
    unknown = set(patch) - set(EDITABLE)
    if unknown:
        raise bad_request(f"Unknown field(s): {', '.join(sorted(unknown))}.", "VALIDATION_ERROR")
    aggregated = not item["is_manual"]
    if aggregated and AGGREGATED_FIXED & {key for key, value in patch.items() if value != _values(item).get(key)}:
        raise bad_request("Aggregated news keeps its source link and carries no body text.", "AGGREGATED_FIELD")
    values = {**_values(item), **patch}
    if aggregated:
        values["source_url"] = None  # the stored link is kept as collected (it may be plain http)
    data = validate_model(NewsIn, values, "news entry")
    data.category = await category_admin.resolve(db, data.category, allow_disabled=item["category_label"])
    if not aggregated:
        await _url_conflict(db, data.source_url, entry_id)
    await _write(db, entry_id, data, actor["id"], aggregated=aggregated, existing=item)
    revision = await _snapshot(db, entry_id, action, actor["id"])
    await audit(
        db, actor["id"], "news.restored" if action == "restore" else "news.updated", "news", entry_id, {"revision": revision, "fields": sorted(patch)}
    )
    return await _get(db, entry_id)


async def _ensure_details(db: Executor, entry_id: str) -> None:
    await execute(
        db,
        """INSERT INTO news_details (content_id, category, content_type, approval)
                         SELECT c.id, COALESCE(c.payload->>'category', 'Announcements'), 'manual', 'approved'
                         FROM content_entries c WHERE c.id = :id ON CONFLICT (content_id) DO NOTHING""",
        {"id": entry_id},
    )


async def _source_publishable(db: Executor, item: dict) -> None:
    if item["is_manual"]:
        return
    state = await one(db, "SELECT enabled, is_custom FROM news_sources WHERE id = :id FOR SHARE", {"id": item["source_id"]})
    if not state or not state["enabled"] or not (state["is_custom"] or catalog.approved(item["source_id"])):
        raise bad_request("Disabled or unverified sources cannot be published.", "SOURCE_DISABLED")


ACTIONS = ("approve", "reject", "hide", "publish", "unpublish", "archive", "unarchive")


async def moderate(db: Executor, actor: dict, entry_id: str, action: str) -> dict:
    if action not in ACTIONS:
        raise not_found("Action")
    row = await one(db, "SELECT id FROM content_entries WHERE id = :id AND page_key = 'news' FOR UPDATE", {"id": entry_id})
    if not row:
        raise not_found("News entry")
    await _ensure_details(db, entry_id)
    item = await _get(db, entry_id)
    status, approval = item["status"], item["approval"]
    if action in ("archive", "unarchive"):
        # Unarchiving also switches automatic archiving off, otherwise the next run would archive it again.
        await execute(
            db,
            """UPDATE news_details SET archived = :archived, archived_at = CASE WHEN :archived THEN NOW() END,
                 auto_archive = CASE WHEN :archived THEN auto_archive ELSE FALSE END, updated_at = NOW() WHERE content_id = :id""",
            {"id": entry_id, "archived": action == "archive"},
        )
        await _snapshot(db, entry_id, action, actor["id"])
        await audit(db, actor["id"], f"news.{action}d", "news", entry_id, {})
        return await _get(db, entry_id)
    if action == "approve":
        await _source_publishable(db, item)
        status, approval = "published", "approved"
    elif action == "reject":
        status, approval = "hidden", "rejected"
    elif action == "hide":
        status = "hidden"
    elif action == "publish":
        await _source_publishable(db, item)
        status, approval = "published", "approved"
    else:
        status = "draft"
    await execute(
        db,
        """UPDATE content_entries SET status = :status, updated_by = :actor, updated_at = NOW(),
                           published_at = CASE WHEN :status = 'published' THEN COALESCE(published_at, NOW()) ELSE published_at END
                         WHERE id = :id""",
        {"id": entry_id, "status": status, "actor": actor["id"]},
    )
    await execute(
        db, "UPDATE news_details SET approval = :approval, updated_at = NOW() WHERE content_id = :id", {"id": entry_id, "approval": approval}
    )
    await _snapshot(db, entry_id, action, actor["id"])
    await audit(db, actor["id"], f"news.{action}", "news", entry_id, {"status": status, "approval": approval})
    return await _get(db, entry_id)


async def delete(db: Executor, actor: dict, entry_id: str) -> None:
    image = await scalar(db, "SELECT image_file FROM news_details WHERE content_id = :id", {"id": entry_id})
    removed = await execute(db, "DELETE FROM content_entries WHERE id = :id AND page_key = 'news'", {"id": entry_id})
    if not removed:
        raise not_found("News entry")
    await images.remove_if_unused(db, image)
    await audit(db, actor["id"], "news.deleted", "news", entry_id, {})


async def restore(db: Executor, actor: dict, entry_id: str, revision: int) -> dict:
    snapshot = await get_revision(db, "news", entry_id, revision)
    item = await _get(db, entry_id)
    fields = {key: snapshot[key] for key in EDITABLE if key in snapshot}
    if not item["is_manual"]:
        for key in AGGREGATED_FIXED:
            fields.pop(key, None)
    return await update(db, actor, entry_id, fields, action="restore")


class SourceIn(Strict):
    name: str = Field(min_length=2, max_length=100)
    url: str = Field(max_length=500)
    homepage: str | None = Field(default=None, max_length=500)
    category: str = "AI News"
    interval_hours: int = Field(default=6, ge=1, le=168)
    attribution: str | None = Field(default=None, max_length=200)
    enabled: bool = True

    @field_validator("name", "attribution")
    @classmethod
    def clean(cls, value: str | None) -> str | None:
        return plain_text(value, 200) or None if value else value

    @field_validator("url")
    @classmethod
    def feed_url(cls, value: str) -> str:
        return feeds.validate_feed_url(value)

    @field_validator("homepage")
    @classmethod
    def homepage_url(cls, value: str | None) -> str | None:
        return feeds.validate_feed_url(value, field="Website URL") if value else None

    show_images: bool = False

    _category = field_validator("category")(_category_text)


def _custom_view(row: dict) -> dict:
    entry = feeds.source_from_row(row)
    view = catalog.public_view(entry, bool(row["enabled"]))
    view.update(
        {
            "custom": True,
            "verified": True,
            "attribution": entry["attribution"],
            "interval_hours": entry["intervalHours"],
            "terms_url": None,
            "license": None,
            "reason": None,
            "show_images": bool(row.get("show_images")),
        }
    )
    return view


async def sources(db: Executor) -> list[dict]:
    states = {
        row["id"]: row
        for row in await rows(
            db,
            """SELECT s.id, s.enabled, s.updated_at, s.show_images, s.consecutive_failures, s.last_success_at, s.last_failure_at, s.last_error,
                      l.expires_at AS next_check_after
               FROM news_sources s LEFT JOIN news_ingestion_leases l ON l.id = 'source:' || s.id AND l.expires_at > NOW()""",
        )
    }
    last = {
        row["source_id"]: row
        for row in await rows(
            db,
            """
        SELECT DISTINCT ON (source_id) COALESCE(elem->>'source_id', elem->>'sourceId') AS source_id, r.started_at, elem AS result
        FROM news_ingestion_runs r, jsonb_array_elements(r.results) elem
        WHERE jsonb_typeof(r.results) = 'array' AND COALESCE(elem->>'source_id', elem->>'sourceId') IS NOT NULL
        ORDER BY source_id, r.started_at DESC""",
        )
    }
    counts = {
        row["source_id"]: int(row["total"])
        for row in await rows(db, "SELECT source_id, count(*) AS total FROM news_details WHERE source_id IS NOT NULL GROUP BY source_id")
    }
    items = []
    for entry in catalog.SOURCES:
        view = catalog.public_view(entry, bool((states.get(entry["id"]) or {}).get("enabled")))
        view["custom"] = False
        items.append(view)
    for row in await rows(db, "SELECT * FROM news_sources WHERE is_custom ORDER BY created_at, id"):
        items.append(_custom_view(row))
    for view in items:
        latest = last.get(view["id"])
        state = states.get(view["id"]) or {}
        view["last_run"] = {"at": latest["started_at"], "result": latest["result"]} if latest else None
        view["item_count"] = counts.get(view["id"], 0)
        view["show_images"] = bool(state.get("show_images"))
        view["health"] = {
            "consecutive_failures": int(state.get("consecutive_failures") or 0),
            "last_success_at": state.get("last_success_at"),
            "last_failure_at": state.get("last_failure_at"),
            "last_error": state.get("last_error"),
            "next_check_after": state.get("next_check_after"),
        }
    return items


async def set_source_images(db: Executor, actor: dict, source_id: str, show: bool) -> dict:
    """Record that the publisher permits (or no longer permits) showing its feed images on this site."""
    if not catalog.source(source_id) and not await scalar(db, "SELECT 1 FROM news_sources WHERE id = :id AND is_custom", {"id": source_id}):
        raise not_found("News source")
    await execute(
        db,
        """INSERT INTO news_sources (id, enabled, show_images, updated_by) VALUES (:id, FALSE, :show, :actor)
           ON CONFLICT (id) DO UPDATE SET show_images = EXCLUDED.show_images, updated_by = EXCLUDED.updated_by, updated_at = NOW()""",
        {"id": source_id, "show": show, "actor": actor["id"]},
    )
    await audit(db, actor["id"], "news.source_images", "news_source", source_id, {"show_images": show})
    return {"id": source_id, "show_images": show}


async def set_source(db: Executor, actor: dict, source_id: str, enabled: bool) -> dict:
    custom = await one(db, "SELECT * FROM news_sources WHERE id = :id AND is_custom", {"id": source_id})
    entry = catalog.source(source_id)
    if not entry and not custom:
        raise not_found("News source")
    if enabled and not custom and not catalog.approved(source_id):
        raise bad_request("Only independently reviewed allowlisted sources can be enabled.", "SOURCE_UNVERIFIED")
    await execute(
        db,
        """INSERT INTO news_sources (id, enabled, updated_by) VALUES (:id, :enabled, :actor)
                         ON CONFLICT (id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = NOW()""",
        {"id": source_id, "enabled": enabled, "actor": actor["id"]},
    )
    await audit(db, actor["id"], "news.source_updated", "news_source", source_id, {"enabled": enabled})
    if custom:
        return _custom_view({**custom, "enabled": enabled})
    return {**catalog.public_view(entry, enabled), "custom": False}


async def _url_taken(db: Executor, url: str, source_id: str) -> None:
    if await scalar(db, "SELECT 1 FROM news_sources WHERE is_custom AND url = :url AND id <> :id", {"url": url, "id": source_id}) or any(
        item.get("url") == url for item in catalog.SOURCES
    ):
        raise HTTPException(status_code=409, detail="This feed is already registered.", headers={"X-Error-Code": "DUPLICATE_SOURCE"})


async def create_source(db: Executor, actor: dict, body: dict) -> dict:
    data = validate_model(SourceIn, body, "news source")
    data.category = await category_admin.resolve(db, data.category)
    source_id = "custom-" + new_id()[:10]
    await _url_taken(db, data.url, source_id)
    await execute(
        db,
        """INSERT INTO news_sources (id, enabled, is_custom, name, url, homepage, category, attribution, interval_hours, show_images, updated_by)
                         VALUES (:id, :enabled, TRUE, :name, :url, :homepage, :category, :attribution, :interval, :show_images, :actor)""",
        {
            "id": source_id,
            "enabled": data.enabled,
            "name": data.name,
            "url": data.url,
            "homepage": data.homepage,
            "category": data.category,
            "attribution": data.attribution,
            "interval": data.interval_hours,
            "show_images": data.show_images,
            "actor": actor["id"],
        },
    )
    await audit(db, actor["id"], "news.source_created", "news_source", source_id, {"url": data.url})
    return _custom_view(await one(db, "SELECT * FROM news_sources WHERE id = :id", {"id": source_id}))


async def update_source(db: Executor, actor: dict, source_id: str, patch: dict) -> dict:
    row = await one(db, "SELECT * FROM news_sources WHERE id = :id AND is_custom FOR UPDATE", {"id": source_id})
    if not row:
        raise bad_request("Only sources added by administrators can be edited.", "SOURCE_READ_ONLY")
    current = {key: row[key] for key in ("name", "url", "homepage", "category", "attribution", "interval_hours", "enabled", "show_images")}
    data = validate_model(SourceIn, {**current, **patch}, "news source")
    data.category = await category_admin.resolve(db, data.category, allow_disabled=row["category"])
    await _url_taken(db, data.url, source_id)
    await execute(
        db,
        """UPDATE news_sources SET name = :name, url = :url, homepage = :homepage, category = :category,
                           attribution = :attribution, interval_hours = :interval, enabled = :enabled, show_images = :show_images,
                           updated_by = :actor, updated_at = NOW()
                         WHERE id = :id""",
        {
            "id": source_id,
            "name": data.name,
            "url": data.url,
            "homepage": data.homepage,
            "category": data.category,
            "attribution": data.attribution,
            "interval": data.interval_hours,
            "enabled": data.enabled,
            "show_images": data.show_images,
            "actor": actor["id"],
        },
    )
    await execute(db, "DELETE FROM news_ingestion_leases WHERE id = :id", {"id": f"source:{source_id}"})
    await audit(db, actor["id"], "news.source_updated", "news_source", source_id, {"fields": sorted(patch)})
    return _custom_view(await one(db, "SELECT * FROM news_sources WHERE id = :id", {"id": source_id}))


async def delete_source(db: Executor, actor: dict, source_id: str) -> None:
    row = await one(db, "SELECT id FROM news_sources WHERE id = :id AND is_custom FOR UPDATE", {"id": source_id})
    if not row:
        raise bad_request("Only sources added by administrators can be deleted.", "SOURCE_READ_ONLY")
    if await scalar(db, "SELECT 1 FROM news_details WHERE source_id = :id LIMIT 1", {"id": source_id}):
        raise HTTPException(
            status_code=409,
            detail="This source has collected articles. Disable it instead, or delete its articles first.",
            headers={"X-Error-Code": "SOURCE_IN_USE"},
        )
    await execute(db, "DELETE FROM news_ingestion_leases WHERE id = :id", {"id": f"source:{source_id}"})
    await execute(db, "DELETE FROM news_sources WHERE id = :id", {"id": source_id})
    await audit(db, actor["id"], "news.source_deleted", "news_source", source_id, {})


async def runs(db: Executor, page: int, page_size: int) -> dict:
    page, page_size, offset = page_params(page, page_size, 100)
    total = await scalar(db, "SELECT count(*) FROM news_ingestion_runs")
    found = await rows(
        db,
        """SELECT r.id, r.trigger_type, r.mode, r.archived, r.actor_id, u.name AS actor_name, r.started_at, r.finished_at, r.status, r.results
                             FROM news_ingestion_runs r LEFT JOIN users u ON u.id = r.actor_id
                             ORDER BY r.started_at DESC LIMIT :limit OFFSET :offset""",
        {"limit": page_size, "offset": offset},
    )
    return envelope(found, total, page, page_size)
