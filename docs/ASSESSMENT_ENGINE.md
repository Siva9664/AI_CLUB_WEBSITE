# Assessment Engine (FastAPI)

The question-bank and assessment engine lives in `backend/app/services/assessments/` and is exposed under `/api/v1`.
The schema changes are in `backend/alembic/versions/0004_assessment_engine.py`. Tests are in `backend/tests/assessments/`.

## Concepts

- **Engine versions.** Assessments created by this engine have `engine_version = 2`. Rows that existed before 0004 keep
  `engine_version = 1` and are read-only: they can be listed and reviewed, but not edited or started.
- **Clock authority.** Deadlines, code windows and expiry are computed from the application clock
  (`services/assessments/clock.py`, UTC). Client clocks are never trusted.
- **Marks.** Marks are stored as `NUMERIC` with 2 decimal places. Percentages use 4 decimal places with ROUND_HALF_UP,
  for example `66.6667`. An attempt's total is floored at 0, so negative marking can never produce a negative total.

## Question banks

- **Types:** `mcq_single`, `mcq_multi`, `true_false`, `short_answer`, `descriptive`, `coding`.
  Every option type allows at most 10 options.
- **Difficulties:** `easy`, `medium`, `hard`.
- **Workflow:** `draft → pending (submit) → approved | rejected (reject requires a reason) → archived → restore`.
  A reviewer (`question-banks:approve`) may also approve a draft or rejected question directly; the review history
  records the real from-status. The bank page has a per-question **Preview** (full text, options with the correct ones
  marked, accepted answers, coding details, explanation; Previous/Next and Approve inside the dialog) and **Select all**
  for the questions on the current page, with bulk Approve.
  Only approved questions can be drawn into an assessment.
- **Versioning:** every edit creates a new immutable version (enforced by a trigger) and returns the question to `draft`.
  Published assessments are pinned to the version they froze.
- **Import (CSV/XLSX):**
  - Limits: at most 5 MB and 2000 rows per file.
  - `GET /import-template` returns the column layout.
  - `import/preview` reports per-row errors and duplicates, both within the file and against the bank (matched on the
    normalized prompt plus options). Every row is exactly one of valid, invalid (its own errors) or duplicate:
    `valid_rows + invalid_rows + duplicate_rows = total_rows`, and `skipped_rows = invalid_rows + duplicate_rows`. Only
    a row that will be imported can be the original of a duplicate, so a valid row that repeats an invalid row's
    question is imported rather than lost.
  - `import/commit` takes `on_invalid` (`reject` or `skip`) and `initial_status` (`draft` or `pending`). `reject`
    refuses the file if any row is invalid or a duplicate; `skip` imports the valid rows and returns `skipped` (the
    rows not imported) with the invalid and duplicate counts.
- **Marks are set on the assessment only.** Bank questions carry no marks: the question form, the import template,
  the bank list and the export have no marks field. Files from older templates may still have a `default_marks`
  column; it is accepted and ignored. Grading uses the marks frozen into each published assessment (equal, per
  difficulty or per question); per-question marks start empty in the wizard and must be entered there.
- **Export:** CSV or XLSX. Cells that a spreadsheet would treat as formulas are escaped.

## Assessment wizard and lifecycle

- **Schedule:** the wizard fills *Closes at* as *Opens at* + *Duration* and keeps it in step while either changes. An
  administrator may type a later closing time (a wider window in which students can start; each attempt still lasts
  the duration and never runs past the closing time); from then on it is kept as typed, and *Use opening time +
  duration* returns to the calculated time. A saved assessment whose closing time equals opening + duration reopens
  in the calculated mode. The server still validates `closes_at > opens_at`.
- **Question banks and marks (step 2):** in per-bank mode the wizard has seven steps (the separate difficulty step
  is skipped) and step 2 holds the whole allocation on one screen:
  - a table with one row per bank: a searchable dropdown of the real question banks (each option shows its approved
    easy/medium/hard counts), Easy/Medium/Hard count inputs with "of N available" hints, the bank total and
    *Remove*. *Add question bank* adds a row; a bank already chosen in another row is not offered again, and the
    last bank cannot be removed (its row is cleared instead). The difficulty selector per row switches to a single
    "any difficulty" count. On phones each row becomes a card.
  - *Marks per question*: by difficulty (default 1/2/3), equal, or per question;
  - a live summary (`role="status"`): question banks, total questions, total marks and easy/medium/hard totals,
    updated on every change. For the 20 + 10 example with 1/2/3 marks it shows 2 banks, 30 questions, 52 marks,
    15 easy, 8 medium and 7 hard. These figures are a preview; the server recomputes them on save and publish.
  - Screenshots: `docs/evidence/assessments/wizard-banks-and-marks-1440.png` and `-390.png`.
- **Configuration:**
  - one or more source banks, allocated in one of two ways (`bank_allocation`):
    - `per_bank` (the default for new assessments): each selected bank contributes its own number of questions,
      either exact easy/medium/hard counts or a total of any difficulty. Example: 20 from *Python Programming*
      (10 easy, 5 medium, 5 hard) and 10 from *Database Management* (5, 3, 2) always serve exactly 30 questions.
      See [Questions from several banks](#questions-from-several-banks).
    - `pooled` (every assessment created before 2026-12-10): the global counts below are drawn from all selected
      banks together, exactly as before;
  - `difficulty_mode`: `unrestricted` or `per_difficulty`, with exact easy/medium/hard counts (any combination,
    including zeros);
  - fixed or randomized selection;
  - marks: equal, per difficulty, or per question;
  - negative marking (fixed, or per difficulty);
  - a pass mark or pass percentage, visible to admins only;
  - attempt limit, question and option shuffling, open and close times, duration.
- **Eligibility:**
  - Criteria: all students, student IDs, roll or member identifiers, student groups, department, year, batch, section.
  - The ID, identifier and group lists are combined as a union. Attribute filters are AND-ed. Only active students count.
  - The eligible list is fixed when the assessment is published. Change it afterwards with `PUT /eligibility`.
- **Lifecycle:**
  - `draft → preview → publish`. The lifecycle is reported as `scheduled` until the open time, then `open`.
  - `close` and `archive` follow publishing.
  - `unpublish` is allowed only while no attempts exist.
- **Publish:**
  - re-validates the whole configuration, including the pool size per difficulty;
  - freezes the candidate pool, with version IDs, into `assessment_questions`;
  - fixes the eligible-student list;
  - generates the per-assessment access-code secret.

## Access codes

- **Code:** six digits, computed as HMAC-SHA256 of `assessment-access:{window}` with the per-assessment secret, then
  RFC 4226 dynamic truncation. `window = floor(unix_time / 60)`.
- **Grace period:** the previous window's code is still accepted during the first 10 seconds of a new window.
- **Admin access:** `GET /admin/assessments/{id}/access-code` returns `{code, expires_in, window_seconds, grace_seconds}`
  with `Cache-Control: no-store`. Codes are never stored, never logged, and never written to audit details.
- **Rate limits:**
  - 10 start attempts per student per 10 minutes;
  - 300 failed codes per client IP per 10 minutes. This is generous because a whole lab can share one NAT address.
- **Started attempts:** rotation never affects an attempt that has already started. The code is checked only at start.

## Attempts

- **Deadline:** `deadline = min(started_at + duration, closes_at)`, set by the server when the attempt starts.
- **One active attempt:**
  - a partial unique index allows one `in_progress` attempt per (assessment, student);
  - an advisory lock serializes concurrent start requests;
  - a repeated start returns the active attempt.
- **Snapshots:** each served question, including its options, shuffled order, marks and keys, is saved in
  `assessment_attempt_questions.snapshot_json`. A trigger makes snapshots immutable. Students never receive keys.
- **Autosave:** `PUT /student/attempts/{id}/answers/{qid}` with `{response, client_seq}`.
  - The attempt row is locked during the save.
  - A response with an older `client_seq` is ignored and reported as `stale`.
  - The reply `{saved, stale, seq, client_seq, saved_at}` is sent after the row is committed.
- **Submit:** idempotent. A repeated submit, with or without an `Idempotency-Key` header, returns the same result.
- **Expiry:**
  - The worker job `assessments.expire_attempts` runs every 15 seconds and finalizes overdue attempts using `SKIP LOCKED`.
  - Overdue attempts are also finalized lazily whenever they are read or written.
- **Integrity events:** events such as tab switches are only logged, never acted on automatically. The limit is 60 per
  minute per attempt, with 1 to 20 events per request.

## Questions from several banks

- **Request:** `bank_allocation: "per_bank"` with `banks: [{bank_id, difficulty_mode, counts, total_count}]`, in order.
  `difficulty_mode` is `per_difficulty` (`counts` with exact easy/medium/hard numbers, at least one above zero) or
  `unrestricted` (`total_count` questions of any difficulty). `bank_ids`, the global counts and `difficulty_mode` are
  derived from the banks by the server; per-bank and global settings therefore never conflict. The server rejects
  (422) duplicate banks, unknown banks, negative or non-integer counts, a bank with no questions and more than 200
  questions in total.
- **Storage:** one row per selected bank in `assessment_source_banks` (`position`, `difficulty_mode`, `easy_count`,
  `medium_count`, `hard_count`, `question_count`; check constraints keep the counts consistent and a unique index keeps
  the order). Publishing freezes the allocation as `assessments.bank_plan`, so later edits to banks or links never
  change a published assessment or any attempt.
- **Pool check and publish:** each bank is checked against its own approved, non-archived questions (and the question
  type filter). Shortages are reported per bank (`Databases: Not enough approved hard questions: requested 2,
  available 1.`) and block publication; questions from another bank never make up a shortfall. The report adds
  `bank_allocation`, `banks` (per bank: `title`, `requested`, `available`) and `shared_questions` (questions that
  appear in more than one selected bank; pooled selections report `duplicates_excluded` instead).
- **Questions shared between banks:** two bank questions with the same type, prompt and options (normalised for case
  and spacing) are the same question, and no attempt contains it twice. A shared question stays available to every
  bank that holds it; which bank serves it is decided per attempt by a matching, not by bank order. Each quota (a
  bank, or a bank and difficulty) is filled with distinct questions using augmenting paths (bipartite b-matching), so
  an allocation is found whenever one exists: with bank 1 = {A, B, C} needing 1 and bank 2 = {A, B} needing 2, bank 1
  serves C and bank 2 serves A and B, whichever bank is listed first. If no allocation exists (more questions
  requested than the banks hold distinct questions), the pool check reports "The selected banks share questions, so
  there are not enough different questions…" and publication is blocked; counts are never reduced. Candidates are
  tried in random order (system randomness), so students receive different valid allocations. A fixed selection that
  lists the same question twice through two banks is rejected. Pooled (single-pool) selections keep the first copy of
  a shared question, as before.
- **Attempt start:** the student's questions are drawn from the frozen pool bank by bank, exactly as the frozen plan
  says, with the advisory lock that already makes start single-shot. The served questions, their order, marks and
  snapshots are stored with the attempt; refreshing or resuming returns the same attempt, never a new draw.
- **Fixed selection:** without chosen questions, each bank's questions are drawn once at publication. With chosen
  questions, the chosen set must match every bank's counts.
- **Marks:** equal marks give `marks × questions`. Marks by difficulty give Σ(count × marks) for exact banks; a bank
  of any difficulty needs the same marks for every level when the selection is randomized, so every student has the
  same maximum. The server's figure is authoritative; the wizard shows a preview.

## Grading and results

- **Objective types** are graded automatically:
  - `mcq_multi` requires an exact match of the selected set;
  - `short_answer` is compared against the accepted answers after normalization (case and whitespace).
- **Negative marks** are deducted only for wrong answers. Blank answers score 0.
- **Descriptive and coding** answers are graded manually. Code is never executed. A blank answer is graded 0
  automatically.
- **Manual grading:**
  - Endpoint: `PATCH /admin/attempts/{id}/questions/{qid}/grade`.
  - The mark must be between minus the question's negative marks and its full marks.
  - A correction needs a reason.
  - Every grade is written to `assessment_evaluation_history` and to the audit log.
- **Release.** Releasing results is a separate step. It requires all of the following:
  - the assessment is closed, or its close time has passed;
  - no attempt is in progress;
  - no answer is still waiting for manual evaluation.
- **Results report** (`GET /admin/assessments/{id}/results/export?format=xlsx|csv|pdf[&columns=...]`, permission
  `reports:export`): an academic summary only, one row per eligible or attempted student.
  - Default columns: S.No, Student Name, Register Number, Marks Obtained, Total Marks, Percentage, Status.
  - Status: `Submitted` (evaluated; marks shown), `Evaluation Pending` (submitted, manual grading outstanding; marks
    blank), `In Progress` (marks blank, never shown as a final score), `Not Attempted` (eligible, never started;
    marks blank, so it is distinct from a score of 0). With several attempts the latest submitted one counts.
  - Optional `columns` (off by default): `department`, `year`, `section`, `submission_date`, `submission_time` (IST),
    `duration` (minutes), `correct`, `incorrect`, `unanswered`. Unknown names return 422.
  - Excel: one visible worksheet, bold frozen header, filter, sized columns, marks as numbers, the percentage as a
    fraction with `0.00%` format, register numbers as text (leading zeros kept), every student-provided value stored
    as a literal string (never a formula). CSV prefixes formula-like values with `'`.
  - Never exported: questions, answers or options, answer keys, activity or integrity events, IP addresses, devices,
    internal, member or attempt IDs, raw JSON. Individual attempts stay reviewable at `/admin/attempts/{id}`.
  - File name: `Assessment_Name_Results_YYYY-MM-DD.xlsx` (date in IST).
- **Student privacy:** `GET /student/attempts/{id}/result` returns `{visible: false}` unless marks visibility is on
  *and* results are released. Only then does it return `{visible: true, obtained, max}`. Visibility is off by default.
  Students never see keys, the percentage, or pass/fail.

## Endpoints (`/api/v1`)

### Question banks — `/admin/question-banks`

- `GET /import-template`
- `GET` and `POST` on the collection
- `GET`, `PATCH` and `DELETE /{bank}`
- `GET` and `POST /{bank}/questions` (`?submit=true` submits for review)
- `POST /{bank}/questions/bulk` (bulk transition)
- `GET` and `PUT /{bank}/questions/{q}`
- `GET /{bank}/questions/{q}/versions`
- `GET /{bank}/questions/{q}/history`
- `POST /{bank}/questions/{q}/{submit|approve|reject|archive|restore}`
- `POST /{bank}/import/preview`
- `POST /{bank}/import/commit`
- `GET /{bank}/export?format=csv|xlsx`

### Assessments — `/admin/assessments`

- `GET` and `POST` on the collection
- `GET`, `PATCH` and `DELETE /{id}`
- `POST /{id}/pool-check`
- `GET /{id}/preview`
- `POST /{id}/publish`, `POST /{id}/unpublish`, `POST /{id}/close`, `POST /{id}/cancel`, `POST /{id}/archive`
- `POST /{id}/open-now` (bring the opening time of a published assessment forward)
- `POST /{id}/duplicate` (draft copy; a window that already ended is cleared)
- `PUT /{id}/eligibility`
- `POST /eligibility/resolve` (preview a rule set without saving) and `POST /eligibility/import` (CSV/XLSX of member IDs or
  register numbers; returns matched student ids, unknown and duplicate identifiers)
- `GET /{id}/eligible-students`
- `GET /{id}/access-code`
- `GET /{id}/monitor`: `summary` (`eligible`, `started`, `not_started`, `active`, `in_progress`, `submitted`, `expired`) and, per
  student, the latest attempt with `last_autosave_at` (the last autosave the server acknowledged), `event_counts`,
  `event_total` and the five most recent integrity events (`recent_events`: type and server time)
- `GET /{id}/attempts`
- `POST /{id}/marks-visibility`
- `POST /{id}/release-results`
- `POST /{id}/withhold-results`
- `GET /{id}/analytics`
- `GET /{id}/results/export?format=csv|xlsx|pdf`

### Reports — `/admin/assessment-reports`

Cross-assessment staff reporting (replaces the legacy `/api/analytics` and review endpoints). Filters on every list and export:
`department`, `academic_year`, `batch`, `section`, `category`, `assessment_id`, `search`, `date_from`, `date_to`, `status`.

- `GET` (`analytics:read`): participation and completion rates, average, highest and lowest percentage, pass rate, per
  assessment statistics, comparisons by department, academic year, batch and section, leaderboard, monthly trend, score
  distribution and filter options
- `GET /results` (`analytics:read`): one row per attempt plus one `not_started` row per eligible student, paged
- `GET /results/export?format=csv|xlsx|pdf` (`reports:export`)
- `GET /students/{id}` (`analytics:read`) and `GET /students/{id}/export`: one student's history across assessments, attempts,
  trend and performance band
- `GET /attempts/{id}/export?format=pdf|csv|xlsx` (`reports:export`): individual report with answers, keys and outcomes

Percentages use exact decimals (four places). Pass or fail follows each assessment's own rule; assessments without a rule do
not count towards pass rates. These endpoints are staff-only: students only ever receive `{visible, obtained, max}`.

### Attempts and groups

- `/admin/attempts`: `GET /{id}` (full review: identity, served questions and options, responses, keys, explanations,
  marks, total, percentage, pass/fail, difficulty breakdown, events, evaluation history); `PATCH /{id}/questions/{q}/grade`
- `/admin/student-groups`: `GET` and `POST` on the collection; `GET`, `PUT` and `DELETE /{id}`

### Student

- `/student/assessments`:
  - `GET` lists assessments;
  - `GET /summary` returns `{has_eligible, upcoming}`;
  - `GET /{id}`;
  - `POST /{id}/start` with body `{access_code}`.
- `/student/attempts`:
  - `GET /{id}`;
  - `PUT /{id}/answers/{q}`;
  - `POST /{id}/events`;
  - `POST /{id}/submit`;
  - `GET /{id}/result`.

## Permissions

| Permission | Allows |
|---|---|
| `question-banks:manage` | Create and edit banks and questions |
| `question-banks:approve` | Approve and reject questions |
| `assessments:manage` | Wizard, lifecycle and groups |
| `assessments:monitor` | Live monitoring and the access code |
| `assessments:grade` | Manual grading |
| `assessments:release` | Marks visibility, releasing and withholding results |
| `analytics:read` | Analytics |
| `reports:export` | Result exports |

Student endpoints require the student role.

## Tests

```
cd backend
uv run pytest -q tests/assessments -m 'not slow'               # uses the isolated test cluster on 127.0.0.1:5434
RUN_SLOW=1 uv run pytest -q tests/assessments -m slow          # real-time code rotation (about 75 s)
```

The one test skipped by a plain `pytest` run is `test_access_codes.py::test_real_time_rotation_across_a_60_second_boundary`:
it waits in real time across a 60-second code rotation (no frozen clock), so it runs only with `RUN_SLOW=1`.
`test_allocation.py` checks the per-bank matching against exhaustive search on 300 random overlapping bank sets.

`test_reports.py` covers the report endpoints, `test_admin_lifecycle.py` duplicate, cancel, open-now and eligibility preview/import.

`test_acceptance.py` covers the full scenario:

- 120 approved questions (50 easy, 40 medium, 30 hard);
- 10/10/10 served at 1/2/3 marks;
- 8/7/6 correct, giving 40/60 = 66.6667%;
- checked against the database rows, admin review, analytics, CSV/XLSX/PDF exports and every student-visibility case.
