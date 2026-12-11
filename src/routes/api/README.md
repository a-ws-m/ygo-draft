# `/api` endpoints

Worker-side data API. Reads are public; writes require
a better-auth session (`event.locals.user`) and enforce authorization in server code
(D1 has no RLS/triggers/CHECKs).

| Method | Path                      | Auth         | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------ | ------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/api/cards?ids=1,2,3`    | public       | Populate+cache: returns rows, fetches missing ids from YGOProDeck and inserts them. Max 500 ids (`413` beyond); response is edge-cached (`public, max-age=360, stale-while-revalidate=60`); unknown ids are negative-cached for 24h so misses aren't re-fetched.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| POST   | `/api/drafts`             | session      | Body `{ draft, cubes }`. Enforces daily-per-user limit (100), `draft_method` ∈ {winston,rochester,grid,asynchronous}, `pool_size` 24..15000, `number_of_players` ≤ 10 (≥ 2 unless asynchronous), `pack_size`/`number_of_piles` 1..15000 (optional), `drafted_deck_size` 8..15000 (optional), `cubes ≤ pool_size`, unique cube indexes, and every `card_id` exists. Below the app-wide minimums (`pool_size ≥ 24`, `drafted_deck_size ≥ 8`) is `400`. Async drafts must be pack-slice consistent: `pool_size ≥ number_of_players × pack_size × ceil(drafted_deck_size / picks_per_pack)` and `picks_per_pack ≤ pack_size`, else `400`. Card-id checks and cube inserts are grouped into `db.batch` round-trips (each inner statement still ≤100 bound params). Optional `draft.source_cube_id` is validated to exist and be `published` (the launch is recorded on finish, not here). Sets `created_by` from the session. Returns `{ id }`. |
| GET    | `/api/drafts/:id`         | public       | Returns `{ draft, cubes }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| POST   | `/api/drafts/:id/start`   | creator only | Participants come from the `DraftRoom` DO **presence** (no body). Sets `status='active'`, `participants`, `connected_users`, then pokes the DO to start. 403 for non-creators.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| POST   | `/api/drafts/:id/join`    | session      | Async drafts only; appends caller to `participants`; flips to `active` when full.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| POST   | `/api/drafts/:id/pick`    | session      | Body `{ index }`. Async pick: atomically claims an unpicked cube (one winner, others `409`). An index outside the caller's participant slice is `403`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| GET    | `/api/drafts/:id/connect` | session      | Mints a 60s WebSocket ticket. Any signed-in user may take a seat while `status='waiting'`; after that, creator/participants only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| POST   | `/api/account/delete`     | session      | Unchanged GDPR self-serve deletion.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

## Public cube library (F5-3, server half)

Publishing and upvoting require a **verified** account (`!isAnonymous && emailVerified`,
via `canPublish`). Counts are never stored: upvotes and launches are derived from the
event rows (`cube_upvotes`, `cube_launches`), so every count is windowable.

| Method | Path                    | Auth        | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------ | ----------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/api/cubes`            | verified    | Body `{ name, description?, visibility?, cards }`. `cards` is the draft cube shape (`{ card_id, index, custom_rarity? }`); `name` 1..80, `description` ≤ 2000, both obscenity-checked; `visibility` ∈ {public, unlisted} (default `unlisted`); every `card_id` must exist; unique indexes; ≤ 15000 cards. **Quota:** ≥ 20 published by the author → `429`; ≥ 3 published in the last 24 h → `429`. Snapshots `author_name`/`author_handle`. Returns `{ id }` (`201`). |
| GET    | `/api/cubes`            | public      | Query `sort` ∈ {upvotes, uses, recent} (default `upvotes`), `window` ∈ {all, 7d, 30d} (default `30d`), `mine`. Lists only `status='published' AND visibility='public'`, `is_featured DESC` then the sort, `LIMIT 200`. Counts are windowed correlated sub-selects (cutoff `unixepoch() - 604800` / `- 2592000`; `all` = plain `count(*)`). `mine=1` (session required) returns the caller's own cubes incl. unlisted/removed. Returns `{ cubes }`.                    |
| GET    | `/api/cubes/:id`        | public      | Cube detail + **all-time** counts + `has_upvoted` (when a session exists). Unlisted cubes stay reachable by link; soft-deleted (`removed`) → `404`. Returns `{ cube }` (incl. the `cards` blob).                                                                                                                                                                                                                                                                      |
| PATCH  | `/api/cubes/:id`        | author only | Body `{ name?, description?, visibility? }`; obscenity re-checked.                                                                                                                                                                                                                                                                                                                                                                                                    |
| DELETE | `/api/cubes/:id`        | author only | **Soft delete** → `status='removed'`. Returns `{ ok: true }`.                                                                                                                                                                                                                                                                                                                                                                                                         |
| POST   | `/api/cubes/:id/upvote` | verified    | Toggle: inserts or deletes the `(cube_id, user_id)` PK row. Returns `{ upvoted, count }` (count = all-time).                                                                                                                                                                                                                                                                                                                                                          |

**Launch counting.** A finished draft launched from a cube (`drafts.source_cube_id`)
records **one** `cube_launches` row — in the `DraftRoom` DO's finish path (live) and the
async pick route's completion path — only when it looks like a real multi-account draft:
≥ 2 distinct non-anonymous accounts among the participants, and < 3 counted launches by
the draft creator for that cube in the last 24 h. The guard lives in
`src/lib/server/cube-launches.ts`; it is analytics only (never fails the draft) and the
launch is **not** written by `POST /api/drafts`. `POST /api/drafts` accepts an optional
`source_cube_id` (validated: exists + `status='published'`).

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
