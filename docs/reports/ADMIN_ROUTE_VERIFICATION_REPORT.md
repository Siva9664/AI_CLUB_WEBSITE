# Administrator route verification

Date: 2026-12-04. Routes are defined in `src/App.jsx`; menu entries and capabilities are in `src/components/DashboardShell.jsx`.

This table records the existing Express-backed frontend routes. It does not verify FastAPI route parity or runtime behavior. The FastAPI candidate currently maps only the subset listed in [API_MIGRATION_MATRIX.md](API_MIGRATION_MATRIX.md); most domain endpoints remain unimplemented.

The previously recorded 83/83 suite result is historical. The latest `npm test` attempt was blocked before execution by sandbox `listen EPERM`; current frontend lint is clean, while FastAPI account routes have only passed Python syntax compilation.

| Route | Page | Frontend guard | Backend state |
|---|---|---|---|
| `/admin/dashboard` | Existing overview | Admin | Existing `/api/admin/overview` |
| `/admin/system-health` | New health view | Admin | `/api/health/live`, `/api/health/ready`, `/api/v1/ping` |
| `/admin/content` | Generic CMS editor | Content capability set | `/api/admin/content` CRUD |
| `/admin/events` | CMS editor filtered to `event` | `content:site` | Generic CMS CRUD |
| `/admin/news` | News Management | `content:news` | `/api/admin/news` and existing source/policy/run APIs |
| `/admin/gallery` | Gallery/categories | `content:gallery` | `/api/admin/gallery`, `/api/admin/categories`, files |
| `/admin/achievements` | Achievement CRUD | `content:site` | `/api/admin/achievements` |
| `/admin/guests` | Guest CRUD | `content:site` | `/api/admin/guests` |
| `/admin/projects` | CMS filtered to `project` | `content:site` | Generic CMS CRUD |
| `/admin/announcements` | CMS announcement entries | `content:site` | Generic CMS CRUD; no audience scheduling model |
| `/admin/contact`, `/admin/navigation-footer`, `/admin/settings` | Settings tabs | `settings:manage` | `/api/admin/settings` |
| `/admin/website-preview` | Public website iframe | Content capability set | Public routes; no unsaved draft preview |
| `/admin/files` | File manager | Content capability set | `/api/admin/files` and file subroutes |
| `/admin/activity` | Audit viewer/export | `audit:read` | `/api/admin/activity-logs` |
| `/admin/admins`, `/admin/roles` | Accounts / permission presets | Super Administrator | `/api/admin/users`; roles are not persistent records |

Existing student/academic/community/notification routes remain in the app. The source route list was reviewed and the isolated test suite passed (83/83). This is not browser verification. Email, SMTP, admin backup and scheduler-control pages do not exist; no placeholder routes were added for those missing services. Backend authorization remains required independently of the menu.
