"""Google Sheets backup/sync bookkeeping

Adds ``sheets_sync_rows`` (what was last pushed per member, by content hash)
and ``sheets_sync_runs`` (history of incremental, reconcile and manual runs).
No existing table is modified. The downgrade drops only these two tables.

Revision ID: 0007_sheets_sync
Revises: 0006_operations
Create Date: 2026-12-06
"""

from alembic import op

revision = "0007_sheets_sync"
down_revision = "0006_operations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
CREATE TABLE IF NOT EXISTS sheets_sync_rows (
  member_id TEXT PRIMARY KEY,
  row_hash TEXT NOT NULL,
  row_number INTEGER NOT NULL,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sheets_sync_runs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('incremental', 'reconcile', 'manual')),
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'succeeded', 'failed')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  rows_upserted INTEGER NOT NULL DEFAULT 0,
  rows_removed INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  truncated BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS sheets_sync_runs_started_idx ON sheets_sync_runs (started_at DESC);
"""
    )


def downgrade() -> None:
    op.execute(
        """
DROP INDEX IF EXISTS sheets_sync_runs_started_idx;
DROP TABLE IF EXISTS sheets_sync_runs;
DROP TABLE IF EXISTS sheets_sync_rows;
"""
    )
