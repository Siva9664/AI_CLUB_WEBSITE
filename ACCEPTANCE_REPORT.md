# Acceptance report — SIET AI Club website and assessment platform

Date: 2026-12-07 · Branch `main` · Version 2.0.0 (prepared; not tagged, not deployed) · Code verified at
commit `e28b3b9` (CI run 47754473327). Full evidence for this update, including every load run:
[FULL_REPOSITORY_VERIFICATION_REPORT.md](FULL_REPOSITORY_VERIFICATION_REPORT.md).

Statuses are **PASS**, **FAIL**, **BLOCKED** (needs something outside the code) and **NOT TESTED**. Every PASS
was produced by a command run on that commit; nothing below is estimated. Detailed evidence for the
assessment, backup and Google Sheets work: [docs/ASSESSMENT_BACKUP_ACCEPTANCE.md](docs/ASSESSMENT_BACKUP_ACCEPTANCE.md).

**Overall:** the application is complete and verified on all three browser engines against the production
build behind the real Nginx configuration, in a clean Ubuntu 24.04 installation and with 500 concurrent students
on an emulated two-CPU server (API directly). Through Nginx, 500 students from **one IP address** fail on the
per-IP rate limits (section 3). It is **not yet deployed**:
production deployment needs explicit approval, and the items in section 4 remain.

## 1. Results

| Area | Status | Evidence |
|---|---|---|
| FastAPI is the only backend (Express retired) | PASS | parity gate: all 170 Express routes mapped; unknown `/api/*` answers JSON 404 (staging check) |
| Mandatory 120-question acceptance test (40/60 = 66.6667 %) | PASS | `test_acceptance_40_of_60` |
| Assessment engine, including the real-time 60 s code rotation | PASS | `RUN_SLOW=1 pytest tests/assessments`: 94 passed |
| Sign-in on a shared network; progressive delays; Unlock sign-in | PASS | `test_auth.py`, `test_access_codes.py`; Students/Staff page tests |
| 500 concurrent students, 12 CPUs | PASS | load run `20261206-180034` |
| 500 concurrent students, server pinned to 2 CPUs | PASS (with limitation) | load run `20261207-033723`: 0 errors, 0 lost answers, 0 duplicates; sign-in p95 ≈ 40 s. An earlier run (`20261207-033259`) failed at 500 — 6 access codes expired while queued; see [PERFORMANCE_REPORT.md](docs/PERFORMANCE_REPORT.md) |
| 500 concurrent students through the real Nginx configuration, one client IP | FAIL | nine runs (`20261207-100806` … `-103010`), all listed in the verification report: about 4 % of students refused by the per-IP limits; 0 lost answers and 0 duplicates in every run |
| Backups (full/incremental, checkpoints, encryption, isolated restore) | PASS | `test_ops_backups.py`; browser backup spec in all three engines |
| Google Sheets | PASS (mocked) | `backend/tests/sheets/` |
| Real Google spreadsheet | BLOCKED | approved spreadsheet, service-account key and written approval needed |
| Production build: home page renders (R-01), error boundaries (R-02), no sideways scrolling with real data at 320/768/1024 px (R-04) | PASS | `42eb1e0`, `8cdcf77`, `5e0f96c`; `scripts/dev/e2e.sh --dist` and CI job `e2e-dist` |
| Browser tests against `dist` behind Nginx | PASS | Chromium 84/84, WebKit 84/84, Firefox 40/40 (key suites) at `33c047c`; earlier dev-server results are "dev server only" |
| `reset-super-admin-password` (local and online database) | PASS | `backend/tests/test_cli.py`, 13 tests |
| Online PostgreSQL (`ONLINE_DATABASE_URL`) and Vercel configuration | PASS (local check) / NOT TESTED on Vercel | `test_config.py`; Vercel limitations in [docs/deployment/VERCEL.md](docs/deployment/VERCEL.md) |
| Public pages: accessibility (axe WCAG 2.1 AA), no sideways scrolling, light and dark | PASS | `public.spec.js` in Chromium, Firefox and WebKit |
| Every portal page (31 admin, 12 student): axe in both themes, no sideways scrolling 320–1920 px | PASS | `portal-a11y.spec.js` in Chromium, Firefox and WebKit |
| Colour contrast of every text token on every surface and badge, both themes | PASS | `src/styles/tokens.test.js` |
| WebKit (Safari engine) | PASS | `scripts/dev/e2e.sh --dist --browsers webkit --docker`: 84/84 |
| Ubuntu installation (`setup.sh`, `deploy.sh`, systemd units, Nginx, migrations) | PASS (container) | `scripts/dev/staging-check.sh --ref HEAD`: 30/30 (incl. headless Chromium on "/") in a clean Ubuntu 24.04 container; not run on the real server |
| Database migrations to `0012` | PASS | fresh install and downgrade/upgrade in CI; staging install |
| Windows support | NOT TESTED | PowerShell 7 parses all scripts; never executed on Windows |

## 2. Quality gates at `e28b3b9`

| Gate | Result |
|---|---|
| Backend `ruff check` / `ruff format --check` | clean / clean |
| Backend pytest (PostgreSQL 16, CI) | 378 passed; coverage 90.25 % (CI minimum 88 %) |
| Frontend oxlint / vitest / build / chunk guard | clean / 290 passed (41 files) / OK / no vendor chunk imports an application chunk |
| Browser e2e on the production build behind Nginx (CI) | 32 passed |
| Browser e2e on `dist`, all engines (`33c047c`) | Chromium 84/84, WebKit 84/84, Firefox 40/40 |
| Ubuntu staging install (`33c047c`) | 30 of 30 checks |
| `npm audit` frontend / `pip-audit` backend | 0 vulnerabilities / none known |

## 3. Known limitations

- **Sign-in speed on small servers.** Password hashing is deliberately slow. With 500 students signing in at
  once on two CPUs the p95 is about 40 s. Use 4+ CPUs, or let groups sign in a few minutes apart.
- **One campus address through Nginx.** The per-IP limits refuse about 4 % of 500 students who share one
  public address. Raising them weakens brute-force protection; the owner decides (verification report, section 4).
- **Vercel** has no persistent uploads, scheduled jobs or backups page; the Ubuntu stack remains the verified option.

## 4. Open items before production

1. Provide the approved Google spreadsheet, service-account key and approval, then run one real backup with
   Sheets.
2. Execute the Windows scripts on a Windows host.
3. Confirm the official logo.
4. Decide on the per-IP rate limits for a campus behind one address.
5. Check the production database (backup, `alembic current`, rehearsed upgrade on a copy) and add
   `TRUST_EDGE_REQUEST_START=true` and the Google Sheets lines to the existing env file by hand.
6. Tag `v2.0.0` and deploy to the Ubuntu server only after explicit approval (production deployment stays
   disabled).
