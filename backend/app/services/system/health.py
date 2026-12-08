"""System health report: database, migrations, storage, backups, jobs and email queue."""

import asyncio
import os
import platform
import shutil
import time
from pathlib import Path

from app.core.config import settings
from app.core.database import Executor, one, scalar
from app.core.schema import alembic_head as _alembic_head
from app.services.backup.config import backup_root
from app.services.system.dashboard import email_counts, latest_jobs

WALK_LIMIT = 200_000


def _directory_report(path: Path) -> dict:
    report: dict = {"path": str(path), "exists": path.is_dir()}
    if not report["exists"]:
        return report
    usage = shutil.disk_usage(path)
    total_bytes = files = 0
    truncated = False
    for root, _, names in os.walk(path):
        for name in names:
            files += 1
            if files > WALK_LIMIT:
                truncated = True
                break
            try:
                total_bytes += (Path(root) / name).lstat().st_size
            except OSError:
                continue
        if truncated:
            break
    report.update(
        {
            "size_bytes": total_bytes,
            "file_count": min(files, WALK_LIMIT),
            "size_truncated": truncated,
            "filesystem_total_bytes": usage.total,
            "filesystem_free_bytes": usage.free,
            "filesystem_used_percent": round(usage.used / usage.total * 100, 1) if usage.total else None,
        }
    )
    return report


async def report(db: Executor, app_version: str) -> dict:
    samples = []
    for _ in range(3):
        started = time.perf_counter()
        await scalar(db, "SELECT 1")
        samples.append((time.perf_counter() - started) * 1000)
    server = await one(db, "SELECT current_setting('server_version') AS version, pg_database_size(current_database()) AS size")
    has_alembic = await scalar(db, "SELECT to_regclass('public.alembic_version') IS NOT NULL")
    alembic = await one(db, "SELECT version_num FROM alembic_version LIMIT 1") if has_alembic else None
    legacy = (
        await one(db, "SELECT count(*)::int AS applied, max(version) AS latest FROM schema_migrations")
        if await scalar(db, "SELECT to_regclass('public.schema_migrations') IS NOT NULL")
        else None
    )
    head = await asyncio.to_thread(_alembic_head)
    storage_report, backup_report = await asyncio.gather(
        asyncio.to_thread(_directory_report, Path(settings.storage_root)), asyncio.to_thread(_directory_report, backup_root())
    )
    jobs = await latest_jobs(db)
    latest_backup = await one(
        db,
        """SELECT id::text AS id, kind, finished_at AS created_at, encrypted, verify_status
                                        FROM backup_runs WHERE status = 'succeeded' ORDER BY finished_at DESC LIMIT 1""",
    )
    queue = await email_counts(db)
    current = alembic["version_num"] if alembic else None
    checks = {
        "database": "ok",
        "migrations": "ok" if head and current == head else ("unknown" if not head else "pending"),
        "storage": "ok" if storage_report["exists"] else "missing",
        "jobs": "ok" if not any(job["last_status"] == "failed" for job in jobs) else "failing",
        "email": "ok" if queue["failed"] == 0 else "failures",
    }
    return {
        "status": "ok" if all(value == "ok" for value in checks.values()) else "degraded",
        "checks": checks,
        "app": {"version": app_version, "environment": settings.app_env, "python": platform.python_version()},
        "database": {"latency_ms": round(sorted(samples)[1], 2), "server_version": server["version"], "size_bytes": server["size"]},
        "migrations": {
            "alembic_version": current,
            "alembic_head": head,
            "up_to_date": bool(head) and current == head,
            "legacy_applied": legacy["applied"] if legacy else 0,
            "legacy_latest": legacy["latest"] if legacy else None,
        },
        "storage": storage_report,
        "backups": {**backup_report, "latest": latest_backup},
        "jobs": jobs,
        "email": queue,
    }
