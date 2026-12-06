"""Administration capabilities of the previous system: duplicate, cancel, open early, eligibility preview and ID import."""

import io
from datetime import timedelta

from assessment_helpers import code_of, create_assessment, create_bank, import_approved, mcq_rows, publish, start
from openpyxl import Workbook

ADMIN = "/api/v1/admin/assessments"


async def _bank(manager):
    bank = await create_bank(manager)
    await import_approved(manager, bank, mcq_rows(6, "easy"))
    return bank


async def test_duplicate_creates_independent_draft(manager, frozen, signed_in):
    await signed_in("student")
    bank = await _bank(manager)
    source = await create_assessment(manager, [bank], frozen.now, title="Original", category="Unit",
                                     passing={"mode": "percentage", "value": 40})
    await publish(manager, source)
    copy = await manager.post(f"{ADMIN}/{source}/duplicate")
    assert copy.status_code == 201, copy.text
    body = copy.json()
    config = body["config"]
    assert body["id"] != source and config["title"] == "Original (copy)" and body["status"] == "draft"
    assert config["category"] == "Unit" and config["bank_ids"] == [bank] and config["counts"] == {"easy": 2, "medium": 0, "hard": 0}
    assert config["opens_at"] is not None and config["passing"] == {"mode": "percentage", "value": 40}
    assert (await manager.get(f"{ADMIN}/{source}")).json()["status"] == "published"
    frozen.advance(10 * 3600)
    later = (await manager.post(f"{ADMIN}/{source}/duplicate")).json()
    assert later["config"]["opens_at"] is None and later["config"]["closes_at"] is None
    assert (await manager.post(f"{ADMIN}/missing/duplicate")).status_code == 404
    student_api, _ = await signed_in("student")
    assert (await student_api.post(f"{ADMIN}/{source}/duplicate")).status_code == 403
    evaluator, _ = await signed_in("evaluator")
    assert (await evaluator.post(f"{ADMIN}/{source}/duplicate")).status_code == 403


async def test_conduct_again_creates_fresh_draft_with_same_title(manager, frozen, signed_in):
    await signed_in("student")
    bank = await _bank(manager)
    original = await create_assessment(manager, [bank], frozen.now, title="Python Programming",
                                       category="Programming")
    await publish(manager, original)
    still_running = await manager.post(f"{ADMIN}/{original}/conduct-again")
    assert still_running.status_code == 409
    assert still_running.json()["code"] == "NOT_COMPLETED"
    closed = await manager.post(f"{ADMIN}/{original}/close")
    assert closed.status_code == 200, closed.text

    response = await manager.post(f"{ADMIN}/{original}/conduct-again")
    assert response.status_code == 201, response.text
    repeated = response.json()
    assert repeated["id"] != original
    assert repeated["source_assessment_id"] == original
    assert repeated["status"] == "draft"
    assert repeated["config"]["title"] == "Python Programming"
    assert repeated["config"]["bank_ids"] == [bank]
    assert repeated["config"]["opens_at"] is None
    assert repeated["config"]["closes_at"] is None
    assert repeated["config"]["eligibility"] == {
        "all_students": False,
        "student_ids": [],
        "identifiers": [],
        "group_ids": [],
        "departments": [],
        "academic_years": [],
        "batches": [],
        "sections": [],
    }
    assert (await manager.get(f"{ADMIN}/{original}")).json()["status"] == "closed"

    student_api, _ = await signed_in("student")
    assert (await student_api.post(f"{ADMIN}/{original}/conduct-again")).status_code == 403


async def test_cancel_finalizes_running_attempts_and_blocks_new_ones(manager, frozen, signed_in, sql):
    running_api, _ = await signed_in("student")
    late_api, _ = await signed_in("student")
    bank = await _bank(manager)
    assessment_id = await create_assessment(manager, [bank], frozen.now)
    assert (await manager.post(f"{ADMIN}/{assessment_id}/cancel")).status_code == 409
    await publish(manager, assessment_id)
    attempt = (await start(running_api, assessment_id, await code_of(manager, assessment_id))).json()
    cancelled = await manager.post(f"{ADMIN}/{assessment_id}/cancel")
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "cancelled" and cancelled.json()["finalized_attempts"] == 1
    assert sql("SELECT status, submission_reason FROM assessment_attempts WHERE id = %s", (attempt["attempt_id"],),
               fetch="one") == ("submitted", "cancelled_by_admin")
    blocked = await start(late_api, assessment_id, "ABCDEF")
    assert blocked.status_code in (404, 409)
    assert (await manager.post(f"{ADMIN}/{assessment_id}/cancel")).status_code == 409
    assert (await manager.post(f"{ADMIN}/{assessment_id}/publish")).status_code in (404, 409)
    assert (await manager.post(f"{ADMIN}/{assessment_id}/archive")).status_code == 200
    student_api, _ = await signed_in("student")
    assert (await student_api.post(f"{ADMIN}/{assessment_id}/cancel")).status_code == 403


async def test_open_now_brings_forward_the_opening_time(manager, frozen, signed_in):
    await signed_in("student")
    bank = await _bank(manager)
    now = frozen.now
    assessment_id = await create_assessment(manager, [bank], now, opens_at=(now + timedelta(hours=5)).isoformat(),
                                            closes_at=(now + timedelta(hours=9)).isoformat())
    assert (await manager.post(f"{ADMIN}/{assessment_id}/open-now")).status_code == 409
    await publish(manager, assessment_id)
    opened = await manager.post(f"{ADMIN}/{assessment_id}/open-now")
    assert opened.status_code == 200 and opened.json()["config"]["opens_at"] == now.isoformat()
    again = await manager.post(f"{ADMIN}/{assessment_id}/open-now")
    assert again.status_code == 409 and again.json()["code"] == "ALREADY_OPEN"
    frozen.advance(10 * 3600)
    assert (await manager.post(f"{ADMIN}/{assessment_id}/open-now")).status_code == 409


async def test_eligibility_resolve_previews_without_saving(manager, signed_in):
    _, cse = await signed_in("student", name="Asha", department="CSE", roll_number="R-100")
    await signed_in("student", name="Bala", department="ECE")
    preview = await manager.post(f"{ADMIN}/eligibility/resolve", json={"departments": ["cse"]})
    assert preview.status_code == 200, preview.text
    assert preview.json()["count"] == 1 and preview.json()["students"][0]["member_id"] == cse["member_id"]
    everyone = (await manager.post(f"{ADMIN}/eligibility/resolve", json={"all_students": True})).json()
    assert everyone["count"] == 2 and everyone["issues"] == []
    by_id = (await manager.post(f"{ADMIN}/eligibility/resolve", json={"identifiers": [cse["member_id"], "NOPE-1"]})).json()
    assert by_id["count"] == 1 and "match no active student" in by_id["issues"][0]
    empty = (await manager.post(f"{ADMIN}/eligibility/resolve", json={})).json()
    assert empty["count"] == 0 and empty["issues"]
    assert (await manager.post(f"{ADMIN}/eligibility/resolve", json={"academic_years": [9]})).status_code == 422
    student_api, _ = await signed_in("student")
    assert (await student_api.post(f"{ADMIN}/eligibility/resolve", json={"all_students": True})).status_code == 403


async def test_identifier_file_import_reports_unknown_and_duplicates(manager, signed_in):
    _, first = await signed_in("student", roll_number="R-1")
    _, second = await signed_in("student")
    csv_file = f"member_id\n{first['member_id']}\n{second['member_id'].lower()}\n{first['member_id']}\nGHOST-9\n".encode()
    result = await manager.post(f"{ADMIN}/eligibility/import", files={"file": ("ids.csv", csv_file, "text/csv")})
    assert result.status_code == 200, result.text
    body = result.json()
    assert body["student_ids"] == [first["id"], second["id"]] and body["unknown"] == ["GHOST-9"]
    assert body["duplicates"] == [first["member_id"]] and body["total"] == 4
    headerless = await manager.post(f"{ADMIN}/eligibility/import", files={"file": ("ids.csv", f"{first['member_id']}\n".encode(), "text/csv")})
    assert headerless.json()["student_ids"] == [first["id"]]
    workbook = Workbook()
    workbook.active.append(["Register Number"])
    workbook.active.append(["R-1"])
    buffer = io.BytesIO()
    workbook.save(buffer)
    xlsx = await manager.post(f"{ADMIN}/eligibility/import", files={"file": ("ids.xlsx", buffer.getvalue(), "application/octet-stream")})
    assert xlsx.json()["student_ids"] == [first["id"]]
    assert (await manager.post(f"{ADMIN}/eligibility/import", files={"file": ("ids.csv", b"", "text/csv")})).status_code == 422
    assert (await manager.post(f"{ADMIN}/eligibility/import", files={"file": ("ids.txt", b"x", "text/plain")})).status_code == 422
    assert (await manager.post(f"{ADMIN}/eligibility/import", files={"file": ("ids.csv", b"member_id\n\n", "text/csv")})).status_code == 422
