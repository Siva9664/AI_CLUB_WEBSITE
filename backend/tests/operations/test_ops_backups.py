import asyncio
import re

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
