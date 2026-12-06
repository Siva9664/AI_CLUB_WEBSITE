import asyncio
import json

SUPER = "platform:super-admin"


async def test_create_staff_account_with_role_and_temporary_password(signed_in, sql, client):
    admin, actor, _ = await signed_in("super_admin")
    response = await admin.post(
        "/api/v1/admin/accounts",
        json={"member_id": "ADM-EDITOR", "email": "Editor@Example.test", "name": "Content Person", "role_key": "content_editor"},
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert response.headers["cache-control"] == "private, no-store"
    password = body["temporary_password"]
    assert len(password) >= 12
    account = body["account"]
    assert account["email"] == "editor@example.test"
    assert account["role_key"] == "content_editor" and account["must_change_password"] is True
    role_perms = json.loads(json.dumps(sql("SELECT permissions FROM roles WHERE key = 'content_editor'", fetch="one")[0]))
    assert account["permissions"] == sorted(role_perms)
    stored = sql("SELECT role, permissions, must_change_password FROM users WHERE id = %s", (account["id"],), fetch="one")
    assert stored[0] == "admin" and sorted(stored[1]) == sorted(role_perms) and stored[2] is True
    login = await client.post("/api/v1/auth/login", json={"identifier": "ADM-EDITOR", "password": password})
    assert login.status_code == 200 and login.json()["redirect"] == "/change-password"
    assert ("staff.created", actor["id"]) in sql("SELECT action, actor_id FROM activity_logs")


async def test_duplicate_identity_rejected(signed_in, make_user):
    admin, _, _ = await signed_in("super_admin")
    make_user("student", member_id="AIC-77", email="taken@example.test", roll_number="714000000077")
    for payload, field in (
        ({"member_id": "aic-77", "email": "new@example.test"}, "member_id"),
        ({"member_id": "ADM-NEW", "email": "TAKEN@example.test"}, "email"),
        ({"member_id": "714000000077", "email": "new2@example.test"}, "member_id"),
    ):
        response = await admin.post("/api/v1/admin/accounts", json={**payload, "name": "Someone", "role_key": "evaluator"})
        assert response.status_code == 409, response.text
        assert field in response.json()["fields"]


async def test_cannot_grant_permissions_not_held(signed_in):
    admin, _, _ = await signed_in("administrator")
    for role in ("super_admin",):
        response = await admin.post(
            "/api/v1/admin/accounts", json={"member_id": "ADM-X1", "email": "x1@example.test", "name": "Escalation", "role_key": role}
        )
        assert response.status_code == 403
        assert response.json()["code"] == "PERMISSION_ESCALATION"
    ok = await admin.post(
        "/api/v1/admin/accounts", json={"member_id": "ADM-X2", "email": "x2@example.test", "name": "Evaluator", "role_key": "evaluator"}
    )
    assert ok.status_code == 201


async def test_student_role_cannot_be_used_for_staff(signed_in):
    admin, _, _ = await signed_in("super_admin")
    response = await admin.post(
        "/api/v1/admin/accounts", json={"member_id": "ADM-S", "email": "s@example.test", "name": "Wrong Role", "role_key": "student"}
    )
    assert response.status_code == 422 and response.json()["code"] == "INVALID_ROLE"


async def test_administrator_cannot_manage_super_admin(signed_in, make_user):
    admin, _, _ = await signed_in("administrator")
    target, _ = make_user("super_admin", member_id="ADM-ROOT2")
    for method, path in (("post", "suspend"), ("post", "reset-password")):
        response = await getattr(admin, method)(f"/api/v1/admin/accounts/{target['id']}/{path}")
        assert response.status_code == 403
    assert (await admin.delete(f"/api/v1/admin/accounts/{target['id']}")).status_code == 403


async def test_list_search_filter_paginate(signed_in, make_user):
    admin, _, _ = await signed_in("super_admin", name="Zed Root")
    for index in range(5):
        make_user("evaluator", member_id=f"EVAL-{index}", name=f"Evaluator {index}")
    make_user("content_editor", member_id="EDIT-1", name="Editor One", status="suspended")
    make_user("student", member_id="STU-NOT-STAFF")
    page = (await admin.get("/api/v1/admin/accounts", params={"page_size": 3})).json()
    assert page["total"] == 7 and len(page["items"]) == 3 and page["page"] == 1
    assert all(item["role"] == "admin" for item in page["items"])
    evaluators = (await admin.get("/api/v1/admin/accounts", params={"role_key": "evaluator"})).json()
    assert evaluators["total"] == 5
    suspended = (await admin.get("/api/v1/admin/accounts", params={"status": "suspended"})).json()
    assert [item["member_id"] for item in suspended["items"]] == ["EDIT-1"]
    found = (await admin.get("/api/v1/admin/accounts", params={"q": "eval-3"})).json()
    assert [item["member_id"] for item in found["items"]] == ["EVAL-3"]


async def test_role_change_updates_permissions_and_revokes_sessions(signed_in, sql):
    admin, _, _ = await signed_in("super_admin")
    staff_client, staff_user, _ = await signed_in("evaluator")
    assert (await staff_client.get("/api/v1/auth/me")).status_code == 200
    response = await admin.patch(f"/api/v1/admin/accounts/{staff_user['id']}", json={"role_key": "community_moderator", "name": "Mod Person"})
    assert response.status_code == 200, response.text
    assert response.json()["account"]["permissions"] == ["community:moderate"]
    assert sql("SELECT permissions, role_key FROM users WHERE id = %s", (staff_user["id"],), fetch="one") == (
        ["community:moderate"],
        "community_moderator",
    )
    assert (await staff_client.get("/api/v1/auth/me")).status_code == 401


async def test_suspend_reactivate_and_reset_password(signed_in, sql, client):
    admin, _, _ = await signed_in("super_admin")
    staff_client, staff_user, old_password = await signed_in("evaluator")
    suspended = await admin.post(f"/api/v1/admin/accounts/{staff_user['id']}/suspend")
    assert suspended.status_code == 200 and suspended.json()["account"]["status"] == "suspended"
    assert (await staff_client.get("/api/v1/auth/me")).status_code == 401
    assert (await client.post("/api/v1/auth/login", json={"identifier": staff_user["member_id"], "password": old_password})).status_code == 403
    assert (await admin.post(f"/api/v1/admin/accounts/{staff_user['id']}/reactivate")).json()["account"]["status"] == "active"
    reset = await admin.post(f"/api/v1/admin/accounts/{staff_user['id']}/reset-password")
    assert reset.status_code == 200
    temporary = reset.json()["temporary_password"]
    assert len(temporary) >= 12 and temporary != old_password
    assert sql("SELECT must_change_password FROM users WHERE id = %s", (staff_user["id"],), fetch="one")[0] is True
    assert (await client.post("/api/v1/auth/login", json={"identifier": staff_user["member_id"], "password": old_password})).status_code == 401
    login = await client.post("/api/v1/auth/login", json={"identifier": staff_user["member_id"], "password": temporary})
    assert login.json()["redirect"] == "/change-password"
    audit_row = sql("SELECT details FROM activity_logs WHERE action = 'staff.password_reset'", fetch="one")[0]
    assert temporary not in json.dumps(audit_row)


async def test_self_protection(signed_in):
    admin, actor, _ = await signed_in("super_admin")
    assert (await admin.post(f"/api/v1/admin/accounts/{actor['id']}/suspend")).status_code == 400
    assert (await admin.delete(f"/api/v1/admin/accounts/{actor['id']}")).status_code == 400
    assert (await admin.patch(f"/api/v1/admin/accounts/{actor['id']}", json={"role_key": "administrator"})).status_code == 400
    assert (await admin.post(f"/api/v1/admin/accounts/{actor['id']}/reset-password")).status_code == 400


async def test_delete_staff_account(signed_in, sql):
    admin, _, _ = await signed_in("super_admin")
    _, other, _ = await signed_in("evaluator")
    assert (await admin.delete(f"/api/v1/admin/accounts/{other['id']}")).status_code == 204
    assert sql("SELECT count(*) FROM users WHERE id = %s", (other["id"],), fetch="one")[0] == 0
    assert (await admin.delete(f"/api/v1/admin/accounts/{other['id']}")).status_code == 404


def _active_super_admins(sql) -> int:
    return sql(
        """SELECT count(*) FROM users WHERE role = 'admin' AND status = 'active'
                  AND permissions @> '["platform:super-admin"]'::jsonb""",
        fetch="one",
    )[0]


def _synchronise_lock_entry(monkeypatch, parties: int = 2):
    """Make concurrent requests reach the invariant check together (after authentication)."""
    from app.services.accounts import policy

    barrier = asyncio.Barrier(parties)
    real = policy.lock_active_super_admins

    async def synchronised(db):
        await asyncio.wait_for(barrier.wait(), timeout=10)
        return await real(db)

    monkeypatch.setattr(policy, "lock_active_super_admins", synchronised)


async def test_concurrent_cross_suspension_keeps_one_super_admin(signed_in, sql, monkeypatch):
    first, first_user, _ = await signed_in("super_admin")
    second, second_user, _ = await signed_in("super_admin")
    _synchronise_lock_entry(monkeypatch)
    results = await asyncio.gather(
        first.post(f"/api/v1/admin/accounts/{second_user['id']}/suspend"),
        second.post(f"/api/v1/admin/accounts/{first_user['id']}/suspend"),
    )
    codes = sorted(response.status_code for response in results)
    assert codes == [200, 409], [r.text for r in results]
    loser = next(r for r in results if r.status_code == 409)
    assert loser.json()["code"] == "FINAL_SUPER_ADMIN"
    assert _active_super_admins(sql) == 1


async def test_concurrent_delete_and_demote_keep_one_super_admin(signed_in, sql, monkeypatch):
    first, first_user, _ = await signed_in("super_admin")
    second, second_user, _ = await signed_in("super_admin")
    _synchronise_lock_entry(monkeypatch)
    results = await asyncio.gather(
        first.delete(f"/api/v1/admin/accounts/{second_user['id']}"),
        second.patch(f"/api/v1/admin/accounts/{first_user['id']}", json={"role_key": "administrator"}),
    )
    assert sorted(r.status_code for r in results) in ([200, 409], [204, 409]), [r.text for r in results]
    assert _active_super_admins(sql) == 1


async def test_final_super_admin_guard_rejects_with_409(make_user, sql):
    """Service-level check: an acting super admin who is not (or no longer) counted cannot remove the last one."""
    import pytest
    from fastapi import HTTPException

    from app.core.database import SessionFactory
    from app.services.accounts import staff, users

    target, _ = make_user("super_admin", member_id="ADM-ONLY")
    outsider = {"id": "00000000-0000-0000-0000-000000000000", "role": "admin", "permissions": [SUPER]}
    for operation in (
        lambda db: users.change_status(db, outsider, target["id"], "admin", "suspended", "staff"),
        lambda db: users.delete_account(db, outsider, target["id"], "admin", "staff"),
        lambda db: staff.update_staff(db, outsider, target["id"], {"role_key": "administrator"}),
    ):
        async with SessionFactory() as db:
            with pytest.raises(HTTPException) as caught:
                await operation(db)
            await db.rollback()
        assert caught.value.status_code == 409
        assert caught.value.headers["X-Error-Code"] == "FINAL_SUPER_ADMIN"
    assert _active_super_admins(sql) == 1


async def test_staff_listing_sorts_and_filters(signed_in, make_user):
    admin, _, _ = await signed_in("super_admin", name="Zed Root")
    make_user("evaluator", name="Anu Evaluator", member_id="STAFF-A")
    make_user("content_editor", name="Mani Editor", member_id="STAFF-M", status="suspended")
    names = [item["name"] for item in (await admin.get("/api/v1/admin/accounts", params={"sort": "name"})).json()["items"]]
    assert names == sorted(names, key=str.lower) and names[0] == "Anu Evaluator"
    reverse = [item["name"] for item in (await admin.get("/api/v1/admin/accounts", params={"sort": "name", "order": "desc"})).json()["items"]]
    assert reverse == list(reversed(names))
    suspended = (await admin.get("/api/v1/admin/accounts", params={"status": "suspended"})).json()
    assert [item["member_id"] for item in suspended["items"]] == ["STAFF-M"]
    assert (await admin.get("/api/v1/admin/accounts", params={"sort": "password_hash"})).status_code == 422
