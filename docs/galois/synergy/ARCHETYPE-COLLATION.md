# Archetype collation prototype

Two candidate algorithms for the opt-in archetype-aware pool collation, run over
the four existing cubes plus the new `dino-rabbit` cube. **This report is the
no-hard-cap run** (`cap = floor(P/4)`); the 8% HERO figure is a diagnostic, not an
algorithm constraint.

Eligibility is `cards_a >= 2` distinct cards; budget/quotas use expanded copies.
Option 1 is weighted subset + tilted quota + small-full + spill/fill. Option 2 is
concave-utility greedy knapsack + fill. Levels: Light `f=.50, m=3, sigma=.4`;
Standard `f=.65, m=4, sigma=.6`; Heavy `f=.80, m=6, sigma=.9`.

Run:

```bash
node scripts/archetype-collation.mjs <local D1 sqlite> 100
LEVEL=heavy node scripts/archetype-collation.mjs <local D1 sqlite> 100
```

## Standard

Level: f=0.65, m=4, sigma=0.6. `tagged` is the achieved tagged share; `K1`/`K2` are archetypes with >=1/>=2 cards; `small full` is the share of selected small (<=5 distinct) archetypes receiving all copies.

| cube |   P | option | tagged |  K1 |  K2 | small full |  JS | max share | HERO mean | HERO cap |
| ---- | --: | ------ | -----: | --: | --: | ---------: | --: | --------: | --------: | -------: |

<!-- goat-cube: 31 eligible, 117 tagged copies, S=117, A_eff=23.9, alpha=0.479 -->

| goat-cube | 180 | option1 | 65.0% | 31.0 | 31.0 | 100.0% | 0.000 | 5.0% | - | - |
| goat-cube | 180 | option2 | 65.0% | 31.0 | 31.0 | 100.0% | 0.000 | 5.0% | - | - |
| goat-cube | 360 | option1 | 32.5% | 31.0 | 31.0 | 100.0% | 0.000 | 2.5% | - | - |
| goat-cube | 360 | option2 | 32.5% | 31.0 | 31.0 | 100.0% | 0.000 | 2.5% | - | - |

<!-- edison-cube: 27 eligible, 260 tagged copies, S=260, A_eff=19.2, alpha=0.474 -->

| edison-cube | 180 | option1 | 65.0% | 27.0 | 27.0 | 100.0% | 0.008 | 5.6% | 1.5% | 100.0% |
| edison-cube | 180 | option2 | 65.0% | 27.0 | 27.0 | 44.1% | 0.024 | 4.0% | 2.5% | 100.0% |
| edison-cube | 360 | option1 | 65.0% | 27.0 | 27.0 | 100.0% | 0.006 | 5.7% | 4.0% | 100.0% |
| edison-cube | 360 | option2 | 65.0% | 27.0 | 27.0 | 99.8% | 0.005 | 5.5% | 4.2% | 100.0% |

<!-- demigamers-gx-cube: 61 eligible, 494 tagged copies, S=494, A_eff=18.7, alpha=0.473 -->

| demigamers-gx-cube | 180 | option1 | 65.0% | 29.0 | 29.0 | 100.0% | 0.463 | 6.2% | 5.4% | 90.0% |
| demigamers-gx-cube | 180 | option2 | 65.0% | 61.0 | 43.6 | 28.1% | 0.050 | 2.0% | 1.0% | 100.0% |
| demigamers-gx-cube | 360 | option1 | 65.0% | 58.0 | 58.0 | 100.0% | 0.055 | 3.9% | 3.8% | 100.0% |
| demigamers-gx-cube | 360 | option2 | 65.0% | 61.0 | 61.0 | 90.4% | 0.018 | 2.2% | 1.3% | 100.0% |

<!-- dino-rabbit: 26 eligible, 345 tagged copies, S=345, A_eff=15.9, alpha=0.468 -->

| dino-rabbit | 180 | option1 | 65.0% | 26.0 | 26.0 | 100.0% | 0.011 | 5.0% | 2.3% | 100.0% |
| dino-rabbit | 180 | option2 | 65.0% | 26.0 | 26.0 | 55.7% | 0.022 | 4.3% | 2.7% | 100.0% |
| dino-rabbit | 360 | option1 | 65.0% | 26.0 | 26.0 | 100.0% | 0.014 | 6.1% | 4.8% | 100.0% |
| dino-rabbit | 360 | option2 | 65.0% | 26.0 | 26.0 | 99.7% | 0.013 | 5.9% | 4.3% | 100.0% |

<!-- generic-cube-magnum-opus: 167 eligible, 799 tagged copies, S=799, A_eff=102.9, alpha=0.495 -->

| generic-cube-magnum-opus | 180 | option1 | 65.0% | 29.0 | 29.0 | 100.0% | 0.790 | 5.1% | 0.5% | 100.0% |
| generic-cube-magnum-opus | 180 | option2 | 65.0% | 110.4 | 6.6 | 2.6% | 0.347 | 1.1% | 0.4% | 100.0% |
| generic-cube-magnum-opus | 360 | option1 | 65.0% | 58.0 | 58.0 | 100.0% | 0.602 | 2.9% | 0.5% | 100.0% |
| generic-cube-magnum-opus | 360 | option2 | 65.0% | 162.9 | 65.9 | 19.6% | 0.072 | 0.8% | 0.4% | 100.0% |

## Light

Level: f=0.5, m=3, sigma=0.4. `tagged` is the achieved tagged share; `K1`/`K2` are archetypes with >=1/>=2 cards; `small full` is the share of selected small (<=5 distinct) archetypes receiving all copies.

| cube |   P | option | tagged |  K1 |  K2 | small full |  JS | max share | HERO mean | HERO cap |
| ---- | --: | ------ | -----: | --: | --: | ---------: | --: | --------: | --------: | -------: |

<!-- goat-cube: 31 eligible, 117 tagged copies, S=117, A_eff=23.9, alpha=0.479 -->

| goat-cube | 180 | option1 | 50.0% | 30.0 | 30.0 | 100.0% | 0.035 | 2.8% | - | - |
| goat-cube | 180 | option2 | 50.0% | 31.0 | 31.0 | 85.8% | 0.007 | 2.8% | - | - |
| goat-cube | 360 | option1 | 32.5% | 31.0 | 31.0 | 100.0% | 0.000 | 2.5% | - | - |
| goat-cube | 360 | option2 | 32.5% | 31.0 | 31.0 | 100.0% | 0.000 | 2.5% | - | - |

<!-- edison-cube: 27 eligible, 260 tagged copies, S=260, A_eff=19.2, alpha=0.474 -->

| edison-cube | 180 | option1 | 61.1% | 27.0 | 27.0 | 100.0% | 0.000 | 5.6% | 1.1% | 100.0% |
| edison-cube | 180 | option2 | 50.0% | 27.0 | 27.0 | 16.9% | 0.018 | 2.7% | 1.8% | 100.0% |
| edison-cube | 360 | option1 | 50.0% | 27.0 | 27.0 | 100.0% | 0.007 | 3.4% | 2.5% | 100.0% |
| edison-cube | 360 | option2 | 50.0% | 27.0 | 27.0 | 91.8% | 0.006 | 3.2% | 2.5% | 100.0% |

<!-- demigamers-gx-cube: 61 eligible, 494 tagged copies, S=494, A_eff=18.7, alpha=0.473 -->

| demigamers-gx-cube | 180 | option1 | 50.0% | 30.0 | 30.0 | 100.0% | 0.466 | 3.9% | 3.5% | 100.0% |
| demigamers-gx-cube | 180 | option2 | 50.0% | 61.0 | 28.8 | 13.1% | 0.042 | 1.2% | 0.8% | 100.0% |
| demigamers-gx-cube | 360 | option1 | 50.0% | 60.0 | 60.0 | 100.0% | 0.022 | 2.2% | 2.2% | 100.0% |
| demigamers-gx-cube | 360 | option2 | 50.0% | 61.0 | 61.0 | 70.1% | 0.015 | 1.3% | 0.9% | 100.0% |

<!-- dino-rabbit: 26 eligible, 345 tagged copies, S=345, A_eff=15.9, alpha=0.468 -->

| dino-rabbit | 180 | option1 | 58.3% | 26.0 | 26.0 | 100.0% | 0.000 | 5.0% | 1.1% | 100.0% |
| dino-rabbit | 180 | option2 | 50.0% | 26.0 | 26.0 | 34.4% | 0.015 | 2.8% | 2.0% | 100.0% |
| dino-rabbit | 360 | option1 | 50.0% | 26.0 | 26.0 | 100.0% | 0.007 | 3.6% | 3.1% | 100.0% |
| dino-rabbit | 360 | option2 | 50.0% | 26.0 | 26.0 | 96.0% | 0.006 | 3.4% | 2.7% | 100.0% |

<!-- generic-cube-magnum-opus: 167 eligible, 799 tagged copies, S=799, A_eff=102.9, alpha=0.495 -->

| generic-cube-magnum-opus | 180 | option1 | 50.1% | 30.0 | 30.0 | 100.0% | 0.799 | 2.9% | 0.3% | 100.0% |
| generic-cube-magnum-opus | 180 | option2 | 50.0% | 90.0 | 0.0 | 0.0% | 0.461 | 0.6% | 0.3% | 100.0% |
| generic-cube-magnum-opus | 360 | option1 | 50.0% | 60.0 | 60.0 | 100.0% | 0.613 | 1.5% | 0.3% | 100.0% |
| generic-cube-magnum-opus | 360 | option2 | 50.0% | 163.3 | 16.7 | 4.8% | 0.042 | 0.6% | 0.3% | 100.0% |

## Heavy

Level: f=0.8, m=6, sigma=0.9. `tagged` is the achieved tagged share; `K1`/`K2` are archetypes with >=1/>=2 cards; `small full` is the share of selected small (<=5 distinct) archetypes receiving all copies.

| cube |   P | option | tagged |  K1 |  K2 | small full |  JS | max share | HERO mean | HERO cap |
| ---- | --: | ------ | -----: | --: | --: | ---------: | --: | --------: | --------: | -------: |

<!-- goat-cube: 31 eligible, 117 tagged copies, S=117, A_eff=23.9, alpha=0.479 -->

| goat-cube | 180 | option1 | 65.0% | 31.0 | 31.0 | 100.0% | 0.000 | 5.0% | - | - |
| goat-cube | 180 | option2 | 65.0% | 31.0 | 31.0 | 100.0% | 0.000 | 5.0% | - | - |
| goat-cube | 360 | option1 | 32.5% | 31.0 | 31.0 | 100.0% | 0.000 | 2.5% | - | - |
| goat-cube | 360 | option2 | 32.5% | 31.0 | 31.0 | 100.0% | 0.000 | 2.5% | - | - |

<!-- edison-cube: 27 eligible, 260 tagged copies, S=260, A_eff=19.2, alpha=0.474 -->

| edison-cube | 180 | option1 | 80.0% | 24.0 | 24.0 | 100.0% | 0.119 | 6.7% | 3.7% | 99.0% |
| edison-cube | 180 | option2 | 80.0% | 27.0 | 27.0 | 65.8% | 0.036 | 6.2% | 3.5% | 100.0% |
| edison-cube | 360 | option1 | 72.2% | 27.0 | 27.0 | 100.0% | 0.000 | 6.4% | 4.7% | 100.0% |
| edison-cube | 360 | option2 | 72.2% | 27.0 | 27.0 | 100.0% | 0.000 | 6.4% | 4.7% | 100.0% |

<!-- demigamers-gx-cube: 61 eligible, 494 tagged copies, S=494, A_eff=18.7, alpha=0.473 -->

| demigamers-gx-cube | 180 | option1 | 80.0% | 24.0 | 24.0 | 100.0% | 0.532 | 10.6% | 8.1% | 40.0% |
| demigamers-gx-cube | 180 | option2 | 80.0% | 60.8 | 47.8 | 44.1% | 0.072 | 3.1% | 1.3% | 100.0% |
| demigamers-gx-cube | 360 | option1 | 80.0% | 48.0 | 48.0 | 100.0% | 0.163 | 6.9% | 6.6% | 76.0% |
| demigamers-gx-cube | 360 | option2 | 80.0% | 61.0 | 61.0 | 96.1% | 0.025 | 3.4% | 2.0% | 100.0% |

<!-- dino-rabbit: 26 eligible, 345 tagged copies, S=345, A_eff=15.9, alpha=0.468 -->

| dino-rabbit | 180 | option1 | 80.0% | 24.0 | 24.0 | 100.0% | 0.082 | 6.5% | 4.6% | 99.0% |
| dino-rabbit | 180 | option2 | 80.0% | 26.0 | 26.0 | 72.8% | 0.036 | 6.7% | 3.8% | 100.0% |
| dino-rabbit | 360 | option1 | 80.0% | 26.0 | 26.0 | 100.0% | 0.015 | 8.0% | 6.7% | 74.0% |
| dino-rabbit | 360 | option2 | 80.0% | 26.0 | 26.0 | 99.9% | 0.016 | 7.9% | 6.5% | 76.0% |

<!-- generic-cube-magnum-opus: 167 eligible, 799 tagged copies, S=799, A_eff=102.9, alpha=0.495 -->

| generic-cube-magnum-opus | 180 | option1 | 80.0% | 24.8 | 24.8 | 100.0% | 0.777 | 9.9% | 0.6% | 100.0% |
| generic-cube-magnum-opus | 180 | option2 | 80.0% | 112.4 | 29.3 | 12.1% | 0.356 | 1.6% | 0.5% | 100.0% |
| generic-cube-magnum-opus | 360 | option1 | 80.0% | 49.8 | 49.8 | 100.0% | 0.591 | 5.5% | 0.8% | 100.0% |
| generic-cube-magnum-opus | 360 | option2 | 80.0% | 157.9 | 95.9 | 35.8% | 0.117 | 1.3% | 0.5% | 100.0% |

## Findings

- **Option 1 vs Option 2.** Option 1 keeps every selected archetype at `>=2` cards (`K2 = K1`) and gives selected small archetypes all their copies (100%). Option 2 leaves many singleton archetypes (generic Light: `K1=90`, `K2=0`; Standard: `K1=110`, `K2=6.6`) and fails small-full on Edison/generic. Option 1 also produces more per-draft mixture variety (higher JS) on Demigamers, generic, and Heavy Edison.
- **Option 2's advantage** is breadth and lower flagship concentration: it can include all eligible archetypes (e.g. Demigamers 61) and keeps HERO lower at Heavy (1.3% mean, 100% under 8%), but most of that breadth is one-card representation and it does not satisfy the small-full rule.
- **GOAT** has 31 eligible archetypes but only **117 eligible copies** after excluding size-1 archetypes. At Standard (`f=.65`, `P=180`) the budget is already 117, so both options are all-in and JS is 0; Light (`f=.50`) lets Option 1 select 30 with JS 0.035. The oracle's “all-in at `P >= 206`” threshold is lower here because eligible copies are 117, not 134.
- **Edison at Light** has `B=90`, but the selected small archetypes' full copies cost 110, so Option 1's achieved tagged share is 61.1%: the small-full rule wins over the 50% budget. At Standard/Heavy the budget is met. Heavy Option 1 gives JS 0.119 (the only Edison configuration above the 0.08 threshold) with K=24 and small-full 100%.
- **Demigamers flagship.** Without a hard cap, Option 1 Heavy has HERO at 8.1% mean and only 40% of drafts under 8%; Standard is 5.4% mean / 90% under. Option 2 keeps HERO lower (1.3% / 100%) but with much less meaningful coverage. The 8% threshold was an oracle **metric**, not an algorithm rule; the prototype uses the `floor(P/4)` guard and reports HERO share/cap as a diagnostic. A dominance guard should be an explicit knob if wanted.
- **dino-rabbit** (new): 26 eligible archetypes, 345 eligible copies, `A_eff=15.9`. All eligible archetypes fit at P=180/360; Option 1 has small-full 100% and JS 0.011/0.014 at Standard, 0.082 at Heavy P=180; Option 2 has JS 0.022/0.013 and small-full 55.7%/99.7%.
- **Budget vs small-full.** Option 1 treats selected small archetypes as all-in; when that cost exceeds `B`, the achieved tagged share exceeds the level target (Light Edison). If the budget is the harder constraint, adjust the small-full scope or the budget; this is a product decision, not a code bug.
- **Recommendation:** Option 1, with the budget-accounting fix and **no hard 8% cap**. Expose a separate `maxShare`/dominance knob only if the user wants it. Use the level as the product control: Light for GOAT variety, Standard as the default, Heavy for Edison/dino/Demigamers mixture variety (accepting the flagship-concentration trade-off).

## Data note

Eligibility uses **distinct cards** (`cards_a >= 2`); quotas and budget use **expanded copies**. `None`/missing and size-1 archetypes are filler. The new `static/dino-rabbit.csv` has 296 unique cards / 666 copies and 26 eligible archetypes (HERO 37, Hieratic 29, Wind-Up 28, Evolsaur 27, Inzektor 26, Lightsworn/Dark World 25).
