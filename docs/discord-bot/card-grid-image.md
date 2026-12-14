# Composing a single card-grid image for Discord

Status: **photon is the current implementation**; the DCT-domain path below is researched, measured
where cheap, and parked. This file exists so that decision can be revisited without redoing the work.

## Why we compose an image at all

Discord caps a message at **10 embeds**, and each embed carries **one** image. A draft pack is
15–25 cards and a grid board is up to 25, so today only 10 cards can show art — the rest share an
image with their neighbours (or, before the card-text work, had nothing at all).

Composing one image of every card lifts that cap for the two >10-card cases:

| case             | cards | today                            | with a composed image         |
| ---------------- | ----- | -------------------------------- | ----------------------------- |
| pack (rochester) | 15–25 | 10 images, 2–3 descriptions each | every card's art in one image |
| grid board       | ≤25   | 10 images                        | the whole board               |
| winston pile     | 1–3   | fine as-is                       | **not needed**                |

It also fixes the "sometimes no image" flakiness we saw with externally-hosted embed images: an
**uploaded attachment** is fetched by nobody — we send the bytes.

Row/column labels are **not** drawn into the image. They go in the message text (a fenced code block
whose row/column labels match the `Row N` / `Col N` buttons), because a monospace block is easier to
keep in sync than burned-in pixels — and, usefully, that removed the one blocker the DCT path had.

## Current implementation — `@cf-wasm/photon`

`src/lib/discord/card-grid.ts` exposes `composeCardGrid({ cards, columns })`, deliberately
**encoder-agnostic** so a different compositor can replace it without touching callers.

- `@cf-wasm/photon` is a WASM build of Rust `photon` for edge runtimes: **one 1.52 MiB wasm**, which
  auto-initialises on Workers via a `.wasm` import (`dist/workerd.js` runs `initPhoton.sync` at
  module scope) — no `init()` plumbing.
- `watermark(dst, src, x, y)` is the blit (`imageops::overlay`); `get_bytes_jpeg(q)` / PNG encode.
- **Footguns (verified in source, all three bite):**
  1. `watermark` takes **`bigint`** coordinates — a plain number throws at the wasm boundary.
  2. every blit **clones the destination** (≈2× transient memory);
  3. every `PhotonImage` must be `free()`d in a `finally`, or a reused isolate leaks until it OOMs.
- Memory: wasm heap starts ~1.3 MiB and grows with the pixels. **Measured** (`--sweep`, shipped
  path — this is the per-isolate figure, unlike Node RSS):

  | cards | columns | pixels    | Mpx  | wasm peak | out KiB | median ms |
  | ----- | ------- | --------- | ---- | --------- | ------- | --------- |
  | 9     | 3       | 860×1229  | 1.06 | 14.81 MB  | 367     | 122       |
  | 16    | 4       | 1140×1632 | 1.86 | 24.0 MB   | 657     | 175       |
  | 25    | 5       | 1420×2035 | 2.89 | 35.81 MB  | 1045    | 289       |
  | 36    | 6       | 1700×2438 | 4.14 | 50.06 MB  | 1519    | 522       |
  | 49    | 7       | 1980×2841 | 5.63 | 67.13 MB  | 2047    | 633       |

  Fit: **wasm peak ≈ 11.45 B/px + 2.7 MB fixed** (~1.31 MB/card over 9→49). At 49 cards (7×7) that
  is 67 MB — 61 MB under the 128 MB isolate ceiling — and a conservative half-isolate budget still
  allows ~46 cards ≈ 5.4 Mpx. Every real case fits: packs are 15–25 and the web caps grid at 5×5.

- Two choices were measured rather than guessed:
  - **JPEG q85 over PNG**: ~1 MB vs ~5.4 MB at 25 cards, and ~16 MB less peak (35.8 vs 52.1 MB) —
    the PNG encoder, not the blits, dominates peak memory.
  - **buffer strategy over `watermark`**: decode → `get_raw_pixels()` → row-copy into one RGBA
    buffer → one `PhotonImage` → encode. Output is **byte-identical** to `watermark`, ~25–30 %
    faster (it skips per-pixel alpha blending on opaque cards), and peak is unchanged (the 2× clone
    lives and dies inside `watermark()`).

`scripts/card-grid-bench.mjs` is the source of truth — `--sweep` prints the table above and
`node_modules/.cache` holds the fetched card images. Run it rather than trusting this section.

The module **throws** if a card image isn't 268×391, i.e. it expects the `_small` variant — callers
must fetch that one.

## Parked alternative — DCT-domain `-drop` (lossless, tiny)

### What it is

JPEG stores 8×8 blocks of quantized DCT coefficients. If tiles share sampling and quantization
tables, you can **copy their coefficient blocks into one canvas** and write a single new JPEG —
no IDCT, no FDCT, no pixel buffers. This is `jpegtran`'s `-drop`, a long-standing libjpeg transform
(`JXFORM_DROP` in `transupp.c`), and the original use case was literally contact sheets.

### Why it is attractive

|             | photon (current)     | DCT `-drop`                                                                    |
| ----------- | -------------------- | ------------------------------------------------------------------------------ |
| wasm        | 1.52 MiB (npm)       | **~180 KB** (`@chimok/jpegtran-js` measures 171,996 B today; drop adds ~10 KB) |
| peak memory | ~25–35 MiB           | **~12–18 MiB** (coefficients ≈3–4 B/px + one tile + output)                    |
| CPU         | 25 × IDCT + 1 encode | 25 × entropy-decode + 1 encode — no IDCT/FDCT, likely **faster**               |
| quality     | lossy re-encode      | **lossless**                                                                   |
| cost        | `pnpm add`           | an `emcc` build + a committed artifact                                         |

### The precondition — measured, and it holds

`-drop` needs every tile to share the destination's **sampling factors** and **quantization tables**.
A quick marker parse (SOI → DQT → SOF0, ~30 lines, **no decode**) over 30 random card `_small`
images returned:

```
dimensions seen: 268x391            ← all identical
distinct SOF signatures: 1          ← identical sampling + table ids
distinct DQT sets: 1                ← identical quantization tables
```

So for these images `-drop` can tile **without requantization**. Two caveats: 30 of ~14.7k cards is
a sample, not proof — any implementation must re-check per render and **fall back** rather than
requantize; and the exact H/V sampling factors were not re-parsed with a proper tool, so derive the
MCU size (and therefore the padding below) from a real parser before relying on the numbers.

### Constraints and failure modes

- **Sampling mismatch** → `ERREXIT6(JERR_BAD_DROP_SAMPLING)`. Hard failure, easy to detect from SOF.
- **Quantization mismatch** → `adjust_quant()` sets the _whole canvas_ table to `lcm(src, drop)`,
  so one bad tile degrades the entire grid. Worse, `dequant_comp()` reads
  `ptr[k] *= qtblptr->quantval[k] / qtblptr1->quantval[k]` — integer division that evaluates to **0**
  whenever `lcm > src_q` (same code in jpeg-9f and libjpeg-turbo 2.1.0; **read from source, not
  executed**). Treat "byte-identical DQT or fall back" as the rule; the `-trim`/`requant_comp`
  path is the alternative if a straggler ever needs it.
- **MCU alignment.** `drop_width = floor((crop_width - dtemp) / iMCU)` unless the region's right edge
  coincides with the destination's. 268×391 is not MCU-aligned, so each cell must be expanded to
  MCU multiples with edge fill (e.g. **288×416**) — still lossless, but the grid geometry changes
  (a 5-wide grid becomes 1440+ wide, not 1340).

### Build path

Nothing published exposes `-drop` or raw-YUV. Two routes, both emscripten:

1. **Fork `@chimok/jpegtran-js`** (cheapest). Its 172 KB wasm already contains `transupp.c`, and its
   wrapper already does the `jpeg_mem_src → jpeg_read_header → jpeg_read_coefficients →
jtransform_* → jpeg_mem_dest` sequence with a `setjmp` error handler. Add ~60 lines: open the
   canvas once, then per tile set `transformoption.transform = JXFORM_DROP` and
   `drop_coef_arrays = jpeg_read_coefficients(&dropinfo)`. Build with `emcc` only.
2. **`-sUSE_LIBJPEG=1`** — emscripten's own IJG port already compiles `transupp.o`; write ~200 lines
   from `jpegtran.c`'s `main()` minus argv parsing.

**Do not drive it as N `jpegtran` invocations** — the CLI rejects multiple `-drop`s, so that route
re-entropy-codes the whole grid per tile (O(N²)). Read the canvas coefficients **once**, copy each
tile's `JBLOCKROW`s in (a `jcopy_block_row` per MCU row — exactly what the static `do_drop()` does),
and encode **once**.

Link with **`-sSINGLE_FILE=1`** so the wasm is base64-inlined into one `.js`. That sidesteps the
workerd loader problem (emscripten's default `fetch(new URL("*.wasm", import.meta.url))` does not
work on workerd) and makes the artifact a plain JS file in the bundle. 172 KB → ~230 KB.

Export a small C surface, e.g. `grid_open(canvas, len)`, `grid_drop(tile, len, x_iMCU, y_iMCU)`,
`grid_finish(&out, &out_len)`, `grid_free(p)`, `grid_last_error()`.

### Where the C would live

`wasm/jpegtran-drop/` in **this** repo — the C, a documented `build.sh`, a README, and the built
single-file artifact **committed**, so deploys and CI never need `emcc` and a change is one commit.
The alternative is a workspace package (`packages/jpegtran-drop/` plus a `packages:` entry in
`pnpm-workspace.yaml` — the repo is currently a single package and that file holds only pnpm
settings). A separate repo only pays off if it is published for others, and a private publish adds
npm auth to the deploy path. Git submodules are the worst option: both CI and deploys must remember
to fetch them.

### Prior art worth reading

- `opentile-jpeg` (PyPI, Apache-2.0) — `compose([(x, y, src)…], content_size, tile_size, positions)`
  is exactly this operation; the best API model.
- `cquest/multidrop` (C, 2026) — rebuilds one codestream from many, 8×4 grid, **0 coefficients
  differing**, ~0.27 s for 32 tiles, and states the two properties that matter: bounded memory
  (canvas + one tile) and a single ordinary baseline codestream.
- `jpegjoin`, `rowanthorpe/jpegconcat`, and Guido Vollbeding's original `droppatch.txt` (2000).

### Open questions before implementing

1. Confirm `JXFORM_DROP` in the libjpeg **10** source the port fetches (verified in 9f only).
2. Re-parse SOF/DQT with a proper parser to get the true H/V sampling and MCU size, and re-run the
   table-identity check across a much larger sample of the 14,738 cards.
3. Decide the fallback: if a tile's tables differ, compose with photon (or skip the image) rather
   than requantize.

## Rejected options

- **`@resvg/resvg-wasm` (SVG → raster)** — the first spike. Correct output, but it builds a scene
  graph, tessellates paths and lays out text for a blit job: measured **~100 MB (25 cards) / ~108 MB
  (5×5 grid)** peak against the 128 MB isolate ceiling, 2.48 MB wasm + an 80 KB TTF. Removed.
- **`@jsquash/jpeg` + `@jsquash/png`** — 0.6 MB of wasm, but declares **~32 MiB of Emscripten heap
  before the first pixel**, and has no text support at all. Worse than photon for this job.
- **`canvaskit-wasm` (Skia)** — 7.3 MB wasm, full 2D engine; overkill for blitting.
- **libjpeg raw-YUV mode** (`jpeg_read_raw_data` / `jpeg_write_raw_data`) — halves resident bytes
  (~2 B/px vs 4) and skips colour conversion, but still runs IDCT + FDCT, is still lossy, needs the
  same MCU padding and the same custom build, and nothing publishes it. Dominated by `-drop`.
- **Media Gallery component** (flag `1 << 15`, type 12) — renders 1–10 **untouched** attachments with
  zero decode and zero memory, but caps at 10 and **disables the message's `content`/`embeds`**, so
  no labels and no descriptions. Doesn't fit.
- **No decode-free path exists** for a single image: Discord only previews raster formats
  (`.png/.jpg/.jpeg/.gif/.webp/.avif`); PDFs, ZIPs and multi-JPEG containers render as file cards.

## Unverified

- Workerd's real peak memory for any of these paths — every figure is Node RSS (a proxy) or derived
  from declared wasm memory. A dev-only endpoint composing increasing grid sizes in `wrangler dev`
  would settle it (workerd OOMs surface as catchable errors, so the boundary is discoverable).
- Whether SvelteKit's Vite step passes a `.wasm` import through to wrangler's `CompiledWasm`
  handling; `-sSINGLE_FILE=1` sidesteps this for the DCT module, but photon relies on it.
- The `dequant_comp` integer-division concern above (read, not executed).
