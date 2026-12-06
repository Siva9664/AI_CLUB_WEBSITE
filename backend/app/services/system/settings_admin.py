"""Platform settings (``settings`` table, JSON-encoded values) with change history.

Only registered keys can be written; secrets stay in the server environment.
Validation rules for the legacy keys are ported from server/routes/admin.js.
"""

import json
import re
import uuid
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.core.audit import audit
from app.core.config import settings as app_settings
from app.core.database import Executor, execute, one, rows, scalar
from app.services.system.common import PageParams, fail, iso

EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
ALLOWED_PATHS = {"/", "/gallery", "/news", "/about", "/events", "/achievements", "/guests", "/contact", "/chat", "/login"}


@dataclass(frozen=True)
class Spec:
    type: str
    default: Any
    public: bool
    description: str


def _s(description: str, default: str = "", public: bool = True) -> Spec:
    return Spec("string", default, public, description)


REGISTRY: dict[str, Spec] = {
    "assessments.marks_visible_default": Spec("boolean", False, False, "Show marks to students by default when results are released"),
    "registration.enabled": Spec("boolean", False, True, "Allow self-registration (accounts are created by administrators when off)"),
    "announcement.enabled": Spec("boolean", False, True, "Show the site announcement banner"),
    "banner.enabled": Spec("boolean", False, True, "Show the site banner"),
    "maintenance.enabled": Spec("boolean", False, True, "Maintenance mode notice"),
    "news.enabled": Spec("boolean", True, True, "Show the AI news section"),
    "navigation.items": Spec("array", [], True, "Header navigation links"),
    "footer.quickLinks": Spec("array", [], True, "Footer quick links"),
    "footer.socialLinks": Spec("array", [], True, "Footer social links (HTTPS)"),
    "site.name": _s("Site name"),
    "club.name": _s("Club name"),
    "institution.name": _s("Institution name"),
    "site.description": _s("Site description"),
    "site.timezone": _s("Site timezone", "Asia/Kolkata"),
    "site.copyright": _s("Copyright line"),
    "branding.logo": _s("Logo URL"),
    "branding.dashboardLogo": _s("Dashboard logo URL"),
    "branding.favicon": _s("Favicon URL"),
    "branding.socialImage": _s("Social sharing image URL"),
    "branding.themeColor": _s("Theme colour (#rrggbb)"),
    "contact.email": _s("Contact email"),
    "contact.phone": _s("Contact phone"),
    "contact.address": _s("Contact address"),
    "contact.availability": _s("Office hours"),
    "site.url": _s("Public site URL"),
    "social.linkedin": _s("LinkedIn URL"),
    "social.instagram": _s("Instagram URL"),
    "social.github": _s("GitHub URL"),
    "seo.title": _s("SEO title"),
    "seo.description": _s("SEO description"),
    "seo.openGraphTitle": _s("Open Graph title"),
    "seo.openGraphDescription": _s("Open Graph description"),
    "seo.canonicalBase": _s("Canonical base URL"),
    "gallery.defaultVisibility": _s("Default gallery visibility", "PUBLIC"),
    "announcement.text": _s("Site announcement text"),
    "footer.description": _s("Footer description"),
    "footer.contact.email": _s("Footer contact email"),
    "footer.contact.address": _s("Footer address"),
    "footer.copyright": _s("Footer copyright"),
    "banner.text": _s("Banner text"),
}
SECRET_PATTERN = re.compile(r"(password|secret|smtp|session|token|credential|private.?key)", re.IGNORECASE)


def upload_limits() -> dict:
    return {
        "max_image_bytes": app_settings.max_image_bytes,
        "max_document_bytes": app_settings.max_document_bytes,
        "max_video_bytes": app_settings.max_video_bytes,
        "avatar_max_bytes": app_settings.max_image_bytes,
        "community_image_max_bytes": 5 * 1024 * 1024,
        "student_import_max_bytes": 2 * 1024 * 1024,
        "student_import_max_rows": 500,
    }


def _safe_url(value: str) -> bool:
    if value.startswith("/") and not value.startswith("//"):
        return True
    parts = urlsplit(value)
    return parts.scheme == "https" and bool(parts.hostname) and not parts.username


def validate(key: str, value: Any) -> Any:
    spec = REGISTRY.get(key)
    if not spec or SECRET_PATTERN.search(key):
        raise fail(422, "Invalid settings key. Secrets must remain in server environment configuration.", "INVALID_SETTING")
    expected = {"boolean": bool, "array": list, "string": str}[spec.type]
    if not isinstance(value, expected):
        raise fail(422, f"This setting must be a {spec.type}.", "INVALID_SETTING")
    if spec.type == "array" and len(value) > 12:
        raise fail(422, "Settings arrays can contain at most 12 entries.", "INVALID_SETTING")
    if isinstance(value, str):
        value = value.strip()
        if len(value) > 4000:
            raise fail(422, "Setting value is too long.", "INVALID_SETTING")
        if key.endswith(".email") and value and not EMAIL_RE.match(value):
            raise fail(422, "Enter a valid email address.", "INVALID_SETTING")
        if (
            re.search(r"(\.url|\.image|\.logo|\.favicon|canonicalBase|\.socialImage|\.dashboardLogo|^social\.)", key)
            and value
            and not _safe_url(value)
        ):
            raise fail(422, "Enter a safe HTTPS URL or same-site path.", "INVALID_SETTING")
        if key == "gallery.defaultVisibility" and value not in {"PUBLIC", "STUDENTS_ONLY", "BOTH", "PRIVATE"}:
            raise fail(422, "Choose an allowed gallery visibility.", "INVALID_SETTING")
        if key == "branding.themeColor" and value and not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
            raise fail(422, "Theme color must be a six-digit hexadecimal value.", "INVALID_SETTING")
        if key == "site.timezone":
            try:
                ZoneInfo(value)
            except (ZoneInfoNotFoundError, ValueError):
                raise fail(422, "Enter a supported timezone.", "INVALID_SETTING") from None
    if key in ("navigation.items", "footer.quickLinks"):
        for item in value:
            if (
                not isinstance(item, dict)
                or not isinstance(item.get("label"), str)
                or not 1 <= len(item["label"].strip()) <= 40
                or item.get("to") not in ALLOWED_PATHS
            ):
                raise fail(422, "Links must use approved same-site routes and a label.", "INVALID_SETTING")
    if key == "footer.socialLinks":
        if len(value) > 8:
            raise fail(422, "Use at most 8 social links.", "INVALID_SETTING")
        for item in value:
            if (
                not isinstance(item, dict)
                or not isinstance(item.get("label"), str)
                or not 1 <= len(item["label"].strip()) <= 40
                or not isinstance(item.get("url"), str)
                or not item["url"].startswith("https://")
                or not _safe_url(item["url"])
            ):
                raise fail(422, "Social links must use HTTPS URLs and have a label.", "INVALID_SETTING")
    return value


def _decode(raw: str | None) -> Any:
    if raw is None:
        return None
    try:
        return json.loads(raw)
    except ValueError:
        return raw


async def list_settings(db: Executor) -> dict:
    stored = {
        row["key"]: row
        for row in await rows(db, "SELECT s.*, u.name AS updated_by_name FROM settings s LEFT JOIN users u ON u.id = s.updated_by ORDER BY s.key")
    }
    items = []
    for key, spec in REGISTRY.items():
        row = stored.get(key)
        items.append(
            {
                "key": key,
                "type": spec.type,
                "description": spec.description,
                "managed": True,
                "is_set": row is not None,
                "value": _decode(row["value"]) if row else spec.default,
                "is_public": bool(row["is_public"]) if row else spec.public,
                "updated_at": iso(row["updated_at"]) if row else None,
                "updated_by_name": row["updated_by_name"] if row else None,
            }
        )
    for key, row in stored.items():
        if key not in REGISTRY:
            items.append(
                {
                    "key": key,
                    "type": "unknown",
                    "description": "Not managed by this API",
                    "managed": False,
                    "is_set": True,
                    "value": _decode(row["value"]),
                    "is_public": bool(row["is_public"]),
                    "updated_at": iso(row["updated_at"]),
                    "updated_by_name": row["updated_by_name"],
                }
            )
    return {"items": sorted(items, key=lambda item: item["key"]), "upload_limits": upload_limits()}


async def update_setting(db: Executor, actor: dict, key: str, value: Any, is_public: bool | None) -> dict:
    value = validate(key, value)
    spec = REGISTRY[key]
    current = await one(db, "SELECT value, is_public FROM settings WHERE key = :key FOR UPDATE", {"key": key})
    public = is_public if is_public is not None else (bool(current["is_public"]) if current else spec.public)
    encoded = json.dumps(value, separators=(",", ":"))
    if current and current["value"] == encoded and bool(current["is_public"]) == public:
        return {"key": key, "value": value, "is_public": public, "changed": False}
    await execute(
        db,
        """INSERT INTO settings (key, value, is_public, updated_at, updated_by) VALUES (:key, :value, :public, NOW(), :actor)
                         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, is_public = EXCLUDED.is_public,
                           updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by""",
        {"key": key, "value": encoded, "public": public, "actor": actor["id"]},
    )
    await execute(
        db,
        """INSERT INTO settings_history (id, key, old_value, new_value, old_is_public, new_is_public, changed_by)
                         VALUES (:id, :key, :old, :new, :old_public, :new_public, :actor)""",
        {
            "id": str(uuid.uuid4()),
            "key": key,
            "old": current["value"] if current else None,
            "new": encoded,
            "old_public": current["is_public"] if current else None,
            "new_public": public,
            "actor": actor["id"],
        },
    )
    await audit(
        db, actor["id"], "setting.updated", "setting", key, {"from": _decode(current["value"]) if current else None, "to": value, "isPublic": public}
    )
    if key == "announcement.text" and value:
        # Legacy behaviour: a new site announcement also reaches every member's inbox.
        await execute(
            db,
            """INSERT INTO notification_events (id, type, title, body, link, actor_id, recipient_id)
                             VALUES (:id, 'site_update', 'AI Club announcement', :body, '/', :actor, NULL)""",
            {"id": str(uuid.uuid4()), "body": value[:800], "actor": actor["id"]},
        )
    return {"key": key, "value": value, "is_public": public, "changed": True}


async def history(db: Executor, params: PageParams, key: str | None) -> tuple[list[dict], int]:
    where = " WHERE h.key = :key" if key else ""
    total = await scalar(db, f"SELECT count(*) FROM settings_history h{where}", {"key": key})
    found = await rows(
        db,
        f"""SELECT h.*, u.name AS changed_by_name FROM settings_history h LEFT JOIN users u ON u.id = h.changed_by
                               {where} ORDER BY h.changed_at DESC, h.id LIMIT :limit OFFSET :offset""",
        {"key": key, "limit": params.page_size, "offset": params.offset},
    )
    return [
        {
            "id": row["id"],
            "key": row["key"],
            "old_value": _decode(row["old_value"]),
            "new_value": _decode(row["new_value"]),
            "old_is_public": row["old_is_public"],
            "new_is_public": row["new_is_public"],
            "changed_by": row["changed_by"],
            "changed_by_name": row["changed_by_name"],
            "changed_at": iso(row["changed_at"]),
        }
        for row in found
    ], int(total or 0)
