# Acceptance report — SIET AI Club website and assessment platform

Date: 2026-12-07 · Branch `main` · Version 2.0.0 (prepared; not tagged, not deployed) · Code verified at
commit `e773c13`; later commits change documentation only.

Statuses are **PASS**, **FAIL**, **BLOCKED** (needs something outside the code) and **NOT TESTED**. Every PASS
was produced by a command run on that commit; nothing below is estimated. Detailed evidence for the
assessment, backup and Google Sheets work: [docs/ASSESSMENT_BACKUP_ACCEPTANCE.md](docs/ASSESSMENT_BACKUP_ACCEPTANCE.md).

**Overall:** the application is complete and verified on all three browser engines, in a clean Ubuntu 24.04
installation and with 500 concurrent students on an emulated two-CPU server. It is **not yet deployed**:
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
| Backups (full/incremental, checkpoints, encryption, isolated restore) | PASS | `test_ops_backups.py`; browser backup spec in all three engines |
| Google Sheets | PASS (mocked) | `backend/tests/sheets/` |
| Real Google spreadsheet | BLOCKED | approved spreadsheet, service-account key and written approval needed |
| Public pages: accessibility (axe WCAG 2.1 AA), no sideways scrolling, light and dark | PASS | `public.spec.js` in Chromium, Firefox and WebKit |
| Every portal page (31 admin, 12 student): axe in both themes, no sideways scrolling 320–1920 px | PASS | `portal-a11y.spec.js` in Chromium, Firefox and WebKit |
| Colour contrast of every text token on every surface and badge, both themes | PASS | `src/styles/tokens.test.js` |
| WebKit (Safari engine) | PASS | `scripts/dev/e2e.sh --browsers webkit --docker`: 72/72 |
| Ubuntu installation (`setup.sh`, `deploy.sh`, systemd units, Nginx, migrations) | PASS (container) | `scripts/dev/staging-check.sh --ref HEAD`: 29/29 in a clean Ubuntu 24.04 container; not run on the real server |
| Database migrations to `0012` | PASS | fresh install and downgrade/upgrade in CI; staging install |
| Windows support | NOT TESTED | PowerShell 7 parses all scripts; never executed on Windows |

## 2. Quality gates at `e773c13`

| Gate | Result |
|---|---|
| Backend `ruff check` / `ruff format --check` | clean / clean |
| Backend pytest (isolated PostgreSQL) | 350 passed; coverage 90.35 % (CI minimum 88 %) |
| Assessment suite with real-time tests | 94 passed |
| Frontend oxlint / vitest / build | clean / 283 passed (39 files) / OK, 3D libraries not in the first page |
| Browser e2e, Chromium + Firefox | 143 of 144 passed; the one failure was a Firefox page crash during an axe scan of /contact, and the same tests passed 15 of 15 on rerun |
| Browser e2e, WebKit | 72 of 72 passed |
| Ubuntu staging install | 29 of 29 checks |
| `npm audit` frontend | 0 vulnerabilities |
| `pip-audit` backend | no known vulnerabilities |

## 3. Known limitations

- **Sign-in speed on small servers.** Password hashing is deliberately slow. With 500 students signing in at
  once on two CPUs the p95 is about 40 s. Use 4+ CPUs, or let groups sign in a few minutes apart.
- **Unused public files.** About 60 MB in `frontend/public` (95 files: `scroll-frames/`, `web-video/`,
  `images/panda-chatbot.gif`, posters and old logo variants) are not referenced by the code. Content stored
  in the database was not checked. Nothing has been deleted; waiting for the owner's decision.

## 4. Open items before production

1. Provide the approved Google spreadsheet, service-account key and approval, then run one real backup with
   Sheets.
2. Execute the Windows scripts on a Windows host.
3. Confirm the official logo.
4. Decide on the unused public files.
5. Tag `v2.0.0` and deploy to the Ubuntu server only after explicit approval (production deployment stays
   disabled).
