# Changelog

All notable changes to **BlockCraft** are documented here.

For detailed API migration recipes, breaking changes, and before/after upgrade snippets for `@ccc/blockcraft`, see [`packages/editor/ai-skills/MIGRATIONS.md`](./packages/editor/ai-skills/MIGRATIONS.md).

---

## [Unreleased]

### Added
- Open-source repository foundation: `LICENSE` (MIT), `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `ROADMAP.md`, `.editorconfig`, `.prettierrc.json`, and bilingual portal READMEs (`README.md` / `README.zh-CN.md`).
- GitHub automation & community governance templates under `.github/` (CI, E2E, Docs Pages, Security workflows, Issue/PR templates, `CODEOWNERS`, `dependabot.yml`).
- Automated open-source readiness gate script (`scripts/check-oss-readiness.mjs` / `pnpm check:oss`).
- Upgraded bilingual VitePress documentation site (`apps/docs`) covering Getting Started, Architecture, Collaboration, Extensibility, Standalone Packages, and AI Agent guides.
- Redesigned Playground debugging workbench (`apps/playground`) with a collapsible sidebar, instant action search filter, studio top command bar, integrated Agent trigger, and improved dark theme contrast.
- Document-level media upload architecture (`DocUploadManager`) with zero `blob:` Yjs pollution and Awareness heartbeat tracking.
- Standalone background tag navigation subpackage (`@ccc/blockcraft/plugins/bg-tag-navigation`).
- Fixed-point (`pt`) paragraph line spacing across rendering, toolbars, clipboard, and adapters.

### Changed
- Removed `@angular/material` and `zone.js` runtime dependencies; all 162 editor components run on `OnPush` + Angular 22 Zoneless change detection.
- Exported `CoreBlockCraftDoc` and `CoreClipboardManager` cleanly to eliminate `$1` suffixed symbols in generated `.d.ts` files.

---

## [0.13.0-beta.10]

### Added
- Shared document import resource resolution pipeline, MHTML embedded image extraction, and missing-asset placeholder handling in adapters.

### Notes
- Full historical version entries (`0.1.x` – `0.13.x`) are maintained in [`packages/editor/ai-skills/MIGRATIONS.md`](./packages/editor/ai-skills/MIGRATIONS.md).
