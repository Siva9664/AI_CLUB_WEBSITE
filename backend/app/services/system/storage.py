"""Private file storage under ``settings.storage_root``.

Files are written atomically (temp file + rename) with owner/group-only
permissions and are only ever served through authorising API handlers.
Storage keys are relative paths; every resolution is checked to stay inside
the storage root.
"""

import asyncio
import os
import uuid
from datetime import UTC, datetime
from pathlib import Path

from app.core.config import settings


class StorageError(Exception):
    pass


def root() -> Path:
    return Path(settings.storage_root).resolve()


def resolve(storage_key: str) -> Path:
    base = root()
    target = (base / storage_key).resolve()
    if target == base or base not in target.parents:
        raise StorageError("Invalid storage key.")
    return target


def _write(storage_key: str, data: bytes) -> None:
    target = resolve(storage_key)
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o750)
    temp = target.with_name(target.name + ".tmp")
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o640)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp, target)
    except BaseException:
        temp.unlink(missing_ok=True)
        raise


async def save(prefix: str, data: bytes, extension: str) -> str:
    """Store bytes under ``<prefix>/<YYYY-MM>/<uuid><extension>`` and return the key."""
    month = datetime.now(UTC).strftime("%Y-%m")
    key = f"{prefix}/{month}/{uuid.uuid4()}{extension}"
    await asyncio.to_thread(_write, key, data)
    return key


async def read(storage_key: str) -> bytes | None:
    try:
        path = resolve(storage_key)
    except StorageError:
        return None
    try:
        return await asyncio.to_thread(path.read_bytes)
    except FileNotFoundError:
        return None


async def remove(storage_key: str | None) -> None:
    if not storage_key:
        return
    try:
        path = resolve(storage_key)
    except StorageError:
        return
    await asyncio.to_thread(path.unlink, True)
