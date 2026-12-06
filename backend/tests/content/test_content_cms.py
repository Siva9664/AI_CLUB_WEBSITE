"""CMS workflow: drafts, publishing, scheduling, revisions, permissions and visibility."""

from datetime import UTC, datetime, timedelta

from tests.content.helpers import uploaded_image

BASE = "/api/v1/admin/content"


async def test_project_publish_flow(client, editor):
    created = await client.post(
        f"{BASE}/projects",
        json={"title": "Synthetic Vision Lab", "summary": "Test-only project.", "tags": ["cv", "CV", "edge"], "repo_url": "https://example.org/repo"},
    )
    assert created.status_code == 201, created.text
    project = created.json()
    assert project["status"] == "draft" and project["tags"] == ["cv", "edge"] and project["public_live"] is False

    home = (await client.get("/api/v1/public/home")).json()
    assert home["projects"] == []

    preview = (await client.get(f"{BASE}/projects/{project['id']}/preview")).json()
    assert preview["item"]["title"] == "Synthetic Vision Lab" and preview["public_live"] is False

    published = await client.post(f"{BASE}/projects/{project['id']}/publish", json={})
    assert published.status_code == 200 and published.json()["public_live"] is True
    home = (await client.get("/api/v1/public/home")).json()
    assert [item["title"] for item in home["projects"]] == ["Synthetic Vision Lab"]
    assert home["projects"][0] == {
        "id": project["id"],
        "title": "Synthetic Vision Lab",
        "summary": "Test-only project.",
        "tags": ["cv", "edge"],
        "status": "active",
        "image_url": None,
        "repo_url": "https://example.org/repo",
        "demo_url": None,
    }
    assert {"key": "projects", "label": "Projects", "value": 1, "source": "Published projects"} in home["stats"]
    assert (await client.get("/api/v1/public/site")).json()["sections"]["projects"] is True

    await client.post(f"{BASE}/projects/{project['id']}/unpublish")
    assert (await client.get("/api/v1/public/home")).json()["projects"] == []


async def test_scheduled_publish_becomes_visible_when_due(client, editor, sql):
    event = (
        await client.post(f"{BASE}/events", json={"title": "Synthetic Workshop", "starts_at": "2030-01-10T10:00:00+05:30", "mode": "online"})
    ).json()
    future = (datetime.now(UTC) + timedelta(days=2)).isoformat()
    scheduled = (await client.post(f"{BASE}/events/{event['id']}/publish", json={"publish_at": future})).json()
    assert scheduled["status"] == "scheduled" and scheduled["public_live"] is False
    assert (await client.get("/api/v1/public/home")).json()["events"]["upcoming"] == []
    sql("UPDATE cms_events SET published_at = NOW() - INTERVAL '1 minute' WHERE id = %s", (event["id"],))
    upcoming = (await client.get("/api/v1/public/home")).json()["events"]["upcoming"]
    assert [item["title"] for item in upcoming] == ["Synthetic Workshop"]
    assert upcoming[0]["mode"] == "online" and upcoming[0]["album_slug"] is None


async def test_events_split_into_upcoming_and_past(client, editor):
    for title, start in (("Synthetic Past", "2020-02-01T09:00:00+00:00"), ("Synthetic Future", "2040-02-01T09:00:00+00:00")):
        created = (await client.post(f"{BASE}/events", json={"title": title, "starts_at": start})).json()
        await client.post(f"{BASE}/events/{created['id']}/publish", json={})
    events = (await client.get("/api/v1/public/home")).json()["events"]
    assert [item["title"] for item in events["upcoming"]] == ["Synthetic Future"]
    assert [item["title"] for item in events["past"]] == ["Synthetic Past"]
    listed = (await client.get(f"{BASE}/events?period=past")).json()
    assert [item["title"] for item in listed["items"]] == ["Synthetic Past"]


async def test_revisions_and_restore(client, editor, sql):
    domain = (await client.post(f"{BASE}/domains", json={"title": "Synthetic NLP", "summary": "first"})).json()
    await client.patch(f"{BASE}/domains/{domain['id']}", json={"summary": "second"})
    await client.patch(f"{BASE}/domains/{domain['id']}", json={"title": "Synthetic NLP v3"})
    revisions = (await client.get(f"{BASE}/domains/{domain['id']}/revisions")).json()["items"]
    assert [item["revision"] for item in revisions] == [3, 2, 1]
    restored = await client.post(f"{BASE}/domains/{domain['id']}/revisions/1/restore")
    assert restored.status_code == 200
    assert restored.json()["title"] == "Synthetic NLP" and restored.json()["summary"] == "first"
    assert sql("SELECT count(*) FROM cms_revisions WHERE entity_id = %s", (domain["id"],), fetch="one")[0] == 4
    actions = [row[0] for row in sql("SELECT action FROM activity_logs WHERE entity_id = %s ORDER BY created_at", (domain["id"],))]
    assert "content.research_domain.created" in actions and "content.research_domain.restored" in actions


async def test_validation_errors(client, editor):
    bad_url = await client.post(f"{BASE}/projects", json={"title": "X", "repo_url": "http://insecure.example.org"})
    assert bad_url.status_code == 422
    naive = await client.post(f"{BASE}/events", json={"title": "X", "starts_at": "2030-01-01T10:00:00"})
    assert naive.status_code == 422
    unknown = await client.post(f"{BASE}/domains", json={"title": "X", "invented": True})
    assert unknown.status_code == 422
    missing = await client.patch(f"{BASE}/domains/not-a-real-id", json={"title": "Y"})
    assert missing.status_code == 404


async def test_permissions(client, make_user, new_client):
    assert (await client.get(f"{BASE}/projects")).status_code == 401
    assert (await client.post(f"{BASE}/projects", json={"title": "X"})).status_code == 401

    student, password = make_user("student")
    await client.login(student["member_id"], password)
    assert (await client.get(f"{BASE}/projects")).status_code == 403
    assert (await client.get(f"{BASE}/site")).status_code == 403

    staff = await new_client()
    evaluator, password = make_user("evaluator")
    await staff.login(evaluator["member_id"], password)
    assert (await staff.get(f"{BASE}/projects")).status_code == 403
    assert (await staff.post(f"{BASE}/team", json={"name": "X"})).status_code == 403
    assert (await staff.get("/api/v1/admin/content/news/items")).status_code == 403
    assert (await staff.get("/api/v1/admin/contact-enquiries")).status_code == 403

    narrow = await new_client()
    events_only, password = make_user("content_editor", permissions=["content:events"])
    await narrow.login(events_only["member_id"], password)
    assert (await narrow.get(f"{BASE}/events")).status_code == 200
    assert (await narrow.get(f"{BASE}/projects")).status_code == 403
    assert (await narrow.post(f"{BASE}/achievements", json={"title": "X"})).status_code == 403


async def test_site_profile_draft_publish_and_about_permission(client, editor, make_user, new_client):
    patched = await client.patch(
        f"{BASE}/site",
        json={
            "tagline": "Synthetic tagline",
            "vision": "Synthetic vision",
            "contact": {"email": "club@example.test"},
            "socials": [{"platform": "github", "url": "https://github.com/example"}],
            "sections": {"team": False},
        },
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["has_unpublished_changes"] is True
    assert (await client.get("/api/v1/public/site")).json()["tagline"] is None
    preview = (await client.get(f"{BASE}/site/preview")).json()
    assert preview["tagline"] == "Synthetic tagline"

    assert (await client.post(f"{BASE}/site/publish")).status_code == 200
    site = (await client.get("/api/v1/public/site")).json()
    assert site["tagline"] == "Synthetic tagline" and site["vision"] == "Synthetic vision"
    assert site["contact"]["email"] == "club@example.test"
    assert site["socials"] == [{"platform": "github", "url": "https://github.com/example"}]
    assert site["sections"]["about"] is True and site["sections"]["contact"] is True and site["sections"]["team"] is False

    bad = await client.patch(f"{BASE}/site", json={"contact": {"email": "not-an-email"}})
    assert bad.status_code == 422

    await client.patch(f"{BASE}/site", json={"tagline": "Changed"})
    revisions = (await client.get(f"{BASE}/site/revisions")).json()["items"]
    first = revisions[-1]["revision"]
    restored = await client.post(f"{BASE}/site/revisions/{first}/restore")
    assert restored.json()["draft"]["tagline"] == "Synthetic tagline"

    about = await new_client()
    about_user, password = make_user("content_editor", permissions=["content:about"])
    await about.login(about_user["member_id"], password)
    assert (await about.patch(f"{BASE}/site", json={"mission": "Synthetic mission"})).status_code == 200
    denied = await about.patch(f"{BASE}/site", json={"contact": {"email": "x@example.test"}})
    assert denied.status_code == 403

    assert (await client.post(f"{BASE}/site/unpublish")).status_code == 200
    assert (await client.get("/api/v1/public/site")).json()["tagline"] is None


async def test_team_and_mentors_are_separate(client, editor):
    member = (
        await client.post(
            f"{BASE}/team",
            json={
                "name": "Synthetic Member",
                "role_title": "Coordinator",
                "links": [{"platform": "linkedin", "url": "https://www.linkedin.com/in/example"}],
            },
        )
    ).json()
    mentor = (await client.post(f"{BASE}/mentors", json={"name": "Synthetic Mentor", "department": "AI&DS"})).json()
    for key, item in (("team", member), ("mentors", mentor)):
        await client.post(f"{BASE}/{key}/{item['id']}/publish", json={})
    assert (await client.get(f"{BASE}/team/{mentor['id']}")).status_code == 404
    home = (await client.get("/api/v1/public/home")).json()
    assert [person["name"] for person in home["team"]] == ["Synthetic Member"]
    assert [person["name"] for person in home["mentors"]] == ["Synthetic Mentor"]
    assert home["team"][0]["links"] == [{"platform": "linkedin", "url": "https://www.linkedin.com/in/example"}]


async def test_reorder_and_bulk(client, editor):
    ids = []
    for title in ("Synthetic A", "Synthetic B", "Synthetic C"):
        ids.append((await client.post(f"{BASE}/domains", json={"title": title})).json()["id"])
    assert (await client.post(f"{BASE}/domains/reorder", json={"ids": list(reversed(ids))})).json()["updated"] == 3
    bulk = (await client.post(f"{BASE}/domains/bulk", json={"ids": ids, "action": "publish"})).json()
    assert bulk["succeeded"] == 3
    domains = (await client.get("/api/v1/public/home")).json()["research_domains"]
    assert [item["title"] for item in domains] == ["Synthetic C", "Synthetic B", "Synthetic A"]
    await client.post(f"{BASE}/domains/bulk", json={"ids": ids[:2], "action": "delete"})
    assert (await client.get(f"{BASE}/domains")).json()["total"] == 1


async def test_gallery_album_and_external_video(client, editor):
    album = (
        await client.post(
            f"{BASE}/albums", json={"title": "Synthetic Hack Night", "kind": "event", "event_date": "2026-03-01", "visibility": "PUBLIC"}
        )
    ).json()
    assert album["slug"].startswith("synthetic-hack-night-")
    bad = await client.post(
        f"{BASE}/gallery-items",
        json={
            "album_id": album["id"],
            "title": "Clip",
            "alt_text": "Clip",
            "media_type": "external_video",
            "external_url": "https://evil.example.com/v",
        },
    )
    assert bad.status_code == 400 and bad.json()["code"] == "INVALID_VIDEO_URL"
    video = (
        await client.post(
            f"{BASE}/gallery-items",
            json={
                "album_id": album["id"],
                "title": "Synthetic clip",
                "alt_text": "Synthetic clip",
                "media_type": "external_video",
                "external_url": "https://youtu.be/dQw4w9WgXcQ?t=3",
                "visibility": "PUBLIC",
            },
        )
    ).json()
    assert video["external_url"] == "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    assert video["embed_url"] == "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"
    photo_file = await uploaded_image(client)
    photo = (
        await client.post(
            f"{BASE}/gallery-items",
            json={"album_id": album["id"], "title": "Synthetic photo", "alt_text": "A test photo", "file_id": photo_file, "visibility": "PUBLIC"},
        )
    ).json()
    for item in (video, photo):
        await client.post(f"{BASE}/gallery-items/{item['id']}/publish", json={})
    # Items are hidden while the album itself is a draft.
    assert (await client.get("/api/v1/public/gallery/items")).json()["total"] == 0
    await client.post(f"{BASE}/albums/{album['id']}/publish", json={})
    albums = (await client.get("/api/v1/public/gallery/albums?kind=event")).json()
    assert albums["total"] == 1 and albums["items"][0]["item_count"] == 2
    assert albums["items"][0]["cover_url"] == f"/api/v1/media/{photo_file}"
    detail = (await client.get(f"/api/v1/public/gallery/albums/{album['slug']}")).json()
    assert {item["media_type"] for item in detail["items"]} == {"photo", "external_video"}
    videos = (await client.get("/api/v1/public/gallery/items?media=video")).json()["items"]
    assert videos[0]["url"] == "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" and videos[0]["album_slug"] == album["slug"]
    assert (await client.get("/api/v1/public/gallery/items?year=2026")).json()["total"] == 2
    assert (await client.get("/api/v1/public/gallery/items?year=2025")).json()["total"] == 0
    assert (await client.delete(f"{BASE}/albums/{album['id']}")).status_code == 409


async def test_achievement_visibility_for_students(client, editor, make_user, new_client):
    linked, password = make_user("student", name="Synthetic Linked Student")
    other, other_password = make_user("student", name="Synthetic Other Student")
    private = (
        await client.post(
            f"{BASE}/achievements",
            json={"title": "Synthetic Private Award", "visibility": "PRIVATE", "students": [{"id": linked["id"], "role": "lead"}]},
        )
    ).json()
    public = (await client.post(f"{BASE}/achievements", json={"title": "Synthetic Public Award", "visibility": "BOTH"})).json()
    invalid = await client.post(f"{BASE}/achievements", json={"title": "Bad", "students": [{"id": "missing"}]})
    assert invalid.status_code == 400
    for item in (private, public):
        await client.post(f"{BASE}/achievements/{item['id']}/publish", json={})
    home = (await client.get("/api/v1/public/home")).json()
    assert [item["title"] for item in home["achievements"]] == ["Synthetic Public Award"]

    linked_client = await new_client()
    await linked_client.login(linked["member_id"], password)
    titles = {item["title"]: item for item in (await linked_client.get("/api/v1/student/achievements")).json()["items"]}
    assert set(titles) == {"Synthetic Private Award", "Synthetic Public Award"}
    assert titles["Synthetic Private Award"]["is_linked"] is True and titles["Synthetic Private Award"]["my_role"] == "lead"

    other_client = await new_client()
    await other_client.login(other["member_id"], other_password)
    titles = [item["title"] for item in (await other_client.get("/api/v1/student/achievements")).json()["items"]]
    assert titles == ["Synthetic Public Award"]
    assert (await client.get("/api/v1/student/achievements")).status_code == 403  # staff are not students


async def test_student_gallery_honours_visibility(client, editor, make_user, new_client):
    file_id = await uploaded_image(client)
    ids = {}
    for visibility in ("PUBLIC", "BOTH", "STUDENTS_ONLY", "PRIVATE"):
        item = (
            await client.post(
                f"{BASE}/gallery-items", json={"title": f"Synthetic {visibility}", "alt_text": "x", "file_id": file_id, "visibility": visibility}
            )
        ).json()
        await client.post(f"{BASE}/gallery-items/{item['id']}/publish", json={})
        ids[visibility] = item["id"]
    public_titles = {item["title"] for item in (await client.get("/api/v1/public/gallery/items")).json()["items"]}
    assert public_titles == {"Synthetic PUBLIC", "Synthetic BOTH"}
    student, password = make_user("student")
    portal = await new_client()
    await portal.login(student["member_id"], password)
    student_titles = {item["title"] for item in (await portal.get("/api/v1/student/gallery")).json()["items"]}
    assert student_titles == {"Synthetic BOTH", "Synthetic STUDENTS_ONLY"}
    anonymous = await new_client()
    assert (await anonymous.get("/api/v1/student/gallery")).status_code == 401
