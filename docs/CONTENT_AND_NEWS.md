# Content, media, news, contact and chatbot (FastAPI)

The public shapes follow `docs/API_CONTRACT_V1.md` ("Public site"). The only content written into the code is the club name, the institution and the location. Every other value comes from rows an administrator published. When nothing is published, the endpoints return empty lists, `null` fields, empty `stats` and `sections` set to `false`.

## Data (migration `0003_content_cms`)
New tables: `cms_site_profile` (holds a draft and a published snapshot), `cms_research_domains`, `cms_people` (`kind` is `team` or `mentor`), `cms_projects`, `cms_events`, `cms_faq` and `cms_revisions`.

Columns added to existing tables (all additive):
- `gallery_albums`: `slug`, `kind`, `cover_file_id`
- `gallery_items`: `media_type`, `external_url`, `embed_url`
- `achievements`: `visibility`, `published_at`, `sort_order`
- `news_details`: `trending`, `trending_boost`, `title_key`
- `contact_enquiries`: `archived_at`
- `files`: `sha256`, `width`, `height`

Existing rows are kept and the new columns are backfilled. Legacy `settings` contact and social values are copied into the site **draft** only; they are never published automatically. Legacy `content_entries` page sections are left untouched and are not imported.

Downgrade drops everything listed above and archives video and external-video gallery items, which the legacy schema cannot represent.

## Publishing model
Statuses are `draft`, `scheduled`, `published` and `archived`. Achievements use `draft`, `published` and `hidden`. An item is public when its status is `published` or `scheduled` and `published_at <= NOW()`, so scheduled items go live without a background job.

Gallery items and albums also follow `visibility`:
- `PUBLIC`: public site only
- `BOTH`: public site and student portal
- `STUDENTS_ONLY`: student portal only
- `PRIVATE`: nobody

A student also sees any achievement they are linked to.

Every create, update, status change and restore writes a `cms_revisions` row and an audit log entry.

## Admin API (`/api/v1/admin/content`)

### Site profile
Requires `content:site`. A user with only `content:about` may edit `introduction`, `vision`, `mission` and `objectives`.
- `GET /site`
- `PATCH /site`
- `GET /site/preview`
- `POST /site/publish`
- `POST /site/unpublish`
- `GET /site/revisions`
- `POST /site/revisions/{n}/restore`

### Entities
| Key | Permission |
| --- | --- |
| `domains` | `content:about` |
| `team` | `content:site` |
| `mentors` | `content:site` |
| `projects` | `content:projects` |
| `events` | `content:events` |
| `faq` | `content:site` |
| `albums` | `content:gallery` |
| `gallery-items` | `content:gallery` |
| `achievements` | `awards:verify` |

Each key supports:
- `GET /{key}?q=&status=&page=&page_size=&<filters>`
- `POST /{key}`
- `GET`, `PATCH` and `DELETE /{key}/{id}`
- `GET /{key}/{id}/preview`
- `POST /{key}/{id}/publish` with optional body `{publish_at}`
- `POST /{key}/{id}/unpublish` and `POST /{key}/{id}/archive`
- `GET /{key}/{id}/revisions` and `POST /{key}/{id}/revisions/{n}/restore`
- `POST /{key}/reorder` with `{ids}`
- `POST /{key}/bulk` with `{ids, action}`

Extra endpoints and rules:
- `GET /achievements/students?q=` searches student accounts so they can be linked to an achievement by id.
- External videos accept YouTube or Vimeo links only and are stored as no-cookie or player embed URLs.

### Gallery and events permissions
There is no ownership rule. Every administrator holding `content:gallery` (albums and items) or `content:events` (events), which by default means the administrator, content editor and super administrator roles, can create, edit, publish, unpublish, archive and delete any album, item or event, including ones created by another administrator. The super administrator can revoke either permission from a role or from a single administrator through the roles and staff account endpoints.

Gallery specifics:
- `POST /gallery-items/{id}/replace` (multipart field `file`) swaps the photo or video of an item. The type must match (image for a photo, video for a video). The previous file stays in the media library and in the revision history (action `replace`), so a revision can be restored.
- `DELETE /albums/{id}?cascade=true` deletes an album together with its items; without `cascade` a non-empty album returns 409.
- Visibility is `PUBLIC`, `STUDENTS_ONLY`, `BOTH` or `PRIVATE` on albums and items; an item is shown only when its album is visible to the same audience as well.
- `POST /albums/reorder` and `POST /gallery-items/reorder` persist the order given by the list of ids; public listings and album pages follow it.
- Events use the same publish, archive and revision workflow; they have no per-audience visibility setting.

### Media library
- Upload or list: any content permission, or `media:manage`.
- Delete: `media:manage` only.

Endpoints: `POST /media` (multipart field `file`), `GET /media?kind=&q=&unused=`, `GET /media/usage`, `GET /media/{id}`, `DELETE /media/{id}`. Deleting a file that content still references returns 409.

### News (`/news`, requires `content:news`)
- `GET /news/categories`
- `GET /news/sources`: reviewed catalog sources and administrator-added sources, each with `enabled`, `custom`, `item_count` and the last run result
- `PUT /news/sources/{id}` with `{enabled}` enables or disables any source
- `POST /news/sources` adds a feed: `{name, url, homepage?, category, interval_hours, attribution?, enabled}`
- `PATCH` and `DELETE /news/sources/{id}` edit or delete a source added by an administrator (reviewed sources are read-only; a source with collected articles cannot be deleted, only disabled)
- `POST /news/sources/test` with `{url}` fetches and parses a feed once without storing anything and returns `{ok, items, sample, error}`; limited to 10 per minute per user
- `GET /news/runs`: refresh history, including the result and error of every source
- `POST /news/collect` ("Refresh now"): rate-limited to 2 per minute per user and 10 per hour overall; answers `409 COLLECTION_RUNNING` when another run holds the lease
- `GET /news/items?status=&category=&source=&q=&trending=`
- `POST /news/items` creates a manual item (a draft until published)
- `GET`, `PATCH` and `DELETE /news/items/{id}`
- `POST /news/items/{id}/publish` and `/unpublish` (`/hide` also exists); the older `/approve` and `/reject` remain for compatibility and no longer gate anything
- `POST /news/items/bulk` with `hide`, `publish`, `unpublish` or `delete`
- Revisions and restore, as for entities

### Contact enquiries (`/api/v1/admin/contact-enquiries`, requires `contact:manage`)
- List with filters `status`, `q`, `since`, `until` and `archived`
- `GET /{id}`
- `PATCH /{id}` with `{status, admin_notes}`
- `POST /{id}/archive` and `POST /{id}/unarchive`
- `GET /export`: CSV, with spreadsheet formula injection neutralised

## Media delivery
`GET /api/v1/media/{id}` serves a file only when one of these holds:
- the file is attached to live public content (cached `public, max-age=86400`);
- the requester is an admin with a content or media permission;
- the requester is a student and the file belongs to student-visible gallery content or to an achievement they are linked to (cached `private, no-store`).

Every other request gets 404. HTTP Range requests are supported. Responses send `nosniff`, a sandboxed CSP and an inline `Content-Disposition` with a sanitised filename.

Upload rules:
- The file type is detected from its magic bytes, and the extension must match it.
- Accepted types: JPEG, PNG, WebP, MP4, WebM, PDF, DOCX and XLSX.
- Size limits: images 10 MB, documents 25 MB, videos 200 MB.
- Images are decoded and re-encoded, which strips EXIF and other metadata.
- Rejected: polyglots (trailing data, embedded markup), PDFs containing scripts or launch actions, and Office files containing macros.
- Files are stored under `STORAGE_ROOT/cms/YYYY-MM/<random>` and served only through this endpoint.

## News pipeline
Sources come only from the reviewed catalog; see `docs/NEWS_SOURCES.md`.

Fetching is SSRF-hardened:
- reviewed sources use an exact HTTPS URL; sources added by administrators may use `http://` or `https://` on a public domain name (no IP literals, credentials, non-default ports or local suffixes);
- DNS is resolved and every address must be a public IPv4 address;
- the connection is pinned to that IP, and TLS is still verified against the real hostname;
- redirects are never followed;
- the body is capped at 1 MiB and the request at 12 s.

Feeds are parsed with defusedxml with DTDs and entities forbidden. Only the title, original link, dates, attribution and a short summary are stored, never an article body. The summary is the first one or two sentences of the feed description (markup removed), trimmed deterministically at a sentence or word boundary to at most 280 characters; if the feed has no description, a short factual line is used. No paid or external AI is involved.

Duplicates are detected by the canonical URL (tracking parameters stripped), by `(source, external_id)`, by an exact match on the normalised title, and by title similarity of 0.93 or higher.

Publication rules:
- There is no approval step. Every valid, non-duplicate item from an enabled source is published immediately with its source attribution and original link.
- Administrators can edit, unpublish, republish and delete any item. An unpublished or deleted item is not published again by a later run of the same item (deleted items may be collected again if the feed still lists them).
- Public endpoints show only published items from enabled sources.
- Existing items that were waiting for approval were published by migration `0009_content_updates`.

Failure recovery: each source is fetched independently. A failing source is recorded as `failed` with its error and the run status becomes `partial`; the other sources continue. A failed source's polling reservation is released (unless the publisher sent `Retry-After`), so the next run retries it. Manual runs ignore the polling interval for sources added by administrators.

The trending score combines recency (exponential decay with a 72-hour time constant), the `trending` flag (+50), `featured` (+20) and `trending_boost` × 5.

The `news.collect` job runs daily at **06:00 Asia/Kolkata** in the single FastAPI scheduler worker. It takes a database lease, so a scheduled run and a manual run cannot overlap. Run history, with per-source results, is in `news_ingestion_runs`.

## Chatbot (`POST /api/v1/public/chat`)
- Rate limit: 20 requests per minute per IP. Messages are limited to 500 characters; at most 10 history turns are accepted and the last 6 are sent to a model.
- Retrieval uses BM25 and only reads published FAQ entries, the published site profile, live domains, projects and events, public achievements (without student names) and published manual news.
- It never reads users, student profiles, assessments, sessions, enquiries or drafts.
- `CHAT_PROVIDER` can be `openai`, `anthropic`, `gemini` or `local`. A provider is used only when its key (or `LOCAL_LLM_URL` for `local`) is set; set `CHAT_MODEL` to choose the model.
- The model receives only the retrieved passages, and its instructions forbid answering beyond them.
- In every other case the response comes from the FAQ with `provider: "faq", fallback: true`: no provider configured, a provider error, or no matching passages. If nothing matches, the answer says "I don't have verified information about that yet" and points to the contact page.
