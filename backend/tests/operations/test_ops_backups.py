"""Administrator-triggered backups: full and incremental runs, checkpoint safety, isolated restore tests."""

import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

from app.services.backup import engine, runner, verify

BASE = "/api/v1/admin/backups"


@pytest.fixture
def backup_env(monkeypatch, tmp_path, private_storage):
    monkeypatch.setenv("BACKUP_DIRECTORY", str(tmp_path / "backups"))
    monkeypatch.delenv("BACKUP_GPG_RECIPIENT_FILE", raising=False)
    monkeypatch.delenv("BACKUP_GPG_SECRET_KEY_FILE", raising=False)
    monkeypatch.setenv("BACKUP_ENCRYPTION", "optional")
    monkeypatch.setenv("RESTORE_ADMIN_URL", os.environ["TEST_DATABASE_ADMIN_URL"])
    monkeypatch.setenv("GOOGLE_SHEETS_ENABLED", "false")
    private_storage.mkdir(parents=True, exist_ok=True)
    return tmp_path / "backups"


async def _take(api, kind: str, **extra) -> dict:
    response = await api.post(BASE, json={"kind": kind, **extra})
    assert response.status_code == 202, response.text
    await runner.wait_idle()
    return (await api.get(f"{BASE}/runs/{response.json()['run']['id']}")).json()["run"]


async def _verify(api, run_id: str) -> dict:
    response = await api.post(f"{BASE}/runs/{run_id}/verify")
    assert response.status_code == 202, response.text
    await verify.wait_idle()
    return (await api.get(f"{BASE}/runs/{run_id}")).json()["run"]


def _checkpoint(sql) -> dict:
    row = sql("SELECT last_successful_run_id::text, last_change_id, last_snapshot_xmin::text FROM backup_checkpoint", fetch="one")
    return {"run": row[0], "change": row[1], "xmin": row[2]}


async def test_permissions_and_validation(signed_in, backup_env):
    root, _, _ = await signed_in("super_admin")
    assert (await root.post(BASE, json={"kind": "nightly"})).status_code == 422
    assert (await root.post(BASE, json={"label": "manual"})).status_code == 422
    assert (await root.get(f"{BASE}/runs/00000000-0000-0000-0000-000000000000")).status_code == 404
    administrator, _, _ = await signed_in("administrator")
    for method, path in (("get", BASE), ("post", BASE), ("get", f"{BASE}/runs"), ("get", f"{BASE}/sheets")):
        response = await getattr(administrator, method)(path, **({"json": {"kind": "full"}} if method == "post" else {}))
        assert response.status_code == 403, path


async def test_first_incremental_is_full_then_incremental_captures_changes(signed_in, make_user, sql, backup_env, private_storage):
    root, actor, _ = await signed_in("super_admin")
    (private_storage / "a.txt").write_text("media")
    keep, _ = make_user("student", member_id="STU-KEEP", name="Keep")
    edit, _ = make_user("student", member_id="STU-EDIT", name="Before")
    gone, _ = make_user("student", member_id="STU-GONE", name="Gone")

    first = await _take(root, "incremental", sync_sheets=False)
    assert first["status"] == "succeeded", first["error"]
    assert first["kind"] == "full" and first["requested_kind"] == "incremental" and "full backup was taken" in first["note"]
    assert first["counts"]["totals"]["new"] > 0 and first["encrypted"] is False
    assert _checkpoint(sql)["run"] == first["id"]
    overview = (await root.get(BASE)).json()
    # Only the audit entries written after the snapshot are pending.
    assert overview["last_backup"]["id"] == first["id"] and set(overview["pending"]["tables"]) <= {"activity_logs"}
    assert overview["pending"]["tracking_gaps"] == []

    added, _ = make_user("student", member_id="STU-ADD", name="Added")
    sql("UPDATE users SET name = 'After' WHERE id = %s", (edit["id"],))
    sql("DELETE FROM users WHERE id = %s", (gone["id"],))
    pending = (await root.get(BASE)).json()["pending"]
    assert pending["tables"]["users"] == {"new": 1, "modified": 1, "deleted": 1, "truncated": 0}

    second = await _take(root, "incremental", sync_sheets=False)
    assert second["status"] == "succeeded", second["error"]
    assert second["kind"] == "incremental" and second["parent_id"] == first["id"] and second["full_base_id"] == first["id"]
    assert second["counts"]["tables"]["users"] == {"new": 1, "modified": 1, "deleted": 1}
    assert _checkpoint(sql)["run"] == second["id"]
    assert set((await root.get(BASE)).json()["pending"]["tables"]) <= {"activity_logs"}

    directory = Path(sql("SELECT file_path FROM backup_runs WHERE id = %s", (second["id"],), fetch="one")[0])
    manifest = json.loads((directory / "manifest.json").read_text())
    lines = [json.loads(line) for line in (directory / "tables" / "users.jsonl").read_text().splitlines()]
    by_key = {line["key"]["id"]: line for line in lines}
    assert by_key[added["id"]]["op"] == "upsert" and by_key[edit["id"]]["row"]["name"] == "After"
    assert by_key[gone["id"]] == {"op": "delete", "key": {"id": gone["id"]}}
    assert keep["id"] not in by_key
    assert "password_hash" in by_key[added["id"]]["row"]  # a database backup is complete; it is encrypted at rest when configured
    assert set(manifest["files"]) >= {"tables/users.jsonl"} and manifest["kind"] == "incremental"

    third = await _take(root, "incremental", sync_sheets=False)  # nothing changed
    assert third["status"] == "succeeded" and set(third["counts"]["tables"]) <= {"activity_logs"}

    actions = {row[0] for row in sql("SELECT action FROM activity_logs WHERE actor_id = %s", (actor["id"],))}
    assert {"backup.requested", "backup.started", "backup.succeeded"} <= actions


async def test_failure_never_advances_the_checkpoint_and_can_be_retried(signed_in, make_user, sql, backup_env, monkeypatch):
    root, _, _ = await signed_in("super_admin")
    first = await _take(root, "full", sync_sheets=False)
    before = _checkpoint(sql)
    make_user("student", member_id="STU-NEW", name="New")

    def explode():
        raise engine.BackupError("disk full (simulated)")

    monkeypatch.setitem(engine.HOOKS, "before_seal", explode)
    failed = await _take(root, "incremental", sync_sheets=False)
    assert failed["status"] == "failed" and "disk full" in failed["error"]
    assert _checkpoint(sql) == before and before["run"] == first["id"]
    assert not any(p.name.endswith(failed["id"][:8]) for p in (backup_env / "runs").iterdir())
    assert (await root.get(BASE)).json()["pending"]["tables"]["users"]["new"] == 1
    assert (await root.post(f"{BASE}/runs/{first['id']}/retry")).status_code == 409

    monkeypatch.setitem(engine.HOOKS, "before_seal", None)
    response = await root.post(f"{BASE}/runs/{failed['id']}/retry")
    assert response.status_code == 202, response.text
    await runner.wait_idle()
    retried = (await root.get(f"{BASE}/runs/{response.json()['run']['id']}")).json()["run"]
    assert retried["status"] == "succeeded" and retried["retry_of"] == failed["id"]
    assert retried["counts"]["tables"]["users"]["new"] == 1
    assert _checkpoint(sql)["run"] == retried["id"]


async def test_only_one_backup_runs_at_a_time(signed_in, backup_env, monkeypatch):
    import threading

    root, _, _ = await signed_in("super_admin")
    gate = threading.Event()
    monkeypatch.setitem(engine.HOOKS, "after_snapshot", lambda: gate.wait(30))
    started = await root.post(BASE, json={"kind": "full", "sync_sheets": False})
    assert started.status_code == 202
    assert (await root.post(BASE, json={"kind": "full", "sync_sheets": False})).status_code == 409
    gate.set()
    await runner.wait_idle()
    assert (await root.get(f"{BASE}/runs/{started.json()['run']['id']}")).json()["run"]["status"] == "succeeded"


async def test_interrupted_run_is_marked_failed_by_the_next_start(signed_in, sql, backup_env):
    root, _, _ = await signed_in("super_admin")
    sql("INSERT INTO backup_runs (kind, requested_kind, status) VALUES ('full', 'full', 'running')")
    run = await _take(root, "full", sync_sheets=False)
    assert run["status"] == "succeeded"
    stale = sql("SELECT status, error FROM backup_runs WHERE id <> %s", (run["id"],), fetch="one")
    assert stale[0] == "failed" and "Interrupted" in stale[1]


async def test_chain_restores_in_an_isolated_database(signed_in, make_user, sql, backup_env, db_url):
    root, _, _ = await signed_in("super_admin")
    edit, _ = make_user("student", member_id="STU-EDIT", name="Before")
    gone, _ = make_user("student", member_id="STU-GONE", name="Gone")
    full = await _take(root, "full", sync_sheets=False)
    make_user("student", member_id="STU-ADD", name="Added")
    sql("UPDATE users SET name = 'After' WHERE id = %s", (edit["id"],))
    sql("DELETE FROM users WHERE id = %s", (gone["id"],))
    inc1 = await _take(root, "incremental", sync_sheets=False)
    sql("UPDATE users SET name = 'After again' WHERE id = %s", (edit["id"],))
    inc2 = await _take(root, "incremental", sync_sheets=False)
    assert [r["kind"] for r in (full, inc1, inc2)] == ["full", "incremental", "incremental"]

    checked = await _verify(root, inc2["id"])
    assert checked["verify_status"] == "passed", checked["verify_detail"]
    detail = checked["verify_detail"]
    assert [c["id"] for c in detail["chain"]] == [full["id"], inc1["id"], inc2["id"]]
    assert detail["restore"] == "passed" and detail["tables"] > 30
    leftovers = sql("SELECT datname FROM pg_database WHERE datname LIKE 'aiclub_verify_%%'")
    assert leftovers == []
    assert db_url.rsplit("/", 1)[1] not in json.dumps(detail)


async def test_tampered_file_fails_and_missing_restore_role_is_blocked(signed_in, sql, backup_env, monkeypatch):
    root, _, _ = await signed_in("super_admin")
    run = await _take(root, "full", sync_sheets=False)
    monkeypatch.delenv("RESTORE_ADMIN_URL")
    blocked = await _verify(root, run["id"])
    assert blocked["verify_status"] == "blocked" and "RESTORE_ADMIN_URL" in blocked["verify_detail"]["reason"]

    directory = Path(sql("SELECT file_path FROM backup_runs WHERE id = %s", (run["id"],), fetch="one")[0])
    with (directory / "db.dump").open("ab") as handle:
        handle.write(b"tampered")
    tampered = await _verify(root, run["id"])
    assert tampered["verify_status"] == "failed" and "checksum" in tampered["verify_detail"]["error"]


@pytest.fixture
def gpg_keys(tmp_path):
    if not shutil.which("gpg"):
        pytest.skip("gpg is required for encrypted backups")
    home = tmp_path / "gnupg"
    home.mkdir(mode=0o700)
    gpg = ["gpg", "--homedir", str(home), "--batch", "--quiet", "--passphrase", ""]
    subprocess.run([*gpg, "--quick-gen-key", "Backup Test <backup@test.invalid>", "ed25519", "cert", "never"], check=True)  # noqa: S603
    listing = subprocess.run([*gpg, "--list-keys", "--with-colons"], check=True, capture_output=True, text=True).stdout  # noqa: S603
    fpr = next(line.split(":")[9] for line in listing.splitlines() if line.startswith("fpr"))
    subprocess.run([*gpg, "--quick-add-key", fpr, "cv25519", "encr", "never"], check=True)  # noqa: S603
    public, secret = tmp_path / "public.asc", tmp_path / "secret.asc"
    public.write_bytes(subprocess.run([*gpg, "--armor", "--export", fpr], check=True, capture_output=True).stdout)  # noqa: S603
    secret.write_bytes(subprocess.run([*gpg, "--pinentry-mode", "loopback", "--armor", "--export-secret-keys", fpr],  # noqa: S603
                                      check=True, capture_output=True).stdout)
    secret.chmod(0o600)
    return public, secret


async def test_encrypted_chain_is_blocked_without_the_key_and_passes_with_it(signed_in, make_user, sql, backup_env,
                                                                             monkeypatch, gpg_keys):
    public, secret = gpg_keys
    monkeypatch.setenv("BACKUP_GPG_RECIPIENT_FILE", str(public))
    monkeypatch.setenv("BACKUP_ENCRYPTION", "required")
    root, _, _ = await signed_in("super_admin")
    full = await _take(root, "full", sync_sheets=False)
    make_user("student", member_id="STU-ENC", name="Encrypted")
    inc = await _take(root, "incremental", sync_sheets=False)
    assert full["encrypted"] and inc["encrypted"], (full["error"], inc["error"])
    directory = Path(sql("SELECT file_path FROM backup_runs WHERE id = %s", (inc["id"],), fetch="one")[0])
    stored = json.loads((directory / "manifest.json").read_text())["files"]
    assert stored and all(name.endswith(".gpg") for name in stored)
    assert b"STU-ENC" not in (directory / "tables" / "users.jsonl.gpg").read_bytes()

    blocked = await _verify(root, inc["id"])
    assert blocked["verify_status"] == "blocked" and "secret key" in blocked["verify_detail"]["reason"]
    monkeypatch.setenv("BACKUP_GPG_SECRET_KEY_FILE", str(secret))
    passed = await _verify(root, inc["id"])
    assert passed["verify_status"] == "passed", passed["verify_detail"]


async def test_required_encryption_without_a_key_fails_safely(signed_in, sql, backup_env, monkeypatch):
    monkeypatch.setenv("BACKUP_ENCRYPTION", "required")
    root, _, _ = await signed_in("super_admin")
    run = await _take(root, "full", sync_sheets=False)
    assert run["status"] == "failed" and "BACKUP_GPG_RECIPIENT_FILE" in run["error"]
    assert _checkpoint(sql)["run"] is None
    assert not (backup_env / "runs").exists() or not any((backup_env / "runs").iterdir())


async def test_sheets_step_is_skipped_when_not_configured(signed_in, backup_env):
    root, _, _ = await signed_in("super_admin")
    run = await _take(root, "full")
    assert run["status"] == "succeeded" and run["sync_sheets"] is True
    assert run["sheets_status"] == "skipped" and "not configured" in run["sheets_error"]
