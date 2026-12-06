"""Synchronous database helpers for the backup worker threads (one psycopg connection per job)."""

import json
import re
import uuid
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

import psycopg
from psycopg.rows import dict_row

from app.core.audit import SENSITIVE_KEYS
from app.core.config import settings

CREDENTIALS_RE = re.compile(r"://[^@/\s]*@")


def connect(url: str | None = None, autocommit: bool = True) -> psycopg.Connection:
    return psycopg.connect(url or settings.libpq_database_url, autocommit=autocommit, row_factory=dict_row)


def libpq_env(url: str) -> dict[str, str]:
    """PG* variables for a connection URL, so passwords never appear on a command line."""
    parsed = urlparse(url.replace("postgresql+psycopg://", "postgresql://", 1))
    query = {key: values[0] for key, values in parse_qs(parsed.query).items()}
    env: dict[str, str] = {}
    host = query.get("host") or parsed.hostname
    if host:
        env["PGHOST"] = host
    if parsed.port:
        env["PGPORT"] = str(parsed.port)
    if parsed.username:
        env["PGUSER"] = unquote(parsed.username)
    if parsed.password:
        env["PGPASSWORD"] = unquote(parsed.password)
    if parsed.path.strip("/"):
        env["PGDATABASE"] = unquote(parsed.path.strip("/"))
    if "sslmode" in query:
        env["PGSSLMODE"] = query["sslmode"]
    return env


def clean_error(value: object) -> str:
    return CREDENTIALS_RE.sub("://***@", str(value)).strip()[:1000]


def audit_sync(
    conn: psycopg.Connection,
    actor_id: str | None,
    action: str,
    entity_type: str,
    entity_id: str | None = None,
    details: dict[str, Any] | None = None,
    status: str = "success",
) -> None:
    """Append an activity log row on ``conn`` (never raises into the caller's job)."""
    safe = {k: ("[redacted]" if k.lower() in SENSITIVE_KEYS else v) for k, v in (details or {}).items()}
    try:
        conn.execute(
            """INSERT INTO activity_logs (id, actor_id, action, entity_type, entity_id, details, status, created_at)
               VALUES (%s, %s, %s, %s, %s, %s::jsonb, %s, NOW())""",
            (str(uuid.uuid4()), actor_id, action, entity_type, entity_id, json.dumps(safe, default=str), status),
        )
    except psycopg.Error:
        pass
