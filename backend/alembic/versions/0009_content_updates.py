"""Administrator-managed news sources and automatic publication

Adds descriptive columns and a ``is_custom`` flag to ``news_sources`` so that
administrators can register their own RSS/Atom feeds next to the reviewed
catalog, and publishes aggregated items that were waiting for approval (the
approval step no longer exists). The category policy table is no longer used
and is left in place untouched. The downgrade removes only the added columns
and custom sources.

Revision ID: 0009_content_updates
Revises: 0008_backup_change_tracking
Create Date: 2026-12-06
"""

from alembic import op

revision = "0009_content_updates"
down_revision = "0008_backup_change_tracking"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
ALTER TABLE news_sources ADD COLUMN IF NOT EXISTS is_custom BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE news_sources ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE news_sources ADD COLUMN IF NOT EXISTS url TEXT;
ALTER TABLE news_sources ADD COLUMN IF NOT EXISTS homepage TEXT;
ALTER TABLE news_sources ADD COLUMN IF NOT EXISTS category TEXT;
ALTER TABLE news_sources ADD COLUMN IF NOT EXISTS attribution TEXT;
ALTER TABLE news_sources ADD COLUMN IF NOT EXISTS interval_hours INTEGER NOT NULL DEFAULT 6;
ALTER TABLE news_sources ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE UNIQUE INDEX IF NOT EXISTS news_sources_custom_url_idx ON news_sources (url) WHERE is_custom;

UPDATE content_entries c SET status = 'published', published_at = COALESCE(c.published_at, n.published_at, NOW()), updated_at = NOW()
FROM news_details n
WHERE n.content_id = c.id AND n.approval = 'pending' AND n.source_id IS NOT NULL AND c.status = 'draft';
UPDATE news_details SET approval = 'approved', updated_at = NOW() WHERE approval = 'pending' AND source_id IS NOT NULL;
"""
    )


def downgrade() -> None:
    op.execute(
        """
DELETE FROM news_details WHERE source_id IN (SELECT id FROM news_sources WHERE is_custom);
DELETE FROM news_sources WHERE is_custom;
DROP INDEX IF EXISTS news_sources_custom_url_idx;
ALTER TABLE news_sources DROP COLUMN IF EXISTS created_at;
ALTER TABLE news_sources DROP COLUMN IF EXISTS interval_hours;
ALTER TABLE news_sources DROP COLUMN IF EXISTS attribution;
ALTER TABLE news_sources DROP COLUMN IF EXISTS category;
ALTER TABLE news_sources DROP COLUMN IF EXISTS homepage;
ALTER TABLE news_sources DROP COLUMN IF EXISTS url;
ALTER TABLE news_sources DROP COLUMN IF EXISTS name;
ALTER TABLE news_sources DROP COLUMN IF EXISTS is_custom;
"""
    )
