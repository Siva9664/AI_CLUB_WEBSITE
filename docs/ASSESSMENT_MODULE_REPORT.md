# Assessment Management System Report

Date: 2026-11-29

> **Historical verification note (2026-12-04):** The assessment workflows remain on the Express API and their prior 83-test result is not a current rerun. The latest `npm test` attempt was blocked before tests started because loopback binding returned `EPERM`. The full 50/40/30 question-bank scenario, browser workflows, native PostgreSQL, backup restoration, and production acceptance remain unverified. No assessment API has been migrated to FastAPI; see [API_MIGRATION_MATRIX.md](API_MIGRATION_MATRIX.md).

## Integration delivered

The assessment upgrade is integrated into the existing AI Club admin and student workspaces, authentication, PostgreSQL repository, notification visibility rules, and result review pages. It does not create a separate application.

### Question bank

- Manual MCQ, multiple select, true/false, short answer, descriptive, and coding question workflows remain supported.
- Question records include subject, topic, explanation, difficulty (`EASY`, `MEDIUM`, `HARD`), marks, review state, creator/reviewer, version, and timestamps.
- CSV and Excel uploads are parsed and validated before saving. Templates, preview totals, difficulty counts, duplicate detection, rejected-row errors, search, filters, pagination, archive/restore, and review history are available.
- Newly created and imported questions enter `pending`. Individual and bulk approval/rejection are supported; rejection requires a reason. Only approved active questions are eligible for assessment selection.

### Assessment builder and selection

- Draft configuration covers instructions, subject/topics, exact per-level counts, marks by level, custom per-question marks, passing marks/percentage, duration, schedule, attempt cap, eligibility, question/option randomization, negative marking, and result visibility.
- The frontend and backend reject non-positive totals, invalid counts, mismatched difficulty sums, unavailable difficulty pools, invalid scores, and invalid schedule ranges. Publication freezes question/scoring snapshots.
- Fixed sets and randomized pools are supported. Randomized pools select the configured count from each level, preserve total marks, and create one persistent per-student question and option order on attempt start.
- Student eligibility is resolved and persisted from active user IDs, selected students, department/year/batch/section/team/group filters, and bulk student ID imports.

### Student access and results

- Student listing, instructions, attempt, answer, history, and result APIs verify the authenticated user’s eligibility. Student navigation and cards use the authorized server list and hide when no current assessment, active attempt, or released result is available.
- The backend enforces availability dates, attempt limits, attempt ownership, immutable timers, deadlines, submission idempotency, and scoring. Correct answers are omitted until configured result release.
- Attempts retain question and answer-option snapshots. Admin review shows the exact question and option order, student responses, answer status, timing, difficulty performance, score, and audited manual corrections.
- The UI reports total attempt duration and each answer's last-saved timestamp. Per-question time-spent is explicitly marked as untracked because the current answer model does not record a reliable per-question timer.
- Result release can be immediate, after closure, manual, or hidden, with per-field visibility rules. Admin results and individual attempt exports support Excel, CSV, and PDF.

## Database changes

Added PostgreSQL migration `server/migrations/pg/010_assessment_question_bank_and_attempt_snapshots.sql`.

- Extends `assessment_bank_questions` and `assessment_questions` with classification, version, review, option identity, explanation, and scoring snapshot fields.
- Adds `assessment_question_versions`, `assessment_question_review_history`, and `assessment_attempt_questions`.
- Adds assessment configuration fields and published difficulty-distribution constraint.
- Adds student profile batch, section, and team fields; attempt submission reason and result-availability timestamps; stable answer option identifiers.
- Updates backup/restore table coverage and PostgreSQL migration readiness to migration 10.

See [PostgreSQL schema notes](docs/POSTGRESQL_SCHEMA.md#23-assessment-engine).

## API changes

Routes remain under `/api/assessments` and use the existing session, CSRF, role, and assessment permissions.

- Question bank CRUD, paginated question listing, approved-pool listing, review history, individual/bulk review, archive/restore, CSV/XLSX templates, upload preview/import.
- Student lookup, filters, group membership, eligibility resolution and bulk student-ID import.
- Assessment draft CRUD, automatic preview, publish, open, close, cancel, unpublish, duplicate, archive, roster, attempt monitoring, individual evaluation, result release/republish, and CSV/XLSX/PDF exports.
- Student authorized assessment list, instructions, start/resume, attempt/status/history, autosaved answer updates, navigation, submit, and results.

## Validation and security

- Difficulty is strictly one of the three uppercase values at the database, API, and UI layers.
- Publication requires a positive question total and exact non-negative difficulty counts whose sum equals that total. Each level’s approved pool must meet the configured count and subject/topic filters.
- Marks and per-level randomized pool marks must preserve the configured total. Passing thresholds cannot exceed total marks. End time must be later than start time.
- File imports are restricted to CSV/XLSX, capped at 10 MB and 5,000 rows, with row-level validation and duplicate reporting.
- Scoring and timers use server-owned data. The client cannot submit correctness or mark values. Attempt IDs are owner-scoped; unpublished answers and result details are withheld.
- Admin writes use explicit management, grading, or release permission checks. Manual grade changes require a reason and are versioned in evaluation history.

## Verification

Automated coverage includes PostgreSQL migration readiness, bulk question parsing and review, strict distribution and scoring, assignment and direct-access checks, randomized/fixed snapshots, answer secrecy, submission/deadline handling, evaluation and exports, and browser workflows. A Playwright test now exercises admin question creation/review, assessment preview/publication, student submission, administrator answer review, and mobile/desktop horizontal-overflow checks.

Final local verification on Node v24.13.1:

- `npm test`: 83 passed, 0 failed. Tests used the repository's isolated in-memory PGlite PostgreSQL-compatible server; they did not touch the persistent demo or a production database.
- Playwright: admin question authoring/review, assessment preview/publication, student start/answer/submit, individual admin review, and 390px/1440px layout checks passed.
- `npm run build`: passed. Vite reports one 302.58 kB application chunk above its 300 kB advisory threshold.
- `npm run lint`: exited 0 with existing Oxlint warnings, including effect/state warnings and unused imports in unrelated modules.
- `git diff --check`: passed.
- Local demo: started at `http://localhost:5175/login`; API health returned HTTP 200. The configured local admin and student logins both reached their role dashboards.

## Remaining blockers and scope

- A native PostgreSQL server/client was not available in this workspace, so the migrations were verified through the isolated PGlite PostgreSQL-compatible test harness and the persistent portable demo. A native PostgreSQL deployment smoke test remains to be run on the target Ubuntu server.
- Production migration execution and deployment were intentionally not performed. Run the migration against the target PostgreSQL database during the approved deployment window.
- Existing Oxlint warnings and the Vite bundle-size warning remain; `npm run lint` exits successfully and `npm run build` completes.
