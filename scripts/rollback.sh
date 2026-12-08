#!/usr/bin/env bash
# Switch production back to an earlier release (code only) and restart.
# Usage: scripts/rollback.sh [--to RELEASE_NAME] [--list] [--yes] [--dry-run]
# Database changes are never reverted automatically: if the failed release ran migrations, the older code runs
# against the newer schema (the API tolerates a newer schema, see the 0014 notes in docs/DEPLOYMENT.md), or the
# operator restores the pre-deploy backup with scripts/restore.sh after an explicit decision.
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
to=""; list=0
export AICLUB_MODE=prod
parse_common_flags "$@"; set -- "${REMAINING_ARGS[@]+"${REMAINING_ARGS[@]}"}"
while (($#)); do case "$1" in --to) to="$2"; shift ;; --list) list=1 ;; *) die "Unknown option $1" ;; esac; shift; done
[[ -d "${RELEASES_DIR}" ]] || die "No releases directory at ${RELEASES_DIR}"
current=""; [[ -L "${CURRENT_LINK}" ]] && current="$(basename "$(readlink -f "${CURRENT_LINK}")")"
mapfile -t releases < <(find "${RELEASES_DIR}" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort -r)
if ((list)); then for r in "${releases[@]+"${releases[@]}"}"; do [[ "${r}" == "${current}" ]] && echo "* ${r}" || echo "  ${r}"; done; exit 0; fi
require_root
[[ -n "${current}" ]] || die "No current release (${CURRENT_LINK}); nothing to roll back from"
if [[ -z "${to}" ]]; then
  for i in "${!releases[@]}"; do [[ "${releases[$i]}" == "${current}" ]] && to="${releases[$((i + 1))]:-}" && break; done
fi
[[ -n "${to}" ]] || die "No earlier release to roll back to (current: ${current}); nothing was changed"
[[ "${to}" =~ ^[A-Za-z0-9._-]+$ && -d "${RELEASES_DIR}/${to}" ]] || die "Release ${to} not found in ${RELEASES_DIR}"
[[ "${to}" != "${current}" ]] || die "${to} is already the current release"
load_app_env
if [[ -n "${DATABASE_URL:-}" && "${DRY_RUN}" != "1" ]]; then
  rev="$(app_psql -Atqc "SELECT version_num FROM alembic_version" 2>/dev/null || true)"
  if [[ -n "${rev}" ]] && ! known_revisions "${RELEASES_DIR}/${to}/backend/alembic/versions" | grep -qxF "${rev}"; then
    warn "The database is at ${rev}, which ${to} does not know: the older code will run against a newer schema."
  fi
fi
confirm "Roll back from ${current} to ${to}?" || die "Aborted"
run ln -sfn "${RELEASES_DIR}/${to}" "${APP_ROOT}/current.next"
run mv -Tf "${APP_ROOT}/current.next" "${CURRENT_LINK}"
restarted=0
for unit in "${PROD_UNITS[@]}"; do
  if unit_active "${unit}" || unit_enabled "${unit}"; then run systemctl restart "${unit}"; restarted=1; fi
done
[[ "${DRY_RUN}" == "1" ]] && exit 0
if ((restarted == 0)); then ok "current → ${to}. The services are not running (before cutover); nothing restarted."; exit 0; fi
sleep 2
"$(dirname "$0")/health.sh" || die "Health check failed after rolling back to ${to}; the site may be down (scripts/status.sh)"
ok "Rolled back to ${to}"
warn "If ${current} applied database migrations, they are still applied (never reverted automatically)."
