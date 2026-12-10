"""Per-bank question allocations: an exact number of questions (optionally by difficulty) from each source bank.

* ``assessment_source_banks`` (the existing assessment-to-bank link) gains the required count, the per-difficulty
  counts and the bank's difficulty mode, with check constraints.
* ``assessments.bank_allocation`` is ``pooled`` (every existing assessment: the global counts are drawn from all
  selected banks together, exactly as before) or ``per_bank`` (each bank contributes its own counts).
* ``assessments.bank_plan`` freezes the per-bank allocation at publication, so attempts never depend on links that
  could change or disappear later.

Backward compatible: existing assessments become ``pooled`` and behave as before; nothing is rewritten.

Revision ID: 0018_assessment_bank_allocations
Revises: 0017_news_illustrations
"""

from alembic import op

revision = "0018_assessment_bank_allocations"
down_revision = "0017_news_illustrations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE assessments
          ADD COLUMN IF NOT EXISTS bank_allocation TEXT NOT NULL DEFAULT 'pooled',
          ADD COLUMN IF NOT EXISTS bank_plan JSONB;
        ALTER TABLE assessments DROP CONSTRAINT IF EXISTS assessments_bank_allocation_check;
        ALTER TABLE assessments ADD CONSTRAINT assessments_bank_allocation_check
          CHECK (bank_allocation IN ('pooled', 'per_bank'));
        ALTER TABLE assessments DROP CONSTRAINT IF EXISTS assessments_bank_plan_check;
        ALTER TABLE assessments ADD CONSTRAINT assessments_bank_plan_check
          CHECK (status <> 'published' OR bank_allocation = 'pooled' OR coalesce(jsonb_typeof(bank_plan), '') = 'array');

        ALTER TABLE assessment_source_banks
          ADD COLUMN IF NOT EXISTS difficulty_mode TEXT NOT NULL DEFAULT 'per_difficulty',
          ADD COLUMN IF NOT EXISTS easy_count INTEGER NOT NULL DEFAULT 0,
          ADD COLUMN IF NOT EXISTS medium_count INTEGER NOT NULL DEFAULT 0,
          ADD COLUMN IF NOT EXISTS hard_count INTEGER NOT NULL DEFAULT 0,
          ADD COLUMN IF NOT EXISTS question_count INTEGER NOT NULL DEFAULT 0,
          ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
        ALTER TABLE assessment_source_banks DROP CONSTRAINT IF EXISTS assessment_source_banks_counts_check;
        ALTER TABLE assessment_source_banks ADD CONSTRAINT assessment_source_banks_counts_check
          CHECK (difficulty_mode IN ('per_difficulty', 'unrestricted')
                 AND easy_count >= 0 AND medium_count >= 0 AND hard_count >= 0
                 AND question_count >= 0 AND question_count <= 200
                 AND (difficulty_mode = 'unrestricted' OR question_count = easy_count + medium_count + hard_count));
        CREATE UNIQUE INDEX IF NOT EXISTS assessment_source_banks_position_idx ON assessment_source_banks (assessment_id, position);
        """
    )


def downgrade() -> None:
    # Refuse rather than silently turn per-bank assessments into pooled ones with different question counts.
    op.execute(
        """
        DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM assessments WHERE bank_allocation = 'per_bank') THEN
            RAISE EXCEPTION 'Per-bank assessments exist; restore the pre-migration backup instead of downgrading.';
          END IF;
        END $$;
        """
    )
    op.execute(
        """
        DROP INDEX IF EXISTS assessment_source_banks_position_idx;
        ALTER TABLE assessment_source_banks DROP CONSTRAINT IF EXISTS assessment_source_banks_counts_check;
        ALTER TABLE assessment_source_banks
          DROP COLUMN IF EXISTS updated_at, DROP COLUMN IF EXISTS created_at, DROP COLUMN IF EXISTS question_count,
          DROP COLUMN IF EXISTS hard_count, DROP COLUMN IF EXISTS medium_count, DROP COLUMN IF EXISTS easy_count,
          DROP COLUMN IF EXISTS difficulty_mode;
        ALTER TABLE assessments DROP CONSTRAINT IF EXISTS assessments_bank_plan_check;
        ALTER TABLE assessments DROP CONSTRAINT IF EXISTS assessments_bank_allocation_check;
        ALTER TABLE assessments DROP COLUMN IF EXISTS bank_plan, DROP COLUMN IF EXISTS bank_allocation;
        """
    )
