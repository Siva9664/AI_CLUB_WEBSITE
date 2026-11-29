#!/usr/bin/env bash
# ==============================================================================
# AI Club Website - Application Deployment Script
# ==============================================================================
# Description: Automates deployment of the AI Club website:
# 1. Pulls latest commit for the specified branch (default: main)
# 2. Installs production dependencies and builds Vite/React distribution
# 3. Executes PostgreSQL database schema migrations
# 4. Reloads/restarts the systemd service (ai-club)
# 5. Verifies health endpoint responsiveness
# 6. Outputs a formatted deployment summary
#
# Usage:
#   ./deploy.sh [branch_name]
# Example:
#   ./deploy.sh main
# ==============================================================================

set -Eeuo pipefail

# ------------------------------------------------------------------------------
# Configurable Variables
# ------------------------------------------------------------------------------
BRANCH="${1:-main}"
APP_DIR="${APP_DIR:-/srv/ai-club/current}"
ENV_FILE="${ENV_FILE:-/etc/ai-club/production.env}"
HEALTH_CHECK_URL="${HEALTH_CHECK_URL:-http://127.0.0.1:3002/api/health}"
MAX_HEALTH_ATTEMPTS="${MAX_HEALTH_ATTEMPTS:-30}"
HEALTH_INTERVAL_SEC="${HEALTH_INTERVAL_SEC:-1}"

echo "======================================================================"
echo " Starting AI Club Deployment (Branch: ${BRANCH})"
echo "======================================================================"

# ------------------------------------------------------------------------------
# 1. Environment Verification
# ------------------------------------------------------------------------------
if [[ ! -d "${APP_DIR}" ]]; then
    echo "ERROR: Target directory ${APP_DIR} does not exist." >&2
    exit 1
fi

cd "${APP_DIR}"

if [[ -f "${ENV_FILE}" ]]; then
    echo "Loading production environment variables from ${ENV_FILE}..."
    set -a
    # shellcheck disable=SC1090
    source "${ENV_FILE}"
    set +a
fi

if [[ -z "${DATABASE_URL:-}" ]]; then
    echo "ERROR: DATABASE_URL is not set in environment or ${ENV_FILE}." >&2
    exit 1
fi

# ------------------------------------------------------------------------------
# 2. Pull Latest Code from Git
# ------------------------------------------------------------------------------
echo "==> [1/5] Fetching latest changes from git repository..."
git fetch origin "${BRANCH}"
git checkout "${BRANCH}"
git pull origin "${BRANCH}"
DEPLOYED_COMMIT=$(git rev-parse --short HEAD)
DEPLOYED_MSG=$(git log -1 --pretty=format:'%s')

# ------------------------------------------------------------------------------
# 3. Dependencies & Build
# ------------------------------------------------------------------------------
echo "==> [2/5] Installing dependencies and building production assets..."
# Run npm ci with --omit=dev per production requirements
npm ci --omit=dev

# If building frontend from source requires Vite (located in devDependencies),
# ensure bundler tools are present for build, then prune dev dependencies
if [[ ! -f "node_modules/.bin/vite" ]]; then
    echo "Vite bundler needed for client build; running build pass with dev tooling..."
    npm ci
    npm run build
    npm prune --omit=dev
else
    npm run build
fi

# ------------------------------------------------------------------------------
# 4. PostgreSQL Database Migrations
# ------------------------------------------------------------------------------
echo "==> [3/5] Executing database schema migrations..."
DATABASE_URL="${DATABASE_URL}" node -e "
  import('./server/pg.js').then(m =>
    import('./server/migrations/pg-runner.js').then(r =>
      r.runPostgresMigrations(m.pool)
    ).then(res => {
      console.log('PostgreSQL migrations applied:', res.applied.length > 0 ? res.applied : 'Already up-to-date.');
      return m.closePool();
    })
  ).catch(err => {
    console.error('PostgreSQL migration failed:', err);
    process.exit(1);
  });
"

# ------------------------------------------------------------------------------
# 5. Service Reload / Restart
# ------------------------------------------------------------------------------
echo "==> [4/5] Reloading application service..."
if command -v systemctl >/dev/null 2>&1; then
    if [[ "${EUID}" -eq 0 ]]; then
        systemctl reload-or-restart ai-club
    else
        sudo systemctl reload-or-restart ai-club
    fi
else
    echo "WARNING: systemctl not available; cannot reload ai-club service automatically."
fi

# ------------------------------------------------------------------------------
# 6. Health Check Verification
# ------------------------------------------------------------------------------
echo "==> [5/5] Polling application health endpoint (${HEALTH_CHECK_URL})..."
HEALTHY=0
for ((attempt=1; attempt<=MAX_HEALTH_ATTEMPTS; attempt++)); do
    if curl -sf "${HEALTH_CHECK_URL}" | grep -q '"status":"ok"'; then
        echo "Health check passed on attempt ${attempt}."
        HEALTHY=1
        break
    fi
    sleep "${HEALTH_INTERVAL_SEC}"
done

if [[ "${HEALTHY}" -ne 1 ]]; then
    echo "ERROR: Health check failed after ${MAX_HEALTH_ATTEMPTS} attempts." >&2
    if command -v systemctl >/dev/null 2>&1; then
        systemctl status ai-club || true
    fi
    exit 1
fi

# ------------------------------------------------------------------------------
# Deployment Summary
# ------------------------------------------------------------------------------
echo "======================================================================"
echo " Deployment Successful!"
echo "======================================================================"
echo " Branch:       ${BRANCH}"
echo " Commit:       ${DEPLOYED_COMMIT} - ${DEPLOYED_MSG}"
echo " Timestamp:    $(date -u +"%Y-%m-%dT%H:%M:%SZ")"
echo " Node Version: $(node -v)"
echo " Directory:    ${APP_DIR}"
echo " Health Check: PASS (${HEALTH_CHECK_URL})"
echo " Service:      ai-club (active)"
echo "======================================================================"
