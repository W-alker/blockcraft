---
name: BlockCraft
description: Swiss Type Foundry Specimen visual system for the BlockCraft documentation portal and interactive Playground.
colors:
  registration-cobalt: "#2b4bff"
  registration-cobalt-deep: "#1d3ae0"
  registration-cobalt-dark: "#7c93ff"
  registration-cobalt-fill-dark: "#3552ff"
  mineral-paper: "#f7f6f2"
  mineral-paper-elevated: "#fcfbf8"
  mineral-paper-recessed: "#efece5"
  carbon-ink: "#14171a"
  carbon-ink-secondary: "#3f464d"
  carbon-ink-muted: "#5c646d"
  hairline-rule: "#d4d2ca"
  obsidian-paper: "#111316"
  obsidian-paper-elevated: "#171a1f"
  obsidian-paper-recessed: "#0c0e11"
  obsidian-code-slab: "#171b22"
  obsidian-code-border: "#323946"
  archival-chalk: "#efece6"
  archival-chalk-secondary: "#b6bcc4"
  archival-chalk-muted: "#8e96a0"
  obsidian-rule: "#282d35"
  diff-delete-ink: "#991b1b"
  diff-add-ink: "#115e59"
typography:
  display:
    fontFamily: "Archivo, PingFang SC, Hiragino Sans GB, Microsoft YaHei, sans-serif"
    fontSize: "4.25rem"
    fontWeight: 800
    lineHeight: 1.08
    letterSpacing: "-0.03em"
  headline:
    fontFamily: "Archivo, PingFang SC, Hiragino Sans GB, Microsoft YaHei, sans-serif"
    fontSize: "2.375rem"
    fontWeight: 800
    lineHeight: 1.12
    letterSpacing: "-0.025em"
  title:
    fontFamily: "Archivo, PingFang SC, Hiragino Sans GB, Microsoft YaHei, sans-serif"
    fontSize: "1.1875rem"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "-0.015em"
  body:
    fontFamily: "Archivo, -apple-system, BlinkMacSystemFont, PingFang SC, Hiragino Sans GB, Microsoft YaHei, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.75
    letterSpacing: "0em"
  label:
    fontFamily: "Fragment Mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
    fontSize: "0.6875rem"
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: "0.08em"
rounded:
  none: "0px"
  sharp: "2px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "28px"
  xl: "56px"
components:
  button-primary:
    backgroundColor: "{colors.registration-cobalt}"
    textColor: "#ffffff"
    typography: "{typography.title}"
    rounded: "{rounded.none}"
    padding: "0 22px"
    height: "44px"
  button-primary-hover:
    backgroundColor: "{colors.registration-cobalt-deep}"
    textColor: "#ffffff"
    rounded: "{rounded.none}"
  button-outline:
    backgroundColor: "transparent"
    textColor: "{colors.carbon-ink}"
    rounded: "{rounded.none}"
    padding: "0 22px"
    height: "44px"
  button-outline-hover:
    backgroundColor: "{colors.carbon-ink}"
    textColor: "{colors.mineral-paper}"
    rounded: "{rounded.none}"
  specimen-tab:
    backgroundColor: "transparent"
    textColor: "{colors.carbon-ink-secondary}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "5px 10px"
  specimen-tab-active:
    backgroundColor: "{colors.carbon-ink}"
    textColor: "{colors.mineral-paper}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "5px 10px"
  code-slab:
    backgroundColor: "{colors.carbon-ink}"
    textColor: "#ecebe6"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "16px 18px"
---

# Design System: BlockCraft

## Overview

**Creative North Star: "The Swiss Type Foundry Specimen"**

BlockCraft treats developer documentation and rich-text tooling with the discipline of a Swiss type foundry technical specimen sheet. Rather than decorating features inside soft SaaS cards or glowing dark panels, the system lets architectural hairlines, stark black-and-paper contrast, and one electric registration cobalt carry hierarchy, precision, and craft across both reading and interactive editing surfaces.

The visual system spans three sibling modes without splitting identity: the documentation portal homepage commits fully to asymmetric specimen tables and ruled ledgers, inner documentation guides let the specimen frame surround a calm 70ch reading column, and the interactive Playground applies the same uncoated mineral desk, crisp manuscript paper, and sharp rectangular controls to high-frequency editing work.

We explicitly reject generic stock VitePress card grids, decorative gradient text, blurred neon glass, and system-font-only display headlines.

**Key Characteristics:**
- Uncoated warm mineral paper (`#f7f6f2`) paired with carbon ink (`#14171a`) in light mode, inverted faithfully to obsidian proof stock (`#111316`) and archival chalk (`#efece6`) in dark mode.
- Structural hierarchy built with `2px` primary ledger rules and `1px` column hairlines instead of floating shadow cards.
- Self-hosted `Archivo` variable grotesque display typography paired with `Fragment Mono` tabular specification metadata and native CJK sans clarity.
- Single surgical accent: Registration Cobalt (`#2b4bff` light / `#7c93ff` dark) reserved for primary actions, live focus indicators, and key domain emphasis.

## Colors

A monochrome print-inspired neutral foundation with one surgical cobalt registration accent, tuned independently for WCAG AA+ readability in both light and dark modes.

### Primary
- **Registration Cobalt** (`#2b4bff` light, `#1d3ae0` hover; `#7c93ff` dark text/links, `#3552ff` dark button fill): Primary CTA fills, active navigation indicators, live caret/selection highlights, and focal emphasis words in display statements.

### Neutral
- **Mineral Paper** (`#f7f6f2` light / `#111316` Obsidian Paper dark): Primary page canvas and top masthead surface.
- **Elevated Paper** (`#fcfbf8` light / `#171a1f` dark): Manuscript editor canvas, interactive specimen boxes, active hover rows, and search inputs.
- **Recessed Mineral** (`#efece5` light / `#0c0e11` dark): Studio workbench backdrop behind the Playground manuscript sheet, inline code tints, and subtle tonal separation.
- **Carbon Ink** (`#14171a` light / `#efece6` Archival Chalk dark): Primary headings, `2px` architectural ledger bars, active tabs, and high-contrast outlines.
- **Secondary Ink** (`#3f464d` light / `#b6bcc4` dark): Long-form body prose, architecture descriptions, and table cells.
- **Muted Metadata** (`#5c646d` light / `#8e96a0` dark): Uppercase monospace specimen captions, table headers, and colophon metadata (all ≥ 5.5:1 contrast).
- **Hairline Rule** (`#d4d2ca` light / `#282d35` dark): `1px` column dividers, specification ledger rows, and inactive button strokes.
- **Code Slab** (`#14171a` light / `#171b22` with `#323946` border dark): High-contrast code containers that stay visibly distinct from the dark obsidian page ground.

### Named Rules
**The One Cobalt Voice Rule.** Registration Cobalt stays under 10% of any viewport. When every badge or heading turns cobalt, the ink loses its registration authority.
**The Dark Slab Separation Rule.** In dark mode, code blocks and manuscript sheets must lift to `#171b22` or `#171a1f` with a crisp `1px` hairline border rather than sinking into `#0a0c0f` black voids.

## Typography

**Display Font:** Self-hosted `Archivo` (variable weight `400..800`) with `'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif` CJK fallback.
**Body Font:** `Archivo` paired with native CJK sans fallbacks for long-form bilingual reading clarity.
**Label/Mono Font:** Self-hosted `Fragment Mono` (`400`) with `ui-monospace` fallback for tabular metrics, code slabs, and architectural tags.

**Character:** Tight-tracked grotesque weight steps provide unmistakable editorial authority for Latin and CJK display headlines, while crisp tabular monospace anchors engineering facts, package paths, and live Inspector telemetry.

### Hierarchy
- **Display** (`800`, `clamp(36px, 4.45vw, 68px)` ZH / `clamp(36px, 4.2vw, 64px)` EN, `1.04–1.08`, `-0.03em`): Portal opening statements only; balanced cleanly into 2–3 lines with zero orphaned single characters.
- **Headline** (`800`, `clamp(26px, 3vw, 38px)`, `1.12`, `-0.025em`): Major section openers anchored above `2px` architectural rules and doc page `h1` titles.
- **Title** (`700`, `18–19px`, `1.3`, `-0.015em`): Stack layer names, exit strip titles, and Playground studio section titles.
- **Body** (`400`, `15–16.5px`, `1.65–1.78`): Documentation prose and explanations, capped at `70ch` measure for comfortable long-form reading.
- **Label / Mono** (`400`, `11–12px`, `1.4`, `0.08em`, uppercase + `tabular-nums`): Architecture ledger values, specimen footers, table headers, and Playground tree/status telemetry.

### Named Rules
**The Self-Hosted Display Rule.** Both documentation and Playground serve local WOFF2 `Archivo` and `Fragment Mono` files so display craft never degrades to generic platform sans offline.
**The No-Eyebrow Rule.** Never place decorative uppercase kickers above headings; let headings lead directly and place tabular metadata in adjacent or footer rails.

## Layout

Portal pages anchor on a `1360px` max-width `.bc-sheet` grid with `clamp(20px, 4vw, 56px)` horizontal margin rails. On non-sidebar pages, the `64px` top masthead locks flush to the exact same `1360px` horizontal rails so logo, hero headline, and specimen edges align on one vertical axis.

Structure relies on asymmetric proportions rather than uniform grids: a `7:5` opening hero band, a `1.38fr : 1fr : 1.08fr` three-column specimen table closed by a unified `1px` footer rail above a `2px` architectural divider, four full-width ruled architectural strata, and a `4.4fr : 7.6fr` standalone subpackages matrix. Below `1120px`, multi-column specimen tables stack cleanly with `min-width: 0` guards; below `768px`, multi-column matrices convert to labeled vertical ledger items with `0px` horizontal overflow.

In the Playground (`Operate` mode), a `48px` studio masthead anchored by a crisp bottom ledger rule frames a recessed mineral desk holding one crisp manuscript paper canvas (`max-width: 880px`) alongside a resizable hairline-divided right Inspector (`300px–560px`) and a `30px` tabular bottom status bar.

## Elevation & Depth

This system is **flat and hairline-ruled by default**, conveying hierarchy through line weight (`2px` primary architectural bars vs `1px` column hairlines) and subtle paper-stock tonal shifts (`#efece5` recessed desk → `#f7f6f2` sheet → `#fcfbf8` manuscript surface) rather than blurred drop shadows.

### Named Rules
**The Zero Ghost Card Rule.** Never combine a `1px` border with a wide diffuse drop shadow on static cards. Depth belongs to crisp tonal surface steps and line weight; only ephemeral overlays (dropdowns, popovers) may cast a tight directional shadow (`0 10px 28px rgba(20, 23, 26, 0.12)`).

## Shapes

Sharp architectural geometry (`0px` radius on docs portal buttons, tabs, tables, code slabs, callouts, and search inputs; `0px–2px` machined precision corners on dense Playground toolbar controls and inspector tabs). Pill radii (`999px`) are banned on cards and banners and reserved strictly for tiny semantic status indicators where needed.

## Components

### Buttons
- **Shape:** Zero-radius crisp rectangle (`0px` on docs portal; `2px` compact controls in Playground).
- **Primary:** Solid Registration Cobalt (`#2b4bff` light / `#3552ff` dark) with `#ffffff` `Archivo` `700` label, `44px` height on portal (`30px` in Playground toolbar), `0 22px` horizontal padding.
- **Outline / Secondary:** Transparent fill with `1.5px solid` Carbon Ink border (`#14171a` light / `#efece6` dark); inverts cleanly to solid ink on hover (`140ms ease`).
- **Focus:** `2px solid` Registration Cobalt outline with `2px` offset on `:focus-visible`.

### Specimen Tabs
- **Style:** `0px` radius `1px` hairline-bordered `Fragment Mono` buttons (`5px 10px` padding).
- **State:** Active tab inverts solidly to Carbon Ink background with Paper text (`#14171a` / `#f7f6f2` light; `#efece6` / `#111316` dark). Switching triggers a `180ms cubic-bezier(0.16, 1, 0.3, 1)` settle (`opacity 0.72 → 1`, `translateY 3px → 0`).

### Architecture Ledger & Specification Tables
- **Style:** Zero card container; anchored by a `2px` top strong rule and `1px` row hairlines (`#d4d2ca` / `#282d35`), uppercase `Fragment Mono` headers, and right-aligned `tabular-nums` values.
- **Mobile:** Stacks into labeled vertical ledger entries via `data-label` below `768px`.

### Code Slabs
- **Style:** Sharp `0px` radius matte dark slab (`#14171a` light, `#171b22` with `#323946` border dark), `Fragment Mono` `11.5–12px`, `1.66` line-height, paired with a synchronized `1px` closing metadata rail below.

### Navigation Masthead
- **Style:** Opaque `Mineral Paper` / `Obsidian Paper` surface anchored across 100% viewport width by a continuous `2px` `::after` architectural rule (`z-index: 40`), carrying the geometric `0px`-radius `BC` block mark and `Archivo 800` uppercase `BLOCKCRAFT` wordmark.

## Do's and Don'ts

### Do:
- **Do** separate major sections with full-width `2px` Carbon Ink / Archival Chalk rules and `1px` column hairlines.
- **Do** align masthead horizontal margins flush with the `1360px` main grid on full-width portal views.
- **Do** keep dark-mode code blocks and editor sheets tonally elevated (`#171a1f`–`#171b22`) with `1px` borders so they never merge into `#111316`.
- **Do** format tabular specs, block counts, and telemetry with `Fragment Mono` and `font-variant-numeric: tabular-nums`.
- **Do** theme native browser surfaces (`::selection`, `:focus-visible`, `color-scheme`, scrollbars) to match both Light and Dark tokens.

### Don't:
- **Don't** fall back to equal-sized gray card grids (`VPFeature` boxes) for landing-page storytelling.
- **Don't** use gradient text, glowing neon borders, or soft `12–16px` rounded SaaS cards on this visual world.
- **Don't** add small uppercase eyebrow/kicker labels above headings.
- **Don't** render raw unlocalized template footers beneath custom colophons or leave English strings hardcoded on `/zh/` routes.
- **Don't** use Unicode emoji as UI icons; use hairline `1.5px`-stroke SVGs or BlockCraft iconfont glyphs.
