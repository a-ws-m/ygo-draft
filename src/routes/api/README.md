# `/api` endpoints

Worker-side data API. Reads are public; writes require
a better-auth session (`event.locals.user`) and enforce authorization in server code
(D1 has no RLS/triggers/CHECKs).

| Method | Path                      | Auth         | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------ | ------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/cards?ids=1,2,3`    | public       | Populate+cache: returns rows, fetches missing ids from YGOProDeck and inserts them. Max 500 ids (`413` beyond); response is edge-cached (`public, max-age=360, stale-while-revalidate=60`); unknown ids are negative-cached for 24h so misses aren't re-fetched.                                                                                                                                                                                                                                                                                                                                                                                                                      |
| POST   | `/api/drafts`             | session      | Body `{ draft, cubes }`. Enforces daily-per-user limit (100), `draft_method` ∈ {winston,rochester,grid,asynchronous}, `pool_size ≤ 15000`, `number_of_players ≤ 10`, `pack_size`/`number_of_piles`/`drafted_deck_size` each 1..15000 (optional), `cubes ≤ pool_size`, unique cube indexes, and every `card_id` exists. Async drafts must be pack-slice consistent: `pool_size ≥ number_of_players × pack_size × ceil(drafted_deck_size / picks_per_pack)` and `picks_per_pack ≤ pack_size`, else `400`. Card-id checks and cube inserts are grouped into `db.batch` round-trips (each inner statement still ≤100 bound params). Sets `created_by` from the session. Returns `{ id }`. |
| GET    | `/api/drafts/:id`         | public       | Returns `{ draft, cubes }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| POST   | `/api/drafts/:id/start`   | creator only | Participants come from the `DraftRoom` DO **presence** (no body). Sets `status='active'`, `participants`, `connected_users`, then pokes the DO to start. 403 for non-creators.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| POST   | `/api/drafts/:id/join`    | session      | Async drafts only; appends caller to `participants`; flips to `active` when full.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| POST   | `/api/drafts/:id/pick`    | session      | Body `{ index }`. Async pick: atomically claims an unpicked cube (one winner, others `409`). An index outside the caller's participant slice is `403`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| GET    | `/api/drafts/:id/connect` | session      | Mints a 60s WebSocket ticket. Any signed-in user may take a seat while `status='waiting'`; after that, creator/participants only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| POST   | `/api/account/delete`     | session      | Unchanged GDPR self-serve deletion.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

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

# 3. Create a draft with two cubes (creator = session #1).
DRAFT=$(curl -s -b /tmp/ygo.cookies -X POST "$BASE/api/drafts" -H 'content-type: application/json' \
  -d '{"draft":{"draft_method":"asynchronous","pool_size":2,"number_of_players":2,"pack_size":1,"drafted_deck_size":1,"picks_per_pack":1},"cubes":[{"card_id":89631139,"index":0},{"card_id":89631139,"index":1}]}')
ID=$(printf '%s' "$DRAFT" | sed -E 's/.*"id":"([^"]+)".*/\1/')

# 4. A second anonymous session joins while the draft is still waiting (join is async-only,
#    and only allowed while status='waiting'). It fills the last seat → status flips active.
curl -s -c /tmp/ygo2.cookies -X POST "$BASE/api/auth/sign-in/anonymous" \
  -H 'content-type: application/json' -H 'x-captcha-response: XXXX.DUMMY.TOKEN.XXXX' -d '{}'
curl -s -b /tmp/ygo2.cookies -X POST "$BASE/api/drafts/$ID/join"

curl -s "$BASE/api/drafts/$ID"                                        # get it back
curl -s -b /tmp/ygo2.cookies -X POST "$BASE/api/drafts/$ID/pick" -H 'content-type: application/json' -d '{"index":0}'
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
