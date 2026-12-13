# Discord bot — plan (F10)

**Status:** scoped, **not started**. Branch `discord-bot`. Single hobby operator, free/non-commercial.

**Sources:** an architecture review of this repo (oracle) and a Discord-platform briefing (librarian), both read-only, both 2026-12-14. Platform facts are quoted from Discord's and Cloudflare's own docs; third-party numbers are labelled as such — see §11.

---

## 1. Verdict

**Worth doing, because the expensive parts already exist.** The draft engine is a sealed authoritative unit behind a Durable Object; identity is already a Discord-keyed table; card images are already a public CDN; and the public cube library is already a valid draft source. The bot is a **protocol adapter** — one interaction route, one small table, one RPC on the existing room, one registration script — not a second product.

**The premise to disabuse, up front:** "this will closely mimic the website UI/UX." Two of the four draft methods can be near-lossless in Discord; two cannot, because their state is _private per player_ and a Discord channel is public. The honest shape is **Discord as the lobby, the web as the table** for those. §6 explains which is which. A faithful-but-clunky mimic would be a worse product than the hybrid.

---

## 2. Hosting and repo split — decided

**Same Worker, same repo** (a SvelteKit route). Reasoning, in order of weight:

1. **The blast-radius argument for splitting is mostly imaginary.** Workers isolate per request, so a bot crash cannot take the site down.
2. **The genuine shared risks shrink when they stay together.** The real hazards are a buggy action mutating room state and bad D1 writes — and the bot would call the _same extracted functions_ the web routes call, so a regression fails both paths in the same integration gate rather than drifting apart across two codebases.
3. **Deploy coupling is cheap here**: one owner, one `wrangler deploy`, and a bot increment is a few hundred lines.
4. **Secret isolation buys nothing for a single deployer** — there is no tenant boundary to enforce.
5. **A separate repo's only payoff is organisational**, while its cost is permanent: duplicated schema and types, drift from `draft-engine.ts`/`schema.ts`, and a second deployment story for a free hobby app.
6. This repo's working rules (one shared tree, one integration gate) already assume a single repo.

**Split trigger — only these:**

- the bot grows a **gateway/presence** connection (a 24/7 WebSocket is a genuinely different runtime shape and wants its own DO anyway), or
- per-guild configuration/admin accumulates, or
- someone else ends up operating the bot.

**If that happens:** a **second Worker in this same repo** (its own entry + wrangler config), talking to the main Worker through an **explicit named-export RPC surface** (`resolveDiscord`, `createDraft`, `act`, `status`) — _not_ a cross-script DO binding, which keeps the room owned by exactly one script and gives the bot a narrow contract. (Whether cross-script bindings work for SQLite-backed DOs is unverified; the RPC route sidesteps it.)

---

## 3. Architecture

| Piece                  | Detail                                                                                                                                                                                                                                                                                                                                         |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Interaction route      | `src/routes/api/discord/interactions/+server.ts`, POST, `prerender = false`. **No change to `worker/index.ts`** — its `fetch` already forwards non-socket traffic to the SvelteKit worker, which reaches D1 and the room through `cloudflare:workers`, exactly as the existing draft routes do.                                                |
| Signature verification | Headers `X-Signature-Ed25519` + `X-Signature-Timestamp`, verifying `timestamp + rawBody`; respond **401** on failure. Discord deliberately probes endpoints with invalid signatures and **removes your interactions URL if you accept them**.                                                                                                  |
| PING                   | answer `type: 1` PONG.                                                                                                                                                                                                                                                                                                                         |
| Ack discipline         | initial response within **3 seconds** (tokens then live 15 minutes). Anything slower than a D1/API round trip — notably creating a cube-sized draft — uses `DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE` and then edits the original response.                                                                                                        |
| New table              | `discord_bindings (channel_id PK, guild_id, draft_id FK→drafts ON DELETE CASCADE, created_by FK→user ON DELETE SET NULL)`. That is the _only_ new state: which channel holds which draft. Everything else is stateless — pick buttons carry the card id in `custom_id` (1–100 chars, which Discord documents as intended for exactly this).    |
| Room RPC               | `act(draftId, userId, action)` on `DraftRoom`, **extracted** from the existing `webSocketMessage` action branch so the socket path and the bot path share one implementation of "apply, persist, broadcast".                                                                                                                                   |
| Draft creation         | **Extract** `createDraft` out of `POST /api/drafts` so the bot calls the same server function — including the async pack-slice invariants and the pool-size minimums.                                                                                                                                                                          |
| Start                  | a shared start function with an optional **roster override**. The web start reads the roster from live presence; Discord joiners have no socket, but `DraftRoom.start` itself reads `participants` from D1 — so a Discord start writes `participants`/`status='active'` and calls the room directly. Reuse the exact `waiting`→`active` guard. |
| Commands               | registered **offline** by a script against `PUT /applications/{id}/commands` with the bot token (`DISCORD_CLIENT_ID` is the application id). No gateway, no intents, no presence.                                                                                                                                                              |
| Secrets                | `DISCORD_BOT_TOKEN`, `DISCORD_PUBLIC_KEY` via `wrangler secret put` (mirroring the existing secret pattern), plus `.dev.vars` locally.                                                                                                                                                                                                         |

**Reused completely untouched:** `draft-engine.ts` (the rules), DO hibernation/storage/alarm, launch analytics, R2 images (embeds and galleries hotlink `img.ygo.moriarty-media.uk`), better-auth's Discord OAuth, the public cube library (`GET /api/cubes/[id]` returns cards in exactly the shape `POST /api/drafts` accepts), and the GDPR/retention sweeps.

**Not copied from the sample app.** Discord's Cloudflare sample (`discord/cloudflare-sample-app`) is a reference for the _verification pattern_, not code to vendor: it is interactions-only and completely stateless, registers commands offline, and demonstrates neither deferred responses nor components nor rate-limit handling — all of which we need.

### Cost and Cloudflare plan coverage

The bot adds **no new primitive**: it reuses the Worker, D1, the Durable Objects, R2 and the existing cron triggers. Nothing new to pay for, nothing new to schedule.

- An interaction costs a signature verify (sub-millisecond), a JSON parse, a D1 lookup, occasionally a room RPC, and one Discord REST call — roughly **5–20 ms CPU and 2–4 subrequests**, against a Paid-plan default of 30 s CPU (5 min max) and 10,000 subrequests. Comfortable by orders of magnitude.
- Limits that matter: 128 MB per isolate, **6 simultaneous outbound connections**, 64 MiB bundle, 1 s startup, 128 env vars (we add two secrets). The Free plan's 10 ms CPU would be tight for anything extra; the paid plan already in use has enormous headroom.
- **No cron and no queue** are added — existing triggers and the image queue are untouched, and the per-channel binding table is tiny.
- What _would_ strain a plan, and is therefore deliberately not built: per-interaction image compositing in the Worker (WASM rasterising against a 128 MB isolate, billed in CPU-ms on every pick) — hotlink galleries instead; fetching tens of card images inside one invocation (subrequests — the Discord client fetches gallery URLs itself); and holding many outbound connections open while waiting for headers (so batch Discord calls).
- **Scaling:** 10 guilds and 100 guilds look the same, because there is no gateway. The bot is stateless per interaction.

---

## 4. Identity — no `/link` command, no new table

better-auth's `account` row already stores `provider_id = 'discord'` and `account_id = <Discord snowflake>` for anyone who has signed in with Discord, and better-auth itself exposes `findAccountOwnerByKey({ providerId, accountId })`. So:

- **Linking is: sign in with Discord on the website once.** Nothing else is needed — the existing anonymous→permanent link then migrates their web drafts, cubes and participants (`onLinkAccount`).
- An unmapped snowflake gets an ephemeral reply pointing at the sign-in URL. **Do not auto-provision accounts** from interactions: that creates anonymous rows which the GDPR sweep must then reason about, plus a mapping to maintain.
- A reverse lookup (snowflake ← user id) lets the bot `@mention` the next player rather than showing generated card-derived names.

**Privacy:** for a Discord-linked user the snowflake is _already stored_, so the MVP adds **no new personal data** beyond guild and channel ids — one line in the privacy policy. Deletion and retention already cascade (`account` rows cascade with the user; the binding cascades with its draft). Discord's Developer Policy is satisfied: purpose limitation, no profiling of identities or relationships, no selling or brokering, no scraping, no AI-training on message content — and §12 explicitly permits clearly-labelled fan/parody apps, which is exactly our "unofficial, not affiliated with Konami" framing.

---

## 5. What Discord can actually render

### Commands

Slash, message-context and user-context commands. Option types include sub-commands and string/integer/boolean/user/channel/role/mentionable/number/attachment. Limits: **25 options per command**, 25 choices, 25 autocomplete results, 8000 characters per command.

### Components (two systems; v2 is current)

Sending the `IS_COMPONENTS_V2` flag switches on the current system: `content` and embeds stop working, and the message allows **40 total components** (top-level and container limits were removed). v2 adds Section, Text Display, **Thumbnail**, **Media Gallery**, Separator and Container. Legacy (content + embeds + 5 action rows) is _not_ deprecated.

Caps that decide our card UI:

| Limit                  | Value                                           | Consequence                                                          |
| ---------------------- | ----------------------------------------------- | -------------------------------------------------------------------- |
| Buttons per action row | **5**                                           | Row/Col buttons for a 3×3 grid fit in 2 rows                         |
| Button `custom_id`     | 1–100 chars                                     | **A card id fits** — this is how picks are encoded                   |
| String select options  | **25, text only**                               | Can't be the primary picker for large packs                          |
| **Media Gallery**      | **1–10 items, `url` "supports arbitrary urls"** | **Card art hotlinks directly — no upload, no server-side rendering** |
| Text Display total     | 4000 chars/message                              | Plenty for labels                                                    |
| Modals                 | 1–5 components, **no images**                   | Modals are forms, not card browsers                                  |
| Ephemeral flag         | on the interaction response/follow-up           | Per-user visibility — but see §6                                     |

### So can it show a grid of cards?

**Yes for display:** ~4 galleries (≈40 images) plus a couple of action rows fits the 40-component budget, and the images are external URLs. **Picking is the constrained part:** a select caps at 25 _text_ options, so picks are buttons carrying card ids (`custom_id`) or pagination. A genuinely interactive grid would need a Discord **Activity** — a much heavier investment, and not proposed.

### Image rendering in the Worker — don't

Compositing card images server-side would mean WASM rasterising against a 128 MB isolate, burning billable CPU per pick. **Hotlink instead.** (If a single composite image per pack is ever wanted, pre-render it in the existing cron path, not per interaction.)

---

## 6. The interaction ceiling, method by method

The web app is push-based with private overlays: state changes appear unbidden, and each client renders its own view of a shared broadcast. Discord is **pull + REST**: nothing changes on a screen unless the user acts or the bot posts/edits (which costs rate limit), and a channel message is public. Ephemerals exist but are **responses** — they can only attach to that user's own interaction; Discord offers no way to _push_ a private message into a channel for one person.

**Cannot be mirrored:** live push (every visual change is a REST call); private overlays on a shared screen (the structural limit); hover/zoom card detail; art-grid browsing of a finished deck; and the **cube builder** — never; the bot should consume the public library instead.

| Method        | Fit                                         | Shape                                                                                                                                                                                                                                                                                                                                    |
| ------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Winston**   | **Excellent**                               | Turn-based and _public by design_ (piles are broadcast to everyone). One message: 3 pile images + "Take pile" / "Decline" buttons. Post a new message mentioning the next player.                                                                                                                                                        |
| **Grid**      | **Excellent**                               | Turn-based, fully public 3×3. Nine cell images + Row/Col buttons — exactly Discord's shape.                                                                                                                                                                                                                                              |
| **Rochester** | **Awkward**                                 | _Simultaneous_ picks from _private_ per-player packs. Per rotation: a message that mentions the players and carries a per-player **"Open your pack"** button → pressing it returns an ephemeral with _their_ pack → they pick. One tap, private model preserved; the cost is that a rotation can't proceed until each player has pulled. |
| **Async**     | Best _structural_ fit, weakest _visual_ fit | No realtime coordination at all — it is already a claim-a-row API. Lobby + link out initially; a per-player "your pack" flow is a plausible later increment.                                                                                                                                                                             |

**Never:** the cube builder in Discord; card-detail tooltips; DM-based pack push (delivery failures, spam, no audit trail); auto-provisioned accounts; a gateway/presence bot.

---

## 7. Phases

**MVP — "Discord is the lobby, the web is the table."** `/draft create|join|start|status|link` posting the web deep link (the same `/draft?id=…` / `/async-draft?id=…` URLs the site already uses). Proves the two genuinely risky parts — the identity bridge and the lifecycle — with **zero engine, DO or UI changes and zero new dependencies**, and it stands alone as a discovery funnel even if in-Discord picking never lands.

- route + signature verification + PING (with a local self-check, §9)
- `discord_bindings` + migration
- the `createDraft` extraction
- the command-registration script
- `/draft create|join|start|status|link`

**Increment 1 — Winston and Grid picking in-channel.** The `act` RPC on the room; per-turn messages with images and buttons; mention the next player. Free bonus: web spectators in the same room see Discord picks live through the existing broadcast.

**Increment 2 —** a results message with deck lists and a link; the Rochester rotation flow (message + "Open your pack"); the async per-player flow.

**Never (see §6).**

---

## 8. The Discord server

**Native — no bot needed:** AutoMod (keyword/spam/mention-spam/member-profile rules, with per-guild caps), **Apply-to-Join** (screen members with an application form), **Onboarding** (new members pick roles/channels by answering a few questions), rules-acceptance (partially), welcome/wave (partially, via Onboarding), boosting, scheduled events (100 max), anti-raid (partially).

**Bot territory — no native feature exists:** a **log channel** (message edits/deletes, joins, role changes — the audit-log API exists but there is no feed), and **join-to-create temporary voice channels**.

**Already in place (owner, 2026-12-14): the server exists and runs YAGPDB** — the fully-free, MIT-licensed bot. That covers the moderation side this plan was worried about: message/join/mod-action **logging**, automod, warnings and mutes, reaction-role gating (the "agree to the rules before posting" pattern) and custom commands, with no paywalled core. Discord's own **Apply-to-Join** and **Onboarding** handle the member-gate and role-picking steps natively alongside it.

**This answers §2's split question in the comfortable direction.** An interactions-only bot receives no gateway events, so a logging module could never be ours — but logging is not ours to build: it belongs to YAGPDB (or, if it ever fell short, to another third-party bot). **The gateway need does not arise, so the split trigger is not met** — the draft bot stays a pure interactions bot in the same Worker.

**The one remaining gap is join-to-create temporary voice channels**: no native Discord feature, and not something YAGPDB provides. A dedicated bot (e.g. TempVoice, ~€4/mo) is the cheap answer if it's wanted; building it ourselves would require a gateway connection and therefore the §2 split, which isn't worth it for a nicety.

**Common bots** (third-party numbers): Carl-bot — generous free tier, good reputation; Wick — strong anti-raid; Dyno — mainstream; **YAGPDB — fully free and self-hostable (MIT)**, the zero-third-party-trust option, though self-hosting is a long-running process so that half would _not_ live on Cloudflare; TempVoice (~€4/mo) for temporary voice. **Avoid MEE6** — enormous but paywalled to the point of a 2.6★ rating.

Keep the app's name/description clearly "unofficial" (Developer Policy §12 permits labelled fan apps; §10 makes us responsible for what the bot enables).

---

## 9. Verification

- **Local self-check without Discord**: interactions are signed POSTs, so a script can generate a keypair, sign a payload, and drive the whole dispatch offline — the same pattern as `seed-images.mjs --selfcheck`. This is the primary test path for the route and the command handling.
- **Signature rejection**: assert a bad signature yields 401 (Discord probes for exactly this), and that PING yields PONG.
- **Identity**: extend the existing e2e style (`scripts/account-link-e2e.mjs`) — a Discord-linked user resolves to their account; an unmapped snowflake gets the ephemeral, not an account.
- **The `act` RPC**: extend `scripts/draft-realtime-e2e.mjs` so a bot-shaped action converges identically to a socket action (this is the safety net for sharing one implementation).
- **Gate**: everything above folds into the existing single integration gate; the bot adds no cron and no queue.

---

## 10. Risks

| Risk                                | Note                                                                                                                                                                                                                                                   |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Ed25519 verification in Workers     | **Resolved** — native Web Crypto, no WASM, no npm crypto (Discord's own Cloudflare sample verifies this way; Cloudflare documents Ed25519 support).                                                                                                    |
| Discord's endpoint probe            | Must 401 invalid signatures or the interactions URL is removed. Cover it with a test (§9).                                                                                                                                                             |
| The 3s ack deadline                 | Draft creation for a large cube must defer and follow up, never answer inline.                                                                                                                                                                         |
| Rate limits                         | **Discord no longer publishes per-route numbers.** Parse `X-RateLimit-Bucket` rather than hardcoding; treat any "N messages per second" figure as design guidance. Interaction acks/callbacks/edits are _not_ bound to the bot's global request limit. |
| Invalid-request ban                 | 10,000 in 10 minutes of 401/403/429 responses — a bad deploy could trip it. Fail closed and loudly.                                                                                                                                                    |
| `hooks.server.ts` session lookup    | Runs `getSession` per interaction (no cookie) — one wasted D1 read per interaction; acceptable, but worth knowing.                                                                                                                                     |
| The preserved Winston decline quirk | Deliberately faithful in the engine, and will be equally visible to Discord users. Expect a bug report.                                                                                                                                                |
| Privacy                             | One policy line for guild/channel ids; no new personal data otherwise.                                                                                                                                                                                 |

---

## 11. Unverified / to confirm

- Whether better-auth stores the Discord snowflake **verbatim** in `account.account_id` — high confidence (its own `findAccountOwnerByKey` lookup is keyed that way); confirm with one query before building on it.
- **Cross-script DO bindings** for SQLite-backed DOs — only relevant if the split path in §2 is ever taken; the RPC route avoids the question.
- Discord's widely-cited **"max 10 attachments per message"** is not stated in the docs the briefing could reach.
- Components v2 changelog dates, all bot sizes/prices (third-party), and **Media Gallery external-URL behaviour in practice** (unfurling, proxying, throttling) were not tested.
- "No native temporary-voice feature" is an argument from absence — safe framing is "no documented native feature".
- The exact live draft URL shape (`/draft?id=…` vs a path) — verify when implementing.

---

## 12. Open decisions (owner)

1. **Whether to build it at all** — the MVP is deliberately small, and the scoping says the _in-Discord picking_ is where the product question actually is.
2. ~~**Which server bots** to add (§8), and whether logging is wanted at all~~ — **resolved (owner, 2026-12-14): the server runs YAGPDB**, which covers logging/automod/roles; the gateway concern is therefore moot and no split is triggered (see §8).
3. **The app's name and description** — keep it plainly unofficial (§8).
4. **Whether to record this plan in `docs/redesign/PLAN.md` as F10** — done as a pointer entry alongside this document.

---

## 13. Identity, creation and joining — decided (owner, 2026-12-14)

**Sign-in: site-first, with a friendly prompt.** A member signs in with Discord on the website once; the bot resolves them from better-auth's existing Discord-keyed `account` row. No new machinery and nothing to keep in sync — and an anonymous web drafter who links **keeps their drafts**, because the existing link migrates `created_by`, `participants` and favourites onto the new account. An unlinked Discord user gets an **ephemeral "Sign in with Discord" button** deep-linking to the site, then retries, so nobody is ever refused without being told why.

_Rejected:_ a **bot-side OAuth** flow (a second auth path to build, secure and keep in step with the site's, for a few seconds of convenience) and **auto-provisioning accounts from interactions** (it would manufacture user rows the GDPR sweep then has to reason about).

Worth knowing: a Discord sign-in carries the provider's **verified-email flag**, so a member with a verified Discord email reaches the app already verified — no verification step before publishing.

**Who may create: anyone in the guild with a linked account.** This mirrors the site exactly — any session may create, and the existing rules all still apply (100 drafts per day, the pool-size minimums, ≥2 players for non-async, ≥8 drafted deck size). _Considered and not chosen:_ creator-only creation (safer in a busy channel, but adds policy the website does not have) and role-gated creation (right for a large or semi-public server — revisit if the guild opens up). DMs are refused either way: the bot is guild-scoped.

**How others join: a Join button, with `/draft join` as the fallback.** The channel is bound to one draft (`discord_bindings`) and the draft message carries a **Join** button, with the command for anyone who prefers typing. Component interactions carry the invoker, so identity resolution is identical either way; the cost is one message edit per join to keep the seat count current. _Rejected:_ invites-by-mention (mirrors the web share link, but introduces a private-draft mode nobody asked for) and a link-out-only flow (least Discord-native — retained only as the documented fallback for Rochester and async, where in-channel picking cannot work).

**Every existing seat rule carries over unchanged:** the **creator alone** may start (the start route is creator-only server-side), live drafts are capacity-capped by distinct users while `waiting`, async drafts accept joins until full and then flip `active`, and once active **any signed-in user may watch read-only** — the engine's participant check remains the write guard.

**The one mechanical difference to remember:** live seats are derived from **connected WebSocket presence**, which Discord joiners do not have — so starting a Discord-created live draft passes an explicit **roster override** (§3).
