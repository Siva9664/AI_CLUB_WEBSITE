"""News and report analytics for administrators. Every number is read from the database at request time."""

from datetime import UTC, datetime

from app.core.database import Executor, one, rows, scalar
from app.services.content.common import iso
from app.services.news import catalog, overview, queries
from app.services.news.reports import store

WINDOW_DAYS = 30
HISTORY_DAYS = 14
RESULTS = "LEFT JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(g.results) = 'array' THEN g.results ELSE '[]'::jsonb END) r ON TRUE"


async def news_analytics(db: Executor, now: datetime | None = None) -> dict:
    now = now or datetime.now(UTC)
    summary = await overview.overview(db, now)
    discovered = await one(
        db,
        """SELECT count(*) AS total, count(*) FILTER (WHERE n.source_id IS NOT NULL) AS collected,
             count(*) FILTER (WHERE n.publisher IS NOT NULL) AS discovered, count(*) FILTER (WHERE n.source_id IS NULL) AS manual
           FROM news_details n JOIN content_entries c ON c.id = n.content_id WHERE c.page_key = 'news'""",
    )
    window = await one(
        db,
        f"""SELECT count(DISTINCT g.id) AS runs,
             count(DISTINCT g.id) FILTER (WHERE g.status = 'failed') AS failed_runs,
             COALESCE(SUM(COALESCE((r->>'inserted')::int, 0)), 0) AS inserted,
             COALESCE(SUM(COALESCE((r->>'duplicate')::int, 0)), 0) AS duplicates,
             COALESCE(SUM(COALESCE((r->>'rejected')::int, 0)), 0) AS rejected,
             count(r) FILTER (WHERE r->>'status' IS NOT NULL AND r->>'status' <> 'skipped') AS source_fetches,
             count(r) FILTER (WHERE r->>'status' = 'failed') AS source_failures
           FROM news_ingestion_runs g {RESULTS} WHERE g.started_at > NOW() - make_interval(days => :days)""",
        {"days": WINDOW_DAYS},
    )
    duplicates_all = await scalar(db, f"SELECT COALESCE(SUM(COALESCE((r->>'duplicate')::int, 0)), 0) FROM news_ingestion_runs g {RESULTS}")
    history = await rows(
        db,
        f"""SELECT (g.started_at AT TIME ZONE 'Asia/Kolkata')::date AS day, count(DISTINCT g.id) AS runs,
             COALESCE(SUM(COALESCE((r->>'inserted')::int, 0)), 0) AS inserted,
             COALESCE(SUM(COALESCE((r->>'duplicate')::int, 0)), 0) AS duplicates,
             count(r) FILTER (WHERE r->>'status' = 'failed') AS failures
           FROM news_ingestion_runs g {RESULTS} WHERE g.started_at > NOW() - make_interval(days => :days)
           GROUP BY 1 ORDER BY 1""",
        {"days": HISTORY_DAYS},
    )
    per_source = await rows(
        db,
        f"""SELECT r->>'source_id' AS source_id, count(*) AS fetches, count(*) FILTER (WHERE r->>'status' = 'failed') AS failures
           FROM news_ingestion_runs g {RESULTS}
           WHERE g.started_at > NOW() - make_interval(days => :days) AND r->>'source_id' IS NOT NULL AND r->>'status' <> 'skipped'
           GROUP BY 1 HAVING count(*) FILTER (WHERE r->>'status' = 'failed') > 0 ORDER BY 3 DESC, 1 LIMIT 10""",
        {"days": WINDOW_DAYS},
    )
    source_states = await one(
        db,
        """SELECT count(*) FILTER (WHERE enabled) AS enabled, count(*) FILTER (WHERE NOT enabled) AS disabled,
             count(*) FILTER (WHERE is_custom) AS custom FROM news_sources WHERE is_custom OR id = ANY(:approved)""",
        {"approved": catalog.APPROVED_IDS},
    )
    names = {row["id"]: row["name"] for row in await rows(db, "SELECT id, name FROM news_sources")}
    report_status = await rows(db, "SELECT status, count(*) AS count FROM news_reports GROUP BY 1")
    report_kinds = await rows(db, "SELECT kind, count(*) AS count FROM news_reports WHERE published_version IS NOT NULL GROUP BY 1")
    report_runs = await rows(
        db,
        "SELECT status, count(*) AS count FROM news_report_runs WHERE started_at > NOW() - make_interval(days => :days) GROUP BY 1",
        {"days": WINDOW_DAYS},
    )
    last_generation = await scalar(db, "SELECT max(finished_at) FROM news_report_runs WHERE status IN ('succeeded', 'fallback')")
    last_publication = await scalar(db, "SELECT max(published_at) FROM news_reports WHERE published_version IS NOT NULL")
    report_job = await one(db, "SELECT status, started_at, finished_at FROM job_runs WHERE job_key = 'news.reports' ORDER BY started_at DESC LIMIT 1")
    fetches = int(window["source_fetches"] or 0)
    return {
        "generated_at": iso(now),
        "window_days": WINDOW_DAYS,
        "articles": {
            **summary["counts"],
            "collected": int(discovered["collected"] or 0),
            "found_by_discovery": int(discovered["discovered"] or 0),
            "added_manually": int(discovered["manual"] or 0),
        },
        "duplicates_prevented": {"window": int(window["duplicates"] or 0), "all_time": int(duplicates_all or 0)},
        "collection": {
            "runs": int(window["runs"] or 0),
            "failed_runs": int(window["failed_runs"] or 0),
            "inserted": int(window["inserted"] or 0),
            "rejected": int(window["rejected"] or 0),
            "source_fetches": fetches,
            "source_failures": int(window["source_failures"] or 0),
            "failure_rate": round(int(window["source_failures"] or 0) / fetches, 4) if fetches else None,
            "history": [
                {
                    "day": row["day"].isoformat(),
                    "runs": int(row["runs"]),
                    "inserted": int(row["inserted"]),
                    "duplicates": int(row["duplicates"]),
                    "failures": int(row["failures"]),
                }  # fmt: skip
                for row in history
            ],
            "last_success_at": summary["last_successful_research_at"],
        },
        "sources": {
            "enabled": int(source_states["enabled"] or 0),
            "disabled": int(source_states["disabled"] or 0),
            "custom": int(source_states["custom"] or 0),
            "reviewed_available": len(catalog.APPROVED_IDS),
            "failing": summary["sources"]["failing"],
            "failure_rates": [
                {
                    "source_id": row["source_id"],
                    "name": names.get(row["source_id"]) or (catalog.source(row["source_id"]) or {}).get("name") or row["source_id"],
                    "fetches": int(row["fetches"]),
                    "failures": int(row["failures"]),
                    "failure_rate": round(int(row["failures"]) / int(row["fetches"]), 4),
                }
                for row in per_source
            ],
        },
        "categories": await queries.categories(db),
        "reports": {
            "by_status": {row["status"]: int(row["count"]) for row in report_status},
            "published_by_kind": {row["kind"]: int(row["count"]) for row in report_kinds},
            "runs": {row["status"]: int(row["count"]) for row in report_runs},
            "last_generation_at": iso(last_generation),
            "last_publication_at": iso(last_publication),
            "schedules": await store.schedules(db, now),
        },
        "scheduler": {
            **summary["scheduler"],
            "report_job": {"status": report_job["status"], "started_at": iso(report_job["started_at"]), "finished_at": iso(report_job["finished_at"])}
            if report_job
            else None,
        },
    }
