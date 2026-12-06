"""Platform foundation: roles, rate limits, password reset, email queue, jobs, contact.

Revision ID: 0002_platform_foundation
Revises: 0001_legacy_baseline
Create Date: 2026-12-05
"""

import json

from alembic import op

revision = "0002_platform_foundation"
down_revision = "0001_legacy_baseline"
branch_labels = None
depends_on = None


def upgrade() -> None:
    from app.core.permissions import SYSTEM_ROLES

    op.execute(
        """
        CREATE TABLE IF NOT EXISTS roles (
          key TEXT PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{2,40}$'),
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          base_role TEXT NOT NULL CHECK (base_role IN ('admin','student')),
          permissions JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(permissions) = 'array'),
          is_system BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        ALTER TABLE users ADD COLUMN IF NOT EXISTS role_key TEXT REFERENCES roles(key) ON UPDATE CASCADE;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_count INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS preferences JSONB NOT NULL DEFAULT '{}'::jsonb;
        CREATE INDEX IF NOT EXISTS users_lower_member_id_idx ON users (lower(member_id));
        CREATE INDEX IF NOT EXISTS users_lower_email_idx ON users (lower(email));
        CREATE INDEX IF NOT EXISTS users_lower_roll_idx ON users (lower(roll_number));
        CREATE INDEX IF NOT EXISTS users_role_key_idx ON users (role_key);
        CREATE INDEX IF NOT EXISTS student_profiles_lower_roll_idx ON student_profiles (lower(academic_roll_number));

        CREATE TABLE IF NOT EXISTS rate_limit_counters (
          bucket TEXT NOT NULL,
          window_start TIMESTAMPTZ NOT NULL,
          count INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (bucket, window_start)
        );

        CREATE TABLE IF NOT EXISTS password_reset_tokens (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          token_hash TEXT NOT NULL UNIQUE,
          expires_at TIMESTAMPTZ NOT NULL,
          used_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS password_reset_user_idx ON password_reset_tokens (user_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS email_templates (
          key TEXT PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_.-]{2,60}$'),
          name TEXT NOT NULL,
          subject TEXT NOT NULL,
          body_text TEXT NOT NULL,
          is_system BOOLEAN NOT NULL DEFAULT FALSE,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS email_outbox (
          id TEXT PRIMARY KEY,
          template_key TEXT,
          to_address TEXT NOT NULL,
          recipient_id TEXT REFERENCES users(id) ON DELETE SET NULL,
          subject TEXT NOT NULL,
          body_text TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'queued'
            CHECK (status IN ('queued','sending','sent','failed','held','cancelled')),
          attempts INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          sent_at TIMESTAMPTZ,
          created_by TEXT REFERENCES users(id) ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS email_outbox_due_idx ON email_outbox (status, next_attempt_at);

        CREATE TABLE IF NOT EXISTS job_runs (
          id TEXT PRIMARY KEY,
          job_key TEXT NOT NULL,
          owner TEXT NOT NULL,
          started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          finished_at TIMESTAMPTZ,
          status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','succeeded','failed','skipped')),
          detail JSONB NOT NULL DEFAULT '{}'::jsonb
        );
        CREATE INDEX IF NOT EXISTS job_runs_recent_idx ON job_runs (job_key, started_at DESC);

        CREATE TABLE IF NOT EXISTS contact_enquiries (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
          email TEXT NOT NULL CHECK (char_length(email) BETWEEN 5 AND 254),
          phone TEXT,
          subject TEXT NOT NULL CHECK (char_length(subject) BETWEEN 3 AND 160),
          message TEXT NOT NULL CHECK (char_length(message) BETWEEN 10 AND 5000),
          status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','in_progress','resolved','spam')),
          admin_notes TEXT NOT NULL DEFAULT '',
          ip_hash TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          resolved_by TEXT REFERENCES users(id) ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS contact_enquiries_status_idx ON contact_enquiries (status, created_at DESC);
        """
    )
    bind = op.get_bind()
    raw = bind.connection.dbapi_connection
    with raw.cursor() as cursor:
        for role in SYSTEM_ROLES:
            cursor.execute(
                """INSERT INTO roles (key, name, description, base_role, permissions, is_system)
                   VALUES (%s, %s, %s, %s, %s::jsonb, TRUE)
                   ON CONFLICT (key) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description,
                     base_role = EXCLUDED.base_role, permissions = EXCLUDED.permissions, is_system = TRUE,
                     updated_at = NOW()""",
                (role["key"], role["name"], role["description"], role["base_role"], json.dumps(role["permissions"])),
            )
        # Existing accounts keep their exact permissions; only labels are backfilled.
        cursor.execute("UPDATE users SET role_key = 'student' WHERE role = 'student' AND role_key IS NULL")
        cursor.execute(
            """UPDATE users SET role_key = 'super_admin'
               WHERE role = 'admin' AND role_key IS NULL AND permissions ? 'platform:super-admin'"""
        )
        templates = [
            (
                "auth.password_reset",
                "Password reset",
                "Reset your SIET AI Club password",
                "Hello {name},\n\nA password reset was requested for your SIET AI Club account. "
                "Use this link within 30 minutes:\n\n{reset_url}\n\nIf you did not request this, ignore this email.",
            ),
            (
                "account.created",
                "Account created",
                "Your SIET AI Club account",
                "Hello {name},\n\nAn account has been created for you. Sign in at {site_url}/login with your "
                "member ID {member_id}. You will be asked to change the temporary password provided by the club.",
            ),
            (
                "assessment.announced",
                "Assessment announcement",
                "New assessment: {title}",
                'Hello {name},\n\nA new assessment "{title}" is scheduled from {opens_at} to {closes_at}. '
                "Sign in at {site_url}/login to view instructions.",
            ),
            (
                "assessment.result_released",
                "Result released",
                "Result available: {title}",
                'Hello {name},\n\nYour result for "{title}" has been released. Sign in at {site_url}/login to view it.',
            ),
            ("announcement.general", "General announcement", "{title}", "Hello {name},\n\n{body}"),
        ]
        for key, name, subject, body in templates:
            cursor.execute(
                """INSERT INTO email_templates (key, name, subject, body_text, is_system)
                   VALUES (%s, %s, %s, %s, TRUE) ON CONFLICT (key) DO NOTHING""",
                (key, name, subject, body),
            )


def downgrade() -> None:
    op.execute(
        """
        DROP TABLE IF EXISTS contact_enquiries;
        DROP TABLE IF EXISTS job_runs;
        DROP TABLE IF EXISTS email_outbox;
        DROP TABLE IF EXISTS email_templates;
        DROP TABLE IF EXISTS password_reset_tokens;
        DROP TABLE IF EXISTS rate_limit_counters;
        ALTER TABLE users DROP COLUMN IF EXISTS preferences;
        ALTER TABLE users DROP COLUMN IF EXISTS failed_login_count;
        ALTER TABLE users DROP COLUMN IF EXISTS role_key;
        DROP TABLE IF EXISTS roles;
        """
    )
