"""Controlled user recovery: preview classification, apply with re-validation, and safety rules."""

import csv
import io
import uuid

import httpx
import pytest
from fastapi import HTTPException

from app.services.sheets import export, recovery

BASE = "/api/v1/admin/backups/recovery"
HEADER = export.COLUMNS


def _current(sql) -> list[dict[str, str]]:
    return [{k: export._cell(v) for k, v in zip(HEADER, row[:len(HEADER)], strict=True)} for row in sql(export.EXPORT_SQL)]


def _row(**fields) -> dict[str, str]:
    base = {c: "" for c in HEADER}
    base.update({"user_id": str(uuid.uuid4()), "role": "student", "status": "active", "department": "AI&DS",
                 "academic_year": "2", "batch": "2024-2028", "section": "A"}, **fields)
    return base


def _csv(rows: list[dict[str, str]], extra: dict[str, str] | None = None) -> bytes:
    out = io.StringIO()
    names = HEADER + list(extra or {})
    writer = csv.DictWriter(out, fieldnames=names, extrasaction="ignore")
    writer.writeheader()
    for row in rows:
        writer.writerow({**row, **(extra or {})})
    return out.getvalue().encode()


async def _preview(api, rows, **kwargs):
    return await api.post(f"{BASE}/preview", files={"file": ("members.csv", _csv(rows, **kwargs), "text/csv")})


def _by_row(body: dict) -> dict[int, dict]:
    return {r["row"]: r for r in body["rows"]}


async def test_preview_classifies_every_action(signed_in, make_user, sql):
    root, _, _ = await signed_in("super_admin")
    a, _ = make_user("student", member_id="STU-A", name="Asha", email="a@example.test")
    b, _ = make_user("student", member_id="STU-B", name="Bala", email="b@example.test")
    existing = {r["member_id"]: r for r in _current(sql)}
    dup = str(uuid.uuid4())
    rows = [
        _row(member_id="STU-NEW", name="New Person", email="new@example.test"),                       # 2 create
        {**existing["STU-A"], "name": "Asha Renamed", "batch": "2025-2029"},                          # 3 update
        existing["STU-B"],                                                                            # 4 unchanged
        _row(member_id="STU-X1", name="Mail clash", email="B@Example.test"),                          # 5 email used by another user
        _row(member_id="STU-DUP", name="Dup one", email="d1@example.test"),                           # 6 in-file duplicate
        _row(member_id="stu-dup", name="Dup two", email="d2@example.test"),                           # 7 in-file duplicate
        _row(member_id="STU-A", name="Steals member id"),                                             # 8 member id of another user
        _row(user_id="not-a-uuid", member_id="STU-BAD1", name="x"),                                   # 9 invalid
        _row(member_id="STU-BAD2", name="Super", role="super_admin", email="s@example.test"),         # 10 invalid
        _row(member_id="STU-BAD3", name="Bad status", status="deleted"),                              # 11 invalid
        _row(member_id="STU-BAD4", name="Bad email", email="nope"),                                   # 12 invalid
        _row(member_id="STU-BAD5", name=""),                                                          # 13 invalid
        _row(user_id=dup, member_id="STU-SAME", name="Same id twice"),                                # 14 conflict (user_id twice)
        _row(user_id=dup, member_id="STU-SAME2", name="Same id twice"),                               # 15 conflict
        _row(member_id="STU-REG", name="Reg clash", register_number="REG-1234"),                      # 16 create
        _row(member_id="STU-REG2", name="Reg clash 2", register_number="reg-1234"),                   # 17 register duplicate in file
    ]
    response = await _preview(root, rows)
    assert response.status_code == 200, response.text
    body = response.json()
    by = _by_row(body)
    assert by[2]["action"] == "create" and by[2]["problems"] == []
    assert by[3]["action"] == "update" and by[3]["changes"] == {"name": ["Asha", "Asha Renamed"], "batch": ["2024-2028", "2025-2029"]}
    assert by[3]["user_id"] == a["id"]
    assert by[4]["action"] == "unchanged" and by[4]["user_id"] == b["id"] and by[4]["changes"] == {}
    assert by[5]["action"] == "conflict" and any("email" in p for p in by[5]["problems"])
    assert by[6]["action"] == by[7]["action"] == "conflict" and any("more than one user" in p for p in by[6]["problems"])
    assert by[8]["action"] == "conflict"
    assert all(by[n]["action"] == "invalid" and by[n]["problems"] for n in (9, 10, 11, 12, 13))
    assert any("super_admin" in p for p in by[10]["problems"])
    assert by[14]["action"] == by[15]["action"] == "conflict"
    assert by[16]["action"] == "conflict" and by[17]["action"] == "conflict"  # same register number twice
    assert body["summary"] == {"total": 16, "create": 1, "update": 1, "unchanged": 1, "conflict": 8, "invalid": 5}
    assert set(by[2]) == {"row", "user_id", "member_id", "name", "action", "changes", "problems"}
    stored = sql("SELECT created_by, source, expires_at > NOW() + INTERVAL '29 minutes' FROM user_recovery_previews WHERE id = %s",
                 (body["preview_id"],), fetch="one")
    assert stored[1] == "file" and stored[2] is True
    assert sql("SELECT COUNT(*) FROM activity_logs WHERE action = 'recovery.preview'", fetch="one")[0] == 1


async def test_preview_ignores_credential_columns_and_accepts_xlsx(signed_in, sql):
    root, _, _ = await signed_in("super_admin")
    row = _row(member_id="STU-NEW", name="New Person", email="n@example.test")
    response = await _preview(root, [row], extra={"password_hash": "scrypt:abc", "temporary_password": "Secret-1"})
    assert response.status_code == 200 and "scrypt" not in response.text and "Secret-1" not in response.text
    stored = sql("SELECT rows::text FROM user_recovery_previews", fetch="one")[0]
    assert "scrypt" not in stored and "Secret-1" not in stored

    from openpyxl import Workbook

    book = Workbook()
    book.active.append(HEADER)
    book.active.append([row[c] for c in HEADER])
    buffer = io.BytesIO()
    book.save(buffer)
    response = await root.post(f"{BASE}/preview", files={"file": ("members.xlsx", buffer.getvalue(), "application/octet-stream")})
    assert response.status_code == 200 and response.json()["summary"]["create"] == 1
    assert (await root.post(f"{BASE}/preview", files={"file": ("x.csv", b"foo,bar\n1,2\n", "text/csv")})).status_code == 400


async def test_preview_from_live_sheet(signed_in, google, configured):
    root, _, _ = await signed_in("super_admin")
    row = _row(member_id="STU-NEW", name="New Person")
    google.values = [HEADER, [row[c] for c in HEADER]]
    response = await root.post(f"{BASE}/preview", json={"source": "sheet"})
    assert response.status_code == 200, response.text
    assert response.json()["summary"]["create"] == 1
    assert any(c["method"] == "GET" for c in google.calls)
    assert (await root.post(f"{BASE}/preview", json={"source": "other"})).status_code == 400


async def test_preview_from_sheet_requires_configuration(signed_in, monkeypatch):
    for name in ("GOOGLE_SHEETS_ENABLED", "GOOGLE_SHEETS_SPREADSHEET_ID", "GOOGLE_SERVICE_ACCOUNT_FILE"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("ENV_FILE", "/nonexistent")
    root, _, _ = await signed_in("super_admin")
    assert (await root.post(f"{BASE}/preview", json={"source": "sheet"})).status_code == 400


async def test_apply_creates_updates_and_never_touches_existing_passwords(signed_in, make_user, sql, client):
    root, admin, _ = await signed_in("super_admin")
    a, _ = make_user("student", member_id="STU-A", name="Asha", email="a@example.test")
    old_hash = sql("SELECT password_hash FROM users WHERE id = %s", (a["id"],), fetch="one")[0]
    existing = {r["member_id"]: r for r in _current(sql)}
    new_id = str(uuid.uuid4())
    staff_id = str(uuid.uuid4())
    rows = [
        _row(user_id=new_id, member_id="STU-REC", name="Recovered", email="rec@example.test", register_number="REG-7001"),
        {**existing["STU-A"], "name": "Asha Updated", "status": "suspended", "role": "student"},
        _row(user_id=staff_id, member_id="ADM-REC", name="Staff Back", email="staff@example.test", role="administrator"),
    ]
    preview = (await _preview(root, rows)).json()
    assert preview["summary"]["create"] == 1 and preview["summary"]["update"] == 1 and preview["summary"]["invalid"] == 1
    staff_row = next(r for r in preview["rows"] if r["member_id"] == "ADM-REC")
    assert staff_row["action"] == "invalid" and any("not recovered automatically" in p for p in staff_row["problems"])
    other = str(uuid.uuid4())
    response = await root.post(
        f"{BASE}/apply",
        json={"preview_id": preview["preview_id"], "user_ids": [new_id, a["id"], staff_id, other], "confirm": True},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["created"], body["updated"]) == (1, 1)
    skipped = {item["user_id"]: item["reason"] for item in body["skipped"]}
    assert set(skipped) == {other, staff_id} and skipped[other] == "not part of this preview"
    creds = {c["member_id"]: c["temporary_password"] for c in body["credentials"]}
    assert set(creds) == {"STU-REC"} and all(len(p) >= 12 for p in creds.values())
    assert response.headers["cache-control"] == "no-store"

    recovered = sql("SELECT id, role, role_key, must_change_password, status FROM users WHERE member_id = 'STU-REC'", fetch="one")
    assert recovered == (new_id, "student", "student", True, "active")
    assert sql("SELECT academic_roll_number, batch FROM student_profiles WHERE user_id = %s", (new_id,), fetch="one") == ("REG-7001", "2024-2028")
    assert sql("SELECT count(*) FROM users WHERE id = %s", (staff_id,), fetch="one")[0] == 0  # admin rows are never applied
    assert sql("SELECT name, status FROM users WHERE id = %s", (a["id"],), fetch="one") == ("Asha Updated", "suspended")
    assert sql("SELECT password_hash FROM users WHERE id = %s", (a["id"],), fetch="one")[0] == old_hash

    await client.login("STU-REC", creds["STU-REC"])  # the temporary password works once and forces a change
    dump = str(sql("SELECT details::text FROM activity_logs"))
    assert not any(p in dump for p in creds.values())
    stored = str(sql("SELECT rows::text, summary::text FROM user_recovery_previews"))
    assert not any(p in stored for p in creds.values())
    actions = {r[0] for r in sql("SELECT action FROM activity_logs")}
    assert {"recovery.preview", "recovery.applied", "recovery.user_created", "recovery.user_updated"} <= actions

    again = (await root.post(f"{BASE}/apply", json={"preview_id": preview["preview_id"], "user_ids": [new_id, a["id"]], "confirm": True})).json()
    assert again["created"] == again["updated"] == 0 and again["credentials"] == []
    assert len(again["skipped"]) == 2 and all("state changed" in s["reason"] or "nothing to apply" in s["reason"] for s in again["skipped"])
    assert admin["id"]


async def test_apply_revalidates_rows_that_became_conflicts(signed_in, make_user, sql):
    root, _, _ = await signed_in("super_admin")
    a, _ = make_user("student", member_id="STU-A", name="Asha", email="a@example.test")
    existing = {r["member_id"]: r for r in _current(sql)}
    new_id = str(uuid.uuid4())
    rows = [_row(user_id=new_id, member_id="STU-REC", name="Recovered", email="rec@example.test"),
            {**existing["STU-A"], "name": "Asha Changed"}]
    preview = (await _preview(root, rows)).json()
    make_user("student", member_id="STU-OTHER", email="REC@example.test")  # takes the email after the preview
    body = (await root.post(f"{BASE}/apply", json={"preview_id": preview["preview_id"], "user_ids": [new_id, a["id"]], "confirm": True})).json()
    assert (body["created"], body["updated"]) == (0, 1) and body["credentials"] == []
    assert body["skipped"][0]["user_id"] == new_id and "email" in body["skipped"][0]["reason"]
    assert sql("SELECT COUNT(*) FROM users WHERE id = %s", (new_id,), fetch="one")[0] == 0


async def test_apply_is_one_transaction(signed_in, make_user, sql, monkeypatch):
    root, _, _ = await signed_in("super_admin")
    a, _ = make_user("student", member_id="STU-A", name="Asha", email="a@example.test")
    existing = {r["member_id"]: r for r in _current(sql)}
    new_id = str(uuid.uuid4())
    rows = [_row(user_id=new_id, member_id="STU-REC", name="Recovered", email="rec@example.test"),
            {**existing["STU-A"], "name": "Asha Changed"}]
    preview = (await _preview(root, rows)).json()

    async def broken(*_args, **_kwargs):
        raise HTTPException(500, "boom")

    monkeypatch.setattr(recovery, "_update", broken)
    response = await root.post(f"{BASE}/apply", json={"preview_id": preview["preview_id"], "user_ids": [new_id, a["id"]], "confirm": True})
    assert response.status_code == 500
    assert sql("SELECT COUNT(*) FROM users WHERE id = %s", (new_id,), fetch="one")[0] == 0
    assert sql("SELECT COUNT(*) FROM student_profiles WHERE user_id = %s", (new_id,), fetch="one")[0] == 0
    assert sql("SELECT name FROM users WHERE id = %s", (a["id"],), fetch="one")[0] == "Asha"
    assert sql("SELECT COUNT(*) FROM activity_logs WHERE action = 'recovery.apply_failed'", fetch="one")[0] == 1
    assert sql("SELECT COUNT(*) FROM activity_logs WHERE action IN ('recovery.user_created', 'recovery.applied')", fetch="one")[0] == 0


async def test_super_admin_is_never_created_or_changed(signed_in, make_user, sql):
    root, actor, _ = await signed_in("super_admin")
    student, _ = make_user("student", member_id="STU-A", name="Asha", email="a@example.test")
    existing = {r["member_id"]: r for r in _current(sql)}
    new_id = str(uuid.uuid4())
    rows = [_row(user_id=new_id, member_id="ADM-EVIL", name="Evil", email="e@example.test", role="super_admin"),
            {**existing["STU-A"], "role": "super_admin"},
            {**existing["STU-A"], "user_id": student["id"], "role": "administrator", "email": "a@example.test"},
            {**next(r for r in _current(sql) if r["user_id"] == actor["id"])}]
    preview = (await _preview(root, rows)).json()
    assert [r["action"] for r in preview["rows"]] == ["invalid", "invalid", "invalid", "invalid"]
    ids = [new_id, student["id"], actor["id"]]
    body = (await root.post(f"{BASE}/apply", json={"preview_id": preview["preview_id"], "user_ids": ids, "confirm": True})).json()
    assert body["created"] == body["updated"] == 0 and len(body["skipped"]) == 3
    assert sql("SELECT COUNT(*) FROM users WHERE role_key = 'super_admin'", fetch="one")[0] == 1
    assert sql("SELECT role_key FROM users WHERE id = %s", (student["id"],), fetch="one")[0] == "student"


async def test_expired_unknown_foreign_and_unconfirmed_previews(signed_in, sql):
    root, _, _ = await signed_in("super_admin")
    other, _, _ = await signed_in("super_admin")
    new_id = str(uuid.uuid4())
    preview = (await _preview(root, [_row(user_id=new_id, member_id="STU-REC", name="Recovered")])).json()
    payload = {"preview_id": preview["preview_id"], "user_ids": [new_id], "confirm": True}

    assert (await root.post(f"{BASE}/apply", json={**payload, "confirm": False})).status_code == 400
    assert (await root.post(f"{BASE}/apply", json={k: v for k, v in payload.items() if k != "confirm"})).status_code == 400
    assert (await other.post(f"{BASE}/apply", json=payload)).status_code == 404
    assert (await root.post(f"{BASE}/apply", json={**payload, "preview_id": str(uuid.uuid4())})).status_code == 404
    sql("UPDATE user_recovery_previews SET expires_at = NOW() - INTERVAL '1 minute'")
    assert (await root.post(f"{BASE}/apply", json=payload)).status_code == 410
    assert sql("SELECT COUNT(*) FROM users WHERE id = %s", (new_id,), fetch="one")[0] == 0


async def test_only_super_admin_may_recover(signed_in):
    for role in ("administrator", "student"):
        api, _, _ = await signed_in(role)
        assert (await api.post(f"{BASE}/preview", json={"source": "sheet"})).status_code == 403
        assert (await api.post(f"{BASE}/preview", files={"file": ("m.csv", b"user_id,member_id\n", "text/csv")})).status_code == 403
        payload = {"preview_id": str(uuid.uuid4()), "user_ids": [], "confirm": True}
        assert (await api.post(f"{BASE}/apply", json=payload)).status_code == 403
    anonymous = httpx.AsyncClient(transport=httpx.ASGITransport(app=__import__("app.main", fromlist=["app"]).app), base_url="http://testserver")
    try:
        assert (await anonymous.post(f"{BASE}/apply", json={})).status_code in (401, 403)
    finally:
        await anonymous.aclose()


@pytest.mark.parametrize("value,expected", [("2", "2"), ("2.0", "2"), ("", ""), ("x", None), ("0", None)])
def test_academic_year_parsing(value, expected):
    assert recovery._year(value) == expected
