from datetime import UTC, datetime, timedelta


def _announcement(**extra):
    return {"title": "Hackathon briefing", "body": "Meet in Lab 3 at 4 PM.", "audience": {"scope": "all_students"}, **extra}


async def test_announcement_lifecycle_targets_audience_and_respects_email_opt_out(signed_in, make_user, sql):
    admin, actor, _ = await signed_in("content_editor")
    cse_client, cse, _ = await signed_in("student", member_id="AIC-N1", department="CSE", academic_year=2)
    ece_client, _, _ = await signed_in("student", member_id="AIC-N2", department="ECE", academic_year=2)
    opted_out, _ = make_user("student", member_id="AIC-N3", department="CSE", academic_year=2)
    make_user("student", member_id="AIC-N4", department="CSE", status="suspended")
    sql("""UPDATE users SET preferences = '{"notifications": {"email_announcements": false}}'::jsonb WHERE id = %s""", (opted_out["id"],))
    audience = {"scope": "students", "departments": ["cse"], "academic_years": [2]}
    draft = await admin.post("/api/v1/admin/announcements", json=_announcement(audience=audience, send_email=True))
    assert draft.status_code == 201, draft.text
    item = draft.json()["announcement"]
    assert item["status"] == "draft" and item["recipient_count"] == 0
    assert (await cse_client.get("/api/v1/me/notifications")).json()["total"] == 0
    published = (await admin.post(f"/api/v1/admin/announcements/{item['id']}/publish")).json()["announcement"]
    assert published["status"] == "published" and published["recipient_count"] == 2 and published["email_count"] == 1
    inbox = (await cse_client.get("/api/v1/me/notifications")).json()
    assert inbox["unread"] == 1 and inbox["items"][0]["category"] == "announcement"
    assert (await ece_client.get("/api/v1/me/notifications")).json()["total"] == 0
    assert sql("SELECT to_address FROM email_outbox WHERE template_key = 'announcement.general'") == [(cse["email"],)]
    assert (await admin.patch(f"/api/v1/admin/announcements/{item['id']}", json={"title": "Changed title"})).status_code == 409
    assert (await admin.post(f"/api/v1/admin/announcements/{item['id']}/publish")).status_code == 409
    unpublished = (await admin.post(f"/api/v1/admin/announcements/{item['id']}/unpublish")).json()["announcement"]
    assert unpublished["status"] == "unpublished"
    assert (await cse_client.get("/api/v1/me/notifications")).json()["total"] == 0
    listing = (await admin.get("/api/v1/admin/announcements", params={"status": "unpublished", "q": "hackathon"})).json()
    assert listing["total"] == 1
    assert (await admin.delete(f"/api/v1/admin/announcements/{item['id']}")).status_code == 204
    actions = {row[0] for row in sql("SELECT action FROM activity_logs WHERE actor_id = %s", (actor["id"],))}
    assert {"announcement.created", "announcement.published", "announcement.unpublished", "announcement.deleted"} <= actions


async def test_scheduled_announcement_is_published_by_job(signed_in):
    from app.core.database import SessionFactory
    from app.services.notifications import announcements

    admin, _, _ = await signed_in("administrator")
    learner, _, _ = await signed_in("student")
    assert (await admin.post("/api/v1/admin/announcements", json=_announcement(publish_at="2026-01-01T10:00:00"))).status_code == 422
    future = (datetime.now(UTC) + timedelta(hours=1)).isoformat()
    item = (await admin.post("/api/v1/admin/announcements", json=_announcement(publish_at=future))).json()["announcement"]
    assert item["status"] == "scheduled"
    async with SessionFactory() as db:
        assert (await announcements.publish_due(db))["published"] == 0
        await db.commit()
    past = (datetime.now(UTC) - timedelta(minutes=1)).isoformat()
    from app.core.database import execute

    async with SessionFactory() as db:
        await execute(db, "UPDATE announcements SET publish_at = :at WHERE id = :id", {"at": datetime.fromisoformat(past), "id": item["id"]})
        assert (await announcements.publish_due(db))["published"] == 1
        await db.commit()
    assert (await learner.get("/api/v1/me/notifications/unread-count")).json()["unread"] == 1


async def test_announcement_validation(signed_in):
    admin, _, _ = await signed_in("administrator")
    for change in ({"audience": {"scope": "students"}}, {"audience": {"scope": "all_students", "departments": ["CSE"]}},
                   {"audience": {"scope": "users", "user_ids": ["not-a-uuid"]}}, {"link": "javascript:alert(1)"},
                   {"link": "https://evil.example/phish"}, {"title": "x"}, {"extra": True}):
        assert (await admin.post("/api/v1/admin/announcements", json=_announcement(**change))).status_code == 422, change


async def test_direct_notification_inbox_read_state_and_recall(signed_in, make_user, sql):
    admin, actor, _ = await signed_in("administrator")
    first_client, first, _ = await signed_in("student", member_id="AIC-D1")
    second_client, second, _ = await signed_in("student", member_id="AIC-D2")
    preview = await admin.post("/api/v1/admin/notifications/audience-preview", json={"scope": "users", "user_ids": [first["id"]]})
    assert preview.json()["recipient_count"] == 1
    sent = await admin.post("/api/v1/admin/notifications", json={"title": "Lab access", "body": "Your lab slot is confirmed.",
                                                                 "audience": {"scope": "users", "user_ids": [first["id"]]}})
    assert sent.status_code == 201, sent.text
    assert sent.json()["recipient_count"] == 1
    inbox = (await first_client.get("/api/v1/me/notifications")).json()
    event_id = inbox["items"][0]["id"]
    assert inbox["unread"] == 1 and inbox["items"][0]["read"] is False
    assert (await second_client.get("/api/v1/me/notifications")).json()["total"] == 0
    # Another student cannot mark someone else's notification.
    assert (await second_client.post(f"/api/v1/me/notifications/{event_id}/read")).status_code == 404
    assert (await first_client.post(f"/api/v1/me/notifications/{event_id}/read")).status_code in (200, 204)
    assert (await first_client.get("/api/v1/me/notifications/unread-count")).json()["unread"] == 0
    dispatches = (await admin.get("/api/v1/admin/notifications", params={"kind": "direct"})).json()
    assert dispatches["total"] == 1
    assert (await admin.delete(f"/api/v1/admin/notifications/{sent.json()['dispatch_id']}")).status_code == 204
    assert (await first_client.get("/api/v1/me/notifications")).json()["total"] == 0
    assert ("notification.recalled", actor["id"]) in sql("SELECT action, actor_id FROM activity_logs")


async def test_mark_all_read_only_touches_own_inbox(signed_in):
    admin, _, _ = await signed_in("administrator")
    one, _, _ = await signed_in("student")
    two, _, _ = await signed_in("student")
    await admin.post("/api/v1/admin/notifications", json={"title": "Reminder", "body": "Bring ID cards.", "audience": {"scope": "all_students"}})
    assert (await one.post("/api/v1/me/notifications/read-all")).status_code in (200, 204)
    assert (await one.get("/api/v1/me/notifications/unread-count")).json()["unread"] == 0
    assert (await two.get("/api/v1/me/notifications/unread-count")).json()["unread"] == 1


async def test_notification_permissions(signed_in):
    for role in ("evaluator", "community_moderator", "student"):
        api, _, _ = await signed_in(role)
        assert (await api.post("/api/v1/admin/notifications", json={"title": "Hello there", "body": "x",
                                                                     "audience": {"scope": "everyone"}})).status_code == 403
        assert (await api.get("/api/v1/admin/announcements")).status_code == 403
