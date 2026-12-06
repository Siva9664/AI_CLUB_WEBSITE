"""Shared helpers: errors, exact decimal marks, identifiers."""

import uuid
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from fastapi import HTTPException

from app.api.deps import NO_STORE

DIFFICULTIES = ("easy", "medium", "hard")
QUESTION_TYPES = ("mcq_single", "mcq_multi", "true_false", "short_answer", "descriptive", "coding")
OPTION_TYPES = ("mcq_single", "mcq_multi", "true_false")
MANUAL_TYPES = ("descriptive", "coding")
TWO_PLACES = Decimal("0.01")
FOUR_PLACES = Decimal("0.0001")


def new_id() -> str:
    return str(uuid.uuid4())


def problem(status: int, message: str, code: str | None = None, **extra: Any) -> HTTPException:
    headers = dict(NO_STORE)
    if code:
        headers["X-Error-Code"] = code
    detail: Any = message
    if extra:
        detail = {"error": message, **extra}
    return HTTPException(status_code=status, detail=detail, headers=headers)


def dec(value: Any) -> Decimal:
    if value is None:
        return Decimal("0")
    if isinstance(value, Decimal):
        return value
    return Decimal(str(value))


def marks(value: Any) -> Decimal:
    """Exact two-decimal marks."""
    return dec(value).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)


def percentage(obtained: Any, maximum: Any) -> Decimal | None:
    if obtained is None or maximum is None or dec(maximum) <= 0:
        return None
    return (dec(obtained) * 100 / dec(maximum)).quantize(FOUR_PLACES, rounding=ROUND_HALF_UP)


def num(value: Any) -> int | float | None:
    """JSON number for a Decimal: integral values become ints."""
    if value is None:
        return None
    value = dec(value)
    if value == value.to_integral_value():
        return int(value)
    return float(value)


def iso(value: Any) -> str | None:
    return value.isoformat() if value is not None else None


def db_difficulty(value: str) -> str:
    return value.upper()


def api_difficulty(value: str | None) -> str:
    return (value or "MEDIUM").lower()


def normalize_text(value: str) -> str:
    return " ".join(str(value or "").split()).casefold()


def page_info(page: int, page_size: int) -> tuple[int, int]:
    page = max(1, page)
    page_size = max(1, min(200, page_size))
    return page_size, (page - 1) * page_size


def download(content: bytes, media_type: str, filename: str):
    from fastapi import Response

    return Response(content=content, media_type=media_type, headers={
        "Content-Disposition": f'attachment; filename="{filename}"', **NO_STORE})
