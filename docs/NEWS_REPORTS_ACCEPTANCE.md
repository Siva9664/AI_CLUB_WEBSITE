# Technology news and reports: acceptance record (2026-12-09)

These results come from the isolated test cluster (`127.0.0.1:5434`, a scratch database created and dropped by
the script), with real publisher feeds over the network. The live development database (`aiclub_assessment_db`,
port 5433) was not used, read or changed, and nothing was deployed. Every number below was read from the API or
the database by `scripts/dev/news-acceptance.sh` (driver `scripts/dev/news_acceptance.py`). The script writes them
to `.local-runtime/news-acceptance.json`, which is not committed. The figures are from the final run
(08:24–08:27 UTC); three earlier runs the same day gave the same outcomes, with counts differing by a few articles
as feeds changed.

No report provider was configured, so every report is a headline digest and no article text was sent to an
external AI service. The narrative path (provider call, citation and number checks, prompt-injection handling,
fallback, cost ceiling) is covered by the automated tests in `tests/content/test_news_reports.py` with a stub
provider. It has not been run against a paid provider.

## 1. Collection from real sources

- Catalogue: 40 sources.
  - 35 enabled through the administrator API.
  - 5 refused by the API as not independently reviewed (`google-news`, `django`, `devpost`, `mlh`, `unstop`).
    They stay disabled, as designed.
- First run, a full research collection:
  - Status `partial`.
  - 747 articles stored and published, 13 held for review, 13 cross-publisher duplicates merged into coverage.
  - One source failed: `gdelt-ai-discovery` answered HTTP 429, a rate limit. It was not retried around the limit
    and its failure was recorded.
- Second run, through the scheduler endpoint:
  - Status `success`.
  - 597 items recognised as already stored and 1 new article stored.
- Result:
  - 748 published, 13 pending review, 0 rejected.
  - 0 canonical URLs stored twice. Analytics reports 615 duplicates prevented in total.
- Every new article from a reviewed publisher was published automatically. The 13 pending articles came from the
  Hacker News discovery sources (4 from `hn-ai-discovery`, 9 from `hn-tech-discovery`), whose publishers are not
  in the reviewed catalogue. No article from an unknown publisher was published automatically.
- Published articles by category:

| Category | Articles |
|---|---|
| AI News | 190 |
| Semiconductors and VLSI | 114 |
| AR and VR | 83 |
| Software Development | 71 |
| Data Science | 70 |
| Cybersecurity | 60 |
| Cloud and DevOps | 54 |
| Robotics and IoT | 42 |
| Technology News | 31 |
| Events and Opportunities | 26 |
| Quantum Computing | 5 |
| Technology Startups | 2 |

- Sources that returned articles in the first run, as fetched / stored:
  - Publisher and official feeds: arxiv-research 30/30, aws-news-blog 20/20, bair-blog 10/5, bleepingcomputer
    15/15, cncf-blog 10/10, dark-reading 50/50, eenews-europe 10/10, electronics-weekly 10/10, github-blog 10/10,
    google-cloud-blog 20/20, google-research-blog 100/30, hackster-news 25/25, hugging-face-blog 100/70,
    ieee-spectrum 30/13, ieee-spectrum-semiconductors 30/11, infoq 15/15, kubernetes-blog 47/17, lwn 15/14,
    martin-fowler 30/23, mit-technology-review 10/7, mixed-news 20/20, nasa-technology 10/10, nist-events 27/25,
    nist-information-technology 40/18, nist-semiconductors 40/6, semiconductor-today 100/99, stack-overflow-blog
    40/40, the-new-stack 26/15, the-robot-report 15/15, towards-data-science 20/20, uploadvr 64/64,
    ars-technica 20/6.
  - Discovery sources: hn-ai-discovery 13/3 (4 held for review), hn-tech-discovery 39/1 (9 held for review).
  - Where fewer articles were stored than fetched, the rest were rejected as outside the retention window, off
    topic, sponsored or duplicates.

## 2. Reports

| Report | Trigger | Period (IST) | Articles in period | Cited (maximum) | Headline-only citations | Citation check |
|---|---|---|---|---|---|---|
| `daily-2026-12-08` | scheduler | 8 December 2026 | 108 | 25 (25) | 19 | valid |
| `weekly-2026-11-30` | administrator | 30 November to 6 December 2026 | 161 | 40 (40) | 39 | valid |
| `monthly-2026-11` | administrator | November 2026 | 227 | 60 (60) | 59 | valid |
| Category (AI News) | administrator | 26 November to 9 December 2026 | 136 | 30 (30) | 25 | valid |
| Research | administrator | 26 November to 9 December 2026 | 30 | 30 (30) | 0 | valid |

What the citation check requires:
- Every reference number used in the report content is a citation.
- Every citation has a title, a publisher and an http(s) link, and points to a stored article with the same
  canonical URL.
- No headline-only citation carries a summary.

The checks found 0 missing references and 0 problems in all five reports.

## 3. Workflow, visibility and persistence

| Check | Result |
|---|---|
| A second weekly and monthly report for the same period is refused | 409 `REPORT_EXISTS` (both) |
| An administrator cannot create a second daily report after the scheduler made one | 409 |
| A draft is not public | 404 |
| Rejection without a note is refused | 422 |
| Weekly report: submit → approve (with note) → publish | published |
| Monthly digest published directly | published |
| Public list shows published reports, not drafts | 2 listed; 2 drafts absent and 404 |
| Public report page includes its sources | yes |
| Published report is in `/sitemap.xml` | yes |
| Student API without sign-in | 401 |
| Signed-in student (real password sign-in) sees published reports, not drafts | 2 listed; drafts absent |
| Student opening report administration | 403 |
| After an API restart: reports and articles unchanged, published report still public | yes |
| First scheduled run | created `daily-2026-12-08` as a draft from the schedule |
| Second scheduled run | nothing created (4 → 5 → 5 reports) |
| A period with two reports | none |
| Analytics endpoint | answered from the database (counts above) |
| Assessment data: 13 tables (11 assessment tables holding a synthetic bank, questions and a published assessment, plus `student_profiles` and the accounts in `users`) | identical before and after (row counts and checksums; accounts compared without their sign-in timestamps) |

## 4. Automated tests on the same code

- Backend (`uv run pytest`): 485 passed, 1 skipped.
- Report tests: 19 in `test_news_reports.py`, 26 in `test_news_report_selection.py`, and the migration test.
- Frontend: unit tests (vitest) and lint pass.
- Browser results are in section 5.

## 5. Browser tests (`scripts/dev/e2e.sh`, disposable database, synthetic accounts)

| Run | Result |
|---|---|
| Whole suite, Chromium and Firefox (run at the same time as the WebKit container, the deploy tests and the acceptance script) | 184 passed, 6 failed, 32 not run because they follow a failure in serial files |
| The four affected files alone (`portal-a11y`, `public`, `admin-assessment`, `admin-backup`), Chromium and Firefox | 132 passed, 0 failed |
| WebKit in the Ubuntu 24.04 Playwright image (`--docker`): `news`, `news-reports`, `public`, `student-exam` | 40 passed, 0 failed |
| CI, production build behind the real Nginx configuration (Chromium), now including `news-reports.spec.js` | passed |

Diagnosis of the 6 failures in the overlapping run:
- Three were `ENOENT` on Playwright trace files. Two Playwright processes shared one results folder, and one
  deleted the other's files.
- One was a Firefox page crash.
- The rest were timeouts.

All passed when rerun alone, so they are attributed to the test infrastructure, not to the application.

The report browser tests check:
- mobile and desktop, dark and light themes;
- a direct load and a reload of a report;
- an axe WCAG 2 A/AA scan with no violations;
- no horizontal scrolling;
- the article page with its noindex tag and its link back to the report;
- the news page links;
- a draft staying private on the public site and in the student portal;
- the signed-in student portal;
- the administrator Reports, Analytics and Scheduling tabs at their own addresses.

The assessment flows (wizard, publication, a student taking and submitting an exam, results) pass in the same
suite. The deployment regression tests (`tests/deploy/run.sh`, 17 groups) pass locally and in the new CI job with a
real Nginx.

## Not covered here

- A narrative report from a real paid provider: no provider is configured in this environment.
- WebKit on this host: Playwright's WebKit build needs system libraries that this Linux distribution does not
  provide. The script's `--docker` option runs it in the official Ubuntu image instead.
- The live development database and production: migration `0016_news_reports` has not been applied to either.
  That needs separate approval.
