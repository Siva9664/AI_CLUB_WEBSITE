#!/usr/bin/env bash
# ==============================================================================
# AI Club Website - Database and Storage Backup Script
# ==============================================================================
# Description: Automated backup job for the AI Club application.
# 1. Loads configuration from /etc/ai-club/production.env
# 2. Creates a timestamped, gzip-compressed PostgreSQL database dump
# 3. Creates a timestamped tar.gz archive of the local storage directory
# 4. Computes and writes SHA-256 integrity checksums
# 5. Enforces retention policy by purging backups older than BACKUP_RETAIN_COUNT days
# 6. Appends detailed execution logs to /var/log/ai-club/backup.log
#
# Usage:
#   ./backup.sh
# Typically executed by systemd timer: ai-club-backup.timer (02:00 daily)
#
# ──────────────────────────────────────────────────────────────────────────────
# INSTRUCTIONS FOR OFFSITE / EXTERNAL DISK COPIES:
# ──────────────────────────────────────────────────────────────────────────────
# To mirror backups to an external hard drive, USB storage, or remote backup host:
#
# 1. Local USB/External Disk:
#    a. Mount the external drive:
#       sudo mount -o noatime /dev/sdb1 /mnt/external-backups
#    b. Synchronize backup archives with checksum verification:
#       rsync -avh --progress /srv/ai-club/backups/ /mnt/external-backups/ai-club/
#    c. Unmount when finished:
#       sudo umount /mnt/external-backups
#
# 2. Remote Server via SSH / rsync:
#    a. Ensure SSH key authentication is configured for backup user:
#       rsync -avz -e "ssh -i /root/.ssh/backup_id_ed25519" \
#         /srv/ai-club/backups/ \
#         backupuser@remote-storage.institution.edu:/srv/remote-backups/ai-club/
#
# 3. Post-backup hook automation:
#    Add an rsync line at the bottom of this script or trigger an offsite sync
#    systemd unit triggered after ai-club-backup.service finishes.
# ──────────────────────────────────────────────────────────────────────────────
# ==============================================================================

set -Eeuo pipefail

# ------------------------------------------------------------------------------
# Configurable Variables & Environment Defaults
# ------------------------------------------------------------------------------
ENV_FILE="${ENV_FILE:-/etc/ai-club/production.env}"
LOG_FILE="/var/log/ai-club/backup.log"

# Load production environment variables if file is present
if [[ -f "${ENV_FILE}" ]]; then
    set -a
    # shellcheck disable=SC1090
    source "${ENV_FILE}"
    set +a
fi

BACKUP_DIRECTORY="${BACKUP_DIRECTORY:-/srv/ai-club/backups}"
STORAGE_ROOT="${STORAGE_ROOT:-/srv/ai-club/storage}"
BACKUP_RETAIN_COUNT="${BACKUP_RETAIN_COUNT:-30}"
DATABASE_URL="${DATABASE_URL:-}"

# ------------------------------------------------------------------------------
# Logging Setup (tee to log file and console)
# ------------------------------------------------------------------------------
mkdir -p "$(dirname "${LOG_FILE}")" 2>/dev/null || true
mkdir -p "${BACKUP_DIRECTORY}"

# If running in environment with write access to log directory, tee output
if [[ -w "$(dirname "${LOG_FILE}")" ]]; then
    exec > >(tee -a "${LOG_FILE}") 2>&1
fi

TIMESTAMP=$(date -u +"%Y%m%d_%H%M%SZ")
echo "======================================================================"
echo " Starting AI Club Backup Job: ${TIMESTAMP}"
echo "======================================================================"

# ------------------------------------------------------------------------------
# Pre-flight Checks
# ------------------------------------------------------------------------------
if [[ -z "${DATABASE_URL}" ]]; then
    echo "ERROR: DATABASE_URL is not set. Cannot perform database dump." >&2
    exit 1
fi

DB_BACKUP_FILE="${BACKUP_DIRECTORY}/pg_dump_${TIMESTAMP}.sql.gz"
STORAGE_BACKUP_FILE="${BACKUP_DIRECTORY}/storage_${TIMESTAMP}.tar.gz"
CHECKSUM_FILE="${BACKUP_DIRECTORY}/backup_${TIMESTAMP}.sha256"

# ------------------------------------------------------------------------------
# 1. PostgreSQL Database Dump (Gzip Compressed)
# ------------------------------------------------------------------------------
echo "==> [1/4] Exporting PostgreSQL database via pg_dump..."
pg_dump --no-password --format=plain "${DATABASE_URL}" | gzip -9 > "${DB_BACKUP_FILE}"

DB_SIZE=$(du -h "${DB_BACKUP_FILE}" | cut -f1)
echo "Database backup created: ${DB_BACKUP_FILE} (${DB_SIZE})"

# Verify non-empty dump
if [[ ! -s "${DB_BACKUP_FILE}" ]]; then
    echo "ERROR: Database backup file is empty. Backup failed." >&2
    rm -f "${DB_BACKUP_FILE}"
    exit 1
fi

# ------------------------------------------------------------------------------
# 2. Local Storage Archive
# ------------------------------------------------------------------------------
echo "==> [2/4] Archiving storage directory (${STORAGE_ROOT})..."
if [[ -d "${STORAGE_ROOT}" ]]; then
    tar -czf "${STORAGE_BACKUP_FILE}" -C "$(dirname "${STORAGE_ROOT}")" "$(basename "${STORAGE_ROOT}")"
    STORAGE_SIZE=$(du -h "${STORAGE_BACKUP_FILE}" | cut -f1)
    echo "Storage backup created: ${STORAGE_BACKUP_FILE} (${STORAGE_SIZE})"
else
    echo "WARNING: ${STORAGE_ROOT} does not exist; creating empty archive."
    tar -czf "${STORAGE_BACKUP_FILE}" --files-from /dev/null
fi

# ------------------------------------------------------------------------------
# 3. SHA-256 Checksum Generation
# ------------------------------------------------------------------------------
echo "==> [3/4] Calculating SHA-256 integrity checksums..."
(
    cd "${BACKUP_DIRECTORY}"
    sha256sum "$(basename "${DB_BACKUP_FILE}")" "$(basename "${STORAGE_BACKUP_FILE}")" > "${CHECKSUM_FILE}"
)
echo "Checksum file written: ${CHECKSUM_FILE}"
cat "${CHECKSUM_FILE}"

# ------------------------------------------------------------------------------
# 4. Retention Policy (Delete Backups Older than N Days)
# ------------------------------------------------------------------------------
echo "==> [4/4] Enforcing retention policy: deleting backups older than ${BACKUP_RETAIN_COUNT} days..."
PURGED_FILES=$(find "${BACKUP_DIRECTORY}" -maxdepth 1 -type f \( -name "pg_dump_*.sql.gz" -o -name "storage_*.tar.gz" -o -name "backup_*.sha256" \) -mtime +"${BACKUP_RETAIN_COUNT}" -print -delete)

if [[ -n "${PURGED_FILES}" ]]; then
    echo "Purged expired backup files:"
    echo "${PURGED_FILES}"
else
    echo "No files exceeded the ${BACKUP_RETAIN_COUNT}-day retention window."
fi

# Set restrictive permissions on generated backup files
chmod 600 "${DB_BACKUP_FILE}" "${STORAGE_BACKUP_FILE}" "${CHECKSUM_FILE}"

echo "======================================================================"
echo " Backup Completed Successfully at $(date -u +"%Y-%m-%dT%H:%M:%SZ")"
echo " Database Archive: ${DB_BACKUP_FILE}"
echo " Storage Archive:  ${STORAGE_BACKUP_FILE}"
echo " Integrity Hashes: ${CHECKSUM_FILE}"
echo "======================================================================"
