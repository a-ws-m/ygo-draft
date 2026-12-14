# Lighthouse profiles — findings

Profiling run of every page the app can cold-load, mobile and desktop, against the
local production build (`wrangler dev` on `:4173`). This is a **profile, not a
gate**: scores are recorded, never enforced.

- Date: 2026-12-14
- Tooling: `playwright-lighthouse@4.0.0` (Lighthouse `11.7.1`) + Playwright `1.66.0`
  (Chromium `160.0.8195.19`), Node `26.14.0`
- Raw reports: `lighthouse/reports/<page>-<form>.{json,html}` (gitignored)
- Machine-readable summary of the run: `lighthouse/summary.json` (gitignored)

## How to reproduce

```bash
VITE_E2E=1 pnpm build && pnpm preview   # the run reuses a server on :4173, or starts one
pnpm test:lighthouse                    # all pages, mobile + desktop
pnpm test:lighthouse --only=cube-detail --form=desktop   # subset
```

The script (`scripts/lighthouse-profiles.mjs`) launches a Chromium **persistent
profile** per page run with its own free CDP port, so Lighthouse drives the same
cookies: auth pages sign in anonymously via the same endpoint as `e2e/helpers.ts`,
and the draft pages create their own 24-card micro-draft through `/api/drafts`.
Lighthouse performs its own cold navigation (the Playwright page is not
pre-loaded), so TTFB and FCP are first-load numbers. The two draft pages need
the 24 `e2e` cards in local D1 (inserted by `seedLocalD1` in `e2e/helpers.ts`,
i.e. by any `pnpm test:e2e` run); without them those rows print `SKIPPED` rather
than a score.

## Coverage

| Route                                           | Profile | Notes                                                                                 |
| ----------------------------------------------- | ------- | ------------------------------------------------------------------------------------- |
| `/`                                             | ✅      | prerendered landing / draft setup                                                     |
| `/cubes`                                        | ✅      | SSR library                                                                           |
| `/cubes/goat-cube`                              | ✅      | seeded public cube, **600 cards**                                                     |
| `/guides`                                       | ✅      | prerendered index                                                                     |
| `/guides/{winston,rochester,grid,asynchronous}` | ✅      | one row each                                                                          |
| `/builder`                                      | ✅      | SSR tool page, no cube loaded (cold visit)                                            |
| `/my`                                           | ✅      | anonymous session                                                                     |
| `/draft?id=…`                                   | ✅      | 2-player Winston **waiting room** (socket connected)                                  |
| `/async-draft?id=…`                             | ✅      | 1-player async draft, pick screen                                                     |
| `/create`                                       | —       | 308 redirect to `/`, no page to paint                                                 |
| `/api/*`, `/sitemap.xml`                        | —       | not HTML pages                                                                        |
| `/cubes?mine=1`, `/my?connect=discord`          | —       | same page module as the profiled route, query-param variant only                      |
| in-draft pick / results screens                 | —       | need a second player and a played-out draft; a cold load of the URL cannot reach them |
| 404 page                                        | —       | not profiled                                                                          |

Caveat on local data: the local D1 has **297** `public_cubes` rows (leftovers from
other lanes' e2e fixtures). `/cubes` therefore renders 297 cards in this run.
Treat its absolute numbers as an illustration of how the page scales, not as
production values. The 600-card `/cubes/goat-cube` is real seed data.

## Scores and metrics

Mobile = Lighthouse's default Moto-G-class emulation, 4× CPU / slow-4G
simulated throttling. Desktop = Lighthouse's `--preset=desktop` (1350×940, no CPU
slowdown, cable-ish throttling).

| Page               | Form    | Perf | A11y | BP  | SEO | FCP   | LCP   | TBT    | CLS   | SI    | TTFB  |
| ------------------ | ------- | ---- | ---- | --- | --- | ----- | ----- | ------ | ----- | ----- | ----- |
| home               | mobile  | 92   | 90   | 100 | 97  | 2.3 s | 2.9 s | 0 ms   | 0.001 | 3.0 s | 0 ms  |
| home               | desktop | 97   | 90   | 100 | 100 | 1.0 s | 1.1 s | 0 ms   | 0.003 | 1.1 s | 10 ms |
| cubes              | mobile  | 77   | 93   | 96  | 99  | 3.5 s | 4.2 s | 120 ms | 0.034 | 3.5 s | 40 ms |
| cubes              | desktop | 92   | 94   | 96  | 100 | 1.2 s | 1.4 s | 10 ms  | 0.029 | 1.2 s | 40 ms |
| cube-detail        | mobile  | 82   | 90   | 100 | 97  | 1.6 s | 2.1 s | 560 ms | 0     | 4.2 s | 30 ms |
| cube-detail        | desktop | 79   | 91   | 100 | 100 | 0.7 s | 2.1 s | 70 ms  | 0.206 | 0.9 s | 30 ms |
| guides             | mobile  | 94   | 94   | 100 | 96  | 2.1 s | 2.8 s | 40 ms  | 0.001 | 2.1 s | 10 ms |
| guides             | desktop | 99   | 95   | 100 | 100 | 0.7 s | 0.8 s | 0 ms   | 0.003 | 0.7 s | 0 ms  |
| guide-winston      | mobile  | 97   | 94   | 100 | 96  | 1.8 s | 2.4 s | 20 ms  | 0.001 | 1.8 s | 10 ms |
| guide-winston      | desktop | 99   | 95   | 100 | 100 | 0.8 s | 0.9 s | 0 ms   | 0.003 | 0.8 s | 10 ms |
| guide-rochester    | mobile  | 98   | 94   | 100 | 96  | 1.7 s | 2.2 s | 30 ms  | 0.001 | 1.7 s | 10 ms |
| guide-rochester    | desktop | 98   | 95   | 100 | 100 | 0.8 s | 1.0 s | 0 ms   | 0.003 | 0.8 s | 10 ms |
| guide-grid         | mobile  | 94   | 94   | 100 | 96  | 2.2 s | 2.7 s | 10 ms  | 0.001 | 2.2 s | 10 ms |
| guide-grid         | desktop | 98   | 95   | 100 | 100 | 0.8 s | 1.0 s | 0 ms   | 0.003 | 0.8 s | 0 ms  |
| guide-asynchronous | mobile  | 95   | 94   | 100 | 96  | 2.1 s | 2.5 s | 20 ms  | 0.001 | 2.1 s | 10 ms |
| guide-asynchronous | desktop | 99   | 95   | 100 | 100 | 0.7 s | 0.8 s | 0 ms   | 0.003 | 0.7 s | 10 ms |
| builder            | mobile  | 89   | 95   | 100 | 89  | 2.5 s | 3.2 s | 40 ms  | 0.001 | 2.5 s | 30 ms |
| builder            | desktop | 98   | 96   | 100 | 92  | 0.8 s | 1.0 s | 0 ms   | 0.017 | 0.8 s | 20 ms |
| my                 | mobile  | 72   | 95   | 100 | 80  | 1.8 s | 2.3 s | 100 ms | 0.959 | 1.8 s | 30 ms |
| my                 | desktop | 89   | 95   | 100 | 82  | 0.9 s | 1.0 s | 0 ms   | 0.183 | 0.9 s | 20 ms |
| draft-room         | mobile  | 78   | 90   | 96  | 87  | 2.2 s | 5.4 s | 20 ms  | 0.002 | 2.2 s | 10 ms |
| draft-room         | desktop | 93   | 95   | 96  | 91  | 0.8 s | 1.7 s | 0 ms   | 0     | 0.8 s | 10 ms |
| async-draft        | mobile  | 73   | 91   | 100 | 90  | 2.2 s | 6.1 s | 100 ms | 0.002 | 4.0 s | 10 ms |
| async-draft        | desktop | 92   | 91   | 100 | 91  | 0.5 s | 1.8 s | 0 ms   | 0.015 | 0.5 s | 10 ms |

Run-to-run variance on this machine is real: CPU-bound pages move ±10 perf points
(`/cubes/<id>` mobile scored 71 in one run and 82 in the next; `/my` CLS 0.37 vs
0.96 depending on when the session resolves vs first paint). Read the ordering,
not the exact digits.

SEO scores below 100 on `/builder` (89/92) and `/my` (80/82) are **intentional**:
both carry `robots: noindex`. `draft-room` fails `is-crawlable` for the same
reason (draft URLs must not be indexed). The remaining SEO deductions are
`tap-targets` on mobile (small footer/guide links).

## Worst pages

Ordered by mobile perf score from the recorded run (see the variance note above):

1. **`/my` mobile — 72.** CLS 0.959 this run, 0.372 in the previous one (a small
   spinner is replaced by the account panels, which shoves the footer down).
   Desktop 89 / CLS 0.183.
2. **`/async-draft?id=…` mobile — 73.** LCP 6.1 s: the first meaningful paint only
   happens after the session + draft fetch and the socket handshake.
3. **`/cubes` mobile — 77.** Unbounded SSR list: 297 cube cards → 3,410 DOM nodes
   and a 734 KB HTML document for a cold load, FCP 3.5 s / LCP 4.2 s. At
   production scale this is the page that degrades first.
4. **`/draft?id=…` mobile — 78.** LCP 5.4 s for the same reason as async-draft:
   the waiting room renders only after the socket connects.
5. **`/cubes/<id>` — 82 mobile / 79 desktop.** Still the heaviest page: TBT 560 ms
   mobile (1.4 s bootup, 2.5 s main-thread work), 9,114 DOM nodes, 3.1 MiB of card
   images, and CLS 0.206 on desktop.

## Findings and fix plan

Ordered by measured impact. File references are where the fix would land.

### P1 — Card tiles download the full-size image on desktop (3.1 MiB/cube page)

`CardList.svelte:684-686` renders
`srcset="…_small 268w, … 813w"` with `sizes="271px"`. The tile renders 267 px
wide, but the browser resolves `271px` to the **smallest candidate ≥ 271 px —
i.e. the 813 px image**. Verified live: desktop `currentSrc` is
`/cards/{id}` (~130–170 KB each), mobile uses the `_small` variant
(~23 KB). Lighthouse: _uses-responsive-images — 3,120 KiB savings on one
600-card page_; `total-byte-weight` 3,869 KiB.

- `sizes="268px"` (or `min(271px, 100vw)`) in `CardList.svelte:686`. One
  attribute. (`GridDraftView.svelte` already uses a responsive `sizes`, so the
  grid-draft views are unaffected.)
- Expected: ~5× less image bytes per visible tile on desktop, LCP drop on
  cube-detail, no visual change (1 px of upscale).

### P2 — Card images are passthrough JPEG; no modern format

_modern-image-formats: 1,158 KiB savings on the same page._ R2 stores
`cards/{id}` / `cards/{id}_small` JPEGs served immutably
(`src/lib/card-image.ts`, `worker/index.ts` uploader).

- Re-encode the image host to WebP/AVIF (keep the same extensionless keys, use
  `Accept`-based negotiation at the Worker or a `format=auto` transform), or add
  AVIF/WebP variants and extend `srcset` with `type=` candidates.
- Requires a backfill job for the R2 bucket; no app-code change beyond
  `cardImageUrl`/`srcset`.

### P3 — Render-blocking CSS (every page, 130–620 ms simulated)

Every page links stylesheets in `<head>`; Lighthouse attributes 130–620 ms of
mobile delay to them. `/` and cube-detail also pull `CardCarousel.css` (6 KB)
and `tippy.css` (1.4 KB) eagerly, because `CardList` statically imports
`CardCarousel` (Swiper CSS) and `tippy.js`.

- The 66 KB global `0.*.css` is Tailwind output — check whether unused variants
  can be trimmed, and whether the critical subset can be inlined for the
  prerendered pages (`/`, `/guides*`) at build time.
- Load Swiper's CSS only when the carousel view is actually selected: the
  `{#await import('#lib/components/CardCarousel.svelte')}` block already
  lazy-loads the component; the stylesheet is linked in the SSR head because
  another module imports it statically — move the import so it lives only inside
  the dynamic import, or render the carousel CSS with the chunk (SvelteKit does
  this automatically for `+page`-level imports; a shared `#lib` import defeats
  it).
- Same for `tippy.css`: import it inside the tippy-using component's dynamic
  path, or set `injectCSS: false` and ship the 1.4 KB stylesheet as a normal
  asset.

### P4 — Chart.js ships in the eager bundle (219 KB raw / 78 KB gzip)

The `Dy5s8ys0.js` chunk (identified as Chart.js by its `scales`/`getPixelForValue`
internals) is loaded on `/builder`, `/async-draft` and cube-detail, and
Lighthouse flags **46–66 KiB unused** on pages that never draw a chart.

- `CardChart.svelte` / `RarityDistribution.svelte`: `await import('chart.js/auto')`
  on mount instead of a static import, and only mount the chart when
  `showChart` is on and data exists.
- Expected: −78 KB gzip on first load for those routes, less main-thread work
  (cube-detail mobile already spends 1.6 s in script evaluation).

### P5 — CLS: auth-gated content replaces a spinner with no reserved height

- `/my`: CLS 0.37–0.96 mobile across runs / 0.183 desktop. `/my` paints
  `<Loading>` while `authStore.loading`, then swaps in panels; the footer is
  pushed down (largest shift source: the site `<footer>`).
- `/cubes/<id>`: CLS 0.206 desktop (Lighthouse). The card grid replaces the
  loading state and moves the footer — the probe saw the same 0.117 on the
  600-card page at mobile width.
- `/cubes`: 0.056 at mobile width in the probe, from the cube grid reflowing
  once the list settles (Lighthouse's mobile run reports 0.034).

Fix: give the loading state the same `min-height` as the loaded panel (skeletons
with the panel's intrinsic height), and keep the footer out of the reflow —
e.g. a `min-h-[…]` wrapper around the account panels in `src/routes/my/+page.svelte`
and around `CardList` in `src/routes/cubes/[id]/+page.svelte`.

Related: the Buy Me A Coffee `<img>` in `src/routes/+layout.svelte:240` has no
`width`/`height` (`unsized-images` on every page). 4.7 KB third-party request;
either size it or replace the button with a local SVG/link (`third-party-summary`
only reports this one entity).

### P6 — Mobile LCP on the draft pages is gated on the socket

`/draft` LCP 5.5 s, `/async-draft` LCP 6.1 s on mobile, while FCP is 1.5–2.3 s:
the page paints a shell, then waits for auth → draft fetch → (socket for
`/draft`) before rendering the room/pick UI.

- SSR the draft header/name from the URL (`/draft?id=…` is already
  `prerender = true`, so the shell is static) plus a skeleton of the room, so
  there is a meaningful paint at FCP time. The socket handshake can fill it in
  afterwards.
- `/async-draft` does a session-gated `loadDraftData()`; start that fetch in
  parallel with the session check.

### P7 — `/cubes` SSR is unbounded

297 cubes → 734 KB of HTML and 3,410 DOM nodes in this run; the list endpoint
feeds every row into the HTML. The page already has "last 7 days / 30 days / all
time" and sort controls.

- Window the SSR list (first N rows) and page/limit the rest client-side, or
  paginate `/api/cubes` (limit + cursor) and render 24–48 cards per page.
- Also gives the biggest mobile FCP win on the worst-performing route.

### P8 — Accessibility (cheap, affects A11y 90–95 on all pages)

- **`link-name` (mobile, every page):** header logo `<a href="/">` shows only a
  home icon below `md`; the "YGO Draft" text is `hidden md:block`, so the link has
  no accessible name. Add `aria-label="YGO Draft — home"` to the anchor
  (`src/routes/+layout.svelte:107`).
- **`label` (desktop, every page):** the theme switch checkbox in the header has
  no accessible name (`ThemeChanger.svelte` → `Switch`, sun/moon icons are
  `aria-hidden`). Pass `aria-label="Dark mode"` through `Switch`'s `...rest`.
- **`aria-allowed-attr` (home, 3 nodes):** tippy.js wraps its trigger in
  `<span class="inline-flex" aria-expanded="false">`; `aria-expanded` is invalid
  on a generic span. Set `aria: { expanded: false }` in the tippy options
  (`CardList.svelte` tooltip setup and `Tooltip.svelte`).
- **`heading-order` (`/cubes`, `/cubes/<id>`):** cube cards use `<h3>` directly
  under the page `<h1>` (`CubeCard.svelte:48`). Make it `<h2>`, or add a
  visually-hidden `<h2>` section heading above the grid.
- **`select-name` (`/cubes/<id>`, `/async-draft`):** the `CardList` filter/sort
  `<Select>`s (`CardList.svelte:552-583`) have no label — pass `aria-label`
  ("Filter by", "Filter value", "Sort").

### P9 — Smaller items seen in the reports

- **TTFB:** 10–140 ms locally. `/cubes` is the outlier (140 ms — D1 list query);
  watch it in production before adding caching.
- **Cache headers:** `uses-long-cache-ttl` passes on every page — `_app/immutable`
  assets are hashed and immutable. No action.
- **Fonts:** 83 KB across three woff2 files (Fraunces, Commissioner, Azeret Mono
  500). Only the mono weight is used in a few places; consider dropping it or
  limiting it to the pages that need it. `font-display` passes.
- **DOM size on `/cubes/<id>`:** 9,114 elements for 600 cards. A virtualised
  grid (only render visible rows, like the carousel already does) would cut both
  TBT and DOM size; it is a bigger change than P1–P4 and worth doing only after
  them.

## Tooling notes / limitations

- **Lighthouse 11.7.1 vs Chromium 160:** the `largest-contentful-paint-element`,
  `layout-shift-elements` and `layout-shifts` audits **error out**
  (`RootCauses … Cannot read properties of undefined (reading 'frame_sequence')`).
  Numeric LCP/CLS are still measured; only the element/source attribution is
  missing. The CLS sources above were obtained with a one-off
  `PerformanceObserver` probe (`largest-contentful-paint` + `layout-shift` on a
  4 s load), and the LCP element on the unthrottled local load is the
  above-the-fold paragraph on every content page.
- **Upgrade path:** `playwright-lighthouse` is inactive and pins
  `lighthouse ≥ 10`; Lighthouse 12/13 fixes the trace incompatibility and
  restores LCP/CLS attribution. When this profile needs to be trustworthy at the
  element level, replace the package with the direct Lighthouse Node API against
  the Playwright CDP port (same persistent-profile trick) — the script is written
  so only `profile()` changes.
- **Package quirks:** `playAudit({ disableLogs: true })` throws
  (`chalk.yellow.italic is not a function` — its chalk proxy returns a bare
  function); pass explicit `thresholds` instead. The package writes the
  JSON/HTML itself from `reports.directory` / `reports.name`.
- No page failed to profile; no score is invented. Draft pages were profiled in
  their waiting-room / pick state, not mid-draft or results.
