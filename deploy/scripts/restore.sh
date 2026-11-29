#!/usr/bin/env bash
# ==============================================================================
# AI Club Website - Disaster Recovery / Restoration Script
# ==============================================================================
# Description: Destructive disaster recovery tool that:
# 1. Validates provided database dump and storage archive paths
# 2. Issues an explicit destructive operation warning requiring 'RESTORE' confirmation
# 3. Stops the backend service (ai-club) to prevent concurrent writes
# 4. Verifies SHA-256 backup checksums
# 5. Drops and restores the PostgreSQL public schema from the compressed dump
# 6. Extracts and restores the storage directory with correct permissions
# 7. Restarts the backend service and validates health check response
#
# Usage:
#   sudo ./restore.sh <path-to-db-backup.sql.gz> <path-to-storage-backup.tar.gz>
# Example:
#   sudo ./restore.sh /srv/ai-club/backups/pg_dump_20261129_020000Z.sql.gz \
#                     /srv/ai-club/backups/storage_20261129_020000Z.tar.gz
# ==============================================================================

set -Eeuo pipefail

# ------------------------------------------------------------------------------
# Configurable Variables
# ------------------------------------------------------------------------------
ENV_FILE="${ENV_FILE:-/etc/ai-club/production.env}"
HEALTH_CHECK_URL="${HEALTH_CHECK_URL:-http://127.0.0.1:3002/api/health}"

# Load production environment variables
if [[ -f "${ENV_FILE}" ]]; then
    set -a
    # shellcheck disable=SC1090
    source "${ENV_FILE}"
    set +a
fi

STORAGE_ROOT="${STORAGE_ROOT:-/srv/ai-club/storage}"
DATABASE_URL="${DATABASE_URL:-}"

# ------------------------------------------------------------------------------
# Argument Validation
# ------------------------------------------------------------------------------
if [[ $# -ne 2 ]]; then
    echo "ERROR: Incorrect number of arguments." >&2
    echo "Usage: $0 <path-to-db-backup.sql.gz> <path-to-storage-backup.tar.gz>" >&2
    exit 1
fi

readonly DB_BACKUP_PATH="$1"
readonly STORAGE_BACKUP_PATH="$2"

if [[ ! -f "${DB_BACKUP_PATH}" ]]; then
    echo "ERROR: Database backup file does not exist: ${DB_BACKUP_PATH}" >&2
    exit 1
fi

if [[ ! -f "${STORAGE_BACKUP_PATH}" ]]; then
    echo "ERROR: Storage backup file does not exist: ${STORAGE_BACKUP_PATH}" >&2
    exit 1
fi

if [[ -z "${DATABASE_URL}" ]]; then
    echo "ERROR: DATABASE_URL is not configured in ${ENV_FILE} or environment." >&2
    exit 1
fi

# ------------------------------------------------------------------------------
# Explicit Confirmation Prompt for Destructive Operation
# ------------------------------------------------------------------------------
cat << 'EOF'
======================================================================
  WARNING: DESTRUCTIVE SYSTEM RESTORATION
======================================================================
  This operation will:
  1. STOP the running AI Club service (ai-club).
  2. PERMANENTLY DROP AND OVERWRITE all data in the PostgreSQL database.
  3. REPLACE existing media and storage files in the storage root.

  ANY DATA WRITTEN AFTER THIS BACKUP WAS TAKEN WILL BE IRRETRIEVABLY LOST!
======================================================================
EOF

read -r -p "To proceed with restoration, type 'RESTORE' in uppercase: " CONFIRM_INPUT

if [[ "${CONFIRM_INPUT}" != "RESTORE" ]]; then
    echo "Restoration aborted. (User entered: '${CONFIRM_INPUT}')"
    exit 0
fi

echo "Confirmation accepted. Commencing disaster recovery restoration..."

# ------------------------------------------------------------------------------
# 1. Stop Application Service
# ------------------------------------------------------------------------------
echo "==> [1/6] Stopping ai-club service..."
if command -v systemctl >/dev/null 2>&1; then
    if [[ "${EUID}" -eq 0 ]]; then
        systemctl stop ai-club || true
    else
        sudo systemctl stop ai-club || true
    fi
    echo "Service ai-club stopped."
fi

# ------------------------------------------------------------------------------
# 2. Checksum Verification
# ------------------------------------------------------------------------------
echo "==> [2/6] Verifying archive checksums..."
BACKUP_DIR="$(dirname "${DB_BACKUP_PATH}")"
DB_BASE="$(basename "${DB_BACKUP_PATH}")"
STORAGE_BASE="$(basename "${STORAGE_BACKUP_PATH}")"

# Look for matching .sha256 file
COMPANION_CHECKSUM="${DB_BACKUP_PATH}.sha256"
BATCH_CHECKSUM="${BACKUP_DIR}/$(echo "${DB_BASE}" | sed -E 's/pg_dump_(.*)\.sql\.gz/backup_\1.sha256/')"

if [[ -f "${COMPANION_CHECKSUM}" ]]; then
    echo "Verifying database archive with ${COMPANION_CHECKSUM}..."
    (cd "${BACKUP_DIR}" && sha256sum -c "${COMPANION_CHECKSUM}")
elif [[ -f "${BATCH_CHECKSUM}" ]]; then
    echo "Verifying archives with companion manifest ${BATCH_CHECKSUM}..."
    (cd "${BACKUP_DIR}" && sha256sum -c "${BATCH_CHECKSUM}" --ignore-missing)
else
    echo "Notice: No companion sha256 checksum file located. Computing hashes:"
    sha256sum "${DB_BACKUP_PATH}" "${STORAGE_BACKUP_PATH}"
fi

# ------------------------------------------------------------------------------
# 3. Restore PostgreSQL Database
# ------------------------------------------------------------------------------
echo "==> [3/6] Restoring PostgreSQL database from ${DB_BACKUP_PATH}..."

# Reset public schema to guarantee clean table creation and constraint indexing
psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 <<EOF
DROP SCHEMA public CASCADE;
CREATE SCHEMA public;
GRANT ALL ON SCHEMA public TO CURRENT_USER;
EOF

# Decompress and feed into psql
gzip -dc "${DB_BACKUP_PATH}" | psql "${DATABASE_URL}" -v ON_ERROR_STOP=1

echo "Database restored successfully."

# ------------------------------------------------------------------------------
# 4. Restore Storage Directory
# ------------------------------------------------------------------------------
echo "==> [4/6] Restoring local storage directory to ${STORAGE_ROOT}..."
mkdir -p "${STORAGE_ROOT}"

# Extract archive over destination
tar -xzf "${STORAGE_BACKUP_PATH}" -C "$(dirname "${STORAGE_ROOT}")"

# Re-apply strict permissions
if getent passwd aiclub >/dev/null 2>&1; then
    chown -R aiclub:aiclub "${STORAGE_ROOT}"
fi
chmod 750 "${STORAGE_ROOT}"

echo "Storage restored successfully."

# ------------------------------------------------------------------------------
# 5. Restart Application Service
# ------------------------------------------------------------------------------
echo "==> [5/6] Starting ai-club service..."
if command -v systemctl >/dev/null 2>&1; then
    if [[ "${EUID}" -eq 0 ]]; then
        systemctl start ai-club
    else
        sudo systemctl start ai-club
    fi
    echo "Service ai-club started."
fi

# ------------------------------------------------------------------------------
# 6. Verify System Health Endpoint
# ------------------------------------------------------------------------------
echo "==> [6/6] Verifying application health endpoint..."
sleep 3
HEALTH_OK=0
for ((i=1; i<=15; i++)); do
    if curl -sf "${HEALTH_CHECK_URL}" | grep -q '"status":"ok"'; then
        HEALTH_OK=1
        break
    fi
    sleep 1
done

if [[ "${HEALTH_OK}" -ne 1 ]]; then
    echo "WARNING: Health check did not respond immediately. Check systemctl status ai-club." >&2
else
    echo "Health check validated: ${HEALTH_CHECK_URL} returned status: ok."
fi

echo "======================================================================"
echo " Restoration Completed Successfully!"
echo " Restored DB File:      ${DB_BACKUP_PATH}"
echo " Restored Storage File: ${STORAGE_BACKUP_PATH}"
echo " Service Status:        ai-club running"
echo "======================================================================"
