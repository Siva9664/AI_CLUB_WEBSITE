"""Staff (administrator) accounts. Effective permissions always equal the assigned role's."""

import uuid

from sqlalchemy.exc import IntegrityError

from app.core.audit import audit
from app.core.database import Executor, as_json, execute, one, rows, scalar
from app.core.passwords import hash_password, temporary_password
from app.core.permissions import SUPER_ADMIN
from app.services import email
from app.services.accounts import policy, roles, users
from app.services.system.common import PageParams, fail, iso, like_pattern

STAFF_SELECT = """SELECT u.id, u.member_id, u.email, u.name, u.role, u.role_key, r.name AS role_name, u.status, u.permissions,
       u.must_change_password, u.last_login_at, u.password_changed_at, u.created_at, u.updated_at
FROM users u LEFT JOIN roles r ON r.key = u.role_key
WHERE u.role = 'admin'"""


def staff_dto(row: dict) -> dict:
    permissions = policy.stored_permissions(row)
    return {
        "id": row["id"],
        "member_id": row["member_id"],
        "email": row["email"],
        "name": row["name"],
        "role": row["role"],
        "role_key": row["role_key"],
        "role_name": row.get("role_name"),
        "status": row["status"],
        "permissions": sorted(permissions),
        "is_super_admin": SUPER_ADMIN in permissions,
        "must_change_password": bool(row["must_change_password"]),
        "last_login_at": iso(row["last_login_at"]),
        "password_changed_at": iso(row["password_changed_at"]),
        "created_at": iso(row["created_at"]),
        "updated_at": iso(row["updated_at"]),
    }


SORTS = {
    "name": "lower(u.name)",
    "member_id": "lower(u.member_id)",
    "email": "lower(u.email)",
    "role": "lower(r.name)",
    "status": "u.status",
    "created_at": "u.created_at",
    "last_login_at": "u.last_login_at",
}


async def list_staff(
    db: Executor, params: PageParams, *, q: str | None, role_key: str | None, status: str | None, sort: str = "name", order: str = "asc"
) -> tuple[list[dict], int]:
    where, values = [], {}
    if q:
        where.append("(u.name ILIKE :q OR u.member_id ILIKE :q OR u.email ILIKE :q)")
        values["q"] = like_pattern(q)
    if role_key:
        where.append("u.role_key = :role_key")
        values["role_key"] = role_key
    if status:
        where.append("u.status = :status")
        values["status"] = status
    clause = (" AND " + " AND ".join(where)) if where else ""
    total = await scalar(db, f"SELECT count(*) FROM ({STAFF_SELECT}{clause}) s", values)
    order_by = f"{SORTS.get(sort, SORTS['name'])} {'DESC' if order == 'desc' else 'ASC'} NULLS LAST, u.id"
    found = await rows(
        db, f"{STAFF_SELECT}{clause} ORDER BY {order_by} LIMIT :limit OFFSET :offset", {**values, "limit": params.page_size, "offset": params.offset}
    )
    return [staff_dto(row) for row in found], int(total or 0)


async def get_staff(db: Executor, user_id: str) -> dict:
    row = await one(db, STAFF_SELECT + " AND u.id = :id", {"id": user_id})
    if not row:
        raise fail(404, "Account not found.", "NOT_FOUND")
    return staff_dto(row)


async def create_staff(
    db: Executor, actor: dict, *, member_id: str, email_address: str, name: str, role_key: str, status: str, send_email: bool
) -> tuple[dict, str]:
    role = await roles.assignable_role(db, role_key, "admin")
    policy.require_can_grant(actor, role["permissions"])
    address = users.normalise_email(email_address)
    users.raise_conflicts(await users.identity_conflicts(db, member_id=member_id, email=address))
    password = temporary_password()
    user_id = str(uuid.uuid4())
    try:
        await execute(
            db,
            """INSERT INTO users (id, member_id, email, name, password_hash, role, role_key, status, permissions,
                 must_change_password, created_at, updated_at)
               VALUES (:id, :member_id, :email, :name, :hash, 'admin', :role_key, :status, CAST(:perms AS jsonb), TRUE, NOW(), NOW())""",
            {
                "id": user_id,
                "member_id": member_id,
                "email": address,
                "name": name,
                "hash": await hash_password(password),
                "role_key": role_key,
                "status": status,
                "perms": as_json(role["permissions"]),
            },
        )
    except IntegrityError:
        raise fail(409, "The member ID or email address is already in use.", "DUPLICATE_IDENTITY") from None
    await audit(
        db,
        actor["id"],
        "staff.created",
        "staff",
        user_id,
        {"memberId": member_id, "roleKey": role_key, "permissions": role["permissions"], "mustChangePassword": True},
    )
    if send_email and address:
        await email.enqueue(db, "account.created", address, {"name": name, "member_id": member_id}, recipient_id=user_id, created_by=actor["id"])
    return await get_staff(db, user_id), password


async def update_staff(db: Executor, actor: dict, user_id: str, changes: dict) -> dict:
    super_admins = await policy.lock_active_super_admins(db)
    target = await users.load_for_update(db, user_id, "admin")
    policy.require_can_manage(actor, target)
    is_self = user_id == actor["id"]
    new_status = changes.get("status", target["status"])
    new_role_key = changes.get("role_key", target["role_key"])
    new_permissions = target["permissions"]
    if is_self and (new_status != "active" or new_role_key != target["role_key"]):
        raise fail(400, "You cannot change your own role or status.", "SELF_LOCKOUT")
    if new_role_key != target["role_key"]:
        role = await roles.assignable_role(db, new_role_key, "admin")
        policy.require_can_grant(actor, role["permissions"])
        new_permissions = role["permissions"]
    remains = new_status == "active" and SUPER_ADMIN in new_permissions
    policy.guard_final_super_admin(super_admins, user_id, remains)
    if "email" in changes:
        changes["email"] = users.normalise_email(changes["email"])
        if not changes["email"]:
            raise fail(422, "Staff accounts require an email address.", "VALIDATION_ERROR")
    users.raise_conflicts(await users.identity_conflicts(db, member_id=changes.get("member_id"), email=changes.get("email"), exclude_id=user_id))
    diff = {}
    for field in ("member_id", "email", "name", "status", "role_key"):
        if field in changes and changes[field] != target[field]:
            diff[field] = {"from": target[field], "to": changes[field]}
    if not diff:
        return await get_staff(db, user_id)
    try:
        await execute(
            db,
            """UPDATE users SET member_id = :member_id, email = :email, name = :name, status = :status, role_key = :role_key,
                 permissions = CAST(:perms AS jsonb), role = 'admin', updated_at = NOW() WHERE id = :id""",
            {
                "member_id": changes.get("member_id", target["member_id"]),
                "email": changes.get("email", target["email"]),
                "name": changes.get("name", target["name"]),
                "status": new_status,
                "role_key": new_role_key,
                "perms": as_json(new_permissions),
                "id": user_id,
            },
        )
    except IntegrityError:
        raise fail(409, "The member ID or email address is already in use.", "DUPLICATE_IDENTITY") from None
    if new_status != "active" or "role_key" in diff:
        await users.revoke_sessions(db, user_id)
    if "role_key" in diff:
        diff["permissions"] = {"from": sorted(target["permissions"]), "to": new_permissions}
    await audit(db, actor["id"], "staff.updated", "staff", user_id, {"memberId": target["member_id"], **diff})
    return await get_staff(db, user_id)
