"""Gallery and events: every administrator with the permission manages any item; replacement, ordering, visibility, revisions."""

from tests.content.helpers import image_bytes, mp4_bytes, upload, uploaded_image

BASE = "/api/v1/admin/content"
STAFF = ("administrator", "content_editor", "super_admin")


async def staff_client(new_client, make_user, role: str, **kwargs):
    user, password = make_user(role, **kwargs)
    client = await new_client()
    await client.login(user["member_id"], password)
    return client


async def test_any_administrator_manages_albums_and_items_created_by_another(client, editor, make_user, new_client):
    album = (await client.post(f"{BASE}/albums", json={"title": "Synthetic Album", "visibility": "PUBLIC"})).json()
    file_id = await uploaded_image(client)
    item = (await client.post(f"{BASE}/gallery-items", json={"album_id": album["id"], "title": "Synthetic photo", "alt_text": "photo",
                                                             "file_id": file_id, "visibility": "PUBLIC"})).json()
    for role in STAFF:
        other = await staff_client(new_client, make_user, role)
        assert (await other.patch(f"{BASE}/albums/{album['id']}", json={"description": f"edited by {role}"})).status_code == 200
        assert (await other.patch(f"{BASE}/gallery-items/{item['id']}", json={"caption": f"caption {role}"})).json()["caption"] == f"caption {role}"
        for action in ("publish", "unpublish", "archive", "publish"):
            assert (await other.post(f"{BASE}/gallery-items/{item['id']}/{action}", json={})).status_code == 200, (role, action)
        assert (await other.post(f"{BASE}/albums/{album['id']}/publish", json={})).status_code == 200
    revisions = (await client.get(f"{BASE}/gallery-items/{item['id']}/revisions")).json()["items"]
    assert {entry["created_by_name"] for entry in revisions} >= {"Test administrator", "Test content_editor", "Test super_admin"}
    final = await staff_client(new_client, make_user, "administrator")
    assert (await final.delete(f"{BASE}/gallery-items/{item['id']}")).status_code == 204
    assert (await final.delete(f"{BASE}/albums/{album['id']}")).status_code == 204


async def test_any_administrator_manages_events_created_by_another(client, editor, make_user, new_client):
    event = (await client.post(f"{BASE}/events", json={"title": "Synthetic Meetup", "starts_at": "2031-05-01T10:00:00+05:30"})).json()
    for role in STAFF:
        other = await staff_client(new_client, make_user, role)
        patched = await other.patch(f"{BASE}/events/{event['id']}", json={"venue": f"Hall {role}", "summary": "Edited."})
        assert patched.status_code == 200 and patched.json()["venue"] == f"Hall {role}"
        for action in ("publish", "unpublish", "archive"):
            assert (await other.post(f"{BASE}/events/{event['id']}/{action}", json={})).status_code == 200, (role, action)
    other = await staff_client(new_client, make_user, "administrator")
    assert (await other.delete(f"{BASE}/events/{event['id']}")).status_code == 204
    assert (await client.get(f"{BASE}/events/{event['id']}")).status_code == 404


async def test_permission_can_be_revoked_from_a_role_and_an_individual(client, editor, make_user, new_client):
    album = (await client.post(f"{BASE}/albums", json={"title": "Synthetic Album"})).json()
    limited = await staff_client(new_client, make_user, "content_editor", permissions=["content:events"])
    assert (await limited.patch(f"{BASE}/albums/{album['id']}", json={"description": "x"})).status_code == 403
    assert (await limited.post(f"{BASE}/events", json={"title": "Own", "starts_at": "2031-05-01T10:00:00+05:30"})).status_code == 201
    no_events = await staff_client(new_client, make_user, "content_editor", permissions=["content:gallery"])
    assert (await no_events.patch(f"{BASE}/albums/{album['id']}", json={"description": "ok"})).status_code == 200
    assert (await no_events.get(f"{BASE}/events")).status_code == 403

    root = await staff_client(new_client, make_user, "super_admin")
    role = (await root.get("/api/v1/admin/roles/content_editor")).json()["role"]
    kept = [p for p in role["permissions"] if p != "content:gallery"]
    assert (await root.patch("/api/v1/admin/roles/content_editor", json={"permissions": kept})).status_code == 200
    synced = await staff_client(new_client, make_user, "content_editor", permissions=kept)
    assert (await synced.get(f"{BASE}/albums")).status_code == 403


async def test_replace_media_keeps_a_revision_and_can_be_restored(client, editor):
    first = await uploaded_image(client, "first.png")
    item = (await client.post(f"{BASE}/gallery-items", json={"title": "Synthetic photo", "alt_text": "photo", "file_id": first})).json()
    second = ("second.png", image_bytes(color=(1, 90, 200)), "image/png")
    replaced = await client.post(f"{BASE}/gallery-items/{item['id']}/replace", files={"file": second})
    assert replaced.status_code == 200, replaced.text
    assert replaced.json()["file_id"] != first and replaced.json()["file_url"].startswith("/api/v1/media/")
    revisions = (await client.get(f"{BASE}/gallery-items/{item['id']}/revisions")).json()["items"]
    assert revisions[0]["action"] == "replace" and revisions[0]["snapshot"]["file_id"] == replaced.json()["file_id"]
    assert revisions[1]["snapshot"]["file_id"] == first
    restored = await client.post(f"{BASE}/gallery-items/{item['id']}/revisions/{revisions[1]['revision']}/restore")
    assert restored.json()["file_id"] == first
    # The old file stays in the library while a revision refers to nothing; wrong media types are refused.
    video = await client.post(f"{BASE}/gallery-items/{item['id']}/replace", files={"file": ("clip.mp4", mp4_bytes(), "video/mp4")})
    assert video.status_code == 400 and video.json()["code"] == "MEDIA_TYPE_MISMATCH"
    junk = await client.post(f"{BASE}/gallery-items/{item['id']}/replace", files={"file": ("x.png", b"not an image", "image/png")})
    assert junk.status_code in (400, 415)
    assert (await client.post(f"{BASE}/gallery-items/missing/replace", files={"file": ("a.png", image_bytes(), "image/png")})).status_code == 404


async def test_video_upload_and_replace(client, editor):
    uploaded = (await upload(client, "clip.mp4", mp4_bytes(), "video/mp4")).json()
    item = (await client.post(f"{BASE}/gallery-items", json={"title": "Synthetic clip", "alt_text": "clip", "media_type": "video",
                                                             "file_id": uploaded["id"]})).json()
    again = await client.post(f"{BASE}/gallery-items/{item['id']}/replace", files={"file": ("clip2.mp4", mp4_bytes(8192), "video/mp4")})
    assert again.status_code == 200 and again.json()["file_id"] != uploaded["id"]


async def test_ordering_is_persisted_and_visible_publicly(client, editor):
    album = (await client.post(f"{BASE}/albums", json={"title": "Synthetic Album", "visibility": "PUBLIC"})).json()
    await client.post(f"{BASE}/albums/{album['id']}/publish", json={})
    file_id = await uploaded_image(client)
    ids = []
    for title in ("One", "Two", "Three"):
        item = (await client.post(f"{BASE}/gallery-items", json={"album_id": album["id"], "title": title, "alt_text": title,
                                                                 "file_id": file_id, "visibility": "PUBLIC"})).json()
        await client.post(f"{BASE}/gallery-items/{item['id']}/publish", json={})
        ids.append(item["id"])
    assert (await client.post(f"{BASE}/gallery-items/reorder", json={"ids": [ids[2], ids[0], ids[1]]})).json()["updated"] == 3
    listed = (await client.get(f"{BASE}/gallery-items?album_id={album['id']}")).json()["items"]
    assert [entry["title"] for entry in listed] == ["Three", "One", "Two"]
    detail = (await client.get(f"/api/v1/public/gallery/albums/{album['slug']}")).json()
    assert [entry["title"] for entry in detail["items"]] == ["Three", "One", "Two"]
    albums = [(await client.post(f"{BASE}/albums", json={"title": name})).json()["id"] for name in ("Beta", "Gamma")]
    await client.post(f"{BASE}/albums/reorder", json={"ids": list(reversed(albums))})
    order = [entry["title"] for entry in (await client.get(f"{BASE}/albums")).json()["items"] if entry["title"] in ("Beta", "Gamma")]
    assert order == ["Gamma", "Beta"]


async def test_visibility_in_public_and_student_apis_and_album_cascade(client, editor, make_user, new_client):
    album = (await client.post(f"{BASE}/albums", json={"title": "Synthetic Album", "visibility": "STUDENTS_ONLY"})).json()
    await client.post(f"{BASE}/albums/{album['id']}/publish", json={})
    file_id = await uploaded_image(client)
    item = (await client.post(f"{BASE}/gallery-items", json={"album_id": album["id"], "title": "Synthetic photo", "alt_text": "x",
                                                             "file_id": file_id, "visibility": "PUBLIC"})).json()
    await client.post(f"{BASE}/gallery-items/{item['id']}/publish", json={})
    student, password = make_user("student")
    portal = await new_client()
    await portal.login(student["member_id"], password)
    assert (await client.get("/api/v1/public/gallery/items")).json()["total"] == 0  # album is students-only
    assert (await portal.get("/api/v1/student/gallery")).json()["total"] == 0  # item is public-only
    await client.patch(f"{BASE}/albums/{album['id']}", json={"visibility": "BOTH"})
    assert (await client.get("/api/v1/public/gallery/items")).json()["total"] == 1
    await client.patch(f"{BASE}/gallery-items/{item['id']}", json={"visibility": "PRIVATE"})
    assert (await client.get("/api/v1/public/gallery/items")).json()["total"] == 0
    assert (await portal.get("/api/v1/student/gallery")).json()["total"] == 0
    assert (await client.delete(f"{BASE}/albums/{album['id']}")).status_code == 409
    assert (await client.delete(f"{BASE}/albums/{album['id']}?cascade=true")).status_code == 204
    assert (await client.get(f"{BASE}/gallery-items/{item['id']}")).status_code == 404


async def test_event_revisions_restore(client, editor):
    event = (await client.post(f"{BASE}/events", json={"title": "Synthetic Talk", "starts_at": "2031-05-01T10:00:00+05:30"})).json()
    await client.patch(f"{BASE}/events/{event['id']}", json={"title": "Synthetic Talk v2", "venue": "Lab"})
    revisions = (await client.get(f"{BASE}/events/{event['id']}/revisions")).json()["items"]
    restored = await client.post(f"{BASE}/events/{event['id']}/revisions/{revisions[-1]['revision']}/restore")
    assert restored.json()["title"] == "Synthetic Talk" and restored.json()["venue"] is None
