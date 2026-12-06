"""Announcements and audience-targeted notification dispatches (portals track)

Adds:
- ``announcements``: staff announcements with an audience, schedule, optional
  email and publish/unpublish lifecycle.
- ``notification_dispatches``: one row per fan-out (an announcement publish or
  a direct notification). Inbox rows in the legacy ``notification_events``
  table point at their dispatch so unpublishing removes exactly what was
  delivered.

Community tables (posts, comments, votes, reports, media) already exist in the
legacy baseline and are used unchanged. Existing rows are preserved; the
downgrade drops only what this revision adds.

Revision ID: 0005_community_notifications
Revises: 0004_assessment_engine
Create Date: 2026-12-05
"""

from alembic import op

revision = "0005_community_notifications"
down_revision = "0004_assessment_engine"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        r"""
        CREATE TABLE IF NOT EXISTS announcements (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL CHECK (char_length(title) BETWEEN 3 AND 180),
          body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 5000),
          link TEXT NOT NULL DEFAULT '/notifications'
            CHECK (char_length(link) <= 512 AND left(link, 1) = '/' AND left(link, 2) <> '//' AND strpos(link, '\') = 0),
          audience JSONB NOT NULL DEFAULT '{"scope":"all_students"}'::jsonb CHECK (jsonb_typeof(audience) = 'object'),
          send_email BOOLEAN NOT NULL DEFAULT FALSE,
          status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','scheduled','published','unpublished')),
          publish_at TIMESTAMPTZ,
          published_at TIMESTAMPTZ,
          unpublished_at TIMESTAMPTZ,
          recipient_count INTEGER NOT NULL DEFAULT 0,
          email_count INTEGER NOT NULL DEFAULT 0,
          created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
          updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CHECK (status <> 'scheduled' OR publish_at IS NOT NULL)
        );
        CREATE INDEX IF NOT EXISTS announcements_status_idx ON announcements (status, publish_at);
        CREATE INDEX IF NOT EXISTS announcements_recent_idx ON announcements (created_at DESC, id DESC);

        CREATE TABLE IF NOT EXISTS notification_dispatches (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL CHECK (kind IN ('announcement','direct')),
          announcement_id TEXT REFERENCES announcements(id) ON DELETE CASCADE,
          title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 180),
          body TEXT NOT NULL DEFAULT '' CHECK (char_length(body) <= 800),
          link TEXT NOT NULL DEFAULT '/notifications',
          audience JSONB NOT NULL DEFAULT '{}'::jsonb,
          recipient_count INTEGER NOT NULL DEFAULT 0,
          email_count INTEGER NOT NULL DEFAULT 0,
          created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CHECK ((kind = 'announcement') = (announcement_id IS NOT NULL))
        );
        CREATE INDEX IF NOT EXISTS notification_dispatches_recent_idx ON notification_dispatches (created_at DESC, id DESC);
        CREATE INDEX IF NOT EXISTS notification_dispatches_announcement_idx ON notification_dispatches (announcement_id);

        ALTER TABLE notification_events
          ADD COLUMN IF NOT EXISTS dispatch_id TEXT REFERENCES notification_dispatches(id) ON DELETE CASCADE;
        CREATE INDEX IF NOT EXISTS notification_events_dispatch_idx ON notification_events (dispatch_id)
          WHERE dispatch_id IS NOT NULL;
        """
    )


def downgrade() -> None:
    op.execute(
        """
        DELETE FROM notification_events WHERE dispatch_id IS NOT NULL;
        DROP INDEX IF EXISTS notification_events_dispatch_idx;
        ALTER TABLE notification_events DROP COLUMN IF EXISTS dispatch_id;
        DROP TABLE IF EXISTS notification_dispatches;
        DROP TABLE IF EXISTS announcements;
        """
    )
