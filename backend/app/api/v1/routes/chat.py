"""Public club assistant: answers only from published public content."""

from typing import Literal

from fastapi import APIRouter, Depends, Request, Response
from pydantic import Field

from app.api.deps import NO_STORE
from app.core import ratelimit
from app.core.database import get_session
from app.services.chat import service
from app.services.content.common import plain_text
from app.services.content.schemas import Strict

router = APIRouter()
PREFIX = "/public"
TAGS = ["chat"]


class Turn(Strict):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=1000)


class ChatIn(Strict):
    message: str = Field(min_length=1, max_length=500)
    history: list[Turn] = Field(default_factory=list, max_length=10)


@router.post("/chat")
async def chat(body: ChatIn, request: Request, response: Response, db=Depends(get_session)) -> dict:
    await ratelimit.enforce(db, ratelimit.bucket_key("chat", ratelimit.client_ip(request)), 20, 60,
                            "Too many questions in a short time. Please wait a minute.")
    message = plain_text(body.message, 500)
    history = [{"role": turn.role, "content": plain_text(turn.content, 1000)} for turn in body.history]
    response.headers.update(NO_STORE)
    return await service.answer(db, message, history)
