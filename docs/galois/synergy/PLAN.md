# Complementarity, positional fairness and pack heterogeneity

Research plan for extending the Rochester "fair order" optimiser to card
complementarities, using archetype as a proxy. This is a plan, not shipped
behaviour: no runtime optimiser change lands until the experiments below justify
it. The shipped optimiser is documented in [`../PLAN.md`](../PLAN.md); the
fairness model lives in `src/lib/utils/rochester-order.ts` and the active
generator is `scripts/rochester-cpsat-table.py` (the HiGHS generator is archived
under `docs/galois/highs/`).

## Status

- Shipped: precomputed exact `(N, K, D)` offset table, minimax within-pack
  linear gap then squared gap, reflection fallback.
- Research tooling (committed): `scripts/rochester-synergy.mjs` (Monte-Carlo over
  archetype-bonus value models) and `scripts/rochester-planted-pair.py` (exact
  planted-pair enumeration), with per-cube result CSVs in this directory.
- **E0–E3 and E7 are complete** (`E1-FINDINGS.md`, `E2-FINDINGS.md`,
  `E3-FINDINGS.md`, `E7-FINDINGS.md`). The strength-0 default-over-exact delta is
  pack-level value heterogeneity, not complementarity. The complementarity
  residual is not recoverable by any fair (Latin-block) order change on ordinary
  deals: `exact` ties `reflected`/`cyclic`, and same-pack completion would require
  breaking fairness. Collation is the bigger lever for combo outcomes; order is
  comparable to collation for worst-seat value. The chosen opt-in **pool-level**
  archetype selection (support floors + cube fidelity) is specified in
  [`ARCHETYPE-COLLATION.md`](./ARCHETYPE-COLLATION.md); physical pack collation
  remains future. E7 did find a free static
  refinement (`precTier`: same gaps/L2 as exact, better lag-1 precedence) that
  closes the _artificial_ balanced-packs residual, so a narrow E4 is now a
  low-risk candidate — but no realised benefit on real deals is measurable yet.
- **Chosen collation design (prototype, not shipped):** opt-in pool-level
  archetype selection for all draft modes; support floors, cube fidelity,
  Light/Standard/Heavy, sparse-cube warning, web-first. See
  [`ARCHETYPE-COLLATION.md`](./ARCHETYPE-COLLATION.md); physical pack collation
  remains future.
- This plan supersedes the "complementarity flips the ranking" narrative as a
  _claim_: the effect is real but is mostly pack heterogeneity.

## Two facts that anchor everything

1. **Expectation invariance.** In a Rochester round every seat picks exactly once
   at every tick (`fairPackIndex`, `../PLAN.md:19`), so for any schedule
   `E[U_s] = Σ_t μ(t)`. The order optimiser is a **variance/structure minimiser**,
   never an expectation equaliser. The simulation confirms it: at synergy
   strength 0, `meanTotal` is identical to four decimals for every schedule.
   Therefore "equalise expected completed combos" is vacuous — it is free by
   seat symmetry for snake and the exact table alike.
2. **What the shipped objective actually is.** Under a pack-factor model
   `V_b(t) = Q_b · f(t)`, the worst-seat outcome variance is
   `Var(U_i − U_j) = σ_Q² · Σ_b (W_{i,b} − W_{j,b})²`, where
   `W_{i,b} = Σ_{t: seat i holds pack b} f(t)`. The per-pack weighted-sum balance
   the MIP equalises is **pack-heterogeneity insurance** and nothing else.
   Complementarity enters through channels this objective cannot see: tick-level
   cross-pack alignment of a seat's picks (adjacency / "double-dips") and
   picker-precedence structure.

## What the existing experiments actually show

At synergy strength 1 with lookahead, the current `exact` order is worse than
plain snake on the synergy objectives (meanWeak, meanGap, meanPairs) across all
four cubes. But that is **not yet a synergy result**:

- The same default-over-exact weak-seat delta appears at **strength 0**
  (goat: +0.124, CI [0.112, 0.132]) with the same magnitude as strength 1.
- The delta is **flat across cubes regardless of archetype density**: the generic
  cube (≈1.6–5 pairs, essentially no functioning archetypes) shows the same
  +0.125 as GOAT at 8 pairs.
- The two independent simulations disagree on the sign of the cyclic-vs-balanced
  disparity, i.e. the ranking is **content-model dependent**.

**E0/E1 result (done; see [`E1-FINDINGS.md`](./E1-FINDINGS.md)).** The strength-0
delta is **entirely pack-level value heterogeneity**, established structurally
rather than statistically. With every pack given the same value multiset
(`BALANCED_PACKS=1`), every schedule ties exactly at strength 0: `delta = 0.0000`,
`meanGap = 0.0000` in all 12 rows, because a greedy pick at tick `t` is that pack's
`(t+1)`-th largest value and equal multisets make that constant across packs. The
delta persists under `SEED_BASE=1`, so it is not a seed artifact. Drawing rotation
per deal is a pure seat relabel and changes no paired delta (h2 is not a
mechanism); the earlier "stale CSV" suspicion is fully retired. At strength 1 the
delta survives balanced packs but shrinks (goat 0.128→0.053, edison 0.115→0.077);
that residual is the complementarity channel, and `quad` synergy roughly doubles
it on edison (the only duplicate-id cube). All static diagnostics (linear,
squared, concave, L2, precedence) rank `exact` above `default`, while realised
`meanWeak` ranks `default` above `exact` on every cube and strength.

## What "fairest" means under complementarity

There is no content-blind "fairest order" under complementarity. Two quantities
must be reported separately and never conflated:

- **Outcome fairness** `F(π) = E[max_s U_s − min_s U_s]` (or `E[min_s U_s]`,
  the simulation's `meanWeak`). This is the fairness target.
- **Allocative efficiency** `W(π) = E[Σ_s U_s]` (pair counts, cards not wasted).
  This is not fairness, and the two can conflict: a schedule can raise `W` while
  raising `F`.

Commit to the following target: **among schedules optimal for the lexicographic
(linear, squared) per-pack gaps, choose the one minimising worst-case `F` across a
pre-registered model family** — value curves {linear, squared, concave
`m/(m+1)`, top-1} × synergy functions {`C(n,2)`, threshold `1[n ≥ L]`,
saturated} × suit/archetype regimes {`S < N`, `S = N`, `S > N`} — with "never
worse than reflection" as a hard floor. Report `W` alongside every `F` result.

## What the order optimiser can and cannot do

| Lever                                                 | Verdict                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Order objective**                                   | Legitimate, but only as a **lexicographic tie-break** inside the additive-optimal set. Add two content-blind refinements: **L2 variance** `Σ_b (W_{i,b} − W_{j,b})²` (the statistically correct heterogeneity target, not max−min) and **precedence balance** (make the off-diagonal of `C_ij = Σ_ℓ w_ℓ A_ij^(ℓ)` uniform, so no seat systematically drafts behind another). Precedence is the max-entropy choice against unknown preference overlap and is the Thue–Morse note's key contribution. E7 tested this: `precTier` cuts full lag-1 imbalance 7→1 (D=14) and 4→2 (D=13) with identical `(lin, sq, L2)`; it closes the artificial balanced-packs residual but does not change the ordinary-deal ranking. |
| **Collation** (which cards go in which physical pack) | Two layers: **pool-level archetype selection** is the chosen opt-in feature (support floors, cube fidelity, Light/Standard/Heavy; see [`ARCHETYPE-COLLATION.md`](./ARCHETYPE-COLLATION.md)); **physical pack collation** (dispersion/coherence) remains future. The existing sim shows physical pack effects on pair counts far exceed order effects, but pack collation changes pack contents and has information-leak cost.                                                                                                                                                                                                                                                                                      |
| **Robustness**                                        | The only correct framing for a shipped table: not-worse across a stated family of content models, never a claimed optimum.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Nothing**                                           | A live option. If order effects are within noise under a realistic value model, ship documentation and keep the table.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

Never: runtime content sensitivity (reading the deal), archetype-specific tables
(overfitting by construction), or efficiency-motivated tweaks (double-dip
maximisation). Those optimise `W`, not `F`, and are deal-dependent.

## Positional fairness and the f-curve

The "compare picks by ordinal rank" concern is already structurally satisfied:
the Latin block constraints give every seat the same count per pack per block, and
the `+round` rotation gives every seat one pack-opening per round. Switching to an
ordinal primary objective buys nothing and loses the `σ_Q²` insurance.

The real issue is that `K−t` and `(K−t)²` are **f-curve model choices**. Uniform
card values give an effective concave curve (expected best-of-`m` uniforms is
`m/(m+1)`), which reorders schedules; linear weights are backwards for uniform
values and roughly right for the heavy-tailed real cubes where bombs dominate.
Keep (linear, squared) as primary/secondary for heavy-tailed real values, but add
the alternative curves to scoring so the mismatch is visible.

E1 exposes the deeper issue: the shipped objective models pick `t` as a fixed
fraction `f(t)` of pack quality, while greedy drafting with heterogeneous card
values yields the pack's `(t+1)`-th **order statistic**. Equalising `Σ f(t)`
exposure therefore does not equalise order-statistic value across packs, and the
static per-pack gap is not monotone in realised `meanWeak` (exact has linear gap 1
vs snake's 12, yet a worse worst-seat outcome). Any content-blind order can only be
fair _relative to an assumed value model_; the docs must state which model the
table is fair for, and the order cannot be "unfair" in a model-free sense.

## Pack heterogeneity

The current objective is already the heterogeneity equaliser (per-pack `W` spread
1 for `4:15:14` exact vs 12 for snake). Two gaps to close:

1. Score/optimise **L2 variance**, not max−min gap (they are not the same).
2. Audit that production dealing keeps pack slots exchangeable across rounds. If
   any dealing path is position-correlated, snake's fixed seat↔slot mapping
   compounds it ex-post. This is a read-only audit plus, if needed, a dealing
   fix — not an order change.

The simulation's blind spot: uniform hash values make `σ_Q²` tiny, so the repo sim
under-weights exactly the channel the fair order fixes. A product decision based
on it alone would be backwards.

## Experiment plan

Experiments are ordered; later ones only run if earlier ones leave the question
open. Each names its falsifier. Pre-register the primary metric (see below).

### E0 — Harness hygiene (done)

Rotation now draws from the per-deal RNG, tagged fraction and `S_eff` are recorded
in a stderr JSON header (stdout is pure CSV), `heldoutWeakDelta` is renamed
`splitHalfWeakDelta`, and the four cube CSVs are regenerated. Outcome: rotation is
a pure seat relabel, so all paired deltas are unchanged; the fix is hygiene, not a
mechanism.

### E1 — Explain the strength-0 delta (done)

Three hypotheses were tested: h1 curve mismatch (static curves vs realised sign),
h2 seed coupling (per-deal rotation + `SEED_BASE=1`), h3 greedy dynamics
(`BALANCED_PACKS`, `SYNERGY_FN`). Outcome: the strength-0 delta is the
pack-heterogeneity channel; h1 and h2 are refuted; the complementarity channel is
the strength-1 residual that survives balanced packs. Details in
[`E1-FINDINGS.md`](./E1-FINDINGS.md).

### E2 — Planted ground truth at the real shape (done)

See [`E2-FINDINGS.md`](./E2-FINDINGS.md). Deterministic enumeration of all 16110
placements of a complementary pair in 4-seat / `K=15` / depths `14/13/13`, with
every other card a value-0 filler (so only complementarity can act), across 5
schedules and `k ∈ {1,2,4}` interested seats.

- **Latin-block fairness is structurally incompatible with same-pack pair
  completion.** The first aligned 4-pick block hands each pack to all four seats;
  for `k ≥ 2` the first two interested takers are distinct, so a pair in one pack
  is always split (completion 0). `reflected`/`exact` have boundary double-dips and
  still split. The `double-dip` stress schedule completes them, but it violates the
  aligned-block constraint and is not shippable.
- **`exact` is bit-identical to `reflected` and `cyclic` in every cell.** It beats
  `default` only on `k=2` cross-round placements (0.5833 vs 0.4722), traced to
  `default` reversing round 1. At `k=4` all four fair schedules tie (0.1676).
- Same-round-different-pack and across-round placements are schedule-independent at
  `k=4`; waste is 0 everywhere for `k ≥ 1`.

So the complementarity residual visible in E1 is not recoverable by any
fair (Latin-block) order change: `exact` offers no gain over the simplest fair
schedules, and same-pack completion would require breaking fairness. This does
**not** justify an E4 table re-solve.

### E3 — Cube cross-section and order-vs-collation decomposition (done)

See [`E3-FINDINGS.md`](./E3-FINDINGS.md). The full schedule × collation layout at
strength 1 shows the two levers target different metrics:

- Worst-seat value (`meanWeak`) and seat spread (`meanGap`): the order effect is
  comparable to or larger than the collation effect on three of four cubes;
  collation wins `meanWeak` only on Edison.
- Combo outcomes (`meanPairs`, `meanSplitUncompleted`): collation dominates by
  2–8× on every cube.
- The default-vs-exact delta is flat (0.1075–0.1302) while `taggedFraction` ranges
  0.22–0.50 and `sEff` ranges 48–284, with no monotone relation — consistent with
  E1 that the order effect is not archetype-density-driven.

So "collation is the bigger lever" holds for archetype enablement, not for
worst-seat fairness; neither lever is universally dominant.

### E7 — Precedence-balanced (carryover/Williams-style) schedules (done)

Added because the earlier "E4 not justified" call skipped the untested carryover
objective. [`scripts/rochester-precedence.py`](../../scripts/rochester-precedence.py)
enumerates every Latin-block schedule (165,888 at `D=14`, 55,296 at `D=13`) and
selects three candidates: `prec` (precedence first, gaps unconstrained),
`precGap` (linear/L2 first, then precedence), and `precTier` (inside `exact`'s
`(lin, sq, L2)` tier, minimum precedence). Details and all tables in
[`E7-FINDINGS.md`](./E7-FINDINGS.md).

`precTier` is a **strict static Pareto improvement**: identical linear `1/1`,
squared `9/22`, L2 `2`, with full lag-1 precedence imbalance `1/1` (`D=14`) and
`2/3` (`D=13`) versus `exact`'s `7/6` and `4/4`. `prec`/`precGap` cost gap units.

- **Planted pairs**: same-pack completion is unchanged (0 at `k ≥ 2`, structural);
  cross-pack completion _falls_ at `k=2` from 0.5028 (`exact`) to 0.4283
  (`prec`/`precGap`) and 0.4190 (`precTier`). Precedence balance trades pair
  completion for worst-seat value.
- **Ordinary deals**: all three sit at `exact`'s `meanWeak` (±0.012, CIs mostly
  straddling 0) and never move toward `default`'s +0.114…+0.130; one exception is
  a loss (edison strength 1, `prec` −0.0289). Precedence balance does **not**
  change the ordinary-deal ranking.
- **Balanced packs, strength 1** (the residual): `default − exact` of +0.0551
  (goat) / +0.0772 (edison) collapses to +0.0019 / +0.0097 under `precTier`
  (goat CI [−0.0053, 0.0078]; edison [−0.0003, 0.0206]); `precGap`/`prec` reach
  ~0/−0.02. So the strength-1 residual is largely a **precedence effect**, not
  irreducible complementarity.

Verdict: carryover balance was worth testing. It does not rescue ordinary deals,
but `precTier` is a free static improvement and closes the artificial
balanced-packs residual. That makes a narrow E4 a legitimate low-risk tweak; the
realised benefit on real deals is not measurable with the current proxy.

### E4 — Robust table re-solve (narrowly validated by E7)

E7 supplies the narrow case: `precTier` keeps the shipped `(linear, squared, L2)`
tier and only improves lag-1 precedence. Extend the generator's lexicographic
tuple `(linear, squared)` → `L2 variance` → `precedence balance` → prefer
reflection on full ties, and re-solve for the full shape range with CP-SAT (the
2026-12-14 replacement; see `docs/galois/PLAN.md §Solver`). Each entry must keep
its current `(lin, sq, L2)` tier or strictly improve; precedence is a tie-break
only. A full Williams design needs `N(N−1)` ordered
pairs and will not fit `D = 13/14` exactly, so the generator's tie-break is the
practical version. Acceptance for this generator is mathematical: verify the primary gaps and compare the full objective tuple with reflection and the previous table. Report best-found tie-breaks separately from proven ones. Gameplay replay and player testing are outside this change.

Caveat from E7: precedence balance lowers planted cross-pack completion at `k=2`
(0.5028 → 0.4190 for `precTier`) while leaving ordinary-deal `meanWeak` unmoved;
its measured gain is confined to the artificial balanced-packs residual. So
shipping `precTier` is a low-risk static refinement, not a demonstrated gameplay
improvement. If a real benefit is required, the honest alternatives remain (a)
keep the table and document the value model it is provably fair for, or (b) change
the objective to cross-pack compensation `Var(Σ_b Q_b W_{i,b})` under an explicit
pack-quality model — no longer content-blind, and belonging with collation (E6).

Solver execution (updated): the 2026-12-14 CP-SAT run used the 4-core
`gamebox`, fanned shapes across 4 processes, and kept each CP-SAT solve
single-worker with deterministic-time caps. It solved all 2,730 attempted shapes
in 43 minutes: 1,657 entries (1,640 retained + 17 newly solved, 0 removed),
1,026 precedence improvements with no L2 regression, one gap correction
(`4:22:22`, squared 12 → 4), and two still unsolved (`3:29:28`, `3:30:29`). A
later refined merge (see `../PLAN.md §Solver`) brings the runtime table to 2,551
rows, with 330 further full-tuple improvements, 0 regressions, and the best-known
`10:11:11` at `(8,116,170,0,0)`. The old HiGHS structure and run log are retained
under `docs/galois/highs/` for reference.

### E5 — External validity spot-check

LLM-oracle or human pass on ~20 real deals: correlate the hash-value weak-seat
ranking with an oracle judgement of "which seat's pool would you rather have". If
the correlation is weak, the hash-value proxy is invalid and every realised-value
number is suspect.

### E6 — Archetype-aware pool selection (chosen opt-in) and pack collation (future)

**Chosen: pool-level archetype selection.** At draft creation, build the pool
from supported archetype clusters before the existing pack creation. Applies to
every draft mode. Design: support floor `m=3/5/6`; depth `K=B/(m*kFactor)` with
`kFactor=2/2.25/2.25`; top `floor(K/3)` core; capacity top-up; `alpha=1`;
distinct-first; no cap; filler. Standard default (`m=5, kFactor=2.25`); Light
broad/shallow (`m=3, kFactor=2`); Heavy deep/commit (`m=6, kFactor=2.25`).
Tuning: Standard min commitment 68%, max TV 0.100; Heavy 100% commitment, max
TV 0.128; 2-player 120/140 Standard K=6/8 with 68–69% commitment and TV
.085–.092. Full design, metrics,
pool-size validation and promotion plan:
[`ARCHETYPE-COLLATION.md`](./ARCHETYPE-COLLATION.md).

Promotion plan:

- **UI:** `ArchetypeCollation.svelte` (checkbox + Light/Standard/Heavy) in
  `DraftForm`; a `Tooltip` tippy on the control explaining the levels, support
  clusters and distinct-card priority; sessionStorage, validation and payload;
  web-first, all modes.
- **Sparse-cube warning:** non-blocking `Alert variant="warning"` in the existing
  warning area (not `optionErrorMessage`) when the cube saturates the level budget
  or all eligible archetypes are featured; recommend Light/off. GOAT at Standard
  P>=180 and Edison/dino at P>=360 are the common cases.
- **Rarity/extra deck:** archetype collation and rarity mutually exclusive v1;
  compose with extra-deck-at-end by selecting first, then moving extra-deck cards
  last.
- **Pool size:** `K`/floors scale with P. P=120 and P=140 are the typical 2-player
  pools; the sweep covers 120/140/180/240/360/480; add P=60/720 in tests. The
  warning covers the saturation/all-featured breakpoints.
- **Tests:** pure `selectArchetypePool` with injectable RNG; support/distinct/
  starvation; one-card/all-one/all-filler; P sweep; every mode; warning;
  UI/session/payload.
- **Rollout:** opt-in, web-first; Discord follow-up (`apiData.archetype` must be
  passed); no persisted seed; no server re-derivation.

**Future: physical pack collation.** The original dispersion/coherence layer —
which cards go into which physical packs — remains future. It is still the bigger
lever for pair outcomes, but it changes pack contents and has information-leak
cost. The original constraints and evaluation remain the starting point:
untagged/None filler; rarity interaction; determinism/leakage; opt-in only. The
pool-level selection above does not reorder packs; it only changes the pool the
existing pack creation slices.

## Statistical pre-registration

- Primary metric: **`meanWeak`, ordinary deal, strength `1σ`** (the worst-seat
  outcome). Everything else is descriptive/secondary.
- ≥60 paired comparisons loom (6 schedules × metrics × cubes × strengths); use
  Holm correction or a single primary with the rest exploratory.
- Demand a **dose-response** across strengths `{0.5, 1, 2}`; the delta is
  suspiciously flat today. A point estimate is not enough.
- One shape only (4 seats, `K = 15`, depths 14/13/13). Do not generalise to the
  shipped `N = 2…10` range without re-running.
- The one-ply, same-pack-only lookahead overweights double-dips relative to real
  cross-pack planning; rerun the headline with `C(n,2)` and a threshold `g`.
- `E` estimates from 2000 deals have tight CIs; the real threat is model
  misspecification, not sampling error.
- Record tagged fraction and `S_eff` with every result; do not compare cubes
  without them.

## Deliverables

1. **Docs (this plan + a results README).** Expectation invariance, the
   `σ_Q²` variance model, the `W`/`F` split, the sign-fragility across sims, and
   the explicit statement that complementarity-driven ranking changes are not yet
   established. The chosen opt-in pool-level archetype selection is planned in
   [`ARCHETYPE-COLLATION.md`](./ARCHETYPE-COLLATION.md); physical pack collation
   remains future.
2. **Benchmark scoring only.** Add L2, concave/top-1 curves and precedence
   imbalance to `scripts/rochester-solver-benchmark.py`; regenerate synergy CSVs
   after E0. No runtime code.
3. **Conditional table.** Regenerate `rochester-exact-table.ts` via the extended
   lexicographic tuple only if E1 + E2 justify it. Entries still appear only where
   the full tuple strictly beats reflection, so rollback is dropping entries.

## Open risks

- If the strength-0 delta is a pure harness artifact, part of the mechanism
  discussion is moot, but the docs-first recommendation holds.
- If collation turns out to dominate order, the honest conclusion is that the fair
  order is a minor fairness lever and archetype-aware collation is the real one.
- Archetype tags are unvalidated as a complementarity proxy; E5 guards the proxy
  and E2 guards the model.
