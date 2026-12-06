"""Shared helpers for the assessment engine tests (imported by test modules)."""

import csv
import io
from datetime import datetime, timedelta


def mcq_rows(count: int, difficulty: str, prefix: str = "Q") -> list[dict]:
    return [
        {
            "type": "mcq_single",
            "difficulty": difficulty,
            "prompt": f"{prefix} {difficulty} question number {i + 1}?",
            "option_a": f"correct {i}",
            "option_b": f"wrong b {i}",
            "option_c": f"wrong c {i}",
            "option_d": f"wrong d {i}",
            "correct": "A",
            "explanation": f"Explanation {i}",
        }
        for i in range(count)
    ]


def csv_bytes(records: list[dict]) -> bytes:
    columns: list[str] = []
    for record in records:
        for key in record:
            if key not in columns:
                columns.append(key)
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=columns)
    writer.writeheader()
    writer.writerows(records)
    return buffer.getvalue().encode()


async def create_bank(api, title: str = "Bank") -> str:
    response = await api.post("/api/v1/admin/question-banks", json={"title": title})
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def import_approved(api, bank_id: str, records: list[dict]) -> list[str]:
    response = await api.post(
        f"/api/v1/admin/question-banks/{bank_id}/import/commit",
        files={"file": ("questions.csv", csv_bytes(records), "text/csv")},
        data={"initial_status": "pending"},
    )
    assert response.status_code == 201, response.text
    ids = response.json()["question_ids"]
    for start in range(0, len(ids), 2000):
        approved = await api.post(
            f"/api/v1/admin/question-banks/{bank_id}/questions/bulk", json={"action": "approve", "question_ids": ids[start : start + 2000]}
        )
        assert approved.status_code == 200, approved.text
    return ids


def window(now: datetime, before_minutes: int = 60, after_minutes: int = 180) -> dict:
    return {"opens_at": (now - timedelta(minutes=before_minutes)).isoformat(), "closes_at": (now + timedelta(minutes=after_minutes)).isoformat()}


async def create_assessment(api, bank_ids: list[str], now: datetime, **overrides) -> str:
    body = {
        "title": "Unit test",
        "bank_ids": bank_ids,
        "duration_minutes": 30,
        "selection_mode": "randomized",
        "difficulty_mode": "per_difficulty",
        "counts": {"easy": 2, "medium": 0, "hard": 0},
        "marks": {"scheme": "equal", "equal": 1},
        "eligibility": {"all_students": True},
        **window(now),
        **overrides,
    }
    response = await api.post("/api/v1/admin/assessments", json=body)
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def publish(api, assessment_id: str) -> dict:
    response = await api.post(f"/api/v1/admin/assessments/{assessment_id}/publish")
    assert response.status_code == 200, response.text
    return response.json()


async def code_of(api, assessment_id: str) -> str:
    response = await api.get(f"/api/v1/admin/assessments/{assessment_id}/access-code")
    assert response.status_code == 200, response.text
    return response.json()["code"]


async def start(api, assessment_id: str, code: str):
    return await api.post(f"/api/v1/student/assessments/{assessment_id}/start", json={"access_code": code})


def correct_option(review_question: dict) -> str:
    return review_question["correct_option_ids"][0]


def wrong_option(review_question: dict) -> str:
    return next(o["id"] for o in review_question["options"] if o["id"] not in review_question["correct_option_ids"])
