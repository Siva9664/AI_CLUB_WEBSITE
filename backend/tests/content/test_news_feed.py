"""The reader's news feed (newest first, ties, cursors, stories arriving between pages, privacy) and story pictures
(credited publisher images, AI-generated illustrations, category covers) including the background illustration job.
The image provider is mocked: no request leaves the process. All articles are synthetic."""

import base64
import io
import json
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from PIL import Image

from app.core.config import settings
from app.core.database import SessionFactory
from app.services.news import illustrations

FEED = "/api/v1/public/news/feed"
STUDENT_FEED = "/api/v1/student/news/feed"
NOW = datetime.now(UTC).replace(microsecond=0)


def seed(sql, entry_id, title, *, at, source="bleepingcomputer", category="Cybersecurity", excerpt="", status="published",
         approval="approved", image_file=None, body=""):  # fmt: skip
    sql(
        """INSERT INTO content_entries (id, type, page_key, section_key, title, excerpt, body, payload, status, published_at)
           VALUES (%s, 'news', 'news', %s, %s, %s, %s, '{}'::jsonb, %s, %s)""",
        (entry_id, entry_id, title, excerpt, body, status, at),
    )
    sql(
        """INSERT INTO news_details (content_id, source_id, external_id, canonical_url, category, content_type, approval, published_at,
             title_key, image_file) VALUES (%s, %s, %s, %s, %s, 'article', %s, %s, %s, %s)""",
        (entry_id, source, entry_id, f"https://example.org/{entry_id}", category, approval, at, title.lower(), image_file),
    )


@pytest.fixture
def sources(sql):
    for source_id, images in (("bleepingcomputer", False), ("nasa-technology", True), ("arxiv-research", False)):
        sql(
            """INSERT INTO news_sources (id, enabled, show_images) VALUES (%s, TRUE, %s)
               ON CONFLICT (id) DO UPDATE SET enabled = TRUE, show_images = %s""",
            (source_id, images, images),
        )


@pytest.fixture
def stories(sql, sources):
    """Five public stories (two share a timestamp), a draft, a pending discovery item and an archived story."""
    seed(sql, "s-new", "Newest story", at=NOW - timedelta(minutes=5))
    seed(sql, "s-tie-a", "Tie A", at=NOW - timedelta(hours=1))
    seed(sql, "s-tie-b", "Tie B", at=NOW - timedelta(hours=1))
    seed(sql, "s-nasa", "NASA flight computer", at=NOW - timedelta(hours=3), source="nasa-technology", category="Technology News",
         excerpt="NASA tested a radiation-tolerant computer.", image_file="a" * 40 + ".jpg")  # fmt: skip
    seed(sql, "s-club", "Club robotics recap", at=NOW - timedelta(hours=5), source=None, category="Robotics and IoT",
         excerpt="Thirty students built line followers.", body="The workshop ran for two days.")  # fmt: skip
    seed(sql, "s-draft", "Draft story", at=NOW, status="draft")
    seed(sql, "s-pending", "Pending discovery", at=NOW, approval="pending")
    seed(sql, "s-archived", "Archived story", at=NOW - timedelta(days=200))


async def read_all(client, base=FEED, limit=2):
    """Every page of the feed, following next_cursor."""
    pages, cursor = [], None
    while True:
        response = await client.get(base, params={"limit": limit, **({"before": cursor} if cursor else {})})
        assert response.status_code == 200, response.text
        body = response.json()
        pages.append([item["id"] for item in body["items"]])
        cursor = body["next_cursor"]
        if not cursor:
            return pages


# ── ordering, ties, cursors ─────────────────────────────────────────────────────────────────────────────


async def test_feed_is_newest_first_with_id_breaking_ties_and_hides_private_stories(client, stories):
    pages = await read_all(client)
    order = [entry for page in pages for entry in page]
    assert order == ["s-new", "s-tie-b", "s-tie-a", "s-nasa", "s-club"]  # equal times: higher id first, every time
    assert pages[0][0] == "s-new"  # the lead is the newest published story
    assert not {"s-draft", "s-pending", "s-archived"} & set(order)
    dates = [item["published_at"] for item in (await client.get(FEED, params={"limit": 30})).json()["items"]]
    assert dates == sorted(dates, reverse=True)


async def test_stories_arriving_between_pages_never_shift_or_repeat_older_pages(client, sql, stories):
    first = (await client.get(FEED, params={"limit": 2})).json()
    assert [item["id"] for item in first["items"]] == ["s-new", "s-tie-b"]
    seed(sql, "s-breaking", "Breaking story", at=NOW)  # published while the reader scrolls
    second = (await client.get(FEED, params={"limit": 2, "before": first["next_cursor"]})).json()
    assert [item["id"] for item in second["items"]] == ["s-tie-a", "s-nasa"]  # no duplicate, nothing skipped
    head = (await client.get(f"{FEED}/head")).json()
    assert head["id"] == "s-breaking"  # what "New stories available" compares against the loaded lead
    assert (await client.get(FEED, params={"limit": 1})).json()["items"][0]["id"] == "s-breaking"


async def test_feed_filters_and_rejects_a_forged_cursor(client, stories):
    only = (await client.get(FEED, params={"category": "robotics-and-iot"})).json()
    assert [item["id"] for item in only["items"]] == ["s-club"] and only["next_cursor"] is None
    for cursor in ("not-a-cursor", base64.urlsafe_b64encode(b"2026-01-01|").decode(), base64.urlsafe_b64encode(b"yesterday|x").decode()):
        assert (await client.get(FEED, params={"before": cursor})).status_code == 422
    assert (await client.get(FEED, params={"limit": 31})).status_code == 422
    empty = await client.get(f"{FEED}/head", params={"q": "no such words"})
    assert empty.json() == {"id": None, "published_at": None}


async def test_the_student_feed_needs_a_student_and_is_never_cached(client, make_user, stories):
    assert (await client.get(STUDENT_FEED)).status_code == 401
    assert (await client.get(f"{STUDENT_FEED}/head")).status_code == 401
    user, password = make_user("student")
    await client.login(user["member_id"], password)
    response = await client.get(STUDENT_FEED, params={"limit": 30})
    assert response.status_code == 200 and "no-store" in response.headers["cache-control"]
    assert [item["id"] for item in response.json()["items"]] == ["s-new", "s-tie-b", "s-tie-a", "s-nasa", "s-club"]


async def test_an_archived_story_still_opens_while_drafts_stay_private(client, stories):
    assert (await client.get("/api/v1/public/news/items/s-archived")).status_code == 200
    assert (await client.get("/api/v1/public/news/items/s-draft")).status_code == 404
    assert (await client.get("/api/v1/public/news/items/s-pending")).status_code == 404


# ── pictures and rights ─────────────────────────────────────────────────────────────────────────────────


async def test_each_story_has_a_credited_picture_or_a_category_cover_and_the_right_text(client, stories):
    items = {item["id"]: item for item in (await client.get(FEED, params={"limit": 30})).json()["items"]}
    nasa = items["s-nasa"]["media"]
    assert nasa["kind"] == "publisher" and nasa["src"].endswith("a" * 40 + ".jpg")
    assert nasa["credit"] == "Image: NASA Technology" and nasa["credit_url"] == "https://example.org/s-nasa" and "NASA flight computer" in nasa["alt"]
    cover = items["s-new"]["media"]
    assert cover["kind"] == "cover" and cover["src"] is None and cover["category"] == "cybersecurity" and cover["label"] == "Cybersecurity"
    assert items["s-new"]["rights"] == "headline" and items["s-new"]["body"] == ""
    assert items["s-nasa"]["rights"] == "summary"
    assert items["s-club"]["rights"] == "club" and items["s-club"]["body"] == "The workshop ran for two days."


async def test_a_publisher_image_is_not_shown_once_its_source_withdraws_permission(client, sql, stories):
    sql("UPDATE news_sources SET show_images = FALSE WHERE id = 'nasa-technology'")
    item = (await client.get("/api/v1/public/news/items/s-nasa")).json()
    assert item["media"]["kind"] == "cover" and item["image"] is None


# ── illustrations ───────────────────────────────────────────────────────────────────────────────────────


def webp_bytes() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (48, 32), (40, 60, 160)).save(buffer, "WEBP")
    return buffer.getvalue()


class Provider:
    """A mocked image API: records each request; answers with an image or an error."""

    def __init__(self, *answers):
        self.answers = list(answers)
        self.requests: list[dict] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(json.loads(request.content))
        answer = self.answers.pop(0) if self.answers else 503
        if answer == "image":
            data = base64.b64encode(webp_bytes()).decode()
            return httpx.Response(200, json={"data": [{"b64_json": data}], "usage": {"input_tokens": 120, "output_tokens": 1056}})
        if answer == "garbage":
            return httpx.Response(200, json={"data": [{"b64_json": base64.b64encode(b"<html>not an image</html>").decode()}]})
        return httpx.Response(answer, json={"error": {"message": "provider unavailable"}})


@pytest.fixture
def provider_on(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "news_image_provider", "openai")
    monkeypatch.setattr(settings, "news_image_model", "image-test-model")
    monkeypatch.setattr(settings, "openai_api_key", "sk-test-not-real")
    monkeypatch.setattr(settings, "storage_root", str(tmp_path))
    monkeypatch.setattr(settings, "news_image_daily_limit", 20)
    monkeypatch.setattr(settings, "news_image_batch", 5)
    monkeypatch.setattr(settings, "news_image_backfill", False)


async def run_job(provider: Provider, **kwargs) -> dict:
    async with SessionFactory() as db:
        return await illustrations.run(db, transport=httpx.MockTransport(provider), **kwargs)


async def test_without_a_provider_nothing_is_generated_and_stories_keep_their_cover(client, stories, monkeypatch):
    monkeypatch.setattr(settings, "news_image_provider", "openai")
    monkeypatch.setattr(settings, "openai_api_key", "sk-test-not-real")
    monkeypatch.setattr(settings, "news_image_model", None)  # a model must be chosen explicitly: it decides the price
    provider = Provider("image")
    assert (await run_job(provider))["status"] == "off" and provider.requests == []


async def test_new_stories_get_one_labelled_illustration_reused_by_feed_and_article(client, sql, stories, provider_on):
    provider = Provider("image", "image", "image", "image")
    result = await run_job(provider)
    illustrated = [item["id"] for item in result["results"] if item["status"] == "ready"]
    # Newest first; never a story with a permitted publisher image, a draft, a pending or an archived story.
    assert illustrated == ["s-new", "s-tie-b", "s-tie-a", "s-club"]
    prompt = provider.requests[0]["prompt"]
    assert "Newest story" in prompt and "No photorealism" in prompt and "No real or recognisable people" in prompt
    assert provider.requests[0]["model"] == "image-test-model" and provider.requests[0]["n"] == 1
    item = (await client.get("/api/v1/public/news/items/s-new")).json()
    media = item["media"]
    assert media["kind"] == "illustration" and media["credit"] == "AI-generated illustration"
    assert media["alt"].startswith("AI-generated illustration: abstract artwork on the theme of Cybersecurity") and "Newest story" in media["alt"]
    feed_media = {entry["id"]: entry["media"] for entry in (await client.get(FEED, params={"limit": 30})).json()["items"]}
    assert feed_media["s-new"]["src"] == media["src"]  # the same stored file in the feed and on the article page
    image = await client.get(media["src"])
    assert image.status_code == 200 and image.headers["content-type"] == "image/webp"
    assert image.headers["content-security-policy"] == "default-src 'none'; sandbox"
    tokens = sql("SELECT input_tokens, output_tokens FROM news_illustrations WHERE content_id = 's-new'")
    assert tokens == [(120, 1056)]
    again = Provider("image")
    assert (await run_job(again))["results"] == [] and again.requests == []  # generated once per article


async def test_a_headline_only_summary_never_reaches_the_prompt(client, sql, sources, provider_on):
    seed(sql, "s-headline", "Headline-only story", at=NOW, excerpt="Reported by BleepingComputer.")
    seed(sql, "s-arxiv", "Small transformer", at=NOW - timedelta(minutes=1), source="arxiv-research", category="AI News",
         excerpt="We propose a transformer with fewer parameters.")  # fmt: skip
    provider = Provider("image", "image")
    await run_job(provider)
    prompts = [request["prompt"] for request in provider.requests]
    assert "Summary:" not in prompts[0] and "Reported by" not in prompts[0]
    assert "We propose a transformer with fewer parameters." in prompts[1]


async def test_failed_generation_keeps_the_cover_and_retries_a_day_later_at_most_three_times(client, sql, sources, provider_on):
    seed(sql, "s-one", "Only story", at=NOW)
    first = await run_job(Provider(503))
    assert first["results"][0]["status"] == "failed" and first["results"][0]["error"] == "HTTP 503"
    item = (await client.get("/api/v1/public/news/items/s-one")).json()
    assert item["media"]["kind"] == "cover"  # publication was never waiting for the image
    assert (await run_job(Provider("image")))["results"] == []  # not before next_attempt_at
    sql("UPDATE news_illustrations SET next_attempt_at = NOW() - INTERVAL '1 minute'")
    second = await run_job(Provider("garbage"))
    assert second["results"][0]["status"] == "failed" and "image" in second["results"][0]["error"]
    sql("UPDATE news_illustrations SET next_attempt_at = NOW() - INTERVAL '1 minute'")
    third = await run_job(Provider("image"))
    assert third["results"][0]["status"] == "ready"
    assert sql("SELECT attempts, status FROM news_illustrations WHERE content_id = 's-one'") == [(3, "ready")]
    sql("UPDATE news_illustrations SET status = 'failed', attempts = 3, next_attempt_at = NOW() - INTERVAL '1 minute'")
    assert (await run_job(Provider("image")))["results"] == []  # three attempts is the most


async def test_the_daily_limit_and_the_backfill_switch_bound_the_cost(client, sql, sources, provider_on, monkeypatch):
    for index in range(4):
        seed(sql, f"s-recent-{index}", f"Recent {index}", at=NOW - timedelta(minutes=index))
    seed(sql, "s-last-week", "Last week's story", at=NOW - timedelta(days=7))
    monkeypatch.setattr(settings, "news_image_daily_limit", 3)
    provider = Provider("image", "image", "image", "image", "image")
    assert len((await run_job(provider))["results"]) == 3
    assert (await run_job(provider))["status"] == "limit" and len(provider.requests) == 3
    monkeypatch.setattr(settings, "news_image_daily_limit", 20)
    rest = await run_job(provider)
    assert [item["id"] for item in rest["results"]] == ["s-recent-3"]  # last week's story waits for the backfill
    backfill = await run_job(provider, backfill=True)
    assert [item["id"] for item in backfill["results"]] == ["s-last-week"]


async def test_an_illustration_is_not_served_once_its_article_is_unpublished(client, sql, sources, provider_on):
    seed(sql, "s-gone", "Soon unpublished", at=NOW)
    await run_job(Provider("image"))
    src = (await client.get("/api/v1/public/news/items/s-gone")).json()["media"]["src"]
    assert (await client.get(src)).status_code == 200
    sql("UPDATE content_entries SET status = 'draft' WHERE id = 's-gone'")
    assert (await client.get(src)).status_code == 404
    assert (await client.get("/api/v1/public/news/illustrations/../../etc/passwd")).status_code == 404


async def test_files_without_a_row_are_removed(client, sql, sources, provider_on):
    seed(sql, "s-delete", "Deleted later", at=NOW)
    await run_job(Provider("image"))
    sql("DELETE FROM content_entries WHERE id = 's-delete'")  # the row goes with its article (ON DELETE CASCADE)
    async with SessionFactory() as db:
        assert await illustrations.remove_unused_files(db) == 1
    assert list(illustrations.directory().iterdir()) == []
