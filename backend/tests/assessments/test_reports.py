"""Cross-assessment reports: overview analytics, result lists, student history, exports and privacy."""

import csv
import io

import pytest
from assessment_helpers import code_of, create_assessment, create_bank, import_approved, mcq_rows, publish, start
from openpyxl import load_workbook

BASE = "/api/v1/admin/assessment-reports"


async def _take(manager, api, assessment_id, sql, correct: int):
    started = (await start(api, assessment_id, await code_of(manager, assessment_id))).json()
    attempt_id = started["attempt_id"]
    served = sql("SELECT question_id, snapshot_json FROM assessment_attempt_questions WHERE attempt_id = %s ORDER BY position",
                 (attempt_id,))
    for seq, (question_id, snapshot) in enumerate(served, 1):
        keys = snapshot["correct_option_ids"]
        choice = keys[0] if seq <= correct else next(o["id"] for o in snapshot["options"] if o["id"] not in keys)
        saved = await api.put(f"/api/v1/student/attempts/{attempt_id}/answers/{question_id}",
                              json={"response": {"option_id": choice}, "client_seq": seq})
        assert saved.status_code == 200, saved.text
    assert (await api.post(f"/api/v1/student/attempts/{attempt_id}/submit")).status_code == 200
    return attempt_id


@pytest.fixture
async def scene(manager, signed_in, frozen, sql):
    a_api, a = await signed_in("student", name="Asha", department="CSE", academic_year=2, batch="B1", section="A")
    b_api, b = await signed_in("student", name="Bala", department="ECE", academic_year=3, batch="B2", section="B")
    _, c = await signed_in("student", name="Chitra", department="CSE", academic_year=2, batch="B1", section="A")
    bank = await create_bank(manager)
    await import_approved(manager, bank, mcq_rows(6, "easy"))
    assessment_id = await create_assessment(manager, [bank], frozen.now, title="Report test", category="Unit",
                                            counts={"easy": 2}, passing={"mode": "percentage", "value": 50})
    await publish(manager, assessment_id)
    attempts = {"a": await _take(manager, a_api, assessment_id, sql, 2), "b": await _take(manager, b_api, assessment_id, sql, 0)}
    return {"assessment_id": assessment_id, "students": {"a": a, "b": b, "c": c}, "attempts": attempts, "apis": {"a": a_api, "b": b_api}}


async def test_overview_participation_scores_and_comparisons(manager, scene):
    data = (await manager.get(BASE, params={"assessment_id": scene["assessment_id"]})).json()
    summary = data["summary"]
    assert (summary["assigned"], summary["attempted"], summary["completed"], summary["not_attempted"]) == (3, 2, 2, 1)
    assert summary["completion_rate"] == 66.6667
    assert (summary["average_percentage"], summary["highest_percentage"], summary["lowest_percentage"]) == (50, 100, 0)
    assert (summary["pass_count"], summary["fail_count"], summary["pass_rate"]) == (1, 1, 50)
    assessment = data["assessments"][0]
    assert assessment["id"] == scene["assessment_id"] and assessment["average_marks"] == 1 and assessment["highest_marks"] == 2
    by = {key: {g["label"]: g for g in data[key]} for key in ("departments", "years", "batches", "sections")}
    assert by["departments"]["CSE"]["students"] == 2 and by["departments"]["CSE"]["average_percentage"] == 100
    assert by["departments"]["CSE"]["completion_rate"] == 50 and by["departments"]["ECE"]["pass_rate"] == 0
    assert by["years"]["2"]["average_percentage"] == 100 and by["years"]["3"]["lowest_percentage"] == 0
    assert by["batches"]["B1"]["students"] == 2 and by["batches"]["B2"]["fail_count"] == 1
    assert by["sections"]["A"]["pass_count"] == 1 and by["sections"]["B"]["results"] == 1
    assert [row["name"] for row in data["leaderboard"]] == ["Asha", "Bala"]
    assert [row["rank"] for row in data["leaderboard"]] == [1, 2]
    assert sum(item["count"] for item in data["distribution"]) == 2
    assert "CSE" in data["options"]["departments"]


async def test_overview_filters(manager, scene):
    cse = (await manager.get(BASE, params={"department": "cse", "assessment_id": scene["assessment_id"]})).json()["summary"]
    assert cse["students"] == 2 and cse["highest_percentage"] == 100 and cse["lowest_percentage"] == 100
    year3 = (await manager.get(BASE, params={"academic_year": 3})).json()["summary"]
    assert year3["students"] == 1 and year3["pass_count"] == 0 and year3["fail_count"] == 1
    none = (await manager.get(BASE, params={"batch": "nothing"})).json()["summary"]
    assert none["students"] == 0 and none["average_percentage"] is None and none["pass_rate"] is None
    assert (await manager.get(BASE, params={"date_from": "2026-12-31", "date_to": "2026-01-01"})).status_code == 422
    assert (await manager.get(BASE, params={"status": "bogus"})).status_code == 422
    assert (await manager.get(BASE, params={"academic_year": 9})).status_code == 422


async def test_result_list_statuses_and_search(manager, scene, frozen):
    listing = (await manager.get(f"{BASE}/results", params={"assessment_id": scene["assessment_id"]})).json()
    assert listing["total"] == 3 and listing["counts"]["by_status"]["evaluated"] == 2 and listing["counts"]["by_status"]["not_started"] == 1
    by_name = {item["student"]["name"]: item for item in listing["items"]}
    assert by_name["Asha"]["obtained"] == 2 and by_name["Asha"]["max"] == 2 and by_name["Asha"]["percentage_text"] == "100.0000"
    assert by_name["Asha"]["passed"] is True and by_name["Bala"]["passed"] is False and by_name["Chitra"]["status"] == "not_started"
    assert by_name["Chitra"]["obtained"] is None and not any(key.startswith("_") for key in by_name["Asha"])
    only = (await manager.get(f"{BASE}/results", params={"status": "not_started", "search": "chit"})).json()
    assert [item["student"]["name"] for item in only["items"]] == ["Chitra"]
    assert (await manager.get(f"{BASE}/results", params={"search": "%"})).json()["total"] == 0
    paged = (await manager.get(f"{BASE}/results", params={"page": 2, "page_size": 2, "assessment_id": scene["assessment_id"]})).json()
    assert paged["total"] == 3 and len(paged["items"]) == 1
    await manager.post(f"/api/v1/admin/assessments/{scene['assessment_id']}/close")
    await manager.post(f"/api/v1/admin/assessments/{scene['assessment_id']}/release-results")
    released = (await manager.get(f"{BASE}/results", params={"status": "released"})).json()
    assert released["total"] == 2


async def test_result_exports(manager, scene):
    params = {"assessment_id": scene["assessment_id"]}
    exported = await manager.get(f"{BASE}/results/export", params={**params, "format": "csv"})
    assert exported.status_code == 200 and exported.headers["content-type"].startswith("text/csv")
    records = {r["Student Name"]: r for r in csv.DictReader(io.StringIO(exported.content.decode("utf-8-sig")))}
    assert records["Asha"]["Percentage"] == "100.0000" and records["Asha"]["Result"] == "Pass" and records["Bala"]["Result"] == "Fail"
    assert records["Chitra"]["Status"] == "not_started" and records["Chitra"]["Obtained Marks"] == ""
    xlsx = await manager.get(f"{BASE}/results/export", params={**params, "format": "xlsx"})
    table = [list(r) for r in load_workbook(io.BytesIO(xlsx.content), read_only=True).worksheets[0].iter_rows(values_only=True)]
    assert len(table) == 4 and "Percentage" in table[0]
    pdf = await manager.get(f"{BASE}/results/export", params={**params, "format": "pdf"})
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")
    assert (await manager.get(f"{BASE}/results/export", params={"format": "docx"})).status_code == 422


async def test_csv_export_neutralises_formulas(manager, signed_in, scene, sql):
    sql("UPDATE users SET name = %s WHERE id = %s", ("=HYPERLINK(1)", scene["students"]["c"]["id"]))
    exported = await manager.get(f"{BASE}/results/export", params={"assessment_id": scene["assessment_id"]})
    names = [r["Student Name"] for r in csv.DictReader(io.StringIO(exported.content.decode("utf-8-sig")))]
    assert not any(name.startswith("=") for name in names) and any("HYPERLINK" in name for name in names)


async def test_student_history_report_and_export(manager, scene):
    student = scene["students"]["a"]
    report = (await manager.get(f"{BASE}/students/{student['id']}")).json()
    assert report["student"]["member_id"] == student["member_id"]
    assert report["summary"]["completed"] == 1 and report["summary"]["average_percentage"] == 100
    assert report["assessments"][0]["result"]["obtained"] == 2 and report["assessments"][0]["result"]["passed"] is True
    assert [a["attempt_number"] for a in report["attempts"]] == [1]
    assert (await manager.get(f"{BASE}/students/{scene['students']['c']['id']}")).json()["summary"]["average_percentage"] is None
    assert (await manager.get(f"{BASE}/students/no-such-student")).status_code == 404
    csv_export = await manager.get(f"{BASE}/students/{student['id']}/export", params={"format": "csv"})
    assert csv_export.status_code == 200 and "Asha" in csv_export.content.decode("utf-8-sig")
    assert (await manager.get(f"{BASE}/students/{student['id']}/export", params={"format": "pdf"})).content.startswith(b"%PDF")


async def test_attempt_report_export_includes_keys_for_staff(manager, scene):
    attempt_id = scene["attempts"]["b"]
    csv_export = await manager.get(f"{BASE}/attempts/{attempt_id}/export", params={"format": "csv"})
    text = csv_export.content.decode("utf-8-sig")
    assert "Correct Answer" in text and "incorrect" in text and "Fail" in text
    xlsx = await manager.get(f"{BASE}/attempts/{attempt_id}/export", params={"format": "xlsx"})
    workbook = load_workbook(io.BytesIO(xlsx.content), read_only=True)
    assert workbook.sheetnames == ["Summary", "Questions"]
    assert (await manager.get(f"{BASE}/attempts/{attempt_id}/export")).content.startswith(b"%PDF")
    assert (await manager.get(f"{BASE}/attempts/missing/export")).status_code == 404


async def test_report_permissions_and_student_privacy(manager, scene, signed_in, sql, client):
    attempt_id = scene["attempts"]["a"]
    urls = [BASE, f"{BASE}/results", f"{BASE}/results/export", f"{BASE}/students/{scene['students']['a']['id']}",
            f"{BASE}/attempts/{attempt_id}/export"]
    for api in (scene["apis"]["a"], scene["apis"]["b"]):
        for url in urls:
            assert (await api.get(url)).status_code == 403, url
    evaluator, _ = await signed_in("evaluator")
    for url in urls:
        assert (await evaluator.get(url)).status_code == 403, url
    assert (await client.get(BASE)).status_code in (401, 403)
    exports = sql("SELECT count(*) FROM activity_logs WHERE action = 'assessment.report_exported'", fetch="one")[0]
    await manager.get(f"{BASE}/results/export")
    assert sql("SELECT count(*) FROM activity_logs WHERE action = 'assessment.report_exported'", fetch="one")[0] == exports + 1
    # Student endpoints still expose only {visible, obtained, max} after visibility and release.
    api = scene["apis"]["a"]
    await manager.post(f"/api/v1/admin/assessments/{scene['assessment_id']}/close")
    await manager.post(f"/api/v1/admin/assessments/{scene['assessment_id']}/release-results")
    await manager.post(f"/api/v1/admin/assessments/{scene['assessment_id']}/marks-visibility", json={"visible": True})
    assert (await api.get(f"/api/v1/student/attempts/{attempt_id}/result")).json() == {"visible": True, "obtained": 2, "max": 2}
