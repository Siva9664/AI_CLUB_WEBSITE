"""Verified data figures on the club's own articles: validation, rights (club articles only) and privacy.
All data is synthetic."""

import copy
import json

import pytest

ADMIN = "/api/v1/admin/content/news/items"

FIGURE = {
    "title": "Workshop scores by team and round",
    "description": "Line-follower lap scores recorded by the judges.",
    "source": {"name": "Club judging sheet", "url": "https://example.org/judging-sheet"},
    "x": {"label": "Team", "categories": ["Alpha", "Beta", "Gamma"]},
    "z": {"label": "Round", "categories": ["Heat", "Final"]},
    "value": {"label": "Score", "unit": "points"},
    "values": [[62, 71, 55], [78, 80, 69]],
}


async def create(client, **extra):
    response = await client.post(
        ADMIN, json={"title": "Robotics workshop results", "summary": "Scores from the workshop.", "category": "Robotics and IoT", **extra}
    )
    return response


async def test_a_club_article_carries_its_verified_figure_once_published(client, editor):
    response = await create(client, figure=FIGURE)
    assert response.status_code == 201, response.text
    entry = response.json()
    assert entry["figure"]["values"] == [[62.0, 71.0, 55.0], [78.0, 80.0, 69.0]]
    # A draft and its figure stay private.
    assert (await client.get(f"/api/v1/public/news/items/{entry['id']}")).status_code == 404
    assert (await client.post(f"{ADMIN}/{entry['id']}/publish")).status_code == 200
    item = (await client.get(f"/api/v1/public/news/items/{entry['id']}")).json()
    assert item["rights"] == "club"
    assert item["figure"]["source"] == {"name": "Club judging sheet", "url": "https://example.org/judging-sheet"}
    assert item["figure"]["value"] == {"label": "Score", "unit": "points"}
    # Editing other fields keeps the figure; sending null removes it.
    assert (await client.patch(f"{ADMIN}/{entry['id']}", json={"title": "Robotics workshop: final results"})).json()["figure"]
    assert (await client.patch(f"{ADMIN}/{entry['id']}", json={"figure": None})).json()["figure"] is None


def broken(change):
    figure = copy.deepcopy(FIGURE)
    change(figure)
    return figure


@pytest.mark.parametrize(
    "figure",
    [
        broken(lambda f: f["z"].update(categories=["Only one"])) | {"values": [[1, 2, 3]]},  # one series: no third dimension
        broken(lambda f: f.update(values=[[1, 2], [3, 4]])),  # shape does not match the categories
        broken(lambda f: f.update(values=[[1, 2, -3], [4, 5, 6]])),  # negative bar
        broken(lambda f: f["source"].update(url="http://example.org/sheet")),  # source must be a public HTTPS link
        broken(lambda f: f.pop("source")),  # no source: not verifiable
        broken(lambda f: f["x"].update(categories=["Alpha", "alpha", "Beta"])),  # duplicate categories
        broken(lambda f: f.update(extra="field")),
    ],
)
async def test_an_unverifiable_or_flat_figure_is_refused(client, editor, figure):
    response = await create(client, figure=figure)
    assert response.status_code in (400, 422), response.text


async def test_a_collected_article_never_gets_a_figure(client, editor, sql):
    sql(
        """INSERT INTO news_sources (id, enabled, show_images) VALUES ('bleepingcomputer', TRUE, FALSE)
           ON CONFLICT (id) DO UPDATE SET enabled = TRUE"""
    )
    sql(
        """INSERT INTO content_entries (id, type, page_key, section_key, title, excerpt, body, payload, status, published_at)
           VALUES ('s-feed', 'news', 'news', 's-feed', 'Collected story', '', '', %s::jsonb, 'published', NOW())""",
        (json.dumps({"figure": FIGURE}),),
    )
    sql(
        """INSERT INTO news_details (content_id, source_id, external_id, canonical_url, category, content_type, approval,
             published_at, title_key)
           VALUES ('s-feed', 'bleepingcomputer', 's-feed', 'https://example.org/s-feed', 'Cybersecurity', 'article',
             'approved', NOW(), 'collected story')"""
    )
    # Even a figure planted in the payload is not shown for a syndicated article, and an editor cannot add one.
    assert (await client.get("/api/v1/public/news/items/s-feed")).json()["figure"] is None
    response = await client.patch(f"{ADMIN}/s-feed", json={"figure": FIGURE})
    assert response.status_code == 400
    assert response.json().get("code") == "AGGREGATED_FIELD" or "AGGREGATED_FIELD" in response.text
