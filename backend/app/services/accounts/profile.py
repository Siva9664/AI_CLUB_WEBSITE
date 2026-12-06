"""Self-service profile and preferences.

Identity fields are owned by administrators. Any attempt by the account
holder to change one is rejected and audited; only presentation fields
(bio, profile links, skills) and preferences are editable.
"""

from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.audit import audit
from app.core.database import Executor, as_json, execute, one, rows
from app.services.accounts.users import parse_preferences
from app.services.system.common import iso

PROTECTED_FIELDS = {
    "id",
    "member_id",
    "memberId",
    "academic_roll_number",
    "academicRollNumber",
    "register_number",
    "registerNumber",
    "roll_number",
    "rollNumber",
    "name",
    "official_name",
    "officialName",
    "email",
    "department",
    "academic_year",
    "academicYear",
    "batch",
    "section",
    "group",
    "team",
    "status",
    "role",
    "role_key",
    "roleKey",
    "permissions",
    "must_change_password",
    "mustChangePassword",
    "avatar_file_id",
    "avatar_url",
    "created_at",
    "updated_at",
}
PROFILE_HOSTS = {
    "github_url": ({"github.com", "www.github.com"}, "GitHub"),
    "linkedin_url": ({"linkedin.com", "www.linkedin.com", "in.linkedin.com"}, "LinkedIn"),
    "hackerrank_url": ({"hackerrank.com", "www.hackerrank.com"}, "HackerRank"),
}
DEFAULT_PREFERENCES = {"theme": "system", "reduced_motion": False, "notifications": {"email_announcements": True, "community_activity": True}}


def _profile_url(field: str, value: str | None) -> str | None:
    value = (value or "").strip()
    if not value:
        return None
    hosts, label = PROFILE_HOSTS[field]
    parts = urlsplit(value)
    if (
        parts.scheme != "https"
        or (parts.hostname or "").lower() not in hosts
        or parts.username
        or parts.password
        or parts.port not in (None, 443)
        or len(value) > 500
        or any(ch.isspace() for ch in value)
    ):
        raise ValueError(f"Enter a valid HTTPS {label} profile URL.")
    return value


class ProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bio: str | None = Field(default=None, max_length=2000)
    github_url: str | None = None
    linkedin_url: str | None = None
    hackerrank_url: str | None = None
    skills: list[str] | None = Field(default=None, max_length=20)

    @field_validator("github_url", "linkedin_url", "hackerrank_url")
    @classmethod
    def _url(cls, value: str | None, info) -> str | None:
        return _profile_url(info.field_name, value)

    @field_validator("bio")
    @classmethod
    def _bio(cls, value: str | None) -> str | None:
        return None if value is None else value.strip()

    @field_validator("skills")
    @classmethod
    def _skills(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        seen, result = set(), []
        for skill in value:
            skill = " ".join(str(skill).split())
            if not 1 <= len(skill) <= 40:
                raise ValueError("Each skill must be 1 to 40 characters.")
            if skill.lower() not in seen:
                seen.add(skill.lower())
                result.append(skill)
        return result


class NotificationPreferences(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email_announcements: bool | None = None
    community_activity: bool | None = None


class PreferencesUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    theme: Literal["light", "dark", "system"] | None = None
    reduced_motion: bool | None = None
    notifications: NotificationPreferences | None = None


def effective_preferences(stored) -> dict:
    stored = parse_preferences(stored)
    notifications = {**DEFAULT_PREFERENCES["notifications"], **(stored.get("notifications") or {})}
    merged = {**DEFAULT_PREFERENCES, **{k: v for k, v in stored.items() if k in DEFAULT_PREFERENCES}}
    merged["notifications"] = {k: bool(v) for k, v in notifications.items() if k in DEFAULT_PREFERENCES["notifications"]}
    return merged


async def get_profile(db: Executor, user_id: str) -> dict:
    row = await one(
        db,
        """SELECT u.id, u.member_id, u.email, u.name, u.role, u.role_key, u.status, u.preferences, u.created_at,
                  COALESCE(NULLIF(p.academic_roll_number, ''), u.roll_number) AS academic_roll_number,
                  p.department, p.academic_year, p.batch, p.section, p.team, p.github_url, p.linkedin_url, p.hackerrank_url,
                  p.description, p.avatar_file_id, p.updated_at AS profile_updated_at
           FROM users u LEFT JOIN student_profiles p ON p.user_id = u.id WHERE u.id = :id""",
        {"id": user_id},
    )
    skills = [
        r["skill_name"]
        for r in await rows(db, "SELECT skill_name FROM profile_skills WHERE user_id = :id ORDER BY sort_order, skill_name", {"id": user_id})
    ]
    is_student = row["role"] == "student"
    return {
        "identity": {
            "id": row["id"],
            "member_id": row["member_id"],
            "academic_roll_number": row["academic_roll_number"] or None,
            "name": row["name"],
            "email": row["email"],
            "role": row["role"],
            "role_key": row["role_key"],
            "status": row["status"],
            "department": row["department"] if is_student else None,
            "academic_year": row["academic_year"] if is_student else None,
            "batch": row["batch"] if is_student else None,
            "section": row["section"] if is_student else None,
            "group": row["team"] if is_student else None,
            "member_since": iso(row["created_at"]),
        },
        "editable": {
            "bio": row["description"] or "",
            "github_url": row["github_url"],
            "linkedin_url": row["linkedin_url"],
            "hackerrank_url": row["hackerrank_url"],
            "skills": skills,
        },
        "editable_fields": sorted(ProfileUpdate.model_fields) if is_student else [],
        "protected_fields": [
            "member_id",
            "academic_roll_number",
            "name",
            "email",
            "department",
            "academic_year",
            "batch",
            "section",
            "group",
            "status",
            "role",
            "permissions",
        ],
        "avatar_url": f"/api/v1/me/avatar?v={row['avatar_file_id'][:8]}" if row["avatar_file_id"] else None,
        "preferences": effective_preferences(row["preferences"]),
        "updated_at": iso(row["profile_updated_at"]),
    }


async def record_protected_attempt(db: Executor, user: dict, fields: list[str]) -> None:
    await audit(db, user["id"], "profile.protected_field_rejected", "student-profile", user["id"], {"fields": sorted(fields)}, "blocked")


async def update_profile(db: Executor, user: dict, data: ProfileUpdate) -> None:
    changes = data.model_dump(exclude_unset=True)
    await execute(db, "INSERT INTO student_profiles (user_id) VALUES (:id) ON CONFLICT (user_id) DO NOTHING", {"id": user["id"]})
    columns = {"bio": "description", "github_url": "github_url", "linkedin_url": "linkedin_url", "hackerrank_url": "hackerrank_url"}
    assignments = {columns[key]: (value if key != "bio" else (value or "")) for key, value in changes.items() if key in columns}
    if assignments:
        sql = ", ".join(f"{column} = :{column}" for column in assignments)
        await execute(db, f"UPDATE student_profiles SET {sql}, updated_at = NOW() WHERE user_id = :id", {**assignments, "id": user["id"]})
    if "skills" in changes and changes["skills"] is not None:
        await execute(db, "DELETE FROM profile_skills WHERE user_id = :id", {"id": user["id"]})
        if changes["skills"]:
            await execute(
                db,
                "INSERT INTO profile_skills (user_id, skill_name, sort_order) VALUES (:id, :skill, :sort)",
                [{"id": user["id"], "skill": skill, "sort": index} for index, skill in enumerate(changes["skills"])],
            )
        await execute(db, "UPDATE student_profiles SET updated_at = NOW() WHERE user_id = :id", {"id": user["id"]})
    await audit(db, user["id"], "profile.updated", "student-profile", user["id"], {"fields": sorted(changes)})


async def update_preferences(db: Executor, user_id: str, data: PreferencesUpdate) -> dict:
    row = await one(db, "SELECT preferences FROM users WHERE id = :id FOR UPDATE", {"id": user_id})
    stored = parse_preferences(row["preferences"] if row else {})
    changes = data.model_dump(exclude_unset=True, exclude_none=True)
    if "notifications" in changes:
        stored["notifications"] = {**(stored.get("notifications") or {}), **changes.pop("notifications")}
    stored.update(changes)
    await execute(db, "UPDATE users SET preferences = CAST(:p AS jsonb), updated_at = NOW() WHERE id = :id", {"p": as_json(stored), "id": user_id})
    return effective_preferences(stored)
