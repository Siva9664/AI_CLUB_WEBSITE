"""Assessment engine: banks, versions, access codes, snapshots, grading.

Additive changes to the legacy assessment tables (legacy SQL 001/005-010):

* question bank questions gain a canonical ``qtype`` (six types), tags, accepted
  answers, coding metadata and rubric; review status gains ``draft`` and the
  review history gains a ``submitted`` action. Existing questions are backfilled
  from the legacy ``question_type``/``kind`` columns and keep stable option ids.
* assessments gain the wizard configuration the new engine needs (difficulty
  mode, mark schemes, negative marking, multiple source banks, marks visibility,
  access-code secret, publication metadata). Existing assessments are marked
  ``engine_version = 1`` and keep their data untouched.
* the frozen assessment question pool (``assessment_questions``) records the
  exact question version and canonical content it was frozen from.
* attempts record exact NUMERIC marks, a server save sequence and an
  idempotency key; a partial unique index forbids two active attempts per
  student and assessment.
* served questions (``assessment_attempt_questions``) carry per-question
  grading state; their snapshot JSON (and question version snapshots) are
  immutable by trigger.
* answers gain the JSON response, client/server sequence numbers and save time.
* a new ``assessment_attempt_events`` table logs integrity events.

Revision ID: 0004_assessment_engine
Revises: 0003_content_cms
Create Date: 2026-12-05
"""

from alembic import op

revision = "0004_assessment_engine"
down_revision = "0003_content_cms"
branch_labels = None
depends_on = None


UPGRADE_SQL = r"""
-- ---------------------------------------------------------------- banks
ALTER TABLE assessment_banks
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_by TEXT REFERENCES users(id) ON DELETE SET NULL;

-- ------------------------------------------------------- bank questions
ALTER TABLE assessment_bank_questions
  ADD COLUMN IF NOT EXISTS qtype TEXT,
  ADD COLUMN IF NOT EXISTS tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS accepted_answers JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS coding_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS rubric TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS updated_by TEXT REFERENCES users(id) ON DELETE SET NULL;

-- Legacy rows (and rows still inserted by the legacy service) derive the
-- canonical type from question_type/kind.
CREATE OR REPLACE FUNCTION assessment_bank_question_fill_qtype() RETURNS trigger AS $$
BEGIN
  IF NEW.qtype IS NULL THEN
    NEW.qtype := CASE
      WHEN NEW.question_type = 'mcq' THEN 'mcq_single'
      WHEN NEW.question_type = 'multiple_select' THEN 'mcq_multi'
      WHEN NEW.question_type IN ('true_false','short_answer','descriptive','coding') THEN NEW.question_type
      WHEN NEW.kind = 'mcq' THEN 'mcq_single'
      ELSE 'coding' END;
    IF NEW.qtype = 'short_answer' AND COALESCE(NEW.model_answer, '') <> ''
       AND COALESCE(jsonb_array_length(NEW.accepted_answers), 0) = 0 THEN
      NEW.accepted_answers := jsonb_build_array(NEW.model_answer);
    END IF;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

UPDATE assessment_bank_questions SET qtype = CASE
    WHEN question_type = 'mcq' THEN 'mcq_single'
    WHEN question_type = 'multiple_select' THEN 'mcq_multi'
    WHEN question_type IN ('true_false','short_answer','descriptive','coding') THEN question_type
    WHEN kind = 'mcq' THEN 'mcq_single'
    ELSE 'coding' END
  WHERE qtype IS NULL;
UPDATE assessment_bank_questions SET accepted_answers = jsonb_build_array(model_answer)
  WHERE qtype = 'short_answer' AND model_answer <> '' AND jsonb_array_length(accepted_answers) = 0;
-- Stable option ids identical to the ones the legacy service derived on the fly.
UPDATE assessment_bank_questions q SET option_ids_json = (
    SELECT jsonb_agg(q.id || ':option:' || o.ord ORDER BY o.ord)
    FROM jsonb_array_elements(q.options_json) WITH ORDINALITY AS o(value, ord))
  WHERE jsonb_typeof(q.options_json) = 'array' AND jsonb_array_length(q.options_json) > 0
    AND (jsonb_typeof(q.option_ids_json) <> 'array'
         OR jsonb_array_length(q.option_ids_json) <> jsonb_array_length(q.options_json));

ALTER TABLE assessment_bank_questions ALTER COLUMN qtype SET NOT NULL;
ALTER TABLE assessment_bank_questions ADD CONSTRAINT assessment_bank_questions_qtype_check
  CHECK (qtype IN ('mcq_single','mcq_multi','true_false','short_answer','descriptive','coding'));
CREATE TRIGGER assessment_bank_question_fill_qtype BEFORE INSERT ON assessment_bank_questions
  FOR EACH ROW EXECUTE FUNCTION assessment_bank_question_fill_qtype();

ALTER TABLE assessment_bank_questions DROP CONSTRAINT IF EXISTS assessment_bank_questions_review_status_check;
ALTER TABLE assessment_bank_questions ADD CONSTRAINT assessment_bank_questions_review_status_check
  CHECK (review_status IN ('draft','pending','approved','rejected','archived'));
ALTER TABLE assessment_question_review_history DROP CONSTRAINT IF EXISTS assessment_question_review_history_action_check;
ALTER TABLE assessment_question_review_history ADD CONSTRAINT assessment_question_review_history_action_check
  CHECK (action IN ('created','edited','submitted','approved','rejected','archived','restored'));
CREATE INDEX IF NOT EXISTS assessment_bank_question_pool_idx
  ON assessment_bank_questions (bank_id, review_status, difficulty, qtype);

-- Question version snapshots are immutable once written.
CREATE OR REPLACE FUNCTION assessment_forbid_snapshot_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Assessment snapshots are immutable (%.%)', TG_TABLE_NAME, TG_ARGV[0]
    USING ERRCODE = 'integrity_constraint_violation';
END $$ LANGUAGE plpgsql;
CREATE TRIGGER assessment_question_versions_immutable
  BEFORE UPDATE OF snapshot ON assessment_question_versions
  FOR EACH ROW WHEN (OLD.snapshot IS DISTINCT FROM NEW.snapshot)
  EXECUTE FUNCTION assessment_forbid_snapshot_change('snapshot');

-- ---------------------------------------------------------- assessments
ALTER TABLE assessments
  ADD COLUMN IF NOT EXISTS engine_version SMALLINT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS difficulty_mode TEXT NOT NULL DEFAULT 'per_difficulty',
  ADD COLUMN IF NOT EXISTS marks_equal NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS max_marks NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS question_types JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS negative_mode TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS negative_fixed NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS negative_easy NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS negative_medium NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS negative_hard NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS marks_visible BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS access_code_secret TEXT,
  ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS published_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS results_released_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE assessments ADD CONSTRAINT assessments_engine_version_check CHECK (engine_version IN (1,2));
ALTER TABLE assessments ADD CONSTRAINT assessments_difficulty_mode_check
  CHECK (difficulty_mode IN ('per_difficulty','unrestricted'));
ALTER TABLE assessments ADD CONSTRAINT assessments_marks_equal_check CHECK (marks_equal IS NULL OR marks_equal > 0);
ALTER TABLE assessments ADD CONSTRAINT assessments_max_marks_check CHECK (max_marks IS NULL OR max_marks > 0);
ALTER TABLE assessments ADD CONSTRAINT assessments_negative_mode_check
  CHECK (negative_mode IN ('none','fixed','per_difficulty'));
ALTER TABLE assessments ADD CONSTRAINT assessments_negative_values_check
  CHECK (negative_fixed >= 0 AND negative_easy >= 0 AND negative_medium >= 0 AND negative_hard >= 0);
UPDATE assessments SET max_marks = CAST(total_points AS NUMERIC(12,2)) WHERE max_marks IS NULL AND total_points > 0;
-- Unrestricted selection draws an exact total from any difficulty.
ALTER TABLE assessments DROP CONSTRAINT IF EXISTS assessments_published_distribution_check;
ALTER TABLE assessments ADD CONSTRAINT assessments_published_distribution_check
  CHECK (status <> 'published' OR difficulty_mode = 'unrestricted' OR easy_count + medium_count + hard_count = question_count);

CREATE TABLE IF NOT EXISTS assessment_source_banks (
  assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  bank_id TEXT NOT NULL REFERENCES assessment_banks(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (assessment_id, bank_id)
);
CREATE INDEX IF NOT EXISTS assessment_source_banks_bank_idx ON assessment_source_banks (bank_id);
INSERT INTO assessment_source_banks (assessment_id, bank_id, position)
  SELECT id, bank_id, 0 FROM assessments WHERE bank_id IS NOT NULL ON CONFLICT DO NOTHING;

ALTER TABLE assessment_student_groups
  ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE INDEX IF NOT EXISTS assessment_group_members_student_idx ON assessment_group_members (student_id, group_id);

-- ----------------------------------------------- frozen question pool
ALTER TABLE assessment_questions
  ADD COLUMN IF NOT EXISTS version_id BIGINT REFERENCES assessment_question_versions(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS content_json JSONB,
  ADD COLUMN IF NOT EXISTS bank_id TEXT,
  ADD COLUMN IF NOT EXISTS marks NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS negative_marks NUMERIC(10,2) NOT NULL DEFAULT 0;
ALTER TABLE assessment_questions ADD CONSTRAINT assessment_questions_marks_check
  CHECK ((marks IS NULL OR marks > 0) AND negative_marks >= 0);
CREATE INDEX IF NOT EXISTS assessment_questions_pool_idx ON assessment_questions (assessment_id, difficulty);
CREATE UNIQUE INDEX IF NOT EXISTS assessment_questions_unique_source_idx
  ON assessment_questions (assessment_id, source_question_id) WHERE version_id IS NOT NULL;
CREATE TRIGGER assessment_questions_content_immutable
  BEFORE UPDATE OF content_json ON assessment_questions
  FOR EACH ROW WHEN (OLD.content_json IS NOT NULL AND OLD.content_json IS DISTINCT FROM NEW.content_json)
  EXECUTE FUNCTION assessment_forbid_snapshot_change('content_json');

-- ------------------------------------------------------------- attempts
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM assessment_attempts WHERE status = 'in_progress'
             GROUP BY assessment_id, student_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Some students have more than one in-progress attempt for an assessment; finish them before migrating.';
  END IF;
END $$;
ALTER TABLE assessment_attempts
  ADD COLUMN IF NOT EXISTS engine_version SMALLINT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS last_seq BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS obtained_marks NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS max_marks NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS submit_idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS access_window BIGINT;
UPDATE assessment_attempts t SET obtained_marks = CAST(t.score AS NUMERIC(12,2)),
    max_marks = CAST(a.total_points AS NUMERIC(12,2))
  FROM assessments a WHERE a.id = t.assessment_id AND t.score IS NOT NULL AND t.obtained_marks IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS assessment_attempts_one_active_idx
  ON assessment_attempts (assessment_id, student_id) WHERE status = 'in_progress';

-- ------------------------------------------------------ served questions
ALTER TABLE assessment_attempt_questions
  ADD COLUMN IF NOT EXISTS version_id BIGINT REFERENCES assessment_question_versions(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS bank_question_id TEXT,
  ADD COLUMN IF NOT EXISTS qtype TEXT,
  ADD COLUMN IF NOT EXISTS difficulty TEXT,
  ADD COLUMN IF NOT EXISTS negative_marks NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS awarded_marks NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS grade_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS is_correct BOOLEAN,
  ADD COLUMN IF NOT EXISTS answered BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS graded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS graded_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS grader_feedback TEXT NOT NULL DEFAULT '';
ALTER TABLE assessment_attempt_questions ADD CONSTRAINT assessment_attempt_questions_grade_status_check
  CHECK (grade_status IN ('pending','auto','manual'));
ALTER TABLE assessment_attempt_questions ADD CONSTRAINT assessment_attempt_questions_marks_check
  CHECK (negative_marks >= 0 AND (awarded_marks IS NULL OR (awarded_marks <= assigned_points AND awarded_marks >= -negative_marks)));
CREATE UNIQUE INDEX IF NOT EXISTS assessment_attempt_questions_unique_bank_question_idx
  ON assessment_attempt_questions (attempt_id, bank_question_id) WHERE bank_question_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS assessment_attempt_questions_bank_question_idx
  ON assessment_attempt_questions (bank_question_id) WHERE bank_question_id IS NOT NULL;
CREATE TRIGGER assessment_attempt_questions_snapshot_immutable
  BEFORE UPDATE OF snapshot_json ON assessment_attempt_questions
  FOR EACH ROW WHEN (OLD.snapshot_json IS DISTINCT FROM NEW.snapshot_json)
  EXECUTE FUNCTION assessment_forbid_snapshot_change('snapshot_json');

-- -------------------------------------------------------------- answers
ALTER TABLE assessment_answers
  ADD COLUMN IF NOT EXISTS response JSONB,
  ADD COLUMN IF NOT EXISTS client_seq BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS server_seq BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS answered BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS saved_at TIMESTAMPTZ;

-- ---------------------------------------------------- integrity events
CREATE TABLE IF NOT EXISTS assessment_attempt_events (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES assessment_attempts(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN
    ('tab_switch','fullscreen_exit','visibility_hidden','visibility_visible','window_blur','window_focus',
     'copy','paste','context_menu','network_offline','network_online')),
  client_time TIMESTAMPTZ,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS assessment_attempt_events_attempt_idx ON assessment_attempt_events (attempt_id, event_type);
"""


DOWNGRADE_SQL = r"""
DROP TABLE IF EXISTS assessment_attempt_events;

ALTER TABLE assessment_answers
  DROP COLUMN IF EXISTS saved_at, DROP COLUMN IF EXISTS answered, DROP COLUMN IF EXISTS server_seq,
  DROP COLUMN IF EXISTS client_seq, DROP COLUMN IF EXISTS response;

DROP TRIGGER IF EXISTS assessment_attempt_questions_snapshot_immutable ON assessment_attempt_questions;
DROP INDEX IF EXISTS assessment_attempt_questions_bank_question_idx;
DROP INDEX IF EXISTS assessment_attempt_questions_unique_bank_question_idx;
ALTER TABLE assessment_attempt_questions DROP CONSTRAINT IF EXISTS assessment_attempt_questions_marks_check;
ALTER TABLE assessment_attempt_questions DROP CONSTRAINT IF EXISTS assessment_attempt_questions_grade_status_check;
ALTER TABLE assessment_attempt_questions
  DROP COLUMN IF EXISTS grader_feedback, DROP COLUMN IF EXISTS graded_at, DROP COLUMN IF EXISTS graded_by,
  DROP COLUMN IF EXISTS answered, DROP COLUMN IF EXISTS is_correct, DROP COLUMN IF EXISTS grade_status,
  DROP COLUMN IF EXISTS awarded_marks, DROP COLUMN IF EXISTS negative_marks, DROP COLUMN IF EXISTS difficulty,
  DROP COLUMN IF EXISTS qtype, DROP COLUMN IF EXISTS bank_question_id, DROP COLUMN IF EXISTS version_id;

DROP INDEX IF EXISTS assessment_attempts_one_active_idx;
ALTER TABLE assessment_attempts
  DROP COLUMN IF EXISTS access_window, DROP COLUMN IF EXISTS last_activity_at,
  DROP COLUMN IF EXISTS submit_idempotency_key, DROP COLUMN IF EXISTS max_marks,
  DROP COLUMN IF EXISTS obtained_marks, DROP COLUMN IF EXISTS last_seq, DROP COLUMN IF EXISTS engine_version;

DROP TRIGGER IF EXISTS assessment_questions_content_immutable ON assessment_questions;
DROP INDEX IF EXISTS assessment_questions_unique_source_idx;
DROP INDEX IF EXISTS assessment_questions_pool_idx;
ALTER TABLE assessment_questions DROP CONSTRAINT IF EXISTS assessment_questions_marks_check;
ALTER TABLE assessment_questions
  DROP COLUMN IF EXISTS negative_marks, DROP COLUMN IF EXISTS marks, DROP COLUMN IF EXISTS bank_id,
  DROP COLUMN IF EXISTS content_json, DROP COLUMN IF EXISTS version_id;

DROP INDEX IF EXISTS assessment_group_members_student_idx;
ALTER TABLE assessment_student_groups
  DROP COLUMN IF EXISTS created_at, DROP COLUMN IF EXISTS created_by, DROP COLUMN IF EXISTS description;

DROP TABLE IF EXISTS assessment_source_banks;

-- Unrestricted published assessments cannot satisfy the legacy distribution rule.
UPDATE assessments SET status = 'unpublished'
  WHERE status = 'published' AND difficulty_mode = 'unrestricted' AND easy_count + medium_count + hard_count <> question_count;
ALTER TABLE assessments DROP CONSTRAINT IF EXISTS assessments_published_distribution_check;
ALTER TABLE assessments ADD CONSTRAINT assessments_published_distribution_check
  CHECK (status <> 'published' OR easy_count + medium_count + hard_count = question_count);
ALTER TABLE assessments DROP CONSTRAINT IF EXISTS assessments_negative_values_check;
ALTER TABLE assessments DROP CONSTRAINT IF EXISTS assessments_negative_mode_check;
ALTER TABLE assessments DROP CONSTRAINT IF EXISTS assessments_max_marks_check;
ALTER TABLE assessments DROP CONSTRAINT IF EXISTS assessments_marks_equal_check;
ALTER TABLE assessments DROP CONSTRAINT IF EXISTS assessments_difficulty_mode_check;
ALTER TABLE assessments DROP CONSTRAINT IF EXISTS assessments_engine_version_check;
ALTER TABLE assessments
  DROP COLUMN IF EXISTS results_released_by, DROP COLUMN IF EXISTS closed_at, DROP COLUMN IF EXISTS published_by,
  DROP COLUMN IF EXISTS published_at, DROP COLUMN IF EXISTS access_code_secret, DROP COLUMN IF EXISTS marks_visible,
  DROP COLUMN IF EXISTS negative_hard, DROP COLUMN IF EXISTS negative_medium, DROP COLUMN IF EXISTS negative_easy,
  DROP COLUMN IF EXISTS negative_fixed, DROP COLUMN IF EXISTS negative_mode, DROP COLUMN IF EXISTS question_types,
  DROP COLUMN IF EXISTS max_marks, DROP COLUMN IF EXISTS marks_equal, DROP COLUMN IF EXISTS difficulty_mode,
  DROP COLUMN IF EXISTS engine_version;

DROP TRIGGER IF EXISTS assessment_question_versions_immutable ON assessment_question_versions;
DROP FUNCTION IF EXISTS assessment_forbid_snapshot_change();

DROP INDEX IF EXISTS assessment_bank_question_pool_idx;
DELETE FROM assessment_question_review_history WHERE action = 'submitted';
ALTER TABLE assessment_question_review_history DROP CONSTRAINT IF EXISTS assessment_question_review_history_action_check;
ALTER TABLE assessment_question_review_history ADD CONSTRAINT assessment_question_review_history_action_check
  CHECK (action IN ('created','edited','approved','rejected','archived','restored'));
UPDATE assessment_bank_questions SET review_status = 'pending' WHERE review_status = 'draft';
ALTER TABLE assessment_bank_questions DROP CONSTRAINT IF EXISTS assessment_bank_questions_review_status_check;
ALTER TABLE assessment_bank_questions ADD CONSTRAINT assessment_bank_questions_review_status_check
  CHECK (review_status IN ('pending','approved','rejected','archived'));
DROP TRIGGER IF EXISTS assessment_bank_question_fill_qtype ON assessment_bank_questions;
DROP FUNCTION IF EXISTS assessment_bank_question_fill_qtype();
ALTER TABLE assessment_bank_questions DROP CONSTRAINT IF EXISTS assessment_bank_questions_qtype_check;
ALTER TABLE assessment_bank_questions
  DROP COLUMN IF EXISTS updated_by, DROP COLUMN IF EXISTS rubric, DROP COLUMN IF EXISTS coding_json,
  DROP COLUMN IF EXISTS accepted_answers, DROP COLUMN IF EXISTS tags, DROP COLUMN IF EXISTS qtype;

ALTER TABLE assessment_banks DROP COLUMN IF EXISTS updated_by, DROP COLUMN IF EXISTS archived_at;
"""


def _run(sql: str) -> None:
    # Raw cursor without parameters: no bind-parameter or percent parsing.
    raw = op.get_bind().connection.dbapi_connection
    with raw.cursor() as cursor:
        cursor.execute(sql)


def upgrade() -> None:
    _run(UPGRADE_SQL)


def downgrade() -> None:
    _run(DOWNGRADE_SQL)
