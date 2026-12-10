"""Student accounts: identity, academic placement and administration."""

import re
import uuid
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from sqlalchemy.exc import IntegrityError

from app.core.audit import audit
from app.core.database import Executor, execute, one, rows, scalar
from app.core.passwords import hash_password, temporary_password
from app.services import email
from app.services.accounts import users
from app.services.system.common import EMAIL_RE, MEMBER_ID_RE, REGISTER_NUMBER_RE, PageParams, fail, iso, like_pattern


def _clean_text(value: str | None, limit: int) -> str:
    value = re.sub(r"\s+", " ", (value or "").strip())
    if len(value) > limit:
        raise ValueError(f"Use at most {limit} characters.")
    return value


def check_member_id(value: str | None) -> str | None:
    if value is not None and not MEMBER_ID_RE.match(value):
        raise ValueError("Member ID may contain letters, digits, '.', '_', '/' and '-' only.")
    return value


def check_register_number(value: str | None) -> str | None:
    if value is not None and not REGISTER_NUMBER_RE.match(value):
        raise ValueError("Register number may contain letters, digits, '/' and '-' only.")
    return value


def check_email(value: str | None) -> str | None:
    value = (value or "").strip().lower()
    if not value:
        return None
    if not EMAIL_RE.match(value):
        raise ValueError("Enter a valid email address.")
    return value


def check_name(value: str | None) -> str | None:
    return None if value is None else _clean_text(value, 160)


def check_text(value: str | None) -> str | None:
    return None if value is None else _clean_text(value, 120)


class StudentFields(BaseModel):
    """Validation shared by the create API, the update API and bulk import."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    # Optional: when it is not given, the register number doubles as the account's internal member ID.
    member_id: str | None = Field(default=None, min_length=3, max_length=80)
    academic_roll_number: str = Field(min_length=3, max_length=40)
    name: str = Field(min_length=2, max_length=160)
    email: str | None = Field(default=None, max_length=254)
    department: str = Field(default="", max_length=120)
    academic_year: int | None = Field(default=None, ge=1, le=6)
    batch: str = Field(default="", max_length=40)
    section: str = Field(default="", max_length=20)
    group: str = Field(default="", max_length=60)

    _v_blank = field_validator("member_id", mode="before")(classmethod(lambda cls, v: None if isinstance(v, str) and not v.strip() else v))
    _v_member = field_validator("member_id")(classmethod(lambda cls, v: check_member_id(v)))
    _v_register = field_validator("academic_roll_number")(classmethod(lambda cls, v: check_register_number(v)))
    _v_name = field_validator("name")(classmethod(lambda cls, v: check_name(v)))
    _v_email = field_validator("email")(classmethod(lambda cls, v: check_email(v)))
    _v_text = field_validator("department", "batch", "section", "group")(classmethod(lambda cls, v: check_text(v)))

    @model_validator(mode="after")
    def _default_member_id(self) -> "StudentFields":
        if not self.member_id:
            self.member_id = self.academic_roll_number
        return self

    def separate_member_id(self) -> str | None:
        """The member ID when it differs from the register number (which is checked on its own)."""
        return None if (self.member_id or "").lower() == self.academic_roll_number.lower() else self.member_id


class StudentCreate(StudentFields):
    status: Literal["active", "inactive", "suspended"] = "active"
    send_email: bool = False


class StudentUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    member_id: str | None = Field(default=None, min_length=3, max_length=80)
    academic_roll_number: str | None = Field(default=None, min_length=3, max_length=40)
    name: str | None = Field(default=None, min_length=2, max_length=160)
    email: str | None = Field(default=None, max_length=254)
    department: str | None = Field(default=None, max_length=120)
    academic_year: int | None = Field(default=None, ge=1, le=6)
    batch: str | None = Field(default=None, max_length=40)
    section: str | None = Field(default=None, max_length=20)
    group: str | None = Field(default=None, max_length=60)
    status: Literal["active", "inactive", "suspended"] | None = None

    _v_blank = field_validator("member_id", mode="before")(classmethod(lambda cls, v: None if isinstance(v, str) and not v.strip() else v))
    _v_member = field_validator("member_id")(classmethod(lambda cls, v: check_member_id(v)))
    _v_register = field_validator("academic_roll_number")(classmethod(lambda cls, v: check_register_number(v)))
    _v_name = field_validator("name")(classmethod(lambda cls, v: check_name(v)))
    _v_email = field_validator("email")(classmethod(lambda cls, v: check_email(v)))
    _v_text = field_validator("department", "batch", "section", "group")(classmethod(lambda cls, v: check_text(v)))


STUDENT_SELECT = """SELECT u.id, u.member_id, u.email, u.name, u.status, u.role_key, u.must_change_password, u.last_login_at,
       u.created_at, u.updated_at, COALESCE(NULLIF(p.academic_roll_number, ''), u.roll_number, '') AS academic_roll_number,
       COALESCE(p.department, '') AS department, p.academic_year, COALESCE(p.batch, '') AS batch,
       COALESCE(p.section, '') AS section, COALESCE(p.team, '') AS team, p.avatar_file_id
FROM users u LEFT JOIN student_profiles p ON p.user_id = u.id
WHERE u.role = 'student'"""

SORTS = {
    "name": "lower(u.name)",
    "member_id": "lower(u.member_id)",
    "created_at": "u.created_at",
    "last_login_at": "u.last_login_at",
    "academic_roll_number": "lower(p.academic_roll_number)",
}


def student_dto(row: dict) -> dict:
    return {
        "id": row["id"],
        "member_id": row["member_id"],
        "academic_roll_number": row["academic_roll_number"] or None,
        "name": row["name"],
        "email": row["email"],
        "status": row["status"],
        "role_key": row["role_key"],
        "department": row["department"],
        "academic_year": row["academic_year"],
        "batch": row["batch"],
        "section": row["section"],
        "group": row["team"],
        "must_change_password": bool(row["must_change_password"]),
        "avatar_url": f"/api/v1/admin/students/{row['id']}/avatar?v={row['avatar_file_id'][:8]}" if row["avatar_file_id"] else None,
        "last_login_at": iso(row["last_login_at"]),
        "created_at": iso(row["created_at"]),
        "updated_at": iso(row["updated_at"]),
    }


def build_filters(*, q=None, department=None, academic_year=None, batch=None, section=None, group=None, status=None) -> tuple[str, dict]:
    where, values = [], {}
    if q:
        where.append("(u.name ILIKE :q OR u.member_id ILIKE :q OR u.email ILIKE :q OR p.academic_roll_number ILIKE :q)")
        values["q"] = like_pattern(q)
    for field, column, value in (
        ("department", "p.department", department),
        ("batch", "p.batch", batch),
        ("section", "p.section", section),
        ("group", "p.team", group),
    ):
        if value:
            where.append(f"lower({column}) = lower(:{field})")
            values[field] = value
    if academic_year:
        where.append("p.academic_year = :academic_year")
        values["academic_year"] = academic_year
    if status:
        where.append("u.status = :status")
        values["status"] = status
    return (" AND " + " AND ".join(where)) if where else "", values


async def list_students(db: Executor, params: PageParams, filters: dict, sort: str = "name", order: str = "asc") -> tuple[list[dict], int]:
    clause, values = build_filters(**filters)
    direction = "DESC" if order == "desc" else "ASC"
    order_by = f"{SORTS.get(sort, SORTS['name'])} {direction} NULLS LAST, u.id"
    total = await scalar(db, f"SELECT count(*) FROM ({STUDENT_SELECT}{clause}) s", values)
    found = await rows(
        db,
        f"{STUDENT_SELECT}{clause} ORDER BY {order_by} LIMIT :limit OFFSET :offset",
        {**values, "limit": params.page_size, "offset": params.offset},
    )
    return [student_dto(row) for row in found], int(total or 0)


async def all_students(db: Executor, filters: dict, limit: int = 20000) -> list[dict]:
    clause, values = build_filters(**filters)
    found = await rows(db, f"{STUDENT_SELECT}{clause} ORDER BY lower(u.member_id), u.id LIMIT :limit", {**values, "limit": limit})
    return [student_dto(row) for row in found]


async def facets(db: Executor) -> dict:
    found = await rows(
        db,
        """SELECT 'department' AS facet, p.department AS value, count(*)::int AS count FROM student_profiles p
             JOIN users u ON u.id = p.user_id WHERE u.role = 'student' AND p.department <> '' GROUP BY p.department
           UNION ALL SELECT 'batch', p.batch, count(*)::int FROM student_profiles p
             JOIN users u ON u.id = p.user_id WHERE u.role = 'student' AND p.batch <> '' GROUP BY p.batch
           UNION ALL SELECT 'section', p.section, count(*)::int FROM student_profiles p
             JOIN users u ON u.id = p.user_id WHERE u.role = 'student' AND p.section <> '' GROUP BY p.section
           UNION ALL SELECT 'group', p.team, count(*)::int FROM student_profiles p
             JOIN users u ON u.id = p.user_id WHERE u.role = 'student' AND p.team <> '' GROUP BY p.team
           UNION ALL SELECT 'academic_year', p.academic_year::text, count(*)::int FROM student_profiles p
             JOIN users u ON u.id = p.user_id WHERE u.role = 'student' AND p.academic_year IS NOT NULL GROUP BY p.academic_year""",
    )
    result: dict[str, list] = {"department": [], "academic_year": [], "batch": [], "section": [], "group": []}
    for row in found:
        value = int(row["value"]) if row["facet"] == "academic_year" else row["value"]
        result[row["facet"]].append({"value": value, "count": row["count"]})
    for values in result.values():
        values.sort(key=lambda item: str(item["value"]).lower())
    return result


async def get_student(db: Executor, user_id: str) -> dict:
    row = await one(db, STUDENT_SELECT + " AND u.id = :id", {"id": user_id})
    if not row:
        raise fail(404, "Student not found.", "NOT_FOUND")
    return student_dto(row)


INSERT_USER = """INSERT INTO users (id, member_id, email, name, password_hash, role, role_key, status, permissions,
   must_change_password, created_at, updated_at)
 VALUES (:id, :member_id, :email, :name, :hash, 'student', 'student', :status, '[]'::jsonb, TRUE, NOW(), NOW())"""
INSERT_PROFILE = """INSERT INTO student_profiles (user_id, department, academic_year, batch, section, team, academic_roll_number,
   description, created_at, updated_at)
 VALUES (:id, :department, :academic_year, :batch, :section, :team, :roll, '', NOW(), NOW())"""


def insert_params(user_id: str, data: StudentFields, password_hash: str, status: str = "active") -> dict:
    return {
        "id": user_id,
        "member_id": data.member_id,
        "email": data.email,
        "name": data.name,
        "hash": password_hash,
        "status": status,
        "department": data.department,
        "academic_year": data.academic_year,
        "batch": data.batch,
        "section": data.section,
        "team": data.group,
        "roll": data.academic_roll_number,
    }


async def create_student(db: Executor, actor: dict, data: StudentCreate) -> tuple[dict, str]:
    users.raise_conflicts(
        await users.identity_conflicts(db, member_id=data.separate_member_id(), email=data.email, register_number=data.academic_roll_number)
    )
    password = temporary_password()
    user_id = str(uuid.uuid4())
    params = insert_params(user_id, data, await hash_password(password), data.status)
    try:
        await execute(db, INSERT_USER, params)
        await execute(db, INSERT_PROFILE, params)
    except IntegrityError:
        raise fail(409, "The register number or email is already in use.", "DUPLICATE_IDENTITY") from None
    await audit(
        db,
        actor["id"],
        "student.created",
        "student",
        user_id,
        {"memberId": data.member_id, "registerNumber": data.academic_roll_number, "mustChangePassword": True},
    )
    if data.send_email and data.email:
        await email.enqueue(
            db, "account.created", data.email, {"name": data.name, "member_id": data.member_id}, recipient_id=user_id, created_by=actor["id"]
        )
    return await get_student(db, user_id), password


async def update_student(db: Executor, actor: dict, user_id: str, changes: dict) -> dict:
    target = await users.load_for_update(db, user_id, "student")
    current = await get_student(db, user_id)
    changes = {key: value for key, value in changes.items() if not (key == "member_id" and not value)}
    new_register = changes.get("academic_roll_number")
    if (
        new_register
        and "member_id" not in changes
        and (current.get("member_id") or "").lower() == (current.get("academic_roll_number") or "").lower()
    ):
        # The internal member ID was derived from the register number, so it follows the register number.
        changes["member_id"] = new_register
    users.raise_conflicts(
        await users.identity_conflicts(
            db,
            member_id=None if changes.get("member_id") == new_register else changes.get("member_id"),
            email=changes.get("email"),
            register_number=changes.get("academic_roll_number"),
            exclude_id=user_id,
        )
    )
    diff = {field: {"from": current[field], "to": value} for field, value in changes.items() if current.get(field) != value}
    if not diff:
        return current
    user_fields = {key: changes[key] for key in ("member_id", "email", "name", "status") if key in changes}
    profile_map = {
        "department": "department",
        "academic_year": "academic_year",
        "batch": "batch",
        "section": "section",
        "group": "team",
        "academic_roll_number": "academic_roll_number",
    }
    profile_fields = {profile_map[key]: changes[key] for key in profile_map if key in changes}
    try:
        if user_fields:
            assignments = ", ".join(f"{key} = :{key}" for key in user_fields)
            await execute(db, f"UPDATE users SET {assignments}, updated_at = NOW() WHERE id = :id", {**user_fields, "id": user_id})
        await execute(db, "INSERT INTO student_profiles (user_id) VALUES (:id) ON CONFLICT (user_id) DO NOTHING", {"id": user_id})
        if profile_fields:
            assignments = ", ".join(f"{key} = :{key}" for key in profile_fields)
            await execute(db, f"UPDATE student_profiles SET {assignments}, updated_at = NOW() WHERE user_id = :id", {**profile_fields, "id": user_id})
    except IntegrityError:
        raise fail(409, "The register number or email is already in use.", "DUPLICATE_IDENTITY") from None
    if "status" in diff and changes["status"] != "active":
        await users.revoke_sessions(db, user_id)
    await audit(db, actor["id"], "student.updated", "student", user_id, {"memberId": target["member_id"], **diff})
    return await get_student(db, user_id)


BULK_LIMIT = 500


async def bulk(db: Executor, actor: dict, action: str, user_ids: list[str], group: str | None) -> dict:
    """Apply one action to many students in a single transaction. Missing or non-student IDs are reported, not fatal."""
    found = {
        row["id"]: row
        for row in await rows(
            db,
            "SELECT id, member_id, name, email, status FROM users WHERE role = 'student' AND id = ANY(:ids) ORDER BY id FOR UPDATE",
            {"ids": user_ids},
        )
    }
    missing = sorted(set(user_ids) - set(found))
    results: list[dict] = []
    credentials: list[dict] = []
    if action in ("activate", "deactivate", "suspend"):
        status = {"activate": "active", "deactivate": "inactive", "suspend": "suspended"}[action]
        changed = [uid for uid, row in found.items() if row["status"] != status]
        if changed:
            await execute(db, "UPDATE users SET status = :status, updated_at = NOW() WHERE id = ANY(:ids)", {"status": status, "ids": changed})
            if status != "active":
                await execute(db, "DELETE FROM sessions WHERE user_id = ANY(:ids)", {"ids": changed})
        results = [{"id": uid, "member_id": row["member_id"], "changed": uid in changed} for uid, row in found.items()]
    elif action == "assign_group":
        value = check_text(group or "") or ""
        ids = list(found)
        await execute(
            db,
            """INSERT INTO student_profiles (user_id) SELECT id FROM users WHERE id = ANY(:ids)
                             ON CONFLICT (user_id) DO NOTHING""",
            {"ids": ids},
        )
        await execute(db, "UPDATE student_profiles SET team = :team, updated_at = NOW() WHERE user_id = ANY(:ids)", {"team": value, "ids": ids})
        results = [{"id": uid, "member_id": row["member_id"], "changed": True} for uid, row in found.items()]
    elif action == "reset_password":
        for uid, row in found.items():
            _, password = await users.reset_password(db, actor, uid, "student", "student")
            credentials.append({"member_id": row["member_id"], "name": row["name"], "email": row["email"], "temporary_password": password})
            results.append({"id": uid, "member_id": row["member_id"], "changed": True})
    else:
        raise fail(422, "Unsupported bulk action.", "VALIDATION_ERROR")
    await audit(
        db,
        actor["id"],
        f"student.bulk_{action}",
        "student",
        None,
        {
            "count": len(found),
            "missing": len(missing),
            "group": group if action == "assign_group" else None,
            "memberIds": sorted(row["member_id"] for row in found.values())[:200],
        },
    )
    return {
        "action": action,
        "updated": sum(1 for item in results if item["changed"]),
        "matched": len(found),
        "missing": missing,
        "results": results,
        **({"credentials": credentials} if action == "reset_password" else {}),
    }
