"""0014_news_discovery: existing articles keep their data; the new columns and the domain table come and go cleanly."""

import psycopg
from psycopg.errors import CheckViolation

from tests.assessments.test_migration import _alembic, _columns, scratch_db  # noqa: F401


def test_upgrade_downgrade_and_reupgrade_with_existing_articles(scratch_db):  # noqa: F811
    _alembic(scratch_db, "upgrade", "0013_news_automation")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        conn.execute(
            """INSERT INTO content_entries (id, type, page_key, section_key, title, excerpt, body, payload, status)
               VALUES ('news-old', 'news', 'news', 'news-old', 'Existing AI article', 'Summary', '', '{}', 'published')"""
        )
        conn.execute(
            """INSERT INTO news_details (content_id, canonical_url, category, content_type, approval)
               VALUES ('news-old', 'https://www.nasa.gov/old', 'AI News', 'article', 'approved')"""
        )

    _alembic(scratch_db, "upgrade", "0014_news_discovery")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        assert {"publisher", "confirmed_by"} <= _columns(conn, "news_details")
        row = conn.execute("SELECT publisher, confirmed_by, approval FROM news_details WHERE content_id = 'news-old'").fetchone()
        assert row == (None, [], "approved")
        conn.execute("INSERT INTO news_discovery_domains (domain, list) VALUES ('bio-ai.example.org', 'allow')")
        for bad in ("Not A Domain", "localhost", "-x.example.org"):
            try:
                conn.execute("INSERT INTO news_discovery_domains (domain, list) VALUES (%s, 'allow')", (bad,))
            except CheckViolation:
                continue
            raise AssertionError(f"{bad!r} was accepted")
        triggers = conn.execute("SELECT count(*) FROM pg_trigger WHERE tgrelid = 'news_discovery_domains'::regclass AND NOT tgisinternal").fetchone()
        assert triggers[0] == 2  # backup change tracking (row and truncate)

    _alembic(scratch_db, "downgrade", "0013_news_automation")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        assert not {"publisher", "confirmed_by"} & _columns(conn, "news_details")
        assert conn.execute("SELECT to_regclass('news_discovery_domains')").fetchone()[0] is None
        assert conn.execute("SELECT title FROM content_entries WHERE id = 'news-old'").fetchone() == ("Existing AI article",)

    _alembic(scratch_db, "upgrade", "head")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        assert conn.execute("SELECT count(*) FROM news_details").fetchone()[0] == 1
