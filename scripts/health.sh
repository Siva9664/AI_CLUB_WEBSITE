#!/usr/bin/env bash
# Health check: API liveness/readiness, website, database, disk and job freshness.
# Exit status is non-zero when any critical check fails. Usage: scripts/health.sh [--quiet] [--api-only] [--url BASE]
# Production: the website is checked through Nginx with the site's own Host name (NGINX_SERVER_NAMES), so a
# shared server's default site can never answer in its place; it is skipped until the site is enabled.
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
quiet=0; base=""; api_only=0
while (($#)); do case "$1" in --quiet) quiet=1 ;; --api-only) api_only=1 ;; --url) base="$2"; shift ;; esac; shift; done
load_app_env
mode="$(detect_mode)"
if [[ -z "${base}" ]]; then
  if [[ "${mode}" == "prod" ]]; then base="${HEALTH_BASE_URL:-http://127.0.0.1:$(api_port)}"; else base="http://127.0.0.1:$(api_port)"; fi
fi
failures=0
check() {
  local name="$1"; shift
  if "$@" >/dev/null 2>&1; then ((quiet)) || ok "${name}"; else warn "${name}: FAILED"; failures=$((failures + 1)); fi
}
check "API liveness  ${base}/api/v1/health/live" curl -fsS --max-time 5 "${base}/api/v1/health/live"
check "API readiness ${base}/api/v1/health/ready" curl -fsS --max-time 5 "${base}/api/v1/health/ready"
site_check() {
  local name="$1" scheme="$2" port=80 extra=()
  [[ "${scheme}" == https ]] && { port=443; extra=(-k); }  # loopback liveness check, not a trust decision
  curl -fsS --max-time 5 "${extra[@]+"${extra[@]}"}" --resolve "${name}:${port}:127.0.0.1" "${scheme}://${name}/" | grep -q '<div id="root">'
}
if ((api_only)); then :
elif [[ "${mode}" == "prod" ]]; then
  if [[ -n "${SITE_HEALTH_URL:-}" ]]; then check "Website via Nginx ${SITE_HEALTH_URL}" curl -fsS --max-time 5 -o /dev/null "${SITE_HEALTH_URL}"
  elif [[ -L "${NGINX_DIR}/sites-enabled/${SITE_NAME}" && -n "${NGINX_SERVER_NAMES:-}" ]]; then
    scheme=https; [[ "${ALLOW_INSECURE_HTTP:-false}" == "true" ]] && scheme=http
    IFS=' ' read -r -a site_names <<<"${NGINX_SERVER_NAMES}"
    for name in "${site_names[@]}"; do check "Website via Nginx ${scheme}://${name}/" site_check "${name}" "${scheme}"; done
  else
    ((quiet)) || log "Nginx site ${SITE_NAME} not enabled yet (before cutover); website check skipped"
  fi
elif is_running web; then
  check "Website (Vite dev)" curl -fsS --max-time 5 -o /dev/null "http://127.0.0.1:$(web_port)/"
fi
if [[ -n "${DATABASE_URL:-}" ]] && command -v psql >/dev/null; then
  check "Database query" app_psql -Atqc "SELECT 1"
  stale="$(app_psql -Atqc "SELECT string_agg(job_key, ',') FROM (SELECT job_key, max(started_at) FILTER (WHERE status='succeeded') AS last_ok FROM job_runs GROUP BY job_key) j WHERE last_ok < NOW() - INTERVAL '26 hours'" 2>/dev/null || true)"
  if [[ -n "${stale}" ]]; then warn "Jobs without a success in 26h: ${stale}"; elif [[ -z "${stale}" ]] && ((quiet == 0)); then ok "Scheduled jobs fresh"; elif ((quiet == 0)); then warn "Could not check stale jobs - database query failed"; fi
fi
for dir in "$(storage_dir)" "$(backup_dir)"; do
  [[ -d "${dir}" ]] || continue
  use="$(df -P "${dir}" | awk 'NR==2 {gsub("%","",$5); print $5}')"
  if ((use >= 90)); then warn "Disk ${dir} at ${use}%"; failures=$((failures + 1)); elif ((quiet == 0)); then ok "Disk ${dir} at ${use}%"; fi
done
if ((failures)); then die "${failures} health check(s) failed"; fi
((quiet)) || ok "All health checks passed"
