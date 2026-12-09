"""The schema guard: an empty, legacy (Express-era), older or unknown database is named with the fix, the operator
commands stop before touching it, and a legacy database upgrades to the latest migration with its data kept."""

import os
import subprocess
import sys
from pathlib import Path

import psycopg
from sqlalchemy.ext.asyncio import create_async_engine

from app.core.schema import alembic_head, database_label, schema_problem, schema_status
from tests.assessments.test_migration import _alembic, _columns, scratch_db  # noqa: F401

BACKEND = Path(__file__).resolve().parents[1]


def _async_url(url: str) -> str:
    return url.replace("postgresql://", "postgresql+psycopg://", 1)


async def _status(url: str) -> dict:
    engine = create_async_engine(_async_url(url))
    try:
        async with engine.connect() as connection:
            return await schema_status(connection)
    finally:
        await engine.dispose()


def _make_legacy(url: str) -> None:
    """What an Express-era database looks like: the legacy SQL tables and schema_migrations, no Alembic."""
    _alembic(url, "upgrade", "0001_legacy_baseline")
    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute("DROP TABLE alembic_version")
        conn.execute(
            """INSERT INTO users (id, member_id, email, name, password_hash, role, status)
               VALUES ('legacy-1', 'LEGACY-1', 'legacy@example.test', 'Legacy Student', 'scrypt:x', 'student', 'active')"""
        )


def _cli(url: str) -> subprocess.CompletedProcess:
    env = {**os.environ, "ENV_FILE": "/nonexistent.env", "DATABASE_URL": url, "ONLINE_DATABASE_URL": ""}
    return subprocess.run(  # noqa: S603
        [sys.executable, "-m", "app.cli", "reset-super-admin-password", "--password-stdin"],
        input="Unused-Password-2026\n",
        capture_output=True,
        text=True,
        cwd=BACKEND,
        env=env,
        timeout=120,
        check=False,
    )


async def test_states_from_empty_to_current_and_unknown(scratch_db):  # noqa: F811
    head = alembic_head()
    assert head and head.startswith("0016")
    assert (await _status(scratch_db))["state"] == "empty"

    _alembic(scratch_db, "upgrade", "0013_news_automation")
    behind = await _status(scratch_db)
    assert behind == {"state": "behind", "current": "0013_news_automation", "head": head}
    message = schema_problem(behind, "db.example/aiclub")
    assert "db.example/aiclub is at migration 0013_news_automation" in message and "alembic upgrade head" in message

    _alembic(scratch_db, "upgrade", "head")
    current = await _status(scratch_db)
    assert current["state"] == "current" and schema_problem(current) is None

    with psycopg.connect(scratch_db, autocommit=True) as conn:
        conn.execute("UPDATE alembic_version SET version_num = '9999_from_newer_code'")
    ahead = await _status(scratch_db)
    # Newer than this code (for example after an automatic code rollback): compatible by the expand-only rule.
    assert ahead["state"] == "ahead" and schema_problem(ahead) is None


async def test_legacy_database_is_named_then_upgrades_with_its_data(scratch_db):  # noqa: F811
    _make_legacy(scratch_db)
    legacy = await _status(scratch_db)
    assert legacy["state"] == "legacy"
    assert "old (pre-Alembic) schema" in schema_problem(legacy)

    # The recovery command explains the problem instead of failing on users.failed_login_count.
    result = _cli(scratch_db)
    assert result.returncode == 1
    assert "old (pre-Alembic) schema" in result.stderr and "alembic upgrade head" in result.stderr
    assert "failed_login_count" not in result.stderr and "Traceback" not in result.stderr
    assert "Unused-Password-2026" not in result.stdout + result.stderr
    assert "@" not in database_label(scratch_db)  # the label never carries the user name or password

    _alembic(scratch_db, "upgrade", "head")
    assert (await _status(scratch_db))["state"] == "current"
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        assert "failed_login_count" in _columns(conn, "users")
        assert conn.execute("SELECT member_id, name FROM users WHERE id = 'legacy-1'").fetchone() == ("LEGACY-1", "Legacy Student")

    # Now the command reaches the account lookup (there is no super administrator in this database).
    result = _cli(scratch_db)
    assert result.returncode == 1 and "There is no super administrator account" in result.stderr


def test_cli_on_an_empty_database_says_how_to_install(scratch_db):  # noqa: F811
    result = _cli(scratch_db)
    assert result.returncode == 1
    assert "has no tables yet" in result.stderr and "Traceback" not in result.stderr
