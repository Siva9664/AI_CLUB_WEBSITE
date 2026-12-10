import csv
import hashlib
import io

from openpyxl import Workbook

HEADER = "Student Name,Member ID,Register Number,Email ID,Department,Academic Year,Batch,Section,Group\n"


def _csv(*rows: str) -> bytes:
    return (HEADER + "\n".join(rows) + "\n").encode("utf-8")


def _xlsx(rows: list[list]) -> bytes:
    book = Workbook()
    sheet = book.active
    for row in rows:
        sheet.append(row)
    output = io.BytesIO()
    book.save(output)
    return output.getvalue()


async def _preview(api, data: bytes, name: str = "students.csv"):
    return await api.post("/api/v1/admin/students/import/preview", files={"file": (name, data, "text/csv")})


async def test_preview_reports_row_errors_and_duplicates(signed_in, make_user):
    admin, _, _ = await signed_in("administrator")
    make_user("student", member_id="AIC-OLD", email="old@example.test", roll_number="REG-OLD")
    data = _csv(
        "Arun Kumar,AIC-100,REG-100,arun@example.test,CSE,2,2024-2028,A,Vision",
        "Bala,AIC-101,REG-100,bala@example.test,CSE,2,2024-2028,A,",
        "Chitra,aic-old,REG-102,chitra@example.test,CSE,2,2024-2028,A,",
        "Deepa,AIC-103,REG-103,OLD@example.test,CSE,2,2024-2028,A,",
        "Elan,AIC-104,REG-104,not-an-email,CSE,9,2024-2028,A,",
        ",,,,,,,,",
        "Farah,AIC-105,REG-105,,CSE,1,2024-2028,B,",
    )
    response = await _preview(admin, data)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["total_rows"] == 6 and body["valid_count"] == 1 and body["can_commit"] is False
    assert body["file_sha256"] == hashlib.sha256(data).hexdigest()
    errors = {row["row"]: " ".join(row["errors"]) for row in body["rows"]}
    assert errors[2] == ""
    assert "duplicate of row 2" in errors[3]
    assert "Member ID: already used" in errors[4]
    assert "Email ID: already used" in errors[5]
    assert "Email ID" in errors[6] and "Academic Year" in errors[6]
    assert "Email ID: required" in errors[8]


async def test_preview_rejects_bad_files(signed_in):
    admin, _, _ = await signed_in("administrator")
    assert (await _preview(admin, b"Name,Email\nx,y\n")).json()["code"] == "IMPORT_FILE_INVALID"
    assert (await _preview(admin, b"hello", "students.txt")).status_code == 422
    assert (await _preview(admin, b"Student Name,Member ID,Member ID,Email ID\n", "s.csv")).status_code == 422
    too_many = _csv(*[f"Name {i},M-{i:04d},R-{i:04d},s{i}@example.test,CSE,1,,," for i in range(501)])
    assert (await _preview(admin, too_many)).status_code == 422
    assert (await _preview(admin, b"x" * (2 * 1024 * 1024 + 10))).status_code == 413


async def test_xlsx_preview_rejects_formulas_and_accepts_numbers(signed_in):
    admin, _, _ = await signed_in("administrator")
    data = _xlsx(
        [
            ["Student Name", "Register Number", "Email ID", "Academic Year"],
            ["Gita", 714024104010, "gita@example.test", 2],
            ["Hari", "=1+1", "hari@example.test", 2],
            ["Indu", 7140.5, "indu@example.test", 1],
        ]
    )
    response = await admin.post(
        "/api/v1/admin/students/import/preview",
        files={"file": ("students.xlsx", data, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert response.status_code == 200, response.text
    rows = {row["row"]: row for row in response.json()["rows"]}
    assert rows[2]["errors"] == [] and rows[2]["member_id"] == "714024104010" and rows[2]["academic_roll_number"] == "714024104010"
    assert "formulas" in rows[3]["errors"][0]
    assert "text format" in rows[4]["errors"][0]


async def test_commit_is_atomic_and_returns_credentials_once(signed_in, sql, client):
    admin, actor, _ = await signed_in("administrator")
    data = _csv(
        "Arun Kumar,AIC-200,REG-200,arun@example.test,CSE,2,2024-2028,A,Vision", "Bala Murugan,AIC-201,REG-201,bala@example.test,ECE,3,2023-2027,B,"
    )
    digest = hashlib.sha256(data).hexdigest()
    mismatch = await admin.post(
        "/api/v1/admin/students/import/commit", files={"file": ("s.csv", data, "text/csv")}, data={"expected_sha256": "0" * 64}
    )
    assert mismatch.status_code == 409
    response = await admin.post(
        "/api/v1/admin/students/import/commit", files={"file": ("s.csv", data, "text/csv")}, data={"expected_sha256": digest, "send_email": "true"}
    )
    assert response.status_code == 201, response.text
    assert response.headers["cache-control"] == "private, no-store"
    body = response.json()
    assert body["created"] == 2 and body["emails_queued"] == 2
    credentials = {item["member_id"]: item["temporary_password"] for item in body["credentials"]}
    assert all(len(password) >= 12 for password in credentials.values())
    exported = list(csv.reader(io.StringIO(body["credentials_csv"])))
    assert exported[0][-1] == "Temporary Password" and len(exported) == 3
    stored = sql("""SELECT u.member_id, u.must_change_password, p.academic_roll_number, p.batch, p.team FROM users u
                    JOIN student_profiles p ON p.user_id = u.id WHERE u.member_id LIKE 'AIC-2%%' ORDER BY 1""")
    assert stored == [("AIC-200", True, "REG-200", "2024-2028", "Vision"), ("AIC-201", True, "REG-201", "2023-2027", "")]
    assert sql("SELECT count(*) FROM email_outbox WHERE template_key = 'account.created'", fetch="one")[0] == 2
    bodies = " ".join(row[0] for row in sql("SELECT body_text FROM email_outbox"))
    assert all(password not in bodies for password in credentials.values())
    login = await client.post("/api/v1/auth/login", json={"identifier": "REG-201", "password": credentials["AIC-201"]})
    assert login.json()["redirect"] == "/change-password"
    assert ("student.import_committed", actor["id"]) in sql("SELECT action, actor_id FROM activity_logs")
    # Re-running the same file is rejected row by row and creates nothing.
    again = await admin.post("/api/v1/admin/students/import/commit", files={"file": ("s.csv", data, "text/csv")})
    assert again.status_code == 422 and again.json()["code"] == "IMPORT_ROWS_INVALID"
    assert sql("SELECT count(*) FROM users WHERE role = 'student'", fetch="one")[0] == 2


async def test_commit_with_any_invalid_row_creates_nothing(signed_in, sql):
    admin, _, _ = await signed_in("administrator")
    data = _csv("Arun Kumar,AIC-300,REG-300,arun@example.test,CSE,2,,,", "Bad Row,AIC-301,REG-301,bad,CSE,2,,,")
    response = await admin.post("/api/v1/admin/students/import/commit", files={"file": ("s.csv", data, "text/csv")})
    assert response.status_code == 422
    assert [row["row"] for row in response.json()["rows"]] == [3]
    assert sql("SELECT count(*) FROM users WHERE role = 'student'", fetch="one")[0] == 0


async def test_commit_csv_download(signed_in):
    admin, _, _ = await signed_in("administrator")
    data = _csv("Arun Kumar,AIC-400,REG-400,arun@example.test,CSE,2,,,")
    response = await admin.post("/api/v1/admin/students/import/commit", files={"file": ("s.csv", data, "text/csv")}, data={"response_format": "csv"})
    assert response.status_code == 200 and response.headers["content-type"].startswith("text/csv")
    records = list(csv.reader(io.StringIO(response.content.decode("utf-8-sig"))))
    assert records[0] == ["Register Number", "Student Name", "Email ID", "Temporary Password"]
    assert records[1][0] == "REG-400" and len(records[1][3]) >= 12


async def test_template_download_and_import_rate_limit(signed_in):
    admin, _, _ = await signed_in("administrator")
    template = await admin.get("/api/v1/admin/students/import/template", params={"format": "csv"})
    assert template.content.decode("utf-8-sig").startswith("Student Name,Register Number,Email ID,Department")
    data = _csv("Arun Kumar,AIC-500,REG-500,bad,CSE,2,,,")
    codes = [(await admin.post("/api/v1/admin/students/import/commit", files={"file": ("s.csv", data, "text/csv")})).status_code for _ in range(11)]
    assert codes[:10] == [422] * 10 and codes[10] == 429
