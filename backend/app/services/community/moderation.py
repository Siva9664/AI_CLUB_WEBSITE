"""Community moderation queue and actions (ported from server/routes/community-moderation.js)."""

from datetime import datetime

from app.core.audit import audit
from app.core.database import Executor, execute, one, rows
from app.services.community.common import COMMENT_SELECT, POST_SELECT, author, decode_cursor, encode_cursor, post_dtos
from app.services.community.posts import raw_comment, raw_post
from app.services.system.common import fail, is_uuid, iso

POST_ACTIONS = {"hide": "hidden", "remove": "removed", "restore": "visible", "lock": None, "unlock": None}
COMMENT_ACTIONS = {"hide": "hidden", "remove": "removed", "restore": "visible"}


def _check_cursor(current: dict | None, status: str) -> None:
    if current and (current.get("status") != status or not is_uuid(str(current.get("id"))) or "created_at" not in current):
        raise fail(400, "Invalid cursor.", "INVALID_CURSOR")


async def reports(db: Executor, user: dict, *, status: str, limit: int, cursor: str | None) -> dict:
    current = decode_cursor(cursor)
    _check_cursor(current, status)
    filters, values = [], {"limit": limit + 1}
    if status != "all":
        filters.append("r.status = :status")
        values["status"] = status
    if current:
        filters.append("(r.created_at < :c_created OR (r.created_at = :c_created AND r.id < :c_id))")
        values.update({"c_created": datetime.fromisoformat(current["created_at"]), "c_id": current["id"]})
    found = await rows(
        db,
        f"""SELECT r.*, u.name AS reporter_name, u.status AS reporter_status, c.post_id AS comment_post_id,
                                      m.name AS moderator_name
                               FROM community_reports r LEFT JOIN users u ON u.id = r.reporter_id
                               LEFT JOIN users m ON m.id = r.moderator_id
                               LEFT JOIN community_comments c ON c.id = r.comment_id
                               {("WHERE " + " AND ".join(filters)) if filters else ""}
                               ORDER BY r.created_at DESC, r.id DESC LIMIT :limit""",
        values,
    )
    items = []
    for row in found[:limit]:
        target = await raw_post(db, row["post_id"], user["id"]) if row["post_id"] else await raw_comment(db, row["comment_id"], user["id"])
        items.append(
            {
                "id": row["id"],
                "reason": row["reason"],
                "status": row["status"],
                "resolution": row["resolution"],
                "created_at": iso(row["created_at"]),
                "resolved_at": iso(row["resolved_at"]),
                "moderator_name": row["moderator_name"],
                "reporter_name": row["reporter_name"] if row["reporter_status"] == "active" else "Former member",
                "target_type": "post" if row["post_id"] else "comment",
                "target_id": row["post_id"] or row["comment_id"],
                "post_id": row["post_id"] or row["comment_post_id"],
                "target": {
                    "title": target.get("title"),
                    "body": target["body"],
                    "status": target["status"],
                    "is_locked": bool(target.get("is_locked")),
                }
                if target
                else None,
            }
        )
    next_cursor = None
    if len(found) > limit:
        last = found[limit - 1]
        next_cursor = encode_cursor({"created_at": last["created_at"].isoformat(), "id": last["id"], "status": status})
    return {"items": items, "next_cursor": next_cursor}


async def content(db: Executor, user: dict, kind: str, *, status: str, limit: int, cursor: str | None) -> dict:
    current = decode_cursor(cursor)
    _check_cursor(current, status)
    values = {"uid": user["id"], "status": status, "limit": limit + 1}
    where = ["x.status = :status"]
    if current:
        where.append("(x.created_at < :c_created OR (x.created_at = :c_created AND x.id < :c_id))")
        values.update({"c_created": datetime.fromisoformat(current["created_at"]), "c_id": current["id"]})
    select = POST_SELECT if kind == "post" else COMMENT_SELECT
    found = await rows(db, f"{select} WHERE {' AND '.join(where)} ORDER BY x.created_at DESC, x.id DESC LIMIT :limit", values)
    page = found[:limit]
    if kind == "post":
        items = await post_dtos(db, page, user, moderation=True)
    else:
        items = [
            {
                "id": row["id"],
                "post_id": row["post_id"],
                "body": row["body"],
                "status": row["status"],
                "created_at": iso(row["created_at"]),
                "edited_at": iso(row["edited_at"]),
                "author": author(row),
            }
            for row in page
        ]
    next_cursor = None
    if len(found) > limit:
        last = page[-1]
        next_cursor = encode_cursor({"created_at": last["created_at"].isoformat(), "id": last["id"], "status": status})
    return {"items": items, "next_cursor": next_cursor}


async def post_detail(db: Executor, user: dict, post_id: str) -> dict:
    row = await raw_post(db, post_id, user["id"])
    if not row or row["status"] == "deleted":
        raise fail(404, "Post is unavailable.", "NOT_FOUND")
    return (await post_dtos(db, [row], user, moderation=True))[0]


async def resolve_report(db: Executor, user: dict, report_id: str, status: str, reason: str) -> None:
    report = await one(db, "SELECT * FROM community_reports WHERE id = :id FOR UPDATE", {"id": report_id if is_uuid(report_id) else ""})
    if not report:
        raise fail(404, "Report is unavailable.", "NOT_FOUND")
    if report["status"] != "open":
        raise fail(409, "This report is already closed.", "REPORT_CLOSED")
    await execute(
        db,
        """UPDATE community_reports SET status = :status, resolution = :reason, moderator_id = :uid, resolved_at = NOW()
                         WHERE id = :id""",
        {"status": status, "reason": reason, "uid": user["id"], "id": report_id},
    )
    await audit(
        db, user["id"], f"community.report_{status}", "community-report", report_id, {"reason": reason, "from": report["status"], "to": status}
    )


async def moderate(db: Executor, user: dict, kind: str, target_id: str, action: str, reason: str) -> dict:
    actions = POST_ACTIONS if kind == "post" else COMMENT_ACTIONS
    if action not in actions:
        raise fail(422, "Unsupported moderation action.", "VALIDATION_ERROR")
    target = await (raw_post if kind == "post" else raw_comment)(db, target_id, user["id"], lock=True)
    if not target or target["status"] == "deleted":
        raise fail(404, "Content is unavailable.", "NOT_FOUND")
    table = "community_posts" if kind == "post" else "community_comments"
    new_status = target["status"]
    if action in ("lock", "unlock"):
        if target["status"] != "visible":
            raise fail(409, "Restore the post before changing its lock.", "NOT_VISIBLE")
        await execute(
            db, "UPDATE community_posts SET is_locked = :locked, updated_at = NOW() WHERE id = :id", {"locked": action == "lock", "id": target_id}
        )
    else:
        new_status = actions[action]
        if kind == "comment" and new_status == "visible":
            post = await raw_post(db, target["post_id"], user["id"])
            if not post or post["status"] != "visible":
                raise fail(409, "Restore the discussion first.", "POST_NOT_VISIBLE")
        await execute(db, f"UPDATE {table} SET status = :status, updated_at = NOW() WHERE id = :id", {"status": new_status, "id": target_id})
        if kind == "post" and new_status != "visible":
            await execute(db, "UPDATE community_posts SET is_pinned = FALSE, pinned_by = NULL, pinned_at = NULL WHERE id = :id", {"id": target_id})
    await audit(
        db,
        user["id"],
        f"community.{action}",
        f"community-{kind}",
        target_id,
        {
            "reason": reason,
            "from": target["status"],
            "to": new_status,
            "wasLocked": bool(target.get("is_locked")),
            "wasPinned": bool(target.get("is_pinned")),
        },
    )
    return {"ok": True, "status": new_status}


async def pin(db: Executor, user: dict, post_id: str, reason: str, pinned: bool) -> None:
    post = await raw_post(db, post_id, user["id"], lock=True)
    if not post or (pinned and post["status"] != "visible"):
        raise fail(404, "Post is unavailable.", "NOT_FOUND")
    if bool(post["is_pinned"]) == pinned:
        return
    if pinned:
        await execute(db, "SELECT pg_advisory_xact_lock(hashtext('ai-club-community-pins'))")
        count = await one(db, "SELECT count(*)::int AS count FROM community_posts WHERE status = 'visible' AND is_pinned = TRUE")
        if count["count"] >= 3:
            raise fail(409, "Three announcements are already pinned. Unpin one first.", "PIN_LIMIT")
        await execute(
            db,
            "UPDATE community_posts SET is_pinned = TRUE, pinned_by = :uid, pinned_at = NOW(), updated_at = NOW() WHERE id = :id",
            {"uid": user["id"], "id": post_id},
        )
    else:
        await execute(
            db, "UPDATE community_posts SET is_pinned = FALSE, pinned_by = NULL, pinned_at = NULL, updated_at = NOW() WHERE id = :id", {"id": post_id}
        )
    await audit(db, user["id"], "community.pinned" if pinned else "community.unpinned", "community-post", post_id, {"reason": reason})


async def queue_summary(db: Executor) -> dict:
    row = await one(
        db,
        """SELECT (SELECT count(*) FROM community_reports WHERE status = 'open')::int AS open_reports,
                                  (SELECT count(*) FROM community_posts WHERE status = 'hidden')::int AS hidden_posts,
                                  (SELECT count(*) FROM community_posts WHERE status = 'removed')::int AS removed_posts,
                                  (SELECT count(*) FROM community_comments WHERE status = 'hidden')::int AS hidden_comments,
                                  (SELECT count(*) FROM community_posts WHERE status = 'visible' AND is_locked)::int AS locked_posts""",
    )
    return dict(row)
