"""Question banks: CRUD, versioned questions, review workflow, CSV/XLSX import and export."""

from typing import Literal

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_permission
from app.core.audit import audit
from app.core.database import execute, from_json, get_session, one, rows, scalar
from app.services.assessments import clock, importer
from app.services.assessments import questions as qs
from app.services.assessments.common import download, iso, new_id, page_info, problem

PREFIX = "/admin/question-banks"
TAGS = ["question-banks"]
router = APIRouter()

read_banks = require_permission("question-banks:manage", "question-banks:approve", "assessments:manage", any_of=True)
manage_banks = require_permission("question-banks:manage")
approve_banks = require_permission("question-banks:approve")


class BankIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=1200)
    academic_year: int | None = Field(default=None, ge=1, le=6)
    batch: str = Field(default="", max_length=60)


class BankPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1200)
    academic_year: int | None = Field(default=None, ge=1, le=6)
    batch: str | None = Field(default=None, max_length=60)
    archived: bool | None = None


class ReviewIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: str = Field(default="", max_length=1000)


class BulkReviewIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["submit", "approve", "reject", "archive", "restore"]
    question_ids: list[str] = Field(min_length=1, max_length=2000)
    reason: str = Field(default="", max_length=1000)


async def _bank(db: AsyncSession, bank_id: str) -> dict:
    return await qs.get_bank(db, bank_id)


# ------------------------------------------------------------------ banks


@router.get("/import-template")
async def import_template(format: Literal["csv", "xlsx"] = "csv", _user: dict = Depends(read_banks)):
    headers = importer.COLUMNS
    examples = [
        {
            "type": "mcq_single",
            "difficulty": "easy",
            "prompt": "Which data structure uses FIFO order?",
            "option_a": "Stack",
            "option_b": "Queue",
            "option_c": "Tree",
            "option_d": "Graph",
            "correct": "B",
            "explanation": "A queue is first-in, first-out.",
            "tags": "data-structures",
            "default_marks": "1",
        },
        {
            "type": "short_answer",
            "difficulty": "medium",
            "prompt": "Name the activation function defined as max(0, x).",
            "accepted_answers": "ReLU|Rectified Linear Unit",
            "tags": "deep-learning",
            "default_marks": "2",
        },
        {
            "type": "coding",
            "difficulty": "hard",
            "prompt": "Write a function that returns the n-th Fibonacci number.",
            "input_format": "A single integer n",
            "output_format": "The n-th Fibonacci number",
            "constraints": "0 <= n <= 50",
            "sample_input_1": "10",
            "sample_output_1": "55",
            "rubric": "Correctness 6, efficiency 2, clarity 2",
            "default_marks": "10",
        },
    ]
    records = [[example.get(column, "") for column in headers] for example in examples]
    if format == "csv":
        return download(importer.to_csv(headers, records), "text/csv; charset=utf-8", "question-import-template.csv")
    return download(
        importer.to_xlsx("Questions", headers, records),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "question-import-template.xlsx",
    )


@router.get("")
async def list_banks(
    q: str | None = Query(None, max_length=100),
    include_archived: bool = False,
    page: int = 1,
    page_size: int = 50,
    _user: dict = Depends(read_banks),
    db: AsyncSession = Depends(get_session),
) -> dict:
    limit, offset = page_info(page, page_size)
    where = """WHERE (CAST(:q AS text) IS NULL OR b.title ILIKE '%' || CAST(:q AS text) || '%')
               AND (CAST(:archived AS boolean) OR b.archived_at IS NULL)"""
    params = {"q": q, "archived": include_archived}
    total = await scalar(db, "SELECT count(*) FROM assessment_banks b " + where, params)
    found = await rows(
        db, qs.BANK_SELECT + where + " ORDER BY b.updated_at DESC, b.id LIMIT :limit OFFSET :offset", {**params, "limit": limit, "offset": offset}
    )
    return {"items": [qs.bank_view(row) for row in found], "total": int(total or 0), "page": max(1, page), "page_size": limit}


@router.post("", status_code=201)
async def create_bank(body: BankIn, user: dict = Depends(manage_banks), db: AsyncSession = Depends(get_session)) -> dict:
    bank_id, now = new_id(), clock.now()
    await execute(
        db,
        """INSERT INTO assessment_banks (id, title, academic_year, batch, description, created_by, updated_by, created_at, updated_at)
           VALUES (:id, :title, :year, :batch, :description, :actor, :actor, :at, :at)""",
        {
            "id": bank_id,
            "title": body.title.strip(),
            "year": body.academic_year,
            "batch": body.batch.strip(),
            "description": body.description.strip(),
            "actor": user["id"],
            "at": now,
        },
    )
    await audit(db, user["id"], "assessment.bank_created", "assessment-bank", bank_id, {"title": body.title.strip()})
    await db.commit()
    return qs.bank_view(await _bank(db, bank_id))


@router.get("/{bank_id}")
async def get_bank(bank_id: str, _user: dict = Depends(read_banks), db: AsyncSession = Depends(get_session)) -> dict:
    return qs.bank_view(await _bank(db, bank_id))


@router.patch("/{bank_id}")
async def update_bank(bank_id: str, body: BankPatch, user: dict = Depends(manage_banks), db: AsyncSession = Depends(get_session)) -> dict:
    current = await _bank(db, bank_id)
    changes = body.model_dump(exclude_unset=True)
    archived_at = current["archived_at"]
    if "archived" in changes:
        archived_at = (archived_at or clock.now()) if changes["archived"] else None
    await execute(
        db,
        """UPDATE assessment_banks SET title = :title, description = :description, academic_year = :year, batch = :batch,
             archived_at = :archived_at, updated_by = :actor, updated_at = :at WHERE id = :id""",
        {
            "title": (changes.get("title") or current["title"]).strip(),
            "description": (changes["description"] if changes.get("description") is not None else current["description"]).strip(),
            "year": changes["academic_year"] if "academic_year" in changes else current["academic_year"],
            "batch": (changes["batch"] if changes.get("batch") is not None else current["batch"]).strip(),
            "archived_at": archived_at,
            "actor": user["id"],
            "at": clock.now(),
            "id": bank_id,
        },
    )
    await audit(db, user["id"], "assessment.bank_updated", "assessment-bank", bank_id, {"fields": sorted(changes)})
    await db.commit()
    return qs.bank_view(await _bank(db, bank_id))


@router.delete("/{bank_id}", status_code=204)
async def delete_bank(bank_id: str, user: dict = Depends(manage_banks), db: AsyncSession = Depends(get_session)) -> None:
    await _bank(db, bank_id)
    if await scalar(db, "SELECT count(*) FROM assessment_bank_questions WHERE bank_id = :id", {"id": bank_id}):
        raise problem(409, "Only empty banks can be deleted. Archive this bank instead.", "BANK_NOT_EMPTY")
    if await scalar(db, "SELECT count(*) FROM assessment_source_banks WHERE bank_id = :id", {"id": bank_id}):
        raise problem(409, "An assessment uses this bank. Archive it instead.", "BANK_IN_USE")
    await execute(db, "DELETE FROM assessment_banks WHERE id = :id", {"id": bank_id})
    await audit(db, user["id"], "assessment.bank_deleted", "assessment-bank", bank_id)
    await db.commit()


# -------------------------------------------------------------- questions


@router.get("/{bank_id}/questions")
async def list_questions(
    bank_id: str,
    status: Literal["draft", "pending", "approved", "rejected", "archived"] | None = None,
    difficulty: Literal["easy", "medium", "hard"] | None = None,
    type: Literal["mcq_single", "mcq_multi", "true_false", "short_answer", "descriptive", "coding"] | None = None,
    tag: str | None = Query(None, max_length=50),
    q: str | None = Query(None, max_length=200),
    page: int = 1,
    page_size: int = 50,
    _user: dict = Depends(read_banks),
    db: AsyncSession = Depends(get_session),
) -> dict:
    await _bank(db, bank_id)
    limit, offset = page_info(page, page_size)
    where = """WHERE q.bank_id = :bank AND (CAST(:status AS text) IS NULL OR q.review_status = :status)
                 AND (CAST(:difficulty AS text) IS NULL OR q.difficulty = upper(:difficulty))
                 AND (CAST(:type AS text) IS NULL OR q.qtype = :type)
                 AND (CAST(:tag AS text) IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(q.tags) t
                                                           WHERE lower(t) = lower(CAST(:tag AS text))))
                 AND (CAST(:q AS text) IS NULL OR q.prompt ILIKE '%' || CAST(:q AS text) || '%')"""
    params = {"bank": bank_id, "status": status, "difficulty": difficulty, "type": type, "tag": tag, "q": q}
    total = await scalar(db, "SELECT count(*) FROM assessment_bank_questions q " + where, params)
    found = await rows(
        db,
        qs.QUESTION_SELECT + " " + where + " ORDER BY q.created_at, q.id LIMIT :limit OFFSET :offset",
        {**params, "limit": limit, "offset": offset},
    )
    return {"items": [qs.question_view(row) for row in found], "total": int(total or 0), "page": max(1, page), "page_size": limit}


@router.post("/{bank_id}/questions", status_code=201)
async def create_question(
    bank_id: str, body: dict, submit: bool = False, user: dict = Depends(manage_banks), db: AsyncSession = Depends(get_session)
) -> dict:
    bank = await _bank(db, bank_id)
    if bank["archived_at"] is not None:
        raise problem(409, "Restore the bank before adding questions.", "BANK_ARCHIVED")
    question = qs.parse_question(body)
    duplicates = await qs.existing_duplicate_keys(db, bank_id)
    if qs.duplicate_key(question.prompt, question.options) in duplicates:
        raise problem(
            409,
            "An identical question already exists in this bank.",
            "DUPLICATE_QUESTION",
            question_id=duplicates[qs.duplicate_key(question.prompt, question.options)],
        )
    [question_id] = await qs.insert_questions(db, bank_id, [question], user["id"], "pending" if submit else "draft")
    await audit(db, user["id"], "assessment.question_created", "assessment-question", question_id, {"bank_id": bank_id})
    await db.commit()
    return qs.question_view(await one(db, "SELECT * FROM assessment_bank_questions WHERE id = :id", {"id": question_id}))


@router.post("/{bank_id}/questions/bulk")
async def bulk_review(bank_id: str, body: BulkReviewIn, user: dict = Depends(read_banks), db: AsyncSession = Depends(get_session)) -> dict:
    await _require_action_permission(user, body.action)
    await _bank(db, bank_id)
    changed = await qs.transition(db, bank_id, body.question_ids, body.action, user["id"], body.reason)
    await audit(
        db, user["id"], f"assessment.questions_{body.action}", "assessment-bank", bank_id, {"count": len(changed), "reason": body.reason.strip()}
    )
    await db.commit()
    return {"updated": len(changed), "items": changed}


@router.get("/{bank_id}/questions/{question_id}")
async def get_question(bank_id: str, question_id: str, _user: dict = Depends(read_banks), db: AsyncSession = Depends(get_session)) -> dict:
    row = await one(db, "SELECT * FROM assessment_bank_questions WHERE id = :id AND bank_id = :bank", {"id": question_id, "bank": bank_id})
    if not row:
        raise problem(404, "Question not found.", "NOT_FOUND")
    return qs.question_view(row)


@router.put("/{bank_id}/questions/{question_id}")
async def edit_question(
    bank_id: str, question_id: str, body: dict, user: dict = Depends(manage_banks), db: AsyncSession = Depends(get_session)
) -> dict:
    question = qs.parse_question(body)
    view = await qs.edit_question(db, bank_id, question_id, question, user["id"])
    await audit(db, user["id"], "assessment.question_edited", "assessment-question", question_id, {"version": view["version"]})
    await db.commit()
    return view


@router.get("/{bank_id}/questions/{question_id}/versions")
async def list_versions(bank_id: str, question_id: str, _user: dict = Depends(read_banks), db: AsyncSession = Depends(get_session)) -> dict:
    found = await rows(
        db,
        """SELECT v.id, v.version, v.snapshot, v.actor_id, v.created_at, u.name AS actor_name
           FROM assessment_question_versions v JOIN assessment_bank_questions q ON q.id = v.question_id
           LEFT JOIN users u ON u.id = v.actor_id
           WHERE v.question_id = :id AND q.bank_id = :bank ORDER BY v.version DESC""",
        {"id": question_id, "bank": bank_id},
    )
    if not found:
        raise problem(404, "Question not found.", "NOT_FOUND")
    return {
        "items": [
            {
                "version_id": row["id"],
                "version": row["version"],
                "snapshot": from_json(row["snapshot"], {}),
                "actor": {"id": row["actor_id"], "name": row["actor_name"]},
                "created_at": iso(row["created_at"]),
            }
            for row in found
        ]
    }


@router.get("/{bank_id}/questions/{question_id}/history")
async def review_history(bank_id: str, question_id: str, _user: dict = Depends(read_banks), db: AsyncSession = Depends(get_session)) -> dict:
    found = await rows(
        db,
        """SELECT h.id, h.action, h.from_status, h.to_status, h.reason, h.version, h.created_at, h.actor_id, u.name AS actor_name
           FROM assessment_question_review_history h JOIN assessment_bank_questions q ON q.id = h.question_id
           LEFT JOIN users u ON u.id = h.actor_id
           WHERE h.question_id = :id AND q.bank_id = :bank ORDER BY h.id DESC""",
        {"id": question_id, "bank": bank_id},
    )
    return {
        "items": [
            {
                "id": row["id"],
                "action": row["action"],
                "from": row["from_status"],
                "to": row["to_status"],
                "reason": row["reason"],
                "version": row["version"],
                "at": iso(row["created_at"]),
                "actor": {"id": row["actor_id"], "name": row["actor_name"]},
            }
            for row in found
        ]
    }


async def _require_action_permission(user: dict, action: str) -> None:
    from app.core.permissions import has_permission

    needed = "question-banks:approve" if action in ("approve", "reject") else "question-banks:manage"
    if not has_permission(user, needed):
        raise problem(403, "You do not have permission to perform this action.", "PERMISSION_DENIED")


@router.post("/{bank_id}/questions/{question_id}/{action}")
async def review_question(
    bank_id: str,
    question_id: str,
    action: Literal["submit", "approve", "reject", "archive", "restore"],
    body: ReviewIn | None = None,
    user: dict = Depends(read_banks),
    db: AsyncSession = Depends(get_session),
) -> dict:
    await _require_action_permission(user, action)
    reason = body.reason if body else ""
    [changed] = await qs.transition(db, bank_id, [question_id], action, user["id"], reason)
    await audit(db, user["id"], f"assessment.question_{action}", "assessment-question", question_id, {"reason": reason.strip()})
    await db.commit()
    row = await one(db, "SELECT * FROM assessment_bank_questions WHERE id = :id", {"id": question_id})
    return {**qs.question_view(row), "transition": changed}


# ---------------------------------------------------------- import/export


@router.post("/{bank_id}/import/preview")
async def import_preview(
    bank_id: str, file: UploadFile = File(...), _user: dict = Depends(manage_banks), db: AsyncSession = Depends(get_session)
) -> dict:
    await _bank(db, bank_id)
    content = await file.read(importer.MAX_BYTES + 1)
    records = importer.read_table(file.filename or "", content)
    results, _valid = await importer.analyse(db, bank_id, records)
    return {**importer.summary(results), "rows": results}


@router.post("/{bank_id}/import/commit", status_code=201)
async def import_commit(
    bank_id: str,
    file: UploadFile = File(...),
    on_invalid: Literal["reject", "skip"] = Form("reject"),
    initial_status: Literal["draft", "pending"] = Form("draft"),
    user: dict = Depends(manage_banks),
    db: AsyncSession = Depends(get_session),
) -> dict:
    bank = await _bank(db, bank_id)
    if bank["archived_at"] is not None:
        raise problem(409, "Restore the bank before importing questions.", "BANK_ARCHIVED")
    content = await file.read(importer.MAX_BYTES + 1)
    records = importer.read_table(file.filename or "", content)
    # Serialise imports into one bank so duplicate detection stays exact.
    await execute(db, "SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))", {"key": f"bank-import:{bank_id}"})
    results, valid = await importer.analyse(db, bank_id, records)
    summary = importer.summary(results)
    if summary["invalid_rows"] and on_invalid == "reject":
        await db.rollback()
        raise problem(
            422,
            "Fix every rejected row before importing, or choose to skip invalid rows. Nothing was imported.",
            "IMPORT_INVALID",
            **summary,
            rows=[row for row in results if not row["valid"]],
        )
    if not valid:
        await db.rollback()
        raise problem(422, "No valid questions to import.", "IMPORT_INVALID", **summary)
    ids = await qs.insert_questions(db, bank_id, [question for _row, question in valid], user["id"], initial_status)
    await audit(
        db,
        user["id"],
        "assessment.questions_imported",
        "assessment-bank",
        bank_id,
        {"imported": len(ids), "skipped": summary["invalid_rows"], "file": (file.filename or "")[:120]},
    )
    await db.commit()
    return {
        **summary,
        "imported": len(ids),
        "skipped": summary["invalid_rows"] if on_invalid == "skip" else 0,
        "status": initial_status,
        "question_ids": ids,
    }


@router.get("/{bank_id}/export")
async def export_bank(
    bank_id: str,
    format: Literal["csv", "xlsx"] = "csv",
    status: Literal["draft", "pending", "approved", "rejected", "archived"] | None = None,
    user: dict = Depends(read_banks),
    db: AsyncSession = Depends(get_session),
):
    bank = await _bank(db, bank_id)
    found = await rows(
        db,
        """SELECT * FROM assessment_bank_questions WHERE bank_id = :bank
                              AND (CAST(:status AS text) IS NULL OR review_status = :status) ORDER BY created_at, id""",
        {"bank": bank_id, "status": status},
    )
    content = importer.export_questions(found, format)
    await audit(db, user["id"], "assessment.bank_exported", "assessment-bank", bank_id, {"format": format, "count": len(found)})
    await db.commit()
    name = "".join(ch if ch.isalnum() else "-" for ch in bank["title"]).strip("-")[:60] or "bank"
    media = "text/csv; charset=utf-8" if format == "csv" else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    return download(content, media, f"{name}-questions.{format}")
