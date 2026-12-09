"""Shared pytest harness against an isolated native PostgreSQL cluster.

Each test session creates a brand-new database (never the application
database), migrates it with Alembic and resets data before every test while
preserving rows seeded by migrations (roles, email templates, news sources).

Connection details come from TEST_DATABASE_ADMIN_URL / TEST_DATABASE_URL, or
from .local-runtime/pg-test/test.env (created by scripts/test-db.sh).
"""

import os
import secrets
import uuid
from pathlib import Path

import psycopg
import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
TEST_ENV = REPO_ROOT / ".local-runtime" / "pg-test" / "test.env"


def _load_test_env() -> None:
    if TEST_ENV.exists():
        for line in TEST_ENV.read_text().splitlines():
            if "=" in line and not line.startswith("#"):
                key, value = line.split("=", 1)
                os.environ.setdefault(key.strip(), value.strip())


_load_test_env()
ADMIN_URL = os.environ.get("TEST_DATABASE_ADMIN_URL")
if not ADMIN_URL:
    raise RuntimeError("TEST_DATABASE_ADMIN_URL is not set; run scripts/test-db.sh start first.")
PRIMARY_DB = os.environ.get("PRIMARY_DATABASE_NAME", "ai_club_db")
DB_NAME = f"aiclub_pytest_{os.getpid()}_{secrets.token_hex(3)}"
TEST_URL = ADMIN_URL.rsplit("/", 1)[0] + "/" + DB_NAME
if DB_NAME == PRIMARY_DB or ":5433/" in TEST_URL:
    raise RuntimeError("Refusing to run tests against the primary application database.")

os.environ["DATABASE_URL"] = TEST_URL
# An ONLINE_DATABASE_URL (from the shell or .env.development) would otherwise take precedence: tests must
# never reach a hosted database.
os.environ["ONLINE_DATABASE_URL"] = ""
os.environ["APP_ENV"] = "test"
os.environ.setdefault("SESSION_SECRET", secrets.token_urlsafe(48))
os.environ["ALLOWED_ORIGINS"] = "http://testserver,http://127.0.0.1:5174"
os.environ["PUBLIC_SITE_URL"] = "http://127.0.0.1:5174"
os.environ["DB_POOL_SIZE"] = "10"

PRESERVED = {"schema_migrations", "alembic_version"}


def _create_and_migrate() -> list[str]:
    with psycopg.connect(ADMIN_URL, autocommit=True) as admin:
        admin.execute(f'CREATE DATABASE "{DB_NAME}"')
    from alembic.config import Config

    from alembic import command

    config = Config(str(REPO_ROOT / "backend" / "alembic.ini"))
    config.attributes["database_url"] = TEST_URL
    command.upgrade(config, "head")
    with psycopg.connect(TEST_URL, autocommit=True) as conn:
        tables = [row[0] for row in conn.execute("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename").fetchall()]
        seeded = [t for t in tables if t not in PRESERVED and conn.execute(f'SELECT EXISTS (SELECT 1 FROM "{t}")').fetchone()[0]]
        conn.execute("CREATE SCHEMA pytest_snapshot")
        for table in seeded:
            conn.execute(f'CREATE TABLE pytest_snapshot."{table}" AS TABLE public."{table}"')
        # Restore seeded tables parents-first.
        edges = conn.execute(
            """SELECT c.conrelid::regclass::text, c.confrelid::regclass::text FROM pg_constraint c
               WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace"""
        ).fetchall()
    order: list[str] = []
    pending = set(seeded)
    while pending:
        ready = sorted(t for t in pending if not any(child == t and parent in pending and parent != t for child, parent in edges))
        if not ready:
            ready = sorted(pending)
        order.extend(ready)
        pending -= set(ready)
    return order


SEED_ORDER = _create_and_migrate()
# Restoring a seeded table that is tracked for incremental backups fires its change trigger, which writes to
# backup_change_log. That log is therefore restored last, after clearing the rows those triggers just wrote, so every
# test starts from exactly the migrated state.
CHANGE_LOG = "backup_change_log"
if CHANGE_LOG in SEED_ORDER:
    SEED_ORDER = [table for table in SEED_ORDER if table != CHANGE_LOG] + [CHANGE_LOG]


def pytest_sessionfinish(session, exitstatus):
    if os.environ.get("KEEP_TEST_DATABASE") == "1":
        return
    with psycopg.connect(ADMIN_URL, autocommit=True) as admin:
        admin.execute(f'DROP DATABASE IF EXISTS "{DB_NAME}" WITH (FORCE)')


def reset_database() -> None:
    with psycopg.connect(TEST_URL, autocommit=True) as conn:
        tables = [row[0] for row in conn.execute("SELECT tablename FROM pg_tables WHERE schemaname = 'public'").fetchall() if row[0] not in PRESERVED]
        if tables:
            conn.execute("TRUNCATE " + ", ".join(f'public."{t}"' for t in tables) + " RESTART IDENTITY CASCADE")
        for table in SEED_ORDER:
            if table == CHANGE_LOG:
                conn.execute(f'TRUNCATE public."{CHANGE_LOG}" RESTART IDENTITY')
            conn.execute(f'INSERT INTO public."{table}" SELECT * FROM pytest_snapshot."{table}"')
        # Restored rows keep their ids; move each restored table's sequence past them.
        for table in SEED_ORDER:
            for (column,) in conn.execute(
                """SELECT a.attname FROM pg_attribute a WHERE a.attrelid = %s::regclass AND a.attnum > 0 AND NOT a.attisdropped
                     AND pg_get_serial_sequence(%s, a.attname) IS NOT NULL""",
                (f'public."{table}"', f'public."{table}"'),
            ).fetchall():
                conn.execute(
                    f"""SELECT setval(pg_get_serial_sequence(%s, %s), COALESCE((SELECT max("{column}") FROM public."{table}"), 0) + 1, false)""",
                    (f'public."{table}"', column),
                )


@pytest.fixture(scope="session", autouse=True)
async def dispose_engine():
    yield
    from app.core.database import engine

    await engine.dispose()


@pytest.fixture(autouse=True)
def clean_database():
    reset_database()
    yield


@pytest.fixture
def db_url() -> str:
    return TEST_URL


@pytest.fixture
def sql():
    """Synchronous helper for arranging and asserting database state."""
    conn = psycopg.connect(TEST_URL, autocommit=True)

    def run(query: str, params: tuple | dict | None = None, fetch: str = "all"):
        cursor = conn.execute(query, params)
        if cursor.description is None:
            return None
        return cursor.fetchone() if fetch == "one" else cursor.fetchall()

    yield run
    conn.close()


@pytest.fixture
async def client():
    import httpx

    from app.main import app

    transport = httpx.ASGITransport(app=app, client=("127.0.0.1", 50000))
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as http:
        yield ApiClient(http)


class ApiClient:
    """Cookie-preserving client that performs the CSRF double-submit like the SPA."""

    def __init__(self, http):
        self.http = http
        self.csrf: str | None = None

    async def _token(self) -> str:
        if not self.csrf:
            response = await self.http.get("/api/v1/auth/csrf")
            self.csrf = response.json()["csrfToken"]
        return self.csrf

    async def request(self, method: str, url: str, **kwargs):
        headers = dict(kwargs.pop("headers", {}) or {})
        if method.upper() not in {"GET", "HEAD", "OPTIONS"}:
            headers.setdefault("X-CSRF-Token", await self._token())
            headers.setdefault("Origin", "http://testserver")
        return await self.http.request(method, url, headers=headers, **kwargs)

    async def get(self, url: str, **kwargs):
        return await self.request("GET", url, **kwargs)

    async def post(self, url: str, **kwargs):
        return await self.request("POST", url, **kwargs)

    async def put(self, url: str, **kwargs):
        return await self.request("PUT", url, **kwargs)

    async def patch(self, url: str, **kwargs):
        return await self.request("PATCH", url, **kwargs)

    async def delete(self, url: str, **kwargs):
        return await self.request("DELETE", url, **kwargs)

    async def login(self, identifier: str, password: str):
        response = await self.post("/api/v1/auth/login", json={"identifier": identifier, "password": password})
        assert response.status_code == 200, response.text
        return response.json()["user"]


@pytest.fixture
def make_user(sql):
    """Create an account directly in the database. Returns (user_dict, password)."""
    from app.core.permissions import SYSTEM_ROLES
    from app.core.security import hash_node_scrypt

    presets = {role["key"]: role for role in SYSTEM_ROLES}

    def create(
        role_key: str = "student",
        *,
        member_id: str | None = None,
        email: str | None = None,
        name: str | None = None,
        password: str = "Correct-Horse-42!",
        status: str = "active",
        must_change_password: bool = False,
        permissions: list[str] | None = None,
        roll_number: str | None = None,
        department: str = "AI&DS",
        academic_year: int = 2,
        batch: str = "2024-2028",
        section: str = "A",
    ) -> tuple[dict, str]:
        import json

        preset = presets[role_key]
        user_id = str(uuid.uuid4())
        member_id = member_id or f"{'STU' if preset['base_role'] == 'student' else 'ADM'}-{uuid.uuid4().hex[:6].upper()}"
        email = email if email is not None else f"{member_id.lower()}@example.test"
        perms = permissions if permissions is not None else preset["permissions"]
        sql(
            """INSERT INTO users (id, member_id, email, name, password_hash, role, role_key, status, permissions,
                 must_change_password, created_at, updated_at, roll_number)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s::jsonb,%s,NOW(),NOW(),%s)""",
            (
                user_id,
                member_id,
                email,
                name or f"Test {role_key}",
                hash_node_scrypt(password, secrets.token_hex(16)),
                preset["base_role"],
                role_key,
                status,
                json.dumps(perms),
                must_change_password,
                roll_number,
            ),
        )
        if preset["base_role"] == "student":
            sql(
                """INSERT INTO student_profiles (user_id, department, academic_year, description, batch, section, team,
                     academic_roll_number, created_at, updated_at)
                   VALUES (%s,%s,%s,'',%s,%s,'',%s,NOW(),NOW())""",
                (user_id, department, academic_year, batch, section, roll_number or ""),
            )
        return {"id": user_id, "member_id": member_id, "email": email, "role": preset["base_role"]}, password

    return create
