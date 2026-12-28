# AI 技能包与文档 Agent

BlockCraft 从开发态与运行态两个维度原生拥抱 AI：开发态随包提供结构化 **AI Skill Pack**，运行态提供 Schema 驱动的 **`@ccc/blockcraft-agent`**。

## 1. 随 npm 包分发的 AI 技能包（`ai-skills/`）

`packages/editor/ai-skills/` 采用 L0 / L1 / L2 三层渐进式披露组织：

- **L0 路由层**（`blockcraft.md`）：架构心智模型、块分类表与任务路由索引。
- **L1 任务指南**（`blockcraft-app.md`、`blockcraft-block.md`、`blockcraft-plugin.md`、`blockcraft-embed.md`、`blockcraft-adapter.md`、`blockcraft-theme.md`、`blockcraft-perf.md`、`blockcraft-test.md`、`blockcraft-debug.md`）：直接可复用的模板与检查清单。
- **L2 内核深潜**（`blockcraft-selection.md`、`blockcraft-input.md`、`blockcraft-inline.md`、`blockcraft-event.md`、`blockcraft-data.md`）：选区、IME、Blot 树、事件与 Yjs 底层机制。
- **版本迁移日志**（`MIGRATIONS.md`）：包含每个版本的破坏性变更与 before/after 升级代码。
- **文档设计技能**（`document-design/SKILL.md`）：与 `@ccc/blockcraft-agent` 同源同步的文档排版与设计方法。

### 一键安装到 AI 编程工具

```bash
# 安装到 Claude Code（~/.claude/skills/blockcraft-editor）
node node_modules/@ccc/blockcraft/ai-skills/install.mjs

# 安装到 Codex（~/.agents/skills/blockcraft-editor）
node node_modules/@ccc/blockcraft/ai-skills/install.mjs --target codex
```

## 2. Schema 驱动文档 Agent（`@ccc/blockcraft-agent`）

`@ccc/blockcraft-agent` 将任意 LLM Provider 安全接入实时 `BlockCraftDoc`，绝不允许模型绕过 Schema 注入裸 DOM 或伪造块 ID：

- **渐进式文档 IR**：小文档发送紧凑完整 IR，大文档（>24 KB）自动切换为分页 Outline，配合宿主完整内容指纹基线做最终写入校验。
- **Master 工具循环与 Specialist 委派**：内置只读读取工具（`get_block`、`search_document`、`get_capability`）、受控结构操作与自动 `quality-review` 质量复核修正循环。
- **非破坏性 Revision Diff 审阅**：通过 `stageRevisionDiff()` 将可表达的文本与结构修改一次性落入文档内修订组，并签发精准 `undoItemToken` 支持安全批次撤回。
- **宿主业务能力扩展**：通过 `DocumentAgentHostExtension` 注册自定义业务块、行内 Embed 与需确认的外部系统工具。

::: warning 安全边界提醒
`DocumentAgentToolExecutor` 的 `allowWrite` 属于前端交互确认门禁，不能替代后端权限校验；模型密钥不得下发到浏览器端。
:::
