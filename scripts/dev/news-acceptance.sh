#!/usr/bin/env bash
# Real end-to-end acceptance of news collection and technology reports, on a disposable database on the isolated
# test cluster (never the application database). Real reviewed publisher feeds are collected over the network; no
# report provider is configured, so reports are deterministic headline digests and nothing is sent to an LLM.
#
# Steps: migrate a scratch database; create an administrator, a student and a synthetic assessment; enable every
# reviewed source; run a full research collection twice (the second run proves duplicates are not stored again);
# generate daily, weekly, monthly, category and research reports; validate their citations; review, approve and
# publish; check the public site, the signed-in student portal and that drafts stay private; restart the API and
# check persistence; run the scheduled generation twice (no duplicate reports); compare the assessment data.
#
# Usage: scripts/dev/news-acceptance.sh [--keep-db] [--out FILE]
#   The JSON result (counts, source URLs, outcomes) is written to FILE (default .local-runtime/news-acceptance.json).
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/../lib/common.sh"
keep_db=0; out="${RUNTIME_DIR}/news-acceptance.json"
while (($#)); do
  case "$1" in
    --keep-db) keep_db=1 ;;
    --out) out="$2"; shift ;;
    *) die "Unknown option $1" ;;
  esac; shift
done
require_cmd uv psql curl openssl
load_env_file "${RUNTIME_DIR}/pg-test/test.env"
[[ -n "${TEST_DATABASE_ADMIN_URL:-}" ]] || die "Run scripts/test-db.sh init first"
[[ "${TEST_DATABASE_ADMIN_URL}" != *":5433/"* ]] || die "Refusing to use the application database port"
"$(dirname "$0")/../test-db.sh" start >/dev/null

free_port() { python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()'; }
db="aiclub_news_accept_$(date +%Y%m%d%H%M%S)"
url="${TEST_DATABASE_ADMIN_URL%/*}/${db}"
api_port="$(free_port)"
work="$(mktemp -d)"; chmod 700 "${work}"
api_pid=""
stop_api() {
  if [[ -n "${api_pid}" ]]; then kill -TERM -- "-${api_pid}" 2>/dev/null || true; wait "${api_pid}" 2>/dev/null || true; api_pid=""; fi
}
# shellcheck disable=SC2317,SC2329  # invoked by the EXIT trap
teardown() {
  local code=$?
  stop_api
  if ((keep_db)); then warn "Kept database ${db}"; else psql "${TEST_DATABASE_ADMIN_URL}" -XAtqc "DROP DATABASE IF EXISTS ${db} WITH (FORCE)" >/dev/null 2>&1 || true; fi
  if ((code)); then cp -- "${work}/api.log" "${RUNTIME_DIR}/news-acceptance-api.log" 2>/dev/null && warn "API log kept in ${RUNTIME_DIR}/news-acceptance-api.log"; fi
  rm -rf -- "${work}"
}
trap teardown EXIT

psql "${TEST_DATABASE_ADMIN_URL}" -XAtqc "CREATE DATABASE ${db}"
SESSION_SECRET="$(openssl rand -hex 32)"; NEWS_CRON_SECRET="$(openssl rand -hex 32)"
export ONLINE_DATABASE_URL="" DATABASE_URL="${url}" ALEMBIC_DATABASE_URL="${url}" APP_ENV=development ENV_FILE="${work}/none.env" \
       SESSION_SECRET NEWS_CRON_SECRET ALLOWED_ORIGINS="http://127.0.0.1:${api_port}" STORAGE_ROOT="${work}/storage" RUN_JOBS=false \
       NEWS_REPORT_PROVIDER=none BACKUP_DIRECTORY="${work}/backups"
unset VIRTUAL_ENV
log "Migrating ${db}"
uv --directory "${REPO_ROOT}/backend" run --quiet alembic upgrade head >/dev/null

ACC_ADMIN_PASSWORD="Adm-$(openssl rand -hex 10)"; ACC_STUDENT_PASSWORD="Stu-$(openssl rand -hex 10)"
export ACC_ADMIN_PASSWORD ACC_STUDENT_PASSWORD
uv --directory "${REPO_ROOT}/backend" run --quiet python - <<'PY'
import os, uuid
from datetime import UTC, datetime
import psycopg
from app.core.security import hash_node_scrypt

now = datetime.now(UTC)
with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
    for member, email, name, password, role, role_key, permissions in [
        ("ACC-ADMIN", "acc-admin@acc.invalid", "Acceptance Administrator", os.environ["ACC_ADMIN_PASSWORD"], "admin", "super_admin", '["platform:super-admin"]'),
        ("ACC-STUDENT", "acc-student@acc.invalid", "Acceptance Student", os.environ["ACC_STUDENT_PASSWORD"], "student", "student", "[]"),
    ]:
        user_id = str(uuid.uuid4())
        conn.execute("""INSERT INTO users (id, member_id, email, name, password_hash, role, role_key, status, permissions,
                        must_change_password, created_at, updated_at)
                        VALUES (%s, %s, %s, %s, %s, %s, %s, 'active', %s, FALSE, %s, %s)""",
                     (user_id, member, email, name, hash_node_scrypt(password), role, role_key, permissions, now, now))
        if role == "student":
            conn.execute("""INSERT INTO student_profiles (user_id, academic_year, department, batch, section, created_at, updated_at)
                            VALUES (%s, 2, 'AI', '2024-2028', 'A', %s, %s)""", (user_id, now, now))
PY

start_api() {
  (
    cd "${REPO_ROOT}/backend" || exit 1
    exec setsid uv run --quiet uvicorn app.main:app --host 127.0.0.1 --port "${api_port}" --workers 2 --log-level warning >>"${work}/api.log" 2>&1
  ) &
  api_pid=$!
  wait_http "http://127.0.0.1:${api_port}/api/v1/health/ready" 60 || { cat "${work}/api.log"; die "API did not start"; }
}
log "Starting FastAPI on ${api_port}"
start_api

state="${work}/state.json"
driver() { ACC_BASE="http://127.0.0.1:${api_port}" ACC_STATE="${state}" ACC_OUT="${out}" uv --directory "${REPO_ROOT}/backend" run --quiet python "${REPO_ROOT}/scripts/dev/news_acceptance.py" "$1"; }
log "Phase 1: collection, reports, review and publication"
driver before
log "Restarting the API"
stop_api; start_api
log "Phase 2: persistence, scheduled generation and assessment integrity"
driver after
ok "Acceptance passed; results in ${out}"
