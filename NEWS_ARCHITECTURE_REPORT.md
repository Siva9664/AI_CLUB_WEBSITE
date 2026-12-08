# News architecture report

Date: 2026-12-07. Scope: automated news collection, administration and the public News page of the SIET AI Club
website. Nothing was deployed to production; no tag was created.

## 1. Starting point

**This repository** already had a news system, and it was extended rather than replaced:

- a reviewed source catalogue (`backend/app/services/news/sources.json`: arXiv, NASA Technology, NIST IT, NIST
  Events, all disabled by default) plus administrator-added RSS/Atom feeds;
- an SSRF-hardened fetcher (public IPv4 only, the connection pinned to the validated address, no redirects, 1 MiB
  and 12 s limits);
- a collection lease and per-source reservations (`news_ingestion_leases`), run history (`news_ingestion_runs`),
  URL and title duplicate detection, automatic publication of valid items;
- one daily job at 06:00 IST in the FastAPI worker, which holds a PostgreSQL advisory leader lock;
- an administrator page with articles, sources and history, and a public page with categories, search, trending
  and pagination.

**The reference blog repository** (SIET-BLOG-WEBSITE) was read for ideas. Taken over: keyword tagging, reading
images from RSS media fields, a full daily run plus lighter incremental runs, counting source errors, a
secret-protected internal trigger and 90-day archiving with an `archived_at` date. Deliberately **not** taken over:
its full-article extraction (trafilatura) and stock images (Unsplash). Collecting complete articles would reproduce
publishers' work without permission, and stock photos would misrepresent the stories.

## 2. What was built

### Collection and scheduling

| Item | Behaviour |
|---|---|
| Daily run | `news.collect`, 06:00 IST (`@daily_ist`), `mode="daily"`: every enabled source with an interval of at most 24 h is fetched even if its interval has not elapsed. If an incremental run holds the lease, it waits up to 5 minutes. |
| Incremental run | `news.incremental`, every 30 minutes (`@every`, `INCREMENTAL_SECONDS = 1800`), `mode="incremental"`: only sources whose own interval (1–168 h) has elapsed. |
| Manual refresh | "Refresh now" (all sources, `mode="manual"`) and a per-source "Refresh" (`mode="source"`, rejected with `409 SOURCE_DISABLED` for a disabled source). Both are rate limited. |
| Hosts without a worker | `GET /api/v1/internal/cron/news/{daily,incremental}`, `Authorization: Bearer <NEWS_CRON_SECRET or CRON_SECRET>`; compared with `hmac.compare_digest`; 404 when no secret is configured, 401 on a wrong header; 60 calls an hour; 35 s fetch and 15 s image budget per call. `backend/vercel.json` schedules the daily run at `30 0 * * *` UTC. |
| Formats | RSS, Atom and JSON Feed. |
| Retries and time-outs | Up to 3 attempts for time-outs, connection errors and 5xx responses, with increasing back-off. 3xx/4xx are not retried. A `Retry-After` value is respected. |
| Source health | Failures in a row, last success, last failure and last error are stored per source. From the third failure in a row the source rests for 30 min, doubling up to 24 h; one success clears it. The admin Sources table shows this. |
| Validation | Missing title, link or date; links outside the publisher's hosts; titles under 10 characters or promotional ("sponsored", "promo code", "buy now" and similar); items older than the archive window. The reason is recorded in the run. |
| Duplicates | Canonical URL and external ID (unchanged), plus title similarity. A similar title from **another** source is stored as extra coverage (`news_coverage`, `coverage` count) instead of a second article. |
| Categories and tags | Administrator-managed categories with keywords (`news_categories`, 8 built-in, seeded by migration 0013). The category with the most whole-word keyword matches wins; event, hackathon and fixed-category sources keep their category. Up to 6 tags per article from keyword rules and the feed's own categories. |
| Summaries | Unchanged policy: the source's reviewed summary adapter, or the first one or two sentences of the feed description (at most 280 characters). Article pages are never fetched and no full text is stored. |
| Images | Off for every source. An administrator turns them on per source after confirming the publisher permits it. Only the image the feed attaches is used, fetched through the same pinned client (HTTPS, JPEG/PNG/WebP checked by content, 3 MiB, 8 s), re-encoded and served from this site (`/api/v1/public/news/images/<hash>.<ext>`, `nosniff`, sandbox CSP), so the site CSP (`img-src 'self'`) is unchanged. |
| Attribution | Every article keeps the source name, attribution line and original link; the preview says the full article belongs to the publisher and links to it. |
| Archiving | Published articles older than `NEWS_ARCHIVE_DAYS` (default 90, from 7 to 3650) are archived after each run; nothing is deleted. Administrators can archive and restore; restoring turns automatic archiving off for that article. |

Security controls that were already present are unchanged: the SSRF rules, source verification, rate limits, the
scheduler leader lock and the collection lease all apply to the new paths (cron endpoint, per-source refresh and
image downloads).

### Database: migration `0013_news_automation`

- `news_details`: `tags text[]` (GIN index), `image_url`, `image_file`, `coverage`, `archived_at` (back-filled).
- `news_sources`: `show_images`, `consecutive_failures`, `last_success_at`, `last_failure_at`, `last_error`.
- `news_ingestion_runs`: `mode` (daily, incremental, manual, source), `archived`; trigger type `cron` allowed.
- New tables `news_categories` and `news_coverage`, both registered for backup change tracking.
- Reversible: the downgrade removes all of the above.

The same SQL runs on native PostgreSQL and on hosted PostgreSQL. On a hosted database the worker must use the
direct (non-pooler) connection, because the advisory leader lock needs a session
([docs/NEWS_SCHEDULER_DEPLOYMENT.md](docs/NEWS_SCHEDULER_DEPLOYMENT.md)).

### Administration (`/admin/news`, permission `content:news`)

- **Articles**: search, status, category, source and archive filters; tags; create, edit, publish, unpublish,
  feature, archive, restore and delete (with confirmation); bulk actions.
- **Sources**: add, edit, test, enable or disable; per-source refresh; health line; allow or hide images (with a
  confirmation that names the publisher-permission requirement).
- **Categories**: add, edit (name, description, keywords, order, on/off), delete with "move its articles to".
  Built-in categories cannot be renamed or deleted.
- **Refresh history**: mode, trigger, counts, rejections with reasons, attempts, images and archived total.

### Public page (`/news`) and student portal (`/student/news`)

Featured story, latest articles (without repeating the featured one), trending, topics, category tabs, search over
titles, summaries and tags, tag filter, a Latest/Archive switch, pagination, an article preview dialog (summary,
tags, "Also reported by", attribution, link to the original) and the schedule line "Updated every 30 minutes, with a
full refresh daily at 6:00 AM IST." Both themes, mobile and desktop use the existing design system.

### New and changed endpoints

Public: `/public/news` (`tag`, `archived`), `/public/news/featured`, `/public/news/tags`,
`/public/news/items/{id}`, `/public/news/images/{name}`. Administration: categories CRUD, `sources/{id}/images`,
`sources/{id}/collect`, archive and unarchive actions. Machine: `/internal/cron/news/{mode}`. Details:
[docs/API_CONTRACT_V1.md](docs/API_CONTRACT_V1.md).

## 3. Files

**New:** `backend/alembic/versions/0013_news_automation.py`, `backend/app/api/v1/routes/internal_cron.py`,
`backend/app/services/news/{category_admin,images,tags}.py`, `backend/tests/content/test_news_automation.py`,
`backend/vercel.json`, `frontend/e2e/news.spec.js`, `frontend/src/site/pages/NewsPage.test.jsx`.

**Changed (news):** `backend/app/core/config.py`, `backend/app/services/news/{admin,fetch,jobs,normalize,queries,service}.py`,
`backend/app/services/content/public.py`, `backend/app/services/chat/retrieval.py`,
`backend/app/api/v1/routes/{news_admin,public_site,student_content}.py`,
`backend/tests/content/test_news_schedule_text.py`, `frontend/src/site/cards.jsx`,
`frontend/src/site/pages/NewsPage.jsx`, `frontend/src/portal/admin/content/NewsAdminPage{,.test}.jsx`,
`deploy/systemd/ai-club-worker.service`, `.env.example`, `.github/workflows/ci.yml` (news e2e in the dist job).

**Changed (defects found while testing):** `frontend/src/ui/RowActions{,.test}.jsx`: the row "More actions" menu
closed by itself when a text field scrolled its own text while losing focus. Other fixes from the UI audit are listed
in [FRONTEND_UI_VERIFICATION_REPORT.md](FRONTEND_UI_VERIFICATION_REPORT.md).

**Documentation:** `docs/NEWS_SCHEDULER_DEPLOYMENT.md`, `docs/deployment/VERCEL.md`, `docs/NEWS_SOURCES.md`,
`docs/NEWS_AGGREGATION.md`, `docs/API_CONTRACT_V1.md`, `docs/CHANGELOG.md`, `docs/RELEASE_NOTES.md`.

## 4. Test evidence

All database tests ran on disposable databases in the separate test cluster (port 5434). The development database
was not written to.

| Check | Command | Result |
|---|---|---|
| Backend tests | `uv run pytest` (backend) | **395 passed**, 1 deselected (the 60-second real-time test), 21 min 50 s; coverage **90.77 %** (minimum 88 %) |
| News modules (coverage) | same run | `internal_cron` 100 %, `public_site` 100 %, `news/images` 98 %, `news/tags` 95 %, `news/admin` 94 %, `news/category_admin` 94 %, `news_admin` routes 94 %, `news/service` 90 %, `news/queries` 87 %, `news/normalize` 85 %, `news/fetch` 83 %, `news/jobs` 50 % (the scheduler wrappers; the job bodies are covered through `service`) |
| Lint and format | `ruff check`, `ruff format --check`, `npm run lint` | clean |
| Frontend unit tests | `npx vitest run` | **45 files, 312 tests passed** (the full suite, rerun after one test of my own was corrected) |
| Production build | `npm run build` (with the chunk checks) | passed; 3D libraries not referenced by `index.html`; every application chunk ≤ 300 kB |
| Dependencies | `npm audit` | 0 vulnerabilities |
| API parity | `scripts/dev/parity-check.py` | 170 legacy routes mapped, 0 problems |
| Migration | `alembic upgrade head` → `downgrade -1` → `upgrade head` on a scratch database | all three succeeded; 8 built-in categories seeded |
| Browser tests, production build behind Nginx | `scripts/dev/e2e.sh --dist --browsers chromium,firefox` | **Chromium: 94 of 94 passed.** Firefox: 82 passed, the news spec failed in its set-up (see below) |
| News spec rerun after the fix | `scripts/dev/e2e.sh --dist --browsers chromium,firefox -- e2e/news.spec.js` | Chromium 8 of 8 passed; Firefox: the four public-page tests passed, the axe scan crashed the Firefox page (see below) |

**Defects found by these runs and fixed:**

- `e2e/news.spec.js` used fixed `source_url` values, so the second browser project in the same database received
  `409 DUPLICATE_URL` (correct server behaviour). The URLs now include the run id, and the tag-filter click is scoped
  to the run's own article.
- The UI audit and the unit tests found the defects listed in
  [FRONTEND_UI_VERIFICATION_REPORT.md](FRONTEND_UI_VERIFICATION_REPORT.md); all are fixed.

**Resolved later the same day — Firefox page crash during the news axe scan.** In Firefox the page process crashed
(SIGSEGV) in roughly a third of the axe scans of `/news` with articles present. Further bisection (Neural Glass work,
[docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md)) showed that loading the page and injecting axe never crashed (0 of 40)
and that the crash disappeared when the four `aria-labelledby` section labels were removed (0 of 25). The sections
now carry the same names through `aria-label` (0 of 25 crashes; `e2e/news.spec.js` 24 of 24 in Firefox). It is a
Firefox defect triggered by the accessibility tree, not a defect in the page; the accessible names are unchanged.

**Live collection (scratch database, two reviewed sources, real feeds):** a worker started with the scheduler ran
the incremental job after 75 s. NASA Technology: 10 fetched, 10 inserted. NIST Information Technology: 40 fetched,
18 inserted, 22 rejected (17 older than the archive window, 1 promotional, 4 missing required fields). The next
incremental run skipped both sources because their own intervals had not elapsed. The cron endpoint returned 401
without and with a wrong secret and 200 with the right one (0 inserted, 28 duplicates recognised).

**Screenshots** (from `e2e/news.spec.js` against the production build):
[public, desktop, dark](docs/evidence/news-architecture/news-desktop-dark.jpg) ·
[public, mobile, light](docs/evidence/news-architecture/news-mobile-light.jpg) ·
[article preview](docs/evidence/news-architecture/news-preview-dark.jpg) ·
[admin articles](docs/evidence/news-architecture/admin-articles.jpg) ·
[admin sources](docs/evidence/news-architecture/admin-sources.jpg) ·
[admin categories](docs/evidence/news-architecture/admin-categories.jpg) ·
[refresh history](docs/evidence/news-architecture/admin-history.jpg).

## 5. Limitations

- **No publisher images were verified with real feeds.** NASA Technology and NIST IT feeds carry no entry images;
  image handling is covered by automated tests with synthetic images only.
- **Vercel Cron was not run on Vercel.** The endpoint was tested locally. On the Hobby plan the daily run starts
  anywhere between 06:00 and 06:59 IST, and the 30-minute run needs the Pro plan or an external scheduler.
  Downloaded images are not persistent on Vercel.
- **Hosted PostgreSQL** was not used in this verification; the worker needs a direct (non-pooler) connection there.
- **Sources stay disabled** until an administrator enables them; the live run used two reviewed sources on a
  scratch database.
- Title-similarity duplicate detection can miss rewritten headlines or join two different stories with nearly
  identical titles; administrators can edit or delete either.
- Keyword categorisation is word matching, not a classifier.
- Playwright MCP and Chrome DevTools MCP were **not available** in this environment. The browser checks were run
  with Playwright directly (`@playwright/test`, Chromium and Firefox, with `@axe-core/playwright`).
- The Firefox axe-scan crash on `/news` (section 4) was resolved by relabelling the sections with `aria-label`.
- Not deployed to production; the existing assessment, authentication, backup and student-management suites were
  run as regression tests (above).

## 6. AI news discovery (2026-12-08)

The daily 06:00 IST run now also *searches* for AI news worldwide, through two free services that need no API key:
GDELT DOC 2.0 (`gdelt-ai-discovery`) and the Hacker News Algolia search API (`hn-ai-discovery`). They are catalogue
sources like the feeds: disabled until an administrator enables them, collected under the same lease, leader lock
and SSRF-pinned fetcher, with the same duplicate detection, categories, tags, 90-day archive, run history and source
health. Details and request parameters: [docs/NEWS_SOURCES.md](docs/NEWS_SOURCES.md).

**Verification rule.** Search services only discover links. A discovered article is published automatically only
when **(a)** its publisher's domain is on the reviewed allowlist (`backend/app/services/news/discovery_domains.json`,
61 publishers, or a domain an administrator added), or **(b)** the same story is carried by **two or more independent
allowlisted publishers** (different domains, in this run's results or among articles published in the last three
days; headlines sharing at least three meaningful words and half of all their meaningful words). Everything else is
stored unpublished (`approval = 'pending'`) in **Needs review** at `/admin/news` with Approve, Reject, "Add domain to
allowlist" (publishes that publisher's waiting articles too) and "Block domain". Before verification, results are
dropped with a recorded reason when the link is not public HTTPS, the domain is blocked (reviewed blocklist: social,
video, forums, blogs, shorteners; or an administrator's blocklist) or the title has no AI subject.

**What is stored:** title, link without tracking parameters, publisher domain, date and a one-line factual summary
(at most 280 characters). No article text, no article page requests, no images from search results. Articles are
attributed to the publisher ("Reported by reuters.com. Found through the GDELT Project.").

**Limits:** GDELT at most one request every 5 s (enforced in code), 2 attempts; HN one request a second, 3 attempts; a
429 is never retried; search requests have longer time-outs (15 s connect, 30 s total) than feeds; discovery sources
run after the feeds, the faster one first, so a slow or failing search service cannot hold up the others.

**Database:** migration `0014_news_discovery` (`news_details.publisher`, `news_details.confirmed_by`, table
`news_discovery_domains` with backup change tracking); up, down and up again tested with existing articles.

**Tests:** `tests/content/test_news_discovery.py` (13: request building, parsing, the 5-second GDELT throttle, the
pinned JSON-only fetch, screening, the verification rule, publication and queueing in a real collection, duplicates on
a second run, approve/reject, allowlisting and blocking, audit log entries, a failing provider not stopping the other,
run order and attempts, permissions) and `test_news_discovery_migration.py`; frontend
`NewsReviewQueue.test.jsx` (5). Full backend suite: 409 passed, 1 skipped.

**Live run (scratch database on the test cluster, 2026-12-08, daily mode):**

| Source | Fetched | Published | Needs review | Dropped |
|---|---|---|---|---|
| Hacker News search | 11 | 1 (npr.org, allowlisted) | 7 (newyorker.com, blog.pragmaticengineer.com, thecityreporter.nyc and 4 others) | 3 (2 not about AI, 1 blocked domain) |
| GDELT | 0 | 0 | 0 | request failed |

GDELT did not answer from this machine: the first attempts hit the old 5-second connect time-out (GDELT's TLS
handshake took 8.6 s), and later single requests minutes apart received **429 "Please limit requests to one every 5
seconds"** after a deliberately slow handshake. GDELT throttles this IP address beyond its published limit; the
longer search time-outs were added because of the first finding. **GDELT discovery is therefore not verified live**;
its parsing and verification are covered by tests with synthetic responses in GDELT's documented format.

**Not done:** an end-to-end browser test of the review queue against seeded discovered articles (the e2e stack cannot
seed them without network access); the queue is covered by unit tests and the backend API tests.

