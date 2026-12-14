# E3 findings — order vs collation, and cube covariates

Computed by [`scripts/rochester-e3.py`](../../scripts/rochester-e3.py) from the
committed per-cube result CSVs at **strength 1, lookahead 0**. The layout is the
full 6 schedules × 4 collation scenarios (`ordinary`, `permuted`, `clustered`,
`dispersed`).

- **order range** = spread of a metric across the 6 schedules within one scenario,
  averaged over the 4 scenarios.
- **collation range** = spread across the 4 scenarios within one schedule,
  averaged over the 6 schedules.

Ranges are in the metric's own units; only within-row comparisons are meaningful.

## Order vs collation spread

| cube                     | metric               | order range | collation range | larger lever     |
| ------------------------ | -------------------- | ----------: | --------------: | ---------------- |
| goat-cube                | meanWeak             |      0.1400 |          0.0783 | order (1.8×)     |
| goat-cube                | meanGap              |      0.2149 |          0.0559 | order (3.8×)     |
| goat-cube                | meanPairs            |      0.5163 |          1.3998 | collation (2.7×) |
| goat-cube                | meanSplitUncompleted |      0.3571 |          1.0529 | collation (2.9×) |
| edison-cube              | meanWeak             |      0.1423 |          0.3541 | collation (2.5×) |
| edison-cube              | meanGap              |      0.1939 |          0.0603 | order (3.2×)     |
| edison-cube              | meanPairs            |      0.7072 |          5.1760 | collation (7.3×) |
| edison-cube              | meanSplitUncompleted |      0.4952 |          3.8334 | collation (7.7×) |
| demigamers-gx-cube       | meanWeak             |      0.1445 |          0.0870 | order (1.7×)     |
| demigamers-gx-cube       | meanGap              |      0.1856 |          0.0616 | order (3.0×)     |
| demigamers-gx-cube       | meanPairs            |      0.7700 |          1.6286 | collation (2.1×) |
| demigamers-gx-cube       | meanSplitUncompleted |      0.4760 |          1.4934 | collation (3.1×) |
| generic-cube-magnum-opus | meanWeak             |      0.1345 |          0.0588 | order (2.3×)     |
| generic-cube-magnum-opus | meanGap              |      0.2144 |          0.0269 | order (8.0×)     |
| generic-cube-magnum-opus | meanPairs            |      0.4120 |          0.9066 | collation (2.2×) |
| generic-cube-magnum-opus | meanSplitUncompleted |      0.2913 |          0.8711 | collation (3.0×) |

**The two levers target different metrics.** For worst-seat value (`meanWeak`) and
seat spread (`meanGap`), the order effect is comparable to or larger than the
collation effect on three of four cubes; only Edison reverses it for `meanWeak`.
For combo outcomes (`meanPairs`, `meanSplitUncompleted`), collation dominates by
2–8× on every cube. So "collation is the bigger lever" is true for archetype
enablement, not for worst-seat value fairness.

Caveat: `permuted`/`clustered`/`dispersed` are synthetic collations, not a
production dealing mode. They demonstrate the size of the lever, not a candidate
implementation.

## default-vs-exact delta vs cube covariates

| cube                     | taggedFraction | sEff | delta s0 | delta s1 |
| ------------------------ | -------------: | ---: | -------: | -------: |
| goat-cube                |          0.223 |   48 |   0.1236 |   0.1302 |
| edison-cube              |          0.499 |   58 |   0.1142 |   0.1166 |
| demigamers-gx-cube       |          0.429 |   84 |   0.1075 |   0.1214 |
| generic-cube-magnum-opus |          0.299 |  284 |   0.1229 |   0.1272 |

The delta is flat (0.1075–0.1302) while `taggedFraction` ranges 0.22–0.50 and
`sEff` ranges 48–284, with no monotone relation. This is consistent with E1: the
order effect is not driven by archetype density or archetype count.

## Ordinary-deal ranking (real deals)

At strength 1, `default` has the best `meanWeak` on every cube; the other five
schedules lie within 0.02–0.03 of each other (goat 22.3166 vs 22.184–22.192;
edison 22.7841 vs 22.644–22.668). The order effect on `meanWeak` in the real-deal
scenario is therefore almost entirely "default is an outlier", not a smooth
gradient across schedules.
