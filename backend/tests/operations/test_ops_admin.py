import csv
import io

import pytest


async def test_settings_update_history_and_validation(signed_in, sql, client):
    admin, actor, _ = await signed_in("administrator")
    listing = {item["key"]: item for item in (await admin.get("/api/v1/admin/settings")).json()["items"]}
    assert listing["registration.enabled"]["value"] is False and listing["registration.enabled"]["is_set"] is True
    assert listing["assessments.marks_visible_default"]["is_public"] is False
    changed = await admin.put("/api/v1/admin/settings/contact.email", json={"value": "club@example.test"})
    assert changed.status_code == 200, changed.text
    assert (await admin.put("/api/v1/admin/settings/contact.email", json={"value": "club@example.test"})).json()["setting"]["changed"] is False
    for key, value in (
        ("contact.email", "nope"),
        ("registration.enabled", "yes"),
        ("smtp.password", "x"),
        ("unknown.key", "x"),
        ("navigation.items", [{"label": "x", "href": "javascript:alert(1)"}]),
        ("branding.themeColor", "red"),
    ):
        assert (await admin.put(f"/api/v1/admin/settings/{key}", json={"value": value})).status_code == 422, key
    history = (await admin.get("/api/v1/admin/settings/history", params={"key": "contact.email"})).json()
    assert history["total"] == 1 and history["items"][0]["new_value"] == "club@example.test" and history["items"][0]["changed_by"] == actor["id"]
    assert ("setting.updated", actor["id"]) in sql("SELECT action, actor_id FROM activity_logs")


async def test_audit_search_filters_sort_and_export(signed_in, sql):
    admin, actor, _ = await signed_in("administrator")
    await admin.put("/api/v1/admin/settings/site.name", json={"value": "SIET AI Club"})
    await admin.put("/api/v1/admin/settings/contact.email", json={"value": "bad"})
    found = (await admin.get("/api/v1/admin/audit-logs", params={"action": "setting.*", "actor_id": actor["id"]})).json()
    assert found["total"] >= 1 and all(item["action"].startswith("setting.") for item in found["items"])
    by_action = (await admin.get("/api/v1/admin/audit-logs", params={"sort": "action", "order": "asc"})).json()["items"]
    assert [item["action"] for item in by_action] == sorted(item["action"] for item in by_action)
    assert (await admin.get("/api/v1/admin/audit-logs", params={"sort": "details"})).status_code == 422
    facets = (await admin.get("/api/v1/admin/audit-logs/facets")).json()
    assert facets
    export = await admin.get("/api/v1/admin/audit-logs/export", params={"format": "csv", "action": "setting.*"})
    assert export.status_code == 200 and "attachment" in export.headers["content-disposition"]
    records = list(csv.reader(io.StringIO(export.content.decode("utf-8-sig"))))
    assert records[0][0] == "Time (UTC)" and len(records) >= 2
    assert ("audit.exported", actor["id"]) in sql("SELECT action, actor_id FROM activity_logs")


async def test_dashboard_counts_are_real(signed_in, make_user):
    admin, _, _ = await signed_in("administrator")
    make_user("student", member_id="AIC-DB1")
    make_user("student", member_id="AIC-DB2", status="suspended")
    body = (await admin.get("/api/v1/admin/dashboard")).json()
    assert body["accounts"]["students_total"] == 2 and body["accounts"]["students_suspended"] == 1
    assert body["accounts"]["staff_total"] == 1 and body["recent_activity_visible"] is True
    moderator, _, _ = await signed_in("community_moderator")
    limited = (await moderator.get("/api/v1/admin/dashboard")).json()
    assert limited["recent_activity"] == [] and limited["recent_activity_visible"] is False
    learner, _, _ = await signed_in("student")
    assert (await learner.get("/api/v1/admin/dashboard")).status_code == 403


async def test_system_health(signed_in):
    admin, _, _ = await signed_in("administrator")
    body = (await admin.get("/api/v1/admin/system/health")).json()
    assert body["checks"]["database"] == "ok" and body["checks"]["migrations"] == "ok"
    assert body["migrations"]["alembic_version"] == body["migrations"]["alembic_head"]
    assert body["database"]["latency_ms"] >= 0 and "transport" in body["email"]


# Endpoint -> permission it requires. Each row is checked against every system role.
MATRIX = [
    ("GET", "/api/v1/admin/accounts", "admins:manage"),
    ("GET", "/api/v1/admin/students", "users:manage-students"),
    ("GET", "/api/v1/admin/roles", "roles:manage"),
    ("GET", "/api/v1/admin/audit-logs", "audit:read"),
    ("GET", "/api/v1/admin/settings", "settings:manage"),
    ("GET", "/api/v1/admin/notifications", "notifications:send"),
    ("GET", "/api/v1/admin/announcements", "announcements:manage"),
    ("GET", "/api/v1/admin/email/summary", "email:manage"),
    ("GET", "/api/v1/admin/community/summary", "community:moderate"),
    ("GET", "/api/v1/admin/system/health", "system:health"),
    ("GET", "/api/v1/admin/backups", "backup:run"),
    ("GET", "/api/v1/admin/backups/sheets", "backup:run"),
]
ROLES = ["super_admin", "administrator", "content_editor", "assessment_manager", "evaluator", "community_moderator", "student"]


@pytest.mark.parametrize("role", ROLES)
async def test_permission_matrix(role, signed_in, private_storage, monkeypatch, tmp_path):
    from app.core.permissions import SUPER_ADMIN, SYSTEM_ROLES

    monkeypatch.setenv("BACKUP_DIRECTORY", str(tmp_path / "backups"))
    held = next(item["permissions"] for item in SYSTEM_ROLES if item["key"] == role)
    api, _, _ = await signed_in(role)
    for method, path, permission in MATRIX:
        response = await api.request(method, path)
        allowed = SUPER_ADMIN in held or permission in held
        assert response.status_code == (200 if allowed else 403), (role, path, response.status_code)
