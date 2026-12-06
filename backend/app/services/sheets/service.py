"""Sync engine. Failures are recorded on the run row and never propagate to callers."""

import logging
import uuid
from dataclasses import dataclass
from typing import Any

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from app.core.database import SessionFactory, engine, execute, one, rows, scalar
from app.services.sheets import export
from app.services.sheets.client import SheetsClient, SheetsError, TokenProvider, service_account_token_provider
from app.services.sheets.config import SheetsSettings, get_config, is_ready, missing_items

logger = logging.getLogger("ai_club.sheets")
SYNC_LOCK = 742919101
BATCH = 500
DRAIN_LIMIT = 2000
KINDS = ("incremental", "reconcile", "manual")

# Test seams: replace the HTTP transport, token provider and backoff sleep.
HOOKS: dict[str, Any] = {"transport": None, "token": None, "sleep": None}


@dataclass
class RunHandle:
    run_id: str
    kind: str
    conn: AsyncConnection


def _client(cfg: SheetsSettings) -> SheetsClient:
    token: TokenProvider = HOOKS["token"] or service_account_token_provider(cfg.service_account_file or "", HOOKS["transport"])
    extra = {"sleep": HOOKS["sleep"]} if HOOKS["sleep"] else {}
    return SheetsClient(cfg.spreadsheet_id or "", token, HOOKS["transport"], **extra)


async def begin_run(kind: str) -> RunHandle | None:
    """Take the cross-process lock and register the run; None when another run holds it."""
    conn = await engine.connect()
    try:
        acquired = (await conn.execute(text("SELECT pg_try_advisory_lock(:k)"), {"k": SYNC_LOCK})).scalar()
        await conn.commit()
        if not acquired:
            await conn.close()
            return None
        run_id = str(uuid.uuid4())
        async with SessionFactory() as db:
            await execute(db, "INSERT INTO sheets_sync_runs (id, kind) VALUES (:id, :kind)", {"id": run_id, "kind": kind})
            await db.commit()
        return RunHandle(run_id, kind, conn)
    except Exception:
        await conn.close()
        raise


async def _release(handle: RunHandle) -> None:
    try:
        await handle.conn.execute(text("SELECT pg_advisory_unlock(:k)"), {"k": SYNC_LOCK})
        await handle.conn.commit()
    finally:
        await handle.conn.close()


async def _finish(run_id: str, status: str, upserted: int, removed: int, error: str | None, truncated: bool) -> None:
    async with SessionFactory() as db:
        await execute(db, """UPDATE sheets_sync_runs SET status = :status, finished_at = NOW(), rows_upserted = :u,
                             rows_removed = :r, error = :e, truncated = :t WHERE id = :id""",
                      {"status": status, "u": upserted, "r": removed, "e": error, "t": truncated, "id": run_id})
        await db.commit()


async def _record_failure(ids: list[int], exc: Exception) -> None:
    """Leave the outbox rows pending and note the failure; never raises."""
    message = str(exc)[:500] if isinstance(exc, SheetsError) else f"{type(exc).__name__}: sync failed"
    try:
        async with SessionFactory() as db:
            await execute(db, """UPDATE sheets_sync_outbox SET attempts = attempts + 1, last_error = :e
                                 WHERE id = ANY(:ids) AND processed_at IS NULL""", {"e": message, "ids": ids})
            await db.commit()
    except Exception:  # noqa: BLE001
        logger.exception("sheets_outbox_failure_record_failed")


async def _has_tracking() -> bool:
    async with SessionFactory() as db:
        return bool(await scalar(db, "SELECT EXISTS (SELECT 1 FROM sheets_sync_rows)"))


async def _drain(client: SheetsClient, cfg: SheetsSettings) -> tuple[int, int, bool]:
    """Push only the users named by unprocessed outbox rows.

    The outbox rows stay locked (SKIP LOCKED) for the whole attempt and are marked processed in the same
    transaction as the tracking update. A failure rolls everything back and leaves the rows pending.
    """
    ids: list[int] = []
    try:
        async with SessionFactory() as db:
            pending = await rows(db, """SELECT id, user_id FROM sheets_sync_outbox WHERE processed_at IS NULL
                                        ORDER BY id LIMIT :l FOR UPDATE SKIP LOCKED""", {"l": DRAIN_LIMIT})
            if not pending:
                return 0, 0, False
            ids = [r["id"] for r in pending]
            user_ids = list(dict.fromkeys(r["user_id"] for r in pending))
            current, truncated = await export.load_export(db, user_ids)
            tracked = {r["user_id"]: r for r in await rows(db, "SELECT user_id, row_hash, row_number FROM sheets_sync_rows")}
            next_row = max((r["row_number"] for r in tracked.values()), default=1) + 1
            blank = ["" for _ in export.COLUMNS]
            writes: list[tuple[str, int, str, list[str]]] = []
            gone: list[tuple[str, int]] = []
            for user_id in user_ids:
                values, known = current.get(user_id), tracked.get(user_id)
                if values is None:
                    if known:
                        gone.append((user_id, known["row_number"]))
                    continue
                digest = export.row_hash(values)
                if known and known["row_hash"] == digest:
                    continue
                if known:
                    number = known["row_number"]
                else:
                    number, next_row = next_row, next_row + 1
                writes.append((user_id, number, digest, values))
            for start in range(0, len(writes), BATCH):
                chunk = writes[start:start + BATCH]
                await client.write_rows(cfg.worksheet, [(n, v) for _, n, _, v in chunk])
                await execute(db, """INSERT INTO sheets_sync_rows (user_id, member_id, row_hash, row_number, synced_at)
                                     VALUES (:u, :m, :h, :n, NOW())
                                     ON CONFLICT (user_id) DO UPDATE SET member_id = EXCLUDED.member_id,
                                       row_hash = EXCLUDED.row_hash, row_number = EXCLUDED.row_number, synced_at = NOW()""",
                              [{"u": u, "m": v[export.COLUMNS.index("member_id")], "h": h, "n": n} for u, n, h, v in chunk])
            for start in range(0, len(gone), BATCH):
                chunk = gone[start:start + BATCH]
                await client.write_rows(cfg.worksheet, [(n, blank) for _, n in chunk])
                await execute(db, "DELETE FROM sheets_sync_rows WHERE user_id = ANY(:ids)", {"ids": [u for u, _ in chunk]})
            await execute(db, "UPDATE sheets_sync_outbox SET processed_at = NOW(), last_error = NULL WHERE id = ANY(:ids)", {"ids": ids})
            await db.commit()
            return len(writes), len(gone), truncated
    except Exception as exc:
        if ids:
            await _record_failure(ids, exc)
        raise


async def _snapshot() -> tuple[dict[str, list[str]], bool, list[int]]:
    """The export and the pending outbox ids as of one consistent snapshot."""
    async with SessionFactory() as db:
        await db.connection(execution_options={"isolation_level": "REPEATABLE READ"})
        ids = [r["id"] for r in await rows(db, "SELECT id FROM sheets_sync_outbox WHERE processed_at IS NULL")]
        current, truncated = await export.load_export(db)
    return current, truncated, ids


async def _reconcile(client: SheetsClient, cfg: SheetsSettings, current: dict[str, list[str]], ids: list[int]) -> tuple[int, int]:
    try:
        async with SessionFactory() as db:
            previous = {r["user_id"] for r in await rows(db, "SELECT user_id FROM sheets_sync_rows")}
        ordered = list(current)
        await client.clear(cfg.worksheet)
        await client.write(cfg.worksheet, 1, [export.COLUMNS])
        for start in range(0, len(ordered), BATCH):
            chunk = ordered[start:start + BATCH]
            await client.write(cfg.worksheet, start + 2, [current[u] for u in chunk])
        member_index = export.COLUMNS.index("member_id")
        async with SessionFactory() as db:
            await execute(db, "DELETE FROM sheets_sync_rows")
            if ordered:
                await execute(db, """INSERT INTO sheets_sync_rows (user_id, member_id, row_hash, row_number, synced_at)
                                     VALUES (:u, :m, :h, :n, NOW())""",
                              [{"u": u, "m": current[u][member_index], "h": export.row_hash(current[u]), "n": i + 2}
                               for i, u in enumerate(ordered)])
            await execute(db, "UPDATE sheets_sync_outbox SET processed_at = NOW(), last_error = NULL WHERE id = ANY(:ids)", {"ids": ids})
            await execute(db, "DELETE FROM sheets_sync_outbox WHERE processed_at < NOW() - INTERVAL '7 days'")
            await db.commit()
        return len(ordered), len(previous - set(current))
    except Exception as exc:
        if ids:
            await _record_failure(ids, exc)
        raise


async def execute_run(handle: RunHandle) -> None:
    """Perform the run holding ``handle``; never raises."""
    status, upserted, removed, error, truncated = "succeeded", 0, 0, None, False
    try:
        cfg = get_config()
        if not is_ready(cfg):
            raise SheetsError("Sheets sync is not configured")
        client = _client(cfg)
        if handle.kind == "incremental" and await _has_tracking():
            upserted, removed, truncated = await _drain(client, cfg)
        else:  # first run, reconcile or manual: rebuild from the database
            current, truncated, ids = await _snapshot()
            upserted, removed = await _reconcile(client, cfg, current, ids)
    except SheetsError as exc:
        status, error = "failed", str(exc)[:500]
    except Exception as exc:  # noqa: BLE001 - sync must never affect callers
        logger.exception("sheets_sync_failed")
        status, error = "failed", f"{type(exc).__name__}: sync failed"
    try:
        await _finish(handle.run_id, status, upserted, removed, error, truncated)
    except Exception:  # noqa: BLE001
        logger.exception("sheets_sync_record_failed")
    finally:
        await _release(handle)


async def run_now(kind: str) -> str | None:
    """Run synchronously (scheduler); returns the run status or None when skipped."""
    handle = await begin_run(kind)
    if handle is None:
        return None
    await execute_run(handle)
    async with SessionFactory() as db:
        return await scalar(db, "SELECT status FROM sheets_sync_runs WHERE id = :id", {"id": handle.run_id})


async def status_report() -> dict:
    cfg = get_config()
    missing = missing_items(cfg)
    spreadsheet = (cfg.spreadsheet_id or "").strip()
    async with SessionFactory() as db:
        last = await one(db, "SELECT status, error FROM sheets_sync_runs ORDER BY started_at DESC LIMIT 1")
        last_ok = await scalar(db, "SELECT MAX(finished_at) FROM sheets_sync_runs WHERE status = 'succeeded'")
        last_rec = await scalar(db, """SELECT MAX(finished_at) FROM sheets_sync_runs
                                       WHERE status = 'succeeded' AND kind = 'reconcile'""")
        last_err = await scalar(db, """SELECT error FROM sheets_sync_runs WHERE status = 'failed'
                                       ORDER BY started_at DESC LIMIT 1""")
        tracked = await scalar(db, "SELECT COUNT(*) FROM sheets_sync_rows")
        pending = await scalar(db, "SELECT COUNT(*) FROM sheets_sync_outbox WHERE processed_at IS NULL")
    return {
        "enabled": cfg.enabled,
        "configured": not missing,
        "state": "disabled" if not cfg.enabled else ("not configured" if missing else "ready"),
        "missing": missing,
        "spreadsheet_id_suffix": spreadsheet[-6:] if spreadsheet else None,
        "worksheet": cfg.worksheet,
        "last_sync_at": last_ok,
        "last_status": last["status"] if last else None,
        "last_error": last_err if last and last["status"] == "failed" else None,
        "last_reconciliation_at": last_rec,
        "rows_tracked": tracked,
        "pending_changes": pending,
    }


async def list_runs(page: int, page_size: int) -> dict:
    async with SessionFactory() as db:
        total = await scalar(db, "SELECT COUNT(*) FROM sheets_sync_runs")
        items = await rows(db, """SELECT id, kind, status, started_at, finished_at, rows_upserted, rows_removed, error, truncated,
                                         backup_run_id::text AS backup_run_id
                                  FROM sheets_sync_runs ORDER BY started_at DESC LIMIT :l OFFSET :o""",
                           {"l": page_size, "o": (page - 1) * page_size})
    return {"items": items, "total": total, "page": page, "page_size": page_size}


__all__ = ["HOOKS", "RunHandle", "begin_run", "execute_run", "httpx", "list_runs", "run_now", "status_report"]
