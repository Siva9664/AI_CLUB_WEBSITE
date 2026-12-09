"""News collection: leases, per-source polling intervals, duplicate detection, archiving and source health.

Collected entries from enabled sources are validated, de-duplicated (canonical URL, source id and normalised
title) and published automatically; no approval step exists. Administrators can edit, unpublish, republish,
archive or delete items.

Modes:
* ``daily`` (06:00 IST): every enabled source whose polling interval is at most a day is fetched even if its
  interval has not elapsed, so the morning page is complete; sources with longer intervals keep them;
* ``incremental`` (every 30 minutes): only sources whose own polling interval has elapsed are fetched;
* ``manual`` (Refresh now): like incremental, but sources added by administrators are fetched at once;
* ``source`` (refresh one source): that source only, at once.

A source that fails is retried up to three times within a run (not for 3xx/4xx answers); a ``Retry-After`` is
honoured; after three failed runs in a row the source waits exponentially longer (up to a day) before the next
attempt. Published articles older than ``NEWS_ARCHIVE_DAYS`` (90) are archived, never deleted.

Discovery sources (search APIs, ``discovery``) run only in the daily, manual and single-source modes. Their results are
screened (public HTTPS link, not a blocked domain, the source's subject: AI or technology), de-duplicated like feed items and verified: an
allowlisted publisher, or a story confirmed by two independent allowlisted publishers, is published; anything else is
stored unpublished with ``approval = 'pending'`` for the review queue.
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

from app.core.audit import audit
from app.core.config import settings
from app.core.database import as_json, execute, one, rows, scalar
from app.services.news import catalog, discovery, feeds, images
from app.services.news.fetch import FetchError, fetch_source
from app.services.news.normalize import FeedError, normalize_article, parse_feed

logger = logging.getLogger("ai_club.news")
Fetcher = Callable[[dict], Awaitable[str]]
COLLECTION_LEASE_SECONDS = 300
TIME_BUDGET_SECONDS = 60
SIMILARITY_THRESHOLD = 0.93
ATTEMPTS = 3
BACKOFF_AFTER_FAILURES = 3
MAX_BACKOFF_SECONDS = 86400
INCREMENTAL_SECONDS = 1800
IMAGES_PER_RUN = 25
MODES = ("daily", "incremental", "manual", "source")
retry_sleep: Callable[[float], Awaitable] = asyncio.sleep  # replaced in tests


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


async def collection_running(db: AsyncSession) -> bool:
    return bool(await scalar(db, "SELECT 1 FROM news_ingestion_leases WHERE id = 'collection' AND expires_at > NOW()"))


class TitleIndex:
    """Recent normalised titles for near-duplicate detection across sources."""

    def __init__(self, keys: list[str]) -> None:
        self.exact = set(keys)
        self.keys = keys

    def match(self, key: str) -> str | None:
        """The stored title key this title duplicates (exactly or nearly), if any."""
        if not key:
            return None
        if key in self.exact:
            return key
        if len(key) < 20:
            return None
        for other in self.keys:
            if abs(len(other) - len(key)) > 0.15 * len(key):
                continue
            matcher = SequenceMatcher(None, key, other, autojunk=False)
            if matcher.quick_ratio() >= SIMILARITY_THRESHOLD and matcher.ratio() >= SIMILARITY_THRESHOLD:
                return other
        return None

    def is_duplicate(self, key: str) -> bool:
        return self.match(key) is not None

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


async def record_coverage(db: AsyncSession, matched_key: str, article: dict, source: dict) -> None:
    """Another source carried the same story: remember its link once and raise the story's coverage count."""
    original = await one(
        db,
        """SELECT content_id FROM news_details WHERE title_key = :key AND source_id IS DISTINCT FROM :source
           ORDER BY collected_at DESC LIMIT 1""",
        {"key": matched_key, "source": source["id"]},
    )
    if not original:
        return
    added = await scalar(
        db,
        """INSERT INTO news_coverage (content_id, source_id, url, title) VALUES (:id, :source, :url, :title)
           ON CONFLICT (content_id, url) DO NOTHING RETURNING 1""",
        {"id": original["content_id"], "source": source["id"], "url": article["canonical_url"], "title": article["title"]},
    )
    if added:
        await execute(
            db,
            "UPDATE news_details SET coverage = coverage + 1, updated_at = NOW() WHERE content_id = :id",
            {"id": original["content_id"]},
        )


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
        if duplicate:
            await db.rollback()
            return "duplicate"
        matched = titles.match(article["title_key"])
        if matched:
            await record_coverage(db, matched, article, source)
            await db.commit()
            return "duplicate"
        review = bool(article.get("review"))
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
                "status": "draft" if review else "published",
                "published": article["published_at"],
            },
        )
        if not created:
            await db.rollback()
            return "duplicate"
        await execute(
            db,
            """INSERT INTO news_details (content_id, source_id, external_id, canonical_url, category, content_type, approval,
                 published_at, opportunity, title_key, tags, image_url, publisher, confirmed_by)
               VALUES (:id, :source, :external, :url, :category, :content_type, :approval, :published, CAST(:opportunity AS jsonb),
                 :title_key, CAST(:tags AS text[]), :image_url, :publisher, CAST(:confirmed_by AS text[]))""",
            {
                "id": entry_id,
                "source": source["id"],
                "external": article["external_id"],
                "url": article["canonical_url"],
                "category": article["category"],
                "content_type": article["content_type"],
                "approval": "pending" if review else "approved",
                "published": article["published_at"],
                "opportunity": as_json(article.get("opportunity") or {}),
                "title_key": article["title_key"],
                "tags": list(article.get("tags") or []),
                "image_url": article.get("image_url"),
                "publisher": article.get("publisher"),
                "confirmed_by": list(article.get("confirmed_by") or []),
            },
        )
        await db.commit()
    except IntegrityError:
        await db.rollback()
        return "duplicate"
    titles.add(article["title_key"])
    article["id"] = entry_id
    return "queued" if review else "inserted"


async def discovery_lists(db: AsyncSession) -> tuple[set[str], set[str]]:
    """Domains administrators added to the discovery allowlist and blocklist."""
    found = await rows(db, "SELECT domain, list FROM news_discovery_domains")
    return {row["domain"] for row in found if row["list"] == "allow"}, {row["domain"] for row in found if row["list"] == "block"}


async def recent_witnesses(db: AsyncSession) -> list[tuple[str, str]]:
    """(publisher domain, title) of published articles from the last three days, for confirming discovered stories."""
    found = await rows(
        db,
        """SELECT COALESCE(n.publisher, lower(regexp_replace(n.canonical_url, '^https://(www\\.)?([^/?#]+).*$', '\\2'))) AS domain, c.title
           FROM news_details n JOIN content_entries c ON c.id = n.content_id
           WHERE n.approval = 'approved' AND n.collected_at > NOW() - INTERVAL '3 days' AND n.canonical_url IS NOT NULL
           ORDER BY n.collected_at DESC LIMIT 2000""",
    )
    return [(row["domain"], row["title"]) for row in found if row["domain"]]


async def resolve_source(db: AsyncSession, source_id: str) -> dict | None:
    reviewed = catalog.approved(source_id)
    if reviewed:
        return reviewed
    row = await one(
        db, "SELECT id, name, url, homepage, category, attribution, interval_hours FROM news_sources WHERE id = :id AND is_custom", {"id": source_id}
    )
    return feeds.source_from_row(row) if row and row["url"] else None


async def archive_expired(db: AsyncSession, days: int | None = None) -> int:
    """Archive (never delete) articles past their end date or older than ``days`` (NEWS_ARCHIVE_DAYS, 90)."""
    count = await execute(
        db,
        """UPDATE news_details n SET archived = TRUE, archived_at = NOW(), updated_at = NOW()
           FROM content_entries c
           WHERE c.id = n.content_id AND n.auto_archive = TRUE AND n.archived = FALSE
             AND (COALESCE(NULLIF(n.opportunity->>'endDate', '')::timestamptz, n.expires_at) <= NOW()
                  OR COALESCE(n.published_at, c.published_at, c.created_at) <= NOW() - make_interval(days => :days))""",
        {"days": days or settings.news_archive_days},
    )
    await db.commit()
    return count


async def category_rules(db: AsyncSession) -> list[tuple[str, list[str]]]:
    found = await rows(db, "SELECT label, keywords FROM news_categories WHERE enabled AND cardinality(keywords) > 0 ORDER BY sort_order, label")
    return [(row["label"], list(row["keywords"] or [])) for row in found]


async def source_succeeded(db: AsyncSession, source_id: str) -> None:
    await execute(
        db,
        "UPDATE news_sources SET consecutive_failures = 0, last_success_at = NOW(), last_error = NULL WHERE id = :id",
        {"id": source_id},
    )
    await db.commit()


async def source_failed(db: AsyncSession, source: dict, message: str, retry_after: int) -> int:
    """Record the failure and decide when the source may be fetched again (retry-after, then exponential backoff)."""
    source_id = source["id"]
    failures = int(
        await scalar(
            db,
            """UPDATE news_sources SET consecutive_failures = consecutive_failures + 1, last_failure_at = NOW(), last_error = :error
               WHERE id = :id RETURNING consecutive_failures""",
            {"id": source_id, "error": message[:200]},
        )
        or 1
    )
    wait = retry_after
    if failures >= BACKOFF_AFTER_FAILURES:
        wait = max(wait, min(INCREMENTAL_SECONDS * 2 ** (failures - BACKOFF_AFTER_FAILURES + 1), MAX_BACKOFF_SECONDS))
    if wait:
        await execute(
            db,
            """INSERT INTO news_ingestion_leases (id, owner, expires_at) VALUES (:id, 'backoff', NOW() + :s * INTERVAL '1 second')
               ON CONFLICT (id) DO UPDATE SET owner = EXCLUDED.owner, expires_at = EXCLUDED.expires_at""",
            {"id": f"source:{source_id}", "s": wait},
        )
    else:
        # A failed source is retried by the next run instead of waiting out its polling interval.
        await execute(db, "DELETE FROM news_ingestion_leases WHERE id = :id", {"id": f"source:{source_id}"})
    await db.commit()
    return failures


def _run_order(row: dict) -> tuple:
    entry = catalog.source(row["id"]) or {}
    searching = entry.get("access") == discovery.ACCESS
    return (searching, int(entry.get("requestGapMs", 0)) if searching else 0, row["id"])


def _forced(mode: str, source: dict, only: str | None) -> bool:
    if mode == "source":
        return source["id"] == only
    if mode == "manual":
        return bool(source.get("custom"))
    if mode == "daily":
        return int(source.get("intervalHours", 6)) <= 24
    return False


async def _fetch_with_retries(fetcher: Fetcher, source: dict, sleep: Callable[[float], Awaitable], attempts_used: list[int]) -> str:
    attempts = int(source.get("attempts", ATTEMPTS))
    for attempt in range(attempts):
        attempts_used[0] = attempt + 1
        try:
            return await fetcher(source)
        except FetchError as error:
            # Redirects, client errors and rate limits are not retried; timeouts, network errors and 5xx are.
            if attempt == attempts - 1 or (error.status and 300 <= error.status < 500):
                raise
            await sleep((source.get("requestGapMs", 1500) + 500) * (attempt + 1) / 1000)
    raise FetchError("Source request failed.")  # pragma: no cover - the loop always returns or raises


async def collect(
    db: AsyncSession,
    *,
    trigger: str = "scheduler",
    mode: str | None = None,
    only: str | None = None,
    actor_id: str | None = None,
    fetcher: Fetcher | None = None,
    image_fetcher: images.ImageFetcher | None = None,
    clock: Callable[[], datetime] = lambda: datetime.now(UTC),
    sleep: Callable[[float], Awaitable] | None = None,
    time_budget: float = TIME_BUDGET_SECONDS,
    image_budget: float = 30,
) -> dict:
    fetcher = fetcher or fetch_source  # resolved at call time so tests can substitute the network layer
    sleep = sleep or retry_sleep
    mode = mode or ("manual" if trigger == "admin" else "daily")
    if mode not in MODES or (mode == "source") != bool(only):
        raise ValueError("Unknown collection mode.")
    run_id = str(uuid.uuid4())
    if not await reserve(db, "collection", run_id, COLLECTION_LEASE_SECONDS):
        await execute(
            db,
            """INSERT INTO news_ingestion_runs (id, trigger_type, mode, actor_id, status, finished_at)
                             VALUES (:id, :trigger, :mode, :actor, 'skipped', NOW())""",
            {"id": run_id, "trigger": trigger, "mode": mode, "actor": actor_id},
        )
        await db.commit()
        return {"id": run_id, "status": "skipped", "mode": mode, "reason": "Another collection is running.", "results": [], "archived": 0}
    results: list[dict] = []
    await execute(
        db,
        "INSERT INTO news_ingestion_runs (id, trigger_type, mode, actor_id, status) VALUES (:id, :trigger, :mode, :actor, 'running')",
        {"id": run_id, "trigger": trigger, "mode": mode, "actor": actor_id},
    )
    await execute(
        db,
        """UPDATE news_ingestion_runs SET status = 'failed', finished_at = NOW(),
                           results = '[{"error":"Worker lease expired before completion."}]'::jsonb
                         WHERE status = 'running' AND id <> :id AND started_at < NOW() - INTERVAL '5 minutes'""",
        {"id": run_id},
    )
    await db.commit()
    archived = 0
    try:
        archived = await archive_expired(db)
        if only:
            enabled = await rows(db, "SELECT id, show_images FROM news_sources WHERE enabled = TRUE AND id = :id", {"id": only})
        else:
            enabled = await rows(db, "SELECT id, show_images FROM news_sources WHERE enabled = TRUE ORDER BY id")
        # Feeds first, then the search APIs (fastest first), so a slow search service cannot use up the time budget.
        enabled = sorted(enabled, key=_run_order)
        titles = await load_title_index(db)
        rules = await category_rules(db)
        started = time.monotonic()
        deadline = started + time_budget
        pending_images: list[tuple[str, str, dict]] = []
        decided: dict[str, list[str]] = {"inserted": [], "queued": []}
        for item in enabled:
            source_id = item["id"]
            if time.monotonic() > deadline:
                results.append({"source_id": source_id, "status": "skipped", "reason": "Collection time budget reached."})
                continue
            source = await resolve_source(db, source_id)
            if not source:
                results.append({"source_id": source_id, "status": "skipped", "reason": "Source permissions unverified."})
                continue
            if source.get("dailyOnly") and mode == "incremental":
                results.append({"source_id": source_id, "status": "skipped", "reason": "Runs in the daily 06:00 run only."})
                continue
            interval = int(source.get("intervalHours", 6)) * 3600
            if _forced(mode, source, only):
                await execute(
                    db,
                    """INSERT INTO news_ingestion_leases (id, owner, expires_at) VALUES (:id, :owner, NOW() + :s * INTERVAL '1 second')
                       ON CONFLICT (id) DO UPDATE SET owner = EXCLUDED.owner, expires_at = EXCLUDED.expires_at""",
                    {"id": f"source:{source_id}", "owner": run_id, "s": interval},
                )
                await db.commit()
            elif not await reserve(db, f"source:{source_id}", run_id, interval):
                results.append({"source_id": source_id, "status": "skipped", "reason": "Polling interval not elapsed."})
                continue
            result = {"source_id": source_id, "status": "success", "fetched": 0, "inserted": 0, "duplicate": 0, "rejected": 0}
            attempts = [0]
            try:
                xml = await _fetch_with_retries(fetcher, source, sleep, attempts)
                discovering = source.get("access") == discovery.ACCESS
                entries = discovery.parse_results(source, xml or "") if discovering else parse_feed(xml or "")
                result["fetched"] = len(entries)
                reasons: dict[str, int] = {}
                if discovering:
                    result["queued"] = 0
                    allowed, blocked = await discovery_lists(db)
                    witnesses = [(entry["publisher"], entry["title"]) for entry in entries] + await recent_witnesses(db)
                for entry in entries:
                    try:
                        if discovering and (dropped := discovery.screen(entry, blocked=blocked, subject=source.get("subject", "ai"))):
                            raise ValueError(dropped)
                        if not discovering and source.get("subject") and not discovery.on_subject(entry.get("title") or "", source["subject"]):
                            # General publishers also cover other subjects; only their technology stories are kept.
                            raise ValueError("Not about technology.")
                        article = normalize_article(entry, source, clock(), rules=rules, archive_days=settings.news_archive_days)
                    except ValueError as error:
                        result["rejected"] += 1
                        reasons[str(error)] = reasons.get(str(error), 0) + 1
                        continue
                    if discovering:
                        decision, confirmed = discovery.verify(article, allowed=allowed, witnesses=witnesses)
                        article["review"] = decision == "review"
                        article["confirmed_by"] = confirmed
                    state = await store_article(db, article, source, titles)
                    if state in ("inserted", "duplicate", "queued"):
                        result[state] += 1
                    if state in decided:
                        decided[state].append(article["id"])
                    if state == "inserted" and article.get("image_url") and item["show_images"]:
                        pending_images.append((article["id"], article["image_url"], result))
                if reasons:
                    result["rejected_reasons"] = reasons
                if attempts[0] > 1:
                    result["attempts"] = attempts[0]
                await source_succeeded(db, source_id)
            except Exception as error:
                await db.rollback()
                result["status"] = "failed"
                result["attempts"] = attempts[0]
                expected = isinstance(error, (FetchError, FeedError))
                if not expected:
                    logger.exception("news_source_failed", extra={"source": source_id})
                result["error"] = (str(error) if expected else "Unexpected error while collecting this source.")[:200]
                result["consecutive_failures"] = await source_failed(db, source, result["error"], getattr(error, "retry_after", 0))
            results.append(result)
        # Publisher images (only for sources an administrator marked as permitting them), within the time budget.
        for entry_id, url, result in pending_images[:IMAGES_PER_RUN]:
            if time.monotonic() > deadline + image_budget:
                break
            if await images.store(db, entry_id, url, fetcher=image_fetcher):
                result["images"] = result.get("images", 0) + 1
            await db.commit()
        failed = sum(1 for item in results if item["status"] == "failed")
        if failed:
            status = "failed" if failed == len(results) else "partial"
        else:
            status = "skipped" if results and all(item["status"] == "skipped" for item in results) else "success"
        await execute(
            db,
            """UPDATE news_ingestion_runs SET status = :status, finished_at = NOW(), results = CAST(:results AS jsonb), archived = :archived
               WHERE id = :id""",
            {"id": run_id, "status": status, "results": as_json(results), "archived": archived},
        )
        if decided["inserted"] or decided["queued"]:
            await audit_decisions(db, run_id, mode, trigger, actor_id, results, decided)
        await db.commit()
        return {"id": run_id, "status": status, "mode": mode, "results": results, "archived": archived}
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


AUDITED_IDS = 200


async def audit_decisions(
    db: AsyncSession, run_id: str, mode: str, trigger: str, actor_id: str | None, results: list[dict], decided: dict[str, list[str]]
) -> None:
    """One activity-log entry per run for the automatic decisions: which articles were published, which were held for
    review, and how many were rejected or recognised as duplicates. The actor is the system (or the administrator who
    started the run); the run history keeps the per-source detail and the rejection reasons."""
    rejected = sum(int(item.get("rejected", 0)) for item in results)
    duplicates = sum(int(item.get("duplicate", 0)) for item in results)
    await audit(
        db,
        actor_id,
        "news.automatic_decisions",
        "news_run",
        run_id,
        {
            "mode": mode,
            "trigger": trigger,
            "published": len(decided["inserted"]),
            "held_for_review": len(decided["queued"]),
            "rejected": rejected,
            "duplicates": duplicates,
            "published_ids": decided["inserted"][:AUDITED_IDS],
            "held_ids": decided["queued"][:AUDITED_IDS],
        },
    )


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
        sample.append(
            {
                "title": article["title"],
                "url": article["canonical_url"],
                "summary": article["summary"],
                "tags": article["tags"],
                "image": article["image_url"],
            }
        )
    return {"ok": bool(sample), "error": None if sample else "The feed has no usable entries.", "items": len(entries), "sample": sample[:5]}
