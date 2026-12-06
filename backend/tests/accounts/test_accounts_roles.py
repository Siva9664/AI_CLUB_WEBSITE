async def test_permission_catalog_and_system_roles(signed_in):
    root, _, _ = await signed_in("super_admin")
    catalog = {item["key"] for item in (await root.get("/api/v1/admin/permissions")).json()["items"]}
    assert {"admins:manage", "backup:manage", "community:moderate"} <= catalog
    listed = {item["key"]: item for item in (await root.get("/api/v1/admin/roles")).json()["items"]}
    assert {"super_admin", "administrator", "student", "community_moderator"} <= set(listed)


async def test_custom_role_lifecycle_propagates_permissions(signed_in, sql):
    root, actor, _ = await signed_in("super_admin")
    created = await root.post("/api/v1/admin/roles", json={"key": "news_desk", "name": "News Desk", "permissions": ["content:news"]})
    assert created.status_code == 201, created.text
    account = await root.post("/api/v1/admin/accounts", json={"member_id": "STAFF-NEWS", "email": "news@example.test",
                                                              "name": "News Writer", "role_key": "news_desk"})
    assert account.status_code == 201, account.text
    staff_id = account.json()["account"]["id"]
    updated = await root.patch("/api/v1/admin/roles/news_desk", json={"permissions": ["content:news", "media:manage"]})
    assert updated.status_code == 200, updated.text
    stored = sql("SELECT permissions, role FROM users WHERE id = %s", (staff_id,), fetch="one")
    assert sorted(stored[0]) == ["content:news", "media:manage"] and stored[1] == "admin"
    assert (await root.delete("/api/v1/admin/roles/news_desk")).status_code == 409
    sql("DELETE FROM users WHERE id = %s", (staff_id,))
    assert (await root.delete("/api/v1/admin/roles/news_desk")).status_code == 204
    actions = {row[0] for row in sql("SELECT action FROM activity_logs WHERE actor_id = %s", (actor["id"],))}
    assert {"role.created", "role.updated", "role.deleted"} <= actions


async def test_role_rules(signed_in):
    root, _, _ = await signed_in("super_admin")
    assert (await root.delete("/api/v1/admin/roles/administrator")).status_code == 409
    assert (await root.patch("/api/v1/admin/roles/super_admin", json={"permissions": ["audit:read"]})).status_code == 409
    assert (await root.patch("/api/v1/admin/roles/student", json={"permissions": ["audit:read"]})).status_code == 422
    for permissions in (["platform:super-admin"], ["not:real"], ["*"]):
        response = await root.post("/api/v1/admin/roles", json={"key": "bad_role", "name": "Bad", "permissions": permissions})
        assert response.status_code == 422, permissions
    assert (await root.post("/api/v1/admin/roles", json={"key": "Bad Key", "name": "Bad"})).status_code == 422


async def test_roles_require_roles_permission(signed_in):
    for role in ("administrator", "content_editor", "student"):
        api, _, _ = await signed_in(role)
        assert (await api.get("/api/v1/admin/roles")).status_code == 403
        assert (await api.post("/api/v1/admin/roles", json={"key": "sneaky", "name": "Sneaky"})).status_code == 403
