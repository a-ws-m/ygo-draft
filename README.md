<div class="title-block" style="text-align: center;" align="center">

# YGO Draft

<p><img title="ygo draft logo" src="static/favicon.svg" height="200" ></p>

[![Discord](https://img.shields.io/badge/Discord-join%20the%20community-5865F2?logo=discord&logoColor=white)](https://discord.gg/atbNpQ4PVP)

</div>

A web application for creating and participating in custom Yu-Gi-Oh! card drafts with your friends. Upload your cube, configure your draft settings, and draft cards in real-time.

Built with SvelteKit 5 as a single-page app and deployed as a **single Cloudflare Worker** — the SPA, the data API, the per-draft realtime engine and the scheduled jobs all run in one Worker.

## Features

- **Custom Cubes**: Upload your Yu-Gi-Oh! cube in CSV format, or build one card-by-card with search
- **Multiple Draft Formats**: Support for Winston Draft and Rochester Draft
- **Pack Rarity Customisation**: Choose how many cards of each rarity are in a pack
- **Custom Card Rarities**: You choose how rare each card should be, or just use the Master Duel rarities.
- **Real-time Drafting**: Draft cards with friends with real-time updates
- **Card Visualisation**: View your drafted deck with card images and statistics
- **YDK Export**: Download your drafted deck in YDK format for use in simulators
- **Draft Statistics**: Analyse your draft with built-in charts and analytics
- **Public Cube Library**: Browse, search and draft cubes the community has shared, and publish your own
- **Accounts & Friends**: Draft anonymously; creating an account keeps your cubes, drafts and favourites. Publishing, upvoting and adding friends need a **verified email** — favouriting needs only a session.

## Architecture

Everything runs in one Cloudflare Worker (`worker/index.ts`), which fronts the SvelteKit build and owns the realtime and scheduled surfaces:

- **D1** (SQLite, via [Drizzle ORM](https://orm.drizzle.team/)) holds `cards`, `drafts`, `cubes` (a draft's card list), the better-auth tables (`user`/`session`/`account`/`verification`), the public-library tables (`public_cubes`, `cube_upvotes`, `cube_launches`, `cube_favourites`), the social tables (`friendships`, `presence`) and the `meta` key/value store. Schema in `src/lib/server/db/schema.ts`, migrations in `drizzle/`.
- **`DraftRoom` Durable Object**, one instance per draft (`getByName(draftId)`), is the authoritative engine for every live draft (winston / rochester / grid plus asynchronous). It holds presence, applies each action server-side (`worker/draft-engine.ts`) and broadcasts the full state after every change. It is reached only through the Worker, which verifies a short-lived signed WebSocket ticket (HMAC, `LIVE_TICKET_SECRET`) before forwarding the socket.
- **R2** bucket `ygo-draft-images` serves the card art as passthrough JPEGs (`cards/{id}` and `cards/{id}_small`) under the public custom domain `img.ygo.moriarty-media.uk`.
- **`CARD_IMAGES` Queue** carries the image deltas produced by the card-data refresh; the Worker's `queue` consumer re-hosts each new card's images into R2 (idempotent, per-message retries).
- **Email Sending** (`send_email` binding, `EMAIL`): transactional mail for account verification and email-change confirmation. `EMAIL_FROM` is a committed `var`; the sending domain must be onboarded (see [Deploy](#deploy)).
- **Cron Triggers** drive three scheduled jobs: a daily YGOProDeck card-data refresh, a weekly GDPR sweep of stale anonymous users, and a weekly draft-retention sweep (90 days).
- **better-auth** with the `anonymous` plugin (default drafting), `emailAndPassword` + `emailVerification` for permanent accounts, and **Cloudflare Turnstile** captcha on the anonymous sign-in and email sign-up endpoints.

## Prerequisites

- Node.js 26
- [pnpm](https://pnpm.io/) package manager
- [Wrangler](https://developers.cloudflare.com/workers/wrangler/) (installed as a dev dependency — use `pnpm exec wrangler`)
- A Cloudflare account with a D1 database, an R2 bucket, a Queue, Durable Objects and Email Sending enabled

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

`EMAIL_FROM` is **not** a secret: it is a committed `var` in `wrangler.jsonc` (the `from` address for outbound mail). In local dev the `send_email` binding writes mail to a temp file instead of sending it — verification links can be read from the log.

### 3. Build, migrate and run

```bash
pnpm build             # emits .svelte-kit/cloudflare, which `wrangler dev` serves
pnpm db:migrate:local  # apply the drizzle migrations to the local D1
pnpm preview           # wrangler dev on http://localhost:4173
```

`pnpm preview` runs the real Worker (D1, the `DraftRoom` Durable Object, R2, the queue and the `send_email` binding), so it serves the build output — run `pnpm build` again after front-end changes. It binds **localhost only** (`--port 4173`), so it is not reachable from the LAN. (`pnpm dev` is a plain Vite dev server; Cloudflare bindings are not available there.)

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

`src/routes/api/README.md` has the full seed/smoke test (creating and driving a draft, the public cube library, and friends).

### Card image scripts (optional)

The app reads card art from the public R2 domain, so without uploaded images it shows placeholders. Two standalone Node scripts (`scripts/README.md`) manage that data:

- `scripts/seed-images.mjs` — resumable, rate-limited download of card images into `data/card-images/`. Env: `OUT_DIR`, `RATE` (15 req/s), `CONCURRENCY` (4), `LIMIT`.
- `scripts/upload-images.mjs` — resumable bulk upload of those images to R2 via the S3-compatible API. Env: `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ENDPOINT`, `R2_BUCKET` (= `ygo-draft-images`), plus `OUT_DIR`, `CONCURRENCY`, `PREFIX`, `DRY_RUN`.

## Accounts & social

- **Anonymous by default.** A first visit mints an anonymous better-auth `user` row (`isAnonymous: true`) and a session, so anyone can draft immediately with no sign-up.
- **Permanent accounts** are email + password. A permanent account must **verify its email** before it can publish a cube, upvote, favourite or add friends; verification mail is sent through the `send_email` binding. A verified account can also set a unique display name (obscenity-checked) and a profile picture: pick a card and choose a circular crop (`pfp_card_id` + `pfp_crop`, rendered with CSS over the card image — no extra image hosting).
- **Social sign-in.** You can also sign in — and link an anonymous session — with **GitHub** or **Discord**. **Google** is wired the same way but stays disabled until its credentials are provided. The six keys are `GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET`, `DISCORD_CLIENT_ID`/`DISCORD_CLIENT_SECRET` and `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` (the Google pair is unused until supplied), read from the Worker env. Each provider console needs the callback URL `https://ygo.moriarty-media.uk/api/auth/callback/<provider>` (e.g. `…/callback/github`), or `http://localhost:4173/api/auth/callback/<provider>` for local dev. The provider shares your email (and display name and avatar) on link; the account keeps its own generated display name.
- **Anon → permanent migration.** Linking an anonymous session to a permanent account fires better-auth's `onLinkAccount` callback, which re-points the guest's `drafts.created_by`, `cubes.owner` and `drafts.participants` at the new user id _before_ better-auth deletes the anonymous row (`src/lib/server/auth.ts`).
- **Friends** (verified accounts only): send a request by display name, accept/decline, and see who is **online**. Presence is a lightweight heartbeat — non-anonymous signed-in clients `POST /api/presence` once a minute, and a friend counts as online when their `presence.last_seen_at` is within **120 s**. The GDPR sweep skips users that still hold a friendship or presence row.

## Public cube library

- **`/cubes`** browses cubes published to the public library. Sort by **upvotes**, **uses** or **recent**, each with a **7d / 30d / all** time window (default: upvotes, 30d). Search by **name/description**, by **cards** (cubes containing all of them), and by **archetype**, plus **card-id** and **card-release-date** ranges. Sort/window/search are client-side state, so the canonical `/cubes` URL stays clean.
- **`/cubes/[id]`** shows a cube's detail and full card list, with upvote, favourite and "draft this cube" controls.
- **Publishing.** Build or edit a cube with the editor on **`/`** (or the `/builder`), or from the browse cards, then publish it as `public` or `unlisted` (default `unlisted`). Publishing requires a verified account and is subject to a **per-account quota** (≤ 20 published, and ≤ 3 in any 24 h).
- **Duplicate warning.** Publishing (or saving a card list) that is byte-for-byte identical to an existing published public cube returns `409` with `existingCube`; the UI links to the existing cube and offers **"publish anyway"** (`allowDuplicate`).
- **Upvotes** are one per verified account per cube. **Favourites** are private to the account (no public count).
- **Uses** ("rooms launched") count a cube only on a **finished** draft, and only when it looks like a real multi-account draft: **≥ 2 distinct non-anonymous participants**, and at most **3 counted launches per user per cube per day**. Abandoned or single-account self-play drafts never count. Counting is analytics-only and never blocks the draft.

## Routes

| Route            | What it is                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------ |
| `/`              | Landing + cube creator/publisher: hero, draft-method info, the create-a-draft form, cube preview and publish panel |
| `/cubes`         | Public cube library browser (sort, search, range filters)                                                          |
| `/cubes/[id]`    | Public cube detail + card list                                                                                     |
| `/guides`        | Index of the four draft-method guides                                                                              |
| `/guides/[slug]` | One guide per method: `winston`, `rochester`, `grid`, `asynchronous`                                               |
| `/my`            | Account page: friends, requests and who's online                                                                   |
| `/draft`         | Live draft room                                                                                                    |
| `/async-draft`   | Asynchronous draft room                                                                                            |
| `/sitemap.xml`   | Dynamic, DB-backed sitemap (static routes + published cubes, edge-cached 1 h)                                      |
| `/robots.txt`    | Static robots file (disallows `/api/`, points at the sitemap)                                                      |

The landing, `/guides`, `/guides/*`, `/draft` and `/async-draft` are prerendered; `/cubes`, `/cubes/[id]`, `/my` and `/sitemap.xml` are server-rendered on request (`prerender = false`) so they can read D1. `/create` is retired and 308-redirects to `/`.

## Testing

```bash
pnpm check              # wrangler types + svelte-kit sync + svelte-check (expect 0 errors / 0 warnings)
pnpm lint               # Prettier check (covers .md) + ESLint
pnpm test               # Unit + one-build integration gate (async/realtime/Playwright/cubes)
pnpm test:unit          # Vitest — draft-engine rules, card classification, profanity, avatar crop math
pnpm test:integration   # One build, one Worker on 4173, all functional suites
pnpm test:e2e           # Playwright alone (builds with VITE_E2E=1, serves on port 4173)
pnpm test:screens       # Playwright visual/screenshot harness (playwright.screens.config.ts, port 4173)
pnpm test:realtime      # Node WebSocket e2e + engine rule checks (needs `pnpm build`; port 4175)
pnpm test:async         # Async-draft HTTP flow: solo, bundles/free, join races (needs `pnpm build`; port 4175)
pnpm test:cubes         # Node e2e for the public cube library (needs `pnpm build`; port 4177)
```

`pnpm test:e2e` runs `playwright test`; its config builds with `VITE_E2E=1` and starts `pnpm preview` on port 4173. The standalone realtime and async-draft scripts spawn their own `wrangler dev` on port 4175 and the cube-library script on port 4177; each clears its own port at startup, so they never collide with the Playwright server. `pnpm test:integration` builds once, type-checks, and runs every functional suite against a throwaway local D1 + R2 directory (`WRANGLER_PERSIST_TO`, `LOCAL_D1=1`, `E2E_EXTERNAL_SERVER=1`): async HTTP, live WebSocket/HTTP, Playwright, cube library, Discord interactions, and account linking. Migrations run with `--force`, so the gate never prompts.

**Tests never scrape YGOProDeck.** Every regularly-run test seeds its own `cards` rows locally (see `seedLocalDb` in `scripts/draft-realtime-e2e.mjs`) and uses only those ids — `/api/cards` reaches upstream only for ids that are _not_ already in the table, so an unseeded id in a test is a bug. Image fetches (`CARD_IMAGES`) are enqueued only by the daily cron, never by a test path.

## Deploy

Run these in order:

```bash
# 1. Build and migrate the remote D1.
pnpm build
pnpm db:migrate:remote

# 2. Set the production secrets (never in the repo).
pnpm exec wrangler secret put BETTER_AUTH_SECRET
pnpm exec wrangler secret put TURNSTILE_SECRET_KEY
pnpm exec wrangler secret put LIVE_TICKET_SECRET
# Social sign-in (GitHub and Discord), plus Google once its credentials exist:
pnpm exec wrangler secret put GITHUB_CLIENT_ID
pnpm exec wrangler secret put GITHUB_CLIENT_SECRET
pnpm exec wrangler secret put DISCORD_CLIENT_ID
pnpm exec wrangler secret put DISCORD_CLIENT_SECRET
pnpm exec wrangler secret put GOOGLE_CLIENT_ID      # unused until provided
pnpm exec wrangler secret put GOOGLE_CLIENT_SECRET  # unused until provided

# 3. Deploy the Worker. `pnpm deploy` runs unit + the integration gate, then a
# production build (without VITE_E2E test hooks) before uploading.
pnpm deploy
```

- **Turnstile sitekey.** Replace the committed test value in `wrangler.jsonc` → `vars.TURNSTILE_SITEKEY` with the real sitekey registered for the production origin.
- **`BETTER_AUTH_URL`.** `wrangler.jsonc` → `vars.BETTER_AUTH_URL` must equal the deployed origin **exactly** (`https://ygo.moriarty-media.uk`) — better-auth's SvelteKit handler drops every auth request on an origin mismatch.
- **Custom domains.** `ygo.moriarty-media.uk` for the Worker (`routes` in `wrangler.jsonc`, `custom_domain: true`) and `img.ygo.moriarty-media.uk` for the `ygo-draft-images` R2 bucket (attach with `wrangler r2 bucket domain add`). `workers_dev` is disabled so the `workers.dev` host is not indexed alongside the custom domain.
- **Email Sending.** Verification and email-change mail needs the sending domain onboarded: Compute → Email Service → Email Sending → **Onboard Domain**, which creates the `cf-bounce` MX/SPF/DKIM records plus `_dmarc`. Until then, mail does not flow. Any-recipient sending requires a paid Workers plan (the free plan can only send to verified destinations).
- **WAF rate-limit rule (live).** `/api/cards` is throttled at the zone: 120 requests / 10 s per `ip.src` + `cf.colo.id`, blocking for 10 s. The zone's plan only permits 10-second periods and mitigations, so the rule caps a crude flood rather than acting as a fine-grained limiter — the in-code bounds (bisection capped at 20 probes/request, 10 s fetch timeouts, 24 h negative-cache) are the primary protection against tripping YGOProDeck's shared-egress ban. See `TODO.md` for the ruleset ids and how to change it.

### Ops notes

- **Display names are never emails.** Sign-up assigns a unique, card-derived name server-side (`databaseHooks.user.create` in `src/lib/server/auth.ts` calls `generateUniqueDisplayName`); the user can rename it later in the profile editor. `name` is broadcast publicly (draft-room presence frames, the cube `author_name` snapshot), so it must never hold an address. If any `user` row ever has its `name` equal to its `email` (production has none — email sign-up isn't deployed yet), run this one-off, idempotent cleanup. `user.name` now has a UNIQUE index, so suffix each row with its unique `id` rather than a fixed string:

  ```sql
  UPDATE user SET name = 'Player-' || id WHERE name = email AND is_anonymous = 0;
  ```

## Repository skills

Agent skills are vendored and gitignored (`.agents/`). Restore them from `skills-lock.json`:

```bash
npx skills install
```

## GDPR

Users can delete their own data from the UI, which calls `/api/account/delete`; the app stores minimal PII. Permanent accounts add an email address, which is PII — the deletion path removes the account row and its cascade, and the privacy policy covers the email. A weekly Cron Trigger sweeps **anonymous** users that have been inactive for 30+ days and are not referenced by any draft, friendship or presence row, cascading to their sessions and accounts.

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
- [Cloudflare Workers](https://workers.cloudflare.com/) — single-Worker runtime; [Durable Objects](https://developers.cloudflare.com/durable-objects/), [D1](https://developers.cloudflare.com/d1/), [R2](https://developers.cloudflare.com/r2/) and [Email Sending](https://developers.cloudflare.com/) for realtime, data, card art and mail
- [better-auth](https://www.better-auth.com/) — anonymous, email/password and email-verification auth
- [Drizzle ORM](https://orm.drizzle.team/) — D1 schema and migrations
- [Tailwind CSS](https://tailwindcss.com/) — styling
- [Chart.js](https://www.chartjs.org) — data visualization
- [PapaParse](https://www.papaparse.com/) — CSV parsing
- [Fuzzy-search](https://github.com/wouterrutgers/fuzzy-search) — fuzzy searching for card names/descriptions
- [Feather icons](https://feathericons.com/) — beautiful, open source icons
- [Swiper](https://swiperjs.com/) — card carousel display
- [TippyJS](https://atomiks.github.io/tippyjs/) — fancy tooltips
- [svelte-easy-crop](https://github.com/ValentinH/svelte-easy-crop) — the circular avatar crop
- [obscenity](https://github.com/jo3-l/obscenity) — display-name / cube-name profanity check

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
