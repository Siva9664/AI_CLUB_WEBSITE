"""Password hashing compatible with the existing Node ``scrypt:<salt>:<hex>`` format.

scrypt is CPU bound, so it runs in a worker thread to keep the event loop free.
"""

import asyncio
import re
import secrets
import string
from functools import lru_cache

from app.core.security import hash_node_scrypt, verify_node_scrypt

MIN_LENGTH = 12
MAX_LENGTH = 128


async def hash_password(password: str) -> str:
    return await asyncio.to_thread(hash_node_scrypt, password)


async def verify_password(password: str, stored: str | None) -> bool:
    return await asyncio.to_thread(verify_node_scrypt, password, stored or _dummy_hash())


@lru_cache(maxsize=1)
def _dummy_hash() -> str:
    return hash_node_scrypt(secrets.token_urlsafe(24))


def password_problems(password: str, identifiers: list[str] | None = None) -> list[str]:
    problems: list[str] = []
    if len(password) < MIN_LENGTH:
        problems.append(f"Use at least {MIN_LENGTH} characters.")
    if len(password) > MAX_LENGTH:
        problems.append(f"Use at most {MAX_LENGTH} characters.")
    classes = sum(bool(re.search(pattern, password)) for pattern in (r"[a-z]", r"[A-Z]", r"\d", r"[^A-Za-z0-9]"))
    if classes < 3:
        problems.append("Mix at least three of: lowercase, uppercase, digits and symbols.")
    lowered = password.lower()
    for identifier in identifiers or []:
        if identifier and len(identifier) >= 4 and identifier.lower() in lowered:
            problems.append("Do not include your name, email or member ID.")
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
