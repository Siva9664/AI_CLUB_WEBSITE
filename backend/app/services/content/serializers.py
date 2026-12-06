"""Row → public contract shapes (docs/API_CONTRACT_V1.md, "Public site")."""

from typing import Any

from app.core.database import from_json
from app.services.content.common import iso, media_url


def domain(row: dict) -> dict:
    return {"id": row["id"], "title": row["title"], "summary": row["summary"] or "", "icon": row.get("icon")}


def person(row: dict) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "role_title": row["role_title"] or "",
        "department": row.get("department"),
        "bio": row.get("bio"),
        "photo_url": media_url(row.get("photo_file_id")),
        "links": [{"platform": link.get("platform"), "url": link.get("url")} for link in from_json(row.get("links"), []) or []],
    }


def project(row: dict) -> dict:
    return {
        "id": row["id"],
        "title": row["title"],
        "summary": row["summary"] or "",
        "tags": from_json(row.get("tags"), []) or [],
        "status": row["project_status"],
        "image_url": media_url(row.get("image_file_id")),
        "repo_url": row.get("repo_url"),
        "demo_url": row.get("demo_url"),
    }


def event(row: dict) -> dict:
    return {
        "id": row["id"],
        "title": row["title"],
        "summary": row["summary"] or "",
        "starts_at": iso(row["starts_at"]),
        "ends_at": iso(row.get("ends_at")),
        "venue": row.get("venue"),
        "mode": row["mode"],
        "registration_url": row.get("registration_url"),
        "image_url": media_url(row.get("image_file_id")),
        "album_slug": row.get("album_slug"),
    }


def album(row: dict) -> dict:
    return {
        "id": row["id"],
        "slug": row["slug"],
        "title": row["name"],
        "description": row.get("description") or "",
        "kind": row.get("kind") or "general",
        "event_date": iso(row.get("event_date")),
        "cover_url": media_url(row.get("cover_file_id") or row.get("first_photo_id")),
        "item_count": int(row.get("item_count") or 0),
    }


def gallery_item(row: dict) -> dict:
    media_type = row.get("media_type") or "photo"
    if media_type == "external_video":
        url, external = row.get("embed_url"), row.get("external_url")
    else:
        url, external = media_url(row.get("file_id")), None
    return {
        "id": row["id"],
        "album_slug": row.get("album_slug"),
        "title": row["title"],
        "caption": row.get("caption") or None,
        "alt_text": row.get("alt_text") or row["title"],
        "media_type": media_type,
        "url": url,
        "thumbnail_url": media_url(row.get("thumbnail_file_id")),
        "external_url": external,
        "event_date": iso(row.get("event_date") or row.get("album_event_date")),
        "credit": row.get("photographer_credit") or None,
    }


def achievement(row: dict, *, image_url: Any = None) -> dict:
    students = from_json(row.get("students"), []) or []
    return {
        "id": row["id"],
        "title": row["title"],
        "summary": row.get("description") or "",
        "event_name": row.get("event_name") or "",
        "event_date": iso(row.get("event_date")),
        "position": row.get("position") or "",
        "image_url": image_url if image_url is not None else media_url(row.get("file_id")),
        "students": [{"name": student.get("name"), "role": student.get("role")} for student in students],
    }


def faq(row: dict) -> dict:
    return {"id": row["id"], "question": row["question"], "answer": row["answer"]}
