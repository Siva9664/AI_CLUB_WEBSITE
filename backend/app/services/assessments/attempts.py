"""Attempt runtime: start, autosave, integrity events, submit and expiry.

Concurrency model: every mutation of an attempt first takes a row lock on
``assessment_attempts`` (``SELECT ... FOR UPDATE``), so saves, submissions and
the expiry job serialise per attempt while different students never contend.
Starting takes a transaction-scoped advisory lock on (assessment, student);
the partial unique index ``assessment_attempts_one_active_idx`` is the
database backstop against two active attempts. All times come from
``clock.now()``; the deadline is fixed at start as
min(started_at + duration, closes_at).
"""

import time
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.core import ratelimit
from app.core.audit import audit
from app.core.database import as_json, execute, from_json, one, rows, scalar
from app.services.assessments import access_codes, clock, eligibility, grading
from app.services.assessments.common import iso, new_id, problem
from app.services.assessments.selection import InsufficientPool, content_identity, draw, ordered, served_snapshot, student_question
from app.services.assessments.wizard import BankAllocation, draw_per_bank

START_LIMIT, START_WINDOW = 10, 600
# Failed codes per client IP. A whole lab or campus can share one NAT address, so a busy network never blocks
# a correct code: it only lowers how many wrong codes each student may enter (BUSY_NETWORK_STUDENT_FAILURES).
IP_FAILURE_LIMIT = 300
BUSY_NETWORK_STUDENT_FAILURES = 3
EVENT_LIMIT, EVENT_WINDOW = 60, 60
EVENT_TYPES = (
    "tab_switch",
    "fullscreen_exit",
    "visibility_hidden",
    "visibility_visible",
    "window_blur",
    "window_focus",
    "copy",
    "paste",
    "context_menu",
    "network_offline",
    "network_online",
)


def _frozen_identity(row: dict) -> tuple:
    """Content identity of a frozen pool question (same normalisation as at publication)."""
    return content_identity(from_json(row["content_json"], {}) or {})


def deadline_for(assessment: dict, started: datetime) -> datetime:
    deadline = started + timedelta(minutes=int(assessment["duration_minutes"]))
    if assessment.get("end_at") is not None and assessment["end_at"] < deadline:
        deadline = assessment["end_at"]
    return deadline


def availability(assessment: dict, now: datetime) -> str:
    if assessment["status"] != "published":
        return "closed"
    if assessment.get("start_at") is not None and now < assessment["start_at"]:
        return "upcoming"
    if assessment.get("end_at") is not None and now >= assessment["end_at"]:
        return "closed"
    return "open"


# ---------------------------------------------------------------- finalize


async def finalize(db: AsyncSession, attempt: dict, reason: str, at: datetime, idempotency_key: str | None = None) -> None:
    """Grade from saved answers and mark submitted. Caller holds the attempt row lock."""
    await execute(
        db,
        """UPDATE assessment_attempts SET status = 'submitted', submitted_at = :at, submission_reason = :reason,
             submit_idempotency_key = coalesce(:key, submit_idempotency_key)
           WHERE id = :id AND status = 'in_progress'""",
        {"at": at, "reason": reason, "key": idempotency_key, "id": attempt["id"]},
    )
    await grading.grade_attempt(db, attempt["id"])
    await audit(
        db,
        attempt["student_id"] if reason == "student" else None,
        "assessment.attempt_submitted",
        "assessment-attempt",
        attempt["id"],
        {"reason": reason},
    )


async def lock_attempt(db: AsyncSession, attempt_id: str, student_id: str | None = None) -> dict:
    attempt = await one(
        db,
        "SELECT * FROM assessment_attempts WHERE id = :id AND engine_version = 2"
        + (" AND student_id = :student" if student_id else "")
        + " FOR UPDATE",
        {"id": attempt_id, "student": student_id},
    )
    if not attempt:
        raise problem(404, "Attempt not found.", "NOT_FOUND")
    return attempt


async def settle_locked(db: AsyncSession, attempt: dict) -> bool:
    """Finalize a locked attempt whose deadline has passed. Returns True when it was finalized now."""
    if attempt["status"] == "in_progress" and clock.now() >= attempt["expires_at"]:
        await finalize(db, attempt, "expired", attempt["expires_at"])
        attempt["status"] = "submitted"
        return True
    return False


async def settle_due(db: AsyncSession, *, assessment_id: str | None = None, student_id: str | None = None, limit: int = 200) -> int:
    """Lazily finalize expired attempts (each under its own row lock, skipping rows being handled elsewhere)."""
    now = clock.now()
    due = await rows(
        db,
        """SELECT id FROM assessment_attempts
           WHERE status = 'in_progress' AND engine_version = 2 AND expires_at <= :now
             AND (CAST(:assessment AS text) IS NULL OR assessment_id = :assessment)
             AND (CAST(:student AS text) IS NULL OR student_id = :student)
           ORDER BY expires_at LIMIT :limit""",
        {"now": now, "assessment": assessment_id, "student": student_id, "limit": limit},
    )
    finalized = 0
    for item in due:
        attempt = await one(
            db,
            """SELECT * FROM assessment_attempts WHERE id = :id AND status = 'in_progress'
                                   FOR UPDATE SKIP LOCKED""",
            {"id": item["id"]},
        )
        if attempt and await settle_locked(db, attempt):
            finalized += 1
        await db.commit()
    return finalized


# ------------------------------------------------------------------ start

MAX_QUEUE_CREDIT_SECONDS = 120  # never credit more than this much server-side waiting


async def start(db: AsyncSession, assessment_id: str, student: dict, code: str, ip: str = "unknown", received_monotonic: float | None = None) -> dict:
    ip_bucket = ratelimit.bucket_key("assessment-code-fail-ip", ip)
    student_fail_bucket = ratelimit.bucket_key("assessment-code-fail-student", student["id"])
    if (
        await ratelimit.current_count(db, ip_bucket, START_WINDOW) >= IP_FAILURE_LIMIT
        and await ratelimit.current_count(db, student_fail_bucket, START_WINDOW) >= BUSY_NETWORK_STUDENT_FAILURES
    ):
        raise problem(429, "Too many incorrect access codes. Wait a few minutes and try again.", "RATE_LIMITED")
    await ratelimit.enforce(
        db,
        ratelimit.bucket_key("assessment-start", student["id"]),
        START_LIMIT,
        START_WINDOW,
        "Too many access-code attempts. Wait a few minutes and try again.",
    )
    assessment = await one(db, "SELECT * FROM assessments WHERE id = :id", {"id": assessment_id})
    if not assessment or assessment["status"] not in ("published", "closed") or assessment.get("engine_version") != 2:
        raise problem(404, "Assessment not found.", "NOT_FOUND")
    if not await eligibility.is_eligible(db, assessment, student["id"]):
        raise problem(403, "You are not eligible for this assessment.", "NOT_ELIGIBLE")
    now = clock.now()
    state = availability(assessment, now)
    if state != "open":
        raise problem(409, "This assessment is not open yet." if state == "upcoming" else "This assessment is closed.", "NOT_OPEN")
    secret = assessment["access_code_secret"] or ""
    window = access_codes.verify(secret, code, now) if secret else None
    if window is None and secret and received_monotonic is not None:
        # A code that was valid when the request arrived stays valid even if the request then waited in a
        # server-side queue past the rotation (server-measured, so it cannot be influenced by the client).
        waited = time.monotonic() - received_monotonic
        if 0 < waited <= MAX_QUEUE_CREDIT_SECONDS:
            window = access_codes.verify(secret, code, now - timedelta(seconds=waited))
    if window is None:
        await ratelimit.hit(db, ip_bucket, START_WINDOW)
        await ratelimit.hit(db, student_fail_bucket, START_WINDOW)
        await audit(db, student["id"], "assessment.access_code_rejected", "assessment", assessment_id, status="failure")
        await db.commit()
        raise problem(403, "The access code is incorrect or has expired. Ask the invigilator for the current code.", "INVALID_ACCESS_CODE")

    # settle_due commits per attempt, so the start lock is taken afterwards.
    await settle_due(db, assessment_id=assessment_id, student_id=student["id"])
    await execute(db, "SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))", {"key": f"assessment-start:{assessment_id}:{student['id']}"})
    active = await one(
        db,
        """SELECT id FROM assessment_attempts WHERE assessment_id = :a AND student_id = :s
                               AND status = 'in_progress'""",
        {"a": assessment_id, "s": student["id"]},
    )
    if active:
        await db.commit()
        return {"attempt_id": active["id"], "resumed": True}
    used = int(
        await scalar(
            db, "SELECT count(*) FROM assessment_attempts WHERE assessment_id = :a AND student_id = :s", {"a": assessment_id, "s": student["id"]}
        )
        or 0
    )
    if used >= int(assessment["attempt_limit"]):
        await db.rollback()
        raise problem(409, "You have used all allowed attempts for this assessment.", "ATTEMPT_LIMIT_REACHED")

    pool = await rows(
        db,
        """SELECT id, source_question_id, bank_id, difficulty, position, content_json FROM assessment_questions
                             WHERE assessment_id = :a AND version_id IS NOT NULL ORDER BY position""",
        {"a": assessment_id},
    )
    if assessment["selection_mode"] == "fixed":
        chosen = list(pool)
    else:
        counts = {"easy": assessment["easy_count"], "medium": assessment["medium_count"], "hard": assessment["hard_count"]}
        requested = (
            {"total": int(assessment["question_count"])}
            if assessment["difficulty_mode"] == "unrestricted"
            else {level: int(value) for level, value in counts.items() if int(value) > 0}
        )
        plan = from_json(assessment.get("bank_plan"), None) if assessment.get("bank_allocation") == "per_bank" else None
        try:
            if isinstance(plan, list):
                # Per-bank allocation: each bank contributes exactly its configured questions, frozen at publication.
                chosen = draw_per_bank(pool, [BankAllocation.model_validate(item) for item in plan], identity=_frozen_identity)
            else:
                chosen = draw(pool, requested, key="source_question_id")
        except InsufficientPool as error:  # frozen pools are validated at publication; defensive only
            raise problem(409, str(error), "INSUFFICIENT_POOL", issues=error.issues) from error
    if assessment["selection_mode"] == "fixed":
        # The frozen set keeps the order chosen at publication unless questions are shuffled.
        chosen = ordered(chosen, True) if assessment["randomize_questions"] else sorted(chosen, key=lambda item: item["position"])
    else:
        chosen = ordered(chosen, bool(assessment["randomize_questions"]))
    details = {
        row["id"]: row
        for row in await rows(
            db,
            "SELECT id, content_json, version_id, marks, negative_marks FROM assessment_questions WHERE id = ANY(:ids)",
            {"ids": [item["id"] for item in chosen]},
        )
    }

    attempt_id = new_id()
    deadline = deadline_for(assessment, now)
    await execute(
        db,
        """INSERT INTO assessment_attempts (id, assessment_id, student_id, attempt_number, started_at, expires_at, status,
             furthest_position, engine_version, last_seq, access_window, last_activity_at)
           VALUES (:id, :a, :s, :n, :now, :deadline, 'in_progress', 0, 2, 0, :window, :now)""",
        {"id": attempt_id, "a": assessment_id, "s": student["id"], "n": used + 1, "now": now, "deadline": deadline, "window": window},
    )
    served = []
    for position, item in enumerate(chosen):
        pool_row = details[item["id"]]
        snapshot = served_snapshot(pool_row, position, bool(assessment["randomize_options"]))
        served.append(
            {
                "id": new_id(),
                "attempt": attempt_id,
                "question": item["id"],
                "position": position,
                "points": snapshot["marks"],
                "snapshot": as_json(snapshot),
                "at": now,
                "version": snapshot["version_id"],
                "bank_question": snapshot["bank_question_id"],
                "qtype": snapshot["type"],
                "difficulty": snapshot["difficulty"],
                "negative": snapshot["negative_marks"],
            }
        )
    await execute(
        db,
        """INSERT INTO assessment_attempt_questions (id, attempt_id, question_id, position, assigned_points, snapshot_json,
             created_at, version_id, bank_question_id, qtype, difficulty, negative_marks, grade_status, answered)
           VALUES (:id, :attempt, :question, :position, CAST(:points AS numeric), CAST(:snapshot AS jsonb), :at, :version,
             :bank_question, :qtype, :difficulty, CAST(:negative AS numeric), 'pending', FALSE)""",
        served,
    )
    await audit(
        db,
        student["id"],
        "assessment.attempt_started",
        "assessment-attempt",
        attempt_id,
        {"assessment_id": assessment_id, "attempt_number": used + 1},
    )
    await db.commit()
    return {"attempt_id": attempt_id, "resumed": False}


# ---------------------------------------------------------------- reading


async def student_view(db: AsyncSession, attempt_id: str, student_id: str) -> dict:
    attempt = await lock_attempt(db, attempt_id, student_id)
    if await settle_locked(db, attempt):
        attempt = await lock_attempt(db, attempt_id, student_id)
    await db.commit()
    served = await rows(
        db,
        """SELECT aq.question_id, aq.position, aq.snapshot_json, a.response, a.flagged_for_review, a.saved_at, a.client_seq,
                  a.server_seq, a.answered
           FROM assessment_attempt_questions aq
           LEFT JOIN assessment_answers a ON a.attempt_id = aq.attempt_id AND a.question_id = aq.question_id
           WHERE aq.attempt_id = :id ORDER BY aq.position""",
        {"id": attempt_id},
    )
    assessment = await one(db, "SELECT id, title, instructions FROM assessments WHERE id = :id", {"id": attempt["assessment_id"]})
    answers = {}
    for row in served:
        if row["saved_at"] is not None:
            answers[row["question_id"]] = {
                "response": from_json(row["response"], None),
                "flagged": bool(row["flagged_for_review"]),
                "saved_at": iso(row["saved_at"]),
                "client_seq": row["client_seq"],
                "seq": row["server_seq"],
            }
    return {
        "attempt": {
            "id": attempt["id"],
            "assessment_id": attempt["assessment_id"],
            "attempt_number": attempt["attempt_number"],
            "status": attempt["status"],
            "submission_reason": attempt["submission_reason"] if attempt["status"] == "submitted" else None,
            "started_at": iso(attempt["started_at"]),
            "deadline": iso(attempt["expires_at"]),
            "submitted_at": iso(attempt["submitted_at"]),
            "last_seq": attempt["last_seq"],
        },
        "assessment": {"id": assessment["id"], "title": assessment["title"], "instructions": assessment["instructions"]},
        "server_now": iso(clock.now()),
        "questions": [student_question(row) for row in served],
        "answers": answers,
        "answered_count": sum(1 for row in served if row["answered"]),
    }


# ----------------------------------------------------------------- saving


async def save_answer(
    db: AsyncSession, attempt_id: str, student_id: str, question_id: str, response: Any, flagged: bool | None, client_seq: int
) -> dict:
    attempt = await lock_attempt(db, attempt_id, student_id)
    if attempt["status"] != "in_progress":
        await db.rollback()
        raise problem(409, "This attempt has already been submitted; the answer was not saved.", "ATTEMPT_SUBMITTED")
    if await settle_locked(db, attempt):
        await db.commit()
        raise problem(409, "Time is up. The answer was not saved; your previously saved answers were submitted.", "DEADLINE_PASSED")
    item = await one(
        db, "SELECT snapshot_json FROM assessment_attempt_questions WHERE attempt_id = :a AND question_id = :q", {"a": attempt_id, "q": question_id}
    )
    if not item:
        await db.rollback()
        raise problem(404, "Question not found in this attempt.", "NOT_FOUND")
    snapshot = from_json(item["snapshot_json"], {})
    try:
        normalized = grading.validate_response(snapshot, response)
    except Exception:
        await db.rollback()
        raise
    existing = await one(
        db,
        """SELECT client_seq, server_seq, saved_at, flagged_for_review FROM assessment_answers
                                WHERE attempt_id = :a AND question_id = :q""",
        {"a": attempt_id, "q": question_id},
    )
    if existing and client_seq <= existing["client_seq"]:
        await db.rollback()
        return {
            "saved": client_seq == existing["client_seq"],
            "stale": client_seq < existing["client_seq"],
            "seq": existing["server_seq"],
            "client_seq": existing["client_seq"],
            "saved_at": iso(existing["saved_at"]),
        }
    now = clock.now()
    seq = int(attempt["last_seq"]) + 1
    flag_value = int(flagged) if flagged is not None else int(existing["flagged_for_review"]) if existing else 0
    await execute(
        db, "UPDATE assessment_attempts SET last_seq = :seq, last_activity_at = :now WHERE id = :id", {"seq": seq, "now": now, "id": attempt_id}
    )
    await execute(
        db,
        """INSERT INTO assessment_answers (attempt_id, question_id, response, answered, flagged_for_review, client_seq,
             server_seq, saved_at, updated_at)
           VALUES (:a, :q, CAST(:response AS jsonb), :answered, :flag, :client_seq, :seq, :now, :now)
           ON CONFLICT (attempt_id, question_id) DO UPDATE SET response = EXCLUDED.response, answered = EXCLUDED.answered,
             flagged_for_review = EXCLUDED.flagged_for_review, client_seq = EXCLUDED.client_seq,
             server_seq = EXCLUDED.server_seq, saved_at = EXCLUDED.saved_at, updated_at = EXCLUDED.updated_at""",
        {
            "a": attempt_id,
            "q": question_id,
            "response": as_json(normalized),
            "answered": grading.is_answered(snapshot["type"], normalized),
            "flag": flag_value,
            "client_seq": client_seq,
            "seq": seq,
            "now": now,
        },
    )
    await db.commit()
    return {"saved": True, "stale": False, "seq": seq, "client_seq": client_seq, "saved_at": iso(now)}


async def record_events(db: AsyncSession, attempt_id: str, student_id: str, events: list[dict]) -> dict:
    owner = await scalar(db, "SELECT student_id FROM assessment_attempts WHERE id = :id AND engine_version = 2", {"id": attempt_id})
    if owner != student_id:
        raise problem(404, "Attempt not found.", "NOT_FOUND")
    await ratelimit.enforce(
        db, ratelimit.bucket_key("assessment-events", attempt_id), EVENT_LIMIT, EVENT_WINDOW, "Too many integrity events were reported. Slow down."
    )
    attempt = await lock_attempt(db, attempt_id, student_id)
    if attempt["status"] != "in_progress" or clock.now() >= attempt["expires_at"]:
        await settle_locked(db, attempt)
        await db.commit()
        return {"recorded": 0, "attempt_status": "submitted"}
    now = clock.now()
    await execute(
        db,
        """INSERT INTO assessment_attempt_events (attempt_id, event_type, client_time, detail, created_at)
           VALUES (:a, :type, :client_time, CAST(:detail AS jsonb), :now)""",
        [
            {
                "a": attempt_id,
                "type": event["type"],
                "client_time": event.get("occurred_at"),
                "detail": as_json(event.get("detail") or {}),
                "now": now,
            }
            for event in events
        ],
    )
    await db.commit()
    return {"recorded": len(events), "attempt_status": "in_progress"}


# --------------------------------------------------------------- submitting


async def submit(db: AsyncSession, attempt_id: str, student_id: str, idempotency_key: str | None) -> dict:
    attempt = await lock_attempt(db, attempt_id, student_id)
    if attempt["status"] == "in_progress":
        now = clock.now()
        if now >= attempt["expires_at"]:
            await finalize(db, attempt, "expired", attempt["expires_at"], idempotency_key)
        else:
            await finalize(db, attempt, "student", now, idempotency_key)
    final = await one(db, "SELECT * FROM assessment_attempts WHERE id = :id", {"id": attempt_id})
    answered = await scalar(db, "SELECT count(*) FROM assessment_attempt_questions WHERE attempt_id = :id AND answered", {"id": attempt_id})
    total = await scalar(db, "SELECT count(*) FROM assessment_attempt_questions WHERE attempt_id = :id", {"id": attempt_id})
    await db.commit()
    return {
        "id": final["id"],
        "status": final["status"],
        "submitted_at": iso(final["submitted_at"]),
        "submission_reason": final["submission_reason"],
        "answered_count": int(answered or 0),
        "question_count": int(total or 0),
    }


async def close_assessment_attempts(db: AsyncSession, assessment_id: str, reason: str = "closed_by_admin") -> int:
    """Finalize every in-progress attempt of an assessment being closed or cancelled (caller commits)."""
    ids = await rows(
        db, "SELECT id FROM assessment_attempts WHERE assessment_id = :a AND status = 'in_progress' ORDER BY id FOR UPDATE", {"a": assessment_id}
    )
    now = clock.now()
    for item in ids:
        attempt = await one(db, "SELECT * FROM assessment_attempts WHERE id = :id", {"id": item["id"]})
        if now >= attempt["expires_at"]:
            await finalize(db, attempt, "expired", attempt["expires_at"])
        else:
            await finalize(db, attempt, reason, now)
    return len(ids)
