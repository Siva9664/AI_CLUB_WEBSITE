"""Student portal landing data (GET /student/dashboard): profile summary, inbox and community activity."""

from fastapi import APIRouter, Depends, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import NO_STORE, require_student
from app.core.database import get_session, one, rows
from app.services.accounts import profile
from app.services.notifications import inbox
from app.services.system.common import PageParams, iso

router = APIRouter()


@router.get("/dashboard")
async def student_dashboard(response: Response, user: dict = Depends(require_student), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    details = await profile.get_profile(db, user["id"])
    editable = details["editable"]
    completion_fields = [
        bool(editable["bio"]),
        bool(editable["skills"]),
        bool(details["avatar_url"]),
        any(editable[key] for key in ("github_url", "linkedin_url", "hackerrank_url")),
    ]
    notifications, _, unread = await inbox.list_inbox(db, user["id"], PageParams(page=1, page_size=5), False)
    community = await one(
        db,
        """
        SELECT (SELECT count(*) FROM community_posts WHERE author_id = :uid AND status = 'visible')::int AS my_posts,
               (SELECT count(*) FROM community_comments WHERE author_id = :uid AND status = 'visible')::int AS my_comments""",
        {"uid": user["id"]},
    )
    recent_posts = await rows(
        db,
        """SELECT id, title, tag, created_at FROM community_posts WHERE status = 'visible'
                                     ORDER BY is_pinned DESC, created_at DESC, id DESC LIMIT 5""",
    )
    return {
        "profile": {
            **details["identity"],
            "avatar_url": details["avatar_url"],
            "completion_percent": round(sum(completion_fields) / len(completion_fields) * 100),
        },
        "notifications": {"unread": unread, "recent": notifications},
        "community": {
            **dict(community),
            "recent_posts": [{"id": p["id"], "title": p["title"], "tag": p["tag"], "created_at": iso(p["created_at"])} for p in recent_posts],
        },
    }


PREFIX = "/student"
TAGS = ["student portal"]
