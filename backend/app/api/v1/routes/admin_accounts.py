"""Staff account administration (admins:manage)."""

from typing import Literal

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import NO_STORE, require_permission
from app.core import ratelimit
from app.core.database import get_session
from app.services.accounts import staff, users
from app.services.accounts.students import check_email, check_member_id, check_name
from app.services.system.common import PageParams, page_params, paged

router = APIRouter()
manage = require_permission("admins:manage")
Status = Literal["active", "inactive", "suspended"]


class StaffCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    member_id: str = Field(min_length=3, max_length=80)
    email: str = Field(min_length=5, max_length=254)
    name: str = Field(min_length=2, max_length=160)
    role_key: str = Field(min_length=3, max_length=41)
    status: Status = "active"
    send_email: bool = False

    _v_member = field_validator("member_id")(classmethod(lambda cls, v: check_member_id(v)))
    _v_email = field_validator("email")(classmethod(lambda cls, v: check_email(v)))
    _v_name = field_validator("name")(classmethod(lambda cls, v: check_name(v)))


class StaffUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    member_id: str | None = Field(default=None, min_length=3, max_length=80)
    email: str | None = Field(default=None, min_length=5, max_length=254)
    name: str | None = Field(default=None, min_length=2, max_length=160)
    role_key: str | None = Field(default=None, min_length=3, max_length=41)
    status: Status | None = None

    _v_member = field_validator("member_id")(classmethod(lambda cls, v: check_member_id(v)))
    _v_email = field_validator("email")(classmethod(lambda cls, v: v if v is None else check_email(v)))
    _v_name = field_validator("name")(classmethod(lambda cls, v: check_name(v)))


@router.get("")
async def list_accounts(response: Response, params: PageParams = Depends(page_params), q: str | None = Query(None, max_length=100),
                        role_key: str | None = Query(None, max_length=41), status: Status | None = None,
                        sort: Literal["name", "member_id", "email", "role", "status", "created_at", "last_login_at"] = "name",
                        order: Literal["asc", "desc"] = "asc",
                        _: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    items, total = await staff.list_staff(db, params, q=q, role_key=role_key, status=status, sort=sort, order=order)
    return paged(items, total, params)


@router.post("", status_code=201)
async def create_account(body: StaffCreate, response: Response, actor: dict = Depends(manage),
                         db: AsyncSession = Depends(get_session)) -> dict:
    account, password = await staff.create_staff(db, actor, member_id=body.member_id, email_address=body.email, name=body.name,
                                                 role_key=body.role_key, status=body.status, send_email=body.send_email)
    await db.commit()
    response.headers.update(NO_STORE)
    return {"account": account, "temporary_password": password}


@router.get("/{user_id}")
async def get_account(user_id: str, response: Response, _: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    return {"account": await staff.get_staff(db, user_id)}


@router.patch("/{user_id}")
async def update_account(user_id: str, body: StaffUpdate, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    changes = body.model_dump(exclude_unset=True)
    for key in ("member_id", "name", "role_key", "status"):
        if key in changes and changes[key] is None:
            changes.pop(key)
    account = await staff.update_staff(db, actor, user_id, changes)
    await db.commit()
    return {"account": account}


@router.post("/{user_id}/suspend")
async def suspend_account(user_id: str, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    await users.change_status(db, actor, user_id, "admin", "suspended", "staff")
    await db.commit()
    return {"account": await staff.get_staff(db, user_id)}


@router.post("/{user_id}/reactivate")
async def reactivate_account(user_id: str, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    await users.change_status(db, actor, user_id, "admin", "active", "staff")
    await db.commit()
    return {"account": await staff.get_staff(db, user_id)}


@router.post("/{user_id}/unlock")
async def unlock_account_sign_in(user_id: str, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    """End the sign-in delay caused by recent failed attempts (for example after a classmate's wrong guesses)."""
    await users.unlock_sign_in(db, actor, user_id, "admin", "staff")
    await db.commit()
    return {"ok": True, **{"account": await staff.get_staff(db, user_id)}}


@router.post("/{user_id}/reset-password")
async def reset_account_password(user_id: str, response: Response, actor: dict = Depends(manage),
                                 db: AsyncSession = Depends(get_session)) -> dict:
    await ratelimit.enforce(db, ratelimit.bucket_key("admin-reset-password", actor["id"]), 30, 3600,
                            "Too many password resets. Try again later.")
    _, password = await users.reset_password(db, actor, user_id, "admin", "staff")
    await db.commit()
    response.headers.update(NO_STORE)
    return {"ok": True, "temporary_password": password, "must_change_password": True}


@router.delete("/{user_id}", status_code=204)
async def delete_account(user_id: str, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> Response:
    _, keys = await users.delete_account(db, actor, user_id, "admin", "staff")
    await db.commit()
    await users.remove_files_after_commit(keys)
    return Response(status_code=204)


PREFIX = "/admin/accounts"
TAGS = ["admin: staff accounts"]
