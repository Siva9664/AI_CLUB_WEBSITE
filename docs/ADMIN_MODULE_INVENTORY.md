# Administrator module inventory

Audit date: 2026-12-04. This inventory describes the current checkout on `audit/production-readiness-2026-12-02` at `080afa1e6193238eff653b557e7c3d0a68d26383`, plus uncommitted changes. A passing unit/integration suite does not constitute the requested browser, native PostgreSQL, staging, or production acceptance.

The active application is React/Vite + Express + `pg` + SQL migrations. The current uncommitted checkout now also contains a separate FastAPI/SQLAlchemy/Alembic/uv candidate under `backend/`; it is not serving traffic and only covers health, auth, and selected public reads. The frontend still uses Express endpoints. Full FastAPI parity remains a release blocker.

| Module | Frontend and route | API/database integration | Status and remaining acceptance |
|---|---|---|---|
| Dashboard overview | Existing `/admin/dashboard` | Existing `/api/admin/overview`, PostgreSQL counts and audit | NOT TESTED in browser |
| System health | New `/admin/system-health` | `/api/health/live`, `/api/health/ready`, `/api/v1/ping` | NOT TESTED against a running deployment |
| Site content | `/admin/content` | `/api/admin/content`; `content_entries` | BLOCKED: generic field editor; no structured block schema, revisions, restore, schedule, or preview of saved drafts |
| Events | `/admin/events` | Generic CMS `type=event` records | BLOCKED: no event-specific schema/workflow, audience, registration, or album/guest links |
| News | Existing `/admin/news`; new `/student/news` | `/api/admin/news`, `/api/public/news`; PostgreSQL news tables | Daily collection at 06:00 IST by the FastAPI worker (`ai-club-worker.service`); the old 05:00 timer is retired. Installation on the production host is not yet done (no deployment authorised) |
| Gallery and albums | `/admin/gallery` (“Gallery and Albums”) | `/api/admin/gallery`, `/api/admin/categories`, file endpoints; `gallery_items`, `gallery_categories`, `files` | BLOCKED: categories act as basic albums; no requested album fields, visibility matrix, scheduled state, archive/restore, ordering UI, video/thumbnail pipeline, or duplicate detection |
| Achievements | `/admin/achievements`, `/student/achievements`, public `/achievements` | `/api/admin/achievements`, `/api/students/achievements`, `/api/public/achievements`; achievements tables | BLOCKED: CRUD and linked student display exist; missing many requested fields and archive/schedule/featured workflows. A private-linked image authorization case is covered by integration test |
| Guests | `/admin/guests`, public `/guests` | `/api/admin/guests`, `/api/public/guests`; `guests`, `files` | BLOCKED: basic CRUD/publication works; requested profile links, featured/schedule/archive fields and event integration are absent |
| Projects | `/admin/projects` | Generic CMS `type=project`, `content_entries` | BLOCKED: not a dedicated project/team/repository model |
| Announcements | `/admin/announcements` | Generic CMS announcement records plus existing `announcement.*` settings | BLOCKED: no single audience-aware record with scheduling, expiry, targeted delivery, or shared student/public authorization |
| Contact details | `/admin/contact` | `/api/admin/settings/:key`; public settings | BLOCKED: backed settings UI works, but revision/restore and full requested contact/social fields are not acceptance-tested |
| Navigation and footer | `/admin/navigation-footer` | Validated settings keys and safe public links | BLOCKED: current settings CRUD is present; visibility/version restore and browser acceptance are missing |
| Website preview | `/admin/website-preview` | Existing public rendering | BLOCKED: iframe preview does not preview unsaved draft content or provide viewport/revision controls |
| Students | Existing `/admin/students` | Existing PostgreSQL user/profile APIs | NOT TESTED against the complete requested regression matrix |
| Assessments and review | Existing `/admin/assessments`, `/admin/assessment-review`, `/admin/analytics` | Existing assessment APIs/tables | NOT TESTED against the exact 50/40/30 question-bank scenario in the request |
| Community and moderation | Existing `/admin/community`, `/admin/moderation` | Existing community PostgreSQL APIs | NOT TESTED in browser this turn |
| Notifications | Existing `/notifications` | Existing notification APIs/tables | NOT TESTED in browser this turn |
| Admin accounts | New `/admin/admins` | Express `/api/admin/users`; FastAPI candidate now exposes matching compatibility paths over `users`, `sessions`, `student_profiles`, `profile_skills`, and `activity_logs` | BLOCKED: FastAPI route/database behavior and concurrent final-super-admin guard are not integration-tested; frontend has not cut over |
| Roles and permissions | New `/admin/roles` (same account component) | Existing per-account permission arrays | BLOCKED: displayed profiles are presets, not persistent editable role records or a permission matrix |
| Activity logs | New `/admin/activity` | Express `/api/admin/activity-logs`; FastAPI candidate now has permission-checked read/search/filter/pagination endpoints over `activity_logs` | BLOCKED: FastAPI runtime/database behavior, request ID/client metadata, full domain event writes, and retention acceptance are unverified |
| File manager | New `/admin/files` | `/api/admin/files` list/upload/preview/download/replace/delete; local storage + `files` | BLOCKED: basic operations/reference protection exist; archive, complete module integration, and browser/security acceptance are incomplete |
| Site settings | New `/admin/settings` | `/api/admin/settings`; `settings` | BLOCKED: validated tabs exist; settings history/restore and some security/status indicators are absent |
| Email, templates, delivery | No page or service | No PostgreSQL outbox/worker/template/delivery API found | BLOCKED |
| SMTP settings | No SMTP control page | Secrets intentionally stay outside public settings; no SMTP service configured | BLOCKED; delivery is not implemented or configured |
| Backup management | No admin page | Existing host-side backup/restore scripts only | BLOCKED; no admin backup API/UI or browser acceptance |
| News scheduler controls | No admin scheduler page | New systemd timer/service configuration; existing authenticated collection endpoint | BLOCKED until deployment config, credentials, source policy, and an actual scheduled run are verified |

## Current route and authorization notes

All newly added `/admin/*` routes are behind `ProtectedRoute` and capability checks. Administrator APIs retain server-side permission middleware. `/admin/admins` and `/admin/roles` require Super Administrator. Public APIs expose only published content; the student achievement API adds published private records linked to the authenticated student. The current permission model stores permission arrays on users; it does not implement role records or delegated permission-management policy.

## Release decision

The implementation is useful and testable, but the requested full portal is **not complete**. Do not deploy or report production readiness while any BLOCKED or NOT TESTED acceptance above remains.
