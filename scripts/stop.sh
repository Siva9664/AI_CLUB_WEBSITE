#!/usr/bin/env bash
# Stop the platform (dev background processes or prod systemd units).
# Usage: scripts/stop.sh [--dry-run] [api|worker|legacy|web ...]
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
parse_common_flags "$@"; set -- "${REMAINING_ARGS[@]+"${REMAINING_ARGS[@]}"}"

if [[ "$(detect_mode)" == "prod" ]]; then
  units=("$@"); ((${#units[@]})) || units=("${PROD_UNITS[@]}")
  for unit in "${units[@]}"; do run sudo systemctl stop "${unit%.service}.service"; done
  exit 0
fi
services=("$@"); ((${#services[@]})) || services=(web worker api legacy)
for service in "${services[@]}"; do stop_bg "${service}"; done
