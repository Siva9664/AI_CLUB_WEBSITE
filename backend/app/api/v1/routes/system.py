"""System health (system:health)."""

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import NO_STORE, require_permission
from app.core.database import get_session
from app.services.system import health

router = APIRouter()


@router.get("/health")
async def system_health(request: Request, response: Response, _: dict = Depends(require_permission("system:health")),
                        db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    return await health.report(db, request.app.version)


PREFIX = "/admin/system"
TAGS = ["admin: system"]
