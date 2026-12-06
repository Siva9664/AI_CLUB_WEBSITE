"""Restore test for a backup chain (full backup + its incrementals) in a scratch database. Never the live database.

Steps: check every file against its manifest checksum → create a scratch database with ``RESTORE_ADMIN_URL`` →
``pg_restore`` the full backup → apply each incremental in order (upserts parents-first, deletions
children-first) → compare every table's row count with the manifest of the backup being verified → check the
media archives open → drop the scratch database.

Outcomes: ``passed``; ``failed`` (with the reason); ``blocked`` when the integrity checks passed but a restore
could not be attempted (no restore credentials, or encrypted backups without the secret key on this server).
"""

import asyncio
import json
import secrets
import shutil
import subprocess
import tarfile
import tempfile
from pathlib import Path
from typing import Any

import psycopg

from app.services.backup import crypto, engine, files
from app.services.backup.config import find_tool, get_config, secret_key_file
from app.services.backup.db import audit_sync, clean_error, connect, libpq_env
from app.services.backup.tracking import quote

VERIFY_LOCK = 742919202
_TASKS: set[asyncio.Task] = set()


class Blocked(RuntimeError):
    """The restore test cannot be attempted here; integrity checks already passed."""


class VerifyBusy(RuntimeError):
    pass


def chain_for(conn: psycopg.Connection, run_id: str) -> list[dict]:
    """Runs from the full backup to ``run_id`` (inclusive), oldest first. Raises engine.BackupError if broken."""
    chain: list[dict] = []
    current = run_id
    while current:
        run = conn.execute("SELECT * FROM backup_runs WHERE id = %s", (current,)).fetchone()
        if not run or run["status"] != "succeeded":
            raise engine.BackupError("The backup chain is incomplete: a backup it depends on did not succeed.")
        if not run["file_path"] or not Path(run["file_path"]).is_dir():
            raise engine.BackupError(f"Backup files are missing for the run started {run['started_at']:%Y-%m-%d %H:%M}.")
        chain.append(run)
        if run["kind"] == "full":
            break
        current = str(run["parent_id"]) if run["parent_id"] else None
    if not chain or chain[-1]["kind"] != "full":
        raise engine.BackupError("The backup chain has no full backup.")
    return list(reversed(chain))


def check_integrity(run: dict) -> dict[str, Any]:
    directory = Path(run["file_path"])
    manifest_path = directory / engine.MANIFEST
    if not manifest_path.is_file():
        raise engine.BackupError("manifest.json is missing.")
    if run["sha256"] and files.sha256_file(manifest_path) != run["sha256"]:
        raise engine.BackupError("manifest.json does not match the checksum recorded when the backup was taken.")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    for name, meta in manifest.get("files", {}).items():
        path = (directory / name).resolve()
        if directory.resolve() not in path.parents:
            raise engine.BackupError("The manifest names a file outside the backup directory.")
        if not path.is_file() or files.sha256_file(path) != meta["sha256"]:
            raise engine.BackupError(f"{name} is missing or its checksum does not match.")
    return manifest


def _plain(directory: Path, manifest: dict, name: str, work: Path, decryptor: crypto.Decryptor | None) -> Path | None:
    """Path to the plaintext of ``name`` (decrypted into ``work`` when needed), or None if the backup has no such file."""
    if manifest.get("encrypted"):
        stored = name + ".gpg"
        if stored not in manifest.get("files", {}):
            return None
        target = work / f"{secrets.token_hex(4)}-{Path(name).name}"
        assert decryptor is not None
        decryptor.decrypt(directory / stored, target)
        return target
    return directory / name if name in manifest.get("files", {}) else None


def _fk_order(conn: psycopg.Connection) -> list[str]:
    tables = [
        r["relname"]
        for r in conn.execute("SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p')").fetchall()
    ]
    edges = conn.execute("""SELECT conrelid::regclass::text AS child, confrelid::regclass::text AS parent FROM pg_constraint
                             WHERE contype = 'f' AND connamespace = 'public'::regnamespace""").fetchall()
    order: list[str] = []
    pending = set(tables)
    while pending:
        ready = sorted(t for t in pending if not any(e["child"] == t and e["parent"] in pending and e["parent"] != t for e in edges))
        order.extend(ready or sorted(pending))
        pending -= set(ready or pending)
    return order


def _columns(conn: psycopg.Connection, table: str) -> tuple[list[str], bool]:
    found = conn.execute(
        """SELECT attname, attidentity FROM pg_attribute
                             WHERE attrelid = %s::regclass AND attnum > 0 AND NOT attisdropped AND attgenerated = ''
                             ORDER BY attnum""",
        (f"public.{quote(table)}",),
    ).fetchall()
    return [r["attname"] for r in found], any(r["attidentity"] == "a" for r in found)


def _apply_incremental(conn: psycopg.Connection, directory: Path, manifest: dict, work: Path, decryptor: crypto.Decryptor | None) -> None:
    tables = manifest.get("tables", {})
    changed = [t for t in manifest.get("changes", {}) if t in tables]
    order = [t for t in _fk_order(conn) if t in changed]
    loaded: dict[str, list[dict]] = {}
    for table in order:
        path = _plain(directory, manifest, f"tables/{table}.jsonl", work, decryptor)
        if path is None:
            raise engine.BackupError(f"The change file for {table} is missing.")
        with path.open(encoding="utf-8") as handle:
            loaded[table] = [json.loads(line) for line in handle if line.strip()]
    with conn.transaction():
        for table in order:  # parents first
            pk = tables[table]["pk"]
            columns, identity = _columns(conn, table)
            col_sql = ", ".join(quote(c) for c in columns)
            updates = ", ".join(f"{quote(c)} = EXCLUDED.{quote(c)}" for c in columns if c not in pk) or None
            conflict = f"DO UPDATE SET {updates}" if updates else "DO NOTHING"
            sql = (
                f"INSERT INTO public.{quote(table)} ({col_sql}) {'OVERRIDING SYSTEM VALUE ' if identity else ''}"
                f"SELECT {col_sql} FROM jsonb_populate_record(NULL::public.{quote(table)}, %s::jsonb) "
                f"ON CONFLICT ({', '.join(quote(c) for c in pk)}) {conflict}"
            )
            for line in loaded[table]:
                if line["op"] == "upsert":
                    conn.execute(sql, (json.dumps(line["row"]),))
        for table in reversed(order):  # children first
            pk = tables[table]["pk"]
            key_cols = ", ".join(quote(c) for c in pk)
            lines = loaded[table]
            if any(line["op"] == "truncate" for line in lines):
                keep = [line["key"] for line in lines if line["op"] == "upsert"]
                conn.execute(
                    f"""DELETE FROM public.{quote(table)} WHERE ({key_cols}) NOT IN
                                 (SELECT {key_cols} FROM jsonb_populate_recordset(NULL::public.{quote(table)}, %s::jsonb))""",
                    (json.dumps(keep),),
                )
            gone = [line["key"] for line in lines if line["op"] == "delete"]
            if gone:
                conn.execute(
                    f"""DELETE FROM public.{quote(table)} WHERE ({key_cols}) IN
                                 (SELECT {key_cols} FROM jsonb_populate_recordset(NULL::public.{quote(table)}, %s::jsonb))""",
                    (json.dumps(gone),),
                )


def _check_media(directory: Path, manifest: dict, work: Path, decryptor: crypto.Decryptor | None) -> int:
    expected = manifest.get("media", {}).get("files", 0)
    path = _plain(directory, manifest, "media.tar.gz", work, decryptor)
    if path is None:
        if expected:
            raise engine.BackupError("The media archive is missing.")
        return 0
    with tarfile.open(path, "r:gz") as archive:
        count = sum(1 for member in archive.getmembers() if member.isfile())
    if count != expected:
        raise engine.BackupError(f"The media archive holds {count} files; the manifest lists {expected}.")
    return count


def run_check(run_id: str) -> dict[str, Any]:
    """Synchronous restore test. Returns the detail dict; raises Blocked or engine.BackupError."""
    with connect() as conn:
        chain = chain_for(conn, run_id)
    manifests = [check_integrity(run) for run in chain]
    detail: dict[str, Any] = {"chain": [{"id": str(r["id"]), "kind": r["kind"]} for r in chain], "integrity": "passed"}
    admin_url = (get_config().restore_admin_url or "").strip()
    if not admin_url:
        raise Blocked("Integrity verified. The restore test needs RESTORE_ADMIN_URL (a role that may create databases).")
    encrypted = any(m.get("encrypted") for m in manifests)
    if encrypted and secret_key_file() is None:
        raise Blocked(
            "Integrity verified. The backups are encrypted and the secret key is not on this server "
            "(BACKUP_GPG_SECRET_KEY_FILE), so the restore test was not attempted."
        )
    admin_url = admin_url.replace("postgresql+psycopg://", "postgresql://", 1)
    scratch = f"aiclub_verify_{secrets.token_hex(5)}"
    scratch_url = admin_url.rsplit("/", 1)[0] + "/" + scratch
    work = Path(tempfile.mkdtemp(prefix="aiclub-verify-"))
    decryptor = crypto.Decryptor() if encrypted else None
    created = False
    try:
        with psycopg.connect(admin_url, autocommit=True) as admin:
            admin.execute(f'CREATE DATABASE "{scratch}"')
            created = True
        full_dir, full_manifest = Path(chain[0]["file_path"]), manifests[0]
        dump = _plain(full_dir, full_manifest, "db.dump", work, decryptor)
        if dump is None:
            raise engine.BackupError("The full backup has no database dump.")
        result = subprocess.run(  # noqa: S603
            [find_tool("pg_restore"), "--no-owner", "--no-privileges", "--exit-on-error", f"--dbname={scratch}", str(dump)],
            env={**_env(), **libpq_env(scratch_url)},
            capture_output=True,
            text=True,
            timeout=engine.TOOL_TIMEOUT,
            check=False,
        )
        if result.returncode != 0:
            raise engine.BackupError(f"pg_restore failed: {clean_error(result.stderr.strip()[-400:])}")
        media_files = _check_media(full_dir, full_manifest, work, decryptor)
        with connect(scratch_url) as conn:
            for run, manifest in zip(chain[1:], manifests[1:], strict=True):
                _apply_incremental(conn, Path(run["file_path"]), manifest, work, decryptor)
                media_files += _check_media(Path(run["file_path"]), manifest, work, decryptor)
            expected = manifests[-1].get("table_counts", {})
            mismatches = {}
            for table, count in expected.items():
                actual = conn.execute(f"SELECT count(*) AS n FROM public.{quote(table)}").fetchone()["n"]
                if actual != count:
                    mismatches[table] = {"expected": count, "restored": actual}
        if mismatches:
            raise engine.BackupError(
                "Restored row counts differ from the backup: "
                + ", ".join(f"{t} {v['restored']}/{v['expected']}" for t, v in sorted(mismatches.items()))
            )
        detail.update({"restore": "passed", "tables": len(expected), "rows": sum(expected.values()), "media_files": media_files})
        return detail
    finally:
        if decryptor:
            decryptor.close()
        shutil.rmtree(work, ignore_errors=True)
        if created:
            try:
                with psycopg.connect(admin_url, autocommit=True) as admin:
                    admin.execute(f'DROP DATABASE IF EXISTS "{scratch}"')
            except psycopg.Error:
                pass


def _env() -> dict[str, str]:
    import os

    return dict(os.environ)


def _verify(run_id: str, actor_id: str | None) -> None:
    conn = connect()
    try:
        if not conn.execute("SELECT pg_try_advisory_lock(%s) AS ok", (VERIFY_LOCK,)).fetchone()["ok"]:
            conn.execute(
                """UPDATE backup_runs SET verify_status = 'failed', verified_at = NOW(),
                                   verify_detail = '{"error": "Another restore test is running."}'::jsonb WHERE id = %s""",
                (run_id,),
            )
            return
        status, detail = "passed", {}
        try:
            detail = run_check(run_id)
        except Blocked as error:
            status, detail = "blocked", {"integrity": "passed", "reason": str(error)}
        except (engine.BackupError, crypto.CryptoError, OSError, psycopg.Error, subprocess.SubprocessError) as error:
            status, detail = "failed", {"error": clean_error(error)}
        except Exception as error:  # noqa: BLE001
            status, detail = "failed", {"error": f"{type(error).__name__}: the restore test failed."}
        conn.execute(
            """UPDATE backup_runs SET verify_status = %s, verify_detail = %s::jsonb, verified_at = NOW()
                         WHERE id = %s""",
            (status, json.dumps(detail, default=str), run_id),
        )
        audit_sync(conn, actor_id, "backup.verified", "backup_run", run_id, {"result": status}, status="success" if status == "passed" else "failure")
    finally:
        conn.close()


def _mark_running(run_id: str) -> None:
    with connect() as conn:
        if conn.execute("SELECT pg_try_advisory_lock(%s) AS ok", (VERIFY_LOCK,)).fetchone()["ok"]:
            # Nobody is testing: a row still marked running was interrupted by a restart.
            conn.execute("""UPDATE backup_runs SET verify_status = 'failed', verified_at = NOW(),
                                   verify_detail = '{"error": "Interrupted: the server stopped during the restore test."}'::jsonb
                             WHERE verify_status = 'running'""")
            conn.execute("SELECT pg_advisory_unlock(%s)", (VERIFY_LOCK,))
        row = conn.execute(
            """UPDATE backup_runs SET verify_status = 'running', verify_detail = NULL
                               WHERE id = %s AND status = 'succeeded' AND verify_status IS DISTINCT FROM 'running'
                               RETURNING id""",
            (run_id,),
        ).fetchone()
    if row is None:
        raise VerifyBusy("Only a successful backup that is not already being tested can be verified.")


async def start(run_id: str, actor_id: str | None) -> None:
    await asyncio.to_thread(_mark_running, run_id)
    task = asyncio.create_task(asyncio.to_thread(_verify, run_id, actor_id))
    _TASKS.add(task)
    task.add_done_callback(_TASKS.discard)


async def wait_idle() -> None:
    while _TASKS:
        await asyncio.gather(*list(_TASKS), return_exceptions=True)
