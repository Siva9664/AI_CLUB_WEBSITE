"""0004_assessment_engine: legacy data survives with sensible backfills; downgrade removes only what it added."""

import json
import os
import secrets
import uuid
from pathlib import Path

import psycopg
import pytest

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture
def scratch_db():
    admin_url = os.environ["TEST_DATABASE_ADMIN_URL"]
    name = f"aiclub_migration_{secrets.token_hex(4)}"
    with psycopg.connect(admin_url, autocommit=True) as admin:
        admin.execute(f'CREATE DATABASE "{name}"')
    url = admin_url.rsplit("/", 1)[0] + "/" + name
    yield url
    with psycopg.connect(admin_url, autocommit=True) as admin:
        admin.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')


def _alembic(url: str, action: str, revision: str) -> None:
    from alembic.config import Config

    from alembic import command

    config = Config(str(ROOT / "alembic.ini"))
    config.attributes["database_url"] = url
    getattr(command, action)(config, revision)


def _columns(conn, table: str) -> set[str]:
    return {
        row[0]
        for row in conn.execute("SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = %s", (table,))
    }


def test_legacy_backfill_downgrade_and_reupgrade(scratch_db):
    _alembic(scratch_db, "upgrade", "0003_content_cms")
    ids = {key: str(uuid.uuid4()) for key in ("admin", "student", "bank", "mcq", "multi", "short", "coding", "assessment", "aq", "attempt")}
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        conn.execute(
            """INSERT INTO users (id, member_id, email, name, password_hash, role) VALUES
                        (%s, 'ADM-1', 'a@x.test', 'Admin', 'x', 'admin'), (%s, 'STU-1', NULL, 'Student', 'x', 'student')""",
            (ids["admin"], ids["student"]),
        )
        conn.execute("INSERT INTO assessment_banks (id, title, created_by) VALUES (%s, 'Legacy bank', %s)", (ids["bank"], ids["admin"]))
        conn.execute(
            """INSERT INTO assessment_bank_questions (id, bank_id, kind, prompt, options_json, correct_option, question_type,
                 correct_options_json, model_answer, difficulty) VALUES
               (%s, %s, 'mcq', 'Legacy single', '["a","b","c","d"]', 2, '', '[]', '', 'EASY'),
               (%s, %s, 'coding', 'Legacy multi', '["a","b","c","d"]', NULL, 'multiple_select', '[0,1]', '', 'MEDIUM'),
               (%s, %s, 'coding', 'Capital of France', '[]', NULL, 'short_answer', '[]', 'Paris', 'HARD'),
               (%s, %s, 'coding', 'Legacy coding', '[]', NULL, '', '[]', '', 'MEDIUM')""",
            (ids["mcq"], ids["bank"], ids["multi"], ids["bank"], ids["short"], ids["bank"], ids["coding"], ids["bank"]),
        )
        conn.execute(
            """INSERT INTO assessments (id, title, kind, bank_id, question_count, points_mode, total_points, duration_minutes,
                          status, medium_count) VALUES (%s, 'Legacy exam', 'mcq', %s, 1, 'equal', 10, 30, 'closed', 1)""",
            (ids["assessment"], ids["bank"]),
        )
        conn.execute(
            """INSERT INTO assessment_questions (id, assessment_id, source_question_id, position, kind, prompt, options_json,
                          correct_option, points) VALUES (%s, %s, %s, 0, 'mcq', 'Legacy single', '["a","b","c","d"]', 2, 10)""",
            (ids["aq"], ids["assessment"], ids["mcq"]),
        )
        conn.execute(
            """INSERT INTO assessment_attempts (id, assessment_id, student_id, attempt_number, started_at, expires_at,
                          submitted_at, status, score, graded_at)
                        VALUES (%s, %s, %s, 1, NOW(), NOW(), NOW(), 'submitted', 7.5, NOW())""",
            (ids["attempt"], ids["assessment"], ids["student"]),
        )
        conn.execute(
            """INSERT INTO assessment_answers (attempt_id, question_id, selected_option, awarded_points)
                        VALUES (%s, %s, 2, 7.5)""",
            (ids["attempt"], ids["aq"]),
        )

    _alembic(scratch_db, "upgrade", "0004_assessment_engine")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        qtypes = dict(conn.execute("SELECT id, qtype FROM assessment_bank_questions").fetchall())
        assert qtypes == {ids["mcq"]: "mcq_single", ids["multi"]: "mcq_multi", ids["short"]: "short_answer", ids["coding"]: "coding"}
        accepted, option_ids = conn.execute(
            "SELECT accepted_answers, option_ids_json FROM assessment_bank_questions WHERE id = %s", (ids["short"],)
        ).fetchone()
        assert accepted == ["Paris"] and option_ids == []
        assert conn.execute("SELECT option_ids_json FROM assessment_bank_questions WHERE id = %s", (ids["mcq"],)).fetchone()[0] == [
            f"{ids['mcq']}:option:{n}" for n in (1, 2, 3, 4)
        ]
        engine, max_marks, visible, mode = conn.execute(
            "SELECT engine_version, max_marks, marks_visible, difficulty_mode FROM assessments WHERE id = %s", (ids["assessment"],)
        ).fetchone()
        assert (engine, float(max_marks), visible, mode) == (1, 10.0, False, "per_difficulty")
        assert conn.execute("SELECT bank_id FROM assessment_source_banks WHERE assessment_id = %s", (ids["assessment"],)).fetchone()[0] == ids["bank"]
        obtained, maximum, engine_attempt = conn.execute(
            "SELECT obtained_marks, max_marks, engine_version FROM assessment_attempts WHERE id = %s", (ids["attempt"],)
        ).fetchone()
        assert (float(obtained), float(maximum), engine_attempt) == (7.5, 10.0, 1)
        assert conn.execute("SELECT selected_option, awarded_points FROM assessment_answers").fetchone() == (2, 7.5)
        # Rows still inserted by the legacy service get a canonical type automatically.
        legacy_tf = str(uuid.uuid4())
        conn.execute(
            """INSERT INTO assessment_bank_questions (id, bank_id, kind, prompt, options_json, correct_option, question_type)
                        VALUES (%s, %s, 'mcq', 'Legacy TF', '["True","False"]', 0, 'true_false')""",
            (legacy_tf, ids["bank"]),
        )
        assert conn.execute("SELECT qtype FROM assessment_bank_questions WHERE id = %s", (legacy_tf,)).fetchone()[0] == "true_false"
        conn.execute("UPDATE assessment_bank_questions SET review_status = 'draft' WHERE id = %s", (legacy_tf,))
        assert "assessment_attempt_events" in {r[0] for r in conn.execute("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")}

    _alembic(scratch_db, "downgrade", "0003_content_cms")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        assert "qtype" not in _columns(conn, "assessment_bank_questions")
        assert "engine_version" not in _columns(conn, "assessments")
        assert "response" not in _columns(conn, "assessment_answers")
        assert "assessment_attempt_events" not in {r[0] for r in conn.execute("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")}
        assert conn.execute("SELECT count(*) FROM assessment_bank_questions").fetchone()[0] == 5
        assert conn.execute("SELECT review_status FROM assessment_bank_questions WHERE id = %s", (legacy_tf,)).fetchone()[0] == "pending"
        assert conn.execute("SELECT score FROM assessment_attempts WHERE id = %s", (ids["attempt"],)).fetchone()[0] == 7.5
        options = conn.execute("SELECT options_json FROM assessment_bank_questions WHERE id = %s", (ids["mcq"],)).fetchone()[0]
        assert options == json.loads('["a","b","c","d"]')

    _alembic(scratch_db, "upgrade", "0004_assessment_engine")
    with psycopg.connect(scratch_db, autocommit=True) as conn:
        assert conn.execute("SELECT count(*) FROM assessment_bank_questions WHERE qtype IS NOT NULL").fetchone()[0] == 5
