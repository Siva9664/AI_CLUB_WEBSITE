#!/usr/bin/env bash
# Start the platform. Dev: API, scheduler worker, legacy Express and Vite as
# background processes. Prod: the systemd units.
# Usage: scripts/start.sh [--dry-run] [api|worker|legacy|web ...]
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
parse_common_flags "$@"; set -- "${REMAINING_ARGS[@]+"${REMAINING_ARGS[@]}"}"

if [[ "$(detect_mode)" == "prod" ]]; then
  units=("$@"); ((${#units[@]})) || units=("${PROD_UNITS[@]}")
  for unit in "${units[@]}"; do run sudo systemctl start "${unit%.service}.service"; done
  exec "$(dirname "$0")/health.sh"
fi

load_app_env
require_cmd uv node npm curl
services=("$@"); ((${#services[@]})) || services=(legacy api worker web)
api="$(api_port)"; legacy="$(legacy_port)"; web="$(web_port)"

for service in "${services[@]}"; do
  case "${service}" in
    legacy) start_bg legacy env JOBS_OWNER=fastapi PORT="${legacy}" node --env-file=.env.development server/index.js ;;
    api)    start_bg api env LEGACY_API_UPSTREAM="http://127.0.0.1:${legacy}" \
              uv --directory backend run uvicorn app.main:app --host 127.0.0.1 --port "${api}" --reload --reload-dir app ;;
    worker) start_bg worker env JOBS_OWNER=fastapi uv --directory backend run python -m app.workers.run ;;
    web)    start_bg web env VITE_API_ORIGIN="http://127.0.0.1:${api}" npm --prefix frontend run dev -- --port "${web}" ;;
    *) die "Unknown service: ${service}" ;;
  esac
done

[[ "${DRY_RUN}" == "1" ]] && exit 0
if [[ " ${services[*]} " == *" api "* ]]; then
  if wait_http "http://127.0.0.1:${api}/api/v1/health/ready" 40; then ok "API ready on http://127.0.0.1:${api}"; else warn "API not ready yet; see ${LOG_DIR}/api.log"; fi
fi
if [[ " ${services[*]} " == *" web "* ]]; then
  if wait_http "http://127.0.0.1:${web}/" 40; then ok "Website on http://127.0.0.1:${web}"; else warn "Vite not ready yet; see ${LOG_DIR}/web.log"; fi
fi
