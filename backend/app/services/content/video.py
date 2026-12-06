"""External video links: only YouTube and Vimeo, normalised to privacy-friendly embed URLs."""

import re
from urllib.parse import parse_qs, urlsplit

YOUTUBE_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com",
                 "www.youtube-nocookie.com"}
VIMEO_HOSTS = {"vimeo.com", "www.vimeo.com", "player.vimeo.com"}
YOUTUBE_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
VIMEO_ID = re.compile(r"^\d{4,12}$")


def normalize_video_url(value: str) -> tuple[str, str]:
    """Return ``(canonical_watch_url, embed_url)`` or raise ``ValueError``."""
    value = (value or "").strip()
    if len(value) > 500:
        raise ValueError("Video link is too long.")
    parts = urlsplit(value)
    host = (parts.hostname or "").lower()
    if parts.scheme not in ("https", "http") or parts.username or parts.password or parts.port not in (None, 80, 443):
        raise ValueError("Use a YouTube or Vimeo https link.")
    segments = [segment for segment in parts.path.split("/") if segment]
    if host == "youtu.be" or host in YOUTUBE_HOSTS:
        video_id = None
        if host == "youtu.be":
            video_id = segments[0] if segments else None
        elif segments[:1] == ["watch"]:
            video_id = (parse_qs(parts.query).get("v") or [None])[0]
        elif len(segments) >= 2 and segments[0] in {"embed", "shorts", "live", "v"}:
            video_id = segments[1]
        if not video_id or not YOUTUBE_ID.match(video_id):
            raise ValueError("The YouTube link does not contain a valid video id.")
        return f"https://www.youtube.com/watch?v={video_id}", f"https://www.youtube-nocookie.com/embed/{video_id}"
    if host in VIMEO_HOSTS:
        candidates = segments[1:2] if host == "player.vimeo.com" and segments[:1] == ["video"] else segments[-1:]
        video_id = candidates[0] if candidates else None
        if not video_id or not VIMEO_ID.match(video_id):
            raise ValueError("The Vimeo link does not contain a valid video id.")
        return f"https://vimeo.com/{video_id}", f"https://player.vimeo.com/video/{video_id}"
    raise ValueError("Only YouTube and Vimeo links are supported for external videos.")
