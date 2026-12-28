# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary users are frontend architects, collaborative document platform engineers, and AI-application developers building rich-text, knowledge-base, template-editor, or streaming-report experiences.

- **Core editor adopters**: Teams using modern Angular (20–22, Zoneless) and Yjs CRDT who need a production-grade, extensible block editor with reliable CJK IME editing, real-time pagination, and virtualized large-document performance.
- **Standalone & AI adopters**: Developers across React, Vue, vanilla DOM, or Node.js who adopt BlockCraft's zero-framework subpaths (`adapters`, `snapshot-viewer`, `markdown-stream`) and AI-assisted editing/review tooling (`@ccc/blockcraft-agent` + bundled AI skills).

## Product Purpose

BlockCraft exists to provide a controllable, extensible, production-grade block-based collaborative rich-text editing framework without surrendering editing predictability to browser `contenteditable` quirks or heavy framework lock-in.

Success on the public open-source surfaces means:
- On the documentation portal (`apps/docs`): developers grasp BlockCraft's architecture, differentiation, and adoption paths within seconds, trust its engineering rigor, and move directly to quickstart, standalone subpaths, or live playground exploration.
- On the interactive Playground (`apps/playground`): developers can edit immediately, inspect live Block tree / JSON / Markdown / Selection / Y.Text↔Blot state, test pagination and streaming Markdown, and feel native studio-level responsiveness.

## Positioning

A modern block-level collaborative rich-text engine built natively for **Angular 20–22 Zoneless (162/162 OnPush, zero `zone.js`) + Yjs CRDT**, combining:
- A deterministic self-built **ScrollBlot / InlineRuntime + CJK `CompositionSession`** text engine (no passive `contenteditable` drift),
- **35+ built-in blocks** including merged-cell tables, Shiki code blocks, KaTeX math, Mermaid diagrams, 111 geometric shapes, floating/wrapped objects, real-time pagination, and large-document virtualization,
- **Zero-framework standalone subpaths** (`adapters`, `snapshot-viewer`, `markdown-stream`) usable without Angular or Yjs,
- **AI-native capabilities**: schema-validated agent edits with Revision Diff review (`@ccc/blockcraft-agent`) plus L0/L1/L2 AI skills distributed with the package.

## Operating Context

- Developers evaluate BlockCraft across bright office monitors and dim late-night coding setups, frequently toggling between English and Simplified Chinese documentation, copying setup snippets, and switching side-by-side between docs and the interactive Playground.
- Monorepo surfaces sharing this product truth:
  - `apps/docs`: Bilingual (EN + 简体中文) VitePress documentation portal and primary open-source entry point.
  - `apps/playground`: Interactive open-source Playground (`/`) and preserved engineering debug workbench (`/debug`).

## Capabilities and Constraints

- **Shared scope**: `PRODUCT.md` and the upcoming `DESIGN.md` govern both `apps/docs` and `apps/playground` as one cohesive open-source brand family.
- **Hard product invariants**:
  - Preserve the product name **BlockCraft**.
  - Maintain full **bilingual parity** (English `/` and Simplified Chinese `/zh/`) across documentation surfaces.
  - Maintain full **light and dark theme parity** across both docs and Playground.
  - Keep `apps/docs` buildable using only public npm dependencies (`pnpm build:docs` clean, zero dead links).
  - Keep `apps/playground` Angular 20–22 Zoneless (`ChangeDetectionStrategy.OnPush`, no `NgZone`/`zone.js`, `host: {}`, zero console errors on `/`).
  - Keep current internal package names (`@ccc/blockcraft`, `@ccc/blockcraft-agent`) and versions unchanged during this pre-release open-source preparation phase.
- **Open for visual re-imagination**: Existing placeholder logo (`apps/docs/docs/public/logo.svg`) and current docs/playground color palette (`#4857e2` / stock VitePress styling) are **not** locked and may be replaced by a cohesive new visual world.

## Brand Commitments

- Name: **BlockCraft**.
- Voice: Architecturally rigorous, crisp, direct, bilingual (EN / 简体中文), proving capability through concrete mechanisms and live artifacts rather than marketing hype.

## Evidence on Hand

- Verified repository metrics & facts: Angular 20–22 full Zoneless (`162/162` components `OnPush`, zero `zone.js` / zero `@angular/material`), Yjs CRDT (`Y.Doc` / `Y.Map` / `Y.Array` / `Y.Text`), `35+` built-in blocks, `111` geometric shapes, `650+` unit tests, `200+` Playwright E2E specs, `9` automated architecture boundary gates (`scripts/check-editor-boundaries.mjs`), bundled `packages/editor/ai-skills/` (L0/L1/L2), and live runnable Playground (`apps/playground`).
- Confirmed verified API entrypoints: `provideBlockCraft`, `provideBlockCraftIcons`, `@ccc/blockcraft/adapters`, `@ccc/blockcraft/snapshot-viewer`, `@ccc/blockcraft/markdown-stream` (`createMarkdownStreamViewer({ container })`), `@ccc/blockcraft-agent`.
- **Absences (do not fabricate)**: No external public customer logos, no third-party testimonials, no published comparative benchmark charts, no pricing tiers, and no npm download counts yet (pre-release preparation phase).

## Product Principles

1. **Prove through mechanism, never hype**: Show real block structures, CRDT/Blot invariants, pagination mechanics, and runnable code instead of generic feature slogans.
2. **Respect editorial typography and CJK+Latin craft**: As a rich-text framework with a custom CJK IME engine, our own documentation and Playground typography must exemplify editorial precision.
3. **Cohesive across Read and Operate**: The docs portal, reading guides, and live Playground belong to one unmistakable visual world while honoring each surface's task mode.
4. **Honest open-source rigor**: Never invent metrics, logos, or capabilities; every claim traces directly to code in this repository.
