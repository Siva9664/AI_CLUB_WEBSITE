"""Report generation, versions, the review and publication workflow, schedules and reads.

Workflow (``news_reports.status`` describes the working version, ``published_version`` what the public sees)::

    draft --submit--> in_review --approve--> approved --publish--> published
      ^                    |  \\--reject--> rejected --(edit/regenerate/submit)
      |                    v
      +---- edit / regenerate (any state but archived): a new version, back to draft; the published version stays
            public until the new one is published

    published --unpublish--> unpublished (no longer public);  any --archive--> archived (public archive only if it
    had been published);  archived --restore--> published or draft

A version containing narrative (LLM) text is published only after an explicit approval. A headline digest may be
published directly by an administrator, or automatically when its schedule says so.

Generation never holds a database transaction open while waiting for a provider, and a daily, weekly or monthly
report is created at most once per period (unique index; a concurrent duplicate is detected and skipped).
"""

import secrets
import time
import uuid
from datetime import UTC, date, datetime, timedelta
from datetime import time as clock
from typing import Any

from fastapi import HTTPException

from app.core.audit import audit
from app.core.config import settings
from app.core.database import Executor, as_json, execute, from_json, one, rows, scalar
from app.services.content.common import envelope, iso, like, page_params
from app.services.news.categories import category_key
from app.services.news.queries import category_label
from app.services.news.reports import builder, evidence, narrative, periods, validate
from app.workers.scheduler import IST

KINDS = ("daily", "weekly", "monthly", "category", "research")
STATUSES = ("draft", "in_review", "approved", "rejected", "published", "unpublished", "archived")
METHODS = ("digest", "narrative")
ACTIONS = ("submit", "approve", "reject", "publish", "unpublish", "archive", "restore")
DEFAULT_MAX = {"daily": 25, "weekly": 40, "monthly": 60, "category": 30, "research": 30}
MAX_ARTICLES = 100
ADMIN_BUDGET_SECONDS = 80  # a narrative requested from the admin screen must finish inside Nginx's 120 s proxy timeout
SCHEDULER_BUDGET_SECONDS = 240


def fail(status: int, message: str, code: str) -> HTTPException:
    if status == 422:
        return HTTPException(status_code=422, detail={"error": message, "code": code, "issues": [message]})
    return HTTPException(status_code=status, detail=message, headers={"X-Error-Code": code})


# ── Request parsing ──────────────────────────────────────────────────────────


def _parse_day(value: Any, field: str) -> date:
    try:
        return date.fromisoformat(str(value))
    except (TypeError, ValueError):
        raise fail(422, f"{field}: use a date such as 2026-12-08.", "VALIDATION_ERROR") from None


async def request_scope(db: Executor, kind: str, body: dict, now: datetime | None = None) -> tuple[periods.Period, dict, str | None]:
    """``(period, scope, category label)`` from an administrator's generate or preview request (422 when invalid)."""
    now = now or datetime.now(UTC)
    if kind not in KINDS:
        raise fail(422, "Unknown report type.", "VALIDATION_ERROR")
    today = now.astimezone(IST).date()
    if kind in periods.PERIODIC:
        period = periods.containing(kind, _parse_day(body["date"], "Date")) if body.get("date") else periods.previous_completed(kind, now)
        if period.end > now:
            raise fail(422, "Choose a period that has ended: reports cover completed days, weeks and months.", "PERIOD_NOT_COMPLETE")
    else:
        if not body.get("start_date") or not body.get("end_date"):
            raise fail(422, "Choose a start and an end date.", "VALIDATION_ERROR")
        first, last = _parse_day(body["start_date"], "Start date"), _parse_day(body["end_date"], "End date")
        if last > today:
            raise fail(422, "The end date cannot be in the future.", "VALIDATION_ERROR")
        try:
            period = periods.custom(kind, first, last)
        except ValueError as error:
            raise fail(422, str(error), "VALIDATION_ERROR") from None
    keys = body.get("categories") or []
    if not isinstance(keys, list) or len(keys) > 10 or not all(isinstance(key, str) and 0 < len(key) <= 60 for key in keys):
        raise fail(422, "Choose at most 10 categories.", "VALIDATION_ERROR")
    if kind == "category" and not keys:
        raise fail(422, "Choose the category the report covers.", "VALIDATION_ERROR")
    labels = []
    for key in dict.fromkeys(keys):
        found = await scalar(db, "SELECT label FROM news_categories WHERE key = :key", {"key": key})
        label = found or await category_label(db, key)
        if label == key and not found:
            raise fail(422, f"Unknown category {key}.", "VALIDATION_ERROR")
        labels.append(label)
    sources = body.get("sources") or []
    if not isinstance(sources, list) or len(sources) > 50 or not all(isinstance(item, str) and 0 < len(item) <= 60 for item in sources):
        raise fail(422, "Choose at most 50 publishers.", "VALIDATION_ERROR")
    sources = list(dict.fromkeys(sources))
    if sources:
        known = await scalar(db, "SELECT count(*) FROM news_sources WHERE id = ANY(:ids)", {"ids": sources})
        if int(known or 0) != len(sources):
            raise fail(422, "Unknown publisher in the selection.", "VALIDATION_ERROR")
    limit = body.get("max_articles") or DEFAULT_MAX[kind]
    if not isinstance(limit, int) or isinstance(limit, bool) or not 5 <= limit <= MAX_ARTICLES:
        raise fail(422, f"Maximum articles: a whole number from 5 to {MAX_ARTICLES}.", "VALIDATION_ERROR")
    scope = {"categories": labels, "category_keys": [category_key(label) for label in labels], "sources": sources, "max_articles": limit}
    return period, scope, (labels[0] if len(labels) == 1 else None)


def request_method(body: dict) -> str:
    method = body.get("method") or "digest"
    if method not in METHODS:
        raise fail(422, "Method: digest or narrative.", "VALIDATION_ERROR")
    if method == "narrative" and not narrative.configured():
        raise fail(422, "No narrative provider is configured on the server (NEWS_REPORT_PROVIDER); use the headline digest.", "NO_PROVIDER")
    return method


def request_title(body: dict) -> str | None:
    title = body.get("title")
    if title in (None, ""):
        return None
    if not isinstance(title, str) or not 3 <= len(title.strip()) <= 200:
        raise fail(422, "Title: 3 to 200 characters.", "VALIDATION_ERROR")
    return title.strip()


# ── Generation ───────────────────────────────────────────────────────────────


async def llm_calls_last_day(db: Executor) -> int:
    used = await scalar(db, "SELECT COALESCE(SUM((detail->>'calls')::int), 0) FROM news_report_runs WHERE started_at > NOW() - INTERVAL '24 hours'")
    return int(used or 0)


async def _start_run(db: Executor, period: periods.Period, trigger: str, method: str, actor_id: str | None, detail: dict | None = None) -> str:
    run_id = str(uuid.uuid4())
    await execute(
        db,
        """INSERT INTO news_report_runs (id, kind, period_start, period_end, trigger_type, requested_method, actor_id, detail)
           VALUES (:id, :kind, :start, :end, :trigger, :method, :actor, CAST(:detail AS jsonb))""",
        {
            "id": run_id,
            "kind": period.kind,
            "start": period.start,
            "end": period.end,
            "trigger": trigger,
            "method": method,
            "actor": actor_id,
            "detail": as_json(detail or {}),
        },
    )
    await db.commit()
    return run_id


async def _finish_run(
    db: Executor,
    run_id: str,
    status: str,
    *,
    started: float,
    report_id: str | None = None,
    method: str | None = None,
    outcome: narrative.Outcome | None = None,
    input_articles: int = 0,
    error: str | None = None,
    detail: dict | None = None,
) -> None:
    extra = dict(detail or {})
    message = error or (outcome.error if outcome else None)
    if outcome:
        extra.update({"calls": outcome.calls, "dropped": outcome.dropped[:20]})
    await execute(
        db,
        """UPDATE news_report_runs SET status = :status, report_id = :report, method = :method, provider = :provider, model = :model,
             input_articles = :articles, input_tokens = :tokens_in, output_tokens = :tokens_out, duration_ms = :duration,
             error = :error, detail = detail || CAST(:detail AS jsonb), finished_at = NOW() WHERE id = :id""",
        {
            "id": run_id,
            "status": status,
            "report": report_id,
            "method": method,
            "provider": outcome.provider if outcome else None,
            "model": outcome.model if outcome else None,
            "articles": input_articles,
            "tokens_in": outcome.input_tokens if outcome and outcome.calls else None,
            "tokens_out": outcome.output_tokens if outcome and outcome.calls else None,
            "duration": int((time.monotonic() - started) * 1000),
            "error": message[:500] if message else None,
            "detail": as_json(extra),
        },
    )


def _previous(period: periods.Period) -> tuple[datetime, datetime]:
    if period.kind in periods.PERIODIC:
        before = periods.containing(period.kind, period.first_day - timedelta(days=1))
        return before.start, before.end
    return period.start - (period.end - period.start), period.start


async def build(
    db: Executor, period: periods.Period, scope: dict, method: str, title: str, *, budget_seconds: float
) -> tuple[dict, list[dict], narrative.Outcome | None, int] | None:
    """``(content, citations, narrative outcome, articles in the period)``, or None when the period has no articles."""
    filters = {"categories": scope.get("categories") or None, "sources": scope.get("sources") or None, "research_only": period.kind == "research"}
    ranked = await evidence.load(db, period.start, period.end, **filters)
    if not ranked:
        return None
    before_start, before_end = _previous(period)
    previous = await evidence.category_counts(db, before_start, before_end, **filters)
    content, citations = builder.build(
        period,
        ranked,
        int(scope.get("max_articles") or DEFAULT_MAX[period.kind]),
        previous_counts=previous,
        truncated=len(ranked) >= evidence.POOL_LIMIT,
    )
    outcome = None
    if method == "narrative":
        calls_left = settings.news_report_daily_llm_calls - await llm_calls_last_day(db)
        await db.commit()  # no transaction stays open while the provider works
        outcome = await narrative.write(title, content["period"]["label"], citations, calls_left=calls_left, budget_seconds=budget_seconds)
        if outcome.sections:
            content.update(outcome.sections)
            content["method"] = "narrative"
            content["model"] = {"provider": outcome.provider, "model": outcome.model}
    return content, citations, outcome, len(ranked)


async def _unique_slug(db: Executor, period: periods.Period) -> str:
    base = periods.slug_base(period)
    if period.kind in periods.PERIODIC:
        return base
    for _ in range(5):
        slug = f"{base}-{secrets.token_hex(3)}"
        if not await scalar(db, "SELECT 1 FROM news_reports WHERE slug = :slug", {"slug": slug}):
            return slug
    raise fail(409, "Could not choose a unique address for the report. Try again.", "SLUG_TAKEN")


async def _insert_version(
    db: Executor,
    report_id: str,
    version: int,
    title: str,
    content: dict,
    method: str,
    *,
    is_narrative: bool,
    actor_id: str | None,
    citations: list[dict] | None = None,
    copy_from: int | None = None,
    note: str | None = None,
) -> None:
    model = content.get("model") or {}
    await execute(
        db,
        """INSERT INTO news_report_versions (report_id, version, title, content, method, narrative, provider, model, article_count, note, created_by)
           VALUES (:id, :version, :title, CAST(:content AS jsonb), :method, :narrative, :provider, :model, :count, :note, :actor)""",
        {
            "id": report_id,
            "version": version,
            "title": title,
            "content": as_json(content),
            "method": method,
            "narrative": is_narrative,
            "provider": model.get("provider"),
            "model": model.get("model"),
            "count": int((content.get("statistics") or {}).get("cited") or 0),
            "note": note,
            "actor": actor_id,
        },
    )
    if citations:
        await execute(
            db,
            """INSERT INTO news_report_citations (report_id, version, ref, content_id, title, url, publisher, published_at, category, evidence,
                 summary, headline_only)
               VALUES (:report, :version, :ref, :content_id, :title, :url, :publisher, :published_at, :category, :evidence, :summary,
                 :headline_only)""",
            [
                {
                    "report": report_id,
                    "version": version,
                    "ref": item["ref"],
                    "content_id": item["content_id"],
                    "title": item["title"],
                    "url": item["url"],
                    "publisher": item["publisher"],
                    "published_at": item["published_at"],
                    "category": item["category"],
                    "evidence": item["evidence"],
                    "summary": item["summary"],
                    "headline_only": item["headline_only"],
                }
                for item in citations
            ],
        )
    elif copy_from is not None:
        await execute(
            db,
            """INSERT INTO news_report_citations (report_id, version, ref, content_id, title, url, publisher, published_at, category, evidence,
                 summary, headline_only)
               SELECT report_id, :version, ref, content_id, title, url, publisher, published_at, category, evidence, summary, headline_only
               FROM news_report_citations WHERE report_id = :report AND version = :from""",
            {"report": report_id, "version": version, "from": copy_from},
        )


async def period_report(db: Executor, period: periods.Period) -> dict | None:
    return await one(
        db,
        "SELECT id, slug, status FROM news_reports WHERE kind = :kind AND period_start = :start AND period_end = :end",
        {"kind": period.kind, "start": period.start, "end": period.end},
    )


async def generate(
    db: Executor,
    period: periods.Period,
    scope: dict,
    method: str,
    *,
    trigger: str,
    actor_id: str | None,
    title: str | None = None,
    category: str | None = None,
    auto_publish: bool = False,
) -> dict:
    """Create a report. Returns ``{"status": "created" | "duplicate" | "empty", "report_id"?, "run_id"}``.

    The caller commits nothing: runs and the report are committed here."""
    existing = await period_report(db, period) if period.kind in periods.PERIODIC else None
    if existing:
        return {"status": "duplicate", "report_id": existing["id"], "slug": existing["slug"], "run_id": None}
    title = title or periods.default_title(period, category)
    run_id = await _start_run(db, period, trigger, method, actor_id, {"scope": scope})
    started = time.monotonic()
    budget = SCHEDULER_BUDGET_SECONDS if trigger == "scheduler" else ADMIN_BUDGET_SECONDS
    try:
        built = await build(db, period, scope, method, title, budget_seconds=budget)
    except Exception as error:
        await db.rollback()
        await _finish_run(db, run_id, "failed", started=started, error=f"{type(error).__name__}: {error}")
        await db.commit()
        raise
    if built is None:
        await _finish_run(db, run_id, "skipped", started=started, error="No published articles in this period and scope.")
        await db.commit()
        return {"status": "empty", "run_id": run_id}
    content, citations, outcome, total = built
    actual = content["method"]
    content = builder.stamp(content, datetime.now(UTC))
    report_id = str(uuid.uuid4())
    slug = await _unique_slug(db, period)
    publish = auto_publish and actual == "digest"
    created = await scalar(
        db,
        """INSERT INTO news_reports (id, slug, kind, title, period_start, period_end, scope, origin, status, current_version,
             published_version, created_by, published_at)
           VALUES (:id, :slug, :kind, :title, :start, :end, CAST(:scope AS jsonb), :origin, :status, 1, :published, :actor,
             CASE WHEN :publish THEN NOW() END)
           ON CONFLICT DO NOTHING RETURNING id""",
        {
            "id": report_id,
            "slug": slug,
            "kind": period.kind,
            "title": title,
            "start": period.start,
            "end": period.end,
            "scope": as_json(scope),
            "origin": "schedule" if trigger == "scheduler" else "admin",
            "status": "published" if publish else "draft",
            "published": 1 if publish else None,
            "actor": actor_id,
            "publish": publish,
        },
    )
    if not created:  # another run created this period's report meanwhile
        await db.rollback()
        await _finish_run(db, run_id, "skipped", started=started, error="A report for this period already exists.", outcome=outcome)
        await db.commit()
        existing = await period_report(db, period)
        return {
            "status": "duplicate",
            "report_id": existing["id"] if existing else None,
            "slug": existing["slug"] if existing else None,
            "run_id": run_id,
        }
    await _insert_version(db, report_id, 1, title, content, actual, is_narrative=actual == "narrative", actor_id=actor_id, citations=citations)
    status = "fallback" if method == "narrative" and actual != "narrative" else "succeeded"
    await _finish_run(db, run_id, status, started=started, report_id=report_id, method=actual, outcome=outcome, input_articles=total)
    await audit(
        db,
        actor_id,
        "news.report.generated",
        "news_report",
        report_id,
        {"kind": period.kind, "slug": slug, "method": actual, "trigger": trigger, "auto_published": publish, "articles": len(citations)},
    )
    await db.commit()
    return {
        "status": "created",
        "report_id": report_id,
        "slug": slug,
        "run_id": run_id,
        "method": actual,
        "fallback_reason": outcome.error if outcome and status == "fallback" else None,
    }


async def preview(db: Executor, period: periods.Period, scope: dict, method: str, *, actor_id: str, title: str | None, category: str | None) -> dict:
    """The report as it would be generated now, without storing it (a narrative preview is logged as a run: it costs)."""
    title = title or periods.default_title(period, category)
    run_id = await _start_run(db, period, "admin", method, actor_id, {"preview": True, "scope": scope}) if method == "narrative" else None
    started = time.monotonic()
    built = await build(db, period, scope, method, title, budget_seconds=ADMIN_BUDGET_SECONDS)
    if built is None:
        if run_id:
            await _finish_run(db, run_id, "skipped", started=started, error="No published articles in this period and scope.")
            await db.commit()
        raise fail(422, "No published articles match this period and scope.", "NO_ARTICLES")
    content, citations, outcome, total = built
    if run_id:
        status = "succeeded" if content["method"] == "narrative" else "fallback"
        await _finish_run(db, run_id, status, started=started, method=content["method"], outcome=outcome, input_articles=total)
        await db.commit()
    return {
        "title": title,
        "kind": period.kind,
        "period": content["period"],
        "content": builder.stamp(content, datetime.now(UTC)),
        "citations": [_citation_view(item) for item in citations],
        "method": content["method"],
        "fallback_reason": outcome.error if outcome and content["method"] != "narrative" else None,
    }


# ── Versions and workflow ────────────────────────────────────────────────────


async def _locked(db: Executor, report_id: str) -> dict:
    report = await one(db, "SELECT * FROM news_reports WHERE id = :id FOR UPDATE", {"id": report_id})
    if not report:
        raise fail(404, "Report not found.", "NOT_FOUND")
    return report


def _expect(report: dict, version: int | None) -> None:
    if version is not None and version != report["current_version"]:
        raise fail(409, "The report changed since you opened it. Reload it and review the latest version.", "VERSION_CHANGED")


async def regenerate(db: Executor, report_id: str, method: str, actor_id: str, version: int | None = None) -> dict:
    report = await one(db, "SELECT * FROM news_reports WHERE id = :id", {"id": report_id})
    if not report:
        raise fail(404, "Report not found.", "NOT_FOUND")
    if report["status"] == "archived":
        raise fail(409, "Restore the report from the archive before regenerating it.", "REPORT_ARCHIVED")
    _expect(report, version)
    period = periods.Period(report["kind"], report["period_start"], report["period_end"])
    scope = from_json(report["scope"], {}) or {}
    run_id = await _start_run(db, period, "admin", method, actor_id, {"regenerate": report_id})
    started = time.monotonic()
    try:
        built = await build(db, period, scope, method, report["title"], budget_seconds=ADMIN_BUDGET_SECONDS)
    except Exception as error:
        await db.rollback()
        await _finish_run(db, run_id, "failed", started=started, report_id=report_id, error=f"{type(error).__name__}: {error}")
        await db.commit()
        raise
    if built is None:
        await _finish_run(db, run_id, "skipped", started=started, report_id=report_id, error="No published articles in this period any more.")
        await db.commit()
        raise fail(409, "No published articles remain in this report's period and scope.", "NO_ARTICLES")
    content, citations, outcome, total = built
    content = builder.stamp(content, datetime.now(UTC))
    locked = await _locked(db, report_id)
    if locked["current_version"] != report["current_version"] or locked["status"] == "archived":
        await db.rollback()
        await _finish_run(db, run_id, "skipped", started=started, report_id=report_id, error="The report changed during generation.", outcome=outcome)
        await db.commit()
        raise fail(409, "The report changed while it was being regenerated. Reload it and try again.", "VERSION_CHANGED")
    new_version = locked["current_version"] + 1
    actual = content["method"]
    await _insert_version(
        db,
        report_id,
        new_version,
        locked["title"],
        content,
        actual,
        is_narrative=actual == "narrative",
        actor_id=actor_id,
        citations=citations,
        note="Regenerated",
    )
    await execute(
        db,
        """UPDATE news_reports SET current_version = :version, status = 'draft', reviewed_by = NULL, reviewed_at = NULL, review_note = NULL,
             updated_at = NOW() WHERE id = :id""",
        {"id": report_id, "version": new_version},
    )
    status = "fallback" if method == "narrative" and actual != "narrative" else "succeeded"
    await _finish_run(db, run_id, status, started=started, report_id=report_id, method=actual, outcome=outcome, input_articles=total)
    await audit(db, actor_id, "news.report.regenerated", "news_report", report_id, {"version": new_version, "method": actual})
    await db.commit()
    return {"version": new_version, "method": actual, "fallback_reason": outcome.error if outcome and status == "fallback" else None}


async def edit(db: Executor, report_id: str, body: dict, actor_id: str) -> dict:
    """A corrected version: title, text sections and editor's note. Citations are kept; every statement must cite them."""
    report = await _locked(db, report_id)
    if report["status"] == "archived":
        raise fail(409, "Restore the report from the archive before editing it.", "REPORT_ARCHIVED")
    _expect(report, body.get("version"))
    base = await one(
        db,
        "SELECT content, narrative FROM news_report_versions WHERE report_id = :id AND version = :version",
        {"id": report_id, "version": report["current_version"]},
    )
    refs = {
        int(row["ref"])
        for row in await rows(
            db,
            "SELECT ref FROM news_report_citations WHERE report_id = :id AND version = :version",
            {"id": report_id, "version": report["current_version"]},
        )
    }
    changes = validate.edited_sections(body, refs)
    title = request_title(body) or report["title"]
    if not changes and title == report["title"]:
        raise fail(422, "Nothing to save: change the title, a section or the editor's note.", "VALIDATION_ERROR")
    content = {**(from_json(base["content"], {}) or {}), **changes, "edited_at": datetime.now(UTC).isoformat()}
    new_version = report["current_version"] + 1
    await _insert_version(
        db,
        report_id,
        new_version,
        title,
        content,
        "edited",
        is_narrative=bool(base["narrative"]),
        actor_id=actor_id,
        copy_from=report["current_version"],
        note=(str(body.get("note") or "").strip()[:500] or "Edited"),
    )
    await execute(
        db,
        """UPDATE news_reports SET title = :title, current_version = :version, status = 'draft', reviewed_by = NULL, reviewed_at = NULL,
             review_note = NULL, updated_at = NOW() WHERE id = :id""",
        {"id": report_id, "version": new_version, "title": title},
    )
    await audit(db, actor_id, "news.report.edited", "news_report", report_id, {"version": new_version, "sections": sorted(changes)})
    return {"version": new_version}


TRANSITIONS = {
    "submit": ({"draft", "rejected", "unpublished"}, "in_review"),
    "approve": ({"in_review"}, "approved"),
    "reject": ({"in_review", "approved"}, "rejected"),
    "publish": ({"approved"}, "published"),
    "unpublish": ({"published"}, "unpublished"),
    "archive": ({"draft", "in_review", "approved", "rejected", "published", "unpublished"}, "archived"),
    "restore": ({"archived"}, None),
}
LABELS = {"in_review": "waiting for review", "approved": "approved", "rejected": "rejected", "published": "published", "draft": "a draft",
          "unpublished": "unpublished", "archived": "archived"}  # fmt: skip
DONE = {"submit": "submitted for review", "approve": "approved", "reject": "rejected", "publish": "published", "unpublish": "unpublished",
        "archive": "archived", "restore": "restored"}  # fmt: skip


async def transition(db: Executor, report_id: str, action: str, actor_id: str, *, note: str | None = None, version: int | None = None) -> dict:
    report = await _locked(db, report_id)
    _expect(report, version)
    allowed, target = TRANSITIONS[action]
    narrative_version = bool(
        await scalar(
            db,
            "SELECT narrative FROM news_report_versions WHERE report_id = :id AND version = :version",
            {"id": report_id, "version": report["current_version"]},
        )
    )
    status = report["status"]
    # A digest (no narrative text) may be published by an administrator without a separate approval step.
    if action == "publish" and not narrative_version:
        allowed = allowed | {"draft", "in_review", "unpublished"}
    if action == "unpublish" and report["published_version"] is not None and status not in ("archived", "unpublished"):
        allowed = allowed | {status}
    if status not in allowed:
        if action == "publish" and narrative_version:
            raise fail(409, "This version contains AI-written narrative: it must be approved before it is published.", "APPROVAL_REQUIRED")
        raise fail(409, f"A report that is {LABELS.get(status, status)} cannot be {DONE[action]}.", "INVALID_TRANSITION")
    note = (note or "").strip()[:1000] or None
    if action == "reject" and not note:
        raise fail(422, "Say why the report is rejected, so that the editor can correct it.", "VALIDATION_ERROR")
    params: dict[str, Any] = {"id": report_id, "actor": actor_id, "note": note}
    if action == "submit":
        sql = "status = 'in_review'"
    elif action == "approve":
        sql = "status = 'approved', reviewed_by = :actor, reviewed_at = NOW(), review_note = :note"
    elif action == "reject":
        sql = "status = 'rejected', reviewed_by = :actor, reviewed_at = NOW(), review_note = :note"
    elif action == "publish":
        sql = """status = 'published', published_version = current_version, published_by = :actor, published_at = NOW(),
                 reviewed_by = COALESCE(reviewed_by, :actor), reviewed_at = COALESCE(reviewed_at, NOW())"""
    elif action == "unpublish":
        sql = "status = 'unpublished', published_version = NULL"
    elif action == "archive":
        sql = "status = 'archived', archived_at = NOW()"
    else:  # restore
        sql = "status = CASE WHEN published_version IS NULL THEN 'draft' ELSE 'published' END, archived_at = NULL"
    await execute(db, f"UPDATE news_reports SET {sql}, updated_at = NOW() WHERE id = :id", params)
    await audit(db, actor_id, f"news.report.{action}", "news_report", report_id, {"from": status, "version": report["current_version"], "note": note})
    return {"status": target or await scalar(db, "SELECT status FROM news_reports WHERE id = :id", {"id": report_id})}


# ── Reads ────────────────────────────────────────────────────────────────────

REPORT_COLUMNS = """r.id, r.slug, r.kind, r.title, r.period_start, r.period_end, r.scope, r.origin, r.status, r.current_version,
  r.published_version, r.review_note, r.reviewed_at, r.published_at, r.archived_at, r.created_at, r.updated_at,
  cu.name AS created_by_name, ru.name AS reviewed_by_name, pu.name AS published_by_name"""
REPORT_JOINS = """LEFT JOIN users cu ON cu.id = r.created_by LEFT JOIN users ru ON ru.id = r.reviewed_by
  LEFT JOIN users pu ON pu.id = r.published_by"""


def _period_view(row: dict) -> dict:
    period = periods.Period(row["kind"], row["period_start"], row["period_end"])
    return {"start": iso(period.start), "end": iso(period.end), "label": periods.label(period), "timezone": "Asia/Kolkata",
            "first_day": period.first_day.isoformat(), "last_day": period.last_day.isoformat()}  # fmt: skip


def _summary_text(content: dict) -> str:
    for item in content.get("executive_summary") or []:
        if item.get("text"):
            return item["text"]
    return ""


def _report_view(row: dict, *, admin: bool) -> dict:
    content = from_json(row.get("v_content"), {}) or {}
    scope = from_json(row.get("scope"), {}) or {}
    view = {
        "id": row["id"],
        "slug": row["slug"],
        "kind": row["kind"],
        "title": row.get("v_title") or row["title"],
        "period": _period_view(row),
        "summary": _summary_text(content),
        "method": content.get("method") or "digest",
        "narrative": bool(row.get("v_narrative")),
        "article_count": int(row.get("v_article_count") or 0),
        "categories": scope.get("category_keys") or [],
        "published_at": iso(row.get("published_at")),
        "archived": row["status"] == "archived",
    }
    if admin:
        view.update(
            {
                "status": row["status"],
                "origin": row["origin"],
                "scope": scope,
                "current_version": row["current_version"],
                "published_version": row["published_version"],
                "version_method": row.get("v_method"),
                "review_note": row.get("review_note"),
                "reviewed_at": iso(row.get("reviewed_at")),
                "reviewed_by_name": row.get("reviewed_by_name"),
                "published_by_name": row.get("published_by_name"),
                "created_by_name": row.get("created_by_name"),
                "created_at": iso(row.get("created_at")),
                "updated_at": iso(row.get("updated_at")),
                "archived_at": iso(row.get("archived_at")),
            }
        )
    return view


def _citation_view(item: dict) -> dict:
    return {
        "ref": int(item["ref"]),
        "content_id": item.get("content_id"),
        "title": item["title"],
        "url": item.get("url"),
        "publisher": item["publisher"],
        "published_at": iso(item.get("published_at")),
        "category": item.get("category"),
        "evidence": item["evidence"],
        "summary": item.get("summary"),
        "headline_only": bool(item.get("headline_only")),
    }


async def _version(db: Executor, report_id: str, version: int) -> dict | None:
    row = await one(
        db,
        """SELECT v.version, v.title, v.content, v.method, v.narrative, v.provider, v.model, v.article_count, v.note, v.created_at,
             u.name AS created_by_name
           FROM news_report_versions v LEFT JOIN users u ON u.id = v.created_by WHERE v.report_id = :id AND v.version = :version""",
        {"id": report_id, "version": version},
    )
    if not row:
        return None
    citations = await rows(
        db,
        """SELECT ref, content_id, title, url, publisher, published_at, category, evidence, summary, headline_only
           FROM news_report_citations WHERE report_id = :id AND version = :version ORDER BY ref""",
        {"id": report_id, "version": version},
    )
    return {
        "version": row["version"],
        "title": row["title"],
        "content": from_json(row["content"], {}) or {},
        "method": row["method"],
        "narrative": bool(row["narrative"]),
        "provider": row["provider"],
        "model": row["model"],
        "article_count": row["article_count"],
        "note": row["note"],
        "created_at": iso(row["created_at"]),
        "created_by_name": row["created_by_name"],
        "citations": [_citation_view(item) for item in citations],
    }


async def admin_list(db: Executor, *, status: str | None, kind: str | None, q: str | None, page: int, page_size: int) -> dict:
    page, page_size, offset = page_params(page, page_size, 100)
    clauses, params = ["TRUE"], {}
    if status:
        clauses.append("r.status = :status")
        params["status"] = status
    if kind:
        clauses.append("r.kind = :kind")
        params["kind"] = kind
    if q:
        clauses.append("r.title ILIKE :q")
        params["q"] = like(q.strip())
    where = " AND ".join(clauses)
    total = await scalar(db, f"SELECT count(*) FROM news_reports r WHERE {where}", params)
    found = await rows(
        db,
        f"""SELECT {REPORT_COLUMNS}, v.title AS v_title, v.content AS v_content, v.narrative AS v_narrative, v.method AS v_method,
              v.article_count AS v_article_count
            FROM news_reports r JOIN news_report_versions v ON v.report_id = r.id AND v.version = r.current_version {REPORT_JOINS}
            WHERE {where} ORDER BY r.period_end DESC, r.created_at DESC, r.id LIMIT :limit OFFSET :offset""",
        {**params, "limit": page_size, "offset": offset},
    )
    return envelope([_report_view(row, admin=True) for row in found], int(total or 0), page, page_size)


async def admin_get(db: Executor, report_id: str, version: int | None = None) -> dict:
    found = await one(db, f"SELECT {REPORT_COLUMNS} FROM news_reports r {REPORT_JOINS} WHERE r.id = :id", {"id": report_id})
    if not found:
        raise fail(404, "Report not found.", "NOT_FOUND")
    shown = await _version(db, report_id, version or found["current_version"])
    if not shown:
        raise fail(404, "Version not found.", "NOT_FOUND")
    view = _report_view({**found, "v_content": shown["content"], "v_narrative": shown["narrative"], "v_method": shown["method"],
                         "v_article_count": shown["article_count"], "v_title": None}, admin=True)  # fmt: skip
    versions = await rows(
        db,
        """SELECT v.version, v.title, v.method, v.narrative, v.provider, v.model, v.article_count, v.note, v.created_at, u.name AS created_by_name
           FROM news_report_versions v LEFT JOIN users u ON u.id = v.created_by WHERE v.report_id = :id ORDER BY v.version DESC""",
        {"id": report_id},
    )
    runs = await rows(
        db,
        """SELECT id, trigger_type, requested_method, method, status, provider, model, input_articles, input_tokens, output_tokens,
             duration_ms, error, started_at, finished_at FROM news_report_runs WHERE report_id = :id ORDER BY started_at DESC LIMIT 10""",
        {"id": report_id},
    )
    view.update(
        {
            "version": shown,
            "versions": [{**dict(row), "created_at": iso(row["created_at"])} for row in versions],
            "runs": [{**dict(row), "started_at": iso(row["started_at"]), "finished_at": iso(row["finished_at"])} for row in runs],
        }
    )
    return view


PUBLIC_JOIN = "JOIN news_report_versions v ON v.report_id = r.id AND v.version = r.published_version"
PUBLIC_COLUMNS = """r.id, r.slug, r.kind, r.title, r.period_start, r.period_end, r.scope, r.status, r.published_at,
  v.title AS v_title, v.content AS v_content, v.narrative AS v_narrative, v.article_count AS v_article_count"""


async def public_list(db: Executor, *, kind: str | None, category: str | None, q: str | None, archived: bool, page: int, page_size: int) -> dict:
    page, page_size, offset = page_params(page, page_size)
    clauses = ["r.published_version IS NOT NULL", "r.status = 'archived'" if archived else "r.status <> 'archived'"]
    params: dict[str, Any] = {}
    if kind:
        clauses.append("r.kind = :kind")
        params["kind"] = kind
    if category:
        clauses.append("(v.content->'categories' @> CAST(:category AS jsonb) OR r.scope->'category_keys' ? :key)")
        params["category"] = as_json([{"key": category}])
        params["key"] = category
    if q:
        clauses.append("v.title ILIKE :q")
        params["q"] = like(q.strip())
    where = " AND ".join(clauses)
    total = await scalar(db, f"SELECT count(*) FROM news_reports r {PUBLIC_JOIN} WHERE {where}", params)
    found = await rows(
        db,
        f"""SELECT {PUBLIC_COLUMNS} FROM news_reports r {PUBLIC_JOIN} WHERE {where}
            ORDER BY r.period_end DESC, r.published_at DESC, r.id LIMIT :limit OFFSET :offset""",
        {**params, "limit": page_size, "offset": offset},
    )
    return envelope([_report_view(row, admin=False) for row in found], int(total or 0), page, page_size)


async def latest(db: Executor) -> dict:
    """The latest published (not archived) daily, weekly and monthly reports."""
    found = await rows(
        db,
        f"""SELECT DISTINCT ON (r.kind) {PUBLIC_COLUMNS} FROM news_reports r {PUBLIC_JOIN}
            WHERE r.published_version IS NOT NULL AND r.status <> 'archived' AND r.kind IN ('daily', 'weekly', 'monthly')
            ORDER BY r.kind, r.period_end DESC, r.published_at DESC""",
    )
    by_kind = {row["kind"]: _report_view(row, admin=False) for row in found}
    return {kind: by_kind.get(kind) for kind in periods.PERIODIC}


async def public_get(db: Executor, slug: str) -> dict | None:
    found = await one(db, f"SELECT {PUBLIC_COLUMNS}, r.published_version FROM news_reports r {PUBLIC_JOIN} WHERE r.slug = :slug", {"slug": slug})
    if not found:
        return None
    shown = await _version(db, found["id"], found["published_version"])
    view = _report_view(found, admin=False)
    content = shown["content"]
    view.update(
        {
            "content": content,
            "citations": shown["citations"],
            "version": shown["version"],
            "generated_at": content.get("generated_at"),
            "updated_at": content.get("edited_at") or content.get("generated_at"),
        }
    )
    keys = (from_json(found["scope"], {}) or {}).get("category_keys") or [item.get("key") for item in (content.get("categories") or [])[:3]]
    related = await rows(
        db,
        f"""SELECT {PUBLIC_COLUMNS} FROM news_reports r {PUBLIC_JOIN}
            WHERE r.published_version IS NOT NULL AND r.status <> 'archived' AND r.id <> :id
            ORDER BY (r.kind = :kind) DESC, (COALESCE(r.scope->'category_keys', '[]'::jsonb) ?| CAST(:keys AS text[])) DESC, r.period_end DESC
            LIMIT 4""",
        {"id": found["id"], "kind": found["kind"], "keys": [key for key in keys if key]},
    )
    view["related"] = [_report_view(row, admin=False) for row in related]
    return view


async def citing(db: Executor, content_id: str, limit: int = 5) -> list[dict]:
    """Published reports whose published version cites the article."""
    found = await rows(
        db,
        f"""SELECT {PUBLIC_COLUMNS} FROM news_reports r {PUBLIC_JOIN}
            WHERE r.published_version IS NOT NULL AND r.status <> 'archived'
              AND EXISTS (SELECT 1 FROM news_report_citations c WHERE c.report_id = r.id AND c.version = r.published_version AND c.content_id = :id)
            ORDER BY r.period_end DESC LIMIT :limit""",
        {"id": content_id, "limit": limit},
    )
    return [_report_view(row, admin=False) for row in found]


async def sitemap_entries(db: Executor, limit: int = 5000) -> list[dict]:
    return [
        dict(row)
        for row in await rows(
            db,
            """SELECT slug, GREATEST(published_at, updated_at) AS updated FROM news_reports
               WHERE published_version IS NOT NULL AND status <> 'archived' ORDER BY period_end DESC LIMIT :limit""",
            {"limit": limit},
        )
    ]


# ── Schedules and runs ───────────────────────────────────────────────────────


async def schedules(db: Executor, now: datetime | None = None) -> list[dict]:
    now = now or datetime.now(UTC)
    found = await rows(
        db,
        """SELECT s.kind, s.enabled, s.run_at, s.method, s.auto_publish, s.max_articles, s.updated_at, u.name AS updated_by_name
           FROM news_report_schedules s LEFT JOIN users u ON u.id = s.updated_by
           ORDER BY array_position(ARRAY['daily', 'weekly', 'monthly'], s.kind)""",
    )
    result = []
    for row in found:
        last = await one(
            db,
            """SELECT status, started_at, error FROM news_report_runs WHERE kind = :kind AND trigger_type = 'scheduler'
               ORDER BY started_at DESC LIMIT 1""",
            {"kind": row["kind"]},
        )
        result.append(
            {
                "kind": row["kind"],
                "enabled": row["enabled"],
                "run_at": row["run_at"].strftime("%H:%M"),
                "method": row["method"],
                "auto_publish": row["auto_publish"],
                "max_articles": row["max_articles"],
                "updated_at": iso(row["updated_at"]),
                "updated_by_name": row["updated_by_name"],
                "next_run_at": iso(periods.next_due(row["kind"], now, row["run_at"])) if row["enabled"] else None,
                "next_period": _period_view({"kind": row["kind"], **_next_period(row["kind"], now, row["run_at"])}),
                "last_run": {"status": last["status"], "started_at": iso(last["started_at"]), "error": last["error"]} if last else None,
            }
        )
    return result


def _next_period(kind: str, now: datetime, run_at: clock) -> dict:
    when = periods.next_due(kind, now, run_at)
    period = periods.previous_completed(kind, when)
    return {"period_start": period.start, "period_end": period.end}


async def update_schedule(db: Executor, kind: str, body: dict, actor_id: str) -> dict:
    if kind not in periods.PERIODIC:
        raise fail(404, "Schedule not found.", "NOT_FOUND")
    current = await one(db, "SELECT * FROM news_report_schedules WHERE kind = :kind FOR UPDATE", {"kind": kind})
    if not current:
        raise fail(404, "Schedule not found.", "NOT_FOUND")
    values = {key: current[key] for key in ("enabled", "run_at", "method", "auto_publish", "max_articles")}
    if "enabled" in body:
        if not isinstance(body["enabled"], bool):
            raise fail(422, "Enabled: true or false.", "VALIDATION_ERROR")
        values["enabled"] = body["enabled"]
    if "run_at" in body:
        try:
            hour, minute = (int(part) for part in str(body["run_at"]).split(":"))
            values["run_at"] = clock(hour, minute)
        except (TypeError, ValueError):
            raise fail(422, "Time: HH:MM in India time, for example 07:00.", "VALIDATION_ERROR") from None
    if "method" in body:
        if body["method"] not in METHODS:
            raise fail(422, "Method: digest or narrative.", "VALIDATION_ERROR")
        values["method"] = body["method"]
    if "auto_publish" in body:
        if not isinstance(body["auto_publish"], bool):
            raise fail(422, "Automatic publication: true or false.", "VALIDATION_ERROR")
        values["auto_publish"] = body["auto_publish"]
    if "max_articles" in body:
        limit = body["max_articles"]
        if not isinstance(limit, int) or isinstance(limit, bool) or not 5 <= limit <= MAX_ARTICLES:
            raise fail(422, f"Maximum articles: a whole number from 5 to {MAX_ARTICLES}.", "VALIDATION_ERROR")
        values["max_articles"] = limit
    if values["auto_publish"] and values["method"] != "digest":
        raise fail(422, "Only headline digests can be published automatically; narrative reports always wait for approval.", "VALIDATION_ERROR")
    await execute(
        db,
        """UPDATE news_report_schedules SET enabled = :enabled, run_at = :run_at, method = :method, auto_publish = :auto_publish,
             max_articles = :max_articles, updated_by = :actor, updated_at = NOW() WHERE kind = :kind""",
        {**values, "kind": kind, "actor": actor_id},
    )
    await audit(db, actor_id, "news.report.schedule", "news_report_schedule", kind, {**values, "run_at": values["run_at"].strftime("%H:%M")})
    return {"kind": kind, **values, "run_at": values["run_at"].strftime("%H:%M")}


async def runs(db: Executor, page: int, page_size: int) -> dict:
    page, page_size, offset = page_params(page, page_size, 100)
    total = await scalar(db, "SELECT count(*) FROM news_report_runs")
    found = await rows(
        db,
        """SELECT g.id, g.report_id, r.slug AS report_slug, r.title AS report_title, g.kind, g.period_start, g.period_end, g.trigger_type,
             g.requested_method, g.method, g.status, g.provider, g.model, g.input_articles, g.input_tokens, g.output_tokens, g.duration_ms,
             g.error, g.detail, g.started_at, g.finished_at, u.name AS actor_name
           FROM news_report_runs g LEFT JOIN news_reports r ON r.id = g.report_id LEFT JOIN users u ON u.id = g.actor_id
           ORDER BY g.started_at DESC, g.id LIMIT :limit OFFSET :offset""",
        {"limit": page_size, "offset": offset},
    )
    items = []
    for row in found:
        detail = from_json(row["detail"], {}) or {}
        items.append(
            {
                **{
                    key: row[key]
                    for key in (
                        "id",
                        "report_id",
                        "report_slug",
                        "report_title",
                        "kind",
                        "trigger_type",
                        "requested_method",
                        "method",
                        "status",
                        "provider",
                        "model",
                        "input_articles",
                        "input_tokens",
                        "output_tokens",
                        "duration_ms",
                        "error",
                        "actor_name",
                    )
                },  # fmt: skip
                "period": _period_view(row),
                "preview": bool(detail.get("preview")),
                "dropped": detail.get("dropped") or [],
                "started_at": iso(row["started_at"]),
                "finished_at": iso(row["finished_at"]),
            }
        )
    return envelope(items, int(total or 0), page, page_size)
