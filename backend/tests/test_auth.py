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


async def _fail(client, identifier: str, times: int) -> None:
    for _ in range(times):
        assert (await client.post("/api/v1/auth/login", json={"identifier": identifier, "password": "bad"})).status_code == 401


def _age_failures(sql, seconds: int) -> None:
    sql("UPDATE rate_limit_counters SET updated_at = updated_at - make_interval(secs => %s)", (seconds,))


def test_failure_delay_grows_and_is_capped():
    from app.services.auth import MAX_DELAY, failure_delay

    assert [failure_delay(n) for n in range(5)] == [0] * 5
    assert [failure_delay(n) for n in (5, 6, 7, 8)] == [1, 2, 4, 8]
    assert failure_delay(500) == MAX_DELAY == 60
    assert failure_delay(1, free=1) == 1


async def test_failed_sign_ins_slow_down_but_never_lock_the_account(client, make_user, sql):
    _, password = make_user("student", member_id="AIC-4")
    await _fail(client, "AIC-4", 5)
    waiting = await client.post("/api/v1/auth/login", json={"identifier": "AIC-4", "password": password})
    assert waiting.status_code == 429 and 1 <= int(waiting.headers["Retry-After"]) <= 60
    assert "seconds" in waiting.json()["error"]
    _age_failures(sql, 61)  # the delay (never longer than a minute) has passed
    assert (await client.login("AIC-4", password))["member_id"] == "AIC-4"
    # Success forgets the failures: the next wrong password is not delayed.
    assert (await client.post("/api/v1/auth/login", json={"identifier": "AIC-4", "password": "bad"})).status_code == 401


async def test_one_busy_network_never_blocks_a_correct_password(client, make_user, sql, monkeypatch):
    """Everyone on campus shares one IP: many failures from it must not stop other people signing in."""
    from app.services import auth

    monkeypatch.setattr(auth, "IP_FAILURE_LIMIT", 3)
    _, password = make_user("student", member_id="AIC-5")
    make_user("student", member_id="AIC-6")
    for identifier in ("nobody-1", "nobody-2", "nobody-3", "nobody-4"):
        await _fail(client, identifier, 1)
    assert (await client.login("AIC-5", password))["member_id"] == "AIC-5"
    # On a busy network an account's delay starts after its first failure instead of its fifth.
    await _fail(client, "AIC-6", 1)
    assert (await client.post("/api/v1/auth/login", json={"identifier": "AIC-6", "password": "bad"})).status_code == 429


async def test_administrator_can_unlock_a_delayed_account(client, make_user, sql):
    student, password = make_user("student", member_id="AIC-7")
    admin, admin_password = make_user("super_admin", member_id="ADMIN-7")
    await _fail(client, "AIC-7", 5)
    assert (await client.post("/api/v1/auth/login", json={"identifier": "AIC-7", "password": password})).status_code == 429
    await client.login("ADMIN-7", admin_password)
    unlocked = await client.post(f"/api/v1/admin/students/{student['id']}/unlock")
    assert unlocked.status_code == 200 and unlocked.json()["ok"] is True
    assert sql("SELECT count(*) FROM activity_logs WHERE action = 'student.sign_in_unlocked'", fetch="one")[0] == 1
    await client.post("/api/v1/auth/logout")
    client.csrf = None
    assert (await client.login("AIC-7", password))["member_id"] == "AIC-7"


async def test_unlock_requires_permission_and_matches_the_role(client, make_user):
    student, _ = make_user("student", member_id="AIC-8")
    other, other_password = make_user("student", member_id="AIC-9")
    await client.login("AIC-9", other_password)
    assert (await client.post(f"/api/v1/admin/students/{student['id']}/unlock")).status_code == 403
    await client.post("/api/v1/auth/logout")
    client.csrf = None
    _, admin_password = make_user("super_admin", member_id="ADMIN-8")
    await client.login("ADMIN-8", admin_password)
    assert (await client.post(f"/api/v1/admin/accounts/{student['id']}/unlock")).status_code == 404


async def test_csrf_required_for_writes(client):
    response = await client.http.post("/api/v1/auth/login", json={"identifier": "x", "password": "y"})
    assert response.status_code == 403 and response.json()["code"] == "CSRF_INVALID"


async def test_first_login_password_change_gate(client, make_user):
    _, password = make_user("student", member_id="AIC-5", must_change_password=True, name="Arun Kumar", roll_number="21AD077")
    body = (await client.post("/api/v1/auth/login", json={"identifier": "AIC-5", "password": password})).json()
    assert body["redirect"] == "/change-password"
    weak = await client.post("/api/v1/auth/change-password", json={"currentPassword": password, "newPassword": "short"})
    assert weak.status_code == 422
    for rejected in ("baseball", "aic-5-secret", "kumar-2026", "21ad077-key", "aic-5@home"):
        response = await client.post("/api/v1/auth/change-password", json={"currentPassword": password, "newPassword": rejected})
        assert response.status_code == 422 and response.headers["X-Error-Code"] == "WEAK_PASSWORD", rejected
    changed = await client.post("/api/v1/auth/change-password", json={"currentPassword": password, "newPassword": "Brand-New-Pass-2026"})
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
    user, _ = make_user("student", member_id="AIC-7", email="reset@example.test", roll_number="22CS019")
    unknown = await client.post("/api/v1/auth/forgot-password", json={"identifier": "nobody"})
    known = await client.post("/api/v1/auth/forgot-password", json={"identifier": "AIC-7"})
    assert unknown.json() == known.json()
    queued = sql("SELECT to_address, body_text, status FROM email_outbox")
    assert len(queued) == 1 and queued[0][0] == "reset@example.test" and queued[0][2] == "queued"
    token = re.search(r"token=([\w-]+)", queued[0][1]).group(1)
    assert (await client.post("/api/v1/auth/reset-password", json={"token": token, "newPassword": "weak"})).status_code == 422
    for rejected in ("sunshine", "reset-me-please", "aic7-new-pass", "22CS019-pass"):
        assert (await client.post("/api/v1/auth/reset-password", json={"token": token, "newPassword": rejected})).status_code == 422, rejected
    # A rejected weak password must not burn the token.
    ok = await client.post("/api/v1/auth/reset-password", json={"token": token, "newPassword": "Kettle-Orbit-2026"})
    assert ok.status_code == 200
    again = await client.post("/api/v1/auth/reset-password", json={"token": token, "newPassword": "Kettle-Orbit-2027"})
    assert again.status_code == 400
    assert (await client.post("/api/v1/auth/login", json={"identifier": "AIC-7", "password": "Kettle-Orbit-2026"})).status_code == 200
    assert email.transport() == "file"


async def test_forgot_password_is_limited_per_account_not_per_campus_network(client, make_user):
    for index in range(8):
        make_user("student", member_id=f"AIC-F{index}", email=f"f{index}@example.test")
    for _ in range(5):
        assert (await client.post("/api/v1/auth/forgot-password", json={"identifier": "AIC-F0"})).status_code == 200
    assert (await client.post("/api/v1/auth/forgot-password", json={"identifier": "AIC-F0"})).status_code == 429
    for index in range(1, 8):  # 7 other students on the same network: none is blocked by AIC-F0's requests
        response = await client.post("/api/v1/auth/forgot-password", json={"identifier": f"AIC-F{index}"})
        assert response.status_code == 200


async def test_session_probe_never_answers_401(client, make_user):
    signed_out = await client.get("/api/v1/auth/session")
    assert signed_out.status_code == 200 and signed_out.json() == {"user": None}
    assert signed_out.headers["Cache-Control"].startswith("private, no-store") or "no-store" in signed_out.headers["Cache-Control"]
    _, password = make_user("student", member_id="AIC-S1")
    await client.login("AIC-S1", password)
    signed_in = await client.get("/api/v1/auth/session")
    assert signed_in.status_code == 200 and signed_in.json()["user"]["member_id"] == "AIC-S1"
    assert "password_hash" not in signed_in.text
    assert (await client.get("/api/v1/auth/me")).status_code == 200
