#!/usr/bin/env bash
# Restore a backup.
#   scripts/restore.sh [--isolated] BACKUP_DIR      (default) restore into a scratch database,
#                                                   compare row counts with the manifest, drop it.
#   scripts/restore.sh --target-primary --i-understand-this-replaces-data BACKUP_DIR
#                                                   replace the application database and media
#                                                   (takes a safety backup first, stops services).
# Options: --keep (keep the scratch database), --dry-run, --yes
#
# The isolated check connects with RESTORE_ADMIN_URL: a least-privilege role (LOGIN CREATEDB, nothing else;
# scripts/setup.sh --create-restore-role) that creates, fills and drops a scratch database named
# aiclub_restore_check_<time>. It never restores over the application database or any existing database.
# --use-postgres-superuser uses the local postgres superuser on the application's port instead (explicit only).
#
# Encrypted backups (db.dump.gpg, media.tar.gz.gpg) need the private key: BACKUP_GPG_SECRET_KEY_FILE
# (exported secret key) and, if it is protected, BACKUP_GPG_PASSPHRASE_FILE. Without the key an
# isolated check verifies checksums and the encrypted packet structure, then exits with status 3
# (restore test blocked) instead of claiming success.
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
mode="isolated"; understood=0; keep=0; src=""; use_super=0
parse_common_flags "$@"; set -- "${REMAINING_ARGS[@]+"${REMAINING_ARGS[@]}"}"
while (($#)); do
  case "$1" in
    --isolated) mode="isolated" ;; --target-primary) mode="primary" ;;
    --i-understand-this-replaces-data) understood=1 ;; --keep) keep=1 ;; --use-postgres-superuser) use_super=1 ;;
    -*) die "Unknown option $1" ;; *) src="$1" ;;
  esac; shift
done
[[ -n "${src}" ]] || die "Specify a backup directory (see $(backup_dir))"
[[ -f "${src}/db.dump" || -f "${src}/db.dump.gpg" ]] || die "${src}/db.dump(.gpg) not found"
load_app_env
require_cmd pg_restore psql sha256sum
log "Verifying checksums"
(cd "${src}" && sha256sum --quiet -c SHA256SUMS) || die "Checksum verification failed for ${src}"
ok "Checksums verified"

# Encrypted backup: decrypt into a private temporary directory that is removed on exit.
dump="${src}/db.dump"; media_archive="${src}/media.tar.gz"; workdir=""
# shellcheck disable=SC2317,SC2329  # invoked by the EXIT trap
remove_workdir() { if [[ -n "${workdir}" ]]; then rm -rf -- "${workdir}"; fi; }
if [[ -f "${src}/db.dump.gpg" ]]; then
  require_cmd gpg
  probe_home="$(mktemp -d)"; chmod 700 "${probe_home}"
  for f in "${src}"/*.gpg; do
    # Without the key gpg exits non-zero after listing the packets; only the listing matters here.
    packets="$(gpg --homedir "${probe_home}" --batch --list-packets "${f}" 2>/dev/null || true)"
    [[ "${packets}" == *":pubkey enc packet:"* ]] || { rm -rf "${probe_home}"; die "$(basename "${f}") is not a valid public-key encrypted file"; }
  done
  rm -rf "${probe_home}"
  ok "Encrypted files are well-formed"
  key="${BACKUP_GPG_SECRET_KEY_FILE:-}"
  if [[ -z "${key}" || ! -r "$(abs_path "${key}")" ]]; then
    warn "BLOCKED: this backup is encrypted and BACKUP_GPG_SECRET_KEY_FILE is not available."
    warn "Integrity verified (checksums, packet structure); the restore test itself was not run."
    exit 3
  fi
  workdir="$(mktemp -d)"; chmod 700 "${workdir}"
  trap remove_workdir EXIT
  mkdir -m 700 "${workdir}/gnupg"
  gpg --homedir "${workdir}/gnupg" --batch --quiet --import "$(abs_path "${key}")" 2>/dev/null || die "Could not import the backup secret key"
  pass_args=()
  if [[ -n "${BACKUP_GPG_PASSPHRASE_FILE:-}" ]]; then pass_args=(--pinentry-mode loopback --passphrase-file "$(abs_path "${BACKUP_GPG_PASSPHRASE_FILE}")"); fi
  for f in "${src}"/*.gpg; do
    out="${workdir}/$(basename "${f%.gpg}")"
    (umask 077; gpg --homedir "${workdir}/gnupg" --batch --quiet --yes "${pass_args[@]+"${pass_args[@]}"}" --output "${out}" --decrypt "${f}") \
      || die "Decryption of $(basename "${f}") failed (wrong key?)"
  done
  dump="${workdir}/db.dump"
  [[ -f "${workdir}/media.tar.gz" ]] && media_archive="${workdir}/media.tar.gz"
  ok "Decrypted into a private temporary directory"
fi

if [[ -n "${RESTORE_ADMIN_URL:-}" ]]; then admin_url="${RESTORE_ADMIN_URL}"
elif [[ "$(detect_mode)" == "prod" ]]; then
  ((use_super)) || die "RESTORE_ADMIN_URL is not configured (scripts/setup.sh --create-restore-role); or pass --use-postgres-superuser"
  admin_url=""
else load_env_file "${RUNTIME_DIR}/pg-test/test.env"; admin_url="${TEST_DATABASE_ADMIN_URL:?Run scripts/test-db.sh init}"; fi
app_port=""; app_db=""
if [[ -n "${DATABASE_URL:-}" ]]; then parse_pg_url "$(libpq_url)"; app_port="${PGU_PORT:-5432}"; app_db="${PGU_DB}"; fi
# Connections go through PG* variables (with_pg): no password in the process list or in dry-run output.
admin_psql() {
  if [[ -n "${admin_url}" ]]; then with_pg "${admin_url}" psql -Xq -v ON_ERROR_STOP=1 "$@"
  else pg_super "${app_port:?DATABASE_URL has no port}" -q "$@"; fi
}
scratch_run() {  # scratch_run DB CMD ARGS... — CMD connected to the scratch database
  local db="$1"; shift
  if [[ -n "${admin_url}" ]]; then
    with_pg "${admin_url}" env PGDATABASE="${db}" "$@"
  else sudo -u postgres -- env PGHOST="${PG_SOCKET_DIR}" PGPORT="${app_port}" PGDATABASE="${db}" "$@"; fi
}
if [[ -n "${admin_url}" ]]; then
  parse_pg_url "$(libpq_url "${admin_url}")"
  admin_target="${PGU_USER}@${PGU_HOST:-socket}:${PGU_PORT:-5432}"
  is_super="$(admin_psql -Atc "SELECT rolsuper FROM pg_roles WHERE rolname = current_user" 2>/dev/null || true)"
  [[ "${is_super}" != "t" ]] || warn "RESTORE_ADMIN_URL logs in as a superuser; a CREATEDB-only role is enough (least privilege)"
else admin_target="postgres@socket:${app_port}"; fi

if [[ "${mode}" == "isolated" ]]; then
  scratch="aiclub_restore_check_$(date +%Y%m%d%H%M%S)_$$"
  [[ "${scratch}" != "${app_db}" ]] || die "Refusing: the scratch name equals the application database"
  log "Isolated restore into scratch database ${scratch} (${admin_target})"
  if [[ "${DRY_RUN}" != "1" ]]; then
    exists="$(admin_psql -Atc "SELECT count(*) FROM pg_database WHERE datname = '${scratch}'")"
    [[ "${exists}" == "0" ]] || die "Refusing: database ${scratch} already exists"
  fi
  run admin_psql -c "CREATE DATABASE ${scratch}"
  # shellcheck disable=SC2317,SC2329  # invoked by the EXIT trap
  cleanup() { ((keep)) || admin_psql -c "DROP DATABASE IF EXISTS ${scratch} WITH (FORCE)" >/dev/null 2>&1 || true; remove_workdir; }
  trap cleanup EXIT
  run scratch_run "${scratch}" pg_restore --no-owner --no-privileges --exit-on-error -d "${scratch}" "${dump}"
  counts() { scratch_run "${scratch}" psql -XAtq -F $'\t' -c "$1"; }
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
  if [[ -f "${media_archive}" ]]; then tar -tzf "${media_archive}" >/dev/null && ok "Media archive readable ($(tar -tzf "${media_archive}" | wc -l) entries)"; fi
  ((keep)) && warn "Scratch database kept: ${scratch}"
  ok "Isolated restore check PASSED for ${src}"
  exit 0
fi

# Primary restore -------------------------------------------------------------
((understood)) || die "Refusing: add --i-understand-this-replaces-data to replace the application database"
[[ -n "${DATABASE_URL:-}" ]] || die "DATABASE_URL is not configured"
url="$(libpq_url)"; db="$(db_name_from_url "${url}")"
if [[ "$(detect_mode)" == "prod" ]]; then
  validate_db_target "${url}" "$( [[ -d "${CURRENT_LINK}/backend" ]] && echo "${CURRENT_LINK}/backend" || echo "${REPO_ROOT}/backend")/alembic/versions"
fi
confirm "Replace database '${db}' and media with ${src}?" || die "Aborted"
here="$(dirname "$0")"
flags=(); [[ "${DRY_RUN}" == "1" ]] && flags+=(--dry-run)
log "Taking a safety backup first"
"${here}/backup.sh" --label pre-restore "${flags[@]+"${flags[@]}"}"
log "Stopping services"
"${here}/stop.sh" "${flags[@]+"${flags[@]}"}"
if [[ "${DRY_RUN}" == "1" ]]; then run pg_restore --clean --if-exists --no-owner --no-privileges --exit-on-error --single-transaction -d "${db}" "${dump}"
else with_pg "${url}" pg_restore --clean --if-exists --no-owner --no-privileges --exit-on-error --single-transaction -d "${db}" "${dump}"; fi
if [[ -f "${media_archive}" ]]; then
  storage="$(storage_dir)"
  [[ -d "${storage}" ]] && run mv "${storage}" "${storage}.pre-restore-$(date +%Y%m%d%H%M%S)"
  run tar -C "$(dirname "${storage}")" -xzf "${media_archive}"
fi
log "Applying migrations to bring the restored schema up to this release"
run uv --directory "$( [[ "$(detect_mode)" == prod ]] && echo "${CURRENT_LINK}/backend" || echo "${REPO_ROOT}/backend")" run alembic upgrade head
"${here}/start.sh" "${flags[@]+"${flags[@]}"}"
ok "Primary restore completed from ${src}"
