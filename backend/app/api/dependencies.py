from collections.abc import Callable

from fastapi import Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import get_session
from app.core.security import hash_session_token
from app.repositories.auth import read_session_user


async def current_user(
    request: Request, session: AsyncSession = Depends(get_session)
) -> dict:
    token = request.cookies.get(settings.session_cookie_name)
    if not token:
        raise HTTPException(status_code=401, detail="Authentication required.", headers={"Cache-Control": "private, no-store"})
    user = await read_session_user(session, hash_session_token(token))
    if (
        not user
        or user["status"] != "active"
        or (settings.app_env == "production" and str(user["member_id"]).lower().startswith("demo-"))
    ):
        raise HTTPException(status_code=401, detail="Authentication required.", headers={"Cache-Control": "private, no-store"})
    request.state.user = user
    return user


def require_admin(user: dict = Depends(current_user)) -> dict:
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Administrator access required.")
    if user.get("must_change_password"):
        raise HTTPException(status_code=403, detail="Change your temporary password before continuing.", headers={"X-Error-Code": "PASSWORD_CHANGE_REQUIRED"})
    return user


def require_permission(permission: str) -> Callable:
    def check(user: dict = Depends(require_admin)) -> dict:
        permissions = set(user.get("permissions") or [])
        is_super = "platform:super-admin" in permissions
        namespace = permission.split(":", 1)[0]
        if not is_super and permission not in permissions and f"{namespace}:*" not in permissions:
            raise HTTPException(status_code=403, detail="You do not have permission to perform this action.", headers={"X-Error-Code": "PERMISSION_DENIED"})
        return user

    return check
