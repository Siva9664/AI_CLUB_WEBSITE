"""Assessment wizard: configuration, validation, pool checks, preview and publication.

Drafts are validated leniently (types and ranges). ``check`` performs the full
validation against the live approved pool; ``publish`` repeats it inside the
publishing transaction, freezes the exact question versions into
``assessment_questions`` (the assessment's pool) and materialises eligibility.
After publication, later bank edits never affect the assessment.
"""

from datetime import datetime
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import as_json, execute, from_json, one, rows
from app.services.assessments import access_codes, clock
from app.services.assessments import eligibility as elig
from app.services.assessments.common import (
    DIFFICULTIES,
    QUESTION_TYPES,
    iso,
    marks,
    new_id,
    num,
    problem,
)
from app.services.assessments.questions import LEGACY_TYPE, content_from_row, head_version_id
from app.services.assessments.selection import (
    InsufficientPool,
    available_counts,
    draw,
    ordered,
    requested_counts,
    shortages,
)

POINTS_MODE = {"equal": "equal", "per_difficulty": "difficulty", "per_question": "custom"}
SCHEME = {value: key for key, value in POINTS_MODE.items()}
MAX_QUESTIONS = 200


def _two_places(value: Decimal | None, label: str) -> Decimal | None:
    if value is None:
        return None
    if value != value.quantize(Decimal("0.01")):
        raise ValueError(f"{label} may have at most two decimal places.")
    return value


class Counts(BaseModel):
    model_config = ConfigDict(extra="forbid")
    easy: int = Field(default=0, ge=0, le=MAX_QUESTIONS)
    medium: int = Field(default=0, ge=0, le=MAX_QUESTIONS)
    hard: int = Field(default=0, ge=0, le=MAX_QUESTIONS)


class MarksConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    scheme: Literal["equal", "per_difficulty", "per_question"] = "equal"
    equal: Decimal = Field(default=Decimal("1"), gt=0, le=1000)
    easy: Decimal = Field(default=Decimal("1"), gt=0, le=1000)
    medium: Decimal = Field(default=Decimal("2"), gt=0, le=1000)
    hard: Decimal = Field(default=Decimal("3"), gt=0, le=1000)
    per_question: dict[str, Decimal] = Field(default_factory=dict)

    @model_validator(mode="after")
    def _places(self) -> "MarksConfig":
        for label in ("equal", "easy", "medium", "hard"):
            _two_places(getattr(self, label), "Marks")
        for value in self.per_question.values():
            if value <= 0 or value > 1000:
                raise ValueError("Per-question marks must be greater than 0 and at most 1000.")
            _two_places(value, "Marks")
        return self

    def for_difficulty(self, level: str) -> Decimal:
        return {"easy": self.easy, "medium": self.medium, "hard": self.hard}[level]


class NegativeConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mode: Literal["none", "fixed", "per_difficulty"] = "none"
    fixed: Decimal = Field(default=Decimal("0"), ge=0, le=1000)
    easy: Decimal = Field(default=Decimal("0"), ge=0, le=1000)
    medium: Decimal = Field(default=Decimal("0"), ge=0, le=1000)
    hard: Decimal = Field(default=Decimal("0"), ge=0, le=1000)

    @model_validator(mode="after")
    def _places(self) -> "NegativeConfig":
        for label in ("fixed", "easy", "medium", "hard"):
            _two_places(getattr(self, label), "Negative marks")
        return self

    def for_difficulty(self, level: str) -> Decimal:
        if self.mode == "fixed":
            return self.fixed
        if self.mode == "per_difficulty":
            return {"easy": self.easy, "medium": self.medium, "hard": self.hard}[level]
        return Decimal("0")


class PassConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mode: Literal["none", "marks", "percentage"] = "none"
    value: Decimal | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def _value(self) -> "PassConfig":
        if self.mode != "none" and self.value is None:
            raise ValueError("Enter the pass mark.")
        if self.mode == "percentage" and self.value is not None and self.value > 100:
            raise ValueError("The pass percentage cannot exceed 100.")
        if self.mode == "none":
            self.value = None
        if self.value is not None:
            _two_places(self.value, "The pass mark")
        return self


class AssessmentConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=2500)
    instructions: str = Field(default="", max_length=10000)
    category: str = Field(default="", max_length=100)
    opens_at: datetime | None = None
    closes_at: datetime | None = None
    duration_minutes: int = Field(default=60, ge=1, le=360)
    bank_ids: list[str] = Field(default_factory=list, max_length=50)
    selection_mode: Literal["fixed", "randomized"] = "randomized"
    difficulty_mode: Literal["per_difficulty", "unrestricted"] = "per_difficulty"
    counts: Counts = Field(default_factory=Counts)
    total_count: int = Field(default=1, ge=1, le=MAX_QUESTIONS)
    question_types: list[Literal["mcq_single", "mcq_multi", "true_false", "short_answer", "descriptive", "coding"]] = Field(default_factory=list)
    question_ids: list[str] = Field(default_factory=list, max_length=MAX_QUESTIONS)
    marks: MarksConfig = Field(default_factory=MarksConfig)
    negative: NegativeConfig = Field(default_factory=NegativeConfig)
    passing: PassConfig = Field(default_factory=PassConfig)
    randomize_questions: bool = False
    randomize_options: bool = False
    attempt_limit: int = Field(default=1, ge=1, le=10)
    eligibility: elig.EligibilityConfig = Field(default_factory=elig.EligibilityConfig)

    @field_validator("title", "description", "instructions", "category", mode="before")
    @classmethod
    def _strip(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value

    @field_validator("opens_at", "closes_at")
    @classmethod
    def _aware(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.tzinfo is None:
            raise ValueError("Use a timezone-aware ISO 8601 date-time.")
        return value

    @field_validator("bank_ids", "question_ids", mode="before")
    @classmethod
    def _unique_ids(cls, value: Any) -> Any:
        if isinstance(value, list) and len(set(map(str, value))) != len(value):
            raise ValueError("The list contains duplicates.")
        return value

    @field_validator("question_types")
    @classmethod
    def _types(cls, value: list[str]) -> list[str]:
        return [qtype for qtype in QUESTION_TYPES if qtype in set(value)]

    @model_validator(mode="after")
    def _cross(self) -> "AssessmentConfig":
        if self.opens_at and self.closes_at and self.closes_at <= self.opens_at:
            raise ValueError("The closing time must be after the opening time.")
        if self.difficulty_mode == "per_difficulty" and self.per_attempt_count() > MAX_QUESTIONS:
            raise ValueError(f"An assessment can have at most {MAX_QUESTIONS} questions.")
        return self

    def selected_difficulties(self) -> list[str]:
        if self.difficulty_mode == "unrestricted":
            return list(DIFFICULTIES)
        return [level for level in DIFFICULTIES if getattr(self.counts, level) > 0]

    def per_attempt_count(self) -> int:
        if self.difficulty_mode == "unrestricted":
            return self.total_count
        return self.counts.easy + self.counts.medium + self.counts.hard

    def requested(self) -> dict[str, int]:
        return requested_counts(self.difficulty_mode, self.counts.model_dump(), self.total_count)

    def assigned_marks(self, question_id: str, level: str) -> Decimal | None:
        if self.marks.scheme == "equal":
            return self.marks.equal
        if self.marks.scheme == "per_difficulty":
            return self.marks.for_difficulty(level)
        return self.marks.per_question.get(question_id)

    def static_max(self) -> Decimal | None:
        """Maximum marks when they do not depend on which questions are chosen."""
        count = self.per_attempt_count()
        if count <= 0:
            return None
        if self.marks.scheme == "equal":
            return self.marks.equal * count
        if self.marks.scheme == "per_difficulty":
            if self.difficulty_mode == "per_difficulty":
                return sum((self.marks.for_difficulty(level) * getattr(self.counts, level) for level in DIFFICULTIES), Decimal("0"))
            values = {self.marks.easy, self.marks.medium, self.marks.hard}
            return self.marks.easy * count if len(values) == 1 else None
        if self.selection_mode == "fixed" and self.question_ids and all(qid in self.marks.per_question for qid in self.question_ids):
            return sum((self.marks.per_question[qid] for qid in self.question_ids), Decimal("0"))
        return None


def parse_config(payload: dict) -> AssessmentConfig:
    try:
        return AssessmentConfig.model_validate(payload)
    except ValidationError as error:
        issues = []
        for issue in error.errors():
            message = str(issue.get("msg", "Invalid value.")).removeprefix("Value error, ")
            location = ".".join(str(part) for part in issue.get("loc", ()))
            issues.append(f"{location}: {message}" if location else message)
        raise problem(422, "Invalid assessment settings: " + " ".join(issues), "VALIDATION_ERROR", issues=issues) from error


# --------------------------------------------------------------- storage


async def load_row(db: AsyncSession, assessment_id: str, lock: bool = False) -> dict:
    row = await one(db, "SELECT * FROM assessments WHERE id = :id" + (" FOR UPDATE" if lock else ""), {"id": assessment_id})
    if not row:
        raise problem(404, "Assessment not found.", "NOT_FOUND")
    return row


async def bank_ids_of(db: AsyncSession, assessment_id: str) -> list[str]:
    return [
        row["bank_id"]
        for row in await rows(
            db, "SELECT bank_id FROM assessment_source_banks WHERE assessment_id = :id ORDER BY position, bank_id", {"id": assessment_id}
        )
    ]


def config_from_row(row: dict, bank_ids: list[str]) -> dict:
    filters = from_json(row.get("assignment_filters"), {}) or {}
    rules = filters.get("rules") if filters.get("engine") == 2 else None
    passing = {"mode": "none", "value": None}
    if row.get("passing_marks") is not None:
        passing = {"mode": "marks", "value": num(row["passing_marks"])}
    elif row.get("passing_percentage") is not None:
        passing = {"mode": "percentage", "value": num(row["passing_percentage"])}
    unrestricted = row.get("difficulty_mode") == "unrestricted"
    return {
        "title": row["title"],
        "description": row.get("description") or "",
        "instructions": row.get("instructions") or "",
        "category": row.get("category") or "",
        "opens_at": iso(row.get("start_at")),
        "closes_at": iso(row.get("end_at")),
        "duration_minutes": row["duration_minutes"],
        "bank_ids": bank_ids,
        "selection_mode": row.get("selection_mode") or "fixed",
        "difficulty_mode": row.get("difficulty_mode") or "per_difficulty",
        "counts": {"easy": row.get("easy_count") or 0, "medium": row.get("medium_count") or 0, "hard": row.get("hard_count") or 0},
        "total_count": row["question_count"] if unrestricted else max(1, min(MAX_QUESTIONS, row["question_count"])),
        "question_types": from_json(row.get("question_types"), []) or [],
        "question_ids": from_json(row.get("selected_question_ids"), []) or [],
        "marks": {
            "scheme": SCHEME.get(row.get("points_mode"), "equal"),
            "equal": num(row.get("marks_equal") or 1),
            "easy": num(row.get("marks_easy") or 1),
            "medium": num(row.get("marks_medium") or 2),
            "hard": num(row.get("marks_hard") or 3),
            "per_question": {key: num(value) for key, value in (from_json(row.get("question_mark_overrides"), {}) or {}).items()},
        },
        "negative": {
            "mode": row.get("negative_mode") or "none",
            "fixed": num(row.get("negative_fixed") or 0),
            "easy": num(row.get("negative_easy") or 0),
            "medium": num(row.get("negative_medium") or 0),
            "hard": num(row.get("negative_hard") or 0),
        },
        "passing": passing,
        "randomize_questions": bool(row.get("randomize_questions")),
        "randomize_options": bool(row.get("randomize_options")),
        "attempt_limit": row["attempt_limit"],
        "eligibility": rules or {},
    }


def config_of(row: dict, bank_ids: list[str]) -> AssessmentConfig:
    return AssessmentConfig.model_validate(config_from_row(row, bank_ids))


def _column_values(config: AssessmentConfig, maximum: Decimal | None = None) -> dict:
    maximum = maximum if maximum is not None else config.static_max()
    passing_marks = config.passing.value if config.passing.mode == "marks" else None
    if maximum is not None and passing_marks is not None and passing_marks > maximum:
        raise problem(422, f"The pass mark ({num(passing_marks)}) cannot exceed the maximum marks ({num(maximum)}).", "VALIDATION_ERROR")
    total_points = float(maximum) if maximum is not None else float(max(Decimal("1"), passing_marks or Decimal("1")))
    rules = config.eligibility
    mode = (
        "all"
        if rules.all_students and not (rules.student_ids or rules.identifiers or rules.group_ids or rules.has_filter())
        else ("filters" if rules.has_filter() or rules.group_ids else "selected")
    )
    return {
        "title": config.title,
        "description": config.description,
        "instructions": config.instructions,
        "category": config.category,
        "start_at": config.opens_at,
        "end_at": config.closes_at,
        "duration_minutes": config.duration_minutes,
        "bank_id": config.bank_ids[0] if config.bank_ids else None,
        "selection_mode": config.selection_mode,
        "difficulty_mode": config.difficulty_mode,
        "easy_count": config.counts.easy,
        "medium_count": config.counts.medium,
        "hard_count": config.counts.hard,
        "question_count": max(1, config.per_attempt_count()),
        "question_types": as_json(config.question_types),
        "selected_question_ids": as_json(config.question_ids),
        "points_mode": POINTS_MODE[config.marks.scheme],
        "marks_equal": config.marks.equal,
        "marks_easy": config.marks.easy,
        "marks_medium": config.marks.medium,
        "marks_hard": config.marks.hard,
        "question_mark_overrides": as_json({key: str(value) for key, value in config.marks.per_question.items()}),
        "negative_mode": config.negative.mode,
        "negative_marking_enabled": config.negative.mode != "none",
        "negative_fixed": config.negative.fixed,
        "negative_easy": config.negative.easy,
        "negative_medium": config.negative.medium,
        "negative_hard": config.negative.hard,
        "passing_marks": passing_marks,
        "passing_percentage": config.passing.value if config.passing.mode == "percentage" else None,
        "randomize_questions": config.randomize_questions,
        "randomize_options": config.randomize_options,
        "attempt_limit": config.attempt_limit,
        "assignment_mode": mode,
        "assignment_filters": as_json({"engine": 2, "rules": rules.model_dump()}),
        "max_marks": maximum,
        "total_points": total_points,
    }


async def _check_banks(db: AsyncSession, bank_ids: list[str]) -> None:
    if not bank_ids:
        return
    found = {row["id"]: row for row in await rows(db, "SELECT id, archived_at FROM assessment_banks WHERE id = ANY(:ids)", {"ids": bank_ids})}
    missing = [bank_id for bank_id in bank_ids if bank_id not in found]
    if missing:
        raise problem(422, f"Unknown question bank(s): {', '.join(missing)}.", "VALIDATION_ERROR")


async def _store_banks(db: AsyncSession, assessment_id: str, bank_ids: list[str]) -> None:
    await execute(db, "DELETE FROM assessment_source_banks WHERE assessment_id = :id", {"id": assessment_id})
    if bank_ids:
        await execute(
            db,
            "INSERT INTO assessment_source_banks (assessment_id, bank_id, position) VALUES (:a, :b, :p)",
            [{"a": assessment_id, "b": bank_id, "p": index} for index, bank_id in enumerate(bank_ids)],
        )


ASSIGNABLE = [
    "title",
    "description",
    "instructions",
    "category",
    "start_at",
    "end_at",
    "duration_minutes",
    "bank_id",
    "selection_mode",
    "difficulty_mode",
    "easy_count",
    "medium_count",
    "hard_count",
    "question_count",
    "question_types",
    "selected_question_ids",
    "points_mode",
    "marks_equal",
    "marks_easy",
    "marks_medium",
    "marks_hard",
    "question_mark_overrides",
    "negative_mode",
    "negative_marking_enabled",
    "negative_fixed",
    "negative_easy",
    "negative_medium",
    "negative_hard",
    "passing_marks",
    "passing_percentage",
    "randomize_questions",
    "randomize_options",
    "attempt_limit",
    "assignment_mode",
    "assignment_filters",
    "max_marks",
    "total_points",
]
JSON_COLUMNS = {"question_types", "selected_question_ids", "question_mark_overrides", "assignment_filters"}


def _assignments() -> str:
    return ", ".join(f"{column} = CAST(:{column} AS jsonb)" if column in JSON_COLUMNS else f"{column} = :{column}" for column in ASSIGNABLE)


async def create(db: AsyncSession, config: AssessmentConfig, actor_id: str) -> str:
    await _check_banks(db, config.bank_ids)
    values = _column_values(config)
    assessment_id = new_id()
    now = clock.now()
    columns = ", ".join(
        ["id", "kind", "assessment_type", "status", "engine_version", "allow_backward", "created_by", "created_at", "updated_at", *ASSIGNABLE]
    )
    placeholders = ", ".join(
        [
            ":id",
            "'mcq'",
            "'mixed'",
            "'draft'",
            "2",
            "TRUE",
            ":actor",
            ":at",
            ":at",
            *[f"CAST(:{c} AS jsonb)" if c in JSON_COLUMNS else f":{c}" for c in ASSIGNABLE],
        ]
    )
    await execute(db, f"INSERT INTO assessments ({columns}) VALUES ({placeholders})", {**values, "id": assessment_id, "actor": actor_id, "at": now})
    await _store_banks(db, assessment_id, config.bank_ids)
    return assessment_id


async def update_draft(db: AsyncSession, row: dict, config: AssessmentConfig) -> None:
    if row["status"] != "draft":
        raise problem(409, "Only draft assessments can be edited. Unpublish it first (only possible before any attempt).", "NOT_DRAFT")
    await _check_banks(db, config.bank_ids)
    values = _column_values(config)
    await execute(db, f"UPDATE assessments SET {_assignments()}, updated_at = :at WHERE id = :id", {**values, "id": row["id"], "at": clock.now()})
    await _store_banks(db, row["id"], config.bank_ids)


# ----------------------------------------------------------- validation


async def _pool(db: AsyncSession, config: AssessmentConfig, lock: bool = False) -> list[dict]:
    if not config.bank_ids:
        return []
    return await rows(
        db,
        """SELECT q.* FROM assessment_bank_questions q JOIN assessment_banks b ON b.id = q.bank_id
           WHERE q.bank_id = ANY(:banks) AND q.review_status = 'approved' AND b.archived_at IS NULL
             AND (cardinality(CAST(:types AS text[])) = 0 OR q.qtype = ANY(CAST(:types AS text[])))
           ORDER BY q.created_at, q.id"""
        + (" FOR SHARE OF q" if lock else ""),
        {"banks": config.bank_ids, "types": config.question_types},
    )


async def check(db: AsyncSession, config: AssessmentConfig, *, for_publish: bool, lock: bool = False) -> dict:
    """Full validation against the live approved pool. Returns a report; never raises for content issues."""
    issues: list[str] = []
    now = clock.now()
    if not config.opens_at or not config.closes_at:
        issues.append("Set both the opening and closing time.")
    elif for_publish and config.closes_at <= now:
        issues.append("The closing time is already in the past.")
    if not config.bank_ids:
        issues.append("Choose at least one question bank.")
    else:
        archived = await rows(db, "SELECT title FROM assessment_banks WHERE id = ANY(:ids) AND archived_at IS NOT NULL", {"ids": config.bank_ids})
        if archived:
            issues.append("Archived banks cannot be used: " + ", ".join(row["title"] for row in archived) + ".")
    if config.difficulty_mode == "per_difficulty" and not config.selected_difficulties():
        issues.append("Choose at least one difficulty with a question count greater than zero.")
    if config.marks.scheme == "per_question" and (config.selection_mode != "fixed" or not config.question_ids):
        issues.append("Per-question marks need a fixed selection with explicitly chosen questions.")
    if (
        config.selection_mode == "randomized"
        and config.difficulty_mode == "unrestricted"
        and config.marks.scheme == "per_difficulty"
        and len({config.marks.easy, config.marks.medium, config.marks.hard}) != 1
    ):
        issues.append(
            "Randomized unrestricted selection needs the same marks for every difficulty so every student has "
            "the same maximum marks. Use equal marks or select exact counts per difficulty."
        )
    for level in config.selected_difficulties():
        if config.marks.scheme != "per_question":
            assigned = config.assigned_marks("", level)
            negative = config.negative.for_difficulty(level)
            if assigned is not None and negative > assigned:
                issues.append(f"Negative marks for {level} questions ({num(negative)}) exceed their marks ({num(assigned)}).")
    if config.negative.mode == "fixed" and config.negative.fixed <= 0:
        issues.append("Enter the fixed negative mark, or turn negative marking off.")

    pool = await _pool(db, config, lock=lock)
    if config.difficulty_mode == "per_difficulty":
        pool = [row for row in pool if row["difficulty"].lower() in config.selected_difficulties()]
    available = available_counts(pool)
    requested = config.requested()
    by_id = {row["id"]: row for row in pool}
    chosen: list[dict] | None = None
    if config.selection_mode == "fixed" and config.question_ids:
        unknown = [qid for qid in config.question_ids if qid not in by_id]
        if unknown:
            issues.append(f"{len(unknown)} chosen question(s) are not approved questions of the selected banks, types and difficulties.")
        else:
            chosen = [by_id[qid] for qid in config.question_ids]
            explicit = available_counts(chosen)
            for level, wanted in requested.items():
                if explicit.get(level, 0) != wanted:
                    label = "questions in total" if level == "total" else f"{level} questions"
                    issues.append(f"The chosen set has {explicit.get(level, 0)} {label}; exactly {wanted} are required.")
            if config.marks.scheme == "per_question":
                missing = [qid for qid in config.question_ids if qid not in config.marks.per_question]
                extra = [qid for qid in config.marks.per_question if qid not in by_id or qid not in config.question_ids]
                if missing:
                    issues.append(f"Enter marks for every chosen question ({len(missing)} missing).")
                if extra:
                    issues.append("Per-question marks refer to questions that are not in the chosen set.")
    else:
        issues.extend(shortages(available, requested))

    maximum = config.static_max()
    if maximum is None and chosen is not None and config.marks.scheme != "per_question":
        maximum = sum((config.assigned_marks(row["id"], row["difficulty"].lower()) for row in chosen), Decimal("0"))
    if config.passing.mode == "marks" and maximum is not None and config.passing.value > maximum:
        issues.append(f"The pass mark ({num(config.passing.value)}) exceeds the maximum marks ({num(maximum)}).")

    roster_size = None
    if for_publish:
        ids, eligibility_issues = await elig.resolve(db, config.eligibility)
        issues.extend(eligibility_issues)
        roster_size = len(ids)
    return {
        "ok": not issues,
        "issues": issues,
        "available": available,
        "requested": requested,
        "questions_per_attempt": config.per_attempt_count(),
        "max_marks": num(maximum),
        "eligible_students": roster_size,
        "_pool": pool,
        "_chosen": chosen,
        "_max": maximum,
    }


def public_report(report: dict) -> dict:
    return {key: value for key, value in report.items() if not key.startswith("_")}


def _negative_for(config: AssessmentConfig, level: str) -> Decimal:
    return config.negative.for_difficulty(level)


async def publish(db: AsyncSession, row: dict, actor_id: str) -> dict:
    if row.get("engine_version") != 2:
        raise problem(409, "Assessments created in the previous system cannot be published here; create a new one.", "LEGACY_ASSESSMENT")
    if row["status"] != "draft":
        raise problem(409, "Only draft assessments can be published.", "NOT_DRAFT")
    config = config_of(row, await bank_ids_of(db, row["id"]))
    report = await check(db, config, for_publish=True, lock=True)
    if not report["ok"]:
        raise problem(
            422,
            "The assessment cannot be published: " + " ".join(report["issues"]),
            "PUBLISH_BLOCKED",
            issues=report["issues"],
            report=public_report(report),
        )
    pool: list[dict] = report["_pool"]
    if config.selection_mode == "fixed":
        if report["_chosen"] is not None:
            frozen = report["_chosen"]
            frozen = [{**item, "position": index} for index, item in enumerate(frozen)]
        else:
            try:
                frozen = ordered(draw(pool, config.requested()), randomize=False)
            except InsufficientPool as error:  # pragma: no cover - check() already verified sufficiency
                raise problem(422, str(error), "INSUFFICIENT_POOL", issues=error.issues) from error
    else:
        frozen = pool

    now = clock.now()
    pool_rows = []
    maximum_fixed = Decimal("0")
    heads = {
        item["question_id"]: int(item["id"])
        for item in await rows(
            db,
            """SELECT v.id, v.question_id FROM assessment_question_versions v
           JOIN unnest(CAST(:ids AS text[]), CAST(:versions AS int[])) AS t(qid, ver) ON v.question_id = t.qid AND v.version = t.ver""",
            {"ids": [q["id"] for q in frozen], "versions": [int(q["version"]) for q in frozen]},
        )
    }
    for position, question in enumerate(frozen):
        level = question["difficulty"].lower()
        assigned = config.assigned_marks(question["id"], level)
        negative = _negative_for(config, level)
        if assigned is None or assigned <= 0:
            raise problem(422, "Every question needs marks greater than zero.", "PUBLISH_BLOCKED")
        if negative > assigned:
            raise problem(422, f"Negative marks ({num(negative)}) exceed the marks of a {level} question ({num(assigned)}).", "PUBLISH_BLOCKED")
        maximum_fixed += assigned
        content = content_from_row(question)
        options = content["options"]
        correct_ids = content["correct_option_ids"]
        indices = [i for i, option in enumerate(options) if option["id"] in correct_ids]
        pool_rows.append(
            {
                "id": new_id(),
                "assessment_id": row["id"],
                "source": question["id"],
                "position": position,
                "kind": "mcq" if content["type"] in ("mcq_single", "true_false") else "coding",
                "prompt": content["prompt"],
                "options_json": as_json([option["text"] for option in options]),
                "correct_option": indices[0] if content["type"] in ("mcq_single", "true_false") and indices and indices[0] <= 3 else None,
                "points": float(assigned),
                "language": (content.get("coding") or {}).get("language", ""),
                "question_type": LEGACY_TYPE[content["type"]],
                "correct_options_json": as_json(indices),
                "model_answer": (content["accepted_answers"] or [""])[0],
                "subject": content["subject"],
                "topic": content["topic"],
                "difficulty": question["difficulty"],
                "explanation": content["explanation"],
                "question_version": content["version"],
                "option_ids_json": as_json([option["id"] for option in options]),
                "correct_option_id": correct_ids[0] if len(correct_ids) == 1 else None,
                "correct_option_ids_json": as_json(correct_ids),
                "version_id": heads.get(question["id"]) or await head_version_id(db, question),
                "content_json": as_json(content),
                "bank_id": question["bank_id"],
                "marks": assigned,
                "negative_marks": negative,
            }
        )
    await execute(
        db,
        """INSERT INTO assessment_questions
             (id, assessment_id, source_question_id, position, kind, prompt, options_json, correct_option, points, language,
              external_url, question_type, correct_options_json, model_answer, negative_points, subject, topic, difficulty,
              explanation, question_version, option_ids_json, correct_option_id, correct_option_ids_json, version_id,
              content_json, bank_id, marks, negative_marks)
           VALUES (:id, :assessment_id, :source, :position, :kind, :prompt, CAST(:options_json AS jsonb), :correct_option,
              :points, :language, '', :question_type, CAST(:correct_options_json AS jsonb), :model_answer, 0, :subject,
              :topic, :difficulty, :explanation, :question_version, CAST(:option_ids_json AS jsonb), :correct_option_id,
              CAST(:correct_option_ids_json AS jsonb), :version_id, CAST(:content_json AS jsonb), :bank_id, :marks,
              :negative_marks)""",
        pool_rows,
    )
    if config.selection_mode == "fixed":
        maximum = maximum_fixed
    else:
        maximum = config.static_max()
        if maximum is None:  # pragma: no cover - rejected by check()
            raise problem(422, "Randomized selections need a constant maximum.", "PUBLISH_BLOCKED")
    if config.passing.mode == "marks" and config.passing.value > maximum:
        raise problem(422, f"The pass mark ({num(config.passing.value)}) exceeds the maximum marks ({num(maximum)}).", "PUBLISH_BLOCKED")
    student_ids, _issues = await elig.resolve(db, config.eligibility)
    await elig.materialise(db, row["id"], student_ids)
    await execute(
        db,
        """UPDATE assessments SET status = 'published', max_marks = :max, total_points = :total, question_count = :count,
             access_code_secret = coalesce(access_code_secret, :secret), published_at = :at, published_by = :actor,
             updated_at = :at
           WHERE id = :id""",
        {
            "max": marks(maximum),
            "total": float(maximum),
            "count": config.per_attempt_count(),
            "secret": access_codes.new_secret(),
            "at": now,
            "actor": actor_id,
            "id": row["id"],
        },
    )
    return {"pool_size": len(pool_rows), "max_marks": num(maximum), "eligible_students": len(student_ids)}


async def unpublish(db: AsyncSession, row: dict) -> None:
    if row["status"] != "published":
        raise problem(409, "Only published assessments can be unpublished.", "NOT_PUBLISHED")
    attempts = await one(db, "SELECT 1 AS found FROM assessment_attempts WHERE assessment_id = :id LIMIT 1", {"id": row["id"]})
    if attempts:
        raise problem(409, "Students have already attempted this assessment; close it instead.", "HAS_ATTEMPTS")
    await execute(db, "DELETE FROM assessment_questions WHERE assessment_id = :id", {"id": row["id"]})
    await execute(
        db,
        """UPDATE assessments SET status = 'draft', published_at = NULL, published_by = NULL, updated_at = :at
                         WHERE id = :id""",
        {"id": row["id"], "at": clock.now()},
    )


async def preview(db: AsyncSession, row: dict) -> dict:
    """Admin preview with answer keys: the frozen set/pool once published, otherwise a sample draw."""
    config = config_of(row, await bank_ids_of(db, row["id"]))
    if row["status"] != "draft":
        frozen = await rows(db, "SELECT * FROM assessment_questions WHERE assessment_id = :id ORDER BY position", {"id": row["id"]})
        questions = [
            {
                **from_json(item["content_json"], {}),
                "marks": num(item["marks"]),
                "negative_marks": num(item["negative_marks"]),
                "version_id": item["version_id"],
            }
            for item in frozen
            if item.get("content_json") is not None
        ]
        return {
            "mode": "frozen_set" if config.selection_mode == "fixed" else "frozen_pool",
            "questions": questions,
            "max_marks": num(row.get("max_marks")),
        }
    report = await check(db, config, for_publish=False)
    if not report["ok"]:
        return {"mode": "invalid", "questions": [], "report": public_report(report)}
    chosen = report["_chosen"] or ordered(draw(report["_pool"], config.requested()), config.randomize_questions)
    questions = []
    for question in chosen:
        level = question["difficulty"].lower()
        questions.append(
            {
                **content_from_row(question),
                "marks": num(config.assigned_marks(question["id"], level)),
                "negative_marks": num(_negative_for(config, level)),
            }
        )
    mode = "explicit_set" if report["_chosen"] is not None else "sample_draw"
    return {
        "mode": mode,
        "questions": questions,
        "report": public_report(report),
        "note": None
        if mode == "explicit_set"
        else (
            "Fixed sets are drawn once at publication; this is an example."
            if config.selection_mode == "fixed"
            else "Each student receives an independent draw like this one."
        ),
    }


def lifecycle(row: dict) -> str:
    """draft -> scheduled -> open -> closed -> archived (time-aware view of the stored status)."""
    status, now = row["status"], clock.now()
    if status == "published":
        if row.get("start_at") is not None and now < row["start_at"]:
            return "scheduled"
        if row.get("end_at") is not None and now >= row["end_at"]:
            return "closed"
        return "open"
    return status


def admin_view(row: dict, bank_ids: list[str], stats: dict | None = None) -> dict:
    view = {
        "id": row["id"],
        "engine": "v2" if row.get("engine_version") == 2 else "legacy",
        "status": row["status"],
        "lifecycle": lifecycle(row),
        "config": config_from_row(row, bank_ids),
        "max_marks": num(row.get("max_marks")),
        "questions_per_attempt": row["question_count"],
        "marks_visible": bool(row.get("marks_visible")),
        "results_released": row.get("results_published_at") is not None,
        "results_released_at": iso(row.get("results_published_at")),
        "published_at": iso(row.get("published_at")),
        "closed_at": iso(row.get("closed_at")),
        "created_by": row.get("created_by"),
        "created_at": iso(row.get("created_at")),
        "updated_at": iso(row.get("updated_at")),
    }
    if stats is not None:
        view["stats"] = stats
    return view
