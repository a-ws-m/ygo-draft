# Redesign plan — "DraftTable" (Warm Parchment & Terracotta)

**Status: PLAN ONLY.** This branch contains planning documents only; no code
changes, no implementation. The app is unchanged.

Source design: the Google Stitch export `stitch_yu_gi_oh_draft_room.zip`
(8 screens × desktop+mobile, plus a design-system doc).

## Locked decisions

1. **Scope** — re-skin the screens that exist today; the screens the app lacks
   (Popular Cubes, My Cubes / Draft History, standalone Deck Builder Analytics,
   standalone Custom Cube Creator) are a later phase, specified but not built here.
2. **Fidelity** — close look/feel (tokens, components, motion), **not** pixel-perfect;
   keep our layout where the app's data/behaviour differs from the mock.
3. **Dark mode** — kept, wired to the design system's light + dark token pairs via
   `data-theme`.
4. **daisyUI** — removed; its behaviours are ported from an audit-proposed list the
   owner approves before implementation (including the 3D card hover).
5. **Components** — derived from the screen HTML; the export's `components/*.html`
   sticker sheet is **not** included in the zip.

## Documents in this folder

- `DESIGN-SYSTEM.md` — the Stitch design system (folded verbatim). Source of truth for
  colour (light + dark), typography, spacing, shape, elevation, motion, and voice.
- `STYLING-AUDIT.md` — the current app's styling and the full daisyUI usage inventory.
- `DESIGN-SPEC.md` — the Tailwind `@theme` mapping, component recipes, the signature
  visual language, the 3D-hover design, per-screen notes, migration order, and risks.
- `PLAN.md` — this file: the summary, decisions, phasing, and open questions.

## Audit headline (current state)

- Global CSS is `src/app.css` (18 lines): `@import 'tailwindcss'`, the typography
  plugin, and the daisyUI plugin (`fantasy` default / `dracula` prefers-dark). No
  `@theme`, no `dark:` usage, no separate Tailwind config (Tailwind v4 is CSS-first via
  `@tailwindcss/vite`).
- **daisyUI footprint: 553 class tokens / 95 distinct names / 29 component families
  across 19 files.** Top families: `btn` 136, `card` 72, form controls 59, `badge` 57,
  `alert` 46, `loading` 32, `modal` 31, `join` 21. Five files hold ~65% of the tokens
  (`DraftForm`, `draft/+page`, `async-draft/+page`, `CardList`, `RarityDistribution`).
  **26 dead daisy-4 classes are free deletions.**
- Theme colours: 138 tokens, dominated by `bg-base-200` and `text-base-content[/60,/70]`.
- **No 3D card hover exists today** — only four shadow/ring hovers, one `hover:scale-105`,
  and Swiper's `effect: 'cards'`. The Stitch export contains no 3D hover either, so the
  effect is **designed from scratch** in plain Tailwind (v4.1 `perspective-*`,
  `transform-3d`, `rotate-x/y`).
- **19 `data-testid`s**; the Playwright suite selects on testids/text only (no
  CSS-class selectors), so a restyle is test-safe.
- Screens present: 5 of 8 (landing, lobby, in-draft card selection, cube creator
  [embedded in the form], async draft); sign-in is partial (anonymous only);
  deck-builder analytics exists only as widgets; **popular cubes and my cubes / draft
  history are absent**.

## Target

- Tailwind 4 `@theme` tokens for the full light + dark palette, with
  Fraunces / Commissioner / Azeret Mono typography; the signature "Card-Edge" language
  (2px `#1C1C19` ink borders, flat `4px 4px 0` / `2px 2px 0` offset shadows, zero blur),
  the 12 / 8 / 4 / pill radius set, and the 100ms depress motion (honouring
  `prefers-reduced-motion`).
- A **component-primitive layer replacing daisyUI**: Button, Card (incl. interactive and
  the 3D hover), Badge, Chip/Tag, Input/Select/FileInput, Tabs, Modal, Alert/Toast,
  Divider, Loading, Join/Group, Tooltip.
- **3D card hover** designed from scratch: a static `group-hover` tilt + ink-shadow lift,
  optionally pointer-tracked via CSS variables, gated behind `motion-safe:` and disabled
  for coarse pointers.

## Phasing

- **F0 — Freeze & baseline.** On this branch, capture baseline screenshots of every
  screen (light + dark) before touching CSS, so each later step can be diffed.
- **F1 — Tokens + fonts (additive).** Add `@theme` / custom properties and the webfonts
  while daisyUI is still in charge; expect **zero visual change**; verify.
- **F2 — Remove daisyUI + build primitives.** Rewrite `app.css`; build the component
  layer; **rewire `setContentColors()` off `--color-base-content`**; retire the
  fantasy/dracula themes; delete the 26 dead classes. This is the big break — do it
  screen-by-screen against the F0 baseline.
- **F3 — Re-skin screens.** landing → lobby → in-draft selection (winston / rochester /
  grid / pile selector) → results → async draft → create-draft / cube creator → auth.
- **F4 — Behaviours.** Reimplement the required daisyUI behaviours (modal, dropdown,
  tooltip, toast, drawer, join/group, collapse) plus the 3D hover.
- **F5 — New screens (later).** Popular Cubes, My Cubes / Draft History, standalone Deck
  Builder Analytics, standalone Custom Cube Creator.

## Known gotchas / risks

- **Radius scale collision** — Stitch's 8px DEFAULT does not exist in Tailwind v4's radius
  scale (which jumps 4 → 6 → 8? no: 4 → 8 is not a step) → define explicit radius tokens.
- **`setContentColor.svelte.ts`** reads `--color-base-content` / `--color-neutral-content`
  (daisyUI) and converts them for Chart.js; when daisyUI goes these vanish → charts lose
  their colours unless repointed to the new tokens.
- **ThemeChanger mounts only inside the authenticated navbar**, so anonymous users cannot
  toggle theme today; fix while re-skinning.
- **tippy sources tooltip content by class** (`card-details-content`, `tooltip-content`) —
  renaming those class names silently breaks tooltips.
- **Fonts** — decide self-hosted vs CDN (perf / privacy / CSP).
- **Test safety** — restyle against the `data-testid` contract; consider adding Playwright
  visual snapshots (baseline captured in F0).
- **CSS size** — watch bundle growth; removing daisyUI should shrink it.

## Open questions before implementation

1. The exact daisyUI behaviour/effect list to port (owner approves the audit-proposed list).
2. Fonts hosting (self-host vs Google Fonts CDN).
3. Whether to add visual-regression snapshots as part of the redesign.

## Implementation status

**F0–F4 complete** on the `redesign` branch — F0 diagnostic screenshot harness,
F1 design tokens + self-hosted fonts (additive), F2 component primitives, F3
screen-by-screen re-skin onto the primitives + daisyUI removal, F4 behaviours
(amber/green/link buttons, Modal focus-trap/transitions, Tabs/Switch/Skeleton/
Toast/Divider/Join, and the 3D card hover on the grid). The temporary
`src/routes/dev/ui` preview route has been removed.

**F5-1 … F5-7 complete** — the public cube library, its editor, search, friends
and presence all shipped. The decisions that landed (all owner-reviewed on
2026-12-11):

- **Publishing, upvoting and friends are verified-only** (`!isAnonymous &&
emailVerified`, `src/lib/server/cubes-guard.ts`). Anonymous guests keep drafting
  but cannot publish, upvote, favourite or add friends.
- **Launch counting** records one `cube_launches` row per **finished** draft
  (never on create), and only for a real multi-account draft: **≥ 2 distinct
  non-anonymous participants** and **< 3 counted launches per user per cube per
  day**. Live drafts count in the `DraftRoom` DO finish path, async drafts in the
  async pick completion path; both call `recordCubeLaunch`
  (`src/lib/server/cube-launches.ts`).
- **Duplicate warning is warn-and-allow** — an identical published public cube
  returns `409 { existingCube }`, the UI links to it and offers "publish anyway"
  (`allowDuplicate`), resolved over the earlier "warn vs hard-block" open
  decision. Backed by a `cards_hash` content hash.
- **Range filters shipped** via publish-time aggregates on `public_cubes`
  (`card_id_min/max`, `tcg_date_min/max`); a cube with any card lacking
  `tcg_date` stores `NULL` and is excluded from date-range filters.
- **Heartbeat is non-anonymous only** — the client pings `/api/presence` every
  60 s for signed-in non-anonymous users, and a friend is online within a 120 s
  window.
- **Sitemap is dynamic** (`/sitemap.xml`, `prerender = false`, DB-backed,
  edge-cached 1 h) because published cubes are not known at build time.
- **No `run_worker_first` is needed.** The `run_worker_first` vs asset-first
  conflict is resolved: `assets.not_found_handling` is `"404-page"` (not
  `single-page-application`), so SSR routes are not shadowed by the SPA fallback
  and the Worker serves `/cubes`, `/cubes/[id]` and `/sitemap.xml` without a
  `run_worker_first` allow-list.

### Deliberately not built (deferred)

- **Moderation UI** — better-auth's `admin()` role/ban fields and content-flag
  columns are not wired to any UI yet.
- **"My drafts" index** — an async draft is still reachable only by its URL (the
  "My cubes" UI shipped, but there is no list of your drafts).
- **Cube templates / saving an unpublished cube** — **not planned** (owner,
  2026-12-13): an unpublished cube is deliberately **not** stored anywhere.
  Building or uploading a cube only fills the draft form; only publishing
  persists it.
- **Notification emails beyond verification** — only account verification and
  email-change confirmation are sent.
- **The WAF rate-limit rule is live** (no longer deferred): 120 req / 10 s per
  IP + colo on `/api/cards`, 10 s block. The zone's plan only allows 10-second
  periods and mitigations, so it caps a crude flood rather than being a
  fine-grained limiter — see `TODO.md`.

## F6 — SEO: un-gate the landing page (shipped)

**Shipped:** the landing renders its public content with no auth/captcha (the
layout always renders children), Turnstile guards only the sign-in endpoints,
per-page `<title>`/description/canonical/OG are in place, private routes carry
`noindex`, and `robots.txt` + the dynamic `sitemap.xml` are live. The plan and
findings below are kept as the historical record.

**Problem:** the landing (`/`) renders `DraftForm`, which requires auth, so the first paint is the Turnstile sign-in prompt. That gates the public page behind a bot check — bad for SEO/crawlability — and puts a captcha between a visitor and the product.

**Plan:**

- Render the landing's public content (hero, cube preview, draft-method info) with **no auth and no captcha**. Trigger the Turnstile sign-in **only at the point of need** — when the visitor creates, joins, or starts a draft, or on any authenticated API call.
- Keep Turnstile guarding `POST /api/auth/sign-in/anonymous` and the room create/join/start endpoints; the _page_ is not gated.
- Give the landing **meaningful initial HTML** for crawlers (prerendered content, not an empty shell) and add `<title>` / meta description / Open Graph / `robots.txt` / `sitemap.xml`.

**Acceptance:** the landing's prerendered HTML contains the hero + key copy with no captcha; anonymous sign-in is requested only on an action; SEO meta + robots/sitemap present; existing e2e stays green.

### F6 findings (librarian consult, 2026-12-11)

Verified against the build output — the blockers, in order:

1. **Prerendered HTML has no `<title>` and no page content.** `+layout.svelte` gates `{@render children()}` on `!authStore.loading` (which starts `true`) → during prerender, children never render, so the page's `<svelte:head>` never executes. `index.html` is the spinner only. Nothing else matters until this is fixed.
2. **The SPA fallback overwrites `index.html`.** `assets.not_found_handling: "single-page-application"` makes the adapter regenerate `index.html` after prerender — it would clobber the real landing HTML even once F6 lands. Switch to `"404-page"`.
3. **Soft 404s**: every unknown URL currently returns `200` + landing HTML.
4. **Stale OG/meta** in `app.html` (`og:url`/`og:image` → the dead `a-ws-m.github.io/ygo-draft/`), no `canonical` anywhere, plus `keywords` (ignored).
5. **No `robots.txt` / `sitemap.xml`**; `/draft` and `/async-draft` are prerendered, 200 and indexable (need `noindex`).
6. **Two live hosts** (custom domain + `workers.dev`) with identical content, no canonical.
7. Zero internal `<a href>` links on the landing (header/footer only render when authenticated).

**Plan (lanes):** A foundation (always render children; un-gate the landing so auth is needed only for actions; `paths.origin`; per-page title/description/canonical/OG; `404-page`), B hygiene (`robots.txt` + sitemap; `noindex` on private routes; `X-Robots-Tag` on `/api/*`; `workers_dev: false` or a `_headers` rule; canonical), C CWV (`preconnect` to the image origin; above-fold `fetchpriority`; verify R2 cache headers), D content (public cube pages + draft-method guides as crawlable routes — post-F5; the real ranking lever).

## F7 — Accounts, social + public-cube community (owner requirements)

Extends the F5 library plan (oracle consult in flight):

- **Publishing requires a permanent, email-verified account** — anonymous users cannot publish; plus a **per-account cube quota**. This adds email auth + verification (better-auth email plugin) and an **email sender**; note **email is PII**, so the privacy policy and the deletion path must cover it (the app was previously anonymous-only).
- **Upvotes only** (no downvotes), one per user per cube.
- **Launch count per cube** ("rooms launched"), incremented when a draft actually starts from that cube.
- **`/cubes` sorting**: most upvotes / most used / most recent, **plus a time window** (e.g. "most popular last week") → requires timestamped **event rows** (upvotes, launches), not just counters.
- **Profile pictures**: pick a card from the DB, then choose a **circular crop region** (interactive pan/zoom); store `pfp_card_id` + crop params and render a circular CSS crop — **no extra image hosting**.
- **Display-name obscenity check** (the `obscenity` dep, as used in `~/dev/f1-trader`); apply to cube names/descriptions too.
- **Friends**: add/remove friends and see **which friends are online** — needs a presence mechanism beyond the per-draft Durable Object (e.g. a heartbeat table or a shared presence DO).

### F5/F7 decisions (owner, 2026-12-11)

- **Upvotes: verified accounts only** — an email-verified permanent account is required to upvote; anonymous sessions cannot.
- **Friends: verified accounts only** — a change from the oracle's default of "any signed-in"; the friend graph and the online heartbeat are gated on the same verified check.
- **"Uses / rooms launched" is counted when the draft FINISHES**, not when it starts or when the room is created — the `cube_launches` event is inserted on completion: the `DraftRoom` DO's finish path for live drafts (where it already writes `status='finished'`) and the async pick route's completion path for async drafts. Abandoned or stalled drafts don't count.
- Sort default: `upvotes` with a `30d` window (owner-tunable constants, whitelisted server-side).
- Publish gate: `!isAnonymous && emailVerified`, plus per-account quota (total published cap + daily publish rate).

### F5 scoring integrity (owner, 2026-12-11)

**Minimums (app-wide, enforced on draft creation):** `pool_size ≥ 24`, `drafted_deck_size ≥ 8`, `number_of_players ≥ 2` (non-async, already enforced), players ≤ 10 (existing).

**A finished draft counts toward a cube's "uses" only if:** it has **≥ 2 distinct accounts** among its participants (single-account self-play never counts); the cube's author may be one of them but counts at most once; and at most **3 counted launches per user per cube per day** (blunts repeat farming with a second account).

**Cost:** the Playwright/screens fixtures use 12-card 2-player micro-drafts → raise them to **≥ 24 cards / drafted deck ≥ 8** so the e2e suite still creates valid drafts.

### F5/F7 package verdicts (librarian consult, 2026-12-11)

| Feature                     | Pick                                                                        | Notes                                                                                                                                                                                         |
| --------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Permanent accounts          | better-auth `emailAndPassword` + `emailVerification` (built-in)             | transport = **Cloudflare `send_email` binding** (port f1-trader's `email.ts`); optional `emailOTP`/`magicLink` (pick one, not both)                                                           |
| Anon → permanent            | `anonymous({ onLinkAccount })`                                              | **the anon user row is DELETED after linking** — migrate `created_by`/`owner`/`participants`/votes/friends/avatar rows inside the callback, or set `disableDeleteAnonymousUser: true`         |
| Display name                | better-auth `username()` (unique handle)                                    | profanity via **`obscenity@0.4.6`** (f1-trader's `profanity.ts`)                                                                                                                              |
| Publish quota               | D1 counter row (`INSERT … ON CONFLICT … RETURNING`) for per-day             | bursts = **Rate Limiting binding** (period **only 10s/60s**, per-colo); IP abuse = WAF. better-auth's `rateLimit` is auth-endpoint-only and `storage:'memory'` is wrong on Workers            |
| Upvotes + windowed sort     | plain D1 SQL (event rows + `FILTER`/window aggregates)                      | no package; Drizzle has no window helper → raw `sql`; **verify `FILTER`/window support on local D1 first**                                                                                    |
| Avatar crop                 | **`svelte-easy-crop@5.0.1`** (`cropShape:'round'`, Svelte 5 native)         | store normalized `{x,y,zoom}`; render via CSS `background-size/position` on the R2 card image — no image hosting                                                                              |
| Friends                     | plain SQL (`friendships`, `CHECK(user_a < user_b)` + `UNIQUE`)              | presence = D1 `last_seen` heartbeat (cheapest) or a shared presence DO (hibernation tag pattern); **`partykit` is dead** (platform shut down 2026-10-23) → `partyserver@0.5.10` or our own DO |
| Moderation                  | better-auth `admin()` (`role`/`banned`/`banReason`/`banExpires`) for people | content = flag columns + the existing weekly cron                                                                                                                                             |
| Public cube pages + sitemap | official SvelteKit patterns                                                 | DB-backed pages are dynamic (`prerender = false`) → the **sitemap must also become dynamic** (`prerender = false`, query D1, `Cache-Control: max-age=3600`)                                   |

**Avoid:** `partykit`; `sveltekit-sitemap` (2023, SK-incompatible); `@better-auth/infra` `sendEmail` (hosted SaaS); better-auth `rateLimit` with `memory` storage; the Rate Limiting binding for per-day quotas; `bad-words` (ownership unclear); `cropperjs` wrappers.

**Resolved (F5-4):** `run_worker_first` stays **unset**. The librarian was right — with `assets.not_found_handling: "404-page"` (not `single-page-application`) the SPA fallback no longer shadows SSR routes, so the Worker serves `/cubes`, `/cubes/[id]` and `/sitemap.xml` without a `run_worker_first` allow-list.

**Ops prerequisites:** Email Sending needs the domain onboarded (Compute → Email Service → Email Sending → Onboard Domain) creating `cf-bounce` MX/SPF/DKIM + `_dmarc`; **any-recipient sending needs Workers Paid** (free = verified destinations only); new accounts start on a conservative daily quota (`E_DAILY_LIMIT_EXCEEDED`); `wrangler dev` writes mail to a temp file unless `remote: true`.

### F5-6 — Cube Builder / Editor UI (owner, 2026-12-11)

Requirements:

- **Create a cube by card search**: a search box with an **autocomplete dropdown** (`GET /api/cards/search`); clicking a result **adds** the card to the working cube. (The Stitch export's `custom_cube_creator` screen is the visual reference.)
- **Reuse the existing graphs/sidebars** (the `CardChart` analytics + `CardList`/rarity views already in the repo) to show the working cube's composition live.
- **Import button** — import cards from a **YDK or CSV** file, **additive** (never replaces the current list).
- **Import from the public library** — copy another public cube's card list into your own working cube (a fork).
- **Edit an existing cube from the cube list page** — a per-item Edit button (author-only) that opens the same builder; also reachable from the cube detail page.

Server implications (new work beyond F5-3):

- F5-3's `PATCH /api/cubes/[id]` only edits `name`/`description`/`visibility`. The builder needs an endpoint to **update the card list** (e.g. extend `PATCH` to accept `cards`, re-validated exactly like publish: ids exist in `cards`, indexes unique, within the pool cap; recompute `card_count`).
- `GET /api/cubes/[id]` must expose the `cards` blob so the builder and the detail-page analytics can render it (confirm).
- Forking a public cube needs no new endpoint if the detail returns `cards` (client-side prefill → publish as a new cube, subject to the verified gate + author quota).
- Publishing a fork/import still counts against the author quota.

UI notes: the builder is a **client-side working set** (search-add, import, remove) that publishes via `POST /api/cubes`; editing loads the existing blob into the same UI and saves via the card-list endpoint. Styling per the design system + `src/lib/ui` primitives.

### F5-7 — Public library: duplicates, favourites, search (owner, 2026-12-11)

**Duplicate prevention.** On publish (and on card-list update), if an **identical** cube already exists on the public library, do not silently create a second one: **warn the user and link to the existing cube**. Implementation: store a deterministic **content hash** of the card list (e.g. sha-256 over the sorted card ids + custom rarities) in a `cards_hash` column on `public_cubes` (indexed); on publish, look up a `published + public` cube with the same hash and return a warning payload carrying the existing cube's id/name so the UI can link to it. Open decision: warn-and-allow (with the link) vs hard-block — the owner asked for a warning, so default to warn + link with an explicit override.

**Favourites.** A `cube_favourites` table mirroring `cube_upvotes` (PK `(cube_id, user_id)`, toggle = insert/delete, index `(cube_id, created_at)`); `POST /api/cubes/[id]/favourite` toggle (session — recommend the same verified gate as upvotes); a favourite control on cube cards/detail; `GET /api/cubes?favourites=1` for the user's list. Default: favourites are **private** to the user (no public count) unless the owner wants one.

**Public search** on the `/cubes` page, by:

- **name** and **description** (LIKE; FTS5 only if the corpus grows);
- **cards** — one or more cards → cubes **containing** them;
- **archetype** (from the card data's `archetype` field).

Implementation note: the `cards` **JSON blob stays the source of truth** for a cube's contents, but searching _by card_ against a blob is an unindexed `LIKE` scan. The clean answer is a derived **`public_cube_cards(cube_id, card_id)`** (plus optional archetype) index table written from the blob at publish/update — it powers card/archetype search while the blob stays authoritative. Decide at build time; a blob `LIKE` is also fine at a few thousand cubes.

**Range filters (owner, added 2026-12-11).** The public search must also support:

- **card-number (card id) ranges** — cubes whose cards fall within a given id range;
- **card release-date ranges** — cubes containing cards released only between two dates (from the card data's `tcg_date`).

Implementation: compute per-cube aggregates at publish/update and store them on `public_cubes` — `card_id_min`, `card_id_max`, `tcg_date_min`, `tcg_date_max` — so range filters are indexed comparisons and never scan the blob. Cards with no `tcg_date` (OCG-only/unreleased) need an explicit, documented rule. The derived `public_cube_cards(cube_id, card_id)` table (if built) also answers membership; the blob stays the source of truth.

## F8 — Social sign-ins (GitHub, Discord; Google pending credentials) — implemented (owner, 2026-12-13)

**Owner ask:** add social sign-ins (Google, GitHub, Discord, …), noting that some
may need extra verification work ("expected DNS").

**Status: implemented.** `src/lib/server/auth.ts` wires `socialProviders` for
**GitHub** and **Discord** plus `accountLinking` for those two, and `LoginPrompt`
renders "Continue with GitHub / Discord" buttons. **Google is pending
credentials** — its `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` are empty, so the
provider is configured but not enabled; the buttons do not render for it. All six
credential keys are set per environment with `wrangler secret put` (see README),
and each provider console registers the callback URL
`https://ygo.moriarty-media.uk/api/auth/callback/<provider>` (plus its localhost
equivalent).

**Why it matters here:** social sign-in is the cheapest route to a _verified_
account, and every community action (publish, upvote, favourite, friends) is
gated on `!isAnonymous && emailVerified`. Today the only path to that gate is
email+password plus a verification round-trip — the main funnel drop.

### The work (better-auth)

`socialProviders: { google: { clientId, clientSecret }, github: { … }, discord: { … } }`
in `src/lib/server/auth.ts`, credentials via `wrangler secret put`, and the
client call `authClient.signIn.social({ provider })`. No extra runtime
dependencies — the social flow is fetch-based and Workers-safe.

The registered redirect URI is exactly
`https://ygo.moriarty-media.uk/api/auth/callback/<provider>` (plus the localhost
equivalent per environment); `baseURL` builds it, and our `svelteKitHandler`
drops auth requests on an origin mismatch — so **each environment needs its own
registered redirect URI and its own `BETTER_AUTH_URL`**.

- **`account.accountLinking`** — recommend
  `{ enabled: true, trustedProviders: ["google"], allowDifferentEmails: false }`.
  Only Google's `email_verified` is trustworthy; do **not** trust
  facebook/microsoft. `updateUserInfoOnLink` never changes `email`/`emailVerified`.
- **`requireEmailVerification`** is per-provider and opt-in — set it for
  `google`, **never** for discord/github/facebook (the official warning: a
  provider that always reports unverified would block every sign-in).
- **Turnstile deliberately does NOT cover the social flow.** The OAuth callback
  is a provider redirect, so no client token can ride it; gating only the
  initiation would require a fresh single-use token per click (breaking real
  sign-ins when it is stale) to stop bots that cannot complete the flow anyway
  (they would need a real provider account). The captcha plugin therefore stays
  scoped to the email/password endpoints (`/sign-in/anonymous`,
  `/sign-up/email`).
- **`emailVerified` per provider** — Google yes; GitHub usually; Discord when
  their email is verified; Microsoft no; Facebook no; Apple yes but only on the
  first authorization. This is what decides whether a social user passes our
  `!isAnonymous && emailVerified` gate. **Don't add per-provider branches to the
  gate** — map provider→`emailVerified` and leave the gate as it is.

### Owner-side requirements per provider (confirmed, 2026-12-13)

| Provider      | Console work                                                                                                                                                                                                                                                                                                                                                                         | DNS / domain verification?                                                                                                     | App review?                                                                                                                       | Effort |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- | ------ |
| **Discord**   | Developer-portal app + redirect URI                                                                                                                                                                                                                                                                                                                                                  | No                                                                                                                             | No                                                                                                                                | Low    |
| **GitHub**    | OAuth App + callback URL                                                                                                                                                                                                                                                                                                                                                             | No                                                                                                                             | No                                                                                                                                | Low    |
| **Google**    | Cloud project + OAuth consent screen; **Authorized domains require domain ownership verification in Google Search Console**, plus **brand verification** for a public app (an unverified app is capped at 100 accounts and shows an "unverified app" warning); privacy-policy URL + homepage are required fields. Redirect URI must match **exactly** (scheme, case, trailing slash) | **Yes**                                                                                                                        | No — only `openid email profile`, **all non-sensitive**, so no data-access review; "Testing" mode works meanwhile with test users | Medium |
| **Microsoft** | Entra app registration; **`emailVerified` is false by default** (Entra does not emit the claim) unless the optional `email`/`email_verified` claim is configured — so every Microsoft user hits our gate. Low audience value                                                                                                                                                         | No (publisher verification optional)                                                                                           | No                                                                                                                                | Low    |
| **Apple**     | Paid Apple Developer account (**$99/yr**) + App ID + **Services ID** + `.p8` key; a **client-secret JWT you must rotate every ≤6 months**; **no localhost at all** (`redirect_uri` must be https, no IP/localhost); the email claim arrives **only on the first authorization** (persist it immediately); 10-return-URL cap                                                          | No — the domain registration on the Services ID **is** the verification (`apple-developer-domain-association.txt` is obsolete) | —                                                                                                                                 | High   |
| **Facebook**  | App + App domains + privacy-policy URL + **data-deletion callback URL** + Live-mode switch; **better-auth cannot get a verified-email signal from Graph API** (`emailVerified` is false, so every Facebook user is blocked by our gate)                                                                                                                                              | No (its domain-verification tool is for content domains, not Login)                                                            | Yes (business/Live-mode review)                                                                                                   | High   |

So the intuition is right only for **Google**: it wants the _authorized domain_
verified — domain ownership verification in Search Console, plus brand
verification for a public app. **GitHub and Discord need nothing beyond a console
app and a redirect URI.** **Meta is the trap** — no DNS, but a data-deletion
callback URL + Live-mode switch and a Graph API that gives better-auth no
verified-email signal, so every Facebook user would be blocked by our gate.

**The one shared failure mode:** Discord and GitHub return **`email_not_found`**
when the provider has no email to give — a phone-only Discord account, or GitHub
with a private email or without the `email` scope. better-auth's
`mapProfileToUser` fallback is a `.invalid` placeholder email, explicitly
**non-deliverable**, so such a user could never recover by email. Handle it in
the UI (prompt for an email) rather than letting the sign-in fail silently.

### Open decisions (owner)

1. **Does a social sign-in satisfy the verified gate?** Now answerable per
   provider from the `emailVerified` table above — **Google yes, GitHub usually,
   Discord when their email is verified; Microsoft and Facebook no, Apple only on
   first authorization**. Mapping provider→`emailVerified` for the providers that
   actually vouch for the email is defensible, but it bypasses our own
   verification email, and a provider that returns no email (GitHub with a
   private email, Discord without the `email` scope) then cannot publish. Decide:
   trust the trusted providers, or require the email flow anyway.
2. **Account linking.** An anonymous user signing in with Google must go through
   `anonymous().onLinkAccount` — the anon row is deleted, so `drafts.created_by` /
   `cubes.owner` / `participants` must be migrated inside the callback (already
   done for the email flow). A permanent email/password user linking a provider
   needs `accountLinking` configured deliberately.
3. **Which providers to ship.** The recommended set was **Discord + Google** —
   the only two where both the setup effort and the `emailVerified` gate line up.
   **GitHub shipped as the free/low-effort one** (a console app + redirect URI, no
   verification), and **Google is pending credentials**. **Apple and Meta were
   skipped** (Apple's rotation/return-URL constraints and Meta's always-false
   `emailVerified` do not pay off).
4. **Privacy.** better-auth stores **OAuth access/refresh tokens in the `account`
   table unencrypted by default** (it documents an encryption hook), alongside
   the provider subject id, email, name and avatar. Google's **Limited Use**
   terms apply to the data it returns, and Meta requires a **public data-deletion
   callback URL**. Data collected while anonymous is merged into the account on
   link; permanent accounts already exist and the GDPR sweep covers them, but the
   privacy policy should name the providers.

**Estimated effort:** config + secrets + `LoginPrompt` buttons + the
`emailVerified`/linking decisions + tests ≈ **1 day for Discord + Google**;
GitHub shipped alongside as a near-copy of Discord, while the Google share stays
gated on domain verification.

## F9 — Review follow-ups (greenfield review, 2026-12-13)

A greenfield review of the community/auth/queue surface. For social sign-ins see
**F8** above.

### Fixed in this round (not "shipped" until the integration gate passes)

- **Email-as-display-name PII leak** — sign-up now generates a display name (the
  email is no longer the handle); README carries the backfill SQL.
- **`number_of_players >= 2`** enforced server-side for non-async drafts.
- **Async "unfinishable draft" gap** — card rows must cover every slice with
  contiguous indexes.
- **`start` status guard** — a draft cannot be started twice / from a wrong state.
- **Join race** — concurrent joins can no longer double-occupy a slot.
- **GDPR sweep** rewritten single-pass.
- **Presence conditional upsert.**
- **`/api/cubes` list cache header.**
- **Image-queue dead-letter path** (`worker/index.ts`) — see below.
- **Verbose cube-upload logs removed** (`src/lib/utils/cubeProcessor.ts`).
- **`preview_urls: false`** (`wrangler.jsonc`).

### Deferred / open decisions

- **`POST /api/account/delete` performs no re-auth** — a stolen session can
  delete the account outright.
- **better-auth rate limiting is per-isolate in-memory on Workers** — effectively
  per-isolate; password sign-in is not CAPTCHA'd.
- **`POST /api/friends` is unrate-limited** — a verified account can spam pending
  requests to enumerable display names.
- **Publish quota is check-then-insert, no transaction** — D1 has none;
  cosmetic overrun only.
- **`GET /api/drafts/:id` returns `participants`/`created_by` user ids publicly**
  — low exploitability, but ids are personal data; the client currently derives
  its own player index from `participants`, so removing it is not free.
- **DO cleanup alarm fires only on _finish_** — an abandoned mid-draft snapshot
  persists (KBs, effectively free); setting it at `start()` risks deleting a live
  draft, so treat it as a design decision, not a one-liner.
- **Derived `public_cube_cards(cube_id, card_id)` table** for card/archetype
  search — build it when that search becomes a primary nav path, not before.
- **Local dev D1 only: ~2,361 anonymous rows carry `Anonymous-<uuid>` names** —
  the migration had to make `user.name` unique. Harmless (anonymous accounts
  cannot publish, so the only exposure is a draft-room presence name) and
  irrelevant to production, where the de-duplication matched **0 rows** (2 users
  total); a one-off rename through the card-name generator would tidy the dev DB.

### Resolved by owner decision (2026-12-13)

- **Favourites are open to any signed-in session** (anonymous included) — a private
  bookmark shouldn't need email verification. Publishing, upvoting and friends stay
  verified-only, and `cube_favourites` is re-pointed in the `onLinkAccount`
  migration so anonymous favourites survive an upgrade.
- **The `handle` field is dropped.** Display names are unique now (card-derived
  PascalCase + a UNIQUE index), so a second unique identifier earned nothing: it
  meant two collision paths, two editor fields and two concepts for one idea.
  Friend-add and the cube author line move to the display name; the migration drops
  `user.handle` + its index and `public_cubes.author_handle`. Trade-off accepted:
  renaming your display name changes how people find you (existing friendships are
  by user id, so they are unaffected). Anonymous handle-squatting disappears with it.
- **The theme stays browser-local** — the preference lives in `localStorage`
  (`storedUseDark`) and is deliberately **not** stored on the account, so it does not
  follow a user across devices. The reported bug (the `.dark` class was applied only
  when the authenticated header mounted, so a refresh or a signed-out visitor
  rendered light while the switcher showed the OS preference) is fixed by
  `src/lib/utils/theme.ts` (one `resolveDarkMode` decision), `initDarkMode` applying
  it on load, and a pre-paint boot script in `app.html`; Chart.js colours follow it.

### UX list (open)

- **"My drafts" index** — an async draft is currently reachable only by its URL.
- ~~**"My cubes" view**~~ — **shipped** (owner, 2026-12-13): a Mine filter on
  `/cubes`, a "My cubes" button on the draft screen, and a "My cubes" tab on `/my`.
- **Pending-friend-request badge** in the nav.
- **Card-_name_ → cube search** — resolve names via `/api/cards/search`, feed the
  ids to `cards=`.
- ~~**Card-search dropdown: thumbnails + description (owner, 2026-12-13).**~~ —
  **shipped** (commit `5f79eff`, 2026-12-14): one shared `CardSearchDropdown`
  backs both surfaces — the builder combobox (thumbnails + a **side details
  panel**) and the avatar picker (thumbnails only). A panel rather than a
  tooltip because a combobox keeps focus on its input, so rows never receive
  focus and a hover/focus tooltip could not follow the arrow keys. Rows stay
  name-first and single-line. Original brief kept below for reference: The
  "Add a card from the database" combobox in `CubeBuilder` — and the same applies
  to the PFP card picker in `ProfileEditor` — should show a **thumbnail per row**
  and the card's **description on hover**, the way hovering a card already
  behaves. Explicitly **not** a description inline in each row: that is what makes
  flicking through a list by name hard. The owner's suggested alternative, worth
  preferring if it reads better, is a **split panel** — results list on one side,
  the focused card's description on the other behind a divider. Notes for whoever
  builds it: thumbnails need no new data (`cardImageUrl(id, true)`; the ids are
  already in the search response, and the images are already re-hosted); the
  description does, because `GET /api/cards/search` returns only
  `{ id, name, type }` — either widen that response (20 rows × ~180 B ≈ 3.6 KB) or
  fetch the focused card from the now edge-cached `/api/cards?ids=`.

---

## F10 — Discord bot (scoped, not started; branch `discord-bot`)

**Full plan: [`docs/discord-bot/PLAN.md`](../discord-bot/PLAN.md).** Scoped 2026-12-14 from an architecture review (oracle) and a Discord/Cloudflare platform briefing (librarian); both read-only, both folded into that document.

**Verdict:** a thin protocol adapter over what already exists — the room is the authoritative engine, identity is already Discord-keyed, images are already a CDN, and the cube library is already a valid draft source. It is **not** a second product, and it will **not** mimic the website UI: **Winston and Grid can be near-lossless in-channel** (their state is public — one message with images plus a few buttons), while **Rochester and async cannot** (simultaneous picks from private per-player packs in a public channel → a per-rotation message carrying an "Open your pack" ephemeral button, or link out to the web). Discord is the lobby; the web is the table.

**Hosting / repo split — decided: same Worker, same repo.** Workers isolate per request, so a bot crash cannot take the site down; and the genuine shared risks _shrink_ by staying together, because the bot calls the same extracted functions the web routes call, so a regression fails both paths in one gate rather than drifting across two codebases. Split only for a gateway/presence connection, accumulated per-guild config, or a second operator — and then it is a _second Worker in this repo_ behind an explicit named-export RPC surface, not a separate repo.

**Shape:** one interaction route (`/api/discord/interactions`; signature verification is native Web Crypto Ed25519, verified by Discord's own Cloudflare sample), one new table (`discord_bindings`: channel → draft), an `act` RPC extracted from the room's socket handler, `createDraft` extracted out of the API route, and an offline command-registration script. **No change to `worker/index.ts`, the draft engine or any UI.**

**MVP:** `/draft create|join|start|status|link` posting the web deep link — proves the identity bridge and the draft lifecycle with zero engine changes and no new dependencies, and stands alone as a discovery funnel even if in-Discord picking never lands.

**Server half:** AutoMod, Apply-to-Join and Onboarding are native; **log channels and join-to-create temporary voice are bot-only**, and a logging module needs a _gateway_ connection — a separate decision from this bot, and the same thing that would trigger the split above.

**Never:** the cube builder in Discord, card-detail tooltips, DM pack push, auto-provisioned accounts, a gateway/presence bot.
