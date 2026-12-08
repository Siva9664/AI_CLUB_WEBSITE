#!/usr/bin/env bash
# Production deployment (run on the server from the repository checkout).
# Without --execute --confirm-production this only prints the plan (dry-run).
#
#   scripts/deploy.sh [--ref origin/main]                       # plan only
#   scripts/deploy.sh --ref origin/main --execute --confirm-production
#
# Steps: verify ref is on origin/main → build release artifact → pre-deploy backup →
# unpack release → install locked dependencies → migrate → atomic symlink switch →
# restart → health check → automatic code rollback on failure → prune old releases.
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
ref="origin/main"; execute=0; confirmed=0; keep="${RELEASES_TO_KEEP:-5}"
while (($#)); do
  case "$1" in
    --ref) ref="$2"; shift ;; --execute) execute=1 ;; --confirm-production) confirmed=1 ;;
    --dry-run) ;; *) die "Unknown option $1" ;;
  esac; shift
done
if ((execute == 0 || confirmed == 0)); then
  DRY_RUN=1; warn "DRY RUN — nothing will change. Add --execute --confirm-production to deploy."
fi
export AICLUB_MODE=prod
if [[ ! -f "${PROD_ENV_FILE}" || ! -d "${RELEASES_DIR}" ]]; then
  [[ "${DRY_RUN}" == "1" ]] || die "Production layout not found (${PROD_ENV_FILE}, ${RELEASES_DIR}); run scripts/setup.sh --prod first"
  warn "Production layout not found on this machine; showing the plan only"
fi
require_cmd git uv npm node tar curl
cd "${REPO_ROOT}" || exit 1
run git fetch --quiet origin main
sha="$(git rev-parse "${ref}^{commit}")"
git merge-base --is-ancestor "${sha}" origin/main || die "${ref} (${sha:0:12}) is not on origin/main; only main is deployable"
release="$(date +%Y%m%d-%H%M%S)-${sha:0:12}"
target="${RELEASES_DIR}/${release}"
previous="$(readlink -f "${CURRENT_LINK}" 2>/dev/null || true)"
log "Deploying ${sha:0:12} as ${release} (previous: ${previous:-none})"

if [[ "${DRY_RUN}" == "1" ]]; then
  run scripts/build.sh --ref "${sha}"
else
  artifact="$("$(dirname "$0")/build.sh" --ref "${sha}" | tail -1)"
fi
# A brand-new database (first installation) has no tables and nothing to back up; any other database is
# backed up and the deploy stops if that fails.
tables=1
if [[ "${DRY_RUN}" != "1" ]]; then
  load_app_env
  tables="$(psql "$(libpq_url)" -XAtqc "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")" \
    || die "Cannot reach the database $(redact_url "$(libpq_url)")"
fi
if ((tables == 0)); then
  ok "New empty database $(db_name_from_url "$(libpq_url)"): nothing to back up before the first migration"
else
  run "$(dirname "$0")/backup.sh" --label pre-deploy
fi
run mkdir -p "${target}"
# Files are owned by the deploying administrator (root), not the builder's UID; the service user only reads them.
run tar -xzf "${artifact:-<artifact>}" -C "${target}" --no-same-owner
run chmod 755 "${target}"
run env UV_PROJECT_ENVIRONMENT="${target}/backend/.venv" uv --directory "${target}/backend" sync --locked --no-dev
load_app_env
run env ENV_FILE="${PROD_ENV_FILE}" "${target}/backend/.venv/bin/alembic" -c "${target}/backend/alembic.ini" upgrade head
run ln -sfn "${target}" "${APP_ROOT}/current.next"
run mv -Tf "${APP_ROOT}/current.next" "${CURRENT_LINK}"
# The Express service was retired; stop and disable its unit if an older installation still has it.
for unit in "${RETIRED_UNITS[@]}"; do
  if systemctl list-unit-files "${unit}" >/dev/null 2>&1 && systemctl cat "${unit}" >/dev/null 2>&1; then
    run sudo systemctl disable --now "${unit}"
  fi
done
for unit in "${PROD_UNITS[@]}"; do run sudo systemctl restart "${unit}"; done
if [[ "${DRY_RUN}" == "1" ]]; then ok "Plan complete (dry run)"; exit 0; fi
sleep 2
if ! "$(dirname "$0")/health.sh"; then
  warn "Health check failed — rolling back code to ${previous}"
  [[ -n "${previous}" ]] && "$(dirname "$0")/rollback.sh" --to "$(basename "${previous}")" --yes
  die "Deployment of ${sha:0:12} failed and was rolled back. Database migrations were NOT reverted; see docs/DEPLOYMENT.md."
fi
mapfile -t old < <(find "${RELEASES_DIR}" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort -r | tail -n +"$((keep + 1))")
for dir in "${old[@]}"; do [[ "${RELEASES_DIR}/${dir}" == "$(readlink -f "${CURRENT_LINK}")" ]] || rm -rf -- "${RELEASES_DIR:?}/${dir}"; done
ok "Deployed ${sha:0:12} (${release})"
