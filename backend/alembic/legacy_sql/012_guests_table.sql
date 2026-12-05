-- Migration 012: Guest speakers table and contact information settings.
-- Guest information is stored in a dedicated table for richer structured data.

CREATE TABLE IF NOT EXISTS guests (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  designation TEXT NOT NULL DEFAULT '' CHECK (length(designation) <= 300),
  organization TEXT NOT NULL DEFAULT '' CHECK (length(organization) <= 300),
  bio TEXT NOT NULL DEFAULT '',
  event_name TEXT NOT NULL DEFAULT '' CHECK (length(event_name) <= 300),
  event_date DATE,
  photo_file_id TEXT REFERENCES files(id) ON DELETE SET NULL,
  is_public BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','hidden')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS guests_status_idx
  ON guests (status, is_public, event_date DESC, sort_order);
