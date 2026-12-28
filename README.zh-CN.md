<div align="center">

# BlockCraft

**基于 Angular（全 Zoneless）与 Yjs CRDT 构建的现代块级协同富文本编辑框架——自带零框架独立子包与 AI-Native 文档编辑能力。**

[English](./README.md) | 简体中文

[![License: MIT](https://img.shields.io/badge/License-MIT-4857E2.svg)](./LICENSE)
[![Angular](https://img.shields.io/badge/Angular-20%20--%2022%20Zoneless-DD0031.svg)](https://angular.dev)
[![CRDT: Yjs](https://img.shields.io/badge/CRDT-Yjs-22C55E.svg)](https://yjs.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6.svg)](https://www.typescriptlang.org)
[![Tests](https://img.shields.io/badge/Tests-650%2B%20单测%20%7C%20200%2B%20E2E-4857E2.svg)](./CONTRIBUTING.md)

[文档站](./apps/docs/docs/zh/index.md) · [技术架构](./packages/editor/ARCHITECTURE.md) · [AI 技能包](./packages/editor/ai-skills/README.md) · [演进路线图](./ROADMAP.md) · [贡献指南](./CONTRIBUTING.md)

</div>

---

> **开源前置准备说明**：项目当前正在完成对外开源的前置设施与文档建设。包名（`@ccc/blockcraft`、`@ccc/blockcraft-agent`）与内部 UI 依赖解耦将按 [`ROADMAP.md`](./ROADMAP.md) 分阶段推进，可通过 `pnpm check:oss` 查看实时就绪度。

## 核心特性

- **全 Zoneless Angular 20–22 架构** — 包内 162 个组件全部启用 `OnPush`，零 `zone.js`、零 `@angular/material`，以 Signal 与 Angular CDK Overlay 驱动交互。
- **Yjs CRDT 原生实时协同** — 基于 `Y.Doc` / `Y.Map` / `Y.Array` / `Y.Text`，内置 `Y.RelativePosition` 协同安全锚点、Awareness 在线状态、文档级媒体上传队列 `DocUploadManager` 与文档内修订审阅（Track Changes）。
- **可控行内引擎与中文 IME 状态机** — 自研 Blot 树（`InlineRuntime` / `ScrollBlot`）与 `CompositionSession`，拦截 `beforeInput` 直接操作 Yjs Delta，深度保障中文/CJK 输入法与协同并发一致性。
- **高完备文档排版与对象系统** — 内置 35+ 块级类型（合并单元格与自动列宽表格、Shiki 增量高亮代码块、KaTeX 公式、Mermaid 图表与可视化编辑、分栏、Callout、111 种几何形状、文本框/艺术字、浮动/左右环绕对象）、大文档虚拟渲染、实时分页与 PDF 导出。
- **零 Angular / 零 Yjs 独立二级子包** — `adapters`、`adapters/bundled`、`snapshot-viewer`、`markdown-stream`、`framework/model`、`framework/ports` 可在 React / Vue / 原生 DOM / 纯 Node.js 中按需消费。
- **AI-Native 生态** — 提供 `@ccc/blockcraft-agent`（Schema 感知受控编辑、Master 工具循环、Revision Diff 审阅）以及随 npm 包同步分发的 **L0/L1/L2 AI 技能包**（`ai-skills/`）。

---

## 仓库结构

| 路径 | 名称 | 说明 | 运行环境 |
|------|------|------|---------|
| [`packages/editor`](./packages/editor) | `@ccc/blockcraft` | 核心编辑器源码与 20+ 二级子入口 | Angular 20–22 + Yjs |
| [`packages/editor/adapters`](./packages/editor/adapters) | `@ccc/blockcraft/adapters` | HTML / Markdown / DOCX ↔ `BlockSnapshot` 双向转换核 | 纯 Node.js / 浏览器 |
| [`packages/editor/snapshot-viewer`](./packages/editor/snapshot-viewer) | `@ccc/blockcraft/snapshot-viewer` | 只读快照 DOM 渲染引擎 | 纯 DOM |
| [`packages/editor/markdown-stream`](./packages/editor/markdown-stream) | `@ccc/blockcraft/markdown-stream` | AI 对话流式 Markdown 渲染器（前缀冻结 + 局部 patch） | 纯 DOM |
| [`packages/blockcraft-agent`](./packages/blockcraft-agent) | `@ccc/blockcraft-agent` | 文档 AI Agent 编排、工具执行器与修订集成 | TypeScript / Angular |
| [`apps/playground`](./apps/playground) | Playground 调试工作台 | 完整编辑器、协同模拟、Snapshot Viewer、流式 Markdown 与专项调试页 | Angular 22 |
| [`apps/docs`](./apps/docs) | VitePress 文档站 | 中英双语正式文档站 | VitePress |
| [`apps/desktop`](./apps/desktop) | 离线桌面端（实验性） | `.bcdoc` 离线桌面应用原型 | Angular + Tauri 2 |

---

## 快速开始

### 1. 本地启动

```bash
pnpm install

# 启动交互式调试工作台（http://localhost:8081）
pnpm playground
pnpm playground:zoneless

# 启动双语文档站（http://localhost:4173）
pnpm dev:docs
```

### 2. 宿主 Angular 应用接入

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

### 3. 构建、验证与开源就绪度检查

```bash
# 构建（build:editor 自动执行全部 9 项架构边界 / 样式 / Zoneless / DTS 门禁）
pnpm build:editor
pnpm build:agent
pnpm build:playground
pnpm build:docs
pnpm build:desktop

# 测试与全链路验证
pnpm test
pnpm verify:editor:smoke
pnpm verify:editor
pnpm verify:editor:zoneless

# 查看开源前置设施与解耦进度仪表盘
pnpm check:oss
```

---

## AI 技能包（AI Skill Pack）

`packages/editor/ai-skills/` 采用 L0 / L1 / L2 渐进式披露组织，随 npm 包一起分发，帮助 AI Coding Agent（Claude Code、Codex、Cursor 等）与人类开发者零幻觉上手集成和扩展 BlockCraft：

```bash
node node_modules/@ccc/blockcraft/ai-skills/install.mjs                # 安装到 ~/.claude/skills/
node node_modules/@ccc/blockcraft/ai-skills/install.mjs --target codex # 安装到 ~/.agents/skills/
```

详情见 [`packages/editor/ai-skills/README.md`](./packages/editor/ai-skills/README.md)。

> **贡献者提醒**：架构或公共契约变更须在同一 PR 中同步更新相关 `ai-skills` 文档与 `MIGRATIONS.md`，具体规则见 [`AGENTS.md`](./AGENTS.md)。

---

## 维护者发版说明（内部过渡阶段）

> 正式对外开源前，内部过渡发版仍保留现有脚本（后续将统一迁移至 Changesets + npm OIDC）：

```bash
pnpm publish:editor          # 交互式选择版本并发布
pnpm publish:editor -- --dry-run
pnpm unpublish:editor -- --dry-run
```

桌面端开发使用 `pnpm dev:desktop`，单测使用 `pnpm test:desktop`，原生窗口使用 `pnpm --dir apps/desktop tauri:dev`。

---

## 协议

基于 [MIT License](./LICENSE) 开源。
