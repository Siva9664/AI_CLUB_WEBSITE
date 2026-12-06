#!/usr/bin/env bash
# Show service state and health summary.
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
mode="$(detect_mode)"
log "Mode: ${mode}"
if [[ "${mode}" == "prod" ]]; then
  for unit in "${PROD_UNITS[@]}" ai-club-backup.timer nginx.service postgresql.service; do
    printf '  %-28s %s\n' "${unit}" "$(systemctl is-active "${unit}" 2>/dev/null || true)"
  done
  printf '  %-28s %s\n' "release" "$(readlink -f "${CURRENT_LINK}" 2>/dev/null || echo none)"
else
  for service in legacy api worker web; do
    if is_running "${service}"; then state="running (pid $(cat "$(pid_file "${service}")"))"; else state="stopped"; fi
    printf '  %-10s %s\n' "${service}" "${state}"
  done
  if [[ -d "${RUNTIME_DIR}/pg-test/data" ]]; then
    state="$(pg_ctl -D "${RUNTIME_DIR}/pg-test/data" status >/dev/null 2>&1 && echo running || echo stopped)"
    printf '  %-10s %s\n' "test-db" "${state} (127.0.0.1:5434)"
  fi
fi
"$(dirname "$0")/health.sh" --quiet || true
