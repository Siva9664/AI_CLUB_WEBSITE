"""Feed parsing and metadata-only normalisation (port of server/news/normalize.js).

Only title, link, identifiers, dates and source classification are kept, plus a
short summary: the leading one or two sentences of the feed description,
trimmed deterministically to a few hundred characters (see ``feeds``). Full
descriptions, abstracts, article bodies and images are never stored.
"""

import re
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from urllib.parse import urlsplit, urlunsplit

from defusedxml import ElementTree
from defusedxml.common import DefusedXmlException

from app.services.content.common import plain_text
from app.services.news import feeds
from app.services.news.categories import NEWS_CATEGORIES, news_category, safe_news_url, title_key

MAX_FEED_BYTES = 1024 * 1024


class FeedError(ValueError):
    pass


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1] if isinstance(tag, str) else ""


def _children(element, name: str) -> list:
    return [child for child in element if _local(child.tag) == name]


def _text(element, name: str) -> str:
    found = _children(element, name)
    return "".join(found[0].itertext()).strip() if found else ""


def normalize_date(value: str | None) -> datetime | None:
    if not value or not isinstance(value, str):
        return None
    value = value.strip()
    parsed: datetime | None = None
    try:
        parsed = parsedate_to_datetime(value)
    except (TypeError, ValueError, IndexError):
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    if parsed is None:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def parse_feed(xml: str) -> list[dict]:
    if len(xml.encode("utf-8")) > MAX_FEED_BYTES or re.search(r"<!DOCTYPE|<!ENTITY", xml, re.IGNORECASE):
        raise FeedError("Unsafe or oversized XML.")
    try:
        root = ElementTree.fromstring(xml, forbid_dtd=True, forbid_entities=True, forbid_external=True)
    except (ElementTree.ParseError, DefusedXmlException) as error:
        raise FeedError("Malformed XML.") from error
    kind = _local(root.tag)
    if kind == "feed":
        entries, atom = _children(root, "entry"), True
    elif kind == "rss":
        channel = _children(root, "channel")
        entries, atom = (_children(channel[0], "item") if channel else []), False
    elif kind == "RDF":
        entries, atom = _children(root, "item"), False
    else:
        raise FeedError("Not an RSS/Atom feed.")
    items = []
    for entry in entries[:100]:
        if atom:
            links = _children(entry, "link")
            link = next((item for item in links if item.get("rel") == "alternate" and item.get("type") in (None, "text/html")), None)
            if link is None:
                link = next((item for item in links if not item.get("rel")), None)
            url = link.get("href") if link is not None else _text(entry, "id")
        else:
            url = _text(entry, "link")
        published = next((_text(entry, name) for name in ("published", "pubDate", "date", "updated") if _text(entry, name)), "")
        categories = [item.get("term") or "".join(item.itertext()).strip() for item in _children(entry, "category")]
        items.append(
            {
                "title": _text(entry, "title"),
                "url": url,
                "external_id": _text(entry, "id") or _text(entry, "guid"),
                "published_at": published,
                "categories": [value for value in categories if value],
                "description": _text(entry, "description") or _text(entry, "summary") or _text(entry, "subtitle"),
            }
        )
    return items


def normalize_article(entry: dict, source: dict, clock: datetime | None = None) -> dict:
    """Raise ``ValueError`` for anything that is not safe, complete, allowlisted metadata."""
    now = clock or datetime.now(UTC)
    title = plain_text(entry.get("title"), 220)
    raw_url = str(entry.get("url") or "")
    if source["id"] == "arxiv-research" and raw_url.startswith("http://arxiv.org/abs/"):
        raw_url = "https:" + raw_url[len("http:") :]
    custom = bool(source.get("custom"))
    canonical = feeds.safe_link(raw_url) if custom else safe_news_url(raw_url)
    event_start = normalize_date(entry.get("published_at")) if source.get("feedDateMeaning") == "event-start" else None
    published = now if source.get("feedDateMeaning") == "event-start" else normalize_date(entry.get("published_at"))
    if source.get("feedDateMeaning") == "event-start" and (
        source.get("contentType") != "event" or not event_start or event_start > now + timedelta(days=3 * 366)
    ):
        raise ValueError("Invalid feed event date.")
    if not title or not canonical or not published or published > now + timedelta(minutes=5):
        raise ValueError("Missing or invalid article metadata.")
    host = urlsplit(canonical).hostname
    if not custom and host not in (source.get("articleHosts") or []):
        raise ValueError("Article publisher is not allowlisted.")
    if source["id"] == "arxiv-research":
        parts = urlsplit(canonical)
        if not re.fullmatch(r"/abs/[\w./-]+", parts.path):
            raise ValueError("Only arXiv abstract links are permitted.")
        canonical = urlunsplit((parts.scheme, parts.netloc, re.sub(r"v\d+$", "", parts.path), "", ""))
    detected = news_category(" ".join([*entry.get("categories", []), title]))
    content_type = source.get("contentType") or "article"
    if content_type == "event":
        category = "Events and Opportunities"
    elif content_type == "hackathon":
        category = "Hackathons"
    elif source.get("categoryPolicy") == "fixed":
        category = source["category"]
    else:
        category = detected if detected in NEWS_CATEGORIES else source["category"]
    mode = source.get("summaryMode")
    if mode not in ("research-metadata", "metadata", "feed"):
        raise ValueError("No reviewed summary adapter for source.")
    day = published.date().isoformat()
    name = plain_text(source.get("name"), 100)
    excerpt = feeds.extractive_summary(entry.get("description"))
    if excerpt:
        summary = excerpt
    elif mode == "research-metadata":
        classification = plain_text(", ".join(entry.get("categories", [])), 100) or "not supplied"
        summary = (
            f"Research preprint published on {day}. Source classification: {classification}. Review the original research "
            "and its limitations at the source; preprints may not be peer reviewed."
        )
    elif content_type == "event" and event_start:
        summary = (
            f"Event listing discovered on {day}. The official {name} feed lists a scheduled start of "
            f"{event_start.date().isoformat()}. Registration and eligibility need administrator verification. "
            "Check the organizer's original listing."
        )
    elif content_type == "event":
        summary = (
            f"Event listing discovered on {day}. Registration dates, eligibility and event details require administrator "
            "verification at the original organizer's listing."
        )
    else:
        summary = f"Update published by {name} on {day}. Read the original publisher's announcement for the full details."
    article = {
        "title": title,
        "summary": summary,
        "canonical_url": canonical,
        "title_key": title_key(title),
        "external_id": plain_text(entry.get("external_id") or canonical, 500),
        "published_at": published,
        "category": category,
        "content_type": content_type,
        "opportunity": {},
    }
    if event_start:
        article["opportunity"] = {"startDate": event_start.isoformat(), "verificationStatus": "unverified"}
    return article
