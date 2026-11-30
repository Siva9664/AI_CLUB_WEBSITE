-- Migration 011: Add academic_roll_number to student_profiles and create achievements table.
-- academic_roll_number is the official university roll/register number.
-- member_id on users is the internal login identifier (club member ID).
-- These may differ; both are preserved separately.
-- Do NOT modify already-applied migrations.

ALTER TABLE student_profiles
  ADD COLUMN IF NOT EXISTS academic_roll_number TEXT NOT NULL DEFAULT '';

-- Existing accounts previously used member_id as the displayed register number.
-- Preserve that identity for migrated students while keeping the fields separate going forward.
UPDATE student_profiles p
SET academic_roll_number = u.member_id
FROM users u
WHERE p.user_id = u.id AND u.role = 'student' AND p.academic_roll_number = '';

CREATE UNIQUE INDEX IF NOT EXISTS student_profiles_roll_idx
  ON student_profiles (lower(academic_roll_number))
  WHERE academic_roll_number <> '';

-- Achievements: individual or team, with optional certificate/image, public or private.
CREATE TABLE IF NOT EXISTS achievements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  description TEXT NOT NULL DEFAULT '',
  achievement_type TEXT NOT NULL DEFAULT 'individual' CHECK (achievement_type IN ('individual','team')),
  category TEXT NOT NULL DEFAULT '' CHECK (length(category) <= 100),
  event_name TEXT NOT NULL DEFAULT '' CHECK (length(event_name) <= 300),
  event_date DATE,
  award_details TEXT NOT NULL DEFAULT '',
  position TEXT NOT NULL DEFAULT '' CHECK (length(position) <= 100),
  is_public BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','hidden')),
  file_id TEXT REFERENCES files(id) ON DELETE SET NULL,
  certificate_file_id TEXT REFERENCES files(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS achievements_status_idx
  ON achievements (status, is_public, event_date DESC);

-- Link achievements to students (many-to-many for team achievements).
CREATE TABLE IF NOT EXISTS achievement_students (
  achievement_id TEXT NOT NULL REFERENCES achievements(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (length(role) <= 100),
  PRIMARY KEY (achievement_id, student_id)
);

CREATE INDEX IF NOT EXISTS achievement_students_student_idx
  ON achievement_students (student_id);
