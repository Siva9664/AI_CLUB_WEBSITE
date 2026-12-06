"""Exported columns and the read-only query that produces them."""

import hashlib
import json
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import rows

# Students worksheet (also the format accepted by account recovery).
COLUMNS = [
    "user_id",
    "member_id",
    "register_number",
    "name",
    "email",
    "role",
    "department",
    "academic_year",
    "batch",
    "section",
    "groups",
    "status",
    "updated_at",
]
ADMIN_COLUMNS = ["user_id", "member_id", "name", "email", "role", "status", "updated_at"]
GROUP_COLUMNS = ["group_id", "name", "description", "batch", "member_count", "member_ids", "created_at"]
SHEETS = ("students", "administrators", "groups")
HEADERS = {"students": COLUMNS, "administrators": ADMIN_COLUMNS, "groups": GROUP_COLUMNS}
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
       u.status AS status, u.updated_at AS updated_at, u.role AS base_role
  FROM users u LEFT JOIN student_profiles sp ON sp.user_id = u.id
 WHERE u.role IN ('student', 'admin') AND u.member_id IS NOT NULL AND u.member_id <> ''
 ORDER BY u.member_id
"""
EXPORT_SUBSET_SQL = EXPORT_SQL.replace(" ORDER BY u.member_id", " AND u.id = ANY(:ids) ORDER BY u.member_id")


def assert_safe_columns() -> None:
    for column in (*COLUMNS, *ADMIN_COLUMNS, *GROUP_COLUMNS):
        if any(fragment in column.lower() for fragment in FORBIDDEN_FRAGMENTS):
            raise RuntimeError(f"column {column!r} must never be exported")


def _cell(value: Any) -> str:
    if value is None:
        return ""
    return value.isoformat() if hasattr(value, "isoformat") else str(value)


def to_values(record: dict[str, Any], columns: list[str] = COLUMNS) -> list[str]:
    return [_cell(record.get(column)) for column in columns]


def sheet_of(record: dict[str, Any]) -> str:
    return "students" if record["base_role"] == "student" else "administrators"


def row_hash(values: list[str]) -> str:
    return hashlib.sha256(json.dumps(values, separators=(",", ":")).encode()).hexdigest()


GROUPS_SQL = """
SELECT g.id AS group_id, g.name, g.description, COALESCE(g.batch, '') AS batch,
       (SELECT count(*) FROM assessment_group_members m WHERE m.group_id = g.id) AS member_count,
       COALESCE((SELECT string_agg(u.member_id, ', ' ORDER BY u.member_id)
                   FROM assessment_group_members m JOIN users u ON u.id = m.student_id
                  WHERE m.group_id = g.id), '') AS member_ids,
       g.created_at
  FROM assessment_student_groups g ORDER BY lower(g.name)
"""


async def load_export(db: AsyncSession, user_ids: list[str] | None = None) -> tuple[dict[str, tuple[str, list[str]]], bool]:
    """user_id -> (worksheet key, cell values), ordered by member_id, plus whether the export was truncated."""
    assert_safe_columns()
    if user_ids is None:
        records = await rows(db, EXPORT_SQL)
    else:
        records = await rows(db, EXPORT_SUBSET_SQL, {"ids": list(user_ids)})
    truncated = len(records) > MAX_ROWS
    out: dict[str, tuple[str, list[str]]] = {}
    for record in records[:MAX_ROWS]:
        sheet = sheet_of(record)
        out[record["user_id"]] = (sheet, to_values(record, HEADERS[sheet]))
    return out, truncated


async def load_groups(db: AsyncSession) -> dict[str, list[str]]:
    """group_id -> cell values for the Student Groups worksheet."""
    return {r["group_id"]: to_values(r, GROUP_COLUMNS) for r in (await rows(db, GROUPS_SQL))[:MAX_ROWS]}


async def load_students(db: AsyncSession, user_ids: list[str]) -> dict[str, list[str]]:
    """Student-format rows (``COLUMNS``) for the given ids, whatever their role; used by account recovery."""
    records = await rows(db, EXPORT_SUBSET_SQL, {"ids": list(user_ids)})
    return {r["user_id"]: to_values(r) for r in records}
