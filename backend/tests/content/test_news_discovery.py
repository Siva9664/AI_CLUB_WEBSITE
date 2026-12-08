"""AI news discovery (GDELT and Hacker News search): request building and rate limits, parsing, screening, the
verification rule (allowlisted publisher, two confirming allowlisted publishers, otherwise review), duplicates,
the review queue, domain lists and permissions. Provider responses are synthetic; no request leaves the process."""

import json
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest

from app.services.news import catalog, discovery, fetch, service
from app.services.news.fetch import FetchError
from tests.content.test_news_automation import FEEDS, NEWS, PUBLIC, by_source, collect, fake_fetcher

NOW = datetime.now(UTC)
GDELT = catalog.approved("gdelt-ai-discovery")
HN = catalog.approved("hn-ai-discovery")


@pytest.fixture
def offline(monkeypatch):
    FEEDS.clear()
    monkeypatch.setattr(service, "fetch_source", fake_fetcher)
    monkeypatch.setattr(discovery, "_last_request", {})

    async def no_wait(_seconds):
        return None

    monkeypatch.setattr(service, "retry_sleep", no_wait)


def gdelt(*articles: tuple[str, str], minutes=30) -> str:
    seen = (NOW - timedelta(minutes=minutes)).strftime("%Y%m%dT%H%M%SZ")
    found = [{"url": url, "title": title, "seendate": seen, "socialimage": url + ".jpg"} for title, url in articles]
    return json.dumps({"articles": found})


def hn(*hits: tuple[str, str | None]) -> str:
    created = (NOW - timedelta(hours=2)).isoformat()
    found = [{"objectID": str(index), "title": title, "url": url, "created_at": created} for index, (title, url) in enumerate(hits)]
    return json.dumps({"hits": found})


async def enable(client, *source_ids: str) -> None:
    for source_id in source_ids:
        response = await client.put(f"{NEWS}/sources/{source_id}", json={"enabled": True})
        assert response.status_code == 200, response.text


async def items(client, **params) -> list[dict]:
    response = await client.get(f"{NEWS}/items", params={"page_size": 50, **params})
    assert response.status_code == 200, response.text
    return response.json()["items"]


# --- providers: requests, parsing and rate limits ----------------------------------------------------------------


def test_discovery_sources_are_reviewed_catalog_entries():
    assert {"gdelt-ai-discovery", "hn-ai-discovery"} <= set(catalog.APPROVED_IDS)
    assert GDELT["dailyOnly"] and HN["dailyOnly"] and GDELT["access"] == HN["access"] == discovery.ACCESS


def test_requests_ask_only_for_recent_english_ai_results_from_the_reviewed_hosts():
    url = urlsplit(discovery.request_url(GDELT, NOW))
    query = parse_qs(url.query)
    assert url.hostname == "api.gdeltproject.org" and query["mode"] == ["artlist"] and query["format"] == ["json"]
    assert query["timespan"] == ["1d"] and "sourcelang:english" in query["query"][0] and '"artificial intelligence"' in query["query"][0]

    url = urlsplit(discovery.request_url(HN, NOW))
    query = parse_qs(url.query)
    since = int((NOW - timedelta(hours=discovery.LOOKBACK_HOURS)).timestamp())
    assert url.hostname == "hn.algolia.com" and url.path == "/api/v1/search_by_date"
    assert query["tags"] == ["story"] and query["numericFilters"] == [f"created_at_i>{since},points>=20"]


def test_results_become_metadata_without_images_or_text_posts():
    entries = discovery.parse_results(GDELT, gdelt(("OpenAI ships a new reasoning model", "https://www.reuters.com/tech/ai-1")))
    assert entries[0]["publisher"] == "reuters.com" and entries[0]["image"] is None and entries[0]["published_at"].endswith("+00:00")
    entries = discovery.parse_results(HN, hn(("Ask HN: favourite AI tools?", None), ("DeepMind robotics paper", "https://deepmind.google/x")))
    assert [entry["publisher"] for entry in entries] == ["deepmind.google"]  # text posts have no publisher link
    with pytest.raises(ValueError, match="JSON"):
        discovery.parse_results(GDELT, "<html>rate limited</html>")


async def test_gdelt_is_called_at_most_once_every_five_seconds(monkeypatch):
    monkeypatch.setattr(discovery, "_last_request", {})
    now = [100.0]
    slept: list[float] = []

    async def sleep(seconds):
        slept.append(seconds)
        now[0] += seconds

    def clock():
        return now[0]

    assert await discovery.throttle("api.gdeltproject.org", clock=clock, sleep=sleep) == 0
    now[0] += 1.5
    assert await discovery.throttle("api.gdeltproject.org", clock=clock, sleep=sleep) == pytest.approx(3.5)
    now[0] += 6
    assert await discovery.throttle("api.gdeltproject.org", clock=clock, sleep=sleep) == 0
    assert slept == [pytest.approx(3.5)]


async def test_the_fetcher_calls_only_the_reviewed_api_host_and_accepts_json(monkeypatch):
    monkeypatch.setattr(discovery, "_last_request", {})
    seen: list[httpx.Request] = []

    def answer(request):
        seen.append(request)
        return httpx.Response(200, headers={"Content-Type": "application/json; charset=utf-8"}, content=b'{"articles": []}')

    async def public(host):
        return ["93.184.216.34"]

    async def no_wait(host):
        return 0.0

    monkeypatch.setattr(discovery, "throttle", no_wait)
    body = await fetch.fetch_source(GDELT, resolver=public, transport=httpx.MockTransport(answer))
    assert body == '{"articles": []}' and seen[0].headers["host"] == "api.gdeltproject.org"
    assert seen[0].url.host == "93.184.216.34"  # pinned to the validated address
    html = httpx.MockTransport(lambda request: httpx.Response(200, headers={"Content-Type": "text/html"}, content=b"<html>"))
    with pytest.raises(FetchError, match="content type"):
        await fetch.fetch_source(GDELT, resolver=public, transport=html)
    with pytest.raises(FetchError, match="not approved"):
        await fetch.fetch_source({**GDELT, "id": "made-up-search"}, resolver=public, transport=html)

    async def private(host):
        return ["10.0.0.7"]

    with pytest.raises(FetchError, match="not public"):
        await fetch.fetch_source(GDELT, resolver=private, transport=httpx.MockTransport(answer))


# --- screening and the verification rule ---------------------------------------------------------------------


def test_screening_drops_blocked_non_https_and_off_topic_results():
    def reason(title, url):
        return discovery.screen({"title": title, "url": url, "publisher": discovery.publisher_of(url)}, blocked={"spam.example.com"})

    assert reason("New AI model beats benchmarks", "https://www.youtube.com/watch?v=1") == "Publisher domain is blocked."
    assert reason("New AI model beats benchmarks", "https://news.spam.example.com/a") == "Publisher domain is blocked."
    assert reason("New AI model beats benchmarks", "http://example.org/a") == "Not a public HTTPS link."
    assert reason("Travel agents expect record season", "https://www.reuters.com/a") == "Not about AI."
    assert reason("Researchers train a robot hand with reinforcement learning", "https://example.org/a") is None


def test_verification_rule():
    story = "Google unveils Gemini 4 model with faster reasoning"
    allowlisted = {"title": story, "url": "https://blog.google/a", "publisher": "blog.google"}
    unknown = {"title": story, "url": "https://ai-daily.example.net/a", "publisher": "ai-daily.example.net"}
    # (a) the publisher (or a parent domain) is allowlisted, by the reviewed list or by an administrator
    assert discovery.verify(allowlisted, allowed=set(), witnesses=[]) == ("publish", [])
    assert discovery.verify({**unknown, "publisher": "news.mit.edu"}, allowed=set(), witnesses=[]) == ("publish", [])
    assert discovery.verify(unknown, allowed={"example.net"}, witnesses=[]) == ("publish", [])
    assert discovery.verify({**unknown, "publisher": "evilmit.edu"}, allowed=set(), witnesses=[]) == ("review", [])
    # (b) two or more independent allowlisted publishers carry the same story
    one = [("theverge.com", "Gemini 4: Google unveils new model with faster reasoning")]
    two = one + [("reuters.com", "Google unveils Gemini 4 model, promising faster reasoning")]
    assert discovery.verify(unknown, allowed=set(), witnesses=one) == ("review", ["theverge.com"])
    assert discovery.verify(unknown, allowed=set(), witnesses=two) == ("publish", ["reuters.com", "theverge.com"])
    # not confirmations: a different story, a witness that is not allowlisted, the publisher confirming itself
    others = [("reuters.com", "Chip export rules tightened again"), ("ai-hype.example.org", story), ("ai-daily.example.net", story)]
    assert discovery.verify(unknown, allowed=set(), witnesses=others) == ("review", [])


# --- collection, duplicates and the review queue -----------------------------------------------------------------


async def test_daily_discovery_publishes_verified_articles_and_queues_the_rest(client, editor, offline, sql):
    await enable(client, "gdelt-ai-discovery", "hn-ai-discovery")
    FEEDS[GDELT["url"]] = gdelt(
        ("Anthropic and OpenAI agree on AI safety testing framework", "https://www.reuters.com/technology/ai-safety-1?utm_source=x"),
        ("Anthropic, OpenAI agree AI safety testing framework with regulators", "https://apnews.com/article/ai-safety"),
        ("AI safety testing framework agreed by Anthropic and OpenAI", "https://ai-daily.example.net/safety"),
        ("Startup claims AI breakthrough in battery chemistry", "https://hype-wire.example.org/battery"),
        ("Celebrity gossip roundup of the week", "https://www.bbc.com/news/gossip"),
        ("New AI video tool goes viral", "https://www.youtube.com/watch?v=abc"),
    )
    FEEDS[HN["url"]] = hn(("Open-source LLM tops coding benchmark", "https://huggingface.co/blog/coder"), ("Ask HN: favourite AI tools?", None))

    incremental = by_source(await collect("incremental"))
    assert incremental["gdelt-ai-discovery"]["reason"] == "Runs in the daily 06:00 run only."
    run = by_source(await collect("daily"))
    found, hacker = run["gdelt-ai-discovery"], run["hn-ai-discovery"]
    assert found["status"] == "success" and found["fetched"] == 6
    # Reuters and AP are allowlisted; the unknown site's version of the story is confirmed by both of them
    assert found["inserted"] == 3 and found["duplicate"] == 0 and found["queued"] == 1  # queued: the unverified battery claim
    assert found["rejected_reasons"] == {"Not about AI.": 1, "Publisher domain is blocked.": 1}
    assert hacker["fetched"] == 1 and hacker["inserted"] == 1 and hacker["queued"] == 0

    public = (await client.get(PUBLIC, params={"page_size": 50})).json()["items"]
    reuters = next(item for item in public if "reuters" in item["original_url"])
    assert reuters["original_url"] == "https://www.reuters.com/technology/ai-safety-1"  # tracking parameter removed
    assert reuters["source_name"] == "reuters.com" and reuters["attribution"].startswith("Reported by reuters.com.")
    assert "GDELT" in reuters["attribution"] and reuters["image"] is None and 0 < len(reuters["summary"]) <= 280
    assert not any("hype-wire" in item["original_url"] for item in public)  # waiting for review is not public

    queue = await items(client, approval="pending")
    assert [item["publisher"] for item in queue] == ["hype-wire.example.org"] and queue[0]["status"] == "draft"
    unknown = next(item for item in await items(client, q="safety testing framework") if item["publisher"] == "ai-daily.example.net")
    assert unknown["approval"] == "approved" and unknown["confirmed_by"] == ["apnews.com", "reuters.com"]

    # the same results again: duplicates, nothing new and nothing queued twice
    rerun = by_source(await collect("source", only="gdelt-ai-discovery"))["gdelt-ai-discovery"]
    assert rerun["inserted"] == 0 and rerun["queued"] == 0 and rerun["duplicate"] == 4
    assert sql("SELECT count(*) FROM news_details WHERE publisher = 'hype-wire.example.org'", fetch="one")[0] == 1
    runs = (await client.get(f"{NEWS}/runs")).json()["items"]
    assert [run["mode"] for run in runs][:2] == ["source", "daily"]


async def test_two_allowlisted_publishers_confirm_an_unknown_publishers_story(client, editor, offline):
    await enable(client, "gdelt-ai-discovery")
    FEEDS[GDELT["url"]] = gdelt(
        ("India launches national AI compute mission for universities", "https://www.thehindu.com/sci-tech/ai-mission"),
        ("National AI compute mission for universities launched by India", "https://www.livemint.com/ai/compute-mission"),
        ("India's national AI compute mission for universities launched today", "https://campus-ai.example.in/mission"),
    )
    result = by_source(await collect("daily"))["gdelt-ai-discovery"]
    assert result["inserted"] == 3 and result["queued"] == 0
    stored = await items(client, q="compute mission")
    confirmed = next(item for item in stored if item["publisher"] == "campus-ai.example.in")
    assert confirmed["approval"] == "approved" and confirmed["confirmed_by"] == ["livemint.com", "thehindu.com"]
    assert next(item for item in stored if item["publisher"] == "thehindu.com")["confirmed_by"] == []  # rule (a)


async def test_review_queue_approve_reject_and_allowlist_a_publisher(client, editor, offline, sql):
    await enable(client, "gdelt-ai-discovery")
    FEEDS[GDELT["url"]] = gdelt(
        ("Lab reports AI model that designs proteins", "https://bio-ai.example.org/proteins"),
        ("Second AI protein story from the same lab", "https://bio-ai.example.org/second"),
        ("Unverified AI stock tip of the day", "https://tips.example.com/ai-stock"),
        ("Robot chef cooks dosa with computer vision", "https://kitchen-tech.example.org/dosa"),
    )
    assert by_source(await collect("daily"))["gdelt-ai-discovery"]["queued"] == 4
    queue = {item["original_url"]: item for item in await items(client, approval="pending")}

    approved = await client.post(f"{NEWS}/items/{queue['https://kitchen-tech.example.org/dosa']['id']}/approve")
    assert approved.status_code == 200 and approved.json()["status"] == "published"
    rejected = await client.post(f"{NEWS}/items/{queue['https://tips.example.com/ai-stock']['id']}/reject")
    assert rejected.status_code == 200 and rejected.json()["approval"] == "rejected"

    as_url = await client.post(f"{NEWS}/discovery/domains", json={"domain": "https://www.Bio-AI.example.org/", "list": "allow"})
    assert as_url.status_code == 400  # a domain, not a URL
    added = await client.post(f"{NEWS}/discovery/domains", json={"domain": "www.Bio-AI.example.org", "list": "allow", "note": "Reviewed lab"})
    assert added.status_code == 201 and added.json() == {"domain": "bio-ai.example.org", "list": "allow", "published": 2}
    assert await items(client, approval="pending") == []
    titles = {item["title"] for item in (await client.get(PUBLIC, params={"page_size": 50})).json()["items"]}
    assert {"Lab reports AI model that designs proteins", "Robot chef cooks dosa with computer vision"} <= titles
    assert "Unverified AI stock tip of the day" not in titles

    listing = (await client.get(f"{NEWS}/discovery/domains")).json()
    assert [(row["domain"], row["list"], row["note"]) for row in listing["items"]] == [("bio-ai.example.org", "allow", "Reviewed lab")]
    assert "reuters.com" in listing["reviewed_allow"] and "youtube.com" in listing["reviewed_block"] and listing["pending"] == 0
    assert (await client.post(f"{NEWS}/discovery/domains", json={"domain": "youtube.com", "list": "allow"})).status_code == 409
    assert sql("SELECT count(*) FROM activity_logs WHERE action = 'news.discovery_domain.allow'", fetch="one")[0] == 1

    # a blocked domain is dropped from later runs; removing it is audit-logged and a second removal is a 404
    assert (await client.post(f"{NEWS}/discovery/domains", json={"domain": "tips.example.com", "list": "block"})).status_code == 201
    FEEDS[GDELT["url"]] = gdelt(("Another AI stock tip", "https://tips.example.com/next"))
    result = by_source(await collect("source", only="gdelt-ai-discovery"))["gdelt-ai-discovery"]
    assert result["rejected_reasons"] == {"Publisher domain is blocked.": 1}
    assert (await client.delete(f"{NEWS}/discovery/domains/tips.example.com")).status_code == 204
    assert (await client.delete(f"{NEWS}/discovery/domains/tips.example.com")).status_code == 404
    assert sql("SELECT count(*) FROM activity_logs WHERE action = 'news.discovery_domain.remove'", fetch="one")[0] == 1


async def test_a_failing_provider_does_not_stop_the_others(client, editor, offline):
    await enable(client, "gdelt-ai-discovery", "hn-ai-discovery")
    FEEDS[GDELT["url"]] = [FetchError("Source HTTP 429; redirects are not followed.", status=429, retry_after=5)]
    FEEDS[HN["url"]] = hn(("Nvidia and Microsoft publish AI chip roadmap", "https://www.theverge.com/ai-chips"))
    run = await collect("daily")
    results = by_source(run)
    assert results["gdelt-ai-discovery"]["status"] == "failed" and results["gdelt-ai-discovery"]["attempts"] == 1  # 429: not retried
    assert results["hn-ai-discovery"]["inserted"] == 1 and run["status"] == "partial"


async def test_a_slow_search_service_runs_last_and_gives_up_after_two_timeouts(client, editor, offline):
    await enable(client, "gdelt-ai-discovery", "hn-ai-discovery", "nasa-technology")
    timeout = FetchError("Source request failed: ConnectTimeout.")
    FEEDS[GDELT["url"]] = [timeout, timeout, gdelt(("Never reached", "https://www.reuters.com/x"))]
    FEEDS[HN["url"]] = hn()
    FEEDS[catalog.approved("nasa-technology")["url"]] = "<rss version='2.0'><channel><title>NASA</title></channel></rss>"
    run = await collect("daily")
    assert [result["source_id"] for result in run["results"]] == ["nasa-technology", "hn-ai-discovery", "gdelt-ai-discovery"]
    gdelt_result = run["results"][-1]
    assert gdelt_result["status"] == "failed" and gdelt_result["attempts"] == 2 and "ConnectTimeout" in gdelt_result["error"]


async def test_discovery_endpoints_need_the_news_permission(client, make_user, new_client):
    moderator, password = make_user("community_moderator")
    other = await new_client()
    await other.login(moderator["member_id"], password)
    assert (await other.get(f"{NEWS}/discovery/domains")).status_code == 403
    assert (await other.post(f"{NEWS}/discovery/domains", json={"domain": "example.org", "list": "allow"})).status_code == 403
    assert (await other.delete(f"{NEWS}/discovery/domains/example.org")).status_code == 403
    student, student_password = make_user("student")
    learner = await new_client()
    await learner.login(student["member_id"], student_password)
    assert (await learner.get(f"{NEWS}/items", params={"approval": "pending"})).status_code == 403
    anonymous = await new_client()
    assert (await anonymous.get(f"{NEWS}/discovery/domains")).status_code == 401
