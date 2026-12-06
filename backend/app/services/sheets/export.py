"""Exported columns and the read-only query that produces them."""

import hashlib
import json
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import rows

COLUMNS = [
    "user_id", "member_id", "register_number", "name", "email", "role", "department", "academic_year",
    "batch", "section", "groups", "status", "updated_at",
]
FORBIDDEN_FRAGMENTS = ("password", "hash", "token", "session", "answer", "access_code", "secret", "credential", "permission")
MAX_ROWS = 20000

EXPORT_SQL = """
SELECT u.id AS user_id, u.member_id,
       COALESCE(NULLIF(sp.academic_roll_number, ''), u.roll_number, '') AS register_number,
       u.name, u.email, u.role_key AS role,
       COALESCE(sp.department, '') AS department,
       sp.academic_year AS academic_year,
       COALESCE(sp.batch, '') AS batch, COALESCE(sp.section, '') AS section,
       COALESCE((SELECT string_agg(g.name, ', ' ORDER BY g.name)
                   FROM assessment_group_members m JOIN assessment_student_groups g ON g.id = m.group_id
                  WHERE m.student_id = u.id), '') AS groups,
       u.status AS status, u.updated_at AS updated_at
  FROM users u LEFT JOIN student_profiles sp ON sp.user_id = u.id
 WHERE u.role IN ('student', 'admin') AND u.member_id IS NOT NULL AND u.member_id <> ''
 ORDER BY u.member_id
"""
EXPORT_SUBSET_SQL = EXPORT_SQL.replace(" ORDER BY u.member_id", " AND u.id = ANY(:ids) ORDER BY u.member_id")


def assert_safe_columns() -> None:
    for column in COLUMNS:
        if any(fragment in column.lower() for fragment in FORBIDDEN_FRAGMENTS):
            raise RuntimeError(f"column {column!r} must never be exported")


def _cell(value: Any) -> str:
    if value is None:
        return ""
    return value.isoformat() if hasattr(value, "isoformat") else str(value)


def to_values(record: dict[str, Any]) -> list[str]:
    return [_cell(record.get(column)) for column in COLUMNS]


def row_hash(values: list[str]) -> str:
    return hashlib.sha256(json.dumps(values, separators=(",", ":")).encode()).hexdigest()


async def load_export(db: AsyncSession, user_ids: list[str] | None = None) -> tuple[dict[str, list[str]], bool]:
    """user_id -> cell values (ordered by member_id), plus whether the export was truncated."""
    assert_safe_columns()
    if user_ids is None:
        records = await rows(db, EXPORT_SQL)
    else:
        records = await rows(db, EXPORT_SUBSET_SQL, {"ids": list(user_ids)})
    truncated = len(records) > MAX_ROWS
    return {r["user_id"]: to_values(r) for r in records[:MAX_ROWS]}, truncated
