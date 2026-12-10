# SIET AI Club — REST API contract v1

Base path: `/api/v1`. JSON in and out (`snake_case` keys). Every non-GET request needs the
`X-CSRF-Token` header (value from `GET /api/v1/auth/csrf`, double-submitted with the `aiclub_csrf`
cookie). Sessions use the HttpOnly `aiclub_session` cookie. Errors are
`{ "error": string, "code"?: string, "issues"?: [...], "request_id": string }`.
Lists are `{ "items": [...], "total": int, "page": int, "page_size": int }` unless stated.
Media is always referenced by URL (`/api/v1/media/{file_id}` or a variant), never by disk path.

The legacy Express service has been retired. FastAPI still answers `/api/auth/...` (for browsers holding an
older build) and `/api/health...`; every other path outside `/api/v1` returns 404. The mapping from each
retired Express route to its replacement is in [API_PARITY_MATRIX.md](API_PARITY_MATRIX.md).

## Auth (implemented)
| Method | Path | Notes |
|---|---|---|
| GET | `/auth/csrf` | `{csrfToken}` |
| POST | `/auth/login` | `{identifier, password, remember}` → `{user, redirect}`; identifier = member ID, register number or email |
| GET | `/auth/me` | `{user}` (401 when signed out) |
| GET | `/auth/session` | `{user}`, or `{user: null}` when signed out (always 200; used by the website on every page) |
| POST | `/auth/logout` | `{ok}` |
| POST | `/auth/change-password` | `{currentPassword, newPassword}` → `{ok, redirect}` |
| POST | `/auth/forgot-password` | `{identifier}` → always `{ok, message}` |
| POST | `/auth/reset-password` | `{token, newPassword}` → `{ok}` |

`user`: `{id, member_id, email, name, role: "admin"|"student", role_key, status, permissions[], must_change_password, department?, academic_year?, batch?, section?, academic_roll_number?, avatar_url?}`

## Public site (content track)
| Method | Path | Response |
|---|---|---|
| GET | `/public/site` | `SiteInfo` |
| GET | `/public/home` | `HomeData` |
| GET | `/public/gallery/albums?kind=&q=&page=` | list of `Album` |
| GET | `/public/gallery/albums/{slug}` | `{album: Album, items: GalleryItem[]}` |
| GET | `/public/gallery/items?kind=&media=photo\|video&album=&year=&q=&page=` | list of `GalleryItem` |
| GET | `/public/news?category=&q=&source=&tag=&archived=&type=&page=` | list of `NewsItem` (`archived=true`: the archive; `type=research` research items, `type=listing` events and hackathons) |
| GET | `/public/news/feed?limit=&before=&category=&q=&tag=&type=` | `{items: NewsItem[], next_cursor}`: current stories newest first (publisher time, else site publication time; id breaks ties); the first item of the first page is the lead (see `NEWSROOM.md`) |
| GET | `/public/news/feed/head?category=&q=&tag=&type=` | `{id, published_at}` of the newest story (for "New stories available") |
| GET | `/public/news/illustrations/{hash}.{webp\|png\|jpg}` | a stored AI-generated illustration, served while a visible article uses it |
| GET | `/public/news/trending` | `{items: NewsItem[]}` (max 6; by recency, source credibility and relevance; at most 2 per publisher or category and 1 event listing) |
| GET | `/public/news/featured` | `{items: NewsItem[]}` (featured, or the best-ranked story that is not an event listing) |
| GET | `/public/news/categories` | `{items: [{key, label, count}]}` |
| GET | `/public/news/tags` | `{items: [{tag, count}]}` |
| GET | `/public/news/items/{id}` | `NewsItem` plus `also_reported_by: [{source_name, url, title}]` |
| GET | `/public/news/images/{hash}.{jpg\|png\|webp}` | a stored publisher image (only for sources with images allowed) |
| GET | `/public/news/items/{id}/related` | `{items: NewsItem[]}` (same category or shared tags, newest first) |
| GET | `/public/news/items/{id}/reports` | `{items: ReportSummary[]}` (published reports that cite the article) |
| GET | `/public/news/reports?kind=&category=&q=&archived=&page=&page_size=` | list of `ReportSummary` (published only; `archived=true`: the report archive) |
| GET | `/public/news/reports/latest` | `{daily, weekly, monthly}`: the latest published `ReportSummary` of each, or null |
| GET | `/public/news/reports/{slug}` | `Report` (the published version only; `404` for drafts, rejected, unpublished and unknown slugs) |
| GET | `/public/sitemap.xml`, `/public/robots.txt` | sitemap of public pages and published reports; robots rules (private areas disallowed). Nginx serves them at `/sitemap.xml` and `/robots.txt` |
| POST | `/public/contact` | body `{name, email, phone?, subject, message, website?}` (`website` is a honeypot, must be empty) → `201 {ok, id}` |
| POST | `/public/chat` | `{message, history?: [{role, content}]}` → `{answer, sources: [{title, url}], provider, fallback: bool}` |
| GET | `/media/{file_id}` | public file bytes (authorised server-side) |

```ts
SiteInfo = {
  club_name: "SIET AI Club", institution: "Sri Shakthi Institute of Engineering and Technology",
  location: "Coimbatore, Tamil Nadu, India", logo_url: string,
  tagline: string|null, introduction: string|null, vision: string|null, mission: string|null,
  objectives: string[], contact: {email: string|null, phone: string|null, address: string|null, map_url: string|null, office_hours: string|null},
  socials: [{platform: string, url: string}],
  sections: {[key: string]: boolean}   // which Home sections are published
}
HomeData = {
  site: SiteInfo,
  research_domains: [{id, title, summary, icon: string|null}],
  team: Person[], mentors: Person[],
  projects: [{id, title, summary, tags: string[], status, image_url: string|null, repo_url: string|null, demo_url: string|null}],
  events: {upcoming: Event[], past: Event[]},
  achievements: [{id, title, summary, event_name, event_date, position, image_url: string|null, students: [{name, role}]}],
  gallery_highlights: GalleryItem[], news_highlights: NewsItem[],
  stats: [{key, label, value: number, source: string}]   // computed from real rows only; empty when none
}
Person = {id, name, role_title, department: string|null, bio: string|null, photo_url: string|null, links: [{platform, url}]}
Event = {id, title, summary, starts_at, ends_at: string|null, venue: string|null, mode: "in_person"|"online"|"hybrid", registration_url: string|null, image_url: string|null, album_slug: string|null}
Album = {id, slug, title, description, kind: "event"|"achievement"|"general", event_date: string|null, cover_url: string|null, item_count: number}
GalleryItem = {id, album_slug: string|null, title, caption: string|null, alt_text: string, media_type: "photo"|"video"|"external_video",
  url: string, thumbnail_url: string|null, external_url: string|null, event_date: string|null, credit: string|null}
NewsItem = {id, title, summary, category, category_label, source_name, source_url, original_url, published_at, attribution: string, trending_score: number,
  tags: string[], image: string|null, coverage: number, featured: boolean, archived: boolean,
  media: {kind: "publisher"|"illustration"|"cover", src, alt, credit, credit_url, category?, label?},
  rights: "club"|"summary"|"headline", body: string (club articles only), figure: Figure|null (club articles only; see NEWSROOM.md)}
```
Sections, lists and stats with no published content are returned empty; the frontend shows an
empty state or hides the section. Nothing is invented.

## Student portal (portals track)
`/me/profile` GET/PATCH (protected identity fields are read-only), `/me/avatar` GET/PUT,
`/me/preferences` PATCH, `/me/notifications` GET, `/me/notifications/{id}/read` POST,
`/me/notifications/read-all` POST, `/student/dashboard` GET, `/student/achievements` GET,
`/student/gallery` GET, `/student/news` GET (also `type=research|listing`), `/student/news/feed` and `/student/news/feed/head` GET, `/student/news/reports` GET, `/student/news/reports/latest` GET,
`/student/news/reports/{slug}` GET (the public report endpoints for signed-in students; never cached), `/community/...` (feed, posts, comments, votes, reports).

## Assessments (assessment track)
Admin: `/admin/question-banks` (CRUD, versions, approve, import preview/commit CSV/XLSX, export),
`/admin/assessments` (wizard CRUD, pool check, preview, publish, close), `/admin/assessments/{id}/access-code`
(current code + `expires_in`), `/admin/assessments/{id}/monitor`, `/admin/assessments/{id}/attempts`,
`/admin/attempts/{id}` (exact served snapshot + answers + keys), grading/corrections, release,
analytics and exports (`?format=csv|xlsx|pdf`, optional `columns=department,year,section,submission_date,submission_time,duration,correct,incorrect,unanswered`;
results exports hold only S.No, Student Name, Register Number, Marks Obtained, Total Marks, Percentage and Status by
default). Assessment configs accept `bank_allocation: pooled|per_bank` and, for `per_bank`,
`banks: [{bank_id, difficulty_mode: per_difficulty|unrestricted, counts{easy,medium,hard}, total_count}]`; the pool
check adds `banks`, `bank_allocation`, `shared_questions` (per-bank) and `duplicates_excluded` (pooled). Students: `member_id` is optional on create, update
and import (the register number is used when it is absent).
Student: `/student/assessments` (eligible published only), `/student/assessments/{id}` (instructions,
deadline preview), `POST /student/assessments/{id}/start` `{access_code}`,
`GET /student/attempts/{id}` (served questions without keys, saved answers, `server_now`, `deadline`),
`PUT /student/attempts/{id}/answers/{question_id}` `{response, flagged, client_seq}` → `{saved_at, seq}`,
`POST /student/attempts/{id}/events` (tab switch/fullscreen exit), `POST /student/attempts/{id}/submit`
(idempotent, `Idempotency-Key` header), `GET /student/attempts/{id}/result` → `{visible, obtained?, max?}`.

## Administration (operations track)
`/admin/dashboard`, `/admin/system/health`, `/admin/accounts` (staff), `/admin/students` (+ bulk import
preview/commit, export), `/admin/roles`, `/admin/permissions`, `/admin/audit-logs`, `/admin/settings`,
`/admin/media`, `/admin/backups` (+ isolated restore check), `/admin/email/templates`, `/admin/email/outbox`,
`/admin/notifications`, `/admin/announcements`, `/admin/contact-enquiries`,
content CRUD under `/admin/content/...` (site, domains, team, mentors, projects, events, albums, gallery
items, achievements, news sources/items, chatbot FAQ) with draft → preview → publish and revisions.

## News administration and scheduling
Under `/admin/content/news` (`content:news`): `items` (list with `archived=active|archived|all`, `tag`, `q`,
`category`, `status`; create, edit, delete, bulk), `items/{id}/{publish|unpublish|feature|unfeature|archive|unarchive}`,
`categories` GET/POST, `categories/{key}` PATCH/DELETE (`?reassign_to=` when in use; built-in categories cannot be
renamed or deleted), `sources` (add, edit, test, enable/disable), `sources/{id}/images` PUT `{show_images}`,
`sources/{id}/collect` POST (refresh one source), `collect` POST with an optional body `{mode: refresh|research}`
(`refresh`, the default: every source whose polling interval has passed; `research`: the full daily run now, feeds and
discovery, at most once every 10 minutes and 6 times a day, `429` otherwise; `409 COLLECTION_RUNNING` while another run
holds the lease) and `runs` (history with mode, counts, attempts, archived total and, for discovery sources, `queued`).
`overview` GET: `counts` (`published`, `pending`, `rejected`, `archived`, `unpublished`, `total`),
`last_successful_research_at` (the last run that fetched at least one source), `last_run`, `scheduler` (`state`:
`running`, `late` when the 30-minute run is overdue, or `stopped` when no worker holds the scheduler lock; `leader`;
`last_daily`; `last_incremental`; `next_daily_at` (06:00 IST); `next_incremental_at`), `sources` (`enabled`,
`available` reviewed sources, `failing` with each source's consecutive failures, last error and times) and
`archive_days`. Approve all eligible: `review/eligible` GET lists the waiting articles that may be published together
(not archived, inside the archive window, from an enabled reviewed source, not from a blocked publisher);
`review/approve-eligible` POST `{ids}` publishes exactly that list (each approval audit-logged, plus one
`news.approve_eligible` entry) or answers `409 ELIGIBLE_CHANGED` and changes nothing when the eligible list is no longer
the one confirmed. Review queue: `items?approval=pending` lists
discovered articles waiting for review; `items/{id}/approve` publishes one, `items/{id}/reject` rejects it.
Discovery domain lists: `discovery/domains` GET (administrator-added domains, the reviewed allow and block lists and
the number of articles waiting), POST `{domain, list: allow|block, note?}` (`201`; allowing a domain publishes its
waiting articles and returns `published`; `400` for anything that is not a domain name, `409` for a domain on the
reviewed blocklist), `discovery/domains/{domain}` DELETE (`204`, `404` when absent). Machine endpoint: `GET /internal/cron/news/{daily|incremental}` with
`Authorization: Bearer <NEWS_CRON_SECRET>`; `404` when no secret is configured, `401` when the header is wrong.
`GET /internal/cron/news/reports` (same header) generates the report drafts that are due, like the worker's `news.reports` job.
`analytics` GET: database-backed metrics for the Analytics tab (`articles`, `duplicates_prevented`, `collection` history and
failure rate, per-source failure rates, `categories`, `reports` (states, published by type, runs, last generation and
publication, schedules) and `scheduler`).

## Technology reports
Under `/admin/content/news/reports` (`content:news`; see `NEWS_REPORTS.md`):

| Method | Path | Body / response |
|---|---|---|
| GET | `?status=&kind=&q=&page=&page_size=` | list of admin `ReportSummary` (with `status`, `origin`, versions, reviewers) |
| POST | `` | `{kind: daily\|weekly\|monthly\|category\|research, date?, start_date?, end_date?, categories?, sources?, max_articles?, title?, method?: digest\|narrative}` → `201` admin `Report`; `409 REPORT_EXISTS`, `422 NO_ARTICLES`, `422 PERIOD_NOT_COMPLETE`, `422 NO_PROVIDER` |
| POST | `/preview` | same body → the report as it would be generated, not stored |
| GET | `/{id}?version=` | admin `Report` with `version` (content and citations), `versions` and `runs` |
| PATCH | `/{id}` | `{version, title?, note?, editor_note?, executive_summary?, developments?, trends?, education?, takeaways?}` (each text section a list of blocks citing existing sources; `note` labels the version): a new edited version (citations kept; back to draft); `409 VERSION_CHANGED` |
| POST | `/{id}/regenerate` | `{method, version?}`: a new generated version |
| POST | `/{id}/{submit\|approve\|reject\|publish\|unpublish\|archive\|restore}` | `{version?, note?}` (`reject` needs a note; `publish` of a narrative version needs approval: `409 APPROVAL_REQUIRED`) |
| GET | `/schedules` | `{items: Schedule[], provider: {configured, model, daily_call_limit, calls_last_day}}` |
| PUT | `/schedules/{daily\|weekly\|monthly}` | `{enabled?, run_at?: "HH:MM", method?, auto_publish?, max_articles?}` (`auto_publish` only with `digest`) |
| GET | `/runs?page=&page_size=` | generation history |

Generation and preview are limited to 6 a minute per administrator and 60 an hour in total (`429`).

```ts
ReportSummary = {id, slug, kind, title, period: {start, end, label, timezone: "Asia/Kolkata", first_day, last_day},
  summary, method: "digest" | "narrative" | "edited", narrative: boolean, article_count, categories: string[], published_at, archived}
Report = ReportSummary & {content: ReportContent, citations: Citation[], version, generated_at, updated_at, related: ReportSummary[]}
Citation = {ref, content_id | null, title, url, publisher, published_at, category, evidence: "peer-reviewed" | "preprint" |
  "announcement" | "news" | "editorial" | "event" | "club", summary | null, headline_only: boolean}
```
