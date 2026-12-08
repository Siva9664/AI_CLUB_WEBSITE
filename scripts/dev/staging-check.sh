#!/usr/bin/env bash
# Staging verification of the Ubuntu 24.04 production path, without touching any real server.
#
# Builds the release artifact exactly as deploy.sh does (scripts/build.sh, clean git archive), then in a
# disposable ubuntu:24.04 container: installs Nginx and Python 3.12, unpacks the release into the production
# layout (/srv/ai-club/releases/<name>, current symlink), runs `uv sync --locked --no-dev`, applies the
# migrations to a scratch database on the isolated test cluster, creates the first super administrator with
# the operator command, validates the systemd units and the Nginx configuration from deploy/, starts uvicorn
# and the worker as the unprivileged service user with the unit's ExecStart options, and checks the site
# through Nginx (static build, security headers, SPA routes, API, sign-in, CSRF/origin checks, retired paths).
# The home page is also opened in headless Chromium (the Playwright image, from the host) with motion allowed:
# its H1 must show and no page error may occur.
#
# Usage: scripts/dev/staging-check.sh [--ref HEAD] [--keep-db]
# Requires: docker, uv, psql, a running test cluster (scripts/test-db.sh). Nothing is deployed anywhere.
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/../lib/common.sh"
ref="HEAD"; keep_db=0
while (($#)); do
  case "$1" in --ref) ref="$2"; shift ;; --keep-db) keep_db=1 ;; *) die "Unknown option $1" ;; esac; shift
done
require_cmd docker uv psql python3 node
load_env_file "${RUNTIME_DIR}/pg-test/test.env"
[[ -n "${TEST_DATABASE_ADMIN_URL:-}" ]] || die "Run scripts/test-db.sh init first"
[[ "${TEST_DATABASE_ADMIN_URL}" != *":5433/"* ]] || die "Refusing to use the application database port"
"$(dirname "$0")/../test-db.sh" start >/dev/null

free_port() { python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()'; }
db="aiclub_staging_$(date +%Y%m%d%H%M%S)"
work="$(mktemp -d)"; chmod 700 "${work}"
# shellcheck disable=SC2317,SC2329  # invoked by the EXIT trap
teardown() {
  if [[ -n "${browser_pid:-}" ]]; then kill "${browser_pid}" 2>/dev/null || true; fi
  if ((keep_db)); then warn "Kept database ${db}"; else psql "${TEST_DATABASE_ADMIN_URL}" -XAtqc "DROP DATABASE IF EXISTS ${db} WITH (FORCE)" >/dev/null 2>&1 || true; fi
  rm -rf -- "${work}" 2>/dev/null || docker run --rm -v "${work}:/w" ubuntu:24.04 rm -rf /w/release /w/srv >/dev/null 2>&1 || true
  rm -rf -- "${work}" 2>/dev/null || true
}
trap teardown EXIT

log "Building the release artifact from ${ref} (scripts/build.sh)"
artifact="$("$(dirname "$0")/../build.sh" --ref "${ref}" | tail -1)"
[[ -f "${artifact}" ]] || die "No artifact produced"
cp "${artifact}" "${work}/release.tar.gz"

psql "${TEST_DATABASE_ADMIN_URL}" -XAtqc "CREATE DATABASE ${db}"
api_port="$(free_port)"; web_port="$(free_port)"
umask 077
cat >"${work}/production.env" <<ENV
APP_ENV=production
DATABASE_URL=${TEST_DATABASE_ADMIN_URL%/*}/${db}
SESSION_SECRET=$(python3 -c 'import secrets; print(secrets.token_urlsafe(48))')
ALLOWED_ORIGINS=http://127.0.0.1:${web_port}
PUBLIC_SITE_URL=http://127.0.0.1:${web_port}
ALLOW_INSECURE_HTTP=true
TRUST_EDGE_REQUEST_START=true
JOBS_OWNER=fastapi
STORAGE_ROOT=/srv/ai-club/storage
BACKUP_DIRECTORY=/srv/ai-club/backups
EMAIL_DELIVERY_ENABLED=false
CHAT_PROVIDER=faq
GOOGLE_SHEETS_ENABLED=false
ENV
umask 022
# Headless browser check of the built site: once the container's Nginx is up it writes browser.request; the
# official Playwright image (Ubuntu 24.04) then opens the home page and writes browser.result for the container.
pw_version="$(cd "${REPO_ROOT}/frontend" && node -p "require('@playwright/test/package.json').version")"
(
  for _ in $(seq 900); do [[ -f "${work}/browser.request" ]] && break; sleep 1; done
  [[ -f "${work}/browser.request" ]] || exit 0
  docker run --rm --network host --ipc host --user "$(id -u):$(id -g)" -e HOME=/tmp \
    -v "${REPO_ROOT}/frontend:${REPO_ROOT}/frontend:ro" -w "${REPO_ROOT}/frontend" "mcr.microsoft.com/playwright:v${pw_version}-noble" \
    node scripts/smoke-home.mjs "http://127.0.0.1:${web_port}/" >"${work}/browser.result.tmp" 2>&1 || true
  mv "${work}/browser.result.tmp" "${work}/browser.result"
) &
browser_pid=$!
log "Running the staging install in ubuntu:24.04 (API ${api_port}, Nginx ${web_port})"
# -i: the check script below is passed on standard input. The summary line is required, so a container
# that ran nothing can never count as a pass.
docker run -i --rm --network host -e API_PORT="${api_port}" -e WEB_PORT="${web_port}" \
  -v "${work}:/work" -v "$(command -v uv):/usr/local/bin/uv:ro" ubuntu:24.04 bash -s <<'IN_CONTAINER' | tee "${work}/checks.log"
set -Eeuo pipefail
pass=0; fail=0
check() { local name="$1"; shift; if "$@"; then echo "PASS  ${name}"; pass=$((pass + 1)); else echo "FAIL  ${name}"; fail=$((fail + 1)); fi; }
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq >/dev/null
apt-get install -y -qq nginx curl ca-certificates python3.12 systemd >/dev/null 2>&1
useradd --system --home /srv/ai-club --shell /usr/sbin/nologin aiclub
release=/srv/ai-club/releases/staging
# Same ownership and modes as scripts/setup.sh --prod.
install -d -o aiclub -g aiclub -m 751 /srv/ai-club /srv/ai-club/releases
install -d -o aiclub -g aiclub -m 750 /srv/ai-club/storage /srv/ai-club/backups /var/log/ai-club
install -d -o root -g aiclub -m 750 /etc/ai-club
install -o root -g aiclub -m 640 /work/production.env /etc/ai-club/production.env
# As deploy.sh does it (run as root).
mkdir -p "${release}" && tar -xzf /work/release.tar.gz -C "${release}" --no-same-owner && chmod 755 "${release}"
ln -sfn "${release}" /srv/ai-club/current
check "release unpacked (frontend build present, no Express code)" bash -c "[[ -f ${release}/frontend/dist/index.html && ! -e ${release}/server/index.js && ! -e ${release}/package.json ]]"

cd /srv/ai-club/current/backend
check "uv sync --locked --no-dev" env UV_PROJECT_ENVIRONMENT="${release}/backend/.venv" UV_PYTHON=python3.12 UV_PYTHON_DOWNLOADS=never \
  uv sync --locked --no-dev --quiet
check "alembic upgrade head" runuser -u aiclub -- env ENV_FILE=/etc/ai-club/production.env .venv/bin/alembic upgrade head
admin_password="$(python3.12 -c 'import secrets; print("Stg-" + secrets.token_urlsafe(18) + "9a")')"
check "first super administrator (app.cli create-super-admin)" bash -c \
  "printf '%s\n' '${admin_password}' | runuser -u aiclub -- env ENV_FILE=/etc/ai-club/production.env .venv/bin/python -m app.cli create-super-admin --member-id STAGING-ADMIN --email staging-admin@staging.invalid --name 'Staging Administrator' --password-stdin >/dev/null"
check "second run refused" bash -c \
  "! printf '%s\n' '${admin_password}' | runuser -u aiclub -- env ENV_FILE=/etc/ai-club/production.env .venv/bin/python -m app.cli create-super-admin --member-id STAGING-2 --email s2@staging.invalid --name 'Second Admin' --password-stdin >/dev/null 2>&1"

check "systemd units verify" bash -c "systemd-analyze verify ${release}/deploy/systemd/ai-club-api.service ${release}/deploy/systemd/ai-club-worker.service 2>&1 | grep -v -E 'Failed to (load|connect)|not running|Cannot add dependency' | tee /tmp/verify.log; ! grep -qiE 'error|invalid|unknown' /tmp/verify.log"
check "no unit for the retired Express service" bash -c "[[ ! -e ${release}/deploy/systemd/ai-club-legacy.service ]] && ! grep -q legacy ${release}/deploy/systemd/ai-club.target"

for snippet in ai-club-common.conf ai-club-proxy.conf ai-club-headers-repeat.conf ai-club-campus-networks.conf; do install -m 644 "${release}/deploy/nginx/${snippet}" "/etc/nginx/snippets/${snippet}"; done
sed "s/127.0.0.1:8000/127.0.0.1:${API_PORT}/" "${release}/deploy/nginx/ai-club-ratelimit.conf" >/etc/nginx/conf.d/ai-club-ratelimit.conf
sed -e "s/__SERVER_NAMES__/_/g" -e "s/listen 80;/listen ${WEB_PORT} default_server;/" -e "/listen \[::\]:80/d" \
  "${release}/deploy/nginx/ai-club-http.conf.template" >/etc/nginx/sites-available/ai-club.conf
ln -sfn /etc/nginx/sites-available/ai-club.conf /etc/nginx/sites-enabled/ai-club.conf
rm -f /etc/nginx/sites-enabled/default
check "nginx -t" nginx -t -q

# ExecStart of ai-club-api.service (port and worker count adapted for the container).
exec_start="$(sed -n 's/^ExecStart=//p' "${release}/deploy/systemd/ai-club-api.service" | sed -e "s/--port 8000/--port ${API_PORT}/" -e 's/--workers ${API_WORKERS}/--workers 2/')"
runuser -u aiclub -- env ENV_FILE=/etc/ai-club/production.env bash -c "cd /srv/ai-club/current/backend && exec ${exec_start}" >/tmp/api.log 2>&1 &
runuser -u aiclub -- env ENV_FILE=/etc/ai-club/production.env bash -c "cd /srv/ai-club/current/backend && exec .venv/bin/python -m app.workers.run" >/tmp/worker.log 2>&1 &
worker_pid=$!
nginx
for _ in $(seq 60); do curl -fs "http://127.0.0.1:${API_PORT}/api/v1/health/ready" >/dev/null && break; sleep 1; done
base="http://127.0.0.1:${WEB_PORT}"

headers="$(curl -s -D - -o /tmp/index.html "${base}/")"
check "website served by Nginx" grep -q '<div id="root">' /tmp/index.html
grep -q '<div id="root">' /tmp/index.html || { echo "--- response"; head -c 400 /tmp/index.html; echo; echo "--- nginx error log"; tail -5 /var/log/nginx/ai-club-error.log; ls -ld /srv/ai-club /srv/ai-club/releases /srv/ai-club/current/frontend/dist; }
echo "probe" >/srv/ai-club/storage/private-probe.txt; chown aiclub:aiclub /srv/ai-club/storage/private-probe.txt
check "storage is unreadable to Nginx (www-data)" bash -c "! runuser -u www-data -- cat /srv/ai-club/storage/private-probe.txt 2>/dev/null"
check "storage is not reachable over HTTP" bash -c "! curl -s '${base}/storage/private-probe.txt' | grep -q probe && ! curl -s '${base}/srv/ai-club/storage/private-probe.txt' | grep -q probe"
check "security headers (CSP, frame, nosniff, referrer)" bash -c "grep -qi '^content-security-policy:' <<<\"${headers}\" && grep -qi '^x-frame-options: DENY' <<<\"${headers}\" && grep -qi '^x-content-type-options: nosniff' <<<\"${headers}\" && grep -qi '^referrer-policy:' <<<\"${headers}\""
check "no server version disclosed" bash -c "! grep -qiE '^server: nginx/[0-9]' <<<\"${headers}\""
asset="$(grep -o '/assets/[^"]*\.js' /tmp/index.html | head -1 || true)"
# Every header exactly once on the page, index.html, a hashed asset and a proxied API response; no HSTS over HTTP.
headers_once() {
  local url="$1" got name
  got="$(curl -s -D - -o /dev/null "${url}" | tr -d '\r')"
  for name in x-content-type-options x-frame-options referrer-policy permissions-policy cross-origin-opener-policy content-security-policy; do
    [[ "$(grep -ci "^${name}:" <<<"${got}")" == 1 ]] || { echo "${url}: ${name} not present exactly once" >&2; return 1; }
  done
  ! grep -qi '^strict-transport-security:' <<<"${got}"
}
export -f headers_once
check "security headers once on pages, assets and API (no HSTS over HTTP)" bash -c "headers_once '${base}/' && headers_once '${base}/index.html' && headers_once '${base}${asset}' && headers_once '${base}/api/v1/health/live'"
check "hashed assets cached for a year" bash -c "curl -s -D - -o /dev/null '${base}${asset}' | grep -qi 'cache-control: public, max-age=31536000, immutable'"
check "SPA route served (deep link)" bash -c "curl -s '${base}/admin/dashboard' | grep -q '<div id=\"root\">'"
check "source and env files are not exposed" bash -c "! curl -s '${base}/.env' | grep -q SESSION_SECRET && ! curl -s '${base}/backend/app/main.py' | grep -q FastAPI"
check "API ready through Nginx" bash -c "curl -s '${base}/api/v1/health/ready' | grep -q '\"ready\"'"
check "retired Express path answers 404 JSON" bash -c "[[ \$(curl -s -o /tmp/r.json -w '%{http_code} %{content_type}' '${base}/api/notifications') == '404 application/json'* ]] && python3.12 -c 'import json; json.load(open(\"/tmp/r.json\"))'"
check "API docs disabled in production" bash -c "[[ \$(curl -s -o /dev/null -w '%{http_code}' '${base}/api/v1/docs') == 404 ]]"

jar=/tmp/cookies; : >"${jar}"
token="$(curl -s -c "${jar}" -b "${jar}" "${base}/api/v1/auth/csrf" | python3.12 -c 'import json,sys; print(json.load(sys.stdin)["csrfToken"])')"
umask 077; printf '{"identifier":"STAGING-ADMIN","password":"%s"}' "${admin_password}" >/tmp/login.json
check "cross-site sign-in rejected (origin check)" bash -c "[[ \$(curl -s -o /dev/null -w '%{http_code}' -b ${jar} -H 'Origin: http://evil.example' -H 'Content-Type: application/json' -H 'X-CSRF-Token: ${token}' --data-binary @/tmp/login.json '${base}/api/v1/auth/login') == 403 ]]"
check "sign-in without CSRF token rejected" bash -c "[[ \$(curl -s -o /dev/null -w '%{http_code}' -b ${jar} -H 'Origin: ${base}' -H 'Content-Type: application/json' --data-binary @/tmp/login.json '${base}/api/v1/auth/login') == 403 ]]"
check "super administrator signs in through Nginx" bash -c "[[ \$(curl -s -o /dev/null -w '%{http_code}' -c ${jar} -b ${jar} -H 'Origin: ${base}' -H 'Content-Type: application/json' -H 'X-CSRF-Token: ${token}' --data-binary @/tmp/login.json '${base}/api/v1/auth/login') == 200 ]]"
rm -f /tmp/login.json
check "session has super-admin permission" bash -c "curl -s -b ${jar} '${base}/api/v1/auth/me' | grep -q 'platform:super-admin'"
check "admin dashboard API" bash -c "[[ \$(curl -s -o /dev/null -w '%{http_code}' -b ${jar} '${base}/api/v1/admin/dashboard') == 200 ]]"
check "backup overview API (encryption, restore availability)" bash -c "curl -s -b ${jar} '${base}/api/v1/admin/backups' | grep -q '\"encryption\"'"
check "session cookie is HttpOnly" bash -c "grep -q '#HttpOnly_' ${jar}"
check "scheduler worker running as the service user" bash -c "sleep 3; kill -0 ${worker_pid} && ! grep -qi traceback /tmp/worker.log"
check "API log free of errors" bash -c "! grep -qiE 'traceback|error' /tmp/api.log"
touch /work/browser.request
for _ in $(seq 240); do [[ -f /work/browser.result ]] && break; sleep 1; done
echo "headless Chromium: $(cat /work/browser.result 2>/dev/null || echo 'no result')"
check "home page shows its H1 in headless Chromium (motion allowed, no page errors)" grep -q '^OK ' /work/browser.result
echo "staging checks: ${pass} passed, ${fail} failed"
((fail == 0))
IN_CONTAINER
wait "${browser_pid}" 2>/dev/null || true
grep -qE '^staging checks: [1-9][0-9]* passed, 0 failed$' "${work}/checks.log" || die "Staging verification failed"
ok "Staging verification passed"
