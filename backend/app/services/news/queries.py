"""Public and administrator news reads."""

from typing import Any

from app.core.database import Executor, from_json, rows, scalar
from app.services.content.common import envelope, iso, like, page_params
from app.services.news import catalog
from app.services.news.categories import KEY_TO_LABEL, category_key

JOINED = "FROM content_entries c LEFT JOIN news_details n ON n.content_id = c.id LEFT JOIN news_sources s ON s.id = n.source_id"
CATEGORY_SQL = """COALESCE(n.category, CASE
  WHEN lower(COALESCE(c.payload->>'category', c.type)) = 'ai news' THEN 'AI News'
  WHEN lower(COALESCE(c.payload->>'category', c.type)) = 'technology news' THEN 'Technology News'
  WHEN lower(COALESCE(c.payload->>'category', c.type)) = 'hackathons' THEN 'Hackathons'
  WHEN lower(COALESCE(c.payload->>'category', c.type)) = 'events and opportunities' THEN 'Events and Opportunities'
  WHEN lower(COALESCE(c.payload->>'category', c.type)) ~ 'achiev|award|contest' THEN 'Achievements'
  WHEN lower(COALESCE(c.payload->>'category', c.type)) ~ 'workshop|training|lab' THEN 'Workshops'
  WHEN lower(COALESCE(c.payload->>'category', c.type)) ~ 'announc|update' THEN 'Announcements'
  ELSE 'Events' END)"""
ARCHIVED_SQL = (
    "COALESCE(n.archived, FALSE) OR COALESCE(COALESCE(n.auto_archive, FALSE) AND "
    "COALESCE(NULLIF(n.opportunity->>'endDate', '')::timestamptz, n.expires_at) <= NOW(), FALSE)"
)
PUBLIC_SQL = f"""c.page_key = 'news' AND c.status = 'published'
  AND (n.content_id IS NULL OR (n.approval = 'approved' AND (n.source_id IS NULL
       OR (s.enabled = TRUE AND (s.is_custom OR n.source_id = ANY(:approved))))))
  AND NOT ({ARCHIVED_SQL})"""
SCORE_SQL = """ROUND((COALESCE(n.trending_boost, 0) * 5
  + CASE WHEN COALESCE(n.trending, FALSE) THEN 50 ELSE 0 END
  + CASE WHEN COALESCE(n.featured, (c.payload->>'featured') = 'true', FALSE) THEN 20 ELSE 0 END
  + 100 * exp(-LEAST(50.0, GREATEST(0.0, extract(epoch FROM NOW() - COALESCE(n.published_at, c.published_at, c.created_at)) / 259200.0)))
  )::numeric, 2)"""
COLUMNS = f"""c.id, c.title, c.excerpt, c.body, c.status, c.payload, c.published_at AS entry_published_at, c.created_at, c.updated_at,
  n.source_id, n.canonical_url, n.approval, n.featured, n.trending, n.trending_boost, n.archived, n.auto_archive, n.expires_at,
  s.name AS db_source_name, s.homepage AS db_homepage, s.attribution AS db_attribution, COALESCE(s.is_custom, FALSE) AS source_custom,
  n.opportunity, n.content_type, n.collected_at, n.published_at AS source_published_at,
  {CATEGORY_SQL} AS category_label, {SCORE_SQL} AS trending_score"""


def public_item(row: dict) -> dict:
    source = catalog.source(row.get("source_id"))
    label = row["category_label"]
    if not source and row.get("source_custom"):
        source = {
            "name": row.get("db_source_name") or "News source",
            "homepage": row.get("db_homepage"),
            "attribution": row.get("db_attribution") or f"Source: {row.get('db_source_name')}",
        }
    return {
        "id": row["id"],
        "title": row["title"],
        "summary": row.get("excerpt") or "",
        "category": category_key(label),
        "category_label": label,
        "source_name": source["name"] if source else catalog.MANUAL_ATTRIBUTION,
        "source_url": source.get("homepage") if source else None,
        "original_url": row.get("canonical_url"),
        "published_at": iso(row.get("source_published_at") or row.get("entry_published_at") or row.get("created_at")),
        "attribution": (source or {}).get("attribution") or catalog.MANUAL_ATTRIBUTION,
        "trending_score": float(row.get("trending_score") or 0),
    }


def admin_item(row: dict) -> dict:
    item = public_item(row)
    payload = from_json(row.get("payload"), {}) or {}
    item.update(
        {
            "body": row.get("body") or "",
            "status": row["status"],
            "approval": row.get("approval") or "approved",
            "source_id": row.get("source_id"),
            "is_manual": row.get("source_id") is None,
            "featured": bool(row["featured"] if row.get("featured") is not None else payload.get("featured")),
            "trending": bool(row.get("trending")),
            "trending_boost": int(row.get("trending_boost") or 0),
            "archived": bool(row.get("archived")),
            "auto_archive": row.get("auto_archive") if row.get("auto_archive") is not None else True,
            "expires_at": row.get("expires_at"),
            "opportunity": from_json(row.get("opportunity"), {}) or {},
            "content_type": row.get("content_type") or "manual",
            "collected_at": row.get("collected_at"),
            "created_at": row.get("created_at"),
            "updated_at": row.get("updated_at"),
        }
    )
    return item


def _public_filters(category: str | None, q: str | None, source: str | None) -> tuple[str, dict[str, Any]]:
    clauses = [PUBLIC_SQL]
    params: dict[str, Any] = {"approved": catalog.APPROVED_IDS}
    if category:
        params["category"] = KEY_TO_LABEL.get(category, category)
        clauses.append(f"{CATEGORY_SQL} = :category")
    if q:
        params["q"] = like(q.strip())
        clauses.append("(c.title ILIKE :q OR c.excerpt ILIKE :q)")
    if source:
        if source == "manual":
            clauses.append("n.source_id IS NULL")
        else:
            params["source"] = source
            clauses.append("n.source_id = :source")
    return " AND ".join(clauses), params


async def public_list(
    db: Executor, *, category: str | None = None, q: str | None = None, source: str | None = None, page: int = 1, page_size: int = 12
) -> dict:
    page, page_size, offset = page_params(page, page_size)
    where, params = _public_filters(category, q, source)
    total = await scalar(db, f"SELECT count(*) {JOINED} WHERE {where}", params)
    found = await rows(
        db,
        f"""SELECT {COLUMNS} {JOINED} WHERE {where}
        ORDER BY COALESCE(n.featured, (c.payload->>'featured') = 'true', FALSE) DESC,
                 COALESCE(n.published_at, c.published_at, c.created_at) DESC, c.id LIMIT :limit OFFSET :offset""",
        {**params, "limit": page_size, "offset": offset},
    )
    return envelope([public_item(row) for row in found], total, page, page_size)


async def trending(db: Executor, limit: int = 6) -> list[dict]:
    where, params = _public_filters(None, None, None)
    found = await rows(
        db,
        f"""SELECT {COLUMNS} {JOINED} WHERE {where}
        AND (COALESCE(n.trending, FALSE) OR COALESCE(n.published_at, c.published_at, c.created_at) > NOW() - INTERVAL '60 days')
        ORDER BY trending_score DESC, c.id LIMIT :limit""",
        {**params, "limit": limit},
    )
    return [public_item(row) for row in found]


async def categories(db: Executor) -> list[dict]:
    where, params = _public_filters(None, None, None)
    found = await rows(db, f"SELECT {CATEGORY_SQL} AS label, count(*) AS count {JOINED} WHERE {where} GROUP BY 1 ORDER BY 2 DESC, 1", params)
    return [{"key": category_key(row["label"]), "label": row["label"], "count": int(row["count"])} for row in found]


async def admin_list(
    db: Executor,
    *,
    approval: str | None,
    status: str | None,
    category: str | None,
    source: str | None,
    q: str | None,
    trending_only: bool,
    page: int,
    page_size: int,
) -> dict:
    page, page_size, offset = page_params(page, page_size, 100)
    clauses = ["c.page_key = 'news'"]
    params: dict[str, Any] = {}
    if approval:
        params["approval"] = approval
        clauses.append("COALESCE(n.approval, 'approved') = :approval")
    if status:
        params["status"] = status
        clauses.append("c.status = :status")
    if category:
        params["category"] = KEY_TO_LABEL.get(category, category)
        clauses.append(f"{CATEGORY_SQL} = :category")
    if source:
        if source == "manual":
            clauses.append("n.source_id IS NULL")
        else:
            params["source"] = source
            clauses.append("n.source_id = :source")
    if q:
        params["q"] = like(q.strip())
        clauses.append("(c.title ILIKE :q OR c.excerpt ILIKE :q)")
    if trending_only:
        clauses.append("COALESCE(n.trending, FALSE)")
    where = " AND ".join(clauses)
    total = await scalar(db, f"SELECT count(*) {JOINED} WHERE {where}", params)
    found = await rows(
        db,
        f"SELECT {COLUMNS} {JOINED} WHERE {where} ORDER BY c.updated_at DESC, c.id LIMIT :limit OFFSET :offset",
        {**params, "limit": page_size, "offset": offset},
    )
    return envelope([admin_item(row) for row in found], total, page, page_size)


async def admin_get(db: Executor, entry_id: str) -> dict | None:
    found = await rows(db, f"SELECT {COLUMNS} {JOINED} WHERE c.id = :id AND c.page_key = 'news'", {"id": entry_id})
    return admin_item(found[0]) if found else None
