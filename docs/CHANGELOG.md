# Changelog

## 2.0.0 — 2026-12-07 (prepared; not tagged or deployed)

Operations and hosting (added on 2026-12-07):

- `python -m app.cli reset-super-admin-password`: sets a new password for an existing super administrator
  (prompted twice without echo, password policy, must differ from the current one). Only the password changes;
  all sessions are signed out, unused reset links cancelled and the reset is logged. Works with the local or
  the online database.
- A hosted PostgreSQL is used when `ONLINE_DATABASE_URL` is set (TLS required for non-local hosts; pooler
  detection; no connection pool on serverless hosting). Backup, restore and health scripts follow the same choice.
- Frontend and backend can be deployed as separate Vercel projects (`frontend/vercel.json`,
  `[tool.vercel]` in `backend/pyproject.toml`, [deployment/VERCEL.md](deployment/VERCEL.md)).
- Space Grotesk is loaded from Google Fonts (the self-hosted copy remains the fallback; the CSP allows the two
  Google Fonts hosts).
- Fixed: a blank home page in production builds (chunk order of `use-sync-external-store`); error boundaries
  show a Reload message instead of a blank page; no sideways scrolling on live monitoring and review with real
  attempts. Browser tests can run against the production build behind the real Nginx configuration
  (`scripts/dev/e2e.sh --dist`, also in CI).
- Environment templates list only what must be filled in, including an empty Google Sheets link line.
- Historical reports moved to `docs/reports/`.
- Password rule simplified at the owner's request: at least 8 characters (at most 128) for every account; the
  character-mix and "no name, email or member ID" rules are removed. Passwords are still hashed with scrypt.
- Load test `--via-nginx`: 500 students from one IP address fail on the per-IP Nginx limits (about 4 % refused,
  0 lost answers, 0 duplicates); limits unchanged pending the owner's decision. Evidence:
  [FULL_REPOSITORY_VERIFICATION_REPORT.md](../FULL_REPOSITORY_VERIFICATION_REPORT.md).

Security and reliability (from the 2026-12-06 audit):

- Sign-in: one shared network (college Wi-Fi) no longer locks everyone out. Wrong passwords cause growing
  delays per account (none for the first 5, then 1, 2, 4 … up to 60 s); a correct password is never blocked
  by the network. Administrators can **Unlock sign-in** for a student or staff account.
- Access codes: a busy network only slows a student who has also failed 3 times; others are unaffected.
- Production refuses to start with a placeholder `SESSION_SECRET`.
- Forgot-password limits are per account (network flood guard kept); contact-form limits are per sender.
- A database pool timeout answers `503 SERVER_BUSY` with `Retry-After`; the exam page, sign-in, start and
  submit retry busy answers safely (submit with an idempotency key).
- Nginx security headers are defined once and no longer duplicated.
- Migration `0012`: progressive sign-in delays and 17 foreign-key indexes (including `sessions(user_id)`).
- The website checks the session with `GET /auth/session` (no 401 console error on public pages).
- three.js and React Three Fiber load only with the 3D scene; the build fails if they return to the first page.

Interface:

- One design system with shared light/dark tokens; `Dashboard.css`, `Community.css` and the legacy CSS
  bridge are removed. Glass cards, panels, navbar, sidebar and dialogs; neumorphic buttons, inputs, toggles
  and tabs. Glass 3D hero, small 3D section icons, a slow portal background, slight card tilt; reduced motion
  shows a static image; the exam page has no 3D, blur or motion.
- Administrator dashboard: figure tiles and quick actions. Student dashboard: a full grid.
- Table rows show one action and a keyboard-accessible "⋯" menu for the rest.
- The chat button is hidden on administration pages and the exam screen.
- On phones the hero visual sits below the text.
- Light-theme success, link and secondary text reach WCAG AA on every surface; every portal page is checked
  with axe in both themes and for sideways scrolling from 320 to 1920 px.
- The news page states the real collection time, 6:00 AM IST.

Quality: backend coverage is measured with greenlet tracing (90 %) and CI fails below 88 %; `ruff format` is
checked in CI; unused candidate routes and `ModulePendingPage` removed.

Platform:


- FastAPI is the only backend. The legacy Express service, its proxy, systemd unit, Windows task, tests and
  Node dependencies are removed; all 170 Express routes are accounted for in
  [API_PARITY_MATRIX.md](API_PARITY_MATRIX.md) (141 replaced, 15 merged, 14 dropped) and the parity gate runs in CI.
- New administrator Notifications and email page (`/admin/notifications`) on `/api/v1`.
- New `python -m app.cli create-super-admin` for the first administrator of a new installation.
- Deployment fix: releases are unpacked by root with readable modes; `/srv/ai-club` and `releases/` are 751,
  storage/backups/logs 750 (Nginx previously got 403 on every page).
- New `scripts/dev/staging-check.sh` (Ubuntu 24.04 container install, 29 checks) and WebKit e2e in the
  Playwright container (`scripts/dev/e2e.sh --docker`).
- Removed settings: `LEGACY_API_UPSTREAM`, `PORT`, `NODE_ENV`, `BOOTSTRAP_*`, `DEMO_*` and others (see
  [RELEASE_NOTES.md](RELEASE_NOTES.md)).

## 2026-12-04 — administrator portal integration work (unreleased)

- Added grouped admin routes/pages for gallery/catalog records, operations/settings/files/audit/health, and administrator accounts/permission presets.
- Added public events/achievements/guests/contact routes and a student news feed; added linked-student achievement API with private image authorization.
- Removed confirmed static demo datasets and placeholder editorial photographs/fallbacks.
- Added PostgreSQL migrations 013 and 014 for login audit metadata and operation status.
- Added dry-run-first targeted mock CMS cleanup script and systemd daily news timer/service configuration.
- Updated React Router to 7.18.7 and split page routes with lazy loading. The historical 83/83 suite result predates current source changes; latest `npm test` was blocked before execution by sandbox `listen EPERM`. Lint passes with zero warnings; the build passes with all JavaScript chunks below 300 kB. Full portal release gate remains blocked by missing modules, unverified FastAPI account/API behavior, browser/native PostgreSQL verification and production acceptance.
