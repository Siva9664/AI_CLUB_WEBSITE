"""Cross-assessment reports for staff: analytics overview, result lists, student reports and attempt reports."""

from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_permission
from app.core.audit import audit
from app.core.database import get_session
from app.services.assessments import reports
from app.services.assessments.common import download, page_info, problem

PREFIX = "/admin/assessment-reports"
TAGS = ["assessments-admin"]
router = APIRouter()

analytics_perm = require_permission("analytics:read")
export_perm = require_permission("reports:export")

Format = Literal["csv", "xlsx", "pdf"]


def filters(
    department: str | None = None,
    academic_year: int | None = Query(None, ge=1, le=6),
    batch: str | None = None,
    section: str | None = None,
    category: str | None = None,
    assessment_id: str | None = None,
    search: str | None = Query(None, max_length=200),
    date_from: str | None = None,
    date_to: str | None = None,
    status: str | None = None,
) -> reports.ReportFilters:
    try:
        return reports.ReportFilters.model_validate(
            {
                "department": department,
                "academic_year": academic_year,
                "batch": batch,
                "section": section,
                "category": category,
                "assessment_id": assessment_id,
                "search": search,
                "date_from": date_from,
                "date_to": date_to,
                "status": status,
            }
        )
    except ValueError as error:
        raise problem(422, "Invalid report filters.", "VALIDATION_ERROR") from error


@router.get("")
async def overview(
    f: reports.ReportFilters = Depends(filters), _user: dict = Depends(analytics_perm), db: AsyncSession = Depends(get_session)
) -> dict:
    """Participation, completion, average/high/low, pass rate and comparisons by department, year, batch and section."""
    data = await reports.overview(db, f)
    await db.commit()
    return data


@router.get("/results")
async def results_list(
    f: reports.ReportFilters = Depends(filters),
    page: int = 1,
    page_size: int = 50,
    _user: dict = Depends(analytics_perm),
    db: AsyncSession = Depends(get_session),
) -> dict:
    limit, offset = page_info(page, page_size)
    data = await reports.result_list(db, f, limit, offset)
    await db.commit()
    return {**data, "page": max(1, page), "page_size": limit}


@router.get("/results/export")
async def results_export(
    format: Format = "csv", f: reports.ReportFilters = Depends(filters), user: dict = Depends(export_perm), db: AsyncSession = Depends(get_session)
):
    content, media, filename = await reports.export_results(db, f, format)
    await audit(db, user["id"], "assessment.report_exported", "assessment-report", None, {"format": format, "scope": "results"})
    await db.commit()
    return download(content, media, filename)


@router.get("/students/{student_id}")
async def student_report(student_id: str, _user: dict = Depends(analytics_perm), db: AsyncSession = Depends(get_session)) -> dict:
    """One student's performance history across every assessment, with all attempts and exact results."""
    data = await reports.student_report(db, student_id)
    await db.commit()
    return data


@router.get("/students/{student_id}/export")
async def student_export(student_id: str, format: Format = "csv", user: dict = Depends(export_perm), db: AsyncSession = Depends(get_session)):
    content, media, filename = await reports.export_student(db, student_id, format)
    await audit(db, user["id"], "assessment.report_exported", "assessment-report", student_id, {"format": format, "scope": "student"})
    await db.commit()
    return download(content, media, filename)


@router.get("/attempts/{attempt_id}/export")
async def attempt_export(attempt_id: str, format: Format = "pdf", user: dict = Depends(export_perm), db: AsyncSession = Depends(get_session)):
    content, media, filename = await reports.export_attempt(db, attempt_id, format)
    await audit(db, user["id"], "assessment.report_exported", "assessment-report", attempt_id, {"format": format, "scope": "attempt"})
    await db.commit()
    return download(content, media, filename)
