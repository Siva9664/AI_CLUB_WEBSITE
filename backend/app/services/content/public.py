"""Public (and student) reads: home aggregation, gallery, achievements, statistics.

Everything is read from rows an administrator published. Lists are empty and
statistics are omitted when there is no real data.
"""

from typing import Any

from app.core.config import settings
from app.core.database import Executor, from_json, one, rows, scalar
from app.services.content import serializers
from app.services.content.common import (
    achievement_public,
    achievement_student,
    album_visible,
    envelope,
    gallery_item_visible,
    like,
    live,
    page_params,
)
from app.services.content.site import CONTENT_FLAGS_SQL, site_info
from app.services.news import catalog
from app.services.news import queries as news_queries

ITEM_HAS_MEDIA = "(g.media_type = 'external_video' OR g.file_id IS NOT NULL)"
ACHIEVEMENT_STUDENTS = """(SELECT COALESCE(json_agg(json_build_object('name', u.name, 'role', s.role) ORDER BY u.name), '[]')
   FROM achievement_students s JOIN users u ON u.id = s.student_id
   WHERE s.achievement_id = x.id AND u.role = 'student' AND u.status = 'active') AS students"""


def _gallery_where(audience: str) -> str:
    return f"{gallery_item_visible('g', 'a', audience)} AND {ITEM_HAS_MEDIA}"


async def extra_flags(db: Executor) -> dict[str, bool]:
    row = await one(
        db,
        f"""SELECT
        EXISTS (SELECT 1 FROM achievements x WHERE {achievement_public("x")}) AS achievements,
        EXISTS (SELECT 1 FROM gallery_items g LEFT JOIN gallery_albums a ON a.id = g.album_id WHERE {_gallery_where("public")}) AS gallery,
        EXISTS (SELECT 1 {news_queries.JOINED} WHERE {news_queries.PUBLIC_SQL}) AS news""",
        {"approved": catalog.APPROVED_IDS, "archive_days": settings.news_archive_days},
    )
    flags = dict(row or {})
    return {key: bool(value) for key, value in flags.items()}


def _agg(sql: str) -> str:
    return f"(SELECT COALESCE(json_agg(r), '[]'::json) FROM ({sql}) r)"


HOME_SQL = f"""SELECT
  (SELECT published FROM cms_site_profile WHERE id = 'site') AS site,
  {_agg(f"SELECT t.* FROM cms_research_domains t WHERE {live('t')} ORDER BY t.sort_order, t.created_at LIMIT 24")} AS domains,
  {_agg(f"SELECT t.* FROM cms_people t WHERE t.kind = 'team' AND {live('t')} ORDER BY t.sort_order, t.created_at LIMIT 60")} AS team,
  {_agg(f"SELECT t.* FROM cms_people t WHERE t.kind = 'mentor' AND {live('t')} ORDER BY t.sort_order, t.created_at LIMIT 30")} AS mentors,
  {_agg(f"SELECT t.* FROM cms_projects t WHERE {live('t')} ORDER BY t.sort_order, t.created_at DESC LIMIT 12")} AS projects,
  {
    _agg(f'''SELECT t.*, ga.slug AS album_slug FROM cms_events t LEFT JOIN gallery_albums ga ON ga.id = t.album_id AND {album_visible("ga", "public")}
            WHERE {live("t")} AND COALESCE(t.ends_at, t.starts_at) >= NOW() ORDER BY t.starts_at LIMIT 6''')
} AS upcoming,
  {
    _agg(f'''SELECT t.*, ga.slug AS album_slug FROM cms_events t LEFT JOIN gallery_albums ga ON ga.id = t.album_id AND {album_visible("ga", "public")}
            WHERE {live("t")} AND COALESCE(t.ends_at, t.starts_at) < NOW() ORDER BY t.starts_at DESC LIMIT 6''')
} AS past,
  {
    _agg(f'''SELECT x.id, x.title, x.description, x.event_name, x.event_date, x.position, x.file_id, {ACHIEVEMENT_STUDENTS}
            FROM achievements x WHERE {achievement_public("x")} ORDER BY x.event_date DESC NULLS LAST, x.created_at DESC LIMIT 6''')
} AS achievements,
  {
    _agg(f'''SELECT g.*, a.slug AS album_slug, a.event_date AS album_event_date FROM gallery_items g LEFT JOIN gallery_albums a ON a.id = g.album_id
            WHERE {_gallery_where("public")} ORDER BY g.featured DESC, g.published_at DESC NULLS LAST, g.sort_order LIMIT 8''')
} AS gallery,
  (SELECT row_to_json(f) FROM ({CONTENT_FLAGS_SQL}) f) AS flags,
  (SELECT count(*) FROM cms_projects t WHERE {live("t")}) AS projects_count,
  (SELECT count(*) FROM cms_events t WHERE {live("t")} AND COALESCE(t.ends_at, t.starts_at) < NOW()) AS events_count,
  (SELECT count(*) FROM users u WHERE u.role = 'student' AND u.status = 'active') AS members_count,
  (SELECT count(*) FROM achievements x WHERE {achievement_public("x")}) AS achievements_count,
  (SELECT count(*) FROM gallery_items g LEFT JOIN gallery_albums a ON a.id = g.album_id
     WHERE {_gallery_where("public")} AND g.media_type = 'photo') AS photos_count
"""

STATS = (
    ("members", "Active members", "members_count", "Active student member accounts"),
    ("projects", "Projects", "projects_count", "Published projects"),
    ("events", "Events held", "events_count", "Published past events"),
    ("achievements", "Achievements", "achievements_count", "Published public achievements"),
    ("photos", "Gallery photos", "photos_count", "Published public gallery photos"),
)


async def home(db: Executor) -> dict:
    row = await one(db, HOME_SQL) or {}
    news = (await news_queries.public_list(db, page=1, page_size=4))["items"]
    lists = {
        key: from_json(row.get(key), []) or [] for key in ("domains", "team", "mentors", "projects", "upcoming", "past", "achievements", "gallery")
    }
    flags = from_json(row.get("flags"), {}) or {}
    flags.update({"achievements": bool(lists["achievements"]), "gallery": bool(lists["gallery"]), "news": bool(news)})
    site = site_info(from_json(row.get("site"), None), flags)
    sections = site["sections"]
    stats = [
        {"key": key, "label": label, "value": int(row.get(column) or 0), "source": source}
        for key, label, column, source in STATS
        if int(row.get(column) or 0) > 0
    ]
    show = sections.get  # hidden sections return empty lists
    return {
        "site": site,
        "research_domains": [serializers.domain(item) for item in lists["domains"]] if show("domains") else [],
        "team": [serializers.person(item) for item in lists["team"]] if show("team") else [],
        "mentors": [serializers.person(item) for item in lists["mentors"]] if show("mentors") else [],
        "projects": [serializers.project(item) for item in lists["projects"]] if show("projects") else [],
        "events": {
            "upcoming": [serializers.event(item) for item in lists["upcoming"]] if show("events") else [],
            "past": [serializers.event(item) for item in lists["past"]] if show("events") else [],
        },
        "achievements": [serializers.achievement(item) for item in lists["achievements"]] if show("achievements") else [],
        "gallery_highlights": [serializers.gallery_item(item) for item in lists["gallery"]] if show("gallery") else [],
        "news_highlights": news if show("news") else [],
        "stats": stats if (from_json(row.get("site"), None) or {}).get("sections", {}).get("stats", True) else [],
    }


async def albums(db: Executor, *, kind: str | None, q: str | None, page: int, page_size: int, audience: str = "public") -> dict:
    page, page_size, offset = page_params(page, page_size)
    clauses = [album_visible("a", audience)]
    params: dict[str, Any] = {}
    if kind:
        params["kind"] = kind
        clauses.append("a.kind = :kind")
    if q:
        params["q"] = like(q.strip())
        clauses.append("(a.name ILIKE :q OR a.description ILIKE :q)")
    where = " AND ".join(clauses)
    total = await scalar(db, f"SELECT count(*) FROM gallery_albums a WHERE {where}", params)
    found = await rows(
        db,
        f"""SELECT a.*,
          (SELECT count(*) FROM gallery_items g WHERE g.album_id = a.id AND {_gallery_where(audience)}) AS item_count,
          (SELECT g.file_id FROM gallery_items g WHERE g.album_id = a.id AND g.media_type = 'photo' AND {_gallery_where(audience)}
             ORDER BY g.featured DESC, g.sort_order LIMIT 1) AS first_photo_id
        FROM gallery_albums a WHERE {where}
        ORDER BY a.sort_order, a.event_date DESC NULLS LAST, a.created_at DESC, a.id LIMIT :limit OFFSET :offset""",
        {**params, "limit": page_size, "offset": offset},
    )
    return envelope([serializers.album(row) for row in found], total, page, page_size)


async def album_detail(db: Executor, slug: str, audience: str = "public") -> dict | None:
    album = await one(
        db,
        f"""SELECT a.*,
          (SELECT count(*) FROM gallery_items g WHERE g.album_id = a.id AND {_gallery_where(audience)}) AS item_count,
          (SELECT g.file_id FROM gallery_items g WHERE g.album_id = a.id AND g.media_type = 'photo' AND {_gallery_where(audience)}
             ORDER BY g.featured DESC, g.sort_order LIMIT 1) AS first_photo_id
        FROM gallery_albums a WHERE a.slug = :slug AND {album_visible("a", audience)}""",
        {"slug": slug},
    )
    if not album:
        return None
    items = await rows(
        db,
        f"""SELECT g.*, a.slug AS album_slug, a.event_date AS album_event_date
        FROM gallery_items g JOIN gallery_albums a ON a.id = g.album_id
        WHERE a.id = :id AND {_gallery_where(audience)} ORDER BY g.sort_order, g.created_at DESC, g.id LIMIT 500""",
        {"id": album["id"]},
    )
    return {"album": serializers.album(album), "items": [serializers.gallery_item(row) for row in items]}


async def gallery_items(
    db: Executor,
    *,
    kind: str | None,
    media: str | None,
    album: str | None,
    year: int | None,
    q: str | None,
    page: int,
    page_size: int,
    audience: str = "public",
) -> dict:
    page, page_size, offset = page_params(page, page_size)
    clauses = [_gallery_where(audience)]
    params: dict[str, Any] = {}
    if kind:
        params["kind"] = kind
        clauses.append("a.kind = :kind")
    if media == "photo":
        clauses.append("g.media_type = 'photo'")
    elif media == "video":
        clauses.append("g.media_type IN ('video','external_video')")
    if album:
        params["album"] = album
        clauses.append("a.slug = :album")
    if year:
        params["year"] = year
        clauses.append("EXTRACT(YEAR FROM COALESCE(g.event_date, a.event_date, g.published_at, g.created_at)) = :year")
    if q:
        params["q"] = like(q.strip())
        clauses.append("(g.title ILIKE :q OR g.caption ILIKE :q OR g.alt_text ILIKE :q OR a.name ILIKE :q)")
    where = " AND ".join(clauses)
    base = "FROM gallery_items g LEFT JOIN gallery_albums a ON a.id = g.album_id"
    total = await scalar(db, f"SELECT count(*) {base} WHERE {where}", params)
    found = await rows(
        db,
        f"""SELECT g.*, a.slug AS album_slug, a.event_date AS album_event_date {base} WHERE {where}
        ORDER BY g.featured DESC, COALESCE(g.event_date, a.event_date) DESC NULLS LAST, g.sort_order, g.created_at DESC, g.id
        LIMIT :limit OFFSET :offset""",
        {**params, "limit": page_size, "offset": offset},
    )
    return envelope([serializers.gallery_item(row) for row in found], total, page, page_size)


async def student_achievements(db: Executor, user_id: str, *, page: int, page_size: int) -> dict:
    page, page_size, offset = page_params(page, page_size)
    where = achievement_student("x")
    params = {"user_id": user_id}
    total = await scalar(db, f"SELECT count(*) FROM achievements x WHERE {where}", params)
    found = await rows(
        db,
        f"""SELECT x.*, {ACHIEVEMENT_STUDENTS},
          EXISTS (SELECT 1 FROM achievement_students own WHERE own.achievement_id = x.id AND own.student_id = :user_id) AS is_linked,
          (SELECT own.role FROM achievement_students own WHERE own.achievement_id = x.id AND own.student_id = :user_id) AS my_role
        FROM achievements x WHERE {where}
        ORDER BY x.event_date DESC NULLS LAST, x.created_at DESC, x.id LIMIT :limit OFFSET :offset""",
        {**params, "limit": page_size, "offset": offset},
    )
    items = []
    for row in found:
        item = serializers.achievement(row)
        item.update(
            {
                "category": row.get("category") or "",
                "award_details": row.get("award_details") or "",
                "achievement_type": row.get("achievement_type"),
                "is_linked": bool(row["is_linked"]),
                "my_role": row.get("my_role"),
                "certificate_url": (f"/api/v1/media/{row['certificate_file_id']}" if row.get("certificate_file_id") and row["is_linked"] else None),
            }
        )
        items.append(item)
    return envelope(items, total, page, page_size)
