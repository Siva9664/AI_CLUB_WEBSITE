-- Preserve all existing responses; review flags are optional student navigation metadata.
ALTER TABLE assessment_answers ADD COLUMN flagged_for_review INTEGER NOT NULL DEFAULT 0 CHECK(flagged_for_review IN (0,1));
CREATE INDEX assessment_attempts_expiry_idx ON assessment_attempts(status,expires_at);
