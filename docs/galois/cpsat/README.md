# CP-SAT Rochester artifacts

- `candidate.ts` / `candidate.manifest.json` — the 2,525-row full-tuple
  candidate against the table at commit `ed2e26f`, used to promote the first
  CP-SAT tie-break improvements.
- `extra.ts` / `extra.manifest.json` — the `--reachable-only
--include-short-depths` research pass: 217 rows (213 with `D ≤ N`, 4 with
  `K > 30`). These are **not** in the runtime table; the runtime policy for
  `D ≤ N` remains identity.
- Runtime `src/lib/utils/rochester-exact-table.ts` and
  `src/lib/utils/rochester-exact-table.manifest.json` — the refined merge:
  **2,551 rows**, 330 further full-tuple improvements over the promoted table,
  0 regressions, 26 newly emitted shapes, and 1,381 fully certified shapes. It
  includes the best-known `10:11:11` witness, `(8,116,170,0,0)`.

The generator is `scripts/rochester-cpsat-table.py`; see
[`../PLAN.md`](../PLAN.md) for the model, the merge rule and the reproduction
commands. A quick research pass:

```bash
uv run --with ortools==9.15.6755 --with tqdm python scripts/rochester-cpsat-table.py \
    --out /tmp/extra.ts --reachable-only --include-short-depths --workers 4
```
