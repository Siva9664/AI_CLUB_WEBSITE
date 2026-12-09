"""News illustrations: AI-generated editorial artwork for published articles without a displayable publisher image.

* ``news_illustrations``: at most one row per article (primary key ``content_id``), so an article is illustrated once
  and the stored image is reused by the feed and the article page. ``status`` is ``pending`` (queued), ``ready``
  (``file`` and ``alt`` set), ``failed`` (``error``; retried after ``next_attempt_at``, at most three attempts) or
  ``skipped`` (the article gained a publisher image or stopped being public). Token usage is recorded per attempt so
  the provider's cost can be checked on a sample before any backfill. Rows go with their article (ON DELETE
  CASCADE); the image files themselves are removed by the service.

No existing row is changed. The table gets the backup change-tracking trigger of migration 0008.

Revision ID: 0017_news_illustrations
Revises: 0016_news_reports
"""

from alembic import op

revision = "0017_news_illustrations"
down_revision = "0016_news_reports"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE news_illustrations (
          content_id TEXT PRIMARY KEY REFERENCES content_entries(id) ON DELETE CASCADE,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'failed', 'skipped')),
          file TEXT,
          alt TEXT,
          provider TEXT,
          model TEXT,
          prompt TEXT,
          attempts INTEGER NOT NULL DEFAULT 0,
          input_tokens INTEGER,
          output_tokens INTEGER,
          error TEXT,
          last_attempt_at TIMESTAMPTZ,
          next_attempt_at TIMESTAMPTZ,
          generated_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CHECK (status <> 'ready' OR (file IS NOT NULL AND alt IS NOT NULL))
        );
        CREATE INDEX news_illustrations_queue_idx ON news_illustrations (status, next_attempt_at);
        CREATE INDEX news_illustrations_attempt_idx ON news_illustrations (last_attempt_at);
        CREATE INDEX news_illustrations_file_idx ON news_illustrations (file) WHERE file IS NOT NULL;
        SELECT backup_track_table('news_illustrations');
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS news_illustrations;")
