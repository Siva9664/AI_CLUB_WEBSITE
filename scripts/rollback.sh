#!/usr/bin/env bash
# Switch production back to an earlier release (code only) and restart.
# Usage: scripts/rollback.sh [--to RELEASE_NAME] [--list] [--yes] [--dry-run]
# Database changes are not reverted automatically: if the failed release ran
# migrations, restore its pre-deploy backup with scripts/restore.sh.
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
to=""; list=0
export AICLUB_MODE=prod
parse_common_flags "$@"; set -- "${REMAINING_ARGS[@]+"${REMAINING_ARGS[@]}"}"
while (($#)); do case "$1" in --to) to="$2"; shift ;; --list) list=1 ;; *) die "Unknown option $1" ;; esac; shift; done
[[ -d "${RELEASES_DIR}" ]] || die "No releases directory at ${RELEASES_DIR}"
current="$(basename "$(readlink -f "${CURRENT_LINK}")")"
mapfile -t releases < <(find "${RELEASES_DIR}" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort -r)
if ((list)); then for r in "${releases[@]}"; do [[ "${r}" == "${current}" ]] && echo "* ${r}" || echo "  ${r}"; done; exit 0; fi
if [[ -z "${to}" ]]; then
  for i in "${!releases[@]}"; do [[ "${releases[$i]}" == "${current}" ]] && to="${releases[$((i + 1))]:-}" && break; done
fi
[[ -n "${to}" && -d "${RELEASES_DIR}/${to}" ]] || die "No earlier release to roll back to (current: ${current})"
confirm "Roll back from ${current} to ${to}?" || die "Aborted"
run ln -sfn "${RELEASES_DIR}/${to}" "${APP_ROOT}/current.next"
run mv -Tf "${APP_ROOT}/current.next" "${CURRENT_LINK}"
for unit in "${PROD_UNITS[@]}"; do run sudo systemctl restart "${unit}"; done
[[ "${DRY_RUN}" == "1" ]] && exit 0
"$(dirname "$0")/health.sh" || die "Health check failed after rollback"
ok "Rolled back to ${to}"
warn "If ${current} applied database migrations, consider restoring its pre-deploy backup (scripts/restore.sh)."
