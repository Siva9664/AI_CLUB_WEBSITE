"""Parity check for the retired /api/students/achievement-files/:id route (served by the shared media route)."""

import io

from PIL import Image


def _png() -> bytes:
    output = io.BytesIO()
    Image.new("RGB", (64, 48), (40, 90, 160)).save(output, format="PNG")
    return output.getvalue()


async def test_private_achievement_image_is_served_only_to_linked_students(signed_in):
    editor, _, _ = await signed_in("content_editor")
    linked, linked_user, _ = await signed_in("student")
    other, _, _ = await signed_in("student")
    uploaded = await editor.post("/api/v1/admin/content/media", files={"file": ("award.png", _png(), "image/png")})
    assert uploaded.status_code == 201, uploaded.text
    file_id = uploaded.json()["id"]
    created = await editor.post(
        "/api/v1/admin/content/achievements",
        json={"title": "Synthetic Private Award", "visibility": "PRIVATE", "image_file_id": file_id, "students": [{"id": linked_user["id"]}]},
    )
    assert created.status_code == 201, created.text
    assert (await editor.post(f"/api/v1/admin/content/achievements/{created.json()['id']}/publish", json={})).status_code == 200
    served = await linked.get(f"/api/v1/media/{file_id}")
    assert served.status_code == 200 and served.headers["cache-control"] == "private, no-store"
    assert (await other.get(f"/api/v1/media/{file_id}")).status_code == 404
