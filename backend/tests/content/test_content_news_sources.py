"""Administrator news sources, automatic publication, refresh locking and history."""

from datetime import UTC, datetime, timedelta

import httpx
import pytest

from app.services.news import feeds, fetch, service
from app.services.news.fetch import FetchError
from tests.content.test_content_news import rss

NEWS = "/api/v1/admin/content/news"
NOW = datetime.now(UTC)
LONG = (
    "First sentence about a new robotics result. Second sentence adds context for readers. "
    "Third sentence must not appear. " + "More filler text. " * 80
)


def feed(items):
    body = "".join(
        f"<item><title>{title}</title><link>{link}</link><guid>{link}</guid>"
        f"<pubDate>{(NOW - timedelta(hours=1)).strftime('%a, %d %b %Y %H:%M:%S +0000')}</pubDate>"
        f"<description>&lt;p&gt;{description}&lt;/p&gt;</description></item>"
        for title, link, description in items
    )
    return f'<?xml version="1.0"?><rss version="2.0"><channel><title>Synthetic</title>{body}</channel></rss>'


GOOD = feed(
    [
        ("Synthetic robot learns to stack blocks", "http://news.example.org/a?utm_source=x", LONG),
        ("Synthetic robot learns to stack blocks!", "http://news.example.org/b", "Same title, another link."),
        ("Synthetic lab opens new wing", "http://news.example.org/c", "Short note."),
        ("Synthetic bad link", "http://127.0.0.1/secret", "Private address."),
    ]
)
FEEDS: dict[str, str | Exception] = {}


async def fake_fetcher(source: dict) -> str:
    value = FEEDS[source["url"]]
    if isinstance(value, Exception):
        raise value
    return value


@pytest.fixture
def no_network(monkeypatch):
    FEEDS.clear()
    monkeypatch.setattr(service, "fetch_source", fake_fetcher)


async def add_source(client, name="Synthetic Feed", url="http://feeds.example.org/rss.xml", **extra):
    response = await client.post(f"{NEWS}/sources", json={"name": name, "url": url, "category": "technology-news", **extra})
    assert response.status_code == 201, response.text
    return response.json()


@pytest.mark.parametrize(
    "url",
    [
        "ftp://feeds.example.org/rss",
        "file:///etc/passwd",
        "http://127.0.0.1/rss",
        "https://10.0.0.5/feed",
        "http://localhost/rss",
        "http://user:pass@feeds.example.org/rss",
        "http://feeds.example.org:8080/rss",
        "http://printer.internal/rss",
        "feeds.example.org/rss",
        "http://[::1]/rss",
    ],
)
async def test_source_url_validation_rejects_unsafe_hosts(client, editor, url):
    assert (await client.post(f"{NEWS}/sources", json={"name": "Bad", "url": url})).status_code == 422
    assert (await client.post(f"{NEWS}/sources/test", json={"url": url})).status_code == 422


async def test_fetch_of_custom_source_pins_public_addresses(monkeypatch):
    source = {"id": "custom-x", "url": "http://feeds.example.org/rss.xml", "custom": True}

    async def private(host):
        return ["192.168.1.9"]

    async def public(host):
        return ["93.184.216.34"]

    with pytest.raises(FetchError, match="not public"):
        await fetch.fetch_source(source, resolver=private, transport=httpx.MockTransport(lambda request: httpx.Response(200)))
    seen = {}

    def ok(request):
        seen["url"], seen["host"] = str(request.url), request.headers["host"]
        return httpx.Response(200, headers={"Content-Type": "application/atom+xml"}, content=b"<feed/>")

    assert await fetch.fetch_source(source, resolver=public, transport=httpx.MockTransport(ok)) == "<feed/>"
    assert seen["url"].startswith("http://93.184.216.34/") and seen["host"] == "feeds.example.org"
    redirect = httpx.MockTransport(lambda request: httpx.Response(302, headers={"Location": "http://169.254.169.254/"}))
    with pytest.raises(FetchError, match="HTTP 302"):
        await fetch.fetch_source(source, resolver=public, transport=redirect)
    with pytest.raises(FetchError, match="http"):
        await fetch.fetch_source({**source, "url": "ftp://feeds.example.org/x"}, resolver=public, transport=redirect)


def test_extractive_summary_is_short_and_deterministic():
    summary = feeds.extractive_summary(f"&lt;p&gt;{LONG}&lt;/p&gt;")
    assert summary == "First sentence about a new robotics result. Second sentence adds context for readers."
    assert feeds.extractive_summary(LONG) == feeds.extractive_summary(LONG)
    single = feeds.extractive_summary("word " * 400)
    assert len(single) <= feeds.SUMMARY_LIMIT and single.endswith("…")
    assert feeds.extractive_summary("") == ""


async def test_source_crud_and_test_fetch(client, editor, no_network):
    created = await add_source(client, attribution="Synthetic Wire")
    assert created["custom"] is True and created["enabled"] is True and created["attribution"] == "Synthetic Wire"
    assert (await client.post(f"{NEWS}/sources", json={"name": "Again", "url": created["url"]})).status_code == 409
    listed = {item["id"]: item for item in (await client.get(f"{NEWS}/sources")).json()["items"]}
    assert created["id"] in listed and listed["nasa-technology"]["custom"] is False
    edited = await client.patch(f"{NEWS}/sources/{created['id']}", json={"name": "Renamed", "interval_hours": 12})
    assert edited.status_code == 200 and edited.json()["name"] == "Renamed" and edited.json()["interval_hours"] == 12
    assert (await client.patch(f"{NEWS}/sources/{created['id']}", json={"url": "http://127.0.0.1/x"})).status_code == 422
    assert (await client.patch(f"{NEWS}/sources/nasa-technology", json={"name": "Hijack"})).status_code == 400
    assert (await client.delete(f"{NEWS}/sources/nasa-technology")).status_code == 400
    assert (await client.put(f"{NEWS}/sources/{created['id']}", json={"enabled": False})).json()["enabled"] is False

    FEEDS[created["url"]] = GOOD
    probe = (await client.post(f"{NEWS}/sources/test", json={"url": created["url"]})).json()
    assert probe["ok"] is True and probe["items"] == 4 and len(probe["sample"]) == 3
    FEEDS[created["url"]] = FetchError("Source DNS is not public.")
    failed = (await client.post(f"{NEWS}/sources/test", json={"url": created["url"]})).json()
    assert failed["ok"] is False and "not public" in failed["error"]
    assert (await client.delete(f"{NEWS}/sources/{created['id']}")).status_code == 204


async def test_custom_source_collects_autopublishes_and_dedupes(client, editor, no_network, sql):
    source = await add_source(client)
    FEEDS[source["url"]] = GOOD
    run = (await client.post(f"{NEWS}/collect")).json()
    assert run["status"] == "success", run
    result = run["results"][0]
    assert (result["fetched"], result["inserted"], result["duplicate"], result["rejected"]) == (4, 2, 1, 1)
    public = (await client.get("/api/v1/public/news")).json()["items"]
    assert {item["title"] for item in public} == {"Synthetic robot learns to stack blocks", "Synthetic lab opens new wing"}
    first = next(item for item in public if item["title"].startswith("Synthetic robot"))
    assert len(first["summary"]) <= feeds.SUMMARY_LIMIT and "Third sentence" not in first["summary"]
    assert first["original_url"] == "http://news.example.org/a" and first["source_name"] == "Synthetic Feed"
    assert first["attribution"] == "Source: Synthetic Feed"
    assert sql("SELECT count(*) FROM content_entries WHERE page_key = 'news' AND (body <> '' OR status <> 'published')", fetch="one")[0] == 0
    # Re-running finds nothing new even though custom sources ignore the polling interval for manual runs.
    sql("DELETE FROM rate_limit_counters")
    again = (await client.post(f"{NEWS}/collect")).json()
    assert again["results"][0]["inserted"] == 0 and again["results"][0]["duplicate"] == 3

    item = next(entry for entry in (await client.get(f"{NEWS}/items")).json()["items"] if entry["title"] == "Synthetic lab opens new wing")
    assert item["source_id"] == source["id"] and item["approval"] == "approved"
    assert (await client.patch(f"{NEWS}/items/{item['id']}", json={"title": "Synthetic lab opens a wing"})).status_code == 200
    assert (await client.post(f"{NEWS}/items/{item['id']}/unpublish")).json()["status"] == "draft"
    assert (await client.get("/api/v1/public/news")).json()["total"] == 1
    assert (await client.post(f"{NEWS}/items/{item['id']}/publish")).json()["status"] == "published"
    assert (await client.get("/api/v1/public/news")).json()["total"] == 2
    assert (await client.delete(f"{NEWS}/items/{item['id']}")).status_code == 204
    assert (await client.get("/api/v1/public/news")).json()["total"] == 1
    assert (await client.delete(f"{NEWS}/sources/{source['id']}")).status_code == 409  # still has collected articles

    await client.put(f"{NEWS}/sources/{source['id']}", json={"enabled": False})
    assert (await client.get("/api/v1/public/news")).json()["total"] == 0


async def test_failed_source_does_not_stop_others_and_is_retried(client, editor, no_network, sql):
    broken = await add_source(client, name="Broken", url="http://broken.example.org/rss")
    healthy = await add_source(client, name="Healthy", url="http://healthy.example.org/rss")
    FEEDS[broken["url"]] = FetchError("Source HTTP 500; redirects are not followed.", status=500)
    FEEDS[healthy["url"]] = feed([("Synthetic healthy story", "http://healthy.example.org/1", "Works fine.")])
    run = (await client.post(f"{NEWS}/collect")).json()
    by_source = {item["source_id"]: item for item in run["results"]}
    assert run["status"] == "partial"
    assert by_source[broken["id"]]["status"] == "failed" and "HTTP 500" in by_source[broken["id"]]["error"]
    assert by_source[healthy["id"]]["inserted"] == 1
    assert (await client.get("/api/v1/public/news")).json()["total"] == 1

    # The failed source's interval reservation is released, so the next run retries it (also for catalog sources).
    assert sql("SELECT count(*) FROM news_ingestion_leases WHERE id = %s", (f"source:{broken['id']}",), fetch="one")[0] == 0
    FEEDS[broken["url"]] = feed([("Synthetic recovered story", "http://broken.example.org/1", "Back online.")])
    sql("DELETE FROM rate_limit_counters")
    retry = (await client.post(f"{NEWS}/collect")).json()
    assert {item["source_id"]: item for item in retry["results"]}[broken["id"]]["inserted"] == 1

    history = (await client.get(f"{NEWS}/runs")).json()
    assert history["total"] == 2
    newest, oldest = history["items"]
    assert oldest["status"] == "partial" and newest["status"] == "success"
    assert {entry["source_id"] for entry in oldest["results"]} == {broken["id"], healthy["id"]}
    assert next(entry for entry in oldest["results"] if entry["source_id"] == broken["id"])["error"]
    sources = {item["id"]: item for item in (await client.get(f"{NEWS}/sources")).json()["items"]}
    assert sources[broken["id"]]["last_run"]["result"]["inserted"] == 1 and sources[broken["id"]]["item_count"] == 1


async def test_manual_refresh_refuses_a_concurrent_run(client, editor, no_network, sql):
    sql("INSERT INTO news_ingestion_leases (id, owner, expires_at) VALUES ('collection', 'other-worker', NOW() + INTERVAL '5 minutes')")
    refused = await client.post(f"{NEWS}/collect")
    assert refused.status_code == 409 and refused.json()["code"] == "COLLECTION_RUNNING"
    assert sql("SELECT status, trigger_type FROM news_ingestion_runs", fetch="one") == ("skipped", "admin")
    assert (await client.get("/api/v1/public/news")).json()["total"] == 0


async def test_news_permissions(client, make_user, new_client):
    user, password = make_user("community_moderator")
    other = await new_client()
    await other.login(user["member_id"], password)
    for method, path in (("get", "/sources"), ("get", "/runs"), ("post", "/collect")):
        assert (await getattr(other, method)(f"{NEWS}{path}")).status_code == 403
    assert (await other.post(f"{NEWS}/sources", json={"name": "Nope", "url": "http://feeds.example.org/x"})).status_code == 403
    assert rss  # imported helper stays referenced
