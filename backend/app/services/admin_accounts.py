from __future__ import annotations

import json
import secrets
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_node_scrypt
from app.schemas.admin import StudentProfileInput, UserCreateInput, UserFields

SUPER_ADMIN = "platform:super-admin"
MANAGE_STUDENTS = "users:manage-students"
SUPER_ADMIN_LOCK = "ai-club-active-super-admin-invariant"


def is_super_admin(user: dict[str, Any]) -> bool:
    return user.get("role") == "admin" and SUPER_ADMIN in (user.get("permissions") or [])


def has_permission(user: dict[str, Any], permission: str) -> bool:
    permissions = set(user.get("permissions") or [])
    namespace = permission.split(":", 1)[0]
    return is_super_admin(user) or permission in permissions or f"{namespace}:*" in permissions


def _json_value(value: Any, fallback: Any) -> Any:
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except json.JSONDecodeError:
            return fallback
    return value if isinstance(value, type(fallback)) else fallback


def _user_input_values(value: UserFields) -> dict[str, Any]:
    data = value.model_dump()
    data["permissions"] = json.dumps(data["permissions"] if value.role == "admin" else [])
    return data


async def _audit(
    session: AsyncSession,
    actor_id: str,
    action: str,
    user_id: str,
    details: dict[str, Any],
) -> None:
    await session.execute(
        text("""INSERT INTO activity_logs (id, actor_id, action, entity_type, entity_id, details, created_at)
                  VALUES (:id, :actor_id, :action, 'user', :entity_id, CAST(:details AS jsonb), :created_at)"""),
        {
            "id": str(uuid.uuid4()),
            "actor_id": actor_id,
            "action": action,
            "entity_id": user_id,
            "details": json.dumps(details),
            "created_at": datetime.now(UTC),
        },
    )


async def _write_student_profile(
    session: AsyncSession,
    user_id: str,
    profile: StudentProfileInput | None,
    roll_number: str | None,
    now: datetime,
) -> None:
    await session.execute(
        text("""INSERT INTO student_profiles (user_id, created_at, updated_at)
                  VALUES (:user_id, :now, :now) ON CONFLICT (user_id) DO NOTHING"""),
        {"user_id": user_id, "now": now},
    )
    if profile is not None:
        await session.execute(
            text("""UPDATE student_profiles SET department=:department, academic_year=:academic_year,
                      github_url=:github_url, linkedin_url=:linkedin_url, hackerrank_url=:hackerrank_url,
                      description=:description, updated_at=:now WHERE user_id=:user_id"""),
            {
                "user_id": user_id,
                "department": profile.department,
                "academic_year": profile.academicYear,
                "github_url": profile.githubUrl,
                "linkedin_url": profile.linkedinUrl,
                "hackerrank_url": profile.hackerrankUrl,
                "description": profile.description,
                "now": now,
            },
        )
        await session.execute(text("DELETE FROM profile_skills WHERE user_id=:user_id"), {"user_id": user_id})
        for index, skill in enumerate(profile.skills):
            await session.execute(
                text("""INSERT INTO profile_skills (user_id, skill_name, sort_order, created_at)
                          VALUES (:user_id, :skill_name, :sort_order, :now)"""),
                {"user_id": user_id, "skill_name": skill, "sort_order": index, "now": now},
            )
    if roll_number is not None:
        await session.execute(
            text("UPDATE student_profiles SET academic_roll_number=:roll, updated_at=:now WHERE user_id=:user_id"),
            {"user_id": user_id, "roll": roll_number, "now": now},
        )


async def list_users(session: AsyncSession, actor: dict[str, Any]) -> list[dict[str, Any]]:
    super_admin = is_super_admin(actor)
    if not super_admin and not has_permission(actor, MANAGE_STUDENTS):
        raise PermissionError("You do not have permission to manage students.")
    where = "" if super_admin else "WHERE u.role = 'student'"
    result = await session.execute(
        text(f"""SELECT u.id, u.member_id, u.email, u.name, u.role, u.status, u.permissions,
                         u.must_change_password, u.password_changed_at, u.last_login_at,
                         u.created_at, u.updated_at, p.department, p.academic_year,
                         p.academic_roll_number
                  FROM users u LEFT JOIN student_profiles p ON p.user_id=u.id
                  {where} ORDER BY u.role, u.name""")
    )
    rows = []
    for raw in result.mappings().all():
        row = dict(raw)
        row["permissions"] = _json_value(row.get("permissions"), [])
        row["must_change_password"] = bool(row.get("must_change_password"))
        rows.append(row)
    return rows


async def create_user(
    session: AsyncSession, actor: dict[str, Any], body: UserCreateInput
) -> dict[str, str]:
    super_admin = is_super_admin(actor)
    if body.role == "admin" and not super_admin:
        raise PermissionError("Only a Super Administrator can create administrators.")
    if body.role == "student" and not super_admin and not has_permission(actor, MANAGE_STUDENTS):
        raise PermissionError("You do not have permission to create students.")

    user_id = str(uuid.uuid4())
    now = datetime.now(UTC)
    temporary_password = secrets.token_urlsafe(24) if body.role == "student" else None
    clear_password = body.password if body.role == "admin" else temporary_password
    assert clear_password is not None
    data = _user_input_values(body)
    try:
        # Serialize account mutations against the last-super-admin invariant.
        await session.execute(text("SELECT pg_advisory_xact_lock(hashtext(:lock_name))"), {"lock_name": SUPER_ADMIN_LOCK})
        await session.execute(
            text("""INSERT INTO users (id, member_id, email, name, password_hash, role, status, permissions,
                      must_change_password, password_changed_at, created_at, updated_at)
                  VALUES (:id, :member_id, :email, :name, :password_hash, :role, :status,
                      CAST(:permissions AS jsonb), TRUE, NULL, :now, :now)"""),
            {
                "id": user_id,
                "member_id": body.memberId,
                "email": str(body.email) if body.email else None,
                "name": body.name,
                "password_hash": hash_node_scrypt(clear_password),
                "role": body.role,
                "status": body.status,
                "permissions": data["permissions"],
                "now": now,
            },
        )
        if body.role == "student":
            await _write_student_profile(session, user_id, body.profile, body.academicRollNumber or "", now)
        await _audit(
            session,
            actor["id"],
            "user.created",
            user_id,
            {
                "memberId": body.memberId,
                "role": body.role,
                "permissions": body.permissions if body.role == "admin" else [],
                "mustChangePassword": True,
            },
        )
        await session.commit()
    except Exception:
        await session.rollback()
        raise
    return {"id": user_id, **({"temporaryPassword": temporary_password} if temporary_password else {})}


async def update_user(
    session: AsyncSession, actor: dict[str, Any], user_id: str, body: UserFields
) -> bool:
    super_admin = is_super_admin(actor)
    try:
        await session.execute(text("SELECT pg_advisory_xact_lock(hashtext(:lock_name))"), {"lock_name": SUPER_ADMIN_LOCK})
        result = await session.execute(text("SELECT * FROM users WHERE id=:id FOR UPDATE"), {"id": user_id})
        existing = result.mappings().first()
        if existing is None:
            await session.rollback()
            return False
        previous_permissions = _json_value(existing["permissions"], [])
        changes_admin_authority = (
            existing["role"] == "admin"
            or body.role == "admin"
            or body.permissions != previous_permissions
        )
        if changes_admin_authority and not super_admin:
            raise PermissionError("Only a Super Administrator can manage administrator roles or permissions.")
        if not changes_admin_authority and not super_admin and not has_permission(actor, MANAGE_STUDENTS):
            raise PermissionError("You do not have permission to update students.")
        if user_id == actor["id"] and (body.role != "admin" or body.status != "active"):
            raise ValueError("You cannot remove your own active administrator access.")

        previous_is_super = existing["role"] == "admin" and existing["status"] == "active" and SUPER_ADMIN in previous_permissions
        remains_super = body.role == "admin" and body.status == "active" and SUPER_ADMIN in body.permissions
        if previous_is_super and not remains_super:
            result = await session.execute(
                text("""SELECT count(*) FROM users WHERE role='admin' AND status='active'
                          AND permissions @> CAST(:permission AS jsonb)"""),
                {"permission": json.dumps([SUPER_ADMIN])},
            )
            if int(result.scalar_one()) <= 1:
                raise ValueError("The final active Super Administrator cannot lose access.")

        now = datetime.now(UTC)
        await session.execute(
            text("""UPDATE users SET member_id=:member_id, email=:email, name=:name, role=:role,
                      status=:status, permissions=CAST(:permissions AS jsonb), updated_at=:now WHERE id=:id"""),
            {
                "id": user_id,
                "member_id": body.memberId,
                "email": str(body.email) if body.email else None,
                "name": body.name,
                "role": body.role,
                "status": body.status,
                "permissions": json.dumps(body.permissions),
                "now": now,
            },
        )
        if body.role == "student":
            await _write_student_profile(session, user_id, body.profile, body.academicRollNumber, now)
        if body.status != "active":
            await session.execute(text("DELETE FROM sessions WHERE user_id=:id"), {"id": user_id})
        await _audit(
            session,
            actor["id"],
            "user.updated",
            user_id,
            {
                "memberId": body.memberId,
                "role": {"from": existing["role"], "to": body.role},
                "status": {"from": existing["status"], "to": body.status},
                "permissions": {"from": previous_permissions, "to": body.permissions if body.role == "admin" else []},
            },
        )
        await session.commit()
        return True
    except Exception:
        await session.rollback()
        raise


async def reset_user_password(session: AsyncSession, actor: dict[str, Any], user_id: str) -> str | None:
    try:
        result = await session.execute(
            text("SELECT id, member_id, role FROM users WHERE id=:id FOR UPDATE"), {"id": user_id}
        )
        existing = result.mappings().first()
        if existing is None:
            await session.rollback()
            return None
        if existing["role"] == "admin" and not is_super_admin(actor):
            raise PermissionError("Only a Super Administrator can reset an administrator password.")
        if existing["role"] == "student" and not is_super_admin(actor) and not has_permission(actor, MANAGE_STUDENTS):
            raise PermissionError("You do not have permission to reset student passwords.")
        password = secrets.token_urlsafe(24)
        now = datetime.now(UTC)
        await session.execute(
            text("""UPDATE users SET password_hash=:password_hash, must_change_password=TRUE,
                      password_changed_at=NULL, updated_at=:now WHERE id=:id"""),
            {"password_hash": hash_node_scrypt(password), "now": now, "id": user_id},
        )
        await session.execute(text("DELETE FROM sessions WHERE user_id=:id"), {"id": user_id})
        await _audit(session, actor["id"], "user.password_reset", user_id, {"memberId": existing["member_id"]})
        await session.commit()
        return password
    except Exception:
        await session.rollback()
        raise


async def delete_user(session: AsyncSession, actor: dict[str, Any], user_id: str) -> bool:
    if actor["id"] == user_id:
        raise ValueError("You cannot delete your own account.")
    try:
        await session.execute(text("SELECT pg_advisory_xact_lock(hashtext(:lock_name))"), {"lock_name": SUPER_ADMIN_LOCK})
        result = await session.execute(
            text("SELECT id, member_id, role, status, permissions FROM users WHERE id=:id FOR UPDATE"),
            {"id": user_id},
        )
        existing = result.mappings().first()
        if existing is None:
            await session.rollback()
            return False
        if existing["role"] == "admin" and not is_super_admin(actor):
            raise PermissionError("Only a Super Administrator can delete an administrator.")
        if existing["role"] == "student" and not is_super_admin(actor) and not has_permission(actor, MANAGE_STUDENTS):
            raise PermissionError("You do not have permission to delete students.")
        permissions = _json_value(existing["permissions"], [])
        if existing["role"] == "admin" and existing["status"] == "active" and SUPER_ADMIN in permissions:
            count = await session.execute(
                text("""SELECT count(*) FROM users WHERE role='admin' AND status='active'
                          AND permissions @> CAST(:permission AS jsonb)"""),
                {"permission": json.dumps([SUPER_ADMIN])},
            )
            if int(count.scalar_one()) <= 1:
                raise ValueError("The final active Super Administrator cannot be deleted.")
        await session.execute(text("DELETE FROM users WHERE id=:id"), {"id": user_id})
        await _audit(session, actor["id"], "user.deleted", user_id, {"memberId": existing["member_id"]})
        await session.commit()
        return True
    except Exception:
        await session.rollback()
        raise
