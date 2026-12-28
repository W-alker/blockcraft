# 大文档虚拟渲染设计

BlockCraft 面向数千至上万块的长文档，在 `packages/editor/framework/modules/virtualization/` 中实现了**模型优先的根级子块窗口化虚拟渲染**（Model-First Root-Child Windowing）。

该能力默认关闭，由宿主通过 `DocConfig.virtualization` 按需启用；启用后无需改动业务块的数据模型、协同协议或大多数插件逻辑。

## 核心设计原则

1. **模型全量常驻，视图按需挂载**
   Yjs（`doc.yBlockMap`）与只读模型图 `BlockModelGraph`（`doc.model`）始终保持全量完整，任何块的存在性、父子路径、属性、文本长度与 Delta 都可在未挂载 DOM 的情况下以模型 API 直接读取。`DocVM`（稀疏根模式 `_sparseRoot`）仅挂载当前视口及持有租约的根级子块组件。
2. **根级直属子块为基本窗口单位，浮动层例外**
   普通容器子树（如 `table`、`callout`、`columns`）以整个根级直属子块为原子单位进行挂载、保留（retain）或销毁；唯一例外是根级 `placement-layout` 浮动层，其直属绝对定位对象通过独立的区间树按对象粒度虚拟化。
3. **基于投影高度而非块数量的视口预算**
   视口窗口与预渲染缓冲区（`overscanViewports`）按**投影像素高度**而非“块个数”计算，避免少量超大表格或媒体块导致 DOM 体积失控。
4. **可插拔的垂直布局投影与故障自动降级**
   连续流式布局与稀疏分页视图共用同一套 `VerticalLayoutProjection` 查询边界；如发生连续对账异常，框架自动清除占位器并降级为完整渲染，防止编辑器白屏。

---

## 整体架构与模块协作

```text
Y.Doc / yBlockMap (唯一事实源)
└── BlockModelGraph (doc.model: structure / content 事件)
    └── RootVirtualizationManager (协调中枢 · 选区挂载适配器)
        ├── 几何与投影层
        │   ├── HeightMap (Fenwick 树) + RootContinuousHeightModel
        │   ├── model-height-estimator (零 DOM 模型估算)
        │   ├── HeightObserver (ResizeObserver + 缩放归一)
        │   └── Continuous / 自定义 VerticalLayoutProjection (分页)
        ├── 窗口与所有权层
        │   ├── PinRegistry + mergeToSegments + SpacerLayer
        │   ├── RootVirtualizationWindow (稳态滚动跳过)
        │   ├── ScrollAnchor (禁用原生 overflow-anchor)
        │   └── AbsolutePlacementVisibilityIndex (浮动层区间树)
        ├── 增强与观测层
        │   ├── RootIdlePrefetchController (近场 + 远场扫测)
        │   ├── RootBlockNavigationController (居中校正)
        │   └── RootVirtualizationDiagnostics (只读快照)
        └── 视图输出
            └── DocVM (mount / retain LRU / destroy) + Spacer
```

### 核心模块职责清单

| 模块 | 源码位置 | 核心职责 |
|------|---------|---------|
| `RootVirtualizationManager` | `root-virtualization-manager.ts` | 统一持有根块顺序索引、唯一 `HeightMap`、投影切换、视图租约、单帧 RAF 对账与故障降级 |
| `HeightMap` | `height-map.ts` | 基于 `Float64Array` 的树状数组（Fenwick Tree），高度更新、前缀偏移与偏移反查均为 `O(log N)` |
| `RootContinuousHeightModel` | `root-continuous-height-model.ts` | 维护连续高度来源（`estimated` / `measured` / `stale`）、块语义缓存与投影切换期间的估算日志回放 |
| `model-height-estimator` | `model-height-estimator.ts` | 零 DOM 读取的纯模型高度估算器（Schema 自定义估算 → 对象尺寸 → 富文本排版/行内环绕图 → 表格分层抽样） |
| `HeightObserver` | `height-observer.ts` | 基于 `ResizeObserver` 测量已挂载根块到下一兄弟节点的布局步距（layout stride），并按 `doc.viewScale.geometryScale` 归一化 |
| `PinRegistry` | `pin-registry.ts` | 将多个独立挂载来源（选区、投影、导航、块租约、全量租约、近场预取）归并为一个有序索引集合 |
| `mergeToSegments` / `ProjectionSpacerLayer` | `segment-merger.ts` / `spacer-layer.ts` | 将视口区间与 Pin 索引合并为连续渲染段（`RenderedSegment`），仅为未挂载间隙维护轻量的 `.bc-virtual-spacer` |
| `RootVirtualizationWindow` | `root-virtualization-window.ts` | 缓存上一次已提交的 DOM 窗口快照；纯滚动帧命中相同窗口时直接跳过组件、Observer、Spacer 与 `viewChange$` 同步 |
| `AbsolutePlacementVisibilityIndex` | `absolute-placement-visibility-index.ts` | 为根级 `placement-layout` 构建静态区间树（`BandTree`），按对象粒度虚拟化固定尺寸浮动对象，并保持自适应文本对象常驻 |
| `RootIdlePrefetchController` | `root-idle-prefetch-controller.ts` | 可选的浏览器空闲期几何预热（近场 1 视口预取 + 全局距离扫描测量），自带时间预算与交互暂停保护 |
| `RootBlockNavigationController` | `root-block-navigation-controller.ts` | 支撑 `doc.navigateToBlock(blockId)` 的稳定 ID 居中跳转、临时 Pin 与有界帧校正 |
| `RootVirtualizationDiagnostics` | `root-virtualization-diagnostics.ts` | 只读生成带签名哈希与 revision 的 `VirtualDocumentSnapshot`，供性能分析与调试台消费 |

---

## 宿主配置与 Schema 契约

### 1. 启用与配置 `VirtualizationConfig`

在初始化 `BlockCraftDoc` 时传入 `virtualization` 选项即可启用：

```typescript
const doc = new BlockCraftDoc({
  // ...基础配置
  virtualization: {
    enabled: true,
    idlePrefetch: false,          // 默认关闭；设为 true 可在空闲期预热安全文本块几何
    overscanViewports: 1,         // 上下各预渲染 1 个视口高度（总窗口 = 3 个视口高度）
    segmentMergeGap: 2,           // 稀疏 Pin 之间允许顺带合并的未挂载块数上限
    retainedViewLimit: 12,        // 离屏后保留在内存中的根级组件 LRU 上限
    estimatedHeights: {           // 首次测量前的按 flavour 兜底高度（默认 48px）
      paragraph: 32,
      table: 240,
      code: 180,
    },
    resolveViewRetention: ({ flavour }) =>
      flavour === 'custom-player' ? 'keep-alive' : undefined,
  },
});
```

#### 参数默认值与边界约束

| 配置项 | 默认值 | 说明 |
|--------|--------|------|
| `enabled` | `false` | 是否启用根级子块虚拟渲染 |
| `idlePrefetch` | `false` | 是否启用浏览器空闲期的投机预热（仅对声明安全的文本块生效） |
| `overscanViewports` | `1` | 按**投影视口高度**计算的上下缓冲倍数；接近文档首尾时，一侧未用完的预算会自动转移到另一侧 |
| `segmentMergeGap` | `2` | 两个渲染段之间间隔不超过该块数、且间隙高度不超过 `0.25 × viewportHeight` 且当前无 idlePrefetch Pin 时自动合并，减少碎片 Spacer |
| `retainedViewLimit` | `12` | 根块离开渲染窗口后先进入 `retain` 缓存（保留 `ComponentRef` 但脱离 DOM），超出上限按 LRU 销毁最早条目 |
| `estimatedHeights` | `{}` | 各 flavour 测量前的兜底估算高度；未配置时兜底为 `48px` |
| `resolveViewRetention` | `undefined` | 宿主动态覆写 Schema 的 `viewRetention` 策略（返回 `'virtual'` 或 `'keep-alive'`） |

### 2. Schema 级虚拟化能力声明

自定义 Block 可在 `schema.metadata.virtualization` 中声明三项可选能力：

```typescript
export const CustomChartBlockSchema: IBlockSchemaOptions<CustomChartModel> = {
  flavour: 'custom-chart',
  nodeType: BlockNodeType.void,
  component: CustomChartBlockComponent,
  createSnapshot: /* ... */,
  metadata: {
    version: 1,
    label: 'Chart',
    virtualization: {
      // 1. 纯模型高度估算：同步、确定、禁止读取 DOM 或发网络请求
      estimateHeight: ({ props, fallbackHeight }) =>
        typeof props.height === 'number' ? props.height : fallbackHeight,

      // 2. 视图保留策略：'virtual'（默认可卸载）或 'keep-alive'（挂载后常驻直至删除/销毁）
      viewRetention: 'keep-alive',

      // 3. 空闲预热白名单：仅无副作用且可随时取消重建的纯文本块才允许声明 'safe'
      // speculativeMount: 'safe',
    },
  },
};
```

::: tip 排版指标同步（`layoutMetrics`）
纯模型估算器在估算阶段绝不读取 `getComputedStyle`。文档默认在初始化时读取一次基础字号与行高，也可由宿主通过 `DocConfig.layoutMetrics` 显式传入。如果运行时动态修改了 `--bc-fs` / `--bc-lh`，请调用 `doc.updateLayoutMetrics({ baseFontSize, lineHeight })` 或 `doc.refreshLayoutMetrics()` 刷新连续与稀疏分页投影。
:::

---

## 核心运行机制深潜

### 1. 纯模型高度估算与实测修正（`HeightMap` + `HeightObserver`）

在块尚未挂载为真实 DOM 前，框架按以下优先级计算其初始投影高度：

1. **零高度直通**：`placement-layout` 根层或被修订系统隐藏（`revisions.getBlockPresentation(id).hidden`）的块直接记为 `0px`。
2. **Schema 自定义估算**：调用 `schema.metadata.virtualization.estimateHeight(context)`（内置 `shape` 与 `word-art` 即通过此钩子返回归一化后的固定高度）。
3. **响应式对象尺寸**：调用 `doc.objectSizing.resolve(flavour, props)`（如 `image` / `video` 等持久化 `wr/ar` 的媒体块）并累加子块估算高度。
4. **可编辑文本块排版估算**：结合 `baseFontSize`、`lineHeight`、段前/段后距（`psb` / `psa`）、行内字号与左右环绕图片排斥几何进行行数估算。
5. **表格有界分层抽样**：故意**忽略**历史 `table-row.props.height` 字段（其在连续/分页双模式下不稳定），而是对最多 **96 行 × 每行 24 格 × 每格 12 子块**进行分层抽样，以 `O(1)` 的 `Y.Text.length` 估算折行并采用 10% 截尾均值推算整表高度；常规单元格文字输入不会反复重算未挂载表格的估算值。
6. **兜底高度**：回退到 `estimatedHeights[flavour]` 或 `48px`。

当块挂载到视口后，`HeightObserver` 接管真实高度测量：

- **布局步距（Layout Stride）优先**：优先测量 `nextSibling.top - target.top` 并除以 `doc.viewScale.geometryScale`，自然囊括块间外边距（`segmentGap`），回退时再读 `borderBoxSize` / `contentRect`。
- **防抖与跨复用去重**：在 `WeakMap<Element, number>` 中按 DOM 元素记住上次上报步距；元素从 `retain` 缓存重新挂回 DOM 时，漂移 ≤ `0.5px` 的重复上报会被直接抑制。
- **Fenwick Tree 增量更新**：`HeightMap.update(index, height)` 以 `O(log N)` 更新前缀和，`findIndexByOffset(offset)` 通过二进制倍增在 `O(log N)` 内定位视口起止块，无需扫描整篇文档。

### 2. 滚动锚点防跳动与防原生双倍补偿

当视口上方的未挂载块因估算修正、远端协同插入或投影切换导致高度变化时，框架通过 `scroll-anchor.ts` 稳定视口视觉位置：

1. 在提交高度变化或结构变更前，捕获当前视口顶部对应根块的稳定锚点 `{ blockId, relativeOffset }`（优先使用真实挂载宿主元素的相对视口偏移）。
2. 若原锚点块在结构变更中被删除或替换，自动向上优先寻找最近的存活兄弟块，避免原地块转换把滚动条向下拉偏。
3. 连续虚拟渲染启用期间，框架自动通过 `acquireOverflowAnchorNone(scrollContainer)` 临时关闭浏览器原生 CSS `overflow-anchor`，防止浏览器在框架已完成 `scrollTop` 补偿后再做一次重复补偿；切换到分页模式或降级全量渲染时自动恢复宿主原有策略。

### 3. 多源挂载租约（`PinRegistry`）与视口对账

单帧 RAF 对账（`reconcileFrame`）将“当前视口范围”与所有活动 Pin 合并为最小挂载段集合：

| Pin 来源标识 | 持有者 | 释放时机 |
|-------------|--------|---------|
| `selection` | `SelectionManager` | 仅 Pin 选区首尾端点所在的直属根块（以及根边界选区的相邻块），**中间跨块内容保持虚拟化** |
| `projection` | `SelectionProjectionMountAdapter` | 选区投影完成或新选区替换时释放 |
| `block-navigation` | `RootBlockNavigationController` | 目标块居中稳定（2 帧误差 < `1px`）或达 8 帧上限后释放 |
| `block-view-leases` | `acquireBlockViewLease(blockIds)` / `keep-alive` | 宿主调用返回的幂等 release 函数，或 `keep-alive` 块被删除/销毁时释放 |
| `full-document-view` | `acquireFullDocumentViewLease()` | 默认分页模式或全量 DOM 需求方释放租约时解除 |
| `idle-prefetch-near` | `RootIdlePrefetchController` | 滚动进入视口交接所有权，或交互暂停/失效时释放 |

**稳态滚动零抖动优化**：普通滚动触发 `schedule(false)`（不递增 `reconcileInvalidationRevision`）。对账时先执行 `O(log N)` 视口范围计算；若解析出的投影版本、渲染段、可见浮动对象与已挂载/保留集合与 `RootVirtualizationWindow` 上一帧完全一致，则直接短路返回，不触碰 Angular 组件树、`ResizeObserver`、Spacer DOM 或 `viewChange$`。

### 4. 选区、输入法（IME）与程序化导航协同

- **跨万块全选不卡顿**：长选区仅 Pin 首尾 2 个根块维持原生 DOM Range 锚点；复制、`getSelectedText()`、批量格式修改、`.selected`/`.focused` 样式投影均以 `BlockModelGraph` 为依据，随滚动增量渲染新进入视口的选中片段。
- **IME 组合输入安全**：原生中文/日文 IME 组合期间，`DocVM` 延迟执行稀疏根 DOM 重排，待 `compositionend` 时由 `settleCompositionView()` 统一收敛，防止浏览器输入法候选态被中断。
- **无感跳转 `doc.navigateToBlock(blockId)`**：无论是否启用虚拟化，宿主都统一调用 `doc.navigateToBlock(blockId)`。虚拟化开启时，控制器先临时 Pin 目标根块、按投影偏移粗跳并挂载目标（若是浮动对象则同步挂载对应对象），随后在最多 8 个动画帧内按真实 `getBoundingClientRect()` 居中校正，不改变当前选区与焦点。

### 5. 根级浮动对象（`placement-layout`）独立虚拟化

根级 `placement-layout` 内的对象可能分布在任意纵向坐标上，无法沿用流式顺序窗口，因此由 `AbsolutePlacementVisibilityIndex` 独立处理：

- **纯模型区间树**：按对象的 `position.y`、解析高度/宽度以及 `rotation` 旋转后的纵向包围盒构建平衡区间树（`BandTree`），滚动查询无需扫描模型或读取 DOM。
- **固定尺寸按需挂载**：视口上下各加 1 个视口高度的 overscan，命中区间的固定对象独立挂载，离屏后直接销毁（不在浮动层内部建立第二套无限缓存）。
- **自适应文本对象常驻**：声明了 `textAutoFit: 'resize-shape'` 的文本框/艺术字（以及包含自适应成员的 `object-group` 组合）从初始化起常驻，以保证内容高度驱动的自然测量一致；隐藏修订对象不进入常驻集。

### 6. 空闲期投机预热（`idlePrefetch: true`）

开启 `idlePrefetch: true` 后，`RootIdlePrefetchController` 通过 `IdlePrefetchScheduler`（`150ms` 静默延迟 + `requestIdleCallback` 截顶 `4ms` 切片，无 `requestIdleCallback` 环境自动降级为短预算定时器）分两条车道静默校正未访问块的真实高度：

1. **近场车道（Near Lane）**：优先按最近滚动方向预挂载视口前缘 1 个视口高度内的合格根块；用户滚入该区域时直接无缝交接给视口所有权（计入 `hits`）。
2. **远场扫测车道（Sweep Lane）**：近场预热完成后，按距离视口最近的投影像素距离向双向扫描剩余未测量合格根块，通过临时租约挂载 → 等待真实高度测量确认 → 立即卸载并销毁组件（不占用 `retainedViewLimit` LRU 缓存）。

**严格安全边界**：

- **白名单准入**：仅直属根级、无子块、纯文本（无行内 Embed 对象）、非 `keep-alive` 且 Schema 显式声明 `speculativeMount: 'safe'` 的块可参与（内置审计通过的 6 类块：`paragraph`、`ordered`、`bullet`、`todo`、`blockquote`、`caption`）。表格、媒体、iframe、容器块全部排除，应使用 `estimateHeight()`。
- **预算与熔断**：每次空闲切片最多启动 1 个根块；单次静默周期最多处理 **32 个根块**或累计 **100ms** 同步挂载耗时；任意 flavour 单次挂载耗时超过 **8ms** 即在本会话内加入拒绝列表（`deniedFlavours`）；连续失败 **3 次**仅熔断当前文档的 `idlePrefetch`，不影响主虚拟渲染。
- **交互即时让路**：滚动、键盘/输入、`compositionstart`、指针按下/拖拽、导航、页面隐藏/失焦、字体加载均会立即暂停调度；内容、结构、宽度、分页、主题、缩放或 `layoutMetrics` 变更会自动递增测量纪元（epoch），丢弃过时结果。

---

## 与分页视图的协同及故障降级

### 1. 默认分页与稀疏分页（`experimentalSparseView`）

- **默认分页模式**：`PaginationPlugin` 调用 `doc.virtualization.acquireFullDocumentViewLease()` 持有全文档视图租约，确保所见即所得的精确分页排版。
- **实验性稀疏分页**：传入 `PaginationPlugin({ experimentalSparseView: true })` 且文档已启用虚拟化时，分页控制器通过包内通道向 `RootVirtualizationManager` 注册独占的自定义 `VerticalLayoutProjection`：
  - 注册与解除时分别在旧坐标系捕获滚动锚点、在新坐标系恢复，避免切换分页跳动；
  - 激活期间断开连续布局的 `HeightObserver`，保证分页间隙（page gap）绝不污染连续 `HeightMap`；
  - 滚动与窗口差量同样保持 `O(log N)` 投影查询，千块文档可将挂载根块数维持在个位数；
  - 当稀疏布局尚未达到精确态（`exact === false`）时，打印与 PDF 导出仍自动走完整只读重排，绝不消费不精确的稀疏状态。

### 2. 分级故障降级与只读诊断

- **自定义投影保护**：自定义投影校验连续失败 **3 次**（`MAX_CUSTOM_PROJECTION_FAILURES = 3`）时，自动卸载自定义投影并退回连续虚拟渲染，而非盲目全量挂载。
- **全量渲染兜底**：核心对账连续抛出异常 **3 次**（`MAX_RECONCILE_FAILURES = 3`）时，自动进入 `fullMountFallback`：清除全部 Spacer、断开 `HeightObserver`、暂停空闲预热、修复根顺序并挂载全量根块，同时通过 `doc.messageService.warn('虚拟渲染异常，已切换为完整渲染')` 提示宿主。
- **受控块视图租约**：若宿主插件或导出流程需要临时访问某些离屏块的真实 DOM，可调用 `doc.virtualization.acquireBlockViewLease(blockIds)` 或 `doc.virtualization.acquireFullDocumentViewLease()`，使用完毕后调用返回的幂等释放函数即可归还虚拟化控制权。
- **只读诊断快照**：内部性能调试工具可通过 `doc.virtualization.captureIdlePrefetchDiagnostics()` 获取有界遥测计数、事件轨迹环形缓冲以及包含每个根块 `heightState`（`estimated` / `measured` / `stale`）与 `viewState`（`unmounted` / `retained` / `mounted` / `near` / `sweep` / `viewport`）的 `virtualDocument` 快照。
