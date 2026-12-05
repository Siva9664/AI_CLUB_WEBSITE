"""Async PostgreSQL access.

The schema predates the FastAPI service, so handlers use SQLAlchemy Core with
explicit SQL (``text()``) against the existing tables instead of ORM models.
"""

import json
from collections.abc import AsyncIterator, Mapping, Sequence
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import settings

engine: AsyncEngine = create_async_engine(
    settings.database_url,
    pool_pre_ping=True,
    pool_size=settings.db_pool_size,
    max_overflow=settings.db_max_overflow,
    pool_timeout=settings.db_pool_timeout_seconds,
    pool_recycle=settings.db_pool_recycle_seconds,
    pool_use_lifo=True,
    connect_args={"options": "-c timezone=UTC"},
)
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
