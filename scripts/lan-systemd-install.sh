#!/usr/bin/env bash
# Install the LAN deployment as systemd services so the site runs whenever the machine is on, with no login:
#   ai-club-lan-api.service     FastAPI on 127.0.0.1:8000
#   ai-club-lan-worker.service  scheduler and news worker
#   ai-club-lan-web.service     vite preview of frontend/dist on 0.0.0.0:5175 (proxies /api to the API)
#   ai-club-lan.target          groups the three; enabled in multi-user.target
# The units run as the owner of this repository with the existing .env.development. They never build, migrate or
# pull at boot. The /srv production units in deploy/systemd/ are not touched.
#
# Usage: sudo scripts/lan-systemd-install.sh [--start] [--force] [--env-file PATH] [--hotspot NAME | --no-hotspot]
#   --start       also take over from terminal-launched copies now (refused while an assessment attempt is in
#                 progress unless --force) and start the services
#   --hotspot     NetworkManager profile to bring up at boot (default: "Hotspot", when it exists and is an AP)
#   --uninstall   disable and remove the LAN units and the sudoers rule (data and files are left alone)
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
# shellcheck source=scripts/lib/lan.sh
source "${LIB_DIR}/lan.sh"

start=0; force=0; hotspot="Hotspot"; uninstall=0
while (($#)); do
  case "$1" in
    --start) start=1 ;;
    --force) force=1 ;;
    --env-file) LAN_ENV_FILE="$(abs_path "$2")"; shift ;;
    --hotspot) hotspot="$2"; shift ;;
    --no-hotspot) hotspot="" ;;
    --uninstall) uninstall=1 ;;
    -h|--help) sed -n '2,17p' "$0"; exit 0 ;;
    *) die "Unknown option: $1" ;;
  esac
  shift
done
[[ "${EUID}" -eq 0 ]] || die "Run as root: sudo $0 $*"
require_cmd systemctl ss curl sed visudo runuser

SUDOERS_FILE="${SYSROOT}/etc/sudoers.d/ai-club-lan"
TEMPLATE_DIR="${REPO_ROOT}/deploy/systemd/lan"
all_units=("${LAN_UNITS[@]}" "${LAN_TARGET}")

if ((uninstall)); then
  systemctl disable --now "${LAN_TARGET}" "${LAN_UNITS[@]}" 2>/dev/null || true
  for unit in "${all_units[@]}"; do rm -f "${SYSTEMD_DIR}/${unit}"; done
  rm -f "${SUDOERS_FILE}"
  systemctl daemon-reload
  ok "LAN units removed. Start the site by hand again if needed (see docs/deployment/LAN_SYSTEMD.md)."
  exit 0
fi

# 1. What the units will run, checked before anything is installed.
service_user="$(stat -c %U "${REPO_ROOT}")"; service_group="$(id -gn "${service_user}")"
[[ "${service_user}" != "root" ]] || die "${REPO_ROOT} is owned by root; the services must run as a normal user."
node_bin="$(command -v node || true)"; [[ -x "${node_bin}" ]] || die "node is not installed"
[[ -f "${LAN_ENV_FILE}" ]] || die "Environment file not found: ${LAN_ENV_FILE}"
runuser -u "${service_user}" -- test -r "${LAN_ENV_FILE}" || die "${service_user} cannot read ${LAN_ENV_FILE}"
[[ -x "${REPO_ROOT}/backend/.venv/bin/uvicorn" ]] || die "Backend virtualenv missing: run 'uv sync' in backend/ first"
[[ -f "${REPO_ROOT}/frontend/node_modules/vite/bin/vite.js" ]] || die "Frontend dependencies missing: run 'npm ci' in frontend/"
[[ -f "${REPO_ROOT}/frontend/dist/index.html" ]] || die "No frontend build in frontend/dist: run scripts/lan-redeploy.sh first"
log "Services will run as ${service_user}:${service_group} from ${REPO_ROOT} with ${LAN_ENV_FILE}"

# 2. Units, rendered from deploy/systemd/lan/.
changed=0
for unit in "${all_units[@]}"; do
  rendered="$(sed -e "s|@REPO_ROOT@|${REPO_ROOT}|g" -e "s|@ENV_FILE@|${LAN_ENV_FILE}|g" \
    -e "s|@SERVICE_USER@|${service_user}|g" -e "s|@SERVICE_GROUP@|${service_group}|g" -e "s|@NODE_BIN@|${node_bin}|g" \
    -e "s|@API_HOST@|127.0.0.1|g" -e "s|@API_PORT@|${LAN_API_PORT}|g" \
    -e "s|@WEB_HOST@|0.0.0.0|g" -e "s|@WEB_PORT@|${LAN_WEB_PORT}|g" "${TEMPLATE_DIR}/${unit}")"
  [[ "${rendered}" != *"@"[A-Z_]*"@"* ]] || die "Unrendered placeholder in ${unit}"
  if [[ "$(cat "${SYSTEMD_DIR}/${unit}" 2>/dev/null || true)" != "${rendered}" ]]; then
    printf '%s\n' "${rendered}" >"${SYSTEMD_DIR}/${unit}"; chmod 0644 "${SYSTEMD_DIR}/${unit}"; changed=1
    log "Installed ${SYSTEMD_DIR}/${unit}"
  fi
done
systemd-analyze verify "${all_units[@]/#/${SYSTEMD_DIR}/}" 2>&1 | grep -v -e '^$' -e 'snap' >&2 || true
systemctl daemon-reload

# 3. Let the repository owner start/stop/restart exactly these units without a password (scripts/lan-redeploy.sh).
systemctl_bin="$(command -v systemctl)"
{
  echo "# Managed by scripts/lan-systemd-install.sh: ${service_user} may start, stop and restart the AI Club LAN units."
  for verb in start stop restart reset-failed; do
    for unit in "${all_units[@]}"; do echo "${service_user} ALL=(root) NOPASSWD: ${systemctl_bin} ${verb} ${unit}"; done
  done
} >"${SUDOERS_FILE}.tmp"
chmod 0440 "${SUDOERS_FILE}.tmp"
visudo -cqf "${SUDOERS_FILE}.tmp" || { rm -f "${SUDOERS_FILE}.tmp"; die "Generated sudoers rule failed validation"; }
mv "${SUDOERS_FILE}.tmp" "${SUDOERS_FILE}"
ok "sudoers rule ${SUDOERS_FILE} installed"

# 4. Boot: PostgreSQL and the LAN target.
systemctl enable postgresql.service >/dev/null 2>&1
systemctl enable "${LAN_UNITS[@]}" "${LAN_TARGET}" 2>&1 | grep -v '^$' || true
ok "Enabled at boot: postgresql.service, ${LAN_TARGET} (${LAN_UNITS[*]})"

# 5. Wi-Fi hotspot: bring the existing access-point profile up at boot, ahead of saved client networks.
if [[ -n "${hotspot}" ]] && command -v nmcli >/dev/null; then
  if [[ "$(nmcli -g 802-11-wireless.mode connection show "${hotspot}" 2>/dev/null || true)" == "ap" ]]; then
    nmcli connection modify "${hotspot}" connection.autoconnect yes connection.autoconnect-priority 100 \
      connection.autoconnect-retries 0
    ok "Hotspot '${hotspot}' starts automatically at boot (priority 100 over saved Wi-Fi client networks)"
  else
    warn "No NetworkManager access-point profile named '${hotspot}'; hotspot autostart not configured"
  fi
fi

# 6. Things that would undo the above.
if systemctl is-enabled ai-club-deploy.timer >/dev/null 2>&1; then
  warn "ai-club-deploy.timer is enabled: it pulls from GitHub automatically. Disable it: systemctl disable --now ai-club-deploy.timer"
fi
if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q '^Status: active'; then
  ufw status | grep -qE "^${LAN_WEB_PORT}(/tcp)?\s+ALLOW" ||
    warn "ufw is active and has no rule for ${LAN_WEB_PORT}/tcp: ufw allow ${LAN_WEB_PORT}/tcp"
fi

# 7. Optional takeover from terminal-launched processes.
if ((!start)); then
  ok "Installed. Start now with: sudo $0 --start   (or reboot)"
  exit 0
fi
lan_guard_attempts "${force}"
lan_find_pids
for pid in ${lan_api_pid} ${lan_web_pid} "${lan_worker_pids[@]}"; do
  [[ -n "${pid}" ]] || continue
  unit="$(lan_pid_unit "${pid}")"
  ours=0; for u in "${all_units[@]}"; do [[ "${unit}" == "${u}" ]] && ours=1; done
  ((ours)) && continue   # already managed by one of the LAN units
  cmd="$(tr '\0' ' ' <"/proc/${pid}/cmdline")"
  [[ "${cmd}" == *"${REPO_ROOT}"* || "$(readlink "/proc/${pid}/cwd")" == "${REPO_ROOT}"* ]] ||
    die "Process ${pid} (${cmd}) holds a deployment port but is not from ${REPO_ROOT}; stop it yourself first."
  log "Stopping terminal-launched process ${pid}: ${cmd}"
  kill -TERM "${pid}" 2>/dev/null || true
  for _ in $(seq 30); do kill -0 "${pid}" 2>/dev/null || break; sleep 1; done
  kill -0 "${pid}" 2>/dev/null && die "Process ${pid} did not stop"
done
for unit in "${LAN_UNITS[@]}"; do systemctl reset-failed "${unit}" 2>/dev/null || true; done
if ((changed)); then systemctl restart "${LAN_TARGET}" "${LAN_UNITS[@]}"; else systemctl start "${LAN_TARGET}"; fi
lan_wait_ready 120 || { systemctl --no-pager status "${LAN_UNITS[@]}" | tail -40; die "The site did not become ready"; }
systemctl --no-pager --lines=0 status "${LAN_UNITS[@]}" | grep -E '●|Active:|Main PID:' || true
ok "LAN site running under systemd: http://127.0.0.1:${LAN_WEB_PORT}"
