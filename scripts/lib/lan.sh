#!/usr/bin/env bash
# Shared helpers for the LAN deployment scripts (lan-redeploy.sh, lan-service.sh, lan-systemd-install.sh).
# Source after scripts/lib/common.sh.
# shellcheck disable=SC2034

LAN_TARGET="ai-club-lan.target"
LAN_API_UNIT="ai-club-lan-api.service"
LAN_WORKER_UNIT="ai-club-lan-worker.service"
LAN_WEB_UNIT="ai-club-lan-web.service"
LAN_UNITS=("${LAN_API_UNIT}" "${LAN_WORKER_UNIT}" "${LAN_WEB_UNIT}")
LAN_API_PORT="${API_PORT:-8000}"
LAN_WEB_PORT="${WEB_PORT:-5175}"
LAN_ENV_FILE="${LAN_ENV_FILE:-${REPO_ROOT}/.env.development}"
LAN_VENV_PY="${REPO_ROOT}/backend/.venv/bin/python"

# True when the LAN units are installed in systemd (scripts/lan-systemd-install.sh).
lan_systemd_installed() {
  [[ -f "${SYSTEMD_DIR}/${LAN_TARGET}" && -f "${SYSTEMD_DIR}/${LAN_API_UNIT}" ]]
}

# lan_systemctl ARGS... — systemctl as root: directly, or through the narrow sudoers rule the installer adds.
lan_systemctl() {
  if [[ "${EUID}" -eq 0 ]]; then systemctl "$@"; else sudo -n systemctl "$@"; fi
}

# lan_py CODE — run Python with the backend virtualenv and settings (as the repository owner when root).
lan_py() {
  local owner; owner="$(stat -c %U "${REPO_ROOT}")"
  local -a cmd=(env "ENV_FILE=${LAN_ENV_FILE}" PYTHONPATH=. "${LAN_VENV_PY}" -c "$1")
  if [[ "${EUID}" -eq 0 && "${owner}" != "root" ]]; then cmd=(runuser -u "${owner}" -- "${cmd[@]}"); fi
  (cd "${REPO_ROOT}/backend" && "${cmd[@]}")
}

# Prints "<attempts in progress> <alembic revision>" (read-only).
lan_db_state() {
  lan_py '
import re, psycopg
from app.core.config import settings
url = re.sub(r"^postgresql\+\w+://", "postgresql://", settings.database_url)
with psycopg.connect(url, connect_timeout=10) as c:
    active = c.execute("SELECT count(*) FROM assessment_attempts WHERE status = %s", ("in_progress",)).fetchone()[0]
    rev = c.execute("SELECT version_num FROM alembic_version").fetchone()[0]
print(active, rev)'
}

# Dies when an assessment attempt is in progress, unless the first argument is 1 (forced).
lan_guard_attempts() {
  local force="${1:-0}" state active
  state="$(lan_db_state)" || die "Could not read the database state"
  active="${state%% *}"
  if ((active > 0)); then
    ((force)) && { warn "${active} assessment attempt(s) in progress; continuing because --force was given"; return 0; }
    die "${active} assessment attempt(s) are in progress. Wait until they are submitted (or pass --force)."
  fi
  log "No assessment attempts in progress"
}

# Sets lan_api_pid, lan_web_pid and lan_worker_pids to the AI Club processes of this repository.
lan_find_pids() {
  lan_api_pid="$(ss -ltnpH "sport = :${LAN_API_PORT}" | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2 || true)"
  lan_web_pid="$(ss -ltnpH "sport = :${LAN_WEB_PORT}" | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2 || true)"
  lan_worker_pids=()
  local pid
  for pid in $(pgrep -f 'python3? -m app.workers.run' || true); do
    [[ "$(readlink "/proc/${pid}/cwd" 2>/dev/null)" == "${REPO_ROOT}/backend" ]] && lan_worker_pids+=("${pid}")
  done
  return 0
}

# lan_pid_unit PID — the systemd unit a process belongs to ("" if it is not in a system service).
lan_pid_unit() {
  local cg; cg="$(cat "/proc/$1/cgroup" 2>/dev/null || true)"
  [[ "${cg}" == *"/system.slice/"* ]] && basename "${cg}" || true
}

# Wait until the whole LAN stack answers: API readiness directly and through the web proxy.
lan_wait_ready() {
  local seconds="${1:-90}"
  wait_http "http://127.0.0.1:${LAN_API_PORT}/api/v1/health/ready" "${seconds}" || return 1
  local _
  for _ in $(seq "${seconds}"); do
    curl -fs "http://127.0.0.1:${LAN_WEB_PORT}/api/v1/health/ready" | grep -q '"ready"' && return 0
    sleep 1
  done
  return 1
}
