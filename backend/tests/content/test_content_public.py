"""Public endpoints with no published content return empty, non-invented data."""

FIXED = {
    "club_name": "SIET AI Club",
    "institution": "Sri Shakthi Institute of Engineering and Technology",
    "location": "Coimbatore, Tamil Nadu, India",
}


async def test_site_is_empty_without_published_content(client):
    response = await client.get("/api/v1/public/site")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "public, max-age=60"
    site = response.json()
    for key, value in FIXED.items():
        assert site[key] == value
    assert site["logo_url"]
    assert site["tagline"] is None and site["introduction"] is None and site["vision"] is None and site["mission"] is None
    assert site["objectives"] == [] and site["socials"] == []
    assert site["contact"] == {"email": None, "phone": None, "address": None, "map_url": None, "office_hours": None}
    assert not any(site["sections"].values())


async def test_home_is_empty_without_published_content(client, make_user):
    make_user("student")  # an account alone must not create statistics other than real member counts
    response = await client.get("/api/v1/public/home")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "public, max-age=60"
    home = response.json()
    assert home["research_domains"] == [] and home["team"] == [] and home["mentors"] == [] and home["projects"] == []
    assert home["events"] == {"upcoming": [], "past": []}
    assert home["achievements"] == [] and home["gallery_highlights"] == [] and home["news_highlights"] == []
    assert home["stats"] == [{"key": "members", "label": "Active members", "value": 1, "source": "Active student member accounts"}]


async def test_home_stats_empty_without_rows(client):
    home = (await client.get("/api/v1/public/home")).json()
    assert home["stats"] == []


async def test_lists_are_empty_envelopes(client):
    for path in ("/api/v1/public/gallery/albums", "/api/v1/public/gallery/items", "/api/v1/public/news"):
        response = await client.get(path)
        assert response.status_code == 200, path
        body = response.json()
        assert body["items"] == [] and body["total"] == 0 and body["page"] == 1 and body["page_size"] >= 1
    assert (await client.get("/api/v1/public/news/trending")).json() == {"items": []}
    assert (await client.get("/api/v1/public/news/categories")).json() == {"items": []}
    assert (await client.get("/api/v1/public/gallery/albums/does-not-exist")).status_code == 404


async def test_legacy_settings_never_published_automatically(client, sql):
    sql("INSERT INTO settings (key, value, is_public) VALUES ('contact.email', '\"synthetic@example.test\"', TRUE)")
    site = (await client.get("/api/v1/public/site")).json()
    assert site["contact"]["email"] is None
