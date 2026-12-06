"""Reviewed news source catalog (see docs/NEWS_SOURCES.md).

Only entries with ``verified: true`` can be enabled or collected. Administrators
toggle the enabled state (``news_sources`` table); adding a new source requires
a rights review and a code change. Administrators may additionally register
their own http(s) RSS/Atom feeds; those live in ``news_sources`` (``is_custom``)
and go through the same SSRF-hardened fetcher.
"""

import json
from pathlib import Path

SOURCES: list[dict] = json.loads((Path(__file__).with_name("sources.json")).read_text(encoding="utf-8"))
BY_ID: dict[str, dict] = {source["id"]: source for source in SOURCES}
APPROVED_IDS: list[str] = [source["id"] for source in SOURCES if source.get("verified")]
MANUAL_ATTRIBUTION = "SIET AI Club"


def source(source_id: str | None) -> dict | None:
    return BY_ID.get(source_id or "")


def approved(source_id: str | None) -> dict | None:
    found = source(source_id)
    return found if found and found.get("verified") and found.get("url") else None


def public_view(entry: dict, enabled: bool) -> dict:
    return {
        "id": entry["id"],
        "name": entry["name"],
        "url": entry.get("url"),
        "homepage": entry.get("homepage"),
        "verified": bool(entry.get("verified")),
        "verified_at": entry.get("verifiedAt"),
        "enabled": enabled,
        "terms_url": entry.get("termsUrl"),
        "license": entry.get("license"),
        "attribution": entry.get("attribution"),
        "category": entry.get("category"),
        "content_type": entry.get("contentType"),
        "interval_hours": entry.get("intervalHours"),
        "reason": entry.get("reason"),
    }
