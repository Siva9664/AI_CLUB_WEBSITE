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

### Media library
- Upload or list: any content permission, or `media:manage`.
- Delete: `media:manage` only.

Endpoints: `POST /media` (multipart field `file`), `GET /media?kind=&q=&unused=`, `GET /media/usage`, `GET /media/{id}`, `DELETE /media/{id}`. Deleting a file that content still references returns 409.

### News (`/news`, requires `content:news`)
- `GET /news/sources` and `PUT /news/sources/{id}` with `{enabled}`
- `GET /news/policies` and `PUT /news/policies`
- `GET /news/runs`
- `POST /news/collect`: rate-limited to 2 per minute per user and 10 per hour overall
- `GET /news/items?approval=&status=&category=&source=&q=&trending=`
- `POST /news/items` creates a manual item
- `GET`, `PATCH` and `DELETE /news/items/{id}`
- `POST /news/items/{id}/approve`, `/reject`, `/hide`, `/publish` and `/unpublish`
- `POST /news/items/bulk`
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
- the URL must be HTTPS;
- DNS is resolved and every address must be a public IPv4 address;
- the connection is pinned to that IP, and TLS is still verified against the real hostname;
- redirects are never followed;
- the body is capped at 1 MiB and the request at 12 s.

Feeds are parsed with defusedxml with DTDs and entities forbidden. Only metadata and an independent summary are stored.

Duplicates are detected by the canonical URL (tracking parameters stripped), by `(source, external_id)`, by an exact match on the normalised title, and by title similarity of 0.93 or higher.

Approval rules:
- AI and Technology items are approved automatically only while their category policy allows it. This is the legacy default, and admins can turn it off per category.
- All other items stay `pending` until an admin approves them.
- Public endpoints show only approved items from enabled sources.

The trending score combines recency (exponential decay with a 72-hour time constant), the `trending` flag (+50), `featured` (+20) and `trending_boost` × 5.

The `news.collect` job runs daily at **06:00 Asia/Kolkata** in the single FastAPI scheduler worker. It takes a database lease, so a scheduled run and a manual run cannot overlap. Run history is in `news_ingestion_runs`.

## Chatbot (`POST /api/v1/public/chat`)
- Rate limit: 20 requests per minute per IP. Messages are limited to 500 characters; at most 10 history turns are accepted and the last 6 are sent to a model.
- Retrieval uses BM25 and only reads published FAQ entries, the published site profile, live domains, projects and events, public achievements (without student names) and approved manual news.
- It never reads users, student profiles, assessments, sessions, enquiries or drafts.
- `CHAT_PROVIDER` can be `openai`, `anthropic`, `gemini` or `local`. A provider is used only when its key (or `LOCAL_LLM_URL` for `local`) is set; set `CHAT_MODEL` to choose the model.
- The model receives only the retrieved passages, and its instructions forbid answering beyond them.
- In every other case the response comes from the FAQ with `provider: "faq", fallback: true`: no provider configured, a provider error, or no matching passages. If nothing matches, the answer says "I don't have verified information about that yet" and points to the contact page.
