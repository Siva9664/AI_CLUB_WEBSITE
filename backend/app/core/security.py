import hashlib
import hmac
import secrets


def hash_session_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def new_session_token() -> str:
    return secrets.token_urlsafe(32)


def new_csrf_token() -> str:
    return secrets.token_urlsafe(32)


def csrf_matches(cookie_token: str, header_token: str) -> bool:
    return hmac.compare_digest(cookie_token.encode("utf-8"), header_token.encode("utf-8"))


def verify_node_scrypt(password: str, stored: str) -> bool:
    """Verify Node's `scrypt:<hex-salt>:<128-char-hex>` format and default cost."""
    try:
        algorithm, salt, expected_hex = stored.split(":", 2)
        if algorithm != "scrypt" or len(salt) != 32 or len(expected_hex) != 128:
            return False
        expected = bytes.fromhex(expected_hex)
        derived = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt.encode("utf-8"),
            n=2**14,
            r=8,
            p=1,
            dklen=64,
        )
        return hmac.compare_digest(derived, expected)
    except (ValueError, TypeError, MemoryError):
        return False


def hash_node_scrypt(password: str, salt: str | None = None) -> str:
    """Create the existing Node-compatible hash format; fixed salt is for tests only."""
    salt = salt or secrets.token_hex(16)
    if len(salt) != 32:
        raise ValueError("scrypt salt must be 16 bytes encoded as 32 hexadecimal characters")
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt.encode("utf-8"),
        n=2**14,
        r=8,
        p=1,
        dklen=64,
    )
    return f"scrypt:{salt}:{derived.hex()}"
