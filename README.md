# Flickity (Veo Feed) — Cloudflare Workers Edition

Vertical TikTok-style AI video feed that converts webpages and top Hacker News stories into short vertical videos using Cloudflare Browser Rendering services, Gemini summarization, and Google Veo generation.

## Staging & Endpoints

- **Staging Worker URL:** `https://veo-feed.kinlan-test.workers.dev`
- **Main UI:** `/` (vertical scroll-snap feed, search, filters, Story Overview drawer, Remix flow)
- **Processing Queue:** `/processing`
- **Admin Studio:** `/admin` (timing-safe `HttpOnly; SameSite=Lax; Secure` cookie session auth)
- **Health Check:** `GET /health`

## Architecture & Bindings

- **Runtime:** Hono (`hono@^4.8.3`) + React 19 + Vite (`@cloudflare/vite-plugin`) + Workers Static Assets
- **D1 Database (`DB` -> `veo-feed-db`):** Migrated `tiktok_videos_1` (`1,203` rows), `app_config` (`1` row), and `cron_runs` observability table with indexes on `(url)`, `(status, created_at DESC)`, and `(parent_id)`.
- **R2 Bucket (`MEDIA_BUCKET` -> `veo-feed-media`):** Stores generated MP4s (`videos/<id>.mp4`) and PNG screenshots (`screenshots/<id>.png`) served with HTTP `Range` (`206 Partial Content` / `Accept-Ranges: bytes`) and `Cache-Control: public, max-age=31536000, immutable`.
- **Cloudflare Service Bindings:**
  - `SCREENSHOT` -> `screenshot` (`ScreenshotService` entrypoint)
  - `MARKDOWNIFY` -> `markdownify`
- **Models (`wrangler.jsonc` `vars`):**
  - `GEMINI_SUMMARY_MODEL`: `gemini-3.8-flash` (verified active on `/v1beta/models`)
  - `VEO_MODEL`: `gemini-omni-1.2-flash` (async video generation via Gemini Interactions API `/v1beta/interactions`; preserves `ai.models.generateVideos` fallback when a `veo-*` model is configured)

## Secrets

Set via `wrangler secret put` (never commit plaintext values):

- `ADMIN_PASSWORD` — Admin Studio login password (compared via SHA-256 + `timingSafeEqual`)
- `GEMINI_API_KEY` — Google Gemini / Veo API key

Optional non-secret var:

- `OLD_MEDIA_ORIGIN` — Optional fallback origin URL for un-migrated historical media rows not yet copied into R2 (returns clean `404` when unset).

## Commands

```bash
npm run dev              # Local Vite + Cloudflare Workers dev server
npm run typecheck        # TypeScript check
npm test                 # Vitest unit & route tests
npm run build            # Production Vite + Worker build
npm run deploy           # Build and deploy to Cloudflare Workers
npm run cf-typegen       # Regenerate worker-configuration.d.ts from wrangler.jsonc
npm run db:migrate:remote # Apply D1 schema migrations to veo-feed-db
```

## Backfilling Historical Media (`scripts/backfill-r2.mjs`)

The 25 most recent completed videos and their 25 screenshots were backfilled into `veo-feed-media` during migration. To backfill older completed videos before Val Town legacy shutdown (Jan 10, 2027), run the resumable script:

```bash
node scripts/backfill-r2.mjs --origin=https://flickity.val.run --limit=100
# Or copy all remaining completed videos:
node scripts/backfill-r2.mjs --origin=https://flickity.val.run --all
```

## Cutover Checklist (Staging -> Production)

**CRITICAL:** Staging `wrangler.jsonc` sets `"triggers": { "crons": [] }` so Cloudflare never runs duplicate Gemini/Veo generation jobs while Val Town's intervals are active.

Follow these steps in exact order at cutover:

1. **Backfill any desired remaining media** using `scripts/backfill-r2.mjs`.
2. **Disable all 3 active Val Town crons** on `paulkinlan/veo-feed`:
   - `video-processing-cron.ts` (1 minute)
   - `cleanup-cron.ts` (1 hour)
   - `hackernews-cron.ts` (2 days)
3. **Enable Cloudflare Cron Triggers** in `wrangler.jsonc`:
   ```jsonc
   "triggers": {
     "crons": ["* * * * *", "0 * * * *", "0 21 */2 * *"]
   }
   ```
4. **Deploy updated Worker:** `npm run deploy`.
5. **Verify `/api/admin/cron/runs`** in Admin Studio (`/admin`) to confirm Cloudflare `scheduled()` executions succeed.
6. **Configure `flickity.val.run` redirect / custom domain** to point traffic to the Cloudflare Worker.
