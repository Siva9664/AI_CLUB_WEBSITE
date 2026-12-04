import json
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


async def find_login_candidates(
    session: AsyncSession, identifier: str, expected_role: str | None
) -> list[dict[str, Any]]:
    result = await session.execute(
        text(
            """SELECT id, member_id, email, name, password_hash, role, status,
                      permissions, must_change_password
               FROM users
               WHERE (lower(member_id) = :identifier OR lower(email) = :identifier)
                 AND (CAST(:expected_role AS text) IS NULL OR role = :expected_role)
               LIMIT 2"""
        ),
        {"identifier": identifier, "expected_role": expected_role},
    )
    return [dict(row) for row in result.mappings().all()]


async def read_session_user(session: AsyncSession, token_hash: str) -> dict[str, Any] | None:
    result = await session.execute(
        text(
            """SELECT u.id, u.member_id, u.email, u.name, u.role, u.status,
                      u.permissions, u.must_change_password
               FROM sessions s JOIN users u ON u.id = s.user_id
               WHERE s.token_hash = :token_hash AND s.expires_at > NOW()
               LIMIT 1"""
        ),
        {"token_hash": token_hash},
    )
    row = result.mappings().first()
    if row is None:
        return None
    user = dict(row)
    permissions = user.get("permissions")
    if isinstance(permissions, str):
        try:
            permissions = json.loads(permissions)
        except json.JSONDecodeError:
            permissions = []
    user["permissions"] = permissions if isinstance(permissions, list) else []
    user["must_change_password"] = bool(user["must_change_password"])
    return user


async def get_password_hash(session: AsyncSession, user_id: str) -> str | None:
    result = await session.execute(
        text("SELECT password_hash FROM users WHERE id = :user_id"), {"user_id": user_id}
    )
    return result.scalar_one_or_none()
