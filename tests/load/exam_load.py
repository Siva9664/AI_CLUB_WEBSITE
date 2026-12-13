# ruff: noqa: ASYNC110, ASYNC210, ASYNC220, ASYNC221, ASYNC230, ASYNC251 - one-time harness setup in main(), before any measured load
"""Staged examination load test against a real multi-worker FastAPI + native PostgreSQL stack.

Never touches the application database: it creates a scratch database on the isolated test cluster
(.local-runtime/pg-test, created by scripts/test-db.sh), migrates it, seeds synthetic accounts, starts
uvicorn on a free port and drives complete examination sessions over HTTP:

    login -> start with the live 6-digit code (plus a concurrent duplicate start) -> load attempt
    -> autosave every answer -> submit (with Idempotency-Key, sent twice)

After each stage it verifies in PostgreSQL that every acknowledged answer is stored, that each student
has exactly one attempt, and that every attempt was submitted and graded. It samples server CPU/RSS,
database connections and lock waits while the stage runs.

Usage (from the repository root):
    uv --directory backend run python ../tests/load/exam_load.py [--stages 10,25,50,100,250,500]
        [--workers 4] [--questions 30] [--keep-db]
Results: .local-runtime/load/<timestamp>/results.json and summary.md
"""

import argparse
import asyncio
import json
import os
import random
import re
import secrets
import shutil
import signal
import socket
import statistics
import subprocess
import sys
import time
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import psycopg

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
ORIGIN = "http://127.0.0.1:5174"
NGINX_IMAGE = "nginx:1.24"  # the Nginx version of Ubuntu 24.04
CLIENT_STAMPS = True  # stamp X-Request-Start in the client when there is no Nginx in front (--via-nginx turns it off)
PASSWORD = "Load-Test-" + secrets.token_urlsafe(9)


def env_file_value(path: Path, key: str) -> str:
    for line in path.read_text().splitlines():
        if line.startswith(key + "="):
            return line.split("=", 1)[1].strip().strip("'\"")
    raise SystemExit(f"{key} missing in {path}; run scripts/test-db.sh init")


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    index = min(len(ordered) - 1, max(0, round(pct / 100 * (len(ordered) - 1))))
    return ordered[index]


class Stats:
    def __init__(self) -> None:
        self.latency: dict[str, list[float]] = {}
        self.errors: dict[str, int] = {}
        self.retries: dict[str, int] = {}
        self.error_samples: list[str] = []

    def add(self, kind: str, seconds: float, ok: bool, detail: str = "") -> None:
        self.latency.setdefault(kind, []).append(seconds * 1000)
        if not ok:
            self.errors[kind] = self.errors.get(kind, 0) + 1
            if len(self.error_samples) < 15:
                self.error_samples.append(f"{kind}: {detail[:200]}")


BUSY = (429, 503)
CLIENT_ATTEMPTS, CLIENT_MAX_WAIT = 5, 8.0


async def timed(stats: Stats, kind: str, make, expect=(200, 201)):
    """Sends ``make()`` like the browser does: a busy answer (503 SERVER_BUSY or a proxy 429) is retried after
    Retry-After (or 1, 2, 4 s) with jitter, up to five attempts. Retries are counted separately; only a request
    that still fails counts as an error. Latency covers the whole exchange, waits included."""
    started = time.perf_counter()
    for attempt in range(1, CLIENT_ATTEMPTS + 1):
        try:
            response = await make()
        except Exception as exc:  # network errors count as failures
            stats.add(kind, time.perf_counter() - started, False, repr(exc))
            return None
        hinted = float(response.headers.get("Retry-After") or 2 ** (attempt - 1))
        if response.status_code in BUSY and attempt < CLIENT_ATTEMPTS and hinted <= CLIENT_MAX_WAIT:
            stats.retries[kind] = stats.retries.get(kind, 0) + 1
            await asyncio.sleep(hinted * random.uniform(0.75, 1.25))  # noqa: S311 - jitter, not security sensitive
            continue
        break
    ok = response.status_code in expect
    stats.add(kind, time.perf_counter() - started, ok, f"{response.status_code} {response.text}")
    return response if ok else None


class Session:
    """Cookie + CSRF aware client, like the SPA."""

    def __init__(self, base: str) -> None:
        self.http = httpx.AsyncClient(base_url=base, timeout=60, headers={"Origin": ORIGIN})
        self.csrf = ""

    async def prepare(self, stats: "Stats | None" = None) -> bool:
        """Fetches the CSRF token. With ``stats`` the request is timed and a busy answer (for example Nginx's
        429 when many students share one address) is retried like every other request, as a student would
        press "retry" on the sign-in page; it counts as an error only if it still fails."""
        if stats is None:
            response = await self.http.get("/api/v1/auth/csrf")
            response.raise_for_status()
        else:
            response = await timed(stats, "csrf", lambda: self.http.get("/api/v1/auth/csrf"))
            if response is None:
                return False
        self.csrf = response.json()["csrfToken"]
        return True

    def send(self, method: str, url: str, **kwargs):
        # Production has Nginx in front, which stamps the arrival time (X-Request-Start). Without --via-nginx
        # the load test talks to uvicorn directly, so the client stamps the moment it sends (same machine).
        stamp = {"X-Request-Start": f"t={time.time():.3f}"} if CLIENT_STAMPS else {}
        headers = {"X-CSRF-Token": self.csrf, **stamp, **kwargs.pop("headers", {})}
        return self.http.request(method, url, headers=headers, **kwargs)

    async def close(self) -> None:
        await self.http.aclose()


START_MIN_AVAILABLE_MB = 700  # do not start a stage below this
ABORT_AVAILABLE_MB = 300  # abort a running stage below this (protects the rest of the machine)


def mem_available_mb() -> int:
    for line in Path("/proc/meminfo").read_text().splitlines():
        if line.startswith("MemAvailable:"):
            return int(line.split()[1]) // 1024
    return 0


class Sampler:
    def __init__(self, server_pid: int, db_url: str, db_name: str) -> None:
        self.server_pid, self.db_url, self.db_name = server_pid, db_url, db_name
        self.samples: list[dict] = []
        self._stop = asyncio.Event()
        self.abort = asyncio.Event()

    def _pids(self) -> list[int]:
        out = subprocess.run(["ps", "-o", "pid=", "-s", str(self.server_pid)], capture_output=True, text=True).stdout  # noqa: S603,S607
        return [int(p) for p in out.split()]

    @staticmethod
    def _proc(pid: int) -> tuple[int, int]:
        try:
            stat = Path(f"/proc/{pid}/stat").read_text().rsplit(") ", 1)[1].split()
            rss_pages = int(Path(f"/proc/{pid}/statm").read_text().split()[1])
            return int(stat[11]) + int(stat[12]), rss_pages * os.sysconf("SC_PAGE_SIZE")
        except (FileNotFoundError, IndexError):
            return 0, 0

    async def run(self) -> None:
        ticks = os.sysconf("SC_CLK_TCK")
        previous, previous_time = None, None
        with psycopg.connect(self.db_url, autocommit=True) as conn:
            while not self._stop.is_set():
                pids = self._pids()
                cpu_ticks, rss = 0, 0
                for pid in pids:
                    t, r = self._proc(pid)
                    cpu_ticks += t
                    rss += r
                now = time.monotonic()
                connections = conn.execute("SELECT count(*) FROM pg_stat_activity WHERE datname = %s", (self.db_name,)).fetchone()[0]
                waiting = conn.execute(
                    "SELECT count(*) FROM pg_locks l JOIN pg_database d ON d.oid = l.database WHERE d.datname = %s AND NOT l.granted", (self.db_name,)
                ).fetchone()[0]
                available = mem_available_mb()
                if available < ABORT_AVAILABLE_MB:
                    self.abort.set()
                if previous is not None:
                    cpu_pct = (cpu_ticks - previous) / ticks / (now - previous_time) * 100
                    self.samples.append(
                        {
                            "cpu_pct": cpu_pct,
                            "rss_mb": rss / 2**20,
                            "db_connections": connections,
                            "lock_waits": waiting,
                            "mem_available_mb": available,
                        }
                    )
                previous, previous_time = cpu_ticks, now
                try:
                    await asyncio.wait_for(self._stop.wait(), 1.0)
                except TimeoutError:
                    pass

    def stop(self) -> None:
        self._stop.set()


async def student_session(base: str, member_id: str, assessment_id: str, code_box: dict, stats: Stats, ack: dict) -> None:
    session = Session(base)
    try:
        if not await session.prepare(stats):
            return
        if not await timed(stats, "login", lambda: session.send("POST", "/api/v1/auth/login", json={"identifier": member_id, "password": PASSWORD})):
            return
        start_url = f"/api/v1/student/assessments/{assessment_id}/start"

        async def start():
            # Like a student: if the code expired while the request waited (a busy server can hold it longer than
            # the 60 s window plus 10 s grace), read the code on the screen again and re-enter it once.
            send = lambda: session.send("POST", start_url, json={"access_code": code_box["code"]})  # noqa: E731
            response = await timed(stats, "start", send, expect=(200, 201, 403))
            if response is None or response.status_code != 403:
                return response
            if response.json().get("code") != "INVALID_ACCESS_CODE":
                stats.add("start", 0, False, f"403 {response.text}")
                return None
            stats.retries["start_code_reentry"] = stats.retries.get("start_code_reentry", 0) + 1
            return await timed(stats, "start", send)

        # Two concurrent start requests (double click / two tabs) must yield one attempt.
        first, second = await asyncio.gather(start(), start())
        ids = {r.json()["attempt_id"] for r in (first, second) if r is not None}
        if not ids:
            return  # both start requests failed (already counted as start errors)
        if len(ids) > 1:
            stats.add("duplicate_attempt", 0, False, f"{member_id}: {ids}")
            return
        attempt_id = ids.pop()
        attempt = await timed(stats, "load_attempt", lambda: session.send("GET", f"/api/v1/student/attempts/{attempt_id}"))
        if attempt is None:
            return
        questions = attempt.json()["questions"]
        saved = 0
        for seq, question in enumerate(questions, 1):
            option = random.choice(question["options"])["id"]  # noqa: S311 - not security sensitive
            response = await timed(
                stats,
                "autosave",
                lambda question=question, option=option, seq=seq: session.send(
                    "PUT",
                    f"/api/v1/student/attempts/{attempt_id}/answers/{question['id']}",
                    json={"response": {"option_id": option}, "client_seq": seq},
                ),
            )
            if response is not None:
                saved += 1
        ack[attempt_id] = saved
        key = str(uuid.uuid4())
        submit_url = f"/api/v1/student/attempts/{attempt_id}/submit"
        await timed(stats, "submit", lambda: session.send("POST", submit_url, headers={"Idempotency-Key": key}))
        await timed(stats, "submit_retry", lambda: session.send("POST", submit_url, headers={"Idempotency-Key": key}))
    finally:
        await session.close()


async def refresh_code(admin: Session, assessment_id: str, code_box: dict, stop: asyncio.Event) -> None:
    while not stop.is_set():
        response = await admin.send("GET", f"/api/v1/admin/assessments/{assessment_id}/access-code")
        if response.status_code == 200:
            code_box["code"] = response.json()["code"]
        try:
            # The invigilator's screen always shows the live code; poll often so a re-entered code is current.
            await asyncio.wait_for(stop.wait(), 2)
        except TimeoutError:
            pass


def render_nginx(directory: Path, listen: int, upstream: int, campus: str = "") -> None:
    """The production Nginx files from deploy/nginx, rendered as scripts/setup.sh renders the HTTP site, with the
    listen port and the API upstream port changed. ``campus`` is added to the campus NAT address list."""
    source = ROOT / "deploy/nginx"
    (directory / "conf.d").mkdir(parents=True)
    (directory / "snippets").mkdir()
    for name in ("ai-club-common.conf", "ai-club-proxy.conf", "ai-club-headers-repeat.conf", "ai-club-campus-networks.conf"):
        shutil.copy(source / name, directory / "snippets" / name)
    if campus:
        with (directory / "snippets/ai-club-campus-networks.conf").open("a") as networks:
            networks.write(f"{campus} 1;\n")
    ratelimit = (source / "ai-club-ratelimit.conf").read_text().replace("server 127.0.0.1:8000;", f"server 127.0.0.1:{upstream};")
    (directory / "conf.d/ai-club-ratelimit.conf").write_text(ratelimit)
    site = (source / "ai-club-http.conf.template").read_text().replace("__SERVER_NAMES__", "_")
    site = re.sub(r"listen (\[::\]:)?80;", lambda m: f"listen {m.group(1) or ''}{listen} default_server;", site)
    (directory / "conf.d/ai-club.conf").write_text(site)


def start_nginx(directory: Path, name: str, cpus: set[int] | None = None) -> None:
    """Nginx in Docker with host networking (optionally pinned to the server CPUs)."""
    subprocess.run(["docker", "rm", "-f", name], capture_output=True, check=False)  # noqa: S603, S607
    pin = ["--cpuset-cpus", ",".join(map(str, sorted(cpus)))] if cpus else []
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
            *pin,
            "-v",
            f"{directory}/conf.d:/etc/nginx/conf.d:ro",
            "-v",
            f"{directory}/snippets:/etc/nginx/snippets:ro",
            NGINX_IMAGE,
        ],
        check=True,
        capture_output=True,
    )


def stop_nginx(name: str) -> None:
    subprocess.run(["docker", "rm", "-f", name], capture_output=True, check=False)  # noqa: S603, S607


def csv_questions(count: int) -> bytes:
    third = count // 3
    rows = ["type,difficulty,prompt,option_a,option_b,option_c,option_d,correct,explanation"]
    for difficulty, n in (("easy", third), ("medium", third), ("hard", count - 2 * third)):
        for i in range(n):
            rows.append(f"mcq_single,{difficulty},Load {difficulty} question {i + 1}?,right {i},wrong b {i},wrong c {i},wrong d {i},A,Because {i}")
    return ("\n".join(rows) + "\n").encode()


async def create_assessment(admin: Session, questions: int, title: str) -> str:
    bank = await admin.send("POST", "/api/v1/admin/question-banks", json={"title": title})
    bank.raise_for_status()
    bank_id = bank.json()["id"]
    imported = await admin.send(
        "POST",
        f"/api/v1/admin/question-banks/{bank_id}/import/commit",
        files={"file": ("q.csv", csv_questions(questions), "text/csv")},
        data={"initial_status": "pending"},
    )
    imported.raise_for_status()
    ids = imported.json()["question_ids"]
    approved = await admin.send("POST", f"/api/v1/admin/question-banks/{bank_id}/questions/bulk", json={"action": "approve", "question_ids": ids})
    approved.raise_for_status()
    third = questions // 3
    now = datetime.now(UTC)
    body = {
        "title": title,
        "bank_ids": [bank_id],
        "duration_minutes": 60,
        "selection_mode": "randomized",
        "difficulty_mode": "per_difficulty",
        "counts": {"easy": third, "medium": third, "hard": questions - 2 * third},
        "marks": {"scheme": "equal", "equal": 1},
        "eligibility": {"all_students": True},
        "opens_at": (now - timedelta(minutes=5)).isoformat(),
        "closes_at": (now + timedelta(hours=3)).isoformat(),
    }
    created = await admin.send("POST", "/api/v1/admin/assessments", json=body)
    created.raise_for_status()
    assessment_id = created.json()["id"]
    (await admin.send("POST", f"/api/v1/admin/assessments/{assessment_id}/publish")).raise_for_status()
    return assessment_id


def seed_users(db_url: str, total: int) -> tuple[str, list[str]]:
    sys.path.insert(0, str(BACKEND))
    from app.core.security import hash_node_scrypt

    password_hash = hash_node_scrypt(PASSWORD)
    now = datetime.now(UTC)
    admin_id = "LOAD-ADMIN"
    members = [f"LOAD{i:04d}" for i in range(total)]
    with psycopg.connect(db_url) as conn:
        conn.execute(
            """INSERT INTO users (id, member_id, email, name, password_hash, role, role_key, status, permissions,
                        must_change_password, created_at, updated_at)
                        VALUES (%s, %s, %s, 'Load Admin', %s, 'admin', 'super_admin', 'active', '["platform:super-admin"]', FALSE, %s, %s)""",
            (str(uuid.uuid4()), admin_id, "load-admin@load.invalid", password_hash, now, now),
        )
        with conn.cursor() as cur:
            for member in members:
                user_id = str(uuid.uuid4())
                cur.execute(
                    """INSERT INTO users (id, member_id, email, name, password_hash, role, role_key, status, permissions,
                               must_change_password, created_at, updated_at)
                               VALUES (%s, %s, %s, %s, %s, 'student', 'student', 'active', '[]', FALSE, %s, %s)""",
                    (user_id, member, f"{member.lower()}@load.invalid", f"Load Student {member}", password_hash, now, now),
                )
                cur.execute(
                    """INSERT INTO student_profiles (user_id, academic_year, department, created_at, updated_at)
                               VALUES (%s, 2, 'AI', %s, %s)""",
                    (user_id, now, now),
                )
    return admin_id, members


def verify_stage(db_url: str, assessment_id: str, members: list[str], ack: dict) -> dict:
    with psycopg.connect(db_url) as conn:
        rows = conn.execute(
            """SELECT t.id, u.member_id, t.status, t.obtained_marks IS NOT NULL
                                 FROM assessment_attempts t JOIN users u ON u.id = t.student_id
                                WHERE t.assessment_id = %s""",
            (assessment_id,),
        ).fetchall()
        per_student: dict[str, int] = {}
        for _, member, _, _ in rows:
            per_student[member] = per_student.get(member, 0) + 1
        stored = dict(
            conn.execute(
                """SELECT attempt_id, count(*) FILTER (WHERE response IS NOT NULL)
                                        FROM assessment_answers WHERE attempt_id = ANY(%s) GROUP BY attempt_id""",
                ([r[0] for r in rows],),
            ).fetchall()
        )
    lost = sum(max(0, saved - stored.get(attempt_id, 0)) for attempt_id, saved in ack.items())
    return {
        "attempts": len(rows),
        "students_with_attempt": len(per_student),
        "students_without_attempt": len(set(members) - set(per_student)),
        "duplicate_attempts": sum(1 for n in per_student.values() if n > 1),
        "submitted": sum(1 for r in rows if r[2] in {"submitted", "auto_submitted", "evaluated", "graded"}),
        "graded": sum(1 for r in rows if r[3]),
        "statuses": sorted({r[2] for r in rows}),
        "acknowledged_answers": sum(ack.values()),
        "lost_acknowledged_answers": lost,
    }


async def run_stage(base: str, admin: Session, users: int, members: list[str], questions: int, db: tuple[str, str, int]) -> dict:
    db_url, db_name, server_pid = db
    assessment_id = await create_assessment(admin, questions, f"Load stage {users}")
    code_box: dict = {}
    stop = asyncio.Event()
    refresher = asyncio.create_task(refresh_code(admin, assessment_id, code_box, stop))
    while "code" not in code_box:
        await asyncio.sleep(0.05)
    sampler = Sampler(server_pid, db_url, db_name)
    sampling = asyncio.create_task(sampler.run())
    stats, ack = Stats(), {}
    started = time.perf_counter()
    sessions = asyncio.gather(*(student_session(base, m, assessment_id, code_box, stats, ack) for m in members))
    guard = asyncio.create_task(sampler.abort.wait())
    done, _ = await asyncio.wait({sessions, guard}, return_when=asyncio.FIRST_COMPLETED)
    aborted = guard in done and not sessions.done()
    if aborted:
        sessions.cancel()
        await asyncio.gather(sessions, return_exceptions=True)
    guard.cancel()
    elapsed = time.perf_counter() - started
    stop.set()
    sampler.stop()
    await asyncio.gather(refresher, sampling)
    verification = verify_stage(db_url, assessment_id, members, ack)
    requests = sum(len(v) for v in stats.latency.values())
    errors = sum(stats.errors.values())
    return {
        "users": users,
        "duration_s": round(elapsed, 2),
        "requests": requests,
        "throughput_rps": round(requests / elapsed, 1) if elapsed else 0,
        "error_rate_pct": round(errors / requests * 100, 3) if requests else 0,
        "errors": stats.errors,
        "client_retries": stats.retries,
        "error_samples": stats.error_samples,
        "latency_ms": {
            k: {
                "p50": round(percentile(v, 50), 1),
                "p95": round(percentile(v, 95), 1),
                "p99": round(percentile(v, 99), 1),
                "max": round(max(v), 1),
                "mean": round(statistics.fmean(v), 1),
                "n": len(v),
            }
            for k, v in stats.latency.items()
        },
        "server": {
            "cpu_pct_avg": round(statistics.fmean([s["cpu_pct"] for s in sampler.samples]), 1) if sampler.samples else None,
            "cpu_pct_max": round(max(s["cpu_pct"] for s in sampler.samples), 1) if sampler.samples else None,
            "rss_mb_max": round(max(s["rss_mb"] for s in sampler.samples), 1) if sampler.samples else None,
            "db_connections_max": max((s["db_connections"] for s in sampler.samples), default=None),
            "lock_waits_max": max((s["lock_waits"] for s in sampler.samples), default=None),
        },
        "verification": verification,
        "aborted_low_memory": aborted,
        "mem_available_mb_min": min((x["mem_available_mb"] for x in sampler.samples), default=None),
    }


def passed(stage: dict) -> bool:
    v = stage["verification"]
    return (
        not stage.get("aborted_low_memory")
        and stage["error_rate_pct"] == 0
        and v["duplicate_attempts"] == 0
        and v["lost_acknowledged_answers"] == 0
        and v["students_without_attempt"] == 0
        and v["submitted"] == stage["users"]
        and v["graded"] == stage["users"]
    )


def write_summary(out: Path, results: dict) -> None:
    lines = [
        f"# Examination load test — {results['started_at']}",
        "",
        f"Host: {results['host']['cpus']} CPUs, {results['host']['mem_gb']} GB RAM (load generator and server on the same machine).",
        f"Server: uvicorn, {results['workers']} workers, PostgreSQL {results['postgres']} (isolated test cluster)"
        + (
            f"; API, database and Nginx pinned to {len(results['server_cpus'])} CPUs {results['server_cpus']}." if results.get("server_cpus") else "."
        ),
        (
            f"Traffic passes through the production Nginx configuration ({NGINX_IMAGE}, rate limits and arrival stamp included)."
            if results.get("via_nginx")
            else "Direct to uvicorn (no Nginx); requests carry an Nginx-style arrival stamp set by the client."
        ),
        "Clients retry 503/429 like the exam page (Retry-After or 1, 2, 4 s, five attempts); "
        "a student whose access code expired while the request waited re-enters the current code once "
        "(counted in client retries as start_code_reentry); a request counts as an error only if it still fails.",
        f"Session: login, double start, load attempt, {results['questions']} autosaves, submit twice (idempotent).",
        "",
        "| Users | Result | Duration s | Requests | Req/s | Errors % | autosave p95 ms | start p95 ms | submit p95 ms | "
        "CPU avg/max % | RSS max MB | DB conns max | Lock waits max | Lost answers | Duplicate attempts | Client retries |",
        "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    for s in results["stages"]:
        lat, srv, v = s["latency_ms"], s["server"], s["verification"]
        lines.append(
            f"| {s['users']} | {'PASS' if passed(s) else 'FAIL'} | {s['duration_s']} | {s['requests']} | {s['throughput_rps']} | "
            f"{s['error_rate_pct']} | {lat.get('autosave', {}).get('p95', '—')} | {lat.get('start', {}).get('p95', '—')} | "
            f"{lat.get('submit', {}).get('p95', '—')} | {srv['cpu_pct_avg']}/{srv['cpu_pct_max']} | {srv['rss_mb_max']} | "
            f"{srv['db_connections_max']} | {srv['lock_waits_max']} | {v['lost_acknowledged_answers']} | {v['duplicate_attempts']} | "
            f"{sum(s.get('client_retries', {}).values())} |"
        )
    if results.get("stopped"):
        lines += ["", f"Stopped early: {results['stopped']}"]
    lines += ["", f"Highest verified concurrent users (all checks passed): **{results['highest_verified']}**"]
    (out / "summary.md").write_text("\n".join(lines) + "\n")


async def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--stages", default="10,25,50,100,250,500")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--questions", type=int, default=30)
    parser.add_argument("--keep-db", action="store_true")
    parser.add_argument(
        "--server-cpus",
        default="",
        help="emulate a smaller server: run the API and new PostgreSQL backends only on these CPUs, e.g. 0,1",
    )
    parser.add_argument("--via-nginx", action="store_true", help="send all traffic through the production Nginx config (Docker)")
    parser.add_argument(
        "--campus-network",
        default="",
        help="with --via-nginx: list this address (e.g. 127.0.0.1) in ai-club-campus-networks.conf, as an operator would for a campus NAT",
    )
    args = parser.parse_args()
    global CLIENT_STAMPS
    CLIENT_STAMPS = not args.via_nginx
    nginx_name = f"aiclub-load-nginx-{os.getpid()}"
    server_cpus = {int(cpu) for cpu in args.server_cpus.split(",") if cpu.strip()}
    stages = [int(s) for s in args.stages.split(",")]

    admin_url = env_file_value(ROOT / ".local-runtime/pg-test/test.env", "TEST_DATABASE_ADMIN_URL")
    if ":5433/" in admin_url:
        raise SystemExit("Refusing to run against the application database port")
    db_name = f"aiclub_load_{datetime.now():%Y%m%d%H%M%S}"
    db_url = admin_url.rsplit("/", 1)[0] + "/" + db_name
    with psycopg.connect(admin_url, autocommit=True) as conn:
        conn.execute(f'CREATE DATABASE "{db_name}"')
        postgres_version = conn.execute("SHOW server_version").fetchone()[0]
    out = ROOT / ".local-runtime/load" / datetime.now().strftime("%Y%m%d-%H%M%S")
    out.mkdir(parents=True)
    server = None
    postmaster_affinity = None
    try:
        env = {
            **os.environ,
            "DATABASE_URL": db_url,
            "ONLINE_DATABASE_URL": "",
            "ALEMBIC_DATABASE_URL": db_url,
            "APP_ENV": "development",
            "SESSION_SECRET": secrets.token_urlsafe(48),
            "ALLOWED_ORIGINS": ORIGIN,
            "LEGACY_API_UPSTREAM": "",
            "RUN_JOBS": "false",
            "TRUST_EDGE_REQUEST_START": "true",  # as in production behind Nginx (setup.sh)
            "ENV_FILE": str(out / "none.env"),
            "STORAGE_ROOT": str(out / "storage"),
        }
        uv = shutil.which("uv") or "uv"
        subprocess.run([uv, "run", "--quiet", "alembic", "upgrade", "head"], cwd=BACKEND, env=env, check=True)  # noqa: S603
        admin_member, members = seed_users(db_url, sum(stages))
        port = free_port()
        pinned = ["taskset", "-c", ",".join(map(str, sorted(server_cpus)))] if server_cpus else []
        if server_cpus:
            # New PostgreSQL backends inherit the postmaster's CPU affinity; restored in the finally block.
            postmaster = int((ROOT / ".local-runtime/pg-test/data/postmaster.pid").read_text().split()[0])
            postmaster_affinity = (postmaster, os.sched_getaffinity(postmaster))
            os.sched_setaffinity(postmaster, server_cpus)
        server = subprocess.Popen(  # noqa: S603
            [
                *pinned,
                uv,
                "run",
                "--quiet",
                "uvicorn",
                "app.main:app",
                "--host",
                "127.0.0.1",
                "--port",
                str(port),
                "--workers",
                str(args.workers),
                # As in deploy/systemd/ai-club-api.service: client addresses come from Nginx.
                "--proxy-headers",
                "--forwarded-allow-ips",
                "127.0.0.1",
                "--timeout-keep-alive",
                "75",
                "--no-access-log",
                "--log-level",
                "warning",
            ],
            cwd=BACKEND,
            env=env,
            stdout=open(out / "server.log", "w"),
            stderr=subprocess.STDOUT,  # noqa: SIM115
            start_new_session=True,
        )
        base = f"http://127.0.0.1:{port}"
        for _ in range(120):
            try:
                if httpx.get(base + "/api/v1/health/ready", timeout=2).status_code == 200:
                    break
            except httpx.HTTPError:
                pass
            await asyncio.sleep(0.5)
        else:
            raise SystemExit("API did not become ready; see server.log")
        if args.via_nginx:
            nginx_port = free_port()
            render_nginx(out / "nginx", nginx_port, port, args.campus_network)
            start_nginx(out / "nginx", nginx_name, server_cpus or None)
            base = f"http://127.0.0.1:{nginx_port}"
            for _ in range(60):
                try:
                    if httpx.get(base + "/api/v1/health/ready", timeout=2).status_code == 200:
                        break
                except httpx.HTTPError:
                    pass
                await asyncio.sleep(0.5)
            else:
                raise SystemExit("Nginx did not become ready")
        uvicorn_pid = server.pid  # session leader: the sampler measures every process in its session
        admin = Session(base)
        await admin.prepare()
        (await admin.send("POST", "/api/v1/auth/login", json={"identifier": admin_member, "password": PASSWORD})).raise_for_status()
        results = {
            "started_at": datetime.now().isoformat(timespec="seconds"),
            "workers": args.workers,
            "server_cpus": sorted(server_cpus) or None,
            "via_nginx": args.via_nginx,
            "campus_network": args.campus_network,
            "questions": args.questions,
            "postgres": postgres_version,
            "host": {"cpus": os.cpu_count(), "mem_gb": round(os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 2**30, 1)},
            "stages": [],
            "highest_verified": 0,
        }
        offset = 0
        for users in stages:
            available = mem_available_mb()
            if available < START_MIN_AVAILABLE_MB:
                results["stopped"] = f"stage {users} not started: only {available} MB of memory available (< {START_MIN_AVAILABLE_MB} MB)"
                print(results["stopped"], flush=True)
                break
            print(f"stage {users} users ({available} MB available) ...", flush=True)
            stage = await run_stage(base, admin, users, members[offset : offset + users], args.questions, (db_url, db_name, uvicorn_pid))
            offset += users
            results["stages"].append(stage)
            ok = passed(stage)
            print(
                f"  {'PASS' if ok else 'FAIL'} {stage['duration_s']}s rps={stage['throughput_rps']} err%={stage['error_rate_pct']} "
                f"autosave_p95={stage['latency_ms'].get('autosave', {}).get('p95')}ms verify={stage['verification']}",
                flush=True,
            )
            previous_ok = results["highest_verified"] == (stages[stages.index(users) - 1] if stages.index(users) else 0)
            if ok and previous_ok:
                results["highest_verified"] = users
            if stage["aborted_low_memory"]:
                results["stopped"] = f"stage {users} aborted: available memory fell below {ABORT_AVAILABLE_MB} MB"
                (out / "results.json").write_text(json.dumps(results, indent=2))
                break
            (out / "results.json").write_text(json.dumps(results, indent=2))
        await admin.close()
        write_summary(out, results)
        print(f"results: {out}")
        return 0
    finally:
        if args.via_nginx:
            subprocess.run(["docker", "logs", nginx_name], stdout=open(out / "nginx.log", "w"), stderr=subprocess.STDOUT, check=False)  # noqa: S603, S607, SIM115
            # The site's own error log (upstream failures behind 502/504, rate-limit rejections) stays inside the
            # container; keep a copy before it is removed.
            with open(out / "nginx-error.log", "w") as error_log:
                subprocess.run(  # noqa: S603
                    ["docker", "exec", nginx_name, "cat", "/var/log/nginx/ai-club-error.log"],  # noqa: S607
                    stdout=error_log,
                    stderr=subprocess.STDOUT,
                    check=False,
                )
            stop_nginx(nginx_name)
        if server is not None:
            os.killpg(server.pid, signal.SIGTERM)
            server.wait(timeout=30)
        if postmaster_affinity:
            os.sched_setaffinity(*postmaster_affinity)
        if not args.keep_db:
            with psycopg.connect(admin_url, autocommit=True) as conn:
                for _ in range(30):  # wait for the stopped server's connections to close
                    if not conn.execute("SELECT count(*) FROM pg_stat_activity WHERE datname = %s", (db_name,)).fetchone()[0]:
                        break
                    time.sleep(1)
                conn.execute(f'DROP DATABASE IF EXISTS "{db_name}"')


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
