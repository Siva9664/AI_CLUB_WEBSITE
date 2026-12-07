"""Async PostgreSQL access.

The schema predates the FastAPI service, so handlers use SQLAlchemy Core with
explicit SQL (``text()``) against the existing tables instead of ORM models.
"""

import json
from collections.abc import AsyncIterator, Mapping, Sequence
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.core.config import Settings, settings


def engine_options(config: Settings) -> dict[str, Any]:
    """Connection settings for the server type: a long-lived pool on a normal server, no pool on serverless
    hosting (Vercel), and no prepared statements or startup options behind a transaction-pooling proxy."""
    connect_args: dict[str, Any] = {}
    if config.use_prepared_statements:
        connect_args["options"] = "-c timezone=UTC"
    else:
        # Poolers reject or lose per-connection settings; hosted PostgreSQL defaults to UTC.
        connect_args["prepare_threshold"] = None
    options: dict[str, Any] = {"pool_pre_ping": True, "connect_args": connect_args}
    if config.serverless:
        options["poolclass"] = NullPool
    else:
        options.update(
            pool_size=config.db_pool_size,
            max_overflow=config.db_max_overflow,
            pool_timeout=config.db_pool_timeout_seconds,
            pool_recycle=config.db_pool_recycle_seconds,
            pool_use_lifo=True,
        )
    return options


engine: AsyncEngine = create_async_engine(settings.database_url, **engine_options(settings))
SessionFactory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)


async def get_session() -> AsyncIterator[AsyncSession]:
    async with SessionFactory() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise


async def database_probe() -> None:
    async with engine.connect() as connection:
        await connection.execute(text("SELECT 1"))


Executor = AsyncSession | AsyncConnection


async def rows(db: Executor, sql: str, params: Mapping[str, Any] | None = None) -> list[dict[str, Any]]:
    result = await db.execute(text(sql), dict(params or {}))
    return [dict(row) for row in result.mappings().all()]


async def one(db: Executor, sql: str, params: Mapping[str, Any] | None = None) -> dict[str, Any] | None:
    result = await db.execute(text(sql), dict(params or {}))
    row = result.mappings().first()
    return dict(row) if row is not None else None


async def scalar(db: Executor, sql: str, params: Mapping[str, Any] | None = None) -> Any:
    result = await db.execute(text(sql), dict(params or {}))
    return result.scalar()


async def execute(db: Executor, sql: str, params: Mapping[str, Any] | Sequence[Mapping[str, Any]] | None = None) -> int:
    result = await db.execute(text(sql), params if isinstance(params, list) else dict(params or {}))
    return result.rowcount or 0


def as_json(value: Any) -> str:
    """Serialise a value for a JSON/JSONB or legacy TEXT-JSON column."""
    return json.dumps(value, separators=(",", ":"), default=str)


def from_json(value: Any, fallback: Any = None) -> Any:
    if value is None:
        return fallback
    if isinstance(value, (list, dict)):
        return value
    try:
        return json.loads(value)
    except (TypeError, ValueError):
        return fallback
