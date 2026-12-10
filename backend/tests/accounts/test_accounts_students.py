import csv
import io

from openpyxl import load_workbook

STUDENT = {
    "member_id": "AIC-2024-001",
    "academic_roll_number": "714024104001",
    "name": "Kavya Raman",
    "email": "kavya@example.test",
    "department": "AI&DS",
    "academic_year": 2,
    "batch": "2024-2028",
    "section": "A",
    "group": "Vision",
}


async def test_create_student_returns_temporary_password_once(signed_in, sql, client):
    admin, actor, _ = await signed_in("administrator")
    response = await admin.post("/api/v1/admin/students", json=STUDENT)
    assert response.status_code == 201, response.text
    body = response.json()
    student = body["student"]
    assert student["academic_roll_number"] == "714024104001" and student["group"] == "Vision" and student["batch"] == "2024-2028"
    assert student["must_change_password"] is True and len(body["temporary_password"]) >= 12
    assert sql("SELECT role, role_key, permissions FROM users WHERE id = %s", (student["id"],), fetch="one") == ("student", "student", [])
    again = await admin.get(f"/api/v1/admin/students/{student['id']}")
    assert "temporary_password" not in again.text
    login = await client.post("/api/v1/auth/login", json={"identifier": "714024104001", "password": body["temporary_password"]})
    assert login.status_code == 200 and login.json()["redirect"] == "/change-password"
    assert ("student.created", actor["id"]) in sql("SELECT action, actor_id FROM activity_logs")


async def test_unique_member_id_and_register_number_case_insensitive(signed_in, make_user):
    admin, _, _ = await signed_in("administrator")
    make_user("student", member_id="AIC-X1", roll_number="REG-ABC1")
    for change, field in (
        ({"member_id": "aic-x1"}, "member_id"),
        ({"academic_roll_number": "reg-abc1"}, "academic_roll_number"),
        ({"academic_roll_number": "AIC-X1"}, "academic_roll_number"),
        ({"member_id": "REG-ABC1"}, "member_id"),
    ):
        response = await admin.post("/api/v1/admin/students", json={**STUDENT, **change})
        assert response.status_code == 409, (change, response.text)
        assert field in response.json()["fields"]


async def test_student_validation(signed_in):
    admin, _, _ = await signed_in("administrator")
    for change in ({"email": "not-an-email"}, {"member_id": "has space"}, {"academic_year": 9}, {"academic_roll_number": ""}, {"unknown": 1}):
        assert (await admin.post("/api/v1/admin/students", json={**STUDENT, **change})).status_code == 422, change


async def test_list_filters_and_pagination(signed_in, make_user):
    admin, _, _ = await signed_in("administrator")
    for index in range(6):
        make_user(
            "student",
            member_id=f"S-{index}",
            name=f"Student {index}",
            department="CSE" if index % 2 else "AI&DS",
            academic_year=1 + index % 3,
            section="B" if index < 3 else "C",
            roll_number=f"R-{index:03d}",
        )
    make_user("student", member_id="S-SUSP", status="suspended", department="CSE")
    listing = (await admin.get("/api/v1/admin/students", params={"page_size": 4})).json()
    assert listing["total"] == 7 and len(listing["items"]) == 4
    second = (await admin.get("/api/v1/admin/students", params={"page_size": 4, "page": 2})).json()
    assert len(second["items"]) == 3
    cse = (await admin.get("/api/v1/admin/students", params={"department": "cse", "status": "active"})).json()
    assert {item["member_id"] for item in cse["items"]} == {"S-1", "S-3", "S-5"}
    year_section = (await admin.get("/api/v1/admin/students", params={"academic_year": 1, "section": "C"})).json()
    assert [item["member_id"] for item in year_section["items"]] == ["S-3"]
    by_roll = (await admin.get("/api/v1/admin/students", params={"q": "r-004"})).json()
    assert [item["member_id"] for item in by_roll["items"]] == ["S-4"]
    facets = (await admin.get("/api/v1/admin/students/facets")).json()
    assert {item["value"] for item in facets["department"]} == {"AI&DS", "CSE"}


async def test_update_suspend_reset_and_delete_student(signed_in, sql, client):
    admin, _, _ = await signed_in("administrator")
    student_client, student, old = await signed_in("student", member_id="AIC-U1", roll_number="RU-0001")
    updated = await admin.patch(
        f"/api/v1/admin/students/{student['id']}",
        json={"department": "CSE", "academic_year": 3, "group": "Robotics", "academic_roll_number": "RU-0002"},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["student"]["group"] == "Robotics" and updated.json()["student"]["academic_roll_number"] == "RU-0002"
    assert (await admin.post(f"/api/v1/admin/students/{student['id']}/suspend")).json()["student"]["status"] == "suspended"
    assert (await student_client.get("/api/v1/auth/me")).status_code == 401
    assert (await admin.post(f"/api/v1/admin/students/{student['id']}/reactivate")).json()["student"]["status"] == "active"
    reset = (await admin.post(f"/api/v1/admin/students/{student['id']}/reset-password")).json()
    assert reset["must_change_password"] is True and len(reset["temporary_password"]) >= 12
    assert (await client.post("/api/v1/auth/login", json={"identifier": "RU-0002", "password": old})).status_code == 401
    assert (await admin.delete(f"/api/v1/admin/students/{student['id']}")).status_code == 204
    assert sql("SELECT count(*) FROM users WHERE id = %s", (student["id"],), fetch="one")[0] == 0


async def test_delete_blocked_when_student_has_history(signed_in, make_user, sql):
    admin, actor, _ = await signed_in("administrator")
    student, _ = make_user("student", member_id="AIC-HIST")
    sql("""INSERT INTO achievements (id, title, status) VALUES ('11111111-1111-4111-8111-111111111111', 'Hackathon', 'published')""")
    sql("INSERT INTO achievement_students (achievement_id, student_id) VALUES ('11111111-1111-4111-8111-111111111111', %s)", (student["id"],))
    response = await admin.delete(f"/api/v1/admin/students/{student['id']}")
    assert response.status_code == 409 and response.json()["code"] == "ACCOUNT_HAS_HISTORY"


async def test_student_endpoints_cannot_touch_staff(signed_in, make_user):
    admin, _, _ = await signed_in("administrator")
    staff_user, _ = make_user("evaluator")
    assert (await admin.get(f"/api/v1/admin/students/{staff_user['id']}")).status_code == 404
    assert (await admin.post(f"/api/v1/admin/students/{staff_user['id']}/reset-password")).status_code == 404


async def test_export_csv_and_xlsx_neutralise_formulas(signed_in, make_user):
    admin, _, _ = await signed_in("administrator")
    make_user("student", member_id="AIC-E1", name='=HYPERLINK("x")', roll_number="714000000001", department="CSE")
    make_user("student", member_id="AIC-E2", name="Plain Name", roll_number="714000000002", department="ECE")
    response = await admin.get("/api/v1/admin/students/export", params={"format": "csv", "department": "CSE"})
    assert response.status_code == 200 and response.headers["content-type"].startswith("text/csv")
    assert "attachment" in response.headers["content-disposition"]
    records = list(csv.reader(io.StringIO(response.content.decode("utf-8-sig"))))
    assert records[0][:3] == ["Register Number", "Student Name", "Email ID"] and "Member ID" not in records[0]
    assert len(records) == 2 and records[1][0] == "714000000001" and records[1][1].startswith("'=")
    xlsx = await admin.get("/api/v1/admin/students/export", params={"format": "xlsx"})
    sheet = load_workbook(io.BytesIO(xlsx.content)).active
    values = [row for row in sheet.iter_rows(values_only=True)]
    assert len(values) == 3 and values[1][0] == "714000000001"


async def test_student_management_requires_permission(signed_in, make_user):
    student, _ = make_user("student")
    for role in ("content_editor", "community_moderator", "evaluator"):
        api, _, _ = await signed_in(role)
        assert (await api.get("/api/v1/admin/students")).status_code == 403
        assert (await api.post(f"/api/v1/admin/students/{student['id']}/reset-password")).status_code == 403
    learner, _, _ = await signed_in("student")
    assert (await learner.get("/api/v1/admin/students")).status_code == 403


async def test_bulk_status_group_and_reset(signed_in, make_user, sql, client):
    admin, actor, _ = await signed_in("administrator")
    first_client, first, _ = await signed_in("student", member_id="AIC-B1", roll_number="RB-0001")
    second, _ = make_user("student", member_id="AIC-B2", roll_number="RB-0002", status="suspended")
    staff_user, _ = make_user("evaluator")
    ids = [first["id"], second["id"]]
    missing = "00000000-0000-4000-8000-000000000000"
    deactivated = await admin.post("/api/v1/admin/students/bulk", json={"action": "deactivate", "user_ids": [*ids, staff_user["id"], missing]})
    assert deactivated.status_code == 200, deactivated.text
    body = deactivated.json()
    assert body["matched"] == 2 and body["updated"] == 2 and sorted(body["missing"]) == sorted([staff_user["id"], missing])
    assert (await first_client.get("/api/v1/auth/me")).status_code == 401
    assert sql("SELECT status FROM users WHERE id = %s", (staff_user["id"],), fetch="one")[0] == "active"
    activated = (await admin.post("/api/v1/admin/students/bulk", json={"action": "activate", "user_ids": ids})).json()
    assert activated["updated"] == 2
    assert {row[0] for row in sql("SELECT status FROM users WHERE id = ANY(%s)", (ids,))} == {"active"}
    assert (await admin.post("/api/v1/admin/students/bulk", json={"action": "assign_group", "user_ids": ids})).status_code == 422
    grouped = await admin.post("/api/v1/admin/students/bulk", json={"action": "assign_group", "user_ids": ids, "group": "Vision"})
    assert grouped.status_code == 200, grouped.text
    assert {row[0] for row in sql("SELECT team FROM student_profiles WHERE user_id = ANY(%s)", (ids,))} == {"Vision"}
    reset = await admin.post("/api/v1/admin/students/bulk", json={"action": "reset_password", "user_ids": ids})
    assert reset.status_code == 200 and reset.headers["cache-control"] == "private, no-store"
    credentials = {item["member_id"]: item["temporary_password"] for item in reset.json()["credentials"]}
    assert set(credentials) == {"AIC-B1", "AIC-B2"} and "Temporary Password" in reset.json()["credentials_csv"]
    login = await client.post("/api/v1/auth/login", json={"identifier": "RB-0002", "password": credentials["AIC-B2"]})
    assert login.json()["redirect"] == "/change-password"
    actions = {row[0] for row in sql("SELECT action FROM activity_logs WHERE actor_id = %s", (actor["id"],))}
    assert {"student.bulk_deactivate", "student.bulk_activate", "student.bulk_assign_group", "student.bulk_reset_password"} <= actions


async def test_bulk_requires_permission_and_valid_input(signed_in, make_user):
    student, _ = make_user("student")
    moderator, _, _ = await signed_in("community_moderator")
    assert (await moderator.post("/api/v1/admin/students/bulk", json={"action": "activate", "user_ids": [student["id"]]})).status_code == 403
    admin, _, _ = await signed_in("administrator")
    assert (await admin.post("/api/v1/admin/students/bulk", json={"action": "delete", "user_ids": [student["id"]]})).status_code == 422
    assert (await admin.post("/api/v1/admin/students/bulk", json={"action": "activate", "user_ids": []})).status_code == 422
