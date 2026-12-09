"""Trending and top-story ranking: a scored candidate pool, then a diversity pass.

The score combines four signals, so that no single one decides what students see first:

- recency: ``exp(-age / 72 h)``. Event listings carry the time they were discovered, not a publication date
  (their feed date is the event's start), so their freshness says little and their content-type weight is low;
- source credibility: primary sources and the club's own posts 1.0, reviewed publishers 0.95, research
  preprints (not yet peer reviewed) 0.9, administrators' own feeds 0.85, stories found through a search API 0.8.
  A catalogue entry may set ``credibility`` to override the default for its kind;
- relevance: the category and content type, a lift for AI stories (this is an AI club), and coverage: the
  same story confirmed by several sources;
- administrator signals: the trending flag, the trending boost and the featured flag, as before.

The diversity pass then takes the best-scored items in order while capping how many come from one publisher,
one category and event listings, relaxing the category cap first, then the others, only when there is not
enough to fill the section otherwise.
"""

import math
from collections import Counter
from datetime import UTC, datetime

from app.services.news import catalog, discovery

RECENCY_HOURS = 72.0
CREDIBILITY = {"metadata": 1.0, "headline": 0.95, "research-metadata": 0.9, "discovery": 0.8}
CUSTOM_CREDIBILITY = 0.85
MANUAL_CREDIBILITY = 1.0
TYPE_WEIGHT = {"article": 1.0, "manual": 1.0, "research": 0.85, "event": 0.35, "hackathon": 0.35}
CATEGORY_WEIGHT = {"Technology News": 0.9, "Events and Opportunities": 0.6}
AI_LIFT = 1.1
LISTINGS = frozenset({"event", "hackathon"})


def credibility(row: dict) -> float:
    if not row.get("source_id"):
        return MANUAL_CREDIBILITY
    source = catalog.source(row["source_id"])
    if source is None:
        return CUSTOM_CREDIBILITY
    if isinstance(source.get("credibility"), int | float):
        return max(0.5, min(1.0, float(source["credibility"])))
    return CREDIBILITY.get(source.get("summaryMode") or "", 0.9)


def relevance(row: dict) -> float:
    weight = TYPE_WEIGHT.get(row.get("content_type") or "manual", 1.0) * CATEGORY_WEIGHT.get(row.get("category_label") or "", 1.0)
    return weight * (AI_LIFT if discovery.on_subject(row.get("title") or "", "ai") else 1.0)


def score(row: dict, now: datetime | None = None) -> float:
    now = now or datetime.now(UTC)
    published = row.get("source_published_at") or row.get("entry_published_at") or row.get("created_at") or now
    age_hours = max(0.0, (now - published).total_seconds() / 3600)
    freshness = 100 * math.exp(-min(50.0, age_hours / RECENCY_HOURS))
    coverage = 15 * min(5, max(0, int(row.get("coverage") or 1) - 1))
    signals = 5 * int(row.get("trending_boost") or 0) + (50 if row.get("trending") else 0) + (20 if row.get("featured") else 0)
    return round(freshness * credibility(row) * relevance(row) + coverage + signals, 2)


def publisher(row: dict) -> str:
    return row.get("publisher") or row.get("source_id") or "manual"


def diverse(ranked: list[dict], limit: int, *, per_publisher: int = 2, per_category: int = 2, listings: int = 1) -> list[dict]:
    """The best ``limit`` rows in ranked order, with at most ``per_publisher`` from one publisher, ``per_category``
    from one category and ``listings`` event or hackathon listings. The caps relax (category first, then all)
    only when the section cannot be filled otherwise."""
    chosen: list[dict] = []
    taken: set[str] = set()
    passes = ((per_publisher, per_category, listings), (per_publisher, limit, listings), (limit, limit, limit))
    for max_publisher, max_category, max_listings in passes:
        by_publisher = Counter(publisher(row) for row in chosen)
        by_category = Counter(row.get("category_label") for row in chosen)
        listed = sum(1 for row in chosen if row.get("content_type") in LISTINGS)
        for row in ranked:
            if len(chosen) >= limit:
                return chosen
            if row["id"] in taken or by_publisher[publisher(row)] >= max_publisher or by_category[row.get("category_label")] >= max_category:
                continue
            is_listing = row.get("content_type") in LISTINGS
            if is_listing and listed >= max_listings:
                continue
            chosen.append(row)
            taken.add(row["id"])
            by_publisher[publisher(row)] += 1
            by_category[row.get("category_label")] += 1
            listed += is_listing
    return chosen


def rank(rows: list[dict], now: datetime | None = None) -> list[dict]:
    """Rows with ``trending_score`` set to the ranking score, best first (ties: newest, then id)."""
    now = now or datetime.now(UTC)
    for row in rows:
        row["trending_score"] = score(row, now)
    newest = sorted(rows, key=lambda row: str(row["id"]))
    newest.sort(key=lambda row: row.get("source_published_at") or row.get("entry_published_at") or row.get("created_at") or now, reverse=True)
    return sorted(newest, key=lambda row: row["trending_score"], reverse=True)
