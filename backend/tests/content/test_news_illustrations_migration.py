"""0017_news_illustrations: an upgraded database keeps its articles; the illustration table comes and goes cleanly."""

import psycopg
from psycopg.errors import CheckViolation

from tests.assessments.test_migration import _alembic, scratch_db  # noqa: F401


def test_upgrade_downgrade_and_reupgrade_with_existing_news(scratch_db):  # noqa: F811
    _alembic(scratch_db, "upgrade", "0016_news_reports")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        conn.execute(
            """INSERT INTO content_entries (id, type, page_key, section_key, title, excerpt, body, payload, status)
               VALUES ('news-old', 'news', 'news', 'news-old', 'Existing article', 'Summary', '', '{}', 'published')"""
        )
        conn.execute(
            """INSERT INTO news_details (content_id, canonical_url, category, content_type, approval, image_file)
               VALUES ('news-old', 'https://www.nasa.gov/old', 'Technology News', 'article', 'approved', NULL)"""
        )

    _alembic(scratch_db, "upgrade", "0017_news_illustrations")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        assert conn.execute("SELECT title FROM content_entries WHERE id = 'news-old'").fetchone() == ("Existing article",)
        assert conn.execute("SELECT count(*) FROM news_illustrations").fetchone() == (0,)  # nothing is queued or generated
        triggers = conn.execute("SELECT count(*) FROM pg_trigger WHERE tgrelid = 'news_illustrations'::regclass AND NOT tgisinternal").fetchone()
        assert triggers[0] == 2  # backup change tracking (row and truncate)
        try:
            conn.execute("INSERT INTO news_illustrations (content_id, status) VALUES ('news-old', 'ready')")
        except CheckViolation:
            pass
        else:
            raise AssertionError("a ready illustration without a file and alt text was allowed")
        conn.execute("INSERT INTO news_illustrations (content_id, status, file, alt) VALUES ('news-old', 'ready', 'f.webp', 'Alt')")
        conn.execute("DELETE FROM content_entries WHERE id = 'news-old'")
        assert conn.execute("SELECT count(*) FROM news_illustrations").fetchone() == (0,)  # goes with its article

    _alembic(scratch_db, "downgrade", "0016_news_reports")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        assert conn.execute("SELECT to_regclass('news_illustrations')").fetchone()[0] is None
    _alembic(scratch_db, "upgrade", "head")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        assert conn.execute("SELECT to_regclass('news_illustrations')").fetchone()[0] is not None
