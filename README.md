<div align="center">

# BlockCraft

**A modern, block-based collaborative rich-text editor framework built on Angular (Zoneless) and Yjs CRDT — with framework-agnostic standalone packages and AI-native editing capabilities.**

English | [简体中文](./README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-4857E2.svg)](./LICENSE)
[![Angular](https://img.shields.io/badge/Angular-20%20--%2022%20Zoneless-DD0031.svg)](https://angular.dev)
[![CRDT: Yjs](https://img.shields.io/badge/CRDT-Yjs-22C55E.svg)](https://yjs.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6.svg)](https://www.typescriptlang.org)
[![Tests](https://img.shields.io/badge/Tests-650%2B%20Unit%20%7C%20200%2B%20E2E-4857E2.svg)](./CONTRIBUTING.md)

[Documentation](./apps/docs/docs/index.md) · [Architecture](./packages/editor/ARCHITECTURE.md) · [AI Skill Pack](./packages/editor/ai-skills/README.md) · [Roadmap](./ROADMAP.md) · [Contributing](./CONTRIBUTING.md)

</div>

---

> **Pre-Release Notice**: BlockCraft is currently completing its open-source preparation phase. Package names (`@ccc/blockcraft`, `@ccc/blockcraft-agent`) and internal UI dependencies are being decoupled prior to public npm publication. Track live progress with `pnpm check:oss` or see [`ROADMAP.md`](./ROADMAP.md).

## Why BlockCraft?

- **True Angular 20–22 Zoneless Architecture** — 100% `OnPush` standalone components, zero `zone.js`, zero `@angular/material`, driven by Signals and Angular CDK overlays.
- **CRDT-First Real-Time Collaboration** — Backed by Yjs (`Y.Doc`, `Y.Map`, `Y.Array`, `Y.Text`) with `Y.RelativePosition` cursor anchors, Awareness presence, document-level media uploads (`DocUploadManager`), and track-changes revisions.
- **Controlled Inline & IME Engine** — Custom Blot tree (`InlineRuntime` / `ScrollBlot`) + deterministic `CompositionSession` state machine built for rock-solid CJK / IME input and incremental delta patching.
- **Rich Document & Layout Capabilities** — 35+ built-in blocks including tables with cell merging & auto-sizing, Shiki code blocks, KaTeX math, Mermaid diagrams, callouts, multi-column layouts, floating/wrapped objects, 111 geometric shapes, virtualization, and live pagination/PDF export.
- **Framework-Agnostic Standalone Subpackages** — Consume HTML/Markdown/DOCX adapters, read-only `snapshot-viewer`, and streaming AI `markdown-stream` in React, Vue, Vanilla DOM, or pure Node.js without importing Angular or Yjs.
- **AI-Native by Design** — Ships with `@ccc/blockcraft-agent` (schema-driven structured editing, Master tool loop, Revision Diff review) and an embedded **AI Skill Pack** (`ai-skills/`) for Claude Code, Codex, and Cursor.

---

## Monorepo Packages & Apps

| Path | Package / App | Description | Runtime |
|------|--------------|-------------|---------|
| [`packages/editor`](./packages/editor) | `@ccc/blockcraft` | Core block editor, 35+ blocks, plugins, themes, and 20+ secondary entrypoints | Angular 20–22 (Zoneless) + Yjs |
| [`packages/editor/adapters`](./packages/editor/adapters) | `@ccc/blockcraft/adapters` | Pure HTML/Markdown/DOCX ↔ `BlockSnapshot` conversion kernel | Pure Node.js / Browser (Zero Angular/Yjs) |
| [`packages/editor/snapshot-viewer`](./packages/editor/snapshot-viewer) | `@ccc/blockcraft/snapshot-viewer` | Read-only DOM snapshot rendering engine | Pure DOM (Zero Angular/Yjs) |
| [`packages/editor/markdown-stream`](./packages/editor/markdown-stream) | `@ccc/blockcraft/markdown-stream` | Prefix-frozen streaming Markdown renderer for AI chat responses | Pure DOM (Zero Angular/Yjs) |
| [`packages/blockcraft-agent`](./packages/blockcraft-agent) | `@ccc/blockcraft-agent` | Schema-aware Document Agent runner, tool executor & Revision Diff integration | TypeScript / Angular |
| [`apps/playground`](./apps/playground) | Playground Workbench | Interactive editor, collaboration simulator, Snapshot Viewer & debugging console | Angular 22 |
| [`apps/docs`](./apps/docs) | Documentation Site | Bilingual (EN / ZH) VitePress documentation portal | VitePress |
| [`apps/desktop`](./apps/desktop) | Desktop App (Experimental) | Offline `.bcdoc` desktop editor prototype | Angular + Tauri 2 |

---

## Quick Start (Angular Host)

```typescript
import { provideZonelessChangeDetection } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import {
  provideBlockCraft,
  provideBlockCraftIcons,
} from '@ccc/blockcraft';

bootstrapApplication(AppComponent, {
  providers: [
    provideZonelessChangeDetection(),
    provideBlockCraft({
      fileService: HostFileService,
      messageService: HostMessageService,
    }),
    provideBlockCraftIcons(),
  ],
});
```

### Standalone Streaming Markdown (Zero Angular / Zero Yjs)

```typescript
import { createMarkdownStreamViewer } from '@ccc/blockcraft/markdown-stream';

const viewer = createMarkdownStreamViewer({
  container: document.getElementById('preview')!,
});
viewer.append('# Hello BlockCraft\n\nStreaming **rich** markdown ');
viewer.append('with tables, code blocks, KaTeX, and Mermaid.');
viewer.finish();
```

---

## Local Development

```bash
# 1. Install dependencies (Node 22.24.0 + pnpm 9.12.3)
pnpm install

# 2. Launch the interactive Playground (http://localhost:8081)
pnpm playground

# 3. Launch the Documentation Site (http://localhost:4173)
pnpm dev:docs

# 4. Build packages & run all 9 architecture/boundary/DTS gates
pnpm build:editor
pnpm build:agent
pnpm build:playground
pnpm build:docs

# 5. Run tests & open-source readiness checks
pnpm test
pnpm verify:editor:smoke
pnpm check:oss
```

---

## AI Skill Pack (Progressive Disclosure for Coding Agents)

`packages/editor/ai-skills/` ships directly inside the npm package and provides L0/L1/L2 architecture guides, extension templates, and versioned migration recipes (`MIGRATIONS.md`):

```bash
# Install for Claude Code (~/.claude/skills/blockcraft-editor)
node node_modules/@ccc/blockcraft/ai-skills/install.mjs

# Install for Codex (~/.agents/skills/blockcraft-editor)
node node_modules/@ccc/blockcraft/ai-skills/install.mjs --target codex
```

See [`packages/editor/ai-skills/README.md`](./packages/editor/ai-skills/README.md) for details.

---

## Documentation & Community

- **Architecture & DDD Boundaries**: [`packages/editor/ARCHITECTURE.md`](./packages/editor/ARCHITECTURE.md)
- **Contributing Guide**: [`CONTRIBUTING.md`](./CONTRIBUTING.md)
- **Changelog & Migrations**: [`CHANGELOG.md`](./CHANGELOG.md) · [`MIGRATIONS.md`](./packages/editor/ai-skills/MIGRATIONS.md)
- **Security Policy**: [`SECURITY.md`](./SECURITY.md)
- **Code of Conduct**: [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md)

## License

Licensed under the [MIT License](./LICENSE).
