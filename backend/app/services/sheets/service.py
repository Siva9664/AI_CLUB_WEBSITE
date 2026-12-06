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


async def _incremental(client: SheetsClient, cfg: SheetsSettings, current: dict[str, list[str]]) -> tuple[int, int]:
    async with SessionFactory() as db:
        tracked = {r["member_id"]: r for r in await rows(db, "SELECT member_id, row_hash, row_number FROM sheets_sync_rows")}
    if not tracked:
        return await _reconcile(client, cfg, current)
    next_row = max(r["row_number"] for r in tracked.values()) + 1
    changed: list[tuple[str, int, str, list[str]]] = []
    for member_id, values in current.items():
        digest = export.row_hash(values)
        known = tracked.get(member_id)
        if known and known["row_hash"] == digest:
            continue
        if known:
            number = known["row_number"]
        else:
            number, next_row = next_row, next_row + 1
        changed.append((member_id, number, digest, values))
    for start in range(0, len(changed), BATCH):
        chunk = changed[start:start + BATCH]
        await client.write_rows(cfg.worksheet, [(n, v) for _, n, _, v in chunk])
        async with SessionFactory() as db:
            await execute(db, """INSERT INTO sheets_sync_rows (member_id, row_hash, row_number, synced_at)
                                 VALUES (:m, :h, :n, NOW())
                                 ON CONFLICT (member_id) DO UPDATE SET row_hash = EXCLUDED.row_hash,
                                   row_number = EXCLUDED.row_number, synced_at = NOW()""",
                          [{"m": m, "h": h, "n": n} for m, n, h, _ in chunk])
            await db.commit()
    return len(changed), 0


async def _reconcile(client: SheetsClient, cfg: SheetsSettings, current: dict[str, list[str]]) -> tuple[int, int]:
    async with SessionFactory() as db:
        previous = {r["member_id"] for r in await rows(db, "SELECT member_id FROM sheets_sync_rows")}
    ordered = sorted(current)
    await client.clear(cfg.worksheet)
    await client.write(cfg.worksheet, 1, [export.COLUMNS])
    for start in range(0, len(ordered), BATCH):
        chunk = ordered[start:start + BATCH]
        await client.write(cfg.worksheet, start + 2, [current[m] for m in chunk])
    async with SessionFactory() as db:
        await execute(db, "DELETE FROM sheets_sync_rows")
        if ordered:
            await execute(db, """INSERT INTO sheets_sync_rows (member_id, row_hash, row_number, synced_at)
                                 VALUES (:m, :h, :n, NOW())""",
                          [{"m": m, "h": export.row_hash(current[m]), "n": i + 2} for i, m in enumerate(ordered)])
        await db.commit()
    return len(ordered), len(previous - set(current))


async def execute_run(handle: RunHandle) -> None:
    """Perform the run holding ``handle``; never raises."""
    status, upserted, removed, error, truncated = "succeeded", 0, 0, None, False
    try:
        cfg = get_config()
        if not is_ready(cfg):
            raise SheetsError("Sheets sync is not configured")
        async with SessionFactory() as db:  # short read-only transaction
            current, truncated = await export.load_export(db)
        client = _client(cfg)
        if handle.kind == "incremental":
            upserted, removed = await _incremental(client, cfg, current)
        else:
            upserted, removed = await _reconcile(client, cfg, current)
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
        tracked = {r["member_id"]: r["row_hash"] for r in await rows(db, "SELECT member_id, row_hash FROM sheets_sync_rows")}
        current, _ = await export.load_export(db)
    pending = sum(1 for m, v in current.items() if tracked.get(m) != export.row_hash(v))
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
        "rows_tracked": len(tracked),
        "pending_changes": pending,
    }


async def list_runs(page: int, page_size: int) -> dict:
    async with SessionFactory() as db:
        total = await scalar(db, "SELECT COUNT(*) FROM sheets_sync_runs")
        items = await rows(db, """SELECT id, kind, status, started_at, finished_at, rows_upserted, rows_removed, error, truncated
                                  FROM sheets_sync_runs ORDER BY started_at DESC LIMIT :l OFFSET :o""",
                           {"l": page_size, "o": (page - 1) * page_size})
    return {"items": items, "total": total, "page": page, "page_size": page_size}


__all__ = ["HOOKS", "RunHandle", "begin_run", "execute_run", "httpx", "list_runs", "run_now", "status_report"]
