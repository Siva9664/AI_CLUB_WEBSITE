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
  Only approved questions can be drawn into an assessment.
- **Versioning:** every edit creates a new immutable version (enforced by a trigger) and returns the question to `draft`.
  Published assessments are pinned to the version they froze.
- **Import (CSV/XLSX):**
  - Limits: at most 5 MB and 2000 rows per file.
  - `GET /import-template` returns the column layout.
  - `import/preview` reports per-row errors and duplicates, both within the file and against the bank (matched on the
    normalized prompt plus options).
  - `import/commit` takes `on_invalid` (`reject` or `skip`) and `initial_status` (`draft` or `pending`).
- **Export:** CSV or XLSX. Cells that a spreadsheet would treat as formulas are escaped.

## Assessment wizard and lifecycle

- **Configuration:**
  - one or more source banks;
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

`test_reports.py` covers the report endpoints, `test_admin_lifecycle.py` duplicate, cancel, open-now and eligibility preview/import.

`test_acceptance.py` covers the full scenario:

- 120 approved questions (50 easy, 40 medium, 30 hard);
- 10/10/10 served at 1/2/3 marks;
- 8/7/6 correct, giving 40/60 = 66.6667%;
- checked against the database rows, admin review, analytics, CSV/XLSX/PDF exports and every student-visibility case.
