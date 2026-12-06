"""Private on-disk storage for CMS media under ``settings.storage_root``.

Stored names are random; the original filename is kept only in the database.
Files are served exclusively through the authorising ``/api/v1/media/{id}``
endpoint, never from a static directory.
"""

import hashlib
import os
import secrets
import shutil
from datetime import UTC, datetime
from pathlib import Path

from app.core.config import REPO_ROOT, settings

# Legacy Express locations, consulted read-only so files uploaded before the
# migration keep working.
LEGACY_ROOTS = (REPO_ROOT / "server" / "data" / "local-storage", REPO_ROOT / "server" / "member-platform-uploads")


def root() -> Path:
    return Path(settings.storage_root).resolve()


def incoming_path() -> Path:
    directory = root() / ".incoming"
    directory.mkdir(parents=True, exist_ok=True, mode=0o750)
    return directory / f"{secrets.token_hex(16)}.part"


def _contained(base: Path, key: str) -> Path | None:
    base = base.resolve()
    target = (base / key).resolve()
    try:
        relative = target.relative_to(base)
    except ValueError:
        return None
    if not relative.parts or relative.parts[0].startswith("."):
        return None
    return target


def resolve(storage_key: str) -> Path | None:
    for base in (root(), *LEGACY_ROOTS):
        target = _contained(base, storage_key)
        if target is not None and target.is_file():
            return target
    return None


def commit(source: Path | None, data: bytes | None, extension: str) -> tuple[str, str, int, str]:
    """Move a validated temp file (or write bytes) into its final random location.

    Returns ``(storage_key, stored_name, size, sha256)``.
    """
    month = datetime.now(UTC).strftime("%Y-%m")
    stored_name = f"{secrets.token_hex(16)}{extension}"
    directory = root() / "cms" / month
    directory.mkdir(parents=True, exist_ok=True, mode=0o750)
    final = directory / stored_name
    digest = hashlib.sha256()
    if data is not None:
        temporary = final.with_suffix(final.suffix + ".tmp")
        with temporary.open("xb") as handle:
            handle.write(data)
        os.chmod(temporary, 0o640)
        os.replace(temporary, final)
        digest.update(data)
        size = len(data)
    else:
        assert source is not None
        with source.open("rb") as handle:
            for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                digest.update(chunk)
        size = source.stat().st_size
        try:
            os.replace(source, final)
        except OSError:
            shutil.move(str(source), final)
        os.chmod(final, 0o640)
    return f"cms/{month}/{stored_name}", stored_name, size, digest.hexdigest()


def remove(storage_key: str) -> None:
    target = _contained(root(), storage_key)
    if target is not None and target.is_file():
        target.unlink()


def discard(path: Path | None) -> None:
    if path is not None:
        try:
            path.unlink()
        except FileNotFoundError:
            pass
