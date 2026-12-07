#!/usr/bin/env bash
# Shared helpers for the SIET AI Club management scripts. Source, don't execute.
# shellcheck disable=SC2034

set -Eeuo pipefail
IFS=$'\n\t'

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
RUNTIME_DIR="${REPO_ROOT}/.local-runtime"
RUN_DIR="${RUNTIME_DIR}/run"
LOG_DIR="${RUNTIME_DIR}/logs"

# Production layout (Ubuntu 24.04). Override with environment variables if needed.
APP_ROOT="${AICLUB_APP_ROOT:-/srv/ai-club}"
RELEASES_DIR="${APP_ROOT}/releases"
CURRENT_LINK="${APP_ROOT}/current"
PROD_ENV_FILE="${AICLUB_ENV_FILE:-/etc/ai-club/production.env}"
PROD_UNITS=(ai-club-api.service ai-club-worker.service)
# Unit of the retired Express service; deploy and setup stop and disable it when present.
RETIRED_UNITS=(ai-club-legacy.service)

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

# Mode: "prod" on a server with the /srv layout and production env, else "dev".
detect_mode() {
  if [[ -n "${AICLUB_MODE:-}" ]]; then echo "${AICLUB_MODE}"; return; fi
  if [[ -L "${CURRENT_LINK}" && -f "${PROD_ENV_FILE}" ]]; then echo prod; else echo dev; fi
}

# Load KEY=VALUE lines without executing them (values may contain spaces/specials).
load_env_file() {
  local file="$1" line key value
  [[ -f "${file}" ]] || return 0
  while IFS= read -r line || [[ -n "${line}" ]]; do
    [[ "${line}" =~ ^[[:space:]]*(#|$) ]] && continue
    [[ "${line}" =~ ^[[:space:]]*([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]] || continue
    key="${BASH_REMATCH[1]}"; value="${BASH_REMATCH[2]}"
    value="${value%$'\r'}"
    if [[ "${value}" =~ ^\"(.*)\"$ || "${value}" =~ ^\'(.*)\'$ ]]; then value="${BASH_REMATCH[1]}"; fi
    [[ -n "${!key:-}" ]] || export "${key}=${value}"
  done < "${file}"
}

load_app_env() {
  if [[ "$(detect_mode)" == "prod" ]]; then
    load_env_file "${PROD_ENV_FILE}"
    export ENV_FILE="${PROD_ENV_FILE}"
  else
    load_env_file "${REPO_ROOT}/.env.development"
  fi
  # Same choice as the API (app/core/config.py): a hosted ONLINE_DATABASE_URL, when set, is the database that
  # backup, restore, health and deploy act on.
  if [[ -n "${ONLINE_DATABASE_URL:-}" ]]; then export DATABASE_URL="${ONLINE_DATABASE_URL}"; fi
}

# libpq-compatible URL (strip SQLAlchemy driver suffix).
libpq_url() { local url="${1:-${DATABASE_URL:-}}"; echo "${url/postgresql+psycopg:\/\//postgresql://}"; }

db_name_from_url() { local url; url="$(libpq_url "$1")"; url="${url%%\?*}"; echo "${url##*/}"; }

redact_url() { sed -E 's#://[^@/]*@#://***@#' <<<"$1"; }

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
