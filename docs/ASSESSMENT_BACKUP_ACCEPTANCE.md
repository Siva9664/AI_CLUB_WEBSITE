# Assessment and backup systems — acceptance report

Date: 2026-12-06. Branch `main`. Statuses: **PASS**, **FAIL**, **BLOCKED**, **NOT TESTED**.
Every PASS below was produced by an executed command; the evidence column names it.

## 1. Assessment system

| Requirement | Status | Evidence |
|---|---|---|
| Super administrator sign-in, role redirect, forced first password change | PASS | `backend/tests/test_auth.py`; Playwright `auth.spec.js` (Chromium 28/28, Firefox 28/28 for the whole suite) |
| Student management (create, import CSV/XLSX with preview, bulk actions, unique IDs, protected fields) — API | PASS | `backend/tests/accounts/*` (CI) |
| Student / administrator management pages on the new API | NOT TESTED | being moved off the legacy API (see §5) |
| Question banks: six types, CSV/XLSX template, import preview with invalid/duplicate rows, approval, versions, archive/restore, difficulty counts | PASS | `backend/tests/assessments/test_question_banks.py`; admin Question Banks page (vitest) |
| Wizard: multiple banks, manual/random selection, all 8 difficulty combinations with exact counts (no substitution, approved only), equal/difficulty/per-question marks, negative marks, pass rule, schedule, eligibility, attempt limits, randomisation, results hidden by default | PASS | `test_wizard.py`, `test_admin_lifecycle.py`; wizard vitest incl. all 8 modes |
| Six-digit access code rotating every 60 s, rate limited, never logged | PASS | real-time test `test_real_time_rotation_across_a_60_second_boundary` (run on the committed code); `test_access_codes.py` |
| A code valid when the request arrived is honoured after server-side queueing (fairness under load) | PASS | `test_code_valid_on_arrival_is_honoured_after_server_side_queueing` |
| Server-authoritative timer, autosave with ordering, resume after refresh, idempotent submit, auto-finalise on expiry, one attempt under concurrent starts, immutable snapshots, integrity events logged only | PASS | `test_attempts.py`; Playwright exam flow in Chromium and Firefox (wrong and live code, autosave, review mark, reload-resume, submit) at 360 px |
| Automatic and manual evaluation, exact snapshot review, release/withhold | PASS | `test_grading.py`, `test_acceptance.py`; review page (vitest) |
| Student result privacy: off → nothing; on but unreleased → nothing; on and released → obtained/max only | PASS | `test_acceptance.py` (all three cases enforced in API responses); result page vitest; Playwright shows "Results are not available yet" |
| History, live monitoring (counts, last autosave, events), analytics and CSV/XLSX/PDF exports | PASS | `test_reports.py`, `test_attempts.py` monitor test, acceptance exports |
| **Mandatory 120-question test: 50/40/30 approved, 10/10/10 at 1/2/3 marks, 8/7/6 correct → 40/60, 66.6667 %** | PASS | `test_acceptance.py::test_acceptance_40_of_60` — verified in PostgreSQL rows, admin review API, analytics, CSV, XLSX, PDF and the student result; runs in every CI build |
| Assessment endpoints mapped from Express (59) | PASS | `docs/parity/assessments.tsv`, parity gate 0 problems |
| Assessment pages make no legacy API calls | PASS | parity gate lists no legacy call in any assessment page |
| Browser tests: Chromium | PASS | `scripts/dev/e2e.sh --browsers chromium` → 28 passed |
| Browser tests: Firefox | PASS | `scripts/dev/e2e.sh --browsers firefox` → 28 passed |
| Browser tests: WebKit | BLOCKED | Playwright WebKit cannot run on this host (EndeavourOS lacks its system libraries); the Ubuntu test image download (≈2 GB) timed out. Run `scripts/dev/e2e.sh --browsers webkit` on Ubuntu 24.04 |

## 2. Load and capacity

| Requirement | Status | Evidence |
|---|---|---|
| 10, 25, 50, 100, 250 concurrent students | PASS | staged run, 0 errors, 0 lost acknowledged answers, 0 duplicate attempts ([PERFORMANCE_REPORT.md](PERFORMANCE_REPORT.md)) |
| 500 concurrent students | PASS | single-stage run: 18 000 requests, 0 errors, 15 000/15 000 answers stored, 500 attempts graded, 0 duplicates |
| Verified capacity | **500** concurrent students on a shared 12-CPU development machine (4 workers); higher not tested |

Three defects found by load testing were fixed (pool exhaustion during the sign-in rush, correct
codes rejected after queueing, unbounded scrypt memory) — see the performance report.

## 3. Secure backup system

| Requirement | Status | Evidence |
|---|---|---|
| PostgreSQL + media backups with manifest, row counts, SHA-256 checksums, retention | PASS | `scripts/backup.sh`; nightly timer `ai-club-backup.timer` (02:30 IST) |
| Encryption (GPG public key; private key never needed on the server) | PASS | encrypted backup of the development database → isolated restore with the key PASSED (65 tables, media 313 entries) |
| Honest restore checks | PASS | without the key: integrity verified, test reported **blocked** (exit 3), admin API records `skipped/blocked`; wrong key and tampered file fail (`test_encrypted_backup_is_listed_and_restore_check_is_blocked_without_key`) |
| Isolated restore verification (never the live database) | PASS | `test_backup_create_and_isolated_restore_check` (real-time, run on the committed code); API only ever calls `restore.sh --isolated` (test) |
| Migration upgrade rehearsed on a restored copy, then applied | PASS | restored development backup upgraded to head with all rows preserved; development database upgraded after a verified backup (`aiclub-20261206-072925-pre-migrate-0006`) |
| Backup history and admin dashboard (create, verify with polling, no live restore from UI) | PASS | Backup and Restore page (vitest); `/api/v1/admin/backups` tests |
| Google Sheets sync: 5-minute incremental, daily 03:00 IST reconciliation, duplicate prevention, retries, isolation from auth/exams | PASS (mocked) | `backend/tests/sheets/*` (11 tests with a mocked Google API) |
| Never syncs passwords, hashes, tokens, answers, access codes or credentials | PASS | forbidden-column guard test; test that a real password hash never reaches the request body |
| Real Google Sheets synchronisation | BLOCKED | needs a private institution-approved spreadsheet, a service-account key file and approval; disabled by default (`GOOGLE_SHEETS_ENABLED=false`). Setup: [GOOGLE_SHEETS_SYNC.md](GOOGLE_SHEETS_SYNC.md) |

## 4. Quality gates (latest commit at the time of writing)

- Backend: ruff clean; pytest 248 passed (non-slow) + 2 real-time tests passed.
- Frontend: lint clean, vitest 132 passed, production build, `npm audit` 0 vulnerabilities.
- Legacy Express suite: 78 passed (until it is retired).
- GitHub Actions: frontend, backend, legacy and shell-script jobs all green.

## 5. Open items for this milestone

- Student, administrator-account, roles, audit-log, settings, media and system-health pages still call
  the legacy API; they are being moved to `/api/v1` now.
- WebKit browser run (needs Ubuntu or a faster download).
- Real Google Sheets credentials and institutional approval.

## Configuration still needed from the institution

1. A GPG key pair for backups (public key on the server, private key kept offline) — [DEPLOYMENT.md](DEPLOYMENT.md#encrypted-backups).
2. A private Google spreadsheet shared with a service account, the key file, and written approval.
