"""Single time source for the assessment engine.

All deadlines, access-code windows and timestamps come from ``now()`` so the
whole engine shares one clock (the API server's, NTP-synchronised in
production). Tests freeze or advance it with ``freeze``/``unfreeze``.
"""

from datetime import UTC, datetime

_frozen: datetime | None = None


def now() -> datetime:
    return _frozen if _frozen is not None else datetime.now(UTC)


def freeze(value: datetime) -> None:
    global _frozen
    if value.tzinfo is None:
        raise ValueError("Frozen time must be timezone-aware.")
    _frozen = value.astimezone(UTC)


def unfreeze() -> None:
    global _frozen
    _frozen = None
