"""Durable file helpers: checksums, fsync, media archives, safe extraction."""

import hashlib
import os
import tarfile
from pathlib import Path


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def fsync_path(path: Path) -> None:
    flags = os.O_RDONLY
    handle = os.open(path, flags)
    try:
        os.fsync(handle)
    finally:
        os.close(handle)


def fsync_directory(path: Path) -> None:
    """Directory fsync is a no-op on Windows."""
    if os.name == "nt":
        return
    handle = os.open(path, os.O_RDONLY)
    try:
        os.fsync(handle)
    finally:
        os.close(handle)


def write_durably(path: Path, data: bytes) -> None:
    with path.open("wb") as handle:
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())


def media_files(root: Path) -> list[tuple[str, Path]]:
    """(storage key, path) for every regular file under ``root``, skipping dot-directories such as .incoming."""
    found: list[tuple[str, Path]] = []
    if not root.is_dir():
        return found
    for current, dirs, names in os.walk(root):
        dirs[:] = sorted(d for d in dirs if not d.startswith("."))
        for name in sorted(names):
            path = Path(current) / name
            if path.is_symlink() or not path.is_file():
                continue
            found.append((path.relative_to(root).as_posix(), path))
    return found


def write_media_archive(target: Path, entries: list[tuple[str, Path]]) -> None:
    with tarfile.open(target, "w:gz") as archive:
        for key, path in entries:
            archive.add(path, arcname=key, recursive=False)


def extract_media_archive(archive: Path, destination: Path) -> None:
    destination.mkdir(parents=True, exist_ok=True)
    with tarfile.open(archive, "r:gz") as handle:
        handle.extractall(destination, filter="data")  # noqa: S202 - "data" filter rejects unsafe members
