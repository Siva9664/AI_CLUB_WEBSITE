# Examination performance and concurrency report

Date: 2026-12-06. Tool: [`tests/load/exam_load.py`](../tests/load/exam_load.py).

## What was tested

Every virtual student runs a complete examination session over real HTTP against a multi-worker
FastAPI server and a native PostgreSQL database:

1. sign in (scrypt password check);
2. start the assessment with the **live rotating six-digit code**, sending **two start requests at the
   same time** (double click / two tabs);
3. load the attempt (30 questions, 10 easy / 10 medium / 10 hard);
4. autosave all 30 answers (ordered `client_seq`);
5. submit, then submit again with the same `Idempotency-Key`.

After each stage the database is checked directly: one attempt per student, every acknowledged
(HTTP 200) answer stored, every attempt submitted and graded.

Environment: the application database is never used — each run creates a scratch database on the
isolated test cluster (PostgreSQL 18.7) and drops it afterwards. uvicorn with **4 workers**. The load
generator, the API, PostgreSQL and the developer's desktop applications (IDE, browsers) all share one
machine (12 CPUs, 15.3 GB RAM, of which only about 2 GB was free), so these figures are a conservative
lower bound for a dedicated Ubuntu server. Safety guard: a stage is not started with less than 700 MB
of free memory and is aborted below 300 MB.

## Results

### Two-CPU server emulation — current code (`20261207-033723`, 2026-12-07)

The API and PostgreSQL were pinned to two CPUs (`--server-cpus 0,1`) to model a small college server. The
clients behave like the exam page: a busy answer (`503 SERVER_BUSY` with `Retry-After`, or `429`) is retried
with jitter up to five times, and a student whose access code expired while the request waited re-enters
the current code once. A request counts as an error only if it still fails.

| Users | Result | Requests | Req/s | Errors | autosave p95 | start p95 | submit p95 | Lost answers | Duplicate attempts | Client retries |
|---|---|---|---|---|---|---|---|---|---|---|
| 10 | PASS | 360 | 136 | 0 % | 65 ms | 340 ms | 94 ms | 0 | 0 | 0 |
| 100 | PASS | 3 600 | 162 | 0 % | 678 ms | 3.1 s | 617 ms | 0 | 0 | 0 |
| 250 | PASS | 9 000 | 151 | 0 % | 1.97 s | 8.9 s | 924 ms | 0 | 0 | 0 |
| **500** | **PASS** | 18 000 | 150 | 0 % | 5.6 s | 19.3 s | 2.6 s | **0** | **0** | 36 (all succeeded) |

**Limitation:** sign-in is CPU-bound (scrypt password hashing, deliberately slow and not weakened). On two CPUs
the sign-in p95 at 500 simultaneous students is about **40 s**. For examinations with more than ~250
students on one server, use **4 or more CPUs** or let groups sign in a few minutes apart.

An earlier run with the same settings (`20261207-033259`) **failed at 500**: 6 students were refused with
`INVALID_ACCESS_CODE` because their start requests waited in the queue past the 60 s code window plus the
10 s grace (the load client then read the code only every 10 s and did not re-enter it). Answers were not
lost and no attempt was duplicated. The grace window was deliberately **not** widened; the client now
re-enters the live code once, as a student would, and the rerun above passed with no re-entry needed.

### Through the real Nginx configuration, one client IP — FAIL (2026-12-07)

`exam_load.py --via-nginx` sends every request through the production Nginx configuration (nginx 1.24 in Docker,
host network). Server (API, PostgreSQL, Nginx) on CPUs 0–1, load generator on CPUs 2–11 of **the same laptop**;
all 500 students come from one IP address. Nine runs, all FAIL:

| Run | Requests | Errors | start p95 | submit p95 | Lost answers | Duplicates | Note |
|---|---|---|---|---|---|---|---|
| `20261207-100806`, `-100841`, `-100915` | 0 | — | — | — | 0 | 0 | harness crashed on a 429 HTML answer to the CSRF fetch (fixed in `a28f680`) |
| `20261207-101026` | 16 974 | 0.68 % | 28.9 s | 3.8 s | 0 | 0 | 448/500 attempts |
| `20261207-101402` | 17 649 | 0.16 % | 39.1 s | 4.8 s | 0 | 0 | invalid: laptop suspended (battery) |
| `20261207-101803` | 3 604 | 1.11 % | 29.6 s | — | 0 | 0 | invalid: suspends, memory guard |
| `20261207-102356` | 13 732 | 0.19 % | 31.8 s | 4.2 s | 0 | 0 | memory guard (274 MB free) |
| `20261207-102707` | 17 800 | 0.12 % | 34.0 s | 2.8 s | **0** | **0** | complete: 480/500 submitted and graded |
| `20261207-103010` | 4 187 | 1.55 % | 15.2 s | — | 0 | 0 | memory guard (259 MB free) |

The refusals come from Nginx's **per-IP** limits (`aiclub_auth` 401–611 and `aiclub_api` 110–118 rejections per
run). A campus behind one public address therefore loses about 4 % of 500 students at sign-in/start. The limits
were not raised: that trades brute-force protection for capacity and is the owner's decision (options: a higher
limit for the campus range, staggered sign-in). No acknowledged answer was lost and no attempt duplicated.

### Twelve-CPU development machine (`20261206-180034`)

Migration `0008` added a change-log trigger to every application table (including `assessment_answers`), so
every autosave now writes one more row. The test was repeated on that code:

| Users | Result | Requests | Req/s | Errors | autosave p95 | start p95 | submit p95 | CPU avg/max | RSS max | DB conns max | Lost answers | Duplicate attempts |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 10 | PASS | 360 | 360 | 0 % | 22 ms | 84 ms | 25 ms | — | — | — | 0 | 0 |
| 100 | PASS | 3 600 | 296 | 0 % | 394 ms | 1.07 s | 344 ms | 295/455 % | 894 MB | 106 | 0 | 0 |
| **500** | **PASS** | 18 000 | 276 | 0 % | 2.56 s | 8.13 s | 1.27 s | 340/915 % | 1 165 MB | 121 | 0 | 0 |

500 students: every attempt created once, 15 000/15 000 acknowledged answers stored, all submitted and graded.
Autosave p95 went from 1.64 s to 2.56 s with change tracking; there were still no errors.

### Earlier runs (before change tracking)

#### Final configuration (`DB_POOL_SIZE=15`, `DB_MAX_OVERFLOW=15`, `DB_POOL_TIMEOUT_SECONDS=30`)

Staged run `20261206-125948`:

| Users | Result | Requests | Req/s | Errors | autosave p95 | start p95 | submit p95 | CPU avg/max | RSS max | DB conns max | Lost answers | Duplicate attempts |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 10 | PASS | 360 | 310 | 0 % | 30 ms | 85 ms | 30 ms | 279/279 % | 579 MB | 20 | 0 | 0 |
| 25 | PASS | 900 | 212 | 0 % | 168 ms | 208 ms | 167 ms | 151/286 % | 729 MB | 35 | 0 | 0 |
| 50 | PASS | 1 800 | 200 | 0 % | 300 ms | 728 ms | 340 ms | 201/497 % | 784 MB | 66 | 0 | 0 |
| 100 | PASS | 3 600 | 250 | 0 % | 447 ms | 1.35 s | 302 ms | 279/707 % | 978 MB | 107 | 0 | 0 |
| 250 | PASS | 9 000 | 254 | 0 % | 1.16 s | 3.79 s | 611 ms | 334/800 % | 1 156 MB | 121 | 0 | 0 |
| 500 | NOT STARTED | — | — | — | — | — | — | — | — | — | — | — |

The 500 stage of that run was not started by the safety guard: only 520 MB of memory was free (desktop
applications on the same machine).

Single-stage run `20261206-125839`, same code and configuration, about 2 GB free at start:

| Users | Result | Requests | Req/s | Errors | autosave p95 / p99 | start p95 | login p95 | submit p95 | CPU avg/max | RSS max | DB conns max | Lost answers | Duplicate attempts |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 500 | PASS | 18 000 | 369 | 0 % | 1.64 s / 2.13 s | 6.60 s | 10.1 s | 1.32 s | 413/921 % | 1 221 MB | 122 | 0 | 0 |

All 500 attempts were created exactly once (500 concurrent double starts), all 15 000 acknowledged
answers were in PostgreSQL, all 500 attempts were submitted and graded, and no duplicate submission
was recorded.

### Verified capacity

- **500 concurrent students on an emulated two-CPU server: verified** (`20261207-033723`), with the sign-in
  limitation described above.
- **500 concurrent students: verified** (12-CPU single-stage run above) — zero errors, zero lost acknowledged
  answers, zero duplicate attempts or submissions. The slowest step is the sign-in rush (p95 10 s when
  all 500 sign in within the same second), which is expected because password hashing is deliberately
  slow and is now bounded per process.
- **250 concurrent students: verified in the full staged sequence** (10 → 25 → 50 → 100 → 250).
- **500 students through Nginx from one IP address: FAIL** (per-IP rate limits, above).
- Capacity above 500 was not tested.

## Defects found and fixed by load testing

| Found at | Symptom | Cause | Fix |
|---|---|---|---|
| 500 users | 0.25–0.34 % `503 DATABASE_UNAVAILABLE` on login, start and autosave | logins held a pooled connection while waiting for the slow scrypt check; pool too small for the burst (4 × 20 connections, 10 s wait) | login releases its connection before the password check; pool 15 + 15 per worker with a 30 s wait (setup raises PostgreSQL `max_connections` to 200) |
| 500 users | 62 correct access codes rejected | start requests that queued on the server past the 60 s rotation were checked against the new code | the code is checked at the server-measured arrival time (credit capped at 120 s); regression test added |
| any | memory risk in a login storm | up to 64 parallel scrypt derivations (16 MB each) across 4 workers | per-process limit `PASSWORD_HASH_CONCURRENCY` (default half the CPUs) |

Before these fixes the same test reached 250 users and failed at 500; after them 500 passed.

## Reproducing

```bash
scripts/test-db.sh start
uv --directory backend run python ../tests/load/exam_load.py --stages 10,25,50,100,250,500
# emulate a two-CPU server (pins the API and the test cluster's PostgreSQL; restored afterwards):
uv --directory backend run python ../tests/load/exam_load.py --stages 10,100,250,500 --server-cpus 0,1
# results: .local-runtime/load/<timestamp>/summary.md and results.json
```

On the production server run it against a copy of the database on a separate PostgreSQL cluster,
never against the live database, and outside examination windows.
