#!/usr/bin/env bash
# Deployment regression tests: the installer, environment migration, Nginx site, cutover, deploy, backup,
# restore and rollback scripts against a scratch system root.
#
#   tests/deploy/run.sh [--only NAME[,NAME…]] [--keep]
#
# Isolation: every system path is below a scratch AICLUB_SYSROOT; systemctl, nginx, sudo, useradd, chown,
# apt-get, ss, pgrep and curl are stubs (tests/deploy/stubs) that record calls and keep state in the scratch
# directory; only dummy processes started by the tests can ever be signalled. Databases and roles are created
# with unique aiclub_dt_* names on the isolated TEST PostgreSQL cluster (scripts/test-db.sh, port 5434, or CI's
# TEST_DATABASE_ADMIN_URL) and dropped afterwards. The application database (port 5433) is refused outright.
# A real Nginx (non-root, high port) checks location precedence, forwarded headers and server names.
set -Eeuo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; SRC="$(cd "${HERE}/../.." && pwd)"
only=""; keep=0
while (($#)); do case "$1" in --only) only="$2"; shift ;; --keep) keep=1 ;; *) echo "unknown option $1" >&2; exit 2 ;; esac; shift; done

# ── Test database (never the application database) ─────────────────────────────────────────────────────
if [[ -f "${SRC}/.local-runtime/pg-test/test.env" && -z "${TEST_DATABASE_ADMIN_URL:-}" ]]; then
  # shellcheck disable=SC1091
  set -a; source "${SRC}/.local-runtime/pg-test/test.env"; set +a
fi
: "${TEST_DATABASE_ADMIN_URL:?Start the isolated test cluster first: scripts/test-db.sh start}"
url_part() { python3 -I -c 'import sys, urllib.parse as u; p = u.urlsplit(sys.stdin.read().strip()); print({"host": p.hostname, "port": p.port, "user": u.unquote(p.username or ""), "password": u.unquote(p.password or "")}[sys.argv[1]])' "$1" <<<"${TEST_DATABASE_ADMIN_URL}"; }
TPORT="$(url_part port)"; THOST="$(url_part host)"
[[ "${TPORT}" != 5433 ]] || { echo "Refusing: the test cluster must not be the application cluster (5433)" >&2; exit 2; }
if [[ -f "${SRC}/.local-runtime/pg-test/.superpw" ]]; then SUPER_USER=aiclub_test_super; SUPER_PW="$(cat "${SRC}/.local-runtime/pg-test/.superpw")"
else SUPER_USER="$(url_part user)"; SUPER_PW="$(url_part password)"; fi
REAL_PG_BIN="$(dirname "$(command -v psql)")"; REAL_UV="$(command -v uv || true)"
super_psql() { PGHOST="${THOST}" PGPORT="${TPORT}" PGUSER="${SUPER_USER}" PGPASSWORD="${SUPER_PW}" PGDATABASE=postgres "${REAL_PG_BIN}/psql" -X -v ON_ERROR_STOP=1 -Atq "$@"; }
super_psql -c "SELECT 1" >/dev/null || { echo "Cannot reach the test cluster as ${SUPER_USER}" >&2; exit 2; }
[[ "$(super_psql -c "SELECT rolsuper OR rolcreaterole FROM pg_roles WHERE rolname = current_user")" == t ]] \
  || { echo "The test cluster account needs CREATEROLE" >&2; exit 2; }

W="$(mktemp -d "${TMPDIR:-/tmp}/aiclub-deploytest.XXXXXX")"; chmod 700 "${W}"
RUN_ID="$(date +%s)_$$"; RAND="$(openssl rand -hex 3)"
restore_preexisting="$(super_psql -c "SELECT count(*) FROM pg_roles WHERE rolname = 'aiclub_restore'")"
# Dummy processes started by the tests (the only processes any test may signal).
DUMMIES_FILE="${W}/dummies"; : >"${DUMMIES_FILE}"
cleanup() {
  local pid
  while read -r pid; do [[ -n "${pid}" ]] && { kill -- "-${pid}" 2>/dev/null || kill "${pid}" 2>/dev/null || true; }; done <"${DUMMIES_FILE}"
  for f in "${W}"/*/state/units/worker-lock.pid; do [[ -f "${f}" ]] && kill -- "-$(cat "${f}")" 2>/dev/null; done
  local dbs roles
  dbs="$(super_psql -c "SELECT datname FROM pg_database WHERE datname LIKE 'aiclub\_dt\_%' OR datname LIKE 'aiclub\_restore\_check\_%'" 2>/dev/null || true)"
  for d in ${dbs}; do super_psql -c "DROP DATABASE IF EXISTS \"${d}\" WITH (FORCE)" >/dev/null 2>&1 || true; done
  roles="$(super_psql -c "SELECT rolname FROM pg_roles WHERE rolname LIKE 'aiclub\_dt\_%'" 2>/dev/null || true)"
  [[ "${restore_preexisting}" == 0 ]] && roles+=$'\naiclub_restore'
  for r in ${roles}; do super_psql -c "DROP ROLE IF EXISTS \"${r}\"" >/dev/null 2>&1 || true; done
  if ((keep)); then echo "kept ${W}"; else rm -rf -- "${W}"; fi
}
trap cleanup EXIT

# ── Harness ─────────────────────────────────────────────────────────────────────────────────────────────
PASSED=0; FAILED=0; FAILURES=()
note() { printf '    %s\n' "$*"; }
check() { local msg="$1"; shift; if "$@"; then note "ok   ${msg}"; else fail "${msg}"; fi; }
not() { ! "$@"; }
contains() { grep -qF -- "$2" "$1"; }
matches() { grep -qE -- "$2" "$1"; }

# A fresh world: copy of the scripts in a throw-away git checkout with an "origin", a system root with the
# shared server's existing files, stub binaries first on PATH.
new_world() {
  local name="$1"; WORLD="${W}/${name}"
  REPO="${WORLD}/repo"; ROOT="${WORLD}/root"; STATE="${WORLD}/state"; LOG="${WORLD}/calls.log"; OUT="${WORLD}/out"
  mkdir -p "${REPO}/backend" "${ROOT}" "${STATE}" "${OUT}"
  cp -a "${SRC}/scripts" "${SRC}/deploy" "${REPO}/"; cp -a "${SRC}/backend/alembic" "${SRC}/backend/alembic.ini" "${REPO}/backend/"
  find "${REPO}" -name __pycache__ -prune -exec rm -rf {} +
  ( cd "${REPO}" && git init -q -b main && git -c user.email=t@t -c user.name=t add -A && git -c user.email=t@t -c user.name=t commit -qm release \
    && git init -q --bare "${WORLD}/origin.git" && git remote add origin "${WORLD}/origin.git" && git push -q origin main && git fetch -q origin )
  # The shared server as it is today: default + portfolio sites, the retired Express site and unit, an env file.
  mkdir -p "${ROOT}/etc/nginx/"{sites-available,sites-enabled,snippets,conf.d} "${ROOT}/etc/systemd/system" "${ROOT}/etc/ai-club" "${ROOT}/srv" "${ROOT}/var/log"
  printf 'server {\n\tlisten 80 default_server;\n\tlisten [::]:80 default_server;\n\troot /var/www/html;\n\tserver_name _;\n}\n' >"${ROOT}/etc/nginx/sites-available/default"
  printf 'server {\n    listen 80;\n    server_name yourdomain.com www.yourdomain.com;\n    location / { proxy_pass http://127.0.0.1:3000; }\n}\n' >"${ROOT}/etc/nginx/sites-available/portfolio"
  printf 'server {\n    listen 80;\n    server_name 192.168.76.17 10.10.16.197 14.102.45.138;\n    root /opt/ai-club/dist;\n    location ^~ /api/ { proxy_pass http://127.0.0.1:3002; }\n}\n' >"${ROOT}/etc/nginx/sites-available/ai-club"
  for s in default portfolio ai-club; do ln -s "/etc/nginx/sites-available/${s}" "${ROOT}/etc/nginx/sites-enabled/${s}"; done
  printf '[Service]\nUser=techpark-9\nWorkingDirectory=/opt/ai-club\nEnvironmentFile=/etc/ai-club/production.env\nExecStart=/usr/bin/node /opt/ai-club/server/index.js\n' >"${ROOT}/etc/systemd/system/ai-club.service"
  mkdir -p "${STATE}/units"; echo inactive >"${STATE}/units/ai-club.service.active"; echo enabled >"${STATE}/units/ai-club.service.enabled"
  printf 'ID=ubuntu\nPRETTY_NAME="Ubuntu 24.04 LTS"\n' >"${ROOT}/etc/os-release"
  export AICLUB_SYSROOT="${ROOT}" AICLUB_ASSUME_ROOT=1 AICLUB_APP_ROOT="${ROOT}/srv/ai-club" STUB_STATE="${STATE}" STUB_LOG="${LOG}"
  export STUB_PG_PORT="${TPORT}" STUB_SUPER_PGUSER="${SUPER_USER}" STUB_SUPER_PGPASSWORD="${SUPER_PW}" REAL_PG_BIN REAL_PSQL="${REAL_PG_BIN}/psql"
  export PATH="${HERE}/stubs:${ORIG_PATH}" AICLUB_PG_SOCKET_DIR=/var/run/postgresql
  unset STUB_CURL_FAIL STUB_FAIL_START STUB_LOCK_PGPORT DATABASE_URL ONLINE_DATABASE_URL POSTGRES_URL ENV_FILE AICLUB_MODE \
        EXPECTED_DATABASE_HOST EXPECTED_DATABASE_PORT EXPECTED_DATABASE_NAME EXPECTED_DATABASE_USER RESTORE_ADMIN_URL 2>/dev/null || true
  : >"${LOG}"
}
ORIG_PATH="${PATH}"

# An existing platform database: its own login role, owned by it, migrated to head (like aiclub_assessment_db).
make_existing_db() {
  local tag="$1"; DB_ROLE="aiclub_dt_${tag}_${RAND}"; DB_NAME="aiclub_dt_${tag}_${RAND}"; DB_PW="dbpw$(openssl rand -hex 16)"
  super_psql <<<"CREATE ROLE ${DB_ROLE} LOGIN PASSWORD '${DB_PW}';" >/dev/null
  super_psql <<<"CREATE DATABASE ${DB_NAME} OWNER ${DB_ROLE};" >/dev/null
  DB_URL="postgresql://${DB_ROLE}:${DB_PW}@127.0.0.1:${TPORT}/${DB_NAME}"
  # The test URL is given three ways and ENV_FILE points nowhere, so nothing can fall back to .env.development.
  ( cd "${SRC}/backend" && PATH="${ORIG_PATH}" ENV_FILE=/dev/null DATABASE_URL="${DB_URL}" ONLINE_DATABASE_URL="" ALEMBIC_DATABASE_URL="${DB_URL}" SESSION_SECRET="$(openssl rand -hex 32)" "${REAL_UV}" run --quiet alembic upgrade head >/dev/null 2>&1 ) \
    || { echo "could not migrate ${DB_NAME}" >&2; return 1; }
  db_psql -c "INSERT INTO job_runs (id, job_key, owner, status) VALUES (gen_random_uuid(), 'seed', 'test', 'succeeded')" >/dev/null 2>&1 || true
}
db_psql() { PGHOST=127.0.0.1 PGPORT="${TPORT}" PGUSER="${DB_ROLE}" PGPASSWORD="${DB_PW}" PGDATABASE="${DB_NAME}" "${REAL_PG_BIN}/psql" -X -Atq "$@"; }

# The retired Express env file as found on the server: Express keys, a bootstrap password, the platform DB.
legacy_env() {
  cat >"${ROOT}/etc/ai-club/production.env" <<EOF
NODE_ENV=production
PORT=3002
PG_POOL_MAX=20
DATABASE_URL=${DB_URL}
SESSION_SECRET=legacy-$(openssl rand -hex 24)
BOOTSTRAP_ADMIN_PASSWORD=Bootstrap-$(openssl rand -hex 8)
SMTP_HOST=smtp.test.invalid
RESTORE_ADMIN_URL=${TEST_DATABASE_ADMIN_URL}
EOF
  chmod 600 "${ROOT}/etc/ai-club/production.env"
}
SETUP_COMMON=(--server-name 192.168.76.17 --server-name 10.10.16.197 --http --skip-packages)
existing_setup() { "${REPO}/scripts/setup.sh" --prod --pg-port "${TPORT}" --db-name "${DB_NAME}" --db-user "${DB_ROLE}" --reuse-existing-db --migrate-env "${SETUP_COMMON[@]}" "$@"; }

tree_state() { (cd "${ROOT}" && find . -printf '%p %m %y %l %s\n' | sort; find . -type f -print0 | sort -z | xargs -0 -r sha256sum); }
mutating_calls() { grep -E $'^(systemctl\t(enable|disable|start|stop|restart|reload|daemon-reload)|useradd|chown|apt-get\t.*install|install\t)' "${LOG}" || true; }

# A release artifact for deploy tests (no npm build): RELEASE_COMMIT, the migrations, stub alembic/python.
make_artifact() {
  local sha; sha="$(git -C "${REPO}" rev-parse HEAD)"; local a="${WORLD}/artifact"; rm -rf "${a}"
  mkdir -p "${a}/backend/.venv/bin" "${a}/frontend/dist"
  cp -a "${REPO}/backend/alembic" "${REPO}/backend/alembic.ini" "${a}/backend/"
  printf '#!/usr/bin/env bash\nexit 0\n' >"${a}/backend/.venv/bin/alembic"
  printf '#!/usr/bin/env bash\nexit 0\n' >"${a}/backend/.venv/bin/python"
  chmod +x "${a}/backend/.venv/bin/"*
  echo '<div id="root"></div>' >"${a}/frontend/dist/index.html"
  echo "${1:-${sha}}" >"${a}/RELEASE_COMMIT"
  tar -C "${a}" -czf "${WORLD}/release.tar.gz" .
  echo "${WORLD}/release.tar.gz"
}
run_case() {
  local name="$1"
  if [[ -n "${only}" && ",${only}," != *",${name},"* ]]; then return 0; fi
  printf '\n\e[36m▶ %s\e[0m\n' "${name}"
  if ! ( set +e; trap - ERR; "t_${name}" ); then touch "${W}/.case_failed"; fi
  if [[ -f "${W}/.case_failed" ]]; then FAILED=$((FAILED + 1)); FAILURES+=("${name}"); rm -f "${W}/.case_failed"
  else PASSED=$((PASSED + 1)); fi
}
# Failures inside the subshell are carried out through a marker file.
fail() { printf '    \e[31mFAIL\e[0m %s\n' "$*"; touch "${W}/.case_failed"; }

# ── Cases ───────────────────────────────────────────────────────────────────────────────────────────────

t_dry_run_changes_nothing() {
  new_world dry; make_existing_db dry; legacy_env; users_before=""
  echo "[$(date)]" >/dev/null; local before; before="$(tree_state)"
  "${REPO}/scripts/setup.sh" --prod --dry-run --pg-port "${TPORT}" --db-name "${DB_NAME}" --db-user "${DB_ROLE}" --reuse-existing-db --migrate-env "${SETUP_COMMON[@]}" >"${OUT}/setup" 2>&1
  check "setup --prod --dry-run succeeds" test $? -eq 0
  "${REPO}/scripts/install.sh" --dry-run --pg-port "${TPORT}" --db-name "${DB_NAME}" --db-user "${DB_ROLE}" --reuse-existing-db --migrate-env "${SETUP_COMMON[@]}" >"${OUT}/install" 2>&1
  check "install --dry-run succeeds" test $? -eq 0
  "${REPO}/scripts/migrate-env.sh" --dry-run --db-host 127.0.0.1 --db-port "${TPORT}" --db-name "${DB_NAME}" --db-user "${DB_ROLE}" --server-name 192.168.76.17 --http >"${OUT}/migrate" 2>&1
  check "migrate-env --dry-run succeeds" test $? -eq 0
  "${REPO}/scripts/nginx-site.sh" activate --dry-run --server-name 192.168.76.17 --http --retire-site ai-club >"${OUT}/nginx" 2>&1
  "${REPO}/scripts/deploy.sh" --ref origin/main >"${OUT}/deploy" 2>&1
  check "deploy without --execute is a plan" contains "${OUT}/deploy" "DRY RUN"
  "${REPO}/scripts/cutover.sh" --dry-run >"${OUT}/cutover" 2>&1 || true
  check "system root unchanged after every dry run" test "${before}" == "$(tree_state)"
  check "no mutating system call was made" test -z "$(mutating_calls)"
  check "no role/database created" test "$(super_psql -c "SELECT count(*) FROM pg_roles WHERE rolname = 'aiclub_restore'")" == "${restore_preexisting}"
}

t_fresh_installation() {
  new_world fresh
  local role="aiclub_dt_fresh_${RAND}" db="aiclub_dt_fresh_${RAND}"
  "${REPO}/scripts/setup.sh" --prod --pg-port "${TPORT}" --db-name "${db}" --db-user "${role}" --create-db "${SETUP_COMMON[@]}" >"${OUT}/setup" 2>&1
  check "fresh setup succeeds" test $? -eq 0 || tail -30 "${OUT}/setup"
  local env="${ROOT}/etc/ai-club/production.env"
  check "role and database created on port ${TPORT}" test "$(super_psql -c "SELECT count(*) FROM pg_database d JOIN pg_roles r ON r.oid = d.datdba WHERE d.datname = '${db}' AND r.rolname = '${role}'")" == 1
  check "restore role is CREATEDB only" test "$(super_psql -c "SELECT rolcreatedb AND NOT rolsuper AND NOT rolcreaterole FROM pg_roles WHERE rolname = 'aiclub_restore'")" == t
  check "env pins the real port, never 5432" matches "${env}" "^DATABASE_URL=postgresql://${role}:[0-9a-f]+@127\.0\.0\.1:${TPORT}/${db}$"
  check "env has no :5432" not contains "${env}" ":5432"
  check "env mode 0640" test "$(stat -c %a "${env}")" == 640
  check "both LAN origins" contains "${env}" "ALLOWED_ORIGINS=http://192.168.76.17,http://10.10.16.197"
  check "RESTORE_ADMIN_URL written" matches "${env}" "^RESTORE_ADMIN_URL=postgresql://aiclub_restore:"
  check "units installed" test -f "${ROOT}/etc/systemd/system/ai-club-api.service"
  check "units NOT enabled or started by setup" not grep -qE $'^systemctl\t(enable|start|restart) ' "${LOG}"
  check "PostgreSQL never restarted, no ALTER SYSTEM" not grep -qE 'restart postgresql|ALTER SYSTEM' "${LOG}"
  check "site staged in sites-available" test -f "${ROOT}/etc/nginx/sites-available/ai-club-platform.conf"
  check "site NOT enabled before cutover" test ! -e "${ROOT}/etc/nginx/sites-enabled/ai-club-platform.conf"
  check "default, portfolio and old site untouched" test -L "${ROOT}/etc/nginx/sites-enabled/default" -a -L "${ROOT}/etc/nginx/sites-enabled/portfolio" -a -L "${ROOT}/etc/nginx/sites-enabled/ai-club"
  check "service user created" grep -qx aiclub "${STATE}/users"
  local pw; pw="$(sed -nE 's#^DATABASE_URL=postgresql://[^:]+:([^@]+)@.*#\1#p' "${env}")"
  check "generated password never on a command line or in output" not grep -rqF -- "${pw}" "${LOG}" "${OUT}"
  check "the generated password logs in" test "$(PGPASSWORD="${pw}" "${REAL_PG_BIN}/psql" -X -h 127.0.0.1 -p "${TPORT}" -U "${role}" -d "${db}" -Atqc "SELECT 1")" == 1
  "${REPO}/scripts/setup.sh" --prod --pg-port "${TPORT}" --db-name "${db}" --db-user "${role}" --create-db "${SETUP_COMMON[@]}" >"${OUT}/again" 2>&1
  check "--create-db refuses an existing role (no password reset)" contains "${OUT}/again" "already exists"
}

t_existing_database_reuse() {
  new_world reuse; make_existing_db reuse; legacy_env
  local owner_before; owner_before="$(super_psql -c "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = '${DB_NAME}'")"
  local pw_before; pw_before="$(super_psql -c "SELECT rolpassword FROM pg_authid WHERE rolname = '${DB_ROLE}'" 2>/dev/null || echo n/a)"
  existing_setup >"${OUT}/setup" 2>&1
  check "setup on the existing database succeeds" test $? -eq 0 || tail -30 "${OUT}/setup"
  check "database owner unchanged" test "$(super_psql -c "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = '${DB_NAME}'")" == "${owner_before}"
  check "role password unchanged" test "$(super_psql -c "SELECT rolpassword FROM pg_authid WHERE rolname = '${DB_ROLE}'" 2>/dev/null || echo n/a)" == "${pw_before}"
  check "no CREATE/ALTER/DROP issued for the role or database" not grep -qE "CREATE ROLE ${DB_ROLE}|ALTER ROLE|CREATE DATABASE|DROP DATABASE ${DB_NAME}" "${LOG}"
  check "existing credentials reused (verified by connecting)" contains "${OUT}/setup" "Database target verified: ${DB_ROLE}@127.0.0.1:${TPORT}/${DB_NAME}"
  check "env pins port ${TPORT}" contains "${ROOT}/etc/ai-club/production.env" "EXPECTED_DATABASE_PORT=${TPORT}"
  check "connection budget computed, pools sized" grep -qE '^DB_POOL_SIZE=[0-9]+$' "${ROOT}/etc/ai-club/production.env"
  check "DB password never on a command line or in output" not grep -rqF -- "${DB_PW}" "${LOG}" "${OUT}"
}

t_incorrect_target_rejected() {
  new_world target; make_existing_db target; legacy_env
  existing_setup >"${OUT}/setup" 2>&1 || { fail "setup"; return; }
  local env="${ROOT}/etc/ai-club/production.env" v="${REPO}/backend/alembic/versions"
  probe() { (source "${REPO}/scripts/lib/common.sh"; trap - ERR; load_env_file "${env}"; for kv in "$@"; do export "${kv}"; done; validate_db_target "${DATABASE_URL}" "${v}") >"${OUT}/probe" 2>&1; }
  check "the pinned target passes" probe
  check "wrong expected port refused" not probe EXPECTED_DATABASE_PORT=5433
  check "wrong expected name refused" not probe EXPECTED_DATABASE_NAME=aiclub_assessment_db
  check "wrong expected role refused" not probe EXPECTED_DATABASE_USER=ai_club_user
  check "URL without a port refused (no implicit 5432)" not probe "DATABASE_URL=postgresql://${DB_ROLE}:${DB_PW}@127.0.0.1/${DB_NAME}"
  check "  …with an explicit message" contains "${OUT}/probe" "no port, so 5432 would be used"
  db_psql -c "UPDATE alembic_version SET version_num = '9999_from_the_future'" >/dev/null
  check "a revision unknown to the release refused" not probe
  check "  …named in the message" contains "${OUT}/probe" "9999_from_the_future"
  db_psql -c "DROP TABLE alembic_version" >/dev/null
  check "a database without alembic_version refused" not probe
  check "deploy refuses the database before any change" bash -c "! '${REPO}/scripts/deploy.sh' --ref origin/main --execute --confirm-production --artifact '$(make_artifact)' >'${OUT}/deploy' 2>&1"
  check "  …and no release was left behind" test -z "$(ls -A "${ROOT}/srv/ai-club/releases" 2>/dev/null)"
}

t_environment_migration() {
  new_world envmig; make_existing_db envmig; legacy_env
  local env="${ROOT}/etc/ai-club/production.env" legacy_secret bootstrap
  legacy_secret="$(sed -n 's/^SESSION_SECRET=//p' "${env}")"; bootstrap="$(sed -n 's/^BOOTSTRAP_ADMIN_PASSWORD=//p' "${env}")"
  echo "POSTGRES_URL=postgresql://other:x@127.0.0.1:${TPORT}/aiclub_db" >>"${env}"
  local args=(--db-host 127.0.0.1 --db-port "${TPORT}" --db-name "${DB_NAME}" --db-user "${DB_ROLE}" --server-name 192.168.76.17 --server-name 10.10.16.197 --http --approve)
  "${REPO}/scripts/migrate-env.sh" "${args[@]}" >"${OUT}/conflict" 2>&1
  check "conflicting DATABASE_URL / POSTGRES_URL refused" test $? -ne 0
  check "  …explained without values" contains "${OUT}/conflict" "DATABASE_URL and POSTGRES_URL point to different databases"
  check "  …file untouched" contains "${env}" "NODE_ENV=production"
  "${REPO}/scripts/migrate-env.sh" "${args[@]}" --prefer DATABASE_URL >"${OUT}/migrate" 2>&1
  check "migration with --prefer succeeds" test $? -eq 0 || tail -20 "${OUT}/migrate"
  local backup; backup="$(ls "${ROOT}/etc/ai-club/backup/"*.orig 2>/dev/null | head -1)"
  check "original kept as a backup" test -n "${backup}"
  check "  …mode 0600 in a 0700 directory" test "$(stat -c %a "${backup}")/$(stat -c %a "${ROOT}/etc/ai-club/backup")" == 600/700
  check "  …identical to the original" contains "${backup}" "BOOTSTRAP_ADMIN_PASSWORD="
  check "new env mode 0640" test "$(stat -c %a "${env}")" == 640
  check "Express keys dropped" not grep -qE '^(NODE_ENV|PORT|PG_POOL_MAX|BOOTSTRAP_ADMIN_PASSWORD|POSTGRES_URL)=' "${env}"
  check "bootstrap password not carried over" not contains "${env}" "${bootstrap}"
  check "strong SESSION_SECRET reused" contains "${env}" "SESSION_SECRET=${legacy_secret}"
  check "SMTP setting carried over" contains "${env}" "SMTP_HOST=smtp.test.invalid"
  check "only one database key remains" test "$(grep -cE '^(DATABASE_URL|POSTGRES_URL|ONLINE_DATABASE_URL)=' "${env}")" == 1
  check "no secret printed" not grep -qF -- "${DB_PW}" "${OUT}/migrate"
  check "dropped keys reported by name" contains "${OUT}/migrate" "BOOTSTRAP_ADMIN_PASSWORD"
  "${REPO}/scripts/migrate-env.sh" "${args[@]}" >"${OUT}/again" 2>&1
  check "running it again changes nothing" contains "${OUT}/again" "already up to date"
  printf 'DATABASE_URL=%s\nDATABASE_URL=%s\n' "${DB_URL}" "postgresql://x:y@127.0.0.1:5432/aiclub_db" >"${WORLD}/dup.env"
  python3 -I "${REPO}/scripts/lib/envtool.py" inspect "${WORLD}/dup.env" >"${OUT}/dup" 2>&1
  check "duplicate DATABASE_URL lines are an error" test $? -ne 0
  check "  …reported with line numbers, not values" contains "${OUT}/dup" "DATABASE_URL is defined 2 times (lines 1, 2; conflicting values)"
  check "  …no value printed" not contains "${OUT}/dup" "${DB_PW}"
  printf 'DATABASE_URL=%s\nONLINE_DATABASE_URL=%s\n' "${DB_URL}" "postgresql://n:p@ep-x.neon.tech/db" >"${WORLD}/online.env"
  check "ONLINE_DATABASE_URL flagged (it would override DATABASE_URL)" bash -c "python3 -I '${REPO}/scripts/lib/envtool.py' inspect '${WORLD}/online.env' | grep -q 'ONLINE_DATABASE_URL is set'"
  check "bash and the API agree: the last duplicate wins" bash -c "source '${REPO}/scripts/lib/common.sh'; trap - ERR; unset DATABASE_URL; load_env_file '${WORLD}/dup.env'; [[ \"\${DATABASE_URL}\" == *aiclub_db ]]"
}

t_nginx_preservation_and_lan() {
  new_world nginx; make_existing_db nginx; legacy_env
  existing_setup >"${OUT}/setup" 2>&1 || { fail "setup"; tail -20 "${OUT}/setup"; return; }
  local en="${ROOT}/etc/nginx/sites-enabled" site="${ROOT}/etc/nginx/sites-available/ai-club-platform.conf"
  check "explicit server names for both LAN addresses" grep -qE 'server_name 192\.168\.76\.17 10\.10\.16\.197;' "${site}"
  check "no default_server in the new site" bash -c "! sed 's/#.*//' '${site}' | grep -q default_server"
  check "public address not served" not contains "${site}" "14.102.45.138"
  check "check reports the old site's name conflict before cutover" not "${REPO}/scripts/nginx-site.sh" check
  check "check passes when the old site is retired" "${REPO}/scripts/nginx-site.sh" check --retire-site ai-club
  check "refuses to retire an unrelated site" not "${REPO}/scripts/nginx-site.sh" activate --approve --retire-site portfolio
  check "activation needs --approve" not "${REPO}/scripts/nginx-site.sh" activate --retire-site ai-club
  local before; before="$(tree_state)"
  touch "${STATE}/nginx_t_fail"
  "${REPO}/scripts/nginx-site.sh" activate --approve --retire-site ai-club >"${OUT}/fail" 2>&1
  check "nginx -t failure aborts activation" test $? -ne 0
  rm -f "${STATE}/nginx_t_fail"
  check "  …and restores every file exactly" test "$(tree_state | grep -v '/var/backups')" == "$(echo "${before}" | grep -v '/var/backups')"
  touch "${STATE}/nginx_t_warn"
  check "conflicting server name warning aborts activation" not "${REPO}/scripts/nginx-site.sh" activate --approve --retire-site ai-club
  rm -f "${STATE}/nginx_t_warn"
  export STUB_CURL_FAIL='^http://192\.168\.76\.17/$'
  check "a site that does not answer is rolled back" not "${REPO}/scripts/nginx-site.sh" activate --approve --retire-site ai-club
  check "  …old site enabled again" test -L "${en}/ai-club"
  unset STUB_CURL_FAIL
  "${REPO}/scripts/nginx-site.sh" activate --approve --retire-site ai-club >"${OUT}/activate" 2>&1
  check "activation succeeds" test $? -eq 0 || tail -20 "${OUT}/activate"
  check "new site enabled" test -L "${en}/ai-club-platform.conf"
  check "default and portfolio still enabled" test -L "${en}/default" -a -L "${en}/portfolio"
  check "only the old AI Club link removed" test ! -e "${en}/ai-club" -a -f "${ROOT}/etc/nginx/sites-available/ai-club"
  check "rate limits installed in conf.d" test -f "${ROOT}/etc/nginx/conf.d/ai-club-ratelimit.conf"
  "${REPO}/scripts/nginx-site.sh" rollback >"${OUT}/rollback" 2>&1
  check "rollback restores the previous sites" test -L "${en}/ai-club" -a ! -e "${en}/ai-club-platform.conf" -a ! -e "${ROOT}/etc/nginx/conf.d/ai-club-ratelimit.conf"
}

t_duplicate_default_server() {
  new_world dup
  printf 'server {\n    listen 80 default_server;\n    server_name other;\n}\n' >"${ROOT}/etc/nginx/sites-available/other"
  ln -s /etc/nginx/sites-available/other "${ROOT}/etc/nginx/sites-enabled/other"
  "${REPO}/scripts/nginx-site.sh" check --server-name 192.168.76.17 --http >"${OUT}/check" 2>&1
  check "duplicate default_server detected" test $? -ne 0
  check "  …with the listen address" contains "${OUT}/check" "more than one default_server for: *:80"
  rm "${ROOT}/etc/nginx/sites-enabled/other"
  check "a single default_server (the stock default site) is fine" "${REPO}/scripts/nginx-site.sh" check --server-name 172.16.5.5 --http
  check "a public address is refused for plain HTTP" not "${REPO}/scripts/nginx-site.sh" check --server-name 14.102.45.138 --http
  check "a wildcard name is refused" not "${REPO}/scripts/nginx-site.sh" check --server-name _ --http
  check "HTTPS without a certificate is refused" not "${REPO}/scripts/nginx-site.sh" check --server-name 192.168.76.17
}

# A dummy process whose command line looks like the development uvicorn (or anything else).
dummy() {
  setsid bash -c 'exec -a "$0" sleep 300' "$1" >/dev/null 2>&1 </dev/null &
  local pid=$!; echo "${pid}" >>"${DUMMIES_FILE}"; sleep 0.2; echo "${pid}"
}

# The development uvicorn with --reload: a reloader whose child has a generic multiprocessing command line.
dummy_reload() {
  setsid bash -c 'exec -a "$0" bash -c "(exec -a \"python -c from multiprocessing.spawn import spawn_main\" sleep 300) & wait"' \
    "uv --directory backend run uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload" >/dev/null 2>&1 </dev/null &
  local pid=$!; echo "${pid}" >>"${DUMMIES_FILE}"; sleep 0.3; echo "${pid}"
}

cutover_world() {
  new_world "$1"; make_existing_db "$1"; legacy_env
  existing_setup >"${OUT}/setup" 2>&1 || { fail "setup"; tail -20 "${OUT}/setup"; return 1; }
  echo aiclub >>"${STATE}/users"
  local art; art="$(make_artifact)"
  "${REPO}/scripts/deploy.sh" --ref origin/main --execute --confirm-production --artifact "${art}" >"${OUT}/deploy" 2>&1 \
    || { fail "staged deploy"; tail -30 "${OUT}/deploy"; return 1; }
  export STUB_LOCK_PGHOST=127.0.0.1 STUB_LOCK_PGPORT="${TPORT}" STUB_LOCK_PGUSER="${DB_ROLE}" STUB_LOCK_PGPASSWORD="${DB_PW}" STUB_LOCK_PGDATABASE="${DB_NAME}"
}

t_port_8000_conflict() {
  cutover_world port || return
  local other; other="$(dummy "/usr/bin/python3 -m http.server 8000")"
  echo "${other}" >"${STATE}/ss.8000"
  local before; before="$(tree_state)"
  "${REPO}/scripts/cutover.sh" --approve >"${OUT}/cutover" 2>&1
  check "an unknown process on port 8000 stops the cutover" test $? -ne 0
  check "  …named in the message" contains "${OUT}/cutover" "unknown process (pid ${other}"
  check "  …the process is left alone" kill -0 "${other}"
  check "  …nothing changed" test "${before}" == "$(tree_state)"
  check "  …no unit touched" not grep -qE $'^systemctl\t(enable|disable|start|stop)' "${LOG}"
}

t_legacy_service_cutover() {
  cutover_world cut || return
  local api worker child; api="$(dummy_reload)"; child="$(/usr/bin/pgrep -P "${api}" | head -1)"
  worker="$(dummy "python -m app.workers.run")"
  # As on the server: the reloader and its multiprocessing child (generic command line) both hold port 8000.
  printf '%s\n' "${api}" "${child}" >"${STATE}/ss.8000"; printf '%s\n' "${worker}" >"${STATE}/pgrep"
  # Make the dummies look like the development checkout (their working directory is the repository).
  "${REPO}/scripts/cutover.sh" --dry-run >"${OUT}/plan" 2>&1
  check "dry-run plan lists the development processes" contains "${OUT}/plan" "Development processes to stop"
  check "dry-run stopped nothing" kill -0 "${api}"
  check "cutover requires --approve" not "${REPO}/scripts/cutover.sh"
  # A failing start: everything already done is undone.
  export STUB_FAIL_START='ai-club-api'
  "${REPO}/scripts/cutover.sh" --approve --no-restart-dev >"${OUT}/failed" 2>&1
  check "a failed start aborts the cutover" test $? -ne 0
  check "  …reports the undo truthfully" contains "${OUT}/failed" "Every completed step was undone"
  check "  …legacy unit enabled again" test "$(cat "${STATE}/units/ai-club.service.enabled")" == enabled
  check "  …production units disabled" test "$(cat "${STATE}/units/ai-club-api.service.enabled")" == disabled
  check "  …Nginx untouched" test -L "${ROOT}/etc/nginx/sites-enabled/ai-club" -a ! -e "${ROOT}/etc/nginx/sites-enabled/ai-club-platform.conf"
  check "  …says the development processes are not restarted" contains "${OUT}/failed" "not restarted"
  unset STUB_FAIL_START
  api="$(dummy_reload)"; child="$(/usr/bin/pgrep -P "${api}" | head -1)"; worker="$(dummy "python -m app.workers.run")"
  printf '%s\n' "${api}" "${child}" >"${STATE}/ss.8000"; printf '%s\n' "${worker}" >"${STATE}/pgrep"
  "${REPO}/scripts/cutover.sh" --approve --no-restart-dev >"${OUT}/cutover" 2>&1
  check "cutover succeeds" test $? -eq 0 || tail -30 "${OUT}/cutover"
  check "development API stopped (no duplicate API)" not kill -0 "${api}"
  check "  …including its reload worker child" not kill -0 "${child}"
  check "development scheduler stopped (no duplicate scheduler)" not kill -0 "${worker}"
  check "retired Express unit disabled" test "$(cat "${STATE}/units/ai-club.service.enabled")" == disabled
  check "  …its unit file kept" test -f "${ROOT}/etc/systemd/system/ai-club.service"
  check "production units enabled and active" test "$(cat "${STATE}/units/ai-club-api.service.active")/$(cat "${STATE}/units/ai-club-worker.service.enabled")" == active/enabled
  check "exactly one scheduler leader verified" contains "${OUT}/cutover" "exactly one scheduler holds the leader lock"
  check "Nginx: new site on, old site off, others kept" test -L "${ROOT}/etc/nginx/sites-enabled/ai-club-platform.conf" -a ! -e "${ROOT}/etc/nginx/sites-enabled/ai-club" -a -L "${ROOT}/etc/nginx/sites-enabled/portfolio" -a -L "${ROOT}/etc/nginx/sites-enabled/default"
  check "verified pre-cutover backup" bash -c "ls -d '${ROOT}'/srv/ai-club/backups/aiclub-*-pre-cutover >/dev/null"
  check "no other unit touched" not grep -qE $'^systemctl\t(enable|disable|start|stop|restart) .*(postgresql|mysql|docker|ollama|anydesk|ssh|nginx\\.service)' "${LOG}"
  "${REPO}/scripts/cutover.sh" --rollback --approve --no-restart-dev >"${OUT}/rollback" 2>&1
  check "cutover rollback succeeds" test $? -eq 0 || tail -20 "${OUT}/rollback"
  check "  …legacy unit enabled again, production units off" test "$(cat "${STATE}/units/ai-club.service.enabled")/$(cat "${STATE}/units/ai-club-api.service.active")" == enabled/inactive
  check "  …old Nginx site back" test -L "${ROOT}/etc/nginx/sites-enabled/ai-club" -a ! -e "${ROOT}/etc/nginx/sites-enabled/ai-club-platform.conf"
}

t_backup_and_isolated_restore() {
  new_world backup; make_existing_db backup; legacy_env
  existing_setup >"${OUT}/setup" 2>&1 || { fail "setup"; return; }
  echo aiclub >>"${STATE}/users"
  : >"${LOG}"
  local rows_before; rows_before="$(db_psql -c "SELECT count(*) FROM job_runs")"
  local dbs_before; dbs_before="$(super_psql -c "SELECT string_agg(datname, ',' ORDER BY datname) FROM pg_database")"
  AICLUB_MODE=prod "${REPO}/scripts/backup.sh" --label check --verify-restore >"${OUT}/backup" 2>&1
  check "backup with isolated restore check passes" test $? -eq 0 || tail -20 "${OUT}/backup"
  check "  …restored into a scratch database" contains "${OUT}/backup" "Isolated restore check PASSED"
  check "  …row counts compared" contains "${OUT}/backup" "Row counts match the manifest"
  check "  …scratch database dropped, no database added or removed" test "$(super_psql -c "SELECT string_agg(datname, ',' ORDER BY datname) FROM pg_database")" == "${dbs_before}"
  check "  …the application database unchanged" test "$(db_psql -c "SELECT count(*) FROM job_runs")" == "${rows_before}"
  check "  …manifest records the target" grep -qE "\"target\":\"${DB_ROLE}@127.0.0.1:${TPORT}/${DB_NAME}\"" "${ROOT}"/srv/ai-club/backups/aiclub-*-check/manifest.json
  check "  …no password on any command line" not grep -qF -- "${DB_PW}" "${LOG}"
  check "  …restore used the least-privilege role, not postgres" not grep -qE $'^sudo\t.*postgres' "${LOG}"
  local dir; dir="$(ls -d "${ROOT}"/srv/ai-club/backups/aiclub-*-check)"
  printf 'x' >>"${dir}/db.dump"
  check "a tampered backup fails verification" not env AICLUB_MODE=prod "${REPO}/scripts/restore.sh" --isolated "${dir}"
}

t_first_deployment_failure() {
  new_world first; make_existing_db first; legacy_env
  existing_setup >"${OUT}/setup" 2>&1 || { fail "setup"; return; }
  echo aiclub >>"${STATE}/users"; echo active >"${STATE}/units/ai-club-api.service.active"
  export STUB_CURL_FAIL='health/(live|ready)'
  "${REPO}/scripts/deploy.sh" --ref origin/main --execute --confirm-production --artifact "$(make_artifact)" >"${OUT}/deploy" 2>&1
  check "a failing first deployment exits non-zero" test $? -ne 0
  check "  …says nothing was rolled back" contains "${OUT}/deploy" "There is no previous release, so nothing was rolled back"
  check "  …never claims a rollback" not grep -q "was rolled back to" "${OUT}/deploy"
  check "  …services stopped" test "$(cat "${STATE}/units/ai-club-api.service.active")" == inactive
  check "  …migrations not reverted, backup named" contains "${OUT}/deploy" "Database migrations were NOT reverted"
  unset STUB_CURL_FAIL
}

t_deployment_rollback() {
  new_world rollback; make_existing_db rollback; legacy_env
  existing_setup >"${OUT}/setup" 2>&1 || { fail "setup"; return; }
  echo aiclub >>"${STATE}/users"
  "${REPO}/scripts/deploy.sh" --ref origin/main --execute --confirm-production --artifact "$(make_artifact)" >"${OUT}/one" 2>&1 || { fail "first deploy"; tail -20 "${OUT}/one"; return; }
  local first; first="$(readlink -f "${ROOT}/srv/ai-club/current")"
  echo active >"${STATE}/units/ai-club-api.service.active"; echo enabled >"${STATE}/units/ai-club-api.service.enabled"
  sleep 1
  echo 2 >"${STATE}/curl_fail_count"   # the new release's health check fails; the rolled-back one passes
  "${REPO}/scripts/deploy.sh" --ref origin/main --execute --confirm-production --artifact "$(make_artifact)" >"${OUT}/two" 2>&1
  check "failing deployment exits non-zero" test $? -ne 0
  check "  …code rolled back to the previous release" test "$(readlink -f "${ROOT}/srv/ai-club/current")" == "${first}"
  check "  …reported as rolled back and healthy" contains "${OUT}/two" "that release passed its health check"
  sleep 1
  export STUB_CURL_FAIL='health/(live|ready)'
  "${REPO}/scripts/deploy.sh" --ref origin/main --execute --confirm-production --artifact "$(make_artifact)" >"${OUT}/three" 2>&1
  check "a rollback that fails too is reported as failed" contains "${OUT}/three" "AND the rollback"
  check "  …never as a successful rollback" not contains "${OUT}/three" "that release passed its health check"
  unset STUB_CURL_FAIL
  check "a commit that is not on origin/main is refused" bash -c "cd '${REPO}' && git checkout -qb side && git -c user.email=t@t -c user.name=t commit -qm x --allow-empty && ! '${REPO}/scripts/deploy.sh' --ref side --execute --confirm-production >/dev/null 2>&1; git checkout -q main"
  check "--expect-sha mismatch refused" not "${REPO}/scripts/deploy.sh" --ref origin/main --expect-sha 0123456789abcdef --execute --confirm-production
  check "an artifact from another commit refused" not "${REPO}/scripts/deploy.sh" --ref origin/main --execute --confirm-production --artifact "$(make_artifact 0000000000000000000000000000000000000000)"
}

t_repeated_installation() {
  new_world repeat; make_existing_db repeat; legacy_env
  existing_setup >"${OUT}/one" 2>&1 || { fail "first run"; tail -20 "${OUT}/one"; return; }
  local after_first; after_first="$(tree_state)"; : >"${LOG}"
  existing_setup >"${OUT}/two" 2>&1
  check "a second run succeeds" test $? -eq 0 || tail -20 "${OUT}/two"
  check "  …and changes no file" test "${after_first}" == "$(tree_state)"
  check "  …and makes no mutating call" test -z "$(grep -E $'^(systemctl\t(enable|start|restart|daemon-reload)|useradd)' "${LOG}")"
  "${REPO}/scripts/setup.sh" --prod --pg-port "${TPORT}" --db-name "${DB_NAME}" --db-user "${DB_ROLE}" --reuse-existing-db "${SETUP_COMMON[@]}" >"${OUT}/three" 2>&1
  check "without --migrate-env the migrated env is kept" contains "${OUT}/three" "left unchanged"
  local env="${ROOT}/etc/ai-club/production.env" secret
  secret="$(sed -n 's/^SESSION_SECRET=//p' "${env}")"
  sed -i -e 's/^DB_POOL_SIZE=.*/DB_POOL_SIZE=80/' -e 's/^DB_MAX_OVERFLOW=.*/DB_MAX_OVERFLOW=100/' "${env}"
  "${REPO}/scripts/setup.sh" --prod --pg-port "${TPORT}" --db-name "${DB_NAME}" --db-user "${DB_ROLE}" --reuse-existing-db "${SETUP_COMMON[@]}" >"${OUT}/resize" 2>&1
  check "pools larger than the free connections are resized" bash -c "grep -q 'resizing' '${OUT}/resize' && ! grep -q '^DB_POOL_SIZE=80$' '${env}'"
  check "  …keeping the session secret" contains "${env}" "SESSION_SECRET=${secret}"
  "${REPO}/scripts/setup.sh" --prod --pg-port 5999 --db-name "${DB_NAME}" --db-user "${DB_ROLE}" --reuse-existing-db "${SETUP_COMMON[@]}" >"${OUT}/four" 2>&1
  check "a port without a cluster is refused" contains "${OUT}/four" "No local PostgreSQL cluster on port 5999"
  check "protected old databases are refused" not "${REPO}/scripts/setup.sh" --prod --pg-port "${TPORT}" --db-name aiclub_db --db-user "${DB_ROLE}" --reuse-existing-db "${SETUP_COMMON[@]}"
}

t_connection_budget() {
  local tool="${SRC}/scripts/lib/envtool.py"
  check "shared server (100 connections, 8 used elsewhere) fits with smaller pools" bash -c "python3 -I '${tool}' budget --max-connections 100 --other-connections 8 --cpus 24 | grep -q '^API_WORKERS=4'"
  check "pools never exceed the free connections" bash -c "out=\$(python3 -I '${tool}' budget --max-connections 100 --other-connections 8 --cpus 24); peak=\$(sed -n 's/^PEAK_CONNECTIONS=//p' <<<\"\$out\"); free=\$(sed -n 's/^FREE_CONNECTIONS=//p' <<<\"\$out\"); ((peak <= free))"
  check "too few connections is an error, not a restart" bash -c "! python3 -I '${tool}' budget --max-connections 30 --other-connections 20 --cpus 4 2>&1 | grep -q API_WORKERS"
  check "a role connection limit is respected" bash -c "python3 -I '${tool}' budget --max-connections 500 --role-limit 40 --cpus 8 | awk -F= '/PEAK/ {exit !(\$2 <= 40)}'"
}

t_real_nginx_precedence() {
  command -v nginx >/dev/null || { note "skip: nginx not installed"; return 0; }
  local n="${W}/realnginx" port up; mkdir -p "${n}/snippets" "${n}/conf.d" "${n}/dist/assets" "${n}/logs"
  port="$(python3 -I -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')"
  up="$(python3 -I -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')"
  # Upstream: echoes the path and the headers Nginx forwarded.
  setsid python3 -I -c '
import json, sys
from http.server import BaseHTTPRequestHandler, HTTPServer
class H(BaseHTTPRequestHandler):
    def _reply(self):
        body = json.dumps({"upstream": True, "path": self.path, "headers": dict(self.headers)}).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    do_GET = do_POST = _reply
    def log_message(self, *a): pass
HTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()' "${up}" >/dev/null 2>&1 </dev/null &
  echo "$!" >>"${DUMMIES_FILE}"
  for f in ai-club-common.conf ai-club-proxy.conf ai-club-headers-repeat.conf ai-club-campus-networks.conf; do
    sed -e "s#/etc/nginx/snippets/#${n}/snippets/#g" -e "s#/srv/ai-club/current/frontend/dist#${n}/dist#g" -e "s#/var/log/nginx/#${n}/logs/#g" "${SRC}/deploy/nginx/${f}" >"${n}/snippets/${f}"
  done
  sed -e "s#/etc/nginx/snippets/#${n}/snippets/#g" -e "s#server 127.0.0.1:8000;#server 127.0.0.1:${up};#" "${SRC}/deploy/nginx/ai-club-ratelimit.conf" >"${n}/conf.d/ratelimit.conf"
  (export AICLUB_SYSROOT="${W}/nosys"; mkdir -p "${W}/nosys"; "${SRC}/scripts/nginx-site.sh" render --server-name 192.168.76.17 --server-name 10.10.16.197 --http) \
    | sed -e "s#/etc/nginx/snippets/#${n}/snippets/#g" -e "s#listen 80;#listen 127.0.0.1:${port};#" -e '/listen \[::\]:80;/d' -e "s#root /var/www/certbot#root ${n}/dist#" >"${n}/site.conf"
  echo '<!doctype html><div id="root"></div>' >"${n}/dist/index.html"; echo 'console.log(1)' >"${n}/dist/assets/app.js"; printf 'PNG' >"${n}/dist/logo.png"
  cat >"${n}/nginx.conf" <<EOF
worker_processes 1;
pid ${n}/nginx.pid;
error_log ${n}/logs/error.log warn;
events { worker_connections 64; }
http {
  include /etc/nginx/mime.types;
  access_log off;
  client_body_temp_path ${n}/tmp_body; proxy_temp_path ${n}/tmp_proxy; fastcgi_temp_path ${n}/tmp_fcgi; uwsgi_temp_path ${n}/tmp_uwsgi; scgi_temp_path ${n}/tmp_scgi;
  include ${n}/conf.d/ratelimit.conf;
  server { listen 127.0.0.1:${port} default_server; server_name _; return 444; }
  include ${n}/site.conf;
}
EOF
  check "nginx -t accepts the production configuration" nginx -t -q -p "${n}" -c "${n}/nginx.conf" -e "${n}/logs/error.log"
  nginx -p "${n}" -c "${n}/nginx.conf" -e "${n}/logs/error.log" || { fail "nginx did not start"; cat "${n}/logs/error.log"; return; }
  sleep 0.5
  local base="http://127.0.0.1:${port}" lan=(-H "Host: 192.168.76.17")
  get() { curl -s --max-time 5 "${lan[@]}" "$@"; }
  check "uploaded media with an image extension reaches the API" bash -c "curl -s -H 'Host: 192.168.76.17' '${base}/api/v1/media/abc.png' | grep -q '\"path\": \"/api/v1/media/abc.png\"'"
  check "assessment paths with extensions reach the API" bash -c "curl -s -H 'Host: 192.168.76.17' '${base}/api/v1/student/attempts/a/b.webp' | grep -q '\"upstream\": true'"
  check "static images still served from disk" test "$(get "${base}/logo.png")" == PNG
  check "assets served with immutable caching" bash -c "curl -sI -H 'Host: 192.168.76.17' '${base}/assets/app.js' | grep -qi 'immutable'"
  check "client-sent X-Request-Start is replaced by Nginx's arrival stamp" bash -c "curl -s -H 'Host: 192.168.76.17' -H 'X-Request-Start: t=1' '${base}/api/v1/health/ready' | grep -qE '\"X-Request-Start\": \"t=1[0-9]{9}\\.[0-9]{3}\"'"
  check "client-sent X-Forwarded-For is replaced by the real address" bash -c "curl -s -H 'Host: 192.168.76.17' -H 'X-Forwarded-For: 6.6.6.6' '${base}/api/v1/health/ready' | grep -q '\"X-Forwarded-For\": \"127.0.0.1\"'"
  check "second LAN address served" bash -c "curl -s -H 'Host: 10.10.16.197' '${base}/' | grep -q 'id=\"root\"'"
  check "a public address (Host 14.102.45.138) is not served by the site" bash -c "! curl -s -H 'Host: 14.102.45.138' '${base}/' | grep -q 'id=\"root\"'"
  check "security headers on API responses" bash -c "curl -sI -H 'Host: 192.168.76.17' '${base}/api/v1/health/ready' | grep -qi '^content-security-policy'"
  check "/sitemap.xml is generated by the API" bash -c "curl -s -H 'Host: 192.168.76.17' '${base}/sitemap.xml' | grep -q '\"path\": \"/api/v1/public/sitemap.xml\"'"
  check "/robots.txt is generated by the API" bash -c "curl -s -H 'Host: 192.168.76.17' '${base}/robots.txt' | grep -q '\"path\": \"/api/v1/public/robots.txt\"'"
  check "a report address reloads the app (SPA fallback)" bash -c "curl -s -H 'Host: 192.168.76.17' '${base}/news/reports/daily-2026-12-08' | grep -q 'id=\"root\"'"
  local codes; codes="$(for _ in $(seq 1 30); do curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Host: 192.168.76.17' -b 'aiclub_csrf=same' "${base}/api/v1/auth/login"; done | sort | uniq -c | tr '\n' ' ')"
  check "sign-in rate limit returns 429 after the burst (${codes})" grep -q 429 <<<"${codes}"
  kill "$(cat "${n}/nginx.pid")" 2>/dev/null || true
}

t_shell_quality() {
  local f bad=0
  for f in "${SRC}"/scripts/*.sh "${SRC}"/scripts/lib/*.sh "${SRC}"/tests/deploy/run.sh "${SRC}"/tests/deploy/stubs/*; do bash -n "${f}" || { fail "syntax: ${f}"; bad=1; }; done
  ((bad)) || note "ok   bash -n on every script"
  if command -v shellcheck >/dev/null; then check "shellcheck" shellcheck -x -P SCRIPTDIR "${SRC}"/scripts/*.sh "${SRC}"/scripts/lib/*.sh
  else note "skip shellcheck (not installed; CI runs it)"; fi
  check "no script hard-codes port 5432 for the platform database" bash -c "! grep -nE '127\.0\.0\.1:5432|localhost:5432' '${SRC}'/scripts/*.sh '${SRC}'/scripts/lib/*.sh"
  check "no script restarts PostgreSQL without approval" bash -c "! grep -nE 'systemctl (restart|reload) postgresql' '${SRC}'/scripts/*.sh | grep -v approve_pg_restart"
  check "no script removes the default Nginx site" bash -c "! grep -nE 'rm .*sites-enabled/default' '${SRC}'/scripts/*.sh"
}

t_preflight_read_only() {
  new_world pre; make_existing_db pre; legacy_env
  existing_setup >"${OUT}/setup" 2>&1 || { fail "setup"; return; }
  local before; before="$(tree_state)"; : >"${LOG}"
  "${REPO}/scripts/preflight.sh" --pg-port "${TPORT}" >"${OUT}/pre" 2>&1
  check "lists the cluster as VERSION/NAME" contains "${OUT}/pre" "16/main port ${TPORT} online"
  check "finds the online cluster on the given port" contains "${OUT}/pre" "PASS  a cluster is online on port ${TPORT}"
  check "pinned env reports no conflicting settings" contains "${OUT}/pre" "PASS  no duplicate or conflicting database settings"
  "${REPO}/scripts/preflight.sh" --pg-port 5999 >"${OUT}/pre-wrong" 2>&1
  check "a port with no cluster fails" contains "${OUT}/pre-wrong" "FAIL  no online cluster on port 5999"
  STUB_PG_STATUS=down "${REPO}/scripts/preflight.sh" --pg-port "${TPORT}" >"${OUT}/pre-down" 2>&1
  check "a stopped cluster fails" contains "${OUT}/pre-down" "FAIL  no online cluster on port ${TPORT}"
  check "preflight changes nothing on disk" test "${before}" == "$(tree_state)"
  check "preflight makes no mutating system call" test -z "$(mutating_calls)"
}

CASES=(shell_quality connection_budget dry_run_changes_nothing fresh_installation existing_database_reuse incorrect_target_rejected
  environment_migration nginx_preservation_and_lan duplicate_default_server port_8000_conflict legacy_service_cutover
  backup_and_isolated_restore first_deployment_failure deployment_rollback repeated_installation real_nginx_precedence preflight_read_only)
for c in "${CASES[@]}"; do run_case "${c}"; done
printf '\n%d passed, %d failed\n' "${PASSED}" "${FAILED}"
((FAILED == 0)) || { printf 'failed: %s\n' "${FAILURES[*]}"; exit 1; }
