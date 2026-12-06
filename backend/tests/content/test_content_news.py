"""News pipeline with mocked HTTP: parsing, SSRF guards, dedupe, categories, approval, trending, schedule."""

from datetime import UTC, datetime, time, timedelta

import httpx
import pytest

from app.services.news import catalog, fetch, service
from app.services.news.normalize import FeedError, normalize_article, parse_feed

NEWS = "/api/v1/admin/content/news"
NOW = datetime.now(UTC)


def rss(items: list[tuple[str, str, datetime]]) -> str:
    body = "".join(
        f"<item><title>{title}</title><link>{link}</link><guid>{link}</guid>"
        f"<pubDate>{date.strftime('%a, %d %b %Y %H:%M:%S +0000')}</pubDate>"
        "<description>Full article text that must never be stored.</description></item>"
        for title, link, date in items
    )
    return f'<?xml version="1.0"?><rss version="2.0"><channel><title>Synthetic</title>{body}</channel></rss>'


ARXIV = f"""<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>http://arxiv.org/abs/2612.00001v2</id>
    <title>Synthetic Study of Gradient Things</title>
    <published>{(NOW - timedelta(hours=3)).strftime("%Y-%m-%dT%H:%M:%SZ")}</published>
    <summary>Abstract text that must never be stored.</summary>
    <link href="http://arxiv.org/abs/2612.00001v2" rel="alternate" type="text/html"/>
    <link href="http://arxiv.org/pdf/2612.00001v2" rel="related" type="application/pdf"/>
    <category term="cs.LG"/>
  </entry>
  <entry>
    <id>bad</id><title>Elsewhere</title><published>{NOW.strftime("%Y-%m-%dT%H:%M:%SZ")}</published>
    <link href="https://evil.example.com/abs/1" rel="alternate"/>
  </entry>
</feed>"""

FEEDS = {
    "nasa-technology": rss(
        [("Synthetic NASA Robotics Update for Lunar Rovers", "https://www.nasa.gov/synthetic-rovers/?utm_source=x", NOW - timedelta(hours=5))]
    ),
    "nist-information-technology": rss(
        [
            ("Synthetic NASA Robotics Update for Lunar Rover", "https://www.nist.gov/synthetic-near-duplicate", NOW - timedelta(hours=4)),
            ("Synthetic NIST Cybersecurity Guidance Draft", "https://www.nist.gov/synthetic-guidance", NOW - timedelta(hours=2)),
        ]
    ),
    "nist-events": rss([("Synthetic AI Workshop", "https://www.nist.gov/news-events/events/synthetic-workshop", NOW + timedelta(days=20))]),
    "arxiv-research": ARXIV,
}


async def fake_fetcher(source: dict) -> str:
    return FEEDS[source["id"]]


@pytest.fixture
def no_network(monkeypatch):
    monkeypatch.setattr(service, "fetch_source", fake_fetcher)


def test_parse_and_normalize_metadata_only():
    entries = parse_feed(ARXIV)
    assert len(entries) == 2
    article = normalize_article(entries[0], catalog.BY_ID["arxiv-research"])
    assert article["canonical_url"] == "https://arxiv.org/abs/2612.00001"
    assert article["category"] == "AI News"
    assert article["summary"] == "Abstract text that must never be stored."  # short extractive summary, never a body
    assert "body" not in article
    with pytest.raises(ValueError):
        normalize_article(entries[1], catalog.BY_ID["arxiv-research"])
    with pytest.raises(FeedError):
        parse_feed('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><rss><channel/></rss>')
    with pytest.raises(FeedError):
        parse_feed("<html><body>not a feed</body></html>")


def test_public_address_classifier():
    for address in (
        "127.0.0.1",
        "10.1.2.3",
        "172.16.0.1",
        "192.168.1.1",
        "169.254.169.254",
        "100.64.0.1",
        "0.0.0.0",  # noqa: S104 - asserting it is rejected
        "192.0.2.10",
        "198.51.100.7",
        "203.0.113.9",
        "224.0.0.1",
        "::1",
        "2001:db8::1",
        "::ffff:127.0.0.1",
        "nonsense",
    ):
        assert fetch.is_public_address(address) is False, address
    for address in ("93.184.216.34", "192.0.66.108", "8.8.8.8"):
        assert fetch.is_public_address(address) is True, address


async def test_fetch_rejects_private_dns_redirects_and_bad_content():
    source = catalog.BY_ID["nasa-technology"]

    async def private(host):
        return ["127.0.0.1"]

    async def mixed(host):
        return ["93.184.216.34", "10.0.0.5"]

    async def public(host):
        return ["93.184.216.34"]

    for resolver in (private, mixed):
        with pytest.raises(fetch.FetchError, match="not public"):
            await fetch.fetch_source(source, resolver=resolver, transport=httpx.MockTransport(lambda request: httpx.Response(200)))

    seen = {}

    def redirect(request):
        seen["url"], seen["host"], seen["sni"] = str(request.url), request.headers["host"], request.extensions.get("sni_hostname")
        return httpx.Response(302, headers={"Location": "http://169.254.169.254/latest/meta-data"})

    with pytest.raises(fetch.FetchError, match="HTTP 302"):
        await fetch.fetch_source(source, resolver=public, transport=httpx.MockTransport(redirect))
    assert seen["url"].startswith("https://93.184.216.34/") and seen["host"] == "www.nasa.gov" and seen["sni"] == "www.nasa.gov"

    html = httpx.MockTransport(lambda request: httpx.Response(200, headers={"Content-Type": "text/html"}, content=b"<html></html>"))
    with pytest.raises(fetch.FetchError, match="content type"):
        await fetch.fetch_source(source, resolver=public, transport=html)
    huge = httpx.MockTransport(
        lambda request: httpx.Response(200, headers={"Content-Type": "application/rss+xml"}, content=b"<rss>" + b" " * (fetch.MAX_BYTES + 10))
    )
    with pytest.raises(fetch.FetchError, match="length rejected|exceeds"):
        await fetch.fetch_source(source, resolver=public, transport=huge)
    good = httpx.MockTransport(lambda request: httpx.Response(200, headers={"Content-Type": "application/rss+xml"}, content=b"<rss/>"))
    assert await fetch.fetch_source(source, resolver=public, transport=good) == "<rss/>"
    with pytest.raises(fetch.FetchError, match="not approved"):
        await fetch.fetch_source({**source, "url": "https://www.nasa.gov/other"}, resolver=public, transport=good)
    with pytest.raises(fetch.FetchError, match="not approved"):
        await fetch.fetch_source(catalog.BY_ID["django"], resolver=public, transport=good)


async def _enable(client, *ids):
    for source_id in ids:
        response = await client.put(f"{NEWS}/sources/{source_id}", json={"enabled": True})
        assert response.status_code == 200, response.text


async def test_collection_dedupe_categories_and_approval(client, editor, sql, no_network):
    assert (await client.put(f"{NEWS}/sources/django", json={"enabled": True})).status_code == 400
    await _enable(client, "nasa-technology", "nist-information-technology", "nist-events", "arxiv-research")
    run = (await client.post(f"{NEWS}/collect")).json()
    assert run["status"] == "success", run
    results = {item["source_id"]: item for item in run["results"]}
    assert results["nasa-technology"]["inserted"] == 1
    assert results["nist-information-technology"]["duplicate"] == 1 and results["nist-information-technology"]["inserted"] == 1
    assert results["arxiv-research"]["inserted"] == 1 and results["arxiv-research"]["rejected"] == 1
    assert results["nist-events"]["inserted"] == 1

    rows_ = sql("SELECT title, excerpt, body FROM content_entries WHERE page_key = 'news'")
    assert rows_ and all(row[2] == "" and len(row[1]) <= 280 for row in rows_)  # summaries only, no article bodies
    assert (
        sql("SELECT canonical_url FROM news_details WHERE source_id = 'nasa-technology'", fetch="one")[0] == "https://www.nasa.gov/synthetic-rovers/"
    )

    # Everything valid is published at once: no pending queue and no approval step.
    assert sql("SELECT count(*) FROM news_details WHERE approval <> 'approved'", fetch="one")[0] == 0
    assert (await client.get(f"{NEWS}/items?approval=pending")).json()["total"] == 0
    public = (await client.get("/api/v1/public/news")).json()
    titles = {item["title"]: item for item in public["items"]}
    assert "Synthetic AI Workshop" in titles
    nasa = titles["Synthetic NASA Robotics Update for Lunar Rovers"]
    assert nasa["category"] == "technology-news" and nasa["category_label"] == "Technology News"
    assert nasa["source_name"] == "NASA Technology" and nasa["attribution"].startswith("Source: NASA Technology")
    assert nasa["original_url"] == "https://www.nasa.gov/synthetic-rovers/" and nasa["trending_score"] > 0
    assert nasa["summary"] == "Full article text that must never be stored."

    event = next(item for item in (await client.get(f"{NEWS}/items?status=published")).json()["items"] if item["title"] == "Synthetic AI Workshop")
    assert event["category_label"] == "Events and Opportunities"
    assert (await client.patch(f"{NEWS}/items/{event['id']}", json={"body": "full text"})).status_code == 400
    categories = {item["key"]: item["count"] for item in (await client.get("/api/v1/public/news/categories")).json()["items"]}
    assert categories["events-and-opportunities"] == 1
    assert (await client.get("/api/v1/public/news?category=events-and-opportunities")).json()["total"] == 1
    assert (await client.get("/api/v1/public/news?q=cybersecurity")).json()["total"] == 1

    # Second run: leases block immediate re-polling; once cleared everything is a duplicate.
    again = (await client.post(f"{NEWS}/collect")).json()
    assert {item["status"] for item in again["results"]} == {"skipped"}
    sql("DELETE FROM news_ingestion_leases")
    sql("DELETE FROM rate_limit_counters")
    third = (await client.post(f"{NEWS}/collect")).json()
    assert sum(item["inserted"] for item in third["results"]) == 0

    await client.post(f"{NEWS}/items/{event['id']}/unpublish")
    assert (await client.get("/api/v1/public/news?category=events-and-opportunities")).json()["total"] == 0

    await client.put(f"{NEWS}/sources/nasa-technology", json={"enabled": False})
    assert "Synthetic NASA Robotics Update for Lunar Rovers" not in {
        item["title"] for item in (await client.get("/api/v1/public/news")).json()["items"]
    }
    runs = (await client.get(f"{NEWS}/runs")).json()
    assert runs["total"] == 3 and runs["items"][0]["trigger_type"] == "admin"


async def test_collection_lease_prevents_double_run(sql, no_network):
    from app.core.database import SessionFactory

    sql("INSERT INTO news_ingestion_leases (id, owner, expires_at) VALUES ('collection', 'other-worker', NOW() + INTERVAL '5 minutes')")
    async with SessionFactory() as db:
        result = await service.collect(db, trigger="scheduler")
    assert result["status"] == "skipped"
    assert sql("SELECT status, trigger_type FROM news_ingestion_runs", fetch="one") == ("skipped", "scheduler")


async def test_manual_news_trending_and_revisions(client, editor):
    created = await client.post(
        f"{NEWS}/items",
        json={
            "title": "Synthetic club announcement",
            "summary": "Synthetic summary.",
            "category": "announcements",
            "source_url": "https://example.org/post?utm_source=x",
        },
    )
    assert created.status_code == 201, created.text
    item = created.json()
    assert item["original_url"] == "https://example.org/post" and item["status"] == "draft"
    assert (await client.get("/api/v1/public/news")).json()["total"] == 0
    published = await client.post(f"{NEWS}/items/{item['id']}/publish")
    assert published.status_code == 200, published.text
    other = (await client.post(f"{NEWS}/items", json={"title": "Synthetic second note", "category": "AI News"})).json()
    await client.post(f"{NEWS}/items/{other['id']}/publish")
    await client.patch(f"{NEWS}/items/{other['id']}", json={"trending": True, "trending_boost": 10})
    trending = (await client.get("/api/v1/public/news/trending")).json()["items"]
    assert [entry["title"] for entry in trending][0] == "Synthetic second note"
    listed = (await client.get("/api/v1/public/news")).json()["items"]
    manual = next(entry for entry in listed if entry["id"] == item["id"])
    assert manual["source_name"] == "SIET AI Club" and manual["category"] == "announcements" and manual["source_url"] is None

    await client.patch(f"{NEWS}/items/{item['id']}", json={"title": "Synthetic renamed"})
    revisions = (await client.get(f"{NEWS}/items/{item['id']}/revisions")).json()["items"]
    first = revisions[-1]["revision"]
    restored = (await client.post(f"{NEWS}/items/{item['id']}/revisions/{first}/restore")).json()
    assert restored["title"] == "Synthetic club announcement"
    dup = await client.post(f"{NEWS}/items", json={"title": "Dup", "source_url": "https://example.org/post"})
    assert dup.status_code == 409
    bulk = (await client.post(f"{NEWS}/items/bulk", json={"ids": [item["id"], other["id"]], "action": "hide"})).json()
    assert bulk["succeeded"] == 2
    assert (await client.get("/api/v1/public/news")).json()["total"] == 0


async def test_manual_collect_is_rate_limited(client, editor, no_network):
    assert (await client.post(f"{NEWS}/collect")).status_code == 200
    assert (await client.post(f"{NEWS}/collect")).status_code == 200
    assert (await client.post(f"{NEWS}/collect")).status_code == 429


def test_daily_schedule_is_0600_ist():
    import app.services.news.jobs  # noqa: F401 - registers the job
    from app.workers.scheduler import REGISTRY

    job = REGISTRY["news.collect"]
    assert job.daily_at_ist == time(6, 0) and job.every is None
    job.schedule_next(datetime(2026, 12, 5, 23, 0, tzinfo=UTC))  # 04:30 IST on 6 Dec
    assert job.next_run == datetime(2026, 12, 6, 0, 30, tzinfo=UTC)
    job.schedule_next(datetime(2026, 12, 6, 0, 30, tzinfo=UTC))  # exactly 06:00 IST: next day
    assert job.next_run == datetime(2026, 12, 7, 0, 30, tzinfo=UTC)
    job.schedule_next(datetime(2026, 12, 6, 6, 0, tzinfo=UTC))  # 11:30 IST
    assert job.next_run == datetime(2026, 12, 7, 0, 30, tzinfo=UTC)
    job.schedule_next(datetime.now(UTC))
