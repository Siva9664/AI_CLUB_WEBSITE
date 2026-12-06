import logging

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import NO_STORE, current_user, optional_user
from app.core import ratelimit
from app.core.audit import audit
from app.core.config import settings
from app.core.database import execute, get_session, one
from app.core.passwords import hash_password, password_problems, verify_password
from app.core.security import hash_session_token, new_csrf_token
from app.services import email
from app.services.auth import (
    AccountInactive,
    LoginRateLimited,
    authenticate,
    consume_reset_token,
    create_session,
    find_candidates,
    issue_reset_token,
    public_user,
)

router = APIRouter()
logger = logging.getLogger("ai_club.auth")


class LoginInput(BaseModel):
    identifier: str = Field(min_length=1, max_length=254)
    password: str = Field(min_length=1, max_length=256)
    remember: bool = True


class ChangePasswordInput(BaseModel):
    currentPassword: str = Field(min_length=1, max_length=256)
    newPassword: str = Field(min_length=1, max_length=256)


class ForgotPasswordInput(BaseModel):
    identifier: str = Field(min_length=1, max_length=254)


class ResetPasswordInput(BaseModel):
    token: str = Field(min_length=20, max_length=200)
    newPassword: str = Field(min_length=1, max_length=256)


def _set_session_cookie(response: Response, token: str, max_age: int | None) -> None:
    response.set_cookie(
        settings.session_cookie_name, token, max_age=max_age, httponly=True, secure=settings.secure_cookies, samesite="strict", path="/"
    )


def _clear_cookies(response: Response) -> None:
    for name, http_only in ((settings.session_cookie_name, True), (settings.csrf_cookie_name, False)):
        response.delete_cookie(name, path="/", secure=settings.secure_cookies, httponly=http_only, samesite="strict")


def _workspace(user: dict) -> str:
    return "/admin/dashboard" if user["role"] == "admin" else "/student/dashboard"


@router.get("/csrf")
async def csrf_token(request: Request, response: Response) -> dict[str, str]:
    token = request.cookies.get(settings.csrf_cookie_name, "")
    if len(token) < 32 or not token.replace("-", "").replace("_", "").isalnum():
        token = new_csrf_token()
    response.set_cookie(settings.csrf_cookie_name, token, max_age=86400, httponly=False, secure=settings.secure_cookies, samesite="strict", path="/")
    response.headers["Cache-Control"] = "no-store"
    return {"csrfToken": token}


async def _login(body: LoginInput, request: Request, response: Response, db: AsyncSession, expected_role: str | None = None) -> dict:
    ip = ratelimit.client_ip(request)
    identifier_hash = ratelimit.bucket_key("identifier", body.identifier.strip().lower())
    try:
        user = await authenticate(db, body.identifier, body.password, ip)
    except LoginRateLimited as limited:
        await audit(
            db,
            None,
            "auth.login_rate_limited",
            "authentication",
            None,
            {"identifierHash": identifier_hash, "retryAfter": limited.retry_after},
            "blocked",
        )
        await db.commit()
        raise HTTPException(
            status_code=429,
            detail=f"Too many failed sign-in attempts. Wait {limited.retry_after} seconds and try again.",
            headers={"Retry-After": str(limited.retry_after), "X-Error-Code": "RATE_LIMITED"},
        ) from None
    except AccountInactive as inactive:
        account = inactive.args[0]
        await audit(db, account["id"], "auth.login_blocked", "user", account["id"], {"status": account["status"]}, "blocked")
        await db.commit()
        raise HTTPException(status_code=403, detail="This account is not active. Contact an administrator.") from None
    if not user or (expected_role and user["role"] != expected_role):
        await audit(
            db,
            None,
            "auth.login_failed",
            "authentication",
            None,
            {"identifierHash": identifier_hash, "expectedRole": expected_role or "any"},
            "failure",
        )
        await db.commit()
        raise HTTPException(status_code=401, detail="The identifier or password is incorrect.")
    token, max_age = await create_session(db, user["id"], body.remember)
    await execute(db, "UPDATE users SET last_login_at = NOW() WHERE id = :id", {"id": user["id"]})
    await audit(db, user["id"], "auth.login_succeeded", "user", user["id"], {"role": user["role"]})
    await db.commit()
    _set_session_cookie(response, token, max_age)
    response.headers["Cache-Control"] = "private, no-store"
    return {"user": public_user(user), "redirect": "/change-password" if user["must_change_password"] else _workspace(user)}


@router.post("/login")
async def login(body: LoginInput, request: Request, response: Response, db: AsyncSession = Depends(get_session)) -> dict:
    return await _login(body, request, response, db)


@router.post("/admin/login", include_in_schema=False)
async def admin_login(body: LoginInput, request: Request, response: Response, db: AsyncSession = Depends(get_session)) -> dict:
    return await _login(body, request, response, db, expected_role="admin")


@router.post("/student/login", include_in_schema=False)
async def student_login(body: LoginInput, request: Request, response: Response, db: AsyncSession = Depends(get_session)) -> dict:
    return await _login(body, request, response, db, expected_role="student")


@router.get("/session")
async def session_state(response: Response, user: dict | None = Depends(optional_user)) -> dict:
    """Session probe for the website: always 200, ``{"user": null}`` when signed out (no console error on public pages)."""
    response.headers.update(NO_STORE)
    return {"user": public_user(user) if user else None}


@router.get("/me")
async def me(response: Response, user: dict = Depends(current_user)) -> dict:
    response.headers.update(NO_STORE)
    return {"user": public_user(user)}


@router.post("/logout")
async def logout(request: Request, response: Response, db: AsyncSession = Depends(get_session)) -> dict:
    token = request.cookies.get(settings.session_cookie_name)
    if token:
        current = await one(db, "DELETE FROM sessions WHERE token_hash = :hash RETURNING user_id", {"hash": hash_session_token(token)})
        if current:
            await audit(db, current["user_id"], "auth.logout", "user", current["user_id"], {})
        await db.commit()
    _clear_cookies(response)
    response.status_code = status.HTTP_200_OK
    return {"ok": True}


@router.post("/change-password")
async def change_password(
    body: ChangePasswordInput, request: Request, response: Response, user: dict = Depends(current_user), db: AsyncSession = Depends(get_session)
) -> dict:
    await ratelimit.enforce(db, ratelimit.bucket_key("change-password", user["id"]), 10, 900, "Too many password change attempts. Try again later.")
    stored = await one(db, "SELECT password_hash FROM users WHERE id = :id", {"id": user["id"]})
    if not stored or not await verify_password(body.currentPassword, stored["password_hash"]):
        raise HTTPException(status_code=400, detail="The current password is incorrect.", headers={"X-Error-Code": "CURRENT_PASSWORD_INVALID"})
    problems = password_problems(body.newPassword, [user["name"], user.get("email") or "", user["member_id"]])
    if body.newPassword == body.currentPassword:
        problems.append("Choose a password different from the current one.")
    if problems:
        raise HTTPException(status_code=422, detail=" ".join(problems), headers={"X-Error-Code": "WEAK_PASSWORD"})
    await execute(
        db,
        """UPDATE users SET password_hash = :hash, must_change_password = FALSE, password_changed_at = NOW(),
             updated_at = NOW() WHERE id = :id""",
        {"hash": await hash_password(body.newPassword), "id": user["id"]},
    )
    await execute(db, "DELETE FROM sessions WHERE user_id = :id", {"id": user["id"]})
    token, max_age = await create_session(db, user["id"], False)
    await audit(db, user["id"], "auth.password_changed", "user", user["id"], {})
    await db.commit()
    _set_session_cookie(response, token, max_age)
    return {"ok": True, "redirect": _workspace(user)}


FORGOT_PER_ACCOUNT, FORGOT_PER_NETWORK = 5, 300
# Reset tokens are 256-bit random values, so this only bounds load, not guessing.
RESET_PER_NETWORK = 300


@router.post("/forgot-password")
async def forgot_password(body: ForgotPasswordInput, request: Request, db: AsyncSession = Depends(get_session)) -> dict:
    """Always returns the same response so account existence is never revealed."""
    # The real limit is per account; the per-network limit is only a flood guard and is sized for a whole campus
    # behind one NAT address.
    ip = ratelimit.client_ip(request)
    identifier = body.identifier.strip().lower()
    await ratelimit.enforce(db, ratelimit.bucket_key("forgot-id", identifier), FORGOT_PER_ACCOUNT, 3600, "Too many reset requests. Try again later.")
    await ratelimit.enforce(
        db, ratelimit.bucket_key("forgot-ip", ip), FORGOT_PER_NETWORK, 3600, "Too many reset requests from this network. Try again later."
    )
    candidates = await find_candidates(db, identifier)
    if len(candidates) == 1 and candidates[0]["status"] == "active" and candidates[0].get("email"):
        user = candidates[0]
        token = await issue_reset_token(db, user["id"])
        reset_url = f"{settings.public_site_url.rstrip('/')}/reset-password?token={token}"
        await email.enqueue(db, "auth.password_reset", user["email"], {"name": user["name"], "reset_url": reset_url}, recipient_id=user["id"])
        await audit(db, user["id"], "auth.password_reset_requested", "user", user["id"], {})
        await db.commit()
    return {"ok": True, "message": "If the account exists and has a registered email, a reset link has been sent."}


@router.post("/reset-password")
async def reset_password(body: ResetPasswordInput, request: Request, db: AsyncSession = Depends(get_session)) -> dict:
    await ratelimit.enforce(
        db, ratelimit.bucket_key("reset-ip", ratelimit.client_ip(request)), RESET_PER_NETWORK, 3600, "Too many reset attempts. Try again later."
    )
    user = await consume_reset_token(db, body.token)
    if not user:
        await db.rollback()
        raise HTTPException(status_code=400, detail="This reset link is invalid or has expired.", headers={"X-Error-Code": "RESET_INVALID"})
    problems = password_problems(body.newPassword, [user["name"], user.get("email") or "", user["member_id"]])
    if problems:
        await db.rollback()
        raise HTTPException(status_code=422, detail=" ".join(problems), headers={"X-Error-Code": "WEAK_PASSWORD"})
    await execute(
        db,
        """UPDATE users SET password_hash = :hash, must_change_password = FALSE, password_changed_at = NOW(),
             updated_at = NOW() WHERE id = :id""",
        {"hash": await hash_password(body.newPassword), "id": user["id"]},
    )
    await execute(db, "DELETE FROM sessions WHERE user_id = :id", {"id": user["id"]})
    await audit(db, user["id"], "auth.password_reset_completed", "user", user["id"], {})
    await db.commit()
    return {"ok": True}


PREFIX = "/auth"
LEGACY_PREFIX = "/api/auth"
TAGS = ["authentication"]
