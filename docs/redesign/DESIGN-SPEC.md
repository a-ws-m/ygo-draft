# DraftTable → ygo-draft: redesign migration spec

**Source:** `/tmp/opencode/stitch/stitch_yu_gi_oh_draft_room/`
**Target repo:** `/home/awsm/dev/ygo-draft` (SvelteKit 5 + Tailwind 4.1 + daisyUI 5, Cloudflare adapter)
**Author:** designer subagent. **Read-only on the repo** — nothing in the repo was modified.

---

## 0. What's actually in the export (verified)

- 16 `code.html` files = **8 distinct screens × (desktop + mobile)**, plus `drafttable_design_system.md` and `favicon_5d869c.svg`. **Not 9 screens** — the brief said 9; there are 8. Screens: `drafttable_landing`, `draft_lobby`, `card_selection`, `deck_builder_analytics`, `custom_cube_creator`, `popular_cubes`, `my_cubes_draft_history`, `sign_in_create_account`.
- **There is no `components/` folder in this zip.** The design-system doc (`line 241-249`) promises `components/{badge,button,card,input-field,tabs}.html` as a sticker sheet; those files are **absent**. The canonical component set therefore has to be **derived from the screen HTML** (see §3).
- Every screen repeats the same embedded Tailwind config (`<script id="tailwind-config">`) and the same `fonts.googleapis.com` links + a tiny `<style>` with `.shadow-ink-lg` / `.shadow-ink-sm`. Fine for a prototype; irrelevant to the migration except as a token source.
- **No 3D transforms anywhere in the export.** Grep for `rotate|perspective|translate-z|transform-style|group-hover|scale-` across all HTML returns **nothing**. The only motion is `active:translate-x-px active:translate-y-px` (button depress) and `hover:-translate-y-1` / `hover:-translate-y-0.5` (pack-card lift). The owner's 3D card hover does **not** exist yet in this style — §4 designs it from scratch in plain Tailwind.
- No `modal`, `dialog`, `drawer`, `dropdown`, `toast` in the export either. Those get designed fresh (§3, §7).
- Icons are Google **Material Symbols Outlined** webfont. The app already ships its own inline-SVG `Icon.svelte` + `icons.ts` (Feather). **Do not adopt the Material Symbols font** (§7).

---

## 1. Token extraction → Tailwind 4 `@theme` mapping

The doc gives light/dark **Material-3 role pairs**. Tailwind 4 `@theme` values are static, so theme switching needs the **`@theme inline` + runtime CSS-variable** pattern: semantic tokens are declared as plain CSS vars on `:root` / `[data-theme="dark"]`, and `@theme inline` maps utilities to `var(...)` so they re-resolve when the theme attribute flips.

### 1a. `src/app.css` — proposed

```css
@import 'tailwindcss';
@plugin '@tailwindcss/typography';
/* daisyUI @plugin removed in step 3 of §7 */

/* ---- static brand tokens (theme-independent) ---- */
@theme {
	--color-ink: #1c1c19; /* ink-border: 2px borders + flat offset shadow */
	--color-accent: #d98218;

	--font-display: 'Fraunces', ui-serif, Georgia, serif;
	--font-body: 'Commissioner', ui-sans-serif, system-ui, sans-serif;
	--font-mono: 'Azeret Mono', ui-monospace, 'SFMono-Regular', monospace;

	/* type scale from the doc's YAML; `rounded` collision handled below */
	--text-display-lg: 52px;
	--text-display-lg--line-height: 58px;
	--text-display-lg--letter-spacing: -1px;
	--text-display-lg--font-weight: 700;
	--text-display-lg-mobile: 32px;
	--text-display-lg-mobile--line-height: 38px;
	--text-display-lg-mobile--letter-spacing: -0.5px;
	--text-display-lg-mobile--font-weight: 700;
	--text-headline-lg: 36px;
	--text-headline-lg--line-height: 42px;
	--text-headline-lg--letter-spacing: -0.5px;
	--text-headline-lg--font-weight: 700;
	--text-headline-lg-mobile: 28px;
	--text-headline-lg-mobile--line-height: 34px;
	--text-headline-lg-mobile--letter-spacing: -0.25px;
	--text-headline-lg-mobile--font-weight: 700;
	--text-headline-md: 24px;
	--text-headline-md--line-height: 30px;
	--text-headline-md--letter-spacing: -0.2px;
	--text-headline-md--font-weight: 600;
	--text-title-lg: 20px;
	--text-title-lg--line-height: 28px;
	--text-title-lg--font-weight: 600;
	--text-title-md: 16px;
	--text-title-md--line-height: 24px;
	--text-title-md--font-weight: 600;
	--text-body-lg: 16px;
	--text-body-lg--line-height: 24px;
	--text-body-lg--font-weight: 400;
	--text-body-md: 14px;
	--text-body-md--line-height: 21px;
	--text-body-md--font-weight: 400;
	--text-label-lg: 14px;
	--text-label-lg--line-height: 20px;
	--text-label-lg--letter-spacing: 0.1px;
	--text-label-lg--font-weight: 600;
	--text-label-sm: 12px;
	--text-label-sm--line-height: 16px;
	--text-label-sm--letter-spacing: 0.3px;
	--text-label-sm--font-weight: 600;
	--text-mono-md: 14px;
	--text-mono-md--line-height: 20px;
	--text-mono-md--font-weight: 500;
	--text-mono-sm: 12px;
	--text-mono-sm--line-height: 16px;
	--text-mono-sm--letter-spacing: 0.2px;
	--text-mono-sm--font-weight: 500;

	/* spacing rhythm → p-gutter-xs, gap-gutter-md, py-section, px-page-margin */
	--spacing-gutter-xs: 4px;
	--spacing-gutter-sm: 8px;
	--spacing-gutter-md: 16px;
	--spacing-gutter-lg: 24px;
	--spacing-gutter-xl: 32px;
	--spacing-section: 48px;
	--spacing-page-margin: 24px;

	/* radii. NOTE: Tailwind v4's built-in scale (xs..xl) does NOT contain 8px, and
     the export's bare `rounded` = 8px. Map explicit names; find/replace markup. */
	--radius-sm: 4px; /* rounded-sm  */
	--radius-base: 8px; /* rounded-base  (was bare `rounded`) */
	--radius-md: 12px; /* rounded-md  */
	--radius-lg: 16px; /* rounded-lg  */
	--radius-full: 9999px;

	/* the "Card-Edge" flat offset shadows — zero blur, hard ink */
	--shadow-ink-sm: 2px 2px 0 var(--color-ink);
	--shadow-ink-lg: 4px 4px 0 var(--color-ink);

	/* motion */
	--ease-state-change: ease-out;
	--ease-surface-enter: cubic-bezier(0.2, 0, 0, 1);
	--ease-surface-exit: cubic-bezier(0.3, 0, 1, 1);

	/* site rhythm */
	--container-site: 1200px; /* max-w-site → replaces max-w-[1200px] */
}

/* `rounded` (8px) injection — v4 has no 8px step, so add the utility + alias */
@utility rounded-base {
	border-radius: var(--radius-base);
}

/* ---- semantic, theme-swappable tokens ---- */
@theme inline {
	--color-background: var(--surface);
	--color-surface: var(--surface);
	--color-surface-dim: var(--surface-dim);
	--color-surface-lowest: var(--surface-lowest);
	--color-surface-low: var(--surface-low);
	--color-surface-container: var(--surface-container);
	--color-surface-high: var(--surface-high);
	--color-surface-highest: var(--surface-highest);
	--color-on-surface: var(--on-surface);
	--color-on-surface-variant: var(--on-surface-variant);
	--color-outline: var(--outline);
	--color-outline-variant: var(--outline-variant);
	--color-primary: var(--primary);
	--color-on-primary: var(--on-primary);
	--color-primary-container: var(--primary-container);
	--color-on-primary-container: var(--on-primary-container);
	--color-secondary: var(--secondary);
	--color-on-secondary: var(--on-secondary);
	--color-secondary-container: var(--secondary-container);
	--color-on-secondary-container: var(--on-secondary-container);
	--color-tertiary: var(--tertiary);
	--color-on-tertiary: var(--on-tertiary);
	--color-tertiary-container: var(--tertiary-container);
	--color-on-tertiary-container: var(--on-tertiary-container);
	--color-error: var(--error);
	--color-on-error: var(--on-error);
	--color-error-container: var(--error-container);
	--color-on-error-container: var(--on-error-container);
	--color-surface-variant: var(--surface-variant);
}

/* light = default; dark = [data-theme="dark"] (NOT Tailwind's .dark class) */
:root {
	--surface: #fcf9f4;
	--surface-dim: #dcdad5;
	--surface-lowest: #ffffff;
	--surface-low: #f6f3ee;
	--surface-container: #f0ede9;
	--surface-high: #ebe8e3;
	--surface-highest: #e5e2dd;
	--on-surface: #1c1c19;
	--on-surface-variant: #58423d;
	--outline: #8b716b;
	--outline-variant: #dfc0b9;
	--primary: #932c15;
	--on-primary: #ffffff;
	--primary-container: #b4432a;
	--on-primary-container: #ffe2dc;
	--secondary: #8c5000;
	--on-secondary: #ffffff;
	--secondary-container: #ffa038;
	--on-secondary-container: #6b3c00;
	--tertiary: #00586e;
	--on-tertiary: #ffffff;
	--tertiary-container: #00728e;
	--on-tertiary-container: #caefff;
	--error: #ba1a1a;
	--on-error: #ffffff;
	--error-container: #ffdad6;
	--on-error-container: #93000a;
	--surface-variant: #fcdbd4;
	color-scheme: light;
}
[data-theme='dark'] {
	--surface: #131411;
	--surface-dim: #131411;
	--surface-lowest: #0e0e0c;
	--surface-low: #1c1c19;
	--surface-container: #20201d;
	--surface-high: #2a2a27;
	--surface-highest: #353532;
	--on-surface: #e5e2dd;
	--on-surface-variant: #dfc0b9;
	--outline: #a68a84;
	--outline-variant: #58423d;
	--primary: #ffb4a3;
	--on-primary: #630f00;
	--primary-container: #b4432a;
	--on-primary-container: #ffe2dc;
	--secondary: #ffb873;
	--on-secondary: #4a2800;
	--secondary-container: #d27c10;
	--on-secondary-container: #321900;
	--tertiary: #80d1f1;
	--on-tertiary: #003544;
	--tertiary-container: #00728e;
	--on-tertiary-container: #caefff;
	--error: #ffb4ab;
	--on-error: #690005;
	--error-container: #93000a;
	--on-error-container: #ffdad6;
	--surface-variant: #58423d;
	color-scheme: dark;
}
```

**Why this shape**

- The export hashes every token by hand into Tailwind config (`'light-primary'`, `'dark-primary'`, …) and swaps by editing `class` lists. We instead expose clean semantic utilities (`bg-surface-lowest`, `text-on-surface-variant`, `border-outline-variant`, `bg-primary`, `text-on-primary`) that **auto-swap** because they resolve `var(--…)`, which the `[data-theme="dark"]` block overrides. This is exactly the M3 role-pair intent, done once.
- `ink` stays a **static** token (`--color-ink`) — it is _not_ themed. The doc keeps `ink-border: #1C1C19` in both schemes, and the HTML uses `bg-light-*` even on the "dark" config. So `border-ink` / `shadow-ink-*` never change; that is the whole point of the hard-card look.
- **Theme wiring:** the app already has this half-built. `ThemeChanger.svelte` sets `document.documentElement.setAttribute('data-theme', useDark ? 'dracula' : 'fantasy')` and also `classList.toggle('dark', …)`. Change to `data-theme="dark"` vs `data-theme="light"` and stop touching `.dark` / daisyUI theme names. `app.html` should get an inline pre-paint script (or `%sveltekit.head%` block) that reads `localStorage.storedUseDark` **before hydration** to set `data-theme` — otherwise dark users flash light. Today the store is only read in `onMount` (`+layout.svelte` line 37-43), which already causes a flash; the redesign is the moment to fix it.
- **`setContentColors()` risk:** it reads daisyUI's `--color-base-content` / `--color-neutral-content` and feeds `themeStore.baseContentColor` to Chart.js. Those vars **disappear** with daisyUI. Re-point it to `--color-on-surface` / the new ink token, or replace the two chart color fields with the new palette (warm parchment axis text, terracotta series). `secondaryChartColors` / `lightChartColors` can stay as-is but will look off-brand next to parchment — plan to recolor.

---

## 2. Signature visual language, precisely

Everything below is quoted from the screen HTML.

**Ink borders.** Every elevated surface gets `border-2 border-ink-border` (≈2px `#1C1C19`). Supporting/section panels drop to `border border-light-outline-variant` (1px) or `border-light-outline`. Dashed variants: `border border-dashed border-light-outline` for open seats / dropzones/cube slots.

**Flat offset shadows (zero blur).** Two hard-coded classes in every file:

```css
.shadow-ink-lg {
	box-shadow: 4px 4px 0 #1c1c19;
}
.shadow-ink-sm {
	box-shadow: 2px 2px 0 #1c1c19;
}
```

Usage: primaries/nav buttons and every pack card → `shadow-ink-sm`; the big "card-elevated" containers (configurator, draft workspace, auth card, analytics panels) → `shadow-ink-lg`. **Counts:** `shadow-ink-lg` ×39, `shadow-ink-sm` ×82. No soft/blurred shadows anywhere.

**Tonal surface steps.** A 6-step warm ramp drives layering _without_ shadow: page background `bg-light-surface` → section `bg-light-surface-container-low` → card `bg-light-surface-container-lowest` (white) → inner wells `bg-light-surface-container-low`/`bg-light-surface-container` → chips `bg-light-surface-container-high`. The rule: **outer shell one step lighter than the section it sits in; inner elements one step darker.** Example `article`: `bg-light-surface-container-lowest border-2 border-ink-border rounded-md p-gutter-lg shadow-ink-lg`, containing `bg-light-surface-container-low border border-light-outline-variant rounded` rows.

**Radii.** `rounded-md`=12px on cards/section panels (×62), `rounded-sm`=4px (×17) on image frames + inner tiles, `rounded-full` (×84) on every **pill**: status badges, seat badges, format/era chips, timer chip, legibility pill. Bare `rounded`=8px (×none-but-present) for buttons/inputs/seat-step wells/tab containers. The tablist container is `rounded-md`; tabs inside are `rounded`.

**Snappy depress (100ms).** Buttons/tabs: `active:translate-x-px active:translate-y-px transition-transform duration-state-change ease-state-change` → the 2px offset shadow visually "closes" by 1px on press. Color-only hover for ghosts/links: `hover:bg-light-primary-container`, `hover:text-light-on-surface`, `transition-colors duration-state-change`. Card lift: `hover:-translate-y-1 transition-transform duration-state-change ease-state-change` (pack grid) and `hover:-translate-y-0.5` (selected-state grid in `card_selection` JS). `duration-state`=100ms appears ×54; `transition-colors` ×33, `transition-transform` ×21. Motion tokens: state-change 100ms ease-out, surface-enter 200ms, surface-exit 150ms.

**Focus.** Every interactive element: `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary rounded`. Inputs: `focus:outline-none focus:ring-2 focus:ring-light-primary`.

**Recurring small patterns**

- **Tags / mono chips.** `px-gutter-sm py-gutter-xs bg-light-surface-container-high text-light-on-surface border border-ink-border rounded-full` + `font-mono text-mono-sm tabular-nums`. Room code is always such a chip (`CUBE-84`).
- **Status badges.** Amber (`bg-light-secondary-container text-light-on-secondary-container border border-ink-border rounded-full`) = attention/waiting/YDK-ready; teal (`bg-light-tertiary-container text-light-on-tertiary-container`) = **Ready** / Draft Complete; plain white = neutral/Not Ready.
- **Seat badges.** Numbered circle `w-8 h-8 rounded-full bg-light-primary text-light-on-primary border border-ink-border … font-mono text-mono-sm`; host seat uses secondary, "you" seat gets `bg-light-surface-variant border-2 border-ink-border` on the row.
- **Rarity chips / colours.** UR→`text-light-secondary` (amber), SR→`text-light-tertiary` (teal), R→`text-light-primary` (terracotta), C→`text-light-on-surface-variant`. Rarity filter chips mirror format tabs.
- **Dividers.** `border-t border-light-outline-variant` section splits; `h-px bg-light-outline-variant` for the "or continue with" rule; `divide-y divide-light-outline-variant` for lists/tables.

---

## 3. Component inventory + mapping (derived, since `components/` is missing)

Derived from the 16 HTML files. Class recipes are verbatim; "→" gives the daisyUI markup being replaced in the app.

### Button — primary

```html
<button
	class="gap-gutter-sm px-gutter-md py-gutter-sm bg-light-primary text-light-on-primary border-ink-border shadow-ink-sm hover:bg-light-primary-container duration-state-change ease-state-change focus-visible:ring-light-primary inline-flex items-center justify-center rounded border-2 transition-transform focus-visible:ring-2 focus-visible:outline-none active:translate-x-px active:translate-y-px"
>
	<span class="font-label text-label-lg">Open Room</span>
</button>
```

→ `btn btn-primary` (+ `btn-sm`/`btn-lg`/`btn-circle`). Sizes come from padding (`px-gutter-lg` big CTA, `px-gutter-md` default) not daisy modifiers.

### Button — secondary (ghost-on-card)

Same skeleton, `bg-light-surface-container-lowest text-light-on-surface hover:bg-light-surface-container-low`, 1px border variant exists too (`bg-light-surface-container-low text-light-on-surface-variant border border-light-outline-variant` = "Leave Pod"). → `btn`, `btn-ghost`, `btn-outline`.

### Button — icon

```html
<button
	class="bg-light-surface-container-lowest text-light-on-surface border-ink-border hover:bg-light-surface-container duration-state-change inline-flex h-8 w-8 items-center justify-center rounded border transition-colors"
	aria-label="Increase player count"
>
	<span class="material-symbols-outlined text-title-md" aria-hidden="true">add</span>
</button>
```

→ `btn btn-circle`. Steppers use `w-7 h-7` / `w-8 h-8`; `aria-label` is mandatory (the export gets this right — keep it).

### Button — with-icon

Primary/secondary + leading `<span class="material-symbols-outlined text-title-md">`. E.g. `Copy Invite Link` (`content_copy`), `Start Draft` (`play_arrow`), `Export .YDK` (`download`). Keep the icon inside a `<span aria-hidden="true">`. **Swap Material glyphs for the existing `Icon.svelte` names** (§7).

### Card — elevated (`card-elevated`, ×11)

```html
<article
	class="bg-light-surface-container-lowest border-ink-border p-gutter-lg shadow-ink-lg gap-gutter-md flex flex-col rounded-md border-2"
></article>
```

→ `card bg-base-200 shadow-xl` + `card-body`. The reserved-app slot is `p-gutter-lg md:p-gutter-xl`.

### Card — action (`card-action`, ×10)

```html
<article
	class="bg-light-surface-container-low border-light-outline-variant p-gutter-lg gap-gutter-md flex h-full flex-col justify-between rounded-md border"
></article>
```

→ the format/cube directory tiles. **1px border, no offset shadow** — the "quiet" card. Footer CTA sits behind `pt-gutter-sm border-t border-light-outline-variant`.

### Card — interactive (`card-interactive` / `card-interactive-2`, ×3 in HTML but the real picker re-uses it in JS)

Base: `bg-light-surface-container-lowest border-2 border-ink-border rounded-md p-gutter-sm shadow-ink-sm hover:-translate-y-1 transition-transform duration-state-change ease-state-change cursor-pointer flex flex-col gap-gutter-sm h-full`. Selected state (from `card_selection` JS): swaps to `bg-light-surface-variant border-light-primary shadow-ink-sm -translate-y-0.5`. → the `CardList`/`CardCarousel` cards (`card hover:shadow-lg hover:ring`).

### Badge — numeric (`badge-numeric`, ×9)

```html
<span
	class="px-gutter-sm py-gutter-xs bg-light-surface-container-high text-light-on-surface border-ink-border inline-flex items-center justify-center rounded-full border"
>
	<span class="text-mono-sm font-mono tabular-nums">3 Packs × 15</span>
</span>
```

### Badge — status (`badge-status`, ×3) & generic pill

`…bg-light-secondary-container text-light-on-secondary-container border border-ink-border rounded-full` (amber) / `…bg-light-tertiary-container text-light-on-tertiary-container…` (teal "Ready"). → `badge badge-primary|secondary|success|warning|neutral|outline|ghost` + `badge-sm/lg`. Map: primary→primary pill, secondary→amber, success→teal, warning→amber, neutral→white chip.

### Badge — dot

The doc lists `badge-dot`, but **no screen uses it**. The app has one (`draft/+page.svelte` line 428): `h-2.5 w-2.5 rounded-full bg-success`/`bg-base-300`. Spec: `h-2.5 w-2.5 rounded-full bg-secondary` (online) / `bg-surface-highest` (empty), no border. Keep behaviour, drop `bg-success`/`bg-base-300`.

### Input — text (`input-field-text`, ×3)

```html
<label class="gap-gutter-xs flex flex-col">
	<span class="font-label text-label-sm text-light-on-surface">Cube name</span>
	<input
		class="px-gutter-md py-gutter-sm bg-light-surface-container-lowest text-light-on-surface font-body text-body-md border-ink-border placeholder:text-light-on-surface-variant focus:ring-light-primary w-full rounded border-2 focus:ring-2 focus:outline-none"
	/>
</label>
```

→ `input input-bordered`, `select select-bordered`, `file-input file-input-bordered` (DraftForm). Label is a `<span>` (not daisy `label` class). `h-[44px]` / `h-10` / `h-9` encode the button-height alignment — carry those exact heights.

### Input — icon

Documented but only appears as the password field: input `pr-10` + absolutely-positioned `visibility` toggle button (`absolute right-2 p-gutter-xs text-light-on-surface-variant`). Reimplement as a Svelte snippet with an `Icon name="eye"` / `"eye-off"` (glyph needs adding, §7).

### Tabs — horizontal (`tabs-horizontal`, ×1 but pattern repeats for zone/auth/format)

```html
<div
	role="tablist"
	class="gap-gutter-xs p-gutter-xs bg-light-surface-container border-ink-border inline-flex flex-wrap items-center justify-center rounded-md border-2"
>
	<button
		role="tab"
		aria-selected="true"
		class="px-gutter-lg py-gutter-sm bg-light-primary text-light-on-primary border-ink-border duration-state-change rounded border transition-colors"
	>
		…
	</button>
	<button
		role="tab"
		aria-selected="false"
		class="px-gutter-lg py-gutter-sm text-light-on-surface-variant hover:text-light-on-surface hover:bg-light-surface-container-low duration-state-change rounded transition-colors"
	>
		…
	</button>
</div>
```

Grid variants (2-up auth mode, 3-up format/zone tabs) use `grid grid-cols-N gap-gutter-xs p-gutter-xs` on the same shell. → `tabs tabs-boxed` + `tab tab-active` (app uses these in `RarityDistribution`, `ThemeChanger`, results). Keep full ARIA (`role=tablist/tab`, `aria-selected`, `aria-controls`, `tabindex` roving) — the export models it correctly; copy that.

### Other recurring, export-only patterns worth a primitive

- **Filter / era / rarity chips:** pill wrappers with active `bg-light-primary text-light-on-primary border border-ink-border rounded-full` / inactive `bg-light-surface-container-low text-light-on-surface-variant border border-light-outline-variant`. One `<Chip>` primitive, variant = `pill|rect`.
- **Composition / ratio bar:** `w-full h-3 rounded-full overflow-hidden border border-ink-border flex` with segments `bg-light-secondary-container` / `bg-light-tertiary` / `bg-light-primary` and inline `w-[58%]`. → replaces nothing today (app has no bar) — new primitive.
- **Data table:** `table w-full text-left border-collapse`, `thead tr border-b border-ink-border`, `tbody divide-y divide-light-outline-variant`, mono `tabular-nums` numeric cells. New primitive.
- **Spec list (`dl`):** `divide-y divide-light-outline-variant border-t border-b border-light-outline-variant` rows of `dt body-md on-surface-variant` / `dd mono-sm tabular-nums` — the "instructions" primitive for lobby rules & YDK specs.
- **Modal / toast / drawer / dropdown:** **absent from export.** Define them by hand in the new language (§7): modal = `card-elevated` + `shadow-ink-lg` inside a `bg-ink/40` backdrop (no daisy `modal-*`); toast = `alert`-style pill with `border-2 border-ink-border shadow-ink-sm`.

**Removed entirely:** `navbar`, `hero`, `menu`, `dropdown`, `drawer`, `join/join-item`, `collapse`, `loading/loading-spinner`, `stat`, `range`, `toggle`, `file-input`, `rounded-box`, and all `bg-base-*` / `text-base-content` / `*-primary|secondary|error|success|warning` semantically-named-by-daisy classes.

---

## 4. The 3D card hover — plain-Tailwind recipe

Confirmed absent in the export. The app's current nearest effects are `hover:scale-105` (`GridDraftView.svelte:203`) and `hover:shadow-lg hover:ring` (`CardList`, `CardCarousel`). We port a _tilt + ink-lift_ that stays on-brand: the card tilts in space, then on hover it lifts and the `shadow-ink-sm` grows to `shadow-ink-lg` — the offset shadow sells depth, the tilt sells dimension.

Tailwind **4.1.13 is installed**, which ships the 3D utilities (`perspective-*`, `transform-3d`, `rotate-x-*`, `rotate-y-*`, `translate-z-*`, `backface-hidden`). So this is genuinely plain Tailwind — no plugin.

### 4a. Static hover (no JS) — recommended default

```html
<!-- wrapper provides the perspective; card consumes it -->
<a
	class="group focus-visible:ring-primary rounded-base block [perspective:1000px] focus-visible:ring-2 focus-visible:outline-none"
	href="/draft?id=..."
>
	<article
		class="bg-surface-lowest border-ink rounded-base p-gutter-sm shadow-ink-sm motion-safe:duration-state-change motion-safe:ease-surface-enter group-hover:shadow-ink-lg border-2 transform-3d group-hover:-translate-y-1 group-hover:[transform:rotateX(6deg)_rotateY(-8deg)] group-focus-visible:-translate-y-1 group-focus-visible:[transform:rotateX(6deg)_rotateY(-8deg)] motion-safe:transition-[transform,box-shadow]"
	>
		<!-- card content -->
	</article>
</a>
```

Notes:

- `[perspective:1000px]` on the wrapper is required — `rotate-y` in an un-perspectived parent looks flat. Keep perspective on the **parent**, transforms on the **child** (else the tilt skews the wrapper too).
- `group-hover:` + `group-focus-visible:` gives the same affordance to keyboard users. The wrapper stays focusable (`focus-visible:ring`), the card follows.
- Because shadows here are the hard `2px 2px 0` / `4px 4px 0`, growing the offset shadow on hover reads as a **physical lift**, not a glow. On-brand.

### 4b. Pointer-tracked tilt (the "real" 3D) — optional

Set CSS vars from pointer position, read them in an arbitrary transform. ~15 lines of JS, no library:

```svelte
<script lang="ts">
  let rx = $state(0), ry = $state(0);
  function track(e: PointerEvent & { currentTarget: HTMLElement }) {
    const r = e.currentTarget.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;   // -0.5..0.5
    const py = (e.clientY - r.top) / r.height - 0.5;
    ry = px * 16; rx = -py * 16;                        // ±8°
  }
  const reset = () => { rx = 0; ry = 0; };
</script>

<article
  onpointermove={track} onpointerleave={reset}
  style="--rx: {rx}deg; --ry: {ry}deg;"
  class="transform-3d bg-surface-lowest border-2 border-ink rounded-base p-gutter-sm shadow-ink-sm
         motion-safe:transition-transform motion-safe:duration-state-change motion-safe:ease-surface-enter
         hover:shadow-ink-lg
         [transform:rotateX(var(--rx))_rotateY(var(--ry))]">
```

### 4c. Accessibility / reduced motion (must-do)

- Wrap **all** motion in `motion-safe:` (Tailwind's `@media (prefers-reduced-motion: no-preference)`). Under `prefers-reduced-motion: reduce` the card keeps colour/border/shadow feedback but does not translate, rotate, or tilt.
- Don't hide information behind hover: the lift is decoration only; the card is a link/button with a real focus ring.
- Pointer-tracked tilt: also skip on coarse pointers (guard `matchMedia('(pointer: fine)')`) and cap the max angle (~10°) to avoid motion-sickness.
- Keep `transform-3d` (preserve-3d) off the card _content_ if text sub-pixel blur on tilt is a concern; tilt the whole card and let the browser rasterise.

This same recipe generalises to the pack grid, deck cards, and cube-directory tiles — one `<HoverCard>` wrapper component with a `tilt` boolean.

---

## 5. Per-screen notes (desktop + mobile)

For each: layout, notable components, what it re-skins in the app. Source files: `<screen>/code.html` + `<screen>_mobile/code.html`.

### 1. `drafttable_landing` — **re-skins `/` (home/landing + create-draft form)**

- **Desktop:** `<header>` (border-b-2 ink) with logo + centered nav + `Join by Code`(secondary) / `Open Room`(primary). Hero section `bg-light-surface-container-low` centered, `display-lg` H1 "Balanced pods. Instant YDK export.", a **format tablist** (Cube / Progression / Battle Pack) driving a big `card-elevated` `grid lg:grid-cols-12`: left `lg:col-span-5` room configurator (status pill, spec pills `3 Packs × 15` / `40 Main / 15 Side` / `60s Pick`, seat stepper, era `<select>`, invite-link row, primary CTA, join-by-code form), right `lg:col-span-7` pack-pick preview (`grid sm:grid-cols-3` of `card-interactive-2`). Then a `3-format` `card-action` row, a "how it works" 3-step list + a YDK-spec `card-elevated` containing a `table`, and a `border-t-2` footer. Screens holds ~25 `border-2 border-ink-border`.
- **Mobile:** collapses to single column; nav → back-less icon header with `Open Room`; format tabs become `grid grid-cols-3`; configurator condensed; a 2-up "Popular Cubes / Cube Creator" tile row and a 3-card mono preview strip.
- **App mapping:** `/` currently `hero bg-base-100` + two `card bg-base-200 shadow-xl` (DraftForm + optional cube preview) — `+page.svelte:20-47`. This screen is the blueprint for the new hero + a single "Create Room" elevated card. The format-tab + configurator idea maps onto the existing `DraftForm` options (draft method select, pool size, players, etc.); the export's cleaner "one card, left=config / right=preview" is the layout to adopt.

### 2. `draft_lobby` — **re-skins the draft waiting room** (`/draft`, "Draft Waiting Room" state)

- **Desktop:** contextual header (back link "Formats" + logo + room-code chip + `Copy Invite Link`(with-icon) + `Leave Pod`(secondary)). Title row with `headline-lg` + "Waiting for Players" status pill + invite strip. `grid lg:grid-cols-12`: left `col-span-7` "Pod Seats" `card-elevated` (nickname input+button, **6-seat roster** `grid sm:grid-cols-2` of seat rows with numbered circles + Ready/Not-Ready pills + dashed "Open Seat / Add Bot"), footer Mark Ready(secondary) / Start Draft(primary). Right `col-span-5` "Draft Rules" `card-action` (draft-method `<select>`, a `dl` spec list, **cube composition bar**, Browse/Edit tiles) + "Pod Activity" log (mono list).
- **Mobile:** title + `4/6` pill, seats as a single column of rows, 2-up Mark Ready / Start Draft, compact rules rows, Browse/Edit tile row.
- **App mapping:** the app's waiting room lives inside `draft/+page.svelte:372-490` (hero + `alert alert-info` invite join + `card bg-base-200` players list + `badge` presence + buttons). Rebuild it as the export's two-column lobby: "Pod Seats" elevated card replaces the players `ul`; the `dl` spec list + composition bar are **new** (app has none). "Add Bot" has no app equivalent — flag as a **new behaviour** (the doc/HTML invent it; backend doesn't support bots).

### 3. `card_selection` — **re-skins in-draft pack picking** (`RochesterDraftView` / `WinstonDraftView` / `GridDraftView` + `CardList`)

- **Desktop:** draft header (back "Lobby", room chip, "Pack 1 of 3 · Pick 4 of 15" mono chip, amber timer chip `00:48`). "Pod Turn Strip" row of mono seat chips + "Pass Left →". `grid lg:grid-cols-12`: left `col-span-8` "Active Pack" `card-elevated` (type filter chips + `grid grid-cols-2 sm:grid-cols-4` of `card-interactive-2`), right `col-span-4` **Card Inspector** `card-elevated` (name, meta, rarity pill, image frame, stats/effect well, `Draft Selected Card` CTA) + "Your Drafted Pool" card (count, 3-up M/S/T counters, recent-picks mono list, Export .YDK). JS manages selection (`-translate-y-0.5` selected), filtering, and pool counts.
- **Mobile:** inspector moves **to the top** (compact: thumb + name + meta + rarity), 2-col pack grid below, "Active Pack (8 Left) / Pool: 18/45" header.
- **App mapping:** this is the closest match to the app's real draft views. `RochesterDraftView`/`WinstonDraftView`/`GridDraftView` each have their own bespoke markup; re-skin them onto the shared "card-elevated workspace + inspector" shell and reuse the `card-interactive-2` recipe for every pickable card. `CardList.svelte` and `CardCarousel.svelte` supply the card visuals here. The "pile selector" (`WinstonPileSelector.svelte`) maps onto a pill/chip row.

### 4. `deck_builder_analytics` — **re-skins the results / finished-deck view** (`/draft` `results` state + `CardList`)

- **Desktop:** header (back "Card Selection", room chip, "Draft Complete" teal pill, `Copy YDK` / `Download .YDK`). Title + legality pill (`40 Main · 4 Extra · 5 Side · Legal`). `grid lg:grid-cols-12`: left `col-span-8` `card-elevated` with **zone tabs** (Main/Extra/Side) + a "Sort by Type" ghost button + `grid sm:grid-cols-4` card grid. Right `col-span-4`: "Deck Ratios" (3-up M/S/T counters + composition bar), "Level Curve" **4-bar mini chart** (`h-20/10/8/8` ink-bordered bars), and a syntax-highlighted **YDK export `<pre>`** (`#created by DraftTable …`, mono, `bg-light-surface-container-low`).
- **Mobile:** ratios summary card, 3-up zone tabs, 2-col deck grid.
- **App mapping:** the app's results block (`draft/+page.svelte:563-597`) is a per-player list of `card bg-base-200` with `CardList`. **Deck zones, ratios, level curve, and the YDK `<pre>` do not exist yet** — the export's Deck Builder & Analytics is effectively a **new screen** (see "missing screens" below). The app does have an `AsyncDraftManager` and per-player `draftedDecks`, plus `RarityDistribution`/`CardChart` components that could supply the analytics.

### 5. `custom_cube_creator` — **re-skins the create-draft form** (`DraftForm.svelte`)

- **Desktop:** header (back "Formats", "360 Cards" chip, `Import CSV / YDK` + `Save & Open Room`). Title + "Max 8 Seats · 15 Cards/Pack" pill. `grid lg:grid-cols-12`: left `col-span-7` `card-elevated` (cube-name input, rarity-source `<select>`, **dashed CSV dropzone**, search + rarity filter chips, **card table** Card/Type/Qty/Rarity), right `col-span-5` "Pack Rarity Slots" `card-elevated` (UR 1 / SR 3 / R 4 / C 7 **steppers**) + "Pool Balance" card with composition bar.
- **Mobile:** condensed name+CSV card, "Pack Rarity Slots" as a 2×2 grid of mono tiles, plain card list.
- **App mapping:** `DraftForm.svelte` is the real app equivalent (file upload, `select select-bordered`, `input input-bordered`, `checkbox checkbox-primary`, `RarityDistribution`, premade-cube modal). The export's **rarity-slot steppers + pool-balance bar + card table** are cleaner primitives than today's number inputs. `RarityDistribution.svelte` is the component to rebuild onto the stepper/chip primitives.

### 6. `sign_in_create_account` — **re-skins login/auth** (`LoginPrompt.svelte` + better-auth flow)

- **Desktop:** minimal header (back "Back to Formats" + logo + "Popular Cubes"). Centered `card-elevated max-w-md` with a **2-up Sign In / Create Account tablist**, two tabpanels (email/handle, password with eye toggle, forgot link, primary submit), a "or continue with" `h-px` divider, and 2-up **Discord / Google** secondary buttons.
- **Mobile:** logo header, single auth card with the same tablist.
- **App mapping:** app has `LoginPrompt.svelte` and better-auth wiring (`auth-client.ts`, `LoginPrompt`). Re-skin onto the tabbed auth card. **Note:** the export shows Discord/Google OAuth buttons; the app's `better-auth` config must be checked for those providers — don't render buttons that 404.

### 7. `popular_cubes` — **NEW SCREEN (does not exist in the app)**

- **Desktop:** header (back, "48 Curated Cubes" chip, `Create Custom Cube` + `Open Room`). Title + "Updated Daily" pill. Filter bar `card-elevated`: era **pill chips** (All/Edison/Goat/Modern/Battle Pack/Anime), search input, sort `<select>`. A `grid md:grid-cols-2 lg:grid-cols-3` of **6 cube directory cards** (`card-action`, each: era mono label, title, "890 pods" chip, blurb, M/S/T + rarity chips, footer "by author" + `Draft Cube`).
- **Mobile:** search + chip row, one **featured** cube card, then a mono list of community cubes.
- **App:** no route. Requires a cubes directory list endpoint + a new `/cubes` (or `/popular-cubes`) route and data model (author, pod count, era). Flag as **new feature**, not a re-skin.

### 8. `my_cubes_draft_history` — **NEW SCREEN (does not exist in the app)**

- **Desktop:** header (back, handle chip, Popular Cubes + Create Custom Cube). Title + stat pills (`3 Custom Cubes`, `14 Drafts`, `62% Pod Win Rate`). `grid lg:grid-cols-12`: left `col-span-5` "My Custom Cubes" (3 saved-cube cards with Open Room / Edit); right `col-span-7` "Previous Draft Results" `card-elevated divide-y` list (room chip, title, placement pill `1st · 3–0`, meta line `Dec 8 · 6 Seats · Rochester · 40 Main / 4 Extra / 5 Side`, `View Deck & YDK`).
- **Mobile:** 3-up stat tiles, **My Cubes / Draft History tablist**, cube cards then history cards.
- **App:** no route. Requires persisting user cubes + draft history (app has drafts in D1 already; needs a "my cubes" table and a history view). **New feature.** Also note the export's `/deck-builder` link target — a deck-builder route the app doesn't have (superset of §4).

### 9. _(There is no 9th screen.)_ The **async draft** screen has no dedicated export page — it would reuse `card_selection` (pack picking) + `deck_builder_analytics` (finished deck). The app's `/async-draft` (`async-draft/+page.svelte` + `asyncDraftManager.ts`) should be re-skinned from those two, not from a bespoke export.

**Missing-screen summary:** `popular_cubes`, `my_cubes_draft_history`, and the standalone **deck builder** (`deck_builder_analytics`) are **not in the app**. `custom_cube_creator` maps to the existing `DraftForm`; `draft_lobby` to the waiting room; `card_selection` to the three draft views; `sign_in_create_account` to `LoginPrompt`.

---

## 6. Responsive strategy

The export ships **two hand-maintained files per screen**, but they are _not_ independent designs — they are the same design at two sizes. Evidence: the desktop files already use `md:`/`lg:`/`sm:` variants (`md:text-display-lg`, `lg:grid-cols-12`, `sm:grid-cols-3`, `md:grid-cols-3`), and the mobile files are the same component list with the `lg:` split removed and paddings tightened. The mobile header is the desktop header minus nav + a back arrow; the mobile inspector just reorders to the top.

**Recommendation: one Svelte component per screen, mobile-first utilities, no separate mobile tree.**

Breakpoints:

- **base (<768px):** mobile layout — single column, `px-gutter-md py-gutter-md`, header = back-arrow + logo + one primary action, hero uses `text-display-lg-mobile`, the workspace stacks (inspector/preview _above_ the grid), card grids `grid-cols-2`, seats `grid-cols-1`, no always-on sidebar.
- **`md:` (≥768):** tablet/2-up — `sm:grid-cols-2` seat rows, `sm:grid-cols-3` pack rows, `md:grid-cols-3` directory, desktop header nav appears (`hidden md:flex`).
- **`lg:` (≥1024):** the 12-column split (`grid lg:grid-cols-12` + `col-span-7/5` or `8/4`), sidebar asides pinned next to the grid, `max-w-site mx-auto px-page-margin`.

Reconciliation rules:

- Treat the **desktop HTML as canonical markup**; fold the mobile-only differences into base classes / `md:` overrides (the desktop file itself already does `md:text-display-lg` where mobile shows `display-lg-mobile`; keep that exact dual-token idiom).
- The one genuine structural divergence is **order**, not classes: on mobile the card inspector/preview sits _above_ the pack grid, and on desktop it's the right column. Solve with the layout, not duplicate markup — either `order-*` on the two children of a `flex lg:grid` container, or `grid-areas`. Don't fork the component.
- Keep the export's `max-w-[1200px]` as `max-w-site` (`--container-site`) and `px-page-margin`.
- Test the three widths against the eight screens; the riskiest are `card_selection` (inspector reorder) and `deck_builder_analytics` (chart heights at `h-32`).

---

## 7. Migration approach + risks

### Order (do it in this sequence)

1. **Freeze a baseline.** Screenshot every app screen (home, waiting room, 3 draft views, results, async, create-draft, login) at mobile/tablet/desktop. This is the only way to catch visual regressions across a daisyUI removal.
2. **Land tokens + fonts, additively, daisyUI still on.** Add the `@theme` / `:root` / `[data-theme]` block from §1 to `app.css` _alongside_ `@plugin 'daisyui'`. Add fonts. Nothing visually changes yet — this de-risks the biggest block.
3. **Remove daisyUI.** Delete `@plugin 'daisyui' {…}`; delete `.tippy-box[data-theme~='daisy']` (retarget to the new tokens, rename theme `daisy`→`ink`). Fix `ThemeChanger` to set `data-theme="dark"|"light"` (stop `.dark`, stop `fantasy`/`dracula`). Re-point `setContentColors()` off `--color-base-content`/`--color-neutral-content`. **This is the highest-risk step — everything looks broken until step 4.**
4. **Build the primitive layer.** One small set of Svelte components from §3: `Button` (primary/secondary/icon/with-icon), `Card` (elevated/action/interactive), `Badge` (numeric/status/dot), `Chip` (pill/rect), `Input`/`Select`/`Checkbox`/`Toggle`, `Tabs`, `Modal`, `Divider`, `Table`, `SpecList`, `Bar`, `Toast`, and `HoverCard` (§4). Prefer plain-Tailwind class strings + `{#snippet}`/props over `@apply`; the app already leans Tailwind utilities.
5. **Re-skin screen-by-screen**, easiest → hardest: `sign_in_create_account` → `custom_cube_creator` (DraftForm) → `draft_lobby` (waiting room) → `drafttable_landing` (home) → `card_selection` (the 3 draft views + CardList/CardCarousel) → `deck_builder_analytics` (results) → `async-draft`. One route per PR with before/after screenshots.
6. **New screens last** (separate effort): `popular_cubes`, `my_cubes_draft_history`, standalone deck builder — these need data/model work, not just styling.
7. **Delete leftovers:** `Icon`-vs-Material cleanup, unused `setContentColor` paths, any `btn`/`card` leftovers (grep the daisy class list at the end).

### Risks + what to verify

| Risk                                         | Why                                                                                                                                                                                                                                                                                                                                              | Verify                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Visual regressions across ~20 components** | daisyUI removal touches every screen at once                                                                                                                                                                                                                                                                                                     | Baseline screenshots (step 1) diffed after step 5 per route                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **daisyUI behaviours to reimplement**        | `modal` (×18 uses incl. `modal-open/box/action/backdrop`), `dropdown`/`menu` (×5, the account nav + mobile menu via `<details>`), `toast` (×2), `join`/`join-item` (×13, invite-link copy input+button), `tabs`/`tab`, `alert` (all variants), `badge`, `checkbox`, `toggle`, `select`, `loading`, `collapse`, `tooltip` (tippy, themed `daisy`) | Each reimplemented primitive has a keyboard + screen-reader pass; modal focus-trap + `Esc` + backdrop-click; dropdown closes on blur/`Esc`                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Theme / dark-mode wiring**                 | `data-theme` + `.dark` + `localStorage.storedUseDark` + daisy theme names all interact; today's read happens in `onMount` (flash)                                                                                                                                                                                                                | Dark user reloads → no light flash (inline pre-paint script); toggle persists; charts recolored; `prefers-color-scheme` still honoured on first visit                                                                                                                                                                                                                                                                                                                                                                                         |
| **Font loading**                             | Fraunces/Commissioner/Azeret Mono are new; Google Fonts CDN adds latency + a render-blocking request                                                                                                                                                                                                                                             | Self-host on Cloudflare (subset weights: Fraunces 600/700, Commissioner 400/500/600, Azeret 500), `font-display:swap`, preload the display face; verify FOUT acceptable + `tabular-nums` renders (Azeret Mono)                                                                                                                                                                                                                                                                                                                                |
| **Icon strategy**                            | export uses the ~300KB Material Symbols font; app has inline SVG `Icon.svelte`                                                                                                                                                                                                                                                                   | Keep `Icon.svelte`; **extend `icons.ts`** with the missing Feather glyphs: `arrow-left`, `eye`, `eye-off`, `plus`, `minus`, `plus-circle`, `upload`, `sliders`, `compass`, `link`, `bar-chart`/`sort`, `layers`, `file-text`, `play`. Map: `arrow_back→arrow-left`, `content_copy→clipboard`, `download→download`, `add_circle→plus-circle`, `tune→sliders`, `explore→compass`, `timer→clock`, `play_arrow→play`, `check_circle→check-circle`, `group_add→users`, `description→file-text`, `sort→bar-chart`. Do **not** ship the icon webfont |
| **Test hooks must survive**                  | `data-testid` is the e2e contract (`e2e/multiplayer.spec.ts`, `demo.test.ts`)                                                                                                                                                                                                                                                                    | Grep-verify after each screen: `wire-state`, `turn-banner`, `presence-count`, `draft-ready`, `reconnecting`, `spectating`, `start-draft`, `start-anyway`, `start-anyway-confirm`, `results`, `result-deck-{index}`, `grid-row/col/confirm/cancel`, `card-confirm`, `winston-accept/decline` all still present. `data-testid` must be on the restyled nodes, not moved into a wrapper that changes query semantics                                                                                                                             |
| **Bundle / CSS growth**                      | new @theme adds tokens; self-hosted fonts add a few files; primitives add markup                                                                                                                                                                                                                                                                 | `vite build` size before/after; ensure no daisyUI CSS ships; fonts subsetted; Lighthouse not regressed                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Wrong provider buttons**                   | auth screen shows Discord/Google; better-auth may not have them                                                                                                                                                                                                                                                                                  | Confirm `auth-client.ts` providers before rendering; hide if unsupported                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Invented features**                        | export shows "Add Bot", pod counts, win-rate, cube directory — backend doesn't have these                                                                                                                                                                                                                                                        | Treat as **new features**, not re-skins; don't fake data                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **`rounded` scale collision**                | export's bare `rounded`=8px is not in Tailwind v4's default radius scale AND collides with v4's `rounded-sm=4px`                                                                                                                                                                                                                                 | Use `--radius-base` + `@utility rounded-base`; mechanical find/replace `rounded"`→`rounded-base` / `rounded-md`→ (12px) etc. Audit each `rounded-*` after                                                                                                                                                                                                                                                                                                                                                                                     |
| **`tabular-nums` everywhere**                | mono numeric alignment is core to the style (mono counts, timers, YDK)                                                                                                                                                                                                                                                                           | Azerbaijani: verify string mono figures align; keep `tabular-nums` on every count timer/pill                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

### Open questions worth confirming before build

1. **Scope of the redesign:** the export implies new _product_ surfaces (cube directory, draft history, deck builder, bots, OAuth). Is this "re-skin only" (8 → 6 existing screens) or "re-skin + build the 3 missing screens"? That roughly doubles the work.
2. **Fonts:** self-host (recommended) vs Google CDN?
3. **Dark mode:** keep the toggle (brand now defines a full dark scheme, so yes) — and do we recolor the Chart.js palette to match parchment/terracotta?
4. Keep `Icon.svelte` (recommended) vs adopt Material Symbols?

---

_Written to `/tmp/opencode/redesign-designer-spec.md`. No repo files modified. Class strings quoted verbatim from the export._
