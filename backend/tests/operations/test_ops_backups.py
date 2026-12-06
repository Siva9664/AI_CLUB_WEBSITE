import asyncio
import hashlib
import re
import shutil
import subprocess

import pytest


async def _wait(api, run_id: str) -> dict:
    async with asyncio.timeout(240):
        while True:
            run = (await api.get(f"/api/v1/admin/backups/runs/{run_id}")).json()["run"]
            if run["status"] != "running":
                return run
            await asyncio.sleep(0.5)


async def test_backup_routes_validate_names(signed_in, monkeypatch, tmp_path):
    monkeypatch.setenv("BACKUP_DIRECTORY", str(tmp_path / "backups"))
    root, _, _ = await signed_in("super_admin")
    listing = (await root.get("/api/v1/admin/backups")).json()
    assert listing["items"] == [] and listing["directory"] == str(tmp_path / "backups")
    for name in ("../etc", "aiclub-20260101-000000-x%2F..", "not-a-backup"):
        assert (await root.post(f"/api/v1/admin/backups/{name}/verify")).status_code == 404
    assert (await root.post("/api/v1/admin/backups", json={"label": "Bad Label!"})).status_code == 422
    administrator, _, _ = await signed_in("administrator")
    assert (await administrator.get("/api/v1/admin/backups")).status_code == 403


def test_verify_only_ever_uses_isolated_mode():
    import inspect

    from app.services.system import backups

    source = inspect.getsource(backups)
    assert "--target-primary" not in source.replace("``--isolated``", "")
    assert '"--isolated"' in source


@pytest.mark.slow
async def test_backup_create_and_isolated_restore_check(signed_in, monkeypatch, tmp_path, private_storage, sql):
    monkeypatch.setenv("BACKUP_DIRECTORY", str(tmp_path / "backups"))
    private_storage.mkdir(parents=True, exist_ok=True)
    (private_storage / "keep.txt").write_text("media")
    root, actor, _ = await signed_in("super_admin")
    started = await root.post("/api/v1/admin/backups", json={"label": "pytest"})
    assert started.status_code == 202, started.text
    run = await _wait(root, started.json()["run"]["id"])
    assert run["status"] == "succeeded", run["detail"]
    name = run["detail"]["backup"]
    items = (await root.get("/api/v1/admin/backups")).json()["items"]
    assert [item["name"] for item in items] == [name] and items[0]["complete"] and items[0]["has_media"]
    verify = await root.post(f"/api/v1/admin/backups/{name}/verify")
    assert verify.status_code == 202
    checked = await _wait(root, verify.json()["run"]["id"])
    assert checked["status"] == "succeeded", checked["detail"]
    assert not re.search(r"://[^/\s@]*:[^/\s@*]+@", checked["detail"]["output"] + run["detail"]["output"])
    actions = {row[0] for row in sql("SELECT action FROM activity_logs WHERE actor_id = %s", (actor["id"],))}
    assert {"backup.requested", "backup.restore_check_requested"} <= actions



@pytest.fixture
def encrypted_backup(tmp_path):
    """A genuinely encrypted backup directory (throwaway key; the secret key is not made available)."""
    if not shutil.which("gpg"):
        pytest.skip("gpg is required for encrypted backups")
    backup = tmp_path / "backups" / "aiclub-20260101-000000-encrypted"
    backup.mkdir(parents=True)
    home = tmp_path / "gnupg"
    home.mkdir(mode=0o700)
    gpg = ["gpg", "--homedir", str(home), "--batch", "--quiet", "--passphrase", ""]
    subprocess.run([*gpg, "--quick-gen-key", "Backup Test <backup@test.invalid>", "ed25519", "cert", "never"], check=True)  # noqa: S603
    listing = subprocess.run([*gpg, "--list-keys", "--with-colons"], check=True, capture_output=True, text=True).stdout  # noqa: S603
    fpr = next(line.split(":")[9] for line in listing.splitlines() if line.startswith("fpr"))
    subprocess.run([*gpg, "--quick-add-key", fpr, "cv25519", "encr", "never"], check=True)  # noqa: S603
    plain = tmp_path / "db.dump"
    plain.write_bytes(b"not a real dump")
    subprocess.run([*gpg, "--trust-model", "always", "--recipient", fpr, "--output", str(backup / "db.dump.gpg"),  # noqa: S603
                    "--encrypt", str(plain)], check=True)
    (backup / "manifest.json").write_text('{"label": "encrypted", "encrypted": true}')
    sums = [f"{hashlib.sha256(item.read_bytes()).hexdigest()}  ./{item.name}" for item in sorted(backup.iterdir())]
    (backup / "SHA256SUMS").write_text("\n".join(sums) + "\n")
    return backup


async def test_encrypted_backup_is_listed_and_restore_check_is_blocked_without_key(signed_in, monkeypatch, encrypted_backup):
    """Without the private key the integrity is checked and the restore test is reported as blocked,
    never as succeeded."""
    monkeypatch.setenv("BACKUP_DIRECTORY", str(encrypted_backup.parent))
    monkeypatch.delenv("BACKUP_GPG_SECRET_KEY_FILE", raising=False)
    root, _, _ = await signed_in("super_admin")
    items = (await root.get("/api/v1/admin/backups")).json()["items"]
    assert [(item["name"], item["encrypted"]) for item in items] == [(encrypted_backup.name, True)]
    verify = await root.post(f"/api/v1/admin/backups/{encrypted_backup.name}/verify")
    assert verify.status_code == 202, verify.text
    run = await _wait(root, verify.json()["run"]["id"])
    assert run["status"] == "skipped" and run["detail"]["blocked"] is True, run["detail"]
    assert "Checksums verified" in run["detail"]["output"] and "well-formed" in run["detail"]["output"]
