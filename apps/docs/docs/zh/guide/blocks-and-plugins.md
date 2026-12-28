# 内置块、插件与五档编辑体验

BlockCraft 将**数据结构（Block Schema）**、**交互行为（Plugin）**与**交互密度（五档体验策略）**彻底解耦。

## Block 节点分类体系

文档树中的每个块都属于以下四类 `BlockNodeType` 之一：

| `nodeType` | 基类组件 | 职责特征 | 内置示例 |
|------------|---------|---------|---------|
| `root` | `BaseBlockComponent` | 文档唯一根容器 | `root` |
| `block` | `BaseBlockComponent` | 可包含子块的容器 | `table`、`table-row`、`table-cell`、`callout`、`columns`、`column`、`frame`、`shape`、`text-box`、`mermaid`、`object-group`、`placement-layout`、`render-unit` |
| `editable` | `EditableBlockComponent` | 持有行内富文本（`Y.Text` + Blot 树）的叶节点 | `paragraph`、`code`、`bullet`、`ordered`、`todo`、`blockquote`、`caption`、`mermaid-textarea`、`word-art`、`shape-text` |
| `void` | `BaseBlockComponent` | 无子块、无行内文本的原子叶节点 | `divider`、`page-divider`、`image`、`video`、`audio`、`attachment`、`bookmark`、`embed`、`formula`、`sticker`、`weather`、`date-card`、`person-card` |

::: info 标题是属性，而非独立 Flavour
H1–H4 标题样式保存在 `paragraph` 块的 `props.heading` 中，从而保持选区、转换与撤销逻辑高度一致。
:::

## 官方五档编辑体验（`EDITOR_EXPERIENCES`）

框架通过 `EDITOR_EXPERIENCES` 声明五个稳定档位：`focus`、`light`、`mixed`、`layout`、`design`，底层映射至三套基础交互预设（`immersive` / `mixed` / `design`）：

| 档位 ID | 底层预设 | 适用场景 |
|---------|---------|---------|
| `focus` | `immersive` | 专注写作：收起浮动文字/对象工具栏与浮动对象拖拽，保留流式媒体操作、快捷键与正文块抓手 |
| `light` | `mixed` | 轻量编辑：减少悬停干扰，保持流畅日常编辑 |
| `mixed` | `mixed` | 默认混排：均衡覆盖富文本与图文对象编辑 |
| `layout` | `design` | 布局编排：强化对象与区域排版控件 |
| `design` | `design` | 精细设计：聚焦即显缩放抓手并自动展开对象样式面板 |

```typescript
doc.interaction.setExperience('light');

// 在保持档位意图的同时叠加局部覆盖
doc.interaction.configure({
  experience: 'light',
  overrides: {
    native: { moveExistingBlocks: false },
    plugins: { textToolbar: { openDelay: 300 } },
  },
});
```

交互配置纯属本地 UI 状态，不写入 Yjs、快照或 Undo，也不覆盖只读与块级锁定权限。

## 内置插件矩阵

- **文本与段落格式**：`FixedTextToolbar`、`FloatTextToolbar`、`TextMarker`、`BlockTransformer`、`ParagraphAlignment`
- **块与对象控制**：`BlockController`、`BlockGapCreator`、`ObjectDragPlugin`、`ObjectLayoutPlugin`、`ObjectSelectionPlugin`、`ObjectFormatToolbar`、`ObjectGroupToolbar`、`ObjectAnimation`
- **富媒体与嵌入**：`TableBlockBinding`、`CodeEditorBinding`、`FormulaExtension`、`ImgToolbar`、`AttachmentExtension`、`BookmarkFrameExtension`、`EmbedFrameExtension`、`InlineLinkExtension`、`MentionPlugin`
- **文档级工具**：`PaginationPlugin`、`FindReplacePlugin`、`ContextMenuPlugin`、`PasteFormatSelector`、`RevisionReviewPlugin`、`DemoPresentationPlugin`、`BgTagNavigationPlugin`
