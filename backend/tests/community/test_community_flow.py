import io

from PIL import Image

POST = {"title": "Fine-tuning tips", "body": "What learning rate do you use for LoRA?", "tag": "ML"}


def _png(color=(10, 120, 60), size=(800, 500)) -> bytes:
    output = io.BytesIO()
    Image.new("RGB", size, color).save(output, format="PNG")
    return output.getvalue()


async def test_posts_comments_votes_and_feed(signed_in, sql):
    alice, alice_user, _ = await signed_in("student", name="Alice")
    bob, bob_user, _ = await signed_in("student", name="Bob")
    created = await alice.post("/api/v1/community/posts", json=POST)
    assert created.status_code == 201, created.text
    post = created.json()["post"]
    assert post["can_edit"] is True and post["author"]["name"] == "Alice" and "email" not in post["author"]
    assert (await bob.patch(f"/api/v1/community/posts/{post['id']}", json={**POST, "title": "Hijacked"})).status_code in (403, 404)
    edited = await alice.patch(f"/api/v1/community/posts/{post['id']}", json={**POST, "title": "Fine-tuning tips (edited)"})
    assert edited.json()["post"]["edited_at"] is not None
    comment = (await bob.post(f"/api/v1/community/posts/{post['id']}/comments", json={"body": "Try 2e-4."})).json()
    comment_id = comment.get("comment", comment).get("id")
    reply = await alice.post(f"/api/v1/community/posts/{post['id']}/comments", json={"body": "Thanks!", "parent_id": comment_id})
    assert reply.status_code == 201
    # Bob is notified of the reply; Alice of the comment on her post.
    assert (await alice.get("/api/v1/me/notifications/unread-count")).json()["unread"] >= 1
    assert (await bob.get("/api/v1/me/notifications/unread-count")).json()["unread"] >= 1
    assert (await bob.put(f"/api/v1/community/posts/{post['id']}/vote", json={"value": 1})).json() == {"score": 1, "my_vote": 1}
    assert (await bob.put(f"/api/v1/community/posts/{post['id']}/vote", json={"value": 1})).json()["score"] == 1
    assert (await bob.put(f"/api/v1/community/posts/{post['id']}/vote", json={"value": -1})).json()["score"] == -1
    assert (await bob.put(f"/api/v1/community/posts/{post['id']}/vote", json={"value": 0})).json()["score"] == 0
    assert (await bob.put(f"/api/v1/community/posts/{post['id']}/vote", json={"value": 2})).status_code == 422
    feed = (await bob.get("/api/v1/community/posts", params={"tag": "ML"})).json()
    assert [item["id"] for item in feed["items"]] == [post["id"]] and feed["items"][0]["comment_count"] == 2
    assert (await bob.get("/api/v1/community/posts", params={"q": "nothing-matches"})).json()["items"] == []
    top = (await bob.get(f"/api/v1/community/posts/{post['id']}/comments")).json()["items"]
    assert [item["id"] for item in top] == [comment_id]
    replies = (await bob.get(f"/api/v1/community/posts/{post['id']}/comments", params={"parent_id": comment_id})).json()["items"]
    assert len(replies) == 1 and replies[0]["depth"] == 1
    assert (await alice.delete(f"/api/v1/community/comments/{comment_id}")).status_code in (403, 404)
    assert (await bob.delete(f"/api/v1/community/comments/{comment_id}")).status_code == 204
    assert (await alice.delete(f"/api/v1/community/posts/{post['id']}")).status_code == 204
    assert (await bob.get(f"/api/v1/community/posts/{post['id']}")).status_code == 404


async def test_feed_pagination_cursor(signed_in):
    alice, _, _ = await signed_in("student")
    for index in range(5):
        assert (await alice.post("/api/v1/community/posts", json={**POST, "title": f"Post {index}"})).status_code == 201
    first = (await alice.get("/api/v1/community/posts", params={"limit": 3})).json()
    assert len(first["items"]) == 3 and first["next_cursor"]
    second = (await alice.get("/api/v1/community/posts", params={"limit": 3, "cursor": first["next_cursor"]})).json()
    titles = [item["title"] for item in first["items"] + second["items"]]
    assert titles == [f"Post {index}" for index in range(4, -1, -1)]
    assert (await alice.get("/api/v1/community/posts", params={"sort": "top", "cursor": first["next_cursor"]})).status_code == 400


async def test_post_validation(signed_in):
    alice, _, _ = await signed_in("student")
    for change in ({"tag": "Gossip"}, {"title": ""}, {"link_url": "javascript:alert(1)"}, {"extra": 1}):
        assert (await alice.post("/api/v1/community/posts", json={**POST, **change})).status_code == 422, change


async def test_reports_and_moderation(signed_in, sql):
    alice, _, _ = await signed_in("student", name="Alice")
    bob, _, _ = await signed_in("student")
    moderator, moderator_user, _ = await signed_in("community_moderator")
    post = (await alice.post("/api/v1/community/posts", json=POST)).json()["post"]
    report = await bob.post("/api/v1/community/reports", json={"target_type": "post", "target_id": post["id"], "reason": "Spam link"})
    assert report.status_code == 201
    again = await bob.post("/api/v1/community/reports", json={"target_type": "post", "target_id": post["id"], "reason": "Spam link"})
    assert again.status_code == 409
    assert (await bob.get("/api/v1/admin/community/reports")).status_code == 403
    assert (await moderator.get("/api/v1/admin/community/summary")).json()["open_reports"] == 1
    queue = (await moderator.get("/api/v1/admin/community/reports")).json()["items"]
    assert len(queue) == 1
    hidden = await moderator.post(f"/api/v1/admin/community/posts/{post['id']}/moderate", json={"action": "hide", "reason": "Under review"})
    assert hidden.status_code == 200, hidden.text
    assert (await bob.get(f"/api/v1/community/posts/{post['id']}")).status_code == 404
    assert [item["id"] for item in (await moderator.get("/api/v1/admin/community/posts")).json()["items"]] == [post["id"]]
    assert (await moderator.post(f"/api/v1/admin/community/posts/{post['id']}/moderate",
                                 json={"action": "restore", "reason": "Reviewed"})).status_code == 200
    locked = await moderator.post(f"/api/v1/admin/community/posts/{post['id']}/moderate", json={"action": "lock", "reason": "Resolved thread"})
    assert locked.status_code == 200
    assert (await bob.post(f"/api/v1/community/posts/{post['id']}/comments", json={"body": "late"})).status_code in (403, 409, 423)
    report_id = queue[0]["id"]
    assert (await moderator.post(f"/api/v1/admin/community/reports/{report_id}/resolve",
                                 json={"status": "resolved", "reason": "Handled"})).status_code == 200
    assert (await moderator.get("/api/v1/admin/community/reports")).json()["items"] == []
    assert (await moderator.put(f"/api/v1/admin/community/posts/{post['id']}/pin", json={"reason": "Useful thread"})).status_code == 200
    assert (await bob.get("/api/v1/community/posts")).json()["pinned"][0]["id"] == post["id"]
    actions = {row[0] for row in sql("SELECT action FROM activity_logs WHERE actor_id = %s", (moderator_user["id"],))}
    assert len(actions) >= 3


async def test_media_upload_attach_and_visibility(signed_in, private_storage):
    alice, _, _ = await signed_in("student")
    bob, _, _ = await signed_in("student")
    uploaded = await alice.post("/api/v1/community/uploads", files={"file": ("a.png", _png(), "image/png")})
    assert uploaded.status_code == 201, uploaded.text
    image_id = uploaded.json()["image"]["id"]
    # A staged image is visible only to its uploader and cannot be attached by someone else.
    assert (await bob.get(f"/api/v1/community/media/{image_id}")).status_code == 404
    stolen = await bob.post("/api/v1/community/posts", json={**POST, "attachments": [{"id": image_id}]})
    assert stolen.status_code in (400, 404, 409, 422)
    post = await alice.post("/api/v1/community/posts", json={**POST, "attachments": [{"id": image_id, "description": "Loss curve"}]})
    assert post.status_code == 201, post.text
    attachment = post.json()["post"]["attachments"][0]
    image = await bob.get(attachment["url"])
    assert image.status_code == 200 and image.headers["content-type"] == "image/webp"
    assert (await bob.get(attachment["thumbnail_url"])).status_code == 200
    rejected = await alice.post("/api/v1/community/uploads", files={"file": ("x.png", b"not an image", "image/png")})
    assert rejected.status_code == 400 and rejected.json()["code"] == "INVALID_COMMUNITY_IMAGE"
    second = (await alice.post("/api/v1/community/uploads", files={"file": ("b.png", _png((1, 2, 3)), "image/png")})).json()["image"]["id"]
    before = len([p for p in private_storage.rglob("*") if p.is_file()])
    assert (await alice.delete(f"/api/v1/community/uploads/{second}")).status_code == 204
    assert len([p for p in private_storage.rglob("*") if p.is_file()]) < before


async def test_community_requires_sign_in(client):
    assert (await client.get("/api/v1/community/posts")).status_code == 401


async def test_comment_edit_and_comment_moderation(signed_in):
    alice, _, _ = await signed_in("student")
    bob, _, _ = await signed_in("student")
    moderator, _, _ = await signed_in("community_moderator")
    post = (await alice.post("/api/v1/community/posts", json=POST)).json()["post"]
    created = (await bob.post(f"/api/v1/community/posts/{post['id']}/comments", json={"body": "First draft"})).json()
    comment_id = created.get("comment", created)["id"]
    assert (await alice.patch(f"/api/v1/community/comments/{comment_id}", json={"body": "Not mine"})).status_code in (403, 404)
    edited = await bob.patch(f"/api/v1/community/comments/{comment_id}", json={"body": "Edited reply"})
    assert edited.status_code == 200, edited.text
    top = (await alice.get(f"/api/v1/community/posts/{post['id']}/comments")).json()["items"]
    assert top[0]["body"] == "Edited reply" and top[0]["edited_at"] is not None
    assert (await bob.post(f"/api/v1/admin/community/comments/{comment_id}/moderate",
                           json={"action": "hide", "reason": "Off topic"})).status_code == 403
    hidden = await moderator.post(f"/api/v1/admin/community/comments/{comment_id}/moderate", json={"action": "hide", "reason": "Off topic"})
    assert hidden.status_code == 200, hidden.text
    shown = (await alice.get(f"/api/v1/community/posts/{post['id']}/comments")).json()["items"]
    assert all(item["body"] != "Edited reply" for item in shown)
    queue = (await moderator.get("/api/v1/admin/community/comments", params={"status": "hidden"})).json()["items"]
    assert [item["id"] for item in queue] == [comment_id]
    assert (await moderator.post(f"/api/v1/admin/community/comments/{comment_id}/moderate",
                                 json={"action": "lock", "reason": "Not allowed"})).status_code == 422


async def test_moderator_post_detail_unpin_and_hidden_media(signed_in, private_storage):
    alice, _, _ = await signed_in("student")
    bob, _, _ = await signed_in("student")
    moderator, _, _ = await signed_in("community_moderator")
    image_id = (await alice.post("/api/v1/community/uploads", files={"file": ("a.png", _png(), "image/png")})).json()["image"]["id"]
    post = (await alice.post("/api/v1/community/posts", json={**POST, "attachments": [{"id": image_id}]})).json()["post"]
    assert (await moderator.put(f"/api/v1/admin/community/posts/{post['id']}/pin", json={"reason": "Helpful"})).status_code == 200
    assert (await moderator.request("DELETE", f"/api/v1/admin/community/posts/{post['id']}/pin",
                                    json={"reason": "No longer current"})).status_code == 200
    assert (await bob.get("/api/v1/community/posts")).json()["pinned"] == []
    await moderator.post(f"/api/v1/admin/community/posts/{post['id']}/moderate", json={"action": "hide", "reason": "Checking image"})
    assert (await bob.get(f"/api/v1/community/media/{image_id}")).status_code == 404
    detail = await moderator.get(f"/api/v1/admin/community/posts/{post['id']}")
    assert detail.status_code == 200 and detail.json()["post"]["status"] == "hidden"
    attachment = detail.json()["post"]["attachments"][0]
    assert attachment["url"] == f"/api/v1/admin/community/media/{image_id}"
    assert (await moderator.get(attachment["url"])).headers["content-type"] == "image/webp"
    assert (await moderator.get(attachment["thumbnail_url"])).status_code == 200
    assert (await bob.get(f"/api/v1/admin/community/media/{image_id}")).status_code == 403
