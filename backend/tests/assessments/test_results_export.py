"""The assessment results download: an academic summary only, one row per student, safe to open in Excel."""

import csv
import io
import re
import zipfile

from assessment_helpers import code_of, create_assessment, create_bank, import_approved, mcq_rows, publish, start
from openpyxl import load_workbook

DEFAULT = ["S.No", "Student Name", "Register Number", "Marks Obtained", "Total Marks", "Percentage", "Status"]


def _snapshot_keys(sql, attempt_id):
    keys = {}
    for question_id, snapshot in sql("SELECT question_id, snapshot_json FROM assessment_attempt_questions WHERE attempt_id = %s", (attempt_id,)):
        wrong = next(o["id"] for o in snapshot["options"] if o["id"] not in snapshot["correct_option_ids"])
        keys[question_id] = (snapshot["correct_option_ids"][0], wrong)
    return keys


async def _sit(manager, api, sql, assessment_id, correct: int, submit: bool = True) -> str:
    response = await start(api, assessment_id, await code_of(manager, assessment_id))
    assert response.status_code == 200, response.text
    attempt_id = response.json()["attempt_id"]
    for seq, (question_id, (right, wrong)) in enumerate(sorted(_snapshot_keys(sql, attempt_id).items()), start=1):
        choice = right if seq <= correct else wrong
        body = {"response": {"option_id": choice}, "client_seq": seq}
        saved = await api.put(f"/api/v1/student/attempts/{attempt_id}/answers/{question_id}", json=body)
        assert saved.status_code == 200, saved.text
    if submit:
        assert (await api.post(f"/api/v1/student/attempts/{attempt_id}/submit")).status_code == 200
    return attempt_id


async def _scene(manager, signed_in, sql, frozen):
    top_api, top = await signed_in("student", name="Asha Kumar", roll_number="24AM001", department="CSE", academic_year=3, section="B")
    zero_api, _ = await signed_in("student", name="Bala Raman", roll_number="24AM002")
    await signed_in("student", name="Chitra Devi", roll_number="24AM003")  # eligible, never starts
    busy_api, _ = await signed_in("student", name="Dev Patel", roll_number="24AM004")
    tricky_api, _ = await signed_in("student", name='=HYPERLINK("http://evil.test","x")', roll_number="007")
    bank = await create_bank(manager, "Export bank")
    await import_approved(manager, bank, mcq_rows(10, "easy"))
    assessment_id = await create_assessment(manager, [bank], frozen.now, title="Mid-term: AI / ML (Unit 1)", counts={"easy": 4})
    await publish(manager, assessment_id)
    await _sit(manager, top_api, sql, assessment_id, correct=3)
    await _sit(manager, zero_api, sql, assessment_id, correct=0)
    await _sit(manager, busy_api, sql, assessment_id, correct=2, submit=False)
    await _sit(manager, tricky_api, sql, assessment_id, correct=4)
    return assessment_id, top


async def test_default_workbook_is_a_formatted_academic_summary(manager, signed_in, sql, frozen):
    assessment_id, top = await _scene(manager, signed_in, sql, frozen)
    response = await manager.get(f"/api/v1/admin/assessments/{assessment_id}/results/export", params={"format": "xlsx"})
    assert response.status_code == 200, response.text
    disposition = response.headers["content-disposition"]
    assert re.search(r"Mid_term_AI_ML_Unit_1_Results_\d{4}-\d{2}-\d{2}\.xlsx", disposition), disposition

    workbook = load_workbook(io.BytesIO(response.content))
    assert workbook.sheetnames == ["Results"] and all(sheet.sheet_state == "visible" for sheet in workbook.worksheets)
    sheet = workbook["Results"]
    assert [cell.value for cell in sheet[1]] == DEFAULT
    assert all(cell.font.bold for cell in sheet[1])
    assert sheet.freeze_panes == "A2" and sheet.auto_filter.ref == "A1:G6"
    assert sheet.column_dimensions["B"].width >= 30
    table = [[cell.value for cell in row] for row in sheet.iter_rows(min_row=2)]
    assert table == [
        [1, '=HYPERLINK("http://evil.test","x")', "007", 4, 4, 1, "Submitted"],
        [2, "Asha Kumar", "24AM001", 3, 4, 0.75, "Submitted"],
        [3, "Bala Raman", "24AM002", 0, 4, 0, "Submitted"],
        [4, "Chitra Devi", "24AM003", None, 4, None, "Not Attempted"],
        [5, "Dev Patel", "24AM004", None, 4, None, "In Progress"],
    ]
    # Marks are numbers, percentages use a percentage format, register numbers are text.
    assert sheet["D3"].data_type == "n" and sheet["F3"].number_format == "0.00%"
    assert sheet["C2"].data_type == "s" and sheet["C2"].value == "007"
    # The student-provided name is a literal string, never a formula.
    assert sheet["B2"].data_type == "s"
    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        names = archive.namelist()
        xml = "".join(archive.read(name).decode("utf-8", "replace") for name in names if name.endswith(".xml"))
    assert "<f>" not in xml and "<f " not in xml
    assert not any("sheet2" in name for name in names)
    # Nothing beyond the summary: no identifiers, answers, questions or activity.
    attempt_ids = [row[0] for row in sql("SELECT id FROM assessment_attempts WHERE assessment_id = %s", (assessment_id,))]
    forbidden = [top["member_id"], top["id"], assessment_id, *attempt_ids, "question number", "correct 0", "wrong b", "Explanation", "integrity"]
    forbidden += ["127.0.0.1", "Member ID", "option_id", "snapshot"]
    for value in forbidden:
        assert value not in xml, value


async def test_csv_pdf_and_optional_columns(manager, signed_in, sql, frozen):
    assessment_id, _ = await _scene(manager, signed_in, sql, frozen)
    exported = await manager.get(f"/api/v1/admin/assessments/{assessment_id}/results/export", params={"format": "csv"})
    records = list(csv.DictReader(io.StringIO(exported.content.decode("utf-8-sig"))))
    assert list(records[0]) == DEFAULT
    assert records[0]["Student Name"].startswith("'=")  # spreadsheet formula injection neutralised in CSV
    assert [(r["Register Number"], r["Marks Obtained"], r["Percentage"], r["Status"]) for r in records] == [
        ("007", "4", "100.00%", "Submitted"),
        ("24AM001", "3", "75.00%", "Submitted"),
        ("24AM002", "0", "0.00%", "Submitted"),
        ("24AM003", "", "", "Not Attempted"),
        ("24AM004", "", "", "In Progress"),
    ]
    pdf = await manager.get(f"/api/v1/admin/assessments/{assessment_id}/results/export", params={"format": "pdf"})
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")

    extra = await manager.get(
        f"/api/v1/admin/assessments/{assessment_id}/results/export",
        params={"format": "xlsx", "columns": "unanswered,department,correct,incorrect,year,section,submission_date,submission_time,duration"},
    )
    sheet = load_workbook(io.BytesIO(extra.content)).worksheets[0]
    header = [cell.value for cell in sheet[1]]
    assert header == DEFAULT + [
        "Department",
        "Year",
        "Section",
        "Submission Date",
        "Submission Time",
        "Duration (minutes)",
        "Correct Answers",
        "Incorrect Answers",
        "Unanswered Questions",
    ]
    rows = {row[2]: dict(zip(header, row, strict=True)) for row in sheet.iter_rows(min_row=2, values_only=True)}
    asha = rows["24AM001"]
    assert (asha["Department"], asha["Year"], asha["Section"]) == ("CSE", 3, "B")
    assert (asha["Correct Answers"], asha["Incorrect Answers"], asha["Unanswered Questions"]) == (3, 1, 0)
    assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", asha["Submission Date"]) and re.fullmatch(r"\d{2}:\d{2}:\d{2}", asha["Submission Time"])
    assert isinstance(asha["Duration (minutes)"], (int, float))
    pending = rows["24AM004"]
    assert pending["Correct Answers"] is None and pending["Submission Date"] is None  # in progress: nothing final

    bad = await manager.get(f"/api/v1/admin/assessments/{assessment_id}/results/export", params={"format": "xlsx", "columns": "ip_address"})
    assert bad.status_code == 422 and "Unknown export column" in bad.text


async def test_empty_results_unauthorised_requests_and_isolation(manager, signed_in, sql, frozen):
    student_api, _ = await signed_in("student", name="Only Student", roll_number="24AM010")
    bank = await create_bank(manager, "Empty bank")
    await import_approved(manager, bank, mcq_rows(4, "easy"))
    other = await create_assessment(manager, [bank], frozen.now, title="Other", counts={"easy": 2})
    await publish(manager, other)
    await _sit(manager, student_api, sql, other, correct=2)
    nobody = await create_assessment(
        manager, [bank], frozen.now, title="Nobody", counts={"easy": 2}, eligibility={"all_students": False, "identifiers": ["24AM010"]}
    )
    await publish(manager, nobody)
    # Results of another assessment never leak into this one; the eligible student shows as not attempted.
    sheet = load_workbook(io.BytesIO((await manager.get(f"/api/v1/admin/assessments/{nobody}/results/export?format=xlsx")).content)).worksheets[0]
    assert [list(row) for row in sheet.iter_rows(min_row=2, values_only=True)] == [[1, "Only Student", "24AM010", None, 2, None, "Not Attempted"]]

    draft = await create_assessment(manager, [bank], frozen.now, title="Empty", eligibility={"all_students": False, "student_ids": []})
    sheet = load_workbook(io.BytesIO((await manager.get(f"/api/v1/admin/assessments/{draft}/results/export?format=xlsx")).content)).worksheets[0]
    assert [cell.value for cell in sheet[1]] == DEFAULT and sheet.max_row == 1

    assert (await student_api.get(f"/api/v1/admin/assessments/{other}/results/export?format=xlsx")).status_code == 403
    evaluator, _ = await signed_in("evaluator")
    assert (await evaluator.get(f"/api/v1/admin/assessments/{other}/results/export?format=xlsx")).status_code == 403
    assert (await manager.get("/api/v1/admin/assessments/missing/results/export?format=xlsx")).status_code == 404
    # The detailed review of each attempt stays available to administrators.
    attempt_id = sql("SELECT id FROM assessment_attempts WHERE assessment_id = %s", (other,), fetch="one")[0]
    review = await manager.get(f"/api/v1/admin/attempts/{attempt_id}")
    assert review.status_code == 200 and len(review.json()["questions"]) == 2
