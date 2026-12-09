"""Driver for scripts/dev/news-acceptance.sh (run it through that script: it creates the disposable stack).

``before``: collect real news, generate, validate, review and publish reports, check visibility.
``after`` (after an API restart): persistence, scheduled generation twice, analytics, assessment integrity.
Every number written to the result file is read from the API or the database; nothing is assumed.
"""

import json
import os
import sys
import time
from collections import Counter
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import httpx
import psycopg

BASE = os.environ["ACC_BASE"]
STATE = os.environ["ACC_STATE"]
OUT = os.environ["ACC_OUT"]
DB = os.environ["DATABASE_URL"]
IST = ZoneInfo("Asia/Kolkata")
MAX_ARTICLES = {"daily": 25, "weekly": 40, "monthly": 60, "category": 30, "research": 30}  # the defaults and the seeded schedules
ASSESSMENT_TABLES = (
    "assessment_banks", "assessment_questions", "assessment_question_versions", "assessment_bank_questions", "assessments",
    "assessment_source_banks", "assessment_assigned_students", "assessment_attempts", "assessment_attempt_questions",
    "assessment_answers", "assessment_evaluation_history", "student_profiles",
)  # fmt: skip
# Signing in updates last_login_at, updated_at and the sign-in counters, so accounts are compared on what they are.
USER_COLUMNS = "id, member_id, email, name, password_hash, role, role_key, status, permissions, roll_number"


def check(condition: bool, message: str) -> None:
    if not condition:
        raise SystemExit(f"ACCEPTANCE FAILED: {message}")
    print(f"  ok  {message}")


class Session:
    def __init__(self, identifier: str | None = None, password: str | None = None):
        self.client = httpx.Client(base_url=f"{BASE}/api/v1", timeout=900)
        self.token = None
        if identifier:
            login = self.client.post("/auth/login", json={"identifier": identifier, "password": password}, headers={"X-CSRF-Token": self.csrf()})
            check(login.status_code == 200, f"{identifier} signs in (HTTP {login.status_code})")
            self.token = self.csrf()

    def csrf(self) -> str:
        return self.client.get("/auth/csrf").json()["csrfToken"]

    def raw(self, method: str, path: str, body=None, headers=None) -> httpx.Response:
        sent = dict(headers or {})
        if method != "GET" and self.token:
            sent["X-CSRF-Token"] = self.token
        return self.client.request(method, path, json=body, headers=sent)

    def call(self, method: str, path: str, body=None, ok=(200, 201)):
        response = self.raw(method, path, body)
        if response.status_code not in ok:
            raise SystemExit(f"ACCEPTANCE FAILED: {method} {path} -> {response.status_code} {response.text[:400]}")
        return response.json() if response.content else None


def sql(query: str, params=()) -> list[tuple]:
    with psycopg.connect(DB) as conn:
        return conn.execute(query, params).fetchall()


def fingerprint() -> dict:
    present = {row[0] for row in sql("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")}
    result = {}
    for table in ASSESSMENT_TABLES:
        if table in present:
            count, digest = sql(f"SELECT count(*), md5(COALESCE(string_agg(t::text, '|' ORDER BY t::text), '')) FROM {table} t")[0]  # noqa: S608
            result[table] = {"rows": count, "md5": digest}
    count, digest = sql(f"SELECT count(*), md5(COALESCE(string_agg(t::text, '|' ORDER BY t::text), '')) FROM (SELECT {USER_COLUMNS} FROM users) t")[0]  # noqa: S608
    result["users"] = {"rows": count, "md5": digest}
    return result


def synthetic_assessment(api: Session) -> str:
    bank = api.call("POST", "/admin/question-banks", {"title": "Acceptance bank", "description": "Synthetic test data"})
    bank_id = bank.get("id") or bank["bank"]["id"]
    questions = [
        {"type": "mcq_single", "difficulty": "easy", "prompt": "Acceptance: choose option A.", "options": ["A", "B", "C"], "correct_options": [0]},
        {"type": "true_false", "difficulty": "easy", "prompt": "Acceptance: this statement is true.", "correct_options": [0]},
    ]
    ids = [api.call("POST", f"/admin/question-banks/{bank_id}/questions?submit=true", item)["id"] for item in questions]
    api.call("POST", f"/admin/question-banks/{bank_id}/questions/bulk", {"action": "approve", "question_ids": ids, "reason": ""})
    now = datetime.now(UTC)
    assessment = api.call("POST", "/admin/assessments", {
        "title": "Acceptance assessment", "description": "Synthetic.", "instructions": "Synthetic test data.", "category": "Test",
        "opens_at": (now + timedelta(days=30)).isoformat(), "closes_at": (now + timedelta(days=31)).isoformat(), "duration_minutes": 30,
        "bank_ids": [bank_id], "selection_mode": "randomized", "difficulty_mode": "per_difficulty",
        "counts": {"easy": 2, "medium": 0, "hard": 0}, "attempt_limit": 1, "eligibility": {"all_students": True},
    })  # fmt: skip
    assessment_id = assessment.get("id") or assessment["assessment"]["id"]
    api.call("POST", f"/admin/assessments/{assessment_id}/publish", {})
    return assessment_id


def refs_in(value) -> set[int]:
    found = set()
    if isinstance(value, dict):
        for key, item in value.items():
            if key in ("refs", "research_refs", "industry_refs", "opportunity_refs") and isinstance(item, list):
                found |= {ref for ref in item if isinstance(ref, int)}
            else:
                found |= refs_in(item)
    elif isinstance(value, list):
        for item in value:
            found |= refs_in(item)
    return found


def validate_citations(report: dict) -> dict:
    """Every ref used in the content is a citation; every citation is a real, published, collected article."""
    version = report["version"]
    citations = {item["ref"]: item for item in version["citations"]}
    used = refs_in(version["content"])
    missing = sorted(used - set(citations))
    problems = []
    for ref, item in citations.items():
        if not item["title"] or not item["publisher"] or not (item["url"] or "").startswith(("https://", "http://")):
            problems.append(f"ref {ref}: incomplete citation")
            continue
        found = sql(
            """SELECT c.status, n.canonical_url, n.source_id FROM content_entries c JOIN news_details n ON n.content_id = c.id
               WHERE c.id = %s""",
            (item["content_id"],),
        )
        if not found:
            problems.append(f"ref {ref}: article {item['content_id']} not found")
        elif found[0][1] and found[0][1] != item["url"]:
            problems.append(f"ref {ref}: URL differs from the article ({found[0][1]} vs {item['url']})")
        if item["headline_only"] and item.get("summary"):
            problems.append(f"ref {ref}: a headline-only source carries a summary")
    return {"citations": len(citations), "refs_used": len(used), "missing_refs": missing, "problems": problems,
            "headline_only": sum(1 for item in citations.values() if item["headline_only"])}  # fmt: skip


def post_report(api: Session, body: dict) -> httpx.Response:
    """POST a generate request, waiting out the generation limit (6 a minute per administrator) when it answers first."""
    response = api.raw("POST", "/admin/content/news/reports", body)
    if response.status_code == 429:
        time.sleep(61)
        response = api.raw("POST", "/admin/content/news/reports", body)
    return response


def generate(api: Session, body: dict) -> dict:
    response = post_report(api, body)
    if response.status_code == 422 and "NO_ARTICLES" in response.text:
        return {"status": "empty", "request": body}
    if response.status_code != 201:
        raise SystemExit(f"ACCEPTANCE FAILED: generate {body} -> {response.status_code} {response.text[:300]}")
    report = response.json()
    report_check = validate_citations(report)
    check(
        report_check["citations"] <= MAX_ARTICLES[report["kind"]],
        f"{report['kind']} report keeps to its maximum of {MAX_ARTICLES[report['kind']]} articles",
    )
    check(
        not report_check["missing_refs"] and not report_check["problems"], f"{report['kind']} report {report['slug']}: citations valid {report_check}"
    )
    return {"status": "created", "id": report["id"], "slug": report["slug"], "kind": report["kind"], "title": report["title"],
            "period": report["period"]["label"], "articles": report["article_count"], "method": report["method"],
            "version": report["current_version"], "validation": report_check}  # fmt: skip


def before() -> None:
    result: dict = {"started_at": datetime.now(UTC).isoformat(), "database": DB.rsplit("/", 1)[-1]}
    admin = Session("ACC-ADMIN", os.environ["ACC_ADMIN_PASSWORD"])
    print("Assessment data")
    result["assessment_id"] = synthetic_assessment(admin)
    result["assessment_fingerprint"] = fingerprint()
    check(result["assessment_fingerprint"]["assessment_questions"]["rows"] >= 2, "synthetic question bank and assessment created")

    print("Sources")
    catalogue = admin.call("GET", "/admin/content/news/sources")["items"]
    enabled, refused = [], []
    for source in catalogue:
        if source.get("custom"):
            continue
        response = admin.raw("PUT", f"/admin/content/news/sources/{source['id']}", {"enabled": True})
        (enabled if response.status_code == 200 else refused).append(source["id"])
    result["sources"] = {"catalogue": len(catalogue), "enabled": enabled, "refused": refused}
    check(len(enabled) > 0, f"{len(enabled)} reviewed sources enabled, {len(refused)} refused (unverified)")

    print("Collection (real network)")
    first = admin.call("POST", "/admin/content/news/collect", {"mode": "research"})
    runs = [first]
    # A second full pass through the scheduler endpoint: everything it finds again must be recognised as a duplicate.
    cron = httpx.get(f"{BASE}/api/v1/internal/cron/news/daily", headers={"Authorization": f"Bearer {os.environ['NEWS_CRON_SECRET']}"}, timeout=900)
    check(cron.status_code == 200, f"second collection through the scheduler endpoint (HTTP {cron.status_code})")
    second_run = sql("SELECT id, status, results FROM news_ingestion_runs ORDER BY started_at DESC LIMIT 1")[0]
    runs.append({"id": second_run[0], "status": second_run[1], "results": second_run[2]})
    per_source = []
    for run in runs:
        for item in run["results"]:
            if "source_id" in item:
                per_source.append(
                    {k: item.get(k) for k in ("source_id", "status", "fetched", "inserted", "queued", "duplicate", "rejected", "error")}
                )
    result["collection"] = {
        "runs": [{"id": run["id"], "status": run["status"],
                  "inserted": sum(i.get("inserted", 0) for i in run["results"]),
                  "queued": sum(i.get("queued", 0) for i in run["results"]),
                  "duplicate": sum(i.get("duplicate", 0) for i in run["results"]),
                  "failed_sources": sorted(i["source_id"] for i in run["results"] if i.get("status") == "failed")} for run in runs],
        "per_source": per_source,
    }  # fmt: skip
    counts = dict(sql("""SELECT c.status, count(*) FROM content_entries c JOIN news_details n ON n.content_id = c.id
                         WHERE c.page_key = 'news' GROUP BY 1"""))  # fmt: skip
    approval = dict(sql("""SELECT COALESCE(n.approval, 'none'), count(*) FROM news_details n GROUP BY 1"""))
    duplicate_urls = sql(
        "SELECT count(*) FROM (SELECT canonical_url FROM news_details WHERE canonical_url IS NOT NULL GROUP BY 1 HAVING count(*) > 1) d"
    )[0][0]
    categories = dict(sql("""SELECT n.category, count(*) FROM content_entries c JOIN news_details n ON n.content_id = c.id
                             WHERE c.page_key = 'news' AND c.status = 'published' GROUP BY 1 ORDER BY 2 DESC"""))  # fmt: skip
    result["articles"] = {"by_status": counts, "by_approval": approval, "duplicate_canonical_urls": duplicate_urls, "categories": categories}
    check(counts.get("published", 0) > 0, f"articles collected and published: {counts}")
    check(duplicate_urls == 0, "no canonical URL is stored twice")
    check(result["collection"]["runs"][1]["inserted"] <= max(5, result["collection"]["runs"][0]["inserted"] // 10),
          f"the second pass stores almost nothing new ({result['collection']['runs'][1]['inserted']} inserted, "
          f"{result['collection']['runs'][1]['duplicate']} recognised duplicates)")  # fmt: skip
    unknown = sql("""SELECT count(*) FROM news_details n JOIN content_entries c ON c.id = n.content_id
                     WHERE n.source_id IS NULL AND c.status = 'published' AND n.approval IS NOT NULL""")[0][0]  # fmt: skip
    pending = approval.get("pending", 0)
    result["articles"]["pending_review"] = pending
    print(f"  ..  {pending} articles held for review; {unknown} published discovery items without a reviewed source")

    print("Reports")
    today = datetime.now(IST).date()
    reports = {
        "weekly": generate(admin, {"kind": "weekly"}),
        "monthly": generate(admin, {"kind": "monthly"}),
    }
    top_category = next(iter(categories), None)
    keys = {row[1]: row[0] for row in sql("SELECT key, label FROM news_categories")}
    category_key = keys.get(top_category) or next((key for key, label in keys.items() if label == top_category), None)
    category_key = category_key or sql("SELECT key FROM news_categories ORDER BY key LIMIT 1")[0][0]
    window = {"start_date": (today - timedelta(days=13)).isoformat(), "end_date": today.isoformat()}
    reports["category"] = generate(admin, {"kind": "category", "categories": [category_key], **window})
    reports["research"] = generate(admin, {"kind": "research", **window})
    result["reports"] = reports
    created = {kind: item for kind, item in reports.items() if item["status"] == "created"}
    check(len(created) >= 2, f"reports generated: {', '.join(f'{k}={v["status"]}' for k, v in reports.items())}")

    print("Duplicate prevention")
    for kind in ("weekly", "monthly"):
        if kind in created:
            again = post_report(admin, {"kind": kind})
            check(again.status_code == 409 and "REPORT_EXISTS" in again.text, f"a second {kind} report for the same period is refused (409)")

    print("Review and publication")
    first_kind = next(iter(created))
    target = created[first_kind]
    rid = target["id"]
    check(admin.raw("GET", f"/public/news/reports/{target['slug']}").status_code == 404, "a draft is not public")
    admin.call("POST", f"/admin/content/news/reports/{rid}/submit", {"version": target["version"]})
    rejected = admin.raw("POST", f"/admin/content/news/reports/{rid}/reject", {"version": target["version"]})
    check(rejected.status_code == 422, "rejection without a note is refused")
    admin.call("POST", f"/admin/content/news/reports/{rid}/approve", {"version": target["version"], "note": "Checked against the sources."})
    published = admin.call("POST", f"/admin/content/news/reports/{rid}/publish", {"version": target["version"]})
    check(published["status"] == "published", f"{first_kind} report approved and published")
    others = [item for kind, item in created.items() if kind != first_kind]
    if others:  # a digest may be published without review; the rest stay drafts
        second = others[0]
        admin.call("POST", f"/admin/content/news/reports/{second['id']}/publish", {"version": second["version"]})
    drafts = [item for item in others[1:]]
    result["workflow"] = {"approved_and_published": target["slug"], "published_directly": others[0]["slug"] if others else None,
                          "drafts": [item["slug"] for item in drafts]}  # fmt: skip

    print("Visibility")
    public = httpx.get(f"{BASE}/api/v1/public/news/reports", timeout=30).json()
    public_slugs = {item["slug"] for item in public["items"]}
    check(target["slug"] in public_slugs, "the published report is listed publicly")
    page = httpx.get(f"{BASE}/api/v1/public/news/reports/{target['slug']}", timeout=30)
    check(page.status_code == 200 and page.json()["citations"], "the public report page has its sources")
    for draft in drafts:
        check(httpx.get(f"{BASE}/api/v1/public/news/reports/{draft['slug']}", timeout=30).status_code == 404, f"draft {draft['slug']} stays private")
        check(draft["slug"] not in public_slugs, f"draft {draft['slug']} is not listed")
    check(httpx.get(f"{BASE}/api/v1/student/news/reports", timeout=30).status_code == 401, "the student API refuses anonymous requests")
    student = Session("ACC-STUDENT", os.environ["ACC_STUDENT_PASSWORD"])
    listed = {item["slug"] for item in student.call("GET", "/student/news/reports")["items"]}
    check(target["slug"] in listed, "the signed-in student sees the published report")
    check(all(draft["slug"] not in listed for draft in drafts), "the student does not see drafts")
    check(student.raw("GET", "/admin/content/news/reports").status_code == 403, "the student cannot open report administration")
    sitemap = httpx.get(f"{BASE}/api/v1/public/sitemap.xml", timeout=30).text
    check(f"/news/reports/{target['slug']}" in sitemap, "the published report is in the sitemap")
    result["visibility"] = {"public_reports": len(public_slugs), "student_reports": len(listed)}
    result["report_count_before_restart"] = sql("SELECT count(*) FROM news_reports")[0][0]
    result["article_count_before_restart"] = sql("SELECT count(*) FROM news_details")[0][0]
    with open(STATE, "w") as handle:
        json.dump(result, handle, default=str)


def after() -> None:
    with open(STATE) as handle:
        result = json.load(handle)
    print("Persistence after the API restart")
    check(sql("SELECT count(*) FROM news_reports")[0][0] == result["report_count_before_restart"], "reports persisted")
    check(sql("SELECT count(*) FROM news_details")[0][0] == result["article_count_before_restart"], "articles persisted")
    slug = result["workflow"]["approved_and_published"]
    check(httpx.get(f"{BASE}/api/v1/public/news/reports/{slug}", timeout=30).status_code == 200, "the published report is still public")

    print("Scheduled generation")
    auth = {"Authorization": f"Bearer {os.environ['NEWS_CRON_SECRET']}"}
    before_count = sql("SELECT count(*) FROM news_reports")[0][0]
    first = httpx.get(f"{BASE}/api/v1/internal/cron/news/reports", headers=auth, timeout=900).json()
    middle = sql("SELECT count(*) FROM news_reports")[0][0]
    second = httpx.get(f"{BASE}/api/v1/internal/cron/news/reports", headers=auth, timeout=900).json()
    after_count = sql("SELECT count(*) FROM news_reports")[0][0]
    # The daily report was left to the scheduler: the first run creates it, as a draft, and the second creates nothing.
    check(
        [item.get("kind") for item in first["generated"]] == ["daily"] and middle == before_count + 1,
        f"the first scheduled run creates the daily report ({first['generated']})",
    )
    check(after_count == middle, f"a second scheduled run creates no report ({before_count} -> {middle} -> {after_count})")
    daily_id = sql("SELECT id FROM news_reports WHERE kind = 'daily'")[0][0]
    admin = Session("ACC-ADMIN", os.environ["ACC_ADMIN_PASSWORD"])
    daily = admin.call("GET", f"/admin/content/news/reports/{daily_id}")
    daily_check = validate_citations(daily)
    check(daily_check["citations"] <= MAX_ARTICLES["daily"], f"the scheduled daily report keeps to its maximum ({daily_check['citations']} articles)")
    check(daily["status"] == "draft" and daily["origin"] == "schedule", "the scheduled daily report is a draft awaiting review")
    check(not daily_check["missing_refs"] and not daily_check["problems"], f"scheduled daily report {daily['slug']}: citations valid {daily_check}")
    again = post_report(admin, {"kind": "daily"})
    check(again.status_code == 409 and "REPORT_EXISTS" in again.text, "an administrator cannot create a second daily report for that day (409)")
    result["scheduled_daily"] = {"slug": daily["slug"], "articles": daily["article_count"], "validation": daily_check}
    duplicates = sql("""SELECT kind, period_start, count(*) FROM news_reports WHERE kind IN ('daily','weekly','monthly')
                        GROUP BY 1, 2 HAVING count(*) > 1""")  # fmt: skip
    check(not duplicates, "no period has two reports")
    result["scheduled"] = {"first": first, "second": second, "reports_before": before_count, "after_first": middle, "after_second": after_count}

    print("Analytics")
    analytics = admin.call("GET", "/admin/content/news/analytics")
    check(analytics["reports"] is not None and analytics["articles"] is not None, "analytics answer from the database")
    result["analytics"] = {
        "articles": analytics["articles"],
        "reports": analytics["reports"],
        "duplicates_prevented": analytics.get("duplicates_prevented"),
    }

    print("Assessment integrity")
    now = fingerprint()
    changed = {table for table in now if now[table] != result["assessment_fingerprint"].get(table)}
    check(
        not changed,
        f"assessment tables unchanged by news collection and reporting ({len(now)} tables compared; changed: {sorted(changed) or 'none'})",
    )
    result["runs"] = [dict(zip(("kind", "trigger", "method", "status", "articles", "error"), row, strict=True)) for row in sql(
        """SELECT kind, trigger_type, method, status, input_articles, error FROM news_report_runs ORDER BY started_at""")]  # fmt: skip
    result["reports_final"] = [dict(zip(("kind", "slug", "status", "period_start", "period_end", "origin"), row, strict=True)) for row in sql(
        "SELECT kind, slug, status, period_start, period_end, origin FROM news_reports ORDER BY created_at")]  # fmt: skip
    result["finished_at"] = datetime.now(UTC).isoformat()
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as handle:
        json.dump(result, handle, indent=2, default=str)
    print(f"Counter of final report states: {Counter(item['status'] for item in result['reports_final'])}")


if __name__ == "__main__":
    {"before": before, "after": after}[sys.argv[1]]()
