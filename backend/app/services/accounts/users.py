"""Account operations shared by staff and student administration."""

from app.core.audit import audit
from app.core.database import Executor, execute, from_json, one, rows
from app.core.passwords import hash_password, temporary_password
from app.services.accounts import policy
from app.services.system import storage
from app.services.system.common import fail


def normalise_email(value: str | None) -> str | None:
    value = (value or "").strip().lower()
    return value or None


async def load_for_update(db: Executor, user_id: str, role: str) -> dict:
    row = await one(db, "SELECT * FROM users WHERE id = :id AND role = :role FOR UPDATE", {"id": user_id, "role": role})
    if not row:
        raise fail(404, "Account not found.", "NOT_FOUND")
    row["permissions"] = policy.stored_permissions(row)
    return row


async def identity_conflicts(db: Executor, *, member_id: str | None = None, email: str | None = None,
                             register_number: str | None = None, exclude_id: str | None = None) -> dict[str, str]:
    """Case-insensitive uniqueness across every account.

    Sign-in accepts a member ID, email or register number, so a member ID or
    register number must not match any other account's member ID or register
    number either; otherwise the identifier would become ambiguous.
    """
    problems: dict[str, str] = {}
    exclude = exclude_id or ""
    identifier_sql = """SELECT 1 FROM users u LEFT JOIN student_profiles p ON p.user_id = u.id
                        WHERE u.id <> :exclude AND (lower(u.member_id) = lower(:v) OR lower(u.roll_number) = lower(:v)
                              OR (p.academic_roll_number <> '' AND lower(p.academic_roll_number) = lower(:v))) LIMIT 1"""
    if member_id and await one(db, identifier_sql, {"exclude": exclude, "v": member_id}):
        problems["member_id"] = "This member ID is already in use."
    if email and await one(db, "SELECT 1 FROM users WHERE lower(email) = lower(:v) AND id <> :exclude", {"exclude": exclude, "v": email}):
        problems["email"] = "This email address is already in use."
    if register_number and await one(db, identifier_sql, {"exclude": exclude, "v": register_number}):
        problems["academic_roll_number"] = "This register number is already in use."
    return problems


def raise_conflicts(problems: dict[str, str]) -> None:
    if problems:
        raise fail(409, next(iter(problems.values())), "DUPLICATE_IDENTITY", fields=problems)


async def revoke_sessions(db: Executor, user_id: str) -> int:
    return await execute(db, "DELETE FROM sessions WHERE user_id = :id", {"id": user_id})


async def change_status(db: Executor, actor: dict, user_id: str, role: str, status: str, entity: str) -> dict:
    if status not in {"active", "inactive", "suspended"}:
        raise fail(422, "Invalid account status.", "VALIDATION_ERROR")
    if user_id == actor["id"] and status != "active":
        raise fail(400, "You cannot suspend or deactivate your own account.", "SELF_LOCKOUT")
    super_admins = await policy.lock_active_super_admins(db)
    target = await load_for_update(db, user_id, role)
    policy.require_can_manage(actor, target)
    policy.guard_final_super_admin(super_admins, target["id"], status == "active")
    if target["status"] == status:
        return target
    await execute(db, "UPDATE users SET status = :status, updated_at = NOW() WHERE id = :id", {"status": status, "id": user_id})
    if status != "active":
        await revoke_sessions(db, user_id)
    await audit(db, actor["id"], f"{entity}.status_changed", entity, user_id,
                {"memberId": target["member_id"], "from": target["status"], "to": status})
    target["status"] = status
    return target


async def reset_password(db: Executor, actor: dict, user_id: str, role: str, entity: str) -> tuple[dict, str]:
    if user_id == actor["id"]:
        raise fail(400, "Use change password for your own account.", "SELF_RESET")
    target = await load_for_update(db, user_id, role)
    policy.require_can_manage(actor, target)
    password = temporary_password()
    await execute(
        db,
        """UPDATE users SET password_hash = :hash, must_change_password = TRUE, password_changed_at = NULL,
             failed_login_count = 0, updated_at = NOW() WHERE id = :id""",
        {"hash": await hash_password(password), "id": user_id},
    )
    await revoke_sessions(db, user_id)
    await execute(db, "UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = :id AND used_at IS NULL", {"id": user_id})
    await audit(db, actor["id"], f"{entity}.password_reset", entity, user_id, {"memberId": target["member_id"], "mustChangePassword": True})
    return target, password


async def unlock_sign_in(db: Executor, actor: dict, user_id: str, role: str, entity: str) -> dict:
    """Clear the recent failed sign-ins of an account, so its progressive delay ends immediately."""
    from app.services.auth import clear_login_failures

    target = await load_for_update(db, user_id, role)
    policy.require_can_manage(actor, target)
    await clear_login_failures(db, target)
    await audit(db, actor["id"], f"{entity}.sign_in_unlocked", entity, user_id, {"memberId": target["member_id"]})
    return target


HISTORY_TABLES = (("assessment_attempts", "student_id", "assessment attempts"),
                  ("achievement_students", "student_id", "linked achievements"))


async def blocking_records(db: Executor, user_id: str) -> list[str]:
    """Records whose loss would destroy history; such accounts are suspended, not deleted."""
    reasons = []
    for table, column, label in HISTORY_TABLES:
        present = await one(db, "SELECT to_regclass(:name) IS NOT NULL AS present", {"name": f"public.{table}"})
        if present and present["present"] and await one(db, f"SELECT 1 FROM {table} WHERE {column} = :id LIMIT 1", {"id": user_id}):
            reasons.append(label)
    return reasons


async def delete_account(db: Executor, actor: dict, user_id: str, role: str, entity: str) -> tuple[dict, list[str]]:
    """Delete inside the caller's transaction; returns the target and storage keys to remove after commit."""
    if user_id == actor["id"]:
        raise fail(400, "You cannot delete your own account.", "SELF_DELETE")
    super_admins = await policy.lock_active_super_admins(db)
    target = await load_for_update(db, user_id, role)
    policy.require_can_manage(actor, target)
    policy.guard_final_super_admin(super_admins, target["id"], False)
    blockers = await blocking_records(db, user_id)
    if blockers:
        raise fail(409, f"This account has {', '.join(blockers)}. Suspend it instead of deleting it.", "ACCOUNT_HAS_HISTORY",
                   blockers=blockers)
    files = await rows(
        db,
        """SELECT f.id, f.storage_key FROM files f JOIN student_profiles p ON p.avatar_file_id = f.id
           WHERE p.user_id = :id AND f.purpose = 'profile-avatar'""",
        {"id": user_id},
    )
    await execute(db, "DELETE FROM users WHERE id = :id", {"id": user_id})
    for file in files:
        await execute(db, "DELETE FROM files WHERE id = :id", {"id": file["id"]})
    await audit(db, actor["id"], f"{entity}.deleted", entity, user_id,
                {"memberId": target["member_id"], "role": target["role"], "roleKey": target.get("role_key")})
    return target, [file["storage_key"] for file in files]


async def remove_files_after_commit(keys: list[str]) -> None:
    for key in keys:
        await storage.remove(key)


def parse_preferences(value) -> dict:
    parsed = from_json(value, {}) or {}
    return parsed if isinstance(parsed, dict) else {}
