import re

from app.services import email


async def test_health_and_readiness(client):
    assert (await client.get("/api/v1/health/live")).json()["status"] == "ok"
    ready = await client.get("/api/health/ready")
    assert ready.status_code == 200 and ready.json()["database"] == "available"


async def test_login_by_member_id_email_and_register_number(client, make_user):
    user, password = make_user("student", member_id="AIC-1001", email="kavya@example.test", roll_number="714022104001")
    for identifier in ("AIC-1001", "aic-1001", "KAVYA@example.test", "714022104001"):
        fresh = type(client)(client.http)
        client.http.cookies.clear()
        logged = await fresh.login(identifier, password)
        assert logged["id"] == user["id"]
    me = await client.get("/api/v1/auth/me")
    assert me.status_code == 200 and me.json()["user"]["member_id"] == "AIC-1001"
    assert "password_hash" not in me.text


async def test_login_redirects_by_role_and_legacy_path_works(client, make_user):
    admin, password = make_user("super_admin", member_id="ADMIN-1")
    response = await client.post("/api/auth/login", json={"identifier": "ADMIN-1", "password": password})
    assert response.status_code == 200
    assert response.json()["redirect"] == "/admin/dashboard"


async def test_wrong_password_is_audited_and_generic(client, make_user, sql):
    make_user("student", member_id="AIC-2")
    response = await client.post("/api/v1/auth/login", json={"identifier": "AIC-2", "password": "nope"})
    assert response.status_code == 401
    assert response.json()["error"] == "The identifier or password is incorrect."
    rows = sql("SELECT action, status FROM activity_logs ORDER BY created_at")
    assert ("auth.login_failed", "failure") in rows


async def test_ambiguous_identifier_never_logs_in(client, make_user):
    _, password = make_user("student", member_id="DUP-1", email="shared@example.test")
    make_user("student", member_id="shared@example.test", email="other@example.test", password=password)
    response = await client.post("/api/v1/auth/login", json={"identifier": "shared@example.test", "password": password})
    assert response.status_code == 401


async def test_inactive_account_is_blocked(client, make_user):
    _, password = make_user("student", member_id="AIC-3", status="suspended")
    response = await client.post("/api/v1/auth/login", json={"identifier": "AIC-3", "password": password})
    assert response.status_code == 403


async def test_account_lockout_after_ten_failures(client, make_user):
    _, password = make_user("student", member_id="AIC-4")
    for _ in range(10):
        assert (await client.post("/api/v1/auth/login", json={"identifier": "AIC-4", "password": "bad"})).status_code == 401
    blocked = await client.post("/api/v1/auth/login", json={"identifier": "AIC-4", "password": password})
    assert blocked.status_code == 429


async def test_csrf_required_for_writes(client):
    response = await client.http.post("/api/v1/auth/login", json={"identifier": "x", "password": "y"})
    assert response.status_code == 403 and response.json()["code"] == "CSRF_INVALID"


async def test_first_login_password_change_gate(client, make_user):
    _, password = make_user("student", member_id="AIC-5", must_change_password=True, name="Arun Kumar")
    body = (await client.post("/api/v1/auth/login", json={"identifier": "AIC-5", "password": password})).json()
    assert body["redirect"] == "/change-password"
    weak = await client.post("/api/v1/auth/change-password", json={"currentPassword": password, "newPassword": "short"})
    assert weak.status_code == 422
    changed = await client.post("/api/v1/auth/change-password",
                                json={"currentPassword": password, "newPassword": "Brand-New-Pass-2026"})
    assert changed.status_code == 200
    me = (await client.get("/api/v1/auth/me")).json()["user"]
    assert me["must_change_password"] is False


async def test_logout_revokes_session(client, make_user, sql):
    _, password = make_user("student", member_id="AIC-6")
    await client.login("AIC-6", password)
    assert (await client.post("/api/v1/auth/logout")).status_code == 200
    assert (await client.get("/api/v1/auth/me")).status_code == 401
    assert ("auth.logout",) in sql("SELECT action FROM activity_logs")


async def test_password_reset_flow_uses_queue_and_single_use_token(client, make_user, sql, monkeypatch):
    user, _ = make_user("student", member_id="AIC-7", email="reset@example.test")
    unknown = await client.post("/api/v1/auth/forgot-password", json={"identifier": "nobody"})
    known = await client.post("/api/v1/auth/forgot-password", json={"identifier": "AIC-7"})
    assert unknown.json() == known.json()
    queued = sql("SELECT to_address, body_text, status FROM email_outbox")
    assert len(queued) == 1 and queued[0][0] == "reset@example.test" and queued[0][2] == "queued"
    token = re.search(r"token=([\w-]+)", queued[0][1]).group(1)
    assert (await client.post("/api/v1/auth/reset-password", json={"token": token, "newPassword": "weak"})).status_code == 422
    # A rejected weak password must not burn the token.
    ok = await client.post("/api/v1/auth/reset-password", json={"token": token, "newPassword": "Reset-Works-2026"})
    assert ok.status_code == 200
    again = await client.post("/api/v1/auth/reset-password", json={"token": token, "newPassword": "Reset-Works-2027"})
    assert again.status_code == 400
    assert (await client.post("/api/v1/auth/login", json={"identifier": "AIC-7", "password": "Reset-Works-2026"})).status_code == 200
    assert email.transport() == "file"
