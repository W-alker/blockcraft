# 核心架构原理（深潜）

BlockCraft 是面向 **Angular 20–22 全 Zoneless 架构**与 **Yjs CRDT** 构建的块级协同富文本编辑框架。核心设计哲学可以概括为三句话：

- **Yjs 是唯一事实源**：所有本地输入、插件命令、撤销重做、修订审阅与远端协同均通过同一条 Yjs 事务与观察管线驱动视图，绝不信任浏览器原生 `contenteditable` 的不可控 DOM 变更。
- **模型优先、DOM 派生**：无论是选区（`BlockSelection`）、输入规划（`SelectionEditPlan`）、只读锁定（`BlockReadonlyManager`）还是大文档虚拟渲染（`RootVirtualizationManager`），都以无 DOM 依赖的 `BlockModelGraph` 为权威，DOM 只是按需投影的视图层。
- **领域边界清晰且可独立拆分**：共享数据契约、宿主端口、格式转换、只读快照视图与流式 Markdown 渲染器均拥有零 Angular / 零 Yjs 的独立子包入口。

---

## 整体分层与 DDD 领域边界

```text
L3 · 应用宿主与默认装配层 (editor/ · apps/)
├── BlockCraftDoc · createBundledEditorCapabilities()
├── EDITOR_EXPERIENCES · @ccc/blockcraft-agent
└── 35+ 内置 Block · 111 种几何形状 · 插件集合

L2 · 文档协同编辑上下文 (framework/doc · modules)
├── 数据与图  ：BlockModelGraph · DocCRUD · DocChain
│              DocUploadManager · DocumentRevisionManager
├── 行内输入  ：InlineRuntime · ScrollBlot · CodeInlineRuntime
│              InputTransformer · CompositionSession
├── 选区事件  ：SelectionManager · UIEventDispatcher
│              ClipboardManager · DocPlugin · Interaction
└── 渲染对象  ：DocVM · RootVirtualizationManager · Pagination
               Placement · ObjectSizing · ObjectFormat · Scale

L1 · 共享内核与零框架独立子包 (Zero Angular / Yjs)
├── 契约端口  ：framework/model · framework/ports · global
└── 独立包    ：adapters · snapshot-viewer · markdown-stream
```

### 运行时工程约束

- **全 Zoneless + 100% `OnPush`**：全包 162/162 Angular 组件统一采用 `ChangeDetectionStrategy.OnPush`，彻底移除 `zone.js`、`NgZone` 与 `@angular/material` 依赖。高频 DOM 手势（滚动、拖拽、缩放）直接操作 DOM，仅在已提交状态变更时通过 Angular Signal 或显式 `markForCheck()` 驱动视图刷新。
- **严格跨域限制**：
  - Selection 不直接操作 Blot 树，统一经由 `EditableBlockComponent` 公开边界；
  - Plugin 不直接操作 `Y.Text` / `Y.Map`，一律通过 `BlockComponent` 方法、`DocCRUD` 与 `DocChain`；
  - Block 组件不自行解析 HTML/Markdown，所有格式转换统一归属 `adapters/` 防腐层；
  - 行内 Embed 的渲染与序列化封装在独立的 `EmbedConverter` 中。

---

## 核心中枢：`CoreBlockCraftDoc` 与 `BlockCraftDoc`

领域基类 `CoreBlockCraftDoc`（位于 `framework/doc/document.ts`）从构造参数接收运行时依赖，公共入口 `BlockCraftDoc`（位于 `editor/`）在此基础上完成默认 Embed 与剪贴板装配。一个文档实例统一编排以下子系统：

| 领域分类 | 实例属性 / 入口 | 对应类与核心职责 |
|---------|----------------|-----------------|
| **数据与只读图** | `doc.model` / `doc.crud` / `doc.chain()` | `BlockModelGraph`（无 DOM 只读树索引）、`DocCRUD`（Yjs 事务读写与 Undo）、`DocChain`（链式变更编排） |
| **视图与布局** | `doc.vm` / `doc.virtualization` / `doc.viewScale` / `doc.layoutMetrics` | `DocVM`（组件生命周期与稀疏根）、`RootVirtualizationManager`（根级虚拟渲染）、`DocumentViewScaleManager`（50%–200% 缩放归一化）、`DocumentLayoutMetricsManager`（字号/行高排版事实） |
| **输入与选区** | `doc.event` / `doc.selection` / `doc.inputManger` / `doc.clipboard` | `UIEventDispatcher`（三层冒泡分发）、`SelectionManager`（anchor/head 模型）、`InputTransformer`（拦截输入与 IME；属性名保留历史拼写以向后兼容）、`ClipboardManager`（复制粘贴与源适配器） |
| **协同与治理** | `doc.uploads` / `doc.revisions` / `doc.readonlyManager` / `doc.mutationPolicy` | `DocUploadManager`（零 `blob:` 媒体上传与 Awareness 心跳）、`DocumentRevisionManager`（非破坏性修订与审阅投影）、`BlockReadonlyManager`（继承式 `meta.lock` 权限）、`BlockMutationPolicyManager`（宿主变更策略守卫） |
| **交互与对象** | `doc.interaction` / `doc.placement` / `doc.objectSizing` / `doc.objectFormat` / `doc.objectAnimation` | 五档编辑体验策略（`EDITOR_EXPERIENCES`）、浮动布局与组合、响应式 `wr/ar` 尺寸、统一形状/文本框/艺术字格式与对象动画 |
| **宿主与导航** | `doc.navigateToBlock()` / `doc.overlayService` / `doc.messageService` | 虚拟化无关的稳定块 ID 定位居中、CDK 浮层管理与宿主消息提示 |

---

## 数据层：Yjs CRDT 与 `BlockModelGraph`

### 1. 扁平 `yBlockMap` 与树结构

BlockCraft 在 `Y.Doc` 中使用顶层 `Y.Map<YBlock>`（键名 `blocks`）以 `id` 索引全部块节点，而非深层嵌套的 `Y.Map`，从而保证块级移动、跨父重排与增量同步的高效性：

```text
yDoc.getMap('blocks') : Y.Map<YBlock>
├── "root-id"   → { id, flavour: "root", nodeType: "root", props: Y.Map, meta: Y.Map, children: Y.Array<string> }
├── "block-a"   → { id, flavour: "paragraph", nodeType: "editable", props: Y.Map, meta: Y.Map, children: Y.Text }
├── "block-b"   → { id, flavour: "table", nodeType: "block", props: Y.Map, meta: Y.Map, children: Y.Array<string> }
└── "block-c"   → { id, flavour: "image", nodeType: "void", props: Y.Map, meta: Y.Map }
```

- **`editable` 块**：`children` 为 `Y.Text`，承载带属性的富文本 Delta 与长度为 `1` 的行内 Embed 对象。
- **`block` / `root` 容器块**：`children` 为 `Y.Array<string>`，仅存储直接子块的稳定 ID（由 `generateId()` 生成）。
- **`void` 原子块**：无 `children`，内容完全由 `props` 表达（如图片、公式、附件、网页嵌入、动态物料卡片）。

### 2. 无 DOM 只读图 `BlockModelGraph`

`doc.model` 通过监听 `yBlockMap.observeDeep` 实时维护 `parentById`、`childrenById`、`siblingIndexById` 与单调递增的 `structureRevision`，对外发射：

- `structureChange$`：新增/删除可达块、受影响父块与受影响根块 ID；
- `contentChange$`：区分 `'text'` 与 `'props'` 的内容变更；
- `textChange$`：纯文本与行内属性变更。

选区、输入规划器、权限校验、表格坐标网格（`TableModelGrid`）、浮动对象索引与虚拟渲染全部直接读取 `BlockModelGraph`，完全不依赖块组件是否已挂载。

### 3. 撤销重做、媒体上传与独立区域组合

- **撤销与选区绑定**：`DocUndoManager` 将 `RelativeSelectionBookmark`（基于 `Y.RelativePosition`）直接挂载在 Yjs `StackItem.meta` 上；Undo/Redo 弹出栈项时由 `SelectionHistoryRestorer` 精确恢复选区与持续输入格式，即使内容栈发生合并或截断也不会漂移。
- **文档级上传聚合根 `DocUploadManager`**：所有媒体块在写入 Yjs 前自动剥离 `localObjectURL`，零 `blob:` 污染协同文档；上传状态通过 `Awareness` 发送端单调 `beat` 心跳 + 接收端超时巡检同步，并与虚拟滚动卸载解耦。
- **独立区域组合 `DocumentCompositionSession`**：支持将共享 `sharedDoc` 与宿主私有区域 JSON 组合成独立 `editorDoc`，跨区写入整次拦截、Undo 按归属隔离。

---

## 块系统与对象能力体系

### 1. 四类节点与 Schema 声明

| `nodeType` | 语义 | 组件基类 | 典型内置 Flavour |
|-----------|------|---------|-----------------|
| `root` | 文档根节点 | `BaseBlockComponent` | `root` |
| `editable` | 含行内富文本 `Y.Text`，无子块 | `EditableBlockComponent` | `paragraph`、`ordered`、`bullet`、`todo`、`blockquote`、`code`、`caption`、`mermaid-textarea`、`word-art` |
| `void` | 无子块、无行内文本 | `BaseBlockComponent` | `divider`、`page-divider`、`image`、`video`、`audio`、`attachment`、`bookmark`、`embed`、`formula`、`sticker`、`weather`、`date-card`、`person-card` |
| `block` | 容器块，含子块列表 | `BaseBlockComponent` | `callout`、`columns`、`column`、`table`、`table-row`、`table-cell`、`shape`、`text-box`、`mermaid`、`object-group`、`placement-layout` |

::: info 重要建模约定
- **标题（H1–H4）不是独立的 Block Flavour**，而是 `paragraph` 块上的 `props.heading` 属性。
- **111 种原生几何图形**均归属 `shape` 块的不同图形种类，而非 111 个独立 Flavour。
- **`page-divider`** 声明了 `metadata.rootOnly: true`，只能作为 `root` 的直属子块插入。
:::

### 2. 统一对象布局、尺寸与格式域

BlockCraft 在文档流之外内置完整的自由排版对象子系统：

- **`BlockPlacementManager`**：支持流式（`relative`）与绝对定位浮动层（`placement-layout`：衬底/浮于文字上方）及固定像素组合（`object-group`）。
- **`BlockObjectSizingManager`**：以相对根内容区宽度的比例 `wr` 与宽高比 `ar` 持久化响应式尺寸，兼容旧像素字段。
- **`BlockObjectFormatManager`**：统一管理形状、文本框与艺术字的几何轮廓、填充（含渐变与行内 `t:fill`）、描边、阴影和 `textAutoFit: 'resize-shape'` 内容自适应。
- **`ObjectSelectionController`**：可选的无 UI 模型对象目录与遍历/定位控制器，不要求视图挂载。

---

## 行内富文本引擎：`ScrollBlot` 与 `InlineRuntime`

BlockCraft 自研可控的行内 Blot 树，位于 `framework/block-std/inline/`：

```text
Y.Text (唯一事实源)
  → toDelta()
  → DocumentRevisionManager.projectInlineDeltas() (按相对区间叠加临时修订归因，不写 Yjs)
  → InlineRuntime.applyDelta(ops) [增量修补优先] / render(deltas) [一致性兜底重建]
  → ScrollBlot 树
      ├── TextBlot   (文本 + 行内属性，length = text.length)
      ├── EmbedBlot  (行内 Embed：mention / latex / inline-image / inline-shape 等，length = 1)
      ├── CursorBlot (临时 IME 零宽占位，length = 0)
      └── BreakBlot  (段末换行锚点，length = 0)
  → DOM (<div class="edit-container"> 内含 <c-element> / <c-text>)
```

- **增量修补 + 一致性自检**：日常输入走 `O(delta)` 的 `applyDelta(ops)` 局部修补 DOM；每次修补后核对 Blot 树与 `Y.Text` 的一致性，仅在检测到异常漂移时回退到全量 `render()`。
- **双向坐标映射**：`InlinePositionMapper` 维护 UTF-16 模型偏移量与 DOM `(node, offset)` 的精确双向映射，支持 UAX #29 字素簇边界。
- **行内左右环绕**：行内图片、形状、艺术字、贴纸统一收口为贴边原生 CSS `float: left / right`（`inline-float-layout.ts`），与 `SnapshotViewer` 和分页打印同构。
- **代码块逻辑行引擎（`CodeInlineRuntime`）**：基于 Shiki 按 64 行检查点增量分词并持久包裹 `<c-line>` 逻辑行容器，行号完全由 CSS counter 渲染，且行首组合输入通过零长 `CursorBlot` 租约稳定 Chromium 多轮中文候选。

---

## 模型优先选区系统：`SelectionManager`

`BlockSelection` 是不可变的双端点（`anchor` / `head`）模型，原生 DOM `Selection` 仅是其派生视图。支持五种判别联合端点类型：

| 端点类型 (`type`) | 语义与适用场景 |
|------------------|---------------|
| `text` | 可编辑块内部行内文本的 UTF-16 字符偏移（`offset`） |
| `selected` | 整块选中态（void 块、容器块、浮动对象或组合） |
| `gap` | 块前后边缘的零宽折叠光标（`side: 'before' \| 'after'`），输入或回车可直接在相邻位置插入新段落 |
| `boundary` | 容器或根节点内部的直接子块边界槽位（`index: 0..childrenLength`），用于跨块选择与批量替换 |
| `table-cell` | 表格矩形单元格区域选区（`tableId` + `blockId`），经无 DOM 的 `TableModelGrid` 自动展开合并单元格闭包 |

核心保障机制：
- **模型优先提交**：所有编程式选区写入均先同步发布 `BlockSelection`，再经 `SelectionSurfaceAdapter` 投影到原生 DOM Range（保留真实选区方向），避免 Safari/WebKit 抢先改写选区。
- **语义作用域（`SelectionScopePolicy`）**：通过 `document`、`table`、`columns`、`container`、`transparent` 约束跨容器选择边界（例如跨分栏选区不强行跨栏合并文本）。
- **原生输入岛隔离**：焦点进入块内表单控件（`input`、`textarea`、`select` 或 `data-bc-native-input`）时，自动清空编辑器选区并完全放行浏览器原生输入。
- **远端协同对账**：`RemoteSelectionReconciler` 借助 `Y.RelativePosition` 活体书签在远端事务合入后自动重算光标，无需反查 DOM。

---

## 故障安全输入与中文 IME 管线

```text
beforeInput / keydown / compositionstart
  → UIEventDispatcher 路由至 InputTransformer
  → 事件适配层：读取 live BlockSelection 或归一化 StaticRange
  → 纯模型规划器 (selection-edit-plan.ts)：零 DOM 读取，生成短生命周期 SelectionEditPlan
  → 权限预检 (readonly-write-footprint.ts)：校验整次写入足迹与块锁 / 组合归属
  → 执行器：开启 Yjs 事务写入 + 记录 Undo 书签 + 提交目标光标配方
  → Yjs Observe → InlineRuntime.applyDelta() 刷新视图
```

- **Fail-Closed 强拦截**：如果选区失效、块已删除、目标含只读锁或计划不受支持，输入层**必先调用 `preventDefault()` 并清空选区**，绝不放任原生 `contenteditable` 直接改写 DOM。
- **确定性中文 IME（`CompositionSession`）**：
  - 在 `compositionstart` 捕获相对锚点；若起点为 `gap` / `boundary` / `table-cell` / 整块选中，先物化目标段落并将**结构物化与最终 `compositionend` 文本提交合并入同一个 `DocUndoManager` 捕获组**，即便用户在输入法候选框停留超过 Undo 合并窗口，一次撤销也能原子回退。
  - 与 `TypingFormatState`（持续输入格式）和 `props.textDefaults`（段落默认字符外观）无缝协同；在修订追踪模式下，一次 IME 提交自然沉淀为一条原子修订记录。
  - 选中绝对定位浮动对象时，由 `BlockPlacementManager.isAbsoluteObjectSelection()` 实施输入隔离：拦截文字输入/IME 防止误建段落，同时保留 `Delete/Backspace` 删除与方向键 `1px` 微调。

---

## 三层事件分发、插件体系与五档编辑体验

### 1. 三层事件冒泡（`UIEventDispatcher`）

编辑器 DOM 事件在内部按严格顺序冒泡分发，任一处理器返回 `true` 即消费并终止传播：

1. **Block 级**：命中块组件实例上通过 `@EventListen` 声明的处理器；
2. **Flavour 级**：插件按特定块 flavour 注册的处理器；
3. **Global 级**：全局插件处理器与 `@BindHotKey` 快捷键（`shortKey` 自动在 macOS 映射为 `Cmd`、Windows/Linux 映射为 `Ctrl`）。

### 2. 插件契约与五档体验预设（`EDITOR_EXPERIENCES`）

- 每个 `DocPlugin` 遵循对称的 `init()` / `destroy()` 生命周期，可独立声明 `defineInteractionConfig()` 暴露类型化开关。
- 框架统一定义五档稳定交互体验（`focus`、`light`、`mixed`、`layout`、`design`），宿主只需设置 `interaction: { experience: 'light' }` 或调用 `doc.interaction.setExperience(...)` 即可按需协调各工具栏、对象抓手与悬停控件，并支持宿主逐字段稀疏覆盖。

---

## 延伸阅读

- **大文档虚拟渲染与稀疏分页**：阅读 [大文档虚拟渲染设计](./virtual-rendering)
- **主题变量、视图缩放与实时分页**：阅读 [主题定制、缩放与分页](./theming)
- **实时协同、文档级上传与修订追踪**：阅读 [实时协同、上传与修订](./collaboration)
- **零框架独立子包（纯 Node / React / Vue / 原生 DOM）**：阅读 [跨框架与纯 Node 子包总览](../standalone/overview)
- **受控文档 Agent 与随包 AI 技能库**：阅读 [AI 技能包与 Document Agent](../ai/overview)
