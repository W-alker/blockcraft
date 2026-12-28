# Framework-Agnostic Standalone Subpackages

BlockCraft publishes dedicated secondary entrypoints designed to run **without Angular or Yjs** — ideal for server-side Node.js conversion pipelines, React/Vue host apps, static documentation previews, and AI streaming chat bubbles.

All boundaries below are enforced on every build by `scripts/check-editor-subpackage-entrypoints.mjs` and `scripts/check-editor-pure-entrypoints.mjs`.

## Entrypoint Matrix

| Entrypoint | Primary Exports | Angular | Yjs | Node.js Safe |
|------------|-----------------|---------|-----|--------------|
| `@ccc/blockcraft/framework/model` | `BlockSnapshot`, `BlockNodeType`, Delta & typography contracts | No | No | Yes |
| `@ccc/blockcraft/framework/ports` | Host service port interfaces (`DocFilePort`, `DocMessagePort`, `DocLinkPreviewPort`, `DocWeatherPort`) | No | No | Yes |
| `@ccc/blockcraft/adapters` | Pure HTML/Markdown ↔ `BlockSnapshot` conversion kernel | No | No | Yes |
| `@ccc/blockcraft/adapters/bundled` | `BUNDLED_ADAPTER_REGISTRY`, `createBundledAdapterRegistry()` | No | No | Yes |
| `@ccc/blockcraft/adapters/docx` | DOCX import pipeline | No | No | Yes |
| `@ccc/blockcraft/snapshot-viewer` | `createSnapshotRenderer`, `SnapshotRenderEngine` | No | No | DOM |
| `@ccc/blockcraft/markdown-stream` | `createMarkdownStreamViewer`, `MarkdownStreamSession` | No | No | DOM |
| `@ccc/blockcraft/components/snapshot-viewer` | Lightweight Angular `<bc-snapshot-viewer>` & DI renderer extensions | Core only | No | Browser |
| `@ccc/blockcraft/global/*` | Pure utility helpers (`utils`, `env`, `logger`, `exceptions`, `decorators`, `types`) | No | No | Yes |

## 1. Pure Node.js Markdown ↔ Snapshot Conversion

```typescript
import { MarkdownAdapter } from '@ccc/blockcraft/adapters';
import { createBundledAdapterRegistry } from '@ccc/blockcraft/adapters/bundled';

const adapter = new MarkdownAdapter(createBundledAdapterRegistry());
const snapshot = await adapter.toBlockSnapshot('# Title\n\n- Item A\n- Item B');
const markdown = await adapter.fromBlockSnapshot(snapshot);
```

## 2. Streaming AI Markdown Renderer (Zero Angular / Zero Yjs)

`createMarkdownStreamViewer` features AST-driven prefix freezing, shallow container patching, and throttled code highlighting / Mermaid rendering so streaming tokens stay silky smooth:

```typescript
import { createMarkdownStreamViewer } from '@ccc/blockcraft/markdown-stream';

const host = document.getElementById('ai-message')!;
const viewer = createMarkdownStreamViewer({ container: host });

for await (const chunk of llmTextStream) {
  viewer.append(chunk);
}
viewer.finish();
```

## 3. Read-Only Snapshot Renderer

Render persisted `BlockSnapshot` JSON directly to DOM without creating an editor runtime or `Y.Doc`:

```typescript
import { createSnapshotRenderer } from '@ccc/blockcraft/snapshot-viewer';

const renderer = createSnapshotRenderer();
renderer.render(containerElement, snapshot, { animations: false });
```
