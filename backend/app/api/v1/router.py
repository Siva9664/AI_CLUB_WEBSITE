from fastapi import APIRouter

from app.api.v1.routes import admin, auth, public

router = APIRouter()
router.include_router(auth.router, prefix="/auth", tags=["authentication"])
router.include_router(public.router, prefix="/public", tags=["public content"])
router.include_router(admin.router, prefix="/admin", tags=["administrator accounts"])


@router.get("/ping", summary="API liveness")
async def ping() -> dict[str, str]:
    return {"ping": "pong", "service": "ai-club-api"}
