"""Rotating six-digit access codes.

code(window) = HMAC-SHA256(per-assessment secret, window) truncated to six
digits, where window = floor(unix_time / 60). Codes are derived on demand and
never stored or logged. A start request is accepted with the code of the
current window, or with the code of the immediately previous window during
the first ``GRACE_SECONDS`` of a new window (so a code read just before the
rotation still works while the student types it).
"""

import hashlib
import hmac
import secrets
from datetime import datetime

WINDOW_SECONDS = 60
GRACE_SECONDS = 10


def new_secret() -> str:
    return secrets.token_hex(32)


def window_of(moment: datetime) -> int:
    return int(moment.timestamp()) // WINDOW_SECONDS


def code_for(secret: str, window: int) -> str:
    digest = hmac.new(bytes.fromhex(secret), f"assessment-access:{window}".encode(), hashlib.sha256).digest()
    # RFC 4226 dynamic truncation.
    offset = digest[-1] & 0x0F
    value = int.from_bytes(digest[offset : offset + 4], "big") & 0x7FFFFFFF
    return f"{value % 1_000_000:06d}"


def current(secret: str, moment: datetime) -> dict:
    window = window_of(moment)
    elapsed = moment.timestamp() - window * WINDOW_SECONDS
    return {
        "code": code_for(secret, window),
        "window": window,
        "expires_in": max(0, int(WINDOW_SECONDS - elapsed + 0.999)),
        "window_seconds": WINDOW_SECONDS,
        "grace_seconds": GRACE_SECONDS,
    }


def verify(secret: str, submitted: str, moment: datetime) -> int | None:
    """Return the matched window, or None. Constant-time comparisons."""
    candidate = (submitted or "").strip()
    if len(candidate) != 6 or not candidate.isdigit():
        return None
    window = window_of(moment)
    matched = None
    if hmac.compare_digest(code_for(secret, window), candidate):
        matched = window
    elapsed = moment.timestamp() - window * WINDOW_SECONDS
    if elapsed < GRACE_SECONDS and hmac.compare_digest(code_for(secret, window - 1), candidate) and matched is None:
        matched = window - 1
    return matched
