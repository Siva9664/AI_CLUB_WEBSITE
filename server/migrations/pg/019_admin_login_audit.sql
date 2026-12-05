-- Migration 019: retain the last successful sign-in time for account administration.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS users_admin_status_idx
  ON users (role,status,last_login_at DESC);
