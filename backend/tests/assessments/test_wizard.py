"""Wizard validation, lifecycle, preview, student summary and the result-privacy matrix."""

from datetime import timedelta

import pytest
from assessment_helpers import code_of, create_assessment, create_bank, import_approved, mcq_rows, publish, start, window


async def _bank(manager, easy=6, medium=6, hard=6):
    bank = await create_bank(manager)
    await import_approved(manager, bank, mcq_rows(easy, "easy") + mcq_rows(medium, "medium") + mcq_rows(hard, "hard"))
    return bank


@pytest.mark.parametrize(
    "body, fragment",
    [
        ({"counts": {"easy": 150, "medium": 60, "hard": 0}}, "at most 200 questions"),
        ({"counts": {"easy": -1}}, "greater than or equal to 0"),
        ({"difficulty_mode": "unrestricted", "total_count": 0}, "greater than or equal to 1"),
        ({"duration_minutes": 0}, "greater than or equal to 1"),
        ({"attempt_limit": 11}, "less than or equal to 10"),
        ({"opens_at": "2026-12-05T10:00:00", "closes_at": "2026-12-05T12:00:00"}, "timezone-aware"),
        ({"opens_at": "2026-12-05T12:00:00Z", "closes_at": "2026-12-05T10:00:00Z"}, "closing time must be after"),
        ({"marks": {"scheme": "equal", "equal": 0.333}}, "two decimal places"),
        ({"passing": {"mode": "percentage", "value": 120}}, "cannot exceed 100"),
        ({"passing": {"mode": "marks", "value": 50}}, "cannot exceed the maximum marks"),
        ({"bank_ids": ["no-such-bank"]}, "Unknown question bank"),
        ({"unexpected": True}, "Extra inputs"),
    ],
)
async def test_invalid_settings_rejected(manager, body, fragment):
    payload = {"title": "Invalid", "counts": {"easy": 2}, **body}
    response = await manager.post("/api/v1/admin/assessments", json=payload)
    assert response.status_code == 422, response.text
    assert fragment in response.text


async def test_pool_check_reports_every_problem(manager, frozen, signed_in):
    await signed_in("student")
    bank = await _bank(manager)
    question_ids = [q["id"] for q in (await manager.get(f"/api/v1/admin/question-banks/{bank}/questions?difficulty=easy")).json()["items"]]
    cases = [
        ({"counts": {"easy": 0, "medium": 0, "hard": 0}}, "Choose at least one difficulty"),
        (
            {"selection_mode": "randomized", "marks": {"scheme": "per_question", "per_question": {question_ids[0]: 1}}},
            "Per-question marks need a fixed selection",
        ),
        (
            {"difficulty_mode": "unrestricted", "total_count": 3, "marks": {"scheme": "per_difficulty", "easy": 1, "medium": 2, "hard": 3}},
            "Randomized unrestricted selection needs the same marks",
        ),
        ({"selection_mode": "fixed", "question_ids": question_ids[:3], "counts": {"easy": 2}}, "The chosen set has 3 easy questions"),
        ({"selection_mode": "fixed", "question_ids": ["missing"], "counts": {"easy": 1}}, "not approved questions"),
        ({"eligibility": {"student_ids": ["ghost"]}}, "unknown or inactive"),
        ({"bank_ids": []}, "Choose at least one question bank"),
    ]
    for overrides, fragment in cases:
        banks = overrides.pop("bank_ids", [bank])
        assessment_id = await create_assessment(manager, banks, frozen.now, **overrides)
        report = (await manager.post(f"/api/v1/admin/assessments/{assessment_id}/pool-check")).json()
        assert report["ok"] is False and any(fragment in issue for issue in report["issues"]), (overrides, report)
        blocked = await manager.post(f"/api/v1/admin/assessments/{assessment_id}/publish")
        assert blocked.status_code == 422


async def test_patch_merges_and_lifecycle(manager, frozen, signed_in):
    student_api, _ = await signed_in("student")
    bank = await _bank(manager)
    now = frozen.now
    assessment_id = await create_assessment(
        manager, [bank], now, opens_at=(now + timedelta(minutes=10)).isoformat(), closes_at=(now + timedelta(minutes=70)).isoformat()
    )
    patched = await manager.patch(
        f"/api/v1/admin/assessments/{assessment_id}", json={"marks": {"equal": 2.5}, "counts": {"medium": 1}, "instructions": "Read carefully"}
    )
    config = patched.json()["config"]
    assert config["marks"] == {**config["marks"], "scheme": "equal", "equal": 2.5}
    assert config["counts"] == {"easy": 2, "medium": 1, "hard": 0} and patched.json()["lifecycle"] == "draft"
    preview = (await manager.get(f"/api/v1/admin/assessments/{assessment_id}/preview")).json()
    assert preview["mode"] == "sample_draw" and len(preview["questions"]) == 3 and preview["questions"][0]["correct_option_ids"]
    published = await publish(manager, assessment_id)
    assert published["lifecycle"] == "scheduled" and published["max_marks"] == 7.5
    assert (await manager.patch(f"/api/v1/admin/assessments/{assessment_id}", json={"title": "x"})).status_code == 409
    frozen.advance(11 * 60)
    assert (await manager.get(f"/api/v1/admin/assessments/{assessment_id}")).json()["lifecycle"] == "open"
    unpublished = await manager.post(f"/api/v1/admin/assessments/{assessment_id}/unpublish")
    assert unpublished.json()["status"] == "draft" and unpublished.json()["stats"]["frozen_pool_size"] == 0
    await publish(manager, assessment_id)
    await start(student_api, assessment_id, await code_of(manager, assessment_id))
    assert (await manager.post(f"/api/v1/admin/assessments/{assessment_id}/unpublish")).status_code == 409
    assert (await manager.delete(f"/api/v1/admin/assessments/{assessment_id}")).status_code == 409
    assert (await manager.post(f"/api/v1/admin/assessments/{assessment_id}/archive")).status_code == 409
    await manager.post(f"/api/v1/admin/assessments/{assessment_id}/close")
    archived = await manager.post(f"/api/v1/admin/assessments/{assessment_id}/archive")
    assert archived.json()["lifecycle"] == "archived"
    assert (await student_api.get("/api/v1/student/assessments")).json()["items"] == []
    draft = await create_assessment(manager, [bank], now)
    assert (await manager.delete(f"/api/v1/admin/assessments/{draft}")).status_code == 204


async def test_fixed_explicit_selection_preserves_order_and_marks(manager, frozen, signed_in, sql):
    student_api, _ = await signed_in("student")
    bank = await _bank(manager)
    by_level = {
        level: (await manager.get(f"/api/v1/admin/question-banks/{bank}/questions?difficulty={level}")).json()["items"]
        for level in ("easy", "medium", "hard")
    }
    chosen = [by_level["medium"][0]["id"], by_level["easy"][0]["id"], by_level["hard"][0]["id"]]
    assessment_id = await create_assessment(
        manager,
        [bank],
        frozen.now,
        selection_mode="fixed",
        counts={"easy": 1, "medium": 1, "hard": 1},
        question_ids=chosen,
        marks={"scheme": "per_question", "per_question": {chosen[0]: 2.5, chosen[1]: 1, chosen[2]: 4}},
    )
    published = await publish(manager, assessment_id)
    assert published["max_marks"] == 7.5
    attempt = (await start(student_api, assessment_id, await code_of(manager, assessment_id))).json()
    served = sql(
        "SELECT bank_question_id, assigned_points FROM assessment_attempt_questions WHERE attempt_id = %s ORDER BY position", (attempt["attempt_id"],)
    )
    assert [(q, float(m)) for q, m in served] == [(chosen[0], 2.5), (chosen[1], 1.0), (chosen[2], 4.0)]


async def test_eligibility_update_on_published_assessment(manager, frozen, signed_in):
    first_api, _ = await signed_in("student", department="CSE")
    late_api, _ = await signed_in("student", department="ECE")
    bank = await _bank(manager)
    assessment_id = await create_assessment(manager, [bank], frozen.now, eligibility={"departments": ["CSE"]})
    await publish(manager, assessment_id)
    assert (await late_api.get("/api/v1/student/assessments/summary")).json() == {"has_eligible": False, "upcoming": []}
    updated = await manager.put(f"/api/v1/admin/assessments/{assessment_id}/eligibility", json={"departments": ["CSE", "ECE"]})
    assert updated.status_code == 200 and updated.json()["eligible_students"] == 2
    roster = (await manager.get(f"/api/v1/admin/assessments/{assessment_id}/eligible-students")).json()
    assert roster["total"] == 2
    summary = (await late_api.get("/api/v1/student/assessments/summary")).json()
    assert summary["has_eligible"] is True and [u["id"] for u in summary["upcoming"]] == [assessment_id]
    assert summary["upcoming"][0]["availability"] == "open" and set(summary["upcoming"][0]) == {
        "id",
        "title",
        "opens_at",
        "closes_at",
        "duration_minutes",
        "availability",
        "can_start",
        "active_attempt_id",
    }


async def test_student_summary_tracks_upcoming_and_closed(manager, frozen, signed_in):
    student_api, _ = await signed_in("student")
    assert (await student_api.get("/api/v1/student/assessments/summary")).json() == {"has_eligible": False, "upcoming": []}
    bank = await _bank(manager)
    now = frozen.now
    later = await create_assessment(
        manager, [bank], now, title="Later", opens_at=(now + timedelta(days=1)).isoformat(), closes_at=(now + timedelta(days=2)).isoformat()
    )
    await publish(manager, later)
    summary = (await student_api.get("/api/v1/student/assessments/summary")).json()
    assert summary["has_eligible"] and summary["upcoming"][0]["availability"] == "upcoming" and not summary["upcoming"][0]["can_start"]
    frozen.advance(3 * 86400)
    summary = (await student_api.get("/api/v1/student/assessments/summary")).json()
    assert summary == {"has_eligible": True, "upcoming": []}
    assert (await manager.get("/api/v1/student/assessments/summary")).status_code == 403


@pytest.mark.parametrize(
    "visible, released, expected",
    [
        (False, False, {"visible": False}),
        (False, True, {"visible": False}),
        (True, False, {"visible": False}),
        (True, True, {"visible": True, "obtained": 1, "max": 2}),
    ],
)
async def test_result_privacy_matrix(manager, frozen, signed_in, sql, visible, released, expected):
    student_api, _ = await signed_in("student")
    bank = await _bank(manager)
    assessment_id = await create_assessment(manager, [bank], frozen.now, counts={"easy": 2}, passing={"mode": "percentage", "value": 40})
    await publish(manager, assessment_id)
    attempt = (await start(student_api, assessment_id, await code_of(manager, assessment_id))).json()
    attempt_id = attempt["attempt_id"]
    question_id, snapshot = sql(
        "SELECT question_id, snapshot_json FROM assessment_attempt_questions WHERE attempt_id = %s LIMIT 1", (attempt_id,), fetch="one"
    )
    await student_api.put(
        f"/api/v1/student/attempts/{attempt_id}/answers/{question_id}",
        json={"response": {"option_id": snapshot["correct_option_ids"][0]}, "client_seq": 1},
    )
    await student_api.post(f"/api/v1/student/attempts/{attempt_id}/submit")
    if released:
        await manager.post(f"/api/v1/admin/assessments/{assessment_id}/close")
        assert (await manager.post(f"/api/v1/admin/assessments/{assessment_id}/release-results")).status_code == 200
    if visible:
        assert (await manager.post(f"/api/v1/admin/assessments/{assessment_id}/marks-visibility", json={"visible": True})).status_code == 200
    result = (await student_api.get(f"/api/v1/student/attempts/{attempt_id}/result")).json()
    assert result == expected
    # Never pass/fail, percentage or per-question data anywhere in student responses.
    for url in (
        f"/api/v1/student/attempts/{attempt_id}",
        f"/api/v1/student/assessments/{assessment_id}",
        "/api/v1/student/assessments",
        "/api/v1/student/assessments/summary",
    ):
        text = (await student_api.get(url)).text
        for forbidden in ("passed", "percentage", "obtained", "awarded", "is_correct", "correct_option", "explanation"):
            assert forbidden not in text, (url, forbidden)
    # Students cannot reach admin review or release endpoints.
    assert (await student_api.get(f"/api/v1/admin/attempts/{attempt_id}")).status_code == 403
    assert (await student_api.post(f"/api/v1/admin/assessments/{assessment_id}/marks-visibility", json={"visible": True})).status_code == 403
    other_api, _ = await signed_in("student")
    assert (await other_api.get(f"/api/v1/student/attempts/{attempt_id}/result")).status_code == 404


async def test_visibility_and_release_permissions(manager, frozen, signed_in):
    await signed_in("student")
    bank = await _bank(manager)
    assessment_id = await create_assessment(manager, [bank], frozen.now, **window(frozen.now))
    await publish(manager, assessment_id)
    evaluator, _ = await signed_in("evaluator")
    assert (await evaluator.post(f"/api/v1/admin/assessments/{assessment_id}/marks-visibility", json={"visible": True})).status_code == 403
    assert (await evaluator.post(f"/api/v1/admin/assessments/{assessment_id}/release-results")).status_code == 403
    assert (await evaluator.get(f"/api/v1/admin/assessments/{assessment_id}/analytics")).status_code == 403
    assert (await evaluator.get(f"/api/v1/admin/assessments/{assessment_id}/results/export")).status_code == 403
    assert (await evaluator.post("/api/v1/admin/assessments", json={"title": "x"})).status_code == 403
    detail = (await manager.get(f"/api/v1/admin/assessments/{assessment_id}")).json()
    assert detail["marks_visible"] is False and detail["results_released"] is False
