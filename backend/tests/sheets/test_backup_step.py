"""Google Sheets runs only as a step of an administrator-triggered backup, and never fails the backup."""

import os

import pytest

from app.services.backup import runner

BASE = "/api/v1/admin/backups"


@pytest.fixture
def backup_env(monkeypatch, tmp_path):
    from app.core.config import settings

    monkeypatch.setattr(settings, "storage_root", tmp_path / "storage")
    monkeypatch.setenv("BACKUP_DIRECTORY", str(tmp_path / "backups"))
    monkeypatch.delenv("BACKUP_GPG_RECIPIENT_FILE", raising=False)
    monkeypatch.setenv("BACKUP_ENCRYPTION", "optional")
    monkeypatch.setenv("RESTORE_ADMIN_URL", os.environ["TEST_DATABASE_ADMIN_URL"])


async def _take(api, **body) -> dict:
    response = await api.post(BASE, json={"kind": "incremental", **body})
    assert response.status_code == 202, response.text
    await runner.wait_idle()
    return (await api.get(f"{BASE}/runs/{response.json()['run']['id']}")).json()["run"]


async def test_backup_syncs_sheets_first_in_full_then_changes(signed_in, make_user, sql, google, configured, backup_env):
    root, _, _ = await signed_in("super_admin")
    make_user("student", member_id="STU-A", name="Asha")
    first = await _take(root)
    assert first["status"] == "succeeded" and first["sheets_status"] == "succeeded", first
    linked = sql("SELECT kind, backup_run_id::text FROM sheets_sync_runs WHERE id = %s", (first["sheets_run_id"],), fetch="one")
    assert linked[1] == first["id"]
    assert {row[3] for row in google.data_rows()} >= {"Asha"}

    google.calls.clear()
    make_user("student", member_id="STU-B", name="Bala")
    second = await _take(root)
    assert second["sheets_status"] == "succeeded"
    written = google.data_rows()
    assert [row[1] for row in written] == ["STU-B"]  # only the change is sent
    history = (await root.get(f"{BASE}/sheets/runs")).json()["items"]
    assert [item["backup_run_id"] for item in history[:2]] == [second["id"], first["id"]]


async def test_sheets_failure_never_fails_the_backup_and_can_be_retried(signed_in, make_user, sql, google, configured, backup_env):
    root, _, _ = await signed_in("super_admin")
    make_user("student", member_id="STU-A")
    google.script = [500] * 10
    run = await _take(root)
    assert run["status"] == "succeeded" and run["sheets_status"] == "failed" and "500" in run["sheets_error"]
    assert sql("SELECT last_successful_run_id::text FROM backup_checkpoint", fetch="one")[0] == run["id"]

    google.script = []
    response = await root.post(f"{BASE}/runs/{run['id']}/sheets/retry")
    assert response.status_code == 202, response.text
    await runner.wait_idle()
    retried = (await root.get(f"{BASE}/runs/{run['id']}")).json()["run"]
    assert retried["sheets_status"] == "succeeded" and retried["sheets_error"] is None
    assert (await root.post(f"{BASE}/runs/{run['id']}/sheets/retry")).status_code == 409


async def test_backup_without_sheets_leaves_the_outbox_pending(signed_in, make_user, sql, google, configured, backup_env):
    root, _, _ = await signed_in("super_admin")
    make_user("student", member_id="STU-A")
    run = await _take(root, sync_sheets=False)
    assert run["status"] == "succeeded" and run["sheets_status"] is None and google.calls == []
    assert sql("SELECT count(*) FROM sheets_sync_outbox WHERE processed_at IS NULL", fetch="one")[0] > 0
