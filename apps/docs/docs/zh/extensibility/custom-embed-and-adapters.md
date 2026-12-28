# 行内 Embed 与导入导出 Adapter

## 行内 Embed（`EmbedConverter`）

行内 Embed 以长度为 1 的原子对象存储在 `Y.Text` Delta 中（如 `@mention`、行内 LaTeX、日期徽章）。实现 `EmbedConverter` 负责视图投影与销毁清理：

```typescript
import type { DeltaInsertEmbed, EmbedConverter } from '@ccc/blockcraft';

export const TagEmbedConverter: EmbedConverter = {
  type: 'tag',
  toView(delta: DeltaInsertEmbed): HTMLElement {
    const el = document.createElement('span');
    el.className = 'bc-inline-tag';
    el.textContent = String((delta.insert as Record<string, unknown>)['tag'] ?? '');
    return el;
  },
  onDestroy(_el: HTMLElement): void {
    // 销毁事件监听或浮层
  },
};
```

在 `DocConfig.embeds` 中以 `['tag', TagEmbedConverter]` 注册即可生效。

## 双向内容适配器（HTML / Markdown / DOCX）

BlockCraft 通过基于 AST 的防腐层（`ASTWalker` + `AdapterRegistry`）完成外部格式与 `BlockSnapshot` 的双向转换，Block 组件自身不解析任何 HTML 或 Markdown：

- **`@ccc/blockcraft/adapters`**：纯转换核（零 Angular / DOM / Yjs，纯 Node.js 可运行）。
- **`@ccc/blockcraft/adapters/bundled`**：覆盖 35 个内置块 + 10 个行内 Embed 的默认注册表 `BUNDLED_ADAPTER_REGISTRY`。
- **`@ccc/blockcraft/adapters/docx`**：DOCX 导入管线，支持资源解析、MHTML 内嵌图提取与缺失占位。
- **`@ccc/blockcraft/adapters/yne`**：有道云笔记 `text/yne-json` 与 HTML fallback 纯解析器。

### 扩展自定义 Matcher

```typescript
import { createBundledAdapterRegistry } from '@ccc/blockcraft/adapters/bundled';

const registry = createBundledAdapterRegistry();
registry.registerBlock({
  flavour: 'notice',
  fromHtml: {
    match: node => node.type === 'element' && node.tagName === 'aside',
    toSnapshot: () => ({
      id: '',
      flavour: 'notice',
      nodeType: 'void',
      props: { title: '导入提示', tone: 'info' },
      meta: {},
      children: [],
    }),
  },
});
```

### 宿主业务链接转块（`LINK_BLOCK_RESOLVER`）

宿主可通过注入 `LINK_BLOCK_RESOLVER` 将粘贴的内部业务 URL 异步解析为自定义已注册块，框架自动接管转换菜单、源文本范围、只读权限检查、`AbortSignal` 取消与独立撤销事务。
