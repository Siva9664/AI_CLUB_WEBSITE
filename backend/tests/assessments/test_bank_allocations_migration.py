"""0018_assessment_bank_allocations: existing assessments become pooled and keep their banks; constraints hold."""

import psycopg
import pytest
from psycopg.errors import CheckViolation, UniqueViolation

from tests.assessments.test_migration import _alembic, scratch_db  # noqa: F401


def _seed(conn) -> None:
    conn.execute("INSERT INTO assessment_banks (id, title) VALUES ('bank-a', 'Python'), ('bank-b', 'Databases')")
    conn.execute(
        """INSERT INTO assessments (id, kind, points_mode, total_points, title, status, engine_version, duration_minutes, question_count, easy_count,
                                    medium_count, hard_count, max_marks)
           VALUES ('legacy', 'mcq', 'equal', 6, 'Existing', 'published', 2, 30, 6, 3, 2, 1, 6)"""
    )
    conn.execute("INSERT INTO assessment_source_banks (assessment_id, bank_id, position) VALUES ('legacy', 'bank-a', 0), ('legacy', 'bank-b', 1)")


def test_upgrade_keeps_existing_assessments_and_downgrade_is_guarded(scratch_db):  # noqa: F811
    _alembic(scratch_db, "upgrade", "0017_news_illustrations")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        _seed(conn)

    _alembic(scratch_db, "upgrade", "0018_assessment_bank_allocations")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        assert conn.execute("SELECT bank_allocation, bank_plan, question_count, max_marks FROM assessments WHERE id = 'legacy'").fetchone() == (
            "pooled",
            None,
            6,
            6,
        )
        assert conn.execute(
            "SELECT bank_id, position, difficulty_mode, question_count FROM assessment_source_banks WHERE assessment_id = 'legacy' ORDER BY position"
        ).fetchall() == [("bank-a", 0, "per_difficulty", 0), ("bank-b", 1, "per_difficulty", 0)]

        with pytest.raises(CheckViolation):
            conn.execute("UPDATE assessments SET bank_allocation = 'mixed' WHERE id = 'legacy'")
        with pytest.raises(CheckViolation):  # a published per-bank assessment needs its frozen plan
            conn.execute("UPDATE assessments SET bank_allocation = 'per_bank' WHERE id = 'legacy'")
        with pytest.raises(CheckViolation):  # the count must equal the difficulty counts
            conn.execute("UPDATE assessment_source_banks SET easy_count = 20, question_count = 10 WHERE bank_id = 'bank-a'")
        with pytest.raises(CheckViolation):
            conn.execute("UPDATE assessment_source_banks SET easy_count = -1 WHERE bank_id = 'bank-a'")
        with pytest.raises(UniqueViolation):
            conn.execute("UPDATE assessment_source_banks SET position = 0 WHERE bank_id = 'bank-b'")
        conn.execute(
            """UPDATE assessment_source_banks SET difficulty_mode = 'unrestricted', question_count = 10 WHERE bank_id = 'bank-b';
               UPDATE assessments SET bank_allocation = 'per_bank', bank_plan = '[]' WHERE id = 'legacy'"""
        )

    with pytest.raises(Exception) as refused:
        _alembic(scratch_db, "downgrade", "0017_news_illustrations")
    assert "Per-bank assessments exist" in str(refused.value)

    with psycopg.connect(scratch_db, autocommit=True) as conn:
        conn.execute("UPDATE assessments SET bank_allocation = 'pooled', bank_plan = NULL WHERE id = 'legacy'")
    _alembic(scratch_db, "downgrade", "0017_news_illustrations")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        assert conn.execute("SELECT count(*) FROM assessment_source_banks WHERE assessment_id = 'legacy'").fetchone() == (2,)
        columns = {row[0] for row in conn.execute("SELECT column_name FROM information_schema.columns WHERE table_name = 'assessments'")}
        assert "bank_allocation" not in columns and "bank_plan" not in columns
    _alembic(scratch_db, "upgrade", "head")
