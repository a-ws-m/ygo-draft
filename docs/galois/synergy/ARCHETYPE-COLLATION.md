# Archetype focus: composition-preserving pools

## Current implementation (2026-12-24)

The pool targets the cube's original eligible-archetype share at every focus level.
For a pool of P cards from C expanded copies, of which A belong to eligible
archetypes, the target is round(P × A / C). An eligible archetype has at least
two distinct card IDs. All other copies are sampled uniformly without replacement
as generic cards.

Light, Standard and Heavy retain their support floors (3, 5 and 6 copies),
depth factors (2, 2.25 and 2.25) and weight jitter (0.4, 0.6 and 0.9).
All featured groups are selected by size-weighted random sampling, including capacity top-ups. The initial featured count is at least two when the support floors and proportional budget permit. The largest archetype has no guaranteed place. If its support floors cannot meet the target, a reachable-total
calculation considers every eligible group, allowing either zero or between its
support floor and full capacity. It picks the closest feasible total within the
available generic and archetype supply, preferring the lower total on a tie. At that total it prefers two or more supported groups when feasible.
Only if no full pool can satisfy the support floors are they reduced, one copy
at a time. Sampling remains distinct-first for featured groups. Standard transfers surplus copies to selected groups with five copies, at least three distinct available IDs and capacity for six, preserving the donor’s own support and six-copy commitment when applicable.

### Randomised selection and allocation comparison

2,000 seeds per cube, pool size and setting, using the same read-only D1 metadata snapshot, uniform sampling and both proportional selectors. Pool sizes 75, 120, 140 and 150, all focus levels, and ordinary random sampling give 280,000 pools. The complete [comparison](archetype-focus-comparison.csv) and [individual selection frequencies](archetype-focus-selection-frequencies.csv) use fractions from zero to one for rates. The strict commitment proxy is at least six copies and three distinct IDs. Isolated cards have no different card from their eligible archetype in the pool. Copy overlap is the sum of minimum per-ID multiplicities divided by pool size. Repeat rates measure card-name presence conditional on appearing in the first pool. Coverage counts eligible archetypes appearing at least once across the 2,000 seeds.

**Standard, 75 cards (Generic Magnum Opus):**

| Metric                                  |    Off | Previous | Revised |
| --------------------------------------- | -----: | -------: | ------: |
| Mean featured groups                    |  18.08 |     1.00 |    3.21 |
| Archfiend selection                     |  42.1% |   100.0% |    9.4% |
| Coverage                                |    167 |        1 |     167 |
| Fewer than two strict commitment groups | 100.0% |   100.0% |   39.6% |
| Isolated cards                          |  85.2% |     0.0% |    0.0% |
| Copy overlap                            |   2.5% |    26.0% |    2.7% |

**Standard, 150 cards:**

| Cube                     | Overlap off | Previous | Revised | <2 strict groups previous | Revised |
| ------------------------ | ----------: | -------: | ------: | ------------------------: | ------: |
| goat-cube                |       25.0% |    31.4% |   25.7% |                      1.9% |   20.4% |
| edison-cube              |       38.6% |    40.6% |   35.0% |                      0.0% |    0.0% |
| demigamers-gx-cube       |       12.5% |    18.8% |   14.9% |                     14.4% |    0.2% |
| dino-rabbit              |       41.9% |    47.8% |   38.4% |                      0.0% |    0.0% |
| generic-cube-magnum-opus |        4.9% |    13.3% |    5.4% |                      0.0% |    1.4% |

All 120,000 revised focus pools had exact proportional budgets, at least two eligible groups, zero isolated eligible copies and zero support-floor violations. The strict commitment proxy worsened on GOAT at Standard P=150, where small archetypes replace some of the previously guaranteed larger groups. Demigamers GX Standard P=120 improved from 35.5% to 0.7% of pools with fewer than two strict groups, and P=150 from 14.4% to 0.25%. The proxy does not measure actual drafting outcomes.

### Earlier proportional selection experiment (before removing the guaranteed core)

The research script now exercises the actual production selection function.
Run it with a local SQLite snapshot containing card IDs and archetype metadata:

```bash
for level in light standard heavy; do
  LEVEL=$level POOLS=120,140,150,180,240,360,480 node scripts/archetype-collation.mjs <local D1 sqlite> 100
done
```

The 2026-12-24 run used a read-only card metadata snapshot from production D1
and 100 seeds per cube, pool size and level (10,500 pools). For two players drafting
70 cards each with 15-card packs, P=150. Mean featured archetype counts and
archetype/generic allocations:

| Cube                | Archetype cards | Generic cards | Light K | Standard K | Heavy K |
| ------------------- | --------------: | ------------: | ------: | ---------: | ------: |
| GOAT                |              29 |           121 |     5.2 |        4.6 |     4.7 |
| Edison              |              60 |            90 |    10.0 |        5.2 |     4.5 |
| Demigamers GX       |              62 |            88 |    10.0 |        5.0 |     4.0 |
| Dino Rabbit         |              78 |            72 |    13.0 |        6.0 |     5.0 |
| Generic Magnum Opus |              39 |           111 |     6.0 |        3.6 |     3.0 |

Across all 105 cube/size/level combinations, minimum copy support was 100.0% and minimum distinct support was 100.0%. Maximum starvation was 0.0%.

## Historical research (superseded fixed-budget model)

The following results describe the previous absolute-budget model. The old prototype variants, tuning overrides, thresholds and commands do not describe the current runtime or research script.

### Archetype collation prototype (revision 2)

Two collation algorithms for the opt-in archetype-aware pool, run over the four
existing cubes plus the new `dino-rabbit` cube. The objective is **support and
cube fidelity**, not flat representation: any featured archetype gets enough
copies and distinct cards to support a player who commits early, and above that
floor the pool follows the cube author's own archetype shares. Dominant
archetypes are allowed to be large; there is no 8% cap.

Eligibility is `cards_a >= 2` distinct cards; budgets and quotas use expanded
copies. `None`/missing and size-1 archetypes are filler. A featured archetype
receives at least `min(s_a, m)` copies and `min(cards_a, 3)` distinct cards;
sampling is distinct-first. The commitment metric requires both
`min(copies, 6)` cards and `min(cards_a, 3)` distinct cards.

`K = floor(B / (m * kFactor))`. The tuned level presets are Light
`f=.50, m=3, kFactor=2, sigma=.4`, Standard `f=.65, m=5, kFactor=2.25, sigma=.6` (default), and
Heavy `f=.80, m=6, kFactor=2.25, sigma=.9`; `K_FACTOR=1` remains a research coverage
override. The top
`floor(K/3)` archetypes by cube size are always featured (the core set); the
remaining seats are weighted by jittered cube size. A capacity top-up adds
further archetypes when the selected set cannot hold the budget. Above the
support floors, shares are proportional to the featured cube sizes
(`alpha=1`); there is no hard cap. Filler fills the remainder.

Metrics: `support`/`distinct support` are asserted guarantees.
`starvation`/`distinct starvation` are realized under-support rates: a
pool-present eligible archetype is starved only if it has fewer than
`min(cube copies, m)` copies (or fewer than `min(cube distinct, 3)` distinct
cards), i.e. the cube could have supplied more and the pool withheld it. A
one-card/one-distinct cube archetype is filler and is not counted; a 2-copy
cube archetype with both copies in the pool is not starved, while one with only
one copy is. `TV` is total variation between pool and featured-cube
shares; `top ratio` is the cube's top archetype's pool share divided by its
featured-cube share; `commit` includes copies and distinct cards; `churn` is
1 - mean Jaccard of featured sets; `dom rel` is the share of drafts featuring
both of the two largest archetypes; `JS` is pairwise mixture distance.

Run:

```bash
# tuned default levels (Standard m=5/k2.25)
node scripts/archetype-collation.mjs <local D1 sqlite> 100
LEVEL=light node scripts/archetype-collation.mjs <local D1 sqlite> 100
LEVEL=heavy node scripts/archetype-collation.mjs <local D1 sqlite> 100

# coverage baseline
K_FACTOR=1 node scripts/archetype-collation.mjs <local D1 sqlite> 100

# pool-size validation
POOLS=120,140,180,240,360,480 node scripts/archetype-collation.mjs <local D1 sqlite> 100
```

## Tuning decision (2026-12-14)

Chosen presets:

- **Light:** `f=.50, m=3, kFactor=2, sigma=.4` (broad/shallow; unchanged).
- **Standard:** `f=.65, m=5, kFactor=2.25, sigma=.6` (default).
- **Heavy:** `f=.80, m=6, kFactor=2.25, sigma=.9` (deep/commit; opt-in).

`K = floor(B / (m * kFactor))`. The tuned Standard raises the copy floor from 4 to 5 and lowers K (2.25 vs 2); the tuned Heavy keeps `m=6` but lowers K. The level tables below are the pre-tuning baseline; the chosen numbers are here.

| level             | min commit (P120–180) | max TV |  2p K | 2p commit (Demigamers) |     2p TV |
| ----------------- | --------------------: | -----: | ----: | ---------------------: | --------: |
| Light m3/k2       |                 42.8% |  0.112 | 10–11 |             42.8–44.1% | .098–.112 |
| Standard m5/k2.25 |                 68.0% |  0.100 |   6–8 |             68.0–69.0% | .085–.092 |
| Heavy m6/k2.25    |                  100% |  0.128 |   7–8 |                   100% | .108–.116 |

Comparison with the pre-tuning presets:

- Standard base `m4/k2`: min commit **55.1%**, max TV **0.112**; tuned `m5/k2.25`: **68.0%**, **0.100**.
- Heavy base `m6/k2`: commit **100%**, max TV **0.142**; tuned `m6/k2.25`: **100%**, **0.128**.
- Heavy `m5/k2` was worse (70% / 0.147); Standard `m4/k2.5` was worse (62% / 0.105). The chosen variants dominate those.

2-player P=120/140 is the key case: Standard `m5/k2.25` gives K=6/8, Demigamers commitment 69/68% (up from 58/55%), TV .085/.092; Heavy gives K=7/8, 100% commitment, TV .108/.116 on Demigamers and .127/.128 on dino; Light gives K=10/11, 42–44% commitment but the broadest/shallowest mix. The Standard’s smaller K is the deliberate depth trade-off; churn/JS remain high. Heavy’s TV above 0.10 on Demigamers/dino is the documented deep/commit cost; Standard is the default.

## Coverage baseline — Standard (pre-tuning: m=4, K_FACTOR=1)

Level: f=0.65, m=4, sigma=0.6, K_FACTOR=1. `support`/`distinct support` are asserted guarantees; `starvation`/`distinct starvation` are realized under-support rates relative to the cube (0% here); `TV`/`top ratio` are cube fidelity; `commit` is the share of featured archetypes with at least min(copies, 6) cards; `churn` is 1 - mean Jaccard of featured sets; `JS` is mixture distance.

| cube |   P | option | tagged |   K | support | distinct support | starvation | distinct starve |  TV | top ratio | commit | churn | dom rel |  JS |
| ---- | --: | ------ | -----: | --: | ------: | ---------------: | ---------: | --------------: | --: | --------: | -----: | ----: | ------: | --: |

<!-- goat-cube: 31 eligible, 117 tagged copies, A_eff=23.9 -->

| goat-cube | 180 | option1 | 65.0% | 31.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.000 | 1.000 | 100.0% | 0.000 | 100.0% | 0.000 |
| goat-cube | 180 | option2 | 65.0% | 31.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.000 | 1.000 | 100.0% | 0.000 | 100.0% | 0.000 |
| goat-cube | 360 | option1 | 32.5% | 31.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.000 | 1.000 | 100.0% | 0.000 | 100.0% | 0.000 |
| goat-cube | 360 | option2 | 32.5% | 31.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.000 | 1.000 | 100.0% | 0.000 | 100.0% | 0.000 |

<!-- edison-cube: 27 eligible, 260 tagged copies, A_eff=19.2 -->

| edison-cube | 180 | option1 | 65.0% | 27.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.216 | 0.483 | 24.0% | 0.000 | 100.0% | 0.002 |
| edison-cube | 180 | option2 | 65.0% | 27.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.216 | 0.495 | 23.1% | 0.000 | 100.0% | 0.002 |
| edison-cube | 360 | option1 | 65.0% | 27.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.061 | 0.982 | 91.1% | 0.000 | 100.0% | 0.007 |
| edison-cube | 360 | option2 | 65.0% | 27.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.059 | 0.965 | 90.2% | 0.000 | 100.0% | 0.007 |

<!-- demigamers-gx-cube: 61 eligible, 494 tagged copies, A_eff=18.7 -->

| demigamers-gx-cube | 180 | option1 | 65.0% | 29.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.296 | 0.186 | 34.9% | 0.546 | 100.0% | 0.330 |
| demigamers-gx-cube | 180 | option2 | 65.0% | 29.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.298 | 0.148 | 3.8% | 0.173 | 100.0% | 0.095 |
| demigamers-gx-cube | 360 | option1 | 65.0% | 58.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.245 | 0.183 | 60.3% | 0.087 | 100.0% | 0.035 |
| demigamers-gx-cube | 360 | option2 | 65.0% | 58.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.249 | 0.171 | 60.8% | 0.072 | 100.0% | 0.024 |

<!-- dino-rabbit: 26 eligible, 345 tagged copies, A_eff=15.9 -->

| dino-rabbit | 180 | option1 | 65.0% | 26.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.258 | 0.439 | 53.8% | 0.000 | 100.0% | 0.002 |
| dino-rabbit | 180 | option2 | 65.0% | 26.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.258 | 0.458 | 54.0% | 0.000 | 100.0% | 0.002 |
| dino-rabbit | 360 | option1 | 65.0% | 26.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.095 | 0.900 | 68.0% | 0.000 | 100.0% | 0.014 |
| dino-rabbit | 360 | option2 | 65.0% | 26.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.098 | 0.950 | 68.6% | 0.000 | 100.0% | 0.016 |

<!-- generic-cube-magnum-opus: 167 eligible, 799 tagged copies, A_eff=102.9 -->

| generic-cube-magnum-opus | 180 | option1 | 65.0% | 29.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.206 | 0.486 | 37.1% | 0.729 | 100.0% | 0.504 |
| generic-cube-magnum-opus | 180 | option2 | 65.0% | 29.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.160 | 0.506 | 0.0% | 0.404 | 100.0% | 0.254 |
| generic-cube-magnum-opus | 360 | option1 | 65.0% | 58.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.176 | 0.446 | 51.6% | 0.634 | 100.0% | 0.383 |
| generic-cube-magnum-opus | 360 | option2 | 65.0% | 58.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.186 | 0.385 | 7.8% | 0.302 | 100.0% | 0.175 |

## Depth — Standard (pre-tuning: m=4, K_FACTOR=2)

Level: f=0.65, m=4, sigma=0.6, K_FACTOR=2. `support`/`distinct support` are asserted guarantees; `starvation`/`distinct starvation` are realized under-support rates relative to the cube (0% here); `TV`/`top ratio` are cube fidelity; `commit` is the share of featured archetypes with at least min(copies, 6) cards; `churn` is 1 - mean Jaccard of featured sets; `JS` is mixture distance.

| cube |   P | option | tagged |   K | support | distinct support | starvation | distinct starve |  TV | top ratio | commit | churn | dom rel |  JS |
| ---- | --: | ------ | -----: | --: | ------: | ---------------: | ---------: | --------------: | --: | --------: | -----: | ----: | ------: | --: |

<!-- goat-cube: 31 eligible, 117 tagged copies, A_eff=23.9 -->

| goat-cube | 180 | option1 | 65.0% | 31.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.000 | 1.000 | 100.0% | 0.000 | 100.0% | 0.000 |
| goat-cube | 180 | option2 | 65.0% | 31.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.000 | 1.000 | 100.0% | 0.000 | 100.0% | 0.000 |
| goat-cube | 360 | option1 | 32.5% | 31.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.000 | 1.000 | 100.0% | 0.000 | 100.0% | 0.000 |
| goat-cube | 360 | option2 | 32.5% | 31.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.000 | 1.000 | 100.0% | 0.000 | 100.0% | 0.000 |

<!-- edison-cube: 27 eligible, 260 tagged copies, A_eff=19.2 -->

| edison-cube | 180 | option1 | 65.0% | 14.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.098 | 1.003 | 68.0% | 0.528 | 100.0% | 0.254 |
| edison-cube | 180 | option2 | 65.0% | 14.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.101 | 0.990 | 67.9% | 0.233 | 100.0% | 0.093 |
| edison-cube | 360 | option1 | 65.0% | 27.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.061 | 0.982 | 91.1% | 0.000 | 100.0% | 0.007 |
| edison-cube | 360 | option2 | 65.0% | 27.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.059 | 0.965 | 90.2% | 0.000 | 100.0% | 0.007 |

<!-- demigamers-gx-cube: 61 eligible, 494 tagged copies, A_eff=18.7 -->

| demigamers-gx-cube | 180 | option1 | 65.0% | 14.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.110 | 0.876 | 59.1% | 0.705 | 100.0% | 0.289 |
| demigamers-gx-cube | 180 | option2 | 65.0% | 14.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.091 | 0.933 | 44.5% | 0.397 | 100.0% | 0.147 |
| demigamers-gx-cube | 360 | option1 | 65.0% | 29.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.104 | 0.965 | 68.2% | 0.545 | 100.0% | 0.198 |
| demigamers-gx-cube | 360 | option2 | 65.0% | 29.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.096 | 0.977 | 44.5% | 0.172 | 100.0% | 0.064 |

<!-- dino-rabbit: 26 eligible, 345 tagged copies, A_eff=15.9 -->

| dino-rabbit | 180 | option1 | 65.0% | 14.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.107 | 0.914 | 71.5% | 0.452 | 100.0% | 0.196 |
| dino-rabbit | 180 | option2 | 65.0% | 14.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.112 | 0.981 | 68.3% | 0.203 | 100.0% | 0.077 |
| dino-rabbit | 360 | option1 | 65.0% | 26.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.095 | 0.900 | 68.0% | 0.000 | 100.0% | 0.014 |
| dino-rabbit | 360 | option2 | 65.0% | 26.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.098 | 0.950 | 68.6% | 0.000 | 100.0% | 0.016 |

<!-- generic-cube-magnum-opus: 167 eligible, 799 tagged copies, A_eff=102.9 -->

| generic-cube-magnum-opus | 180 | option1 | 65.0% | 14.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.073 | 0.980 | 86.2% | 0.788 | 100.0% | 0.415 |
| generic-cube-magnum-opus | 180 | option2 | 65.0% | 14.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.100 | 0.951 | 87.9% | 0.425 | 100.0% | 0.231 |
| generic-cube-magnum-opus | 360 | option1 | 65.0% | 29.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.054 | 0.985 | 93.5% | 0.733 | 100.0% | 0.348 |
| generic-cube-magnum-opus | 360 | option2 | 65.0% | 29.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.096 | 0.956 | 72.1% | 0.411 | 100.0% | 0.200 |

## Depth — Light (pre-tuning: m=3, K_FACTOR=2)

Level: f=0.5, m=3, sigma=0.4, K_FACTOR=2. `support`/`distinct support` are asserted guarantees; `starvation`/`distinct starvation` are realized under-support rates relative to the cube (0% here); `TV`/`top ratio` are cube fidelity; `commit` is the share of featured archetypes with at least min(copies, 6) cards; `churn` is 1 - mean Jaccard of featured sets; `JS` is mixture distance.

| cube |   P | option | tagged |   K | support | distinct support | starvation | distinct starve |  TV | top ratio | commit | churn | dom rel |  JS |
| ---- | --: | ------ | -----: | --: | ------: | ---------------: | ---------: | --------------: | --: | --------: | -----: | ----: | ------: | --: |

<!-- goat-cube: 31 eligible, 117 tagged copies, A_eff=23.9 -->

| goat-cube | 180 | option1 | 50.0% | 19.6 | 100.0% | 100.0% | 0.0% | 0.0% | 0.010 | 0.987 | 96.7% | 0.359 | 100.0% | 0.119 |
| goat-cube | 180 | option2 | 44.9% | 15.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.000 | 1.000 | 100.0% | 0.214 | 100.0% | 0.069 |
| goat-cube | 360 | option1 | 32.5% | 31.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.000 | 1.000 | 100.0% | 0.000 | 100.0% | 0.000 |
| goat-cube | 360 | option2 | 32.5% | 31.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.000 | 1.000 | 100.0% | 0.000 | 100.0% | 0.000 |

<!-- edison-cube: 27 eligible, 260 tagged copies, A_eff=19.2 -->

| edison-cube | 180 | option1 | 50.0% | 15.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.081 | 1.035 | 46.3% | 0.493 | 100.0% | 0.211 |
| edison-cube | 180 | option2 | 50.0% | 15.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.076 | 1.025 | 46.4% | 0.178 | 100.0% | 0.061 |
| edison-cube | 360 | option1 | 50.0% | 27.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.073 | 1.046 | 46.0% | 0.000 | 100.0% | 0.010 |
| edison-cube | 360 | option2 | 50.0% | 27.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.073 | 1.007 | 45.3% | 0.000 | 100.0% | 0.010 |

<!-- demigamers-gx-cube: 61 eligible, 494 tagged copies, A_eff=18.7 -->

| demigamers-gx-cube | 180 | option1 | 50.0% | 15.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.104 | 0.865 | 41.4% | 0.675 | 100.0% | 0.272 |
| demigamers-gx-cube | 180 | option2 | 50.0% | 15.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.066 | 0.973 | 27.5% | 0.315 | 100.0% | 0.104 |
| demigamers-gx-cube | 360 | option1 | 50.0% | 30.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.095 | 0.941 | 46.3% | 0.527 | 100.0% | 0.193 |
| demigamers-gx-cube | 360 | option2 | 50.0% | 30.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.075 | 0.999 | 26.3% | 0.118 | 100.0% | 0.041 |

<!-- dino-rabbit: 26 eligible, 345 tagged copies, A_eff=15.9 -->

| dino-rabbit | 180 | option1 | 50.0% | 15.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.094 | 0.891 | 61.1% | 0.427 | 100.0% | 0.172 |
| dino-rabbit | 180 | option2 | 50.0% | 15.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.088 | 1.002 | 55.1% | 0.159 | 100.0% | 0.055 |
| dino-rabbit | 360 | option1 | 50.0% | 26.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.083 | 0.899 | 54.3% | 0.000 | 100.0% | 0.008 |
| dino-rabbit | 360 | option2 | 50.0% | 26.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.082 | 0.945 | 54.6% | 0.000 | 100.0% | 0.008 |

<!-- generic-cube-magnum-opus: 167 eligible, 799 tagged copies, A_eff=102.9 -->

| generic-cube-magnum-opus | 180 | option1 | 50.0% | 15.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.083 | 0.978 | 62.7% | 0.756 | 100.0% | 0.378 |
| generic-cube-magnum-opus | 180 | option2 | 50.0% | 15.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.073 | 1.018 | 49.3% | 0.311 | 100.0% | 0.141 |
| generic-cube-magnum-opus | 360 | option1 | 50.0% | 30.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.082 | 1.020 | 64.5% | 0.717 | 100.0% | 0.335 |
| generic-cube-magnum-opus | 360 | option2 | 50.0% | 30.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.078 | 1.011 | 48.3% | 0.299 | 100.0% | 0.123 |

## Depth — Heavy (pre-tuning: m=6, K_FACTOR=2)

Level: f=0.8, m=6, sigma=0.9, K_FACTOR=2. `support`/`distinct support` are asserted guarantees; `starvation`/`distinct starvation` are realized under-support rates relative to the cube (0% here); `TV`/`top ratio` are cube fidelity; `commit` is the share of featured archetypes with at least min(copies, 6) cards; `churn` is 1 - mean Jaccard of featured sets; `JS` is mixture distance.

| cube |   P | option | tagged |   K | support | distinct support | starvation | distinct starve |  TV | top ratio | commit | churn | dom rel |  JS |
| ---- | --: | ------ | -----: | --: | ------: | ---------------: | ---------: | --------------: | --: | --------: | -----: | ----: | ------: | --: |

<!-- goat-cube: 31 eligible, 117 tagged copies, A_eff=23.9 -->

| goat-cube | 180 | option1 | 65.0% | 31.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.000 | 1.000 | 100.0% | 0.000 | 100.0% | 0.000 |
| goat-cube | 180 | option2 | 65.0% | 31.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.000 | 1.000 | 100.0% | 0.000 | 100.0% | 0.000 |
| goat-cube | 360 | option1 | 32.5% | 31.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.000 | 1.000 | 100.0% | 0.000 | 100.0% | 0.000 |
| goat-cube | 360 | option2 | 32.5% | 31.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.000 | 1.000 | 100.0% | 0.000 | 100.0% | 0.000 |

<!-- edison-cube: 27 eligible, 260 tagged copies, A_eff=19.2 -->

| edison-cube | 180 | option1 | 80.0% | 12.1 | 100.0% | 100.0% | 0.0% | 0.0% | 0.056 | 0.988 | 100.0% | 0.562 | 100.0% | 0.270 |
| edison-cube | 180 | option2 | 80.0% | 12.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.097 | 0.948 | 100.0% | 0.331 | 100.0% | 0.143 |
| edison-cube | 360 | option1 | 72.2% | 27.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.000 | 1.000 | 100.0% | 0.000 | 100.0% | 0.000 |
| edison-cube | 360 | option2 | 72.2% | 27.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.000 | 1.000 | 100.0% | 0.000 | 100.0% | 0.000 |

<!-- demigamers-gx-cube: 61 eligible, 494 tagged copies, A_eff=18.7 -->

| demigamers-gx-cube | 180 | option1 | 80.0% | 12.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.127 | 0.865 | 100.0% | 0.701 | 100.0% | 0.284 |
| demigamers-gx-cube | 180 | option2 | 80.0% | 12.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.128 | 0.855 | 100.0% | 0.493 | 100.0% | 0.219 |
| demigamers-gx-cube | 360 | option1 | 80.0% | 24.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.075 | 0.966 | 100.0% | 0.594 | 100.0% | 0.203 |
| demigamers-gx-cube | 360 | option2 | 80.0% | 24.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.095 | 0.918 | 100.0% | 0.342 | 100.0% | 0.125 |

<!-- dino-rabbit: 26 eligible, 345 tagged copies, A_eff=15.9 -->

| dino-rabbit | 180 | option1 | 80.0% | 12.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.137 | 0.929 | 100.0% | 0.498 | 100.0% | 0.246 |
| dino-rabbit | 180 | option2 | 80.0% | 12.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.153 | 0.964 | 100.0% | 0.203 | 100.0% | 0.101 |
| dino-rabbit | 360 | option1 | 80.0% | 24.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.085 | 0.936 | 100.0% | 0.128 | 100.0% | 0.038 |
| dino-rabbit | 360 | option2 | 80.0% | 24.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.090 | 0.975 | 100.0% | 0.086 | 100.0% | 0.027 |

<!-- generic-cube-magnum-opus: 167 eligible, 799 tagged copies, A_eff=102.9 -->

| generic-cube-magnum-opus | 180 | option1 | 80.0% | 13.5 | 100.0% | 100.0% | 0.0% | 0.0% | 0.030 | 0.966 | 100.0% | 0.756 | 100.0% | 0.392 |
| generic-cube-magnum-opus | 180 | option2 | 80.0% | 12.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.074 | 0.856 | 100.0% | 0.610 | 82.0% | 0.386 |
| generic-cube-magnum-opus | 360 | option1 | 80.0% | 31.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.012 | 0.979 | 100.0% | 0.680 | 100.0% | 0.313 |
| generic-cube-magnum-opus | 360 | option2 | 75.7% | 24.0 | 100.0% | 100.0% | 0.0% | 0.0% | 0.000 | 1.000 | 100.0% | 0.558 | 100.0% | 0.271 |

## Pool-size validation (pre-tuning: Option 1, Standard, m=4, K_FACTOR=2)

Support and distinct support were 100%, and starvation/distinct starvation 0%,
at every pool size. The table shows the scale/fidelity/variety trade-off; it is
the evidence for the sparse-cube warning, the K scaling and the 2-player sizes.

| cube                     |   P |    K | tagged |    TV |   top | commit | churn |    JS |
| ------------------------ | --: | ---: | -----: | ----: | ----: | -----: | ----: | ----: |
| goat-cube                | 120 | 15.4 |  65.0% | 0.016 | 0.991 |  94.6% | 0.376 | 0.132 |
| goat-cube                | 140 | 19.6 |  65.0% | 0.009 | 0.989 |  97.7% | 0.315 | 0.102 |
| goat-cube                | 180 | 31.0 |  65.0% | 0.000 | 1.000 | 100.0% | 0.000 | 0.000 |
| goat-cube                | 240 | 31.0 |  48.7% | 0.000 | 1.000 | 100.0% | 0.000 | 0.000 |
| goat-cube                | 360 | 31.0 |  32.5% | 0.000 | 1.000 | 100.0% | 0.000 | 0.000 |
| goat-cube                | 480 | 31.0 |  24.4% | 0.000 | 1.000 | 100.0% | 0.000 | 0.000 |
| edison-cube              | 120 |  9.0 |  65.0% | 0.096 | 0.975 |  70.4% | 0.620 | 0.335 |
| edison-cube              | 140 | 11.0 |  65.0% | 0.101 | 0.974 |  68.0% | 0.604 | 0.323 |
| edison-cube              | 180 | 14.0 |  65.0% | 0.098 | 1.003 |  68.0% | 0.528 | 0.254 |
| edison-cube              | 240 | 19.0 |  65.0% | 0.095 | 1.036 |  65.7% | 0.373 | 0.150 |
| edison-cube              | 360 | 27.0 |  65.0% | 0.061 | 0.982 |  91.1% | 0.000 | 0.007 |
| edison-cube              | 480 | 27.0 |  54.2% | 0.000 | 1.000 | 100.0% | 0.000 | 0.000 |
| demigamers-gx-cube       | 120 |  9.0 |  65.0% | 0.106 | 0.888 |  57.9% | 0.722 | 0.278 |
| demigamers-gx-cube       | 140 | 11.0 |  65.0% | 0.109 | 0.873 |  55.1% | 0.732 | 0.304 |
| demigamers-gx-cube       | 180 | 14.0 |  65.0% | 0.110 | 0.876 |  59.1% | 0.705 | 0.289 |
| demigamers-gx-cube       | 240 | 19.0 |  65.0% | 0.109 | 0.904 |  63.1% | 0.641 | 0.252 |
| demigamers-gx-cube       | 360 | 29.0 |  65.0% | 0.104 | 0.965 |  68.2% | 0.545 | 0.198 |
| demigamers-gx-cube       | 480 | 39.0 |  65.0% | 0.094 | 0.975 |  77.4% | 0.431 | 0.139 |
| dino-rabbit              | 120 |  9.0 |  65.0% | 0.111 | 0.977 |  77.7% | 0.593 | 0.324 |
| dino-rabbit              | 140 | 11.0 |  65.0% | 0.112 | 0.908 |  73.1% | 0.549 | 0.290 |
| dino-rabbit              | 180 | 14.0 |  65.0% | 0.107 | 0.914 |  71.5% | 0.452 | 0.196 |
| dino-rabbit              | 240 | 19.0 |  65.0% | 0.108 | 0.864 |  66.7% | 0.328 | 0.111 |
| dino-rabbit              | 360 | 26.0 |  65.0% | 0.095 | 0.900 |  68.0% | 0.000 | 0.014 |
| dino-rabbit              | 480 | 26.0 |  65.0% | 0.058 | 0.981 |  94.9% | 0.000 | 0.007 |
| generic-cube-magnum-opus | 120 |  9.0 |  65.0% | 0.084 | 0.979 |  82.8% | 0.771 | 0.393 |
| generic-cube-magnum-opus | 140 | 11.0 |  65.0% | 0.080 | 0.988 |  84.1% | 0.803 | 0.441 |
| generic-cube-magnum-opus | 180 | 14.0 |  65.0% | 0.073 | 0.980 |  86.2% | 0.788 | 0.415 |
| generic-cube-magnum-opus | 240 | 19.0 |  65.0% | 0.079 | 0.971 |  84.6% | 0.752 | 0.375 |
| generic-cube-magnum-opus | 360 | 29.0 |  65.0% | 0.054 | 0.985 |  93.5% | 0.733 | 0.348 |
| generic-cube-magnum-opus | 480 | 39.1 |  65.0% | 0.033 | 0.977 |  98.3% | 0.688 | 0.305 |

- **`K` scales with P.** Standard depth gives K≈9 at P=120, 11 at 140, 14 at 180, 19 at 240, 29 at 360 and 39 at 480 on the large cubes. GOAT at P=120/140 is the exception (K≈15.4/19.6): the small selected archetypes cannot absorb the budget, so the capacity top-up adds cheap clusters.
- **P=120 and P=140 are the typical 2-player pools.** They give the most membership/mixture variety (Edison churn .60–.62, Demigamers .72–.73, generic .77–.80; JS .30–.44), with K=9/11 and tagged 65%. GOAT remains a real subset at those sizes (K≈15.4/19.6); it only goes all-in at P=180. Demigamers commitment is 55.1–57.9%, so Heavy is the 2-player option if early commitment matters. The sparse warning starts at GOAT P>=180; the 120/140 pools do not trigger it.
- **`tagged` follows `f` until the cube supply binds.** GOAT reaches the budget at P=180 (S=117) and then falls to 48.7/32.5/24.4%; Edison saturates at P=480 (54.2%). The other cubes stay at 65% through 480.
- **Commitment rises with P.** Demigamers 58→77%, dino 78→95%, generic 83→98%, Edison 70→100% at saturation. TV stays ~0.09–0.11 on the floor-bound cubes and 0 where all copies are included; top ratio stays 0.86–1.00.
- **Churn/JS fall as the pool grows.** Edison churn .62→0 and JS .335→0; dino .59→0 and JS .324→.007; Demigamers/generic stay higher. Small pools are the variety regime; large pools converge to all-featured/consistency.
- **Breakpoints for the warning.** GOAT at Standard P>=180 and Edison/dino at P>=360 are all-featured or saturated; the setup UI should warn there and recommend Light/off. Add P=60/720 to the test matrix where the cube supply allows; P=120/140 are required 2-player cases.

## Findings

- **Pool size changes the regime.** K scales roughly with P (9 at 120, 11 at 140, 14 at 180, then 19/29/39); 120/140 are the typical 2-player pools, with the most variety and lower commitment. Tagged follows the level until the cube saturates; commitment rises and churn/JS fall as the pool includes more/all archetypes. The sparse-cube warning is tied to these breakpoints; see the pool-size section.
- **Construction guarantees hold.** `support = 100%`, `distinct support = 100%`, `starvation = 0%`, `distinct starvation = 0%` on every cube, level, and option. Starvation is relative: a pool-present eligible archetype is starved only if it has fewer than `min(cube copies, m)` copies (or fewer than `min(cube distinct, 3)` distinct cards), i.e. the cube could have supplied more and the pool withheld it. A one-card/one-distinct cube archetype is filler and is not counted; a 2-copy cube archetype with both copies in the pool is not starved, while one with only one copy is. Distinct-first sampling gives each featured archetype as many different cards as the cube and budget allow; the commitment check requires copies _and_ distinct cards.
- **Coverage vs depth.** At Standard P=180, Option 1 with `K=B/m` is too shallow: K 26–29, TV 0.21–0.30, top ratio 0.19–0.52, commitment 24–54%. With `K=B/(2m)` it is K=14, TV 0.07–0.11, top ratio 0.88–1.00, commitment 59–86%. Depth is the default; coverage remains available as `K_FACTOR=1` for comparison.
- **Core set.** Always featuring the top `floor(K/3)` archetypes raises dominant reliability (both of the two largest featured) to **100%** on every cube/level. Without the core, the K=14 runs left the top pair at 69–81%. The supporting cast still churns.
- **GOAT** has only 117 eligible copies. Standard/Heavy are saturated and all-in at P=180/360 (TV 0, JS 0); Light P=180 gives a real subset (K≈19.6, 50% tagged, JS 0.119), while P=360 is all-in. Document GOAT as the consistency-mode cube, not a bug.
- **Edison.** Standard P=180: K=14, TV 0.098, top ratio 1.003, commitment 68.0%, churn 0.528, JS 0.254; P=360 all 27, TV 0.061, top 0.982, commitment 91.1%. Heavy P=180: K=12, TV 0.056, top 0.988, commitment 100%.
- **Demigamers.** Standard P=180: K=14, TV 0.110, top ratio 0.876, commitment 59.1%, churn 0.705, JS 0.289; P=360 K=29, TV 0.104, top 0.965, commitment 68.2%. Heavy P=180: K=12, TV 0.127, top 0.865, commitment 100%. HERO is no longer capped; the top ratio/TV are measured against its 18.4% cube share. Heavy's TV slightly exceeds 0.10 because the `m=6` floors bind.
- **dino-rabbit.** Standard P=180: K=14 (subset of 26), TV 0.107, top 0.914, commitment 71.5%, churn 0.452, JS 0.196; P=360 all 26, TV 0.095, top 0.900, commitment 68.0%, JS 0.014. Heavy P=180: K=12, TV 0.137, commitment 100%; P=360 K=24, TV 0.085.
- **generic.** Standard P=180: K=14 (of 167), TV 0.073, top 0.980, commitment 86.2%, churn 0.788, JS 0.415; P=360 K=29, TV 0.054, top 0.985, commitment 93.5%, churn 0.733. This is the many-archetype subset case: the supporting cast churns heavily while the top core is reliable.
- **Option 1 vs Option 2.** The revised Option 2 (floor-cost greedy) matches fidelity but has much lower churn/JS and often lower commitment (e.g. Demigamers Standard P=180: 44.5% vs 59.1%) because its featured set follows a deterministic weight order. Option 1 is the default; the original concave Option 2 is invalid under the support objective.
- **Recommendation.** Option 1 with the support floors, `K=B/(2m)` depth, top-`floor(K/3)` core, capacity top-up, `alpha=1`, distinct-first sampling, no cap, filler fill. Standard default; Light for broad/shallow (GOAT/Edison at small P); Heavy for deep/commitment (accept the TV above 0.10 where the floors bind). `K_FACTOR=1` is a research/contrast mode only.

## Data note

Eligibility uses distinct cards (`cards_a >= 2`); quotas and budget use expanded
copies. The new `static/dino-rabbit.csv` has 296 unique cards / 666 copies and
26 eligible archetypes (HERO 37, Hieratic 29, Wind-Up 28, Evolsaur 27,
Inzektor 26, Lightsworn/Dark World 25). HERO is 10.7% of its eligible copies;
Demigamers HERO is 18.4%.

## Promotion plan

**Scope.** Opt-in at draft setup, all draft modes, web-first. The client
`buildDraftPayload`/`processCardPool` builds the pool; the server validation is
unchanged; the resulting cube is the source of truth.

**Algorithm.** Option 1: support floors `m=3/5/6`, jitter `sigma=.4/.6/.9`, depth `K=B/(m*kFactor)` with `kFactor=2/2.25/2.25`, core
`floor(K/3)`, capacity top-up, `alpha=1`, distinct-first, no cap, filler.
Standard default; Light broad/shallow; Heavy narrow/deep.

**Status: implemented** on `feat/archetype-collation` — `7447064` (module,
`draftCreator` integration, tests) and `569558f` (UI, warning); see the shipped
notes below.

**UI.** `ArchetypeCollation.svelte` adds the "Archetype focus" checkbox and
Light/Standard/Heavy selector (Standard default) with the Tooltip hint, shown
for every draft mode. The shipped hint reads: "Archetype focus builds the pool
around a chosen set of archetypes. Each featured archetype gets enough cards to
build around, so a player who commits early is less likely to be starved. Light
shows more archetypes with fewer cards each; Standard balances breadth and
depth; Heavy shows fewer archetypes with more cards each. Distinct cards come
first, and dominant archetypes stay as prominent as they are in the cube."
`DraftForm` owns `useArchetypeCollation`/`archetypeLevel`, sessionStorage, the
rarity mutual-exclusion validation and the payload; `draftCreator` applies it in
`processCardPool` for every method; `createDraft` takes the trailing
`archetypeCollation` argument.

**Sparse-archetype warning.** Shipped as a non-blocking
`Alert variant="warning"` in the existing warning area (not `optionErrorMessage`;
Start stays enabled) when `archetypeCollationStatus` reports `saturated` or
`allFeatured`. The few-archetype copy is: "This cube has few enough archetype
cards that {Light/Standard/Heavy} will feature every archetype rather than a
subset. Choose Light for more variety, or turn Archetype focus off." A cube
with no eligible archetypes gets a distinct "Archetype focus has nothing to
feature" message. The block also shows the eligible copies/archetypes. GOAT at
Standard P>=180 and Edison/dino at P>=360 are the common cases; 2-player
P=120/140 do not trigger.

**Rarity and extra deck.** Archetype and rarity are mutually exclusive in v1
(`RarityDistribution` disables its checkbox while archetype focus is on, and
validation catches a restored conflict). Archetype focus composes with "move
extra deck to end": the pool is selected first, extra-deck cards move last.

**Pool size.** `K=B/(m*kFactor)` and the floors scale with P. The shipped tests
cover P=24/60/120/140/180/240/360/480, including the 2-player 120/140 cases and
the tiny-pool cap.

**Tests and gate.** Pure `selectArchetypePool` with injectable RNG:
support/distinct/starvation, one-card/one-distinct, all-one-archetype,
all-filler, P sweep, deterministic seed, the status/warning conditions, the
`draftCreator` payload/precedence. 19 tests; the full unit suite 146;
`svelte-check` 0/0; Svelte autofixer clean; prettier/eslint; `pnpm build`;
`pnpm test:realtime` ALL PASS (locally seeded, no upstream scrape). No server
change; the UI has no unit test.

**Rollout.** Opt-in, web-first. Discord is a follow-up: `payloadCube` needs
`apiData.archetype`. No seed is persisted; no server-side re-derivation.
Follow-ups: per-level `Tabs` testids; the Playwright screenshot baseline if the
setup-page control shifts it.

**Resolved decisions.** The Standard/Heavy depth-vs-fidelity tuning is settled:
Standard `m=5, kFactor=2.25` (default), Heavy `m=6, kFactor=2.25`, Light
`m=3, kFactor=2` (see the tuning section). The product choices (rarity
exclusivity, Standard default, the GOAT hint, the 6/3 commitment target) are
accepted.

**Non-goals.** Option 2 in the app; a hard per-archetype cap; server-side
re-derivation; persisted seeds; rarity composition in v1; physical pack
collation (future).
