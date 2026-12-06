"""News collection: leases, per-source polling intervals, duplicate detection and moderation defaults.

Collected entries from enabled sources are validated, de-duplicated (canonical
URL, source id and normalised title) and published automatically; no approval
step exists. Administrators can edit, unpublish, republish or delete items.
"""

import asyncio
import hashlib
import logging
import time
import uuid
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from difflib import SequenceMatcher

from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import as_json, execute, one, rows, scalar
from app.services.news import catalog, feeds
from app.services.news.fetch import FetchError, fetch_source
from app.services.news.normalize import FeedError, normalize_article, parse_feed

logger = logging.getLogger("ai_club.news")
Fetcher = Callable[[dict], Awaitable[str]]
COLLECTION_LEASE_SECONDS = 300
TIME_BUDGET_SECONDS = 60
SIMILARITY_THRESHOLD = 0.93


async def reserve(db: AsyncSession, lease_id: str, owner: str, seconds: int) -> bool:
    row = await one(
        db,
        """INSERT INTO news_ingestion_leases (id, owner, expires_at) VALUES (:id, :owner, NOW() + :seconds * INTERVAL '1 second')
           ON CONFLICT (id) DO UPDATE SET owner = EXCLUDED.owner, expires_at = EXCLUDED.expires_at
           WHERE news_ingestion_leases.expires_at <= NOW() RETURNING id""",
        {"id": lease_id, "owner": owner, "seconds": seconds},
    )
    await db.commit()
    return row is not None


class TitleIndex:
    """Recent normalised titles for near-duplicate detection across sources."""

    def __init__(self, keys: list[str]) -> None:
        self.exact = set(keys)
        self.keys = keys

    def is_duplicate(self, key: str) -> bool:
        if not key:
            return False
        if key in self.exact:
            return True
        if len(key) < 20:
            return False
        for other in self.keys:
            if abs(len(other) - len(key)) > 0.15 * len(key):
                continue
            matcher = SequenceMatcher(None, key, other, autojunk=False)
            if matcher.quick_ratio() >= SIMILARITY_THRESHOLD and matcher.ratio() >= SIMILARITY_THRESHOLD:
                return True
        return False

    def add(self, key: str) -> None:
        if key and key not in self.exact:
            self.exact.add(key)
            self.keys.append(key)


async def load_title_index(db: AsyncSession) -> TitleIndex:
    found = await rows(
        db,
        """SELECT title_key FROM news_details WHERE title_key IS NOT NULL AND title_key <> ''
                              AND collected_at > NOW() - INTERVAL '45 days' ORDER BY collected_at DESC LIMIT 2000""",
    )
    return TitleIndex([row["title_key"] for row in found])


async def store_article(db: AsyncSession, article: dict, source: dict, titles: TitleIndex) -> str:
    entry_id = "news-" + hashlib.sha256(article["canonical_url"].encode("utf-8")).hexdigest()
    try:
        state = await one(db, "SELECT enabled FROM news_sources WHERE id = :id FOR SHARE", {"id": source["id"]})
        if not source.get("verified") or not state or not state["enabled"]:
            await db.rollback()
            return "disabled"
        duplicate = await scalar(
            db,
            "SELECT 1 FROM news_details WHERE canonical_url = :url OR (source_id = :source AND external_id = :external)",
            {"url": article["canonical_url"], "source": source["id"], "external": article["external_id"]},
        )
        if duplicate or titles.is_duplicate(article["title_key"]):
            await db.rollback()
            return "duplicate"
        created = await scalar(
            db,
            """INSERT INTO content_entries (id, type, page_key, section_key, title, excerpt, body, payload, status, published_at)
               VALUES (:id, 'news', 'news', :id, :title, :summary, '', CAST(:payload AS jsonb), :status, :published)
               ON CONFLICT (id) DO NOTHING RETURNING id""",
            {
                "id": entry_id,
                "title": article["title"],
                "summary": article["summary"],
                "payload": as_json({"category": article["category"]}),
                "status": "published",
                "published": article["published_at"],
            },
        )
        if not created:
            await db.rollback()
            return "duplicate"
        await execute(
            db,
            """INSERT INTO news_details (content_id, source_id, external_id, canonical_url, category, content_type, approval,
                 published_at, opportunity, title_key)
               VALUES (:id, :source, :external, :url, :category, :content_type, :approval, :published, CAST(:opportunity AS jsonb), :title_key)""",
            {
                "id": entry_id,
                "source": source["id"],
                "external": article["external_id"],
                "url": article["canonical_url"],
                "category": article["category"],
                "content_type": article["content_type"],
                "approval": "approved",
                "published": article["published_at"],
                "opportunity": as_json(article.get("opportunity") or {}),
                "title_key": article["title_key"],
            },
        )
        await db.commit()
    except IntegrityError:
        await db.rollback()
        return "duplicate"
    titles.add(article["title_key"])
    return "inserted"


async def resolve_source(db: AsyncSession, source_id: str) -> dict | None:
    reviewed = catalog.approved(source_id)
    if reviewed:
        return reviewed
    row = await one(
        db, "SELECT id, name, url, homepage, category, attribution, interval_hours FROM news_sources WHERE id = :id AND is_custom", {"id": source_id}
    )
    return feeds.source_from_row(row) if row and row["url"] else None


async def archive_expired(db: AsyncSession) -> int:
    count = await execute(
        db,
        """UPDATE news_details SET archived = TRUE, updated_at = NOW() WHERE auto_archive = TRUE AND archived = FALSE
           AND COALESCE(NULLIF(opportunity->>'endDate', '')::timestamptz, expires_at) <= NOW()""",
    )
    await db.commit()
    return count


async def collect(
    db: AsyncSession,
    *,
    trigger: str = "scheduler",
    actor_id: str | None = None,
    fetcher: Fetcher | None = None,
    clock: Callable[[], datetime] = lambda: datetime.now(UTC),
    sleep: Callable[[float], Awaitable] = asyncio.sleep,
) -> dict:
    fetcher = fetcher or fetch_source  # resolved at call time so tests can substitute the network layer
    run_id = str(uuid.uuid4())
    if not await reserve(db, "collection", run_id, COLLECTION_LEASE_SECONDS):
        await execute(
            db,
            """INSERT INTO news_ingestion_runs (id, trigger_type, actor_id, status, finished_at)
                             VALUES (:id, :trigger, :actor, 'skipped', NOW())""",
            {"id": run_id, "trigger": trigger, "actor": actor_id},
        )
        await db.commit()
        return {"id": run_id, "status": "skipped", "reason": "Another collection is running.", "results": []}
    results: list[dict] = []
    await execute(
        db,
        "INSERT INTO news_ingestion_runs (id, trigger_type, actor_id, status) VALUES (:id, :trigger, :actor, 'running')",
        {"id": run_id, "trigger": trigger, "actor": actor_id},
    )
    await execute(
        db,
        """UPDATE news_ingestion_runs SET status = 'failed', finished_at = NOW(),
                           results = '[{"error":"Worker lease expired before completion."}]'::jsonb
                         WHERE status = 'running' AND id <> :id AND started_at < NOW() - INTERVAL '5 minutes'""",
        {"id": run_id},
    )
    await db.commit()
    try:
        await archive_expired(db)
        enabled = await rows(db, "SELECT id FROM news_sources WHERE enabled = TRUE ORDER BY id")
        titles = await load_title_index(db)
        deadline = time.monotonic() + TIME_BUDGET_SECONDS
        for item in enabled:
            source_id = item["id"]
            if time.monotonic() > deadline:
                results.append({"source_id": source_id, "status": "skipped", "reason": "Collection time budget reached."})
                continue
            source = await resolve_source(db, source_id)
            if not source:
                results.append({"source_id": source_id, "status": "skipped", "reason": "Source permissions unverified."})
                continue
            forced = trigger == "admin" and source.get("custom")
            if not forced and not await reserve(db, f"source:{source_id}", run_id, int(source.get("intervalHours", 6)) * 3600):
                results.append({"source_id": source_id, "status": "skipped", "reason": "Polling interval not elapsed."})
                continue
            result = {"source_id": source_id, "status": "success", "fetched": 0, "inserted": 0, "duplicate": 0, "rejected": 0}
            try:
                xml = None
                for attempt in range(2):
                    try:
                        xml = await fetcher(source)
                        break
                    except FetchError as error:
                        if attempt or (error.status and 300 <= error.status < 500):
                            raise
                        await sleep((source.get("requestGapMs", 1500) + 500) / 1000)
                entries = parse_feed(xml or "")
                result["fetched"] = len(entries)
                for entry in entries:
                    try:
                        article = normalize_article(entry, source, clock())
                    except ValueError:
                        result["rejected"] += 1
                        continue
                    state = await store_article(db, article, source, titles)
                    if state in ("inserted", "duplicate"):
                        result[state] += 1
            except Exception as error:
                await db.rollback()
                result["status"] = "failed"
                expected = isinstance(error, (FetchError, FeedError))
                if not expected:
                    logger.exception("news_source_failed", extra={"source": source_id})
                result["error"] = (str(error) if expected else "Unexpected error while collecting this source.")[:200]
                retry = getattr(error, "retry_after", 0)
                if not retry:
                    # A failed source is retried by the next run instead of waiting out its polling interval.
                    await execute(db, "DELETE FROM news_ingestion_leases WHERE id = :id", {"id": f"source:{source_id}"})
                    await db.commit()
                if retry:
                    await execute(
                        db,
                        """UPDATE news_ingestion_leases SET expires_at = GREATEST(expires_at, NOW() + :s * INTERVAL '1 second')
                                         WHERE id = :id""",
                        {"id": f"source:{source_id}", "s": retry},
                    )
                    await db.commit()
            results.append(result)
        failed = sum(1 for item in results if item["status"] == "failed")
        if failed:
            status = "failed" if failed == len(results) else "partial"
        else:
            status = "skipped" if results and all(item["status"] == "skipped" for item in results) else "success"
        await execute(
            db,
            "UPDATE news_ingestion_runs SET status = :status, finished_at = NOW(), results = CAST(:results AS jsonb) WHERE id = :id",
            {"id": run_id, "status": status, "results": as_json(results)},
        )
        await db.commit()
        return {"id": run_id, "status": status, "results": results}
    except Exception:
        await db.rollback()
        logger.exception("news_collection_failed")
        await execute(
            db,
            """UPDATE news_ingestion_runs SET status = 'failed', finished_at = NOW(),
                               results = '[{"error":"Collection failed; inspect server diagnostics."}]'::jsonb WHERE id = :id""",
            {"id": run_id},
        )
        await db.commit()
        raise
    finally:
        await execute(db, "DELETE FROM news_ingestion_leases WHERE id = 'collection' AND owner = :owner", {"owner": run_id})
        await db.commit()


async def test_feed(url: str, *, fetcher: Fetcher | None = None) -> dict:
    """Fetch and parse a feed once without storing anything (used by the source form)."""
    fetcher = fetcher or fetch_source
    probe = {
        "id": "probe",
        "name": "Probe",
        "url": url,
        "custom": True,
        "verified": True,
        "category": "AI News",
        "contentType": "article",
        "summaryMode": "feed",
        "articleHosts": None,
    }
    try:
        entries = parse_feed(await fetcher(probe))
    except (FetchError, FeedError) as error:
        return {"ok": False, "error": str(error)[:200], "items": 0, "sample": []}
    sample = []
    for entry in entries:
        try:
            article = normalize_article(entry, probe, datetime.now(UTC))
        except ValueError:
            continue
        sample.append({"title": article["title"], "url": article["canonical_url"], "summary": article["summary"]})
    return {"ok": bool(sample), "error": None if sample else "The feed has no usable entries.", "items": len(entries), "sample": sample[:5]}
