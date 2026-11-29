#!/usr/bin/env bash
# ==============================================================================
# AI Club Website - Comprehensive Health Check Script
# ==============================================================================
# Description: Verifies end-to-end health of the AI Club production stack:
# 1. Systemd service status (ai-club)
# 2. HTTP application health endpoint (curl http://127.0.0.1:3002/api/health)
# 3. PostgreSQL database connectivity (pg_isready)
# 4. Storage and backup disk partition usage (warn at 80%, critical at 90%)
# 5. SSL certificate expiration (warn if < 30 days, critical if expired)
#
# Exit Codes:
#   0 - All checks PASSED (or non-critical warnings only)
#   1 - One or more CRITICAL failures detected
#
# Usage:
#   ./health-check.sh
# ==============================================================================

set -Eeuo pipefail

# ------------------------------------------------------------------------------
# Configurable Variables
# ------------------------------------------------------------------------------
ENV_FILE="${ENV_FILE:-/etc/ai-club/production.env}"

if [[ -f "${ENV_FILE}" ]]; then
    set -a
    # shellcheck disable=SC1090
    source "${ENV_FILE}"
    set +a
fi

APP_PORT="${PORT:-3002}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:${APP_PORT}/api/health}"
SERVICE_NAME="${SERVICE_NAME:-ai-club}"
STORAGE_ROOT="${STORAGE_ROOT:-/srv/ai-club/storage}"
BACKUP_DIRECTORY="${BACKUP_DIRECTORY:-/srv/ai-club/backups}"
SSL_CERT_PATH="${SSL_CERT_PATH:-/etc/letsencrypt/live/YOUR_DOMAIN/fullchain.pem}"

readonly DISK_WARN_THRESHOLD=80
readonly DISK_CRIT_THRESHOLD=90
readonly SSL_WARN_DAYS=30

# Overall status accumulator (0 = healthy, 1 = critical failure)
OVERALL_STATUS=0

echo "======================================================================"
echo " AI Club Website - System Health Report"
echo " Timestamp: $(date -u +"%Y-%m-%dT%H:%M:%SZ")"
echo "======================================================================"

# ------------------------------------------------------------------------------
# 1. Systemd Service Check
# ------------------------------------------------------------------------------
echo -n "[1/5] Systemd Service (${SERVICE_NAME}): "
if command -v systemctl >/dev/null 2>&1; then
    if systemctl is-active --quiet "${SERVICE_NAME}"; then
        UPTIME=$(systemctl show "${SERVICE_NAME}" --property=ActiveEnterTimestamp | cut -d= -f2)
        echo "PASS (Active since: ${UPTIME})"
    else
        echo "FAIL (Service is not running or failed)"
        OVERALL_STATUS=1
    fi
else
    echo "SKIPPED (systemctl not available in current environment)"
fi

# ------------------------------------------------------------------------------
# 2. HTTP Backend Health Check
# ------------------------------------------------------------------------------
echo -n "[2/5] HTTP Health Endpoint (${HEALTH_URL}): "
HTTP_RESPONSE=$(curl -s -S --max-time 10 "${HEALTH_URL}" 2>&1 || true)

if echo "${HTTP_RESPONSE}" | grep -q '"status":"ok"'; then
    echo "PASS (Response: ${HTTP_RESPONSE})"
else
    echo "FAIL (Could not get valid response from backend: ${HTTP_RESPONSE})"
    OVERALL_STATUS=1
fi

# ------------------------------------------------------------------------------
# 3. PostgreSQL Database Check
# ------------------------------------------------------------------------------
echo -n "[3/5] PostgreSQL Connectivity: "
PG_HOST="127.0.0.1"
PG_PORT="5432"

if [[ -n "${DATABASE_URL:-}" ]]; then
    PARSED_HOST=$(DATABASE_URL="${DATABASE_URL}" node -e 'try { console.log(new URL(process.env.DATABASE_URL).hostname || "127.0.0.1"); } catch { console.log("127.0.0.1"); }')
    PARSED_PORT=$(DATABASE_URL="${DATABASE_URL}" node -e 'try { console.log(new URL(process.env.DATABASE_URL).port || "5432"); } catch { console.log("5432"); }')
    [[ -n "${PARSED_HOST}" ]] && PG_HOST="${PARSED_HOST}"
    [[ -n "${PARSED_PORT}" ]] && PG_PORT="${PARSED_PORT}"
fi

if command -v pg_isready >/dev/null 2>&1; then
    if pg_isready -h "${PG_HOST}" -p "${PG_PORT}" -q; then
        echo "PASS (PostgreSQL reachable at ${PG_HOST}:${PG_PORT})"
    else
        echo "FAIL (PostgreSQL unreachable at ${PG_HOST}:${PG_PORT})"
        OVERALL_STATUS=1
    fi
else
    echo "SKIPPED (pg_isready utility not found in PATH)"
fi

# ------------------------------------------------------------------------------
# 4. Disk Usage Checks (Storage & Backups)
# ------------------------------------------------------------------------------
echo "[4/5] Disk Usage Analysis:"

check_disk() {
    local target_dir="$1"
    local label="$2"

    if [[ ! -d "${target_dir}" ]]; then
        echo "  - ${label} (${target_dir}): DIRECTORY NOT FOUND"
        return
    fi

    local usage_pct
    usage_pct=$(df -P "${target_dir}" | awk 'NR==2 {print $5}' | tr -d '%')
    local available_space
    available_space=$(df -h -P "${target_dir}" | awk 'NR==2 {print $4}')

    if [[ "${usage_pct}" -ge "${DISK_CRIT_THRESHOLD}" ]]; then
        echo "  - ${label} (${target_dir}): CRITICAL (${usage_pct}% used, ${available_space} free) [>= ${DISK_CRIT_THRESHOLD}%]"
        OVERALL_STATUS=1
    elif [[ "${usage_pct}" -ge "${DISK_WARN_THRESHOLD}" ]]; then
        echo "  - ${label} (${target_dir}): WARNING (${usage_pct}% used, ${available_space} free) [>= ${DISK_WARN_THRESHOLD}%]"
    else
        echo "  - ${label} (${target_dir}): PASS (${usage_pct}% used, ${available_space} free)"
    fi
}

check_disk "${STORAGE_ROOT}" "Storage Root"
check_disk "${BACKUP_DIRECTORY}" "Backup Directory"

# ------------------------------------------------------------------------------
# 5. SSL Certificate Expiry Check
# ------------------------------------------------------------------------------
echo -n "[5/5] SSL Certificate Expiry: "

# If configured path doesn't exist, search /etc/letsencrypt/live for any active cert
ACTIVE_CERT="${SSL_CERT_PATH}"
if [[ ! -f "${ACTIVE_CERT}" ]]; then
    FOUND_CERT=$(find /etc/letsencrypt/live -type f -name "fullchain.pem" 2>/dev/null | head -n1 || true)
    if [[ -n "${FOUND_CERT}" ]]; then
        ACTIVE_CERT="${FOUND_CERT}"
    fi
fi

if [[ -f "${ACTIVE_CERT}" ]] && command -v openssl >/dev/null 2>&1; then
    EXP_DATE=$(openssl x509 -enddate -noout -in "${ACTIVE_CERT}" | cut -d= -f2)
    EXP_EPOCH=$(date -d "${EXP_DATE}" +%s 2>/dev/null || date -jf "%b %d %T %Y %Z" "${EXP_DATE}" +%s 2>/dev/null || echo 0)
    NOW_EPOCH=$(date +%s)

    if [[ "${EXP_EPOCH}" -gt 0 ]]; then
        DAYS_LEFT=$(( (EXP_EPOCH - NOW_EPOCH) / 86400 ))

        if [[ "${DAYS_LEFT}" -le 0 ]]; then
            echo "FAIL (Certificate at ${ACTIVE_CERT} EXPIRED on ${EXP_DATE})"
            OVERALL_STATUS=1
        elif [[ "${DAYS_LEFT}" -lt "${SSL_WARN_DAYS}" ]]; then
            echo "WARNING (Expires in ${DAYS_LEFT} days on ${EXP_DATE} [< ${SSL_WARN_DAYS} days])"
        else
            echo "PASS (Valid for ${DAYS_LEFT} days until ${EXP_DATE})"
        fi
    else
        echo "WARNING (Could not parse expiration date '${EXP_DATE}')"
    fi
else
    echo "SKIPPED (Certificate file not found at ${SSL_CERT_PATH}; configure domain and run certbot)"
fi

# ------------------------------------------------------------------------------
# Final Status Summary
# ------------------------------------------------------------------------------
echo "======================================================================"
if [[ "${OVERALL_STATUS}" -eq 0 ]]; then
    echo " STATUS: HEALTHY (All critical systems operational)"
    echo "======================================================================"
    exit 0
else
    echo " STATUS: CRITICAL FAILURE (One or more critical checks failed)"
    echo "======================================================================"
    exit 1
fi
