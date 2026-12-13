---
name: 'DraftTable — Warm Parchment & Terracotta'
description: 'Tactile tabletop editorial design system for a Yu-Gi-Oh! card drafting room and deck-building application.'
---

## Overview

DraftTable pairs the tactile warmth of a tabletop card mat with crisp, competitive utility. Built for duelists opening Cube, Progression, and Battle Pack rooms with friends, the interface trades dark-mode neon clichés for warm parchment surfaces, terracotta action states, and crisp ink borders that evoke sleeved cards on a wooden table.

## Colors

The palette anchors on a warm parchment surface (`#FCF9F4`), deep terracotta primary (`#932C15` / `#B4432A`), and warm amber secondary (`#8C5000` / `#D98218`) that complements the gold-and-indigo brand mark.

- **Primary:** Drives room creation, active format tabs, and key calls to action.
- **Secondary:** Highlights pack rarity, seat badges, and format tags.
- **Tertiary:** Marks YDK export, banlist presets, and secondary utility links.

```yaml
colors:
  accent: '#D98218'
  ink-border: '#1C1C19'
  light:
    primary: '#932C15'
    on-primary: '#FFFFFF'
    primary-container: '#B4432A'
    on-primary-container: '#FFE2DC'
    secondary: '#8C5000'
    on-secondary: '#FFFFFF'
    secondary-container: '#FFA038'
    on-secondary-container: '#6B3C00'
    tertiary: '#00586E'
    on-tertiary: '#FFFFFF'
    tertiary-container: '#00728E'
    on-tertiary-container: '#CAEFFF'
    error: '#BA1A1A'
    on-error: '#FFFFFF'
    error-container: '#FFDAD6'
    on-error-container: '#93000A'
    background: '#FCF9F4'
    on-background: '#1C1C19'
    surface: '#FCF9F4'
    surface-dim: '#DCDAD5'
    surface-bright: '#FCF9F4'
    surface-container-lowest: '#FFFFFF'
    surface-container-low: '#F6F3EE'
    surface-container: '#F0EDE9'
    surface-container-high: '#EBE8E3'
    surface-container-highest: '#E5E2DD'
    on-surface: '#1C1C19'
    surface-variant: '#FCDBD4'
    on-surface-variant: '#58423D'
    outline: '#8B716B'
    outline-variant: '#DFC0B9'
    inverse-surface: '#31302D'
    inverse-on-surface: '#F3F0EB'
    inverse-primary: '#FFB4A3'
  dark:
    primary: '#FFB4A3'
    on-primary: '#630F00'
    primary-container: '#B4432A'
    on-primary-container: '#FFE2DC'
    secondary: '#FFB873'
    on-secondary: '#4A2800'
    secondary-container: '#D27C10'
    on-secondary-container: '#321900'
    tertiary: '#80D1F1'
    on-tertiary: '#003544'
    tertiary-container: '#00728E'
    on-tertiary-container: '#CAEFFF'
    error: '#FFB4AB'
    on-error: '#690005'
    error-container: '#93000A'
    on-error-container: '#FFDAD6'
    background: '#131411'
    on-background: '#E5E2DD'
    surface: '#131411'
    surface-dim: '#131411'
    surface-bright: '#393936'
    surface-container-lowest: '#0E0E0C'
    surface-container-low: '#1C1C19'
    surface-container: '#20201D'
    surface-container-high: '#2A2A27'
    surface-container-highest: '#353532'
    on-surface: '#E5E2DD'
    surface-variant: '#58423D'
    on-surface-variant: '#DFC0B9'
    outline: '#A68A84'
    outline-variant: '#58423D'
    inverse-surface: '#E5E2DD'
    inverse-on-surface: '#31302D'
    inverse-primary: '#A73921'
```

## Typography

**Fraunces** brings editorial weight to display and section headlines, **Commissioner** keeps rules, pack specs, and navigation crisp at small sizes, and **Azeret Mono** formats room codes, pack counts, and YDK export strings with tabular clarity.

```yaml
typography:
  display-lg:
    fontFamily: 'Fraunces'
    fontSize: 52px
    fontWeight: 700
    lineHeight: 58px
    letterSpacing: -1px
  display-lg-mobile:
    fontFamily: 'Fraunces'
    fontSize: 32px
    fontWeight: 700
    lineHeight: 38px
    letterSpacing: -0.5px
  headline-lg:
    fontFamily: 'Fraunces'
    fontSize: 36px
    fontWeight: 700
    lineHeight: 42px
    letterSpacing: -0.5px
  headline-lg-mobile:
    fontFamily: 'Fraunces'
    fontSize: 28px
    fontWeight: 700
    lineHeight: 34px
    letterSpacing: -0.25px
  headline-md:
    fontFamily: 'Fraunces'
    fontSize: 24px
    fontWeight: 600
    lineHeight: 30px
    letterSpacing: -0.2px
  title-lg:
    fontFamily: 'Commissioner'
    fontSize: 20px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: 0px
  title-md:
    fontFamily: 'Commissioner'
    fontSize: 16px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: 0px
  body-lg:
    fontFamily: 'Commissioner'
    fontSize: 16px
    fontWeight: 400
    lineHeight: 24px
    letterSpacing: 0px
  body-md:
    fontFamily: 'Commissioner'
    fontSize: 14px
    fontWeight: 400
    lineHeight: 21px
    letterSpacing: 0px
  label-lg:
    fontFamily: 'Commissioner'
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0.1px
  label-sm:
    fontFamily: 'Commissioner'
    fontSize: 12px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.3px
  mono-md:
    fontFamily: 'Azeret Mono'
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: 0px
  mono-sm:
    fontFamily: 'Azeret Mono'
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.2px
```

## Layout & Spacing

A fixed-max-width 12-column grid (`1200px` max) with a tight utility rhythm. Sections are separated by crisp horizontal ink dividers and compact vertical padding, while inside components a strict 4px/8px step keeps buttons, room controls, and spec rows aligned.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 16px
  gutter-lg: 24px
  gutter-xl: 32px
  section: 48px
  page-margin: 24px
```

## Elevation & Depth

Tactile Card-Edge layering: key interactive cards, the room configurator, and primary buttons use a `2px` ink border (`ink-border`) with a crisp flat offset shadow (`4px 4px 0 #1C1C19`, or `2px 2px 0 #1C1C19` on buttons). Supporting panels sit on tonal surface steps (`surface-container-low` → `surface-container`) with `1px` `outline-variant` borders and zero blur.

## Shapes

Crisp `12px` card radius (`md`) for containers and preview panels, `8px` (`DEFAULT`) for buttons and inputs, and full-pill (`full`) for format tags and seat badges.

```yaml
rounded:
  sm: 4px
  DEFAULT: 8px
  md: 12px
  lg: 16px
  full: 9999px
```

## Motion & Micro-interaction

Mechanical, snappy feedback: buttons and format tabs depress slightly on hover/active (`100ms`), while format rule panels swap cleanly without bouncy overshoot. Honor `prefers-reduced-motion`.

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 200ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Tone of voice:** Crisp, competitive, and tabletop-authentic ("Balanced pods. Instant YDK export."). Avoid generic SaaS buzzwords ("Reimagine", "Seamlessly", "Elevate").
- **Capitalisation:** Sentence case for headings and body; title case for Yu-Gi-Oh! format names (Cube Draft, Progression, Battle Pack).
- **Terminology:** Use "pod" or "room" for the table, "pack" for booster/cube packs, "Main Deck / Extra Deck / Side Deck" for deck zones, and "YDK" for deck export.
- **Button labels:** Verb-first outcomes (`Open Cube Room`, `Copy Invite Link`, `Join by Code`).

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
- **Tabs** → `@components/tabs.html` — `tabs-horizontal`, `tabs-with-icon`
