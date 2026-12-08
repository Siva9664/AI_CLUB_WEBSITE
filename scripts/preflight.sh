#!/usr/bin/env bash
# Read-only production preflight. Changes nothing; safe to run at any time (as root for the complete picture).
#
#   sudo env "PATH=$PATH" scripts/preflight.sh --pg-port 5433 --db-name aiclub_assessment_db --db-user ai_club_user \
#        [--env FILE] [--server-name 192.168.76.17 --server-name 10.10.16.197] [--retire-site ai-club]
#
# Reports PASS / WARN / FAIL for: tools, PostgreSQL clusters and the target database (with the credentials of
# --env, default the production env), env-file conflicts and permissions, the connection budget, port 8000 /
# 80 / 443 users, development processes, the retired Express unit, production units and the Nginx sites
# (duplicate default_server, server-name conflicts). Exit status 1 if anything FAILs.
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
trap - ERR
set +e
pg_port=""; db_name=""; db_user=""; env_file=""; names=(); retire=()
while (($#)); do
  case "$1" in
    --pg-port) pg_port="$2"; shift ;; --db-name) db_name="$2"; shift ;; --db-user) db_user="$2"; shift ;;
    --env) env_file="$2"; shift ;; --server-name|--lan-ip) names+=("$2"); shift ;; --retire-site) retire+=("$2"); shift ;;
    *) die "Unknown option $1" ;;
  esac; shift
done
fails=0; warns=0
pass() { ok "PASS  $*"; }
wrn()  { warn "WARN  $*"; warns=$((warns + 1)); }
bad()  { printf '%s✖ FAIL  %s%s\n' "${C_RED}" "$*" "${C_RESET}" >&2; fails=$((fails + 1)); }
# True when an online cluster listens on port $1.
cluster_online() {
  local _ver _name port status _rest
  while IFS=$' \t' read -r _ver _name port status _rest; do
    [[ "${port}" == "$1" && "${status}" == online ]] && return 0
  done < <(pg_lsclusters -h 2>/dev/null)
  return 1
}
# expect LEVEL "passing message" "failing message" CMD... — LEVEL is bad (FAIL) or wrn (WARN).
expect() { local level="$1" yes="$2" no="$3"; shift 3; if "$@"; then pass "${yes}"; else "${level}" "${no}"; fi; }
is_root || wrn "not running as root: some checks are limited (env file, other users' processes, nginx -t)"

log "Tools"
expect bad "Node.js $(node -v 2>/dev/null)" "Node.js >= 22 is required to build" node -e 'process.exit(+process.versions.node.split(".")[0]>=22?0:1)'
expect wrn "uv on PATH" "uv not on PATH (scripts/setup.sh installs it)" command -v uv
for c in psql pg_dump pg_restore nginx curl ss python3; do expect bad "${c}" "${c} missing" command -v "${c}"; done

log "PostgreSQL clusters"
if command -v pg_lsclusters >/dev/null; then
  pg_lsclusters -h 2>/dev/null | while IFS=$' \t' read -r ver name port status _; do log "  ${ver}/${name} port ${port} ${status}"; done
  if [[ -n "${pg_port}" ]]; then
    expect bad "a cluster is online on port ${pg_port}" "no online cluster on port ${pg_port}" \
      cluster_online "${pg_port}"
  fi
fi
[[ -z "${pg_port}" || "${pg_port}" != 5432 ]] || wrn "--pg-port 5432: make sure this is really the platform's cluster"

log "Environment file"
env_file="${env_file:-${PROD_ENV_FILE}}"
if [[ ! -e "${env_file}" ]]; then wrn "${env_file} does not exist (scripts/setup.sh --prod creates it)"
elif [[ ! -r "${env_file}" ]]; then wrn "${env_file} is not readable as $(id -un); run as root"
else
  perms="$(stat -c '%U:%G %a' "${env_file}")"
  if [[ "${perms}" == "root:${APP_USER} 640" || "${perms}" == "root:root 600" ]]; then pass "${env_file} ${perms}"; else wrn "${env_file} is ${perms} (expected root:${APP_USER} 640)"; fi
  report="$(envtool inspect "${env_file}")"; status=$?
  while IFS= read -r line; do printf '    %s\n' "${line}"; done <<<"${report}"
  if ((status == 0)); then pass "no duplicate or conflicting database settings"; else bad "duplicate or conflicting settings in ${env_file} (above)"; fi
  expect wrn "database target pinned (EXPECTED_DATABASE_*)" "no EXPECTED_DATABASE_* pins: this is not yet a migrated FastAPI env (scripts/migrate-env.sh)" \
    grep -q '^EXPECTED_DATABASE_NAME=' "${env_file}"
  if (
    unset DATABASE_URL ONLINE_DATABASE_URL POSTGRES_URL
    load_env_file "${env_file}"
    [[ -n "${ONLINE_DATABASE_URL:-}" ]] && DATABASE_URL="${ONLINE_DATABASE_URL}"
    [[ -n "${DATABASE_URL:-}" ]] || DATABASE_URL="${POSTGRES_URL:-}"
    [[ -n "${DATABASE_URL}" ]] || exit 3
    export EXPECTED_DATABASE_HOST="${EXPECTED_DATABASE_HOST:-127.0.0.1}" EXPECTED_DATABASE_PORT="${pg_port:-${EXPECTED_DATABASE_PORT:-}}" \
      EXPECTED_DATABASE_NAME="${db_name:-${EXPECTED_DATABASE_NAME:-}}" EXPECTED_DATABASE_USER="${db_user:-${EXPECTED_DATABASE_USER:-}}"
    trap 'exit 1' ERR
    validate_db_target "${DATABASE_URL}" "${REPO_ROOT}/backend/alembic/versions"
  ); then pass "database target and revision"; else bad "the database in ${env_file} is not the expected target (above)"; fi
fi

log "Connection budget"
if [[ -r "${env_file}" ]]; then
  stats="$( (unset DATABASE_URL ONLINE_DATABASE_URL POSTGRES_URL; load_env_file "${env_file}"
    [[ -n "${ONLINE_DATABASE_URL:-}" ]] && DATABASE_URL="${ONLINE_DATABASE_URL}"
    app_psql -AtqF '|' -c "SELECT current_setting('max_connections'), current_setting('superuser_reserved_connections'),
      COALESCE(current_setting('reserved_connections', true), '0'),
      (SELECT count(*) FROM pg_stat_activity WHERE backend_type = 'client backend' AND usename IS DISTINCT FROM current_user),
      (SELECT rolconnlimit FROM pg_roles WHERE rolname = current_user),
      (SELECT count(*) FROM pg_stat_activity WHERE usename = current_user)") 2>/dev/null)"
  if [[ -n "${stats}" ]]; then
    IFS='|' read -r maxc sur res others limit mine <<<"${stats}"
    log "  max_connections=${maxc} reserved=${sur}+${res} other roles=${others} this role now=${mine} role limit=${limit}"
    if plan="$(envtool budget --max-connections "${maxc}" --superuser-reserved "${sur}" --reserved "${res}" --other-connections "${others}" --role-limit "${limit}" --cpus "$(nproc)" 2>&1)"; then
      pass "fits: $(tr '\n' ' ' <<<"${plan}")"
    else bad "connection budget: ${plan}"; fi
  else wrn "could not query the connection budget"; fi
fi

log "Ports and processes"
for p in 8000 80 443; do
  mapfile -t pids < <(listener_pids "${p}")
  if [[ -z "$(ss -Hltn "sport = :${p}" 2>/dev/null)" ]]; then log "  port ${p}: free"
  elif ((${#pids[@]} == 0)); then log "  port ${p}: in use (owner not visible without root)"
  else
    for pid in "${pids[@]}"; do log "  port ${p}: pid ${pid} $(ps -o user=,args= -p "${pid}" 2>/dev/null | cut -c1-110)"; done
  fi
done
dev="$(pgrep -af 'uvicorn app\.main:app|app\.workers\.run' 2>/dev/null | grep -v "${APP_ROOT}" | cut -c1-140)"
if [[ -z "${dev}" ]]; then pass "no development API or scheduler"; else wrn "development processes are running (scripts/cutover.sh stops them):"$'\n'"${dev}"; fi

log "systemd"
for unit in "${RETIRED_UNITS[@]}" "${PROD_UNITS[@]}" ai-club.target; do
  unit_exists "${unit}" || { log "  ${unit}: not installed"; continue; }
  kind=""; if is_express_unit "${unit}"; then kind=" (retired Express server)"; fi
  log "  ${unit}: $(systemctl is-active "${unit}" 2>/dev/null) / $(systemctl is-enabled "${unit}" 2>/dev/null)${kind}"
done
if unit_active ai-club-api.service && unit_active ai-club.service; then bad "ai-club-api and the retired ai-club.service are both active"; fi

log "Nginx"
for f in "${NGINX_DIR}"/sites-enabled/*; do [[ -e "${f}" ]] && log "  enabled: $(basename "${f}") -> $(readlink -f "${f}")"; done
site_args=(); for n in "${names[@]+"${names[@]}"}"; do site_args+=(--server-name "${n}"); done
for r in "${retire[@]+"${retire[@]}"}"; do site_args+=(--retire-site "${r}"); done
if ((${#names[@]})) || [[ -r "${env_file}" ]]; then
  expect bad "nginx site check" "nginx site check (above)" env AICLUB_ENV_FILE="${env_file}" "$(dirname "$0")/nginx-site.sh" check --http "${site_args[@]+"${site_args[@]}"}"
fi
if is_root; then expect bad "nginx -t (current configuration)" "nginx -t fails on the current configuration" nginx -t -q; fi

log "Disk"
for d in "${APP_ROOT}" /var/lib/postgresql; do
  [[ -d "${d}" ]] || continue
  use="$(df -P "${d}" | awk 'NR==2 {gsub("%","",$5); print $5}')"
  if ((use < 85)); then pass "${d} ${use}% used"; else wrn "${d} ${use}% used"; fi
done

echo
((fails == 0)) || die "${fails} check(s) FAILED, ${warns} warning(s)"
ok "Preflight passed with ${warns} warning(s). Nothing was changed."
