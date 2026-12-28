# Testing, Architectural Gates & Open-Source Checklist

BlockCraft enforces architectural invariants and real browser behavior through automated scripts rather than tribal knowledge.

## Test Pyramid

| Layer | Command | Coverage |
|-------|---------|----------|
| **9 Build & Boundary Gates** | `pnpm build:editor` | Style isolation, dependency audit (zero root `@cses/ui`, zero top-level static heavy deps), pure/global/subpackage entrypoints, clipboard & domain boundaries, Zoneless & `.d.ts` hygiene |
| **Unit Tests (Vitest)** | `pnpm test` | 650+ spec files across `framework/`, `blocks/`, `plugins/`, `adapters/`, `snapshot-viewer/`, `tools/`, and `blockcraft-agent/` |
| **Playwright E2E Suites** | `pnpm verify:editor:smoke` / `core` / `zoneless` / `collab` / `full` | 200+ real-browser Playwright specs covering IME, selection, tables, virtualization, pagination, floating objects, and collaboration |
| **Skill Sync Gate** | `pnpm build:agent` | Verifies `ai-skills/document-design/` stays byte-accurate with generated runtime strings |
| **OSS Readiness Gate** | `pnpm check:oss` / `pnpm check:oss:strict` | Verifies required open-source governance files, CI workflows, docs entrypoints, and tracks remaining decoupling items |

## Architectural Boundary Scripts

Every `pnpm build:editor` invocation runs all nine gates automatically:

1. `check-editor-package-styles.mjs`
2. `check-editor-package-dependencies.mjs`
3. `check-editor-global-entrypoints.mjs`
4. `check-editor-pure-entrypoints.mjs`
5. `check-editor-subpackage-entrypoints.mjs`
6. `check-editor-clipboard-boundaries.mjs`
7. `check-editor-domain-boundaries.mjs`
8. `check-editor-component-dependencies.mjs`
9. `check-editor-zoneless-and-dts.mjs`

## Open-Source Readiness Tracker

Run `pnpm check:oss` anytime to inspect live open-source preparation status:

- **Completed (Prep Foundation)**:
  - MIT `LICENSE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `CHANGELOG.md`, `ROADMAP.md`
  - `.editorconfig`, `.prettierrc.json`, `.prettierignore`
  - `.github/` CI, E2E, Docs Pages, Security workflows + Issue/PR templates + `CODEOWNERS` + `dependabot.yml`
  - Bilingual VitePress documentation site (`apps/docs`) & upgraded Playground workbench (`apps/playground`)
- **Tracked Before Public Flip (`pnpm check:oss:strict`)**:
  - Decouple `@cses/ui` into an open-source UI layer
  - Finalize public npm scope (`@blockcraft/*`) and remove private registry references
  - Replace mixed-provenance iconfont glyphs and `xlsx@0.18.5`
  - Remove hardcoded third-party service fallback URLs
  - Complete UI copy i18n (`en-US` default + `zh-CN`) and lock clean `pnpm-lock.yaml`
