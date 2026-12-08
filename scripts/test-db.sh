#!/usr/bin/env bash
# Isolated native PostgreSQL cluster for tests (never the application database).
# Usage: scripts/test-db.sh init|start|stop|status|clean-orphans
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
DIR="${RUNTIME_DIR}/pg-test"; DATA="${DIR}/data"; PORT="${TEST_PG_PORT:-5434}"
require_cmd initdb pg_ctl psql openssl

init() {
  [[ -d "${DATA}" ]] && { ok "Test cluster already initialised (${DATA})"; return; }
  mkdir -p "${DIR}"; umask 077
  openssl rand -hex 16 >"${DIR}/.superpw"
  initdb -D "${DATA}" -U aiclub_test_super --pwfile="${DIR}/.superpw" -A scram-sha-256 -E UTF8 --locale=C.UTF-8 >/dev/null
  cat >>"${DATA}/postgresql.conf" <<CONF
listen_addresses = '127.0.0.1'
port = ${PORT}
unix_socket_directories = '${DIR}'
max_connections = 300
shared_buffers = 256MB
timezone = 'UTC'
CONF
  start
  local tpw; tpw="$(openssl rand -hex 16)"
  # Statements on stdin: the password never appears in the process list.
  PGPASSWORD="$(cat "${DIR}/.superpw")" psql -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "${PORT}" -U aiclub_test_super -d postgres <<SQL
CREATE ROLE aiclub_test LOGIN PASSWORD '${tpw}' NOSUPERUSER CREATEDB NOCREATEROLE NOREPLICATION;
CREATE DATABASE aiclub_test OWNER aiclub_test;
SQL
  printf 'TEST_DATABASE_URL=postgresql://aiclub_test:%s@127.0.0.1:%s/aiclub_test\nTEST_DATABASE_ADMIN_URL=postgresql://aiclub_test:%s@127.0.0.1:%s/postgres\n' \
    "${tpw}" "${PORT}" "${tpw}" "${PORT}" >"${DIR}/test.env"
  ok "Test cluster ready on 127.0.0.1:${PORT} (credentials in ${DIR}/test.env)"
}
start() {
  [[ -d "${DATA}" ]] || die "Run scripts/test-db.sh init first"
  pg_ctl -D "${DATA}" status >/dev/null 2>&1 && { ok "Test cluster running"; return; }
  pg_ctl -D "${DATA}" -l "${DIR}/server.log" -w start >/dev/null && ok "Test cluster started on ${PORT}"
}
stop() {
  [[ -d "${DATA}" ]] || return 0
  if pg_ctl -D "${DATA}" -m fast -w stop >/dev/null 2>&1; then ok "Test cluster stopped"; fi
}
status() { pg_ctl -D "${DATA}" status 2>/dev/null | head -1 || echo "not initialised"; }
clean_orphans() {
  load_env_file "${DIR}/test.env"
  local dbs; dbs="$(psql "${TEST_DATABASE_ADMIN_URL}" -XAtqc "SELECT datname FROM pg_database WHERE datname LIKE 'aiclub_pytest_%'")"
  for db in ${dbs}; do
    # Names are aiclub_pytest_<pid>_<rand>; never drop a database whose test run is still alive.
    pid="${db#aiclub_pytest_}"; pid="${pid%%_*}"
    if [[ "${pid}" =~ ^[0-9]+$ ]] && kill -0 "${pid}" 2>/dev/null; then log "skip ${db} (pytest pid ${pid} running)"; continue; fi
    # No FORCE: a database with live connections is left alone.
    if run psql "${TEST_DATABASE_ADMIN_URL}" -Xqc "DROP DATABASE IF EXISTS \"${db}\"" 2>/dev/null; then ok "dropped ${db}"; else warn "kept ${db} (in use)"; fi
  done
}
case "${1:-status}" in
  init) init ;; start) start ;; stop) stop ;; status) status ;; clean-orphans) clean_orphans ;;
  *) die "Usage: $0 init|start|stop|status|clean-orphans" ;;
esac
