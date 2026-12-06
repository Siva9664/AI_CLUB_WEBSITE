"""Administrator-triggered backup runs: one at a time, checkpoint advanced only after a sealed, successful run.

A run is started by ``start``; it holds a session-level advisory lock on its own connection for its whole
life, so only one backup runs across every API worker. A ``running`` row whose lock is no longer held (the
process died) is marked as interrupted the next time anyone starts a backup.

Order of a run: database (+ media) backup → seal (encrypt, checksum, fsync) → in one transaction mark the run
succeeded **and** advance the checkpoint → optional Google Sheets step. A Sheets failure is recorded on the
run but never fails the database backup, and never affects sign-in or examinations.
"""

import asyncio
import json
import logging
import shutil
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import psycopg

from app.services.backup import crypto, engine
from app.services.backup.config import backup_root
from app.services.backup.db import audit_sync, clean_error, connect
from app.services.backup.tracking import AFTER_CHECKPOINT, untracked_tables

logger = logging.getLogger(__name__)

RUN_LOCK = 742919201
RUNS_DIR = "runs"
_TASKS: set[asyncio.Task] = set()


class Busy(RuntimeError):
    """Another backup is running."""


def runs_root() -> Path:
    return backup_root() / RUNS_DIR


def _reap(conn: psycopg.Connection) -> None:
    """Called while holding RUN_LOCK: any row still marked running belongs to a process that died."""
    conn.execute("""UPDATE backup_runs SET status = 'failed', finished_at = NOW(), step = NULL,
                           error = COALESCE(error, 'Interrupted: the server stopped during the backup.')
                     WHERE status = 'running'""")


def _decide_kind(conn: psycopg.Connection, requested: str) -> tuple[str, str | None]:
    if requested == "full":
        return "full", None
    checkpoint = conn.execute("SELECT * FROM backup_checkpoint WHERE id = 1").fetchone()
    if not checkpoint or not checkpoint["last_successful_run_id"]:
        return "full", "No earlier successful backup exists, so a full backup was taken."
    last = conn.execute("SELECT * FROM backup_runs WHERE id = %s", (checkpoint["last_successful_run_id"],)).fetchone()
    base = conn.execute("SELECT * FROM backup_runs WHERE id = %s", (last["full_base_id"],)).fetchone() if last else None
    if not base or not base["file_path"] or not Path(base["file_path"]).is_dir():
        return "full", "The full backup this chain is based on is missing, so a full backup was taken."
    version = conn.execute("SELECT version_num FROM alembic_version LIMIT 1").fetchone()
    base_manifest = _manifest(Path(base["file_path"]))
    if base_manifest.get("alembic_version") != (version["version_num"] if version else None):
        return "full", "The database schema changed since the last full backup, so a full backup was taken."
    return "incremental", None


def _manifest(directory: Path) -> dict[str, Any]:
    try:
        return json.loads((directory / engine.MANIFEST).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _prepare(actor_id: str | None, requested: str, sync_sheets: bool, full_resync: bool, retry_of: str | None) -> tuple[str, psycopg.Connection]:
    lock_conn = connect()
    try:
        if not lock_conn.execute("SELECT pg_try_advisory_lock(%s) AS ok", (RUN_LOCK,)).fetchone()["ok"]:
            raise Busy("A backup is already running.")
        _reap(lock_conn)
        kind, note = _decide_kind(lock_conn, requested)
        row = lock_conn.execute(
            """INSERT INTO backup_runs (kind, requested_kind, requested_by, step, note, sync_sheets, full_resync, retry_of)
               VALUES (%s, %s, %s, 'queued', %s, %s, %s, %s) RETURNING id::text AS id""",
            (kind, requested, actor_id, note, sync_sheets, full_resync, retry_of),
        ).fetchone()
        audit_sync(
            lock_conn,
            actor_id,
            "backup.started",
            "backup_run",
            row["id"],
            {"requested": requested, "kind": kind, "sync_sheets": sync_sheets, "retry_of": retry_of},
        )
        return row["id"], lock_conn
    except BaseException:
        lock_conn.close()
        raise


def _backup(run_id: str) -> bool:
    """The database/media part of a run. True when the run succeeded (and the checkpoint advanced)."""
    conn = connect()
    dest: Path | None = None
    try:
        run = conn.execute("SELECT * FROM backup_runs WHERE id = %s", (run_id,)).fetchone()
        checkpoint = conn.execute("SELECT *, last_snapshot_xmin::text AS xmin_text FROM backup_checkpoint WHERE id = 1").fetchone()

        def progress(step: str) -> None:
            conn.execute("UPDATE backup_runs SET step = %s WHERE id = %s", (step, run_id))

        progress("preparing")
        recipient, fingerprint = crypto.prepare()
        stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S")
        dest = runs_root() / f"aiclub-{stamp}-{run['kind']}-{run_id[:8]}"
        if dest.exists():
            raise engine.BackupError("The backup directory already exists.")
        job = engine.Job(run_id=run_id, kind=run["kind"], dest=dest, recipient=recipient, fingerprint=fingerprint, progress=progress)
        if run["kind"] == "incremental":
            parent = conn.execute("SELECT * FROM backup_runs WHERE id = %s", (checkpoint["last_successful_run_id"],)).fetchone()
            job.parent_id = str(parent["id"])
            job.full_base_id = str(parent["full_base_id"])
            job.last_change_id = int(checkpoint["last_change_id"] or 0)
            job.last_xmin = checkpoint["xmin_text"] or "0"
            result = engine.take_incremental(job)
        else:
            job.full_base_id = run_id
            result = engine.take_full(job)
        with conn.transaction():
            conn.execute(
                """UPDATE backup_runs SET status = 'succeeded', finished_at = NOW(), step = NULL, parent_id = %s,
                          full_base_id = %s, change_from = %s, change_to = %s, snapshot_xmin = %s::xid8, counts = %s::jsonb,
                          file_path = %s, size_bytes = %s, sha256 = %s, encrypted = %s,
                          note = NULLIF(concat_ws(' ', note, %s::text), '')
                    WHERE id = %s AND status = 'running'""",
                (
                    result.parent_id,
                    result.full_base_id,
                    result.change_from,
                    result.change_to,
                    result.snapshot_xmin,
                    json.dumps(result.counts),
                    str(dest),
                    result.size_bytes,
                    result.manifest_sha256,
                    result.encrypted,
                    " ".join(result.warnings) or None,
                    run_id,
                ),
            )
            conn.execute(
                """UPDATE backup_checkpoint SET last_successful_run_id = %s, last_change_id = %s,
                          last_snapshot_xmin = %s::xid8, last_success_at = NOW() WHERE id = 1""",
                (run_id, result.change_to, result.snapshot_xmin),
            )
            # Entries at or below the new checkpoint that committed before its snapshot are never read again.
            conn.execute("DELETE FROM backup_change_log WHERE id <= %s AND txid < %s::xid8", (result.change_to, result.snapshot_xmin))
        audit_sync(
            conn,
            run["requested_by"],
            "backup.succeeded",
            "backup_run",
            run_id,
            {"kind": result.kind, "totals": result.counts.get("totals"), "encrypted": result.encrypted},
        )
        return True
    except Exception as error:  # noqa: BLE001 - every failure is recorded on the run
        known = (engine.BackupError, crypto.CryptoError, OSError, psycopg.Error)
        message = clean_error(error) if isinstance(error, known) else f"{type(error).__name__}: the backup failed."
        if not isinstance(error, known):
            logger.exception("backup_run_failed")
        if dest is not None:
            shutil.rmtree(dest, ignore_errors=True)
        try:
            conn.execute(
                """UPDATE backup_runs SET status = 'failed', finished_at = NOW(), step = NULL, error = %s
                             WHERE id = %s""",
                (message, run_id),
            )
            audit_sync(conn, None, "backup.failed", "backup_run", run_id, {"error": message}, status="failure")
        except psycopg.Error:
            logger.exception("backup_failure_record_failed")
        return False
    finally:
        conn.close()


async def sheets_step(run_id: str) -> None:
    """Synchronise Google Sheets for a run and record the outcome on it. Never raises."""
    from app.core.database import SessionFactory, execute, one
    from app.services.sheets import service as sheets
    from app.services.sheets.config import get_config, is_ready

    async def record(status: str, error: str | None = None, sheets_run_id: str | None = None) -> None:
        async with SessionFactory() as db:
            await execute(
                db,
                """UPDATE backup_runs SET sheets_status = :s, sheets_error = :e,
                                        sheets_run_id = COALESCE(:r, sheets_run_id) WHERE id = :id""",
                {"s": status, "e": error, "r": sheets_run_id, "id": run_id},
            )
            await db.commit()

    try:
        if not is_ready(get_config()):
            await record("skipped", "Google Sheets is disabled or not configured.")
            return
        async with SessionFactory() as db:
            run = await one(db, "SELECT full_resync FROM backup_runs WHERE id = :id", {"id": run_id})
        handle = await sheets.begin_run("reconcile" if run and run["full_resync"] else "incremental")
        if handle is None:
            await record("failed", "Another Sheets synchronisation was running; retry this step.")
            return
        await record("running", None, handle.run_id)
        async with SessionFactory() as db:
            await execute(db, "UPDATE sheets_sync_runs SET backup_run_id = :b WHERE id = :id", {"b": run_id, "id": handle.run_id})
            await db.commit()
        await sheets.execute_run(handle)
        async with SessionFactory() as db:
            outcome = await one(db, "SELECT status, error FROM sheets_sync_runs WHERE id = :id", {"id": handle.run_id})
        await record(outcome["status"] if outcome else "failed", outcome["error"] if outcome else "No result recorded.")
    except Exception:  # noqa: BLE001 - Sheets problems never fail the backup
        logger.exception("backup_sheets_step_failed")
        try:
            await record("failed", "The Sheets step failed unexpectedly; see the server log.")
        except Exception:  # noqa: BLE001
            logger.exception("backup_sheets_record_failed")


async def _execute(run_id: str, lock_conn: psycopg.Connection, sync_sheets: bool) -> None:
    try:
        succeeded = await asyncio.to_thread(_backup, run_id)
        if succeeded and sync_sheets:
            await sheets_step(run_id)
    finally:
        await asyncio.to_thread(lock_conn.close)


def _spawn(coro) -> None:
    task = asyncio.create_task(coro)
    _TASKS.add(task)
    task.add_done_callback(_TASKS.discard)


async def start(actor_id: str | None, requested: str, sync_sheets: bool = True, full_resync: bool = False, retry_of: str | None = None) -> str:
    """Create a run and start it in the background. Raises Busy when a backup is already running."""
    run_id, lock_conn = await asyncio.to_thread(_prepare, actor_id, requested, sync_sheets, full_resync, retry_of)
    _spawn(_execute(run_id, lock_conn, sync_sheets))
    return run_id


async def retry_sheets(run_id: str) -> None:
    """Re-run only the Sheets step of a backup (its outbox entries are still pending after a failure)."""
    _spawn(sheets_step(run_id))


async def wait_idle() -> None:
    """Tests: wait for every background run started in this process."""
    while _TASKS:
        await asyncio.gather(*list(_TASKS), return_exceptions=True)


# ---------------------------------------------------------------- status for the dashboard

PENDING_SQL = f"""
WITH per_record AS (
  SELECT table_name, record_key, (array_agg(op ORDER BY id))[1] AS first_op, (array_agg(op ORDER BY id DESC))[1] AS last_op
    FROM backup_change_log WHERE {AFTER_CHECKPOINT}
   GROUP BY table_name, record_key
)
SELECT table_name,
       count(*) FILTER (WHERE first_op = 'I' AND last_op <> 'D') AS new,
       count(*) FILTER (WHERE first_op <> 'I' AND last_op NOT IN ('D', 'T')) AS modified,
       count(*) FILTER (WHERE first_op <> 'I' AND last_op = 'D') AS deleted,
       count(*) FILTER (WHERE last_op = 'T') AS truncated
  FROM per_record GROUP BY table_name ORDER BY table_name
"""


def pending_changes() -> dict[str, Any]:
    """New/modified/deleted records since the last successful backup, per table, plus tracking gaps."""
    with connect() as conn:
        checkpoint = conn.execute("SELECT *, last_snapshot_xmin::text AS xmin_text FROM backup_checkpoint WHERE id = 1").fetchone()
        has_base = bool(checkpoint and checkpoint["last_successful_run_id"])
        tables: dict[str, dict[str, int]] = {}
        if has_base:
            params = {"last_id": int(checkpoint["last_change_id"] or 0), "last_xmin": checkpoint["xmin_text"] or "0"}
            for row in conn.execute(PENDING_SQL, params).fetchall():
                counts = {k: int(row[k]) for k in ("new", "modified", "deleted", "truncated")}
                if any(counts.values()):
                    tables[row["table_name"]] = counts
        totals = {k: sum(t[k] for t in tables.values()) for k in ("new", "modified", "deleted", "truncated")}
        return {"since_last_backup": has_base, "totals": totals, "tables": tables, "tracking_gaps": untracked_tables(conn)}


__all__ = ["Busy", "pending_changes", "retry_sheets", "runs_root", "sheets_step", "start", "wait_idle"]
