"""Operations: media library, backups, settings history (owned by the operations track)

Placeholder created so parallel tracks share a fixed revision chain. The owning
track replaces the body; leave it a no-op until then.

Revision ID: 0006_operations
Revises: 0005_community_notifications
Create Date: 2026-12-05
"""

revision = "0006_operations"
down_revision = "0005_community_notifications"
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
