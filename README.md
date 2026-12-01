# AI Ads Manager

Paste a store URL. An agent researches the brand and its products, then makes full-screen 9:16 image
ads (Instagram Stories, TikTok) from the store's real product photos, with the headline and button
drawn into the image. You confirm the brand kit, set up a campaign, then review each ad: edit the
text, regenerate with feedback, approve, and download the approved ones.

Production: https://ai-ads-manager-six.vercel.app

## How a run works

1. **Home** — paste a URL or click an example. `startBrand` normalizes it to the store root; a store
   that already exists opens its workspace.
2. **Research** (agent tool `researchStore`) — products from the public Shopify feed
   (`/products.json`, paged), or about 10 product pages read with Firecrawl when there is no feed;
   logo, colors and fonts from Firecrawl's branding format; voice, value proposition and audience
   from one LLM call over the homepage text. Warranties, gift cards and services are skipped.
3. **Brand kit card** (`confirmBrandKit`, the agent waits) — fix the logo, colors, fonts and voice,
   upload a logo or font, then "Looks right".
4. **Campaign card** (`confirmCampaign`, the agent waits) — 1–6 products, goal, an offer only if
   you type one, CTA, style, optional guide image (Loose / Balanced / Close), then "Generate 4 ads".
5. **Generation** (`generateAds`) — one structured LLM call writes 4 ads (angle, headline of at most
   6 words, CTA); then, in parallel per ad: product photo → image model
   (`google/gemini-3.1-flash-image`, 9:16) → scene saved → headline, logo and CTA drawn by our code
   (`renderVariant`: satori + sharp, in the brand's font) → PNG in Storage. Each tile fills in as its
   image lands.
6. **Review drawer** — the ad at phone size with Instagram / TikTok safe-zone overlays; edit text
   (redrawn over the stored scene, no new image); Regenerate with feedback (the agent calls
   `regenerateVariant`, which makes v2 linked to v1); Approve / Reject (one approved version per ad);
   "Download approved" gives a zip.

## Architecture

One Next.js 16 app (App Router) on Vercel, Supabase for Postgres and Storage, Vercel AI SDK 7 with AI
Gateway for models, Firecrawl for reading pages.

```
src/app                API layer: pages, route handlers, server actions (zod-validated)
src/server/agent       agent tools (thin wrappers) and the system prompt
src/server/services    brand · research · campaign · generation · review · chat
src/server/repositories  the only code that touches tables
src/server/clients     shopify · firecrawl · gateway · storage · http (guarded fetch)
src/server/render      renderVariant + fonts (bundled static Inter as the fallback)
src/lib                code shared by server and browser: zod schemas, view types, cache keys
src/components, src/hooks  browser UI; reads through TanStack Query, writes through server actions
```

- The API layer calls services only; services call repositories and clients. Every file in
  `src/server` imports `server-only`.
- `POST /api/chat` runs the agent with `streamText` inside `createUIMessageStream`, keeps running if
  the tab closes (`consumeStream`), and saves one `chat_messages` row per message, upserted by id.
  Generation sends a `data-variant` stream part per variant change; the board writes it into its
  query cache.
- Errors are typed (`src/lib/errors.ts`) and translated once: HTTP status in routes,
  `{ ok: false, message }` in actions, `{ ok: false, reason, retryable }` in agent tools.
- Database: 8 tables with RLS on and no policies (only the server, with the secret key, reads
  them); one approved variant per ad is enforced by a partial unique index and the
  `approve_variant` function. Schema: `supabase/migrations/`.
- Untrusted URLs (store, logos, product photos) are fetched with `guarded-fetch`, which blocks
  private and cloud-metadata addresses.

## Limits (whole app, no accounts)

| Limit | Value |
| --- | --- |
| New stores researched | 10 per hour |
| Image generations | 40 per hour and 150 per day, counted from `ad_variants` |
| Ads per run | 4 |
| Products per campaign | 1–6 |
| Uploads | 4 MB (PNG, JPG, WebP, SVG; fonts WOFF, WOFF2, TTF, OTF) |

All in `src/server/limits.ts`. One image costs about $0.04–0.11 through AI Gateway.

## Run it locally

Needs Node 26, Docker (for the local Supabase) and the Supabase CLI.

```bash
npm install
supabase start                      # local Postgres + Storage in Docker, migrations applied
cp .env.example .env.local          # then fill in the keys below
scripts/with-local-supabase.sh npm run dev
```

`.env.local` needs `AI_GATEWAY_API_KEY` and `FIRECRAWL_API_KEY`. `scripts/with-local-supabase.sh`
sets `SUPABASE_URL` and `SUPABASE_SECRET_KEY` from `supabase status`, so the app uses the local
database instead of the cloud one. `CRON_SECRET` is only needed for `GET /api/cron/keepalive`.

## Tests

| Command | What | Needs |
| --- | --- | --- |
| `npm run lint`, `npm run typecheck` | ESLint, `next typegen && tsc` | — |
| `npm test` | unit tests (Vitest): parsing, render layout, schemas, limits | — |
| `npm run test:integration:local` | services and repositories against the local Supabase, models faked | Docker |
| `npx playwright test` | end to end in Chromium against `next dev` on the local Supabase, real models (about $0.50 a run) | Docker, keys |

CI (GitHub Actions) runs lint, typecheck, unit tests, and the integration tests against a fresh
`supabase start`. The test case numbers in test names refer to the Technical Design's testing plan.

**The 5-store run** (`scripts/run-stores.ts`) drives the same services for several stores, with real
models, and writes one image strip per store. Results of the 12-01 run (Loopy, Allbirds, Death Wish
Coffee, Mejuri, Ridge, and Ruggable without a feed) are in [`docs/five-store-run/`](docs/five-store-run/):
4 ads and one regenerated version each, 36–45 s per store.

```bash
scripts/with-local-supabase.sh node --conditions=react-server --env-file=.env.local --import tsx \
  scripts/run-stores.ts <out-dir> loopycases.com allbirds.com
```

## Deploy

Vercel builds every push; the Supabase project's migrations are applied with
`supabase db push`. Vercel env vars: `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `AI_GATEWAY_API_KEY`,
`FIRECRAWL_API_KEY`, `CRON_SECRET`. `vercel.json` runs the keepalive cron daily so the free Supabase
project doesn't pause.

## Known limitations

- Image quality tuning hasn't been done yet (one style template). Seen in the 5-store run: the CTA
  button can sit over the bottom of the product; asking for a bigger product can push it into the
  headline area; a dark logo can lose contrast on a bright scene; brand fonts that aren't on Google
  Fonts fall back to Inter.
- Researching a store again updates products but doesn't remove ones that left the store.
- Generation runs inside the chat request (300 s limit on Vercel Hobby); a background job would be
  the next step for larger batches.
