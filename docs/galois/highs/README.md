# HiGHS archive (superseded)

The Rochester exact-offset table was generated with a HiGHS bundle-MIP. It has
been superseded by the direct CP-SAT model in
[`scripts/rochester-cpsat-table.py`](../../scripts/rochester-cpsat-table.py).
This directory keeps the old generator, its output, its benchmark and the run
log for reference and comparison. Nothing here runs in the app.

## What is here

| file                                  | what it is                                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------------ |
| `rochester-exact-table-highs.py`      | the HiGHS bundle-MIP generator (pre-swap copy of `scripts/rochester-exact-table.py`) |
| `rochester-exact-table-highs.ts`      | the table it produced (pre-swap copy of `src/lib/utils/rochester-exact-table.ts`)    |
| `rochester-solver-benchmark-highs.py` | the HiGHS solver benchmark                                                           |
| `gen.log`                             | the full 2026-12-14 generation run log from `gamebox`                                |

## Run range and outcome (from `gen.log`)

- seats `N = 2..10`
- pack size `K = N+1..30` (`MAX_LENGTH = 30`)
- depth `D = N+1..K`
- `bundle_count <= 250_000`; 600 s solve timeout
- **2,730 shapes attempted**, 1,640 emitted, 19 skipped (not proven optimal),
  1,071 omitted because the reflected fallback already attains the gap optimum
- wall time **1:35:54** on `gamebox` (4 cores), average 2.11 s/shape; each HiGHS
  solve single-threaded (`threads = 1`, `parallel = off`), shapes parallelised

Skipped shapes in the HiGHS run. The CP-SAT replacement solved 17 of the 19;
`3:29:28` and `3:30:29` still fail the linear-gap certification and remain on
the reflection fallback.

- `N=2`, `K=27..30`, `D=27..30`
- `N=3`, `K=27..30`, `D=26..30` (CP-SAT still misses `3:29:28`, `3:30:29`)
- `N=4`, `K=29..30`, `D=29..30`

## Objective

Lexicographic `(linear gap, squared gap)` where the gaps are `max_s - min_s` of
the per-seat weighted sums, with weights `K-t` and `(K-t)^2`. Reflection is
preferred on ties, and a shape is emitted only when the optimum strictly beats
reflection. The CP-SAT replacement keeps those two stages and adds
**full lag-1 precedence**, then **within-block precedence**, as tie-breaks.

## CP-SAT outcome (2026-12-14)

The replacement run used `uv` + `ortools==9.15.6755`, 4 workers on `gamebox`,
and the same `N=2..10`, `K=N+1..30`, `D=N+1..K` range. It finished in 43
minutes and emitted **1,657** entries: the 1,640 HiGHS entries retained, plus 17
of the 19 HiGHS-skipped shapes, with **0 removed**. Against the old table it has
0 gap regressions, 1 gap improvement (`4:22:22`: squared gap 12 → 4 at linear
gap 1), and 1,026 precedence improvements with no L2 regression. The two
remaining unsolved shapes are `3:29:28` and `3:30:29`.

The current runtime table is the later **refined merge**: 2,551 rows, 330 further
full-tuple improvements over the promoted table, 0 regressions, and 1,381 fully
certified shapes. See `../PLAN.md §Solver`.

## Reproduce

The old generator needs the `highs` binary and `tqdm`:

```bash
python3 docs/galois/highs/rochester-exact-table-highs.py > /tmp/table.ts
```

The new generator runs with `uv` and does not need HiGHS:

```bash
uv run --with ortools==9.15.6755 --with tqdm python scripts/rochester-cpsat-table.py \
    --out src/lib/utils/rochester-exact-table.ts \
    --compare docs/galois/highs/rochester-exact-table-highs.ts \
    --hint docs/galois/highs/rochester-exact-table-highs.ts --workers 4
```
