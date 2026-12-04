import hashlib
import secrets
import time
from collections import defaultdict, deque
from datetime import UTC, datetime, timedelta
from functools import lru_cache

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.security import hash_node_scrypt, hash_session_token, new_session_token, verify_node_scrypt
from app.repositories.auth import find_login_candidates

SESSION_DAYS = 30
LOGIN_WINDOW_SECONDS = 15 * 60
_failed_logins: dict[str, deque[float]] = defaultdict(deque)


class LoginRateLimited(Exception):
    """The current process has recorded too many failed attempts."""


class AccountInactive(Exception):
    """Credentials were correct, but the stored account is disabled."""


@lru_cache(maxsize=1)
def _dummy_password_hash() -> str:
    return hash_node_scrypt(secrets.token_urlsafe(32))


def _rate_keys(ip: str, identifier: str) -> tuple[str, str]:
    account_digest = hashlib.sha256(identifier.encode("utf-8")).hexdigest()
    ip_digest = hashlib.sha256(ip.encode("utf-8")).hexdigest()
    return f"account:{account_digest}", f"ip:{ip_digest}"


def _check_login_rate(ip: str, identifier: str, now: float) -> tuple[str, str]:
    account_key, ip_key = _rate_keys(ip, identifier)
    for key, limit in ((account_key, 10), (ip_key, 120)):
        events = _failed_logins[key]
        while events and now - events[0] >= LOGIN_WINDOW_SECONDS:
            events.popleft()
        if len(events) >= limit:
            raise LoginRateLimited
    if len(_failed_logins) > 10_000:
        stale = [key for key, events in _failed_logins.items() if not events or now - events[-1] >= LOGIN_WINDOW_SECONDS]
        for key in stale:
            _failed_logins.pop(key, None)
        while len(_failed_logins) > 10_000:
            _failed_logins.pop(next(iter(_failed_logins)))
    return account_key, ip_key


async def authenticate(
    session: AsyncSession,
    identifier: str,
    password: str,
    expected_role: str | None,
    ip: str,
) -> dict | None:
    now = time.monotonic()
    candidates = await find_login_candidates(session, identifier, expected_role)
    user = candidates[0] if len(candidates) == 1 else None
    account_bucket = f"account:{user['id']}" if user else identifier
    account_key, ip_key = _check_login_rate(ip, account_bucket, now)
    password_ok = verify_node_scrypt(
        password, user["password_hash"] if user else _dummy_password_hash()
    )
    if not user or not password_ok or (
        settings.app_env == "production" and str(user["member_id"]).lower().startswith("demo-")
    ):
        _failed_logins[account_key].append(now)
        _failed_logins[ip_key].append(now)
        return None
    if user["status"] != "active":
        raise AccountInactive
    return user


async def create_session(session: AsyncSession, user_id: str, remember: bool) -> str:
    token = new_session_token()
    duration = timedelta(days=SESSION_DAYS if remember else 1)
    await session.execute(
        text(
            """INSERT INTO sessions (id, token_hash, user_id, expires_at, created_at)
               VALUES (:id, :token_hash, :user_id, :expires_at, NOW())"""
        ),
        {
            "id": secrets.token_hex(16),
            "token_hash": hash_session_token(token),
            "user_id": user_id,
            "expires_at": datetime.now(UTC) + duration,
        },
    )
    return token


def public_user(user: dict) -> dict:
    return {
        "id": user["id"],
        "member_id": user["member_id"],
        "email": user.get("email"),
        "name": user["name"],
        "role": user["role"],
        "status": user["status"],
        "permissions": user.get("permissions", []),
        "must_change_password": bool(user.get("must_change_password")),
    }


def clear_rate_limit_state() -> None:
    """Test helper. Rate limiting is process-local and must be shared before scale-out."""
    _failed_logins.clear()
    _dummy_password_hash.cache_clear()
