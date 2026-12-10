"""Mandatory acceptance test: 120-question bank, 10/10/10 at 1/2/3 marks, 8/7/6 correct -> 40/60 (66.6667%)."""

import base64
import csv
import io
import re
import zlib
from datetime import timedelta
from decimal import Decimal

from assessment_helpers import create_bank, import_approved, mcq_rows, publish, start, window
from openpyxl import load_workbook

FORBIDDEN_STUDENT_KEYS = {
    "correct_option_ids",
    "accepted_answers",
    "explanation",
    "rubric",
    "marks",
    "negative_marks",
    "is_correct",
    "awarded_marks",
    "percentage",
    "passed",
    "obtained",
    "max",
    "score",
}


def all_keys(value) -> set[str]:
    keys: set[str] = set()
    if isinstance(value, dict):
        for key, item in value.items():
            keys.add(key)
            keys |= all_keys(item)
    elif isinstance(value, list):
        for item in value:
            keys |= all_keys(item)
    return keys


def pdf_text(content: bytes) -> str:
    """Decode every content stream of a reportlab PDF (ASCII85 and/or Flate) into searchable text."""
    chunks = []
    for match in re.finditer(rb"stream\r?\n(.*?)endstream", content, re.S):
        header = content[max(0, match.start() - 300) : match.start()]
        header = header[header.rfind(b"<<") :]
        data = match.group(1).strip()
        try:
            if b"ASCII85Decode" in header:
                data = base64.a85decode(data.removesuffix(b"~>"))
            if b"FlateDecode" in header:
                data = zlib.decompress(data)
        except Exception:  # noqa: BLE001,S112 - fonts and images are not text streams
            continue
        chunks.append(data.decode("latin-1"))
    return "\n".join(chunks)


async def test_acceptance_40_of_60(manager, signed_in, sql, frozen):
    now = frozen.now
    student_api, student = await signed_in("student")

    # One bank with 120 APPROVED questions: 50 easy, 40 medium, 30 hard.
    bank_id = await create_bank(manager, "Acceptance bank")
    await import_approved(manager, bank_id, mcq_rows(50, "easy") + mcq_rows(40, "medium") + mcq_rows(30, "hard"))
    bank = (await manager.get(f"/api/v1/admin/question-banks/{bank_id}")).json()
    assert bank["by_status"]["approved"] == 120
    assert bank["approved_by_difficulty"] == {"easy": 50, "medium": 40, "hard": 30}

    # Assessment: 10 easy x 1, 10 medium x 2, 10 hard x 3 = 60; negative marking disabled.
    created = await manager.post(
        "/api/v1/admin/assessments",
        json={
            "title": "Acceptance",
            "bank_ids": [bank_id],
            "duration_minutes": 45,
            **window(now),
            "selection_mode": "randomized",
            "difficulty_mode": "per_difficulty",
            "counts": {"easy": 10, "medium": 10, "hard": 10},
            "marks": {"scheme": "per_difficulty", "easy": 1, "medium": 2, "hard": 3},
            "negative": {"mode": "none"},
            "passing": {"mode": "percentage", "value": 50},
            "eligibility": {"all_students": True},
        },
    )
    assert created.status_code == 201, created.text
    assessment_id = created.json()["id"]
    check = (await manager.post(f"/api/v1/admin/assessments/{assessment_id}/pool-check")).json()
    assert check["ok"] and check["max_marks"] == 60 and check["available"]["easy"] == 50
    published = await publish(manager, assessment_id)
    assert published["max_marks"] == 60 and published["marks_visible"] is False

    detail = (await student_api.get(f"/api/v1/student/assessments/{assessment_id}")).json()
    assert detail["can_start"] and detail["deadline_if_started_now"] == (now + timedelta(minutes=45)).isoformat()

    # Start with the real current access code.
    code = (await manager.get(f"/api/v1/admin/assessments/{assessment_id}/access-code")).json()["code"]
    started = await start(student_api, assessment_id, code)
    assert started.status_code == 200, started.text
    payload = started.json()
    attempt_id = payload["attempt_id"]
    assert len(payload["questions"]) == 30
    assert not (all_keys(payload["questions"]) & FORBIDDEN_STUDENT_KEYS)
    assert payload["attempt"]["deadline"] == (now + timedelta(minutes=45)).isoformat()

    # Answer exactly 8 easy, 7 medium and 6 hard correctly; every other question wrong.
    served = sql(
        """SELECT question_id, difficulty, snapshot_json FROM assessment_attempt_questions
                    WHERE attempt_id = %s ORDER BY position""",
        (attempt_id,),
    )
    targets = {"easy": 8, "medium": 7, "hard": 6}
    seen = {"easy": 0, "medium": 0, "hard": 0}
    seq = 0
    for question_id, difficulty, snapshot in served:
        seen[difficulty] += 1
        key = snapshot["correct_option_ids"][0]
        wrong = next(o["id"] for o in snapshot["options"] if o["id"] != key)
        choice = key if seen[difficulty] <= targets[difficulty] else wrong
        seq += 1
        saved = await student_api.put(
            f"/api/v1/student/attempts/{attempt_id}/answers/{question_id}", json={"response": {"option_id": choice}, "client_seq": seq}
        )
        assert saved.status_code == 200 and saved.json()["saved"] is True, saved.text
    assert seen == {"easy": 10, "medium": 10, "hard": 10}

    submitted = await student_api.post(f"/api/v1/student/attempts/{attempt_id}/submit", headers={"Idempotency-Key": "accept-1"})
    assert submitted.status_code == 200 and submitted.json()["status"] == "submitted"
    assert set(submitted.json()) == {"id", "status", "submitted_at", "submission_reason", "answered_count", "question_count"}

    # Database rows.
    obtained, maximum, completed = sql(
        "SELECT obtained_marks, max_marks, evaluation_completed_at IS NOT NULL FROM assessment_attempts WHERE id = %s", (attempt_id,), fetch="one"
    )
    assert obtained == Decimal("40.00") and maximum == Decimal("60.00") and completed
    per_level = {
        row[0]: (row[1], row[2])
        for row in sql(
            """SELECT difficulty, count(*) FILTER (WHERE is_correct), sum(awarded_marks) FROM assessment_attempt_questions
           WHERE attempt_id = %s GROUP BY difficulty""",
            (attempt_id,),
        )
    }
    assert per_level == {"easy": (8, Decimal("8.00")), "medium": (7, Decimal("14.00")), "hard": (6, Decimal("18.00"))}
    assert (obtained * 100 / maximum).quantize(Decimal("0.0001")) == Decimal("66.6667")

    # Second attempt rejected (attempt limit 1).
    again = await start(student_api, assessment_id, code)
    assert again.status_code == 409 and again.json()["code"] == "ATTEMPT_LIMIT_REACHED"

    # Admin detail/review.
    review = (await manager.get(f"/api/v1/admin/attempts/{attempt_id}")).json()
    assert review["attempt"]["obtained"] == 40 and review["attempt"]["max"] == 60
    assert review["attempt"]["percentage_text"] == "66.6667" and review["attempt"]["percentage"] == 66.6667
    assert review["attempt"]["passed"] is True
    assert len(review["questions"]) == 30 and all(q["correct_option_ids"] for q in review["questions"])
    assert sum(q["awarded_marks"] for q in review["questions"]) == 40
    listed = (await manager.get(f"/api/v1/admin/assessments/{assessment_id}/attempts")).json()["items"]
    assert [(a["obtained"], a["max"], a["percentage_text"]) for a in listed] == [(40, 60, "66.6667")]

    # Analytics.
    analytics = (await manager.get(f"/api/v1/admin/assessments/{assessment_id}/analytics")).json()
    summary = analytics["summary"]
    assert (summary["attempts"], summary["submitted"], summary["average"], summary["highest"], summary["lowest"]) == (1, 1, 40, 40, 40)
    assert summary["average_percentage"] == 66.6667 and summary["pass_count"] == 1
    assert [(d["difficulty"], d["served"], d["correct"], d["marks_obtained"], d["marks_max"]) for d in analytics["per_difficulty"]] == [
        ("easy", 10, 8, 8, 10),
        ("medium", 10, 7, 14, 20),
        ("hard", 10, 6, 18, 30),
    ]
    assert len(analytics["per_question"]) == 30

    # Exports: CSV, XLSX, PDF.
    exported = await manager.get(f"/api/v1/admin/assessments/{assessment_id}/results/export?format=csv")
    assert exported.status_code == 200 and exported.headers["content-type"].startswith("text/csv")
    records = list(csv.DictReader(io.StringIO(exported.content.decode("utf-8-sig"))))
    assert len(records) == 1
    row = records[0]
    assert list(row) == ["S.No", "Student Name", "Register Number", "Marks Obtained", "Total Marks", "Percentage", "Status"]
    assert (row["Student Name"], row["Marks Obtained"], row["Total Marks"], row["Percentage"], row["Status"]) == (
        "Test student",
        "40",
        "60",
        "66.67%",
        "Submitted",
    )
    xlsx = await manager.get(f"/api/v1/admin/assessments/{assessment_id}/results/export?format=xlsx")
    sheet = load_workbook(io.BytesIO(xlsx.content), read_only=True).worksheets[0]
    table = [list(r) for r in sheet.iter_rows(values_only=True)]
    header = table[0]
    data = dict(zip(header, table[1], strict=True))
    assert (data["Marks Obtained"], data["Total Marks"], round(data["Percentage"], 6), data["Status"]) == (40, 60, 0.666667, "Submitted")
    pdf = await manager.get(f"/api/v1/admin/assessments/{assessment_id}/results/export?format=pdf")
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")
    text = pdf_text(pdf.content)
    assert "40" in text and "60" in text and "66.67%" in text and "Maximum marks: 60" in text
    # Exports are admin-only.
    assert (await student_api.get(f"/api/v1/admin/assessments/{assessment_id}/results/export?format=csv")).status_code == 403

    # Student result: hidden before release and while visibility is OFF.
    result_url = f"/api/v1/student/attempts/{attempt_id}/result"
    assert (await student_api.get(result_url)).json() == {"visible": False}
    toggled = await manager.post(f"/api/v1/admin/assessments/{assessment_id}/marks-visibility", json={"visible": True})
    assert toggled.status_code == 200
    assert (await student_api.get(result_url)).json() == {"visible": False}  # visible but not released
    early = await manager.post(f"/api/v1/admin/assessments/{assessment_id}/release-results")
    assert early.status_code == 409 and early.json()["code"] == "STILL_OPEN"
    assert (await manager.post(f"/api/v1/admin/assessments/{assessment_id}/close")).status_code == 200
    await manager.post(f"/api/v1/admin/assessments/{assessment_id}/marks-visibility", json={"visible": False})
    assert (await manager.post(f"/api/v1/admin/assessments/{assessment_id}/release-results")).status_code == 200
    assert (await student_api.get(result_url)).json() == {"visible": False}  # released but visibility OFF
    await manager.post(f"/api/v1/admin/assessments/{assessment_id}/marks-visibility", json={"visible": True})
    final = (await student_api.get(result_url)).json()
    assert final == {"visible": True, "obtained": 40, "max": 60}

    # Students never receive correctness, keys or marks breakdown, even after release.
    after = (await student_api.get(f"/api/v1/student/attempts/{attempt_id}")).json()
    assert not (all_keys(after) & FORBIDDEN_STUDENT_KEYS)
    listing = (await student_api.get("/api/v1/student/assessments")).json()
    assert not (all_keys(listing) & FORBIDDEN_STUDENT_KEYS)
