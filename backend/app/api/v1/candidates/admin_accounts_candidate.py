from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_admin, require_permission
from app.core.database import get_session
from app.schemas.admin import TemporaryPasswordInput, UserCreateInput, UserFields
from app.services.activity_logs import list_activity_logs, recent_activity_logs
from app.services.admin_accounts import (
    create_user,
    delete_user,
    list_users,
    reset_user_password,
    update_user,
)

router = APIRouter(dependencies=[Depends(require_admin)])
READ_AUDIT = "audit:read"


def _translate_error(error: Exception) -> None:
    if isinstance(error, PermissionError):
        raise HTTPException(status_code=403, detail=str(error), headers={"X-Error-Code": "PERMISSION_DENIED"}) from None
    if isinstance(error, ValueError):
        status_code = 409 if "final active Super Administrator" in str(error) else 400
        raise HTTPException(status_code=status_code, detail=str(error)) from None
    if isinstance(error, IntegrityError):
        raise HTTPException(status_code=409, detail="Member ID or email already exists.") from None
    raise error


@router.get("/users")
async def users(
    actor: dict = Depends(require_admin), session: AsyncSession = Depends(get_session)
) -> dict:
    try:
        return {"items": await list_users(session, actor)}
    except Exception as error:
        _translate_error(error)


@router.post("/users", status_code=status.HTTP_201_CREATED)
async def create_account(
    body: UserCreateInput,
    response: Response,
    actor: dict = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> dict[str, str]:
    response.headers["Cache-Control"] = "private, no-store"
    try:
        return await create_user(session, actor, body)
    except Exception as error:
        _translate_error(error)


@router.put("/users/{user_id}")
async def edit_account(
    user_id: str,
    body: UserFields,
    actor: dict = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> dict[str, bool]:
    try:
        if not await update_user(session, actor, user_id, body):
            raise HTTPException(status_code=404, detail="User not found.")
        return {"ok": True}
    except HTTPException:
        raise
    except Exception as error:
        _translate_error(error)


@router.post("/users/{user_id}/reset-password")
async def reset_password(
    user_id: str,
    _: TemporaryPasswordInput,
    response: Response,
    actor: dict = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> dict[str, str | bool]:
    response.headers["Cache-Control"] = "private, no-store"
    try:
        password = await reset_user_password(session, actor, user_id)
        if password is None:
            raise HTTPException(status_code=404, detail="User not found.")
        return {"ok": True, "temporaryPassword": password}
    except HTTPException:
        raise
    except Exception as error:
        _translate_error(error)


@router.delete("/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_account(
    user_id: str,
    actor: dict = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> Response:
    try:
        if not await delete_user(session, actor, user_id):
            raise HTTPException(status_code=404, detail="User not found.")
    except HTTPException:
        raise
    except Exception as error:
        _translate_error(error)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/activity-logs")
async def activity_logs(
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=50, ge=1, le=100),
    search: str | None = Query(default=None, max_length=160),
    action: str | None = Query(default=None, max_length=100),
    actor_id: str | None = Query(default=None, max_length=160),
    module: str | None = Query(default=None, max_length=100),
    outcome: Literal["success", "failure", "blocked"] | None = Query(default=None, alias="status"),
    from_date: date | None = Query(default=None, alias="from"),
    to_date: date | None = Query(default=None, alias="to"),
    _: dict = Depends(require_permission(READ_AUDIT)),
    session: AsyncSession = Depends(get_session),
) -> dict:
    return await list_activity_logs(
        session,
        page=page,
        limit=limit,
        search=search,
        action=action,
        actor_id=actor_id,
        module=module,
        outcome=outcome,
        from_date=from_date,
        to_date=to_date,
    )


@router.get("/activities")
async def activities(
    _: dict = Depends(require_permission(READ_AUDIT)),
    session: AsyncSession = Depends(get_session),
) -> dict:
    return {"items": await recent_activity_logs(session)}
