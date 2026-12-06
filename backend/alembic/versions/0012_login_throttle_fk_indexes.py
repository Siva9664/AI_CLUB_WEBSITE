"""Progressive sign-in delays and indexes on frequently joined foreign keys

``rate_limit_counters.updated_at`` records the time of the latest hit, so sign-in failures can impose a short,
growing delay instead of a fixed lockout. The indexes cover foreign keys that are used for lookups or by
cascading deletes (for example ``sessions(user_id)`` when an account is removed or signed out everywhere).
Both changes are additive; no rows are modified.

Revision ID: 0012_login_throttle_fk_indexes
Revises: 0011_sheets_worksheets
Create Date: 2026-12-07
"""

from alembic import op

revision = "0012_login_throttle_fk_indexes"
down_revision = "0011_sheets_worksheets"
branch_labels = None
depends_on = None

INDEXES = {
    "sessions_user_id_idx": "sessions (user_id)",
    "activity_logs_actor_id_idx": "activity_logs (actor_id)",
    "email_outbox_recipient_id_idx": "email_outbox (recipient_id)",
    "notification_events_actor_id_idx": "notification_events (actor_id)",
    "assessment_answers_question_id_idx": "assessment_answers (question_id)",
    "assessment_attempt_questions_question_id_idx": "assessment_attempt_questions (question_id)",
    "assessment_attempt_questions_version_id_idx": "assessment_attempt_questions (version_id)",
    "assessment_questions_version_id_idx": "assessment_questions (version_id)",
    "assessments_bank_id_idx": "assessments (bank_id)",
    "community_posts_author_id_idx": "community_posts (author_id)",
    "community_comments_author_id_idx": "community_comments (author_id)",
    "community_reports_post_id_idx": "community_reports (post_id)",
    "community_reports_comment_id_idx": "community_reports (comment_id)",
    "gallery_items_category_id_idx": "gallery_items (category_id)",
    "gallery_items_file_id_idx": "gallery_items (file_id)",
    "files_uploaded_by_idx": "files (uploaded_by)",
    "student_profiles_avatar_file_id_idx": "student_profiles (avatar_file_id)",
}


def upgrade() -> None:
    op.execute("ALTER TABLE rate_limit_counters ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()")
    for name, target in INDEXES.items():
        op.execute(f"CREATE INDEX IF NOT EXISTS {name} ON {target}")


def downgrade() -> None:
    for name in INDEXES:
        op.execute(f"DROP INDEX IF EXISTS {name}")
    op.execute("ALTER TABLE rate_limit_counters DROP COLUMN IF EXISTS updated_at")
