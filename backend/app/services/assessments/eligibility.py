"""Eligibility rules and student groups.

A rule set is the union of: all active students, explicit student ids, member
ID / register number identifiers, student-group members, and one attribute
filter (department AND academic year AND batch AND section; each list is
OR-ed internally and empty lists do not restrict). Only active students are
ever eligible. The resolved roster is materialised into
``assessment_assigned_students`` at publication (and on every eligibility
update), so student listing and live monitoring are simple indexed joins.
"""

import csv
import io
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import execute, rows, scalar
from app.services.assessments.common import problem


def _clean_list(values: Any) -> Any:
    if not isinstance(values, list):
        return values
    seen: dict[str, str] = {}
    for value in values:
        text = " ".join(str(value).split())
        if text and text.casefold() not in seen:
            seen[text.casefold()] = text
    return list(seen.values())


class EligibilityConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    all_students: bool = False
    student_ids: list[str] = Field(default_factory=list, max_length=10000)
    identifiers: list[str] = Field(default_factory=list, max_length=10000)
    group_ids: list[str] = Field(default_factory=list, max_length=200)
    departments: list[str] = Field(default_factory=list, max_length=50)
    academic_years: list[int] = Field(default_factory=list, max_length=6)
    batches: list[str] = Field(default_factory=list, max_length=50)
    sections: list[str] = Field(default_factory=list, max_length=50)

    @field_validator("student_ids", "identifiers", "group_ids", "departments", "batches", "sections", mode="before")
    @classmethod
    def _dedupe(cls, value: Any) -> Any:
        return _clean_list(value)

    @field_validator("academic_years")
    @classmethod
    def _years(cls, value: list[int]) -> list[int]:
        if any(year < 1 or year > 6 for year in value):
            raise ValueError("Academic years must be between 1 and 6.")
        return sorted(set(value))

    def has_filter(self) -> bool:
        return bool(self.departments or self.academic_years or self.batches or self.sections)

    def is_empty(self) -> bool:
        return not (self.all_students or self.student_ids or self.identifiers or self.group_ids or self.has_filter())


ACTIVE_STUDENTS = """
FROM users u LEFT JOIN student_profiles p ON p.user_id = u.id
WHERE u.role = 'student' AND u.status = 'active'
"""


async def resolve(db: AsyncSession, rules: EligibilityConfig) -> tuple[list[str], list[str]]:
    """Return (student ids, problems). Unknown ids, identifiers and groups are problems."""
    issues: list[str] = []
    if rules.is_empty():
        return [], ["Choose who may take this assessment (students, IDs, groups or filters)."]
    if rules.student_ids:
        found = {row["id"] for row in await rows(db, "SELECT u.id " + ACTIVE_STUDENTS + " AND u.id = ANY(:ids)", {"ids": rules.student_ids})}
        unknown = [sid for sid in rules.student_ids if sid not in found]
        if unknown:
            issues.append(f"{len(unknown)} selected student(s) are unknown or inactive: {', '.join(unknown[:20])}.")
    if rules.identifiers:
        lowered = [identifier.lower() for identifier in rules.identifiers]
        matched = await rows(
            db,
            """SELECT lower(u.member_id) AS member_id, lower(coalesce(p.academic_roll_number, '')) AS roll,
                      lower(coalesce(u.roll_number, '')) AS user_roll """
            + ACTIVE_STUDENTS
            + """ AND (lower(u.member_id) = ANY(:ids) OR lower(coalesce(p.academic_roll_number, '')) = ANY(:ids)
                     OR lower(coalesce(u.roll_number, '')) = ANY(:ids))""",
            {"ids": lowered},
        )
        known = set()
        for row in matched:
            known.update({row["member_id"], row["roll"], row["user_roll"]})
        unknown = [identifier for identifier in rules.identifiers if identifier.lower() not in known]
        if unknown:
            issues.append(f"{len(unknown)} member ID / register number(s) match no active student: {', '.join(unknown[:20])}.")
    if rules.group_ids:
        found = {row["id"] for row in await rows(db, "SELECT id FROM assessment_student_groups WHERE id = ANY(:ids)", {"ids": rules.group_ids})}
        unknown = [gid for gid in rules.group_ids if gid not in found]
        if unknown:
            issues.append(f"Unknown student group(s): {', '.join(unknown)}.")
    clauses = []
    params: dict[str, Any] = {}
    if rules.all_students:
        clauses.append("TRUE")
    if rules.student_ids:
        clauses.append("u.id = ANY(:student_ids)")
        params["student_ids"] = rules.student_ids
    if rules.identifiers:
        clauses.append("""(lower(u.member_id) = ANY(:identifiers) OR lower(coalesce(p.academic_roll_number, '')) = ANY(:identifiers)
                           OR lower(coalesce(u.roll_number, '')) = ANY(:identifiers))""")
        params["identifiers"] = [identifier.lower() for identifier in rules.identifiers]
    if rules.group_ids:
        clauses.append("EXISTS (SELECT 1 FROM assessment_group_members m WHERE m.student_id = u.id AND m.group_id = ANY(:group_ids))")
        params["group_ids"] = rules.group_ids
    if rules.has_filter():
        parts = []
        if rules.departments:
            parts.append("lower(coalesce(p.department, '')) = ANY(:departments)")
            params["departments"] = [value.lower() for value in rules.departments]
        if rules.academic_years:
            parts.append("p.academic_year = ANY(:years)")
            params["years"] = rules.academic_years
        if rules.batches:
            parts.append("lower(coalesce(p.batch, '')) = ANY(:batches)")
            params["batches"] = [value.lower() for value in rules.batches]
        if rules.sections:
            parts.append("lower(coalesce(p.section, '')) = ANY(:sections)")
            params["sections"] = [value.lower() for value in rules.sections]
        clauses.append("(" + " AND ".join(parts) + ")")
    ids = [row["id"] for row in await rows(db, "SELECT u.id " + ACTIVE_STUDENTS + " AND (" + " OR ".join(clauses) + ") ORDER BY u.id", params)]
    if not ids and not issues:
        issues.append("No active students match the eligibility rules.")
    return ids, issues


async def materialise(db: AsyncSession, assessment_id: str, student_ids: list[str]) -> None:
    await execute(
        db,
        "DELETE FROM assessment_assigned_students WHERE assessment_id = :id AND NOT (student_id = ANY(:ids))",
        {"id": assessment_id, "ids": student_ids},
    )
    await execute(
        db,
        """INSERT INTO assessment_assigned_students (assessment_id, student_id)
           SELECT :id, unnest(CAST(:ids AS text[])) ON CONFLICT DO NOTHING""",
        {"id": assessment_id, "ids": student_ids},
    )


ELIGIBLE_SQL = """
(CASE WHEN a.assignment_mode = 'legacy'
      THEN (a.eligibility_year IS NULL OR a.eligibility_year = p.academic_year)
      ELSE EXISTS (SELECT 1 FROM assessment_assigned_students s WHERE s.assessment_id = a.id AND s.student_id = u.id) END)
"""


async def is_eligible(db: AsyncSession, assessment: dict, student_id: str) -> bool:
    return bool(
        await scalar(
            db,
            "SELECT "
            + ELIGIBLE_SQL
            + """ FROM assessments a, users u LEFT JOIN student_profiles p ON p.user_id = u.id
           WHERE a.id = :a AND u.id = :s AND u.role = 'student' AND u.status = 'active'""",
            {"a": assessment["id"], "s": student_id},
        )
    )


def roster_sql(extra_columns: str = "") -> str:
    """Eligible active students of assessment :assessment_id (legacy year rule or materialised list)."""
    return f"""
SELECT u.id AS student_id, u.name, u.member_id, coalesce(p.academic_roll_number, '') AS register_number,
       coalesce(p.department, '') AS department, p.academic_year, coalesce(p.batch, '') AS batch,
       coalesce(p.section, '') AS section {extra_columns}
FROM assessments a
JOIN users u ON u.role = 'student' AND u.status = 'active'
LEFT JOIN student_profiles p ON p.user_id = u.id
WHERE a.id = :assessment_id AND {ELIGIBLE_SQL}
"""


# ------------------------------------------------------------------ groups


class GroupIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=1000)
    batch: str = Field(default="", max_length=60)
    student_ids: list[str] = Field(default_factory=list, max_length=5000)
    identifiers: list[str] = Field(default_factory=list, max_length=5000)

    @field_validator("name", "description", "batch", mode="before")
    @classmethod
    def _strip(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value

    @field_validator("student_ids", "identifiers", mode="before")
    @classmethod
    def _dedupe(cls, value: Any) -> Any:
        return _clean_list(value)


async def resolve_members(db: AsyncSession, group: GroupIn) -> list[str]:
    rules = EligibilityConfig(student_ids=group.student_ids, identifiers=group.identifiers)
    if rules.is_empty():
        return []
    ids, issues = await resolve(db, rules)
    if issues:
        raise problem(422, " ".join(issues), "VALIDATION_ERROR", issues=issues)
    return ids


async def group_rows(db: AsyncSession, group_id: str | None = None) -> list[dict]:
    return await rows(
        db,
        """SELECT g.id, g.name, g.description, g.batch, g.created_at,
                  coalesce(array_agg(m.student_id ORDER BY m.student_id) FILTER (WHERE m.student_id IS NOT NULL), '{}') AS student_ids
           FROM assessment_student_groups g LEFT JOIN assessment_group_members m ON m.group_id = g.id
           WHERE (CAST(:id AS text) IS NULL OR g.id = :id)
           GROUP BY g.id ORDER BY lower(g.name)""",
        {"id": group_id},
    )


# -------------------------------------------------------------- identifier files

ID_HEADERS = {"studentid", "memberid", "registernumber", "registerno", "rollnumber", "rollno", "email", "id", "identifier"}
MAX_IDENTIFIERS = 5000
MAX_ID_FILE_BYTES = 2 * 1024 * 1024


def read_identifiers(filename: str, content: bytes) -> list[str]:
    """Member IDs / register numbers from a one-column (or headed) CSV or XLSX file."""
    if not content:
        raise problem(422, "The uploaded file is empty.", "IMPORT_INVALID")
    if len(content) > MAX_ID_FILE_BYTES:
        raise problem(413, "The file must be at most 2 MB.", "IMPORT_TOO_LARGE")
    name = (filename or "").lower()
    if name.endswith(".csv"):
        try:
            table = [list(record) for record in csv.reader(io.StringIO(content.decode("utf-8-sig")))]
        except UnicodeDecodeError as error:
            raise problem(422, "CSV files must be UTF-8 encoded.", "IMPORT_INVALID") from error
    elif name.endswith(".xlsx"):
        from openpyxl import load_workbook

        try:
            workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
            table = [
                ["" if cell is None else str(cell) for cell in record]
                for record in workbook.worksheets[0].iter_rows(max_row=MAX_IDENTIFIERS + 2, values_only=True)
            ]
            workbook.close()
        except Exception as error:  # noqa: BLE001 - any parser failure means an unreadable workbook
            raise problem(422, "The XLSX file could not be read.", "IMPORT_INVALID") from error
    else:
        raise problem(422, "Upload a .csv or .xlsx file.", "IMPORT_INVALID")
    column, start = 0, 0
    if table:
        headings = ["".join(ch for ch in cell.lower() if ch.isalnum()) for cell in table[0]]
        for index, heading in enumerate(headings):
            if heading in ID_HEADERS:
                column, start = index, 1
                break
    values = [record[column].strip() for record in table[start:] if len(record) > column and record[column].strip()]
    if not values:
        raise problem(422, "The file contains no student IDs or register numbers.", "IMPORT_INVALID")
    if len(values) > MAX_IDENTIFIERS:
        raise problem(422, f"Import at most {MAX_IDENTIFIERS} IDs at a time.", "IMPORT_TOO_LARGE")
    return values


async def match_identifiers(db: AsyncSession, identifiers: list[str]) -> dict:
    """Resolve identifiers to active students: {student_ids, unknown, duplicates, total}."""
    found = await rows(
        db,
        """SELECT u.id, lower(u.member_id) AS member_id, lower(coalesce(p.academic_roll_number, '')) AS roll,
                  lower(coalesce(u.roll_number, '')) AS user_roll, lower(coalesce(u.email, '')) AS email """
        + ACTIVE_STUDENTS
        + """ AND (lower(u.member_id) = ANY(:ids) OR lower(coalesce(p.academic_roll_number, '')) = ANY(:ids)
                 OR lower(coalesce(u.roll_number, '')) = ANY(:ids) OR lower(coalesce(u.email, '')) = ANY(:ids))""",
        {"ids": [identifier.lower() for identifier in identifiers]},
    )
    index: dict[str, str] = {}
    for row in found:
        for key in (row["member_id"], row["roll"], row["user_roll"], row["email"]):
            if key:
                index.setdefault(key, row["id"])
    ids: list[str] = []
    unknown: list[str] = []
    duplicates: list[str] = []
    seen: set[str] = set()
    for identifier in identifiers:
        student_id = index.get(identifier.lower())
        if not student_id:
            unknown.append(identifier)
        elif student_id in seen:
            duplicates.append(identifier)
        else:
            seen.add(student_id)
            ids.append(student_id)
    return {"student_ids": ids, "unknown": unknown, "duplicates": duplicates, "total": len(identifiers)}
