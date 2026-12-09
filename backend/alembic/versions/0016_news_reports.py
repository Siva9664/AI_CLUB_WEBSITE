"""News reports: technology reports built from published news, with versions, citations, schedules and runs.

* ``news_reports``: one report (daily, weekly, monthly, category or research) for a reporting period. ``status`` is the
  workflow state of the working version; ``published_version`` is the version the public sees (NULL: not public).
  A daily, weekly or monthly report exists at most once per period (partial unique index), so a scheduled run and an
  administrator can never create the same report twice;
* ``news_report_versions``: every generated or edited version, never overwritten;
* ``news_report_citations``: the sources of each version, with a snapshot of the article (title, link, publisher,
  date), so a citation stays readable when its article is archived or deleted (``content_id`` then becomes NULL);
* ``news_report_runs``: every generation attempt, including the provider, timing and outcome;
* ``news_report_schedules``: one row per scheduled kind (time in India time, method, automatic publication).

Also adds the Quantum Computing and Technology Startups categories (data only, skipped when a category with the same
key or label exists, like migration 0015). All new tables get the backup change-tracking trigger of migration 0008.

Revision ID: 0016_news_reports
Revises: 0015_news_topics
"""

import sqlalchemy as sa

from alembic import op

revision = "0016_news_reports"
down_revision = "0015_news_topics"
branch_labels = None
depends_on = None

TABLES = ["news_report_schedules", "news_reports", "news_report_versions", "news_report_citations", "news_report_runs"]

# key, label, sort order, description, keywords
TOPICS = [
    ("quantum-computing", "Quantum Computing", 19, "Quantum computers, qubits, quantum algorithms and post-quantum cryptography.", [
        "quantum computing", "quantum computer", "quantum computers", "qubit", "qubits", "quantum processor",
        "quantum error correction", "quantum algorithm", "quantum algorithms", "quantum advantage", "post-quantum",
        "quantum chip", "quantum network", "quantum sensing",
    ]),
    ("technology-startups", "Technology Startups", 20, "Technology startups, funding rounds and acquisitions.", [
        "startup", "startups", "funding round", "seed round", "Series A", "Series B", "Series C", "venture capital",
        "venture-backed", "unicorn", "IPO", "accelerator", "Y Combinator",
    ]),
]  # fmt: skip


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE news_report_schedules (
          kind TEXT PRIMARY KEY CHECK (kind IN ('daily', 'weekly', 'monthly')),
          enabled BOOLEAN NOT NULL DEFAULT TRUE,
          run_at TIME NOT NULL DEFAULT '07:00',
          method TEXT NOT NULL DEFAULT 'digest' CHECK (method IN ('digest', 'narrative')),
          auto_publish BOOLEAN NOT NULL DEFAULT FALSE,
          max_articles INTEGER NOT NULL DEFAULT 40 CHECK (max_articles BETWEEN 5 AND 200),
          updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          -- Only a headline digest may be published without an administrator; a narrative always waits for approval.
          CONSTRAINT news_report_schedules_auto_publish_digest CHECK (NOT auto_publish OR method = 'digest')
        );
        CREATE INDEX news_report_schedules_updated_by_idx ON news_report_schedules (updated_by);
        INSERT INTO news_report_schedules (kind, max_articles) VALUES ('daily', 25), ('weekly', 40), ('monthly', 60)
          ON CONFLICT (kind) DO NOTHING;

        CREATE TABLE news_reports (
          id TEXT PRIMARY KEY,
          slug TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 120),
          kind TEXT NOT NULL CHECK (kind IN ('daily', 'weekly', 'monthly', 'category', 'research')),
          title TEXT NOT NULL CHECK (char_length(title) BETWEEN 3 AND 200),
          period_start TIMESTAMPTZ NOT NULL,
          period_end TIMESTAMPTZ NOT NULL,
          scope JSONB NOT NULL DEFAULT '{}',
          origin TEXT NOT NULL CHECK (origin IN ('schedule', 'admin')),
          status TEXT NOT NULL DEFAULT 'draft'
            CHECK (status IN ('draft', 'in_review', 'approved', 'rejected', 'published', 'unpublished', 'archived')),
          current_version INTEGER NOT NULL DEFAULT 1 CHECK (current_version >= 1),
          published_version INTEGER CHECK (published_version IS NULL OR published_version BETWEEN 1 AND current_version),
          review_note TEXT CHECK (review_note IS NULL OR char_length(review_note) <= 1000),
          created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
          reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
          reviewed_at TIMESTAMPTZ,
          published_by TEXT REFERENCES users(id) ON DELETE SET NULL,
          published_at TIMESTAMPTZ,
          archived_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CHECK (period_end > period_start)
        );
        -- One daily, weekly or monthly report per period, whoever creates it.
        CREATE UNIQUE INDEX news_reports_period_uq ON news_reports (kind, period_start, period_end)
          WHERE kind IN ('daily', 'weekly', 'monthly');
        CREATE INDEX news_reports_public_idx ON news_reports (kind, period_end DESC) WHERE published_version IS NOT NULL;
        CREATE INDEX news_reports_status_idx ON news_reports (status, updated_at DESC);
        CREATE INDEX news_reports_created_by_idx ON news_reports (created_by);
        CREATE INDEX news_reports_reviewed_by_idx ON news_reports (reviewed_by);
        CREATE INDEX news_reports_published_by_idx ON news_reports (published_by);

        CREATE TABLE news_report_versions (
          report_id TEXT NOT NULL REFERENCES news_reports(id) ON DELETE CASCADE,
          version INTEGER NOT NULL CHECK (version >= 1),
          title TEXT NOT NULL,
          content JSONB NOT NULL,
          method TEXT NOT NULL CHECK (method IN ('digest', 'narrative', 'edited')),
          narrative BOOLEAN NOT NULL DEFAULT FALSE,
          provider TEXT,
          model TEXT,
          article_count INTEGER NOT NULL DEFAULT 0,
          note TEXT CHECK (note IS NULL OR char_length(note) <= 500),
          created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (report_id, version)
        );
        CREATE INDEX news_report_versions_created_by_idx ON news_report_versions (created_by);

        CREATE TABLE news_report_citations (
          report_id TEXT NOT NULL,
          version INTEGER NOT NULL,
          ref INTEGER NOT NULL CHECK (ref >= 1),
          content_id TEXT REFERENCES content_entries(id) ON DELETE SET NULL,
          title TEXT NOT NULL,
          url TEXT,
          publisher TEXT NOT NULL,
          published_at TIMESTAMPTZ,
          category TEXT,
          evidence TEXT NOT NULL CHECK (evidence IN ('peer-reviewed', 'preprint', 'announcement', 'news', 'editorial', 'event', 'club')),
          summary TEXT,
          headline_only BOOLEAN NOT NULL DEFAULT TRUE,
          PRIMARY KEY (report_id, version, ref),
          FOREIGN KEY (report_id, version) REFERENCES news_report_versions (report_id, version) ON DELETE CASCADE
        );
        CREATE INDEX news_report_citations_content_idx ON news_report_citations (content_id) WHERE content_id IS NOT NULL;

        CREATE TABLE news_report_runs (
          id TEXT PRIMARY KEY,
          report_id TEXT REFERENCES news_reports(id) ON DELETE SET NULL,
          kind TEXT NOT NULL,
          period_start TIMESTAMPTZ NOT NULL,
          period_end TIMESTAMPTZ NOT NULL,
          trigger_type TEXT NOT NULL CHECK (trigger_type IN ('scheduler', 'admin')),
          requested_method TEXT NOT NULL CHECK (requested_method IN ('digest', 'narrative')),
          method TEXT CHECK (method IS NULL OR method IN ('digest', 'narrative')),
          status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'succeeded', 'fallback', 'failed', 'skipped')),
          provider TEXT,
          model TEXT,
          input_articles INTEGER NOT NULL DEFAULT 0,
          input_tokens INTEGER,
          output_tokens INTEGER,
          duration_ms INTEGER,
          error TEXT,
          detail JSONB NOT NULL DEFAULT '{}',
          actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
          started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          finished_at TIMESTAMPTZ
        );
        CREATE INDEX news_report_runs_started_idx ON news_report_runs (started_at DESC);
        CREATE INDEX news_report_runs_period_idx ON news_report_runs (kind, period_start, period_end);
        CREATE INDEX news_report_runs_report_idx ON news_report_runs (report_id);
        CREATE INDEX news_report_runs_actor_idx ON news_report_runs (actor_id);
        """
    )
    bind = op.get_bind()
    insert = sa.text(
        """INSERT INTO news_categories (key, label, description, keywords, builtin, enabled, sort_order)
           SELECT :key, :label, :description, CAST(:keywords AS text[]), FALSE, TRUE, :sort_order
           WHERE NOT EXISTS (SELECT 1 FROM news_categories WHERE key = :key OR lower(label) = lower(:label))"""
    )
    for key, label, order, description, keywords in TOPICS:
        bind.execute(insert, {"key": key, "label": label, "description": description, "keywords": keywords, "sort_order": order})
    op.execute("".join(f"SELECT backup_track_table('{table}');" for table in TABLES))


def downgrade() -> None:
    bind = op.get_bind()
    for key, _label, _order, _description, keywords in TOPICS:
        bind.execute(
            sa.text(
                """DELETE FROM news_categories c WHERE c.key = :key AND c.keywords = CAST(:keywords AS text[])
                     AND NOT EXISTS (SELECT 1 FROM news_details n WHERE n.category = c.label)"""
            ),
            {"key": key, "keywords": keywords},
        )
    op.execute(
        """
        DROP TABLE IF EXISTS news_report_runs;
        DROP TABLE IF EXISTS news_report_citations;
        DROP TABLE IF EXISTS news_report_versions;
        DROP TABLE IF EXISTS news_reports;
        DROP TABLE IF EXISTS news_report_schedules;
        """
    )
