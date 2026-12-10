# Accounts, portals and operations (FastAPI)

This document covers the account administration, student self-service, community, notification, email and operations APIs under `/api/v1`. All routes run in `backend/app/api/v1/routes/`, and the business logic is in `backend/app/services/{accounts,community,notifications,system}/`.

Every route checks permissions on the backend through `require_permission(...)` (or `active_user` / `require_student`). The frontend never decides access.

## Endpoints and permissions

| Area | Paths | Permission |
|---|---|---|
| Staff accounts | `GET/POST /admin/accounts`, `GET/PATCH/DELETE /admin/accounts/{id}`, `POST …/{id}/suspend`, `…/reactivate`, `…/reset-password` | `admins:manage` |
| Students | `GET/POST /admin/students`, `GET /admin/students/facets`, `GET /admin/students/export?format=csv\|xlsx`, `GET /admin/students/import/template`, `POST /admin/students/import/preview`, `POST /admin/students/import/commit`, `POST /admin/students/bulk`, `GET/PATCH/DELETE /admin/students/{id}`, `POST …/{id}/suspend`, `…/reactivate`, `…/reset-password`, `GET …/{id}/avatar` | `users:manage-students` |
| Roles | `GET /admin/permissions`, `GET/POST /admin/roles`, `GET/PATCH/DELETE /admin/roles/{key}` | `roles:manage` |
| Self-service | `GET/PATCH /me/profile`, `GET/PATCH /me/preferences`, `GET/PUT/DELETE /me/avatar`, `GET /me/notifications`, `GET /me/notifications/unread-count`, `POST /me/notifications/read-all`, `POST /me/notifications/{id}/read` | signed in (profile editing and avatar: students only) |
| Student dashboard | `GET /student/dashboard` | student |
| Direct notifications | `GET/POST /admin/notifications`, `POST /admin/notifications/audience-preview`, `DELETE /admin/notifications/{dispatch_id}` (recall) | `notifications:send` |
| Announcements | `GET/POST /admin/announcements`, `GET/PATCH/DELETE /admin/announcements/{id}`, `POST …/{id}/publish`, `…/unpublish` | `announcements:manage` |
| Email | `GET /admin/email/summary`, `GET /admin/email/templates`, `GET/PUT /admin/email/templates/{key}`, `POST …/{key}/preview`, `POST /admin/email/test`, `GET /admin/email/outbox`, `GET /admin/email/outbox/{id}`, `POST /admin/email/outbox/bulk`, `POST …/{id}/retry`, `…/cancel`, `GET /admin/email/delivery-logs` | `email:manage` |
| Community | `/community/posts…`, `/community/comments…`, `…/vote`, `POST /community/reports`, `POST/DELETE /community/uploads…`, `GET /community/media/{id}[/thumbnail]` | signed in |
| Moderation | `GET /admin/community/summary`, `GET /admin/community/reports`, `POST …/reports/{id}/resolve`, `GET /admin/community/posts[/{id}]`, `GET /admin/community/comments`, `POST …/posts/{id}/moderate`, `POST …/comments/{id}/moderate`, `PUT/DELETE …/posts/{id}/pin`, `GET /admin/community/media/{id}[/thumbnail]` | `community:moderate` |
| Audit logs | `GET /admin/audit-logs`, `GET /admin/audit-logs/facets`, `GET /admin/audit-logs/export` (the export itself is audited) | `audit:read` |
| Settings | `GET /admin/settings`, `GET /admin/settings/history`, `PUT /admin/settings/{key}` | `settings:manage` |
| Dashboard | `GET /admin/dashboard`. Recent activity is included only with `audit:read`. | any staff account |
| System health | `GET /admin/system/health` | `system:health` |
| Backups | `GET /admin/backups`, `POST /admin/backups` (202), `POST /admin/backups/{name}/verify` (202), `GET /admin/backups/runs/{run_id}` | `backup:manage` |

The file and media manager is provided by the content track at `/api/v1/admin/content/media` (`media:manage`). It is reused here and not duplicated.

## Listings

Admin listings take `page` and `page_size` (max 100) and return `{items, total, page, page_size}`. Search and sort parameters per listing:

| Listing | Search / filters | `sort` (`order=asc\|desc`) |
|---|---|---|
| Students | `q`, `department`, `academic_year`, `batch`, `section`, `group`, `status` | `name`, `member_id`, `academic_roll_number`, `created_at`, `last_login_at` |
| Staff | `q`, `role_key`, `status` | `name`, `member_id`, `email`, `role`, `status`, `created_at`, `last_login_at` |
| Audit logs | `q`, `actor_id`, `action` (`prefix.*` allowed), `entity_type`, `entity_id`, `status`, `from`, `to` | `created_at`, `action`, `actor`, `entity_type`, `status` |
| Announcements | `q`, `status` | `created_at`, `updated_at`, `publish_at`, `published_at`, `title`, `status` |
| Email outbox | `q`, `status`, `template_key`, `from`, `to` | — |

Community feeds and moderation queues use opaque cursors instead of pages.

Bulk operations:
- `POST /admin/students/bulk` takes `{action, user_ids, group?}`, where `action` is one of `activate`, `deactivate`, `suspend`, `assign_group` or `reset_password`. The limit is 500 IDs. `reset_password` returns the temporary passwords once, as JSON and as `credentials_csv`, and is rate-limited to 5 runs per hour.
- `POST /admin/email/outbox/bulk` takes `{action: retry|cancel, ids}`.
- Student export reuses the list filters.

## Account rules

- **Students need no Member ID.** The Add and Edit Student forms, the import template and the student export use the
  register number as the visible identifier. When a student is created or imported without a Member ID, the register
  number is stored as the internal member ID (sign-in works with the register number or email). When such a student's
  register number changes, the internal member ID follows it; a Member ID that differs from the register number
  (older accounts) is kept unchanged. `member_id` stays optional in the API for compatibility, and legacy import files
  with a Member ID column still work (blank cells use the register number). Duplicate register numbers are rejected
  (409, `fields: {academic_roll_number}`), never merged.
- Member ID and register number are unique and compared case-insensitively. Each is also checked against the other identifier columns of all accounts, so one person's member ID cannot be another person's register number. Conflicts return 409 `DUPLICATE_IDENTITY` with the conflicting `fields`.
- New and reset accounts get a random temporary password, shown once, with `must_change_password` set. A reset also revokes all sessions and unused reset tokens.
- Students cannot change identity fields (member ID, register number, name, email, department, year, batch, section, group, role, status, permissions). An attempt returns 403 `PROTECTED_FIELD` and is written to the audit log with status `blocked`.
- The last active super administrator can never be suspended, deactivated, demoted or deleted (409 `FINAL_SUPER_ADMIN`). Concurrent requests are serialised by an advisory transaction lock, the same key the Express service uses, plus row locks.
- Staff cannot grant permissions they do not hold (403 `PERMISSION_ESCALATION`). They also cannot manage an account that holds permissions they lack, and only super admins manage super admins.
- An account with history (assessment attempts, linked achievements) cannot be deleted (409 `ACCOUNT_HAS_HISTORY`). Suspend it instead.
- Student import (CSV/XLSX, max 2 MB and 500 rows) runs in two steps:
  1. `preview` validates every row against the file and the database.
  2. `commit` re-validates and creates all rows or none. It accepts `expected_sha256` so that only the previewed file can be committed.
  - Formulas are rejected in XLSX, and exports neutralise formula-like cells.

## Notifications and announcements

- Direct notifications and announcements fan out one inbox row per recipient (`notification_dispatches` plus `notification_events.dispatch_id`), so recalling or unpublishing removes the deliveries.
- Audiences:
  - `all_students`
  - `students`, filtered by departments, years, batches, sections and groups
  - `users`, an explicit list of IDs
  - `staff`
  - `everyone`
- Only active accounts receive notifications, and the sender is excluded.
- An announcement can be published immediately, or scheduled with `publish_at`, which must include a timezone offset. The `announcements.publish_due` job runs every 60 seconds and publishes due announcements.
- Emails for announcements and notifications use the `announcement.general` template. Recipients who turned off `notifications.email_announcements` are skipped. Queued emails are not recalled when an announcement is unpublished.

## Email

- Transport:
  - `smtp` when `EMAIL_DELIVERY_ENABLED=true` and `SMTP_HOST` and `SMTP_FROM` are set;
  - otherwise `file` in development and test (written to `.local-runtime/mailbox/`);
  - otherwise `held` (messages stay in the queue).
- SMTP settings come from the environment only (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_STARTTLS`, `SMTP_FROM`). `/admin/email/summary` shows the effective transport and which variables are missing. It never shows credentials.
- Templates are editable. Placeholders are checked against what each template's producer supplies, and attribute access, format specs and conversions are rejected.
- Bodies of `auth.password_reset` messages are never returned by the API.
- Failed sends retry with exponential backoff up to 5 attempts. `retry` re-queues failed, held or cancelled messages.
- Every status change of `email_outbox` is recorded in `email_delivery_events` by a database trigger, which captures every producer.

## Settings

The keys come from a fixed registry with per-key validation. Secret-looking keys are refused, because secrets stay in the environment. Every change is recorded in `settings_history` and the audit log.

Migration 0006 adds these defaults if they are missing:
- `assessments.marks_visible_default=false` (private)
- `registration.enabled=false` (public)

## Backups and restore check

- `POST /admin/backups` runs `scripts/backup.sh --label <label>`.
- `POST /admin/backups/{name}/verify` runs `scripts/restore.sh --isolated <dir>`. The script restores into a scratch database, compares row counts with the manifest, then drops the scratch database.
- The API never restores into the primary database: it never passes `--target-primary`.
- Runs execute in the background and are recorded in `job_runs` as `backup.create` or `backup.verify`. Only one run of each kind can be in progress, and each times out after 30 minutes. Script output is stored with credentials masked.
- The scripts receive the API's `DATABASE_URL`, `STORAGE_ROOT` and `BACKUP_DIRECTORY`.
- Backup directory: `BACKUP_DIRECTORY`, else `/srv/ai-club/backups` in production, else `~/aiclub-backups`.
- Scratch-database location:
  - In production with `RESTORE_ADMIN_URL` set, the scratch database is created through that URL. Pointing it at a server other than the primary is preferred.
  - In production without it, the script falls back to `sudo -u postgres` on the local server. The API's service account normally cannot use sudo, so set `RESTORE_ADMIN_URL` in the API environment for checks started from the panel.
  - In development, the isolated test cluster (127.0.0.1:5434) is used.

## Migrations

- `0005_community_notifications`: `announcements`, `notification_dispatches` and `notification_events.dispatch_id`.
- `0006_operations`: `settings_history`, `email_delivery_events` with its triggers, the `system.test` email template and the default settings above.

Both are additive. Their downgrades remove only what they added; seeded rows are removed only when unchanged.

## Tests

```
cd backend
uv run pytest -q tests/accounts tests/community tests/operations   # includes the slow backup/restore test
uv run pytest -q -m 'not slow'
```

The tests run against a fresh database on the isolated cluster (127.0.0.1:5434).

## Not covered here

- `/student/gallery`, `/student/news` and `/student/achievements` depend on the content track's schema and are not implemented in these modules.
- SMTP settings are not editable from the admin panel, so that credentials stay out of the database.
