# BlockCraft Migration Guide

> **Version adaptation reference.** Each entry documents a framework change that affects external consumers — including breaking API changes, deprecations, removed exports, behavior changes, and any rename/move that downstream code might depend on.
>
> Last updated: 2026-12-30 | Tracks `@ccc/blockcraft` npm releases.

## 未发布（minor）— 图片块非破坏性弹窗裁剪与裁剪图预览/下载（2026-12-30）

- Severity: minor（`ImageBlockModel['props']` 新增可选字段 `crop?: ImageCropInsets | null`，`@ccc/blockcraft/snapshot-viewer/specs` 新增裁剪纯规范导出，新增 CSS 变量 `--bc-image-ar` 及可选裁剪弹窗主题变量，`ImgToolbarPlugin` 新增居中弹窗裁剪与裁剪图预览/下载导出，基类 `DocFileService.downloadAttachment` 兼容解包本地 `objectURL`；旧文档与未裁剪图片完全兼容，无需迁移）。
- What changed / Why:
  - **纯规范与模型投影**：在 `snapshot-viewer/specs/image/image-crop.ts` 新增零框架依赖的裁剪归一化与 CSS 视口计算工具，在 `ImageBlockModel['props']` 新增可选 `crop?: ImageCropInsets | null`；`ImageBlockComponent` 与 `SnapshotViewer` 共享 `.img-wrapper[data-bc-image-cropped] > .img-crop-viewport > img` 纯视图投影，图片块本身不耦合任何裁剪交互状态，重传替换图片时自动清理 `crop: null`。
  - **插件化居中弹窗裁剪**：在 `ImgToolbarPlugin` 内新增「裁剪图片」动作按钮（使用 `@cses/ui/icon` `crop` 图标，无持久高亮态），由 `ImageCropController` 经 `@cses/ui/modal` 的 `CsModalService` 打开居中弹窗 `bc-image-crop-dialog`（固定完整原图 + 8 手柄 + 飞书式拖框 + 保留区域百分比 + 「恢复原图」+ 图片加载/失败门禁与 `naturalAr` 校准），点击「确定」单事务提交并保留用户缩放比例，在只读切换、外部源图或裁剪变更、块或文档销毁时自动关闭不落盘。
  - **真实裁剪像素预览与下载**：已裁剪图片双击放大预览与工具栏下载通过 `renderCroppedImageBlob` 输出真实裁切后的图像（对 `http(s):` 显式使用 `{ mode: 'cors', cache: 'no-store' }` 绕过无 `Vary: Origin` 对象存储在 WKWebView/Chromium 中被 `<img>` 写入的非 CORS 缓存，并按实际 `canvas.toBlob` 的 `blob.type` 对齐扩展名）；预览传入可读标题与 `hidden` 回收回调，基类 `DocFileService.downloadAttachment` 支持解包 `isLocalObjectURL`。
- New APIs:
  - `@ccc/blockcraft/snapshot-viewer/specs`：`ImageCropInsets`、`CroppedImgCss`、`ZERO_IMAGE_CROP`、`MIN_CROP_SPAN_RATIO`、`clampImageCropUnit`、`roundImageCropInset`、`normalizeImageCrop`、`isImageCropped`、`areImageCropsEqual`、`computeCroppedImgCss`
  - `ImageBlockModel['props'].crop?: ImageCropInsets | null`
  - `plugins/img-toolbar`：`ImageCropController`、`computeCroppedImageDimensions`、`renderCroppedImageBlob`、`ImageCropDialogComponent`
- Affected ai-skills files: `blockcraft-block.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-theme.md`、`MIGRATIONS.md`。

## 未发布（minor）— 统一修订模式与只读 Diff 契约及样式，并新增 `@ccc/blockcraft/snapshot-diff` 二级子包（2026-12-29）

- Severity: minor（扩展 `RevisionBlockPresentation['kind']` 支持 `'modify' | 'move' | 'replace'` 并新增 `active` / `placeholder` 字段；`DocumentRevisionManager` 新增只读外部呈现覆盖 API `setExternalPresentation` / `clearExternalPresentation` / `setActiveBlock`；`BaseBlockComponent` 新增 `[attr.data-bc-revision-active]` / `[attr.data-bc-revision-placeholder]`；`RevisionReviewUiController` 同步联动聚焦环；抽离单一修订/Diff 样式表 `themes/components/revision-diff.scss`；新增零 Angular / 零 Yjs 二级入口 `@ccc/blockcraft/snapshot-diff`；向后兼容，无破坏性变更）。
- What changed / Why:
  - 此前修订模式样式散落在 `themes/base.scss` 内，且只读快照/历史 Diff 缺少统一的属性契约与只读挂载通道，容易导致业务方在只读 `BlockCraftDoc` 上用 `setAttribute` 覆写 `data-bc-revision-*` 时与 `BaseBlockComponent` 宿主绑定冲突或另起两套 Diff 样式。
  - **三端统一收口**（实时修订模式 + 只读 `BlockCraftDoc` 历史 Diff + 静态 `SnapshotRenderEngine`）：
    1. **单一属性契约（`@ccc/blockcraft/framework/model`）**：新增 `INLINE_REVISION_ATTRS`（`a:data-bc-revision-ids/kind/state`）与 `RevisionPresentationKind`（`'insert' | 'delete' | 'modify' | 'move' | 'replace' | 'boundary'`），由 `framework/revision/attribution-adapter.ts`、`snapshot-viewer/specs/code/color-merge.ts`、`DocumentRevisionManager`、`BaseBlockComponent` 与 `@ccc/blockcraft/snapshot-diff` 共同消费。
    2. **修订模式原生承载只读外部 Diff**：`DocumentRevisionManager` 新增 `setExternalPresentation(entries)` / `clearExternalPresentation()` / `setActiveBlock(blockId)`（零 Yjs CRDT 写入，自动通过 `BaseBlockComponent` 宿主绑定呈现并兼容大文档虚拟滚动重载，`hasTextRevisions()` 同步放行代码块 Shiki + 行内修订合并）；`RevisionReviewUiController` 打开/关闭批注弹层时同步调用 `setActiveBlock()`，让在线修订模式共享同一套 `[data-bc-revision-active="true"]` 聚焦环。
    3. **单一修订/Diff 样式表**：将 `base.scss` 原有修订样式与 `modify/move/replace`、`active` 聚焦环、删除占位卡、属性微胶囊（`.bc-revision-meta` / `.bc-revision-pill`）及静态代码块 Diff 合并为 `packages/editor/themes/components/revision-diff.scss`（由 `themes/base.scss` 引入，100% `--bc-*` / `--bc-revision-*` 令牌驱动）。
    4. **独立轻量 `@ccc/blockcraft/snapshot-diff` 子包**：提供纯 Node 可运行的 `projectBlockSnapshotDiff` / `mergeRichDeltaWithInlineOps` / `toExternalRevisionPresentation`（支持 `deletedVoidStrategy: 'synthetic-void' | 'placeholder-paragraph'` 安全适配只读 `BlockCraftDoc`），以及 `createSnapshotDiffBlockRenderers`、幂等 `decorateSnapshotDiffDom`（支持 `attributesOwnedByHost: true` 与 `BaseBlockComponent` 零冲突）、`attachSnapshotDiffDecorator` 与 `createSnapshotDiffViewer`。
- New APIs:
  - `@ccc/blockcraft/framework/model`（主入口同步转导出）：`INLINE_REVISION_ATTRS`、`type RevisionPresentationKind`
  - `@ccc/blockcraft`（`framework/revision`）：`ExternalBlockRevisionPresentation`、`DocumentRevisionManager.setExternalPresentation`、`DocumentRevisionManager.clearExternalPresentation`、`DocumentRevisionManager.setActiveBlock`、`RevisionBlockPresentation.active`、`RevisionBlockPresentation.placeholder`
  - `@ccc/blockcraft/snapshot-diff`（主入口 `@ccc/blockcraft` 同步转导出）：
    - `projectBlockSnapshotDiff`、`mergeRichDeltaWithInlineOps`、`toRevisionPresentationKind`、`toExternalRevisionPresentation`、`BC_REVISION_STATE_ATTR_KEY`、`BC_REVISION_KIND_ATTR_KEY`、`SNAPSHOT_DIFF_META_DELETED`、`SNAPSHOT_DIFF_META_DELETED_FLAVOUR`、`SNAPSHOT_DIFF_META_EXCERPT`、`defaultFormatDeletedFlavourTitle`
    - `createSnapshotDiffBlockRenderers`、`decorateSnapshotDiffDom`、`attachSnapshotDiffDecorator`、`defaultFormatSnapshotPropChange`、`findSnapshotDiffBlockElement`、`setSnapshotDiffActiveBlock`
    - `createSnapshotDiffViewer`
    - 类型：`SnapshotBlockDiffOp`、`SnapshotInlineDiffOpType`、`SnapshotInlineDiffOp`、`SnapshotBlockPropDiff`、`SnapshotBlockDiffEntry`、`SnapshotDiffExternalRevisionEntry`、`SnapshotDiffDeletedVoidStrategy`、`SnapshotDiffProjectionOptions`、`SnapshotDiffProjectionResult`、`SnapshotDiffViewMode`、`SnapshotDiffRendererOptions`、`SnapshotDiffDecorateOptions`、`SnapshotDiffDecoratorOptions`、`SnapshotDiffDecoratorHandle`、`SnapshotDiffViewerOptions`、`SnapshotDiffRenderInput`、`SnapshotDiffRenderResult`、`SnapshotDiffViewer`
- Migration Recipe:
  - 只读 `BlockCraftDoc` 场景：先用 `projectBlockSnapshotDiff(targetSnapshot, entries, { deletedVoidStrategy: 'placeholder-paragraph' })` 投影快照，初始化只读 `BlockCraftDoc` 后调用 `doc.revisions.setExternalPresentation(toExternalRevisionPresentation(projected.blockDiffs, projected.placeholderBlockIds))` 与 `attachSnapshotDiffDecorator(container, projected.blockDiffs, { attributesOwnedByHost: true, subscribeViewChange })`，切锚点走 `doc.navigateToBlock(id)` + `doc.revisions.setActiveBlock(id)`。
  - 纯静态无 Angular/Yjs 场景：按需从 `@ccc/blockcraft/snapshot-diff` 引入 `createSnapshotDiffViewer`。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-theme.md`、`MIGRATIONS.md`。

## 未发布（minor）— `DocOverlayService` 下沉文档级浮层通道互斥（`OverlayChannel`）（2026-12-28）

- Severity: minor（新增导出类型 `OverlayChannel`；`IConnectOverlayCreateOptions` / `IGlobalOverlayCreateOptions` 新增可选 `channel?: OverlayChannel`；`DocOverlayService` 新增 `hasActiveChannel(channel)`、`dismissChannel(channel)` 与 `channelDismissed$`；默认不传 `channel` 的浮层行为完全不变，无破坏性变更）。
- What changed / Why:
  - 此前文本浮动工具栏（`FloatTextToolbarPlugin`）与编辑器右键菜单（`ContextMenuPlugin`）的互斥依赖在 `ownerDocument` 上捕获右键事件和全局 DOM 查询 `bc-editor-context-menu`，既与其他瞬态浮动工具栏割裂，也在多编辑器实例下存在文档间串扰与 selector 字符串耦合。
  - **下沉到 `DocOverlayService`**：新增文档级 `OverlayChannel`（`'float-toolbar' | 'context-menu'`）注册与互斥协调。打开 `'context-menu'` 浮层时自动 `dismissChannel('float-toolbar')` 关闭同文档所有瞬态浮动条并通知取消待触发延迟弹窗；`hasActiveChannel('context-menu')` 提供按文档隔离的活跃状态守卫。
  - **插件统一接入**：`ContextMenuPlugin` 声明 `channel: 'context-menu'` 并在右键捕获按下与 `selection.replay()` 前触发 `dismissChannel('float-toolbar')`；`FloatTextToolbarPlugin`（同步补齐外部关闭时的状态清理与每会话独立 `close$`）、`TextMarkerPlugin`、`BgTagNavigationPlugin` 默认浮层与 `InlineLinkExtension` 工具栏统一接入 `channel: 'float-toolbar'`。
- New APIs:
  - `OverlayChannel`（`'float-toolbar' | 'context-menu'`）
  - `IConnectOverlayCreateOptions.channel?: OverlayChannel`
  - `IGlobalOverlayCreateOptions.channel?: OverlayChannel`
  - `DocOverlayService.hasActiveChannel(channel: OverlayChannel): boolean`
  - `DocOverlayService.dismissChannel(channel: OverlayChannel): void`
  - `DocOverlayService.channelDismissed$: Observable<OverlayChannel>`
- Migration Recipe:
  - 存量代码无需修改。若外部自定义瞬态浮动工具栏希望在编辑器右键菜单打开时自动关闭，在调用 `doc.overlayService.createConnectedOverlay` 时传入 `channel: 'float-toolbar'`，并确保传入 `onDestroy` 清理内部引用；若有延迟打开逻辑，可订阅 `doc.overlayService.channelDismissed$` 并在打开前检查 `doc.overlayService.hasActiveChannel('context-menu')`。
- Affected ai-skills files: `blockcraft-toolbar.md`、`MIGRATIONS.md`。

## Unreleased — 新增独立二级子包 `@ccc/blockcraft/plugins/bg-tag-navigation`（背景图形标签跳转）（2026-12-28）

- Severity: minor（新增按需二级入口 `@ccc/blockcraft/plugins/bg-tag-navigation`，提供无头优先插件 `BgTagNavigationPlugin`、可替换展示契约 `BgTagNavigationPresenter`、默认浮层实现 `createDefaultBgTagNavigationPresenter` / `BgTagNavigationToolbarComponent` 及纯模型扫描工具；同时从主入口 `@ccc/blockcraft` 补齐公开导出 `getElementVisualRect` / `getRangeVisualClientRects` / `getRangeVisualRect`；不改变主包默认装配，无持久化数据格式与破坏性 API 变更）。
- What changed / Why:
  - 为现有的行内背景图形标签（`a:bg`，如圆角 `r1`、侧边强调 `rb`）提供文档内快速串联跳转能力，并以独立二级子包 `@ccc/blockcraft/plugins/bg-tag-navigation` 发布，避免向不需要该能力的宿主增加主包体积，同时方便外部宿主替换展示形态（自定义浮层、侧边栏目录、底栏或纯无头驱动）。
  - 新增 `packages/editor/plugins/bg-tag-navigation/`（含 `ng-package.json`），分层为纯模型索引 `bg-tag-index.ts`、无头插件核心 `BgTagNavigationPlugin`（运行时名 `bg-tag-navigation`）、可替换展示契约 `types.ts` 以及默认 CDK 悬浮条适配器 `default-presenter.ts` + Zoneless `OnPush` 组件 `BgTagNavigationToolbarComponent`。
  - 新增独立插件样式文件 `packages/editor/themes/plugins/bg-tag-navigation.scss`（同步由 `themes/base.scss` 引入，通过 `[data-bc-bg-tag-nav="true"]` 与 `.bc-bg-tag-jump-highlight` 门控，未安装插件时零视觉影响）。
- New APIs:
  - 二级子包 `@ccc/blockcraft/plugins/bg-tag-navigation`：
    - `BgTagNavigationPlugin`、`BgTagNavigationPluginOptions`、`BgTagNavigationState`、`BgTagClickContext`、`BgTagNavigateOptions`、`BgTagOpenOptions`
    - `BgTagNavigationPresenter`、`BgTagNavigationPresenterContext`、`BgTagNavigationPresenterFactory`、`createDefaultBgTagNavigationPresenter`
    - `BgTagNavigationToolbarComponent`
    - `BgTagEntry`、`BgTagNavigationScope`、`BgTagNavigationDirection`、`BgTagModelReader`
    - `collectEditableBlockOrder`、`collectBgTags`、`collectBlockBgTags`、`findBgTagAtOffset`、`filterBgTagsByScope`、`findBgTagIndex`、`stepBgTagIndex`、`relocateBgTagEntry`、`normalizeBgTagText`
  - 主入口 `@ccc/blockcraft`：新增公开可视几何工具导出 `getElementVisualRect`、`getRangeVisualClientRects`、`getRangeVisualRect`。
- Behavior Changes:
  - 未显式引入并注册 `BgTagNavigationPlugin` 的宿主行为与包体积保持不变。
  - 注册 `BgTagNavigationPlugin` 后，编辑态与只读态单击非链接背景图形标签弹出单个常驻紧凑悬浮条（含 `同名` / `全部` 切换、`当前 / 总数` 计数与 `上一个` / `下一个` 首尾循环按钮）；跳转采用按块增量索引缓存与同步瞬时居中滚动，编辑态同步将折叠光标移至目标标签末尾（同步顶部工具栏且不误弹浮动文本工具栏），只读态保持不改写选区，并以 `FakeRange` 绘制临时高亮环、复用原浮层即时停靠。
  - 外部宿主可通过 `{ presenter: customFactory }` 替换浮层样式，或传 `{ presenter: false }` 切换为纯无头模式并通过 `plugin.state$` / `tagClick$` / `navigate()` / `navigateTo()` / `open()` 自行渲染侧边栏或顶部/底部导览条。
  - 同时带有 `a:link` 与 `a:bg` 的行内文本仍优先由 `InlineLinkExtension` 处理点击；拖选、双击、输入与组词期间不触发或自动关闭浮层。
- Migration Recipe:
  - 按需引入并注册插件：
    ```typescript
    import { createBundledEditorCapabilities } from '@ccc/blockcraft';
    import { BgTagNavigationPlugin } from '@ccc/blockcraft/plugins/bg-tag-navigation';

    const capabilities = createBundledEditorCapabilities();
    const bgTagNav = new BgTagNavigationPlugin(); // 或 { presenter: customFactory } / { presenter: false }
    const plugins = [...capabilities.plugins, bgTagNav];
    ```
- Affected ai-skills files: `blockcraft.md`、`blockcraft-plugin.md`、`blockcraft-plugins-ref.md`、`blockcraft-plugins-inline.md`、`blockcraft-toolbar.md`、`MIGRATIONS.md`。

## 未发布（minor）— 段落行距支持固定值（`props.lhf`，单位 `pt`）（2026-12-28）

- Severity: minor（`IEditableBlockProps` 新增可选字段 `lhf?: number | null`，新增排版 helper `normalizeParagraphFixedLineHeight` / `resolveParagraphLineHeight` 与类型 `ParagraphLineHeightMode` / `ParagraphLineHeight`，新增 CSS 变量 `--bc-block-lh-fixed`；`lh` 与文档级 `--bc-lh` 无单位契约保持不变，旧文档无需迁移）。
- What changed / Why:
  - 此前段落行距 `props.lh` 仅支持无单位倍率（`1 ~ 3`），无法满足公文/分页排版对固定磅值行距（如 `28pt`）的需求；且列表前缀高度（`todo-block.scss`、`bullet-block.scss`）依赖 `calc(1em * var(--bc-block-lh, var(--bc-lh)))`，不能直接向 `--bc-block-lh` 注入带单位长度。
  - **数据模型与互斥规则**：在 `IEditableBlockProps` 新增 `lhf?: number | null`（排版磅值 `pt`，归一化范围 `1 ~ 240`，弹窗输入范围 `6 ~ 240`），与既有无单位倍率 `lh` 严格互斥；由 `resolveParagraphLineHeight(props)` 统一解析（同存时 `lhf` 优先），并在 `createEditableBlockSnapshot`、`resolveNextParagraphStyle` 与 `TextToolbarHelper.updateBlockProps` 中自动互斥清理。
  - **CSS 投影与虚拟化**：`BaseBlockComponent` 与 `SnapshotViewer` 将固定值行距投影到独立 CSS 变量 `--bc-block-lh-fixed`（保持 `--bc-lh` 与 `--bc-block-lh` 永远无单位），`base.scss` / `heading-block.scss` 消费 `var(--bc-block-lh-fixed, var(--bc-block-lh, var(--bc-lh)))`，`todo-block.scss` / `bullet-block.scss` / `ordered-block.scss` 同步适配首行前缀对齐；`model-height-estimator.ts` 对固定值行距直接使用 `paragraphPointsToPixels(lhf)` 估算，不再乘以字号缩放倍率。
  - **工具栏、弹窗、格式刷与导入导出**：段落设置弹窗新增「固定值」行距选项与 `pt` 输入（含实时预览），固定工具栏行距按钮回显 `<n>pt` 并新增「固定值…」直达入口；格式刷、清除格式、标题重置与空标题回车同步处理 `lhf`；`HtmlAdapter` 双向支持 `data-bc-lhf` 与 `line-height: <n>pt / <n>px`；`DocxAdapter` 将 `w:lineRule="exact"` 无损映射为 `props.lhf`。
- New APIs:
  - `IEditableBlockProps.lhf?: number | null`
  - `normalizeParagraphFixedLineHeight(value: unknown): number | null`
  - `resolveParagraphLineHeight(props): ParagraphLineHeight`
  - `ParagraphLineHeightMode` / `ParagraphLineHeight`
  - CSS custom property `--bc-block-lh-fixed`
- Behavior Changes:
  - 导入含 `<w:spacing w:lineRule="exact">` 的 `.docx` 时不再按默认字号折算为倍率 `lh`，改为直接保留为固定值 `lhf`（pt）。
- Migration Recipe:
  - 存量文档与宿主代码无需迁移。若宿主自定义了块 `props` 白名单或 HTML 清洗规则，请放行 `lhf` 字段与 `data-bc-lhf` 属性。
- Affected ai-skills files: `blockcraft-theme.md`、`blockcraft-block.md`、`blockcraft-adapter.md`、`blockcraft-plugins-formatting.md`、`MIGRATIONS.md`。

## `0.13.0-beta.8` — 升级 `@cses/ui` 按需次级入口，并将 `mermaid` / `konva` / `shiki` 转为按需动态加载（2026-12-25）

- Severity: minor（`packages/editor/package.json` 的 `peerDependencies["@cses/ui"]` 由 `>=4.40.0-beta.0 <6.0.0` 收紧至 `>=5.4.0 <6.0.0`，以支持 `@cses/ui/<subpath>` 二级入口；公开 TypeScript API 与文档数据格式无破坏性变更）。
- What changed / Why:
  - **全量切换 `@cses/ui/<subpath>` 按需次级入口**：`@ccc/blockcraft` 包内全部 `@cses/ui` 根入口导入迁移至对应的 20 个 `@cses/ui/<subpath>` 次级入口，彻底消除引入编辑/预览子包时被拖入 `@cses/ui` 整包（如 `personnel-tree`、`pinyin-pro`、`table` 等未用重组件）的问题；轻量二级入口 `@ccc/blockcraft/components/svg-icon` 与 `@ccc/blockcraft/components/snapshot-viewer` 收紧至仅依赖 `@cses/ui/icon`。
  - **重型第三方运行时按需动态加载**：
    - `mermaid`：`blocks/mermaid-block/mermaid-theme.ts` 与 `mermaid.block.ts` 移除顶层静态 `import mermaid from 'mermaid'`，改为首次渲染或可视化解析 Mermaid 块时动态 `import('mermaid')`；
    - `konva`：`plugins/demo-presentation` 将 `DrawingCanvas`、画笔工具集与 `DrawingToolbarComponent` 收拢至内部 `drawing/drawing-runtime.ts`，改为进入演示模式并点击涂鸦工具时按需动态 `import()`；
    - `shiki`：`snapshot-viewer/specs/code/shiki-config.ts` 移除顶层静态 `import { createHighlighter } from 'shiki'`，改为首次调用 `shikiService.getHighlighter()` 时动态 `import('shiki')` 并补齐失败恢复。
  - **发布门禁加固**：`scripts/check-editor-package-dependencies.mjs` 与 `scripts/check-editor-subpackage-entrypoints.mjs` 强制禁止发布产物出现 `@cses/ui` 根入口导入，并禁止公开入口 FESM 顶层静态导入 `mermaid`、`konva`、`shiki`、`xlsx` 与 `@visimer/*`。
- Behavior Changes:
  - 首次打开 Mermaid 块、首次在演示模式点击画笔或首次触发代码高亮时，构建产物将按需加载对应的异步 chunk；未触发这些能力的文档与快照视图不再下载/解析相关重型依赖。
  - 演示模式点击画笔后异步加载涂鸦运行时期间若关闭画笔或退出演示，会通过 generation 校验自动取消挂载，避免幽灵浮层。
- Migration Recipe:
  - 宿主需将 `@cses/ui` 升级至 `>=5.4.0 <6.0.0`（支持 `@cses/ui/<subpath>` 次级入口 exports）。业务代码与文档数据无需改动。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-app.md`、`MIGRATIONS.md`。

## `0.13.0-beta.6` — 专注模式放开正文流式媒体交互与工具栏，并修复浮层 Signal Input（2026-12-25）

### 1. 专注模式放开正文流式媒体（图片/视频/嵌入）与行内图片缩放/拖拽/工具栏，按流式媒体与自由排版分层

- Severity: minor（`EditorNativeInteractionPolicy` 新增布尔字段 `flowMediaControls`，`IBlockSchemaOptions.metadata` 新增可选 `flowMediaInteraction?: boolean`，新增公共 helper `isFlowMediaBlock()`，并调整专注/轻量等模式下正文流式媒体与行内图片的默认交互及 `imageToolbar`/`embedToolbar` 默认值；无持久化数据格式变更）。
- What changed / Why:
  - 此前专注模式（`focus` / `immersive`）通过 `layoutControls: false`、`moveExistingBlocks: false`、`imageToolbar.enabled: false` 与 `embedToolbar.enabled: false`（含 `light`）将正文图片、视频与嵌入一并锁定，导致日常正文写作中连调整流式/行内媒体大小、拖动排序、调整环绕位置或修改/刷新嵌入来源都无法进行；同时 `ImgToolbarPlugin` 将行内图片缩放手柄 `InlineImageResizerComponent` 与 `imageToolbar.enabled` 绑定，且 `DocumentInteraction` 的 `CHROME` 选择器残留 `bc-drag-handle`，在专注模式下会拦截左侧抓手点击。
  - 按「正文流/行内媒体」与「自由排版对象」分层收敛：
    - `NATIVE_INTERACTION_CONFIG` / `EditorNativeInteractionPolicy` 新增 `flowMediaControls: boolean`（所有预设与五档体验默认 `true`，标签 `'正文媒体缩放与拖动'`，根元素投影 `data-bc-interaction-flow-media-controls`），独立控制正文流式媒体块与行内/环绕图片的选中缩放与拖拽；
    - `IBlockSchemaOptions.metadata` 新增 `flowMediaInteraction?: boolean`（内置 `image`、`video`、`embed`、`figma-embed`、`juejin-embed` 声明为 `true`），导出 `isFlowMediaBlock(doc, block)` 判定非绝对定位且非组合内的流式媒体块；`ImageBlockComponent`（非浮动且非组合时）、`VideoBlockComponent` 与 `IframeCardComponent` 向 `<shape-resizer>` 投影 `data-bc-flow-media-control`；
    - `interaction-mode.scss`、`media-object-resizer.scss`、`embed-frame-block.scss` 与 `DocumentInteraction` 放行 `shape-resizer[data-bc-flow-media-control]`、`inline-image-resizer` 与 `bc-drag-handle`，保持媒体悬停显框受 `layoutControls` 与 `hoverControls` 共同控制（专注模式下流式媒体悬停保持安静，点击选中才显示八向抓手；嵌入卡片灰框与八向蓝框随 `flowMediaControls` 互斥，关闭时回退灰框）；
    - `ObjectDragPlugin` 与 `DocInternalDragController` 对 `isFlowMediaBlock` 块读取 `native.flowMediaControls`，其余块及绝对定位/组合内图片继续受 `native.moveExistingBlocks` 约束；
    - `IMAGE_TOOLBAR_INTERACTION.enabled` 与 `EMBED_TOOLBAR_INTERACTION.enabled` 改为全档位默认 `true`（`imageToolbar.contentSelection` 仍仅在 `layout` / `design` 开启），`ImgToolbarPlugin` 对绝对定位浮动与组合内图片在 `layoutControls: false` 时仍保持工具栏静默，并将行内图片缩放手柄与环绕拖拽解耦至 `native.flowMediaControls`。
- New APIs:
  - `EditorNativeInteractionPolicy.flowMediaControls: boolean`（`overrides.native.flowMediaControls`，根属性 `data-bc-interaction-flow-media-controls`）
  - `IBlockSchemaOptions['metadata']['flowMediaInteraction']?: boolean`
  - `isFlowMediaBlock(doc, block): boolean`
- Behavior Changes:
  - 专注模式（`focus` / `immersive`）下，正文流式图片/视频/嵌入（含 `figma-embed`、`juejin-embed`）与行内/环绕图片点击选中后可正常调整大小、拖拽排序/调环绕位置并使用图片/嵌入工具栏（`embedToolbar.enabled` 在 `focus`/`light` 亦默认开启）；悬停不弹出边框与抓手，图注聚焦不自动弹工具栏；绝对定位浮动图片（含 `under` 衬底）与组合内图片继续保持静默与防误触禁止拖动。
  - 单独覆盖 `plugins.imageToolbar.enabled: false` 不再禁用行内图片缩放手柄与环绕拖拽。
  - 专注模式下点击左侧 `bc-drag-handle` 不再被 `DocumentInteraction` 捕获阶段吞掉；非流式媒体块的已有块拖拽仍由 `moveExistingBlocks` 拦截。
- Migration Recipe:
  - 普通宿主无需迁移数据。若宿主仍希望在专注（或任意）模式下禁用正文流式媒体与行内图片缩放/拖拽，请显式配置 `overrides: { native: { flowMediaControls: false } }`；若需隐藏图片或嵌入浮动工具栏，分别配置 `overrides: { plugins: { imageToolbar: { enabled: false } } }` 或 `overrides: { plugins: { embedToolbar: { enabled: false } } }`。
  - 显式构造完整 `EditorNativeInteractionPolicy` 对象的宿主需补上 `flowMediaControls: boolean` 字段；普通部分覆盖（`EditorInteractionOverrides`）无需修改。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-block.md`、`blockcraft-event.md`、`blockcraft-plugins-block.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-theme.md`、`MIGRATIONS.md`。

### 2. 修复公式工具栏、评论面板等 Signal Input 误标必填与异步聚焦防护

- Severity: patch（公开导出的 `CommentPad.selection` 与 `CommentPad.close` 从 `input.required()` 恢复为可选 `input()`，与 `0.12.39-beta.18` 迁移前契约一致；其余改动均为内部浮层修复，无数据格式变更）。
- What changed / Why:
  - `FormulaBlockToolbar` 在 Zoneless / Signal API 迁移中被改为 `block = input.required()`，导致行内公式 3 处无块级实例入口（`/hngs` 斜杠菜单、顶部工具栏「行内公式」、点击空 `data-latex` 行内公式）在 Angular 22 下抛出 `NG0950` 并中断自动聚焦；现将 `FormulaBlockToolbar.block` / `doc` 及未读取 `doc` 的 `AttachmentBlockToolbar.doc` 改为可选 `input()`。
  - 公开导出的 `CommentPad` 基类同样在迁移中被误将原本非必填的 `selection` 与 `close` 升级为 `input.required()`（基类自身并未读取），现恢复为可选 `input<ISelectionJSON>()` 与 `input<() => void>()`（保留原本即必填的 `doc`），并同步更新内部子类 `EditorCommentPad` 的空值收敛。
  - 为 `BlockTransformerPlugin.openLinkPicker`、`AttachmentExtensionPlugin.onRename` 补齐面板关闭时取消 `requestAnimationFrame` 聚焦回调的防护，并将 `LinkEditFloatDialog.focus()`、`RenameInputPad.focus()`、`CommentPad.focus()` 的 `viewChild` 读取改为可选链，避免首帧前关闭触发空指针。
- Migration Recipe:
  - 直接挂载 `CommentPad` 的宿主不再强制传入 `selection` / `close`；若宿主有自定义子类继承 `CommentPad` 并读取 `this.selection()` 或 `this.close()`，在严格空检查下请补充空值判断（如 `if (!selection) return`、`this.close()?.()`）。
- Affected ai-skills files: `MIGRATIONS.md`。

## `0.13.0-beta.4` — 移除内置 `viewerjs` 依赖并新增段落悬挂缩进（2026-12-23）

### 1. 移除内置 `viewerjs` 依赖，图片预览交由宿主实现

- Severity: minor（`packages/editor/package.json` 移除 `peerDependencies.viewerjs`；公开 `DocFileService.previewImg(options)` 签名不变，缺省演示实现 `MyDocFileService.previewImg` 不再内置 `viewerjs`）。
- What changed / Why:
  - 此前 `MyDocFileService` 在 `packages/editor/editor/services/doc-file-service.ts` 中直接 `import Viewer from "viewerjs"`，迫使所有宿主应用即使已通过自定义 `DOC_FILE_SERVICE_TOKEN` 接管图片预览，仍需在 `node_modules` 安装 `viewerjs` 并产生 CommonJS 打包告警。
  - 移除 `MyDocFileService` 中的 `viewerjs` 引入与实例创建，改为仅在传入 `options['hidden']` 时立即执行资源回收回调（防止未覆写服务时 Mermaid SVG blob URL 泄漏）；同步从 `packages/editor/package.json` `peerDependencies` 移除 `viewerjs`。
- Behavior Changes:
  - 使用自定义 `DOC_FILE_SERVICE_TOKEN`（如 `cses-client`）的宿主行为无任何变化，且升级后可安全卸载宿主侧 `viewerjs` 依赖与样式。
  - 直接使用默认演示服务 `MyDocFileService` 且未覆写 `previewImg` 的应用将不再弹出内置 ViewerJS 浮层，需由宿主提供自己的图片预览实现。
- Migration Recipe:
  - 已实现自定义 `DocFileService.previewImg` 的宿主无需改动代码，可在升级 `@ccc/blockcraft` 后移除不再使用的 `viewerjs` 依赖。
  - 未覆写 `DOC_FILE_SERVICE_TOKEN` 且需要图片预览的宿主，请通过 `provideBlockCraft({ fileService: HostFileService })` 实现 `previewImg(options)`。
- Affected ai-skills files: `blockcraft-app.md`、`MIGRATIONS.md`。

### 2. 新增段落悬挂缩进（`props.hi`）与 HTML / Word 剪贴板 / DOCX 往返支持

- Severity: minor（新增可选段落属性 `IEditableBlockProps.hi`、排版辅助函数与段落设置“悬挂缩进”选项，兼容既有 `fli` 契约，无需迁移旧文档数据）。
- What changed / Why:
  - 为非列表富文本可编辑块（`paragraph`、`blockquote`、`caption`、`shape-text`）补齐与首行缩进 `fli` 互斥的**悬挂缩进**能力（`props.hi?: number | null`，0–20 字符，`1 字符 = 1em`）。
  - 采用跨浏览器兼容的 `padding-inline-start: var(--bc-hanging-indent)` + `text-indent: -<hi>em` 投影（避开 Chromium / WebView2 尚未完整支持的 `text-indent: hanging` 关键字），兼容 `vertical-rl` 竖排文本框、跨页分页续片重置、空块 placeholder 对齐、引用块 `blockquote` 固有 `10px` 左内边距叠加，以及行内左右环绕图片/对象（左环绕贴齐段落起始外沿、首行自动补偿防压图、底部折行保留悬挂缩进并修正宽度钳制口径）；编辑态 `EditableBlockComponent` 与只读 `SnapshotViewer` 共用 `projectParagraphSpecialIndent()` 同构渲染。
  - 段落设置弹窗（`ParagraphSettingsDialogComponent`）“特殊格式”补齐“悬挂缩进”选项及实时预览；`TextToolbarHelper` 支持 `fli`/`hi` 混合态回显与互斥写入；`createEditableBlockSnapshot` 与 `resolveNextParagraphStyle` 同步维护 `fli`/`hi` 互斥与列表块剥离。
  - HTML 适配器导出 `data-bc-hi` + `padding-inline-start: <hi>em; text-indent: -<hi>em`，导入支持 `data-bc-hi`、Word 剪贴板负 `mso-char-indent-count`、`text-indent: <N>em hanging` 及配对起始边距的负 `text-indent`（`em` / `pt` / `px`）；DOCX 适配器（`@ccc/blockcraft/adapters/docx`）补齐 `<w:ind w:hangingChars / w:hanging>` 解析并在折算 `depth` 时扣除悬挂缩进量。
- New APIs:
  - `IEditableBlockProps.hi?: number | null`
  - `normalizeParagraphHangingIndent(value: unknown): number | null`
  - `resolveParagraphSpecialIndent(props, flavour?): ParagraphSpecialIndent`（以及类型 `ParagraphSpecialIndent`、`ParagraphSpecialIndentMode`）
  - `projectParagraphSpecialIndent(element, props, flavour?): void`
  - `ITextCommonAttrs['paragraph']`、`ParagraphSettingsDialogData['paragraph']`、`ParagraphSettingsDialogResult['patch']` 新增可选 `hi?: number | null`
- Behavior Changes:
  - HTML 导入在遇到**带正起始边距配对**的负 `text-indent` 或负数 `mso-char-indent-count` 时会解析为 `props.hi`（孤立无起始边距的负 `text-indent` 仍忽略）；DOCX 导入含 `<w:ind w:hanging>` 的普通段落将生成 `props.hi` 且不再把用于抵消悬挂的 `w:left` 误折算为整段 `depth`。
- Migration Recipe:
  - 旧文档无需迁移。若宿主维护了自定义块 `props` 白名单过滤或自定义段落属性面板，请放行 `hi` 字段（以及自定义 HTML 清洗白名单中的 `data-bc-hi` 与 `padding-inline-start`）。
  - 代码创建悬挂缩进段落示例：
    ```typescript
    // Before: 仅支持首行缩进
    doc.schemas.createSnapshot('paragraph', ['正文', { fli: 2 }]);

    // After: 创建两字符悬挂缩进段落（与 fli 互斥）
    doc.schemas.createSnapshot('paragraph', ['参考文献条目', { hi: 2 }]);
    ```
- Affected ai-skills files: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-adapter.md`、`blockcraft-plugins-formatting.md`、`MIGRATIONS.md`。

## `0.13.0-beta.3` — WebKit RenderLayer 治理与浮动层级阶梯升级（`under: -1` / `over: 15`）（2026-12-22）

- Severity: minor（`BaseBlockComponent.placementZIndex` 返回值由 `0 / 2` 调整为 `-1 / 15`，并取消 `[data-bc-placement-container]` 对普通流式直属子块的 `position: relative; z-index: 1` 强制抬升；无公开 TypeScript 签名破坏性变更）。
- What changed / Why:
  - 此前只要文档包含浮动对象（`placement-layout`），`base.scss` 会通过 `[data-bc-placement-container] > [data-block-id] { position: relative; z-index: 1; }` 强制将全部根级流式段落提升为定位元素与独立层叠上下文，在 Safari / macOS WKWebView 中导致数百个额外 `RenderLayer` 与 `Stacking Context`；同时普通段落、表格单元格（`tr`/`td` 及 `td` 的 `overflow-x: hidden`）、已加载资源占位符的常驻 shimmer 动画和非聚焦代码块逐行 `c-line` 均会放大合成层数量。
  - 在 `[data-blockcraft-root="true"]` 常驻 `isolation: isolate;` 的前提下，采用单调层叠阶梯彻底解耦浮动层与流式块升层：
    - `BaseBlockComponent.placementZIndex`（`packages/editor/framework/block-std/block/component/base-block.ts`）与 `snapshot-viewer` 绝对平面投影（`packages/editor/snapshot-viewer/renderers/structural-renderers.ts`）统一由 `under: 0 / over: 2` 升级为 **`under: -1 / over: 15`**；
    - 删除 `packages/editor/themes/base.scss` 中 `[data-bc-placement-container] > [data-block-id] { position: relative; z-index: 1; }` 规则，含浮动对象文档的普通流式段落保持 `position: static; z-index: auto`（0 层）；
    - `root` 级交互控件（`trigger-btn` 与块/文件拖拽插入线）统一抬升至 `z-index: 20`（约束在 `root` 的 `isolation: isolate` 内不外溢），`.table-block` 与 `.columns-block` 启用 `isolation: isolate`（全屏期间由 `BlockFullscreenController` 通过 `.bc-table-fullscreen-isolation-container` 自动解除）；
    - `FakeRange` 包含块保障改用无条件引用计数的 `data-bc-fake-range-host="true"` 与 `(0,0,0)` 特异度规则 `:where([data-bc-fake-range-host]) { position: relative; }`，消除同步 `getComputedStyle` 强排且永不覆盖 `sticky`/`fixed`/`absolute`。
- Behavior Changes:
  - `BaseBlockComponent.placementZIndex` 对 `mode === 'absolute'` 块改为返回 `-1`（`layer === 'under'`）或 `15`（`layer === 'over'`），非绝对块仍返回 `null`；`snapshot-viewer` 中 `placement-layout` / `object-group` 绝对子块同步投影 `z-index: -1` / `15`，且 `root` 同步维护 `data-bc-placement-container=""`。
  - 根级普通流式块（即使在含 `placement-layout` 的文档中）默认计算 `z-index` 为 `auto`（而非此前 `1`），编辑态段落/单元格常态维持 `position: static`。
  - `[data-blockcraft-root="true"]` 内完整单调层级阶梯为：`under (-1)` < 流式正文 (`auto`) <= 非隔离流块控件 (`<= 10`) < `.blockcraft-cursor` (`14`) < `over (15)` < `root` 级交互 chrome (`20`) < 全屏块 (`--bc-table-fullscreen-z: 800`)。
- Migration Recipe:
  - **宿主主题禁止覆写 `root` 隔离属性**：请确保宿主样式**不要**将 `[data-blockcraft-root="true"]` 的 `isolation` 覆写为 `auto`（否则 `under` 对象 `z-index: -1` 可能跌落至不透明宿主容器背景之后不可见；全屏场景由 `BlockFullscreenController` 自动管理并隐藏同级浮动面）。
  - **自定义流块内部控件层级**：若宿主自定义流式块内含绝对定位装饰/手柄且期望被 `over` 浮动对象覆盖，请保持内部 `z-index <= 14`（或为该复合容器块自身声明 `isolation: isolate`）。
  - **单测 / E2E 断言同步**：若宿主侧测试直接断言旧的 `block.placementZIndex === 0 / 2`、`style.zIndex === '0' / '2'` 或根级普通流式块 `z-index === '1'`，升级后请同步更新为 `-1 / 15` 与 `auto`。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-perf.md`、`blockcraft-app.md`、`blockcraft-theme.md`、`blockcraft-plugins-util.md`。

## `0.13.0-beta.1` — 内置双色 SVG 图标深色自适应、`bc-iconfont` 资产裁剪与输入弹层防遮挡（2026-12-22）

### 1. 内置双色 SVG 图标深色自适应、`bc_fenyefu` 收归与 `bc-iconfont` 资产裁剪

- Severity: minor（新增可选 CSS 自定义属性覆写点 `--bc-svg-icon-color`、`--bc-svg-icon-accent-color`，并将 `bc_fenyefu` 收归 `BLOCKCRAFT_COLOR_ICONS` 与 `PageDividerBlockSchema.metadata.svgIcon`；裁剪 `assets/iconfont/bc-iconfont.*` 中 184 个在 `blockcraft` 与 `cses-client` 均未使用的冗余图标，不改动公开 TS API）。
- What changed / Why:
  - 修复深色模式下内置双色 SVG 块图标（`bc_wuxuliebiao-color`、`bc_youxuliebiao-color`、`bc_gongzuoshixiang-color`、`bc_daimakuai1`、`bc_wenjian-color`、`bc_yinpin`、`bc_gaoliangkuai-color`、`bc_fenlan`、`bc_fenyefu`、`bc_fengexian-color`、`bc_tupian-color`、`bc_shipin` 及单色主色图标 `bc_column-vertical`）因硬编码 `fill="#333333"` / `#22282F` / `#4857E2` 导致线条几乎看不清且主色与 `--bc-active-color` 不一致的问题；同时补齐 `PageDividerBlockSchema` 的 `svgIcon: "bc_fenyefu"` 并将 `bc_fenyefu` 纳入 `BLOCKCRAFT_COLOR_ICONS`（16 → 17 个），宿主无需再单独提取注册。
  - 在 `BLOCKCRAFT_COLOR_ICONS`（`packages/editor/components/svg-icon/blockcraft-color-icons.ts`）与 `packages/editor/assets/iconfont/bc-iconfont.js` 对应 `<symbol>` 中，保留静态 `fill` 兜底并通过内联 `style="fill: var(--bc-svg-icon-color, var(--bc-color, ...))"` 与 `style="fill: var(--bc-svg-icon-accent-color, var(--bc-active-color, #4857E2))"` 动态响应主题（兼容 Safari / WKWebView 及 `<use>` Shadow DOM 继承）；品牌/独立彩色图标（`bc_shuqian`、`bc_Figma`、`bc_juejin`、`bc_mermaid`）保持原色不变。
  - 联合排查 `blockcraft` 与 `cses-client` 后，对 `packages/editor/assets/iconfont/` 全套 7 个文件执行无损子集化裁剪：移除 184 个未引用字形（436 → 252，完整保留 `bc_size-auto`/`bc_size-fixed` 别名与全部隐式 Unicode 码位），并将 `bc-iconfont.js` 精简至仅保留实际走 `svgIcon` / `<use>` / `-color` 的 30 个 `<symbol>`，图标资产总体积从 1273.9 KB 缩减至 452.9 KB（-64.5%）。
- Behavior Changes:
  - 默认未设置 `--bc-svg-icon-*` 时，双色 UI 图标会自动跟随当前作用域的 `--bc-color` 与 `--bc-active-color`（脱离 BlockCraft 主题独立使用时回退为 `#333333` / `#22282F` 与 `#4857E2`）；宿主无需改动深色主题 CSS 即可生效。
  - 如需为双色 SVG 图标单独指定颜色，可在 `:root`、`body[blockcraft-theme="dark"]` 或局部容器声明 `--bc-svg-icon-color` / `--bc-svg-icon-accent-color`。
  - 宿主此前单独注册的 `bc_fenyefu` 多色定义在升级后可直接移除，改由 `provideBlockCraftIcons()` / `registerBlockCraftIcons()` 统一提供。
  - 若外部宿主依赖了本次移除的 184 个历史遗留 `bc_*` 字体类，或通过 `bc-iconfont.js` 的 `<use href="#bc_...">` 引用了非多色普通字体图标，需改用 `@cses/ui` `cs-icon` 或 `<i class="bc_icon bc_...">` 字体类渲染。
- Affected ai-skills files: `blockcraft-theme.md`、`blockcraft-app.md`。

### 2. 修复输入触发弹层（`@` 提及与 `:` 表情）遮盖输入文字并加固 `fitToAvailableSpace`

- Severity: minor（`MentionPanelFactory` 上下文新增可选字段 `block` 与 `getOriginRect`，`DocOverlayService` 的 `fitToAvailableSpace` 新增 `[data-bc-overlay-scroll-host]` 内层滚动宿主识别与防反推护栏；100% 向后兼容，未启用 `fitToAvailableSpace` 的浮层保持原行为）。
- What changed / Why:
  - `@` 提及默认面板（`createDefaultMentionPanel`）与 `:` 触发的实时表情面板（`BlockTransformerPlugin.openColonEmojiPicker`）此前未启用 `fitToAvailableSpace: true`（且 `@` 默认面板间距为 0px、直接调用 `overlayRef.updatePosition()` 绕过边界适配）。当输入行位于编辑区中部、上下可用空间均小于完整面板高度时，CDK `withPush(true)` 与 `DocOverlayService._clampConnectedOverlay` 的平移兜底会把弹层向上推压回正在输入的文字上。
  - `MentionPlugin` 在 `_getCharRect` 中改为优先选取 `width > 0 && height > 0` 的真实字形矩形，避免 `@` 紧跟行内 Embed 或跨 `c-element` 边界时误取前驱零宽矩形；并在文本输入、IME 组词更新/提交及块祖先滚动容器滚动时按帧合并刷新位置。
  - `DocOverlayService` 对 `fitToAvailableSpace: true` 浮层禁用 CDK `withPush`，在定位前同步 `pane` 的 `overflow`，并在平移钳制中禁止沿已选分离方向反推跨过锚点间距；同时支持通过 `[data-bc-overlay-scroll-host]` 识别带固定页眉/页脚的内层滚动容器（含懒挂载切换）。
- New APIs:
  - `MentionPanelFactory` 上下文新增可选字段 `block?: EditableBlockComponent` 与 `getOriginRect?: () => DOMRect | null`。
  - `DocOverlayService` 的 `fitToAvailableSpace: true` 面板支持在内层滚动元素上声明 `data-bc-overlay-scroll-host` 属性。
- Behavior Changes:
  - `createDefaultMentionPanel` 保持下方优先（`bottom-left` → `top-left`），间距调整为 `8px` 并启用 `fitToAvailableSpace: true`，通过 `createConnectedOverlay` 返回的 `updatePosition()` 刷新定位；默认 `MentionDialog` 改用列向 Flex 布局固定页眉/页脚并由列表区滚动。
  - `BlockTransformerPlugin` 的 `:` 表情面板改为锚定实时光标 `getSelectionRect()` 并启用 `fitToAvailableSpace: true`（保持下方优先与 `8px` 间距）。
- Migration Recipe:
  - 使用内置 `createDefaultMentionPanel` 的宿主升级即可自动生效，无需修改业务代码。
  - 使用自定义 `MentionPanelFactory` 的宿主建议同步改造 `createConnectedOverlay` 调用：
    ```typescript
    const { componentRef, overlayRef, updatePosition } =
      ctx.doc.overlayService.createConnectedOverlay({
        target: ctx.block ?? fallbackAnchor,
        getOriginRect: () => ctx.getOriginRect?.() ?? currentRect,
        fitToAvailableSpace: true,
        component: MyMentionDialog,
        positions: [
          getPositionWithOffset('bottom-left', 0, 8),
          getPositionWithOffset('top-left', 0, 8),
        ],
      }, destroy$, onClose);
    ```
    并在带固定头/尾的内部滚动列表容器上标注 `data-bc-overlay-scroll-host`，将面板 `updatePosition(rect)` 转发至返回的 `updatePosition()`。
- Affected ai-skills files: `blockcraft-toolbar.md`、`blockcraft-plugins-inline.md`。

## `0.13.0-beta.0` — 升级 Angular 22.3.4 / TypeScript 6.0.3、兼容 `@cses/ui@5.x` 并迁移单测至 Vitest（2026-12-20）

- Severity: minor（构建与类型工具链升级至 Angular 22.3.4 + TypeScript 6.0.3，保持 100% Ivy Partial Compilation；`@cses/ui` peerDependency 放宽至 `>=4.40.0-beta.0 <6.0.0`；无破坏性 API 变更）。
- What changed / Why:
  - 编辑器与工作区依赖升级至 Angular 22（`^22.3.4`）、`@angular/cli` / `@angular/build`（`^22.3.2`）、`ng-packagr`（`^22.3.0`）与 TypeScript 6.0（`~6.0.3`），并在根 `package.json` 声明 Node 引擎范围 `^22.22.3 || ^24.15.0 || >=26.0.0`（新增 `.nvmrc` 固定 `22.24.0`）。
  - `@ccc/blockcraft` 对 `@cses/ui` 的 `peerDependencies` 由 `>=4.40.0-beta.0 <5.0.0` 放宽为 `>=4.40.0-beta.0 <6.0.0`，无缝兼容 `@cses/ui` 4.40.0-beta.0+ 与 Angular 22 时代的 `@cses/ui@5.x`；`blockcraft-agent` 子包对 `@angular/common` / `@angular/core` 的 `peerDependencies` 同步放宽至 `>=20.0.0 <23.0.0`。
  - 完成 Angular 22 / TypeScript 6.0 / Rolldown 打包适配：显式收敛模板可选链空值语义（`?? null` / `?? ''`）、修正 `MaterialToolbarComponent` 宿主按键事件类型，并补齐 `mentionEmbedAdapters`、`TextBoxBlockComponent.shapeAdjustmentProjection` 及 `DocUploadManager` 端口导入的显式类型，消除 25 个发布入口中的内部 DTS 泄露（如 `types/ccc-blockcraft-*` 与 `DocAttachmentInfo$1`）。
  - 单元测试由已废弃的 Karma + Jasmine 全面迁移至 Angular 22 官方内置的 `@angular/build:unit-test`（Vitest + Playwright Chromium Browser Mode，纯 Zoneless，`vitest-base.config.mts` + `packages/editor/test-providers.ts`）。
- Behavior Changes:
  - 发布产物继续采用 Ivy Partial Compilation（`ɵɵngDeclare*`）、零 `@angular/animations` 与零 `zone.js`，兼容 Angular `20.2.x`～`22.x` 及 `@cses/ui` `4.40.0-beta.0`～`5.x` 宿主。
- Migration Recipe:
  - 宿主直接升级 `@ccc/blockcraft` 至 `0.13.0-beta.0` 即可，无需改动业务代码或文档快照数据；已在 Angular 22 + `@cses/ui@5.x` 上的宿主安装时不再产生 `@cses/ui` peer 版本冲突警告。
- Affected ai-skills files: `blockcraft-app.md`、`blockcraft-test.md`。

## `0.12.39-beta.22` — 新增零依赖独立子包 `@ccc/blockcraft/adapters/docx`（2026-12-18）

- Severity: minor（新增独立二级子包入口 `@ccc/blockcraft/adapters/docx`，无破坏性变更，零新增外部依赖）。
- What changed / Why:
  - 新增纯 TypeScript、零三方依赖的 OOXML（`.docx`）解析器子包 `@ccc/blockcraft/adapters/docx`，将 Word 文档直接转换为规范化 `BlockSnapshot` 树（无需经第三方重库或 DOM 依赖，支持浏览器、Tauri WebView 与纯 Node.js）。
  - 原生还原 Word 高级视觉与浮动对象：文本框（`text-box`，含竖排/填充/边框/旋转/阴影）、艺术字（`word-art`，含渐变/描边/阴影/文字变形）、几何形状（`shape` + `shape-text`）以及自由定位图片，统一经 `placement-layout` 维护 `(x, y)` 坐标与 `over`/`under` 层级；同时输出框架中立的 `pageSetup`（纸张、方向、边距、页眉页脚三槽及页码字段）。
  - 同时提供文件魔数检测 `detectWordDocumentFormat` 与伪 `.doc`（HTML/MHTML）抽取器 `extractHtmlFromPseudoDoc`，便于宿主区分真 `.docx`、伪 `.doc` HTML 与旧版二进制 `.doc`（OLE2）。
- New APIs:
  - `@ccc/blockcraft/adapters/docx` 导出：
    - 函数：`parseDocx`、`parseDocxBlob`、`parseDocxPageSetup`、`detectWordDocumentFormat`、`extractHtmlFromPseudoDoc`、`convertOmmlToLatex`、`openZipArchive`、`parseXml`
    - 错误类：`DocxParseError`
    - 类型：`DocxParseOptions`、`DocxParseResult`、`DocxPageSetup`、`DocxPageSizeName`、`DocxPageOrientation`、`DocxPageMarginsPx`、`DocxPageChromeSlots`、`DocxPageNumberPosition`、`DocxPageNumberFormatHint`、`DocxPageNumberSetup`、`DocxParseLimits`、`DocxParseErrorCode`、`DocxImportWarning`、`DocxImportWarningCode`、`DocxImportStats`、`DocxMediaAsset`、`WordDocumentFormat`、`ZipArchive`、`ZipEntryInfo`、`XmlElement`、`XmlNode`、`XmlText`
- Migration Recipe:
  ```typescript
  import {
    detectWordDocumentFormat,
    extractHtmlFromPseudoDoc,
    parseDocx,
  } from '@ccc/blockcraft/adapters/docx';

  const buffer = await file.arrayBuffer();
  const format = detectWordDocumentFormat(buffer);
  if (format === 'docx') {
    const {snapshot, title, warnings, stats} = await parseDocx(buffer, {
      fileService, // 或自定义 resolveImage: async asset => uploadToOss(asset)
    });
  } else if (format === 'html') {
    const html = extractHtmlFromPseudoDoc(buffer);
    const snapshot = await htmlAdapter.toBlockSnapshot(html);
  }
  ```
- Affected ai-skills files: `blockcraft-adapter.md`。

## 0.12.39-beta.20 — 文档级媒体上传架构 `DocUploadManager` 与协同 `Awareness` 存活判定（2026-12-17）

- Severity: minor（新增文档级 `doc.uploads: DocUploadManager` 与 `DocConfig.upload` 公共 API，扩展 `DocAttachmentInfo` 可选媒体元数据字段；4 类内置媒体块全面迁移至文档级上传调度，同时保持对既有 `DocFilePort` 与旧式 `localObjectURL` 挂载路径的向后兼容）。
- What changed / Why:
  - 此前 `ImageBlock` / `AttachmentBlock` / `VideoBlock` / `AudioBlock` 在各自组件内独立维护上传与回写逻辑，将 `__blockcraft_local__:blob:...` 写入 Yjs，导致虚拟滚动卸载丢回写、失败即销毁 `File` 无法复用断点续传、断线/崩溃残留永久“同步中”脏数据以及多文件拖拽并发打满。
  - 本次将媒体/附件上传收敛至 `CoreBlockCraftDoc.uploads`（`DocUploadManager`），与 `DocCRUD`、`BlockModelGraph` 及 `BlockCraftAwareness` 深度协同，实现 Yjs 零 `blob:` 残留、删块实时中止、原子 CAS 回写、原地重试续传与协同精确存活判定。
- New APIs:
  - `@ccc/blockcraft` 主入口新增导出：
    - `DocUploadManager`、`IDLE_DOC_BLOCK_UPLOAD_STATE`、`formatPeerUploadLabel`
    - 类型：`DocUploadConfig`、`DocUploadMediaKind`、`DocUploadAddressKey`、`DocBlockUploadPhase`、`DocBlockUploadState`、`DocPeerUploadState`、`DocUploadAwarenessPort`、`DocUploadUserInfo`、`DocUploadedMediaResult`、`DocBlockUploadRequest`、`DocBlockPostUploadContext`、`DocBlockPostUploadHandler`、`DocPreparedUploadBatch`
  - `CoreBlockCraftDoc` 新增属性 `readonly uploads: DocUploadManager`；`DocConfig` 新增可选配置 `upload?: DocUploadConfig`。
  - `DocAttachmentInfo` 新增可选字段 `width?: number`、`height?: number`、`duration?: number`。
- Behavior Changes:
  - `DocCRUD.insertBlockSnapshots` 与 `replaceBlockSnapshots` 会自动剥离 incoming 媒体快照中的 `localObjectURL` 并移交 `doc.uploads`，在写 Yjs 前广播 `Awareness`，写回远端 URL 后再清除 `Awareness`。
  - `BlockCraftAwareness` 构造时自动调用 `doc.uploads.attachAwareness(awareness, () => this._localUser)`，无需宿主额外接线。
  - `ImageBlock` / `AttachmentBlock` / `VideoBlock` / `AudioBlock` 在上传中提供「取消上传」图标按钮 + Tooltip，失败时保留本地 `File` 与预览并提供「重试上传」图标按钮（直连宿主断点续传）；协作者离开或失联（默认 15s 无单调心跳续期）时自动退出“正在上传”并展示可恢复的“上传已中断”状态与「重新上传」图标按钮。
  - `DocDndService.onInsertFiles` 补齐对拖拽视频、音频与多附件的 `isOverMaxSize` 校验；`ImageBlock` 与 `AttachmentExtensionPlugin` 移除硬编码 `60MB` 文案。
- Migration Recipe:
  ```typescript
  // 1. 宿主关闭文档时确保先销毁 doc / doc.uploads，再销毁协同 Provider 与 Y.Doc：
  this.doc?.uploads?.dispose();
  this.awareness?.destroy();
  this.provider?.destroy();
  this.doc?.destroy();
  this.doc?.yDoc?.destroy();

  // 2. 可选：离开页面前检查是否有进行中的上传
  if (this.doc?.uploads?.hasActiveLocalUploads()) {
    // 弹确认框提示用户
  }
  ```
- Affected ai-skills files: `blockcraft.md`、`blockcraft-app.md`。

## 0.12.39-beta.18 — 全 Zoneless 架构与 Angular 20 最佳实践全面升级（2026-12-17）

- Severity: major（破坏性移除 `doc.ngZone` / `NgZone`、`zone.js` 与 `@angular/animations`；`@angular/core` peerDependency 最低版本提升至 `>=20.2.0 <23.0.0`；全面迁至 Angular 20 Signal API、函数式 Provider 与纯 Zoneless 门禁）。
- Breaking Changes:
  - **彻底移除 `NgZone` 与 `doc.ngZone`**：`CoreBlockCraftDoc` / `BlockCraftDoc` 不再注入或暴露 `ngZone` 属性；包内全部 48 处生产文件清零 `NgZone`、`runOutsideAngular()`、`ngZone.run()` 与 `NgZone.isInAngularZone()`。
    - `HostedTableExpansionController(host, delegate)` 移除第 3 个 `NgZone` 构造参数。
    - `positionObjectToolbar(options)` 移除 `zone` 可选字段。
    - `ShapeResizerComponent`、`ResizeContainerComponent` 等所有原带 `NgZone` 构造参数的组件与服务已移除 `NgZone` 并迁至 `inject()`。
  - **peerDependency 下限提升**：`@angular/core` 范围由 `>=20.0.0 <23.0.0` 收紧为 `>=20.2.0 <23.0.0`（使用 Angular 20.2+ 稳定版 `provideZonelessChangeDetection()` 与动态组件 `inputBinding`/`outputBinding`）；强制禁止回流 `@angular/material`、`@angular/animations`、`zone.js`。
  - **组件 Output / Query / 构造器 DI 现代化**：
    - 包内 134 处 `@Output()` 已迁移为 `output()` / `outputFromObservable()`（仅保留 `BaseBlockComponent.onPropsChange` 与 `SnapshotViewerComponent.renderError` 强契约兼容）；外部代码若对非保留组件输出调用 RxJS `.pipe(...)`，需改用 `outputToObservable(instance.xxx).pipe(...)`（来自 `@angular/core/rxjs-interop`）或直接 `.subscribe(...)`。
    - 包内全部 62 处 `@ViewChild` / `@ViewChildren` / `@ContentChildren` 已迁至 Signal Queries (`viewChild` / `viewChildren` / `contentChildren`)，公开访问属性保留兼容 getter。
    - 包内 39 个 Angular DI 类（组件/指令/服务）已迁移至 `inject()`，不再接受位置参数构造；单测若直接 `new MyComponent(...)` 需改为 `runInInjectionContext(Injector.create(...), () => new MyComponent())`。
    - 内部组件（动态物料卡片、各类 picker、对话框、内部设置面板等）已迁至 Signal `input()` / `linkedSignal()` / `computed()`；公开基类（`BaseBlockComponent`、`EditableBlockComponent`、`BcFloatToolbarItemComponent`、`FixedTextToolbarComponent`、`FloatTextToolbarComponent`、`SnapshotViewerComponent` 等）保留既有 `@Input()` 公共契约。
- New APIs:
  - `@ccc/blockcraft` 主入口新增功能性 Provider：
    - `provideBlockCraft(options?: BlockCraftProviderOptions): EnvironmentProviders`（用于 `bootstrapApplication` 或路由级 `providers`）
    - `provideBlockCraftProviders(options?: BlockCraftProviderOptions): Provider[]`（用于组件级 `providers`）
    - 导出类型 `BlockCraftProviderOptions`、`BlockCraftServiceProvider<T>`。
- Behavior Changes:
  - `createMaterialRenderers()` 中的临时 Angular 应用固定使用 `provideZonelessChangeDetection()` 与 `inputBinding(...)` 挂载卡片组件，不再探测全局 `Zone`。
  - 全部 10 个使用 `ngOnChanges` 的编辑器组件已迁移至 `input()` / setter-signal + `effect()` 响应式模型。
  - 全部 162 个组件均为 `OnPush`、省略 Angular 20 默认的冗余 `standalone: true`、收敛 `@HostBinding`/`@HostListener` 至 `host: {}`、从 `@angular/core` 导入 `DOCUMENT`、消除 `[ngClass]`/`[ngStyle]`；动态浮层挂载优先使用 `inputBinding`/`outputBinding`，修复纯 Zoneless 下右键菜单与字体/段落设置弹框的聚焦时序。
  - 构建门禁 `scripts/check-editor-zoneless-and-dts.mjs` 升级为硬门禁（清零 `ALLOWED_FRAMEWORK_NG_ZONE_RUN_FILES` 白名单，拦截 `NgZone`、`doc.ngZone`、`runOutsideAngular`、`standalone: true`、`@HostBinding`/`@HostListener`、`@angular/common` `DOCUMENT`、`[ngClass]`/`[ngStyle]`、`@angular/animations` 与 `zone.js`）。
  - `DocumentViewScaleStageController` 与 `RootVirtualizationManager` 改由共享引用计数锁协调 `scrollContainer` 的 `overflow-anchor: none`：100% 静态视图下缩放舞台不再占锁，保留分页模式原生滚动锚定，非 100% 缩放或锚点过渡期间加锁并在复位/卸载时精确还原。
  - `BookmarkBlockSchema` 补齐 `selectionInteraction: { frame: 'selectable' }`，模板内容区与横幅声明 `data-bc-selection-interaction-frame`、外链 `a.bookmark-link` 声明 `data-bc-selection-interaction-ignore`，恢复点击卡片选中并保留跨块拖选隔离与外链跳转。
- Migration Recipe:
  ```typescript
  // 1. 宿主启动切换纯 Zoneless 并使用功能性 Provider（移除 zone.js 与 provideAnimations）
  import {provideZonelessChangeDetection} from '@angular/core';
  import {bootstrapApplication} from '@angular/platform-browser';
  import {provideBlockCraft, provideBlockCraftIcons} from '@ccc/blockcraft';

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

  // 2. 宿主/插件侧移除 doc.ngZone.run(...) 与 runOutsideAngular(...)
  // Before:
  //   doc.ngZone.run(() => { this.state = next; this.cdr.markForCheck(); });
  // After:
  //   this.state.set(next); // 或 this.state = next; this.cdr.markForCheck();

  // 3. 命令式以 RxJS pipe 订阅内置组件 output() 时包装 outputToObservable()
  import {outputToObservable} from '@angular/core/rxjs-interop';
  // Before:
  //   componentRef.instance.confirm.pipe(takeUntil(close$)).subscribe(...);
  // After:
  //   outputToObservable(componentRef.instance.confirm).pipe(takeUntil(close$)).subscribe(...);
  ```
- Affected ai-skills files: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-block.md`、`blockcraft-plugin.md`、`blockcraft-toolbar.md`、`blockcraft-perf.md`、`blockcraft-test.md`（并同步更新仓库根 `AGENTS.md`）。

## 0.12.39-beta.14 — 拆分 `@ccc/blockcraft/components/snapshot-viewer` 独立轻量组件子包与宿主扩展 DI 点（2026-12-16）

- Severity: minor（新增轻量二级入口 `@ccc/blockcraft/components/snapshot-viewer` 与宿主扩展 DI API；主入口 `@ccc/blockcraft` 继续向后兼容转导出全部符号）。
- New APIs:
  - `@ccc/blockcraft/components/snapshot-viewer` 独立导出：
    - `SnapshotViewerComponent`（`<bc-snapshot-viewer [snapshot] [options] (renderError)>`）：脱离 `@ccc/blockcraft` 编辑器主入口，仅依赖 `@angular/core`、`@cses/ui`、`@ccc/blockcraft/components/svg-icon` 与 `@ccc/blockcraft/snapshot-viewer`，并支持 `snapshot = null` 时清空 DOM。
    - 宿主同步扩展 DI：`SNAPSHOT_VIEWER_EXTENSIONS`、`provideSnapshotViewerExtensions(optionsOrFactory)`、`SnapshotViewerExtension`，支持宿主按应用/路由/组件维度统一注册自定义 `blockRenderers` / `inlineEmbeds` / `resolveSvgIcon` / `enhancers`（组件 `[options]` 仍保持最高优先级覆盖）。
    - 宿主懒加载块渲染器 DI：`SNAPSHOT_VIEWER_ASYNC_BLOCK_RENDERERS`、`provideSnapshotViewerAsyncBlockRenderers(loader)`、`SnapshotAsyncBlockRendererLoader`、`BLOCKCRAFT_MATERIAL_FLAVOURS`、`snapshotContainsFlavour`、`resolveAsyncSnapshotBlockRenderers`，支持仅当快照包含目标块时按需异步加载并缓存重渲染器。
    - 公共组合工具：`mergeSnapshotViewerOptions`、`resolveSnapshotSvgIcon`、`createSnapshotSvgIconResolver`、`resolveDomSymbolSvgIcon`，供自定义纸面/流式宿主直接复用，避免重复手写图标与选项合并样板代码。
  - `@ccc/blockcraft` 主入口新增 `provideBlockCraftMaterialSnapshotRenderers()`，供已静态加载主包的宿主一键注册动态物料块渲染器；原 `createMaterialRenderers` 移至 `editor/material-renderers.ts` 并在主入口保留同名导出。
- What changed / Why:
  - 此前 `SnapshotViewerComponent` 静态引用了位于编辑器主包的 `createMaterialRenderers()`，导致只想渲染只读快照的 Angular 宿主（如消息、文档缩略卡、AI 会话）无法直接复用 `<bc-snapshot-viewer>` 而被迫各自重复封装壳组件与 SVG 解析逻辑。拆分为 `@ccc/blockcraft/components/snapshot-viewer` 并补齐同步/懒加载 DI 扩展点后，所有 Angular 宿主可零主包回流地共享同一组件并自由扩展自定义块与行内元素。
- Behavior Changes:
  - `SnapshotViewerComponent` 不再静态内置 `createMaterialRenderers()`；若快照需展示 `date-card` / `person-card` / `weather` 动态物料块，轻量宿主请通过 `provideSnapshotViewerAsyncBlockRenderers` 按需懒加载（或已引主包的宿主通过 `provideBlockCraftMaterialSnapshotRenderers()` 同步装配）；主入口的 `createSnapshotRenderer` 与 `createMarkdownStreamViewer` 仍保持默认内置 `createMaterialRenderers()`。
- Migration Recipe:
  ```typescript
  import {
    SnapshotViewerComponent,
    BLOCKCRAFT_MATERIAL_FLAVOURS,
    provideSnapshotViewerExtensions,
    provideSnapshotViewerAsyncBlockRenderers,
    snapshotContainsFlavour,
  } from '@ccc/blockcraft/components/snapshot-viewer';

  // 宿主级扩展自定义块 / 行内元素，并按需懒加载内置动态物料块（零静态主包依赖）
  export const SNAPSHOT_HOST_PROVIDERS = [
    provideSnapshotViewerExtensions({
      blockRenderers: [/* 宿主自定义块渲染器 */],
      inlineEmbeds: {/* 宿主自定义行内元素渲染器 */},
    }),
    provideSnapshotViewerAsyncBlockRenderers({
      matches: snapshot => snapshotContainsFlavour(snapshot, BLOCKCRAFT_MATERIAL_FLAVOURS),
      load: () => import('@ccc/blockcraft').then(m => m.createMaterialRenderers()),
    }),
  ];
  ```
- Affected ai-skills files: `blockcraft.md`、`blockcraft-app.md`（同步更新 `packages/editor/ARCHITECTURE.md`）。

## 0.12.39-beta.13 — 下沉 `setAttributes` 至 `framework/block-std/primitives`（2026-12-16）

- Severity: patch（向后兼容新增 `@ccc/blockcraft/framework/block-std/primitives` 的 `setAttributes` 导出，与既有 `getAttributesFrom` / `applyInlineTextFill` 对称，原 `framework/block-std/inline/setAttributes.ts` 改为纯转导出，零外部破坏）。
- New APIs:
  - `@ccc/blockcraft/framework/block-std/primitives` 新增导出 `setAttributes(element, attributes?)`，供脱离主入口的自定义行内 Embed / 只读渲染器与编辑器共享唯一属性投影实现。
- What changed / Why:
  - 此前 `primitives` 已导出 `getAttributesFrom` 与 `applyInlineTextFill`，唯独对称的 `setAttributes` 留在 `framework/block-std/inline/` 下，导致消费子包的自定义行内 Embed 无法直接复用属性写入逻辑。下沉至 `primitives` 后消除跨仓重复实现。
- Affected ai-skills files: 无额外 skill 变更（子包列表已含 `framework/block-std/primitives`）。

## 0.12.39-beta.12 — 拆分 `adapters` / `adapters/bundled` / `adapters/yne` / `snapshot-viewer` / `markdown-stream` 独立子包与流式 Markdown 性能优化（2026-12-16）

- Severity: minor（新增 5 个公开二级子入口与 2 个内部共享基础子入口，主入口 `@ccc/blockcraft` 保持 100% 向后兼容转导出与默认物料装配；不修改现有公共 API 的默认行为）。
- New APIs:
  - `@ccc/blockcraft/adapters`：独立 HTML/Markdown ↔ `BlockSnapshot` 转换核（零 Angular / Yjs / DOM / Shiki / KaTeX / Mermaid，纯 Node.js 可运行），补充导出 `parseMarkdownAstWithLineMap`、`walkMarkdownAstToBlockSnapshot` 及 `RemarkDirectiveOptions` / `RemarkMathOptions`（保留 `mdast` directive/math 类型增强）。
  - `@ccc/blockcraft/adapters/bundled`：独立全量内置适配器注册表子入口，导出 `BUNDLED_ADAPTER_REGISTRY`、`createBundledAdapterRegistry`、`BUNDLED_BLOCK_ADAPTER_CONTRIBUTIONS`、`BUNDLED_INLINE_EMBED_ADAPTER_CONTRIBUTIONS`、`BundledAdapterRegistryOptions` 及全部 35 个块适配器与 10 个行内 Embed 适配器贡献。
  - `@ccc/blockcraft/adapters/yne`：独立有道云笔记纯解析器子入口，导出 `parseYneJson`、`parseYneImageMap`、`parseYoudaoHtml`、`isYoudaoHtml`、`collectAndStripRehostMarkers`、`YNE_JSON_MIME`、`YNE_IMAGE_JSON_MIME` 等（零 Angular / Yjs / unified / Shiki / KaTeX / Mermaid；`parseYneJson` 可纯 Node.js 运行）。编辑器剪贴板胶水（`YNE_CLIPBOARD_SOURCE_ADAPTER`、`parseYneClipboard`、`rehostYneAttachments`）继续归属主包 `editor/sources/yne/`。
  - `@ccc/blockcraft/snapshot-viewer`：纯 DOM 快照渲染引擎子入口，导出 `createSnapshotRenderer`、`createBlockShell`、`SnapshotRenderEngine` 及全部只读视图类型（零 Angular / Yjs / unified）。
  - `@ccc/blockcraft/markdown-stream`：纯 DOM 流式 Markdown 渲染器子入口，导出 `createMarkdownStreamViewer`、`MarkdownStreamSession` 及 `BUNDLED_ADAPTER_REGISTRY` 等（零 Angular / Yjs / 编辑器运行时，默认内置全量块与行内 Embed 适配器）。
  - `@ccc/blockcraft/components/svg-icon`：独立多色图标注册子入口，导出 `BLOCKCRAFT_COLOR_ICONS`、`provideBlockCraftIcons`、`registerBlockCraftIcons`（仅依赖 `@cses/ui`，零 Yjs / 零编辑器运行时 / 零重渲染引擎）。
  - `@ccc/blockcraft` 主入口新增导出 `createMaterialRenderers()`，供直接消费 `@ccc/blockcraft/snapshot-viewer` 或 `@ccc/blockcraft/markdown-stream` 的 Angular 宿主按需启用 `date-card` / `person-card` / `weather` 卡片渲染；主入口的 `createSnapshotRenderer`、`createMarkdownStreamViewer` 与 `SnapshotViewerComponent` 默认自动装配 `createMaterialRenderers()`。`SnapshotViewerComponent.snapshot` 输入放宽为 `BlockSnapshot | BlockSnapshot[] | null`（向后兼容 `IBlockSnapshot`）。
  - 内部共享基础子入口：`@ccc/blockcraft/framework/block-std/primitives`（纯数据原语与纯核心块快照工厂）、`@ccc/blockcraft/snapshot-viewer/specs`（跨视图纯块呈现规格与 10 个纯 DOM 行内 Embed）。
- What changed / Why:
  - **独立子包解耦**：此前 `adapters`、`snapshot-viewer`、`markdown-stream` 与有道云解析器均耦合在 `@ccc/blockcraft` 主入口内，任一外部消费方哪怕只需 Markdown 转换或流式渲染，都会被迫加载 Angular、Yjs 与全量编辑器组件。本次通过抽离纯原语与纯快照工厂、剥离 `material-renderers.ts` 的唯一 Angular 依赖、解耦全部 35 个块适配器与 10 个行内 Embed，并用 `scripts/check-editor-subpackage-entrypoints.mjs` 在 `build:editor` 中执行严格依赖白名单、纯 Node 隔离运行与无全局命名空间严格类型检查，实现了完整的零 Angular / 零 Yjs 独立子包体系。
  - **`MarkdownStreamViewer` 流式渲染性能优化**：落地四层组合优化——容器 `patchNode` 在自身属性未变时跳过 `renderBlock`/`syncElement` 并使用浅壳容器、短路 `deepEqual` 替代 `JSON.stringify`、有序前缀快路径与 `WeakMap` 差分间距投影；AST 驱动的安全前缀冻结（零深拷贝，覆盖 `append` / `replace(prev+delta)`、引用定义变更、列表前缀保护与代码/指令/数学围栏配平）；流式代码高亮（200ms 防抖）与 Mermaid（300ms leading+trailing 节流）调度及 `<c-line>` 增量尾行追加；有界 LRU 增强缓存与自适应时间片调度修复。
- Behavior Changes:
  - 直接从 `@ccc/blockcraft/snapshot-viewer` 或 `@ccc/blockcraft/markdown-stream` 导入 `createSnapshotRenderer` / `createMarkdownStreamViewer` 时，默认不包含依赖 Angular 的动态物料块（`date-card` / `person-card` / `weather`）渲染器；从主入口 `@ccc/blockcraft` 导入时保持自动包含。
  - `adapters`、`adapters/bundled`、`adapters/yne`、`snapshot-viewer`、`markdown-stream` 的公开接口统一接受并返回通用 `BlockSnapshot`（编辑器 `IBlockSnapshot` 兼容传入）。
- Migration Recipe:
  - 继续从主入口 `@ccc/blockcraft` 导入 `AdapterService` / `SnapshotViewerComponent` / `createSnapshotRenderer` / `createMarkdownStreamViewer` 的宿主应用无需修改；若宿主直接调用 `new MarkdownAdapter().toBlockSnapshot()` / `new HtmlAdapter().toBlockSnapshot()` 或自定义 `createGenericBlockAdapterContribution({ portableText })` 回调且参数/接收方显式标注为 `IBlockSnapshot`，需同步改为通用 `BlockSnapshot`（`IBlockSnapshot` 仍可直接传入所有接收 `BlockSnapshot` 的位置）。
  - 若宿主仅需转换、只读预览、有道云解析或流式 Markdown，可直接切换至对应子包以摆脱 Angular / Yjs 依赖：
    ```typescript
    // 纯 Node / 非 Angular 转换
    import { MarkdownAdapter, HtmlAdapter } from '@ccc/blockcraft/adapters';
    import { BUNDLED_ADAPTER_REGISTRY } from '@ccc/blockcraft/adapters/bundled';
    import { parseYneJson } from '@ccc/blockcraft/adapters/yne';

    // 纯 DOM 快照渲染与流式 Markdown（无需 Angular / Yjs）
    import { createSnapshotRenderer } from '@ccc/blockcraft/snapshot-viewer';
    import { createMarkdownStreamViewer } from '@ccc/blockcraft/markdown-stream';

    // 若在使用子包的同时还需要渲染 Angular 动态物料卡：
    import { createMaterialRenderers } from '@ccc/blockcraft';
    const renderer = createSnapshotRenderer({ blockRenderers: createMaterialRenderers() });
    ```
- Affected ai-skills files: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-adapter.md`（同步更新 `packages/editor/ARCHITECTURE.md`）。

## 0.12.39-beta.11 — 表格结构完整性根治、单写口收敛与孤儿块诊断 API（2026-12-15）

- Severity: minor（新增宿主可调用的表格孤儿块诊断/离线清理 API；收紧表格结构数据与合并/删行/导入行为契约，存量旧快照与 Yjs 文档零迁移向后兼容读取）。
- New APIs:
  - `@ccc/blockcraft` 新增导出 `collectUnreachableTableBlocks(doc)` 与 `pruneUnreachableTableBlocks(doc, options?)`（及类型 `TableOrphanDiagnostic`、`PruneUnreachableTableBlocksOptions`、`PruneUnreachableTableBlocksResult`），供宿主或离线压缩任务在安全时机显式诊断与清理扁平 `yBlockMap` 中不可达的表格孤儿块；存在未清空的 Undo/Redo 历史时默认拒绝清理，需显式 `{ force: true }` 才会执行。
  - `TableRowBlockModel['props']['height']` 放宽为可选字段 `height?: number`。
- What changed / Why:
  - 表格此前存在多处写口直接操作视图层/滞后 `cell.props`（如删列重复 splice `colWidths`、断头删行/列丢失原主格内容、空子块误判、跨行列重排与修订追踪幽灵块冲突），HTML/Markdown/YNE/剪贴板粘贴缺少统一规范化入口，且协同自愈仅挂在已挂载组件上、只修行长不修合并拓扑，容易引发错位、死格与数据冗余。
  - 本次以 DDD 领域边界重构表格数据防线：建立包内单一 Model-First 写口 `TableCommandService`（Plan → 单次 `DocCRUD.transact()`，结构变更自动绕过修订追踪）、统一输入防腐层 `TableSnapshotNormalizer`、本地外层事务尾轻量守卫 `TableStructureNormalizer`、以及下沉至模型层的远端协同与冷加载确定性自愈器 `TableInvariantReconciler`（覆盖虚拟化离屏表格，采用内容零丢失合并仲裁与收敛感知熔断）。
- Behavior Changes:
  - **断头删行/删列内容保留**：删除跨行/跨列合并单元格的首行或首列时，原主格的非空子块与视觉样式自动迁移至缩减后的新头部单元格，并保证至少 1 个段落，不再丢弃内容或产生 0 子块死格。
  - **隐藏合并格零子块**：被合并隐藏的占位格（`display: 'none'`）在新合并、导入与修复时收敛为 `children: []`；存量旧文档（隐藏格仍含空段落）保持只读兼容且打开时不自动标脏，取消合并或恢复孤立隐藏格时自动补空段落。
  - **去除冗余属性与物理列真源**：`TableRowBlockSchema.createSnapshot` 与 Markdown/HTML 导入不再写入默认 `height: 60`（YNE 等显式源行高继续保留）；不再持久化 `rowspan: 1`、`colspan: 1`、`display: null`；`TableBlockComponent.colLength` 改为读取实时物理列数，`colWidths` 保留字段并自动与物理列数对齐。
  - **冲突自愈零丢失与可恢复投影**：重叠合并冲突在自动自愈或显式“修复表格”时先将让位可见格的非空内容迁移追加到胜出主格再隐藏；`TableModelGrid` 区分阻断错误与可恢复诊断（`isStructurallyUsable`），避免 `colWidths` 瞬时滞后导致选区与菜单冻结。
- Migration Recipe:
  - 存量表格快照与 Yjs 文档无需迁移脚本即可直接加载；若外部单测或断言依赖新建 `table-row` 默认含 `props.height === 60` 或隐藏合并格包含空段落，请按新规范调整断言。
  - 宿主若需离线清理历史并发删除遗留的不可达表格孤儿块，可调用 `collectUnreachableTableBlocks(doc)` 审计，并在确认无协同写入与撤销历史需求时调用 `pruneUnreachableTableBlocks(doc, { force: true })`。
- Affected ai-skills files: `blockcraft-block.md`、`blockcraft-data.md`。

## 0.12.39-beta.9 — `DocumentViewScaleManager` 内置外层滚动舞台与同步锚点锁定（2026-12-14）

- Severity: patch（向后兼容扩展 `DocumentViewScaleAttachOptions` 与新增 `DocumentViewScaleManager.syncLayout(immediate?)`）。
- New APIs:
  - `DocumentViewScaleAttachOptions` 新增可选配置：`viewport`、`stage`、`preserveScrollAnchor`（`boolean | 'top' | 'center'`，默认 `true` 即滚轮锁光标、API 锁水平居中+顶缘）、`surfaceSizing`（`'viewport' | 'intrinsic'`）、`resolveSurfaceWidth`、`flowMinHeightCssVar`、`isActive`、`onViewportResize`、`onLayout`；导出类型 `DocumentViewScaleSurfaceSizing` 与 `DocumentViewScaleScrollAnchorMode`。
  - `DocumentViewScaleManager.syncLayout(immediate = false)`：主动触发外层舞台占位与锚点同步（默认合并下一帧，`true` 为同步刷新）。
- What changed / Why:
  - 切到纯视觉 `transform: scale()` 后，多个宿主若各自维护 `stage` 高度同步、水平居中、`ResizeObserver` 滚动条防抖、`overflow-anchor: none` 与滚轮/按钮锚点锁定，会产生大量重复代码且容易出现 1 帧错位闪跳。
  - 将上述通用舞台逻辑统一收口至框架内部 `DocumentViewScaleStageController`；宿主只需在 `doc.viewScale.attach(surface, { viewport, stage, ... })` 传入三层 DOM 引用即可开箱即用，`detach()` 自动逐项还原内联样式。
- Behavior Changes:
  - 传入 `viewport` 与 `stage` 时，`setScale`/`zoomIn`/`zoomOut`/`reset`/滚轮缩放会在 `applyScale()` 之后、`scale$`/`change$` 广播之前同步完成 `stage` 尺寸更新与滚动锚点恢复，`wheelTarget` 默认指向 `viewport`。
  - 未传入 `viewport`/`stage` 的存量调用保持原行为不变。
- Migration Recipe:
  - 宿主可将手写的 `stage`/`surface` 尺寸计算、`ResizeObserver`、滚轮锚点监听和内联样式清理替换为 `doc.viewScale.attach(surface, { wheel: true, viewport, stage, flowMinHeightCssVar: '--document-flow-min-height' })`，仅保留业务侧偏好持久化与路由恢复钩子。
- Affected ai-skills files: `blockcraft-app.md`。

## 0.12.39-beta.8 — 文档视图缩放切换为纯视觉 `transform: scale()` 并解除分页重算（2026-12-14）

- Severity: patch（无公开 API 签名破坏，但变更了 `DocumentViewScaleManager` 的底层 CSS 投影机制与广播顺序，并要求宿主滚动舞台同步 `stage` 高度与滚动锚点）。
- New APIs:
  - `DocumentViewScaleAttachOptions.wheelTarget?: HTMLElement | null` 与 `onBeforeChange?: (change: DocumentViewScaleBeforeChange) => void`（含 `DocumentViewScalePoint` / `DocumentViewScaleBeforeChange` 类型导出）：支持在外层滚动视口拦截 `Ctrl/Cmd + wheel` 并在写入 `transform` 前同步捕获旧坐标系缩放锚点（含滚轮光标坐标）。
- What changed / Why:
  - 原先 `DocumentViewScaleManager` 通过 CSS `zoom` 缩放文档面。在 macOS WebKit/WKWebView 中，CSS `zoom` 会参与文字排版，导致行高按像素向下取整并在 50%–60% 触发 9px 最小字号回弹，进而触发块 `ResizeObserver` 与分页重算，造成跨页文本位移。
  - 本次将 `DocumentViewScaleManager` 改为纯视觉 `transform: scale(...)`（`transform-origin: top left`，`1x` 及 `detach()` 时恢复原内联样式），同时调整 `setScale()` 先更新 DOM 与 `geometryScale` 再广播 `scale$`/`change$`，并移除 `PaginatedViewController` 对 `viewScale.scale$` 的全量分页重算订阅，使缩放全程 0 重排、0 分页重算。
  - 同步在 `PageFrameLayer` / `pagination.scss` 中通过 `--bc-pagination-total-height` 为 `.bc-pagination-surface` 托底 `min-height`，便于宿主通过 `ResizeObserver(surface)` 同步滚动高度；适配 `TableCoordinateSpace`（区分文档 `transform` 缩放与表格全屏局部 `zoom`）、`BlockFullscreenController`（全屏期间临时解除祖先 `[data-bc-view-scale]` 的 `transform`）、流式演示舞台，并移除 `video-block` 与 `iframe-card` 针对祖先 CSS `zoom` 的反向补偿。
- Behavior Changes:
  - `doc.viewScale` 不再写入 CSS `zoom`，改为写入 `transform` / `transform-origin`；`1x` 时不留内联 `transform`。
  - `scale$` 与 `change$` 的同步订阅者现在读取到的是**已更新后**的 DOM 样式与 `geometryScale`。
  - 视图缩放不再触发分页自然测量失效或分页重算；虚拟渲染仍按 `geometryScale` 正常刷新可见窗口。
- Migration Recipe:
  - 宿主滚动舞台（`viewport > stage > surface`）在切到 `transform: scale()` 后需通过 `ResizeObserver` 观测 `surface` 逻辑高度并同步 `stage.style.height = max(viewportHeight, surfaceHeight * scale)`，水平居中改按视觉像素定位（不再 `/ scale`）；若宿主曾自行做祖先 CSS `zoom` 抵消（如 `1 / ancestorZoom`），需仅在祖先确实存在 CSS `zoom ≠ 1` 时生效。
- Affected ai-skills files: `blockcraft-app.md`、`blockcraft-theme.md`。

## 未发布 — 移除 `@angular/material`、修复 DTS `BlockCraftDoc$1` 导出并完成 Zoneless 适配（2026-12-07）

- Severity: minor（移除 `@angular/material` peerDependency 与 `MatIconRegistry` 依赖，新增导出 `BLOCKCRAFT_COLOR_ICONS`、`provideBlockCraftIcons`、`registerBlockCraftIcons`、`CoreBlockCraftDoc`、`CoreClipboardManager`，放宽 Angular 20–22 与 `@cses/ui` peerDependencies 范围；保留 `BlockCraftDoc` / `ClipboardManager` 既有公共构造器与默认装配语义）。
- New APIs:
  - `BLOCKCRAFT_COLOR_ICONS`、`provideBlockCraftIcons()`、`registerBlockCraftIcons(registry)`（导出自 `@ccc/blockcraft` 与 `components/svg-icon`）：内置 16 个 BlockCraft 多色块图标 SVG 定义并幂等注册到 `@cses/ui` 的 `CsIconRegistry`（保留宿主覆盖）；内置工具栏、块菜单、抓手与斜杠菜单直接使用 `@cses/ui` 的 `<cs-icon [csType]="..." useSvg>` 渲染，未命中时由 `CsIconComponent` 自动降级到全局 `<symbol id="...">` `<use>` 引用。
  - `CoreBlockCraftDoc`（导出自 `@ccc/blockcraft` 与 `framework/doc`）与 `CoreClipboardManager`（导出自 `@ccc/blockcraft` 与 `framework/modules/clipboard`）：显式导出领域核心基类，`BlockCraftDoc extends CoreBlockCraftDoc`、`ClipboardManager extends CoreClipboardManager`。
  - `positionObjectToolbar(options)` 的 `zone?: NgZone` 变为可选参数。
- What changed / Why:
  - **移除 `@angular/material`**：清理 `packages/editor` 中全部 8 处 `@angular/material` 导入、`EditorComponent.registerBundledSvgIcons()`、`SnapshotViewerComponent` 的 `MatIconRegistry` 回退以及 `packages/editor/package.json` 的 `@angular/material` peerDependency，解除宿主去 Material 与升 Angular 21/22 的硬阻塞。
  - **修复发布 DTS 碰撞**：原先 `framework/doc/document.ts` 与 `editor/document.ts` 同名导出 `BlockCraftDoc`（剪贴板同理），导致打包后 `dist/editor/index.d.ts` 生成未导出的 `declare class BlockCraftDoc$1` / `ClipboardManager$1` 并被 `BlockCraft.Doc` 引用。将核心基类重命名为 `CoreBlockCraftDoc` / `CoreClipboardManager` 并公开导出后，DTS 不再产生 `$1` 未导出类。
  - **Zoneless 兼容与 `OnPush`/控制流清零**：清理组件/插件层 16 处 `ngZone.run()` 与 `NgZone.isInAngularZone()` 依赖；修复无 `zone.js` 环境下 `SnapshotViewer` 卡片渲染器（`material-renderers.ts`）直接 `new NgZone()` 抛出 `NG0908`、`ObjectGroupBlockComponent` 在成员销毁期间调用 `getBlockById` 抛错、`RootPlacementLayoutCoordinator.removeEmptyLayouts` 缺失 `ORIGIN_NO_RECORD` 导致微任务污染 Undo 栈等 3 处 Zoneless 实测缺陷；补齐剩余 7 个 `OnPush` 组件（全包 162/162 达成 100% `OnPush`）与最后 3 处 `*ngIf`/`*ngFor` → `@if`/`@for`。
  - **放宽 `peerDependencies`**：`@angular/*` 与 `@angular/cdk` 放宽为 `>=20.0.0 <23.0.0`，`@cses/ui` 要求 `>=4.40.0-beta.0 <5.0.0`。
- Behavior Changes:
  - 工具栏、块菜单、抓手与斜杠菜单的 `svgIcon` 不再读取 `MatIconRegistry`，改为优先读取 `CsIconRegistry` 并兜底到 DOM `<symbol>` sprite；`SnapshotViewerComponent` 默认 `resolveSvgIcon` 同步改为 `CsIconRegistry` + DOM `<symbol>`。
  - `RootPlacementLayoutCoordinator.removeEmptyLayouts` 删除空 `placement-layout` 基础设施容器时使用 `ORIGIN_NO_RECORD`，不再单独写入 Undo 历史。
- Migration Recipe:
  - 若宿主此前在 `MatIconRegistry` 中为 BlockCraft 注册自定义多色图标，改为注册到 `@cses/ui` 的 `CsIconRegistry`（`csIconRegistry.register({ name, svg })`）或继续通过全局 SVG `<symbol>` sprite（如 `bc-iconfont.js`）提供。
  - 若宿主此前使用 postinstall 脚本修补 `node_modules/@ccc/blockcraft/index.d.ts` 中的 `BlockCraftDoc$1`，升级后可直接移除该补丁脚本。
  - 宿主可直接启用 `provideZonelessChangeDetection()` 并移除 `zone.js` polyfill。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-plugins-block.md`。

## 0.12.38 — 协同光标人员标签默认自动隐藏与悬停重显（2026-12-03）

- Severity: patch（按用户指定随 0.12.38 patch 发布；兼容新增配置项 `BlockCraftAwarenessConfig.labelAutoHideMs`，变更协同光标人员名称标签默认可见性交互）。
- New APIs:
  - `BlockCraftAwarenessConfig.labelAutoHideMs?: number | false`（默认 `3000` ms；传 `false` 或 `<= 0` 关闭自动隐藏并保持常驻显示）。
- What changed / Why:
  - 协同场景下多人光标名称标签常驻显示会持续遮挡邻近正文。本次将人员名称标签改为“进入 / 虚拟滚动挂载 / 远端光标移动时展示，3 秒后自动淡出，仅保留伪光标与选区高亮；鼠标移到伪光标或选区上时重新显示”。
- Behavior Changes:
  - **自动展示与收起**：远端光标首次出现、虚拟滚动从卸载态重新挂载进视口、或远端选区真正发生变化时，标签显示 `labelAutoHideMs`（默认 `3000ms`）后通过 `data-visible="false"` 平滑淡出；Awareness 心跳重复推送相同选区、本地编辑重绘或跨块选区已挂载后的局部增减不会误弹标签。
  - **无干扰悬停显示**：伪光标与标签层全程保持 `pointer-events: none`，不拦截点击落光标与拖选；`BlockCraftAwareness` 在 Angular Zone 外通过 `requestAnimationFrame` 合并的视觉坐标命中检测（复用 `getElementVisualRect`，兼容旧版 WebKit 缩放）识别悬停，对 2px 折叠光标提供横向热区扩展，对多行/跨块非折叠选区覆盖全部高亮片段，悬停期间暂停自动隐藏且拖拽态（`buttons !== 0`）不误触发。
  - **滚动性能优化**：所有标签隐藏并完成淡出后，滚动不再调度 rAF 或读取伪光标几何；再次悬停显现前即时刷新视口与锚点坐标，避免错位跳动。
- Migration Recipe: 无需迁移现有代码即可获得默认自动隐藏与悬停显示体验；若宿主希望恢复旧版标签常驻显示，构造 `BlockCraftAwareness` 时传入 `{ labelAutoHideMs: false }` 即可。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-selection.md`。

## 0.12.33 — 行内图片与行内对象收口为左右侧浮动环绕（2026-12-02）

- Severity: patch（按用户指定随 0.12.33 patch 发布；行内图片与行内对象环绕布局统一收口为贴边原生 CSS `float: left / right`，新增左/右环绕布局常量与静态壳体投影辅助函数，移除包内旧双侧分片投影模块 `inline-fragment-layout.ts`；历史文档零迁移成本直接兼容）。
- New APIs:
  - `@ccc/blockcraft`（`embeds/image` 与 `framework/block-std/inline/image-data`）新增导出 `resolveInlineFloatDirection(side, x)` 与 `applyStaticInlineFloatShellStyles(shell, frame, width, height, options)`。
  - `plugins/img-toolbar/widgets/inline-image-layout-options` 导出 `InlineWrapLayoutValue`（`'wrap-left' | 'wrap-right'`）、`INLINE_IMAGE_WRAP_LEFT_LAYOUT_OPTION`（`左环绕`，图标 `bc_fuwenben-qianruzuo`）、`INLINE_IMAGE_WRAP_RIGHT_LAYOUT_OPTION`（`右环绕`，图标 `bc_fuwenben-qianruyou`）、`INLINE_IMAGE_WRAP_LAYOUT_OPTIONS`；移除临时单按钮常量 `INLINE_IMAGE_WRAP_LAYOUT_OPTION`。
- What changed / Why:
  - 原先的双侧 DOM 克隆分片投影（`InlineFragmentProjection`）在编辑、选区、IME 与跨页切分时需拆分/还原 `TextBlot` 并重排局部行盒，且浮动壳体叠加纵向 `gap`（`height + 12px`）会导致刚好 `N` 行高的图片侵入第 `N+1` 行顶部 `1px` 而多避让一行，同时只读 `SnapshotViewer` 因不挂载 `InlineRuntime` 无法还原浮动环绕。
  - 本次统一收口为贴边原生 CSS `float: left / right` + 仅水平避让外边距（上下外边距 `0px`），并在 `toView` 静态输出浮动几何与 CSS `:has(...)` BFC 收口，使编辑态、`SnapshotViewer` 与打印/PDF 导出完全一致。
- Behavior Changes:
  - **历史数据无损兜底（不静默改写 Yjs）**：存量 `{ wrap: true, side: 'right' }` 渲染为左环绕（`float: left`）；`{ wrap: true, side: 'left' }` 渲染为右环绕（`float: right`）；历史四周型 `{ wrap: true, side: 'auto', x }` 及无 `side` 的行内形状/艺术字/贴纸按 `(x ?? 0) >= 0.5` 自动贴靠右环绕、`< 0.5` 贴靠左环绕，仅在用户主动切换布局或拖拽释放时写入新贴边属性。
  - **1:1 行内图片填充与精准避让行数**：行内图片改为显式 `width × height` + `object-fit: fill`，环绕态移除锚点默认 `0 2px` 左右外边距，浮动壳体仅保留水平正文间距（左环绕 `margin: 0 gap 0 0`、右环绕 `margin: 0 0 0 gap`），`N` 行高图片严格避让 `N` 行。
  - **图片与行内对象工具栏**：流式（上下型）与浮动（衬于文字下方/浮于文字上方）块级 `ImageToolbar` 的“图片布局”弹窗、行内图片 `InlineImageToolbar`、行内对象 `InlineObjectToolbarComponent` 及 `StickerToolbarPlugin` 均直接提供 **左环绕 / 右环绕**；行内环绕对象拖拽阈值统一为 `5px`，释放时按落点中心相对容器宽度中点吸附左/右环绕。
  - **跨页防孤留**：`InlineFloatLayoutController.paginationBoundarySession()` 按方向校验段中浮动锚点与文字行边界，防止缩放（如 `70%`）或段中换行时将浮动图片孤留在上一页底部而后续环绕文字整体落入下一页。
- Migration Recipe: 存量 Yjs 文档、JSON 快照与 HTML 数据无需任何迁移脚本即可自动贴边兜底渲染。若宿主自定义菜单曾引用内部常量 `INLINE_IMAGE_WRAP_LAYOUT_OPTION` 或派发 `'wrap'`，请改为展开 `...INLINE_IMAGE_WRAP_LAYOUT_OPTIONS`（`'wrap-left'` / `'wrap-right'`）。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-inline.md`、`blockcraft-embed.md`、`blockcraft-block.md`、`blockcraft-plugins-toolbar.md`。

## 0.12.33 — 外部文件拖入空白区响应与拖拽离开清理（2026-12-02）

- Severity: patch（随 0.12.33 patch 发布；兼容新增可选宿主元素 `DocConfig.fileDropHost`，修复外部文件拖入空白区无响应及移出后蓝线残留）。
- New APIs: `DocConfig.fileDropHost?: HTMLElement | null`。
- What changed / Why: 外部 OS 文件拖入此前仅在 `root.hostElement` 上监听 `dragenter`，命中根容器留白、块间外边距、首尾留白时直接返回，且 `dragleave` 仅按视口 `0..innerWidth/innerHeight` 判断退出，导致纸面空白处不响应、拖向侧栏/标题头或快速甩出 WebView 窗口后蓝线残留。
- Behavior Changes:
  - 作用域内未直接命中流式块时，按 `clientY` 基于当前已挂载流式子块（排除 `placement-layout` 浮动层）回退到最近块的 `before / after`；蓝线初始隐藏，仅在非只读且允许插入时显示。
  - 移出有效正文作用域（含移入 `.bc-page-header`、嵌套编辑器、纸面水平宽度外区域）或 `dragleave` 的 `relatedTarget` 为 `null`（离开窗口/WebView）、`readonlySwitch$`、`doc.destroy()` 时立即清理蓝线与监听，不再误拦截作用域外释放。
- Migration Recipe: 默认以 `doc.root.hostElement` 为作用域；若宿主在 `root.hostElement` 外有首尾空白热区，可在构造 `BlockCraftDoc` 时传入 `fileDropHost: editorHostElement`。
- Affected ai-skills files: `blockcraft-app.md`。

## 0.12.32 — 列表块排除首行缩进（2026-12-01）

- Severity: patch（按用户指定随 0.12.32 patch 发布；新增公共判定函数 `supportsParagraphFirstLineIndent`，收敛 `bullet`/`ordered`/`todo` 的首行缩进行为）。
- What changed / Why: 列表块（`bullet`、`ordered`、`todo`）采用 Flex 前缀布局并由 `depth` 管理 Tab 层级缩进；将 `props.fli` 投影到列表 `.edit-container` 会拉开列表标记与首行正文之间的空白，而整体右移列表又与 Tab 层级缩进语义冲突。本次统一将列表块排除出首行缩进体系，与纯文本块一致。
- New APIs: 导出 `supportsParagraphFirstLineIndent(flavour: string | null | undefined): boolean`（来自 `@ccc/blockcraft` 及 `@ccc/blockcraft/framework/block-std/typography`）；`ParagraphSettingsDialogData.allowFirstLineIndent?: boolean`（缺省跟随 `allowTextSettings`）。
- Behavior Changes:
  - 编辑态 `EditableBlockComponent` 与只读快照预览 `createEditableContainer` 对 `bullet`、`ordered`、`todo` 不再投影 `text-indent`（老文档残留的列表 `fli` 立即失效，不自动改写 Yjs 数据）。
  - `editableBlockCreateSnapShotFn` 与 `resolveNextParagraphStyle` 不再为列表块写入或延续 `fli`（段落转列表、列表回车自动清理）。
  - `TextToolbarHelper.getCurrentCommonAttrs` / `updateBlockProps` 与格式刷仅在支持首行缩进的块间汇总和写入 `fli`；纯列表选区打开“段落设置”弹窗隐藏缩进分组，混合选区提交 `fli` 仅写入非列表块。
  - HTML 适配器不再为列表项 `<li>` 导入或导出 `data-bc-fli` / `text-indent`。
- Migration Recipe: 无需迁移已有文档数据。自定义工具栏或扩展若需判断某块是否支持首行缩进，请直接调用 `supportsParagraphFirstLineIndent(flavour)`，不要对列表块手动写入 `props.fli`；列表层级缩进继续使用 `props.depth`。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-adapter.md`。

## 0.12.30 — 链接边界续写与混合文本粘贴（2026-11-30）

- Severity: patch（按用户要求发布链接输入边界及 URL 粘贴修复）。
- What changed / Why: 输入格式在链接边界停止自动继承 `a:link`，避免链接之后的正文继续扩展链接；普通文本粘贴按 HTTP(S) URL 分段，仅给实际 URL 添加链接属性，避免匹配消息后缀却将整条消息设为链接。
- Behavior Changes: 链接末尾直接输入、空格续写和 IME 提交使用正文链接语义并保留其他字符外观；混合消息、多个链接和多行粘贴识别各自 URL，中文标点、引号、包围括号及末尾句读留在正文中，URL 内配对括号、查询参数和片段保留。普通光标、跨块替换和 gap 粘贴共用规则；显式纯文本粘贴及纯文本块不自动链接。保留 HTML 原始链接范围、链接内部编辑、纯 URL 粘贴及选中文字后粘贴 URL 设置链接；显式待输入链接命令作用于下一次插入，之后按光标边界判断是否继续。
- Migration Recipe: 无 API、配置或文档数据迁移。希望扩展已有链接的调用方可在链接内部编辑，或使用已有格式命令明确设置目标范围；不再依赖末尾自动继承。既有错误链接数据不自动改写。
- Affected ai-skills files: `blockcraft-input.md`。

## 0.12.30 — 物料工具栏跟随模型选区（2026-11-30）

- Severity: patch（修正默认交互的关闭判定；随 0.12.30 发布）。
- What changed / Why: `MaterialToolbarPlugin` 的普通显示生命周期统一跟随模型整块选区，避免文档级指针监听取消刚由选区安排的打开任务；`WeatherToolbarPlugin` 继承相同规则。
- Behavior Changes: 日期、天气、人员的有效整块选区仍存在时，外部指针或焦点事件不再独立关闭或取消待打开任务；选区移走、清空或失效时按原规则关闭。工具栏接管焦点并释放模型选区后，保留外部退出、Escape、只读、停用与销毁清理，以及日期双击设置入口。
- Migration Recipe: 无 API 或文档数据变更。宿主需要主动结束物料选择时使用已有选区 API 清空或切换模型选区，不依赖一次不改变选区的外部指针事件隐藏工具栏。
- Affected ai-skills files: `blockcraft-plugins-toolbar.md`。

## 0.12.29 — 段落间距与媒体拖拽优化（2026-11-30）

- Severity: patch（按用户指定版本发布；扩展既有间距范围，无新增导出）。
- What changed / Why: 段前距 `psb`、段后距 `psa` 上限统一扩展为 240pt，使首页正文可用一个正常字号段落避开较高的浮动头部。
- APIs: 继续共用 `normalizeParagraphSpacing(value)`，接受 0–240pt，无新增导出。
- Behavior Changes: 设置面板、块渲染、快照工厂、只读快照、虚拟高度估算及 HTML 导入导出统一支持新的段前段后距范围；默认间距、分页和回车默认规则不变。
- Migration Recipe: 宿主继续共用原校验函数；已有合法数据无需迁移。新范围需要消费本次实现后的构建，旧版会忽略超过 120pt 的值。仅需首段避让的模板可显式配置 `nextParagraphStyle: 'body'`，在段末回车恢复普通正文；段中拆分仍沿用既有样式规则。
- Other fixes: 修复媒体旁拖拽创建分栏的命中范围。
- Compatibility: 本版本还包含下列段落文字方向 API 移除，相关宿主需按下一条迁移。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-block.md`。


## 0.12.29 — 移除段落文字方向（2026-11-30）

- Severity: major（删除公共属性与导出；随指定的 0.12.29 版本发布，仍属于需要宿主适配的破坏性变更）。
- What changed / Why: 移除段落文字方向功能及其属性、公共函数和渲染投影，使设置入口与数据能力保持一致。
- Breaking Changes: 移除 `IEditableBlockProps.dir`、`ITextCommonAttrs.paragraph.dir` 和公共函数 `normalizeParagraphDirection()`；段落设置的数据与提交类型不再包含 `dir`。
- Behavior Changes: 快照工厂不再生成段落方向字段，设置面板和格式刷不再读写方向；编辑态、只读快照及 HTML 导出忽略旧段落 `dir`，HTML 导入不再读取标准 `dir` 或 CSS `direction`。不自动改写已有 Yjs 数据，不改变 `textAlign`、`fli`、行距、装饰线或对象横排／竖排 `textDirection`。
- New APIs / Deprecations: 无新增 API；上述方向 API 直接移除。
- Migration Recipe: 删除宿主对段落 `dir` 的读写、公共函数引用和自定义方向控件。已有快照可继续加载，遗留方向字段不再影响显示；宿主如需物理清理持久化字段，可在其数据迁移流程中删除。

  ```ts
  // Before
  import {normalizeParagraphDirection} from '@ccc/blockcraft';
  doc.schemas.createSnapshot('paragraph', ['正文', {dir: normalizeParagraphDirection('rtl'), fli: 2}]);
  // After
  doc.schemas.createSnapshot('paragraph', ['正文', {fli: 2}]);
  ```

- Affected ai-skills files: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-adapter.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-plugins-formatting.md`。

## 0.12.28 — 只读浮动动作独立显示策略（2026-11-27）

- Severity: patch（按用户指定发布兼容的可选显示策略）。
- New APIs: `FloatTextToolbarPluginOptions.readonlyDisplayPolicy?: 'follow-editing' | 'independent'`。
- What changed / Why: 让阅读协作动作拥有独立的显示决策，宿主无需改写编辑档位或同步两个显示开关。
- Behavior Changes: 默认 `follow-editing` 完整保留既有门禁；显式 `independent` 只在只读文档或锁定选区绕过 `enabled`、`setEnabled()` 和 `textToolbar.enabled`，保留延迟、选区存活、动作可见性、权限重检、只读写入保护及浮层生命周期。
- Migration Recipe: 需要独立只读动作的宿主显式配置 `readonlyDisplayPolicy: 'independent'`，移除临时编辑策略覆盖；其他调用方无需修改。无需迁移文档数据。
- Affected ai-skills files: `blockcraft-plugins-formatting.md`。


## 未发布 — 根虚拟化管理器内部职责拆分（2026-11-26）

- Severity: patch（内部架构重构，无外部接口或行为变化；不调整版本号）。
- What changed / Why: 将后台预取任务与交互暂停、只读诊断快照、已协调窗口快照、连续高度的来源/语义缓存与估算回放、块导航任务与几何校正分别迁入内部模块，明确任务、缓存和调度状态的归属；管理器继续统一协调根模型、唯一高度索引、投影交接、挂载与租约。
- Behavior Changes: 无。保留公开接口、分页桥接函数与 manager 身份、同步测量及 IME 提交时序、单帧调度、失效 revision、挂载预算、所有权判断和资源释放顺序；不新增监听、DOM 测量或后台任务，不改变默认配置及文档数据。
- Migration Recipe: 宿主无需修改接入、配置或文档数据；内部模块不作为新增扩展点导出。
- Affected ai-skills files: `blockcraft-perf.md`。

## 0.12.26 — 文档关闭清理本机未完成上传（2026-11-26）

- Severity: patch（按用户要求修复关闭后的上传占位，并发布兼容的可选取消参数）。
- What changed / Why: 图片、视频、音频、附件共用本机上传登记，在整篇文档销毁前清理仍未落地的地址，避免正常关闭后留下永久上传占位。
- New APIs: `DocFileUploadOptions.signal?: AbortSignal`；`DocFilePort` / `DocFileService` 三个上传方法新增可选第三参数 `options?: DocFileUploadOptions`。
- Behavior Changes: 关闭时清空已登记本机上传的 `src` / `url` 并发送取消信号，不新增 Undo 历史；保留其他属性、成功资源、替换后的地址、协同端上传、只读和锁定数据。普通块视图销毁不清理共享地址；迟到回调不能重新写回。视频内存复用按取消作用域隔离。
- Migration Recipe: 现有两个参数上传实现继续兼容；需要真正取消请求的宿主将 `options?.signal` 转交底层上传器。必须先 `doc.destroy()`，再关闭协同、本地持久化及 `Y.Doc`；强杀进程及历史无归属临时地址不由此机制恢复。
- Deprecations: 无。
- Affected ai-skills files: `blockcraft-app.md`、`blockcraft-block.md`。

## 0.12.25 — 表格坐标换算内部职责拆分（2026-11-26）

- Severity: patch（内部架构重构，无外部接口或行为变化）。
- What changed / Why: 将浏览器缩放语义探测与 BCR/visual/layout/style 坐标换算迁入内部 `TableCoordinateSpace`，集中维护位置与尺寸的兼容规则。
- Behavior Changes: 无。保留模块级惰性探测缓存、无 DOM 兜底、普通态/全屏态实时缩放来源、独立 position/size 换算和既有零缩放守卫；组件保留原委托入口，不新增探测、布局读取或订阅，不改事件协调、结构命令、公共/受保护成员及文档格式。
- Migration Recipe: 宿主无需修改接入、配置或数据；内部坐标模块不作为新增扩展点导出。
- Affected ai-skills files: `blockcraft-block.md`。

## 0.12.25 — 表格行列拖排内部职责拆分（2026-11-26）

- Severity: patch（内部架构重构，无外部接口或行为变化）。
- What changed / Why: 将行列拖排与菜单移动的合并闭包、预览、落点吸附及原子提交迁入 `TableReorderController`，明确拖排职责边界；复制操作沿用同一闭包规则。
- Behavior Changes: 无。保留公共方法及受保护会话字段形式、菜单命令的原组件虚派发、坐标换算、稳定 ID 校验、协同漂移补偿、列宽预校验和原有取消/清理顺序；不新增监听、订阅或布局测量，不改模板、样式、Undo 或文档格式。
- Migration Recipe: 宿主无需修改接入、配置或数据；内部控制器、会话类型及能力适配器不作为新增扩展点导出。
- Affected ai-skills files: `blockcraft-block.md`。

## 0.12.25 — 表格单元格选区内部职责拆分（2026-11-26）

- Severity: patch（内部架构重构，无外部接口或正常交互行为变化）。
- What changed / Why: 将单元格拖选、矩形扩展和模型选区同步迁入 `TableCellSelectionController`，挂载单元格及分页续片的高亮差分归 `TableCellSelectionProjection`，明确手势与视图缓存的资源归属。
- Behavior Changes: 正常交互不变。保留公共/受保护成员形式、原组件身份、同格原生选择、跨格接管、末目标刷新与提交顺序及矩形边条差分；`SelectionManager` 继续唯一持有模型选区。销毁额外解除原点 mouseleave 监听，避免已销毁实例继续晋升拖选，不提交未完成选区；不改模板、样式、Undo 或文档格式。
- Migration Recipe: 宿主无需修改接入、配置或数据；内部控制器、投影器和能力适配器不作为新增扩展点导出。
- Affected ai-skills files: `blockcraft-block.md`。

## 0.12.25 — 表格边缘 UI 内部职责拆分（2026-11-26）

- Severity: patch（内部架构重构，无外部接口或行为变化）。
- What changed / Why: 将表格抓手、结构工具栏、菜单 ID 锚点、悬停定位及调度/清理迁入实例级 `TableEdgeUiController`，明确 UI 资源归属。
- Behavior Changes: 无。保留公共方法和受保护字段形式、原组件绑定身份、稳定 ID 校验、选择与拖排交接、分页续片查询、刷新合并和资源释放顺序；不改模板、样式、默认交互或文档格式。
- Migration Recipe: 宿主无需修改接入、配置或数据；内部控制器及能力适配器不作为新增扩展点导出。
- Affected ai-skills files: `blockcraft-block.md`。

## 0.12.25 — 表格列宽内部职责拆分（2026-11-26）

- Severity: patch（内部架构重构，无外部接口或行为变化）。
- What changed / Why: 将表格的自动列宽观察、内容测量、均分、拖宽预览与提交迁入实例级 `TableColumnSizingController`，明确异步测量及手势的状态和清理归属。
- Behavior Changes: 无。保留列宽公共方法与受保护成员形式、原生事件优先权、稳定 cell ID 提交、Undo、只读/IME 守卫、协同失效和分批预算；复用原有观察器及坐标换算，不改模板、样式、默认值或文档格式。
- Migration Recipe: 宿主无需修改接入、配置或数据；内部模块不作为新增扩展点导出。
- Affected ai-skills files: `blockcraft-block.md`。

## 0.12.25 — 表格分页测量与投影职责拆分（2026-11-26）

- Severity: patch（内部架构重构，无外部接口或行为变化）。
- What changed / Why: 从表格块迁出自然几何/安全锚点测量与分页投影，由内部测量器维护结构缓存，投影控制器统一持有续片、临时样式、锁高、全屏暂停和销毁恢复状态。
- Behavior Changes: 无。保留原分页公共方法及访问注册、选择/命中/抓手协作、缩放、缓存与预算、异常恢复和禁用的续页表头策略；不更改模板、样式、模型数据、Undo 或协同路径，不新增订阅或测量入口。
- Migration Recipe: 宿主无需修改接入、配置或文档数据；内部模块不作为新增扩展点导出。
- Affected ai-skills files: `blockcraft-block.md`。

## 0.12.25 — 固定工具栏内部职责拆分（2026-11-26）

- Severity: patch（内部架构重构，无外部接口或行为变化）。
- What changed / Why: 外提固定工具栏 HTML/SCSS，按实例分离响应式布局、格式刷、插入、分栏命令与状态读取，收束原组件中的状态及生命周期职责。
- Behavior Changes: 无。保留原 selector、Input/Output、构造参数、命令入口、DOM 层级、样式、选区/权限校验、事务及撤销分组；新内部模块不从公共 barrel 导出，不新增订阅或测量路径。
- Migration Recipe: 无需修改宿主接入、配置或文档数据。
- Affected ai-skills files: `blockcraft-plugins-toolbar.md`。

## 未发布 — 连续标题组结束后切页（2026-11-25）

- Severity: patch（按用户明确的分页边界调整，不修改版本号）。
- What changed / Why: 连续同类型且 `heading` 属性一致的内容型分页块合并后独占一页，组结束时切页，避免后续正文继续并入标题组。
- Behavior Changes: 两个及以上块的合并组与后续普通内容分开；单个标题或 callout 仍带后续普通内容。无标题 callout 的连续组遵循同一边界。类型/标题属性变化或显式分页符重新开始分组；组末、连续分页符和文档末尾不产生空页。源数据与分页文档的纸页演示保持。
- Migration Recipe: 无数据或配置迁移；从 0.12.22 升级后，合并组之后的正文默认另起一页。
- Affected ai-skills files: `blockcraft-plugins-util.md`。

## 未发布 — 演示封面背景由舞台层铺满（2026-11-25）

- Severity: patch（封面背景布局与兼容性调整，不修改版本号）。
- What changed / Why: 流式演示将封面图片与底部渐白遮罩移到未缩放舞台层，移除封面块内的负 margin 外扩和图片缩放补偿，避免背景依赖正文留白及 zoom 的反向抵消。
- Behavior Changes: 图片按舞台实际宽高居中 cover 裁切；标题、作者和时间保留原缩放。无图时保留白底；正文页恢复源背景，返回封面复用背景层，退出与销毁时清理。分页演示、源快照和配置字段保持原契约。
- Migration Recipe: 普通宿主无需调整；依赖 `demo-cover-block .banner` 的自定义样式应移除旧的坐标补偿。舞台背景的内部 class 不作为新增扩展点。
- Affected ai-skills files: `blockcraft-plugins-util.md`、`blockcraft-theme.md`。

## 0.12.22 — 流式演示合并连续同类型且标题属性一致的块（2026-11-25）

- Severity: patch（按用户指定发布演示分页规则调整）。
- What changed / Why: 流式演示将相邻且 `flavour`、`props.heading` 均一致的块合并到同一演示页，不限定为 `paragraph`，避免同类标题或 callout 逐个占页。
- Behavior Changes: 分组与后续普通内容留在同一页；内容型分页块的类型或标题属性变化时切页，普通内容会中断标题连续性。连续无标题 callout 也合并；`heading` 缺省与显式 `0` 按原值区分。显式分页符始终切页且不进入页面；分页文档的纸页演示保持原规则。仅分析顶层快照，不改写源文档数据。
- Migration Recipe: 无数据或配置迁移；需要将符合合并条件的相邻块分别演示时，在它们之间插入显式 `page-divider`。
- Affected ai-skills files: `blockcraft-plugins-util.md`。

## 未发布 — Word 式段落设置、首行缩进与文字方向（2026-11-24）

- Severity: minor（新增可选段落格式；不修改 package.json 版本）。
- What changed / Why: 固定工具栏段落设置新增“无／首行缩进”和字符缩进量，避免使用空格模拟排版；支持混合值、预览、批量应用和格式刷。右键菜单增加“段落设置…”入口，复用同一弹窗与选区事务，不依赖固定工具栏组件。弹窗统一控件高度，按常规/缩进/间距/预览分区，装饰线独立页签，行距类型和设置值复用原 lh。
- New APIs: `IEditableBlockProps.fli?: number | null`（0–20 字符，1 字符 = 1em），`normalizeParagraphFirstLineIndent(value)`；`IEditableBlockProps.dir?: 'ltr' | 'rtl' | null` 与 `normalizeParagraphDirection(value)`；`EditorContextMenuComponent.paragraphSettingsEnabled` 默认 false，新增 `paragraph-settings` 动作。
- Behavior Changes: 只有显式设置 fli 的富文本首行缩进，原有文档默认不变；列表标记、depth、Y.Text 内容保持。换段沿用原有下一段样式策略。代码／Mermaid 源码／艺术字等纯文本块排除。保存、协同、撤销和只读快照预览使用同一字段。显式 dir 仅投影到富文本容器，与 textAlign 独立，不改变对象横排/竖排。旧文档缺省方向继续继承原文档。
- Migration Recipe: 无需迁移旧文档；需要默认两字符缩进时，在新段落快照 props 中传 `{fli: 2}`，清除时通过现有格式事务写 `{fli: null}`。HTML 新增 data-bc-fli / text-indent；方向使用标准 HTML dir/direction，过滤 props 的宿主需保留 fli/dir。标准 Markdown 按原能力降级。
- Deprecations: 无。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-plugins-util.md`、`blockcraft-plugins-formatting.md`、`blockcraft-adapter.md`。

## 未发布 — 组合块直接成员白名单（2026-11-23）

- Severity: patch（按用户要求收紧组合块 Schema，不修改版本号）。
- What changed / Why: `ObjectGroupBlockSchema.metadata.includeChildren` 从通配符改为当前支持浮动定位的 8 类内置块及显式例外填写区，并移除会优先放行其他类型的旧 `excludeChildren`。
- Behavior Changes: 组合只允许直接插入或移入 `image`、`sticker`、`shape`、`text-box`、`word-art`、`weather`、`date-card`、`person-card`、`render-unit`；普通正文、表格、布局节点及嵌套组合被拒绝。填写区仅在成员 Schema 中放行，不新增独立浮动能力，创建组合命令仍要求绝对定位能力。成员内部子树继续遵循各自 Schema；现有快照不自动清理。
- Migration Recipe: 自定义组合成员需在宿主 Schema 中显式扩展 `includeChildren`，仅声明绝对定位能力不会自动加入白名单；沿用该白名单时不要保留旧的 `excludeChildren`。已有内置浮动成员无需调整数据。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-block.md`。

## 0.12.19 — 正文块抓手与编辑体验解耦（2026-11-23）

- Severity: patch（交互默认行为调整）。
- What changed / Why: `blockController.enabled` 和 `hoverMenu` 的默认值在所有模式及档位中均为 true，移除 immersive 隐藏入口和 light 关闭悬停菜单的预设；插件及主题不再用 `native.layoutControls` 隐藏正文块抓手。
- Behavior Changes: 用户个性化配置独立决定抓手显隐和菜单触发；只读、锁定、浮动对象选区隐藏正文入口及 `moveExistingBlocks` 移动限制仍保持。
- Migration Recipe: 宿主关闭抓手请显式传 `overrides: {plugins: {blockController: {enabled: false}}}`，需要仅点击菜单时传 `hoverMenu: false`。不要再依赖编辑档位或 `native.layoutControls` 隐藏正文块入口；切换档位时保留用户 overrides。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-plugins-block.md`、`blockcraft-theme.md`。

## 未发布 — 常驻占位提示聚焦时隐藏（2026-11-23）

- Severity: patch（按用户要求调整常驻提示交互，不修改版本号）。
- What changed / Why: `PlaceholderPlugin` 的 `meta.plhMode: 'always'` 提示在用户聚焦空块时隐藏，避免提示文案干扰填写。
- Behavior Changes: 同块文本选区隐藏该块的常驻提示；切换到其他块或清除选区后，仍为空则恢复。普通 focused 模式、IME 隐藏、只读下未聚焦提示和 Snapshot Viewer 保持原行为。复用现有选区通知，不增加逐块订阅或 DOM 测量。
- Migration Recipe: 无数据或配置迁移，`plh` / `plhMode` 存储格式不变。
- Affected ai-skills files: `blockcraft-plugins-util.md`、`blockcraft-block.md`。

## 未发布 — 表格单元格行列操作入口补齐（2026-11-23）

- Severity: patch（扩展表格菜单入口，不修改版本号）。
- What changed / Why: 格内文字及单元格留白右键复用已有插入、删除行列命令，不必先建立单元格区域选区；单格及区域紧凑工具条增加“插入行/列”二级菜单。
- Behavior Changes: 光标状态按右键命中的格操作，同格文字范围使用所属格；已有区域、整表和对象菜单优先。合并格覆盖完整模型跨度，执行前按稳定 ID 重解位置并复查权限。保留文本剪贴板、选区、Undo 和浮动工具栏开关语义；跨格文字范围不提供单格结构动作。
- Behavior Changes（工具条）: 单格/区域工具条的插入按钮支持 hover、点击与键盘导航；命令执行后关闭二级面板，并沿用现有 ID 锚点、合并跨度、权限和撤销规则。行列菜单与展开态保留直接插入按钮。
- Migration Recipe: 无数据或配置迁移。已注册 `ContextMenuPlugin` 的宿主自动获得新右键入口，内置表格自动获得工具条入口。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-inline.md`、`blockcraft-plugins-util.md`。

## 未发布 — 轻编模式支持对象移动（2026-11-19）

- Severity: patch（按用户要求调整轻编默认交互，不修改版本号）。
- What changed / Why: 轻编默认开启 `native.moveExistingBlocks`，允许通过现有对象本体和边缘入口拖动；隐藏顶部对象浮动按钮时仍保留透明边缘命中，避免恢复移动后丢失边缘选择入口。
- Behavior Changes: 浮动对象移动、流式对象及正文块原有入口排序、浮动对象方向键微调复用统一移动策略。整组选框与缩放抓手、组内文字编辑时隐藏祖先框、悬停提示关闭和顶部对象浮动按钮隐藏保持。内容区域边缘仍只选择，排序仍使用其原有顶部抓手；只读、锁定、定位限制、撤销与取消规则保持。
- Migration Recipe: 宿主无需迁移数据；需要原禁移体验时使用 `doc.interaction.setExperience('light', {native: {moveExistingBlocks: false}})`。已有显式覆盖继续优先，专注及其他档位默认值不变。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-theme.md`、`blockcraft-plugins-block.md`。

## 0.12.17 — 字体阴影、组合缩放与轻编对象选择修复（2026-11-18）

- Severity: patch（修复对象文字与组合交互，新增兼容的可选交互配置）。
- What changed / Why: 字体阴影不再覆盖行内文字颜色，渐变与描边保持既有语义；修复组内成员已到最小尺寸时无法整体放大的问题；组合像素尺寸统一最多两位小数；轻编整组选中显示边框，组内文字编辑隐藏祖先框，对象边缘仍可选中。
- New APIs: `native.groupContentOutline: boolean`，通过 `EditorInteractionOverrides.native` 可选覆盖；新增布尔根属性 `data-bc-interaction-group-content-outline`。该项默认 true，仅轻编默认 false；专注/immersive 继续由既有 `groupOutline: false` 关闭全部组合边框。
- Behavior Changes:
  - 组合创建、整体缩放和边界重算的外框 `width/height`、整体缩放写入的固定成员像素宽高，从三位统一为最多两位；先统一边界端点，再推导尺寸与局部坐标，避免重算、撤销/重做的外框漂移。预览保留计算精度，最小/最大尺寸附近的取整误差归回合法边界；四角等比缩放的文字缩放及图片填充语义按取整前请求判断。原生比例尺寸 `wr/ar` 保留四位/六位精度，组合/解组仍转换参考平面。
  - 轻编 `groupOutline` 默认从 false 改为 true；`groupContentOutline` 为 false，不显示祖先框。公共拾取入口不再因禁止移动而跳过本体或显式边缘的选择；正文、缩放抓手、嵌套对象和锁定边界仍按原有职责处理。混排、布局、设计、专注保持原有表现；显式 `groupOutline: false` 仍关闭所有组合边框，不改变抓手独立显隐。
- Migration Recipe: 普通宿主无需迁移已有数据，后续组合几何写入采用新精度；不要把 `wr/ar` 强制取两位，也不要依赖组尺寸的第三位小数。轻编需要保持全部组合边框隐藏时，使用 `doc.interaction.setExperience('light', {native: {groupOutline: false}})`；需要组内提示时，使用 `doc.interaction.setExperience('light', {native: {groupContentOutline: true}})`。旧的总开关覆盖继续生效；事务、Undo、只读和打印路径保持。
- Deprecations: 无。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-theme.md`、`blockcraft-plugins-block.md`、`blockcraft-block.md`。

## 0.12.16 — 缩放选框样式收敛到组件（2026-11-18）

- Severity: patch（兼容的可选组件输入与选框样式修复）。
- What changed / Why: `ShapeResizerComponent` 统一负责边框、八向抓手和旋转按钮的几何样式，移除祖先选择器的重复覆盖与衬底浮层复制计算样式的补偿，避免抓手移入浮层后回退为 2px 边框。
- New APIs: `frameOffset: number = 2`（布局像素，允许负值）、`frameRadius: number = 0`。
- Behavior Changes: 组件自身默认线宽由 2px 改为 1px；内置块原有 1px 外观及各自偏移保持。衬底对象复用原组件输入；模式显隐、焦点提示、抓手命中区域、缩放/旋转与 Undo 逻辑不变。
- Migration Recipe: 普通宿主无需调整数据。直接使用组件的自定义块应将祖先 CSS 的几何覆盖迁到输入：Before：`.custom > shape-resizer .shape-resizer__frame { outline-offset: 0; }`；After：`<shape-resizer [target]="surface" [frameOffset]="0" />`，圆角使用 `[frameRadius]="4"`。内部 `--_bc-resizer-frame-offset` 不作为公开主题 token。
- Deprecations: 无 API 删除；不再推荐从块样式穿透覆盖抓手几何。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-theme.md`。

## 0.12.14 — 选区语义通知去重与剪贴板同步（2026-11-17）

- Severity: patch（选区通知语义收敛与 gap URL 粘贴修复）。
- What changed / Why: 原生 copy/cut/paste 在模型投影端点一致时跳过 recalculate；不同 DOM 端点归一化为同一模型时不再重复广播。gap 前后粘贴单个 HTTP/HTTPS 地址复用普通光标的 URL 识别与链接属性，保留原块、插入位置和撤销选区。
- Behavior Changes: selectionChange$、changeObserve()、nextChangeObserve() 仅在 anchor/head、端点类型及其字段、commonParent 或方向变化时通知。重复 null 也去重；首次订阅仍立即得到当前值。同一模型的显式写入继续修复焦点、DOM 投影与选中样式；剪贴板仍保留未同步原生选区的时序兜底。
- Internal API: SelectionManager.isNativeSelectionSynchronized(nativeSelection: Selection): boolean，用于原生命令边界的只读端点比对，无布局测量或 Range 写入。
- Migration Recipe: 依赖重复选区通知刷新文字内容/格式的宿主应改订阅 model.contentChange$；nextChangeObserve() 等待真实模型变化，不再由重复回读或相同 replay 唤醒。事件 payload 和文档数据格式不变。
- Affected ai-skills files: blockcraft.md、blockcraft-selection.md。

## 未发布 — 形状文字填充按 Word 式选择范围执行（2026-11-17）

- Severity: minor（新增可持久化行内填充与可选组件意图；不修改 package.json 版本）。
- What changed / Why: 形状纯色、渐变、无填充和不透明度按整块/划词/光标执行，避免填充入口只改父默认值或强制覆盖局部文字。
- New APIs: `ITextStyles['t:fill']?: string | null`，值为规范化非图片 `ObjectPaint` 的 JSON 字符串；`ObjectFormatToolbarAction` 的 `name: "patch"` 分支增加可选 `textFill?: ObjectPaint` / `textFillOpacity?: number`；`ObjectFormatToolbarComponent.textFillState` 可选输入。`ShapeFillPanelComponent.paintOpenChange` 为内部选择会话事件。
- Behavior Changes: 整块填充清除文字颜色与填充覆盖；独立不透明度命令保留各片段的混合颜色/渐变和无填充；划词只写选区，光标只设置后续输入；保留其他字符格式与锁定边界。形状字形按字符格式片段绘制，默认渐变不再跨所有片段使用父层单一背景；轮廓、阴影和变形不再压过行内填充。填充不透明度在提交时写入，不再预览修改父对象来模拟局部效果。旧 WordArt 对象路径及文本框高级文字效果限制保留。
- Migration Recipe: 普通宿主无需迁移已有数据。自行消费组件事件的宿主应优先按当前范围处理可选 `textFill` 意图；持久化/过滤行内属性的宿主需保留 `t:fill`。旧 `s:color` 仍兼容，后续字体颜色命令清除原 `t:fill`。HTML 使用 `data-bc-text-fill` 和可选 `data-bc-text-fill-color` 往返，不把生成的 CSS 写回模型；标准 Markdown 保持原降级能力。
- Theme: 形状内部新增 `--bc-shape-text-fill-image` / `--bc-shape-text-fill-size` / `--bc-shape-text-fill-position` 继承变量，字形使用 `currentColor` 并由 `c-text` 承载填充，高亮留在外层。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-inline.md`、`blockcraft-adapter.md`、`blockcraft-theme.md`。

## 未发布 — 文本框字体颜色按 Word 式选择范围执行（2026-11-17）

- Severity: patch（明确颜色命令范围与回显；不修改 package.json 版本）。
- What changed / Why: 选中框时改色统一该框可写文字；框内文字选区时只改选中文字；光标态更新待输入颜色。颜色控件读取当前范围共同颜色并提示混合，解决默认色与行内覆盖导致的操作/回显不一致。
- Behavior Changes: 整框命令更新各框默认填充并清除可写后代的颜色覆盖，其他文字属性不重写；局部命令保留默认填充与其余文字。沿用普通纯色的行内优先级和既有高级绘制模型。锁定、目标失效及浮层焦点所有权均在写入前验证；每次命令独立撤销并恢复相对选区。
- API / Migration Recipe: `ObjectFormatToolbarComponent` 增加可选 `textColorState` 输入与 `textColorOpenChange` 弹窗生命周期输出；`ObjectFormatToolbarAction` 的 `patch` 动作增加可选 `textColor?: string` 意图。默认插件无需宿主改动；自行消费组件事件的宿主应按当前文字/对象范围处理该意图，并保留弹窗期间的选区/待输入格式。低层 `objectFormat.updateSelection()`、存储格式与顶栏文字选区改色契约不变。
- Affected ai-skills files: `blockcraft-plugins-toolbar.md`。

## 未发布 — 固定工具栏格式刷双击锁定与 Word 快捷键（2026-11-17）

- Severity: patch（扩展格式刷交互；不修改 package.json 版本）。
- What changed / Why: 固定工具栏格式刷增加双击连续刷；单击仍为单次。复制格式与键盘应用格式分开，便于重复应用。每次应用独立记录撤销项并恢复目标选区，避免快速连续刷被默认时间窗口合并。
- Behavior Changes: 双击保留第一次点击捕获的源格式，成功应用后仍激活；Esc 或再次单击退出。Windows/Linux 使用 Ctrl+Alt+C/V，macOS 使用 Cmd+Option+C/V；复制不自动刷选区，应用可重复执行。旧 Cmd/Ctrl+Shift+C 仍激活单次格式刷，Shift+V 纯文本粘贴保持。快捷键仅作用于当前编辑器或工具栏，原生输入与 IME 跳过；只读和销毁结束鼠标刷会话。退出鼠标刷保留当前实例的格式副本，销毁时释放。
- Migration Recipe: 无数据迁移；原单击与旧激活快捷键可继续使用。新快捷键沿用现有文字格式范围与权限/事务路径，无新增宿主配置。
- Affected ai-skills files: `blockcraft-plugins-toolbar.md`。

## 未发布 — 无 UI 对象选择与可选模式插件（2026-11-17）

- Severity: minor（新增可选公共能力；本轮不修改 package.json 版本）。
- What changed / Why: 将对象目录、选择和导航提供为无 UI 能力，允许宿主自定义对象窗格、模式按钮和插件键盘策略。
- New APIs: `BlockModelGraph.getPrimitiveProp(blockId, key)`（只读标量，不复制完整 props）、`ObjectSelectionController`、`SelectableObject`、`ObjectSelectionOptions`、`ObjectNavigationOptions`、`ObjectSelectionResult`；可选 `ObjectSelectionPlugin`、`ObjectSelectionPluginOptions`、`ObjectSelectionMode`、`ObjectSelectionRect`、`ObjectSelectionTabContext`。详细合同见相关指南。
- Behavior Changes: 未安装不改变行为；安装默认 normal，Tab 仅消费本编辑器对象上下文，可关闭或替换。显式 objects 模式才进行坐标拾取，普通编辑没有衬底坐标扫描。模型、数据格式与 Undo 不变；多选只接受现有模型可表达的同一对象平面连续范围，其他集合明确返回失败。
- Deprecations: 无。
- Migration Recipe: 无数据迁移。在 DocConfig.plugins 中显式增加新实例；目录仅在面板打开时订阅，选区/模式分别订阅。窗格样式、入口与框选预览由宿主负责。已有宿主无需接入新能力。Before：没有可选对象目录。After：`const selection = new ObjectSelectionPlugin(); new BlockCraftDoc({...config, plugins: [...plugins, selection]});`，初始化后使用 `selection.objects.watchObjects()`、`select(id)`、`navigate('next')` 与 `selection.setMode('objects')`。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-plugin.md`、`blockcraft-plugins-ref.md`、`blockcraft-plugins-block.md`、`blockcraft-selection.md`、`blockcraft-data.md`。

## 0.12.12 — 移除衬底对象坐标拾取（2026-11-13）

- Severity: patch（按本次发布要求停用隐式选择补偿）。
- What changed / Why: 删除根节点 pointerdown 对全部已挂载衬底对象的扫描、边界测量、旋转反算与边缘回捞，降低正文点击计算并避免选中被遮挡对象。
- Behavior Changes: 普通态和展开态中，鼠标/笔/触摸命中覆盖文字时均不再隐式选择底下的对象。真实 DOM 对象入口、显式模型选区及已选中衬底对象的独立抓手保留；正文拖选穿透、拖拽提交、组合、只读、撤销和持久数据不变。
- Migration Recipe: 自动化若通过点击覆盖文字处的 6/10px 回捞带选择对象，应改用真实可见入口，或调用既有 `doc.selection.selectBlock(id)` 建立选区后操作抓手。本轮尚未新增对象选择模式或选择窗格；完全被覆盖对象没有新的 UI 入口。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-selection.md`。

## 0.12.12 — 表格对齐通用展开策略（2026-11-13）

- Severity: patch（接入已有可选宿主扩展点，保留全屏与缩放 API）。
- What changed / Why: 表格与 Mermaid 共用 `BLOCK_EXPANSION_HOST`，宿主配置后在同一内容区展开，避免表格单独占据整个应用视口。
- Behavior Changes: 配置宿主时，表格入口、菜单与收起按钮使用宿主 `expandLabel/collapseLabel`，公开只读 getter `TableBlockComponent.expansionLabel` 返回当前动作名称；未配置仍回退视口全屏。展开态保留原顶部结构工具栏与底部缩放栏，复用现有命令/设置组件，位置锚定实际展开区域；隐藏末尾添加行/列的加号，保留行列抓手。适合宽度按实际内容区计算。横纵滚动由内容区承载，行列/单元格工具保留；分页快照、虚拟化 lease、只读、Ctrl/Cmd 滚轮、detach/destroy 清理保留各自职责。
- Migration Recipe: 已提供 `BLOCK_EXPANSION_HOST` 的宿主无需额外配置，表格自动接入现有控制器；其控制器需支持表格同样的原位编辑与 CDK 弹层。未配置宿主、现有表格方法、持久数据和 Undo 格式无需迁移。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-block.md`、`blockcraft-toolbar.md`、`blockcraft-plugins-inline.md`、`blockcraft-theme.md`。

## 0.12.12 — 表格基础操作与专注模式（2026-11-13）

- Severity: patch（默认 UI 入口调整，既有命令与数据保持兼容）。
- What changed / Why: 整表 controller 右侧横排全屏和自动列宽两个轻量图标；添加行/列按钮分别扩大为32×22px、22×32px，降低操作成本。
- Behavior Changes: `tableToolbar.enabled` 所有档位默认 true；专注的 `textFocus` 默认 false，保留基础快捷按钮、行列抓手与显式结构操作，文字光标不自动弹出圆点或菜单。基础快捷按钮独立于全局 controller/layoutControls 开关；全屏时隐藏，锁定表格时禁用自动列宽，状态同步菜单与撤销。
- Migration Recipe: 无文档数据迁移。若需继续完全收起专注模式的表格工具，显式配置 `plugins.tableToolbar.enabled: false`（需安装 TableBlockBinding）；原菜单、键盘与数据模型不变。
- Affected ai-skills files: `blockcraft.md`, `blockcraft-block.md`, `blockcraft-toolbar.md`, `blockcraft-plugins-inline.md`, `blockcraft-theme.md`。

## 0.12.11 — 表格图标工具栏与块菜单复用（2026-11-12）

- Severity: patch（按本次发布要求；新增可选抓手创建入口，既有 API 与表格数据保持兼容）。
- What changed / Why: 表格改为内部行列细线入口、单格右侧圆点与区域选中后直接出现的图标条，消除逐行镜像高度同步和 overflow 裁剪。hover 行列入口显示旧式白底六点抓手，加号为白底圆角矩形与轻阴影。
- New APIs: `BlockControllerPlugin.createBlockHandle(block, container: ViewContainerRef): ComponentRef<unknown>`，为块自有 UI 创建完整的块菜单/选择/拖拽抓手；调用方通过容器或返回引用销毁。`BcOverlayTriggerDirective` 可选 `[bcOverlayScrollOrigin]` 指定浮层触发器的内容归属，同一 binding family 子菜单继承，未指定时沿用 DOM 祖先滚动监听。现有构造参数及注册方式不变。
- Behavior Changes: 单格文字聚焦无底色，区域拖选完成或 Shift 扩选后直接显示图标条；颜色/对齐 hover 展开，对齐面板为两排图标。无顶部标题行、清空内容项。普通态与全屏共用 CDK UI；ID 锚点、合并、重排和 Undo 保持原模型路径。
- Menus: 表格 hover 或内部聚焦时显示专属整表抓手，复用 BlockController 完整菜单和扩展回调；列宽、全屏归入该菜单。通用自动抓手跳过表格本体；表格专属菜单只匹配表格，内部段落/图片等不再混入整表设置。共享块菜单主/子级统一180px、14px文字、30px行高、16px图标占位和8px间距，基础按钮五列排布；设置卡保留专属尺寸。入场160ms，支持 reduced-motion。
- Positioning: controller 主菜单优先左侧，其次右侧、下方、上方；独立抓手和菜单随所属块的编辑滚动区及内部滚动同步定位。全屏表格隐藏整表 controller 抓手并关闭其菜单，退出后恢复；行列和单元格工具保留。文档只读时保留原有表格全屏阅读入口，编辑抓手仍隐藏。
- Follow-up APIs / behavior: 可选 `[bcOverlayDoc]` 使模板菜单及其 family 子菜单限制在 scrollContainer/浏览器视口交集；`DocOverlayService.constrainConnectedOverlay(overlayRef, origin, strategy)` 复用已有约束，不接管调用方生命周期。BlockController 默认接入，左侧优先并允许沿纵向移动，保留触发抓手间隙；菜单内部滚动，外层阴影不裁切。长“在下方添加”子菜单采用右上/左上候选并与触发行保持相交。完整单一首行/首列选区提供对应标题动作；整表 controller 常驻标题行/列 CSES 开关（`BlockMenuSwitchItem.control?: 'switch'`，其他 switch 项缺省仍为勾选样式）；颜色/对齐二级面板离开按钮与面板后收起。列拖排装饰独立裁切，不再扩大真实表格滚动宽度。
- Table context / selection: ContextMenuPlugin 为显式整表和模型单元格区域提供直接命令，执行时重解稳定ID与权限；普通文字不混入表格结构项，关闭浮动条后右键仍可操作。区域浮动条提供CSES专用删除行/列按钮，合并状态持续高亮；新模型区域覆盖旧菜单书签，全表区域与部分滚出视窗区域保留图标条。
- Policy: `tableToolbar.enabled/textFocus` 名称与默认值不变，控制行列/单元格入口和文字光标圆点。整表抓手遵守 `blockController`、layoutControls 与原只读/锁定规则；没有安装 BlockControllerPlugin 时不创建该抓手。文字选区与结构图标条互斥保持。
- Migration Recipe: 无数据迁移。依赖旧镜像栏、底部自动面板、全屏内联菜单或依赖内部段落携带表格菜单的宿主，应改用明确的区域操作或整表入口；不要依赖私有 DOM。公共表格模型、选区、快捷键及列宽 API 保持兼容。
- Affected ai-skills files: `blockcraft.md`, `blockcraft-block.md`, `blockcraft-plugins-inline.md`, `blockcraft-plugins-block.md`, `blockcraft-toolbar.md`, `blockcraft-theme.md`, `blockcraft-plugins-util.md`。

## 未发布 — 文字工具栏响应与入场动效（2026-11-12）

- Severity: patch（预设体验调整，版本号待发布时确定）。
- What changed / Why: 移除轻量档独立的 650ms 延迟，所有档位的文字浮层默认等待统一为 200ms，增加轻巧的入场反馈，并调整轻量档描述。
- Behavior Changes: 选区稳定 200ms 后开始显示，内容播放 180ms 淡入、上移与缩放；减少动态效果时采用 80ms 纯淡入。专注仍关闭浮层，自定义延迟、取消计时、顶部固定工具栏不变。
- Migration Recipe: 无需数据迁移。使用官方 experience 自动生效；显式设置的 `textToolbar.openDelay` 仍优先，可移除覆盖以使用新默认值。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-plugins-formatting.md`。

## 未发布 — 块级物料迷你工具栏（2026-11-11）

- Severity: minor（新增可选构造参数；版本号待发布时确定）。
- What changed / Why: 日期卡片、天气卡片、人员卡片复用对象可收起工具栏与四向避让，布局和层级归入二级卡，减少浮动按钮堆叠。
- New APIs: `MaterialToolbarPlugin(options?: FloatingToolbarOptions)`，`toolbarState`、`collapsed`、`setCollapsed(boolean)`；`WeatherToolbarPlugin` 继承。
- Behavior Changes: 默认展开迷你栏，右侧优先并按可用空间避让；收起状态在插件实例内保持，收起关闭未应用设置。日期/天气原设置、刷新、只读和档位规则保持，行内插件不变。
- Migration Recipe: 无数据迁移；原 `new MaterialToolbarPlugin()` 可继续使用。需要默认收起时使用 `new MaterialToolbarPlugin({collapsed: true})`。
- Affected ai-skills files: `blockcraft-plugins-toolbar.md`。

## 0.12.9 — cses-ui 4.37.7 与分割线设计图标（2026-11-11）

- Severity: patch（UI 依赖补丁升级）。
- What changed / Why: 项目依赖与 editor 的 `@cses/ui` peerDependency 对齐到 4.37.7，分割线样式入口采用新增的 `design` 字体图标。
- Behavior Changes: 使用 `CsIconComponent` 的 `csType="design"` 渲染样式按钮；桌面按钮保持 28px，沿用按体验档位展开的策略。
- Migration Recipe: 宿主同步安装 `@cses/ui@4.37.7`，并加载该版本的 CSES UI 全局样式和字体资源。无需文档数据迁移。
- Affected ai-skills files: `blockcraft-plugins-toolbar.md`。

## 0.12.9 — 分割线样式按钮与按档位展开（2026-11-11）

- Severity: patch（按本次发布要求；新增可选交互字段，既有 API 保持兼容）。
- What changed / Why: 分割线样式设置增加单按钮入口，降低轻量/混排/布局中的自动弹出；设计保留直接设置。
- New APIs: `plugins.dividerToolbar.autoOpen`，默认 false，旧 design preset 为 true，五档 layout 显式为 false。`enabled` 在官方 light 中改为 true；immersive/focus 仍为 false。
- Behavior Changes: 选中分割线后延迟 200ms：轻量/混排/布局先显示样式按钮，设计同时展开设置。按钮点击切换设置，Escape 收起并返回按钮。切档和重新启用按当前有效选区同步；禁用、只读或选区离开关闭按钮与设置。颜色浮层取焦保留当前交互；设置值和文档格式不变。
- Migration Recipe: 无数据迁移。若需保留混排档直接设置，将 `{experience: 'mixed'}` 改为 `{experience: 'mixed', overrides: {plugins: {dividerToolbar: {autoOpen: true}}}}`。若需保留轻量档完全隐藏，显式配置 `dividerToolbar: {enabled: false}`；宿主已有显式覆盖优先。
- Deprecations: 无。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-plugins-toolbar.md`。

## 未发布 — 嵌入工具栏按档位显示（2026-11-11）

- Severity: minor（新增可选插件配置；版本号待发布时确定）。
- What changed / Why: 嵌入插件声明编辑工具栏开关，专注和轻量收起低频嵌入编辑入口。
- New APIs: `EMBED_TOOLBAR_INTERACTION`；`plugins.embedToolbar.enabled`，默认 true，immersive/focus 和官方 light 体验为 false。
- Behavior Changes: 可编辑网页、Figma、掘金及既有 `*embed` 块在混排/布局/设计中选中显示工具栏。只读/锁定块保留原有重新加载、外部打开，编辑操作仍受权限约束。关闭配置收起编辑浮层并取消待打开任务，恢复后等待下一次选中；切换只读按当前选区和新权限重建浮层。不增加 hover 工具栏；卡片悬停、选中/聚焦优先显示当前档位的八向抓手，无抓手时以主题灰框兜底；卡片、内容裁切和缩放框统一 4px 圆角，不改变视口尺寸、不追踪跨域网页内部焦点。不重载 iframe，不改尺寸和顶部固定工具栏。已打开的来源编辑弹窗仍遵循原块/文档生命周期。
- Deprecations: 无。
- Migration Recipe: 无数据迁移。五档 experience 自动继承；若需轻量档保留编辑工具栏，将 `interaction: {experience: 'light'}` 改为 `interaction: {experience: 'light', overrides: {plugins: {embedToolbar: {enabled: true}}}}`。仅已安装 EmbedFrameExtensionPlugin 可覆盖此命名空间。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-theme.md`。

## 未发布 — 网页卡片工具栏按档位显示（2026-11-11）

- Severity: minor（新增可选插件配置；版本号待发布时确定）。
- What changed / Why: 网页卡片插件自行注册工具栏开关，减少专注和轻量体验中的自动弹出。
- New APIs: `BOOKMARK_TOOLBAR_INTERACTION`；`plugins.bookmarkToolbar.enabled`，默认 true，immersive/focus 和官方 light 体验为 false。
- Behavior Changes: 专注、轻量和只读不显示工具栏，混排/布局/设计整块选中后延迟 200ms 显示；不通过 hover 弹出。关闭配置立即收起工具栏并取消待打开任务；恢复后等待下一次选中。延迟回调校验配置、只读、选区和块存活。卡片链接跳转、网页预览加载、转换规则和顶部固定工具栏不变。
- Deprecations: 无。
- Migration Recipe: 无数据迁移。五档 experience 自动继承；若需轻量档保留选中触发，将 `interaction: {experience: 'light'}` 改为 `interaction: {experience: 'light', overrides: {plugins: {bookmarkToolbar: {enabled: true}}}}`。仅已安装 BookmarkBlockExtensionPlugin 的文档可覆盖此命名空间；只读不能被开关绕过。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-plugins-toolbar.md`。

## 0.12.8 — 分割线工具栏按档位显示（2026-11-11）

- Severity: patch（按本次发布要求；新增可选插件配置，既有 API 保持兼容）。
- What changed / Why: 分割线插件自行注册面板开关，让专注和轻量体验不弹出样式面板；混排/布局/设计沿用原来的整块选中触发。
- New APIs: `DIVIDER_TOOLBAR_INTERACTION`；`plugins.dividerToolbar.enabled`，默认 true，immersive/focus 和官方 light 体验为 false。
- Behavior Changes: 关闭配置立即收起面板并取消待打开任务，恢复后等待下一次选中；延迟回调重新校验配置、只读、选区与块存活。分割线选中、块间输入、样式数据与顶部固定工具栏保持原行为。
- Deprecations: 无。
- Migration Recipe: 无数据迁移。五档 experience 自动继承；若需专注中保留原面板，将 `interaction: {experience: 'focus'}` 改为 `interaction: {experience: 'focus', overrides: {plugins: {dividerToolbar: {enabled: true}}}}`。只有已安装 DividerExtensionPlugin 的文档可覆盖此命名空间，只读不能被开关绕过。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-plugins-toolbar.md`。

## 0.12.7 — 迷你对象菜单四向避让（2026-11-11）

- Severity: patch。
- What changed / Why: 对象格式、整组、块级图片与内容区域菜单按右/左/上/下寻找可用落点；上下采用横向快捷条。二级设置卡独立避让，避免右侧裁剪和展开导致入口跳动。
- Behavior Changes: 快捷条只以自身占位参与 CDK 定位，卡片仍处于原浮层 DOM 与焦点归属内，空间不足时限制卡片内部滚动。关闭时回收定位观察器与事件监听。
- Migration Recipe: 无 API 或文档数据迁移；宿主应移除假定菜单永远纵向或弹窗永远向右的私有样式覆盖。通用 Overlay 服务和未接入此模式的工具条保持既有行为。
- Affected ai-skills files: `blockcraft-toolbar.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-theme.md`。

## 0.12.6 — 官方五档体验统一到 editor 包（2026-11-11）

- Severity: patch（按本次发布要求；新增可选五档 API，旧三模式与自定义配置保持兼容）。
- What changed / Why: 五档组合从 Playground 收敛到 editor；插件自行声明体验差异，避免宿主维护重复的插件字段清单。
- New APIs: `EDITOR_EXPERIENCES`、`EditorExperience`、`EditorExperienceDefinition`；`EditorInteractionConfig.experience`、snapshot 可选 `experience`；`DocumentInteraction.setExperience()` / `experience` / `experiences` / `matchingExperience`；字段元数据 `experiences`；`EditorInteractionRegistry.experiences`。
- Behavior Changes: 使用新 experience 配置时解析 default → preset → experience → overrides。`setOverrides({})` 恢复当前档位；后装插件自动继承档位。旧 preset-only 配置不变，`set(mode)` 清空体验意图。两种 selector 同传时必须一致，非法配置沿用构造抛错/configure 返回 false 的边界。状态和偏好不写入协作文档，顶部固定工具栏不变。
- Deprecations: 无；三模式和自定义覆盖继续支持。
- Migration Recipe: 先升级到包含本能力的版本。宿主将手工五档 switch 改为 `doc.interaction.configure({experience: savedLevel})`，保留原 ID 和偏好存储；只有产品专属差异才额外传 overrides。自定义插件可在字段中增加 `experiences: {light: value}`，未填写档位沿用基础预设。无需文档数据迁移。

```typescript
// before（宿主维护轻量组合）
doc.interaction.configure({preset: 'mixed', overrides: {
  native: {moveExistingBlocks: false, groupOutline: false, objectFloatingHandles: false},
  plugins: {/* 每个已安装插件的轻量覆盖 */},
}});
// after（包内统一维护，宿主可按需追加自己的 overrides）
doc.interaction.configure({experience: 'light'});
```

- Affected ai-skills files: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-plugin.md`、`blockcraft-block.md`、`blockcraft-plugins-block.md`、`blockcraft-plugins-formatting.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-plugins-inline.md`。

## 0.12.5 — 编辑档位插件策略与附件动作（2026-11-11）

- Severity: patch（按本次发布要求；新增配置和附件动作扩展保持既有 API 兼容）。
- 宿主升级说明：三种框架 preset 自动采用插件默认策略；五档产品中的轻量组合由宿主维护，需要追加 `blockController.hoverMenu=false`、`textToolbar.openDelay=650`、`attachmentToolbar.selectionOpen=false`、`tableToolbar.textFocus=false`，并按已注册命名空间过滤。无需迁移文档或个性化设置数据。
- 顶部固定工具栏不受本次档位扩展影响。

### 表格结构工具栏按档位显示

- What changed / Why: 表格插件注册结构工具栏的显示策略，轻量编辑时在单元格内写字不会持续展示行列操作。
- New APIs: `TABLE_TOOLBAR_INTERACTION`；`plugins.tableToolbar.enabled/textFocus`，默认均为 true，immersive 的 enabled 为 false。
- Behavior Changes: 专注关闭表格结构工具栏，Playground 轻量覆盖 textFocus=false，仅行/列/单元格区域选择显示；其余档位保持原行为。普通态和全屏一致，延迟 Overlay 创建前重新检查策略。输入、剪贴板、结构选择、列宽拖动、权限和顶部固定工具栏不变。
- Migration Recipe: 无必需迁移。需要轻量规则可调用 `doc.interaction.configure({preset: 'mixed', overrides: {plugins: {tableToolbar: {textFocus: false}}}})`；configure 替换完整配置。先安装 TableBlockBinding 才能设置此命名空间；未安装时表格保持原有显示行为。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-inline.md`。

### 附件按钮配置与状态刷新

- What changed / Why: 附件插件负责工具栏状态更新与嵌套文档事件隔离，宿主只提供业务动作，避免通过改选区刷新按钮。
- New APIs: `AttachmentToolbarAction`，`extraItems` 中可选 `visible(block, doc)` 与 `onClick(block, doc): void | Promise<void>`。
- Behavior Changes: 已打开浮层在当前附件属性和只读状态变化时原位刷新；不改变选区。自定义动作执行前重新校验显示条件、就绪状态与 editOnly；异步回调失败统一提示。嵌套文档 hover/touch 不由外层解析。
- Migration Recipe: 旧 `extraItems` 与 `onExtraItemClick` 无需迁移；新按钮可把名称分发改为同项 `onClick`（优先执行，不再转发旧回调），显示限制写入 `visible`。宿主可移除用于上传刷新和重选附件的补丁，保留业务转换前的有效性检查。客户端迁移须与包含本能力的框架包一起交付。
- Affected ai-skills files: `blockcraft-plugins-toolbar.md`。

### 附件工具栏按档位触发

- What changed / Why: 附件工具栏复用插件交互注册表，按档位选择悬停显示或同时支持整块选中显示。
- New APIs: `ATTACHMENT_TOOLBAR_INTERACTION`；`plugins.attachmentToolbar.hoverOpen` 默认 true；`selectionOpen` 默认 true，immersive 为 false。
- Behavior Changes: 专注与 Playground 轻量档仅悬停；混排/布局/设计支持悬停或单个附件整体选中，选中后移开鼠标不关闭。跨块/gap 选区不触发。整篇只读仅保留原悬停/触屏方式。切换配置重新判断当前选区；固定工具栏、文件操作和授权规则不变。
- Migration Recipe: 无必需迁移。通过 `doc.interaction.configure({preset: 'mixed', overrides: {plugins: {attachmentToolbar: {selectionOpen: false}}}})` 保留仅悬停方式；configure 替换完整配置。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-plugins-toolbar.md`。

### 文字浮动工具栏选区停留时间

- What changed / Why: 文字浮层的自动显示延迟由插件声明配置，轻量编辑减少短暂划选时弹出工具的干扰。
- New APIs: `TEXT_TOOLBAR_INTERACTION` 增加 `plugins.textToolbar.openDelay`，0–2000 的整数毫秒，默认 350。
- Behavior Changes: Playground 轻量档使用 650ms；其他档位默认延迟保持不变，专注仍关闭浮层。切换文字浮层开关或延迟、调用 `setEnabled(false)` 会取消未执行的自动显示；新配置等待下一次选区变化。显式 `openToolbar()`、固定工具栏、快捷键与只读自定义动作授权不变。
- Migration Recipe: 无必需迁移。可使用 `doc.interaction.configure({preset: 'mixed', overrides: {plugins: {textToolbar: {openDelay: 650}}}})`；configure 替换完整配置。不改变文档数据。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-plugins-formatting.md`。

### 正文块操作入口与悬停菜单配置

- What changed / Why: 正文块操作复用插件交互声明注册表，支持隐藏入口、仅点击展开菜单，让编辑档位控制界面干扰而不关闭正文输入。
- New APIs: `BLOCK_CONTROLLER_INTERACTION`，`plugins.blockController.enabled/hoverMenu`；`BcOverlayTriggerDirective` 的 `[bcOverlayHover]` 输入（默认 true）。
- Behavior Changes: immersive 的入口配置默认关闭；mixed/design 保持原行为。Playground 轻量档设置 hoverMenu=false。关闭入口清理现有菜单和延迟任务；关闭 hover 仍允许显式点击打开。只读和 native.layoutControls 总开关优先，移动授权不变。固定工具栏及块间光标输入不变。
- Migration Recipe: 无必需迁移。需要仅点击展开时设置 `doc.interaction.setOverrides({plugins: {blockController: {hoverMenu: false}}})`（注意 setOverrides 替换完整覆盖）。直接使用浮层指令时绑定 `[bcOverlayHover]="false"`，保留显式 `openOverlay(true)`。无需数据迁移。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-plugins-block.md`、`blockcraft-toolbar.md`。

## 0.12.4 — 宿主链接转块解析（2026-11-11）

- Severity: patch（按本次发布要求；新增可选宿主扩展，默认行为保持兼容）。
- What changed / Why: 在插件层新增 LINK_BLOCK_RESOLVER / LinkBlockResolver / LinkBlockResolution / LinkBlockTarget / LinkBlockResolveContext，支持将业务链接转为宿主已注册块。业务识别由宿主实现，框架统一管理转换生命周期。
- New APIs: Doc Injector 提供 resolve(url, {phase, signal})，同步或 Promise 返回 block（flavour、params、label）、blocked 或 unhandled。业务资源识别和授权归宿主；框架负责创建、替换和撤销。
- Behavior Changes: 链接和卡片菜单显示目标名称，执行重新解析；明确拒绝、异常、无效返回和未知 Schema 不回退为网页。未提供／unhandled 保留内置统一网页和旧平台转换。异步期间源链接变化、只读、销毁和更新的转换使旧结果失效；保留前后文字、格式与独立 Undo。
- Migration Recipe: 既有无自定义解析的调用无需修改。新宿主通过 LINK_BLOCK_RESOLVER 接入；仅过滤时返回 blocked/unhandled。InlineLinkExtension.switchView 返回 Promise<void>，需要等待转换完成的调用方应 await。无需持久化格式迁移；直接网页创建、既有读取和自定义块反向转换不扩展。
- Affected ai-skills files: blockcraft.md、blockcraft-app.md、blockcraft-plugins-inline.md、blockcraft-plugins-toolbar.md。

## 0.12.3 — 媒体块交互边框与抓手统一（2026-11-11）

- Severity: patch（交互样式一致性修复）。
- What changed / Why: 视频从旧左右缩放条改为复用图片的八向圆形抓手；网页嵌入及旧平台卡片、人员卡片、贴纸复用相同的细边框几何，并移除网页卡片与抓手重复的选中高亮。
- Behavior Changes: 8px 圆点、1px 轮廓、2px 外偏移；淡虚线提示与整块选中实线位置一致。mixed 悬停隐藏，design 显示，immersive／只读／打印仍隐藏。视频八向缩放保持比例，原尺寸格式、播放 DOM、取消和撤销保留；网页嵌入原缩放及 iframe 事件、尺寸与状态保持逻辑不变。无视频／网页旋转能力新增。
- Migration Recipe: 无数据或构造 API 迁移。依赖旧视频 `.block-resizer__bar` 的自定义测试／主题改为 `shape-resizer [data-handle]`；通用 `ResizeContainerComponent` 及其他调用方保持不变。
- Other fixes: 布局菜单不再渲染空选项分组，首个可见工具分组不显示顶部分隔线，后续分组之间的分隔保留。
- Affected ai-skills files: `blockcraft-block.md`、`blockcraft-theme.md`。

## 0.12.2 — 对象右键直接操作菜单（2026-11-10）

- Severity: patch（按本次发布要求；对象右键菜单体验调整）。
- What changed / Why: 右键从剪贴板菜单扩展为按对象能力生成的直接操作菜单，复用既有对象定位、组合和文档事务能力。右键不再提供打开设置弹窗／浮动设置面板的入口。
- New APIs: 内部 `EditorContextMenuComponent` 新增可选 `objectItems` / `objectSelection`，动作增加 `object-*`；移除内部 `textSettingsEnabled` / `paragraphSettingsEnabled` 以及相应弹窗动作。`ContextMenuPlugin` 构造与注册方式保持不变。
- Behavior Changes: 右键未选中的对象表面选择该对象；已有跨块范围／对象多选保持。组合延续整组／成员编辑边界。菜单增加副本、文字环绕、层级、对齐与分布、组合／解除组合、删除；布局只使用二级菜单。普通文本／段落设置弹窗入口移除；整块对象隐藏文本粘贴格式；内文范围保留复制、剪切、粘贴和全选，不提供整块删除／副本。只读、锁定和不适用能力优先，执行时重验目标与权限，变更复用原事务与 Undo。原浮动和固定工具栏不变。
- Migration Recipe: bundled 与手动注册 `new ContextMenuPlugin()` 的宿主无需修改，不依赖对象工具栏插件。依赖内部菜单组件的自定义宿主移除旧弹窗 Inputs／动作；文本和对象格式设置继续从各自工具栏进入。无需数据迁移。
- 快捷键提示：浮动对象的“复制副本”沿用平台快捷键 `⌘D` / `Ctrl+D`；流式对象仅提供菜单命令，不显示未绑定的快捷键。
- Affected ai-skills files: `blockcraft-plugins-util.md`。

## 0.12.0 — 可配置编辑交互（2026-11-10）

- Severity: minor。
- What changed / Why: 将混合、沉浸、设计交互整理为文档实例配置；原生能力由框架声明，插件通过元数据注册自己的字段。宿主可组合产品档位，无需在各插件中硬编码模式判断。
- New APIs: `DocConfig.interaction`、`doc.interaction`、`defineInteractionConfig()`、`DocPlugin.interactionConfigs`；具体字段及行为见下面本版本条目。
- Behavior Changes: 默认 mixed 取消对象悬停边框/抓手；immersive 停用浮动编辑工具栏；design 允许对象内部选区显示相应工具栏（组合除外）。原有正文编辑、快捷键、只读和文档数据契约保持。
- Migration Recipe: 既有 Doc 构造继续可用，默认 mixed。需要自定义时传 `{interaction: {preset: 'mixed', overrides: {...}}}`；插件覆盖只填写实际安装的命名空间。配置不入协同与 Undo，宿主自行保存用户偏好。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-plugin.md`、`blockcraft-event.md`、`blockcraft-selection.md`、`blockcraft-theme.md`、`blockcraft-plugins-block.md`、`blockcraft-plugins-formatting.md`、`blockcraft-plugins-toolbar.md`。

## 0.12.0 — 专注预设停用浮动编辑工具栏（2026-11-10）

- Severity: minor；版本号由发布者决定。
- What changed: 文字／代码标记／对象／图片／区域／贴纸／物料工具栏插件声明 `enabled` 配置，默认开启、immersive 默认关闭；组合继续复用原 `groupToolbar.enabled`。
- Why: 专注模式此前仅收起几何控件，点击整体对象和文字选区仍会弹出工具栏。
- New APIs: `plugins.textToolbar/textMarker/objectToolbar/imageToolbar/regionToolbar/stickerToolbar/materialToolbar.enabled`；声明对象由各插件入口导出。`InlineObjectInteractionController` 新增可选第四参数 `toolbarEnabled: () => boolean`（默认开启）。
- Behavior Changes: 关闭时销毁既有浮层、取消延迟打开任务，并阻止选区与行内路径重开；正文编辑、快捷键、布局适配器仍有效。FloatTextToolbar 原有 enabled 选项与文档策略取 AND；模式切换不覆盖用户单独禁用的选项。mixed/design 保持既有交互。
- Migration Recipe: 使用 immersive 且需保留特定编辑工具栏的宿主，设置 `overrides.plugins.<namespace>.enabled = true`；未安装插件不添加覆盖。无需数据迁移。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-plugins-formatting.md`。

## 未发布 — 对象浮动抓手独立显隐（2026-11-10）

- Severity: minor；版本号由发布者决定。
- What changed: `EditorNativeInteractionPolicy` / `NATIVE_INTERACTION_CONFIG` 新增 boolean 字段 `objectFloatingHandles`，默认 `true`。
- Why: 轻量编辑可收起对象顶部的浮动抓手按钮，同时保留正文块抓手、对象边框、整体选中缩放及工具栏。
- New APIs: `overrides.native.objectFloatingHandles`；根元素投影 `data-bc-interaction-object-floating-handles`，个性化配置表单自动展示。
- Behavior Changes: 仅当覆盖为 `false` 时隐藏 `[data-bc-object-floating-handle]`；未覆盖的宿主保留原行为，布局控件总开关仍优先。此字段不改变移动授权、选区或文档数据。
- Migration Recipe: 无必需迁移；需关闭时配置 `doc.interaction.configure({preset: 'mixed', overrides: {native: {objectFloatingHandles: false}}})`。显式构造完整 `EditorNativeInteractionPolicy` 的宿主需补上该字段；普通部分覆盖无需修改。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-theme.md`。

## 未发布 — 插件交互配置声明与实例注册表（2026-11-10）

- Severity: minor；仍为未发布交互 API 的演进，版本号由发布者决定。
- What changed: 新增 `defineInteractionConfig()`、`InteractionConfigDefinition/Field/Value/ConfigValues`、`EditorInteractionRegistry` 与 `NATIVE_INTERACTION_CONFIG`。`DocPlugin.interactionConfigs` 声明插件字段；Doc 构造先收集配置插件声明，`register(doc)` 确保后装声明在 init 前登记。核心移除工具栏字段清单，调试台按元数据自动生成布尔/枚举/数值/文本控件。
- Why: 第三方插件新增配置不再需要修改 Doc 解析器、预设函数或调试表单；声明由插件拥有，解析和变更通知由 Document 负责。
- New APIs: `doc.interaction.get(definition)`、`definitions`、`presets`、`registerPlugin(plugin)`；内置导出 `OBJECT_TOOLBAR_INTERACTION`、`GROUP_TOOLBAR_INTERACTION`、`IMAGE_TOOLBAR_INTERACTION`、`REGION_TOOLBAR_INTERACTION`。
- Deprecations: 无删除。旧模式 API 与已安装插件的覆盖路径仍有效；插件构造参数保持原样。
- Behavior Changes: 仅注册已安装插件的字段，未注册命名空间拒绝；重复或保留 namespace 抛 TypeError，非法声明/默认值/预设值也拒绝。后装声明在活动输入/手势期间抛 Error；配置更新仍返回 boolean。注册表实例隔离、元数据和快照冻结，get 要求实际注册的声明对象；手动 destroy 插件不卸载其声明。框架级 `EDITOR_INTERACTION_PRESETS` 及未传声明的 `resolveEditorInteraction()` 仅包含原生项，完整预设改读实例 `presets`。
- Migration Recipe: Before: `doc.interaction.policy.plugins.objectToolbar.contentSelection`；After: `doc.interaction.get(OBJECT_TOOLBAR_INTERACTION).contentSelection`。宿主 `overrides.plugins.objectToolbar` 路径不变。纯解析改为 `resolveEditorInteraction(config, [OBJECT_TOOLBAR_INTERACTION])`；自定义插件声明示例见 `blockcraft-plugin.md`。未知插件覆盖应在安装插件后再设置。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-plugin.md`、`blockcraft-app.md`、`blockcraft-plugins-toolbar.md`。


## 未发布 — 交互配置与模式预设（2026-11-10）

- Severity: minor；版本号由发布者决定，本次不调整 package.json。
- What changed: 新增 `EditorInteractionConfig/Overrides/Policy/Snapshot`、`EDITOR_INTERACTION_PRESETS`、`resolveEditorInteraction()` 与 `DocumentInteraction`；Doc 增加 `interaction` 配置/服务，旧 `interactionMode` 仍为同一实例的兼容入口。原生交互与插件由有效策略驱动，模式名只用于预设选择。
- Why: 支持同一预设下独立配置 hover、布局控件、聚焦抓手、移动、组合框与各工具栏触发，避免分散的模式特例。
- New APIs: `configure()`、`setOverrides()`、`policy`、`overrides`、`snapshot`、`policyChanges$`；布尔根属性 `data-bc-interaction-{layout-controls,hover-controls,content-resize-handles,move-existing-blocks,group-outline}`。
- Deprecations: 无删除；保留 `DocumentInteractionMode`、`DocConfig.interactionMode`、`doc.interactionMode.value/set/changes$`。
- Behavior Changes: 未覆盖时三模式表现不变；`set(preset)` 同时清空个性化覆盖（同预设也清空），`setOverrides({})` 恢复当前预设。覆盖改变会通知 `policyChanges$`，旧 `changes$` 仅通知预设变化。运行时无效配置返回 false，构造配置无效抛 TypeError；IME/指针/拖动期间拒绝配置变更。只读/锁仍优先，配置不写 Yjs、快照、Undo 或存储。
- Migration Recipe: 旧 `doc.interactionMode.set('design')` 可继续使用；新写法 `doc.interaction.configure({preset: 'mixed', overrides: {plugins: {objectToolbar: {contentSelection: true}}}})`。自定义插件从判断 `value === 'design'` 改为读取对应 policy 并订阅 `policyChanges$`；主题从模式选择器改为能力根属性。配置不会安装插件或改变合法数据命令权限。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-event.md`、`blockcraft-selection.md`、`blockcraft-theme.md`、`blockcraft-plugins-block.md`、`blockcraft-plugins-toolbar.md`。


## 未发布 — 2026-11-10：设计模式内部选区显示对象工具栏

- Severity: patch（设计模式工具栏触发规则调整；版本号不变）。
- What changed / Why: 编辑文本框、艺术字、形状、图片说明或内容区域内部内容时，设计模式显示最近对象的浮动工具栏，便于同时编辑文字与对象外观。
- Behavior Changes: 同一对象内跨段落可用；跨对象、gap、失效或只读目标不扩展显示。组合不因成员内部选区显示组合菜单，成员工具栏和整组选中菜单仍可用。保持文字选区与艺术字编辑态；新入口格式操作记录用户事务与光标撤销。模式切换重新判定目标，连续输入不重建工具栏。
- Migration Recipe: 无 API 或数据迁移。mixed/immersive 沿用既有触发规则，`objectFormat.getSelectionIds()` 仍只解析对象整块选区。宿主测试 design 时应允许内部选区显示对应工具栏。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-plugins-toolbar.md`。

## 未发布 — 2026-11-10：浮动抓手反馈与填写区流式排序

- Severity: minor（新增可选抓手职责与呈现配置；版本号由用户决定，本次不修改）。
- What changed / Why: 顶部抓手补充悬停/聚焦反馈及点击、拖拽 Tooltip；填写区顶部抓手复用流式块拖拽，正文和四边继续直接编辑。
- New APIs: `metadata.objectDrag` 新增 `'flow-handles'`，只接入标记抓手的正文流排序，不依赖或新增对象定位能力；`ObjectCornerControlsComponent.edgeMovable`（默认 true）控制 `movable` 模式的四边拖拽命中带。
- Behavior Changes: 填写区采用 `movable=true / edgeMovable=false`，顶部支持点击与 Enter/Space 选择、流式排序及原有缩放，`placement.supports(relative/absolute)` 保持 false。内部子树随整块移动；落点、锁定、只读、取消和 Undo/Redo 复用现有 dragController。抓手 hover/focus 提供淡色底与轻阴影、按下加深；CSES Tooltip 和 `aria-description` 描述实际操作，移除原生 title。
- Migration Recipe: 既有 `movable` 用法不变。流式容器可声明 `objectDrag: 'flow-handles'`，并在视图中仅给专属抓手标记 `data-bc-object-drag-handle`；无需添加 placement 配置。填写区的旧“只选中、不移动”交互基线应更新为流式排序；不改变快照格式或版本号。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-block.md`、`blockcraft-theme.md`。

## 未发布 — 2026-11-10：有限形状参数与显式顶点模式

- Severity: minor（新增可选本地交互 API，调整默认形状控件；版本由用户决定，本次不改版本号）。
- What changed / Why: 默认选中不再开放所有路径节点；补充 23 种目录形状的 1–2 个受限参数点，将自由节点编辑放到形状右键菜单的显式入口。
- New APIs: `ShapeBlockComponent.canEditPoints`、`isEditingPoints`、`setPointEditing(boolean): boolean`；右键组件新增 `shapePointsEnabled` / `shapePointsEditing` 和 `edit-shape-points` / `finish-shape-points` 动作。视图类 `shape-block--editing-points` 仅反映本地模式。
- Behavior Changes: 顶点模式临时隐藏聚焦边框、缩放、旋转及沿边拖动控件；退出后恢复。参数形状从当前调整轮廓进入自由编辑。模式不写文档/Undo，拖点仍按原子 `customGeometry` 提交；已有自定义几何保持渲染和适配。切换选区、锁定、只读、销毁或收起工具栏退出，拖点 Esc 先取消预览，再次 Esc 退出。形状表面（含内部文字区域空白）右键可切换单对象选区；形状内已有文字范围保留文本操作并增加所属形状入口，跨块范围保持。普通参数点、自由顶点和曲线控制点统一使用十字准星光标。浮动工具栏不提供顶点模式入口，右键项采用纯文字。
- Migration Recipe: 无数据迁移。依赖“选中即出现自由顶点”的宿主或测试改为显式 `shape.setPointEditing(true)`；退出调用 `false`。默认编辑器已注册右键入口；手动 Doc 注册 `ContextMenuPlugin` 以启用该项。新增参数复用既有 `adjustments`，未设置时保持原默认轮廓。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-plugins-util.md`、`blockcraft-theme.md`。

## 未发布 — 2026-11-10：对象虚实边框统一绘制几何

- Severity: patch（修正编辑态提示切换时的线宽与位置跳变；版本由用户决定，本次不改版本号）。
- What changed / Why: 文本框、形状、艺术字和图片的悬停/内部聚焦虚线与整体选中实线统一为 1px，以各类对象原有虚线位置为准：文本框/艺术字 `-1px`，形状 `0px`，图片 `2px`；实线复用同一边界，仅改变线型和颜色。
- Behavior Changes: 整体组合也统一为 1px 虚实线，保留原 4px 外扩，文本框、艺术字、图片及组合的 8px 缩放抓手随之居中对齐细描边；形状尺寸抓手保持原边框位置，自由顶点模式与尺寸抓手互斥；旋转按钮改为活跃色实心圆点，并与 14px 连接线一起跟随北侧抓手偏移，保持两端连接，按钮尺寸和手柄长度不变。仅编辑态屏幕交互层生效；对象保存的轮廓、几何、数据与拖动命中带保持，填写区、贴纸、只读和打印样式不变。
- Migration Recipe: 无 API 或数据迁移。依赖原 2px 实线或内侧悬停框的主题覆盖/截图基线需更新；活跃色仍使用原主题变量。旋转按钮悬停/拖动使用白描边黑色环形箭头光标，资源不可用时回退十字准星。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-theme.md`。

## 未发布 — 2026-11-10：混合模式取消对象悬停提示

- Severity: patch（混合模式交互默认行为调整；版本号不变）。
- What changed / Why: 混合模式的文本框、艺术字、形状、图片、贴纸和填写区不再因鼠标悬停显示对象边框或抓手，减少正文编辑时的视觉干扰。
- Behavior Changes: 内部文字/键盘聚焦的轻量入口和整块选中后的缩放操作保留；设计模式继续提供悬停提示，沉浸模式保持隐藏。无新增监听器、模型或布局变化。
- Migration Recipe: 无 API 或数据迁移。依赖未选中对象悬停抓手的交互测试应切换到 design；mixed 下先选中对象再调整。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-theme.md`。

## 未发布 — 2026-11-10：布局菜单统一为紧凑单列

- Severity: patch（布局菜单呈现调整；版本由用户决定，本次不改版本号）。
- What changed / Why: 图片、形状、文本框、艺术字和整体组合的布局选项统一改为单列，避免长名称折行与宫格留白。
- Behavior Changes: 布局面板宽 176px、内距 6px；选项行高 28px（触摸主指针 34px），左图标和名称、右选中标记。流式图片对齐用底部分段图标按钮，页面对齐与层级操作也收纳在底部快捷组；既有动作、可用条件、展开收起和定位保持。外观、文本和内容区域设置面板不受该布局样式影响。
- Migration Recipe: 无 API 或数据迁移。覆盖或测试旧布局宫格 `.object-format__icon-grid` / `.object-format__icon-action` 时，改用 `.object-layout-list` / `.object-layout-option`；面板使用 `.object-layout-panel`。保留原命令 aria-label。
- Affected ai-skills files: `blockcraft-toolbar.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-theme.md`。

## 未发布 — 2026-11-10：图片块复用迷你浮动菜单

- Severity: minor（图片插件新增可选本地 UI API；版本由用户决定，本次不改版本号）。
- What changed / Why: 图片块由平铺工具条改为 34px 迷你侧栏与 208px 二级布局面板，复用已有展开/收起外壳；浮动图片不再展示无效的左/中/右对齐入口。
- New APIs: `ImgToolbarPluginOptions` 扩展 `FloatingToolbarOptions`，支持 `collapsed?: boolean`；`ImgToolbarPlugin` 提供 `toolbarState`、`collapsed` 和 `setCollapsed(boolean)`。
- Behavior Changes: 流式图片的对齐放在布局面板中，浮动图片与组合内图片隐藏对齐，动作层重查定位状态。原布局、层级、图片标题、下载、复制链接和宿主自定义操作保留。菜单采用顶部侧边定位和左右避让，收起关闭二级面板，状态跨图片切换保留。整体组合的“解除组合”仅在可用时显示。行内图片 Embed 的菜单维持原交互。
- Migration Recipe: 无数据迁移；`new ImgToolbarPlugin()` 和原自定义按钮配置继续可用。初始收起可传 `{collapsed: true}`，运行时调用 `plugin.setCollapsed(false)` 展开；UI 自动化应先点击“布局”再选择布局或流式对齐命令。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-toolbar.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-theme.md`。

## 未发布 — 2026-11-10：组合块浮动菜单分为两级

- Severity: patch（调整组合块菜单呈现；版本由用户决定，本次不改版本号）。
- What changed / Why: 整组选中后的浮动工具栏改为与对象格式工具栏一致的迷你侧栏，仅保留“布局”和“解除组合”两个入口，避免平铺全部命令。
- Behavior Changes: “布局”打开 208px 二级面板，保留原布局类型、层级操作与禁用条件；“解除组合”仅在可用时显示并直接执行原命令。沿用现有展开/收起状态、顶部定位和左右避让；收起会关闭二级面板。多对象混选时的对齐、分布和组合命令条保持原功能。
- Migration Recipe: 无 API 或数据迁移；依赖原组合菜单按钮文案“取消组合”的 UI 测试需改用“解除组合”，布局与层级按钮需先打开“布局”。
- Affected ai-skills files: `blockcraft-toolbar.md`、`blockcraft-plugins-toolbar.md`。

## 未发布 — 2026-11-09：可复用的迷你浮动工具栏与展开收起

- Severity: minor（新增可选本地 UI API；版本由用户决定，本次不改版本号）。
- What changed / Why: 对象格式、组合、内容区域工具栏采用 mini 快捷条，并增加 Word 式圆形展开/收起入口；将会话状态和外壳分离，使其他插件可复用。
- New APIs: 主入口导出 `FloatingToolbarOptions`、`FloatingToolbarState`、`FloatingToolbarComponent`（可选 `constrainHeight` 投影只读 `--bc-floating-toolbar-content-height` 高度预算，由设置面板自身滚动）；`ObjectFormatToolbarOptions`；`ObjectFormatToolbarPlugin` 和 `CalloutToolbarPlugin` 构造时接受 `{collapsed?: boolean}`，提供 `toolbarState`、`collapsed` 和 `setCollapsed(boolean)`。
- Behavior Changes: 默认保持展开但侧条由 42px 缩为 34px，按钮由 32px 缩为 26px，常规设置卡宽 240px、布局/内容区域卡宽 208px，桌面设置控件高 24px；触摸主指针使用 42px 侧条和 34px 按钮。收起会关闭二级面板、提交待提交输入并撤销未确认效果；再次展开显示快捷条。切换对象/重建浮层保留本插件状态，不写 Yjs、Undo 或快照。对象侧栏以顶部为定位起点，并按锚点下方可用空间限高，使展开、收起和页签切换保留顶部入口位置。
- Deprecations / Breaking Changes: 无；原有无参数创建方式继续可用。提示块普通菜单不受收起配置影响。
- Migration Recipe: 原有 `new ObjectFormatToolbarPlugin()` 无需修改。需初始收起时改为 `const plugin = new ObjectFormatToolbarPlugin({collapsed: true})`；运行时 `plugin.setCollapsed(false)` 展开。自定义插件投影原工具条至 `<bc-floating-toolbar [state]="toolbarState">`，并在 `collapsedChange` 清理业务面板状态。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-toolbar.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-theme.md`。

## 未发布 — 2026-11-09：移除四角轻量聚焦点

- Severity: patch（简化对象轻量入口；版本由用户决定）。
- What changed / Why: 文本框、艺术字和填写区不再渲染四个 L 形聚焦角点及对应角按钮命中区，保留轻量边框和顶部抓手。
- Behavior Changes: 顶部抓手继续支持点击及 Enter/Space 选择对象；文本框/艺术字保留沿边与顶部抓手拖动，填写区仍仅选择和缩放。整块选中后的八向缩放、旋转及形状几何控制点不受影响。
- Migration Recipe: 无数据迁移。`bc-object-corner-controls` 组件和 Inputs 保留；依赖 `[data-bc-object-corner]` 的自定义测试或定位应改用 `[data-bc-object-floating-handle]` 或既有边缘入口。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-theme.md`。

## 未发布 — 2026-11-09：统一对象悬停与内部聚焦边框

- Severity: patch（调整默认编辑提示；版本由用户决定）。
- What changed / Why: 文本框、形状、艺术字和图片在悬停或内部编辑时采用 1px 淡虚线，使用 35% 活跃色区分整体选中的实线框。形状正文悬停/编辑现在也显示边界提示，图片说明文字聚焦显示图片边界。
- Behavior Changes: 整体对象选中优先使用既有实线缩放框；设计模式内部编辑时已显示的抓手框使用淡虚线。保留原有抓手与命中带、对象拖动、正文编辑、填写区和贴纸提示。
- Migration Recipe: 无 API 或数据迁移；不修改持久化对象轮廓。主题宿主可继续使用 `--bc-active-color`，只读和打印提示规则保持。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-theme.md`。

## 未发布 — 2026-11-09：暂停全部默认浮动动画入口

- Severity: patch（精简默认工具栏；版本由用户决定）。
- What changed / Why: 统一移除当前默认浮动动画入口，替代此前仅排除图片和动态物料的规则。
- Behavior Changes: `ObjectFormatToolbarPlugin` 不再自动创建动画侧栏；形状、文本框、艺术字默认对象侧栏移除“动画”页签。贴纸、组合和混选也不提供动画浮动按钮，其他编辑工具栏保留。
- Migration Recipe: 无数据迁移。`doc.objectAnimation`、`props.animation`、已有动画播放和宿主显式打开的设置组件不变；不删除已有动画配置。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-plugins-toolbar.md`。

## 未发布 — 2026-11-09：混合、沉浸与设计编辑模式

- Severity: minor（新增可选交互模式；版本由用户决定，本次不改版本号）。
- What changed / Why: 将专注内容、混合操作和对象布局控制表达为文档本地交互状态，复用现有选区、排序与浮动移动领域。
- New APIs: `EditorInteractionMode`、`DocumentInteractionMode`、`DocConfig.interactionMode`、`doc.interactionMode.value / changes$ / set(mode): boolean`。
- Behavior Changes: 默认 mixed 保持既有交互；Playground 左侧调试台提供模式入口，固定工具栏保持原有入口。immersive 收起对象控制点并关闭已有对象移动；design 保留直接文字编辑，文本框/艺术字/带文字形状聚焦时显示八向抓手。只读时暂停模式覆盖；IME/指针/拖动期间拒绝切换。
- DOM: 根元素新增本地 `data-bc-interaction-mode`，仅屏幕控制点显隐使用，不改变快照与打印内容。
- Deprecations / Breaking Changes: 无。
- Migration Recipe: 原配置无需迁移；宿主可从不传该字段改为 `interactionMode: 'design'`，运行时调用 `doc.interactionMode.set('mixed')`。没有数据迁移；模式不写 Yjs 或 Undo，不改变布局类型、ACL 或锁规则。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-selection.md`、`blockcraft-event.md`、`blockcraft-plugins-formatting.md`、`blockcraft-plugins-block.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-theme.md`。

## 未发布 — 2026-11-09：移除图片与动态物料的浮动动画入口

- Severity: patch（精简默认工具栏入口；版本由用户决定）。
- What changed / Why: 日期、天气、人员及图片块不再额外显示共用动画侧栏，避免叠加独立的浮动动画按钮。
- Behavior Changes: `ObjectFormatToolbarPlugin` 对上述四类块及包含它们的混选关闭动画侧栏；原物料/图片工具栏、形状/文本框/艺术字动画 tab、贴纸和整体组合动画侧栏保留。
- Migration Recipe: 无数据迁移。`doc.objectAnimation`、`props.animation` 及已保存动画的播放行为不变；宿主自定义动画操作仍可使用现有 API。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-plugins-toolbar.md`。

## 未发布 — 2026-11-09：附件后缀与大小优先显示

- Severity: patch（附件显示结构调整；版本由用户决定）。
- What changed / Why: 附件名称拆为主体和后缀，仅主体占用剩余宽度并省略，避免长名称遮住文件类型。大小保留独立空间，极窄容器中大小和超长后缀可折行。
- DOM: `.attachment-block__name` 内新增 `.attachment-block__name-stem` 与 `.attachment-block__name-extension`；编辑器与快照预览一致。
- Migration Recipe: 无数据迁移；完整名称与重命名逻辑不变。宿主若覆盖名称省略样式，应将其作用于 `__name-stem`。
- Affected ai-skills files: `blockcraft-plugins-toolbar.md`。

## 未发布 — 2026-11-06：代码块行首 IME 临时光标租约

- Severity: patch（包内输入/渲染职责调整，无外部迁移要求；版本由用户决定）。
- What changed / Why: Chromium 多轮原生预编辑会把上一行 LF 纳入候选替换范围，造成代码块行首临时串行，末尾空行还可能无法结束组合输入。代码行首现在使用零模型长度的 CursorBlot 前缀隔离原生候选范围。
- Architecture: InlineRuntime 新增包内 `acquireCompositionCaret(offset): (() => void) | null`，默认不创建宿主。CodeInlineRuntime 仅在可见 LF 后的 canonical 行首实现；CompositionSession 在相对锚点捕获后获取，在 prepareCommit 解析提交位置后、模型投影前释放，并在 reset/abort/删除时清理；runtime 销毁提供幂等兜底。
- Behavior Changes: 选词期间保留原行边界，不在每次候选更新时渲染或写入模型。普通段落、行中、隐藏 LF 和 Mermaid 平面路径保持原行为；提交、取消、协同和撤销仍使用既有 Y.Text 与相对位置协议。
- Migration Recipe: 无需迁移。宿主不要调用包内租约或直接修改 CursorBlot；版本号保持用户定义。
- Affected ai-skills files: `blockcraft-input.md`、`blockcraft-inline.md`。

## 未发布 — 2026-11-06：代码块源逻辑行索引

- Severity: patch（内部索引架构调整，无外部迁移要求；版本由用户决定）。
- What changed / Why: 代码块在 Inline 内维护源逻辑行及位置索引，普通单行输入和高亮复用未改行记录，减少全量叶子分组、DOM 读取和前缀求和。缓存基于实际叶子，原生 DOM 变动同步使信任失效；未知结构和跨行操作保留完整路径。
- Architecture: 包内 `logical-line-access.ts` 连接 Mapper、Code 和一致性检查；源行按全部 LF 切分，显示行仍按可见 LF 切分。Blot 所有权、Y.Text、UTF-16 坐标和公开 API 保持，没有虚拟渲染或新的宿主配置。
- Behavior Changes: 无预期交互或数据行为变化。全文模型一致性比较、IME 异常恢复、协同与撤销重做语义保持；普通段落、embed、Mermaid 平面路径不切换到代码行快速路径。
- Migration Recipe: 无需迁移。宿主仍通过 runtime mapper 处理位置，不直接依赖包内索引或修改受管 DOM。
- Affected ai-skills files: `blockcraft-inline.md`。

## 未发布 — 2026-11-06：代码块 c-line 与逻辑行增量高亮

- Severity: patch（渲染实现调整，版本由用户决定）。
- What changed / Why: 代码块使用持久 `c-line` 及 CSS counter，统一普通行、空行和行号；按逻辑行缓存语法计算，复用未变文本及收敛后的语法状态，降低重复高亮开销。用户颜色与修订展示按有序区间线性合并，纯文本跳过高亮器初始化，Mermaid 保留原有围栏兼容路径。
- Architecture: 缓存属于 Code 派生视图状态；代码块内部启用 canonical `c-line` 行容器，Blot 索引仍为扁平结构。公开 InlineModel、Y.Text 及选区坐标不变，没有块内虚拟化或新的宿主分段 API。普通段落、Mermaid 及代码块不可跨页拆分规则保持。
- IME: 语法引擎及行基线就绪时，提交/取消同步按完整模型快照恢复变化范围，后续帧修复原生尾部节点与属性污染，保留未变行和叶子；首次准备或缓存失效仍有全量兜底。共享 Input 的事务、相对位置、协同和撤销协议保持。
- 历史恢复修复：压力测试发现快速连续 Undo/Redo 会在延迟恢复窗口捕获空选区。已有目标现在立即恢复模型选区，未就绪目标继续有界重试，新导航优先于旧任务；保留观察器执行前清选区、相对书签格式及默认历史合并策略。
- IME 取消修复：空提交不再留下未被事务消费的撤销选区快照，避免下一次在别处输入后，撤销错误回到取消位置；取消清理及结构替换的历史分组保持。
- Behavior Changes: 输入/模型更新立即使旧异步高亮失效，写回尊重当前双端选区和 IME 状态，避免旧文本覆盖或范围选区塌缩。编辑和只读快照的行号改用 `c-line` CSS counter，删除 `data-line-break` 标记依赖；空行和末尾 LF 拥有独立行容器，编辑修订投影的隐藏换行不切开显示行。
- Migration Recipe: 无需数据迁移，现有输入、撤销、协同及修订协议保持。自定义行号样式从 `[data-line-break]` / `c-element:first-of-type` 改为 `.code-block .edit-container > c-line::before`；DOM 位置使用 runtime mapper，不假定 token 为根容器直接子节点。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-inline.md`、`blockcraft-selection.md`、`blockcraft-input.md`、`blockcraft-theme.md`。

## 未发布 — 2026-11-06：纯文本缩进与有序编号

- Severity: minor（纯文本导出默认保留块格式；版本由用户决定）。
- What changed / Why: `snapshots2Text(snapshots, options?)` 默认输出 editable block 的 Tab 缩进与 ordered 序号文本；完整块复制复用该规则，局部文字范围仅输出所选正文。编号格式函数移至 global 纯工具层，保留原 ordered-block 导出路径，避免框架反向依赖块组件。
- New APIs: 第二参数 `{includeBlockFormatting?: boolean}`；false 保持原始正文提取行为。既有编号工具（含 resolveOrderedMarker / formatOrderedMarker 及相关类型）新增 global/utils 轻量入口，原有导出兼容。
- Behavior Changes: 按已保存的 order / ms 输出，不在导出时重新计算文档编号；order 缺失时回退 start。圆圈外框不进入纯文本。表格等容器自身不加缩进，既有换行保留；Tab 上限 100，超大旧罗马序号退化为数字。原始 Selection 文本及修订读取行为不变。
- Deprecations: 无。
- Migration Recipe: 依赖 `snapshots2Text()` 旧纯正文输出的宿主传入 `{includeBlockFormatting: false}`。无需快照数据迁移，`textContent()`、`getSelectedText()` 不受影响。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-adapter.md`。

## 未发布 — 2026-11-06：保留 editable block 导出缩进

- Severity: patch（修复导出丢失保存的缩进；版本由用户决定）。
- What changed / Why: HTML 的 editable typography 保存 `data-bc-depth` 与每级 32px 的 margin-left；显式层级可重新导入。Markdown 正文、标题、引用按块自身 depth 添加 Tab，替代错误的遍历层级；转换器不再修改输入 delta。
- Behavior Changes: Markdown 序列化器转义有歧义的行首 Tab，保留正文类型；这是文本降级，不保证恢复布局属性。列表沿用原嵌套语法；表格、Markdown 代码块不追加 Tab，避免改变结构或代码内容。非法层级忽略，Markdown 前缀最多 100 个 Tab。
- Migration Recipe: 无数据迁移。读取 HTML 元数据的宿主可识别 data-bc-depth；需要完整 Markdown 往返布局保真时继续使用原生 Snapshot。
- Affected ai-skills files: `blockcraft-adapter.md`。

## 未发布 — 2026-11-06：表格导入默认自动列宽

- Severity: minor（调整 HTML / Markdown 导入默认模式；版本由用户决定）。
- What changed / Why: 普通 HTML 优先读取 `colgroup` 的有效列宽，没有可用列宽时使用浏览器自动布局；Markdown 表格默认自动布局，避免导入后全部固定为 120px。
- Behavior Changes: HTML 的显式 `data-bc-table-column-sizing="auto"` / `"fixed"` 优先；无有效标记且存在可用列宽时保持固定模式，缺失列宽补 120px。支持 width 属性、内联 width 样式、col / colgroup span 和绝对长度单位；百分比仅在表格有绝对宽度时换算。固定 HTML 导出增加 fixed 标记与 colgroup，自动模式仍不导出测量列宽。Markdown 导出不新增私有语法，重新导入默认自动。
- New APIs / Deprecations: 无。
- Migration Recipe: 原生快照和有道专用导入无需迁移。依赖普通 HTML / Markdown 旧固定导入行为的宿主，可在转换后显式将 `props.columnSizing` 设为 null 并设置 `colWidths`；HTML 来源也可声明 fixed 标记或提供可解析的 colgroup。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-adapter.md`。

## 未发布 — 2026-11-05：表格持续自动列宽

- Severity: minor（新增布局模式，新建表格默认开启；版本由用户决定）。
- What changed / Why: 表格可用浏览器原生布局持续响应内容和正文容器宽度变化，避免重复测量整表正文及运行换行优化器。
- New APIs: `TableBlockModel.props.columnSizing?: 'auto' | null`、`TableBlockComponent.isAutoColumnWidth`、`setAutoColumnWidths(enabled: boolean): void`。
- Behavior Changes: `TableBlockSchema.createSnapshot()` 新建默认写入 `columnSizing: 'auto'`，派生列宽不写 Yjs；关闭、实际拖宽或一次性调整命令固定布局，模式与宽度一起撤销。旧快照缺省/null 仍为手动模式，不在读取时迁移。只读/快照同样按保存的模式显示。
- Layout: 新增 `.is-auto-column-width` 与零高度 `tfoot.bc-table-column-metrics`；内部 `--bc-table-auto-content-width` 维护全屏正文预算。宿主枚举业务行时应继续使用模型 tbody / block ID，不采样度量行。
- Media: 编辑器中自动单元格的直接图片、视频、网页嵌入在调整尺寸时可撑开所在列，保留原正文 `wr` 基准及媒体 Undo；不穿透嵌套固定容器，不添加逐媒体观察器。独立 Snapshot Viewer 的媒体百分比投影不变。
- Exchange: HTML 以 `data-bc-table-column-sizing="auto"` 保存模式；普通 HTML 导入及 Markdown 降级规则保持原行为。
- Deprecations: 无。
- Migration Recipe: 旧文档无需迁移。调用工厂后需要固定列宽的宿主，应在插入前将 `snapshot.props.columnSizing` 设为 null 或删除，并设置 `colWidths`；存量表格用 `table.setAutoColumnWidths(true)` 开启。自动模式下不要将保存的 `colWidths` 当成当前 DOM 几何。有道导入显式保留来源固定列宽，普通 HTML/Markdown 导入规则不变。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-adapter.md`、`blockcraft-plugins-block.md`、`blockcraft-theme.md`。

## 未发布 — 2026-11-05：精简浮动文本工具栏默认按钮

- Severity: patch（默认按钮调整；版本由用户决定）。
- What changed / Why: 浮动文本工具栏移除默认上标、下标和行内公式按钮，缩短常用操作栏。
- Behavior Changes: 仅移除三个默认可见入口，其他按钮及自定义动作不变；既有格式、公式内容和固定工具栏入口保留。
- Migration Recipe: 无数据迁移；依赖这三个浮动按钮的自动化操作需使用其他入口。
- Affected ai-skills files: `blockcraft-plugins-toolbar.md`。

## 未发布 — 2026-11-05：统一通用浮动工具栏外观

- Severity: minor（通用主题默认尺寸调整；版本由用户决定）。
- What changed / Why: 横向浮动工具栏统一为紧凑方形按钮，附件、文字、图片、链接等复用相同视觉规格。
- Behavior Changes: 纯图标按钮 28×28px、图标 16px、间距 2px；文字与下拉按钮按内容增宽，长工具条在窄视口换行。浮层 7px 圆角，浅色/深色使用柔和投影；颜色面板共享投影。纵向菜单、固定工具栏嵌套外壳及虚拟滚动选择器布局保留。
- New APIs: 主题变量 `--bc-float-toolbar-item-size`、`--bc-float-toolbar-icon-size`、`--bc-float-toolbar-gap`、`--bc-float-toolbar-radius`。
- Migration Recipe: 无文档数据迁移。宿主若覆盖旧的 40px 行高或按钮间距，需检查并改用上述变量；按钮事件和插件配置不变。
- Affected ai-skills files: `blockcraft-theme.md`、`blockcraft-toolbar.md`。

## 未发布 — 2026-11-04：附件悬停工具栏与组件库文件图标

- Severity: minor（附件默认交互与图标解析名称调整；版本由用户决定）。
- What changed / Why: 附件工具栏改为悬停触发，附件与快照预览统一复用 `@cses/ui` 文件图标。
- Behavior Changes: 悬停 200ms 打开，离开附件和工具栏 200ms 后关闭；鼠标/键盘选中附件不再自动打开工具栏，触屏保留点击入口。块悬停增加主题浅底色与边框反馈。悬停不改变选区，上传/重命名/预览/下载及只读权限沿用原逻辑。旧快照的 `icon` 字段保留，显示按 MIME/文件名推导。
- Layout: 附件改为左侧单图标/文件名、右侧大小的紧凑单行卡片，上传/同步状态保留，极窄容器下大小换行；快照预览同步。移除重复的 `.attachment-block__prefix`，`.attachment-block__icon-wrapper` 移到左侧，`.attachment-block__size` 移到卡片直接子节点；宿主若有相应 DOM/CSS 覆盖需调整。
- Migration Recipe: 自动化交互先 hover 附件。使用纯 DOM 快照 renderer 并提供 `resolveSvgIcon` 的宿主需支持组件库 `file-*` 名称；Angular `SnapshotViewerComponent` 默认已接入。无数据迁移。
- Affected ai-skills files: `blockcraft-plugins-toolbar.md`。

## 未发布 — 2026-11-03：应用标题时恢复默认字号与行高

- Severity: minor（新增标题命令并调整内置入口行为；版本由用户决定）。
- What changed / Why: 标题应用命令同时清除段落及文字的字号、缩放和行高覆盖，避免标题样式被原有直接格式遮蔽。
- New APIs: `TextToolbarHelper.applyHeading(level: number | null, selection?)`、`applyHeadingToBlocks(level: number | null, blockIds: readonly string[])`。
- Behavior Changes: 应用 1–4 级标题作用于完整目标段落，删除 `fs/pfs/lh` 及行内、段落默认字符、待输入格式的字号与行高覆盖；其他格式保留。工具栏、快捷键、Markdown 与块菜单统一规则，斜杠菜单新建标题同样清理继承的字号覆盖。再次应用同级标题会重置上述覆盖，之后仍可手动修改。取消标题与块菜单同级切回正文保持原语义。
- Deprecations: 无。
- Migration Recipe: 自定义标题 UI 原先使用 `helper.updateBlockProps({heading: 1})`，需要统一字号时改为 `helper.applyHeading(1)`；底层属性更新、已有快照加载、导入与普通字体设置保持原语义。无需数据迁移。
- Affected ai-skills files: `blockcraft.md`、`blockcraft-plugins-formatting.md`、`blockcraft-plugins-block.md`。

## 未发布 — 2026-11-02：可滚动弹窗的锚点避让

- Severity: minor（新增可选扩展点；版本由用户决定）。
- What changed / Why: `DocOverlayService` 统一按锚点各侧可用空间选择方向并收缩可滚动面板，避免边界平移使斜杠菜单盖住输入行。
- New APIs: `IConnectOverlayCreateOptions.fitToAvailableSpace?: boolean`、`getOriginRect?: () => DOMRect | null`。前者默认关闭；后者返回视口坐标，null 回退到元素。
- Behavior Changes: 斜杠菜单启用此策略，锚定模型选区所在行并保留 8px 间距；其他调用方默认保持原行为。元素仍负责生命周期、祖先滚动及租约。服务可限制组件宿主最大宽高；该策略用于可滚动面板。
- Deprecations: 无。
- Migration Recipe: 无强制迁移。已有 `createConnectedOverlay({target, component}, close$)` 保持不变；可滚动菜单可改为 `createConnectedOverlay({target, component, fitToAvailableSpace: true, getOriginRect: () => doc.selection.getSelectionRect()}, close$)`，在模型锚点变化后按帧调用返回的 `updatePosition()`。
- Affected ai-skills files: `blockcraft-toolbar.md`、`blockcraft-plugins-block.md`。

## 未发布 — 2026-11-02：只读划词自定义动作

- Severity: minor（可选扩展点；版本由用户决定）。
- What changed / Why: 新增 `FloatTextToolbarPluginOptions.readonlyExtraItems`，允许宿主为只读选区提供评论等独立权限动作，复用原浮层的定位与生命周期。
- New APIs: `readonlyExtraItems?: IToolbarMenuItem[]`；`FloatTextToolbarComponent.readonly` 默认 false；自定义项可渲染已有 `label` 字段。
- Behavior Changes: 显式配置后只读选区仅展示这些动作；展示和点击均检查 `visible`。`enabled` 仍控制整个浮层，格式快捷键仍禁止只读写入；未配置的消费者行为不变。
- Deprecations: 无。
- Migration Recipe: 无强制迁移。宿主可添加 `readonlyExtraItems: [{name: 'comment', value: 'comment', label: '添加评论', visible: () => canComment()}]`，通过现有 `onExtraItemClick` 处理并复核权限；无需新增浮层服务或解除正文只读。
- Affected ai-skills files: `blockcraft-plugins-toolbar.md`。

## Unreleased — 2026-10-30

- Severity: minor（新增可选扩展点；版本由用户决定）。
- What changed: 导出 `BLOCK_EXPANSION_HOST`、`BlockExpansionHost`、`BlockExpansionController`，合同归属框架视图层，允许各块复用宿主内容区展开和操作名称；状态统一为 `isExpanded`，Mermaid 首先接入。
- Why: 文档宿主拥有内容区及系统窗口边界，框架不应复制宿主选择器或原生按钮间距。
- Behavior: 配置后由宿主投影视图，块继续持有数据、历史、只读语义及可视化会话；未配置时保持既有全屏行为。
- Migration: 可选提供 Token，无强制迁移；控制器的 `set(false)` 必须幂等，`destroy()` 必须释放监听与投影。
- Affected ai-skills files: `blockcraft-app.md`、`blockcraft.md`。

## 未发布 — 2026-10-30：形状边缘悬停选择入口

**Severity**: minor（形状默认交互入口调整；发布版本由用户决定）

**What changed / Why**: 形状增加边缘悬停入口，解决零边距、文字铺满时难以选中外框的问题。

**Behavior Changes**: 四条 8px 命中带（外侧 6px、内侧 2px）悬停/键盘聚焦时显示细框。
点击整块选中、沿边拖动；正文悬停和文字编辑不显示该入口。整块选中后使用既有缩放、旋转及几何调整控件。
空形状双击创建文字、已有文字点击和划选保持原语义；只读与打印不显示入口。
嵌套形状接管自身边缘交互时，外层容器的轻量入口隐藏。

**New APIs / Deprecations**: 无新增公开 Doc/Schema API。新增内部元素 `bc-object-edge-controls`；沿用已有边缘/拖动标记。

**Migration Recipe**: 文档数据、插件注册和使用方式无需迁移。自动化测试可先悬停形状边缘，再点击或拖动 `[data-bc-object-entry-edge]`。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-theme.md`。

## 未发布 — 2026-10-29：整块悬停、轻量四角与浮动抓手

**Severity**: minor（对象默认交互入口调整；发布版本由用户决定）

**What changed / Why**: 文本框、艺术字和填写区在整块悬停/内部聚焦时显示细边框、
四个轻量 L 角及顶部浮动抓手，让相邻对象中的选择入口更易找到，并保留明确的移动入口。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-theme.md`。

**Behavior Changes**: 边框、四角与顶部抓手同时出现；角部悬停或键盘聚焦才显示浅色底。
点击或 Enter/Space 激活角按钮仅选中整个对象，不从角部开始拖动。
文本框和艺术字可从顶部抓手或细边启动流式排序或浮动移动；填写区的所有入口仅选择并沿用八向缩放。
整块选中后轻量入口隐藏，继续显示既有缩放、旋转和对象工具栏。
正文点击、划选、输入及 Esc 回到整块选择保持原行为；只读不提供该入口。

**New APIs / Deprecations**: 无新增公开 Doc/Schema API。
`.text-box-block__object-handle`、`.word-art-block__object-handle`、
`.render-unit-block__object-handle` 不再生成。

**Migration Recipe**: 文档数据、快照和插件注册无需迁移。定位旧顶部按钮的自动化测试或
自定义入口应改为先悬停对象，再激活 `bc-object-corner-controls` 内的角按钮或顶部抓手；
文本框和艺术字的移动测试使用顶部抓手或边缘命中区。

```css
/* 整块选择：角按钮支持 click、Enter、Space。 */
[data-bc-object-corner="nw"]
/* 顶部抓手：点击选择；具备移动能力时可拖动。 */
[data-bc-object-floating-handle]
/* 移动：仅限原有移动能力的对象。 */
[data-bc-object-entry-edge="north"]
```

## 未发布 — 2026-10-28：组合内艺术字同步缩放字号

**Severity**: minor（组合缩放行为补齐；发布版本由用户决定）

**What changed / Why**: 整组等比缩放同步缩放艺术字字号，与艺术字单体角点缩放一致，
避免框体变大或变小而文字保持原字号。预览同时更新路径艺术字的坐标范围、路径及文字方向布局。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`。

**Behavior Changes**: 组合四角缩放及几何 API 的等比调整会按比例写入艺术字 `textFont`，
沿用字号 4–512px、字重、斜体及存储精度。四边或非等比调整保持字号，普通文本框保持原生换行规则。
字号与成员尺寸、自适应转固定状态在一次事务中提交；取消不写入，Undo/Redo 同步恢复。

**Migration Recipe**: 无新数据字段或公开 API 签名变化；已有保存、导出和只读投影继续读取 `textFont`。

## 未发布 — 2026-10-28：抓手点击后固定位置并显示菜单

**Severity**: minor（新增可选持久浮层能力；发布版本由用户决定）

**What changed / Why**: BlockController 点击完成块选择后立即打开菜单，并固定当前抓手，
避免鼠标移向菜单时切换到其他块，以及多段选区中的抓手跳到首段。

**Affected ai-skills files**: `blockcraft-plugins-block.md`、`blockcraft-toolbar.md`。

**New APIs**: `BcOverlayTriggerDirective.openOverlay(persistent = false)` 新增可选参数，
传入 `true` 可将已打开的悬停浮层转为持久浮层，或立即新建持久浮层。

**Behavior Changes**: 抓手点击后菜单不因鼠标移出而关闭；点击外部、Escape、窗口失焦、
禁用或销毁会释放持久状态。块目标失效、文档只读或实际开始拖拽也会关闭抓手菜单。
子菜单点击仍归属于当前菜单，原有块选择范围和拖拽落点规则不变。
模板浮层同时修复未注册 `CdkScrollable` 的祖先容器滚动跟随，父子菜单按帧更新定位，
不会固定在旧的视口位置。

**Migration Recipe**: 现有调用方无需改动，默认悬停行为不变。自定义模板浮层需要此行为时
显式调用 `trigger.openOverlay(true)`；通过既有 `closePanel()` 可主动结束。

**Deprecations**: 无。

## 未发布 — 2026-10-28：统一放宽原生对象尺寸范围

**Severity**: minor（尺寸行为放宽；发布版本由用户决定）

**What changed / Why**: 形状、文本框、艺术字的最小框体从 48×32 放宽为 8×8，
文本框最大宽高从 2000 提高到 20000，与形状、艺术字既有持久化上限一致。
归一化、单体拖拽、组合边界、文字自适应、快照和 HTML/Markdown/只读投影共享范围，避免松手或重开后回弹。
整组手动缩放时暂停成员自适应测量，提交后将自适应成员改为固定宽高，避免测量回写打断预览或覆盖缩放结果。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`。

**Behavior Changes**: `normalizeBlockObjectFormat()` 对三类对象统一限制宽高为 8–20000；
`preserveResizeAspectRatio()` 在边界保持宽高比。组内任一原生对象达到 20000 时停止放大并提示。
艺术字缩放的尺寸、位置和字号进入默认可撤销事务。流式正文宽度、锁定、图片、人员卡、
内容区域及共享手柄默认计算器的原有约束不变。
组合实际改变尺寸时，成员 `textAutoFit: 'resize-shape'` 与尺寸一起切换为 `'none'` 并清除 `textFit`；
界面提示转换结果，单次撤销恢复模式与尺寸。取消拖拽、无尺寸变化、仅移动或创建组合保留原模式。

**Migration Recipe**: 无数据格式变化或 API 签名变化；现有合法尺寸不变。
宿主自行提供的三类对象尺寸输入校验应允许 8–20000，并继续应用其布局宽度约束。
小尺寸框体可能裁切文字；单体编辑的自适应策略不变，整组手动缩放后可在文字设置中重新开启自适应。

## 未发布 — 2026-10-28：组合缩放边界与禁用提示

**Severity**: minor（新增可选手柄输入；发布版本由用户决定）

**What changed / Why**: 组合拖拽遇到成员尺寸限制时精确停在边界，避免快速拖动时保持旧尺寸。
组内锁定状态同步到手柄禁用状态和解锁提示，消除手柄看似可用却无响应的情况。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`。

**New APIs**: `ShapeResizerComponent.resizeDisabledReason: string`，可选，缺省 `''`。
非空时禁用八个尺寸抓手、暴露无障碍原因并取消活动尺寸预览；旋转和移动策略不变。

**Behavior Changes**: 组合抓手按成员原有限制截断缩放，保留比例、固定锚点和一次 Undo。
尺寸/正文宽度到界时提示原因，持续顶住同一边界时去重，退回有效范围后再次到界或新手势会重新提示；锁定成员或子内容时抓手变灰并提供 Tooltip。
解锁自动恢复，拖拽中锁定取消预览。直接几何 API 仍拒绝越界请求，无数据格式变更。

**Migration Recipe**: 现有调用方无需改动。自定义对象可绑定 `[resizeDisabledReason]="reason"`，
并在宿主使用 CSES Tooltip 显示原因；`reason = ''` 恢复默认行为。

**Deprecations**: 无。

## 未发布 — 2026-10-27：智能调整整表列宽

**Severity**: minor（新增可选操作；发布版本由用户决定）

**What changed / Why**: 新增按正文宽度预算优化整表的操作，保留短内容，按换行高度收益
将空间分给长文本，避免单纯按最长文本展开导致表格过宽。测量、纯分配算法和文档写入职责分离。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-block.md`。

**New APIs**: `TableBlockComponent.optimizeColumnWidths(): Promise<boolean>`。

**Behavior Changes**: 结构工具栏和表格块菜单新增“智能调整列宽”（块菜单 action `table-smart-width`），
均作用于整表。跨列合并内容按总宽约束；无法容纳最小内容宽时保留横向溢出。
已有最适列宽、双击、均分和拖动不改变语义；没有持续自动重排或新增数据字段。

**Migration Recipe**: 现有调用方无需修改。需要程序化优化时调用 `await table.optimizeColumnWidths()`；
返回 `false` 表示无变化或取消。支持单步撤销，计算期间内容变化取消写入。

**Deprecations**: 无。

## 未发布 — 2026-10-27：表格最适列宽

**Severity**: minor（新增可选操作；发布版本由用户决定）

**What changed / Why**: 表格增加一次性按内容计算列宽，方便收窄短文本列、展开长文本列，
同时保留已有固定列宽模型和普通拖动语义。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-block.md`。

**New APIs**: `TableBlockComponent.fitColumnWidths(start?, count?): Promise<boolean>`、
`menuFitColumnWidths(): Promise<boolean>`。未写入（包括无变化或取消）时返回 `false`。

**Behavior Changes**: 双击列右边界触发最适列宽；显式多列选区内双击作用于整个选区。
表格结构工具栏的“适应宽度”作用于当前列范围，抓手菜单不提供该项。
“均分列宽”同时出现在抓手菜单与浮动工具栏，作用于整表；适应宽度使用 `bc_liekuan`，均分使用 `bc_zidongliekuan`。
最小 50px，最大为文档父容器内容宽度，总宽可横向溢出；跨列合并格跳过，跨行主格去重。
测量期间文档发生修改会取消，成功写入生成单独撤销项。

**Migration Recipe**: 现有调用方无需改动；无需转换快照或新增配置。
手动集成菜单可 `await table.fitColumnWidths()`，以返回值判断是否应用新列宽。

**Deprecations**: 无。

## 未发布 — 2026-10-27：Mention 切换数据源读取最新关键词

**Severity**: minor（新增可选面板上下文能力；发布版本由用户决定）

**What changed / Why**: `MentionPanelFactory` 上下文新增可选 `getKeyword()`，直接读取当前
模型中的 mention 关键词；键盘 Tab 转交面板前先同步最新关键词，避免普通输入的 300ms
防抖使刚输入后切换数据源仍使用旧查询。默认面板同时覆盖鼠标切换，并合并同一轮请求、
忽略旧响应和销毁后响应。

**Affected ai-skills files**: `blockcraft-plugins-inline.md`。

**New APIs**: `ctx.getKeyword?: () => string | null`，不触发查询；失效范围或关闭后的会话返回 `null`。

**Behavior Changes**: 普通输入保留 300ms 防抖；Tab 前可能同步调用 `onKeywordChange`，
相同关键词不重复通知。IME 组词期间仍不转交 Tab，不改变 mention 数据格式或确认写入规则。

**Migration Recipe**: 只自定义默认面板 `request` 数据源无需改动。自定义完整面板在鼠标
切换时先读 `ctx.getKeyword?.()`；旧运行时未提供时可回退到已通知关键词。同步通知与 Tab
事件可能在同一轮出现，搜索应合并并保护过期响应。包版本号不自动调整。

## 未发布 — 2026-10-27：富文本块统一支持斜杠菜单

**Severity**: patch（默认交互调整；发布版本由用户决定）

**What changed / Why**: 移除斜杠菜单对 `paragraph` 类型的限制，入口、查询刷新和命令执行
统一按可编辑富文本能力判断，使待办、列表、引用及自定义富文本块获得相同的输入体验。

**Affected ai-skills files**: `blockcraft-plugins-block.md`。

**Behavior Changes**: `nodeType === editable` 且组件 `plainTextOnly === false` 的块可触发；
代码、Mermaid 源码、艺术字等纯文本场景排除。仅段落开头保留块转换及完整菜单；其他富文本块
在开头和行内都仅显示行内命令，保留原块类型与结构。块开头直接触发，行内仍须紧跟空格；
查询仍最多 7 个 Unicode 字符，退格、IME、只读及命令范围校验保持原规则。
冒号 Emoji 和 Markdown 快捷转换不扩大适用范围。

**Migration Recipe**: 宿主无需修改配置或数据。自定义命令的 `when` / `run` 现在也可能收到
其他富文本块；若命令仅适用于特定类型，应通过 `when` 声明。不修改包版本号。

## 未发布 — 2026-10-26：浮动抓手点击完整选择

**Severity**: patch（默认交互调整；发布版本由用户决定）

**What changed / Why**: BlockController 的浮动抓手支持单击完整选中目标块，便于继续复制、
格式化和编辑；已有跨块选区时补齐首尾块，避免只保留部分段落文字。

**Affected ai-skills files**: `blockcraft-plugins-block.md`。

**Behavior Changes**: 单块点击包含完整内容与容器后代；范围内抓手选择整个现有块范围，
范围外抓手切换为单块。锁定块可选择，但拖动和修改仍受原权限约束。
真正拖拽、取消手势不触发点击选择；悬停菜单和拖拽落点行为保持原规则。

**Migration Recipe**: 宿主无需改动调用或数据；没有新增配置，不修改包版本号。

## 未发布 — 2026-10-23：斜杠菜单触发、查询长度与删除行为

**Severity**: patch（默认交互调整；发布版本由用户决定）

**What changed / Why**: 斜杠菜单在文本与选区更新完成后统一判断查询，修复退格时旧光标
越过缩短后的查询范围而误关闭。查询超过 7 个 Unicode 字符时自动关闭，避免干扰普通输入。

**Affected ai-skills files**: `blockcraft-plugins-block.md`。

**Behavior Changes**: 段首 `/` 直接触发；行内 `/` 仅在空格后触发（含不换行、全角空格），
紧贴正文或路径时不弹出。`/` 后最多 7 个字符，第 8 个字符提交后关闭并保留全文；已有正文不计入。
删至仅剩 `/` 仍显示菜单，删除触发符、输入空白或移出查询范围仍关闭。IME 组词期间保留菜单，
提交后再判断。冒号 Emoji 和命令选中后打开的独立面板保持原规则。

**Migration Recipe**: 宿主无需改动调用或数据；没有新增配置，不修改包版本号。

## 未发布 — 2026-10-23：共享文档与独立区域内容组合

**Severity**: minor（新增显式启用能力；发布版本由用户决定）

**What changed / Why**: 新增 DocumentCompositionSession，在独立编辑运行时组合共享 Yjs 和宿主提供的区域
JSON，保留富文本、选区与撤销，允许同一共享文档显示不同用户的独立填写内容。
共享源与个人数据的写入、输出和生命周期明确分开。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-data.md`、`blockcraft-input.md`。

**New APIs**: DocumentCompositionSession、DocumentCompositionOptions、DocumentContentRegion、
DocumentPersonalData、DocumentPersonalChange、DocumentContentScope、DocumentCompositionError；
`DocConfig.contentComposition`、`BlockCraftDocBuilder.contentComposition(session)`。

**Behavior Changes**: 仅组合模式新增跨域编辑/绑定壳保护及修订限制；不启用时原文档路径保持不变。
稳定区域 ID 与容器块 ID 分离，显式空内容不会恢复默认值；共享源删除区域时保留个人 JSON。
首版不直接绑定 columns 壳，请以 render-unit/text-box 包裹；区域内部的分栏保持正常编辑。

**Migration Recipe**: 现有宿主无需迁移。接入时只给 sharedDoc 挂协同 provider，传
`{yDoc: session.editorDoc, contentComposition: session}` 并从会话根 YBlock 初始化；个人保存调用
exportPersonalData()，共享快照调用 exportSharedSnapshot()。不要继续将 doc.yDoc、组合快照或
Awareness 相对位置发送到共享服务；详细示例与首版边界见 blockcraft-app.md。
本次未发布开发版的临时名称 `DocConfig.composition` 与 Builder `.composition(session)` 已统一改为
`DocConfig.contentComposition` 与 `.contentComposition(session)`；不保留旧名称别名。
是否配置启用使用 `!!doc.config.contentComposition`，未提供时默认关闭。
`DocumentCompositionSession` 类名及持久化数据格式保持不变，不修改包版本。

## 未发布 — 2026-10-23：图片插入后的 gap 光标

**Severity**: patch（默认交互调整；发布版本由用户决定）

**What changed / Why**: 用户插入流式图片后直接获得图片后的 gap 光标，便于继续输入；
图片插件不再抢先消费 gap 光标上的 Enter，修复表格等容器内 gap-before 仍向后插段落的问题。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-plugins-block.md`。

**Behavior Changes**: 固定工具栏、斜杠菜单、块菜单、文件拖入、文件粘贴和空图片选择文件，
完成插入后落到图片的 `gap(after)`，不额外创建段落；插图与随后继续输入分开撤销。
混合文件粘贴仅在最后一项是图片时应用该落点。浮动图片没有 gap，继续整体选中。
上传完成、协同加载和普通挂载不触发重新取焦；其他块、图片说明文字及整图选中的快捷键保持原行为。

**Migration Recipe**: 无需修改数据或调用签名；宿主自定义插入入口可在用户确认插图后调用
`doc.selection.setGapCursor(imageId, 'after', true)`，不要在块生命周期或上传完成时调用。
未增加公共 API，不修改包版本号。

## 未发布 — 2026-10-22：可配置 CSS 对象动画

**Severity**: minor（新增可选公共能力，发布版本由用户决定）

**What changed / Why**: 可浮动定位对象新增 `props.animation` 原生 CSS animation 简写；提供预设 keyframes、
统一 `doc.objectAnimation`、对象侧栏动画 tab（`bc_donghua`）和阅读表面播放，便于宿主直接复用 CSS 数据。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-app.md`、
`blockcraft-plugins-toolbar.md`、`blockcraft-toolbar.md`。

**New APIs**: `BlockObjectAnimationManager`、`ObjectAnimationConfig`、`ObjectAnimationEffect`、
`OBJECT_ANIMATION_EFFECTS`、`normalizeObjectAnimation()`、`storeObjectAnimation()`，以及
`SnapshotViewerOptions.animations?: boolean`；`doc.objectAnimation.stopPreview()` 与 `acquireEditingLease(ids)` 分离预览清理和工具栏编辑暂停。BaseBlockComponent 为已有 placement 能力对象增加动画视图生命周期接线。

**Behavior Changes**: 未配置时无变化；编辑面板调整后自动预览临时草稿，点击“确定”才保存，关闭或切换 tab 放弃调整。
提供进入、强调两类共 16 个预设，`OBJECT_ANIMATION_EFFECTS` 增加展示用 `category`；旧效果标识不变。
重复通过“单次 / 指定次数 / 持续循环”下拉框配置（指定次数 2–10 次），移除停止按钮；`preview(ids, draft?)` 可预览未保存配置，不产生 Undo。
编辑、整篇只读和 Snapshot Viewer 均按可视区域播放。编辑态选中对象或其组合内部成员时暂停并恢复原始几何，取消选中后继续。
确定保存后关闭对象侧栏并结束编辑选区，持续循环继续；工具栏输入焦点切换由编辑租约维持暂停。
有限动画不因虚拟重挂载重复入场，循环离屏停止；减少动态效果和打印保持静态。没有弃用 API。

**Migration Recipe**: 无需迁移旧数据；继续加载 `themes/base.scss` 获得 bc-* keyframes。
宿主用 `doc.objectAnimation.update(ids, 'bc-fade-in 600ms ease-out 0ms 1 normal both')` 设置，
或通过工具栏配置；静态 Snapshot Viewer 传 `{animations: false}`。不修改包版本号。

## 未发布 — 2026-10-21：升级 CSES UI 与统一右键菜单图标

**Severity**: patch（依赖升级；发布版本由用户决定）

**What changed / Why**: `@cses/ui` 精确 peer 升级到 `4.37.3`。右键菜单统一使用 `cs-icon`，文本设置、段落设置和全选使用新版提供的 `font-settings`、`paragraph-settings`、`select-all`；“粘贴为”三个子菜单保持纯文字。新版已包含颜色面板未编辑字段失焦不提交的修复，移除旧版 `4.37.1` 本地补丁。

**Affected ai-skills files**: `blockcraft-app.md`。

**Migration Recipe**: 宿主安装 `@cses/ui@4.37.3`，继续加载 `@cses/ui/styles/cses-ui.scss`。无需修改菜单注册、格式 API 或文档数据；本次不调整 BlockCraft 包版本。

## 未发布 — 2026-10-21：右键菜单增加文本与段落设置

**Severity**: minor（增加菜单入口；发布版本由用户决定）

**What changed / Why**: `ContextMenuPlugin` 增加“文本设置”和“段落设置”，与固定工具栏复用内部设置控制器、弹窗和相对选区会话，避免两套格式规则。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-plugins-util.md`、`blockcraft-plugins-formatting.md`、`blockcraft-toolbar.md`。

**Behavior Changes / Migration Recipe**: Bundled 编辑器自动获得入口；手动装配的宿主需在 `DocConfig.plugins` 中注册一次 `new ContextMenuPlugin()`，并提供原设置弹窗使用的 `CsModalService`。只读或无适用目标时禁用设置，确认前复查目标与权限。原复制/粘贴、固定工具栏入口、浮动工具栏 350ms 延迟及文档数据格式不变，无 API 弃用。

## 未发布 — 2026-10-19：只读正文链接单击导航

**Severity**: patch（只读交互调整；版本由用户决定）

**What changed / Why**: `InlineLinkExtension` 在整篇文档只读时单击直接调用原有 `openLink` 回调，方便阅读跳转；拖选文字、右键及双击后续事件不重复导航。

**Affected ai-skills files**: `blockcraft-plugins-inline.md`。

**Behavior Changes / Migration Recipe**: 无需修改构造参数或宿主导航回调。编辑模式仍单击工具栏、双击导航；单块锁定不视为整篇只读。运行时切换只读立即生效，销毁插件清理监听器。未变更文档格式或持久化数据。

## 0.11.22 — 2026-10-19：编辑器个人交互配置入口

**Severity**: patch（按用户指定小版本发布，新增可选宿主配置）

**What changed**: 冒号 Emoji 和浮动文字工具栏可在运行时启停；固定工具栏模式可由宿主初始化并监听切换。

**Why**: 宿主需要按个人偏好控制编辑交互，不把个人状态写入共享文档。

**Affected ai-skills files**: `blockcraft-plugins-block.md`、`blockcraft-plugins-toolbar.md`。

### New APIs / Behavior Changes

- `BlockTransformerPluginOptions.enableColonEmoji?: boolean`、`setColonEmojiEnabled(boolean)`：默认开启，关闭仅释放冒号浮层并保留文字，不影响斜杠菜单。
- `FloatTextToolbarPluginOptions.enabled?: boolean`、`setEnabled(boolean)`：默认开启，关闭浮层但保留格式快捷键。
- `FixedTextToolbarComponent.toolbarMode` 输入和 `toolbarModeChange` 输出，模式为 `'simple' | 'full'`。默认仍为 `full`，仅用户切换发出输出。

### Migration Recipe

原调用无需修改。需个人设置的宿主在构造插件时传入配置，保存后调用 setter；固定工具栏绑定 `[toolbarMode]`，在 `(toolbarModeChange)` 中保存个人最近模式。
无弃用 API。使用这些入口的宿主需升级到 `@ccc/blockcraft@0.11.22`，并满足其 `@cses/ui@4.37.1` peer 依赖；旧版 UI 缺少 `CsColorPickerPanelComponent` 导出，会导致打包失败。

## 未发布 — 2026-10-19：正文独立字重

**Severity**: minor（新增排版能力；发布版本由用户决定）

**What changed**: 文本设置增加数值字重；接通加粗、混合选区、格式刷、段落默认格式及 HTML 交换。

**Why**: 支持中等、半粗等正文排版，保持显示、编辑和保存恢复的一致性。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-inline.md`、`blockcraft-plugins-formatting.md`、`blockcraft-adapter.md`。

### New APIs / Behavior Changes

typography 入口导出 `normalizeInlineFontWeight`、`readInlineFontWeight`、`normalizeInlineFontWeightPatch`。
`ITextCommonAttrs.fontWeight`、`FontSettingsDialogData.fontWeight` 为可选字段：number / null（继承）/ undefined（混合）。
显式字重保存为 `s:fontWeight` 字符串，600 及以上同时标记粗体；独立 B 命令移除数字覆盖，避免数值样式压住快捷开关。
HTML typography 支持字重往返；`textDefaults` 保留字重以支持后续输入。

### Migration Recipe

无需迁移旧快照，旧 `a:bold` 内容继续按 700 读取。使用 `TextToolbarHelper` 的宿主自动获得字重与加粗的一致处理。
直接构造格式补丁的调用方可使用 `normalizeInlineFontWeightPatch({'s:fontWeight': '500'})`，再通过已有 DocChain / DocCRUD 格式化事务写入。
未弃用现有 API，未修改包版本号。

## 未发布 — 2026-10-18：固定工具栏链接与公式的光标操作

**Severity**: minor（新增交互能力；发布版本由用户决定）

**What changed**: 空光标可输入链接文本／地址或 LaTeX 后插入；链接按钮反映并可退出当前输入链接格式；精确选中公式时可还原为普通文本。

**Why**: 补齐收缩光标的引用插入及退出操作，避免必须先输入并选中文字。

**Affected ai-skills files**: `blockcraft-plugins-formatting.md`、`blockcraft-toolbar.md`。

### New APIs / Behavior Changes

`LinkInputPad` 新增可选 `showTextInput`（默认 false）和 `textValue`；原 `onConfirm` 字符串事件不变。
固定工具栏新插入引用后光标位于末尾，后续输入不携带链接。公式选中态只对应一个完整的 LaTeX 行内对象。

### Migration Recipe

无需数据迁移。浮动工具栏原有链接范围格式化不变；使用固定工具栏的宿主无需改接线。
新增行为与旧选区转换共用 Yjs / 撤销路径。未修改包版本号。

## 未发布 — 2026-10-16：填写区尺寸模式切换

**Severity**: minor（新增可撤销操作与宽度独立保存；发布版本由用户决定）

**What changed**: 填写区侧边工具栏提供固定尺寸／内容自适应双向切换，使用 `bc_size-fixed` / `bc_size-auto` 图标表示当前模式。恢复自适应时清除固定高度并保留手动宽度；切回固定尺寸时读取当前布局宽高。

**Why**: 手动调整尺寸后缺少返回自然高度的入口，且原归一化会丢弃不带高度的宽度。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-toolbar.md`。

### New APIs / Behavior Changes

新增 `RenderUnitBlockComponent.resetHeight()`、`toggleSizeMode()`、`objectWidth` 与
`resolveRenderUnitWidth(props, referenceWidth)`。`objectDimensions` 仍只解析完整固定尺寸。
填写区仅含 `wr` 或旧 `width` 时，现在保留宽度并按内容撑高；Schema、HTML、只读快照均保持该语义。
完整尺寸和默认无尺寸行为不变；未改变图片等其他对象的尺寸规则。

### Migration Recipe

无需迁移已有完整尺寸。恢复自然高度时，使用 `region.resetHeight()` 替代清空全部尺寸属性，
或通过原属性事务写入 `{ar: null, height: null}`。读取宽度使用 `objectWidth`，不要从
`objectDimensions` 是否为 null 推断宽度未设置。操作支持协同、撤销；再次拖动会恢复固定尺寸。
未修改包版本号。

## 未发布 — 2026-10-16：固定工具栏双模式与优先级响应式

**Severity**: minor（工具栏交互调整；发布版本由用户决定）

**What changed**: 固定工具栏新增简略／双层切换，双层保留文本／段落设置入口，简略优先保留链接，间距／公式先收纳；
按容器实际溢出逐级收起快捷项，收起的命令归入“更多格式”或“插入”。
文字颜色和背景颜色拆为两个独立按钮，点击打开对应的组件库基础颜色面板，支持更多颜色及 HEX/RGB 输入，保留原格式化数据路径。

**Why**: 提高设置可发现性，并让窄容器保留常用操作而不增加命令行数。

**Affected ai-skills files**: `blockcraft-toolbar.md`、`blockcraft-plugins-formatting.md`。

### Behavior Changes / Migration Recipe

默认双层模式，切换仅改变组件展示，不写入文档。原命令、权限、弹窗及选区恢复路径保留。
宿主应将工具栏外层固定高度改为自然高度，以容纳双层命令；
Playground 的模板编辑／使用页已同步调整。投影插槽和扩展动作契约不变。
独立颜色面板需要组件库导出 `CsColorPickerPanelComponent`；宿主需升级到已发布的 `@cses/ui@4.37.0`。
研发依赖和 editor 的 peerDependencies 已同步为该版本，原临时颜色组件补丁已移除。
无数据迁移，未修改包版本号。

## 未发布 — 2026-10-16：文档右键菜单与显式剪贴板命令

**Severity**: minor（新增菜单和 API；发布版本由用户决定）

**What changed**: 新增 `ContextMenuPlugin`，bundled 默认启用。新增
`ClipboardManager.copySelectionToClipboard(selection, cut?)`、
`pasteFromClipboard(selection, format?)`，`copyBlocks` 支持可选 `plainText` 参数；全局 Overlay 选项补充 `allowReadonly`。

**Why**: 提供复制、剪切和可选粘贴格式入口，复用现有剪贴板转换/权限/撤销边界。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-plugin.md`、`blockcraft-plugins-ref.md`、
`blockcraft-plugins-util.md`、`blockcraft-app.md`、`blockcraft-toolbar.md`。

### New APIs / Behavior Changes

bundled 文档内容区右键改为编辑菜单；输入控件、按钮及链接保持原有行为。
手动装配可加入 `new ContextMenuPlugin()`；原有快捷键、默认粘贴策略和保存格式不变。
菜单剪切确认系统写入成功才删除；等待期间文档变更时取消删除。
权限拒绝提供快捷键反馈；WebView 是否支持读取由宿主授权决定。

### Migration Recipe

无需数据迁移。bundled 宿主不要重复注册；手动装配只需添加插件。
使用自有菜单的宿主可不添加此插件，或在 bundled 结果中按 `name !== 'context-menu'` 过滤。
未修改包版本号。

## 未发布 — 2026-10-16：补充通用字体预设

**Severity**: minor（新增可选字体 ID；发布版本由用户另行决定）

**What changed**: `TypographyFontFamilyId` 与共享字体目录新增 `xingkai`（行楷）、`dengxian`（等线）、`lishu`（隶书）、
`youyuan`（幼圆）、`cambria`、`palatino`、`trebuchet`、`courier`，
正文、文本框、艺术字共用现有字体选择与解析路径。HTML 导入优先识别新增的具名字体，再识别其回退字体。

**Why**: 水墨模板的行楷标题以及常用中英文字体需要可在编辑器内直接选择。

**Affected ai-skills files**: `blockcraft-theme.md`。

### Migration Recipe

无需迁移既有数据。字体为系统字体栈，未安装行楷的设备回退到楷体/衬线体；
不附带字体文件，不改变已有默认字体。消费者升级后才可选择或解析这些新的字体 ID。

## 未发布 — 2026-10-16：Tab 缩进最多 8 级

**Severity**: patch（交互上限调整；发布版本由用户另行决定）

**What changed**: 通用 Tab 块缩进最多为 `depth: 8`；多选时任一目标已达上限，整次增加缩进不写入。

**Why**: 防止连续 Tab 无限增加缩进，同时保持多选块之间的相对层级。

**Affected ai-skills files**: `blockcraft-input.md`。

### Behavior Changes

原有前一个兄弟块深度加 1 的约束及 Shift+Tab 减少缩进保留。
已有超过 8 级的数据不自动裁剪；代码块 Tab 字符输入和表格专属导航不变。
无数据迁移要求，未修改包版本号。

## 未发布 — 2026-10-16：方向键连续微调合并

**Severity**: minor（新增可选撤销续接参数；发布版本由用户另行决定）

**What changed**: 浮动对象首次方向键立即移动，重复事件按帧累积位移并批量写入。
连续按住方向键共用一条撤销记录，松键后的新手势独立撤销。

**Why**: 减少重复位置事务和组合重算，避免长按产生大量碎片撤销记录。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-selection.md`、`blockcraft-data.md`。

### New APIs

`DocUndoManger.captureUndoItem(callback, continuation?)` 可选传入上一批返回的 token；
仅栈顶匹配时续接，否则独立捕获。既有单参数调用不变。

### Migration Recipe

现有调用无须修改。自定义连续手势可保存每批返回的 token，在下一批传入第二参数；
手势结束时丢弃 token，每批 callback 保持同步且只写一个事务。

### Behavior Changes

松键、鼠标操作、其他按键及失焦会提交剩余位移并收尾；选区改变、目标失效、
只读、销毁及外部事务打断会取消未写入位移。其他编辑不并入此次撤销。
步长、缩放、多选、组边界与修饰键规则不变；无数据迁移或版本调整。

## 未发布 — 2026-10-15：段落字符默认格式与下一段样式

**Severity**: minor（新增可选段落属性与换段规则；发布版本由用户另行决定）

**What changed**: `IEditableBlockProps` 新增 `textDefaults` 和 `nextParagraphStyle`。
空段落默认字符外观参与快照、协同与撤销；普通和修订 Enter 共用下一段样式规则。
共享快照工厂完整保留行距、段间距、底色、边框及上述字段；HTML 元数据保留两项新字段。
空段落的模型高度估算包含默认字符字号。

**Why**: 删除全部文字、离开段落或保存重开不应丢失用户设置的字符格式；换段语义应一致。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-input.md`、`blockcraft-block.md`、
`blockcraft-data.md`、`blockcraft-plugins-formatting.md`、`blockcraft-adapter.md`。

### New APIs

模型类型 `ParagraphNextStyle`；Typography 纯入口新增 `NextParagraphStyle`、
`normalizeParagraphTextDefaults()`、`normalizeParagraphNextStyle()`、`resolveNextParagraphStyle()`。

### Behavior Changes

空段落和完整段落字符格式命令更新段落标记；删空保留当前字符外观，不复制链接或修订归属。
缺省正文／列表段尾延续，标题／引用段尾转正文并清除覆盖；段中拆分保持样式。
空列表继续降低缩进／退出列表；下一列表项清除完成状态及显式编号起点。
空光标锚的 `data-bc-paragraph-defaults` 仅用于显示，无模型字符。

### Migration Recipe

旧数据无需迁移。希望标题段尾继续标题时设置 `props.nextParagraphStyle = 'same'`；
希望段尾转正文时设为 `'body'`。外部格式工具栏继续使用 `TextToolbarHelper`。
HTML 的 `data-bc-text-defaults` 与 `data-bc-next-style` 保存可选格式元数据。
未修改包版本号。


## 未发布 — 2026-10-15：容器内对象切换为根层浮动

**Severity**: minor（扩展布局切换范围；发布版本由用户另行决定）

**What changed**: 普通容器内、Schema 支持浮动的对象现在可以通过既有
`setObjectLayout()` / `setMode()` 移入根层唯一的 `placement-layout`。

**Why**: 文本框、组合块等放入容器后仍应能够切换为文档级浮动对象。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`。

### Behavior Changes

转换前按根层坐标基准测量位置，迁移父级与位置更新共用一次事务；
原容器不再拥有该对象。切回流式仍按根层视觉锚点落位，Undo 恢复原容器归属。
组合内部成员不能单独改变布局；只读与 Schema 能力限制保持不变。

### Migration Recipe

无需数据迁移或新增宿主接线，继续使用既有布局 API。未修改包版本号。

## 未发布 — 2026-10-15：动态物料块外统一工具栏

**Severity**: minor（新增插件装配；发布版本由用户另行决定）

**What changed**: 新增 `MaterialToolbarPlugin`，默认 bundled editor 用它统一日期、天气、人员的块外横向布局/层级工具栏，并合并日期设置、天气设置与刷新入口。日期块移除内部按钮及设置浮层生命周期。

**Why**: 物料工具入口应与图片一样位于块外，避免一类对象同时出现层级浮层和块内设置按钮。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-plugin.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-plugins-ref.md`、`blockcraft-block.md`。

### New APIs

`new MaterialToolbarPlugin()`，插件名 `material-toolbar`，无配置参数。

### Behavior Changes

日期/天气/人员整块选中显示同一横向工具栏；流式不显示层级，组合成员不改变布局或层级。日期双击仍打开原设置。应用、取消或 Esc 收起设置后保留工具栏并恢复设置按钮焦点；再次 Esc 或外部点击关闭工具栏。设置预览、草稿写入和撤销规则不变；不更改文档格式。

### Migration Recipe

bundled editor 无需改动。自定义 Doc 若要保留日期设置按钮或双击入口，在 `plugins` 中注册 `new MaterialToolbarPlugin()`；若之前使用 `new WeatherToolbarPlugin()`，替换为新插件即可覆盖三类物料。旧 WeatherToolbarPlugin 保留为仅天气的兼容入口，两者不要同时注册。宿主独立设置面板可继续使用原字段。未修改 package.json 版本号。

## 未发布 — 2026-10-15：浮动对象方向键微调

**Severity**: minor（新增对象键盘交互；发布版本由用户另行决定）

**What changed**: 整体选中的浮动对象支持无修饰键方向键按 1 个布局 px 移动；
支持单选、多选、组合整体及组内成员，位置和组合边界共享一次可撤销事务。

**Why**: 提供无需鼠标拖拽的精确位置调整。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-selection.md`。

### Behavior Changes

对象选区的普通方向键现在移动对象并保留选区，不再进入公共光标导航。
缩放不改变布局步长；长按重复按键逐次移动、逐次撤销。
文本编辑、流式块、修饰键组合和原生输入保持原行为；只读或正在拖拽时不移动。

### Migration Recipe

无需数据迁移或宿主接线；使用已有 Placement 管理器自动启用。未修改包版本号。

## 未发布 — 2026-10-15：当前用户的持续输入格式

**Severity**: minor（输入状态生命周期调整；发布版本由用户另行决定）

**What changed**: Input 用内部 `TypingFormatState` 统一管理持续格式，替代一次性插入属性。
工具栏、普通输入及 IME 共用状态，以相对位置跟随编辑；本地 Undo item 同时记录输入格式。

**Why**: 字号／字样不应依赖上一段已存在文字才能延续，删除文字不能自动取消用户当前格式。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-input.md`、`blockcraft-plugins-formatting.md`。

### Behavior Changes

连续输入、删除部分文字、删空后续写、普通 Enter 续写保留当前行内格式。
用户导航或主动收起选区重新继承落点格式；非文本／纯文本区域不携带富文本状态。
粘贴及 API 内容写入继续继承新内容的格式，不套用先前输入状态。
撤销／重做包含空文本位置的格式恢复。状态仅属于当前用户，不写入快照或同步给协作者。
属性明确的受控输入直接走 Yjs 渲染，避免零宽占位符分支产生重复文字 DOM。

### Migration Recipe

文档数据无需迁移；工具栏继续通过 `TextToolbarHelper` 设置格式。
`setNextInsertAttrs()` / `peekNextInsertAttrs()` / `hasNextInsertAttrs()` /
`clearNextInsertAttrs()` 保留签名，但读取／输入不再消费属性；需要取消当前状态时显式调用
`clearNextInsertAttrs()`，不要依赖一次输入将其清掉。未修改 package.json 版本号。

## 未发布 — 2026-10-14：Snapshot Viewer 的 Mermaid 只展示图形

**Severity**: minor（快照展示行为变化；发布版本由用户另行决定）

**What changed**: Snapshot Viewer 中的 Mermaid 移除源码区、标题栏和编辑工具按钮，
始终展示图形。修复流式更新后异步 SVG 写入临时节点而导致空白的问题。

**Why**: 只读快照需要稳定的图形预览；已完成的图不能因后续文本更新而消失。

**Affected ai-skills files**: `blockcraft-app.md`。

### Behavior Changes

`props.mode` 不再控制快照的源码／图形展示，但仍保存在模型中供编辑器使用。
更新 Mermaid 源码时保留上一张有效图，直到新图生成成功；旧任务在源码替换、
清空、删除或销毁后不再回写。`resourcePolicy: 'off'` 继续禁止异步绘图。

### Migration Recipe

无需迁移文档数据。需要源码编辑和工具栏的页面继续使用编辑器；
快照宿主如需自定义展示，可使用已有 `SnapshotViewerOptions.blockRenderers` 扩展。

## 未发布 — 2026-10-13：单次粘贴／导入协同内容上限

**Severity**: minor（默认行为变化；发布版本由用户另行决定，未改 package.json）

**What changed**: 单次粘贴／导入新增内容按独立 Yjs v1 编码计量，默认上限
1.5 MB（1,572,864 字节）。超限提示并在写入前整次拒绝；不改变上传文件大小限制。

**Why**: 防止单次粘贴或外部内容导入向协同模型写入过量数据，不在正式 update 后丢包。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-adapter.md`。

### New APIs

`DocConfig.maxIncomingContentBytes?`、`IncomingContent`、
`DEFAULT_MAX_INCOMING_CONTENT_BYTES`、`measureIncomingContentBytes()`、
`checkIncomingContentSize()`、`checkIncomingTextSize()`、`checkIncomingSourceSize()`，
以及 `IAdapter.exceedsIncomingContentLimit?`（保守预检扩展点）。

### Behavior Changes

默认拒绝超过上限的文本／富文本／对象／表格／文件引用粘贴与格式切换。
Playground 的 Markdown／HTML／TXT Snapshot 文件导入也采用同一上限。
计量不含既有文档和上传文件字节，不承诺最终网络包大小；远端同步、Undo/Redo、
日常输入、初始化与通用 Adapter／CRUD 保持原有语义。
明显超限的纯文本／简单 Markdown 与 HTML 在创建快照前拒绝；快照检查先执行保守
下界扫描，明显超限则跳过临时 Yjs 编码。复杂来源和临界内容保留精确校验，不新增原文大小限制。

### Migration Recipe

旧宿主无需配置即可启用内置粘贴限制；需要不同上限时设置 `maxIncomingContentBytes`。
自行解析并直接调用 CRUD 的文件导入，可在转换前调用 `checkIncomingSourceSize()`；
仍需在写入和改选区前调用
`checkIncomingContentSize(doc, {snapshots: children})`，返回 false 时立即终止。
具体示例见 `blockcraft-app.md`。未同步改变任何宿主上传服务或服务器。

## 0.11.15 — 2026-10-12：浮动层内逐对象虚拟化

**Severity**: minor（行为变更级别；发布版本按用户指定采用 patch：0.11.15）

**What changed**: 根级 `placement-layout` 改为稀疏子视图。固定对象按坐标和包围盒
独立挂载，自适应文本对象常驻；含自适应成员的组合整体常驻。CSS 按文档/帧批量测量，
索引使用有效 `textFit` 计算缩小高度及旋转宽度。

**Why**: 避免旧尺寸阻止自适应对象从下方进入视口，同时避免一个对象可见就挂载整层。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-perf.md`、`blockcraft-data.md`、`blockcraft-selection.md`、`blockcraft-app.md`。

### Behavior Changes

固定浮动对象离屏释放组件；根 `retainedViewLimit`、显式对象/keep-alive 租约仍有效。
完整文档租约与关闭虚拟化时完整渲染。普通文档流、对象坐标与快照格式保持不变。

### Migration Recipe

读取离屏对象数据使用 `doc.model`；需要 DOM 时通过 `ensureViewMounted([id])` 或
`acquireBlockViewLease([id])` 物化目标对象，不依赖同层其他可见对象隐式挂载所有兄弟。
需要全层/全文 DOM 的任务使用浮动层视图租约/完整文档视图租约并及时释放。

## 0.11.15 — 2026-10-12：文本对象按创建手势选择尺寸模式

**Severity**: minor（行为变更级别；发布版本按用户指定采用 patch：0.11.15）

**What changed**: 固定工具栏创建文本框/艺术字时，点击放置默认设置 `textAutoFit: 'resize-shape'`，拖拽绘制设置 `none`。

**Why**: 点击创建让文字决定内容轴尺寸；拖拽创建尊重用户绘制的固定宽高。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-plugins-formatting.md`。

### Behavior Changes

工具栏复用现有 4px 屏幕距离拖拽阈值，按手势而非最终尺寸区分。横排自适应高度，宽度仍由预设决定。
普通形状、已有对象和 Schema/API 缺省创建保持原行为；文字方向、路径艺术字的自适应限制不变。

### Migration Recipe

无需迁移已有文档。依赖工具栏点击创建后保持固定高度的流程，应改用拖拽创建或在尺寸适应设置中切换为固定尺寸。
通过 Schema/API 创建时，继续显式传 `textAutoFit` 选择模式。

## 0.11.15 — 2026-10-12：文本对象内容自适应

**Severity**: minor（行为变更级别；发布版本按用户指定采用 patch：0.11.15）

**What changed**: 文本框和横排非路径艺术字新增可选内容自适应设置；输入增大、删除缩小，支持文字重排。

**Why**: 固定文本框不能随内容变化，原 resize-shape 仅扩大且将派生高度覆盖为用户设定，无法完整撤销模式切换。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-adapter.md`。

### New APIs / Features

`BlockObjectFormatProps.textFit?: number | null` 保存派生的内容轴测量值；HTML 使用 `data-bc-object-text-fit` 往返。
对象格式工具栏新增「尺寸适应」；内置块归一化和对象布局/格式查询返回有效尺寸。

### Migration Recipe

默认固定尺寸文档无需迁移。需要自适应时，创建/更新对象的 `textAutoFit: 'resize-shape'`，不手动填缓存。
原先直接读原始 props.width/height 的宿主，若要自适应后的视觉尺寸，改用块的 normalize*Props() 或 doc.objectFormat.resolve()。

### Behavior Changes

已设置 resize-shape 的文本框现在可缩回；width/height 保留用户设定，textFit 随文字重新测量但不新增撤销步骤。
竖排文本框沿宽度适应；路径艺术字和旋转文字方向暂不支持。调整内容轴手柄/尺寸字段退出自适应。
只读渲染使用缓存；旧快照无缓存时使用既有尺寸，可编辑挂载后计算。组合内边界随有效尺寸重排。

## 未发布：表格 Schema 支持初始单元格文本

- 范围：`TableBlockSchema` 与 `blockcraft.block.table` 能力合同。
- 新增可选第三参数 `values: string[][]`；旧的 `[rows, columns]` 保持空表行为，无需迁移已有文档。
- 携带内容时严格校验矩形尺寸和文本预算；非法输入整体拒绝，不截断或补造数据。
- 版本号与发布待用户确认。

## Why This File Exists

The BlockCraft skill pack and source code evolve together. When the framework refactors or grows new features, three things must stay aligned:

1. The **source code** in `packages/editor/`
2. The **L0/L1/L2 docs** in `packages/editor/ai-skills/`
3. The **migration entries** in this file

If you're an external consumer upgrading `@ccc/blockcraft`, this file tells you exactly what to change in your own code. If you're a contributor making a framework change, you **must** add an entry here before publishing the new version (see project `CLAUDE.md` "文档同步规则").

## Entry Format

Every entry follows this template:

```markdown
## v<X.Y.Z> — YYYY-MM-DD

**Severity**: patch | minor | major (semver — patch = fully back-compat, minor = additive, major = breaking)

**What changed**: one-paragraph summary aimed at a future reader who knows nothing about the PR.

**Why**: the motivation (incident, design lesson, feature request, …). Helps future-you decide if a follow-up is still relevant.

**Affected ai-skills files**:

- list of L0/L1/L2 markdowns updated in the same PR

### Breaking Changes (only for major)

- removed APIs, renamed exports, changed signatures, removed events, …

### Deprecations

- APIs marked `@deprecated` with the version they will be removed in (or "no removal date")

### New APIs / Features

- new exports, new methods, new lifecycle hooks, new schema fields, …

### Migration Recipe

Concrete before/after code snippets so a downstream developer can find-and-replace mechanically:

\`\`\`typescript
// before
selection.from.block

// after
selection.anchor.block
\`\`\`

### Behavior Changes

Things that didn't change shape but changed behavior — e.g. an event now fires earlier, a method now throws on a previously-silent edge case.
```

> **Severity → version bump rule**:
>
> - `patch` (e.g. 0.1.37 → 0.1.38): bug fix, doc-only change, internal refactor that doesn't touch any exported surface
> - `minor` (e.g. 0.1.37 → 0.2.0): additive — new APIs, new plugins, new blocks, new optional schema fields, new exports
> - `major` (e.g. 0.1.37 → 1.0.0): breaking — removed APIs, renamed exports, signature changes, behavior reversals
>
> **Deprecations are minor**, not major — they only become major when the deprecated API is actually removed.

## 未发布 — 2026-10-11：网页资源的 Agent 嵌入合同

**Severity**: minor

**What changed**: 新增并导出 `EMBED_BLOCK_AGENT_CAPABILITY`，将现有 `embed` Schema 的
`[HTTP/HTTPS URL]` 创建参数加入内置 Agent 目录；Agent 手册说明 HTML、图片、普通附件
的资源类型分派。文件生成与上传继续属于 Host，不新增网关、磁盘或网络权限。

**Why**: 已上传 HTML 应作为网页嵌入进入文档；仅注册 Schema 原先不会授予 Agent 创建权限。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`。

**Behavior Changes**: 宿主注册 `EmbedBlockSchema` 后可通过默认 Agent 创建网页嵌入，
仍校验 URL、Schema、父容器、只读、基线与修订；未注册该 Schema 的宿主不新增此能力。
已在 Host 自行声明相同 flavour 的能力应在升级时移除重复声明。版本号与发布待用户决策。

## 未发布 — 2026-10-09：粘贴异常组合符号转化

**Severity**: minor

**What changed**: 新增可选 `DocConfig.pasteTextPolicy`。启用 `remove-stacked-marks` 后，
仅在 ClipboardManager 粘贴入模前移除本次内容中连续九个或更多
Unicode 组合符号，保留基础文字、正常音标、格式与 Embed。富文本跨格式片段统一判定。
覆盖纯文本块、普通粘贴、内部快照、来源适配、间隙／对象粘贴及粘贴格式重新应用。

**Why**: 防止新粘贴的密集组合符号直接进入浏览器正文排版；不在 Inline 渲染或日常输入中扫描。

**Affected ai-skills files**:

- `blockcraft-adapter.md`
- `blockcraft-app.md`

### Behavior Changes

省略配置或设为 `preserve` 保持原行为。启用策略的文档实例保存、协作和复制使用
转化后的正文，不保留被移除的异常符号。
不会迁移存量文档、清洗一般快照导入或转化直接输入／远端写入。
包版本尚未调整，本条不表示已发布或下游客户端已接入。

## 0.12.0 — 2026-10-09：实际 px 字号与高级缩放共存（待发布）

**Severity**: minor

**What changed**: 新增段落固定基础字号 `fs`、行内固定基础字号 `t:px`；保留
段落 `pfs` 与行内 `t:fs` 倍率。顶部工具栏显示／设置实际逻辑 CSS px，缩放能力移入
字体设置弹窗的“高级”标签。编辑器、只读预览、HTML 与段落高度估算共享字号规则。

**Why**: 用户需要直接设置实际字号，同时保留高级缩放和旧文档数据。

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-inline.md`
- `blockcraft-data.md`
- `blockcraft-adapter.md`
- `blockcraft-plugins-formatting.md`

### New APIs / Features

- `INLINE_TYPOGRAPHY_ATTRS.fontSize = 't:px'`，`InlineTypographyKey` 增加 `'px'`。
- `normalizeFontSizePixels()`、`resolveEditableBlockFontSize()`、
  `editableBlockFontSizeCss()`、`readInlineFontSize()`、`inlineFontSizeCss()`。
- `TextToolbarHelper.getFontSizePixels()`、`formatFontSizePixels()`、`formatFontScale()`；
  `ITextCommonAttrs` 增加实际 px 和固定字号状态。
- `editableBlockCreateSnapShotFn()` 接受并保留 `fs/pfs` 创建参数（含 null 继承）。
- Editable Block Agent capability 和 Agent inline 校验接受新基础 px 字段。

### Migration Recipe

```typescript
// 倍率数据保持原义；现有调用仍兼容整段合并行内倍率的行为。
helper.formatTypography({fontScale: 1.5})

// 新产品入口：设置实际 24px，保留所有倍率；null 仅恢复字号继承。
helper.formatFontSizePixels(24)
// 高级入口：只改本层倍率，保留固定基础 px 和另一层倍率。
helper.formatFontScale(1.5)
```

### Behavior Changes

- 显式段落 `fs` 覆盖标题默认字号，但不移除 `heading`；未指定固定字号时保留原默认。
- 顶部实际 px 是 `(基础 px × 段落倍率 × 行内倍率)`，整段／局部／caret 都使用同一读法；
  混合实际字号显示“混合”。20px × 1.5 改为实际 24px 会保存基础 16px、倍率 1.5。
- 字号 UI 仅显示数字，回显四舍五入至最多一位小数且不改数据精度，不追加 px；快捷菜单不附加输入行，自定义值在“更多设置”中编辑。
  字体族触发框为 104px；字号触发框最小 56px，并随完整数值展开。字体族菜单按内容展开
  并完整显示名称，字号菜单跟随当前触发框保持等宽，顶部字号“更多设置”仅显示齿轮。快捷菜单不再提供“继承字号”，继承 API
  保持兼容；窄屏字号菜单以专属 CSS class 覆盖最小宽度。
- 旧数据打开时不迁移。新像素字段需全部协作端升级后启用；标准 Markdown 仍不保留字体排版。
- 新功能未自动调整 npm 版本号或发布；`0.12.0` 沿用当前待发布条目的版本标识。

## 0.12.0 — 2026-10-08：统一网页嵌入块（待发布）

**Severity**: minor

**What changed**: 导出并默认注册 `EmbedBlockSchema`（`embed`），新插入统一使用网页链接块；
支持网页、HTML 文件链接和常见平台专用嵌入 URL，创建与改来源复用既有链接粘贴弹窗。
链接弹窗改用 cses-ui Modal、Input 和 Button，保留 URL 校验与块级生命周期。
尺寸通过共享八向抓手调整，布局像素取整数后保存为图片同款 `wr/ar`，移除手动输入尺寸入口。
卡片、链接、嵌入视图支持直接互转，链接无需先转卡片即可嵌入。
新旧嵌入块与快照预览去掉品牌行和地址，外部打开收在浮动工具栏的图标按钮中。

**Why**: 来源规则属于统一嵌入能力，避免为每个平台重复维护块类型和交互。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-app.md`、
`blockcraft-adapter.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-plugins-inline.md`、`blockcraft-toolbar.md`。

### New APIs / Features

- `EmbedBlockSchema`、`EmbedBlockComponent`、`EmbedBlockModel` 对外导出；创建参数为 `[url: string]`。
- `normalizeEmbedUrl`、`resolveEmbedUrl`、`ResolvedEmbedUrl`：编辑器与只读预览共用的有界 URL 规则。
- 修改来源、八向尺寸抓手、刷新、外部打开、链接/书签切换；书签优先转换为统一嵌入。
- 三类嵌入模型使用 `BlockObjectSizeProps`；`IframeCardComponent.block` 可选输入启用抓手与文档宽度基准。
- `InlineLinkExtension.switchView(view?: 'card' | 'embed')`，默认仍为卡片。
- `IConnectOverlayCreateOptions.allowReadonly?: boolean` 默认关闭；只读嵌入菜单显式启用。

### Deprecations

旧 Figma/掘金块保留 API、类型与快照读取，新插入菜单隐藏这两个独立入口。

### Behavior Changes

- 普通网页与 HTML 文件链接直接加载；识别的平台转换为专用地址，保留原链接。
- 只接收 URL，不接收 HTML 代码。宿主同源网页采用不含 `allow-same-origin` 的隔离分支。
- HTML 元数据封套保留 URL 与尺寸；Markdown 使用显式链接提示，展示尺寸导入回默认。
- 新建嵌入默认 `{wr: 100, ar: 16 / 9}`；四角等比、四边单轴，无旋转；比例保留精度。
  旧像素宽高保持读取，首次有效拖拽以整数像素换算比例并在同一事务清除旧字段。点击抓手、取消、只读与销毁不写入。
  编辑器、快照预览与 Schema 模型估高使用同一尺寸规则；尺寸弹窗与浮动菜单的手动尺寸入口移除。
  三类 Schema 使用既有 `selectionInteraction.frame` 能力，卡片边框与缩放手势稳定选中整块。
  悬停仅显示阴影，选中后显示抓手；分页可视高度与拖拽受正文页高限制。
- iframe 懒加载，尺寸修改不重载内容；目标站点是否允许 iframe 仍由其权限与响应策略决定。
- 嵌入块不再渲染 `.iframe-brand` / `.iframe-link`；保留 `brand/fontIcon` 输入的绑定兼容性。
  外部打开使用原始 URL，提示不显示地址，只读时可用；快照资源关闭时也不显示来源地址。
  只读嵌入块可通过边框区域选中并打开工具栏，iframe 内网页操作保持。
- 三类嵌入都可修改来源；旧 Figma/掘金块保留平台校验和原尺寸，修改与撤销/重做会更新 iframe。
  图标按钮使用 cses-ui Tooltip；修改来源弹窗关闭时避免将焦点还原到文档根节点而滚到顶部。
- 独立链接转换时替换整块；正文中的链接转换保留两侧文字与格式。三种视图转换支持撤销，
  捕获并恢复源/目标选区，不与连续输入合并；写入前检查只读、实例存活及父容器限制。

### Migration Recipe

```typescript
// before：新文档单独创建平台块
const snapshot = doc.schemas.createSnapshot('figma-embed', [url]);
// after：新文档使用统一块；原平台块仍可读取
const snapshot = doc.schemas.createSnapshot('embed', [url]);
```

手动装配 schemas 的宿主添加 `EmbedBlockSchema` 并保留旧 schemas；bundled 装配无需额外操作。
自定义创建服务仍返回字符串 URL，存量快照无需改写。自行渲染嵌入尺寸的宿主应支持
`wr/ar`，不再假设新快照始终有像素 `height`；继续使用 `IframeCardComponent` 的宿主
绑定 `[block]` 即可获得文档宽度基准与抓手。本条为待发布记录，未调整 package 版本。

---

## Unreleased — 2026-10-08：独立文档设计技能与 Agent 按需入口

**Severity**: minor（新增技能，未修改包版本）

**What changed**: 随 editor 包分发 `document-design/SKILL.md` 及布局、文字、视觉、执行四份参考。
`@ccc/blockcraft-agent` 的内置扩展新增五个 skill capability；目录仅暴露摘要，详细指令按需读取。
Markdown 为唯一指令源，通过 `scripts/sync-document-design-skill.mjs` 生成运行时常量。
整体视觉制作先用真实内容进行 HTML 视觉探索，方向形成后再核对能力并生成落地稿，
以同一设计参数映射原生内容并对照验证；避免把当前工具已开放的字段当作审美上限。
局部文字/样式修改仍直接编辑。无 HTML 预览能力时明确降级，不增加强制用户确认。

**Why**: 文档制作需要理解原生能力如何组合，不能只有框架开发说明或某一种业务模板的固定配方。

**Affected ai-skills files**: `SKILL.md`、`blockcraft.md`、`README.md`、`document-design/**`。

**Migration**: 旧调用无需修改。外部 AI 可单独发现/安装 `blockcraft-document-design`；
编辑器内 Agent 需升级 agent 包后通过 `blockcraft.get_capability` 读取
`blockcraft.skill.document-design`。不新增写入权限、工具或图片布局重建能力。

---

## Unreleased — 2026-10-08：组合内日期、天气保持等比

**Severity**: minor

**What changed**: 组合缩放保留日期、天气块的原宽高比，并同步预览的内部绘制尺度。天气组件新增只读内容倍率 getter，与日期组件的既有读取口保持一致。

**Why**: 单轴组合缩放曾分别改变卡片宽高，但内容仍按宽度等比绘制，造成外框与内容比例脱节；过期手势恢复预览也应使用当前模型倍率。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`

### New APIs / Features

- `WeatherBlockComponent.contentScale: number`：只读、由当前模型推导的内容倍率，与 `DateCardRenderComponent.contentScale` 同一口径，不新增持久化字段。

### Behavior Changes

- 日期、天气成员按两条局部轴中较小的倍率等比缩放，中心位置仍随组合调整。
- 预览同步内部字号和间距；取消或模型发生并发变化时，恢复当前模型推导的倍率。
- 图片、形状、文本框和人员卡保留既有缩放/重排规则；事务、Undo/Redo、只读与快照结构保持。

### Migration Recipe

宿主无需修改装配或数据；需要读取天气卡片内容倍率时可使用 `contentScale`，不要从预览 DOM 反推模型倍率。

## Unreleased — 2026-10-08：分栏恢复就地入口，末尾加号收在右边界内

**Severity**: patch

**What changed**: 分栏用两端、栏间的就地加号替代随光标自动出现的结构浮层，取消分栏继续使用顶部固定入口。两端加号复用同一套绝对定位样式，分别使用 `left: 4px` / `right: 4px` 形成镜像布局，完整命中区域位于分栏边界内，不参与栏宽或填写区滚动宽度计算，也不引入 Overlay。

**Why**: 保留分栏附近的直接操作，同时避免末尾添加控件越界撑宽填写区或被滚动内容层裁剪。

**Affected ai-skills files**:

- `blockcraft-toolbar.md`
- `blockcraft-block.md`

**Behavior Changes**:

- 不再自动创建 `bc-columns-toolbar`；内部自动化应改为定位分栏内带有 aria-label 的原生按钮。
- 新增私有 `.column-add-point`、`.column-add-point--start`、`.column-add-point--end`，不恢复末尾的添加专用 divider。
- 默认入口为小圆点，悬停或键盘聚焦时为 20px 蓝底圆圈和白色加号，复用现有主题变量。
- 栏间插入仍按稳定子栏 ID 定位，局部不显示取消按钮。8 栏上限、只读限制和现有顶部取消行为保持，快照无需迁移，宿主无需注册新 Plugin。

## 0.12.0 — 2026-10-07：组合块支持宽高缩放（待发布）

**Severity**: minor

**What changed**: 组合块新增八个缩放抓手，整组尺寸提交在同一事务内调整原生成员的框体、局部坐标及图片比例尺寸。

**Why**: 组合后仍需像独立对象一样调整整体宽高，且保存、协作和撤销应保持可编辑的原生结构。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-toolbar.md`

### New APIs / Features

- 既有 `doc.placement.updateObjectGeometry(group, {width, height, position?})` 支持整组缩放，无新增持久化字段。
- 四角等比、四边单轴；文本框保留字号并重新排版，图片非等比拉伸采用 `fit: 'fill'`。

### Behavior Changes

- 选中可编辑组合显示八个抓手；成员单选与组合拖拽保持既有入口。
- 浮动组合左/上抓手改变原点，正文组合保持排版起点；旋转成员保持角度，按实际包围盒收敛外框。
- 一次缩放一次 Undo；取消、过期手势和只读成员不写入。组合宽度变化同时刷新比例成员，适用于远程修改与 Undo/Redo。
- 此条为待发布记录，package 版本未改动。

### Migration Recipe

宿主无需额外注册插件。原先只更新组合框体宽高的代码，现在应通过 placement 命令同步调整成员：

```typescript
// before：只写外框
group.updateProps({width, height});
// after：原生成员与外框在同一事务中缩放
doc.placement.updateObjectGeometry(group, {width, height});
```

## 0.12.0 — 2026-10-07：填写区优先拆分（待发布）

**Severity**: minor

**What changed**: `PaginationItem` 新增可选 `splitToFillPage`。内置填写区启用此策略，在当前页有安全断点时优先拆分，不再要求自身高度超过一整页。

**Why**: 填写区属于连续填写内容，整体下移会留下大段页内空白；高亮块仍需要优先保持整体。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-plugins-util.md`

### New APIs / Features

- `PaginationItem.splitToFillPage?: boolean`，缺省关闭；仅在 `breakable` 为真时生效，整块放得下时仍完整放置，拆分沿用安全切点。`splitStartsNewPage` 仍控制是否从新页开始。

### Behavior Changes

- 根级填写区及可顺序递归的嵌套填写区按子块边界和文本安全行断点续排；不足一页也可拆分，当前页无安全断点时下移。
- 高亮块、表格和根级普通段落的整体下移策略不变。分栏、单元格内的独立容器边界不变。
- 编辑态、稳定打印及离线 DOM 测量使用相同优先级；手动尺寸和文档数据不变。此条为待发布记录，package 版本未改动。

### Migration Recipe

宿主使用内置 `PaginationPlugin` 无需迁移。自行组装引擎条目时，按需要显式启用：

```typescript
// before：短块整体下移
const item = {id, height, breakable: true, keepWithNext: false, splitOffsets};
// after：优先使用当前页安全断点
const fillingItem = {...item, splitToFillPage: true};
```

## 0.11.10 — 2026-10-07：绝对定位对象多选同步拖拽（待发布）

**Severity**: patch

**What changed**: `ObjectDragPlugin` 与 `doc.placement.startDrag()` 支持拖动当前对象多选；同一组合内的直接成员也可 Shift 多选后同步移动。

**Why**: 原入口会把多选降为单选，且单对象提交时逐次重算组合边框无法保证共同位移。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-plugins-block.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-app.md`、`blockcraft-selection.md`

### Behavior Changes

- 拖动已选对象保留同平面的多选及相对位置；点击未选对象继续单选。文本编辑、缩放/旋转和正文排序入口保持原职责。
- 组合成员位置先批量提交，再重算一次边框；全部位置、组合几何共用一个撤销事务。
- 正文组合的多选移动保留局部原点并更新右/下边界；负坐标成员可显示在组合左/上方，避免归一化抵消拖动位移。单对象几何修改保留既有路径。
- 根级多选包含组合时，可从其成员本体移动组合整体；单选组合仍遵循首次选组/再次选成员。
- 组合内多选成员时关闭对象浮动格式菜单；成员单选和整组选中的菜单保留，多选外框及同步拖拽不受影响。
- 组合及成员对象选区由模型及外框投影维护，阻止浏览器延迟原生选区覆盖首次选组/再次选成员和 Shift 多选；正文与成员文本指针手势仍可开始普通文本选择。
- 多选包含不可写目标，或目标在手势中被移除、换父容器、改变位置/层级时，整次移动取消。
- 公共方法签名和持久化格式不变，宿主无需改装配；本条为待发布记录，未修改 package 版本号。

## 0.11.9 — 2026-10-07：搜索状态变更通知

**Severity**: minor

**What changed**: 新增 `FindReplaceHelper.stateChange$: Observable<void>`，默认搜索弹窗订阅后请求视图检查。

**Why**: 模型异步刷新搜索结果和高亮后，OnPush 宿主不能依赖鼠标交互才刷新计数。

**Affected ai-skills files**: `blockcraft-plugins-util.md`

### New APIs / Features

- `stateChange$`：匹配列表、当前索引、查找选项、替换权限更新后的合并通知；不重放，销毁时完成。

### Migration Recipe

自定义面板继续读取原字段，并在绑定 helper 时添加订阅：

```typescript
helper.stateChange$.pipe(takeUntilDestroyed(destroyRef)).subscribe(() => cdr.markForCheck())
```

### Behavior Changes

新增/删除匹配内容、撤销重做或权限变化后，数量与不可替换说明主动刷新；模型扫描与高亮策略不变。

## 0.11.8 — 2026-10-07：Mention 搜索与只读高亮

**Severity**: minor

**What changed**: 查找替换支持按 mention 名称查找和整节点高亮，单个/全部替换均跳过 mention。

**Why**: 引用名称应可定位，同时保持引用数据和原子节点完整。

**Affected ai-skills files**:

- `blockcraft-plugins-util.md`

### New APIs / Features

- `FindReplaceMatch.replaceable?: boolean` 与 `replaceDisabledReason?: string`：mention 和只读/锁定结果不可替换，并提供原因。
- `FindReplaceHelper.hasReplaceableMatches`：是否存在可替换文本结果，包含只读/锁定检查。
- `nonReplaceableCount` / `nonReplaceableTooltip`：不可替换数量及按原因分组的 tooltip，供默认对话框与宿主共用。

### Migration Recipe

无需迁移数据。自定义搜索面板应在当前结果 `replaceable === false` 时禁用单项替换，
并可使用 `helper.hasReplaceableMatches` 禁用全部替换，绑定 `nonReplaceableCount` / `nonReplaceableTooltip` 显示统计与原因。

### Behavior Changes

Mention 名称参与搜索计数和前后导航，部分命中高亮整个节点；每个节点只计一次，
不跨 Embed 边界匹配。全部替换保留未替换 mention 的搜索结果，普通文本仍按原模型偏移替换。

## Unreleased — 2026-10-07：高亮块优先下移并支持超页拆分

**Severity**: minor

**What changed**: 高亮块（`callout`）在当前页容不下时优先整体下移，只有高过完整正文页才从新页开始拆分。复用填写区的顺序流测量、可撤销投影和透明分页占位带。

**Why**: 超页高亮内容需要完整显示和编辑，同时保持短高亮块整体排版。

**Affected ai-skills files**:

- `blockcraft-block.md`
- `blockcraft-plugins-util.md`

### New APIs / Features

- 高亮块按安全子块/文本行边界跨页，稳定打印与离线导出采用相同放置规则。

### Migration Recipe

无需迁移数据或修改配置；没有新增公共 API，包版本未调整。原来不可拆分的超页高亮块改为内容跨页。

### Behavior Changes

- Emoji 保留在首片段，续页延续背景和文本缩进；页眉页脚、页边距及物理页缝透明显示。
- 旧快照中高亮块与填写区直接嵌套时沿顺序内容拆分，短高亮子块仍整体放置；Schema 子块白名单不变。
- 不改变分栏、表格单元格的递归边界，不改动 Yjs 子树、块 ID 或 Undo 历史。

## Unreleased — 2026-10-07：填写区支持跨页

**Severity**: minor

**What changed**: 根级 `render-unit` 及旧快照中已存在的直接嵌套填写区在分页/打印中按内容展开，超页时使用子块、长文本行及普通表格行的安全断点。填写区的模型 ID、子树与手动尺寸保持不变。

**Why**: 填写内容超过一页时需要完整延续到后续页面，原来的单页内部滚动不能满足该排版要求。

**Affected ai-skills files**:

- `blockcraft-block.md`
- `blockcraft-plugins-util.md`

### New APIs / Features

- 新增填写区跨页投影；无需增加宿主配置或修改数据格式。

### Migration Recipe

无需迁移快照。原来手动设置高度的填写区在分页时展开，关闭分页恢复原尺寸；若宿主需展示固定高度滚动框，应使用流式视图。

### Behavior Changes

- 超页填写区由单页内部滚动改为跨页正文；不超过一页时仍整体放置。
- 分页占位带统一透明裁切，透出页眉页脚、页边距和既有纸张阴影；不额外计算或填充正文剩余高度。
- 分栏、表格单元格等容器的原子策略不变；其中的填写区仍受外层约束。Callout 的变化见同日高亮块条目。
- 分页仅修改可撤销视图，不写 Yjs、不生成新的填写区、不增加 Undo 历史。
- 包版本未调整，发布版本由用户确定。

## Unreleased — 2026-10-06：文本框旋转值按需保存

**Severity**: major

**What changed**: 新建文本框和预设不再写入默认的 `rotation: 0`；非零旋转值在创建、旋转手柄提交及 HTML 往返时写为整数。`TextBoxBlockProps.rotation` 改为可选，缺省仍按 0° 渲染。

**Why**: 默认角度是可推导值，无需占用快照字段；手柄的浮点计算结果不应原样写入文档。

**Affected ai-skills files**: `blockcraft-block.md`。

### Breaking Changes

- 读取 `TextBoxBlockProps.rotation` 的 TypeScript 调用方现在需处理 `undefined`；旧快照中的 `rotation: 0` 保持可读。

### Migration Recipe

使用 `props.rotation ?? 0` 获取显示角度；创建默认文本框时省略 `rotation`。需要显式旋转时仍可传入数字，快照会归一化并取整。

### Behavior Changes

文本框默认快照与 HTML 不再包含旋转属性；手柄旋回 0° 时删除该属性。

## Unreleased — 2026-10-06：内容区域边框与字体值精简

**Severity**: minor

**What changed**: `render-unit` 新写入的统一边框使用 `border`，差异边使用 `borderTop` / `borderRight` / `borderBottom` / `borderLeft`；旧 `borders` 四边对象只作兼容读取。通用对象文字属性 `textFamily` 的目录字体改存字体 ID，覆盖填写区、文本框、艺术字和形状。Schema、工具栏和 HTML 导入统一压缩新写入的值，旧对象边框与自定义 CSS 字体栈继续可读。

**Why**: 避免在快照中重复保存四条相同边框和冗长的字体回退栈。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-adapter.md`。

**New APIs / Features**: `RegionBorderProps`、`REGION_BORDER_SIDE_PROPS`、`normalizeRegionBorderProps()`、`resolveRegionBorders()`、`regionBorderPatch()`、`OBJECT_DISPLAY_FONT_FAMILIES`、`compactObjectTextFontFamily()`、`resolveObjectTextFontFamily()`。

**Migration Recipe**: 外部边框面板应读取 `border` 加四个单边属性；旧 `borders` 对象只作为回退。写入统一边框可用 `{border: '2px solid #123456'}`，只改左边可同时设置 `borderLeft`，四边一致时删除单边属性。目录字体可用 `textFamily: 'arial'`。旧快照无需批量迁移。

**Behavior Changes**: 新快照和 HTML 导入将旧对象边框转换为 `border` 及差异边属性；四边一致时只保留 `border`。通用对象格式把与目录项完全相同的字体栈压缩为 ID；自定义字体栈保持原值。

## Unreleased — 2026-10-06：内容区域纯色填充透明度

**Severity**: minor

**What changed**: `RenderUnitBlockProps` 新增可选 `backOpacity`（0–1）；填写区填充页提供与文本框一致的透明度滑杆。填写区和 Callout 分别由独立工具栏组件渲染，选区与浮层生命周期仍由 `CalloutToolbarPlugin` 管理。实时编辑、Snapshot Viewer 和 HTML adapter 同步投影与往返保存。

**Why**: 用户需要在保持现有纯色填充操作和弹窗结构的同时调整填充透明度。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-adapter.md`、`blockcraft-theme.md`。

**New APIs / Features**: `RenderUnitBlockProps.backOpacity`；`--bc-render-unit-background-opacity`；HTML 属性 `data-bc-back-opacity`。

**Migration Recipe**: 旧快照无需迁移；需要指定透明度时写入 `{backOpacity: 0.6}`，清除该字段恢复主题默认值。图片背景仍使用 `bgo`。

**Behavior Changes**: 未配置 `backOpacity` 时保持既有主题背景透明度；配置后只改变纯色填充的显示透明度。

## Unreleased — 2026-10-06：内容区域内边距与字体默认样式

**Severity**: minor

**What changed**: `render-unit` 浮动工具栏采用“外观选项”和“文本选项”两个一级按钮，分别提供填充/轮廓、内边距/字体页签。`RenderUnitBlockProps` 新增可选 `textFamily`、`textFont`、`textSpacing`、`textFill` 字段，复用文本框紧凑格式；原有 `p` 字段新增图形入口。实时编辑、Snapshot Viewer 和 HTML adapter 同步投影与往返保存。

**Why**: 填写区需要像文本框一样直接设置内容留白及区域内文字的默认样式。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-toolbar.md`。

**New APIs / Features**: `RenderUnitTypographyProps`、`normalizeRenderUnitTypographyProps()`、`resolveRenderUnitTypography()`、`applyRenderUnitTypography()`。

**Migration Recipe**: 现有快照无需迁移；按需在 `RenderUnitBlockProps` 中设置 `p: [top, right, bottom, left]` 与 `textFont: '20px 600 normal'` 等字段。

**Behavior Changes**: 字体只提供可继承的内容默认值，不覆盖子块或行内显式格式；清除属性后恢复文档继承。

## Unreleased — 2026-09-25：非可编辑流式块支持段前段后

**Severity**: minor

**What changed**: 固定工具栏的段落设置可对图片、分隔线等非可编辑流式块写入 `psb` / `psa`。实时视图、Snapshot Viewer 与虚拟高度估算按相邻块的单一间距规则投影这些值。

**Why**: 之前工具栏要求可编辑文本目标，非可编辑块无法设置段前段后，已有字段在其视图上也不生效。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-formatting.md`。

**Behavior Changes**: 整体选中的非可编辑流式块在段落弹窗中只显示段前段后，即使自身包含可编辑标题；混合选区一次事务更新各自适用的目标。行距和文本对齐仍仅作用于可编辑文本块；绝对定位对象及结构性行、单元格、分栏不参与流式间距。现有快照无需迁移。

## Unreleased — 2026-09-25：整体选中容器后批量设置文字与段落

**Severity**: minor

**What changed**: 固定格式工具栏和 `TextToolbarHelper` 在整体选中容器块或表格单元格区域时取得内部可编辑块，支持字体样式、字号、标题、对齐、行距和段落设置；列表转换也作用于符合条件的子块。

**Why**: 容器或表格单元格区域被选中后，格式命令原本因目标不是可编辑叶块而禁用，无法一次调整内部文字。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-formatting.md`、`blockcraft-selection.md`。

**New APIs / Features**: 现有工具栏命令与 `TextToolbarHelper` 方法接受整体容器和模型表格单元格区域选区；无新增调用签名。

**Behavior Changes**: 文字类命令按模型树顺序处理嵌套的可编辑子块，跳过非文本及 `plainTextOnly` 子块；表格区域通过模型网格解析选中的可见主单元格，合并单元格只处理一次，畸形网格不执行。工具栏悬停意外恢复表格原生 gap 光标时，选区重算保留模型表格区域；编辑区内新的主指针手势仍可改变选区。整体选中的合格流式块自身承载段前段后；结构性容器和表格区域按内部合格块处理。混合状态从实际目标读取。普通整体叶块和折叠块间光标保持原有行为。含锁定目标时，固定工具栏禁用整批命令。无需迁移已有文档数据。

## Unreleased — 2026-09-25：快照展示补齐内置物料

**Severity**: patch

**What changed**: Snapshot Viewer 为贴纸、天气、日期卡、人员卡、分页符和行内贴纸补齐内置只读展示；文本行内结构、代码末尾换行与 Mermaid 编辑容器对齐普通模式；独立渲染容器自动取得快照主题类。

**Why**: 这些内置块此前在快照路径中会成为空壳或通用占位，且直接使用渲染器时缺少主题作用域，与普通展示的视觉结果不一致。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-app.md`。

**Behavior Changes**: 现有快照不需迁移。日期卡与人员卡从快照定格字段显示；天气读取 `props.frozen`，实时或缺失数据时显示占位。卡片展示组件随块的更新和销毁释放，仍不创建 `BlockCraftDoc`。宿主自定义 renderer 的优先级保持不变。

## Unreleased — 2026-09-24：移除顿号触发插入菜单

**Severity**: patch

**What changed**: BlockTransformer 插入菜单仅由 `/` 触发，不再接受顿号 `、`。

**Why**: 避免普通标点输入意外打开菜单。

**Affected ai-skills files**: `blockcraft-plugins-block.md`。

**Behavior Changes**: 段首及行内的 `、` 均作为普通文本；中英文逗号仍为普通文本。`/` 的段首完整菜单、行内菜单、`:` 表情入口和 Markdown 快捷转换保持原有行为。习惯使用顿号的用户改用 `/`，宿主无需改代码。

## Unreleased — 2026-09-24：浮动工具栏视觉定位参照

**Severity**: minor（可选参数，无需宿主迁移）

**What changed**: Connected Overlay 增加 `origin?: HTMLElement`，将视觉定位参照与 `target` 生命周期所有者分开。图片和贴纸块工具栏以八向抓手完整外框定位，避开旋转抓手。

**Why**: 对象本体不包含向外伸出的旋转控件，工具栏不能仅按本体尺寸定位。

**Affected ai-skills files**: `blockcraft-toolbar.md`, `blockcraft-plugins-toolbar.md`。

**New APIs / Migration Recipe**: 需要独立视觉参照时传入 `{target: block, origin: resizeChrome, component: Toolbar}`；既有调用无需修改。定位、边界回退与祖先滚动采用 origin，target 的销毁处理和虚拟化租约保持原义。创建结果新增 `updatePosition()`，供几何提交后同时重定位并校验编辑区边界；已关闭时无操作。

## Unreleased — 2026-09-24：统一对象移动入口

**Severity**: major（手动插件装配依赖变化；版本由用户决定）

**What changed**: 图片、贴纸、形状本体及文本框、艺术字、组合块的移动手柄统一由
`ObjectDragPlugin` 处理选中、点击确认和拖拽分派。移除图片/格式工具栏里的重复移动路径。

**Why**: 拖拽入口不应依赖对象类型或工具栏，新增对象通过声明命中区域复用公共交互。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-embed.md`、`blockcraft-plugins-ref.md`、`blockcraft-plugins-block.md`、`blockcraft-plugins-toolbar.md`。

### New APIs / Features

`metadata.objectDrag?: 'placement' | 'body' | 'handles' | 'custom'`。默认卡片行为不变；
`body` 接入标记表面/手柄，`handles` 仅接入标记手柄，`custom` 供宿主专属交互避让。
视图标记为 `data-bc-object-drag-surface`、`data-bc-object-drag-handle`，可选
`data-bc-object-drag-label` 提供实例级拖拽提示。标记不写入文档快照。

### Breaking Changes / Migration Recipe

仅手动注册 `ImgToolbarPlugin` / `ObjectFormatToolbarPlugin` 的宿主必须加上公共插件：

```typescript
// before
const plugins = [new ObjectFormatToolbarPlugin(), new ImgToolbarPlugin()]
// after：优先完成组/成员拾取和文字编辑判断，再进入公共移动入口
const plugins = [new ObjectFormatToolbarPlugin(), new ImgToolbarPlugin(), new ObjectDragPlugin()]
```

bundled 装配已包含一个实例，无需重复注册。完全重建内置 Schema/视图的宿主须同步
相应的 objectDrag 声明与区域标记。自定义对象可用 body/handles 接入；现有 custom
声明继续有效，内置对象已不再使用它。

### Behavior Changes

移动仍调用现有正文排序及 placement 控制器；选组/选成员、Shift 多选、文字编辑、
缩放/旋转职责保留。点击确认会话按手势建立，取消/销毁时清理。旧快照无需迁移。

### Deprecations

无公开方法删除；工具栏不再隐式提供块态拖拽入口。

## Unreleased — 2026-09-24：内置 SVG 贴纸块

**Severity**: minor（新增块；版本由用户决定）

**What changed**: 新增 `sticker` 块及 `STICKER_PRESETS`、`getStickerPreset`、`normalizeStickerColors`、`setStickerColor`、`renderStickerDataUrl`。bundled editor 和 HTML/Markdown adapter 已注册；playground `/template` 有插入与改色演示。`StickerToolbarPlugin` 统一管理块态/行内贴纸交互，块态菜单可直接转换为四周型环绕。

**Why**: 保留贴纸图形可编辑、分部改色的同时，避免在每个文档实例中重复保存 SVG 和默认配置。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-adapter.md`。

**Migration Recipe**: 宿主若使用自定义 Schema/Adapter 清单，按需加入 `StickerBlockSchema` 和 `stickerBlockAdapters`；bundled editor 无需宿主迁移。新预设 ID/版本须随客户端发布并保持旧版本可用。

**Behavior Changes**: 贴纸使用固定 `width/height`，不再随正文宽度缩放；新实例取预设宽高，手动缩放及块级/行内转换保留实际尺寸；提交、导入导出及初始化的宽高/旋转最多保留两位小数。未发布的 `wr/ar` 试验字段不提供兼容，不读取或导出；缺少有效固定宽高时使用预设尺寸。图片等其他对象的尺寸规则不变。贴纸数据只接受内置预设版本和已声明的十六进制色槽；未知版本显示占位提示。

## Unreleased — 2026-09-23：天气手动刷新

**Severity**: minor

**What changed**: 天气块与行内天气工具弹窗增加刷新。`DocWeatherQuery.refresh?: boolean` 为宿主提供绕过缓存的明确意图。

**Why**: 用户可以主动重试失败请求或重新获取天气，而无需重新挂载。

**Affected ai-skills files**: `blockcraft-app.md`、`blockcraft-block.md`、`blockcraft-plugins-toolbar.md`、`blockcraft-plugins-inline.md`。

### New APIs / Features

- `WeatherBlockComponent.refreshWeather()`、`canRefreshWeather`、`weatherStatus`；内部 chip 增加 `refresh()`，原 `reload()` 幂等语义不变。
- 宿主 `query({date, refresh: true}, signal)` 应绕过结果缓存；未传 refresh 的查询不变。

### Behavior Changes

手动刷新保留原日期和外观；成功后替换固定天气（可撤销），失败保留旧值。主动刷新结果统一通过 `DocMessageService` 提示，取消或失效请求保持静默。行内天气无日期的旧快照按实时查询。模板意向仍不联网；关闭行内弹窗取消本次等待，失效锚点或只读状态不提交。

### Migration Recipe

宿主若缓存天气，读取 `request?.refresh`，为 true 时跳过缓存读取并重新查询后更新缓存。旧实现仍兼容，但忽略该字段时可能返回缓存。版本号由发布时确定。

## Unreleased — 2026-09-23：段落两端与分散对齐

**Severity**: minor（可选能力新增；版本由用户决定）

**What changed**: `IBlockProps.textAlign` 新增 `justify` / `distributed`，工具栏、块菜单、段落设置、只读快照和 HTML 对齐映射同步支持；新增纯函数 `paragraphAlignmentStyles()`。

**Why**: 支持段落铺满可用行宽，并区分自然末行与撑满末行；兼容行内嵌入和单侧／双侧图片环绕。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-formatting.md`、`blockcraft-adapter.md`、`blockcraft-inline.md`。

### New APIs / Features

- `textAlign: 'justify'`：两端对齐，末行与软换行前的行自然结束。
- `textAlign: 'distributed'`：末行也拉伸，浏览器支持时按字符分配间距。
- `paragraphAlignmentStyles(value)`：共享 CSS 投影，返回只读的 `textAlign/textAlignLast/textJustify`。

### Migration Recipe

旧数据无需迁移。自定义对齐白名单和 UI 增加两个可选值即可；操作仍走 `block.updateProps({textAlign: 'justify'})` 或 `DocCRUD`，不要直接写 DOM。

### Behavior Changes

默认左／中／右对齐不变。新模式下列表文字区占满剩余宽度，双侧环绕按图片两边的可用区间分别对齐；原子嵌入内容不继承段落末行拉伸。HTML 导入导出保留对齐；Portable Markdown 不承诺保留。英文逐字符分散依赖浏览器 `text-justify` 支持，不模拟 Word 的排版引擎。

## Unreleased — 2026-09-23：填写提示段落转换

**Severity**: patch

**What changed**: BlockTransformer 的快捷键、Markdown 和 slash 块转换保留 `plh` / `plhMode`，只传给首个可编辑结果；纯非文本结果追加可填写段落。锁、区域身份与其他 meta 不继承。

**Why**: 转换填写段落后继续显示模板提示，撤销／重做保持提示与内容一致。

**Affected ai-skills files**: `blockcraft-plugins-block.md`。

**Migration**: 无新增公共 API；宿主若禁止所有提示段落 replace 操作，需在自己的模板域策略中允许区域内正文替换，保留用户锁和 Schema 校验。

## Unreleased — 2026-09-22：授权结构变换

**Severity**: minor（新增可选 API；版本由用户决定）

**What changed**: Document 域新增 `applyDocumentStructurePlan`、`DocumentStructurePlan`、保留子树映射和 `DocConfig.authorizeStructureTransform`。

**Why**: 模板切换需要保留富文本身份，并把新结构和版式作为一个可撤销事务提交。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-data.md`。

### New APIs / Features

目标树先在隔离 CRDT 中准备，再一次提交；映射区域保留 Y.Text、块 ID 和相对锚点。历史回放重新核验权限。

### Deprecations

无。

### Migration Recipe

原有宿主无需修改。需要此能力的宿主增加实时授权回调，加载和确认完毕后传入目标树、空承接容器映射和 root 补丁。不要把快照整体重新导入当作保留身份。详见 `blockcraft-app.md` 和 `blockcraft-data.md`。

### Behavior Changes

仅显式授权的结构操作可处理模板锁；用户锁、只读、输入法组合、未处理修订继续阻止操作。普通 CRUD 和普通历史规则不变。

## Unreleased — 2026-09-22：有序列表默认连续编号

**Severity**: major（默认断组行为变更；不在本次修改包版本号）

**What changed**: 同父容器、同缩进和标题级别的有序列表默认跨非有序块连续编号；编号样式分组与新项样式继承沿用同一边界。

**Why**: 普通段落用于穿插说明，不应使后续列表自动从 1 开始。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-block.md`。

### Breaking Changes

- 未设置正数 `start` 的旧列表，触发编号重算时会跨同层或更深的非有序块续号；`continuePrevious: false` 不表示显式重启。

### Migration Recipe

需要保留旧断组效果时，为后段首项设置 `{start: 1}`；需要连续时省略 `start` 或设为 `0`。
已有正数起始值保持不变，不执行批量数据迁移。`continuePrevious` 字段及菜单写入保持兼容。

### Behavior Changes

- 普通标题不截断；更浅缩进、相关有序标题边界、不同父容器与正数 `start` 仍划分计数。
- 自动修复只写 `order`，新插入项可继承同组 `ms`，不因普通段落写入 `start`。
- 仅修改起始值时沿同组局部重算，跨普通段落传播并止于下一个显式起始值；不再维护跨段专用的第二份计数缓存。

## Unreleased — 2026-09-22：人员卡部门/职务位置

**Severity**: minor

**What changed**: 人员卡复用 `dept` 表达显隐与位置：`off` 关闭、`on` 跟随样式、`below/right/above` 明确位置。

**Why**: 页眉与署名需要紧凑同行排版，身份介绍也可能需要先展示部门职务；单字段避免开关与位置的冗余组合。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`。

### New APIs / Features

- `DEPT_DISPLAY` 新增 `Below` / `Right` / `Above`，`showsDept()` 识别 `on / below / right / above`。
- `viewOf(person, display?, style?)` 支持 dept 字符串与样式，兼容原 boolean 调用（true 保持下方）。
  `PersonCardView.dept` 为可选展示方式，旧 view 的已有描述继续排在下方。

### Deprecations

无。

### Migration Recipe

已有数据无需批量迁移。`dept: 'on'` 按样式取默认：横排及横排拼音为右侧，竖排为下方。
需要固定原下方外观时显式使用 `{dept: 'below'}`；右侧使用 `{dept: 'right'}`，上方使用 `{dept: 'above'}`。
关闭使用 `{dept: 'off'}` 或删除属性。
模板宿主继续写 `draft:dept`，建档转为同名 props；不增加独立位置字段。
宿主原先用 `dept === 'on'` 判断开启的地方需改为 `showsDept(dept)` 或识别自动及三种明确位置。
CSES 配置入口需要搭配包含本能力的 BlockCraft 版本。版本号及发布由维护者决定。

### Behavior Changes

缺省/未知值保持关闭；旧 `on` 在横排样式下从下方变成默认右侧，竖排保持下方。
显式 `below/right/above` 不随样式切换。姓名和拼音始终作为一组，右侧空间不足时部门换到下一行；
切换显示方式不修改字号、缩放或外框几何。部门为空时不留占位，关闭后不另存之前位置。

## Unreleased — 2026-09-22：图片八向抓手与旋转

**Severity**: minor

**What changed**: 图片复用公共八向抓手及旋转抓手，四角等比缩放、四边独立调整宽高，新增可选 `rotation` 属性，保留动态 `wr/ar` 和组合尺寸归一化。

**Why**: 统一图片与艺术字的缩放操作，同时保留容器响应式尺寸与旧图片外观。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`。

### New APIs / Features

- `ShapeResizerComponent.rotatable` 默认 `true`，可关闭旋转按钮。图片仅在浮动布局显示旋转抓手。
- `ImageBlockModel.props.rotation` 与 `ImageBlockCreateInput.rotation` 为可选顺时针角度，缺省 0；旋转抓手支持 Shift 15° 吸附和 Escape 取消。
- `normalizeObjectSize()`、`resolveObjectDimensions()`、`deriveObjectSizeFromPixels()` 新增可选末参数 `allowOverflow = false`；组合内换算启用它，避免宽图旋转后受 100% 上限影响而缩小。
- 可选订阅 `resizeStart`（手柄方向）和 `resizeEnd`（提交前或取消时），用于临时外观清理。
- 图片可选 `props.fit: 'fill'` 表示四边拉伸意图；未设置时仍为 contain。

### Behavior Changes

- 图片原左右等比条替换为八向抓手，四边现在独立调整对应轴；四角保持当前比例。
- 浮动图片北/西向缩放同步回写位置，组合重排与尺寸写入仍在同一个 Undo 事务内。
- 抓手不触发整图移动或双击预览；视频和行内图片的抓手不变。
- 图片工具栏保持原定位；流式（上下型）图片隐藏旋转抓手，八向缩放与已有 `rotation` 属性不变。
- 旋转图片的视觉面保持与模型角度一致；说明文字不旋转。旋转后的八向缩放补偿中心变化，保持对边/对角锚点。
- 组合内图片允许宽度比例大于 100%，以表达未旋转宽度超出旋转后包围盒的情况；普通对象的比例上限保持不变。

### Migration Recipe

无需迁移已有文档。自定义图片抓手样式应从图片内的 `block-resizer` 调整到
`shape-resizer` / `.shape-resizer__handle`。HTML 保存 `data-bc-image-fit="fill"` 和 `data-bc-image-rotation`；
自定义组合模型投影计算比例时需传入 `allowOverflow: true`（普通对象仍使用默认值）；
标准 Markdown 继续降级为内容图片。此条目不调整包版本号。

## Unreleased — 2026-09-22：原生行内人员

**Severity**: minor

**What changed**: 新增 `person` Embed、`PersonInlineExtensionPlugin`、显示格式及创建人实例化 API。

**Why**: 记录人等短信息应能与日期、天气、正文同段排版，避免为姓名放置固定尺寸人员卡片。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-embed.md`、`blockcraft-plugin.md`、`blockcraft-plugins-ref.md`、`blockcraft-plugins-inline.md`。

### New APIs

- `createInlinePersonDelta(person?, format?)`、`readInlinePersonDelta`、`formatInlinePersonDelta`、`createInlinePersonEmbedConverter`。
- `INLINE_PERSON_EMBED_KEY`、`INLINE_PERSON_CLASS`、`INLINE_PERSON_FORMATS`、`INLINE_PERSON_FORMAT_LABELS`、`InlinePersonFormat`、`isInlinePersonFormat`。
- `personEmbedAdapters`、`materializeInlinePersonSnapshots(snapshots, creator)`、`PersonInlineExtensionPlugin`。

### Migration Recipe

```typescript
const intent = createInlinePersonDelta(); // 文档创建人占位，默认仅姓名
// 在建档边界调用；creator 复用 FrozenPersonCardData，缺失时传 null。
const children = materializeInlinePersonSnapshots(template.children, creator);
```

bundled editor、adapter 和 Snapshot Viewer 自动注册；自组装宿主需注册同 key converter / adapter 及格式插件。
原人员卡片、mention 与现有数据不变，无自动转换。CSES 模板面板接入及依赖升级独立进行，本条目不代表发布。

### Behavior Changes

显示格式可选姓名、头像＋姓名、姓名＋部门/职务、头像＋姓名＋部门/职务，字号继承段落；默认蓝色，悬停加同色下划线，显式文字颜色可覆盖。建档后不依赖查看者身份；
已有真值不重写，缺失来源显示不可用。只读及已失效锚点不写入。HTML/BlockCraft Markdown 保真，portable Markdown 输出文字。

## Unreleased — 2026-09-22：补齐缎带及模板装饰形状

**Severity**: minor

**What changed**: `ShapeKind` / `SHAPE_KINDS` / `SHAPE_DEFINITIONS` 新增 8 种形状，目录从 103 扩展至 111 项。

**Why**: 花间来信的平直双端内凹标题缎带无法由原上凸 / 下凸弯带准确表达，同时补充常用模板装饰轮廓。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`。

### New APIs

新增种类：`ribbon-notched`、`ribbon-notched-left`、`ribbon-notched-right`、`bookmark`、`ticket`、`arch`、`flower-6`、`scalloped-seal`。
使用方式：`ShapeBlockSchema.createSnapshot('ribbon-notched', '每日感悟')`；选择器自动显示新种类。

### Migration Recipe

现有数据无需迁移，原 `ribbon` / `ribbon-2` 轮廓不变。需要平直内凹缎带时显式选用 `ribbon-notched`。
宿主须升级至包含这些种类的编辑器后再创建相关模板；旧版本不识别新 ID，不能保证还原。
版本号及发布由维护者决定，此条目不代表已经发布。

### Behavior Changes

新增几何共用既有文字编辑、描边、填充、效果、几何节点编辑及快照渲染路径，不改变原形状默认行为。
HTML 与 BlockCraft Markdown 保留新形状 ID；portable Markdown 仍降级为文字。

## Unreleased — 2026-09-22：Connected Overlay 按实际可视边界切换候选位置

**Severity**: patch

**What changed**: `DocOverlayService` 在平移越界浮层之前，先按 `doc.scrollContainer` 或显式 `clampTo` 与浏览器视口的可用空间选择已有候选位置。Connected Overlay 同时跟随锚点祖先的独立滚动。

**Why**: CDK 仅按浏览器窗口判断上下空间，编辑器视口更小时，顶部放不下的工具栏会被直接推回目标块上。内层填写区滚动也需要重新检查边界。

**Affected ai-skills files**:

- `blockcraft-toolbar.md`

### Behavior Changes

- 上方空间不足且下方可容纳时，使用调用方提供的下方候选；左右候选同样遵守实际边界。
- 保留调用方的候选顺序与偏移，滚回后可恢复首选位置；都放不下时仍沿用尺寸限制和平移兜底。
- `clampTo` 仍优先于文档滚动容器，全屏浮层不会受背景编辑器边界限制；global overlay 行为不变。
- API 签名与数据格式不变，宿主无需迁移。

## Unreleased — 2026-09-22：行内天气模板素材与显示格式

**Severity**: minor

**What changed**: 新增 `weather` Inline Embed、模板实例化 helper 和零配置 `WeatherInlineExtensionPlugin`。模板面板新增天气随文素材，支持四种显示组合。

**Why**: 天气需要与日期一样嵌入段落，并独立配置格式，不能用独立卡片外观代替文本流对象。

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-embed.md`
- `blockcraft-app.md`
- `blockcraft-plugin.md`
- `blockcraft-plugins-inline.md`
- `blockcraft-plugins-ref.md`

### New APIs / Features

`INLINE_WEATHER_EMBED_KEY`、`INLINE_WEATHER_CLASS`、`INLINE_WEATHER_FORMATS`、`InlineWeatherFormat`、
`isInlineWeatherFormat`、`createInlineWeatherDelta`、`readInlineWeatherDelta`、`formatInlineWeatherDelta`、
`createInlineWeatherEmbedConverter`、`weatherEmbedAdapters`、`materializeInlineWeatherSnapshots`、`WeatherInlineExtensionPlugin`。

### Migration Recipe

旧天气卡片无需迁移。bundled 编辑器与只读快照展示自动识别新 Embed；
自组装宿主注册 converter、adapter 和格式插件，模板创建流程调用
`materializeInlineWeatherSnapshots` 并传入现有天气服务（示例见 `blockcraft-app.md`）。

### Behavior Changes

仅新增行内天气，默认使用主题蓝色，允许显式文字色覆盖。格式独立存储，不改变定格天气；模板编辑不查询天气，
创建文档时一次求值并保存。普通服务失败显示不可用；取消不会返回供写入的快照。
既有天气块/行内日期不变。包版本由用户决定，本条为未发布记录。

## Unreleased — 2026-09-21：子栏 mini 抓手与事务内单栏展开

**Severity**: minor

**What changed**: 子栏顶部新增悬停抓手，仅支持当前分栏组内重排，提供半透明整栏预览和插入线；本地 CRUD 减栏后的单栏容器在原事务内自动展开。

**Why**: 子栏需要直接拖动；单栏收尾必须与原操作共享 Undo 项，避免视图回调或延时清理破坏重做和焦点。

**Affected ai-skills files**:

- `blockcraft-block.md`
- `blockcraft-toolbar.md`
- `blockcraft-data.md`

### Behavior Changes

- `columns.removeColumn()` 接受任意有效子栏索引；减到一栏时保留内容并展开为上下布局。
- `DocCRUD.transact()` 在本地外层回调结束前收尾受影响分栏；中途减栏再补栏不会误展开。Undo/Redo、远端同步和初始加载不另行触发清理。
- 同组重排的栏宽跟随子栏 ID；增减栏后的宽度与结构同时记录进历史。只读后代或父级不允许内容类型时保留单栏容器。
- 抓手使用 `.column-drag-handle`，不需要额外注册 Plugin，无快照格式迁移。

## Unreleased — 2026-09-21：分栏改用跟随子栏焦点的悬浮操作条

**Severity**: patch

**What changed**: 分栏结构控件移到跟随子栏焦点的 CDK connected Overlay，提供左右插入和取消分栏，保留栏间拖动线。

**Why**: 避免控件撑大填写区的横向滚动范围、被裁剪或占据正文空间。

**Affected ai-skills files**:

- `blockcraft-toolbar.md`

### Behavior Changes

- 根据模型选区显示当前子栏的操作条，支持左右插入；取消分栏按从左到右的顺序保留内容，可撤销恢复。
- 不再渲染 `.column-divider .add-point` 或末尾添加专用 divider；宿主针对这些内部节点的样式或自动化定位需调整。
- 快照结构、列宽、列数上限、添加列命令与填写区滚动语义不变，无数据迁移。

## Unreleased — 2026-09-21：填写区域限制单页高度

**Severity**: patch

**What changed**: `render-unit` 在分页和打印模式下最多占一页正文高度（含边框、内边距），超出内容由内层滚动承载，保留外层选区和缩放控件；嵌套区域同样受限。

**Why**: 内容区域此前没有单页高度约束，长内容会溢出纸张正文。

**Affected ai-skills files**:

- `blockcraft-block.md`

### Behavior Changes

- 未设置尺寸的区域继续随内容增长或收缩，不把分页上限写成固定高度。
- 手动设置的比例或旧像素尺寸仍保留；分页仅限制显示高度，关闭分页恢复原有尺寸。
- 不修改快照格式、嵌套规则或其他容器的分页策略；宿主无需迁移数据。

## 0.10.5 — 2026-09-21：通用对象拖拽插件归入框架

**Severity**: patch（按本次发布要求；新增通用插件，修复宿主拖拽能力不一致）。

**What changed**: 框架导出零配置 `ObjectDragPlugin`，默认 bundled 装配在对象格式和图片插件之后注册。
对象移动按 placement 能力判断，保留专属交互、只读、锁定、缩放控件与 gap 的边界。
组合成员拖动以普通用户事务提交，位置和派生组合边界一起进入撤销历史。

**Why**: 对象拖拽属于编辑器能力；宿主只在模板页装载临时实现会导致普通文档中的人员等浮动块无法移动。

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-plugin.md`
- `blockcraft-plugins-ref.md`
- `blockcraft-plugins-block.md`

### New APIs / Features

- `ObjectDragPlugin`，运行时插件名 `ObjectDrag`，无构造选项。

### Migration Recipe

```typescript
// before: 宿主维护自己的实现
import {ObjectDragPlugin} from './materials/plugins/object-drag.plugin';
// after: 手动装配仍创建一个实例，顺序在对象格式与图片插件之后
import {ObjectDragPlugin} from '@ccc/blockcraft';
```

使用 `createBundledEditorCapabilities()` 的宿主直接使用返回的插件列表，删除自行追加的拖拽实例。
删除宿主重复实现；客户端需要升级到包含该导出的框架产物后才能使用新 import。

### Behavior Changes

- 默认装配中的人员、日期、天气及自定义 placement 对象可从本体启动浮动移动。
- 正文流排序、组合首击选择和其他专属对象的编辑手势保持原路径。
- 手动装配且不添加此插件的宿主行为不变。

## Unreleased — 2026-09-21：天气块布局与色调

**Severity**: minor（新增可选展示能力，不修改包版本）。

**What changed**: 天气新增六种通用布局，保留经典紧凑默认；新增独立色调、颜色覆盖、
透明背景、随强调色图标和高低温开关。`WeatherToolbarPlugin` 提供天气专属浮动设置，配置入口位于块右上角。

**Why**: 支持不同文档排版和主题，避免把固定装饰风格与天气数据绑定。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-plugin.md`、`blockcraft-block.md`、
`blockcraft-plugins-ref.md`、`blockcraft-plugins-toolbar.md`。

### New APIs / Features

`WEATHER_LAYOUTS`、`WEATHER_STYLES`、`WEATHER_PALETTES`、`WEATHER_DISPLAY_CONFIGS`、
`WeatherPresentationProps`、`WeatherLayout`、`WeatherPalette`、`resolveWeatherLayout`、
`weatherPalettePatch`、`WeatherSettingsComponent`、`WeatherToolbarPlugin`；`WeatherLook` 增加布局和色调投影字段。

### Migration Recipe

旧快照不需要改动；`WeatherBlockSchema.createSnapshot()` 仍创建 160×42 默认块。
宿主物料面板可把旧 `fg/bw/bc` 配置替换成 `WEATHER_DISPLAY_CONFIGS`。
默认 bundled editor 已装配浮动插件；自定义 Doc 可注册 `new WeatherToolbarPlugin()`。
主动启用新款时写入 `{style: 'ledger', ...weatherPalettePatch('blue')}`。

### Behavior Changes

仅主动选用新选项时生效。换布局重置为该档尺寸；颜色/图标/高低温不重置尺寸。
天气配置面板与日期设置一致：本地预览、取消/应用，应用仅写改过的字段并作为一个撤销步骤。
CSES 取色器与下拉子浮层保持当前天气操作目标；关闭或切换块丢弃未应用修改。
保留时间锚、宿主定位/查询、定格数据、选区、模板投影、只读保护和旧外框语义。

## Unreleased — 2026-09-21：日期卡片独立设置入口

**Severity**: minor（新增交互，不修改包版本）。

**What changed**: 可编辑日期卡片在悬停、选中或键盘聚焦时显示右上角齿轮图标按钮，并支持双击卡片打开 CDK 设置浮层。
浮层统一配置样式、显示内容、字体、分层字号、文字/主色、背景色、边框色和线型；无需宿主侧栏或额外插件。

**Why**: 普通文档没有模板设置面板，也需要完整配置日期块。

**Affected ai-skills files**: `blockcraft-block.md`。

### New APIs / Features

配置沿用既有 `style/format/ff/fs*/fg/bg/bc/bw` 字段；浮层内预览，应用时只提交修改字段并形成一个撤销步骤。

### Migration Recipe

无数据迁移或注册变更。普通文档写 props；已有 draft 投影的模板写同名 draft meta，清空覆盖值沿用空字符串语义。

### Behavior Changes

只读/锁定块没有入口；设置期间转只读、删除块或卸载视图会关闭浮层。取消与 Esc 不修改文档。
日期定格值不在设置范围内，既有侧栏继续使用相同字段。

## Unreleased — 2026-09-21：段落装饰与区域边框

**Severity**: major（包含已确认的分割线文字行为移除；发布版本由用户决定，本次不修改版本号）。

**What changed**: 新增 ParagraphDecoration 和 RegionBorders；段落设置提供边缘装饰线，render-unit 支持四边独立边框。编辑器与快照预览共享投影，HTML adapter 保留新增配置。

**Why**: 模板标题需要可编辑文字与延伸线；内容区域需要独立上边框，避免叠加填写区或将文字封装成不可编辑的分割线标签。

**Affected ai-skills files**: blockcraft-block.md、blockcraft-plugins-toolbar.md。

### Breaking Changes

- divider 旧 text、align、color、fontSize、fontWeight、fontStyle、letterSpacing 不再渲染，HTML adapter 不再输出或恢复；不迁移旧数据。纯线条、胶带、花边及尺寸回落保留。
- paragraph 的文本容器从宿主移动到稳定内层 `.bc-paragraph-text.edit-container`。自定义 DOM 代码应使用块的原生编辑容器 API，不依赖宿主直接文本子节点。

### New APIs / Features

- paragraph.props.decoration：before/after/both/above/below，线型、线色、透明度、粗细、间距、独立长度、对齐、上下线范围与窄栏处理。null 关闭。不提供横格背景。
- render-unit.props.borders：四边稀疏 CSS 边框简写；有显式边框时未声明边为 none，覆盖旧 borderColor；null 恢复旧外观。

### Migration Recipe

已有 divider 文字字段允许留存但被忽略。新建可编辑分隔标题时使用：

```typescript
ParagraphBlockSchema.createSnapshot('感悟', {
  decoration: {position: 'after', color: '#D4C2A7', width: 1, gap: 12},
});
```


## Unreleased — 2026-09-21：日期卡片新增五种形式

**Severity**: minor（新增可选样式，不修改包版本）。

**What changed**: `DATE_CARD_STYLES` 追加报头、页边签、对开日期、胶囊、双轨；
`DATE_CARD_FONT_KEYS` / `DateCardTypographyProps` 对应追加五个独立字号字段。

**Why**: 将已选定的 HTML 形式 01–05 落为可编辑、可保存的日期卡片样式。

**Affected ai-skills files**: `blockcraft-block.md`。

### New APIs / Features

新增 style ID `masthead/bookmark/split/pill/rail` 与字号字段
`fsMasthead/fsBookmark/fsSplit/fsPill/fsRail`，支持已有字体、颜色、边框和格式设置。

### Migration Recipe

旧文档无需迁移；默认样式和既有七档尺寸不变。模板宿主直接消费公开目录，
更新 BlockCraft 依赖后会派生新缩略图选项和字号存储字段，不需额外注册物料。

### Behavior Changes

新样式三种格式保留固定轮廓，只切换年份与星期显隐。它们与已有样式沿用相同的
Yjs、draft 投影、撤销重做和缩放路径；不会改变日期来源或定格规则。

## Unreleased — 2026-09-21：日期卡片字体与字号

**Severity**: minor（新增可选能力，不修改包版本）。

**What changed**: 日期卡片支持 `ff` 字体与按七种样式分别保存的字号覆盖；新增
`DateCardTypographyProps`、`DateCardFontKey/Role`、`DATE_CARD_FONT_KEYS`、`dateCardFonts()`、
`storeDateCardFont()` 及 `DateCardRenderComponent.contentScale`。`DateCardLook` 新增字体与字号投影。

**Why**: 模板作者需要修改日期卡片的字体及各文字层级大小，同时保留整卡缩放和原有样式默认值。

**Affected ai-skills files**:
- `blockcraft-block.md`

### New APIs / Features

字体使用公共字体目录；字号覆盖按样式存为稀疏字符串。模板 draft 和正式 props 共用渲染路径。

### Migration Recipe

旧文档无需迁移。宿主读取 `dateCardFonts()`，以 `contentScale` 换算控件显示字号；
通过 `storeDateCardFont()` 构造事务补丁，模板域将相同字段声明到配置目录并写入 draft meta。

### Behavior Changes

无字体/字号覆盖时保留原设计。显式覆盖只改变日期卡片文字；卡片原缩放、格式和颜色路径继续生效。

## Unreleased — 2026-09-21：行内时间显示分隔符

**Severity**: patch（不修改包版本）。

**What changed**: `formatInlineDateValue()` 将内置格式中日期、星期和时间之间的空格显示为 ` · `，英文日期内部空格保持不变。

**Why**: 让行内时间的各部分边界更清晰。

**Affected ai-skills files**: `blockcraft-embed.md`。

### Behavior Changes

正文、格式菜单、只读预览与导出文本统一显示为例如 `2026-08-14 · 15:54`。
冻结时间值、格式标识及 HTML 往返数据不变，无需数据迁移；依赖显示文本的断言需同步调整。

## Unreleased — 2026-09-20：DDD 目录归位与默认装配收敛

**Severity**: patch（架构和源码归属整理，原公开签名与默认行为不变；不修改包版本）。

**What changed**: 宿主基类/注册契约归入 `framework/host`，Token 和 Overlay 归入
`framework/angular`，文档视图归入 `framework/doc/view`，对象操作与拖放归入
`framework/modules/object` / `drag-drop`。打印导出从分页核心迁入 `tools/export`。
旧服务、导出、YNE 路径保留同一实现的转导出。Doc / Clipboard / Builder 的默认装配归属
`editor`，核心使用显式运行时依赖，第四阶段过渡性的 legacy-defaults 桥已移除。
图片数据规则与 DOM converter 分离；领域实现和通用 codec 禁止经兼容 barrel 回流产品层。
仓库桌面应用迁入 `apps/desktop`。

**Why**: 让目录体现领域职责、平台接入和产品组合的所有权，并以源码检查约束依赖方向。
保留旧构造器、Token 身份、宿主自定义服务的 YNE 缺省能力、Embed 覆盖规则和事件注册次数。
此次入口审计不新增 adapters/viewer/export npm 子入口：注册快照、内置 registry、Doc/分页插件
依赖仍是当前契约的一部分，不能通过扩大 flavour 或复制默认类来隐藏。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-adapter.md`、
`blockcraft-inline.md`、`blockcraft-embed.md`、`blockcraft-toolbar.md`。

### Migration Recipe

外部 npm 调用方无需修改；继续从 `@ccc/blockcraft` 导入 `BlockCraftDoc`、`ClipboardManager`、
服务类、Token、转换/展示/导出 API，或使用已有轻量子入口。`DocumentRuntime` 是内部装配接口，
不属于新的 npm 入口，也不是 DocConfig 的配置项。没有新增 deprecated API。

仓库内贡献者应从领域实现路径导入，旧 services 等目录只维护兼容转导出；应用命令更新为
`pnpm dev:desktop` / `pnpm build:desktop` / `pnpm test:desktop`，原生开发为
`pnpm --dir apps/desktop tauri:dev`。

### Behavior Changes

无预期用户行为变化。Yjs 数据、快照格式、Schema/注册表约束、剪贴板优先级、资源回传、
Undo/Redo、打印后端和桌面文件关联均保持原语义。六个 DI Token 的描述和泛型保持不变；
链接/天气 Token 保留 type-only 的具体类兼容引用，因此不宣称整个 framework 已可独立发布。

## Unreleased — 2026-09-20：剪贴板来源适配第四阶段

**Severity**: minor（新增可选扩展契约；不修改包版本，不新增 npm 子入口）。

**What changed**: 有道云 JSON / HTML 转换与资源处理迁入 `adapters/sources/yne/`，原源码路径保留
同一实现的转导出。ClipboardManager 改为调用来源接口；默认编辑器显式组合来源列表，
旧宿主缺省行为由一个兼容装配入口保留。通用 HTML/Markdown codec 不引用来源集成。

**Why**: 将特定应用格式、剪贴板编排和默认组合分开，同时保持已有自定义 DocAdapterService
的隐式 YNE 支持。兼容桥仍有物理反向依赖，本轮不宣称整个 framework 已彻底解耦。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-adapter.md`。

### New APIs / Features

- 主入口新增 `ClipboardSourceAdapter`、`ClipboardSourceData` 类型和只读
  `BUNDLED_CLIPBOARD_SOURCE_ADAPTERS` 默认组合。
- `DocAdapterService.clipboardSourceAdapters` 为可选列表；缺省使用原默认来源，显式列表完整替代默认值。
- 来源解析同步；`prepareSnapshot` 在克隆/改写 ID 前清理临时数据，可返回下一 tick 的资源收尾闭包。
  接口涉及文档生命周期与注册快照，不属于纯 `framework/ports`。无新增 deprecation。

### Migration Recipe

旧服务、provider、剪贴板调用无需迁移。在现有服务子类中按需增加：

```typescript
import {BUNDLED_CLIPBOARD_SOURCE_ADAPTERS} from '@ccc/blockcraft';
// 使用自己的 mySource 优先解析，继续保留默认来源：
// override clipboardSourceAdapters = [mySource, ...BUNDLED_CLIPBOARD_SOURCE_ADAPTERS];
// 显式关闭来源识别（普通 HTML / 纯文本仍保留）：
// override clipboardSourceAdapters = [];
```

### Behavior Changes

现有默认行为不变：内部快照、YNE JSON、HTML marker、YNE HTML、普通 HTML/文本优先级，
文本/gap 插入、格式选择和异步 HTML 的协作选区重定位保留。附件标记在插入前剥离，使用最终 ID
异步重传；目标删除、CORS/鉴权失败、非 http(s) 上传结果继续按原规则处理。无需文档数据迁移。

## Unreleased — 2026-09-20：宿主能力端口与 Angular 接入第三阶段

**Severity**: minor（新增聚合类型入口；不修改包版本）。

**What changed**: 新增 `@ccc/blockcraft/framework/ports`，聚合文件、消息、链接预览、
天气的宿主契约。四个原 DI Token 归入 `framework/angular`；链接预览与天气默认实现
归入 `editor/services`。原服务模块继续转导出同一 Token / 类，文件与消息基类保留。
HTML/Markdown Adapter 及其上下文改为仅类型依赖结构等价的 `DocFilePort`。

**Why**: 分开编辑器对宿主的能力需求、Angular 注入与默认实现，独立消费契约时
不加载完整编辑器；按宿主边界提供一个聚合入口，避免按服务细分 npm 子路径。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-adapter.md`。

### New APIs / Features

`DocFilePort`、`DocMessagePort`、`DocLinkPreviewPort`、`DocWeatherPort` 从 ports 及主入口导出。
既有 `DocAttachmentInfo`、`UploadProgressCallback`、`LinkPreviewData`、`DocWeatherTone`、
`DocWeatherData`、`DocWeatherQuery` 也可从 ports 独立导入。无新增 deprecation。
Port 只有类型；文件与取消契约仍需要 `File` / `FileList` / `AbortSignal` 浏览器类型库。

### Migration Recipe

```typescript
// 原有继承和 Angular provider 继续使用，无需迁移。
import {DocFileService, DOC_FILE_SERVICE_TOKEN} from '@ccc/blockcraft';
// 仅描述宿主文件能力时，可独立引用契约。
import type {DocFilePort} from '@ccc/blockcraft/framework/ports';
function useHostFiles(files: DocFilePort) {
  return files.inputFiles('image/*', false);
}
```

仅实现 Port 不会继承基类的默认方法；原 `extends DocFileService` 继续获得下载与文件选择实现。
Token 保留原泛型，包括链接服务类的 private/protected 类型边界，不强制改写现有注入结果类型。

### Behavior Changes

无行为或数据格式变化：原方法、默认实现、Token 身份及描述、provider 方式均保留。
文件内部映射 URL 与浏览器预览 URL 的区别、清理方式、链接 endpoint / abort / 错误处理、
天气未配置错误保持不变。无需迁移文档数据。

## Unreleased — 2026-09-20：通用快照与注册表边界第二阶段

**Severity**: minor（新增类型 API；不修改包版本或新增 npm 子入口）。

**What changed**: 现有 `framework/model` 入口新增 `BlockDescriptor<P, M, F>` 与
`BlockSnapshot<P, M, F>`，并接收基础元数据契约。通用快照不依赖组件注册表；
编辑器 `BaseBlockDesc` 复用通用描述字段，`IBlockSnapshot` 保留注册表、递归和接口增强关系。

**Why**: 将数据交换契约与编辑器组件注册约束分开，独立消费模型时不加载 Angular 或编辑器声明，
同时保持现有 Schema、文档编辑、转换和展示 API 的类型约束。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-block.md`、`blockcraft-data.md`。

### New APIs / Features

`BlockDescriptor`、`BlockSnapshot` 通过模型聚合入口和原主入口导出。
`IBaseMetadata`、`IMetadata`、`BlockPlaceholderMode` 在模型入口独立可用，旧路径继续转导出。
`F` 缺省为 `string`，指定 flavour 集合时约束整个子树；父节点的 `P` / `M` 不传播给子块。
无新增 deprecation。

### Migration Recipe

```typescript
// 编辑器创建/编辑流程：原契约继续使用
import type {IBlockSnapshot} from '@ccc/blockcraft';
// 独立数据交换：无需全局注册表，不自动获得编辑器 Schema 资格
import type {BlockSnapshot} from '@ccc/blockcraft/framework/model';
type PortableTree = BlockSnapshot;
type KnownTree = BlockSnapshot<{}, {}, 'root' | 'paragraph'>;
```

### Behavior Changes

无运行时或存储格式变化。编辑器 flavour、children、props/meta 泛型、空 void children、
editable Delta 及 BaseBlockDesc 类型增强语义保持兼容；通用快照不是运行时校验器。
Schema 注册、Yjs 事务、doc.exportSnapshot 和写入路径不变，无文档数据迁移。

## Unreleased — 2026-09-20：共享内容模型与 DDD 边界第一阶段

**Severity**: minor（新增兼容聚合入口；不修改包版本）。

**What changed**: 将基础 Block 属性、Inline/Delta 契约和持久化排版标识归入
`framework/model/`，提供一个 `@ccc/blockcraft/framework/model` 聚合入口。
原主入口、旧类型路径及 `block-base` / typography 子入口继续转导出同一份契约和运行时符号。
`global/utils` 改为仅类型依赖共享模型，移除对排版实现层的声明引用及此前的包根入口绕行文件。

**Why**: 以共享内容模型作为编辑、转换与展示的稳定契约，明确依赖方向，
不按文件数量扩张 npm 入口。字体 ID 与格式键属于数据契约，字体目录、算法和 DOM 应用属于排版能力。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-app.md`、`blockcraft-data.md`、`blockcraft-inline.md`。

### New APIs / Features

新增聚合入口 `@ccc/blockcraft/framework/model`，包含 `BlockNodeType`、`InlineNodeType`、
`INLINE_TYPOGRAPHY_ATTRS`、基础块属性、Delta/行内类型与字体 ID 类型。
无第三方运行时依赖，可在无 DOM 类型库和编辑器全局声明的 Node 环境中使用。
无新增 deprecation。

### Migration Recipe

```typescript
// before（继续兼容）
import {BlockNodeType, type DeltaInsert} from '@ccc/blockcraft';
// after（独立使用基础内容契约）
import {BlockNodeType, type DeltaInsert} from '@ccc/blockcraft/framework/model';
```

### Behavior Changes

字段、枚举值、格式键、字体 ID、类型索引约束与 `null` 清除语义不变；无数据迁移。
`IBlockSnapshot` / `BaseBlockDesc` 仍依赖原块注册表，未搬入新入口，也未放宽其类型约束。
DocCRUD / DocChain、Yjs 事务、选区与撤回路径不变。整包 peerDependencies 不变。

## Unreleased — 2026-09-20：轻量领域能力与基础块类型入口

**Severity**: minor（新增兼容入口；发布版本由维护者决定，不修改包版本）。

**What changed**: 新增 typography、object-format、pagination/engine 和 block-base
四个独立构建入口，保留源码目录层级，统一以能力目录中的 `index.ts` 作为构建入口。
排版计算与 DOM 应用代码在能力目录内分开，对象格式的 helper 归入同一能力目录。
`BlockNodeType` 与 `IBlockProps` 提取到纯基础
类型模块，原 `block.type.ts` 和主入口继续转导出；编辑器内部调用统一引用子入口。

**Why**: 独立使用排版、对象格式转换或分页算法时，无需加载 Angular/Yjs、编辑器运行时，
也无需引入编辑器快照声明或 `BlockCraft` 全局类型命名空间。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-app.md`。

### New APIs / Features

新增 `@ccc/blockcraft/framework/block-std/typography`、
`@ccc/blockcraft/framework/block-std/block/object-format`、
`@ccc/blockcraft/framework/modules/pagination/engine`、
`@ccc/blockcraft/framework/block-std/types/block-base`。
分页引擎同时提供同一份 `BlockNodeType`，便于构造策略输入。

### Migration Recipe

```typescript
// before（继续兼容）
import {normalizeInlineFontScale, storeObjectPaint, paginate, BlockNodeType} from '@ccc/blockcraft';
// after（按需导入）
import {normalizeInlineFontScale} from '@ccc/blockcraft/framework/block-std/typography';
import {storeObjectPaint} from '@ccc/blockcraft/framework/block-std/block/object-format';
import {paginate, BlockNodeType} from '@ccc/blockcraft/framework/modules/pagination/engine';
import type {IBlockProps} from '@ccc/blockcraft/framework/block-std/types/block-base';
```

### Behavior Changes

既有字段、计算规则、格式存储、分页规则和枚举值不变，无文档数据迁移。
排版中的 DOM 应用函数仍需 HTMLElement；分页入口只负责计算，不包含视图和打印流程。
`global/utils` 仅在类型层引用共享内容模型（见上方 DDD 第一阶段条目）；整包 peerDependencies 保持不变。

## Unreleased — 2026-09-20：补齐 global 独立入口

**Severity**: minor（新增兼容子入口；发布版本由维护者决定，不修改包版本）。

**What changed**: 新增 `@ccc/blockcraft/global/env`、`logger`、`exceptions`、
`decorators`、`types`、`resource-placeholder` 子入口，与既有 `global/utils`
遵循同一目录命名；另提供 `@ccc/blockcraft/global` 聚合全部七个子入口。
编辑器主入口继续转导出 global；资源控制器调用方统一引用资源子入口。

**Why**: 平台检测、日志、异常处理和资源占位等独立用途无需引入编辑器及 Angular/Yjs。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-app.md`。

### New APIs / Features

六个独立构建入口均无第三方运行时依赖。`global/types` 仅包含原有类型。
资源子入口提供 `ResourcePlaceholderController`、`destroyResourcePlaceholder`，
这两个符号也通过 global 聚合入口和编辑器主入口导出。

### Migration Recipe

```typescript
// before（继续兼容）
import {IS_MAC, BlockCraftError} from '@ccc/blockcraft';
// after（按需导入）
import {IS_MAC} from '@ccc/blockcraft/global/env';
import {BlockCraftError} from '@ccc/blockcraft/global/exceptions';
// 多类能力也可从轻量聚合入口导入
import {IS_MAC, BlockCraftError} from '@ccc/blockcraft/global';
```

### Behavior Changes

平台检测、错误码、异常行为、日志和资源状态机规则不变。异常类与资源适配器保持
跨入口身份一致；资源控制器及 iframe 适配器的内部缓存不重复创建。
DOM/计时工具保持原宿主 API 要求；资源占位样式、主题变量和 iconfont 仍由宿主加载。
整包 peerDependencies 不变，无文档数据迁移。

## Unreleased — 2026-09-20：轻量公共工具入口

**Severity**: minor（新增兼容入口；实际发布版本由维护者决定，本条不修改包版本）。

**What changed**: 将 `global/utils` 的全部导出统一提供为独立构建入口
`@ccc/blockcraft/global/utils`；主入口转导出该入口，保持同一份运行时实现。

**Why**: 宿主只使用通用工具时，不必加载完整编辑器模块及其依赖。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-app.md`。

### New APIs / Features

新增 `@ccc/blockcraft/global/utils` 子路径，包含文件/MIME、函数控制、Delta、URL、fetch、
DOM、颜色、文本、比较、对象、图片尺寸工具及其既有导出类型。独立入口无第三方运行时依赖。

### Migration Recipe

```typescript
// before（继续兼容）
import { extMimeMap } from '@ccc/blockcraft';
// after（只加载公共工具）
import { extMimeMap, debounce, sliceDelta } from '@ccc/blockcraft/global/utils';
```

### Behavior Changes

工具签名、映射数据和处理规则不变。两个入口共享 Map 实例；导入无需 DOM，
浏览器工具仍需原宿主 API。Delta 类型使用纯类型叶子，文本分行不再反向加载 Inline
常量模块。类型索引约束保持不变。整包 peerDependencies 不变。

## Unreleased — 2026-09-20：本地视频可选封面

**What changed**: 视频 Schema 保留创建参数 `poster`，组件直接显示持久化封面。
本地文件上传时异步提取一张限尺寸 JPEG，并复用 `DocFileService.uploadImg()` 保存，
成功后无新增撤回步骤地回填 `poster`。同一宿主/File 的上传与提帧只执行一次。

**Behavior Changes**: 视频上传不等待封面；已有封面不重新生成，封面失败不影响视频。
只读、协同端无本地 File、远端链接和历史文档不自动提帧。异步回填不覆盖替换后的
视频或用户已修改的封面，不写入已删除的块。无需宿主 API 或历史数据迁移。

**Affected ai-skills files**: `blockcraft-app.md`。未发布，包版本由维护者决定。

## Unreleased — 2026-09-20：分页导出的视频空封面与错误归属

**Severity**: patch；版本由维护者决定，本条不修改包版本。

**What changed**: `preparePrintResources()` 从原始属性判断视频封面；无封面或封面失败时
保留等尺寸视频占位，不额外加载视频或提帧。封面转成图片后仍保留视频错误归属。

**Why**: 空 `poster=""` 的 URL getter 会返回导出页面地址，旧代码把 HTML 页面当图片加载，
导致可播放视频的导出误报“图片资源加载失败”。

**Affected ai-skills files**: `blockcraft-app.md`。

### Behavior Changes

视频封面成为可选资源：缺失、加载/解码失败或超时在 strict / best-effort 下均不阻塞导出，
输出视频占位与 warning；显式取消仍中止。普通图片、字体、音频、附件行为不变。
调用方无需修改 API、快照或持久化数据。

## 0.9.7 — 2026-09-18：人员块排版与整体缩放

**Severity**: patch（兼容旧数据，按本次小版本发布决策纳入 0.9.7）。

**What changed**: 人员块采用八向手柄：边调整排版空间，角等比缩放外框与全部内容。
新增 `sc` 和三种样式的紧凑字号 shorthand（`fsr/fsp/fsc`）；姓名、拼音、部门分行并允许换行。
调试台提供真实块示例及独立字号、宽高、倍率控件。

**Why**: 原先宽度和字号一起变化，拉宽也无法显示更多文字；同时保留一手拖角整体缩放的便捷操作。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`。

### New APIs / Features

- `PersonCardTypographyProps`、`PersonCardFontRole`、`PersonCardFontKey`、`personCardFonts()`、
  `personCardContentScale()`、`storePersonCardFont()`、`calculatePersonCardResize()`、`isPersonCardCorner()`；
  `PersonCardRenderComponent.contentScale`。
- `ShapeResizerComponent.scaleVariable`：可选无单位内容倍率 CSS 变量；缺省关闭，原调用方行为不变。

### Migration Recipe

无需批量迁移旧文档。新建请走 `PersonCardBlockSchema.createSnapshot()`（包含 `sc:1`）。
旧快照缺少 `sc` 时保留按宽度推导字号的兼容路径，首次交互再将倍率写入。
宿主若自带字号控件，应显示“设计字号 × 当前倍率”，写回时除以倍率；恢复默认只删除当前
样式的字号覆盖字段。不要把新卡片的 `sc:1` 当作冗余默认值删除。

```ts
// before：改变 width 同时改变字号
block.updateProps({width: 360});
// after：先固定旧文档的倍率，再独立改变排版空间
block.doc.crud.transact(() => block.doc.placement.updateObjectGeometry(block.id, {
  width: 360, sc: Math.round(block.contentScale * 100) / 100,
}));
```

### Behavior Changes

- 人员块长文本换行，部门移至独立行；固定外框保持用户设定，不显示溢出提示。
- 宽高取整、倍率和设计字号最多两位小数；字号 shorthand 裁剪默认值。
- 切样式保留总体倍率与各样式字号覆盖，重设该样式默认外框；角缩放同步头像和间距。
- 天气/日期卡以及未启用 `scaleVariable` 的形状/文本框/艺术字保持原有缩放策略。

## 0.9.6 — 2026-09-18：发布依赖清理

**Severity**: patch

**What changed**: 移除 editor 未使用的 `hast`、`rehype`、`y-websocket`、`@angular/animations` peer；显式声明公开类型所需的 `@types/hast`、`@types/mdast`，以及运行时直接引用的 `collapse-white-space`、`lib0`。构建新增发布产物依赖检查。

**Why**: 减少宿主安装的无用依赖，避免公开类型和运行时依赖仅在 monorepo 中偶然可解析。

**Affected ai-skills files**: `blockcraft-app.md`。

### Migration Recipe

仅为 editor 安装的 `hast`、`mdast`、`rehype` 可以删除。宿主若直接使用
`y-websocket` 或调用 `provideAnimations()`，须在自己的 `package.json` 中保留相应依赖。
不要删除仍被宿主自身引用的包。公开编辑器 API、文档数据格式和编辑行为不变。

## 0.9.0 — 2026-09-16：紧凑对象属性与自定义几何

**Severity**: major（包含破坏性存储契约变更，按用户指定的 0.x 版本 0.9.0 发布）

**What changed**: 对象外观按独立小组存储，省略默认及未启用配置；坐标、渐变、图片填充和自定义几何统一采用紧凑字符串。形状块及包含形状的混合选区工具栏不再显示切换形状的 tab，文本框保留该入口。

**Why**: 减少快照与协同数据的冗余，统一编辑器、适配器及快照阅读器的读写规则。

**Affected ai-skills files**: blockcraft.md、blockcraft-block.md、blockcraft-data.md、blockcraft-adapter.md、blockcraft-plugins-toolbar.md。

**升级约定**: 不兼容下列旧存储格式，也不提供自动迁移；宿主应使用框架的序列化与格式操作 API。

### 自定义形状紧凑路径

**What changed**: `customGeometry` 从节点 JSON 字符串改为有界的版本化路径字符串。
运行时 `CustomShapeGeometry` 接口保持不变，现有 serializer/normalizer 统一处理。

**Why**: 去除节点字段名冗余，避免无变化手势生成完整路径和 Undo。

**Affected ai-skills files**: blockcraft.md、blockcraft-block.md、blockcraft-data.md、blockcraft-adapter.md、blockcraft-plugins-toolbar.md。

#### Breaking Changes

旧 JSON 字符串不再解析，不提供自动迁移。不要直接 `JSON.stringify/parse` 几何属性。

#### New APIs / Features

无新增公共 API；继续使用 `serializeCustomShapeGeometry()` / `normalizeCustomShapeGeometry()`。

#### Migration Recipe

```typescript
// before
const customGeometry = JSON.stringify(geometry)
// after
const customGeometry = serializeCustomShapeGeometry(geometry)
// v1|1000 1000|nonzero|s:M0 500L1000 500
const runtime = normalizeCustomShapeGeometry(customGeometry)
```

#### Behavior Changes

保留三位坐标精度、坐标范围、多路径、填充规则和圆弧。点击无位移、拖回起点、
重复提交不写入。提交或生成快照时省略预设等价的几何；恢复预设走 CRUD 删除属性，
保持原有协同原子值及 Undo/Redo 语义。

### 通用坐标和填充字符串

**What changed**: `IBlockProps.position` 改为 `"x y"`；所有对象渐变和图片填充改为
CSS 字符串。容器 `bgi` 也改用图片 CSS shorthand，移除 `bgs/bgx/bgy`。

**Why**: 统一 root、容器和对象的通用存储规则，去除浮点尾数和可合并的冗余属性。

**Affected ai-skills files**: blockcraft.md、blockcraft-block.md、blockcraft-data.md、blockcraft-adapter.md、blockcraft-plugins-toolbar.md。

#### Breaking Changes

- 旧坐标对象、渐变/图片 fill records、容器裸 URL 和分散图片参数不兼容，不自动迁移。
- `StoredObjectPaint` 只含字符串，删除 `StoredComplexObjectPaint`。
- `storeObjectPaint()` 只编码 paint token；渐变/图片整体透明度由
  `fillOpacity/textFillOpacity` 保存。构造完整 props 必须使用 section/snapshot helper。
- 通用容器整体透明度仍为 `bgo`，缺省 1；root 原有 `background` CSS shorthand 保持。

#### New APIs / Features

- `storeBlockPosition({x, y})`、`parseBlockPosition(value)`；现有 `resolveBlockPosition()`
  读取字符串后返回数值坐标。
- 渐变保留 2–4 色标、颜色函数及各自 alpha；图片保留 source、位置、fit 与整体 alpha。

#### Migration Recipe

```typescript
// before: {position: {x: 123.45678, y: 78.9}}
const props = {position: storeBlockPosition({x: 123.45678, y: 78.9})} // "123.46 78.9"
const fillProps = storeObjectFormatSection('shapeFill', paint)
// {fill: 'linear-gradient(135deg, #fff 0%, #000 100%)', fillOpacity: 0.5}
// {fill: 'url("paper.png") 50% 50% / cover no-repeat', fillOpacity: 0.5}
const surface = {bgi: 'url("paper.png") 50% 50% / cover no-repeat'}
```

#### Behavior Changes

定位在提交时保留最多两位小数，拖动预览仍使用完整计算精度。组合、对齐、复制、缩放、
适配器、虚拟化与 Snapshot Viewer 共用读取规则。默认透明度不保存；禁用图片后无孤立参数。
样式解码不查询 DOM、不在滚动路径写入 Yjs。根快照默认无外观覆盖。

### 对象格式改为独立紧凑小组

**What changed**: Shape/TextBox/WordArt 的外观和文字属性改用独立小组，简单小组采用字符串；
关闭项清除参数，默认组省略。默认对象轮廓和 WordArt 文字轮廓宽度统一为 1px。

**Why**: 避免未开启功能持久化整套参数，并缩小协同编辑时的覆盖范围。

**Affected ai-skills files**: blockcraft.md、blockcraft-block.md、blockcraft-plugins-toolbar.md。

#### Breaking Changes

- 不再保存/读取旧 `effects/textFrame/textStyle` 大对象；不提供旧数据迁移。
- 简单 `fill`、`outline` 使用字符串；`storeObjectLine/Effects/TextFrame/TextStyle` 返回 props 片段。
- HTML 使用对应独立 `data-bc-object-*` 属性；旧大对象 HTML 不兼容。
- 三类对象的 Schema `metadata.version` 及 Agent capability `schemaVersion` 更新为 2，原子属性列表同步，writableProps 权限不扩大。

#### New APIs

- `storeBlockObjectFormat(format, capability)`：按所属 Schema 默认值裁剪最终快照。
- `OBJECT_FORMAT_SECTION_KEYS`、`storeObjectFormatSection()`：结构化操作与持久化小组映射。

#### Migration Recipe

```typescript
// before: props.textStyle = storeObjectTextStyle(style)
// after: create a canonical snapshot from structured runtime values
const props = storeBlockObjectFormat({...capability.defaults, textStyle: style}, capability)
// Runtime operations stay structured:
doc.objectFormat.updateSelection(ids, {textStyle: style})
```

#### Behavior Changes

未启用效果不记忆已关闭参数；重新开启使用默认参数。缺省继承 Schema，明确关闭默认效果用
`none`；重置用 `null` 删除该操作的小组。默认轮廓宽度为 1px，显式预设和用户宽度仍保留，
允许范围不变。几何、定位、公共块背景和段落/表格结构不在本次改动范围内。

## 0.8.5 — 2026-09-16：填写区改用抓手聚焦按钮

**Severity**: patch（按指定版本 0.8.5 发布）

**What changed**: 移除 render-unit 浮动工具栏中的宽高输入及对应尺寸订阅，保留原有颜色入口；复用文本框的顶部抓手样式，新增整块选中按钮以唤起八向手柄。

**Why**: 填写区通过整块选中的八向手柄调整尺寸，不在浮层中提供数字输入。

**Affected ai-skills files**: blockcraft-block.md、blockcraft-plugins-toolbar.md。

**Behavior Changes**: 悬停、内部聚焦及触屏环境显示顶部抓手按钮，支持主指针和键盘激活；整块选中或只读时隐藏。不进入打印/快照。`setSize()`、`wr/ar`、尺寸拖拽和序列化不变。无需数据迁移。

## 0.8.4 — 2026-09-16：Render-unit 响应式尺寸

**Severity**: patch（按指定版本 0.8.4 发布，新增向后兼容的尺寸能力）

**What changed**: render-unit 原生提供 wr/ar、布局像素 setSize、八向手柄、宽高输入及 HTML/Markdown 尺寸保留，虚拟估高与显示尺寸一致。

**Why**: 宿主填写区需要复用流式图片的尺寸口径，不能在业务仓维护替代容器和另一套缩放计算。

**Affected ai-skills files**: blockcraft-block.md、blockcraft-plugins-toolbar.md。

### New APIs / Features

- `RenderUnitBlockProps` 支持 `BlockObjectSizeProps`，`resolveRenderUnitDimensions()` 保留未设尺寸时的自然布局。
- `RenderUnitBlockComponent.setSize(width, height)` 与 `objectDimensions`。

### Behavior Changes

旧容器不自动迁移尺寸，背景和边框仍默认透明。整块选中可缩放，显式尺寸内的溢出内容可滚动；只读容器不显示手柄。宿主可用 `backColor: '#ffffff'` 设置业务默认白底。

### Migration Recipe

宿主继续注册原有 `RenderUnitBlockSchema` 与 `CalloutToolbarPlugin`，无需替换组件。直接创建比例尺寸可传 `createSnapshot({}, {wr: 50, ar: 2})`；现有块用 `setSize(400, 200)` 换算后通过 Yjs 保存。

## Unreleased — 2026-09-16 — 组合成员删除与几何恢复

**Severity**: patch（内部修复，无外部适配要求；版本号未修改）

**What changed**: 组合成员删除与组合尺寸、原点和剩余成员几何重算进入同一 Yjs 事务；一次 Undo/Redo 同时恢复成员和布局。

**Why**: 原异步重算不进入删除历史，撤销后会混用旧成员数据与删除后的组合坐标和图片比例基准。

**Affected ai-skills files**:

- `blockcraft-block.md`

**内部实现**: `reflowAfterMemberDeletion()` 仅作为 DocCRUD 到组合几何协调器的内部桥接；普通容器、组合外对象及空组合语义不变，宿主无需调用或迁移数据。

## Unreleased — 2026-09-16 — 组合外框不再占用内容区

**Severity**: major（已有组合尺寸字段的行为语义调整；版本号未修改）

**What changed**: 组合 `width/height` 直接表示内容区尺寸。`BLOCK_OBJECT_GROUP_PADDING` 和 `--bc-object-group-padding` 调整为 4px 的外侧选中框/拖动区域偏移，不再参与内容区、比例尺寸、组合坐标或分页高度计算。编辑器和快照阅读器统一取消组合内边距。

**Why**: 组合是对象的几何集合，交互外框不应挤占内部对象的可用宽高。

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-theme.md`

### Breaking Changes / Behavior Changes

- 创建和重算组合直接取对象视觉边界并集；取消组合直接叠加组合与成员坐标，不再加减 8px。
- 比例尺寸以完整组合宽度为基准；流式组合成员的分页上限不再扣除 16px。
- 按本次明确决策，旧组合直接使用新语义，接受其显示尺寸/位置变化；不增加布局版本字段，不自动转换旧数据。

### Migration Recipe

外部调用方若曾使用 `group.width - 16` 计算内容宽度，应改为 `group.width`；组合坐标即内容原点。需要保留历史视觉效果的宿主应在自身历史数据导入层另行处理旧数据，不应继续依赖外框参与内容布局。

## Unreleased — 2026-09-16 — 按形状几何计算文字区域

**Severity**: patch

**What changed**: 文本框、普通形状及行内形状统一按“形状文字矩形 + 用户四边内边距”计算内容区域。矩形取消目录默认内缩，圆角和可调形状的文字矩形随几何参数变化；阅读器补齐普通形状的文字定位与裁剪样式。

**Why**: 固定的目录边距导致用户将内边距设为 0 后仍出现大块空白，同一形状在不同渲染入口的边界也不一致。文字区域采用 Word/DrawingML 的分层语义，并适配当前轮廓。

**Affected ai-skills files**:

- `blockcraft-block.md`

### Behavior Changes

- 矩形、圆角/剪角矩形、椭圆、三角形、平行四边形、梯形、单向/双向箭头及矩形/圆角气泡使用几何派生的文字矩形；其他目录形状、自定义路径及 artwork 继续使用原有文字矩形定义。
- `textFrame.margins` 仍以 px 存储，0 只移除用户追加的内边距。原文档的可用文字区域可能增减并产生重新换行；外轮廓、尺寸、默认圆角和文档数据格式不变，无需数据迁移。
- 本次未修改包版本号；不宣称与 Word 的全部预设形状及缩放结果逐像素一致。

## Unreleased — 2026-09-16 — 分割线默认通栏细实线

**Severity**: patch

**What changed**: 分割线未配置长度、粗细且没有旧版 `size` 时，默认从 `long` / `regular` 改为 `full` / `thin`；线型继续默认 `solid`。编辑器、快照阅读器和设置面板使用一致的默认值。

**Why**: 默认插入效果应为普通实线、通栏、细线。

**Affected ai-skills files**:

- `blockcraft-plugins-toolbar.md`

### Behavior Changes

旧快照中缺省的外观也采用新默认值，不进行数据迁移。显式属性和已有旧版 `size` 映射不变；如需维持过去的缺省外观，可显式设置 `{length: 'long', thickness: 'regular'}`。版本号未调整。

## Unreleased — 2026-09-15 — 对象工具栏选中样式统一对账

**Severity**: patch

**What changed**: 对象工具栏不再直接增删通用 `.selected`，改由 `SelectionSelectedManager` 对账临时保留的选区投影。新增内部 `SelectionManager.retainPresentation()` 交接方法，返回关闭时调用的释放函数，不作为宿主扩展 API。

**Why**: 工具栏的异步补色可在折叠选区或进入文本后留下管理器未记录的选中类。

**Affected ai-skills files**:

- `blockcraft-selection.md`
- `blockcraft.md`

### Behavior Changes

操作工具栏导致的原生选区清空仍保留对象样式；新的非空模型选区立即使暂存失效。取消工具栏关闭后的微任务补色。模型选区、数据格式、快捷键和宿主调用方式不变，无需迁移。版本号未调整。

## v0.7.10 — 2026-09-15 — 取消表格和填写区块的 root 限制

**Severity**: patch

**What changed**: 移除 `TableBlockSchema` 和 `RenderUnitBlockSchema` 的 `rootOnly` 声明，恢复填写区块插入命令的原有回退逻辑；保留分页符的 root 直属子级限制。

**Why**: 撤回 0.7.9 中对表格和填写区块扩大施加的限制。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`。

### Behavior Changes

- 表格和填写区块按原有父级 Schema 和实例约束插入、移动；内容区域内可插入表格。
- 表格单元格禁止嵌套表格等既有规则保持不变；无需迁移数据。

**Version**: `0.7.10`。

## v0.7.9 — 2026-09-15 — 分页符、表格和填写区块仅限 root 直属子级

**Severity**: minor

**What changed**: Schema 新增可选 `metadata.rootOnly`；分页符、表格和填写区块（`render-unit`）启用该限制，插入、转换、移动与嵌套快照写入统一拒绝非 root 父级。固定工具栏和模板物料面板不再从嵌套位置向上回退插入这些块。

**Why**: 分页符、表格和填写区块统一归属文档顶层，避免在表格、分栏或内容区域中重复嵌套。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`。

### New APIs / Features

- `IBlockSchemaOptions.metadata.rootOnly?: boolean`：子块可声明只允许 root 直属父级。缺省不改变其他块行为。

### Behavior Changes

- 分页符、表格和填写区块不能插入或移入嵌套容器；包含这些非法嵌套块的待插入子树被拒绝，沿用现有 CRUD 过滤/错误处理。
- 父级通配白名单和实例约束不能扩大此权限；不自动修改已加载的历史文档。

### Migration Recipe

宿主插入上述块前通过 `doc.canInsertChild(parentId, flavour)` 判断，选择 root 直属位置再插入。自定义 Schema 若需要同样限制可设置 `metadata.rootOnly: true`；其他 Schema 无需修改。

**Version**: `0.7.9`（按用户小版本发布指令；上述 severity 描述新增可选契约的变更级别）。

## Unreleased — 2026-09-14 — 对象格式写入精度收敛

**Severity**: patch

**What changed**: Shape/TextBox/WordArt 共用的 `storeObject*()` 在写入时收敛计算长尾；工具栏按相同规则显示和输入，效果草稿预览与确认保持一致。

**Why**: 仅限制输入框显示仍会让浮点长尾进入预设、文档和序列化结果。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-toolbar.md`。

### Behavior Changes

- 渐变和阴影角度、阴影模糊/距离、发光半径、内边距取最近整数；形状/文字轮廓宽度取最近 `0.25px`。
- 字号、字距、行高、透明度、渐变停点与图片位置最多两位小数；不改变宽高、对象旋转、定位和宽高比精度。
- 读取 helper 保留合法旧值；新建或序列化以及写入某个原子格式 section 时应用新规则。不在打开文档或聚焦输入框时批量改写旧文档。
- `storeObject*()`、`normalizeShapeSnapshotProps()` 和 `normalizeWordArtSnapshotProps()` 增加可选 `{preservePrecision: true}` 参数，仅用于行内旧 payload 的只读解码。行内新建及导出仍使用缺省收敛规则。

### Migration Recipe

继续通过 `storeObject*()` 构造持久化格式，并通过 `doc.objectFormat.updateSelection()` 提交面板编辑；不要依赖序列化后保留任意小数精度。例如阴影角度 `60.9453959` 写为 `61`，距离 `4.9419024` 写为 `5`，轮廓 `1.2` 写为 `1.25`。原子 section 内未单独编辑的数值也会在该 section 写入时一起收敛。

**Version**: 尚未发布，包版本保持不变。

## Unreleased — 2026-09-10 — 普通有序列表手动跨段续号

**Severity**: minor

**What changed**: 新增可选 `OrderedBlockModel.props.continuePrevious`，使“继续编号”可显式接续被普通段落隔开的前段列表。前段增删和起始值变化会同步重算后段。

**Why**: 原操作只清除 `start`，自动编号扫描仍被非有序块截断，且缺省状态会禁用继续按钮。

**Affected ai-skills files**: `blockcraft.md`、`blockcraft-block.md`、`blockcraft-plugins-block.md`。

### New APIs / Features

- `continuePrevious?: boolean`：同父容器、同 depth/heading 的最近前段续号意图；不跨更浅缩进或相关标题边界。正数 `start` 优先，无前段则从 1 开始。

### Migration Recipe

旧文档无需迁移；要显式续号，通过块 `updateProps({start: 0, continuePrevious: true})` 写入。重新编号使用 `updateProps({start: 1, continuePrevious: false})`。新建后继项不继承该状态。

### Behavior Changes

缺省仍断组；手动接续随原生 props 持久化，HTML/Markdown 仅保留输出编号。含接续块的父容器在 `start` 变更时完整重算，否则仍局部重算；不挂载离屏组件。样式分组边界不变。

**Version**: 尚未发布，包版本保持不变。

## Unreleased — 2026-09-09 — 绝对对象的文档范围与分页边界

**Severity**: patch

**What changed**: 流式文档的最小高度包含根级绝对对象范围；分页和打印补齐对象所需尾页。
保持 scrollContainer 内自由拖动，不限制在正文内容区、不吸附纸张或页缝；
松手写入一次定位事务。组合成员的局部坐标保持不变，超页对象不自动缩放。

**Why**: 零高度定位层不应使正文结束后的图片悬浮在白底或末页之外。

**Behavior Changes**: 打开旧文档或切换视图保持对象原始坐标，不迁移或改写 `position`。
移动/删除对象后文档范围可以收缩。打印独立重排保留自由坐标；页数含对象专用尾页。
无需修改持久化格式。`BlockPlacementManager.surface` 仅供框架内部布局协作使用。

**Affected ai-skills files**: `blockcraft-block.md`。
**Version**: 尚未发布，包版本保持不变。

## v0.7.6 — 2026-09-11

**Severity**: patch

**What changed**: 共享 SCSS 统一由 `themes/` 承载；音频播放器 partial 移至 `themes/blocks/_audio-player.scss`，组件与 Snapshot Viewer 引用同一文件。构建新增 themes 目录独立编译门禁。

**Why**: 0.7.5 的 Snapshot Viewer 主题引用了未随包发布的组件目录文件，导致消费者 Sass 编译失败。沿用 `themes/**/*` 发布规则，避免逐文件补打包白名单。

**Affected ai-skills files**:

- `blockcraft-theme.md`

**Migration**: 消费者继续导入 `@ccc/blockcraft/themes/base.scss`，无需修改入口。CSS 选择器、变量和渲染行为保持不变。

## v0.7.4 — 2026-09-09 — Mermaid 全屏双向编辑

**Severity**: minor

**What changed**: Mermaid 可写全屏视图增加 Visimer 图形编辑，图形操作实时写回原源码块。普通模式仍使用 SVG 预览。

**Why**: 将可视化编辑的加载和交互成本限制在单个全屏块。

**Affected ai-skills files**:

- `blockcraft-block.md`

### New APIs / Features

- 全屏图形编辑与源码共享文档撤销；未新增公开 TypeScript API。

### Migration Recipe

宿主增加 `@visimer/core@1.1.2`、`@visimer/dom@1.1.2` peer dependencies。无需迁移文档数据。本次按维护者指定的 patch 版本 `0.7.4` 发布。

### Behavior Changes

- 可写全屏自动激活图形编辑；普通模式及只读模式保持静态预览。
- 外部源码变化结束旧图形编辑会话；退出全屏提交当前标签并释放实例。

## Unreleased — 2026-08-31 — Opt-in idle prefetch for safe text roots

**Severity**: minor

**What changed**: Root virtualization adds the optional
`VirtualizationConfig.idlePrefetch?: boolean` host switch and the Schema-owned
`BlockVirtualizationCapability.speculativeMount?: 'safe'` declaration. When both
are enabled, BlockCraft can use idle time to materialize and measure eligible
direct-root text views before they enter the mounted window.

**Why**: Model-only estimates keep large documents sparse, but browser line
wrapping can still correct a text root's height when it first becomes visible.
Bounded speculative warm-up reduces that first-visit correction without making
media, tables or stateful views part of an uncontrolled background mount.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-block.md`
- `blockcraft-perf.md`
- `MIGRATIONS.md`

### New APIs / Features

- `VirtualizationConfig.idlePrefetch?: boolean` enables the scheduler and
  defaults to `false`.
- `BlockVirtualizationCapability.speculativeMount?: 'safe'` lets an eligible
  text Schema promise that offscreen construction starts no network/upload work
  or media decoding/playback, writes no Yjs/model state, emits no notification,
  and registers no global listener or other side effect that normal
  detach/destroy cannot fully release. The mount must be cancellable, repeatable
  and reversible.
- The scheduler prioritizes eligible roots within one projected viewport of the
  mounted window, then sweeps farther eligible roots during later idle slices.
  It uses `requestIdleCallback` with a cancellable short-budget timer fallback.
- The audited built-in safe text roots are `paragraph`, `ordered`, `bullet`,
  `todo`, `blockquote`, and `caption`.

### Migration Recipe

Existing hosts need no change. To opt a virtualized document and a custom safe
text Block into idle prefetch:

```typescript
// before: unchanged behavior; idle prefetch is disabled
virtualization: {
  enabled: true,
}

// after: opt in at both the document and Schema boundaries
virtualization: {
  enabled: true,
  idlePrefetch: true,
}

const PlainNoteSchema = {
  // flavour, nodeType, component, createSnapshot, ...
  metadata: {
    version: 1,
    virtualization: {
      speculativeMount: 'safe',
    },
  },
}
```

Do not add `speculativeMount: 'safe'` to a table, media/iframe/resource Block,
asynchronous widget, `keep-alive` view or container render unit in this release.

### Behavior Changes

- The default remains unchanged because `idlePrefetch` is `false` when omitted.
- When enabled, nearby eligible text roots warm first; distant eligible roots
  are processed only as later idle budgets allow.
- Continuous-flow measurements and sparse-pagination measurements stay isolated;
  pagination gaps or split/height-lock state never enter the continuous
  `HeightMap`.
- Ordinary live pagination already uses an exact full-document view lease and
  receives no additional prefetch pass or benefit. Experimental sparse
  pagination may use the warmed paginated geometry, while non-exact print/PDF
  still performs complete readonly reflow.

## Unreleased — 2026-08-31 — Remove Agent visual reconstruction and candidate preview

**Severity**: major

**What changed**: `blockcraft-agent` keeps image upload/paste and multimodal
understanding, but removes the dedicated image-to-document visual reconstruction
specialist and the candidate Snapshot screenshot pipeline. Images are now source
material for questions, extraction, summarization, fact checking and ordinary
semantic edits. Candidate results are delivered through the existing Revision
Diff and batch accept/revert workflow.

**Why**: Rendering a second candidate surface duplicated the document's review
UX, added DOM/raster budgets and latency, and could fail independently of an
otherwise valid structured edit. Revision Diff is the canonical user review
surface. Image understanding remains useful without promising visual layout or
geometry reproduction.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `MIGRATIONS.md`

### Breaking Changes

- Removed `visual-reconstruction` from `DocumentAgentSpecialist` and the
  `blockcraft.delegate` specialist enum.
- Removed `BlockCraftEditorAgentQualityReviewOptions.candidatePreview`.
- Removed `BlockCraftEditorAgentCandidatePreviewOptions`,
  `DocumentAgentCandidatePreviewRequest`, `DocumentAgentCandidatePreview`,
  `DocumentAgentCandidatePreviewAdapter`, and
  `DocumentAgentCandidatePreviewError`.
- Removed `createSnapshotViewerCandidatePreviewAdapter()` and its browser
  implementation.
- Removed `DocumentAgentImageAttachment.purpose`; every request attachment is
  now a user-supplied source image.

### Migration Recipe

Remove candidate-preview configuration and keep the semantic quality gate:

```typescript
// before
new BlockCraftEditorAgent(doc, runner, {
  orchestration: {
    qualityReview: {
      mode: 'auto',
      candidatePreview: {
        adapter: createSnapshotViewerCandidatePreviewAdapter(),
        failureMode: 'throw',
      },
    },
  },
})

// after
new BlockCraftEditorAgent(doc, runner, {
  orchestration: {
    qualityReview: {mode: 'auto', maxRepairs: 1},
  },
})
```

Replace a `visual-reconstruction` delegation with normal image-aware analysis
or content writing. Do not map image geometry to layout blocks:

```typescript
// before
{specialist: 'visual-reconstruction', objective: '复原这张设计图'}

// after: extract semantic content only
{specialist: 'document-analysis', objective: '提取图片中的文字与事实并给出结构化提纲'}
```

### Behavior Changes

- Uploaded/pasted JPEG, PNG and WebP attachments are still passed to supported
  model transports, but the Agent must not reproduce their visual hierarchy,
  geometry or styling as document blocks.
- Automatic quality review remains bounded and semantic. It receives the
  original image attachments when relevant, but no rendered candidate image or
  `candidatePreview` metadata.
- Structured operation validation, one-transaction application, Revision Diff,
  and batch accept/revert behavior are unchanged.

## Unreleased — 2026-08-30 — Automatic Editor Agent quality and visual gate

**Severity**: minor

**What changed**: `blockcraft-agent` adds a structured quality-review contract
and an optional host-owned gate after semantic operation validation. Complex
edit candidates can now receive an independent `pass | revise` verdict; a
`revise` result is returned to the Master for a bounded correction and the
repaired candidate is reviewed again before delivery. A host can also attach a
candidate Preview Adapter: validated operations are projected onto an isolated
Snapshot and the rendered candidate is sent to the reviewer beside user
reference images without mutating the live document.

**Why**: Schema-valid operations can still be incomplete, inconsistent with the
document voice, visually inaccurate, or semantically weaker than the user's
request. A separate review turn catches these quality failures without giving a
specialist tool or write access, and without adding latency to trivial edits.
Operation JSON alone is insufficient for judging geometry, styling, custom
Block rendering and image reconstruction; the optional preview closes that
evidence gap while keeping raster capture host-owned.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `MIGRATIONS.md`

### New APIs / Features

- `DocumentAgentQualityReview` and `DocumentAgentQualityReviewIssue`
- `DocumentAgentSubAgentResult.review`
- `DocumentAgentRunner.supportsSubAgents`
- `BlockCraftEditorAgentOptions.orchestration.qualityReview`
- `DocumentAgentQualityReviewError`
- `DocumentAgentImageAttachment.purpose`
- `DocumentAgentCandidatePreviewAdapter` and candidate preview request/result
  contracts
- `BlockCraftEditorAgentQualityReviewOptions.candidatePreview`
- `DocumentAgentCandidatePreviewError`
- `createSnapshotViewerCandidatePreviewAdapter()` browser fallback

### Migration Recipe

Existing transports require no change in the default `auto` mode. To require
the gate, implement both `runTurn()` and `runSubAgent()` and opt into `always`:

```typescript
new BlockCraftEditorAgent(doc, runner, {
  orchestration: {
    qualityReview: {
      mode: 'always',
      maxRepairs: 1,
      candidatePreview: {
        adapter: createSnapshotViewerCandidatePreviewAdapter({
          viewerOptions: {blockRenderers, inlineEmbeds},
        }),
        failureMode: 'throw',
      },
    },
  },
})
```

When a custom Transport implements `runSubAgent()`, its `quality-review` result
must include a non-null structured `review`; other specialists omit it from the
public result (strict JSON transports may send `null`, which the runner
normalizes away).

### Behavior Changes

- `auto` reviews image-backed, multi-operation, structural, rich-text and other
  non-trivial candidates only when both turn and specialist protocols exist.
- A second `revise` after the configured repair budget fails closed; no
  candidate reaches Revision staging.
- Automatic reviews have their own `maxRepairs + 1` bound and do not consume
  the Master's `maxDelegations` budget.
- A configured Preview Adapter runs only after semantic preflight and receives
  an isolated projected Snapshot. It never stages Yjs or Revision mutations.
- Reviewer attachments label rendered output as `candidate-preview` and source
  images as `user-reference`; the rendered image is ordered first.
- Preview failure defaults to semantic fallback. Hosts can select `throw` to
  fail closed before Revision staging.

## Unreleased — 2026-08-29 — Progressive Editor Agent document context

**Severity**: minor

**What changed**: `blockcraft-agent` now separates its complete host validation
baseline from structured Master requests. When `runTurn()` is available,
oversized document scope becomes a bounded outline page with explicit
`context.coverage`; document context reads accept optional `offset/maxBlocks`,
and `search_document` traverses the current complete model instead of only the
active request context. The revision content fingerprint is now a fixed-size
opaque digest rather than the serialized block payload itself.

**Why**: Full props, rich-text Delta and duplicated plain text were previously
resent on every Master turn. Large documents therefore grew request cost and
latency, while context-bound search could miss content outside a selected or
compacted request.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `MIGRATIONS.md`

### New APIs / Features

- `DocumentAgentContext.coverage` and outline block metadata
- `DocumentAgentModelContextOptions`
- `BlockCraftEditorAgentOptions.modelContext`
- Fixed-size opaque `baseRevision.contentFingerprint`
- Optional `offset` / `maxBlocks` parameters on
  `blockcraft.get_document_context`

### Migration Recipe

No change is required for existing hosts. To retain the previous full model
payload because the provider already manages document retrieval:

```typescript
new BlockCraftEditorAgent(doc, runner, {
  modelContext: {strategy: 'full'},
})
```

### Behavior Changes

- Small documents, explicit selection scope, legacy `run()` transports and the
  current Markdown stream remain lossless.
- Large document scope sends an outline page to the model, while final writes
  continue to validate against the complete context captured at request start.
- `get_document_context({offset, maxBlocks})` omits repeated capability data and
  returns an outline page; calling it without those arguments remains backward
  compatible and returns the complete context.

## Unreleased — 2026-08-28 — Snapshot Viewer inline Embed converter parity

**Severity**: patch

**What changed**: Snapshot Viewer now uses the bundled live DOM converters for
`icon`, `image`, `date`, `mention`, `latex`, `shape`, and `word-art` inline
Embeds by default. The existing `inlineEmbeds` option remains an explicit host
override and still takes precedence over bundled converters.

**Why**: Read-only inline Embeds were previously rendered as generic chips for
most bundled keys, so their presentation DOM and styles diverged from the live
editor even though the same Delta model was used.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `MIGRATIONS.md`

### Behavior Changes

- Bundled inline Embeds now render their converter-owned presentation in the
  Snapshot Viewer without requiring host configuration.
- Unknown inline Embed keys still use the generic fallback chip, and host
  `inlineEmbeds` overrides still win.

## Unreleased — 2026-08-28 — Adapter-derived AI Markdown chat

**Severity**: minor

**What changed**: Block and Inline Embed Adapter contributions may now declare
bounded `markdownSyntax` metadata. `AdapterRegistry.createMarkdownManifest()`
projects the exact active grammar for a profile. `blockcraft-agent` adds a
separate Markdown stream request/transport/facade contract and an opt-in panel
mode that renders replies with the standalone Snapshot Viewer before an
explicit Clipboard-based insertion.

**Why**: AI-authored Markdown must follow the same host-composed Adapter
registry as import, export, paste and stream rendering. Read-only chat must not
share the structured Editor Agent's document-write path.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-adapter.md`
- `blockcraft-app.md`
- `MIGRATIONS.md`

### New APIs / Features

- `BlockAdapterContribution.markdownSyntax`
- `InlineEmbedAdapterContribution.markdownSyntax`
- `AdapterRegistry.createMarkdownManifest(profile)`
- `DocumentAgentTransport.streamMarkdown()` and
  `BlockCraftEditorAgent.streamMarkdown()`
- `DocumentAgentPanelComponent.markdownChat`, `chatRequest`, and
  `insertMarkdown`

### Migration Recipe

Existing Adapter and Agent integrations need no change. Hosts opting into AI
Markdown chat pass the same registry/profile used by their editor and Snapshot
Viewer:

```typescript
new BlockCraftEditorAgent(doc, runner, {
  markdown: {adapterRegistry: capabilities.adapterRegistry, profile: 'hybrid'},
})
```

### Behavior Changes

- The structured edit request/Revision path is unchanged.
- Markdown chat never mutates a document automatically; insertion is an
  explicit host Clipboard action using the original Markdown source.

## Unreleased — 2026-08-28 — Scope Revision markers to their edited content

**Severity**: patch

**What changed**: `DocumentRevisionManager.getBlockPresentation()` no longer
returns paragraph-host `revisionIds` for text-only revisions. Inline Revision
IDs remain on the exact projected `c-element` ranges; block insert/delete and
split/merge boundary revisions continue to mark their block host. The default
review popover also rejects a paragraph-host marker for a text-only review item.

**Why**: Aggregating every text Revision ID onto an editable block made any
click in that paragraph look like a click on changed text and exposed unrelated
inline Revision attributes on the whole paragraph.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-data.md`
- `MIGRATIONS.md`

### Behavior Changes

- Clicking or focusing an unchanged part of a paragraph does not open a
  text-Revision popover; the exact inserted/deleted marker must be targeted.
- Whole-block and paragraph-boundary Revision popovers remain block-anchored.

## Unreleased — 2026-08-28 — Revision decisions materialize immediately

**Severity**: major

**What changed**: `DocumentRevisionManager.accept*()` / `reject*()` and the
headless `RevisionReviewPlugin.keep*()` / `revert*()` commands now materialize
the chosen canonical content and remove the consumed Revision records in one
normal Undo transaction. New decisions no longer accumulate accepted/rejected
records or append-only decision nodes. Undo restores the pending records and
their Diff presentation.

**Why**: Once a reviewer decides, the document should immediately become
ordinary editable content without stale marks, floating cards or a growing
resolved-history list. The decision itself is a document mutation and belongs
in the same Yjs/Undo model as other editor actions.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-data.md`
- `blockcraft-input.md`
- `MIGRATIONS.md`

### Breaking Changes

- A successful accept/reject consumes the target record. Calling `get()`,
  `redecide()` or another decision method with that revision ID now throws
  `RevisionNotFoundError` unless Undo first restores it.
- New accepted/rejected items do not remain available through the “已处理”
  filter. That filter is compatibility-only for imported legacy snapshots.
- Review decisions are now online serialized host actions. Collaboration hosts
  must reject stale/offline review commands instead of merging opposite
  disconnected decisions later.

### Migration Recipe

```typescript
// before: reverse a persisted decision
doc.revisions.accept(revisionId)
doc.revisions.redecide(revisionId, 'reject')

// after: reverse the materialized decision through normal document history
doc.revisions.accept(revisionId)
doc.crud.undoManager.undo()
// the restored pending revision can now be rejected if desired
doc.revisions.reject(revisionId)
```

### Behavior Changes

- Text/block insertion, deletion and split/merge decisions are materialized
  before their records are removed; dependency references are pruned and
  surviving right-side text revisions migrate across a materialized merge.
- One group decision creates one isolated Undo item. Undo restores canonical
  content and pending Revision records together.
- `compactResolved()` remains for imported legacy accepted/rejected records;
  new decisions do not require a later checkpoint compaction.
- Document markers, connected popovers and review cards disappear from the
  same record-removal event.
- Adjacent same-actor text edits no longer split into new review groups after a
  10-second pause; batching now ends only at a semantic edit/session boundary.
- A pending insertion nested inside a pending deletion now renders as an
  insertion on that Delta segment instead of inheriting deletion styling.
  Continuous typing inside that deletion extends one insertion record instead
  of creating a separate marked segment for every input event; unrelated
  nested revisions still prevent target resizing.

## Unreleased — 2026-08-28 — Captured atomic Undo items

**Severity**: minor

**What changed**: `DocUndoManger` now exports `captureUndoItem()`,
`canUndoCapturedItem()` and `undoCapturedItem()` together with the opaque
`DocUndoItemToken` type. A synchronous producer can isolate one Yjs transaction
from the normal capture timeout, retain its exact stack identity and later
revert it only while it is still the latest local Undo item.

**Why**: Document agents and other programmatic batch producers need immediate
application plus a safe “revert this batch” action. Calling generic `undo()`
could remove a later user edit, while relying only on Revision decisions cannot
cover operations that have no Revision Diff representation.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-data.md`
- `MIGRATIONS.md`

### New APIs / Features

- `DocUndoManger.captureUndoItem(callback)` returns the callback result and an
  opaque token for the one independently captured Undo item, or `null` when the
  callback did not produce exactly one tracked item.
- `canUndoCapturedItem(token)` checks stack identity without changing history.
- `undoCapturedItem(token)` performs no generic fallback and returns `false`
  after a later local edit, Undo/Redo, history clear or readonly-policy denial.

### Migration Recipe

No existing integration must change. Batch producers that need a targeted
rollback can opt in:

```typescript
const captured = doc.crud.undoManager.captureUndoItem(() =>
  doc.crud.transact(() => applyWholeBatch()))

if (captured.token) {
  doc.crud.undoManager.undoCapturedItem(captured.token)
}
```

### Behavior Changes

- The callback must be synchronous and must produce exactly one Undo item for a
  token to be returned. Put all writes in one outer `DocCRUD.transact()`.
- Fresh capture boundaries are installed before and after the callback, so the
  batch never time-merges with an adjacent user action.

## Unreleased — 2026-08-28 — Object layout capability filtering

**Severity**: patch

**What changed**: `ObjectFormatToolbarPlugin` now routes mixed absolute-object
selections to the restored compact horizontal group-toolbar surface, while
retaining one Plugin owner. Single-object layout choices are filtered to the
`BlockPlacementManager.supportsObjectLayout()` capability and are checked again
before mutation. The remaining layout choices fill their row with equal-width
columns.

**Why**: Layout and grouping belong to the placement domain, not the object
paint domain. Requiring every selected block to expose `objectFormat` hid the
grouping toolbar for valid mixed selections, while presenting every global
layout mode incorrectly exposed inline layout for TextBox.

**Affected ai-skills files**:

- `blockcraft-plugins-toolbar.md`
- `blockcraft-toolbar.md`
- `MIGRATIONS.md`

### Behavior Changes

- Mixed absolute-object selections use the historical horizontal alignment,
  distribution and grouping toolbar instead of the object-format rail.
- Selected groups reuse that toolbar for layout, hierarchy and ungrouping.
- Group focus again follows first-click whole-group selection and second-click
  member entry; the group frame remains visible while a nested member is active.
- TextBox and other blocks without an inline placement adapter no longer show
  or accept the inline layout action.
- Inline and top-bottom objects hide and reject page alignment, object
  arrangement and hierarchy commands until they return to under/over layout.

## Unreleased — 2026-08-28 — Interoperable Markdown and selective directives

**Severity**: minor

**What changed**: The normal Markdown import grammar now recognizes BlockCraft
`remark-directive` records in the `portable`, `hybrid` and `blockcraft`
profiles. Markdown export now treats interoperability and readable semantics
as the primary contract. Native representations win in every profile: Image uses
`![]()`, Divider uses a thematic break, Mermaid uses a fenced code block, and
Video/Audio/Attachment/bookmark/iframe cards use ordinary links with a minimal
`blockcraft:<type>` title hint. `remark-directive` remains available only for
custom semantic structures without a useful CommonMark/GFM representation.
Mention uses a readable Markdown link with a stable
`urn:blockcraft:mention:<type>:<id>` destination. Import remains a compatibility
superset for registered syntax names. Custom Block parameters now use a
readable YAML front-matter section inside the directive instead of a
percent-encoded directive attribute.

**Why**: File import and clipboard paste use the registered Markdown MIME
adapter, so recognized private syntax must still import correctly. Export has a
different priority: Markdown should remain useful in GitHub, note applications,
plain-text workflows and AI context. Exact BlockCraft model/layout persistence
belongs to Snapshot/`.bcdoc`, not an opaque props payload in Markdown prose.

**Affected ai-skills files**:

- `blockcraft-adapter.md`
- `blockcraft-app.md`
- `blockcraft-embed.md`
- `blockcraft.md`
- `MIGRATIONS.md`

### New APIs / Features

- `GenericBlockAdapterOptions.markdownDirective?: boolean` explicitly opts a
  generic custom Block into private directive export. It defaults to `false`;
  `markdownProfile` continues to control eligible private representations.
- `MarkdownAdapterProfile` adds `hybrid`, and
  `DEFAULT_MARKDOWN_ADAPTER_PROFILE` exports the framework default.
- `createMarkdownPropsNode()`, `isMarkdownPropsNode()` and
  `readMarkdownPropsNode()` define the bounded in-directive YAML front-matter
  contract used by custom Block matchers.
- Link-like Blocks preserve their URL, readable label and semantic type through
  standard Markdown links. Presentation-only props may intentionally degrade.
- Mention URN links preserve `mentionId` and `mentionType` without embedding an
  opaque props payload in Markdown prose.

### Migration Recipe

No host code change is required. Producers should prefer a typed standard link
for resources and external cards:

```markdown
<!-- before: still accepted on import -->
::bc-attachment{props="..."}

<!-- after: readable in ordinary Markdown tools -->
[产品说明.pdf](https://example.com/product.pdf "blockcraft:attachment")
```

### Behavior Changes

- Every Markdown profile imports recognized `::bc-*` and
  `:::bc-*` directives through the active `AdapterRegistry`; unknown directives
  continue to degrade safely through the Markdown AST.
- The default export profile is now `hybrid`: ordinary content uses portable
  Markdown, while Block adapters that explicitly set `markdownDirective: true`
  retain their semantic container. Choose `portable` explicitly when no private
  directives may be emitted; choose `blockcraft` when private Inline Embed
  directives are also required.
- Every profile uses native Markdown for image, divider, Mermaid and link-like
  resource/card Blocks. Their presentation-only props are not embedded in text.
- Every profile exports a Mention with an ID as
  `[@label](urn:blockcraft:mention:<type>:<id> "blockcraft:mention")`; import
  recognizes the URN even when another Markdown tool removes the optional title.
  Missing-ID Mentions and inline Dates still degrade to readable text.
- Generic Block adapters without `markdownDirective: true` use their portable
  fallback even under the `hybrid` and `blockcraft` profiles.
- When a private directive is necessary, inline/text uses `:`, bodyless leaf
  uses `::`, and a container with nested content uses `:::`.
- A custom Block with parameters uses `:::` and places a YAML mapping between
  leading `---` delimiters. New export does not emit or
  import the former percent-encoded `props="..."` attribute; HTML `data-bc-*`
  envelopes are unchanged.
- Nested custom containers use longer outer colon fences, and each container
  reads only the leading YAML section in its own body. Canonical export leaves
  exactly one blank line after the opening fence and before the closing fence;
  import tolerates zero or more blank lines at both boundaries.
- Existing documents written with the earlier private resource directives
  remain readable and are rewritten to their interoperable representation on
  their next export.
- This entry does not change `packages/editor/package.json`; release versioning
  remains a separate maintainer decision.

## Unreleased — 2026-08-28 — Revision-aware inline Embeds

**Severity**: minor

**What changed**: Revision tracking now attributes inline Embed insertion,
deletion and semantic modification. An existing Embed semantic-attribute update
is represented as a non-destructive deletion of the old object plus insertion
of its replacement in one review group. The outer `c-element` receives the
existing Revision presentation attributes; no Embed-specific frame API or CSS
contract was added.

**Why**: Inline objects previously committed normally while tracking was active,
so inserted or resized/configured Embeds had no reviewable Diff and final
projection could not accept or reject the object change.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-embed.md`
- `blockcraft-inline.md`
- `blockcraft-input.md`
- `blockcraft-data.md`
- `blockcraft-test.md`
- `MIGRATIONS.md`

### New APIs / Features

- No new exported API. Existing `applyDeltaOperations()`,
  `DocCRUD.applyTextDelta()` and `formatText()` entry points become
  Revision-aware for inline Embed content.

### Migration Recipe

No host code change is required. Existing converter code keeps rendering the
same one-unit Embed and the existing theme styles its outer `c-element`.

```typescript
// Existing insertion code now creates a reviewable length-one Diff in track mode.
block.applyDeltaOperations([
  { retain: offset },
  { insert: { myEmbed: value }, attributes: { format: "compact" } },
]);

// Existing semantic updates now create one old/new replacement group.
block.formatText(offset, 1, { format: "expanded" });
```

### Behavior Changes

- Object inserts and delete-plus-object-insert replacements are no longer
  treated as unsupported Delta while Revision tracking is active.
- Unprefixed semantic attributes on an Embed-only retained range are tracked as
  replacement. General `a:` / `d:` / `s:` / `t:` formatting remains untracked.
- Repeated semantic changes to the same actor's pending Embed insertion update
  that insertion in place and do not stack another Diff.
- Embed anchor movement and system-owned image intrinsic-size backfill remain
  operational without creating a Revision record.
- This entry does not define or change `packages/editor/package.json` version;
  release versioning remains a separate maintainer decision.

## Unreleased — 2026-08-28 — Loading-first adapter resources

**Severity**: patch

**What changed**: Built-in HTML and Markdown Image matchers now create an Image
snapshot synchronously from a validated source instead of downloading the
resource and waiting for `DocFileService.uploadImg()` during AST traversal.
Snapshot Viewer resource activation now consistently follows its existing
`eager | visible | off` policy for images, direct video, audio and video
iframes, including cached enhancements and placeholder timeout state.

**Why**: Parsing and resource acquisition are different lifecycle boundaries.
Adapter-side network work delayed one-shot imports and the complete Markdown
Stream render, silently dropped failed images, and could repeat uploads as
source changed. Starting a `visible` iframe timeout before setting its `src`
also produced false errors for offscreen resources.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-adapter.md`
- `blockcraft-app.md`
- `MIGRATIONS.md`

### Behavior Changes

- Ordinary HTML/Markdown images retain safe relative, HTTP(S), Blob and image
  Data URL sources immediately. Active-content and non-image Data URL schemes
  are rejected. Imported responsive sizing, legacy `width/height`, caption and
  placement metadata remain attached to the Image snapshot.
- Image import no longer fetches a remote source, converts it to a `File`, or
  calls `uploadImg()`. Hosts that require rehosting must schedule it after
  insertion; the mounted Block or Snapshot Viewer owns loading/error/retry UI.
- Markdown Stream can mount the Image frame on its first adapter flush without
  waiting for the image resource, and later chunks do not re-ingest it.
- Snapshot Viewer `visible` resources stay idle until observed; only then are
  their placeholder subscriptions/timeouts and `src` activated. `off` leaves
  sources unset and does not display a false loading state.
- This patch does not define or require a package version; release versioning
  remains a separate maintainer decision.

## Unreleased — 2026-08-28 — Plain ordered-list interruption boundaries

**Severity**: patch

**What changed**: Automatic numbering for an ordered block without a positive
`heading` now starts a fresh counter after a non-ordered sibling whose `depth`
is equal to or greater than that ordered counter's depth. Ordered heading
counters continue scanning across those siblings under the existing
depth/heading pruning rules. Marker-style groups use the same boundary.

**Why**: A same-level or more-indented ordinary block represents an interruption
of a plain ordered sequence. Continuing its number after that interruption made
independent plain lists appear to be one list, while heading-numbered structures
still need broad traversal across intervening content.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-plugins-block.md`
- `MIGRATIONS.md`

### Behavior Changes

- Plain ordered counters and marker-style inheritance no longer cross a
  same-or-deeper non-ordered sibling.
- Ordered counters with a positive `heading` retain their previous traversal
  behavior.
- No package version was changed; release versioning remains a separate
  maintainer decision.

## Unreleased — 2026-08-28 — Co-located Block and Inline Embed adapters

**Severity**: major

**What changed**: Every bundled Block flavour and all seven built-in Inline
Embed keys now own an `adapter/` contribution beside their domain source.
The concrete HTML/Markdown matcher implementations now physically live inside
those domain directories; `packages/editor/adapters/` contains only the core
walker, matcher contracts, registry, generic codecs, and HTML/Markdown engines.
`AdapterRegistry` validates exclusive ownership, pre-indexes Block export
matchers by flavour, and supplies both walkers. The bundled registry is composed
in `editor/bundled-adapter-registry.ts`, while the YNE converter is owned by the
Clipboard domain. The default hybrid Markdown profile adds selective,
higher-fidelity Block directives for semantic structures that portable
Markdown cannot usefully represent; the explicit BlockCraft profile also
allows private Inline Embed directives. Native readable Markdown continues to
win for resources and links. Custom capability composition is now closed over the same
contract: the bundled capability factory accepts paired Block/Inline Embed
adapter contributions, returns the composed registry, derives a runtime Embed
converter from `createDomConverter` when available, and rejects unpaired custom
types before document initialization. `AdapterService` resolves that registry
through an overridable Angular token. The standalone Markdown stream viewer can
now consume the same composed registry and select the portable or BlockCraft
profile explicitly. The Stream no longer has an independent planner or parses
source fragments as separate Markdown documents. Once per coalesced refresh it
sends the complete accumulated source through the configured `MarkdownAdapter`
and Adapter Registry.

**Why**: Matcher arrays had grown into a central switchboard, making a Block or
Embed incomplete unless unrelated global files were also edited. Co-location
makes serialization part of the domain contract, while the registry provides a
single composition root and keeps export routing independent of registry size.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-adapter.md`
- `blockcraft-embed.md`
- `blockcraft-app.md`
- `blockcraft-debug.md`
- `MIGRATIONS.md`

### New APIs / Features

- `AdapterRegistry`
- `BlockAdapterContribution`
- `InlineEmbedAdapterContribution`
- `BundledAdapterRegistryOptions`
- `createBundledAdapterRegistry()`
- `BUNDLED_ADAPTER_REGISTRY`
- `BUNDLED_BLOCK_ADAPTER_CONTRIBUTIONS`
- `BUNDLED_INLINE_EMBED_ADAPTER_CONTRIBUTIONS`
- `EDITOR_ADAPTER_REGISTRY_TOKEN`
- `BundledEditorCapabilityOptions.additionalBlockAdapters`
- `BundledEditorCapabilityOptions.additionalInlineEmbedAdapters`
- `BundledEditorCapabilities.adapterRegistry`
- `MarkdownStreamViewerOptions.adapterRegistry`
- `MarkdownStreamViewerOptions.markdownProfile`
- `MarkdownStreamViewerOptions.onError`
- `MarkdownAdapterProfile`
- `MARKDOWN_ADAPTER_PROFILE_CONFIG`
- Optional matcher `priority` and `consumes` fields

### Behavior Changes

- The standalone Markdown Stream no longer has Mermaid-, table-, list-, or
  raw-text-specific conversion branches or a source-window planner.
  Multiline/nested BlockCraft container directives, tilde fences, and long
  backtick fences follow the same full-source grammar and matcher registry as
  one-shot Markdown import.
- Incomplete Mermaid fences are parsed by the Mermaid adapter immediately,
  matching the editable `MarkdownStreamRenderer`; `finish()` flushes the latest
  source without changing adapter semantics.
- A failed standalone Stream refresh preserves the last successful snapshot,
  reports through `onError` when supplied, and allows later input to retry from
  the complete source instead of permanently rejecting its render queue.
- The editable `MarkdownStreamRenderer` discards stale async parses when newer
  source arrives, recovers its queue after a rejected parse/apply call, and
  blocks in-flight DocCRUD writes after `destroy()`.

### Breaking Changes

- `HtmlAdapter` and `MarkdownAdapter` now require an explicit third constructor
  argument: either an `AdapterRegistry` or a matcher array. They no longer pull
  concrete bundled Block matchers into the core adapter layer implicitly.
- The central `DEFAULT_BLOCK_MATCHERS`,
  `defaultBlockMarkdownAdapterMatchers`, and concrete
  `adapters/*/block-matchers/*` exports were removed. Import a domain-owned
  contribution from `blocks/<block>/adapter` or use
  `BUNDLED_ADAPTER_REGISTRY`.
- Internal YNE files moved from `adapters/yne-adapter/` to
  `framework/modules/clipboard/adapters/yne/`. These files were never exported
  from the package root; unsupported deep imports must be updated or removed.
- `AdapterService` no longer advertises Markdown as `text/rtf`. Request
  `ClipboardDataType.MARKDOWN`; legacy incoming clipboard payload detection
  still recognizes historical Markdown that was mislabeled as RTF.

### Migration Recipe

Existing explicit matcher-array construction remains valid. Construction that
previously relied on the implicit bundled default must now pass the registry:

```typescript
// before
const html = new HtmlAdapter(fileService, configs);
const markdown = new MarkdownAdapter(fileService, configs);

// after
const html = new HtmlAdapter(fileService, configs, BUNDLED_ADAPTER_REGISTRY);
const markdown = new MarkdownAdapter(
  fileService,
  configs,
  BUNDLED_ADAPTER_REGISTRY,
);
```

New Block and Embed domains should publish a co-located contribution and extend
the bundled registry:

```typescript
// before
const html = new HtmlAdapter(fileService, configs, [myBlockHtmlMatcher]);

// after
const registry = createBundledAdapterRegistry({
  additionalBlocks: [myBlockAdapters],
  additionalInlineEmbeds: [myInlineEmbedAdapters],
});
const html = new HtmlAdapter(fileService, configs, registry);
const markdown = new MarkdownAdapter(fileService, configs, registry);
```

Hosts using `createBundledEditorCapabilities()` must pair every custom
Schema/Embed with its co-located contribution and provide the same registry to
the bundled `AdapterService`:

```typescript
// before: custom data rendered, but AdapterService silently stayed bundled-only
const capabilities = createBundledEditorCapabilities({
  additionalSchemas: [myBlockSchema],
  additionalEmbeds: [['my-embed', myEmbedConverter]],
})

// after
const blockAdapters = [myBlockAdapters] as const
const inlineEmbedAdapters = [myEmbedAdapters] as const
const registry = createBundledAdapterRegistry({
  additionalBlocks: blockAdapters,
  additionalInlineEmbeds: inlineEmbedAdapters,
})
const capabilities = createBundledEditorCapabilities({
  additionalSchemas: [myBlockSchema],
  additionalBlockAdapters: blockAdapters,
  additionalEmbeds: [['my-embed', myEmbedConverter]],
  additionalInlineEmbedAdapters: inlineEmbedAdapters,
})

// Angular provider at the same document-host boundary as AdapterService
{provide: EDITOR_ADAPTER_REGISTRY_TOKEN, useValue: registry}
```

The default `hybrid` profile combines portable Markdown with opted-in semantic
Block directives. Choose `portable` for standard-only exchange or `blockcraft`
when the consumer also owns private Inline Embed syntax:

```typescript
const configs = new Map([[MARKDOWN_ADAPTER_PROFILE_CONFIG, "blockcraft"]]);
```

No package version was changed by this migration entry; release versioning
remains a separate maintainer decision.

### Behavior Changes

- The editor service, offline desktop service, and Markdown stream viewer use
  the bundled registry by default, so previously uncovered bundled flavours no
  longer disappear during adapter export.
- `hybrid` is the default Markdown behavior. Every profile imports registered
  directives; `hybrid` and `blockcraft` export opted-in Block directives, while
  only `blockcraft` exports private Inline Embed directives.
- Duplicate contribution IDs, Block flavours, or Inline Embed keys now throw
  during registry construction instead of relying on matcher order.
- Separate sibling contributions may reference one shared grammar matcher;
  the registry de-duplicates that matcher by identity for import while keeping
  flavour-indexed export ownership separate.
- `createBundledEditorCapabilities()` now throws when a custom Schema or Embed
  has no matching adapter contribution, or when a factoryless custom Inline
  Embed adapter has no explicit runtime converter. A contribution's
  `createDomConverter` is consumed automatically when present.
- Bookmark, Figma, and Juejin cards now have real HTML/Markdown import paths and
  no longer disappear when their Schema omits an optional title.
- Shape, ShapeText, WordArt, Divider, block Image, and inline Image use bounded
  BlockCraft directives where their complete structure or presentation has no
  portable Markdown equivalent. Portable output stays readable and standard.
- Mermaid imports and exports the native fenced-code representation with the
  `mermaid` language info string in both profiles; its internal textarea is not
  emitted as a second Markdown node. Import also accepts the common `mermiad`
  transposition and canonicalizes it to `mermaid` on export.
- Image HTML keeps `<figcaption>` inside its `<figure>`, so a caption remains an
  Image child after round-trip. The BlockCraft image directive preserves that
  relationship plus responsive/placement properties.
- HTML round-trip now recognizes todo checkboxes, preserves a Code Block's
  language, and prevents Formula markup from also producing an empty paragraph.
- An Inline Embed without a registered contribution now exports as readable
  fallback text instead of disappearing from Markdown or aborting HTML export.
  The fallback is intentionally not reconstructable as an Embed.
- Markdown export and streaming request `text/markdown`; the old RTF-labelled
  Markdown path remains only as compatibility for historical clipboard data.

## Unreleased — 2026-08-28 — Central Inline Embed ownership and Agent contracts

**Severity**: minor

**What changed**: Built-in Inline Embed converters, keys, helpers, tests, and
optional Agent declarations now live under one
`packages/editor/embeds/<embed-key>/` ownership boundary and are aggregated by
the central `embeds` barrel. The old scattered `*-embed.ts` source files were
removed. The editor now exports a runtime-independent Inline Embed Agent
capability contract, and `blockcraft-agent` exposes or accepts Embed generation
only when the host has installed both a converter and a same-key capability
with an explicit `insert` schema.

**Why**: converter registration describes how existing Delta renders, but it
does not tell a model what an Embed means or which values it may safely invent.
Colocating an optional Agent declaration with the converter lets built-in and
external Embed packages ship one canonical data contract without making the
editor depend on `blockcraft-agent`.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-embed.md`
- `blockcraft-inline.md`
- `MIGRATIONS.md`

### New APIs / Features

- `InlineEmbedAgentInsertDefinition`
- `InlineEmbedAgentExample`
- `InlineEmbedAgentCapabilityDefinition`
- `defineInlineEmbedAgentCapability()`
- `BLOCKCRAFT_BUILTIN_INLINE_AGENT_CAPABILITIES`
- `BLOCKCRAFT_BUILTIN_AGENT_CAPABILITIES`
- Built-in `INLINE_*_AGENT_CAPABILITY` declarations for `image`, `icon`,
  `date`, `mention`, `latex`, `shape`, and `word-art`

### Migration Recipe

Public package consumers should import Embed APIs from the root entry, which
re-exports `packages/editor/embeds/index.ts`. Source-deep imports into the old
layout must be replaced:

```typescript
// before: removed source-deep modules
import { inlineImageEmbedConverter } from "./framework/block-std/inline/image-embed";
import { createInlineShapeEmbedConverter } from "./blocks/shape-block/shape-embed";

// after: supported package public entry
import {
  createInlineShapeEmbedConverter,
  inlineImageEmbedConverter,
} from "@ccc/blockcraft";
```

For an external Embed that the Agent may create, colocate and export an
optional declaration, then register both sides in the host:

```typescript
// @acme/my-embed: embeds/my-embed/agent/index.ts
export const MY_EMBED_AGENT_CAPABILITY = defineInlineEmbedAgentCapability({
  id: "acme.inline-embed.my-embed",
  kind: "inline-embed",
  embedKey: "myEmbed",
  title: "My Embed",
  description: "An ACME entity reference.",
  insert: { value: { type: "string", minLength: 1 } },
});

// host
const doc = new BlockCraftDoc({
  embeds: [["myEmbed", myEmbedConverter]],
});
const extension: DocumentAgentHostExtension = {
  id: "acme.embeds",
  version: "1",
  description: "ACME Embed contracts",
  capabilities: [MY_EMBED_AGENT_CAPABILITY],
};
const agent = new BlockCraftEditorAgent(doc, runner, {
  extensions: [extension],
});
```

If an Embed needs no AI-specific semantics, do not add or register an Agent
declaration. If it should be understandable but not generatable, declare the
capability without `insert`.

### Behavior Changes

- `embedKey` is the canonical primitive value/attributes contract. A same-key
  converter override is renderer-only and must preserve that data shape.
- Agent object inserts require exactly one installed key and must validate the
  capability's complete value/attributes schemas. An Embed consumes one model
  offset.
- Agent `retain + attributes` accepts canonical general text formatting only;
  semantic Embed changes use delete-one plus a separately validated insert.
- Built-in `mention`, `shape`, and `word-art` are understanding-only by
  default. Generic range deletion can still remove them; the missing insert
  grant prevents fabrication, not ordinary deletion.

## Unreleased — 2026-08-28 — Weather anchor materialization

**Severity**: minor

**What changed**: BlockCraft now exports `DocWeatherService`,
`DOC_WEATHER_SERVICE_TOKEN`, `DocWeatherQuery`, and `DocWeatherData`. Weather
blocks resolve the service from `doc.injector`, request current data for the
`live` anchor, request the configured ISO date for fixed anchors, and persist a
successful fixed result to `props.frozen` through Yjs when writable. The generic
`DYNAMIC_MATERIAL_DATA` weather port remains as a deprecated compatibility API
but is no longer consumed by the built-in weather block.

**Why**: fixed and live weather previously rendered the same current value and
fixed results existed only in component memory, so reopening a document could
change a supposedly creation-day card.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-block.md`
- `MIGRATIONS.md`

### New APIs / Features

- `DocWeatherService`
- `DOC_WEATHER_SERVICE_TOKEN`
- `DocWeatherQuery` with optional `date`
- `DocWeatherData` and `DocWeatherTone`

### Migration Recipe

Replace the generic dynamic-material weather port with a Doc-injected service:

```typescript
// before
{ provide: DYNAMIC_MATERIAL_DATA, useClass: MyDynamicMaterialData }

// after
{ provide: DOC_WEATHER_SERVICE_TOKEN, useClass: MyDocWeatherService }

class MyDocWeatherService extends DocWeatherService {
  override query = (request?: DocWeatherQuery, signal?: AbortSignal) =>
    request?.date
      ? history(request.date, signal)
      : current(signal)
}
```

### Behavior Changes

- Template draft projections still perform no weather request.
- Fixed ISO-date weather is persisted only when the block is writable; readonly
  views render the requested value without mutating the document.
- Live weather remains runtime-only and ignores legacy `props.frozen`.

## Unreleased — 2026-08-27 — Block-owned Agent capability contracts

**Severity**: minor

**What changed**: Block Agent semantics are now an additive public editor
contract. Built-in declarations moved from one `blockcraft-agent` table into
the owning `blocks/<block>/agent/` directories and are exposed through one
aggregation-only export. External Block packages can use the same declaration
shape and let the host register it with `blockcraft-agent`.

**Why**: Schema metadata explains rendering and tree validity, but it does not
describe safe model generation parameters or Agent-writable props. Keeping the
AI contract beside the Block makes those rules ship and evolve with external
Block code without creating a reverse dependency from `@ccc/blockcraft` to
`blockcraft-agent`.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-app.md`
- `MIGRATIONS.md`

### New APIs / Features

- `BlockAgentActionEffect`
- `BlockAgentCapabilityAction`
- `BlockAgentCapabilityDefinition`
- `defineBlockAgentCapability()`
- `BLOCKCRAFT_BUILTIN_BLOCK_AGENT_CAPABILITIES`
- Built-in Block-owned `*_BLOCK_AGENT_CAPABILITY` exports

### Migration Recipe

Existing Blocks that do not need AI-specific understanding require no change.
For an opt-in external Block, move its declaration beside the Block and export
it; the host remains responsible for registration:

```typescript
// before: host-only inline declaration
const extension = {
  id: "acme.blocks",
  version: "1",
  description: "ACME Blocks",
  capabilities: [
    {
      id: "acme.block.card",
      kind: "block",
      flavour: "acme-card",
      title: "Card",
      description: "ACME card",
    },
  ],
};

// after: blocks/acme-card/agent/index.ts
export const ACME_CARD_AGENT_CAPABILITY = defineBlockAgentCapability({
  id: "acme.block.card",
  kind: "block",
  flavour: "acme-card",
  schemaVersion: 1,
  title: "Card",
  description: "ACME card",
});

// host composition
const extension = {
  id: "acme.blocks",
  version: "1",
  description: "ACME Blocks",
  capabilities: [ACME_CARD_AGENT_CAPABILITY],
};
```

### Behavior Changes

- Schema registration by itself still does not grant Agent creation or prop
  writes. Missing `createParameters` and `writableProps` fail closed.
- An external declaration is discoverable only after the host registers it.
- Built-in runtime capability semantics are unchanged; their source of truth is
  now the owning Block directory.

## Unreleased — 2026-08-28 — Text-box callout adjustment contract

**Severity**: minor

**What changed**: `TextBoxBlockProps` and `NormalizedTextBoxBlockProps` now
accept optional `adjustments: Record<string, number>`. Text-box callout geometry
uses the same `tailX` / `tailY` projection as Shape in the live editor, preset
picker and Snapshot Viewer. The callout projection now selects the nearest
frame edge, so top, right, bottom and left tails keep their intended direction
and move the editable text-safe inset to that edge.

**Why**: the gallery prototype used presentation-only `tail` and `leader`
fields. Persisting only `shape` silently discarded those values and made
several distinct bubble styles render with the same default lower-left tail.

**Affected ai-skills files**:

- `blockcraft-block.md`
- `MIGRATIONS.md`

### New APIs / Features

- `TextBoxBlockProps.adjustments?: ShapeAdjustmentValues | null`
- `NormalizedTextBoxBlockProps.adjustments?: ShapeAdjustmentValues`

### Migration Recipe

Store callout direction through canonical numeric adjustments rather than
prototype-only strings:

```typescript
// before: ignored by the TextBox normalizer
const prototypePreset = { shape: "wedge-round-callout", tail: "top-left" };

// after: persisted and rendered by every TextBox projection
const snapshot = TextBoxBlockSchema.createSnapshot("正文", {
  shape: "wedge-round-callout",
  adjustments: { tailX: 170, tailY: 0 },
});
```

### Behavior Changes

- Existing text boxes without `adjustments` keep the default lower-left tail.
- Adjusted callout paths and their text-safe insets now match between the live
  editor, preset thumbnail and Snapshot Viewer.
- Gallery leader-line callouts remain registry artwork because one closed
  callout Shape cannot represent a separate box and leader line.

## Unreleased — 2026-08-27 — Text-box gallery replacement

**Severity**: major

**What changed**: the bundled text-box preset catalog was replaced wholesale
with 58 Word-inspired single-object styles in ten categories. The picker now
uses `CsTabsComponent` / `CsTabComponent`; only its category row scrolls, while
the style grid expands without vertical clipping.

**Why**: the former three groups were visually repetitive and mixed decorative
bitmap silhouettes with editable callout semantics. The new catalog separates
shape geometry, surface ornament and text styling, and includes real editable
callout shapes plus explicit vertical presets.

**Affected ai-skills files**:

- `blockcraft-block.md`
- `blockcraft-toolbar.md`
- `blockcraft-plugins-formatting.md`
- `blockcraft-plugins-toolbar.md`
- `MIGRATIONS.md`

### Breaking Changes

- Category ids `outline` and `rect` were removed. The new ids are `office`,
  `quote`, `sidebar`, `editorial`, `shape`, `bubble`, `note`, `culture`,
  `material` and `vertical`.
- Preset ids `classic`, `no-fill`, `outline-r-*`, `rect-r-*` and `bubble-r-*`
  are not retained. Unknown ids resolve to `office-simple`.

### Migration Recipe

Replace any hard-coded old preset/category ids with a new gallery id, or derive
choices from `TEXT_BOX_PRESETS` and `TEXT_BOX_PRESET_CATEGORIES` at runtime.

### Behavior Changes

- The picker renders ten `cs-tab` panes instead of a segmented three-way
  switch.
- The tab navigation is horizontally scrollable; the picker content itself is
  not a scroll container.

## Unreleased — 2026-08-27 — Scoped revision Diff writes

**Severity**: minor

**What changed**: `DocumentRevisionManager.runAsRevision()` can now attribute a
synchronous programmatic mutation set to one actor and review group without
enabling global revision tracking. Nested structural replacement grouping
reuses the outer scoped group.

**Why**: Document agents and other programmatic producers need to show changes
as in-document Revision Diff first, then let users accept or reject them,
without causing subsequent manual editing to enter track-changes mode.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-input.md`
- `blockcraft-data.md`
- `MIGRATIONS.md`

### New APIs / Features

- `RevisionWriteScopeOptions`
- `doc.revisions.runAsRevision(actor, callback, {groupId?})`

### Migration Recipe

No existing consumer changes are required. Programmatic writers that previously
temporarily toggled global mode can use the scoped API:

```typescript
// before: changes global state observed by the editor UI and later input
doc.revisions.setActor(agentActor);
doc.revisions.setMode("track");
applyAgentOperations();
doc.revisions.setMode("off");

// after: creates one visible review Diff and restores prior state
doc.revisions.runAsRevision(agentActor, applyAgentOperations, {
  groupId: agentRequestId,
});
```

### Behavior Changes

- `doc.revisions.isTracking` is also true inside `runAsRevision()` while
  `mode$` and `mode` retain their previous values.
- The callback is synchronous. Operations outside Revision v1 continue through
  their normal Yjs/Undo path without creating a partial Diff. Agent delivery
  must not reject or omit those operations merely because they have no Diff
  styling; mixed results execute completely, and review decisions apply only to
  the represented revision records.

## Unreleased — 2026-08-27 — Unified object format domain

**Severity**: major

**What changed**: Shape, TextBox and WordArt now share atomic object-format
sections, the model-only `doc.objectFormat` manager, Schema `objectFormat`
capabilities and one `ObjectFormatToolbarPlugin`. HTML uses bounded
`data-bc-object-*` metadata and Snapshot Viewer/inline/print paths consume the
same normalized values.

**Why**: The former blocks and four object toolbars encoded fill, outline,
effects, text and frame geometry differently. Mixed selection, predictable
Undo, shared rendering and Word-like customization could not be implemented
without one domain contract.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-adapter.md`
- `blockcraft-app.md`
- `blockcraft-block.md`
- `blockcraft-data.md`
- `blockcraft-embed.md`
- `blockcraft-plugin.md`
- `blockcraft-plugins-formatting.md`
- `blockcraft-plugins-ref.md`
- `blockcraft-plugins-toolbar.md`
- `blockcraft-plugins-util.md`
- `blockcraft-selection.md`
- `blockcraft-test.md`
- `blockcraft-toolbar.md`
- `MIGRATIONS.md`

### Breaking Changes

- Removed public exports and bundled registration for `ShapeToolbarPlugin`,
  `TextBoxToolbarPlugin`, `WordArtToolbarPlugin`, `ObjectGroupToolbarPlugin`
  and their public Action/Component contracts.
- Shape/TextBox/WordArt persist readable compact keys
  `lockRatio/shape/fill/outline/effects/textFrame/textStyle`. Each structured section is one
  primitive-only record value, not a JSON string or nested Y.Map. Old style
  fields and old HTML attributes are not migrated; invalid/missing sections
  resolve to Schema defaults without throwing.
- HTML export/import now uses bounded semantic `data-bc-object-*` metadata.
  TextBox catalog artwork is separate `data-bc-object-artwork`; it never
  masquerades as a user picture fill.

### New APIs / Features

- `BlockObjectFormatProps`, `ObjectPaint`, `ObjectLine`, `ObjectEffects`,
  `ObjectTextFrame`, `ObjectTextStyle`, `ObjectFormatPatch` and normalization/
  compact storage helpers.
- `IBlockSchemaOptions.metadata.objectFormat` and
  `BlockObjectFormatCapability` declare geometry, Shape, picture fill, arrow,
  text-frame and rich-default/uniform-text support.
- `BlockCraftDoc.objectFormat: BlockObjectFormatManager` provides DOM-free
  normalized reads, mixed values, capability intersections, stable selection
  validation and single-transaction batch writes.
- `ObjectFormatToolbarPlugin` owns single/mixed object selection while reusing
  the established side-aware 42px quick rail and responsive 288px secondary card.
- WordArt adds deterministic `arch-up`, `arch-down`, `circle` and `wave`
  projections while retaining a real plain-text editor during editing.

### Migration Recipe

```typescript
// before
new ShapeToolbarPlugin();
block.updateProps({ fillColor: "#4857E2", strokeWidth: 2 });

// after: bundled capabilities already register this plugin
new ObjectFormatToolbarPlugin();
doc.objectFormat.updateSelection([block.id], {
  shapeFill: { ...DEFAULT_OBJECT_PAINT, color: "#4857E2" },
  shapeOutline: { ...DEFAULT_OBJECT_LINE, width: 2 },
});
```

Custom object Schemas must opt in with `metadata.objectFormat`; store sections
through the matching `storeObject*()` helpers. The resulting shallow records
contain primitives only and are each assigned as one top-level Yjs prop.

### Behavior Changes

- Reset deletes one format section and falls back to that Schema's default;
  explicit `none` fill/outline stays distinct from reset.
- Mixed-selection writes revalidate stable IDs, skip locked targets with user
  feedback and fail closed if selection/targets drift before the transaction.
- Shape catalog `textInsets` establish the safe text region first; user
  `textFrame.margins` are then added inward. External text-wrap distances and
  Word tight/through contour wrapping are not introduced.
- Object selection and text editing keep the established interaction contract:
  Shape shell clicks select the whole object, text surfaces keep their native
  editing path, explicit object handles select/move, and Escape returns from
  object text to the whole object. Selection opens only the compact iconfont
  rail; the established 288px secondary card opens after the user chooses a rail group.
- The unified rail and panel use CSES UI Button, Tooltip, Select, Input,
  InputNumber, ColorPicker, Slider and Switch controls. BlockCraft
  retains only Overlay ownership, iconfont glyphs and editor-specific layout;
  paint/outline sliders preview during movement and create one model write on
  completion. Shadow/glow controls preview a complete local draft; only the
  explicit Apply action writes the whole `effects` or `textStyle` record once, while Cancel
  restores the current model projection without a Yjs write.
- The responsive floating panel omits the size/properties rail entry. Layout,
  page alignment and hierarchy remain available for one or multiple objects;
  object alignment, distribution and grouping appear only for multi-selection.
  Shape uses one CSES segmented tab strip for Fill/Outline/Change Shape/Effects;
  Text uses one for Text Frame/Typography/Appearance, with only one content area
  visible at a time. Font selection is a searchable CSES Select backed by the
  shared font catalogs and persists the bounded CSS stack used by Shape,
  TextBox and WordArt. Active tab content has no trailing divider and the UI
  exposes no per-section Reset action. Shape and text fill reuse the established
  `ShapeFillPanelComponent`; a CSES Select switches fill mode and reveals only
  its matching tools. The preset grid, start/end color pickers and angle control
  adapt to one atomic `ObjectPaint`, while picture details and opacity remain in
  the owning unified card. Internal `bc:` preset artwork is never echoed as a
  user URL; fit, position and picture opacity stay hidden until the user sets a
  URL or uploads an image. The UI no longer exposes text-frame wrap-inside,
  rotate-with-object or auto-grow toggles, while their normalized data fields
  remain supported programmatically.
- Secondary cards omit redundant title/description headers. Format cards remain
  288px; the layout card is 228px and uses compact CSES actions with icons above
  visible one- or two-line labels plus tooltips. A common current layout mode is visibly active, while mixed layout
  selections show no false active state. Margin steppers use the CSES small
  control with a locally reduced compact height.
- The unified data/actions do not replace the prior two-level toolbar shell.
  The shell retains center-first right/left connected positions, side flipping,
  `--bc-float-toolbar-*` theme tokens, RAF geometry updates and toolbar/CSES
  sub-overlay focus ownership, including the pointer-to-focus grace interval.
- Focused inputs, sliders and steppers no longer close the object toolbar when
  the browser temporarily detaches the editor Selection. The Plugin uses
  `allowDetachedSelection` only after proving that focus belongs to its panel or
  owned CSES child overlay; any different non-empty selection still fails closed.
- The same toolbar-owned focus gap retains the object's existing selected
  outline and resize handles. Closing the toolbar removes only chrome retained
  by the toolbar and never steals focus from its input controls. Retention now
  begins on the first owned pointerdown and reprojects after that synchronous
  selection broadcast, so the first rail click does not flash the chrome away.
- Fixed-toolbar TextBox and WordArt preset galleries now resolve canonical
  `fill`/`outline`/`textFrame`/`textStyle` sections at their catalog
  boundary. Their previews and inserted objects therefore share the same
  normalized presentation instead of falling back to black or one default
  WordArt style after removal of legacy style fields.
- Shape/text effects, line options, text-frame fields, gradient stops, shared
  font selection and Transform controls emit canonical section patches through
  the same Manager path; WordArt presentation resolves the canonical shared
  font stack instead of silently falling back to its old font id.

## Unreleased — 2026-08-26 — Resumable flow and paginated presentation

**Severity**: minor

**What changed**: `PresentationController` now exposes the layout-independent
`canResume` getter and `resume()` command. Leaving fullscreen preserves the
current flow slide or paginated paper-sheet index; `destroy()` still permanently
clears the complete presentation session.

**Why**: The previous host integration inferred history from the controller's
private flow-only `pages` array, so paginated presentations could not offer the
same continue action and normal teardown also discarded the saved position.

**Affected ai-skills files**:

- `blockcraft-plugins-util.md`
- `MIGRATIONS.md`

### New APIs / Features

- `PresentationController.canResume: boolean`
- `PresentationController.resume(): boolean`

### Migration Recipe

Hosts should stop inspecting or invoking private controller members:

```typescript
// before: flow-only and unsupported
const pages = (controller as any).pages;
if (pages?.length) (controller as any).renderPage(savedIndex);

// after: works for flow and pagination
if (controller.canResume) controller.resume();
```

### Behavior Changes

- Control-bar exit, Escape, and browser fullscreen exit preserve presentation
  progress. Explicit `destroy()` remains the final cleanup boundary and resets
  the saved page.

## v0.7.2 — 2026-08-25 — Root-flow object-group gap cursor

**Severity**: patch

**What changed**: An `object-group` in root-flow top-bottom mode now mounts the
standard before/after gap anchors used by other flow container blocks. Whole-
group selection consequently retains a native keyboard focus anchor.

**Why**: Object groups were excluded by flavour even after leaving the absolute
placement plane, so their root-flow representation could be selected visually
but did not support gap cursors or the normal selected-block keyboard path.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-selection.md`
- `MIGRATIONS.md`

### Behavior Changes

- Root-flow top-bottom object groups accept before/after gap cursors and selected-
  block keyboard events. Absolute object groups and every member inside an
  object group remain ineligible for gap cursors.

## v0.7.1 — 2026-08-25 — Shape text paste is plain text only

**Severity**: patch

**What changed**: Schema metadata adds `pastePlainTextOnly?: boolean`. The
built-in `shape-text` child enables it without enabling `plainTextOnly`.
Shape creation and HTML import retain formatting attributes on text inserts but
drop non-break inline embeds; paste reads `text/plain` before attempting any
rich clipboard parser.

**Why**: Shape labels must not import structured clipboard content, but users
still need to apply font, size, color and other character formatting manually.
Paste policy and formatting capability are separate concerns.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-plugins-toolbar.md`
- `MIGRATIONS.md`

### New APIs / Features

- `IBlockSchemaOptions.metadata.pastePlainTextOnly?: boolean` opts a
  formattable editable block into text-only clipboard ingestion.

### Behavior Changes

- Formatting commands continue to apply to `shape-text`; pasted formatting and
  inline embeds do not.
- The first Ctrl/Cmd+A inside a closed container with one direct editable child
  now selects that child's full text range. Shape-text Delete and paste remain
  text operations; a repeated shortcut can still promote to the container.
- Pasting HTML, Markdown, internal BlockCraft snapshots or files into active
  shape text inserts only the clipboard's `text/plain` value.
- `ShapeBlockSchema.createSnapshot()` and `ShapeTextBlockSchema.createSnapshot()`
  keep string content, text formatting attributes and line breaks but discard
  non-break embeds from supplied Delta input.

## v0.7.0 — 2026-08-25 — Revision / track-changes domain

**Severity**: minor

**What changed**: BlockCraft adds a document-owned Revision domain for
non-destructive text and structural change tracking, append-only collaborative
review decisions, deterministic conflict projection, complete document
snapshots, checkpoint compaction, a headless review Plugin, optional reusable
review UI and revision theme tokens.

**Why**: Hosts need Word-like track changes that converges for offline authors
and reviewers without moving authentication, authorization or synchronization
policy into the editor.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-input.md`
- `blockcraft-inline.md`
- `blockcraft-selection.md`
- `blockcraft-data.md`
- `blockcraft-test.md`
- `blockcraft-theme.md`
- `blockcraft-plugin.md`
- `blockcraft-plugins-ref.md`
- `blockcraft-plugins-util.md`
- `blockcraft-toolbar.md`
- `MIGRATIONS.md`

### New APIs / Features

- `RevisionMode`, `RevisionViewMode`, `RevisionActorSnapshot`,
  `RevisionRecord`, `RevisionDecision`, `RevisionStatus`,
  `RevisionOverlapConflict`, `RevisionCheckpoint`, related query/state/error
  contracts, and `BlockCraftDocumentSnapshot`
- `DocConfig.revision` and `doc.revisions` with actor/mode/view queries,
  accept/reject/redecide/batch commands, `resolveOverlap()`, incremental
  `change$` / `listGroup()`, `readRevisionContent()`,
  `projectFinalSnapshot()` and `compactResolved()`
- `BlockCraftDoc.initByDocumentSnapshot()` and
  `BlockCraftDoc.exportDocumentSnapshot()`
- `RevisionToolbarComponent`, `RevisionReviewPopoverComponent`,
  `RevisionReviewPanelComponent`, `RevisionReviewUiController` and the
  `RevisionReviewIntent` / `RevisionReviewPopoverIntent` UI contracts. The
  overall panel shows content-sized comment-style cards (exact fragments clamp
  to two lines) for mounted document revision anchors, follows the document
  scroller, clips horizontal overflow and owns
  card-local iconfont navigation/decision controls with tooltips. Its default
  “待处理” queue drops accepted/rejected cards immediately after the headless
  state update; those records remain available only under the explicit
  “已处理” history filter for redecision. Structural
  overlaps are focused one at a time and identify both choices by actor,
  revision type, time and exact fragment before emitting `resolve-overlap`,
  instead of exposing ambiguous “former/latter” actions. The compact
  popover shows actor identity, revision time and “接收修订 / 拒绝修订” icon
  actions (emitting `keep` / `revert` intents); the
  controller reveals offscreen targets with a stable block ID and one targeted
  block view lease
- `RevisionReviewPlugin`, `RevisionReviewState`, `RevisionReviewItem` and
  related query/navigation/content contracts, including `readContent()`. The
  bundled capability factory returns its fresh instance as
  `revisionReviewPlugin`; the Plugin is headless and refreshes only affected
  revision groups
- `DocExportManager.exportToHtml()`; JSON/HTML/Markdown/PDF/print clean exports
  use `doc.revisions.projectFinalSnapshot()`
- `--bc-revision-*` theme variables and `data-bc-revision-*` DOM hooks
- Absolute object selections support native BlockCraft Ctrl/Cmd+C/V cloning
  and clipboard-independent Ctrl/Cmd+D duplication.

### Migration Recipe

Existing consumers require no change. Content-only persistence remains valid:

```typescript
const content = doc.exportSnapshot();
doc.initBySnapshot(content!, container);
```

Hosts that enable revisions must persist the complete document instead:

```typescript
const doc = new BlockCraftDoc({
  ...config,
  revision: { actor: { actorId: currentUser.id }, mode: "off" },
});

doc.initByDocumentSnapshot(await loadCompleteDocument(), container);
await saveCompleteDocument(doc.exportDocumentSnapshot());
```

Authorization still belongs to the host. Only call review commands after the
host has granted the action; BlockCraft validates revision state, not roles.

### Behavior Changes

- Enabling tracking without a valid `actorId` throws instead of creating an
  anonymous change.
- Final projection and clean export throw `RevisionConflictError` while an
  opposite decision head or structural overlap is active.
- Content Undo/Redo includes revision records but not review decisions.
- Revision mode v1 does not attribute format revisions, inline-object Delta,
  table row/column or cell-structure edits, block/object movement, object
  geometry or cross-container structure. Those operations remain enabled and
  use their normal Yjs/Undo path without creating a Diff; composite fallbacks
  bypass tracking for the entire mutation so no partial revision is left.
- Later inline edits may cross existing text revisions. Destructive ranges are
  split by active dependency boundaries and kept in one review group, so an
  outer insertion decision cannot absorb adjacent original text. Insert ranges
  are boundary-tight while same-author resizing explicitly updates their
  targets. Repeating a same-author pending/accepted text or whole-block deletion
  reuses the active record, while an extension records only uncovered content;
  rejected proposals can be made again and different authors retain independent
  attribution/decisions. Code-block syntax highlighting preserves the same temporary
  revision attribution and yields foreground/background painting to revision
  theme colors while a token is visibly pending or conflicted.
- Revision-only presentation changes invalidate affected pagination roots, and
  bundled asynchronous Inline renderers replay any page-gap projection they
  revoke. Hidden resolved blocks contribute neither border-box height nor
  authored trailing margin. `captureStableLayout()` continues to expose the
  exact live markup layout, while clean print/PDF never reuses that geometry
  while revision records remain.
- Absolute positioned blocks use external solid/dashed/double revision
  outlines without changing their persisted under/over stacking layer.
- Root `placement-layout` nodes never receive whole-block revision attribution.
  The first absolute-object insert records and paints the actual object child,
  matching later inserts, replacements and deletions.
- Pasting a native BlockCraft object snapshot or pressing Ctrl/Cmd+D while an
  absolute object set is selected creates fresh unlocked IDs, offsets each
  top-level copy by 12px on both axes and selects the inserted copies. Plain
  text and general HTML remain isolated from the object-owned input path.

## v0.6.1 — 2026-08-25 — Mermaid validation and object drawing boundary

**Severity**: patch

**What changed**: The built-in `mermaid` Schema now declares its generated
`mermaid-textarea` child through `metadata.includeChildren`. The BlockCraft
model-first child validator can therefore validate Mermaid snapshots produced
by `MermaidBlockSchema.createSnapshot(mode, source)`. Shape, TextBox and WordArt
drag creation now uses the configured `doc.scrollContainer` viewport as its
drawing and clamping boundary instead of the root block box.

**Why**: Mermaid already creates an editable source child internally, but its
Schema metadata omitted that relationship. Agent-created Mermaid snapshots were
valid at runtime yet were rejected before insertion as invalid snapshots. The
root box also prevented users from drawing objects across the editor's complete
scroll viewport.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-plugins-formatting.md`
- `MIGRATIONS.md`

### Behavior Changes

- `doc.canInsertChild()` and model-first snapshot validation now recognize
  `mermaid-textarea` as the valid child of a `mermaid` block. Hosts should still
  create the outer `mermaid` block and let its Schema generate the source child.
- The fixed toolbar's one-shot Shape, TextBox and WordArt drawing layer and
  committed rectangle are constrained to `doc.scrollContainer`. Hosts with a
  custom scroll viewport should ensure it is the intended object-creation area.

## v0.6.0 — 2026-08-24 — Canonical dynamic blocks and template draft projection

**Severity**: minor

**What changed**: BlockCraft now exports the canonical `weather`, `date-card`,
and `person-card` void-block schemas and their presentation helpers. Template
authors can keep unresolved configuration in namespaced `draft:*` block meta,
project it for editing, and materialize it into real props when a host creates a
normal document. New-block drag data can carry initial metadata, and dynamic
weather data is provided through the optional `DYNAMIC_MATERIAL_DATA` host port.

**Why**: Template editing and normal documents need one stable flavour family.
Keeping template-only choices in meta avoids parallel `template-*` schemas,
while preserving the host boundary for authentication and business data.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `MIGRATIONS.md`

### New APIs / Features

- `WeatherBlockSchema`, `DateCardBlockSchema`, and `PersonCardBlockSchema`
- `DYNAMIC_MATERIAL_DATA` and `DynamicMaterialDataPort`
- `draftPropMetaKey()`, `readDraftProp()`, `projectDraftProps()`, and
  `hasDraftProps()`
- `InternalDragData.initMeta?: Record<string, unknown>`

### Migration Recipe

Hosts should stop registering parallel template-only schemas. While editing a
template, store unresolved choices in block meta and pass them during drag:

```typescript
dragController.startDrag(event, {
  kind: "new-block",
  flavour: "date-card",
  initMeta: {
    [draftPropMetaKey("style")]: "calendar",
  },
});
```

When creating a normal document, resolve each `draft:*` entry into its matching
real prop and delete the consumed meta key. Geometry and placement stay in real
props in both states. Existing persisted documents are not migrated by
BlockCraft.

### Behavior Changes

- The bundled schema set now includes `weather`, `date-card`, and `person-card`.
- Dynamic blocks project declared draft keys for display without mutating props.
- A dropped new-block snapshot merges `initMeta` before insertion.

## Unreleased — 2026-08-24 — Text-box and WordArt object focus affordances

**Severity**: minor

**What changed**: `BlockSelectionInteractionCapability` adds the optional
`escapeToFrame: 'always' | 'absolute'` field, independently controlling the
Escape transition from a direct editable child to whole-frame selection. The
built-in `text-box` enables it in every placement and adds a top object handle
that selects and moves the frame without intercepting text editing. Editable
`word-art` now declares both transitions as `always`, uses the same compact
handle, and limits its toolbar/resizer chrome to whole-object selection.
Omitting the new field preserves the existing `editingBoundary` Escape policy.

**Why**: text-box and WordArt content should remain one-click editable, but
relying on thin invisible frame hit bands made whole-object focus difficult.
Both object types need the same discoverable select/move path without restoring
the distracting editing-state outline and transform chrome.

**Affected ai-skills files**:

- `blockcraft.md` (Selection quick reference)
- `blockcraft-block.md` (Schema interaction field and object declarations)
- `blockcraft-selection.md` (independent Escape transition policy)
- `blockcraft-plugins-toolbar.md` (text-box and WordArt handle ownership)
- `blockcraft-theme.md` (shared handle and WordArt object-state classes)

### New APIs / Features

- `BlockSelectionInteractionCapability.escapeToFrame?: 'always' | 'absolute'`
- `.text-box-block__object-handle` is the built-in text-box select/move
  affordance.
- `.word-art-block__object-handle` is the matching WordArt select/move
  affordance.
- `.word-art-block--object-selected` is the bundled WordArt whole-object chrome
  hook. Do not use `.focused` to infer WordArt object mode.

### Migration Recipe

Existing Blocks require no change. Custom selectable containers that want
Escape to select the frame without also changing Enter or double-click entry
can declare the capabilities independently:

```typescript
metadata: {
  selectionInteraction: {
    frame: 'selectable',
    escapeToFrame: 'always',
    editingBoundary: 'absolute',
  },
}
```

### Behavior Changes

- A collapsed caret in a direct editable child of the built-in text box now
  returns to whole-text-box selection on Escape in both relative and absolute
  placement.
- Hovering the text box, focusing one of its descendants, or using a
  hover-less pointer surface reveals the top object handle. No editing-state
  frame outline is added.
- Clicking or dragging the handle selects the text box first; drag routing
  remains placement-aware through the existing object movement controllers.
- Editable WordArt now uses the same object/edit split: its compact handle
  selects/moves the object, core Selection handles Enter/Escape, and a text
  caret or range closes the object toolbar and hides resize/rotation chrome.
- TextBox WordArt presets preserve the current text size (or the neutral 16px
  inherited size) instead of importing the standalone preset's display size.
- TextBox and WordArt handles are both 24×14 and straddle the top frame edge so
  they remain real hit targets inside a contenteditable root. No editing-state
  frame outline is added.
- WordArt toolbar-owned pointer/focus transitions keep the rail and format card
  alive while native selection settles; the 288px secondary cards size to
  their active content without an internal scrollbar.

## Unreleased — 2026-08-24 — text-box picture-fill controls

**Severity**: minor

**What changed**: `TextBoxToolbarPlugin` now accepts a validated `http(s)`
image link in the text-box picture-fill controls, alongside the existing local
upload flow. It also exposes horizontal and vertical percentage-position
sliders backed by the existing `bgx/bgy` props. The controls keep the compact
surface contract used by live rendering, Snapshot Viewer, HTML export and
print/PDF.

**Why**: externally hosted images should not need to be downloaded and uploaded
again before they can be used as a text-box background.

**Affected ai-skills files**:

- `blockcraft-plugins-toolbar.md` (picture-fill input behavior)

### New APIs / Features

- The built-in text-box shape panel exposes an `http(s)` background-image link
  input with apply-button and Enter-key submission.
- Non-stretched custom images expose 0–100 horizontal and vertical position
  sliders; 50/50 is centered.

### Migration Recipe

No call-site or stored-document migration is required. Existing `bgi` values
already use the same URL contract.

### Behavior Changes

- Invalid or empty link values are not written to the document.
- Applied links are trimmed before one `update-props` action writes `bgi`.
- Position slider movement remains local and writes `bgx` or `bgy` once when
  the interaction completes.

## Unreleased — 2026-08-23 — Placement-aware frame selection

**Severity**: minor

**What changed**: Block Schema metadata can now resolve `selectionScope`
statically or by placement with `{ relative, absolute }`. It also adds a
structured `selectionInteraction` capability that independently declares a
selectable frame and an `always` or `absolute` frame/child editing boundary.
Core Selection owns those capabilities and placement-sensitive keyboard
boundaries. The built-in `text-box` uses a transparent scope and no editing
boundary in relative flow, matching Mermaid text behavior; in absolute
placement it becomes a closed container. `TextBoxToolbarPlugin` retains only
toolbar, resize and move-gesture ownership. Descendant-rendered frame borders
can now declare their precise Selection-owned hit region with
`data-bc-selection-interaction-frame`.

**Why**: a flow text box is part of the document's reading/editing stream and
must behave like Mermaid for caret, word selection, IME, arrows and Ctrl/Cmd+A.
Only an absolutely placed text box is an isolated editing object. Expressing
that distinction in Schema and resolving it through Selection/Placement avoids
both flavour checks and duplicated Plugin state machines.

**Affected ai-skills files**:

- `blockcraft.md` (Selection quick reference)
- `blockcraft-block.md` (Schema field and TextBox declaration)
- `blockcraft-selection.md` (frame, keyboard and placement policy)
- `blockcraft-plugins-toolbar.md` (TextBox Plugin ownership boundary)

### New APIs / Features

- `BlockPlacementSelectionScopeMetadata`
- `BlockSelectionScopeCapability`
- `BlockSelectionInteractionCapability`
- `IBlockSchemaOptions.metadata.selectionScope` accepts either a static scope
  or `{ relative, absolute }`.
- `IBlockSchemaOptions.metadata.selectionInteraction` accepts
  `BlockSelectionInteractionCapability`.

### Migration Recipe

Existing Blocks require no change. Custom selectable containers can remove
their flavour-specific frame and keyboard handlers and declare:

```typescript
metadata: {
  selectionScope: {
    relative: 'transparent',
    absolute: 'container',
  },
  selectionInteraction: {
    frame: 'selectable',
    editingBoundary: 'absolute',
  },
}
```

When the visible frame is rendered below the Block host, mark only its border
hit plane; do not mark the editable surface:

```html
<path data-bc-selection-interaction-frame></path>
```

Use a static `selectionScope` or `editingBoundary: 'always'` when placement
should not change the behavior. Scope, frame selection and editing-boundary
transitions remain intentionally independent.

### Behavior Changes

- A direct relative or absolute text-box frame click selects the whole frame.
- Whole-frame selection applies the standard `.selected` presentation class;
  the built-in text box exposes a scale-stable transparent border hit band.
- A relative text box resolves to `transparent`: descendant caret, double-click,
  IME, Enter/Escape, arrows and Ctrl/Cmd+A follow ordinary document behavior,
  matching Mermaid.
- An absolute text box resolves to `container`; Enter/direct-frame double-click
  and Escape transition between frame and direct editable child through
  Selection, not `TextBoxToolbarPlugin`.
- Absolute edge arrows and repeated Ctrl/Cmd+A remain capped at the object.
- A new primary-pointer text gesture replaces a full-document Ctrl/Cmd+A range
  even when Chromium/WebKit transiently clears the native Range first.

## Unreleased — 2026-08-22 — demo mode follows the active document layout

**Severity**: minor

**What changed**: `DemoPresentationPlugin` now selects its presentation model
from the source document's active layout. A flow document keeps the existing
slide analyzer and optional synthetic cover. A document with an enabled
`PaginationPlugin` instead creates a complete isolated readonly snapshot Doc,
registers a fresh pagination plugin with the source page config and a visual
clone of its document header, and navigates the real `.bc-page-sheet` results.
Paginated presentation fits one sheet into its clipped viewport and translates
between sheets with a non-layout visual transform, without rewriting Snapshot
content or calculating a second set of manual slide breaks.
`PaginationPlugin.documentHeader` is now exposed as a
readonly getter so isolated renderers can construct their own DOM copy instead
of moving or reusing the live host element.

**Why**: flow slides and paper pagination have different page ownership rules.
Applying the flow analyzer or a fixed presentation scale to an already
paginated document changed wrapping, table fragmentation and page geometry,
making demo mode disagree with the authoring view.

**Affected ai-skills files**:

- `blockcraft-plugins-util.md` (layout selection, paginated demo behavior and PaginationPlugin API)

### New APIs / Features

- `PaginationPlugin.documentHeader` — returns the configured readonly
  `PaginationDocumentHeaderOptions`, if present, for isolated visual projections.
- Demo mode automatically reuses the active pagination configuration and real
  page sheets when the source `PaginationPlugin.enabled` is `true`.

### Migration Recipe

No call-site change is required. Keep the source pagination plugin enabled when
entering demo mode to present paper pages; disable it to use flow-slide analysis:

```typescript
pagination.enable();
doc.enterDemoMode(); // real paginated sheets

pagination.disable();
doc.enterDemoMode({ cover }); // existing flow-slide mode
```

### Behavior Changes

- `DemoConfig.cover` is intentionally ignored for paginated presentation,
  because injecting a synthetic page would change the source document's page
  breaks and first-page document-header geometry.
- `DemoConfig.viewScale` and its deprecated aliases continue to control flow
  presentation. Paginated presentation derives an independent fit-page scale
  from the real sheet and viewport dimensions.
- Only an enabled source `PaginationPlugin` selects paginated presentation;
  merely registering a disabled plugin leaves the existing flow behavior intact.
- Paginated presentation disables experimental sparse rendering. If the live
  sparse result still contains estimates, demo mode uses the complete exact
  readonly page result instead of preserving a transient mounted-window count.
  Startup now waits for the isolated pagination controller, forces an exact
  recompute, and verifies the current page plus two following pages against the
  same stable layout and mounted Block DOM before presentation or navigation is
  allowed. Later image/font changes invalidate that readiness for the next turn.
- The paginated viewport now uses the complete presentation stage. Its control
  bar exposes zoom out, percentage/fit-page and zoom in; keyboard and
  Ctrl/Cmd-wheel zoom are supported. Manual presentation zoom remains a local
  visual transform and does not recompute pagination or mutate the source Doc.
  A manually enlarged current sheet now expands an isolated scroll canvas, so
  its overflow can be panned on both axes without scrolling into another page.

## Unreleased — 2026-08-22 — demo mode uses uniform whole-page view scaling

**Severity**: minor

**What changed**: `DemoConfig` gained `viewScale`, which applies the existing
`DocumentViewScaleManager` to the complete readonly `.demo-root`. Demo mode now
copies the source `--bc-fs`, `--bc-lh` and `--bc-segments-gap` values unchanged,
projects compact root typography through the same normalizers as the authoring
root, keeps the flow surface fitted to the presentation stage's existing content
width, and inserts page Snapshots without rewriting table `colWidths`.
`fontScale` remains as a deprecated fallback alias for `viewScale` so existing
callers still receive the requested magnification, but its implementation now
scales the whole page instead of changing only `--bc-fs`. Explicit legacy
`lineHeightScale` and `segmentsGapScale` values remain supported as deprecated
pre-zoom compatibility corrections.

**Why**: changing the base font and a subset of spacing/table dimensions caused
presentation layout to reflow differently from the real document. Fixed-size
objects, table geometry, wrapping and block boundaries did not share one scale.
A single view scale preserves the document's relative geometry while leaving
presentation controls at screen size.

**Affected ai-skills files**:

- `blockcraft-plugins-util.md` (DemoPresentationPlugin configuration and scaling contract)

### Deprecations

- `DemoConfig.fontScale` is a deprecated alias for `viewScale` (no removal date).
- `DemoConfig.lineHeightScale` and `DemoConfig.segmentsGapScale` are deprecated
  compatibility corrections (no removal date); new integrations should persist
  document typography/spacing instead.

### New APIs / Features

- `DemoConfig.viewScale?: number` — uniform whole-page presentation scale,
  default `1.5`, clamped by `DocumentViewScaleManager` to `0.5–2`.

### Migration Recipe

```typescript
// before: enlarged only typography and selected spacing/table dimensions
doc.enterDemoMode({ fontScale: 1.5 });

// after: enlarges the complete page through one normalized geometry scale
doc.enterDemoMode({ viewScale: 1.5 });
```

Existing `fontScale` calls continue to work as an alias. Remove explicit
`lineHeightScale` / `segmentsGapScale` when the presentation should exactly
match document layout proportions.

### Behavior Changes

- Default demo mode no longer rewrites `--bc-fs`, `--bc-lh`, block spacing or
  table `colWidths`; all page content is uniformly zoomed.
- The flow presentation root continues to fill the stage's content width; whole-
  page zoom does not narrow the visible slide or change the existing `10vw`
  presentation safe margins.
- Root document `ff/fs/lh/color` props now project onto the presentation root
  through the same safe normalization as the authoring root.

## Unreleased — 2026-08-21 — absolute objects align to the page plane; TextBox/Shape toolbars gain 页面对齐

**Severity**: minor

**What changed**: `BlockPlacementManager` gained a plane-relative alignment
command pair: `canAlignObjectsToPlane(blockIds, alignment?)` and
`alignObjectsToPlane(blockIds, alignment)` with the new
`BlockObjectPlaneAlignment` type (`'left' | 'horizontal-center' | 'right'`).
Unlike the existing `alignObjects()` (mutual alignment, minimum two objects),
the reference is the root placement plane itself: each object's rotation-aware
visual bounds snap independently to the plane's left edge, horizontal center
(`rootContentWidth / 2`) or right edge, so a single floating object is a valid
target. Only `position.x` is written, in one Yjs transaction; `y`, sizes,
responsive fields and `placementLayer` are untouched. The command requires the
same placement-layout parent and readonly rules as every alignment command plus
a measured plane width, so object-group members are excluded. The shared
`BLOCK_OBJECT_PLANE_ALIGNMENT_OPTIONS` catalog (`靠左 / 水平居中 / 靠右` with
`bc_align2left/center/right` icons) is exported for toolbar consumers. The
TextBox and Shape layout panels expose the command as their own labeled
**页面对齐** section of three inline buttons below 排列, disabled while
`canAlignObjectsToPlane()` is false (e.g. before the plane width is measured).
Both emit a new `plane-align` toolbar action; grouped members never see the
control.

**Why**: a floating text box or shape could only be positioned by hand-dragging;
there was no way to align it relative to the page (Word's align-to-page
left/center/right). Vertical page alignment is deliberately absent: in flow
view the plane height is the whole document, so top/middle/bottom-of-page has
no stable meaning.

**Affected ai-skills files**:

- `blockcraft.md` (Object Layout quick reference: plane alignment API)
- `blockcraft-plugins-toolbar.md` (TextBoxToolbarPlugin + ShapeToolbarPlugin 页面对齐 control)

### New APIs / Features

- `BlockPlacementManager.canAlignObjectsToPlane(blockIds, alignment?)`
- `BlockPlacementManager.alignObjectsToPlane(blockIds, alignment)`
- `BlockObjectPlaneAlignment` type and `BlockObjectPlaneAlignmentOption` interface
- `BLOCK_OBJECT_PLANE_ALIGNMENT_OPTIONS` exported catalog
- `plane-align` action on `TextBoxToolbarAction` / `ShapeToolbarAction`

### Migration Recipe

No action required — everything is additive. To align a floating object to the
page from host code:

```typescript
// before: only mutual multi-object alignment existed
doc.placement.alignObjects([aId, bId], "left"); // needs ≥ 2 objects

// after: one object aligns against the plane itself
doc.placement.alignObjectsToPlane([blockId], "horizontal-center");
```

## Unreleased — 2026-08-21 — Shape 填充支持线性渐变；形状工具条改为类目式面板

**Severity**: minor

**What changed**: `ShapeBlockProps` gained optional structured gradient-fill
fields — `fillType: 'solid' | 'linear-gradient'`, `gradientAngle`,
`gradientColors`, `gradientStops` — mirroring the WordArt fill contract. A
missing `fillType` still means solid, so existing documents render unchanged.
The shape block component and the inline shape Embed both render gradients as
per-instance SVG `<linearGradient>` defs; the HTML adapter round-trips the new
fields through `dataShapeFillType` / `dataShapeGradient*` attributes. The shape
toolbar was restructured from one long strip into the text-box/WordArt
rail-plus-panel form: rail entries 布局选项 / 形状样式 / 删除形状, with the
样式 panel embedding `ShapeFillPanelComponent` (纯色 palette / 渐变 preset
gallery `SHAPE_FILL_GRADIENT_PRESETS` + custom start/end color and angle),
填充透明度, and the 轮廓 controls (CSES palette color, width and line-style
radio rows); the 布局 panel holds 文字环绕, 排列 and 页面对齐. Fill changes
emit one atomic `fill-style` action; the old `fill-color` action stays
accepted but is `@deprecated`. The plugin anchors the toolbar right-top /
left-top beside the shape and feeds the `side` input from position changes.
Supporting change: the WordArt toolbar's
interaction-ownership check was extracted to the shared
`isObjectToolbarOwnedTarget()` / `hasOpenOwnedSubOverlay()` helpers in
`plugins/object-layout/object-toolbar-interaction.ts`, now also used by the
shape toolbar so panel interaction (including the stray `selectionchange`
fired when a panel with form controls mounts) no longer closes it.

**Why**: 模板场景需要 Word 式的形状渐变填充；长条工具条容不下渐变与
轮廓设置，遂对齐文本框/艺术字的类目式面板。同时修复面板/下拉交互中
杂散 selectionchange 丢选区导致工具条整体关闭的问题。

**Affected ai-skills files**:

- `blockcraft-block.md`（ShapeBlockProps 填充契约）
- `blockcraft-plugins-toolbar.md`（ShapeToolbarPlugin 类目式面板与填充）

### Deprecations

- `ShapeToolbarAction` 的 `{name: 'fill-color'}` 变体 `@deprecated`（无移除
  计划）；UI 改发 `{name: 'fill-style', value: ShapeFillChange}`。

### New APIs / Features

- `ShapeBlockProps.fillType / gradientAngle / gradientColors / gradientStops`
- `ShapeFillType`, `ShapeGradientFill`, `ShapeFillGradientPreset`,
  `DEFAULT_SHAPE_GRADIENT`, `SHAPE_FILL_GRADIENT_PRESETS`,
  `normalizeShapeGradient()`, `normalizeShapeGradientAngle()`,
  `shapeGradientToCss()`, `shapeGradientToSvgVector()`,
  `resolveShapeFillGradient()`（`blocks/shape-block` barrel 导出）
- `ShapeFillPanelComponent` / `ShapeFillChange` / `ShapeToolbarPanel` /
  `ShapeToolbarSide`（`plugins/shape-toolbar`；`ShapeToolbarComponent` 新增
  `side` input 与 `panelChange` output）
- `isObjectToolbarOwnedTarget()` / `hasOpenOwnedSubOverlay()`
  （`plugins/object-layout`）

### Migration Recipe

```typescript
// 写入渐变填充（一次事务）
block.updateProps({
  fillType: "linear-gradient",
  gradientAngle: 160,
  gradientColors: ["#26405E", "#58402E"],
  gradientStops: [0, 1],
});

// 回到纯色
block.updateProps({ fillType: "solid", fillColor: "#93C5FD" });
```

### Behavior Changes

- 形状工具条由横向长条改为侧边 rail + 面板（右上优先、左上回退），
  填充/透明度/轮廓收进「形状样式」面板，环绕/排列/页面对齐收进
  「布局选项」面板；`ShapeToolbarComponent` 不再渲染横向按钮条。
- 工具条面板交互期间（含面板挂载触发的杂散 selectionchange、取色器弹层
  抢占焦点把整块选中重算成同块 boundary 选区、或选区暂空）形状工具条
  不再自动关闭；选区离开当前形状或交互归属丢失时仍会关闭。

## Unreleased — 2026-08-20 — Snapshot viewer accepts host block renderers and inline embed views

**Severity**: minor

**What changed**: `SnapshotViewerOptions` gained two additive extension points.
`blockRenderers?: SnapshotBlockRenderer[]` prepends host renderers to the
builtin registry (first `canRender` wins; the generic fallback stays last), so
consumer-registered flavours no longer degrade to an empty block shell in
`bc-snapshot-viewer` / `createSnapshotRenderer`. `inlineEmbeds?: Record<string,
SnapshotInlineEmbedRenderer>` maps an embed insert key to a DOM view factory,
consulted before the builtin `latex`/`mention` views; a factory that throws
falls back to the generic embed chip. Both extension points apply on first
render and on incremental `update()` patches (the inline map is threaded
through every `renderInline` call site, including the c-element level delta
diff), and both flow through `createMarkdownStreamViewer({viewerOptions})`.
Supporting changes: the engine now stamps `data-block-id` / `data-node-type`
onto custom-rendered block roots when absent; `resolveChildContainer` resolves
unknown flavours through a new `data-bc-snapshot-children` attribute convention
so container-style custom renderers participate in child patching; the types
`SnapshotBlockRenderer`, `SnapshotInlineEmbedRenderer`, `SnapshotRenderContext`,
`SnapshotRenderResult`, `SnapshotEnhancementTask` and `MountedSnapshotNode` are
now exported from the package root.

**Why**: downstream template libraries render document previews with the
snapshot viewer, but their business materials (custom void blocks and inline
embeds registered in the editor) rendered as empty shells / plain-text chips
because the renderer registry was hardcoded. Options-based injection was chosen
over a global registration API (no shared mutable state, per-instance scoping)
and over mounting host Angular components (the viewer stays independent from
`BlockCraftDoc`, plugins and Yjs).

**Affected ai-skills files**:

- `blockcraft-app.md` (new "Extending the snapshot viewer with custom renderers" section)
- `blockcraft.md` (Snapshot Viewer quick-reference now shows the extension fields)

### New APIs / Features

- `SnapshotViewerOptions.blockRenderers?: SnapshotBlockRenderer[]`
- `SnapshotViewerOptions.inlineEmbeds?: Record<string, SnapshotInlineEmbedRenderer>`
- `SnapshotInlineEmbedRenderer` type (`(delta: DeltaInsertEmbed) => HTMLElement`)
- New package-root type exports: `SnapshotBlockRenderer`, `SnapshotRenderContext`,
  `SnapshotRenderResult`, `SnapshotEnhancementTask`, `MountedSnapshotNode`
- `data-bc-snapshot-children` attribute convention for container-style custom renderers

### Migration Recipe

No action required for existing consumers — both fields are optional and the
builtin registry is unchanged. To render custom materials in previews:

```typescript
// before: custom flavours fall through to the generic empty shell
const renderer = createSnapshotRenderer({ baseUrl });

// after: hosts inject their own renderers per viewer instance
const renderer = createSnapshotRenderer({
  baseUrl,
  blockRenderers: [weatherRenderer],
  inlineEmbeds: { person: personEmbedConverter.toView },
});
```

### Behavior Changes

- Block elements produced by custom renderers are stamped with
  `data-block-id` / `data-node-type` when the renderer did not set them.
  Builtin renderers already set both — no observable change without
  `blockRenderers`.
- `resolveChildContainer` now resolves the `[data-bc-snapshot-children]`
  marker whenever the builtin selector misses (previously unknown flavours
  returned `null` unconditionally) — including for custom renderers that
  override a builtin container flavour. Editable/void blocks skip the scan
  entirely, and a marker is only adopted when its nearest `[data-block-id]`
  ancestor is the block being resolved (no leaking a nested block's container
  into an unmarked ancestor). The marked container must hold only child-block
  elements. Builtin markup never carries the marker, so builtin blocks are
  unaffected.
- `SnapshotBlockRenderer.patch` is now dispatched: when a matched renderer
  defines it, the engine calls it on `update()` and stops tracking that
  block's children (the renderer owns its subtree). Builtin renderers define
  no `patch`, so this is observable only through `options.blockRenderers`.
- The viewer's divider renderer now mirrors `DividerBlockComponent` exactly
  (text/tape variants, `length`/`thickness`/`align`/`opacity`, label styling,
  the deprecated `size` fallback, and the `.bc-block-content` wrapper the theme
  keys on). Previously it only understood the legacy `style`/`size` props, so
  configured dividers degraded to a default full-width line in previews. The
  resolution rules were extracted to `resolveDividerPresentation()`
  (`blocks/divider-block/divider-presentation.ts`), shared by both surfaces.
- Editable blocks with `meta.plhMode === "always"` and an empty delta now render
  their `meta.plh` hint through the editor's placeholder CSS contract
  (`data-placeholder` + `.bc-placeholder-target` on the container,
  `.empty.bc-placeholder-empty` on the host), plus a filler `<br>` so the empty
  container keeps a real line box (the hint itself is an absolutely-positioned
  `::before` and must not take part in layout). Incremental `update()`
  re-renders the block when placeholder visibility flips. Focus-driven
  placeholders remain editor-only — snapshots have no cursor.
- The root renderer now projects `props.color` as `style.color` + `--bc-color`,
  matching `RootBlockComponent`'s host bindings. Document `background` remains a
  host concern on both surfaces (the editor root does not bind it either).

## Unreleased — 2026-08-20 — 极简 preset leads the text-box 线框 catalog

**Severity**: minor

**What changed**: `TEXT_BOX_PRESETS` gained a curated **极简** entry
(`id: 'no-fill'`) that now leads the 线框 tab, ahead of 默认白框. It is the
classic white frame with its fill zeroed — `fo: 0`, the same value the 无填充
button writes — so the slate border stays visible in the picker thumbnail and
on the canvas while the surface behind the text is fully transparent. The
picker additionally renders a transparency checkerboard inside the fill-less
thumbnail: on the picker's near-white panel, a transparent fill and a white
fill would otherwise look identical.
`getTextBoxPreset()` no longer falls back to the catalog's first slot for
unknown ids; the fallback is pinned to 默认白框 (`'classic'`).

**Why**: a text box without a fill was only reachable by picking 默认白框 and
then clearing the fill by hand in the shape panel. A fully invisible variant
(no fill _and_ no border) was considered and rejected: it renders an empty
swatch in the picker and an invisible object on the canvas.

**Affected ai-skills files**:

- `blockcraft-block.md`
- `blockcraft-plugins-formatting.md`
- `blockcraft-plugins-toolbar.md`
- `blockcraft-toolbar.md`

### New APIs / Features

- New `TextBoxPresetId` member: `'no-fill'` (label 极简, `cat: 'outline'`,
  first entry of 线框 and of the whole catalog).

### Behavior Changes

- `getTextBoxPresetsFor(wm, 'outline')[0]` is now 极简; 默认白框 is second.
  Preset ids are never persisted, so existing documents are unaffected.
- `getTextBoxPreset(unknownId)` still resolves to 默认白框, but by explicit id
  rather than by catalog position.

## Unreleased — 2026-08-20 — text editing inside a text box shows no object chrome

**Severity**: minor (reverses an 0.5.0 UI refinement and removes the
`.text-box-block--editing` theme hook — treat as major at release time if a
downstream theme targets that class)

**What changed**: while a caret or text/child-boundary range belongs to a
descendant of a `text-box`, the frame now shows **no object chrome at all**:
`TextBoxToolbarPlugin` closes the settings rail instead of keeping it open, the
bundled theme no longer displays the `shape-resizer` (handles + active-color
outline) for that state, and the `.text-box-block--editing` host class is gone
— the plugin never applies it and the theme no longer styles it. Frame chrome
(resize/rotation handles, outline, settings rail) is now exclusive to the
whole-object `.selected` state. Enter / frame double-click still enters the
first editable descendant; Escape still returns to the whole-frame selection;
clicking the frame's padding, border or shape shell still selects the whole
object. This matches the `shape` block convention, which has always dropped
its chrome while `shape-text` owns the caret. Because the editing state now
has no chrome, the fixed toolbar's text-box insertion tail no longer enters
the initial paragraph after commit: both the crosshair drag-draw and the
click-place gestures end at the whole-object selection, keeping handles and
the settings rail visible on the freshly inserted frame.

**Why**: template consumers fill text boxes in documents created from a
template. With the 0.5.0 keep-open refinement, merely placing the caret to type
surfaced resize handles, an outline and the settings rail — object-editing
affordances the filling flow never needs. Typing in a frame should read like
typing in plain prose; object styling remains one Escape or frame-click away.

**Affected ai-skills files**:

- `blockcraft-plugins-toolbar.md`
- `blockcraft-theme.md`
- `blockcraft-plugins-formatting.md`
- `MIGRATIONS.md`

### Behavior Changes

- `TextBoxToolbarPlugin` closes the object toolbar on descendant text or
  child-boundary selections (0.5.0 kept it open alongside the text toolbars).
- The fixed toolbar's 插入文本框 commit no longer calls `enterEditing` on the
  new frame. Drag-draw and click-place both finish whole-object selected with
  handles and the settings rail visible; typing starts with a content click or
  Enter.
- The bundled theme's `shape-resizer` display rule now matches only
  `.text-box-block.selected`; the editing-state outline on
  `.text-box-block__surface` is removed.
- `.text-box-block--editing` is no longer applied to the frame host. Downstream
  CSS targeting it becomes dead; remove such rules or key them off `.selected`.
- This entry does not modify the package version.

## Unreleased — 2026-08-19 — objects land on the editor padding; floating width is uncapped

**Severity**: minor

**What changed**: two related placement-domain changes.

1. The placeable plane for root absolute objects is now the placement
   container's **padding box** instead of its content box. Drawing an object
   with the fixed toolbar's crosshair, and the landing point computed by
   `insertAbsoluteSnapshot()`, both accept coordinates on the editor padding —
   under pagination, the page margins. `PlacementBox` gained
   `contentInsetLeft` / `contentInsetRight` / `contentInsetTop`, and
   `resolvePlacementPlaneBounds()` derives the `{minX, maxX, minY}` plane
   bounds from them.
2. The object width contract is now a shared framework capability. While an
   object **floats** (`absolute` placement) its width belongs entirely to the
   user: resizing has **no cap** and rendering never clamps it, even beyond the
   editor itself. When it returns to the flow (top-bottom), its **rendered**
   width collapses to the content column (editor minus padding); the stored
   `width` prop is preserved, so floating it again restores the full size.
   This applies to every block whose Schema declares the `absolute` placement
   mode — shape, text box, word art, object group — never to a hard-coded
   flavour list.

**Why**: object drawing and insertion clamped every coordinate to
`[0, contentWidth]` while dragging never clamped, so the paths disagreed about
where the editor ends. Resizing was capped by the DOM parent's `clientWidth`
and shape/word-art carried their own `max-width: 100%`, so a floating object
was silently truncated at the content column even though its props already
stored a wider value. `position.x/y` keeps measuring from the content origin,
which pagination and print projection depend on; only the bounds moved.

**Affected ai-skills files**:

- `blockcraft-block.md`
- `MIGRATIONS.md`

### New APIs / Features

- `PlacementPlaneBounds` (`{minX, maxX, minY}`) exported from
  `framework/services/block-placement/types`.
- `resolvePlacementPlaneBounds(box: PlacementBox): PlacementPlaneBounds` exported
  from `framework/services/block-placement/geometry` and re-exported from
  `block-placement.manager`.
- `PlacementBox.contentInsetLeft` / `.contentInsetRight` / `.contentInsetTop` —
  distance from the content origin to each padding-box edge, in layout px.
  Invariant: `contentInsetLeft + width + contentInsetRight === clientWidth`.
- `data-bc-object` host attribute — stamped by `BaseBlockComponent` on every
  block whose Schema `placement.modes` includes `'absolute'`.
- `data-bc-object-surface` template attribute — marks the element carrying the
  object's inline `width`. `themes/base.scss` enforces the width contract on
  the host/surface pair (`max-width: 100%` in flow, unconstrained while
  absolute); blocks must not declare a second `max-width` for these elements.
- `BaseBlockComponent.placementContainer` — hoisted from the shape / text-box /
  word-art components, which carried three identical copies. Subclasses inherit
  it; the per-block getters are gone.
- `BaseBlockComponent.objectMaxWidthResolver` — reference-stable
  `() => number | null` for binding into resizers: `null` while floating
  (no cap), the content-column width in flow.
- `ShapeResizerComponent.maxWidthResolver` — optional `() => number | null`
  evaluated once per gesture. **Returning `null` means "no cap"**; a positive
  number is the cap in layout px. When the input is absent the resizer falls
  back to `maxWidthContainer.clientWidth`, and `maxWidthContainer` otherwise
  only supplies the visual-scale reference.

### Migration Recipe

Code that assumed the placeable plane starts at `0` should read the bounds
instead of hard-coding the content box:

```typescript
// before
const x = Math.min(box.width - objectWidth, Math.max(0, localX));

// after
const bounds = resolvePlacementPlaneBounds(box);
const x = Math.min(bounds.maxX - objectWidth, Math.max(bounds.minX, localX));
```

Anyone constructing a `PlacementBox` literal (test doubles included) must supply
the three new fields; `resolvePlacementContainerBox()` already fills them in.

A custom object block that declared its own width caps should delete them and
mark its sizing surface instead:

```html
<!-- before: component CSS carried max-width: 100% (+ absolute overrides) -->
<!-- after: one attribute, base.scss owns the rest -->
<div
  class="my-object__surface"
  data-bc-object-surface
  [style.width.px]="props.width"
></div>
```

### Behavior Changes

- A drawn or inserted object may now carry a negative `position.x` / `position.y`
  (down to `-paddingLeft` / `-paddingTop`) and may extend to
  `contentWidth + paddingRight`. Consumers that assumed non-negative placement
  coordinates need to handle the padding band.
- The outer landing boundary is still the editor itself: a pointer outside the
  padding box is clamped to that box rather than left unbounded.
- Resizing a floating shape / text box / word art is **uncapped**; the committed
  `width` may exceed the editor width. Flow resizing stays capped at the
  content column.
- A wide object falling back to the flow renders at the content-column width
  without mutating its stored `width` prop.
- `text-box` now participates in the flow cap too (it previously declared no
  `max-width` at all and could overflow the content column while in flow).
- The snapshot viewer applies the same contract to word art through
  `.bc-snapshot-viewer`-scoped rules (its static DOM has no `data-bc-object`).
- `ShapeResizerComponent` reads its width cap once at gesture start rather
  than on every `pointermove`, removing a per-frame layout read.
- Object dragging is unchanged — it was never clamped.
- Ratio-sized objects (`image`, `video`) are unaffected: `wr` stays clamped to
  `1..100` percent of the root content width.
- Relative to the previous unreleased draft only (never released):
  `doc.placement.getObjectPlaneWidth()` and
  `BaseBlockComponent.objectPlaneWidthResolver` are gone, and the placeable
  plane no longer caps resizing.
- No package version was modified.

## Unreleased — 2026-08-18 — add editable Shape endpoints and safe custom paths

**Severity**: minor

**What changed**: the built-in `shape` block now supports Word/DrawingML-style
optional adjustment values and safe custom path geometry. Selected line,
connector and scribble shapes expose endpoint, node and cubic control handles;
sixteen common catalogue shapes expose yellow parameter handles for corners,
vertices, skew, arrow proportions and callout pointers. Each completed gesture
persists one validated atomic geometry or flat adjustment value.
The remaining catalogue definitions are converted from their trusted static
paths only for editing, so all 103 built-in Shape kinds expose draggable nodes
without adding path data to untouched snapshots.

**Why**: fixed catalogue SVG paths could be resized and rotated but their line
endpoints and curves could not be edited independently. Persisting arbitrary SVG
or node-level Yjs structures would either create an injection surface or expose
invalid partial curve states during collaboration.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-plugins-toolbar.md`
- `MIGRATIONS.md`

### New APIs / Features

- `ShapeBlockProps.adjustments?: Record<string, number>` stores flat catalogue
  adjustment inputs. Built-in projections cover three rounded-rectangle forms,
  triangle, parallelogram, trapezoid, six block arrows and four callouts.
- `ShapeBlockProps.customGeometry?: SerializedCustomShapeGeometry` stores one
  versioned, validated JSON value compatible with the existing `SimpleValue`
  props boundary.
- `CustomShapeGeometry`, `CustomShapePath` and the safe `move` / `line` /
  `cubic` / `arc` / `close` command union describe decoded geometry. Optional
  `fillRule: 'evenodd'` retains holes in compound shapes.
- `normalizeCustomShapeGeometry()`, `serializeCustomShapeGeometry()`,
  `createDefaultEditableShapeGeometry()` and the path projection helpers are
  exported for hosts that create custom Shape tooling.

### Migration Recipe

Existing snapshots and hosts need no migration. To author a custom curve, use
the validated codec rather than assigning raw SVG:

```typescript
const encoded = serializeCustomShapeGeometry({
  version: 1,
  width: 1000,
  height: 1000,
  paths: [
    {
      fill: false,
      commands: [
        { type: "move", x: 0, y: 500 },
        {
          type: "cubic",
          control1X: 250,
          control1Y: 0,
          control2X: 750,
          control2Y: 1000,
          x: 1000,
          y: 500,
        },
      ],
    },
  ],
});

if (encoded) doc.crud.updateBlockProps(shapeId, { customGeometry: encoded });
```

### Behavior Changes

- Catalogue shapes remain path-free and render exactly as before until a user
  completes an editable geometry gesture.
- Pointer move changes only local SVG/handle presentation. Pointerup writes one
  geometry value and therefore creates one Undo intent; Escape, pointer cancel,
  blur and teardown restore the committed path without a model write.
- Catalogue adjustment gestures follow the same preview/commit boundary and
  persist only `radius`, `apexX`, `inset`, `headLength`, `shaftThickness`,
  `tailX` and `tailY` as applicable. Explicit `customGeometry` takes precedence.
- All other built-in definitions use an internal trusted-path projection for
  editing. It accepts only absolute `M/L/H/V/C/S/Q/T/A/Z`, converts quadratic
  and smooth segments plus catalogue arcs to cubic controls, and stores nothing
  until the first completed node gesture. The public safe geometry codec still
  validates explicit `arc` commands supplied by hosts.
- `customGeometry` accepts no SVG/XML, event attributes, URLs, filters or
  foreign objects. Invalid versions, commands, coordinates and oversized
  payloads are ignored by normalization.
- Automatic connector attachment is still not implemented.
- No package version was modified.

## Unreleased — 2026-08-18 — allow object groups in top-bottom flow

**Severity**: patch

**What changed**: the bundled `object-group` Schema now supports both relative
and absolute placement. Its selected-group toolbar exposes **上下型 / 衬于文字下方 /
浮于文字上方** for the group as one atomic object while keeping every member in
the existing local absolute plane.

**Why**: a completed group previously remained absolute-only even though its
fixed outer frame can participate safely in root flow. This made the standard
top-bottom object layout unavailable for combinations.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-block.md`
- `blockcraft-perf.md`
- `blockcraft-plugins-toolbar.md`
- `blockcraft-theme.md`
- `MIGRATIONS.md`

### Behavior Changes

- `ObjectGroupBlockSchema.metadata.placement.modes` is now
  `['relative', 'absolute']`.
- Top-bottom clears the group's root coordinates and reanchors the complete
  frame in normal flow; member positions, sizes and ordering remain local and
  unchanged.
- A top-bottom group uses ordinary block reorder instead of the absolute frame
  edge drag regions. Later member geometry commits cannot recreate root
  absolute position intent. Member-level layout transitions remain unavailable.
- Paginated live/print CSS caps direct-root top-bottom groups, text boxes,
  WordArt and Shapes to `--bc-page-content-height` at their visual frame while
  keeping host overflow visible for selection and resize chrome. Members of a
  top-bottom group receive the same visual-frame cap despite remaining locally
  absolute. That member cap subtracts both block-axis sides of the group's
  `--bc-object-group-padding`; root absolute placement objects remain uncapped.
- Cancelling a group remains an absolute-plane operation, so the action is
  enabled after choosing under/over; the selected-group toolbar remains open in
  top-bottom flow to make that transition directly available.
- No package version was modified.

## Unreleased — 2026-08-18 — isolate multi-selected absolute objects from document input

**Severity**: patch

**What changed**: a non-empty boundary selection inside `placement-layout` or
`object-group` now has the same input-isolation semantics as a single selected
absolute object. Printable input, IME, Enter, Tab and paste preserve the object
selection. Delete/Backspace removes the selected contiguous object interval in
one undo step.

**Why**: Shift-multi-select is represented by boundary endpoints rather than
same-block `selected` endpoints. The previous absolute-selection predicate did
not recognize that model shape, so printable input could replace the selected
objects with a paragraph and Tab could enter the layout container's normal
indentation path.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-input.md`
- `blockcraft-selection.md`
- `MIGRATIONS.md`

### Behavior Changes

- Object-owned input isolation now covers both single and Shift-multi-selected
  absolute objects.
- Multi-object deletion validates readonly state for the complete set, captures
  one undo bookmark, force-deletes one contiguous placement range and then
  clears the stale selection.
- Root/document boundary selections remain on the ordinary document input path.
- No package version was modified.

## Unreleased — 2026-08-17 — add inline-only slash menus inside paragraphs

**Severity**: minor

**What changed**: `BlockTransformerPlugin` now accepts `/` and `、` inside
existing paragraph text. A non-zero trigger position receives an inline-only
menu; paragraph-start triggers keep the complete block and inline catalog. The
session owns only its contiguous slash token and replaces only that range.

**Why**: inline commands such as Mention, Emoji, Icon, Link, inline Image,
Formula and Date are useful inside a sentence, but the old empty-paragraph-only
gate made them inaccessible there. Offering block commands in the same context
would split or restructure surrounding text unexpectedly, so the in-text menu
is deliberately narrower.

**Affected ai-skills files**:

- `blockcraft-plugins-block.md`
- `MIGRATIONS.md`

### Behavior Changes

- `/` or `、` at paragraph index `0` keeps the complete grouped menu.
- A trigger at a non-zero paragraph index shows only commands whose group is
  `inline`; block, heading, media and embed items are excluded.
- The query ends at the first whitespace or inline Embed. Moving the caret
  outside the token or typing whitespace closes the menu, and command
  replacement preserves text before and after it.

## Unreleased — 2026-08-17 — allow Mention after inline Embeds

**Severity**: patch

**What changed**: `MentionPlugin` now treats a preceding atomic inline Embed as
a valid `@` trigger boundary, alongside a space, line break or the start of a
line. This applies uniformly to date, mention, formula, image and custom Embed
values, each of which occupies one model position.

**Why**: the existing boundary check received an object from
`characterAtDelta()` for an Embed and rejected it as if it were a word
character. As a result, typing `@` immediately after a date Embed could not open
the Mention panel.

**Affected ai-skills files**:

- `blockcraft-plugins-inline.md`
- `MIGRATIONS.md`

### Behavior Changes

- Typing the configured Mention trigger immediately after any inline Embed now
  opens the normal Mention session. Trigger behavior after ordinary text,
  whitespace and line breaks is unchanged.

## Unreleased — 2026-08-17 — refine the bundled date embed presentation

**Severity**: patch

**What changed**: the default `date` inline Embed now renders the existing
`@cses/ui` `csicon-date-time` icon before its formatted value and uses a compact,
theme-aware chip treatment with distinct hover, editing and atomic-selection
states. Its Delta shape, data attributes, frozen wall-clock value and format
behavior are unchanged.

**Why**: the text-only date was hard to distinguish from ordinary document
content and its interaction affordance appeared only on hover. The icon and
quiet surface make the editable object recognizable without overpowering the
surrounding sentence.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-embed.md`
- `MIGRATIONS.md`

### Behavior Changes

- `createInlineDateEmbedConverter().toView()` includes an
  `i.csicon.csicon-date-time[aria-hidden="true"]` before the derived date text in
  `.bc-inline-date__value`.
- `.bc-inline-date` is an inline-flex chip whose colors come entirely from
  existing BlockCraft theme variables; no new theme token is required. Its
  border-box height is one inherited line-height (`1lh`), while the icon and
  value use smaller internal font sizes.

## Unreleased — 2026-08-17 — add paragraph-level font scaling for editable blocks

**Severity**: minor

**What changed**: editable rich-text blocks now accept the optional compact
`pfs` paragraph font-scale prop (`0.5..3`). The fixed toolbar promotes a font
scale to `pfs` when the selected range covers a complete eligible block, while
partial text and collapsed carets continue to use inline `t:fs`. Live blocks,
Snapshot Viewer, HTML round-trip and model-only height estimation share the
same paragraph scale.

**Why**: ordered numbers, bullet markers and todo controls are block siblings
of the inline text container, so an inline-only `t:fs` cannot resize them. A
block-owned scale lets every visual part inherit one font size without DOM
measurement, resize listeners or duplicated marker state.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-toolbar.md`
- `blockcraft-plugins-formatting.md`
- `blockcraft-adapter.md`
- `blockcraft-theme.md`
- `MIGRATIONS.md`

### New APIs / Features

- `IEditableBlockProps.pfs?: number | null` stores the paragraph scale.
- `normalizeParagraphFontScale()` validates the compact `0.5..3` range.
- `TextToolbarHelper.getFontScaleTargets()`, `canFormatFontScale()` and
  `formatTypography()` expose the model-only paragraph/inline targeting rule.
- `resolveEditableBlockFontScale()` combines `pfs` with heading/caption
  presentation scale for live, Snapshot and model-only rendering.
- `--bc-block-fs-scale` exposes the persisted paragraph scale to themes; live
  and Snapshot hosts project the effective size as a relative percentage.

### Migration Recipe

Custom toolbars that want list markers and todo controls to follow full-block
font scaling should use the paragraph-aware command:

```typescript
// before: always inline, marker siblings do not resize
helper.formatText(createInlineTypographyPatch("fs", 1.5), selection);

// after: complete blocks use pfs; partial ranges and carets use t:fs
helper.formatTypography({ fontScale: 1.5 }, selection);
```

Existing documents are not rewritten or inferred. Historical whole-block
`t:fs` runs keep their old appearance until the user reapplies a full-block
scale.

### Behavior Changes

- A complete eligible block stores `pfs` and clears `t:fs` / legacy
  `s:fontSize` across that block; a partial range stores only inline `t:fs`.
- Effective text scale is `pfs × t:fs`. Heading scale multiplies the same
  paragraph base.
- Cross-block commands partition each covered editable block in one Yjs
  transaction. Non-editable and `plainTextOnly` blocks are skipped.
- The implementation reads only Selection/model offsets; it performs no DOM
  geometry reads and installs no resize or mutation observer.

## Unreleased — 2026-08-17 — make the WordArt toolbar a two-level object toolbar

**Severity**: minor

**What changed**: the bundled selected-WordArt toolbar now uses the same
left/right vertical-rail and click-owned secondary-card structure as TextBox.
The rail exposes 布局、艺术字格式 and 删除; the format card groups the existing
controls into 字体、填充与轮廓、效果. `WordArtToolbarComponent` adds local panel
state, a `side` input and a `panelChange` output so the owning Plugin can keep
one connected Overlay positioned while card geometry changes. Both secondary
cards are capped at 288px, and the format card's generic form fields use CSES
Select、Segmented、
InputNumber、ColorPicker、Slider and Switch components.

**Why**: the previous two-row toolbar exposed every control at once, producing
a wide floating surface that competed with the selected object. The two-level
structure keeps the primary surface compact while preserving all existing
WordArt styling and placement actions. Reusing CSES form controls keeps the
selected-object settings consistent with the TextBox settings surface.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-toolbar.md`
- `blockcraft-plugins-toolbar.md`
- `MIGRATIONS.md`

### New APIs / Features

- `WordArtToolbarPanel`, `WordArtToolbarSide` and `WordArtFormatSection` are
  exported from `plugins/word-art-toolbar/word-art-toolbar.component`.
- `WordArtToolbarComponent.side` selects the rail/card order after CDK chooses
  the available side.
- `WordArtToolbarComponent.panelChange` reports panel-only geometry changes;
  it does not represent or perform a document mutation.

### Migration Recipe

No host migration is required when using `WordArtToolbarPlugin`. A custom host
that creates `WordArtToolbarComponent` directly may optionally consume the new
panel geometry output:

```typescript
componentRef.setInput("side", "right");
componentRef.instance.panelChange.subscribe(() => overlayRef.updatePosition());
```

### Behavior Changes

- The default toolbar no longer renders its complete formatting and layout
  controls in two always-visible horizontal rows.
- Opening, closing or switching the local secondary card does not write Yjs or
  create Undo history. Existing `WordArtToolbarAction` payloads are unchanged.
- Letter-spacing and outline-width slider movement stays local and emits one
  props update only when the interaction completes.
- CSES Select and ColorPicker sibling panes remain toolbar-owned only while the
  originating control inside this WordArt toolbar is open.

## Unreleased — 2026-08-17 — collapse inline-object wrapping controls and defer drag proxies

**Severity**: major

**What changed**: bundled inline image, Shape and WordArt toolbars now expose
**四周型环绕** as one product behavior and remove 自动环绕 / 文字在左 /
文字在右. Shape and WordArt Delta no longer persist `side`; their data types
remove that field and their creation helpers use Shape/WordArt-specific wrap
option types. Their HTML no longer emits `data-bc-wrap-side`. Shape/WordArt
pointerdown also defers drag-proxy creation until movement crosses 2px.

**Why**: the three side buttons exposed an implementation detail as product
features even though 四周型环绕 already means that text should wrap around the
object. Separately, creating the proxy on pointerdown made a normal Shape or
WordArt click flash a drag ghost before the user expressed drag intent.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-embed.md`
- `blockcraft-inline.md`
- `blockcraft-plugins-toolbar.md`
- `MIGRATIONS.md`

### Breaking Changes

- `InlineShapeData.side` and `InlineWordArtData.side` are removed.
- `createInlineShapeDelta()` and `createInlineWordArtDelta()` no longer accept
  a wrap-side choice.
- Existing Shape/WordArt `side` attributes and imported
  `data-bc-wrap-side` values are ignored rather than migrated.

### New APIs / Features

- `InlineShapeWrapOptions` is the Shape-specific `wrap/x/gap` option type.
- `InlineWordArtWrapOptions` is the WordArt-specific `wrap/x/gap` option type.

### Migration Recipe

Remove `side` from programmatic Shape and WordArt creation:

```typescript
// before
createInlineShapeDelta(props, text, {
  wrap: true,
  side: "left",
  x: 0.32,
  gap: 12,
});

createInlineWordArtDelta(props, text, {
  wrap: true,
  x: 0.32,
  gap: 12,
});

// after
createInlineShapeDelta(props, text, {
  wrap: true,
  x: 0.32,
  gap: 12,
});
```

### Behavior Changes

- All bundled inline-object toolbars omit the three text-side actions. Wrapped
  objects use automatic geometry in the product UI.
- Shape/WordArt drag, DOM conversion, HTML round-trip and model-only height
  estimation all ignore or remove stale `side` metadata.
- Shape/WordArt pointerdown selects and opens the toolbar without creating a
  proxy, acquiring a layout freeze or taking a virtual-view lease. Those start
  only after 2px movement; pointerup below the threshold remains a click.
- No package version was modified.

## Unreleased — 2026-08-17 — absolute-object click takeover

**Severity**: patch

**What changed**: text-box resize/rotate controls now opt out of underlay edge
picking and reproject their owning object after the pointerdown dispatch; an
armed absolute border click reprojects the unchanged object selection after
pointer protection is released.

**Why**: a document selection could expose an absolute text-box resizer;
hitting a handle or completing a no-move border click could leave the old
document Range behind the active object.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-selection.md`
- `MIGRATIONS.md`

### Behavior Changes

- Resize/rotate handles reproject their text box selection after root capture
  and after gesture completion while preserving the shared resizer gesture; a
  click on an absolute move edge reasserts the same object Range after the armed pointer guard ends.
  Move-edge drag also owns pointer capture and releases its view/selection
  guards on lost capture. Geometry behavior is unchanged.
- No exported TypeScript signature or package version changed.

## Unreleased — 2026-08-17 — Word-like font and paragraph settings dialogs

**Severity**: minor

**What changed**: fixed-toolbar font family, relative scale, character spacing,
alignment and line-height menus now end with a `bc_version_settings`
**更多设置…** action. It opens a field-focused `@cses/ui` font or paragraph
modal. Editable blocks gain bounded paragraph spacing props; live rendering,
Snapshot Viewer, HTML round-trip and model-first virtual height estimation use
the same contract.

**Why**: presets alone could not express paragraph before/after spacing or a
consolidated Word-like typography workflow. Persisting semantic point values
keeps Yjs compact, while one effective sibling gap avoids margin collapse
differences across flow, text-box/flex, pagination and readonly rendering.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-block.md`
- `blockcraft-plugins-formatting.md`
- `blockcraft-adapter.md`
- `blockcraft-theme.md`
- `MIGRATIONS.md`

### New APIs / Features

- `IEditableBlockProps.psb/psa`: paragraph before/after spacing in points.
- `normalizeParagraphSpacing()`, `paragraphPointsToCss()` and
  `paragraphPointsToPixels()`.
- `DocumentLayoutMetrics.segmentGap` and
  `DocConfig.layoutMetrics.segmentGap`; zero is a valid explicit default gap.
- `IInlineNodeAttrs`' built-in boolean format keys explicitly accept `null` as
  the existing Y.Text format-removal value.
- HTML `data-bc-sb/sa` round-trip fields.

### Migration Recipe

Hosts writing paragraph settings should persist the semantic props rather than
inline DOM margins:

```typescript
// before: view-only and not collaborative
paragraphElement.style.marginBottom = "12pt";

// after: collaborative, undoable and pagination-aware
doc.crud.updateBlockProps(paragraphId, {
  psb: 6,
  psa: 12,
});
```

### Behavior Changes

- Dialog edits only update preview until **确定**. Confirm replays the saved
  model Selection and commits once; cancel/Escape/readonly never commit.
- Mixed values remain untouched until explicitly changed; the dialogs do not
  expose a whole-dialog reset action.
- The effective gap between siblings is
  `max(previous.psa, next.psb)`. Missing `psa` inherits
  `--bc-segments-gap`; the first child's `psb` is leading padding and the last
  child has no trailing gap.
- Paragraph props affect offscreen height estimation and invalidate adjacent
  mounted spacing owners without scanning the entire virtualized root.
- The floating toolbar and document-level `ff/fs/lh` ownership remain
  unchanged. No package version was modified.

## Unreleased — 2026-08-17 — fixed-toolbar dropdown lifecycle

**Severity**: patch

**What changed**: every popup trigger inside `FixedTextToolbarComponent` now
uses `CsDropdownDirective` with `CsDropdownMenuComponent`. The responsive
**更多格式** branches use `CsSubmenuComponent`; complex color, table-size,
shape, text-box and other visual pickers keep their existing BlockCraft content
and explicit close-on-pick behavior. First-level dropdowns and responsive
second-level submenus now open on hover. Font family and relative scale form an
adjacent iconless control pair, superscript/subscript share a split action, and
character spacing moves beside paragraph line height.

**Why**: the previous `BcOverlayTriggerDirective` treated a Tooltip's sibling
CDK overlay as a different floating binding. Moving the pointer from a menu item
onto its Tooltip therefore closed the entire dropdown. CSES dropdown ownership
keeps Tooltip overlays compatible with the menu that opened them.

**Affected ai-skills files**:

- `blockcraft-plugins-formatting.md`
- `blockcraft-toolbar.md`
- `MIGRATIONS.md`

### Behavior Changes

- Hovering a Tooltip opened by fixed-toolbar dropdown content no longer closes
  the dropdown.
- Hovering any enabled fixed-toolbar dropdown trigger opens its menu; hovering a
  **更多格式** submenu item opens the nested menu. Click/touch and keyboard
  activation remain available.
- An open dropdown trigger keeps the toolbar hover background. Responsive
  nested pickers render inside the CSES submenu's single card instead of drawing
  a second BlockCraft panel surface or adding a second 8px host gap.
- Dropdown overlays use their trigger width as the minimum, then grow only for
  intrinsic menu content; the fixed-toolbar scope suppresses CSES's generic
  three-`interactive-xl` menu minimum so compact menus are not forced to about
  288px. Font-scale presets cover `0.75×` through `3×`, including
  `1.75×/2×/2.5×/3×`; character-spacing presets retain their high-frequency
  quick values. **更多设置…** keeps the complete numeric controls. Scrollable
  vertical menus use a thin, transparent-track scrollbar.
- The ordered-list split control highlights the complete control when either
  half is hovered; its caret receives an additional local hover/open highlight.
- Superscript/subscript use the same split-control interaction. Its main action
  repeats the active or most recently selected baseline command; choosing one
  clears the other.
- Wide layouts render font family and relative scale as one adjacent iconless
  pair. Responsive layouts move both fields into **更多格式** and use `bc_zihao`
  for the scale submenu. Character spacing uses `bc_zijianju` immediately
  before paragraph line height.
- Fixed-toolbar dropdown triggers now expose the CSES open/disabled classes and
  ARIA state. No exported TypeScript signature or host configuration changes.

## Unreleased — 2026-08-17 — add a Word-like ordered marker library

**Severity**: minor

**What changed**: ordered blocks can persist one optional semantic
`ms` (marker style). Its value is one stable two-character code. The built-in
library supplies 12 Arabic, alphabetic, Roman, Chinese and CSS-circle presets.
The fixed ordered-list control is now a split
button and is the only marker-style entry point. The marker-click toolbar keeps
its existing continue / restart / recalculate scope. Live rendering, Snapshot
rendering share the same marker resolver. HTML uses only its standard `<ol
type>` subset and deliberately degrades unsupported presets.

**Why**: depth-based cycling remains useful as a default, but it did not let a
user choose the visual grammar of one numbered group. Marker identity is now
kept separate from counter repair and from unrelated text formatting.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-plugins-block.md`
- `blockcraft-plugins-formatting.md`
- `blockcraft-adapter.md`
- `blockcraft-theme.md`
- `MIGRATIONS.md`

### New APIs / Features

- `OrderedMarkerStyleId`, `OrderedMarkerEnclosure`,
  `OrderedMarkerStyleDescriptor`, `ORDERED_MARKER_STYLES`
- `formatOrderedMarker()`, `resolveOrderedMarker()`,
  `isOrderedMarkerStyleId()` and `resolveOrderedMarkerDigitScale()`
- `resolveOrderedMarkerGroupIds()` and `applyOrderedMarkerStyle()`
- `BcOrderedMarkerPickerComponent` (`bc-ordered-marker-picker`)
- ordered block prop `ms`
- compact preset IDs `n1..n5`, `a1..a2`, `r1..r2`, `c1..c2`, and `o1`
- optional third `props` argument on `TextToolbarHelper.transformBlocks()`
- portable HTML mapping through `<ol type="1|a|A|i|I">`; no private marker
  attribute is emitted

### Migration Recipe

Hosts that render ordered prefixes themselves should use the shared resolver:

```typescript
// before
const marker = `${getNumberPrefix(props.order, props.depth)}.`;

// after
const marker = resolveOrderedMarker(props.order, props.depth, props.ms).text;
```

### Behavior Changes

- Missing, null or unknown `ms` preserves the exact legacy depth
  cycle (`1.` → `a.` → `III.`).
- Picking a style follows the automatic counter's numbered-group boundary for
  the anchor `depth + heading`: same-level ordinary paragraphs do not split the
  group; structural pruning or an explicit positive `start` does.
- A marker-only props change never schedules or writes `order`. User marker
  changes use one normal transaction; automatic counter repair continues to
  use `ORIGIN_SYSTEM_REPAIR`.
- A newly inserted ordered block that omits `ms` inherits a valid marker preset
  from the automatic-numbering group it joins, including across same-level
  ordinary paragraphs. Existing blocks are not backfilled; an explicit preset
  wins, and a positive `start` boundary does not inherit from the prior group.
- The CSS-circle preset uses a compact `1.15em` ring and optically scales even
  single-digit content; it does not depend on font-specific circled glyphs.
- Marker text now lives in `.ordered-block-prefix__text`. Pointer integrations
  must use `closest('.ordered-block-prefix')` when the inner span is the target.
- HTML preserves the five presets expressible through standard `<ol type>` and
  intentionally degrades the other seven to ordinary numbering. It emits and
  imports no private marker-style attribute. Standard Markdown likewise exports
  ordinary `1.` numbering because it has no marker-style primitive.
- This additive change does not modify the package version.

## Unreleased — 2026-08-17 — simplify the text-box catalog and keep style-owned safe areas

**Severity**: patch

**What changed**: the Unreleased text-box catalog now exposes only 线框 / 矩形 /
气泡. The former 精选 category and seven decorative curated entries were
removed; **默认白框** is the one retained entry and now leads 线框. The fixed
toolbar's **插入文本框** menu opens that catalog directly instead of putting
**横向** / **竖向** plain-frame shortcuts above it. Catalog styles keep their
own editable safe-area data: the plain white rectangle uses ordinary pixel
padding, while decorated frames and bubbles use their artwork or Shape
`textInsets` with zero duplicated `p`.

**Why**: 精选 duplicated the semantic tabs without adding a distinct styling
rule, and the fixed toolbar repeated direction controls that already belong to
the selected text box. More importantly, one shared padding tuple cannot match
both a rectangular white frame and an asymmetric balloon with a tail. The
frame's visible interior must be part of the style definition and must scale
with the frame.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-plugins-formatting.md`
- `blockcraft-plugins-toolbar.md`
- `blockcraft-toolbar.md`
- `MIGRATIONS.md`

### Breaking Changes

None shipped. `featured` and the removed preset ids existed only in the
Unreleased catalog work. Source-preview consumers must stop passing
`cat: 'featured'` or referring to `soft-blue`, `paper-note`, `speech`, `cloud`,
`ink-title`, `royal-banner` and `neon-card`.

### Behavior Changes

- `TEXT_BOX_PRESET_CATEGORIES` is now `outline` / `rect` / `bubble`, and
  `TextBoxPresetCategory` no longer includes `featured`.
- Fixed-toolbar insertion always starts from a horizontal catalog style.
  Writing direction can still be changed from the selected text box's text
  settings; the frame model and `wm` API are unchanged.
- 默认白框 keeps `p: [10, 14]`. Decorated catalog entries keep `p` at zero and
  derive the editable viewport from their proportional `textInsets`, which the
  live Block and Snapshot Viewer already resolve with the same precedence.
- This correction does not modify the package version.

## Unreleased — 2026-08-17 — container Ctrl+A follows the object layout boundary

**Severity**: patch

**What changed**: the first Cmd/Ctrl+A from text inside a
`metadata.selectionScope: 'container'` block now selects that container's full
child boundary range. In a text box this means all paragraphs are selected at
once, regardless of which paragraph owns the caret. A repeated shortcut stays
there only when the container belongs to an absolute object; normal-flow
containers continue through their parent to root. Non-collapsed boundary DOM
projection now uses adjacent child text/gap edges so nested editable containers
paint a visible browser selection while retaining their structural model range.

**Why**: a rich-text container is one user-visible editing surface even when its
model content is split across several editable Blocks, but semantic selection
scope is not the same thing as document select-all ownership. Absolute objects
must isolate editing from the flow document; Callout/高亮块 in normal flow must
still participate in the ordinary ladder. Chromium also accepts a parent-offset
Range inside nested contenteditable islands without painting its glyphs, so the
browser view needs descendant-backed endpoints.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-plugins-toolbar.md`
- `blockcraft-selection.md`
- `MIGRATIONS.md`

### Behavior Changes

- `SelectionKeyboard` resolves the common semantic scope through
  `resolveCommonSelectionScope()`; it does not hard-code text-box or callout
  flavours and performs no DOM/layout read.
- Table-cell promotion remains higher priority. Non-container document text
  keeps the prior progressive full-paragraph → parent-content ladder.
- A full container boundary range is terminal only inside an absolute object.
  A normal-flow text box, Callout or highlight container continues through its
  parent to root on the next shortcut.
- Programmatic boundary ranges anchor editable endpoints in the first/last
  child text and preserve their boundary model on exact DOM resampling. The
  TextBox toolbar also remains active for that boundary selection.
- This correction does not modify the package version.

## Unreleased — 2026-08-17 — text-box focus and layout-card refinement

**Severity**: patch

**What changed**: `TextBoxToolbarPlugin` now keeps the text-box settings overlay
open when a caret or text range belongs to any editable descendant of the same
`text-box`. It marks that frame with `.text-box-block--editing`, whose bundled
theme paints an outer active-color outline. The existing nested
`contenteditable=false → true` object/text editing boundary remains; within the
inner host, the last ordinary child now grows across any remaining block-axis
space. The layout card no longer repeats its three object-layout choices through
a separate **位置基准 / 随文字移动 / 固定在页面上** control.

**Why**: the previous whole-object-only condition closed the settings overlay as
soon as a paragraph acquired a caret. Previously, fixed-frame whitespace
belonged to the inner editing container instead of a real child Block, so the
browser could not derive a paragraph text point there and only precise hits on
rendered paragraph content appeared to focus the text box. Assigning that space
to the last child gives native caret hit testing a real paragraph target, like
Callout/高亮块, without weakening the object/text editing boundary.

**Affected ai-skills files**:

- `blockcraft-plugins-toolbar.md`
- `blockcraft-theme.md`
- `MIGRATIONS.md`

### Behavior Changes

- Descendant text editing now shows both the normal text-formatting surface and
  the owning text box's settings toolbar.
- The editing outline belongs to the outer frame; inner focus outline and
  scrollbar chrome remain suppressed, and resize/rotation handles remain
  exclusive to whole-object selection.
- Text-box whitespace interaction is layout/HTML-native; no blank-area event
  handler or geometry read was added to the Plugin.
- The layout card still exposes `top-bottom`, `under` and `over`, plus stack
  controls for absolute objects; only the redundant position-basis section and
  its UI-only mapping were removed.

## Unreleased — 2026-08-16 — catalog drawings move to a registry; `bgi` holds a reference

**Severity**: minor

**What changed**: the 36 decorated text-box presets no longer inline their
drawing. `bgi` now holds a `bc:<id>` reference into a new artwork registry that
carries the drawing **and its text-safe frame**. New exports from
`@ccc/blockcraft`: `TextBoxArtwork`, `TEXT_BOX_ARTWORK_SCHEME`,
`textBoxArtworkRef()`, `registerTextBoxArtwork()`, `getTextBoxArtwork()`,
`resolveTextBoxArtworkSrc()`, `findTextBoxArtworkBySrc()`, and one
`*_TEXT_BOX_ARTWORK` array per shape tab.

**Why**: two separate faults, one cause — a drawing was being treated as
document content instead of as an asset.

_Weight._ `bgi` is a reference field: the shape panel's own image flow uploads
through `DOC_FILE_SERVICE_TOKEN` and stores the URL the host returns. Inlining a
`data:` URI put 0.3–1.6 KB of SVG into every decorated frame — 903 bytes median,
1.4 KB serialized for a whole text box against 161 bytes for one of the original
shape-built presets. That rode along in every Yjs sync, undo entry and export;
twenty framed text boxes cost ~18 KB of document. References cost 25 bytes, a
97% reduction, and the drawings ship with the package.

_Geometry._ The text-safe frame was held in `p`, which is absolute px, while the
drawing stretches with the frame (`preserveAspectRatio="none"` plus
`bgs: 'stretch'`). It was therefore only correct at the size each entry was
drawn for, and frames are dragged to arbitrary sizes. Measured live: a
`bubble-r-blob-halo` drawn at 540x160 kept a 360px-wide text rectangle inside a
balloon whose interior had become 270px — the text crossed the outline by 90px.
Most 线框 / 矩形 entries broke too, just at larger sizes (`rect-r-rainbow-cloud`
above 187px tall, `outline-r-rainbow` above 220px, and so on). As fractions in
the registry the reserve tracks the frame at any size.

This is the mechanism the original eight presets already used, reached a
different way: `sh` names geometry plus `textInsets`, and `bgi` now names a
drawing plus its own `textInsets`. `_shapeInset()` resolves artwork first, then
the `rectangle` exemption, then the shape — which is why 24 rectangle-framed
entries could not be fixed by choosing a different `sh`.

**Affected ai-skills files**:

- `blockcraft-block.md`
- `blockcraft-adapter.md`
- `blockcraft-theme.md`
- `MIGRATIONS.md`

### New APIs / Features

- `getTextBoxArtwork(src)` returns the registry entry for a `bc:` reference,
  `null` for a URL, a legacy inline URI, or an id this build does not know.
- `resolveTextBoxArtworkSrc(src)` returns what to paint: the registered drawing
  for a reference, the value itself for anything else, `null` for an unknown
  reference.
- `findTextBoxArtworkBySrc(src)` collapses an expanded drawing back to its entry.
- `registerTextBoxArtwork(entries)` lets a catalog module own its own drawings.

### Behavior Changes

- HTML export expands a reference into the drawing so the file stands alone
  elsewhere; import collapses a recognised drawing back to its reference.
- An unrecognised `bc:` reference paints nothing rather than handing `<img>` a
  source it cannot load, leaving an ordinary framed text box.
- The shape panel's 选择图片 / 替换图片 / 移除 controls now key off
  _uploaded_ images only. They share the `bgi` field with catalog drawings, so
  before this a single click on a decorated frame replaced or erased the
  preset's artwork.
- Documents written before this keep their inline `data:` URI and render exactly
  as they did; nothing is rewritten underneath them. They simply stay large, and
  their reserve stays fixed-px.

## Unreleased — 2026-08-16 — paragraph spacing works inside a text box again

**Severity**: patch

**What changed**: `.text-box-block__content > [data-block-id]` states its
segment spacing logically — `margin-block-start` / `margin-block-end` — and both
now carry base.scss's own fallback chain, `var(--bc-block-sb, 0)` and
`var(--bc-block-sa, var(--bc-segments-gap))`.

**Why**: the vertical-text-direction change restated the gap logically so a
`vertical-rl` frame would not stack its segments on the inline axis, but wrote
the value literally as `var(--bc-segments-gap)`. That selector outranks
base.scss, so a paragraph's 段后间距 (`sa`) was silently ignored inside a text
box while it kept working everywhere else in the document — set it to 40px and
the frame still rendered 10px. 段前间距 (`sb`) was worse: nothing restated it,
so in a vertical frame it landed on the inline axis and pushed the text
sideways instead of spacing the paragraphs.

**Affected ai-skills files**:

- `blockcraft-theme.md`
- `MIGRATIONS.md`

### Behavior Changes

- `--bc-block-sa` and `--bc-block-sb` now reach paragraphs inside a text box,
  and land on the frame's own block axis in both directions. Horizontal frames
  with no spacing props set render exactly as before — the logical properties
  resolve to `margin-top` / `margin-bottom` under `horizontal-tb`.
- The last child still ends at zero, so a trailing gap cannot eat into a fixed
  frame's bottom reserve.

## Unreleased — 2026-08-16 — text-box content reserve is geometry, not padding

**Severity**: patch

**What changed**: `.text-box-block__content` no longer carries the frame's
reserve as `padding`. `--bc-text-box-shape-inset-*` and
`--bc-text-box-padding-*` are now summed into the viewport's own
`top/right/bottom/left`, and `padding` is `0`. Both variables keep their names,
their values and their producers — the Block and the Snapshot Viewer emit them
unchanged, and `p` means exactly what it meant.

**Why**: padding only reserves the two start edges. `padding-top` /
`padding-left` offset where the first line begins, so they always hold; the end
edges are trailing space in the flow, and `overflow` clips at the padding box,
not the content box. The moment the text was taller than the frame it painted
straight through the bottom reserve — in the editor it scrolled across the ink
(the reserve reappeared only at maximum scroll), and under readonly / print /
Snapshot Viewer `overflow: hidden` the last line was clipped mid-glyph at the
frame edge with the ornament covered.

It showed worst on the 气泡 tab because a tail hangs below the balloon, so those
entries carry the catalog's biggest bottom reserve — 27%–41% of frame height,
against 12%–16% typical in 线框 and 12%–19% in 矩形 — and leave only 36%–56% of
the frame for text, which a normal sentence overruns in five or six lines. The
mechanism was never bubble-specific.

All four physical sides moved rather than just `bottom`, because a vertical
frame is `vertical-rl` and its block flow ends on the left.

**Affected ai-skills files**:

- `blockcraft-theme.md`
- `MIGRATIONS.md`

### Behavior Changes

- Layout is byte-identical while the text fits the frame. Once it overflows,
  the viewport scrolls (editing) or clips (readonly / print / Snapshot Viewer)
  at the reserve line instead of over the frame's own artwork.
- The reserve band is no longer part of the editable viewport, so clicking it —
  a bubble's tail, a ribbon's skirt — no longer places a caret. The caret has to
  be placed in the text area. Nothing could be typed into that band before
  either; only the hit target changed.
- Themes that overrode `.text-box-block__content { padding }` to retune the
  reserve now have no effect. Override the four `--bc-text-box-padding-*`
  variables instead, which is what they were for.
- Seventeen catalog entries had their bottom reserve retuned in the same change.
  (Those measurements now live in the artwork registry as fractions — see the
  entry above — but they are the same numbers.)
  While the reserve was soft an over-generous bottom cost nothing; as geometry
  it costs a line of text, so each was re-measured by rasterising its `bgi` at
  frame size and scanning down from the text rectangle for the first non-paper
  pixel. Entries with ornament below keep its clearance; entries with nothing
  below share a flat 12px margin off the `bw` line. Nine of them gain a line at
  the default 16px/1.5. The other nineteen were left alone — eleven of the
  twelve 气泡 entries already sat within 3px of their own ink, and the three
  built on `plaque` / `cloud` / `folded-corner` take most of their reserve from
  those shapes' `textInsets` rather than from `p`.

## Unreleased — 2026-08-16 — text-box catalog: shared tab control, horizontal-only picks, lighter bubble contours

**Severity**: patch

**What changed**: three adjustments to the text-box preset catalog, none of
which touches a published surface — the two entries the catalog was introduced
in are still Unreleased and have been corrected in place rather than reversed
here.

1. `TextBoxPresetPickerComponent` no longer takes a `wm` input and no longer
   splits the catalog by direction. Its tab strip is now `CsSegmentedComponent`
   from `@cses/ui` instead of hand-written buttons.
2. The fixed toolbar's 插入文本框 panel dropped direction controls entirely and
   opens the catalog directly. A catalog pick is always stamped `wm: 'h'` at
   the preset's own proportion; selected-object text settings still change it.
3. The 气泡 tab's four heavy contours were thinned — `ink-shout` 5.2 → 2.6,
   `pixel-frame` 10 → 4, `crimson-oval` 6 → 3.4, `pixel-cloud` 8 → 4 canvas
   units, and `ink-shout`'s impact strokes rescaled with its rim.

**Why**: transposing a preset does not rotate it. Both the Shape path and the
`bgi` surface image stretch (`preserveAspectRatio="none"`), so a vertical
catalog was showing every entry smeared rather than reoriented. Direction is a
frame flag that belongs on top of a pick, not a second copy of the catalog.

The stroke change is about reach, not taste: 气泡 entries draw their contour
inside `bgi` with `bw: 0`, so unlike the 线框 / 矩形 tabs — where the frame is a
real `bw: 2` outline the toolbar can edit — nothing downstream can thin them
afterwards. Tracing the reference sheet literally put four of them at 6–12 real
px, three to six times the other tabs, with no way out.

**Affected ai-skills files**:

- `blockcraft-block.md`
- `blockcraft-plugins-toolbar.md`
- `MIGRATIONS.md`

### Breaking Changes

None shipped. `TextBoxPresetPickerComponent.wm` existed only in an Unreleased
entry; that entry's New APIs list has been corrected instead of deprecating a
never-published input.

### Behavior Changes

- Every tab is now offered unconditionally. `getTextBoxPresetsFor(wm, cat?)`
  and `getTextBoxPresetCategoriesFor(wm)` keep their `wm` parameter and their
  filtering; the picker simply passes `'h'`.
- The tab strip suppresses `mousedown` the same way the preset grid does. Each
  cs-segmented tab is a `<label>` wrapping a radio, so a plain click would pull
  focus out of the editor and drop the selection the picker was opened for;
  cs-segmented commits on `click`, so the default costs nothing.
- 气泡 contours land at roughly 3–5 real px instead of 6–12. Ornaments drawn as
  fat round-capped strokes — confetti capsules, speed bars, the gold gloss arc —
  were left alone; they are shapes, not borders.

## Unreleased — 2026-08-15 — fixed-pixel object groups and local placement planes

**Severity**: minor

**What changed**: Added the internal `object-group` Block, a fixed-pixel local
absolute placement plane, model-first group/ungroup commands on
`BlockPlacementManager`, group-aware responsive object sizing and the bundled
`ObjectGroupToolbarPlugin`. Snapshot Viewer and HTML round-trip preserve the
container, local positions and native child sizing fields.

**Why**: Images use relative `wr/ar` sizing while Shape, TextBox and WordArt use
fixed pixels. Freezing every object to pixels would destroy responsive image
semantics; keeping every child root-relative would deform a composition when
the root width changed. A fixed group plane lets each child retain its native
model while the composition remains stable.

## Unreleased — 2026-08-14 — add the bundled `date` inline embed

**Severity**: minor

**What changed**: a new bundled inline embed `date` renders a frozen date/time
stamp inside the text flow. The `/日期` slash command (`inline:date`, group
`inline`) inserts one carrying the current local time; clicking it opens
`DateInlineExtensionPlugin`'s dialog, which pairs `@cses/ui`'s
`cs-date-time-picker` with an 11-entry format list. Delta shape is
`{insert: {date: 'YYYY-MM-DDTHH:mm'}, attributes: {format}}` — the frozen value
and its display format are stored separately. Both are mirrored onto
`data-bc-date-value` / `data-bc-date-format` on a `span.bc-inline-date` so
DOM-to-Delta round-trips (copy/paste, HTML import) reconstruct from DOM alone.

**Why**: "insert today's date" is a baseline document affordance, and doing it
as an inline embed rather than a block keeps it inside the sentence where
authors want it. Two decisions are load-bearing. The value is a **local
wall-clock stamp, frozen at insertion** — not a UTC instant and not recomputed
at render time — so every collaborator in every timezone reads the same thing;
a live clock would make the document's content depend on when it was opened.
And the format lives in `attributes`, not inside the value, so switching format
is a pure presentation change that can never rewrite or lose the frozen stamp.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-app.md`
- `blockcraft-plugin.md`
- `blockcraft-adapter.md`
- `blockcraft-toolbar.md`
- `blockcraft-plugins-toolbar.md`
- `blockcraft-plugins-ref.md`
- `blockcraft-perf.md`
- `MIGRATIONS.md`

### New APIs / Features

- `ObjectGroupBlockSchema`, `ObjectGroupBlockComponent` and
  `BLOCK_OBJECT_GROUP_FLAVOUR` plus the fixed
  `BLOCK_OBJECT_GROUP_PADDING` (8 layout pixels).
- `BlockObjectGroupProps` and `normalizeBlockObjectGroupProps()`.
- `BlockPlacementManager.canGroup()`, `group()`, `canUngroup()`, `ungroup()`,
  `isObjectGroup()`, `isInObjectGroup()` and `updateObjectGeometry()`.
- `BlockObjectAlignment`, `BlockPlacementManager.canAlignObjects()` and
  `alignObjects()` for model-only rotation-aware object alignment.
- `BlockObjectSizingManager.getReferenceWidth()` and `resolveForBlock()`.
- `ObjectGroupToolbarPlugin` and `ObjectGroupToolbarComponent`.

### Migration Recipe

`createBundledEditorCapabilities()` registers the new Schema and Plugin
automatically. Manual capability assemblies that want grouping should add both,
with the group Plugin before per-flavour object toolbars:

```typescript
const schemas = new SchemaManager([
  RootBlockSchema,
  PlacementLayoutBlockSchema,
  ObjectGroupBlockSchema,
  ImageBlockSchema,
  ShapeBlockSchema,
]);

const plugins = [
  new ObjectGroupToolbarPlugin(),
  new ImgToolbarPlugin(),
  new ShapeToolbarPlugin(),
];
```

Live ratio-sized block components should use the block-aware resolver:

```typescript
// before: always root-relative
doc.objectSizing.resolve(block.flavour, block.props);

// after: root-relative normally, group-relative for direct group members
doc.objectSizing.resolveForBlock(block.id, block.flavour, block.props);
```

### Behavior Changes

- A direct child of `object-group` is structurally absolute and its `position`
  is local to the group rather than root content.
- Group creation requires at least two contiguous, same-layer direct root
  absolute objects. It computes a rotation-aware fixed frame and moves existing
  IDs without cloning.
- Ratio-sized images preserve their pixel frame by converting `wr` between the
  root width and the inset group content width when grouping/ungrouping.
- Persisted group `width/height` describe an outer frame with an 8px inset on
  every side; member positions and ratio sizing use the inner content plane.
- Member move/resize/rotation tightens the rotation-aware group frame in the
  same transaction and logs `[ObjectGroup][performance]` timing metrics.
- A selected group moves from four edge hit bands; its first content click only
  selects the group and the second enters a member. Selection on any descendant
  keeps the ancestor frame visible, and subsequent member pointer events stay
  owned by that member's object Plugin.
- Only the group owns a root-stack layer. Group members reject `setLayer()` and
  forward/backward moves. Image/Shape/WordArt member toolbars omit layout and
  stack controls; TextBox omits its complete 布局 entry and panel.
- 组合 and 取消组合 use `bc_combination` and `bc_quxiaozuhe`.
- A contiguous multi-object selection exposes six single-axis alignments,
  combined center alignment, and horizontal/vertical distribution. Alignment
  accepts mixed root layers and existing groups, writes only `position` in one
  transaction, and leaves the stricter group eligibility rule independent.
- Layout UI uses `bc_buju` for its entry,
  `bc_tuwenraopaiqianrushi` for 嵌入型,
  `bc_tuwenraopaishangxiashi` for 上下型 and `bc_tuwenraopai` for
  四周型环绕.
- User-driven group resize, group rotation and nested groups are not part of V1.

## Unreleased — 2026-08-15 — model-drive fixed object height estimates

**Severity**: patch

**What changed**: Built-in Shape and WordArt Schemas now estimate an unmounted
flow block from its normalized persisted `props.height` through
`metadata.virtualization.estimateHeight`.

**Why**: These objects already persist an authoritative fixed pixel frame.
Using a generic per-flavour fallback made tall offscreen objects reserve the
wrong height until their DOM mounted and was measured.

- `blockcraft-embed.md`
- `blockcraft-plugins-ref.md`
- `blockcraft-plugins-inline.md`
- `blockcraft-plugins-block.md`

### New APIs / Features

- `INLINE_DATE_EMBED_KEY`, `INLINE_DATE_CLASS`, `INLINE_DATE_FORMAT_ATTR`
- `INLINE_DATE_FORMATS`, `DEFAULT_INLINE_DATE_FORMAT`, `InlineDateFormat`,
  `InlineDateData`
- `createInlineDateDelta()`, `readInlineDateDelta()`, `readInlineDateElement()`,
  `closestInlineDateElement()`
- `formatInlineDateValue()`, `toInlineDateValue()`, `parseInlineDateValue()`,
  `isInlineDateFormat()`
- `createInlineDateEmbedConverter()` — a factory, not a shared constant, because
  bundled capabilities require one converter instance per document
- `DateInlineExtensionPlugin` (runtime id `date-inline-extension`),
  `InlineDateEditDialog`, `InlineDateEditResult`
- CSS class `.bc-inline-date` (plus `.editing`), themed in
  `themes/blocks/inline-date.scss`

### Migration Recipe

Nothing to change — the embed, the plugin and the slash command are all
registered automatically by `createBundledEditorCapabilities()`. Hosts that
build their own capability list opt in explicitly:

```typescript
// embeds
[INLINE_DATE_EMBED_KEY, createInlineDateEmbedConverter()],

// plugins
new DateInlineExtensionPlugin(),
```

**Watch for a key collision.** The bundled list now occupies the `date` key,
and `additionalEmbeds` is appended rather than merged — so a host that was
already passing its own `date` converter through
`createBundledEditorCapabilities({additionalEmbeds})` will now throw
`Duplicate Embed name: date` from `validateBundledEditorCapabilities()`. The
host-wins merge in `withDefaultEmbedConverters()` (the `DocConfig.embeds` path)
is unaffected. Rename the host key, or drop it if the bundled embed suffices.

## Unreleased — 2026-08-15 — make placement structural and split position from layer

**Severity**: major

**What changed**: Object layout mode is now derived from the block tree instead
of `props.placement.mode`. A direct root child is relative flow, while a direct
child of the root `placement-layout` is absolute. Absolute objects persist one
atomic `props.position: {x, y}` value in root-content layout pixels and an
independent optional `props.placementLayer: 'under'`; omission means `over`.
Relative objects persist neither field.

**Why**: Persisting mode, coordinates, unit and layer in one placement record
duplicated structural truth and made a drag rewrite unrelated layout state.
Separating structural mode, atomic coordinates and stacking lets concurrent
dragging replace only one coherent `{x, y}` object while layer commands remain
independent. The contract also leaves a clean structural boundary for future
group-local absolute layout.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-app.md`
- `blockcraft-plugins-util.md`
- `MIGRATIONS.md`

### Breaking Changes

- `IBlockProps.placement` and `BlockPositionState` were removed.
- `IBlockProps.position?: BlockPosition` and
  `IBlockProps.placementLayer?: 'under'` replace the old record.
- `resolveBlockPlacement()` and `resolvePlacementXInPixels()` were removed.
- Absolute coordinates no longer accept a percentage-x legacy form or a
  persisted `unit`; both axes are root-content layout pixels.
- Layout mode must be determined through `doc.placement.getState()` /
  `isInAbsoluteLayout()` or parent structure, not a props field.

### New APIs / Features

- `BlockPosition` represents the atomic persisted `{x, y}` coordinate object.
- `resolveBlockPosition()` normalizes that coordinate object.
- `resolvePlacementLayer()` resolves omitted/invalid values to `over`.

### Migration Recipe

```typescript
// before
const props = {
  placement: {
    mode: "absolute" as const,
    x: 120,
    y: 240,
    unit: "px" as const,
    layer: "under" as const,
  },
};

// after: insert/move this block under placement-layout
const props = {
  position: { x: 120, y: 240 },
  placementLayer: "under" as const,
};
```

For relative flow, keep the block as a direct root child and omit both fields.
No old snapshot compatibility is provided because this contract changed before
the placement format was formally released; regenerate unreleased fixtures and
stored development data with the new shape.

### Behavior Changes

- Drag release replaces `position` once; it does not rewrite mode or layer.
- Layer changes update `placementLayer` and/or child order without rewriting
  `position`.
- Returning to flow moves the block structurally and clears both persisted
  absolute-only fields.
- Absolute → inline/wrap conversion reanchors into root flow before replacing
  the block and never inserts into a nearby absolute object's editable child.
- Live and Snapshot DOM emit `data-bc-placement="absolute"` only for absolute
  children. They no longer project a `relative` marker.

## Unreleased — 2026-08-14 — organize the fixed toolbar and make it container-responsive

**Severity**: patch

**What changed**: `FixedTextToolbarComponent` now keeps Shape, text box,
WordArt, Table, columns, image and video/audio as individually visible insertion
actions at every width. Word-like command groups retain visual separators and
accessible names without persistent caption text. Its layout responds to the
toolbar container through one `ResizeObserver`: a complete wide surface and a
frequency-prioritized medium/compact surface. Formatting and insertion now stay
as non-shrinking siblings in one horizontal scroll range.

**Why**: Insertion capabilities must remain directly discoverable. Responsive
space should instead come from lower-frequency formatting controls rather than
collapsing the whole insertion domain.

**Affected ai-skills files**:

- `blockcraft-plugins-formatting.md`
- `blockcraft-toolbar.md`
- `MIGRATIONS.md`

### Behavior Changes

- Insertion capabilities and their existing pickers remain individually
  exposed at all widths.
- Responsive mode uses the component's actual inline size and rendered
  overflow of its visible formatting/insertion sections rather than viewport
  media queries, fixed pixel breakpoints or projected dropdown templates. It
  first tries the complete layout, then moves font family/scale, character
  spacing and line height into **更多格式** while omitting superscript/subscript,
  inline link and inline formula. If content still overflows, bold, italic,
  underline, strike-through, inline code, superscript and subscript collapse
  into one **文字格式** dropdown.
- Visible formatting and insertion groups are centered in every responsive
  tier while they fit. The toolbar progressively condenses before scrolling;
  only the narrowest tier exposes one thin horizontal scrollbar and preserves
  the inline start. Insertion no longer compresses, covers or independently
  scrolls past the formatting section.
- Column-oriented float-toolbar menus constrain items with border-box sizing,
  hide horizontal overflow and keep long lists vertical-scroll-only.
- Paragraph line height is enabled for mixed multi-block selections when at
  least one selected block is editable. Applying it updates eligible editable
  rich-text blocks only; other text-format controls keep their stricter
  all-selected-blocks-editable rule.
- The floating text toolbar and object-specific toolbars are unchanged.

## Unreleased — 2026-08-14 — group the text-box catalog into shape tabs

**Severity**: minor

**What changed**: `TEXT_BOX_PRESETS` grew from 8 to 37 entries, grouped into
Word-style tabs (线框 / 矩形 / 气泡) via a new optional `cat` field. The retained
**默认白框** leads 线框 rather than occupying a separate 精选 category. Each
shape tab carries both geometry-only entries built from the Shape
catalog and decorated entries whose whole appearance — border, texture and
ornament — is a drawing named through `bgi`. (Those drawings were inlined as
`data:image/svg+xml` URIs at first; a later entry above moves them into the
artwork registry and leaves only a reference in the document.) The preset picker
gained a `CsSegmentedComponent` tab strip and thumbnails that render the surface
image, detail strokes and even-odd fills.

**Why**: a flat list of eight entries could not express Word's shape
categories, and geometry alone cannot produce hand-drawn borders, ribbons or
multi-color ornament — a Shape shell paints one fill and one stroke. Painting
the ornament into the surface image keeps that expressiveness without a new
Block, a new render path, or any external asset.

**Affected ai-skills files**:

- `blockcraft-block.md`
- `blockcraft-plugins-toolbar.md`
- `MIGRATIONS.md`

### New APIs / Features

- `TEXT_BOX_PRESET_CATEGORIES`, `TextBoxPresetCategory` and
  `TextBoxPresetEntry` are exported.
- `TextBoxPresetDefinition` accepts optional `cat` and `wm`.
- `getTextBoxPresetsFor(wm, cat?)` and `getTextBoxPresetCategoriesFor(wm)`
  return the entries and tabs valid for a direction.

### Behavior Changes

- The picker renders one tab at a time rather than the whole catalog. It is
  horizontal-only and always queries `getTextBoxPresetsFor('h', cat)`: direction
  is a frame flag applied on top of a pick, not a second copy of the catalog.
  The query functions still take `wm` for callers that do need it.
- Decorated presets set `sh: 'rectangle'` with `bw: 0` / `fo: 0`; the shape
  exists only to define the clip region, because the surface image is clipped
  to the shape path. A non-rectangular shell would crop the ornament and limit
  strokes to one width and color.
- Preset ids remain non-persisted catalog state. `TextBoxPresetId` is still a
  literal union: every catalog module ends in
  `as const satisfies readonly TextBoxPresetDefinition[]`, because an explicit
  array annotation anywhere in the chain widens `id` to `string`.
- Surface images stay under 1.6 KB each and use only the shared palette.
- The 线框 / 矩形 / 气泡 tabs split responsibility between the two layers: the
  frame is a real `bw` outline on the chosen shape, so it stays editable and
  keeps a constant width at any frame size, while `bgi` carries ornament only.
  气泡 is the deliberate exception — a speech balloon is not a rectangle with a
  badge on it, so those entries set `bw: 0` and draw the contour themselves.
- Because the surface image is clipped to the shape and the outline paints above
  it, ornament cannot bleed past the frame or interrupt the border. Entries whose
  source art does both settle for ornament tucked inside the edge. One entry
  escapes this by picking `folded-corner`, whose `detailPath` makes the notch
  part of the real border.
- Card-shaped tabs set `fo: 1` over a white `backColor`. A transparent card lets
  a colored page show through while the ornament keeps its own hardcoded white,
  which reads as stray white marks rather than as a card.
- The editable safe area is reverse-engineered per drawing from its innermost
  extent — for a curve that means its true extreme, not its bounding box — and
  stored as proportional `textInsets`. Decorated entries keep `p` at zero so a
  fixed second reserve does not stack underneath it.

## Unreleased — 2026-08-14 — add Word-like vertical text direction to text boxes

**Severity**: minor

**What changed**: `text-box` gained a compact `wm` writing-direction flag
(`'h'` | `'v'`, default `'h'`). A vertical frame renders `writing-mode:
vertical-rl`, projected through the new `--bc-text-box-writing-mode` variable
shared by the live Block and Snapshot Viewer. The bundled fixed toolbar inserts
horizontal catalog styles; writing direction is changed from the object rail's
**文本 / 文字方向** control, whose two alignment
rows relabel themselves per direction. The default frame outline is now black.

**Why**: vertical text is the defining visual of Chinese poster-style
templates, and a frame-level flag reuses the existing paragraph children,
Y.Text model and IME path instead of introducing a second text representation.
CSS logical axes already flip alignment and block stacking, so the model needs
one flag rather than a mirrored set of properties.

**Affected ai-skills files**:

- `blockcraft-block.md`
- `blockcraft-plugins-toolbar.md`
- `blockcraft-theme.md`
- `blockcraft-adapter.md`
- `MIGRATIONS.md`

### New APIs / Features

- `TextBoxWritingMode` and `DEFAULT_VERTICAL_TEXT_BOX_SIZE` are exported.
- `TextBoxBlockProps.wm` and `NormalizedTextBoxBlockProps.wm` carry the
  direction; `normalizeTextBoxProps()` defaults it to `'h'` and rejects any
  other value.
- `TextBoxPresetDefinition` gained optional `cat` (catalog tab) and `wm`
  (directions the preset is offered in; omitted means both).
  `TEXT_BOX_PRESET_CATEGORIES` and `TextBoxPresetCategory` are exported.
- `--bc-text-box-writing-mode` exposes the resolved direction to live and
  Snapshot Viewer themes.

### Migration Recipe

Existing documents require no migration — an absent `wm` normalizes to `'h'`
and renders exactly as before.

```typescript
const snapshot = TextBoxBlockSchema.createSnapshot("正文", {
  width: 120,
  height: 240,
  wm: "v",
});

doc.crud.updateBlockProps(textBoxId, { wm: "h" });
```

### Behavior Changes

- `DEFAULT_TEXT_BOX_PROPS.borderColor` changed from `#64748B` to `#000000`,
  and the theme's `--bc-text-box-border-color` fallback follows. Existing
  documents persist their own outline color and are unaffected; only frames
  created without an explicit appearance pick up the new default.
- Fixed-toolbar catalog picks are stamped `wm: 'h'`; selected-object settings
  remain the place to change direction.
- Host code can still create a vertical frame with `wm: 'v'`, but must provide
  suitable geometry; the fixed toolbar no longer transposes catalog defaults.
- Text-box children now space themselves with `margin-block-end`. Under
  `horizontal-tb` this resolves to the previous `margin-bottom`, so horizontal
  frames are unchanged; vertical frames get correct inter-block spacing.
- The embedded preset catalog no longer renders its own heading, because every
  embedded host already supplies one.
- HTML round-trips the direction as `data-bc-wm`. Markdown stays
  presentation-lossy and drops it.
- Known limitation, unchanged by this release: a caret that leaves a
  fixed-size frame is not scrolled into view, because
  `SelectionManager.scrollSelectionIntoView()` only scrolls the document-level
  container on its vertical axis. This already affected horizontal frames;
  vertical frames surface it on the horizontal axis.

## Unreleased — 2026-08-14 — add composable Word-like text boxes

**Severity**: minor

**What changed**: BlockCraft now exports an independent `text-box` container
Block and `TextBoxToolbarPlugin`. A text box combines fixed
width/height/rotation and relative/absolute object placement with the existing
compact `p/bgi/bgs/bgx/bgy/bgo` surface contract. Its content remains ordinary
paragraph/list/blockquote child Blocks, and the bundled editor adds a one-shot
drawing action, live resize/rotation, Shape-backed background geometry,
optional WordArt-compatible text presentation, preset-first styling, Snapshot
Viewer output and lossless HTML import/export. Padding and background-image
fields remain model/API capabilities. Whole-frame selection opens a Word-style
vertical rail with click-owned layout/style/shape/text settings cards built
from CSES controls; picture fill uses the host file service and the toolbar does
not expose raw padding or URL controls.

**Why**: Word-style text boxes need stable drawing-object geometry without
turning every Block into a padded image surface or duplicating the editor's
Y.Text/IME/collaboration model inside a special leaf.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-plugin.md`
- `blockcraft-plugins-ref.md`
- `blockcraft-plugins-toolbar.md`
- `blockcraft-plugins-formatting.md`
- `blockcraft-toolbar.md`
- `blockcraft-adapter.md`
- `blockcraft-theme.md`
- `MIGRATIONS.md`

### New APIs / Features

- `TextBoxBlockSchema`, `TextBoxBlockComponent`, `TextBoxBlockProps`,
  `NormalizedTextBoxBlockProps`, `DEFAULT_TEXT_BOX_PROPS` and
  `normalizeTextBoxProps()` are exported.
- `TEXT_BOX_PRESETS`, `getTextBoxPreset()`, `TextBoxPresetDefinition`,
  `TextBoxPresetPickerComponent`, `TextBoxWordArtStyle`,
  `normalizeTextBoxWordArtStyle()` and `serializeTextBoxWordArtStyle()` expose
  catalog-side presets and the compact WordArt value-object boundary.
- `ShapePickerComponent.supportsTextOnly` filters line/connector geometries
  that cannot own a text frame.
- `ShapePickerComponent.embedded` and `TextBoxPresetPickerComponent.embedded`
  remove standalone popup chrome when the catalogs are composed inside a
  settings card.
- `TextBoxToolbarPlugin`, `TextBoxToolbarComponent`, `TextBoxToolbarAction` and
  `TextBoxToolbarPropsPatch` provide preset, shape, picture-fill, detailed
  WordArt-compatible text, placement, stack and deletion commands.
- `TextBoxToolbarPanel` and `TextBoxToolbarSide` describe the public rail panel
  state and its right/left fallback placement.
- `TextBoxBlockSchema.createSnapshot(text?, props?)` creates a fixed frame with
  one normal paragraph. The bundled factory registers both Schema and Plugin.

### Migration Recipe

Existing documents require no migration. A custom Schema composition can opt
in explicitly:

```typescript
const schemas = new SchemaManager([
  ParagraphBlockSchema,
  PlacementLayoutBlockSchema,
  TextBoxBlockSchema,
]);

const plugins = [new TextBoxToolbarPlugin()];

const snapshot = TextBoxBlockSchema.createSnapshot("正文", {
  width: 320,
  height: 160,
  sh: "rounded-speech-bubble",
  p: [12, 20],
  bgi: "https://cdn.example.com/paper.png",
});
```

Preset IDs are catalog/UI state and are not persisted. Applying a preset writes
its concrete props so later catalog changes cannot restyle existing documents.
The optional `wa` prop is a canonical serialized primitive produced by
`serializeTextBoxWordArtStyle()`; this keeps nested gradient arrays out of the
single-value Y.Map boundary while preserving the complete WordArt contract.

All clients in one collaborative room must register the new flavour before a
writer persists it; the live editor still treats unknown Block flavours as a
schema error.

### Behavior Changes

- The bundled fixed toolbar shows **插入文本框** only when the Schema is
  registered. It creates an absolute `over` object only when drawing commits,
  then enters its first paragraph.
- Text boxes expose top-bottom/under/over in the first release. They do not
  advertise inline or wrap because a multi-Block container has no inline Embed
  adapter.
- The object rail maps top-bottom to **随文字移动** and under/over to **固定在页面上**.
  Word Square/Tight/Through wrapping remains hidden until the placement domain
  owns a real block-wrap and anchor representation.
- Shape/text slider drags keep preview state locally and write once on gesture
  completion. CSES ColorPicker/Select sibling panes remain owned by the active
  text-box toolbar while their originating control is open.
- HTML preserves geometry, placement and surface fields. Markdown deliberately
  flattens to readable ordinary children and drops drawing appearance.

## Unreleased — 2026-08-14 — add compact document, text and paragraph typography

**Severity**: minor

**What changed**: BlockCraft now persists document defaults as root `ff/fs/lh`,
paragraph line height as editable-block `lh`, and selection typography as
compact inline `t:ff/t:fs/t:ls`. The fixed text toolbar exposes separate
font-family, relative-scale, character-spacing, alignment and line-height
dropdowns; the floating text toolbar keeps its previous compact formatting
surface. Document defaults deliberately remain host/document-settings owned.
Live
rendering, Snapshot Viewer and HTML import/export share the same bounded
projection.

**Why**: Font and paragraph settings have different ownership and selection
semantics. Compact semantic fields avoid repeating CSS stacks/units in every
Y.Text run, while a shared catalog keeps rendering and external HTML safe.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-block.md`
- `blockcraft-inline.md`
- `blockcraft-adapter.md`
- `blockcraft-theme.md`
- `blockcraft-plugins-formatting.md`
- `MIGRATIONS.md`

### New APIs / Features

- `INLINE_TYPOGRAPHY_ATTRS`, `TYPOGRAPHY_FONT_FAMILIES`, shared presets and
  normalization/resolution helpers are exported.
- `ITextStyles` accepts `t:ff`, `t:fs`, `t:ls`; `IEditableBlockProps` accepts
  `lh`; `RootBlockModel.props` accepts `ff`, `fs` and `lh`.
- `ITextCommonAttrs.typography` and `.paragraph` distinguish inherited
  (`null`) from mixed/unsupported (`undefined`) toolbar values.

### Migration Recipe

Existing `s:fontFamily`, `s:fontSize` and `s:letterSpacing` content remains
read-compatible. New writes should use semantic patches:

```typescript
toolbar.formatText(createInlineTypographyPatch("ff", "kai"));
toolbar.formatText(createInlineTypographyPatch("fs", 1.25));
toolbar.updateBlockProps({ lh: 1.5 });

// A host-owned document settings surface may update root defaults.
doc.crud.updateBlockProps(doc.rootId, { ff: "serif", fs: 18, lh: 1.6 });
```

Use `null` to remove a field. Neutral inline scale `1` and letter spacing `0`
are omitted by `createInlineTypographyPatch()`.

### Behavior Changes

- Font stacks come from a short safe catalog covering system, common web/Office
  and Chinese families; arbitrary inline CSS is not a font-selection product
  contract.
- Shared selection presets now cover relative scale `0.5×`–`3×` and character
  spacing `-0.1em`–`0.5em`. Character-spacing menus and triggers display the
  real numeric `em` value; the model continues to persist only compact numbers.
- `lh` is a unitless ratio. Cross-block changes use one Yjs transaction and
  skip non-editable/plain-text blocks.
- HTML preserves supported root/block/inline typography with `data-bc-*` plus
  portable CSS. Markdown remains presentation-lossy by design.
- The fixed toolbar never mutates document-level defaults; the floating text
  toolbar does not expose the new typography controls.
- Selection font size remains relative scaling (`t:fs`); no absolute selection
  font-size value is written.
- Fixed-toolbar text and insertion actions occupy one row when possible and
  wrap as two whole sections when width is constrained.

## Unreleased — 2026-08-13 — add opt-in block surface padding and background images

**Severity**: minor

**What changed**: BlockCraft now exports a reusable, opt-in `BlockSurfaceProps`
contract with one CSS-like numeric padding shorthand and a bounded background-image
descriptor. The bundled `render-unit` is the first consumer: its live view,
Snapshot Viewer, HTML adapter and model-only virtualization estimate now share
the same normalizer. Background images render as decorative `<img>` layers so
existing print/PDF image decoding can wait for them.

**Why**: Word-like text containers need persisted inset and image-surface data,
but applying one box model to every Block would conflict with paragraphs,
tables, shapes and page margins. A reusable opt-in value contract establishes
the data/render boundary without turning `render-unit` into a complete floating
text-box object.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-data.md`
- `blockcraft-adapter.md`
- `blockcraft-theme.md`
- `MIGRATIONS.md`

### New APIs / Features

- `BlockSurfaceProps`, `BlockSurfacePadding`, `BlockSurfaceImageFit`,
  `ResolvedBlockSurface` and `ResolvedBlockSurfaceImage` are exported from the framework.
- `normalizeBlockSurfaceProps()`, `resolveBlockSurface()` and
  `blockSurfaceImageFitToObjectFit()` provide one bounded projection contract.
- `RenderUnitBlockProps` extends `BlockSurfaceProps`, and
  `RenderUnitBlockSchema.createSnapshot(meta?, props?)` accepts the new fields.
- `--bc-render-unit-padding-top/right/bottom/left` expose the resolved content
  insets to live and Snapshot Viewer themes.

### Migration Recipe

No existing document migration is required. Hosts can opt a content region in:

```typescript
const region = RenderUnitBlockSchema.createSnapshot(
  {},
  {
    p: [16, 24],
    bgi: "https://cdn.example.com/paper.png",
    bgs: "cover",
  },
);

doc.crud.updateBlockProps(regionId, { p: [16, 32] });
doc.crud.updateBlockProps(regionId, { bgi: null });
```

### Behavior Changes

- Padding is clamped to `0..1000` layout pixels; image positions to `0..100`
  percent and opacity to `0..1`. Missing image options resolve to
  `cover / 50% 50% / 1`.
- Persisted fields use compact CSS-style keys: `p` and
  `bgi/bgs/bgx/bgy/bgo`; the HTML envelope mirrors those names as
  `data-bc-*` attributes.
- `javascript:` and `vbscript:` image sources are rejected. Raw CSS background
  strings are never persisted or interpreted.
- HTML uses a surface-preserving `<section data-bc-block="render-unit">` envelope.
  Standard Markdown remains intentionally presentation-lossy and keeps only the
  region's readable child content.
- This additive surface contract does not add size, rotation, placement,
  resizing or insertion UI; those remain work for a dedicated text-box object.

## Unreleased — 2026-08-13 — add content-region background and border colors

**Severity**: minor

**What changed**: the bundled `render-unit` model now accepts optional
`backColor` / `borderColor` props and projects them consistently in the live
editor and Snapshot Viewer. The existing zero-config `CalloutToolbarPlugin`
also recognizes `render-unit`, reusing one container appearance overlay instead
of adding another stateful Plugin. The bundled region Schema now uses
`bc_icon bc_erjidaohang_caogaoxiang`.

**Why**: template content regions need the same persisted surface styling as
highlights while keeping one overlay lifecycle, one readonly boundary and one
Yjs mutation path.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-plugins-ref.md`
- `blockcraft-plugins-toolbar.md`
- `blockcraft-theme.md`
- `MIGRATIONS.md`

### New APIs / Features

- `RenderUnitBlockModel.props` includes optional `backColor` and `borderColor`.
- Region themes can consume `--bc-render-unit-background-color` and
  `--bc-render-unit-border-color` from both live and snapshot surfaces.

### Behavior Changes

- A text selection in a direct editable `render-unit` child opens the shared
  container toolbar with background and border palettes only.
- Selecting an empty `render-unit` as a whole also opens the toolbar.
- Region colors style only the container shell and never cascade model writes
  into its children. Readonly and stale-block checks remain fail-closed.

## Unreleased — 2026-08-13 — apply BlockController colors to multi-block selections

**Severity**: minor

**What changed**: `BlockControllerPlugin` now keeps its built-in **颜色** menu
for a cross-block selection whenever at least one covered block is an eligible,
writable editable flow block. Picking a background or border color updates that
stable-ID subset in one Yjs transaction, including virtualized middle blocks;
other selected block types and protected blocks remain untouched.

**Why**: Block appearance is a block-level formatting command, so paragraph
ranges should not require repeating the same color choice one block at a time.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-plugins-block.md`
- `MIGRATIONS.md`

### Behavior Changes

- Mixed initial colors render with no active swatch until the user chooses one.
- A mixed range exposes the menu as long as it contains a writable editable
  target. Non-editable and already-protected selected blocks are skipped.
- If the selection changes, a target disappears, or a target becomes protected
  while the picker is open, the color action fails closed without a model write.

## Unreleased — 2026-08-13 — add colon Emoji type-ahead

**Severity**: minor

**What changed**: `BlockTransformerPlugin` now opens a searchless CSES
EmojiPicker when a valid half-width `:` is typed in rich text. Characters after
the colon remain in Y.Text and drive the picker's public `csQuery`; selection
replaces the complete `:query` range through one model delta operation. All
built-in BlockTransformer and Callout EmojiPicker surfaces explicitly use the
`zh-CN` locale.

**Why**: Inline Emoji insertion should stay in the writing flow instead of
requiring the slash menu and a second search field.

**Affected ai-skills files**:

- `blockcraft-plugins-block.md`
- `blockcraft-plugins-toolbar.md`
- `MIGRATIONS.md`

### Behavior Changes

- `:` opens Emoji type-ahead at any position in rich editable text; the existing
  `/` / `、` slash-menu trigger path is unchanged.
- Deleting/replacing the colon, entering whitespace, leaving the query range,
  destroying the block, or pressing `Escape` closes the picker.
- With the `:` picker open, the first `ArrowUp` / `ArrowDown` / `ArrowLeft` /
  `ArrowRight` enters the Emoji grid without moving the document caret. The
  picker then owns four-direction navigation and `Enter` through a virtual
  active option while real focus stays in the editor, so further text and IME
  input can continue refining `:query`. `Tab` / `Shift+Tab` cycle categories,
  and `Escape` closes the picker. BlockTransformer owns these key bindings and
  delegates semantic movement/selection to the CSES picker methods.
- `/emoji` remains available and continues to show EmojiPicker's search input.
- Built-in EmojiPicker labels, search terms and category text use Chinese.

## Unreleased — 2026-08-13 — align the CSES UI peer to 4.26.1

**Severity**: patch

**What changed**: BlockCraft now installs and requires the exact
`@cses/ui@4.26.1` peer for its shared buttons, menus, tooltips, EmojiPicker and
IconPicker surfaces.

**Why**: Keep BlockCraft's development dependency, published peer contract and
host installation guidance on the latest compatible CSES UI release instead
of resolving different component-library versions in development and consumer
applications.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-toolbar.md`
- `MIGRATIONS.md`

### Migration Recipe

```bash
pnpm add @cses/ui@4.26.1
```

## Unreleased — 2026-08-13 — show selection state for inline Embeds

**Severity**: patch

**What changed**: Every mounted inline Embed, including host-registered
converters, now receives the ephemeral `.bc-inline-embed--selected` class on
its outer `c-element` while its full one-length model range is covered by the
local selection. The base theme paints a selection background on that atomic
wrapper, without a border, outline or ring.

**Why**: Embed views live inside non-editable atomic content, so browsers do not
paint their ordinary native `::selection` feedback. The model selection was
already correct, but a Shift+Arrow range that first covered only an Embed could
appear to have disappeared.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-embed.md`
- `blockcraft-selection.md`
- `blockcraft-theme.md`
- `MIGRATIONS.md`

### Behavior Changes

- Selecting a range that fully covers any inline Embed now paints the wrapper's
  selection state; a collapsed caret before or after it does not.
- The state is presentation-only and does not change Delta content,
  converter-owned DOM, copy/cut semantics or host converter overrides.

## Unreleased — 2026-08-13 — restore editor-owned input styling

**Severity**: patch

**What changed**: Built-in editor overlays no longer attach `CsInputDirective`
to their native inputs and textareas. Formula source, link editing,
find/replace, comments, media/embed URLs, code-block naming, attachment renaming
and divider label controls once again use their existing component-scoped
BlockCraft styles. CSES UI buttons and the other generic controls are unchanged.

**Why**: The generic input directive overrides the compact geometry and focus
presentation owned by these editor-specific surfaces. In particular, the
formula textarea lost its original borderless editor appearance.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-toolbar.md`
- `MIGRATIONS.md`

### Behavior Changes

- Built-in editor input surfaces render with their previous local styles and
  local `.error` / wrapper validation classes instead of CSES input styling.
- This is an internal presentation rollback; host APIs and model data are
  unchanged.

## Unreleased — 2026-08-13 — unify block and inline slash commands

**Severity**: minor

**What changed**: `BlockTransformerPlugin` now opens one grouped insertion menu
from an empty paragraph and can insert both blocks and inline content. The
built-in inline catalogue contains formula, mention, Emoji, CSES Icon, link and
inline image. Hosts can append commands through the new options constructor,
register or unregister commands at runtime, and `MentionPlugin.openAt()` exposes
the existing mention flow to model-owned command surfaces. Menu search now
supports Chinese pinyin initials, and its keyboard navigation uses one owned
event route with a WebView fallback.

**Why**: Document authors need one searchable Notion/Yuque-style command surface
for both block and inline insertion, while keeping `/` unambiguous inside normal
text. The empty-paragraph boundary preserves ordinary slash typing and still
reuses the editor's inline embed and shared CSES picker systems without
bypassing Yjs.

**Affected ai-skills files**:

- `blockcraft-plugins-block.md`
- `blockcraft-plugins-inline.md`
- `blockcraft-plugins-ref.md`
- `blockcraft-block.md`
- `MIGRATIONS.md`

### New APIs / Features

- `BlockTransformerPluginOptions` with optional `transformList` and `commands`.
- `SlashCommandItem`, `SlashCommandContext`, `SlashCommandGroup`, and grouped
  menu metadata. `SlashCommandContext.replace()` is a collaboration-safe,
  single-use replacement for `/query` and can resolve after an async picker.
  Host commands override a built-in command when their stable IDs match.
- `BlockTransformerPlugin.registerCommand()`, `registerCommands()`, and
  `unregisterCommand()` allow independently loaded host extensions to contribute
  and clean up slash commands at runtime. Stable-ID registrations are stacked,
  so disposing the latest override reveals the previous one.
- `IBlockTransformConfig` adds optional `keywords`, `searchAlias`, and
  `markdownHint`; `description` is now an optional menu-local override of Schema
  `metadata.description`. `SlashCommandItem` adds `searchAlias` and
  `shortcutHint` presentation fields.
- `MentionPlugin.openAt(block, index, replaceLength?)`.
- Built-in inline commands for formula, mention, Emoji, CSES Icon, link and
  inline image. Emoji/Icon selection uses the CSES UI peer components.

### Migration Recipe

The existing array constructor remains source-compatible. Use the options form
only when adding commands:

```typescript
// before: still valid
new BlockTransformerPlugin(blockTransforms);

// after: additive host command
const transformer = new BlockTransformerPlugin({
  transformList: blockTransforms,
  commands: [
    {
      id: "inline:date",
      label: "日期",
      group: "inline",
      run: async (context) => {
        const date = await chooseDate();
        if (date)
          context.replace([
            { insert: date.label, attributes: { "d:date": date.iso } },
          ]);
      },
    },
  ],
});

// Runtime extension; call the returned disposer when the feature unloads.
const dispose = transformer.registerCommand({
  id: "host:approval",
  label: "快捷审批",
  keywords: ["workflow"],
  run: (context) => context.replace([{ insert: "审批" }]),
});
```

### Behavior Changes

- `/` and `、` open the menu only as the first character of an empty paragraph.
  The complete `/query` must remain in that paragraph; other block flavours,
  suffix text, stale and effectively readonly blocks remain excluded. Query
  filtering reads the complete Y.Text value and tolerates the canonical
  selection offset being one projection tick behind the text mutation.
- Choosing a block replaces the slash-command paragraph. Inline commands
  replace the same model-owned `/query` range.
- The searchable menu remains open with an empty result list when no command
  matches, so users can correct the query without retriggering it.
- Search covers labels, IDs, flavours, explicit aliases and host `keywords`, and
  automatically indexes Chinese label/keyword initials (`/gl` matches `高亮块`).
- Block introductions now resolve from `IBlockTransformConfig.description`, then
  Schema `metadata.description`, without mutating the Schema. Markdown syntax,
  keyboard shortcuts, and quick-search aliases render separately: Markdown has
  its own second row in the right-hand hint area, below the keyboard shortcut
  and quick-search alias. Every bundled Block Schema now provides a plain introduction.
  Introduction and group-label text no longer produce search matches.
- `ArrowUp` / `ArrowDown`, `Enter`, and `Escape` are owned by one menu keyboard
  route, with the editor event pipeline retained only as a WebView fallback; this
  avoids duplicate jumps while keeping the caret anchored in the source block.
- Slash-opened EmojiPicker and IconPicker share an editor-owned picker session:
  four-direction keys navigate the grid, Tab / Shift+Tab cycle categories,
  Enter selects, and Escape closes. The capture route also works from each
  picker's search input while leaving text, Backspace, and IME input untouched.
- Async inserts resolve a Yjs relative range and abort safely if the target was
  deleted or protected. All writes continue through Block/DocChain paths.

## Unreleased — 2026-08-13 — enrich divider presentation styles

**Severity**: minor

**What changed**: The divider line catalog grows from four to ten styles with
`fade`, `wave`, `zigzag`, `sketch`, `triple-dot` and `diamond`. The colorful
edge catalog grows from two to six SVG patterns, monochrome lines gain an
independent color palette, and text labels gain font size, emphasis and letter
spacing controls. The former combined `size` selector is split into independent
length, thickness and opacity controls. The style popup keeps a compact
two-column line grid and theme-compatible decorative artwork, adopts CSES UI
controls, and uses the ColorPicker's built-in palette for line and label colors.

**Why**: Documents need both restrained editorial separators and more expressive
decorative accents. Keeping every pattern in the existing divider block avoids
new block types, extra DOM structures and duplicated rendering rules.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-plugins-toolbar.md`
- `MIGRATIONS.md`

### New APIs / Features

- Six additive `DividerBlockModel.props.style` values: `fade`, `wave`,
  `zigzag`, `sketch`, `triple-dot` and `diamond`.
- A two-column line-style selector with named previews for all ten values.
- Text-only top tabs plus CSES Segmented, Slider, ColorPicker, Button and Input
  controls; the palette exposes only CSES built-in theme and standard colors,
  and popup pointer events do not clear the active divider selection.
- Theme-colored SVG masks for wave, zigzag and sketch, shared by the popup,
  plain dividers and text-label segments.
- Four additive colorful edge values: `edge-vine`, `edge-daisy`, `edge-stars`
  and `edge-berries`; the existing `edge-grass` and `edge-flower` remain valid.
- `DividerBlockModel.props.fontSize?: number`, with 14px as the default,
  10–32px rendering bounds and 10 / 12 / 14 / 16 / 18 / 20 / 24 / 28 / 32px toolbar presets.
- `DividerBlockModel.props.lineColor?: string`, applied to monochrome line
  styles and the two line segments around a label, but not to tape or colorful
  SVG edge artwork.
- `DividerBlockModel.props.fontWeight?: 'normal' | 'bold'` and
  `fontStyle?: 'normal' | 'italic'` for label emphasis.
- `DividerBlockModel.props.letterSpacing?: number`, defaulting to 0, clamped to
  0–8px and exposed through 0 / 0.5 / 1 / 1.5 / 2 / 3 / 4 / 6 / 8px presets.
- Exported `DividerLength = 'short' | 'medium' | 'long' | 'full'` and
  `DividerBlockModel.props.length?: DividerLength`, rendered at 25% / 50% / 75%
  / 100% width.
- Exported `DividerThickness = 'thin' | 'regular' | 'thick'` and
  `DividerBlockModel.props.thickness?: DividerThickness`, applied consistently
  to monochrome lines, tape height and colorful SVG artwork size.
- `DividerBlockModel.props.opacity?: number`, clamped to 0.1–1 and applied to
  the whole divider, including tape, artwork and optional label.

### Deprecations

- `DividerBlockModel.props.size` is deprecated with no removal date. It remains
  readable for old snapshots; new toolbar writes use `length` and `thickness`.

### Migration Recipe

Existing snapshots need no data migration. Downstream exhaustive style lists
may optionally add the ten new line/edge values. New code should replace one
combined size write with explicit appearance props:

```typescript
// before: still read for compatibility
divider.updateProps({ size: "large" });

// after
divider.updateProps({ length: "full", thickness: "thick", opacity: 0.8 });
```

Legacy sizes normalize as `thin` → short/thin, `small` → medium/thin,
`medium` (and omitted) → long/regular, and `large` → full/thick. Omitted
typography, `lineColor` and `opacity` retain the prior theme defaults; unknown
styles continue to use the existing divider fallback behavior.

### Behavior Changes

- A decorative line selected on a labeled divider renders the same pattern on
  both sides of the label.
- The two original colorful edge styles retain their identifiers and data but
  render with calmer, theme-compatible botanical SVG artwork; four additional
  patterns extend the same plain and labeled-divider rendering path.
- Label font size affects both tape labels and labels between line/edge
  segments without changing the divider's void-block model.
- Label weight, style and letter spacing follow the same plain/tape/edge render
  path. Line color is independent from label `color` and intentionally
  remains dormant when a colorful edge or tape style is selected.
- Length now has style-independent 25% / 50% / 75% / 100% geometry, while
  thickness controls visual weight without changing width. This intentionally
  normalizes the slightly different widths that legacy `size` used across line,
  tape and edge styles.
- Opacity affects the complete divider presentation and is capped at 10% to
  avoid an invisible selected void block.

## Unreleased — 2026-08-13 — expand Word-like shapes and WordArt catalogs

**Severity**: minor

**What changed**: The built-in Shape catalog grows from 12 to 103 types and is
organized into eight Word-like categories in the fixed insertion toolbar.
WordArt grows from 5 to 16 visual presets, from 5 to 10 safe font stacks, and
from 5 to 15 allowlisted whole-text effects; selected WordArt now exposes
font-family selection directly. Fixed-toolbar Shape and WordArt insertion now
uses a Word-like one-shot drawing gesture instead of creating the object as soon
as a catalog item is picked.

**Why**: Shape and WordArt blocks already owned safe geometry, collaborative
text, placement, resize/rotation and lossless HTML, but the small flat catalogs
made them unsuitable for normal document-authoring workflows. The expanded
catalog stays model-light by keeping category and SVG data outside Yjs.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-adapter.md`
- `blockcraft-plugins-formatting.md`
- `blockcraft-plugins-toolbar.md`
- `MIGRATIONS.md`

### New APIs / Features

- `SHAPE_CATEGORIES`, `ShapeCategoryId` and `ShapeCategoryDefinition`.
- 91 additive `ShapeKind` values across rectangles, basic shapes, lines,
  arrows, equation shapes, flowchart, stars/banners and callouts.
- Optional `ShapeDefinition.detailPath`, `fillable`, `supportsText` and
  `fillRule` capabilities. Existing custom reads of `type`, `label`, `path` and
  `textInsets` remain valid.
- 11 additive `WordArtPresetId` values, 5 additive `WordArtFontId` values and
  10 additive `WordArtEffect` values.
- A font-family menu on the connected WordArt toolbar.

### Migration Recipe

Downstream code with exhaustive switches over the exported unions should add a
fallback or handle the new catalog values:

```typescript
// before
function shapeGroup(kind: ShapeKind) {
  if (kind === "rectangle") return "basic";
  if (kind === "ellipse") return "basic";
  return "legacy-other";
}

// after: prefer the framework-owned category projection
const category = SHAPE_CATEGORIES.find((group) =>
  group.definitions.some((definition) => definition.type === kind),
);
```

Existing snapshots and HTML need no migration. `shapeType` and WordArt props
keep the same fields; new types pass through the existing normalizers and
`data-shape-*` / `data-word-art-*` envelopes.

### Behavior Changes

- The fixed-toolbar shape picker is categorized, bounded and scrollable instead
  of a flat four-column 12-item panel. Cells are compact icon-only controls
  whose names remain available through CSES Tooltip and `aria-label`.
- The 16-card WordArt preset panel uses a compact six-column visual grid;
  preset names remain available through Tooltip and accessible labels.
- Choosing a fixed-toolbar Shape or WordArt item only arms the drawing tool.
  The two entries are available without an editor focus or active Selection and
  are disabled only for readonly documents; Schema absence still hides them.
  Primary-pointer drag previews the final bounds and writes position plus size
  once on release; click/release uses default dimensions. Escape,
  pointercancel, blur, scrolling, readonly changes and teardown cancel without
  a Yjs mutation.
- The eight line/connector appearances paint no fill and do not expose a
  `shape-text` editing surface. They provide Word-like visual geometry only;
  automatic endpoint attachment remains a separate future connector domain.
- Shape geometry with internal construction strokes paints those strokes from
  `detailPath` without allowing SVG's implicit fill closure to distort them.
- WordArt effects remain allowlisted transforms on the single real CSS text
  surface. This expansion does not introduce raw CSS, mirrored SVG glyphs or a
  separate curved-text renderer.

## Unreleased — 2026-08-12 — adopt the CSES EmojiPicker

**Severity**: major

**What changed**: BlockCraft now requires the exact `@cses/ui@4.25.0` peer.
The Callout prefix picker renders `CsEmojiPickerComponent` in BlockCraft's
connected overlay and consumes `csEmojiSelect`. The exported BlockCraft
`EmojiPickerComponent` and its bundled static emoji catalogue were removed.

**Why**: Emoji search, categories, recent items, keyboard behavior and
accessibility now have one owner in the shared CSES component library instead
of a second, smaller implementation inside BlockCraft.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-toolbar.md`
- `MIGRATIONS.md`

### Breaking Changes

- `EmojiPickerComponent` is no longer exported from `@ccc/blockcraft`.
- Hosts must install the exact `@cses/ui@4.25.0` peer.

### Migration Recipe

```typescript
// before
import { EmojiPickerComponent } from "@ccc/blockcraft";
componentRef.instance.emojiSelected.subscribe((emoji) => updatePrefix(emoji));

// after
import { CsEmojiPickerComponent } from "@cses/ui";
componentRef.instance.csEmojiSelect.subscribe(({ emoji }) =>
  updatePrefix(emoji.native),
);
```

When a host already owns positioning and dismissal, render the CSES picker in
its default `panel` mode. Use `csMode="popup"` only when the CSES component
should also own its trigger and Dropdown Overlay.

### Behavior Changes

- Callout selection now closes the picker after updating the prefix.
- The picker gains the CSES search, category, recent-use, virtual rendering and
  keyboard-navigation behavior while preserving external editor focus during
  pointer selection.

## v0.5.0 — 2026-08-12 — common block background and border colors

**Severity**: minor

**What changed**: `IBlockProps` now defines common `backColor` and
`borderColor` overrides whose common projection is limited to editable blocks.
`BaseBlockComponent`, the
base theme and Snapshot Viewer share one surface projection. The built-in
`BlockControllerPlugin` adds an appearance color picker for its current single
flow block while keeping Callout's existing floating toolbar.

**Why**: Background and border styling previously belonged only to individual
blocks such as Callout and table cells. A common Block-domain contract lets
built-in and custom blocks persist, collaborate, undo and render the same
appearance without per-component special cases.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-plugins-block.md`
- `blockcraft-theme.md`
- `MIGRATIONS.md`

### New APIs / Features

- `IBlockProps.backColor?: string | null`
- `IBlockProps.borderColor?: string | null`
- `--bc-block-background-color` and `--bc-block-border-color`
- `data-bc-block-background` and `data-bc-block-border`
- `BlockMenuDropdownItem.menuWidth?: number` for a second-level panel whose
  content needs a width different from the parent menu.
- A zero-config **颜色** second-level menu in `BlockControllerPlugin` for
  background and border colors.

### Migration Recipe

Custom editable blocks can remove local host bindings and use the common props:

```typescript
// before
host: {
  '[style.background-color]': 'props.backColor',
  '[style.border-color]': 'props.borderColor',
}

// after
// Extend BaseBlockComponent and persist backColor/borderColor through
// updateProps(); the base host/theme projects both automatically.
```

Use `null` to delete an override. Existing concrete Callout values remain valid
through Callout's block-specific compatibility surface. Non-editable common
values remain snapshot-compatible but are ignored by the common projection;
`transparent` remains read-compatible and renders as no override.

### Behavior Changes

- Concrete common fills render at the existing
  `--bc-solid-block-background-opacity` value; concrete `borderColor` values
  render as a 1px outline without changing block geometry or adding common
  padding. Every editable block host receives a 4px radius. Block-specific
  focused/selected highlights retain priority over the persisted outline.
  Blockquote maps `borderColor` to its 1px left accent bar and does not draw the
  common rectangular outline.
- The menu edits only its active editable block, is hidden for
  protected/non-editable/internal/multi selections and does not reclaim
  absolute objects from their own toolbars. Non-editable snapshots do not
  receive the common background/outline projection; block-specific legacy
  surfaces such as Callout remain compatible.
- HTML/Markdown adapters keep their existing lossy behavior; snapshots,
  collaboration, internal copy, Snapshot Viewer and print/PDF retain the props.

## v0.4.0 — 2026-08-12 — built-in icon embed and translucent block surfaces

**Severity**: minor

**What changed**: BlockCraft now owns the document-library `icon` inline embed.
Every `BlockCraftDoc` installs the converter by default alongside the inline
image converter, while an explicitly configured same-key converter continues
to override the built-in implementation. Code-block body/header surfaces and
callout background fills now retain 82% of their solid color and let the
underlying document background color or image show through. The opacity is
controlled by the public `--bc-solid-block-background-opacity` theme variable.
The existing icon Delta shape and persisted callout colors remain unchanged.

**Why**: Icon embed semantics belong to BlockCraft's Inline bounded context.
Keeping the converter in each document host duplicated framework behavior and
made existing icon deltas depend on host-specific registration. Fully opaque
content blocks also visually disconnected from document pages that use a custom
background color or image.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-embed.md`
- `blockcraft-theme.md`
- `MIGRATIONS.md`

### New APIs / Features

- `INLINE_ICON_EMBED_KEY` exports the stable `icon` Delta key.
- `inlineIconEmbedConverter` exports the built-in converter for inspection or
  explicit host overrides.
- `{insert: {icon: 'bc_icon bc_document'}}` now renders in every
  `BlockCraftDoc` without a `DocConfig.embeds` entry.
- `--bc-solid-block-background-opacity` defaults to `82%` and can be overridden
  by a host theme.
- Replacement callout components bind `props.backColor` through
  `--bc-callout-background-color` so the shared theme owns alpha composition.

### Migration Recipe

Document hosts can remove their equivalent local converter and registration
after upgrading to the release that contains this change:

```typescript
// before
new BlockCraftDoc({
  // ...
  embeds: [["icon", localIconEmbedConverter]],
});

// after
new BlockCraftDoc({
  // ...
  // icon is built in; keep only host-specific embeds
});
```

Replacement Callout components should hand the persisted color to the shared
theme instead of painting an opaque inline background:

```typescript
// before
host: {'[style.background-color]': 'props.backColor'}

// after
host: {'[style.--bc-callout-background-color]': 'props.backColor'}
```

### Behavior Changes

- Unknown `icon` deltas no longer fall back to an unregistered-embed path.
- The converter preserves the full class string and mirrors it to `data-icon`,
  matching existing document-library content.
- Code-block header and body paint non-overlapping translucent surfaces so the
  effective opacity remains predictable.
- Callout transparency is a render projection; `props.backColor`, text, syntax
  colors, borders, selection feedback, overlays and table-cell fills are
  unchanged.

## v0.3.2 — 2026-08-12

**Severity**: patch

**What changed**: The built-in Mermaid block now shows a fullscreen button in
its header. Text, graph and side-by-side modes fill the viewport while keeping
the existing `mermaid-textarea` component and rendered graph in their
Angular-owned DOM tree. Table and Mermaid now share the same internal
fullscreen owner, so only one block can be fullscreen at a time.

**Why**: Mermaid source and preview need the same focused workspace already
available to large tables, without moving the editable child out of the editor
tree or bypassing InputTransformer, Y.Text, IME, collaboration and Undo/Redo.

**Affected ai-skills files**:

- `blockcraft-block.md`
- `blockcraft-toolbar.md`
- `MIGRATIONS.md`

### New APIs / Features

- No new exported API. The existing table controller was generalized as an
  internal `BlockFullscreenController`; the table-local import name remains as
  a compatibility alias for package-internal code and tests.
- Mermaid fullscreen holds a targeted virtualization view lease, reuses the
  existing fullscreen isolation/body-lock lifecycle, and keeps readonly source
  protection unchanged.
- `DocOverlayService.createConnectedOverlay({clampTo})` keeps its existing
  option shape, but an explicit clamp element is now the authoritative visible
  boundary instead of being intersected with `doc.scrollContainer`.

### Behavior Changes

- The Mermaid header always exposes fullscreen/exit controls; Escape exits
  unless an IME composition is active.
- `text`, `graph` and `default` modes receive a viewport-sized scrollable
  workspace. Fullscreen is local view state and never writes Yjs or Undo.
- Entering Mermaid fullscreen exits a fullscreen table or Mermaid block, and
  vice versa.
- Mermaid retains its existing graph zoom controls. Fullscreen consumes
  Ctrl/Cmd + wheel without changing graph scale, so the host document zoom
  shortcut cannot run underneath it.
- Fullscreen graph clicks no longer open the separate image-preview viewer;
  preview clicks outside fullscreen are unchanged.
- Fullscreen locks the resolved document scroller plus every scrollable
  ancestor on the active block's DOM ownership path. Safari therefore cannot
  paint a host-app outer-container scrollbar above the fixed Mermaid surface;
  all inline overflow declarations and scroll offsets are restored on exit.
- Mermaid header menus anchor to their actual button and clamp to the fullscreen
  host, so a locked normal-flow document scroller cannot push them back into
  page coordinates.
- No host migration or package version change is required for this source
  change; the release version remains a separate maintainer decision.

### v0.3.0-alpha.32 - 2026-08-10 (patch) — paginate oversized wrapped paragraphs

**What changed**: An oversized editable paragraph that contains a wrapped
image, Shape or WordArt now continues across pages at safe visual-line
boundaries outside the object's exclusion band. The wrapped object plus its
single-side shell/gap or dual-side fragment group remains indivisible. Live,
sparse and readonly print measurement use the same exclusion-band rule.

**Why**: Wrapped InlineRuntime owners previously returned no line anchors at
all, forcing the entire oversized paragraph into an atomic overflow fallback.
Float and pagination projections now share one reversible DOM owner, and
pointer/IME/object-layout leases defer pagination until the float plan is
writable instead of exposing a partially rebuilt Blot tree.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-inline.md`
- `blockcraft-plugins-util.md`
- `blockcraft-perf.md`
- `MIGRATIONS.md`

### Behavior Changes

- Wrapped objects are never cut through their painted exclusion band, but text
  before and after that band can now paginate when the containing paragraph is
  taller than one full content page.
- No public API, Yjs data, Undo history or host migration is required.

### v0.3.0-alpha.32 - 2026-08-10 (major) — adopt `@cses/ui@4.23.0` and stabilize virtualized scrolling

**What changed**: BlockCraft now declares the exact `@cses/ui@4.23.0` peer and
uses its public Button, Input, Tooltip, Dropdown/Menu, Empty and Message APIs for
generic editor chrome. The old `ng-zorro-antd` peer and runtime imports are
removed. BlockCraft theme variables, existing `bc_icon` and Angular Material
SVG/brand-icon paths are unchanged. Root virtualization now also preserves
completed element measurements across retained detach/reattach cycles, skips
stable-window DOM reconciliation, and treats layout-stride drift of at most
`0.5px` as ResizeObserver noise. Sparse pagination verifies a recreated host
only within the mounted window and avoids full-document pagination when its
canonical geometry is unchanged.

**Why**: Standard controls need one CSES-owned implementation instead of a mix
of native controls and ng-zorro. Editor-specific geometry controls remain
BlockCraft-owned because generic components do not cover their interaction
contracts. Re-observing retained views previously replayed equivalent geometry
through pagination and scroll-anchor correction, so a stable document could
still do whole-document work or visibly move its scrollbar while scrolling.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-perf.md`
- `blockcraft-toolbar.md`
- `MIGRATIONS.md`

### Breaking Changes

- Hosts must install the exact `@cses/ui@4.23.0` peer.
- Hosts must load `@cses/ui/styles/cses-ui.scss` so the replaced CSES controls
  receive their required global styles.
- `ng-zorro-antd` is no longer a BlockCraft peer and should be removed when the
  host does not use it independently.

### Migration Recipe

```jsonc
// before
{
  "dependencies": {
    "@ccc/blockcraft": "0.3.0-alpha.31",
    "ng-zorro-antd": "^20.0.0"
  }
}

// after
{
  "dependencies": {
    "@ccc/blockcraft": "0.3.0-alpha.32",
    "@cses/ui": "4.23.0"
  }
}
```

```scss
// global styles, before BlockCraft entries
@use "@cses/ui/styles/cses-ui";
@use "@ccc/blockcraft/themes/base";
@use "@ccc/blockcraft/themes/light";
```

### Behavior Changes

- Built-in generic buttons, text inputs, tooltips, dropdown menus, empty states
  and messages follow CSES component behavior, focus styles and accessibility.
- BlockCraft light/dark themes, inline color matrix, drag/resize/table geometry
  controls and all existing icon paths keep their current ownership.
- `HeightObserver` does not publish a repeated layout stride when the same
  `Element` is re-observed and differs by no more than `0.5px`; a new element
  or a larger change still publishes normally.
- Returning to a warm sparse-pagination window no longer measures, paginates,
  republishes page DOM, or writes `scrollTop`. A recreated host is measured once
  for correctness, but equal geometry stops before full pagination.
- Content, structure, navigation, projection, measure-context, and genuine
  geometry changes still invalidate the stable-window fast path.

### v0.3.0-alpha.31 - 2026-08-10 (patch) — keep short text blocks whole and flow oversized text by visual line

**What changed**: Built-in heading paragraphs no longer keep the following
Block with them during pagination. Every breakable top-level text Block whose
natural stride is at most one regular content page now stays whole and moves to
the next page when necessary. A text Block is split only when it is itself
taller than a page; live layout then pairs safe visual-line pixel cuts with
Y.Text offsets and applies reversible zero-model-length continuation gaps.
Sparse projection and stable printing consume the same fragment geometry. If a
mounted Runtime cannot materialize every continuation, the live view falls back
atomically and marks that snapshot as non-reusable so readonly export measures
its own complete visual-line plan instead of clipping the oversized tail. IME
composition-end recovery now waits until the model-owned commit has settled, so
the visual-line projection is restored without requiring a later scroll event.

**Why**: The engine could previously split a short Block merely because one of
its safe cuts fitted the current remainder, while heading policy could move an
otherwise fitting title together with an entire following list. Live ordinary
text also supplied no line anchors, so a paragraph taller than one page
overflowed instead of continuing. This restores the documented oversized-only
split contract and keeps screen and PDF pagination aligned.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-plugins-util.md`
- `blockcraft-inline.md`
- `blockcraft-perf.md`
- `MIGRATIONS.md`

### Behavior Changes

- Heading styling alone no longer keeps the next Block on the same page.
- A breakable text Block with `height <= contentHeight` is never fragmented,
  even when it carries safe split offsets; it moves whole to the next page.
- Standard oversized editable text uses reversible visual-line continuation in
  live pagination without changing Yjs, Snapshot, collaboration or Undo data.
- IME edits inside a continued paragraph restore live pagination after the
  composition commit without waiting for scroll or ResizeObserver activity.
- Wrapped inline-float owners and a single visual line taller than a page remain
  atomic fallbacks until they have a separate safe visual policy.

### v0.3.0-alpha.30 - 2026-08-10 (patch) — preserve paginated table fullscreen editing

**What changed**: Table fullscreen now isolates only sibling branches along the
active table's DOM ownership path instead of hiding an application ancestor. The
controller uses the table's `ownerDocument` realm, refreshes isolation markers
after pagination or virtualization reparents the block, suspends table-local page
decorations while fullscreen, and replays the latest projection on exit. A
paginated root also drops its own centering transform for the fullscreen lifetime
so the fixed table is viewport-relative.

**Why**: Chromium can emit native `input` without `beforeinput` when a
contenteditable editing host has a hidden ancestor. That bypasses BlockCraft's
input transformer and Y.Text update path. Separately, the pagination root's
centering transform creates a containing block for `position: fixed`, while page
spacers, gaps and masks are view-only artifacts that should not appear inside the
fullscreen table.

**Affected ai-skills files**:

- `blockcraft-theme.md`
- `MIGRATIONS.md`

### Behavior Changes

- Fullscreen themes must preserve the active path marked by
  `.bc-table-fullscreen-isolation-container` and
  `.bc-table-fullscreen-isolation-branch`; only sibling branches are hidden.
- Entering fullscreen temporarily suspends table pagination decorations and the
  BlockCraft-owned paginated-root transform. Both are restored from the latest
  projection when fullscreen exits.
- Existing `.table-block.is-fullscreen`, `body.bc-table-fullscreen-lock` and CDK
  overlay behavior remain compatible.

### v0.3.0-alpha.29 - 2026-08-09 (patch) — bound final print stability observation

**What changed**: The final fixed-page print surface still requires the complete
DOM subtree to stop mutating, but its `ResizeObserver` now watches only physical
page boundaries, direct page layers and top-level content slots/fragments. It no
longer installs one resize target for every deeply cloned `data-block-id`.
Timeout diagnostics now report the final change target plus mutation, resize and
observed-boundary counts.

**Why**: An oversized cell-flow table can be cloned across many pages and contain
hundreds of nested cell/text blocks per fragment. Observing every clone made the
stability gate scale as `pages × nested blocks` and could exhaust the fixed wait
budget even after the physical page boxes were stable. The active paginated root
also produces its own synchronous clear/restore projection mutations while
capturing table geometry, so host-managed readonly export copies should use one
synchronous stable-layout capture rather than a second generic DOM-silence gate.

**Affected ai-skills files**:

- `blockcraft-plugins-util.md`
- `MIGRATIONS.md`

### Behavior Changes

- Final `.bc-print-root[data-bc-print-root="true"]` surfaces keep subtree mutation
  stability, while resize stability is evaluated at page-geometry boundaries.
  Changes that alter a whole block or fragment size are still observed.
- A host that owns an already-active paginated readonly copy should finish its
  business/resource preparation, then call `captureStableLayout()` exactly once
  and capture the snapshot in the same task. It should not wait for generic DOM
  silence on that active projection first.

### v0.3.0-alpha.28 - 2026-08-09 (minor) — preserve stable block trailing spacing in paginated print

**What changed**: `PaginationItem` now carries optional `trailingSpacing`, the
block-end spacing already included in its measured `height`. Live pagination,
sparse geometry, readonly fallback measurement and paginated printing preserve
that value through the stable layout. Printing freezes it on each whole-block
host before validation and page reparenting; table fragments continue to carry
the same spacing only in their stable final fragment window.

**Why**: the readonly print tree appends structural sentinels so non-terminal
page blocks do not lose their gap when reparented. For a real document-tail block,
that sentinel changes `:last-child` and can revive the default 10px margin after
the stable layout captured a zero margin. Re-reading computed margin in the print
tree therefore produced a false `24px` versus `34px` divergence after oversized
tables and could move whole blocks. Stable spacing is now data, not a print-DOM
side effect.

**Affected ai-skills files**:

- `blockcraft-plugins-util.md`
- `MIGRATIONS.md`

### New APIs / Features

- `PaginationItem.trailingSpacing?: number` — stable block-end spacing in layout
  pixels, already included in `height`; custom stable-layout providers may set it
  when their render tree can change `:last-child` during export.

### Behavior Changes

- Stable paginated print no longer derives a captured block's tail spacing from
  the reparented readonly DOM. Legacy layouts without `trailingSpacing` retain the
  previous computed-style fallback.

### v0.3.0-alpha.27 - 2026-08-09 (minor) — structured pagination chrome content

**What changed**: `PageChrome` now accepts optional serializable `content` for
the left, center and right regions. Each region can contain image and text items,
including muted text and page-number tokens. An optional `separator` renders the
same divider box in live pagination and fixed PDF page surfaces.

**Why**: Host applications need to compose brand, date and page-number content
without converting a whole footer to a bitmap or maintaining separate live and
print renderers.

**Affected ai-skills files**:

- `blockcraft.md`
- `MIGRATIONS.md`

### New APIs / Features

- `PageChrome.content` / `PageChromeContentSegments`
- `PageChromeInlineContent` and serializable text/image content item types
- `PageChrome.separator: 'top' | 'bottom'`

### Migration Recipe

Existing string segments remain valid. A structured brand region can be added
incrementally:

```typescript
footer: {
  content: {
    left: {items: [
      {kind: 'image', src: logo, height: 20, maxWidth: 28},
      {kind: 'text', text: company},
      {kind: 'text', text: appVersion, tone: 'muted'},
    ]},
  },
  center: '{page}',
  right: exportDate,
  separator: 'top',
}
```

### Unreleased - 2026-08-09 (patch) — constrain paginated media without changing block coordinates

**What changed**: Paginated live and fixed-page print views no longer apply CSS
`zoom` to an entire oversized block. Only flow-layout image/video media wrappers
receive deterministic `max-width` and `max-height` constraints. Captions, block
hosts and editor controls keep their normal font and coordinate system. Absolute
image/video objects, shapes and all other atomic blocks never receive a media
fit projection. Sparse pagination also stops inferring fit from flavour and
`lockHeight`; only a stable full-DOM media measurement may publish `fitScale`.

**Why**: Whole-block `zoom` changed the coordinate system inherited by absolute
placement objects and was not reproduced identically by every browser/print
host. It could therefore shift image and shape coordinates even when paper and
content-box dimensions matched. Constraining the actual media surface keeps the
page root and placement plane at 100% while still fitting oversized flow media.

**Affected ai-skills files**:

- `MIGRATIONS.md`

### Behavior Changes

- `.bc-page-height-fitted` and `--bc-page-fit-scale` are no longer used for
  rendering; stale copies are removed defensively when constructing print pages.
- Flow image/video captions are not scaled. The available page content height
  is reduced by their natural non-media stride before the wrapper limit is
  calculated.
- Shapes, bookmarks and absolute placement objects retain their persisted pixel
  width, height, x and y; an oversized non-media atomic block follows its normal
  cap/overflow policy instead of being silently zoomed.

### Unreleased - 2026-08-08 (patch) — restore CSS-native WordArt rendering

**What changed**: Editable, readonly, snapshot and inline WordArt now paint the
real CSS text node again. The block no longer mounts an SVG visual mirror or
makes the editable glyph layer transparent. Fixed-page export preserves the
stable cloned text box and freezes presentation CSS without measuring Range or
DOMRect. WKWebView print degrades gradient fill to the first configured gradient
color; solid fill, font metrics, stroke, shadow and transform remain intact.

**Why**: Keeping contenteditable HTML only as a transparent interaction layer
made caret/selection/drag proxies vulnerable to a second black glyph run and
kept browser text layout separate from what users actually saw. Native WebKit
PDF still cannot safely receive CSS gradient clipping, so only that unsupported
paint is degraded instead of maintaining an SVG rendering system everywhere.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-plugins-util.md`
- `blockcraft-theme.md`
- `MIGRATIONS.md`

#### Behavior Changes

- Screen/editor/snapshot/inline WordArt contains no generated SVG glyph layer.
- Legacy rich-text styling on WordArt child blots no longer overrides the
  block's plain-text presentation during selection or drag proxies.
- Native PDF gradient WordArt uses the first gradient color as a deterministic
  WebKit fallback; non-gradient presentation remains unchanged.

> The version in `packages/editor/package.json` MUST be bumped according to this rule before running `pnpm publish:editor`.

---

### Unreleased - 2026-08-08 (minor) — canonicalize and freeze placement print projection

**What changed**: Flow, live pagination, and fixed-page export now keep the
root placement plane at `top/left = 0/0` inside the root content box and fill
the content width. Stable placement geometry now comes directly from resolved
pagination margins, page chrome and first-page leading geometry; print no longer
converts DOMRect measurements into X/Y/width compensation.
Custom render providers can now capture detached placement-plane DOM and its
per-block visual geometry before disabling pagination or changing root sizing;
fixed-page assembly consumes that stable source and validates one canonical
projection instead of reading the post-switch root.

**Why**: A DOMRect captured in a scaled screen view or isolated readonly window
can include host padding or a different zoom/transform chain. Converting that
visual value back into pagination data produced origins such as 93px for a
canonical 72px margin even though persisted `placement.x/y` was correct.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-plugins-util.md`
- `MIGRATIONS.md`

### Behavior Changes

- Print page 1 mounts the placement plane at `0/0`; later pages apply only the
  continuous-screen page-stride Y projection.
- Fixed pages mount captured placement content in a fresh `100%`/`zoom:1`
  wrapper whose containing block is `.bc-print-content`. Hidden page assembly
  happens at viewport `0/0`, avoiding WebKit drift from very large negative
  staging coordinates.
- Fixed `placement.x/y` remain unchanged and exclude root padding everywhere.
- Stable placement geometry is canonical model data. Optional provider geometry
  remains diagnostic and reports `layout-diverged` instead of becoming a print offset.
- `PrintRenderResult.placementOriginX/Y/placementWidth` remain accepted as
  compatibility diagnostics but no longer control print layout.
- When `PrintRenderResult.placementPlanes` is present, it is the only placement
  DOM source. An incomplete set is `layout-diverged`; it never falls back to the
  changed readonly root.
- The live pagination surface has `min-width` equal to the sheet width, keeping
  root, external header, and page backdrop center-aligned in narrow hosts. All
  three use the same `left:50% + translateX(-50%)` centerline; root no longer
  relies on flex centering.

### New APIs / Features

- `captureStablePrintPlacementPlanes(root)` captures detached root placement
  planes and O(objects) visual-bounds manifests inside the stable pagination
  barrier.
- `PrintRenderResult.placementPlanes?: readonly StablePrintPlacementPlane[]`
  lets a custom provider deliver those snapshots to fixed-page assembly.

> The version in `packages/editor/package.json` MUST be bumped according to this rule before running `pnpm publish:editor`.

---

## Releases

### v0.3.0-alpha.22 - 2026-08-07 (patch) — make absolute placement content-box relative

**Severity**: patch

**What changed**: Interactive blocks, Snapshot Viewer, pagination capture and
fixed-page export now use the root content box as the single absolute-placement
containing block. The placement plane mirrors root padding around a zero-height
content container, while geometry measurement subtracts that padding from its
origin and width.

**Why**: Treating `root.clientWidth` and the outer placement plane as the
coordinate space included root padding in some paths but not in isolated print
pages. Fixed `placement.x/y` therefore shifted whenever the editor and export
roots used the same paper width with different padding contexts.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-plugins-util.md`
- `MIGRATIONS.md`

#### Behavior Changes

- `placement.x/y = 0` now resolves to the root content-box top-left in every
  renderer.
- Legacy percentage `placement.x` resolves against content width, excluding
  left and right root padding.
- `StablePaginationLayout.placementOriginX/placementOriginY/placementWidth`
  describe the placement content box, not the outer root padding box.

### v0.3.0-alpha.19 - 2026-08-07 (patch) — capture absolute placement with the stable page layout

**Severity**: patch

**What changed**: `StablePaginationLayout` now carries the optional
`placementOriginY` captured from the rendered pagination plane in the same
synchronous export barrier as page breaks. Fixed print pages prefer that value
over provider hints and inferred header offsets. When stable first-page geometry
contains a document-header leading offset but the readonly renderer cannot
return the header DOM, the body keeps the same offset instead of moving only the
normal flow upward.

**Why**: Interpreting the same CSS `top` again after reparenting into print page
boxes could put every absolute shape, image, and WordArt block at a different Y
position from the editor. A missing generic `leadingContent` widened the error
by exactly the document-header height.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-plugins-util.md`
- `MIGRATIONS.md`

#### API Additions

- `StablePaginationLayout.placementOriginY?: number`

#### Behavior Changes

- Stable-layout export uses the captured live placement-plane origin.
- `PrintRenderResult.placementOriginY` remains a backward-compatible fallback.
- A stable first-page leading offset also applies to normal flow when the
  generic readonly provider cannot reproduce the external header DOM.

### v0.3.0-alpha.18 - 2026-08-07 (patch) — apply document text color to headings

**Severity**: patch

**What changed**: The root `color` prop now updates both the root host `color`
style and the root-scoped `--bc-color` theme token. Headings and other default
text styles that consume the theme token therefore follow the document color.

**Why**: The first root color implementation relied on inheritance, but heading
styles explicitly consume `--bc-color` and could keep the theme default.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `MIGRATIONS.md`

#### Behavior Changes

- Root document color now covers headings and other default theme-token text.
- Explicit inline and block colors continue to override the document default.

### v0.3.0-alpha.17 - 2026-08-07 (minor) — persist the inherited document text color

**Severity**: minor (additive schema field)

**What changed**: `RootBlockModel.props` now declares the optional `color?:
string` field. `RootBlockComponent` applies it as its host CSS `color`, making it
the inherited default for document blocks while preserving explicit inline and
block-level colors.

**Why**: Document-level appearance settings need a collaborative, snapshot-safe
default text color that can be committed in the same root props transaction as
the document background.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `MIGRATIONS.md`

#### New APIs / Features

- `RootBlockModel.props.color?: string`

#### Migration Recipe

No existing document needs migration. Set or clear the inherited text color
through normal root props mutations:

```typescript
doc.crud.updateBlockProps(doc.rootId, { color: "#182230" });
doc.crud.updateBlockProps(doc.rootId, { color: null });
```

#### Behavior Changes

- When present, the root `color` prop is rendered on the BlockCraft root host
  and inherited by descendants that do not declare their own color.

### v0.3.0-alpha.16 - 2026-08-07 (minor) — persist CSS document backgrounds on the root block

**Severity**: minor (additive schema field)

**What changed**: `RootBlockModel.props` now declares the optional
`background?: string` field. The value is a standard CSS `background` shorthand
stored in the root Yjs props and therefore participates in collaboration,
Undo/Redo and full-document snapshots.

**Why**: Document backgrounds need one compact, durable value that can express
color, image, position/size, repeat, attachment and origin/clip while allowing
flow and paginated hosts to project the same data onto different visual
surfaces.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `MIGRATIONS.md`

#### New APIs / Features

- `RootBlockModel.props.background?: string`

#### Migration Recipe

No existing document needs migration. Hosts can opt in with a normal model-first
props mutation and project the value onto their own view surface:

```typescript
doc.crud.updateBlockProps(doc.rootId, {
  background:
    '#fff url("https://cdn.example.com/bg.png") center / cover no-repeat',
});
```

Use `{background: null}` to remove the field. Do not persist view-specific DOM
selectors or personal preferences in this root prop.

#### Behavior Changes

- BlockCraft persists but does not automatically paint the background. Flow
  containers and paginated sheets remain host-owned rendering surfaces.

### v0.3.0-alpha.15 - 2026-08-07 (patch) — require stable WordArt SVG before fixed-page export

**Severity**: patch

**What changed**: Fixed-page export no longer constructs or recomputes WordArt
SVG from CSS text inside final page boxes. It now accepts only the stable SVG
produced by the readonly/snapshot renderer, reuses that exact node and geometry,
and removes the CSS text layer. WordArt content, size, props or font changes
clear the ready marker immediately so pagination waits for the next stable SVG.

**Why**: Export-time `Range` / `DOMRect` sampling ran in a different formatting
context from the user-visible paginated page. That second geometry calculation
could move WordArt even when both surfaces used the same editor configuration.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-plugins-util.md`
- `MIGRATIONS.md`

#### Migration Recipe

Built-in WordArt consumers require no code change. Custom readonly or snapshot
renderers that emit WordArt print metadata must finish the normal BlockCraft SVG
rendering path before reporting pagination stability; export no longer provides
a CSS-text fallback renderer.

#### Behavior Changes

- Final fixed page boxes never call `Range` / `DOMRect` and never create a new
  WordArt SVG.
- Missing or stale stable WordArt SVG now fails with `layout-not-ready` instead
  of silently exporting geometry calculated from the print surface.
- The same SVG node, fractional dimensions, transforms and glyph positions from
  stable readonly rendering are preserved through page assembly and native PDF.
- Repeated WordArt finalization from print-live and print-vector stages has been
  removed; the assembled page surface finalizes exactly once.

### v0.3.0-alpha.14 - 2026-08-07 (minor) — allow host-rendered find/replace panels

**Severity**: minor (additive API)

**What changed**: `FindReplacePlugin` now accepts
`{defaultDialog?: boolean}`. Setting it to `false` leaves Cmd/Ctrl+F available
to the host while the plugin continues to own and expose its initialized
`FindReplaceHelper`. BlockCraft's bundled dialog now reuses that same helper
instead of creating a second model listener and highlight projection.

**Why**: Host applications need product-specific search panel styling without
copying the model scan, virtualized highlight, navigation, readonly and Yjs
replacement behavior.

**Affected ai-skills files**:

- `blockcraft-plugins-util.md`
- `MIGRATIONS.md`

#### New APIs / Features

- `FindReplacePluginOptions.defaultDialog?: boolean`

#### Migration Recipe

Hosts with their own panel can register the headless presentation mode and
delegate all operations to the plugin-owned helper:

```typescript
const findReplace = new FindReplacePlugin({ defaultDialog: false });
plugins.push(findReplace);

findReplace.helper.findAll(query);
findReplace.helper.findNext();
findReplace.helper.replaceOne(replacement);
```

#### Behavior Changes

- The bundled dialog and plugin now share one helper lifecycle. Directly
  constructed `FindReplaceDialog` instances without a helper input retain the
  previous self-owned fallback behavior.

### v0.3.0-alpha.14 - 2026-08-07 (minor) — allow host presence layers to suppress the local cursor

**Severity**: minor (additive API)

**What changed**: `BlockCraftAwareness` now exposes
`setLocalCursorEnabled(enabled)` and the readonly `localCursorEnabled` state.
Disabling clears only the local awareness cursor; remote cursor rendering,
virtualized reprojection and the collaboration connection remain active.
Re-enabling immediately publishes the current canonical BlockCraft selection.
The class is now exported from the package root, and its optional config accepts
`shouldRenderRemoteCursor(state)` for host presence filtering.

**Why**: Host applications need editing/viewing presence states without
copying BlockCraft's cursor renderer and falling behind its virtualization,
selection, scrolling and lifecycle behavior.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `MIGRATIONS.md`

#### New APIs / Features

- `BlockCraftAwareness.setLocalCursorEnabled(enabled: boolean): void`
- `BlockCraftAwareness.localCursorEnabled: boolean`
- `BlockCraftAwarenessConfig.shouldRenderRemoteCursor(state): boolean`
- Root export: `import {BlockCraftAwareness} from '@ccc/blockcraft'`

#### Migration Recipe

Hosts with a custom viewing state can delegate cursor projection to BlockCraft:

```typescript
cursorAwareness.setLocalCursorEnabled(presenceStatus === "editing");
```

#### Behavior Changes

- Calling the new method with the current value is a no-op. Calls after
  `destroy()` are ignored.

### v0.3.0-alpha.14 - 2026-08-07 (patch) — make WordArt SVG-native and preserve the projected placement origin

**Severity**: patch

**What changed**: Editable, readonly and snapshot WordArt now share one SVG
visual layer; the contenteditable element remains only as a transparent input,
caret and selection host. Its inline styles keep only text/input geometry;
fill, gradient, outline, shadow and effect transforms are SVG-owned.
Collapsed fake-range overlays now mount on the opt-in WordArt surface instead
of inside the geometry-constrained contenteditable host, and transient editor UI
is excluded from SVG text collection and invalidation. SVG materialization also
preserves fractional border-box and local-position geometry instead of rounding
through integer `offsetWidth` / `offsetHeight` values.
Native `::selection` keeps the themed highlight background but forces the
interaction-layer glyph color transparent, so selecting text cannot paint a
second black glyph run above SVG. The SVG-ready paint rule is keyed directly
off the WordArt surface/frame instead of an editor-root ancestor, so an inline
drag proxy cloned under `document.body` cannot restore gray HTML glyphs beside
the cloned SVG. Its selection selector also includes the WordArt print-props
attribute, keeping sufficient specificity against host-level
`.no-native-selection ...::selection { color: HighlightText !important; }`
rules. Standard `::selection` and Firefox `::-moz-selection` live in separate
rules; combining them makes Chromium reject the complete selector list.
`PrintRenderResult` also accepts the optional
`placementOriginY`, allowing a host that captured an isolated stable pagination
layout to pass the placement plane's actual root-relative layout origin into
fixed PDF page assembly.

**Why**: Equal pagination settings do not guarantee equal final formatting
contexts after a host document header and page surface have been projected.
Recomputing that origin during export can add the leading offset twice. A
print-only CSS-to-SVG conversion also left screen and native PDF on different
visual DOM paths. In Chromium, inserting a fake cursor inside the transparent
editable host could additionally enlarge that host, rebuild the SVG from a
different box, and move WordArt even though the document model had not changed.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-plugins-util.md`
- `MIGRATIONS.md`

#### Behavior Changes

- Hosts that already render WordArt need no migration. Screen and print now
  consume the same SVG visual node automatically.
- Local and collaborative fake cursors remain visible without participating in
  WordArt measurement, SVG text extraction or export invalidation. Chromium no
  longer changes WordArt geometry merely because a virtual cursor is present.
- Fractional WordArt dimensions and local offsets are retained across live,
  readonly and print SVG materialization, avoiding subpixel drift between the
  editor surface and native PDF output.
- Hosts rebuilding fixed pages from a projected isolated document should pass
  `placementOriginY`; omitted values preserve the geometry-derived fallback.

### v0.3.0-alpha.13 - 2026-08-07 (patch) — stabilize paginated WordArt and registry-backed SVG icons

**Severity**: patch

**What changed**: Paginated PDF, live-print and vector-print surfaces now
materialize CSS gradient WordArt as SVG only after their final page boxes and
per-page placement planes are mounted. SVG text uses the source Range's visual
top edge directly. BlockController trigger icons, nested menu icons and sort
action icons also consistently render `svgIcon` values through Angular
Material's `MatIconRegistry` again.

**Why**: WKWebView's native PDF painter can expand
`background-clip:text` into a full gradient rectangle and interpret an
alphabetic SVG baseline differently from browsers. Materializing the final
static print tree prevents renderer races and keeps absolute placement aligned
with the paginated screen surface. Rendering registered icons as raw
`<svg><use>` references also required a global symbol sprite that documented
host integrations do not load, leaving those icons blank.

**Affected ai-skills files**:

- `blockcraft-plugins-block.md`
- `blockcraft-plugins-util.md`
- `MIGRATIONS.md`

#### Behavior Changes

- Hosts that already register BlockCraft icons with `MatIconRegistry` need no
  changes. A global SVG symbol sprite is no longer required by BlockController.
- CSS gradient WordArt is converted only inside framework-owned readonly print
  copies. The live document, stored block data, placement coordinates and
  stable pagination layout remain unchanged.
- WordArt SVG lines use `dominant-baseline="text-before-edge"` with the visual
  top returned by `Range`; native PDF output no longer receives a guessed
  Canvas alphabetic baseline that can move CJK glyphs by roughly one ascent.

### v0.3.0-alpha.12 - 2026-08-07 (patch) — isolate oversized-cell gap geometry from page painting

**Severity**: patch

**What changed**: Oversized table-cell live pagination no longer inserts
`.bc-pagination-cell-flow-gap` siblings at Block/cell-start anchors. It applies
one reversible margin offset to the existing Block host instead. Text-line
continuations retain their zero-model-length Inline markers, but those markers
are transparent; a single table-level mask now owns every sheet/background
band in the table coordinate system.

**Why**: Different logical cells can continue at different safe anchors. When
each cell-local spacer painted its own page gradient, their local coordinates
produced staggered gray rectangles inside otherwise valid sheet content and
added unnecessary nodes to contenteditable cell DOM.

**Affected ai-skills files**:

- `blockcraft-plugins-util.md`
- `blockcraft-inline.md`
- `blockcraft-theme.md`
- `MIGRATIONS.md`

#### Migration Recipe

No host API, stored document or pagination configuration migration is required.
Hosts that inspected `.bc-pagination-cell-flow-gap` should stop depending on
that plugin-owned implementation class and style page colors through the
existing `--bc-page-sheet-bg` / `--bc-pagination-backdrop-bg` tokens.

#### Behavior Changes

- Block/cell-start continuation projection adds no sibling DOM node and restores
  the Block host's original inline margin exactly when pagination is cleared.
- `[data-bc-inline-pagination-gap]` remains zero-model-length and now contributes
  geometry only; it never paints a local page-gradient band.
- `.bc-pagination-table-flow-mask` is the sole live table page-band painter, so
  columns with different continuation anchors cannot expose staggered gray bars.
- No public TypeScript API, stored schema or package version changed.

### v0.3.0-alpha.11 - 2026-08-05 (minor) — isolated PDF preparation and stability barrier

**Severity**: minor (additive prerelease API)

**What changed**: Paginated PDF options now accept a `prepareDocument` hook
that runs against the internally created readonly snapshot copy before
measurement. A generic DOM/ResizeObserver quiet barrier runs after print
resources settle and can be tuned through `stability`.
Named pagination paper sizes are also emitted as explicit physical dimensions
for browser/native print mirrors, including A0/A1/A2 and Tabloid. Browser CSS
uses the paper standards' native `mm`/`in` values while native PDF metadata keeps
the exact PostScript-point values; fixed page boxes no longer round through
screen pixels. Oversized image/video
blocks and over-wide non-breakable atomic blocks are fitted into the content
box instead of being hard-cropped.
Live pagination, isolated export measurement and stable-layout validation now
share one atomic-block visual-height rule: `overflow: visible` contributes the
painted `scrollHeight`, while `hidden`, `clip`, `auto` and `scroll` use the host
border box. Clipped internal overflow therefore no longer creates phantom page
stride or a 4px live/export mismatch.

**Why**: Async business blocks may need to fetch fresh data in the export copy.
Pagination must not guess whether an empty view is loaded, nor measure while
that view, its images, fonts or dimensions are still changing.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-plugins-util.md`
- `MIGRATIONS.md`

#### New APIs / Features

- `PaginationPdfOptions.prepareDocument`
- `PaginationPrintDocumentContext`
- `PaginationPrintDocumentPreparer`
- `PaginationPdfOptions.stability`
- `PaginationRenderStabilityOptions`
- `waitForPaginationRenderStable()`

#### Migration Recipe

Existing exports require no change. Hosts with async business blocks can opt in:

```typescript
await pagination.exportToPdf("document.pdf", {
  prepareDocument: async ({ doc, root, signal }) => {
    await businessExportCoordinator.reloadAndWait(doc, { root, signal });
  },
  stability: { quietFrames: 2, timeoutMs: 10000 },
});
```

The hook must operate on the supplied readonly `doc`; it must not read or mutate
the live collaborative document.

#### Behavior Changes

- PDF reflow waits for two quiet DOM/size frames after images and fonts settle.
- A rejected business hook fails with `layout-not-ready` and destroys the copy.
- `resourcePolicy: 'best-effort'` converts only the generic stability timeout to
  a warning; semantic preparation failures remain fatal.
- Named page geometry keeps standard CSS `mm`/`in` values and exact physical pt metadata;
  hosts should forward `page.widthPt` / `page.heightPt` without rounding.
- Physical page flow slots and the print root now use the same explicit standard
  `mm`/`in` width as `@page`; they do not resolve paper width through `100%` of a
  WebView viewport. A fixed-height slot naturally consumes exactly one physical
  page; no adjacent-slot `break-before` / `break-after` is emitted, because a
  second forced advance creates alternating blank pages in WebKit. A `0.01px`
  negative height tolerance absorbs only the device-pixel rounding tail and
  avoids cumulative one-pixel drift.
  Hosts printing an already paginated surface must keep scale at `1:1` (for
  example `NSPrintInfo.horizontalPagination = clip`) rather than shrink-to-fit;
  continuous-flow exports may continue to use fit.
- Default browser PDF export now prints a top-level print mirror instead of a
  zero-sized iframe. Non-splitting flow slots map one deterministic BlockCraft
  page to one browser sheet; `@page`, the mirror and every slot share one physical
  width/height contract so a host print backend cannot silently derive a second
  viewport-sized paper box.
- Browser print uses a minimally short flow slot with `overflow:hidden`; the real
  page keeps its exact physical height inside it. Page descendants can no longer
  extend the slot's fragment and make WebKit emit an intervening blank sheet.
  The inner `.bc-print-content` root explicitly uses `width:auto`: its left and
  right offsets are the sole content-width constraints. This overrides the base
  editor root's `width:100%`, which otherwise discards the right inset and clips
  one full right margin from every wide block.
  Print content is no longer clipped at the inner content-box edge; fragment
  windows and height locks clip their own content, then the physical page is the
  final clipping boundary. Shadows and business controls may therefore extend
  into the configured margin exactly as they do in the paginated screen view.
- The zero-height root `placement-layout` is excluded from normal flow pagination.
  Its global absolute-placement plane is cloned into every print page and shifted
  by the screen page stride (`paper height + pageGap`), so an object keeps its
  original visual page and crossing objects are clipped by adjacent paper boxes
  instead of the whole plane being moved to the last slot page.
  A custom `PrintRenderProvider` supplies host-owned leading content through
  `leadingContent`. BlockCraft mounts that exact DOM in a final-paper-width
  staging page, waits for resources and layout stability, validates its height
  against the stable first-page geometry, then mounts it at z=2 above the z=1
  body. It must not be synthesized as a normal block or measured in a wider host.
  This keeps persisted `placement.y` relative to the same post-header origin as
  the live paginated view. Each print content root
  also retains `data-bc-placement-container`, preserving the theme's
  `under(0) / flow(1) / over(2)` stacking contract. The projected plane is
  widened back from the content box to the full sheet width, so percentage x
  coordinates retain the live root's sheet-relative coordinate system even
  with asymmetric margins. Strict export now fails with `layout-diverged` when
  a non-empty placement plane is missing from the readonly DOM.
- Oversized media and non-breakable atomic blocks may receive
  `--bc-page-fit-scale`; the theme applies this with CSS `zoom` so the complete
  block remains visible inside the page content width/height.
- The unified print surface now idempotently adds its zero-size flow sentinel
  before resource settling and stable-layout validation, including for custom
  render providers. A provider that returns a pagination-disabled document root
  can no longer make its tail block newly match `:last-child`, drop the theme's
  bottom gap, and fail strict export with a false 4px height divergence.

### v0.3.0-alpha.10 - 2026-08-05 (patch) — cap oversized atomic table-cell content

**Severity**: patch

**What changed**: Live pagination now consistently limits oversized atomic
children inside table cells to the page content height. Nested media and embeds
remain clipped, while nested code blocks keep their header visible and expose an
internally scrollable code body.

**Why**: An image, code block or embed taller than one page must not expand its
table row through a sheet boundary. Code still needs an accessible live editing
surface after the atomic one-page cap is applied.

**Affected ai-skills files**:

- `blockcraft-theme.md`

### Behavior Changes

- `.bc-page-nested-height-locked.code-block` now uses a one-page flex shell and
  scrolls `.edit-container-wrapper`; other nested atomic blocks retain clipped
  overflow. The class remains reversible pagination-only view state.

### v0.3.0-alpha.9 - 2026-08-05 (minor) — explicit document layout metrics

**Severity**: minor (additive prerelease API)

**What changed**: `DocConfig.layoutMetrics` can now provide resolved document
`baseFontSize` and `lineHeight` values. `BlockCraftDoc` exposes
`updateLayoutMetrics()` and `refreshLayoutMetrics()` so runtime CSS typography
changes explicitly invalidate model-first virtualization and sparse pagination
geometry. Built-in table estimates now ignore legacy `table-row.props.height`
and use bounded cell-content projection based on O(1) text length.

**Why**: Table placeholder geometry must follow `--bc-fs` / `--bc-lh`, but
estimators cannot safely call `getComputedStyle()` or traverse rich-text deltas.
One document-owned measurement plus explicit host updates keeps the hot and
offscreen paths deterministic.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-perf.md`
- `MIGRATIONS.md`

#### New APIs / Features

- `DocConfig.layoutMetrics?: {baseFontSize?: number; lineHeight?: number}`
- `doc.layoutMetrics` (`DocumentLayoutMetricsManager`)
- `doc.updateLayoutMetrics(metrics)`
- `doc.refreshLayoutMetrics()`
- `BlockModelHeightEstimateContext.baseFontSize` / `.lineHeight`

#### Migration Recipe

Existing hosts require no change; root typography is measured once at init.
Hosts that mutate typography after init must make the invalidation explicit:

```typescript
root.style.setProperty("--bc-fs", "18px");
root.style.setProperty("--bc-lh", "1.5");
doc.refreshLayoutMetrics();

// Or let BlockCraft update both metrics and CSS variables:
doc.updateLayoutMetrics({ baseFontSize: 18, lineHeight: 27 });
```

#### Behavior Changes

- `table-row.props.height` no longer contributes to model-only table height.
- Table text projection uses `Y.Text.length` rather than `toDelta()` or
  per-character inspection.
- Runtime typography changes do not auto-poll computed style; the host must
  call one of the explicit APIs above.

### v0.3.0-alpha.8 - 2026-08-05 (major) — height-budgeted virtualization overscan

**Severity**: major (breaking prerelease configuration rename)

**What changed**: Root virtualization replaces the root-count-based `overscan`
option with `overscanViewports`. The mounted window is now calculated entirely
from projected height. Its default value `1` reserves one viewport above and
below the visible viewport, for a three-viewport total window. Sparse segment
merging also refuses to bridge an omitted projected gap taller than one quarter
of the viewport.

**Why**: Expanding by root count cannot bound DOM work: two adjacent roots may
be two very large tables. A height budget makes the amount of materialized
layout proportional to the scroll container while keeping small-block documents
smooth during scrolling.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-perf.md`
- `MIGRATIONS.md`

#### Breaking Changes

- `VirtualizationConfig.overscan` and
  `ResolvedVirtualizationConfig.overscan` are replaced by
  `overscanViewports`.

#### Migration Recipe

```typescript
// before: six root children on each side
virtualization: {enabled: true, overscan: 6}

// after: one viewport of projected height on each side (three total)
virtualization: {enabled: true, overscanViewports: 1}
```

#### Behavior Changes

- Fractions such as `overscanViewports: 0.5` are supported; negative values
  clamp to zero.
- At the start or end of a long document, unavailable preload budget shifts to
  the other side so the mounted window still targets three viewport heights.
- A root taller than the target window is mounted as one atomic subtree, but
  no additional roots are added merely to satisfy an item count.
- `segmentMergeGap` remains a root-count cap and now also has a projected-height
  veto, preventing sparse leases from pulling giant omitted roots into the DOM.

### v0.3.0-alpha.7 - 2026-08-05 (patch) — backfill complete responsive image sizing

**Severity**: patch

**What changed**: A mounted built-in image whose persisted data lacks `wr` now
uses the first successful intrinsic-size load to write complete `wr/ar` sizing.
Existing pixel `width/height` is converted using the current root and parent
content widths, then removed in the same no-history Yjs transaction. Images
that already have `wr` continue to backfill only a missing `ar`.

**Why**: Virtualization and sparse pagination can estimate media geometry from
model-only responsive sizing. Previously old image data could acquire `ar`
while permanently retaining no `wr`, leaving persistence only partially
normalized after the image had already mounted and loaded successfully.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `MIGRATIONS.md`

#### Migration Recipe

No host-code migration is required. Loading an editable legacy image once is
enough to normalize its responsive dimensions. Offscreen images remain on the
existing model fallback until mounted, and readonly images remain unchanged.

#### Behavior Changes

- A successfully loaded, writable legacy image now writes `wr/ar` through
  `ORIGIN_NO_RECORD`; the compatibility write synchronizes and persists but
  does not add an Undo item.
- A legacy pixel width is capped by the current parent width before conversion,
  so the initial responsive frame matches the mounted visual width.
- Once backfilled props arrive, continuous virtualization and sparse pagination
  refresh their shared model-only height estimate from the persisted `wr/ar`.

### v0.3.0-alpha.6 - 2026-08-05 (minor) — independent page chrome distance and styled page-number tokens

**Severity**: minor (additive prerelease API)

**What changed**: `PageChrome` adds an optional `distance` field so headers and
footers can be positioned independently from body margins. Pagination token
substitution now supports decimal, upper/lower Roman and Chinese page numbers.
Resolved pagination geometry exposes the effective chrome distances and body
insets, and live pagination plus print/PDF consume those same resolved values.

**Why**: Word-compatible page setup treats “header from top” and “footer from
bottom” as independent settings. Host applications also need page-number
presets such as Roman numerals, Chinese numerals, decorated numbers and
“current / total” without implementing a second live/print formatter.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-plugins-util.md`
- `MIGRATIONS.md`

#### New APIs / Features

- `PageChrome.distance?: number` measures from the top edge for a header and
  from the bottom edge for a footer.
- `PageNumberTokenStyle`, `formatPageNumber()` and styled `{page:*}` /
  `{total:*}` tokens: `decimal`, `roman-upper`, `roman-lower`, `chinese`.
- `ResolvedPaginationGeometry` includes `headerDistance`, `footerDistance`,
  `contentTop` and `contentBottom` when produced by `resolveScreenGeometry()`.

#### Migration Recipe

No migration is required. Existing configs without `distance` retain their
previous margin-plus-chrome-height layout. To opt in to Word-like page chrome:

```typescript
pagination.updateConfig({
  margins: { top: 72, right: 72, bottom: 72, left: 72 },
  header: { center: "{page:roman-upper}", distance: 48 },
  footer: {
    right: "第 {page:chinese} 页 共 {total:chinese} 页",
    distance: 48,
  },
});
```

#### Behavior Changes

- An explicit `distance` places chrome inside the body margin band whenever it
  fits; only chrome crossing the body boundary reduces page content height.
- Live page frames and print/PDF pages resolve identical edge distances and
  number tokens.

### v0.3.0-alpha.5 - 2026-08-05 (minor) — add host-controlled document scaling and margin header placement

**Severity**: minor (additive prerelease API)

**What changed**: `BlockCraftDoc` now exposes a `DocumentViewScaleManager` as
`doc.viewScale`. It can attach one host-owned document surface, apply a clamped
50%–200% visual scale, handle Ctrl/Cmd+wheel and publish scale changes while
normalizing virtualization, block placement and table-fullscreen coordinates.
`PaginationDocumentHeaderOptions` also adds `placement: 'top-margin'` and
`topInset` so host document chrome can occupy the first sheet's top margin
without automatically consuming the same height from body content.

**Why**: Host applications need Word-like whole-document zoom without changing
stored font sizes, and custom document headers must share one coordinate system
with live sheets while preserving ordinary page margins.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-block.md`
- `blockcraft-theme.md`
- `blockcraft-perf.md`
- `MIGRATIONS.md`

#### New APIs / Features

- `DocumentViewScaleManager`, `DocumentViewScaleAttachOptions`,
  `DocumentViewScaleChange` and `DocumentViewScaleChangeSource`.
- `doc.viewScale` with `attach`, `detach`, `setScale`, `zoomIn`, `zoomOut`,
  `reset`, `layoutToVisual`, `visualToLayout`, `scale$` and `change$`.
- `PaginationDocumentHeaderOptions.placement` and `.topInset`.

#### Migration Recipe

No migration is required. To opt in:

```typescript
doc.viewScale.attach(documentPageElement, { wheel: true });
doc.viewScale.setScale(1.25);

const pagination = new PaginationPlugin({
  documentHeader: {
    element: documentHeaderElement,
    placement: "top-margin",
    topInset: 20,
  },
});
```

#### Behavior Changes

- Layout-facing measurements used by root virtualization and block placement
  are normalized while a view scale is attached. At scale 1 the existing
  behavior is unchanged.
- A top-margin document header deducts only its overflow beyond the configured
  body start. The existing default `placement: 'content'` remains unchanged.
- Projecting a host document header keeps absolute objects strictly relative to
  the root content coordinate system. Rendering, pointer measurement and
  virtual visibility share the deterministic `--bc-placement-content-origin-y`
  value (the effective paginated top padding), so objects follow body content
  without using a projection-time DOM delta; persisted `placement.x/y` remains
  unchanged.
- `PaginationPlugin({enabled: true})` now defers controller activation to the
  first frame after document initialization. This avoids sparse-projection
  re-entry during root virtualization setup while preserving the requested
  initial mode.
- Table fullscreen now isolates the active table from host document chrome,
  pagination sheets, absolute objects and fixed host toolbars without reparenting
  the block. It also cancels the host document scale for the duration of fullscreen,
  so table fullscreen and table-local zoom remain viewport-correct at any document
  zoom level. Existing fullscreen classes and CSS tokens remain compatible.

### v0.3.0-alpha.4 - 2026-08-05 (patch) — align nested-host pagination surfaces

**Severity**: patch

**What changed**: Live pagination now distinguishes the actual scroll
container from the root layout surface. `.bc-paginated-scroll` remains on the
configured scrolling ancestor, while the new plugin-owned
`.bc-pagination-surface` class is applied to the root's direct parent and owns
page/content centering. The ordinary editor root also defaults to
`box-sizing: border-box; width: 100%` outside paginated mode. The additive
`PaginationPluginOptions.documentHeader` contract projects and measures a
host-owned first-page header on that same surface.

**Why**: Host applications can place a document header or other wrappers
between the scrolling viewport and the editor root. Mounting page sheets on
the viewport made their origin differ from the root's origin, while host
padding combined with content-box sizing could make the flow root overflow its
declared container width.

**Affected ai-skills files**:

- `blockcraft-app.md`
- `blockcraft-theme.md`
- `blockcraft-plugins-util.md`

### Behavior Changes

- Pagination sheets are mounted under the root's direct parent instead of an
  outer configured scroll ancestor. Host code must continue treating the
  generated backdrop and runtime classes as plugin-owned. The final sheet now
  retains the same 24px canvas clearance as the first sheet instead of ending
  directly at the scroll overflow boundary.
- Non-paginated roots fill the inline size of their immediate container by
  default. A host that intentionally needs a narrower root should set that
  width explicitly in its theme.
- Invalid custom page-chrome heights (`NaN`, infinity or negative values) now
  use the 24px default, so `header` / `footer` customization cannot produce
  invalid page geometry.
- `documentHeader` temporarily reparents the configured live element while
  pagination is enabled, observes its height and includes it in first-page
  capacity and subsequent page-gap geometry. Disable/destroy restores the
  original DOM position and inline styles.

### v0.3.0-alpha.2 - 2026-08-04 (major) — consolidate Schema virtualization capabilities

**Severity**: major (breaking prerelease API cleanup)

**What changed**: The block-level view-retention policy moved from
`IBlockSchemaOptions.metadata.viewRetention` to
`IBlockSchemaOptions.metadata.virtualization.viewRetention`. The existing
`estimateHeight` callback remains in that same `virtualization` capability
object. The former top-level Schema field has been removed. Built-in audio,
video and iframe-style Schemas were migrated without changing their runtime
keep-alive behavior.

**Why**: View retention and model-only height estimation are both policies by
which one block flavour participates in root virtualization. Keeping one at the
Schema metadata root and one under `virtualization` exposed a historical
implementation split rather than a coherent public domain boundary. The alpha
line is the appropriate point to remove that inconsistency before consumers
rely on both spellings.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-block.md`
- `blockcraft-perf.md`
- `MIGRATIONS.md`

#### Breaking Changes

- Removed `IBlockSchemaOptions.metadata.viewRetention`.
- Schema-owned retention is now declared as
  `IBlockSchemaOptions.metadata.virtualization.viewRetention`.

#### New APIs / Features

- `BlockVirtualizationCapability<T>.viewRetention?: BlockViewRetention`
  groups the materialized-view lifecycle policy with the existing model-only
  `estimateHeight` geometry policy.

#### Migration Recipe

Move the existing field into the Schema's virtualization capability object:

```typescript
// before (0.3.0-alpha.1 and earlier)
metadata: {
  version: 1,
  label: 'Custom player',
  viewRetention: 'keep-alive',
}

// after (0.3.0-alpha.2)
metadata: {
  version: 1,
  label: 'Custom player',
  virtualization: {
    viewRetention: 'keep-alive',
    estimateHeight: ({props}) => props.height ?? 320,
  },
}
```

`DocConfig.virtualization.resolveViewRetention`, `retainedViewLimit` and the
other document-wide runtime options do not move.

#### Behavior Changes

- None. Keep-alive still begins only after first materialization and pins the
  containing direct-root render unit until deletion or document disposal.

### v0.3.0-alpha.1 - 2026-08-04 (minor) — let custom Schemas estimate virtual height

**Severity**: minor

**What changed**: `IBlockSchemaOptions.metadata.virtualization.estimateHeight`
lets a custom block return a pure model-only height for continuous root
virtualization and sparse pagination. Its typed context includes block identity,
readonly props, direct child IDs, a cycle-safe child estimator, cached root
content width, fallback height and `layoutMode: 'flow' | 'paginated'`. Finite
non-negative values, including zero, are treated as model-driven geometry and
refresh after relevant offscreen model changes. Invalid values or exceptions
fall through to the existing sizing/built-in/flavour estimate path.

**Why**: Host-specific cards and data views previously had only one fixed
per-flavour estimate. Even when a block persisted an exact `props.height`, it
could not supply that value before mounting. A Schema-owned contract keeps
height rules in the block's domain and also lets semantic blocks such as manual
page breaks distinguish continuous-flow presentation from paginated geometry.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-block.md`
- `blockcraft-perf.md`
- `MIGRATIONS.md`

#### New APIs / Features

- `BlockVirtualizationLayoutMode`
- `BlockModelHeightEstimateContext<T>`
- `BlockModelHeightEstimator<T>`
- `BlockVirtualizationCapability<T>`
- Optional `IBlockSchemaOptions.metadata.virtualization.estimateHeight`

#### Migration Recipe

Existing hosts require no changes. A custom block that previously relied on a
fixed flavour estimate can move the rule into its Schema:

```typescript
// before
new BlockCraftDoc({
  // ...
  virtualization: {
    enabled: true,
    estimatedHeights: { "task-list": 600 },
  },
});

// after
const TaskListSchema: IBlockSchemaOptions<TaskListModel> = {
  // ...
  metadata: {
    version: 1,
    label: "Task list",
    virtualization: {
      estimateHeight: ({ props }) => props.height ?? 600,
    },
  },
};
```

The callback must not read DOM or request external data. Persist a compact
layout fact in props when asynchronous content changes height.

#### Behavior Changes

- The bundled `page-divider` estimates `32px` in flow layout and `0px` in
  paginated layout. Its flavour and manual-break semantics are unchanged.
- Schema estimates take precedence over object-sizing, built-in estimates and
  `estimatedHeights[flavour]`; mounted `ResizeObserver` measurements still
  provide exact live geometry.

### v0.3.0-alpha.0 - 2026-08-04 (minor) — add inline and wrapped Shape/WordArt objects

**Severity**: minor

**What changed**: The bundled editor now registers `shape` and `word-art`
inline Embed converters. `ShapeToolbarPlugin` and `WordArtToolbarPlugin` expose
**嵌入型** and **四周型环绕**, preserve the complete object presentation and
text payload during block/inline conversion, and restore top-bottom/under/over
blocks from mixed text without losing adjacent Delta formatting. The shared
inline float layout now accepts a generic object-frame dataset contract in
addition to the existing image contract. HTML round-trips inline object
payloads and wrapping metadata; Markdown degrades them to readable text. Plain
inline and wrapped Shape/WordArt frames also support immediate Pointer Events
drag with same- or cross-editable-block Delta reanchoring.

**Why**: Shapes and WordArt previously supported only block flow and absolute
layers, so they could not participate in a text line or Word-like square text
wrapping. Reusing the one-length Embed and float projection model keeps
selection, clipboard, collaboration, virtualization and adapter behavior
consistent with inline images.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-embed.md`
- `blockcraft-plugins-toolbar.md`
- `blockcraft-inline.md`
- `blockcraft-adapter.md`
- `blockcraft-theme.md`
- `MIGRATIONS.md`

#### New APIs / Features

- `INLINE_SHAPE_EMBED_KEY`, `createInlineShapeDelta()`,
  `readInlineShapeDelta()`, `createInlineShapeEmbedConverter()` and
  `inlineShapeEmbedConverter`.
- `INLINE_WORD_ART_EMBED_KEY`, `createInlineWordArtDelta()`,
  `readInlineWordArtDelta()`, `createInlineWordArtEmbedConverter()` and
  `inlineWordArtEmbedConverter`.
- Shared inline-object payload/layout types and DOM helpers are exported from
  `blocks/inline-object/`.
- `.bc-inline-object-shell`, `.bc-inline-object-frame`,
  `.bc-inline-object-drag-proxy`,
  `[data-bc-inline-float-frame]` and
  `[data-bc-inline-float-layout="wrap"]` form the generic object view/theme
  contract.

#### Migration Recipe

Hosts using `createBundledEditorCapabilities()` need no code change. Hosts that
manually assemble Shape/WordArt capabilities should register a fresh converter
beside each existing Plugin:

```typescript
// before
plugins: [new ShapeToolbarPlugin(), new WordArtToolbarPlugin()]

// after
embeds: [
  ['shape', createInlineShapeEmbedConverter()],
  ['word-art', createInlineWordArtEmbedConverter()],
],
plugins: [new ShapeToolbarPlugin(), new WordArtToolbarPlugin()]
```

No stored-document rewrite or package version change was made in this worktree.
Existing block Shape/WordArt snapshots and image Embed attributes remain
compatible.

#### Behavior Changes

- An absolute Shape/WordArt switched directly to wrapping enters the editable
  text line it visibly covers. Without a covered editable block it falls back
  to the nearest visual flow anchor.
- Clicking an inline Shape/WordArt selects the exact one-character Embed in the
  model and native DOM Range before opening its layout-only toolbar, so
  copy/cut target the object rather than a stale text cursor.
- Inline Shape/WordArt detailed editing is intentionally not nested inside the
  atomic Embed; switching to top-bottom/under/over restores the editable block.
- Dragging a selected inline Shape/WordArt moves its exact Embed payload in one
  Yjs transaction. Wrapped objects also update normalized `x`; plain inline
  objects do not gain float coordinates. Cancel/Escape/blur/readonly teardown
  leaves the model unchanged.
- Model-only virtualization height estimation now accounts for their persisted
  dimensions and square-wrap exclusion height.

### v?.?.? - 2026-08-04 (patch) — convert absolute images directly to text wrapping

**Severity**: patch

**What changed**: `ImgToolbarPlugin` now shows **四周型环绕** directly in the
toolbar for an absolute image. If the image visually overlaps a compatible
editable text block, the action inserts the wrapped image Embed into that
covered text line and removes the absolute image in one Yjs transaction. Its
normalized `x` is recalculated against the target text container, and a
non-empty image caption is preserved as following inline content. If no text
block is actually covered, conversion falls back to a new wrapped paragraph at
the nearest visual flow anchor while translating the absolute `placement.x`.
Clipboard copy/cut/paste event boundaries also resample an editor-owned native
Range before dispatch, so a browser `selectionchange` delay cannot leave those
commands operating on an older collapsed model cursor. Clicking an inline
image now explicitly selects its one-character Embed range in both
`BlockSelection` and the native DOM selection; readonly documents allow this
selection for copy without opening image editing controls.

**Why**: A floating image previously required two toolbar actions to reach text
wrapping. Separately, browsers can dispatch a clipboard shortcut before the
latest native drag selection has propagated into `BlockSelection`; copy then
produced empty content and cut deleted a zero-length range.

**Affected ai-skills files**:

- `blockcraft-plugins-toolbar.md`
- `MIGRATIONS.md`

#### Migration Recipe

No host code, plugin configuration, stored document migration or package
version change is required. Existing image and inline-image snapshots remain
compatible.

#### Behavior Changes

- The block image toolbar shows **四周型环绕** only while the selected image is
  absolute; relative block images keep the existing four layout actions.
- Direct wrapping only enters an editable block whose visual rectangle actually
  intersects the image. A merely nearby block is not used, and the source
  image's own caption cannot become the target.
- A local image still uploading remembers the requested wrap target and
  completes the same conversion after its final URL becomes available.
- Clipboard commands with a native Range inside the editor synchronously sample
  that Range at the browser event boundary. Model-only selections with no
  native Range continue using the canonical `BlockSelection` directly.
- Clicking an inline image produces a length-one text selection covering its
  Embed. Repeated clicks restore that selection without rebuilding the toolbar.
- An Embed-only inline range does not open the floating text/marker toolbar;
  mixed text-plus-Embed selections continue to open it.
- No exported API, option, schema, theme token or package version changed.

### v?.?.? - 2026-08-03 (patch) — preview table column resize with a guide

**Severity**: patch

**What changed**: Built-in table column resizing no longer mutates the live
`<col>` width and column bar on every mouse move. The committed table remains
fixed while an inert body-level active-color vertical guide previews the target
boundary without being clipped by the current table width; mouse release
re-resolves the source cell against the current model grid and writes
`colWidths` once.

**Why**: Live width preview forced the full table to reflow throughout the
gesture. On large paginated tables that repeatedly changed row heights, woke
`ResizeObserver`, invalidated pagination geometry and made the drag lag or
jitter.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-perf.md`
- `blockcraft-plugins-inline.md`
- `MIGRATIONS.md`

#### Migration Recipe

No host code, stored document or plugin configuration migration is required.
Existing `colWidths` data and `TableBlockBinding` construction are unchanged.
No package version was changed.

#### Behavior Changes

- Mouse movement updates only the visual guide and performs no Yjs/model write,
  live table-width mutation or Angular change detection.
- Primary mouse release commits one final `colWidths` update and therefore one
  normal table/pagination reflow.
- Escape, window blur, a readonly release and a stale
  stable-cell anchor cancel the gesture without changing column widths.
- The built-in resize handle is isolated from root mouse/selection capture via
  the existing `data-bc-native-input` UI-island contract, preventing a
  competing selection gesture from being armed before resize starts. Table
  capture gives resize priority over pagination flow-mask and rectangle checks.
- Idle delegated `mousemove` repairs a handle left at the table host after view
  projection; repeated movement in the same cell uses a layout-free identity
  fast path.
- Safari/WebKit may paint the absolute handle while hit-testing the same point
  as its `td`; primary mousedown therefore recognizes the narrow right-edge
  cell geometry without adding reads to the move path.
- A concurrent column reorder is handled by resolving the captured cell ID at
  commit time instead of applying the width to a stale numeric column index.
- No public API, option, stored schema, theme token or package version changed.

### v?.?.? - 2026-08-03 (patch) — make table rectangle editing model-first

**Severity**: patch

**What changed**: Table rectangular selection now resolves coordinates,
rowspan/colspan closure, physical snapshot shape and visible edit targets from a
cached, DOM-free model grid. Input, selected-text extraction and table
copy/cut/paste/delete/Arrow/Tab commands operate on stable cell IDs and model
snapshots. `TableBlockComponent` projects that rectangle only onto currently
mounted cell components.

**Why**: A model-owned `table-cell` selection could remain live while its
intermediate cells lacked ComponentRefs, but subsequent editing still rebuilt
the range from the mounted Component matrix. Rectangular selection followed by
typing or deletion could therefore miss cells or use stale coordinates.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-selection.md`
- `blockcraft-input.md`
- `blockcraft-data.md`
- `blockcraft-perf.md`
- `blockcraft-plugins-inline.md`
- `MIGRATIONS.md`

#### Migration Recipe

No host code or stored-document migration is required. Continue using
`SelectionManager.setTableCellSelection()` and `TableBlockBinding`; built-in
commands automatically use the complete model. No package version was changed.

#### Behavior Changes

- Rectangular typing, IME materialization, delete, selected-text extraction and
  table clipboard/navigation commands no longer require every selected cell to
  have a mounted ComponentRef.
- Merged coverage cells preserve physical TSV/snapshot shape but are edited only
  once through their visible master cell.
- Table selection highlighting touches only mounted master cells and does not
  materialize offscreen cells.
- Malformed real table grids fail closed instead of guessing a destructive
  target from partial component state.
- No public option, method signature, stored schema or package version changed.

### v?.?.? - 2026-08-03 (patch) — continue oversized table cells across pages

**Severity**: patch

**What changed**: Live pagination now creates safe, editable continuations when
one physical table row is taller than the page content area. Direct child-Block
boundaries and complete visual text lines become cell-local continuation
anchors; a pure planner advances different columns independently and stores one
stable plan for exact live layout, sparse Projection and readonly printing.
Screen gaps and table masks are zero-model-length view state. The table's
virtual flow height and internal sheet gaps now also position every following
root Block, preventing content below the table from drifting into the wrong
sheet. IME composition retains the previous stable projection until completion.

**Why**: Row-only table splitting had no legal cut inside a single oversized
`<tr>`. The engine could advance its page count while the live DOM retained the
natural table height, so the table crossed sheet gaps and all later blocks used
a stale vertical origin.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-plugins-util.md`
- `blockcraft-inline.md`
- `blockcraft-theme.md`
- `blockcraft-perf.md`
- `MIGRATIONS.md`

#### Migration Recipe

No host code, stored document or pagination configuration migration is
required. Existing `PaginationPlugin` registrations automatically receive the
corrected behavior. Pagination remains opt-in and continuous layout is
unchanged.

#### Behavior Changes

- A physical table row taller than one content area continues at complete
  Block/text-line boundaries instead of overflowing as one fragment.
- Continuation gaps do not write Yjs, change Delta length or enter Undo history;
  selection mapping ignores them and IME projection is frozen while composing.
- Exact live, sparse live and print layouts share one immutable cell-flow plan;
  blocks after the table use its virtual projected extent.
- Irreducible nested atomic content is clipped locally to the page content
  height without adding a cell scroll container.
- Content-bearing rowspans across several otherwise normal-height physical rows
  retain the existing keep-together row-boundary behavior.
- No public option/signature or package version changed.

### v?.?.? - 2026-08-01 (patch) — suppress native HTML drag for default inline images

**Severity**: patch

**What changed**: The built-in inline-image Embed now renders its real `<img>`
with `draggable="false"` and capture-cancels residual native `dragstart` at the
atomic image shell. The guard is removed through `EmbedConverter.onDestroy()`.
The existing InputTransformer rejection of `deleteByDrag` and
`insertFromDrop` remains the last-resort consistency boundary.

**Why**: A browser could start native image DnD alongside the model-owned
Pointer proxy and dispatch drag input types inside contenteditable even though
BlockCraft later prevented their default DOM mutation.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-embed.md`
- `blockcraft-inline.md`
- `blockcraft-input.md`
- `MIGRATIONS.md`

#### Migration Recipe

No downstream code or stored-document migration is required. Hosts using the
default image converter now receive Pointer-only inline-image movement. A host
that intentionally needs native/cross-application image dragging must continue
to provide its own same-key `image` EmbedConverter.

#### Behavior Changes

- Default inline images no longer start native HTML DnD or drag out of the
  editor; `ImgToolbarPlugin` Pointer movement remains unchanged.
- The shell guard stops only dragstart events originating in that Embed subtree;
  ordinary text selection drag, block handles and external file drops remain
  available.
- Unexpected drag input types are still prevented without a Yjs/model write.
- No public API, Delta field, theme token or package version changed.

### v?.?.? - 2026-08-01 (patch) — isolate inline-image resize preview from text layout

**Severity**: patch

**What changed**: Ordinary and wrapped inline images no longer preview a resize
by changing the committed frame inside contenteditable. Their left/right handles
now freeze the frame, text fragments, selection and connected toolbar while an
accessibility-inert body-level outline displays the proportional target bounds
and live pixel dimensions. Pointerup still writes the existing short
`width/height` Delta attributes once.

**Why**: A live frame resize could enter or cross projected wrap text while the
fragment boundaries still represented the committed size, making the visual
resize feedback become obscured or disappear.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-plugins-toolbar.md`
- `MIGRATIONS.md`

#### Migration Recipe

No downstream code or stored document migration is required. The existing
inline-image Delta fields and `ImgToolbarPlugin` construction remain unchanged.

#### Behavior Changes

- The real inline-image frame and editable text layout stay fixed for the whole
  resize gesture; only the inert body overlay updates on animation frames.
- The left handle fixes the committed right edge and the right handle fixes the
  committed left edge. Target width is clamped to the owning editable content
  bounds, height keeps the resolved image ratio, and wrapped left-edge resizes
  update the existing normalized `x` so the final frame matches the preview.
- Escape, pointercancel, window blur, toolbar close, readonly changes and stale
  Delta anchors remove the outline and release layout/virtual-view leases
  without writing model data.
- Block-image, shape and WordArt resize behavior is unchanged.
- No public API, theme token, serialized field or package version changed.

### v?.?.? - 2026-08-01 (patch) — estimate offscreen table height from row models

**Severity**: patch

**What changed**: Root virtualization and sparse pagination now estimate a
built-in table's pre-mount height from its direct `table-row` models. Positive
row `props.height` values are summed, invalid heights use the configured
`table-row` estimate or the built-in 60px fallback, and the configured `table`
estimate remains a minimum total height.

**Why**: Treating every unmounted table as one fixed-height card made the main
scroll range and model-only navigation severely underestimate tables with
hundreds or thousands of rows.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-perf.md`
- `MIGRATIONS.md`

#### Migration Recipe

No downstream code changes are required. Existing height configuration remains
valid; the table value is now a floor and an optional row fallback can refine
invalid/missing row heights:

```typescript
virtualization: {
  enabled: true,
  estimatedHeights: {
    table: 240,
    'table-row': 60,
  },
}
```

#### Behavior Changes

- A non-empty unmounted table can reserve more vertical space than its static
  `estimatedHeights.table` value when its row sum is larger.
- Empty/malformed tables retain the previous flavour fallback.
- Initial and row-structure estimation is `O(rows)` and reads no cell content
  or DOM.
- Nested cell text/props changes do not rescan all rows per keystroke; direct
  table-row height props and row structure changes refresh the estimate.
- The value remains non-exact for pagination/printing, and table row/cell views
  are not virtualized by this patch.
- No package version was changed by this source update.

### v?.?.? - 2026-07-31 (minor) — add dual-sided Word-like inline-image wrapping

**Severity**: minor

**What changed**: Wrapped inline images with `side: 'auto'` now place real
editable text on both sides when both intervals are at least 96 CSS pixels.
The mounted editable block uses reversible local TextBlot row fragments while
retaining the same one-length Delta Embed and persisted `wrap/side/x/gap`
fields. Explicit left/right and unsafe auto positions keep the contained
single-side float fallback. Multiple anchors use deterministic Delta-order
push-down, and virtual height estimates use combined dual-side capacity.
Wrapped-image dragging now keeps the committed frame in place and moves an
inert x/y proxy; pointerup maps y to a same- or cross-block Delta anchor and
commits the preserved Embed payload in one transaction.

**Why**: A native CSS float can reserve only one edge-connected exclusion and
cannot reproduce Word-style text on both sides of a centered image. Local real
Blot fragments provide dual-side layout without introducing a cloned editor,
new model fields or cross-block exclusions.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-inline.md`
- `blockcraft-plugins-toolbar.md`
- `blockcraft-input.md`
- `blockcraft-selection.md`
- `MIGRATIONS.md`

#### New APIs / Features

- Eligible `side: 'auto'` dual-side line-fragment projection
- Grapheme-safe Range fitting and projection-owned TextBlot split rollback
- Delta-order multi-image exclusion-band push-down
- Package-internal selection, IME and pointer layout-freeze coordination
- Word-style x/y drag proxy with same/cross-editable-block anchor movement
- Presentation-only `.bc-inline-image-drag-proxy` theme hook

#### Migration Recipe

No data or host-code migration is required. To force the prior one-sided
presentation, persist an explicit side instead of `auto`:

```typescript
// before: auto selected the wider single side
createInlineImageDelta(url, 320, 180, {
  wrap: true,
  side: "auto",
  x: 0.3,
});

// after: explicit side preserves single-sided wrapping
createInlineImageDelta(url, 320, 180, {
  wrap: true,
  side: "right",
  x: 0.3,
});
```

#### Behavior Changes

- `auto` uses both sides only when each side is at least 96 CSS pixels; it
  otherwise falls back to the wider side. Ties remain deterministic.
- Explicit `left/right` behavior and all serialized Delta/HTML fields remain
  unchanged.
- During drag, fragment boundaries, selection and the committed image stay
  frozen while an accessibility-inert proxy follows x/y outside contenteditable.
  Pointerup commits normalized `x` plus the resolved Delta anchor once; no
  pixel `y` is added to the schema.
- Same-block moves compensate forward offsets after deleting the one-length
  Embed. Cross-block moves delete and insert the exact Embed payload inside one
  Yjs transaction. Gaps/non-editable hits snap to the nearest compatible
  mounted editable block; editor-external drops cancel.
- IME and native pointer selection defer fragment rewrites until their active
  gesture ends. Selection is reprojected from the existing anchor/head model.
- Runtime detach/destroy removes projections, observers, scheduled frames and
  leases; reattach rebuilds from current Y.Text.
- No package version was changed by this source update.

### v?.?.? - 2026-07-31 (patch) — restore immediate local-image upload preview

**Severity**: patch

**What changed**: Built-in local block-image insertion no longer waits for
intrinsic metadata before creating the block. The block immediately shows its
local preview and upload progress, then initializes root-relative `wr/ar` from
the first successful preview load. Initial display width and later pointer
resize are capped by the current parent content width while `wr` remains based
on the root content width.

**Why**: Waiting for image decoding before insertion hid the established upload
state and made selecting or dropping an image feel unresponsive. The mounted
preview already exposes reliable browser-normalized intrinsic dimensions and
can initialize responsive sizing without blocking document insertion.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `MIGRATIONS.md`

#### Migration Recipe

No downstream code changes are required. Custom interactive insertion paths
that copied the old built-in pre-read pattern can insert immediately:

```typescript
// before: delays insertion until metadata decoding finishes
const size = await readImageIntrinsicSize(file);
const snapshot = ImageBlockSchema.createSnapshot({
  src: fileService.createObjectURL(file),
  wr: 100,
  ...(size ? { ar: size.ar } : {}),
});

// after: the mounted built-in image preview initializes wr/ar
const snapshot = ImageBlockSchema.createSnapshot({
  src: fileService.createObjectURL(file),
});
```

`readImageIntrinsicSize()` remains available for model-only workflows that
must provide explicit dimensions before mounting.

#### Behavior Changes

- Media-panel selection, empty-image selection and file drop insert the local
  image before intrinsic metadata decoding.
- The first successful local preview writes `wr/ar` through the no-history
  initialization path. Upload completion changes only `src`.
- Small images retain intrinsic width; large or nested images are capped at
  the current parent width. Persisted `wr` remains root-relative for
  virtualization, pagination and responsive rendering.
- Image pointer resizing uses the parent width as its maximum and the root
  width as its persistence basis.
- Remote/legacy image initialization, peer “同步中…” presentation and upload
  failure behavior are unchanged.
- No package version was changed by this source update.

### v?.?.? - 2026-07-31 (minor) — add square wrapping for inline images

**Severity**: minor

**What changed**: The built-in one-length `image` inline Embed now supports
optional square text wrapping. New typed wrap attributes round-trip through
the default converter and HTML adapter, the image toolbar can switch and
position the wrapped image with a Word-style x/y proxy, and
virtualization/sparse pagination reserve a model-derived contained height
before the DOM mounts.

**Why**: Inline images need Word-like four-sided text flow without becoming
block images or absolute placement objects, while retaining native caret/IME
behavior and predictable virtual geometry.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-embed.md`
- `blockcraft-inline.md`
- `blockcraft-plugins-toolbar.md`
- `MIGRATIONS.md`

#### New APIs / Features

- `InlineImageWrapSide = 'auto' | 'left' | 'right'`
- `InlineImageWrapOptions`
- Optional fourth
  `createInlineImageDelta(src, width, height, wrapOptions)` argument
- `normalizeInlineImageWrapOptions()`
- Stable `.bc-inline-image-frame` inside the existing inline-image shell
- Inline-only **四周型环绕** toolbar action and proxy-based Pointer Events
  positioning
- HTML `data-bc-wrap*` preservation and model-only wrapped-height estimation

#### Migration Recipe

Existing inline-image snapshots and three-argument helper calls require no
migration. To opt in:

```typescript
// before: ordinary inline image
createInlineImageDelta(url, 320, 180);

// after: square wrapping, image starts at 24% of the editable width
createInlineImageDelta(url, 320, 180, {
  wrap: true,
  side: "auto",
  x: 0.24,
  gap: 12,
});
```

#### Behavior Changes

- Missing `wrap` preserves the previous ordinary inline rendering.
- Wrapped floats are contained inside their owning editable block and never
  affect later blocks.
- HTML preserves `wrap/side/x/gap`; Markdown intentionally drops those layout
  fields while keeping the image URL.
- Wrapped resize creates one final model write. Drag previews remain DOM-only;
  release creates one transaction that may update `x`, the Delta anchor, or
  both.
- No package version was changed by this source update.

### v?.?.? - 2026-07-31 (patch) — simplify the WordArt floating toolbar

**Severity**: patch

**What changed**: The default WordArt connected toolbar no longer duplicates
the preset and font-family selectors owned by the fixed toolbar. Font size and
the remaining local styling, alignment, placement, layering and deletion
controls stay available. The shadow toggle now uses the semantic
`bc_wenziyinying` iconfont glyph.

**Why**: Keeping whole-preset and font-family selection in one fixed-toolbar
entry makes the object toolbar narrower and avoids two competing entry points
for the same presentation controls.

**Affected ai-skills files**:

- `blockcraft-plugins-toolbar.md`
- `MIGRATIONS.md`

#### Behavior Changes

- `WordArtToolbarComponent` no longer renders `艺术字预设` or `艺术字字体`
  overlay triggers.
- The fixed toolbar's **插入艺术字** visual preset dropdown is unchanged.
- No WordArt schema, props, snapshot or Plugin registration migration is
  required.

### v?.?.? - 2026-07-31 (minor) — distinguish template locks from user locks

**Severity**: minor

**What changed**: Persistent block locks now carry an optional origin. Ordinary
user locks preserve the existing owner-unlock behavior, while template locks
remain protected after a template is instantiated and require an explicit host
unlock grant even when the current user ID matches the persisted owner. The
rendered block host also exposes the effective lock kind so template authoring
can reveal lock decoration without showing it in ordinary template use.

**Why**: Screen-local styling or a fixed demo identity cannot express the
business lifecycle of authoring a template and later using its snapshots in
other editors. Lock intent must travel with the block data.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-theme.md`
- `MIGRATIONS.md`

### New APIs / Features

- `BlockLockKind = 'user' | 'template'`
- `SetBlockReadonlyOptions` and
  `BlockCraftDoc.setBlockReadonly(block, readonly, {kind})`
- `DocConfig.defaultBlockLockKind?: BlockLockKind`
- `BlockCraftDocBuilder.defaultBlockLockKind(kind)`
- `BlockReadonlyResolution.lockKind`
- `BlockUnlockContext.lockKind`
- `IBaseMetadata.lockKind?: 'template'`
- `data-bc-lock-kind="user|template"` on readonly block hosts
- `data-bc-reveal-template-locks` authoring-only styling hook

### Migration Recipe

Existing locks require no data migration and continue to resolve as user locks.
Template authoring hosts should opt their generic lock controls into template
locks and explicitly authorize template unlocks:

```typescript
const doc = new BlockCraftDoc({
  // before
  currentUserId: session.userId,
});

doc.setBlockReadonly(regionId, true);
```

```typescript
const doc = new BlockCraftDoc({
  // after
  currentUserId: session.userId,
  defaultBlockLockKind: "template",
  canUnlockBlock: ({ lockKind, currentUserId, lockUserId }) =>
    lockKind === "template" &&
    permissions.canEditTemplate(currentUserId) &&
    currentUserId === lockUserId,
});

doc.setBlockReadonly(regionId, true); // generic controls now create template locks
// or: doc.setBlockReadonly(regionId, true, {kind: 'template'})
```

For legacy snapshots known to come from a template-authoring store, migrate
valid `meta.lock` values by adding `meta.lockKind = 'template'` before import.
Do not apply that migration indiscriminately to ordinary documents.

### Behavior Changes

- Missing or unknown `meta.lockKind` resolves as `'user'`.
- A user lock remains owner-unlockable; a template lock always requires
  `DocConfig.canUnlockBlock` to return `true`.
- Clipboard copies remove both `meta.lock` and `meta.lockKind`.
- The base theme hides explicit template-lock decoration unless an ancestor
  opts in with `data-bc-reveal-template-locks`; readonly enforcement is
  unchanged.

### v?.?.? - 2026-07-31 (minor) — add editable WordArt blocks

**Severity**: minor

**What changed**: The package now exports a direct-Y.Text `word-art` editable
Block, classic WordArt presentation presets and normalization helpers, a
zero-config `WordArtToolbarPlugin`, lossless HTML mapping, readable Markdown
degradation and a dedicated Snapshot Viewer renderer. The bundled capability
factory and fixed toolbar register and insert it by default. The existing
`ShapeResizerComponent` gained backward-compatible calculator, preview-mirror,
rotation-label and border-drag inputs so WordArt and future fixed objects can
share the same eight handles, rotation affordance and Word-like edge movement.

**Why**: Decorative text needs the same selection, placement, resizing,
rotation, layering, collaboration and persistence guarantees as visual
objects, while remaining directly editable through the framework's normal
Y.Text/IME pipeline.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-plugin.md`
- `blockcraft-plugins-ref.md`
- `blockcraft-plugins-toolbar.md`
- `blockcraft-adapter.md`
- `MIGRATIONS.md`

#### New APIs / Features

- `WordArtBlockSchema`, `WordArtBlockComponent`, `WordArtBlockProps`
- `WordArtToolbarPlugin`, `WordArtToolbarComponent`,
  `WordArtTransformOverlayComponent`
- `WORD_ART_PRESETS`, `WORD_ART_FONT_OPTIONS`, `getWordArtPreset()`
- `normalizeWordArtProps()`, `resolveWordArtPresentation()`,
  `wordArtPresentationToInlineStyle()`, `calculateWordArtResize()`
- `ShapeResizeCalculator` and optional `ShapeResizerComponent` inputs:
  `resizeCalculator`, `previewMirror`, `rotationLabel`, `borderDraggable`

#### Migration Recipe

The bundled editor requires no migration. A custom Schema/Plugin assembly can
opt in explicitly:

```typescript
const schemas = new SchemaManager([
  // existing schemas
  WordArtBlockSchema,
  PlacementLayoutBlockSchema,
]);

const plugins = [
  // existing plugins
  new WordArtToolbarPlugin(),
];
```

#### Behavior Changes

- Bundled block materials now include `word-art`; the fixed toolbar shows
  the **插入艺术字** five-card visual preset dropdown when that Schema is
  registered. Its previews reuse the production presentation resolver.
- Choosing a fixed-toolbar preset creates an absolute `over` object near the
  saved selection with that presentation, enters editing and selects all
  default `艺术字` text.
- WordArt transform handles render inside the real surface so rotated resize
  previews and committed placement share one coordinate system. Its preset,
  font, fill, effect and horizontal/vertical alignment menus use the shared
  floating-toolbar overlays. Alignment choices are iconfont-only, and range
  controls match the shape-toolbar track, thumb and focus treatment.
- Clicking text or blank space enters WordArt text editing without arming an
  object drag. Object placement/reorder starts only from one of the four
  invisible hit regions on the visible selection border; no separate move
  handle is rendered.
- HTML preserves the complete allowlisted presentation/placement model.
  Markdown intentionally degrades to a normal readable paragraph.
- No existing Schema, snapshot or Plugin configuration changes are required.

### v?.?.? - 2026-07-31 (minor) — add generic instance metadata for content regions

**Severity**: minor

**What changed**: Editable Block instances can now persist a custom placeholder
mode (`plhMode`), while container instances can persist opt-in direct-child
filters (`incl` / `excl`). Schemas declare which non-editable containers
interpret the child filters and whether a container may remain empty. The
package also adds a generic `render-unit` block,
model-first child eligibility, and an optional host mutation policy for
protecting template structure.

**Why**: Template decorators need contextual hints in empty content areas and
per-instance child restrictions without creating one Block flavour per
template. Static Schema restrictions remain the non-negotiable upper bound.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-block.md`
- `blockcraft-plugins-ref.md`
- `blockcraft-plugins-util.md`
- `blockcraft-theme.md`
- `MIGRATIONS.md`

#### New APIs / Features

- `IBaseMetadata.plhMode?: 'focused' | 'always'`
- `IBaseMetadata.incl?: string[]` and `excl?: string[]`
- `BlockPlaceholderMode`
- `BlockInstanceMetaCapability`
- `IBlockSchemaOptions.metadata.instanceMeta`
- `IBlockSchemaOptions.metadata.allowEmptyChildren`
- `SchemaManager.isValidChildrenForInstance(...)`
- `matchesBlockFlavourPattern(...)` and
  `evaluateInstanceChildConstraints(...)`
- `BlockCraftDoc.canInsertChild(parentId, childFlavour)`
- `RenderUnitBlockSchema`, `RenderUnitBlockComponent`, and
  `RenderUnitBlockModel`
- `DocConfig.blockMutationPolicy?: BlockMutationPolicy` and the exported
  mutation-policy types, manager and error

#### Migration Recipe

```typescript
metadata: {
  includeChildren: ['paragraph', 'image'],
  instanceMeta: {
    childConstraints: true,
  },
}

const region = MyRegionSchema.createSnapshot()
region.meta = {
  incl: ['paragraph'],
  excl: ['image'],
}
const paragraph = ParagraphBlockSchema.createSnapshot()
paragraph.meta = {
  plh: '在此添加正文或图片',
  plhMode: 'always',
}
region.children = [paragraph]

// Instance-aware insertion eligibility:
doc.canInsertChild(parentId, childFlavour)
```

#### Behavior Changes

- Instance rules only narrow the static Schema. `excl` wins over `incl`, an
  explicit empty `incl` allows nothing, and malformed rules fail closed.
- `DocCRUD` enforces instance rules for insert, move and replace.
- Persistent placeholders on editable blocks remain visible in readonly mode
  while empty and hide during IME composition. Non-editable containers do not
  render placeholder metadata; regions place it on an editable child.
- Placeholder DOM uses `.bc-placeholder-empty` and
  `.bc-placeholder-target[data-placeholder]`, retaining host `.empty`.
- `table-cell`, `column`, and `callout` do not opt into instance child
  constraints.
- Package version is intentionally unchanged; maintainers decide releases.

### v?.?.? - 2026-07-31 (patch) — virtualize root absolute layouts from model geometry

**Severity**: patch

**What changed**: Root virtualization now builds a model-only vertical
visibility index for absolute children of the zero-height root
`placement-layout`. It compares persisted root-relative `placement.y` and
estimated object height with the current root-relative viewport plus one
viewport of pre-rendering. The layout is no longer keep-alive after its first
materialization; it can detach when no absolute child or interaction lease is
visible.

**Why**: Continuous root virtualization previously saw only the layout's
zero-height root entry. On a cold reload it could omit the layout even when an
absolute image was visibly positioned in the initial viewport, so the image
component and its stable loading placeholder were never created. Permanently
pinning the entire layout would fix correctness but defeat virtual rendering.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-block.md`
- `MIGRATIONS.md`

### Behavior Changes

- Absolute coordinates are interpreted against the root children content
  coordinate system. New direct absolute insertion uses that same container as
  its measurement origin.
- `placement-layout` does not contribute to normal-flow height or scroll
  anchoring. Its visibility projection runs separately and reads no child DOM
  geometry during scrolling.
- Responsive media uses persisted `wr/ar`; fixed-size objects use model
  `width/height`; rotated fixed-size objects expand their vertical visibility
  band to the rotated bounding box.
- The current root-layout phase remains atomic: one visible absolute child
  mounts all siblings in that layout. Selection and pointer interactions can
  still pin the unit independently.
- No snapshot or host configuration migration is required.

### v?.?.? - 2026-07-30 (minor) — add stable visual-resource placeholders

**Severity**: minor

**What changed**: The package now exports a standalone visual-resource
placeholder directive, generic image/video/iframe adapters, resource state
types and a browser-compatible local-image metadata reader. Built-in block
images, videos, default inline images and Snapshot Viewer compose the same
loading/error/retry presentation with their existing stable size frame.
Image creation also accepts a short `{src, wr?, ar?}` object input. Root
virtualization and sparse pagination now share one model-only media height
estimator.

**Why**: Waiting for media metadata left image geometry at zero, caused layout
jumps after virtual remounts and made inline/block failure states inconsistent.
Persisting or deterministically reserving the frame before loading lets
offscreen layout compute without mounting DOM while keeping resource loading an
optional directive/component extension rather than a document capability.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-block.md`
- `blockcraft-inline.md`
- `blockcraft-plugins-toolbar.md`
- `MIGRATIONS.md`

#### New APIs / Features

- `BcResourcePlaceholderDirective`
- `ResourcePlaceholderState`, `ResourceIntrinsicSize`,
  `ResourcePlaceholderAdapter` and related binding types
- `imageResourcePlaceholderAdapter`,
  `videoResourcePlaceholderAdapter`,
  `iframeResourcePlaceholderAdapter`
- `readImageIntrinsicSize(source, options?)`
- `ImageBlockCreateInput` and
  `ImageBlockSchema.createSnapshot({src, wr?, ar?})`

#### Migration Recipe

Existing integrations require no migration. Custom visual blocks can opt into
the shared state UI while keeping geometry in their own props:

```html
<div
  #frame
  bcResourcePlaceholder
  [resourceElement]="image"
  [resourceKey]="props.src"
>
  <img #image [src]="props.src" />
  <block-resizer [container]="frame" />
</div>
```

Local image creators can avoid the fallback correction:

```typescript
const size = await readImageIntrinsicSize(file);
const snapshot = ImageBlockSchema.createSnapshot({
  src: fileService.createObjectURL(file),
  wr: 100,
  ...(size ? { ar: size.ar } : {}),
});
```

The positional `createSnapshot(src, width?, height?, caption?)` image API is
still supported.

#### Behavior Changes

- New local image insertions read intrinsic dimensions before writing the
  snapshot. Remote/legacy block images with no `ar` use 4:3 immediately and
  backfill the first successful ratio without Undo history.
- Default inline images use stored `width/height` or reserve `320 × 240`; the
  first successful load fills only missing dimensions in an
  `ORIGIN_NO_RECORD` transaction.
- Loading failure keeps the same geometry and exposes an in-place retry.
- Snapshot updates move prepared resource frames into the live tree and
  destroy detached controllers; completed resources do not leak listeners.
- Continuous virtualization and sparse pagination use the same DOM-free
  `wr/ar` / inline-image estimator. Ordinary text keeps its prior measured
  height rather than being overwritten by a generic fallback.
- `EmbedConverter.onDestroy` now also runs for the old view during semantic
  embed re-render, not only on final blot detach.

### v?.?.? - 2026-07-30 (major) — share the full bundled capability catalog

**Severity**: major

**What changed**: The package now exports one reference-editor capability
catalog through `BUNDLED_EDITOR_SCHEMAS`,
`BUNDLED_EDITOR_BLOCK_MATERIAL_GROUPS`,
`projectBundledBlockMaterials()`, `validateBundledEditorCapabilities()` and
`createBundledEditorCapabilities()`. The bundled editor and template surfaces
consume the same factory instead of maintaining divergent registration lists.
Four built-in Plugins that previously inherited/collided on non-unique runtime
names now publish stable IDs.

**Why**: A host that copied the bundled list could silently omit blocks,
inline embeds or toolbars, and stateful Plugin instances could accidentally be
shared across documents. Unique validation also exposed historical Plugin name
collisions that made a complete validated stack impossible.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-plugin.md`
- `blockcraft-plugins-ref.md`
- `blockcraft-plugins-block.md`
- `blockcraft-plugins-inline.md`
- `blockcraft-plugins-toolbar.md`

#### Breaking Changes

- `OrderedBlockPlugin.name`: `"custom"` → `"ordered-block"`
- `CodeInlineEditorBinding.name`: `"custom"` →
  `"code-inline-editor-binding"`
- `TableBlockBinding.name`: `"custom"` → `"table-block-binding"`
- `BookmarkBlockExtensionPlugin.name`: `"EmbedFrameExtensionPlugin"` →
  `"bookmark-block-extension"`

Only integrations that use `plugin.name` as a lookup key need to migrate.
Plugin constructors and behavior are otherwise unchanged.

#### New APIs / Features

- `BUNDLED_EDITOR_SCHEMAS`: ordered, duplicate-free full Schema baseline.
- `BUNDLED_EDITOR_BLOCK_MATERIAL_GROUPS` and
  `projectBundledBlockMaterials()`: insertion-panel projection that omits root,
  internal child and infrastructure schemas.
- `createBundledEditorCapabilities(options)`: creates a fresh
  `SchemaManager`, embed converter list and full Plugin stack per Doc, with
  host options and additional Schema/embed extension points.
- `validateBundledEditorCapabilities(input)`: rejects duplicate block
  flavours, embed names and Plugin names before initialization.

#### Migration Recipe

```typescript
// before: copied lists can drift, and stateful instances are easy to reuse
const schemas = new SchemaManager(copiedBundledSchemas);
const plugins = copiedBundledPlugins;

// after: call once for every BlockCraftDoc
const capabilities = createBundledEditorCapabilities({
  additionalSchemas: [MyBlockSchema],
  additionalEmbeds: [["my-embed", myEmbedConverter]],
});
const doc = new BlockCraftDoc({
  // ...
  schemas: capabilities.schemas,
  embeds: [...capabilities.embeds],
  plugins: [...capabilities.plugins],
});
```

If application code keys Plugin settings by the old names, replace those keys
with the stable IDs listed under Breaking Changes.

#### Behavior Changes

- Full bundled capability creation throws immediately on duplicate Schema,
  embed or Plugin identities instead of allowing later registration ambiguity.
- Each factory call owns new Plugin and embed converter instances; sharing one
  returned capability object across documents is unsupported.

### v?.?.? - 2026-07-30 (minor) — add per-block placeholder metadata

**Severity**: minor

**What changed**: Editable block instances can now persist their own
placeholder with `meta.plh?: string`. `PlaceholderPlugin` resolves this field
before its per-flavour runtime override and Schema default, and observes active
block meta changes through one doc-level subscription. The public
`BaseBlockComponent.updateMeta()` patch type now also describes its existing
runtime behavior that `null` deletes a metadata key.

**Why**: Schema placeholder declarations and Plugin overrides apply to every
block of one flavour. Applications need two paragraph instances of the same
flavour to carry different collaborative, serializable guidance without
cloning or mutating a global Schema.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-plugins-util.md`
- `blockcraft-data.md`
- `MIGRATIONS.md`

### New APIs / Features

- `IBaseMetadata.plh?: string`
- `BaseBlockComponent.updateMeta()` accepts `null` as a typed deletion command
  for metadata keys, matching its existing runtime behavior.

### Migration Recipe

No existing document or integration requires migration. Set an instance
placeholder before insertion or on a mounted block:

```typescript
const snapshot = ParagraphBlockSchema.createSnapshot();
snapshot.meta.plh = "请输入摘要";

block.updateMeta({ plh: "请输入摘要" });
block.updateMeta({ plh: "" }); // disable only this block
block.updateMeta({ plh: null }); // delete and restore flavour/schema fallback
```

### Behavior Changes

- Resolution order is `block.meta.plh` → Plugin flavour override → Schema
  `metadata.placeholder`.
- Empty-string `plh` explicitly disables placeholder for that block.
- Missing `plh` preserves the previous behavior; malformed non-string values
  are ignored and fall through without modifying the document.
- Active-block local, remote and Undo/Redo `plh` changes refresh immediately.
  Other blocks and other meta keys do not trigger placeholder DOM writes.
- Plugin subscription count remains constant with document size.

### v?.?.? - 2026-07-30 (minor) — add one-step absolute object stacking

**Severity**: minor

**What changed**: `BlockPlacementManager` now exposes one-step
foreground/background movement for absolute root objects. Child order inside
the root `placement-layout` defines order within the `under` and `over` tiers,
with ordinary flow content acting as a virtual boundary. The built-in image and
shape toolbars expose the same movement using the
`bc_cengji-shangyi` / `bc_cengji-xiayi` iconfont glyphs.

**Why**: Choosing only **衬于文字下方** or **浮于文字上方** could not resolve
overlap between multiple absolute objects. Authors need predictable adjacent
movement without editing numeric z-index values or coupling ordering to DOM
paint accidents.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-plugins-toolbar.md`
- `MIGRATIONS.md`

### New APIs / Features

- `BlockPlacementManager.canMoveForward(blockOrId)`
- `BlockPlacementManager.canMoveBackward(blockOrId)`
- `BlockPlacementManager.moveForward(blockOrId)`
- `BlockPlacementManager.moveBackward(blockOrId)`

### Migration Recipe

Existing snapshots require no data migration. Custom absolute-object toolbars
can delegate to the document manager:

```typescript
if (doc.placement.canMoveForward(block)) {
  doc.placement.moveForward(block);
}

if (doc.placement.canMoveBackward(block)) {
  doc.placement.moveBackward(block);
}
```

### Behavior Changes

- Later `placement-layout.children` siblings paint above earlier siblings within
  the same semantic tier.
- Moving the highest `under` object forward makes it the lowest `over` object;
  moving the lowest `over` object backward makes it the highest `under` object.
  The layer and child order change in one Yjs transaction.
- Moving forward at the highest `over` object or backward at the lowest `under`
  object returns `false`; built-in toolbar controls render disabled there.

### v?.?.? - 2026-07-30 (minor) — add root-relative object sizing

**Severity**: minor

**What changed**: Block Schemas can now opt into root-relative object sizing.
The built-in image and video blocks persist top-level `wr` (root content width
percentage) and `ar` (width/height), share one Pointer Events width resizer,
and resolve dimensions through the document-owned
`BlockObjectSizingManager`. Root virtualization, sparse pagination, Snapshot
Viewer and HTML adapters consume the same model. Existing pixel
`width/height` snapshots remain supported and migrate only after the user
completes a resize.

**Why**: Pixel sizes were tied to one editing viewport and could not provide
stable model-only height estimates for virtual rendering. A flavour-agnostic
Schema capability also lets iframe-like objects adopt the same sizing model
without duplicating media-specific logic.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-block.md`
- `blockcraft-adapter.md`
- `blockcraft-plugins-toolbar.md`
- `MIGRATIONS.md`

### New APIs / Features

- Optional `IBlockSchemaOptions.metadata.objectSizing`
- `BlockObjectSizingCapability`
- `BlockObjectSizeProps`
- `ObjectDimensionsSource`
- `NormalizedObjectSize`
- `ResolvedObjectDimensions`
- `normalizeObjectSize()`
- `resolveObjectDimensions()`
- `deriveObjectSizeFromPixels()`
- `BlockObjectSizingManager` and `doc.objectSizing`
- `ResizeContainerComponent.referenceWidth`
- `BlockResizeCommit.basisWidth`

### Migration Recipe

Existing custom pixel-sized blocks continue to work. To adopt responsive object
sizing, compose the props type, persist `wr`, declare Schema defaults and use
the document resolver:

```typescript
// before
props: {width?: number; height?: number}

// after
props: BlockObjectSizeProps & {url: string}

metadata: {
  objectSizing: {defaultWr: 100, defaultAr: 16 / 9},
}

const dimensions = doc.objectSizing.resolve(block.flavour, block.props)
```

Lossless custom HTML adapters should write/read `data-bc-wr` and
`data-bc-ar`. Standard Markdown requires no change.

### Behavior Changes

- New images and videos default to `wr: 100`; missing image/video ratios use
  Schema defaults until intrinsic metadata fills `ar`.
- Root width changes update mounted dimensions and offscreen height estimates
  without writing Yjs or adding Undo history.
- Image/video aspect ratio is locked during left/right Pointer Events resize;
  pointerup produces one props write.
- A legacy pixel object keeps its old visual size until the first completed
  resize, then writes `wr/ar` and clears `width/height` atomically.
- Snapshot Viewer and HTML export now preserve `wr/ar`; HTML import prefers the
  new data attributes before legacy pixel dimensions.

### v?.?.? - 2026-07-30 (major) — converge shape picker icons on SVG geometry

**Severity**: major

**What changed**: The fixed toolbar's 12-item shape picker now renders trusted
shape geometry through the exported `ShapeIconComponent`. The
`ShapeDefinition.icon` field and built-in picker iconfont values were removed;
each picker preview reuses the same `path` as the inserted shape. The fixed
toolbar entry keeps its existing `bc_tuxing` iconfont glyph.

**Why**: Iconfont approximations duplicated geometry metadata and caused
several distinct shapes to display the same generic glyph. A single path source
keeps built-in and future shape previews accurate without adding SVG asset
files or font glyphs.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-plugins-formatting.md`
- `blockcraft-plugins-toolbar.md`
- `MIGRATIONS.md`

### Breaking Changes

- Exported `ShapeDefinition` no longer contains `icon: string`.

### New APIs / Features

- Exported standalone `ShapeIconComponent` with required `path` input.

### Migration Recipe

Shape definition values should remove their duplicate iconfont class:

```typescript
// before
const definition: ShapeDefinition = {
  type: "rectangle",
  label: "矩形",
  icon: "bc_icon bc_juxing",
  path: "M0 0H1000V1000H0Z",
  textInsets,
};

// after
const definition: ShapeDefinition = {
  type: "rectangle",
  label: "矩形",
  path: "M0 0H1000V1000H0Z",
  textInsets,
};
```

### Behavior Changes

- The shape entry keeps its existing `bc_tuxing` iconfont glyph.
- Picker icons inherit `currentColor` and display the exact inserted geometry.
- Other BlockCraft icons continue to use iconfont.

### v?.?.? - 2026-07-30 (minor) — add drag rotation to shapes

**Severity**: minor

**What changed**: The built-in shape block now supports Word-like
drag rotation from a top-center selection handle. Rotation is persisted as an
optional shape prop, normalized to finite degrees, rendered together with shape
text, preserved by HTML import/export and committed once per Pointer Events
gesture. Eight-direction resize now transforms screen pointer deltas into the
rotated shape's local axes and maps edge compensation back to page coordinates.

**Why**: Shapes need direct visual rotation without adding toolbar-only controls
or allowing browser-native drag/drop. Coordinate-aware resize is part of the
same feature because axis-aligned pointer math becomes incorrect as soon as a
shape is rotated.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-plugins-toolbar.md`
- `blockcraft-adapter.md`
- `MIGRATIONS.md`

### New APIs / Features

- Optional `ShapeBlockProps.rotation`; normalized
  `NormalizedShapeBlockProps.rotation`
- `ShapeRotateCommit`
- `normalizeShapeRotation()`
- `calculateShapeRotation()`
- `rotateShapeVector()`
- `ShapeResizerComponent.rotation` input and `rotateCommit` output

### Migration Recipe

Existing shape snapshots and typed prop overrides require no change because
`rotation` is optional and missing values normalize to `0`. Custom exporters
that aim for lossless BlockCraft HTML should preserve the new attribute:

```html
<figure data-bc-block="shape" data-shape-rotation="37.5"></figure>
```

### Behavior Changes

- Selecting an unlocked shape shows a rotation handle above its resize outline.
  Dragging rotates freely; holding Shift snaps to the nearest 15°.
- Rotation preview is animation-frame-coalesced outside Angular. Pointerup
  performs one `updateProps()` write; pointer cancel, Escape, window blur and
  destruction restore the pre-gesture transform without a write.
- Rotated resize handles follow shape-local axes. Absolute west/north resize
  compensation is rotated back into the placement container coordinate system.
- The shape toolbar keeps additional top clearance so it does not cover the
  rotation handle, and pointerdown on the handle never starts object movement.
- HTML round-trips rotation through `data-shape-rotation`; malformed external
  values normalize safely.

### v?.?.? - 2026-07-30 (minor) — add the root placement layout

**Severity**: minor

**What changed**: Standard absolute image and shape blocks now live below one
hidden `placement-layout` at the end of `root.children` instead of remaining
ordinary root-flow siblings. The bundled editor registers the new
`PlacementLayoutBlockSchema`; `BlockPlacementManager` lazily creates, merges,
normalizes and removes the layout. Absolute descendants are excluded from
BlockController and ordinary sibling navigation, while an explicit
full-document root selection still copies/deletes the complete layout subtree.
Object position adjustment is Pointer Events-only and commits one placement
update on `pointerup`; it does not use native HTML5 drag/drop.

**Why**: A CSS-absolute block that remained a normal flow sibling had
contradictory model and visual positions. BlockController, range operations and
virtualization could still treat it as if it occupied its old source location.
A root infrastructure surface gives placement one canonical structural
boundary and keeps future positionable shapes on the same editor capability.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-block.md`
- `blockcraft-selection.md`
- `blockcraft-input.md`
- `blockcraft-plugins-block.md`
- `blockcraft-plugins-toolbar.md`
- `blockcraft-adapter.md`
- `MIGRATIONS.md`

### New APIs / Features

- `PlacementLayoutBlockSchema`, `PlacementLayoutBlockComponent`
- `BLOCK_PLACEMENT_LAYOUT_FLAVOUR`
- `BlockPlacementManager.isPlacementLayout()`
- `BlockPlacementManager.isInAbsoluteLayout()`
- `BlockPlacementManager.getRootFlowChildIds()`
- `BlockPlacementManager.getAbsoluteBlockIds()`
- `BlockPlacementManager.insertAbsoluteSnapshot()`
- `BlockPlacementManager.allowsGapCursor()`
- `BlockPlacementManager.isAbsoluteObjectSelection()`
- Snapshot Viewer structural rendering for `placement-layout`
- The layout accepts future custom positionable flavours; normalization keeps
  only children whose own Schema supports absolute placement.

### Migration Recipe

Custom schema assemblies that enable standard absolute placement must register
the infrastructure schema:

```typescript
// before
const schemas = new SchemaManager([
  ImageBlockSchema,
  ShapeBlockSchema,
  ShapeTextBlockSchema,
]);

// after
const schemas = new SchemaManager([
  PlacementLayoutBlockSchema,
  ImageBlockSchema,
  ShapeBlockSchema,
  ShapeTextBlockSchema,
]);
```

Do not add native drag handlers to custom object toolbars:

```typescript
// before
host.addEventListener("dragstart", startPositionDrag);

// after
host.addEventListener("pointerdown", (event) => {
  doc.placement.startDrag(event, block);
});
```

### Behavior Changes

- The standard absolute transition is root-only. Nested container objects
  return `false` for absolute layout until a future scoped layout phase.
- Legacy root-level absolute objects and duplicate/invalid placement layouts
  are normalized through a no-undo Yjs repair path.
- Returning to top-bottom or inline placement inserts near the object's current
  visual position; it does not persist or restore the old logical index.
- Ordinary range navigation/copy/delete stops before the placement layout.
  Full-root copy/cut/delete includes its absolute descendants.
- BlockController never responds to the placement layout or its descendants;
  image/shape-specific toolbars own those interactions.
- The fixed toolbar creates shapes directly in the placement layout with the
  default `over` tier. If this is the first object, the layout and shape are
  inserted as one nested snapshot; no temporary root-flow state is rendered.
- The placement layout and absolute objects expose no gap cursor. Stale gap
  snapshots degrade to whole-block selection, and relative gaps are restored
  when an object returns to flow.
- Whole absolute-object selection prevents printable input, IME, Enter, Tab and
  paste while preserving Delete/Backspace and object toolbar operations.
  Nested editable children such as `shape-text` still use normal text input.
- Shape text is visually integrated with its shape and has no independent
  border, outline, shadow, background or block margin.
- HTML flattens the infrastructure wrapper but preserves image/shape placement
  attributes so document initialization can reconstruct the root layout.

### v?.?.? - 2026-07-29 (patch) — simplify shape editing UI and create text lazily

**Severity**: patch

**What changed**: Empty `ShapeBlockSchema` snapshots no longer contain a
placeholder `shape-text` child. The child is created and focused only when the
user double-clicks the shape, or when non-empty text is explicitly passed to
`createSnapshot()`. The default shape toolbar no longer shows shape type, text
color or text alignment controls, and its remaining outline-width dropdown now
uses BlockCraft's shared floating-toolbar style instead of a native `select`.
Empty shape HTML also omits `data-bc-shape-text`.

**Why**: Empty editable children appeared as unexplained paragraphs in the
document model, while native selects and duplicated controls made the compact
object toolbar inconsistent with other BlockCraft toolbars.

**Affected ai-skills files**:

- `blockcraft-block.md`
- `blockcraft-plugins-toolbar.md`
- `blockcraft-adapter.md`
- `MIGRATIONS.md`

### Behavior Changes

- `ShapeBlockSchema.createSnapshot()` and calls with empty text now return a
  childless shape. Callers that pass non-empty text keep the previous one-child
  result.
- `ShapeToolbarAction` and the underlying text-style props remain available for
  compatibility; only the bundled toolbar surface is reduced.
- HTML import/export preserves both childless shapes and shapes containing text.

### v?.?.? - 2026-07-29 (minor) — add Word-like shape blocks

**Severity**: minor

**What changed**: BlockCraft now exports a `shape` container block, its
collaborative `shape-text` editable child, 12 normalized SVG shape definitions,
eight-direction resize behavior, and `ShapeToolbarPlugin`. The toolbar controls
shape geometry/style/text alignment and uses the shared object-layout states
**上下型 / 衬于文字下方 / 浮于文字上方**; no inline-shape representation is
introduced. The bundled fixed toolbar adds a visible **插入形状** picker backed
by the same 12 definitions. HTML preserves the full shape model and Markdown
degrades to readable text.

**Why**: Documents need Word-like diagram objects that share the editor's
selection, collaboration, undo/redo, object placement and iconfont conventions
instead of a one-off host implementation.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-plugin.md`
- `blockcraft-plugins-formatting.md`
- `blockcraft-plugins-ref.md`
- `blockcraft-plugins-toolbar.md`
- `blockcraft-adapter.md`
- `MIGRATIONS.md`

### New APIs / Features

- `ShapeBlockSchema`, `ShapeTextBlockSchema`
- `ShapeBlockComponent`, `ShapeTextBlockComponent`
- `ShapeToolbarPlugin`, `ShapeToolbarComponent`, `ShapeToolbarAction`
- `ShapeBlockProps`, `ShapeKind`, `ShapeStrokeStyle`, `ShapeTextAlign`,
  `ShapeVerticalAlign`
- `SHAPE_KINDS`, `SHAPE_DEFINITIONS`, `DEFAULT_SHAPE_PROPS`,
  `getShapeDefinition()`, `isShapeKind()`, `normalizeShapeProps()`
- `ShapeResizerComponent`, `ShapeResizeHandle`, `ShapeResizeCommit`,
  `calculateShapeResize()`

### Migration Recipe

Custom editor assemblies can opt in additively:

```typescript
const schemas = new SchemaManager([
  // existing schemas...
  ShapeBlockSchema,
  ShapeTextBlockSchema,
]);

const plugins = [
  // existing plugins...
  new ShapeToolbarPlugin(),
];
```

### Behavior Changes

- The bundled editor registers both shape schemas and the toolbar plugin, so the
  slash/block insertion menu now includes **形状**. Its fixed toolbar also
  shows a `bc_tuxing` **插入形状** button whose 12-item picker inserts the
  chosen type near the saved selection and selects the new shape.
- Shape HTML round-trips geometry, style, text and placement. Shape Markdown
  exports only its readable text.
- No existing block or plugin behavior is removed or renamed.

### v?.?.? - 2026-07-29 (patch) — stabilize connected overlay positioning

**Severity**: patch

**What changed**: `DocOverlayService.createConnectedOverlay()` now defaults
`flexibleDimensions` to `false`. Callers can still opt into CDK flexible sizing
by passing `flexibleDimensions: true`.

**Why**: CDK's flexible-position bounding box can left-align a fixed-width pane
after a scroll-driven position update, causing a centered toolbar to jump
toward the viewport edge. Exact dimensions keep fixed toolbars anchored
consistently.

**Affected ai-skills files**:

- `blockcraft-toolbar.md`
- `MIGRATIONS.md`

### Migration Recipe

Only overlays that relied on the previous implicit flexible sizing need a
change:

```typescript
doc.overlayService.createConnectedOverlay(
  {
    target,
    component: LongPickerComponent,
    flexibleDimensions: true,
  },
  close$,
);
```

### Behavior Changes

- Connected overlays now use CDK exact dimensions unless
  `flexibleDimensions: true` is supplied explicitly.

### v?.?.? - 2026-07-29 (minor) — add schema-gated block placement and layers

**Severity**: minor

**What changed**: BlockCraft now provides a document-level relative/absolute
placement capability. Schemas opt in through `metadata.placement`; placement
state lives in normal block props and the new `doc.placement` manager owns mode
switching, the standard under/over stacking tiers and pointer drag. Its
user-facing object-layout facade standardizes **嵌入型 / 上下型 /
衬于文字下方 / 浮于文字上方**, while relative/absolute remain implementation
details. Hosts
with an existing layout domain can adapt mode transitions synchronously through
`DocConfig.placement.transitionMode`. The built-in image Schema, image toolbar
and BlockController use this capability, including edge recovery for blocks
placed below normal content. Returning an absolute block to relative flow, or
converting an absolute block image to an inline image, now resolves the nearest
ordinary sibling from the block's current visual center and performs the
move plus clear/replace atomically. BlockController SVG metadata now renders
symbol IDs directly instead of depending on `MatIconRegistry`.

**Why**: free positioning previously lived in a template-decoration feature,
so ordinary images could only be reordered in document flow. SVG icons also
appeared blank when a route had not registered icon names with Angular
Material, even though the iconfont symbol sprite was present.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-block.md`
- `blockcraft-selection.md`
- `blockcraft-plugins-block.md`
- `blockcraft-plugins-toolbar.md`
- `MIGRATIONS.md`

### New APIs / Features

- `BlockPlacementMode`, `BlockPlacementLayer`, `BlockPositionState` and
  `ResolvedBlockPosition`.
- `IBlockProps.placement?: BlockPositionState`.
- `IBlockSchemaOptions.metadata.placement?: {modes: readonly BlockPlacementMode[]}`.
- `BlockCraftDoc.placement: BlockPlacementManager`.
- `DocConfig.placement?: BlockPlacementConfig`, with the synchronous
  `BlockPlacementTransitionContext` adapter.
- `BlockPlacementManager.getState()`, `supports()`, `setMode()`,
  `resolveFlowAnchor()`, `reanchorToFlow()`, `setLayer()`, `updateAbsolute()`,
  `startDrag()`, `cancelDrag()` and its drag state stream.
- `BlockObjectLayout`, `BlockObjectBlockLayout`,
  `BLOCK_OBJECT_LAYOUT_OPTIONS`, `BlockObjectLayoutAdapter`, and
  `BlockObjectLayoutAdapterContext`.
- `BlockPlacementManager.getObjectLayout()`, `supportsObjectLayout()`,
  `setObjectLayout()` and `registerObjectLayoutAdapter()`.
- `BlockPlacementFlowAnchor`, a stable-id `{parentId, anchorBlockId, side}`
  descriptor for composing flow reanchoring into another Yjs transaction.
- `resolveBlockPlacement()`, `resolvePlacementBox()` and
  `measureBlockPlacement()` helpers, plus `measureObjectPlacement()` for
  measuring an inline representation against its future block container.
- Block menu item/action types accept the optional `svgIcon` symbol ID.
- `ImageBlockSchema` supports relative and absolute placement by default.

### Migration Recipe

No migration is required for flow-only blocks. To opt a custom visual block in:

```typescript
interface MyProps {
  placement?: BlockPositionState;
}

const MySchema = {
  // ...
  metadata: {
    version: 1,
    label: "My block",
    placement: { modes: ["relative", "absolute"] },
  },
};

doc.placement.setObjectLayout(block, "under");
doc.placement.setObjectLayout(block, "top-bottom");
```

When migrating an older custom free-positioning shape, translate it once at the
snapshot boundary:

```typescript
// before
props: {x: 20, y: 80}

// after
props: {placement: {mode: 'absolute', x: 20, y: 80}}
```

To expose **嵌入型** for a custom shape, register its representation adapter
during plugin initialization and release it during destruction:

```typescript
const release = doc.placement.registerObjectLayoutAdapter("my-shape", {
  toInline: ({ doc, block }) => {
    // replace the block with your inline embed in one transaction
    return true;
  },
});
```

### Behavior Changes

- Built-in placement menus no longer expose “相对定位 / 绝对定位” or a
  separate layer menu. Under/over automatically enter absolute placement;
  top-bottom automatically returns to relative flow.
- Image block and inline-image toolbars use the same four labels and iconfont
  glyphs. Inline → under/over preserves the inline image's current visual
  coordinates when creating the absolute block.

If an application already moves blocks between host-owned flow and free-layout
containers, adapt the core command once instead of duplicating UI behavior:

```typescript
new BlockCraftDoc({
  // ...
  placement: {
    transitionMode: ({ block, to }) => {
      if (!isHostLayoutBlock(block)) return false;
      moveInHostLayout(block, to);
      return true;
    },
  },
});
```

### Behavior Changes

- The base block host renders absolute positioning only for Schemas that opt in;
  stale placement props on other Schemas remain relative.
- Switching to absolute measures the block's current visual position. Switching
  back resolves the nearest mounted ordinary sibling from the absolute block's
  visual center, moves before/after that sibling's midpoint and removes
  placement in one transaction. With no valid anchor it keeps the old logical
  position and only clears placement.
- The image toolbar's block-image → inline-image conversion consumes the same
  visual anchor and groups reordering plus replacement into one transaction.
- Pointer movement uses transform-only preview and commits one undoable props
  update on release. Readonly blocks and concurrent block reorder drags reject
  the interaction.
- Materialized absolute blocks hold a virtualization view lease until returned
  to relative flow.
- Absolute placement layers resolve to `under` or `over`; the base
  renderer uses `under: 0`, ordinary flow children `1`, and `over: 2` inside an
  isolated placement container. Existing state without `layer` remains `over`;
  legacy unreleased `normal` and `top` values are read as `over` and normalized
  on the next layer or coordinate write.
- Under-content blocks can be selected from a narrow visible edge band; readonly
  blocks remain selectable while their mutations stay rejected.
- `setMode()` offers the optional host adapter even when the requested core mode
  equals the current one, allowing multiple host domain states to refine
  relative flow.
- BlockController trigger/menu SVG icons resolve document symbol IDs directly.

### v?.?.? - 2026-07-28 (minor) — add experimental sparse live pagination

**Severity**: minor

**What changed**: `PaginationPluginOptions` adds the opt-in
`experimentalSparseView` flag, and the bundled reference
`<block-craft-editor>` adds the initialization-only `paginationSparseView`
input. When both sparse pagination and root virtualization are enabled, an
internal paginated Projection drives root viewport/spacer geometry without a
full-document view lease. Pagination gap, table-break and height-lock effects
now cache complete layout state while reading and mutating only mounted root
views.

**Why**: exact live pagination previously required mounting every root Block,
which removed the memory and mount-time benefit of root virtualization. Phase C
introduces a guarded sparse path so large-document behavior can be exercised
before it becomes the default in a later phase.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-perf.md`
- `blockcraft-plugins-util.md`
- `MIGRATIONS.md`

### New APIs / Features

- `PaginationPluginOptions.experimentalSparseView?: boolean` defaults to
  `false`. With root virtualization enabled, `true` activates the Phase C
  sparse Projection path.
- The bundled reference editor accepts
  `<block-craft-editor [paginationSparseView]="true">`. Like
  `virtualizationEnabled`, it is read during component construction.
- The sparse path keeps mounted root count proportional to viewport,
  overscan and existing pins. Offscreen roots use model-derived estimates;
  mounted roots upgrade to live measurements.

### Migration Recipe

No migration is required. Existing applications retain the exact
full-document-lease behavior because the new option defaults to `false`.
Opt in explicitly for large-document validation:

```typescript
const pagination = new PaginationPlugin({
  enabled: true,
  experimentalSparseView: true,
});

const doc = new BlockCraftDoc({
  // ...
  virtualization: { enabled: true },
  plugins: [pagination],
});
```

For the bundled reference editor:

```html
<block-craft-editor
  [virtualizationEnabled]="true"
  [paginationSparseView]="true"
/>
```

### Behavior Changes

- Default behavior is unchanged: live pagination still holds the exact
  full-document view lease while enabled.
- In experimental sparse mode, the paginated Projection owns viewport/spacer
  coordinates; continuous height observation is paused so page gaps cannot
  pollute the continuous `HeightMap`.
- Offscreen text/props/structure updates invalidate model geometry and schedule
  one frame-coalesced `O(N)` scan of cached numbers. DOM reads remain bounded
  to mounted roots.
- Unmounted page gaps, table breaks and height locks are replayed when their
  root view remounts and are cleared idempotently on disable/destroy.
- A non-exact sparse layout is not reused for print/PDF; export falls back to
  the complete readonly reflow. The Phase E background `ensureExact()` queue is
  not part of this release.
- Repeated invalid Projection order/length disables sparse pagination and
  restores continuous virtualization; it does not force a full-document mount.

### v?.?.? - 2026-07-28 (minor) — expose model layout invalidation facts

**Severity**: minor

**What changed**: `BlockModelGraph` now exposes the additive
`contentChange$` stream with `IBlockModelContentChange` and
`BlockModelContentChangeKind`. Structure events add optional
`affectedRootIds` for direct-root layout invalidation. Phase B also introduces
a package-internal stable-ID pagination GeometryIndex, LayoutCoordinator,
paginated Projection and bounded shadow comparator; these internals compare
against the legacy live pagination result and are not exported.

**Why**: pagination and future sparse layout work need model-level content and
root-impact facts that remain valid for unmounted blocks. The internal shadow
path can now validate model-derived pagination geometry before it is allowed to
control mounting or DOM presentation.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-data.md`
- `blockcraft-perf.md`
- `MIGRATIONS.md`

### New APIs / Features

- `BlockModelGraph.contentChange$` emits transaction-coalesced reachable block
  IDs, `"text"` / `"props"` kinds and Yjs `origin`, `local` and `isUndoRedo`
  context.
- Exported `IBlockModelContentChange` and
  `BlockModelContentChangeKind = "text" | "props"` describe that stream.
- `IBlockModelStructureChange.affectedRootIds?: readonly string[]` reports the
  direct-root render units affected by structural layout changes. Current
  runtimes always populate the optional field; pure direct-root reorder emits
  an empty array.

### Migration Recipe

No migration is required for existing text-only consumers. `textChange$`
retains its original filtering and transaction context:

```typescript
// Existing code remains valid.
doc.model.textChange$.subscribe(({ blockIds, local, origin, isUndoRedo }) => {
  updateTextIndex(blockIds);
});

// Opt in only when text, inline attributes or props should invalidate work.
doc.model.contentChange$.subscribe(({ blockIds, kinds }) => {
  invalidateModelDerivedState(blockIds, kinds);
});

// The new structure field is optional for source-compatible mocks/consumers.
doc.model.structureChange$.subscribe((change) => {
  invalidateRootLayout(change.affectedRootIds ?? []);
});
```

### Behavior Changes

- `contentChange$` includes reachable text mutations, inline attribute changes,
  nested props changes, `children`/`props` replacement and whole reachable
  block replacement. It ignores `meta`-only changes and unreachable blocks.
- Every runtime structure event now carries `affectedRootIds`, while the public
  field remains optional.
- Phase B pagination remains diagnostic-only: legacy DOM appliers and the
  full-document view lease are still authoritative. Text-only changes mark
  geometry dirty and rely on `ResizeObserver`; props, structure, theme, font
  and content-width changes schedule coalesced animation-frame recomputation.
  Each actual recomputation temporarily performs legacy and shadow pagination,
  both linear in document size.

### v?.?.? - 2026-07-28 (patch) — prepare internal vertical layout projection seams

**Severity**: patch

**What changed**: Phase A added the package-internal
`VerticalLayoutProjection` query contract, its continuous-layout
`ContinuousLayoutProjection` adapter, and parallel projected viewport and
scroll-anchor helpers. `RootVirtualizationManager` now routes viewport,
scroll-anchor, spacer and stable-navigation layout reads through its internal
active Projection. `HeightMap` remains the mutable continuous-layout index, and
all existing exported entry points retain their current signatures.

**Why**: later pagination/virtualization integration needs read-only projected
geometry without making the still-evolving Projection lifecycle a public
extension contract. This patch is internal architecture preparation only and
has no external API or runtime behavior impact.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-perf.md`
- `MIGRATIONS.md`

### Migration Recipe

No migration is required. Existing `HeightMap`, viewport, scroll-anchor,
virtualization and pagination calls continue to work unchanged. The new
Projection types and projected helpers are not exported from the
virtualization public barrel.

### Behavior Changes

None externally. The active Projection is fixed to
`ContinuousLayoutProjection`, which reads the same `HeightMap`; continuous
layout coordinates and runtime behavior remain equivalent. Custom Projection
registration, `change$`-driven switching and continuous/paginated Projection
transitions are not implemented. Live `PaginationPlugin` still acquires a
full-document view lease while enabled, so the pagination/virtualization
conflict is not resolved in Phase A.

### v?.?.? - 2026-07-28 (minor) — stabilize collaboration cursor colors

**Severity**: minor

**What changed**: `BlockCraftAwareness.setLocalUser()` now accepts an optional
`color` on the user object. A valid concrete CSS color is used for that user's
remote cursor; otherwise the stable user ID maps to a curated collaboration
palette. Labels and collapsed carets use the solid color, while non-collapsed
ranges use the same color at 18% opacity.

**Why**: the previous `getRandomDarkColor(.4)` fallback could create muddy,
nearly black, or visually adjacent colors. It also assigned the same user a
different color on different clients and reconnects, while using a translucent
color for the name label reduced text contrast.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-theme.md`
- `MIGRATIONS.md`

### New APIs / Features

- The exported `CollaborationUser` shape is
  `{id: string, name: string, color?: string}`.
- `setLocalUser({id, name, color})` publishes an optional host-selected
  concrete CSS color through Awareness.

### Migration Recipe

Existing integrations remain valid:

```typescript
cursorAwareness.setLocalUser({
  id: currentUser.id,
  name: currentUser.name,
});
```

To preserve a product/account color:

```typescript
cursorAwareness.setLocalUser({
  id: currentUser.id,
  name: currentUser.name,
  color: currentUser.profileColor,
});
```

### Behavior Changes

- Missing or invalid explicit colors now fall back to a deterministic palette
  entry derived from `user.id`; `Math.random()` is no longer used.
- The same user ID keeps the same fallback color across clients and reconnects.
- Cursor name labels use white text on an opaque solid background.
- Non-collapsed remote selections use an 18%-opacity version of the same color.
- Color parsing and hashing run only when a remote user is created or its
  identity/color changes, not on selection, text, scroll, resize, or virtual
  view refresh paths.

### v?.?.? - 2026-07-28 (major) — make persistent block locks owner-aware

**Severity**: major

**What changed**: the persistent block-level readonly bit was replaced by an
owner user ID. `meta.lock?: string` now represents both explicit lock presence
and ownership. `DocConfig.currentUserId` owns new locks, and only the same user
or a synchronous host `canUnlockBlock` grant can remove them.

**Why**: `meta.readonly?: boolean` could prevent content writes but could not
distinguish the user who created a lock from any other collaborator, so every
compatible client could expose an unrestricted unlock action.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-block.md`
- `blockcraft-data.md`
- `blockcraft-plugins-block.md`
- `MIGRATIONS.md`

### Breaking Changes

- `IBaseMetadata.readonly?: boolean` was removed and replaced by
  `IBaseMetadata.lock?: string`.
- Legacy `meta.readonly` values are not read or migrated; old locked blocks load
  as unlocked until the host performs its own data migration.
- `BlockReadonlyResolution` now includes required
  `lockUserId: string | null`.
- `setBlockReadonly(block, true)` now throws `BlockLockError` when the document
  has no valid `DocConfig.currentUserId`.
- `setBlockReadonly(block, false)` now throws `BlockLockError` unless the
  current user owns the explicit lock or the host grants additional permission.

### Deprecations

- `stripReadonlyMetaDeep()` remains as an alias with no removal date. New code
  should use `stripBlockLockMetaDeep()`.

### New APIs / Features

- `DocConfig.currentUserId?: string` supplies the stable identity captured by
  the document's block-lock manager.
- `DocConfig.canUnlockBlock?: (context: BlockUnlockContext) => boolean`
  synchronously grants additional unlock permission, typically for admins.
- `BlockCraftDoc.canUnlockBlock(blockOrId)` exposes the current unlock decision.
- `BlockReadonlyResolution.lockUserId` exposes the effective explicit owner's
  ID for self or ancestor locks.
- `BlockReadonlyManager.currentUserId`,
  `getExplicitLockUserId()`, `canLock()` and `canUnlock()` expose owner-aware
  permission state.
- `BlockLockError`, `BlockLockErrorReason` and `BlockUnlockContext` are exported
  for typed host integration.

### Migration Recipe

Before:

```typescript
const doc = new BlockCraftDoc({
  // ...
});

// persisted metadata
block.meta.readonly = true;

doc.setBlockReadonly(block.id, true);
doc.setBlockReadonly(block.id, false); // any compatible client could unlock
```

After:

```typescript
const doc = new BlockCraftDoc({
  // ...
  currentUserId: currentUser.id,
  canUnlockBlock: ({ currentUserId }) =>
    currentUserId !== null && permissions.isDocumentAdmin(currentUserId),
});

// persisted metadata after locking
block.meta.lock === currentUser.id;

doc.setBlockReadonly(block.id, true);
if (doc.canUnlockBlock(block.id)) {
  doc.setBlockReadonly(block.id, false);
}
```

BlockCraft intentionally performs no automatic legacy migration. If existing
`meta.readonly === true` data must stay protected, migrate it before document
initialization by assigning an application-defined owner ID to `meta.lock`.

### Behavior Changes

- Missing identity disables lock/unlock controls but does not make unlocked
  content readonly.
- Another user's explicit lock cannot be overwritten by calling
  `setBlockReadonly(block, true)`.
- Owners always retain unlock permission; `canUnlockBlock` only adds permission
  and cannot deny the owner.
- The BlockController switch distinguishes owner, other-user, inherited and
  missing-identity states and rechecks authorization when clicked.
- Full document snapshots retain `meta.lock`; clipboard serialization removes
  it so pasted copies are editable.
- Owner-aware checks remain a trusted-client policy. Raw Yjs updates still need
  server/persistence authorization when they cross a security boundary.

### v?.?.? - 2026-07-28 (minor) — add mode-independent stable block navigation

**Severity**: minor

**What changed**: `BlockCraftDoc.navigateToBlock(blockId)` now reveals a
reachable stable block ID in both full and virtual rendering. It waits for
document initialization, uses latest-request-wins cancellation, and resolves a
boolean without changing model Selection, native DOM Selection, or focus. The
bundled editor's copied block links now preserve the current document URL and
can reveal an initially unmounted target after reload or same-document history
navigation.

**Why**: Hosts need one navigation contract for copied links, search, comments,
outline entries, and history restoration. Calling the virtualization subsystem
directly leaked rendering mode and could race document initialization.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`

### New APIs / Features

- `BlockCraftDoc.navigateToBlock(blockId: string): Promise<boolean>` reveals a
  stable target in either rendering mode. `true` means the latest request
  reached a mounted target; missing/stale/destroyed/superseded requests resolve
  `false`.

### Migration Recipe

```typescript
// before: virtual-mode-only host integration
const revealed = await doc.virtualization.scrollToBlock(blockId);

// after: works before init and in either rendering mode
const revealed = await doc.navigateToBlock(blockId);
```

### Behavior Changes

- `RootVirtualizationManager.scrollToBlock(blockId)` now keeps a pre-init
  request pending until the manager is initialized. A newer request or disposal
  settles that pending request with `false`.
- Copied links from the bundled editor replace only the copied URL's `blockId`
  query parameter instead of using a hard-coded document origin.
- Activating a same-document block link navigates directly without writing the
  current URL or browser history.
- An initial URL `blockId` queues navigation but does not initialize the bundled
  Playground editor; the target is revealed after explicit initialization.

### v?.?.? - 2026-07-22 (minor) — add opt-in model-first root virtualization

**Severity**: minor

**What changed**: `DocConfig.virtualization` can now enable root-child view
windowing. Yjs and `BlockModelGraph` stay complete while `DocVM` creates and
mounts only viewport, overscan and selection-leased root subtrees. Spacer DOM,
measured height correction and ID-based scroll anchoring preserve document
geometry.

**Why**: Selection and input no longer require every block component to exist,
so large documents can reduce Angular/DOM cost without introducing a second
data or selection model.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-block.md`
- `blockcraft-data.md`
- `blockcraft-perf.md`
- `blockcraft-plugins-block.md`
- `blockcraft-plugins-util.md`
- `blockcraft-selection.md`
- `blockcraft-toolbar.md`

### New APIs / Features

- `DocConfig.virtualization?: VirtualizationConfig` with `enabled`, `overscan`,
  `segmentMergeGap`, bounded `retainedViewLimit`, and per-flavour
  `estimatedHeights`, plus optional `resolveViewRetention(context)` overrides.
- Exported virtualization kernel types/utilities and
  `RootVirtualizationManager`.
- `BlockCraftDoc.virtualization` exposes the document-owned coordinator.
- The bundled `EditorComponent.virtualizationEnabled` input selects whether its
  internally constructed document enables virtualization. It defaults to
  `true` and is applied once during component initialization.
- `DocVM` supports root-only creation, retained subtree ensure/mount and sparse
  root structural reconciliation.
- `RootVirtualizationManager.ensureViewMounted(blockIds)` synchronously
  materializes transient view capabilities without creating a persistent pin.
- `RootVirtualizationManager.scrollToBlock(blockId)` resolves a stable nested or
  root block ID, transiently mounts/pins its containing root unit, and returns a
  promise that settles after bounded real-DOM center correction.
- `RootVirtualizationManager.acquireBlockViewLease(blockIds)` synchronously
  mounts and pins only the containing root units, follows stable IDs across
  structure changes, and returns an idempotent release function.
- `RootVirtualizationManager.viewChange$` emits deduplicated mounted root-ID
  windows for view-bound plugin projection lifecycle.
- `RootVirtualizationManager.acquireFullDocumentViewLease()` synchronously
  mounts all root units for exact whole-document DOM capabilities and returns
  an idempotent release function.
- `BlockModelGraph.getTextDeltas(blockId)` and `textChange$` expose rich text
  reads and changed block IDs without requiring mounted components.
- `BlockModelGraph.synchronizeParentBeforeView(parentId)` is exported for
  framework composition but marked `@internal`. It is the sparse-root write
  pipeline's model-before-view barrier; extensions must continue to treat
  `doc.model` as read-only.
- `DocCRUD.replaceText(blockId, ...)` and `applyTextDelta(blockId, ...)` provide
  readonly-guarded Yjs writes for reachable unmounted editable blocks.
- `DocCRUD.formatText(blockId, index, length, attrs)` provides the corresponding
  readonly-guarded rich-text formatting write without a ComponentRef.
- `DocCRUD.updateBlockProps(blockId, patch)` provides the corresponding
  readonly-guarded props write for reachable blocks without requiring a
  ComponentRef. A `null` patch value deletes the key.
- `DocCRUD.insertBlockSnapshots(parentId, index, snapshots)` inserts into a
  reachable parent without requiring its ComponentRef and returns stable block
  IDs without resolving inserted components for the caller. Existing parent
  views still follow normal Yjs synchronization; `insertBlocks()` keeps its
  synchronous component-returning contract.
- `DocCRUD.replaceBlockSnapshots(blockId, snapshots)` replaces a reachable
  non-root block and returns stable IDs without resolving replacement views.
  `replaceWithSnapshots()` keeps its component-returning compatibility API.
- `FindReplaceMatch.blockId` exposes stable model identity; its existing
  `block` property remains available as a lazy view-materializing accessor.
- `IBlockSchemaOptions.metadata.plainTextOnly?: boolean` declares an editable
  flavour's model-level formatting capability. `BlockCraftDoc.isPlainTextBlock()`
  resolves that capability without mounting the block; built-in `code` and
  `mermaid-textarea` opt in.
- `IBlockSchemaOptions.metadata.viewRetention?: 'virtual' | 'keep-alive'`
  declares whether a materialized stateful block may leave the live document.
  `BlockViewRetention`, `BlockViewRetentionContext`, and
  `BlockViewRetentionResolver` are exported for custom schemas and host config.
- `RootVirtualizationManager.bindBlockViewRetention(context)` binds the resolved
  schema/host policy to one component lifetime. `BaseBlockComponent` invokes it
  automatically; custom blocks normally only declare schema metadata.

### Migration Recipe

No migration is required because virtualization defaults to disabled. Opt in at
document construction:

```typescript
new BlockCraftDoc({
  // ...
  virtualization: {
    enabled: true,
    overscan: 6,
    retainedViewLimit: 12,
    estimatedHeights: { paragraph: 32, table: 240 },
  },
});
```

The bundled reference editor can opt out before initialization:

```html
<block-craft-editor [virtualizationEnabled]="false" />
```

Changing this input after `BlockCraftDoc` initialization is unsupported;
destroy and recreate the component instead.

Model-only integrations should use `doc.model`; `doc.vm` and
`getBlockById()` continue to represent component availability.

Custom editable flavours that set `component.plainTextOnly = true` should mirror
that intrinsic capability in schema metadata so offscreen formatting commands
can make the same decision:

```typescript
metadata: {
  // ...
  plainTextOnly: true,
}
```

Custom iframe/media blocks that own browser-side state can opt in without
writing lifecycle code:

```typescript
metadata: {
  // ...
  viewRetention: 'keep-alive',
}
```

Hosts can override schema defaults globally:

```typescript
virtualization: {
  enabled: true,
  resolveViewRetention: ({flavour}) =>
    flavour === 'video' ? 'virtual' : undefined,
}
```

### Behavior Changes

- With virtualization enabled, both `initByYBlock()` and `initBySnapshot()`
  create only root initially. Snapshot input is fully materialized into Yjs and
  `BlockModelGraph` before viewport children are created.
- Healthy virtual reconciliation adds only constant-time local
  revision/length checks. Detected height/index drift receives one cold rebuild;
  a transient coordinator failure is retried for at most three consecutive
  frames. Continued failure permanently switches that document to complete
  root mounting and emits one message-service warning, favoring editability over
  sparse-view memory until the document is disposed.
- Direct root children are virtualization units. Nested subtrees are not
  independently windowed.
- Detached root component subtrees are retained in an LRU bounded by
  `retainedViewLimit` (default 12, minimum 0). Eviction permanently destroys
  the complete detached subtree; a later mount reconstructs it from current
  Yjs state. Components synchronously returned by commands remain valid for the
  current command but are not durable references across reconciliation frames.
- Built-in `audio`, `video`, `embed`, `figma-embed`, and `juejin-embed` views
  become keep-alive after first materialization. Their containing root unit
  remains mounted until block deletion or document disposal, preserving iframe
  and playback state. No initial scan/pre-mount occurs, active leases share one
  pin source, and ordinary scroll frames perform no retention-policy work.
- An active local selection pins only the direct root units containing its
  ordered start/end while scrolling. Root boundary pairs keep their `[start,
end)` model semantics while intermediate units remain virtualized; a collapsed
  root boundary pins only the adjacent caret-bearing unit, and a nested boundary
  pins its containing root unit. Root-order transactions rebuild indices and
  re-evaluate endpoint pins from stable IDs plus root boundary indices.
- Local `.selected` / `.focused` presentation follows deduplicated mounted-root
  windows and repaints newly mounted fragments from model coverage segments.
  Selection liveness, copy, `getSelectedText()`, common-format reads and bulk
  text/props formatting no longer require intermediate ComponentRefs.
- A non-collapsed cross-root native Selection is reprojected after each
  deduplicated mounted-root window change. Virtual-root boundary endpoints now
  project inside the adjacent pinned block's inline/gap/host edge rather than
  mutable root-container child offsets, so middle DOM mount/unmount cannot
  rebase the browser live Range. Reprojection remains an endpoint-rerender
  safety net, preserves backward anchor/focus, and is skipped only while a
  primary pointer is actually held or during IME composition. A transient
  dispatcher `isSelecting` flag from
  programmatic full-select no longer blocks repair. While the matching bounded
  endpoint mount/frame projection is pending, native `selectionchange` cannot
  overwrite the canonical model range; a new primary pointer intent cancels
  the retry. This does not add work to every raw scroll event or enumerate the
  selected middle.
- Internal block dragging acquires one targeted block-view lease for all source
  blocks before clearing Selection. Edge auto-scroll can move beyond overscan
  without detaching the source components, and every drop/cancel/destroy path
  releases the lease through common teardown. Pointer movement performs no
  additional lease calculation.
- `DocOverlayService.createConnectedOverlay()` now treats an explicit
  `BlockComponent` target as a block-owned interaction and automatically holds
  its targeted view lease until close, CDK detach/dispose, creation rollback or
  document teardown. `HTMLElement` targets keep their existing
  close-on-disconnect behavior and acquire no lease. Open/close boundaries pay
  the pin update; scroll and pointer paths do no additional lease work.
- Collaborative `FakeRange` projections now follow the deduplicated virtual
  root window. Offscreen remote endpoints stay model-only and reappear without
  a new awareness message when mounted; cross-root remote selections paint only
  mounted fragments. Remote positions acquire no local view lease, and each
  window update checks only remote cursors against mounted root IDs rather than
  scanning the document or complete selected ranges.
- Root insert/delete/move/undo/redo captures one visible ID anchor across all
  transactions coalesced into the next frame. The estimated target window is
  mounted first, then the actual anchor host position supplies a final scroll
  correction; ordinary scroll frames and nested-only structure changes do not
  pay this work.
- Undo/redo checks the restored head geometry before native Selection replay.
  A head that is already fully visible leaves the viewport unchanged; an
  offscreen or unavailable head delegates to virtual block navigation and is
  centered when scroll bounds allow. This pre-replay check avoids mistaking the
  browser's own minimal focus scroll for prior visibility.
- Remote changes to uncreated blocks are model-only until mount and do not emit
  missing-component warnings.
- Deleting a temporary container and moving its child to another parent in one
  transaction now destroys views by post-transaction model ownership. The
  moved ComponentRef survives, and stale delayed events from the deleted parent
  are ignored. This keeps drag-created columns undo/redo coherent without a
  scroll-triggered rerender.
- Imports and bulk writers can use `insertBlockSnapshots()` to avoid transient
  Angular component creation for sparse-root/uncreated-parent inserts.
  `insertBlocks()` delegates to the same validated Yjs write path, then
  materializes views only to preserve its legacy return value. When that legacy
  path runs inside an outer Yjs transaction, it synchronizes only the affected
  parent into `BlockModelGraph` before Angular lifecycle hooks read the inserted
  block; the later deep-observer pass detects the no-op and does not emit a
  duplicate structure revision. Ordinary top-level inserts do not pay this
  extra reconciliation.
- `deleteBlocks()`, `deleteBlockById()` and `moveBlocks()` now resolve reachable
  structure from Yjs/`BlockModelGraph`; source and target ComponentRefs are no
  longer required. Offscreen mutations remain model-only, while mounted parents
  still synchronize through the existing observer and preserve moved component
  identity. Readonly guards, return values and root non-empty behavior remain
  unchanged.
- `nextSibling()` / `prevSibling()` materialize an adjacent virtual root unit
  before returning its component, so keyboard navigation can cross an isolated
  pinned segment or viewport boundary. This transient mount is reclaimed unless
  the resulting Selection or viewport takes ownership.
- Component-oriented programmatic Selection helpers materialize string targets
  before resolving their block components. Table/cell targets are batched, and
  `selectBlock(root)` materializes only its first/last endpoint units before the
  endpoint selection lease takes ownership.
- A virtualized Selection commit checks its bounded endpoint neighborhood and
  synchronously materializes missing endpoint/boundary-adjacent views before
  publishing `doc.selection.value`. Synchronous observers may therefore read
  `firstBlock` / `lastBlock` without racing the next virtualization frame.
  A retained but detached component counts as missing for DOM projection;
  Selection uses the O(1) `DocVM.isMounted()` status before projecting an empty
  caret, with no DOM connectivity or layout read.
  Already-mounted commits do not trigger height, spacer, geometry, or
  full-selection traversal; the endpoint lease remains frame-coalesced and
  independent of selection length.
- Undo/redo history restoration materializes only bookmark endpoint views before
  relative-position resolution, including retained-but-detached and fully
  LRU-evicted targets. It submits one scroll-visible model-first replay and waits
  while that exact DOM projection is pending instead of republishing and
  canceling it. After projection, the active selection head is revealed in the
  editor viewport and bounded verification repairs only genuine focus or
  DOM/model mismatch.
- Find/replace scans and incrementally updates against the complete model. It
  does not mount blocks while indexing or replacing all; active result
  navigation materializes one root unit, and passive highlights follow the
  mounted virtual window.
- `OrderedBlockPlugin` queues stable IDs, computes numbering from the complete
  `BlockModelGraph` sibling sequence, and writes derived `order` props through
  `DocCRUD`. Missing offscreen components no longer abort a renumber pass, and
  sorting does not materialize those components.
- `MarkdownStreamRenderer` preserves its incremental ID-stable diff semantics,
  but now reads complete structure/text/props from `BlockModelGraph` and writes
  through `DocCRUD`. Streaming can patch, insert, delete or replace offscreen
  root blocks without mounting them or accessing raw Yjs values.
- `BlockCraftDoc` publishes the configured whole-document readonly policy before
  `afterInit` callbacks and plugin registration. Initialization observers no
  longer see the temporary protected bootstrap state, and immediate guarded
  writes are checked against `DocConfig.readonly`.
- Full-document JSON/Markdown/PDF export and pagination printing obtain their
  snapshots through `doc.exportSnapshot()`. Offscreen virtual blocks remain in
  the output without materializing their Angular views.
- Root blank-area/gap hit-testing reads only mounted root views; it never walks
  unmounted siblings to answer a DOM coordinate query.
- Live pagination automatically owns a full-document view lease while enabled,
  including root blocks inserted during the lease, and releases it after all
  pagination view effects are cleared. Exact pagination therefore suspends
  root virtualization's mount/memory savings until pagination is disabled.
- Permanent full-mount fallback first repairs mounted root order from the
  canonical model, clears all virtual spacers and disconnects height tracking.
  Scroll/resize no longer schedules window work in fallback mode, and stale
  estimated geometry cannot keep the document blank after a mount failure.
- `packages/editor/package.json` remains unchanged because release numbering is
  user-owned.

### v?.?.? - 2026-07-19 (major) — separate retained views from permanent block destruction

**Severity**: major

**What changed**: `BaseBlockComponent.detach()` now enters an idempotent
`retained` view state without emitting or completing `onDestroy$`.
`reattach()` recreates view-only state from the current Yjs model and returns
the block to `mounted`. Permanent Angular destruction remains the only source
of `onDestroy$`.

**Why**: Virtual rendering must temporarily remove expensive view state while
keeping the component and its document subscriptions reusable. Treating a
reversible detach as permanent destruction silently completed subscriptions,
left inline/embed resources behind, and made a later reattach incomplete.

**Affected ai-skills files**:

- `blockcraft-block.md`

### Breaking Changes

- Code that relied on `detach()` emitting `onDestroy$` must move temporary
  view cleanup to `onDetach$` or `beforeDetach()`.

### New APIs / Features

- Exported `BlockViewState` with `mounted`, `retained`, and `destroyed` states.
- `BaseBlockComponent.viewState` and `isAttached`.
- `BaseBlockComponent.onDetach$` and `onReattach$`.
- Protected `beforeDetach()` and `afterReattach()` lifecycle hooks.

### Migration Recipe

Keep permanent subscriptions bound to component destruction, and separate
temporary view resources explicitly:

```typescript
// before: detach() also completed this subscription
source$.pipe(takeUntil(this.onDestroy$)).subscribe(...)

// after: permanent document/component subscription remains alive
source$.pipe(takeUntil(this.onDestroy$)).subscribe(...)

// release and recreate only DOM/view resources across virtualization
protected override beforeDetach() {
  this.overlay?.dispose()
}

protected override afterReattach() {
  this.renderFromCurrentModel()
}
```

### Behavior Changes

- Repeated `detach()` and `reattach()` calls are no-ops after the first valid
  transition.
- Permanent destruction of a still-mounted component invokes `beforeDetach()`
  once before broadcasting `onDestroy$`.
- `EditableBlockComponent` destroys its inline runtime while retained, ignores
  detached DOM patches, and rebuilds from the latest Y.Text on reattach.
- Inline teardown removes retained DOM and invokes each embed converter's
  `onDestroy` exactly once.
- `packages/editor/package.json` remains unchanged because release numbering is
  user-owned.

### v?.?.? - 2026-07-19 (minor) — make selection structure model-resolvable

**Severity**: minor

**What changed**: `BlockSelection` structural derivation now uses a
`SelectionModelResolver` backed by `BlockModelGraph`. Selection liveness,
document order, boundary coverage, text-edge predicates and content endpoint
IDs no longer require mounted Angular block components. `firstBlockId` and
`lastBlockId` expose model-safe content edges while the existing component
accessors remain available for view code. Virtual renderers can optionally
register a `SelectionProjectionMountAdapter`; when DOM projection fails,
Selection requests only the endpoint neighborhood before replaying its existing
bounded projection retry.

**Why**: A canonical model selection must survive virtualization, delayed view
mounts and remote/undo reconciliation. Treating `point.block` as model
authority caused valid selections to be cleared whenever their components were
temporarily absent from the VM. Model-safe state alone was not enough to make
the native caret visible again; Selection also needed a bounded, cancellable
way to ask the renderer for the minimum DOM required by projection.

**Affected ai-skills files**:

- `blockcraft-selection.md`
- `blockcraft.md`

### New APIs / Features

- Exported `SelectionModelResolver` and `SelectionModelReader`.
- Exported `SelectionProjectionMountAdapter` with
  `ensureMounted(blockIds, signal)`.
- `BlockSelection.firstBlockId` and `BlockSelection.lastBlockId`.
- The optional `SelectionModelResolver` constructor argument for advanced
  direct `BlockSelection` construction.
- `SelectionManager.registerProjectionMountAdapter(adapter)` returns an
  idempotent unregister function.

### Migration Recipe

Model/data code should use IDs without forcing component resolution:

```typescript
// before: requires the endpoint component to be mounted
const startId = selection.firstBlock.id;

// after: valid for mounted and virtualized selections
const startId = selection.firstBlockId;
```

View code that needs `hostElement`, inline runtime or block methods may keep
using `firstBlock` / `lastBlock` after ensuring the component is mounted.

Virtual renderers may opt into projection recovery without pinning the selected
middle range:

```typescript
const unregister = doc.selection.registerProjectionMountAdapter({
  ensureMounted(blockIds, signal) {
    return virtualRenderer.ensureBlocksMounted(blockIds, { signal });
  },
});
```

### Behavior Changes

- `SelectionManager.createSelection()` accepts structurally valid JSON when
  endpoint components are unmounted; missing model IDs still return `null`.
- `doc.selection.value` liveness is determined by `BlockModelGraph`, not VM
  component presence.
- Selected/focused class reconciliation skips currently unmounted covered IDs
  instead of invalidating or throwing from the model selection.
- Failed DOM projection asks a registered adapter for deduplicated endpoint IDs;
  boundary points additionally request only their immediate previous/next
  children. Two boundary endpoints request at most six IDs.
- Newer selection intent, adapter replacement/unregistration, and document
  destruction abort an in-flight mount request. Replacement transfers the same
  intent to the new adapter; unregistration falls back to frame retry; destroy
  schedules no more work. Late completion is ignored.
- Adapter resolution or rejection enters the existing bounded projection retry;
  hosts without an adapter retain the previous retry behavior.
- Existing selection JSON and programmatic write methods are unchanged.
- `packages/editor/package.json` remains unchanged because release numbering is
  user-owned.

### v?.?.? - 2026-07-17 (minor) — add default inline image embed

**Severity**: minor

**What changed**: BlockCraft now includes a default, overridable `image` inline
Embed. `ImgToolbarPlugin` supports bidirectional block/inline conversion and
proportional resizing of the default inline renderer while preserving valid
dimensions and surrounding formatted content. Active inline images also receive
a temporary theme-colored selection outline that is cleared with their controls.

**Why**: Images previously existed only as blocks, so documents could not mix
an atomic image with surrounding inline text without a host-defined converter.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-embed.md`
- `blockcraft-plugins-block.md`

### New APIs / Features

- `INLINE_IMAGE_EMBED_KEY`, `inlineImageEmbedConverter`,
  `createInlineImageDelta`, `readInlineImageDelta`, and
  `withDefaultEmbedConverters`.
- `image` is present by default; a user-provided converter with the same key
  wins without changing other configured embeds.
- `ImgToolbarPlugin` exposes **转为行内图片** and preserves caption deltas.
- The default inline shell exposes proportional resize handles and **转为图片块**
  through the same plugin. Its selected outline is DOM-only and mouseup writes
  only `width` / `height` once.

### Migration Recipe

No registration is required for the default renderer. Existing custom renderers
continue to override it:

```typescript
new BlockCraftDoc({
  // ...
  embeds: [["image", customImageEmbedConverter]],
});
```

### Behavior Changes

- Mixed HTML/Markdown images can round-trip as inline embeds.
- Standalone Markdown images and `<figure><img></figure>` remain image blocks.
- Inline-to-block conversion splits formatted text around the new image block,
  omits empty sides, creates no caption, and respects the parent Schema.
- Clicking the default inline renderer adds
  `.bc-inline-image-shell--selected` until the inline controls close; no Delta
  attribute is added.
- `packages/editor/package.json` remains unchanged because release numbering is
  user-owned.

### v?.?.? - 2026-07-17 (patch) — show feedback for rejected readonly edits

**Severity**: patch

**What changed**: `BlockCraftDoc` now forwards readonly violations caused by
direct user actions to the configured `DocMessageService` as a warning. Repeated
violations are coalesced to one warning per second; programmatic `api` writes
remain error-only and do not produce UI messages.

**Why**: Write guards correctly prevented locked content from changing, but
silent rejection made typing, IME, clipboard, drag and Undo/Redo attempts look
unresponsive.

**Affected ai-skills files**:

- `blockcraft.md` — documents the built-in feedback and API exclusion.
- `blockcraft-app.md` — documents message-service behavior and throttling.

### Behavior Changes

- Hosts using the standard document runtime receive "内容已锁定，无法修改"
  through `DocMessageService.warn` for rejected non-`api` writes.
- Selection, copy, links, media preview and download remain silent and usable.
- No API migration is required, and `packages/editor/package.json` remains
  unchanged because release numbering is user-owned.

### v?.?.? - 2026-07-17 (patch) — centralize selection synchronization boundaries

**Severity**: patch

**What changed**: Selection reconciliation around remote Yjs view sync moved
out of `DocCRUD` into the Selection domain. Undo/Redo relative selection
bookmarks now live on their owning Yjs `StackItem.meta`, while
`SelectionHistoryRestorer` owns focus, relative-position resolution and bounded
DOM/model verification. Native selection, focus, animation frames, Range
creation and geometry access are centralized behind an internal
`SelectionSurfaceAdapter`.

**Why**: Content history and selection history must share Yjs stack identity;
parallel arrays can drift when Yjs merges, truncates, clears or regenerates
stack items. Data mutation code also should not own browser focus and DOM Range
recovery. These boundaries keep DocCRUD data-only, Selection model-first, and
browser compatibility replaceable without adding layout work to hot paths.

**Affected ai-skills files**:

- `blockcraft-selection.md` — documents reconciliation, history and surface ownership.
- `blockcraft-data.md` — documents Yjs StackItem metadata and remote sync lifecycle.
- `blockcraft.md` — updates the Selection quick reference.

### Behavior Changes

- No external migration is required; selection JSON and public editing APIs are unchanged.
- Undo/Redo restoration follows the exact Yjs stack item rather than a parallel selection index.
- Remote transactions expose internal before/after view-sync facts; DocCRUD no longer reads or replays browser selection.
- The surface adapter delegates existing browser calls without caching, polling or extra model traversal.
- `packages/editor/package.json` version is intentionally unchanged; release numbering remains a user-owned decision.

### v?.?.? - 2026-07-16 (minor) — expose pagination content height as a CSS token

**Severity**: minor

**What changed**: Live and print pagination now publish the resolved page
content height as `--bc-page-content-height`. Top-level void and code blocks use
a predeclared `themes/plugins/pagination.scss` override to cap their height
instead of receiving per-block inline `max-height` and `overflow` mutations.
Code blocks constrain their internal content surface so the bottom resize
control is not clipped; image blocks inset their horizontal resize controls
inside the existing host clipping boundary.

**Why**: The cap is page geometry shared by all atomic blocks, not block-owned
state. Keeping it on the pagination root centralizes configuration, reduces DOM
style churn during reflow, and gives live and print surfaces the same CSS
contract while preserving natural-height measurement in JavaScript.

**Affected ai-skills files**:

- `blockcraft-theme.md` — documents the new pagination geometry token and ownership rule.

### New APIs / Features

- `--bc-page-content-height` on `.bc-paginated` roots and `.bc-print-content`.

### Behavior Changes

- Top-level void/code blocks are capped by the pagination stylesheet. Nested
  atomic blocks are intentionally unaffected.
- Code blocks scroll `.edit-container-wrapper` while the host remains visible;
  image blocks preserve host crop semantics and natural-height measurement,
  with resize controls inset into the clipping boundary.
- Live `.bc-paginated` and print `.bc-print-content` consume the same late-loaded
  pagination stylesheet instead of maintaining separate height-cap rules.
- Pagination still measures natural height and records `lockHeight`; only the
  presentation write moved from per-block inline styles to inherited CSS.
- `packages/editor/package.json` version is intentionally unchanged; release
  numbering remains a user-owned decision.

### v?.?.? - 2026-07-16 (minor) — add persistent inherited block readonly

**Severity**: minor

**What changed**: BlockCraft now supports a synchronized, persistent readonly
flag on any non-root block. `BlockReadonlyManager` resolves explicit,
ancestor-inherited and whole-document protection from the model graph and
enforces it across Block APIs, DocChain/DocCRUD, input/IME, clipboard, drag and
drop, Undo/Redo, built-in Blocks, toolbars and Plugins. The Block Controller has
a built-in lock switch and readonly-aware custom menu contracts.

**Why**: Whole-document readonly could not protect an approved section while
leaving the rest of a collaborative document editable. A UI-only flag would be
easy to bypass and would fail for unmounted blocks, asynchronous commits and
programmatic writes, so permission resolution and final enforcement now live at
the model/data boundaries.

**Affected ai-skills files**:

- `blockcraft.md` — adds block readonly to core concepts and Quick Reference.
- `blockcraft-app.md` — documents host APIs, inheritance, events and trust boundary.
- `blockcraft-block.md` — documents Block readonly state and guarded mutation rules.
- `blockcraft-plugins-block.md` — documents the built-in switch and `readonlyBehavior`.
- `blockcraft-input.md` — documents write-footprint preflight and IME races.
- `blockcraft-data.md` — documents Yjs metadata, model-derived caching, origins and history.

### New APIs / Features

- `IBaseMetadata.readonly?: boolean` persists an explicit non-root lock.
- Exported `BlockReadonlyManager`, `BlockRef`, `BlockReadonlyResolution`,
  `BlockReadonlySource`, `BlockReadonlyBlocker`, `BlockReadonlyOperation`,
  `BlockReadonlyViolation`, `BlockReadonlyViolationTrigger` and
  `BlockReadonlyError` contracts.
- `BlockCraftDoc.readonlyManager`, `setBlockReadonly(blockOrId, readonly)` and
  `isBlockReadonly(blockOrId)`.
- `BaseBlockComponent.isReadonly`, `isExplicitReadonly` and `readonlySource`.
- `BlockReadonlyManager.stateChange$` for effective permission-driven UI and
  throttled `violation$` for rejected-action feedback.
- `BlockMenuContext.readonly` and `BlockMenuItem.readonlyBehavior` with
  `hide | disable | allow` policies.
- `ORIGIN_BLOCK_READONLY_CONTROL` and the framework-reserved
  `ORIGIN_SYSTEM_REPAIR` transaction origins.
- `BlockModelGraph.structureRevision` / `structureChange$` support permission
  cache invalidation without duplicating the tree index.

### Migration Recipe

Keep whole-document mode for a global viewer/editor switch:

```typescript
// unchanged global mode
doc.toggleReadonly(true);
```

Use the block API for a persisted section lock:

```typescript
doc.setBlockReadonly(calloutId, true);

if (doc.isBlockReadonly(paragraphInsideCalloutId)) {
  // inherited from the callout
}

doc.setBlockReadonly(calloutId, false);
```

Make custom Block Controller items explicit about protected content:

```typescript
// before: all custom actions were treated uniformly
{type: 'simple', name: 'inspect', label: '查看'}

// after: read-only action remains available; omitted defaults to disabled
{type: 'simple', name: 'inspect', label: '查看', readonlyBehavior: 'allow'}
{type: 'simple', name: 'translate', label: '翻译', readonlyBehavior: 'disable'}
```

Custom Blocks/Plugins must use guarded mutation APIs:

```typescript
// do not: bypasses readonly/transaction ownership
block.props.title = nextTitle;
block.yText.insert(index, text);

// do
block.updateProps({ title: nextTitle });
block.insertText(index, text);
```

### Behavior Changes

- A block lock applies to its entire descendant subtree. An unlocked ancestor
  containing a locked descendant cannot be deleted or moved.
- Root persistent locking is rejected; use `toggleReadonly()` for document mode.
- Guarded programmatic writes throw `BlockReadonlyError`. Owned input/clipboard/
  drag UI prevents the event before mutation and reports the violation.
- `setInitProps()` now performs the same block-permission check as
  `updateProps()`; asynchronous loaders recheck after every await.
- Selection, copy, link activation, media preview and download remain allowed.
  Clipboard copies recursively strip readonly metadata, while persistence and
  collaboration snapshots retain it.
- A blocked Undo/Redo item is not popped and becomes available after unlock.
- Remote updates and deterministic internal consistency repairs still apply and
  render. Block readonly is a trusted-client editing policy, not server-side
  authorization.
- `packages/editor/package.json` version is intentionally unchanged; release
  numbering remains a user-owned decision.

### v?.?.? - 2026-07-15 (minor) — add the model-first document query graph

**Severity**: minor

**What changed**: BlockCraft now exports `BlockModelGraph` and exposes one as
`BlockCraftDoc.model`. The graph reads the complete root-reachable Yjs tree
without requiring Angular Block components or DOM hosts. Document path,
position, sibling interval and snapshot export calculations now use this model
layer while existing component-returning APIs keep their mounted-view boundary.

**Why**: `DocVM` previously acted as both the view registry and the only tree
query surface. That made a temporarily unmounted block indistinguishable from a
deleted block and prevented safe virtual rendering. Separating read-only model
queries from mounted view lookup provides the first virtualization foundation
without changing current full rendering.

**Affected ai-skills files**:

- `blockcraft.md` — adds the model graph to core concepts and Quick Reference.
- `blockcraft-data.md` — documents lifecycle, APIs, reachable-node semantics and mutation boundaries.

### New APIs / Features

- Exported `BlockModelGraph`.
- `BlockCraftDoc.model` for DOM-free structure, order, text and snapshot reads.
- Incremental Yjs structural reconciliation with missing/cyclic/duplicate edge tolerance.

### Migration Recipe

Use model queries when code needs document data but not component or DOM
capabilities:

```typescript
// before: requires a mounted component
const block = doc.getBlockById(blockId);
const parentId = block.parentId;
const path = doc.getBlockPath(block);

// after: works for any root-reachable YBlock, mounted or not
const parentId = doc.model.getParentId(blockId);
const path = doc.model.getPath(blockId);
```

Keep component lookup for view work:

```typescript
// unchanged: toolbar geometry, focus and DOM Range still need a mounted view
const mountedBlock = doc.getBlockById(blockId);
mountedBlock.hostElement.focus();
```

### Behavior Changes

- `BlockCraftDoc.getBlockPath()`, sibling-ID reads, position comparison,
  `queryBlocksBetween()` and `exportSnapshot()` no longer calculate through the
  component tree.
- `getBlockById()` / `getBlockRef()`, CRUD event payloads, plugin lifecycle and
  current full-render behavior are unchanged.
- This release does not add a virtual window, component unmounting, spacers or
  pagination/virtualization integration.
- `packages/editor/package.json` version is intentionally unchanged; release
  numbering remains a user-owned decision.

### v?.?.? - 2026-07-15 (major) — remove DOM-to-image JPEG export

**Severity**: major

**What changed**: BlockCraft removed `DocExportManager.exportToJpeg()`, the protected `_toCanvas()` hook, the constructor's DOM rendering options, and the `dom-to-image-more` peer dependency. `DocExportManager` now accepts only the document and remains responsible for JSON, Markdown, PDF, and print export.

**Why**: DOM-to-image rendering was an isolated, high-memory path with browser and resource compatibility limits. Pagination PDF and printing already use readonly BlockCraft components and native print surfaces, so carrying a rasterization dependency solely for JPEG export was not justified.

**Affected ai-skills files**:

- `blockcraft.md` — updates the export manager quick reference.
- `blockcraft-app.md` — documents the remaining export surface and host ownership of bitmap screenshots.
- `blockcraft-plugins-util.md` — removes the obsolete runtime dependency reference from pagination export guidance.

### Breaking Changes

- `DocExportManager.exportToJpeg(name, options?)` is removed.
- `DocExportManager` no longer accepts a second DOM rendering options argument.
- Subclasses can no longer override the protected `_toCanvas()` rasterization hook.
- Consumers no longer need to install or provide `dom-to-image-more` for `@ccc/blockcraft`.

### Migration Recipe

Keep document export on the supported structured or print paths:

```typescript
// before
const exports = new DocExportManager(doc, { scale: 2, bgcolor: "#fff" });
await exports.exportToJpeg("document.jpg", { scale: 2 });

// after: BlockCraft-owned document/PDF export
const exports = new DocExportManager(doc);
await exports.exportToPdf("document.pdf");

// If the product still requires bitmap screenshots, implement that concern in
// the host application with explicitly chosen browser/resource semantics.
```

### Behavior Changes

- JSON, Markdown, paginated PDF, and print behavior are unchanged.
- BlockCraft no longer clones arbitrary editor DOM into a large canvas, reducing the package dependency surface and avoiding that path's memory peak.

### v?.?.? - 2026-07-15 (minor) — pagination becomes an opt-in plugin

**Severity**: minor

**What changed**: BlockCraft now exports `PaginationPlugin`, the pure pagination layout/export primitives, and `PageDividerBlockSchema`. The plugin owns reversible live page layout, configuration commands, the optional Cmd/Ctrl+P binding, and a stable WYSIWYG print surface. Tables can render cross-page continuation spacers without changing Yjs data. `DocExportManager.exportToPdf()` opens browser native printing by default or invokes a host-provided native backend while the current top-level WebView print mirror is mounted. The PDF body uses readonly BlockCraft components and the captured live page result instead of snapshot-viewer or DOM rasterization. The playground owns its debug-only settings panel; it is not part of the package API.

**Why**: The prototype on `feat/pagination` coupled pagination to `BlockCraftDoc` construction and its page-shaped playground. Making pagination a registered plugin keeps continuous layout as the default, lets hosts switch layouts at runtime, and gives pagination one symmetric `init()` / `destroy()` lifecycle without persisting presentation state into the document model.

**Affected ai-skills files**:

- `blockcraft.md` — adds the pagination domain, registered schema, plugin and quick reference.
- `blockcraft-plugin.md` — documents the reversible runtime plugin pattern.
- `blockcraft-plugins-ref.md` — indexes `PaginationPlugin` in the utility category.
- `blockcraft-plugins-util.md` — documents pagination options, APIs and settings integration.
- `blockcraft-app.md` — documents host registration, layout switching and print/PDF usage.
- `blockcraft-theme.md` — documents pagination CSS tokens and view classes.

### New APIs / Features

- `PaginationPlugin` and `PaginationPluginOptions`; the live layout defaults to disabled.
- `PageDividerBlockSchema` for explicit manual page breaks.
- Pure pagination layout, view and export types/functions under `framework/modules/pagination/`.
- `DocExportManager.exportToPdf()` pagination configuration and `printPdf()` vector printing.
- `PaginationPlugin.exportToPdf()` and `DocExportManager.exportToPdf()` return print metadata and reuse the current stable page result unless explicitly reflowed.
- `PaginationPdfHostBackend`, `PaginationPdfHostContext`, `PaginationPdfHostResult`, `PaginationPdfOptions`, `PaginationPdfResult` and structured `PaginationExportError` for browser/Tauri-neutral integration.
- Pagination theme tokens under the `--bc-pagination-*` namespace.
- Legacy `exportToPdf()` options `paging` and `blockMargin` remain accepted as deprecated no-ops for source compatibility; the new engine always uses block-aware pagination.

### Migration Recipe

Do not copy the prototype branch's document-service wiring:

```typescript
// before (prototype only; never released as the target contract)
const doc = new BlockCraftDoc({
  pagination: { enabled: true, pageSize: "A4" },
});
doc.pagination.updateConfig({ orientation: "landscape" });

// after
const pagination = new PaginationPlugin({
  enabled: true,
  pageSize: "A4",
});
const doc = new BlockCraftDoc({
  // ...required config
  plugins: [pagination],
});
pagination.updateConfig({ orientation: "landscape" });
pagination.disable(); // return to continuous layout without rebuilding the doc
```

Register `PageDividerBlockSchema` only when the host wants explicit manual page breaks. Existing documents and hosts remain on continuous layout when the plugin is absent or disabled.

To export the page layout currently visible on screen, stop passing a duplicate pagination config:

```typescript
// before: always reflows using this separate config
await exports.exportToPdf("document.pdf", {
  pagination: {
    pageSize: "A4",
    margins: { top: 72, right: 72, bottom: 72, left: 72 },
  },
});

// after: enabled PaginationPlugin supplies the current stable layout
await exports.exportToPdf("document.pdf");

// Tauri/host application: run this inside a dedicated top-level export WebView
await exports.exportToPdf("document.pdf", {
  backend: async ({ suggestedName, page, pageCount }) => {
    const path = await choosePdfPath(suggestedName);
    if (!path) return { status: "cancelled" };
    await invokeNativePdfPrint({ path, page, pageCount });
    return { status: "saved", path };
  },
});
```

### Behavior Changes

- Continuous layout remains the default. Enabling or disabling pagination changes local DOM/CSS view state only and does not write Yjs or create Undo history.
- Pagination observers and table continuation views are created lazily and are fully removed on disable/destroy.
- With enabled pagination and no explicit override, PDF export captures the current stable layout and snapshot synchronously, then uses real readonly BlockCraft components. Explicit `options.pagination` requests a separate reflow; a disabled plugin uses its config; no plugin falls back to A4.
- PDF body export no longer uses `dom-to-image-more` or `pdf-lib`. Browser calls a same-origin print iframe; Tauri/other shells inject a native backend that prints the current top-level export WebView. Platform print engines may have small font/color differences, while page boxes and breakpoints stay fixed.
- `DocExportManager.exportToPdf()` no longer returns bytes or downloads a generated Blob. It returns `output/status/pageCount/layoutRevision/warnings/path?`; browser cancellation is not observable, while host backends return `saved` or `cancelled`.
- iframe content remains in the native print DOM and no longer raises the raster-only `unsupported-resource` error. Tainted canvas and unstable resources can still fail according to `resourcePolicy`.
- Cmd/Ctrl+P is consumed by pagination only when the plugin is enabled and `printShortcut` is true.

### v?.?.? - 2026-07-15 (patch) — collaboration cursors preserve gap semantics across rerenders

**Severity**: patch

**What changed**: `FakeRange` now renders a collapsed `gap` selection as a caret on its explicit `before` / `after` filler instead of degrading it to a whole-block border. Block gap fillers carry `data-block-gap-side`, so their geometry no longer depends on `:first-of-type` / `:last-of-type` and cannot be displaced by an appended collaboration overlay. `BlockCraftAwareness` also detects when a related inline full rerender detached a remote cursor and rebuilds only that lost overlay in a coalesced microtask. Remote user labels render in one shared fixed portal under `document.body`, projected from their caret rectangles, so block-level `overflow: hidden` cannot clip them. The portal mirrors the editor scroll viewport and uses `overflow: hidden`, preventing labels from painting outside that viewport. Scroll and resize refreshes are coalesced to one animation-frame pass. `BlockCraftAwareness.destroy()` explicitly releases its portal, overlays, subscriptions, awareness callback, and global listeners when a host leaves a room without destroying the document.

**Why**: IME commit can call the inline runtime's full `rerender()`, which removes unmanaged `FakeRange` nodes from editable content even though the remote awareness coordinate did not change. Separately, treating `gap` as `selected` lost selection intent, and an appended cursor `span` could make the real trailing gap stop matching `:last-of-type`.

### Behavior Changes

- Remote text cursors survive local IME full rerenders. Incremental input that leaves the overlay connected performs no collaboration-cursor layout work.
- A remote collapsed gap is drawn as a narrow caret at the selected side; explicit whole-block `selected` points retain the block border overlay.
- Leading/trailing gap placement is keyed by `data-block-gap-side="before|after"`, independent of other sibling spans.
- Remote user labels are outside editable/block DOM and therefore are not clipped by block overflow or included in inline rerenders. Their shared fixed portal matches the `doc.scrollContainer` client box and clips overflow natively; inner scrolling does not add a container-geometry read. One document-level scroll listener updates all labels once per frame, batching all geometry reads before style writes; no per-cursor listener or CDK overlay is created.
- Hosts that replace a collaboration provider while retaining the document must call `BlockCraftAwareness.destroy()` before discarding the old manager.

**Affected ai-skills files**:

- `blockcraft.md` — adds the collaboration cursor lifecycle quick reference.
- `blockcraft-app.md` — documents host room cleanup with `BlockCraftAwareness.destroy()`.
- `blockcraft-selection.md` — documents portal projection, bounded layout work, and cleanup ownership.

### v?.?.? - 2026-07-14 (patch) — remote collaboration maps live selections through Yjs bookmarks

**Severity**: patch

**What changed**: The current local `BlockSelection` now has an internal revisioned Relative Selection Bookmark. Relevant remote text and children transactions resolve text/boundary endpoints through `Y.RelativePosition`, validate structural points, recompute `commonParent` from the current tree, and publish through the existing model-first `selection.replay()` path. `DocUndoManager` now uses the same bookmark codec instead of maintaining a second point-mapping implementation.

**Why**: Remote sync previously relied on `recalculate()` after selected endpoint blocks changed. That made the canonical selection depend on mounted DOM and browser-specific Range state, could drift during Safari/WebKit updates, and duplicated the relative-position rules already needed by Undo. A shared model mapping path is deterministic, collaboration-safe, and compatible with delayed or virtualized rendering.

**Affected ai-skills files**:

- `blockcraft.md` — Quick Reference records bookmark-first remote selection mapping.
- `blockcraft-selection.md` — documents the shared codec, live tracker, structural relevance filter, focus guards, and DOM fallback.
- `blockcraft-data.md` — documents the remote Yjs transaction to local Selection flow and Undo reuse.

### Behavior Changes

- Remote changes to a selected text block or boundary container map the local anchor/head in the current Yjs model and replay once; successful mapping no longer confirms itself through DOM `recalculate()`.
- Ancestor-only transactions schedule reconciliation only when an endpoint's parent path or sibling index changed. Unrelated root/container inserts do no selection work.
- Pending remote reconciliation is canceled when newer local selection intent is published or focus leaves the editor/native input island.
- When mapping fails, DOM is sampled at most once and only if both native Range endpoints still belong to the current editor root; otherwise the stale model selection is cleared.
- This is an internal patch behavior change. No new public API is exported, and no package version is changed until an explicit release decision.

### v?.?.? - 2026-07-14 (patch) — cross-scope native drag endpoints stabilize on boundaries

**Severity**: patch

**What changed**: When native drag normalization projects an endpoint out of a closed selection scope, `SelectionManager` now publishes the repaired `BlockSelection` and immediately aligns the browser anchor/focus with the same gap-backed boundary while preserving forward/backward direction. Native endpoints are also validated against the editor root before normalization, preventing a Safari drag leaked into surrounding page DOM from entering block lookup. `SelectionSelectedManager` reconciles covered-block class sets instead of removing and re-adding unchanged `.selected` / `.focused` classes.

**Why**: Safari/WebKit could retain the original table-internal DOM endpoint after the model had made the table atomic. Repeated `selectionchange` events then alternated between internal text and parent boundaries, making both the native highlight and whole-table virtual selection flash. Full class teardown additionally restarted table selection transitions even when the covered blocks had not changed.

**Affected ai-skills files**:

- `blockcraft.md` — Quick Reference records cross-scope native endpoint stabilization.
- `blockcraft-selection.md` — documents the native-drag projection exception, direction preservation, idempotence, and class reconciliation.

### Behavior Changes

- Native drags crossing table/container scopes now leave their closed-scope endpoint on the scope block's parent boundary in both model and DOM views.
- The stabilizing DOM write runs only when scope repair changed an endpoint, does not read layout, and does not suppress subsequent pointer-driven `selectionchange` events.
- A native Range with an endpoint outside root is never normalized. BlockCraft clears it only while the editor owns focus; external page/editor selections remain untouched, and model-owned table-cell rectangles are preserved.
- Repeated equivalent selection broadcasts no longer toggle classes on unchanged covered blocks. No package version is changed until an explicit release decision.

### v?.?.? - 2026-07-14 (patch) — DocCRUD render-unit deletion is selection-neutral

**Severity**: patch

**What changed**: `DocCRUD.deleteBlocks()` still synchronously replaces the final child of a non-forced `renderUnit` deletion with one empty paragraph, but it no longer calls `SelectionManager.recalculate()` afterward. Structural mutation and selection placement now have separate owners: DocCRUD updates Yjs/the block tree, while the Input or plugin action commits the intended caret/range through model-first Selection APIs.

**Why**: The removed DOM read happened in the middle of higher-level replacement flows, before typed text and the final cursor recipe had been applied. It could publish a stale intermediate selection, add a forced layout/readback to a mutation hot path, and couple low-level data operations to mounted DOM availability.

**Affected ai-skills files**:

- `blockcraft.md` — records the selection-neutral DocCRUD convention.
- `blockcraft-data.md` — documents the render-unit fallback paragraph and explicit post-mutation selection ownership.

### Behavior Changes

- Direct callers of `deleteBlocks()` that expect a caret after deleting all children of a `renderUnit` must now call `setCursorAt()`, `setCursorAtBlock()`, `replay()`, or another explicit Selection API.
- Data behavior is unchanged: the fallback empty paragraph is still created synchronously in the same Yjs transaction.
- No package version is changed until an explicit release decision.

### v?.?.? - 2026-07-14 (patch) — transient selection projection failures preserve the model

**Severity**: patch

**What changed**: Programmatic `SelectionManager` writes now keep a live canonical `BlockSelection` when its native DOM Range cannot be built or applied because block DOM is still mounting. Selection performs a bounded, projection-version-guarded retry; a newer selection or explicit external focus cancels the old task. Gap cursor readiness uses the same recovery path. Invalid/stale model endpoints and explicit `blur()` / `replay(null)` continue to clear selection.

**Why**: Paste-format switches replace block DOM and create an independent Undo item. Undo can restore the Yjs data and block component before Angular/Safari has mounted the corresponding inline DOM. Treating that temporary projection gap as an invalid selection cleared the undo snapshot and left the editor without a caret across collapsed text, range, and gap paste entry points.

**Affected ai-skills files**:

- `blockcraft.md` — Quick Reference documents delayed, model-preserving DOM projection.
- `blockcraft-selection.md` — documents projection recovery, version cancellation, focus ownership, and exhaustion semantics.

### Behavior Changes

- `setCursorAt()`, `setSelection()`, `setCursorAtBlock()`, `selectBlock()`, `setGapCursor()`, `extendTo()`, and `replay()` no longer clear a live model selection solely because DOM Range projection is temporarily unavailable.
- Projection retries run only on the failure/deferred path, do not call `recalculate()`, and do not republish the model selection.
- Retry tasks do not steal focus from an explicitly focused external element. When DOM replacement naturally drops focus to `body`, they may refocus the editor host before projecting.
- Code that intentionally wants to clear selection must call `doc.selection.blur()` or `doc.selection.replay(null)` explicitly. No package version is changed until an explicit release decision.

### v?.?.? - 2026-07-14 (major) — DOM adapters and input use canonical selection contracts

**Severity**: major

**What changed**: `InputTransformer.deleteByRange()` now accepts only a live `BlockSelection`; its deprecated `INormalizedRange` overload and legacy input executor have been removed. Framework DOM adapters normalize browser ranges through the exported pure `normalizeRange(staticRange, getBlockById, options?)` function and consume `INormalizedEndpoints.start/end`. `SelectionManager.normalizeRange()` remains available as a deprecated compatibility facade returning `INormalizedRange`. Input cursor restoration now commits through model-first selection APIs without immediately sampling the DOM through `recalculate()`.

**Why**: Keeping current model selections, deprecated range shapes, and browser DOM readback active in the same execution path allowed one user intent to be reinterpreted more than once. That increased selection drift risk around IME, structure replacement, undo, Safari/WebKit projection, and future virtual rendering. The new boundary makes DOM normalization an explicit event adapter, keeps edit planning model-only, and treats successful programmatic selection writes as authoritative.

**Affected ai-skills files**:

- `blockcraft.md` — Quick Reference distinguishes explicit DOM sampling, pure endpoint normalization, and model-first Input cursor recipes.
- `blockcraft-selection.md` — documents the deprecated manager facade and the DOM sampling boundary.
- `blockcraft-input.md` — documents the model-only `deleteByRange()` contract and post-edit cursor behavior.

### Breaking Changes

- `InputTransformer.deleteByRange(range: INormalizedRange, merge?)` has been removed. Pass a live `BlockSelection` instead.
- Framework integrations that need to interpret a browser `StaticRange` must consume `INormalizedEndpoints`; the deprecated manager method's `from/to/index/length` result is not accepted by Input.

### Deprecations

- `SelectionManager.normalizeRange()` is deprecated with no removal date. Use the exported pure `normalizeRange()` function for DOM adapter code.

### Migration Recipe

For model-owned deletion:

```typescript
// before
const range = doc.selection.normalizeRange(staticRange);
doc.inputManger.deleteByRange(range, true);

// after
const selection = doc.selection.value;
if (selection) {
  doc.inputManger.deleteByRange(selection, true);
}
```

For browser DOM adapters:

```typescript
// before
const range = doc.selection.normalizeRange(staticRange);
if (range.from.type === "text") {
  useOffset(range.from.index);
}

// after
const endpoints = normalizeRange(staticRange, (id) => doc.getBlockById(id));
if (endpoints.start.type === "text") {
  useOffset(endpoints.start.offset);
}
```

Do not call `doc.selection.recalculate()` after `setSelection()`, `setCursorAt()`, `setCursorAtBlock()`, or `replay()` merely to confirm the write. Read `doc.selection.value` synchronously instead. The package version remains unchanged until an explicit release decision.

### Behavior Changes

- Input planning and deletion no longer execute deprecated range shapes or retain endpoint block references as mutation authority.
- Programmatic cursor restoration after ordinary input, structural replacement, table-cell materialization, and IME commit no longer performs a redundant DOM-to-model walk.
- IME commit still refocuses and reapplies the same model cursor when WebKit drops focus during DOM projection; it does not infer a new cursor from the browser selection.

### v?.?.? - 2026-07-14 (patch) — input edits use model-native plans

**Severity**: patch

**What changed**: `InputTransformer` now adapts current `BlockSelection` and normalized native target endpoints into one pure, short-lived edit plan before executing any model-owned input. `beforeInput`, printable keydown fallback, Backspace/Delete, Enter, and `compositionStart` share the same plan kinds for text cursors/ranges, whole-block ranges, gaps, container boundaries, and table-cell rectangles. Current model execution no longer converts through deprecated `INormalizedRange` `from/to/index/length` shapes; the legacy range branch remains only for explicit compatibility callers.

**Why**: Point-shape branching had spread across input entry points, which made equivalent user intent take different deletion, cursor, IME, and undo paths. A pure planner gives Input one validated intent boundary, keeps Yjs mutation ordering centralized, removes DOM/lazy block references from planning, and allows future virtual rendering to preserve model input semantics without mounted block hosts.

**Affected ai-skills files**:

- `blockcraft.md` — Quick Reference documents model-native input planning.
- `blockcraft-selection.md` — documents the Selection-to-Input consumer boundary.
- `blockcraft-input.md` — documents the adapter/planner/executor flow, compatibility boundary, fail-closed rules, IME dispatch, and virtualization constraint.

### Behavior Changes

- Equivalent model selections now choose the same edit semantics across `beforeInput`, keydown fallback, deletion, Enter, and composition startup.
- Stale IDs, invalid text slices/boundary indexes, unsupported endpoint combinations, and live blocks that no longer match a plan fail closed before native DOM writes.
- Cross-column tail preservation, structural IME undo groups, table rectangles, gap materialization, and boundary replacement retain their existing externally visible behavior.
- Planning reads model IDs/ancestry/children/text lengths only; block components are resolved immediately before execution and DOM is used only for focus/projection adapters.
- Ordinary text keydown and ordinary text Backspace/Delete skip the structural planner through an O(1) endpoint-type gate, so the new boundary does not add model-tree work to those hot paths.

### Migration Recipe

No application migration is required and no exported API was added or removed. Existing callers may continue using the deprecated `INormalizedRange` overload where already supported, but new code should pass/read current `BlockSelection` points. The package version remains unchanged until an explicit release decision.

### v?.?.? - 2026-07-14 (minor) — programmatic selection writes are model-first

**Severity**: minor

**What changed**: `SelectionManager` now resolves endpoint order and nearest common ancestry from the BlockCraft model tree instead of DOM `compareDocumentPosition()`. All programmatic selection writers canonicalize current or deprecated point shapes, publish the canonical `BlockSelection` synchronously, and only then project it to a native DOM `Range`. This includes `setSelection()`, `setCursorAt()`, `extendTo()`, editable block cursor helpers, whole-block selection, gap cursors, table-cell selection, and replay. Model-only table-cell selections still clear the native Range, while gap projection keeps its delayed filler-readiness retry.

**Why**: A programmatic DOM-first write left a timing window where Input, IME, toolbar, and undo code could still read the previous model selection until a browser-specific `selectionchange` arrived. DOM ordering also made model direction depend on rendered host nodes. One model-first commit invariant removes that drift and gives future input/undo convergence a stable selection primitive.

**Affected ai-skills files**:

- `blockcraft.md` — Quick Reference documents synchronous programmatic writes and model-tree ordering.
- `blockcraft-selection.md` — documents `SelectionPositionResolver`, canonicalization, and the unified commit path.

### Behavior Changes

- `setSelection()`, `setCursorAt()`, `extendTo()`, `setCursorAtBlock()`, and `selectOrSetCursorAtBlock()` expose the updated `doc.selection.value` before returning when they target editable content.
- Existing `selectBlock()`, `setGapCursor()`, `setTableCellSelection()`, and replay paths now share the same validation, focus, suppression, and projection ordering.
- Deprecated `index/length` range inputs preserve their exact end-offset semantics and normalize to forward document order. Current `ISelectionPoint` inputs and replay retain anchor/head direction.
- Live block IDs whose parent/child chain is disconnected or inconsistent fail closed instead of deriving order from coincidental DOM placement.
- DOM projection failures clear the canonical selection and native ranges after logging, rather than leaving a partially committed model/DOM pair.

### Migration Recipe

No call-site migration is required. Code that waited for a native `selectionchange` only to read back a programmatic selection can now read `doc.selection.value` immediately after the write. The package version remains unchanged until an explicit release decision.

### v?.?.? - 2026-07-13 (patch) — DOM selection recalculation uses semantic scopes

**Severity**: patch

**What changed**: `IBlockSchemaOptions.metadata.selectionScope` now lets block schemas declare semantic selection scopes (`document`, `table`, `columns`, `container`, or `transparent`). `SelectionManager.recalculate()` resolves `SelectionScope` from that schema metadata when a native DOM range normalizes to endpoints with different physical parent blocks. Ranges are kept when both endpoints belong to the same scope. When native drag crosses a closed scope, the internal endpoint is projected to the scope block's parent `boundary` point, so the scope block is selected as a whole instead of collapsing the entire range. Built-in schemas declare `root → document`, `table → table`, `columns → columns`, `callout → container`, and `mermaid` / `mermaid-textarea → transparent`. `root.id` is the topmost document scope and the `commonParent` for top-level child-list operations. Whole-block `selected` and collapsed `gap` points still belong to the selected block's parent domain, so selecting a table/callout/columns block as a root child keeps the existing block-selection behavior. `SelectionScopePolicy` centralizes scope-owned text input and generic selected-class behavior: `columns` is model-first for text `beforeInput`, preserves the end-column tail, and paints endpoint text blocks only; `table` also paints endpoint text blocks only for text-shaped fallback ranges; document-scope text ranges paint endpoint text blocks plus fully covered middle groups from `queryBlocksThroughPathDeeply`, so transparent endpoint ancestors are not marked as whole-block selected. `RootBlockComponent` stops starting its block-level pointerleave selection chain when the mouse selection starts inside an editable block, so native text drag ranges can reach the scope resolver instead of being promoted to parent block selection first. `FloatTextToolbarPlugin` ignores table-cell rectangles and cross-cell text-shaped fallback ranges so table rows are not styled as block selections.

**Why**: The previous same-physical-parent guard blocked legitimate structured selections, especially text selections across columns, while still not expressing why table/callout internals must not merge with outside root text. A semantic scope layer gives selection, input, and future deletion semantics a single domain boundary. Reading that boundary from schema metadata keeps the selection module from hard-coding individual flavours such as `columns`, `table-row`, or `table-cell`; non-scope blocks stay transparent and inherit the nearest configured scope's behavior.

**Affected ai-skills files**:

- `blockcraft.md` — Quick Reference documents the semantic scope guard.
- `blockcraft-block.md` — documents the `metadata.selectionScope` schema field.
- `blockcraft-selection.md` — documents `selection/scope.ts`, scope rules, and the new recalculation guard.
- `blockcraft-input.md` — documents cross-column text replacement / IME semantics.
- `blockcraft-plugins-formatting.md` — documents FloatTextToolbarPlugin's table-cell selection guard.

### New Internal APIs

- `BlockSelectionScopeKind` and `BlockSelectionScopeMetadata` are exported from the block schema layer for schema metadata typing.
- `IBlockSchemaOptions.metadata.selectionScope?: BlockSelectionScopeMetadata` declares the semantic scope owned by a block schema.
- `SelectionScopePolicy` describes scope-owned `beforeInput`, cross-text-tail, and selected-class behavior.
- `getSelectionScopePolicy(scope)`, `resolveSelectionScopeForBlock(...)`, `resolveSelectionScopeForBlockId(...)`, and `resolveSelectionScopePolicyForBlockId(...)` let framework modules derive behavior from the semantic scope instead of testing block flavours locally.

### Behavior Changes

- Native DOM selections whose endpoints are in different columns of the same `columns` block can now normalize into a `BlockSelection` with `commonParent` set to the `columns` block.
- Native DOM selections from `mermaid-textarea` to surrounding root text can now normalize into a document-level `BlockSelection` whose `commonParent` is `root.id`.
- Native DOM selections from table/callout/columns internals to outside root content project the internal endpoint to the table/callout/columns block's parent boundary, selecting that scope block as a whole instead of letting native selection reset anchor/focus inside the closed scope.
- Document-scope text selections that start or end inside a transparent container no longer apply generic `.selected` styling to that endpoint ancestor container; only the endpoint text blocks and fully covered middle groups are marked.
- Dragging from editable text no longer triggers root's block-level pointerleave promotion, so cross-column text selection is not interrupted before `selectionchange`.
- Typing, deleting, or IME over a text range whose scope policy preserves text tails (`columns`) no longer merges the surviving end-column text tail into the start-column text block. Fully covered intermediate column/block content is still removed according to the selected range.
- Model-owned table-cell rectangle selections and cross-cell text-shaped fallback ranges no longer open the floating rich-text toolbar or mark table-row containers through generic `.selected` painting.

### Migration Recipe

No application migration is required for built-in blocks. Custom block schemas that want closed selection behavior should declare `metadata.selectionScope: 'container'` (or a more specific built-in kind such as `columns` / `table` when matching those semantics). Blocks that should participate in the surrounding scope should omit the field or set `selectionScope: 'transparent'`. Plugins that inspect `selection.commonParent` should treat it as the operation host for cross-parent selections, not always the nearest DOM/common ancestor. At the document fallback level this host is still `root.id`; that does not mean root is a closed semantic scope. Plugins that need to know table rectangles should continue using `selection.getTableCellSelection()`.

### v?.?.? - 2026-07-12 (patch) — IME structural edits undo atomically

**Severity**: patch

**What changed**: `InputTransformer` now wraps IME flows that materialize or delete blocks at `compositionStart` in a `DocUndoManager` capture group that remains open until `compositionEnd` commits the final text. `DocUndoManager` can temporarily force multiple tracked Yjs transactions into one undo item regardless of elapsed wall time, then restores the normal capture timeout and stops capturing so the next user action stays separate.

**Why**: Yjs' default `captureTimeout` can split a single IME intent when the user spends longer than the merge window in the input method. For selected non-editable blocks and other structural IME paths, that meant undo could restore only the text commit or only the structural replacement, leaving the restored model selection and native DOM selection out of sync.

**Affected ai-skills files**:

- `blockcraft-input.md` — documents IME capture groups for structural materialization paths.
- `blockcraft-data.md` — documents `DocUndoManager` capture groups over multi-transaction input primitives.

### Behavior Changes

- IME over gap, boundary, table-cell, whole-block selected, and mixed cross-block selections now undoes as one user action even if composition lasts longer than Yjs' normal `captureTimeout`.
- Undo after such IME input restores the pre-input selection snapshot attached to the structural edit, instead of letting the later text commit create a separate undo item with a caret inside the replacement paragraph.
- A new `compositionStart` closes any leftover IME capture group before starting another session, preventing an interrupted composition from merging unrelated future edits.

### Migration Recipe

No application migration is required. Plugins implementing comparable multi-transaction IME/input primitives should use existing editor mutation APIs and avoid manually splitting one user intent into independent undo items.

### v?.?.? - 2026-07-07 (patch) — IME composition aborts stale selections safely

**Severity**: patch

**What changed**: `InputTransformer` now treats a composition selection that still points at removed blocks as a fail-closed IME startup. It tries the existing composition selection recovery once; if no live model-backed insertion point exists, it prevents default, clears the selection, marks the pending composition as aborted, and consumes the matching `compositionEnd` without committing text. `CompositionEventState.getFallbackPoint()` returns `null` instead of throwing if a recalculated selection becomes stale.

**Why**: IME events can arrive while undo, block deletion, table/cell selection, or browser selectionchange has left a short-lived stale `BlockSelection`. Throwing from lazy `firstBlock` / `lastBlock` reads leaves the editor in a repeated `Block not found` state. Aborting the single invalid composition keeps Yjs authoritative and avoids committing native IME text into the wrong block.

**Affected ai-skills files**:

- `blockcraft-input.md` — documents stale composition selection abort behavior.

### Behavior Changes

- `compositionStart` over an unrecoverable stale selection clears the editor selection and aborts the pending composition instead of throwing.
- The matching `compositionEnd` exits without reading `compositionState` or writing text.
- `compositionEnd` with no resolved commit point exits without throwing `Invalid inputRange`.

### Migration Recipe

No application migration is required. Downstream code that intentionally expected IME `BlockCraftError`s for stale selections should instead treat this as dropped browser input and observe normal selection/input state.

### v?.?.? - 2026-07-08 (patch) — whole-block selection and gap-block Shift+Arrow are model-first

**Severity**: patch

**What changed**: `SelectionManager.selectBlock()` now writes the canonical `BlockSelection` synchronously before applying the derived native DOM `Range`. Programmatic DOM range application for model-first selection paths briefly suppresses native `selectionchange`, and new-format `replay(ISelectionJSON)` derives the native DOM Range from document-ordered `start/end` while preserving anchor/head direction in the model. `selectAllChildren()` is now model-first too: editable blocks replay a full text range, container/root blocks with children replay a `[boundary(0), boundary(childrenLength)]` range, and only void/empty blocks fall back to whole-block `selected`. Ctrl+A now treats a full editable text range, full container boundary range, or explicit whole-block selection as already covering the current block's content and climbs to `selectAllChildren(parent)`, while partial container boundary ranges expand inside the current container first. Shift+Arrow extension that crosses into a void/container block now replays a parent `boundary` endpoint, and Shift+Arrow leaving a container from its first/last child maps the moving endpoint to the container's boundary in its parent instead of promoting the container to whole-block `selected`. Boundary DOM range construction prefers the adjacent block's leading/trailing gap text anchor when one exists, instead of using native `Selection.extend(hostElement, ...)` or a whole-block `selected` endpoint for range extension; non-collapsed cross-block gap anchors and void/container chrome endpoints now normalize back to the corresponding parent boundary point. Existing non-collapsed text anchors remain text points, with `InputTransformer` handling supported mixed `text + boundary` replacement and IME materialization. `SelectionSelectedManager` no longer writes the legacy root `.all-selected` class; consumers should use `BlockSelection.isAllSelected` or block-level `.selected` classes instead. `AttachmentExtensionPlugin` no longer fakes `.selected` on attachment blocks while the rename input is focused; it uses `.bc-attachment-renaming` for that private visual state and restores the real model selection on close. `TableBlockComponent` now paints rectangular cell selection with `.bc-table-cell-selected` instead of reusing the generic `.selected` class on `td.table-cell-block`.

**Why**: Safari/WebKit can reinterpret a callout/highlight/container host range as internal child text or boundary endpoints when the browser fires a delayed `selectionchange`. That could make undo restore the callout's internal content selection instead of the selected block, and could make Shift+Arrow selection shrink or stop when crossing into a container block. Boundary endpoints keep the moving Shift+Arrow endpoint as a document-position range, while gap anchors keep the native DOM endpoints out of the container's editable children. Keeping existing text anchors avoids a visual/model split where the browser paints only a container selection but input deletes additional text below it.

**Affected ai-skills files**:

- `blockcraft.md` — Quick Reference notes that `selectBlock()` updates `doc.selection.value` synchronously.
- `blockcraft-selection.md` — documents model-first whole-block selection, boundary-backed Shift+Arrow over gap blocks, and short native selectionchange suppression for derived DOM ranges.
- `blockcraft-input.md` — documents Yjs-owned replacement and IME handling for supported mixed `text + boundary` ranges.
- `blockcraft-plugins-toolbar.md` — documents AttachmentExtensionPlugin rename-mode visual class ownership.
- `blockcraft-plugins-inline.md` — documents the private table cell rectangle class used by `TableBlockComponent`.

### Behavior Changes

- Code that calls `doc.selection.selectBlock(block)` can read `doc.selection.value` immediately after the call. The value is the whole-block selected model state before the browser native Selection view catches up.
- Code that calls `doc.selection.selectAllChildren(block)` can read `doc.selection.value` immediately after the call. For editable blocks, the value is a full text range. For container/root blocks with children, the value is a boundary range over direct children instead of a whole-block selected endpoint.
- Repeated Ctrl+A climbs by model coverage: partial editable text selects the full text, full editable text selects parent content, partial container boundary ranges expand to the current container's children, and full container boundary or explicit whole-block selections climb to parent content. Table-cell text still promotes to model table-cell selection before whole-table selection.
- The editor no longer adds `.all-selected` to the root host for whole-block selected ranges. External code should read `doc.selection.value?.isAllSelected` for state and style the actual selected blocks through `.selected`.
- Attachment rename mode no longer adds `.selected` directly while the rename overlay input owns focus. Theme/custom CSS that intentionally styled the rename-active attachment through `.attachment-block.selected` should also target `.attachment-block.bc-attachment-renaming`.
- Table rectangular cell selection no longer adds `.selected` to `td.table-cell-block`; it uses `.bc-table-cell-selected`. Whole-table block selection still uses `.table-block.selected` through the normal `SelectionManager` path.
- Programmatic whole-block selection is less browser-dependent around container/callout blocks. A delayed native `selectionchange` caused by applying the derived DOM Range should not overwrite the canonical model selection.
- Shift+Arrow crossing from text or a gap cursor into a void/container block now extends the moving endpoint with parent `{type: 'boundary', index}` points. Shift+Arrow leaving a container from its first or last child does the same at the container's parent boundary instead of turning the container into a whole-block `selected` endpoint. Continued Shift+Arrow extension advances from the model `head` instead of the browser native `Selection.focusNode`, so replayed backward ranges keep growing from the upper edge instead of shrinking from the lower text endpoint. Collapsed starts can still materialize structural boundary ranges, but existing non-collapsed text anchors stay text points so the visible text extent remains represented in the model. The DOM view for boundary endpoints prefers the target block's gap text node, so Safari has a stable native anchor; if a later `selectionchange` reads that cross-block gap anchor or void/container chrome endpoint back, it normalizes to the same parent boundary point instead of a whole-block `selected` endpoint. Same-block leading→trailing gap/chrome ranges still represent explicit whole-block selection.
- Typing, Backspace/Delete fallback, Enter, and IME over supported mixed `text + boundary` selections stay in the Yjs-owned input path and keep the caret/composition on the surviving editable text endpoint instead of blurring.
- IME over cross-block text selections now also collapses the live model/native selection to the surviving text endpoint after undo snapshot capture but before deleting covered blocks, so composition commits into the retained `Y.Text` even when a container/highlight block is inside the selected range.
- No migration is required for normal consumers. Tests that waited for native `selectionchange` after `selectBlock()` should assert the synchronous model selection instead.

### v?.?.? - 2026-07-07 (patch) — stale selections clear before reads and broadcasts

**Severity**: patch

**What changed**: `SelectionManager` now validates a `BlockSelection`'s lazy block references before applying/broadcasting it through `selectionChange$` and before returning `doc.selection.value`. If undo/replay or structural edits leave a selection pointing at deleted blocks, the manager clears it to `null` instead of letting consumers read `firstBlock` / `lastBlock` and throw `Block not found`.

**Why**: Table focus UI, selected-class painting, toolbars, and other selection subscribers all consume the same canonical selection stream. Centralizing the stale-selection guard prevents each subscriber from needing its own `try/catch` around lazy block access after undo/redo.

**Affected ai-skills files**:

- `blockcraft.md` — notes that stale block refs are cleared before `selectionChange$` emit and `doc.selection.value` read.
- `blockcraft-selection.md` — documents the selection liveness guard in the lifecycle, value getter, and observer API.

### Behavior Changes

- Invalid replay/undo selections that reference missing blocks now clear to `null` before selection subscribers run or when `doc.selection.value` is read. No public API shape changed; consumers that already handle `null` selections need no migration.

### v?.?.? - 2026-07-06 (patch) — mixed whole-block/text IME input collapses before deletion

**Severity**: patch

**What changed**: `InputTransformer` now handles mixed selections such as `{ anchor: selected block, head: text offset }` during IME startup by capturing the undo snapshot first, collapsing the live model/native selection to the surviving editable text endpoint before deleting whole-block endpoints, then starting composition there. The same destructive replace helper now avoids exposing a dangling selected block to sync observers while keeping the native IME target focused.

**Why**: IME over a selection that starts on a whole block and ends inside text could delete the selected block while `doc.selection.value` still pointed at it. Synchronous observers and subsequent editing/undo could then read a stale block id, causing repeated `block not found`-style failures.

**Affected ai-skills files**:

- `blockcraft-input.md` — documents mixed whole-block/text input and IME replacement behavior.

### Behavior Changes

- IME and text replacement over mixed whole-block/text ranges now stay in the controlled Yjs input path and keep focus on the surviving text endpoint instead of leaving a stale selection that points at a deleted block.
- No external API shape changed; no migration is required for normal consumers.

### v?.?.? - 2026-07-06 (patch) — selection replay and undo snapshots use anchor/head model

**Severity**: patch

**What changed**: `SelectionManager.replay(ISelectionJSON)` now updates the canonical `BlockSelection` synchronously before applying the derived native DOM Range. `DocUndoManager` now captures and restores selection snapshots as anchor/head model points instead of legacy `from/to`, preserving text selection direction, gap side, boundary indexes, and table-cell anchor/head intent during undo/redo.

**Why**: undo/redo and programmatic replay need a stable model selection immediately after restore. Relying on a later browser `selectionchange` can leave `doc.selection.value` stale or null, and legacy `from/to` snapshots lose direction-sensitive intent for backward text selections and rectangular table selections.

**Affected ai-skills files**:

- `blockcraft-selection.md` — documents synchronous new-format replay and anchor/head undo snapshots.
- `blockcraft.md` — Quick Reference notes that `replay(ISelectionJSON)` updates `doc.selection.value` synchronously.

### Behavior Changes

- Code that calls `doc.selection.replay(savedSelectionJson)` with the new `ISelectionJSON` shape can read `doc.selection.value` immediately after the call. The browser native `Selection` remains a derived view and may still be absent for model-only table-cell selections.
- Undo/redo restores anchor/head direction for supported selection point types instead of normalizing snapshots to document-ordered legacy `from/to`.

### v?.?.? - 2026-07-06 (patch) — IME composition anchors are captured from the accepted model target

**Severity**: patch

**What changed**: `InputTransformer` now starts `CompositionSession` directly from the accepted model text point or from the paragraph it materializes for gap, boundary, table-cell, and selected renderUnit IME input. `selection.recalculate()` can still run after materialization to settle local UI, but the composition commit anchor no longer depends on that DOM-derived result. Active composing `beforeinput` target ranges no longer retarget the session anchor.

**Why**: during IME startup, browsers can temporarily clear or move the native DOM selection, especially around model-only table-cell selections and gap/boundary materialization. Re-reading DOM selection after the editor already knows the intended target could retarget or drop the composition. Capturing from the model/materialized block keeps the commit in Y.Text control flow.

**Affected ai-skills files**:

- `blockcraft-input.md` — documents the compositionStart model-anchor rule and the reduced role of `selection.recalculate()` during IME startup.

### Behavior Changes

- IME composition over text, gap, boundary, table-cell, and selected renderUnit targets commits to the model target accepted at `compositionStart`, even if a follow-up DOM selection recalculation or composing `beforeinput` target range returns `null` or a stale range during browser IME startup.

### v?.?.? - 2026-07-06 (patch) — table-cell selections no longer expose DOM range geometry

**Severity**: patch

**What changed**: `SelectionManager.getSelectionRect()` and `getSelectionRects()` now return `null` for model-owned table-cell selections. Table-cell selections still round-trip through `BlockSelection.getTableCellSelection()`, `setTableCellSelection()`, replay, clipboard/input handlers, and `createFakeRange()`.

**Why**: a rectangular table selection is model-owned and the browser native range is intentionally cleared. Exposing a synthetic DOM Range from `getSelectionRect(s)` let unrelated toolbar/overlay code treat table-cell selections as DOM-backed text/block selections, which could resurrect floating text UI or derive misleading geometry.

**Affected ai-skills files**:

- `blockcraft-selection.md` — documents that table-cell selections are rectless/model-only for geometry APIs.
- `blockcraft.md` — Quick Reference notes that `getSelectionRect(s)` returns `null` for table-cell selections.

### Behavior Changes

- Plugins that position UI from `doc.selection.getSelectionRect()` or `getSelectionRects()` must handle `null` for table-cell selections. Use `selection.getTableCellSelection()` plus table component APIs, or `doc.selection.createFakeRange(selection)`, when table-specific visual feedback is needed.

### v?.?.? - 2026-07-06 (patch) — gap cursor uses a text-only native caret anchor

**Severity**: patch

**What changed**: `createBlockGapSpace()` now creates each block gap filler with only a zero-width text node, and `SelectionManager` places collapsed gap DOM ranges inside that text node instead of at the filler span boundary. The previous filler `<br>` is removed. The selection model is unchanged: gap selections are still represented as `{ blockId, type: 'gap', side }`, and `getBlockGapCaretSpan()` still returns the visual filler span for geometry.

**Why**: Safari/WebKit does not reliably paint a native caret for a collapsed range at `(fillerSpan, 0)` when the editable filler behaves like an empty span. Anchoring the range in a real text node keeps the native caret path visible without reintroducing a CSS fake cursor; removing `<br>` keeps the filler DOM shape single-purpose.

**Affected ai-skills files**:

- `blockcraft-selection.md` — documented the text-only gap filler and zero-width text-node anchor.
- `blockcraft.md` — Quick Reference notes that gap DOM ranges anchor inside the filler text node for WebKit caret visibility.

### Behavior Changes

- The DOM shape of internal block gap fillers changes from span + `<br>` to span + zero-width text node. Code should continue reading the `BlockSelection` model instead of depending on `document.getSelection().anchorNode` being the filler span itself.
- No migration is required for normal `doc.selection.setGapCursor()`, input, keyboard, clipboard, or undo/redo usage.

### v?.?.? - 2026-07-03 (minor) — table-cell 选区点与表格矩形选区模型化

**Severity**: minor

**What changed**: the selection point union now includes `ITableCellSelectionPoint { blockId, type: 'table-cell', tableId, block }`. `SelectionManager.setTableCellSelection(table, anchorCell, headCell?, scrollIntoView?)` stores a model-owned rectangular table selection synchronously, focuses the editor host, clears the browser native range, and lets `TableBlockComponent` paint the selected cells. `BlockSelection.getTableCellSelection()` exposes `{ tableId, anchorCellId, headCellId }`. Selection-sourced events for table-cell model selections now route from the anchor/head cells before bubbling to rows/table/root. `TableBlockBinding` now reads the table-cell model selection for copy/cut/paste/delete/arrow navigation before falling back to explicit table-owned row/column/cell coordinates. `InputTransformer` also recognizes table-cell selections for typing, printable keydown fallback, Enter, Backspace/Delete fallback, and IME materialization. Undo/redo snapshots preserve `blockId + tableId` and replay the table-cell model selection when both still exist.

**Why**: table cell selection is rectangular and cannot be represented safely by DOM Range endpoints or a single block selection. Modeling the rectangle in `BlockSelection` gives input, clipboard, deletion, and undo/redo a stable source of truth while keeping the browser selection as a derived/optional view.

**Affected ai-skills files**:

- `blockcraft-selection.md` — documented `ITableCellSelectionPoint`, JSON shape, `getTableCellSelection()`, `setTableCellSelection()`, model-only replay, and undo/redo behavior
- `blockcraft-input.md` — documented table-cell rectangle input, delete, Enter, and IME materialization semantics
- `blockcraft-plugins-inline.md` — documented TableBlockBinding's table-cell model selection flow and fallback to explicit coordinates
- `blockcraft-event.md` — documented table-cell model selection event scope routing from anchor/head cells
- `blockcraft.md` — Quick Reference now lists `table-cell` selection points and `setTableCellSelection()`

### New APIs / Features

- `ITableCellSelectionPoint { blockId, type: 'table-cell', tableId, block }` — a new selection endpoint variant for table-cell rectangles.
- `ISelectionPointJSON` accepts `{ blockId, type: 'table-cell', tableId }`.
- `BlockSelection.getTableCellSelection(): { tableId: string; anchorCellId: string; headCellId: string } | null`.
- `doc.selection.setTableCellSelection(table, anchorCell, headCell?, scrollIntoView?)`.

### Behavior Changes

- Drag-selecting multiple table cells now writes a model table-cell selection instead of selecting only the anchor cell as a whole block.
- Replaying table-cell JSON restores the model selection without constructing a native DOM Range.
- Empty native `selectionchange` events caused by clearing the browser range no longer clear a model-owned table-cell selection while the editor host keeps focus, so undo/redo can restore the rectangle reliably.
- `doc.selection.getSelectedText()` for a table-cell rectangle returns selected cell text as tab/newline-separated table text.
- `doc.selection.createFakeRange(selection)` now paints model-owned table-cell selections as a border-only focus ring on the anchor cell instead of rendering the full rectangle.
- Table copy/cut/paste/delete paths prefer table-cell model coordinates before fallback table component coordinates.
- Keydown events over model table-cell selections route from the anchor/head cells, so `{flavour: 'table-cell'}` and `{flavour: 'table'}` handlers still run when the browser native Selection has no focus node.
- Arrow over a model table-cell selection moves/collapses to the adjacent visible cell; Shift+Arrow keeps the anchor and extends the head. Boundary arrows are consumed and keep the model selection unchanged.
- Typing or printable keydown over a table-cell rectangle clears selected visible cells, inserts text into the anchor cell's fresh paragraph, and moves the caret after the inserted text.
- IME over a table-cell rectangle clears selected visible cells, materializes a fresh empty paragraph in the anchor cell, and starts `CompositionSession` there so commit writes to `Y.Text`.
- Backspace/Delete fallback over a table-cell rectangle clears selected visible cells and restores the model table-cell rectangle; Enter clears selected visible cells and places the caret in the anchor cell.

### Migration Recipe

Consumers with exhaustive `switch (point.type)` logic must add a `table-cell` branch:

```typescript
if (selection.start.type === "table-cell") {
  const cell = selection.start.block;
  const tableId = selection.start.tableId;
  const rectangle = selection.getTableCellSelection();
}
```

Plugins that previously inferred table rectangles from `selection.firstBlock` should prefer `selection.getTableCellSelection()` and derive coordinates from the owning table.

### v?.?.? - 2026-07-03 (minor) — 表格显式矩形选区删除

**Severity**: minor

**What changed**: `TableBlockComponent` now exposes `getExplicitSelectedCoordinates()`, which returns only an active table-structure selection (dragged cell rectangle, row range, or column range) and never falls back to the current cursor / first cell. `TableBlockBinding` uses that explicit rectangle for Delete/Backspace before considering the legacy single-cell block-selection fallback.

**Why**: table cell selection is rectangular, while the generic `BlockSelection` can still point only at the anchor cell or an inner paragraph. The old Delete/Backspace path could therefore clear only the first cell when the visual table rectangle was selected. Preferring the table-owned rectangle keeps the data mutation aligned with the user's selected cells without treating DOM classes as the source of truth.

**Affected ai-skills files**:

- `blockcraft-plugins-inline.md` — documented TableBlockBinding's explicit rectangle delete behavior and the related table component API
- `blockcraft.md` — updated the plugin quick reference for TableBlockBinding

### New APIs / Features

- `TableBlockComponent.getExplicitSelectedCoordinates(): TableCellsSelection | null` returns the active cell/row/column rectangle only.

### Behavior Changes

- Delete/Backspace over an explicit table cell rectangle clears every cell in that rectangle.
- Plain text deletion inside a table cell is still left to `InputTransformer` when no explicit table rectangle is active.

### Migration Recipe

No code migration required for normal consumers. Plugins that need to distinguish a real table rectangle from the current cursor cell should use `getExplicitSelectedCoordinates()` instead of `getSelectedCoordinates()`.

### v?.?.? - 2026-07-03 (minor) — boundary 选区点与容器边界归一化

**Severity**: minor

**What changed**: the selection point union now includes `IBoundarySelectionPoint { blockId, type: 'boundary', index, block }`, representing a document-tree child boundary inside a container/root block. Non-collapsed DOM range endpoints that land on a container/root block host, a wrapper around its children container, or its `.children-render-container` now normalize to boundary points instead of lossy text or whole-block selected points. `SelectionManager.setSelection()` / `replay()` can build DOM Ranges from boundary JSON, `SelectedManager` paints covered child blocks, `FakeRange` renders covered child blocks, and `DocUndoManager` stores boundary indexes as Yjs relative positions over the parent children array. `InputTransformer` can now structurally edit same-container boundary ranges in renderUnit containers that accept paragraphs.

**Why**: browsers often paint selections whose endpoints sit on wrapper elements around nested editable children, especially in callout/container blocks. Treating those endpoints as whole-container `selected` points could mix a container point with child text points and then fail the parent guard; mapping them to text points made the selection controllable, but erased the fact that the user selected a child-list boundary. Boundary points give BlockCraft a ProseMirror-like model position for container content while keeping DOM as a derived view.

**Affected ai-skills files**:

- `blockcraft-selection.md` — documented `IBoundarySelectionPoint`, boundary JSON, normalization, replay, fake range, undo/redo, and structural input constraints
- `blockcraft-input.md` — documented structural input / IME behavior for same-container boundary selections
- `blockcraft.md` — Quick Reference notes that container-boundary DOM endpoints normalize to boundary points

### New APIs / Features

- `IBoundarySelectionPoint { blockId, type: 'boundary', index, block }` — a new selection endpoint variant. `blockId` is the owning container/root block; `index` is the child boundary position.
- `ISelectionPointJSON` accepts `{ blockId, type: 'boundary', index }`.
- `BlockSelection.getBoundarySelectedChildIds(): string[] | null` returns direct child ids covered by a same-container boundary range.

### Behavior Changes

- Drag or browser-created selections that start/end on a container block's child wrapper can now become boundary-to-boundary selections instead of collapsing to `null` or degrading to descendant text endpoints.
- `doc.selection.getSelectedText()` for a boundary range returns covered child block text joined by newlines.
- `createFakeRange()` and selected CSS painting cover the selected child blocks for same-container boundary ranges.
- Same-container boundary selections inside renderUnit containers that accept paragraphs are now Yjs-controlled for input: typing / printable keydown replaces the covered children with one paragraph, IME first materializes an empty paragraph before `CompositionSession` starts, Backspace/Delete delete the covered children, and Enter replaces them with an empty paragraph.
- Boundary selections in containers that cannot safely host paragraphs remain fail-closed: input prevents default and clears the editor selection instead of allowing browser-native DOM mutation.
- Collapsed selections on non-editable block hosts are unchanged; they still normalize as whole-block/gap-style block selections where applicable.

### Migration Recipe

Consumers with exhaustive `switch (point.type)` logic must add a `boundary` branch:

```typescript
if (selection.start.type === "boundary") {
  const container = selection.start.block;
  const index = selection.start.index;
}
```

Downstream tests that asserted container-wrapper selections were rejected or normalized to descendant text endpoints should update expectations to boundary points.

### v?.?.? - 2026-07-02 (patch) — 未识别选区输入 fail-closed

**Severity**: patch

**What changed**: selection-sourced events now still run global handlers when `doc.selection.value` is `null`. `InputTransformer` uses that path to fail closed: if editor-root `beforeInput` cannot be resolved from either the live model selection or `beforeinput.getTargetRanges()`, it prevents the native browser mutation and clears the editor selection. IME follows the same rule: `compositionStart` tries to recover a model selection, refuses to start `CompositionSession` if recovery fails, and composing `beforeInput` is prevented when no active session owns it.

**Why**: browsers can paint complex native selections across container blocks / nested editable children that BlockCraft cannot yet express safely. Letting input proceed in that state mutates DOM outside Yjs, creating phantom content and selection drift. Failing closed keeps DOM and Yjs consistent while the richer container-selection model is being built.

**Affected ai-skills files**:

- `blockcraft-input.md` — documented the fail-closed input guard and IME behavior
- `blockcraft-event.md` — documented global handler dispatch when selection-sourced events have no model selection

### Behavior Changes

- Global `@EventListen('beforeInput')` / composition handlers can now run even when `doc.selection.value` is `null`.
- Editor-root `beforeInput` with an un-normalizable selection now calls `preventDefault()` instead of silently returning and allowing browser-native DOM mutation.
- `compositionStart` without a recoverable model selection is rejected; a matching idle `compositionEnd` is ignored after `preventDefault()`.

### Migration Recipe

No code migration required. Plugins that register global selection-sourced handlers should tolerate `doc.selection.value === null`; this was already possible for defensive code, but those handlers may now be invoked in that state.

### v?.?.? - 2026-07-02 (patch) — gap 光标模型同步与 trailing filler 稳定性

**Severity**: patch

**What changed**: `SelectionManager.setGapCursor(block, side, scrollIntoView?)` now updates the canonical `BlockSelection` synchronously before applying the derived native DOM `Range`. The zero-gap helpers that resolve leading/trailing filler spans now enumerate direct gap children instead of relying on `:first-of-type` / `:last-of-type`, so an appended FakeRange cursor span no longer hides the trailing gap filler.

**Why**: gap 光标是 void/container 块旁输入、键盘导航、粘贴和 IME materialize 的共同入口。如果 programmatic gap cursor 只写 DOM，再等浏览器 `selectionchange` 回填模型，调用方会短暂读到旧 selection；而 FakeRange overlay 追加的普通 `span` 也可能让 trailing gap 查找失败。模型优先和直接 gap 枚举能让选区状态更接近 ProseMirror 的 state-first 语义。

**Affected ai-skills files**:

- `blockcraft-selection.md` — documented the model-first `setGapCursor()` flow
- `blockcraft.md` — Quick Reference notes that `setGapCursor()` updates `doc.selection.value` synchronously

### Behavior Changes

- `doc.selection.setGapCursor()` returns with `doc.selection.value` already set to a collapsed `{type: 'gap', side}` `BlockSelection`, and `selectionChange$` has already emitted that state.
- Trailing gap anchor/caret lookup remains correct when an unrelated sibling `span` (for example a FakeRange cursor overlay) is appended after the block's gap fillers.
- `doc.selection.getSelectedText()` returns `''` for a collapsed gap cursor instead of returning the adjacent block's text content.

### Migration Recipe

No code migration required. If downstream tests assumed `setGapCursor()` only updated the native DOM selection and waited for a later `selectionchange` event before reading `doc.selection.value`, update them to assert the synchronous gap state immediately after the call.

### v?.?.? - 2026-06-30 (patch) — OrderedBlockPlugin 父节点级自动重排

**Severity**: patch

**What changed**: `OrderedBlockPlugin` now recalculates ordered-list numbering by scanning the affected parent block's sibling sequence instead of only walking around the changed ordered block. Child insert/delete changes schedule the whole parent for renumbering; ordered block `depth` / `heading` / `start` prop changes schedule that block's parent. The scan groups counters by sibling `depth + heading`, honors explicit `start`, lets same-depth ordered blocks continue across non-ordered siblings, and clears deeper counters after returning to a shallower depth.

**Why**: The old local-neighborhood algorithm missed several user-visible cases: changing the `heading` on one ordered block could leave following ordered blocks with stale order values; nested ordered items could continue under the wrong parent after the sequence returned to a shallower depth; and deletion/insert cases depended too heavily on the immediate neighboring block. Parent-level scanning makes the plugin behave closer to how users expect continuous ordered blocks to sort themselves.

**Affected ai-skills files**:

- `blockcraft-plugins-block.md` — OrderedBlockPlugin behavior notes updated for parent-level renumbering

### Behavior Changes

- Changing an ordered block's `heading`, `depth`, or `start` now renumbers following ordered siblings in the same parent during the next scheduling tick. Previously the plugin could update only the local run around the changed block.
- Ordered numbering now groups by `depth + heading`: lower-level heading ordered blocks no longer split higher-level heading numbering, and same-depth/same-heading ordered blocks continue as one sequence.
- Same-depth ordered blocks continue across non-ordered siblings. Returning to a shallower depth clears deeper counters, so nested ordered numbering restarts below the next shallower item.
- A `start`-only prop change now uses a bounded local recalculation range and stops at the next explicit `start` for the same `depth + heading`. Child changes and `depth` / `heading` changes still use parent-level scanning because they can affect multiple numbering groups.
- No public API or configuration changes. Existing `new OrderedBlockPlugin()` usage stays unchanged.

### Migration Recipe

No code migration required. If downstream tests asserted exact stale `order` props after `heading` / `depth` edits, update those expectations to the corrected renumbered sequence.

### v?.?.? - 2026-06-30 (minor) — gap 光标模型与边界场景（粘贴、undo side）

**Severity**: minor

**What changed**: 选区系统新增第三种点类型 `IGapSelectionPoint`（`type: 'gap'`），表示 **void 或容器块旁的折叠光标**（光标在块的左边界 `side: 'before'` 或右边界 `side: 'after'`）。它复用了 `BaseBlockComponent` 为非叶子 void/容器块挂载的 `contenteditable` gap **filler span**（`<span data-block-zero-space class="bc-block-gap"><br></span>`，由 `createBlockGapSpace()` 创建）：collapsed 原生 range 落在 leading filler → `gap-before`，落在 trailing filler → `gap-after`。光标定位走 `(fillerSpan, 0)`（`<br>` 之前），**由浏览器渲染真实的原生光标**（在卡片上方表示 `before`、下方表示 `after`），不再使用 CSS 伪元素假光标条。

gap 点在 `ISelectionPointJSON` 里新增可选字段 `side?: 'before' | 'after'`，并新增 `SelectionManager.setGapCursor(block, side, scrollIntoView?)` 公开方法。本次（P6）补齐两个边界场景：(1) 在 gap 处**粘贴**不再是 no-op，而是把剪贴板块作为兄弟插入到 gap 索引处（`before` = 当前块索引，`after` = 当前块索引 + 1），**保留**该 void/容器块（不替换）；(2) **undo/redo** 精确还原 gap 的 `side`，不再退化为整块 `selected` 快照。

**Why**: 语雀式编辑中，gap 光标是块间导航和输入的基本单位。在 void/容器块旁粘贴和撤销时，必须精确还原光标「在块前还是块后」的语义，否则会丢失插入位置或退化为整块选中。

**Affected ai-skills files**:

- `blockcraft-selection.md` — 新增 `IGapSelectionPoint` 类型说明、gap 光标机制小节、JSON 序列化（`side` 字段）说明、`setGapCursor` API、常见错误条目
- `blockcraft.md` — Quick Reference 选区小节新增 `gap` 点类型、`setGapCursor()` API 和 gap 类型收窄示例

### New APIs / Features

- `IGapSelectionPoint { blockId, type: 'gap', side: 'before' | 'after', block }` — 新的选区点类型；`ISelectionPoint` 联合类型从两种扩展为三种。
- `ISelectionPointJSON.side?: 'before' | 'after'` — gap 点序列化时携带侧向（`type === 'gap'` 时存在）。
- `doc.selection.setGapCursor(block, side, scrollIntoView?)` — 在 void/容器块旁设置折叠 gap 光标。
- 粘贴路径：在 gap 处同时接受 plain text 与 snapshot（内部格式 / web custom format / 有道云 / HTML adapter），统一作为兄弟块插入。

### Behavior Changes

- 粘贴到 gap 光标时：剪贴板块作为兄弟块插入到 gap 索引处，原 void/容器块保留（此前该场景是 no-op）。
- undo/redo 能精确恢复 gap 光标的 `side`；此前 gap 在 undo 快照里退化为 `selected`，丢失侧向信息。`toJSON()` / `replay()` 往返同样保持 `side` 字段。
- `toLegacyJSON()` 仍把 gap 降级为 lossy 的 `selected` 点（旧格式无法表达 gap）；新格式 `toJSON()` 不受影响。

### Migration Recipe

纯新增特性，向后兼容，现有代码无需改动。gap 选区点仅在以下场景自动或手动产生：

- 左右方向键导航 void/容器块（自动）
- 点击 void/容器块旁的空白区域（自动）
- undo/redo 还原 gap 光标（自动）
- 调用 `doc.selection.setGapCursor()`（手动）

消费者若想在 copy/paste 等事件处理里识别 gap：

```typescript
const sel = doc.selection.value;
if (sel && sel.start.type === "gap") {
  const { blockId, side } = sel.start; // side: 'before' | 'after'
  // 在 blockId 的 before/after 一侧进行操作
}
```

若要序列化选区并稍后还原（含 gap）：

```typescript
const json = selection.toJSON(); // start.type === 'gap' 时 json 含 side 字段
selection.replay(json); // 自动还原 gap 的 side
```

---

### v?.?.? - 2026-06-24 (minor) — Code block 支持用户颜色叠加；TextMarkerPlugin 新增 `colorOnlyFlavours`

**Severity**: minor

**What changed**: Code blocks (and the mermaid source block, which shares the same `CodeInlineRuntime`) now support user-applied color and background-color overlays on top of Shiki syntax highlighting. The new internal module `blocks/code-block/color-merge.ts` (`mergeColorOverShiki`, `deltaFingerprint`) merges model inline attributes `s:color` / `s:background` from `Y.Text` over Shiki token colors during the render pipeline of `CodeInlineRuntime`. Previously those attributes were ignored entirely. Colors persist natively in the Yjs document, survive collaboration and undo/redo, but are not exported to HTML or Markdown (external clipboard output remains plain text).

`TextMarkerPlugin` gains an optional second constructor parameter `colorOnlyFlavours?: BlockFlavour[]` (default `[]`). Flavours listed there pop the floating toolbar but show only the color picker (bold/italic/underline/strike hidden), backed by a new `@Input() colorOnly: boolean` on `TextMarkerComponent`. A flavour listed in both `markTextBlockFlavours` and `colorOnlyFlavours` is silently ignored in the color-only list.

The bundled `<editor>` component (`packages/editor/editor/editor.ts`) now registers `new TextMarkerPlugin([], ['code', 'mermaid-textarea'])` alongside the existing `FloatTextToolbarPlugin()`. Consumers using the pre-assembled editor component get a color toolbar on code blocks and mermaid source by default, with no overlap with the rich-text toolbar.

**Why**: Code blocks are marked `plainTextOnly`, so the existing `FloatTextToolbarPlugin` declined to format them. Users needed to color code spans (e.g., highlight a variable name) while keeping Shiki syntax highlighting. The `colorOnlyFlavours` extension point lets the host selectively enable color-only overlays on any plain-text block without exposing the full rich-text toolbar.

**Affected ai-skills files**:

- `blockcraft-plugins-toolbar.md` — 新增 TextMarkerPlugin 完整章节（`colorOnlyFlavours` 参数、`colorOnly` Input、使用示例）

### New APIs / Features

- `TextMarkerPlugin` constructor 2nd param: `colorOnlyFlavours?: BlockFlavour[] = []` — listed flavours show a color-only toolbar; mutually exclusive with `markTextBlockFlavours` (dupes silently skipped).
- `TextMarkerComponent` `@Input() colorOnly: boolean` — when `true`, hides bold/italic/underline/strike and renders only the color picker.
- Internal module `blocks/code-block/color-merge.ts`:
  - `mergeColorOverShiki(shikiDelta, modelDelta): Delta` — pure function; applies model `s:color` / `s:background` attrs over Shiki token colors.
  - `deltaFingerprint(delta): string` — content/attrs hash used for render memoization; now includes `s:background`.

### Behavior Changes

- `CodeInlineRuntime` now merges model `s:color` / `s:background` attrs over Shiki syntax colors at render time (affects both the code block and the mermaid source block, which share this runtime). Previously these attributes were stored in `Y.Text` but had no visual effect.
- The line-diff fingerprint (`deltaFingerprint`) now includes `s:background`, so background-color changes on code lines correctly invalidate the render cache.
- The bundled `<editor>` component now shows a color-only floating toolbar on code-block and mermaid-source text selections by default. Rich-text blocks are still served by `FloatTextToolbarPlugin` with no change.
- HTML/Markdown export and external clipboard continue to output plain text for code blocks — color attrs are native-doc-only and not serialized to external formats.

### Migration Recipe

纯新增，向后兼容。现有单参数 `new TextMarkerPlugin([...])` 调用零改动。

消费者自行组装编辑器（未使用捆绑 `<editor>` 组件）时，如需启用代码块颜色叠加：

```typescript
// before — code blocks get no color toolbar
new TextMarkerPlugin(["paragraph", "heading"]);

// after — add 'code' / 'mermaid-textarea' to colorOnlyFlavours; existing rich flavours unaffected
new TextMarkerPlugin(["paragraph", "heading"], ["code", "mermaid-textarea"]);
```

使用捆绑 `<editor>` 组件的消费者无需任何改动——升级即启用代码块颜色工具栏。

---

### v?.?.? - 2026-06-17 (minor) — MentionPlugin 新增 `onConfirm` 宿主认领钩子（确认时可不产生节点）

**What changed**: `MentionPluginConfig` 新增可选项 `onConfirm?: (data: IMentionData, ctx: MentionConfirmContext) => boolean | void`，并导出新接口 `MentionConfirmContext { block: EditableBlockComponent }`。确认 @ 选项时，插件在解析出 `@keyword` 范围后、插入 embed **之前**回调 `onConfirm`：返回 `true` 表示宿主已自行处理，插件只删除 `@keyword`（不插入 `{mention}` 节点、不补尾随空格，光标落在原 `@` 处）；返回假值或未配置则维持原有「替换为 `{mention}` embed + 空格」行为。纯新增、向后兼容。

**Why**: 协同场景下把「@人员」固化成 CRDT 同步的 mention 节点，会让每个打开文档的协作者都各自观察到该节点并重复执行副作用（cses 待办块「@人 → 加任务参与人」一度在 N 端各触发一次 `updateCollaborator` + 抢删同一节点）。本钩子让宿主把这类 mention 收敛成「只在点选这一端发生的副作用」，其余端通过各自领域的实时通道（如任务订阅）获知结果，而非通过文档节点。

**Affected ai-skills files**:

- `blockcraft-plugins-inline.md` — MentionPlugin 配置表新增 `onConfirm` 行 + Notes 说明宿主认领语义

### New APIs / Features

- `MentionPluginConfig.onConfirm?: (data, { block }) => boolean | void` — 确认拦截钩子；返回 `true` 时插件跳过 embed 插入，仅删除 `@keyword`
- 新增导出类型 `MentionConfirmContext`（`{ block: EditableBlockComponent }`）

### Migration Recipe

纯新增、可选，现有代码零改动。需要「@ 落地为宿主副作用而非节点」时：

```typescript
new MentionPlugin({
  panel,
  // 返回 true：插件删除 @keyword 但不插入 mention 节点，宿主自行处理（如加协作者）
  onConfirm: (data, { block }) =>
    block.flavour === "todo" &&
    (block as any).handleMentionConfirm?.(data) === true,
});
```

### Behavior Changes

- 仅当配置了 `onConfirm` 且其返回 `true` 时，确认产生的 delta 由「删 `@keyword` + 插 `{mention}` embed + 空格」变为「仅删 `@keyword`」。未配置或返回假值时，行为与改动前逐字节一致。

### v?.?.? - 2026-06-17 (minor) — `--bc-lh` 改为无单位行高比例（修复 WebKit CSS zoom 下行间重叠）

**What changed**: 主题 token `--bc-lh` 从写死的 px 长度 `24px` 改为**无单位行高比例** `1.5`（基准 `24 / 16`）。正文（`base.scss`）与各级标题（`heading-block.scss`）的 `line-height` 直接读 `var(--bc-lh)`（标题不再 `calc(var(--bc-lh) * N)`——无单位比例已对各自放大后的 `font-size` 生效）。少数把 `--bc-lh` 当「一行高度」px 用的地方改为 `calc(var(--bc-lh) * var(--bc-fs))`（attachment `__prefix` 高度、code-block 容器纵向 padding、code lang-list 行高/高度）。`base.scss` 的 `c-element[style*="font-size"]` 行高规则由硬编码 `1.5` 改为 `var(--bc-lh)`（DRY）。演示模式 `PresentationController` 改为把 `--bc-lh` 当无单位比例读写（`sourceLhRatio * lineHeightScale / fontScale`），最终视觉行高与旧实现完全等价。

**Why**: 表格全屏视图用 CSS `zoom` 缩放。实测 **WebKit / WKWebView（Tauri 桌面端、Safari）下 CSS `zoom` 只放大字号，不放大写死 px 的 `line-height`**（`getComputedStyle` 显示行高被除以 zoom 倍数，net 视觉行高恒定）——放大后字越来越大、行高纹丝不动，文字行逐渐重叠。Chromium 两者都缩放、无此问题。无单位比例随字号等比放大，跨引擎都正确，且与既有 `c-element[style*="font-size"] { line-height: 1.5 }`（v?.?.? 2026-06-15）同一思路、收敛为单一来源。zoom=1 时所有可见排版与改动前逐像素一致（已用 WKWebView 实测：正文/标题在 1×/2×/3× 比例恒为 1.5）。

**Affected ai-skills files**:

- `blockcraft-theme.md` — 「CSS Custom Properties」节新增 `--bc-lh` 无单位契约说明

### Behavior Changes

- 文档基准与标题行高现在随 `font-size` 等比缩放（无单位比例），在 CSS `zoom`（表格全屏）下不再重叠；视觉默认值不变（`16px × 1.5 = 24px`）。
- `--bc-lh` 现在是无单位数字。**下游若覆盖 `--bc-lh`，必须给无单位数字（如 `1.6`），不能再给 px 长度**——给 px 会让 `calc(var(--bc-lh) * var(--bc-fs))` 退化为非法的 `length × length`，导致 attachment 前缀 / code-block padding 等尺寸失效。这是本次唯一的破坏点；不覆盖此变量的消费者零影响。
- 演示模式（demo-presentation）的有效行高与块间距与改动前等价；`lineHeightScale` / `fontScale` 语义不变。

### Migration Recipe

仅当你在自定义主题里覆盖过 `--bc-lh`：

```scss
/* before — px 长度 */
:root {
  --bc-lh: 28px;
}

/* after — 无单位比例（28 / 16 ≈ 1.75） */
:root {
  --bc-lh: 1.75;
}

/* 若你曾依赖 var(--bc-lh) 作为「一行高度」的 px，改写为： */
.something {
  height: calc(var(--bc-lh) * var(--bc-fs));
}
```

### v?.?.? - 2026-06-16 (minor) — 有道云 HTML data-content 粘贴路径

**What changed**: 新增 `adapters/yne-adapter/youdao-html.ts` + `bulb-converter.ts`，从粘贴 HTML 的 `<article data-content="…">`（有道云 bulb JSON）解析高保真结构。解析在 **`HtmlAdapter.toBlockSnapshot` 内短路**（`isYoudaoHtml` 命中即走 bulb 解析，否则照常 HAST）——HTML→snapshot 全部归 Adapter 层，`ClipboardManager` 不再特判有道云。原因：WKWebView（Tauri）及部分浏览器会从 `paste` 事件剥离自定义剪贴板 MIME（`text/yne-json` / `text/yne-image-json`），导致原 `text/yne-json` 路径拿不到数据、回退到有损 HTML（附件变图片、行内 CSS 样式丢失）。bulb 数据嵌在 HTML 属性里不会被剥离，图片字节从可见 `<img data:base64>` 取。`resource.ts` 抽出共享 `buildImageSnapshot` / `buildAttachmentSnapshot`，两条有道云路径复用。附件异步重传留在 clipboard：转换器在 attachment snapshot 的 `meta` 打临时标记，`collectAndStripRehostMarkers` 在插入前收集并剥离（不写进 Yjs），插入后 `rehostYneAttachments` 重传。

**Why**: 桌面端（cses-client / Tauri）实测有道云粘贴走不到 `text/yne-json` 分支——WKWebView 只透传 `text/html`。需要一条基于 HTML `data-content` 的路径，覆盖所有环境；并把 HTML 解析收敛到 Adapter 层（DDD），重传这种 post-insertion/协同敏感的副作用留在 clipboard。

**Affected ai-skills files**:

- `blockcraft-adapter.md` — 「有道云笔记」节新增「有道云 HTML data-content 路径」子节

### New APIs / Features

- `parseYoudaoHtml(html, fileService): IBlockSnapshot | null` 与 `isYoudaoHtml(html)`（内部模块，从 `adapters/yne-adapter` 导出，未从包根导出；由 `HtmlAdapter` 调用）。
- `collectAndStripRehostMarkers(root): YneDeferredAttachment[]`（收集并剥离附件重传标记）。
- `buildImageSnapshot` / `buildAttachmentSnapshot`（`resource.ts` 内部共享构建器）。
- `parseYneClipboard` 返回值改为 `IBlockSnapshot | null`（原 `{snapshot, deferredAttachments}` 结构连同 `YneParseResult` 类型移除；附件重传改走 meta 标记机制）。

### Behavior Changes

- 从有道云粘贴时：浏览器优先 `text/yne-json`；被剥离自定义 MIME 的环境（Tauri 等）由 `HtmlAdapter` 内部识别 `data-content` 兜住。两者产出等价的高保真结果（标题/列表/待办/分割线/代码/合并表格/图片/附件 + 行内样式），不再回退到「附件变图片、样式丢失」的通用 HTML。
- 非有道云 HTML 不含 `data-content`/`yne-bulb-block` marker → `isYoudaoHtml` 返回 false → 完全走原通用 HTML adapter，零回归。
- 附件重传标记仅存在于内存中的 paste snapshot 上，插入前即被剥离，不进入 Yjs、不同步给协同端——只有本地粘贴者执行重传。
- **代码 / 图表块**：bulb `code`/`diagram` 把每行包成 `code-line` 子块，文本在其子节点里——转换时下钻 `code-line` 并以 `\n` 连接（此前 bulb 路径的 `code` 块取不到文本、产出空块）；语言经 `mapLang` 大小写不敏感解析，`diagram`（PlantUML/Mermaid，无原生对应）按 `PlainText` 代码块保留源码。`block-converters.ts`（`text/yne-json` 路径）同步支持 `diagram`。
- **未知块容错（throw → 降级）**：两条有道云路径的 `convertBulbBlock` / `convertBlock` 遇到不认识的块**不再抛错**，而是降级为保留其文本的段落（无文本则丢弃）。此前单个未知块（如 `diagram`）会经 catch 触发**整篇**回退到有损 HTML；现在仅真正无法解析的 payload（无 `<article>` / JSON 损坏）才整篇回退，单个生僻块不再连累全文。

### Migration Recipe

无需迁移（新增能力，向后兼容）。

### v?.?.? - 2026-06-15 (minor) — 固定工具栏字体缩放工具

**What changed**: 固定工具栏（`bc-fixed-toolbar`）新增「字体缩放」下拉工具，对选区文字按**相对比例**缩放（预设 `0.5/0.8/1.0/1.2/1.5/2.0` + 文字 `−`/`+` 步进，每次 ±0.1em），比例写入行内样式 `s:fontSize` 的 `em` 值（如 `1.2` → `1.2em`；`1` = 默认 → 清除该样式）。格式刷同步纳入 `s:fontSize`（复制源文字的字号缩放）。配套修复 `framework/block-std/inline/setAttributes.ts`：`s:` 样式 key 在写入 DOM 前做 camelCase→kebab 转换，使 `s:fontSize` / `s:fontFamily` 等驼峰 key 真正生效（此前 `style.setProperty('fontSize', …)` 被浏览器静默忽略）。新增导出组件 `BcFontScalePickerComponent`。

**Why**: 用户需要对选中词做相对比例（而非固定 px）的字号调整。实现中发现行内 `s:` 驼峰样式 key 从未真正渲染，需一并修复以保证样式正确。

配套在 base 主题加一条规则 `c-element[style*="font-size"] { line-height: 1.5 }`，让缩放后的行内文字行高随字号等比增长（文档基准比例 `--bc-lh / --bc-fs = 1.5`），避免大字号挤在固定行高里。

**Affected ai-skills files**:

- `blockcraft-plugins-formatting.md` — `FixedTextToolbarComponent` 新增「Font Scale」节
- `blockcraft-inline.md` — Attributes 节补充 `a:`/`d:`/`s:` → DOM 应用规则与 camelCase→kebab 说明

### New APIs / Features

- `BcFontScalePickerComponent`（`bc-font-scale-picker`）：相对字体缩放选择器，`@Input() current: number`、`@Output() pick: EventEmitter<number>`，从包根导出。
- 固定工具栏新增字体缩放工具——无需额外配置，随 `bc-fixed-toolbar` 自带。

### Behavior Changes

- `s:` 行内样式中的 camelCase key（`s:fontSize`、`s:fontFamily` 等）现在会正确渲染为对应的连字符 CSS 属性（`font-size`、`font-family`）；此前因 `setProperty` 不识别 camelCase 而被静默忽略。单词 key（`s:color`、`s:background`）与 CSS 自定义属性（`s:--x`）行为不变。
- 影响面极小：此前唯一写入 `s:fontSize` 的是有道云粘贴适配器，且写的是无单位数字（如 `16`），修复后仍是非法 font-size 值被忽略，现有内容观感不变。
- 固定工具栏「格式刷」现在也复制字号缩放（`s:fontSize`）；此前只复制粗斜体/下划线/删除线/代码/上下标/底纹/颜色/背景。

### Migration Recipe

无需迁移（新增能力 + 兼容性修复，向后兼容）。

### v?.?.? - 2026-06-15 (minor)

**What changed**: 新增 `adapters/yne-adapter/` 模块与 `ClipboardManager.onPaste` 的 `text/yne-json` 分支，为有道云笔记粘贴提供高保真路径（标题/列表/待办/分割线/代码/合并表格/图片/附件 + 行内样式）。向后兼容：非有道云内容不含该 MIME，完全走原路径。

**Why**: 有道云 HTML 有损，其剪贴板自带高保真 `text/yne-json`，直接翻译可大幅提升粘贴质量。

**Affected ai-skills files**:

- `blockcraft-adapter.md` — 新增「有道云笔记 `text/yne-json` 剪贴板适配器」节
- `blockcraft.md` — Doc Services Index 追加粘贴优先级说明

### New APIs / Features

- `parseYneClipboard(state, doc): YneParseResult | null`（内部模块 `adapters/yne-adapter/`，未从包根导出，外部无需改动）。
- `rehostYneAttachments(doc, deferred): Promise<void>`（同上，内部使用）。

### Behavior Changes

- 从有道云笔记粘贴时走新高保真路径；其它来源（无 `text/yne-json` MIME）完全不受影响，继续走原 HTML/plain 路径。
- 有道云附件块插入后会异步 fetch 重传；当 fetch 失败（CORS/鉴权）或上传服务未返回 http(s) URL（如无后端环境返回的 blob: 对象 URL）时保留有道云原 URL，不打断粘贴流程。仅当上传返回最终 http(s) URL 时才替换，避免附件块卡在「上传中」状态（attachment 块以 `url.startsWith('http')` 判定就绪）。

### Migration Recipe

无需迁移（新增能力，向后兼容）。

---

### v?.?.? - 2026-06-11 (minor)

**What changed**: The `divider` block gained two optional props — `text?: string`
and `align?: 'left' | 'center' | 'right'` (default `center`). When `text` is set,
the divider renders a read-only label: for line styles (solid/dashed/dotted/double)
the label sits in the middle with line segments on each side (alignment redistributes
the segments); for tape styles the label sits inside the tape band. The divider hover
toolbar (`DividerStylePopupComponent`) gained a third `文字装订` tab with a text input and
left/center/right alignment buttons. The divider block stays `BlockNodeType.void` — no
data migration, no selection/navigation change.

**Why**: Feature request — users wanted captionable dividers (chapter/section labels)
editable from the floating toolbar, without turning the divider into an editable block.

**Affected ai-skills files**:

- `blockcraft-plugins-toolbar.md` — documented the divider toolbar `文字` tab + alignment.
- `blockcraft.md` — updated the `DividerExtensionPlugin` row.

### New APIs / Features

- `DividerBlockModel.props.text?: string` — optional divider label.
- `DividerBlockModel.props.align?: 'left' | 'center' | 'right'` — label alignment (default `center`).
- `DividerBlockModel.props.color?: string` — optional label text color (empty = theme default, slightly muted `--bc-color-light`).
- Divider toolbar `文字装订` tab (text input + alignment + color swatches).

### Behavior Changes

- A divider with a non-empty `text` prop now renders a label. Existing dividers (no `text`) render exactly as before. HTML/Markdown export still drops divider props (`style` / `size` / `text` / `color`) — unchanged from prior behavior.

---

### v?.?.? - 2026-05-29 (minor)

**What changed**: Added a composable copy-filter pipeline to the clipboard.
Copies can now drop blocks by flavour, strip inline delta attributes, and run an
arbitrary transform — applied once to the snapshot so every clipboard format
(text / html / markdown / snapshot) stays consistent.

**Why**: Hosts/plugins need to filter what gets copied (e.g. exclude internal
block types, strip styling) without each format diverging.

**Affected ai-skills files**:

- `blockcraft-app.md` — documented `DocConfig.copyFilter` + `registerCopyFilter` + per-call override.
- `blockcraft-plugin.md` — documented plugins contributing copy filters in `init()` / `destroy()`.
- `blockcraft.md` — added the copy-filter line to the Doc Services Index area.

### New APIs / Features

- `DocConfig.copyFilter?: ClipboardCopyFilter` — global filter (seeds the registry).
- `ClipboardManager.registerCopyFilter(filter): () => void` — composable registration (returns disposer); used by plugins. Multiple filters compose in registration order.
- `copyFromSelection(sel, data, { filter })` / `copyBlocksModel(snapshots, { filter })` — optional per-call override (`false` = skip filtering for that call).
- Types `ClipboardCopyFilter` / `CopyFilterContext`; pure functions `applyCopyFilters` / `resolveCopyFilters`.

### Migration Recipe

Opt-in — no change needed if you don't filter.

Global (host):

```typescript
// before
const doc = new BlockCraftDoc({
  /* … */
});

// after
const doc = new BlockCraftDoc({
  /* … */
  copyFilter: { excludeFlavours: ["comment"], stripAttributes: ["s:color"] },
});
```

Plugin:

```typescript
// init()
this._disposeFilter = this.doc.clipboard.registerCopyFilter({
  excludeFlavours: ["my-block"],
});
// destroy()
this._disposeFilter?.();
```

---

### v?.?.? - 2026-05-28 (minor)

**What changed**: The `block-controller` plugin's drag-handle menu now collapses
to three items — cut / copy / delete — whenever a cross-block selection covers
the active block, and those three act on the whole selection range (copy =
whole-block snapshots; cut/delete = delete each selected block by id in one
transaction). All other menu items (alignment, heading, block-type conversion,
"在下方添加", `customTools`, custom/table sections) are hidden in multi-block
mode. Single-block selection is unchanged.

**Why**: Multi-block drag was added previously, but the menu actions still only
affected the single active block. Reducing the multi-block menu to the three
structural actions matches user expectation and avoids ambiguous multi-block
semantics for formatting/conversion items.

**Affected ai-skills files**:

- `blockcraft-plugins-block.md` — documented the multi-block menu reduction.

### Behavior Changes

- `block-controller`: opening the drag-handle menu while a cross-block selection
  is active now shows only cut / copy / delete (previously the full single-block
  menu for `selection.firstBlock`). No public API signature changed.

---

### v?.?.? - 2026-05-26 (minor)

**What changed**: The `block-controller` plugin's drag handle now supports
multi-block drag. When a cross-block selection exists and the active block is
inside it, pressing the drag handle drags the entire contiguous sibling range
as one unit. Non-contiguous or cross-parent selections (e.g. spanning columns
or table cells) automatically fall back to single-block drag of the hovered
block.

To support this, the framework adds:

- `InternalDragData` gains an `origin-blocks` variant:
  `{ kind: 'origin-blocks'; blockIds: string[] }`.
- `DocDndService.onSortBlocks(sources, target, position)` is the bulk-commit
  counterpart of the existing `onSortBlock`.

The existing `origin-block` / `onSortBlock` single-block path is unchanged.

**Why**: Notion-/feishu-style editors let users drag a multi-block selection
in one motion. Previously the BlockCraft drag handle was hidden whenever a
cross-block selection was active, forcing users to drop the selection before
dragging.

**Affected ai-skills files**:

- `blockcraft-plugins-block.md` — documented the multi-drag behavior of
  `block-controller`.

### New APIs / Features

- `InternalDragData` union now includes `{ kind: 'origin-blocks'; blockIds: string[] }`.
- `DocDndService.onSortBlocks(sources, target, position)` — bulk-commit
  multi-block drag. Defensive guards: silent no-op when sources are empty,
  target is inside sources, or schema validation fails (warn + return).

### Behavior Changes

- `block-controller` plugin: cross-block selection no longer hides the drag
  handle. The handle is anchored on `selection.firstBlock` and remains
  draggable. This is the only user-visible behavior change.
- `dragController.startDrag` silently normalizes `{ kind: 'origin-blocks',
blockIds: [] }` (refuses, stays idle) and `{ kind: 'origin-blocks',
blockIds: [singleId] }` (downgrades to `origin-block`). Callers do not need
  to pre-validate the length of `queryBlocksBetween` results.

### Migration Recipe

For framework consumers who care about the multi-block drag flow, no code
changes are required. The old single-block path is fully preserved:

```typescript
// Old (still works)
dragController.startDrag(evt, { kind: "origin-block", blockId: activeId });

// New (opt-in, for callers that want bulk drag)
dragController.startDrag(evt, { kind: "origin-blocks", blockIds: rangeIds });
```

For consumers who patched `block-controller` to react to its `hidden` state
during cross-block selection — that signal is gone. Use
`doc.selection.selectionChange$` directly to observe selection state.

---

### v?.?.? - 2026-05-23 (minor)

**What changed**: `TableBlockComponent` 新增「全屏视图」能力（页面内最大化覆盖形态）。鼠标移入表格时右上角出现悬浮按钮可进入全屏；选中单元格出现的结构工具栏内也追加了同样的全屏按钮；全屏状态下按 Esc 或再次点击同位按钮可退出。全屏期间表格 host 通过 CSS class `is-fullscreen` + `position: fixed; inset: 0` 覆盖 viewport，DOM 不搬移，因此单元格输入 / 选区 / IME / Yjs 协同 / 撤销 / 列宽拖拽 / 行列重排 / structure-toolbar / mention / float-toolbar 等所有既有能力**全部保留**。状态是本地视图状态，不写入 Yjs、不进 Undo 历史。同一时刻最多一张表格全屏；进入新表格的全屏会先退出旧的。IME composing 期间 Esc 不会退出全屏。

全屏内支持 **Ctrl/Cmd + 滚轮缩放**（针对长表格阅读场景）：50% – 300% 范围、10% 步进，退出全屏自动重置到 100%。通过 CSS `zoom` 应用到 `.table-wrapper`，layout 真实重排，scrollbar 自然适配。

**Why**: 大表格在文档内空间受限，常常需要临时全屏专注查看 / 编辑。原本只能通过浏览器原生 Fullscreen API 间接达成，但那受 iframe / Safari 限制且会打断协同；这一版选择 CSS-only 原地全屏方案，零 DOM 搬移、零框架内部状态污染、对所有插件透明。

**Affected ai-skills files**:

- `blockcraft-theme.md` — 新增「Table Block Fullscreen View」CSS 变量表 + class 公开契约说明
- `blockcraft-app.md` — Common Mistakes 表追加一条：BlockCraft 祖先节点避免使用 `transform` / `filter` / `will-change` / `perspective`（否则 `position: fixed` 被困容器内，表格全屏无法真正占满 viewport）

### New APIs / Features

`TableBlockComponent` 新增 public 接口（位于 `packages/editor/blocks/table-block/table.block.ts`）：

```typescript
// 当前是否处于全屏视图（模板友好的 getter）
get isFullscreen(): boolean

// 可观察的全屏状态流（BehaviorSubject<boolean>）
get isFullscreen$(): BehaviorSubject<boolean> | undefined

// 切换全屏状态
toggleFullscreen(): void

// 显式设置全屏状态（重复同值是 no-op）
setFullscreen(value: boolean): void

// 全屏缩放 API（仅在全屏态生效；退出全屏自动重置到 1）
get fullscreenZoom(): number
setFullscreenZoom(value: number): void   // clamp 到 [0.5, 3]
fullscreenZoomIn(): void                  // +10%
fullscreenZoomOut(): void                 // -10%
resetFullscreenZoom(): void               // 回到 100%
```

`TableFullscreenController`（内部类）也暴露同样的 API：`zoom$` / `setZoom` / `zoomIn` / `zoomOut` / `resetZoom`，以及静态常量 `ZOOM_MIN` / `ZOOM_MAX` / `ZOOM_STEP`。

新增内部类 `TableFullscreenController`（`packages/editor/blocks/table-block/table-fullscreen-controller.ts`），独立于 Angular，纯 TS 实现，承担状态机 + DOM 副作用 + Esc 监听 + IME 守卫 + 全局单例。被 `TableBlockComponent` 持有；外部消费者**不应**直接构造它。

新增 CSS 公开契约（写入 `themes/variables.scss`）：

| Variable                           | Default                       | 说明                                                                                                                    |
| ---------------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `--bc-table-fullscreen-z`          | `800`                         | 全屏表格容器 z-index（故意低于 CDK Overlay 默认 1000，让 structure-toolbar / float-toolbar / mention 自然浮在表格之上） |
| `--bc-table-fullscreen-mask-z`     | `799`                         | 遮罩层 z-index                                                                                                          |
| `--bc-table-fullscreen-overlay-bg` | `rgba(0, 0, 0, 0.55)`         | 遮罩色                                                                                                                  |
| `--bc-table-fullscreen-padding`    | `40px`                        | viewport 边距                                                                                                           |
| `--bc-table-fullscreen-radius`     | `8px`                         | 圆角                                                                                                                    |
| `--bc-table-fullscreen-bg`         | `var(--bc-bg-elevated, #fff)` | 背景色                                                                                                                  |

新增 class 名（公开契约）：

- `.table-block.is-fullscreen` — 标记表格 host 处于全屏视图
- `.bc-table-fullscreen-btn` — 悬浮按钮（hover 显现，全屏态下常显）
- `body.bc-table-fullscreen-lock` — 锁滚动

字体图标复用既有资源 `bc_arrow-expand`（进入）+ `bc_x-circle-contained`（退出），未新增 iconfont 字形。

### Behavior Changes

- 同一时刻最多一张表格处于全屏。从 table A 全屏切到 table B 全屏会自动退出 A（通过模块级 `WeakRef` 单例）。
- 全屏期间 `body` 上挂 `bc-table-fullscreen-lock` 类（CSS 设 `overflow: hidden`）禁止背景滚动。如果宿主 app 依赖 body scroll 行为的代码（很少见），需感知此状态。
- 全屏期间的 `Escape` 按下被表格在 capture phase 消费（`stopPropagation` + `preventDefault`）。普通模式下 Escape 不被表格拦截。
- 全屏期间 Ctrl/Cmd + 滚轮被表格在 capture phase 消费（`passive: false` + `preventDefault`），拦截浏览器原生页面缩放，改为表格内缩放。普通模式下滚轮不被拦截。
- 全屏状态不在 Yjs 中同步；协同其他端不会因为本端进入全屏而变化。
- 全屏缩放状态同上：不同步、不进 Undo、退出全屏强制回到 100%。
- 重启浏览器 / 重新打开文档不恢复全屏状态（与 hover、滚动位置同性质）。
- 全屏 zoom ≠ 100% 时进行行/列拖拽重排，drop-line 指示位置会按 zoom 比例偏移（math 没有按 zoom 修正）。阅读场景不受影响；如确实需要在缩放下重排，先重置缩放再操作。

### Migration Recipe

无 — 升级即可使用，下游消费者无需修改任何代码。

---

### v?.?.? - 2026-06-08 (minor)

**What changed**: 新增 `PlaceholderPlugin`（默认编辑器预设的一部分），以及 schema 层的 `IBlockSchemaOptions.metadata.placeholder` 配置字段。空的、聚焦的 editable 块在 IME 非组合期、非只读模式下自动显示 placeholder 文案。架构上是 **plugin 路径**（不是基类内置）：plugin 在 doc 层维护单点订阅（selection/readonly/composition + 当前 focused block 的 onTextChange/onPropsChange），订阅数恒定 6 ≈ 与文档块数无关。

**Why**: 与上一版（2026-05-22 的 EditableBlockComponent 内置实现）对比：基类内置每个 editable block 都订阅 selection/readonly/composition 3 个全局流，N 个块 = 5N 个订阅，大文档下扩展性差。改为 plugin 后单点订阅，且 placeholder 完全可选 / 可继承 / 可定制（runtime override 不需要改 schema）。

**Affected ai-skills files**:

- `blockcraft.md` — 默认 plugin 列表 + 文件结构说明
- `blockcraft-block.md` — "Editable Block Placeholder (Schema field)" 章节（schema 层视角）
- `blockcraft-plugins-ref.md` — 索引追加 PlaceholderPlugin
- `blockcraft-plugins-util.md` — 新增 PlaceholderPlugin 完整章节（配置 / API / 显示契约）

### New APIs / Features

- **Plugin**: `PlaceholderPlugin` from `@ccc/blockcraft` (exported via `plugins/placeholder/index.ts`)
- **Plugin options**: `PlaceholderPluginOptions { overrides?: PlaceholderOverrides }`
- **Override type**: `PlaceholderOverrides = Record<string, BlockPlaceholderConfig | null>` — `null` 表示显式禁用
- **Plugin instance methods**:
  - `setOverrides(overrides)` — 整体替换 override map（适合 i18n locale 切换）并立即重渲染
  - `setOverrideFor(flavour, config)` — 增量更新单个 flavour；`null` 禁用，`undefined` 还原 schema 默认
- **Schema field**: `IBlockSchemaOptions['metadata'].placeholder?: BlockPlaceholderConfig`
- **Type**: `BlockPlaceholderConfig = string | { default?, heading?: { 1?, 2?, 3? } }`
- **Pure helper**: `resolvePlaceholderText(config, heading)` exported from `framework/block-std/schema/block-schema.ts`
- **Built-in schema defaults**: `paragraph` / `bullet` / `ordered` / `todo` 已带默认文案；`blockquote` 因自身 `::before` 引用线伪元素故不参与

### Migration Recipe

宿主应用默认 plugin 集合已包含 `PlaceholderPlugin`，**升级即可启用**，无需改动。要禁用 / 自定义：

```typescript
// 默认行为（无须显式声明）—— 读取每个 schema 的 metadata.placeholder
new PlaceholderPlugin()

// 自定义文案（典型场景：i18n）
new PlaceholderPlugin({
  overrides: {
    paragraph: { default: "Type '/' for commands", heading: { 1: 'Heading 1', 2: 'Heading 2', 3: 'Heading 3' } },
    bullet:   'List item',
    todo:     'To-do',
    callout:  null,   // 显式禁用，即使 schema 配了
  },
})

// 自定义 schema 想加 placeholder：在 metadata 上声明
metadata: {
  version: 1,
  label: 'My block',
  placeholder: '输入内容',  // string 或对象
}

// 自定义 schema 不想要 placeholder：省略字段或让 plugin override 为 null
```

`PlaceholderPlugin` 不在 plugins 数组里时，schema 的 `metadata.placeholder` 字段是惰性的 —— 不会渲染任何东西，不会报错。

### Behavior Changes

- 空的 focused `paragraph` 显示 `输入"/"呼出菜单`，heading 1/2/3 模式下分别显示 `一级标题` / `二级标题` / `三级标题`
- 空的 focused `bullet` / `ordered` 显示 `列表项`
- 空的 focused `todo` 显示 `待办事项`
- `blockquote` 不显示 placeholder（自身 `::before` 占用）
- Readonly 模式下任何 block 都不显示 placeholder
- IME composition 期间隐藏 placeholder，组合结束后立即恢复（如内容仍空）
- 跨块选区时全部隐藏 placeholder
- 宿主自定义 schema 时若未保留 `metadata.placeholder` 字段，对应默认文案会被丢弃 —— 通过 `overrides` 或重新声明字段恢复

### v?.?.? - 2026-05-21 (major)

**What changed**: 内部 block 拖拽从 HTML5 drag/drop API 切换为 PointerEvents 自实现。新增 `doc.dragController`（`DocInternalDragController`）。`DocDndService` 瘦身为"高层 commit 方法分发 + 外部文件 HTML5 路径"。

**Why**: HTML5 drag/drop API 在 WKWebView（Tauri、macOS Safari、桌面 Electron-on-WebKit）上比 Chrome 慢一档，根因在底层架构：drag image 必经 `NSDraggingSession` → `NSImage` → IOSurface 跨进程；dragover 经多进程边界；合成层抢主线程。PointerEvents 自实现让 JS 层完全控制，并且首次支持触摸 / 触控笔。

**Affected ai-skills files**:

- `blockcraft-app.md` — 新增 `doc.dragController` 服务介绍
- `blockcraft.md` — 服务索引表更新

### Breaking Changes

#### 删除：`DocDndService.startDrag(evt: DragEvent, data)`

旧（HTML5）：

```ts
fromEvent<DragEvent>(triggerBtn, "dragstart").subscribe((evt) => {
  evt.dataTransfer?.setDragImage(hostElement, 0, 0);
  this.doc.dndService.startDrag(evt, [
    { dragDataType: "origin-block", dragData: blockId },
  ]);
});
```

新（PointerEvents）：

```ts
fromEvent<PointerEvent>(triggerBtn, "pointerdown").subscribe((evt) => {
  if (evt.button !== 0) return;
  this.doc.dragController.startDrag(evt, { kind: "origin-block", blockId });
});
```

调用方还需要：

- 在 trigger 元素上加 CSS `touch-action: none`（避免触摸滚动手势抢走 pointer）
- 不要再调 `setDragImage` —— controller 自渲染 ghost
- 不要再手动 `style.opacity = '0.5'` —— 源 block 视觉由 `.bc-drag-source` class 承担

### New APIs

- `doc.dragController: DocInternalDragController`
- `DocInternalDragController.startDrag(evt, data, options?)`
- `DocInternalDragController.cancel()`
- `DocInternalDragController.state$: Observable<'idle' | 'armed' | 'dragging' | 'dropping'>`
- `DocInternalDragController.isDragging: boolean`
- 数据类型：`InternalDragData = { kind: 'origin-block', blockId } | { kind: 'new-block', flavour, initProps? }`
- 选项：`InternalDragOptions = { ghostLabel?: string, movementThreshold?: number }`

### Behavior Changes

- 内部 block 拖拽不再触发原生 `dragstart` / `dragover` / `drop` 事件（仅外部文件拖入仍触发）
- 触摸设备首次支持 block 拖拽
- 拖拽期间源 block 不再使用 `opacity: 0.5`，改用 CSS `.bc-drag-source { outline: 1px dashed var(--bc-active-color); outline-offset: 2px; border-radius: 4px; }`
- 移动阈值：mouse / pen = 4px，touch = 8px（自动按 `pointerType` 区分，可通过 `options.movementThreshold` 覆盖）

### Migration Recipe

参考上文 Breaking Changes 节的 before / after 代码。把 `dragstart` 订阅替换为 `pointerdown` 订阅，把 `dndService.startDrag(DragEvent, ...)` 替换为 `dragController.startDrag(PointerEvent, ...)`。配合 SCSS：在自定义主题中如果想覆盖源 block 拖拽视觉，定义 `.bc-drag-source { ... }` 即可。

---

### v0.2.35 — 2026-05-18 — Demo Presentation Size Scales Are Source-Relative & Configurable

**Severity**: minor

**What changed**: The demo/presentation plugin no longer hardcodes its font size, line height, or block spacing. The demo container's `--bc-fs`, `--bc-lh`, and `--bc-segments-gap` are now computed as `sourceValue * scale`, with three new optional `DemoConfig` fields — `fontScale` (default `1.5`), `lineHeightScale` (default = `fontScale`), and `segmentsGapScale` (default = `fontScale`). Table column widths (`props.colWidths`) are scaled by `fontScale` on every page render so columns stay proportional to the enlarged font. The demo SCSS no longer derives `--bc-lh` / `--bc-segments-gap` via `calc()` — JS is the single source of truth.

**Why**: Previously the demo mode hardcoded `--bc-fs: 22px`, `--bc-lh: 30px`, `--bc-segments-gap: 18px` in SCSS, which broke two assumptions: (1) it assumed the source doc was always at the default 16px, so apps that customized the source `--bc-fs` got an inconsistent jump; (2) table `colWidths` are absolute pixels in snapshots, so the column widths did not follow the enlarged font — text in cells visually overflowed or felt cramped relative to the rest of the slide. Users also asked for independent control over line height and block spacing so demo decks can be made denser or more spacious without rebuilding the source document.

**Affected ai-skills files**:

- `blockcraft-plugins-util.md`
- `MIGRATIONS.md`

### New APIs / Features

- `DemoConfig.fontScale?: number` — relative magnification of `--bc-fs` vs. source, default `1.5`. Set to `1` to disable enlargement entirely.
- `DemoConfig.lineHeightScale?: number` — relative scale of `--bc-lh` vs. source. Defaults to `fontScale`, so line height tracks the font size unless overridden.
- `DemoConfig.segmentsGapScale?: number` — relative scale of `--bc-segments-gap` vs. source. Defaults to `fontScale`, so block spacing tracks the font size unless overridden.

### Migration Recipe

If you previously relied on the demo running at exactly 22px / 30px / 18px regardless of source values:

```typescript
// before — implicit 22 / 30 / 18 px
doc.enterDemoMode();

// after — pin to the old absolutes when source uses the defaults (16 / 24 / 10)
doc.enterDemoMode({
  fontScale: 22 / 16,
  lineHeightScale: 30 / 24,
  segmentsGapScale: 18 / 10,
});
```

If you have custom CSS targeting the old fixed demo variables, they now scale instead of being constant:

```scss
/* before (assumed) — fixed values inside .demo-root */
.demo-root[data-blockcraft-root="true"] {
  --bc-fs: 22px;
  --bc-lh: 30px;
  --bc-segments-gap: 18px;
}

/* after — variables come from sourceValue * scale, injected on .presentation-stage */
/* For a hard override, set the variable inline on .presentation-stage or pass scales via DemoConfig. */
```

### Behavior Changes

- Demo mode's default font size is now `sourceFs * 1.5` (e.g. 24px for the default 16px source) instead of a hardcoded 22px.
- Demo mode's default `--bc-lh` is now `sourceLh * fontScale` (e.g. 36px for the default 24px source at default fontScale) instead of fixed 30px.
- Demo mode's default `--bc-segments-gap` is now `sourceGap * fontScale` (e.g. 15px for the default 10px source at default fontScale) instead of fixed 18px.
- Table `colWidths` are multiplied by `fontScale` for every rendered page in demo mode. The source document's stored `colWidths` are not mutated — only the demo doc's snapshots are transformed before insertion.
- The `.demo-root[data-blockcraft-root="true"]` SCSS rule no longer declares `--bc-fs`, `--bc-lh`, or `--bc-segments-gap`. Any custom CSS that previously overrode these by being more specific than the demo-root rule should be re-checked — the injected values are now inline on `.presentation-stage` and inherit down.

### v0.2.29 — 2026-05-09 — Table Paste Into Existing Cells

**Severity**: patch

**What changed**: `TableBlockBinding` now intercepts table-shaped paste while the selection is inside an existing table. BlockCraft table snapshots, external HTML tables, Markdown tables, and tab-separated table text are parsed into a source table and copied into the current table cells one-to-one from the focused cell or selected top-left cell.

**Why**: Pasting a table while focused in a table previously followed the general block paste path, which inserted a new table/block content instead of filling the current table cells. Users expect spreadsheet-style paste to map source cells onto the existing table grid.

**Affected ai-skills files**:

- `blockcraft-plugins-inline.md`
- `MIGRATIONS.md`

### Behavior Changes

- Table-shaped paste inside a table fills existing cells instead of inserting a new table block.
- Source rows/columns that exceed the current table bounds are clipped; the paste does not automatically add rows or columns.
- Cell-range selection highlights are cleared after table paste, and the cursor is restored inside the paste start cell.
- Plain non-table paste inside a table still falls back to the normal editor paste path.

### v0.2.20 — 2026-04-16 — Standalone Markdown Stream Viewer

**Severity**: minor

**What changed**: `@ccc/blockcraft` now exports `createMarkdownStreamViewer()` as a standalone display-only Markdown streaming API layered on top of snapshot-viewer. It accepts append-only chunks or full-text replacements, supports `finish()` for flushing delayed complex blocks, and stays independent from `BlockCraftDoc`, Yjs, and editor runtime state.

**Why**: Snapshot-viewer already handled direct snapshot rendering, but hosts receiving LLM or other progressive Markdown output needed a viewer-native streaming path that does not spin up the full editor runtime.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `MIGRATIONS.md`

### New APIs / Features

- `createMarkdownStreamViewer(options)`
- `append(chunk)`
- `replace(fullMarkdownText)`
- `finish()`
- `destroy()`

### Migration Recipe

```typescript
// before: wait for final markdown, then convert to snapshot
const snapshot = await markdownAdapter.toBlockSnapshot(markdown);
snapshotRenderer.render(containerEl, snapshot);

// after: progressively render markdown
const viewer = createMarkdownStreamViewer({
  container: containerEl,
});

viewer.append(markdownChunk);
viewer.finish();
```

### Behavior Changes

- Hosts can now progressively render Markdown before a final snapshot exists.
- Delayed complex blocks such as fenced code, mermaid, and tables can be flushed on `finish()`.

### v0.2.19 — 2026-04-16 — Fixed Toolbar Format Brush Hotkey

**Severity**: patch

**What changed**: The fixed-toolbar format brush now exposes the `Cmd/Ctrl+Shift+C` shortcut as a quick activation shortcut, and the toolbar button tooltip now shows the shortcut hint inline.

**Why**: The format brush had become keyboard-friendly in behavior but still required pointer access to activate. Adding a direct activation shortcut keeps it aligned with common editor workflows and makes the hint discoverable from the button itself without changing the existing cancel flow.

**Affected ai-skills files**:

- `blockcraft-plugins-formatting.md`
- `MIGRATIONS.md`

### Behavior Changes

- `Cmd/Ctrl+Shift+C` now quickly enables the fixed-toolbar format brush.
- The fixed-toolbar format brush button tooltip now displays the shortcut hint.

### v0.2.18 — 2026-04-16 — Fixed Toolbar Format Brush Source/Target Selection Rules

**Severity**: patch

**What changed**: The fixed-toolbar format brush now uses the dedicated `bc_geshishua` icon, allows a collapsed text caret as the source formatting point, and only applies formatting after the user finishes a later non-collapsed target text selection. The copied payload is limited to inline formatting only, and the brush automatically exits after the first successful apply.

**Why**: The original version still behaved too much like an immediate selection-change reaction. The adjusted interaction matches the intended workflow better: pick up inline formatting from the current caret/selection, then choose a target range and apply only after that range is fully selected.

**Affected ai-skills files**:

- `blockcraft-plugins-formatting.md`
- `MIGRATIONS.md`

### Behavior Changes

- The fixed-toolbar format brush can now be activated from a collapsed text caret.
- The brush waits for a later non-collapsed target text selection to finish before applying formatting.
- After the first successful apply, the brush automatically turns off.
- The brush no longer copies heading, list flavour, or alignment.
- The brush icon now uses `bc_geshishua`.

### v0.2.17 — 2026-04-16 — Fixed Toolbar Persistent Format Brush

**Severity**: patch

**What changed**: `FixedTextToolbarComponent` now includes a persistent format-brush action. The brush captures common formatting from the current text selection and keeps applying it to later text selections until the user explicitly cancels it.

**Why**: The fixed toolbar already exposed the main formatting controls, but repeated manual re-application was still slower than common document-editor workflows. A local fixed-toolbar implementation adds the capability without widening the change into shared toolbar/plugin infrastructure.

**Affected ai-skills files**:

- `blockcraft-plugins-formatting.md`
- `MIGRATIONS.md`

### Behavior Changes

- The fixed toolbar now has a format-brush button with persistent active state.
- The brush copies heading, list flavour, alignment, and common inline text styling.
- The brush does not copy links, inline formulas, or non-text block structures.
- The brush stays active until the user clicks it again or presses `Escape`.

### v0.3.0 — 2026-04-15 — Standalone Snapshot Viewer

**Severity**: minor

**What changed**: `@ccc/blockcraft` now exports a standalone display-only snapshot viewer. The new API surface includes `createSnapshotRenderer()` for DOM-first rendering and `SnapshotViewerComponent` (`<bc-snapshot-viewer>`) for Angular hosts. This path renders `IBlockSnapshot` trees without creating `BlockCraftDoc`, plugins, selection state, input handling, or Yjs runtime objects. It also introduces `resourcePolicy`, `baseUrl`, and optional bookmark/formula/mermaid enhancement hooks for progressive rendering of heavier blocks.

**Why**: The editor runtime is optimized for interaction. Preview, feed, readonly-card, and lightweight host scenarios needed a cheaper path that can render snapshots quickly without carrying the full editing stack.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-app.md`
- `blockcraft-theme.md`
- `MIGRATIONS.md`

### New APIs / Features

- `createSnapshotRenderer(options)` export from the package barrel
- `SnapshotViewerComponent` export from the component/package barrel
- `packages/editor/snapshot-viewer/` standalone subsystem
- viewer options:
  - `baseUrl`
  - `resourcePolicy: 'eager' | 'visible' | 'off'`
  - `enhancers.bookmark.load(url, signal)`
  - `enhancers.formula.render(latex, signal)`
  - `enhancers.mermaid.render(source, signal)`

### Migration Recipe

```typescript
// before: display a snapshot by booting the full editor runtime
const doc = new BlockCraftDoc(config);
doc.initBySnapshot(snapshot, containerEl);
doc.readonlySwitch$.next(true);

// after: display-only snapshot path
const renderer = createSnapshotRenderer({
  resourcePolicy: "eager",
});
renderer.render(containerEl, snapshot);
```

```html
<!-- Angular host -->
<bc-snapshot-viewer [snapshot]="snapshot"></bc-snapshot-viewer>
```

### Behavior Changes

- Display-only hosts no longer need editor DI services or `BlockCraftDoc` just to render a snapshot preview.
- Remote media and iframe-like content can now be deferred with `resourcePolicy` instead of always loading immediately.

### v0.2.16 — 2026-04-15 — Fixed Toolbar Media Insert Actions

**Severity**: patch

**What changed**: `FixedTextToolbarComponent` now exposes more insertion actions directly in the toolbar. Table and columns keep their existing picker behavior but now show a dropdown affordance. The toolbar also adds image insertion plus a video/audio dropdown. Image creation now supports either a remote URL or local upload through the shared media-creator flow.

**Why**: The fixed toolbar already handled table and columns, but other common insert actions still required other entry points. Reusing the shared block-creator and media-creator flows keeps insertion behavior consistent while making the toolbar more complete.

**Affected ai-skills files**:

- `blockcraft-plugins-formatting.md`
- `MIGRATIONS.md`

### Behavior Changes

- Fixed-toolbar table and column insert buttons now visually communicate that they open pickers.
- Fixed-toolbar image insertion supports image URL input and local upload.
- Fixed-toolbar video/audio insertion is available from a shared dropdown entry and uses the existing media creation dialog.

### v0.2.15 — 2026-04-15 — Fixed Toolbar Cross-Block Heading/List Transforms

**Severity**: patch

**What changed**: `FixedTextToolbarComponent` now allows heading changes and list conversion (`ordered`, `bullet`, `todo`) on cross-block text selections, matching the behavior scope that users already had in the floating text toolbar. The fixed toolbar keeps its existing layout; only the selection gating for block-level transforms changed.

**Why**: The fixed toolbar previously gated too much of its behavior behind text-format selection checks, which made multi-line selections feel weaker than the floating toolbar even though the underlying `TextToolbarHelper` APIs already support multi-block block transforms.

**Affected ai-skills files**:

- `blockcraft-plugins-formatting.md`
- `MIGRATIONS.md`

### Behavior Changes

- Cross-block text selections across editable, non-`plainTextOnly` blocks can now be converted to heading styles from the fixed toolbar.
- The same selections can now be converted between `ordered`, `bullet`, `todo`, and `paragraph` from the fixed toolbar.
- Link and inline-formula actions remain same-block only; on cross-block text selections their buttons stay visible but disabled in the fixed toolbar.

### v0.2.14 — 2026-04-13 — Selection: `isAllSelected` Means Block Selection Only

**Severity**: patch

**What changed**: `BlockSelection.isAllSelected` now returns `true` only when both `anchor` and `head` are `type: 'selected'` points. A cross-block text range that happens to start at offset `0` and end at the last block's `textLength` is no longer treated as "all selected".

**Why**: The previous implementation conflated "text selection covers full block boundaries" with "the selection endpoints are block/void selections". That caused block-level behaviors to leak into normal text ranges, including the floating text toolbar disappearing for multi-paragraph text selections.

**Affected ai-skills files**:

- `blockcraft-selection.md`
- `blockcraft.md`

### Migration Recipe

```typescript
// before
if (selection.isAllSelected) {
  // this also matched text selections like paragraph-start -> paragraph-end
}

// after
if (selection.isAllSelected) {
  // only block/void-style selections reach this branch
}

// if you need the old "full text coverage" check explicitly:
const coversWholeRange = selection.isStartOfBlock && selection.isEndOfBlock;
```

### Behavior Changes

- Cross-block text selections now remain text selections even when they cover whole paragraphs.
- Plugins such as the floating text toolbar and fixed toolbar will treat those ranges as format-able text instead of block-level "all selected" state.

### v0.2.13 — 2026-04-13 — Native Input Islands Inside Void / Block Nodes

**Severity**: patch

**What changed**: Native `input`, `textarea`, and `select` elements embedded inside BlockCraft blocks now bypass the editor's document-level `beforeInput`, hotkey, composition, paste, mouse, and selection pipelines. A custom widget can opt into the same isolation by adding `data-bc-native-input` on its root element. While one of these native controls is focused, `SelectionManager` clears the active `BlockSelection` instead of leaving stale editor selection state behind.

**Why**: The previous event model assumed text input only happened inside `EditableBlockComponent`. When a `void` or `block` node hosted a native form control, browser events bubbled to the root editor and could accidentally trigger document commands such as Enter-to-split, Backspace merge, mention triggers, slash transforms, or stale toolbar state.

**Affected ai-skills files**:

- `blockcraft.md`
- `blockcraft-block.md`
- `blockcraft-event.md`
- `blockcraft-input.md`
- `blockcraft-selection.md`

### New APIs / Features

- `data-bc-native-input` marker for non-form widgets that should be treated like isolated native input hosts

### Migration Recipe

```html
<!-- before: third-party editor or custom text widget inside a void/block node -->
<div class="widget-shell"></div>

<!-- after -->
<div class="widget-shell" data-bc-native-input></div>
```

```typescript
// before: trying to route block-local form edits through InputTransformer
// (not supported for void/block native controls)

// after: treat it as block-local state and commit via props / chain
onInput(event: Event) {
  this.updateProps({ value: (event.target as HTMLInputElement).value });
}
```

### Behavior Changes

- Typing, IME composition, paste, and keyboard shortcuts inside native form controls no longer reach the editor command pipeline.
- Focusing a native form control inside the editor clears the current `BlockSelection`.
- Root-level `beforeInput` plugins such as mention/slash style triggers will no longer react to text typed inside isolated native controls.

### v0.1.38 — 2026-04-07 — AI Skill Pack External Distribution

**Severity**: minor

**What changed**: The `ai-skills/` folder is now bundled with the npm package. New entry points added: `SKILL.md` (AI discovery, with frontmatter), `README.md` (human installation guide), `install.mjs` (one-command installer for Claude Code / Codex skill directories). The `ng-package.json` `assets` array gained `ai-skills/**/*`. New L1 doc `blockcraft-app.md` covers embedding BlockCraft in a host Angular app — DI tokens, `DocConfig`, init paths, persistence, readonly mode.

**Why**: External consumers (other Angular apps, AI coding agents working in those apps) need to access the skill pack without checking out the source repo. The new app-integration L1 closes a previously-undocumented gap.

**Affected ai-skills files**:

- `blockcraft.md` — added external usage section, file index, plugin list refresh
- `blockcraft-app.md` — NEW
- `SKILL.md` — NEW
- `README.md` — NEW
- `install.mjs` — NEW
- `MIGRATIONS.md` — NEW (this file)

**New APIs / Features**: none in `framework/`. Distribution-only release.

**Migration Recipe**: no code changes required. To start using the skill pack in an external project:

```bash
node node_modules/@ccc/blockcraft/ai-skills/install.mjs
```

---

### v0.1.37 — 2026-04-07 — Selection Model: anchor/head + Discriminated Points

**Severity**: minor (legacy types kept as `@deprecated` for backward compat)

**What changed**: `BlockSelection` switched from a `from`/`to`/`index/length` shape to an `anchor`/`head` model with a discriminated `ISelectionPoint` union (`type: 'text' | 'selected'`). New derived properties: `start`, `end`, `direction`, `collapsed`, `isInSameBlock`, `isStartOfBlock`, `isEndOfBlock`, `isAllSelected`, `isEmpty`, `contains()`. The legacy `INormalizedRange`, `IBlockRange`, `IBlockInlineRangeJSON`, `IBlockSelectionJSON` types are still exported but marked `@deprecated` and parsed for backward compat by `setSelection()`, `replay()`, and `createFakeRange()`.

**Why**: The old `from`/`to`/`index` shape conflated "where I clicked first" with "what's at the start of the document order", and didn't model whole-block selection cleanly. The new model uses true anchor/head (intentional origin vs current cursor) plus a discriminated point type, which makes type narrowing safe and ordering unambiguous.

**Affected ai-skills files**:

- `blockcraft-selection.md` (L2) — major rewrite
- `blockcraft.md` (L0) — Quick Reference section
- `blockcraft-block.md` (L1) — `setInlineRange` return type, EditableBlockComponent API

#### Deprecations

| Deprecated                                            | Replacement                                                                     | Removal version       |
| ----------------------------------------------------- | ------------------------------------------------------------------------------- | --------------------- |
| `BlockSelection.isCollapsed`                          | `BlockSelection.collapsed`                                                      | TBD (v0.3.x earliest) |
| `BlockSelection.getDirection()`                       | `BlockSelection.direction`                                                      | TBD                   |
| `INormalizedRange { from, to, collapsed }`            | `BlockSelection { anchor, head, ... }` or `INormalizedEndpoints { start, end }` | TBD                   |
| `IBlockRange / IBlockTextRange / IBlockSelectedRange` | `ISelectionPoint`                                                               | TBD                   |
| `IBlockInlineRangeJSON { index, length, ... }`        | `ISelectionPointJSON { offset, ... }`                                           | TBD                   |
| `IBlockSelectionJSON { from, to, ... }`               | `ISelectionJSON { anchor, head, ... }`                                          | TBD                   |
| `selection.from.* / selection.to.*` access            | `selection.anchor.* / selection.head.*` (or `start/end`)                        | TBD                   |

#### New APIs

```typescript
// On BlockSelection
selection.anchor                    // ISelectionPoint
selection.head                      // ISelectionPoint
selection.start                     // document-ordered first endpoint
selection.end                       // document-ordered last endpoint
selection.direction                 // 'forward' | 'backward'
selection.collapsed                 // boolean
selection.isInSameBlock             // boolean
selection.isStartOfBlock            // boolean
selection.isEndOfBlock              // boolean
selection.isAllSelected             // boolean
selection.isEmpty                   // boolean
selection.contains(blockId, offset?) // boolean
selection.toJSON(): ISelectionJSON
selection.toLegacyJSON(): IBlockSelectionJSON

// On SelectionManager
doc.selection.recalculate(execNext?, options?) // returns { value, next? }
doc.selection.nextChangeObserve()              // Observable, fires once
doc.selection.afterNextChange(fn)              // subscribe sugar
```

#### Migration Recipe

```typescript
// ── 1. Reading the current selection ──

// before
const sel = doc.selection.value
if (sel?.isCollapsed) { … }
const block = sel?.from.block
const offset = sel?.from.index

// after
const sel = doc.selection.value
if (sel?.collapsed) { … }
if (sel && sel.anchor.type === 'text') {        // narrow first!
  const block = sel.anchor.block                // EditableBlockComponent
  const offset = sel.anchor.offset
}

// ── 2. Building a selection JSON to save / replay ──

// before
const json: IBlockSelectionJSON = {
  from: { blockId, type: 'text', index: 0, length: 5 },
  to: null,
  collapsed: false,
  commonParent: parentId,
}

// after
const json: ISelectionJSON = {
  anchor: { blockId, type: 'text', offset: 0 },
  head:   { blockId, type: 'text', offset: 5 },
  commonParent: parentId,
}

// ── 3. setSelection / replay ──
//   Both signatures still work — legacy {from,to} is parsed by replay() and
//   createFakeRange(). New code should pass ISelectionPoint / ISelectionJSON.

// before
doc.selection.setSelection(
  { blockId, type: 'text', index: 0, length: 5 }
)

// after
doc.selection.setSelection(
  { blockId, type: 'text', offset: 0, block: editableBlock },  // anchor
  { blockId, type: 'text', offset: 5, block: editableBlock }   // head
)

// ── 4. Whole-block selection check ──

// before
sel.from.type === 'selected'   // worked but no narrowing helper

// after
if (sel.start.type === 'selected') {
  // sel.start.block: BaseBlockComponent (TS narrows automatically)
}
```

#### Behavior Changes

- Cross-parent selections (anchor and head under different parent blocks) are still rejected by `recalculate()` — that constraint hasn't changed. The constraint is documented as removable once `DocUndoManager` handles cross-parent selection snapshots.
- Root-block "gap-space" selections (zero-width spaces at document boundaries) now resolve to the first/last child block's start/end, enabling Cmd+A from any cursor position to select the whole document. This is additive — no consumer code change needed.

---

### v0.1.36 and earlier — Pre-skill-pack baseline

Releases before 2026-03-30 do not have entries in this file. For historical changes, run `git log packages/editor/framework/` and consult per-PR commit messages. Future contributors: please backfill entries here only if you're certain about the change scope.

---

## Severity Reference Card

| Change type                                            | Severity | Example                                                       |
| ------------------------------------------------------ | -------- | ------------------------------------------------------------- |
| Bug fix in framework internals, no public API affected | patch    | Fix race in `applyDelta` blot consistency check               |
| Doc-only fix in `ai-skills/`                           | patch    | Typo in `blockcraft-block.md`                                 |
| Bundled CSS adjustment, no class rename                | patch    | Tweak callout box-shadow                                      |
| New optional `DocConfig` field with a default          | minor    | Add `theme?: string`                                          |
| New plugin / new block / new embed                     | minor    | `BlockGapCreatorPlugin`                                       |
| New method on `BaseBlockComponent`                     | minor    | `getChildrenByIndex()`                                        |
| Mark old API `@deprecated` (still works)               | minor    | Selection v0.1.37 refactor                                    |
| Rename / remove an exported symbol                     | major    | Drop `IBlockSelectionJSON` (when actually removed)            |
| Change a method signature in a non-back-compat way     | major    | `setSelection(point, point)` → `setSelection({anchor, head})` |
| Behavior reversal users could observe                  | major    | Plugin hook fires before init instead of after                |
| Removal of a previously-deprecated API                 | major    | Drop `selection.isCollapsed`                                  |

When in doubt, treat the change as one severity higher and note the reasoning in the entry's "Why" field. Conservative is cheap; under-bumping can break consumers silently.

## Tooling Note

If you bump the package version but forget to add an entry here, the framework's `CLAUDE.md` rule says reviewers should request changes. There is currently no automated check enforcing this — add one (PreCommit hook? CI script?) when the team has time.
