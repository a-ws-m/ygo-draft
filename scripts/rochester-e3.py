"""E3: order-vs-collation spread and cube covariates from the synergy CSVs.

Reads the committed per-cube result CSVs and their `.meta.json` headers. For a
fixed strength (default 1) and lookahead (default 0) it builds the complete
schedule × collation layout (`ordinary`, `permuted`, `clustered`, `dispersed`) and
reports the spread of each metric across schedules (order effect) versus across
collation scenarios (collation effect). It also tabulates the default-vs-exact
weak-seat delta against each cube's archetype covariates.

    python3 scripts/rochester-e3.py
"""

import csv
import json
from pathlib import Path

DIR = Path("docs/galois/synergy")
CUBES = ["goat-cube", "edison-cube", "demigamers-gx-cube", "generic-cube-magnum-opus"]
SCHEDULES = ["default", "exact", "exact-remapped", "reflected", "cyclic-reflected", "xor"]
MODES = ["ordinary", "permuted", "clustered", "dispersed"]
METRICS = ["meanWeak", "meanGap", "meanPairs", "meanSplitUncompleted"]


def load(name):
    with open(DIR / f"{name}.csv", newline="") as f:
        return list(csv.DictReader(f))


def spread(xs):
    return max(xs) - min(xs)


def layout(cube, strength, look):
    rows = load(cube)
    return {
        (r["mode"], r["schedule"]): r
        for r in rows
        if float(r["strength"]) == strength and r["lookahead"] == str(look)
    }


def order_vs_collation():
    print("## Order vs collation spread (strength 1, lookahead 0)\n")
    print("| cube | metric | order range (mean over collations) | collation range (mean over schedules) |")
    print("|---|---|---:|---:|")
    for cube in CUBES:
        cell = layout(cube, 1, 0)
        for metric in METRICS:
            order = [spread([float(cell[(m, s)][metric]) for s in SCHEDULES]) for m in MODES]
            coll = [spread([float(cell[(m, s)][metric]) for m in MODES]) for s in SCHEDULES]
            print(f"| {cube} | {metric} | {sum(order)/len(order):.4f} | {sum(coll)/len(coll):.4f} |")


def delta_vs_covariates():
    print("\n## default-vs-exact weak-seat delta vs cube covariates (ordinary, lookahead 0)\n")
    print("| cube | taggedFraction | sEff | delta s0 | delta s1 |")
    print("|---|---:|---:|---:|---:|")
    for cube in CUBES:
        meta = json.load(open(DIR / f"{cube}.meta.json"))
        c0, c1 = layout(cube, 0, 0), layout(cube, 1, 0)
        d0 = float(c0[("ordinary", "default")]["pairedWeakVsExact"])
        d1 = float(c1[("ordinary", "default")]["pairedWeakVsExact"])
        print(f"| {cube} | {meta['taggedFraction']:.3f} | {meta['sEff']} | {d0:.4f} | {d1:.4f} |")


if __name__ == "__main__":
    order_vs_collation()
    delta_vs_covariates()
