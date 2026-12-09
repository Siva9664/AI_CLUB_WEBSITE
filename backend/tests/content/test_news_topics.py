"""Technology news coverage and the administrator's research controls: publisher headline feeds (no description is
ever stored), the technology subject filter, keyword categories from migration 0015, technology discovery through
Hacker News, the audit entry for automatic decisions, the overview (counts, last research, next runs, scheduler
health, failing sources), "approve all eligible" and the research mode. Feeds and search results are synthetic; no
request leaves the process."""

import json
from datetime import UTC, datetime, timedelta

import psycopg
import pytest

from app.services.news import catalog, discovery, overview, service
from app.services.news.fetch import FetchError
from app.services.news.normalize import normalize_article
from tests.assessments.test_migration import _alembic, scratch_db  # noqa: F401
from tests.content.test_news_automation import FEEDS, NEWS, PUBLIC, by_source, collect, fake_fetcher, item, rss

NOW = datetime.now(UTC)
ARS = catalog.approved("ars-technica")
BLEEPING = catalog.approved("bleepingcomputer")
HN_TECH = catalog.approved("hn-tech-discovery")
HEADLINE_SOURCES = [entry for entry in catalog.SOURCES if entry.get("summaryMode") == "headline"]


@pytest.fixture
def offline(monkeypatch):
    FEEDS.clear()
    monkeypatch.setattr(service, "fetch_source", fake_fetcher)
    monkeypatch.setattr(discovery, "_last_request", {})

    async def no_wait(_seconds):
        return None

    monkeypatch.setattr(service, "retry_sleep", no_wait)


async def enable(client, *source_ids: str) -> None:
    for source_id in source_ids:
        response = await client.put(f"{NEWS}/sources/{source_id}", json={"enabled": True})
        assert response.status_code == 200, response.text


def hn(*hits: tuple[str, str]) -> str:
    created = (NOW - timedelta(hours=2)).isoformat()
    return json.dumps({"hits": [{"objectID": str(i), "title": t, "url": u, "created_at": created} for i, (t, u) in enumerate(hits)]})


# --- catalogue -----------------------------------------------------------------------------------------------------


def test_headline_sources_are_reviewed_https_feeds_limited_to_their_publisher():
    assert len(HEADLINE_SOURCES) >= 8
    labels = {entry["category"] for entry in HEADLINE_SOURCES}
    assert {"Technology News", "Cybersecurity", "Software Development", "Robotics and IoT", "AR and VR"} <= labels
    for entry in HEADLINE_SOURCES:
        assert entry["verified"] and entry["url"].startswith("https://") and entry["articleHosts"], entry["id"]
        assert entry["intervalHours"] >= 6 and entry["attribution"].startswith("Reported by ")
        assert catalog.approved(entry["id"])
    # general publishers keep only their technology stories; specialist publishers are technology by scope
    general = {entry["id"] for entry in HEADLINE_SOURCES if entry.get("subject") == "technology"}
    assert general == {"ars-technica", "ieee-spectrum", "mit-technology-review"}
    # publishers that refuse automated clients are not in the catalogue
    assert not {"ee-times", "kdnuggets", "road-to-vr"} & set(catalog.BY_ID)
    assert catalog.approved("nist-semiconductors")["category"] == "Semiconductors and VLSI"
    # every headline publisher can also be verified when discovery finds it
    for entry in HEADLINE_SOURCES:
        assert any(discovery.listed(host.removeprefix("www."), discovery.ALLOWLIST) for host in entry["articleHosts"]), entry["id"]
    assert HN_TECH["access"] == discovery.ACCESS and HN_TECH["subject"] == "technology" and HN_TECH["terms"] == []


def test_technology_subject_filter():
    keep = [
        "Critical zero-day in Chrome exploited in the wild",
        "Kubernetes 1.32 lands with sidecar containers",
        "TSMC starts 2nm chip production",
        "A $5 PCB design tool for hobbyists",
        "RISC-V boards for embedded developers",
        "Meta's new mixed reality headset",
        "OpenAI ships a new reasoning model",
    ]
    drop = ["Best street food in Chennai", "Football transfer rumours", "Celebrity wedding photos"]
    assert all(discovery.on_subject(title, "technology") for title in keep)
    assert not any(discovery.on_subject(title, "technology") for title in drop)
    assert not discovery.on_subject("TSMC starts 2nm chip production", "ai")  # the AI searches keep their narrower subject


def test_a_headline_never_stores_the_publishers_description_or_image():
    entry = {
        "title": "Ransomware gang hits hospital network",
        "url": "https://www.bleepingcomputer.com/news/security/ransomware-hospital/",
        "published_at": (NOW - timedelta(hours=1)).isoformat(),
        "description": "The publisher's own paragraph that must never be copied.",
        "categories": ["Security"],
        "image": "https://www.bleepingcomputer.com/image.jpg",
    }
    article = normalize_article(entry, BLEEPING, NOW, rules=[("Cybersecurity", ["ransomware"])])
    assert article["summary"].startswith("Reported by BleepingComputer on ") and "paragraph" not in article["summary"]
    assert article["image_url"] is None and article["category"] == "Cybersecurity"
    assert "Cybersecurity" in article["tags"]
    with pytest.raises(ValueError, match="not allowlisted"):
        normalize_article({**entry, "url": "https://evil.example.org/copy"}, BLEEPING, NOW)


def test_a_title_escaped_twice_by_the_publisher_is_decoded():
    entry = {
        "title": "Insurers see a divide: AI defence &amp;amp; the &#039;have nots&#039; &lt;b&gt;now&lt;/b&gt;",
        "url": "https://www.bleepingcomputer.com/news/security/insurers-divide/",
        "published_at": (NOW - timedelta(hours=1)).isoformat(),
    }
    article = normalize_article(entry, BLEEPING, NOW)
    assert article["title"] == "Insurers see a divide: AI defence & the 'have nots' now"


# --- collection --------------------------------------------------------------------------------------------------


async def test_headline_feeds_publish_technology_stories_into_topic_categories(client, editor, offline, sql):
    await enable(client, "ars-technica", "bleepingcomputer")
    FEEDS[ARS["url"]] = rss(
        item("Kubernetes cluster upgrades get faster with new scheduler", "https://arstechnica.com/k8s", description="Long text."),
        item("TSMC begins mass production of 2nm chips", "https://arstechnica.com/tsmc"),
        item("The best streaming shows this weekend", "https://arstechnica.com/shows"),
        item("Kubernetes story mirrored on another site", "https://copycat.example.org/story"),
    )
    FEEDS[BLEEPING["url"]] = rss(item("New ransomware strain targets VPN appliances", "https://www.bleepingcomputer.com/news/ransomware"))

    run = by_source(await collect("incremental"))
    assert run["ars-technica"]["inserted"] == 2 and run["bleepingcomputer"]["inserted"] == 1
    assert run["ars-technica"]["rejected_reasons"] == {"Not about technology.": 1, "Article publisher is not allowlisted.": 1}

    public = {entry["title"]: entry for entry in (await client.get(PUBLIC, params={"page_size": 50})).json()["items"]}
    assert set(public) == {
        "Kubernetes cluster upgrades get faster with new scheduler",
        "TSMC begins mass production of 2nm chips",
        "New ransomware strain targets VPN appliances",
    }
    assert public["Kubernetes cluster upgrades get faster with new scheduler"]["category_label"] == "Cloud and DevOps"
    assert public["TSMC begins mass production of 2nm chips"]["category_label"] == "Semiconductors and VLSI"
    assert public["New ransomware strain targets VPN appliances"]["category_label"] == "Cybersecurity"
    assert all(entry["summary"].startswith("Reported by ") and entry["original_url"].startswith("https://") for entry in public.values())
    assert sql("SELECT count(*) FROM content_entries WHERE page_key = 'news' AND (body <> '' OR excerpt LIKE '%Long text%')", fetch="one")[0] == 0
    categories = {entry["key"]: entry["count"] for entry in (await client.get(f"{PUBLIC}/categories")).json()["items"]}
    assert categories["cybersecurity"] == 1 and categories["cloud-and-devops"] == 1 and categories["semiconductors-and-vlsi"] == 1

    # the automatic decisions are in the activity log, attributed to the system
    logged = sql("SELECT actor_id, details FROM activity_logs WHERE action = 'news.automatic_decisions'")
    assert len(logged) == 1 and logged[0][0] is None
    details = logged[0][1]
    assert details["published"] == 3 and details["held_for_review"] == 0 and details["rejected"] == 2 and len(details["published_ids"]) == 3

    # nothing new: no second audit entry
    sql("DELETE FROM news_ingestion_leases")
    assert sum(entry.get("inserted", 0) for entry in (await collect("incremental"))["results"]) == 0
    assert sql("SELECT count(*) FROM activity_logs WHERE action = 'news.automatic_decisions'", fetch="one")[0] == 1


async def test_technology_discovery_publishes_allowlisted_publishers_and_holds_the_rest(client, editor, offline, sql):
    await enable(client, "hn-tech-discovery")
    FEEDS[HN_TECH["url"]] = hn(
        ("Critical OpenSSH vulnerability patched in new release", "https://www.bleepingcomputer.com/news/openssh"),
        ("Why our startup moved off Kubernetes", "https://someone.example.net/blog/k8s"),
        ("My favourite sourdough recipe", "https://bread.example.org/sourdough"),
    )
    run = by_source(await collect("daily"))["hn-tech-discovery"]
    assert run["inserted"] == 1 and run["queued"] == 1 and run["rejected_reasons"] == {"Not about technology.": 1}
    logged = sql("SELECT details FROM activity_logs WHERE action = 'news.automatic_decisions'", fetch="one")[0]
    assert logged["published"] == 1 and logged["held_for_review"] == 1 and len(logged["held_ids"]) == 1
    public = (await client.get(PUBLIC, params={"page_size": 50})).json()["items"]
    assert [entry["title"] for entry in public] == ["Critical OpenSSH vulnerability patched in new release"]
    # the held article is visible to administrators only
    assert (await client.get(PUBLIC, params={"q": "Kubernetes"})).json()["total"] == 0


# --- administrator controls ---------------------------------------------------------------------------------------


async def test_overview_reports_counts_research_times_scheduler_and_failing_sources(client, editor, offline, sql):
    empty = (await client.get(f"{NEWS}/overview")).json()
    assert empty["counts"]["published"] == 0 and empty["last_successful_research_at"] is None
    assert empty["scheduler"]["state"] == "stopped" and empty["scheduler"]["leader"] is False  # no worker in the tests
    assert datetime.fromisoformat(empty["scheduler"]["next_daily_at"]) == overview.next_daily(datetime.now(UTC))

    await enable(client, "ars-technica", "bleepingcomputer")
    FEEDS[ARS["url"]] = rss(item("Linux kernel adds new scheduler for developers", "https://arstechnica.com/linux"))
    FEEDS[BLEEPING["url"]] = FetchError("Source HTTP 503.", status=503)
    await collect("incremental")
    sql("""INSERT INTO job_runs (id, job_key, owner, status, started_at, finished_at)
           VALUES ('j1', 'news.incremental', 'test', 'succeeded', NOW() - INTERVAL '3 hours', NOW() - INTERVAL '3 hours')""")
    report = (await client.get(f"{NEWS}/overview")).json()
    assert report["counts"]["published"] == 1 and report["counts"]["pending"] == 0
    assert report["last_successful_research_at"] is not None and report["last_run"]["status"] == "partial"
    assert report["sources"]["enabled"] == 2 and report["sources"]["available"] == len(catalog.APPROVED_IDS)
    failing = report["sources"]["failing"]
    assert [entry["id"] for entry in failing] == ["bleepingcomputer"] and "503" in failing[0]["last_error"]
    assert report["scheduler"]["last_incremental"]["status"] == "succeeded"
    assert report["archive_days"] == 90


async def _queue_two(client, sql) -> list[str]:
    await enable(client, "hn-tech-discovery")
    FEEDS[HN_TECH["url"]] = hn(
        ("A deep dive into RISC-V vector extensions", "https://chips.example.net/riscv"),
        ("How we cut our cloud bill in half", "https://ops.example.org/cloud-bill"),
    )
    await collect("daily")
    return [row[0] for row in sql("SELECT content_id FROM news_details WHERE approval = 'pending' ORDER BY content_id")]


async def test_approve_all_eligible_publishes_exactly_the_confirmed_list(client, editor, offline, sql):
    pending = await _queue_two(client, sql)
    assert len(pending) == 2
    listed = (await client.get(f"{NEWS}/review/eligible")).json()
    assert listed["total"] == 2 and sorted(entry["id"] for entry in listed["items"]) == pending

    # a stale confirmation changes nothing
    stale = await client.post(f"{NEWS}/review/approve-eligible", json={"ids": pending[:1]})
    assert stale.status_code == 409 and stale.headers["x-error-code"] == "ELIGIBLE_CHANGED"
    assert sql("SELECT count(*) FROM news_details WHERE approval = 'pending'", fetch="one")[0] == 2
    assert (await client.get(PUBLIC)).json()["total"] == 0

    # a publisher blocked after its article was queued is no longer eligible
    assert (await client.post(f"{NEWS}/discovery/domains", json={"domain": "ops.example.org", "list": "block"})).status_code == 201
    remaining = (await client.get(f"{NEWS}/review/eligible")).json()["items"]
    assert [entry["publisher"] for entry in remaining] == ["chips.example.net"]

    done = await client.post(f"{NEWS}/review/approve-eligible", json={"ids": [remaining[0]["id"]]})
    assert done.status_code == 200 and done.json()["approved"] == 1
    assert [entry["title"] for entry in (await client.get(PUBLIC)).json()["items"]] == ["A deep dive into RISC-V vector extensions"]
    actions = [row[0] for row in sql("SELECT action FROM activity_logs WHERE action LIKE 'news.approve%' ORDER BY created_at")]
    assert actions == ["news.approve", "news.approve_eligible"]

    # rejected and unpublished articles stay out of the public and student APIs
    rejected = remaining[0]["id"]
    assert (await client.post(f"{NEWS}/items/{rejected}/unpublish")).status_code == 200
    assert (await client.get(PUBLIC)).json()["total"] == 0
    assert (await client.get(f"{PUBLIC}/items/{rejected}")).status_code == 404


async def test_research_now_runs_the_full_daily_collection_and_is_rate_limited(client, editor, offline, sql):
    await enable(client, "ars-technica", "hn-tech-discovery")
    FEEDS[ARS["url"]] = rss(item("Open-source database engine adds vector search", "https://arstechnica.com/db"))
    FEEDS[HN_TECH["url"]] = hn(("New Rust compiler release speeds up builds", "https://www.infoq.com/news/rust"))
    research = await client.post(f"{NEWS}/collect", json={"mode": "research"})
    assert research.status_code == 200, research.text
    body = research.json()
    assert body["mode"] == "daily" and by_source(body)["hn-tech-discovery"]["inserted"] == 1 and by_source(body)["ars-technica"]["inserted"] == 1
    again = await client.post(f"{NEWS}/collect", json={"mode": "research"})
    assert again.status_code == 429  # a full research run at most every 10 minutes

    # the default refresh respects each source's polling interval: everything was just fetched
    sql("DELETE FROM rate_limit_counters")
    refresh = (await client.post(f"{NEWS}/collect")).json()
    assert refresh["mode"] == "manual" and {entry["status"] for entry in refresh["results"]} == {"skipped"}
    runs = (await client.get(f"{NEWS}/runs")).json()["items"]
    assert [(run["mode"], run["trigger_type"]) for run in runs[:2]] == [("manual", "admin"), ("daily", "admin")]


async def test_new_controls_need_the_news_permission(client, make_user, new_client):
    moderator, password = make_user("community_moderator")
    other = await new_client()
    await other.login(moderator["member_id"], password)
    assert (await other.get(f"{NEWS}/overview")).status_code == 403
    assert (await other.get(f"{NEWS}/review/eligible")).status_code == 403
    assert (await other.post(f"{NEWS}/review/approve-eligible", json={"ids": ["x"]})).status_code == 403
    assert (await other.post(f"{NEWS}/collect", json={"mode": "research"})).status_code == 403
    anonymous = await new_client()
    assert (await anonymous.get(f"{NEWS}/overview")).status_code == 401


# --- migration 0015 ----------------------------------------------------------------------------------------------


def test_topic_categories_migration_keeps_administrator_choices(scratch_db):  # noqa: F811
    _alembic(scratch_db, "upgrade", "0014_news_discovery")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        # an administrator already made a "Cybersecurity" category and gave AI News their own keywords
        conn.execute("INSERT INTO news_categories (key, label, keywords, sort_order) VALUES ('security', 'Cybersecurity', '{infosec}', 5)")
        conn.execute("UPDATE news_categories SET keywords = '{neural}' WHERE key = 'ai-news'")
    _alembic(scratch_db, "upgrade", "0015_news_topics")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        found = dict(conn.execute("SELECT key, keywords FROM news_categories").fetchall())
        assert found["security"] == ["infosec"] and "cybersecurity" not in found  # theirs, untouched
        assert found["ai-news"] == ["neural"]
        assert {"cloud-and-devops", "software-development", "data-science", "robotics-and-iot", "semiconductors-and-vlsi", "ar-and-vr"} <= set(found)
        assert "PCB" in found["semiconductors-and-vlsi"] and "VLSI" in found["semiconductors-and-vlsi"]
        conn.execute(
            """INSERT INTO content_entries (id, type, page_key, section_key, title, excerpt, body, payload, status)
               VALUES ('news-vr', 'news', 'news', 'news-vr', 'VR story', 'Summary', '', '{}', 'published')"""
        )
        conn.execute(
            """INSERT INTO news_details (content_id, canonical_url, category, content_type, approval)
               VALUES ('news-vr', 'https://www.roadtovr.com/a', 'AR and VR', 'article', 'approved')"""
        )
    _alembic(scratch_db, "downgrade", "0014_news_discovery")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        left = {row[0] for row in conn.execute("SELECT key FROM news_categories").fetchall()}
        assert "ar-and-vr" in left  # in use: kept
        assert "data-science" not in left and "security" in left
    _alembic(scratch_db, "upgrade", "head")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        assert conn.execute("SELECT count(*) FROM news_categories WHERE key = 'data-science'").fetchone()[0] == 1
        ai = conn.execute("SELECT keywords FROM news_categories WHERE key = 'ai-news'").fetchone()[0]
        assert ai == ["neural"]
