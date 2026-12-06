"""Site profile: a draft edited by administrators and a published snapshot shown publicly."""

import re
from typing import Any

from fastapi import HTTPException
from pydantic import Field, field_validator

from app.core.audit import audit
from app.core.database import Executor, as_json, execute, from_json, one, scalar
from app.core.permissions import has_permission
from app.services.content.common import DEFAULT_LOGO_URL, FIXED_SITE, live, media_url, safe_https_url
from app.services.content.crud import get_revision, record_revision, validate_model
from app.services.content.entities import check_file
from app.services.content.schemas import Link, Strict
from app.services.media.access import sync_public_flags

SECTION_KEYS = ("about", "domains", "team", "mentors", "projects", "events", "achievements", "gallery", "news", "stats", "contact")
ABOUT_FIELDS = {"introduction", "vision", "mission", "objectives"}
EMAIL = re.compile(r"^[^\s@<>\"']{1,64}@[A-Za-z0-9.-]{1,180}\.[A-Za-z]{2,24}$")
PHONE = re.compile(r"^\+?[0-9][0-9 ()-]{5,24}$")


class Contact(Strict):
    email: str | None = Field(default=None, max_length=254)
    phone: str | None = Field(default=None, max_length=30)
    address: str | None = Field(default=None, max_length=500)
    map_url: str | None = Field(default=None, max_length=500)
    office_hours: str | None = Field(default=None, max_length=200)

    @field_validator("email")
    @classmethod
    def valid_email(cls, value: str | None) -> str | None:
        if value and not EMAIL.match(value):
            raise ValueError("Enter a valid email address.")
        return value or None

    @field_validator("phone")
    @classmethod
    def valid_phone(cls, value: str | None) -> str | None:
        if value and not PHONE.match(value):
            raise ValueError("Enter a valid phone number.")
        return value or None

    @field_validator("map_url")
    @classmethod
    def valid_map(cls, value: str | None) -> str | None:
        return safe_https_url(value, field="Map link") if value else None


class SiteDraft(Strict):
    tagline: str | None = Field(default=None, max_length=160)
    introduction: str | None = Field(default=None, max_length=5000)
    vision: str | None = Field(default=None, max_length=2000)
    mission: str | None = Field(default=None, max_length=2000)
    objectives: list[str] = Field(default_factory=list, max_length=20)
    contact: Contact = Field(default_factory=Contact)
    socials: list[Link] = Field(default_factory=list, max_length=12)
    sections: dict[str, bool] = Field(default_factory=dict)
    logo_file_id: str | None = Field(default=None, max_length=64)

    @field_validator("objectives")
    @classmethod
    def clean_objectives(cls, values: list[str]) -> list[str]:
        cleaned = [value.strip() for value in values if value and value.strip()]
        if any(len(value) > 300 for value in cleaned):
            raise ValueError("Each objective must be at most 300 characters.")
        return cleaned

    @field_validator("sections")
    @classmethod
    def known_sections(cls, values: dict[str, bool]) -> dict[str, bool]:
        unknown = set(values) - set(SECTION_KEYS)
        if unknown:
            raise ValueError(f"Unknown home sections: {', '.join(sorted(unknown))}.")
        return values


def _text(value: Any) -> str | None:
    return value.strip() if isinstance(value, str) and value.strip() else None


CONTENT_FLAGS_SQL = f"""
SELECT
  EXISTS (SELECT 1 FROM cms_research_domains t WHERE {live("t")}) AS domains,
  EXISTS (SELECT 1 FROM cms_people t WHERE t.kind = 'team' AND {live("t")}) AS team,
  EXISTS (SELECT 1 FROM cms_people t WHERE t.kind = 'mentor' AND {live("t")}) AS mentors,
  EXISTS (SELECT 1 FROM cms_projects t WHERE {live("t")}) AS projects,
  EXISTS (SELECT 1 FROM cms_events t WHERE {live("t")}) AS events
"""


def site_info(data: dict | None, flags: dict[str, bool]) -> dict:
    """Build the public ``SiteInfo`` shape. ``flags`` says which sections have published content."""
    data = data or {}
    contact = data.get("contact") or {}
    contact_out = {key: _text(contact.get(key)) for key in ("email", "phone", "address", "map_url", "office_hours")}
    about = {key: _text(data.get(key)) for key in ("introduction", "vision", "mission")}
    objectives = [item for item in (data.get("objectives") or []) if isinstance(item, str) and item.strip()]
    socials = [
        {"platform": item.get("platform"), "url": item.get("url")} for item in data.get("socials") or [] if isinstance(item, dict) and item.get("url")
    ]
    available = dict(flags)
    available["about"] = any(about.values()) or bool(objectives)
    available["contact"] = any(contact_out.values())
    configured = data.get("sections") or {}
    return {
        **FIXED_SITE,
        "logo_url": media_url(data.get("logo_file_id")) or DEFAULT_LOGO_URL,
        "tagline": _text(data.get("tagline")),
        **about,
        "objectives": objectives,
        "contact": contact_out,
        "socials": socials,
        "sections": {key: bool(configured.get(key, True)) and bool(available.get(key)) for key in SECTION_KEYS},
    }


async def published_site(db: Executor) -> dict | None:
    return from_json(await scalar(db, "SELECT published FROM cms_site_profile WHERE id = 'site'"), None)


async def public_site(db: Executor) -> dict:
    row = await one(
        db,
        f"""SELECT (SELECT published FROM cms_site_profile WHERE id = 'site') AS published,
        (SELECT row_to_json(f) FROM ({CONTENT_FLAGS_SQL}) f) AS flags""",
    )
    flags = from_json(row["flags"], {}) if row else {}
    flags.update(await _extra_flags(db))
    return site_info(from_json(row["published"], None) if row else None, flags)


async def _extra_flags(db: Executor) -> dict[str, bool]:
    from app.services.content.public import extra_flags

    return await extra_flags(db)


async def _profile(db: Executor) -> dict:
    row = await one(db, "SELECT * FROM cms_site_profile WHERE id = 'site'")
    if not row:
        await execute(db, "INSERT INTO cms_site_profile (id) VALUES ('site') ON CONFLICT (id) DO NOTHING")
        row = await one(db, "SELECT * FROM cms_site_profile WHERE id = 'site'")
    assert row is not None
    return row


def _admin_view(row: dict) -> dict:
    draft = SiteDraft.model_validate(from_json(row["draft"], {}) or {}).model_dump()
    published = from_json(row.get("published"), None)
    return {
        "draft": draft,
        "published": published,
        "published_at": row.get("published_at"),
        "updated_at": row.get("updated_at"),
        "is_published": published is not None,
        "has_unpublished_changes": published is None or published != draft,
        "fixed": FIXED_SITE,
        "logo_url": media_url(draft.get("logo_file_id")) or DEFAULT_LOGO_URL,
    }


async def admin_get(db: Executor) -> dict:
    return _admin_view(await _profile(db))


def can_edit_fields(user: dict, fields: set[str]) -> bool:
    if has_permission(user, "content:site"):
        return True
    return has_permission(user, "content:about") and fields <= ABOUT_FIELDS


async def admin_update(db: Executor, user: dict, patch: dict, *, action: str = "update") -> dict:
    if not can_edit_fields(user, set(patch)):
        raise HTTPException(
            status_code=403, detail="You do not have permission to edit these site fields.", headers={"X-Error-Code": "PERMISSION_DENIED"}
        )
    row = await one(db, "SELECT * FROM cms_site_profile WHERE id = 'site' FOR UPDATE") or await _profile(db)
    current = SiteDraft.model_validate(from_json(row["draft"], {}) or {}).model_dump()
    draft = validate_model(SiteDraft, {**current, **patch}, "site profile").model_dump()
    if draft.get("logo_file_id"):
        await check_file(db, draft["logo_file_id"], ("image",), "Logo")
    await execute(
        db,
        "UPDATE cms_site_profile SET draft = CAST(:draft AS jsonb), updated_at = NOW(), updated_by = :actor WHERE id = 'site'",
        {"draft": as_json(draft), "actor": user["id"]},
    )
    revision = await record_revision(db, "site_profile", "site", action, {"draft": draft}, user["id"])
    verb = "restored" if action == "restore" else "updated"
    await audit(db, user["id"], f"content.site_profile.{verb}", "site_profile", "site", {"fields": sorted(patch), "revision": revision})
    return await admin_get(db)


async def publish(db: Executor, user: dict) -> dict:
    row = await one(db, "SELECT * FROM cms_site_profile WHERE id = 'site' FOR UPDATE") or await _profile(db)
    previous = from_json(row.get("published"), None) or {}
    draft = SiteDraft.model_validate(from_json(row["draft"], {}) or {}).model_dump()
    await execute(
        db,
        """UPDATE cms_site_profile SET published = CAST(:draft AS jsonb), published_at = NOW(), published_by = :actor,
                         updated_at = NOW() WHERE id = 'site'""",
        {"draft": as_json(draft), "actor": user["id"]},
    )
    await record_revision(db, "site_profile", "site", "published", {"draft": draft}, user["id"])
    await audit(db, user["id"], "content.site_profile.published", "site_profile", "site", {})
    await sync_public_flags(db, [previous.get("logo_file_id"), draft.get("logo_file_id")])
    return await admin_get(db)


async def unpublish(db: Executor, user: dict) -> dict:
    row = await _profile(db)
    previous = from_json(row.get("published"), None) or {}
    await execute(db, "UPDATE cms_site_profile SET published = NULL, published_at = NULL, updated_at = NOW() WHERE id = 'site'")
    await record_revision(db, "site_profile", "site", "unpublished", {"draft": from_json(row["draft"], {})}, user["id"])
    await audit(db, user["id"], "content.site_profile.unpublished", "site_profile", "site", {})
    await sync_public_flags(db, [previous.get("logo_file_id")])
    return await admin_get(db)


async def preview(db: Executor) -> dict:
    row = await _profile(db)
    flags = from_json(await scalar(db, f"SELECT row_to_json(f) FROM ({CONTENT_FLAGS_SQL}) f"), {}) or {}
    flags.update(await _extra_flags(db))
    return site_info(from_json(row["draft"], {}), flags)


async def restore(db: Executor, user: dict, revision: int) -> dict:
    if not has_permission(user, "content:site"):
        raise HTTPException(
            status_code=403, detail="Restoring the site profile requires the content:site permission.", headers={"X-Error-Code": "PERMISSION_DENIED"}
        )
    snapshot = await get_revision(db, "site_profile", "site", revision)
    draft = snapshot.get("draft") or {}
    return await admin_update(db, user, {key: draft[key] for key in SiteDraft.model_fields if key in draft}, action="restore")
