"""Authorization invariants for account and role administration.

- No administrator can grant (or manage an account holding) permissions they
  do not hold themselves, unless they are a Super Administrator.
- The final active Super Administrator can never be removed, demoted,
  suspended or deleted. Every mutation that could break that rule first takes
  the same transaction-scoped advisory lock as the legacy Express service and
  then row-locks every active Super Administrator, so two concurrent requests
  cannot both succeed.
"""

from app.core.database import Executor, execute, from_json, rows
from app.core.permissions import SUPER_ADMIN, has_permission, is_super_admin
from app.services.system.common import fail

SUPER_ADMIN_LOCK = "ai-club-active-super-admin-invariant"


def stored_permissions(row: dict) -> list[str]:
    value = from_json(row.get("permissions"), []) or []
    return [str(item) for item in value] if isinstance(value, list) else []


def is_stored_super_admin(row: dict) -> bool:
    return row.get("role") == "admin" and SUPER_ADMIN in stored_permissions(row)


def missing_grants(actor: dict, permissions: list[str]) -> list[str]:
    if is_super_admin(actor):
        return []
    return sorted({permission for permission in permissions if not has_permission(actor, permission)})


def require_can_grant(actor: dict, permissions: list[str]) -> None:
    missing = missing_grants(actor, permissions)
    if missing:
        raise fail(403, "You cannot grant permissions you do not hold.", "PERMISSION_ESCALATION", missing=missing)


def require_can_manage(actor: dict, target: dict) -> None:
    """Staff accounts may only be managed by someone holding all of their permissions."""
    if target.get("role") != "admin":
        return
    if is_stored_super_admin(target) and not is_super_admin(actor):
        raise fail(403, "Only a Super Administrator can manage a Super Administrator.", "SUPER_ADMIN_REQUIRED")
    missing = missing_grants(actor, stored_permissions(target))
    if missing:
        raise fail(403, "You cannot manage an account that holds permissions you do not hold.", "PERMISSION_ESCALATION",
                   missing=missing)


async def lock_active_super_admins(db: Executor) -> list[str]:
    await execute(db, "SELECT pg_advisory_xact_lock(hashtext(:key))", {"key": SUPER_ADMIN_LOCK})
    found = await rows(
        db,
        """SELECT id FROM users
           WHERE role = 'admin' AND status = 'active' AND permissions @> CAST(:perm AS jsonb)
           ORDER BY id FOR UPDATE""",
        {"perm": f'["{SUPER_ADMIN}"]'},
    )
    return [row["id"] for row in found]


def guard_final_super_admin(active_super_admins: list[str], target_id: str, remains_active_super_admin: bool) -> None:
    if remains_active_super_admin or target_id not in active_super_admins:
        return
    if len(active_super_admins) <= 1:
        raise fail(409, "The final active Super Administrator cannot lose access.", "FINAL_SUPER_ADMIN")
