"""Public and administrator news reads."""

import base64
import binascii
from datetime import datetime
from typing import Any

from app.core.config import settings
from app.core.database import Executor, from_json, rows, scalar
from app.services.content.common import envelope, iso, like, page_params
from app.services.news import catalog, ranking
from app.services.news.categories import KEY_TO_LABEL, category_key
from app.services.news.figures import public_figure

JOINED = (
    "FROM content_entries c LEFT JOIN news_details n ON n.content_id = c.id LEFT JOIN news_sources s ON s.id = n.source_id"
    " LEFT JOIN news_illustrations ni ON ni.content_id = c.id AND ni.status = 'ready'"
)
CATEGORY_SQL = """COALESCE(n.category, CASE
  WHEN lower(COALESCE(c.payload->>'category', c.type)) = 'ai news' THEN 'AI News'
  WHEN lower(COALESCE(c.payload->>'category', c.type)) = 'technology news' THEN 'Technology News'
  WHEN lower(COALESCE(c.payload->>'category', c.type)) = 'hackathons' THEN 'Hackathons'
  WHEN lower(COALESCE(c.payload->>'category', c.type)) = 'events and opportunities' THEN 'Events and Opportunities'
  WHEN lower(COALESCE(c.payload->>'category', c.type)) ~ 'achiev|award|contest' THEN 'Achievements'
  WHEN lower(COALESCE(c.payload->>'category', c.type)) ~ 'workshop|training|lab' THEN 'Workshops'
  WHEN lower(COALESCE(c.payload->>'category', c.type)) ~ 'announc|update' THEN 'Announcements'
  ELSE 'Events' END)"""
# Archived: flagged by the archive job, or (so that reads are right even before the next run, e.g. on Vercel
# without a scheduler) past its end date or older than NEWS_ARCHIVE_DAYS while automatic archiving is on.
ARCHIVED_SQL = (
    "COALESCE(n.archived, FALSE) OR COALESCE(COALESCE(n.auto_archive, FALSE) AND ("
    "COALESCE(NULLIF(n.opportunity->>'endDate', '')::timestamptz, n.expires_at) <= NOW() "
    "OR COALESCE(n.published_at, c.published_at, c.created_at) <= NOW() - make_interval(days => :archive_days)), FALSE)"
)
VISIBLE_SQL = """c.page_key = 'news' AND c.status = 'published'
  AND (n.content_id IS NULL OR (n.approval = 'approved' AND (n.source_id IS NULL
       OR (s.enabled = TRUE AND (s.is_custom OR n.source_id = ANY(:approved))))))"""
PUBLIC_SQL = f"{VISIBLE_SQL} AND NOT ({ARCHIVED_SQL})"
SCORE_SQL = """ROUND((COALESCE(n.trending_boost, 0) * 5
  + CASE WHEN COALESCE(n.trending, FALSE) THEN 50 ELSE 0 END
  + CASE WHEN COALESCE(n.featured, (c.payload->>'featured') = 'true', FALSE) THEN 20 ELSE 0 END
  + 15 * LEAST(5, GREATEST(0, COALESCE(n.coverage, 1) - 1))
  + 100 * exp(-LEAST(50.0, GREATEST(0.0, extract(epoch FROM NOW() - COALESCE(n.published_at, c.published_at, c.created_at)) / 259200.0)))
  )::numeric, 2)"""
COLUMNS = f"""c.id, c.title, c.excerpt, c.body, c.status, c.payload, c.published_at AS entry_published_at, c.created_at, c.updated_at,
  n.source_id, n.canonical_url, n.approval, n.featured, n.trending, n.trending_boost, n.archived, n.auto_archive, n.expires_at,
  s.name AS db_source_name, s.homepage AS db_homepage, s.attribution AS db_attribution, COALESCE(s.is_custom, FALSE) AS source_custom,
  n.opportunity, n.content_type, n.collected_at, n.published_at AS source_published_at,
  COALESCE(n.tags, '{{}}') AS tags, n.image_file, n.image_url, COALESCE(n.coverage, 1) AS coverage, n.archived_at,
  COALESCE(s.show_images, FALSE) AS show_images, n.publisher, COALESCE(n.confirmed_by, '{{}}') AS confirmed_by,
  ni.file AS illustration_file, ni.alt AS illustration_alt,
  ({ARCHIVED_SQL}) AS is_archived,
  {CATEGORY_SQL} AS category_label, {SCORE_SQL} AS trending_score"""
IMAGE_PATH = "/api/v1/public/news/images/"
ILLUSTRATION_PATH = "/api/v1/public/news/illustrations/"
ILLUSTRATION_LABEL = "AI-generated illustration"
# Feed summaries the club may show: a publisher's own feed summary (feed, metadata or research-metadata sources), a
# custom source's, or the club's own text. Headline-only sources store boilerplate ("Reported by ...") instead.
BOILERPLATE = ("Update published by ", "Research preprint published on ", "Event listing discovered on ", "Reported by ")
SUMMARY_MODES = {"metadata", "feed", "research-metadata"}
LISTING_TYPES = ", ".join(f"'{kind}'" for kind in sorted(ranking.LISTINGS))
RANKING_POOL = 400
# Latest order: newest first, except that event and hackathon listings are spread out, at most one in every
# LISTING_EVERY items. A listing's date is when it was discovered (its feed date is the event's start), so a batch
# of them would otherwise fill the top of the page after every collection. A listing never moves up: its slot is
# the later of its chronological place among the news items and its spread-out place.
LISTING_EVERY = 6
_IS_LISTING = f"COALESCE(n.content_type IN ({LISTING_TYPES}), FALSE)"
_DATE = "COALESCE(n.published_at, c.published_at, c.created_at)"
_IN_GROUP = f"row_number() OVER (PARTITION BY {_IS_LISTING} ORDER BY {_DATE} DESC, c.id)"
LATEST_SLOT = (
    f"CASE WHEN {_IS_LISTING} THEN GREATEST({LISTING_EVERY} * {_IN_GROUP}, "
    f"row_number() OVER (ORDER BY {_DATE} DESC, c.id) - {_IN_GROUP}) + 0.5 ELSE {_IN_GROUP} END"
)


def _featured(row: dict) -> bool:
    return bool(row["featured"] if row.get("featured") is not None else (from_json(row.get("payload"), {}) or {}).get("featured"))


def permitted_summary(row: dict) -> str:
    """The summary that may be shown and reused: the publisher's own feed summary or the club's text, never boilerplate."""
    text = (row.get("excerpt") or "").strip()
    if not text or text.startswith(BOILERPLATE):
        return ""
    if row.get("publisher"):  # found through a search API: headline only
        return ""
    if row.get("source_id"):
        source = catalog.source(row["source_id"])
        if source is None:
            return text if row.get("source_custom") else ""
        if source.get("summaryMode") not in SUMMARY_MODES:
            return ""
    return text


def _media(row: dict, source_name: str, label: str) -> dict:
    """The story's picture: the publisher's image where its source permits showing it (credited and linked), else the
    article's stored AI illustration (labelled), else a designed cover for its category."""
    if row.get("image_file") and row.get("show_images"):
        return {
            "kind": "publisher",
            "src": IMAGE_PATH + row["image_file"],
            "alt": f"Image from {source_name} accompanying the story \u201c{row['title']}\u201d.",
            "credit": f"Image: {source_name}",
            "credit_url": row.get("canonical_url"),
        }
    if row.get("illustration_file") and row.get("illustration_alt"):
        return {
            "kind": "illustration",
            "src": ILLUSTRATION_PATH + row["illustration_file"],
            "alt": row["illustration_alt"],
            "credit": ILLUSTRATION_LABEL,
            "credit_url": None,
        }
    return {"kind": "cover", "src": None, "alt": "", "credit": None, "credit_url": None, "category": category_key(label), "label": label}


def public_item(row: dict) -> dict:
    source = catalog.source(row.get("source_id"))
    label = row["category_label"]
    if not source and row.get("source_custom"):
        source = {
            "name": row.get("db_source_name") or "News source",
            "homepage": row.get("db_homepage"),
            "attribution": row.get("db_attribution") or f"Source: {row.get('db_source_name')}",
        }
    if row.get("publisher"):
        # Found through a search API: the article belongs to its publisher; the search service is only how it was found.
        found_via = (source or {}).get("attribution") or ""
        source = {
            "name": row["publisher"],
            "homepage": f"https://{row['publisher']}",
            "attribution": f"Reported by {row['publisher']}. {found_via}".strip(),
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
        "tags": list(row.get("tags") or []),
        "image": IMAGE_PATH + row["image_file"] if row.get("image_file") and row.get("show_images") else None,
        "media": _media(row, source["name"] if source else catalog.MANUAL_ATTRIBUTION, label),
        # What the article page may show: the club's own article in full, else the publisher's permitted summary,
        # else only the headline and the link.
        "rights": "club" if not row.get("source_id") else ("summary" if permitted_summary(row) else "headline"),
        "body": (row.get("body") or "") if not row.get("source_id") else "",
        # A verified data figure, entered by a club editor with its source, on the club's own articles only.
        "figure": public_figure((from_json(row.get("payload"), {}) or {}).get("figure")) if not row.get("source_id") else None,
        "coverage": int(row.get("coverage") or 1),
        "featured": _featured(row),
        "archived": bool(row.get("is_archived")),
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
            "publisher": row.get("publisher"),
            "confirmed_by": list(row.get("confirmed_by") or []),
            "featured": bool(row["featured"] if row.get("featured") is not None else payload.get("featured")),
            "trending": bool(row.get("trending")),
            "trending_boost": int(row.get("trending_boost") or 0),
            "archived": bool(row.get("archived")),
            "archived_at": row.get("archived_at"),
            "image_url": row.get("image_url"),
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


async def category_label(db: Executor, key: str) -> str:
    """Label for a category key (built-in or administrator-managed); unknown keys are compared as given."""
    return KEY_TO_LABEL.get(key) or await scalar(db, "SELECT label FROM news_categories WHERE key = :key", {"key": key}) or key


# Content-type groups for the public list: research items and event or hackathon listings.
TYPE_GROUPS = {"research": "n.content_type = 'research'", "listing": f"COALESCE(n.content_type IN ({LISTING_TYPES}), FALSE)"}


async def _public_filters(
    db: Executor,
    category: str | None,
    q: str | None,
    source: str | None,
    *,
    tag: str | None = None,
    archived: bool = False,
    kind: str | None = None,
) -> tuple[str, dict[str, Any]]:
    clauses = [f"{VISIBLE_SQL} AND {'' if archived else 'NOT '}({ARCHIVED_SQL})"]
    params: dict[str, Any] = {"approved": catalog.APPROVED_IDS, "archive_days": settings.news_archive_days}
    if kind in TYPE_GROUPS:
        clauses.append(TYPE_GROUPS[kind])
    if category:
        params["category"] = await category_label(db, category)
        clauses.append(f"{CATEGORY_SQL} = :category")
    if q:
        params["q"] = like(q.strip())
        clauses.append("(c.title ILIKE :q OR c.excerpt ILIKE :q OR array_to_string(COALESCE(n.tags, '{}'), ' ') ILIKE :q)")
    if tag:
        params["tag"] = tag.strip().lower()
        clauses.append("EXISTS (SELECT 1 FROM unnest(COALESCE(n.tags, '{}')) AS t(tag) WHERE lower(t.tag) = :tag)")
    if source:
        if source == "manual":
            clauses.append("n.source_id IS NULL")
        else:
            params["source"] = source
            clauses.append("n.source_id = :source")
    return " AND ".join(clauses), params


async def public_list(
    db: Executor,
    *,
    category: str | None = None,
    q: str | None = None,
    source: str | None = None,
    tag: str | None = None,
    archived: bool = False,
    page: int = 1,
    page_size: int = 12,
    kind: str | None = None,
) -> dict:
    page, page_size, offset = page_params(page, page_size)
    where, params = await _public_filters(db, category, q, source, tag=tag, archived=archived, kind=kind)
    total = await scalar(db, f"SELECT count(*) {JOINED} WHERE {where}", params)
    order = (
        "COALESCE(n.published_at, c.published_at, c.created_at) DESC"
        if archived
        else f"COALESCE(n.featured, (c.payload->>'featured') = 'true', FALSE) DESC, {LATEST_SLOT}, {_DATE} DESC"
    )
    found = await rows(
        db,
        f"SELECT {COLUMNS} {JOINED} WHERE {where} ORDER BY {order}, c.id LIMIT :limit OFFSET :offset",
        {**params, "limit": page_size, "offset": offset},
    )
    return envelope([public_item(row) for row in found], total, page, page_size)


# The reader's feed: newest first by the story's own date (the publisher's publication time; for the club's own
# articles, or when a feed gives no date, the time the article was published on this site, then created), with the
# article id breaking ties, so the order is total and a cursor never skips or repeats a story.
FEED_MAX = 30


def _encode_cursor(when: Any, entry_id: str) -> str:
    raw = f"{iso(when)}|{entry_id}".encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def _decode_cursor(cursor: str) -> tuple[datetime, str] | None:
    try:
        raw = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)).decode()
        when, entry_id = raw.split("|", 1)
        moment = datetime.fromisoformat(when)
    except (ValueError, UnicodeDecodeError, binascii.Error):
        return None
    if moment.tzinfo is None or not entry_id or len(entry_id) > 100:
        return None
    return moment, entry_id


async def feed(
    db: Executor,
    *,
    category: str | None = None,
    q: str | None = None,
    tag: str | None = None,
    kind: str | None = None,
    before: str | None = None,
    limit: int = 12,
) -> dict:
    """``{items, next_cursor}``: current public stories strictly newest first. Without ``before`` the first item is
    the newest story (the lead); ``next_cursor`` continues after the last item (None at the end)."""
    limit = max(1, min(FEED_MAX, limit))
    where, params = await _public_filters(db, category, q, None, tag=tag, kind=kind)
    if before:
        position = _decode_cursor(before)
        if position is None:
            raise ValueError("Invalid cursor.")
        where += f" AND ({_DATE}, c.id) < (:before_at, :before_id)"
        params.update({"before_at": position[0], "before_id": position[1]})
    found = await rows(
        db,
        f"SELECT {COLUMNS}, {_DATE} AS feed_at {JOINED} WHERE {where} ORDER BY {_DATE} DESC, c.id DESC LIMIT :limit",
        {**params, "limit": limit + 1},
    )
    more = len(found) > limit
    found = found[:limit]
    return {
        "items": [public_item(row) for row in found],
        "next_cursor": _encode_cursor(found[-1]["feed_at"], found[-1]["id"]) if more and found else None,
    }


async def feed_head(db: Executor, *, category: str | None = None, q: str | None = None, tag: str | None = None, kind: str | None = None) -> dict:
    """The newest story's id and date, for a reader's "new stories available" check (cheap: one row, no item build)."""
    where, params = await _public_filters(db, category, q, None, tag=tag, kind=kind)
    found = await rows(db, f"SELECT c.id, {_DATE} AS feed_at {JOINED} WHERE {where} ORDER BY {_DATE} DESC, c.id DESC LIMIT 1", params)
    if not found:
        return {"id": None, "published_at": None}
    return {"id": found[0]["id"], "published_at": iso(found[0]["feed_at"])}


async def _ranked(db: Executor) -> list[dict]:
    """Public items from the last 60 days (and older ones an administrator marked), scored by ``ranking``."""
    where, params = await _public_filters(db, None, None, None)
    flagged = "COALESCE(n.trending, FALSE) OR COALESCE(n.trending_boost, 0) > 0"
    found = await rows(
        db,
        f"""SELECT {COLUMNS} {JOINED} WHERE {where}
        AND ({flagged} OR COALESCE(n.published_at, c.published_at, c.created_at) > NOW() - INTERVAL '60 days')
        ORDER BY ({flagged}) DESC, COALESCE(n.published_at, c.published_at, c.created_at) DESC, c.id LIMIT :limit""",
        {**params, "limit": RANKING_POOL},
    )
    for row in found:
        row["featured"] = _featured(row)
    return ranking.rank(found)


async def trending(db: Executor, limit: int = 6) -> list[dict]:
    """The best-scored items, at most two from one publisher or category and one event listing."""
    return [public_item(row) for row in ranking.diverse(await _ranked(db), limit)]


async def featured(db: Executor, limit: int = 3) -> list[dict]:
    """Articles an administrator marked as featured (newest first); if there are none, the top story: the best-scored
    news article or research item. An event listing is never chosen as the top story automatically."""
    where, params = await _public_filters(db, None, None, None)
    found = await rows(
        db,
        f"""SELECT {COLUMNS} {JOINED} WHERE {where} AND COALESCE(n.featured, (c.payload->>'featured') = 'true', FALSE)
        ORDER BY COALESCE(n.published_at, c.published_at, c.created_at) DESC, c.id LIMIT :limit""",
        {**params, "limit": limit},
    )
    if found:
        return [public_item(row) for row in found]
    ranked = await _ranked(db)
    stories = [row for row in ranked if row.get("content_type") not in ranking.LISTINGS]
    return [public_item(row) for row in ranking.diverse(stories or ranked, 1)]


async def public_get(db: Executor, entry_id: str) -> dict | None:
    """One public article (current or archived) with the other publishers that carried the same story."""
    where, params = await _public_filters(db, None, None, None)
    where = where.replace(f"AND NOT ({ARCHIVED_SQL})", "")
    found = await rows(db, f"SELECT {COLUMNS} {JOINED} WHERE {where} AND c.id = :id", {**params, "id": entry_id})
    if not found:
        return None
    item = public_item(found[0])
    coverage = await rows(
        db,
        "SELECT source_id, url, title, seen_at FROM news_coverage WHERE content_id = :id ORDER BY seen_at LIMIT 10",
        {"id": entry_id},
    )
    item["also_reported_by"] = [
        {
            "source_name": (catalog.source(row["source_id"]) or {}).get("name") or await _source_name(db, row["source_id"]),
            "url": row["url"],
            "title": row["title"],
        }
        for row in coverage
    ]
    return item


async def related(db: Executor, entry_id: str, limit: int = 4) -> list[dict]:
    """Current public articles like this one: sharing tags first, then the same category, newest first."""
    where, params = await _public_filters(db, None, None, None)
    base = await rows(
        db, f"SELECT {CATEGORY_SQL} AS label, COALESCE(n.tags, '{{}}') AS tags {JOINED} WHERE c.id = :id AND c.page_key = 'news'", {"id": entry_id}
    )
    if not base:
        return []
    found = await rows(
        db,
        f"""SELECT {COLUMNS} {JOINED} WHERE {where} AND c.id <> :id
              AND ({CATEGORY_SQL} = :label OR COALESCE(n.tags, '{{}}') && CAST(:tags AS text[]))
            ORDER BY cardinality(ARRAY(SELECT unnest(COALESCE(n.tags, '{{}}')) INTERSECT SELECT unnest(CAST(:tags AS text[])))) DESC,
              {_DATE} DESC, c.id LIMIT :limit""",
        {**params, "id": entry_id, "label": base[0]["label"], "tags": list(base[0]["tags"] or []), "limit": limit},
    )
    return [public_item(row) for row in found]


async def _source_name(db: Executor, source_id: str) -> str:
    return await scalar(db, "SELECT name FROM news_sources WHERE id = :id", {"id": source_id}) or "Another publisher"


async def image_visible(db: Executor, name: str) -> bool:
    """An image is served only while a visible article uses it and its source still permits images."""
    where, params = await _public_filters(db, None, None, None)
    where = where.replace(f"AND NOT ({ARCHIVED_SQL})", "")
    return bool(
        await scalar(
            db, f"SELECT 1 {JOINED} WHERE {where} AND n.image_file = :name AND COALESCE(s.show_images, FALSE) LIMIT 1", {**params, "name": name}
        )
    )


async def illustration_visible(db: Executor, name: str) -> bool:
    """An illustration is served only while a visible (current or archived) article uses it."""
    where, params = await _public_filters(db, None, None, None)
    where = where.replace(f"AND NOT ({ARCHIVED_SQL})", "")
    return bool(await scalar(db, f"SELECT 1 {JOINED} WHERE {where} AND ni.file = :name LIMIT 1", {**params, "name": name}))


async def categories(db: Executor) -> list[dict]:
    where, params = await _public_filters(db, None, None, None)
    found = await rows(db, f"SELECT {CATEGORY_SQL} AS label, count(*) AS count {JOINED} WHERE {where} GROUP BY 1 ORDER BY 2 DESC, 1", params)
    return [{"key": category_key(row["label"]), "label": row["label"], "count": int(row["count"])} for row in found]


async def tags(db: Executor, limit: int = 20) -> list[dict]:
    where, params = await _public_filters(db, None, None, None)
    found = await rows(
        db,
        f"""SELECT t.tag, count(*) AS count {JOINED} CROSS JOIN LATERAL unnest(COALESCE(n.tags, '{{}}')) AS t(tag)
            WHERE {where} GROUP BY t.tag ORDER BY 2 DESC, 1 LIMIT :limit""",
        {**params, "limit": limit},
    )
    return [{"tag": row["tag"], "count": int(row["count"])} for row in found]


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
    archived: str | None = None,
    tag: str | None = None,
) -> dict:
    page, page_size, offset = page_params(page, page_size, 100)
    clauses = ["c.page_key = 'news'"]
    params: dict[str, Any] = {"archive_days": settings.news_archive_days}
    if archived == "archived":
        clauses.append(f"({ARCHIVED_SQL})")
    elif archived == "active":
        clauses.append(f"NOT ({ARCHIVED_SQL})")
    if tag:
        params["tag"] = tag.strip().lower()
        clauses.append("EXISTS (SELECT 1 FROM unnest(COALESCE(n.tags, '{}')) AS t(tag) WHERE lower(t.tag) = :tag)")
    if approval:
        params["approval"] = approval
        clauses.append("COALESCE(n.approval, 'approved') = :approval")
    if status:
        params["status"] = status
        clauses.append("c.status = :status")
    if category:
        params["category"] = await category_label(db, category)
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
    found = await rows(
        db, f"SELECT {COLUMNS} {JOINED} WHERE c.id = :id AND c.page_key = 'news'", {"id": entry_id, "archive_days": settings.news_archive_days}
    )
    return admin_item(found[0]) if found else None
