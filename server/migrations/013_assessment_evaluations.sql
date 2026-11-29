-- Evaluation working copies, publication snapshots, and append-only revision history.
ALTER TABLE assessment_attempts ADD COLUMN evaluation_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE assessment_attempts ADD COLUMN evaluation_feedback TEXT NOT NULL DEFAULT '';
ALTER TABLE assessment_attempts ADD COLUMN evaluation_completed_at TEXT;
ALTER TABLE assessment_attempts ADD COLUMN evaluation_updated_at TEXT;
ALTER TABLE assessment_attempts ADD COLUMN published_evaluation TEXT CHECK(published_evaluation IS NULL OR json_valid(published_evaluation));
ALTER TABLE assessment_answers ADD COLUMN manual_override INTEGER NOT NULL DEFAULT 0 CHECK(manual_override IN (0,1));
UPDATE assessment_attempts SET evaluation_completed_at=graded_at WHERE status='submitted' AND graded_at IS NOT NULL;
CREATE TABLE assessment_evaluation_history (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 attempt_id TEXT NOT NULL REFERENCES assessment_attempts(id) ON DELETE CASCADE,
 actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
 action TEXT NOT NULL,
 version INTEGER NOT NULL,
 reason TEXT NOT NULL DEFAULT '',
 before_json TEXT NOT NULL CHECK(json_valid(before_json)),
 after_json TEXT NOT NULL CHECK(json_valid(after_json)),
 created_at TEXT NOT NULL
);
CREATE INDEX assessment_evaluation_history_attempt_idx ON assessment_evaluation_history(attempt_id,id);
