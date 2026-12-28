# AI Skill Pack & Document Agent

BlockCraft is engineered to be **AI-Native** from two complementary angles: helping coding agents build on top of BlockCraft accurately, and letting runtime LLM agents safely inspect and edit documents with human-in-the-loop Revision Diff review.

## 1. Bundled AI Skill Pack (`ai-skills/`)

`packages/editor/ai-skills/` ships inside the editor npm package and follows a three-tier progressive disclosure layout:

- **L0 Router** (`blockcraft.md`): Mental model, taxonomy, and task routing table.
- **L1 Task Guides** (`blockcraft-app.md`, `blockcraft-block.md`, `blockcraft-plugin.md`, `blockcraft-embed.md`, `blockcraft-adapter.md`, `blockcraft-theme.md`, `blockcraft-perf.md`, `blockcraft-test.md`, `blockcraft-debug.md`): Templates and checklists.
- **L2 Deep Dives** (`blockcraft-selection.md`, `blockcraft-input.md`, `blockcraft-inline.md`, `blockcraft-event.md`, `blockcraft-data.md`): Framework internals.
- **Versioned Migrations** (`MIGRATIONS.md`): Breaking changes and before/after upgrade recipes.
- **Document Design Skill** (`document-design/SKILL.md`): Standalone layout and typography skill synchronized with `@ccc/blockcraft-agent`.

### One-Command Installation

```bash
# Install for Claude Code (~/.claude/skills/blockcraft-editor)
node node_modules/@ccc/blockcraft/ai-skills/install.mjs

# Install for Codex (~/.agents/skills/blockcraft-editor)
node node_modules/@ccc/blockcraft/ai-skills/install.mjs --target codex
```

## 2. Schema-Aware Document Agent (`@ccc/blockcraft-agent`)

`@ccc/blockcraft-agent` connects any LLM transport to a live `BlockCraftDoc` without letting models inject arbitrary HTML, DOM, or forged block IDs:

- **Progressive Document IR**: Sends full compact IR for small documents and paged outlines (`offset` / `maxBlocks`) for large documents (>24 KB), while keeping a full content-fingerprint baseline on the host.
- **Master Tool Loop & Specialist Sub-Agents**: Supports read-only inspection (`get_block`, `search_document`, `get_capability`), schema-validated operations (`create-blocks`, `replace-block`, `update-block-props`), and optional automatic `quality-review` repair cycles.
- **Non-Destructive Revision Diff**: `stageRevisionDiff()` commits reviewable text and block structure edits as a grouped track-changes revision with a targeted `undoItemToken` for safe batch revert.
- **Host Capability Extensions**: Register custom business blocks, inline embeds, and confirmed external tools through `DocumentAgentHostExtension`:

```typescript
import { defineBlockAgentCapability } from '@ccc/blockcraft';
import { BlockCraftEditorAgent, type DocumentAgentHostExtension } from '@ccc/blockcraft-agent';

const taskCardCapability = defineBlockAgentCapability({
  id: 'host.block.task-card',
  kind: 'block',
  flavour: 'task-card',
  schemaVersion: 1,
  title: 'Task Card',
  description: 'Displays a host task with status and assignee',
  createParameters: {
    type: 'array',
    prefixItems: [{ type: 'string', description: 'Task ID' }],
  },
});

const extension: DocumentAgentHostExtension = {
  id: 'host.tasks',
  version: '1',
  description: 'Host task capabilities',
  capabilities: [taskCardCapability],
};

const agent = new BlockCraftEditorAgent(doc, runner, {
  extensions: [extension],
});
```

::: warning Security Boundary
Client-side `allowWrite` checks in `DocumentAgentToolExecutor` are UX confirmation safeguards only. Host backends must always authenticate users, authorize writes, and keep LLM provider API keys off the client.
:::
