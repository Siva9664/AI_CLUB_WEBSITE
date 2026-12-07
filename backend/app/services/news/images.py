"""Publisher images for collected news, served from this site.

Only sources an administrator has marked "publisher permits showing feed images" have images downloaded. The
image is the one the publisher attaches to the feed entry (never scraped from the article page), downloaded
through the same SSRF-hardened fetcher as feeds, checked by its bytes and re-encoded without metadata (the
media library's validation), then stored under ``STORAGE_ROOT/news-images``. Visitors' browsers therefore never
contact the publisher, and the site's Content-Security-Policy (``img-src 'self'``) stays unchanged.
"""

import hashlib
import logging
import os
import re
import tempfile
from collections.abc import Awaitable, Callable
from pathlib import Path

from app.core.config import settings
from app.core.database import Executor, execute, scalar
from app.services.media.validation import MediaRejected, process_image, sniff
from app.services.news.fetch import FetchError, fetch_image

logger = logging.getLogger("ai_club.news")
NAME = re.compile(r"^[a-f0-9]{40}\.(jpg|png|webp)$")
MEDIA_TYPES = {".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}
ImageFetcher = Callable[[str], Awaitable[bytes]]


def directory() -> Path:
    return Path(settings.storage_root).resolve() / "news-images"


def path_for(name: str) -> Path | None:
    if not NAME.fullmatch(name or ""):
        return None
    path = directory() / name
    return path if path.is_file() else None


def media_type(name: str) -> str:
    return MEDIA_TYPES[Path(name).suffix]


async def store(db: Executor, entry_id: str, url: str, *, fetcher: ImageFetcher | None = None) -> str | None:
    """Download, verify, re-encode and record the image of one article. Returns the stored name, or None."""
    fetcher = fetcher or fetch_image
    try:
        data = await fetcher(url)
        media = sniff(data[:64])
        if media is None or media.kind != "image":
            raise MediaRejected("Not a JPEG, PNG or WebP image.")
        encoded, _width, _height = process_image(data, media)
    except (FetchError, MediaRejected) as error:
        logger.info("news_image_skipped", extra={"entry": entry_id, "reason": str(error)[:120]})
        return None
    name = hashlib.sha256(url.encode("utf-8")).hexdigest()[:40] + media.extension
    target = directory()
    target.mkdir(parents=True, exist_ok=True)
    if not (target / name).is_file():
        handle, temporary = tempfile.mkstemp(dir=target, prefix=".incoming-")
        with os.fdopen(handle, "wb") as output:
            output.write(encoded)
        os.replace(temporary, target / name)
    await execute(db, "UPDATE news_details SET image_file = :name WHERE content_id = :id", {"name": name, "id": entry_id})
    return name


async def remove_if_unused(db: Executor, name: str | None) -> None:
    if not name or not NAME.fullmatch(name):
        return
    if await scalar(db, "SELECT 1 FROM news_details WHERE image_file = :name LIMIT 1", {"name": name}):
        return
    path = directory() / name
    if path.is_file():
        path.unlink()
