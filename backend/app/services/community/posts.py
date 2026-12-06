"""Community feed, posts, comments, votes and reports (ported from server/routes/community.js)."""

import uuid
from datetime import UTC, datetime, timedelta

from app.core.audit import audit
from app.core.database import Executor, execute, one, rows
from app.services.community.common import (
    COMMENT_SELECT,
    POST_SELECT,
    TAGS,
    PostInput,
    can_moderate,
    comment_dto,
    decode_cursor,
    encode_cursor,
    post_dtos,
)
from app.services.system.common import fail, is_uuid, like_pattern


async def raw_post(db: Executor, post_id: str, user_id: str, *, lock: bool = False) -> dict | None:
    if not is_uuid(post_id):
        return None
    return await one(db, POST_SELECT + " WHERE x.id = :id" + (" FOR UPDATE OF x" if lock else ""), {"uid": user_id, "id": post_id})


async def visible_post(db: Executor, post_id: str, user_id: str, *, lock: bool = False) -> dict:
    row = await raw_post(db, post_id, user_id, lock=lock)
    if not row or row["status"] != "visible":
        raise fail(404, "Post is unavailable.", "NOT_FOUND")
    return row


async def writable_post(db: Executor, post_id: str, user_id: str, *, lock: bool = False) -> dict:
    row = await visible_post(db, post_id, user_id, lock=lock)
    if row["is_locked"]:
        raise fail(409, "This discussion is locked.", "DISCUSSION_LOCKED")
    return row


async def raw_comment(db: Executor, comment_id: str, user_id: str, *, lock: bool = False) -> dict | None:
    if not is_uuid(comment_id):
        return None
    return await one(db, COMMENT_SELECT + " WHERE x.id = :id" + (" FOR UPDATE OF x" if lock else ""), {"uid": user_id, "id": comment_id})


async def writable_comment(db: Executor, comment_id: str, user_id: str, *, lock: bool = False) -> dict:
    row = await raw_comment(db, comment_id, user_id, lock=lock)
    if not row or row["status"] != "visible":
        raise fail(404, "Comment is unavailable.", "NOT_FOUND")
    await writable_post(db, row["post_id"], user_id)
    return row


async def feed(db: Executor, user: dict, *, sort: str, tag: str | None, q: str, limit: int, cursor: str | None) -> dict:
    current = decode_cursor(cursor)
    if current and (
        current.get("sort") != sort
        or current.get("tag") != (tag or "")
        or current.get("q") != q
        or not is_uuid(str(current.get("id")))
        or "as_of" not in current
        or "created_at" not in current
    ):
        raise fail(400, "Cursor does not match the current filters.", "INVALID_CURSOR")
    as_of = datetime.fromisoformat(current["as_of"]) if current else datetime.now(UTC)
    values: dict = {"uid": user["id"], "as_of": as_of}
    filters = ["p.status = 'visible'", "p.created_at <= :as_of"]
    if tag:
        filters.append("p.tag = :tag")
        values["tag"] = tag
    if q:
        filters.append("(p.title ILIKE :q OR p.body ILIKE :q OR p.tag ILIKE :q)")
        values["q"] = like_pattern(q)
    if sort == "popular":
        filters.append("p.created_at >= :since")
        values["since"] = as_of - timedelta(days=7)
    where = " AND ".join(filters)
    pinned = await rows(
        db, f"SELECT * FROM ({POST_SELECT}) p WHERE {where} AND p.is_pinned = TRUE ORDER BY p.pinned_at DESC, p.id DESC LIMIT 3", values
    )
    normal = [*filters, "p.is_pinned = FALSE"]
    page_values = dict(values)
    if current:
        page_values.update(
            {"c_created": datetime.fromisoformat(current["created_at"]), "c_id": current["id"], "c_score": int(current.get("score") or 0)}
        )
        if sort == "new":
            normal.append("(p.created_at < :c_created OR (p.created_at = :c_created AND p.id < :c_id))")
        else:
            normal.append(
                "(p.score < :c_score OR (p.score = :c_score AND (p.created_at < :c_created OR (p.created_at = :c_created AND p.id < :c_id))))"
            )
    order = "p.created_at DESC, p.id DESC" if sort == "new" else "p.score DESC, p.created_at DESC, p.id DESC"
    found = await rows(
        db, f"SELECT * FROM ({POST_SELECT}) p WHERE {' AND '.join(normal)} ORDER BY {order} LIMIT :limit", {**page_values, "limit": limit + 1}
    )
    items = found[:limit]
    next_cursor = None
    if len(found) > limit:
        last = items[-1]
        next_cursor = encode_cursor(
            {
                "sort": sort,
                "tag": tag or "",
                "q": q,
                "as_of": as_of.isoformat(),
                "id": last["id"],
                "created_at": last["created_at"].isoformat(),
                "score": int(last["score"] or 0),
            }
        )
    return {
        "items": await post_dtos(db, items, user),
        "pinned": await post_dtos(db, pinned, user),
        "tags": list(TAGS),
        "can_moderate": can_moderate(user),
        "next_cursor": next_cursor,
    }


async def set_attachments(db: Executor, post_id: str, user_id: str, items: list) -> None:
    existing = [row["media_id"] for row in await rows(db, "SELECT media_id FROM community_post_attachments WHERE post_id = :id", {"id": post_id})]
    for item in items:
        media = await one(
            db,
            """SELECT m.*, a.post_id FROM community_media m LEFT JOIN community_post_attachments a ON a.media_id = m.id
               WHERE m.id = :id FOR UPDATE OF m""",
            {"id": item.id},
        )
        if (
            not media
            or media["owner_id"] != user_id
            or media["state"] == "detached"
            or (media["post_id"] and media["post_id"] != post_id)
            or (media["state"] == "staged" and media["expires_at"] <= datetime.now(UTC))
        ):
            raise fail(400, "An attachment is unavailable or does not belong to you.", "ATTACHMENT_UNAVAILABLE")
    await execute(db, "DELETE FROM community_post_attachments WHERE post_id = :id", {"id": post_id})
    keep = {item.id for item in items}
    for media_id in existing:
        if media_id not in keep:
            await execute(db, "UPDATE community_media SET state = 'detached' WHERE id = :id", {"id": media_id})
    for index, item in enumerate(items):
        await execute(
            db,
            """INSERT INTO community_post_attachments (post_id, media_id, sort_order, description)
                             VALUES (:post, :media, :sort, :description)""",
            {"post": post_id, "media": item.id, "sort": index, "description": item.description},
        )
        await execute(db, "UPDATE community_media SET state = 'attached' WHERE id = :id", {"id": item.id})


async def _unpin_for_change(db: Executor, post: dict, user: dict, action: str) -> None:
    if post["is_pinned"] and (action == "delete" or not can_moderate(user)):
        await execute(db, "UPDATE community_posts SET is_pinned = FALSE, pinned_by = NULL, pinned_at = NULL WHERE id = :id", {"id": post["id"]})
        await audit(db, user["id"], "community.unpinned", "community-post", post["id"], {"reason": f"Author {action}"})


async def create_post(db: Executor, user: dict, data: PostInput) -> str:
    post_id = str(uuid.uuid4())
    await execute(
        db,
        """INSERT INTO community_posts (id, author_id, title, body, tag, link_url, created_at, updated_at)
                         VALUES (:id, :author, :title, :body, :tag, :link, NOW(), NOW())""",
        {"id": post_id, "author": user["id"], "title": data.title, "body": data.body, "tag": data.tag, "link": data.link_url},
    )
    await set_attachments(db, post_id, user["id"], data.attachments)
    await audit(db, user["id"], "community.post_created", "community-post", post_id, {})
    await execute(
        db,
        """INSERT INTO notification_events (id, type, title, body, link, actor_id, recipient_id)
                         VALUES (:id, 'community_post', 'New community discussion', :body, :link, :actor, NULL)""",
        {"id": str(uuid.uuid4()), "body": data.title[:300], "link": f"/community/posts/{post_id}", "actor": user["id"]},
    )
    return post_id


async def edit_post(db: Executor, user: dict, post_id: str, data: PostInput) -> None:
    post = await writable_post(db, post_id, user["id"], lock=True)
    if post["author_id"] != user["id"]:
        raise fail(403, "Only the author may edit this post.", "NOT_AUTHOR")
    await _unpin_for_change(db, post, user, "edit")
    await execute(
        db,
        """UPDATE community_posts SET title = :title, body = :body, tag = :tag, link_url = :link, edited_at = NOW(),
                           updated_at = NOW() WHERE id = :id""",
        {"title": data.title, "body": data.body, "tag": data.tag, "link": data.link_url, "id": post_id},
    )
    await set_attachments(db, post_id, user["id"], data.attachments)
    await audit(db, user["id"], "community.post_edited", "community-post", post_id, {})


async def delete_post(db: Executor, user: dict, post_id: str) -> None:
    post = await writable_post(db, post_id, user["id"], lock=True)
    if post["author_id"] != user["id"]:
        raise fail(403, "Only the author may delete this post.", "NOT_AUTHOR")
    await _unpin_for_change(db, post, user, "delete")
    await execute(
        db,
        """UPDATE community_posts SET status = 'deleted', title = 'Deleted post', body = '', link_url = NULL,
                           deleted_at = NOW(), updated_at = NOW() WHERE id = :id""",
        {"id": post_id},
    )
    await audit(db, user["id"], "community.post_deleted", "community-post", post_id, {})


# Hidden/deleted ancestors survive only as empty placeholders when visible replies need them.
VISIBLE_BRANCH = """(x.status = 'visible' OR EXISTS(SELECT 1 FROM community_comments c
  LEFT JOIN community_comments g ON g.parent_id = c.id WHERE c.parent_id = x.id AND (c.status = 'visible' OR g.status = 'visible')))"""
REPLY_COUNT = """(SELECT count(*)::int FROM community_comments child WHERE child.parent_id = x.id
  AND (child.status = 'visible' OR EXISTS (SELECT 1 FROM community_comments grand WHERE grand.parent_id = child.id
  AND grand.status = 'visible'))) AS reply_count"""


async def list_comments(db: Executor, user: dict, post_id: str, *, parent_id: str | None, limit: int, cursor: str | None) -> dict:
    await visible_post(db, post_id, user["id"])
    if parent_id and not (
        is_uuid(parent_id)
        and await one(db, "SELECT 1 FROM community_comments WHERE id = :id AND post_id = :post", {"id": parent_id, "post": post_id})
    ):
        raise fail(404, "Reply thread is unavailable.", "NOT_FOUND")
    current = decode_cursor(cursor)
    if current and (current.get("post_id") != post_id or current.get("parent_id") != (parent_id or "") or not is_uuid(str(current.get("id")))):
        raise fail(400, "Invalid comment cursor.", "INVALID_CURSOR")
    values: dict = {"uid": user["id"], "post": post_id}
    filters = ["x.post_id = :post", VISIBLE_BRANCH]
    if parent_id:
        filters.append("x.parent_id = :parent")
        values["parent"] = parent_id
    else:
        filters.append("x.parent_id IS NULL")
    if current:
        filters.append("(x.created_at > :c_created OR (x.created_at = :c_created AND x.id > :c_id))")
        values.update({"c_created": datetime.fromisoformat(current["created_at"]), "c_id": current["id"]})
    sql = COMMENT_SELECT.replace(" FROM community_comments x ", f", {REPLY_COUNT} FROM community_comments x ")
    found = await rows(db, f"{sql} WHERE {' AND '.join(filters)} ORDER BY x.created_at, x.id LIMIT :limit", {**values, "limit": limit + 1})
    items = found[:limit]
    next_cursor = None
    if len(found) > limit:
        last = items[-1]
        next_cursor = encode_cursor(
            {"created_at": last["created_at"].isoformat(), "id": last["id"], "post_id": post_id, "parent_id": parent_id or ""}
        )
    return {"items": [comment_dto(row, user) for row in items], "next_cursor": next_cursor}


async def _notify_reply(db: Executor, user: dict, post: dict, parent: dict | None) -> None:
    recipients = {post["author_id"], parent["author_id"] if parent else None} - {None, user["id"]}
    for recipient in sorted(recipients):
        await execute(
            db,
            """INSERT INTO notification_events (id, type, title, body, link, actor_id, recipient_id)
                             VALUES (:id, 'community_reply', 'New reply in your discussion', :body, :link, :actor, :recipient)""",
            {
                "id": str(uuid.uuid4()),
                "body": f"{user['name'] or 'A member'} replied to a conversation you are part of."[:800],
                "link": f"/community/posts/{post['id']}",
                "actor": user["id"],
                "recipient": recipient,
            },
        )


async def create_comment(db: Executor, user: dict, post_id: str, body: str, parent_id: str | None) -> dict:
    post = await writable_post(db, post_id, user["id"], lock=True)
    parent = None
    if parent_id:
        parent = await writable_comment(db, parent_id, user["id"])
        if parent["post_id"] != post["id"]:
            raise fail(400, "Reply must belong to this post.", "INVALID_PARENT")
        if parent["depth"] >= 2:
            raise fail(400, "Replies support a maximum of three levels.", "MAX_DEPTH")
    comment_id = str(uuid.uuid4())
    await execute(
        db,
        """INSERT INTO community_comments (id, post_id, parent_id, author_id, body, depth, created_at, updated_at)
                         VALUES (:id, :post, :parent, :author, :body, :depth, NOW(), NOW())""",
        {
            "id": comment_id,
            "post": post_id,
            "parent": parent["id"] if parent else None,
            "author": user["id"],
            "body": body,
            "depth": parent["depth"] + 1 if parent else 0,
        },
    )
    await _notify_reply(db, user, post, parent)
    return comment_dto(await raw_comment(db, comment_id, user["id"]), user)


async def edit_comment(db: Executor, user: dict, comment_id: str, body: str) -> None:
    comment = await writable_comment(db, comment_id, user["id"], lock=True)
    if comment["author_id"] != user["id"]:
        raise fail(403, "Only the author may edit this comment.", "NOT_AUTHOR")
    await execute(
        db, "UPDATE community_comments SET body = :body, edited_at = NOW(), updated_at = NOW() WHERE id = :id", {"body": body, "id": comment_id}
    )
    await audit(db, user["id"], "community.comment_edited", "community-comment", comment_id, {})


async def delete_comment(db: Executor, user: dict, comment_id: str) -> None:
    comment = await writable_comment(db, comment_id, user["id"], lock=True)
    if comment["author_id"] != user["id"]:
        raise fail(403, "Only the author may delete this comment.", "NOT_AUTHOR")
    await execute(
        db, "UPDATE community_comments SET status = 'deleted', body = '', deleted_at = NOW(), updated_at = NOW() WHERE id = :id", {"id": comment_id}
    )
    await audit(db, user["id"], "community.comment_deleted", "community-comment", comment_id, {})


async def vote(db: Executor, user: dict, target: str, target_id: str, value: int) -> dict:
    if target == "post":
        await writable_post(db, target_id, user["id"])
        table, column = "community_post_votes", "post_id"
    else:
        await writable_comment(db, target_id, user["id"])
        table, column = "community_comment_votes", "comment_id"
    if value == 0:
        await execute(db, f"DELETE FROM {table} WHERE user_id = :uid AND {column} = :id", {"uid": user["id"], "id": target_id})
    else:
        await execute(
            db,
            f"""INSERT INTO {table} (user_id, {column}, value) VALUES (:uid, :id, :value)
                              ON CONFLICT (user_id, {column}) DO UPDATE SET value = EXCLUDED.value""",
            {"uid": user["id"], "id": target_id, "value": value},
        )
    score = await one(db, f"SELECT coalesce(sum(value), 0)::int AS score FROM {table} WHERE {column} = :id", {"id": target_id})
    return {"score": int(score["score"]), "my_vote": value}


async def report(db: Executor, user: dict, target_type: str, target_id: str, reason: str) -> str:
    if target_type == "post":
        await visible_post(db, target_id, user["id"])
        column = "post_id"
    else:
        target = await one(db, "SELECT post_id, status FROM community_comments WHERE id = :id", {"id": target_id})
        if not target or target["status"] != "visible":
            raise fail(404, "Comment is unavailable.", "NOT_FOUND")
        await visible_post(db, target["post_id"], user["id"])
        column = "comment_id"
    if await one(db, f"SELECT 1 FROM community_reports WHERE reporter_id = :uid AND {column} = :id", {"uid": user["id"], "id": target_id}):
        raise fail(409, "You already reported this content.", "ALREADY_REPORTED")
    report_id = str(uuid.uuid4())
    inserted = await execute(
        db,
        f"""INSERT INTO community_reports (id, reporter_id, {column}, reason, created_at)
                                     VALUES (:id, :uid, :target, :reason, NOW()) ON CONFLICT DO NOTHING""",
        {"id": report_id, "uid": user["id"], "target": target_id, "reason": reason},
    )
    if not inserted:
        raise fail(409, "You already reported this content.", "ALREADY_REPORTED")
    await audit(db, user["id"], "community.reported", f"community-{target_type}", target_id, {"reportId": report_id})
    return report_id
