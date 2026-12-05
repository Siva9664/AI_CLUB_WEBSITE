-- 014_unify_roll_number.sql
-- Ensure case-insensitive uniqueness of roll_number in users
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'users'
      AND indexname = 'users_roll_number_ci_idx'
  ) THEN
    CREATE UNIQUE INDEX users_roll_number_ci_idx ON users (LOWER("roll_number")) WHERE "roll_number" IS NOT NULL;
  END IF;
END
$$;
