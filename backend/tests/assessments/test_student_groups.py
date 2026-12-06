"""Student groups used for assessment eligibility: create, read, update, delete and permissions."""

GROUPS = "/api/v1/admin/student-groups"


async def test_group_lifecycle_with_identifiers(signed_in, make_user):
    admin, _ = await signed_in("super_admin")
    first, _ = make_user("student", member_id="STU-GRP-1", roll_number="22GRP001")
    second, _ = make_user("student", member_id="STU-GRP-2")

    created = await admin.post(GROUPS, json={"name": "  Alpha  ", "batch": "2024-2028", "identifiers": ["STU-GRP-1", "22GRP001"]})
    assert created.status_code == 201, created.text
    group = created.json()
    assert group["name"] == "Alpha" and group["member_count"] == 1 and group["student_ids"] == [first["id"]]

    assert (await admin.post(GROUPS, json={"name": "Alpha"})).status_code == 409
    listed = (await admin.get(GROUPS)).json()
    assert listed["total"] == 1 and listed["items"][0]["id"] == group["id"]
    assert (await admin.get(f"{GROUPS}/{group['id']}")).json()["batch"] == "2024-2028"

    updated = await admin.put(f"{GROUPS}/{group['id']}", json={"name": "Alpha team", "student_ids": [first["id"], second["id"]]})
    assert updated.status_code == 200, updated.text
    assert updated.json()["member_count"] == 2 and updated.json()["name"] == "Alpha team"

    emptied = await admin.put(f"{GROUPS}/{group['id']}", json={"name": "Alpha team"})
    assert emptied.json()["member_count"] == 0

    assert (await admin.delete(f"{GROUPS}/{group['id']}")).status_code == 204
    assert (await admin.get(f"{GROUPS}/{group['id']}")).status_code == 404
    assert (await admin.delete(f"{GROUPS}/{group['id']}")).status_code == 404
    assert (await admin.put(f"{GROUPS}/{group['id']}", json={"name": "Gone"})).status_code == 404


async def test_unknown_members_and_duplicate_rename_are_refused(signed_in):
    admin, _ = await signed_in("super_admin")
    unknown = await admin.post(GROUPS, json={"name": "Beta", "identifiers": ["NO-SUCH-STUDENT"]})
    assert unknown.status_code == 422 and unknown.json()["code"] == "VALIDATION_ERROR"
    beta = (await admin.post(GROUPS, json={"name": "Beta"})).json()
    gamma = (await admin.post(GROUPS, json={"name": "Gamma"})).json()
    clash = await admin.put(f"{GROUPS}/{gamma['id']}", json={"name": beta["name"]})
    assert clash.status_code == 409 and clash.json()["code"] == "DUPLICATE_GROUP"
    assert (await admin.post(GROUPS, json={"name": ""})).status_code == 422
    assert (await admin.post(GROUPS, json={"name": "Delta", "unexpected": True})).status_code == 422


async def test_students_cannot_read_or_manage_groups(signed_in):
    student, _ = await signed_in("student")
    assert (await student.get(GROUPS)).status_code == 403
    assert (await student.post(GROUPS, json={"name": "Nope"})).status_code == 403
