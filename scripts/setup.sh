#!/usr/bin/env bash
# One-time setup.
#
# Development (default):
#   scripts/setup.sh [--browsers] [--migrate]
#     installs locked Node and Python dependencies, initialises the isolated test
#     PostgreSQL cluster, optionally installs Playwright browsers and (after a
#     verified backup) applies pending migrations to the development database.
#
# Production server (Ubuntu 24.04, run as root, review with --dry-run first):
#   sudo scripts/setup.sh --prod [--domain example.org --email admin@example.org] [--db-name ai_club] [--dry-run]
#     installs packages, creates the service user, directories, PostgreSQL role and
#     database (only if absent), /etc/ai-club/production.env (only if absent),
#     systemd units and the Nginx site. HTTPS is requested from Let's Encrypt only
#     when --domain and --email are both given. --db-name names the database created for a new
#     installation (default ai_club); it is written to the env file once. Existing data is never overwritten.
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
prod=0; browsers=0; migrate=0; domain=""; email=""; db_name="ai_club"
parse_common_flags "$@"; set -- "${REMAINING_ARGS[@]+"${REMAINING_ARGS[@]}"}"
while (($#)); do
  case "$1" in
    --prod) prod=1 ;; --browsers) browsers=1 ;; --migrate) migrate=1 ;;
    --domain) domain="$2"; shift ;; --email) email="$2"; shift ;; --db-name) db_name="$2"; shift ;;
    *) die "Unknown option $1" ;;
  esac; shift
done

[[ "${db_name}" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || die "--db-name: use lower-case letters, digits and _ (for example aiclub_assessment_db)"

setup_dev() {
  require_cmd node npm uv psql pg_dump initdb pg_ctl openssl curl
  node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=12)?0:1)' \
    || die "Node.js >= 22.12 is required (found $(node -v))"
  cd "${REPO_ROOT}"
  mkdir -p "${RUN_DIR}" "${LOG_DIR}"
  [[ -f .env.development ]] || { run cp .env.example .env.development; warn "Created .env.development from .env.example — fill in DATABASE_URL and SESSION_SECRET"; }
  log "Installing frontend dependencies (npm ci)"; run npm --prefix frontend ci --no-audit --no-fund
  log "Installing backend dependencies (uv sync --locked)"; run uv --directory backend sync --locked
  log "Preparing isolated test database cluster"; run "$(dirname "$0")/test-db.sh" init; run "$(dirname "$0")/test-db.sh" start
  if ((browsers)); then log "Installing Playwright browsers"; run npx --prefix frontend playwright install chromium firefox webkit; fi
  if ((migrate)); then
    load_app_env
    tables="$(psql "$(libpq_url)" -XAtqc "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")" \
      || die "Cannot reach the database $(redact_url "${DATABASE_URL}")"
    if ((tables == 0)); then
      ok "New empty database $(db_name_from_url "$(libpq_url)"): nothing to back up before the first migration"
    else
      log "Backing up before migrating $(redact_url "${DATABASE_URL}")"
      run "$(dirname "$0")/backup.sh" --label pre-migrate --verify-restore
    fi
    run uv --directory backend run alembic upgrade head
  fi
  ok "Development setup complete. Start with scripts/start.sh"
}

setup_prod() {
  [[ "${EUID}" -eq 0 || "${DRY_RUN}" == "1" ]] || die "Run production setup as root (sudo)"
  [[ -r /etc/os-release ]] && . /etc/os-release
  [[ "${ID:-}" == "ubuntu" ]] || warn "Expected Ubuntu 24.04; found ${PRETTY_NAME:-unknown}"
  local app_user="aiclub" env_dir; env_dir="$(dirname "${PROD_ENV_FILE}")"

  log "Installing system packages"
  run apt-get update -q
  run apt-get install -y -q nginx postgresql postgresql-contrib python3.12 python3.12-venv curl rsync ca-certificates git \
    certbot python3-certbot-nginx
  if ! command -v node >/dev/null || ! node -e 'process.exit(+process.versions.node.split(".")[0]>=22?0:1)'; then
    warn "Node.js >= 22 is required to build the frontend. Install it from the NodeSource 22.x apt repository (see docs/DEPLOYMENT.md), then re-run."
  fi
  command -v uv >/dev/null || { run python3.12 -m venv /opt/uv && run /opt/uv/bin/pip install --quiet uv && run ln -sf /opt/uv/bin/uv /usr/local/bin/uv; }

  log "Creating service user and directories"
  id -u "${app_user}" >/dev/null 2>&1 || run useradd --system --home "${APP_ROOT}" --shell /usr/sbin/nologin "${app_user}"
  # Nginx (www-data) must traverse the application root and releases to serve frontend/dist: 751 lets it
  # pass through without listing them. Uploaded media, backups and logs stay 750, unreadable to Nginx.
  run install -d -o "${app_user}" -g "${app_user}" -m 751 "${APP_ROOT}" "${RELEASES_DIR}"
  run install -d -o "${app_user}" -g "${app_user}" -m 750 "${APP_ROOT}/storage" "${APP_ROOT}/backups" /var/log/ai-club
  run install -d -o root -g "${app_user}" -m 750 "${env_dir}"

  if [[ ! -f "${PROD_ENV_FILE}" ]]; then
    log "Creating ${PROD_ENV_FILE} and the PostgreSQL role/database"
    local db_pw restore_pw secret; db_pw="$(openssl rand -hex 24)"; restore_pw="$(openssl rand -hex 24)"; secret="$(openssl rand -base64 48 | tr -d '\n')"
    if [[ "${DRY_RUN}" == "1" ]]; then
      run sudo -u postgres psql -Xqc "CREATE ROLE aiclub_app LOGIN PASSWORD '<generated>'"
      run sudo -u postgres createdb -O aiclub_app "${db_name}"
      run sudo -u postgres psql -Xqc "CREATE ROLE aiclub_restore LOGIN CREATEDB PASSWORD '<generated>'"
    else
      if sudo -u postgres psql -XAtqc "SELECT 1 FROM pg_roles WHERE rolname='aiclub_app'" | grep -q 1; then
        die "Role aiclub_app exists but ${PROD_ENV_FILE} is missing; restore the env file instead of resetting credentials"
      fi
      # The password is passed on stdin so it never appears in the process list.
      sudo -u postgres psql -Xq -v ON_ERROR_STOP=1 -v pw="${db_pw}" <<<"CREATE ROLE aiclub_app LOGIN PASSWORD :'pw';"
      sudo -u postgres psql -XAtqc "SELECT 1 FROM pg_database WHERE datname='${db_name}'" | grep -q 1 \
        || sudo -u postgres createdb -O aiclub_app "${db_name}"
      # Separate least-privilege role for the isolated restore check (scratch databases only).
      if ! sudo -u postgres psql -XAtqc "SELECT 1 FROM pg_roles WHERE rolname='aiclub_restore'" | grep -q 1; then
        sudo -u postgres psql -Xq -v ON_ERROR_STOP=1 -v pw="${restore_pw}" <<<"CREATE ROLE aiclub_restore LOGIN CREATEDB PASSWORD :'pw';"
      fi
    fi
    local origin host_ip
    host_ip="$( { hostname -I 2>/dev/null || ip -4 -o addr show scope global 2>/dev/null | awk '{sub("/.*","",$4); print $4}'; } | awk 'NF{print $1; exit}' || true)"
    host_ip="${host_ip:-127.0.0.1}"
    local insecure_http=true
    origin="http://${host_ip}"
    # Without a domain the site is LAN-only over HTTP; with one it is HTTPS-only.
    if [[ -n "${domain}" ]]; then origin="https://${domain}"; insecure_http=false; fi
    if [[ "${DRY_RUN}" != "1" ]]; then
      umask 027
      cat >"${PROD_ENV_FILE}" <<ENV
APP_ENV=production
DATABASE_URL=postgresql://aiclub_app:${db_pw}@127.0.0.1:5432/${db_name}
DATABASE_SSL=false
SESSION_SECRET=${secret}
ALLOWED_ORIGINS=${origin}
PUBLIC_SITE_URL=${origin}
API_PORT=8000
JOBS_OWNER=fastapi
STORAGE_ROOT=${APP_ROOT}/storage
BACKUP_DIRECTORY=${APP_ROOT}/backups
RESTORE_ADMIN_URL=postgresql://aiclub_restore:${restore_pw}@127.0.0.1:5432/postgres
BACKUP_RETAIN_COUNT=14
# Verified with 500 concurrent examination sessions (docs/PERFORMANCE_REPORT.md).
DB_POOL_SIZE=15
DB_MAX_OVERFLOW=15
DB_POOL_TIMEOUT_SECONDS=30
# Nginx stamps X-Request-Start; access codes are judged at that arrival time even if a busy worker queued
# the request (every request passes through Nginx, which overwrites any client-sent value).
TRUST_EDGE_REQUEST_START=true
EMAIL_DELIVERY_ENABLED=false
CHAT_PROVIDER=faq
# Encrypted backups: install the public key (see docs/DEPLOYMENT.md), then uncomment.
#BACKUP_GPG_RECIPIENT_FILE=/etc/ai-club/backup-public-key.asc
#BACKUP_ENCRYPTION=required
# Google Sheets backup stays off until institutional approval (docs/GOOGLE_SHEETS_SYNC.md). Then paste the
# spreadsheet link (or its ID) and the service-account key path (a root-owned file outside the repository),
# and set GOOGLE_SHEETS_ENABLED=true.
GOOGLE_SHEETS_ENABLED=false
GOOGLE_SHEETS_SPREADSHEET_URL=
GOOGLE_SERVICE_ACCOUNT_FILE=
ALLOW_INSECURE_HTTP=${insecure_http}
ENV
      chown root:"${app_user}" "${PROD_ENV_FILE}"; chmod 640 "${PROD_ENV_FILE}"
    fi
    if [[ "${DRY_RUN}" == "1" ]]; then log "[dry-run] would write ${PROD_ENV_FILE} (ALLOWED_ORIGINS=${origin}, ALLOW_INSECURE_HTTP=${insecure_http})"
    else ok "Wrote ${PROD_ENV_FILE} (review it; SMTP and chatbot keys stay empty until you add them)"; fi
  else
    ok "${PROD_ENV_FILE} exists — left unchanged (database: $(sed -nE 's#^DATABASE_URL=.*@([^@]*)$#\1#p' "${PROD_ENV_FILE}" | tail -1))"
    [[ "${db_name}" == "ai_club" ]] || warn "--db-name applies to new installations only; the existing env file decides the database"
  fi

  # Connection budget: 4 API workers x (DB_POOL_SIZE 15 + DB_MAX_OVERFLOW 15) = 120, plus the worker
  # and maintenance sessions. Raise PostgreSQL's limit (default 100) when it is lower.
  if [[ "${DRY_RUN}" == "1" ]]; then
    run sudo -u postgres psql -Xqc "ALTER SYSTEM SET max_connections = 200"
  else
    current_max="$(sudo -u postgres psql -XAtqc "SHOW max_connections")"
    if ((current_max < 200)); then
      log "Raising PostgreSQL max_connections from ${current_max} to 200 (PostgreSQL restarts once)"
      sudo -u postgres psql -Xqc "ALTER SYSTEM SET max_connections = 200"
      systemctl restart postgresql
    fi
  fi

  log "Installing systemd units"
  for unit in "${REPO_ROOT}"/deploy/systemd/*.service "${REPO_ROOT}"/deploy/systemd/*.target; do
    run install -m 644 "${unit}" "/etc/systemd/system/$(basename "${unit}")"
  done
  # Backups are taken only from the admin Backup and Restore page; remove the old nightly timer if present.
  if [[ -f /etc/systemd/system/ai-club-backup.timer ]]; then
    run systemctl disable --now ai-club-backup.timer
    run rm -f /etc/systemd/system/ai-club-backup.timer /etc/systemd/system/ai-club-backup.service
  fi
  # The Express service was retired: disable and remove its unit on older installations.
  if [[ -f /etc/systemd/system/ai-club-legacy.service ]]; then
    run systemctl disable --now ai-club-legacy.service
    run rm -f /etc/systemd/system/ai-club-legacy.service
  fi
  run systemctl daemon-reload
  run systemctl enable ai-club.target ai-club-api.service ai-club-worker.service

  log "Installing Nginx site"
  local site=/etc/nginx/sites-available/ai-club.conf template
  if [[ -n "${domain}" ]]; then template="${REPO_ROOT}/deploy/nginx/ai-club-https.conf.template"
  else template="${REPO_ROOT}/deploy/nginx/ai-club-http.conf.template"; fi
  for snippet in ai-club-common.conf ai-club-proxy.conf ai-club-headers-repeat.conf; do
    run install -m 644 "${REPO_ROOT}/deploy/nginx/${snippet}" "/etc/nginx/snippets/${snippet}"
  done
  # The campus NAT address list is the operator's file: installed once, never overwritten.
  if [[ ! -f /etc/nginx/snippets/ai-club-campus-networks.conf ]]; then
    run install -m 644 "${REPO_ROOT}/deploy/nginx/ai-club-campus-networks.conf" /etc/nginx/snippets/ai-club-campus-networks.conf
  fi
  run install -m 644 "${REPO_ROOT}/deploy/nginx/ai-club-ratelimit.conf" /etc/nginx/conf.d/ai-club-ratelimit.conf
  if [[ "${DRY_RUN}" == "1" ]]; then run sed "s/__DOMAIN__/${domain:-_}/g" "${template}"
  else sed "s/__DOMAIN__/${domain:-_}/g" "${template}" >"${site}"; fi
  run ln -sfn "${site}" /etc/nginx/sites-enabled/ai-club.conf
  run rm -f /etc/nginx/sites-enabled/default
  if [[ -n "${domain}" && -n "${email}" ]]; then
    run install -d -m 755 /var/www/certbot
    # Obtain the certificate with a temporary HTTP site first.
    if [[ ! -d "/etc/letsencrypt/live/${domain}" ]]; then
      [[ "${DRY_RUN}" == "1" ]] || sed "s/__DOMAIN__/${domain}/g" "${REPO_ROOT}/deploy/nginx/ai-club-http.conf.template" >"${site}"
      run nginx -t && run systemctl reload nginx
      run certbot certonly --webroot -w /var/www/certbot -d "${domain}" --email "${email}" --agree-tos --non-interactive --deploy-hook "systemctl reload nginx"
      [[ "${DRY_RUN}" == "1" ]] || sed "s/__DOMAIN__/${domain}/g" "${template}" >"${site}"
    fi
  elif [[ -n "${domain}" ]]; then
    warn "--domain given without --email: certificate not requested; HTTPS site needs /etc/letsencrypt/live/${domain}"
  fi
  run nginx -t
  run systemctl reload nginx
  grep -q '^BACKUP_GPG_RECIPIENT_FILE=' "${PROD_ENV_FILE}" 2>/dev/null \
    || warn "Backups are NOT encrypted yet: install a backup public key and set BACKUP_GPG_RECIPIENT_FILE (docs/DEPLOYMENT.md)"
  ok "Server prepared. Next: clone the repository, then scripts/deploy.sh --ref origin/main (plan) and --execute --confirm-production."
  log "After the first deployment, create the first super administrator (prompts for the password):"
  log "  cd ${CURRENT_LINK}/backend && sudo -u ${app_user} env ENV_FILE=${PROD_ENV_FILE} .venv/bin/python -m app.cli create-super-admin --member-id ADMIN-01 --email <address> --name \"<name>\""
}

if ((prod)); then setup_prod; else setup_dev; fi
