#!/usr/bin/env bash
# Explicit, approved switch from the development processes (and the retired Express service) to production.
#
#   sudo env "PATH=$PATH" scripts/cutover.sh --dry-run                       # the plan; changes nothing
#   sudo env "PATH=$PATH" scripts/cutover.sh --approve [--retire-site ai-club] # go live
#   sudo env "PATH=$PATH" scripts/cutover.sh --rollback --approve            # back to the state before the cutover
#
# Before anything changes: a release is installed, the database target is the pinned one and already at the
# release's migration head, the process on the API port is identified (the development uvicorn of a checkout,
# or the production unit; anything else stops the cutover), and a verified backup is taken.
# Then, in order: stop the development API and scheduler (no duplicate API or scheduler), disable the retired
# Express unit (only if it really runs node /opt/ai-club), enable and start ai-club-api and ai-club-worker,
# wait for readiness and for exactly one scheduler leader, activate the Nginx site (retiring only the named
# old AI Club site; snapshot and automatic restore), and run the full health check.
# Any failure undoes the steps already done, in reverse order, and reports exactly what was restored.
#   --retire-site NAME     sites-enabled entry of the retired AI Club site to disable (default: ai-club)
#   --no-restore-check     back up without the isolated restore test (only without RESTORE_ADMIN_URL)
#   --no-restart-dev       on failure, do not restart the development processes that were stopped
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
parse_common_flags "$@"; set -- "${REMAINING_ARGS[@]+"${REMAINING_ARGS[@]}"}"
approve=0; rollback_mode=0; retire=(); restore_check=1; restart_dev=1
while (($#)); do
  case "$1" in
    --approve) approve=1 ;; --rollback) rollback_mode=1 ;; --retire-site) retire+=("$2"); shift ;;
    --no-restore-check) restore_check=0 ;; --no-restart-dev) restart_dev=0 ;;
    *) die "Unknown option $1" ;;
  esac; shift
done
((${#retire[@]})) || retire=(ai-club)
retire_args=(); for r in "${retire[@]}"; do retire_args+=(--retire-site "${r}"); done
export AICLUB_MODE=prod
here="$(cd "$(dirname "$0")" && pwd)"
require_root
((approve)) || [[ "${DRY_RUN}" == "1" ]] || die "The cutover interrupts the development server and changes the live web server: add --approve (or --dry-run for the plan)"
CUTOVER_DIR="${STATE_DIR}/cutover"
LEADER_LOCK=742918999

[[ -r "${PROD_ENV_FILE}" ]] || die "${PROD_ENV_FILE} not found or not readable; run scripts/setup.sh --prod first"
load_app_env
port="$(api_port)"

# Process classification -----------------------------------------------------------------------------------
in_unit() { grep -q "/$2" "/proc/$1/cgroup" 2>/dev/null; }
parent_of() { awk '{print $4}' <<<"$(sed 's/^.*) //' "/proc/$1/stat" 2>/dev/null)" 2>/dev/null || true; }
classify() {  # classify PID -> prod | dev | other
  local pid="$1" p cmd cwd depth
  in_unit "${pid}" ai-club-api.service && { echo prod; return; }
  in_unit "${pid}" ai-club-worker.service && { echo prod; return; }
  cwd="$(readlink "/proc/${pid}/cwd" 2>/dev/null || true)"
  [[ "${cwd}" != "${APP_ROOT}"* ]] || { echo other; return; }
  # The development API is "uvicorn app.main:app"; with --reload its worker is a multiprocessing child with a
  # generic command line, so the process and up to three of its ancestors are examined.
  p="${pid}"
  for depth in 0 1 2 3; do
    [[ "${p}" =~ ^[0-9]+$ && "${p}" -gt 1 ]] || break
    cmd="$(tr '\0' ' ' <"/proc/${p}/cmdline" 2>/dev/null || true)"
    if [[ "${cmd}" == *"uvicorn app.main:app"* || "${cmd}" == *"app.workers.run"* ]]; then echo dev; return; fi
    p="$(parent_of "${p}")"
  done
  : "${depth}"
  echo other
}
dev_processes() {  # the development API (on the API port) and every development scheduler
  local pid
  { listener_pids "${port}"; pgrep -f 'app\.workers\.run' 2>/dev/null || true; } | sort -u | while read -r pid; do
    [[ -n "${pid}" && "${pid}" != "$$" ]] || continue
    [[ "$(classify "${pid}")" == dev ]] && echo "${pid}"
  done
}
stop_dev() {
  local pids=("$@") pid pgid leader
  for pid in "${pids[@]}"; do
    pgid="$(ps -o pgid= -p "${pid}" 2>/dev/null | tr -d ' ')" || continue
    leader="$(tr '\0' ' ' <"/proc/${pgid}/cmdline" 2>/dev/null || true)"
    # scripts/start.sh starts each development service in its own session (setsid): stop the whole group
    # (the uv wrapper, the uvicorn reloader and its worker) when its leader is ours; else just the process.
    if [[ -n "${pgid}" && ( "${leader}" == *"app.main:app"* || "${leader}" == *"app.workers.run"* ) ]]; then kill -TERM -- "-${pgid}" 2>/dev/null || true
    else kill -TERM "${pid}" 2>/dev/null || true; fi
  done
  for _ in $(seq 1 60); do
    local alive=0
    for pid in "${pids[@]}"; do kill -0 "${pid}" 2>/dev/null && alive=1; done
    ((alive)) || return 0
    sleep 0.25
  done
  return 1
}
leader_count() { app_psql -Atqc "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND granted AND classid = 0 AND objid = ${LEADER_LOCK} AND objsubid = 1 AND database = (SELECT oid FROM pg_database WHERE datname = current_database())"; }

# Rollback -------------------------------------------------------------------------------------------------
undo() {  # undo STATE_DIR — reverse every recorded step; report each outcome truthfully
  local state="$1" failures=0 kind a b
  [[ -f "${state}/steps" ]] || { warn "Nothing recorded in ${state}"; return 0; }
  while IFS=$'\t' read -r kind a b; do
    case "${kind}" in
      nginx) if "${here}/nginx-site.sh" rollback --snapshot "${a}"; then ok "Nginx restored"; else warn "Nginx restore FAILED (${a})"; failures=$((failures + 1)); fi ;;
      started)
        if systemctl disable --now "${a}" >/dev/null 2>&1; then ok "Stopped and disabled ${a}"
        else warn "Could not stop ${a}"; failures=$((failures + 1)); fi ;;
      legacy)  # a = unit, b = "active,enabled" before the cutover
        if [[ "${b}" == *,enabled ]]; then systemctl enable "${a}" >/dev/null 2>&1 || failures=$((failures + 1)); fi
        if [[ "${b}" == active* ]]; then systemctl start "${a}" || { warn "Could not restart ${a}"; failures=$((failures + 1)); }; fi
        ok "${a} restored to its previous state (${b})" ;;
      dev)  # a = user, b = services
        local -a services=(); IFS=' ' read -r -a services <<<"${b}"
        if ((restart_dev)); then
          if sudo -u "${a}" -H -- env "PATH=${PATH}" AICLUB_MODE=dev "${REPO_ROOT}/scripts/start.sh" "${services[@]}" >/dev/null 2>&1; then ok "Development ${b} restarted as ${a}"
          else warn "Development ${b} could not be restarted; run as ${a}: scripts/start.sh ${b}"; failures=$((failures + 1)); fi
        else warn "Development ${b} were stopped and not restarted; run as ${a}: scripts/start.sh ${b}"; fi ;;
    esac
  done < <(tac "${state}/steps")
  return "${failures}"
}

if ((rollback_mode)); then
  last="$(cat "${CUTOVER_DIR}/last" 2>/dev/null || true)"
  [[ -n "${last}" && -d "${last}" ]] || die "No recorded cutover to roll back"
  if [[ "${DRY_RUN}" == "1" ]]; then log "[dry-run] would undo, in reverse order:"; tac "${last}/steps" | sed 's/^/  /'; exit 0; fi
  if undo "${last}"; then ok "Cutover rolled back (${last})"; exit 0; fi
  die "Cutover rollback finished with failures (above); inspect ${last}"
fi

# Preflight (read-only) ------------------------------------------------------------------------------------
log "Preflight"
[[ -L "${CURRENT_LINK}" && -d "$(readlink -f "${CURRENT_LINK}")" ]] || die "No release installed (${CURRENT_LINK}); run scripts/deploy.sh first"
release="$(readlink -f "${CURRENT_LINK}")"
for unit in "${PROD_UNITS[@]}"; do unit_exists "${unit}" || die "${unit} is not installed; run scripts/setup.sh --prod"; done
envtool inspect "${PROD_ENV_FILE}" >/dev/null || die "${PROD_ENV_FILE} has duplicate or conflicting database settings"
validate_db_target "${DATABASE_URL}" "${release}/backend/alembic/versions"
head="$(head_revision "${release}/backend/alembic/versions")"
[[ "${DB_TARGET_REVISION}" == "${head}" ]] || die "The database is at ${DB_TARGET_REVISION:-none}, the release needs ${head}: run scripts/deploy.sh first"
"${here}/nginx-site.sh" check "${retire_args[@]}" || die "The Nginx check failed (above); nothing was changed"

mapfile -t holders < <(listener_pids "${port}")
for pid in "${holders[@]+"${holders[@]}"}"; do
  kind="$(classify "${pid}")"
  [[ "${kind}" != other ]] || die "Port ${port} is used by an unknown process (pid ${pid}: $(tr '\0' ' ' <"/proc/${pid}/cmdline" 2>/dev/null | cut -c1-120)); nothing was changed"
  log "Port ${port}: pid ${pid} (${kind})"
done
mapfile -t dev_pids < <(dev_processes)
dev_user=""; dev_services=()
if ((${#dev_pids[@]})); then
  dev_user="$(ps -o user= -p "${dev_pids[0]}" | tr -d ' ')"
  for pid in "${dev_pids[@]}"; do
    cmd="$(tr '\0' ' ' <"/proc/${pid}/cmdline" 2>/dev/null || true)"
    if [[ "${cmd}" == *app.workers.run* ]]; then dev_services+=(worker); else dev_services+=(api); fi
  done
  mapfile -t dev_services < <(printf '%s\n' "${dev_services[@]}" | sort -u)
  log "Development processes to stop (user ${dev_user}): ${dev_pids[*]} (${dev_services[*]})"
else
  ok "No development API or scheduler running"
fi
legacy_units=()
for unit in "${RETIRED_UNITS[@]}"; do
  if unit_exists "${unit}"; then
    is_express_unit "${unit}" || die "${unit} exists but does not run the Express server; refusing to touch it"
    legacy_units+=("${unit}")
    log "Retired Express unit ${unit}: $(systemctl is-active "${unit}" 2>/dev/null || true), $(systemctl is-enabled "${unit}" 2>/dev/null || true)"
  fi
done

if [[ "${DRY_RUN}" == "1" ]]; then
  log "Plan (dry run, nothing changed):"
  log "  1. backup.sh --label pre-cutover$( ((restore_check)) && echo ' --verify-restore')"
  ((${#dev_pids[@]})) && log "  2. stop development processes ${dev_pids[*]} and wait until port ${port} is free"
  for unit in "${legacy_units[@]+"${legacy_units[@]}"}"; do log "  3. systemctl disable --now ${unit}"; done
  log "  4. systemctl enable --now ai-club.target ${PROD_UNITS[*]}; wait for readiness and one scheduler leader"
  log "  5. nginx-site.sh activate --approve --verify-api$(printf ' --retire-site %s' "${retire[@]}")"
  log "  6. health.sh (API, database, website through Nginx for every server name)"
  exit 0
fi

# Execute ---------------------------------------------------------------------------------------------------
state="${CUTOVER_DIR}/$(date +%Y%m%d-%H%M%S)"
mkdir -p "${state}"; chmod 700 "${STATE_DIR}" "${CUTOVER_DIR}" "${state}"; : >"${state}/steps"
echo "${state}" >"${CUTOVER_DIR}/last"
fail() {
  warn "Cutover failed: $*"
  if undo "${state}"; then die "Cutover failed ($*). Every completed step was undone; the server is back to its previous state."
  else die "Cutover failed ($*) and some steps could not be undone (above). State: ${state}"; fi
}
trap 'fail "unexpected error at line ${LINENO}: ${BASH_COMMAND}"' ERR

log "1/6 Verified backup"
backup_args=(--label pre-cutover)
if ((restore_check)); then
  [[ -n "${RESTORE_ADMIN_URL:-}" ]] || die "RESTORE_ADMIN_URL is not configured (scripts/setup.sh --create-restore-role) or pass --no-restore-check"
  backup_args+=(--verify-restore)
fi
"${here}/backup.sh" "${backup_args[@]}" >"${state}/backup.log" 2>&1 || { tail -20 "${state}/backup.log" >&2; die "Backup failed; nothing was changed"; }
ok "Backup: $(tail -1 "${state}/backup.log")"

if ((${#dev_pids[@]})); then
  log "2/6 Stopping development processes"
  printf 'dev\t%s\t%s\n' "${dev_user}" "$(IFS=' '; echo "${dev_services[*]}")" >>"${state}/steps"
  stop_dev "${dev_pids[@]}" || fail "development processes did not stop"
  # Ours only: the development pid files of this checkout describe processes that no longer exist.
  rm -f "${RUN_DIR}/api.pid" "${RUN_DIR}/worker.pid"
  [[ -z "$(listener_pids "${port}")" ]] || fail "port ${port} is still in use"
  ok "Development API and scheduler stopped; port ${port} is free"
fi

log "3/6 Retired Express service"
for unit in "${legacy_units[@]+"${legacy_units[@]}"}"; do
  before="$(systemctl is-active "${unit}" 2>/dev/null || true),$(systemctl is-enabled "${unit}" 2>/dev/null || true)"
  printf 'legacy\t%s\t%s\n' "${unit}" "${before}" >>"${state}/steps"
  systemctl disable --now "${unit}" >/dev/null 2>&1 || fail "could not disable ${unit}"
  ok "${unit} stopped and disabled (unit file and /opt/ai-club kept)"
done

log "4/6 Production services"
for unit in ai-club.target "${PROD_UNITS[@]}"; do
  printf 'started\t%s\t-\n' "${unit}" >>"${state}/steps"
  systemctl enable "${unit}" >/dev/null 2>&1 || fail "could not enable ${unit}"
done
systemctl start "${PROD_UNITS[@]}" || fail "the production services did not start"
wait_http "http://127.0.0.1:${port}/api/v1/health/ready" 60 || fail "the API did not become ready (journalctl -u ai-club-api)"
leaders=0
for _ in $(seq 1 30); do leaders="$(leader_count || echo 0)"; [[ "${leaders}" == 1 ]] && break; sleep 1; done
[[ "${leaders}" == 1 ]] || fail "expected exactly one scheduler leader, found ${leaders}"
[[ -z "$(dev_processes)" ]] || fail "a development scheduler or API is running again"
ok "API ready on 127.0.0.1:${port}; exactly one scheduler holds the leader lock"

log "5/6 Nginx"
"${here}/nginx-site.sh" activate --approve --verify-api "${retire_args[@]}" || fail "Nginx activation failed (it restored its own snapshot)"
snap="$(cat "${STATE_DIR}/nginx/last-activation")"
printf 'nginx\t%s\t-\n' "${snap}" >>"${state}/steps"

log "6/6 Health"
"${here}/health.sh" || fail "the health check failed"
trap - ERR
ok "Cutover complete. Undo with: sudo scripts/cutover.sh --rollback --approve (state ${state})"
