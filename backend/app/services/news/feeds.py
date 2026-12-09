"""Administrator-registered RSS/Atom sources: URL validation, summaries and source records."""

import html
import ipaddress
import re
from urllib.parse import urlsplit, urlunsplit

from app.services.content.common import plain_text

SUMMARY_LIMIT = 280
# Where the items of each feed format end, and the end tags that close the document after them.
_ITEM_ENDS = {"rss": (b"</item>", b"</channel></rss>"), "feed": (b"</entry>", b"</feed>"), "rdf": (b"</item>", b"</rdf:RDF>")}
_ROOT = re.compile(rb"<([A-Za-z_][\w.-]*:)?([A-Za-z_][\w.-]*)[\s>/]")
BLOCKED_SUFFIXES = (".local", ".internal", ".localhost", ".test", ".invalid", ".lan", ".home", ".corp")


def validate_feed_url(value: str | None, *, field: str = "Feed URL") -> str:
    """Absolute http(s) URL on a public-looking domain name, default port, no credentials."""
    text = str(value or "").strip()
    if not text or len(text) > 500:
        raise ValueError(f"{field} is required and must be at most 500 characters.")
    try:
        parts = urlsplit(text)
        port = parts.port
    except ValueError:
        raise ValueError(f"{field} is not a valid URL.") from None
    host = (parts.hostname or "").lower()
    if parts.scheme not in ("http", "https") or not host:
        raise ValueError(f"{field} must start with http:// or https://.")
    if parts.username or parts.password:
        raise ValueError(f"{field} must not contain credentials.")
    if port not in (None, 80 if parts.scheme == "http" else 443):
        raise ValueError(f"{field} must use the default port.")
    try:
        ipaddress.ip_address(host.strip("[]"))
    except ValueError:
        pass
    else:
        raise ValueError(f"{field} must use a domain name, not an IP address.")
    if "." not in host or host.endswith(".") or host == "localhost" or host.endswith(BLOCKED_SUFFIXES) or ":" in host:
        raise ValueError(f"{field} must point to a public website.")
    return urlunsplit((parts.scheme, host, parts.path or "/", parts.query, ""))


def safe_link(value: str | None) -> str | None:
    """Outbound article link from a feed: validated like a feed URL, tracking parameters removed."""
    try:
        url = validate_feed_url(value, field="Link")
    except ValueError:
        return None
    parts = urlsplit(url)
    query = "&".join(item for item in parts.query.split("&") if item and not re.match(r"(utm_|fbclid=|gclid=)", item, re.IGNORECASE))
    return urlunsplit((parts.scheme, parts.netloc, parts.path, query, ""))


def extractive_summary(description: str | None, limit: int = SUMMARY_LIMIT) -> str:
    """Deterministic trimming of a feed description: the leading sentences that fit, never the whole text."""
    text = plain_text(html.unescape(html.unescape(str(description or ""))), 4000)
    if not text:
        return ""
    sentences = re.split(r"(?<=[.!?])\s+", text)
    chosen = ""
    for index, sentence in enumerate(sentences[:2]):
        candidate = f"{chosen} {sentence}".strip()
        if len(candidate) > limit:
            break
        chosen = candidate
        if index == 0 and len(chosen) >= limit * 0.6:
            break
    if chosen:
        return chosen
    cut = text[: limit - 1].rsplit(" ", 1)[0].rstrip(" ,;:-")
    return (cut or text[: limit - 1]) + "…"


def source_from_row(row: dict) -> dict:
    name = row.get("name") or row["id"]
    return {
        "id": row["id"],
        "name": name,
        "url": row["url"],
        "homepage": row.get("homepage"),
        "access": "feed",
        "verified": True,
        "custom": True,
        "category": row.get("category") or "AI News",
        "contentType": "article",
        "intervalHours": row.get("interval_hours") or 6,
        "requestGapMs": 1500,
        "summaryMode": "feed",
        "attribution": row.get("attribution") or f"Source: {name}",
        "articleHosts": None,
    }


def complete_items(prefix: bytes, attempts: int = 8) -> bytes | None:
    """The leading bytes of an RSS, RDF or Atom feed cut at the end of its last complete item and closed, or None.

    For a feed longer than the fetch limit: only the bytes already read are used. The result is still parsed by
    the hardened parser (no DTD, no entities), so a cut that leaves malformed XML fails there; a cut inside a
    CDATA section is avoided by stepping back to an earlier item end."""
    head = re.sub(rb"<\?.*?\?>|<!--.*?-->|<!DOCTYPE[^>]*>", b"", prefix[:4096], flags=re.DOTALL)
    root = _ROOT.search(head)
    kind = root.group(2).decode().lower() if root else ""
    if kind not in _ITEM_ENDS:
        return None
    close, tail = _ITEM_ENDS[kind]
    if kind == "rdf":  # close the root with the prefix the document uses
        tail = b"</" + (root.group(1) or b"") + root.group(2) + b">"
    end = len(prefix)
    for _ in range(attempts):
        end = prefix.rfind(close, 0, end)
        if end == -1:
            return None
        cut = prefix[: end + len(close)]
        if cut.count(b"<![CDATA[") == cut.count(b"]]>"):
            return cut + tail
    return None
