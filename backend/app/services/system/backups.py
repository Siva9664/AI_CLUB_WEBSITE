"""Backups via the operator scripts.

- create: ``scripts/backup.sh --label <label>`` (pg_dump + media archive + manifest)
- verify: ``scripts/restore.sh --isolated <dir>`` (restore into a scratch
  database, compare row counts with the manifest, drop it)

The primary database is never restored from the API: only ``--isolated`` is
ever passed. The scripts receive the API's own DATABASE_URL, STORAGE_ROOT and
BACKUP_DIRECTORY explicitly so API and scripts agree on locations. Runs are
recorded in ``job_runs`` (``backup.create`` / ``backup.verify``).
"""

import asyncio
import json
import os
import re
import uuid
from pathlib import Path

from app.core.config import REPO_ROOT, settings
from app.core.database import SessionFactory, as_json, execute, one
from app.services.system.common import fail, iso

SCRIPTS = REPO_ROOT / "scripts"
NAME_RE = re.compile(r"^aiclub-\d{8}-\d{6}-[a-z0-9-]{1,40}$")
ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")
CREDENTIALS_RE = re.compile(r"://[^@/\s]*@")
TIMEOUT_SECONDS = 30 * 60
_tasks: set[asyncio.Task] = set()


def backup_root() -> Path:
    configured = os.environ.get("BACKUP_DIRECTORY")
    if configured:
        path = Path(configured)
        return path if path.is_absolute() else REPO_ROOT / path
    if settings.app_env == "production":
        return Path(os.environ.get("AICLUB_APP_ROOT", "/srv/ai-club")) / "backups"
    return Path.home() / "aiclub-backups"


DUMP_FILES = ("db.dump", "db.dump.gpg")
BLOCKED_EXIT = 3  # restore.sh: encrypted backup, decryption key not available


def _has_dump(path: Path) -> bool:
    return any((path / name).is_file() for name in DUMP_FILES)


def resolve(name: str) -> Path:
    if not NAME_RE.match(name or ""):
        raise fail(404, "Backup not found.", "NOT_FOUND")
    path = (backup_root() / name).resolve()
    if path.parent != backup_root().resolve() or not _has_dump(path):
        raise fail(404, "Backup not found.", "NOT_FOUND")
    return path


def _describe(path: Path) -> dict:
    manifest = {}
    try:
        manifest = json.loads((path / "manifest.json").read_text())
    except (OSError, ValueError):
        manifest = {}
    files = {item.name: item.stat().st_size for item in path.iterdir() if item.is_file()}
    return {"name": path.name, "created_at": manifest.get("created_at"), "label": manifest.get("label"),
            "alembic_version": manifest.get("alembic_version"), "code": manifest.get("code"),
            "has_media": "media.tar.gz" in files or "media.tar.gz.gpg" in files, "has_checksums": "SHA256SUMS" in files,
            "complete": "manifest.json" in files, "encrypted": "db.dump.gpg" in files,
            "size_bytes": sum(files.values()), "files": sorted(files)}


def list_backups() -> list[dict]:
    root = backup_root()
    if not root.is_dir():
        return []
    found = [path for path in root.iterdir() if path.is_dir() and NAME_RE.match(path.name) and _has_dump(path)]
    return [_describe(path) for path in sorted(found, key=lambda item: item.name, reverse=True)]


def _clean_output(text: str) -> str:
    return CREDENTIALS_RE.sub("://***@", ANSI_RE.sub("", text))[-4000:]


def _script_env() -> dict:
    env = dict(os.environ)
    env.update({"DATABASE_URL": settings.libpq_database_url, "BACKUP_DIRECTORY": str(backup_root()),
                "STORAGE_ROOT": str(Path(settings.storage_root).resolve()), "ASSUME_YES": "0", "DRY_RUN": "0"})
    return env


async def _run(run_id: str, args: list[str]) -> None:
    status, detail = "failed", {}
    try:
        process = await asyncio.create_subprocess_exec(*args, cwd=str(REPO_ROOT), env=_script_env(), stdin=asyncio.subprocess.DEVNULL,
                                                       stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
        try:
            output, _ = await asyncio.wait_for(process.communicate(), timeout=TIMEOUT_SECONDS)
        except TimeoutError:
            process.kill()
            output, _ = await process.communicate()
            detail = {"error": "Timed out", "output": _clean_output(output.decode(errors="replace"))}
        else:
            text = output.decode(errors="replace")
            status = "succeeded" if process.returncode == 0 else "failed"
            detail = {"exit_code": process.returncode, "output": _clean_output(text)}
            if process.returncode == BLOCKED_EXIT and args[1].endswith("restore.sh"):
                # Encrypted backup without the private key: integrity verified, restore test not run.
                status = "skipped"
                detail["blocked"] = True
                detail["error"] = "Restore test blocked: the backup is encrypted and the decryption key is not configured."
            lines = [line.strip() for line in ANSI_RE.sub("", text).splitlines() if line.strip()]
            if status == "succeeded" and args[1].endswith("backup.sh") and lines:
                detail["backup"] = Path(lines[-1]).name
            if status == "failed":
                detail["error"] = lines[-1][:500] if lines else f"Exited with {process.returncode}"
    except Exception as error:  # noqa: BLE001 - recorded on the run
        detail = {"error": str(error)[:500]}
    async with SessionFactory() as db:
        await execute(db, "UPDATE job_runs SET status = :status, finished_at = NOW(), detail = CAST(:detail AS jsonb) WHERE id = :id",
                      {"status": status, "detail": as_json(detail), "id": run_id})
        await db.commit()


async def start(db, job_key: str, args: list[str], subject: dict) -> str:
    if await one(db, "SELECT 1 FROM job_runs WHERE job_key = :key AND status = 'running' AND started_at > NOW() - INTERVAL '30 minutes'",
                 {"key": job_key}):
        raise fail(409, "A run of this kind is already in progress.", "ALREADY_RUNNING")
    run_id = str(uuid.uuid4())
    await execute(db, """INSERT INTO job_runs (id, job_key, owner, detail) VALUES (:id, :key, 'api', CAST(:detail AS jsonb))""",
                  {"id": run_id, "key": job_key, "detail": as_json(subject)})
    await db.commit()
    task = asyncio.create_task(_run(run_id, args))
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)
    return run_id


async def create(db, label: str) -> str:
    return await start(db, "backup.create", ["bash", str(SCRIPTS / "backup.sh"), "--label", label], {"label": label})


async def verify(db, name: str) -> str:
    path = resolve(name)
    return await start(db, "backup.verify", ["bash", str(SCRIPTS / "restore.sh"), "--isolated", str(path)], {"backup": name})


async def get_run(db, run_id: str) -> dict:
    row = await one(db, "SELECT * FROM job_runs WHERE id = :id AND job_key IN ('backup.create', 'backup.verify')", {"id": run_id})
    if not row:
        raise fail(404, "Run not found.", "NOT_FOUND")
    return run_dto(row)


def run_dto(row: dict) -> dict:
    return {"id": row["id"], "kind": row["job_key"], "status": row["status"], "started_at": iso(row["started_at"]),
            "finished_at": iso(row["finished_at"]), "detail": row["detail"] or {}}
