import uuid

import pytest


@pytest.fixture(autouse=True)
def mailbox(tmp_path, monkeypatch):
    from app.services import email

    monkeypatch.setattr(email, "MAILBOX", tmp_path / "mailbox")
    return tmp_path / "mailbox"


async def _deliver():
    from app.core.database import SessionFactory
    from app.services import email

    async with SessionFactory() as db:
        return await email.deliver_due(db)


async def test_summary_reports_transport_without_secrets(signed_in, monkeypatch):
    from app.core.config import settings

    monkeypatch.setattr(settings, "smtp_username", "mailer-user")
    monkeypatch.setattr(settings, "smtp_password", "do-not-leak-this")
    admin, _, _ = await signed_in("administrator")
    response = await admin.get("/api/v1/admin/email/summary")
    assert response.status_code == 200
    body = response.json()
    assert body["transport"] == "file" and body["delivery_enabled"] is False
    assert "EMAIL_DELIVERY_ENABLED" in body["smtp"]["missing"] and body["smtp"]["authentication"] is True
    assert "do-not-leak-this" not in response.text and "mailer-user" not in response.text


async def test_templates_edit_validation_and_preview(signed_in, sql):
    admin, actor, _ = await signed_in("administrator")
    keys = {item["key"] for item in (await admin.get("/api/v1/admin/email/templates")).json()["items"]}
    assert {"auth.password_reset", "account.created", "announcement.general", "system.test"} <= keys
    base = "/api/v1/admin/email/templates/auth.password_reset"
    assert (await admin.put(base, json={"subject": "Reset", "body_text": "Hi {name}"})).json()["code"] == "INVALID_TEMPLATE"
    assert (await admin.put(base, json={"subject": "Reset", "body_text": "{reset_url} {password}"})).status_code == 422
    assert (await admin.put(base, json={"subject": "Reset", "body_text": "{reset_url.__class__}"})).status_code == 422
    assert (await admin.put(base, json={"subject": "Reset", "body_text": "{reset_url!r}"})).status_code == 422
    saved = await admin.put(base, json={"subject": "Reset your password", "body_text": "Hello {name},\n\nOpen {reset_url} within 30 minutes."})
    assert saved.status_code == 200, saved.text
    assert saved.json()["template"]["updated_by"] == actor["id"]
    preview = await admin.post("/api/v1/admin/email/templates/announcement.general/preview",
                               json={"body_text": "Hi {name}: {body}", "context": {"name": "Kavya"}})
    assert preview.json()["body_text"] == "Hi Kavya: [body]"
    assert ("email.template_updated", actor["id"]) in sql("SELECT action, actor_id FROM activity_logs")
    assert (await admin.get("/api/v1/admin/email/templates/missing.key")).status_code == 404


async def test_queue_retry_cancel_delivery_log_and_redaction(signed_in, sql, mailbox, monkeypatch):
    from app.services import email

    admin, actor, _ = await signed_in("administrator")
    test = await admin.post("/api/v1/admin/email/test", json={"to": "ops@example.test"})
    assert test.status_code == 201, test.text
    message_id = test.json()["message"]["id"]
    assert test.json()["message"]["status"] == "queued"
    assert (await admin.post("/api/v1/admin/email/test", json={"to": "not-an-address"})).status_code == 422

    def broken(message, message_id):
        raise OSError("disk unavailable")

    monkeypatch.setattr(email, "_write_file", broken)
    sql("UPDATE email_outbox SET attempts = %s WHERE id = %s", (email.MAX_ATTEMPTS - 1, message_id))
    assert (await _deliver())["failed"] == 1
    failed = (await admin.get(f"/api/v1/admin/email/outbox/{message_id}")).json()["message"]
    assert failed["status"] == "failed" and "disk unavailable" in failed["last_error"]
    assert [event["to_status"] for event in failed["delivery_events"]] == ["queued", "sending", "failed"]
    monkeypatch.undo()
    monkeypatch.setattr(email, "MAILBOX", mailbox)
    retried = (await admin.post(f"/api/v1/admin/email/outbox/{message_id}/retry")).json()["message"]
    assert retried["status"] == "queued" and retried["attempts"] == 0
    assert (await admin.post(f"/api/v1/admin/email/outbox/{message_id}/retry")).status_code == 409
    assert (await _deliver())["sent"] == 1
    assert len(list(mailbox.glob("*.eml"))) == 1
    sent = (await admin.get(f"/api/v1/admin/email/outbox/{message_id}")).json()["message"]
    assert sent["status"] == "sent"
    assert (await admin.post(f"/api/v1/admin/email/outbox/{message_id}/cancel")).status_code == 409

    reset_id = str(uuid.uuid4())
    sql("""INSERT INTO email_outbox (id, template_key, to_address, subject, body_text, status)
           VALUES (%s, 'auth.password_reset', 'kavya@example.test', 'Reset', 'Open https://x.test/reset?token=SECRET', 'queued')""",
        (reset_id,))
    redacted = (await admin.get(f"/api/v1/admin/email/outbox/{reset_id}")).json()["message"]
    assert redacted["body_text"] is None and "SECRET" not in str(redacted)
    bulk = (await admin.post("/api/v1/admin/email/outbox/bulk", json={"action": "cancel", "ids": [reset_id, message_id]})).json()
    assert bulk["ids"] == [reset_id] and bulk["skipped"] == [message_id]
    listing = (await admin.get("/api/v1/admin/email/outbox", params={"status": "cancelled"})).json()
    assert [item["id"] for item in listing["items"]] == [reset_id]
    logs = (await admin.get("/api/v1/admin/email/delivery-logs", params={"outbox_id": message_id})).json()
    assert logs["total"] >= 5
    actions = {row[0] for row in sql("SELECT action FROM activity_logs WHERE actor_id = %s", (actor["id"],))}
    assert {"email.test_queued", "email.retried", "email.bulk_cancel"} <= actions


async def test_email_admin_requires_permission(signed_in):
    for role in ("content_editor", "community_moderator", "student"):
        api, _, _ = await signed_in(role)
        assert (await api.get("/api/v1/admin/email/outbox")).status_code == 403
        assert (await api.post("/api/v1/admin/email/test", json={"to": "x@example.test"})).status_code == 403
