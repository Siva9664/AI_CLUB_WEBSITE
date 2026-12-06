#!/usr/bin/env bash
# Restore a backup.
#   scripts/restore.sh [--isolated] BACKUP_DIR      (default) restore into a scratch database,
#                                                   compare row counts with the manifest, drop it.
#   scripts/restore.sh --target-primary --i-understand-this-replaces-data BACKUP_DIR
#                                                   replace the application database and media
#                                                   (takes a safety backup first, stops services).
# Options: --keep (keep the scratch database), --dry-run, --yes
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
mode="isolated"; understood=0; keep=0; src=""
parse_common_flags "$@"; set -- "${REMAINING_ARGS[@]+"${REMAINING_ARGS[@]}"}"
while (($#)); do
  case "$1" in
    --isolated) mode="isolated" ;; --target-primary) mode="primary" ;;
    --i-understand-this-replaces-data) understood=1 ;; --keep) keep=1 ;;
    -*) die "Unknown option $1" ;; *) src="$1" ;;
  esac; shift
done
[[ -n "${src}" ]] || die "Specify a backup directory (see $(backup_dir))"
[[ -f "${src}/db.dump" ]] || die "${src}/db.dump not found"
load_app_env
require_cmd pg_restore psql sha256sum
log "Verifying checksums"
(cd "${src}" && sha256sum --quiet -c SHA256SUMS) || die "Checksum verification failed for ${src}"
ok "Checksums verified"

admin_psql() {
  if [[ -n "${RESTORE_ADMIN_URL:-}" ]]; then psql "${RESTORE_ADMIN_URL}" -Xq "$@"
  elif [[ "$(detect_mode)" == "prod" ]]; then sudo -u postgres psql -Xq "$@"
  else load_env_file "${RUNTIME_DIR}/pg-test/test.env"; psql "${TEST_DATABASE_ADMIN_URL:?Run scripts/test-db.sh init}" -Xq "$@"; fi
}
scratch_url() {
  if [[ -n "${RESTORE_ADMIN_URL:-}" ]]; then echo "${RESTORE_ADMIN_URL%/*}/$1"
  elif [[ "$(detect_mode)" == "prod" ]]; then echo "postgresql:///$1?host=/var/run/postgresql"
  else echo "${TEST_DATABASE_ADMIN_URL%/*}/$1"; fi
}

if [[ "${mode}" == "isolated" ]]; then
  scratch="aiclub_restore_check_$(date +%Y%m%d%H%M%S)"
  log "Isolated restore into scratch database ${scratch}"
  run admin_psql -c "CREATE DATABASE ${scratch}"
  # shellcheck disable=SC2317,SC2329  # invoked by the EXIT trap
  cleanup() { ((keep)) || admin_psql -c "DROP DATABASE IF EXISTS ${scratch} WITH (FORCE)" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  url="$(scratch_url "${scratch}")"
  if [[ "$(detect_mode)" == "prod" && -z "${RESTORE_ADMIN_URL:-}" ]]; then
    run sudo -u postgres pg_restore --no-owner --no-privileges --exit-on-error -d "${scratch}" "${src}/db.dump"
    counts() { sudo -u postgres psql -d "${scratch}" -XAtq -F $'\t' -c "$1"; }
  else
    run pg_restore --no-owner --no-privileges --exit-on-error -d "${url}" "${src}/db.dump"
    counts() { psql "${url}" -XAtq -F $'\t' -c "$1"; }
  fi
  [[ "${DRY_RUN}" == "1" ]] && exit 0
  actual="$(counts "SELECT table_name, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.%I', table_name), false, true, '')))[1]::text FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY 1")"
  if [[ -f "${src}/row-counts.tsv" ]]; then
    if diff <(sort "${src}/row-counts.tsv") <(sort <<<"${actual}") >/dev/null; then
      ok "Row counts match the manifest for $(wc -l <"${src}/row-counts.tsv") tables"
    else
      diff <(sort "${src}/row-counts.tsv") <(sort <<<"${actual}") || true
      die "Restored row counts differ from the backup manifest"
    fi
  fi
  if [[ -f "${src}/media.tar.gz" ]]; then tar -tzf "${src}/media.tar.gz" >/dev/null && ok "Media archive readable ($(tar -tzf "${src}/media.tar.gz" | wc -l) entries)"; fi
  ((keep)) && warn "Scratch database kept: ${scratch}"
  ok "Isolated restore check PASSED for ${src}"
  exit 0
fi

# Primary restore -------------------------------------------------------------
((understood)) || die "Refusing: add --i-understand-this-replaces-data to replace the application database"
[[ -n "${DATABASE_URL:-}" ]] || die "DATABASE_URL is not configured"
url="$(libpq_url)"; db="$(db_name_from_url "${url}")"
confirm "Replace database '${db}' and media with ${src}?" || die "Aborted"
here="$(dirname "$0")"
flags=(); [[ "${DRY_RUN}" == "1" ]] && flags+=(--dry-run)
log "Taking a safety backup first"
"${here}/backup.sh" --label pre-restore "${flags[@]+"${flags[@]}"}"
log "Stopping services"
"${here}/stop.sh" "${flags[@]+"${flags[@]}"}"
run pg_restore --clean --if-exists --no-owner --no-privileges --exit-on-error --single-transaction -d "${url}" "${src}/db.dump"
if [[ -f "${src}/media.tar.gz" ]]; then
  storage="$(storage_dir)"
  [[ -d "${storage}" ]] && run mv "${storage}" "${storage}.pre-restore-$(date +%Y%m%d%H%M%S)"
  run tar -C "$(dirname "${storage}")" -xzf "${src}/media.tar.gz"
fi
log "Applying migrations to bring the restored schema up to this release"
run uv --directory "$( [[ "$(detect_mode)" == prod ]] && echo "${CURRENT_LINK}/backend" || echo "${REPO_ROOT}/backend")" run alembic upgrade head
"${here}/start.sh" "${flags[@]+"${flags[@]}"}"
ok "Primary restore completed from ${src}"
