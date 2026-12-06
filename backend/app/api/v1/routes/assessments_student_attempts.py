"""Student attempt runtime: view, autosave, integrity events, submit and result."""

from datetime import datetime
from typing import Any, Literal

from fastapi import APIRouter, Depends, Header
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_student
from app.core.database import get_session
from app.services.assessments import attempts, results

PREFIX = "/student/attempts"
TAGS = ["assessments-student"]
router = APIRouter()

EventType = Literal["tab_switch", "fullscreen_exit", "visibility_hidden", "visibility_visible", "window_blur", "window_focus",
                    "copy", "paste", "context_menu", "network_offline", "network_online"]


class AnswerIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    response: Any = None
    flagged: bool | None = None
    client_seq: int = Field(ge=1, le=2**62)


class EventIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: EventType
    occurred_at: datetime | None = None
    detail: dict[str, str | int | float | bool | None] = Field(default_factory=dict)

    @field_validator("detail")
    @classmethod
    def _small(cls, value: dict) -> dict:
        if len(value) > 10 or any(len(key) > 40 or (isinstance(item, str) and len(item) > 200) for key, item in value.items()):
            raise ValueError("Event details are limited to 10 short fields.")
        return value


class EventsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    events: list[EventIn] = Field(min_length=1, max_length=20)


@router.get("/{attempt_id}")
async def get_attempt(attempt_id: str, user: dict = Depends(require_student), db: AsyncSession = Depends(get_session)) -> dict:
    return await attempts.student_view(db, attempt_id, user["id"])


@router.put("/{attempt_id}/answers/{question_id}")
async def save_answer(attempt_id: str, question_id: str, body: AnswerIn, user: dict = Depends(require_student),
                      db: AsyncSession = Depends(get_session)) -> dict:
    return await attempts.save_answer(db, attempt_id, user["id"], question_id, body.response, body.flagged, body.client_seq)


@router.post("/{attempt_id}/events")
async def record_events(attempt_id: str, body: EventsIn, user: dict = Depends(require_student),
                        db: AsyncSession = Depends(get_session)) -> dict:
    return await attempts.record_events(db, attempt_id, user["id"], [event.model_dump() for event in body.events])


@router.post("/{attempt_id}/submit")
async def submit(attempt_id: str, user: dict = Depends(require_student), db: AsyncSession = Depends(get_session),
                 idempotency_key: str | None = Header(None, alias="Idempotency-Key", max_length=200)) -> dict:
    return await attempts.submit(db, attempt_id, user["id"], idempotency_key)


@router.get("/{attempt_id}/result")
async def result(attempt_id: str, user: dict = Depends(require_student), db: AsyncSession = Depends(get_session)) -> dict:
    return await results.student_result(db, attempt_id, user["id"])
