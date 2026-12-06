import io

from PIL import Image


def _png(width: int = 900, height: int = 600, color=(30, 90, 200)) -> bytes:
    output = io.BytesIO()
    Image.new("RGB", (width, height), color).save(output, format="PNG")
    return output.getvalue()


async def test_profile_read_and_editable_fields(signed_in, sql):
    api, user, _ = await signed_in("student", member_id="AIC-P1", roll_number="REG-P1", department="CSE")
    profile = (await api.get("/api/v1/me/profile")).json()["profile"]
    assert profile["identity"]["member_id"] == "AIC-P1" and profile["identity"]["academic_roll_number"] == "REG-P1"
    assert "member_id" in profile["protected_fields"] and "bio" in profile["editable_fields"]
    updated = await api.patch(
        "/api/v1/me/profile",
        json={"bio": "I build vision models.", "github_url": "https://github.com/kavya", "skills": ["Python", "python", "PyTorch"]},
    )
    assert updated.status_code == 200, updated.text
    editable = updated.json()["profile"]["editable"]
    assert editable["bio"] == "I build vision models." and editable["github_url"] == "https://github.com/kavya"
    assert sorted(skill.lower() for skill in editable["skills"]) == ["python", "pytorch"]


async def test_protected_fields_are_rejected_and_audited(signed_in, sql):
    api, user, _ = await signed_in("student", member_id="AIC-P2", department="CSE")
    for payload in (
        {"name": "Someone Else"},
        {"member_id": "AIC-HACK"},
        {"bio": "ok", "department": "ECE"},
        {"role": "admin"},
        {"permissions": ["platform:super-admin"]},
        {"academicRollNumber": "X1"},
    ):
        response = await api.patch("/api/v1/me/profile", json=payload)
        assert response.status_code == 403 and response.json()["code"] == "PROTECTED_FIELD", payload
    assert sql("SELECT name, member_id, role FROM users WHERE id = %s", (user["id"],), fetch="one")[1:] == ("AIC-P2", "student")
    assert sql("SELECT department FROM student_profiles WHERE user_id = %s", (user["id"],), fetch="one")[0] == "CSE"
    blocked = sql(
        """SELECT count(*) FROM activity_logs WHERE actor_id = %s AND action = 'profile.protected_field_rejected'
                     AND status = 'blocked'""",
        (user["id"],),
        fetch="one",
    )[0]
    assert blocked == 6


async def test_profile_url_and_shape_validation(signed_in):
    api, _, _ = await signed_in("student")
    for payload in (
        {"github_url": "http://github.com/x"},
        {"github_url": "https://evil.example/x"},
        {"linkedin_url": "https://user:pw@linkedin.com/in/x"},
        {"hackerrank_url": "javascript:alert(1)"},
        {"skills": [f"skill-{i}" for i in range(21)]},
        {"unknown": 1},
    ):
        assert (await api.patch("/api/v1/me/profile", json=payload)).status_code == 422, payload
    assert (await api.patch("/api/v1/me/profile", content=b"[1,2]", headers={"content-type": "application/json"})).status_code == 422


async def test_staff_cannot_edit_student_profile_fields(signed_in):
    api, _, _ = await signed_in("evaluator")
    assert (await api.get("/api/v1/me/profile")).status_code == 200
    assert (await api.patch("/api/v1/me/profile", json={"bio": "x"})).json()["code"] == "STUDENT_ONLY"


async def test_preferences(signed_in):
    api, _, _ = await signed_in("student")
    defaults = (await api.get("/api/v1/me/preferences")).json()["preferences"]
    assert defaults["notifications"]["email_announcements"] is True
    changed = await api.patch("/api/v1/me/preferences", json={"theme": "dark", "notifications": {"email_announcements": False}})
    assert changed.status_code == 200
    prefs = (await api.get("/api/v1/me/preferences")).json()["preferences"]
    assert prefs["theme"] == "dark" and prefs["notifications"]["email_announcements"] is False
    assert prefs["notifications"]["community_activity"] is True
    assert (await api.patch("/api/v1/me/preferences", json={"theme": "neon"})).status_code == 422


async def test_avatar_upload_read_replace_delete_and_access(signed_in, private_storage, sql):
    api, user, _ = await signed_in("student")
    other, _, _ = await signed_in("student")
    admin, _, _ = await signed_in("administrator")
    moderator, _, _ = await signed_in("community_moderator")
    assert (await api.get("/api/v1/me/avatar")).status_code == 404
    uploaded = await api.put("/api/v1/me/avatar", files={"file": ("me.png", _png(), "image/png")})
    assert uploaded.status_code == 200, uploaded.text
    image = await api.get("/api/v1/me/avatar")
    assert image.status_code == 200 and image.headers["content-type"] == "image/webp"
    assert image.headers["cache-control"] == "private, no-store"
    assert max(Image.open(io.BytesIO(image.content)).size) <= 512
    first_files = sorted(path for path in private_storage.rglob("*") if path.is_file())
    assert len(first_files) == 1
    # The avatar is served to its owner and to student administrators only.
    assert (await other.get("/api/v1/me/avatar")).status_code == 404
    assert (await admin.get(f"/api/v1/admin/students/{user['id']}/avatar")).status_code == 200
    assert (await moderator.get(f"/api/v1/admin/students/{user['id']}/avatar")).status_code == 403
    replaced = await api.put("/api/v1/me/avatar", files={"file": ("me.png", _png(color=(200, 10, 10)), "image/png")})
    assert replaced.status_code == 200
    files = [path for path in private_storage.rglob("*") if path.is_file()]
    assert len(files) == 1 and files != first_files
    assert (await api.delete("/api/v1/me/avatar")).status_code == 204
    assert not [path for path in private_storage.rglob("*") if path.is_file()]
    assert sql("SELECT avatar_file_id FROM student_profiles WHERE user_id = %s", (user["id"],), fetch="one")[0] is None


async def test_avatar_rejects_non_images(signed_in, private_storage):
    api, _, _ = await signed_in("student")
    for name, data in (
        ("x.png", b"not an image at all"),
        ("x.svg", b"<svg xmlns='http://www.w3.org/2000/svg'></svg>"),
        ("x.png", b"\x89PNG\r\n\x1a\n" + b"\x00" * 64),
    ):
        response = await api.put("/api/v1/me/avatar", files={"file": (name, data, "image/png")})
        assert response.status_code in (415, 422), (name, response.text)
    assert not [path for path in private_storage.rglob("*") if path.is_file()]


async def test_student_dashboard(signed_in):
    api, _, _ = await signed_in("student", member_id="AIC-DASH")
    admin, _, _ = await signed_in("administrator")
    await admin.post("/api/v1/admin/notifications", json={"title": "Welcome aboard", "body": "Hello.", "audience": {"scope": "all_students"}})
    body = (await api.get("/api/v1/student/dashboard")).json()
    assert body["profile"]["member_id"] == "AIC-DASH" and body["profile"]["completion_percent"] == 0
    assert body["notifications"]["unread"] == 1 and body["community"]["my_posts"] == 0
    assert (await admin.get("/api/v1/student/dashboard")).status_code == 403
