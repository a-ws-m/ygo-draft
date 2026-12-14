# E7 findings — precedence-balanced (carryover/Williams-style) schedules

Facts from three additive changes plus four 2000-deal runs. No recommendations.

- `scripts/rochester-precedence.py` (new) enumerates every Latin-block offset
  schedule for `D=14` and `D=13`, scores all of them, selects `prec`, `precGap`
  and `precTier`, and writes `docs/galois/synergy/E7-schedules.json`.
- `scripts/rochester-planted-quad.py`: `prec`, `precGap`, `precTier` added to the
  schedule set only when `E7=1`.
- `scripts/rochester-synergy.mjs`: the same three schedules appended only when
  `E7=1`.

The six schedules E0–E3 already used (`default`, `exact`, `exact-remapped`,
`reflected`, `cyclic-reflected`, `xor`) are untouched: a default run of the
planted script is byte-identical to the committed `E2-planted-quad.csv`, a
default 2000-deal sim run is byte-identical to the pre-change script's output,
and in the `E7=1` runs every row of those six schedules equals the committed
`E1-*-balanced.csv` values (e.g. goat `default` 23.9261 / +0.0551).

## What is enumerated

A round of depth `D` is a list of per-pick offsets, `pack = (seat + round +
offset) % 4`. Picks are grouped into aligned blocks of 4; each full block must be
a permutation of `0..3` (each pack handed to each seat once per block) and the
trailing partial block has distinct offsets. That is `24^3 · 12 = 165888`
schedules at `D=14` and `24^3 · 24 = 55296` at `D=13`, all enumerated.

Metrics of one round schedule:

| metric      | definition                                                                                                                                                                                                                                                          |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| linear gap  | `max − min` over seats of `Σ (15−t)` taken by that seat                                                                                                                                                                                                             |
| squared gap | same with `(15−t)²`                                                                                                                                                                                                                                                 |
| L2          | `max` over seat pairs of `Σ_pack (W_p,i − W_p,j)²`, `W` the seat's linear loading on each pack (the E1 diagnostic)                                                                                                                                                  |
| full prec   | lag-1 precedence imbalance over **all** ticks: a pack moving `i→j` between `t` and `t+1` occurs when `(j−i)%4 == (off[t+1]−off[t])%4`; count those transitions per ordered seat pair and take `max − min` over the 12 off-diagonal cells, block boundaries included |
| within prec | the same count restricted to transitions inside a block (`(t+1)%4 != 0`)                                                                                                                                                                                            |
| dips        | ticks with `off[t+1] == off[t]` (lag-1 double-dips)                                                                                                                                                                                                                 |

Selection (lexicographic; the remaining ambiguity is broken by taking the
lexicographically smallest offset tuple):

- `precGap` — `(lin, L2, full, within, sq)`: linear gap first, then L2, then
  precedence.
- `prec` — `(full, within, lin, sq, L2)`: precedence first, gaps unconstrained.
- `precTier` — inside the tier of schedules whose `(lin, sq, L2)` equals the
  shipped `exact` schedule's, `(full, within, dips)`.

`prec` and `precGap` are not unique metric-wise: 16 schedules share each one's
primary metrics at both depths. `precTier`'s tier holds 24 schedules at `D=14`
and 48 at `D=13`; 8 of each tie on `(full, within, dips)`. The offsets below are
the lexicographically smallest of those ties.

## Selected offsets

| schedule          | `D=14` (round 0)              | `D=13` (rounds 1, 2)        |
| ----------------- | ----------------------------- | --------------------------- |
| `prec`            | `0,1,2,3,3,1,0,2,3,2,1,0,2,0` | `0,1,3,2,2,3,1,0,0,1,3,2,2` |
| `precGap`         | `0,1,2,3,3,1,0,2,3,2,1,0,2,0` | `0,1,3,2,2,0,3,1,1,2,3,0,3` |
| `precTier`        | `0,1,3,2,2,3,1,0,2,3,1,0,0,1` | `0,1,3,2,3,2,1,0,2,1,3,0,0` |
| `exact` (shipped) | `0,1,2,3,3,2,1,0,3,2,1,0,0,1` | `0,1,2,3,3,1,2,0,2,3,1,0,0` |

`prec` and `precGap` coincide at `D=14` (the gap-optimal `D=14` schedule is also
precedence-optimal); they differ only in the depth-13 rounds. `precTier` is
`exact`'s gap/L2 tier with precedence improved from 7/6 to 1/1 at `D=14` and
from 4/4 to 2/3 at `D=13`.

## Schedule metrics

Round 0 (`D=14`):

| schedule    | lin gap | sq gap |  L2 | full prec | within prec | dips |
| ----------- | ------: | -----: | --: | --------: | ----------: | ---: |
| `prec`      |       1 |     48 |   2 |     **0** |           1 |    1 |
| `precGap`   |       1 |     48 |   2 |     **0** |           1 |    1 |
| `precTier`  |       1 |  **9** |   2 |         1 |           1 |    2 |
| `exact`     |       1 |  **9** |   2 |         7 |           6 |    2 |
| `reflected` |       1 |     48 |   2 |         6 |           6 |    3 |
| `default`   |      12 |    180 | 290 |        13 |          10 |    0 |
| `cyclic`    |      12 |    180 | 290 |        13 |          10 |    0 |

Rounds 1–2 (`D=13`):

| schedule    | lin gap | sq gap |  L2 | full prec | within prec | dips |
| ----------- | ------: | -----: | --: | --------: | ----------: | ---: |
| `prec`      |       2 |     48 |  10 |     **0** |       **0** |    3 |
| `precGap`   |       1 |     57 |   2 |         1 |           2 |    2 |
| `precTier`  |       1 |     22 |   2 |         2 |           3 |    1 |
| `exact`     |       1 |     22 |   2 |         4 |           4 |    2 |
| `reflected` |       2 |     48 |  10 |         6 |           6 |    3 |
| `default`   |      12 |    180 | 234 |        12 |           9 |    0 |
| `cyclic`    |      12 |    180 | 234 |        12 |           9 |    0 |

The shipped `exact` schedule's squared gap is 9 at `D=14` and 22 at `D=13`;
these two tables are reproduced by the run's own diagnostics
(`docs/galois/synergy/E7-*.meta.json`, `diagnostics.<schedule>`), which agree
cell for cell with `E7-schedules.json`.

`prec`'s precedence-optimal `D=13` schedule costs L2 (10 instead of 2) and one
linear-gap unit (2 instead of 1); `precGap` keeps L2 at 2 but costs one
linear-gap unit and 35 squared-gap units at `D=13` (57 vs 22) and 39 at `D=14`
(48 vs 9); `precTier` costs nothing on `(lin, sq, L2)` by construction.

## Planted complementary pair

`E7=1 python3 scripts/rochester-planted-quad.py docs/galois/synergy/E7-planted-quad.csv`
— deterministic, all 16110 slot pairs × seat subsets, `k = 1, 2, 4`.
`split = 1 − completed` and `wasted = 0` in every cell with `k ≥ 1`, as in E2.

Completion rate by placement kind:

| k   | kind                  | default | reflected |  exact |   prec | precGap |   precTier |
| --- | --------------------- | ------: | --------: | -----: | -----: | ------: | ---------: |
| 1   | any kind              |  1.0000 |    1.0000 | 1.0000 | 1.0000 |  1.0000 |     1.0000 |
| 2   | same pack             |  0.0000 |    0.0000 | 0.0000 | 0.0000 |  0.0000 |     0.0000 |
| 2   | same round, diff pack |  0.4444 |    0.4444 | 0.4444 | 0.3704 |  0.3704 | **0.3333** |
| 2   | diff round            |  0.4722 |    0.5833 | 0.5833 | 0.5000 |  0.5000 |     0.5000 |
| 2   | all                   |  0.4283 |    0.5028 | 0.5028 | 0.4283 |  0.4283 | **0.4190** |
| 4   | same pack             |  0.0000 |    0.0000 | 0.0000 | 0.0000 |  0.0000 |     0.0000 |
| 4   | same round, diff pack |  0.0000 |    0.0000 | 0.0000 | 0.0000 |  0.0000 |     0.0000 |
| 4   | diff round            |  0.2500 |    0.2500 | 0.2500 | 0.2500 |  0.2500 |     0.2500 |
| 4   | all                   |  0.1676 |    0.1676 | 0.1676 | 0.1676 |  0.1676 |     0.1676 |

- **Same-pack completion stays 0** for every schedule at `k = 2` and `k = 4`
  (and stays 1.0000 at `k = 1`). All three new schedules are Latin-block
  schedules, so an aligned block of 4 still hands each pack to all four seats
  once and the first two interested holders of a pack are distinct seats.
- **Cross-pack and cross-round rates move, downwards.** At `k = 2`,
  `same_round_diff_pack` falls from 0.4444 to 0.3704 (`prec`, `precGap`) and to
  0.3333 (`precTier`); `diff_round` falls from 0.5833 (`exact`) to 0.5000 for
  all three. Net `all` completion at `k = 2` is 0.4283 for `prec`/`precGap`
  (equal to `default`) and 0.4190 for `precTier` (below `default`), against
  0.5028 for `exact`/`reflected`.
- `k = 4` is schedule-independent in every column (0.2500 `diff_round`, 0.1676
  `all`): at `k = 4` every interested seat takes at tick 0, so the taker of a
  pack is fixed by `(pack − round) % 4` alone.

## Synergy simulation

All runs are `E7=1 node scripts/rochester-synergy.mjs static/<cube>-cube.csv
<db> 2000`, `SYNERGY_FN=pair`, `SEED_BASE=0`. `pairedWeakVsExact` is the paired
bootstrap delta of `meanWeak` against `exact`, `lo95`/`hi95` its 95% interval.

### Ordinary deals, strength 0 and 1 (`lookahead = 0`)

goat-cube:

| strength | schedule   | meanWeak | meanGap | meanPairs | pairedWeakVsExact |    lo95 |   hi95 |
| -------: | ---------- | -------: | ------: | --------: | ----------------: | ------: | -----: |
|        0 | `default`  |  21.8305 |  0.5532 |    3.3575 |       **+0.1236** |  0.1121 | 0.1319 |
|        0 | `exact`    |  21.7068 |  0.7993 |    3.3205 |                 0 |       — |      — |
|        0 | `prec`     |  21.7079 |  0.7998 |    3.3240 |           +0.0011 | −0.0120 | 0.0124 |
|        0 | `precGap`  |  21.7010 |  0.8092 |    3.3880 |           −0.0059 | −0.0162 | 0.0056 |
|        0 | `precTier` |  21.7093 |  0.7968 |    3.3190 |           +0.0024 | −0.0060 | 0.0104 |
|        1 | `default`  |  22.3166 |  0.7562 |    8.1525 |       **+0.1302** |  0.1151 | 0.1414 |
|        1 | `exact`    |  22.1864 |  0.9577 |    7.7125 |                 0 |       — |      — |
|        1 | `prec`     |  22.1941 |  0.9368 |    7.6410 |           +0.0077 | −0.0061 | 0.0213 |
|        1 | `precGap`  |  22.1902 |  0.9598 |    7.7825 |           +0.0038 | −0.0109 | 0.0163 |
|        1 | `precTier` |  22.1908 |  0.9534 |    7.6920 |           +0.0044 | −0.0088 | 0.0165 |

edison-cube:

| strength | schedule   | meanWeak | meanGap | meanPairs | pairedWeakVsExact |    lo95 |    hi95 |
| -------: | ---------- | -------: | ------: | --------: | ----------------: | ------: | ------: |
|        0 | `default`  |  21.4660 |  0.5494 |   12.1640 |       **+0.1142** |  0.1033 |  0.1239 |
|        0 | `exact`    |  21.3517 |  0.7770 |   12.2590 |                 0 |       — |       — |
|        0 | `prec`     |  21.3563 |  0.7730 |   12.2200 |           +0.0046 | −0.0071 |  0.0138 |
|        0 | `precGap`  |  21.3522 |  0.7803 |   12.2420 |           +0.0005 | −0.0092 |  0.0092 |
|        0 | `precTier` |  21.3469 |  0.7890 |   12.2115 |           −0.0048 | −0.0140 |  0.0034 |
|        1 | `default`  |  22.7841 |  0.8893 |   21.0220 |       **+0.1166** |  0.1025 |  0.1313 |
|        1 | `exact`    |  22.6675 |  1.0493 |   20.4545 |                 0 |       — |       — |
|        1 | `prec`     |  22.6386 |  1.0726 |   20.2690 |       **−0.0289** | −0.0464 | −0.0110 |
|        1 | `precGap`  |  22.6570 |  1.0769 |   20.5170 |           −0.0106 | −0.0263 |  0.0046 |
|        1 | `precTier` |  22.6573 |  1.0749 |   20.4640 |           −0.0102 | −0.0250 |  0.0025 |

`lookahead = 1` leaves every strength-0 row identical (all nine schedules, both
cubes) — with a zero bonus the lookahead term does not change which card is
taken — and moves the strength-1 numbers by ≤ 0.005 without changing any
interval's verdict (goat strength 1: `prec` +0.0096 [−0.0046, 0.0234],
`precTier` +0.0034 [−0.0101, 0.0152]; edison strength 1: `prec` −0.0263
[−0.0445, −0.0082], `precTier` −0.0117 [−0.0276, 0.0009]).

The `default`-minus-`exact` deltas reproduce E1 exactly (goat +0.1236 /
+0.1302, edison +0.1142 / +0.1166), so the added schedules change nothing about
the harness.

Two facts about the new schedules' own profile: they sit at `exact`'s
`meanWeak` level, not `default`'s, and their `meanGap` stays within 0.03 of
`exact`'s while `default` is 0.20 below (goat strength 1: `exact` 0.9577, `prec`
0.9368, `precGap` 0.9598, `precTier` 0.9534, `default` 0.7562; edison: 1.0493,
1.0726, 1.0769, 1.0749, 0.8893). At strength 1 the `meanPairs` spread over the
five non-`default` schedules is 7.6240–7.7825 on goat (0.159) and
20.2690–20.5170 on edison (0.248); at strength 0 it is 3.3190–3.3880 and
12.1100–12.2590.

### Balanced packs, strength 1

`E7=1 BALANCED_PACKS=1 ...` — every pack's 15 values are resampled from
`(i+1)/15`, so pack value dispersion is equalised. At **strength 0** the
balanced condition gives `meanWeak` 23.5333 on every schedule of both cubes,
`meanGap` 0.0000 and `pairedWeakVsExact` 0.0000, i.e. the residual is exactly 0
at strength 0 and the whole residual sits at strength 1 (the synergy channel).

`ordinary` mode, strength 1, `lookahead = 0`:

| cube   | schedule   | meanWeak | meanGap | meanPairs | pairedWeakVsExact |    lo95 |    hi95 |
| ------ | ---------- | -------: | ------: | --------: | ----------------: | ------: | ------: |
| goat   | `default`  |  23.9261 |  0.4689 |    8.5965 |       **+0.0551** |  0.0483 |  0.0623 |
| goat   | `exact`    |  23.8710 |  0.5127 |    8.0370 |                 0 |       — |       — |
| goat   | `prec`     |  23.8497 |  0.5301 |    7.9115 |           −0.0213 | −0.0270 | −0.0143 |
| goat   | `precGap`  |  23.8685 |  0.5190 |    8.0995 |           −0.0026 | −0.0094 |  0.0039 |
| goat   | `precTier` |  23.8729 |  0.4986 |    7.9940 |           +0.0019 | −0.0053 |  0.0078 |
| edison | `default`  |  24.7014 |  0.6812 |   21.2415 |       **+0.0772** |  0.0671 |  0.0888 |
| edison | `exact`    |  24.6242 |  0.7436 |   20.4640 |                 0 |       — |       — |
| edison | `prec`     |  24.6004 |  0.7654 |   20.3075 |           −0.0238 | −0.0339 | −0.0136 |
| edison | `precGap`  |  24.6207 |  0.7624 |   20.6175 |           −0.0035 | −0.0151 |  0.0076 |
| edison | `precTier` |  24.6339 |  0.7366 |   20.5260 |           +0.0097 | −0.0003 |  0.0206 |

The same residual (`pairedWeakVsExact` of `default`) in all four collation modes
at strength 1, `lookahead = 0`:

| cube   | mode      | `default` | `exact` |  `prec` | `precGap` | `precTier` |
| ------ | --------- | --------: | ------: | ------: | --------: | ---------: |
| goat   | ordinary  |   +0.0551 |       0 | −0.0213 |   −0.0026 |    +0.0019 |
| goat   | permuted  |   +0.0604 |       0 | −0.0185 |   −0.0027 |    +0.0040 |
| goat   | clustered |   +0.0247 |       0 | −0.0062 |   −0.0019 |    −0.0039 |
| goat   | dispersed |   +0.0635 |       0 | −0.0184 |   +0.0001 |    +0.0000 |
| edison | ordinary  |   +0.0772 |       0 | −0.0238 |   −0.0035 |    +0.0097 |
| edison | permuted  |   +0.0946 |       0 | −0.0307 |   +0.0021 |    −0.0039 |
| edison | clustered |   +0.0280 |       0 | +0.0011 |   −0.0004 |    +0.0016 |
| edison | dispersed |   +0.0823 |       0 | −0.0360 |   −0.0055 |    −0.0029 |

## Direct answers

**(a) Does precedence balance change planted completion?** No in the same-pack
and `k = 4` cells, and it lowers completion elsewhere. Same-pack completion is
0 for every Latin-block schedule at `k = 2` and `k = 4` and 1.0000 at `k = 1`
under `prec`, `precGap` and `precTier`, exactly as under `default`/`exact`. The
cross-pack cells move the other way: at `k = 2` `same_round_diff_pack`
0.4444 → 0.3704 (`prec`, `precGap`) / 0.3333 (`precTier`) and `diff_round`
0.5833 → 0.5000, so `all` completion goes 0.5028 (`exact`) → 0.4283 (`prec`,
`precGap`, equal to `default`) → 0.4190 (`precTier`). `prec`/`precGap` and
`precTier` all open rounds 1–2 with `0,1,3,2` instead of `exact`'s `0,1,2,3`;
cross-round completion needs two rounds' taker orders to agree, and the
`D=13` precedence-optimal orders agree less often with round 0's `0,1,2,3`.

**(b) Does it change realised `meanWeak` against `exact` under ordinary deals?**
No measurable change, with one exception that is a loss. All `pairedWeakVsExact`
intervals for `prec`, `precGap` and `precTier` contain 0 at strength 0 on both
cubes and at strength 1 on goat, and lie within ±0.012 of `exact` at `lookahead
= 0` and 1, against `default`'s +0.114…+0.130. The exception is edison at
strength 1: `prec` −0.0289 [−0.0464, −0.0110] and `precTier` −0.0102 [−0.0250,
0.0025]. No schedule moves `meanWeak` towards `default`'s level; the realised
`default` > `exact` ordering is unaffected by precedence balance.

**(c) Does it reduce the strength-1 balanced-packs residual (`default` minus
`exact`)?** Yes for `precTier`, and below zero for `precGap`/`prec`. On the
ordinary mode the residual is +0.0551 (goat) and +0.0772 (edison); `precTier`
leaves +0.0019 [−0.0053, 0.0078] and +0.0097 [−0.0003, 0.0206], i.e. 3% and 13%
of the residual; `precGap` gives −0.0026 and −0.0035, `prec` overshoots to
−0.0213 [−0.0270, −0.0143] and −0.0238 [−0.0339, −0.0136]. Across the four
collation modes `precTier` stays within ±0.010 of `exact` on both cubes while
`default` runs +0.0247…+0.0946, and `prec`/`precGap` range −0.036…+0.002.
`precTier` is the only one of the three that keeps `exact`'s `(lin, sq, L2)`
tier; `prec` (sq 48/48) and `precGap` (sq 48/57) do not, and their `meanGap` in
this condition is correspondingly higher (goat: `exact` 0.5127, `precTier`
0.4986, `precGap` 0.5190, `prec` 0.5301).

## Reproduction

```
time python3 scripts/rochester-precedence.py
time python3 scripts/rochester-planted-quad.py /tmp/e2-check.csv   # diff vs E2-planted-quad.csv
time E7=1 python3 scripts/rochester-planted-quad.py docs/galois/synergy/E7-planted-quad.csv
DB=.wrangler/state/v3/d1/miniflare-D1DatabaseObject/90d08e60b0f8d71e63a58d9e9230698ff6ed9866e5583896f27bb509ea3e8673.sqlite
time E7=1 node scripts/rochester-synergy.mjs static/goat-cube.csv   $DB 2000 > docs/galois/synergy/E7-goat.csv            2> docs/galois/synergy/E7-goat.meta.json
time E7=1 node scripts/rochester-synergy.mjs static/edison-cube.csv $DB 2000 > docs/galois/synergy/E7-edison.csv          2> docs/galois/synergy/E7-edison.meta.json
time E7=1 BALANCED_PACKS=1 node scripts/rochester-synergy.mjs static/goat-cube.csv   $DB 2000 > docs/galois/synergy/E7-goat-balanced.csv   2> docs/galois/synergy/E7-goat-balanced.meta.json
time E7=1 BALANCED_PACKS=1 node scripts/rochester-synergy.mjs static/edison-cube.csv $DB 2000 > docs/galois/synergy/E7-edison-balanced.csv 2> docs/galois/synergy/E7-edison-balanced.meta.json
```

| command                                                         | wall time |
| --------------------------------------------------------------- | --------: |
| precedence enumeration and selection                            |     9.8 s |
| planted pair, default (byte-identical to `E2-planted-quad.csv`) |    0.96 s |
| planted pair, `E7=1` (120 data rows)                            |     1.4 s |
| synergy goat, 2000 deals                                        |    16.6 s |
| synergy edison, 2000 deals                                      |    22.3 s |
| synergy goat balanced, 2000 deals                               |    17.4 s |
| synergy edison balanced, 2000 deals                             |    23.4 s |

The enumeration prints its six metrics for every selected schedule and asserts
each selected offset list against the constants that
`rochester-planted-quad.py` and `rochester-synergy.mjs` carry, so the three
scripts cannot drift apart silently. `E7-schedules.json` holds, per schedule,
the three round offset lists and the per-round metrics of the two depth tables
above.

The `E7=1` sim runs also confirm the harness is unchanged: for all six
pre-existing schedules the rows equal the committed `E1-*-balanced.csv` runs
(same deals, same seeds) up to the added schedules.
