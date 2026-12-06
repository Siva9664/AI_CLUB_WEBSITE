"""Transactional outbox: triggers, draining, retries, reconcile and isolation from the rest of the platform."""

import httpx
import pytest

from app.services.sheets import export, service

BASE = "/api/v1/admin/backups/sheets"


async def _run(kind: str) -> dict:
    assert await service.run_now(kind) is not None
    return (await service.list_runs(1, 1))["items"][0]


def _outbox(sql, where: str = "TRUE"):
    return sql(f"SELECT user_id, reason FROM sheets_sync_outbox WHERE {where} ORDER BY id")


def test_triggers_enqueue_on_insert_update_delete(make_user, sql):
    student, _ = make_user("student", member_id="STU-A", name="Asha")
    assert {r[1] for r in _outbox(sql)} == {"users.insert", "student_profiles.insert"}
    assert {r[0] for r in _outbox(sql)} == {student["id"]}

    sql("DELETE FROM sheets_sync_outbox")
    sql("UPDATE users SET name = 'Asha K' WHERE id = %s", (student["id"],))
    assert _outbox(sql) == [(student["id"], "users.update")]

    sql("DELETE FROM sheets_sync_outbox")
    sql("UPDATE student_profiles SET batch = '2025-2029' WHERE user_id = %s", (student["id"],))
    assert _outbox(sql) == [(student["id"], "student_profiles.update")]

    sql("DELETE FROM sheets_sync_outbox")
    sql("INSERT INTO assessment_student_groups (id, name) VALUES ('g1', 'Alpha')")
    sql("INSERT INTO assessment_group_members (group_id, student_id) VALUES ('g1', %s)", (student["id"],))
    assert _outbox(sql) == [(student["id"], "group_members.insert")]
    sql("DELETE FROM sheets_sync_outbox")
    sql("UPDATE assessment_student_groups SET name = 'Beta' WHERE id = 'g1'")
    assert _outbox(sql) == [(student["id"], "groups.rename")]
    sql("DELETE FROM sheets_sync_outbox")
    sql("DELETE FROM assessment_group_members WHERE student_id = %s", (student["id"],))
    assert _outbox(sql) == [(student["id"], "group_members.delete")]

    sql("DELETE FROM sheets_sync_outbox")
    sql("DELETE FROM users WHERE id = %s", (student["id"],))
    assert ("users.delete" in {r[1] for r in _outbox(sql)}) and {r[0] for r in _outbox(sql)} == {student["id"]}


def test_triggers_ignore_columns_that_are_not_exported(make_user, sql):
    student, _ = make_user("student", member_id="STU-A")
    sql("DELETE FROM sheets_sync_outbox")
    sql(
        "UPDATE users SET last_login_at = NOW(), failed_login_count = 3, updated_at = NOW(), must_change_password = TRUE, "
        "password_hash = 'other', preferences = '{\"a\":1}' WHERE id = %s",
        (student["id"],),
    )
    sql("UPDATE student_profiles SET description = 'hello', github_url = 'https://x.test', team = 'T' WHERE user_id = %s", (student["id"],))
    sql("UPDATE users SET name = name WHERE id = %s", (student["id"],))
    assert _outbox(sql) == []


async def test_drain_dedupes_and_pushes_only_changed_users(make_user, sql, google, configured):
    a, _ = make_user("student", member_id="STU-A", name="Asha")
    make_user("student", member_id="STU-B", name="Bala")
    make_user("student", member_id="STU-C", name="Chitra")
    await _run("incremental")  # first run reconciles and clears the outbox
    assert sql("SELECT COUNT(*) FROM sheets_sync_outbox WHERE processed_at IS NULL", fetch="one")[0] == 0

    google.calls.clear()
    for name in ("A1", "A2", "A3"):
        sql("UPDATE users SET name = %s WHERE id = %s", (name, a["id"]))
    sql("UPDATE users SET name = 'Bala 2' WHERE member_id = 'STU-B'")
    assert sql("SELECT COUNT(*) FROM sheets_sync_outbox WHERE processed_at IS NULL", fetch="one")[0] == 4
    assert (await service.status_report())["pending_changes"] == 4

    run = await _run("incremental")
    assert run["status"] == "succeeded" and run["rows_upserted"] == 2 and run["rows_removed"] == 0
    assert len(google.calls) == 1
    assert sorted(r[1] for r in google.data_rows()) == ["STU-A", "STU-B"]
    assert next(r for r in google.data_rows() if r[1] == "STU-A")[export.COLUMNS.index("name")] == "A3"
    assert sql("SELECT COUNT(*) FROM sheets_sync_outbox WHERE processed_at IS NULL", fetch="one")[0] == 0
    assert (await service.status_report())["pending_changes"] == 0

    google.calls.clear()
    assert (await _run("incremental"))["rows_upserted"] == 0 and google.calls == []


async def test_member_id_change_updates_the_same_row(make_user, sql, google, configured):
    a, _ = make_user("student", member_id="STU-A")
    make_user("student", member_id="STU-B")
    await _run("incremental")
    before = sql("SELECT row_number FROM sheets_sync_rows WHERE record_key = %s", (a["id"],), fetch="one")[0]
    google.calls.clear()
    sql("UPDATE users SET member_id = 'STU-RENAMED' WHERE id = %s", (a["id"],))
    run = await _run("incremental")
    assert run["rows_upserted"] == 1
    [row] = google.data_rows()
    assert row[0] == a["id"] and row[1] == "STU-RENAMED"
    assert f"A{before}:Z{before}" in google.calls[0]["body"]["data"][0]["range"]
    assert sql("SELECT row_number, member_id FROM sheets_sync_rows WHERE record_key = %s", (a["id"],), fetch="one") == (before, "STU-RENAMED")
    assert sql("SELECT COUNT(*) FROM sheets_sync_rows", fetch="one")[0] == 2


async def test_deleted_user_row_is_blanked_and_untracked(make_user, sql, google, configured):
    gone, _ = make_user("student", member_id="STU-GONE")
    make_user("student", member_id="STU-A")
    await _run("incremental")
    number = sql("SELECT row_number FROM sheets_sync_rows WHERE record_key = %s", (gone["id"],), fetch="one")[0]
    google.calls.clear()
    sql("DELETE FROM users WHERE id = %s", (gone["id"],))
    run = await _run("incremental")
    assert run["rows_removed"] == 1 and run["rows_upserted"] == 0
    assert google.calls[0]["body"]["data"][0]["range"].endswith(f"!A{number}:Z{number}")
    assert google.written_rows() == [["" for _ in export.COLUMNS]]
    assert sql("SELECT COUNT(*) FROM sheets_sync_rows WHERE record_key = %s", (gone["id"],), fetch="one")[0] == 0


async def test_failure_leaves_rows_pending_and_counts_attempts(make_user, sql, google, configured):
    a, _ = make_user("student", member_id="STU-A")
    await _run("incremental")
    sql("UPDATE users SET name = 'Changed' WHERE id = %s", (a["id"],))
    google.script = [500] * 10
    run = await _run("incremental")
    assert run["status"] == "failed" and "500" in run["error"]
    assert sql(
        "SELECT attempts, last_error, processed_at FROM sheets_sync_outbox WHERE user_id = %s AND reason = 'users.update'", (a["id"],), fetch="one"
    ) == (1, "Sheets API returned 500", None)
    assert (await service.status_report())["pending_changes"] == 1
    assert sql("SELECT COUNT(*) FROM sheets_sync_rows WHERE row_hash <> ''", fetch="one")[0] == 1

    google.script = []
    run = await _run("incremental")
    assert run["status"] == "succeeded" and run["rows_upserted"] == 1
    assert (await service.status_report())["pending_changes"] == 0


async def test_retry_after_header_is_honoured(make_user, google, configured, monkeypatch):
    make_user("student", member_id="STU-A")
    slept: list[float] = []

    async def record(seconds: float) -> None:
        slept.append(seconds)

    monkeypatch.setitem(service.HOOKS, "sleep", record)
    original = google.handler

    def handler(request: httpx.Request) -> httpx.Response:
        response = original(request)
        return httpx.Response(429, headers={"retry-after": "7"}, json={}) if response.status_code == 429 else response

    google.script = [429]
    monkeypatch.setitem(service.HOOKS, "transport", httpx.MockTransport(handler))
    assert (await _run("incremental"))["status"] == "succeeded"
    assert slept == [7]


async def test_reconcile_rebuilds_and_clears_outbox(make_user, sql, google, configured):
    a, _ = make_user("student", member_id="STU-A")
    make_user("student", member_id="STU-B")
    await _run("incremental")
    sql("UPDATE users SET name = 'X' WHERE id = %s", (a["id"],))
    sql("DELETE FROM users WHERE member_id = 'STU-B'")
    assert sql("SELECT COUNT(*) FROM sheets_sync_outbox WHERE processed_at IS NULL", fetch="one")[0] >= 2
    google.calls.clear()
    run = await _run("reconcile")
    assert run["status"] == "succeeded" and run["rows_removed"] == 1
    assert [r[1] for r in google.data_rows()] == ["STU-A"]
    assert sql("SELECT COUNT(*) FROM sheets_sync_outbox WHERE processed_at IS NULL", fetch="one")[0] == 0
    sql("UPDATE sheets_sync_outbox SET processed_at = NOW() - INTERVAL '8 days'")
    await _run("reconcile")
    assert sql("SELECT COUNT(*) FROM sheets_sync_outbox", fetch="one")[0] == 0


async def test_failed_reconcile_keeps_outbox_pending(make_user, sql, google, configured):
    make_user("student", member_id="STU-A")
    google.script = [500] * 10
    assert (await _run("reconcile"))["status"] == "failed"
    assert sql("SELECT COUNT(*) FROM sheets_sync_outbox WHERE processed_at IS NULL AND attempts = 1", fetch="one")[0] >= 1


async def test_sheets_failure_never_affects_writes_or_sign_in(signed_in, make_user, sql, google, configured, monkeypatch):
    root, _, _ = await signed_in("super_admin")
    student, password = make_user("student", member_id="STU-A", name="Asha")

    async def broken_token() -> str:
        raise RuntimeError("sheets exploded")

    monkeypatch.setitem(service.HOOKS, "token", broken_token)
    response = await root.patch(f"/api/v1/admin/students/{student['id']}", json={"name": "Asha Renamed"})
    assert response.status_code == 200, response.text
    assert sql("SELECT name FROM users WHERE id = %s", (student["id"],), fetch="one")[0] == "Asha Renamed"
    sql("UPDATE users SET name = 'Direct write' WHERE id = %s", (student["id"],))
    assert google.calls == []  # the triggers only wrote to the outbox

    assert (await _run("reconcile"))["status"] == "failed"
    sql("UPDATE users SET name = 'After failure' WHERE id = %s", (student["id"],))
    assert sql("SELECT name FROM users WHERE id = %s", (student["id"],), fetch="one")[0] == "After failure"
    from app.main import app

    http = httpx.AsyncClient(transport=httpx.ASGITransport(app=app, client=("127.0.0.1", 50001)), base_url="http://testserver")
    try:
        api = type(root)(http)
        assert (await api.login("STU-A", password))["member_id"] == "STU-A"
    finally:
        await http.aclose()


def test_user_id_column_is_first_and_guard_still_blocks_secrets():
    assert export.COLUMNS[0] == "user_id"
    forbidden = ("password", "hash", "token", "session", "answer", "access_code", "secret", "credential", "permission")
    assert not any(word in column for column in export.COLUMNS for word in forbidden)
    for word in forbidden:
        assert word not in export.EXPORT_SUBSET_SQL.lower(), word
    for bad in ("password_hash", "session_token", "exam_answers", "access_code", "api_secret", "credentials", "permissions"):
        export.COLUMNS.append(bad)
        try:
            with pytest.raises(RuntimeError):
                export.assert_safe_columns()
        finally:
            export.COLUMNS.pop()
