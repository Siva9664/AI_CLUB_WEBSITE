"""The headline digest: a report built only from the database, with no external service.

Every sentence is either a statistic computed from the published articles of the period (``kind: "statistic"``, backed
by the report's statistics section) or names a specific article and cites it (``refs``). Nothing is inferred from a
headline: an article whose source permits no summary appears with its headline, publisher, date and link only.

Content format 1 (shared with narrative reports, which replace the text sections only)::

    executive_summary, developments, trends, education, takeaways: [{"text", "refs", "kind"?, "title"?}]
    categories: [{"key", "label", "count", "refs"}]
    research_refs, industry_refs, opportunity_refs: [ref]
    statistics: {...}; period: {"start", "end", "label", "timezone"}; method; editor_note
"""

from collections import Counter
from datetime import datetime

from app.services.news import ranking
from app.services.news.categories import category_key
from app.services.news.reports import periods
from app.services.news.reports.evidence import citation, evidence_type, select

FORMAT = 1
DEVELOPMENTS = {"daily": 8, "weekly": 12, "monthly": 15, "category": 12, "research": 12}
EXTRA_RESEARCH = 5
NOUNS = {"daily": "day", "weekly": "week", "monthly": "month"}


def _quoted(title: str) -> str:
    return f"“{title}”"


def _plural(count: int, word: str) -> str:
    return f"{count} {word}{'' if count == 1 else 's'}"


def statistic(text: str) -> dict:
    return {"text": text, "refs": [], "kind": "statistic"}


def cite(text: str, *refs: int) -> dict:
    return {"text": text, "refs": list(dict.fromkeys(refs))}


def choose(ranked: list[dict], limit: int) -> list[dict]:
    """The cited articles, at most ``limit``: the best news (diversified), then research and event listings not chosen.

    Room for research and listings is reserved inside the limit; whatever they do not use goes back to the news.
    """
    news = [row for row in ranked if row.get("content_type") not in ranking.LISTINGS]
    listings = [row for row in ranked if row.get("content_type") in ranking.LISTINGS][: min(max(2, limit // 5), limit // 3)]
    research_room = min(EXTRA_RESEARCH, limit // 5)
    main = select(news, limit - len(listings) - research_room)
    taken = {item["id"] for item in main}
    research = [row for row in ranked if row.get("content_type") == "research" and row["id"] not in taken][:research_room]
    taken |= {item["id"] for item in research}
    # Room research did not use goes back to the news, in ranked order.
    spare = [row for row in news if row["id"] not in taken][: limit - len(main) - len(research) - len(listings)]
    return main + spare + research + listings


def build(
    period: periods.Period,
    ranked: list[dict],
    limit: int,
    *,
    previous_counts: dict[str, int] | None = None,
    truncated: bool = False,
) -> tuple[dict, list[dict]]:
    """``(content, citations)`` for ``ranked`` (every article of the period in the scope, best first)."""
    chosen = choose(ranked, limit)
    citations = [citation(row, ref) for ref, row in enumerate(chosen, start=1)]
    news = [item for item in citations if item["evidence"] != "event"]
    by_category = Counter(row["category_label"] for row in ranked)
    publishers = {ranking.publisher(row) for row in ranked}
    evidence_counts = Counter(evidence_type(row) for row in ranked)
    label = periods.label(period)
    total = len(ranked)

    summary = [
        statistic(
            f"{'At least ' if truncated else ''}{_plural(total, 'article')} from {_plural(len(publishers), 'publisher')} "
            f"{'was' if total == 1 else 'were'} published in {_plural(len(by_category), 'category')} during {label} (India time)."
        )
    ]
    if len(by_category) > 1:
        top_label, top_count = by_category.most_common(1)[0]
        summary.append(statistic(f"{top_label} had the most coverage, with {_plural(top_count, 'article')}."))
    if news:
        lead = news[0]
        carried = f", carried by {lead['coverage']} sources" if lead["coverage"] > 1 else ""
        summary.append(cite(f"The highest-ranked story was {_quoted(lead['title'])} ({lead['publisher']}{carried}).", lead["ref"]))
        widest = max(news, key=lambda item: item["coverage"])
        if widest is not lead and widest["coverage"] > 1:
            summary.append(
                cite(f"The most widely reported story, {_quoted(widest['title'])}, was carried by {widest['coverage']} sources.", widest["ref"])
            )

    developments = [
        {"title": item["title"], "text": item["summary"] or "", "refs": [item["ref"]]}
        for item in news
        if item["evidence"] not in ("preprint", "peer-reviewed")
    ][: DEVELOPMENTS.get(period.kind, 12)]

    categories = []
    for category_label, count in by_category.most_common():
        refs = [item["ref"] for item in citations if item["category"] == category_label][:5]
        categories.append({"key": category_key(category_label), "label": category_label, "count": count, "refs": refs})

    trends = []
    if previous_counts is not None and period.kind in NOUNS:
        noun = NOUNS[period.kind]
        changes = []
        for category_label, count in by_category.items():
            before = previous_counts.get(category_label, 0)
            if count < 3 and before < 3:
                continue
            changes.append((abs(count - before), category_label, count, before))
        for _change, category_label, count, before in sorted(changes, key=lambda item: (-item[0], item[1]))[:5]:
            direction = "up from" if count > before else "down from" if count < before else "the same as"
            trends.append(statistic(f"{category_label}: {_plural(count, 'article')}, {direction} {before} in the previous {noun}."))

    education = []
    for entry in categories[:4]:
        first = next((item for item in news if item["category"] == entry["label"]), None)
        if first:
            education.append(
                cite(f"Students following {entry['label']} can start with {_quoted(first['title'])} ({first['publisher']}).", first["ref"])
            )
    listings = [item for item in citations if item["evidence"] == "event"]
    if listings:
        education.append(
            cite(
                f"{_plural(len(listings), 'event or opportunity listing')} {'is' if len(listings) == 1 else 'are'} included: check dates "
                "and eligibility on each organiser's page before registering.",
                *[item["ref"] for item in listings],
            )
        )

    takeaways = []
    if by_category:
        top_label, top_count = by_category.most_common(1)[0]
        takeaways.append(statistic(f"Most active category: {top_label} ({top_count} of {total} articles)."))
    research = [item for item in citations if item["evidence"] in ("preprint", "peer-reviewed")]
    preprints = evidence_counts.get("preprint", 0)
    if preprints:
        takeaways.append(
            cite(
                f"{_plural(preprints, 'research preprint')} {'was' if preprints == 1 else 'were'} published; preprints are not peer reviewed.",
                *[item["ref"] for item in research if item["evidence"] == "preprint"][:3],
            )
        )
    announcements = [item for item in citations if item["evidence"] == "announcement"]
    if announcements:
        takeaways.append(
            cite(
                f"{_plural(evidence_counts.get('announcement', 0), 'official announcement')} from organisations' own channels "
                f"{'was' if evidence_counts.get('announcement', 0) == 1 else 'were'} published.",
                *[item["ref"] for item in announcements][:3],
            )
        )

    content = {
        "format": FORMAT,
        "method": "digest",
        "period": {"start": period.start.isoformat(), "end": period.end.isoformat(), "label": label, "timezone": "Asia/Kolkata"},
        "executive_summary": summary,
        "developments": developments,
        "trends": trends,
        "categories": categories,
        "research_refs": [item["ref"] for item in research],
        "industry_refs": [item["ref"] for item in announcements],
        "opportunity_refs": [item["ref"] for item in listings],
        "education": education,
        "takeaways": takeaways,
        "editor_note": "",
        "statistics": {
            "articles": total,
            "articles_truncated": truncated,
            "cited": len(citations),
            "publishers": len(publishers),
            "categories": [{"label": key, "count": value} for key, value in by_category.most_common()],
            "evidence": dict(sorted(evidence_counts.items())),
            "headline_only": sum(1 for item in citations if item["headline_only"]),
        },
    }
    return content, citations


def stamp(content: dict, generated_at: datetime) -> dict:
    return {**content, "generated_at": generated_at.isoformat()}
