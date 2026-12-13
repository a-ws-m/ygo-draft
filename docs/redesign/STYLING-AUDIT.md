# YGO Draft — Styling / daisyUI Audit (read-only, branch `master`)

Repo: `/home/awsm/dev/ygo-draft` · audited 2026-12-11 · generated for the redesign plan.

Method: scripts scanned every `class=` attribute (brace-balanced, incl. class strings inside
`<script>` template literals) across all `src/**/*.svelte`; tokens were verified against the
installed daisyUI package (`node_modules/daisyui`, v**5.1.7**). False positives from ternary
string values inside class expressions were identified and excluded (see §2.4).

---

## 1. Tailwind / CSS setup

| Item                                                 | Finding                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app.css`                                        | **The entire global stylesheet — 18 lines.** CSS-first Tailwind 4: `@import 'tailwindcss'` (line 1), `@plugin '@tailwindcss/typography'` (line 2), `@plugin 'daisyui' { themes: fantasy --default, dracula --prefersdark; base: true; styled: true; utils: true; }` (lines 3–10), then two `@apply` rules: `.tippy-box[data-theme~='daisy']` (line 13) and `.icon` (line 17). |
| `@theme` / `@custom-variant` / `@utility` / `@layer` | **None anywhere in `src/`** — no custom theme block, no custom dark variant, no `dark:` usage at all (only `@import` in app.css matches).                                                                                                                                                                                                                                     |
| `@apply`                                             | **2 uses, both in `src/app.css`** (lines 13, 17). Zero `@apply` in `.svelte` files.                                                                                                                                                                                                                                                                                           |
| `src/app.html`                                       | Plain document shell, no theme bootstrap: no `data-theme`, no `class="dark"`, no pre-hydration theme script. Body only carries `data-sveltekit-preload-data="hover"`. Meta/OG tags only.                                                                                                                                                                                      |
| `vite.config.ts`                                     | `tailwindcss()` from `@tailwindcss/vite` (line 9) + `sveltekit()` with `adapter-cloudflare` (SPA fallback). No separate `postcss.config` / `tailwind.config` — **Tailwind 4 CSS-first only**.                                                                                                                                                                                 |
| `package.json`                                       | `tailwindcss ^4.1.13`, `@tailwindcss/vite ^4.1.13`, `daisyui ^5.1.7` (devDeps); `@tailwindcss/typography ^0.5.16` (dep — note: it's in `dependencies`, not devDeps); `prettier-plugin-tailwindcss ^0.6.14`.                                                                                                                                                                   |
| Installed (resolved)                                 | tailwindcss **4.1.13**, daisyUI **5.1.7** (component CSS banners say 5.1.6), typography **0.5.16**.                                                                                                                                                                                                                                                                           |
| `<style>` blocks in `.svelte`                        | **3 files only** (all scoped, plain CSS): `CardCarousel.svelte` (176–213, 630 chars: swiper sizing + `--swiper-scrollbar-*` vars using `var(--color-neutral)`), `GridDraftView.svelte` (315–343: `.grid-container/.grid-row/.card-cell` + 2 empty media queries), `CardChart.svelte` (671–681: `.card-distribution`/`.chart-container`).                                      |
| Other CSS files                                      | None (`src/app.css` is the only `.css` in the repo; third-party CSS imported from JS: `tippy.js/animations/shift-away.css`, `tippy.js/dist/tippy.css`, `swiper/css`, `swiper/css/effect-cards`, `swiper/css/scrollbar`).                                                                                                                                                      |
| Typography plugin                                    | Used only 3×: `prose prose-sm max-w-none` in `RulesModal.svelte:67`, `PrivacyPolicyModal.svelte:47`, `CardDetails.svelte:164`.                                                                                                                                                                                                                                                |
| `.icon` helper                                       | `app.css:16-18`; used 3× in `DraftForm.svelte` (929, 941, 959) as `<span class="icon">`.                                                                                                                                                                                                                                                                                      |
| Dead styling hooks                                   | `data-expanded` is set in `TextCard.svelte:58-60` but never styled anywhere; `document.documentElement.classList.toggle('dark', …)` in `ThemeChanger.svelte:9` is a **no-op** (Tailwind 4 has no `dark` variant configured and nothing uses `dark:`).                                                                                                                         |

---

## 2. daisyUI usage inventory

**Headline numbers**

- **553** live daisyUI class tokens in markup (557 raw tokens − 4 false positives).
- **26** of those are **dead classes** (defined in daisyUI 4, absent from 5.1.7) → only **~527** actually style anything today.
- **95 distinct live daisyUI class names** across **19 files**; **29 component families** used.
- Per-file live daisy token totals: `DraftForm` 106 · `draft/+page` 81 · `async-draft/+page` 69 · `CardList` 64 · `RarityDistribution` 41 · `GridDraftView` 32 · `+layout` 30 · `CardDetails` 29 · `RochesterDraftView` 24 · `LoginPrompt` 19 · `PrivacyPolicyModal` 13 · `RulesModal` 9 · `WinstonDraftView` 8 · `TextCard` 8 · `CardChart` 8 · `+page` 6 · `CardCarousel` 4 · `WinstonPileSelector` 4 · `ThemeChanger` 2.

### 2.1 Ranked table — every daisyUI class token (count → files)

Kind: **S** = structural/layout/behavior, **I** = interactive control, **P** = semantic/presentational, **C** = cosmetic variant (color/size of a structural component), **†** = dead class (not defined by daisyUI 5.1.7).

| #   | class                                                                 | count      | kind | files (`:count`)                                                                                                                                                                                |
| --- | --------------------------------------------------------------------- | ---------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `btn`                                                                 | 51         | I    | CardList 10, DraftForm 10, draft/+page 7, +layout 6, async-draft 5, GridDraftView 4, CardDetails 2, RulesModal 2, WinstonDraftView 2, LoginPrompt 1, PrivacyPolicyModal 1, RochesterDraftView 1 |
| 2   | `card`                                                                | 26         | S    | async-draft 5, RochesterDraftView 4, DraftForm 4, draft/+page 4, CardList 2, GridDraftView 2, +page 2, CardCarousel 1, LoginPrompt 1, WinstonDraftView 1                                        |
| 3   | `card-body`                                                           | 24         | S    | async-draft 5, RochesterDraftView 4, DraftForm 4, draft/+page 4, GridDraftView 2, +page 2, CardDetails 1, LoginPrompt 1, WinstonDraftView 1                                                     |
| 4   | `badge`                                                               | 23         | P    | draft/+page 8, CardDetails 3, CardList 2, RochesterDraftView 2, TextCard 2, WinstonPileSelector 2, async-draft 2, CardCarousel 1, GridDraftView 1                                               |
| 5   | `label`                                                               | 23         | I    | DraftForm 12, RarityDistribution 9, CardChart 1, CardList 1                                                                                                                                     |
| 6   | `alert`                                                               | 22         | P    | draft/+page 6, DraftForm 4, async-draft 4, RarityDistribution 2, RochesterDraftView 2, CardList 1, GridDraftView 1, LoginPrompt 1, WinstonDraftView 1                                           |
| 7   | `card-title`                                                          | 19         | S    | async-draft 5, RochesterDraftView 4, draft/+page 4, GridDraftView 2, CardDetails 1, LoginPrompt 1, WinstonDraftView 1, DraftForm 1                                                              |
| 8   | `input`                                                               | 17         | I    | RarityDistribution 8, DraftForm 8, CardList 1                                                                                                                                                   |
| 9   | `input-bordered`                                                      | 17         | †C   | RarityDistribution 8, DraftForm 8, CardList 1                                                                                                                                                   |
| 10  | `btn-sm`                                                              | 16         | C    | async-draft 4, +layout 3, CardList 2, GridDraftView 2, draft/+page 2, PrivacyPolicyModal 1, RulesModal 1, DraftForm 1                                                                           |
| 11  | `btn-ghost`                                                           | 16         | C    | +layout 5, DraftForm 3, CardList 2, async-draft 2, PrivacyPolicyModal 1, RochesterDraftView 1, RulesModal 1, draft/+page 1                                                                      |
| 12  | `btn-primary`                                                         | 14         | C    | CardList 4, GridDraftView 3, DraftForm 3, draft/+page 2, +layout 1, async-draft 1                                                                                                               |
| 13  | `join-item`                                                           | 12         | S    | CardDetails 5, CardList 3, DraftForm 2, draft/+page 2                                                                                                                                           |
| 14  | `loading`                                                             | 11         | S    | CardList 2, LoginPrompt 2, DraftForm 2, async-draft 2, draft/+page 2, GridDraftView 1                                                                                                           |
| 15  | `loading-spinner`                                                     | 11         | S    | CardList 2, LoginPrompt 2, DraftForm 2, async-draft 2, draft/+page 2, GridDraftView 1                                                                                                           |
| 16  | `btn-circle`                                                          | 10         | C    | DraftForm 3, CardDetails 2, +layout 2, PrivacyPolicyModal 1, RochesterDraftView 1, RulesModal 1                                                                                                 |
| 17  | `badge-lg`                                                            | 7          | C    | WinstonPileSelector 2, draft/+page 2, CardCarousel 1, CardList 1, GridDraftView 1                                                                                                               |
| 18  | `btn-xs`                                                              | 7          | C    | DraftForm 4, CardDetails 2, RochesterDraftView 1                                                                                                                                                |
| 19  | `badge-sm`                                                            | 7          | C    | draft/+page 4, CardDetails 3                                                                                                                                                                    |
| 20  | `modal`                                                               | 7          | S    | DraftForm 2, CardList 1, GridDraftView 1, PrivacyPolicyModal 1, RulesModal 1, draft/+page 1                                                                                                     |
| 21  | `modal-open`                                                          | 7          | S    | (same 6 files, 1–2 each)                                                                                                                                                                        |
| 22  | `modal-box`                                                           | 7          | S    | (same 6 files, 1–2 each)                                                                                                                                                                        |
| 23  | `alert-error`                                                         | 7          | C    | RarityDistribution 2, async-draft 2, LoginPrompt 1, DraftForm 1, draft/+page 1                                                                                                                  |
| 24  | `badge-primary`                                                       | 6          | C    | draft/+page 2, CardCarousel 1, CardList 1, TextCard 1, async-draft 1                                                                                                                            |
| 25  | `join`                                                                | 6          | S    | CardDetails 2, CardList 2, DraftForm 1, draft/+page 1                                                                                                                                           |
| 26  | `alert-info`                                                          | 6          | C    | RarityDistribution 2, CardList 1, GridDraftView 1, RochesterDraftView 1, draft/+page 1                                                                                                          |
| 27  | `modal-action`                                                        | 6          | S    | DraftForm 2, CardList 1, GridDraftView 1, RulesModal 1, draft/+page 1                                                                                                                           |
| 28  | `link`                                                                | 6          | I    | LoginPrompt 3, PrivacyPolicyModal 2, DraftForm 1                                                                                                                                                |
| 29  | `link-primary`                                                        | 6          | C    | LoginPrompt 3, PrivacyPolicyModal 2, DraftForm 1                                                                                                                                                |
| 30  | `alert-success`                                                       | 6          | C    | async-draft 2, draft/+page 2, RochesterDraftView 1, DraftForm 1                                                                                                                                 |
| 31  | `btn-error`                                                           | 5          | C    | CardDetails 2, WinstonDraftView 1, async-draft 1, draft/+page 1                                                                                                                                 |
| 32  | `divider`                                                             | 5          | S    | async-draft 3, CardDetails 1, DraftForm 1                                                                                                                                                       |
| 33  | `alert-warning`                                                       | 5          | C    | DraftForm 2, draft/+page 2, async-draft 1                                                                                                                                                       |
| 34  | `select`                                                              | 4          | I    | CardList 2, CardChart 1, DraftForm 1                                                                                                                                                            |
| 35  | `btn-success`                                                         | 4          | C    | CardDetails 2, LoginPrompt 1, WinstonDraftView 1                                                                                                                                                |
| 36  | `badge-outline`                                                       | 4          | C    | RochesterDraftView 2, CardDetails 1, TextCard 1                                                                                                                                                 |
| 37  | `label-text`                                                          | 4          | †C   | DraftForm 2, CardList 1, RarityDistribution 1                                                                                                                                                   |
| 38  | `loading-lg`                                                          | 4          | C    | GridDraftView 1, DraftForm 1, async-draft 1, draft/+page 1                                                                                                                                      |
| 39  | `fieldset`                                                            | 3          | S    | CardChart 1, CardList 1, RarityDistribution 1                                                                                                                                                   |
| 40  | `join-vertical`                                                       | 3          | S    | CardDetails 2, DraftForm 1                                                                                                                                                                      |
| 41  | `btn-active`                                                          | 3          | C    | CardList 3                                                                                                                                                                                      |
| 42  | `select-bordered`                                                     | 3          | †C   | CardList 2, DraftForm 1                                                                                                                                                                         |
| 43  | `badge-neutral`                                                       | 3          | C    | draft/+page 2, CardList 1                                                                                                                                                                       |
| 44  | `btn-lg`                                                              | 3          | C    | CardList 1, async-draft 1, draft/+page 1                                                                                                                                                        |
| 45  | `modal-backdrop`                                                      | 3          | S    | CardList 1, GridDraftView 1, draft/+page 1                                                                                                                                                      |
| 46  | `btn-outline`                                                         | 3          | C    | GridDraftView 2, async-draft 1                                                                                                                                                                  |
| 47  | `checkbox`                                                            | 3          | I    | DraftForm 2, RarityDistribution 1                                                                                                                                                               |
| 48  | `checkbox-primary`                                                    | 3          | C    | DraftForm 2, RarityDistribution 1                                                                                                                                                               |
| 49  | `tooltip-content`                                                     | 3          | S\*  | DraftForm 3 (see §5 — repurposed as tippy's hidden HTML holder, **not** a daisy tooltip)                                                                                                        |
| 50  | `navbar` / `navbar-start` / `navbar-end`                              | 3 each     | S    | +layout 1 each, draft/+page 1 each, async-draft 1 each                                                                                                                                          |
| 53  | `collapse` + `collapse-title` + `collapse-content` + `collapse-arrow` | 2 each (8) | S    | CardChart 1 set, TextCard 1 set                                                                                                                                                                 |
| 57  | `carousel`                                                            | (0 real)   | —    | 2 hits are FP from `viewMode === 'carousel'` inside class expressions                                                                                                                           |
| 58  | `toggle`                                                              | 2          | I    | CardList 1 (`toggle toggle-primary toggle-sm`), ThemeChanger 1 (`toggle theme-controller`)                                                                                                      |
| 59  | `skeleton`                                                            | 2          | P    | CardList 1, GridDraftView 1                                                                                                                                                                     |
| 60  | `loading-sm`                                                          | 2          | C    | CardList 1, async-draft 1                                                                                                                                                                       |
| 61  | `loading-md`                                                          | 2          | C    | LoginPrompt 2                                                                                                                                                                                   |
| 62  | `tab`                                                                 | 2          | I    | RarityDistribution 2 (`type="radio" class="tab"`)                                                                                                                                               |
| 63  | `tab-content`                                                         | 2          | S    | RarityDistribution 2                                                                                                                                                                            |
| 64  | `card-actions`                                                        | 2          | S    | DraftForm 1, async-draft 1                                                                                                                                                                      |
| 65  | `loading-xs`                                                          | 2          | C    | DraftForm 1, draft/+page 1                                                                                                                                                                      |
| 66  | `dropdown` / `dropdown-end` / `dropdown-content`                      | 2 each     | S    | +layout only (2 × `<details>` menus)                                                                                                                                                            |
| 69  | `menu`                                                                | 2          | S    | +layout only                                                                                                                                                                                    |
| 70  | `hero` / `hero-content`                                               | 2 each     | S    | +page 1 each, draft/+page 1 each                                                                                                                                                                |
| 72  | `stat` / `stat-title` / `stat-value` / `stat-desc`                    | 2 each     | S    | async-draft only (2 stat blocks)                                                                                                                                                                |
| 76  | `badge-secondary`                                                     | 2          | C    | async-draft 1, draft/+page 1                                                                                                                                                                    |
| 77  | `btn-warning`                                                         | 2          | C    | draft/+page 2                                                                                                                                                                                   |
| 78  | `badge-ghost`                                                         | 2          | C    | draft/+page 2                                                                                                                                                                                   |
| 80  | `select-lg`                                                           | 1          | C    | CardChart 1                                                                                                                                                                                     |
| 81  | `toggle-primary` / `toggle-sm`                                        | 1 each     | C    | CardList                                                                                                                                                                                        |
| 83  | `card-bordered`                                                       | 1          | C    | CardList 1                                                                                                                                                                                      |
| 84  | `card-compact`                                                        | 1          | †C   | CardList 1                                                                                                                                                                                      |
| 85  | `badge-success` / `badge-info`                                        | 1 each     | C    | GridDraftView (turn chip ternary)                                                                                                                                                               |
| 87  | `modal-bottom`                                                        | 1          | C    | PrivacyPolicyModal 1                                                                                                                                                                            |
| 88  | `tabs` / `tabs-border`                                                | 1 each     | S    | RarityDistribution 1 each                                                                                                                                                                       |
| 90  | `theme-controller`                                                    | 1          | I    | ThemeChanger 1                                                                                                                                                                                  |
| 91  | `file-input`                                                          | 1          | I    | DraftForm 1 (CSV upload)                                                                                                                                                                        |
| 92  | `file-input-bordered`                                                 | 1          | †C   | DraftForm 1                                                                                                                                                                                     |
| 93  | `btn-secondary` / `btn-link`                                          | 1 each     | C    | DraftForm                                                                                                                                                                                       |
| 95  | `menu-title` / `menu-sm`                                              | 1 each     | S/C  | +layout                                                                                                                                                                                         |
| 97  | `navbar-center`                                                       | 1          | S    | async-draft                                                                                                                                                                                     |
| 98  | `stats`                                                               | 1          | S    | async-draft                                                                                                                                                                                     |
| 99  | `toast` / `toast-top` / `toast-end`                                   | 1 each     | S    | async-draft only                                                                                                                                                                                |
| 102 | `badge-warning`                                                       | 1          | C    | draft/+page                                                                                                                                                                                     |

### 2.2 Family roll-up (kind, migration weight)

| family                                                                               | tokens                    | kind      | notes                                                                                |
| ------------------------------------------------------------------------------------ | ------------------------- | --------- | ------------------------------------------------------------------------------------ |
| `btn` (+14 variants)                                                                 | **136**                   | I + C     | biggest single surface; sizes `xs/sm/lg`, shapes `circle`, ghosts, 7 semantic colors |
| `card` (+`card-body/title/actions/bordered`)                                         | **72**                    | S         | the app's default container: every panel is a `card bg-base-200 shadow-xl`           |
| form controls (`input`,`label`,`select`,`checkbox`,`toggle`,`file-input`,`fieldset`) | **59 live** + **26 dead** | I + S     | `DraftForm`/`RarityDistribution` own 47 of them                                      |
| `badge` (+11 variants)                                                               | **57**                    | P + C     | turn/presence chips, rarity tags, quantity `x2`                                      |
| `alert` (+4 variants)                                                                | **46**                    | P + C     | error/success/warning/info banners, incl. toast body                                 |
| `loading` (+sizes)                                                                   | **32**                    | S         | spinners everywhere (async states)                                                   |
| `modal` (+box/action/backdrop/open/bottom)                                           | **31**                    | S         | 6 files; backdrop + Escape handled per-component                                     |
| `join` (+item/vertical)                                                              | **21**                    | S         | segmented button groups (view-mode switcher, CardDetails)                            |
| `link` (+primary)                                                                    | **12**                    | I + C     | legal/privacy links                                                                  |
| `navbar` (+start/center/end)                                                         | **10**                    | S         | 3 headers (layout + 2 draft pages)                                                   |
| `stat`/`stats`                                                                       | **9**                     | S         | async-draft progress (Pack / Picks)                                                  |
| `collapse` (+title/content/arrow)                                                    | **8**                     | S         | expandable panels in CardChart, TextCard                                             |
| `dropdown`(+end/content)                                                             | **6**                     | S         | account menu + mobile menu (`<details>`)                                             |
| `tab`/`tabs`                                                                         | **6**                     | I         | RarityDistribution mode switch (`type=radio` tabs)                                   |
| `menu`(+title/sm)                                                                    | **4**                     | S         | dropdown contents in +layout                                                         |
| `hero`(+content)                                                                     | **4**                     | S         | landing page + draft waiting room                                                    |
| `toast`(+top/end)                                                                    | **3**                     | S         | async-draft notifications                                                            |
| `divider`, `tooltip-content`, `checkbox`                                             | 5 / 3 / 3                 | S         | see §5 for tooltip-content                                                           |
| `skeleton`, `toggle`, `theme-controller`                                             | 2 / 2 / 1                 | P / I / I |                                                                                      |

**daisyUI components NOT used at all** (free real estate for the redesign): `drawer` (mobile nav is a `<details class="dropdown">` instead), `progress`, `range`, `steps`/`stepper`, `swap`, `avatar`, `indicator`, `counter`, `window`, `dock`, `diff`, `chat`, `timeline`, `kbd`, `mask`, `breadcrumbs`, `pagination`, `rating`, `table`, `textarea`, `radial-progress`, `stack`, `tooltip` (proper), `carousel` (Swiper is used instead), `status`, `mockup`, `list`, `fab`, `calendar`, `countdown`, `validator`, `notification`.

### 2.3 Theme CSS variables / color utilities (138 tokens)

| token                                                                                    | count  | files (`:count`)                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bg-base-200`                                                                            | 42     | draft/+page 9, async-draft 7, GridDraftView 5, DraftForm 5, RochesterDraftView 4, CardList 3, +layout 3, +page 2, LoginPrompt 1, RarityDistribution 1, TextCard 1, WinstonDraftView 1 |
| `text-base-content/70`                                                                   | 14     | (opacity variants — DraftForm, layout, LoginPrompt, …)                                                                                                                                |
| `text-base-content/60`                                                                   | 13     | (opacity variants)                                                                                                                                                                    |
| `text-primary`                                                                           | 13     | LoginPrompt 2, DraftForm 2, +layout 2, async-draft 2, draft/+page 2, CardList 1, GridDraftView 1, +page 1                                                                             |
| `text-base-content`                                                                      | 11     | DraftForm 5, PrivacyPolicyModal 1, RochesterDraftView 1, WinstonDraftView 1, WinstonPileSelector 1, +layout 1, draft/+page 1                                                          |
| `text-error`                                                                             | 10     | PrivacyPolicyModal 6, DraftForm 3, +layout 1                                                                                                                                          |
| `rounded-box`                                                                            | 9      | draft/+page 4, +layout 2, CardChart 1, RarityDistribution 1, TextCard 1 (daisy radius token, TW4-compatible)                                                                          |
| `bg-primary`                                                                             | 3      | CardCarousel 1, CardList 1, WinstonPileSelector 1                                                                                                                                     |
| `ring-primary`                                                                           | 3      | CardCarousel 1, CardList 1, GridDraftView 1                                                                                                                                           |
| `bg-base-300`                                                                            | 3      | CardChart 1, WinstonPileSelector 1, draft/+page 1                                                                                                                                     |
| `text-success`                                                                           | 3      | draft/+page 2, RochesterDraftView 1                                                                                                                                                   |
| `border-base-300`                                                                        | 2      | RarityDistribution 1, WinstonDraftView 1                                                                                                                                              |
| `bg-base-100`                                                                            | 2      | +page 1, draft/+page 1                                                                                                                                                                |
| `bg-success/15`                                                                          | 2      | async-draft (turn-banner tint)                                                                                                                                                        |
| `text-base-content/50`                                                                   | 1      | one file                                                                                                                                                                              |
| `border-primary`, `text-primary-content`, `text-warning`, `text-secondary`, `bg-success` | 1 each | TextCard / WinstonPileSelector / DraftForm / async-draft / draft                                                                                                                      |

**Never referenced:** `bg-neutral*`, `*-content` pairs other than `text-primary-content`, `info`/`accent`/`secondary` backgrounds, `--rounded-*`, `--border`, `--radius-*` (no theme overrides anywhere — themes are stock). Raw daisy vars read programmatically: `--color-base-content`, `--color-neutral-content` (`src/lib/utils/setContentColor.svelte.ts:8-9`).

### 2.4 Corrections to the raw count

- False positives (string literals inside class ternaries, not classes): `carousel` ×2 (`viewMode === 'carousel'`, CardList 358/466), `list` ×1 (`viewMode === 'list'`, CardList 351), `success` ×1 (`toastType === 'success'`, async-draft 397).
- **Dead classes (26 tokens / 5 names)** verified absent from daisyUI 5.1.7: `input-bordered` ×17, `label-text` ×4, `select-bordered` ×3, `card-compact` ×1, `file-input-bordered` ×1 — free to drop in the redesign.
- `list-none` ×2 is Tailwind, not daisy. `feather`/`feather-check` ×1 is a stale feather CSS class inside a hand-written SVG (`CardCarousel.svelte:99`).
- Not-a-class: `.tooltip-content` used as a hidden HTML bucket (§5).

---

## 3. Theme system

**Files:** `src/lib/stores/themeStore.svelte.ts`, `src/lib/components/ThemeChanger.svelte`, `src/lib/utils/setContentColor.svelte.ts`, boot logic in `src/routes/+layout.svelte:37-45`.

Flow:

1. **Declarative config** — `app.css:3-10`: `themes: fantasy --default, dracula --prefersdark;` (+ `base: true; styled: true; utils: true`). daisyUI therefore picks `fantasy` by default and `dracula` when `prefers-color-scheme: dark`, _before any JS runs_.
2. **Boot** — `+layout.svelte` `onMount` (37-45): reads `localStorage.storedUseDark`; if absent falls back to `window.matchMedia('(prefers-color-scheme: dark)').matches` (line 42); then `setContentColors()`.
3. **Apply** — `ThemeChanger.svelte` `$effect` (12-18) sets `document.documentElement.setAttribute('data-theme', useDarkMode ? 'dracula' : 'fantasy')` and re-runs `setContentColors()`. Toggle handler (6-10) also writes `localStorage.storedUseDark` and toggles a `dark` class (no-op, §1).
4. **Reactive state** — `themeStore.svelte.ts` is a `$state` object `{ useDarkMode, baseContentColor, neutralContentColor }` plus exported chart palettes (`lightChartColors`, `darkChartColors` (identical), `secondaryChartColors`).
5. **Bridge to JS** — `setContentColor.svelte.ts` reads `--color-base-content` / `--color-neutral-content` via `getComputedStyle`, converts **oklch → RGB with chroma-js** (`chroma.oklch(...).rgb()`), stores on the theme store so Chart.js can draw readable labels.
6. **tippy `daisy` theme** — tippy instances are created with `theme: 'daisy'` (DraftForm 100, GridDraftView 61, CardList 205); the styling lives in `app.css:12-14`:
   ```css
   .tippy-box[data-theme~='daisy'] {
   	@apply bg-base-100 text-base-content rounded-lg shadow-md;
   }
   ```
   `+layout.svelte:14` additionally imports `tippy.js/animations/shift-away.css`.

⚠️ **Gotcha for the redesign:** `ThemeChanger` only mounts _inside the authenticated navbar_ (`+layout.svelte:118` mobile menu, `:149` desktop). Anonymous/first-time visitors never get an explicit `data-theme` — they run on daisy's `--default`/`--prefersdark` resolution. Any restyle must keep `data-theme` written early (or move the setter into `+layout`).

---

## 4. Component inventory

### `src/routes/**` (4 UI routes)

| file                             | purpose                                                                                                                                                                                                                                                  | Stitch screen                                           |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `+layout.svelte` (202)           | App shell: conditional `navbar` (session only) with account `<details class="dropdown">` menu, Privacy Policy button, mobile dropdown menu, `ThemeChanger`, GitHub/BMC links; auth init + theme boot; full-screen Icon spinner while `authStore.loading` | shared chrome (no Stitch counterpart)                   |
| `+page.svelte` (50)              | **Landing / cube creator**: `hero` + intro copy + `DraftForm` card + (auth'd) `CardList` cube preview                                                                                                                                                    | `drafttable_landing` (+ `custom_cube_creator` embedded) |
| `draft/+page.svelte` (621)       | **Live draft room**: wire-state/reconnect banner, "Draft Waiting Room" hero + participant list + start buttons, in-draft navbar with spectate/presence/turn banners, per-method draft body, results/deck summary, RulesModal                             | `draft_lobby` + `card_selection` + results              |
| `async-draft/+page.svelte` (409) | **Async (pick-per-pack) draft room**: join/lobby card, `stats` (Pack/Picks), pick UI with `CardList` multi-select, completion state, daisy `toast` notifications                                                                                         | `card_selection` variant                                |

### `src/lib/components/**` (19 files)

| file                              | purpose                                                                                                                                                                                                |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Icon.svelte` (38)                | **Primitive**: renders inline `<svg>` from `icons.ts`, props `name/size/class`                                                                                                                         |
| `icons.ts` (219)                  | **Primitive**: 39 inlined Feather icon path datasets (`IconName` union), no runtime feather dep                                                                                                        |
| `CardList.svelte` (653)           | **Primitive**: the workhorse list/tile/carousel card browser — fuzzy search (fuzzy-search), filters, tippy previews, YDK export, view-mode `join` buttons, pagination-free grid, `card`/`modal` shells |
| `TextCard.svelte` (83)            | **Primitive**: compact row card (daisy `collapse` w/ quantity `badge`, type-colored left border)                                                                                                       |
| `CardDetails.svelte` (186)        | **Primitive**: full card detail block (image, stats, `join-vertical` action buttons, `prose` description)                                                                                              |
| `CardChart.svelte` (681)          | **Primitive**: chart.js doughnut of cube distribution + collapsible controls                                                                                                                           |
| `CardCarousel.svelte` (213)       | **Primitive**: Swiper `effect: cards` carousel + active `CardDetails` below                                                                                                                            |
| `PrivacyPolicyModal.svelte` (127) | **Primitive**: hand-rolled modal (`modal modal-open modal-box modal-action`, Escape/backdrop close), `prose` legal copy                                                                                |
| `RulesModal.svelte` (232)         | **Primitive**: per-draft-method rules modal, `bind:isOpen`, `prose` copy                                                                                                                               |
| `LoginPrompt.svelte` (217)        | **Primitive**: anonymous sign-in card (Cloudflare Turnstile + `btn btn-success`), privacy links, hosts `PrivacyPolicyModal`                                                                            |
| `WinstonDraftView.svelte` (72)    | Winston method UI: accept/decline pile via `CardList` + `WinstonPileSelector`                                                                                                                          |
| `WinstonPileSelector.svelte` (40) | Pile chips with counts (`badge-lg`, `bg-primary` selected)                                                                                                                                             |
| `GridDraftView.svelte` (343)      | Grid method: NxN grid cells, confirm/cancel, tippy previews, `skeleton`                                                                                                                                |
| `RochesterDraftView.svelte` (134) | Rochester method: simultaneous pack picks + `RulesModal`                                                                                                                                               |
| `RarityDistribution.svelte` (184) | Pack-rarity config panel: `tabs tabs-border` + `input`s + `fieldset`                                                                                                                                   |
| `ThemeChanger.svelte` (30)        | light/dark `toggle theme-controller` with sun/moon `Icon`s                                                                                                                                             |

### `src/lib/forms/**`

| file                      | purpose                                                                                                                                                                                                                     |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DraftForm.svelte` (1123) | **The cube-creator flow**: CSV upload (`file-input`), cube preview, draft method/settings inputs, validation with tippy help bubbles, `modal` error dialogs, creates draft → navigates. Highest daisy density (106 tokens). |

**Shared primitives already available:** `Icon.svelte` + `icons.ts`, `CardList`, `TextCard`, `CardDetails`, `CardChart`, `CardCarousel`, `PrivacyPolicyModal`, `RulesModal`, draft views (`Winston`/`Rochester`/`Grid` + `WinstonPileSelector`), `LoginPrompt`. Plus stores `themeStore`, `draftStore`, `authStore`.

---

## 5. Distinctive UI behaviors to preserve

**Card hover / "3D" effects — current state**

There is **no 3D flip or rotate-on-hover today**; the closest are shadow/ring/scale hovers. Exact classes:

```svelte
<!-- src/lib/components/CardList.svelte:503-513 — the main card grid -->
class="card relative w-full transition-shadow hover:shadow-lg {clickable || selectMultiple > 0
	? 'hover:ring-primary ring-opacity-50 cursor-pointer hover:ring'
	: ''}
{isCardSelected(card) ? 'bg-primary bg-opacity-20 ring-primary ring' : ''}
{selectedCardIndices.length >= selectMultiple && !isCardSelected(card) && selectMultiple > 0
	? 'opacity-50'
	: ''}"
```

```svelte
<!-- src/lib/components/CardCarousel.svelte:86-90 — swiper slide (string-built HTML) -->
class="card transition-shadow hover:shadow-lg ${clickable
	? 'hover:ring-primary ring-opacity-50 cursor-pointer hover:ring'
	: ''} ${isSelected ? 'bg-primary bg-opacity-20 ring-primary ring-2 ring-opacity-70' : ''}"
```

```svelte
<!-- src/lib/components/GridDraftView.svelte:203 — grid cell image -->
class="aspect-[813/1185] cursor-pointer overflow-hidden rounded shadow-md transition-transform hover:scale-105"
```

```svelte
<!-- src/lib/forms/DraftForm.svelte:1034 — cube thumbnails -->
class="card bg-base-200 shadow-sm transition-shadow duration-200 hover:shadow-md"
```

**Where a daisyUI-style 3D card hover would apply:** the card list buttons (`CardList.svelte` ~497-540), swiper slides (`CardCarousel.svelte` renderSlide ~83-116), grid cells (`GridDraftView.svelte` ~195-215), and thumbnails (`DraftForm.svelte` ~1030-1040). Note `hover:scale-105` (GridDraftView) is the only transform-based hover in the repo.

**Real 3D today:** Swiper `EffectCards` — `CardCarousel.svelte:54-72`: `effect: 'cards'`, `cardsEffect: { slideShadows: false, perSlideOffset: 20, perSlideRotate: 2 }`, `grabCursor`, mousewheel + draggable scrollbar + virtual slides. That stacked-deck motion is the app's signature interaction.

**Complete behavior inventory**

| behavior                                                                                                                                                                                                      | where                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Swiper 3D card-deck carousel (virtual + mousewheel + scrollbar)                                                                                                                                               | `CardCarousel.svelte:5-9, 54-131`                                                                                                                  |
| tippy tooltips, `theme: 'daisy'`, HTML from `.card-details-content` / `.tooltip-content`                                                                                                                      | `CardList.svelte:194-207`, `GridDraftView.svelte:50-62`, `DraftForm.svelte:85-101` (+ `tippy.js/animations/shift-away.css` in `+layout.svelte:14`) |
| `transition-shadow` / `transition-transform` / `transition-all` (+ `duration-200`)                                                                                                                            | 5 sites: `GridDraftView:194,203`, `DraftForm:1034`, `CardList:503`, `CardCarousel:86`                                                              |
| `hover:` effects                                                                                                                                                                                              | only those 5 lines (no `group-hover` anywhere; `group` class unused)                                                                               |
| daisy `loading` spinners + `animate-spin` Icon loader                                                                                                                                                         | 11 `loading` sites + `+layout.svelte:199`                                                                                                          |
| daisy `collapse` expand (CSS `grid-template-rows .2s` + arrow rotate)                                                                                                                                         | `CardChart.svelte:632-654`, `TextCard.svelte:57-66` (driven by a bare `<input type="checkbox">`, `data-expanded` attr unused)                      |
| `<details>`-based dropdown menus                                                                                                                                                                              | `+layout.svelte:69-99, 110-145`                                                                                                                    |
| daisy toast slide-in (async-draft)                                                                                                                                                                            | `async-draft/+page.svelte:396-406`                                                                                                                 |
| Escape/backdrop close, `confirm()` dialogs                                                                                                                                                                    | modals (§4), `+layout.svelte:22-26`                                                                                                                |
| **No** `@keyframes`, **no** svelte `transition:`/`in:`/`out:`/`animate:`, **no** `prefers-reduced-motion` overrides, focus styles are nearly absent (`focus:outline-none` ×1, `focus-within:outline-none` ×1) | repo-wide grep                                                                                                                                     |

---

## 6. Third-party UI libraries

| lib                       | version       | where used                                                                                                                                                                   |
| ------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tippy.js`                | ^6.3.7        | `CardList.svelte` (194), `GridDraftView.svelte` (50), `DraftForm.svelte` (85); base CSS `GridDraftView.svelte:10`, animation CSS `+layout.svelte:14`; themed by `app.css:12` |
| `swiper`                  | ^12.1.2       | `CardCarousel.svelte` only (modules `Virtual, EffectCards, Mousewheel, Scrollbar`; CSS `swiper/css`, `effect-cards`, `scrollbar`; type shim `src/swiper-css.d.ts`)           |
| `chart.js`                | ^4.5.0        | `CardChart.svelte` (ArcElement, Tooltip, Legend, DoughnutController)                                                                                                         |
| `chroma-js`               | ^3.1.2        | `setContentColor.svelte.ts` (oklch→rgb), `CardChart.svelte` (palette work)                                                                                                   |
| `fuzzy-search`            | ^3.2.1        | `CardList.svelte:6,53-66,137` (card name/description search)                                                                                                                 |
| Feather icons             | (dep removed) | **now local**: `src/lib/components/icons.ts` (39 inlined glyph datasets) + `Icon.svelte`; used by **15 files / 79 `<Icon name=…>` sites**                                    |
| `papaparse`               | ^5.5.3        | CSV parsing inside `DraftForm`/cube processing (not visual)                                                                                                                  |
| `better-auth`             | ^1.7.30       | auth state feeding the navbar/`LoginPrompt` (Turnstile is Cloudflare, script-loaded)                                                                                         |
| `@tailwindcss/typography` | ^0.5.16       | `prose` ×3                                                                                                                                                                   |

---

## 7. Test hooks (`data-testid`) — must survive a restyle

19 distinct values across 4 files (Playwright `e2e/multiplayer.spec.ts` consumes them; `e2e/demo.test.ts` only asserts `h1` visible — **no e2e selector uses a CSS class**, so class-level restyles are safe):

| testid                                                     | location                           |
| ---------------------------------------------------------- | ---------------------------------- |
| `wire-state` (hidden span)                                 | `draft/+page.svelte:337`           |
| `reconnecting`                                             | `draft/+page.svelte:341`           |
| `draft-ready` (hidden, text `ready`/`waiting`)             | `draft/+page.svelte:377`           |
| `presence-count` (×2: lobby badge 418, in-draft badge 509) | `draft/+page.svelte`               |
| `start-draft`                                              | `draft/+page.svelte:455`           |
| `start-anyway`                                             | `draft/+page.svelte:475`           |
| `start-anyway-confirm`                                     | `draft/+page.svelte:327`           |
| `spectating`                                               | `draft/+page.svelte:498`           |
| `turn-banner` (×3 variants)                                | `draft/+page.svelte:519, 531, 549` |
| `results`                                                  | `draft/+page.svelte:564`           |
| `result-deck-{index}` (template)                           | `draft/+page.svelte:573`           |
| `winston-accept` / `winston-decline`                       | `WinstonDraftView.svelte:35, 42`   |
| `grid-column-{colIndex}` / `grid-row-{rowIndex}`           | `GridDraftView.svelte:165, 184`    |
| `grid-cancel` / `grid-confirm`                             | `GridDraftView.svelte:303, 304`    |
| `card-{card.index ?? index}` (only when `clickable`)       | `CardList.svelte:516`              |
| `card-confirm`                                             | `CardList.svelte:641`              |

Also semantic hooks used by tests/AT: `role="alert"`, `role="status"`, `role="menu"/"menuitem"`, `hidden` spans, `<h1>` per page. Text-based assertions: `'Draft room is full'`, `'You'`.

---

## 8. Screens present vs the 9 Stitch screens

| Stitch screen            | exists today? | where / gap                                                                                                                                                                                                                                                 |
| ------------------------ | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `drafttable_landing`     | ✅            | `src/routes/+page.svelte` — hero + intro + form card (desktop two-column, `lg:flex-row`; no mobile-specific variant)                                                                                                                                        |
| `draft_lobby`            | ✅            | `draft/+page.svelte:367-490` — "Draft Waiting Room" hero, participant list, start/`start-anyway` gating; plus async lobby card `async-draft/+page.svelte:233-246`                                                                                           |
| `card_selection`         | ✅            | 3 method views (`WinstonDraftView`, `RochesterDraftView`, `GridDraftView`) + async pick UI; all built on `CardList`/`CardDetails`/`TextCard`/`CardCarousel`                                                                                                 |
| `deck_builder_analytics` | ⚠️ partial    | No dedicated screen: deck results are cards on `draft/+page.svelte:564-610`, analytics are the `CardChart` widget (collapsible, in-cube view) + YDK export button. A Stitch "deck builder + analytics" screen would be **new layout, existing widgets**.    |
| `custom_cube_creator`    | ✅ (embedded) | `DraftForm.svelte` — CSV upload, options, validation; rendered _inside the landing page_, not as its own route                                                                                                                                              |
| `popular_cubes`          | ❌            | nothing in the repo (no seed/browsable cube list UI; `static/*.csv` are demo files only)                                                                                                                                                                    |
| `sign_in_create_account` | ⚠️ partial    | `LoginPrompt.svelte` = anonymous-only sign-in with Turnstile + privacy modal; **no email/password or OAuth create-account screen** (better-auth anonymous plugin only). Navbar account menu only has Sign Out / Delete.                                     |
| `my_cubes_draft_history` | ❌            | no route or component lists the user's cubes/drafts (API is per-draft-id: `GET /api/drafts/[id]`)                                                                                                                                                           |
| mobile variants          | ⚠️ partial    | responsive-only: `md:hidden`/`hidden md:flex` in `+layout.svelte:61-64,148`, mobile `<details class="dropdown">` menu (110-145), `CardList` switches to carousel below 768px (`CardList.svelte:63`). **No separate mobile screens, no `drawer` component.** |

**Summary:** 5 of 9 screens exist as real UI (landing, lobby, card selection, cube creator — embedded, plus the async variant), 2 are partial (deck analytics as widgets; sign-in without account creation), 2 are missing entirely (popular cubes, my cubes/draft history); mobile is handled by breakpoints rather than dedicated variants.

---

## Migration-estimate takeaways

1. **Blast radius is small and concentrated**: 19 files, 553 live daisy tokens; the top 5 files (`DraftForm`, `draft/+page`, `async-draft`, `CardList`, `RarityDistribution`) hold 361 (65%).
2. **A third of the form surface can be deleted for free**: 26 dead daisy-4 classes (`input-bordered` etc.).
3. **Theme coupling is thin but fragile**: only ~138 theme-color tokens, 2 `@apply` rules, and `setContentColor.svelte.ts`'s hard dependency on `--color-base-content` / `--color-neutral-content` (chart text colors) + the oklch→rgb conversion. Keep those two var names alive or update 1 call site.
4. **Behavior is mostly third-party** (Swiper cards effect, tippy, chart.js) and only lightly coupled to daisy classes — the `tooltip-content`/`card-details-content` hooks are read by JS (`querySelector`) and **must not be renamed**.
5. **3D card hover does not exist yet**; there is exactly one `hover:scale-105` and four shadow/ring hovers to build on, plus Swiper's `effect: 'cards'`.
6. **No focus-visible styling and no `prefers-reduced-motion` handling anywhere** — an accessibility gap a redesign should close (do not skip per the ponytail rules: a11y is never cut).
