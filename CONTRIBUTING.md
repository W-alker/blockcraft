# Contributing to BlockCraft

Thank you for your interest in contributing to **BlockCraft**! Whether you are fixing a bug, adding a block or plugin, improving IME/selection reliability, or enhancing documentation, this guide will help you get started smoothly.

---

## Prerequisites

- **Node.js**: `22.24.0` (see `.nvmrc`, supports `^22.22.3 || ^24.15.0 || >=26.0.0`)
- **pnpm**: `9.12.3` (`corepack enable` recommended)
- **Playwright Browsers** (for E2E tests): `pnpm exec playwright install chromium`

---

## Workspace Overview

```text
blockcraft/
├── packages/
│   ├── editor/               # Core Angular Zoneless + Yjs block editor & standalone sub-entrypoints
│   │   ├── framework/        # Core engine (model, ports, doc, block-std, modules, plugin, chain)
│   │   ├── blocks/           # 35+ built-in block implementations
│   │   ├── embeds/           # Inline embed converters
│   │   ├── plugins/          # Toolbars, drag-drop, pagination, find/replace, revisions, etc.
│   │   ├── adapters/         # Framework-agnostic HTML / Markdown / DOCX / YNE codecs
│   │   ├── snapshot-viewer/  # Framework-agnostic read-only DOM snapshot renderer
│   │   ├── markdown-stream/  # Framework-agnostic streaming Markdown renderer
│   │   ├── themes/           # CSS custom property themes (--bc-*)
│   │   └── ai-skills/        # Progressive-disclosure L0/L1/L2 AI skill pack & MIGRATIONS.md
│   └── blockcraft-agent/     # Schema-aware Document Agent runner, tool protocol & Revision Diff
├── apps/
│   ├── playground/           # Interactive editor & debugging workbench (Angular 22)
│   ├── docs/                 # Bilingual VitePress documentation site
│   └── desktop/              # Offline desktop client prototype (Angular + Tauri 2)
├── e2e/                      # Playwright end-to-end test suite (200+ specs)
└── scripts/                  # Architecture boundary gates, fullchain verification & OSS checks
```

---

## Common Commands

```bash
# Install dependencies
pnpm install

# Start interactive Playground (http://localhost:8081)
pnpm playground
pnpm playground:zoneless

# Start Documentation Site (http://localhost:4173)
pnpm dev:docs

# Build packages & apps (build:editor runs all 9 boundary/style/Zoneless/DTS gates)
pnpm build:editor
pnpm build:agent
pnpm build:playground
pnpm build:docs

# Unit tests (Vitest)
pnpm test

# Full-chain verification suites (build + unit + Playwright E2E)
pnpm verify:editor:smoke
pnpm verify:editor          # core suite
pnpm verify:editor:zoneless
pnpm verify:editor:collab
pnpm verify:editor:full

# Open-source readiness audit
pnpm check:oss
```

---

## Architecture & Engineering Conventions

Please review [`AGENTS.md`](./AGENTS.md) and [`packages/editor/ARCHITECTURE.md`](./packages/editor/ARCHITECTURE.md) before modifying core internals. Key invariants enforced by automated gates:

1. **Zoneless & OnPush Only**: All Angular components in `packages/editor` must use `ChangeDetectionStrategy.OnPush`, zero `NgZone` / `zone.js`, and modern Angular control flow (`@if`, `@for`, `@switch`).
2. **Yjs Single Source of Truth**: Every document mutation must flow through Yjs transactions (`DocCRUD` / `DocChain`). Never mutate DOM or props directly outside Yjs.
3. **Controlled Input & IME**: All content edits must go through `InputTransformer` and `CompositionSession` — never rely on raw `contenteditable` mutations.
4. **Strict Subpackage Boundaries**: Pure sub-entrypoints (`framework/model`, `framework/ports`, `adapters`, `snapshot-viewer`, `markdown-stream`, `global/*`) must remain free of Angular and Yjs dependencies. Heavy third-party runtimes (`mermaid`, `konva`, `shiki`, `xlsx`, `@visimer/*`) must be lazy-loaded via dynamic `import()`.
5. **AI Skill Pack Sync**: When changing public APIs, schemas, DI tokens, CSS variables (`--bc-*`), or architecture contracts, update the corresponding file under `packages/editor/ai-skills/` and add an entry to `packages/editor/ai-skills/MIGRATIONS.md`. Never bump `packages/editor/package.json` version automatically unless explicitly preparing a release.

---

## Commit & Pull Request Guidelines

We follow [Conventional Commits](https://www.conventionalcommits.org/):

- `feat(editor): ...` — new capability or public API
- `fix(editor): ...` — bug fix
- `docs(docs): ...` — documentation or AI skills updates
- `refactor(editor): ...` — internal restructuring without behavior change
- `test(e2e): ...` — unit or Playwright tests
- `chore(ci): ...` — tooling, build, or repository maintenance

### Before Opening a PR

- Run `pnpm build:editor` (ensures all 9 architectural boundary checks pass)
- Run targeted Vitest specs and `pnpm verify:editor:smoke` (or relevant `--domain` E2E specs)
- Run `pnpm build:docs` if you modified documentation
- Fill out the Pull Request template completely, including reproduction steps or screenshots for UI changes

---

## Code of Conduct

All contributors are expected to follow our [Code of Conduct](./CODE_OF_CONDUCT.md).
