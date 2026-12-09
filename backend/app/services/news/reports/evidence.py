"""The evidence a report is built from: published news articles of the reporting period.

Only articles the public may see are used (published, approved, from an enabled reviewed or administrator source, or
added by the club); articles archived since are included, because archiving only moves them out of the latest news.
Each article becomes a citation: a snapshot of its title, link, publisher, date and category, its evidence type and,
when the source permits one, its summary.

* ``headline_only``: the source lends only its headline, link and date (third-party publishers, search discovery), or
  the stored summary is the collector's own boilerplate. Nothing may be said about such an article beyond its
  headline: reports list it in the headline digest and never summarise it;
* ``evidence``: ``preprint`` (research preprints, not peer reviewed), ``peer-reviewed`` (only when a catalogue entry
  says so), ``announcement`` (organisations' own news and engineering blogs), ``editorial`` (opinion and practice
  writing), ``event`` (event and hackathon listings), ``club`` (the club's own posts) or ``news`` (reporting).
"""

from datetime import datetime
from typing import Any

from app.core.config import settings
from app.core.database import Executor, rows
from app.services.news import catalog, ranking
from app.services.news.queries import CATEGORY_SQL, COLUMNS, JOINED, VISIBLE_SQL, _featured, public_item

POOL_LIMIT = 2000
BOILERPLATE = ("Update published by ", "Research preprint published on ", "Event listing discovered on ", "Reported by ")
SUMMARY_MODES = {"metadata", "feed", "research-metadata"}
EVIDENCE_TYPES = ("peer-reviewed", "preprint", "announcement", "news", "editorial", "event", "club")
DATE_SQL = "COALESCE(n.published_at, c.published_at, c.created_at)"


def evidence_type(row: dict) -> str:
    if not row.get("source_id"):
        return "club"
    if row.get("content_type") in ranking.LISTINGS:
        return "event"
    source = catalog.source(row["source_id"]) or {}
    if source.get("evidenceType") in EVIDENCE_TYPES:
        return source["evidenceType"]
    if row.get("content_type") == "research":
        return "preprint"
    if source.get("summaryMode") == "metadata":
        return "announcement"
    return "news"


def permitted_summary(row: dict) -> str:
    """The summary a report may use: the publisher's own feed summary or the club's text, never boilerplate."""
    text = (row.get("excerpt") or "").strip()
    if not text or text.startswith(BOILERPLATE):
        return ""
    if row.get("publisher"):  # found through a search API: headline only
        return ""
    if row.get("source_id"):
        source = catalog.source(row["source_id"])
        if source is None:
            return text if row.get("source_custom") else ""
        if source.get("summaryMode") not in SUMMARY_MODES:
            return ""
    return text


def citation(row: dict, ref: int) -> dict:
    item = public_item(row)
    summary = permitted_summary(row)
    return {
        "ref": ref,
        "content_id": row["id"],
        "title": item["title"],
        "url": item["original_url"],
        "publisher": item["source_name"],
        "published_at": row.get("source_published_at") or row.get("entry_published_at") or row.get("created_at"),
        "category": item["category_label"],
        "category_key": item["category"],
        "evidence": evidence_type(row),
        "summary": summary or None,
        "headline_only": not summary,
        "coverage": item["coverage"],
        "content_type": row.get("content_type") or "manual",
        "score": row.get("trending_score") or 0,
    }


async def load(
    db: Executor,
    start: datetime,
    end: datetime,
    *,
    categories: list[str] | None = None,
    sources: list[str] | None = None,
    research_only: bool = False,
) -> list[dict]:
    """Every visible article published in ``[start, end)`` matching the scope (at most ``POOL_LIMIT``), ranked.

    ``categories`` are category labels; ``sources`` are source ids."""
    clauses = [VISIBLE_SQL, f"{DATE_SQL} >= :start", f"{DATE_SQL} < :end"]
    params: dict[str, Any] = {"approved": catalog.APPROVED_IDS, "archive_days": settings.news_archive_days, "start": start, "end": end}
    if categories:
        clauses.append(f"{CATEGORY_SQL} = ANY(:categories)")
        params["categories"] = categories
    if sources:
        clauses.append("n.source_id = ANY(:sources)")
        params["sources"] = sources
    if research_only:
        clauses.append("n.content_type = 'research'")
    found = await rows(
        db,
        f"SELECT {COLUMNS} {JOINED} WHERE {' AND '.join(clauses)} ORDER BY {DATE_SQL} DESC, c.id LIMIT :limit",
        {**params, "limit": POOL_LIMIT},
    )
    for row in found:
        row["featured"] = _featured(row)
    # Scored as at the end of the period, so that a report generated later ranks the period the same way.
    return ranking.rank(found, now=end)


def select(ranked: list[dict], limit: int) -> list[dict]:
    """The best ``limit`` articles, with publishers and categories spread like the Trending section."""
    per_publisher = max(2, limit // 6)
    per_category = max(3, limit // 4)
    return ranking.diverse(ranked, limit, per_publisher=per_publisher, per_category=per_category, listings=max(1, limit // 8))


async def category_counts(
    db: Executor,
    start: datetime,
    end: datetime,
    *,
    categories: list[str] | None = None,
    sources: list[str] | None = None,
    research_only: bool = False,
) -> dict[str, int]:
    """Visible articles per category label published in ``[start, end)`` (for period-over-period comparisons)."""
    clauses = [VISIBLE_SQL, f"{DATE_SQL} >= :start", f"{DATE_SQL} < :end"]
    params: dict[str, Any] = {"approved": catalog.APPROVED_IDS, "start": start, "end": end}
    if categories:
        clauses.append(f"{CATEGORY_SQL} = ANY(:categories)")
        params["categories"] = categories
    if sources:
        clauses.append("n.source_id = ANY(:sources)")
        params["sources"] = sources
    if research_only:
        clauses.append("n.content_type = 'research'")
    found = await rows(db, f"SELECT {CATEGORY_SQL} AS label, count(*) AS count {JOINED} WHERE {' AND '.join(clauses)} GROUP BY 1", params)
    return {row["label"]: int(row["count"]) for row in found}
