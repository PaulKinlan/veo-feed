# Veo Feed (Flickity)

A vertical TikTok-style AI video feed built on **Cloudflare Workers**, **Cloudflare D1**, **Cloudflare R2**, and **Worker Service Bindings**. Turns public webpages and top Hacker News stories into short vertical videos by capturing page screenshots and Markdown summaries via sibling Cloudflare Workers, summarizing content with Gemini, and generating vertical videos asynchronously with Google Gemini / Veo.

**Live:** [https://veo-feed.kinlan-test.workers.dev](https://veo-feed.kinlan-test.workers.dev)

## Features

- **Vertical Scroll-Snap Video Feed (`/`):** Full-bleed vertical video viewer with search, status/remix filtering, Story Overview drawer, version lineage, and instant remixing.
- **Automated Multi-Stage Media Pipeline:**
  1. Captures webpage screenshots over internal Cloudflare RPC (`SCREENSHOT` Service Binding -> `ScreenshotService`) and stores PNGs in R2.
  2. Extracts webpage Markdown via internal Service Binding (`MARKDOWNIFY`).
  3. Summarizes page content with Google Gemini (`GEMINI_SUMMARY_MODEL`).
  4. Launches asynchronous vertical video generation (`VEO_MODEL` via Gemini Interactions API, with `ai.models.generateVideos` support when configured with `veo-*` models).
  5. Polls pending operations on a 1-minute Cron Trigger and persists completed MP4s to R2.
- **Range-Streamed R2 Media Delivery:** Serves MP4s (`/api/videos/actual/:id`) and PNG screenshots (`/api/videos/screenshot/:id`) with full HTTP `Range` (`206 Partial Content` / `Accept-Ranges: bytes`) and immutable caching (`Cache-Control: public, max-age=31536000, immutable`).
- **Automated Hacker News Ingestion & Cleanup:** Scheduled Cron Triggers poll pending video jobs every minute, prune stale jobs older than 72 hours every hour, and ingest new top Hacker News stories every two days.
- **Admin Studio (`/admin`) & Processing Queue (`/processing`):** Timing-safe `ADMIN_PASSWORD` login issuing HMAC-signed `HttpOnly; SameSite=Lax; Secure` cookies to manage prompts, inspect all videos, trigger batch reprocessing, and monitor or dry-run cron jobs.

## Architecture & Cloudflare Bindings

Built with Hono, React 19, Vite (`@cloudflare/vite-plugin`), and `@google/genai`. The Worker entrypoint (`src/worker/index.ts`) exports both `fetch` and `scheduled`.

| Resource | Binding | Configuration | Purpose |
| --- | --- | --- | --- |
| **Cloudflare D1** | `DB` | `veo-feed-db` (`migrations/0001_initial.sql`) | Stores video records & remix lineage (`tiktok_videos_1`), prompt config (`app_config`), and cron observability logs (`cron_runs`) |
| **Cloudflare R2** | `MEDIA_BUCKET` | `veo-feed-media` | Stores generated videos (`videos/<id>.mp4`) and page screenshots (`screenshots/<id>.png`) |
| **Service Binding** | `SCREENSHOT` | `screenshot` (`ScreenshotService` entrypoint) | Zero-latency internal Browser Rendering screenshot capture |
| **Service Binding** | `MARKDOWNIFY` | `markdownify` | Zero-latency internal webpage-to-Markdown extraction |
| **Static Assets** | `ASSETS` | `not_found_handling: "single-page-application"`, `run_worker_first: ["/api/*", "/health"]` | Serves Vite-built React SPA |
| **Cron Triggers** | `scheduled()` | `* * * * *`, `0 * * * *`, `0 21 */2 * *` | Poll pending video ops (1 min), delete stale jobs (1 hr), ingest top HN stories (every 2 days at 21:00 UTC) |
| **Observability** | — | `observability.logs` | Structured JSON request and pipeline logs |

### Project Structure

```text
├── migrations/0001_initial.sql # D1 schema (app_config, tiktok_videos_1, cron_runs)
├── scripts/backfill-r2.mjs     # Resumable CLI utility to backfill MP4s & PNGs into R2
├── src/
│   ├── client/                 # React 19 SPA (feed, StoryDrawer, GenerateDialog, AdminStudio)
│   ├── shared/                 # Shared types, default video prompt, URL validation
│   └── worker/
│       ├── index.ts            # Hono app + Worker { fetch, scheduled } entrypoint
│       ├── db/queries.ts       # D1 queries
│       ├── lib/                # Timing-safe session auth & HTTP Range parser
│       ├── routes/             # /api/videos and /api/admin routers
│       └── services/           # Video pipeline, R2 media serving, scheduled cron jobs
└── test/                       # Vitest unit & route tests
```

## API Reference

### Public Endpoints

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/health` | D1 & R2 readiness plus active summary/video model names |
| `GET` | `/api/videos` | Paginated feed (`?limit=20&offset=0&status=completed&q=&remixes=1`), returns `{ videos, total, counts }` and `X-Total-Count` |
| `GET` | `/api/videos/:id` | Video metadata and remix version lineage (`{ video, versions }`) |
| `GET` | `/api/videos/actual/:id` | Streams MP4 video from R2 with HTTP `Range` (`206`) support |
| `GET` | `/api/videos/screenshot/:id` | Streams webpage PNG screenshot from R2 |
| `POST` | `/api/videos/poll` | Returns currently processing video records |

### Admin Endpoints (Session Cookie Required)

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/admin/session` | Returns `{ authenticated: boolean }` |
| `POST` | `/api/admin/login` | Verifies `{ password }` against `ADMIN_PASSWORD` and sets session cookie |
| `POST` | `/api/admin/logout` | Clears session cookie |
| `POST` | `/api/videos/generate` | Starts async video pipeline for `{ url, prompt? }` (`202 Accepted`) |
| `POST` | `/api/videos/:id/remix` | Creates a new versioned remix of an existing video (`202 Accepted`) |
| `DELETE` | `/api/videos/:id` | Deletes D1 row and removes MP4 + PNG from R2 |
| `GET`/`PUT` | `/api/admin/prompt` | Reads or updates the default video generation prompt in `app_config` |
| `GET` | `/api/admin/videos` | Full admin video listing (`?limit=100&offset=0&status=all&q=`) |
| `POST` | `/api/admin/reprocess` | Batch-reprocesses up to 20 `{ videoIds, prompt? }` |
| `GET` | `/api/admin/cron/runs` | Lists the 20 most recent `cron_runs` observability records |
| `POST` | `/api/admin/cron/run` | Manually runs `{ job: "poll" \| "cleanup" \| "hackernews", dryRun?: boolean }` |

### Examples

```bash
# Health & active models
curl https://veo-feed.kinlan-test.workers.dev/health

# Fetch latest completed videos
curl "https://veo-feed.kinlan-test.workers.dev/api/videos?limit=5&status=completed"

# Trigger a dry-run of the Hacker News ingestion job (after logging in with -c cookies.txt)
curl -b cookies.txt -X POST https://veo-feed.kinlan-test.workers.dev/api/admin/cron/run \
  -H "Content-Type: application/json" \
  -d '{"job": "hackernews", "dryRun": true}'
```

## CLI Media Backfill Utility

To mirror completed MP4 and PNG objects from an external HTTP origin into the `veo-feed-media` R2 bucket (resumable via local temp state):

```bash
node scripts/backfill-r2.mjs --origin=https://your-media-origin.example --limit=100
# Or copy all remaining completed rows (supports --dry-run, --bucket=, --db=):
node scripts/backfill-r2.mjs --origin=https://your-media-origin.example --all
```

## Configuration

### Worker Secrets

Set via `npx wrangler secret put <NAME>`:

| Secret | Required | Purpose |
| --- | --- | --- |
| `ADMIN_PASSWORD` | Yes | Admin Studio password (compared via SHA-256 + `timingSafeEqual`) |
| `GEMINI_API_KEY` | Yes | Google Gemini & Veo API key |

### Environment Variables (`wrangler.jsonc` `vars`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `GEMINI_SUMMARY_MODEL` | `gemini-3.8-flash` | Gemini model used to summarize webpage Markdown |
| `VEO_MODEL` | `gemini-omni-1.2-flash` | Video generation model (Interactions API or `veo-*` model) |
| `OLD_MEDIA_ORIGIN` | *(unset)* | Optional fallback HTTP origin if a historical media key is absent from R2 |

## Local Development, Testing & Deployment

```bash
npm install

# Apply D1 schema locally
npm run db:migrate:local

# Local dev server (Vite + Cloudflare Workers)
npm run dev

# Verification
npm run typecheck    # TypeScript check
npm test             # Run Vitest unit & route tests
npm run cf-typegen   # Regenerate worker-configuration.d.ts
```

### Deployment

Ensure the `screenshot` and `markdownify` Workers are deployed in the same Cloudflare account for the Service Bindings, then:

```bash
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put GEMINI_API_KEY

npm run db:migrate:remote
npm run deploy
```
