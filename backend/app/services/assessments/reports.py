"""Cross-assessment reporting for staff: overview analytics, result listings, student reports and attempt reports.

Scope: every assessment that is not a draft (both engines). A student "belongs" to an assessment when they are eligible
(legacy year rule or the materialised list) or have an attempt. A result is the latest *evaluated* attempt of a student
for an assessment; evaluation is complete when every answer has a grade (legacy rows: when they were graded).
Percentages are exact (4 dp, ROUND_HALF_UP). Pass/fail follows each assessment's own pass rule; assessments without a
rule do not count towards pass rates.
"""

import csv
import io
from collections import defaultdict
from datetime import date
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import one, rows
from app.services.assessments import attempts, clock, results
from app.services.assessments.common import FOUR_PLACES, dec, iso, num, percentage, problem
from app.services.assessments.eligibility import ELIGIBLE_SQL
from app.services.assessments.importer import csv_safe, to_csv, to_xlsx

RESULT_STATUSES = ("not_started", "in_progress", "pending_evaluation", "evaluated", "released")
MAX_EXPORT_ROWS = 20000
MAX_PDF_ROWS = 2000


class ReportFilters(BaseModel):
    model_config = ConfigDict(extra="forbid")
    department: str | None = Field(default=None, max_length=120)
    academic_year: int | None = Field(default=None, ge=1, le=6)
    batch: str | None = Field(default=None, max_length=60)
    section: str | None = Field(default=None, max_length=60)
    category: str | None = Field(default=None, max_length=100)
    assessment_id: str | None = Field(default=None, max_length=64)
    search: str | None = Field(default=None, max_length=200)
    date_from: date | None = None
    date_to: date | None = None
    status: Literal["not_started", "in_progress", "pending_evaluation", "evaluated", "released"] | None = None

    def check(self) -> "ReportFilters":
        if self.date_from and self.date_to and self.date_from > self.date_to:
            raise problem(422, "The end date must not be before the start date.", "VALIDATION_ERROR")
        return self


EVALUATED_SQL = """(t.status = 'submitted' AND t.obtained_marks IS NOT NULL
  AND (t.evaluation_completed_at IS NOT NULL OR (t.engine_version = 1 AND t.graded_at IS NOT NULL)))"""

SCOPE_SQL = """
SELECT a.* FROM assessments a
WHERE a.status <> 'draft'
  AND (CAST(:category AS text) IS NULL OR a.category = :category)
  AND (CAST(:assessment_id AS text) IS NULL OR a.id = :assessment_id)
  AND (CAST(:date_from AS date) IS NULL OR CAST(coalesce(a.start_at, a.created_at) AT TIME ZONE 'UTC' AS date) >= CAST(:date_from AS date))
  AND (CAST(:date_to AS date) IS NULL OR CAST(coalesce(a.start_at, a.created_at) AT TIME ZONE 'UTC' AS date) <= CAST(:date_to AS date))
"""

STUDENT_FILTER_SQL = """
  AND (CAST(:student_id AS text) IS NULL OR u.id = :student_id)
  AND (CAST(:department AS text) IS NULL OR lower(coalesce(p.department, '')) = lower(:department))
  AND (CAST(:academic_year AS integer) IS NULL OR p.academic_year = :academic_year)
  AND (CAST(:batch AS text) IS NULL OR lower(coalesce(p.batch, '')) = lower(:batch))
  AND (CAST(:section AS text) IS NULL OR lower(coalesce(p.section, '')) = lower(:section))
  AND (CAST(:search AS text) IS NULL OR u.name ILIKE :search ESCAPE '\\' OR u.member_id ILIKE :search ESCAPE '\\'
       OR coalesce(p.academic_roll_number, '') ILIKE :search ESCAPE '\\')
"""

STUDENT_COLUMNS = """u.id AS student_id, u.name, u.member_id, u.status AS student_status,
  coalesce(p.academic_roll_number, '') AS register_number, coalesce(p.department, '') AS department, p.academic_year,
  coalesce(p.batch, '') AS batch, coalesce(p.section, '') AS section"""

ROWS_SQL = f"""
WITH scope AS ({SCOPE_SQL}),
pairs AS (
  SELECT a.id AS assessment_id, u.id AS student_id
  FROM scope a JOIN users u ON u.role = 'student' AND u.status = 'active' LEFT JOIN student_profiles p ON p.user_id = u.id
  WHERE {ELIGIBLE_SQL}
  UNION
  SELECT t.assessment_id, t.student_id FROM assessment_attempts t JOIN scope a ON a.id = t.assessment_id)
SELECT x.assessment_id, a.title, a.category, a.status AS assessment_status, a.engine_version, a.start_at, a.end_at,
       a.created_at AS assessment_created_at, coalesce(a.max_marks, a.total_points) AS assessment_max, a.passing_marks,
       a.passing_percentage, a.results_published_at,
       {STUDENT_COLUMNS},
       t.id AS attempt_id, t.attempt_number, t.status, t.submission_reason, t.started_at, t.submitted_at, t.obtained_marks,
       t.max_marks, {EVALUATED_SQL} AS evaluated
FROM pairs x JOIN scope a ON a.id = x.assessment_id JOIN users u ON u.id = x.student_id
LEFT JOIN student_profiles p ON p.user_id = u.id
LEFT JOIN assessment_attempts t ON t.assessment_id = x.assessment_id AND t.student_id = x.student_id
WHERE TRUE {STUDENT_FILTER_SQL}
ORDER BY lower(u.name), u.member_id, coalesce(a.start_at, a.created_at), a.id, t.attempt_number
"""


def _params(filters: ReportFilters, student_id: str | None = None) -> dict:
    search = None
    if filters.search and filters.search.strip():
        escaped = filters.search.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        search = f"%{escaped}%"
    blank = lambda value: value.strip() or None if isinstance(value, str) else value  # noqa: E731
    return {
        "category": blank(filters.category),
        "assessment_id": blank(filters.assessment_id),
        "date_from": filters.date_from,
        "date_to": filters.date_to,
        "student_id": student_id,
        "department": blank(filters.department),
        "academic_year": filters.academic_year,
        "batch": blank(filters.batch),
        "section": blank(filters.section),
        "search": search,
    }


# --------------------------------------------------------------- row model


def _passed(obtained: Any, maximum: Any, row: dict) -> bool | None:
    if obtained is None:
        return None
    if row.get("passing_marks") is not None:
        return dec(obtained) >= dec(row["passing_marks"])
    if row.get("passing_percentage") is not None and maximum is not None and dec(maximum) > 0:
        return dec(obtained) * 100 >= dec(row["passing_percentage"]) * dec(maximum)
    return None


def _status(row: dict) -> str:
    if row["attempt_id"] is None:
        return "not_started"
    if row["status"] == "in_progress":
        return "in_progress"
    if not row["evaluated"]:
        return "pending_evaluation"
    return "released" if row["results_published_at"] is not None else "evaluated"


def _record(row: dict) -> dict:
    status = _status(row)
    maximum = row["max_marks"] if row["max_marks"] is not None else row["assessment_max"]
    obtained = row["obtained_marks"] if row["evaluated"] else None
    pct = percentage(obtained, maximum)
    return {
        "assessment": {
            "id": row["assessment_id"],
            "title": row["title"],
            "category": row["category"] or "",
            "status": row["assessment_status"],
            "engine": "v2" if row["engine_version"] == 2 else "legacy",
            "opens_at": iso(row["start_at"]),
            "closes_at": iso(row["end_at"]),
            "results_released": row["results_published_at"] is not None,
        },
        "student": {
            "id": row["student_id"],
            "name": row["name"],
            "member_id": row["member_id"],
            "register_number": row["register_number"],
            "department": row["department"],
            "academic_year": row["academic_year"],
            "batch": row["batch"],
            "section": row["section"],
        },
        "attempt_id": row["attempt_id"],
        "attempt_number": row["attempt_number"],
        "status": status,
        "submission_reason": row["submission_reason"] if row["status"] == "submitted" else None,
        "started_at": iso(row["started_at"]),
        "submitted_at": iso(row["submitted_at"]),
        "obtained": num(obtained),
        "max": num(maximum),
        "percentage": None if pct is None else float(pct),
        "percentage_text": None if pct is None else f"{pct:.4f}",
        "passed": _passed(obtained, maximum, row),
        # internal (stripped before returning)
        "_pct": pct,
        "_obtained": None if obtained is None else dec(obtained),
        "_submitted": row["submitted_at"],
        "_attempted": row["attempt_id"] is not None,
        "_completed": row["status"] == "submitted",
    }


def _public(record: dict) -> dict:
    return {key: value for key, value in record.items() if not key.startswith("_")}


async def _records(db: AsyncSession, filters: ReportFilters, student_id: str | None = None) -> list[dict]:
    await attempts.settle_due(db, student_id=student_id, limit=500)
    return [_record(row) for row in await rows(db, ROWS_SQL, _params(filters, student_id))]


# --------------------------------------------------------------- statistics


def _rate(part: int, whole: int) -> int | float | None:
    return num((Decimal(part) * 100 / Decimal(whole)).quantize(FOUR_PLACES)) if whole else None


def _mean(values: list[Decimal]) -> int | float | None:
    return num((sum(values, Decimal("0")) / len(values)).quantize(FOUR_PLACES)) if values else None


class _Pair:
    __slots__ = ("records", "result")

    def __init__(self) -> None:
        self.records: list[dict] = []
        self.result: dict | None = None


def _pairs(records: list[dict]) -> dict[tuple[str, str], _Pair]:
    found: dict[tuple[str, str], _Pair] = {}
    for record in records:
        pair = found.setdefault((record["assessment"]["id"], record["student"]["id"]), _Pair())
        pair.records.append(record)
        if record["_pct"] is not None and (pair.result is None or record["attempt_number"] > pair.result["attempt_number"]):
            pair.result = record
    return found


def _completion(pairs: list[_Pair]) -> dict:
    attempted = sum(1 for pair in pairs if any(r["_attempted"] for r in pair.records))
    completed = sum(1 for pair in pairs if any(r["_completed"] for r in pair.records))
    return {
        "assigned": len(pairs),
        "attempted": attempted,
        "completed": completed,
        "not_attempted": len(pairs) - attempted,
        "completion_rate": _rate(completed, len(pairs)),
    }


def _stats(results_: list[dict]) -> dict:
    pcts = [r["_pct"] for r in results_]
    judged = [r for r in results_ if r["passed"] is not None]
    passed = sum(1 for r in judged if r["passed"])
    return {
        "results": len(results_),
        "average_percentage": _mean(pcts),
        "highest_percentage": num(max(pcts)) if pcts else None,
        "lowest_percentage": num(min(pcts)) if pcts else None,
        "pass_count": passed,
        "fail_count": len(judged) - passed,
        "pass_rate": _rate(passed, len(judged)),
    }


def _trend(results_: list[dict]) -> int | float | None:
    ordered = sorted(results_, key=lambda r: (r["_submitted"] is None, r["_submitted"] or 0, r["attempt_id"]))
    return num(ordered[-1]["_pct"] - ordered[0]["_pct"]) if len(ordered) > 1 else None


def _band(average: Any) -> str | None:
    if average is None:
        return None
    return "high" if average >= 75 else "on_track" if average >= 50 else "needs_support"


async def _students(db: AsyncSession, filters: ReportFilters) -> list[dict]:
    params = _params(filters)
    return await rows(
        db,
        f"SELECT {STUDENT_COLUMNS} FROM users u LEFT JOIN student_profiles p ON p.user_id = u.id "
        f"WHERE u.role = 'student' {STUDENT_FILTER_SQL} ORDER BY lower(u.name), u.member_id",
        params,
    )


def _student_view(row: dict) -> dict:
    return {
        "id": row["student_id"],
        "name": row["name"],
        "member_id": row["member_id"],
        "status": row["student_status"],
        "register_number": row["register_number"],
        "department": row["department"],
        "academic_year": row["academic_year"],
        "batch": row["batch"],
        "section": row["section"],
    }


async def overview(db: AsyncSession, filters: ReportFilters) -> dict:
    """Programme-wide analytics: summary, students, leaderboard, assessments, departments, years, batches, sections, monthly, distribution."""
    filters.check()
    records = await _records(db, filters)
    pairs = _pairs(records)
    students = await _students(db, filters)
    scope = await rows(db, SCOPE_SQL + " ORDER BY coalesce(a.start_at, a.created_at), a.id", _params(filters))
    student_ids = {row["student_id"] for row in students}

    by_student: dict[str, list[_Pair]] = defaultdict(list)
    by_assessment: dict[str, list[_Pair]] = defaultdict(list)
    for (assessment_id, student_id), pair in pairs.items():
        by_student[student_id].append(pair)
        by_assessment[assessment_id].append(pair)
    all_results = [pair.result for pair in pairs.values() if pair.result]

    student_rows = []
    for student in students:
        own = by_student.get(student["student_id"], [])
        own_results = [pair.result for pair in own if pair.result]
        stats = _stats(own_results)
        student_rows.append(
            {
                **_student_view(student),
                **_completion(own),
                **stats,
                "trend": _trend(own_results),
                "performance": _band(stats["average_percentage"]),
                "rank": None,
            }
        )
    ranked = sorted((s for s in student_rows if s["average_percentage"] is not None), key=lambda s: (-s["average_percentage"], s["member_id"]))
    previous, rank = None, 0
    for index, student in enumerate(ranked):
        if student["average_percentage"] != previous:
            rank = index + 1
            previous = student["average_percentage"]
        student["rank"] = rank

    pending_by_assessment: dict[str, int] = defaultdict(int)
    for record in records:
        if record["status"] == "pending_evaluation":
            pending_by_assessment[record["assessment"]["id"]] += 1
    assessment_rows = []
    for item in scope:
        own = by_assessment.get(item["id"], [])
        own_results = [pair.result for pair in own if pair.result]
        marks = [r["_obtained"] for r in own_results]
        assessment_rows.append(
            {
                "id": item["id"],
                "title": item["title"],
                "category": item["category"] or "",
                "status": item["status"],
                "engine": "v2" if item["engine_version"] == 2 else "legacy",
                "opens_at": iso(item["start_at"]),
                "closes_at": iso(item["end_at"]),
                "duration_minutes": item["duration_minutes"],
                "max_marks": num(item["max_marks"] if item["max_marks"] is not None else item["total_points"]),
                "pass_rule": results.pass_rule(item),
                "results_released": item["results_published_at"] is not None,
                **_completion(own),
                "pending_evaluation": pending_by_assessment.get(item["id"], 0),
                **_stats(own_results),
                "average_marks": _mean(marks),
                "highest_marks": num(max(marks)) if marks else None,
                "lowest_marks": num(min(marks)) if marks else None,
            }
        )

    def groups(key: str) -> list[dict]:
        grouped: dict[str, list[dict]] = defaultdict(list)
        for student in students:
            grouped[str(student[key]) if student[key] not in (None, "") else "Unspecified"].append(student)
        out = []
        for label, members in grouped.items():
            own = [pair for member in members for pair in by_student.get(member["student_id"], [])]
            out.append({"label": label, "students": len(members), **_completion(own), **_stats([pair.result for pair in own if pair.result])})
        return sorted(out, key=lambda g: (g["label"] == "Unspecified", g["label"].zfill(4) if g["label"].isdigit() else g["label"]))

    months: dict[str, dict] = {}

    def month(key: str) -> dict:
        return months.setdefault(key, {"month": key, "assessments": 0, "submitted": 0, "_pcts": []})

    for item in scope:
        opened = item["start_at"] or item["created_at"]
        month(opened.strftime("%Y-%m"))["assessments"] += 1
    for record in records:
        if record["_completed"] and record["_submitted"] is not None:
            month(record["_submitted"].strftime("%Y-%m"))["submitted"] += 1
    for result in all_results:
        if result["_submitted"] is not None:
            month(result["_submitted"].strftime("%Y-%m"))["_pcts"].append(result["_pct"])
    monthly = [
        {
            "month": m["month"],
            "assessments": m["assessments"],
            "submitted": m["submitted"],
            "results": len(m["_pcts"]),
            "average_percentage": _mean(m["_pcts"]),
        }
        for m in sorted(months.values(), key=lambda m: m["month"])
    ]

    bands = [("0-19", 0, 20), ("20-39", 20, 40), ("40-59", 40, 60), ("60-79", 60, 80), ("80-100", 80, 101)]
    distribution = [{"band": label, "count": sum(1 for r in all_results if low <= r["_pct"] < high)} for label, low, high in bands]

    options = {
        "departments": [
            r["v"]
            for r in await rows(
                db,
                """SELECT DISTINCT p.department AS v FROM student_profiles p
                                                            WHERE coalesce(p.department, '') <> '' ORDER BY 1""",
            )
        ],
        "academic_years": [
            r["v"]
            for r in await rows(
                db,
                """SELECT DISTINCT p.academic_year AS v FROM student_profiles p
                                                               WHERE p.academic_year IS NOT NULL ORDER BY 1""",
            )
        ],
        "batches": [
            r["v"]
            for r in await rows(
                db,
                """SELECT DISTINCT p.batch AS v FROM student_profiles p
                                                        WHERE coalesce(p.batch, '') <> '' ORDER BY 1""",
            )
        ],
        "sections": [
            r["v"]
            for r in await rows(
                db,
                """SELECT DISTINCT p.section AS v FROM student_profiles p
                                                         WHERE coalesce(p.section, '') <> '' ORDER BY 1""",
            )
        ],
        "categories": [
            r["v"]
            for r in await rows(
                db,
                """SELECT DISTINCT a.category AS v FROM assessments a
                                                           WHERE coalesce(a.category, '') <> '' ORDER BY 1""",
            )
        ],
    }
    filtered_pairs = [pair for (_a, sid), pair in pairs.items() if sid in student_ids]
    return {
        "summary": {
            "students": len(students),
            "active_students": sum(1 for s in students if s["student_status"] == "active"),
            "assessments": len(scope),
            **_completion(filtered_pairs),
            "pending_evaluation": sum(pending_by_assessment.values()),
            "assessments_pending_evaluation": sum(1 for v in pending_by_assessment.values() if v),
            **_stats(all_results),
        },
        "students": student_rows,
        "leaderboard": [
            {
                key: s[key]
                for key in ("rank", "id", "name", "member_id", "department", "academic_year", "results", "average_percentage", "performance")
            }
            for s in ranked
        ],
        "assessments": assessment_rows,
        "departments": groups("department"),
        "years": groups("academic_year"),
        "batches": groups("batch"),
        "sections": groups("section"),
        "monthly": monthly,
        "distribution": distribution,
        "options": options,
        "generated_at": iso(clock.now()),
    }


# ------------------------------------------------------------- result lists


def _counts(records: list[dict]) -> dict:
    pairs = _pairs(records)
    by_status: dict[str, int] = {status: 0 for status in RESULT_STATUSES}
    for record in records:
        by_status[record["status"]] += 1
    awaiting_release = {r["assessment"]["id"] for r in records if r["status"] == "evaluated"}
    pending = {r["assessment"]["id"] for r in records if r["status"] in ("pending_evaluation", "in_progress")}
    return {
        "assessments": len({key[0] for key in pairs}),
        "students": len({key[1] for key in pairs}),
        **_completion(list(pairs.values())),
        "by_status": by_status,
        "assessments_pending_evaluation": len({r["assessment"]["id"] for r in records if r["status"] == "pending_evaluation"}),
        "assessments_awaiting_release": len(awaiting_release - pending),
    }


async def result_list(db: AsyncSession, filters: ReportFilters, limit: int, offset: int) -> dict:
    """One row per attempt, plus one 'not_started' row per eligible student without attempts."""
    filters.check()
    records = await _records(db, filters)
    counts = _counts(records)
    if filters.status:
        records = [r for r in records if r["status"] == filters.status]
    return {"items": [_public(r) for r in records[offset : offset + limit]], "total": len(records), "counts": counts}


EXPORT_HEADERS = [
    "Student Name",
    "Member ID",
    "Register Number",
    "Department",
    "Academic Year",
    "Batch",
    "Section",
    "Assessment",
    "Category",
    "Attempt",
    "Status",
    "Submission Reason",
    "Started At",
    "Submitted At",
    "Obtained Marks",
    "Maximum Marks",
    "Percentage",
    "Result",
    "Results Released",
]
PDF_COLUMNS = [0, 1, 3, 7, 9, 10, 13, 14, 15, 16, 17]


def _export_record(record: dict) -> list:
    student, assessment = record["student"], record["assessment"]
    return [
        student["name"],
        student["member_id"],
        student["register_number"],
        student["department"],
        student["academic_year"] if student["academic_year"] is not None else "",
        student["batch"],
        student["section"],
        assessment["title"],
        assessment["category"],
        record["attempt_number"] if record["attempt_number"] is not None else "",
        record["status"],
        record["submission_reason"] or "",
        record["started_at"] or "",
        record["submitted_at"] or "",
        "" if record["_obtained"] is None else f"{record['_obtained']:.2f}",
        "" if record["max"] is None else f"{dec(record['max']):.2f}",
        record["percentage_text"] or "",
        "Pass" if record["passed"] is True else "Fail" if record["passed"] is False else "",
        "Yes" if assessment["results_released"] else "No",
    ]


def _table_pdf(title: str, subtitle: str, headers: list[str], records: list[list]) -> bytes:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    styles = getSampleStyleSheet()
    small = styles["BodyText"].clone("small", fontSize=7.5, leading=9)
    buffer = io.BytesIO()
    document = SimpleDocTemplate(
        buffer, pagesize=landscape(A4), leftMargin=12 * mm, rightMargin=12 * mm, topMargin=12 * mm, bottomMargin=12 * mm, title=title
    )
    body = [[Paragraph(_escape(str(value)), small) for value in record] for record in records]
    table = Table([[Paragraph(f"<b>{_escape(h)}</b>", small) for h in headers], *body], repeatRows=1)
    table.setStyle(
        TableStyle(
            [
                ("GRID", (0, 0), (-1, -1), 0.25, colors.grey),
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e8eef7")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ]
        )
    )
    story = [Paragraph(_escape(title), styles["Title"]), Paragraph(_escape(subtitle), styles["Normal"]), Spacer(1, 4 * mm)]
    story.append(table if records else Paragraph("No rows match the selected filters.", styles["Normal"]))
    document.build(story)
    return buffer.getvalue()


def _escape(value: str) -> str:
    return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _generated() -> str:
    return f"Generated: {clock.now().strftime('%Y-%m-%d %H:%M UTC')}"


def _encode(records: list[dict], fmt: str, title: str, stem: str) -> tuple[bytes, str, str]:
    limit = MAX_PDF_ROWS if fmt == "pdf" else MAX_EXPORT_ROWS
    if len(records) > limit:
        raise problem(422, f"Narrow the filters before exporting (at most {limit} rows for {fmt.upper()}).", "EXPORT_TOO_LARGE")
    table = [_export_record(r) for r in records]
    if fmt == "csv":
        return to_csv(EXPORT_HEADERS, table), "text/csv; charset=utf-8", f"{stem}.csv"
    if fmt == "xlsx":
        return to_xlsx("Results", EXPORT_HEADERS, table), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", f"{stem}.xlsx"
    pdf_rows = [[record[i] for i in PDF_COLUMNS] for record in table]
    return (
        _table_pdf(title, f"{len(records)} row(s). {_generated()}", [EXPORT_HEADERS[i] for i in PDF_COLUMNS], pdf_rows),
        "application/pdf",
        f"{stem}.pdf",
    )


async def export_results(db: AsyncSession, filters: ReportFilters, fmt: str) -> tuple[bytes, str, str]:
    filters.check()
    records = await _records(db, filters)
    if filters.status:
        records = [r for r in records if r["status"] == filters.status]
    label = "Assessment results" + (f" - {filters.department}" if filters.department else "")
    return _encode(records, fmt, label, "assessment-results")


# ---------------------------------------------------------- student report


async def _student(db: AsyncSession, student_id: str) -> dict:
    found = await one(
        db,
        f"SELECT {STUDENT_COLUMNS} FROM users u LEFT JOIN student_profiles p ON p.user_id = u.id WHERE u.id = :id AND u.role = 'student'",
        {"id": student_id},
    )
    if not found:
        raise problem(404, "Student not found.", "NOT_FOUND")
    return found


async def student_report(db: AsyncSession, student_id: str) -> dict:
    """Every assessment the student belongs to, all their attempts and their exact results."""
    student = await _student(db, student_id)
    records = await _records(db, ReportFilters(), student_id)
    pairs = _pairs(records)
    own_results = [pair.result for pair in pairs.values() if pair.result]
    assessments_ = []
    for pair in pairs.values():
        latest = pair.records[-1]
        assessments_.append(
            {
                "assessment": latest["assessment"],
                "attempts": sum(1 for r in pair.records if r["_attempted"]),
                "latest_status": latest["status"],
                "result": None
                if pair.result is None
                else {
                    key: pair.result[key]
                    for key in ("attempt_id", "attempt_number", "obtained", "max", "percentage", "percentage_text", "passed", "submitted_at")
                },
            }
        )
    stats = _stats(own_results)
    return {
        "student": _student_view(student),
        "summary": {**_completion(list(pairs.values())), **stats, "trend": _trend(own_results), "performance": _band(stats["average_percentage"])},
        "assessments": assessments_,
        "attempts": [_public(r) for r in records if r["_attempted"]],
    }


async def export_student(db: AsyncSession, student_id: str, fmt: str) -> tuple[bytes, str, str]:
    student = await _student(db, student_id)
    records = await _records(db, ReportFilters(), student_id)
    safe = "".join(ch if ch.isalnum() else "-" for ch in student["member_id"]).strip("-")[:40] or "student"
    return _encode(records, fmt, f"Assessment report: {student['name']} ({student['member_id']})", f"student-{safe}-assessments")


# ---------------------------------------------------------- attempt report

ATTEMPT_HEADERS = [
    "Position",
    "Question ID",
    "Version",
    "Type",
    "Difficulty",
    "Question",
    "Options (served order)",
    "Student Answer",
    "Correct Answer",
    "Outcome",
    "Marks",
    "Negative Marks",
    "Awarded Marks",
    "Saved At",
    "Explanation",
    "Feedback",
]


def _letter(options: list[dict], option_id: str) -> str:
    for index, option in enumerate(options):
        if option.get("id") == option_id:
            return f"{chr(65 + index)}. {option.get('text', '')}"
    return "(unknown option)"


def _answer_text(question: dict) -> str:
    response = question.get("response")
    if not isinstance(response, dict):
        return ""
    options = question.get("options") or []
    if response.get("option_id"):
        return _letter(options, response["option_id"])
    if response.get("option_ids"):
        return " | ".join(_letter(options, oid) for oid in response["option_ids"])
    if "code" in response:
        return f"[{response.get('language') or 'code'}]\n{response.get('code') or ''}" if response.get("code") else ""
    return str(response.get("text") or "")


def _key_text(question: dict) -> str:
    if question["type"] in ("mcq_single", "mcq_multi", "true_false"):
        return " | ".join(_letter(question.get("options") or [], oid) for oid in question.get("correct_option_ids") or [])
    if question["type"] == "short_answer":
        return " | ".join(question.get("accepted_answers") or [])
    return "Manual evaluation" + (f" (rubric: {question['rubric']})" if question.get("rubric") else "")


def _outcome(question: dict) -> str:
    if question.get("grade_status") is None:
        return "in progress"
    if question["grade_status"] == "pending":
        return "pending evaluation"
    if not question["answered"]:
        return "unanswered"
    if question["grade_status"] == "manual":
        return "evaluated"
    return "correct" if question["is_correct"] else "incorrect"


def _attempt_rows(review: dict) -> list[list]:
    out = []
    for q in review["questions"]:
        out.append(
            [
                q["position"] + 1,
                q["bank_question_id"],
                q["version"] if q["version"] is not None else "",
                q["type"],
                q["difficulty"],
                q["prompt"],
                "\n".join(f"{chr(65 + i)}. {o.get('text', '')}" for i, o in enumerate(q.get("options") or [])),
                _answer_text(q),
                _key_text(q),
                _outcome(q),
                f"{dec(q['marks']):.2f}",
                f"{dec(q['negative_marks']):.2f}",
                "" if q["awarded_marks"] is None else f"{dec(q['awarded_marks']):.2f}",
                q["saved_at"] or "",
                q.get("explanation") or "",
                q.get("feedback") or "",
            ]
        )
    return out


def _attempt_summary(review: dict) -> list[tuple[str, str]]:
    attempt, student, assessment = review["attempt"], review["attempt"]["student"], review["assessment"]
    result = "Pass" if attempt["passed"] is True else "Fail" if attempt["passed"] is False else "Not decided"
    return [
        ("Student", f"{student['name']} ({student['member_id']})"),
        ("Register number", student["register_number"]),
        ("Department", student["department"]),
        ("Academic year", str(student["academic_year"] or "")),
        ("Batch / section", f"{student['batch']} / {student['section']}"),
        ("Assessment", assessment["title"]),
        ("Attempt", str(attempt["attempt_number"])),
        ("Status", attempt["status"]),
        ("Submission reason", attempt["submission_reason"] or ""),
        ("Started at", attempt["started_at"] or ""),
        ("Submitted at", attempt["submitted_at"] or ""),
        ("Obtained / maximum", "" if attempt["obtained"] is None else f"{dec(attempt['obtained']):.2f} / {dec(attempt['max']):.2f}"),
        ("Percentage", attempt["percentage_text"] or ""),
        ("Result", result),
        ("Evaluation", "complete" if attempt["evaluation_complete"] else "pending"),
    ]


async def export_attempt(db: AsyncSession, attempt_id: str, fmt: str) -> tuple[bytes, str, str]:
    review = await results.admin_review(db, attempt_id)
    summary, table = _attempt_summary(review), _attempt_rows(review)
    stem = f"attempt-{attempt_id}"
    if fmt == "csv":
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        for label, value in summary:
            writer.writerow([label, csv_safe(value)])
        writer.writerow([])
        writer.writerow(ATTEMPT_HEADERS)
        for record in table:
            writer.writerow([csv_safe(value) for value in record])
        return ("﻿" + buffer.getvalue()).encode("utf-8"), "text/csv; charset=utf-8", f"{stem}.csv"
    if fmt == "xlsx":
        return _attempt_xlsx(summary, table), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", f"{stem}.xlsx"
    return _attempt_pdf(summary, review), "application/pdf", f"{stem}.pdf"


def _attempt_xlsx(summary: list[tuple[str, str]], table: list[list]) -> bytes:
    from openpyxl import Workbook
    from openpyxl.cell import WriteOnlyCell
    from openpyxl.styles import Font

    workbook = Workbook(write_only=True)

    def cells(sheet, values, bold=False):
        out = []
        for value in values:
            cell = WriteOnlyCell(sheet, value=value)
            if isinstance(value, str):
                cell.data_type = "s"  # never interpret text as a formula
            if bold:
                cell.font = Font(bold=True)
            out.append(cell)
        return out

    first = workbook.create_sheet("Summary")
    for label, value in summary:
        first.append(cells(first, [label, value]))
    second = workbook.create_sheet("Questions")
    second.append(cells(second, ATTEMPT_HEADERS, bold=True))
    for record in table:
        second.append(cells(second, record))
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def _attempt_pdf(summary: list[tuple[str, str]], review: dict) -> bytes:
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

    styles = getSampleStyleSheet()
    small = styles["BodyText"].clone("small", fontSize=8.5, leading=11)
    buffer = io.BytesIO()
    document = SimpleDocTemplate(
        buffer, pagesize=A4, leftMargin=15 * mm, rightMargin=15 * mm, topMargin=15 * mm, bottomMargin=15 * mm, title="Attempt report"
    )
    story = [Paragraph("Individual assessment report", styles["Title"])]
    story += [Paragraph(f"<b>{_escape(label)}:</b> {_escape(value)}", small) for label, value in summary]
    story.append(Paragraph(_escape(_generated()), small))
    for q, record in zip(review["questions"], _attempt_rows(review), strict=True):
        story.append(Spacer(1, 3 * mm))
        story.append(Paragraph(f"<b>{record[0]}. {_escape(q['prompt'])}</b>", small))
        story.append(Paragraph(_escape(f"{q['type']} | {q['difficulty']} | {record[10]} marks (negative {record[11]})"), small))
        for line in (record[6] or "").split("\n"):
            if line:
                story.append(Paragraph(_escape(line), small))
        story.append(Paragraph(_escape(f"Student answer: {record[7] or 'Unanswered'}").replace("\n", "<br/>"), small))
        story.append(Paragraph(_escape(f"Correct answer: {record[8]}"), small))
        story.append(Paragraph(_escape(f"Outcome: {record[9]} | Awarded: {record[12] or '-'}"), small))
        if record[14]:
            story.append(Paragraph(_escape(f"Explanation: {record[14]}"), small))
        if record[15]:
            story.append(Paragraph(_escape(f"Feedback: {record[15]}"), small))
    document.build(story)
    return buffer.getvalue()
