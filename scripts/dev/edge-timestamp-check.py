#!/usr/bin/env python3
"""Checks the X-Request-Start arrival stamp through the real Nginx configuration.

Runs Nginx 1.24 (the Ubuntu 24.04 version) in Docker with host networking and the files from deploy/nginx,
rendered the way scripts/setup.sh renders them. Uses a scratch database on the isolated test cluster (never the
application database) and synthetic accounts.

A. Echo upstream: whatever a client sends, the API receives exactly one X-Request-Start, set by Nginx to the
   current time, on every proxied location (general API, sign-in, examination).
B. Real API behind Nginx (TRUST_EDGE_REQUEST_START=true): an expired access code sent with a forged old stamp
   is refused through Nginx; the same request sent directly to uvicorn, bypassing Nginx, is accepted. So
   the protection comes from Nginx overwriting the header, and the stamp is honoured when it is genuine.

Usage: uv --directory backend run python ../scripts/dev/edge-timestamp-check.py
"""

import asyncio
import http.server
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from datetime import datetime
from pathlib import Path

import httpx
import psycopg

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests/load"))
sys.path.insert(0, str(ROOT / "backend"))
import exam_load as harness  # noqa: E402

NGINX_IMAGE = "nginx:1.24"
results: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    results.append((name, ok, detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}{'  (' + detail + ')' if detail else ''}", flush=True)


class Echo(http.server.BaseHTTPRequestHandler):
    def _reply(self) -> None:
        length = int(self.headers.get("Content-Length") or 0)
        if length:
            self.rfile.read(length)
        body = json.dumps({"x_request_start": self.headers.get_all("X-Request-Start") or []}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    do_GET = do_POST = _reply

    def log_message(self, *args) -> None:
        pass


def render_nginx(directory: Path, listen: int, upstream: int) -> None:
    source = ROOT / "deploy/nginx"
    (directory / "conf.d").mkdir(parents=True)
    (directory / "snippets").mkdir()
    for name in ("ai-club-common.conf", "ai-club-proxy.conf", "ai-club-headers-repeat.conf"):
        shutil.copy(source / name, directory / "snippets" / name)
    ratelimit = (source / "ai-club-ratelimit.conf").read_text().replace("server 127.0.0.1:8000;", f"server 127.0.0.1:{upstream};")
    (directory / "conf.d/ai-club-ratelimit.conf").write_text(ratelimit)
    site = (source / "ai-club-http.conf.template").read_text().replace("__DOMAIN__", "_")
    site = re.sub(r"listen (\[::\]:)?80 default_server;", lambda m: f"listen {m.group(1) or ''}{listen} default_server;", site)
    (directory / "conf.d/ai-club.conf").write_text(site)


def start_nginx(directory: Path, name: str) -> None:
    subprocess.run(["docker", "rm", "-f", name], capture_output=True, check=False)  # noqa: S603, S607
    subprocess.run(  # noqa: S603
        [  # noqa: S607
            "docker",
            "run",
            "-d",
            "--rm",
            "--name",
            name,
            "--network",
            "host",
            "-v",
            f"{directory}/conf.d:/etc/nginx/conf.d:ro",
            "-v",
            f"{directory}/snippets:/etc/nginx/snippets:ro",
            NGINX_IMAGE,
        ],
        check=True,
        capture_output=True,
    )


def wait_http(url: str, seconds: int = 60) -> None:
    for _ in range(seconds * 4):
        try:
            httpx.get(url, timeout=1)
            return
        except httpx.HTTPError:
            time.sleep(0.25)
    raise SystemExit(f"not reachable: {url}")


def stamp_seconds(values: list[str]) -> float | None:
    match = re.fullmatch(r"t=(\d+\.\d+)", values[0]) if len(values) == 1 else None
    return float(match.group(1)) if match else None


def part_a(work: Path) -> None:
    echo_port, nginx_port = harness.free_port(), harness.free_port()
    server = http.server.ThreadingHTTPServer(("127.0.0.1", echo_port), Echo)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    render_nginx(work / "echo", nginx_port, echo_port)
    start_nginx(work / "echo", "aiclub-edge-echo")
    try:
        base = f"http://127.0.0.1:{nginx_port}"
        wait_http(base + "/api/v1/health")
        forged_variants = {
            "no header": [],
            "forged old stamp": [("X-Request-Start", "t=1000000000.000")],
            "two forged stamps": [("X-Request-Start", "t=1000000000.000"), ("X-Request-Start", "t=1000000001.000")],
            "forged lower-case name": [("x-request-start", "t=1000000000.000")],
        }
        for location, method, path in (
            ("API", "GET", "/api/v1/health"),
            ("sign-in", "POST", "/api/v1/auth/login"),
            ("examination", "GET", "/api/v1/student/attempts/x"),
        ):
            for label, headers in forged_variants.items():
                sent = time.time()
                response = httpx.request(method, base + path, headers=headers, content=b"{}" if method == "POST" else None)
                values = response.json()["x_request_start"]
                value = stamp_seconds(values)
                ok = value is not None and abs(value - sent) < 2
                check(f"{location}: {label} -> exactly one Nginx stamp at the current time", ok, f"received {values}")
    finally:
        subprocess.run(["docker", "rm", "-f", "aiclub-edge-echo"], capture_output=True, check=False)  # noqa: S607
        server.shutdown()


async def exchange(nginx_base: str, direct_base: str, db_url: str, admin_member: str, student_member: str) -> None:
    from app.services.assessments import access_codes

    admin = harness.Session(nginx_base)
    await admin.prepare()
    (await admin.send("POST", "/api/v1/auth/login", json={"identifier": admin_member, "password": harness.PASSWORD})).raise_for_status()
    assessment_id = await harness.create_assessment(admin, 3, "Edge stamp check")
    with psycopg.connect(db_url) as conn:
        secret = conn.execute("SELECT access_code_secret FROM assessments WHERE id = %s", (assessment_id,)).fetchone()[0]

    # 15-45 s into a window, the previous window's code is expired (past the 10 s grace) but was valid at an
    # arrival 30 s before this window began.
    seconds_into_window = time.time() % 60
    if not 15 <= seconds_into_window <= 45:
        await asyncio.sleep((15 - seconds_into_window) % 60 + 0.5)
    now = time.time()
    expired_code = access_codes.code_for(secret, int(now) // 60 - 1)
    forged = {"X-Request-Start": f"t={now - (now % 60) - 30:.3f}"}

    path = f"/api/v1/student/assessments/{assessment_id}/start"
    sessions = [admin]
    for label, base, expected in (
        ("through Nginx: expired code with a forged old stamp is refused", nginx_base, 403),
        ("bypassing Nginx: the same stamp is honoured (shows Nginx is what protects it)", direct_base, 200),
    ):
        session = harness.Session(base)
        sessions.append(session)
        await session.prepare()
        login = await session.send("POST", "/api/v1/auth/login", json={"identifier": student_member, "password": harness.PASSWORD})
        login.raise_for_status()
        response = await session.http.post(path, json={"access_code": expired_code}, headers={"X-CSRF-Token": session.csrf, **forged})
        code = response.json().get("code") if response.status_code == 403 else None
        check(label, response.status_code == expected and (expected != 403 or code == "INVALID_ACCESS_CODE"), str(response.status_code))
    for session in sessions:
        await session.close()


def part_b(work: Path) -> None:
    admin_url = harness.env_file_value(ROOT / ".local-runtime/pg-test/test.env", "TEST_DATABASE_ADMIN_URL")
    if ":5433/" in admin_url:
        raise SystemExit("Refusing to run against the application database port")
    db_name = f"aiclub_edge_{datetime.now():%Y%m%d%H%M%S}"
    db_url = admin_url.rsplit("/", 1)[0] + "/" + db_name
    with psycopg.connect(admin_url, autocommit=True) as conn:
        conn.execute(f'CREATE DATABASE "{db_name}"')
    api_port, nginx_port = harness.free_port(), harness.free_port()
    nginx_base, direct_base = f"http://127.0.0.1:{nginx_port}", f"http://127.0.0.1:{api_port}"
    env = {
        **os.environ,
        "DATABASE_URL": db_url,
        "ALEMBIC_DATABASE_URL": db_url,
        "APP_ENV": "development",
        "SESSION_SECRET": os.urandom(32).hex(),
        "ALLOWED_ORIGINS": harness.ORIGIN,
        "RUN_JOBS": "false",
        "TRUST_EDGE_REQUEST_START": "true",
        "ENV_FILE": str(work / "none.env"),
        "STORAGE_ROOT": str(work / "storage"),
    }
    server = None
    try:
        subprocess.run(["uv", "run", "--quiet", "alembic", "upgrade", "head"], cwd=harness.BACKEND, env=env, check=True)  # noqa: S607
        admin_member, (student_member,) = harness.seed_users(db_url, 1)
        with open(work / "api.log", "w") as log:
            server = subprocess.Popen(  # noqa: S603
                [  # noqa: S607
                    "uv",
                    "run",
                    "--quiet",
                    "uvicorn",
                    "app.main:app",
                    "--host",
                    "127.0.0.1",
                    "--port",
                    str(api_port),
                    "--workers",
                    "1",
                    "--proxy-headers",
                    "--forwarded-allow-ips",
                    "127.0.0.1",
                    "--log-level",
                    "warning",
                ],
                cwd=harness.BACKEND,
                env=env,
                stdout=log,
                stderr=subprocess.STDOUT,
            )
        wait_http(direct_base + "/api/v1/health")
        render_nginx(work / "api", nginx_port, api_port)
        start_nginx(work / "api", "aiclub-edge-api")
        wait_http(nginx_base + "/api/v1/health")
        asyncio.run(exchange(nginx_base, direct_base, db_url, admin_member, student_member))
    finally:
        subprocess.run(["docker", "rm", "-f", "aiclub-edge-api"], capture_output=True, check=False)  # noqa: S607
        if server:
            server.terminate()
            server.wait(timeout=30)
        with psycopg.connect(admin_url, autocommit=True) as conn:
            conn.execute(f'DROP DATABASE IF EXISTS "{db_name}" WITH (FORCE)')


def main() -> int:
    with tempfile.TemporaryDirectory(prefix="aiclub-edge-") as tmp:
        work = Path(tmp)
        part_a(work)
        part_b(work)
    failed = [name for name, ok, _ in results if not ok]
    print(f"edge timestamp checks: {len(results) - len(failed)} passed, {len(failed)} failed", flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
