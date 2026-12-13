#!/usr/bin/env bash
# Browser end-to-end tests against a disposable stack: a scratch database on the isolated test
# cluster (never the application database), migrated with Alembic, three synthetic accounts with
# random passwords, the FastAPI server and a Vite dev server started here.
#
# Usage: scripts/dev/e2e.sh [--browsers chromium,firefox,webkit] [--keep-db] [--keep-work] [--docker] [--dist] [-- playwright args...]
#   --keep-work (or KEEP_WORK=1) keep the logs (api.log, nginx.log, web.log, build.log) in
#             .local-runtime/e2e-logs/<database>/; they are also kept automatically when the run fails.
#   --docker  run Playwright inside the official Ubuntu 24.04 image (mcr.microsoft.com/playwright:v<version>-noble)
#             with host networking; use it for WebKit on hosts whose system libraries Playwright does not support.
#   --dist    test the production build instead of the Vite dev server: `npm run build` (with the chunk checks),
#             then that build (in the run's work directory, not frontend/dist) served by Nginx 1.24 (Docker) with the production files from deploy/nginx,
#             rendered as scripts/setup.sh renders the HTTP site (same CSP, caching and API proxying).
# TEST_DATABASE_ADMIN_URL may come from the environment (CI); otherwise the local test cluster is used.
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/../lib/common.sh"
browsers="chromium"; keep_db=0; keep_work="${KEEP_WORK:-0}"; docker=0; dist=0; pw_args=()
while (($#)); do
  case "$1" in
    --browsers) browsers="$2"; shift ;;
    --keep-db) keep_db=1 ;;
    --keep-work) keep_work=1 ;;
    --docker) docker=1 ;;
    --dist) dist=1 ;;
    --) shift; pw_args=("$@"); break ;;
    *) die "Unknown option $1" ;;
  esac; shift
done
require_cmd uv npx psql curl openssl
load_env_file "${RUNTIME_DIR}/pg-test/test.env"
[[ -n "${TEST_DATABASE_ADMIN_URL:-}" ]] || die "Run scripts/test-db.sh init first"
[[ "${TEST_DATABASE_ADMIN_URL}" != *":5433/"* ]] || die "Refusing to use the application database port"
if [[ -f "${RUNTIME_DIR}/pg-test/test.env" ]]; then "$(dirname "$0")/../test-db.sh" start >/dev/null; fi

free_port() { python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()'; }
db="aiclub_e2e_$(date +%Y%m%d%H%M%S)"
url="${TEST_DATABASE_ADMIN_URL%/*}/${db}"
api_port="$(free_port)"; web_port="$(free_port)"
work="$(mktemp -d)"; chmod 700 "${work}"
api_pid=""; web_pid=""; nginx_name=""
# shellcheck disable=SC2317,SC2329  # invoked by the EXIT trap
teardown() {
  local code=$?
  if [[ -n "${nginx_name}" ]]; then docker logs "${nginx_name}" >"${work}/nginx.log" 2>&1 || true; docker rm -f "${nginx_name}" >/dev/null 2>&1 || true; fi
  for pid in "${web_pid}" "${api_pid}"; do
    if [[ -n "${pid}" ]]; then kill -TERM -- "-${pid}" 2>/dev/null || true; wait "${pid}" 2>/dev/null || true; fi
  done
  if ((keep_db)); then warn "Kept database ${db}"; else psql "${TEST_DATABASE_ADMIN_URL}" -XAtqc "DROP DATABASE IF EXISTS ${db} WITH (FORCE)" >/dev/null 2>&1 || true; fi
  if ((keep_work)) || ((code)); then
    # Only the logs are kept (synthetic accounts, no passwords); storage and backups go with the work directory.
    local logs="${RUNTIME_DIR}/e2e-logs/${db}"
    mkdir -p "${logs}" && chmod 700 "${logs}" && cp -- "${work}"/*.log "${logs}/" 2>/dev/null && warn "Logs kept in ${logs}"
  fi
  rm -rf -- "${work}"
}
trap teardown EXIT

psql "${TEST_DATABASE_ADMIN_URL}" -XAtqc "CREATE DATABASE ${db}"
SESSION_SECRET="$(openssl rand -hex 32)"
export ONLINE_DATABASE_URL="" DATABASE_URL="${url}" ALEMBIC_DATABASE_URL="${url}" APP_ENV=development ENV_FILE="${work}/none.env" \
       SESSION_SECRET ALLOWED_ORIGINS="http://127.0.0.1:${web_port}" \
       STORAGE_ROOT="${work}/storage" RUN_JOBS=false \
       BACKUP_DIRECTORY="${work}/backups" BACKUP_ENCRYPTION=optional RESTORE_ADMIN_URL="${TEST_DATABASE_ADMIN_URL}"
unset VIRTUAL_ENV
log "Migrating ${db}"
uv --directory "${REPO_ROOT}/backend" run --quiet alembic upgrade head >/dev/null

# Synthetic accounts; passwords exist only in this process environment.
E2E_ADMIN_ID="E2E-ADMIN"; E2E_STUDENT_ID="E2E-STUDENT"; E2E_TEMP_ID="E2E-TEMP"
E2E_ADMIN_PASSWORD="Adm-$(openssl rand -hex 10)"; E2E_STUDENT_PASSWORD="Stu-$(openssl rand -hex 10)"; E2E_TEMP_PASSWORD="Tmp-$(openssl rand -hex 10)"
export E2E_ADMIN_ID E2E_STUDENT_ID E2E_TEMP_ID E2E_ADMIN_PASSWORD E2E_STUDENT_PASSWORD E2E_TEMP_PASSWORD
uv --directory "${REPO_ROOT}/backend" run --quiet python - <<'PY'
import os, uuid
from datetime import UTC, datetime
import psycopg
from app.core.security import hash_node_scrypt

now = datetime.now(UTC)
url = os.environ["DATABASE_URL"]
accounts = [
    (os.environ["E2E_ADMIN_ID"], "e2e-admin@e2e.invalid", "E2E Administrator", os.environ["E2E_ADMIN_PASSWORD"], "admin", "super_admin", '["platform:super-admin"]', False),
    (os.environ["E2E_STUDENT_ID"], "e2e-student@e2e.invalid", "E2E Student", os.environ["E2E_STUDENT_PASSWORD"], "student", "student", "[]", False),
    (os.environ["E2E_TEMP_ID"], "e2e-temp@e2e.invalid", "E2E Temporary", os.environ["E2E_TEMP_PASSWORD"], "student", "student", "[]", True),
]
with psycopg.connect(url) as conn:
    for member, email, name, password, role, role_key, permissions, must_change in accounts:
        user_id = str(uuid.uuid4())
        conn.execute("""INSERT INTO users (id, member_id, email, name, password_hash, role, role_key, status, permissions,
                        must_change_password, created_at, updated_at)
                        VALUES (%s, %s, %s, %s, %s, %s, %s, 'active', %s, %s, %s, %s)""",
                     (user_id, member, email, name, hash_node_scrypt(password), role, role_key, permissions, must_change, now, now))
        if role == "student":
            conn.execute("""INSERT INTO student_profiles (user_id, academic_year, department, batch, section, created_at, updated_at)
                            VALUES (%s, 2, 'AI', '2024-2028', 'A', %s, %s)""", (user_id, now, now))
PY

log "Starting FastAPI on ${api_port}"
(
  cd "${REPO_ROOT}/backend" || exit 1
  exec setsid uv run --quiet uvicorn app.main:app --host 127.0.0.1 --port "${api_port}" --workers 2 --log-level warning --timeout-keep-alive 75 \
    >"${work}/api.log" 2>&1
) &
api_pid=$!
wait_http "http://127.0.0.1:${api_port}/api/v1/health/ready" 60 || { cat "${work}/api.log"; die "API did not start"; }

if ((dist)); then
  require_cmd docker
  # Built into the run's own directory, never frontend/dist: a LAN preview may be serving frontend/dist.
  dist_dir="${work}/dist"
  log "Building the production frontend (npm run build) into ${dist_dir}"
  (cd "${REPO_ROOT}/frontend" && BUILD_OUT_DIR="${dist_dir}" npm run --silent build) >"${work}/build.log" 2>&1 || { cat "${work}/build.log"; die "Frontend build failed"; }
  chmod -R a+rX "${dist_dir}"
  tail -3 "${work}/build.log"
  ngx="${work}/nginx"; mkdir -p "${ngx}/conf.d" "${ngx}/snippets"; chmod 755 "${work}" "${ngx}" "${ngx}/conf.d" "${ngx}/snippets"
  for snippet in ai-club-common.conf ai-club-proxy.conf ai-club-headers-repeat.conf ai-club-campus-networks.conf; do cp "${REPO_ROOT}/deploy/nginx/${snippet}" "${ngx}/snippets/"; done
  sed "s/server 127.0.0.1:8000;/server 127.0.0.1:${api_port};/" "${REPO_ROOT}/deploy/nginx/ai-club-ratelimit.conf" >"${ngx}/conf.d/ai-club-ratelimit.conf"
  sed -e 's/__SERVER_NAMES__/_/' -e "s/listen 80;/listen ${web_port} default_server;/" \
      -e "s/listen \[::\]:80;/listen [::]:${web_port} default_server;/" \
      "${REPO_ROOT}/deploy/nginx/ai-club-http.conf.template" >"${ngx}/conf.d/ai-club.conf"
  chmod 644 "${ngx}"/conf.d/* "${ngx}"/snippets/*
  nginx_name="aiclub-e2e-nginx-$$"
  log "Serving the test build with the production Nginx configuration on ${web_port}"
  docker run -d --rm --name "${nginx_name}" --network host -v "${ngx}/conf.d:/etc/nginx/conf.d:ro" \
    -v "${ngx}/snippets:/etc/nginx/snippets:ro" -v "${dist_dir}:/srv/ai-club/current/frontend/dist:ro" \
    nginx:1.24 >/dev/null
  wait_http "http://127.0.0.1:${web_port}/api/v1/health/ready" 60 || { docker logs "${nginx_name}"; die "Nginx did not start"; }
  grep -q 'assets/index-' <<<"$(curl -fs "http://127.0.0.1:${web_port}/")" || die "Nginx is not serving the production build"
else
  # Our own Vite instance (a developer's dev server may already be running for this project).
  log "Starting Vite on ${web_port}"
  (
    cd "${REPO_ROOT}/frontend" || exit 1
    VITE_API_ORIGIN="http://127.0.0.1:${api_port}" exec setsid npx --no-install vite --host 127.0.0.1 --port "${web_port}" \
      --strictPort --bypass-lock >"${work}/web.log" 2>&1
  ) &
  web_pid=$!
  wait_http "http://127.0.0.1:${web_port}/" 60 || { cat "${work}/web.log"; die "Vite did not start"; }
fi

log "Running Playwright (${browsers}$( ((docker)) && echo ', Ubuntu 24.04 container')$( ((dist)) && echo ', production build via Nginx' || echo ', Vite dev server'))"
status=0
if ((docker)); then
  require_cmd docker node
  pw_version="$(cd "${REPO_ROOT}/frontend" && node -p "require('@playwright/test/package.json').version")"
  # Passwords reach the container through the environment only (never on the command line).
  E2E_BROWSERS="${browsers}" E2E_BASE_URL="http://127.0.0.1:${web_port}" E2E_TARGET="$( ((dist)) && echo dist || echo dev)" \
    docker run --rm --network host --ipc host --user "$(id -u):$(id -g)" -e HOME=/tmp \
      -e E2E_BROWSERS -e E2E_BASE_URL -e E2E_TARGET -e E2E_ADMIN_ID -e E2E_ADMIN_PASSWORD -e E2E_STUDENT_ID -e E2E_STUDENT_PASSWORD \
      -e E2E_TEMP_ID -e E2E_TEMP_PASSWORD -v "${REPO_ROOT}/frontend:${REPO_ROOT}/frontend" -w "${REPO_ROOT}/frontend" \
      "mcr.microsoft.com/playwright:v${pw_version}-noble" \
      npx --no-install playwright test "${pw_args[@]+"${pw_args[@]}"}" || status=$?
else
  (
    cd "${REPO_ROOT}/frontend" || exit 1
    E2E_BROWSERS="${browsers}" E2E_BASE_URL="http://127.0.0.1:${web_port}" E2E_TARGET="$( ((dist)) && echo dist || echo dev)" \
      npx --no-install playwright test "${pw_args[@]+"${pw_args[@]}"}"
  ) || status=$?
fi
if ((status)); then warn "API log tail:"; tail -20 "${work}/api.log" >&2 || true; fi
exit "${status}"
