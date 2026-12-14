# Full-size Rochester packs and exact pick order

## Draft rules and pool sizing

Apply the new pack rule to every Rochester draft, whether fair order is enabled or disabled. Let N be the seat count, K the number of cards opened in each physical pack, and T the configured deck size per player. Open R = ceil(T/K) rounds of N full K-card packs. Set q = floor(T/R) and m = T mod R. Each seat takes D = q+1 picks in each of the first m rounds and D = q in each remaining round. This distributes picks as evenly as possible, giving earlier rounds the extra pick. At the end of each round, discard the K−D remaining cards from every pack. Finish when all seats complete their Tth pick. If T is divisible by K, finish on the empty pack without opening another round. If T < K, open one full round and stop early.

Four seats drafting 40 cards from packs of 15 need 180 cards: open three rounds of 60, draft 160, discard 20. The pick depths are 14, 13 and 13. Each physical pack discards 1, 2 or 2 cards respectively, so the last pick in each round offers 2, 3 or 3 choices. Distinguish the 180 cards needed to build packs from the 160 cards awarded.

## Website, Discord and shared engine

- Put round count, pool requirement and pick depth in one shared Rochester calculation. Use it in the web setup form, draft payload builder, Discord creation flow, server-side creation validation and room initialization. Validate the actual expanded cube supply, payload length, contiguous indices and existing pool caps against N × K × R. Reject insufficient supply with required and available counts before creating the draft. Deal exactly the required pool when more cards are available. Apply the same fixed-count or rate-based rarity collation to the final packs as to earlier packs.
- On the website, show opening pack size, target picks per seat, required cube size and the per-round pick/discard counts; replace the short-pack warning, setup help and guide example. In Discord, update the Rochester branch of the create-input builder in handlers.ts (currently defaults pool size to the cube size), slash-command help, creation preview and lobby summary. Honor explicit deck_size. For an omitted target on a cube-driven Discord create, default to K × floor(availableCards/(N × K)), the largest whole-round target the cube supports; surface it before creation and apply existing minimums. Web and bot submissions with identical explicit settings must yield identical round depths and discard counts. Show those counts in the Discord creation preview as well.
- Keep the draft room authoritative for both clients. After every seat completes pick D of a round, close that round and discard its remaining cards atomically. Advance to fresh full packs for the next round, or finish after the final round. Reject stale web and Discord picks against closed packs. Remove remaining pack cards from actionable state, keep them unowned and exclude them from deck export, results and Discord recaps. The web client and bot DM/ephemeral pack views should consume the finished state even though the last pick did not empty the physical pack. Send completion once and suppress the next pack notification. Restore the current pick and selected seats across reconnects for drafts created under the new rules.

## Fair order and model

Fair order remains opt-in. Master already uses the locally generated exact table with a reflected fallback. Update the native benchmark and table generator first. Use (N,K,D) as the schedule key. For the worked example the keys are (4,15,14) once and (4,15,13) twice. Existing full-round solutions remain valid for D = K. Generate fresh cutoff solutions; neither a D-card empty-pack solution nor a prefix of a K-pick optimum is generally optimal.

1. Partition the D pick times into aligned N-pick blocks and a possible partial block. Each pack must go to a different seat on each pick, with no repeated seat in any block for that pack. For D ≤ N, assign the first D distinct offsets directly, including zeros in the score totals for seats that miss a pack.
2. Score only t = 0,…,D−1, using K−t and (K−t)². These weights measure remaining options in the physical pack. The discarded tail gets no picks or score. Minimize the worst within-pack linear gap first, then the squared gap. Keep top-one, top-two and rarity-sensitive curves as separate benchmark diagnostics.
3. Solve the offsets directly with CP-SAT (OR-Tools), not the old bundle MIP. `offset[t]` is an integer `0..N-1`; each aligned N-pick block is `AllDifferent`, with block/seat cardinality rows. Score per-seat totals with `K−t` and `(K−t)²`; the gaps are `max−min`. L2 and lag-1 precedence are tie-breaks after the two gaps. The gap stages must be OPTIMAL; tie stages may be FEASIBLE. Generate cutoff entries for 1 ≤ D ≤ K within admitted seat/pack shapes and generator limits. Unsupported shapes use the first D reflected offsets. For a round beginning at seat offset r use (seat + r + offset[t]) mod N. The old HiGHS generator is archived under `docs/galois/highs/` for reference.
4. Pass opening size and planned depth explicitly to the scheduler. Index the offsets from zero at each round start. For zero-based round r, the number of completed picks per seat before it starts is r × q + min(r,m); remaining physical cards cannot tell the engine how many picks are authorized. Use the table in the shipped path; schedules are precomputed, never solved at runtime.

### Solver (CP-SAT)

`scripts/rochester-cpsat-table.py` is the active generator. It writes
`src/lib/utils/rochester-exact-table.ts` and runs with `uv`:

```bash
uv run --with ortools==9.15.6755 --with tqdm python scripts/rochester-cpsat-table.py \
    --out src/lib/utils/rochester-exact-table.ts \
    --compare src/lib/utils/rochester-exact-table.ts \
    --hint src/lib/utils/rochester-exact-table.ts --workers 4
```

For a fresh build with no archived files, use `uv run scripts/rochester-exact-table.py --out rochester-exact-table.ts`. Both entry points use the same pinned CP-SAT implementation. The default cohort attempts every N < D ≤ K up to the configured pack-size ceiling; no bundle-enumeration cutoff applies. Use `--max-length 10` for a smaller first run. The primary stages fix the first Latin block by symmetry, seed themselves with the better primary score from ordinary and cyclic reflection, and release the label restriction before optimizing secondary criteria. Search limits can leave shapes unresolved; consult the manifest. Identical offsets to an incremental build are not guaranteed.

Use `--resume-manifest` with `--compare` to continue a compatible run: the generator verifies the table digest, rescores the witness, and reuses only the consecutive OPTIMAL stages whose values and bounds match. It skips fully proven shapes. Use `--reachable-only` to restrict a new output to legal deck targets, and optionally `--include-short-depths` to investigate tie-breaks for D ≤ N. Short depths have analytically fixed primary gaps; the runtime policy for these shapes remains identity unless promoted separately.

The model is a direct offset assignment: every aligned block is a permutation,
per-seat sums give the linear and squared gaps, L2 is the cyclic second moment of
the linear sums, and lag-1 precedence counts non-zero `(offset[t]−offset[t+1]) mod N`
classes. The objective is lexicographic: linear gap, squared gap, L2, full
precedence, within-block precedence. The first two stages must prove OPTIMAL; the
tie stages accept FEASIBLE and are fixed as upper bounds. `offset[0] = 0` breaks
the global cyclic-shift symmetry. Reflection, the comparison baseline and solver witnesses are rescored on the full tuple. Reflection wins ties, followed by the baseline. Only strict improvements over reflection are stored. Primary-stage failure preserves the better available fallback. The sibling manifest records the table digest, solver version, selected source, objective tuple and status/value/lower bound for every attempted stage. Later bounds are conditional on earlier constraints. A feasible tie-break is a best-found result. Verify the table digest when consuming the manifest. Validation precedes atomic table replacement.

The [bounded candidate](cpsat/candidate.ts) and its [per-shape manifest](cpsat/candidate.manifest.json) compare against the shipped CP-SAT table at commit `ed2e26f`. The run covered 2,730 shapes using 12 processes, deterministic-time limits of 0.05 per stage and wall limits of 5 seconds per stage. Use the command above with a candidate output path and `--workers 12 --gap-det-time .05 --tie-det-time .05 --gap-wall-time 5 --tie-wall-time 5 --checkpoint-every 0` to repeat the search. Of 868 strict full-tuple improvements, all were on secondary criteria. The run certified both primary stages on 2,235 shapes and all five stages on 1,188. The remaining shapes retain the best eligible baseline or reflection when a primary stage is unresolved.

A later **refined merge** combines the 74-second cold-run witnesses with the promoted table and reusable proof prefixes. It emits **2,551 rows**: 330 strict full-tuple improvements over the promoted table, 2,195 equal, **0 regressions**, and 26 newly emitted shapes. It certifies all five stages on **1,381** shapes and promotes the best known `10:11:11` witness, `(8,116,170,0,0)`, replacing `(8,116,180,2,2)`. The runtime table and `src/lib/utils/rochester-exact-table.manifest.json` are this refined merge; [`cpsat/candidate.*`](cpsat/candidate.ts) remains the earlier 2,525-row artifact.

The `--reachable-only --include-short-depths` research pass produced 217 additional rows (213 `D ≤ N`, 4 `K > 30`). They are archived as [`cpsat/extra.ts`](cpsat/extra.ts) and [`cpsat/extra.manifest.json`](cpsat/extra.manifest.json) for inspection; they are **not** promoted, and the runtime policy for `D ≤ N` remains identity. Run the publication regression tests with `uv run --with ortools==9.15.6755 --with tqdm python scripts/test-rochester-cpsat.py`.

The 2026-12-14 run on `gamebox` (4 cores) solved all 2,730 attempted shapes in
43 minutes: 1,657 emitted entries (1,640 retained + 17 newly solved, 0 removed),
1,071 reflection-optimal, and 2 shapes (`3:29:28`, `3:30:29`) that failed the
linear-gap certification and remain on the reflection fallback. It improved
precedence on 1,026 retained shapes with no L2 regression, and corrected one
HiGHS gap error: `4:22:22` moved from squared gap 12 to 4 at the same linear gap.
This was the first CP-SAT run; the refined merge above supersedes its table.

## Schedule persistence and draft state

Schedules are **precomputed**: the exact offsets are generated offline by the table generator and shipped in `rochester-exact-table.ts`. There is no runtime solver.

- Resolve the distinct (N,K,D) keys during draft initialization, outside the synchronous pick engine, and persist the resolved offsets (with the table version they came from) in the draft room's authoritative state before broadcasting its start. Persist each distinct schedule once and keep the full schedules out of per-pick wire payloads. Apply the stored schedule at each round start and rotation. Concurrent or retried starts must adopt the first persisted configuration. Use the one-off deployment cutover below instead of implementing legacy draft resumption. No new user-facing checkbox or draft settings database column is needed.

## Verification and one-off deployment cutover

1. Independently enumerate small schedules. For four seats check gaps (0,8) for (K,D) = (15,15), (1,25) for (10,10), and the worked example’s **(1,9) for (15,14)** and **(1,22) for (15,13)**. These are lexicographic (linear, squared) optima from exhaustive enumeration. Verify each table key uses the right weights, every pick is collision-free, every prefix meets the count bound, and cutoff schedules contain exactly D offsets.
2. Cover both ordering modes, both creation surfaces and mixed web/Discord participants. Test 14/13/13 pick depths from three full sets of packs, exact multiples, T < K, D < N, insufficient supply by one card, surplus supply, rarity settings and omitted Discord deck size. Seed cards locally. Verify 40 picks per seat, full opening packs, 4, 8 and 8 unowned discards across the three rounds, reconnect/retry at each round boundary, one completion and no extra controls or notifications.
3. At deployment, perform a **one-off** cutover for ongoing Rochester drafts. Briefly gate new Rochester starts and coordinate with the live rooms so activity cannot race the final check/prune. Use last actual room activity (including recent picks/connections), not draft creation time. If any ongoing draft has activity in the preceding 30 minutes or its activity cannot be established, defer cutover. Once clear, prune the ongoing inactive Rochester drafts and their resumable room state, verify the affected set is empty, deploy and reopen starts. Preserve finished drafts and other modes. Do not ship periodic pruning or a legacy behavior branch.

## References

- [CP-SAT table generator](../../scripts/rochester-cpsat-table.py), [HiGHS archive](highs/README.md), [native benchmark](../../scripts/rochester-solver-benchmark.py) and [generated offsets](../../src/lib/utils/rochester-exact-table.ts).
- [Archetype-aware pool collation](synergy/ARCHETYPE-COLLATION.md) — opt-in draft-setup feature for all modes; it shapes the pool, not the Rochester order.
