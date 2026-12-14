#!/usr/bin/env bash
# Wait until PostgreSQL accepts the application's own connection (DATABASE_URL from the environment file).
# Used as ExecStartPre= by the LAN systemd units, so the API and the scheduler never start before the database.
# Usage: scripts/lan-wait-db.sh [ENV_FILE] [TIMEOUT_SECONDS]   Prints no connection details.
set -Eeuo pipefail
repo="$(cd "$(dirname "$0")/.." && pwd)"
env_file="${1:-${ENV_FILE:-${repo}/.env.development}}"
timeout="${2:-120}"
cd "${repo}/backend"
ENV_FILE="${env_file}" PYTHONPATH=. exec "${repo}/backend/.venv/bin/python" - "${timeout}" <<'PY'
import re, sys, time
import psycopg
from app.core.config import settings

url = re.sub(r"^postgresql\+\w+://", "postgresql://", settings.database_url)
deadline = time.monotonic() + float(sys.argv[1])
attempt = 0
while True:
    attempt += 1
    try:
        with psycopg.connect(url, connect_timeout=5) as conn:
            conn.execute("SELECT 1")
        print(f"database ready after {attempt} attempt(s)", flush=True)
        sys.exit(0)
    except Exception as exc:  # noqa: BLE001 - any failure means "not ready yet"
        if time.monotonic() >= deadline:
            print(f"database not ready: {type(exc).__name__}", file=sys.stderr, flush=True)
            sys.exit(1)
        if attempt == 1 or attempt % 10 == 0:
            print(f"waiting for the database ({type(exc).__name__})", flush=True)
        time.sleep(2)
PY
