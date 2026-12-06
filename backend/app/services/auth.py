"""Authentication: unified login, sessions and password recovery."""

import hashlib
import secrets
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy.ext.asyncio import AsyncSession

from app.core import ratelimit
from app.core.config import settings
from app.core.database import execute, from_json, one, rows
from app.core.passwords import verify_password
from app.core.security import hash_session_token, new_session_token

LOGIN_WINDOW = 15 * 60
ACCOUNT_FAILURE_LIMIT = 10
IP_FAILURE_LIMIT = 120
RESET_TTL = timedelta(minutes=30)


class LoginRateLimited(Exception):
    pass


class AccountInactive(Exception):
    pass


LOGIN_CANDIDATES_SQL = """
SELECT DISTINCT u.id, u.member_id, u.email, u.name, u.password_hash, u.role, u.role_key, u.status,
       u.permissions, u.must_change_password
FROM users u
LEFT JOIN student_profiles p ON p.user_id = u.id
WHERE lower(u.member_id) = :identifier
   OR lower(u.email) = :identifier
   OR (u.role = 'student' AND (lower(u.roll_number) = :identifier
       OR (p.academic_roll_number <> '' AND lower(p.academic_roll_number) = :identifier)))
LIMIT 3
"""


async def find_candidates(db: AsyncSession, identifier: str) -> list[dict]:
    return await rows(db, LOGIN_CANDIDATES_SQL, {"identifier": identifier.strip().lower()})


async def authenticate(db: AsyncSession, identifier: str, password: str, ip: str) -> dict | None:
    """Return the user for valid credentials. Ambiguous identifiers never match."""
    normalized = identifier.strip().lower()
    ip_bucket = ratelimit.bucket_key("login-fail-ip", ip)
    if await ratelimit.current_count(db, ip_bucket, LOGIN_WINDOW) >= IP_FAILURE_LIMIT:
        raise LoginRateLimited
    candidates = await find_candidates(db, normalized)
    user = candidates[0] if len(candidates) == 1 else None
    account_bucket = ratelimit.bucket_key("login-fail-account", user["id"] if user else normalized)
    if await ratelimit.current_count(db, account_bucket, LOGIN_WINDOW) >= ACCOUNT_FAILURE_LIMIT:
        raise LoginRateLimited
    # End the read-only transaction so this request does not hold a pooled connection while it waits
    # for (and runs) the deliberately slow scrypt check; a login storm would otherwise starve autosaves.
    await db.commit()
    password_ok = await verify_password(password, user["password_hash"] if user else None)
    demo_blocked = bool(user) and settings.app_env == "production" and str(user["member_id"]).lower().startswith("demo-")
    if not user or not password_ok or demo_blocked:
        await ratelimit.hit(db, account_bucket, LOGIN_WINDOW)
        await ratelimit.hit(db, ip_bucket, LOGIN_WINDOW)
        await db.commit()
        return None
    if user["status"] != "active":
        raise AccountInactive(user)
    user["permissions"] = from_json(user.get("permissions"), []) or []
    return user


async def create_session(db: AsyncSession, user_id: str, remember: bool) -> tuple[str, int | None]:
    token = new_session_token()
    days = settings.session_days if remember else 1
    await execute(
        db,
        """INSERT INTO sessions (id, token_hash, user_id, expires_at, created_at)
           VALUES (:id, :token_hash, :user_id, :expires_at, NOW())""",
        {
            "id": str(uuid.uuid4()),
            "token_hash": hash_session_token(token),
            "user_id": user_id,
            "expires_at": datetime.now(UTC) + timedelta(days=days),
        },
    )
    return token, (days * 86400 if remember else None)


def public_user(user: dict) -> dict:
    data = {
        "id": user["id"],
        "member_id": user["member_id"],
        "email": user.get("email"),
        "name": user["name"],
        "role": user["role"],
        "role_key": user.get("role_key"),
        "status": user["status"],
        "permissions": user.get("permissions") or [],
        "must_change_password": bool(user.get("must_change_password")),
    }
    for key in ("roll_number", "academic_roll_number", "department", "academic_year", "batch", "section", "team", "avatar_file_id"):
        if key in user:
            data[key] = user.get(key)
    if user.get("avatar_file_id"):
        data["avatar_url"] = f"/api/v1/me/avatar?v={user['avatar_file_id'][:8]}"
    return data


def reset_token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


async def issue_reset_token(db: AsyncSession, user_id: str) -> str:
    token = secrets.token_urlsafe(32)
    await execute(db, "UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = :id AND used_at IS NULL", {"id": user_id})
    await execute(
        db,
        """INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at)
           VALUES (:id, :user_id, :hash, :expires)""",
        {"id": str(uuid.uuid4()), "user_id": user_id, "hash": reset_token_hash(token), "expires": datetime.now(UTC) + RESET_TTL},
    )
    return token


async def consume_reset_token(db: AsyncSession, token: str) -> dict | None:
    """Atomically mark a valid token used and return its user."""
    return await one(
        db,
        """UPDATE password_reset_tokens t SET used_at = NOW()
           FROM users u
           WHERE t.token_hash = :hash AND t.used_at IS NULL AND t.expires_at > NOW()
             AND u.id = t.user_id AND u.status = 'active'
           RETURNING u.id, u.member_id, u.email, u.name""",
        {"hash": reset_token_hash(token)},
    )
