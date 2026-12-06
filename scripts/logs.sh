#!/usr/bin/env bash
# Follow logs. Usage: scripts/logs.sh [api|worker|legacy|web|nginx|all] [--no-follow] [-n LINES]
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
target="all"; follow=1; lines=100
while (($#)); do
  case "$1" in
    --no-follow) follow=0 ;;
    -n) lines="$2"; shift ;;
    *) target="$1" ;;
  esac
  shift
done
if [[ "$(detect_mode)" == "prod" ]]; then
  args=(-n "${lines}" --no-pager); ((follow)) && args+=(-f)
  case "${target}" in
    api|worker|legacy) exec sudo journalctl -u "ai-club-${target}.service" "${args[@]}" ;;
    nginx) tail_args=(-n "${lines}"); ((follow)) && tail_args+=(-F)
           exec sudo tail "${tail_args[@]}" /var/log/nginx/ai-club-access.log /var/log/nginx/ai-club-error.log ;;
    all) exec sudo journalctl -u ai-club-api -u ai-club-worker -u ai-club-legacy "${args[@]}" ;;
    *) die "Unknown log target: ${target}" ;;
  esac
fi
files=()
if [[ "${target}" == "all" ]]; then
  for f in "${LOG_DIR}"/*.log; do [[ -e "${f}" ]] && files+=("${f}"); done
else
  files=("${LOG_DIR}/${target}.log")
fi
((${#files[@]})) || die "No logs yet in ${LOG_DIR}"
if ((follow)); then exec tail -n "${lines}" -F "${files[@]}"; else exec tail -n "${lines}" "${files[@]}"; fi
