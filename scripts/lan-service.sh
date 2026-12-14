#!/usr/bin/env bash
# Manage the LAN deployment's systemd services (installed by scripts/lan-systemd-install.sh).
#
# Usage: scripts/lan-service.sh COMMAND [api|worker|web|all] [--force]
#   status            unit states, ports and readiness (default)
#   start             start the services
#   stop | restart    refused while an assessment attempt is in progress, unless --force
#   logs [-f]         journal of the services (scripts/lan-service.sh logs api -f)
#   check             readiness of the API, the web proxy and the LAN addresses
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
# shellcheck source=scripts/lib/lan.sh
source "${LIB_DIR}/lan.sh"

cmd="${1:-status}"; shift || true
which="all"; force=0; follow=()
while (($#)); do
  case "$1" in
    api|worker|web|all) which="$1" ;;
    --force) force=1 ;;
    -f|--follow) follow=(-f) ;;
    *) die "Unknown argument: $1" ;;
  esac
  shift
done
case "${which}" in
  api) units=("${LAN_API_UNIT}") ;;
  worker) units=("${LAN_WORKER_UNIT}") ;;
  web) units=("${LAN_WEB_UNIT}") ;;
  all) units=("${LAN_UNITS[@]}") ;;
esac
lan_systemd_installed || die "LAN units are not installed. Install them: sudo scripts/lan-systemd-install.sh --start"

check() {
  local ok_all=1 ip
  if curl -fs "http://127.0.0.1:${LAN_API_PORT}/api/v1/health/ready" | grep -q '"ready"'; then ok "API ready on 127.0.0.1:${LAN_API_PORT}"
  else warn "API not ready on 127.0.0.1:${LAN_API_PORT}"; ok_all=0; fi
  for ip in lo=127.0.0.1 $(ip -4 -o addr show scope global | awk '$2 !~ /^(docker|br-|veth)/ {split($4,a,"/"); print $2 "=" a[1]}'); do
    local addr="${ip#*=}" dev="${ip%%=*}"
    if curl -fs --max-time 5 "http://${addr}:${LAN_WEB_PORT}/api/v1/health/ready" | grep -q '"ready"' &&
       curl -fs --max-time 5 "http://${addr}:${LAN_WEB_PORT}/" | grep -q '<div id="root"'; then
      ok "Site reachable: http://${addr}:${LAN_WEB_PORT}  (${dev})"
    else warn "Site NOT reachable: http://${addr}:${LAN_WEB_PORT} (${dev})"; ok_all=0; fi
  done
  ((ok_all))
}

case "${cmd}" in
  status)
    systemctl --no-pager --lines=0 status "${LAN_TARGET}" "${units[@]}" | grep -E '^[●○×]|Active:|Main PID:' || true
    printf '%s\n' "enabled at boot: $(systemctl is-enabled "${LAN_TARGET}" 2>/dev/null || echo no)"
    check || true ;;
  check) check ;;
  start)
    for u in "${units[@]}"; do lan_systemctl reset-failed "${u}" 2>/dev/null || true; lan_systemctl start "${u}"; done
    lan_wait_ready 90 && ok "Running" || die "Not ready; see: scripts/lan-service.sh logs" ;;
  stop|restart)
    lan_guard_attempts "${force}"
    for u in "${units[@]}"; do lan_systemctl "${cmd}" "${u}"; done
    if [[ "${cmd}" == restart ]]; then lan_wait_ready 90 && ok "Restarted" || die "Not ready; see: scripts/lan-service.sh logs"; fi ;;
  logs)
    args=(); for u in "${units[@]}"; do args+=(-u "${u}"); done
    journalctl --no-pager -n 200 -o short-iso "${follow[@]}" "${args[@]}" ;;
  *) die "Unknown command: ${cmd} (status|check|start|stop|restart|logs)" ;;
esac
