"""Question banks: validation, canonical content, versioning and review workflow.

A bank question row always holds the *head* version. Every create/edit writes
an immutable snapshot to ``assessment_question_versions``; editing bumps the
version and returns the question to ``draft`` so only reviewed content is ever
selectable. Assessments freeze the exact version they use at publication.
"""

import secrets
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import as_json, execute, from_json, one, rows, scalar
from app.services.assessments import clock
from app.services.assessments.common import (
    OPTION_TYPES,
    api_difficulty,
    db_difficulty,
    iso,
    marks,
    new_id,
    normalize_text,
    num,
    problem,
)

LEGACY_TYPE = {
    "mcq_single": "mcq",
    "mcq_multi": "multiple_select",
    "true_false": "true_false",
    "short_answer": "short_answer",
    "descriptive": "descriptive",
    "coding": "coding",
}
STATUSES = ("draft", "pending", "approved", "rejected", "archived")
TRUE_FALSE = ["True", "False"]
MAX_OPTIONS = 10


class Sample(BaseModel):
    model_config = ConfigDict(extra="forbid")
    input: str = Field(default="", max_length=5000)
    output: str = Field(default="", max_length=5000)


class CodingSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")
    input_format: str = Field(default="", max_length=5000)
    output_format: str = Field(default="", max_length=5000)
    constraints: str = Field(default="", max_length=5000)
    samples: list[Sample] = Field(default_factory=list, max_length=10)
    language: str = Field(default="", max_length=60)

    @field_validator("input_format", "output_format", "constraints", "language", mode="before")
    @classmethod
    def _strip(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class QuestionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["mcq_single", "mcq_multi", "true_false", "short_answer", "descriptive", "coding"]
    difficulty: Literal["easy", "medium", "hard"]
    prompt: str = Field(min_length=1, max_length=20000)
    options: list[str] = Field(default_factory=list, max_length=MAX_OPTIONS)
    correct_options: list[int] = Field(default_factory=list, max_length=MAX_OPTIONS)
    accepted_answers: list[str] = Field(default_factory=list, max_length=20)
    explanation: str = Field(default="", max_length=10000)
    tags: list[str] = Field(default_factory=list, max_length=20)
    default_marks: Decimal = Field(default=Decimal("1"), gt=0, le=1000)
    coding: CodingSpec | None = None
    rubric: str = Field(default="", max_length=10000)
    subject: str = Field(default="", max_length=120)
    topic: str = Field(default="", max_length=120)

    @field_validator("prompt", "explanation", "rubric", "subject", "topic", mode="before")
    @classmethod
    def _strip(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value

    @field_validator("difficulty", mode="before")
    @classmethod
    def _difficulty(cls, value: Any) -> Any:
        return value.strip().lower() if isinstance(value, str) else value

    @field_validator("options", "accepted_answers", mode="before")
    @classmethod
    def _strip_items(cls, value: Any) -> Any:
        return [item.strip() if isinstance(item, str) else item for item in value] if isinstance(value, list) else value

    @field_validator("tags", mode="before")
    @classmethod
    def _tags(cls, value: Any) -> Any:
        if not isinstance(value, list):
            return value
        seen: dict[str, str] = {}
        for item in value:
            tag = " ".join(str(item).split())
            if tag and tag.casefold() not in seen:
                seen[tag.casefold()] = tag
        return list(seen.values())

    @model_validator(mode="after")
    def _rules(self) -> "QuestionIn":
        if not self.prompt:
            raise ValueError("The question text is required.")
        if any(len(tag) > 50 for tag in self.tags):
            raise ValueError("Tags must be at most 50 characters.")
        if self.default_marks != self.default_marks.quantize(Decimal("0.01")):
            raise ValueError("Marks may have at most two decimal places.")
        if self.type == "true_false":
            if self.options and [o.casefold() for o in self.options] != ["true", "false"]:
                raise ValueError("True/false questions use the fixed options True and False.")
            self.options = list(TRUE_FALSE)
        if self.type in OPTION_TYPES:
            if len(self.options) < 2:
                raise ValueError("Provide at least two options.")
            if any(not option for option in self.options):
                raise ValueError("Options cannot be empty.")
            if any(len(option) > 2000 for option in self.options):
                raise ValueError("Options must be at most 2000 characters.")
            if len({normalize_text(option) for option in self.options}) != len(self.options):
                raise ValueError("Options must be distinct.")
            if len(set(self.correct_options)) != len(self.correct_options):
                raise ValueError("Correct options must not repeat.")
            if any(index < 0 or index >= len(self.options) for index in self.correct_options):
                raise ValueError("A correct option refers to an option that does not exist.")
            if self.type in ("mcq_single", "true_false") and len(self.correct_options) != 1:
                raise ValueError("Choose exactly one correct option.")
            if self.type == "mcq_multi" and not self.correct_options:
                raise ValueError("Choose at least one correct option.")
            if self.accepted_answers:
                raise ValueError("Accepted answers apply only to short-answer questions.")
        else:
            if self.options or self.correct_options:
                raise ValueError("Options apply only to multiple-choice and true/false questions.")
            if self.type != "short_answer" and self.accepted_answers:
                raise ValueError("Accepted answers apply only to short-answer questions.")
        if self.type == "short_answer":
            if any(not answer or len(answer) > 500 for answer in self.accepted_answers):
                raise ValueError("Accepted answers must be 1-500 characters.")
            unique: dict[str, str] = {}
            for answer in self.accepted_answers:
                unique.setdefault(normalize_text(answer), answer)
            self.accepted_answers = list(unique.values())
        if self.type == "coding":
            self.coding = self.coding or CodingSpec()
        elif self.coding is not None:
            raise ValueError("Coding details apply only to coding questions.")
        return self


def validation_messages(error: ValidationError) -> list[str]:
    messages = []
    for issue in error.errors():
        message = str(issue.get("msg", "Invalid value.")).removeprefix("Value error, ")
        location = ".".join(str(part) for part in issue.get("loc", ()) if part != "__root__")
        messages.append(f"{location}: {message}" if location and issue.get("type") != "value_error" else message)
    return messages


def parse_question(payload: dict) -> QuestionIn:
    try:
        return QuestionIn.model_validate(payload)
    except ValidationError as error:
        raise problem(
            422, "The question is invalid: " + " ".join(validation_messages(error)), "VALIDATION_ERROR", issues=validation_messages(error)
        ) from error


# ----------------------------------------------------------- canonical form


def duplicate_key(prompt: str, options: list[str]) -> str:
    return normalize_text(prompt) + "\x1f" + "\x1e".join(sorted(normalize_text(option) for option in options))


def row_option_ids(row: dict) -> list[str]:
    options = from_json(row.get("options_json"), []) or []
    ids = from_json(row.get("option_ids_json"), []) or []
    if len(ids) == len(options):
        return [str(item) for item in ids]
    return [f"{row['id']}:option:{index + 1}" for index in range(len(options))]


def row_correct_indices(row: dict) -> list[int]:
    indices = from_json(row.get("correct_options_json"), []) or []
    if row.get("qtype") in ("mcq_single", "true_false") and not indices and row.get("correct_option") is not None:
        indices = [row["correct_option"]]
    return [int(index) for index in indices]


def content_from_row(row: dict) -> dict:
    """Canonical, self-contained question content (including answer keys)."""
    options = [str(option) for option in (from_json(row.get("options_json"), []) or [])]
    ids = row_option_ids(row)
    qtype = row["qtype"]
    correct = [ids[index] for index in row_correct_indices(row) if 0 <= index < len(ids)] if qtype in OPTION_TYPES else []
    coding = from_json(row.get("coding_json"), {}) or {}
    if qtype == "coding":
        coding = {
            "input_format": coding.get("input_format", ""),
            "output_format": coding.get("output_format", ""),
            "constraints": coding.get("constraints", ""),
            "samples": coding.get("samples", []),
            "language": coding.get("language", row.get("language") or ""),
        }
    return {
        "schema": 2,
        "question_id": row["id"],
        "bank_id": row["bank_id"],
        "version": int(row.get("version") or 1),
        "type": qtype,
        "difficulty": api_difficulty(row.get("difficulty")),
        "prompt": row["prompt"],
        "options": [{"id": ids[index], "text": text} for index, text in enumerate(options)] if qtype in OPTION_TYPES else [],
        "correct_option_ids": correct,
        "accepted_answers": list(from_json(row.get("accepted_answers"), []) or []) if qtype == "short_answer" else [],
        "explanation": row.get("explanation") or "",
        "tags": list(from_json(row.get("tags"), []) or []),
        "coding": coding if qtype == "coding" else None,
        "rubric": row.get("rubric") or "",
        "subject": row.get("subject") or "",
        "topic": row.get("topic") or "",
        "default_marks": num(marks(row.get("points") or 1)),
    }


def question_view(row: dict) -> dict:
    content = content_from_row(row)
    return {
        "id": row["id"],
        "bank_id": row["bank_id"],
        "type": content["type"],
        "difficulty": content["difficulty"],
        "prompt": content["prompt"],
        "options": content["options"],
        "correct_options": [i for i, option in enumerate(content["options"]) if option["id"] in content["correct_option_ids"]],
        "correct_option_ids": content["correct_option_ids"],
        "accepted_answers": content["accepted_answers"],
        "explanation": content["explanation"],
        "tags": content["tags"],
        "coding": content["coding"],
        "rubric": content["rubric"],
        "subject": content["subject"],
        "topic": content["topic"],
        "default_marks": content["default_marks"],
        "status": row["review_status"],
        "version": int(row.get("version") or 1),
        "review_reason": row.get("review_reason") or "",
        "reviewed_by": row.get("reviewed_by"),
        "reviewed_at": iso(row.get("reviewed_at")),
        "created_by": row.get("created_by"),
        "created_at": iso(row.get("created_at")),
        "updated_at": iso(row.get("updated_at")),
    }


def _option_ids(options: list[str], previous: list[dict] | None) -> list[str]:
    available = {}
    for option in previous or []:
        available.setdefault(normalize_text(option["text"]), []).append(option["id"])
    ids = []
    for text in options:
        reuse = available.get(normalize_text(text))
        ids.append(reuse.pop(0) if reuse else "opt_" + secrets.token_hex(6))
    return ids


def _row_values(question: QuestionIn, option_ids: list[str]) -> dict:
    single = question.type in ("mcq_single", "true_false")
    correct_option = question.correct_options[0] if single and question.correct_options[0] <= 3 else None
    return {
        "kind": "mcq" if question.type in ("mcq_single", "true_false") else "coding",
        "question_type": LEGACY_TYPE[question.type],
        "qtype": question.type,
        "prompt": question.prompt,
        "options_json": as_json(question.options),
        "option_ids_json": as_json(option_ids),
        "correct_option": correct_option,
        "correct_options_json": as_json(question.correct_options),
        "accepted_answers": as_json(question.accepted_answers),
        "model_answer": question.accepted_answers[0] if question.type == "short_answer" and question.accepted_answers else "",
        "points": float(question.default_marks),
        "language": question.coding.language if question.coding else "",
        "difficulty": db_difficulty(question.difficulty),
        "explanation": question.explanation,
        "tags": as_json(question.tags),
        "coding_json": as_json(question.coding.model_dump() if question.coding else {}),
        "rubric": question.rubric,
        "subject": question.subject,
        "topic": question.topic,
    }


QUESTION_SELECT = "SELECT q.* FROM assessment_bank_questions q"


async def _record_version(db: AsyncSession, question_id: str, actor_id: str | None) -> int:
    row = await one(db, "SELECT * FROM assessment_bank_questions WHERE id = :id", {"id": question_id})
    assert row is not None
    return int(
        await scalar(
            db,
            """INSERT INTO assessment_question_versions (question_id, version, snapshot, actor_id, created_at)
           VALUES (:question_id, :version, CAST(:snapshot AS jsonb), :actor, :at) RETURNING id""",
            {"question_id": question_id, "version": row["version"], "snapshot": as_json(content_from_row(row)), "actor": actor_id, "at": clock.now()},
        )
    )


async def head_version_id(db: AsyncSession, row: dict) -> int:
    """Version id of the question's head content (created if a legacy row lacks one)."""
    version_id = await scalar(
        db, "SELECT id FROM assessment_question_versions WHERE question_id = :id AND version = :v", {"id": row["id"], "v": row["version"]}
    )
    if version_id is None:
        version_id = await _record_version(db, row["id"], row.get("created_by"))
    return int(version_id)


async def _history(
    db: AsyncSession, question_id: str, actor_id: str | None, action: str, from_status: str | None, to_status: str, version: int, reason: str = ""
) -> None:
    await execute(
        db,
        """INSERT INTO assessment_question_review_history
             (question_id, actor_id, action, from_status, to_status, reason, version, created_at)
           VALUES (:q, :actor, :action, :from_status, :to_status, :reason, :version, :at)""",
        {
            "q": question_id,
            "actor": actor_id,
            "action": action,
            "from_status": from_status,
            "to_status": to_status,
            "reason": reason,
            "version": version,
            "at": clock.now(),
        },
    )


async def insert_questions(db: AsyncSession, bank_id: str, questions: list[QuestionIn], actor_id: str, status: str = "draft") -> list[str]:
    """Insert new questions (version 1) with their version snapshots and history in the caller's transaction."""
    if status not in ("draft", "pending"):
        raise problem(422, "New questions start as draft or pending.", "VALIDATION_ERROR")
    now = clock.now()
    ids: list[str] = []
    params = []
    for question in questions:
        question_id = new_id()
        ids.append(question_id)
        values = _row_values(question, _option_ids(question.options, None))
        params.append({**values, "id": question_id, "bank_id": bank_id, "status": status, "actor": actor_id, "at": now})
    if not params:
        return ids
    await execute(
        db,
        """INSERT INTO assessment_bank_questions
             (id, bank_id, kind, question_type, qtype, prompt, options_json, option_ids_json, correct_option,
              correct_options_json, accepted_answers, model_answer, points, language, difficulty, explanation, tags,
              coding_json, rubric, subject, topic, review_status, version, created_by, updated_by, created_at, updated_at)
           VALUES (:id, :bank_id, :kind, :question_type, :qtype, :prompt, CAST(:options_json AS jsonb),
              CAST(:option_ids_json AS jsonb), :correct_option, CAST(:correct_options_json AS jsonb),
              CAST(:accepted_answers AS jsonb), :model_answer, :points, :language, :difficulty, :explanation,
              CAST(:tags AS jsonb), CAST(:coding_json AS jsonb), :rubric, :subject, :topic, :status, 1, :actor, :actor,
              :at, :at)""",
        params,
    )
    inserted = await rows(db, "SELECT * FROM assessment_bank_questions WHERE id = ANY(:ids)", {"ids": ids})
    await execute(
        db,
        """INSERT INTO assessment_question_versions (question_id, version, snapshot, actor_id, created_at)
           VALUES (:id, 1, CAST(:snapshot AS jsonb), :actor, :at)""",
        [{"id": row["id"], "snapshot": as_json(content_from_row(row)), "actor": actor_id, "at": now} for row in inserted],
    )
    await execute(
        db,
        """INSERT INTO assessment_question_review_history
             (question_id, actor_id, action, from_status, to_status, reason, version, created_at)
           VALUES (:id, :actor, 'created', NULL, :status, '', 1, :at)""",
        [{"id": question_id, "actor": actor_id, "status": status, "at": now} for question_id in ids],
    )
    if status == "pending":
        await execute(
            db,
            """INSERT INTO assessment_question_review_history
                 (question_id, actor_id, action, from_status, to_status, reason, version, created_at)
               VALUES (:id, :actor, 'submitted', 'draft', 'pending', '', 1, :at)""",
            [{"id": question_id, "actor": actor_id, "at": now} for question_id in ids],
        )
    await execute(
        db, "UPDATE assessment_banks SET updated_at = :at, updated_by = :actor WHERE id = :id", {"at": now, "actor": actor_id, "id": bank_id}
    )
    return ids


async def edit_question(db: AsyncSession, bank_id: str, question_id: str, question: QuestionIn, actor_id: str) -> dict:
    current = await one(
        db, "SELECT * FROM assessment_bank_questions WHERE id = :id AND bank_id = :bank FOR UPDATE", {"id": question_id, "bank": bank_id}
    )
    if not current:
        raise problem(404, "Question not found.", "NOT_FOUND")
    if current["review_status"] == "archived":
        raise problem(409, "Restore this archived question before editing it.", "QUESTION_ARCHIVED")
    previous = content_from_row(current)["options"]
    values = _row_values(question, _option_ids(question.options, previous))
    version = int(current["version"]) + 1
    await execute(
        db,
        """UPDATE assessment_bank_questions SET kind = :kind, question_type = :question_type, qtype = :qtype,
             prompt = :prompt, options_json = CAST(:options_json AS jsonb), option_ids_json = CAST(:option_ids_json AS jsonb),
             correct_option = :correct_option, correct_options_json = CAST(:correct_options_json AS jsonb),
             accepted_answers = CAST(:accepted_answers AS jsonb), model_answer = :model_answer, points = :points,
             language = :language, difficulty = :difficulty, explanation = :explanation, tags = CAST(:tags AS jsonb),
             coding_json = CAST(:coding_json AS jsonb), rubric = :rubric, subject = :subject, topic = :topic,
             review_status = 'draft', reviewed_by = NULL, reviewed_at = NULL, review_reason = '',
             version = :version, updated_by = :actor, updated_at = :at
           WHERE id = :id""",
        {**values, "version": version, "actor": actor_id, "at": clock.now(), "id": question_id},
    )
    await _record_version(db, question_id, actor_id)
    await _history(db, question_id, actor_id, "edited", current["review_status"], "draft", version)
    row = await one(db, "SELECT * FROM assessment_bank_questions WHERE id = :id", {"id": question_id})
    return question_view(row)


TRANSITIONS = {
    # action: (allowed from, to, history action)
    "submit": (("draft", "rejected"), "pending", "submitted"),
    # A reviewer may approve straight from draft or rejected; the history keeps the real from-status.
    "approve": (("draft", "pending", "rejected"), "approved", "approved"),
    "reject": (("pending",), "rejected", "rejected"),
    "archive": (("draft", "pending", "approved", "rejected"), "archived", "archived"),
    "restore": (("archived",), "draft", "restored"),
}


async def transition(db: AsyncSession, bank_id: str, question_ids: list[str], action: str, actor_id: str, reason: str = "") -> list[dict]:
    """Apply one review action to every question, all-or-nothing."""
    if action not in TRANSITIONS:
        raise problem(422, "Unknown review action.", "VALIDATION_ERROR")
    allowed, target, history_action = TRANSITIONS[action]
    if action == "reject" and not reason.strip():
        raise problem(422, "A reason is required to reject a question.", "VALIDATION_ERROR")
    unique_ids = list(dict.fromkeys(question_ids))
    found = await rows(
        db,
        "SELECT id, review_status, version FROM assessment_bank_questions WHERE bank_id = :bank AND id = ANY(:ids) ORDER BY id FOR UPDATE",
        {"bank": bank_id, "ids": unique_ids},
    )
    known = {row["id"]: row for row in found}
    missing = [question_id for question_id in unique_ids if question_id not in known]
    if missing:
        raise problem(404, f"{len(missing)} question(s) were not found in this bank.", "NOT_FOUND", question_ids=missing)
    invalid = [row["id"] for row in found if row["review_status"] not in allowed]
    if invalid:
        raise problem(
            409,
            f"Cannot {action} {len(invalid)} question(s) in their current status (allowed from: {', '.join(allowed)}). Nothing was changed.",
            "INVALID_TRANSITION",
            question_ids=invalid,
        )
    now = clock.now()
    reviewed = action in ("approve", "reject")
    await execute(
        db,
        f"""UPDATE assessment_bank_questions SET review_status = :target, updated_at = :at, updated_by = :actor,
              review_reason = :reason,
              archived_at = {":at" if target == "archived" else "NULL"}
              {", reviewed_by = :actor, reviewed_at = :at" if reviewed else ", reviewed_by = NULL, reviewed_at = NULL"}
            WHERE id = ANY(:ids)""",
        {"target": target, "at": now, "actor": actor_id, "reason": reason.strip(), "ids": unique_ids},
    )
    await execute(
        db,
        """INSERT INTO assessment_question_review_history
             (question_id, actor_id, action, from_status, to_status, reason, version, created_at)
           VALUES (:id, :actor, :action, :from_status, :to_status, :reason, :version, :at)""",
        [
            {
                "id": row["id"],
                "actor": actor_id,
                "action": history_action,
                "from_status": row["review_status"],
                "to_status": target,
                "reason": reason.strip(),
                "version": row["version"],
                "at": now,
            }
            for row in found
        ],
    )
    return [{"id": row["id"], "from": row["review_status"], "to": target} for row in found]


# ------------------------------------------------------------------ banks


def bank_view(row: dict) -> dict:
    counts = from_json(row.get("counts"), {}) or {}
    return {
        "id": row["id"],
        "title": row["title"],
        "description": row.get("description") or "",
        "academic_year": row.get("academic_year"),
        "batch": row.get("batch") or "",
        "archived": row.get("archived_at") is not None,
        "archived_at": iso(row.get("archived_at")),
        "created_by": row.get("created_by"),
        "created_at": iso(row.get("created_at")),
        "updated_at": iso(row.get("updated_at")),
        "question_count": int(counts.get("total", 0)),
        "by_status": {status: int(counts.get(status, 0)) for status in STATUSES},
        "approved_by_difficulty": {level: int(counts.get(f"approved_{level}", 0)) for level in ("easy", "medium", "hard")},
    }


BANK_SELECT = """
SELECT b.*, (
  SELECT jsonb_build_object(
    'total', count(*),
    'draft', count(*) FILTER (WHERE q.review_status = 'draft'),
    'pending', count(*) FILTER (WHERE q.review_status = 'pending'),
    'approved', count(*) FILTER (WHERE q.review_status = 'approved'),
    'rejected', count(*) FILTER (WHERE q.review_status = 'rejected'),
    'archived', count(*) FILTER (WHERE q.review_status = 'archived'),
    'approved_easy', count(*) FILTER (WHERE q.review_status = 'approved' AND q.difficulty = 'EASY'),
    'approved_medium', count(*) FILTER (WHERE q.review_status = 'approved' AND q.difficulty = 'MEDIUM'),
    'approved_hard', count(*) FILTER (WHERE q.review_status = 'approved' AND q.difficulty = 'HARD'))
  FROM assessment_bank_questions q WHERE q.bank_id = b.id) AS counts
FROM assessment_banks b
"""


async def get_bank(db: AsyncSession, bank_id: str) -> dict:
    row = await one(db, BANK_SELECT + " WHERE b.id = :id", {"id": bank_id})
    if not row:
        raise problem(404, "Question bank not found.", "NOT_FOUND")
    return row


async def existing_duplicate_keys(db: AsyncSession, bank_id: str) -> dict[str, str]:
    found = await rows(
        db,
        """SELECT id, prompt, options_json FROM assessment_bank_questions
                               WHERE bank_id = :bank AND review_status <> 'archived'""",
        {"bank": bank_id},
    )
    return {duplicate_key(row["prompt"], [str(o) for o in (from_json(row["options_json"], []) or [])]): row["id"] for row in found}
