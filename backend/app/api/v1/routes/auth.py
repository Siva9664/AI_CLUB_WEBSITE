import logging
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import current_user
from app.core.config import settings
from app.core.database import get_session
from app.core.security import hash_session_token, new_csrf_token, verify_node_scrypt
from app.repositories.auth import get_password_hash
from app.schemas.auth import ChangePasswordInput, LoginInput
from app.services.auth import AccountInactive, LoginRateLimited, authenticate, create_session, public_user

router = APIRouter()
logger = logging.getLogger("ai_club.auth")


def _set_session_cookie(response: Response, token: str, max_age: int | None) -> None:
    response.set_cookie(
        settings.session_cookie_name,
        token,
        max_age=max_age,
        httponly=True,
        secure=settings.secure_cookies,
        samesite="strict",
        path="/",
    )


def _clear_session_cookie(response: Response) -> None:
    response.delete_cookie(
        settings.session_cookie_name,
        path="/",
        secure=settings.secure_cookies,
        httponly=True,
        samesite="strict",
    )


def _cookie_age(remember: bool) -> int | None:
    return 30 * 24 * 60 * 60 if remember else None


@router.get("/csrf")
async def csrf_token(request: Request, response: Response) -> dict[str, str]:
    cookie_name = settings.csrf_cookie_name
    token = request.cookies.get(cookie_name, "")
    if len(token) < 32 or not token.replace("-", "").replace("_", "").isalnum():
        token = new_csrf_token()
    response.set_cookie(
        cookie_name,
        token,
        max_age=24 * 60 * 60,
        httponly=False,
        secure=settings.secure_cookies,
        samesite="strict",
        path="/",
    )
    return {"csrfToken": token}


async def _login(
    body: LoginInput,
    request: Request,
    response: Response,
    session: AsyncSession,
    expected_role: str | None = None,
) -> dict:
    ip = request.client.host if request.client else "unknown"
    try:
        user = await authenticate(session, body.identifier, body.password, expected_role, ip)
    except LoginRateLimited:
        raise HTTPException(
            status_code=429,
            detail="Too many failed sign-in attempts. Try again in 15 minutes.",
            headers={"Retry-After": "900"},
        ) from None
    except AccountInactive:
        raise HTTPException(status_code=403, detail="This account is not active. Contact an administrator.") from None
    if not user:
        raise HTTPException(status_code=401, detail="The identifier or password is incorrect.")
    token = await create_session(session, user["id"], body.remember)
    await session.execute(
        text("UPDATE users SET last_login_at = :now WHERE id = :id"),
        {"now": datetime.now(UTC), "id": user["id"]},
    )
    await session.commit()
    _set_session_cookie(response, token, _cookie_age(body.remember))
    logger.info("login_succeeded", extra={"request_id": request.state.request_id})
    return {"user": public_user(user)}


@router.post("/login")
async def login(
    body: LoginInput,
    request: Request,
    response: Response,
    session: AsyncSession = Depends(get_session),
) -> dict:
    return await _login(body, request, response, session)


@router.post("/admin/login")
async def admin_login(
    body: LoginInput,
    request: Request,
    response: Response,
    session: AsyncSession = Depends(get_session),
) -> dict:
    return await _login(body, request, response, session, expected_role="admin")


@router.get("/me")
async def me(user: dict = Depends(current_user)) -> dict:
    return {"user": public_user(user)}


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    request: Request,
    response: Response,
    session: AsyncSession = Depends(get_session),
) -> Response:
    token = request.cookies.get(settings.session_cookie_name)
    if token:
        await session.execute(
            text("DELETE FROM sessions WHERE token_hash = :token_hash"),
            {"token_hash": hash_session_token(token)},
        )
        await session.commit()
    _clear_session_cookie(response)
    response.delete_cookie(settings.csrf_cookie_name, path="/", secure=settings.secure_cookies, samesite="strict")
    response.status_code = status.HTTP_204_NO_CONTENT
    return response


@router.post("/change-password")
async def change_password(
    body: ChangePasswordInput,
    request: Request,
    response: Response,
    user: dict = Depends(current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, bool]:
    password_hash = await get_password_hash(session, user["id"])
    if not password_hash or not verify_node_scrypt(body.currentPassword, password_hash):
        raise HTTPException(status_code=400, detail="The current password is incorrect.", headers={"X-Error-Code": "CURRENT_PASSWORD_INVALID"})
    from app.core.security import hash_node_scrypt

    new_hash = hash_node_scrypt(body.newPassword)
    await session.execute(
        text("""UPDATE users SET password_hash = :hash, must_change_password = FALSE,
                  password_changed_at = :now, updated_at = :now WHERE id = :id"""),
        {"hash": new_hash, "now": datetime.now(UTC), "id": user["id"]},
    )
    await session.execute(text("DELETE FROM sessions WHERE user_id = :id"), {"id": user["id"]})
    replacement = await create_session(session, user["id"], False)
    await session.commit()
    _set_session_cookie(response, replacement, _cookie_age(False))
    return {"ok": True}
