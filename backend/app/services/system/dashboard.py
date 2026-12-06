"""Administrator dashboard: real counts only.

Counts over tables owned by other tracks are taken only when the table and
the referenced columns exist, so a schema change elsewhere degrades a tile to
``null`` instead of failing the page.
"""

from app.core.database import Executor, one, rows, scalar
from app.core.permissions import has_permission
from app.services import email
from app.services.system.audit_logs import SELECT as AUDIT_SELECT
from app.services.system.audit_logs import dto as audit_dto
from app.services.system.common import iso


async def _columns(db: Executor, table: str) -> set[str]:
    found = await rows(
        db,
        """SELECT column_name FROM information_schema.columns
                              WHERE table_schema = 'public' AND table_name = :table""",
        {"table": table},
    )
    return {row["column_name"] for row in found}


async def count_where(db: Executor, table: str, needed: set[str], where: str, params: dict | None = None) -> int | None:
    columns = await _columns(db, table)
    if not columns or not needed <= columns:
        return None
    return int(await scalar(db, f"SELECT count(*) FROM {table} WHERE {where}", params or {}) or 0)


async def latest_jobs(db: Executor) -> list[dict]:
    found = await rows(
        db,
        """
        SELECT DISTINCT ON (r.job_key) r.job_key, r.status, r.started_at, r.finished_at, r.detail,
               (SELECT max(s.finished_at) FROM job_runs s WHERE s.job_key = r.job_key AND s.status = 'succeeded') AS last_success_at,
               (SELECT max(f.finished_at) FROM job_runs f WHERE f.job_key = r.job_key AND f.status = 'failed') AS last_failure_at,
               (SELECT count(*) FROM job_runs f WHERE f.job_key = r.job_key AND f.status = 'failed'
                  AND f.started_at > NOW() - INTERVAL '24 hours')::int AS failures_24h
        FROM job_runs r ORDER BY r.job_key, r.started_at DESC""",
    )
    return [
        {
            "job_key": row["job_key"],
            "last_status": row["status"],
            "last_started_at": iso(row["started_at"]),
            "last_finished_at": iso(row["finished_at"]),
            "last_success_at": iso(row["last_success_at"]),
            "last_failure_at": iso(row["last_failure_at"]),
            "failures_24h": row["failures_24h"],
            "last_error": (row["detail"] or {}).get("error") if row["status"] == "failed" else None,
        }
        for row in found
    ]


async def email_counts(db: Executor) -> dict:
    counts = {row["status"]: row["count"] for row in await rows(db, "SELECT status, count(*)::int AS count FROM email_outbox GROUP BY status")}
    return {
        "transport": email.transport(),
        **{status: counts.get(status, 0) for status in ("queued", "sending", "sent", "failed", "held", "cancelled")},
    }


async def overview(db: Executor, user: dict) -> dict:
    accounts = await one(
        db,
        """
        SELECT count(*) FILTER (WHERE role = 'student')::int AS students_total,
               count(*) FILTER (WHERE role = 'student' AND status = 'active')::int AS students_active,
               count(*) FILTER (WHERE role = 'student' AND status = 'suspended')::int AS students_suspended,
               count(*) FILTER (WHERE role = 'student' AND status = 'inactive')::int AS students_inactive,
               count(*) FILTER (WHERE role = 'student' AND must_change_password)::int AS students_pending_first_login,
               count(*) FILTER (WHERE role = 'student' AND created_at > NOW() - INTERVAL '30 days')::int AS students_new_30d,
               count(*) FILTER (WHERE role = 'admin')::int AS staff_total,
               count(*) FILTER (WHERE role = 'admin' AND status = 'active')::int AS staff_active,
               count(*) FILTER (WHERE role = 'admin' AND status <> 'active')::int AS staff_inactive
        FROM users""",
    )
    content = {
        "content_entries_published": await count_where(db, "content_entries", {"status"}, "status = 'published'"),
        "gallery_items_published": await count_where(db, "gallery_items", {"status"}, "status = 'published'"),
        "achievements_published": await count_where(db, "achievements", {"status"}, "status = 'published'"),
        "guests_published": await count_where(db, "guests", {"status"}, "status = 'published'"),
    }
    community = await one(
        db,
        """SELECT (SELECT count(*) FROM community_posts WHERE status = 'visible')::int AS posts_visible,
                                        (SELECT count(*) FROM community_reports WHERE status = 'open')::int AS reports_open""",
    )
    announcements = await one(
        db,
        """SELECT count(*) FILTER (WHERE status = 'published')::int AS published,
                                            count(*) FILTER (WHERE status = 'scheduled')::int AS scheduled
                                     FROM announcements""",
    )
    recent = []
    if has_permission(user, "audit:read"):
        recent = [audit_dto(row) for row in await rows(db, AUDIT_SELECT + " ORDER BY a.created_at DESC, a.id DESC LIMIT 10")]
    return {
        "accounts": dict(accounts),
        "content": content,
        "community": dict(community),
        "announcements": dict(announcements),
        "contact_enquiries_new": await count_where(db, "contact_enquiries", {"status"}, "status = 'new'"),
        "email_queue": await email_counts(db),
        "jobs": await latest_jobs(db),
        "recent_activity": recent,
        "recent_activity_visible": has_permission(user, "audit:read"),
    }
