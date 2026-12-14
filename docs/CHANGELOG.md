# Changelog

## 2.0.0 — 2026-12-07 (prepared; not tagged or deployed)

Question banks (2026-12-14): drafts and rejected questions can be approved directly (per question, in the preview or
in bulk) without the submit step; each question has a Preview dialog; *Select all* selects every question on the page.
No database change.

LAN deployment under systemd (2026-12-14; see `deployment/LAN_SYSTEMD.md`): `scripts/lan-systemd-install.sh`
installs `ai-club-lan-api`, `ai-club-lan-worker` and `ai-club-lan-web` (grouped by `ai-club-lan.target`) from
`deploy/systemd/lan/`, so the LAN site starts at boot without a login and restarts after a crash; the API and worker
wait for PostgreSQL. The hotspot profile connects at boot. `scripts/lan-redeploy.sh` drives the units with
`systemctl` when they are installed; `scripts/lan-service.sh` manages them. Production units are unchanged.

Assessment wizard (2026-12-11): the per-bank allocation now lives on one step, *Question banks and marks*: a row per
bank with its own searchable bank dropdown and Easy/Medium/Hard counts, *Add question bank* / *Remove*, marks per
difficulty and a live summary (banks, questions, marks, difficulty totals). The separate difficulty step is skipped
in per-bank mode, and a reopened draft restores every row. No backend or database change.

Home page (2026-12-10):

- The home hero shows a 3D AI processor: a glass die over a grid of neural cells that light up in waves, circuit
  traces with pulses of light running into the pins, and rings hovering above. It floats, leans toward the cursor
  and eases back as the page scrolls, in both themes. Visitors without the live scene (reduced motion, no WebGL,
  Data Saver, weak devices) and every visitor before it loads see a still render of it instead of the network
  drawing. The sign-in background is unchanged.
- Production: uvicorn keeps idle keep-alive connections 75 s and Nginx closes its idle upstream connections after
  30 s, so Nginx never reuses a connection the API has just closed (which fails with a 502). Requests that
  carry neither the session nor the CSRF cookie are limited per address only, so the first requests of a full
  examination hall no longer share one per-client bucket.

Assessments and student onboarding (2026-12-10; migration `0018_assessment_bank_allocations`; see
`ASSESSMENT_ENGINE.md` and `deployment/ASSESSMENT_BANKS_MIGRATION.md`):

- An assessment can take an exact number of questions from each of several banks (exact counts per difficulty or a
  total of any difficulty per bank), with a searchable bank picker, per-bank totals, a marks preview and per-bank pool
  checks. The allocation is frozen at publication and every attempt is drawn bank by bank. A question held by two
  banks is never served twice; a matching decides which bank serves it, so a valid allocation is always found when
  one exists, whatever the bank order. Existing assessments keep the single-pool behaviour unchanged.
- Browser tests on the production build (`scripts/dev/e2e.sh --dist`) build into their own directory instead of
  `frontend/dist`; `scripts/lan-redeploy.sh` redeploys the LAN preview with a staged build, backup-before-migrate,
  a build swap and an automatic frontend rollback. CI runs the assessment and newsroom browser suites.
- The results download is an academic summary: S.No, name, register number, marks, total, percentage and status for
  every eligible student (not attempted, in progress and pending evaluation shown as such), with optional class,
  timing and answer-count columns. Answers, activity and internal identifiers are no longer exported. The
  cross-assessment report export no longer includes the Member ID.
- Students are created, edited, imported and exported without a Member ID; the register number is the identifier.
- The assessment's closing time is calculated automatically as opening time + duration and follows both while they
  change; a later closing time can still be set by hand (for a wider window to start), with a button to return to the
  calculated time.
- Marks are entered once, on the assessment. Questions no longer have a marks field (form, import template, bank
  list, export); older import files with a marks column still import and the value is ignored.
- Question import: skipping invalid rows no longer drops a valid question that repeats an invalid row's question,
  and invalid and duplicate rows are counted separately (they were counted twice), so the preview and the
  "skipped" result match exactly what is imported.

Newsroom (2026-12-09; migration `0017_news_illustrations`; see `NEWSROOM.md`):

- `/news` and `/student/news` share one image-led feed: the newest published story as a wide lead, older stories
  newest first (publisher time, then site publication time; the id breaks ties), loaded on scroll or with Load more.
  New stories are offered with a floating button instead of moving the page, and Back restores the position.
- Every story has a picture: the publisher's image where its source permits it (credited and linked), else a stored
  AI-generated illustration (labelled, generated once in the background within a daily limit), else a designed
  category cover. A resumable backfill is available after a cost sample.
- Article pages show the credited picture with subtle depth, the text the rights allow and the original link. Club
  articles may carry a verified data figure: interactive 3D bars loaded on demand, with a static view, the full
  table, units and the source.

Technology reports (2026-12-09; migration `0016_news_reports`; see `NEWS_REPORTS.md`):

- Daily, weekly and monthly reports of the previous completed period (India time), plus category and research reports
  for any range. Each report has an executive summary, developments, category highlights, research and industry
  sections, educational relevance, takeaways and numbered sources. Each citation records whether the source is
  headline-only and what kind of evidence it is (preprint, announcement, news, editorial, event).
- Headline digests are built by code and need no external service. Optional AI-assisted narratives
  (`NEWS_REPORT_PROVIDER`: OpenAI, Anthropic, Gemini or a local model) receive only the permitted summaries, as
  untrusted data. Every statement must cite the sources it was given, and numbers or quotations not found in them
  are refused. A timeout, error or cost ceiling falls back to the digest. A narrative is never published without
  approval.
- Editorial workflow: draft, review, approve or reject with a note, publish, unpublish, archive and restore. Edits and
  regeneration create versions, and the public always sees the published version. Generation runs are recorded
  and every action is audit-logged.
- The `news.reports` job in the existing worker drafts reports at 07:00 IST (weekly on Mondays, monthly on the 1st).
  It waits for collection and for examinations in progress, recovers missed runs, and never creates two reports for
  one period. Auto-publication is optional and limited to digests.
- Public `/news/reports` and `/news/reports/:slug` (with canonical URL, Open Graph and `Article` data, listed in
  `/sitemap.xml`), article pages `/news/article/:id` with related articles and citing reports, and the student
  equivalents under `/student/news/…`. `/robots.txt` keeps private areas out of search engines.
- Admin › News gains Reports, Analytics (database counts only) and Scheduling tabs, each at its own address.
- Quantum Computing and Technology Startups categories; research and listing filters on the news API.
- `scripts/dev/news-acceptance.sh`: an end-to-end check with real feeds on a disposable database
  (`NEWS_REPORTS_ACCEPTANCE.md`).

Technology news coverage (2026-12-09; migration `0015_news_topics`):

- Ten reputable publisher feeds (Ars Technica, IEEE Spectrum, MIT Technology Review, BleepingComputer, Dark
  Reading, InfoQ, The Robot Report, Hackster.io, MIXED, UploadVR), the NIST semiconductors feed and a Hacker News technology search
  join the catalogue, all disabled until an administrator enables them. Publisher feeds use the new headline mode:
  title, link, date and attribution only; the publisher's description and images are never stored. Headlines from
  general publishers without a technology subject are rejected.
- Trending and the automatic top story are ranked by recency, source credibility and relevance, with at most two
  items from one publisher or category and one event listing; the top story is never an event listing, and the
  Latest list spreads event listings out (at most one in every six items).
- A feed longer than 1 MiB keeps its complete items within the first MiB instead of failing; the cap and the
  other fetch limits are unchanged. Entries a publisher marks as sponsored are rejected.
- Seventeen more headline publishers for Cloud and DevOps, Data Science, Software Development and Semiconductors
  and VLSI (disabled until an administrator enables them).
- Titles are decoded the way descriptions already were, so a publisher that escapes a title twice no longer
  shows a literal "&amp;" on the news pages.
- New categories with keyword rules: Cybersecurity, Cloud and DevOps, Software Development, Data Science, Robotics
  and IoT, Semiconductors and VLSI, AR and VR; AI News gets its keywords. Existing categories and keywords are kept.
- `/admin/news`: an overview (published, waiting, rejected and archived counts; last successful research; next runs;
  scheduler health; failing sources), "Research news now" (the full daily run on demand, rate limited) beside
  "Refresh all sources", and "Approve all eligible" in Needs review (confirmation of the exact list; refused if the
  list changed).
- Automatic publish and review decisions are written to the activity log (`news.automatic_decisions`).
- The News page is titled "Technology news".

Existing-server installation (2026-12-08): `scripts/preflight.sh`, `scripts/migrate-env.sh`, `scripts/nginx-site.sh`
and `scripts/cutover.sh`; explicit PostgreSQL target options validated against the live database; see
`EXISTING_SERVER_DEPLOYMENT_GUIDE.md` and `PRODUCTION_INSTALLER_AUDIT_REPORT.md`.

Production readiness (2026-12-08):

- Operator commands (`create-super-admin`, `reset-super-admin-password`) and `/api/v1/health/ready` check that the
  database is at the latest migration. An empty, legacy (pre-Alembic) or older database is named with the fix
  instead of failing on `users.failed_login_count`; startup logs the same message. The health report works without
  `alembic_version` or `schema_migrations`.
- `scripts/install.sh`: first installation in one command (new database with `--db-name`, migrations, first
  super administrator asked for interactively, health check); safe to re-run. The first deploy no longer stops
  on the pre-deploy backup of a new, empty database. New CLI commands `has-super-admin` and
  `create-super-admin --if-missing`.
- Nginx limits requests per student session and per browser, with the per-address limit as a ceiling. Addresses
  listed in `/etc/nginx/snippets/ai-club-campus-networks.conf` (a campus NAT) get a ceiling sized for a full
  examination hall; other addresses keep the previous limits.

AI news discovery (added on 2026-12-08; migration `0014_news_discovery`):

- The daily 06:00 IST run also searches GDELT DOC 2.0 and the Hacker News Algolia API (free, no key) for AI news
  worldwide. Results are metadata only (title, link, publisher, date, a short factual summary), never article text
  or images.
- Published automatically only from allowlisted publishers or when two allowlisted publishers confirm the story;
  everything else waits in the new **Needs review** tab of `/admin/news` (approve, reject, add the domain to the
  allowlist, block the domain). Discovered articles are attributed to their publisher.
- GDELT is called at most once every five seconds; search requests have their own longer time-outs; discovery
  sources run after the feeds, so a slow or failing search service does not hold up the others.
- New endpoints `discovery/domains` (list, add, remove, audit-logged); runs report `queued`.

Neural Glass design (added on 2026-12-07; [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)):

- Glass surfaces (16–24 px blur, 160 % saturation, light inner edge, hover glow, fine grain), neumorphic controls
  with a 2 px focus ring, one cyan → violet gradient, a deep-space dark theme and a pearl light theme.
- Fonts are self-hosted only (Inter and Space Grotesk variable files); the Google Fonts links are removed and the
  CSP is back to `style-src 'self' 'unsafe-inline'` and `font-src 'self'` (Nginx, the API's static server and
  `frontend/vercel.json`).
- 3D, always optional and never in the entry bundle: the home hero's glass neural core with an instanced particle
  network that follows the cursor and the scroll (bloom and depth of field on capable desktops, dark theme), 3D
  section emblems drawn in one shared canvas, the particle network behind the sign-in card, and a portal aurora
  shader (at most 30 fps, paused when idle). Static posters for reduced motion, no WebGL2, Data Saver and weak
  devices; an error boundary falls back to the poster; DPR at most 1.5. The exam screen has no 3D, no animated
  background and no blur.
- Count-up stat tiles, a progress ring for the access-code timer, page transitions, card tilt of at most 6° with
  a light reflection (off for touch and reduced motion), a masonry gallery with depth.
- New dependency: `@react-three/postprocessing` (MIT), loaded only with the hero scene on capable desktops.
- Card tilt, hover lift and the `will-change` layer apply only to a fine pointer with motion allowed, so touch
  screens no longer get a resting 3D transform or a sticky lift after a tap.
- Fixed: Firefox's page process crashed (SIGSEGV) in about one axe scan of `/news` in four. It only happened with the
  page's `aria-labelledby` section labels; the sections now use `aria-label` with the same names (0 crashes in 25
  scans, the news spec 24 of 24 in Firefox).

Automated news (added on 2026-12-07; migration `0013_news_automation`):

- A full collection at 06:00 IST every day and an incremental collection every 30 minutes that respects each
  source's own polling interval; JSON Feed support; three attempts with back-off for timeouts and server errors,
  longer waits after repeated failures and per-source health (failures in a row, last success, last error).
- Keyword categories (administrators add, edit, switch off or delete categories and their keywords) and automatic
  tags; promotional, too-short and out-of-window items are rejected and the reason is recorded.
- The same story from another publisher is recorded as extra coverage instead of a second article.
- Publisher images only for sources an administrator has confirmed permit it; downloaded through the SSRF-pinned
  client, checked, re-encoded and served from this site.
- Articles move to an archive 90 days after publication (`NEWS_ARCHIVE_DAYS`); nothing is deleted automatically.
  Administrators can archive and restore articles and refresh a single source.
- Public News page: featured story, latest, trending, topics, tag filter, archive view and an article preview that
  links to the publisher's original.
- `GET /api/v1/internal/cron/news/{daily|incremental}` for Vercel Cron or another scheduler, protected by
  `NEWS_CRON_SECRET`/`CRON_SECRET`; `backend/vercel.json` schedules the daily run.
- Fixed: the row "More actions" menu closed by itself when a text field scrolled while losing focus.
- Removed superseded phase reports and their screenshots from `docs/reports/`.

Operations and hosting (added on 2026-12-07):

- `python -m app.cli reset-super-admin-password`: sets a new password for an existing super administrator
  (prompted twice without echo, password policy, must differ from the current one). Only the password changes;
  all sessions are signed out, unused reset links cancelled and the reset is logged. Works with the local or
  the online database.
- A hosted PostgreSQL is used when `ONLINE_DATABASE_URL` is set (TLS required for non-local hosts; pooler
  detection; no connection pool on serverless hosting). Backup, restore and health scripts follow the same choice.
- Frontend and backend can be deployed as separate Vercel projects (`frontend/vercel.json`,
  `[tool.vercel]` in `backend/pyproject.toml`, [deployment/VERCEL.md](deployment/VERCEL.md)).
- Fixed: a blank home page in production builds (chunk order of `use-sync-external-store`); error boundaries
  show a Reload message instead of a blank page; no sideways scrolling on live monitoring and review with real
  attempts. Browser tests can run against the production build behind the real Nginx configuration
  (`scripts/dev/e2e.sh --dist`, also in CI).
- Environment templates list only what must be filled in, including an empty Google Sheets link line.
- Password rule: at least 8 characters (at most 128) for every account; the character-mix rule is removed.
  Passwords that are, or contain, the account's member ID, roll number, academic roll number, email name or
  name (or a word of four or more characters from it) are rejected, as are the 10,000 most common passwords of
  that length (bundled list from SecLists, MIT licence; no network calls). The same check runs in the browser and
  on the server for password changes, resets and the super-administrator CLI. Passwords are still hashed with
  scrypt.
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
