"""Community shared rules, SQL fragments and serialisers (ported from server/community.js)."""

import base64
import json
from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.core.database import Executor, rows
from app.core.permissions import has_permission
from app.services.system.common import fail, iso

TAGS = ("AI", "ML", "Projects", "Help", "Events", "Announcements")
Tag = Literal["AI", "ML", "Projects", "Help", "Events", "Announcements"]


def can_moderate(user: dict) -> bool:
    return has_permission(user, "community:moderate")


def _https_link(value: str | None) -> str | None:
    value = (value or "").strip()
    if not value:
        return None
    parts = urlsplit(value)
    if len(value) > 1500 or parts.scheme != "https" or not parts.hostname or parts.username or parts.password or any(c.isspace() for c in value):
        raise ValueError("Use an HTTPS link without credentials.")
    return value


class AttachmentRef(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    id: str = Field(pattern=r"^[0-9a-f-]{36}$")
    description: str = Field(default="", max_length=300)


class PostInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    title: str = Field(min_length=1, max_length=180)
    body: str = Field(min_length=1, max_length=15000)
    tag: Tag = "AI"
    link_url: str | None = None
    attachments: list[AttachmentRef] = Field(default_factory=list, max_length=4)

    _link = field_validator("link_url")(classmethod(lambda cls, v: _https_link(v)))

    @model_validator(mode="after")
    def _unique(self) -> "PostInput":
        if len({item.id for item in self.attachments}) != len(self.attachments):
            raise ValueError("Duplicate attachments.")
        return self


class CommentInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    body: str = Field(min_length=1, max_length=5000)
    parent_id: str | None = Field(default=None, pattern=r"^[0-9a-f-]{36}$")


class CommentEdit(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    body: str = Field(min_length=1, max_length=5000)


class VoteInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    value: Literal[-1, 0, 1]


class ReportInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    target_type: Literal["post", "comment"]
    target_id: str = Field(pattern=r"^[0-9a-f-]{36}$")
    reason: str = Field(min_length=3, max_length=500)


def encode_cursor(value: dict) -> str:
    return base64.urlsafe_b64encode(json.dumps(value, separators=(",", ":"), default=str).encode()).decode().rstrip("=")


def decode_cursor(value: str | None) -> dict | None:
    if not value:
        return None
    try:
        padded = value + "=" * (-len(value) % 4)
        decoded = json.loads(base64.urlsafe_b64decode(padded.encode()).decode())
    except (ValueError, UnicodeDecodeError):
        raise fail(400, "Invalid pagination cursor.", "INVALID_CURSOR") from None
    if not isinstance(decoded, dict):
        raise fail(400, "Invalid pagination cursor.", "INVALID_CURSOR")
    return decoded


AUTHOR_JOIN = " LEFT JOIN users u ON u.id = x.author_id "
AUTHOR_COLUMNS = "u.name AS author_name, u.status AS author_status"
POST_SELECT = f"""SELECT x.*, {AUTHOR_COLUMNS},
  (SELECT coalesce(sum(value), 0)::int FROM community_post_votes WHERE post_id = x.id) AS score,
  coalesce((SELECT value FROM community_post_votes WHERE post_id = x.id AND user_id = :uid), 0) AS my_vote,
  (SELECT count(*)::int FROM community_comments WHERE post_id = x.id AND status = 'visible') AS comment_count
  FROM community_posts x {AUTHOR_JOIN}"""
COMMENT_SELECT = f"""SELECT x.*, {AUTHOR_COLUMNS},
  (SELECT coalesce(sum(value), 0)::int FROM community_comment_votes WHERE comment_id = x.id) AS score,
  coalesce((SELECT value FROM community_comment_votes WHERE comment_id = x.id AND user_id = :uid), 0) AS my_vote
  FROM community_comments x {AUTHOR_JOIN}"""


def author(row: dict) -> dict:
    active = bool(row.get("author_id")) and row.get("author_status") == "active"
    # Profile photos are private to their owner and administrators, so they are not exposed here.
    return {"id": row["author_id"] if active else None, "name": row["author_name"] if active else "Former member"}


async def post_dtos(db: Executor, found: list[dict], user: dict, *, moderation: bool = False) -> list[dict]:
    if not found:
        return []
    images = await rows(
        db,
        """SELECT a.post_id, a.media_id, a.description, a.sort_order, m.width, m.height FROM community_post_attachments a
           JOIN community_media m ON m.id = a.media_id
           WHERE m.state = 'attached' AND a.post_id = ANY(:ids) ORDER BY a.sort_order""",
        {"ids": [row["id"] for row in found]},
    )
    base = "/api/v1/admin/community/media" if moderation else "/api/v1/community/media"
    return [
        {
            "id": row["id"],
            "title": row["title"],
            "body": row["body"],
            "tag": row["tag"],
            "link_url": row["link_url"],
            "author": author(row),
            "created_at": iso(row["created_at"]),
            "edited_at": iso(row["edited_at"]),
            "status": row["status"],
            "is_locked": bool(row["is_locked"]),
            "is_pinned": bool(row["is_pinned"]),
            "pinned_at": iso(row["pinned_at"]),
            "score": int(row["score"] or 0),
            "my_vote": int(row["my_vote"] or 0),
            "comment_count": int(row["comment_count"] or 0),
            "can_edit": row["author_id"] == user["id"] and row["status"] == "visible" and not row["is_locked"],
            "attachments": [
                {
                    "id": image["media_id"],
                    "description": image["description"],
                    "width": image["width"],
                    "height": image["height"],
                    "url": f"{base}/{image['media_id']}",
                    "thumbnail_url": f"{base}/{image['media_id']}/thumbnail",
                }
                for image in images
                if image["post_id"] == row["id"]
            ],
        }
        for row in found
    ]


def comment_dto(row: dict, user: dict) -> dict:
    visible = row["status"] == "visible"
    return {
        "id": row["id"],
        "post_id": row["post_id"],
        "parent_id": row["parent_id"],
        "depth": row["depth"],
        "status": row["status"],
        "body": row["body"] if visible else "",
        "author": author(row) if visible else {"id": None, "name": "Unavailable member"},
        "score": int(row["score"] or 0) if visible else 0,
        "my_vote": int(row["my_vote"] or 0) if visible else 0,
        "created_at": iso(row["created_at"]),
        "edited_at": iso(row["edited_at"]) if visible else None,
        "can_edit": visible and row["author_id"] == user["id"],
        "reply_count": int(row.get("reply_count") or 0),
    }
