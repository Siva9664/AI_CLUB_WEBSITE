"""Configurable roles. A role's permission set is the effective permission set
of every account assigned to it (``users.permissions`` is kept in sync and
``users.role`` mirrors the role's base role)."""

from app.core.audit import audit
from app.core.database import Executor, as_json, execute, from_json, one, rows
from app.core.permissions import PERMISSIONS, SUPER_ADMIN, sanitize_permissions
from app.services.accounts import policy
from app.services.system.common import fail, iso

FIXED_ROLE = "super_admin"
ROLE_SELECT = """SELECT r.key, r.name, r.description, r.base_role, r.permissions, r.is_system, r.created_at, r.updated_at,
       (SELECT count(*) FROM users u WHERE u.role_key = r.key)::int AS user_count
FROM roles r"""


def permission_catalog() -> list[dict]:
    return [{"key": key, "description": description, "group": key.split(":", 1)[0]} for key, description in PERMISSIONS.items()]


def role_dto(row: dict) -> dict:
    return {
        "key": row["key"],
        "name": row["name"],
        "description": row["description"],
        "base_role": row["base_role"],
        "permissions": sorted(from_json(row["permissions"], []) or []),
        "is_system": bool(row["is_system"]),
        "is_fixed": row["key"] == FIXED_ROLE,
        "user_count": int(row.get("user_count") or 0),
        "created_at": iso(row["created_at"]),
        "updated_at": iso(row["updated_at"]),
    }


async def list_roles(db: Executor) -> list[dict]:
    return [role_dto(row) for row in await rows(db, ROLE_SELECT + " ORDER BY r.is_system DESC, r.name")]


async def get_role(db: Executor, key: str, *, lock: bool = False) -> dict:
    row = await one(db, ROLE_SELECT + " WHERE r.key = :key" + (" FOR UPDATE OF r" if lock else ""), {"key": key})
    if not row:
        raise fail(404, "Role not found.", "NOT_FOUND")
    return row


def _clean_permissions(values: list[str], base_role: str, key: str) -> list[str]:
    try:
        permissions = sanitize_permissions(values)
    except ValueError as error:
        raise fail(422, str(error), "UNKNOWN_PERMISSION") from None
    if base_role == "student" and permissions:
        raise fail(422, "Student roles cannot hold administrator permissions.", "INVALID_ROLE_PERMISSIONS")
    if SUPER_ADMIN in permissions and key != FIXED_ROLE:
        raise fail(422, "Only the Super Administrator role can hold full platform control.", "INVALID_ROLE_PERMISSIONS")
    if any(value.endswith(":*") for value in permissions):
        raise fail(422, "Wildcard permissions cannot be assigned through roles.", "INVALID_ROLE_PERMISSIONS")
    return permissions


async def create_role(db: Executor, actor: dict, *, key: str, name: str, description: str, permissions: list[str]) -> dict:
    if await one(db, "SELECT 1 FROM roles WHERE key = :key", {"key": key}):
        raise fail(409, "A role with this key already exists.", "DUPLICATE_ROLE")
    cleaned = _clean_permissions(permissions, "admin", key)
    policy.require_can_grant(actor, cleaned)
    await execute(
        db,
        """INSERT INTO roles (key, name, description, base_role, permissions, is_system)
           VALUES (:key, :name, :description, 'admin', CAST(:permissions AS jsonb), FALSE)""",
        {"key": key, "name": name, "description": description, "permissions": as_json(cleaned)},
    )
    await audit(db, actor["id"], "role.created", "role", key, {"name": name, "permissions": cleaned})
    return role_dto(await get_role(db, key))


async def update_role(db: Executor, actor: dict, key: str, *, name: str | None, description: str | None, permissions: list[str] | None) -> dict:
    role = await get_role(db, key, lock=True)
    current = sorted(from_json(role["permissions"], []) or [])
    changes: dict = {}
    affected = 0
    if permissions is not None:
        cleaned = _clean_permissions(permissions, role["base_role"], key)
        if cleaned != current:
            if key == FIXED_ROLE:
                raise fail(409, "The Super Administrator role's permissions are fixed.", "FIXED_ROLE")
            # Changing who holds a permission requires holding it (both granted and revoked ones).
            policy.require_can_grant(actor, sorted(set(cleaned) | set(current)))
            await execute(
                db, "UPDATE roles SET permissions = CAST(:p AS jsonb), updated_at = NOW() WHERE key = :key", {"p": as_json(cleaned), "key": key}
            )
            affected = await execute(
                db,
                """UPDATE users SET permissions = CAST(:p AS jsonb), role = :base, updated_at = NOW()
                   WHERE role_key = :key""",
                {"p": as_json(cleaned), "base": role["base_role"], "key": key},
            )
            changes["permissions"] = {
                "from": current,
                "to": cleaned,
                "added": sorted(set(cleaned) - set(current)),
                "removed": sorted(set(current) - set(cleaned)),
            }
    if role["is_system"] and key == FIXED_ROLE and (name is not None or description is not None):
        policy.require_can_grant(actor, [SUPER_ADMIN])
    for field, value in (("name", name), ("description", description)):
        if value is not None and value != role[field]:
            await execute(db, f"UPDATE roles SET {field} = :v, updated_at = NOW() WHERE key = :key", {"v": value, "key": key})
            changes[field] = {"from": role[field], "to": value}
    if changes:
        await audit(db, actor["id"], "role.updated", "role", key, {**changes, "affectedUsers": affected})
    dto = role_dto(await get_role(db, key))
    dto["affected_users"] = affected
    return dto


async def delete_role(db: Executor, actor: dict, key: str) -> None:
    role = await get_role(db, key, lock=True)
    if role["is_system"]:
        raise fail(409, "System roles cannot be deleted.", "SYSTEM_ROLE")
    if role["user_count"]:
        raise fail(409, f"Reassign the {role['user_count']} account(s) using this role before deleting it.", "ROLE_IN_USE")
    policy.require_can_grant(actor, from_json(role["permissions"], []) or [])
    await execute(db, "DELETE FROM roles WHERE key = :key", {"key": key})
    await audit(db, actor["id"], "role.deleted", "role", key, {"name": role["name"]})


async def assignable_role(db: Executor, key: str, base_role: str) -> dict:
    role = await one(db, "SELECT key, name, base_role, permissions FROM roles WHERE key = :key", {"key": key})
    if not role or role["base_role"] != base_role:
        raise fail(422, "Choose a valid staff role." if base_role == "admin" else "Choose a valid student role.", "INVALID_ROLE")
    role["permissions"] = sorted(from_json(role["permissions"], []) or [])
    return role
