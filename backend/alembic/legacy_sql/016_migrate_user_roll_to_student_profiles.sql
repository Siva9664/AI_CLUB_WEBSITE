-- Migration 016: Migrate roll_number from users to student_profiles as academic_roll_number
-- This migration preserves existing values and aborts on conflicting legitimate roll numbers.

BEGIN;

-- Count conflicting roll numbers (both present and different after trimming whitespace)
DO $$
DECLARE
    conflict_cnt INTEGER;
BEGIN
    SELECT COUNT(*) INTO conflict_cnt
    FROM users u
    JOIN student_profiles sp ON sp.user_id = u.id
    WHERE u.roll_number IS NOT NULL
      AND trim(u.roll_number) <> ''
      AND sp.academic_roll_number IS NOT NULL
      AND trim(sp.academic_roll_number) <> ''
      AND trim(u.roll_number) <> trim(sp.academic_roll_number);
    IF conflict_cnt > 0 THEN
        RAISE EXCEPTION 'Roll number conflict: % rows have differing roll numbers between users and student_profiles', conflict_cnt;
    END IF;
END $$;

-- Populate academic_roll_number where missing, using users.roll_number (trimmed)
UPDATE student_profiles sp
SET academic_roll_number = trim(u.roll_number)
FROM users u
WHERE sp.user_id = u.id
  AND (sp.academic_roll_number IS NULL OR trim(sp.academic_roll_number) = '')
  AND u.roll_number IS NOT NULL
  AND trim(u.roll_number) <> '';

-- Ensure uniqueness (case‑insensitive) on academic_roll_number where present
CREATE UNIQUE INDEX IF NOT EXISTS student_profiles_academic_roll_number_ci_idx
    ON student_profiles (LOWER(academic_roll_number))
    WHERE academic_roll_number IS NOT NULL AND trim(academic_roll_number) <> '';

COMMIT;
