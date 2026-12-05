"""CMS entities: site content, team, mentors, events, projects, albums, news, chatbot FAQ (owned by the content track)

Placeholder created so parallel tracks share a fixed revision chain. The owning
track replaces the body; leave it a no-op until then.

Revision ID: 0003_content_cms
Revises: 0002_platform_foundation
Create Date: 2026-12-05
"""

revision = "0003_content_cms"
down_revision = "0002_platform_foundation"
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
