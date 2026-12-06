"""Attempt review and manual evaluation for staff."""

from decimal import Decimal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_permission
from app.core.database import get_session
from app.services.assessments import grading, results

PREFIX = "/admin/attempts"
TAGS = ["assessments-admin"]
router = APIRouter()

review_perm = require_permission("assessments:manage", "assessments:grade", any_of=True)
grade_perm = require_permission("assessments:grade")


class GradeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    marks: Decimal = Field(ge=-1000, le=1000)
    feedback: str = Field(default="", max_length=5000)
    reason: str = Field(default="", max_length=1000)
    expected_version: int | None = Field(default=None, ge=0)


@router.get("/{attempt_id}")
async def review(attempt_id: str, _user: dict = Depends(review_perm), db: AsyncSession = Depends(get_session)) -> dict:
    """Exact served snapshot (served option order), answers, keys, explanations, marks, events and evaluation history."""
    return await results.admin_review(db, attempt_id)


@router.patch("/{attempt_id}/questions/{question_id}/grade")
async def grade(attempt_id: str, question_id: str, body: GradeIn, user: dict = Depends(grade_perm),
                db: AsyncSession = Depends(get_session)) -> dict:
    outcome = await grading.grade_manually(db, attempt_id, question_id, body.marks, body.feedback, body.reason, user["id"],
                                           body.expected_version)
    await db.commit()
    return outcome
