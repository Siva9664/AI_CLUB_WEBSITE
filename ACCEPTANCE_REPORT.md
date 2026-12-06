# Acceptance report — SIET AI Club website and assessment platform

Date: 2026-12-06 · Branch `main` · Verified at commit `25af9dd` (GitHub Actions: all four jobs green)

Statuses are **PASS**, **FAIL**, **BLOCKED** (needs something outside the code) and **NOT TESTED**. Every PASS
was produced by a command run on that commit; nothing below is estimated. Detailed evidence for the
assessment, backup and Google Sheets work: [docs/ASSESSMENT_BACKUP_ACCEPTANCE.md](docs/ASSESSMENT_BACKUP_ACCEPTANCE.md).

**Overall:** the assessment system and the backup system are complete and verified, including 500
concurrent students. The project as a whole is **not yet production-ready**, because of the open items in
section 3.

## 1. Results

| Area | Status | Evidence |
|---|---|---|
| Mandatory 120-question acceptance test (40/60 = 66.6667 %) | PASS | `test_acceptance_40_of_60` (DB, admin review, analytics, CSV, XLSX, PDF, student result) |
| Assessment engine (banks, wizard, rotating codes, attempts, grading, privacy, reports) | PASS | 90 backend tests including the real-time 60-second rotation |
| Assessment in a real browser, administrator and student, end to end | PASS | Chromium and Firefox (`admin-assessment`, `student-exam`, `auth` specs) |
| 500 concurrent students: 0 errors, 0 lost answers, 0 duplicate attempts | PASS | load run `20261206-180034` ([PERFORMANCE_REPORT.md](docs/PERFORMANCE_REPORT.md)) |
| Administrator-triggered full/incremental backups, checkpoint safety, encryption, isolated chain restore | PASS | `test_ops_backups.py`; browser backup spec in Chromium and Firefox |
| Google Sheets (three worksheets, change-only sync during backups, recovery rules) | PASS (mocked) | `backend/tests/sheets/` |
| Real Google spreadsheet | BLOCKED | approved spreadsheet, service-account key and written approval needed |
| Public site pages: render, accessibility (axe WCAG 2.1 AA), no horizontal overflow, light and dark | PASS | `public.spec.js` in Chromium and Firefox |
| WebKit (Safari engine) | BLOCKED | needs an Ubuntu 24.04 host for Playwright WebKit |
| Windows support | NOT TESTED | 17 PowerShell scripts parse cleanly with PowerShell 7; never executed on Windows |
| Ubuntu deployment scripts | PASS (static) | shellcheck clean; dry runs in CI; not run on a real Ubuntu server |
| Database migrations | PASS | fresh install and downgrade/upgrade round trip (CI); development database upgraded to `0011` after a verified backup, rows preserved |

## 2. Quality gates at `25af9dd`

| Gate | Result |
|---|---|
| Backend ruff | clean |
| Backend pytest (isolated PostgreSQL) | 319 passed |
| Frontend oxlint / vitest / build | clean / 225 passed / OK |
| Browser e2e, Chromium + Firefox | 128 runs passed (one transient Firefox page crash passed on rerun) |
| Legacy Express tests | 78 passed |
| `npm audit` frontend | 0 vulnerabilities |
| `pip-audit` backend | no known vulnerabilities |
| `npm audit --omit=dev` legacy server | 6 moderate (`glob` via `archiver`); removed when Express is retired |

## 3. Open items before production

1. Run WebKit e2e on Ubuntu 24.04.
2. Provide the approved Google spreadsheet, service-account key and approval, then run one real backup with
   Sheets.
3. Execute the Windows scripts on a Windows host.
4. Retire the legacy Express server (finish parity checks; then remove `server/`, the proxy and its unit).
5. Confirm the official logo.
6. Deploy to the Ubuntu server only after explicit approval (production deployment stays disabled).
