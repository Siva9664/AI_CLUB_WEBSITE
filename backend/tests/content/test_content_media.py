"""Media upload validation, private-by-default delivery, Range requests and the library."""

import io

from PIL import Image

from tests.content.helpers import image_bytes, mp4_bytes, upload, uploaded_image

BASE = "/api/v1/admin/content"


async def test_image_is_reencoded_and_metadata_stripped(client, editor, isolated_storage, sql):
    original = image_bytes("JPEG", exif=True)
    assert b"SyntheticCameraMaker" in original
    response = await upload(client, "../../etc/holiday photo.JPG", original, "image/png")
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["kind"] == "image" and body["mime_type"] == "image/jpeg" and body["width"] == 32 and body["height"] == 24
    assert body["original_name"] == "holiday photo.JPG" and body["is_public"] is False
    key = sql("SELECT storage_key FROM files WHERE id = %s", (body["id"],), fetch="one")[0]
    assert key.startswith("cms/") and "holiday" not in key
    stored = (isolated_storage / key).read_bytes()
    assert b"SyntheticCameraMaker" not in stored
    assert not Image.open(io.BytesIO(stored)).getexif()


async def test_rejects_spoofed_extension_and_unknown_content(client, editor):
    html = b"<!doctype html><html><script>alert(1)</script></html>"
    spoofed = await upload(client, "innocent.jpg", html, "image/jpeg")
    assert spoofed.status_code == 415
    mismatch = await upload(client, "photo.jpg", image_bytes("PNG"), "image/jpeg")
    assert mismatch.status_code == 415 and mismatch.json()["code"] == "MEDIA_TYPE_MISMATCH"
    svg = await upload(client, "logo.svg", b'<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>', "image/svg+xml")
    assert svg.status_code == 415


async def test_rejects_polyglots(client, editor):
    jpeg_with_payload = image_bytes("JPEG") + b"<script>alert(document.cookie)</script>"
    assert (await upload(client, "a.jpg", jpeg_with_payload)).status_code == 415
    png = image_bytes("PNG")
    png_with_html = png[:40] + b"<html><body>x</body></html>" + png[40:]
    assert (await upload(client, "b.png", png_with_html)).status_code == 415
    video_with_tail = mp4_bytes() + b"<script>alert(1)</script>"
    assert (await upload(client, "c.mp4", video_with_tail)).status_code == 415
    pdf_js = b"%PDF-1.4\n1 0 obj << /Type /Catalog /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >> endobj\n%%EOF\n"
    assert (await upload(client, "d.pdf", pdf_js)).status_code == 415


async def test_rejects_oversize(client, editor, monkeypatch):
    import random

    from app.core.config import settings

    monkeypatch.setattr(settings, "max_image_bytes", 4096)
    noisy = Image.frombytes("RGB", (100, 100), random.Random(7).randbytes(30000))
    buffer = io.BytesIO()
    noisy.save(buffer, "PNG")
    assert len(buffer.getvalue()) > 4096
    response = await upload(client, "big.png", buffer.getvalue())
    assert response.status_code == 413 and response.json()["code"] == "MEDIA_TOO_LARGE"
    assert (await upload(client, "small.png", image_bytes())).status_code == 201


async def test_private_media_not_served_until_published(client, editor, new_client):
    file_id = await uploaded_image(client)
    anonymous = await new_client()
    assert (await anonymous.get(f"/api/v1/media/{file_id}")).status_code == 404
    admin_view = await client.get(f"/api/v1/media/{file_id}")
    assert admin_view.status_code == 200 and admin_view.headers["cache-control"] == "private, no-store"

    member = (await client.post(f"{BASE}/team", json={"name": "Synthetic Person", "photo_file_id": file_id})).json()
    assert (await anonymous.get(f"/api/v1/media/{file_id}")).status_code == 404
    await client.post(f"{BASE}/team/{member['id']}/publish", json={})
    served = await anonymous.get(f"/api/v1/media/{file_id}")
    assert served.status_code == 200
    assert served.headers["content-type"] == "image/png"
    assert served.headers["x-content-type-options"] == "nosniff"
    assert served.headers["content-disposition"].startswith("inline;")
    assert served.headers["cache-control"].startswith("public, max-age=")
    assert "sandbox" in served.headers["content-security-policy"]
    home = (await anonymous.get("/api/v1/public/home")).json()
    assert home["team"][0]["photo_url"] == f"/api/v1/media/{file_id}"

    await client.post(f"{BASE}/team/{member['id']}/unpublish")
    assert (await anonymous.get(f"/api/v1/media/{file_id}")).status_code == 404
    assert (await anonymous.get("/api/v1/media/..%2F..%2Fetc%2Fpasswd")).status_code == 404


async def test_video_range_requests(client, editor, new_client):
    data = mp4_bytes(8192)
    response = await upload(client, "clip.mp4", data, "video/mp4")
    assert response.status_code == 201, response.text
    file_id = response.json()["id"]
    item = (await client.post(f"{BASE}/gallery-items", json={"title": "Synthetic video", "alt_text": "Synthetic video",
                                                              "media_type": "video", "file_id": file_id, "visibility": "PUBLIC"})).json()
    await client.post(f"{BASE}/gallery-items/{item['id']}/publish", json={})
    anonymous = await new_client()
    partial = await anonymous.get(f"/api/v1/media/{file_id}", headers={"Range": "bytes=0-99"})
    assert partial.status_code == 206
    assert partial.headers["content-range"] == f"bytes 0-99/{len(data)}"
    assert partial.content == data[:100]
    assert partial.headers["content-type"] == "video/mp4"
    tail = await anonymous.get(f"/api/v1/media/{file_id}", headers={"Range": "bytes=-16"})
    assert tail.status_code == 206 and tail.content == data[-16:]


async def test_student_can_read_students_only_media(client, editor, make_user, new_client):
    file_id = await uploaded_image(client)
    item = (await client.post(f"{BASE}/gallery-items", json={"title": "Synthetic portal photo", "alt_text": "x", "file_id": file_id,
                                                             "visibility": "STUDENTS_ONLY"})).json()
    await client.post(f"{BASE}/gallery-items/{item['id']}/publish", json={})
    anonymous = await new_client()
    assert (await anonymous.get(f"/api/v1/media/{file_id}")).status_code == 404
    student, password = make_user("student")
    portal = await new_client()
    await portal.login(student["member_id"], password)
    served = await portal.get(f"/api/v1/media/{file_id}")
    assert served.status_code == 200 and served.headers["cache-control"] == "private, no-store"


async def test_library_listing_usage_and_delete(client, editor, make_user, new_client, sql):
    file_id = await uploaded_image(client)
    unused = await uploaded_image(client, "spare.png")
    await client.post(f"{BASE}/projects", json={"title": "Synthetic", "image_file_id": file_id})
    listing = (await client.get(f"{BASE}/media?kind=image")).json()
    assert listing["total"] == 2
    refs = {item["id"]: item["reference_count"] for item in listing["items"]}
    assert refs == {file_id: 1, unused: 0}
    assert (await client.get(f"{BASE}/media?unused=true")).json()["total"] == 1
    usage = (await client.get(f"{BASE}/media/usage")).json()
    assert usage["file_count"] == 2 and usage["total_bytes"] > 0 and usage["limits"]["video"] == 200 * 1024 * 1024
    assert (await client.delete(f"{BASE}/media/{file_id}")).status_code == 409
    assert (await client.delete(f"{BASE}/media/{unused}")).status_code == 204
    assert sql("SELECT count(*) FROM files WHERE id = %s", (unused,), fetch="one")[0] == 0

    student, password = make_user("student")
    portal = await new_client()
    await portal.login(student["member_id"], password)
    assert (await upload(portal, "x.png", image_bytes())).status_code == 403
    narrow = await new_client()
    events_only, password = make_user("content_editor", permissions=["content:events"])
    await narrow.login(events_only["member_id"], password)
    assert (await upload(narrow, "x.png", image_bytes())).status_code == 201
    assert (await narrow.delete(f"{BASE}/media/{file_id}")).status_code == 403


async def test_documents(client, editor):
    import zipfile

    pdf = b"%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n"
    assert (await upload(client, "certificate.pdf", pdf)).json()["kind"] == "document"
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("[Content_Types].xml", "<Types/>")
        archive.writestr("word/document.xml", "<document/>")
        archive.writestr("word/vbaProject.bin", b"macro")
    assert (await upload(client, "macro.docx", buffer.getvalue())).status_code == 415
