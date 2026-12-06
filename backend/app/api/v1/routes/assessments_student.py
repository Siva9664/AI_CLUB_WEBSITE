"""Student assessment listing, details (with deadline preview) and attempt start."""

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_student
from app.core import ratelimit
from app.core.database import get_session
from app.services.assessments import attempts, results

PREFIX = "/student/assessments"
TAGS = ["assessments-student"]
router = APIRouter()


class StartIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    access_code: str = Field(min_length=1, max_length=12)


@router.get("")
async def list_assessments(user: dict = Depends(require_student), db: AsyncSession = Depends(get_session)) -> dict:
    items = await results.student_list(db, user["id"])
    return {"items": items, "total": len(items)}


@router.get("/summary")
async def summary(user: dict = Depends(require_student), db: AsyncSession = Depends(get_session)) -> dict:
    """Whether the student has any assessment (to show the navigation item) and the upcoming/open ones."""
    return await results.student_summary(db, user["id"])


@router.get("/{assessment_id}")
async def assessment_detail(assessment_id: str, user: dict = Depends(require_student), db: AsyncSession = Depends(get_session)) -> dict:
    return await results.student_detail(db, user["id"], assessment_id)


@router.post("/{assessment_id}/start")
async def start(assessment_id: str, body: StartIn, request: Request, user: dict = Depends(require_student),
                db: AsyncSession = Depends(get_session)) -> dict:
    started = await attempts.start(db, assessment_id, user, body.access_code, ratelimit.client_ip(request),
                                   received_monotonic=getattr(request.state, "received_monotonic", None))
    return {**started, **await attempts.student_view(db, started["attempt_id"], user["id"])}
