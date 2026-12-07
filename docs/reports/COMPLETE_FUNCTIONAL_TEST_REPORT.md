# Functional test report

> **Historical report.** Times and results below describe the checkout at the time of writing. News collection now runs daily at **06:00 IST** in the FastAPI worker; see [NEWS_SCHEDULER_DEPLOYMENT.md](../NEWS_SCHEDULER_DEPLOYMENT.md) and the current [acceptance report](../../ACCEPTANCE_REPORT.md).

## Current checkout rerun — 2026-12-04

| Command/check | Result |
|---|---|
| `npm test` | BLOCKED before tests start: Node 20.20.2 cannot bind `127.0.0.1` in this sandbox (`listen EPERM`). |
| `npm run build` | PASS after route splitting; app entry 29.09 kB, largest JavaScript chunk 210.92 kB, no chunk-size warning. |
| `npm run lint` | PASS; exit 0, 0 warnings. |
| `npm audit --audit-level=low` | PASS; 0 vulnerabilities reported. |
| FastAPI synthetic scrypt compatibility test | PASS; 1 test. Python compile check passed. |
| FastAPI HTTP/native PostgreSQL checks | BLOCKED; dependencies are not installed, PostgreSQL 16 cluster is stopped, and network/DNS is unavailable. |
| `git diff --check` | PASS after final whitespace cleanup. |

The 83-test suite result recorded in the historical snapshot below predates the current source edits and is not current acceptance evidence.

## Historical snapshot — 2026-11-29

| Command/check | Result |
|---|---|
| `npm test` | PASS at that historical revision: 83 passed, 0 failed, 0 skipped, using disposable PGlite-compatible PostgreSQL and local HTTP servers; no configured database was used. |
| `npm run build` | Historical PASS; the former app chunk exceeded 300 kB before route splitting. |
| `npm run lint` | Exit 0; historical warning count is superseded by the current zero-warning run above. |
| `git diff --check` | PASS |
| `systemd-analyze calendar '*-*-* 05:00:00 Asia/Kolkata'` | PASS; next schedule recognized as 05:00 IST. |
| `systemd-analyze verify` on new units | PASS; unrelated host AnyDesk legacy PIDFile notice only. |
| `npm audit fix` | PASS at run time: 0 vulnerabilities; updated React Router to 7.18.7. A later `npm audit --omit=dev` request failed because npm registry DNS was unavailable. |

Local runtime was Node 20.20.2 / npm 10.8.2; `package.json` now targets Node 24, so Node 24 execution is NOT TESTED. `npm ci`, `uv sync`, `uv run pytest`, native PostgreSQL, Chromium/Firefox/WebKit browser acceptance, the exact question-bank scenario, staging restore, and production verification are NOT TESTED. The requested full functional acceptance is therefore BLOCKED despite the passing automated suite.
