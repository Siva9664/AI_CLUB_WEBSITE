"""Google Sheets: separate Students, Administrators and Student Groups worksheets

``sheets_sync_rows`` now tracks one row per (worksheet, record): a user id on the Students or Administrators
worksheet, a group id on the Student Groups worksheet. The previous single-worksheet tracking cannot be
mapped onto the new layout, so it is cleared; the next synchronisation therefore rebuilds every worksheet in
full. Nothing in the spreadsheet is read or deleted by this migration.

Revision ID: 0011_sheets_worksheets
Revises: 0010_sheets_outbox
Create Date: 2026-12-06
"""

from alembic import op

revision = "0011_sheets_worksheets"
down_revision = "0010_sheets_outbox"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
DELETE FROM sheets_sync_rows;
ALTER TABLE sheets_sync_rows RENAME COLUMN user_id TO record_key;
ALTER TABLE sheets_sync_rows ADD COLUMN sheet TEXT NOT NULL DEFAULT 'students'
  CHECK (sheet IN ('students', 'administrators', 'groups'));
ALTER TABLE sheets_sync_rows ALTER COLUMN sheet DROP DEFAULT;
ALTER TABLE sheets_sync_rows DROP CONSTRAINT sheets_sync_rows_pkey;
ALTER TABLE sheets_sync_rows ADD PRIMARY KEY (sheet, record_key);
ALTER TABLE sheets_sync_rows ALTER COLUMN member_id DROP NOT NULL;
""")


def downgrade() -> None:
    op.execute("""
DELETE FROM sheets_sync_rows;
ALTER TABLE sheets_sync_rows DROP CONSTRAINT sheets_sync_rows_pkey;
ALTER TABLE sheets_sync_rows DROP COLUMN sheet;
ALTER TABLE sheets_sync_rows RENAME COLUMN record_key TO user_id;
ALTER TABLE sheets_sync_rows ADD PRIMARY KEY (user_id);
ALTER TABLE sheets_sync_rows ALTER COLUMN member_id SET NOT NULL;
""")
