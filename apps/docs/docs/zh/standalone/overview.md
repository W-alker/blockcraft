# 零框架独立二级子包总览

BlockCraft 将内容模型、格式转换、只读快照渲染与 AI 流式 Markdown 视图抽离为**零 Angular / 零 Yjs** 的独立二级子入口，方便在服务端 Node.js、React、Vue 或原生前端项目中按需消费。

所有子包隔离规则在每次 `pnpm build:editor` 时均由 `check-editor-subpackage-entrypoints.mjs` 与 `check-editor-pure-entrypoints.mjs` 强制门禁校验。

## 公开二级子入口矩阵

| 子入口 | 核心导出 | Angular | Yjs | 运行环境 |
|--------|---------|---------|-----|---------|
| `@ccc/blockcraft/framework/model` | `BlockSnapshot`、`BlockNodeType`、Delta 与排版契约 | 无 | 无 | Node / Browser |
| `@ccc/blockcraft/framework/ports` | 宿主服务能力接口（文件、消息、链接预览、天气） | 无 | 无 | 纯类型 |
| `@ccc/blockcraft/adapters` | HTML / Markdown ↔ `BlockSnapshot` 纯转换核 | 无 | 无 | Node / Browser |
| `@ccc/blockcraft/adapters/bundled` | 35 块 + 10 行内 Embed 默认注册表 `BUNDLED_ADAPTER_REGISTRY` | 无 | 无 | Node / Browser |
| `@ccc/blockcraft/adapters/docx` | DOCX 导入解析管线 | 无 | 无 | Node / Browser |
| `@ccc/blockcraft/snapshot-viewer` | 纯 DOM 快照渲染引擎 `createSnapshotRenderer` | 无 | 无 | Browser DOM |
| `@ccc/blockcraft/markdown-stream` | AI 流式 Markdown 渲染器 `createMarkdownStreamViewer` | 无 | 无 | Browser DOM |
| `@ccc/blockcraft/components/snapshot-viewer` | 轻量 Angular `<bc-snapshot-viewer>` 与 DI 渲染扩展 | 仅 Core | 无 | Angular |
| `@ccc/blockcraft/global/*` | 零三方依赖工具集（`utils`、`env`、`logger`、`types` 等） | 无 | 无 | Node / Browser |

## 1. 纯 Node.js Markdown ↔ Snapshot 双向转换

```typescript
import { MarkdownAdapter } from '@ccc/blockcraft/adapters';
import { createBundledAdapterRegistry } from '@ccc/blockcraft/adapters/bundled';

const adapter = new MarkdownAdapter(createBundledAdapterRegistry());
const snapshot = await adapter.toBlockSnapshot('# 标题\n\n- 要点 A\n- 要点 B');
const markdown = await adapter.fromBlockSnapshot(snapshot);
```

## 2. AI 流式 Markdown 渲染器（零 Angular / 零 Yjs）

`createMarkdownStreamViewer` 内置 AST 驱动前缀冻结、容器浅层 patch 与代码高亮/Mermaid 节流，适合 AI 对话气泡实时输出：

```typescript
import { createMarkdownStreamViewer } from '@ccc/blockcraft/markdown-stream';

const host = document.getElementById('ai-message')!;
const viewer = createMarkdownStreamViewer({ container: host });

for await (const chunk of llmTextStream) {
  viewer.append(chunk);
}
viewer.finish();
```

## 3. 只读快照渲染（不启动编辑器运行时）

```typescript
import { createSnapshotRenderer } from '@ccc/blockcraft/snapshot-viewer';

const renderer = createSnapshotRenderer();
renderer.render(containerElement, snapshot, { animations: false });
```
