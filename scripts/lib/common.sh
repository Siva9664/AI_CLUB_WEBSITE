#!/usr/bin/env bash
# Shared helpers for the SIET AI Club management scripts. Source, don't execute.
# shellcheck disable=SC2034

set -Eeuo pipefail
IFS=$'\n\t'

LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${LIB_DIR}/../.." && pwd)"
RUNTIME_DIR="${REPO_ROOT}/.local-runtime"
RUN_DIR="${RUNTIME_DIR}/run"
LOG_DIR="${RUNTIME_DIR}/logs"

# Every system path is below SYSROOT. It is empty on a real server; the deployment regression tests
# (tests/deploy) point it at a scratch directory so no test can touch /etc, /srv or /var.
SYSROOT="${AICLUB_SYSROOT:-}"
# Production layout (Ubuntu 24.04). Override with environment variables if needed.
APP_ROOT="${AICLUB_APP_ROOT:-${SYSROOT}/srv/ai-club}"
RELEASES_DIR="${APP_ROOT}/releases"
CURRENT_LINK="${APP_ROOT}/current"
PROD_ENV_FILE="${AICLUB_ENV_FILE:-${SYSROOT}/etc/ai-club/production.env}"
APP_USER="${AICLUB_APP_USER:-aiclub}"
NGINX_DIR="${AICLUB_NGINX_DIR:-${SYSROOT}/etc/nginx}"
SYSTEMD_DIR="${SYSROOT}/etc/systemd/system"
# Restricted copies of everything a script replaces (environment, Nginx files, units, cutover state).
STATE_DIR="${AICLUB_STATE_DIR:-${SYSROOT}/var/backups/ai-club}"
SERVICE_LOG_DIR="${SYSROOT}/var/log/ai-club"
PG_SOCKET_DIR="${AICLUB_PG_SOCKET_DIR:-/var/run/postgresql}"
PROD_UNITS=(ai-club-api.service ai-club-worker.service)
# Units of the retired Express service. They are disabled only by an approved cutover (scripts/cutover.sh),
# and only after their definition confirms they run the Express server (node ... /opt/ai-club).
RETIRED_UNITS=(ai-club.service ai-club-legacy.service)
SITE_NAME="ai-club-platform.conf"

DRY_RUN="${DRY_RUN:-0}"
ASSUME_YES="${ASSUME_YES:-0}"

if [[ -t 1 ]]; then
  C_RESET=$'\e[0m'; C_DIM=$'\e[2m'; C_RED=$'\e[31m'; C_GREEN=$'\e[32m'; C_YELLOW=$'\e[33m'; C_CYAN=$'\e[36m'
else
  C_RESET=""; C_DIM=""; C_RED=""; C_GREEN=""; C_YELLOW=""; C_CYAN=""
fi

log()   { printf '%s[%s]%s %s\n' "${C_CYAN}" "$(date +%H:%M:%S)" "${C_RESET}" "$*"; }
ok()    { printf '%s✔%s %s\n' "${C_GREEN}" "${C_RESET}" "$*"; }
warn()  { printf '%s!%s %s\n' "${C_YELLOW}" "${C_RESET}" "$*" >&2; }
die()   { printf '%s✖ %s%s\n' "${C_RED}" "$*" "${C_RESET}" >&2; exit 1; }

trap 'die "Failed at line ${LINENO}: ${BASH_COMMAND}"' ERR

# run CMD... — executes, or only prints when DRY_RUN=1.
run() {
  if [[ "${DRY_RUN}" == "1" ]]; then
    local quoted; quoted="$(printf '%q ' "$@")"
    printf '%s[dry-run]%s %s\n' "${C_DIM}" "${C_RESET}" "${quoted% }"
    return 0
  fi
  "$@"
}

confirm() {
  local prompt="$1"
  [[ "${ASSUME_YES}" == "1" ]] && return 0
  [[ -t 0 ]] || die "Confirmation required for: ${prompt} (re-run with --yes)"
  read -r -p "${prompt} [y/N] " reply
  [[ "${reply}" =~ ^[Yy]$ ]]
}

require_cmd() {
  local missing=()
  for cmd in "$@"; do command -v "${cmd}" >/dev/null 2>&1 || missing+=("${cmd}"); done
  ((${#missing[@]} == 0)) || die "Missing required commands: ${missing[*]}"
}

# Root is needed for real changes. The regression tests run unprivileged against a scratch SYSROOT.
is_root() { [[ "${EUID}" -eq 0 ]] || [[ -n "${SYSROOT}" && "${AICLUB_ASSUME_ROOT:-0}" == "1" ]]; }
require_root() { is_root || [[ "${DRY_RUN}" == "1" ]] || die "Run this as root: sudo env \"PATH=\$PATH\" $0 …"; }

# Mode: "prod" on a server with the /srv layout and production env, else "dev".
detect_mode() {
  if [[ -n "${AICLUB_MODE:-}" ]]; then echo "${AICLUB_MODE}"; return; fi
  if [[ -L "${CURRENT_LINK}" && -f "${PROD_ENV_FILE}" ]]; then echo prod; else echo dev; fi
}

# Load KEY=VALUE lines without executing them (values may contain spaces/specials). Within the file the LAST
# occurrence of a key wins, exactly as in the API (python-dotenv); variables already in the environment win
# over the file, as in the API (pydantic-settings). scripts/lib/envtool.py inspect reports duplicate keys.
load_env_file() {
  local file="$1" line key value
  [[ -f "${file}" ]] || return 0
  [[ -r "${file}" ]] || die "${file} is not readable (run as root)"
  local -A file_values=()
  local -a order=()
  while IFS= read -r line || [[ -n "${line}" ]]; do
    [[ "${line}" =~ ^[[:space:]]*(#|$) ]] && continue
    [[ "${line}" =~ ^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)[[:space:]]*=(.*)$ ]] || continue
    key="${BASH_REMATCH[2]}"; value="${BASH_REMATCH[3]}"
    value="${value%$'\r'}"
    if [[ "${value}" =~ ^[[:space:]]*\"(.*)\"[[:space:]]*$ || "${value}" =~ ^[[:space:]]*\'(.*)\'[[:space:]]*$ ]]; then
      value="${BASH_REMATCH[1]}"
    else
      value="${value%%[[:space:]]#*}"
      value="${value#"${value%%[![:space:]]*}"}"; value="${value%"${value##*[![:space:]]}"}"
    fi
    [[ -v "file_values[${key}]" ]] || order+=("${key}")
    file_values["${key}"]="${value}"
  done < "${file}"
  for key in "${order[@]+"${order[@]}"}"; do
    [[ -n "${!key:-}" ]] || export "${key}=${file_values[${key}]}"
  done
}

load_app_env() {
  if [[ "$(detect_mode)" == "prod" ]]; then
    load_env_file "${PROD_ENV_FILE}"
    export ENV_FILE="${PROD_ENV_FILE}"
  else
    load_env_file "${REPO_ROOT}/.env.development"
  fi
  # Same choice as the API (app/core/config.py): ONLINE_DATABASE_URL, when set, wins; then DATABASE_URL, then
  # POSTGRES_URL. Backup, restore, health and deploy act on that same database.
  if [[ -n "${ONLINE_DATABASE_URL:-}" ]]; then export DATABASE_URL="${ONLINE_DATABASE_URL}"
  elif [[ -z "${DATABASE_URL:-}" && -n "${POSTGRES_URL:-}" ]]; then export DATABASE_URL="${POSTGRES_URL}"; fi
}

envtool() { python3 -I "${LIB_DIR}/envtool.py" "$@"; }

# libpq-compatible URL (strip SQLAlchemy driver suffix).
libpq_url() { local url="${1:-${DATABASE_URL:-}}"; echo "${url/postgresql+psycopg:\/\//postgresql://}"; }

db_name_from_url() { local url; url="$(libpq_url "$1")"; url="${url%%\?*}"; echo "${url##*/}"; }

redact_url() { sed -E 's#://[^@/]*@#://***@#' <<<"$1"; }

# PostgreSQL access without secrets in process arguments --------------------------------------------------
# A URL given to psql/pg_dump on the command line is visible to every local user in the process list. These
# helpers split the URL (python, read from stdin) and pass it to the client through PG* environment variables.
PGU_HOST=""; PGU_PORT=""; PGU_USER=""; PGU_PASSWORD=""; PGU_DB=""; PGU_SSLMODE=""
parse_pg_url() {
  local -a parts=()
  mapfile -d '' -t parts < <(envtool parse-url <<<"$1") || true
  ((${#parts[@]} == 6)) || die "The database URL $(redact_url "$1") cannot be parsed"
  PGU_HOST="${parts[0]}"; PGU_PORT="${parts[1]}"; PGU_USER="${parts[2]}"
  PGU_PASSWORD="${parts[3]}"; PGU_DB="${parts[4]}"; PGU_SSLMODE="${parts[5]}"
}

# with_pg URL CMD ARGS... — run CMD with the connection in PG* variables (in a subshell; nothing leaks).
with_pg() {
  local url="$1"; shift
  parse_pg_url "$(libpq_url "${url}")"
  (
    unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSSLMODE
    [[ -n "${PGU_HOST}" ]] && export PGHOST="${PGU_HOST}"
    [[ -n "${PGU_PORT}" ]] && export PGPORT="${PGU_PORT}"
    [[ -n "${PGU_USER}" ]] && export PGUSER="${PGU_USER}"
    [[ -n "${PGU_DB}" ]] && export PGDATABASE="${PGU_DB}"
    [[ -n "${PGU_SSLMODE}" ]] && export PGSSLMODE="${PGU_SSLMODE}"
    if [[ -n "${PGU_PASSWORD}" ]]; then export PGPASSWORD="${PGU_PASSWORD}"; fi
    export PGAPPNAME="${PGAPPNAME:-aiclub-scripts}" PGCONNECT_TIMEOUT="${PGCONNECT_TIMEOUT:-10}"
    "$@"
  )
}
app_psql() { with_pg "${DATABASE_URL:?DATABASE_URL is not configured}" psql -X -v ON_ERROR_STOP=1 "$@"; }

# psql as the PostgreSQL superuser over the local socket of the cluster on PORT (never an implicit 5432).
pg_super() {
  local port="$1"; shift
  [[ "${port}" =~ ^[0-9]+$ ]] || die "pg_super: a PostgreSQL port is required"
  sudo -u postgres -- psql -X -v ON_ERROR_STOP=1 -h "${PG_SOCKET_DIR}" -p "${port}" "$@"
}

# Revisions the release's migrations know (alembic/versions/*.py: revision = "...").
known_revisions() {
  local dir="${1:-${REPO_ROOT}/backend/alembic/versions}"
  grep -hE '^revision[[:space:]]*=' "${dir}"/*.py 2>/dev/null | sed -E 's/^revision[[:space:]]*=[[:space:]]*["'\'']([^"'\'']+)["'\''].*/\1/' | sort -u
}
head_revision() {
  local dir="${1:-${REPO_ROOT}/backend/alembic/versions}" revs downs
  revs="$(known_revisions "${dir}")"
  downs="$(grep -hE '^down_revision[[:space:]]*=' "${dir}"/*.py | sed -E 's/^down_revision[[:space:]]*=[[:space:]]*["'\'']?([^"'\'']*)["'\'']?.*/\1/' | sort -u)"
  comm -23 <(echo "${revs}") <(echo "${downs}")
}

# validate_db_target URL VERSIONS_DIR [allow-empty]
# Refuses (exits) unless the URL and the live connection are exactly the expected database:
#   EXPECTED_DATABASE_HOST / _PORT / _NAME / _USER (from the env file or the command line),
#   a real "public" schema, and either an Alembic revision that the release knows or (allow-empty) no tables.
# Sets DB_TARGET_REVISION and DB_TARGET_TABLES. Prints only the redacted target.
DB_TARGET_REVISION=""; DB_TARGET_TABLES=0
validate_db_target() {
  local url="$1" versions="$2" allow_empty="${3:-}" problems=() host port
  for var in EXPECTED_DATABASE_HOST EXPECTED_DATABASE_PORT EXPECTED_DATABASE_NAME EXPECTED_DATABASE_USER; do
    [[ -n "${!var:-}" ]] || problems+=("${var} is not set (setup.sh/migrate-env.sh writes it; it pins the intended database)")
  done
  ((${#problems[@]} == 0)) || { printf '  - %s\n' "${problems[@]}" >&2; die "Database target is not pinned; refusing to continue"; }
  parse_pg_url "$(libpq_url "${url}")"
  host="${PGU_HOST}"; [[ "${host}" == "localhost" ]] && host="127.0.0.1"
  port="${PGU_PORT:-5432}"
  [[ -n "${PGU_PORT}" ]] || problems+=("DATABASE_URL has no port, so 5432 would be used")
  [[ "${host}" == "${EXPECTED_DATABASE_HOST}" ]] || problems+=("host ${host:-<socket>} is not the expected ${EXPECTED_DATABASE_HOST}")
  [[ "${port}" == "${EXPECTED_DATABASE_PORT}" ]] || problems+=("port ${port} is not the expected ${EXPECTED_DATABASE_PORT}")
  [[ "${PGU_DB}" == "${EXPECTED_DATABASE_NAME}" ]] || problems+=("database ${PGU_DB} is not the expected ${EXPECTED_DATABASE_NAME}")
  [[ "${PGU_USER}" == "${EXPECTED_DATABASE_USER}" ]] || problems+=("role ${PGU_USER} is not the expected ${EXPECTED_DATABASE_USER}")
  if ((${#problems[@]})); then printf '  - %s\n' "${problems[@]}" >&2; die "DATABASE_URL does not match the pinned database target; nothing was changed"; fi
  local live
  live="$(with_pg "${url}" psql -X -v ON_ERROR_STOP=1 -AtqF '|' -c "SELECT current_database(), current_user, current_setting('port'),
      (SELECT count(*) FROM pg_namespace WHERE nspname = 'public'),
      CASE WHEN has_schema_privilege('public', 'USAGE') AND has_schema_privilege('public', 'CREATE') THEN 1 ELSE 0 END,
      (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'),
      (to_regclass('public.alembic_version') IS NOT NULL)::int" 2>&1)" \
    || die "Cannot connect to $(redact_url "${url}"): ${live}"
  local db user live_port has_public can_use tables has_alembic
  IFS='|' read -r db user live_port has_public can_use tables has_alembic <<<"${live}"
  [[ "${db}" == "${EXPECTED_DATABASE_NAME}" ]] || problems+=("connected to database ${db}, expected ${EXPECTED_DATABASE_NAME}")
  [[ "${user}" == "${EXPECTED_DATABASE_USER}" ]] || problems+=("connected as ${user}, expected ${EXPECTED_DATABASE_USER}")
  [[ "${live_port}" == "${EXPECTED_DATABASE_PORT}" ]] || problems+=("the server reports port ${live_port}, expected ${EXPECTED_DATABASE_PORT}")
  [[ "${has_public}" == "1" ]] || problems+=("schema public does not exist")
  [[ "${can_use}" == "1" ]] || problems+=("${user} cannot use and create in schema public")
  DB_TARGET_TABLES="${tables:-0}"; DB_TARGET_REVISION=""
  if [[ "${has_alembic}" == "1" ]]; then
    DB_TARGET_REVISION="$(with_pg "${url}" psql -X -Atqc "SELECT string_agg(version_num, ',') FROM public.alembic_version")"
    if [[ -z "${DB_TARGET_REVISION}" ]]; then problems+=("alembic_version is empty")
    elif [[ "${DB_TARGET_REVISION}" == *,* ]]; then problems+=("alembic_version has several heads (${DB_TARGET_REVISION})")
    elif ! known_revisions "${versions}" | grep -qxF "${DB_TARGET_REVISION}"; then
      problems+=("revision ${DB_TARGET_REVISION} is unknown to this release (database newer than the code, or another application's database)")
    fi
  elif ((DB_TARGET_TABLES > 0)); then
    problems+=("${DB_TARGET_TABLES} tables but no alembic_version: this is not an AI Club platform database")
  elif [[ "${allow_empty}" != "allow-empty" ]]; then
    problems+=("the database is empty; expected an existing installation")
  fi
  if ((${#problems[@]})); then printf '  - %s\n' "${problems[@]}" >&2; die "Database target check failed; nothing was changed"; fi
  ok "Database target verified: ${user}@${host}:${live_port}/${db} (revision ${DB_TARGET_REVISION:-none}, ${DB_TARGET_TABLES} tables)"
}

# Relative paths in env files are relative to the repository (or release) root.
abs_path() { if [[ "$1" == /* ]]; then echo "$1"; else echo "${REPO_ROOT}/${1#./}"; fi; }

backup_dir() {
  if [[ "$(detect_mode)" == "prod" ]]; then abs_path "${BACKUP_DIRECTORY:-${APP_ROOT}/backups}"
  else abs_path "${BACKUP_DIRECTORY:-${HOME}/aiclub-backups}"; fi
}

storage_dir() {
  if [[ -n "${STORAGE_ROOT:-}" ]]; then abs_path "${STORAGE_ROOT}"
  elif [[ "$(detect_mode)" == "prod" ]]; then echo "${APP_ROOT}/storage"
  else echo "${REPO_ROOT}/server/uploads"; fi  # historical development default
}

api_port()  { echo "${API_PORT:-8000}"; }
web_port()  { echo "${VITE_WEB_PORT:-5174}"; }

# The checkout is owned by an ordinary user; git refuses to work in it as root ("dubious ownership") and
# npm install scripts should not run as root. Run such commands as the checkout's owner.
repo_owner() { stat -c %U "${REPO_ROOT}"; }
as_repo_owner() {
  local owner; owner="$(repo_owner)"
  if [[ "${EUID}" -eq 0 && "${owner}" != "root" ]]; then sudo -u "${owner}" -H -- env "PATH=${PATH}" "$@"; else "$@"; fi
}
repo_git() { as_repo_owner git -C "${REPO_ROOT}" "$@"; }

# systemd -------------------------------------------------------------------------------------------------
unit_exists()  { systemctl cat "$1" >/dev/null 2>&1; }
unit_active()  { systemctl is-active --quiet "$1" 2>/dev/null; }
unit_enabled() { systemctl is-enabled --quiet "$1" 2>/dev/null; }
# A retired unit is only ever touched if it really is the Express server.
is_express_unit() { unit_exists "$1" && systemctl cat "$1" 2>/dev/null | grep -Eq '^ExecStart=.*node.*(/opt/ai-club|server/index\.js)'; }

# Snapshots for rollback ----------------------------------------------------------------------------------
# save_path_state MANIFEST PATH — record whether PATH is absent, a symlink (and its target) or a file (copied).
save_path_state() {
  local manifest="$1" path="$2" store
  store="$(dirname "${manifest}")/files"
  mkdir -p "${store}"; chmod 700 "${store}"
  if [[ -L "${path}" ]]; then printf 'link\t%s\t%s\n' "${path}" "$(readlink "${path}")" >>"${manifest}"
  elif [[ -f "${path}" ]]; then
    local copy; copy="${store}/$(printf '%s' "${path}" | sha256sum | cut -c1-16)"
    cp -p "${path}" "${copy}"; printf 'file\t%s\t%s\n' "${path}" "${copy}" >>"${manifest}"
  else printf 'absent\t%s\t-\n' "${path}" >>"${manifest}"; fi
}
# restore_path_states MANIFEST — put every recorded path back exactly as it was (last record first).
restore_path_states() {
  local manifest="$1" kind path data
  [[ -f "${manifest}" ]] || return 0
  while IFS=$'\t' read -r kind path data; do
    case "${kind}" in
      link) rm -f -- "${path}"; ln -s "${data}" "${path}" ;;
      file) rm -f -- "${path}"; cp -p "${data}" "${path}" ;;
      absent) rm -f -- "${path}" ;;
    esac
  done < <(tac "${manifest}")
}

# Ports ---------------------------------------------------------------------------------------------------
# listener_pids PORT — PIDs listening on 127.0.0.1/0.0.0.0:PORT (needs root to see other users' processes).
listener_pids() {
  ss -Hltnp "sport = :$1" 2>/dev/null | grep -oE 'pid=[0-9]+' | cut -d= -f2 | sort -u
}

# Dev process management -----------------------------------------------------
pid_file() { echo "${RUN_DIR}/$1.pid"; }

# Kernel start time of a process (clock ticks since boot); empty if it does not exist.
proc_start_time() {
  local stat
  stat="$(cat "/proc/$1/stat" 2>/dev/null)" || return 0
  stat="${stat##*) }"            # drop "pid (comm) " — comm may contain spaces
  awk '{print $20}' <<<"${stat}"  # field 22 of /proc/PID/stat
}

# A service counts as running only if the recorded PID still exists AND has the start time
# recorded when we launched it, so a stale PID file can never match an unrelated process
# that later reused the PID.
is_running() {
  local file pid recorded
  file="$(pid_file "$1")"
  [[ -f "${file}" ]] || return 1
  IFS=" " read -r pid recorded <"${file}" || true
  [[ "${pid}" =~ ^[0-9]+$ && -n "${recorded:-}" ]] || return 1
  [[ "$(proc_start_time "${pid}")" == "${recorded}" ]]
}

running_pid() { local pid _; IFS=" " read -r pid _ <"$(pid_file "$1")"; echo "${pid}"; }

start_bg() {
  local name="$1"; shift
  mkdir -p "${RUN_DIR}" "${LOG_DIR}"
  if is_running "${name}"; then ok "${name} already running (pid $(running_pid "${name}"))"; return 0; fi
  if [[ "${DRY_RUN}" == "1" ]]; then run "$@"; return 0; fi
  # cd first so only the service itself is backgrounded, fully detached from our stdio.
  (
    cd "${REPO_ROOT}" || exit 1
    setsid "$@" >>"${LOG_DIR}/${name}.log" 2>&1 </dev/null &
    pid=$!
    echo "${pid} $(proc_start_time "${pid}")" >"$(pid_file "${name}")"
  )
  sleep 0.3
  is_running "${name}" || die "${name} exited immediately; see ${LOG_DIR}/${name}.log"
  ok "${name} started (pid $(running_pid "${name}"), log ${LOG_DIR}/${name}.log)"
}

stop_bg() {
  local name="$1" file pid
  file="$(pid_file "${name}")"
  if ! is_running "${name}"; then rm -f "${file}"; return 0; fi
  pid="$(running_pid "${name}")"
  # Our services are started with setsid, so the PID leads its own process group. Signal the
  # group only if that is still true; otherwise signal the single process.
  if [[ "$(ps -o pgid= -p "${pid}" 2>/dev/null | tr -d ' ')" != "${pid}" ]]; then
    run kill -TERM "${pid}" 2>/dev/null || true
    for _ in $(seq 1 50); do kill -0 "${pid}" 2>/dev/null || break; sleep 0.1; done
    rm -f "${file}"; ok "${name} stopped"; return 0
  fi
  run kill -TERM -- "-${pid}" 2>/dev/null || run kill -TERM "${pid}" 2>/dev/null || true
  for _ in $(seq 1 50); do kill -0 "${pid}" 2>/dev/null || break; sleep 0.1; done
  if kill -0 "${pid}" 2>/dev/null; then warn "${name} did not stop; sending SIGKILL"; run kill -KILL -- "-${pid}" 2>/dev/null || true; fi
  rm -f "${file}"
  ok "${name} stopped"
}

wait_http() {
  local url="$1" seconds="${2:-30}"
  for _ in $(seq 1 $((seconds * 4))); do
    curl -fsS -o /dev/null --max-time 2 "${url}" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

parse_common_flags() {
  REMAINING_ARGS=()
  for arg in "$@"; do
    case "${arg}" in
      --dry-run) DRY_RUN=1 ;;
      --yes|-y) ASSUME_YES=1 ;;
      *) REMAINING_ARGS+=("${arg}") ;;
    esac
  done
}
