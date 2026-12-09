"""0016_news_reports: an upgraded database keeps its articles and categories; the report tables come and go cleanly."""

import psycopg
from psycopg.errors import CheckViolation, UniqueViolation

from tests.assessments.test_migration import _alembic, scratch_db  # noqa: F401

TABLES = ("news_reports", "news_report_versions", "news_report_citations", "news_report_runs", "news_report_schedules")


def test_upgrade_downgrade_and_reupgrade_with_existing_news(scratch_db):  # noqa: F811
    _alembic(scratch_db, "upgrade", "0015_news_topics")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        conn.execute(
            """INSERT INTO content_entries (id, type, page_key, section_key, title, excerpt, body, payload, status)
               VALUES ('news-old', 'news', 'news', 'news-old', 'Existing quantum article', 'Summary', '', '{}', 'published')"""
        )
        conn.execute(
            """INSERT INTO news_details (content_id, canonical_url, category, content_type, approval)
               VALUES ('news-old', 'https://www.nasa.gov/old', 'Technology News', 'article', 'approved')"""
        )
        # An administrator already made a "Quantum Computing" category: the migration must not replace it.
        conn.execute("INSERT INTO news_categories (key, label, keywords) VALUES ('quantum', 'Quantum Computing', '{qubit}')")

    _alembic(scratch_db, "upgrade", "0016_news_reports")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        assert conn.execute("SELECT title FROM content_entries WHERE id = 'news-old'").fetchone() == ("Existing quantum article",)
        assert conn.execute("SELECT key, keywords FROM news_categories WHERE label = 'Quantum Computing'").fetchall() == [("quantum", ["qubit"])]
        assert conn.execute("SELECT count(*) FROM news_categories WHERE key = 'technology-startups'").fetchone() == (1,)
        assert conn.execute("SELECT kind, enabled, auto_publish FROM news_report_schedules ORDER BY kind").fetchall() == [
            ("daily", True, False),
            ("monthly", True, False),
            ("weekly", True, False),
        ]
        for table in TABLES:
            triggers = conn.execute(f"SELECT count(*) FROM pg_trigger WHERE tgrelid = '{table}'::regclass AND NOT tgisinternal").fetchone()
            assert triggers[0] == 2, table  # backup change tracking (row and truncate)
        try:
            conn.execute("UPDATE news_report_schedules SET method = 'narrative', auto_publish = TRUE WHERE kind = 'daily'")
        except CheckViolation:
            pass
        else:
            raise AssertionError("a narrative schedule was allowed to publish automatically")
        insert = """INSERT INTO news_reports (id, slug, kind, title, period_start, period_end, origin)
                    VALUES (%s, %s, 'daily', 'Daily report', '2026-12-07T18:30:00Z', '2026-12-08T18:30:00Z', 'schedule')"""
        conn.execute(insert, ("r1", "daily-2026-12-08"))
        try:
            conn.execute(insert, ("r2", "daily-2026-12-08-again"))
        except UniqueViolation:
            pass
        else:
            raise AssertionError("two daily reports for one period")

    _alembic(scratch_db, "downgrade", "0015_news_topics")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        for table in TABLES:
            assert conn.execute(f"SELECT to_regclass('{table}')").fetchone()[0] is None
        assert conn.execute("SELECT count(*) FROM news_categories WHERE key = 'quantum'").fetchone() == (1,)
        assert conn.execute("SELECT count(*) FROM news_categories WHERE key = 'technology-startups'").fetchone() == (0,)

    _alembic(scratch_db, "upgrade", "head")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        assert conn.execute("SELECT count(*) FROM news_details").fetchone()[0] == 1
