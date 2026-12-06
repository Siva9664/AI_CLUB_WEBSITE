"""Roles and the permission catalog (roles:manage)."""

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_permission
from app.core.database import get_session
from app.services.accounts import roles

router = APIRouter()
manage = require_permission("roles:manage")


class RoleCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    key: str = Field(pattern=r"^[a-z][a-z0-9_]{2,40}$")
    name: str = Field(min_length=2, max_length=80)
    description: str = Field(default="", max_length=500)
    permissions: list[str] = Field(default_factory=list, max_length=60)


class RoleUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: str | None = Field(default=None, min_length=2, max_length=80)
    description: str | None = Field(default=None, max_length=500)
    permissions: list[str] | None = Field(default=None, max_length=60)


@router.get("/permissions")
async def permission_catalog(_: dict = Depends(manage)) -> dict:
    return {"items": roles.permission_catalog()}


@router.get("/roles")
async def list_roles(_: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    items = await roles.list_roles(db)
    return {"items": items, "total": len(items)}


@router.post("/roles", status_code=201)
async def create_role(body: RoleCreate, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    role = await roles.create_role(db, actor, key=body.key, name=body.name, description=body.description, permissions=body.permissions)
    await db.commit()
    return {"role": role}


@router.get("/roles/{key}")
async def get_role(key: str, _: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    return {"role": roles.role_dto(await roles.get_role(db, key))}


@router.patch("/roles/{key}")
async def update_role(key: str, body: RoleUpdate, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    role = await roles.update_role(db, actor, key, name=body.name, description=body.description, permissions=body.permissions)
    await db.commit()
    return {"role": role}


@router.delete("/roles/{key}", status_code=204)
async def delete_role(key: str, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> Response:
    await roles.delete_role(db, actor, key)
    await db.commit()
    return Response(status_code=204)


PREFIX = "/admin"
TAGS = ["admin: roles"]
