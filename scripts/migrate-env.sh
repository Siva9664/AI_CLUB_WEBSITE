#!/usr/bin/env bash
# Write /etc/ai-club/production.env for the FastAPI service, reusing verified settings and credentials.
# Without --approve (or with --dry-run) it only reports: nothing is written.
#
#   sudo scripts/migrate-env.sh --source /etc/ai-club/production.env \
#        --db-host 127.0.0.1 --db-port 5433 --db-name aiclub_assessment_db --db-user ai_club_user \
#        --server-name 192.168.76.17 --server-name 10.10.16.197 --http   [--prefer DATABASE_URL] --approve
#
#   --source FILE      existing env file (the retired Express file, .env.development, or an earlier version of
#                      this file). Its database password is reused; other settings the API understands are kept;
#                      Express-only keys stay in the backup and are listed by name only.
#   --fresh            no source: a new installation whose password comes from AICLUB_NEW_DB_PASSWORD (set by
#                      scripts/setup.sh in the environment, never on the command line)
#   --prefer KEY       which of DATABASE_URL / POSTGRES_URL / ONLINE_DATABASE_URL to trust when they conflict
#   --http | --tls-cert FILE --tls-key FILE      scheme of the site (plain HTTP: private addresses only)
#   --api-workers N --pool-size N --max-overflow N   connection budget (scripts/setup.sh computes them)
#
# Safety: the database named by the result must accept the credentials and pass the target check (host, port,
# name, role, public schema, known migration revision) before anything is written. The original is copied to
# /etc/ai-club/backup/ (root only, 0600) and the new file replaces it atomically (root:aiclub 0640). Secrets
# are never printed, logged or passed as process arguments.
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
parse_common_flags "$@"; set -- "${REMAINING_ARGS[@]+"${REMAINING_ARGS[@]}"}"
source_file=""; fresh=0; prefer=""; approve=0; scheme=""; cert=""; key=""; names=()
db_host=""; db_port=""; db_name=""; db_user=""; workers=""; pool=""; overflow=""; out_file="${PROD_ENV_FILE}"
while (($#)); do
  case "$1" in
    --source) source_file="$2"; shift ;; --fresh) fresh=1 ;; --prefer) prefer="$2"; shift ;; --approve) approve=1 ;;
    --db-host) db_host="$2"; shift ;; --db-port) db_port="$2"; shift ;; --db-name) db_name="$2"; shift ;; --db-user) db_user="$2"; shift ;;
    --server-name|--lan-ip) names+=("$2"); shift ;; --http) scheme=http ;; --tls-cert) cert="$2"; scheme=https; shift ;; --tls-key) key="$2"; shift ;;
    --api-workers) workers="$2"; shift ;; --pool-size) pool="$2"; shift ;; --max-overflow) overflow="$2"; shift ;;
    --out) out_file="$2"; shift ;;
    *) die "Unknown option $1" ;;
  esac; shift
done
require_root
((fresh)) || [[ -n "${source_file}" ]] || source_file="${PROD_ENV_FILE}"
if ((fresh == 0)); then
  [[ -f "${source_file}" ]] || die "Source ${source_file} not found"
  [[ -r "${source_file}" ]] || die "Source ${source_file} is not readable (run as root)"
  # Defaults from a file this script wrote earlier (its EXPECTED_DATABASE_* pins and NGINX_SERVER_NAMES).
  previous_values() { (unset EXPECTED_DATABASE_HOST EXPECTED_DATABASE_PORT EXPECTED_DATABASE_NAME EXPECTED_DATABASE_USER NGINX_SERVER_NAMES ALLOW_INSECURE_HTTP API_WORKERS DB_POOL_SIZE DB_MAX_OVERFLOW NGINX_TLS_CERT NGINX_TLS_KEY
    load_env_file "${source_file}"
    printf '%s\n' "${EXPECTED_DATABASE_HOST:-}" "${EXPECTED_DATABASE_PORT:-}" "${EXPECTED_DATABASE_NAME:-}" "${EXPECTED_DATABASE_USER:-}" \
      "${NGINX_SERVER_NAMES:-}" "${ALLOW_INSECURE_HTTP:-}" "${API_WORKERS:-}" "${DB_POOL_SIZE:-}" "${DB_MAX_OVERFLOW:-}" "${NGINX_TLS_CERT:-}" "${NGINX_TLS_KEY:-}"); }
  mapfile -t prev < <(previous_values)
  db_host="${db_host:-${prev[0]}}"; db_port="${db_port:-${prev[1]}}"; db_name="${db_name:-${prev[2]}}"; db_user="${db_user:-${prev[3]}}"
  if ((${#names[@]} == 0)) && [[ -n "${prev[4]}" ]]; then IFS=' ' read -r -a names <<<"${prev[4]}"; fi
  if [[ -z "${scheme}" ]]; then
    if [[ "${prev[5]}" == "true" ]]; then scheme=http; elif [[ -n "${prev[9]}" ]]; then scheme=https; fi
  fi
  workers="${workers:-${prev[6]}}"; pool="${pool:-${prev[7]}}"; overflow="${overflow:-${prev[8]}}"
  cert="${cert:-${prev[9]}}"; key="${key:-${prev[10]}}"
fi
missing=()
for v in db_host db_port db_name db_user scheme; do [[ -n "${!v}" ]] || missing+=("--${v//_/-}"); done
((${#names[@]})) || missing+=("--server-name")
((${#missing[@]} == 0)) || die "Missing: ${missing[*]} (the database target and site are never guessed)"
[[ "${db_port}" =~ ^[0-9]+$ ]] || die "--db-port must be a number"
[[ "${db_name}" =~ ^[a-z_][a-z0-9_]{0,62}$ && "${db_user}" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || die "Database and role names: lower-case letters, digits and _"

env_dir="$(dirname "${out_file}")"; backup_store="${env_dir}/backup"; stamp="$(date +%Y%m%d-%H%M%S)"

if ((fresh == 0)); then
  log "Inspecting ${source_file} (names and redacted database targets only)"
  envtool inspect "${source_file}" | sed 's/^/  /' || warn "The source has problems (above); --prefer decides which database credentials are reused"
fi

# Render into a private temporary file next to the destination (same file system: the final mv is atomic).
if [[ "${DRY_RUN}" == "1" ]]; then tmp_dir="$(mktemp -d)"; else run install -d -m 750 "${env_dir}"; tmp_dir="$(mktemp -d "${env_dir}/.migrate.XXXXXX")"; fi
chmod 700 "${tmp_dir}"
# shellcheck disable=SC2317,SC2329  # invoked by the EXIT trap
cleanup() { rm -rf -- "${tmp_dir}"; }
trap cleanup EXIT
new="${tmp_dir}/production.env"
render_args=(render --out "${new}" --db-host "${db_host}" --db-port "${db_port}" --db-name "${db_name}" --db-user "${db_user}"
  --scheme "${scheme}" --app-root "${APP_ROOT}")
((fresh)) || render_args+=(--source "${source_file}")
[[ -z "${prefer}" ]] || render_args+=(--prefer "${prefer}")
[[ -z "${workers}" ]] || render_args+=(--api-workers "${workers}")
[[ -z "${pool}" ]] || render_args+=(--pool-size "${pool}")
[[ -z "${overflow}" ]] || render_args+=(--max-overflow "${overflow}")
[[ "${scheme}" != https ]] || render_args+=(--tls-cert "${cert}" --tls-key "${key}")
for n in "${names[@]}"; do render_args+=(--server-name "${n}"); done
envtool "${render_args[@]}" || die "The new environment could not be produced; nothing was changed"

# Verify the result before it replaces anything: credentials work and the target is the intended database.
(
  unset DATABASE_URL ONLINE_DATABASE_URL POSTGRES_URL EXPECTED_DATABASE_HOST EXPECTED_DATABASE_PORT EXPECTED_DATABASE_NAME EXPECTED_DATABASE_USER
  load_env_file "${new}"
  if ((fresh)); then validate_db_target "${DATABASE_URL}" "${REPO_ROOT}/backend/alembic/versions" allow-empty
  else validate_db_target "${DATABASE_URL}" "${REPO_ROOT}/backend/alembic/versions"; fi
) || die "The new environment failed verification; nothing was changed"
envtool inspect "${new}" >/dev/null || die "The new environment still has conflicting database settings"

if [[ -f "${out_file}" ]]; then
  log "Changes to $(basename "${out_file}") (key names only):"
  diff <(sed -nE 's/^([A-Za-z_][A-Za-z0-9_]*)=.*/\1/p' "${out_file}" | sort -u) <(sed -nE 's/^([A-Za-z_][A-Za-z0-9_]*)=.*/\1/p' "${new}" | sort -u) \
    | sed -nE 's/^< /  removed: /p; s/^> /  added:   /p' || true
  # Names of keys whose value changes (awk reads both files; no value is ever printed).
  changed="$(awk 'match($0, /^[A-Za-z_][A-Za-z0-9_]*=/) { k = substr($0, 1, RLENGTH - 1); v = substr($0, RLENGTH + 1)
      if (NR == FNR) { old[k] = v; next } if ((k in old) && old[k] != v) printf "%s ", k }' "${out_file}" "${new}")"
  [[ -z "${changed// /}" ]] || log "  values changed: ${changed}"
  if cmp -s "${out_file}" "${new}"; then ok "${out_file} is already up to date; nothing to do"; exit 0; fi
fi

if [[ "${DRY_RUN}" == "1" || "${approve}" != "1" ]]; then
  warn "Not written (add --approve to replace ${out_file}; the original is kept in ${backup_store}/)"
  exit 0
fi
run install -d -m 700 -o root -g root "${backup_store}"
if [[ -f "${out_file}" ]]; then
  backup="${backup_store}/$(basename "${out_file}").${stamp}.orig"
  cp -p -- "${out_file}" "${backup}"; chown root:root "${backup}"; chmod 600 "${backup}"
  ok "Original saved as ${backup} (root only, 0600)"
fi
if ((fresh == 0)) && [[ "$(readlink -f "${source_file}")" != "$(readlink -f "${out_file}")" ]]; then
  log "Source ${source_file} left unchanged"
fi
if getent group "${APP_USER}" >/dev/null 2>&1 || [[ -n "${SYSROOT}" ]]; then
  chown "root:${APP_USER}" "${new}"; chmod 640 "${new}"; owner="root:${APP_USER} 0640"
else
  # Before scripts/setup.sh has created the service user: root only; setup.sh hands the group to aiclub.
  chmod 600 "${new}"; owner="root:root 0600 until scripts/setup.sh creates ${APP_USER}"
fi
mv -f -- "${new}" "${out_file}"
if getent group "${APP_USER}" >/dev/null 2>&1 || [[ -n "${SYSROOT}" ]]; then chown "root:${APP_USER}" "${env_dir}"; chmod 750 "${env_dir}"; fi
ok "Wrote ${out_file} (${owner})"
