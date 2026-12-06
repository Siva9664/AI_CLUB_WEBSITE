"""Legacy SQL baseline (migrations 001-020 shared with the Express runner).

Applies any legacy SQL file that is not yet recorded in ``schema_migrations``
and verifies the name/checksum of those that are. This is the upgrade path for
existing databases (e.g. applying 019/020) and the full install path for a
fresh database. It uses the same advisory lock as server/migrations/pg-runner.js.

Revision ID: 0001_legacy_baseline
Revises:
Create Date: 2026-12-05
"""

import hashlib
import re
from pathlib import Path

from alembic import op

revision = "0001_legacy_baseline"
down_revision = None
branch_labels = None
depends_on = None

LEGACY_DIR = Path(__file__).resolve().parents[1] / "legacy_sql"
PATTERN = re.compile(r"^(\d{3})_([a-z0-9_]+)\.sql$")
ADVISORY_LOCK = 742918471


def legacy_migrations() -> list[dict]:
    items = []
    for path in sorted(LEGACY_DIR.iterdir()):
        match = PATTERN.match(path.name)
        if not match:
            continue
        sql = path.read_text(encoding="utf-8")
        items.append(
            {
                "version": int(match.group(1)),
                "name": match.group(2),
                "file": path.name,
                "sql": sql,
                "checksum": hashlib.sha256(sql.encode("utf-8")).hexdigest(),
            }
        )
    items.sort(key=lambda item: item["version"])
    versions = [item["version"] for item in items]
    if len(versions) != len(set(versions)):
        raise RuntimeError("Duplicate legacy migration version numbers")
    return items


def upgrade() -> None:
    bind = op.get_bind()
    raw = bind.connection.dbapi_connection
    with raw.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(%s)", (ADVISORY_LOCK,))
        cursor.execute(
            """CREATE TABLE IF NOT EXISTS schema_migrations (
                 version INTEGER PRIMARY KEY,
                 name TEXT NOT NULL,
                 checksum TEXT NOT NULL,
                 applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())"""
        )
        cursor.execute("SELECT version, name, checksum FROM schema_migrations ORDER BY version")
        applied = {row[0]: (row[1], row[2]) for row in cursor.fetchall()}
        known = {item["version"] for item in legacy_migrations()}
        unknown = sorted(set(applied) - known)
        if unknown:
            raise RuntimeError(f"Database records legacy migrations this code does not know: {unknown}")
        for item in legacy_migrations():
            record = applied.get(item["version"])
            if record:
                if record != (item["name"], item["checksum"]):
                    raise RuntimeError(f"Legacy migration {item['file']} does not match the applied record")
                continue
            cursor.execute(item["sql"].encode("utf-8"))
            cursor.execute(
                "INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (%s, %s, %s, NOW())",
                (item["version"], item["name"], item["checksum"]),
            )


def downgrade() -> None:
    raise RuntimeError("The legacy baseline cannot be downgraded; restore from backup instead.")
