#!/usr/bin/env bash
# ==============================================================================
# AI Club Website - PostgreSQL Setup & Migration Script
# ==============================================================================
# Description: Provisions the PostgreSQL role and database with least-privilege
# access, configures pg_hba.conf for local md5 authentication, executes the
# application schema migrations, and verifies table creation.
#
# Usage:
#   sudo ./setup-postgresql.sh
# ==============================================================================

set -Eeuo pipefail

# ------------------------------------------------------------------------------
# Configurable Variables
# ------------------------------------------------------------------------------
ENV_FILE="${ENV_FILE:-/etc/ai-club/production.env}"
APP_DIR="${APP_DIR:-/srv/ai-club/current}"

echo "======================================================================"
echo " Starting AI Club PostgreSQL Setup"
echo "======================================================================"

# ------------------------------------------------------------------------------
# 1. Environment Loading & DATABASE_URL Check
# ------------------------------------------------------------------------------
if [[ -z "${DATABASE_URL:-}" ]] && [[ -f "${ENV_FILE}" ]]; then
    echo "Loading DATABASE_URL from ${ENV_FILE}..."
    # Read DATABASE_URL safely without executing arbitrary bash
    DATABASE_URL=$(grep -E '^[[:space:]]*DATABASE_URL=' "${ENV_FILE}" | head -n1 | cut -d= -f2- | tr -d '"' | tr -d "'")
    export DATABASE_URL
fi

if [[ -z "${DATABASE_URL:-}" ]]; then
    echo "ERROR: DATABASE_URL environment variable is not set and was not found in ${ENV_FILE}" >&2
    echo "Please configure DATABASE_URL in ${ENV_FILE} before running this script." >&2
    exit 1
fi

# ------------------------------------------------------------------------------
# 2. Parse Database Parameters from DATABASE_URL
# ------------------------------------------------------------------------------
echo "==> Parsing database connection parameters..."
DB_USER=$(DATABASE_URL="$DATABASE_URL" node -e 'console.log(decodeURIComponent(new URL(process.env.DATABASE_URL).username || ""))')
DB_PASSWORD=$(DATABASE_URL="$DATABASE_URL" node -e 'console.log(decodeURIComponent(new URL(process.env.DATABASE_URL).password || ""))')
DB_HOST=$(DATABASE_URL="$DATABASE_URL" node -e 'console.log(new URL(process.env.DATABASE_URL).hostname || "127.0.0.1")')
DB_PORT=$(DATABASE_URL="$DATABASE_URL" node -e 'console.log(new URL(process.env.DATABASE_URL).port || "5432")')
DB_NAME=$(DATABASE_URL="$DATABASE_URL" node -e 'console.log(new URL(process.env.DATABASE_URL).pathname.replace(/^\//, ""))')

if [[ -z "${DB_USER}" || -z "${DB_PASSWORD}" || -z "${DB_NAME}" ]]; then
    echo "ERROR: Could not parse username, password, or database name from DATABASE_URL." >&2
    exit 1
fi

echo "Parsed configuration:"
echo "  Target Host: ${DB_HOST}:${DB_PORT}"
echo "  Database:    ${DB_NAME}"
echo "  User:        ${DB_USER}"

# ------------------------------------------------------------------------------
# 3. Create Role & Database with Least Privilege (PostgreSQL admin via sudo)
# ------------------------------------------------------------------------------
echo "==> Configuring PostgreSQL role and database with least privilege..."

# Create or update role with NOSUPERUSER, NOCREATEDB, NOCREATEROLE
sudo -u postgres psql -v ON_ERROR_STOP=1 <<EOF
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${DB_USER}') THEN
    EXECUTE format('CREATE ROLE %I WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION', '${DB_USER}', '${DB_PASSWORD}');
  ELSE
    EXECUTE format('ALTER ROLE %I WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION', '${DB_USER}', '${DB_PASSWORD}');
  END IF;
END
\$\$;
EOF

# Create database if it does not already exist
if ! sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname = '${DB_NAME}'" | grep -q 1; then
    echo "Creating database '${DB_NAME}' owned by '${DB_USER}'..."
    sudo -u postgres createdb -O "${DB_USER}" "${DB_NAME}"
else
    echo "Database '${DB_NAME}' already exists. Ensuring ownership..."
    sudo -u postgres psql -v ON_ERROR_STOP=1 -c "ALTER DATABASE \"${DB_NAME}\" OWNER TO \"${DB_USER}\";"
fi

# Ensure schema permissions for the dedicated user
sudo -u postgres psql -v ON_ERROR_STOP=1 -d "${DB_NAME}" <<EOF
GRANT CONNECT ON DATABASE "${DB_NAME}" TO "${DB_USER}";
GRANT USAGE, CREATE ON SCHEMA public TO "${DB_USER}";
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO "${DB_USER}";
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO "${DB_USER}";
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO "${DB_USER}";
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO "${DB_USER}";
EOF

# ------------------------------------------------------------------------------
# 4. Configure pg_hba.conf for local md5 authentication
# ------------------------------------------------------------------------------
echo "==> Configuring pg_hba.conf for md5 authentication..."
PG_HBA=$(sudo -u postgres psql -t -P format=unaligned -c "SHOW hba_file;")

if [[ -f "${PG_HBA}" ]]; then
    if ! grep -qE "^[[:space:]]*(local|host)[[:space:]]+all[[:space:]]+${DB_USER}[[:space:]]+" "${PG_HBA}"; then
        echo "Adding authentication entries for ${DB_USER} to ${PG_HBA}..."
        sed -i "1i local   all             ${DB_USER}                                md5\nhost    all             ${DB_USER}             127.0.0.1/32            md5\nhost    all             ${DB_USER}             ::1/128                 md5" "${PG_HBA}"
        systemctl reload postgresql
        echo "PostgreSQL reloaded with updated authentication rules."
    else
        echo "Authentication entries for ${DB_USER} already exist in ${PG_HBA}."
    fi
else
    echo "WARNING: Could not locate pg_hba.conf at ${PG_HBA}; skipping automated HBA edit."
fi

# ------------------------------------------------------------------------------
# 5. Run PostgreSQL Schema Migrations
# ------------------------------------------------------------------------------
TARGET_DIR="${APP_DIR}"
if [[ ! -f "${TARGET_DIR}/server/migrations/pg-runner.js" ]]; then
    if [[ -f "./server/migrations/pg-runner.js" ]]; then
        TARGET_DIR="$(pwd)"
    fi
fi

echo "==> Running PostgreSQL schema migrations in ${TARGET_DIR}..."
(
    cd "${TARGET_DIR}"
    DATABASE_URL="${DATABASE_URL}" node -e "
      import('./server/pg.js').then(m =>
        import('./server/migrations/pg-runner.js').then(r =>
          r.runPostgresMigrations(m.pool)
        ).then(res => {
          console.log('PostgreSQL migrations applied successfully:', res.applied.length > 0 ? res.applied : 'Schema is up-to-date.');
          return m.closePool();
        })
      ).catch(err => {
        console.error('PostgreSQL migration runner encountered an error:', err);
        process.exit(1);
      });
    "
)

# ------------------------------------------------------------------------------
# 6. Verification
# ------------------------------------------------------------------------------
echo "==> Verifying database tables..."
TABLE_COUNT=$(PGPASSWORD="${DB_PASSWORD}" psql -h "${DB_HOST}" -p "${DB_PORT}" -U "${DB_USER}" -d "${DB_NAME}" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE';")

echo "======================================================================"
echo " PostgreSQL Setup & Migration Succeeded!"
echo " Total Public Tables Created: ${TABLE_COUNT}"
echo " Database Name: ${DB_NAME}"
echo " Owner Role:    ${DB_USER}"
echo "======================================================================"

if [[ "${TABLE_COUNT}" -eq 0 ]]; then
    echo "ERROR: Table count is zero. Migrations may not have taken effect." >&2
    exit 1
fi
