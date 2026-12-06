"""Administrator dashboard (any staff account; recent activity requires audit:read)."""

from fastapi import APIRouter, Depends, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import NO_STORE, require_admin
from app.core.database import get_session
from app.services.system import dashboard

router = APIRouter()


@router.get("")
async def admin_dashboard(response: Response, user: dict = Depends(require_admin), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    return await dashboard.overview(db, user)


PREFIX = "/admin/dashboard"
TAGS = ["admin: dashboard"]
