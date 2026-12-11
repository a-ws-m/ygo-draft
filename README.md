<div class="title-block" style="text-align: center;" align="center">

# YGO Draft

<p><img title="ygo draft logo" src="static/favicon.svg" height="200" ></p>

</div>

A web application for creating and participating in custom Yu-Gi-Oh! card drafts with your friends. Upload your cube, configure your draft settings, and draft cards in real-time.

Built with SvelteKit 5 as a single-page app and deployed as a **single Cloudflare Worker** — the SPA, the data API, the per-draft realtime engine and the scheduled jobs all run in one Worker.

## Features

- **Custom Cubes**: Upload your Yu-Gi-Oh! cube in CSV format
- **Multiple Draft Formats**: Support for Winston Draft and Rochester Draft
- **Pack Rarity Customisation**: Choose how many cards of each rarity are in a pack
- **Custom Card Rarities**: You choose how rare each card should be, or just use the Master Duel rarities.
- **Real-time Drafting**: Draft cards with friends with real-time updates
- **Card Visualisation**: View your drafted deck with card images and statistics
- **YDK Export**: Download your drafted deck in YDK format for use in simulators
- **Draft Statistics**: Analyse your draft with built-in charts and analytics

## Architecture

Everything runs in one Cloudflare Worker (`worker/index.ts`), which fronts the SvelteKit build and owns the realtime and scheduled surfaces:

- **D1** (SQLite, via [Drizzle ORM](https://orm.drizzle.team/)) holds `cards`, `drafts`, `cubes`, the better-auth tables (`user`/`session`/`account`/`verification`) and the `meta` key/value store. Schema in `src/lib/server/db/schema.ts`, migrations in `drizzle/`.
- **`DraftRoom` Durable Object**, one instance per draft (`getByName(draftId)`), is the authoritative engine for every live draft (winston / rochester / grid plus asynchronous). It holds presence, applies each action server-side (`worker/draft-engine.ts`) and broadcasts the full state after every change. It is reached only through the Worker, which verifies a short-lived signed WebSocket ticket (HMAC, `LIVE_TICKET_SECRET`) before forwarding the socket.
- **R2** bucket `ygo-draft-images` serves the card art as passthrough JPEGs (`cards/{id}` and `cards/{id}_small`) under the public custom domain `img.ygo.moriarty-media.uk`.
- **`CARD_IMAGES` Queue** carries the image deltas produced by the card-data refresh; the Worker's `queue` consumer re-hosts each new card's images into R2 (idempotent, per-message retries).
- **Cron Triggers** drive three scheduled jobs: a daily YGOProDeck card-data refresh, a weekly GDPR sweep of stale anonymous users, and a weekly draft-retention sweep (90 days).
- **better-auth** (anonymous plugin) with **Cloudflare Turnstile** captcha on the sign-in endpoint.

## Prerequisites

- Node.js 26
- [pnpm](https://pnpm.io/) package manager
- [Wrangler](https://developers.cloudflare.com/workers/wrangler/) (installed as a dev dependency — use `pnpm exec wrangler`)
- A Cloudflare account with a D1 database, an R2 bucket, a Queue and Durable Objects enabled

## Local development

### 1. Install dependencies

```bash
git clone https://github.com/a-ws-m/ygo-draft.git
cd ygo-draft
pnpm install
```

### 2. Configure `.dev.vars`

`wrangler dev` reads local secrets and overrides from a gitignored `.dev.vars` (the committed `wrangler.jsonc` only carries the public `vars`). Create it with these keys (values redacted — use locally generated ones except the Turnstile test keys):

| Name                     | Purpose                                               | Local value                  |
| ------------------------ | ----------------------------------------------------- | ---------------------------- |
| `BETTER_AUTH_SECRET`     | better-auth session/cookie signing secret             | any long random string       |
| `BETTER_AUTH_URL`        | Auth base URL — must match the request origin exactly | `http://localhost:4173`      |
| `TURNSTILE_SECRET_KEY`   | Turnstile server secret                               | the always-pass test secret  |
| `VITE_TURNSTILE_SITEKEY` | Turnstile widget sitekey sent to the browser          | the always-pass test sitekey |
| `LIVE_TICKET_SECRET`     | HMAC key signing the 60s WebSocket tickets            | any long random string       |

For local work use Cloudflare's Turnstile test keys — the always-pass test secret and the always-pass test sitekey — so the widget and the server both accept the dummy token.

### 3. Build, migrate and run

```bash
pnpm build             # emits .svelte-kit/cloudflare, which `wrangler dev` serves
pnpm db:migrate:local  # apply the drizzle migrations to the local D1
pnpm preview           # wrangler dev on http://localhost:4173
```

`pnpm preview` runs the real Worker (D1, the `DraftRoom` Durable Object, R2 and the queue), so it serves the build output — run `pnpm build` again after front-end changes. (`pnpm dev` is a plain Vite dev server; Cloudflare bindings are not available there.)

### 4. Seed a couple of cards

Cards live in D1 and are populated on demand: `/api/cards` fetches any missing ids from YGOProDeck and caches them. With `pnpm preview` running:

```bash
BASE=http://localhost:4173

# Anonymous session (Turnstile always-pass test token) — writes the session cookie.
curl -s -c /tmp/ygo.cookies -X POST "$BASE/api/auth/sign-in/anonymous" \
  -H 'content-type: application/json' -H 'x-captcha-response: XXXX.DUMMY.TOKEN.XXXX' -d '{}'

# Fetch and cache card ids (89631139 = Blue-Eyes White Dragon; comma-separate more).
curl -s "$BASE/api/cards?ids=89631139"
```

`src/routes/api/README.md` has the full seed/smoke test (creating and driving a draft).

### Card image scripts (optional)

The app reads card art from the public R2 domain, so without uploaded images it shows placeholders. Two standalone Node scripts (`scripts/README.md`) manage that data:

- `scripts/seed-images.mjs` — resumable, rate-limited download of card images into `data/card-images/`. Env: `OUT_DIR`, `RATE` (15 req/s), `CONCURRENCY` (4), `LIMIT`.
- `scripts/upload-images.mjs` — resumable bulk upload of those images to R2 via the S3-compatible API. Env: `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ENDPOINT`, `R2_BUCKET` (= `ygo-draft-images`), plus `OUT_DIR`, `CONCURRENCY`, `PREFIX`, `DRY_RUN`.

## Testing

```bash
pnpm check              # wrangler types + svelte-kit sync + svelte-check (expect 0 errors / 0 warnings)
pnpm lint               # Prettier check (covers .md) + ESLint
pnpm test:e2e           # Playwright (builds with VITE_E2E=1, serves on port 4173)
pnpm test:realtime      # Node WebSocket e2e + engine rule checks (needs `pnpm build`; port 4175)
node scripts/async-draft-e2e.mjs   # async-draft HTTP flow (needs `pnpm build`; port 4175)
```

`pnpm test:e2e` runs `playwright test`; its config builds with `VITE_E2E=1` and starts `pnpm preview` on port 4173. `pnpm test:realtime` and `scripts/async-draft-e2e.mjs` spawn their own `wrangler dev` on port 4175 (assuming `pnpm build` has run), so they never collide with the Playwright server.

## Deploy

```bash
pnpm build
pnpm db:migrate:remote

pnpm exec wrangler secret put BETTER_AUTH_SECRET
pnpm exec wrangler secret put TURNSTILE_SECRET_KEY
pnpm exec wrangler secret put LIVE_TICKET_SECRET

pnpm exec wrangler deploy
```

- Set the real Turnstile sitekey in `wrangler.jsonc` → `vars.TURNSTILE_SITEKEY` (the committed value is a test key).
- `wrangler.jsonc` → `vars.BETTER_AUTH_URL` must equal the deployed origin **exactly** (`https://ygo.moriarty-media.uk`) — better-auth's SvelteKit handler drops every auth request on an origin mismatch.
- Custom domains: `ygo.moriarty-media.uk` for the Worker (`routes` in `wrangler.jsonc`, `custom_domain: true`) and `img.ygo.moriarty-media.uk` for the `ygo-draft-images` R2 bucket (attach with `wrangler r2 bucket domain add`).

## Repository skills

Agent skills are vendored and gitignored (`.agents/`). Restore them from `skills-lock.json`:

```bash
npx skills install
```

## GDPR

Accounts are anonymous-only. Users can delete their own data from the UI, which calls `/api/account/delete`; the app stores minimal PII (an anonymous `user` row plus a session, no email/name from a provider). A weekly Cron Trigger sweeps anonymous users that have been inactive for 30+ days and are not referenced by any draft, cascading to their sessions and accounts.

## Usage

### Creating a Draft

1. Visit the home page
2. Upload your cube CSV file (you can create one at [YGOProdeck Cube Builder](https://ygoprodeck.com/cube/))
3. Configure your draft settings:
   - Select a draft method (Winston, Rochester or Grid)
   - Set the number of players
   - Configure additional settings based on the draft method
4. Start the draft and share the URL with other players

### Participating in a Draft

1. Open the shared draft URL
2. Wait for all players to join
3. The draft creator will start the draft when everyone is ready
4. Follow the on-screen instructions to draft cards based on the selected method

## Draft Methods

### Winston Draft

In Winston Draft, cards are arranged into piles. On your turn:

1. Look at the first pile
2. Choose to either take that pile or pass to the next pile
3. If you pass on all piles, you must take a card from the top of the pool deck
4. After your selection, add a card from the deck to each pile you passed

### Rochester Draft

In Rochester Draft:

1. Cards are laid out face up in "packs"
2. Players take turns selecting one card at a time from the available pack
3. The direction of picking reverses each round
4. When a pack is empty, a new one is opened

### Grid Draft

In Grid Draft:

1. Cards are arranged face up in a grid (Default is 3×3)
2. Players take turns to select a row/column of the grid, adding those cards to their drafted deck
3. Replenish rows/columns with new cards from the pool
4. Continue until each player has desired number of cards

### Asynchronous Draft

In Asynchronous Draft:

1. Players draft independently at their own pace without needing to coordinate schedules
2. Each player opens their own packs and selects cards
3. Once a card is drafted by a player, it's no longer available to others (unless you enable `Allow overlap in player packs`)
4. Players can join and make picks whenever they have time
5. Draft continues until all players have completed their selections

## Technologies

- [Svelte](https://svelte.dev/) 5 and [SvelteKit](https://svelte.dev/docs/kit) — frontend framework
- [Cloudflare Workers](https://workers.cloudflare.com/) — single-Worker runtime; [Durable Objects](https://developers.cloudflare.com/durable-objects/), [D1](https://developers.cloudflare.com/d1/) and [R2](https://developers.cloudflare.com/r2/) for realtime, data and card art
- [better-auth](https://www.better-auth.com/) — anonymous authentication
- [Drizzle ORM](https://orm.drizzle.team/) — D1 schema and migrations
- [Tailwind CSS](https://tailwindcss.com/) and [daisyUI](https://daisyui.com/) — styling
- [Chart.js](https://www.chartjs.org) — data visualization
- [PapaParse](https://www.papaparse.com/) — CSV parsing
- [Fuzzy-search](https://github.com/wouterrutgers/fuzzy-search) — fuzzy searching for card names/descriptions
- [Feather icons](https://feathericons.com/) — beautiful, open source icons
- [Swiper](https://swiperjs.com/) — card carousel display
- [TippyJS](https://atomiks.github.io/tippyjs/) — fancy tooltips

## Contributing

We welcome contributions to YGO Draft!

For bug reports and feature requests, please [open an issue](https://github.com/a-ws-m/ygo-draft/issues) on GitHub.

## License

This project is licensed under the AGPLv3 License — see the LICENSE file for details.

## Acknowledgments

- [YGOProdeck](https://ygoprodeck.com/) for their card database and cube builder
- Skully and Retrorage for the default cubes.
- All contributors and players who have helped test and improve this application

---

Created by [a-ws-m](https://github.com/a-ws-m)
