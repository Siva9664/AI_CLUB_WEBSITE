"""Technology news discovery through free search APIs (GDELT DOC 2.0 and the Hacker News Algolia API).

The search APIs only *discover* links. Each result is reduced to metadata (title, link, publisher domain, date and,
when the API supplies one, a snippet trimmed to a short factual summary); article pages are never fetched and no
images are taken from search results.

Verification rule (docs/NEWS_SOURCES.md, NEWS_ARCHITECTURE_REPORT.md). A discovered article is published
automatically only when:

(a) its publisher's domain is on the reviewed allowlist (``discovery_domains.json`` plus domains administrators add);
    or
(b) the same story is confirmed by two or more independent allowlisted publishers (other domains, in this run's
    results or among articles collected in the last three days).

Anything else goes to the "Discovered — needs review" queue (``approval = 'pending'``, not public). Results from a
blocked domain, without an AI subject in the title, or not on a public HTTPS address are dropped and the reason is
recorded in the run history.

Each discovery source names its ``subject``: ``ai`` (the default) keeps AI stories only; ``technology`` also keeps
cybersecurity, cloud, software, data science, robotics and IoT, electronics (PCB, VLSI, semiconductors), AR/VR,
quantum and computing research stories.
"""

import asyncio
import json
import re
import time
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.parse import urlencode, urlsplit

from app.services.news.categories import safe_news_url
from app.services.news.normalize import FeedError

ACCESS = "search-api"
LOOKBACK_HOURS = 26
MIN_GAP_SECONDS = {"api.gdeltproject.org": 5.0, "hn.algolia.com": 1.0}
SAME_STORY = 0.5
CORROBORATION_NEEDED = 2
REVIEWED: dict = json.loads((Path(__file__).with_name("discovery_domains.json")).read_text(encoding="utf-8"))
ALLOWLIST: frozenset[str] = frozenset(REVIEWED["allow"])
BLOCKLIST: frozenset[str] = frozenset(REVIEWED["block"])
AI_SUBJECT = re.compile(
    r"(\bai\b|\ba\.i\.|\bartificial intelligence\b|\bmachine learning\b|\bdeep learning\b|\bneural networks?\b|\bllms?\b|"
    r"\blarge language models?\b|\bgenerative\b|\bgenai\b|\bchatbots?\b|\bchatgpt\b|\bgpt-?\d|\bfoundation models?\b|"
    r"\bcomputer vision\b|\brobot(s|ics)?\b|\breinforcement learning\b|\bdiffusion models?\b|\bagentic\b|\bopenai\b|"
    r"\banthropic\b|\bdeepmind\b|\bhugging ?face\b|\bmultimodal\b|\bspeech recognition\b|\bself-driving\b|"
    r"\b(image|video|language|reasoning|frontier|ai) models?\b|\bsuperintelligen(ce|t)\b)",
    re.IGNORECASE,
)
TECH_SUBJECT = re.compile(
    r"(\bcyber ?security\b|\bcyber ?attacks?\b|\bvulnerabilit(y|ies)\b|\bzero-day\b|\bransomware\b|\bmalware\b|\bphishing\b|"
    r"\bdata breach(es)?\b|\bcve-\d|\bencryption\b|\bcryptograph(y|ic)\b|\bpasskeys?\b|"
    r"\bcloud\b|\bkubernetes\b|\bserverless\b|\bdevops\b|\bdata ?centers?\b|\baws\b|\bazure\b|"
    r"\bsoftware\b|\bopen[- ]source\b|\bprogramming\b|\bprogrammers?\b|\bdevelopers?\b|\bcompilers?\b|\bapis?\b|"
    r"\bpython\b|\brust\b|\bjavascript\b|\btypescript\b|\blinux\b|\bgithub\b|\bdatabases?\b|\bpostgres(ql)?\b|"
    r"\bdata science\b|\bdata scientists?\b|\banalytics\b|\bbig data\b|\bdatasets?\b|"
    r"\biot\b|\binternet of things\b|\bembedded\b|\bmicrocontrollers?\b|\braspberry pi\b|\barduino\b|\bsensors?\b|\bdrones?\b|"
    r"\bpcbs?\b|\bprinted circuit boards?\b|\bvlsi\b|\bsemiconductors?\b|\bchips?\b|\bchipmakers?\b|\bfpgas?\b|\basics?\b|"
    r"\brisc-v\b|\bgpus?\b|\bcpus?\b|\bprocessors?\b|\btransistors?\b|\bfoundr(y|ies)\b|\btsmc\b|\blithography\b|"
    r"\baugmented reality\b|\bvirtual reality\b|\bmixed reality\b|\bar/vr\b|\bxr\b|\bheadsets?\b|"
    r"\bquantum\b|\bsupercomputers?\b|\bcomputing\b|\bcomputer scien(ce|tists?)\b|\b5g\b|\b6g\b|\bsatellites?\b|"
    r"\bhack(ers?|ing|ed)\b|\bbreach(es)?\b|\bexploit(s|ed)?\b|\bflaws?\b|\bbugs?\b|\bzero[- ]days?\b|\bspyware\b|\bbotnets?\b|"
    r"\bwindows\b|\bmicrosoft\b|\bnvidia\b|\bintel\b|\bamd\b|\bqualcomm\b|\bspacex\b|\brockets?\b|\bspacecraft\b|\borbit(al)?\b|"
    r"\bengineers?\b|\bengineering\b|\brobotaxis?\b|\bhumanoids?\b|\bjava\b|\bjdk\b|\bbrowsers?\b|\bchrome\b|\bfirefox\b|"
    r"\bkernel\b|\b3d print(ing|ers?|ed)?\b|\bcnc\b|\belectronics\b|\bbatter(y|ies)\b)",
    re.IGNORECASE,
)
SUBJECTS = {"ai": (AI_SUBJECT,), "technology": (AI_SUBJECT, TECH_SUBJECT)}
STOPWORDS = frozenset(
    "a an and are as at be by for from has have how in into is it its new of on or over says that the their this to up "
    "use uses using was were what when why will with after before about more than".split()
)
Sleep = Callable[[float], Awaitable]
_last_request: dict[str, float] = {}


async def throttle(host: str, *, clock: Callable[[], float] = time.monotonic, sleep: Sleep = asyncio.sleep) -> float:
    """Keep each provider's published request rate (GDELT asks for at most one request every five seconds)."""
    gap = MIN_GAP_SECONDS.get(host, 1.0)
    waited = 0.0
    previous = _last_request.get(host)
    if previous is not None:
        waited = max(0.0, previous + gap - clock())
        if waited:
            await sleep(waited)
    _last_request[host] = clock()
    return waited


def request_url(source: dict, now: datetime) -> str:
    """The search request for this run; only the reviewed API host is ever contacted."""
    provider = source.get("provider")
    if provider == "gdelt":
        terms = " OR ".join(f'"{term}"' if " " in term else term for term in source["terms"])
        query = {
            "query": f"({terms}) sourcelang:english",
            "mode": "artlist",
            "format": "json",
            "sort": "datedesc",
            "maxrecords": str(source.get("maxResults", 75)),
            "timespan": "1d",
        }
        return f"https://api.gdeltproject.org/api/v2/doc/doc?{urlencode(query)}"
    if provider == "hn-algolia":
        since = int((now - timedelta(hours=LOOKBACK_HOURS)).timestamp())
        query = {
            "query": " ".join(source.get("terms") or []),
            "tags": "story",
            "numericFilters": f"created_at_i>{since},points>={int(source.get('minPoints', 20))}",
            "hitsPerPage": str(source.get("maxResults", 50)),
        }
        return f"https://hn.algolia.com/api/v1/search_by_date?{urlencode(query)}"
    raise ValueError("Unknown discovery provider.")


def _gdelt_date(value: str) -> str:
    try:
        return datetime.strptime(value, "%Y%m%dT%H%M%SZ").replace(tzinfo=UTC).isoformat()
    except (TypeError, ValueError):
        return ""


def parse_results(source: dict, body: str) -> list[dict]:
    """Search results as feed-like entries (title, url, date, snippet, publisher); never an image."""
    try:
        data = json.loads(body or "{}")
    except ValueError:
        raise FeedError("The search service did not return JSON.") from None
    entries: list[dict] = []
    if source.get("provider") == "gdelt":
        for item in data.get("articles") or []:
            if not isinstance(item, dict):
                continue
            entries.append(
                {
                    "title": str(item.get("title") or ""),
                    "url": str(item.get("url") or ""),
                    "external_id": str(item.get("url") or ""),
                    "published_at": _gdelt_date(str(item.get("seendate") or "")),
                    "categories": [],
                    "description": "",
                    "image": None,
                }
            )
    elif source.get("provider") == "hn-algolia":
        for item in data.get("hits") or []:
            if not isinstance(item, dict) or not item.get("url"):
                continue  # Ask HN and other text posts have no publisher link
            entries.append(
                {
                    "title": str(item.get("title") or ""),
                    "url": str(item.get("url") or ""),
                    "external_id": f"hn:{item.get('objectID')}",
                    "published_at": str(item.get("created_at") or ""),
                    "categories": [],
                    "description": "",
                    "image": None,
                }
            )
    for entry in entries:
        entry["publisher"] = publisher_of(entry["url"])
    return entries


def publisher_of(url: str | None) -> str:
    host = (urlsplit(str(url or "")).hostname or "").lower()
    return host[4:] if host.startswith("www.") else host


def listed(domain: str, domains) -> bool:
    """The domain or one of its parent domains is on the list (news.mit.edu matches mit.edu)."""
    domain = domain.lower().strip(".")
    return any(domain == item or domain.endswith("." + item) for item in domains)


def about_ai(title: str) -> bool:
    return bool(AI_SUBJECT.search(title or ""))


def on_subject(title: str, subject: str = "ai") -> bool:
    """The headline is about the source's subject (``ai`` or the wider ``technology``)."""
    return any(pattern.search(title or "") for pattern in SUBJECTS.get(subject, SUBJECTS["ai"]))


def words(title: str) -> frozenset[str]:
    return frozenset(word for word in re.findall(r"[a-z0-9]+", (title or "").lower()) if word not in STOPWORDS and len(word) > 1)


def same_story(first: str, second: str) -> bool:
    """Two headlines report the same story: most of their meaningful words are shared."""
    a, b = words(first), words(second)
    if len(a) < 3 or len(b) < 3:
        return False
    shared = len(a & b)
    return shared >= 3 and shared / len(a | b) >= SAME_STORY


def screen(entry: dict, *, blocked, subject: str = "ai") -> str | None:
    """Why a result is dropped before verification, or None to keep it."""
    url = safe_news_url(entry.get("url"))
    if not url:
        return "Not a public HTTPS link."
    domain = entry.get("publisher") or publisher_of(url)
    if listed(domain, BLOCKLIST) or listed(domain, blocked):
        return "Publisher domain is blocked."
    if not on_subject(entry.get("title") or "", subject):
        return "Not about AI." if subject == "ai" else "Not about technology."
    return None


def verify(entry: dict, *, allowed, witnesses: list[tuple[str, str]]) -> tuple[str, list[str]]:
    """``("publish", [])`` for an allowlisted publisher, ``("publish", domains)`` when two or more independent
    allowlisted publishers carry the same story, otherwise ``("review", domains)``.

    ``witnesses`` are (publisher domain, title) pairs from this run's results and recent stored articles.
    """
    domain = entry.get("publisher") or publisher_of(entry.get("url"))
    if listed(domain, ALLOWLIST) or listed(domain, allowed):
        return "publish", []
    confirmed = sorted(
        {
            other
            for other, title in witnesses
            if other != domain and (listed(other, ALLOWLIST) or listed(other, allowed)) and same_story(entry.get("title") or "", title)
        }
    )
    return ("publish" if len(confirmed) >= CORROBORATION_NEEDED else "review"), confirmed
