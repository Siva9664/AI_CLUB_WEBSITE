#!/usr/bin/env bash
# Restart services. Prod uses systemctl restart (API reload is zero-downtime
# only behind Nginx retries; schedule restarts outside examination windows).
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
parse_common_flags "$@"; set -- "${REMAINING_ARGS[@]+"${REMAINING_ARGS[@]}"}"
here="$(dirname "$0")"
flags=(); [[ "${DRY_RUN}" == "1" ]] && flags+=(--dry-run)

if [[ "$(detect_mode)" == "prod" ]]; then
  units=("$@"); ((${#units[@]})) || units=("${PROD_UNITS[@]}")
  for unit in "${units[@]}"; do run sudo systemctl restart "${unit%.service}.service"; done
  [[ "${DRY_RUN}" == "1" ]] || exec "${here}/health.sh"
  exit 0
fi
"${here}/stop.sh" "${flags[@]+"${flags[@]}"}" "$@"
"${here}/start.sh" "${flags[@]+"${flags[@]}"}" "$@"
