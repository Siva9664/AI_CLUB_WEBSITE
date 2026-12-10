# AI Club Member Platform — PostgreSQL Database Schema Reference

This document provides the complete PostgreSQL schema definition, entity relationships, data types, constraints, and indexing strategy for the AI Club platform.

---

## 1. Schema Overview

The database contains 24 application tables and 1 version tracking table:

```
├── Identity & Security
│   ├── users
│   ├── sessions
│   ├── student_profiles
│   └── profile_skills
├── Content Management (CMS)
│   ├── content_entries
│   ├── gallery_categories
│   ├── gallery_items
│   ├── files
│   ├── settings
│   └── activity_logs
├── Assessment Engine
│   ├── assessment_banks
│   ├── assessment_bank_questions
│   ├── assessments
│   ├── assessment_questions
│   ├── assessment_attempts
│   └── assessment_answers
├── News and Technology Reports
│   ├── news_details, news_sources, news_categories, news_coverage
│   ├── news_ingestion_runs, news_ingestion_leases
│   └── news_reports, news_report_versions, news_report_citations,
│       news_report_schedules, news_report_runs
└── Community & Moderation
    ├── community_posts
    ├── community_comments
    ├── community_post_votes
    ├── community_comment_votes
    ├── community_reports
    ├── community_media
    ├── community_media_variants
    └── community_post_attachments
```

---

## 2. Table Definitions & Constraints

### 2.1 Identity & Security

#### `users`
Accounts for administrators and students.
* `id` (`TEXT PRIMARY KEY`): Unique UUID.
* `member_id` (`TEXT NOT NULL`): Roll number or Admin ID. Unique case-insensitive index on `LOWER(member_id)`.
* `email` (`TEXT`): Contact email. Unique case-insensitive partial index on `LOWER(email)` where email is not null.
* `name` (`TEXT NOT NULL`): Full display name.
* `password_hash` (`TEXT NOT NULL`): Salted scrypt password hash.
* `role` (`TEXT NOT NULL CHECK (role IN ('admin','student'))`).
* `status` (`TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','suspended'))`).
* `permissions` (`JSONB NOT NULL DEFAULT '[]'::jsonb`): Array of permission strings.
* `must_change_password` (`BOOLEAN NOT NULL DEFAULT FALSE`): Flag forcing password change on next login.
* `password_changed_at` (`TIMESTAMPTZ`): Timestamp of last password change.
* `created_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`).
* `updated_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`).

#### `sessions`
Server-side active user sessions.
* `id` (`TEXT PRIMARY KEY`): Unique UUID.
* `token_hash` (`TEXT NOT NULL UNIQUE`): SHA-256 hash of the session token.
* `user_id` (`TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE`).
* `expires_at` (`TIMESTAMPTZ NOT NULL`).
* `created_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`).
* **Indexes:** `sessions_token_idx` on `token_hash`, `sessions_expiry_idx` on `expires_at`.

#### `student_profiles`
Extended academic profile for student accounts.
* `user_id` (`TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE`).
* `department` (`TEXT NOT NULL DEFAULT ''`).
* `academic_year` (`INTEGER CHECK (academic_year IS NULL OR (academic_year >= 1 AND academic_year <= 6))`).
* `github_url` (`TEXT`), `linkedin_url` (`TEXT`), `hackerrank_url` (`TEXT`).
* `description` (`TEXT NOT NULL DEFAULT ''`).
* `avatar_file_id` (`TEXT REFERENCES files(id) ON DELETE SET NULL`).
* `created_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`).
* `updated_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`).
* **Indexes:** `student_profiles_directory_idx` on `(department, academic_year, user_id)`.

#### `profile_skills`
Student skills for directory filtering.
* `user_id` (`TEXT NOT NULL REFERENCES student_profiles(user_id) ON DELETE CASCADE`).
* `skill_name` (`TEXT NOT NULL`).
* `sort_order` (`INTEGER NOT NULL DEFAULT 0`).
* `created_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`).
* **Primary Key:** `(user_id, skill_name)`.

---

### 2.2 Files & CMS

#### `files`
Metadata for stored media (local disk or S3 object store).
* `id` (`TEXT PRIMARY KEY`): Unique UUID.
* `original_name` (`TEXT NOT NULL`), `stored_name` (`TEXT NOT NULL`).
* `mime_type` (`TEXT NOT NULL`), `size` (`BIGINT NOT NULL`).
* `storage_key` (`TEXT NOT NULL UNIQUE`).
* `public_url` (`TEXT NOT NULL`).
* `kind` (`TEXT NOT NULL CHECK (kind IN ('image','document','video','other'))`).
* `is_public` (`BOOLEAN NOT NULL DEFAULT FALSE`).
* `purpose` (`TEXT NOT NULL DEFAULT 'cms' CHECK (purpose IN ('cms','profile-avatar'))`).
* `created_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`).
* `updated_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`).
* `uploaded_by` (`TEXT REFERENCES users(id) ON DELETE SET NULL`).
* **Trigger:** `private_files_insert_guard` & `private_files_update_guard` enforce that `profile-avatar` files are private (`is_public = FALSE`) and `purpose` cannot be changed after creation.

#### `gallery_items`
Images displayed in the public gallery.
* `id` (`TEXT PRIMARY KEY`).
* `category_id` (`TEXT REFERENCES gallery_categories(id) ON DELETE SET NULL`).
* `title` (`TEXT NOT NULL`), `caption` (`TEXT`), `alt_text` (`TEXT NOT NULL`).
* `file_id` (`TEXT REFERENCES files(id) ON DELETE SET NULL`).
* `status` (`TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','hidden'))`).
* `sort_order` (`INTEGER NOT NULL DEFAULT 0`).
* **Trigger:** `gallery_media_insert_guard` & `gallery_media_update_guard` enforce that `file_id` must reference a CMS image file.

---

### 2.3 Assessment Engine

Migration `010_assessment_question_bank_and_attempt_snapshots.sql` extends the existing assessment tables and adds immutable question, review, and attempt records. PostgreSQL is authoritative for runtime state and scoring.

#### Question bank and review history

* `assessment_banks` groups questions by year and batch.
* `assessment_bank_questions` stores question text, type, options, correct answer, explanation, subject, topic, marks, difficulty, creator/reviewer, review state, and timestamps. Difficulty is constrained to `EASY`, `MEDIUM`, or `HARD`; review state is constrained to `pending`, `approved`, `rejected`, or `archived`.
* `assessment_question_versions` preserves versioned question and option data after edits.
* `assessment_question_review_history` records review decisions, actor, previous/new state, reason, and time.
* Imported questions start pending review. Assessment generation reads approved, active questions only.

#### Published assessment configuration

* `assessments` stores draft/published lifecycle, title and instructions, date window, duration, attempt cap, assignment mode, subject/topic filters, exact difficulty counts, per-difficulty/custom marks, optional passing score, randomization mode, negative marking, and result visibility policy.
* A database check enforces `easy_count + medium_count + hard_count = question_count` for published assessments. The API also verifies pool availability, difficulty distribution, marks, date ordering, and passing score before publication.
* `assessment_source_banks` links an assessment to its banks in order (`position`, unique per assessment). Since migration `0018` each link also holds the bank's own allocation (`difficulty_mode`, `easy_count`, `medium_count`, `hard_count`, `question_count`, with a check that exact counts add up). `assessments.bank_allocation` is `pooled` (one pool, as before) or `per_bank`; a published `per_bank` assessment must carry its frozen `bank_plan` (JSON array), enforced by a check constraint.
* `assessment_questions` freezes the published question and scoring versions. A randomized assessment stores the complete approved candidate pool and uses the configured exact distribution for each attempt.
* `assessment_assigned_students`, `assessment_student_groups`, and `assessment_group_members` persist student/group eligibility. Profile section, team, and batch fields support academic filters.

#### Student attempts and result release

* `assessment_attempts` stores the server-authoritative start/expiry/submission timestamps, attempt number, status, scoring, and result-availability snapshot. Unique `(assessment_id, student_id, attempt_number)` prevents duplicate attempt numbers.
* `assessment_attempt_questions` stores each student’s exact question version, scoring, and option order. It prevents refreshes or later bank edits from changing that attempt.
* `assessment_answers` stores the response using stable option IDs, review flags, and backend-awarded marks. Correct-answer data is never returned in the active student attempt response.
* `assessment_evaluation_history` and assessment audit events record evaluator changes, reason, publication, and result corrections.

All of these tables use PostgreSQL primary/foreign keys and indexes. Attempt creation, answer updates, submission, evaluation, and result publication run through PostgreSQL transactions with server-side authorization.

---

### 2.4 Community & Moderation

#### `community_posts`
Feed posts with titles, body text, tags, link URLs, locking, and pinning.
* Maximum 3 pinned announcements enforced by application layer and moderation transaction.
* `status` (`visible`, `hidden`, `removed`, `deleted`).
* Deleted posts retain tombstones (`deleted_at`, `status = 'deleted'`).

#### `community_comments`
Threaded discussion comments.
* Maximum depth of 2 (top-level comment, reply, sub-reply).
* Composite foreign key: `FOREIGN KEY (parent_id, post_id) REFERENCES community_comments(id, post_id)` guarantees comments remain within the same post.
* Trigger: `community_comment_parent_guard` enforces valid depth hierarchy and prevents cycles.
* Trigger: `community_comment_ancestry_immutable` prevents altering `parent_id`, `post_id`, or `depth`.

#### `community_post_votes` & `community_comment_votes`
Upvotes and downvotes (+1, -1).
* Composite primary keys `(user_id, post_id)` and `(user_id, comment_id)` guarantee exactly one vote per user per entity.

#### `community_reports`
User moderation reports.
* Check constraint: `CHECK (((post_id IS NOT NULL)::int + (comment_id IS NOT NULL)::int) = 1)` guarantees reports target either a post or a comment, never both.

#### `community_media`, `community_media_variants`, `community_post_attachments`
Private image uploads for posts.
* Trigger: `community_attachment_owner_guard` ensures media attached to a post belongs to the author of the post.

### 2.5 News and Technology Reports

News articles are `content_entries` rows (`page_key = 'news'`) with a `news_details` row: source, canonical URL
(unique per article), category, content type, approval, archive state and publication date. Sources, categories,
coverage by other publishers, collection runs and the collection lease are described in `NEWS_AGGREGATION.md`.
Reports (migration `0016_news_reports`; see `NEWS_REPORTS.md`):

#### `news_report_schedules`
One row per periodic type (`kind` primary key: `daily`, `weekly`, `monthly`), with `enabled`, `run_at` (time in
India time, default 07:00), `method` (`digest` or `narrative`), `auto_publish` and `max_articles`.
* Check constraint: `auto_publish` only with the `digest` method (narrative reports always need approval).

#### `news_reports`
One report: `id`, unique `slug`, `kind`, `title`, `period_start` and `period_end` (timestamptz, IST boundaries), `scope`
(JSONB: categories, publishers, maximum), `origin` (`schedule` or `admin`), `status` (`draft`, `in_review`,
`approved`, `rejected`, `published`, `unpublished`, `archived`), `current_version`, `published_version` (what the
public sees), review note, `created_by`, `reviewed_by`, `published_by`, `published_at` and `archived_at`.
* Partial unique index `news_reports_period_uq (kind, period_start, period_end) WHERE kind IN ('daily','weekly','monthly')`:
  at most one report per scheduled period, even when the scheduler and an administrator race.

#### `news_report_versions`
Primary key `(report_id, version)`: `title`, `content` (JSONB: sections whose blocks cite numbered sources), `method`
(`digest`, `narrative`, `edited`), `narrative` (true when the version contains AI-written text, including edits of such a version;
it needs approval before publication), `provider`, `model`, `article_count`, `note`, `created_by`, `created_at`.

#### `news_report_citations`
Primary key `(report_id, version, ref)`: `content_id` (foreign key to the article, `ON DELETE SET NULL`) and a
snapshot of `title`, `url`, `publisher`, `published_at` and `category`, plus `evidence` (type of source), `summary`
(only where the source permits one) and `headline_only`. Reports stay readable after their articles are archived
or deleted.

#### `news_report_runs`
Every generation attempt: `kind`, period, `trigger_type` (`scheduler`, `admin`), `requested_method`, `method`,
`status` (`running`, `succeeded`, `fallback`, `failed`, `skipped`), provider, model, input articles, tokens,
duration, `error`, `detail`, `actor_id`, `started_at`, `finished_at`. The scheduler stops retrying a period after
three failed runs.

All five report tables have the backup change-tracking trigger (migration `0008`).
