"""Sync engine. Failures are recorded on the run row and never propagate to callers."""

import json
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


async def _finish(run_id: str, status: str, upserted: int, removed: int, error: str | None, truncated: bool, per_sheet: dict | None = None) -> None:
    async with SessionFactory() as db:
        await execute(
            db,
            """UPDATE sheets_sync_runs SET status = :status, finished_at = NOW(), rows_upserted = :u,
                             rows_removed = :r, error = :e, truncated = :t, per_sheet = CAST(:p AS jsonb) WHERE id = :id""",
            {"status": status, "u": upserted, "r": removed, "e": error, "t": truncated, "p": json.dumps(per_sheet or {}), "id": run_id},
        )
        await db.commit()


async def _record_failure(ids: list[int], exc: Exception) -> None:
    """Leave the outbox rows pending and note the failure; never raises."""
    message = str(exc)[:500] if isinstance(exc, SheetsError) else f"{type(exc).__name__}: sync failed"
    try:
        async with SessionFactory() as db:
            await execute(
                db,
                """UPDATE sheets_sync_outbox SET attempts = attempts + 1, last_error = :e
                                 WHERE id = ANY(:ids) AND processed_at IS NULL""",
                {"e": message, "ids": ids},
            )
            await db.commit()
    except Exception:  # noqa: BLE001
        logger.exception("sheets_outbox_failure_record_failed")


async def _has_tracking() -> bool:
    async with SessionFactory() as db:
        return bool(await scalar(db, "SELECT EXISTS (SELECT 1 FROM sheets_sync_rows)"))


class _Plan:
    """Rows to write and rows to blank, per worksheet, plus the tracking changes that go with them."""

    def __init__(self, tracked: list[dict]):
        self.tracked = {(r["sheet"], r["record_key"]): r for r in tracked}
        self.next_row = {sheet: 2 for sheet in export.SHEETS}
        for row in tracked:
            self.next_row[row["sheet"]] = max(self.next_row[row["sheet"]], row["row_number"] + 1)
        self.writes: dict[str, list[tuple[str, int, str, list[str]]]] = {sheet: [] for sheet in export.SHEETS}
        self.blanks: dict[str, list[tuple[str, int]]] = {sheet: [] for sheet in export.SHEETS}

    def sheet_holding(self, key: str, candidates: tuple[str, ...]) -> str | None:
        return next((sheet for sheet in candidates if (sheet, key) in self.tracked), None)

    def put(self, sheet: str, key: str, values: list[str]) -> None:
        known = self.tracked.get((sheet, key))
        digest = export.row_hash(values)
        if known and known["row_hash"] == digest:
            return
        if known:
            number = known["row_number"]
        else:
            number = self.next_row[sheet]
            self.next_row[sheet] += 1
        self.writes[sheet].append((key, number, digest, values))

    def remove(self, sheet: str, key: str) -> None:
        known = self.tracked.get((sheet, key))
        if known:
            self.blanks[sheet].append((key, known["row_number"]))

    def counts(self) -> dict[str, dict[str, int]]:
        return {sheet: {"written": len(self.writes[sheet]), "removed": len(self.blanks[sheet])} for sheet in export.SHEETS}


async def _apply(db, client: SheetsClient, cfg: SheetsSettings, plan: _Plan) -> None:
    for sheet in export.SHEETS:
        name = cfg.worksheet_for(sheet)
        writes, blanks = plan.writes[sheet], plan.blanks[sheet]
        member_index = export.HEADERS[sheet].index("member_id") if "member_id" in export.HEADERS[sheet] else None
        for start in range(0, len(writes), BATCH):
            chunk = writes[start : start + BATCH]
            await client.write_rows(name, [(n, v) for _, n, _, v in chunk])
            await execute(
                db,
                """INSERT INTO sheets_sync_rows (sheet, record_key, member_id, row_hash, row_number, synced_at)
                                 VALUES (:s, :k, :m, :h, :n, NOW())
                                 ON CONFLICT (sheet, record_key) DO UPDATE SET member_id = EXCLUDED.member_id,
                                   row_hash = EXCLUDED.row_hash, row_number = EXCLUDED.row_number, synced_at = NOW()""",
                [{"s": sheet, "k": k, "m": v[member_index] if member_index is not None else None, "h": h, "n": n} for k, n, h, v in chunk],
            )
        blank = ["" for _ in export.HEADERS[sheet]]
        for start in range(0, len(blanks), BATCH):
            chunk = blanks[start : start + BATCH]
            await client.write_rows(name, [(n, blank) for _, n in chunk])
            await execute(db, "DELETE FROM sheets_sync_rows WHERE sheet = :s AND record_key = ANY(:ids)", {"s": sheet, "ids": [k for k, _ in chunk]})


async def _drain(client: SheetsClient, cfg: SheetsSettings) -> tuple[int, int, bool, dict]:
    """Push only the users named by unprocessed outbox rows, and any changed student groups.

    The outbox rows stay locked (SKIP LOCKED) for the whole attempt and are marked processed in the same
    transaction as the tracking update. A failure rolls everything back and leaves the rows pending.
    """
    ids: list[int] = []
    try:
        async with SessionFactory() as db:
            pending = await rows(
                db,
                """SELECT id, user_id FROM sheets_sync_outbox WHERE processed_at IS NULL
                                        ORDER BY id LIMIT :l FOR UPDATE SKIP LOCKED""",
                {"l": DRAIN_LIMIT},
            )
            ids = [r["id"] for r in pending]
            user_ids = list(dict.fromkeys(r["user_id"] for r in pending))
            current, truncated = await export.load_export(db, user_ids) if user_ids else ({}, False)
            plan = _Plan(await rows(db, "SELECT sheet, record_key, row_hash, row_number FROM sheets_sync_rows"))
            for user_id in user_ids:
                entry = current.get(user_id)
                held = plan.sheet_holding(user_id, ("students", "administrators"))
                if entry is None or (held and held != entry[0]):
                    if held:
                        plan.remove(held, user_id)
                if entry is not None:
                    if held and held != entry[0]:
                        plan.tracked.pop((held, user_id), None)
                    plan.put(entry[0], user_id, entry[1])
            groups = await export.load_groups(db)
            for group_id, values in groups.items():
                plan.put("groups", group_id, values)
            for sheet, key in list(plan.tracked):
                if sheet == "groups" and key not in groups:
                    plan.remove("groups", key)
            await _apply(db, client, cfg, plan)
            if ids:
                await execute(db, "UPDATE sheets_sync_outbox SET processed_at = NOW(), last_error = NULL WHERE id = ANY(:ids)", {"ids": ids})
            await db.commit()
            counts = plan.counts()
            return (sum(c["written"] for c in counts.values()), sum(c["removed"] for c in counts.values()), truncated, counts)
    except Exception as exc:
        if ids:
            await _record_failure(ids, exc)
        raise


async def _snapshot() -> tuple[dict[str, tuple[str, list[str]]], dict[str, list[str]], bool, list[int]]:
    """The users, the groups and the pending outbox ids as of one consistent snapshot."""
    async with SessionFactory() as db:
        await db.connection(execution_options={"isolation_level": "REPEATABLE READ"})
        ids = [r["id"] for r in await rows(db, "SELECT id FROM sheets_sync_outbox WHERE processed_at IS NULL")]
        current, truncated = await export.load_export(db)
        groups = await export.load_groups(db)
    return current, groups, truncated, ids


async def _reconcile(
    client: SheetsClient, cfg: SheetsSettings, current: dict[str, tuple[str, list[str]]], groups: dict[str, list[str]], ids: list[int]
) -> tuple[int, int, dict]:
    """Rewrite every worksheet from the database (first synchronisation, or a requested full rebuild)."""
    try:
        async with SessionFactory() as db:
            previous = {(r["sheet"], r["record_key"]) for r in await rows(db, "SELECT sheet, record_key FROM sheets_sync_rows")}
        by_sheet: dict[str, list[tuple[str, list[str]]]] = {sheet: [] for sheet in export.SHEETS}
        for user_id, (sheet, values) in current.items():
            by_sheet[sheet].append((user_id, values))
        by_sheet["groups"] = list(groups.items())
        tracking: list[dict] = []
        for sheet in export.SHEETS:
            name = cfg.worksheet_for(sheet)
            await client.clear(name)
            await client.write(name, 1, [export.HEADERS[sheet]])
            entries = by_sheet[sheet]
            for start in range(0, len(entries), BATCH):
                await client.write(name, start + 2, [values for _, values in entries[start : start + BATCH]])
            member_index = export.HEADERS[sheet].index("member_id") if "member_id" in export.HEADERS[sheet] else None
            tracking.extend(
                {"s": sheet, "k": key, "m": values[member_index] if member_index is not None else None, "h": export.row_hash(values), "n": i + 2}
                for i, (key, values) in enumerate(entries)
            )
        async with SessionFactory() as db:
            await execute(db, "DELETE FROM sheets_sync_rows")
            if tracking:
                await execute(
                    db,
                    """INSERT INTO sheets_sync_rows (sheet, record_key, member_id, row_hash, row_number, synced_at)
                                     VALUES (:s, :k, :m, :h, :n, NOW())""",
                    tracking,
                )
            await execute(db, "UPDATE sheets_sync_outbox SET processed_at = NOW(), last_error = NULL WHERE id = ANY(:ids)", {"ids": ids})
            await execute(db, "DELETE FROM sheets_sync_outbox WHERE processed_at < NOW() - INTERVAL '7 days'")
            await db.commit()
        now = {(t["s"], t["k"]) for t in tracking}
        counts = {sheet: {"written": len(by_sheet[sheet]), "removed": len({k for k in previous - now if k[0] == sheet})} for sheet in export.SHEETS}
        return len(tracking), len(previous - now), counts
    except Exception as exc:
        if ids:
            await _record_failure(ids, exc)
        raise


async def execute_run(handle: RunHandle) -> None:
    """Perform the run holding ``handle``; never raises."""
    status, upserted, removed, error, truncated, per_sheet = "succeeded", 0, 0, None, False, {}
    try:
        cfg = get_config()
        if not is_ready(cfg):
            raise SheetsError("Sheets sync is not configured")
        client = _client(cfg)
        if handle.kind == "incremental" and await _has_tracking():
            upserted, removed, truncated, per_sheet = await _drain(client, cfg)
        else:  # first run, reconcile or manual: rebuild every worksheet from the database
            current, groups, truncated, ids = await _snapshot()
            upserted, removed, per_sheet = await _reconcile(client, cfg, current, groups, ids)
    except SheetsError as exc:
        status, error = "failed", str(exc)[:500]
    except Exception as exc:  # noqa: BLE001 - sync must never affect callers
        logger.exception("sheets_sync_failed")
        status, error = "failed", f"{type(exc).__name__}: sync failed"
    try:
        await _finish(handle.run_id, status, upserted, removed, error, truncated, per_sheet)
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
        last_rec = await scalar(
            db,
            """SELECT MAX(finished_at) FROM sheets_sync_runs
                                       WHERE status = 'succeeded' AND kind = 'reconcile'""",
        )
        last_err = await scalar(
            db,
            """SELECT error FROM sheets_sync_runs WHERE status = 'failed'
                                       ORDER BY started_at DESC LIMIT 1""",
        )
        tracked = await scalar(db, "SELECT COUNT(*) FROM sheets_sync_rows")
        pending = await scalar(db, "SELECT COUNT(*) FROM sheets_sync_outbox WHERE processed_at IS NULL")
    return {
        "enabled": cfg.enabled,
        "configured": not missing,
        "state": "disabled" if not cfg.enabled else ("not configured" if missing else "ready"),
        "missing": missing,
        "spreadsheet_id_suffix": spreadsheet[-6:] if spreadsheet else None,
        "worksheets": {sheet: cfg.worksheet_for(sheet) for sheet in export.SHEETS},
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
        items = await rows(
            db,
            """SELECT id, kind, status, started_at, finished_at, rows_upserted, rows_removed, error, truncated, per_sheet,
                                         backup_run_id::text AS backup_run_id
                                  FROM sheets_sync_runs ORDER BY started_at DESC LIMIT :l OFFSET :o""",
            {"l": page_size, "o": (page - 1) * page_size},
        )
    return {"items": items, "total": total, "page": page, "page_size": page_size}


__all__ = ["HOOKS", "RunHandle", "begin_run", "execute_run", "httpx", "list_runs", "run_now", "status_report"]
