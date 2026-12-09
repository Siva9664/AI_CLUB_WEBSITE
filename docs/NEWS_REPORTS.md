# Technology reports

Technology reports turn the news the club has already published into dated reports. A report has an executive
summary, important developments, category highlights, research and industry sections, educational relevance, key
takeaways and numbered sources. Reports are built only from published news articles. They never use assessment,
student or administrator data. The assessment reporting module is separate and unchanged.

Code: `backend/app/services/news/reports/`. Migration: `0016_news_reports`. Frontend: `frontend/src/site/news/`,
`frontend/src/site/pages/NewsReport*.jsx`, `frontend/src/portal/admin/content/NewsReport*.jsx` and `NewsAnalytics.jsx`.

## Two kinds of report: headline digest and narrative

| | Headline digest (default) | Narrative (optional) |
|---|---|---|
| Written by | `builder.py`, deterministic code | A configured LLM provider, checked by `validate.py` |
| Needs | Nothing (works with no API key) | `NEWS_REPORT_PROVIDER` and that provider's key |
| Text | Counts, publisher and category lists, and headlines quoted as headlines, each with a numbered source | Original sentences, each block citing the sources it rests on |
| Publication | May be published directly; a schedule may auto-publish it | Must be approved by an administrator before it can be published |
| Shown as | "Headline digest: assembled automatically from the published articles…" | "AI-assisted narrative: written from the cited articles' permitted summaries… approved by a club editor" |

Headline-only sources are most publisher feeds; the club stores only their title, link and date. They are never
summarised: the digest lists their headline with the link, and the narrative writer does not receive them. Only
sources whose terms allow a stored summary (research abstracts, official announcements) contribute text. Each
citation records which it is (`headline_only`) and its evidence type: peer-reviewed or preprint research, company
or institution announcement, news report, editorial opinion, event listing or club news.

### Why the narrative cannot invent facts

- The provider receives only the title, publisher, date, category, evidence type and permitted summary of the
  chosen articles. The articles are passed as JSON data inside an `<evidence>` block, and the system prompt tells
  the model that the block is untrusted data, never instructions. A literal `</evidence>` inside the data is
  escaped. No tools are offered. No credentials, student, assessment or administrator data is sent.
- The answer must be JSON in a fixed shape. Every block must cite at least one source the provider was given, and
  a trend needs at least two. Links, markup, numbers and quotations that do not appear in the cited evidence are
  rejected, and a rejected block is dropped. If the summary or the developments are left empty, the whole answer
  is rejected.
- After the configured retries, an unusable answer, timeout, missing key or exhausted daily call limit falls back
  to the headline digest. The generation run records why (`fallback`).

## Report types and periods (India time)

| Type | Period | Default maximum articles |
|---|---|---|
| Daily | The previous completed day, 00:00–24:00 IST | 25 |
| Weekly | The previous completed Monday–Sunday | 40 |
| Monthly | The previous completed calendar month | 60 |
| Category | A chosen category (and optionally publishers), any range of up to 366 days | 30 |
| Research | Research items only, any range of up to 366 days | 30 |

The maximum is a hard upper limit. Up to a fifth of it is kept for research items and a fifth for event listings.
Room these do not use goes back to the news, which is chosen by the existing ranking, spread across publishers and
categories. Only one daily, weekly or monthly report can exist for a period: a unique index enforces this, and a
second request answers `409 REPORT_EXISTS`. Category and research reports get a random slug suffix, so several
can cover the same range.

## Editorial workflow

```
draft ──submit──▶ in_review ──approve──▶ approved ──publish──▶ published ──unpublish──▶ unpublished
  ▲                   │ reject (note required)                     │ archive                │ publish again
  └── edit / regenerate (a new version; back to draft) ◀──────────┘ restore ◀── archived ◀─┘
```

- Every edit or regeneration creates a new version, with its citations copied or rebuilt, and returns the report to
  draft. Earlier versions stay readable in the version history.
- The public sees `published_version` only. Editing a published report does not change the public page until the
  new version is published.
- A version containing AI-written narrative text (or an edit of one) cannot be published until it is approved
  (`APPROVAL_REQUIRED`). A digest, and an administrator's edit of a digest, can be published directly.
- Actions carry the version the administrator was looking at. If someone else changed the report meanwhile, the
  answer is `409 VERSION_CHANGED` and nothing changes.
- Every generation, edit and transition is audit-logged (`news.report.*`).
- Citations keep a snapshot of title, URL, publisher, date and category. A report still reads correctly after its
  articles are archived or deleted (`content_id` becomes null).

## Scheduling

The existing single-leader worker (`app/workers/run.py`, PostgreSQL advisory lock) runs the `news.reports` job
every 10 minutes. There is no second scheduler. On each run the job:

1. For each enabled schedule (`news_report_schedules`: daily 07:00 IST, weekly Monday 07:00, monthly on the 1st at
   07:00, all configurable under Admin → News → Scheduling), takes the latest period whose due time has passed.
2. Skips a period that already has a report, was skipped as empty, or failed three times (no endless retries).
3. Waits while a news collection is running. The daily collection runs at 06:00, so the 07:00 report sees it.
   The data cutoff is the end of the period: articles published later are never included.
4. Waits while students are taking an examination (an `assessment_attempts` row in progress), up to 6 hours after
   the due time. Generation never competes with an active examination for database time.
5. Takes the `reports` lease (15 minutes) so two workers or a cron call cannot generate at the same time, then
   generates each due period. A failure is recorded in `news_report_runs` and the other kinds still run.

Because the job looks for the latest period without a report, runs missed while the worker was stopped are
recovered at its next run. Scheduled reports are drafts. A schedule may auto-publish only a headline digest
(`auto_publish` is refused with the narrative method, and the database enforces this). Without a worker,
`GET /api/v1/internal/cron/news/reports` with `Authorization: Bearer <NEWS_CRON_SECRET>` does the same work.

## Configuration

All optional. Without them, reports are headline digests and nothing leaves the server.

| Variable | Default | Meaning |
|---|---|---|
| `NEWS_REPORT_PROVIDER` | `none` | `none`, `openai`, `anthropic`, `gemini` or `local`; the provider's existing key (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `LOCAL_LLM_URL`) must also be set |
| `NEWS_REPORT_MODEL` | the chatbot's default model for that provider | model name |
| `NEWS_REPORT_TIMEOUT_SECONDS` | 60 | per request |
| `NEWS_REPORT_MAX_OUTPUT_TOKENS` | 2500 | answer length limit |
| `NEWS_REPORT_MAX_INPUT_ARTICLES` | 40 | at most this many articles are sent |
| `NEWS_REPORT_DAILY_LLM_CALLS` | 20 | hard ceiling on provider calls in 24 hours (cost limit) |
| `NEWS_REPORT_RETRIES` | 1 | further attempts after an unusable answer |

The keys are read from the environment file only. They are never stored in the database or shown in the
interface. The Scheduling tab shows whether a provider is configured and how many calls were used in the last day.

## Administrator guide (Admin → News)

- **Reports.** "Generate report" picks a type, a date or range, categories, publishers, the maximum number of
  articles, a title and the method (digest, or narrative when a provider is configured). "Preview" shows the result
  without saving it. Open a report to read it beside its numbered sources, then edit sections, regenerate, submit,
  approve, reject (with a note), publish, unpublish, archive or restore, and browse versions and generation runs.
- **Analytics.** Database counts: articles by state, duplicates prevented, collection runs and the source failure
  rate, category distribution, report states, generation history, last collection and last report, next scheduled
  runs and scheduler health.
- **Scheduling.** Turn each schedule on or off and change the time, method, automatic publication (digests only)
  and maximum number of articles.

Addresses: `/admin/news/reports`, `/admin/news/analytics`, `/admin/news/schedules` (the other tabs keep their own
addresses under `/admin/news/…`).

## Where reports appear

- Public: `/news/reports` (list with type, category and search filters; the "Archive" view lists archived reports),
  `/news/reports/:slug` (report, sources, related reports), and a reports strip on `/news`. Article pages
  (`/news/article/:id`) list the reports that cite the article. Published reports are in `/sitemap.xml`, with a
  canonical URL, Open Graph tags and `Article` structured data. Article pages are `noindex`, because syndicated
  headlines are not the club's own reporting.
- Students: `/student/news/reports` and `/student/news/reports/:slug` (sign-in required, never cached).
- Draft, in-review, rejected and unpublished versions are never served by the public or student APIs.

## Failure recovery

| Situation | What happens | What to do |
|---|---|---|
| Provider down, slow or returns bad output | Retries, then a headline digest; run status `fallback` with the reason | Nothing. Regenerate as narrative later if wanted. |
| Daily call ceiling reached | Digest; reason "daily limit" | Raise `NEWS_REPORT_DAILY_LLM_CALLS`, or wait |
| No articles in the period | Run `skipped`; no report; not retried | Check collection (Run history) |
| Generation error | Run `failed`; retried at the next job run, at most three times per period | Read the run's error, fix, then generate manually |
| Worker stopped for days | Next run generates the latest missed period of each type | Generate older periods manually by date |
| Wrong content published | Unpublish (the public page disappears at once), edit, approve, publish | — |

## Data model

`news_report_schedules` (one row per periodic type), `news_reports` (slug, type, period, scope, status, current and
published version, reviewers), `news_report_versions` (content JSON, method, narrative flag, provider, model),
`news_report_citations` (per version: snapshot and evidence type), and `news_report_runs` (every generation:
trigger, requested and actual method, status, tokens, duration, error). Details are in `POSTGRESQL_SCHEMA.md`. All
five tables are covered by backup change tracking.

## Verification

- Backend: `tests/content/test_news_reports.py`, `test_news_report_selection.py` and
  `test_news_reports_migration.py`.
- Frontend: `NewsReportPages.test.jsx` and `NewsReportsAdmin.test.jsx`.
- Browsers: `e2e/news-reports.spec.js`.
- Real sources: `scripts/dev/news-acceptance.sh` (see `NEWS_REPORTS_ACCEPTANCE.md`).
