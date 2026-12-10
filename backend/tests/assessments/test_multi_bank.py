"""Per-bank allocation: several question banks per assessment, each contributing an exact number of questions."""

import asyncio
from collections import Counter
from datetime import timedelta

import pytest
from assessment_helpers import code_of, create_assessment, create_bank, import_approved, mcq_rows, publish, start

from app.services.assessments.wizard import SHARED_SHORTAGE


async def _bank(manager, title, easy=0, medium=0, hard=0, prefix=None):
    bank = await create_bank(manager, title)
    tag = prefix or title
    await import_approved(manager, bank, mcq_rows(easy, "easy", tag) + mcq_rows(medium, "medium", tag) + mcq_rows(hard, "hard", tag))
    return bank


def _alloc(bank_id, easy=0, medium=0, hard=0, total=None):
    if total is not None:
        return {"bank_id": bank_id, "difficulty_mode": "unrestricted", "total_count": total}
    return {"bank_id": bank_id, "difficulty_mode": "per_difficulty", "counts": {"easy": easy, "medium": medium, "hard": hard}}


async def _per_bank(manager, now, banks, **overrides):
    return await create_assessment(manager, [], now, bank_allocation="per_bank", banks=banks, **overrides)


def _served_banks(sql, attempt_id):
    found = sql(
        "SELECT snapshot_json->>'bank_id', snapshot_json->>'difficulty', bank_question_id FROM assessment_attempt_questions WHERE attempt_id = %s",
        (attempt_id,),
    )
    return found


async def _begin(manager, student_api, assessment_id):
    response = await start(student_api, assessment_id, await code_of(manager, assessment_id))
    assert response.status_code == 200, response.text
    return response.json()


async def test_twenty_plus_ten_serves_exactly_thirty_with_the_bank_split(manager, signed_in, frozen, sql):
    student_api, _ = await signed_in("student")
    python = await _bank(manager, "Python Programming", easy=15, medium=10, hard=10)
    database = await _bank(manager, "Database Management", easy=8, medium=6, hard=6)
    assessment_id = await _per_bank(
        manager,
        frozen.now,
        [_alloc(python, easy=10, medium=5, hard=5), _alloc(database, easy=5, medium=3, hard=2)],
        marks={"scheme": "per_difficulty", "easy": 1, "medium": 2, "hard": 3},
        randomize_questions=True,
    )
    view = (await manager.get(f"/api/v1/admin/assessments/{assessment_id}")).json()
    config = view["config"]
    assert config["bank_allocation"] == "per_bank" and config["bank_ids"] == [python, database]
    assert config["counts"] == {"easy": 15, "medium": 8, "hard": 7} and view["max_marks"] == 52
    report = (await manager.post(f"/api/v1/admin/assessments/{assessment_id}/pool-check")).json()
    assert report["ok"], report
    assert report["questions_per_attempt"] == 30 and report["max_marks"] == 52
    assert [(bank["title"], bank["requested"]) for bank in report["banks"]] == [
        ("Python Programming", {"easy": 10, "medium": 5, "hard": 5}),
        ("Database Management", {"easy": 5, "medium": 3, "hard": 2}),
    ]
    published = await publish(manager, assessment_id)
    assert published["max_marks"] == 52
    attempt = await _begin(manager, student_api, assessment_id)
    served = _served_banks(sql, attempt["attempt_id"])
    assert len(served) == 30 and len({row[2] for row in served}) == 30
    split = Counter((row[0], row[1]) for row in served)
    assert split == {
        (python, "easy"): 10,
        (python, "medium"): 5,
        (python, "hard"): 5,
        (database, "easy"): 5,
        (database, "medium"): 3,
        (database, "hard"): 2,
    }
    body = (await student_api.get(f"/api/v1/student/attempts/{attempt['attempt_id']}")).json()
    assert len(body["questions"]) == 30
    assert float(sql("SELECT max_marks FROM assessments WHERE id = %s", (assessment_id,), fetch="one")[0]) == 52

    # Resuming (refresh, reconnect) returns the same attempt and the same questions in the same order.
    again = await _begin(manager, student_api, assessment_id)
    assert again["attempt_id"] == attempt["attempt_id"] and again["resumed"] is True
    resumed = (await student_api.get(f"/api/v1/student/attempts/{attempt['attempt_id']}")).json()
    assert [q["id"] for q in resumed["questions"]] == [q["id"] for q in body["questions"]]


async def test_three_banks_mixing_exact_and_any_difficulty(manager, signed_in, frozen, sql):
    student_api, _ = await signed_in("student")
    first = await _bank(manager, "Bank A", easy=5, medium=5)
    second = await _bank(manager, "Bank B", easy=3, hard=4)
    third = await _bank(manager, "Bank C", medium=6)
    assessment_id = await _per_bank(
        manager,
        frozen.now,
        [_alloc(first, easy=2, medium=1), _alloc(second, total=4), _alloc(third, medium=3)],
        marks={"scheme": "equal", "equal": 2},
    )
    view = (await manager.get(f"/api/v1/admin/assessments/{assessment_id}")).json()
    assert view["config"]["difficulty_mode"] == "unrestricted" and view["config"]["total_count"] == 10 and view["max_marks"] == 20
    await publish(manager, assessment_id)
    attempt = await _begin(manager, student_api, assessment_id)
    served = _served_banks(sql, attempt["attempt_id"])
    assert Counter(row[0] for row in served) == {first: 3, second: 4, third: 3}
    assert Counter(row[1] for row in served if row[0] == first) == {"easy": 2, "medium": 1}


async def test_single_bank_and_pooled_assessments_keep_working(manager, signed_in, frozen, sql):
    student_api, _ = await signed_in("student")
    second_student, _ = await signed_in("student")
    one_bank = await _bank(manager, "Only", easy=4, medium=4)
    single = await _per_bank(manager, frozen.now, [_alloc(one_bank, easy=2, medium=2)])
    await publish(manager, single)
    served = _served_banks(sql, (await _begin(manager, student_api, single))["attempt_id"])
    assert Counter(row[1] for row in served) == {"easy": 2, "medium": 2}

    other = await _bank(manager, "Other", easy=4)
    pooled = await create_assessment(manager, [one_bank, other], frozen.now, counts={"easy": 3})
    view = (await manager.get(f"/api/v1/admin/assessments/{pooled}")).json()
    assert view["config"]["bank_allocation"] == "pooled" and view["config"]["banks"] == []
    await publish(manager, pooled)
    assert len(_served_banks(sql, (await _begin(manager, second_student, pooled))["attempt_id"])) == 3


@pytest.mark.parametrize(
    "banks, fragment",
    [
        (lambda a, b: [_alloc(a, easy=1), _alloc(a, easy=1)], "only once"),
        (lambda a, b: [_alloc(a, easy=0)], "at least one question"),
        (lambda a, b: [_alloc(a, easy=-2)], "greater than or equal to 0"),
        (lambda a, b: [{"bank_id": a, "counts": {"easy": 2.5}}], "valid integer"),
        (lambda a, b: [{"bank_id": a, "counts": {"easy": "many"}}], "valid integer"),
        (lambda a, b: [_alloc(a, total=0)], "at least one question"),
        (lambda a, b: [_alloc(a, easy=150), _alloc(b, easy=60)], "at most 200"),
        (lambda a, b: [_alloc("no-such-bank", easy=1)], "Unknown question bank"),
        (lambda a, b: [{"bank_id": a, "counts": {"easy": 1}, "extra": 1}], "Extra inputs"),
    ],
)
async def test_invalid_allocations_rejected(manager, frozen, banks, fragment):
    first = await create_bank(manager, "First")
    second = await create_bank(manager, "Second")
    response = await manager.post("/api/v1/admin/assessments", json={"title": "Bad", "bank_allocation": "per_bank", "banks": banks(first, second)})
    assert response.status_code == 422, response.text
    assert fragment in response.text


async def test_shortages_are_reported_per_bank_and_block_publication(manager, frozen, signed_in):
    await signed_in("student")
    first = await _bank(manager, "Python", easy=20)
    second = await _bank(manager, "Databases", easy=5, hard=1)
    assessment_id = await _per_bank(manager, frozen.now, [_alloc(first, easy=20), _alloc(second, easy=5, hard=2)])
    report = (await manager.post(f"/api/v1/admin/assessments/{assessment_id}/pool-check")).json()
    assert report["ok"] is False
    assert report["issues"] == ["Databases: Not enough approved hard questions: requested 2, available 1."]
    blocked = await manager.post(f"/api/v1/admin/assessments/{assessment_id}/publish")
    assert blocked.status_code == 422 and blocked.json()["code"] == "PUBLISH_BLOCKED"
    # Questions in another bank never make up for the shortage.
    assert (await manager.get(f"/api/v1/admin/assessments/{assessment_id}")).json()["status"] == "draft"


async def test_unapproved_and_archived_banks_do_not_count(manager, frozen, signed_in):
    await signed_in("student")
    approved = await _bank(manager, "Approved", easy=3)
    pending = await create_bank(manager, "Pending")
    response = await manager.post(
        f"/api/v1/admin/question-banks/{pending}/import/commit",
        files={"file": ("q.csv", __import__("assessment_helpers").csv_bytes(mcq_rows(5, "easy", "Pending")), "text/csv")},
        data={"initial_status": "pending"},
    )
    assert response.status_code == 201
    assessment_id = await _per_bank(manager, frozen.now, [_alloc(approved, easy=3), _alloc(pending, easy=2)])
    report = (await manager.post(f"/api/v1/admin/assessments/{assessment_id}/pool-check")).json()
    assert "Pending: Not enough approved easy questions: requested 2, available 0." in report["issues"]

    archived = await manager.patch(f"/api/v1/admin/question-banks/{approved}", json={"archived": True})
    assert archived.status_code == 200, archived.text
    report = (await manager.post(f"/api/v1/admin/assessments/{assessment_id}/pool-check")).json()
    assert any("Archived banks cannot be used: Approved" in issue for issue in report["issues"])
    # A bank used by an assessment cannot be deleted out from under it.
    assert (await manager.delete(f"/api/v1/admin/question-banks/{approved}")).status_code == 409


async def test_duplicate_questions_across_banks_are_served_once(manager, signed_in, frozen, sql):
    student_api, _ = await signed_in("student")
    # Both banks hold the same five questions (same prompts and options); the second also has three of its own.
    first = await _bank(manager, "Original", easy=5, prefix="Shared")
    second = await _bank(manager, "Copy", easy=5, prefix="Shared")
    await import_approved(manager, second, mcq_rows(3, "easy", "Unique"))
    assessment_id = await _per_bank(manager, frozen.now, [_alloc(first, easy=5), _alloc(second, easy=3)])
    report = (await manager.post(f"/api/v1/admin/assessments/{assessment_id}/pool-check")).json()
    assert report["ok"], report
    # Shared questions stay available to both banks; the allocation decides which bank serves each one.
    assert report["shared_questions"] == 5 and report["duplicates_excluded"] == 0
    assert report["banks"][1]["available"]["easy"] == 8
    await publish(manager, assessment_id)
    served = _served_banks(sql, (await _begin(manager, student_api, assessment_id))["attempt_id"])
    prompts = sql(
        "SELECT snapshot_json->>'prompt' FROM assessment_attempt_questions q JOIN assessment_attempts a ON a.id = q.attempt_id "
        "WHERE a.assessment_id = %s",
        (assessment_id,),
    )
    assert len(served) == 8 and len({row[0] for row in prompts}) == 8

    # Nine questions are requested but the two banks hold only eight different ones: a shortage, never a repeat.
    short = await _per_bank(manager, frozen.now, [_alloc(first, easy=5), _alloc(second, easy=4)])
    report = (await manager.post(f"/api/v1/admin/assessments/{short}/pool-check")).json()
    assert report["issues"] == [SHARED_SHORTAGE]
    blocked = await manager.post(f"/api/v1/admin/assessments/{short}/publish")
    assert blocked.status_code == 422 and SHARED_SHORTAGE in blocked.json()["issues"]


@pytest.mark.parametrize("reverse", [False, True])
async def test_overlapping_banks_find_the_valid_allocation_in_either_order(manager, signed_in, frozen, sql, reverse):
    """Bank 1 holds A, B and C; bank 2 holds A and B. One question from bank 1 and two from bank 2 is only possible
    as C from bank 1 and A and B from bank 2, whichever bank is listed first."""
    students = [await signed_in("student") for _ in range(4)]
    bank_one = await _bank(manager, "Bank one", easy=2, prefix="Shared")
    await import_approved(manager, bank_one, mcq_rows(1, "easy", "Only in one"))
    bank_two = await _bank(manager, "Bank two", easy=2, prefix="Shared")
    plan = [_alloc(bank_one, easy=1), _alloc(bank_two, easy=2)]
    assessment_id = await _per_bank(manager, frozen.now, plan[::-1] if reverse else plan, randomize_questions=True)
    report = (await manager.post(f"/api/v1/admin/assessments/{assessment_id}/pool-check")).json()
    assert report["ok"], report
    assert report["shared_questions"] == 2
    await publish(manager, assessment_id)
    for student_api, _ in students:
        attempt = await _begin(manager, student_api, assessment_id)
        served = sql(
            "SELECT snapshot_json->>'bank_id', snapshot_json->>'prompt' FROM assessment_attempt_questions WHERE attempt_id = %s",
            (attempt["attempt_id"],),
        )
        assert len(served) == 3 and len({prompt for _, prompt in served}) == 3
        from_one = [prompt for bank, prompt in served if bank == bank_one]
        assert len(from_one) == 1 and "Only in one" in from_one[0]
        assert Counter(bank for bank, _ in served) == {bank_one: 1, bank_two: 2}


async def test_marks_rules_for_mixed_allocations(manager, frozen, signed_in):
    await signed_in("student")
    first = await _bank(manager, "Exact", easy=4, hard=4)
    second = await _bank(manager, "Any", easy=4, medium=4)
    unequal = await _per_bank(
        manager,
        frozen.now,
        [_alloc(first, easy=2, hard=1), _alloc(second, total=3)],
        marks={"scheme": "per_difficulty", "easy": 1, "medium": 2, "hard": 3},
    )
    report = (await manager.post(f"/api/v1/admin/assessments/{unequal}/pool-check")).json()
    assert any("needs the same marks for every difficulty" in issue for issue in report["issues"])
    exact = await _per_bank(
        manager,
        frozen.now,
        [_alloc(first, easy=2, hard=1), _alloc(second, easy=1, medium=2)],
        marks={"scheme": "per_difficulty", "easy": 1, "medium": 2, "hard": 3},
        negative={"mode": "per_difficulty", "easy": 0.25, "medium": 0.5, "hard": 1},
    )
    report = (await manager.post(f"/api/v1/admin/assessments/{exact}/pool-check")).json()
    assert report["ok"] and report["max_marks"] == 2 + 3 + 1 + 4


async def test_fixed_per_bank_selection_draws_once_and_validates_explicit_sets(manager, frozen, signed_in, sql):
    student_api, _ = await signed_in("student")
    first = await _bank(manager, "Fixed A", easy=5)
    second = await _bank(manager, "Fixed B", medium=5)
    drawn = await _per_bank(manager, frozen.now, [_alloc(first, easy=3), _alloc(second, medium=2)], selection_mode="fixed")
    result = await publish(manager, drawn)
    assert result["stats"]["frozen_pool_size"] == 5
    frozen_set = sql("SELECT bank_id FROM assessment_questions WHERE assessment_id = %s", (drawn,))
    assert Counter(row[0] for row in frozen_set) == {first: 3, second: 2}

    first_ids = [q["id"] for q in (await manager.get(f"/api/v1/admin/question-banks/{first}/questions")).json()["items"]]
    second_ids = [q["id"] for q in (await manager.get(f"/api/v1/admin/question-banks/{second}/questions")).json()["items"]]
    wrong_split = await _per_bank(
        manager,
        frozen.now,
        [_alloc(first, easy=3), _alloc(second, medium=2)],
        selection_mode="fixed",
        question_ids=first_ids[:4] + second_ids[:1],
    )
    report = (await manager.post(f"/api/v1/admin/assessments/{wrong_split}/pool-check")).json()
    assert "Fixed A: The chosen set has 4 easy questions; exactly 3 are required." in report["issues"]
    assert "Fixed B: The chosen set has 1 medium questions; exactly 2 are required." in report["issues"]


async def test_editing_drafts_and_published_configuration_is_frozen(manager, frozen, signed_in, sql):
    student_api, _ = await signed_in("student")
    first = await _bank(manager, "Edit A", easy=6)
    second = await _bank(manager, "Edit B", easy=6)
    third = await _bank(manager, "Edit C", easy=6)
    assessment_id = await _per_bank(manager, frozen.now, [_alloc(first, easy=2), _alloc(second, easy=2)])
    patched = await manager.patch(f"/api/v1/admin/assessments/{assessment_id}", json={"banks": [_alloc(third, easy=1), _alloc(first, easy=4)]})
    assert patched.status_code == 200, patched.text
    config = patched.json()["config"]
    assert config["bank_ids"] == [third, first] and config["total_count"] == 5
    assert sql(
        "SELECT bank_id, position, easy_count, question_count FROM assessment_source_banks WHERE assessment_id = %s ORDER BY position",
        (assessment_id,),
    ) == [(third, 0, 1, 1), (first, 1, 4, 4)]
    await publish(manager, assessment_id)
    plan = sql("SELECT bank_plan FROM assessments WHERE id = %s", (assessment_id,), fetch="one")[0]
    assert [item["bank_id"] for item in plan] == [third, first]
    rejected = await manager.patch(f"/api/v1/admin/assessments/{assessment_id}", json={"banks": [_alloc(second, easy=5)]})
    assert rejected.status_code == 409 and rejected.json()["code"] == "NOT_DRAFT"
    attempt = await _begin(manager, student_api, assessment_id)
    # Changing the banks afterwards (new approved questions) never changes the published plan or served questions.
    await import_approved(manager, third, mcq_rows(4, "medium", "Later"))
    served = _served_banks(sql, attempt["attempt_id"])
    assert Counter(row[0] for row in served) == {third: 1, first: 4}
    assert (await manager.post(f"/api/v1/admin/assessments/{assessment_id}/unpublish")).status_code == 409


async def test_concurrent_starts_create_one_attempt_each(manager, signed_in, frozen, sql):
    students = [await signed_in("student") for _ in range(4)]
    first = await _bank(manager, "Load A", easy=10)
    second = await _bank(manager, "Load B", hard=10)
    assessment_id = await _per_bank(manager, frozen.now, [_alloc(first, easy=4), _alloc(second, hard=3)])
    await publish(manager, assessment_id)
    code = await code_of(manager, assessment_id)

    async def twice(api):
        return await asyncio.gather(start(api, assessment_id, code), start(api, assessment_id, code))

    results = [await twice(api) for api, _ in students]
    for pair in results:
        assert all(response.status_code == 200 for response in pair)
        assert len({response.json()["attempt_id"] for response in pair}) == 1
    counts = sql(
        "SELECT a.student_id, count(q.id) FROM assessment_attempts a JOIN assessment_attempt_questions q ON q.attempt_id = a.id "
        "WHERE a.assessment_id = %s GROUP BY a.student_id",
        (assessment_id,),
    )
    assert len(counts) == 4 and all(row[1] == 7 for row in counts)


async def test_switching_back_to_pooled_clears_allocations(manager, frozen):
    first = await create_bank(manager, "Switch A")
    second = await create_bank(manager, "Switch B")
    assessment_id = await _per_bank(manager, frozen.now, [_alloc(first, easy=2), _alloc(second, easy=1)])
    patched = await manager.patch(
        f"/api/v1/admin/assessments/{assessment_id}",
        json={"bank_allocation": "pooled", "bank_ids": [second], "counts": {"easy": 1}, "opens_at": (frozen.now + timedelta(hours=1)).isoformat()},
    )
    assert patched.status_code == 200, patched.text
    config = patched.json()["config"]
    assert config["bank_allocation"] == "pooled" and config["banks"] == [] and config["bank_ids"] == [second]
