"""Writes full and incremental backup directories. Everything here is synchronous and runs in a worker thread.

A backup directory holds the data files (encrypted when a recipient key is configured), ``manifest.json``
with the checksum of every file, and nothing else. Nothing here touches the checkpoint: the runner does that
only after this module returns successfully.
"""

import json
import platform
import subprocess
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import psycopg

from app.core.config import settings
from app.services.backup import crypto, files
from app.services.backup.config import find_tool
from app.services.backup.db import connect, libpq_env
from app.services.backup.tracking import AFTER_CHECKPOINT, quote, tracked_tables

MANIFEST = "manifest.json"
FORMAT = 1
CHUNK = 1000
TOOL_TIMEOUT = 4 * 3600

# Test seams, invoked at precise points of a run.
HOOKS: dict[str, Callable[[], None] | None] = {"after_snapshot": None, "before_seal": None}


class BackupError(RuntimeError):
    """A run failed; the message is safe to show to administrators."""


@dataclass
class Job:
    run_id: str
    kind: str
    dest: Path
    recipient: Path | None
    fingerprint: str | None
    progress: Callable[[str], None]
    parent_id: str | None = None
    full_base_id: str | None = None
    last_change_id: int = 0
    last_xmin: str = "0"


@dataclass
class Result:
    kind: str
    parent_id: str | None
    full_base_id: str
    change_from: int
    change_to: int
    snapshot_xmin: str
    counts: dict[str, Any]
    manifest_sha256: str
    size_bytes: int
    encrypted: bool
    warnings: list[str] = field(default_factory=list)


def _hook(name: str) -> None:
    hook = HOOKS.get(name)
    if hook:
        hook()


def _run_tool(args: list[str], env_url: str, what: str) -> None:
    import os

    env = {**os.environ, **libpq_env(env_url)}
    try:
        subprocess.run(args, env=env, capture_output=True, text=True, check=True, timeout=TOOL_TIMEOUT)  # noqa: S603
    except subprocess.CalledProcessError as error:
        raise BackupError(f"{what} failed: {(error.stderr or '').strip()[-400:]}") from None
    except (OSError, subprocess.TimeoutExpired) as error:
        raise BackupError(f"{what} failed: {type(error).__name__}") from None


def _open_snapshot() -> psycopg.Connection:
    snap = connect(autocommit=True)
    snap.execute("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
    return snap


def _snapshot_head(snap: psycopg.Connection, default: int = 0) -> tuple[int, str]:
    row = snap.execute(
        """SELECT COALESCE(max(id), %s) AS change_to, pg_snapshot_xmin(pg_current_snapshot())::text AS xmin
                            FROM backup_change_log""",
        (default,),
    ).fetchone()
    return int(row["change_to"]), row["xmin"]


def _table_counts(snap: psycopg.Connection, tables: dict[str, list[str]]) -> dict[str, int]:
    return {t: snap.execute(f"SELECT count(*) AS n FROM public.{quote(t)}").fetchone()["n"] for t in tables}


def _alembic(snap: psycopg.Connection) -> str | None:
    row = snap.execute("SELECT version_num FROM alembic_version LIMIT 1").fetchone()
    return row["version_num"] if row else None


def _seal(job: Job, artifacts: list[Path], manifest: dict[str, Any]) -> tuple[str, int, bool]:
    """Encrypt, checksum and fsync every artifact, then write the manifest. Returns (manifest sha, total size, encrypted)."""
    job.progress("sealing")
    _hook("before_seal")
    stored: list[Path] = []
    for path in artifacts:
        final = crypto.encrypt_file(path, job.recipient) if job.recipient else path
        files.fsync_path(final)
        stored.append(final)
    manifest["encrypted"] = job.recipient is not None
    manifest["key_fingerprint"] = job.fingerprint
    manifest["files"] = {p.relative_to(job.dest).as_posix(): {"sha256": files.sha256_file(p), "size": p.stat().st_size} for p in stored}
    manifest["created_at"] = datetime.now(UTC).isoformat()
    manifest["host"] = platform.node()
    path = job.dest / MANIFEST
    files.write_durably(path, json.dumps(manifest, indent=2, sort_keys=True, default=str).encode())
    for directory in {p.parent for p in (*stored, path)}:
        files.fsync_directory(directory)
    size = sum(item["size"] for item in manifest["files"].values()) + path.stat().st_size
    return files.sha256_file(path), size, job.recipient is not None


def _base_manifest(job: Job, change_from: int, change_to: int, xmin: str, alembic: str | None, counts: dict[str, int]) -> dict[str, Any]:
    return {
        "format": FORMAT,
        "kind": job.kind,
        "run_id": job.run_id,
        "parent_id": job.parent_id,
        "full_base_id": job.full_base_id,
        "change_from": change_from,
        "change_to": change_to,
        "snapshot_xmin": xmin,
        "alembic_version": alembic,
        "table_counts": counts,
    }


def take_full(job: Job) -> Result:
    job.progress("snapshot")
    job.dest.mkdir(parents=True, exist_ok=True)
    snap = _open_snapshot()
    try:
        snapshot_id = snap.execute("SELECT pg_export_snapshot() AS s").fetchone()["s"]
        change_to, xmin = _snapshot_head(snap)
        tables = tracked_tables(snap)
        counts = _table_counts(snap, tables)
        alembic = _alembic(snap)
        stored_keys = snap.execute("SELECT storage_key FROM files").fetchall()
        _hook("after_snapshot")
        job.progress("dumping database")
        dump = job.dest / "db.dump"
        _run_tool(
            [find_tool("pg_dump"), "--format=custom", "--compress=6", "--no-owner", "--no-privileges", f"--snapshot={snapshot_id}", f"--file={dump}"],
            settings.libpq_database_url,
            "pg_dump",
        )
        listing = subprocess.run([find_tool("pg_restore"), "--list", str(dump)], capture_output=True, text=True, check=False)  # noqa: S603
        if listing.returncode != 0 or "TABLE DATA" not in listing.stdout:
            raise BackupError("The database dump could not be read back.")
    finally:
        snap.execute("ROLLBACK")
        snap.close()
    job.progress("archiving media")
    entries = files.media_files(Path(settings.storage_root).resolve())
    archive = job.dest / "media.tar.gz"
    files.write_media_archive(archive, entries)
    archived = {key for key, _ in entries}
    missing = sorted(row["storage_key"] for row in stored_keys if row["storage_key"] not in archived)
    manifest = _base_manifest(job, 0, change_to, xmin, alembic, counts)
    manifest["tables"] = {t: {"pk": pk} for t, pk in tables.items()}
    manifest["media"] = {"files": len(entries), "missing": missing}
    sha, size, encrypted = _seal(job, [dump, archive], manifest)
    warnings = [f"{len(missing)} file record(s) have no bytes under the storage directory."] if missing else []
    total = sum(counts.values())
    return Result(
        "full",
        None,
        job.run_id,
        0,
        change_to,
        xmin,
        {
            "tables": {t: {"new": n, "modified": 0, "deleted": 0} for t, n in counts.items() if n},
            "totals": {"new": total, "modified": 0, "deleted": 0},
            "media": {"files": len(entries), "missing": len(missing)},
        },
        sha,
        size,
        encrypted,
        warnings,
    )


def _line(op: str, key: dict | None = None, row_json: str | None = None) -> str:
    parts = [f'"op":"{op}"']
    if key is not None:
        parts.append('"key":' + json.dumps(key, sort_keys=True, separators=(",", ":")))
    if row_json is not None:
        parts.append('"row":' + row_json)
    return "{" + ",".join(parts) + "}\n"


def _canonical(key: dict) -> str:
    return json.dumps(key, sort_keys=True, separators=(",", ":"))


def _fetch_rows(snap: psycopg.Connection, table: str, pk: list[str], keys: list[dict]) -> dict[str, str]:
    """canonical key -> row JSON text, for the keys that still exist in this snapshot."""
    columns = ", ".join(quote(c) for c in pk)
    sql = (
        f"SELECT to_jsonb(t)::text AS row FROM public.{quote(table)} t WHERE ({columns}) IN "
        f"(SELECT {columns} FROM jsonb_populate_recordset(NULL::public.{quote(table)}, %s::jsonb))"
    )
    found: dict[str, str] = {}
    for row in snap.execute(sql, (json.dumps(keys),)).fetchall():
        parsed = json.loads(row["row"])
        found[_canonical({c: parsed[c] for c in pk})] = row["row"]
    return found


def take_incremental(job: Job) -> Result:
    from app.services.media import storage

    job.progress("reading changes")
    job.dest.mkdir(parents=True, exist_ok=True)
    (job.dest / "tables").mkdir(exist_ok=True)
    snap = _open_snapshot()
    artifacts: list[Path] = []
    table_counts_out: dict[str, dict[str, int]] = {}
    media_keys: set[str] = set()
    missing_media: list[str] = []
    try:
        change_to, xmin = _snapshot_head(snap, job.last_change_id)
        tables = tracked_tables(snap)
        counts = _table_counts(snap, tables)
        alembic = _alembic(snap)
        changed = snap.execute(
            f"""SELECT table_name, record_key, (array_agg(op ORDER BY id))[1] AS first_op, bool_or(op = 'T') AS truncated
                  FROM backup_change_log WHERE {AFTER_CHECKPOINT} GROUP BY table_name, record_key""",
            {"last_id": job.last_change_id, "last_xmin": job.last_xmin},
        ).fetchall()
        by_table: dict[str, list[dict]] = {}
        for item in changed:
            by_table.setdefault(item["table_name"], []).append(item)
        job.progress("writing changes")
        for table in sorted(by_table):
            if table not in tables:
                continue
            pk = tables[table]
            tally = {"new": 0, "modified": 0, "deleted": 0}
            path = job.dest / "tables" / f"{table}.jsonl"
            truncated = any(i["truncated"] for i in by_table[table])
            with path.open("w", encoding="utf-8", newline="\n") as out:
                if truncated:
                    out.write(_line("truncate"))
                    columns = ", ".join(quote(c) for c in pk)
                    cursor = snap.execute(f"SELECT to_jsonb(t)::text AS row FROM public.{quote(table)} t ORDER BY {columns}")
                    for row in cursor:
                        parsed = json.loads(row["row"])
                        out.write(_line("upsert", {c: parsed[c] for c in pk}, row["row"]))
                        tally["new"] += 1
                        if table == "files":
                            media_keys.add(parsed["storage_key"])
                else:
                    keys = [i for i in by_table[table] if i["record_key"]]
                    for start in range(0, len(keys), CHUNK):
                        chunk = keys[start : start + CHUNK]
                        found = _fetch_rows(snap, table, pk, [i["record_key"] for i in chunk])
                        for item in chunk:
                            canonical = _canonical(item["record_key"])
                            if canonical in found:
                                out.write(_line("upsert", item["record_key"], found[canonical]))
                                tally["new" if item["first_op"] == "I" else "modified"] += 1
                                if table == "files":
                                    media_keys.add(json.loads(found[canonical])["storage_key"])
                            else:
                                out.write(_line("delete", item["record_key"]))
                                if item["first_op"] != "I":
                                    tally["deleted"] += 1
                out.flush()
            artifacts.append(path)
            table_counts_out[table] = tally
    finally:
        snap.execute("ROLLBACK")
        snap.close()
    job.progress("archiving changed media")
    resolved: list[tuple[str, Path]] = []
    for key in sorted(media_keys):
        path = storage.resolve(key)
        if path is None:
            missing_media.append(key)
        else:
            resolved.append((key, path))
    if resolved:
        archive = job.dest / "media.tar.gz"
        files.write_media_archive(archive, resolved)
        artifacts.append(archive)
    manifest = _base_manifest(job, job.last_change_id, change_to, xmin, alembic, counts)
    manifest["tables"] = {t: {"pk": pk} for t, pk in tables.items()}
    manifest["changes"] = table_counts_out
    manifest["media"] = {"files": len(resolved), "missing": sorted(missing_media)}
    sha, size, encrypted = _seal(job, artifacts, manifest)
    totals = {k: sum(t[k] for t in table_counts_out.values()) for k in ("new", "modified", "deleted")}
    warnings = [f"{len(missing_media)} changed file record(s) have no bytes in storage."] if missing_media else []
    return Result(
        "incremental",
        job.parent_id,
        job.full_base_id or "",
        job.last_change_id,
        change_to,
        xmin,
        {"tables": table_counts_out, "totals": totals, "media": {"files": len(resolved), "missing": len(missing_media)}},
        sha,
        size,
        encrypted,
        warnings,
    )
