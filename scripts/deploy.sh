#!/usr/bin/env bash
# Production deployment (run on the server from the repository checkout).
# Without --execute --confirm-production this only prints the plan (dry-run).
#
#   scripts/deploy.sh [--ref origin/main]                                   # plan only
#   sudo env "PATH=$PATH" scripts/deploy.sh --ref origin/main --expect-sha <40-hex> --execute --confirm-production
#
#   --expect-sha SHA     deploy only if the ref resolves to exactly this commit (the one you verified/tested)
#   --artifact FILE      use a release built earlier by scripts/build.sh (its RELEASE_COMMIT must match)
#   --no-restore-check   skip the isolated restore of the pre-deploy backup (only when RESTORE_ADMIN_URL
#                        cannot be configured; the backup itself is still required)
#   --fresh-database     allow an empty database (first installation); otherwise an empty database is refused
#
# Steps: the commit must be on origin/main → build (as the checkout's owner, never as root) → unpack release →
# verify the database target (host, port, name, role, schema, known revision) → pre-deploy backup and isolated
# restore check (existing database) → install locked dependencies → migrate (upgrade only, never downgrade) →
# atomic symlink switch → if the services are running: restart and health check, with code rollback on failure.
# Before the cutover (services not yet started) the release is staged and the services are left alone.
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
ref="origin/main"; execute=0; confirmed=0; keep="${RELEASES_TO_KEEP:-5}"; expect_sha=""; artifact=""; restore_check=1; fresh=0
while (($#)); do
  case "$1" in
    --ref) ref="$2"; shift ;; --execute) execute=1 ;; --confirm-production) confirmed=1 ;;
    --expect-sha) expect_sha="$2"; shift ;; --artifact) artifact="$2"; shift ;;
    --no-restore-check) restore_check=0 ;; --fresh-database) fresh=1 ;;
    --dry-run) ;; *) die "Unknown option $1" ;;
  esac; shift
done
if ((execute == 0 || confirmed == 0)); then
  DRY_RUN=1; warn "DRY RUN — nothing will change. Add --execute --confirm-production to deploy."
fi
export AICLUB_MODE=prod
here="$(cd "$(dirname "$0")" && pwd)"
if [[ ! -f "${PROD_ENV_FILE}" || ! -d "${RELEASES_DIR}" ]]; then
  [[ "${DRY_RUN}" == "1" ]] || die "Production layout not found (${PROD_ENV_FILE}, ${RELEASES_DIR}); run scripts/setup.sh --prod first"
  warn "Production layout not found on this machine; showing the plan only"
fi
require_root
require_cmd git tar curl sha256sum
cd "${REPO_ROOT}" || exit 1

# 1. Which commit. Only a commit contained in origin/main is deployable.
if [[ "${DRY_RUN}" == "1" ]]; then run git fetch --quiet origin main; else repo_git fetch --quiet origin main; fi
sha="$(repo_git rev-parse --verify "${ref}^{commit}")" || die "Unknown ref ${ref}"
repo_git merge-base --is-ancestor "${sha}" origin/main || die "${ref} (${sha:0:12}) is not on origin/main; only main is deployable"
if [[ -n "${expect_sha}" ]]; then
  [[ "${sha}" == "${expect_sha}"* && ${#expect_sha} -ge 12 ]] || die "${ref} is ${sha}, not the expected ${expect_sha}; nothing was changed"
  ok "Commit ${sha:0:12} matches --expect-sha"
fi
release="$(date +%Y%m%d-%H%M%S)-${sha:0:12}"
target="${RELEASES_DIR}/${release}"
previous="$(readlink -f "${CURRENT_LINK}" 2>/dev/null || true)"
[[ -d "${previous}" ]] || previous=""
previous_name="none"; [[ -z "${previous}" ]] || previous_name="$(basename "${previous}")"
log "Deploying ${sha:0:12} as ${release} (previous: ${previous_name})"

api_running=0; unit_active ai-club-api.service && api_running=1
if [[ "${DRY_RUN}" == "1" ]]; then
  run scripts/build.sh --ref "${sha}"
  run tar -xzf "<artifact>" -C "${target}" --no-same-owner
  log "[dry-run] would verify the database target (EXPECTED_DATABASE_* in ${PROD_ENV_FILE}) and the migration revision"
  log "[dry-run] would back up the database (scripts/backup.sh --label pre-deploy$( ((restore_check)) && echo ' --verify-restore'))"
  run env UV_PROJECT_ENVIRONMENT="${target}/backend/.venv" uv --directory "${target}/backend" sync --locked --no-dev
  run "${target}/backend/.venv/bin/alembic" -c "${target}/backend/alembic.ini" upgrade head
  run ln -sfn "${target}" "${APP_ROOT}/current.next"
  run mv -Tf "${APP_ROOT}/current.next" "${CURRENT_LINK}"
  if ((api_running)); then for unit in "${PROD_UNITS[@]}"; do run systemctl restart "${unit}"; done
  else log "[dry-run] services are not running (cutover pending): the release would be staged, nothing started"; fi
  ok "Plan complete (dry run)"; exit 0
fi

# 2. Build (unprivileged) and verify the artifact belongs to this commit.
if [[ -z "${artifact}" ]]; then
  artifact="$(as_repo_owner "${here}/build.sh" --ref "${sha}" | tee /dev/stderr | tail -1)" || die "Build failed; nothing was changed"
fi
[[ -f "${artifact}" ]] || die "Artifact ${artifact} not found"
if [[ -f "${artifact}.sha256" ]]; then
  (cd "$(dirname "${artifact}")" && sha256sum --quiet -c "$(basename "${artifact}").sha256") || die "Artifact checksum mismatch"
fi
built="$(tar -xzOf "${artifact}" ./RELEASE_COMMIT 2>/dev/null || true)"
[[ "${built}" == "${sha}" ]] || die "Artifact was built from ${built:-an unknown commit}, not ${sha}; nothing was changed"
ok "Release artifact verified for ${sha:0:12}"

# 3. Unpack (owned by root; the service user only reads it).
mkdir -p "${target}"
tar -xzf "${artifact}" -C "${target}" --no-same-owner
chmod 755 "${target}"
# Until the switch, any exit discards the unpacked release: the live site is never left half-changed.
# shellcheck disable=SC2317,SC2329  # invoked by the EXIT trap
discard_release() {
  local status=$?
  if ((status != 0)) && [[ "$(readlink -f "${CURRENT_LINK}" 2>/dev/null)" != "${target}" ]]; then
    rm -rf -- "${target}"; warn "The new release was discarded; the live site is unchanged"
  fi
}
trap discard_release EXIT

# 4. Database target and revision, before anything touches the database.
load_app_env
envtool inspect "${PROD_ENV_FILE}" >/dev/null || { die "${PROD_ENV_FILE} has duplicate or conflicting database settings (scripts/lib/envtool.py inspect)"; }
versions="${target}/backend/alembic/versions"
if ((fresh)); then validate_db_target "${DATABASE_URL}" "${versions}" allow-empty
else validate_db_target "${DATABASE_URL}" "${versions}"; fi
head="$(head_revision "${versions}")"
[[ "$(wc -l <<<"${head}")" == "1" ]] || { die "The release has several migration heads: ${head//$'\n'/ }"; }

# 5. Backup (required for an existing database) and its isolated restore check.
backup_path=""
if ((DB_TARGET_TABLES > 0)); then
  backup_args=(--label pre-deploy)
  if ((restore_check)); then
    [[ -n "${RESTORE_ADMIN_URL:-}" ]] || { die "RESTORE_ADMIN_URL is not configured, so the backup cannot be restore-tested (scripts/setup.sh --create-restore-role), or pass --no-restore-check"; }
    backup_args+=(--verify-restore)
  else
    warn "The pre-deploy backup will NOT be restore-tested (--no-restore-check)"
  fi
  backup_path="$("${here}/backup.sh" "${backup_args[@]}" | tee /dev/stderr | tail -1)" || { die "Pre-deploy backup failed; nothing was changed"; }
  [[ -d "${backup_path}" ]] || { die "Pre-deploy backup did not report its directory; nothing was changed"; }
  ok "Pre-deploy backup: ${backup_path}"
else
  ok "Empty database ${EXPECTED_DATABASE_NAME}: nothing to back up before the first migration"
fi

# 6. Dependencies and migrations (upgrade only).
UV_PROJECT_ENVIRONMENT="${target}/backend/.venv" uv --directory "${target}/backend" sync --locked --no-dev --quiet
if [[ "${DB_TARGET_REVISION}" == "${head}" ]]; then ok "Database already at ${head}; no migration needed"
else
  log "Migrating ${DB_TARGET_REVISION:-empty} → ${head}"
  if ! (cd "${target}/backend" && ENV_FILE="${PROD_ENV_FILE}" .venv/bin/alembic -c alembic.ini upgrade head); then
    die "Migration failed. The live code is unchanged; Alembic runs the upgrade in one transaction on PostgreSQL, so the schema should be unchanged too (check: SELECT version_num FROM alembic_version). Backup: ${backup_path:-none}"
  fi
fi
now="$(app_psql -Atqc "SELECT version_num FROM alembic_version")"
[[ "${now}" == "${head}" ]] || { die "After migrating the database reports ${now}, expected ${head}"; }
# The settings must load for the service user exactly as systemd will start it.
if id -u "${APP_USER}" >/dev/null 2>&1; then
  (cd "${target}/backend" && sudo -u "${APP_USER}" -- env "ENV_FILE=${PROD_ENV_FILE}" .venv/bin/python -c 'from app.core.config import get_settings; get_settings()') \
    || { die "The production settings do not load for ${APP_USER} (see above); the live site is unchanged"; }
fi

# 7. Atomic switch.
ln -sfn "${target}" "${APP_ROOT}/current.next"
mv -Tf "${APP_ROOT}/current.next" "${CURRENT_LINK}"
trap - EXIT
ok "current → ${release}"

prune() {
  mapfile -t old < <(find "${RELEASES_DIR}" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort -r | tail -n +"$((keep + 1))")
  for dir in "${old[@]+"${old[@]}"}"; do
    [[ "${RELEASES_DIR}/${dir}" == "$(readlink -f "${CURRENT_LINK}")" || "${RELEASES_DIR}/${dir}" == "${previous}" ]] || rm -rf -- "${RELEASES_DIR:?}/${dir}"
  done
}

# 8. Services. Before the cutover they are not running: the release is staged and nothing is started.
if ((api_running == 0)); then
  prune
  ok "Release ${release} staged (database at ${head}). The services are not running: go live with scripts/cutover.sh."
  exit 0
fi
for unit in "${PROD_UNITS[@]}"; do systemctl restart "${unit}"; done
sleep 2
if "${here}/health.sh" --api-only; then
  prune
  ok "Deployed ${sha:0:12} (${release})"
  exit 0
fi

# 9. Failure after the switch: put the previous code back, and say exactly what happened.
note="Database migrations were NOT reverted (never automatic). Pre-deploy backup: ${backup_path:-none}."
if [[ -z "${previous}" ]]; then
  for unit in "${PROD_UNITS[@]}"; do systemctl stop "${unit}" || true; done
  die "Deployment of ${sha:0:12} failed its health check. There is no previous release, so nothing was rolled back; the services were stopped. ${note}"
fi
warn "Health check failed — switching the code back to $(basename "${previous}")"
if "${here}/rollback.sh" --to "$(basename "${previous}")" --yes; then
  die "Deployment of ${sha:0:12} failed; the code was rolled back to $(basename "${previous}") and that release passed its health check. ${note}"
fi
die "Deployment of ${sha:0:12} failed AND the rollback to $(basename "${previous}") did not pass its health check. The site may be down: run scripts/status.sh and scripts/rollback.sh --list. ${note}"
