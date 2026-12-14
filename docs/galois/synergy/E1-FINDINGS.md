# E1 findings — the strength-0 default-over-exact weak-seat delta

Facts from instrumented runs of `scripts/rochester-synergy.mjs` (E0 + E1 harness
changes). 2000 deals per run, 4 seats, `K = 15`, depths `14/13/13`, ordinary deal
unless stated. `pairedWeakVsExact` = per-deal `meanWeak(default) − meanWeak(exact)`.
No recommendations.

## Harness changes this document relies on

- **Rotation per deal.** `rotation = floor(random() * 4)` is drawn once per deal
  from the deal RNG after the shuffles, instead of `seed % 4`.
- **Metadata on stderr**, one JSON line, stdout is pure CSV. New fields:
  `taggedFraction`, `sEff` (= `groups`, cube-level distinct non-zero archetype
  groups), `depths`, `schedules`, `deals`, plus `seedBase`, `synergyFn`,
  `balancedPacks` and the extended `diagnostics`.
- **`heldoutWeakDelta` → `splitHalfWeakDelta`** (second half of the same trials).
- **`SYNERGY_FN`**: `pair` (default; bonus only on the first distinct same-group
  match, none after the pair is complete), `quad` (marginal `bonus * n` where `n`
  = distinct ids of the group already held, i.e. the `C(n,2)` marginal),
  `threshold` (`bonus` when `n == 1`, else 0).
- **`BALANCED_PACKS=1`**: after the 180-card draw and pack assignment, each of the
  12 packs gets the value multiset `{k/15 : k = 1..15}` in its own random order;
  group assignment is untouched. `sigma` (the bonus scale) is still the cube's own
  value σ, so strengths stay comparable.
- **`SEED_BASE`**: `seed = SEED_BASE * 1_000_000 + i`.
- **Static diagnostics per schedule per round**: `gaps` = [linear `K−t`, squared]
  (existing), `gapsConcave` (`m/(m+1)`, `m = K−t`), `gapsTop1` (`1[m == K]`),
  `l2` = max over seat pairs of `Σ_b (W_{i,b} − W_{j,b})²` on the linear curve,
  `precedenceImbalance` = max−min of off-diagonal first-order predecessor counts
  `A_ij`, plus `repeats`.

## What each variant tests

| Variant                                           | Question                                                       |
| ------------------------------------------------- | -------------------------------------------------------------- |
| A. baseline, four cubes                           | Reference deltas; `taggedFraction` / `sEff` for E3.            |
| B. `BALANCED_PACKS=1`, goat + edison              | Is the delta pack-level value heterogeneity rather than order? |
| C. `SYNERGY_FN=quad` / `threshold`, goat + edison | Does the synergy functional form move the delta (h3)?          |
| D. `SEED_BASE=1`, goat                            | Seed stability (h2).                                           |

## Cube metadata (from the `.meta.json` headers)

| cube                     | cards | tagged | taggedFraction | sEff = groups | deals |
| ------------------------ | ----- | ------ | -------------- | ------------- | ----- |
| goat-cube                | 600   | 134    | 0.2233         | 48            | 2000  |
| edison-cube              | 645   | 322    | 0.4992         | 58            | 2000  |
| demigamers-gx-cube       | 1204  | 517    | 0.4294         | 84            | 2000  |
| generic-cube-magnum-opus | 3060  | 916    | 0.2993         | 284           | 2000  |

Goat (600 rows, qty 1) and demigamers-gx and generic have no duplicate card ids;
edison has 361 ids, qty up to 7.

## A. Baseline (default settings)

### A.1 goat-cube

| cube | strength | look | default meanWeak | exact meanWeak | pairedWeakVsExact [95% CI] | default meanGap | exact meanGap | default meanPairs | exact meanPairs | splitHalfWeakDelta |
| ---- | -------- | ---- | ---------------- | -------------- | -------------------------- | --------------- | ------------- | ----------------- | --------------- | ------------------ |
| goat | 0        | 0    | 21.8305          | 21.7068        | 0.1236 [0.1121, 0.1319]    | 0.5532          | 0.7993        | 3.3575            | 3.3205          | 0.1260             |
| goat | 0        | 1    | 21.8305          | 21.7068        | 0.1236 [0.1121, 0.1319]    | 0.5532          | 0.7993        | 3.3575            | 3.3205          | 0.1260             |
| goat | 1        | 0    | 22.3166          | 22.1864        | 0.1302 [0.1151, 0.1414]    | 0.7562          | 0.9577        | 8.1525            | 7.7125          | 0.1316             |
| goat | 1        | 1    | 22.3166          | 22.1889        | 0.1277 [0.1134, 0.1388]    | 0.7562          | 0.9570        | 8.1525            | 7.7470          | 0.1294             |

### A.2 edison-cube

| cube   | strength | look | default meanWeak | exact meanWeak | pairedWeakVsExact [95% CI] | default meanGap | exact meanGap | default meanPairs | exact meanPairs | splitHalfWeakDelta |
| ------ | -------- | ---- | ---------------- | -------------- | -------------------------- | --------------- | ------------- | ----------------- | --------------- | ------------------ |
| edison | 0        | 0    | 21.4660          | 21.3517        | 0.1142 [0.1033, 0.1239]    | 0.5494          | 0.7770        | 12.1640           | 12.2590         | 0.1088             |
| edison | 0        | 1    | 21.4660          | 21.3517        | 0.1142 [0.1033, 0.1239]    | 0.5494          | 0.7770        | 12.1640           | 12.2590         | 0.1088             |
| edison | 1        | 0    | 22.7841          | 22.6675        | 0.1166 [0.1025, 0.1313]    | 0.8893          | 1.0493        | 21.0220           | 20.4545         | 0.1139             |
| edison | 1        | 1    | 22.7841          | 22.6696        | 0.1145 [0.0995, 0.1302]    | 0.8893          | 1.0515        | 21.0220           | 20.5335         | 0.1124             |

### A.3 demigamers-gx-cube

| cube          | strength | look | default meanWeak | exact meanWeak | pairedWeakVsExact [95% CI] | default meanGap | exact meanGap | default meanPairs | exact meanPairs | splitHalfWeakDelta |
| ------------- | -------- | ---- | ---------------- | -------------- | -------------------------- | --------------- | ------------- | ----------------- | --------------- | ------------------ |
| demigamers-gx | 0        | 0    | 21.8818          | 21.7743        | 0.1075 [0.0959, 0.1186]    | 0.5487          | 0.7705        | 9.7545            | 9.7505          | 0.0954             |
| demigamers-gx | 0        | 1    | 21.8818          | 21.7743        | 0.1075 [0.0959, 0.1186]    | 0.5487          | 0.7705        | 9.7545            | 9.7505          | 0.0954             |
| demigamers-gx | 1        | 0    | 22.9661          | 22.8447        | 0.1214 [0.1073, 0.1356]    | 0.8511          | 1.0190        | 17.7685           | 17.0885         | 0.1178             |
| demigamers-gx | 1        | 1    | 22.9661          | 22.8461        | 0.1200 [0.1062, 0.1327]    | 0.8511          | 1.0238        | 17.7685           | 17.1720         | 0.1132             |

### A.4 generic-cube-magnum-opus

| cube       | strength | look | default meanWeak | exact meanWeak | pairedWeakVsExact [95% CI] | default meanGap | exact meanGap | default meanPairs | exact meanPairs | splitHalfWeakDelta |
| ---------- | -------- | ---- | ---------------- | -------------- | -------------------------- | --------------- | ------------- | ----------------- | --------------- | ------------------ |
| generic-mo | 0        | 0    | 21.6973          | 21.5743        | 0.1229 [0.1118, 0.1316]    | 0.5370          | 0.7842        | 1.6325            | 1.6850          | 0.1207             |
| generic-mo | 0        | 1    | 21.6973          | 21.5743        | 0.1229 [0.1118, 0.1316]    | 0.5370          | 0.7842        | 1.6325            | 1.6850          | 0.1207             |
| generic-mo | 1        | 0    | 21.9889          | 21.8616        | 0.1272 [0.1143, 0.1368]    | 0.6625          | 0.8723        | 5.0615            | 4.7350          | 0.1260             |
| generic-mo | 1        | 1    | 21.9889          | 21.8637        | 0.1252 [0.1123, 0.1348]    | 0.6625          | 0.8714        | 5.0615            | 4.7655          | 0.1235             |

Observation: the delta is 0.107–0.130 at strength 0 and 0.115–0.130 at strength 1
in all four cubes, i.e. flat in archetype density (sEff 48 → 284, pairs 1.6 → 12)
and in synergy strength. At strength 0 in edison, `exact` completes _more_ pairs
(12.259 vs 12.164) and still has the lower weak seat.

## B. `BALANCED_PACKS=1` (goat, edison)

### B.1 goat-cube

| cube | strength | look | default meanWeak | exact meanWeak | pairedWeakVsExact [95% CI] | default meanGap | exact meanGap | default meanPairs | exact meanPairs | splitHalfWeakDelta |
| ---- | -------- | ---- | ---------------- | -------------- | -------------------------- | --------------- | ------------- | ----------------- | --------------- | ------------------ |
| goat | 0        | 0    | 23.5333          | 23.5333        | 0.0000 [0.0000, 0.0000]    | 0.0000          | 0.0000        | 3.3760            | 3.3580          | 0.0000             |
| goat | 0        | 1    | 23.5333          | 23.5333        | 0.0000 [0.0000, 0.0000]    | 0.0000          | 0.0000        | 3.3760            | 3.3580          | 0.0000             |
| goat | 1        | 0    | 23.9261          | 23.8710        | 0.0551 [0.0483, 0.0623]    | 0.4689          | 0.5127        | 8.5965            | 8.0370          | 0.0619             |
| goat | 1        | 1    | 23.9261          | 23.8734        | 0.0527 [0.0459, 0.0601]    | 0.4689          | 0.5126        | 8.5965            | 8.0875          | 0.0597             |

### B.2 edison-cube

| cube   | strength | look | default meanWeak | exact meanWeak | pairedWeakVsExact [95% CI] | default meanGap | exact meanGap | default meanPairs | exact meanPairs | splitHalfWeakDelta |
| ------ | -------- | ---- | ---------------- | -------------- | -------------------------- | --------------- | ------------- | ----------------- | --------------- | ------------------ |
| edison | 0        | 0    | 23.5333          | 23.5333        | 0.0000 [0.0000, 0.0000]    | 0.0000          | 0.0000        | 12.4750           | 12.4960         | 0.0000             |
| edison | 0        | 1    | 23.5333          | 23.5333        | 0.0000 [0.0000, 0.0000]    | 0.0000          | 0.0000        | 12.4750           | 12.4960         | 0.0000             |
| edison | 1        | 0    | 24.7014          | 24.6242        | 0.0772 [0.0671, 0.0888]    | 0.6812          | 0.7436        | 21.2415           | 20.4640         | 0.0780             |
| edison | 1        | 1    | 24.7014          | 24.6241        | 0.0773 [0.0668, 0.0891]    | 0.6812          | 0.7478        | 21.2415           | 20.5400         | 0.0762             |

Not just default-vs-exact: at strength 0 **all 12 rows** (6 schedules × 2
lookaheads) of both balanced runs have `meanGap = 0.0000` and
`meanWeak = 23.5333`. Levels are not comparable to A (balanced values are the grid
`k/15`, mean 0.5333, vs the hash values' mean 0.5); the deltas are. Each balanced
deal is the same deal as in A — same 180-card draw, same tag permutation, same pack
order and rotation — only the 180 values are re-gridded, so the comparison is
deal-paired.

## C. `SYNERGY_FN=quad` / `threshold` (goat, edison)

### C.1 goat-cube, quad

| cube | strength | look | default meanWeak | exact meanWeak | pairedWeakVsExact [95% CI] | default meanGap | exact meanGap | default meanPairs | exact meanPairs | splitHalfWeakDelta |
| ---- | -------- | ---- | ---------------- | -------------- | -------------------------- | --------------- | ------------- | ----------------- | --------------- | ------------------ |
| goat | 0        | 0    | 21.8305          | 21.7068        | 0.1236 [0.1121, 0.1319]    | 0.5532          | 0.7993        | 3.3575            | 3.3205          | 0.1260             |
| goat | 0        | 1    | 21.8305          | 21.7068        | 0.1236 [0.1121, 0.1319]    | 0.5532          | 0.7993        | 3.3575            | 3.3205          | 0.1260             |
| goat | 1        | 0    | 22.5916          | 22.4598        | 0.1318 [0.1136, 0.1453]    | 1.3357          | 1.4294        | 7.5425            | 7.1945          | 0.1244             |
| goat | 1        | 1    | 22.5916          | 22.4663        | 0.1253 [0.1068, 0.1385]    | 1.3357          | 1.4349        | 7.5425            | 7.2275          | 0.1169             |

### C.2 edison-cube, quad

| cube   | strength | look | default meanWeak | exact meanWeak | pairedWeakVsExact [95% CI] | default meanGap | exact meanGap | default meanPairs | exact meanPairs | splitHalfWeakDelta |
| ------ | -------- | ---- | ---------------- | -------------- | -------------------------- | --------------- | ------------- | ----------------- | --------------- | ------------------ |
| edison | 0        | 0    | 21.4660          | 21.3517        | 0.1142 [0.1033, 0.1239]    | 0.5494          | 0.7770        | 12.1640           | 12.2590         | 0.1088             |
| edison | 0        | 1    | 21.4660          | 21.3517        | 0.1142 [0.1033, 0.1239]    | 0.5494          | 0.7770        | 12.1640           | 12.2590         | 0.1088             |
| edison | 1        | 0    | 25.7744          | 25.5258        | 0.2486 [0.2037, 0.2939]    | 5.0514          | 4.8182        | 14.3735           | 14.2235         | 0.2813             |
| edison | 1        | 1    | 25.7744          | 25.5702        | 0.2042 [0.1563, 0.2505]    | 5.0514          | 4.8567        | 14.3735           | 14.2125         | 0.2241             |

### C.3 goat-cube, threshold

| cube | strength | look | default meanWeak | exact meanWeak | pairedWeakVsExact [95% CI] | default meanGap | exact meanGap | default meanPairs | exact meanPairs | splitHalfWeakDelta |
| ---- | -------- | ---- | ---------------- | -------------- | -------------------------- | --------------- | ------------- | ----------------- | --------------- | ------------------ |
| goat | 0        | 0    | 21.8305          | 21.7068        | 0.1236 [0.1121, 0.1319]    | 0.5532          | 0.7993        | 3.3575            | 3.3205          | 0.1260             |
| goat | 0        | 1    | 21.8305          | 21.7068        | 0.1236 [0.1121, 0.1319]    | 0.5532          | 0.7993        | 3.3575            | 3.3205          | 0.1260             |
| goat | 1        | 0    | 22.3166          | 22.1864        | 0.1302 [0.1151, 0.1414]    | 0.7562          | 0.9577        | 8.1525            | 7.7125          | 0.1316             |
| goat | 1        | 1    | 22.3166          | 22.1889        | 0.1277 [0.1134, 0.1388]    | 0.7562          | 0.9570        | 8.1525            | 7.7470          | 0.1294             |

### C.4 edison-cube, threshold

| cube   | strength | look | default meanWeak | exact meanWeak | pairedWeakVsExact [95% CI] | default meanGap | exact meanGap | default meanPairs | exact meanPairs | splitHalfWeakDelta |
| ------ | -------- | ---- | ---------------- | -------------- | -------------------------- | --------------- | ------------- | ----------------- | --------------- | ------------------ |
| edison | 0        | 0    | 21.4660          | 21.3517        | 0.1142 [0.1033, 0.1239]    | 0.5494          | 0.7770        | 12.1640           | 12.2590         | 0.1088             |
| edison | 0        | 1    | 21.4660          | 21.3517        | 0.1142 [0.1033, 0.1239]    | 0.5494          | 0.7770        | 12.1640           | 12.2590         | 0.1088             |
| edison | 1        | 0    | 23.1375          | 23.0090        | 0.1285 [0.1108, 0.1459]    | 1.0122          | 1.1492        | 20.5680           | 19.9595         | 0.1318             |
| edison | 1        | 1    | 23.1375          | 23.0271        | 0.1104 [0.0912, 0.1281]    | 1.0122          | 1.1535        | 20.5680           | 20.0215         | 0.1155             |

Goat's threshold rows are bit-identical to its pair rows: the two functions differ
only when a seat can hold two copies of the same card id, impossible in a cube with
all qty = 1. At strength 0 both functions are inactive (`bonus × 0`), so every
strength-0 row is identical to A.

## D. `SEED_BASE=1` (goat)

| cube | strength | look | default meanWeak | exact meanWeak | pairedWeakVsExact [95% CI] | default meanGap | exact meanGap | default meanPairs | exact meanPairs | splitHalfWeakDelta |
| ---- | -------- | ---- | ---------------- | -------------- | -------------------------- | --------------- | ------------- | ----------------- | --------------- | ------------------ |
| goat | 0        | 0    | 21.8162          | 21.6883        | 0.1279 [0.1189, 0.1369]    | 0.5459          | 0.8036        | 3.2880            | 3.2640          | 0.1290             |
| goat | 0        | 1    | 21.8162          | 21.6883        | 0.1279 [0.1189, 0.1369]    | 0.5459          | 0.8036        | 3.2880            | 3.2640          | 0.1290             |
| goat | 1        | 0    | 22.3046          | 22.1637        | 0.1408 [0.1309, 0.1532]    | 0.7406          | 0.9518        | 8.1045            | 7.6405          | 0.1420             |
| goat | 1        | 1    | 22.3046          | 22.1662        | 0.1384 [0.1286, 0.1501]    | 0.7406          | 0.9511        | 8.1045            | 7.6795          | 0.1398             |

## Direct answers

**(a) Does the strength-0 delta disappear under `BALANCED_PACKS`?** Yes — exactly,
to the last digit: `0.0000 [0.0000, 0.0000]` on both cubes, and `meanGap = 0.0000`
for every one of the 12 strength-0 rows, not only default vs exact. The mechanism
is exact, not statistical: at strength 0 each picker takes the maximum of its pack,
every pack is picked exactly once per tick, so the pick made from any pack at tick
`t` is that pack's `(t+1)`-th largest value. A seat's total is therefore
`Σ_t o_{t+1}(pack at tick t)`; with equal value multisets, `o_{t+1}` is the same for
every pack and every seat scores the same sum whatever the schedule. The strength-0
delta is thus entirely pack-level value heterogeneity (order statistics differing
between packs) read through the schedule's pack-at-tick assignment; it is not an
f-curve / weighting mismatch, and it cannot be moved by any order change once packs
are value-balanced. Consistent with the observed flatness across cubes and
strengths: archetype content plays no part in this channel.

**(b) Does it persist under `SEED_BASE=1`?** Yes. Goat, strength 0:
`0.1236 [0.1121, 0.1319]` at seed base 0 vs `0.1279 [0.1189, 0.1369]` at base 1;
strength 1: `0.1277 [0.1134, 0.1388]` vs `0.1384 [0.1286, 0.1501]`. Both CIs
exclude 0 and overlap across bases. Independent of seed base, the E0 rotation fix
cannot move this metric at all: rotation only relabels seats (`(s + offset + rot)`
is a relabeling by `rot`), so per-deal per-seat scores are permuted and
min / max−min / pairs are invariant. Re-running all four cubes with the per-deal
rotation reproduced every column of the previous CSVs bit-for-bit except
`seatMeanRange` (which is seat-identity dependent). h2 is not a mechanism: the
delta is identical before and after the fix.

**(c) Does it grow or shrink under quad/threshold synergy?** At **strength 0**,
neither function changes anything (the bonus is multiplied by 0), so all
strength-0 rows are identical to baseline. At **strength 1**:

- goat, quad: 0.1302 → 0.1318 (look 0) and 0.1277 → 0.1253 (look 1) — CIs overlap,
  no material change.
- goat, threshold: identical to pair (0.1302 / 0.1277) — duplicate ids are absent.
- edison, quad: 0.1166 → 0.2486 (look 0) and 0.1145 → 0.2042 (look 1) — CI
  0.2037–0.2939 vs 0.1025–0.1313, i.e. the delta roughly doubles. Quad also
  changes the game itself: `meanTotal` 22.78 → 25.77, `meanGap` 0.889 → 5.051.
- edison, threshold: 0.1166 → 0.1285 (look 0), 0.1145 → 0.1104 (look 1) — within
  noise of pair.
  So the strength-1 delta is not an artefact of the pairwise synergy form: it
  survives a threshold form and roughly doubles under a stacked/quadratic bonus on
  the one cube with duplicate ids. None of the three forms touches the strength-0
  delta.

## Static diagnostics vs realized ranking

Static diagnostics are cube- and deal-independent (they depend only on the offset
sequence). Mean over the three rounds:

| schedule         | linear gap | squared gap | concave gap | top-1 gap | l2      | precedenceImbalance |
| ---------------- | ---------- | ----------- | ----------- | --------- | ------- | ------------------- |
| default          | 12.000     | 180.00      | 0.867       | 1.000     | 252.7   | 9.33                |
| exact            | **1.000**  | **17.67**   | **0.694**   | 1.000     | **2.0** | **4.67**            |
| exact-remapped   | 1.000      | 17.67       | 0.694       | 1.000     | 2.0     | 5.33                |
| reflected        | 1.667      | 48.00       | 0.712       | 1.000     | 7.3     | 6.00                |
| cyclic-reflected | 1.667      | 34.67       | 0.696       | 1.000     | 7.3     | 6.00                |
| xor              | 1.667      | 34.67       | 0.711       | 1.000     | 7.3     | 6.00                |

- linear `K−t`: prefers `exact` / `exact-remapped` (gap 1 vs default's 12).
- squared: prefers `exact`.
- concave `m/(m+1)`: prefers `exact` (0.694 vs default 0.867); `cyclic-reflected`
  0.696 is within 0.002.
- top-1 `1[m == K]`: **cannot rank** — gap 1.000 for every schedule and round.
  Every pack is first-picked at tick 0 and the diagnostic is indexed by offset, so
  exactly one offset scores; the value is schedule-invariant by construction.
- `l2` and `precedenceImbalance` also prefer `exact`.

Realized ranking on the primary metric (`meanWeak`, ordinary deal, look 0), higher
is better, all four cubes: `default` is first at both strength 0 and strength 1 in
every cube; the remaining five schedules lie within 0.006–0.039 of each other
(e.g. goat s0: default 21.831, then 21.713…21.707; edison s1: default 22.784, then
22.668…22.644). Look 1 changes the order among the other five, never `default`'s
place.

So all four curves and both refinements rank `exact` above `default` on static
grounds, while realized `meanWeak` ranks `default` above `exact` on all four cubes
at both strengths. The static linear gap that the shipped table minimises (1 vs 12)
is not monotone in the realized gap (exact 0.799 vs default 0.553). No static
f-curve reproduces the realized sign, so h1 (curve mismatch) is not supported by
these diagnostics; the curve that is insensitive to schedules is top-1, and the
strength-0 channel identified in (a) is pack value dispersion, which no weighting
of `W` measures.

## Reproduction

```
node scripts/rochester-synergy.mjs <cube> <db> 2000 > docs/galois/synergy/<out>.csv 2> docs/galois/synergy/<out>.meta.json
BALANCED_PACKS=1 SYNERGY_FN=quad SYNERGY_FN=threshold SEED_BASE=1
```

Cube inputs: `static/{goat,edison,demigamers-gx,generic-cube-magnum-opus}.csv`.
Note the generic cube's input is `static/generic-cube-magnum-opus.csv`; the file of
the same name in this directory is its result CSV.
