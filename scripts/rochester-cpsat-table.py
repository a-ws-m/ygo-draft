#!/usr/bin/env python3
"""Generate the exact Rochester offset table with OR-Tools CP-SAT.

This replaces the HiGHS bundle MIP. The model is written directly on the offset
string `o[t]` (the seat/pack shift at pick `t`):

- `o[t] in 0..N-1`; every aligned block of `N` picks is `AllDifferent`, plus
  block/seat cardinality rows.
- Per-seat totals are one-hot weighted sums of `o[t]`; the linear and squared
  gaps are `max_s total_s - min_s total_s`.
- L2 is the max over seat pairs of the per-pack squared loading difference; it
  depends only on the cyclic seat distance, so it is encoded from the linear
  totals directly.
- Lag-1 precedence is `delta_t = (o[t] - o[t+1]) mod N`; full and within-block
  imbalances are `max - min` over the non-zero delta classes.

Objectives are lexicographic: linear gap, squared gap, L2, full lag-1
precedence, within-block precedence. The gap stages are solved first on the small
base model and must be OPTIMAL (that is the certification); only then are the L2
and precedence constraints added. Tie stages may return FEASIBLE and are fixed as
upper bounds. Shapes whose optimum only ties the reflected fallback are omitted,
exactly as the HiGHS generator did.

`o[0] == 0` fixes the global cyclic-shift symmetry; it is exact for every
objective here. Hints are shifted to match.

    uv run --with ortools==9.15.6755 --with tqdm python scripts/rochester-cpsat-table.py \
        --out rochester-exact-table.ts --compare old.ts --hint old.ts --workers 4

With `--compare`, the old offsets are the fallback: a shape keeps the old entry
unless the new `(L2, full precedence, within-block)` is strictly better, so the
shipped table never regresses.
"""

from __future__ import annotations

import argparse
import os
import re
import sys
import time
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

from ortools.sat.python import cp_model

SEATS = range(2, 11)
MAX_LENGTH = 30
MAX_BUNDLES = 250_000
GAP_DET_TIME = 30.0
TIE_DET_TIME = 10.0
GAP_WALL_TIME = 60.0
TIE_WALL_TIME = 30.0
def bundle_count(n: int, depth: int) -> int:
    total = 1
    for t in range(0, depth, n):
        size = min(n, depth - t)
        total *= size + (1 if size < n else 0)
    return total


def reflected(depth: int, n: int) -> list[int]:
    return [t % n if t // n % 2 == 0 else n - 1 - t % n for t in range(depth)]


def scores(order: list[int], n: int, K: int) -> tuple[int, int]:
    depth = len(order)
    curves = [[K - t for t in range(depth)], [(K - t) ** 2 for t in range(depth)]]
    gaps = []
    for curve in curves:
        totals = [sum(w for w, who in zip(curve, order) if who == i) for i in range(n)]
        gaps.append(max(totals) - min(totals))
    return tuple(gaps)


def precedence_imbalance(order: list[int], n: int, within_only: bool = False) -> int:
    counts = {k: 0 for k in range(1, n)}
    for t in range(len(order) - 1):
        if within_only and (t + 1) % n == 0:
            continue
        d = (order[t] - order[t + 1]) % n
        if d:
            counts[d] += 1
    vals = list(counts.values())
    return max(vals) - min(vals)


def l2_score(order: list[int], n: int, K: int) -> int:
    W = [
        [sum(K - t for t, x in enumerate(order) if (s + x) % n == b) for b in range(n)]
        for s in range(n)
    ]
    return max(
        sum((W[i][b] - W[j][b]) ** 2 for b in range(n))
        for i in range(n)
        for j in range(i + 1, n)
    )


def solve_shape(shape, hint=None, gap_det=GAP_DET_TIME, tie_det=TIE_DET_TIME,
                gap_wall=GAP_WALL_TIME, tie_wall=TIE_WALL_TIME):
    n, K, D = shape
    if D <= n:
        return shape, None, None, 'identity'
    if bundle_count(n, D) > MAX_BUNDLES:
        return shape, None, None, 'bundle_cap'

    model = cp_model.CpModel()
    o = [model.NewIntVar(0, n - 1, f'o{t}') for t in range(D)]
    for start in range(0, D, n):
        model.AddAllDifferent(o[start : start + min(n, D - start)])

    b = [[model.NewBoolVar(f'b{t}_{s}') for s in range(n)] for t in range(D)]
    for t in range(D):
        model.AddExactlyOne(b[t])
        for s in range(n):
            model.Add(o[t] == s).OnlyEnforceIf(b[t][s])
            model.Add(o[t] != s).OnlyEnforceIf(b[t][s].Not())
    for start in range(0, D, n):
        block = list(range(start, min(start + n, D)))
        for s in range(n):
            expr = sum(b[t][s] for t in block)
            model.Add(expr == 1 if len(block) == n else expr <= 1)

    wl = [K - t for t in range(D)]
    ws = [(K - t) ** 2 for t in range(D)]
    lin = [sum(wl[t] * b[t][s] for t in range(D)) for s in range(n)]
    sq = [sum(ws[t] * b[t][s] for t in range(D)) for s in range(n)]
    max_l, max_s = sum(wl), sum(ws)

    hiL = model.NewIntVar(0, max_l, 'hiL')
    loL = model.NewIntVar(0, max_l, 'loL')
    hiS = model.NewIntVar(0, max_s, 'hiS')
    loS = model.NewIntVar(0, max_s, 'loS')
    for s in range(n):
        model.Add(hiL >= lin[s])
        model.Add(loL <= lin[s])
        model.Add(hiS >= sq[s])
        model.Add(loS <= sq[s])
    L = model.NewIntVar(0, max_l, 'L')
    S = model.NewIntVar(0, max_s, 'S')
    model.Add(L == hiL - loL)
    model.Add(S == hiS - loS)

    model.Add(o[0] == 0)  # exact global cyclic-shift symmetry break
    if hint is not None and len(hint) == D:
        shift = int(hint[0]) % n
        hint = [(int(x) - shift) % n for x in hint]
    best = [int(x) for x in hint] if hint is not None and len(hint) == D else None

    solver = cp_model.CpSolver()
    solver.parameters.num_search_workers = 1
    solver.parameters.random_seed = 0

    def run(objective, det, wall):
        nonlocal best
        model.ClearHints()
        if best is not None:
            for t, v in enumerate(best):
                model.AddHint(o[t], v)
        model.Minimize(objective)
        invalid = model.Validate()
        if invalid:
            return f'INVALID:{invalid[:120]}', None
        solver.parameters.max_deterministic_time = det
        solver.parameters.max_time_in_seconds = wall
        status = solver.Solve(model)
        name = solver.StatusName(status) or str(status)
        if status == cp_model.OPTIMAL:
            value = int(solver.Value(objective))
            best = [int(solver.Value(v)) for v in o]
            model.Add(objective == value)
            return name, value
        if status == cp_model.FEASIBLE:
            value = int(solver.Value(objective))
            best = [int(solver.Value(v)) for v in o]
            model.Add(objective <= value)
            return name, value
        return name, None

    # Gap certification on the small base model.
    status, _ = run(L, gap_det, gap_wall)
    if status != 'OPTIMAL':
        return shape, None, None, f'L:{status}'
    l_star = int(solver.Value(L))

    status, _ = run(S, gap_det, gap_wall)
    if status != 'OPTIMAL':
        return shape, None, None, f'S:{status}'
    s_star = int(solver.Value(S))

    ref = reflected(D, n)
    if (l_star, s_star) == scores(ref, n, K):
        return shape, None, (l_star, s_star), 'reflection'

    # L2, added only after the gaps are fixed.
    A = [model.NewIntVar(0, max_l, f'A{s}') for s in range(n)]
    for s in range(n):
        model.Add(A[s] == lin[s])
    l2_terms = []
    for d in range(1, n // 2 + 1):
        terms = []
        for u in range(n):
            diff = model.NewIntVar(-max_l, max_l, f'diff_{d}_{u}')
            model.Add(diff == A[u] - A[(u - d) % n])
            square = model.NewIntVar(0, max_l * max_l, f'sq_{d}_{u}')
            model.AddMultiplicationEquality(square, [diff, diff])
            terms.append(square)
        term = model.NewIntVar(0, n * max_l * max_l, f'Sd{d}')
        model.Add(term == sum(terms))
        l2_terms.append(term)
    L2 = model.NewIntVar(0, n * max_l * max_l, 'L2')
    if len(l2_terms) == 1:
        model.Add(L2 == l2_terms[0])
    else:
        model.AddMaxEquality(L2, l2_terms)

    status, l2_val = run(L2, tie_det, tie_wall)
    if status in ('OPTIMAL', 'FEASIBLE'):
        if status == 'OPTIMAL' and l2_val != l2_score(best, n, K):
            return shape, None, (l_star, s_star), 'l2_encode_mismatch'
    else:
        # Keep the S-optimal solution and cap L2 at its value, then still try
        # precedence; the old-table merge rejects any net regression.
        model.Add(L2 <= l2_score(best, n, K))

    # Precedence, added last.
    deltas = []
    for t in range(D - 1):
        dt = model.NewIntVar(0, n - 1, f'd{t}')
        model.AddModuloEquality(dt, o[t] - o[t + 1] + n, n)
        deltas.append(dt)

    def imbalance(indices, name, exact_sum=False):
        classes = []
        for k in range(1, n):
            hits = [model.NewBoolVar(f'{name}_{t}_{k}') for t in indices]
            for t, v in zip(indices, hits):
                model.Add(deltas[t] == k).OnlyEnforceIf(v)
                model.Add(deltas[t] != k).OnlyEnforceIf(v.Not())
            classes.append(sum(hits))
        if exact_sum:
            model.Add(sum(classes) == len(indices))
        hi = model.NewIntVar(0, len(indices), f'{name}_hi')
        lo = model.NewIntVar(0, len(indices), f'{name}_lo')
        for c in classes:
            model.Add(hi >= c)
            model.Add(lo <= c)
        p = model.NewIntVar(0, len(indices), f'{name}_p')
        model.Add(p == hi - lo)
        return p

    P = imbalance(list(range(D - 1)), 'full')
    within_idx = [t for t in range(D - 1) if (t + 1) % n != 0]
    Pw = imbalance(within_idx, 'within', exact_sum=True) if within_idx else None

    status, _ = run(P, tie_det, tie_wall)
    if status not in ('OPTIMAL', 'FEASIBLE'):
        model.Add(P <= precedence_imbalance(best, n))
    if Pw is not None:
        run(Pw, tie_det, tie_wall)

    if best is None:
        return shape, None, (l_star, s_star), 'no_solution'
    if scores(best, n, K) != (l_star, s_star):
        return shape, None, (l_star, s_star), 'gap_mismatch'
    return shape, best, (l_star, s_star), 'ok'


def parse_table(path: Path):
    text = path.read_text()
    out = {}
    for n, k, d, body in re.findall(r"'(\d+):(\d+):(\d+)':\s*\[([^\]]*)\]", text):
        out[(int(n), int(k), int(d))] = [int(x) for x in body.replace(' ', '').split(',') if x]
    return out


def write_table(results, path: Path):
    lines = [
        '/**',
        ' * Exact Rochester pack offsets, generated by scripts/rochester-cpsat-table.py.',
        ' *',
        ' * Keyed `"<seats>:<packSize>:<depth>"`; the value is `offset[t]` for pick `t` of a',
        ' * round, applied as `pack = (seat + round + offset[t]) mod seats`. The objective is',
        ' * lexicographic: linear gap, squared gap, L2, full lag-1 precedence, within-block',
        ' * precedence. Only shapes whose optimum strictly beats the reflected fallback are',
        ' * emitted; `fairPackIndex` reflects elsewhere.',
        ' */',
        'export const EXACT_ROCHESTER_OFFSETS: Record<string, readonly number[]> = {',
    ]
    for (n, k, d) in sorted(results):
        lines.append(f"\t'{n}:{k}:{d}': [{', '.join(str(x) for x in results[(n, k, d)])}],")
    lines.append('};')
    path.write_text('\n'.join(lines) + '\n')


def metrics(order, n, k):
    return (l2_score(order, n, k), precedence_imbalance(order, n),
            precedence_imbalance(order, n, within_only=True))


def verify(results, old):
    for (n, k, d), order in results.items():
        if len(order) != d:
            raise SystemExit(f'bad length {n}:{k}:{d}: {len(order)}')
        for start in range(0, d, n):
            block = order[start : start + n]
            if len(set(block)) != len(block):
                raise SystemExit(f'bad block {n}:{k}:{d}: {order}')
        if (n, k, d) in old and scores(order, n, k) > scores(old[(n, k, d)], n, k):
            raise SystemExit(
                f'gap regression {n}:{k}:{d}: {scores(order, n, k)} > '
                f'{scores(old[(n, k, d)], n, k)}'
            )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', type=Path, default=Path('rochester-exact-table.ts'))
    ap.add_argument('--compare', type=Path, default=None)
    ap.add_argument('--hint', type=Path, default=None)
    ap.add_argument('--workers', type=int, default=os.cpu_count() or 1)
    ap.add_argument('--gap-det-time', type=float, default=GAP_DET_TIME)
    ap.add_argument('--tie-det-time', type=float, default=TIE_DET_TIME)
    ap.add_argument('--gap-wall-time', type=float, default=GAP_WALL_TIME)
    ap.add_argument('--tie-wall-time', type=float, default=TIE_WALL_TIME)
    ap.add_argument('--checkpoint-every', type=int, default=200)
    ap.add_argument('--shapes', default=None, help='comma-separated n:K:D for a quick test')
    ap.add_argument('--max-length', type=int, default=MAX_LENGTH)
    args = ap.parse_args()

    if args.shapes:
        shapes = [tuple(int(x) for x in part.split(':')) for part in args.shapes.split(',')]
    else:
        shapes = [
            (n, K, D)
            for n in SEATS
            for K in range(n + 1, args.max_length + 1)
            for D in range(n + 1, K + 1)
            if bundle_count(n, D) <= MAX_BUNDLES
        ]
    shapes.sort(key=lambda s: (-s[0], -s[2], -s[1]))  # hardest first

    hints = parse_table(args.hint) if args.hint and args.hint.exists() else {}
    old = parse_table(args.compare) if args.compare and args.compare.exists() else {}
    strict = args.shapes is None and bool(old)

    start = time.perf_counter()
    results, statuses = {}, {}
    improved = kept = added = gap_up = 0
    l2_up = prec_up = 0
    from tqdm import tqdm

    def checkpoint():
        write_table(results, args.out.parent / (args.out.stem + '.partial.ts'))

    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        futures = {
            pool.submit(
                solve_shape, s, hints.get(s), args.gap_det_time, args.tie_det_time,
                args.gap_wall_time, args.tie_wall_time,
            ): s
            for s in shapes
        }
        for done, future in enumerate(tqdm(as_completed(futures), total=len(futures),
                                           desc='shapes', file=sys.stderr), 1):
            shape, order, gaps, status = future.result()
            statuses[shape] = status
            if status not in ('ok', 'reflection', 'identity', 'bundle_cap'):
                print(f'{shape[0]}:{shape[1]}:{shape[2]} {status}', file=sys.stderr)
            if order is None:
                if shape in old:
                    results[shape] = old[shape]
                    kept += 1
                continue
            n, k, d = shape
            if shape in old:
                new_gaps = scores(order, n, k)
                old_gaps = scores(old[shape], n, k)
                if new_gaps < old_gaps:
                    results[shape] = order
                    improved += 1
                    gap_up += 1
                elif new_gaps > old_gaps:
                    results[shape] = old[shape]
                    kept += 1
                else:
                    new_m = metrics(order, n, k)
                    old_m = metrics(old[shape], n, k)
                    if new_m < old_m:
                        results[shape] = order
                        improved += 1
                        if new_m[0] < old_m[0]:
                            l2_up += 1
                        if new_m[1:] < old_m[1:]:
                            prec_up += 1
                    else:
                        results[shape] = old[shape]
                        kept += 1
            else:
                results[shape] = order
                added += 1
            if args.checkpoint_every and done % args.checkpoint_every == 0:
                checkpoint()

    write_table(results, args.out)
    elapsed = time.perf_counter() - start
    counts = {}
    for status in statuses.values():
        key = status.split(':')[0]
        counts[key] = counts.get(key, 0) + 1
    print(f'shapes={len(shapes)} emitted={len(results)} seconds={elapsed:.1f}', file=sys.stderr)
    print('status=' + ', '.join(f'{k}:{v}' for k, v in sorted(counts.items())), file=sys.stderr)

    verify(results, old)

    if old:
        removed = sorted(set(old) - set(results))
        common = set(results) & set(old)
        unchanged = sum(1 for s in common if results[s] == old[s])
        print(
            f'compare: added={added} removed={len(removed)} improved={improved} '
            f'kept_old={kept} unchanged={unchanged} gap_up={gap_up} '
            f'l2_up={l2_up} prec_up={prec_up}',
            file=sys.stderr,
        )
        if added:
            print('added: ' + ' '.join(f'{n}:{k}:{d}' for n, k, d in sorted(
                set(results) - set(old))), file=sys.stderr)
        if removed and strict:
            print('removed: ' + ' '.join(f'{n}:{k}:{d}' for n, k, d in removed), file=sys.stderr)
            sys.exit(1)


if __name__ == '__main__':
    main()
