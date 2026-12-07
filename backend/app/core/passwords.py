"""Password hashing compatible with the existing Node ``scrypt:<salt>:<hex>`` format.

scrypt is CPU bound, so it runs in a worker thread to keep the event loop free. Each
derivation also needs about 16 MB of memory, so the number running at once per process is
bounded (PASSWORD_HASH_CONCURRENCY, default half the CPUs): a login storm at the start of an
examination queues briefly instead of exhausting memory and CPU.
"""

import asyncio
import os
import re
import secrets
import string
from functools import lru_cache
from pathlib import Path

from app.core.security import hash_node_scrypt, verify_node_scrypt

MIN_LENGTH = 8
MAX_LENGTH = 128


def _concurrency() -> int:
    configured = os.environ.get("PASSWORD_HASH_CONCURRENCY", "").strip()
    if configured.isdigit() and int(configured) > 0:
        return int(configured)
    return max(2, (os.cpu_count() or 4) // 2)


_slots: asyncio.Semaphore | None = None


def _semaphore() -> asyncio.Semaphore:
    global _slots  # noqa: PLW0603 - one limiter per process, created on first use inside the running loop
    if _slots is None:
        _slots = asyncio.Semaphore(_concurrency())
    return _slots


async def hash_password(password: str) -> str:
    async with _semaphore():
        return await asyncio.to_thread(hash_node_scrypt, password)


async def verify_password(password: str, stored: str | None) -> bool:
    async with _semaphore():
        return await asyncio.to_thread(verify_node_scrypt, password, stored or _dummy_hash())


@lru_cache(maxsize=1)
def _dummy_hash() -> str:
    return hash_node_scrypt(secrets.token_urlsafe(24))


# The 10,000 most common passwords of 8 to 128 characters, lower-cased, from the SecLists
# "xato-net-10-million-passwords-100000" list (MIT licence). Bundled; no network access.
COMMON_PASSWORDS_FILE = Path(__file__).with_name("common_passwords.txt")
IDENTIFIER_MIN_CONTAINED = 4


@lru_cache(maxsize=1)
def common_passwords() -> frozenset[str]:
    return frozenset(line for line in COMMON_PASSWORDS_FILE.read_text(encoding="ascii").splitlines() if line)


def _compact(value: str) -> str:
    return re.sub(r"[^0-9a-z]", "", value.lower())


def account_identifiers(account: dict) -> list[str]:
    """Member ID, roll numbers, the name and the part of the email before the @."""
    email = (account.get("email") or "").split("@")[0]
    keys = ("member_id", "roll_number", "academic_roll_number", "name")
    return [str(account.get(key) or "") for key in keys] + [email]


def _identifier_forms(identifier: str) -> set[str]:
    lowered = identifier.strip().lower()
    forms = {lowered, _compact(lowered)}
    forms.update(part for part in re.split(r"[^0-9a-z]+", lowered) if len(part) >= IDENTIFIER_MIN_CONTAINED)
    return {form for form in forms if form}


def password_problems(password: str, identifiers: list[str] | None = None) -> list[str]:
    """At least MIN_LENGTH characters, not a common password, and not equal to or containing an account identifier.

    Identifiers are compared without case, also with punctuation and spaces removed ("ROOT-1" matches
    "root1pass"), and each word of four or more characters of a name or identifier counts on its own.
    """
    problems: list[str] = []
    if len(password) < MIN_LENGTH:
        problems.append(f"Use at least {MIN_LENGTH} characters.")
    if len(password) > MAX_LENGTH:
        problems.append(f"Use at most {MAX_LENGTH} characters.")
    lowered = password.lower()
    if lowered in common_passwords() or _compact(lowered) in common_passwords():
        problems.append("This password is too common. Choose one that is harder to guess.")
    candidates = {lowered, _compact(lowered)}
    for identifier in identifiers or []:
        forms = _identifier_forms(identifier or "")
        if any(form == candidate or (len(form) >= IDENTIFIER_MIN_CONTAINED and form in candidate) for form in forms for candidate in candidates):
            problems.append("Do not use your member ID, roll number, email name or name in the password.")
            break
    return problems


def temporary_password() -> str:
    """Readable 16-character temporary password that satisfies the policy."""
    alphabet = string.ascii_letters + string.digits
    while True:
        core = "".join(secrets.choice(alphabet) for _ in range(14))
        candidate = core + secrets.choice("@#%+=") + secrets.choice(string.digits)
        if not password_problems(candidate):
            return candidate
