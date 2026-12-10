"""Students are created, edited and imported without a Member ID; the register number is the visible identifier."""

import asyncio
import csv
import io

NEW = {
    "academic_roll_number": "24AM0101",
    "name": "Nila Arjun",
    "email": "nila@example.test",
    "department": "AI&ML",
    "academic_year": 1,
    "batch": "2024-2028",
    "section": "A",
}


async def _login(client, identifier, password):
    return await client.post("/api/v1/auth/login", json={"identifier": identifier, "password": password})


async def test_create_without_member_id_and_sign_in_with_register_number(signed_in, client, sql):
    admin, _, _ = await signed_in("administrator")
    created = await admin.post("/api/v1/admin/students", json=NEW)
    assert created.status_code == 201, created.text
    body = created.json()
    student = body["student"]
    assert student["academic_roll_number"] == "24AM0101"
    # The internal identifier is generated from the register number; no Member ID was asked for.
    assert sql("SELECT member_id FROM users WHERE id = %s", (student["id"],), fetch="one")[0] == "24AM0101"
    blank = await admin.post("/api/v1/admin/students", json={**NEW, "academic_roll_number": "24AM0102", "email": "b@example.test", "member_id": ""})
    assert blank.status_code == 201, blank.text
    assert (await _login(client, "24AM0101", body["temporary_password"])).status_code == 200


async def test_duplicate_register_numbers_are_rejected_not_merged(signed_in, make_user, sql):
    admin, _, _ = await signed_in("administrator")
    make_user("student", member_id="AIC-OLD9", roll_number="24AM0200")
    for register in ("24AM0200", "24am0200", "AIC-OLD9"):
        response = await admin.post("/api/v1/admin/students", json={**NEW, "academic_roll_number": register})
        assert response.status_code == 409, response.text
        assert list(response.json()["fields"]) == ["academic_roll_number"]
        assert "register number" in response.json()["error"].lower()
    assert sql("SELECT count(*) FROM users WHERE role = 'student'", fetch="one")[0] == 1


async def test_edit_without_member_id_keeps_or_follows_the_identifier(signed_in, make_user, client, sql):
    admin, _, _ = await signed_in("administrator")
    created = (await admin.post("/api/v1/admin/students", json=NEW)).json()
    student_id, password = created["student"]["id"], created["temporary_password"]
    renamed = await admin.patch(f"/api/v1/admin/students/{student_id}", json={"name": "Nila A.", "member_id": None})
    assert renamed.status_code == 200, renamed.text
    moved = await admin.patch(f"/api/v1/admin/students/{student_id}", json={"academic_roll_number": "24AM0109"})
    assert moved.status_code == 200, moved.text
    assert sql("SELECT member_id FROM users WHERE id = %s", (student_id,), fetch="one")[0] == "24AM0109"
    assert (await _login(client, "24AM0109", password)).status_code == 200

    # A student created earlier with a separate Member ID keeps it (and can still sign in with it).
    legacy, legacy_password = make_user("student", member_id="AIC-L1", roll_number="24AM0300")
    edited = await admin.patch(f"/api/v1/admin/students/{legacy['id']}", json={"academic_roll_number": "24AM0301", "section": "C"})
    assert edited.status_code == 200, edited.text
    assert sql("SELECT member_id FROM users WHERE id = %s", (legacy["id"],), fetch="one")[0] == "AIC-L1"
    assert (await _login(client, "AIC-L1", legacy_password)).status_code == 200
    taken = await admin.patch(f"/api/v1/admin/students/{legacy['id']}", json={"academic_roll_number": "24AM0109"})
    assert taken.status_code == 409


async def test_bulk_import_without_member_id_and_with_the_legacy_template(signed_in, client, sql):
    admin, _, _ = await signed_in("administrator")
    template = await admin.get("/api/v1/admin/students/import/template", params={"format": "csv"})
    assert "Member ID" not in template.content.decode("utf-8-sig")
    current = (
        b"Student Name,Register Number,Email ID,Department,Academic Year,Batch,Section,Group\n"
        b"Ravi,24AM0401,ravi@example.test,CSE,2,2024-2028,A,\n"
        b"Sara,24AM0402,sara@example.test,CSE,2,2024-2028,B,\n"
    )
    committed = await admin.post(
        "/api/v1/admin/students/import/commit", files={"file": ("s.csv", current, "text/csv")}, data={"response_format": "json"}
    )
    assert committed.status_code == 201, committed.text
    credentials = committed.json()["credentials"]
    assert sorted(c["academic_roll_number"] for c in credentials) == ["24AM0401", "24AM0402"]
    assert sql("SELECT member_id FROM users WHERE email = 'ravi@example.test'", fetch="one")[0] == "24AM0401"
    ravi = next(c for c in credentials if c["academic_roll_number"] == "24AM0401")
    assert (await _login(client, "24AM0401", ravi["temporary_password"])).status_code == 200

    legacy = (
        b"Student Name,Member ID,Register Number,Email ID,Department,Academic Year,Batch,Section,Group\n"
        b"Tara,AIC-T1,24AM0501,tara@example.test,CSE,2,,,\n"
        b"Uma,,24AM0502,uma@example.test,CSE,2,,,\n"
    )
    legacy_commit = await admin.post("/api/v1/admin/students/import/commit", files={"file": ("l.csv", legacy, "text/csv")})
    assert legacy_commit.status_code == 201, legacy_commit.text
    assert dict(sql("SELECT email, member_id FROM users WHERE email IN ('tara@example.test', 'uma@example.test')")) == {
        "tara@example.test": "AIC-T1",
        "uma@example.test": "24AM0502",
    }


async def test_import_validation_reports(signed_in, make_user):
    admin, _, _ = await signed_in("administrator")
    make_user("student", member_id="AIC-Z1", roll_number="24AM0600")
    data = (
        b"Student Name,Register Number,Email ID\n"
        b"One,24AM0601,one@example.test\n"
        b"Two,24AM0601,two@example.test\n"
        b"Three,24am0600,three@example.test\n"
        b"Four,ab,four@example.test\n"
        b"Five,24AM#05,five@example.test\n"
    )
    preview = await admin.post("/api/v1/admin/students/import/preview", files={"file": ("s.csv", data, "text/csv")})
    assert preview.status_code == 200, preview.text
    errors = {row["row"]: row["errors"] for row in preview.json()["rows"]}
    assert errors[2] == []
    assert errors[3] == ["Register Number: duplicate of row 2 in this file."]
    assert errors[4] == ["Register Number: already used by an existing account."]
    assert any(error.startswith("Register Number:") for error in errors[5])
    assert any("Register number may contain" in error for error in errors[6])
    assert preview.json()["can_commit"] is False
    rejected = await admin.post("/api/v1/admin/students/import/commit", files={"file": ("s.csv", data, "text/csv")})
    assert rejected.status_code == 422  # all-or-nothing: nothing is created while any row is invalid
    no_register = b"Student Name,Email ID\nx,y@example.test\n"
    missing = await admin.post("/api/v1/admin/students/import/preview", files={"file": ("s.csv", no_register, "text/csv")})
    assert missing.status_code == 422 and "Register Number" in missing.text


async def test_new_students_can_be_assigned_to_assessments(signed_in):
    admin, _, _ = await signed_in("administrator")
    created = (await admin.post("/api/v1/admin/students", json=NEW)).json()["student"]
    resolved = await admin.post("/api/v1/admin/assessments/eligibility/resolve", json={"identifiers": ["24am0101"]})
    assert resolved.status_code == 200, resolved.text
    assert resolved.json()["count"] == 1 and resolved.json()["students"][0]["student_id"] == created["id"]
    exported = await admin.get("/api/v1/admin/students/export", params={"format": "csv"})
    header = next(csv.reader(io.StringIO(exported.content.decode("utf-8-sig"))))
    assert "Member ID" not in header and header[0] == "Register Number"


async def test_concurrent_creates_with_one_register_number_make_one_student(signed_in, sql):
    """Two administrators adding the same register number at once: the unique indexes let exactly one through."""
    admin, _, _ = await signed_in("administrator")
    other, _, _ = await signed_in("administrator")
    first, second = await asyncio.gather(
        admin.post("/api/v1/admin/students", json={**NEW, "academic_roll_number": "24AM0300", "email": "one@example.test"}),
        other.post("/api/v1/admin/students", json={**NEW, "academic_roll_number": "24am0300", "email": "two@example.test"}),
    )
    assert sorted([first.status_code, second.status_code]) == [201, 409], (first.text, second.text)
    count = sql(
        "SELECT count(*) FROM users u JOIN student_profiles p ON p.user_id = u.id WHERE lower(p.academic_roll_number) = '24am0300'",
        fetch="one",
    )[0]
    assert count == 1
