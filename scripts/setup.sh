#!/usr/bin/env bash
# One-time setup.
#
# Development (default):
#   scripts/setup.sh [--browsers] [--migrate]
#     installs locked Node and Python dependencies, initialises the isolated test
#     PostgreSQL cluster, optionally installs Playwright browsers and (after a
#     verified backup) applies pending migrations to the development database.
#
# Production server (Ubuntu 24.04, run as root, review with --dry-run first). Works on a new server and on a
# shared one (other sites, databases and services are never touched):
#   sudo env "PATH=$PATH" scripts/setup.sh --prod --pg-port 5433 --db-name aiclub_assessment_db --db-user ai_club_user \
#        --reuse-existing-db --env-from /etc/ai-club/production.env --migrate-env \
#        --server-name 192.168.76.17 --server-name 10.10.16.197 --http   [--dry-run]
#
#   Database (never guessed; no implicit port 5432):
#     --pg-host H            PostgreSQL host in DATABASE_URL (default 127.0.0.1)
#     --pg-port P            port of the cluster (required unless exactly one local cluster exists)
#     --db-name N            database
#     --db-user U            login role of the application
#     --reuse-existing-db    the database and role exist: nothing is created, altered or re-owned, no password
#                            is reset; credentials come from --env-from (verified by connecting)
#     --create-db            new installation: create role U (random password) and database N owned by it;
#                            refused if either already exists
#     --create-restore-role  create aiclub_restore (LOGIN CREATEDB, no other privilege, 5 connections) for the
#                            isolated restore check; done automatically with --create-db
#   Environment (/etc/ai-club/production.env):
#     --env-from FILE        settings and credentials to reuse (default: the existing production env)
#     --migrate-env          replace an existing env file (the original is kept as a root-only backup)
#     --prefer KEY           DATABASE_URL|POSTGRES_URL|ONLINE_DATABASE_URL when the source's database keys conflict
#   Site:
#     --server-name NAME     repeatable (alias --lan-ip): explicit LAN addresses / host names
#     --http                 plain HTTP for temporary private-network testing
#     --tls-cert F --tls-key F   HTTPS (official assessments): certificate whose SANs cover the names
#   PostgreSQL server settings are never changed silently:
#     --approve-pg-settings  allow ALTER SYSTEM SET max_connections when the free connections are too few
#     --approve-pg-restart CLUSTER   allow restarting that one cluster (e.g. 16-main) to apply it
#     --api-workers N        cap on API worker processes (default 4; reduced to fit the connection budget)
#     --skip-packages        do not run apt-get (all required packages already installed)
#
#   Done here: missing packages, the aiclub service user, /srv/ai-club, the database (only with --create-db),
#   the env file, systemd units (installed but NOT enabled or started) and the Nginx site (staged in
#   sites-available, NOT enabled). Going live is a separate, approved step: scripts/cutover.sh.
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
prod=0; browsers=0; migrate=0
pg_host="127.0.0.1"; pg_port=""; db_name=""; db_user=""; reuse=0; create_db=0; restore_role=0
env_from=""; migrate_env=0; prefer=""; names=(); http=0; tls_cert=""; tls_key=""
approve_pg_settings=0; approve_pg_restart=""; max_workers=4; skip_packages=0
parse_common_flags "$@"; set -- "${REMAINING_ARGS[@]+"${REMAINING_ARGS[@]}"}"
while (($#)); do
  case "$1" in
    --prod) prod=1 ;; --browsers) browsers=1 ;; --migrate) migrate=1 ;;
    --pg-host) pg_host="$2"; shift ;; --pg-port) pg_port="$2"; shift ;; --db-name) db_name="$2"; shift ;; --db-user) db_user="$2"; shift ;;
    --reuse-existing-db) reuse=1 ;; --create-db) create_db=1 ;; --create-restore-role) restore_role=1 ;;
    --env-from) env_from="$2"; shift ;; --migrate-env) migrate_env=1 ;; --prefer) prefer="$2"; shift ;;
    --server-name|--lan-ip) names+=("$2"); shift ;; --http) http=1 ;; --tls-cert) tls_cert="$2"; shift ;; --tls-key) tls_key="$2"; shift ;;
    --approve-pg-settings) approve_pg_settings=1 ;; --approve-pg-restart) approve_pg_restart="$2"; shift ;;
    --api-workers) max_workers="$2"; shift ;; --skip-packages) skip_packages=1 ;;
    --domain|--email) die "$1 was replaced: obtain the certificate first, then use --tls-cert/--tls-key (docs/DEPLOYMENT.md)" ;;
    *) die "Unknown option $1" ;;
  esac; shift
done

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
  require_root
  # shellcheck disable=SC1090,SC1091  # the system's os-release
  if [[ -r "${SYSROOT}/etc/os-release" ]]; then . "${SYSROOT}/etc/os-release"; fi
  [[ "${ID:-}" == "ubuntu" ]] || warn "Expected Ubuntu 24.04; found ${PRETTY_NAME:-unknown}"
  ((reuse + create_db == 1)) || die "Choose exactly one of --reuse-existing-db (existing database) or --create-db (new installation)"
  [[ -n "${db_name}" && -n "${db_user}" ]] || die "--db-name and --db-user are required (the database is never guessed)"
  [[ "${db_name}" =~ ^[a-z_][a-z0-9_]{0,62}$ && "${db_user}" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || die "Database and role names: lower-case letters, digits and _"
  case "${db_name}" in aiclub_db|ai_club_production|postgres|template0|template1)
    die "${db_name} is protected (an old or system database); choose the platform database" ;; esac
  [[ "${max_workers}" =~ ^[1-9][0-9]?$ ]] || die "--api-workers must be 1-99"
  local env_dir; env_dir="$(dirname "${PROD_ENV_FILE}")"

  # 1. PostgreSQL cluster: the port is explicit, or the single local cluster.
  if [[ -z "${pg_port}" ]]; then
    command -v pg_lsclusters >/dev/null || die "--pg-port is required"
    mapfile -t ports < <(pg_lsclusters -h 2>/dev/null | awk '$4 == "online" {print $3}')
    ((${#ports[@]} == 1)) || die "Give --pg-port: ${#ports[@]} online PostgreSQL clusters found (${ports[*]:-none})"
    pg_port="${ports[0]}"; log "Using the only online PostgreSQL cluster, port ${pg_port}"
  fi
  [[ "${pg_port}" =~ ^[0-9]+$ ]] || die "--pg-port must be a number"
  local cluster=""
  if command -v pg_lsclusters >/dev/null; then
    cluster="$(pg_lsclusters -h 2>/dev/null | awk -v p="${pg_port}" '$3 == p {print $1 "-" $2 " " $4}')"
    [[ -n "${cluster}" ]] || die "No local PostgreSQL cluster on port ${pg_port} (pg_lsclusters); nothing was changed"
    [[ "${cluster}" == *" online" ]] || die "PostgreSQL cluster ${cluster% *} on port ${pg_port} is not online; start it yourself first"
    cluster="${cluster% *}"; ok "PostgreSQL cluster ${cluster} on port ${pg_port}"
  fi

  # 2. Packages: only what is missing (never PostgreSQL when a cluster already exists).
  log "Checking system packages"
  local wanted=(nginx python3.12 python3.12-venv curl rsync ca-certificates git iproute2) missing_pkgs=() pkg
  [[ -n "${cluster}" ]] || wanted+=(postgresql postgresql-contrib)
  for pkg in "${wanted[@]}"; do dpkg -s "${pkg}" >/dev/null 2>&1 || missing_pkgs+=("${pkg}"); done
  if ((${#missing_pkgs[@]} == 0)); then ok "All required packages are installed"
  elif ((skip_packages)); then die "Missing packages: ${missing_pkgs[*]} (remove --skip-packages or install them)"
  else run apt-get update -q; run apt-get install -y -q --no-upgrade "${missing_pkgs[@]}"; fi
  if ! command -v node >/dev/null || ! node -e 'process.exit(+process.versions.node.split(".")[0]>=22?0:1)'; then
    warn "Node.js >= 22 is required to build the frontend. Install it from the NodeSource 22.x apt repository (see docs/DEPLOYMENT.md), then re-run."
  fi
  command -v uv >/dev/null || { run python3.12 -m venv /opt/uv && run /opt/uv/bin/pip install --quiet uv && run ln -sf /opt/uv/bin/uv /usr/local/bin/uv; }

  # 3. Service user (system account, no login shell, no home directory of its own).
  if id -u "${APP_USER}" >/dev/null 2>&1; then
    local shell; shell="$(getent passwd "${APP_USER}" | cut -d: -f7)"
    [[ "${shell}" == */nologin || "${shell}" == */false ]] || die "User ${APP_USER} exists with login shell ${shell}; refusing to run the service as it"
    ok "Service user ${APP_USER} exists"
  else
    run useradd --system --user-group --home-dir "${APP_ROOT}" --no-create-home --shell /usr/sbin/nologin "${APP_USER}"
  fi

  # 4. Directories. Nginx (www-data) must traverse the application root and releases to serve frontend/dist:
  # 751 lets it pass through without listing them. Uploaded media, backups and logs stay 750.
  log "Preparing ${APP_ROOT}"
  run install -d -o "${APP_USER}" -g "${APP_USER}" -m 751 "${APP_ROOT}" "${RELEASES_DIR}"
  local d
  for d in "${APP_ROOT}/storage" "${APP_ROOT}/backups"; do
    # Files already present (copied in before this setup) are adopted by the service user.
    if [[ -d "${d}" && -n "$(find "${d}" ! -user "${APP_USER}" -print -quit 2>/dev/null)" ]]; then
      log "Adopting existing files in ${d} for ${APP_USER}"; run chown -R "${APP_USER}:${APP_USER}" "${d}"
    fi
  done
  run install -d -o "${APP_USER}" -g "${APP_USER}" -m 750 "${APP_ROOT}/storage" "${APP_ROOT}/backups" "${SERVICE_LOG_DIR}"
  run install -d -o root -g "${APP_USER}" -m 750 "${env_dir}"
  # An env file written before the service user existed (scripts/migrate-env.sh) is root-only: share it now.
  if [[ -f "${PROD_ENV_FILE}" ]] && grep -q '^EXPECTED_DATABASE_NAME=' "${PROD_ENV_FILE}" && [[ "$(stat -c %a "${PROD_ENV_FILE}")" != 640 ]]; then
    run chown "root:${APP_USER}" "${PROD_ENV_FILE}"; run chmod 640 "${PROD_ENV_FILE}"
  fi
  run install -d -o root -g root -m 700 "${STATE_DIR}"

  # 5. Database and role.
  exists_in_cluster() { pg_super "${pg_port}" -d postgres -Atq -v name="$2" <<<"SELECT 1 FROM $1 WHERE $3 = :'name';" | grep -qx 1; }
  local new_password="" restore_url=""
  if ((create_db)); then
    if [[ "${DRY_RUN}" == "1" ]]; then
      run pg_super "${pg_port}" -c "CREATE ROLE ${db_user} LOGIN PASSWORD '<generated, sent on stdin>'"
      run pg_super "${pg_port}" -c "CREATE DATABASE ${db_name} OWNER ${db_user}"
      restore_role=1
    else
      exists_in_cluster pg_roles "${db_user}" rolname && die "Role ${db_user} already exists on port ${pg_port}: use --reuse-existing-db (its password is never reset)"
      exists_in_cluster pg_database "${db_name}" datname && die "Database ${db_name} already exists on port ${pg_port}: use --reuse-existing-db"
      [[ ! -f "${PROD_ENV_FILE}" ]] || die "${PROD_ENV_FILE} exists; a new database would orphan its credentials. Use --reuse-existing-db."
      new_password="$(openssl rand -hex 24)"
      # Only a SCRAM-SHA-256 verifier reaches PostgreSQL, on stdin: the password is never a process argument and
      # never appears in the server log, even if the statement fails.
      local verifier; verifier="$(AICLUB_SCRAM_PASSWORD="${new_password}" envtool scram)"
      pg_super "${pg_port}" -d postgres -q <<<"CREATE ROLE ${db_user} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${verifier}';" >/dev/null
      pg_super "${pg_port}" -d postgres -q <<<"CREATE DATABASE ${db_name} OWNER ${db_user};" >/dev/null
      ok "Created role ${db_user} and database ${db_name} on port ${pg_port}"
      restore_role=1
    fi
  else
    if [[ "${DRY_RUN}" == "1" ]] && ! is_root; then
      log "[dry-run] would verify that ${db_name} and ${db_user} exist on port ${pg_port} (needs root)"
    else
      exists_in_cluster pg_database "${db_name}" datname || die "Database ${db_name} does not exist on port ${pg_port}; nothing was changed"
      exists_in_cluster pg_roles "${db_user}" rolname || die "Role ${db_user} does not exist on port ${pg_port}; nothing was changed"
      ok "Reusing database ${db_name} and role ${db_user} on port ${pg_port} (not modified)"
    fi
  fi
  if ((restore_role)) && [[ "${DRY_RUN}" != "1" ]]; then
    if exists_in_cluster pg_roles aiclub_restore rolname; then
      warn "Role aiclub_restore already exists; its password is not reset. Keep RESTORE_ADMIN_URL from the current env file."
    else
      local restore_pw restore_verifier; restore_pw="$(openssl rand -hex 24)"
      restore_verifier="$(AICLUB_SCRAM_PASSWORD="${restore_pw}" envtool scram)"
      pg_super "${pg_port}" -d postgres -q \
        <<<"CREATE ROLE aiclub_restore LOGIN CREATEDB NOSUPERUSER NOCREATEROLE NOREPLICATION CONNECTION LIMIT 5 PASSWORD '${restore_verifier}';" >/dev/null
      restore_url="postgresql://aiclub_restore:${restore_pw}@${pg_host}:${pg_port}/postgres"
      ok "Created the least-privilege restore role aiclub_restore (scratch databases only)"
    fi
  elif ((restore_role)); then
    run pg_super "${pg_port}" -c "CREATE ROLE aiclub_restore LOGIN CREATEDB NOSUPERUSER NOCREATEROLE CONNECTION LIMIT 5 PASSWORD '<generated, sent on stdin>'"
  fi

  # 6. Connection budget: never assume PostgreSQL's limit can be raised; size the API to what is free.
  log "Connection budget on port ${pg_port}"
  local stats max_conn su_res res others role_limit
  if [[ "${DRY_RUN}" == "1" ]] && ! is_root; then
    stats="100|3|0|10|-1"; warn "[dry-run] not root: assuming max_connections=100 for the plan"
  else
    stats="$(pg_super "${pg_port}" -d postgres -AtqF '|' -v role="${db_user}" <<<"SELECT current_setting('max_connections'), current_setting('superuser_reserved_connections'),
      COALESCE(current_setting('reserved_connections', true), '0'),
      (SELECT count(*) FROM pg_stat_activity WHERE backend_type = 'client backend' AND usename IS DISTINCT FROM :'role' AND usename IS DISTINCT FROM 'aiclub_restore'),
      COALESCE((SELECT rolconnlimit FROM pg_roles WHERE rolname = :'role'), -1);")"
  fi
  IFS='|' read -r max_conn su_res res others role_limit <<<"${stats}"
  local plan
  if ! plan="$(envtool budget --max-connections "${max_conn}" --superuser-reserved "${su_res}" --reserved "${res}" \
      --other-connections "${others}" --role-limit "${role_limit}" --cpus "$(nproc)" --max-workers "${max_workers}" 2>&1)"; then
    printf '%s\n' "${plan}" >&2
    ((approve_pg_settings)) || die "Not enough free PostgreSQL connections. Re-run with --approve-pg-settings (and --approve-pg-restart ${cluster:-CLUSTER}) after scheduling a restart, or free connections."
    local target; target="$(sed -nE 's/.*max_connections >= ([0-9]+).*/\1/p' <<<"${plan}")"
    run pg_super "${pg_port}" -d postgres -c "ALTER SYSTEM SET max_connections = ${target}"
    if [[ -n "${approve_pg_restart}" && "${approve_pg_restart}" == "${cluster}" ]]; then
      run systemctl restart "postgresql@${cluster}.service"
      die "PostgreSQL ${cluster} restarted with max_connections=${target}; run this setup again to size the pools"
    fi
    die "max_connections=${target} is set but takes effect only after you restart ${cluster:-the cluster} (approve with --approve-pg-restart ${cluster:-CLUSTER}); run setup again afterwards"
  fi
  local api_workers pool overflow
  api_workers="$(sed -n 's/^API_WORKERS=//p' <<<"${plan}")"; pool="$(sed -n 's/^DB_POOL_SIZE=//p' <<<"${plan}")"; overflow="$(sed -n 's/^DB_MAX_OVERFLOW=//p' <<<"${plan}")"
  ok "max_connections=${max_conn}, ${others} used by others: ${api_workers} API workers x (pool ${pool} + overflow ${overflow}); peak $(sed -n 's/^PEAK_CONNECTIONS=//p' <<<"${plan}") of $(sed -n 's/^FREE_CONNECTIONS=//p' <<<"${plan}") free"

  # 7. Environment file.
  local env_args=(--db-host "${pg_host}" --db-port "${pg_port}" --db-name "${db_name}" --db-user "${db_user}"
    --api-workers "${api_workers}" --pool-size "${pool}" --max-overflow "${overflow}") n
  for n in "${names[@]+"${names[@]}"}"; do env_args+=(--server-name "${n}"); done
  if ((http)); then env_args+=(--http); elif [[ -n "${tls_cert}" ]]; then env_args+=(--tls-cert "${tls_cert}" --tls-key "${tls_key}"); fi
  [[ -z "${prefer}" ]] || env_args+=(--prefer "${prefer}")
  ((${#names[@]})) || [[ -f "${PROD_ENV_FILE}" ]] || die "Give --server-name for every LAN address (or host name) of the site"
  local flags=(); [[ "${DRY_RUN}" == "1" ]] && flags+=(--dry-run)
  if ((create_db)); then
    if [[ "${DRY_RUN}" == "1" ]]; then log "[dry-run] would write ${PROD_ENV_FILE} for the new database"
    else AICLUB_NEW_DB_PASSWORD="${new_password}" AICLUB_NEW_RESTORE_URL="${restore_url}" \
      "${REPO_ROOT}/scripts/migrate-env.sh" --fresh "${env_args[@]}" --approve; fi
  elif [[ ! -f "${PROD_ENV_FILE}" || ${migrate_env} -eq 1 || -n "${restore_url}" ]]; then
    local src="${env_from:-${PROD_ENV_FILE}}"
    [[ -f "${src}" ]] || die "No credentials for ${db_user}: give --env-from FILE (an env file whose DATABASE_URL logs in as ${db_user})"
    AICLUB_NEW_RESTORE_URL="${restore_url}" "${REPO_ROOT}/scripts/migrate-env.sh" --source "${src}" "${env_args[@]}" --approve "${flags[@]+"${flags[@]}"}"
  else
    # An existing env file is kept, but it must be this platform's (pinned) file for the same database.
    grep -q '^EXPECTED_DATABASE_NAME=' "${PROD_ENV_FILE}" \
      || die "${PROD_ENV_FILE} is not a FastAPI production env (no EXPECTED_DATABASE_* pins; probably the retired Express file). Re-run with --migrate-env."
    ( load_env_file "${PROD_ENV_FILE}"
      [[ "${EXPECTED_DATABASE_PORT}" == "${pg_port}" && "${EXPECTED_DATABASE_NAME}" == "${db_name}" && "${EXPECTED_DATABASE_USER}" == "${db_user}" ]] ) \
      || die "${PROD_ENV_FILE} pins a different database than --pg-port/--db-name/--db-user; nothing was changed"
    envtool inspect "${PROD_ENV_FILE}" >/dev/null || die "${PROD_ENV_FILE} has conflicting database settings (scripts/lib/envtool.py inspect)"
    # Pools larger than the free connections would exhaust a shared cluster: resize them (secrets are kept, the
    # previous file is backed up). Pools that fit are left alone, so a repeated run changes nothing.
    local cur free
    cur="$( (load_env_file "${PROD_ENV_FILE}"; echo $(( ${API_WORKERS:-4} * (${DB_POOL_SIZE:-15} + ${DB_MAX_OVERFLOW:-15}) + 17 ))) )"
    free="$(sed -n 's/^FREE_CONNECTIONS=//p' <<<"${plan}")"
    if ((cur > free)); then
      warn "The pools in ${PROD_ENV_FILE} need up to ${cur} connections but only ${free} are free: resizing"
      "${REPO_ROOT}/scripts/migrate-env.sh" --source "${PROD_ENV_FILE}" "${env_args[@]}" --approve "${flags[@]+"${flags[@]}"}"
    else
      ok "${PROD_ENV_FILE} exists and pins ${db_user}@:${pg_port}/${db_name} (pools need ${cur} of ${free} free connections) — left unchanged"
    fi
  fi

  # 8. systemd units: installed (with a copy of any unit they replace), NOT enabled or started here.
  log "Installing systemd units (not enabled; scripts/cutover.sh starts them)"
  local unit dest changed=0 unit_state
  unit_state="${STATE_DIR}/systemd/$(date +%Y%m%d-%H%M%S)"
  for unit in "${REPO_ROOT}"/deploy/systemd/*.service "${REPO_ROOT}"/deploy/systemd/*.target; do
    [[ -f "${unit}" ]] || continue
    dest="${SYSTEMD_DIR}/$(basename "${unit}")"
    cmp -s "${unit}" "${dest}" 2>/dev/null && continue
    if [[ "${DRY_RUN}" != "1" ]]; then mkdir -p "${unit_state}"; chmod 700 "${unit_state}"; save_path_state "${unit_state}/manifest.tsv" "${dest}"; fi
    run install -m 644 "${unit}" "${dest}"; changed=1
  done
  if ((changed)); then run systemctl daemon-reload; else ok "systemd units already up to date"; fi
  # Backups are taken only from the admin Backup and Restore page; remove this platform's old nightly timer.
  if [[ -f "${SYSTEMD_DIR}/ai-club-backup.timer" ]] && grep -q 'scripts/backup.sh' "${SYSTEMD_DIR}/ai-club-backup.service" 2>/dev/null; then
    run systemctl disable --now ai-club-backup.timer
    run rm -f "${SYSTEMD_DIR}/ai-club-backup.timer" "${SYSTEMD_DIR}/ai-club-backup.service"
  fi

  # 9. Nginx: staged only (sites-available). Other sites, the default site and conf.d are left alone.
  log "Staging the Nginx site"
  local site_args=()
  for n in "${names[@]+"${names[@]}"}"; do site_args+=(--server-name "${n}"); done
  if ((http)); then site_args+=(--http); elif [[ -n "${tls_cert}" ]]; then site_args+=(--tls-cert "${tls_cert}" --tls-key "${tls_key}"); fi
  if [[ "${DRY_RUN}" == "1" && ! -r "${PROD_ENV_FILE}" && ${#site_args[@]} -eq 0 ]]; then log "[dry-run] would stage the Nginx site"
  else "${REPO_ROOT}/scripts/nginx-site.sh" stage "${site_args[@]+"${site_args[@]}"}" "${flags[@]+"${flags[@]}"}"; fi

  if [[ -r "${PROD_ENV_FILE}" ]] && ! grep -q '^BACKUP_GPG_RECIPIENT_FILE=' "${PROD_ENV_FILE}"; then
    warn "Backups are NOT encrypted yet: install a backup public key and set BACKUP_GPG_RECIPIENT_FILE (docs/DEPLOYMENT.md)"
  fi
  ok "Server prepared$([[ "${DRY_RUN}" == "1" ]] && echo ' (dry run: nothing changed)'). Next: scripts/deploy.sh --ref origin/main (plan), then --execute --confirm-production, then scripts/cutover.sh."
}

if ((prod)); then setup_prod; else setup_dev; fi
