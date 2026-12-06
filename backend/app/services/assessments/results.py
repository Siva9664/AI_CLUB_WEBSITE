"""Student-facing listings and results, admin review, live monitoring, analytics, exports and release."""

import io
from datetime import datetime
from decimal import Decimal

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import from_json, one, rows, scalar
from app.services.assessments import attempts, clock
from app.services.assessments.common import FOUR_PLACES, dec, iso, num, percentage, problem
from app.services.assessments.eligibility import ELIGIBLE_SQL, roster_sql
from app.services.assessments.importer import to_csv, to_xlsx

# ---------------------------------------------------------------- outcome


def outcome(attempt: dict, assessment: dict) -> dict:
    """Exact marks, 4-dp percentage and pass/fail (only once evaluation is complete)."""
    obtained, maximum = attempt.get("obtained_marks"), attempt.get("max_marks")
    complete = attempt.get("status") == "submitted" and attempt.get("evaluation_completed_at") is not None
    pct = percentage(obtained, maximum)
    passed = None
    if complete and obtained is not None:
        if assessment.get("passing_marks") is not None:
            passed = dec(obtained) >= dec(assessment["passing_marks"])
        elif assessment.get("passing_percentage") is not None and maximum:
            passed = dec(obtained) * 100 >= dec(assessment["passing_percentage"]) * dec(maximum)
    return {
        "obtained": num(obtained),
        "max": num(maximum),
        "percentage": None if pct is None else float(pct),
        "percentage_text": None if pct is None else f"{pct:.4f}",
        "passed": passed,
        "evaluation_complete": complete,
    }


def pass_rule(assessment: dict) -> dict:
    if assessment.get("passing_marks") is not None:
        return {"mode": "marks", "value": num(assessment["passing_marks"])}
    if assessment.get("passing_percentage") is not None:
        return {"mode": "percentage", "value": num(assessment["passing_percentage"])}
    return {"mode": "none", "value": None}


# ---------------------------------------------------------------- student

STUDENT_LIST_SQL = """
SELECT a.id, a.title, a.description, a.category, a.instructions, a.start_at, a.end_at, a.duration_minutes, a.attempt_limit,
       a.status, a.question_count, coalesce(t.used, 0) AS attempts_used, t.active_id, t.latest_id, t.latest_status
FROM assessments a
JOIN users u ON u.id = :student_id
LEFT JOIN student_profiles p ON p.user_id = u.id
LEFT JOIN LATERAL (
  SELECT count(*) AS used,
         max(x.id) FILTER (WHERE x.status = 'in_progress') AS active_id,
         (array_agg(x.id ORDER BY x.attempt_number DESC))[1] AS latest_id,
         (array_agg(x.status ORDER BY x.attempt_number DESC))[1] AS latest_status
  FROM assessment_attempts x WHERE x.assessment_id = a.id AND x.student_id = u.id) t ON TRUE
WHERE a.engine_version = 2 AND a.status IN ('published', 'closed') AND
"""


def _student_item(row: dict, now: datetime) -> dict:
    state = attempts.availability(row, now)
    can_start = state == "open" and (row["active_id"] is not None or int(row["attempts_used"]) < int(row["attempt_limit"]))
    return {
        "id": row["id"],
        "title": row["title"],
        "description": row["description"],
        "category": row["category"],
        "opens_at": iso(row["start_at"]),
        "closes_at": iso(row["end_at"]),
        "duration_minutes": row["duration_minutes"],
        "question_count": row["question_count"],
        "attempt_limit": row["attempt_limit"],
        "attempts_used": int(row["attempts_used"]),
        "availability": state,
        "active_attempt_id": row["active_id"],
        "latest_attempt_id": row["latest_id"],
        "latest_attempt_status": row["latest_status"],
        "can_start": can_start,
    }


async def student_list(db: AsyncSession, student_id: str) -> list[dict]:
    await attempts.settle_due(db, student_id=student_id)
    found = await rows(db, STUDENT_LIST_SQL + ELIGIBLE_SQL + " ORDER BY a.start_at DESC NULLS LAST, a.id", {"student_id": student_id})
    now = clock.now()
    return [_student_item(row, now) for row in found]


async def student_summary(db: AsyncSession, student_id: str) -> dict:
    found = await rows(db, STUDENT_LIST_SQL + ELIGIBLE_SQL + " ORDER BY a.start_at NULLS LAST, a.id", {"student_id": student_id})
    now = clock.now()
    items = [_student_item(row, now) for row in found]
    upcoming = [
        {key: item[key] for key in ("id", "title", "opens_at", "closes_at", "duration_minutes", "availability", "can_start", "active_attempt_id")}
        for item in items
        if item["availability"] in ("upcoming", "open")
    ]
    return {"has_eligible": bool(items), "upcoming": upcoming}


async def student_detail(db: AsyncSession, student_id: str, assessment_id: str) -> dict:
    await attempts.settle_due(db, student_id=student_id, assessment_id=assessment_id)
    row = await one(db, STUDENT_LIST_SQL + ELIGIBLE_SQL + " AND a.id = :assessment_id", {"student_id": student_id, "assessment_id": assessment_id})
    if not row:
        raise problem(404, "Assessment not found.", "NOT_FOUND")
    now = clock.now()
    item = _student_item(row, now)
    item["instructions"] = row["instructions"]
    item["server_now"] = iso(now)
    item["deadline_if_started_now"] = iso(attempts.deadline_for(row, now)) if item["availability"] == "open" else None
    history = await rows(
        db,
        """SELECT id, attempt_number, status, started_at, expires_at, submitted_at, submission_reason
                                FROM assessment_attempts WHERE assessment_id = :a AND student_id = :s ORDER BY attempt_number""",
        {"a": assessment_id, "s": student_id},
    )
    item["attempts"] = [
        {
            "id": h["id"],
            "attempt_number": h["attempt_number"],
            "status": h["status"],
            "started_at": iso(h["started_at"]),
            "deadline": iso(h["expires_at"]),
            "submitted_at": iso(h["submitted_at"]),
            "submission_reason": h["submission_reason"] if h["status"] == "submitted" else None,
        }
        for h in history
    ]
    return item


async def student_result(db: AsyncSession, attempt_id: str, student_id: str) -> dict:
    """{visible:false} unless marks visibility is ON and results are released; then only obtained and max."""
    attempt = await attempts.lock_attempt(db, attempt_id, student_id)
    await attempts.settle_locked(db, attempt)
    await db.commit()
    row = await one(
        db,
        """SELECT t.status, t.obtained_marks, t.max_marks, t.evaluation_completed_at, a.marks_visible, a.results_published_at
           FROM assessment_attempts t JOIN assessments a ON a.id = t.assessment_id WHERE t.id = :id""",
        {"id": attempt_id},
    )
    if (
        row
        and row["marks_visible"]
        and row["results_published_at"] is not None
        and row["status"] == "submitted"
        and row["evaluation_completed_at"] is not None
        and row["obtained_marks"] is not None
    ):
        return {"visible": True, "obtained": num(row["obtained_marks"]), "max": num(row["max_marks"])}
    return {"visible": False}


# ------------------------------------------------------------------- admin

ATTEMPT_LIST_SQL = """
SELECT t.*, u.name, u.member_id, coalesce(p.academic_roll_number, '') AS register_number,
       coalesce(p.department, '') AS department, p.academic_year, coalesce(p.batch, '') AS batch, coalesce(p.section, '') AS section,
       (SELECT count(*) FROM assessment_attempt_questions q WHERE q.attempt_id = t.id) AS question_total,
       (SELECT count(*) FROM assessment_attempt_questions q WHERE q.attempt_id = t.id AND q.grade_status = 'pending') AS pending_questions,
       (SELECT count(*) FROM assessment_answers s WHERE s.attempt_id = t.id AND s.answered) AS answered_count,
       (SELECT count(*) FROM assessment_attempt_events e WHERE e.attempt_id = t.id) AS event_count
FROM assessment_attempts t
JOIN users u ON u.id = t.student_id
LEFT JOIN student_profiles p ON p.user_id = u.id
"""


def _attempt_summary(row: dict, assessment: dict) -> dict:
    return {
        "id": row["id"],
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
        "attempt_number": row["attempt_number"],
        "status": row["status"],
        "submission_reason": row["submission_reason"] if row["status"] == "submitted" else None,
        "started_at": iso(row["started_at"]),
        "deadline": iso(row["expires_at"]),
        "submitted_at": iso(row["submitted_at"]),
        "answered_count": int(row["answered_count"] or 0),
        "question_count": int(row["question_total"] or 0),
        "pending_questions": int(row["pending_questions"] or 0) if row["status"] == "submitted" else None,
        "event_count": int(row["event_count"] or 0),
        "evaluation_version": row["evaluation_version"],
        **outcome(row, assessment),
    }


async def admin_attempts(db: AsyncSession, assessment: dict) -> list[dict]:
    await attempts.settle_due(db, assessment_id=assessment["id"])
    found = await rows(db, ATTEMPT_LIST_SQL + " WHERE t.assessment_id = :a ORDER BY u.name, u.member_id, t.attempt_number", {"a": assessment["id"]})
    return [_attempt_summary(row, assessment) for row in found]


async def admin_review(db: AsyncSession, attempt_id: str) -> dict:
    """Full review: the exact served questions/options, answers, keys, explanations, marks and events."""
    base = await one(db, "SELECT id FROM assessment_attempts WHERE id = :id AND engine_version = 2", {"id": attempt_id})
    if not base:
        raise problem(404, "Attempt not found.", "NOT_FOUND")
    attempt = await attempts.lock_attempt(db, attempt_id)
    await attempts.settle_locked(db, attempt)
    await db.commit()
    row = await one(db, ATTEMPT_LIST_SQL + " WHERE t.id = :id", {"id": attempt_id})
    assessment = await one(db, "SELECT * FROM assessments WHERE id = :id", {"id": row["assessment_id"]})
    served = await rows(
        db,
        """SELECT aq.*, a.response, a.saved_at, a.client_seq, a.server_seq, a.flagged_for_review, g.name AS grader_name
           FROM assessment_attempt_questions aq
           LEFT JOIN assessment_answers a ON a.attempt_id = aq.attempt_id AND a.question_id = aq.question_id
           LEFT JOIN users g ON g.id = aq.graded_by
           WHERE aq.attempt_id = :id ORDER BY aq.position""",
        {"id": attempt_id},
    )
    questions = []
    for item in served:
        snapshot = from_json(item["snapshot_json"], {})
        questions.append(
            {
                "id": item["question_id"],
                "position": item["position"],
                "bank_question_id": item["bank_question_id"],
                "version_id": item["version_id"],
                "version": snapshot.get("version"),
                "type": snapshot["type"],
                "difficulty": snapshot["difficulty"],
                "prompt": snapshot["prompt"],
                "options": snapshot.get("options", []),
                "correct_option_ids": snapshot.get("correct_option_ids", []),
                "accepted_answers": snapshot.get("accepted_answers", []),
                "explanation": snapshot.get("explanation", ""),
                "rubric": snapshot.get("rubric", ""),
                "coding": snapshot.get("coding"),
                "marks": num(item["assigned_points"]),
                "negative_marks": num(item["negative_marks"]),
                "response": from_json(item["response"], None),
                "answered": bool(item["answered"]) if row["status"] == "submitted" else item["response"] is not None,
                "saved_at": iso(item["saved_at"]),
                "client_seq": item["client_seq"],
                "seq": item["server_seq"],
                "flagged": bool(item["flagged_for_review"]),
                "grade_status": item["grade_status"] if row["status"] == "submitted" else None,
                "is_correct": item["is_correct"],
                "awarded_marks": num(item["awarded_marks"]),
                "grader": {"id": item["graded_by"], "name": item["grader_name"]} if item["graded_by"] else None,
                "graded_at": iso(item["graded_at"]),
                "feedback": item["grader_feedback"],
            }
        )
    events = await rows(
        db,
        """SELECT id, event_type, client_time, detail, created_at FROM assessment_attempt_events
                               WHERE attempt_id = :id ORDER BY id LIMIT 1000""",
        {"id": attempt_id},
    )
    history = await rows(
        db,
        """SELECT h.id, h.action, h.version, h.reason, h.before_json, h.after_json, h.created_at,
                                       h.actor_id, u.name AS actor_name
                                FROM assessment_evaluation_history h LEFT JOIN users u ON u.id = h.actor_id
                                WHERE h.attempt_id = :id ORDER BY h.id""",
        {"id": attempt_id},
    )
    breakdown: dict[str, dict] = {}
    for question in questions:
        level = breakdown.setdefault(
            question["difficulty"],
            {"difficulty": question["difficulty"], "questions": 0, "answered": 0, "correct": 0, "pending": 0, "obtained": 0, "max": 0},
        )
        level["questions"] += 1
        level["answered"] += 1 if question["answered"] else 0
        level["correct"] += 1 if question["is_correct"] else 0
        level["pending"] += 1 if question["grade_status"] == "pending" else 0
        level["obtained"] += dec(question["awarded_marks"]) if question["awarded_marks"] is not None else 0
        level["max"] += dec(question["marks"])
    order = {"easy": 0, "medium": 1, "hard": 2}
    difficulty_breakdown = [
        {**level, "obtained": num(level["obtained"]), "max": num(level["max"])}
        for level in sorted(breakdown.values(), key=lambda item: order.get(item["difficulty"], 9))
    ]
    counts: dict[str, int] = {}
    for event in events:
        counts[event["event_type"]] = counts.get(event["event_type"], 0) + 1
    return {
        "attempt": _attempt_summary(row, assessment),
        "assessment": {
            "id": assessment["id"],
            "title": assessment["title"],
            "max_marks": num(assessment["max_marks"]),
            "pass_rule": pass_rule(assessment),
            "marks_visible": bool(assessment["marks_visible"]),
            "results_released": assessment["results_published_at"] is not None,
        },
        "questions": questions,
        "difficulty_breakdown": difficulty_breakdown,
        "events": [
            {
                "id": e["id"],
                "type": e["event_type"],
                "client_time": iso(e["client_time"]),
                "detail": from_json(e["detail"], {}),
                "recorded_at": iso(e["created_at"]),
            }
            for e in events
        ],
        "event_counts": counts,
        "evaluation_history": [
            {
                "id": h["id"],
                "action": h["action"],
                "version": h["version"],
                "reason": h["reason"],
                "before": from_json(h["before_json"], {}),
                "after": from_json(h["after_json"], {}),
                "actor": {"id": h["actor_id"], "name": h["actor_name"]},
                "at": iso(h["created_at"]),
            }
            for h in history
        ],
    }


# -------------------------------------------------------------- monitoring

RECENT_EVENTS = 5


async def monitor(db: AsyncSession, assessment: dict) -> dict:
    await attempts.settle_due(db, assessment_id=assessment["id"])
    found = await rows(
        db,
        """WITH roster AS ("""
        + roster_sql()
        + """
             UNION
             SELECT u.id, u.name, u.member_id, coalesce(p.academic_roll_number, ''), coalesce(p.department, ''), p.academic_year,
                    coalesce(p.batch, ''), coalesce(p.section, '')
             FROM users u LEFT JOIN student_profiles p ON p.user_id = u.id
             WHERE u.id IN (SELECT student_id FROM assessment_attempts WHERE assessment_id = :assessment_id)),
           latest AS (SELECT DISTINCT ON (student_id) * FROM assessment_attempts WHERE assessment_id = :assessment_id
                      ORDER BY student_id, attempt_number DESC),
           saved AS (SELECT s.attempt_id, count(*) FILTER (WHERE s.answered) AS answered, max(s.saved_at) AS last_save
                     FROM assessment_answers s JOIN latest l ON l.id = s.attempt_id GROUP BY s.attempt_id),
           ev AS (SELECT x.attempt_id, jsonb_object_agg(x.event_type, x.n) AS counts, sum(x.n) AS total
                  FROM (SELECT e.attempt_id, e.event_type, count(*) AS n FROM assessment_attempt_events e
                        JOIN latest l ON l.id = e.attempt_id GROUP BY e.attempt_id, e.event_type) x GROUP BY x.attempt_id)
         SELECT r.*, l.id AS attempt_id, l.attempt_number, l.status, l.started_at, l.expires_at, l.submitted_at,
                l.submission_reason, l.last_activity_at, coalesce(s.answered, 0) AS answered, s.last_save,
                coalesce(ev.counts, '{}'::jsonb) AS event_counts, coalesce(ev.total, 0) AS event_total,
                (SELECT count(*) FROM assessment_attempt_questions q WHERE q.attempt_id = l.id) AS question_total
         FROM roster r LEFT JOIN latest l ON l.student_id = r.student_id
         LEFT JOIN saved s ON s.attempt_id = l.id LEFT JOIN ev ON ev.attempt_id = l.id
         ORDER BY r.name, r.member_id""",
        {"assessment_id": assessment["id"]},
    )
    eligible = int(await scalar(db, "SELECT count(*) FROM (" + roster_sql() + ") r", {"assessment_id": assessment["id"]}) or 0)
    recent = await rows(
        db,
        """SELECT x.attempt_id, x.event_type, x.created_at FROM (
               SELECT e.attempt_id, e.event_type, e.created_at,
                      row_number() OVER (PARTITION BY e.attempt_id ORDER BY e.created_at DESC, e.id DESC) AS rn
               FROM assessment_attempt_events e JOIN assessment_attempts t ON t.id = e.attempt_id
               WHERE t.assessment_id = :a) x
           WHERE x.rn <= :n ORDER BY x.attempt_id, x.created_at DESC""",
        {"a": assessment["id"], "n": RECENT_EVENTS},
    )
    recent_by_attempt: dict[str, list[dict]] = {}
    for event in recent:
        recent_by_attempt.setdefault(event["attempt_id"], []).append({"type": event["event_type"], "at": iso(event["created_at"])})
    now = clock.now()
    students, summary = [], {"not_started": 0, "in_progress": 0, "submitted": 0, "expired": 0}
    for row in found:
        if row["attempt_id"] is None:
            status = "not_started"
        elif row["status"] == "in_progress":
            status = "expired" if now >= row["expires_at"] else "in_progress"
        else:
            status = "expired" if row["submission_reason"] == "expired" else "submitted"
        summary[status] += 1
        remaining = None
        if status == "in_progress":
            remaining = max(0, int((row["expires_at"] - now).total_seconds()))
        students.append(
            {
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
                "status": status,
                "attempt_id": row["attempt_id"],
                "attempt_number": row["attempt_number"],
                "answered": int(row["answered"]),
                "question_count": int(row["question_total"] or 0),
                "last_save_at": iso(row["last_save"]),
                "started_at": iso(row["started_at"]),
                "deadline": iso(row["expires_at"]),
                "submitted_at": iso(row["submitted_at"]),
                "time_remaining_seconds": remaining,
                "last_autosave_at": iso(row["last_save"]),
                "event_counts": from_json(row["event_counts"], {}),
                "event_total": int(row["event_total"]),
                "recent_events": recent_by_attempt.get(row["attempt_id"], []),
            }
        )
    summary["eligible"] = eligible
    summary["started"] = summary["in_progress"] + summary["submitted"] + summary["expired"]
    summary["active"] = summary["in_progress"]
    return {"assessment_id": assessment["id"], "server_now": iso(now), "summary": summary, "students": students}


# --------------------------------------------------------------- analytics


async def analytics(db: AsyncSession, assessment: dict) -> dict:
    await attempts.settle_due(db, assessment_id=assessment["id"])
    found = await rows(db, "SELECT * FROM assessment_attempts WHERE assessment_id = :a", {"a": assessment["id"]})
    eligible = int(await scalar(db, "SELECT count(*) FROM (" + roster_sql() + ") r", {"assessment_id": assessment["id"]}) or 0)
    submitted = [row for row in found if row["status"] == "submitted"]
    evaluated = [row for row in submitted if row["evaluation_completed_at"] is not None and row["obtained_marks"] is not None]
    scores = [dec(row["obtained_marks"]) for row in evaluated]
    outcomes = [outcome(row, assessment) for row in evaluated]
    average = (sum(scores, Decimal("0")) / len(scores)).quantize(FOUR_PLACES) if scores else None
    percentages = [percentage(row["obtained_marks"], row["max_marks"]) for row in evaluated]
    average_pct = (sum(percentages, Decimal("0")) / len(percentages)).quantize(FOUR_PLACES) if percentages else None
    difficulty_rows = await rows(
        db,
        """SELECT q.difficulty, count(*) AS served, count(*) FILTER (WHERE q.answered) AS answered,
                  count(*) FILTER (WHERE q.is_correct) AS correct, coalesce(sum(q.awarded_marks), 0) AS obtained,
                  sum(q.assigned_points) AS maximum
           FROM assessment_attempt_questions q JOIN assessment_attempts t ON t.id = q.attempt_id
           WHERE t.assessment_id = :a AND t.status = 'submitted' GROUP BY q.difficulty""",
        {"a": assessment["id"]},
    )
    question_rows = await rows(
        db,
        """SELECT q.bank_question_id, min(q.difficulty) AS difficulty, min(q.qtype) AS qtype,
                  (array_agg(q.snapshot_json->>'prompt' ORDER BY q.version_id DESC))[1] AS prompt,
                  array_agg(DISTINCT q.version_id) AS version_ids, count(*) AS served,
                  count(*) FILTER (WHERE q.answered) AS answered, count(*) FILTER (WHERE q.is_correct) AS correct,
                  count(*) FILTER (WHERE q.grade_status = 'pending') AS pending, avg(q.awarded_marks) AS average_marks,
                  max(q.assigned_points) AS marks
           FROM assessment_attempt_questions q JOIN assessment_attempts t ON t.id = q.attempt_id
           WHERE t.assessment_id = :a AND t.status = 'submitted' GROUP BY q.bank_question_id ORDER BY min(q.difficulty), 1""",
        {"a": assessment["id"]},
    )

    def rate(part: int, whole: int) -> float | None:
        return float((Decimal(part) * 100 / Decimal(whole)).quantize(FOUR_PLACES)) if whole else None

    order = {"easy": 0, "medium": 1, "hard": 2}
    return {
        "assessment": {
            "id": assessment["id"],
            "title": assessment["title"],
            "status": assessment["status"],
            "max_marks": num(assessment["max_marks"]),
            "pass_rule": pass_rule(assessment),
        },
        "summary": {
            "eligible_students": eligible,
            "attempts": len(found),
            "in_progress": sum(1 for row in found if row["status"] == "in_progress"),
            "submitted": len(submitted),
            "evaluated": len(evaluated),
            "pending_evaluation": len(submitted) - len(evaluated),
            "average": num(average),
            "average_percentage": num(average_pct),
            "highest": num(max(scores)) if scores else None,
            "lowest": num(min(scores)) if scores else None,
            "pass_count": sum(1 for item in outcomes if item["passed"] is True),
            "fail_count": sum(1 for item in outcomes if item["passed"] is False),
        },
        "per_difficulty": sorted(
            [
                {
                    "difficulty": row["difficulty"],
                    "served": int(row["served"]),
                    "answered": int(row["answered"]),
                    "correct": int(row["correct"]),
                    "correct_rate": rate(int(row["correct"]), int(row["served"])),
                    "marks_obtained": num(row["obtained"]),
                    "marks_max": num(row["maximum"]),
                }
                for row in difficulty_rows
            ],
            key=lambda item: order.get(item["difficulty"], 9),
        ),
        "per_question": [
            {
                "bank_question_id": row["bank_question_id"],
                "difficulty": row["difficulty"],
                "type": row["qtype"],
                "prompt": (row["prompt"] or "")[:300],
                "version_ids": sorted(v for v in row["version_ids"] if v is not None),
                "served": int(row["served"]),
                "answered": int(row["answered"]),
                "correct": int(row["correct"]),
                "pending": int(row["pending"]),
                "correct_rate": rate(int(row["correct"]), int(row["served"])),
                "average_marks": num(dec(row["average_marks"]).quantize(FOUR_PLACES)) if row["average_marks"] is not None else None,
                "marks": num(row["marks"]),
            }
            for row in question_rows
        ],
    }


# ----------------------------------------------------------------- exports

EXPORT_HEADERS = [
    "Student Name",
    "Member ID",
    "Register Number",
    "Department",
    "Academic Year",
    "Batch",
    "Section",
    "Attempt",
    "Status",
    "Submission Reason",
    "Started At",
    "Submitted At",
    "Answered",
    "Questions",
    "Obtained Marks",
    "Maximum Marks",
    "Percentage",
    "Result",
    "Evaluation",
    "Integrity Events",
]


async def export_rows(db: AsyncSession, assessment: dict) -> list[list]:
    await attempts.settle_due(db, assessment_id=assessment["id"])
    attempt_rows = await rows(
        db, ATTEMPT_LIST_SQL + " WHERE t.assessment_id = :a ORDER BY u.name, u.member_id, t.attempt_number", {"a": assessment["id"]}
    )
    attempted = {row["student_id"] for row in attempt_rows}
    roster = [
        row
        for row in await rows(db, roster_sql() + " ORDER BY u.name, u.member_id", {"assessment_id": assessment["id"]})
        if row["student_id"] not in attempted
    ]
    records: list[tuple[str, list]] = []
    for row in attempt_rows:
        result = outcome(row, assessment)
        pending = int(row["pending_questions"] or 0)
        records.append(
            (
                f"{row['name']}\x00{row['member_id']}\x00{row['attempt_number']:04d}",
                [
                    row["name"],
                    row["member_id"],
                    row["register_number"],
                    row["department"],
                    row["academic_year"],
                    row["batch"],
                    row["section"],
                    row["attempt_number"],
                    row["status"],
                    row["submission_reason"] if row["status"] == "submitted" else "",
                    iso(row["started_at"]) or "",
                    iso(row["submitted_at"]) or "",
                    int(row["answered_count"] or 0),
                    int(row["question_total"] or 0),
                    "" if result["obtained"] is None or row["status"] != "submitted" else f"{dec(row['obtained_marks']):.2f}",
                    "" if result["max"] is None else f"{dec(row['max_marks']):.2f}",
                    "" if result["percentage_text"] is None or row["status"] != "submitted" else result["percentage_text"],
                    "Pass" if result["passed"] is True else "Fail" if result["passed"] is False else "",
                    "Complete" if result["evaluation_complete"] else (f"Pending ({pending})" if row["status"] == "submitted" else "In progress"),
                    int(row["event_count"] or 0),
                ],
            )
        )
    for row in roster:
        records.append(
            (
                f"{row['name']}\x00{row['member_id']}\x000000",
                [
                    row["name"],
                    row["member_id"],
                    row["register_number"],
                    row["department"],
                    row["academic_year"],
                    row["batch"],
                    row["section"],
                    "",
                    "not_started",
                    "",
                    "",
                    "",
                    0,
                    "",
                    "",
                    num(assessment["max_marks"]) or "",
                    "",
                    "",
                    "",
                    0,
                ],
            )
        )
    records.sort(key=lambda item: item[0].lower())
    return [record for _key, record in records]


def export_pdf(assessment: dict, records: list[list]) -> bytes:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    styles = getSampleStyleSheet()
    small = styles["BodyText"].clone("small", fontSize=7.5, leading=9)
    buffer = io.BytesIO()
    document = SimpleDocTemplate(
        buffer,
        pagesize=landscape(A4),
        leftMargin=12 * mm,
        rightMargin=12 * mm,
        topMargin=12 * mm,
        bottomMargin=12 * mm,
        title=f"Results - {assessment['title']}",
    )
    columns = [0, 1, 2, 3, 7, 8, 12, 13, 14, 15, 16, 17, 18]
    header = [EXPORT_HEADERS[i] for i in columns]
    body = [[Paragraph(_escape(str(record[i])), small) for i in columns] for record in records]
    table = Table([[Paragraph(f"<b>{_escape(h)}</b>", small) for h in header], *body], repeatRows=1)
    table.setStyle(
        TableStyle(
            [
                ("GRID", (0, 0), (-1, -1), 0.25, colors.grey),
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e8eef7")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ]
        )
    )
    story = [
        Paragraph(_escape(f"Results: {assessment['title']}"), styles["Title"]),
        Paragraph(
            _escape(f"Maximum marks: {num(assessment['max_marks'])}   Generated: {clock.now().strftime('%Y-%m-%d %H:%M UTC')}"), styles["Normal"]
        ),
        Spacer(1, 4 * mm),
        table,
    ]
    document.build(story)
    return buffer.getvalue()


def _escape(value: str) -> str:
    return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


async def export(db: AsyncSession, assessment: dict, fmt: str) -> tuple[bytes, str, str]:
    records = await export_rows(db, assessment)
    safe_title = "".join(ch if ch.isalnum() else "-" for ch in assessment["title"]).strip("-")[:60] or "assessment"
    if fmt == "csv":
        return to_csv(EXPORT_HEADERS, records), "text/csv; charset=utf-8", f"{safe_title}-results.csv"
    if fmt == "xlsx":
        return (
            to_xlsx("Results", EXPORT_HEADERS, records),
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            f"{safe_title}-results.xlsx",
        )
    return export_pdf(assessment, records), "application/pdf", f"{safe_title}-results.pdf"


# ----------------------------------------------------------------- release


async def release(db: AsyncSession, assessment_id: str, actor_id: str) -> dict:
    await attempts.settle_due(db, assessment_id=assessment_id)
    row = await one(db, "SELECT * FROM assessments WHERE id = :id FOR UPDATE", {"id": assessment_id})
    if not row or row.get("engine_version") != 2:
        raise problem(404, "Assessment not found.", "NOT_FOUND")
    if row["status"] not in ("published", "closed"):
        raise problem(409, "Only published or closed assessments can release results.", "NOT_PUBLISHED")
    if row["status"] == "published" and (row["end_at"] is None or clock.now() < row["end_at"]):
        raise problem(409, "Close the assessment (or wait for its closing time) before releasing results.", "STILL_OPEN")
    active = int(
        await scalar(db, "SELECT count(*) FROM assessment_attempts WHERE assessment_id = :a AND status = 'in_progress'", {"a": assessment_id}) or 0
    )
    if active:
        raise problem(409, f"{active} attempt(s) are still in progress.", "ATTEMPTS_IN_PROGRESS")
    pending = int(
        await scalar(
            db,
            """SELECT count(*) FROM assessment_attempts WHERE assessment_id = :a AND status = 'submitted'
                                      AND evaluation_completed_at IS NULL""",
            {"a": assessment_id},
        )
        or 0
    )
    if pending:
        raise problem(409, f"{pending} submitted attempt(s) still await manual evaluation.", "EVALUATION_PENDING", pending_attempts=pending)
    now = clock.now()
    from app.core.database import execute

    await execute(
        db,
        "UPDATE assessments SET results_published_at = :at, results_released_by = :actor, updated_at = :at WHERE id = :id",
        {"at": now, "actor": actor_id, "id": assessment_id},
    )
    return {"results_released": True, "released_at": iso(now)}
