"""Administrator controls for news discovery: the review queue's domain actions and the domain lists.

The reviewed base lists are in ``discovery_domains.json`` (changed by code review). Administrators add further
domains here: "allow" publishes that publisher's future discoveries automatically, and adding a publisher from the
review queue also publishes its articles that are waiting for review; "block" drops its future results. Every change
is audit-logged.
"""

import re

from fastapi import HTTPException

from app.core.audit import audit
from app.core.database import Executor, execute, rows, scalar
from app.services.content.common import bad_request, not_found, plain_text
from app.services.news import discovery

DOMAIN = re.compile(r"^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$")


def clean_domain(value: str | None) -> str:
    domain = str(value or "").strip().lower().strip(".")
    domain = domain[4:] if domain.startswith("www.") else domain
    if not DOMAIN.fullmatch(domain) or len(domain) > 253 or "." not in domain:
        raise bad_request("Enter a domain name such as example.com.")
    return domain


async def domains(db: Executor) -> dict:
    found = await rows(
        db,
        """SELECT d.domain, d.list, d.note, d.created_at, u.name AS created_by_name
           FROM news_discovery_domains d LEFT JOIN users u ON u.id = d.created_by ORDER BY d.list, d.domain""",
    )
    pending = await scalar(db, "SELECT count(*) FROM news_details WHERE approval = 'pending' AND publisher IS NOT NULL")
    return {
        "items": [{**row, "created_at": row["created_at"].isoformat() if row["created_at"] else None} for row in found],
        "reviewed_allow": sorted(discovery.ALLOWLIST),
        "reviewed_block": sorted(discovery.BLOCKLIST),
        "pending": int(pending or 0),
    }


async def add_domain(db: Executor, actor: dict, domain: str, kind: str, note: str | None = None) -> dict:
    """Add (or move) a domain to a list. Allowing a domain publishes its articles waiting for review."""
    if kind not in ("allow", "block"):
        raise bad_request("List must be allow or block.")
    domain = clean_domain(domain)
    if kind == "allow" and discovery.listed(domain, discovery.BLOCKLIST):
        raise HTTPException(409, "This domain is on the reviewed blocklist (social, video or user-generated content) and cannot be allowlisted.")
    await execute(
        db,
        """INSERT INTO news_discovery_domains (domain, list, note, created_by) VALUES (:domain, :list, :note, :actor)
           ON CONFLICT (domain) DO UPDATE SET list = EXCLUDED.list, note = EXCLUDED.note, created_by = EXCLUDED.created_by, created_at = NOW()""",
        {"domain": domain, "list": kind, "note": plain_text(note, 200) or None, "actor": actor["id"]},
    )
    published = 0
    if kind == "allow":
        ids = [
            row["content_id"]
            for row in await rows(
                db,
                """SELECT content_id FROM news_details
                   WHERE approval = 'pending' AND publisher IS NOT NULL AND (publisher = :domain OR publisher LIKE :suffix)""",
                {"domain": domain, "suffix": "%." + domain},
            )
        ]
        if ids:
            await execute(
                db,
                """UPDATE content_entries SET status = 'published', updated_by = :actor, updated_at = NOW(),
                     published_at = COALESCE(published_at, NOW()) WHERE id = ANY(:ids)""",
                {"ids": ids, "actor": actor["id"]},
            )
            await execute(db, "UPDATE news_details SET approval = 'approved', updated_at = NOW() WHERE content_id = ANY(:ids)", {"ids": ids})
            published = len(ids)
    await audit(db, actor["id"], f"news.discovery_domain.{kind}", "news_discovery_domain", domain, {"published": published})
    await db.commit()
    return {"domain": domain, "list": kind, "published": published}


async def remove_domain(db: Executor, actor: dict, domain: str) -> None:
    domain = clean_domain(domain)
    removed = await scalar(db, "DELETE FROM news_discovery_domains WHERE domain = :domain RETURNING list", {"domain": domain})
    if not removed:
        raise not_found("Domain")
    await audit(db, actor["id"], "news.discovery_domain.remove", "news_discovery_domain", domain, {"list": removed})
    await db.commit()
