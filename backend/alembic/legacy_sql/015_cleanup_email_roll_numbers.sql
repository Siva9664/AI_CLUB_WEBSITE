-- 015_cleanup_email_roll_numbers.sql
-- Nullify roll_number values that mistakenly contain email addresses
DO $$
BEGIN
  UPDATE users
  SET roll_number = NULL
  WHERE roll_number IS NOT NULL AND roll_number ~* '@';
END
$$;
