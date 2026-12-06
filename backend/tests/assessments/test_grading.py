"""Grading: all six types, negative marking, manual evaluation, corrections and release gating."""

from decimal import Decimal

from assessment_helpers import code_of, create_assessment, create_bank, import_approved, mcq_rows, publish, start

QUESTIONS = {
    "single": {"type": "mcq_single", "difficulty": "easy", "prompt": "2 + 2 = ?", "options": ["4", "5", "6", "7"], "correct_options": [0]},
    "multi": {
        "type": "mcq_multi",
        "difficulty": "medium",
        "prompt": "Which are supervised?",
        "options": ["SVM", "K-means", "Linear regression", "PCA"],
        "correct_options": [0, 2],
    },
    "tf": {"type": "true_false", "difficulty": "easy", "prompt": "Python is dynamically typed.", "correct_options": [0]},
    "short_auto": {"type": "short_answer", "difficulty": "easy", "prompt": "Expand ML.", "accepted_answers": ["Machine Learning"]},
    "short_manual": {"type": "short_answer", "difficulty": "medium", "prompt": "Name one regularisation method."},
    "descriptive": {"type": "descriptive", "difficulty": "hard", "prompt": "Explain the bias-variance trade-off.", "rubric": "3 points"},
    "coding": {
        "type": "coding",
        "difficulty": "hard",
        "prompt": "Print the sum of two integers.",
        "rubric": "Correctness",
        "coding": {"input_format": "a b", "output_format": "a+b", "constraints": "|a|,|b| < 10^9", "samples": [{"input": "1 2", "output": "3"}]},
    },
    "blank": {"type": "mcq_single", "difficulty": "easy", "prompt": "Unanswered question", "options": ["a", "b"], "correct_options": [1]},
}
MARKS = {"single": 1, "multi": 2, "tf": 1, "short_auto": 2, "short_manual": 2, "descriptive": 5, "coding": 10, "blank": 1}


async def _mixed(manager, signed_in, frozen, sql):
    student_api, student = await signed_in("student")
    bank = await create_bank(manager)
    ids = {}
    for name, body in QUESTIONS.items():
        created = await manager.post(f"/api/v1/admin/question-banks/{bank}/questions?submit=true", json=body)
        assert created.status_code == 201, created.text
        ids[name] = created.json()["id"]
    await manager.post(f"/api/v1/admin/question-banks/{bank}/questions/bulk", json={"action": "approve", "question_ids": list(ids.values())})
    assessment_id = await create_assessment(
        manager,
        [bank],
        frozen.now,
        selection_mode="fixed",
        difficulty_mode="unrestricted",
        total_count=8,
        question_ids=list(ids.values()),
        marks={"scheme": "per_question", "per_question": {ids[n]: m for n, m in MARKS.items()}},
        negative={"mode": "fixed", "fixed": 0.5},
        passing={"mode": "marks", "value": 12},
    )
    report = (await manager.post(f"/api/v1/admin/assessments/{assessment_id}/pool-check")).json()
    assert report["ok"] and report["max_marks"] == 24, report
    await publish(manager, assessment_id)
    started = (await start(student_api, assessment_id, await code_of(manager, assessment_id))).json()
    attempt_id = started["attempt_id"]
    served = {
        row[0]: (row[1], row[2])
        for row in sql("SELECT bank_question_id, question_id, snapshot_json FROM assessment_attempt_questions WHERE attempt_id = %s", (attempt_id,))
    }
    return student_api, student, assessment_id, attempt_id, ids, served


def _option(snapshot, text):
    return next(o["id"] for o in snapshot["options"] if o["text"] == text)


async def test_mixed_types_negative_marking_manual_evaluation_and_release(manager, signed_in, frozen, sql):
    student_api, _student, assessment_id, attempt_id, ids, served = await _mixed(manager, signed_in, frozen, sql)
    answers = {
        "single": {"option_id": _option(served[ids["single"]][1], "5")},  # wrong -> -0.5
        "multi": {"option_ids": [_option(served[ids["multi"]][1], "SVM")]},  # partial set -> wrong -> -0.5
        "tf": {"option_id": _option(served[ids["tf"]][1], "True")},  # +1
        "short_auto": {"text": "  machine   LEARNING "},  # case/whitespace-insensitive -> +2
        "short_manual": {"text": "L2 weight decay"},
        "descriptive": {"text": "Bias is error from assumptions..."},
        "coding": {"code": "import os\nos.system('rm -rf /')\nprint(sum(map(int, input().split())))", "language": "python"},
    }
    for seq, (name, response) in enumerate(answers.items(), start=1):
        saved = await student_api.put(
            f"/api/v1/student/attempts/{attempt_id}/answers/{served[ids[name]][0]}", json={"response": response, "client_seq": seq}
        )
        assert saved.status_code == 200, saved.text
    await student_api.post(f"/api/v1/student/attempts/{attempt_id}/submit")

    grades = {
        row[0]: (row[1], row[2], row[3])
        for row in sql(
            "SELECT bank_question_id, grade_status, is_correct, awarded_marks FROM assessment_attempt_questions WHERE attempt_id = %s", (attempt_id,)
        )
    }
    assert grades[ids["single"]] == ("auto", False, Decimal("-0.50"))
    assert grades[ids["multi"]] == ("auto", False, Decimal("-0.50"))
    assert grades[ids["tf"]] == ("auto", True, Decimal("1.00"))
    assert grades[ids["short_auto"]] == ("auto", True, Decimal("2.00"))
    assert grades[ids["blank"]] == ("auto", False, Decimal("0.00"))  # unanswered: no negative marks
    for manual in ("short_manual", "descriptive", "coding"):
        assert grades[ids[manual]] == ("pending", None, None)
    # Code is stored verbatim for a human evaluator; it is never executed.
    stored = sql(
        "SELECT response FROM assessment_answers WHERE attempt_id = %s AND question_id = %s", (attempt_id, served[ids["coding"]][0]), fetch="one"
    )[0]
    assert stored == answers["coding"]
    obtained, completed = sql("SELECT obtained_marks, evaluation_completed_at FROM assessment_attempts WHERE id = %s", (attempt_id,), fetch="one")
    assert obtained == Decimal("2.00") and completed is None  # provisional
    review = (await manager.get(f"/api/v1/admin/attempts/{attempt_id}")).json()
    assert review["attempt"]["passed"] is None and review["attempt"]["pending_questions"] == 3

    # Release is blocked while evaluation is pending.
    await manager.post(f"/api/v1/admin/assessments/{assessment_id}/close")
    blocked = await manager.post(f"/api/v1/admin/assessments/{assessment_id}/release-results")
    assert blocked.status_code == 409 and blocked.json()["code"] == "EVALUATION_PENDING"

    evaluator, _ = await signed_in("evaluator")
    url = f"/api/v1/admin/attempts/{attempt_id}/questions/{{}}/grade"
    assert (await student_api.patch(url.format(served[ids["coding"]][0]), json={"marks": 10})).status_code == 403
    content_editor, _ = await signed_in("content_editor")
    assert (await content_editor.patch(url.format(served[ids["coding"]][0]), json={"marks": 10})).status_code == 403
    too_high = await evaluator.patch(url.format(served[ids["coding"]][0]), json={"marks": 10.5})
    assert too_high.status_code == 422
    graded = [("short_manual", 2, ""), ("descriptive", 3.5, "Good start"), ("coding", 7, "Works; no input validation")]
    version = 0
    for name, value, feedback in graded:
        response = await evaluator.patch(url.format(served[ids[name]][0]), json={"marks": value, "feedback": feedback, "expected_version": version})
        assert response.status_code == 200, response.text
        version = response.json()["evaluation_version"]
    assert response.json() == {"evaluation_version": 3, "obtained": 14.5, "evaluation_complete": True}
    stale = await evaluator.patch(url.format(served[ids["descriptive"]][0]), json={"marks": 4, "reason": "x", "expected_version": 1})
    assert stale.status_code == 409 and stale.json()["code"] == "EVALUATION_CONFLICT"
    no_reason = await evaluator.patch(url.format(served[ids["descriptive"]][0]), json={"marks": 4})
    assert no_reason.status_code == 422
    corrected = await evaluator.patch(url.format(served[ids["descriptive"]][0]), json={"marks": 4, "reason": "Re-checked rubric"})
    assert corrected.json()["obtained"] == 15
    # Auto-graded answers can be corrected too, within -negative .. full marks.
    assert (await evaluator.patch(url.format(served[ids["single"]][0]), json={"marks": -0.6, "reason": "x"})).status_code == 422

    history = sql(
        """SELECT action, version, reason, before_json, after_json, actor_id FROM assessment_evaluation_history
                     WHERE attempt_id = %s ORDER BY id""",
        (attempt_id,),
    )
    assert [h[0] for h in history] == ["question_graded"] * 3 + ["question_corrected"]
    assert history[-1][2] == "Re-checked rubric" and history[-1][3]["awarded_marks"] == 3.5 and history[-1][4]["awarded_marks"] == 4
    assert history[-1][4]["attempt_obtained"] == 15
    assert sql("SELECT count(*) FROM activity_logs WHERE action LIKE 'assessment.%%grade%%' AND entity_id = %s", (attempt_id,), fetch="one")[0] == 4

    review = (await manager.get(f"/api/v1/admin/attempts/{attempt_id}")).json()
    assert (review["attempt"]["obtained"], review["attempt"]["max"], review["attempt"]["percentage_text"], review["attempt"]["passed"]) == (
        15,
        24,
        "62.5000",
        True,
    )
    breakdown = {d["difficulty"]: d for d in review["difficulty_breakdown"]}
    assert (breakdown["easy"]["obtained"], breakdown["easy"]["max"]) == (2.5, 5)
    assert (breakdown["hard"]["obtained"], breakdown["hard"]["max"]) == (11, 15)
    coding = next(q for q in review["questions"] if q["type"] == "coding")
    assert coding["feedback"] == "Works; no input validation" and coding["rubric"] == "Correctness" and coding["grade_status"] == "manual"

    assert (await manager.post(f"/api/v1/admin/assessments/{assessment_id}/release-results")).status_code == 200
    await manager.post(f"/api/v1/admin/assessments/{assessment_id}/marks-visibility", json={"visible": True})
    assert (await student_api.get(f"/api/v1/student/attempts/{attempt_id}/result")).json() == {"visible": True, "obtained": 15, "max": 24}


async def test_negative_marks_per_difficulty_and_total_floor(manager, signed_in, frozen, sql):
    student_api, _ = await signed_in("student")
    bank = await create_bank(manager)
    await import_approved(manager, bank, mcq_rows(3, "easy") + mcq_rows(3, "hard"))
    assessment_id = await create_assessment(
        manager,
        [bank],
        frozen.now,
        counts={"easy": 2, "medium": 0, "hard": 1},
        marks={"scheme": "per_difficulty", "easy": 1, "medium": 2, "hard": 4},
        negative={"mode": "per_difficulty", "easy": 0.25, "medium": 0, "hard": 1},
    )
    await publish(manager, assessment_id)
    attempt = (await start(student_api, assessment_id, await code_of(manager, assessment_id))).json()
    attempt_id = attempt["attempt_id"]
    rows = sql(
        "SELECT question_id, difficulty, snapshot_json FROM assessment_attempt_questions WHERE attempt_id = %s ORDER BY position", (attempt_id,)
    )
    assert {r[1]: r[2]["negative_marks"] for r in rows} == {"easy": "0.25", "hard": "1.00"}
    # One easy wrong, one easy blank, hard wrong: 0 - 0.25 + 0 - 1 = -1.25 -> total floored at 0.
    easy = [r for r in rows if r[1] == "easy"]
    hard = next(r for r in rows if r[1] == "hard")
    for seq, (question_id, _level, snapshot) in enumerate([easy[0], hard], start=1):
        wrong = next(o["id"] for o in snapshot["options"] if o["id"] not in snapshot["correct_option_ids"])
        await student_api.put(
            f"/api/v1/student/attempts/{attempt_id}/answers/{question_id}", json={"response": {"option_id": wrong}, "client_seq": seq}
        )
    await student_api.post(f"/api/v1/student/attempts/{attempt_id}/submit")
    marks = sql(
        "SELECT sum(awarded_marks), (SELECT obtained_marks FROM assessment_attempts WHERE id = %s) "
        "FROM assessment_attempt_questions WHERE attempt_id = %s",
        (attempt_id, attempt_id),
        fetch="one",
    )
    assert marks == (Decimal("-1.25"), Decimal("0.00"))


async def test_negative_marks_cannot_exceed_question_marks(manager, frozen, signed_in):
    await signed_in("student")
    bank = await create_bank(manager)
    await import_approved(manager, bank, mcq_rows(3, "easy"))
    assessment_id = await create_assessment(
        manager, [bank], frozen.now, marks={"scheme": "equal", "equal": 1}, negative={"mode": "fixed", "fixed": 1.5}
    )
    report = (await manager.post(f"/api/v1/admin/assessments/{assessment_id}/pool-check")).json()
    assert report["ok"] is False and "Negative marks for easy questions (1.5) exceed their marks (1)." in report["issues"]
