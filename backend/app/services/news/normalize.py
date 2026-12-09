"""Feed parsing and metadata-only normalisation (port of server/news/normalize.js).

Only title, link, identifiers, dates, source classification, tags and the address of the image the publisher
attaches to the entry are kept, plus a short summary: the leading one or two sentences of the feed description,
trimmed deterministically to a few hundred characters (see ``feeds``). Full descriptions, abstracts and article
bodies are never stored, and article pages are never fetched. RSS 2.0, RSS 1.0 (RDF), Atom and JSON Feed
(https://jsonfeed.org, the format of many publisher APIs) are understood.
"""

import html
import json
import re
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from urllib.parse import urlsplit, urlunsplit

from defusedxml import ElementTree
from defusedxml.common import DefusedXmlException

from app.services.content.common import plain_text
from app.services.news import feeds
from app.services.news.categories import NEWS_CATEGORIES, news_category, safe_news_url, title_key
from app.services.news.tags import auto_tags, keyword_category

MAX_FEED_BYTES = 1024 * 1024
MRSS = "http://search.yahoo.com/mrss/"
MIN_TITLE_LENGTH = 10
PROMOTIONAL = re.compile(
    r"\b(promo codes?|coupons?|discount codes?|deals? of the day|gift cards?|buy now|cashback|sponsored|affiliate)\b", re.IGNORECASE
)
NOT_A_PHOTO = re.compile(r"(pixel|tracker|tracking|spacer|1x1|feedburner|\.gif(\?|$)|\.svg(\?|$))", re.IGNORECASE)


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


def _namespace(tag: str) -> str:
    return tag[1:].split("}", 1)[0] if isinstance(tag, str) and tag.startswith("{") else ""


def _entry_image(entry, description: str) -> str | None:
    """The publisher's own image for the entry: Media RSS, an image enclosure, or the first <img> of the summary."""
    for element in entry.iter():
        local, namespace = _local(element.tag), _namespace(element.tag)
        kind = (element.get("type") or "").lower()
        if namespace == MRSS and local in ("content", "thumbnail") and element.get("url"):
            if local == "thumbnail" or element.get("medium") == "image" or kind.startswith("image/") or (not kind and not element.get("medium")):
                return element.get("url")
        if local == "enclosure" and kind.startswith("image/") and element.get("url"):
            return element.get("url")
        if local == "link" and element.get("rel") == "enclosure" and kind.startswith("image/") and element.get("href"):
            return element.get("href")
    found = re.search(r"""<img[^>]+src=["']([^"']+)["']""", description or "", re.IGNORECASE)
    return found.group(1) if found else None


def _parse_json_feed(text: str) -> list[dict]:
    try:
        document = json.loads(text)
    except ValueError as error:
        raise FeedError("Malformed JSON feed.") from error
    if not isinstance(document, dict) or not str(document.get("version", "")).startswith("https://jsonfeed.org/version/"):
        raise FeedError("Not a JSON Feed.")
    entries = document.get("items")
    if not isinstance(entries, list):
        raise FeedError("The JSON Feed has no items.")
    items = []
    for entry in entries[:100]:
        if not isinstance(entry, dict):
            continue
        description = entry.get("summary") or entry.get("content_text") or entry.get("content_html") or ""
        tags = entry.get("tags") if isinstance(entry.get("tags"), list) else []
        items.append(
            {
                "title": str(entry.get("title") or ""),
                "url": str(entry.get("url") or entry.get("external_url") or ""),
                "external_id": str(entry.get("id") or ""),
                "published_at": str(entry.get("date_published") or entry.get("date_modified") or ""),
                "categories": [str(tag) for tag in tags if isinstance(tag, (str, int))],
                "description": str(description),
                "image": str(entry.get("image") or entry.get("banner_image") or "") or None,
            }
        )
    return items


def parse_feed(xml: str) -> list[dict]:
    if len(xml.encode("utf-8")) > MAX_FEED_BYTES:
        raise FeedError("Unsafe or oversized XML.")
    if xml.lstrip().startswith("{"):
        return _parse_json_feed(xml)
    if re.search(r"<!DOCTYPE|<!ENTITY", xml, re.IGNORECASE):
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
        description = _text(entry, "description") or _text(entry, "summary") or _text(entry, "subtitle")
        items.append(
            {
                "title": _text(entry, "title"),
                "url": url,
                "external_id": _text(entry, "id") or _text(entry, "guid"),
                "published_at": published,
                "categories": [value for value in categories if value],
                "description": description,
                "image": _entry_image(entry, description or _text(entry, "content") or _text(entry, "encoded")),
            }
        )
    return items


def feed_image(value: str | None) -> str | None:
    """A publisher image address worth keeping: public HTTPS, no tracking pixels, icons or SVG."""
    url = safe_news_url(value)
    if not url or len(url) > 1000 or NOT_A_PHOTO.search(url):
        return None
    return url


def normalize_article(
    entry: dict,
    source: dict,
    clock: datetime | None = None,
    *,
    rules: list[tuple[str, list[str]]] | None = None,
    archive_days: int | None = None,
) -> dict:
    """Raise ``ValueError`` for anything that is not safe, complete, allowlisted metadata.

    ``rules`` are administrator keyword rules (category label, keywords); ``archive_days`` rejects entries that
    would be archived at once.
    """
    now = clock or datetime.now(UTC)
    # Some publishers escape titles twice (&amp;amp; in the XML), which leaves a literal "&amp;" once parsed:
    # decode like the description does, before markup is stripped. React escapes the result when rendering.
    title = plain_text(html.unescape(html.unescape(str(entry.get("title") or ""))), 220)
    if title and (len(title) < MIN_TITLE_LENGTH or PROMOTIONAL.search(title)):
        raise ValueError("Promotional or too-short title.")
    if any(PROMOTIONAL.search(str(label)) for label in entry.get("categories") or []):
        raise ValueError("Marked as sponsored or promotional by the publisher.")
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
    if archive_days and source.get("feedDateMeaning") != "event-start" and published < now - timedelta(days=archive_days):
        raise ValueError("Older than the archive window.")
    host = urlsplit(canonical).hostname
    discovered = source.get("access") == "search-api"  # verified against the publisher allowlist in ``discovery``
    if not custom and not discovered and host not in (source.get("articleHosts") or []):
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
    else:
        category = source["category"]  # fixed, or replaced by the keyword rules below
    mode = source.get("summaryMode")
    if mode not in ("research-metadata", "metadata", "feed", "discovery", "headline"):
        raise ValueError("No reviewed summary adapter for source.")
    # Headline sources (third-party publishers) lend their title, link, date and feed categories only: the publisher's
    # description is never stored, shown or used.
    description = "" if mode == "headline" else str(entry.get("description") or "")
    if content_type not in ("event", "hackathon") and source.get("categoryPolicy") != "fixed":
        ruled = keyword_category(" ".join([title, *entry.get("categories", []), description[:2000]]), rules or [])
        category = ruled or (detected if detected in NEWS_CATEGORIES else source["category"])
    day = published.date().isoformat()
    name = plain_text(source.get("name"), 100)
    excerpt = feeds.extractive_summary(description) if description else ""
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
    elif discovered:
        publisher = plain_text(entry.get("publisher") or host, 100)
        summary = f"Reported by {publisher} on {day}. Read the full article on the publisher's site."
    elif mode == "headline":
        summary = f"Reported by {name} on {day}. Read the full article on the publisher's site."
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
        "tags": auto_tags(title, excerpt, entry.get("categories", [])),
        "image_url": None if discovered or mode == "headline" else feed_image(entry.get("image")),
    }
    if discovered:
        article["publisher"] = (entry.get("publisher") or host or "").lower()
    if event_start:
        article["opportunity"] = {"startDate": event_start.isoformat(), "verificationStatus": "unverified"}
    return article
