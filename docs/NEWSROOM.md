# Newsroom: feed, pictures, article pages and data figures

How `/news` and `/student/news` present technology news. Both routes use the same components
(`frontend/src/site/news/NewsFeed.jsx`, `StoryMedia.jsx`, `ArticleHero.jsx`, `DataFigure.jsx` and
`pages/NewsArticlePage.jsx`). The student routes use the student endpoints and need a signed-in student.

## Order: newest first

- The lead story is the newest published story. Every other story follows in descending order and the lead is
  not repeated.
- A story's date is the publisher's own publication time (`news_details.published_at`). When a feed gives no date,
  and for the club's own articles, the fallback is the time the article was published on this site
  (`content_entries.published_at`), then the time it was created (`created_at`).
- The article id breaks ties between equal timestamps (descending), so the order is total.
- Pages use a keyset cursor (`before` = date and id of the last story shown). Stories published while a reader
  scrolls therefore never shift, skip or repeat the stories below.
- Endpoints: `GET /public/news/feed?limit=&before=&category=&q=&tag=&type=` and
  `GET /public/news/feed/head` (the newest story's id and date). The student equivalents are under
  `/student/news/feed` (never cached).

## Reading the feed

- The first page shows the lead and 12 stories. Older stories load as the reader nears the end, and the
  **Load more stories** button does the same for keyboards and browsers without IntersectionObserver.
- The page checks the feed head every minute and when the tab regains focus. If a newer story exists, a floating
  **New stories available** button appears; the page itself does not move. Pressing it loads the newest stories,
  scrolls to the top and focuses the lead headline.
- Back from an article restores the loaded stories and the position, anchored to the story that was at the top of
  the screen (saved in `sessionStorage` for 30 minutes per route and filter).
- Times are shown in IST.

## Pictures

In order of preference:

1. **Publisher image**, only from a source whose administrator allowed images (`news_sources.show_images`, after
   checking the publisher's terms). It is credited "Image: <publisher>" with a link to the original article.
2. **AI-generated illustration** (`news_illustrations`, `backend/app/services/news/illustrations.py`). It is
   generated once per article from the verified headline, the permitted summary and the category, then stored and
   reused by the feed and the article page. It is labelled "AI-generated illustration", carries descriptive alt
   text, and the prompt forbids photorealism, real people, logos, text, charts and depictions of specific events or
   results.
3. **Category cover**, a designed icon and tint per category. It is used when the provider is not configured, or
   while generation is pending or has failed.

Picture boxes have fixed aspect ratios (no layout shift). Images below the lead load lazily.

### Generation and cost control

Generation never runs during collection or publication: it runs in the worker job `news.illustrations` every
5 minutes, in batches of `NEWS_IMAGE_BATCH`, with at most `NEWS_IMAGE_DAILY_LIMIT` attempts in any 24 hours. A failed
article is retried a day later, at most three times. It is off unless `NEWS_IMAGE_PROVIDER`, `NEWS_IMAGE_MODEL` and
the provider key are all set (see `.env.example`).

Backfill of existing articles (pending approval, paid):

1. Configure the provider and model, then check the cost on a small sample:
   `uv --directory backend run python -m app.services.news.illustrations sample --count 3`.
   Multiply the printed tokens by the provider's current image prices.
2. Only after approval, set `NEWS_IMAGE_BACKFILL=true`. The job then works through older articles newest first in
   the same small batches. Each article's row records its state, so the backfill resumes where it stopped.

## Article page

`/news/article/:id` and `/student/news/article/:id` are shareable (Copy link, or the share sheet on touch devices).
Each page shows the headline, category, publisher, date (IST), the credited picture and the original-source link.
The text shown follows the rights:

| `rights` | Shown |
|---|---|
| `club` | the club's own article in full |
| `summary` | the publisher's own feed summary, attributed, with "Read the full article at …" |
| `headline` | only the headline and the link (headline-only sources) |

The lead picture has subtle layered depth (CSS only). On desktop with a fine pointer it also tilts up to 4°
toward the pointer. Touch screens and reduced-motion readers get the static view.

## Verified data figures (3D)

Only the club's own articles can carry a figure: no collected feed supplies verified structured data. An editor
enters it in Admin › News › Article (JSON) or through the API field `figure`:

```json
{
  "title": "…", "description": "…",
  "source": {"name": "…", "url": "https://…"},
  "x": {"label": "Team", "categories": ["Alpha", "Beta"]},
  "z": {"label": "Round", "categories": ["Heat", "Final"]},
  "value": {"label": "Score", "unit": "points"},
  "values": [[62, 71], [78, 80]]
}
```

`values` has one row per Z category with one number per X category (0 to 10^12). The server refuses a figure
without a public HTTPS source, with fewer than two categories on either axis (a single series is better as a flat
chart), with mismatched rows, or on a collected article (`backend/app/services/news/figures.py`).

The page shows the figure as interactive 3D bars (three.js, loaded only when such an article is open and the figure
is near the screen). It always includes a static isometric SVG view, the colour key, the full table with units, and
the source link. Without WebGL, with Data Saver, or if the 3D view fails, only the static view is shown.
Reduced-motion readers start on the static view and may open the 3D view themselves. Series colours use a fixed,
colour-vision-checked order and follow the series, never its rank.

## Tests

- Backend: `backend/tests/content/test_news_feed.py` (order, ties, cursors, privacy, pictures, illustration job) and
  `test_news_figures.py` (figure validation and rights).
- Frontend: `NewsPage.test.jsx`, `DataFigure.test.jsx`.
- Browser: `frontend/e2e/newsroom.spec.js` covers both routes at 390, 768 and 1440 px, ties, pagination while a story
  arrives, scroll restoration, credits, a failed generation, the figure with and without WebGL, reduced motion,
  keyboard use and drafts. Run it with `scripts/dev/e2e.sh -- newsroom.spec.js`. Screenshots go to
  `frontend/e2e/artifacts/newsroom/`; a selection is kept in `docs/evidence/newsroom/`.
