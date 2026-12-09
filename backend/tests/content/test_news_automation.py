"""Automated news: modes and polling intervals, retries and backoff, tags, publisher images, coverage, 90-day
archive, categories, the cron endpoint and the public news reads. All feeds, images and accounts are synthetic;
no request leaves the test process."""

import io
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from PIL import Image

from app.core.config import settings
from app.core.database import SessionFactory
from app.services.news import fetch, images, service
from app.services.news.fetch import FetchError
from app.services.news.normalize import normalize_article, parse_feed
from app.services.news.tags import auto_tags, keyword_category, normalise_tags
from app.workers import scheduler

NEWS = "/api/v1/admin/content/news"
PUBLIC = "/api/v1/public/news"
NOW = datetime.now(UTC)
FEEDS: dict[str, object] = {}
IMAGES: dict[str, object] = {}


def png(color=(20, 120, 200)) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (8, 6), color).save(buffer, "PNG")
    return buffer.getvalue()


def item(title, link, *, hours=1, description="A short synthetic summary.", image=None, categories=()):
    date = (NOW - timedelta(hours=hours)).strftime("%a, %d %b %Y %H:%M:%S +0000")
    media = f'<media:thumbnail url="{image}" width="8" height="6"/>' if image else ""
    cats = "".join(f"<category>{name}</category>" for name in categories)
    return (
        f"<item><title>{title}</title><link>{link}</link><guid>{link}</guid><pubDate>{date}</pubDate>"
        f"<description>{description}</description>{cats}{media}</item>"
    )


def rss(*items: str) -> str:
    return (
        '<?xml version="1.0"?><rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>Synthetic</title>'
        + "".join(items)
        + "</channel></rss>"
    )


async def fake_fetcher(source: dict) -> str:
    value = FEEDS[source["url"]]
    if isinstance(value, list):  # a sequence of outcomes, one per attempt
        value = value.pop(0)
    if isinstance(value, Exception):
        raise value
    return value


async def fake_image_fetcher(url: str) -> bytes:
    value = IMAGES[url]
    if isinstance(value, Exception):
        raise value
    return value


@pytest.fixture
def offline(monkeypatch):
    FEEDS.clear()
    IMAGES.clear()
    monkeypatch.setattr(service, "fetch_source", fake_fetcher)
    monkeypatch.setattr(images, "fetch_image", fake_image_fetcher)

    async def no_wait(_seconds):
        return None

    monkeypatch.setattr(service, "retry_sleep", no_wait)


async def add_source(client, name="Synthetic Wire", url="http://wire.example.org/rss", **extra):
    response = await client.post(f"{NEWS}/sources", json={"name": name, "url": url, "category": "technology-news", **extra})
    assert response.status_code == 201, response.text
    return response.json()


async def collect(mode="incremental", **kwargs) -> dict:
    async with SessionFactory() as db:
        return await service.collect(db, trigger="scheduler", mode=mode, **kwargs)


def by_source(run: dict) -> dict:
    return {entry["source_id"]: entry for entry in run["results"]}


# --- parsing, tags and validation -------------------------------------------------------------------------


def test_feed_parsing_extracts_publisher_images_and_json_feed():
    entries = parse_feed(
        rss(
            item("Synthetic satellite imaging update", "https://a.example.org/1", image="https://img.example.org/a.jpg"),
            item(
                "Synthetic chip story",
                "https://a.example.org/2",
                description="&lt;p&gt;&lt;img src='https://img.example.org/b.png'&gt; Text&lt;/p&gt;",
            ),
            item("Synthetic pixel story", "https://a.example.org/3", description="&lt;img src='https://img.example.org/pixel.gif'&gt;"),
        )
    )
    assert entries[0]["image"] == "https://img.example.org/a.jpg"
    assert entries[1]["image"] == "https://img.example.org/b.png"
    source = {"id": "custom-x", "name": "X", "custom": True, "category": "AI News", "contentType": "article", "summaryMode": "feed"}
    articles = [normalize_article(entry, source, NOW) for entry in entries]
    assert articles[0]["image_url"] == "https://img.example.org/a.jpg"
    assert articles[2]["image_url"] is None  # tracking pixels and GIFs are ignored

    feed = (
        '{"version": "https://jsonfeed.org/version/1.1", "title": "Synthetic API", "items": [{"id": "1", "url": "https://api.example.org/a",'
        f'"title": "Synthetic API story about LLM agents", "summary": "Agents use a large language model.", "date_published": "{NOW.isoformat()}",'
        '"tags": ["cs.AI", "Agents"], "image": "https://img.example.org/c.webp"}]}'
    )
    parsed = parse_feed(feed)
    assert parsed[0]["url"] == "https://api.example.org/a" and parsed[0]["image"] == "https://img.example.org/c.webp"
    article = normalize_article(parsed[0], source, NOW + timedelta(minutes=1))
    assert article["tags"][:1] == ["Large Language Models"] and "Artificial Intelligence" in article["tags"] and "Agents" in article["tags"]


def test_tags_keywords_and_validation_rules():
    assert auto_tags("NASA rover uses machine learning", "", ["cs.RO", "x" * 60]) == ["Machine Learning", "Space", "Robotics"]
    assert normalise_tags(["AI", "ai", " #Robotics ", "", "123"]) == ["AI", "Robotics"]
    rules = [("Space Tech", ["satellite", "rocket"]), ("Chips", ["chip"])]
    assert keyword_category("A satellite and a rocket carry a chip", rules) == "Space Tech"
    assert keyword_category("Nothing relevant", rules) is None
    source = {"id": "custom-x", "name": "X", "custom": True, "category": "AI News", "contentType": "article", "summaryMode": "feed"}
    entry = {"title": "Synthetic new satellite launched", "url": "https://a.example.org/s", "published_at": NOW.isoformat(), "categories": []}
    assert normalize_article(entry, source, NOW + timedelta(minutes=1), rules=rules)["category"] == "Space Tech"
    with pytest.raises(ValueError, match="Promotional"):
        normalize_article({**entry, "title": "Best promo codes for laptops"}, source, NOW)
    with pytest.raises(ValueError, match="archive window"):
        normalize_article({**entry, "published_at": (NOW - timedelta(days=120)).isoformat()}, source, NOW, archive_days=90)


async def test_fetcher_accepts_json_feed_and_guards_images():
    async def public(host):
        return ["93.184.216.34"]

    json_ok = httpx.MockTransport(lambda request: httpx.Response(200, headers={"Content-Type": "application/feed+json"}, content=b"{}"))
    source = {"id": "custom-x", "url": "https://api.example.org/feed.json", "custom": True}
    assert await fetch.fetch_source(source, resolver=public, transport=json_ok) == "{}"

    image_ok = httpx.MockTransport(lambda request: httpx.Response(200, headers={"Content-Type": "image/png"}, content=png()))
    assert await fetch.fetch_image("https://img.example.org/a.png", resolver=public, transport=image_ok) == png()
    with pytest.raises(FetchError, match="HTTPS"):
        await fetch.fetch_image("http://img.example.org/a.png", resolver=public, transport=image_ok)
    html = httpx.MockTransport(lambda request: httpx.Response(200, headers={"Content-Type": "text/html"}, content=b"<html>"))
    with pytest.raises(FetchError, match="content type"):
        await fetch.fetch_image("https://img.example.org/a.png", resolver=public, transport=html)
    oversized = b"\xff" * (fetch.MAX_IMAGE_BYTES + 1)
    huge = httpx.MockTransport(lambda request: httpx.Response(200, headers={"Content-Type": "image/jpeg"}, content=oversized))
    with pytest.raises(FetchError, match="length"):
        await fetch.fetch_image("https://img.example.org/a.jpg", resolver=public, transport=huge)

    async def private(host):
        return ["10.0.0.7"]

    with pytest.raises(FetchError, match="not public"):
        await fetch.fetch_image("https://img.example.org/a.png", resolver=private, transport=image_ok)


# --- scheduling, intervals, retries and backoff ---------------------------------------------------------------


def test_worker_registers_daily_and_half_hourly_collection():
    from app.workers.run import load_job_modules

    load_job_modules()
    daily, incremental = scheduler.REGISTRY["news.collect"], scheduler.REGISTRY["news.incremental"]
    assert daily.daily_at_ist.hour == 6 and daily.daily_at_ist.minute == 0 and daily.every is None
    assert incremental.every == timedelta(minutes=30)


async def test_incremental_respects_intervals_and_daily_refreshes_daily_sources(client, editor, offline):
    six = await add_source(client, name="Six hourly", url="http://six.example.org/rss", interval_hours=6)
    weekly = await add_source(client, name="Weekly", url="http://weekly.example.org/rss", interval_hours=168)
    FEEDS[six["url"]] = rss(item("Synthetic six-hourly story one", "http://six.example.org/1"))
    FEEDS[weekly["url"]] = rss(item("Synthetic weekly story one", "http://weekly.example.org/1"))

    first = by_source(await collect("incremental"))
    assert first[six["id"]]["inserted"] == 1 and first[weekly["id"]]["inserted"] == 1
    second = by_source(await collect("incremental"))
    assert second[six["id"]]["reason"] == second[weekly["id"]]["reason"] == "Polling interval not elapsed."

    FEEDS[six["url"]] = rss(item("Synthetic morning briefing on campus robotics", "http://six.example.org/2"))
    daily = await collect("daily")
    assert daily["mode"] == "daily"
    assert by_source(daily)[six["id"]]["inserted"] == 1  # a 6-hour source is refreshed by the 06:00 run
    assert by_source(daily)[weekly["id"]]["status"] == "skipped"  # a weekly source keeps its interval

    runs = (await client.get(f"{NEWS}/runs")).json()["items"]
    assert [run["mode"] for run in runs] == ["daily", "incremental", "incremental"]


async def test_transient_errors_are_retried_and_client_errors_are_not(client, editor, offline):
    flaky = await add_source(client, name="Flaky", url="http://flaky.example.org/rss")
    gone = await add_source(client, name="Gone", url="http://gone.example.org/rss")
    FEEDS[flaky["url"]] = [
        FetchError("Source HTTP 503; redirects are not followed.", status=503),
        FetchError("Source request timeout."),
        rss(item("Synthetic flaky but fine story", "http://flaky.example.org/1")),
    ]
    FEEDS[gone["url"]] = [FetchError("Source HTTP 404; redirects are not followed.", status=404), rss()]
    results = by_source(await collect("incremental"))
    assert results[flaky["id"]]["status"] == "success" and results[flaky["id"]]["attempts"] == 3 and results[flaky["id"]]["inserted"] == 1
    assert results[gone["id"]]["status"] == "failed" and results[gone["id"]]["attempts"] == 1


async def test_repeated_failures_back_off_and_success_resets_health(client, editor, offline, sql):
    broken = await add_source(client, name="Broken", url="http://broken.example.org/rss")
    FEEDS[broken["url"]] = FetchError("Source DNS lookup failed.")
    for expected in (1, 2):
        result = by_source(await collect("incremental"))[broken["id"]]
        assert result["status"] == "failed" and result["consecutive_failures"] == expected
        assert sql("SELECT count(*) FROM news_ingestion_leases WHERE id = %s", (f"source:{broken['id']}",), fetch="one")[0] == 0
    third = by_source(await collect("incremental"))[broken["id"]]
    assert third["consecutive_failures"] == 3
    wait = sql("SELECT EXTRACT(EPOCH FROM expires_at - NOW()) FROM news_ingestion_leases WHERE id = %s", (f"source:{broken['id']}",), fetch="one")[0]
    assert 3500 < float(wait) <= 3600  # 30 min x 2 after the third failure in a row
    assert by_source(await collect("incremental"))[broken["id"]]["reason"] == "Polling interval not elapsed."

    health = {entry["id"]: entry for entry in (await client.get(f"{NEWS}/sources")).json()["items"]}[broken["id"]]["health"]
    assert health["consecutive_failures"] == 3 and health["last_error"] == "Source DNS lookup failed." and health["next_check_after"]

    FEEDS[broken["url"]] = rss(item("Synthetic recovered story here", "http://broken.example.org/1"))
    refreshed = await client.post(f"{NEWS}/sources/{broken['id']}/collect")  # an administrator can retry one source at once
    assert refreshed.status_code == 200 and refreshed.json()["mode"] == "source"
    assert by_source(refreshed.json())[broken["id"]]["inserted"] == 1
    health = {entry["id"]: entry for entry in (await client.get(f"{NEWS}/sources")).json()["items"]}[broken["id"]]["health"]
    assert health["consecutive_failures"] == 0 and health["last_error"] is None and health["last_success_at"]


async def test_per_source_refresh_requires_an_enabled_source(client, editor, offline):
    source = await add_source(client, enabled=False)
    response = await client.post(f"{NEWS}/sources/{source['id']}/collect")
    assert response.status_code == 409 and response.json()["code"] == "SOURCE_DISABLED"


# --- tags, images, coverage -------------------------------------------------------------------------------


async def test_collected_articles_get_tags_and_images_only_with_permission(client, editor, offline, tmp_path, sql):
    source = await add_source(client)
    FEEDS[source["url"]] = rss(
        item("Synthetic robot arm learns sorting with deep learning", "http://wire.example.org/1", image="https://img.example.org/robot.png"),
        item("Synthetic data centre opens near campus", "http://wire.example.org/2", image="https://img.example.org/html.png"),
    )
    IMAGES["https://img.example.org/robot.png"] = png()
    IMAGES["https://img.example.org/html.png"] = b"<html><script>alert(1)</script></html>"
    await collect("incremental")
    stored = sql("SELECT image_url, image_file, tags FROM news_details ORDER BY canonical_url")
    assert stored[0][0] == "https://img.example.org/robot.png" and stored[0][1] is None  # not downloaded: no permission
    assert stored[0][2] == ["Machine Learning", "Robotics"]

    sql("DELETE FROM news_details")
    sql("DELETE FROM content_entries WHERE page_key = 'news'")
    sql("DELETE FROM news_ingestion_leases")
    allowed = await client.put(f"{NEWS}/sources/{source['id']}/images", json={"show_images": True})
    assert allowed.status_code == 200 and allowed.json()["show_images"] is True
    run = by_source(await collect("incremental"))[source["id"]]
    assert run["inserted"] == 2 and run["images"] == 1  # the HTML "image" is rejected by its bytes
    items = {entry["title"]: entry for entry in (await client.get(PUBLIC)).json()["items"]}
    robot = items["Synthetic robot arm learns sorting with deep learning"]
    assert robot["image"].startswith("/api/v1/public/news/images/") and robot["tags"] == ["Machine Learning", "Robotics"]
    assert items["Synthetic data centre opens near campus"]["image"] is None
    served = await client.get(robot["image"])
    assert served.status_code == 200 and served.headers["content-type"] == "image/png"
    assert served.headers["x-content-type-options"] == "nosniff" and "sandbox" in served.headers["content-security-policy"]
    assert Image.open(io.BytesIO(served.content)).size == (8, 6)
    for bad in ("../../etc/passwd", "a" * 40 + ".svg", "0" * 40 + ".png"):
        assert (await client.get(f"{PUBLIC}/images/{bad}")).status_code == 404

    await client.put(f"{NEWS}/sources/{source['id']}/images", json={"show_images": False})
    assert (await client.get(robot["image"])).status_code == 404  # withdrawn permission hides it at once
    assert {entry["title"]: entry for entry in (await client.get(PUBLIC)).json()["items"]}[robot["title"]]["image"] is None
    name = robot["image"].rsplit("/", 1)[1]
    assert (images.directory() / name).is_file()
    await client.delete(f"{NEWS}/items/{robot['id']}")
    assert not (images.directory() / name).exists()  # deleting the article removes its unused image


async def test_same_story_from_another_source_counts_as_coverage_once(client, editor, offline):
    first = await add_source(client, name="First Wire", url="http://first.example.org/rss")
    second = await add_source(client, name="Second Wire", url="http://second.example.org/rss")
    FEEDS[first["url"]] = rss(item("Synthetic university launches open AI lab", "http://first.example.org/1"))
    FEEDS[second["url"]] = rss()
    await collect("incremental")
    FEEDS[second["url"]] = rss(item("Synthetic University launches open AI lab!", "http://second.example.org/9", hours=0))
    await collect("manual")
    await collect("manual")  # the same entry seen again does not count twice
    story = (await client.get(PUBLIC)).json()["items"][0]
    assert story["coverage"] == 2
    detail = (await client.get(f"{PUBLIC}/items/{story['id']}")).json()
    assert detail["also_reported_by"] == [
        {"source_name": "Second Wire", "url": "http://second.example.org/9", "title": "Synthetic University launches open AI lab!"}
    ]
    assert (await client.get(f"{PUBLIC}/items/nope")).status_code == 404


# --- archive ---------------------------------------------------------------------------------------------


async def test_articles_older_than_ninety_days_are_archived_not_deleted(client, editor, offline, sql):
    created = (await client.post(f"{NEWS}/items", json={"title": "Synthetic old club notice", "category": "announcements"})).json()
    await client.post(f"{NEWS}/items/{created['id']}/publish")
    fresh = (await client.post(f"{NEWS}/items", json={"title": "Synthetic fresh club notice", "category": "announcements"})).json()
    await client.post(f"{NEWS}/items/{fresh['id']}/publish")
    sql("UPDATE content_entries SET published_at = NOW() - INTERVAL '91 days' WHERE id = %s", (created["id"],))

    # Hidden at once (even before the archive job runs), listed in the archive.
    assert [entry["title"] for entry in (await client.get(PUBLIC)).json()["items"]] == ["Synthetic fresh club notice"]
    archive = (await client.get(f"{PUBLIC}?archived=true")).json()
    assert [entry["title"] for entry in archive["items"]] == ["Synthetic old club notice"] and archive["items"][0]["archived"] is True

    run = await collect("incremental")
    assert run["archived"] == 1
    row = sql("SELECT archived, archived_at IS NOT NULL FROM news_details WHERE content_id = %s", (created["id"],), fetch="one")
    assert row == (True, True)
    assert sql("SELECT count(*) FROM content_entries WHERE page_key = 'news'", fetch="one")[0] == 2  # nothing deleted
    assert (await client.get(f"{NEWS}/runs")).json()["items"][0]["archived"] == 1
    assert [entry["id"] for entry in (await client.get(f"{NEWS}/items?archived=archived")).json()["items"]] == [created["id"]]
    assert (await client.get(f"{PUBLIC}/items/{created['id']}")).json()["archived"] is True

    restored = (await client.post(f"{NEWS}/items/{created['id']}/unarchive")).json()
    assert restored["archived"] is False and restored["auto_archive"] is False
    await collect("incremental")
    assert {entry["title"] for entry in (await client.get(PUBLIC)).json()["items"]} == {"Synthetic old club notice", "Synthetic fresh club notice"}
    again = (await client.post(f"{NEWS}/items/{fresh['id']}/archive")).json()
    assert again["archived"] is True and again["archived_at"]
    assert settings.news_archive_days == 90


# --- categories ------------------------------------------------------------------------------------------


async def test_category_management_and_keyword_categorisation(client, editor, offline):
    listed = (await client.get(f"{NEWS}/categories")).json()["items"]
    assert [entry["label"] for entry in listed if entry["builtin"]][:4] == ["AI News", "Technology News", "Hackathons", "Events and Opportunities"]
    created = await client.post(f"{NEWS}/categories", json={"label": "Space Tech", "keywords": ["Satellite", "rocket", "satellite"], "sort_order": 5})
    assert created.status_code == 201 and created.json()["key"] == "space-tech" and created.json()["keywords"] == ["satellite", "rocket"]
    assert (await client.post(f"{NEWS}/categories", json={"label": "space tech"})).status_code == 409

    source = await add_source(client)
    FEEDS[source["url"]] = rss(
        item("Synthetic satellite constellation reaches orbit", "http://wire.example.org/s1"),
        item("Synthetic quarterly roundup from the wire", "http://wire.example.org/s2"),
    )
    await collect("incremental")
    public = {entry["title"]: entry for entry in (await client.get(PUBLIC)).json()["items"]}
    assert public["Synthetic satellite constellation reaches orbit"]["category"] == "space-tech"
    assert public["Synthetic quarterly roundup from the wire"]["category_label"] == "Technology News"  # no rule matches: the source's category
    filtered = (await client.get(f"{PUBLIC}?category=space-tech")).json()
    assert filtered["total"] == 1
    assert "space-tech" in {entry["key"] for entry in (await client.get(f"{PUBLIC}/categories")).json()["items"]}

    renamed = await client.patch(f"{NEWS}/categories/space-tech", json={"label": "Space and Satellites"})
    assert renamed.status_code == 200 and renamed.json()["key"] == "space-and-satellites" and renamed.json()["article_count"] == 1
    assert (await client.get(f"{PUBLIC}?category=space-and-satellites")).json()["total"] == 1
    assert (await client.patch(f"{NEWS}/categories/ai-news", json={"label": "Robots"})).status_code == 400
    assert (await client.delete(f"{NEWS}/categories/ai-news")).status_code == 400
    assert (await client.delete(f"{NEWS}/categories/space-and-satellites")).status_code == 409
    moved = await client.delete(f"{NEWS}/categories/space-and-satellites?reassign_to=technology-news")
    assert moved.status_code == 200 and moved.json()["moved_articles"] == 1 and moved.json()["moved_to"] == "Technology News"
    assert (await client.get(f"{PUBLIC}?category=technology-news")).json()["total"] == 2

    await client.patch(f"{NEWS}/categories/workshops", json={"enabled": False})
    refused = await client.post(f"{NEWS}/items", json={"title": "Synthetic workshop note", "category": "workshops"})
    assert refused.status_code == 422


async def test_category_endpoints_need_the_news_permission(client, make_user, new_client):
    user, password = make_user("community_moderator")
    other = await new_client()
    await other.login(user["member_id"], password)
    assert (await other.get(f"{NEWS}/categories")).status_code == 403
    assert (await other.post(f"{NEWS}/categories", json={"label": "Nope"})).status_code == 403
    assert (await other.put(f"{NEWS}/sources/nasa-technology/images", json={"show_images": True})).status_code == 403
    assert (await other.post(f"{NEWS}/sources/nasa-technology/collect")).status_code == 403
    student, student_password = make_user("student")
    learner = await new_client()
    await learner.login(student["member_id"], student_password)
    assert (await learner.delete(f"{NEWS}/categories/ai-news")).status_code == 403


# --- public reads ----------------------------------------------------------------------------------------


async def test_featured_tags_and_search_on_the_public_page(client, editor, offline):
    plain = (await client.post(f"{NEWS}/items", json={"title": "Synthetic plain update", "category": "ai-news", "tags": ["Campus"]})).json()
    body = {"title": "Synthetic star update", "category": "ai-news", "featured": True, "tags": ["Robotics", "robotics"]}
    star = (await client.post(f"{NEWS}/items", json=body)).json()
    for entry in (plain, star):
        await client.post(f"{NEWS}/items/{entry['id']}/publish")
    assert star["tags"] == ["Robotics"]
    featured = (await client.get(f"{PUBLIC}/featured")).json()["items"]
    assert [entry["title"] for entry in featured] == ["Synthetic star update"] and featured[0]["featured"] is True
    assert [entry["title"] for entry in (await client.get(f"{PUBLIC}?tag=robotics")).json()["items"]] == ["Synthetic star update"]
    assert (await client.get(f"{PUBLIC}?q=campus")).json()["total"] == 1  # search covers tags
    assert {entry["tag"] for entry in (await client.get(f"{PUBLIC}/tags")).json()["items"]} == {"Campus", "Robotics"}
    await client.patch(f"{NEWS}/items/{star['id']}", json={"featured": False})
    fallback = (await client.get(f"{PUBLIC}/featured")).json()["items"]  # nothing featured: the top trending article
    assert [entry["id"] for entry in fallback] == [(await client.get(f"{PUBLIC}/trending")).json()["items"][0]["id"]]
    too_long = await client.post(f"{NEWS}/items", json={"title": "Synthetic long tag", "category": "ai-news", "tags": ["x" * 41]})
    assert too_long.status_code == 422


# --- cron endpoint ----------------------------------------------------------------------------------------


async def test_cron_endpoint_requires_its_secret(client, offline, monkeypatch, sql):
    assert (await client.get("/api/v1/internal/cron/news/incremental")).status_code == 404  # off unless configured
    secret = "c" * 8 + "0123456789abcdef0123456789abcdef"
    monkeypatch.setattr(settings, "news_cron_secret", secret)
    assert (await client.get("/api/v1/internal/cron/news/incremental")).status_code == 401
    assert (await client.get("/api/v1/internal/cron/news/incremental", headers={"Authorization": "Bearer wrong"})).status_code == 401
    assert (await client.get("/api/v1/internal/cron/news/weekly", headers={"Authorization": f"Bearer {secret}"})).status_code in (401, 422)
    response = await client.get("/api/v1/internal/cron/news/daily", headers={"Authorization": f"Bearer {secret}"})
    assert response.status_code == 200 and response.json()["mode"] == "daily"
    assert "no-store" in response.headers["cache-control"]
    assert sql("SELECT trigger_type, mode FROM news_ingestion_runs", fetch="one") == ("cron", "daily")


def test_cron_secret_must_be_strong():
    from pydantic import ValidationError

    from app.core.config import Settings

    with pytest.raises(ValidationError, match="32 characters"):
        Settings(session_secret="s" * 20 + "0123456789abcdefghij", news_cron_secret="short", database_url=settings.database_url)
