"""News categories and URL normalisation (port of shared/news.js)."""

import re
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

NEWS_CATEGORIES = ["AI News", "Technology News", "Hackathons", "Events and Opportunities"]
LEGACY_NEWS_CATEGORIES = ["Announcements", "Events", "Workshops", "Achievements"]
ALL_CATEGORIES = NEWS_CATEGORIES + LEGACY_NEWS_CATEGORIES
AUTO_PUBLISH_ELIGIBLE = {"AI News", "Technology News"}


def category_key(label: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", label.lower()).strip("-")


KEY_TO_LABEL = {category_key(label): label for label in ALL_CATEGORIES}


def news_category(value: str | None) -> str:
    text = str(value or "").lower()
    for item in ALL_CATEGORIES:
        if item.lower() == text:
            return item
    if re.search(r"hackathon|competition|coding contest", text):
        return "Hackathons"
    if re.search(r"workshop|webinar|conference|opportunit", text):
        return "Events and Opportunities"
    if re.search(r"cs\.(ai|lg)|machine learning|generative|artificial intelligence", text):
        return "AI News"
    if re.search(r"cs\.se|software|cybersecurity|cloud|robotics|open.source", text):
        return "Technology News"
    if re.search(r"achiev|award|contest", text):
        return "Achievements"
    if re.search(r"announc|update", text):
        return "Announcements"
    return "Events"


def safe_news_url(value: str | None) -> str | None:
    """HTTPS-only public URL, without credentials, fragments or tracking parameters; query sorted."""
    try:
        parts = urlsplit(str(value or "").strip())
        port = parts.port
    except ValueError:
        return None
    host = (parts.hostname or "").lower()
    if parts.scheme != "https" or parts.username or parts.password or (port not in (None, 443)):
        return None
    if (
        not host
        or host.endswith(".")
        or "." not in host
        or re.fullmatch(r"[\d.]+", host)
        or ":" in host
        or re.search(r"(^|\.)(localhost|local|internal|test|invalid)$", host)
    ):
        return None
    query = sorted(
        (key, val) for key, val in parse_qsl(parts.query, keep_blank_values=True) if not re.match(r"^(utm_|fbclid$|gclid$)", key, re.IGNORECASE)
    )
    path = parts.path or "/"
    return urlunsplit(("https", host, path, urlencode(query), ""))


def title_key(title: str) -> str:
    """Normalised title used for duplicate detection (matches the SQL backfill in migration 0003)."""
    return re.sub(r"[^a-z0-9]+", " ", (title or "").lower()).strip()
