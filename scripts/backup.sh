#!/usr/bin/env bash
# Consistent backup of the database (pg_dump custom format) and media storage,
# with a manifest of row counts and checksums, then retention pruning.
# Usage: scripts/backup.sh [--label NAME] [--no-media] [--verify-restore] [--dry-run]
#
# Encryption: set BACKUP_GPG_RECIPIENT_FILE to an exported GPG *public* key. The dump and the
# media archive are then encrypted (db.dump.gpg, media.tar.gz.gpg) and the plaintext removed;
# only the holder of the matching private key can restore. BACKUP_ENCRYPTION=required makes
# an unencrypted backup an error (recommended in production).
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
label="manual"; media=1; verify=0
parse_common_flags "$@"; set -- "${REMAINING_ARGS[@]+"${REMAINING_ARGS[@]}"}"
while (($#)); do case "$1" in --label) label="$2"; shift ;; --no-media) media=0 ;; --verify-restore) verify=1 ;; *) die "Unknown option $1" ;; esac; shift; done
[[ "${label}" =~ ^[a-z0-9-]{1,40}$ ]] || die "Label must be lowercase letters, digits or dashes"
load_app_env
require_cmd pg_dump pg_restore psql sha256sum tar flock
[[ -n "${DATABASE_URL:-}" ]] || die "DATABASE_URL is not configured"
recipient="${BACKUP_GPG_RECIPIENT_FILE:-}"
if [[ -n "${recipient}" ]]; then
  require_cmd gpg
  recipient="$(abs_path "${recipient}")"
  [[ -r "${recipient}" ]] || die "BACKUP_GPG_RECIPIENT_FILE ${recipient} is not readable"
elif [[ "${BACKUP_ENCRYPTION:-optional}" == "required" ]]; then
  die "BACKUP_ENCRYPTION=required but BACKUP_GPG_RECIPIENT_FILE is not set"
fi

# encrypt FILE — FILE.gpg for the configured public key, then remove the plaintext.
encrypt() {
  local file="$1" home
  home="$(mktemp -d)"; chmod 700 "${home}"
  gpg --homedir "${home}" --batch --quiet --no-tty --yes --trust-model always \
      --recipient-file "${recipient}" --compress-algo none --output "${file}.gpg" --encrypt "${file}" \
    || { rm -rf "${home}"; die "Encryption of $(basename "${file}") failed"; }
  rm -rf "${home}"
  if command -v shred >/dev/null; then shred -u "${file}"; else rm -f "${file}"; fi
}
url="$(libpq_url)"; db="$(db_name_from_url "${url}")"
parse_pg_url "${url}"; target="${PGU_USER}@${PGU_HOST:-socket}:${PGU_PORT:-5432}/${PGU_DB}"
# In production only the pinned database (EXPECTED_DATABASE_*) is ever backed up by this script.
if [[ "$(detect_mode)" == "prod" && -n "${EXPECTED_DATABASE_NAME:-}" ]]; then
  [[ "${PGU_DB}" == "${EXPECTED_DATABASE_NAME}" && "${PGU_PORT}" == "${EXPECTED_DATABASE_PORT:-}" ]] \
    || die "DATABASE_URL (${target}) is not the pinned database ${EXPECTED_DATABASE_NAME} on port ${EXPECTED_DATABASE_PORT:-?}"
fi
root="$(backup_dir)"; stamp="$(date +%Y%m%d-%H%M%S)"; dest="${root}/aiclub-${stamp}-${label}"
mkdir -p "${root}"; chmod 700 "${root}"
exec 9>"${root}/.backup.lock"; flock -n 9 || die "Another backup is running"

log "Backing up database ${target} → ${dest}"
run mkdir -p "${dest}"
# The connection goes through PG* environment variables (with_pg): the password never appears in the
# process list, and a dry run prints the command without it.
if [[ "${DRY_RUN}" == "1" ]]; then run pg_dump --format=custom --compress=6 --no-owner --no-privileges --file="${dest}/db.dump" "${target}"
else with_pg "${url}" pg_dump --format=custom --compress=6 --no-owner --no-privileges --file="${dest}/db.dump"; fi
if [[ "${DRY_RUN}" != "1" ]]; then
  tables="$(pg_restore --list "${dest}/db.dump" | grep -c 'TABLE DATA' || true)"
  ((tables > 0)) || die "Backup verification failed: dump contains no table data"
  ok "Dump verified (${tables} tables)"
  with_pg "${url}" psql -XAtq -F $'\t' -c "
    SELECT format('%s', table_name), (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.%I', table_name), false, true, '')))[1]::text
    FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1" >"${dest}/row-counts.tsv"
fi
if ((media)); then
  storage="$(storage_dir)"
  if [[ -d "${storage}" ]]; then
    log "Archiving media from ${storage}"
    run tar -C "$(dirname "${storage}")" -czf "${dest}/media.tar.gz" "$(basename "${storage}")"
  else
    warn "Storage directory ${storage} not found; media skipped"
  fi
fi
encrypted=false; fingerprint=""
if [[ -n "${recipient}" ]]; then
  log "Encrypting backup files for $(basename "${recipient}")"
  if [[ "${DRY_RUN}" != "1" ]]; then
    encrypt "${dest}/db.dump"
    [[ -f "${dest}/media.tar.gz" ]] && encrypt "${dest}/media.tar.gz"
    encrypted=true
    fingerprint="$(gpg --batch --quiet --with-colons --show-keys "${recipient}" 2>/dev/null | awk -F: '$1=="fpr"{print $10; exit}')"
    ok "Encrypted (key ${fingerprint: -16})"
  fi
fi
if [[ "${DRY_RUN}" != "1" ]]; then
  (cd "${dest}" && sha256sum ./* >SHA256SUMS)
  alembic="$(with_pg "${url}" psql -XAtqc "SELECT version_num FROM alembic_version" 2>/dev/null || echo none)"
  git_sha="$(git -C "${REPO_ROOT}" rev-parse --short=12 HEAD 2>/dev/null || readlink -f "${CURRENT_LINK}" 2>/dev/null || echo unknown)"
  cat >"${dest}/manifest.json" <<JSON
{"created_at":"$(date -Iseconds)","label":"${label}","database":"${db}","target":"${target}","alembic_version":"${alembic}","code":"${git_sha}","media":$( ((media)) && echo true || echo false ),"encrypted":${encrypted},"encryption_key_fingerprint":"${fingerprint}","host":"$(hostname)"}
JSON
  chmod -R go-rwx "${dest}"
  # Root-run production backups belong to the service user, like the ones the admin page takes.
  if [[ "$(detect_mode)" == "prod" && "${EUID}" -eq 0 ]] && id -u "${APP_USER}" >/dev/null 2>&1; then chown -R "${APP_USER}:${APP_USER}" "${dest}"; fi
  ok "Backup complete: ${dest} ($(du -sh "${dest}" | cut -f1))"
fi
retain="${BACKUP_RETAIN_COUNT:-14}"
mapfile -t old < <(find "${root}" -maxdepth 1 -type d -name 'aiclub-*' -printf '%f\n' | sort -r | tail -n +"$((retain + 1))")
for dir in "${old[@]}"; do [[ "${dir}" == *-pre-deploy* || "${dir}" == *-pre-restore* ]] && continue; run rm -rf -- "${root:?}/${dir}"; log "Pruned ${dir}"; done
if ((verify)) && [[ "${DRY_RUN}" != "1" ]]; then "$(dirname "$0")/restore.sh" --isolated "${dest}"; fi
echo "${dest}"
