"""Student account administration (users:manage-students): CRUD, bulk import, export."""

from typing import Literal

from fastapi import APIRouter, Depends, File, Form, Query, Response, UploadFile
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import NO_STORE, require_permission
from app.core import ratelimit
from app.core.audit import audit
from app.core.database import get_session
from app.services.accounts import avatars, student_import, students, users
from app.services.accounts.students import StudentCreate, StudentUpdate
from app.services.system.common import PageParams, download, fail, page_params, paged, table_download

router = APIRouter()
manage = require_permission("users:manage-students")
Status = Literal["active", "inactive", "suspended"]
EXPORT_HEADERS = ["Member ID", "Register Number", "Student Name", "Email ID", "Department", "Academic Year", "Batch", "Section",
                  "Group", "Status", "Must Change Password", "Last Login", "Created"]


def student_filters(q: str | None = Query(None, max_length=100), department: str | None = Query(None, max_length=120),
                    academic_year: int | None = Query(None, ge=1, le=6), batch: str | None = Query(None, max_length=40),
                    section: str | None = Query(None, max_length=20), group: str | None = Query(None, max_length=60),
                    status: Status | None = None) -> dict:
    return {"q": q, "department": department, "academic_year": academic_year, "batch": batch, "section": section,
            "group": group, "status": status}


async def _read_upload(file: UploadFile) -> bytes:
    data = await file.read(student_import.MAX_BYTES + 1)
    if len(data) > student_import.MAX_BYTES:
        raise fail(413, "Import files must be 2 MB or smaller.", "FILE_TOO_LARGE")
    return data


@router.get("")
async def list_students(response: Response, params: PageParams = Depends(page_params), filters: dict = Depends(student_filters),
                        sort: Literal["name", "member_id", "created_at", "last_login_at", "academic_roll_number"] = "name",
                        order: Literal["asc", "desc"] = "asc", _: dict = Depends(manage),
                        db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    items, total = await students.list_students(db, params, filters, sort, order)
    return paged(items, total, params)


@router.get("/facets")
async def student_facets(_: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    return await students.facets(db)


@router.get("/export")
async def export_students(format: Literal["csv", "xlsx"] = "csv", filters: dict = Depends(student_filters),
                          actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> Response:
    items = await students.all_students(db, filters)
    await audit(db, actor["id"], "student.exported", "student", None,
                {"format": format, "count": len(items), "filters": {k: v for k, v in filters.items() if v}})
    await db.commit()
    rows = [[s["member_id"], s["academic_roll_number"] or "", s["name"], s["email"] or "", s["department"], s["academic_year"] or "",
             s["batch"], s["section"], s["group"], s["status"], "yes" if s["must_change_password"] else "no",
             s["last_login_at"] or "", s["created_at"]] for s in items]
    return table_download(format, "students", "Students", EXPORT_HEADERS, rows, {"Member ID", "Register Number"})


@router.get("/import/template")
async def import_template(format: Literal["csv", "xlsx"] = "xlsx", _: dict = Depends(manage)) -> Response:
    return table_download(format, "student-import-template", "Students", student_import.TEMPLATE_HEADERS, [],
                          {"Member ID", "Register Number"})


@router.post("/import/preview")
async def import_preview(response: Response, file: UploadFile = File(...), actor: dict = Depends(manage),
                         db: AsyncSession = Depends(get_session)) -> dict:
    await ratelimit.enforce(db, ratelimit.bucket_key("student-import-preview", actor["id"]), 60, 3600,
                            "Too many import previews. Try again later.")
    data = await _read_upload(file)
    try:
        items = student_import.parse_file(file.filename or "", data)
    except student_import.ImportFileError as error:
        raise fail(422, str(error), "IMPORT_FILE_INVALID") from None
    result = await student_import.validate(db, items)
    response.headers.update(NO_STORE)
    return {"file_name": file.filename, "file_sha256": student_import.file_digest(data), **result}


@router.post("/import/commit")
async def import_commit(file: UploadFile = File(...), send_email: bool = Form(False), expected_sha256: str | None = Form(None),
                        response_format: Literal["json", "csv"] = Form("json"), actor: dict = Depends(manage),
                        db: AsyncSession = Depends(get_session)):
    await ratelimit.enforce(db, ratelimit.bucket_key("student-import-commit", actor["id"]), 10, 3600,
                            "Too many imports. Try again later.")
    data = await _read_upload(file)
    digest = student_import.file_digest(data)
    if expected_sha256 and expected_sha256.lower() != digest:
        raise fail(409, "The file differs from the previewed file. Preview it again.", "IMPORT_FILE_CHANGED")
    try:
        items = student_import.parse_file(file.filename or "", data)
    except student_import.ImportFileError as error:
        raise fail(422, str(error), "IMPORT_FILE_INVALID") from None
    result = await student_import.validate(db, items)
    if not result["can_commit"]:
        raise fail(422, "Fix the listed rows before importing.", "IMPORT_ROWS_INVALID",
                   rows=[row for row in result["rows"] if row["errors"]])
    outcome = await student_import.commit(db, actor, items, send_email=send_email, file_name=file.filename or "", digest=digest)
    await db.commit()
    csv_data = student_import.credentials_csv(outcome["credentials"])
    if response_format == "csv":
        return download(csv_data, "new-student-credentials.csv", "text/csv; charset=utf-8")
    return JSONResponse(status_code=201, content={**outcome, "credentials_csv": csv_data.decode("utf-8-sig")}, headers=NO_STORE)


class BulkInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: Literal["activate", "deactivate", "suspend", "assign_group", "reset_password"]
    user_ids: list[str] = Field(min_length=1, max_length=students.BULK_LIMIT)
    group: str | None = Field(default=None, max_length=60)


@router.post("/bulk")
async def bulk_action(body: BulkInput, response: Response, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    if body.action == "assign_group" and body.group is None:
        raise fail(422, "Choose a group (an empty string clears it).", "VALIDATION_ERROR")
    if body.action == "reset_password":
        await ratelimit.enforce(db, ratelimit.bucket_key("admin-bulk-reset-password", actor["id"]), 5, 3600,
                                "Too many bulk password resets. Try again later.")
    result = await students.bulk(db, actor, body.action, sorted(set(body.user_ids)), body.group)
    await db.commit()
    response.headers.update(NO_STORE)
    if body.action == "reset_password":
        result["credentials_csv"] = student_import.credentials_csv(
            [{**c, "academic_roll_number": ""} for c in result["credentials"]]).decode("utf-8-sig")
    return result


@router.post("", status_code=201)
async def create_student(body: StudentCreate, response: Response, actor: dict = Depends(manage),
                         db: AsyncSession = Depends(get_session)) -> dict:
    student, password = await students.create_student(db, actor, body)
    await db.commit()
    response.headers.update(NO_STORE)
    return {"student": student, "temporary_password": password}


@router.get("/{user_id}")
async def get_student(user_id: str, response: Response, _: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    return {"student": await students.get_student(db, user_id)}


@router.patch("/{user_id}")
async def update_student(user_id: str, body: StudentUpdate, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    changes = body.model_dump(exclude_unset=True)
    for key in ("member_id", "academic_roll_number", "name", "status", "department", "batch", "section", "group"):
        if key in changes and changes[key] is None:
            changes.pop(key)
    student = await students.update_student(db, actor, user_id, changes)
    await db.commit()
    return {"student": student}


@router.post("/{user_id}/suspend")
async def suspend_student(user_id: str, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    await users.change_status(db, actor, user_id, "student", "suspended", "student")
    await db.commit()
    return {"student": await students.get_student(db, user_id)}


@router.post("/{user_id}/reactivate")
async def reactivate_student(user_id: str, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    await users.change_status(db, actor, user_id, "student", "active", "student")
    await db.commit()
    return {"student": await students.get_student(db, user_id)}


@router.post("/{user_id}/unlock")
async def unlock_student_sign_in(user_id: str, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    """End the sign-in delay caused by recent failed attempts (for example after a classmate's wrong guesses)."""
    await users.unlock_sign_in(db, actor, user_id, "student", "student")
    await db.commit()
    return {"ok": True, **{"student": await students.get_student(db, user_id)}}


@router.post("/{user_id}/reset-password")
async def reset_student_password(user_id: str, response: Response, actor: dict = Depends(manage),
                                 db: AsyncSession = Depends(get_session)) -> dict:
    await ratelimit.enforce(db, ratelimit.bucket_key("admin-reset-password", actor["id"]), 30, 3600,
                            "Too many password resets. Try again later.")
    _, password = await users.reset_password(db, actor, user_id, "student", "student")
    await db.commit()
    response.headers.update(NO_STORE)
    return {"ok": True, "temporary_password": password, "must_change_password": True}


@router.delete("/{user_id}", status_code=204)
async def delete_student(user_id: str, actor: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> Response:
    _, keys = await users.delete_account(db, actor, user_id, "student", "student")
    await db.commit()
    await users.remove_files_after_commit(keys)
    return Response(status_code=204)


@router.get("/{user_id}/avatar")
async def student_avatar(user_id: str, _: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> Response:
    data, mime = await avatars.read_avatar(db, user_id)
    return Response(content=data, media_type=mime, headers={"X-Content-Type-Options": "nosniff", **NO_STORE,
                                                            "Content-Disposition": "inline"})


PREFIX = "/admin/students"
TAGS = ["admin: students"]
