"""Assessment engine: banks, versions, access codes, snapshots, grading (owned by the assessment track)

Placeholder created so parallel tracks share a fixed revision chain. The owning
track replaces the body; leave it a no-op until then.

Revision ID: 0004_assessment_engine
Revises: 0003_content_cms
Create Date: 2026-12-05
"""

revision = "0004_assessment_engine"
down_revision = "0003_content_cms"
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
