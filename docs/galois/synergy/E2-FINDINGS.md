# E2 findings — planted complementary pair with equal-valued fillers

Facts from a deterministic enumeration by `scripts/rochester-planted-quad.py`
(added in this change; no other script touched). 4 seats, 3 rounds, 12 physical
packs of `K = 15` (180 slots), round depths `14/13/13`, two planted complementary
cards `p1,p2`, every other card a value-0 filler. No RNG, no value proxy: each
trial is exact combinatorics. No recommendations.

## Model and why it isolates complementarity

- At tick `t` of round `r`, seat `s` is handed pack `(s + r + offsets[r][t]) % 4`;
  seats act in index order, but within a tick each seat holds a distinct pack, so
  seat order is immaterial.
- An interested seat takes a planted card whenever one is in its pack (completer
  first, else lower slot index); a non-interested seat always takes a filler.
  After `D_r` picks the round stops and the tail is discarded.
- Because each pack is picked exactly once per tick and `D_r ≤ 14 < 15`, a filler
  is always available; fillers never constrain a pick and the filler choice never
  matters. A planted card is therefore taken at the first tick of its round at
  which an interested seat is handed its pack, and the whole trial reduces to
  who is handed which packed card and when.
- All fillers are equal-valued, so the E1 pack-value-heterogeneity channel cannot
  enter at all. What is left is the complementarity channel only: completion needs
  one interested seat to be handed the pack twice (same-pack placement) or to be
  the taker of both cards (different-pack placement).

Outcome per trial is mutually exclusive: `completed` (an interested seat holds
both cards), else `split` (two different seats hold one each), else `wasted` (at
least one card unpicked). `none` never occurs: a non-interested seat never
voluntarily takes a planted card, and the one physically forced pick (13 fillers
in a 15-card pack with a depth-14 round) can take at most one card, which still
leaves a card unheld.

## Schedules (offsets per pick)

| schedule   | round 0                     | round 1                | round 2                |
| ---------- | --------------------------- | ---------------------- | ---------------------- |
| default    | `t%4`                       | `(4-(t%4))%4`          | `t%4`                  |
| reflected  | `t%4` flipped every 4 ticks | same                   | same                   |
| exact      | `fairOffsets(4,15,14)`      | `fairOffsets(4,15,13)` | `fairOffsets(4,15,13)` |
| cyclic     | `t%4`                       | `t%4`                  | `t%4`                  |
| double-dip | `(t//2)%4`                  | `(t//2)%4`             | `(t//2)%4`             |

The `exact` arrays are hardcoded from the shipped table and verified with

```
node -e "import('./src/lib/utils/rochester-order.ts').then(m=>console.log(JSON.stringify(m.fairOffsets(4,15,14)),JSON.stringify(m.fairOffsets(4,15,13))))"
```

which prints `[0,1,2,3,3,2,1,0,3,2,1,0,0,1] [0,1,2,3,3,1,2,0,2,3,1,0,0]`, equal to
the script's `EXACT` constants.

## Enumeration and case counts

16110 unordered slot pairs: 168 `same_pack_adjacent`, 1092 `same_pack_far`, 4050
`same_round_diff_pack`, 10800 `diff_round`. Per schedule and `k`:

| k   | seat subsets  | cases/all | adjacent | far  | same round, diff pack | diff round |
| --- | ------------- | --------- | -------- | ---- | --------------------- | ---------- |
| 1   | 4 singletons  | 64440     | 672      | 4368 | 16200                 | 43200      |
| 2   | 6 pairs       | 96660     | 1008     | 6552 | 24300                 | 64800      |
| 4   | 1 (all seats) | 16110     | 168      | 1092 | 4050                  | 10800      |

Per schedule that is 177210 trials; five schedules = 886050 trials. `k=1` and
`k=2` rates are averaged over their seat subsets, so seat identity is not
confounded with placement.

## Verification checks (printed by the run)

- `k=0` (nobody interested), all 5 schedules × 16110 placements: `wasted=80550`,
  `completed=0`, `split=0`, `none=0` — **PASS**.
- Same-pack completion, `k=2` and `k=4`: `double-dip = 1.0000` vs `0.0000` for
  every Latin-block schedule (`default`, `reflected`, `exact`, `cyclic`) —
  **PASS**. At `k=1` every schedule is 1.0000 and the check is not discriminating
  (see below). Note `reflected` and `exact` do contain boundary double-dips, yet
  still score 0: the first aligned 4-tick block hands each pack to all four seats,
  so the first two interested takers are always different seats (see Structural
  notes).
- `same_pack_adjacent` and `same_pack_far` counts are identical for every schedule
  and `k` — **PASS**. Position within a pack has no behavioural channel here.
- `wasted = 0` in every cell with `k ≥ 1`; at depths 14/13 every seat is handed
  every pack at least twice per round under all five schedules (three or four
  times for all but `double-dip`, whose last block is truncated), so an interested
  seat always reaches each planted card.

## Completion rates by `k` and placement

`split = 1 − completed` in every row (waste is 0), so only completion is tabulated.

### `k = 1` (one interested seat)

| kind                       | default | reflected | exact  | cyclic | double-dip |
| -------------------------- | ------- | --------- | ------ | ------ | ---------- |
| same pack (adjacent = far) | 1.0000  | 1.0000    | 1.0000 | 1.0000 | 1.0000     |
| same round, diff pack      | 1.0000  | 1.0000    | 1.0000 | 1.0000 | 1.0000     |
| diff round                 | 1.0000  | 1.0000    | 1.0000 | 1.0000 | 1.0000     |
| all                        | 1.0000  | 1.0000    | 1.0000 | 1.0000 | 1.0000     |

Five-way tie: a lone interested seat is handed all four packs in every round, so
it collects both cards in every placement under every schedule. `k=1` has no
discriminating power on completion, splitting or waste in this model.

### `k = 2` (two interested seats, averaged over the 6 pairs)

| kind                  | default | reflected | exact  | cyclic | double-dip |
| --------------------- | ------- | --------- | ------ | ------ | ---------- |
| same pack, adjacent   | 0.0000  | 0.0000    | 0.0000 | 0.0000 | **1.0000** |
| same pack, far        | 0.0000  | 0.0000    | 0.0000 | 0.0000 | **1.0000** |
| same round, diff pack | 0.4444  | 0.4444    | 0.4444 | 0.4444 | 0.4444     |
| diff round            | 0.4722  | 0.5833    | 0.5833 | 0.5833 | 0.5833     |
| all                   | 0.4283  | 0.5028    | 0.5028 | 0.5028 | **0.5810** |

Completion ranking: `double-dip` first on `all` and on same-pack; on
`same_round_diff_pack` all five tie; on `diff_round` everything except `default`
ties above `default`. Split rates are the complements (`all`: default 0.5717,
reflected/exact/cyclic 0.4972, double-dip 0.4190). Waste ranking is a five-way tie
at 0.

### `k = 4` (all seats interested)

| kind                  | default | reflected | exact  | cyclic | double-dip |
| --------------------- | ------- | --------- | ------ | ------ | ---------- |
| same pack, adjacent   | 0.0000  | 0.0000    | 0.0000 | 0.0000 | **1.0000** |
| same pack, far        | 0.0000  | 0.0000    | 0.0000 | 0.0000 | **1.0000** |
| same round, diff pack | 0.0000  | 0.0000    | 0.0000 | 0.0000 | 0.0000     |
| diff round            | 0.2500  | 0.2500    | 0.2500 | 0.2500 | 0.2500     |
| all                   | 0.1676  | 0.1676    | 0.1676 | 0.1676 | **0.2458** |

Again `double-dip` first on `all` and same-pack, four-way tie elsewhere; split
complements are `all`: 0.8324 vs 0.7542. Waste is 0 everywhere.

## `exact` against the other schedules

- **vs `default`.** `k=1`: identical (1.0000 everywhere). `k=4`: identical in
  every kind (`diff_round` 0.2500, `all` 0.1676). `k=2`: identical except
  `diff_round`, where `exact` 0.5833 vs `default` 0.4722, and `all`, 0.5028 vs
  0.4283. Mechanism: with `k=2` the taker of a pack is the interested seat nearest
  the front of that round's offset order, so completion across two rounds needs
  the two rounds' orderings to agree. `exact`, `reflected`, `cyclic` and
  `double-dip` all open round 1 with offsets `0,1,2,3`; `default` reverses it to
  `0,3,2,1`, which is the only source of its lower cross-round completion. No
  same-round or same-pack cell differs.
- **vs `reflected` / `cyclic` (no double-dip, different pack order).** `exact` is
  bit-identical to both in every cell of the CSV — completion, split, waste and
  `min_completion_mean` — for all three `k` and all four kinds. It is not distinct
  from them on these metrics at this shape and depth.
- **vs `double-dip`.** `double-dip` dominates the metrics, but it is a _stress test,
  not a candidate_: offsets `0,0,1,1,2,2,3,3,…` make the first four ticks give the
  same pack to the same seat twice, so the aligned 4-pick block is not Latin and
  the schedule violates the shipped fairness constraint. It is never lower in any
  cell, adds `+1.0000` to same-pack completion at `k=2` and `k=4`, and adds
  `+0.0782` to `all` at both `k` (0.5810 vs 0.5028; 0.2458 vs 0.1676). That
  `0.0782` is exactly `1260/16110`, the same-pack share of all placements: the
  entire `all`-row gain is the same-pack placements. Under every Latin-block
  schedule the two cards in one pack are taken by two different seats, so
  same-pack completion is exactly 0 for `k ≥ 2`.

## Structural notes

- **Fairness vs same-pack completion.** An aligned block of 4 picks hands each
  pack to all four seats exactly once. For any `k ≥ 2` the first two interested
  seats to hold a pack are therefore distinct, so a complementary pair placed in
  one pack is always split — even though `reflected`/`exact` contain boundary
  double-dips. Completing it needs two consecutive picks by one seat inside a
  block, which is exactly what the Latin-block constraint forbids. This is a
  structural tension between positional fairness and same-pack complementarity,
  not a fixable schedule choice.
- `min_completion_mean` is pinned by the model, not measured: `k=1` gives 1.0000
  (the single interested seat completes in every trial) and `k≥2` gives 0.0000 by
  construction (one pair of cards cannot be held whole by two seats).
- `max_completion` equals the `completed` rate in every row by definition (both
  are "an interested seat completed"), so it adds no information.
- `k=1` completion, `k=4` `same_round_diff_pack` (exactly 0) and `k=4`
  `diff_round` (exactly 0.2500) are schedule-independent: at `k=4` every
  interested seat takes at tick 0, so the taker of a pack is fixed by
  `(pack − round) % 4` alone, and cross-round completion is the 1-in-4 pack match.
- Equal-valued fillers mean no value ordering exists inside a pack, so
  `same_pack_adjacent` and `same_pack_far` cannot differ; slot position is only a
  tie-break label. The four E2 placement kinds therefore reduce to three distinct
  behavioural classes: same pack, same round in different packs, different rounds.

## Reproduction

```
node -e "import('./src/lib/utils/rochester-order.ts').then(m=>console.log(JSON.stringify(m.fairOffsets(4,15,14)),JSON.stringify(m.fairOffsets(4,15,13))))"
time python3 scripts/rochester-planted-quad.py
```

Wall time 0.9 s (user 0.9 s) for 886050 trials, single-threaded. Output:
`docs/galois/synergy/E2-planted-quad.csv`, 75 data rows (5 schedules × 3 `k` ×
(4 kinds + `all`)), columns
`schedule,interested,kinds,cases,completed,split,wasted,none,min_completion_mean,max_completion`.
The run also prints the three sanity checks and the headline `all` rates.
