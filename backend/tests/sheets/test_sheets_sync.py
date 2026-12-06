
from app.services.sheets import export, service

BASE = "/api/v1/admin/backups/sheets"


def _unset(monkeypatch):
    for name in ("GOOGLE_SHEETS_ENABLED", "GOOGLE_SHEETS_SPREADSHEET_ID", "GOOGLE_SERVICE_ACCOUNT_FILE", "GOOGLE_SHEETS_WORKSHEET"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("ENV_FILE", "/nonexistent")


async def _run(kind: str) -> dict:
    assert await service.run_now(kind) is not None
    return (await service.list_runs(1, 1))["items"][0]


async def test_disabled_status(signed_in, monkeypatch):
    _unset(monkeypatch)
    root, _, _ = await signed_in("super_admin")
    body = (await root.get(BASE)).json()
    assert body["enabled"] is False and body["configured"] is False and body["state"] == "disabled"
    assert body["worksheets"] == {"students": "Students", "administrators": "Administrators", "groups": "Student Groups"}
    assert body["spreadsheet_id_suffix"] is None
    assert set(body["missing"]) == {"GOOGLE_SHEETS_SPREADSHEET_ID", "GOOGLE_SERVICE_ACCOUNT_FILE"}
    # Sheets only synchronises as a step of Take Backup; there is no stand-alone sync endpoint.
    assert (await root.post(f"{BASE}/sync", json={"kind": "incremental"})).status_code in (404, 405)


async def test_not_configured_status_hides_secrets(signed_in, monkeypatch):
    _unset(monkeypatch)
    monkeypatch.setenv("GOOGLE_SHEETS_ENABLED", "true")
    monkeypatch.setenv("GOOGLE_SHEETS_SPREADSHEET_ID", "secret-spreadsheet-123456")
    monkeypatch.setenv("GOOGLE_SERVICE_ACCOUNT_FILE", "/nonexistent/key.json")
    root, _, _ = await signed_in("super_admin")
    response = await root.get(BASE)
    body = response.json()
    assert body["state"] == "not configured" and body["missing"] == ["GOOGLE_SERVICE_ACCOUNT_FILE"]
    assert body["spreadsheet_id_suffix"] == "123456"
    assert "secret-spreadsheet" not in response.text and "/nonexistent" not in response.text


async def test_first_sync_writes_all_rows_then_only_changes(make_user, sql, google, configured):
    a, _ = make_user("student", member_id="STU-A", name="Asha", roll_number="R1")
    make_user("student", member_id="STU-B", name="Bala")
    make_user("administrator", member_id="ADM-C", name="Chitra")
    sql("INSERT INTO assessment_student_groups (id, name) VALUES ('g1', 'Alpha')")
    sql("INSERT INTO assessment_group_members (group_id, student_id) VALUES ('g1', %s)", (a["id"],))

    run = await _run("incremental")
    assert run["status"] == "succeeded" and run["rows_upserted"] == 4
    assert run["per_sheet"] == {"students": {"written": 2, "removed": 0}, "administrators": {"written": 1, "removed": 0},
                                "groups": {"written": 1, "removed": 0}}
    ranges = {chunk["range"].split("!")[0] for call in google.calls for chunk in call["body"].get("data", [])}
    assert ranges == {"'Students'", "'Administrators'", "'Student Groups'"}
    rows = {r[1]: r for r in google.data_rows()}
    assert set(rows) == {"STU-A", "STU-B", "ADM-C", "Alpha"}
    assert rows["STU-A"][export.COLUMNS.index("groups")] == "Alpha"
    assert rows["STU-A"][export.COLUMNS.index("register_number")] == "R1"
    assert rows["ADM-C"][export.ADMIN_COLUMNS.index("role")] == "administrator" and len(rows["ADM-C"]) == len(export.ADMIN_COLUMNS)
    group = rows["Alpha"]
    assert group[export.GROUP_COLUMNS.index("member_count")] == "1" and group[export.GROUP_COLUMNS.index("member_ids")] == "STU-A"
    assert all(c["auth"] == "Bearer fake-token" for c in google.calls)
    written = google.written_rows()
    assert export.COLUMNS in written and export.ADMIN_COLUMNS in written and export.GROUP_COLUMNS in written

    google.calls.clear()
    run = await _run("incremental")
    assert run["rows_upserted"] == 0 and google.calls == []

    sql("UPDATE users SET name = 'Bala K' WHERE member_id = 'STU-B'")
    run = await _run("incremental")
    assert run["rows_upserted"] == 1
    assert [r[1] for r in google.data_rows()] == ["STU-B"]
    assert sql("SELECT row_number FROM sheets_sync_rows WHERE member_id = 'STU-B'", fetch="one")[0] >= 2

    google.calls.clear()  # promotion moves the account from the Students to the Administrators worksheet
    sql("UPDATE users SET role = 'admin', role_key = 'administrator' WHERE member_id = 'STU-B'")
    run = await _run("incremental")
    assert run["per_sheet"]["students"] == {"written": 0, "removed": 1} and run["per_sheet"]["administrators"]["written"] == 1
    assert sql("SELECT sheet FROM sheets_sync_rows WHERE member_id = 'STU-B'") == [("administrators",)]

    google.calls.clear()  # group changes reach the Student Groups worksheet without any user change
    sql("UPDATE assessment_student_groups SET name = 'Alpha 2' WHERE id = 'g1'")
    sql("DELETE FROM sheets_sync_outbox")
    run = await _run("incremental")
    assert run["per_sheet"]["groups"] == {"written": 1, "removed": 0}
    assert sql("SELECT COUNT(*) FROM sheets_sync_rows", fetch="one")[0] == 4


async def test_reconcile_removes_deleted_users(make_user, sql, google, configured):
    make_user("student", member_id="STU-A")
    gone, _ = make_user("student", member_id="STU-GONE")
    await _run("incremental")
    sql("DELETE FROM student_profiles WHERE user_id = %s", (gone["id"],))
    sql("DELETE FROM users WHERE id = %s", (gone["id"],))
    google.calls.clear()
    run = await _run("reconcile")
    assert run["status"] == "succeeded" and run["rows_removed"] == 1
    assert any(":clear" in c["path"] for c in google.calls)
    assert [r[1] for r in google.data_rows()] == ["STU-A"]
    assert sql("SELECT member_id FROM sheets_sync_rows") == [("STU-A",)]


async def test_retries_after_429(make_user, google, configured):
    make_user("student", member_id="STU-A")
    google.script = [429]
    run = await _run("incremental")
    assert run["status"] == "succeeded" and run["error"] is None


async def test_persistent_500_records_failed_run(make_user, sql, google, configured):
    make_user("student", member_id="STU-A")
    google.script = [500] * 10
    run = await _run("incremental")
    assert run["status"] == "failed" and "500" in run["error"]
    assert len(google.calls) == 3
    assert sql("SELECT COUNT(*) FROM sheets_sync_rows", fetch="one")[0] == 0
    google.script = []
    assert (await _run("incremental"))["status"] == "succeeded"


async def test_overlap_lock(signed_in, google, configured):
    handle = await service.begin_run("incremental")
    assert handle is not None
    try:
        assert await service.begin_run("reconcile") is None
    finally:
        await service.execute_run(handle)
    again = await service.begin_run("incremental")
    assert again is not None
    await service.execute_run(again)


async def test_runs_are_listed_and_status_reported(signed_in, make_user, sql, google, configured):
    make_user("student", member_id="STU-A")
    root, _, _ = await signed_in("super_admin")
    run = await _run("reconcile")
    runs = (await root.get(f"{BASE}/runs?page=1&page_size=5")).json()
    assert runs["total"] == 1 and runs["items"][0]["id"] == run["id"] and runs["items"][0]["status"] == "succeeded"
    status = (await root.get(BASE)).json()
    assert status["configured"] and status["last_status"] == "succeeded" and status["rows_tracked"] == 2
    assert status["pending_changes"] == 0 and status["last_reconciliation_at"] and status["spreadsheet_id_suffix"] == "abcdef"


def test_forbidden_columns_guard():
    forbidden = ("password", "hash", "token", "session", "answer", "access_code", "secret", "credential")
    for column in export.COLUMNS:
        assert not any(word in column for word in forbidden), column
    query = export.EXPORT_SQL.lower()
    for word in forbidden:
        assert word not in query, word
    export.assert_safe_columns()
    import pytest

    original = list(export.COLUMNS)
    export.COLUMNS.append("password_hash")
    try:
        with pytest.raises(RuntimeError):
            export.assert_safe_columns()
    finally:
        export.COLUMNS[:] = original


async def test_exported_values_never_contain_credentials(make_user, sql, google, configured):
    _, password = make_user("student", member_id="STU-A")
    (digest,) = sql("SELECT password_hash FROM users WHERE member_id = 'STU-A'", fetch="one")
    await _run("reconcile")
    dump = str(google.calls)
    assert digest not in dump and password not in dump


async def test_non_super_admin_forbidden(signed_in):
    for role in ("administrator", "student"):
        api, _, _ = await signed_in(role)
        assert (await api.get(BASE)).status_code == 403
        assert (await api.get(f"{BASE}/runs")).status_code == 403
