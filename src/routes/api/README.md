# `/api` endpoints

Worker-side data API. Reads are public; writes require
a better-auth session (`event.locals.user`) and enforce authorization in server code
(D1 has no RLS/triggers/CHECKs).

| Method | Path                      | Auth         | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------ | ------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/api/cards?ids=1,2,3`    | public       | Populate+cache: returns rows, fetches missing ids from YGOProDeck and inserts them. Max 500 ids (`413` beyond); response is edge-cached (`public, max-age=360, stale-while-revalidate=60`); unknown ids are negative-cached for 24h so misses aren't re-fetched.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| POST   | `/api/drafts`             | session      | Body `{ draft, cubes }`. Enforces daily-per-user limit (100), `draft_method` ∈ {winston,rochester,grid,asynchronous}, `pool_size` 24..15000, `number_of_players` ≤ 10 (≥ 2 unless asynchronous), `pack_size` 1..15000 and `number_of_piles` 1..15000 (grid drafts: 2..5), `drafted_deck_size` 8..15000 (optional), `cubes ≤ pool_size`, unique cube indexes, and every `card_id` exists. Below the app-wide minimums (`pool_size ≥ 24`, `drafted_deck_size ≥ 8`) is `400`. Async drafts must be pack-slice consistent: `pool_size ≥ number_of_players × pack_size × ceil(drafted_deck_size / picks_per_pack)` and `picks_per_pack ≤ pack_size`, else `400`; cube indexes must be a contiguous 0-based range and `cubes.length` must be at least that same required count (a short payload leaves later slices empty), else `400`. Card-id checks and cube inserts are grouped into `db.batch` round-trips (each inner statement still ≤100 bound params). Optional `draft.source_cube_id` is validated to exist and be `published` (the launch is recorded on finish, not here). Optional `draft.show_all_decks` (boolean, default `false`) is persisted as-is — it controls whether the results screen shows every participant's deck. Optional `draft.name` is the draft label: trimmed, capped at 60 chars, a non-string is `400`, empty/absent stores `NULL`. Sets `created_by` from the session. A 1-player async draft is created `active` (its roster is already full). Returns `{ id }`. |
| GET    | `/api/drafts?mine=1`      | session      | The caller's own drafts, **newest first**, `LIMIT 50`. Each row is `{ id, name, status, draft_method, created_at, finished_at, source_cube_id, source_cube_name, participant_count, participants }`, where `participants` is `[{ id, name }]` — the JSON id array resolved against `user` (≤10 ids per draft, chunked `IN`) — and `source_cube_name` comes from `public_cubes` when `source_cube_id` is set. `finished_at` is unix seconds or `null` while running. `401` without a session; the `mine=1` query is required (`400` otherwise).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| GET    | `/api/drafts/:id`         | public       | Returns `{ draft, cubes }`. The draft DTO carries `show_all_decks`, `name` and `source_cube_id`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| POST   | `/api/drafts/:id/start`   | creator only | Participants come from the `DraftRoom` DO **presence** (no body). Sets `status='active'`, `participants`, `connected_users`, then pokes the DO to start. Live drafts only (async drafts `409`); the resolved roster cannot exceed `number_of_players` (`409`). Only from `status='waiting'` (`409` otherwise). 403 for non-creators.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| POST   | `/api/drafts/:id/join`    | session      | Async drafts only; atomically appends caller to `participants`; flips to `active` when full. `409` if the seat was taken concurrently.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| POST   | `/api/drafts/:id/pick`    | session      | Body `{ index }`. Async pick: atomically claims an unpicked cube (one winner, others `409`). An index outside the caller's participant slice is `403`. A pick outside the caller's current pack, or after the target deck is reached, is `409`. Allowed while the draft is `waiting` or `active`; it finishes only once the roster is full and every participant has their deck.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| GET    | `/api/drafts/:id/connect` | session      | Mints a 60s WebSocket ticket. Async drafts are `400` (they do not use the DO). Any signed-in user may take a seat while `status='waiting'`; once active/finished, any signed-in user may connect read-only (a spectator).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| POST   | `/api/account/delete`     | session      | Unchanged GDPR self-serve deletion.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

## Public cube library (F5-3 / F5-7, server half)

Publishing and upvoting require a **verified** account
(`!isAnonymous && emailVerified`, via `canPublish`); favouriting requires only a
**session** — a favourite is a private bookmark, so an anonymous session may save
one too. Counts are never stored:
upvotes and launches are derived from the event rows (`cube_upvotes`,
`cube_launches`), so every count is windowable. Favourites are **private** (no
public count). Each cube stores a content hash (`cards_hash`) plus range
aggregates (`card_id_min/max`, `tcg_date_min/max`) written at publish/update.

| Method | Path                       | Auth        | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------ | -------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/api/cubes`               | verified    | Body `{ name, description?, visibility?, cards, allowDuplicate? }`. `cards` is the draft cube shape (`{ card_id, index, custom_rarity? }`); `name` 1..80, `description` ≤ 2000, both obscenity-checked; `visibility` ∈ {public, unlisted} (default `unlisted`); every `card_id` must exist; unique indexes; ≤ 15000 cards. Persists `cards_hash` + the range aggregates (below). **Duplicate:** an identical `published + public` cube → `409 { error, existingCube: { id, name } }` unless `allowDuplicate: true`. **Name:** a non-`removed` cube already holds `name` → `409 { error }` (see below); checked **after** the content duplicate. **Quota:** ≥ 20 published by the author → `429`; ≥ 3 published in the last 24 h → `429`. Snapshots `author_name`. Returns `{ id }` (`201`). |
| GET    | `/api/cubes`               | public      | Query `sort` ∈ {upvotes, uses, recent} (default `upvotes`), `window` ∈ {all, 7d, 30d} (default `30d`), `mine`, `favourites`, and the search params (below). Lists only `status='published' AND visibility='public'`, `is_featured DESC` then the sort, `LIMIT 200`. Counts are windowed correlated sub-selects (cutoff `unixepoch() - 604800` / `- 2592000`; `all` = plain `count(*)`). `mine=1` (session) returns the caller's own cubes incl. unlisted/removed; `favourites=1` (session) returns the caller's favourited cubes. Returns `{ cubes }`.                                                                                                                                                                                                                                      |
| GET    | `/api/cubes/:id`           | public      | Cube detail + **all-time** counts + the `cards` blob + `has_upvoted` / `has_favourited` (when a session exists). Unlisted cubes stay reachable by link; soft-deleted (`removed`) → `404`. Returns `{ cube }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| PATCH  | `/api/cubes/:id`           | author only | Body `{ name?, description?, visibility?, cards?, allowDuplicate? }`; obscenity re-checked. `cards` replaces the list — re-validated, re-hashed, aggregates recomputed, and the duplicate check re-run **excluding this cube** (`409 { error, existingCube }` unless `allowDuplicate`). A `name` held by another non-`removed` cube → `409 { error }` (checked after the content duplicate).                                                                                                                                                                                                                                                                                                                                                                                                |
| DELETE | `/api/cubes/:id`           | author only | **Soft delete** → `status='removed'`. Returns `{ ok: true }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| POST   | `/api/cubes/:id/upvote`    | verified    | Toggle: inserts or deletes the `(cube_id, user_id)` PK row. Returns `{ upvoted, count }` (count = all-time).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| POST   | `/api/cubes/:id/favourite` | session     | Toggle: inserts or deletes the `(cube_id, user_id)` PK row in `cube_favourites`. Any signed-in session may toggle (anonymous included). Returns `{ favourited }` (no count — favourites are private).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

**Content hash & duplicate detection.** `cards_hash` is a sha-256 hex digest of
the canonical card list: one `"<card_id>:<custom_rarity ?? ''>"` line per entry,
**sorted** and newline-joined — so order and `index` don't matter, but the
multiset of cards + custom rarities does. On publish (and card-list update) an
identical `published + public` cube is looked up by hash; the response is a
**warn-and-allow** `409 { error, existingCube: { id, name } }` so the UI can link
to the existing cube, overridable with `allowDuplicate: true`.

**Name uniqueness.** Cube `name`s are unique across the whole library (`public`
and `unlisted` share one namespace), like user display names. A partial unique
index — `CREATE UNIQUE INDEX public_cubes_name_unique ON public_cubes (name)
WHERE status <> 'removed'` — backs it, and a pre-check in the routes turns a
clash into `409 { error: 'That cube name is already taken' }` (no `existingCube`,
so the UI shows a plain error rather than the "identical cube / publish anyway"
warning). Because the index excludes `status = 'removed'`, soft-deleting a cube
**frees its name** (there is no restore UI to reclaim it otherwise). The content
duplicate is checked **before** the name, so a verbatim republish still gets the
identifying `existingCube`. The check-then-write is not atomic on D1, so the
insert/update also catches a `UNIQUE` violation and maps it to the same `409`.

**Search (`GET /api/cubes`).** All params optional and validated server-side:
`q` (case-insensitive `LIKE` over name + description; term clamped to 40 bytes
for D1's 50-byte LIKE limit), `cards` (1..50 comma-separated card ids → cubes
containing **all** of them), `archetype` (≤100 chars → cubes with a card whose
`api_data.archetype` matches). Card/archetype search runs over the `cards` JSON
blob with SQLite JSON1 (`json_each` + a join to `cards.api_data`) rather than a
derived `public_cube_cards` table: the corpus is a few thousand cubes, and this
keeps the blob the single source of truth with no write-path to maintain.

**Range filters.** `card_id_min` / `card_id_max` and `tcg_date_min` /
`tcg_date_max` (`YYYY-MM-DD`) match cubes whose cards **all** fall in the range,
using the publish-time aggregates `card_id_min/max` and `tcg_date_min/max`
(indexed comparisons, never a blob scan). `tcg_date_*` come from
`api_data.misc_info[0].tcg_date`. **No-`tcg_date` rule:** a cube with **any**
card lacking `tcg_date` (OCG-only/unreleased) stores `NULL` for both date
aggregates and is therefore **excluded** from date-range filters — its full range
can't be proven. Rows published before these columns existed also have `NULL`
aggregates and are excluded from range filters until re-published/edited.

**Launch counting.** A finished draft launched from a cube (`drafts.source_cube_id`)
records **one** `cube_launches` row — in the `DraftRoom` DO's finish path (live) and the
async pick route's completion path — only when it looks like a real multi-account draft:
≥ 2 distinct non-anonymous accounts among the participants, and < 3 counted launches by
the draft creator for that cube in the last 24 h. The guard lives in
`src/lib/server/cube-launches.ts`; it is analytics only (never fails the draft) and the
launch is **not** written by `POST /api/drafts`. `POST /api/drafts` accepts an optional
`source_cube_id` (validated: exists + `status='published'`).

## Friends + presence (F5-5, server half)

Friends and the friend graph require a **verified** account (`!isAnonymous &&
emailVerified`, via `requireVerified`). The presence **heartbeat** is
session-gated server-side; the client pings it ~once a minute for signed-in
**non-anonymous** users only — an anonymous session has no friends, so its
heartbeat would be a D1 write for nothing.

| Method | Path                       | Auth     | Notes                                                                                                                                                                                                                                                              |
| ------ | -------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| POST   | `/api/presence`            | session  | Heartbeat, no body. One idempotent upsert of `(user_id, unixepoch())` into `presence` (`ON CONFLICT (user_id) DO UPDATE`). Returns `{ ok: true }`.                                                                                                                 |
| GET    | `/api/friends`             | verified | Returns `{ friends, incoming, outgoing }`. `friends` = accepted edges in either direction, each `{ id, name, online }` where `online` = `presence.last_seen_at` within **120 s**. `incoming`/`outgoing` = pending requests, each `{ id, name }` (the other party). |
| POST   | `/api/friends`             | verified | Body `{ name }` → creates a `pending` row (requester = caller). `400` for a missing name or yourself; `404` for an unknown name; `409` if a pair already exists in **either** direction. Returns `{ ok: true }` (`201`).                                           |
| POST   | `/api/friends/:id/respond` | verified | `:id` = the **requester's user id**. Body `{ accept }`. Addressee-only. `accept: true` → `status='accepted'`; `false` deletes the row. `404` if no pending request matches the caller. Returns `{ ok: true, accepted }`.                                           |

`friendships` is a directed pair, `UNIQUE (requester_id, addressee_id)`, status
`'pending'` until accepted; `presence` is one row per user (PK `user_id`). Both
FKs cascade on account delete, and the anonymous GDPR sweep skips users that
still hold either row.

### Realtime draft room (`/api/drafts/:id/socket?ticket=…`)

Handled by the `DraftRoom` Durable Object, one instance per draft id. The DO is the
single source of truth: the server-side engine (`worker/draft-engine.ts`) applies
`pick`/`decline`/`grid-select`, persists the snapshot, and broadcasts the **full**
state after every change. Clients render from `state`; `event` messages are
informational. Illegal actions get `{ type: 'error' }` on that socket only and
leave the state untouched. Full message shapes live at the top of
`worker/draft-room.ts`.

Errors use a consistent shape: `{ "error": "message" }` with 400/401/403/404/409/429/500.

The typed client for these lives in `src/lib/api/` (`createDraft`, `getDraft`,
`startDraft`, `joinDraft`, `pickCard`, `getCards`).

## Seed / smoke-test (local)

`/api/cards` is itself the card seeder — no manual inserts needed. With
`wrangler dev` running on `http://localhost:4173`:

```sh
BASE=http://localhost:4173

# 1. Anonymous session (Turnstile always-pass test token) → writes the session cookie.
curl -s -c /tmp/ygo.cookies -X POST "$BASE/api/auth/sign-in/anonymous" \
  -H 'content-type: application/json' -H 'x-captcha-response: XXXX.DUMMY.TOKEN.XXXX' -d '{}'

# 2. Populate cards from YGOProDeck (Blue-Eyes White Dragon has id 89631139).
curl -s "$BASE/api/cards?ids=89631139"

# 3. Create a draft (24 cards — the app-wide minimum; creator = session #1).
BODY=$(node -e 'const cubes=Array.from({length:24},(_,i)=>({card_id:89631139,index:i}));const draft={draft_method:"asynchronous",pool_size:24,number_of_players:2,pack_size:1,drafted_deck_size:8,picks_per_pack:1};process.stdout.write(JSON.stringify({draft,cubes}))')
DRAFT=$(curl -s -b /tmp/ygo.cookies -X POST "$BASE/api/drafts" -H 'content-type: application/json' -d "$BODY")
ID=$(printf '%s' "$DRAFT" | sed -E 's/.*"id":"([^"]+)".*/\1/')

# 4. A second anonymous session joins while the draft is still waiting (join is async-only,
#    and only allowed while status='waiting'). It fills the last seat → status flips active.
curl -s -c /tmp/ygo2.cookies -X POST "$BASE/api/auth/sign-in/anonymous" \
  -H 'content-type: application/json' -H 'x-captcha-response: XXXX.DUMMY.TOKEN.XXXX' -d '{}'
curl -s -b /tmp/ygo2.cookies -X POST "$BASE/api/drafts/$ID/join"

curl -s "$BASE/api/drafts/$ID"                                        # get it back
# u2 owns indexes 8..15 (slice = pack_size × ceil(deck/picks) = 8), so pick an in-slice index.
curl -s -b /tmp/ygo2.cookies -X POST "$BASE/api/drafts/$ID/pick" -H 'content-type: application/json' -d '{"index":8}'
# start is creator-only; for async drafts the join above already activated it.
curl -s -b /tmp/ygo.cookies -X POST "$BASE/api/drafts/$ID/start" -H 'content-type: application/json' -d '{}'
```

### Large-cube smoke (D1 parameter cap)

A 500-card cube must create successfully — each insert stays ≤ 25 rows so no
statement exceeds D1's 100 bound parameters. Reuses the session + card from
above; expect `201`.

```sh
BODY=$(node -e 'const cubes=Array.from({length:500},(_,i)=>({card_id:89631139,index:i}));const draft={draft_method:"asynchronous",pool_size:500,number_of_players:2,pack_size:25,drafted_deck_size:10,picks_per_pack:1};process.stdout.write(JSON.stringify({draft,cubes}))')
curl -s -o /dev/null -w '%{http_code}\n' -b /tmp/ygo.cookies -X POST "$BASE/api/drafts" \
  -H 'content-type: application/json' -d "$BODY"   # -> 201
```

Inspect the rows:

```sh
pnpm exec wrangler d1 execute ygo-draft --local \
  --command "select id,status,participants from drafts; select card_id,index,picked,owner from cubes;"
```
