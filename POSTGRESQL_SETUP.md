# PostgreSQL setup

The release runtime uses server/pg.js (node-postgres) and server/index.js. DATABASE_URL is mandatory and must be a PostgreSQL URL. The native QA runs used PostgreSQL 16.16. An approved persistent demo or examination database is not yet confirmed.

For a new local synthetic database, have an authorized PostgreSQL administrator open psql and create a dedicated login role and database:

    CREATE ROLE aiclub_app LOGIN;
    \password aiclub_app
    CREATE DATABASE aiclub_demo OWNER aiclub_app;

Enter the role password interactively, not in SQL history or source. Store the corresponding connection URL only in ignored .env.development; URL-encode special characters in the password. Configure DATABASE_SSL appropriately (false only for the local development connection; require verified TLS for remote production). Do not disable certificate verification.

    npm run db:pg:migrate

The PostgreSQL migration runner applies server/migrations/pg/001 through 009 and records checksums in schema_migrations. Native tests verified all nine and an idempotent second run. Do not import historical SQLite data or restore any backup without explicit approval, backup and a separate rehearsal. No historical data recovery is claimed.

Before production, provision a durable database with restricted roles, encrypted connections, backup schedule and tested restore. Validate actual host, migration ledger, connection pool and recovery. The current native tests used disposable clusters; their retained artifacts are not production data or release files.
