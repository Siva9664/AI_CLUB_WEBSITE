"""Contact form validation, honeypot, rate limit and the admin inbox."""

VALID = {
    "name": "Synthetic Visitor",
    "email": "visitor@example.test",
    "subject": "Synthetic question",
    "message": "This is a synthetic test enquiry message.",
}


async def test_contact_validation_and_storage(client, sql):
    for broken in (
        {**VALID, "email": "nope"},
        {**VALID, "message": "short"},
        {**VALID, "name": "X"},
        {**VALID, "phone": "call me maybe"},
        {**VALID, "unexpected": "field"},
    ):
        response = await client.post("/api/v1/public/contact", json=broken)
        assert response.status_code == 422, broken
    created = await client.post("/api/v1/public/contact", json={**VALID, "phone": "+91 98765 43210", "website": ""})
    assert created.status_code == 201
    body = created.json()
    assert body["ok"] is True and body["id"]
    row = sql("SELECT status, ip_hash, email FROM contact_enquiries WHERE id = %s", (body["id"],), fetch="one")
    assert row[0] == "new" and row[2] == "visitor@example.test"
    assert row[1] and "127.0.0.1" not in row[1] and len(row[1]) == 64
    assert sql("SELECT count(*) FROM email_outbox", fetch="one")[0] == 0


async def test_honeypot_rejected(client, sql):
    response = await client.post("/api/v1/public/contact", json={**VALID, "website": "https://spam.example.com"})
    assert response.status_code == 400
    assert sql("SELECT count(*) FROM contact_enquiries", fetch="one")[0] == 0


async def test_rate_limit_is_per_sender_not_per_campus_network(client):
    """Everyone on campus shares one IP: one busy sender must not stop the others."""
    for _ in range(3):
        assert (await client.post("/api/v1/public/contact", json=VALID)).status_code == 201
    limited = await client.post("/api/v1/public/contact", json=VALID)
    assert limited.status_code == 429 and limited.json()["code"] == "RATE_LIMITED"
    for index in range(6):  # same network, different people
        other = {**VALID, "email": f"visitor{index}@example.test"}
        assert (await client.post("/api/v1/public/contact", json=other)).status_code == 201


async def test_network_flood_guard_still_applies(client, monkeypatch):
    from app.api.v1.routes import contact

    monkeypatch.setattr(contact, "CONTACT_PER_NETWORK", 2)
    for index in range(2):
        assert (await client.post("/api/v1/public/contact", json={**VALID, "email": f"f{index}@example.test"})).status_code == 201
    assert (await client.post("/api/v1/public/contact", json={**VALID, "email": "f9@example.test"})).status_code == 429


async def test_admin_inbox(client, make_user, new_client, sql):
    for index in range(3):
        await client.post(
            "/api/v1/public/contact",
            json={**VALID, "subject": f"Synthetic subject {index}", "message": '=HYPERLINK("https://x.example") synthetic message'},
        )
    admin = await new_client()
    user, password = make_user("content_editor")
    await admin.login(user["member_id"], password)
    listing = (await admin.get("/api/v1/admin/contact-enquiries?status=new")).json()
    assert listing["total"] == 3 and listing["counts"] == {"new": 3}
    enquiry_id = listing["items"][0]["id"]
    updated = await admin.patch(f"/api/v1/admin/contact-enquiries/{enquiry_id}", json={"status": "resolved", "admin_notes": "Replied."})
    assert updated.status_code == 200 and updated.json()["status"] == "resolved" and updated.json()["resolved_by"] == user["id"]
    assert (await admin.get("/api/v1/admin/contact-enquiries?q=subject%201")).json()["total"] == 1
    export = await admin.get("/api/v1/admin/contact-enquiries/export")
    assert export.status_code == 200 and export.headers["content-type"].startswith("text/csv")
    assert "'=HYPERLINK" in export.text and "\n=HYPERLINK" not in export.text
    assert sql("SELECT count(*) FROM activity_logs WHERE action IN ('contact.updated', 'contact.exported')", fetch="one")[0] == 2

    assert (await admin.post(f"/api/v1/admin/contact-enquiries/{enquiry_id}/archive")).json()["archived_at"]
    assert (await admin.get("/api/v1/admin/contact-enquiries")).json()["total"] == 2
    assert (await admin.get("/api/v1/admin/contact-enquiries?archived=true")).json()["total"] == 1
    await admin.post(f"/api/v1/admin/contact-enquiries/{enquiry_id}/unarchive")
    assert (await admin.get("/api/v1/admin/contact-enquiries")).json()["total"] == 3

    student, password = make_user("student")
    await client.login(student["member_id"], password)
    assert (await client.get("/api/v1/admin/contact-enquiries")).status_code == 403
