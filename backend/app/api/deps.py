"""Request dependencies: session user resolution and authorization guards."""

from collections.abc import Callable

from fastapi import Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import from_json, get_session, one
from app.core.permissions import has_permission
from app.core.security import hash_session_token

NO_STORE = {"Cache-Control": "private, no-store"}

SESSION_USER_SQL = """
SELECT u.id, u.member_id, u.email, u.name, u.role, u.role_key, u.status, u.permissions,
       u.must_change_password, u.password_changed_at, u.roll_number, u.preferences,
       p.department, p.academic_year, p.batch, p.section, p.team, p.academic_roll_number, p.avatar_file_id
FROM sessions s
JOIN users u ON u.id = s.user_id
LEFT JOIN student_profiles p ON p.user_id = u.id
WHERE s.token_hash = :token_hash AND s.expires_at > NOW()
"""


def unauthorized() -> HTTPException:
    return HTTPException(status_code=401, detail="Authentication required.", headers=NO_STORE)


async def optional_user(request: Request, db: AsyncSession = Depends(get_session)) -> dict | None:
    token = request.cookies.get(settings.session_cookie_name)
    if not token:
        return None
    user = await one(db, SESSION_USER_SQL, {"token_hash": hash_session_token(token)})
    if not user or user["status"] != "active":
        return None
    if settings.app_env == "production" and str(user["member_id"]).lower().startswith("demo-"):
        return None
    user["permissions"] = from_json(user.get("permissions"), []) or []
    user["preferences"] = from_json(user.get("preferences"), {}) or {}
    user["must_change_password"] = bool(user.get("must_change_password"))
    request.state.user = user
    return user


async def current_user(user: dict | None = Depends(optional_user)) -> dict:
    if not user:
        raise unauthorized()
    return user


def _password_gate(user: dict) -> dict:
    if user.get("must_change_password"):
        raise HTTPException(
            status_code=403,
            detail="Change your temporary password before continuing.",
            headers={"X-Error-Code": "PASSWORD_CHANGE_REQUIRED", **NO_STORE},
        )
    return user


async def active_user(user: dict = Depends(current_user)) -> dict:
    """Any signed-in user who has completed the first-login password change."""
    return _password_gate(user)


async def require_student(user: dict = Depends(current_user)) -> dict:
    if user["role"] != "student":
        raise HTTPException(status_code=403, detail="Student access required.", headers=NO_STORE)
    return _password_gate(user)


async def require_admin(user: dict = Depends(current_user)) -> dict:
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Administrator access required.", headers=NO_STORE)
    return _password_gate(user)


def require_permission(*permissions: str, any_of: bool = False) -> Callable:
    """Require every listed permission (or at least one when ``any_of``)."""

    async def check(user: dict = Depends(require_admin)) -> dict:
        results = [has_permission(user, permission) for permission in permissions]
        allowed = any(results) if any_of else all(results)
        if not allowed:
            raise HTTPException(
                status_code=403,
                detail="You do not have permission to perform this action.",
                headers={"X-Error-Code": "PERMISSION_DENIED", **NO_STORE},
            )
        return user

    return check
