"""Backup change tracking, backup runs and checkpoints, Sheets checkpoint, recovery previews

Adds ``backup_change_log`` with a generic row trigger on every application table in ``public``
(volatile and bookkeeping tables are excluded), ``backup_track_table(regclass)`` for tables added by later
migrations, ``backup_runs`` and ``backup_checkpoint``, ``sheets_checkpoint`` and ``sheets_row_state``,
``user_recovery_previews``, and extra bookkeeping columns on ``sheets_sync_runs``. Nothing existing is
rewritten. The downgrade removes only what this revision adds.

Revision ID: 0008_backup_change_tracking
Revises: 0007_sheets_sync
Create Date: 2026-12-06
"""

from alembic import op

revision = "0008_backup_change_tracking"
down_revision = "0007_sheets_sync"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        r"""
CREATE TABLE backup_change_log (
  id BIGSERIAL PRIMARY KEY,
  table_name TEXT NOT NULL,
  record_key JSONB NOT NULL,
  op CHAR(1) NOT NULL CHECK (op IN ('I', 'U', 'D', 'T')),
  txid XID8 NOT NULL DEFAULT pg_current_xact_id(),
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX backup_change_log_record_idx ON backup_change_log (table_name, record_key);
CREATE INDEX backup_change_log_txid_idx ON backup_change_log (txid);

CREATE TABLE backup_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('full', 'incremental')),
  requested_kind TEXT NOT NULL CHECK (requested_kind IN ('full', 'incremental')),
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'succeeded', 'failed')),
  requested_by TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  parent_id UUID,
  full_base_id UUID,
  change_from BIGINT,
  change_to BIGINT,
  snapshot_xmin XID8,
  counts JSONB NOT NULL DEFAULT '{}'::jsonb,
  file_path TEXT,
  size_bytes BIGINT,
  sha256 TEXT,
  encrypted BOOLEAN NOT NULL DEFAULT FALSE,
  error TEXT,
  verified_at TIMESTAMPTZ,
  verify_status TEXT CHECK (verify_status IN ('running', 'passed', 'failed', 'blocked')),
  verify_detail JSONB,
  step TEXT,
  note TEXT,
  sync_sheets BOOLEAN NOT NULL DEFAULT FALSE,
  full_resync BOOLEAN NOT NULL DEFAULT FALSE,
  retry_of UUID,
  sheets_status TEXT,
  sheets_error TEXT,
  sheets_run_id TEXT
);
CREATE INDEX backup_runs_started_idx ON backup_runs (started_at DESC);

CREATE TABLE backup_checkpoint (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  last_successful_run_id UUID,
  last_change_id BIGINT,
  last_snapshot_xmin XID8,
  last_success_at TIMESTAMPTZ
);
INSERT INTO backup_checkpoint (id) VALUES (1);

CREATE TABLE sheets_checkpoint (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  last_change_id BIGINT,
  last_snapshot_xmin XID8,
  last_success_at TIMESTAMPTZ,
  last_run_id TEXT
);
INSERT INTO sheets_checkpoint (id) VALUES (1);

CREATE TABLE sheets_row_state (
  worksheet TEXT NOT NULL,
  record_key TEXT NOT NULL,
  row_hash TEXT NOT NULL,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (worksheet, record_key)
);

ALTER TABLE sheets_sync_runs
  ADD COLUMN backup_run_id UUID,
  ADD COLUMN full_resync BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN per_sheet JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN change_from BIGINT,
  ADD COLUMN change_to BIGINT;

CREATE TABLE user_recovery_previews (
  id TEXT PRIMARY KEY,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  source TEXT NOT NULL,
  rows JSONB NOT NULL,
  summary JSONB NOT NULL
);
CREATE INDEX user_recovery_previews_expires_idx ON user_recovery_previews (expires_at);

CREATE FUNCTION backup_tracking_excluded(table_name TEXT) RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $fn$
  SELECT table_name IN ('sessions', 'rate_limit_counters', 'job_runs', 'email_outbox', 'email_delivery_events',
                        'alembic_version', 'schema_migrations', 'user_recovery_previews')
      OR table_name LIKE 'backup\_%' OR table_name LIKE 'sheets\_%'
$fn$;

CREATE FUNCTION backup_change_trigger() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  old_key JSONB;
  new_key JSONB;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    INSERT INTO backup_change_log (table_name, record_key, op) VALUES (TG_TABLE_NAME, '{}'::jsonb, 'T');
    RETURN NULL;
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT jsonb_object_agg(e.key, e.value) INTO old_key FROM jsonb_each(to_jsonb(OLD)) e WHERE e.key = ANY (TG_ARGV);
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT jsonb_object_agg(e.key, e.value) INTO new_key FROM jsonb_each(to_jsonb(NEW)) e WHERE e.key = ANY (TG_ARGV);
  END IF;
  IF TG_OP = 'INSERT' THEN
    INSERT INTO backup_change_log (table_name, record_key, op) VALUES (TG_TABLE_NAME, new_key, 'I');
  ELSIF TG_OP = 'DELETE' THEN
    INSERT INTO backup_change_log (table_name, record_key, op) VALUES (TG_TABLE_NAME, old_key, 'D');
  ELSE
    IF to_jsonb(OLD) IS NOT DISTINCT FROM to_jsonb(NEW) THEN
      RETURN NULL;
    END IF;
    IF old_key IS DISTINCT FROM new_key THEN
      INSERT INTO backup_change_log (table_name, record_key, op) VALUES (TG_TABLE_NAME, old_key, 'D');
      INSERT INTO backup_change_log (table_name, record_key, op) VALUES (TG_TABLE_NAME, new_key, 'I');
    ELSE
      INSERT INTO backup_change_log (table_name, record_key, op) VALUES (TG_TABLE_NAME, new_key, 'U');
    END IF;
  END IF;
  RETURN NULL;
END
$fn$;

CREATE FUNCTION backup_track_table(target REGCLASS) RETURNS VOID LANGUAGE plpgsql AS $fn$
DECLARE
  pk_cols TEXT[];
  args TEXT;
BEGIN
  SELECT array_agg(a.attname ORDER BY k.ord) INTO pk_cols
    FROM pg_index i
    CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
   WHERE i.indrelid = target AND i.indisprimary;
  IF pk_cols IS NULL THEN
    RAISE EXCEPTION 'Table % has no primary key; backup change tracking needs one', target;
  END IF;
  SELECT string_agg(quote_literal(c), ', ') INTO args FROM unnest(pk_cols) c;
  EXECUTE format('DROP TRIGGER IF EXISTS backup_change_track ON %s', target);
  EXECUTE format('DROP TRIGGER IF EXISTS backup_change_truncate ON %s', target);
  EXECUTE format('CREATE TRIGGER backup_change_track AFTER INSERT OR UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION backup_change_trigger(%s)', target, args);
  EXECUTE format('CREATE TRIGGER backup_change_truncate AFTER TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION backup_change_trigger()', target);
END
$fn$;

DO $do$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT c.oid::regclass AS t FROM pg_class c
            WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
              AND NOT backup_tracking_excluded(c.relname)
  LOOP
    PERFORM backup_track_table(r.t);
  END LOOP;
END
$do$;
"""
    )


def downgrade() -> None:
    op.execute(
        r"""
DO $do$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT DISTINCT tgrelid::regclass AS t FROM pg_trigger
            WHERE tgname IN ('backup_change_track', 'backup_change_truncate') AND NOT tgisinternal
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS backup_change_track ON %s', r.t);
    EXECUTE format('DROP TRIGGER IF EXISTS backup_change_truncate ON %s', r.t);
  END LOOP;
END
$do$;
DROP FUNCTION IF EXISTS backup_track_table(REGCLASS);
DROP FUNCTION IF EXISTS backup_change_trigger();
DROP FUNCTION IF EXISTS backup_tracking_excluded(TEXT);
DROP TABLE IF EXISTS user_recovery_previews;
ALTER TABLE sheets_sync_runs
  DROP COLUMN IF EXISTS backup_run_id,
  DROP COLUMN IF EXISTS full_resync,
  DROP COLUMN IF EXISTS per_sheet,
  DROP COLUMN IF EXISTS change_from,
  DROP COLUMN IF EXISTS change_to;
DROP TABLE IF EXISTS sheets_row_state;
DROP TABLE IF EXISTS sheets_checkpoint;
DROP TABLE IF EXISTS backup_checkpoint;
DROP TABLE IF EXISTS backup_runs;
DROP TABLE IF EXISTS backup_change_log;
"""
    )
