# News sources and permission register

Reviewed: **2026-10-22**. This records evidence for the intended implementation, not a legal opinion or a claim of publisher endorsement. **No source is enabled by the migration; no production collection was enabled.**

## Reviewed source: arXiv research metadata

- Source ID: `arxiv-research`; official Atom API, not web scraping.
- Request URL: `https://export.arxiv.org/api/query?search_query=cat:cs.AI+OR+cat:cs.LG+OR+cat:cs.SE&sortBy=submittedDate&sortOrder=descending&max_results=30`.
- [Official API terms](https://info.arxiv.org/help/api/tou.html) permit retrieving, storing, transforming and sharing descriptive metadata under **CC0 1.0**. Papers have separate copyright/licensing; this is not permission to republish papers.
- [API access / acknowledgment](https://info.arxiv.org/help/api/index.html) requests: “Thank you to arXiv for use of its open access interoperability.” Displayed with collected entries. No affiliation or endorsement is implied.
- Use here: title, identifier, classification, timestamps, abstract-page link; an original deterministic summary of these facts. No abstract/full paper, authors' contact details, PDFs, publisher logos or external images are stored.
- Rate: a single connection; at most one request per three seconds across controlled machines. This implementation reserves a six-hour source interval in the database, retries at most once after four seconds, and honors longer Retry-After reservations. Coordinate other applications using the same source separately.
- Runtime test: one bounded HTTPS request successfully parsed 30 entries on 2026-10-22; nothing was persisted or published.
- Permission evidence verified: yes, for this narrow metadata use. Enabled by default: **no**. An authorized news administrator must activate it after migration and deployment review.

## Disabled candidates

The references below are investigation entry points, **not completed permission reviews or a claim that collection is prohibited**. No crawler/API adapter is activated for these providers. Public visibility, a feed, a software license, or attribution alone does not establish redistribution permission.

| Source | Candidate access / reference | State and reason | Review date |
| --- | --- | --- | --- |
| Google News | RSS candidate; [Google terms](https://policies.google.com/terms) | Disabled. Third-party publisher redistribution rights not established. | 2026-10-22 |
| Django weblog | [Official RSS](https://www.djangoproject.com/rss/weblog/), [weblog](https://www.djangoproject.com/weblog/) | Disabled. Feed exists, but blog redistribution permission was not established. Code/trademark licensing is insufficient. | 2026-10-22 |
| Devpost | API/feed to be confirmed; [terms reference](https://info.devpost.com/terms) | Disabled. Authorized access and intended redistribution rights unverified. | 2026-10-22 |
| Major League Hacking | Organizer feed/API to be confirmed; [organizer site](https://mlh.io/) | Disabled. Organizer permission and feed/API terms unverified. | 2026-10-22 |
| Unstop | API/feed to be confirmed; [organizer site](https://unstop.com/) | Disabled. Authorized access and redistribution rights unverified. | 2026-10-22 |
| Other publications / universities | None configured | Disabled/not allowlisted until independently reviewed. | 2026-10-22 |

## Adding a provider

1. Review its actual feed/API terms, relevant content license, rate limits, permitted transformations and required attribution. Record evidence and date here. Obtain permission where necessary. Do not use a scraping workaround.
2. Add a reviewed entry in `server/news/sources.json`, including exact HTTPS URL, `verified`, terms/license, attribution, permitted article hosts, category, content type, minimum polling interval and summary mode. Use `metadata` for factual discovery summaries or `research-metadata` for preprint metadata. RSS, Atom and Atom API responses use the shared parser; other API formats need an explicitly reviewed adapter.
3. Keep credentials server-only if a future approved API needs them; current sources require none. Never put them in this catalog or API responses.
4. Add mocked source fixtures and normalization/permission tests. Administrator activation creates its database configuration row without changes to the ingestion core.
5. Re-review terms before activation and periodically thereafter. Disabling a source also removes its aggregated entries from both public APIs; records remain available to administrators. Re-enabling retains prior moderation decisions and does not overwrite rejected/hidden edits during collection.


## Additional reviewed official feeds (2026-10-22)

This section supersedes the earlier note that arXiv was the only reviewed source. These are narrow, factual feed-metadata integrations: titles, official links, dates, independent short summaries and source attribution. No feed description, article text, media, branding or third-party material is copied. The source catalog's `verified: true` means **reviewed for this restricted use only**, not unrestricted publisher endorsement or permission to republish content. All three sources are **disabled** in the new additive migration until an authorized administrator explicitly enables them.

| Source ID | Official feed | Rights evidence | Category / release rule |
| --- | --- | --- | --- |
| `nasa-technology` | `https://www.nasa.gov/technology/feed/` | [NASA official RSS directory](https://www.nasa.gov/rss-feeds/) and [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) | Technology News; published automatically after activation |
| `nist-information-technology` | `https://www.nist.gov/news-events/information%20technology/rss.xml` | [NIST official RSS directory](https://www.nist.gov/coo/nist-rss-feeds) and [NIST copyright/disclaimers](https://www.nist.gov/copyrights-disclaimers) | Technology News; published automatically after activation |
| `nist-events` | `https://www.nist.gov/news-events/events/rss.xml` | Same two official NIST references | Events and Opportunities; published automatically; the stored start date comes from the feed and is not verified |

**NASA:** Agency-produced public information is generally reusable for educational/informational purposes; exceptions include copyrighted third-party contributions, protected insignia/logos and uses implying NASA endorsement. Only metadata and outgoing official links are used; publisher-host allowlist is `www.nasa.gov`, `nasa.gov`, and `science.nasa.gov`. Attribution: "Source: NASA Technology. NASA does not endorse AI Club." The catalog requests the exact current HTTPS feed, no redirect following, six-hour minimum polling.

**NIST:** The agency states that information on its sites, unless marked as copyrighted, is generally public and distributable with appropriate credit. This integration uses only feed factual metadata and original boilerplate summaries, excluding copyright-marked materials and images. Only `www.nist.gov` / `nist.gov` outgoing article hosts are allowed. NIST credit appears with collected entries, without endorsement claims. Each exact official HTTPS RSS feed has six-hour minimum polling.

**NIST event date semantics:** On the official event feed, RSS `pubDate` represents the **scheduled event start** (which can be in the future), not an article publishing timestamp. This source uses the first-discovery timestamp for its news-listing date and stores the feed-supplied start in `opportunity.startDate`. Deadline, eligibility, attendance and registration are **not inferred**, and the stored opportunity remains unverified/pending until the admin checks the organizer details. Events use a fixed source category to prevent a headline such as "AI workshop" from being auto-published as AI news. No event end date is invented.

**Live feed inspection from RAGUL, read-only (2026-10-22):** NASA Technology: 10 accepted of 10 items (XML ~435 KiB). NIST Information Technology: 36 accepted of 40; four were skipped as invalid/incomplete metadata. NIST Events: 28 accepted of 28. All remained read-only: no database persistence, source activation or external images downloaded.

**Code additions:** `003_reviewed_news_sources.sql` registers the new IDs disabled by default without overwriting existing source choices. The catalog pins official feed URLs, rights references, publisher hosts, source categories and attribution. Metadata normalization and PostgreSQL ingestion now preserve source-supplied event starts in `opportunity` (the manual approval step was removed later). The SSRF IP classifier now accepts NASA's legitimate public `192.0.66.108` CDN address but continues to reject reserved/test ranges including `192.0.0.0/24`, `192.0.2.0/24`, `198.51.100.0/24` and `203.0.113.0/24`.

**Candidate gap:** No authorized, reviewed Devpost/MLH/Unstop (or other competition-organizer) feed has been found. Hackathons and local student competitions still require verified manual admin posts or a future independently approved organizer feed. Do **not** infer hackathon start dates or registration deadlines from normal article titles. All other previously listed candidates remain unverified and disabled.

These source decisions are an engineering rights review, not legal advice or proof that every feed item is unencumbered; re-check publisher terms and individual-item restrictions before production source activation.

## Re-verification for the FastAPI backend (2026-12-06)

The reviewed catalog now lives in `backend/app/services/news/sources.json`. It is a copy of `server/news/sources.json` with an added `homepage` field that is used for attribution links. The FastAPI collector (`backend/app/services/news/fetch.py`) fetched each reviewed source once, read-only, through the production code path. That path pins the request to the IP address it validated, allows public IPv4 only, verifies TLS against the real hostname, follows no redirects, caps the body at 1 MiB and caps the request at 12 s. Nothing was stored.

| Source ID | Date (UTC) | HTTP | Feed items | Items passing normalisation | Terms page |
| --- | --- | --- | --- | --- | --- |
| `arxiv-research` | 2026-12-06 01:09 | 200 | 30 | 30 | 200; still mentions CC0 for metadata |
| `nasa-technology` | 2026-12-06 01:09 | 200 | 10 | 10 | 200; still mentions copyright, public domain and endorsement |
| `nist-information-technology` | 2026-12-06 01:09 | 200 | 40 | 36 (4 rejected: incomplete or invalid metadata) | 200; still mentions copyright, public domain and endorsement |
| `nist-events` | 2026-12-06 01:09 | 200 | 29 | 29 | 200; same NIST page |

All four sources were reachable and returned valid feeds. The terms pages loaded and still contain the relevant licence and attribution wording. This was an engineering check: nobody re-read the terms for legal changes. Sources stay **disabled until an administrator enables them**. Collection runs daily at 06:00 Asia/Kolkata (`news.collect` job). Collected items store only the title, link, dates, the source's classification, the source attribution and a short summary (the first one or two sentences of the feed description, at most 280 characters). There is no approval queue: valid items are published automatically and administrators can unpublish or delete them.


## Sources added by administrators

Administrators with `content:news` can add their own RSS or Atom feeds under Admin, News, Sources. These sources are not rights-reviewed by this project, so the administrator is responsible for having the right to link to and summarise the publisher's items. Safeguards:

- Only `http://` and `https://` addresses on public domain names are accepted. IP addresses, credentials, non-default ports and local-network suffixes are rejected when saved, and every address the name resolves to must be public at fetch time.
- Fetching uses the same SSRF-hardened client as the reviewed sources: the connection is pinned to the validated address, redirects are not followed, the body is capped at 1 MiB and the request at 12 seconds, and the content type must be XML.
- Only the title, original link, date, attribution (default `Source: <name>`) and a short extractive summary are stored. Article text is never stored.
- "Test feed" fetches and parses the feed once and shows a few titles, tags and the feed image address without storing anything.
- JSON Feed (`application/feed+json`) is accepted as well as RSS and Atom.
- The catalog entries above stay read-only and can only be enabled or disabled.

## Publisher images (2026-12-07)

Images are **off for every source** (`news_sources.show_images = false`). An administrator turns them on per source
(Sources, "Allow images") only after confirming that the publisher permits other sites to show the images in its
feed; the confirmation dialog says so and the change is audited. While on, the collector takes the image the feed
itself attaches to an entry (Media RSS content or thumbnail, an image enclosure, or the first image in the feed
description) and never fetches the article page. The image is downloaded through the same pinned client (HTTPS
only, JPEG/PNG/WebP checked by content, at most 3 MiB, 8 s), re-encoded and served from this site
(`/api/v1/public/news/images/<hash>`), so readers' browsers never contact the publisher. Turning images off hides
them immediately; deleting an article deletes its image file when no other article uses it. The reviewed NASA and
NIST feeds checked on 2026-12-07 carry no entry images, so no image was downloaded from them.

## AI news discovery through search APIs (2026-12-08)

Two free search services, neither of which needs an API key, are in the catalogue as **discovery sources**
(`access: search-api`). Like every catalogue source they are disabled until an administrator enables them under
Sources, and they run only in the daily 06:00 IST run, "Refresh now" and the per-source refresh (never in the
30-minute run).

| Source | Request | Limits respected | Terms |
|---|---|---|---|
| `gdelt-ai-discovery` (GDELT DOC 2.0) | `api.gdeltproject.org/api/v2/doc/doc`, `mode=artlist`, `format=json`, English sources, last 24 h, at most 75 results, AI search terms | at most one request every 5 s (enforced in code), 2 attempts, 429 never retried | https://www.gdeltproject.org/about.html#termsofuse |
| `hn-ai-discovery` (Hacker News Algolia) | `hn.algolia.com/api/v1/search_by_date`, stories of the last 26 h with at least 20 points, at most 50 | at most one request a second, 3 attempts | https://hn.algolia.com/api |

**The search services only discover links.** From each result only the title, the link (tracking parameters
removed), the publisher's domain and the date are kept, plus a one-line factual summary ("Reported by <publisher> on
<date>…", at most 280 characters). Article pages are never fetched, no article text is stored and no image is taken
from search results (GDELT's `socialimage` is ignored), whatever the source's image setting. Articles are attributed
to their publisher ("Reported by reuters.com. Found through the GDELT Project.") and link to the original.

**Verification rule.** A discovered article is published automatically only when either

1. its publisher's domain (or a parent domain: `news.mit.edu` matches `mit.edu`) is on the **reviewed allowlist**
   (`backend/app/services/news/discovery_domains.json`, 61 publishers with editorial standards, research hosts and
   primary sources such as AI labs and universities) or on the allowlist administrators add to; or
2. **two or more independent allowlisted publishers** carry the same story: a different domain each, among this
   run's results or the articles published in the last three days, with headlines that share at least three
   meaningful words and half of all their meaningful words.

Everything else is stored unpublished (`approval = 'pending'`) in **Needs review** under `/admin/news`, with
Approve, Reject, "Add domain to allowlist" (also publishes that publisher's waiting articles) and "Block domain".
Before verification, results are dropped (and counted in the run history with the reason) when the link is not a
public HTTPS address, the domain is on the reviewed blocklist (social networks, video sites, blogs and forums
including Hacker News itself, link shorteners) or an administrator's blocklist, or the title has no AI subject.
Duplicates are detected exactly as for feeds (canonical URL, external id, near-identical title → extra coverage).


## Technology coverage: publisher headline feeds and technology discovery (2026-12-09)

The site now covers technology beyond AI: cybersecurity, cloud and DevOps, software development, data science,
robotics and IoT, semiconductors and VLSI (including PCB design), and AR and VR. Migration `0015_news_topics` adds
those categories with keyword rules (and gives AI News its keyword rule), without overwriting a category or keywords
an administrator already set.

**Rights decision.** Commercial publishers' feeds are used in the same restricted way as discovered articles
(section above): **headline metadata only**. The new `summaryMode: "headline"` keeps the title, link, date and the
feed's own category labels. The feed description is never stored, shown or used for categorisation, images are never
taken, and the summary is a fixed attribution line ("Reported by <publisher> on <date>. Read the full article on the
publisher's site."). Every article links to the publisher. This is the use publishers offer RSS for (linking to
their articles), and it reproduces none of their writing. Like every catalogue source these are **disabled until an
administrator enables them**, and each feed's links are limited to its publisher's own host (`articleHosts`): a
sponsored link to another site in the feed is rejected.

**Relevance.** General publishers cover other subjects too, so Ars Technica, IEEE Spectrum and MIT Technology Review
carry `subject: "technology"`: a headline with no technology subject (for example a health, court or celebrity story,
or an IEEE organisational note) is rejected with the reason "Not about technology." and counted in the run history.
Specialist publishers (security, software, robotics, embedded) carry no subject filter: their scope already is
technology, and the live run showed the filter rejecting their on-topic headlines ("Patch Tuesday", "CircuitPython").

| Source ID | Feed (exact HTTPS address, no redirect) | Default category | Live check 2026-12-09 (through the project parser) |
|---|---|---|---|
| `ars-technica` | `https://feeds.arstechnica.com/arstechnica/index` | Technology News | 200; 20 items, all from the last 7 days |
| `ieee-spectrum` | `https://spectrum.ieee.org/feeds/feed.rss` | Technology News | 200; 30 items; 4 sponsored links to other hosts (rejected by `articleHosts`) |
| `mit-technology-review` | `https://www.technologyreview.com/feed/` | Technology News | 200; 10 items |
| `bleepingcomputer` | `https://www.bleepingcomputer.com/feed/` | Cybersecurity | 200; 15 items |
| `dark-reading` | `https://www.darkreading.com/rss.xml` | Cybersecurity | 200; 50 items, 26 from the last 7 days |
| `infoq` | `https://feed.infoq.com/` | Software Development | 200; 15 items |
| `the-robot-report` | `https://www.therobotreport.com/feed/` | Robotics and IoT | 200; 15 items |
| `hackster-news` | `https://www.hackster.io/news.atom` | Robotics and IoT | 200; 25 items |
| `mixed-news` | `https://mixed-news.com/en/feed/` | AR and VR | 200 through the collector; 20 items, all from the last 14 days |
| `uploadvr` | `https://www.uploadvr.com/rss/` | AR and VR | 200 through the collector; 64 items; about 902 KiB, close to the 1 MiB cap (see "Large feeds" below) |
| `nist-semiconductors` | `https://www.nist.gov/news-events/semiconductors/rss.xml` | Semiconductors and VLSI | 200; 40 items; same NIST review as above (public information, metadata summaries) |

Considered and **not added**: EE Times, KDnuggets and Road to VR (their feeds answer curl but return **403 to this
project's collector**; AR and VR is covered by MIXED and UploadVR instead, and Next Reality also refuses the collector,
XR Today redirects and VRScout's feed is gone, which identifies itself as `SIETAIClubNews/1.0`; the refusal is respected, not worked around),
CISA advisories (the feed answers 403 to automated clients), the NIST cybersecurity and
AI topic feeds (empty), The Register (its feed address redirects to an API, which the fetcher does not
follow) and SemiEngineering (no answer within 15 s). GitHub's blog and the AWS and Google Cloud vendor blogs were
left out at first and were added in the second pass below. NSF stays out of the catalogue: its row from
an earlier SQL migration remains disabled, and it has no current review.

**Technology discovery.** `hn-tech-discovery` searches Hacker News for stories of the last 26 hours with at least 50
points (no query text), keeps those with a technology subject, and verifies them with the same rule as AI discovery:
an allowlisted publisher is published, anything else waits in Needs review. On 2026-12-09 the live search returned 39
stories; 9 had a technology subject, none from an allowlisted publisher, so all 9 would have waited for review. This
is why the headline feeds above, not discovery, are the main source of automatically published technology news.

**Allowlist additions** (`discovery_domains.json`, reviewed 2026-12-09): bleepingcomputer.com, darkreading.com,
securityweek.com, therecord.media, krebsonsecurity.com, theregister.com, infoq.com, thenewstack.io, kdnuggets.com,
therobotreport.com, hackster.io, eetimes.com, semiengineering.com, tomshardware.com, roadtovr.com, uploadvr.com and
mixed-news.com:
established trade publications with named editors and corrections practices. Every headline source's publisher is
on the allowlist, so the same story found through discovery is verified too.

**Audit.** Each run that publishes or holds articles writes one activity-log entry, `news.automatic_decisions`
(actor: the system, or the administrator who started the run), with the counts and the ids of the articles published
and held for review. Approving all eligible articles writes `news.approve` for each article and one
`news.approve_eligible` entry.

## Ranking, large feeds and more topic publishers (2026-12-09, second pass)

**Ranking** (`backend/app/services/news/ranking.py`). Trending and the automatic top story are no longer recency plus
administrator flags alone. The score combines:

- recency (`exp(-age / 72 h)`);
- source credibility: primary sources and the club's own posts 1.0, reviewed publishers 0.95, research preprints 0.9,
  administrators' own feeds 0.85, stories found through a search API 0.8. A catalogue entry can override its kind
  with `credibility`: the vendor blogs (AWS, Google Cloud, GitHub) and the community-written Towards Data Science
  have 0.85;
- relevance: content type (an event or hackathon listing weighs 0.35), category (Events and Opportunities 0.6,
  Technology News 0.9), a 1.1 lift for AI stories, and +15 for each additional source that confirms the story;
- administrator signals, unchanged: trending flag +50, boost x5, featured +20.

A diversity pass then fills Trending (6 items) with at most **two items from one publisher, two from one category
and one event listing**, relaxing the category cap and then the rest only when there is not enough to fill the
section. Without administrator-featured articles, the **top story is never an event listing**. The Latest list stays
newest first, but event and hackathon listings are spread out, **at most one in every six items**. A listing's date
is when it was discovered (its feed date is the event's start), so before this change a batch of 26 NIST listings
filled the first page after every collection. Administrator-featured articles are still shown as chosen.

**Large feeds.** The 1 MiB body cap, the 12 s limit, the content-type check, pinned DNS, no redirects and the hardened
XML parser (no DTD, no entities) are unchanged. A feed that is longer than 1 MiB, or declares a longer length, is now
read only up to 1 MiB, and nothing beyond that is downloaded or held. The complete items in that prefix are kept: the
newest, because publishers list newest first. The cut is made after the last complete `</item>` or `</entry>`, never
inside a CDATA section, and then parsed as usual. A prefix without a complete item is still rejected. Images and
search-API answers stay all-or-nothing. Live examples: the Kubernetes blog (47 complete items in the first MiB) and
Semiconductor Today.

**Sponsored entries.** An entry whose feed categories mark it as sponsored, affiliate or promotional (for example The
New Stack's `sponsored-post-contributed`) is rejected, like promotional titles already were.

**More publishers for the thinner topics.** All of these use headline mode, stay disabled until an administrator
enables them, are limited to their own article hosts, and are on the discovery allowlist. They were fetched once
through the production fetcher (pinned DNS, `SIETAIClubNews/1.0`, no redirects, 1 MiB) on 2026-12-09:

| Source ID | Feed | Default category | Live check |
|---|---|---|---|
| `the-new-stack` | `https://thenewstack.io/feed/` | Cloud and DevOps | 26 items, all from the last 7 days |
| `cncf-blog` | `https://www.cncf.io/feed/` | Cloud and DevOps | 10 items, 5 from the last 7 days |
| `kubernetes-blog` | `https://kubernetes.io/feed.xml` | Cloud and DevOps | over 1 MiB: 47 complete items kept |
| `google-cloud-blog` | `https://cloudblog.withgoogle.com/rss/` | Cloud and DevOps | 20 items; vendor blog, credibility 0.85 |
| `aws-news-blog` | `https://aws.amazon.com/blogs/aws/feed/` | Cloud and DevOps | 20 items; vendor blog, credibility 0.85 |
| `hugging-face-blog` | `https://huggingface.co/blog/feed.xml` | Data Science | 100 items, 7 from the last 7 days |
| `google-research-blog` | `https://research.google/blog/rss/` | Data Science | 100 items |
| `towards-data-science` | `https://towardsdatascience.com/feed/` | Data Science | 20 items, 14 from the last 7 days; credibility 0.85 |
| `bair-blog` | `https://bair.berkeley.edu/blog/feed.xml` | Data Science | 10 items |
| `github-blog` | `https://blog.github.com/feed/` | Software Development | 10 items; the address `github.blog/feed/` redirects here (the publisher's own address, not a workaround); vendor blog, credibility 0.85 |
| `stack-overflow-blog` | `https://stackoverflow.blog/feed/` | Software Development | 40 items |
| `lwn` | `https://lwn.net/headlines/newrss` | Software Development | 15 items, all from the last 7 days |
| `martin-fowler` | `https://martinfowler.com/feed.atom` | Software Development | 30 items |
| `semiconductor-today` | `https://www.semiconductor-today.com/rss/news.xml` | Semiconductors and VLSI | over 1 MiB: 100 complete items kept; 18 from the last 7 days |
| `electronics-weekly` | `https://www.electronicsweekly.com/feed/` | Semiconductors and VLSI | 10 items, all from the last 7 days |
| `eenews-europe` | `https://www.eenewseurope.com/en/feed/` | Semiconductors and VLSI | 10 items, all from the last 7 days |
| `ieee-spectrum-semiconductors` | `https://spectrum.ieee.org/feeds/topic/semiconductors.rss` | Semiconductors and VLSI | 30 items; webinar links to other hosts are rejected by `articleHosts` |

Keyword rules still move a story to a better-matching category (an AI story on The New Stack goes to AI News).

Considered and **not added**: DevOps.com, All About Circuits and BigDATAwire (403 to this collector: respected), Tom's
Hardware (its feed redirects to plain HTTP), SemiEngineering (no answer within 15 s again), the CMU machine learning
blog (its feed has a DTD, which the parser refuses), and Kaggle's blog on Medium (no post in years).

**Allowlist additions:** cncf.io, kubernetes.io, cloud.google.com, aws.amazon.com, towardsdatascience.com, github.blog,
blog.github.com, stackoverflow.blog, lwn.net, martinfowler.com, semiconductor-today.com, electronicsweekly.com and
eenewseurope.com. huggingface.co, research.google and berkeley.edu were already listed.

## Topic map and evidence types for technology reports (2026-12-09, migration `0016_news_reports`)

The twenty technology topics map onto the existing categories, tags and content types. Only two categories are new,
and no category or keyword set by an administrator is changed:

| Topic | Where it lives |
|---|---|
| Artificial Intelligence, Machine Learning, Deep Learning, Generative AI, Large Language Models | AI News (keyword rules) |
| Data Science | Data Science |
| Cybersecurity | Cybersecurity |
| Cloud Computing, DevOps and MLOps | Cloud and DevOps |
| Software Development | Software Development |
| Robotics, Internet of Things, Embedded Systems | Robotics and IoT |
| PCB and VLSI, Semiconductors | Semiconductors and VLSI |
| AR, VR and XR | AR and VR |
| Quantum Computing | **Quantum Computing** (new, keyword rules) |
| Technology Startups | **Technology Startups** (new, keyword rules: funding rounds, venture capital, acquisitions) |
| Research and Innovation | content type `research` (arXiv metadata and research blogs), across categories |
| Events and Opportunities | Events and Opportunities, Hackathons, Workshops (content types `event`, `hackathon`) |

Reports label each cited source with its evidence type. Every catalogue entry may set `evidenceType`. Without one,
research metadata counts as `preprint`, official metadata feeds as `announcement` and everything else as `news`.

- `announcement`: NASA and NIST feeds, and the official engineering and research blogs (CNCF, Kubernetes, Google
  Cloud, AWS, Hugging Face, Google Research, BAIR, GitHub).
- `editorial`: Towards Data Science, the Stack Overflow blog and Martin Fowler.

No catalogue source is marked `peer-reviewed`. arXiv items are preprints.

Real-network check on 2026-12-09: 35 reviewed sources enabled, 34 returned articles, and GDELT answered HTTP 429
(rate limited; recorded, not bypassed). Counts per source are in `NEWS_REPORTS_ACCEPTANCE.md`.
