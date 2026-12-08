"""News discovery: publisher of discovered articles, confirming publishers, and administrator domain lists.

* ``news_details.publisher``: the publisher domain of an article found through a search API (the search service is
  only the way it was found; the article is attributed to its publisher);
* ``news_details.confirmed_by``: allowlisted publishers that carried the same story when it was verified;
* ``news_discovery_domains``: domains administrators added to the discovery allowlist or blocklist (the reviewed base
  lists live in ``app/services/news/discovery_domains.json``). Tracked by the incremental backups (migration 0008).

Revision ID: 0014_news_discovery
Revises: 0013_news_automation
"""

from alembic import op

revision = "0014_news_discovery"
down_revision = "0013_news_automation"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE news_details ADD COLUMN IF NOT EXISTS publisher TEXT
          CHECK (publisher IS NULL OR (char_length(publisher) BETWEEN 3 AND 253 AND publisher = lower(publisher)));
        ALTER TABLE news_details ADD COLUMN IF NOT EXISTS confirmed_by TEXT[] NOT NULL DEFAULT '{}';
        CREATE INDEX IF NOT EXISTS news_details_review_idx ON news_details (approval, collected_at DESC) WHERE approval = 'pending';
        CREATE TABLE news_discovery_domains (
          domain TEXT PRIMARY KEY CHECK (domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
                                          AND char_length(domain) <= 253),
          list TEXT NOT NULL CHECK (list IN ('allow', 'block')),
          note TEXT CHECK (note IS NULL OR char_length(note) <= 200),
          created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        """
    )
    op.execute("SELECT backup_track_table('news_discovery_domains');")


def downgrade() -> None:
    op.execute(
        """
        DROP TABLE IF EXISTS news_discovery_domains;
        DROP INDEX IF EXISTS news_details_review_idx;
        ALTER TABLE news_details DROP COLUMN IF EXISTS confirmed_by;
        ALTER TABLE news_details DROP COLUMN IF EXISTS publisher;
        """
    )
