"""Platform settings and their change history (settings:manage)."""

from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_permission
from app.core.database import get_session
from app.services.system import settings_admin
from app.services.system.common import PageParams, page_params, paged

router = APIRouter()
manage = require_permission("settings:manage")


class SettingUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    value: Any
    is_public: bool | None = None


@router.get("")
async def list_settings(_: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    return await settings_admin.list_settings(db)


@router.get("/history")
async def settings_history(params: PageParams = Depends(page_params), key: str | None = Query(None, max_length=100),
                           _: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    items, total = await settings_admin.history(db, params, key)
    return paged(items, total, params)


@router.put("/{key}")
async def update_setting(key: str, body: SettingUpdate, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    result = await settings_admin.update_setting(db, actor, key, body.value, body.is_public)
    await db.commit()
    return {"setting": result}


PREFIX = "/admin/settings"
TAGS = ["admin: settings"]
