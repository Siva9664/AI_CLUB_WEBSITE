"""Trending and top-story ranking, the Latest order, large feeds and sponsored entries."""

from datetime import UTC, datetime, timedelta

import httpx
import pytest
from defusedxml import ElementTree

from app.services.news import catalog, feeds, fetch, ranking
from app.services.news.normalize import normalize_article, parse_feed
from tests.content.test_news_automation import FEEDS, PUBLIC, collect, item, rss
from tests.content.test_news_topics import enable, offline  # noqa: F401

NOW = datetime.now(UTC)


SEMINARS = ("mass", "volume", "length", "time", "pressure", "humidity", "torque", "flow")
ATTACKS = ("hospital network", "airline portal", "city council", "retail chain")
BREACHES = ("insurer records", "university grades", "telecom billing")
RELEASES = ("Rust compiler", "Java toolchain")


def row(entry_id, *, hours=1.0, source="bleepingcomputer", category="Cybersecurity", kind="article", title="Synthetic story", **extra):
    return {
        "id": entry_id,
        "title": title,
        "source_id": source,
        "category_label": category,
        "content_type": kind,
        "source_published_at": NOW - timedelta(hours=hours),
        "coverage": 1,
        **extra,
    }


# --- score ---------------------------------------------------------------------------------------------------------


def test_a_fresh_event_listing_scores_below_a_day_old_news_article():
    listing = row("event", hours=0, source="nist-events", category="Events and Opportunities", kind="event")
    article = row("article", hours=24)
    assert ranking.score(article, NOW) > 2 * ranking.score(listing, NOW)


def test_credibility_relevance_coverage_and_administrator_signals():
    reviewed = row("a", source="bleepingcomputer")
    found_by_search = row("b", source="hn-tech-discovery")
    assert ranking.credibility(reviewed) == 0.95 and ranking.credibility(found_by_search) == 0.8
    assert ranking.credibility(row("c", source=None)) == 1.0  # the club's own post
    assert ranking.credibility(row("d", source="google-cloud-blog")) == 0.85  # a vendor blog: catalogue override
    assert ranking.credibility(row("e", source="an-administrators-feed")) == ranking.CUSTOM_CREDIBILITY
    assert ranking.score(reviewed, NOW) > ranking.score(found_by_search, NOW)
    ai = row("f", title="New large language model beats benchmarks")
    assert ranking.score(ai, NOW) > ranking.score(row("g", title="Router firmware update"), NOW)
    confirmed = row("h", coverage=3)
    assert ranking.score(confirmed, NOW) == pytest.approx(ranking.score(row("i"), NOW) + 30)
    assert ranking.score(row("j", hours=24 * 40, trending=True), NOW) > ranking.score(row("k", hours=72), NOW)


# --- diversity -----------------------------------------------------------------------------------------------------


def test_no_publisher_category_or_event_listings_dominate():
    ranked = [row(f"bc{i}", hours=i) for i in range(5)]
    ranked += [row(f"ev{i}", source="nist-events", category="Events and Opportunities", kind="event") for i in range(5)]
    ranked += [row("dr1", source="dark-reading"), row("iq1", source="infoq", category="Software Development")]
    ranked += [row("iq2", source="infoq", category="Software Development"), row("rr", source="the-robot-report", category="Robotics and IoT")]
    chosen = ranking.diverse(ranked, 6)
    ids = [entry["id"] for entry in chosen]
    assert ids == ["bc0", "bc1", "ev0", "iq1", "iq2", "rr"]  # strict pass: two per publisher and category, one listing
    assert len(ranking.diverse(ranked, 8)) == 8  # the category cap relaxes first: dark-reading's story joins
    assert "dr1" in [entry["id"] for entry in ranking.diverse(ranked, 7)]


def test_the_caps_relax_only_when_the_section_cannot_be_filled():
    only_one_publisher = [row(f"bc{i}", hours=i) for i in range(4)]
    assert [entry["id"] for entry in ranking.diverse(only_one_publisher, 3)] == ["bc0", "bc1", "bc2"]
    assert ranking.diverse([], 3) == []


# --- end to end ----------------------------------------------------------------------------------------------------


async def test_trending_top_story_and_latest_keep_a_mix(client, editor, offline):  # noqa: F811
    await enable(client, "nist-events", "bleepingcomputer", "dark-reading", "infoq")
    nist = catalog.approved("nist-events")
    FEEDS[nist["url"]] = rss(
        *(
            item(f"Synthetic {topic} metrology seminar", f"https://www.nist.gov/news-events/events/synthetic-{i}", hours=-24 * (10 + i))
            for i, topic in enumerate(SEMINARS)
        )
    )
    FEEDS[catalog.approved("bleepingcomputer")["url"]] = rss(
        *(
            item(f"Synthetic ransomware gang hits {target}", f"https://www.bleepingcomputer.com/news/security/synthetic-{i}/", hours=2 + i)
            for i, target in enumerate(ATTACKS)
        )
    )
    FEEDS[catalog.approved("dark-reading")["url"]] = rss(
        *(item(f"Synthetic breach exposes {what}", f"https://www.darkreading.com/synthetic-{i}", hours=3 + i) for i, what in enumerate(BREACHES))
    )
    FEEDS[catalog.approved("infoq")["url"]] = rss(
        *(
            item(f"Synthetic {what} release speeds up builds", f"https://www.infoq.com/news/synthetic-{i}/", hours=4 + i)
            for i, what in enumerate(RELEASES)
        )
    )
    run = await collect(mode="daily")
    assert run["status"] == "success", run

    trending = (await client.get(f"{PUBLIC}/trending")).json()["items"]
    assert len(trending) == 6
    assert sum(entry["category"] == "events-and-opportunities" for entry in trending) <= 1
    by_source = {}
    for entry in trending:
        by_source[entry["source_name"]] = by_source.get(entry["source_name"], 0) + 1
    assert max(by_source.values()) <= 2, by_source
    assert [entry["trending_score"] for entry in trending[:4]] == sorted((entry["trending_score"] for entry in trending[:4]), reverse=True)

    top = (await client.get(f"{PUBLIC}/featured")).json()["items"]
    assert len(top) == 1 and top[0]["category"] != "events-and-opportunities" and top[0]["source_name"] == "BleepingComputer"

    latest = (await client.get(PUBLIC, params={"page_size": 17})).json()
    kinds = ["event" if entry["category"] == "events-and-opportunities" else "news" for entry in latest["items"]]
    assert latest["total"] == 17 and kinds.count("event") == 8
    assert kinds[:7].count("event") <= 1  # listings are spread out, at most one in every six items
    news = [entry for entry in latest["items"] if entry["category"] != "events-and-opportunities"]
    assert [entry["published_at"] for entry in news] == sorted((entry["published_at"] for entry in news), reverse=True)
    paged = [entry["id"] for page in (1, 2, 3) for entry in (await client.get(PUBLIC, params={"page": page, "page_size": 6})).json()["items"]]
    assert paged == [entry["id"] for entry in latest["items"]]  # the order is stable across pages


# --- large feeds ---------------------------------------------------------------------------------------------------


def big_feed(count: int) -> bytes:
    padding = "x" * 2000
    return rss(*(item(f"Synthetic large feed story {i}", f"https://www.infoq.com/news/big-{i}/", description=padding) for i in range(count))).encode()


async def public(_host):
    return ["93.184.216.34"]


def serve(body: bytes, *, declare: bool = True, content_type: str = "application/rss+xml"):
    def answer(request):
        headers = {"Content-Type": content_type}
        if declare:
            headers["Content-Length"] = str(len(body))
        return httpx.Response(200, headers=headers, content=body)

    return httpx.MockTransport(answer)


async def test_a_feed_over_the_limit_keeps_its_complete_items_and_reads_no_further():
    body = big_feed(900)  # about 2 MiB
    assert len(body) > 2 * fetch.MAX_BYTES * 0.9
    source = catalog.approved("infoq")
    for declare in (True, False):  # a declared length over the limit no longer rejects a feed outright
        text = await fetch.fetch_source(source, resolver=public, transport=serve(body, declare=declare))
        assert len(text.encode()) <= fetch.MAX_BYTES + 32
        assert 300 < text.count("<item>") < 900 and text.endswith("</item></channel></rss>")
        items = parse_feed(text)  # the parser then keeps its usual first 100
        assert len(items) == 100 and items[0]["title"] == "Synthetic large feed story 0"
    small = rss(item("Synthetic small feed story", "https://www.infoq.com/news/small/")).encode()
    assert parse_feed(await fetch.fetch_source(source, resolver=public, transport=serve(small)))[0]["title"] == "Synthetic small feed story"


async def test_limits_that_still_apply_to_large_bodies():
    source = catalog.approved("infoq")
    one_huge_item = rss(item("Synthetic giant story", "https://www.infoq.com/news/giant/", description="y" * (fetch.MAX_BYTES + 10))).encode()
    with pytest.raises(fetch.FetchError, match="exceeds limit"):  # no complete item within the limit
        await fetch.fetch_source(source, resolver=public, transport=serve(one_huge_item))
    with pytest.raises(fetch.FetchError, match="content type"):
        await fetch.fetch_source(source, resolver=public, transport=serve(big_feed(900), content_type="text/html"))
    image = httpx.MockTransport(
        lambda request: httpx.Response(
            200, headers={"Content-Type": "image/png", "Content-Length": str(fetch.MAX_IMAGE_BYTES + 1)}, content=b"0" * 10
        )
    )
    with pytest.raises(fetch.FetchError, match="length rejected"):  # images and search results stay all-or-nothing
        await fetch.fetch_image("https://www.infoq.com/a.png", resolver=public, transport=image)


def test_complete_items_for_each_feed_format():
    rss_prefix = b'<?xml version="1.0"?><!-- c --><rss version="2.0"><channel><item><title>A</title></item><item><title>B</ti'
    assert ElementTree.fromstring(feeds.complete_items(rss_prefix)).find("channel/item/title").text == "A"
    atom = b'<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>A</title></entry><entry><title>B'
    assert feeds.complete_items(atom).endswith(b"</entry></feed>")
    ElementTree.fromstring(feeds.complete_items(atom))
    rdf = b'<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/"><item><title>A</title></item><item>'
    assert feeds.complete_items(rdf).endswith(b"</item></rdf:RDF>")
    ElementTree.fromstring(feeds.complete_items(rdf))
    cdata = b"<rss><channel><item><title>A</title></item><item><description><![CDATA[ quoted </item> text"
    assert feeds.complete_items(cdata) == b"<rss><channel><item><title>A</title></item></channel></rss>"
    assert feeds.complete_items(b"<rss><channel><item><title>never closed") is None
    assert feeds.complete_items(b"<html><body>not a feed</body>") is None


# --- sponsored entries ---------------------------------------------------------------------------------------------


def test_an_entry_the_publisher_marks_as_sponsored_is_rejected():
    source = catalog.approved("the-new-stack")
    entry = {"title": "Synthetic platform engineering guide", "url": "https://thenewstack.io/synthetic-guide/", "published_at": NOW.isoformat()}
    assert normalize_article({**entry, "categories": ["Kubernetes"]}, source, NOW)["category"] == "Cloud and DevOps"
    with pytest.raises(ValueError, match="sponsored"):
        normalize_article({**entry, "categories": ["sponsored-post-contributed"]}, source, NOW)


def test_each_weak_topic_has_several_reviewed_publishers():
    by_category = {}
    for entry in catalog.SOURCES:
        if entry.get("verified") and entry.get("summaryMode") == "headline":
            by_category.setdefault(entry["category"], set()).add(entry["id"])
    for topic in ("Cloud and DevOps", "Data Science", "Software Development", "Semiconductors and VLSI"):
        assert len(by_category[topic]) >= 3, (topic, by_category.get(topic))
    for entry in catalog.SOURCES:
        if "credibility" in entry:
            assert 0.5 <= entry["credibility"] <= 1.0, entry["id"]
