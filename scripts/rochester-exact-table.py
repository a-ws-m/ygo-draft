"""Generate the exact Rochester offset table.

For every admitted (seats, pack length) shape, solve the fairness MIP (the same
model as scripts/rochester-solver-benchmark.py) with the `highs` executable and
emit the winning offsets as a TypeScript constant. Reflection is preferred
whenever it ties the certified optimum, so the table only differs from the
current fallback where it helps.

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

# Admitted seat counts and the pack lengths to solve. A round length below the
# seat count is not legal ("pack size must be at least the number of players").
SEATS = range(2, 11)
MAX_LENGTH = 30
# Skip a shape whose bundle enumeration exceeds this (the LP becomes unsolvable).
MAX_BUNDLES = 250_000
# A single solve may not run longer than this; treat a timeout as "skip".
SOLVE_TIMEOUT_S = 600


def scores(order, n):
    """The (linear, squared) fairness gaps for one seat-0 order; lower is better."""
    k = len(order)
    curves = [range(k, 0, -1), [(k - t) ** 2 for t in range(k)]]
    gaps = []
    for curve in curves:
        totals = [sum(w for w, who in zip(curve, order) if who == i) for i in range(n)]
        gaps.append(max(totals) - min(totals))
    return tuple(gaps)


def reflected(k, n):
    return [t % n if t // n % 2 == 0 else n - 1 - t % n for t in range(k)]


def bundle_count(n, k):
    total = 1
    for t in range(0, k, n):
        size = min(n, k - t)
        total *= size + (1 if size < n else 0)
    return total


def solve_exact(n, k):
    """Solve the bundle MIP; return the decoded order, or None if not optimal."""
    blocks = [list(range(t, min(t + n, k))) for t in range(0, k, n)]
    if len(blocks[-1]) < n:
        blocks[-1].append(None)
    bundles = [tuple(t for t in b if t is not None) for b in product(*blocks)]
    values = [[sum(k - t for t in b), sum((k - t) ** 2 for t in b)] for b in bundles]
    limits = [max(v[d] for v in values) for d in range(2)]
    objective, weight = "", 1
    for d in (1, 0):
        objective += f" + {weight} hi{d} - {weight} lo{d}"
        weight *= limits[d] + 1
    lines = ["Minimize", " obj:" + objective, "Subject To"]
    for t in range(k):
        lines.append(" + ".join(f"x{i}" for i, b in enumerate(bundles) if t in b) + " = 1")
    for t in range(n):
        for d in (0, 1):
            score = " + ".join(
                f"{v[d]} x{i}" for i, v in enumerate(values) if bundles[i][0] == t
            )
            lines.extend([score + f" - hi{d} <= 0", score + f" - lo{d} >= 0"])
    lines += ["Binary", " ".join(f"x{i}" for i in range(len(bundles))), "End"]
    with TemporaryDirectory() as path:
        root = Path(path)
        (root / "model.lp").write_text("\n".join(lines))
        (root / "options").write_text("mip_rel_gap = 0\nmip_abs_gap = 0\n")
        try:
            subprocess.run(
                ["highs", "--threads", "1", "--parallel", "off", "--random_seed", "0",
                 "--options_file", "options", "--solution_file", "result", "model.lp"],
                cwd=root, capture_output=True, text=True, timeout=SOLVE_TIMEOUT_S,
            )
        except subprocess.TimeoutExpired:
            return None
        result = (root / "result").read_text() if (root / "result").exists() else ""
        if "Model status\nOptimal" not in result:
            return None
        order = [None] * k
        for line in result.split("# Rows")[0].splitlines():
            parts = line.split()
            if len(parts) == 2 and parts[0].startswith("x") and float(parts[1]) > 0.5:
                b = bundles[int(parts[0][1:])]
                for t in b:
                    order[t] = b[0]
        return order if None not in order else None


def solve_shape(shape):
    """Worker entry point: solve one (seats, length), preferring reflection on ties."""
    n, k = shape
    order = solve_exact(n, k)
    if order is None:
        return shape, None, None
    fallback = reflected(k, n)
    chosen = fallback if scores(fallback, n) == scores(order, n) else order
    return shape, chosen, scores(order, n)


def main():
    shapes = [
        (n, k)
        for n in SEATS
        for k in range(n, MAX_LENGTH + 1)
        if bundle_count(n, k) <= MAX_BUNDLES
    ]
    results = {}
    with ProcessPoolExecutor(max_workers=os.cpu_count()) as pool:
        futures = {pool.submit(solve_shape, s): s for s in shapes}
        bar = tqdm(as_completed(futures), total=len(shapes), desc="shapes", file=sys.stderr)
        for future in bar:
            shape, chosen, optimum = future.result()
            if chosen is None:
                bar.write(f"skip {shape[0]}x{shape[1]}: not optimal", file=sys.stderr)
                continue
            results[shape] = chosen
            bar.write(
                f"{shape[0]}x{shape[1]} gaps={scores(chosen, shape[0])} "
                f"optimum={optimum}",
                file=sys.stderr,
            )

    out = sys.stdout
    out.write("/**\n")
    out.write(" * Exact Rochester pack offsets, generated by scripts/rochester-exact-table.py.\n")
    out.write(" *\n")
    out.write(' * Keyed `"<seats>:<packLength>"`; the value is `offset[t]` for pick `t` of a\n')
    out.write(" * round, applied as `pack = (seat + round + offset[t]) mod seats`. Generated only\n")
    out.write(" * where the MIP is tractable; `fairPackIndex` falls back to reflection elsewhere.\n")
    out.write(" */\n")
    out.write("export const EXACT_ROCHESTER_OFFSETS: Record<string, readonly number[]> = {\n")
    for (n, k) in sorted(results):
        order = results[(n, k)]
        out.write(f"\t'{n}:{k}': [{', '.join(str(x) for x in order)}],\n")
    out.write("};\n")


if __name__ == "__main__":
    main()
