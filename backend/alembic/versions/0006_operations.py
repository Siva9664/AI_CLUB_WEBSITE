"""Operations: settings history, email delivery log, default platform settings

Adds:
- ``settings_history``: every change made through the settings API.
- ``email_delivery_events``: a status-transition log for ``email_outbox``,
  written by triggers so every producer (API, worker, legacy) is captured.
- The ``system.test`` email template used by the "send test email" action.
- Default settings rows (inserted only when the key does not exist yet):
  ``assessments.marks_visible_default`` = false (private) and
  ``registration.enabled`` = false (public).

Existing rows are preserved. The downgrade drops the history/log tables and
triggers, and removes the default settings only when nobody changed them.

Revision ID: 0006_operations
Revises: 0005_community_notifications
Create Date: 2026-12-05
"""

from alembic import op

revision = "0006_operations"
down_revision = "0005_community_notifications"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS settings_history (
          id TEXT PRIMARY KEY,
          key TEXT NOT NULL,
          old_value TEXT,
          new_value TEXT NOT NULL,
          old_is_public BOOLEAN,
          new_is_public BOOLEAN NOT NULL,
          changed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
          changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS settings_history_key_idx ON settings_history (key, changed_at DESC);
        CREATE INDEX IF NOT EXISTS settings_history_recent_idx ON settings_history (changed_at DESC);

        CREATE TABLE IF NOT EXISTS email_delivery_events (
          id BIGSERIAL PRIMARY KEY,
          outbox_id TEXT NOT NULL REFERENCES email_outbox(id) ON DELETE CASCADE,
          from_status TEXT,
          to_status TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          error TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS email_delivery_events_outbox_idx ON email_delivery_events (outbox_id, id);
        CREATE INDEX IF NOT EXISTS email_delivery_events_recent_idx ON email_delivery_events (created_at DESC);

        CREATE OR REPLACE FUNCTION fn_email_outbox_delivery_log() RETURNS trigger AS $$
        BEGIN
          IF TG_OP = 'INSERT' THEN
            INSERT INTO email_delivery_events (outbox_id, from_status, to_status, attempts, error)
            VALUES (NEW.id, NULL, NEW.status, NEW.attempts, NEW.last_error);
          ELSE
            INSERT INTO email_delivery_events (outbox_id, from_status, to_status, attempts, error)
            VALUES (NEW.id, OLD.status, NEW.status, NEW.attempts, NEW.last_error);
          END IF;
          RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;

        DROP TRIGGER IF EXISTS email_outbox_delivery_insert ON email_outbox;
        CREATE TRIGGER email_outbox_delivery_insert AFTER INSERT ON email_outbox
          FOR EACH ROW EXECUTE FUNCTION fn_email_outbox_delivery_log();
        DROP TRIGGER IF EXISTS email_outbox_delivery_update ON email_outbox;
        CREATE TRIGGER email_outbox_delivery_update AFTER UPDATE OF status ON email_outbox
          FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
          EXECUTE FUNCTION fn_email_outbox_delivery_log();

        INSERT INTO settings (key, value, is_public, updated_at) VALUES
          ('assessments.marks_visible_default', 'false', FALSE, NOW()),
          ('registration.enabled', 'false', TRUE, NOW())
        ON CONFLICT (key) DO NOTHING;
        INSERT INTO email_templates (key, name, subject, body_text, is_system) VALUES
          ('system.test', 'Test email', 'SIET AI Club test email',
           E'Hello {name},\n\nThis is a test email sent from the SIET AI Club administration panel '
           || E'using the {transport} transport. No action is needed.\n\n{site_url}', TRUE)
        ON CONFLICT (key) DO NOTHING;
        """
    )


def downgrade() -> None:
    op.execute(
        """
        DELETE FROM settings
          WHERE updated_by IS NULL
            AND ((key = 'assessments.marks_visible_default' AND value = 'false' AND is_public = FALSE)
              OR (key = 'registration.enabled' AND value = 'false' AND is_public = TRUE))
            AND NOT EXISTS (SELECT 1 FROM settings_history h WHERE h.key = settings.key);
        DELETE FROM email_templates WHERE key = 'system.test' AND updated_by IS NULL;
        DROP TRIGGER IF EXISTS email_outbox_delivery_update ON email_outbox;
        DROP TRIGGER IF EXISTS email_outbox_delivery_insert ON email_outbox;
        DROP FUNCTION IF EXISTS fn_email_outbox_delivery_log();
        DROP TABLE IF EXISTS email_delivery_events;
        DROP TABLE IF EXISTS settings_history;
        """
    )
