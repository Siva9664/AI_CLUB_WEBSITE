"""Response validation, automatic grading, manual evaluation and totals.

* mcq_single / true_false: the chosen option must be the key.
* mcq_multi: exact set match earns full marks; anything else is wrong.
* short_answer: automatic when accepted answers exist (case- and whitespace-
  insensitive); otherwise it waits for manual evaluation.
* descriptive / coding: always manual (code is never executed). Blank
  responses are graded 0 automatically.
* Negative marks apply only when configured and only to answered, wrong
  responses. Unanswered questions score 0.
* The attempt total is the sum of question marks, floored at 0 (as in the
  legacy engine); it is final once no question awaits manual evaluation.
"""

from decimal import Decimal
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import audit
from app.core.database import as_json, execute, from_json, one
from app.services.assessments import clock
from app.services.assessments.common import dec, marks, normalize_text, num, problem

TEXT_LIMITS = {"short_answer": 2000, "descriptive": 20000}
CODE_LIMIT = 100000


def validate_response(snapshot: dict, response: Any) -> dict | None:
    """Return the normalised response for storage (None clears the answer)."""
    if response is None:
        return None
    if not isinstance(response, dict):
        raise problem(422, "The response must be an object.", "INVALID_RESPONSE")
    qtype = snapshot["type"]
    option_ids = {option["id"] for option in snapshot.get("options", [])}
    if qtype in ("mcq_single", "true_false"):
        if set(response) - {"option_id"}:
            raise problem(422, 'Single-choice responses look like {"option_id": ...}.', "INVALID_RESPONSE")
        value = response.get("option_id")
        if value is None or value == "":
            return None
        if not isinstance(value, str) or value not in option_ids:
            raise problem(422, "The selected option does not belong to this question.", "INVALID_RESPONSE")
        return {"option_id": value}
    if qtype == "mcq_multi":
        if set(response) - {"option_ids"}:
            raise problem(422, 'Multiple-choice responses look like {"option_ids": [...]}.', "INVALID_RESPONSE")
        values = response.get("option_ids") or []
        if not isinstance(values, list) or any(not isinstance(v, str) for v in values):
            raise problem(422, "option_ids must be a list of option ids.", "INVALID_RESPONSE")
        if len(set(values)) != len(values) or any(v not in option_ids for v in values):
            raise problem(422, "The selected options are invalid for this question.", "INVALID_RESPONSE")
        return {"option_ids": values} if values else None
    if qtype in TEXT_LIMITS:
        if set(response) - {"text"}:
            raise problem(422, 'Text responses look like {"text": ...}.', "INVALID_RESPONSE")
        text = response.get("text")
        if text is None:
            return None
        if not isinstance(text, str) or len(text) > TEXT_LIMITS[qtype]:
            raise problem(422, f"Answers are limited to {TEXT_LIMITS[qtype]} characters.", "INVALID_RESPONSE")
        return {"text": text}
    # coding
    if set(response) - {"code", "language"}:
        raise problem(422, 'Coding responses look like {"code": ..., "language": ...}.', "INVALID_RESPONSE")
    code, language = response.get("code"), response.get("language", "")
    if code is None:
        return None
    if not isinstance(code, str) or len(code) > CODE_LIMIT or not isinstance(language, str) or len(language) > 60:
        raise problem(422, f"Code is limited to {CODE_LIMIT} characters.", "INVALID_RESPONSE")
    return {"code": code, "language": language}


def is_answered(qtype: str, response: dict | None) -> bool:
    if not response:
        return False
    if qtype in ("mcq_single", "true_false"):
        return bool(response.get("option_id"))
    if qtype == "mcq_multi":
        return bool(response.get("option_ids"))
    if qtype == "coding":
        return bool(str(response.get("code") or "").strip())
    return bool(str(response.get("text") or "").strip())


def auto_grade(snapshot: dict, response: dict | None) -> dict:
    """Grade one served question from its immutable snapshot."""
    qtype = snapshot["type"]
    full = marks(snapshot["marks"])
    negative = marks(snapshot.get("negative_marks") or 0)
    answered = is_answered(qtype, response)
    if not answered:
        return {"answered": False, "status": "auto", "is_correct": False, "awarded": Decimal("0.00")}
    if qtype in ("descriptive", "coding") or (qtype == "short_answer" and not snapshot.get("accepted_answers")):
        return {"answered": True, "status": "pending", "is_correct": None, "awarded": None}
    if qtype in ("mcq_single", "true_false"):
        correct = [response["option_id"]] == list(snapshot.get("correct_option_ids", []))
    elif qtype == "mcq_multi":
        correct = set(response["option_ids"]) == set(snapshot.get("correct_option_ids", []))
    else:
        given = normalize_text(response.get("text", ""))
        correct = any(given == normalize_text(answer) for answer in snapshot.get("accepted_answers", []))
    return {"answered": True, "status": "auto", "is_correct": correct, "awarded": full if correct else -negative}


async def grade_attempt(db: AsyncSession, attempt_id: str) -> None:
    """Grade every served question of an attempt from its saved answers (caller holds the attempt lock)."""
    served = await _served(db, attempt_id)
    payload = []
    for item in served:
        snapshot = from_json(item["snapshot_json"], {})
        result = auto_grade(snapshot, from_json(item["response"], None))
        payload.append(
            {
                "id": item["id"],
                "answered": result["answered"],
                "status": result["status"],
                "is_correct": result["is_correct"],
                "awarded": None if result["awarded"] is None else str(result["awarded"]),
            }
        )
    now = clock.now()
    await execute(
        db,
        """UPDATE assessment_attempt_questions AS aq SET answered = g.answered, grade_status = g.status,
             is_correct = g.is_correct, awarded_marks = g.awarded,
             graded_at = CASE WHEN g.status = 'auto' THEN CAST(:at AS timestamptz) END, graded_by = NULL
           FROM jsonb_to_recordset(CAST(:payload AS jsonb)) AS g(id text, answered boolean, status text, is_correct boolean, awarded numeric)
           WHERE aq.id = g.id AND aq.attempt_id = :attempt""",
        {"payload": as_json(payload), "at": now, "attempt": attempt_id},
    )
    await recompute(db, attempt_id)


async def _served(db: AsyncSession, attempt_id: str) -> list[dict]:
    from app.core.database import rows

    return await rows(
        db,
        """SELECT aq.id, aq.question_id, aq.snapshot_json, a.response
           FROM assessment_attempt_questions aq
           LEFT JOIN assessment_answers a ON a.attempt_id = aq.attempt_id AND a.question_id = aq.question_id
           WHERE aq.attempt_id = :id ORDER BY aq.position""",
        {"id": attempt_id},
    )


async def recompute(db: AsyncSession, attempt_id: str) -> None:
    """Recompute exact totals in the current transaction."""
    await execute(
        db,
        """UPDATE assessment_attempts t SET obtained_marks = s.obtained, max_marks = s.maximum,
             score = CASE WHEN s.pending = 0 THEN CAST(s.obtained AS real) END,
             graded_at = CASE WHEN s.pending = 0 THEN CAST(:at AS timestamptz) END,
             evaluation_completed_at = CASE WHEN s.pending = 0 THEN CAST(:at AS timestamptz) END,
             evaluation_updated_at = CAST(:at AS timestamptz)
           FROM (SELECT GREATEST(0, coalesce(sum(awarded_marks), 0)) AS obtained, coalesce(sum(assigned_points), 0) AS maximum,
                        count(*) FILTER (WHERE grade_status = 'pending') AS pending
                 FROM assessment_attempt_questions WHERE attempt_id = :id) s
           WHERE t.id = :id""",
        {"id": attempt_id, "at": clock.now()},
    )


async def grade_manually(
    db: AsyncSession,
    attempt_id: str,
    question_id: str,
    value: Decimal,
    feedback: str,
    reason: str,
    actor_id: str,
    expected_version: int | None = None,
) -> dict:
    attempt = await one(db, "SELECT * FROM assessment_attempts WHERE id = :id FOR UPDATE", {"id": attempt_id})
    if not attempt or attempt.get("engine_version") != 2:
        raise problem(404, "Attempt not found.", "NOT_FOUND")
    if attempt["status"] != "submitted":
        raise problem(409, "Only submitted attempts can be evaluated.", "NOT_SUBMITTED")
    if expected_version is not None and expected_version != attempt["evaluation_version"]:
        raise problem(
            409,
            "This attempt was evaluated by someone else in the meantime. Reload and try again.",
            "EVALUATION_CONFLICT",
            current_version=attempt["evaluation_version"],
        )
    item = await one(db, "SELECT * FROM assessment_attempt_questions WHERE attempt_id = :a AND question_id = :q", {"a": attempt_id, "q": question_id})
    if not item:
        raise problem(404, "Question not found in this attempt.", "NOT_FOUND")
    value = dec(value)
    if value != value.quantize(Decimal("0.01")):
        raise problem(422, "Marks may have at most two decimal places.", "VALIDATION_ERROR")
    full, negative = marks(item["assigned_points"]), marks(item["negative_marks"])
    if value > full or value < -negative:
        raise problem(422, f"Marks must be between {num(-negative)} and {num(full)}.", "VALIDATION_ERROR")
    correction = item["grade_status"] != "pending"
    if correction and not reason.strip():
        raise problem(422, "A reason is required to change an existing grade.", "VALIDATION_ERROR")
    before = {
        "question_id": question_id,
        "awarded_marks": num(item["awarded_marks"]),
        "grade_status": item["grade_status"],
        "feedback": item["grader_feedback"],
        "attempt_obtained": num(attempt["obtained_marks"]),
    }
    now = clock.now()
    await execute(
        db,
        """UPDATE assessment_attempt_questions SET awarded_marks = :value, grade_status = 'manual', is_correct = :correct,
             graded_by = :actor, graded_at = :at, grader_feedback = :feedback WHERE id = :id""",
        {"value": marks(value), "correct": marks(value) == full, "actor": actor_id, "at": now, "feedback": feedback.strip(), "id": item["id"]},
    )
    version = int(attempt["evaluation_version"]) + 1
    await execute(db, "UPDATE assessment_attempts SET evaluation_version = :v WHERE id = :id", {"v": version, "id": attempt_id})
    await recompute(db, attempt_id)
    updated = await one(db, "SELECT obtained_marks, evaluation_completed_at FROM assessment_attempts WHERE id = :id", {"id": attempt_id})
    after = {
        "question_id": question_id,
        "awarded_marks": num(marks(value)),
        "grade_status": "manual",
        "feedback": feedback.strip(),
        "attempt_obtained": num(updated["obtained_marks"]),
    }
    await execute(
        db,
        """INSERT INTO assessment_evaluation_history (attempt_id, actor_id, action, version, reason, before_json, after_json, created_at)
           VALUES (:a, :actor, :action, :v, :reason, CAST(:before AS jsonb), CAST(:after AS jsonb), :at)""",
        {
            "a": attempt_id,
            "actor": actor_id,
            "action": "question_corrected" if correction else "question_graded",
            "v": version,
            "reason": reason.strip(),
            "before": as_json(before),
            "after": as_json(after),
            "at": now,
        },
    )
    await audit(
        db,
        actor_id,
        "assessment.question_graded" if not correction else "assessment.grade_corrected",
        "assessment-attempt",
        attempt_id,
        {"question_id": question_id, "version": version, "reason": reason.strip()},
    )
    return {
        "evaluation_version": version,
        "obtained": after["attempt_obtained"],
        "evaluation_complete": updated["evaluation_completed_at"] is not None,
    }
