# Assessment and backup systems — acceptance report

Date: 2026-12-06. Branch `main`, verified at commit `25af9dd` (GitHub Actions: all four jobs green).
Statuses: **PASS**, **FAIL**, **BLOCKED**, **NOT TESTED**. Every PASS below was produced by a command run on
that code; the evidence column names it. Test data is synthetic; the application database was never used for
testing.

## 1. Assessment system

| Requirement | Status | Evidence |
|---|---|---|
| **Mandatory acceptance test**: 120 approved questions (50 easy / 40 medium / 30 hard); assessment of 10/10/10 at 1/2/3 marks; 8/7/6 correct → **40/60 = 66.6667 %** | PASS | `tests/assessments/test_acceptance.py::test_acceptance_40_of_60` — checked in PostgreSQL rows, admin review API, analytics, CSV, XLSX, PDF and the student result; runs in every CI build |
| Question banks: six question types, CSV/XLSX template and import preview (invalid and duplicate rows), approval workflow, versions, archive/restore, difficulty counts, only approved questions selectable | PASS | `test_question_banks.py` (7 tests) |
| Wizard: several banks, manual or random selection, all 8 difficulty combinations with exact counts and no substitution, equal / per-difficulty / per-question marks, negative marks (never below 0), pass mark, schedule, eligibility, attempt limits, randomisation | PASS | `test_wizard.py` (22), `test_attempts.py::test_all_eight_difficulty_combinations_serve_exact_counts` (8), `test_grading.py` (3) |
| Deadline = min(start + duration, closing time) | PASS | `test_attempts.py::test_deadline_is_min_of_duration_and_closing_time` |
| Six-digit access code rotating every 60 s, previous code accepted only in the 10 s grace, wrong codes rate-limited, codes never logged | PASS | `test_access_codes.py` (8) + **real-time** `test_real_time_rotation_across_a_60_second_boundary` (run with `RUN_SLOW=1`, passed) |
| A code valid when the request arrived is honoured after server-side queueing | PASS | `test_code_valid_on_arrival_is_honoured_after_server_side_queueing` |
| One attempt under concurrent starts; resume after refresh; server-authoritative timer; ordered autosave (stale sequence ignored); autosave after the deadline rejected; auto-finalise on expiry; idempotent submit under concurrent submits; immutable question snapshots; answer keys never sent to students | PASS | `test_attempts.py` (33 tests incl. parametrised) |
| Tab switches and other integrity events are logged only (never auto-submit) | PASS | `test_integrity_events_logged_rate_limited_and_never_submit` |
| Coding questions graded manually; student code never executed | PASS | `test_grading.py::test_mixed_types_negative_marking_manual_evaluation_and_release`; no execution path exists in the code |
| Result privacy: visibility off → nothing; on but not released → nothing; on and released → obtained/max only | PASS | `test_wizard.py::test_result_privacy_matrix` (4 cases), `test_reports.py::test_report_permissions_and_student_privacy` |
| Lifecycle: duplicate, conduct again, cancel (finalises running attempts), open now, close | PASS | `test_admin_lifecycle.py` (6), `test_close_finalizes_in_progress_attempts` |
| Live monitoring (status counts, last autosave, recent events), analytics, history, CSV/XLSX/PDF exports with formula neutralisation | PASS | `test_reports.py` (8), monitor tests in `test_attempts.py` |
| Whole assessment backend suite | PASS | `pytest tests/assessments -m ""` with `RUN_SLOW=1` → **90 passed, 0 failed** |
| **Browser, end to end** — administrator builds and runs an assessment; student signs in, enters the live code (a wrong code is rejected), answers, autosaves, marks for review, reloads and resumes, submits; results hidden until released | PASS | `scripts/dev/e2e.sh --browsers chromium,firefox`: `admin-assessment.spec.js`, `student-exam.spec.js`, `auth.spec.js` all passed in both browsers |
| Browser tests: WebKit (Safari engine) | BLOCKED | Playwright WebKit needs system libraries this development host (EndeavourOS) lacks; run `scripts/dev/e2e.sh --browsers webkit` on Ubuntu 24.04 |

## 2. Load and capacity (current code, including backup change tracking)

Run `20261206-180034` (`tests/load/exam_load.py --stages 10,100,500`): every virtual student signs in, starts
with the live code using two simultaneous start requests, loads 30 questions, autosaves all 30 answers and
submits twice with the same idempotency key. Scratch database on the isolated test cluster, uvicorn 4
workers, load generator and server on the same 12-CPU development machine.

| Users | Result | Requests | Errors | autosave p95 | start p95 | submit p95 | Lost answers | Duplicate attempts |
|---|---|---|---|---|---|---|---|---|
| 10 | PASS | 360 | 0 % | 22 ms | 84 ms | 25 ms | 0 | 0 |
| 100 | PASS | 3 600 | 0 % | 394 ms | 1.07 s | 344 ms | 0 | 0 |
| **500** | **PASS** | 18 000 | **0 %** | 2.56 s | 8.13 s | 1.27 s | **0** (15 000/15 000 stored) | **0** |

All 500 attempts were created exactly once, submitted and graded. Autosave p95 at 500 users rose from
1.64 s (before change tracking) to 2.56 s; there were still no errors. The full staged history is in
[PERFORMANCE_REPORT.md](PERFORMANCE_REPORT.md).

**Two-CPU server (`20261207-033723`):** 10, 100, 250 and 500 students all PASS with 0 errors, 0 lost answers
and 0 duplicate attempts (36 busy-server retries, all succeeded). Sign-in p95 at 500 students is about 40 s
(CPU-bound password hashing): use 4+ CPUs or staggered sign-in for large examinations. A previous run with
the same settings failed at 500 (6 access codes expired while queued); see PERFORMANCE_REPORT.md.

## 3. Backup system

| Requirement | Status | Evidence |
|---|---|---|
| Backups only when an authorised administrator clicks **Take Backup**; nothing scheduled | PASS | no backup job is registered; nightly timer removed; `test_ops_backups.py` |
| Full and incremental (new / modified / deleted since the last successful backup) | PASS | `test_first_incremental_is_full_then_incremental_captures_changes` (exact rows, upserts and deletes) |
| Checkpoint, versions and history in PostgreSQL; checkpoint never advances on failure; partial files removed; retry | PASS | `test_failure_never_advances_the_checkpoint_and_can_be_retried` |
| One backup at a time; interrupted runs detected | PASS | `test_only_one_backup_runs_at_a_time`, `test_interrupted_run_is_marked_failed_by_the_next_start` |
| Encrypted on local disk (GPG public key) | PASS | `test_encrypted_chain_is_blocked_without_the_key_and_passes_with_it` (no plaintext member data in the files) |
| Incremental chain restorable in an isolated database | PASS | `test_chain_restores_in_an_isolated_database` (full + 2 incrementals, all counts match, scratch DB dropped); browser: full → incremental → **Test restore passed** (`admin-backup.spec.js`, Chromium and Firefox) |
| Honest restore-test results: tampered file → failed; no restore role or no key → blocked (never "passed") | PASS | `test_tampered_file_fails_and_missing_restore_role_is_blocked`, encrypted test above |
| `BACKUP_ENCRYPTION=required` without a key fails safely | PASS | `test_required_encryption_without_a_key_fails_safely` |
| Dashboard: Take Backup (full/incremental), last success, new/modified/deleted counts, pending changes, progress, history, Sheets history, retry, restore test, recovery preview | PASS | `BackupsPage.test.jsx` (17), `admin-backup.spec.js` |
| Permissions `backup:run` / `backup:recover`, audit log | PASS | `test_permissions_and_validation`, `test_ops_admin.py` matrix |
| Migrations: fresh install and downgrade/upgrade round trip through `0011` | PASS | CI job "Alembic fresh install and downgrade/upgrade"; local round trip head → 0002 → head |
| Development database upgraded 0009 → 0011 after a verified backup, rows preserved | PASS | `aiclub-20261206-180204-pre-migrate-0011` (isolated restore check PASSED, 73 tables) |

## 4. Google Sheets

| Requirement | Status | Evidence |
|---|---|---|
| Separate Students, Administrators and Student Groups worksheets keyed by immutable UUIDs; spreadsheet URL/ID, worksheet names and key path from the environment | PASS (mocked) | `tests/sheets/test_sheets_sync.py` (first sync of all three worksheets, change-only follow-ups, role change moves the row, group changes) |
| First backup syncs everything, later backups send only changes; no scheduled sync | PASS (mocked) | `test_backup_step.py::test_backup_syncs_sheets_first_in_full_then_changes` |
| A Sheets failure never fails the backup; retry | PASS (mocked) | `test_sheets_failure_never_fails_the_backup_and_can_be_retried` |
| Never sends passwords, hashes, tokens, answers, access codes or credentials | PASS | forbidden-column guard; real password hash never in a request |
| Controlled recovery with preview and conflicts; administrator privileges never restored automatically; super administrator never touched | PASS | `test_recovery.py` (11 tests) |
| **Real Google spreadsheet** | BLOCKED | needs the institution-approved private spreadsheet, a service-account key file and written approval; disabled by default. Setup: [GOOGLE_SHEETS_SYNC.md](GOOGLE_SHEETS_SYNC.md) |

## 5. Quality gates at `e773c13` (2026-12-07)

- Backend: ruff check and format clean; pytest **350 passed** (non-slow), coverage **90.35 %** (CI minimum 88 %);
  assessment suite with real-time tests (`RUN_SLOW=1`): **94 passed**.
- Frontend: oxlint clean; vitest **283 passed** (39 files); production build OK; 3D libraries load on demand.
- Browser e2e: Chromium + Firefox **143/144 passed** (one Firefox page crash during an axe scan of /contact;
  the same tests passed 15/15 on rerun); WebKit (Playwright container) **72/72 passed**.
- `npm audit` 0 vulnerabilities; `pip-audit` no known vulnerabilities.
- Ubuntu 24.04 staging install: **29/29** checks.

## 6. Still open (outside this milestone, or needing the institution)

1. Real Google Sheets: spreadsheet, service-account key and approval.
2. Windows: the PowerShell scripts parse cleanly (PowerShell 7) but have not been executed on a Windows host.
3. Official logo confirmation.
