"""Question banks: validation, versioning, review workflow, import preview/commit, export and permissions."""

import csv
import io

from assessment_helpers import create_assessment, create_bank, csv_bytes, import_approved, mcq_rows
from openpyxl import Workbook, load_workbook

MCQ = {"type": "mcq_single", "difficulty": "easy", "prompt": "Pick one", "options": ["a", "b", "c"], "correct_options": [1]}


async def test_question_validation(manager):
    bank = await create_bank(manager)
    url = f"/api/v1/admin/question-banks/{bank}/questions"
    bad = [
        {**MCQ, "correct_options": [0, 1]},
        {**MCQ, "options": ["a", "A "]},
        {**MCQ, "options": ["only"]},
        {**MCQ, "correct_options": [5]},
        {**MCQ, "difficulty": "impossible"},
        {**MCQ, "default_marks": 1.555},
        {"type": "mcq_multi", "difficulty": "easy", "prompt": "x", "options": ["a", "b"], "correct_options": []},
        {"type": "true_false", "difficulty": "easy", "prompt": "x", "options": ["yes", "no"], "correct_options": [0]},
        {"type": "short_answer", "difficulty": "easy", "prompt": "x", "options": ["a", "b"]},
        {"type": "descriptive", "difficulty": "easy", "prompt": "   "},
        {"type": "descriptive", "difficulty": "easy", "prompt": "x", "coding": {"input_format": "n"}},
        {"type": "essay", "difficulty": "easy", "prompt": "x"},
    ]
    for body in bad:
        response = await manager.post(url, json=body)
        assert response.status_code == 422, (body, response.text)
    good = await manager.post(url, json={**MCQ, "tags": ["Basics", "basics", " Trees "], "explanation": "b is right"})
    assert good.status_code == 201
    body = good.json()
    assert body["status"] == "draft" and body["version"] == 1 and body["tags"] == ["Basics", "Trees"]
    assert body["correct_options"] == [1] and len(body["options"]) == 3
    duplicate = await manager.post(url, json={**MCQ, "prompt": "  PICK   one "})
    assert duplicate.status_code == 409 and duplicate.json()["code"] == "DUPLICATE_QUESTION"


async def test_review_workflow_versions_and_history(manager, signed_in, sql):
    bank = await create_bank(manager)
    base = f"/api/v1/admin/question-banks/{bank}/questions"
    question = (await manager.post(base, json=MCQ)).json()
    qid = question["id"]
    assert (await manager.post(f"{base}/{qid}/submit")).json()["status"] == "pending"
    assert (await manager.post(f"{base}/{qid}/reject", json={"reason": ""})).status_code == 422
    assert (await manager.post(f"{base}/{qid}/reject", json={"reason": "Ambiguous wording"})).json()["status"] == "rejected"
    edited = await manager.put(f"{base}/{qid}", json={**MCQ, "prompt": "Pick exactly one", "options": ["a", "b", "z"]})
    assert edited.status_code == 200 and edited.json()["version"] == 2 and edited.json()["status"] == "draft"
    # Unchanged option texts keep their ids; changed ones get new ids.
    assert [o["id"] for o in edited.json()["options"][:2]] == [o["id"] for o in question["options"][:2]]
    assert edited.json()["options"][2]["id"] != question["options"][2]["id"]
    await manager.post(f"{base}/{qid}/submit")
    approved = (await manager.post(f"{base}/{qid}/approve")).json()
    assert approved["status"] == "approved" and approved["reviewed_by"]
    assert (await manager.post(f"{base}/{qid}/archive")).json()["status"] == "archived"
    direct = await manager.post(f"{base}/{qid}/approve")
    assert direct.status_code == 409 and direct.json()["code"] == "INVALID_TRANSITION"
    assert (await manager.put(f"{base}/{qid}", json=MCQ)).status_code == 409
    assert (await manager.post(f"{base}/{qid}/restore")).json()["status"] == "draft"
    versions = (await manager.get(f"{base}/{qid}/versions")).json()["items"]
    assert [v["version"] for v in versions] == [2, 1]
    assert versions[1]["snapshot"]["prompt"] == "Pick one" and versions[0]["snapshot"]["prompt"] == "Pick exactly one"
    history = (await manager.get(f"{base}/{qid}/history")).json()["items"]
    assert [h["action"] for h in reversed(history)] == ["created", "submitted", "rejected", "edited", "submitted", "approved", "archived", "restored"]
    assert next(h for h in history if h["action"] == "rejected")["reason"] == "Ambiguous wording"


async def test_approve_directly_from_draft_and_rejected(manager):
    bank = await create_bank(manager)
    base = f"/api/v1/admin/question-banks/{bank}/questions"
    draft = (await manager.post(base, json=MCQ)).json()["id"]
    rejected = (await manager.post(base + "?submit=true", json={**MCQ, "prompt": "Second"})).json()["id"]
    await manager.post(f"{base}/{rejected}/reject", json={"reason": "Unclear"})
    done = await manager.post(f"{base}/bulk", json={"action": "approve", "question_ids": [draft, rejected]})
    assert done.status_code == 200, done.text
    for qid, before in ((draft, "draft"), (rejected, "rejected")):
        question = (await manager.get(f"{base}/{qid}")).json()
        assert question["status"] == "approved" and question["reviewed_by"] and question["review_reason"] == ""
        latest = (await manager.get(f"{base}/{qid}/history")).json()["items"][0]
        assert (latest["action"], latest["from"], latest["to"]) == ("approved", before, "approved")


async def test_bulk_review_is_all_or_nothing(manager):
    bank = await create_bank(manager)
    base = f"/api/v1/admin/question-banks/{bank}/questions"
    first = (await manager.post(base, json=MCQ)).json()["id"]
    await manager.post(f"{base}/{first}/archive")
    second = (await manager.post(base + "?submit=true", json={**MCQ, "prompt": "Other"})).json()["id"]
    failed = await manager.post(f"{base}/bulk", json={"action": "approve", "question_ids": [first, second]})
    assert failed.status_code == 409 and failed.json()["question_ids"] == [first]
    assert (await manager.get(f"{base}/{second}")).json()["status"] == "pending"


async def test_permissions(signed_in, manager):
    bank = await create_bank(manager)
    evaluator, _ = await signed_in("evaluator")
    assert (await evaluator.post("/api/v1/admin/question-banks", json={"title": "x"})).status_code == 403
    assert (await evaluator.get("/api/v1/admin/question-banks")).status_code == 403
    student, _ = await signed_in("student")
    assert (await student.get("/api/v1/admin/question-banks")).status_code == 403
    author, _ = await signed_in("administrator", permissions=["question-banks:manage"])
    qid = (await author.post(f"/api/v1/admin/question-banks/{bank}/questions?submit=true", json=MCQ)).json()["id"]
    denied = await author.post(f"/api/v1/admin/question-banks/{bank}/questions/{qid}/approve")
    assert denied.status_code == 403
    reviewer, _ = await signed_in("administrator", permissions=["question-banks:approve"])
    assert (await reviewer.post(f"/api/v1/admin/question-banks/{bank}/questions/{qid}/approve")).status_code == 200
    assert (await reviewer.post(f"/api/v1/admin/question-banks/{bank}/questions", json={**MCQ, "prompt": "n"})).status_code == 403


async def test_import_preview_reports_errors_and_duplicates(manager):
    bank = await create_bank(manager)
    await import_approved(manager, bank, mcq_rows(1, "easy", "Existing"))
    records = [
        *mcq_rows(2, "medium", "New"),
        {"type": "essay", "difficulty": "easy", "prompt": "Bad type"},
        {"type": "mcq_single", "difficulty": "easy", "prompt": "No key", "option_a": "1", "option_b": "2"},
        {"type": "mcq_single", "difficulty": "extreme", "prompt": "Bad difficulty", "option_a": "1", "option_b": "2", "correct": "A"},
        mcq_rows(2, "medium", "New")[1],  # duplicate of row 3 inside the file
        mcq_rows(1, "easy", "Existing")[0],  # duplicate of a question already in the bank
        {"type": "true_false", "difficulty": "hard", "prompt": "Earth is round", "correct": "true"},
        {"type": "short_answer", "difficulty": "easy", "prompt": "Expand AI", "accepted_answers": "Artificial Intelligence|A.I."},
        {
            "type": "coding",
            "difficulty": "hard",
            "prompt": "FizzBuzz",
            "input_format": "n",
            "sample_input_1": "3",
            "sample_output_1": "Fizz",
            "rubric": "Logic",
        },
        {"type": "", "difficulty": "", "prompt": ""},  # blank line ignored
    ]
    url = f"/api/v1/admin/question-banks/{bank}/import/preview"
    preview = (await manager.post(url, files={"file": ("q.csv", csv_bytes(records), "text/csv")})).json()
    # Each row is counted once: 5 valid, 3 invalid (their own errors), 2 duplicates; 5 rows would be skipped.
    assert (preview["total_rows"], preview["valid_rows"], preview["invalid_rows"], preview["duplicate_rows"], preview["skipped_rows"]) == (
        10,
        5,
        3,
        2,
        5,
    )
    by_row = {row["row"]: row for row in preview["rows"]}
    assert "Unknown type" in by_row[4]["errors"][0]
    assert any("exactly one correct option" in e for e in by_row[5]["errors"])
    assert by_row[7]["duplicate_of"] == {"row": 3} and by_row[8]["duplicate_of"]["question_id"]
    assert all(by_row[n]["valid"] for n in (2, 3, 9, 10, 11))

    commit = f"/api/v1/admin/question-banks/{bank}/import/commit"
    rejected = await manager.post(commit, files={"file": ("q.csv", csv_bytes(records), "text/csv")})
    assert rejected.status_code == 422 and rejected.json()["code"] == "IMPORT_INVALID"
    listing = (await manager.get(f"/api/v1/admin/question-banks/{bank}/questions")).json()
    assert listing["total"] == 1
    skipped = await manager.post(
        commit, files={"file": ("q.csv", csv_bytes(records), "text/csv")}, data={"on_invalid": "skip", "initial_status": "pending"}
    )
    assert skipped.status_code == 201 and skipped.json()["imported"] == 5 and skipped.json()["skipped"] == 5
    imported = (await manager.get(f"/api/v1/admin/question-banks/{bank}/questions?status=pending")).json()["items"]
    coding = next(q for q in imported if q["type"] == "coding")
    assert coding["coding"]["samples"] == [{"input": "3", "output": "Fizz"}] and coding["rubric"] == "Logic"
    short = next(q for q in imported if q["type"] == "short_answer")
    assert short["accepted_answers"] == ["Artificial Intelligence", "A.I."]
    tf = next(q for q in imported if q["type"] == "true_false")
    assert [o["text"] for o in tf["options"]] == ["True", "False"] and tf["correct_options"] == [0]
    unknown = await manager.post(url, files={"file": ("q.csv", b"type,difficulty,prompt,colour\n", "text/csv")})
    assert unknown.status_code == 422 and "colour" in unknown.json()["error"]
    assert (await manager.post(url, files={"file": ("q.txt", b"x", "text/plain")})).status_code == 422


async def test_xlsx_import_template_and_export_round_trip(manager):
    bank = await create_bank(manager)
    template = await manager.get("/api/v1/admin/question-banks/import-template?format=xlsx")
    assert template.status_code == 200
    preview = await manager.post(
        f"/api/v1/admin/question-banks/{bank}/import/preview", files={"file": ("template.xlsx", template.content, "application/octet-stream")}
    )
    assert preview.json()["valid_rows"] == 3, preview.text

    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["type", "difficulty", "prompt", "option_a", "option_b", "correct", "tags", "default_marks"])
    sheet.append(["mcq_multi", "Hard", "=SUM(1,1) is a formula?", "-yes", "no", "A, B", "excel|formulas", 2])
    sheet.append(["mcq_single", "easy", "Second", "x", "y", "B", "", 1.5])
    for cell in sheet[2][:4]:
        cell.data_type = "s"  # text that starts with '=' or '-', as a spreadsheet stores typed text
    buffer = io.BytesIO()
    workbook.save(buffer)
    committed = await manager.post(
        f"/api/v1/admin/question-banks/{bank}/import/commit", files={"file": ("q.xlsx", buffer.getvalue(), "application/octet-stream")}
    )
    assert committed.status_code == 201 and committed.json()["imported"] == 2, committed.text

    exported = await manager.get(f"/api/v1/admin/question-banks/{bank}/export?format=csv")
    text = exported.content.decode("utf-8-sig")
    rows = list(csv.DictReader(io.StringIO(text)))
    formula = next(r for r in rows if "SUM" in r["prompt"])
    assert formula["prompt"] == "'=SUM(1,1) is a formula?" and formula["option_a"] == "'-yes" and formula["correct"] == "A,B"
    xlsx = await manager.get(f"/api/v1/admin/question-banks/{bank}/export?format=xlsx")
    sheet = load_workbook(io.BytesIO(xlsx.content)).worksheets[0]
    formula_cells = [c for row in sheet.iter_rows(min_row=2) for c in row if c.value == "=SUM(1,1) is a formula?"]
    assert len(formula_cells) == 1 and formula_cells[0].data_type == "s"

    other = await create_bank(manager, "Copy")
    for fmt, content in (("csv", exported.content), ("xlsx", xlsx.content)):
        target = other if fmt == "csv" else await create_bank(manager, "Copy 2")
        result = await manager.post(
            f"/api/v1/admin/question-banks/{target}/import/commit", files={"file": (f"export.{fmt}", content, "application/octet-stream")}
        )
        assert result.status_code == 201 and result.json()["imported"] == 2, result.text
        copied = (await manager.get(f"/api/v1/admin/question-banks/{target}/questions?q=SUM")).json()["items"][0]
        assert copied["prompt"] == "=SUM(1,1) is a formula?" and copied["options"][0]["text"] == "-yes"
        assert copied["correct_options"] == [0, 1] and copied["tags"] == ["excel", "formulas"]


async def test_search_filters_counts_and_only_approved_selectable(manager, signed_in, frozen):
    await signed_in("student")
    bank = await create_bank(manager)
    await import_approved(manager, bank, mcq_rows(4, "easy") + mcq_rows(2, "hard"))
    base = f"/api/v1/admin/question-banks/{bank}/questions"
    for body in ({**MCQ, "prompt": "Draft easy", "tags": ["cnn"]}, {**MCQ, "prompt": "Pending easy", "tags": ["CNN"]}):
        await manager.post(base + ("?submit=true" if "Pending" in body["prompt"] else ""), json=body)
    stats = (await manager.get(f"/api/v1/admin/question-banks/{bank}")).json()
    assert stats["by_status"] == {"draft": 1, "pending": 1, "approved": 6, "rejected": 0, "archived": 0}
    assert stats["approved_by_difficulty"] == {"easy": 4, "medium": 0, "hard": 2}
    assert (await manager.get(base + "?tag=cnn")).json()["total"] == 2
    assert (await manager.get(base + "?difficulty=hard")).json()["total"] == 2
    assert (await manager.get(base + "?status=approved&difficulty=easy&type=mcq_single")).json()["total"] == 4
    assert (await manager.get(base + "?q=pending")).json()["total"] == 1
    assessment_id = await create_assessment(manager, [bank], frozen.now, counts={"easy": 5, "medium": 0, "hard": 0})
    report = (await manager.post(f"/api/v1/admin/assessments/{assessment_id}/pool-check")).json()
    assert report["available"]["easy"] == 4 and not report["ok"]
    # Archived banks are not selectable either.
    await manager.patch(f"/api/v1/admin/question-banks/{bank}", json={"archived": True})
    report = (await manager.post(f"/api/v1/admin/assessments/{assessment_id}/pool-check")).json()
    assert any("Archived banks" in issue for issue in report["issues"]) and report["available"]["total"] == 0
    listed = (await manager.get("/api/v1/admin/question-banks")).json()
    assert listed["total"] == 0 and (await manager.get("/api/v1/admin/question-banks?include_archived=true")).json()["total"] == 1
    assert (await manager.delete(f"/api/v1/admin/question-banks/{bank}")).status_code == 409
    empty = await create_bank(manager, "Empty")
    assert (await manager.delete(f"/api/v1/admin/question-banks/{empty}")).status_code == 204


async def test_skipping_invalid_rows_never_drops_a_valid_question(manager):
    """A valid row that repeats an invalid row's question is imported: the invalid row is skipped, not the valid one.
    Invalid and duplicate rows are counted separately and the skipped count is exactly what was not imported."""
    bank = await create_bank(manager)
    good = mcq_rows(1, "easy", "Kept")[0]
    records = [
        {**good, "input_format": "n"},  # row 2: invalid (coding columns on a multiple-choice row)
        good,  # row 3: valid, same question as row 2
        {**good, "correct": "Z"},  # row 4: invalid answer key
        good,  # row 5: duplicate of row 3
        mcq_rows(1, "hard", "Other")[0],  # row 6: valid
        {"type": "mcq_single", "difficulty": "easy", "prompt": "", "option_a": "1", "option_b": "2", "correct": "A"},  # row 7: invalid
    ]
    data = csv_bytes(records)
    preview = (await manager.post(f"/api/v1/admin/question-banks/{bank}/import/preview", files={"file": ("q.csv", data, "text/csv")})).json()
    by_row = {row["row"]: row for row in preview["rows"]}
    assert [n for n, row in sorted(by_row.items()) if row["valid"]] == [3, 6]
    assert by_row[2]["duplicate_of"] is None and by_row[4]["duplicate_of"] is None
    assert by_row[5]["duplicate_of"] == {"row": 3}
    assert (preview["valid_rows"], preview["invalid_rows"], preview["duplicate_rows"], preview["skipped_rows"]) == (2, 3, 1, 4)

    committed = await manager.post(
        f"/api/v1/admin/question-banks/{bank}/import/commit", files={"file": ("q.csv", data, "text/csv")}, data={"on_invalid": "skip"}
    )
    assert committed.status_code == 201, committed.text
    body = committed.json()
    assert (body["imported"], body["skipped"], body["invalid_rows"], body["duplicate_rows"]) == (2, 4, 3, 1)
    prompts = sorted(q["prompt"] for q in (await manager.get(f"/api/v1/admin/question-banks/{bank}/questions")).json()["items"])
    assert prompts == ["Kept easy question number 1?", "Other hard question number 1?"]


async def test_marks_are_not_part_of_bank_questions_or_the_import_template(manager):
    """Marks are entered once, on the assessment. The template no longer has a marks column; old files that still
    have one import without errors and the value is ignored."""
    template = await manager.get("/api/v1/admin/question-banks/import-template?format=csv")
    assert "default_marks" not in template.text.splitlines()[0]
    bank = await create_bank(manager)
    legacy = csv_bytes([{**mcq_rows(1, "easy", "Legacy")[0], "default_marks": "7"}])
    committed = await manager.post(f"/api/v1/admin/question-banks/{bank}/import/commit", files={"file": ("q.csv", legacy, "text/csv")})
    assert committed.status_code == 201 and committed.json()["imported"] == 1
    exported = await manager.get(f"/api/v1/admin/question-banks/{bank}/export?format=csv")
    assert "default_marks" not in exported.text.splitlines()[0]
