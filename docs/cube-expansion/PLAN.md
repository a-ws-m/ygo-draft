# Cube expansion: bundles, free cards, and result piles

Status: scoped, not implemented.
Branch: `feat/cube-bundles-and-free-cards`.

## Confirmed decisions

1. **Rochester bundle penalty** — picking a card that carries attached cards makes
   the player sit out the next rotation. The player is auto-marked as selected,
   takes no card, and packs still rotate. This is an opt-in draft setting.
2. **Bundled parent copies** — every copy of a parent carries its own attached
   children. A quantity-2 parent produces two child sets.
3. **Free cards** — added to every player's final deck, but excluded from
   `drafted_deck_size`, Grid completion, and asynchronous progress. They are bonus
   cards.
4. **Pile persistence** — Main/Side/Excluded is browser-local, stored in
   `localStorage` keyed by draft id + user id. It survives reload on that browser,
   not another device. No schema or Durable Object storage for this.
5. **Piles apply to both** live-draft results and asynchronous results.
6. **CSV unchanged** — the 4/5-column cube CSV stays as-is. Attachments and free
   cards are configured in the builder and preserved in the public-cube JSON blob.
7. **Discord parity** — the Discord create command gets the same
   `bundle_skip_turn` boolean so a Rochester draft created from Discord behaves
   the same as one created on the web.

## Oracle review corrections (folded in)

- Grid completion counts `picksMade[player]` (pool cards picked), never
  `deck.length`; attached/free cards cannot complete a draft.
- Overlap parents are remapped **per player pool**; a single source-index map
  would cross-link one player's children to another player's parent copy.
- Old Durable Object snapshots default `bundles`/`freeCards`/skip state and derive
  `picksMade` / `roundPicks` from the stored decks, so deploying does not corrupt
  in-flight Rochester drafts.
- Async parent + child claims run in one `db.batch`; the child update is gated on
  the parent update having claimed the row for the same user.
- `DraftRoom.start` counts only pool rows for the Rochester supply guard and
  `loadCards` selects the new role columns.
- Free rows are a **single global set** (not duplicated per overlap pool) and are
  merged into every async deck; async progress uses `poolPickCount`.
- `DraftForm.startDraft` preserves `index`, `bundle_parent_index`, and `is_free`
  through its card mapping; pool totals/warnings ignore extras.
- Side export is flat (Extra Deck types stay in `#side`); the completed async page
  uses the pile-aware board instead of `CardList`'s full-deck download.
- The Discord create flag is encoded in the picker custom id and its registration
  JSON, not just the slash option.
- The builder's dirty key includes role/parent metadata; public-cube CSV export is
  pool-only.

Second implementation review:
- `validateCubeRoles` rejects asymmetric copies of a parent (different child ids,
  counts, or rarities) at cube publish/PATCH and draft create. The builder model
  is per-parent-copy, so an asymmetric cube is not representable.
- Builder mutations key on the full role key (`card_id + parent + free`), so the
  same child attached to two parents can be edited/removed independently.
  `formatCardsFromDatabase` now forwards `role_key` (and the role metadata) to
  every rendered card; otherwise the controls would silently no-op.
- Async hydration copies `bundle_parent_index` / `is_free` and attaches bundle
  children to pack/preview cards; live hydration derives child→parent from
  `state.bundles`.
- Discord live decks no longer fall back to D1 free rows when the room state is
  unavailable; only async uses the D1 free set.
- `?fromDraft=` restores `fairRochesterOrder` alongside `bundleSkipTurn`.
- Tests cover all-player skips and fair-order offsets across skip/round boundaries.

## Data model

No new tables.

### `CubeInput` / `CubeCard` / `cubes`

Add optional fields to the wire card shape and to the `cubes` table:

```ts
bundle_parent_index?: number | null; // this row is attached to the row at this index
is_free?: boolean;                   // this row is in every player's deck
```

- Pool rows keep indexes `0..poolSize-1`.
- Child and free rows get indexes after the pool, so existing Rochester pack math
  and async slice ranges do not change.
- A child row points at exactly one pool row. No nesting, no free parents.
- A card id may not appear in more than one role (pool / attached / free).
- Existing rows default to `NULL` / `0` and behave exactly as today.

### `drafts`

Add `bundle_skip_turn` (boolean, default false). Stored only for live-draft
methods; meaningful for Rochester.

### Public-cube JSON

`public_cubes.cards` stores the same `bundle_parent_index` / `is_free` fields.
`card_count` becomes the **pool** count (existing cubes are unchanged because
they contain no extras). `cardsHash` canonical lines:

- pool: `card_id:rarity` (unchanged, so old hashes stay stable)
- free: `card_id:rarity:free`
- attached: `card_id:rarity:bundle:<parentCardId>`

`card_id_min/max` and date aggregates keep using every row; a free/attached card
participates in card-id search and range filters like any other cube card.

## Cube builder

`Entry` is a flat working-set row:

```ts
type Entry = {
	card_id: number;
	quantity: number;
	custom_rarity: string | null;
	parent_card_id: number | null; // attached child -> parent card id
	is_free: boolean;
};
```

- Per-card actions: **Attach cards** (select a parent, then search-add becomes an
  attached child until cancelled) and **Mark as free** / **Make draftable**.
- Counts are split: draftable pool, free, attached. Only pool cards count toward
  the draftable pool.
- CSV import still produces pool cards only.
- Editing/importing a public cube round-trips the new fields:
  `entriesFromCubeCards` groups child rows under their parent and pulls free rows
  into free entries.
- `processedToCubeInput` expands in three passes: pool rows first (contiguous
  indexes), then one child set per parent copy, then free rows.
- `CubeForm`, `CubePublishForm`, and `CubeBuilder` keep passing the extended
  `CubeInput` shape through. `formatCardsFromDatabase` must pass the new metadata
  through for hydrated cubes.

## Draft setup and hydration

- `DraftForm` gets a `bundleSkipTurn` state, only shown for Rochester when the
  loaded cube actually contains bundles. It warns that the penalty overrides the
  fair-order guarantee; no hard block.
- `initialSettings` / `?fromDraft=` and the sessionStorage settings snapshot
  include the flag.
- The `?cube=` and `?fromDraft=` loaders in `src/routes/+page.svelte` must preserve
  `index`, `bundle_parent_index`, and `is_free` through hydration. Today they
  strip everything except id/body/rarity.
- The builder's one-shot `pendingCube` payload must carry the same metadata.
- `buildDraftPayload`:
  - expands pool entries only into the shuffled/limited pool;
  - keeps a **per-player-pool** `source index -> assigned index` map;
  - appends each parent copy's child rows with that pool's remapped parent index
    (drop a child set if the parent was sliced out of the pool);
  - appends one global free set, even for async-with-overlap;
  - passes `bundle_skip_turn` into `DraftInput`.
- Discord `payloadCube` preserves the metadata; `poolSize` passed to the payload
  builder is the pool count, not `cube.cards.length`.

## Server validation

- `parseCubeCards` / `prepareCubeContent`: unique indexes, valid
  `bundle_parent_index`, no cycles/nesting, no free parent, no duplicate card id
  across roles, total row cap unchanged.
- `createDraft`:
  - pool rows must be contiguous `0..poolCount-1`;
  - only pool rows count against `pool_size`; child/free rows are extra;
  - every `bundle_parent_index` must reference a pool row in the payload;
  - card-existence checks include child/free ids;
  - Rochester's safety trim keeps sliced-out parents' children out and keeps free
    rows;
  - D1 insert batch moves from 20 to 14 rows (7 bound params each).
- `bundle_skip_turn` is accepted only as a boolean; stored as false unless the
  method is Rochester and the client sent true.

## Draft engine

`DraftState` gains:

```ts
bundles: Record<number, EngineCard[]>; // parent index -> attached cards
freeCards: EngineCard[];
picksMade: number[];                   // per player, pool-card picks (not extras)
roundPicks: number;                    // Rochester rotations completed this round
skipNext: boolean[];                   // pending sit-out, consumed at rotation reset
skippingPlayers: number[];             // players sitting out the current rotation
```

`WireState` carries the same (bundles/free cards as `WireCard`), so a hibernated
room and the web/Discord renderers keep the information.

### Init

- `deck` = unowned pool rows only (no children, no free).
- `bundles` = child rows grouped by `bundle_parent_index`.
- `freeCards` = free rows; append one copy of each to every player's deck at init.
- Grid completion compares `picksMade[playerIndex]` against the target.

### Awarding cards

A shared helper adds the picked card(s) plus `bundles[parent.index]` for every
parent in the pick:

- Winston: on pile accept and on the last-card decline path.
- Rochester: on pick.
- Grid: on row/column selection.
- Async: handled in the pick route (parent row + child rows claimed together).

Free cards are already in every deck and are never awarded again.

### Rochester skip

- When a pick includes at least one non-empty bundle and the option is on, set
  `skipNext[player] = true`.
- At rotation reset, consume pending skips: clear `skipNext`, add the player to
  `selectedPlayers` and `skippingPlayers`. Packs still rotate.
- If every player skips, loop the rotation immediately (a skipped rotation still
  consumes a round pick); never leave the room waiting for an input that cannot
  come.
- `roundPicks` replaces deck-length arithmetic:
  - increment once per completed rotation;
  - close the round when `roundPicks >= plan.picksPerRound[currentRound]`;
  - fair-order offsets use `roundPicks` as the pick index.
- `picksMade` is the only per-player pick counter; deck lengths are no longer a
  proxy because bundles add extra cards.
- `player-selected` is emitted only for real picks. The client renders
  `skippingPlayers` from state ("sits out this rotation") and disables pick
  controls for them.

### Async

- `POST /api/drafts/:id/pick` claims the parent row and its child rows in the same
  operation.
- Completion counts only pool picks (`bundle_parent_index IS NULL AND is_free = 0`),
  not attached or free cards.
- `loadAsyncDraft` returns free rows merged into the displayed deck, but keeps a
  separate pool-pick count for `currentPackNumber` / `picksRemainingInPack` /
  `completed`.

## Results screen: Main / Side / Excluded

- New board component (three sections) for the viewer's own deck.
- Every card starts in Main; Side and Excluded start empty.
- Move controls are buttons (accessible, no drag required). Card identity is the
  unique cube `index` (async uses `card_index`, normalized by a small helper).
- Only the viewer's own deck is editable. Other decks shown via `showAllDecks`, and
  spectator views, stay read-only.
- Assignments live in `localStorage` under `draft-piles:<draftId>:<userId>`
  (`async` uses the same key); stale indexes are dropped on load.
- `DeckExportPanel` takes `deck` + `side`; Excluded cards are never passed to it.
- `convertToYdk(deck, side = [])` appends `#side` when non-empty;
  `toYdke(deck, side = [])` fills the third `!` section. Existing single-argument
  callers keep working.
- Discord exports stay full-deck: browser-local piles are not visible to the bot.

## Touch list

Schema / server:
`src/lib/server/db/schema.ts`, new Drizzle migration,
`src/lib/server/cube-hash.ts`, `src/lib/server/cubes.ts`,
`src/lib/server/draft-create.ts`, `src/lib/server/api.ts`,
`src/lib/api/types.ts`, `src/routes/api/drafts/[id]/pick/+server.ts`.

Builder / cube pages:
`src/lib/components/CubeBuilder.svelte`, `CubeForm.svelte`,
`CubePublishForm.svelte`, `CardList.svelte`, `src/routes/cubes/[id]/+page.svelte`,
`src/routes/+page.svelte`.

Draft setup:
`src/lib/forms/DraftForm.svelte`, `src/lib/utils/draftCreator.ts`,
`src/lib/discord/commands.ts`, `src/lib/discord/handlers.ts`.

Engine / room:
`worker/draft-engine.ts`, `worker/draft-room.ts`,
`src/lib/stores/draftStore.svelte.ts`, `src/lib/utils/draftManager.svelte.ts`,
`src/lib/components/RochesterDraftView.svelte`.

Async:
`src/lib/utils/asyncDraftManager.ts`, `src/routes/async-draft/+page.svelte`.

Results / export:
`src/routes/draft/+page.svelte`, new pile-board component,
`src/lib/components/DeckExportPanel.svelte`, `src/lib/utils/ydkExporter.ts`.

Tests:
`worker/draft-engine.test.ts`, `src/lib/server/draft-create.test.ts`,
new `src/lib/server/cube-hash.test.ts`, `src/lib/utils/ydkExporter.test.ts`,
`src/lib/utils/draftCreator.test.ts`.

## Implementation slices

1. **Data model + builder**: fields, migration, hash, validation, builder UI,
   public-cube round-trip, extended CSV stays untouched.
2. **Draft flow**: payload expansion, server validation, engine bundles/free
   cards, Rochester skip, async child claim, Discord flag.
3. **Result piles**: board, local storage, export changes, async results.

## Verification

- Unit tests for hash stability, validation, all four methods' bundle awarding,
  free-card math, Rochester skip/fair-order, and YDK/YDKE side sections.
- API tests for async parent+child claim and free-card results.
- `svelte-check`, Svelte autofixer on edited `.svelte` files, prettier/eslint.
- `pnpm build` when the Worker/routing changes land (single build, as repo rules
  require).
- Existing drafts/cubes must load unchanged: missing metadata means pool-only.

## Known risks

- Rochester fair order + skips is the riskiest logic; explicit `roundPicks` is
  mandatory. The "fair" promise is weakened by design when the penalty is on.
- Async overlap duplicates the pool per player; child rows must be per parent copy,
  not per card id.
- Free cards must never inflate target/completion math.
- Browser-local piles mean a Discord `.ydk` and another device cannot see a
  player's side/excluded split.
