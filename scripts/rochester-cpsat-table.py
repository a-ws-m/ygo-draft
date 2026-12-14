#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10"
# dependencies = ["ortools==9.15.6755", "tqdm"]
# ///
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
upper bounds. Shapes whose selected full tuple ties the reflected fallback are omitted,
after comparing all eligible witnesses.

`o[0] == 0` fixes the global cyclic-shift symmetry; it is exact for every
objective here. Hints are shifted to match.

    uv run --with ortools==9.15.6755 --with tqdm python scripts/rochester-cpsat-table.py \
        --out rochester-exact-table.ts --compare old.ts --hint old.ts --workers 4

A comparison baseline competes on all five scores. Equal scores prefer
reflection, then the baseline, then the solver witness.
"""

from __future__ import annotations

import hashlib
import json
import tempfile
import ortools
import argparse
import os
import re
import sys
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

from ortools.sat.python import cp_model

MODEL = "latin-offset-linear-squared-l2-nonzero-lag1-v1"
STAGES = ("L", "S", "L2", "full_p", "within_p")

SEATS = range(2, 11)
MAX_LENGTH = 30
GAP_DET_TIME = 30.0
TIE_DET_TIME = 10.0
GAP_WALL_TIME = 60.0
TIE_WALL_TIME = 30.0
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


def refine_labels(order, n, k):
    """Swap offset labels while the secondary objective strictly improves."""
    best = order
    best_score = metrics(best, n, k)
    while True:
        previous = best
        for a in range(1, n):
            for b in range(a + 1, n):
                trial = [b if x == a else a if x == b else x for x in previous]
                score = metrics(trial, n, k)
                if score < best_score:
                    best, best_score = trial, score
        if best is previous:
            return best


def solve_shape(shape, hint=None, gap_det=GAP_DET_TIME, tie_det=TIE_DET_TIME,
                gap_wall=GAP_WALL_TIME, tie_wall=TIE_WALL_TIME, resume=None):
    n, K, D = shape
    inherited, prefix = resume or (None, {})
    if len(prefix) == len(STAGES):
        return shape, inherited, scores(inherited, n, K), 'reused', prefix
    if not (2 <= n and 1 <= D <= K):
        raise ValueError(f'invalid shape: {shape}')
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
    # Relabelling offsets leaves both primary gaps invariant. During their
    # certification only, search one representative per permutation orbit.
    canonical = model.NewBoolVar('canonical_first_block')
    for t in range(min(n,D)):
        model.Add(o[t] == t).OnlyEnforceIf(canonical)
    model.AddAssumption(canonical)
    ref = reflected(D, n)
    seeds = [ref, [(v + t // (2*n)) % n for t, v in enumerate(ref)]]
    if hint is not None:
        seeds.append(hint)
    if inherited is not None:
        seeds.append(inherited)
    seed = min(seeds, key=lambda order: scores(order, n, K))
    labels = {v:i for i,v in enumerate(seed[:n])}
    best = [labels[v] for v in seed]
    seed_l, seed_s = scores(best, n, K)
    model.Add(L <= seed_l)
    # Integer seat totals can only all be equal when their sum divides by n.
    model.Add(L >= int(sum(wl) % n != 0))
    model.Add(S >= int(sum(ws) % n != 0))

    solver = cp_model.CpSolver()
    solver.parameters.num_search_workers = 1
    solver.parameters.random_seed = 0

    stages = {}
    witnesses = []

    def run(objective, det, wall):
        nonlocal best
        name = objective.Name()
        if name in prefix:
            stages[name] = prefix[name]
            value = prefix[name]['value']
            model.Add(objective == value)
            # The saved witness satisfies the certified prefix. For the two
            # primary stages normalize its labels to satisfy the assumption.
            if name in ('L', 'S'):
                normalize = {v:i for i,v in enumerate(inherited[:n])}
                best = [normalize[x] for x in inherited]
            else:
                best = list(inherited)
            return 'OPTIMAL', value
        if name in ('L', 'S'):
            power = 1 if name == 'L' else 2
            value = scores(best,n,K)[power-1]
            bound = int(sum(w**power for w in wl) % n != 0)
            if D <= n:
                bound = value  # all valid assignments permute the same distinct pick weights
            if value == bound:
                model.Add(objective == value)
                stages[name] = dict(status='OPTIMAL', value=value, bound=bound, proof='distinct picks' if D <= n else 'integer lower bound')
                return 'OPTIMAL', value
        model.ClearHints()
        if best is not None:
            for t, v in enumerate(best):
                model.AddHint(o[t], v)
        model.Minimize(objective)
        invalid = model.Validate()
        if invalid:
            raise ValueError(invalid)
        solver.parameters.max_deterministic_time = det
        solver.parameters.max_time_in_seconds = wall
        status = solver.Solve(model)
        name = solver.StatusName(status) or str(status)
        stages[objective.Name()] = {
            'status': name, 'bound': solver.BestObjectiveBound(),
            'value': solver.Value(objective) if status in (cp_model.OPTIMAL, cp_model.FEASIBLE) else None,
        }
        if status in (cp_model.OPTIMAL, cp_model.FEASIBLE) and objective.Name() != 'L':
            witnesses.append([solver.Value(v) for v in o])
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
    status, l_star = run(L, gap_det, gap_wall)
    if status != 'OPTIMAL':
        return shape, None, None, f'L:{status}', stages


    if l_star == seed_l:
        model.Add(S <= seed_s)
    status, s_star = run(S, gap_det, gap_wall)
    if status != 'OPTIMAL':
        return shape, None, None, f'S:{status}', stages


    model.ClearAssumptions()
    model.Add(canonical == 0)  # cyclic distances depend on label assignment

    witnesses.extend(order for order in seeds if scores(order, n, K) == (l_star, s_star))
    best = refine_labels(min([best, *witnesses], key=lambda w: metrics(w,n,K)), n, K)
    witnesses.append(best)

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
            raise ValueError((shape, 'l2_encode_mismatch'))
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
        raise ValueError((shape, 'no_solution'))
    if scores(best, n, K) != (l_star, s_star):
        raise ValueError((shape, 'gap_mismatch'))
    winner = min(witnesses, key=lambda w: metrics(w, n, K))
    return shape, refine_labels(winner, n, K), (l_star, s_star), 'ok', stages


def parse_table(path: Path):
    text = path.read_text()
    if 'export const EXACT_ROCHESTER_OFFSETS' not in text:
        raise ValueError(f'invalid offset table: {path}')
    out = {}
    for n, k, d, body in re.findall(r"'(\d+):(\d+):(\d+)':\s*\[([^\]]*)\]", text):
        out[(int(n), int(k), int(d))] = [int(x) for x in body.replace(' ', '').split(',') if x]
    if len(out) != text.count("':"):
        raise ValueError(f'unparsed or duplicate keys: {path}')
    return out


def render_table(results):
    lines = [
        '/**',
        ' * Exact Rochester pack offsets, generated by scripts/rochester-cpsat-table.py.',
        ' *',
        ' * Keyed `"<seats>:<packSize>:<depth>"`; the value is `offset[t]` for pick `t` of a',
        ' * round, applied as `pack = (seat + round + offset[t]) mod seats`. The objective is',
        ' * lexicographic: linear gap, squared gap, L2, full lag-1 precedence, within-block',
        ' * precedence. Only shapes whose selected witness beats the reflected fallback are',
        ' * emitted; `fairPackIndex` reflects elsewhere.',
        ' */',
        'export const EXACT_ROCHESTER_OFFSETS: Record<string, readonly number[]> = {',
    ]
    for (n, k, d) in sorted(results):
        lines.append(f"\t'{n}:{k}:{d}': [{', '.join(str(x) for x in results[(n, k, d)])}],")
    lines.append('};')
    return '\n'.join(lines) + '\n'


def metrics(order, n, k):
    return (l2_score(order, n, k), precedence_imbalance(order, n),
            precedence_imbalance(order, n, within_only=True))


def objective(order, n, k):
    return scores(order, n, k) + metrics(order, n, k)


def verify(results, old):
    for (n, k, d), order in results.items():
        if len(order) != d or any(not 0 <= x < n for x in order):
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


def resume_prefixes(table, manifest_path, baseline):
    manifest = json.loads(manifest_path.read_text())
    digest = hashlib.sha256(table.read_bytes()).hexdigest()
    if digest != manifest['table_sha256']:
        raise ValueError('resume manifest does not match baseline table')
    # The first published manifest predates the explicit model identifier.
    if manifest.get('model') != MODEL and digest != '5d4a32b80fa2a2306e1605e9084a041783086be5ba1510165cd4469f9671152c':
        raise ValueError('incompatible resume model')
    resumes = {}
    for key, record in manifest['shapes'].items():
        shape = n,k,d = tuple(map(int,key.split(':')))
        order = baseline.get(shape, reflected(d,n))
        values = objective(order,n,k)
        if values != tuple(record['scores']):
            raise ValueError(f'resume witness mismatch for {key}')
        prefix = {}
        for name, value in zip(STAGES, values):
            stage = record['stages'].get(name, {})
            if stage.get('status') != 'OPTIMAL' or stage['value'] != value or stage['bound'] != value:
                break
            prefix[name] = stage
        if prefix:
            resumes[shape] = order, prefix
    return resumes


def reachable_depths(n, k):
    """Depths requested by legal 8+ card decks and a 24..15000 card cube pool."""
    depths = set()
    for target in range(8, k * (15000 // (k*n)) + 1):
        rounds = (target + k - 1) // k
        if n*k*rounds >= 24:
            depths.add(target // rounds)
            depths.add((target + rounds - 1) // rounds)
    return depths


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', type=Path, default=Path('rochester-exact-table.ts'))
    ap.add_argument('--compare', type=Path, default=None)
    ap.add_argument('--resume-manifest', type=Path, help='reuse matching certified prefixes from --compare')
    ap.add_argument('--hint', type=Path, default=None)
    ap.add_argument('--workers', type=int, default=min(4, os.cpu_count() or 1))
    ap.add_argument('--gap-det-time', type=float, default=GAP_DET_TIME)
    ap.add_argument('--tie-det-time', type=float, default=TIE_DET_TIME)
    ap.add_argument('--gap-wall-time', type=float, default=GAP_WALL_TIME)
    ap.add_argument('--tie-wall-time', type=float, default=TIE_WALL_TIME)
    ap.add_argument('--checkpoint-every', type=int, default=200)
    ap.add_argument('--shapes', default=None, help='comma-separated n:K:D for a quick test')
    ap.add_argument('--max-length', type=int, default=MAX_LENGTH)
    ap.add_argument('--reachable-only', action='store_true',
                    help='restrict a fresh research cohort to depths produced by legal deck targets')
    ap.add_argument('--include-short-depths', action='store_true',
                    help='also optimize secondary objectives for D <= N (research cohort)')
    args = ap.parse_args()

    if args.shapes:
        shapes = [tuple(int(x) for x in part.split(':')) for part in args.shapes.split(',')]
    else:
        shapes = [
            (n, K, D)
            for n in SEATS
            for K in range(n if args.include_short_depths else n+1, args.max_length + 1)
            for D in (sorted(reachable_depths(n,K)) if args.reachable_only else range(1,K+1))
            if args.include_short_depths or D > n
        ]
    shapes.sort(key=lambda s: (-s[0], -s[2], -s[1]))  # hardest first

    hints = parse_table(args.hint) if args.hint else {}
    old = parse_table(args.compare) if args.compare else {}
    if args.resume_manifest and not args.compare:
        ap.error("--resume-manifest requires --compare")
    resumes = resume_prefixes(args.compare, args.resume_manifest, old) if args.resume_manifest else {}
    verify(hints, {})
    verify(old, {})
    if args.shapes is None and set(old).difference(shapes):
        raise SystemExit('comparison contains shapes outside requested cohort')
    if args.shapes and args.out.exists():
        raise SystemExit('subset runs require a fresh output path')
    results, records = {}, {}
    from tqdm import tqdm

    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        futures = {
            pool.submit(
                solve_shape, s, hints.get(s), args.gap_det_time, args.tie_det_time,
                args.gap_wall_time, args.tie_wall_time, resumes.get(s),
            ): s
            for s in shapes
        }
        for done, future in enumerate(tqdm(as_completed(futures), total=len(futures),
                                           desc='shapes', file=sys.stderr), 1):
            shape, order, gaps, status, stages = future.result()
            n, k, d = shape
            candidates = [('reflection', reflected(d, n))]
            if shape in old:
                candidates.append(('baseline', old[shape]))
            if order is not None:
                verify({shape: order}, {})
                candidates.append(('solver', order))
            source, winner = min(candidates, key=lambda item: objective(item[1], n, k))
            score = objective(winner, n, k)
            if gaps is not None and score[:2] != gaps:
                raise ValueError(f'certificate mismatch for {shape}')
            if source != 'reflection':
                results[shape] = winner
            records[f'{n}:{k}:{d}'] = dict(source=source, scores=score, status=status,
                primary_certified=gaps is not None or status=='identity', stages=stages)
            if args.checkpoint_every and done % args.checkpoint_every == 0:
                atomic_write(args.out.with_suffix('.partial.ts'), render_table(results))

    publish(args.out, results, records, {s:o for s,o in old.items() if s in shapes})


def atomic_write(path, text):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
    try:
        tmp.write_text(text)
        tmp.chmod(path.stat().st_mode & 0o777 if path.exists() else 0o644)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def publish(path, results, records, baseline):
    verify(results, baseline)
    for shape, old in baseline.items():
        n,k,d = shape
        winner = results.get(shape, reflected(d,n))
        if objective(winner, n, k) > objective(old, n, k):
            raise ValueError(f'full objective regression: {shape}')
    for key, record in records.items():
        n, k, d = map(int, key.split(':'))
        selected = results.get((n,k,d), reflected(d,n))
        if tuple(record['scores']) != objective(selected, n, k):
            raise ValueError(f'manifest score mismatch: {key}')
        if (record['source'] == 'reflection') != ((n,k,d) not in results):
            raise ValueError(f'manifest source mismatch: {key}')
    table = render_table(results)
    manifest = dict(model=MODEL, ortools=ortools.__version__, table_sha256=hashlib.sha256(table.encode()).hexdigest(),
                    shapes=records)
    atomic_write(path.with_suffix('.manifest.json'), json.dumps(manifest, sort_keys=True, indent=2)+'\n')
    atomic_write(path, table)


if __name__ == '__main__':
    main()
