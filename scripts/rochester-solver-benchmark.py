"""Run with python scripts/rochester-solver-benchmark.py (requires the highs executable)."""

import subprocess
from itertools import product
from math import comb
from pathlib import Path
from tempfile import TemporaryDirectory


def scores(order, n, K):
    depth = len(order)
    weights = [
        range(K, K - depth, -1),
        [(K - t) ** 2 for t in range(depth)],
        [int(t == 0) for t in range(depth)],
        [int(t < 2) for t in range(depth)],
        [8, 4] + [1] * (depth - 2),
    ]
    gaps = []
    for curve in weights:
        totals = [
            sum(w for w, recipient in zip(curve, order) if recipient == i)
            for i in range(n)
        ]
        gaps.append(max(totals) - min(totals))
    return tuple(gaps)


def constructions(n, depth):
    histories = [[] for _ in range(n)]
    greedy = []
    tm = []
    for t in range(depth):
        # Select the smallest previous sum of q^r near q=1 from below.
        # Cyclic shifts give all players compatible minimum-cost matchings.
        candidates = [
            i for i in range(n) if not histories[i] or histories[i][-1] < t - t % n
        ]
        i = min(
            candidates,
            key=lambda j: tuple(
                (-1) ** d * sum(comb(r, d) for r in histories[j]) for d in range(t + 1)
            ),
        )
        greedy.append(i)
        histories[i].append(t)
        digits, value = 0, t
        while value:
            digits += value % n
            value //= n
        tm.append(digits % n)
    return {
        "cyclic": [t % n for t in range(depth)],
        "reflected": [t % n if t // n % 2 == 0 else n - 1 - t % n for t in range(depth)],
        "digit-sum": tm,
        "greedy": greedy,
    }


def optimize(n, K, D, models, tier_first=False):
    # A bundle is one seat's permitted visit times in a single physical pack.
    # Select disjoint bundles covering all times. Shifting seat labels constructs
    # the other packs, so any solution extends to the full simultaneous table.
    blocks = [list(range(t, min(t + n, D))) for t in range(0, D, n)]
    if len(blocks[-1]) < n:
        blocks[-1].append(None)
    bundles = [tuple(t for t in bundle if t is not None) for bundle in product(*blocks)]
    # Each seat has a first visit (all benchmark cases have D >= n).
    values = [
        [
            sum(K - t for t in b),
            sum((K - t) ** 2 for t in b),
            sum(8 if t == 0 else 4 if t == 1 else 1 for t in b),
        ]
        for b in bundles
    ]
    priority = [2, 0, 1] if tier_first else [0, 1]
    # An integer radix exceeding every lower-priority gap implements lex ordering.
    limits = [max(v[d] for v in values) for d in range(3)]
    objective = ""
    weight = 1
    for d in reversed(priority):
        objective += f" + {weight} hi{d} - {weight} lo{d}"
        weight *= limits[d] + 1
    lines = ["Minimize", " obj: " + objective, "Subject To"]
    for t in range(D):
        lines.append(
            " + ".join(f"x{i}" for i, b in enumerate(bundles) if t in b) + " = 1"
        )
    # Exactly one bundle starts at each first-block position. Its value is linear.
    for t in range(n):
        for d in priority:
            score = " + ".join(
                f"{v[d]} x{i}" for i, v in enumerate(values) if bundles[i][0] == t
            )
            lines.extend([score + f" - hi{d} <= 0", score + f" - lo{d} >= 0"])
    lines += ["Binary", " ".join(f"x{i}" for i in range(len(bundles))), "End"]
    with TemporaryDirectory() as path:
        root = Path(path)
        (root / "model.lp").write_text("\n".join(lines))
        # All settings live in the options file: the CLI flag set differs between
        # HiGHS releases (1.14.0 has no `--threads`), while this form works on 1.14 and 1.16.
        (root / "options").write_text(
            "threads = 1\nparallel = off\nrandom_seed = 0\n"
            "mip_rel_gap = 0\nmip_abs_gap = 0\nsolution_file = result\n"
        )
        proc = subprocess.run(
            ["highs", "--options_file", "options", "model.lp"],
            check=True,
            cwd=root,
            capture_output=True,
            text=True,
        )
        result = (root / "result").read_text() if (root / "result").exists() else ""
        order = [None] * D
        for line in result.split("# Rows")[0].splitlines():
            parts = line.split()
            if len(parts) == 2 and parts[0].startswith("x") and float(parts[1]) > 0.5:
                b = bundles[int(parts[0][1:])]
                for t in b:
                    order[t] = b[0]
        optimal = "Model status\nOptimal" in result
        if not optimal and "Time limit reached" not in (result + proc.stdout):
            raise RuntimeError(proc.stdout[-2000:])
        candidates = list(models.values())
        if None not in order:
            candidates.append(order)

        def key(s):
            a, b, _, _, c = scores(s, n, K)
            return (c, a, b) if tier_first else (a, b)

        winner = min(candidates, key=key)
        if optimal:
            assert None not in order and key(winner) == key(order)
        return winner, "exact" if optimal else "best found"


if __name__ == "__main__":
    print("seats pack depth | gaps: linear/squared/top1/top2/tier(8,4,1...)", flush=True)
    # Full rounds (K == D) across seats plus the four-seat 15/15/10 Rochester.
    shapes = [
        (2, 8, 8),
        *[(n, K, K) for n in range(2, 11) for K in (10, 15)],
        (4, 15, 10),
    ]
    four_seat_orders = {}
    for n, K, D in shapes:
        methods = constructions(n, D)
        for tier_first in (False, True):
            schedule, status = optimize(n, K, D, methods, tier_first)
            methods[("tier-first" if tier_first else "linear-first") + " " + status] = (
                schedule
            )
        if n == 4:
            four_seat_orders[(K, D)] = methods.copy()
        for name, schedule in methods.items():
            for start in range(0, D, n):
                block = schedule[start : start + n]
                assert len(set(block)) == len(block)
            print(n, K, D, name, "/".join(map(str, scores(schedule, n, K))), flush=True)

    # One exceptional pack per round. Its first two picks earn +7/+3;
    # every other card has the same base value. Enumerate all 4^3 placements.
    # Orders are pack offsets for seat zero; shifting labels fills the table.
    print("Four-seat 15/15/10 draft: premium-score seat gaps (mean / worst)")
    rounds = ((15, 15), (15, 15), (15, 10))
    for name in four_seat_orders[(15, 15)]:
        gaps = []
        for hot_packs in product(range(4), repeat=3):
            totals = [0] * 4
            for r, (hot, key) in enumerate(zip(hot_packs, rounds)):
                order = four_seat_orders[key][name]
                for t, bonus in enumerate((7, 3)):
                    totals[(hot - r - order[t]) % 4] += bonus
            gaps.append(max(totals) - min(totals))
        print(name, sum(gaps) / len(gaps), max(gaps))
