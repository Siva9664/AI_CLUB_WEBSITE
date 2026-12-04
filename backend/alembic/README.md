# Alembic status

The Alembic runtime is configured, but this checkout intentionally has no revision
or baseline. The SQL migration runner on the audit branch has a `014` migration,
while cached `origin/main` assigns `014` to a different migration. The native
database is stopped and its recorded `schema_migrations` checksums cannot be read.
Creating a baseline or stamping a revision before those facts are checked could
hide schema drift. Add revisions only after a read-only schema/checksum audit and
a verified native PostgreSQL restore test.
