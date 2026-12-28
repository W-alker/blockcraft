# BlockCraft Roadmap

This roadmap outlines the engineering milestones guiding BlockCraft from an internal production editor to a publicly consumable, community-ready open-source ecosystem.

---

## Phase 0 — Open-Source Foundation & DX Polish (In Progress)
- [x] Establish repository governance (`LICENSE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `CHANGELOG.md`)
- [x] Add `.github/` workflows (CI, E2E, Docs deployment, Security) & community Issue/PR templates
- [x] Add automated Open-Source Readiness Checker (`pnpm check:oss`)
- [x] Upgrade bilingual VitePress documentation site (`apps/docs`) with complete architecture, extensibility, standalone, and AI Agent guides
- [x] Polish Playground workbench (`apps/playground`) for high usability, dark mode fidelity, and E2E stability
- [ ] Clean up tracked build artifacts and stray files before public repository flip

## Phase 1 — Public Decoupling & Dependency Hygiene
- [ ] Decouple `@cses/ui` into a self-contained open-source UI primitives package (`@blockcraft/ui`) or public peer dependency
- [ ] Replace mixed-provenance iconfont glyphs with MIT-licensed SVG/icon assets
- [ ] Declare heavy optional runtimes (`mermaid`, `konva`, `shiki`, `katex`, `@visimer/*`) via `peerDependenciesMeta` (`optional: true`)
- [ ] Replace `xlsx@0.18.5` with a maintained, vulnerability-free spreadsheet parser
- [ ] Remove hardcoded third-party service endpoints (`translate`, `link-preview` fallback URLs) in favor of pure host-injected ports
- [ ] Finalize public npm scope (`@blockcraft/editor`, `@blockcraft/agent`) with smooth migration bridge for downstream consumers

## Phase 2 — Internationalization (i18n) & Public Showcase
- [ ] Introduce lightweight Signal-friendly `BLOCKCRAFT_LOCALE` / `provideBlockCraftLocale()` i18n layer (`en-US` default + `zh-CN` built-in)
- [ ] Extract hardcoded UI copy across built-in toolbars, menus, and dialogs with CI drift checks
- [ ] Publish live interactive Playground Showcase (including local zero-backend dual-pane Yjs collaboration demo)
- [ ] Add runnable starter templates (`examples/angular-minimal`, `examples/angular-collab`, `examples/vanilla-markdown-stream`)
- [ ] Integrate automated TypeDoc API Reference generation into VitePress

## Phase 3 — Core Editor Evolution
- [ ] Large-document virtualization & table row virtualization stabilization
- [ ] Enhanced pagination, print/PDF fidelity, and rich object/template composition workflows
- [ ] CRDT engine abstraction exploration (Yjs optimization & Loro/Yrs interoperability evaluation)
- [ ] Public npm `v1.0.0` release with OIDC Trusted Publishing & SLSA provenance
