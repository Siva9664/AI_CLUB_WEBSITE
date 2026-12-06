"""Assessment administration: wizard CRUD, pool check, preview, publication, monitoring, results."""

from typing import Literal

from fastapi import APIRouter, Body, Depends, File, Query, Response, UploadFile
from pydantic import BaseModel, ConfigDict
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_permission
from app.core.audit import audit
from app.core.database import as_json, execute, get_session, rows, scalar
from app.services.assessments import access_codes, attempts, clock, eligibility, results, wizard
from app.services.assessments.common import download, page_info, problem
from app.services.assessments.eligibility import EligibilityConfig

PREFIX = "/admin/assessments"
TAGS = ["assessments-admin"]
router = APIRouter()

read_assessments = require_permission("assessments:manage", "assessments:monitor", "assessments:grade", "assessments:release",
                                      "analytics:read", any_of=True)
manage = require_permission("assessments:manage")
monitor_perm = require_permission("assessments:monitor")
review_perm = require_permission("assessments:manage", "assessments:grade", "assessments:monitor", any_of=True)
release_perm = require_permission("assessments:release")
analytics_perm = require_permission("analytics:read")
export_perm = require_permission("reports:export")

NESTED = ("counts", "marks", "negative", "passing", "eligibility")


class VisibilityIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    visible: bool


async def _load(db: AsyncSession, assessment_id: str, lock: bool = False) -> dict:
    return await wizard.load_row(db, assessment_id, lock=lock)


async def _stats(db: AsyncSession, assessment_id: str) -> dict:
    found = await rows(db, """SELECT status, count(*) AS n FROM assessment_attempts WHERE assessment_id = :a GROUP BY status""",
                       {"a": assessment_id})
    counts = {row["status"]: int(row["n"]) for row in found}
    pool = await scalar(db, "SELECT count(*) FROM assessment_questions WHERE assessment_id = :a", {"a": assessment_id})
    assigned = await scalar(db, "SELECT count(*) FROM assessment_assigned_students WHERE assessment_id = :a", {"a": assessment_id})
    return {"attempts_in_progress": counts.get("in_progress", 0), "attempts_submitted": counts.get("submitted", 0),
            "frozen_pool_size": int(pool or 0), "eligible_students": int(assigned or 0)}


async def _view(db: AsyncSession, assessment_id: str) -> dict:
    row = await _load(db, assessment_id)
    return wizard.admin_view(row, await wizard.bank_ids_of(db, assessment_id), await _stats(db, assessment_id))


def _require_v2(row: dict) -> None:
    if row.get("engine_version") != 2:
        raise problem(409, "This assessment was created in the previous system and is read-only here.", "LEGACY_ASSESSMENT")


@router.get("")
async def list_assessments(status: Literal["draft", "published", "unpublished", "closed", "cancelled", "archived"] | None = None,
                           q: str | None = Query(None, max_length=160), page: int = 1, page_size: int = 50,
                           _user: dict = Depends(read_assessments), db: AsyncSession = Depends(get_session)) -> dict:
    limit, offset = page_info(page, page_size)
    where = """WHERE (CAST(:status AS text) IS NULL OR a.status = :status)
                 AND (CAST(:q AS text) IS NULL OR a.title ILIKE '%' || CAST(:q AS text) || '%')"""
    params = {"status": status, "q": q}
    total = await scalar(db, "SELECT count(*) FROM assessments a " + where, params)
    found = await rows(db, "SELECT a.* FROM assessments a " + where +
                       " ORDER BY a.start_at DESC NULLS LAST, a.created_at DESC, a.id LIMIT :limit OFFSET :offset",
                       {**params, "limit": limit, "offset": offset})
    banks = await rows(db, "SELECT assessment_id, bank_id FROM assessment_source_banks WHERE assessment_id = ANY(:ids) ORDER BY position",
                       {"ids": [row["id"] for row in found]})
    by_assessment: dict[str, list[str]] = {}
    for item in banks:
        by_assessment.setdefault(item["assessment_id"], []).append(item["bank_id"])
    return {"items": [wizard.admin_view(row, by_assessment.get(row["id"], [])) for row in found], "total": int(total or 0),
            "page": max(1, page), "page_size": limit}


@router.post("", status_code=201)
async def create_assessment(body: dict = Body(...), user: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    config = wizard.parse_config(body)
    assessment_id = await wizard.create(db, config, user["id"])
    await audit(db, user["id"], "assessment.created", "assessment", assessment_id, {"title": config.title})
    await db.commit()
    return await _view(db, assessment_id)


@router.post("/eligibility/resolve")
async def resolve_eligibility(rules: EligibilityConfig, _user: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    """Preview who a rule set would admit, without saving anything."""
    ids, issues = await eligibility.resolve(db, rules)
    sample = await rows(db, """SELECT u.id AS student_id, u.name, u.member_id, coalesce(p.academic_roll_number, '') AS register_number,
                                      coalesce(p.department, '') AS department, p.academic_year, coalesce(p.batch, '') AS batch,
                                      coalesce(p.section, '') AS section
                               FROM users u LEFT JOIN student_profiles p ON p.user_id = u.id WHERE u.id = ANY(:ids)
                               ORDER BY u.name, u.member_id LIMIT 200""", {"ids": ids})
    return {"count": len(ids), "students": sample, "issues": issues}


@router.post("/eligibility/import")
async def import_identifiers(file: UploadFile = File(...), _user: dict = Depends(manage),
                             db: AsyncSession = Depends(get_session)) -> dict:
    """Read member IDs / register numbers from a CSV or XLSX file and report which match active students."""
    content = await file.read(eligibility.MAX_ID_FILE_BYTES + 1)
    identifiers = eligibility.read_identifiers(file.filename or "", content)
    return await eligibility.match_identifiers(db, identifiers)


@router.get("/{assessment_id}")
async def get_assessment(assessment_id: str, _user: dict = Depends(read_assessments), db: AsyncSession = Depends(get_session)) -> dict:
    return await _view(db, assessment_id)


@router.patch("/{assessment_id}")
async def update_assessment(assessment_id: str, body: dict = Body(...), user: dict = Depends(manage),
                            db: AsyncSession = Depends(get_session)) -> dict:
    row = await _load(db, assessment_id, lock=True)
    _require_v2(row)
    current = wizard.config_from_row(row, await wizard.bank_ids_of(db, assessment_id))
    merged = dict(current)
    for key, value in body.items():
        if key in NESTED and isinstance(value, dict) and isinstance(current.get(key), dict):
            merged[key] = {**current[key], **value}
        else:
            merged[key] = value
    config = wizard.parse_config(merged)
    await wizard.update_draft(db, row, config)
    await audit(db, user["id"], "assessment.updated", "assessment", assessment_id, {"fields": sorted(body)})
    await db.commit()
    return await _view(db, assessment_id)


@router.delete("/{assessment_id}", status_code=204)
async def delete_assessment(assessment_id: str, user: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> None:
    row = await _load(db, assessment_id, lock=True)
    if row["status"] != "draft" or await scalar(db, "SELECT count(*) FROM assessment_attempts WHERE assessment_id = :a", {"a": assessment_id}):
        raise problem(409, "Only draft assessments without attempts can be deleted; archive it instead.", "NOT_DELETABLE")
    await execute(db, "DELETE FROM assessments WHERE id = :id", {"id": assessment_id})
    await audit(db, user["id"], "assessment.deleted", "assessment", assessment_id, {"title": row["title"]})
    await db.commit()


@router.post("/{assessment_id}/pool-check")
async def pool_check(assessment_id: str, _user: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    row = await _load(db, assessment_id)
    _require_v2(row)
    config = wizard.config_of(row, await wizard.bank_ids_of(db, assessment_id))
    return wizard.public_report(await wizard.check(db, config, for_publish=True))


@router.get("/{assessment_id}/preview")
async def preview(assessment_id: str, _user: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    row = await _load(db, assessment_id)
    _require_v2(row)
    return await wizard.preview(db, row)


@router.post("/{assessment_id}/publish")
async def publish(assessment_id: str, user: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    row = await _load(db, assessment_id, lock=True)
    outcome = await wizard.publish(db, row, user["id"])
    await audit(db, user["id"], "assessment.published", "assessment", assessment_id, outcome)
    await db.commit()
    return {**await _view(db, assessment_id), "publication": outcome}


@router.post("/{assessment_id}/unpublish")
async def unpublish(assessment_id: str, user: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    row = await _load(db, assessment_id, lock=True)
    _require_v2(row)
    await wizard.unpublish(db, row)
    await audit(db, user["id"], "assessment.unpublished", "assessment", assessment_id)
    await db.commit()
    return await _view(db, assessment_id)


@router.post("/{assessment_id}/close")
async def close(assessment_id: str, user: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    row = await _load(db, assessment_id, lock=True)
    _require_v2(row)
    if row["status"] != "published":
        raise problem(409, "Only published assessments can be closed.", "NOT_PUBLISHED")
    now = clock.now()
    await execute(db, "UPDATE assessments SET status = 'closed', closed_at = :at, updated_at = :at WHERE id = :id",
                  {"at": now, "id": assessment_id})
    finalized = await attempts.close_assessment_attempts(db, assessment_id)
    await audit(db, user["id"], "assessment.closed", "assessment", assessment_id, {"finalized_attempts": finalized})
    await db.commit()
    return {**await _view(db, assessment_id), "finalized_attempts": finalized}


@router.post("/{assessment_id}/cancel")
async def cancel(assessment_id: str, user: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    """Withdraw an assessment: saved answers of running attempts are graded and submitted, new attempts are refused."""
    row = await _load(db, assessment_id, lock=True)
    _require_v2(row)
    if row["status"] not in ("published", "unpublished", "closed"):
        raise problem(409, "Only published, unpublished or closed assessments can be cancelled.", "NOT_CANCELLABLE")
    await execute(db, "UPDATE assessments SET status = 'cancelled', updated_at = :at WHERE id = :id",
                  {"at": clock.now(), "id": assessment_id})
    finalized = await attempts.close_assessment_attempts(db, assessment_id, "cancelled_by_admin")
    await audit(db, user["id"], "assessment.cancelled", "assessment", assessment_id, {"finalized_attempts": finalized})
    await db.commit()
    return {**await _view(db, assessment_id), "finalized_attempts": finalized}


@router.post("/{assessment_id}/open-now")
async def open_now(assessment_id: str, user: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    """Bring the opening time of a published assessment forward to the present."""
    row = await _load(db, assessment_id, lock=True)
    _require_v2(row)
    now = clock.now()
    if row["status"] != "published":
        raise problem(409, "Only published assessments can be opened early.", "NOT_PUBLISHED")
    if row["end_at"] is not None and row["end_at"] <= now:
        raise problem(409, "The closing time has passed; duplicate the assessment to schedule it again.", "WINDOW_PASSED")
    if row["start_at"] is not None and row["start_at"] <= now:
        raise problem(409, "The assessment is already open.", "ALREADY_OPEN")
    await execute(db, "UPDATE assessments SET start_at = :at, updated_at = :at WHERE id = :id", {"at": now, "id": assessment_id})
    await audit(db, user["id"], "assessment.opened_early", "assessment", assessment_id)
    await db.commit()
    return await _view(db, assessment_id)


@router.post("/{assessment_id}/duplicate", status_code=201)
async def duplicate(assessment_id: str, user: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    """Create a draft copy with the same settings; a window that has already ended is cleared."""
    row = await _load(db, assessment_id)
    _require_v2(row)
    config = wizard.config_from_row(row, await wizard.bank_ids_of(db, assessment_id))
    config["title"] = f"{row['title'][:152]} (copy)"
    if row["end_at"] is not None and row["end_at"] <= clock.now():
        config["opens_at"] = config["closes_at"] = None
    parsed = wizard.parse_config(config)
    copy_id = await wizard.create(db, parsed, user["id"])
    await audit(db, user["id"], "assessment.duplicated", "assessment", copy_id, {"source": assessment_id})
    await db.commit()
    return await _view(db, copy_id)


@router.post("/{assessment_id}/conduct-again", status_code=201)
async def conduct_again(assessment_id: str, user: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    """Prepare another independent run under the same title without altering earlier attempts.

    The original must be closed or archived. The new run is a draft; the
    administrator must select its audience and time window before publishing.
    """
    source = await _load(db, assessment_id)
    _require_v2(source)
    if source["status"] not in {"closed", "archived"}:
        raise problem(409, "Close the previous assessment before conducting it again.", "NOT_COMPLETED")
    config = wizard.config_from_row(source, await wizard.bank_ids_of(db, assessment_id))
    config["title"] = source["title"]
    config["opens_at"] = config["closes_at"] = None
    # Prevent accidentally reassigning the previous cohort. Administrators must
    # explicitly choose a new audience when they prepare the next run.
    config["eligibility"] = {}
    next_id = await wizard.create(db, wizard.parse_config(config), user["id"])
    await audit(db, user["id"], "assessment.conduct_again", "assessment", next_id,
                {"source_assessment_id": assessment_id})
    await db.commit()
    return {**await _view(db, next_id), "source_assessment_id": assessment_id}


@router.post("/{assessment_id}/archive")
async def archive(assessment_id: str, user: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    row = await _load(db, assessment_id, lock=True)
    if row["status"] not in ("draft", "closed", "unpublished", "cancelled"):
        raise problem(409, "Close the assessment before archiving it.", "NOT_CLOSED")
    await execute(db, "UPDATE assessments SET status = 'archived', updated_at = :at WHERE id = :id", {"at": clock.now(), "id": assessment_id})
    await audit(db, user["id"], "assessment.archived", "assessment", assessment_id)
    await db.commit()
    return await _view(db, assessment_id)


@router.put("/{assessment_id}/eligibility")
async def update_eligibility(assessment_id: str, body: dict = Body(...), user: dict = Depends(manage),
                             db: AsyncSession = Depends(get_session)) -> dict:
    """Change who may take the assessment. Drafts store the rules; published assessments re-resolve the roster."""
    row = await _load(db, assessment_id, lock=True)
    _require_v2(row)
    current = wizard.config_from_row(row, await wizard.bank_ids_of(db, assessment_id))
    config = wizard.parse_config({**current, "eligibility": body})
    if row["status"] == "draft":
        await wizard.update_draft(db, row, config)
        count = None
    elif row["status"] == "published":
        ids, issues = await eligibility.resolve(db, config.eligibility)
        if issues:
            raise problem(422, " ".join(issues), "VALIDATION_ERROR", issues=issues)
        await execute(db, """UPDATE assessments SET assignment_filters = CAST(:filters AS jsonb), updated_at = :at WHERE id = :id""",
                      {"filters": as_json({"engine": 2, "rules": config.eligibility.model_dump()}), "at": clock.now(),
                       "id": assessment_id})
        await eligibility.materialise(db, assessment_id, ids)
        count = len(ids)
    else:
        raise problem(409, "Eligibility can only change while the assessment is a draft or published.", "NOT_EDITABLE")
    await audit(db, user["id"], "assessment.eligibility_updated", "assessment", assessment_id, {"eligible": count})
    await db.commit()
    return {**await _view(db, assessment_id), "eligible_students": count}


@router.get("/{assessment_id}/eligible-students")
async def eligible_students(assessment_id: str, _user: dict = Depends(read_assessments), db: AsyncSession = Depends(get_session)) -> dict:
    row = await _load(db, assessment_id)
    issues: list[str] = []
    if row["status"] == "draft" and row.get("engine_version") == 2:
        config = wizard.config_of(row, await wizard.bank_ids_of(db, assessment_id))
        ids, issues = await eligibility.resolve(db, config.eligibility)
        found = await rows(db, """SELECT u.id AS student_id, u.name, u.member_id, coalesce(p.academic_roll_number, '') AS register_number,
                                         coalesce(p.department, '') AS department, p.academic_year, coalesce(p.batch, '') AS batch,
                                         coalesce(p.section, '') AS section
                                  FROM users u LEFT JOIN student_profiles p ON p.user_id = u.id
                                  WHERE u.id = ANY(:ids) ORDER BY u.name, u.member_id""", {"ids": ids})
    else:
        found = await rows(db, eligibility.roster_sql() + " ORDER BY u.name, u.member_id", {"assessment_id": assessment_id})
    return {"items": found, "total": len(found), "issues": issues}


@router.get("/{assessment_id}/access-code")
async def access_code(assessment_id: str, response: Response, _user: dict = Depends(monitor_perm),
                      db: AsyncSession = Depends(get_session)) -> dict:
    """Current code and seconds until rotation. Never stored, logged or audited."""
    response.headers["Cache-Control"] = "private, no-store"
    row = await _load(db, assessment_id)
    _require_v2(row)
    if row["status"] != "published" or not row["access_code_secret"]:
        raise problem(409, "Access codes exist only while the assessment is published.", "NOT_PUBLISHED")
    now = clock.now()
    current = access_codes.current(row["access_code_secret"], now)
    return {"code": current["code"], "expires_in": current["expires_in"], "window_seconds": current["window_seconds"],
            "grace_seconds": current["grace_seconds"], "server_now": now.isoformat(),
            "availability": attempts.availability(row, now)}


@router.get("/{assessment_id}/monitor")
async def monitor(assessment_id: str, _user: dict = Depends(monitor_perm), db: AsyncSession = Depends(get_session)) -> dict:
    row = await _load(db, assessment_id)
    _require_v2(row)
    return await results.monitor(db, row)


@router.get("/{assessment_id}/attempts")
async def list_attempts(assessment_id: str, _user: dict = Depends(review_perm), db: AsyncSession = Depends(get_session)) -> dict:
    row = await _load(db, assessment_id)
    items = await results.admin_attempts(db, row)
    return {"items": items, "total": len(items)}


@router.post("/{assessment_id}/marks-visibility")
async def marks_visibility(assessment_id: str, body: VisibilityIn, user: dict = Depends(release_perm),
                           db: AsyncSession = Depends(get_session)) -> dict:
    row = await _load(db, assessment_id, lock=True)
    _require_v2(row)
    await execute(db, "UPDATE assessments SET marks_visible = :v, updated_at = :at WHERE id = :id",
                  {"v": body.visible, "at": clock.now(), "id": assessment_id})
    await audit(db, user["id"], "assessment.marks_visibility_changed", "assessment", assessment_id, {"visible": body.visible})
    await db.commit()
    return await _view(db, assessment_id)


@router.post("/{assessment_id}/release-results")
async def release_results(assessment_id: str, user: dict = Depends(release_perm), db: AsyncSession = Depends(get_session)) -> dict:
    outcome = await results.release(db, assessment_id, user["id"])
    await audit(db, user["id"], "assessment.results_released", "assessment", assessment_id)
    await db.commit()
    return {**await _view(db, assessment_id), **outcome}


@router.post("/{assessment_id}/withhold-results")
async def withhold_results(assessment_id: str, user: dict = Depends(release_perm), db: AsyncSession = Depends(get_session)) -> dict:
    row = await _load(db, assessment_id, lock=True)
    _require_v2(row)
    await execute(db, "UPDATE assessments SET results_published_at = NULL, results_released_by = NULL, updated_at = :at WHERE id = :id",
                  {"at": clock.now(), "id": assessment_id})
    await audit(db, user["id"], "assessment.results_withheld", "assessment", assessment_id)
    await db.commit()
    return await _view(db, assessment_id)


@router.get("/{assessment_id}/analytics")
async def analytics(assessment_id: str, _user: dict = Depends(analytics_perm), db: AsyncSession = Depends(get_session)) -> dict:
    row = await _load(db, assessment_id)
    _require_v2(row)
    return await results.analytics(db, row)


@router.get("/{assessment_id}/results/export")
async def export_results(assessment_id: str, format: Literal["csv", "xlsx", "pdf"] = "csv", user: dict = Depends(export_perm),
                         db: AsyncSession = Depends(get_session)):
    row = await _load(db, assessment_id)
    content, media, filename = await results.export(db, row, format)
    await audit(db, user["id"], "assessment.results_exported", "assessment", assessment_id, {"format": format})
    await db.commit()
    return download(content, media, filename)
