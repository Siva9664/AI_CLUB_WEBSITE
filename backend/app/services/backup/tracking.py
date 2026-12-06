"""Which tables are covered by the change-tracking trigger, and the change-log predicate shared by all readers."""

import psycopg

EXCLUDED_TABLES = frozenset(
    {
        "sessions",
        "rate_limit_counters",
        "job_runs",
        "email_outbox",
        "email_delivery_events",
        "alembic_version",
        "schema_migrations",
        "user_recovery_previews",
    }
)
EXCLUDED_PREFIXES = ("backup_", "sheets_")

# Rows to consider after a checkpoint: later ids, plus every transaction that may still have been in flight
# at the previous snapshot (its ids can commit after higher ones). Re-reading a change is harmless.
AFTER_CHECKPOINT = "(id > %(last_id)s OR txid >= %(last_xmin)s::xid8)"

TRACKED_SQL = """
SELECT c.relname AS table_name,
       COALESCE((SELECT array_agg(a.attname ORDER BY k.ord)
                   FROM pg_index i
                   CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
                   JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
                  WHERE i.indrelid = c.oid AND i.indisprimary), ARRAY[]::text[]) AS pk,
       EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.oid AND t.tgname = 'backup_change_track' AND NOT t.tgisinternal) AS has_trigger
  FROM pg_class c
 WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND NOT backup_tracking_excluded(c.relname)
 ORDER BY c.relname
"""


def is_excluded(name: str) -> bool:
    return name in EXCLUDED_TABLES or name.startswith(EXCLUDED_PREFIXES)


def tracked_tables(conn: psycopg.Connection) -> dict[str, list[str]]:
    """table -> primary-key columns for every table that must be tracked."""
    return {r["table_name"]: list(r["pk"]) for r in conn.execute(TRACKED_SQL).fetchall()}


def untracked_tables(conn: psycopg.Connection) -> list[str]:
    """Tables that should be tracked but have no trigger or no primary key (a gap in change tracking)."""
    return [r["table_name"] for r in conn.execute(TRACKED_SQL).fetchall() if not r["has_trigger"] or not r["pk"]]


def quote(identifier: str) -> str:
    return '"' + identifier.replace('"', '""') + '"'
