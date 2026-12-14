#!/usr/bin/env bash
# Staged redeploy of the LAN preview deployment: the FastAPI backend on 127.0.0.1:8000, the scheduler worker and
# `vite preview` serving frontend/dist on 0.0.0.0:5175 (production systemd/Nginx installs use scripts/deploy.sh).
#
# Usage: scripts/lan-redeploy.sh [--yes] [--env-file PATH] [--skip-build]
#   Without --yes it only checks and prints the plan.
#
# Order, so the live site is never served half-updated and frontend and backend change together:
#   1. Refuse while any assessment attempt is in progress.
#   2. Build the frontend into frontend/.dist-next (never into the live frontend/dist) with the chunk checks.
#   3. If database migrations are pending: take a verified backup (scripts/backup.sh) and apply them.
#   4. Stop only the AI Club backend, worker and preview (identified by their ports and command lines).
#   5. Swap the builds: frontend/dist -> frontend/.dist-prev, frontend/.dist-next -> frontend/dist.
#   6. Start the three processes, then check readiness, the API proxy and that the new build is served. If the
#      frontend check fails, the previous build is put back and the preview restarted.
# Rollback of the frontend alone: stop the preview, move frontend/.dist-prev back to frontend/dist, start it again.
#
# When the LAN systemd units are installed (scripts/lan-systemd-install.sh) the processes are stopped and started
# with systemctl (through the installer's narrow sudoers rule), so systemd stays the only owner of the ports and
# nothing is left running from a terminal. Without the units it starts detached processes as before.
# Nothing here runs at boot: a reboot only starts the already-built, already-migrated code.
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
# shellcheck source=scripts/lib/lan.sh
source "${LIB_DIR}/lan.sh"

yes=0; build=1; env_file="${REPO_ROOT}/.env.development"
while (($#)); do
  case "$1" in
    --yes) yes=1 ;;
    --skip-build) build=0 ;;
    --env-file) env_file="$(abs_path "$2")"; shift ;;
    *) die "Unknown option: $1" ;;
  esac
  shift
done
require_cmd uv npm curl ss
[[ -f "${env_file}" ]] || die "Environment file not found: ${env_file}"
API_PORT="${API_PORT:-8000}"; WEB_PORT="${WEB_PORT:-5175}"
LAN_API_PORT="${API_PORT}"; LAN_WEB_PORT="${WEB_PORT}"; LAN_ENV_FILE="${env_file}"
managed=0
if lan_systemd_installed; then
  managed=1
  if [[ "${EUID}" -ne 0 ]]; then
    for unit in "${LAN_UNITS[@]}"; do
      sudo -n -l systemctl stop "${unit}" >/dev/null 2>&1 ||
        die "Cannot control ${unit} without a password. Re-run: sudo scripts/lan-systemd-install.sh"
    done
  fi
  log "Mode: systemd (${LAN_TARGET})"
else
  log "Mode: detached processes (LAN systemd units not installed)"
fi
logs="${REPO_ROOT}/.local-runtime/logs"; mkdir -p "${logs}"
next="${REPO_ROOT}/frontend/.dist-next"; live="${REPO_ROOT}/frontend/dist"; prev="${REPO_ROOT}/frontend/.dist-prev"

backend_py() { (cd "${REPO_ROOT}/backend" && ENV_FILE="${env_file}" PYTHONPATH=. uv run --quiet python -c "$1"); }

# 1. Active attempts and pending migrations (read-only).
state="$(backend_py '
import re, psycopg
from app.core.config import settings
url = re.sub(r"^postgresql\+\w+://", "postgresql://", settings.database_url)
with psycopg.connect(url) as c:
    active = c.execute("SELECT count(*) FROM assessment_attempts WHERE status = %s", ("in_progress",)).fetchone()[0]
    rev = c.execute("SELECT version_num FROM alembic_version").fetchone()[0]
print(active, rev)')" || die "Could not read the database state"
IFS=" " read -r active current <<<"${state}"
head="$(cd "${REPO_ROOT}/backend" && ENV_FILE="${env_file}" uv run --quiet alembic heads 2>/dev/null | awk '{print $1}')"
log "Database revision ${current}; code head ${head}; attempts in progress: ${active}"
((active == 0)) || die "${active} assessment attempt(s) are in progress. Redeploy after they are submitted."

find_pids() {
  api_pid="$(ss -ltnpH "sport = :${API_PORT}" | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2 || true)"
  web_pid="$(ss -ltnpH "sport = :${WEB_PORT}" | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2 || true)"
  worker_pids=()
  local pid
  for pid in $(pgrep -f 'python3? -m app.workers.run' || true); do
    [[ "$(readlink "/proc/${pid}/cwd")" == "${REPO_ROOT}/backend" ]] && worker_pids+=("${pid}")
  done
}
find_pids
for pid in ${api_pid} ${web_pid}; do
  [[ "$(tr '\0' ' ' <"/proc/${pid}/cmdline")" == *"${REPO_ROOT}"* || "$(readlink "/proc/${pid}/cwd")" == "${REPO_ROOT}"* ]] ||
    die "Process ${pid} on a deployment port does not belong to ${REPO_ROOT}; not touching it."
done
if ((managed)); then
  # Under systemd every process must belong to a LAN unit: a terminal-launched copy would hold the port.
  for pid in ${api_pid} ${web_pid} "${worker_pids[@]}"; do
    [[ -n "${pid}" ]] || continue
    unit="$(lan_pid_unit "${pid}")"
    [[ "${unit}" == ai-club-lan-*.service ]] ||
      die "Process ${pid} is not managed by systemd (${unit:-terminal}). Hand it over: sudo scripts/lan-systemd-install.sh --start"
  done
fi
log "Backend pid: ${api_pid:-none}; preview pid: ${web_pid:-none}; worker pid(s): $(IFS=" "; echo "${worker_pids[*]:-none}")"
if ((!yes)); then
  ok "Checks passed. Re-run with --yes to build, migrate${current:+ (if needed)}, swap and restart."
  exit 0
fi

# 2. Build beside the live files.
if ((build)); then
  log "Building the frontend into ${next}"
  (cd "${REPO_ROOT}/frontend" && BUILD_OUT_DIR="${next}" npm run --silent build) >"${logs}/build.log" 2>&1 ||
    { tail -20 "${logs}/build.log"; die "Frontend build failed; the live site was not touched."; }
  tail -3 "${logs}/build.log"
fi
if [[ ! -f "${next}/index.html" ]] || ! compgen -G "${next}/assets/index-*.js" >/dev/null; then die "No complete build in ${next}"; fi
new_entry="$(grep -o 'assets/index-[A-Za-z0-9_-]*\.js' "${next}/index.html" | head -1)"

# 3. Migrations, after a verified backup.
if [[ "${current}" != "${head}" ]]; then
  log "Migrations pending (${current} -> ${head}): taking a backup first"
  ENV_FILE="${env_file}" "${REPO_ROOT}/scripts/backup.sh" --label "pre-${head}" || die "Backup failed; nothing changed."
fi

# 4. Stop only the AI Club processes.
stop_pid() { local pid="$1"; [[ -n "${pid}" ]] || return 0; kill -TERM "${pid}" 2>/dev/null || return 0
  for _ in $(seq 30); do kill -0 "${pid}" 2>/dev/null || return 0; sleep 1; done; die "Process ${pid} did not stop"; }
log "Stopping the backend, worker and preview"
if ((managed)); then
  for unit in "${LAN_WEB_UNIT}" "${LAN_WORKER_UNIT}" "${LAN_API_UNIT}"; do lan_systemctl stop "${unit}"; done
fi
for pid in "${worker_pids[@]}" ${api_pid} ${web_pid}; do stop_pid "${pid}"; done
find_pids
[[ -z "${api_pid}${web_pid}" && ${#worker_pids[@]} -eq 0 ]] || die "AI Club processes are still running after the stop"

if [[ "${current}" != "${head}" ]]; then
  (cd "${REPO_ROOT}/backend" && ENV_FILE="${env_file}" uv run alembic upgrade head) || die "Migration failed. Restore the backup above (scripts/restore.sh) before restarting."
fi

# 5. Swap the builds (two renames on one filesystem, while the preview is stopped).
rm -rf "${prev}"
[[ -d "${live}" ]] && mv "${live}" "${prev}"
mv "${next}" "${live}"

# 6. Start with the original commands and verify.
# Each process is started in a subshell that execs it (with all output in its log), so no shell lingers behind it.
if ((managed)); then
  web_logs="journalctl -u ${LAN_WEB_UNIT}"
  start_web() { lan_systemctl reset-failed "${LAN_WEB_UNIT}" 2>/dev/null || true; lan_systemctl start "${LAN_WEB_UNIT}"; }
  stop_web() { lan_systemctl stop "${LAN_WEB_UNIT}"; }
  for unit in "${LAN_API_UNIT}" "${LAN_WORKER_UNIT}"; do lan_systemctl reset-failed "${unit}" 2>/dev/null || true; done
  lan_systemctl start "${LAN_API_UNIT}"
  wait_http "http://127.0.0.1:${API_PORT}/api/v1/health/ready" 90 || die "Backend is not ready; see: journalctl -u ${LAN_API_UNIT}"
  lan_systemctl start "${LAN_WORKER_UNIT}"
else
  web_logs="${logs}/frontend.log"
  start_web() {
    (cd "${REPO_ROOT}/frontend" && VITE_API_PORT="${API_PORT}" exec setsid npm run preview -- --host 0.0.0.0 --port "${WEB_PORT}" --strictPort) \
      >"${logs}/frontend.log" 2>&1 </dev/null &
  }
  stop_web() { find_pids; stop_pid "${web_pid}"; }
  (cd "${REPO_ROOT}" && ENV_FILE="${env_file}" exec setsid uv --directory backend run uvicorn app.main:app --host 127.0.0.1 --port "${API_PORT}") \
    >"${logs}/backend.log" 2>&1 </dev/null &
  (cd "${REPO_ROOT}" && APP_ENV=development PORT=3003 ENV_FILE="${env_file}" exec setsid uv --directory backend run python -m app.workers.run) \
    >"${logs}/worker.log" 2>&1 </dev/null &
  wait_http "http://127.0.0.1:${API_PORT}/api/v1/health/ready" 90 || die "Backend is not ready; see ${logs}/backend.log"
fi
start_web
served() { curl -fs "http://127.0.0.1:${WEB_PORT}/" | grep -q "${new_entry}" && curl -fs "http://127.0.0.1:${WEB_PORT}/api/v1/health/ready" | grep -q '"ready"'; }
up=0; for _ in $(seq 30); do if served; then up=1; break; fi; sleep 1; done
if ((!up)); then
  warn "The new frontend did not come up; restoring the previous build"
  stop_web
  rm -rf "${live}"; mv "${prev}" "${live}"; start_web
  die "Frontend rolled back to the previous build; logs: ${web_logs}"
fi
find_pids
ok "Redeployed: backend ${api_pid} (127.0.0.1:${API_PORT}), worker $(IFS=" "; echo "${worker_pids[*]}"), preview ${web_pid} (0.0.0.0:${WEB_PORT}), serving ${new_entry}"
