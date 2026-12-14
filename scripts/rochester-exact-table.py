"""Generate the exact Rochester offset table.

LEGACY: superseded by `scripts/rochester-cpsat-table.py` on 2026-12-14. Retained
for reference; the generated HiGHS table and run log are archived under
`docs/galois/highs/`.

For every admitted (seats, pack size, pick depth) shape, solve the fairness MIP
(the same model as scripts/rochester-solver-benchmark.py) with the `highs`
executable and emit the winning offsets as a TypeScript constant. Reflection is
preferred whenever it ties the certified optimum, so the table only differs from
the fallback where it helps.

A shape is `(N, K, D)`: `N` seats and a full `K`-card pack in which every seat
makes `D` picks (so `N < D <= K`; `D <= N` is exactly the first-`D` reflection
and is never emitted). For a draft the depths are spread evenly over
`R = ceil(T/K)` rounds: `q = T // R`, `m = T % R`, and round `r` uses
`D = q + 1` for `r < m` else `D = q`. Weights are `K - t` and `(K - t)^2` for
pick `t = 0..D-1`; gaps are max-minus-min of the per-seat weighted totals.

    python3 scripts/rochester-exact-table.py > src/lib/utils/rochester-exact-table.ts

Shapes are solved in parallel across CPUs (each solve is single-threaded; MIP
parallelism does not help here). Progress goes to stderr, so stdout stays a
clean TS file. Shapes whose bundle enumeration is too large are skipped and
stay on the reflection fallback.
"""

import os
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor, as_completed
from itertools import product
from pathlib import Path
from tempfile import TemporaryDirectory

from tqdm import tqdm

# Admitted seat counts, the pack sizes to solve, and pick depths per pack.
SEATS = range(2, 11)
MAX_LENGTH = 30  # max pack size K
# Skip a shape whose bundle enumeration exceeds this (the LP becomes unsolvable).
MAX_BUNDLES = 250_000
# A single solve may not run longer than this; treat a timeout as "skip".
SOLVE_TIMEOUT_S = 600


def scores(order, n, K):
    """The (linear, squared) fairness gaps for one seat-0 order; lower is better."""
    depth = len(order)
    curves = [[K - t for t in range(depth)], [(K - t) ** 2 for t in range(depth)]]
    gaps = []
    for curve in curves:
        totals = [sum(w for w, who in zip(curve, order) if who == i) for i in range(n)]
        gaps.append(max(totals) - min(totals))
    return tuple(gaps)


def reflected(depth, n):
    return [t % n if t // n % 2 == 0 else n - 1 - t % n for t in range(depth)]


def bundle_count(n, depth):
    total = 1
    for t in range(0, depth, n):
        size = min(n, depth - t)
        total *= size + (1 if size < n else 0)
    return total


def solve_exact(n, K, D):
    """Solve the bundle MIP; return the decoded order, or None if not optimal."""
    if D <= n:
        return list(range(D))
    blocks = [list(range(t, min(t + n, D))) for t in range(0, D, n)]
    if len(blocks[-1]) < n:
        blocks[-1].append(None)
    bundles = [tuple(t for t in b if t is not None) for b in product(*blocks)]
    values = [[sum(K - t for t in b), sum((K - t) ** 2 for t in b)] for b in bundles]
    limits = [max(v[d] for v in values) for d in range(2)]
    objective, weight = "", 1
    for d in (1, 0):  # linear (d=0) is primary
        objective += f" + {weight} hi{d} - {weight} lo{d}"
        weight *= limits[d] + 1
    lines = ["Minimize", " obj:" + objective, "Subject To"]
    for t in range(D):
        lines.append(" + ".join(f"x{i}" for i, b in enumerate(bundles) if t in b) + " = 1")
    for t in range(n):
        for d in (0, 1):
            score = " + ".join(f"{v[d]} x{i}" for i, v in enumerate(values) if bundles[i][0] == t)
            lines.extend([score + f" - hi{d} <= 0", score + f" - lo{d} >= 0"])
    lines += ["Binary", " ".join(f"x{i}" for i in range(len(bundles))), "End"]
    with TemporaryDirectory() as path:
        root = Path(path)
        (root / "model.lp").write_text("\n".join(lines))
        # Every solver setting lives in the options file: the CLI flag set differs
        # between HiGHS releases (1.14.0 has no `--threads`), while this form is
        # accepted by both 1.14 and 1.16.
        (root / "options").write_text(
            "threads = 1\nparallel = off\nrandom_seed = 0\n"
            "mip_rel_gap = 0\nmip_abs_gap = 0\nsolution_file = result\n"
        )
        try:
            subprocess.run(
                ["highs", "--options_file", "options", "model.lp"],
                cwd=root, capture_output=True, text=True, timeout=SOLVE_TIMEOUT_S,
            )
        except subprocess.TimeoutExpired:
            return None
        result = (root / "result").read_text() if (root / "result").exists() else ""
        if "Model status\nOptimal" not in result:
            return None
        order = [None] * D
        for line in result.split("# Rows")[0].splitlines():
            parts = line.split()
            if len(parts) == 2 and parts[0].startswith("x") and float(parts[1]) > 0.5:
                b = bundles[int(parts[0][1:])]
                for t in b:
                    order[t] = b[0]
        return order if None not in order else None


def solve_shape(shape):
    """Worker entry point: solve one (seats, pack size, depth), preferring reflection on ties."""
    n, K, D = shape
    order = solve_exact(n, K, D)
    if order is None:
        return shape, None, None
    fallback = reflected(D, n)
    chosen = fallback if scores(fallback, n, K) == scores(order, n, K) else order
    return shape, chosen, scores(order, n, K)


def main():
    shapes = [
        (n, K, D)
        for n in SEATS
        for K in range(n, MAX_LENGTH + 1)
        for D in range(n + 1, K + 1)  # D <= n is identity -> reflection
        if bundle_count(n, D) <= MAX_BUNDLES
    ]
    results = {}
    with ProcessPoolExecutor(max_workers=os.cpu_count()) as pool:
        futures = {pool.submit(solve_shape, s): s for s in shapes}
        bar = tqdm(as_completed(futures), total=len(shapes), desc="shapes", file=sys.stderr)
        for future in bar:
            shape, chosen, optimum = future.result()
            if chosen is None:
                bar.write(f"skip {shape}: not optimal", file=sys.stderr)
                continue
            if chosen == reflected(shape[2], shape[0]):
                continue  # reflection already optimal -> omit
            results[shape] = chosen
            bar.write(
                f"{shape} gaps={scores(chosen, shape[0], shape[1])} optimum={optimum}",
                file=sys.stderr,
            )

    out = sys.stdout
    out.write("/**\n")
    out.write(" * Exact Rochester pack offsets, generated by scripts/rochester-exact-table.py.\n")
    out.write(" *\n")
    out.write(' * Keyed `"<seats>:<packSize>:<depth>"`; the value is `offset[t]` for pick `t` of a\n')
    out.write(" * round, applied as `pack = (seat + round + offset[t]) mod seats`. Only shapes where the\n")
    out.write(" * exact order beats the reflected fallback are emitted; `fairPackIndex` reflects elsewhere.\n")
    out.write(" */\n")
    out.write("export const EXACT_ROCHESTER_OFFSETS: Record<string, readonly number[]> = {\n")
    for (n, K, D) in sorted(results):
        order = results[(n, K, D)]
        out.write(f"\t'{n}:{K}:{D}': [{', '.join(str(x) for x in order)}],\n")
    out.write("};\n")


if __name__ == "__main__":
    main()
