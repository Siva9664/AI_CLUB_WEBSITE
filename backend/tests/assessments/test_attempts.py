"""Attempt runtime: eligibility, limits, pools, randomisation, autosave, expiry, submission and snapshots."""

import asyncio
import json
import secrets
import uuid
from collections import Counter
from datetime import timedelta
from itertools import combinations

import psycopg
import pytest
from assessment_helpers import code_of, create_assessment, create_bank, import_approved, mcq_rows, publish, start

from app.core.database import SessionFactory
from app.services.assessments import access_codes, attempts, clock, jobs


async def _setup(manager, frozen, counts=None, bank_rows=None, **overrides):
    bank = await create_bank(manager)
    await import_approved(manager, bank, bank_rows or (mcq_rows(12, "easy") + mcq_rows(12, "medium") + mcq_rows(12, "hard")))
    assessment_id = await create_assessment(manager, [bank], frozen.now, counts=counts or {"easy": 3, "medium": 2, "hard": 1}, **overrides)
    await publish(manager, assessment_id)
    return bank, assessment_id


async def _begin(manager, student_api, assessment_id):
    response = await start(student_api, assessment_id, await code_of(manager, assessment_id))
    assert response.status_code == 200, response.text
    return response.json()


def _key(sql, attempt_id, question_id):
    snapshot = sql(
        "SELECT snapshot_json FROM assessment_attempt_questions WHERE attempt_id = %s AND question_id = %s", (attempt_id, question_id), fetch="one"
    )[0]
    wrong = next(o["id"] for o in snapshot["options"] if o["id"] not in snapshot["correct_option_ids"])
    return snapshot["correct_option_ids"][0], wrong


# ------------------------------------------------------------- eligibility


async def test_ineligible_student_rejected_and_not_listed(manager, signed_in, frozen):
    eligible_api, _ = await signed_in("student", department="CSE")
    other_api, _ = await signed_in("student", department="AI&DS")
    _, assessment_id = await _setup(manager, frozen, eligibility={"departments": ["cse"]})
    assert [a["id"] for a in (await eligible_api.get("/api/v1/student/assessments")).json()["items"]] == [assessment_id]
    assert (await other_api.get("/api/v1/student/assessments")).json()["items"] == []
    assert (await other_api.get(f"/api/v1/student/assessments/{assessment_id}")).status_code == 404
    rejected = await start(other_api, assessment_id, await code_of(manager, assessment_id))
    assert rejected.status_code == 403 and rejected.json()["code"] == "NOT_ELIGIBLE"


async def test_eligibility_by_identifier_group_year_batch_section(manager, signed_in, frozen, sql):
    a_api, a = await signed_in("student", roll_number="21AD001", academic_year=3, batch="2023-2027", section="B")
    b_api, b = await signed_in("student", academic_year=2)
    c_api, c = await signed_in("student", academic_year=1, section="C")
    d_api, d = await signed_in("student", academic_year=4)
    group = await manager.post("/api/v1/admin/student-groups", json={"name": "Hackathon team", "identifiers": [c["member_id"]]})
    assert group.status_code == 201, group.text
    _, assessment_id = await _setup(
        manager, frozen, eligibility={"identifiers": ["21ad001"], "group_ids": [group.json()["id"]], "academic_years": [2], "batches": ["2024-2028"]}
    )
    roster = {row[0] for row in sql("SELECT student_id FROM assessment_assigned_students WHERE assessment_id = %s", (assessment_id,))}
    assert roster == {a["id"], b["id"], c["id"]}
    unknown = await manager.post("/api/v1/admin/assessments", json={"title": "x", "eligibility": {"identifiers": ["NOPE-1"]}, "bank_ids": []})
    unknown_id = unknown.json()["id"]
    check = (await manager.post(f"/api/v1/admin/assessments/{unknown_id}/pool-check")).json()
    assert any("NOPE-1" in issue for issue in check["issues"])


# ------------------------------------------------------------ attempt limits


async def test_second_attempt_rejected_resume_returns_same_attempt(manager, signed_in, frozen, sql):
    student_api, student = await signed_in("student")
    _, assessment_id = await _setup(manager, frozen)
    first = await _begin(manager, student_api, assessment_id)
    again = await _begin(manager, student_api, assessment_id)
    assert again["resumed"] is True and again["attempt_id"] == first["attempt_id"]
    await student_api.post(f"/api/v1/student/attempts/{first['attempt_id']}/submit")
    second = await start(student_api, assessment_id, await code_of(manager, assessment_id))
    assert second.status_code == 409 and second.json()["code"] == "ATTEMPT_LIMIT_REACHED"
    assert sql("SELECT count(*) FROM assessment_attempts WHERE student_id = %s", (student["id"],), fetch="one")[0] == 1


async def test_attempt_limit_configurable(manager, signed_in, frozen):
    student_api, _ = await signed_in("student")
    _, assessment_id = await _setup(manager, frozen, attempt_limit=2)
    for _ in range(2):
        attempt = await _begin(manager, student_api, assessment_id)
        assert attempt["resumed"] is False
        await student_api.post(f"/api/v1/student/attempts/{attempt['attempt_id']}/submit")
    third = await start(student_api, assessment_id, await code_of(manager, assessment_id))
    assert third.status_code == 409


async def test_database_forbids_two_active_attempts(manager, signed_in, frozen, db_url):
    student_api, student = await signed_in("student")
    _, assessment_id = await _setup(manager, frozen)
    await _begin(manager, student_api, assessment_id)
    with psycopg.connect(db_url, autocommit=True) as conn, pytest.raises(psycopg.errors.UniqueViolation):
        conn.execute(
            """INSERT INTO assessment_attempts (id, assessment_id, student_id, attempt_number, started_at, expires_at,
                          status, engine_version) VALUES (%s, %s, %s, 2, NOW(), NOW() + INTERVAL '1 hour', 'in_progress', 2)""",
            (str(uuid.uuid4()), assessment_id, student["id"]),
        )


async def test_concurrent_starts_create_one_attempt(manager, signed_in, frozen, sql):
    student_api, student = await signed_in("student")
    _, assessment_id = await _setup(manager, frozen)
    code = await code_of(manager, assessment_id)
    responses = await asyncio.gather(*[start(student_api, assessment_id, code) for _ in range(4)])
    assert all(r.status_code == 200 for r in responses), [r.text for r in responses]
    assert len({r.json()["attempt_id"] for r in responses}) == 1
    assert sql("SELECT count(*) FROM assessment_attempts WHERE student_id = %s", (student["id"],), fetch="one")[0] == 1


# ------------------------------------------------------------------ pools


@pytest.mark.parametrize("level", ["easy", "medium", "hard"])
async def test_insufficient_pool_rejected_per_difficulty(manager, signed_in, frozen, level):
    await signed_in("student")
    bank = await create_bank(manager)
    await import_approved(manager, bank, mcq_rows(5, "easy") + mcq_rows(5, "medium") + mcq_rows(5, "hard"))
    # Unapproved questions never count towards the pool.
    draft = await manager.post(
        f"/api/v1/admin/question-banks/{bank}/import/commit", files={"file": ("d.csv", _csv(mcq_rows(4, level, "Draft")), "text/csv")}, data={}
    )
    assert draft.status_code == 201
    counts = {"easy": 1, "medium": 1, "hard": 1, level: 6}
    assessment_id = await create_assessment(manager, [bank], frozen.now, counts=counts)
    check = (await manager.post(f"/api/v1/admin/assessments/{assessment_id}/pool-check")).json()
    assert check["ok"] is False
    assert check["issues"] == [f"Not enough approved {level} questions: requested 6, available 5."]
    blocked = await manager.post(f"/api/v1/admin/assessments/{assessment_id}/publish")
    assert blocked.status_code == 422 and blocked.json()["code"] == "PUBLISH_BLOCKED"
    assert f"Not enough approved {level} questions" in blocked.json()["error"]


def _csv(records):
    from assessment_helpers import csv_bytes

    return csv_bytes(records)


SUBSETS = [subset for size in (1, 2, 3) for subset in combinations(("easy", "medium", "hard"), size)]


@pytest.mark.parametrize("subset", [*SUBSETS, "unrestricted"], ids=lambda s: s if isinstance(s, str) else "+".join(s))
async def test_all_eight_difficulty_combinations_serve_exact_counts(manager, signed_in, frozen, sql, subset):
    student_api, _ = await signed_in("student")
    if subset == "unrestricted":
        overrides = {"difficulty_mode": "unrestricted", "total_count": 7}
        expected = None
    else:
        wanted = {"easy": 2, "medium": 3, "hard": 4}
        counts = {level: (wanted[level] if level in subset else 0) for level in wanted}
        overrides = {"counts": counts}
        expected = {level: n for level, n in counts.items() if n}
    bank = await create_bank(manager)
    await import_approved(manager, bank, mcq_rows(6, "easy") + mcq_rows(6, "medium") + mcq_rows(6, "hard"))
    assessment_id = await create_assessment(manager, [bank], frozen.now, **overrides)
    await publish(manager, assessment_id)
    attempt = await _begin(manager, student_api, assessment_id)
    served = Counter(row[0] for row in sql("SELECT difficulty FROM assessment_attempt_questions WHERE attempt_id = %s", (attempt["attempt_id"],)))
    if expected is None:
        assert sum(served.values()) == 7
    else:
        assert dict(served) == expected


async def test_no_duplicates_across_100_randomized_attempts_and_two_banks(manager, signed_in, frozen, sql):
    bank_a, bank_b = await create_bank(manager, "A"), await create_bank(manager, "B")
    await import_approved(manager, bank_a, mcq_rows(10, "easy", "A") + mcq_rows(10, "medium", "A") + mcq_rows(8, "hard", "A"))
    await import_approved(manager, bank_b, mcq_rows(10, "easy", "B") + mcq_rows(10, "medium", "B") + mcq_rows(8, "hard", "B"))
    students = []
    for n in range(100):
        student_id = str(uuid.uuid4())
        sql(
            """INSERT INTO users (id, member_id, name, password_hash, role, role_key, status, created_at, updated_at)
               VALUES (%s, %s, %s, 'x', 'student', 'student', 'active', NOW(), NOW())""",
            (student_id, f"RND-{n:03d}", f"R {n}"),
        )
        sql("INSERT INTO student_profiles (user_id, department, academic_year) VALUES (%s, 'AI&DS', 2)", (student_id,))
        students.append({"id": student_id})
    assessment_id = await create_assessment(
        manager, [bank_a, bank_b], frozen.now, counts={"easy": 10, "medium": 10, "hard": 10}, randomize_questions=True, randomize_options=True
    )
    await publish(manager, assessment_id)
    secret = sql("SELECT access_code_secret FROM assessments WHERE id = %s", (assessment_id,), fetch="one")[0]
    code = access_codes.current(secret, clock.now())["code"]
    for student in students:
        async with SessionFactory() as db:
            result = await attempts.start(db, assessment_id, student, code)
            assert result["resumed"] is False
    sets = sql("""SELECT attempt_id, array_agg(bank_question_id), array_agg(difficulty), array_agg(position ORDER BY position)
                  FROM assessment_attempt_questions GROUP BY attempt_id""")
    assert len(sets) == 100
    distinct_sets = set()
    for _attempt, questions, levels, positions in sets:
        assert len(questions) == 30 and len(set(questions)) == 30
        assert Counter(levels) == {"easy": 10, "medium": 10, "hard": 10}
        assert positions == list(range(30))
        distinct_sets.add(frozenset(questions))
    assert len(distinct_sets) > 90  # independent random draws
    banks_used = {row[0] for row in sql("SELECT DISTINCT snapshot_json->>'bank_id' FROM assessment_attempt_questions")}
    assert banks_used == {bank_a, bank_b}


async def test_fixed_mode_same_set_with_shuffled_options_and_consistent_keys(manager, signed_in, frozen, sql):
    one_api, _ = await signed_in("student")
    two_api, _ = await signed_in("student")
    _, assessment_id = await _setup(
        manager, frozen, selection_mode="fixed", randomize_options=True, randomize_questions=True, counts={"easy": 6, "medium": 6, "hard": 6}
    )
    first = await _begin(manager, one_api, assessment_id)
    second = await _begin(manager, two_api, assessment_id)
    assert {q["id"] for q in first["questions"]} == {q["id"] for q in second["questions"]}
    rows = sql("""SELECT aq.attempt_id, aq.question_id, aq.snapshot_json FROM assessment_attempt_questions aq""")
    orders = {}
    for _attempt_id, question_id, snapshot in rows:
        assert set(snapshot["correct_option_ids"]) <= {o["id"] for o in snapshot["options"]}
        orders.setdefault(question_id, set()).add(tuple(o["id"] for o in snapshot["options"]))
        source = sql("SELECT content_json FROM assessment_questions WHERE id = %s", (question_id,), fetch="one")[0]
        assert snapshot["correct_option_ids"] == source["correct_option_ids"]
    assert any(len(variants) > 1 for variants in orders.values())  # 18 questions x 4 options: shuffled somewhere


# ---------------------------------------------------------------- deadlines


async def test_deadline_is_min_of_duration_and_closing_time(manager, signed_in, frozen):
    student_api, _ = await signed_in("student")
    now = frozen.now
    _, assessment_id = await _setup(
        manager, frozen, duration_minutes=30, opens_at=(now - timedelta(minutes=5)).isoformat(), closes_at=(now + timedelta(minutes=10)).isoformat()
    )
    detail = (await student_api.get(f"/api/v1/student/assessments/{assessment_id}")).json()
    assert detail["deadline_if_started_now"] == (now + timedelta(minutes=10)).isoformat()
    attempt = await _begin(manager, student_api, assessment_id)
    assert attempt["attempt"]["deadline"] == (now + timedelta(minutes=10)).isoformat()
    assert attempt["server_now"] == now.isoformat()


async def test_not_open_yet_and_closed(manager, signed_in, frozen):
    student_api, _ = await signed_in("student")
    now = frozen.now
    _, assessment_id = await _setup(
        manager, frozen, opens_at=(now + timedelta(minutes=5)).isoformat(), closes_at=(now + timedelta(minutes=50)).isoformat()
    )
    early = await start(student_api, assessment_id, await code_of(manager, assessment_id))
    assert early.status_code == 409 and early.json()["code"] == "NOT_OPEN"
    frozen.advance(3600)
    assert (await manager.get(f"/api/v1/admin/assessments/{assessment_id}/access-code")).status_code == 200
    late = await start(student_api, assessment_id, await code_of(manager, assessment_id))
    assert late.status_code == 409


async def test_autosave_after_deadline_rejected_and_saved_answers_graded(manager, signed_in, frozen, sql):
    student_api, _ = await signed_in("student")
    _, assessment_id = await _setup(manager, frozen, duration_minutes=10, counts={"easy": 2, "medium": 0, "hard": 0})
    attempt = await _begin(manager, student_api, assessment_id)
    attempt_id = attempt["attempt_id"]
    q1, q2 = (q["id"] for q in attempt["questions"])
    right, _ = _key(sql, attempt_id, q1)
    saved = await student_api.put(f"/api/v1/student/attempts/{attempt_id}/answers/{q1}", json={"response": {"option_id": right}, "client_seq": 1})
    assert saved.status_code == 200 and saved.json()["seq"] == 1 and saved.json()["saved_at"]
    frozen.advance(10 * 60)  # exactly at the deadline
    right2, _ = _key(sql, attempt_id, q2)
    late = await student_api.put(f"/api/v1/student/attempts/{attempt_id}/answers/{q2}", json={"response": {"option_id": right2}, "client_seq": 2})
    assert late.status_code == 409 and late.json()["code"] == "DEADLINE_PASSED"
    status, reason, obtained, submitted_at, expires_at = sql(
        "SELECT status, submission_reason, obtained_marks, submitted_at, expires_at FROM assessment_attempts WHERE id = %s",
        (attempt_id,),
        fetch="one",
    )
    assert (status, reason, obtained) == ("submitted", "expired", 1) and submitted_at == expires_at
    assert sql("SELECT count(*) FROM assessment_answers WHERE attempt_id = %s", (attempt_id,), fetch="one")[0] == 1
    after = await student_api.put(f"/api/v1/student/attempts/{attempt_id}/answers/{q2}", json={"response": {"option_id": right2}, "client_seq": 3})
    assert after.status_code == 409 and after.json()["code"] == "ATTEMPT_SUBMITTED"


async def test_expiry_job_finalizes_with_saved_answers(manager, signed_in, frozen, sql):
    student_api, _ = await signed_in("student")
    _, assessment_id = await _setup(manager, frozen, duration_minutes=5, counts={"easy": 3, "medium": 0, "hard": 0})
    attempt = await _begin(manager, student_api, assessment_id)
    attempt_id = attempt["attempt_id"]
    questions = [q["id"] for q in attempt["questions"]]
    right0, _ = _key(sql, attempt_id, questions[0])
    _, wrong1 = _key(sql, attempt_id, questions[1])
    for seq, (question_id, option) in enumerate([(questions[0], right0), (questions[1], wrong1)], start=1):
        await student_api.put(
            f"/api/v1/student/attempts/{attempt_id}/answers/{question_id}", json={"response": {"option_id": option}, "client_seq": seq}
        )
    async with SessionFactory() as db:
        assert await jobs.expire_attempts(db) == {"finalized": 0}  # not due yet
    frozen.advance(5 * 60 + 1)
    async with SessionFactory() as db:
        assert await jobs.expire_attempts(db) == {"finalized": 1}
        await db.commit()
    status, reason, obtained, maximum, completed = sql(
        """SELECT status, submission_reason, obtained_marks, max_marks, evaluation_completed_at IS NOT NULL
           FROM assessment_attempts WHERE id = %s""",
        (attempt_id,),
        fetch="one",
    )
    assert (status, reason, obtained, maximum, completed) == ("submitted", "expired", 1, 3, True)
    graded = dict(sql("SELECT question_id, is_correct FROM assessment_attempt_questions WHERE attempt_id = %s", (attempt_id,)))
    assert graded == {questions[0]: True, questions[1]: False, questions[2]: False}
    monitor = (await manager.get(f"/api/v1/admin/assessments/{assessment_id}/monitor")).json()
    assert monitor["summary"]["expired"] == 1 and monitor["students"][0]["answered"] == 2


async def test_lazy_finalization_on_access(manager, signed_in, frozen, sql):
    student_api, _ = await signed_in("student")
    _, assessment_id = await _setup(manager, frozen, duration_minutes=5)
    attempt = await _begin(manager, student_api, assessment_id)
    frozen.advance(301)
    view = (await student_api.get(f"/api/v1/student/attempts/{attempt['attempt_id']}")).json()
    assert view["attempt"]["status"] == "submitted" and view["attempt"]["submission_reason"] == "expired"


# --------------------------------------------------------------- submitting


async def test_concurrent_duplicate_submits_produce_one_final_result(manager, signed_in, frozen, sql):
    student_api, _ = await signed_in("student")
    _, assessment_id = await _setup(manager, frozen)
    attempt = await _begin(manager, student_api, assessment_id)
    attempt_id = attempt["attempt_id"]
    question = attempt["questions"][0]
    right, _ = _key(sql, attempt_id, question["id"])
    await student_api.put(f"/api/v1/student/attempts/{attempt_id}/answers/{question['id']}", json={"response": {"option_id": right}, "client_seq": 1})
    responses = await asyncio.gather(
        *[student_api.post(f"/api/v1/student/attempts/{attempt_id}/submit", headers={"Idempotency-Key": f"k-{n % 2}"}) for n in range(6)]
    )
    assert all(r.status_code == 200 for r in responses), [r.text for r in responses]
    bodies = [r.json() for r in responses]
    assert all(body == bodies[0] for body in bodies) and bodies[0]["status"] == "submitted"
    assert (
        sql("SELECT count(*) FROM activity_logs WHERE action = 'assessment.attempt_submitted' AND entity_id = %s", (attempt_id,), fetch="one")[0] == 1
    )
    obtained, history = sql(
        """SELECT obtained_marks, (SELECT count(*) FROM assessment_evaluation_history WHERE attempt_id = t.id)
                               FROM assessment_attempts t WHERE id = %s""",
        (attempt_id,),
        fetch="one",
    )
    assert obtained == 1 and history == 0
    again = await student_api.post(f"/api/v1/student/attempts/{attempt_id}/submit")
    assert again.json() == bodies[0]


async def test_stale_client_seq_ignored_and_retry_acknowledged(manager, signed_in, frozen, sql):
    student_api, _ = await signed_in("student")
    _, assessment_id = await _setup(manager, frozen)
    attempt = await _begin(manager, student_api, assessment_id)
    attempt_id, question = attempt["attempt_id"], attempt["questions"][0]
    url = f"/api/v1/student/attempts/{attempt_id}/answers/{question['id']}"
    newer = await student_api.put(url, json={"response": {"option_id": question["options"][1]["id"]}, "client_seq": 5, "flagged": True})
    assert newer.json()["saved"] is True and newer.json()["seq"] == 1
    stale = await student_api.put(url, json={"response": {"option_id": question["options"][2]["id"]}, "client_seq": 3})
    assert stale.status_code == 200 and stale.json()["stale"] is True and stale.json()["saved"] is False
    retry = await student_api.put(url, json={"response": {"option_id": question["options"][1]["id"]}, "client_seq": 5})
    assert retry.json() == {**newer.json(), "saved": True, "stale": False}
    stored = sql(
        "SELECT response, client_seq, server_seq, flagged_for_review FROM assessment_answers WHERE attempt_id = %s", (attempt_id,), fetch="one"
    )
    assert stored == ({"option_id": question["options"][1]["id"]}, 5, 1, 1)
    # Concurrent saves: the highest client_seq always wins, server seq strictly increases.
    other = attempt["questions"][1]
    other_url = f"/api/v1/student/attempts/{attempt_id}/answers/{other['id']}"
    results = await asyncio.gather(
        *[student_api.put(other_url, json={"response": {"option_id": other["options"][n % 4]["id"]}, "client_seq": 10 + n}) for n in range(8)]
    )
    assert all(r.status_code == 200 for r in results)
    final = sql(
        "SELECT response, client_seq FROM assessment_answers WHERE attempt_id = %s AND question_id = %s", (attempt_id, other["id"]), fetch="one"
    )
    assert final == ({"option_id": other["options"][7 % 4]["id"]}, 17)
    view = (await student_api.get(f"/api/v1/student/attempts/{attempt_id}")).json()
    assert view["answers"][question["id"]]["flagged"] is True


async def test_invalid_responses_rejected(manager, signed_in, frozen):
    student_api, _ = await signed_in("student")
    _, assessment_id = await _setup(manager, frozen)
    attempt = await _begin(manager, student_api, assessment_id)
    url = f"/api/v1/student/attempts/{attempt['attempt_id']}/answers/{attempt['questions'][0]['id']}"
    bad = await student_api.put(url, json={"response": {"option_id": "not-an-option"}, "client_seq": 1})
    assert bad.status_code == 422 and bad.json()["code"] == "INVALID_RESPONSE"
    assert (await student_api.put(url, json={"response": {"text": "x"}, "client_seq": 1})).status_code == 422
    missing = await student_api.put(f"/api/v1/student/attempts/{attempt['attempt_id']}/answers/nope", json={"response": None, "client_seq": 1})
    assert missing.status_code == 404
    other_api, _ = await signed_in("student")
    assert (await other_api.get(f"/api/v1/student/attempts/{attempt['attempt_id']}")).status_code == 404
    assert (await other_api.put(url, json={"response": None, "client_seq": 1})).status_code == 404


# ----------------------------------------------------------------- snapshots


async def test_snapshot_unchanged_after_bank_edit(manager, signed_in, frozen, sql, db_url):
    student_api, _ = await signed_in("student")
    bank, assessment_id = await _setup(
        manager, frozen, selection_mode="fixed", counts={"easy": 1, "medium": 0, "hard": 0}, bank_rows=mcq_rows(1, "easy")
    )
    attempt = await _begin(manager, student_api, assessment_id)
    attempt_id = attempt["attempt_id"]
    before, version_id, bank_question_id = sql(
        """SELECT snapshot_json, version_id, bank_question_id
                                                  FROM assessment_attempt_questions WHERE attempt_id = %s""",
        (attempt_id,),
        fetch="one",
    )
    edited = await manager.put(
        f"/api/v1/admin/question-banks/{bank}/questions/{bank_question_id}",
        json={"type": "mcq_single", "difficulty": "easy", "prompt": "Completely rewritten?", "options": ["w", "x", "y", "z"], "correct_options": [3]},
    )
    assert edited.status_code == 200 and edited.json()["version"] == 2 and edited.json()["status"] == "draft"
    after = sql("SELECT snapshot_json FROM assessment_attempt_questions WHERE attempt_id = %s", (attempt_id,), fetch="one")[0]
    assert after == before and after["prompt"] != "Completely rewritten?"
    versions = sql("SELECT id, version, snapshot FROM assessment_question_versions WHERE question_id = %s ORDER BY version", (bank_question_id,))
    assert [v[1] for v in versions] == [1, 2] and versions[0][0] == version_id
    assert versions[0][2]["prompt"] == before["prompt"]
    view = (await student_api.get(f"/api/v1/student/attempts/{attempt_id}")).json()
    assert view["questions"][0]["prompt"] == before["prompt"]
    with psycopg.connect(db_url, autocommit=True) as conn:
        with pytest.raises(psycopg.errors.IntegrityConstraintViolation):
            conn.execute("UPDATE assessment_attempt_questions SET snapshot_json = '{}'::jsonb WHERE attempt_id = %s", (attempt_id,))
        with pytest.raises(psycopg.errors.IntegrityConstraintViolation):
            conn.execute("UPDATE assessment_question_versions SET snapshot = '{}'::jsonb WHERE id = %s", (version_id,))
    # A new student also gets the frozen (published) version, not the edited draft.
    other_api, _ = await signed_in("student")
    await manager.put(f"/api/v1/admin/assessments/{assessment_id}/eligibility", json={"all_students": True})
    other = await _begin(manager, other_api, assessment_id)
    assert other["questions"][0]["prompt"] == before["prompt"]


async def test_student_payload_never_contains_keys_for_any_type(manager, signed_in, frozen):
    student_api, _ = await signed_in("student")
    bank = await create_bank(manager)
    questions = [
        {
            "type": "mcq_multi",
            "difficulty": "easy",
            "prompt": "Pick primes",
            "options": ["2", "3", "4", "6"],
            "correct_options": [0, 1],
            "explanation": "SECRET-EXPLANATION",
        },
        {"type": "true_false", "difficulty": "easy", "prompt": "Sky is blue", "correct_options": [0], "explanation": "SECRET-EXPLANATION"},
        {"type": "short_answer", "difficulty": "easy", "prompt": "Capital of France", "accepted_answers": ["SECRET-PARIS"]},
        {"type": "descriptive", "difficulty": "easy", "prompt": "Explain overfitting", "rubric": "SECRET-RUBRIC"},
        {
            "type": "coding",
            "difficulty": "easy",
            "prompt": "Reverse a string",
            "rubric": "SECRET-RUBRIC",
            "coding": {"input_format": "s", "output_format": "reversed", "constraints": "|s| <= 100", "samples": [{"input": "abc", "output": "cba"}]},
        },
    ]
    ids = []
    for body in questions:
        created = await manager.post(f"/api/v1/admin/question-banks/{bank}/questions?submit=true", json=body)
        assert created.status_code == 201, created.text
        ids.append(created.json()["id"])
    await manager.post(f"/api/v1/admin/question-banks/{bank}/questions/bulk", json={"action": "approve", "question_ids": ids})
    assessment_id = await create_assessment(manager, [bank], frozen.now, counts={"easy": 5, "medium": 0, "hard": 0})
    await publish(manager, assessment_id)
    attempt = await _begin(manager, student_api, assessment_id)
    text = json.dumps(attempt)
    for secret in ("SECRET-EXPLANATION", "SECRET-PARIS", "SECRET-RUBRIC", "correct_option_ids", "accepted_answers", "rubric", "explanation", "marks"):
        assert secret not in text
    coding = next(q for q in attempt["questions"] if q["type"] == "coding")
    assert coding["coding"]["samples"] == [{"input": "abc", "output": "cba"}]


# ----------------------------------------------------------- integrity events


async def test_integrity_events_logged_rate_limited_and_never_submit(manager, signed_in, frozen, sql, monkeypatch):
    monkeypatch.setattr(attempts, "EVENT_LIMIT", 5)
    student_api, _ = await signed_in("student")
    _, assessment_id = await _setup(manager, frozen)
    attempt = await _begin(manager, student_api, assessment_id)
    url = f"/api/v1/student/attempts/{attempt['attempt_id']}/events"
    recorded = await student_api.post(
        url, json={"events": [{"type": "tab_switch"}, {"type": "fullscreen_exit"}, {"type": "tab_switch", "detail": {"hidden_ms": 1200}}]}
    )
    assert recorded.json() == {"recorded": 3, "attempt_status": "in_progress"}
    assert (await student_api.post(url, json={"events": [{"type": "launch_missiles"}]})).status_code == 422
    for _ in range(4):
        assert (await student_api.post(url, json={"events": [{"type": "visibility_hidden"}]})).status_code == 200
    limited = await student_api.post(url, json={"events": [{"type": "visibility_hidden"}]})
    assert limited.status_code == 429
    assert sql("SELECT status FROM assessment_attempts WHERE id = %s", (attempt["attempt_id"],), fetch="one")[0] == "in_progress"
    monitor = (await manager.get(f"/api/v1/admin/assessments/{assessment_id}/monitor")).json()
    row = monitor["students"][0]
    assert row["status"] == "in_progress" and row["event_counts"] == {"tab_switch": 2, "fullscreen_exit": 1, "visibility_hidden": 4}
    assert row["time_remaining_seconds"] == 30 * 60


async def test_live_monitoring_statuses(manager, signed_in, frozen):
    idle_api, idle = await signed_in("student", name="A idle")
    active_api, _ = await signed_in("student", name="B active")
    done_api, _ = await signed_in("student", name="C done")
    _, assessment_id = await _setup(manager, frozen)
    active = await _begin(manager, active_api, assessment_id)
    done = await _begin(manager, done_api, assessment_id)
    question = active["questions"][0]
    await active_api.put(
        f"/api/v1/student/attempts/{active['attempt_id']}/answers/{question['id']}",
        json={"response": {"option_id": question["options"][0]["id"]}, "client_seq": 1},
    )
    await done_api.post(f"/api/v1/student/attempts/{done['attempt_id']}/submit")
    frozen.advance(60)
    monitor = (await manager.get(f"/api/v1/admin/assessments/{assessment_id}/monitor")).json()
    statuses = {row["student"]["name"]: (row["status"], row["answered"]) for row in monitor["students"]}
    assert statuses == {"A idle": ("not_started", 0), "B active": ("in_progress", 1), "C done": ("submitted", 0)}
    assert monitor["summary"] == {"not_started": 1, "in_progress": 1, "submitted": 1, "expired": 0, "eligible": 3, "started": 2, "active": 1}
    by_name = {row["student"]["name"]: row for row in monitor["students"]}
    assert by_name["B active"]["time_remaining_seconds"] == 29 * 60 and by_name["B active"]["last_save_at"]
    assert idle["id"] in {row["student"]["id"] for row in monitor["students"]}
    secret_check = await active_api.get(f"/api/v1/admin/assessments/{assessment_id}/monitor")
    assert secret_check.status_code == 403


async def test_close_finalizes_in_progress_attempts(manager, signed_in, frozen, sql):
    student_api, _ = await signed_in("student")
    _, assessment_id = await _setup(manager, frozen)
    attempt = await _begin(manager, student_api, assessment_id)
    closed = await manager.post(f"/api/v1/admin/assessments/{assessment_id}/close")
    assert closed.status_code == 200 and closed.json()["finalized_attempts"] == 1
    assert sql("SELECT status, submission_reason FROM assessment_attempts WHERE id = %s", (attempt["attempt_id"],), fetch="one") == (
        "submitted",
        "closed_by_admin",
    )
    assert (await start(student_api, assessment_id, secrets.token_hex(3))).status_code in (404, 409)


async def test_monitor_counts_autosave_time_and_recent_events(manager, signed_in, frozen):
    idle_api, _ = await signed_in("student", name="A idle")
    busy_api, _ = await signed_in("student", name="B busy")
    late_api, _ = await signed_in("student", name="C late")
    _, assessment_id = await _setup(manager, frozen, duration_minutes=10)
    busy = await _begin(manager, busy_api, assessment_id)
    late = await _begin(manager, late_api, assessment_id)
    frozen.advance(30)
    question = busy["questions"][0]
    saved = await busy_api.put(
        f"/api/v1/student/attempts/{busy['attempt_id']}/answers/{question['id']}",
        json={"response": {"option_id": question["options"][0]["id"]}, "client_seq": 1},
    )
    acknowledged_at = saved.json()["saved_at"]
    for kind in ("tab_switch", "fullscreen_exit", "copy", "paste", "window_blur", "window_focus", "tab_switch"):
        frozen.advance(1)
        posted = await busy_api.post(f"/api/v1/student/attempts/{busy['attempt_id']}/events", json={"events": [{"type": kind}]})
        assert posted.status_code == 200, posted.text
    stale = await busy_api.put(
        f"/api/v1/student/attempts/{busy['attempt_id']}/answers/{question['id']}",
        json={"response": {"option_id": question["options"][1]["id"]}, "client_seq": 1},
    )
    assert stale.json()["saved"] is True and stale.json()["saved_at"] == acknowledged_at
    frozen.advance(11 * 60)
    monitor = (await manager.get(f"/api/v1/admin/assessments/{assessment_id}/monitor")).json()
    assert monitor["summary"] == {"not_started": 1, "in_progress": 0, "submitted": 0, "expired": 2, "eligible": 3, "started": 2, "active": 0}
    by_name = {row["student"]["name"]: row for row in monitor["students"]}
    assert by_name["A idle"]["status"] == "not_started" and by_name["A idle"]["recent_events"] == []
    assert by_name["A idle"]["last_autosave_at"] is None
    assert by_name["B busy"]["status"] == "expired" and by_name["B busy"]["last_autosave_at"] == acknowledged_at
    recent = by_name["B busy"]["recent_events"]
    assert [event["type"] for event in recent] == ["tab_switch", "window_focus", "window_blur", "paste", "copy"]
    assert recent[0]["at"] > recent[-1]["at"] and by_name["B busy"]["event_total"] == 7
    assert by_name["C late"]["status"] == "expired" and by_name["C late"]["last_autosave_at"] is None and late["attempt_id"]
    assert by_name["C late"]["recent_events"] == []


async def test_autosaves_racing_a_submit_are_either_graded_or_refused(manager, signed_in, frozen, sql):
    """Answers sent at the same moment as Submit: each one is either acknowledged and then counted in the final
    result, or refused with ATTEMPT_SUBMITTED. Never acknowledged and lost, never a second result. Submit is sent
    a little later in each round, so the rounds cover "all refused", "some saved" and "all saved"."""
    delays = (0, 0.005, 0.01, 0.015, 0.02, 0.025, 0.03, 0.04, 0.08, 0.3)
    student_api, _ = await signed_in("student")
    _, assessment_id = await _setup(manager, frozen, attempt_limit=len(delays))
    seen = Counter()

    async def submit_after(attempt_id: str, delay: float, key: str):
        await asyncio.sleep(delay)
        return await student_api.post(f"/api/v1/student/attempts/{attempt_id}/submit", headers={"Idempotency-Key": key})

    for round_number, delay in enumerate(delays):
        attempt = await _begin(manager, student_api, assessment_id)
        attempt_id = attempt["attempt_id"]
        questions = attempt["questions"]
        keys = {question["id"]: _key(sql, attempt_id, question["id"])[0] for question in questions}
        saves = [
            student_api.put(
                f"/api/v1/student/attempts/{attempt_id}/answers/{question['id']}",
                json={"response": {"option_id": keys[question["id"]]}, "client_seq": 1},
            )
            for question in questions
        ]
        submitted, *answers = await asyncio.gather(submit_after(attempt_id, delay, f"race-{round_number}"), *saves)
        assert submitted.status_code == 200 and submitted.json()["status"] == "submitted", submitted.text
        acknowledged = set()
        for question, response in zip(questions, answers, strict=True):
            if response.status_code == 200:
                assert response.json()["saved"] is True
                acknowledged.add(question["id"])
            else:
                assert response.status_code == 409 and response.json()["code"] == "ATTEMPT_SUBMITTED", response.text
        seen["saved"] += len(acknowledged)
        seen["refused"] += len(questions) - len(acknowledged)
        graded = sql("SELECT question_id, is_correct, assigned_points FROM assessment_attempt_questions WHERE attempt_id = %s", (attempt_id,))
        assert {row[0] for row in graded if row[1]} == acknowledged  # every acknowledged answer graded, nothing refused counted
        expected = sum(row[2] for row in graded if row[0] in acknowledged)
        obtained, status, results = sql(
            """SELECT obtained_marks, status, (SELECT count(*) FROM activity_logs WHERE action = 'assessment.attempt_submitted'
                 AND entity_id = t.id) FROM assessment_attempts t WHERE id = %s""",
            (attempt_id,),
            fetch="one",
        )
        assert (obtained, status, results) == (expected, "submitted", 1)
    assert seen["saved"] and seen["refused"], seen  # both outcomes really happened
