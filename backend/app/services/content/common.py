"""Shared helpers for CMS and public content: validation, pagination and visibility SQL."""

import ipaddress
import re
import unicodedata
import uuid
from datetime import date, datetime
from typing import Any
from urllib.parse import urlsplit

from fastapi import HTTPException

FIXED_SITE = {
    "club_name": "SIET AI Club",
    "institution": "Sri Shakthi Institute of Engineering and Technology",
    "location": "Coimbatore, Tamil Nadu, India",
}
# Existing club logo asset shipped with the frontend (used until an admin selects an uploaded logo).
DEFAULT_LOGO_URL = "/ai-club-new-logo.png"
MEDIA_PREFIX = "/api/v1/media/"

VISIBILITIES = ("PUBLIC", "STUDENTS_ONLY", "BOTH", "PRIVATE")


def new_id() -> str:
    return str(uuid.uuid4())


def media_url(file_id: str | None) -> str | None:
    return f"{MEDIA_PREFIX}{file_id}" if file_id else None


def iso(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return str(value)


def plain_text(value: Any, limit: int = 600) -> str:
    """Strip markup and control characters and collapse whitespace."""
    text = re.sub(r"<[^>]*>", " ", str(value if value is not None else ""))
    text = "".join(" " if (ord(char) < 32 or ord(char) == 127) else char for char in text)
    return re.sub(r"\s+", " ", text).strip()[:limit]


def clean_multiline(value: str | None, limit: int) -> str | None:
    if value is None:
        return None
    text = "".join(char for char in str(value) if char in "\n\t" or (ord(char) >= 32 and ord(char) != 127))
    text = re.sub(r"\r\n?", "\n", text).strip()
    return text[:limit] or None


def slugify(value: str, limit: int = 60) -> str:
    text = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode("ascii").lower()
    text = re.sub(r"[^a-z0-9]+", "-", text).strip("-")[:limit].strip("-")
    return text or "item"


def safe_https_url(value: str | None, *, field: str = "URL") -> str | None:
    """Validate an outbound link: absolute HTTPS, public hostname, no credentials."""
    if value is None:
        return None
    value = value.strip()
    if not value:
        return None
    if len(value) > 500:
        raise ValueError(f"{field} is too long.")
    parts = urlsplit(value)
    host = (parts.hostname or "").lower()
    if parts.scheme != "https" or not host or parts.username or parts.password:
        raise ValueError(f"{field} must be an absolute https:// link.")
    if parts.port not in (None, 443):
        raise ValueError(f"{field} must use the default HTTPS port.")
    try:
        ipaddress.ip_address(host.strip("[]"))
    except ValueError:
        pass
    else:
        raise ValueError(f"{field} must use a domain name, not an IP address.")
    if "." not in host or host.endswith((".local", ".internal", ".localhost", ".test", ".invalid")) or host == "localhost":
        raise ValueError(f"{field} must point to a public website.")
    return value


def page_params(page: int, page_size: int, max_size: int = 50) -> tuple[int, int, int]:
    page = max(1, int(page or 1))
    page_size = max(1, min(max_size, int(page_size or 12)))
    return page, page_size, (page - 1) * page_size


def envelope(items: list, total: int, page: int, page_size: int) -> dict:
    return {"items": items, "total": int(total or 0), "page": page, "page_size": page_size}


def like(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped[:200]}%"


def not_found(label: str = "Item") -> HTTPException:
    return HTTPException(status_code=404, detail=f"{label} not found.")


def bad_request(message: str, code: str = "INVALID_REQUEST") -> HTTPException:
    return HTTPException(status_code=400, detail=message, headers={"X-Error-Code": code})


# --- visibility SQL fragments -------------------------------------------------

def live(alias: str) -> str:
    """Published (or scheduled and due) rows of the CMS tables."""
    return (f"({alias}.status IN ('published','scheduled') AND {alias}.published_at IS NOT NULL "
            f"AND {alias}.published_at <= NOW())")


def _gallery_window(alias: str) -> str:
    return (f"{alias}.status IN ('published','scheduled') AND ({alias}.published_at IS NULL OR {alias}.published_at <= NOW()) "
            f"AND ({alias}.expires_at IS NULL OR {alias}.expires_at > NOW())")


def album_visible(alias: str, audience: str) -> str:
    vis = "('PUBLIC','BOTH')" if audience == "public" else "('BOTH','STUDENTS_ONLY')"
    return f"({_gallery_window(alias)} AND {alias}.visibility IN {vis})"


def gallery_item_visible(item: str, album: str, audience: str) -> str:
    """Legacy-compatible gallery visibility: the item and (if any) its album must both be visible."""
    vis = "('PUBLIC','BOTH')" if audience == "public" else "('BOTH','STUDENTS_ONLY')"
    return (f"({_gallery_window(item)} AND {item}.visibility IN {vis} "
            f"AND ({album}.id IS NULL OR {album_visible(album, audience)}))")


def achievement_public(alias: str) -> str:
    # is_public is kept in sync for the legacy service; both must allow public display.
    return f"({alias}.status = 'published' AND {alias}.visibility IN ('PUBLIC','BOTH') AND {alias}.is_public = TRUE)"


def achievement_student(alias: str, user_param: str = ":user_id") -> str:
    linked = f"EXISTS (SELECT 1 FROM achievement_students own WHERE own.achievement_id = {alias}.id AND own.student_id = {user_param})"
    return (f"({alias}.status = 'published' AND ({alias}.visibility = 'STUDENTS_ONLY' "
            f"OR ({alias}.visibility IN ('PUBLIC','BOTH') AND {alias}.is_public = TRUE) OR {linked}))")
