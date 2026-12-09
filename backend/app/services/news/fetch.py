"""SSRF-hardened feed fetching (port of server/news/fetch.js).

* reviewed catalog sources with an exact HTTPS URL, or administrator-registered http(s) feeds on public domain names;
* DNS is resolved first and every address must be a public IPv4 address
  (IPv6 fails closed, as in the legacy service);
* the connection is pinned to the validated address (Host header and TLS SNI
  keep the real hostname, so certificates are still verified) to prevent DNS
  rebinding between check and use;
* redirects are never followed; non-200 responses are errors;
* content type must be XML/RSS/Atom or JSON Feed, body capped at 1 MiB, total time capped;
* discovery searches (``access: search-api``, see ``discovery``) call only the reviewed API host of the catalog entry,
  at most as often as the provider allows (GDELT: one request every five seconds), and accept JSON only;
* publisher images (``fetch_image``) go through the same pinned, redirect-free path: HTTPS only, JPEG/PNG/WebP
  only, at most 3 MiB, and are re-encoded by the caller before anything is stored.
"""

import asyncio
import ipaddress
import logging
import socket
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from urllib.parse import urlsplit, urlunsplit

import httpx

from app.services.news import catalog, discovery, feeds
from app.services.news.categories import safe_news_url

logger = logging.getLogger("ai_club.news")

MAX_BYTES = 1024 * 1024
MAX_IMAGE_BYTES = 3 * 1024 * 1024
TOTAL_TIMEOUT = 12.0
# Search APIs answer more slowly than feeds (GDELT can take several seconds for the TLS handshake alone).
SEARCH_TIMEOUT = 35.0
SEARCH_HTTP_TIMEOUT = httpx.Timeout(30.0, connect=15.0)
HTTP_TIMEOUT = httpx.Timeout(10.0, connect=5.0)
IMAGE_TIMEOUT = 8.0
FEED_ACCEPT = "application/atom+xml,application/rss+xml,application/feed+json,application/xml,text/xml"
FEED_TYPES = ("xml", "rss", "atom", "json")
IMAGE_TYPES = ("image/jpeg", "image/png", "image/webp")
DNS_TIMEOUT = 3.0
USER_AGENT = "SIETAIClubNews/1.0 (metadata discovery; daily polling)"
BLOCKED_NETWORKS = [
    ipaddress.ip_network(net)
    for net in (
        "0.0.0.0/8",
        "10.0.0.0/8",
        "100.64.0.0/10",
        "127.0.0.0/8",
        "169.254.0.0/16",
        "172.16.0.0/12",
        "192.0.0.0/24",
        "192.0.2.0/24",
        "192.88.99.0/24",
        "192.168.0.0/16",
        "198.18.0.0/15",
        "198.51.100.0/24",
        "203.0.113.0/24",
        "224.0.0.0/3",
    )
]

Resolver = Callable[[str], Awaitable[list[str]]]


class FetchError(Exception):
    def __init__(self, message: str, *, status: int | None = None, retry_after: int = 0) -> None:
        super().__init__(message)
        self.status = status
        self.retry_after = retry_after


def is_public_address(address: str) -> bool:
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    if ip.version != 4:
        return False
    return ip.is_global and not any(ip in network for network in BLOCKED_NETWORKS)


async def system_resolver(host: str) -> list[str]:
    loop = asyncio.get_running_loop()
    infos = await loop.getaddrinfo(host, 443, family=socket.AF_INET, type=socket.SOCK_STREAM)
    return sorted({info[4][0] for info in infos})


def _retry_after(value: str | None) -> int:
    if not value:
        return 0
    if value.strip().isdigit():
        return max(0, int(value.strip()))
    try:
        return max(0, int((parsedate_to_datetime(value) - datetime.now(UTC)).total_seconds()))
    except (TypeError, ValueError):
        return 0


async def fetch_source(source: dict, *, resolver: Resolver = system_resolver, transport: httpx.AsyncBaseTransport | None = None) -> str:
    if source.get("access") == discovery.ACCESS and not source.get("custom"):
        return await _search(source, resolver, transport)
    if source.get("custom"):
        try:
            url = feeds.validate_feed_url(source.get("url"))
        except ValueError as error:
            raise FetchError(str(error)) from None
        try:
            return await asyncio.wait_for(_fetch(url, resolver, transport), TOTAL_TIMEOUT)
        except TimeoutError:
            raise FetchError("Source request timeout.") from None
    reviewed = catalog.approved(source.get("id"))
    if not reviewed or reviewed.get("url") != source.get("url") or not safe_news_url(source.get("url")):
        raise FetchError("Source is not approved.")
    try:
        return await asyncio.wait_for(_fetch(source["url"], resolver, transport), TOTAL_TIMEOUT)
    except TimeoutError:
        raise FetchError("Source request timeout.") from None


async def _search(source: dict, resolver: Resolver, transport: httpx.AsyncBaseTransport | None) -> str:
    reviewed = catalog.approved(source.get("id"))
    if not reviewed or reviewed.get("access") != discovery.ACCESS:
        raise FetchError("Source is not approved.")
    url = discovery.request_url(reviewed, datetime.now(UTC))
    api_host = urlsplit(reviewed["url"]).hostname
    if not safe_news_url(url) or urlsplit(url).hostname != api_host:
        raise FetchError("Search request is not for the reviewed API host.")
    await discovery.throttle(api_host)
    try:
        request = _get(url, resolver, transport, accept="application/json", types=("json",), limit=MAX_BYTES, http_timeout=SEARCH_HTTP_TIMEOUT)
        body = await asyncio.wait_for(request, SEARCH_TIMEOUT)
    except TimeoutError:
        raise FetchError("Source request timeout.") from None
    return body.decode("utf-8", errors="replace")


async def fetch_image(url: str, *, resolver: Resolver = system_resolver, transport: httpx.AsyncBaseTransport | None = None) -> bytes:
    """Download one publisher image (HTTPS, public address, no redirects, image types only, size-capped)."""
    if not safe_news_url(url):
        raise FetchError("Image address is not a public HTTPS URL.")
    try:
        return await asyncio.wait_for(
            _get(url, resolver, transport, accept=",".join(IMAGE_TYPES), types=IMAGE_TYPES, limit=MAX_IMAGE_BYTES), IMAGE_TIMEOUT
        )
    except TimeoutError:
        raise FetchError("Image request timeout.") from None


class _Overflow(Exception):
    def __init__(self, prefix: bytes):
        super().__init__("Source body exceeds limit.")
        self.prefix = prefix


async def _fetch(url: str, resolver: Resolver, transport: httpx.AsyncBaseTransport | None) -> str:
    """A feed body of at most MAX_BYTES. A longer feed is read only up to MAX_BYTES (no more is downloaded or held):
    its complete items there, the newest in a publisher's feed, are kept, so one large feed does not fail the
    source. A prefix without a complete item is still rejected."""
    try:
        body = await _get(url, resolver, transport, accept=FEED_ACCEPT, types=FEED_TYPES, limit=MAX_BYTES, keep_prefix=True)
    except _Overflow as overflow:
        salvaged = feeds.complete_items(overflow.prefix)
        if salvaged is None:
            raise FetchError("Source body exceeds limit.") from None
        logger.info("news_feed_truncated", extra={"host": urlsplit(url).hostname, "kept_bytes": len(salvaged)})
        body = salvaged
    return body.decode("utf-8", errors="replace")


async def _get(
    url: str,
    resolver: Resolver,
    transport: httpx.AsyncBaseTransport | None,
    *,
    accept: str,
    types: tuple[str, ...],
    limit: int,
    http_timeout: httpx.Timeout = HTTP_TIMEOUT,
    keep_prefix: bool = False,
) -> bytes:
    parts = urlsplit(url)
    host = parts.hostname or ""
    try:
        addresses = await asyncio.wait_for(resolver(host), DNS_TIMEOUT)
    except TimeoutError:
        raise FetchError("Source DNS timeout.") from None
    except OSError:
        raise FetchError("Source DNS lookup failed.") from None
    if not addresses or any(not is_public_address(address) for address in addresses):
        raise FetchError("Source DNS is not public.")
    pinned = urlunsplit((parts.scheme, addresses[0], parts.path, parts.query, ""))
    headers = {
        "Host": host,
        "Accept": accept,
        "User-Agent": USER_AGENT,
        "Accept-Encoding": "identity",
    }
    async with httpx.AsyncClient(transport=transport, follow_redirects=False, trust_env=False, timeout=http_timeout) as client:
        try:
            async with client.stream("GET", pinned, headers=headers, extensions={"sni_hostname": host}) as response:
                if response.status_code != 200:
                    raise FetchError(
                        f"Source HTTP {response.status_code}; redirects are not followed.",
                        status=response.status_code,
                        retry_after=_retry_after(response.headers.get("retry-after")),
                    )
                content_type = response.headers.get("content-type", "")
                declared = response.headers.get("content-length")
                too_long = bool(declared and declared.isdigit() and int(declared) > limit)
                if not any(token in content_type.lower() for token in types) or (too_long and not keep_prefix):
                    raise FetchError("Source content type or length rejected.")
                body = bytearray()
                async for chunk in response.aiter_bytes():  # decoded size is what is capped
                    body.extend(chunk)
                    if len(body) > limit:
                        if keep_prefix:
                            raise _Overflow(bytes(body[:limit]))
                        raise FetchError("Source body exceeds limit.")
        except httpx.HTTPError as error:
            raise FetchError(f"Source request failed: {type(error).__name__}.") from None
    return bytes(body)
