
## Environment Info
- Node version: v24.13.1
- npm version: 11.8.0

## Package Scripts
-     Lifecycle scripts included in draft-ai-club-website@0.0.0:
      start
        node server/index.js
      test
        node server/scripts/run-isolated-suite.js
    available via `npm run`:
      dev
        concurrently -k -n WEB,API -c cyan,yellow "npm:dev:web" "npm:dev:api"
      dev:web
        vite --mode development
      dev:preview
        vite --mode preview-local
      dev:api
        node --env-file=.env.development --watch server/index.js
      build
        vite build
      lint
        oxlint src server shared test vite.config.js
      news:collect
        node server/scripts/collect-news.js
      db:backup
        node --env-file=.env.development server/scripts/backup-database.js
      db:migrate
        node --env-file=.env.development server/scripts/migrate.js
      db:pg:migrate
        node --env-file=.env.development -e "import('./server/pg.js').then(m => import('./server/migrations/pg-runner.js').then(r => r.runPostgresMigrations(m.pool)).then(() => m.closePool()))"
      db:pg:import
        node --env-file=.env.development server/scripts/migrate-sqlite-to-pg.js
      demo:setup
        node server/scripts/portable-demo.js --setup-only
      demo:dev
        node server/scripts/portable-demo.js
      preview
        vite preview

## Dependency Installation

up to date, audited 409 packages in 2s

143 packages are looking for funding
  run `npm fund` for details

6 vulnerabilities (1 low, 3 moderate, 2 high)

To address issues that do not require attention, run:
  npm audit fix

To address all issues (including breaking changes), run:
  npm audit fix --force

Run `npm audit` for details.
- npm install: SUCCESS

## Security Audit
# npm audit report

body-parser  2.0.0 - 2.3.0
Severity: high
body-parser vulnerable to Denial of Service via trailing bytes after a compressed request body - https://github.com/advisories/GHSA-27r3-jxmh-p828
fix available via `npm audit fix`
node_modules/body-parser

fast-xml-parser  <=5.11.2
fast-xml-parser: Quadratic CPU consumption scanning unterminated stop-node tags - https://github.com/advisories/GHSA-474x-hrwr-fgx4
fix available via `npm audit fix --force`
Will install fast-xml-parser@5.12.1, which is outside the stated dependency range
node_modules/fast-xml-parser

multer  2.0.0 - 2.4.0
Severity: high
multer vulnerable to Denial of Service via a pending asynchronous fileFilter after request teardown - https://github.com/advisories/GHSA-q7qp-rjg7-q26m
fix available via `npm audit fix`
node_modules/multer

qs  6.7.0 - 6.16.0
Severity: moderate
qs : qs.stringify with arrayFormat 'comma' throws an uncaught TypeError on array elements carrying a non-callable own toString (DoS) - https://github.com/advisories/GHSA-6pq8-jhm2-2vcw
fix available via `npm audit fix`
node_modules/qs

uuid  <11.1.1
Severity: moderate
uuid: Missing buffer bounds check in v3/v5/v6 when buf is provided - https://github.com/advisories/GHSA-w5hq-g745-h8pq
fix available via `npm audit fix --force`
Will install exceljs@3.4.0, which is a breaking change
node_modules/uuid
  exceljs  >=3.5.0
  Depends on vulnerable versions of uuid
  node_modules/exceljs

6 vulnerabilities (1 low, 3 moderate, 2 high)

To address issues that do not require attention, run:
  npm audit fix

To address all issues (including breaking changes), run:
  npm audit fix --force
- npm audit: WARNINGS

## Automated Tests

> draft-ai-club-website@0.0.0 test
> node server/scripts/run-isolated-suite.js

Applying PostgreSQL migration 001_initial_schema.sql...
Applying PostgreSQL migration 002_news_aggregation.sql...
Applying PostgreSQL migration 003_reviewed_news_sources.sql...
Applying PostgreSQL migration 004_notifications.sql...
Applying PostgreSQL migration 005_assessment_unpublished.sql...
Applying PostgreSQL migration 006_assessment_assignment.sql...
Applying PostgreSQL migration 007_assessment_question_types.sql...
Applying PostgreSQL migration 008_assessment_review_flags.sql...
Applying PostgreSQL migration 009_assessment_evaluations.sql...
Tests use a disposable in-memory PostgreSQL-compatible database; configured databases are not accessed.
✔ analytics: published snapshots, fair ties, filters, reports, activity and permissions (398.625772ms)
✔ student sidebar hides assessments until an eligible published item is fetched (0.507037ms)
✔ visibility reflects the server-authorized listing and refreshes without signing in again (0.179315ms)
✔ MCQ assessment, Excel preview, role gates, immutable snapshots, attempts and hidden results against PostgreSQL (560.610851ms)
✔ verified server roles select their own workspace (0.511855ms)
✔ temporary passwords take precedence over either workspace (0.151889ms)
✔ only one frontend login exists and legacy login is a redirect (1.51818ms)
✔ authentication, CSRF, role boundaries, and reset revocation are enforced (461.318855ms)
✔ published event names, route and no invented hackathon announcements (1.367911ms)
✔ no invented achievements or event dates when none are published (0.291744ms)
✔ if public content is unavailable the bot does not mistake that for an empty collection (0.614567ms)
✔ published gallery count and public contact email are used (0.450354ms)
✔ student exams and passwords are not disclosed (0.150964ms)
✔ unknown queries fail safely (0.425665ms)
✔ both UIs use the shared engine and standalone chat route exists (0.505349ms)
✔ version 6 upgrade preserves accounts, sessions, profiles, CMS and complete assessment records (49.897866ms)
▶ Community, private images, moderation and announcements enforce persisted authorization on PostgreSQL
  ✔ guests, temporary credentials, CSRF and ordinary administrator boundaries (18.130196ms)
  ✔ images fully decode, strip metadata, stage privately and bind only to their owner (99.319847ms)
  ✔ safe current attribution, ownership, search, sorting and bounded pagination (67.993205ms)
  ✔ nested replies validate ancestry/depth and emit only a Phase 3 event (89.305056ms)
  ✔ vote retries, switching and concurrent requests preserve one vote and exact aggregates (113.019912ms)
  ✔ announcements enforce capability, limits, ordering, filters and edit review (76.971638ms)
  ✔ report queue, content/media moderation, locks and audited resolution (133.460385ms)
  ✔ comment moderation preserves descendants and excludes removed text (56.396489ms)
  ✔ report floods are throttled per user (40.925335ms)
  ✔ large lists remain bounded, deterministic and indexed with 6000 posts (552.091206ms)
  ✔ deletion tombstones, revocation, current disabled byline and staged cleanup (76.368884ms)
✔ Community, private images, moderation and announcements enforce persisted authorization on PostgreSQL (1561.852914ms)
ℹ 6000 posts, new first page: 29.9 ms; 20 rows returned
ℹ 6000 posts, top first page: 40.3 ms; 20 rows returned
ℹ 6000 posts, popular first page: 43.3 ms; 20 rows returned
✔ dashboard text, navigation, actions and status palettes meet WCAG AA contrast (1.341443ms)
✔ dashboard field boundaries and focus indicators meet non-text contrast (1.084274ms)
✔ AI Club reference-inspired light sign-in keeps contrast, access and responsive portal animation (1.158124ms)
✔ fixed public demo identities are refused in production even with correct passwords or existing sessions (332.974045ms)
✔ development example uses isolated local web/API ports and the local PostgreSQL fallback (182.446875ms)
✔ homepage videos are playable browser assets, never Git LFS pointer text (2.94573ms)
✔ original high-quality LFS masters remain untouched by the web versions (0.794771ms)
✔ additional member pages deduplicate stable IDs and retain the latest profile (2.38259ms)
✔ student provisioning, first login, profiles, directory, and private media are protected (773.621979ms)
✔ media scope migration preserves rows and quarantines a legacy avatar gallery link (33.297109ms)
✔ legacy data is backed up, restored, and migrated without row loss (31.451112ms)
✔ a blank database migrates to the current schema without requiring a backup (28.971991ms)
✔ backup and restore preserve news source policy, moderation, metadata, deduplication and run logs (124.684342ms)
✔ approved official technology news appears publicly; pending events stay hidden (84.572999ms)
✔ NASA and NIST official reviewed RSS feeds are allowlisted with disabled source switches (1618.331704ms)
✔ technology feeds retain reviewed category and ignore feed descriptions and images (8.389047ms)
✔ official event listings remain pending even when titles look like AI news (1198.785497ms)
✔ future dates in NIST event RSS are real start dates, not fictitious publication dates (3.372877ms)
✔ DNS protection blocks reserved networks while accepting the public NASA feed CDN (0.568005ms)
✔ news API authorization, CSRF, manual compatibility, moderation, source hiding and scheduler authentication (562.757402ms)
✔ RSS and namespaced Atom parsing extracts metadata without copying body, images or author personal information (5.901225ms)
✔ XML rejects malformed feeds, DTDs, entity expansion and oversized responses (1.344107ms)
✔ canonical URLs reject dangerous protocols, credentials, private literals and normalize tracking parameters (5.206927ms)
✔ fetching is allowlisted and refuses private or mixed DNS responses before opening a socket (1.579812ms)
✔ normalization validates dates, publisher and category; summaries contain only verifiable metadata (3.338576ms)
✔ opportunity expiration and unknown dates never fabricate a deadline or verification (0.24037ms)
✔ additive migration preserves manual news and ingestion is idempotent, moderated, locked, bounded and observable (1883.31554ms)
✔ notification migration delivers broadcast and targeted messages with independent read state (2024.183592ms)
✔ sitewide launcher reuses existing chatbot and exact future GIF path (1.01207ms)
✔ launcher accessibility, transparency and responsive CSS (0.568619ms)
✔ the original animation asset is a looping 256px GIF (3.119774ms)
✔ the panda is available on authenticated student and admin routes without adding the public navbar (0.213223ms)
✔ passwords use salted scrypt hashes and verify without plaintext storage (172.669535ms)
✔ students never receive administrator permissions (0.901084ms)
✔ regular admins receive only explicit or domain wildcard permissions (0.409567ms)
✔ Super Admin permission grants all administrator capabilities (0.245934ms)
✔ PostgreSQL backup, restore, integrity checksum, and transactional rollback (198.54624ms)
Unexpected idle client error in PostgreSQL pool: Received unexpected parseComplete message from backend.
Synthetic SQLite data migration verified with 100% record and constraint fidelity.
✔ SQLite to PostgreSQL synthetic data migration preserves records, relationships, and data types (1984.930837ms)
✔ production readiness requires exact complete PostgreSQL migration history without writing (1600.068656ms)
✔ PostgreSQL full schema initializes all 24 application tables, indexes, and triggers (1633.951018ms)
✔ portable demo uses isolated PGlite, not any configured production database (0.7262ms)
✔ clone demo starts its own API/frontend and ships student/admin examples (0.196204ms)
✔ the public navbar uses the shared auth session instead of always asking for login (0.875065ms)
✔ public account menu offers member profile, workspace and sign out (0.156173ms)
✔ already authenticated members bypass the login form (0.10874ms)
✔ public notifications remain mounted on every public route (0.512588ms)
✔ bootstrap users require explicit passwords and the first admin is Super Admin (125.795946ms)
✔ MCQ assessment, Excel preview, role gates, immutable snapshots, attempts and hidden results (1436.551474ms)
✔ bulk account creation: CSV and Excel, atomic validation, credentials, access and first-login change (772.471298ms)
✔ student sidebar keeps the six requested sections without notifications or directory (1.990845ms)
✔ student achievements and gallery are two independent protected pages (0.326487ms)
✔ dashboard header bell uses a router link, accessible label, active state, and real unread count (0.994666ms)
✔ existing notifications route, dashboard wrapper, inbox and unread refresh remain functional (0.145693ms)
✔ unified login derives roles securely and preserves sessions, forced changes, and shared rate limits (589.592097ms)
ℹ tests 82
ℹ suites 0
ℹ pass 82
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 30437.685167
- npm test: SUCCESS

## Production Build

> draft-ai-club-website@0.0.0 build
> vite build

vite v8.3.3 building client environment for production...
transforming...
✓ 1980 modules transformed.
rendering chunks...
computing gzip size...
dist/index.html                   1.68 kB │ gzip:   0.84 kB
dist/assets/index-DjQnjmv5.css  223.18 kB │ gzip:  42.77 kB
dist/assets/index-_NeMP2e6.js   555.76 kB │ gzip: 158.14 kB

[plugin builtin:vite-reporter] 
(!) Some chunks are larger than 500 kB after minification. Consider:
- Using dynamic import() to code-split the application
- Use build.rolldownOptions.output.codeSplitting to improve chunking: https://rolldown.rs/reference/OutputOptions.codeSplitting
- Adjust chunk size limit for this warning via build.chunkSizeWarningLimit.
✓ built in 646ms
- npm run build: SUCCESS

## Lint Checks

> draft-ai-club-website@0.0.0 lint
> oxlint src server shared test vite.config.js

server/routes/students.js:5:17: warning eslint(no-unused-vars): Identifier 'query' is imported but never used. help: Consider removing this import.
test/pg-backup-restore.test.js:11:69: warning eslint(no-unused-vars): Variable 'ORDERED_TABLES' is declared but never used. Unused variables should start with a '_'. help: Consider removing this declaration.
test/dashboard-design.test.js:44:39: warning eslint(no-useless-escape): Unnecessary escape character '"' help: Replace `\"` with `"`.
test/dashboard-design.test.js:44:45: warning eslint(no-useless-escape): Unnecessary escape character '"' help: Replace `\"` with `"`.
test/assessment-sidebar-visibility.test.js:17:65: warning eslint(no-useless-escape): Unnecessary escape character '>' help: Replace `\>` with `>`.
server/assessment-analytics.js:1:19: warning eslint(no-unused-vars): Identifier 'transaction' is imported but never used. help: Consider removing this import.
server/assessment-analytics.js:1:31: warning eslint(no-unused-vars): Identifier 'mapSequential' is imported but never used. help: Consider removing this import.
server/assessment-analytics.js:1:45: warning eslint(no-unused-vars): Identifier 'filterSequential' is imported but never used. help: Consider removing this import.
server/assessment-analytics.js:1:62: warning eslint(no-unused-vars): Identifier 'findSequential' is imported but never used. help: Consider removing this import.
server/assessment-analytics.js:1:77: warning eslint(no-unused-vars): Identifier 'forEachSequential' is imported but never used. help: Consider removing this import.
server/assessment-analytics.js:1:95: warning eslint(no-unused-vars): Identifier 'atomicHandler' is imported but never used. help: Consider removing this import.
server/profiles.js:1:43: warning eslint(no-unused-vars): Identifier 'json' is imported but never used. help: Consider removing this import.
server/routes/admin.js:7:43: warning eslint(no-unused-vars): Identifier 'revokeUserSessions' is imported but never used. help: Consider removing this import.
server/routes/admin.js:20:10: warning eslint(no-unused-vars): Identifier 'ensureStudentProfile' is imported but never used. help: Consider removing this import.
server/routes/assessments.js:408:10: warning eslint(no-unused-vars): Variable 'published_evaluation' is declared but never used. Unused variables should start with a '_'. help: Consider removing this declaration.
server/routes/assessments.js:505:10: warning eslint(no-unused-vars): Variable 'bankId' is declared but never used. Unused variables should start with a '_'. help: Consider removing this declaration.
server/routes/assessments.js:505:17: warning eslint(no-unused-vars): Variable 'questionIds' is declared but never used. Unused variables should start with a '_'. help: Consider removing this declaration.
server/routes/assessments.js:505:29: warning eslint(no-unused-vars): Variable 'eligibilityYear' is declared but never used. Unused variables should start with a '_'. help: Consider removing this declaration.
server/routes/community-moderation.js:4:10: warning eslint(no-unused-vars): Identifier 'queryOne' is imported but never used. help: Consider removing this import.
server/routes/auth.js:4:17: warning eslint(no-unused-vars): Identifier 'query' is imported but never used. help: Consider removing this import.
server/routes/auth.js:5:54: warning eslint(no-unused-vars): Identifier 'revokeUserSessions' is imported but never used. help: Consider removing this import.
server/assessment-assignment.js:3:62: warning eslint(no-unused-vars): Identifier 'findSequential' is imported but never used. help: Consider removing this import.
server/assessment-assignment.js:3:77: warning eslint(no-unused-vars): Identifier 'forEachSequential' is imported but never used. help: Consider removing this import.
server/assessment-assignment.js:3:95: warning eslint(no-unused-vars): Identifier 'atomicHandler' is imported but never used. help: Consider removing this import.
test/pg-data-migration.test.js:2:8: warning eslint(no-unused-vars): Identifier 'crypto' is imported but never used. help: Consider removing this import.
test/student-assessment-upgrade.integration.test.js:17:22: warning eslint(no-unused-vars): Variable 'audit' is declared but never used. Unused variables should start with a '_'. help: Consider removing this declaration.
server/assessment-evaluations.js:1:31: warning eslint(no-unused-vars): Identifier 'mapSequential' is imported but never used. help: Consider removing this import.
server/assessment-evaluations.js:1:62: warning eslint(no-unused-vars): Identifier 'findSequential' is imported but never used. help: Consider removing this import.
server/assessment-evaluations.js:1:77: warning eslint(no-unused-vars): Identifier 'forEachSequential' is imported but never used. help: Consider removing this import.
server/assessment-evaluations.js:1:95: warning eslint(no-unused-vars): Identifier 'atomicHandler' is imported but never used. help: Consider removing this import.
server/scripts/verify-pg-live.js:1:10: warning eslint(no-unused-vars): Identifier 'pool' is imported but never used. help: Consider removing this import.
src/components/TerminalPreview.jsx:18:7: warning react(set-state-in-effect): Calling setState synchronously within an effect can trigger cascading renders help: Effects should synchronize React with external systems. Calling setState synchronously inside an effect starts another render and is usually unnecessary. Derive the value during render, initialize state directly, or update it from the event that caused the change. Use an effect only when synchronizing with an external system.
server/scripts/backup-restore-pg.js:5:10: warning eslint(no-unused-vars): Identifier 'pool' is imported but never used. help: Consider removing this import.
server/scripts/backup-restore-pg.js:5:16: warning eslint(no-unused-vars): Identifier 'query' is imported but never used. help: Consider removing this import.
server/scripts/backup-restore-pg.js:5:23: warning eslint(no-unused-vars): Identifier 'queryRows' is imported but never used. help: Consider removing this import.
server/scripts/backup-restore-pg.js:5:51: warning eslint(no-unused-vars): Identifier 'closePool' is imported but never used. help: Consider removing this import.
server/scripts/backup-restore-pg.js:112:9: warning eslint(no-unused-vars): Variable 'reversedTables' is declared but never used. Unused variables should start with a '_'. help: Consider removing this declaration.
src/context/AuthContext.jsx:82:17: warning react(only-export-components): Fast refresh only works when a file only exports components. Use a new file to share constants or functions between components.
src/context/ThemeContext.jsx:42:17: warning react(only-export-components): Fast refresh only works when a file only exports components. Use a new file to share constants or functions between components.
src/lib/useStudentAssessments.js:32:5: warning react(set-state-in-effect): Calling setState synchronously within an effect can trigger cascading renders help: Effects should synchronize React with external systems. Calling setState synchronously inside an effect starts another render and is usually unnecessary. Derive the value during render, initialize state directly, or update it from the event that caused the change. Use an effect only when synchronizing with an external system.
src/lib/useStudentAssessments.js:40:7: warning react-hooks(exhaustive-deps): The ref's value `.current` is accessed directly in the effect cleanup function. help: The ref value will likely have changed by the time this effect cleanup function runs. If this ref points to a node rendered by react, copy it to a variable inside the effect and use that variable in the cleanup function.
src/concept/InnerCommon.jsx:5:14: warning react(only-export-components): Fast refresh only works when a file only exports components. Use a new file to share constants or functions between components.
server/scripts/qa-browser-smoke.js:1:8: warning eslint(no-unused-vars): Identifier 'assert' is imported but never used. help: Consider removing this import.
server/scripts/qa-browser-smoke.js:119:9: warning eslint(no-unused-vars): Variable 'protectedResponse' is declared but never used. Unused variables should start with a '_'. help: Consider removing this declaration.
src/pages/StudentAssessmentDetailsPages.jsx:16:17: warning react(set-state-in-effect): Calling setState synchronously within an effect can trigger cascading renders help: Effects should synchronize React with external systems. Calling setState synchronously inside an effect starts another render and is usually unnecessary. Derive the value during render, initialize state directly, or update it from the event that caused the change. Use an effect only when synchronizing with an external system.
src/pages/StudentAssessmentDetailsPages.jsx:57:17: warning react(set-state-in-effect): Calling setState synchronously within an effect can trigger cascading renders help: Effects should synchronize React with external systems. Calling setState synchronously inside an effect starts another render and is usually unnecessary. Derive the value during render, initialize state directly, or update it from the event that caused the change. Use an effect only when synchronizing with an external system.
src/pages/MemberDirectoryPage.jsx:36:21: warning react(set-state-in-effect): Calling setState synchronously within an effect can trigger cascading renders help: Effects should synchronize React with external systems. Calling setState synchronously inside an effect starts another render and is usually unnecessary. Derive the value during render, initialize state directly, or update it from the event that caused the change. Use an effect only when synchronizing with an external system.
src/components/NeuralCanvas.jsx:5:9: warning eslint(no-unused-vars): Variable 'containerRef' is declared but never used. Unused variables should start with a '_'. help: Consider removing this declaration.
src/components/AssessmentStudentSelector.jsx:3:14: warning react(only-export-components): Fast refresh only works when a file only exports components. Use a new file to share constants or functions between components.
src/components/AssessmentStudentSelector.jsx:10:17: warning react(set-state-in-effect): Calling setState synchronously within an effect can trigger cascading renders help: Effects should synchronize React with external systems. Calling setState synchronously inside an effect starts another render and is usually unnecessary. Derive the value during render, initialize state directly, or update it from the event that caused the change. Use an effect only when synchronizing with an external system.
src/components/Footer.jsx:5:16: warning react(purity): Cannot call impure function during render help: `Date` is an impure function. Calling an impure function can produce unstable results that update unpredictably when the component re-renders
src/components/ScrollVideoStory.jsx:68:7: warning react-hooks(exhaustive-deps): The ref's value `.current` is accessed directly in the effect cleanup function. help: The ref value will likely have changed by the time this effect cleanup function runs. If this ref points to a node rendered by react, copy it to a variable inside the effect and use that variable in the cleanup function.
src/pages/StudentAssessmentAttemptPage.jsx:86:3: warning react(set-state-in-effect): Calling setState synchronously within an effect can trigger cascading renders help: Effects should synchronize React with external systems. Calling setState synchronously inside an effect starts another render and is usually unnecessary. Derive the value during render, initialize state directly, or update it from the event that caused the change. Use an effect only when synchronizing with an external system.
src/pages/StudentDashboardPage.jsx:39:130: warning react(purity): Cannot call impure function during render help: `Date.now` is an impure function. Calling an impure function can produce unstable results that update unpredictably when the component re-renders
src/pages/StudentDashboardPage.jsx:39:432: warning react(purity): Cannot call impure function during render help: `Date.now` is an impure function. Calling an impure function can produce unstable results that update unpredictably when the component re-renders
src/pages/AdminStudentsPage.jsx:42:21: warning react(set-state-in-effect): Calling setState synchronously within an effect can trigger cascading renders help: Effects should synchronize React with external systems. Calling setState synchronously inside an effect starts another render and is usually unnecessary. Derive the value during render, initialize state directly, or update it from the event that caused the change. Use an effect only when synchronizing with an external system.
src/pages/AdminAssessmentsPage.jsx:69:19: warning react(set-state-in-effect): Calling setState synchronously within an effect can trigger cascading renders help: Effects should synchronize React with external systems. Calling setState synchronously inside an effect starts another render and is usually unnecessary. Derive the value during render, initialize state directly, or update it from the event that caused the change. Use an effect only when synchronizing with an external system.
src/pages/AdminAssessmentsPage.jsx:72:24: warning react(set-state-in-effect): Calling setState synchronously within an effect can trigger cascading renders help: Effects should synchronize React with external systems. Calling setState synchronously inside an effect starts another render and is usually unnecessary. Derive the value during render, initialize state directly, or update it from the event that caused the change. Use an effect only when synchronizing with an external system.
src/pages/AdminAssessmentReviewPage.jsx:26:17: warning react(set-state-in-effect): Calling setState synchronously within an effect can trigger cascading renders help: Effects should synchronize React with external systems. Calling setState synchronously inside an effect starts another render and is usually unnecessary. Derive the value during render, initialize state directly, or update it from the event that caused the change. Use an effect only when synchronizing with an external system.
src/pages/AdminAssessmentReviewPage.jsx:108:26: warning react(set-state-in-effect): Calling setState synchronously within an effect can trigger cascading renders help: Effects should synchronize React with external systems. Calling setState synchronously inside an effect starts another render and is usually unnecessary. Derive the value during render, initialize state directly, or update it from the event that caused the change. Use an effect only when synchronizing with an external system.
src/pages/AdminAssessmentReviewPage.jsx:26:35: warning react-hooks(exhaustive-deps): The ref's value `.current` is accessed directly in the effect cleanup function. help: The ref value will likely have changed by the time this effect cleanup function runs. If this ref points to a node rendered by react, copy it to a variable inside the effect and use that variable in the cleanup function.
src/pages/AdminAnalyticsPage.jsx:27:17: warning react(set-state-in-effect): Calling setState synchronously within an effect can trigger cascading renders help: Effects should synchronize React with external systems. Calling setState synchronously inside an effect starts another render and is usually unnecessary. Derive the value during render, initialize state directly, or update it from the event that caused the change. Use an effect only when synchronizing with an external system.
src/pages/AdminAnalyticsPage.jsx:27:47: warning react-hooks(exhaustive-deps): The ref's value `.current` is accessed directly in the effect cleanup function. help: The ref value will likely have changed by the time this effect cleanup function runs. If this ref points to a node rendered by react, copy it to a variable inside the effect and use that variable in the cleanup function.
src/pages/AdminAnalyticsPage.jsx:27:227: warning react-hooks(exhaustive-deps): The ref's value `.current` is accessed directly in the effect cleanup function. help: The ref value will likely have changed by the time this effect cleanup function runs. If this ref points to a node rendered by react, copy it to a variable inside the effect and use that variable in the cleanup function.
- npm run lint: SUCCESS

## Playwright Installation

added 2 packages, changed 1 package, and audited 411 packages in 18s

143 packages are looking for funding
  run `npm fund` for details

6 vulnerabilities (1 low, 3 moderate, 2 high)

To address issues that do not require attention, run:
  npm audit fix

To address all issues (including breaking changes), run:
  npm audit fix --force

Run `npm audit` for details.
- Playwright @playwright/test installed
