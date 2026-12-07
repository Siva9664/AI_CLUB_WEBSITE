"""Automated news: tags, feed images, cross-source coverage, 90-day archive, source health, run modes and managed categories

Additive only: new columns have defaults, existing rows keep their values. ``archived_at`` is backfilled from
``updated_at`` for rows that are already archived; ``news_ingestion_runs.mode`` is backfilled from the trigger
(administrator runs become ``manual``, scheduler runs ``daily``, the only schedule that existed). The built-in
categories are seeded so the administrator category list starts with the labels the code already uses. Both new
tables get the backup change-tracking triggers of migration 0008.

Revision ID: 0013_news_automation
Revises: 0012_login_throttle_fk_indexes
Create Date: 2026-12-07
"""

from alembic import op

revision = "0013_news_automation"
down_revision = "0012_login_throttle_fk_indexes"
branch_labels = None
depends_on = None

BUILTIN = [
    ("ai-news", "AI News", 10),
    ("technology-news", "Technology News", 20),
    ("hackathons", "Hackathons", 30),
    ("events-and-opportunities", "Events and Opportunities", 40),
    ("announcements", "Announcements", 50),
    ("events", "Events", 60),
    ("workshops", "Workshops", 70),
    ("achievements", "Achievements", 80),
]


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE news_details ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}';
        ALTER TABLE news_details ADD COLUMN IF NOT EXISTS image_url TEXT;
        ALTER TABLE news_details ADD COLUMN IF NOT EXISTS image_file TEXT;
        ALTER TABLE news_details ADD COLUMN IF NOT EXISTS coverage INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE news_details ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
        UPDATE news_details SET archived_at = updated_at WHERE archived AND archived_at IS NULL;
        CREATE INDEX IF NOT EXISTS news_details_tags_idx ON news_details USING GIN (tags);
        CREATE INDEX IF NOT EXISTS news_details_archive_idx ON news_details (archived, published_at);
        CREATE INDEX IF NOT EXISTS news_details_image_file_idx ON news_details (image_file) WHERE image_file IS NOT NULL;

        ALTER TABLE news_sources ADD COLUMN IF NOT EXISTS show_images BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE news_sources ADD COLUMN IF NOT EXISTS consecutive_failures INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE news_sources ADD COLUMN IF NOT EXISTS last_success_at TIMESTAMPTZ;
        ALTER TABLE news_sources ADD COLUMN IF NOT EXISTS last_failure_at TIMESTAMPTZ;
        ALTER TABLE news_sources ADD COLUMN IF NOT EXISTS last_error TEXT;

        CREATE TABLE IF NOT EXISTS news_coverage (
          content_id TEXT NOT NULL REFERENCES content_entries(id) ON DELETE CASCADE,
          source_id TEXT NOT NULL,
          url TEXT NOT NULL,
          title TEXT NOT NULL,
          seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (content_id, url)
        );

        ALTER TABLE news_ingestion_runs ADD COLUMN IF NOT EXISTS archived INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE news_ingestion_runs ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'incremental';
        UPDATE news_ingestion_runs SET mode = CASE WHEN trigger_type = 'admin' THEN 'manual' ELSE 'daily' END;
        ALTER TABLE news_ingestion_runs ADD CONSTRAINT news_ingestion_runs_mode_check
          CHECK (mode IN ('daily', 'incremental', 'manual', 'source'));
        ALTER TABLE news_ingestion_runs DROP CONSTRAINT IF EXISTS news_ingestion_runs_trigger_type_check;
        ALTER TABLE news_ingestion_runs ADD CONSTRAINT news_ingestion_runs_trigger_type_check
          CHECK (trigger_type IN ('admin', 'scheduler', 'cron'));

        CREATE TABLE IF NOT EXISTS news_categories (
          key TEXT PRIMARY KEY,
          label TEXT NOT NULL UNIQUE,
          description TEXT,
          keywords TEXT[] NOT NULL DEFAULT '{}',
          builtin BOOLEAN NOT NULL DEFAULT FALSE,
          enabled BOOLEAN NOT NULL DEFAULT TRUE,
          sort_order INTEGER NOT NULL DEFAULT 100,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS news_categories_updated_by_idx ON news_categories (updated_by);
        """
    )
    for key, label, order in BUILTIN:
        op.execute(
            f"INSERT INTO news_categories (key, label, builtin, sort_order) VALUES ('{key}', '{label}', TRUE, {order}) ON CONFLICT (key) DO NOTHING"
        )
    # Incremental backups track every application table (migration 0008). Attached after the seed rows, which the
    # migration recreates anyway, so the change log starts empty for these tables.
    op.execute("SELECT backup_track_table('news_categories'); SELECT backup_track_table('news_coverage');")


def downgrade() -> None:
    op.execute(
        """
        DROP TABLE IF EXISTS news_categories;
        UPDATE news_ingestion_runs SET trigger_type = 'scheduler' WHERE trigger_type = 'cron';
        ALTER TABLE news_ingestion_runs DROP CONSTRAINT IF EXISTS news_ingestion_runs_trigger_type_check;
        ALTER TABLE news_ingestion_runs ADD CONSTRAINT news_ingestion_runs_trigger_type_check CHECK (trigger_type IN ('admin', 'scheduler'));
        ALTER TABLE news_ingestion_runs DROP CONSTRAINT IF EXISTS news_ingestion_runs_mode_check;
        ALTER TABLE news_ingestion_runs DROP COLUMN IF EXISTS mode;
        ALTER TABLE news_ingestion_runs DROP COLUMN IF EXISTS archived;
        DROP TABLE IF EXISTS news_coverage;
        ALTER TABLE news_sources DROP COLUMN IF EXISTS last_error;
        ALTER TABLE news_sources DROP COLUMN IF EXISTS last_failure_at;
        ALTER TABLE news_sources DROP COLUMN IF EXISTS last_success_at;
        ALTER TABLE news_sources DROP COLUMN IF EXISTS consecutive_failures;
        ALTER TABLE news_sources DROP COLUMN IF EXISTS show_images;
        DROP INDEX IF EXISTS news_details_image_file_idx;
        DROP INDEX IF EXISTS news_details_archive_idx;
        DROP INDEX IF EXISTS news_details_tags_idx;
        ALTER TABLE news_details DROP COLUMN IF EXISTS archived_at;
        ALTER TABLE news_details DROP COLUMN IF EXISTS coverage;
        ALTER TABLE news_details DROP COLUMN IF EXISTS image_file;
        ALTER TABLE news_details DROP COLUMN IF EXISTS image_url;
        ALTER TABLE news_details DROP COLUMN IF EXISTS tags;
        """
    )
