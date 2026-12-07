# Full repository verification report

Date: 2026-12-07 · Branch `main` · Code verified at `e28b3b9` (CI run 47754473327, all four jobs green) ·
Version 2.0.0 prepared: **not tagged, not deployed**.

Statuses: **PASS** (a command ran on the stated commit against a production-like build), **dev server only**
(passed, but only against the Vite development server), **FAIL**, **BLOCKED** (needs something outside the code),
**NOT TESTED**. Nothing below is estimated; every figure comes from a run whose output is named.

## 1. Answers to the re-audit questions (R-01 to R-04)

| Item | Commit | What was done | Evidence |
|---|---|---|---|
| R-01 blank home page in production builds | `42eb1e0` | `use-sync-external-store` joins the `vendor-r3f` chunk group; `scripts/check-chunks.mjs` now fails when a vendor chunk imports an application chunk | the guard fails on the old configuration and passes on the new one; the old build blanks "/" in the new e2e test, the new build renders the H1 |
| R-02 error boundaries | `8cdcf77` | route boundary (`PageCrash`: heading and **Reload**), reset on navigation; a boundary around the 3D hero falls back to the static poster | `ErrorBoundary.test.jsx`, `HeroVisual.test.jsx` (the throwing-scene test fails without the boundary) |
| R-03 tests against the built site | `f0f7da6` | `scripts/dev/e2e.sh --dist` builds `dist` and serves it with the real Nginx template (nginx 1.24); "/" checked with motion allowed and no page errors; CI job `e2e-dist`; `staging-check.sh` opens "/" in headless Chromium | CI job "Browser tests on the production build": 32 passed; staging check 30/30 incl. `OK SIET AI Club` |
| R-04 sideways scrolling | `5e0f96c` | `.ui-table-wrap`/`.ui-table-scroll` are `position: relative` (visually hidden link text was escaping the scroller); raw tables wrapped; backups notice wraps long names | `e2e/portal-data-overflow.spec.js`: backups, live monitoring and review **with a real backup and real attempts** at **320, 768 and 1024 px**: 9/9 on `dist` |

The 94 public files deleted in `412e672` (75 `scroll-frames/`, 4 `web-video/`, section videos and posters, old
logo variants) and `.gitattributes`: **no** `fonts/OFL-*.txt` and **no** `brand/` file among them; both are intact.

## 2. Browser tests against the production build

Earlier results that ran only on the Vite dev server are **dev server only** and are not counted here.

| Code | Engine | Suites | Result |
|---|---|---|---|
| `7687fe5` | Chromium + Firefox | full | **PASS** 168/168 |
| `33c047c` (final frontend code) | Chromium | full | **PASS** 84/84 |
| `33c047c` | Firefox | public, student exam, data overflow, portal accessibility | **PASS** 40/40 |
| `33c047c` | WebKit (Playwright container) | full | **PASS** 84/84 |
| `e28b3b9` | Chromium in CI (`e2e-dist`) | public, student exam, data overflow | **PASS** 32/32 |

Google Fonts (`33c047c`): the stylesheet and font files answer 200, no CSP violation, the H1 renders in
Space Grotesk; the self-hosted copy stays as the fallback.

## 3. Quality gates at `e28b3b9` (CI run 47754473327)

| Gate | Result |
|---|---|
| Backend ruff check / format | clean / clean |
| Backend pytest on PostgreSQL 16 | **378 passed**, coverage **90.25 %** (minimum 88 %) |
| Frontend lint, unit tests, build, chunk guard, `npm audit` | clean; **290 passed** (41 files); OK |
| Browser tests on the production build behind Nginx | 32 passed |
| Shell scripts (shellcheck, dry runs) | passed |
| Ubuntu 24.04 staging install (`staging-check.sh`, at `33c047c`) | **30/30** (container, not the real server) |
| Edge timestamp check through real Nginx (`a28f680`) | 14/14 |
| `reset-super-admin-password` (`e28b3b9`) | 13 CLI tests: local and online configurations, sessions signed out, all other columns unchanged, no echo of the password (pty) |

## 4. Load tests: 500 students through the real Nginx configuration — FAIL

**Where it ran:** load generator, API (uvicorn, 4 workers), PostgreSQL test cluster and Nginx (Docker, host
network) all on **the same laptop** (12 CPUs, 15.3 GB RAM, about 2.3 GB free because other Docker projects were
running). The server processes were pinned to CPUs 0–1 and the generator to CPUs 2–11 (`taskset -c 2-11`). All
500 virtual students come from **one IP address**, like a campus behind one NAT address. Results:
`.local-runtime/load/<run>/` (summary, results.json, Nginx access and error logs).

Every run is listed, including the ones that are invalid:

| Run | Result | Requests | Errors | start p95 | Lost answers | Duplicate attempts | Note |
|---|---|---|---|---|---|---|---|
| `20261207-100806` | FAIL | 0 | — | — | 0 | 0 | harness crashed: Nginx answered the CSRF fetch with a 429 HTML page |
| `20261207-100841` | FAIL | 0 | — | — | 0 | 0 | same |
| `20261207-100915` | FAIL | 0 | — | — | 0 | 0 | same; harness fixed in `a28f680` (CSRF fetch retried like every other busy request) |
| `20261207-101026` | FAIL | 16 974 | 0.68 % | 28.9 s | 0 | 0 | 448/500 attempts; login 30, start 85 errors |
| `20261207-101402` | FAIL (invalid) | 17 649 | 0.16 % | 39.1 s | 0 | 0 | the laptop suspended (battery 2 %) during the run |
| `20261207-101803` | FAIL (invalid) | 3 604 | 1.11 % | 29.6 s | 0 | 0 | suspends, then the memory guard stopped it |
| `20261207-102356` | FAIL | 13 732 | 0.19 % | 31.8 s | 0 | 0 | memory guard (free memory 274 MB); 476 attempts |
| `20261207-102707` | FAIL | 17 800 | 0.12 % | 34.0 s | **0** | **0** | complete, no suspend: 480/500 submitted and graded, 14 400 acknowledged answers all stored; login p95 ≈ 39 s |
| `20261207-103010` | FAIL | 4 187 | 1.55 % | 15.2 s | 0 | 0 | memory guard (259 MB) |

**Cause of the failures:** Nginx's **per-IP** limits. Its error logs show 401–611 rejections per run in
`aiclub_auth` (300 r/min, burst 300) and 110–118 in `aiclub_api` (60 r/s, burst 400), plus one or two upstream
resets per run. With every student behind one address, about 4 % of students are refused at sign-in or start.
**No acknowledged answer was lost and no attempt was duplicated in any run.**

**Decision needed from the owner (not changed):** raising the per-IP limits lets a whole campus sign in at once
but weakens brute-force protection for everyone else. Options: raise `aiclub_auth`/`aiclub_api` for the campus
address range only, stagger sign-in by group, or accept the current limits. The direct (no Nginx) result at
`20261207-033723` remains the capacity reference ([PERFORMANCE_REPORT.md](docs/PERFORMANCE_REPORT.md)).

## 5. Deployment prerequisites (not verifiable from this repository)

1. **The production database has not been checked.** Its migration level, data volume and `max_connections`
   are unknown. Before deploying: take and verify a backup, run `alembic current`, and restore that backup on a
   separate cluster to rehearse the upgrade to `0012`.
2. **`TRUST_EDGE_REQUEST_START=true`** must be added by hand to `/etc/ai-club/production.env` on an existing
   server (behind Nginx only); `setup.sh` never overwrites an existing env file.
3. **Google Sheets lines** (`GOOGLE_SHEETS_ENABLED`, `GOOGLE_SHEETS_SPREADSHEET_URL`,
   `GOOGLE_SERVICE_ACCOUNT_FILE`) must also be added by hand on an existing server; the real spreadsheet run is
   **BLOCKED** until the approved spreadsheet, key and written approval are provided.
4. **Vercel** is a supported alternative but not equivalent to the Ubuntu stack: no persistent uploads, no
   scheduled jobs, no backups page, and the 500-student test was not run there
   ([deployment/VERCEL.md](docs/deployment/VERCEL.md#what-does-not-work-on-vercel)).
5. The per-IP rate-limit decision in section 4.
6. Production deployment and the `v2.0.0` tag need explicit approval. Neither was done.

## 6. Not tested

- Windows scripts executed on Windows (PowerShell 7 parses them only).
- The real Ubuntu server (only the clean Ubuntu 24.04 container).
- Vercel deployment (configuration checked locally: no pool, prepared statements off behind a pooler, a foreign
  `Origin` refused with 403).
