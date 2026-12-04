-- Migration 014: record the result of audited operations for authorized filtering.
ALTER TABLE activity_logs
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'success'
  CHECK (status IN ('success','failure','blocked'));

CREATE INDEX IF NOT EXISTS activity_status_recent_idx
  ON activity_logs (status,created_at DESC);
