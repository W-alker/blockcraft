# BlockCraft Editor - AI Skill Pack

> **Level 0: Overview & Router** — Always read this first. Load sub-skills on demand.
>
> Last updated: 2026-12-29 | Source: `packages/editor/` (also published inside `@ccc/blockcraft/ai-skills/`)

## 文档级媒体上传架构 `DocUploadManager`（未发布）

`CoreBlockCraftDoc` 新增文档级聚合根 `doc.uploads: DocUploadManager`（支持可选 `DocConfig.upload?: DocUploadConfig`），取代此前分散在 `ImageBlock` / `AttachmentBlock` / `VideoBlock` / `AudioBlock` 组件内部的上传状态机：
- **零 `blob:` 污染 Yjs**：`DocCRUD.insertBlockSnapshots` 与 `replaceBlockSnapshots` 在写入 Yjs 前自动剥离快照中的 `localObjectURL` 移交 `doc.uploads`，先广播 `Awareness` 再落盘空地址块；上传完成后先以 `ORIGIN_NO_RECORD` 写回远端 URL 再清 `Awareness`。
- **与虚拟滚动解耦 & 防脏写回**：上传任务与本地预览归属 `DocUploadManager`；写回前原子核验块在 `doc.model.exists(blockId)` 可达、非只读且 CAS 地址未被他人覆写；监听 `model.structureChange$` 在块被本机或协作者删除时立即 `abort()`。
- **失败原位续传 & 主动取消**：上传失败保留本地 `File` 句柄与预览，4 类媒体块统一提供「取消」与「重试」（直连宿主断点续传）。
- **协同存活判定**：`BlockCraftAwareness` 自动绑定 `doc.uploads.attachAwareness(...)`，采用发送端单调 `beat` 心跳（默认 5s）+ 接收端本机时钟超时巡检（默认 15s）+ 正常退出即时广播，彻底区分“正在上传”与“已中断/掉线”。详见 `blockcraft-app.md` 与 `MIGRATIONS.md`。

## 独立二级子包拆分：`adapters` / `adapters/bundled` / `adapters/yne` / `snapshot-viewer` / `markdown-stream`（0.12.39-beta.12）

`@ccc/blockcraft` 新增 5 个零 Angular / 零 Yjs 公开二级子入口（以及 2 个跨子包共享内部基础入口 `framework/block-std/primitives`、`snapshot-viewer/specs`），支持在非 Angular 前端、跨框架应用或纯 Node.js 环境中按需独立引入，主入口 `@ccc/blockcraft` 保持 100% 向后兼容转导出：
- `@ccc/blockcraft/adapters`：通用 HTML/Markdown ↔ `BlockSnapshot` 转换核（纯 Node 可跑，零 DOM / Shiki / KaTeX / Mermaid）。
- `@ccc/blockcraft/adapters/bundled`：内置 35 个块 + 10 个行内 Embed 的默认适配器注册表 `BUNDLED_ADAPTER_REGISTRY` / `createBundledAdapterRegistry`。
- `@ccc/blockcraft/adapters/yne`：有道云笔记 `text/yne-json`（纯 Node 可跑）与 HTML fallback 纯解析器（零 unified / Shiki / KaTeX / Mermaid）；编辑器剪贴板胶水（`YNE_CLIPBOARD_SOURCE_ADAPTER`、`parseYneClipboard`、`rehostYneAttachments`）留在主包 `editor/sources/yne/`。
- `@ccc/blockcraft/snapshot-viewer`：纯 DOM 快照渲染引擎 `createSnapshotRenderer` / `createBlockShell` / `SnapshotRenderEngine`（零 Angular / Yjs / unified）。动态物料（`date-card` / `person-card` / `weather`）的 Angular 渲染器归属主包 `editor/material-renderers.ts` 并导出为 `createMaterialRenderers()`，主入口 `createSnapshotRenderer` / `createMarkdownStreamViewer` 默认自动装配，子包按需显式传入或通过 DI 懒加载注册。
- `@ccc/blockcraft/snapshot-diff`：纯 TS / DOM 只读快照 Diff 投影与渲染子入口（`projectBlockSnapshotDiff`、`mergeRichDeltaWithInlineOps`、`createSnapshotDiffBlockRenderers`、`decorateSnapshotDiffDom`、`setSnapshotDiffActiveBlock`、`createSnapshotDiffViewer`；零 Angular / Yjs / unified）。直接复用 BlockCraft 修订模式原生的 `data-bc-revision-state` / `data-bc-revision-kind` 与 `--bc-revision-*` 浅暗主题令牌，补齐离线双快照对比所需的删除块拓扑回插、属性微胶囊、代码块 Diff 与删除表格行/幽灵卡。
- `@ccc/blockcraft/markdown-stream`：纯 DOM 流式 Markdown 渲染器 `createMarkdownStreamViewer` / `MarkdownStreamSession`（零 Angular / Yjs / 编辑器运行时，默认内置全量 `BUNDLED_ADAPTER_REGISTRY`），含 AST 驱动前缀冻结、容器浅层 patch 与流式代码高亮/Mermaid 节流优化。详见 `blockcraft-app.md`、`blockcraft-adapter.md` 与 `MIGRATIONS.md`。
- `@ccc/blockcraft/components/svg-icon`：独立多色图标注册子入口（`BLOCKCRAFT_COLOR_ICONS` / `provideBlockCraftIcons` / `registerBlockCraftIcons`，仅依赖 `@cses/ui/icon`，零编辑器运行时）。
- `@ccc/blockcraft/components/snapshot-viewer`：独立轻量 Angular `<bc-snapshot-viewer>` 子入口，导出 `SnapshotViewerComponent`、宿主同步/懒加载扩展 DI Token（`provideSnapshotViewerExtensions` / `provideSnapshotViewerAsyncBlockRenderers`）以及公共 SVG 解析与选项合并 helper（零编辑器/Yjs 运行时）。

## 移除 `@angular/material`、Zoneless 兼容与 DTS 修复（未发布）

`@ccc/blockcraft` 已彻底移除 `@angular/material` 源码导入与 `peerDependencies`：工具栏、块菜单、抓手与斜杠菜单统一直接使用 `@cses/ui` 的 `<cs-icon useSvg>` 渲染多色图标，并内置导出 `BLOCKCRAFT_COLOR_ICONS` / `provideBlockCraftIcons()` / `registerBlockCraftIcons()` 将 16 个 BlockCraft 多色块图标注册到 `CsIconRegistry`（未命中时由 `CsIconComponent` 自动降级到 DOM `<symbol>` `<use>`），`SnapshotViewerComponent` 同步切至 `CsIconRegistry` + DOM `<symbol>` 兜底。领域基类重命名并公开导出为 `CoreBlockCraftDoc` 与 `CoreClipboardManager`，彻底消除发布 DTS 中的 `BlockCraftDoc$1` / `ClipboardManager$1`。全包 162/162 组件均启用 `OnPush`、零旧控制流（`*ngIf`/`*ngFor`）、零 `isInAngularZone()`，并已通过无 `zone.js` 的 `provideZonelessChangeDetection()` 验证。详见 `blockcraft-app.md`、`blockcraft-plugins-block.md` 与 `MIGRATIONS.md`。

## 行内图片与行内对象左右环绕收口（0.12.33）

行内图片、形状、艺术字、贴纸的环绕模式统一收口为贴边原生 CSS `float: left / right`（**左环绕** `wrap-left` 图标 `bc_fuwenben-qianruzuo`、**右环绕** `wrap-right` 图标 `bc_fuwenben-qianruyou`），移除旧双侧 DOM 分片投影模块 `inline-fragment-layout.ts`。历史 `{ wrap: true, side: 'auto', x }` 数据在读取渲染时按 `x >= 0.5` 自动归位右环绕、`< 0.5` 归位左环绕，不静默改写 Yjs 文档；`toView` 直接静态输出浮动与仅水平避让间距（上下 `0px`），行内图片 1:1 铺满（`object-fit: fill`），`SnapshotViewer` 与分页打印同构生效；块级图片工具栏（流式与浮动）同步提供“左环绕 / 右环绕”直接转换。详见 `blockcraft-inline.md`、`blockcraft-plugins-toolbar.md`。

段前距 `psb`、段后距 `psa` 统一支持 0–240pt，共用 `normalizeParagraphSpacing()` 校验。模板首段避让可结合 `nextParagraphStyle: 'body'`，使段末回车恢复正文默认样式。详见 `blockcraft-block.md`。

对象顶部浮动抓手可通过 `overrides.native.objectFloatingHandles` 独立收起（默认 `true`），不影响正文块菜单与整体选中缩放；配置与投影见 `blockcraft-app.md`、`blockcraft-theme.md`。

轻编模式整组选中时显示选框及缩放抓手，编辑组内文字时隐藏祖先组合框；点击对象边缘可重新选中，沿边拖动可调整对象位置；轻编默认开启移动，宿主显式禁移覆盖仍生效；公共入口按 Schema 拾取本体或边缘，正文与缩放控件保留原有职责。`native.groupOutline` 保留总开关语义，`native.groupContentOutline` 独立控制组内聚焦提示；配置与主题投影见 `blockcraft-app.md`、`blockcraft-theme.md`。

组合创建、整体缩放和边界重算写入的像素尺寸最多保留两位小数；预览保留计算精度，图片等原生比例成员的 `wr/ar` 继续保留四位/六位精度。等比意图和尺寸边界不受取整误差影响，见 `blockcraft-block.md` 的 Fixed Object Groups。

专注（immersive）默认停用已安装的文字、代码标记、对象、内容区域、贴纸、物料及组合浮动工具栏，以及浮动/组合对象的布局控件与移动；正文流式媒体（图片、视频、嵌入块）与行内/环绕图片的缩放、拖拽（`native.flowMediaControls`）以及选中工具栏（`imageToolbar.enabled`、`embedToolbar.enabled`，浮动/组合内图片仍受 `layoutControls` 约束）在全档位默认可用，悬停显框（`hoverControls`）与图注联动（`imageToolbar.contentSelection`）继续随编辑模式切换。独立开关由原生与插件声明，保留输入和格式快捷键，详见 `blockcraft-app.md`、`blockcraft-plugins-formatting.md` 与 `blockcraft-plugins-toolbar.md`。

## 正文块抓手偏好（未发布）

`blockController.enabled` / `hoverMenu` 不再随编辑模式或五档体验切换；默认均为 true，专注模式也保留正文块操作入口。宿主通过插件 overrides 保存用户偏好，`native.layoutControls` 不控制此入口。只读、锁定、移动权限保持原规则；详见 `blockcraft-plugins-block.md`。

## 缩放选框样式归属（未发布）

`ShapeResizerComponent` 统一管理 1px 边框和抓手定位，新增 `frameOffset` / `frameRadius` 可选输入；块内与衬底浮层复用同一组件样式，不复制计算样式。详见 `blockcraft-block.md`、`blockcraft-theme.md`。

## 形状文字填充范围（未发布）

形状文字填充支持整块、划词与光标三个命令范围，覆盖纯色、渐变、无填充及不透明度；行内新增原子 `t:fill` JSON 字符串。文字片段覆盖对象默认填充，普通字体颜色命令可替换片段填充；轮廓、阴影和变形继续作为对象效果。见 `blockcraft-plugins-toolbar.md`、`blockcraft-inline.md`、`blockcraft-adapter.md`、`blockcraft-theme.md`。

## 无 UI 对象选择（未发布）

`ObjectSelectionController` 提供模型对象目录、作用域、选择/清除、连续范围、前后遍历与定位；目录按需缓存，不要求视图挂载。
可选 `ObjectSelectionPlugin`（不在 bundled 中）提供临时选择模式与可替换 Tab 策略，不提供面板。宿主自定义窗格、按钮和 CDK 预览；示例为 Playground `/examples/object-selection`。
普通正文不扫描对象坐标；模式测量只发生在显式手势开始，移动预览按帧合并。非连续/跨父级多选明确失败，不另建实际选区。
使用与公开合同见 `blockcraft-app.md`、`blockcraft-plugins-block.md` 和 `blockcraft-selection.md`。


## 衬底对象命中（0.12.12）

普通文字指针不再扫描衬底对象的坐标边缘带。真实可见入口与显式模型选择仍可选中对象，
已选中对象的独立抓手、拖动/缩放/旋转及原权限保留；完全被覆盖的对象暂不提供新的 UI 选择入口。
详见 `blockcraft-selection.md` 与 `blockcraft-block.md`。

## 表格边缘操作（0.12.11）

表格改为悬停内部线型行列抓手和单格右侧圆点，点击打开紧凑图标工具栏；矩形区域选择完成后直接显示图标条。单格与区域图标条增加“插入行/列”，hover、点击或键盘打开四向插入面板，复用现有结构命令。颜色/对齐 hover 展开，其中对齐使用两排图标。整表抓手由 BlockControllerPlugin 的完整菜单和拖拽能力承载，列宽/全屏归入其中；通用抓手跳过表格本体，内部内容菜单不再混入整表设置。
单格光标无选区底色，矩形选择支持拖选及 Shift 点击扩展；行列拖排、合并、协作锚点与撤销继续复用现有模型路径。
整表 controller 右侧横排全屏和自动列宽快捷图标；基础操作由表格自己的 `tableToolbar.enabled` 管理，不依赖全局 controller 或布局开关。专注模式保留快捷按钮和行列抓手，单格文字聚焦不自动显示圆点或菜单；自动列宽投影现有状态与撤销，全屏时快捷按钮隐藏。
边缘控件置于独立 CDK 层并遵守滚动可见范围，普通态/展开态复用命令与组件；展开态保留顶部结构工具栏和底部缩放栏，隐藏末尾加号，行列抓手继续使用 CDK 层；入口与菜单带轻量动画并支持减少动态效果。策略详见 `blockcraft-block.md` 和 `blockcraft-plugins-inline.md`。

## 公共五档编辑体验（0.12.6）

`EDITOR_EXPERIENCES` 在 editor 包定义五档稳定 ID、顺序与默认文案；宿主使用 `interaction: {experience: 'light'}` 或 `doc.interaction.setExperience('light')`。
五档映射为 focus→immersive、light/mixed→mixed、layout/design→design；原生和插件字段通过 `experiences` 声明各档差异。
插件注册表按已安装能力解析，后装插件继承当前档位；显式用户覆盖最后生效。Playground 不再维护独立组合。
旧三模式 API 保持兼容；宿主仍负责 UI、偏好保存和业务覆盖。完整用法见 `blockcraft-app.md`、声明方式见 `blockcraft-plugin.md`。

## 嵌入工具栏按档位显示（未发布）

`EmbedFrameExtensionPlugin` 导出 `EMBED_TOOLBAR_INTERACTION`，声明 `embedToolbar.enabled`。
专注和轻量关闭可编辑嵌入的浮动工具栏，混排/布局/设计保留整块选中触发；覆盖统一网页及旧 Figma/掘金嵌入。
只读/锁定嵌入保留原有重新加载与外部打开，仍不允许编辑转换；切档不重载 iframe、不改尺寸和内容。
配置关闭取消旧任务，重新开启等待下一次选中；不增加 hover 入口。详见 `blockcraft-plugins-toolbar.md`。

## 网页卡片工具栏按档位显示（未发布）

`BookmarkBlockExtensionPlugin` 导出 `BOOKMARK_TOOLBAR_INTERACTION`，声明 `bookmarkToolbar.enabled`。
专注、轻量和只读关闭浮动工具栏，混排/布局/设计整块选中后延迟 200ms 显示；不通过 hover 弹出。关闭配置取消旧任务并收起工具栏，重新开启后等待下一次选中。
卡片内的链接跳转、卡片数据、视图转换与顶部固定工具栏不变，详见 `blockcraft-plugins-toolbar.md`。

## 分割线样式按钮与按档位展开（0.12.9）

`DividerExtensionPlugin` 导出 `DIVIDER_TOOLBAR_INTERACTION`，声明 `dividerToolbar.enabled/autoOpen`。
专注关闭插件入口；轻量、混排和布局整块选中后延迟 200ms 显示样式按钮，点击展开设置；设计自动展开设置。
切档按当前有效选区同步入口与展开状态；禁用/只读关闭两个浮层并取消旧任务。配置与焦点规则见 `blockcraft-plugins-toolbar.md`。
分割线选中、块间输入和顶部固定工具栏不变，详见 `blockcraft-plugins-toolbar.md`。

## 表格结构工具栏按档位显示（未发布）

`TableBlockBinding` 导出 `TABLE_TOOLBAR_INTERACTION`，声明 `tableToolbar.enabled/textFocus`。
专注关闭结构浮动工具栏；官方轻量只在选中行、列或单元格区域时显示；混排及以上保持文字聚焦即显示。
普通态与全屏一致，未安装插件保持原行为；输入、结构选择、列宽调整及顶部固定工具栏不变。
详见 `blockcraft-plugins-inline.md` 与 `blockcraft-block.md`。

## 附件工具栏按档位触发（未发布）

`AttachmentExtensionPlugin` 导出 `ATTACHMENT_TOOLBAR_INTERACTION`，声明 `attachmentToolbar.hoverOpen/selectionOpen`。
各档位保留悬停；混排/布局/设计另外支持单个附件整体选中时显示并保留工具栏。
专注与 官方轻量档关闭选中触发，整篇只读也只保留原悬停/触屏入口。
操作权限与固定工具栏不变。详见 `blockcraft-plugins-toolbar.md`。

## 文字浮动工具栏按档位延迟（未发布）

`textToolbar.openDelay` 配置选区停止变化后自动显示浮层的等待时间（0–2000ms，默认 200ms）。
官方轻量档与混排等正常档统一为 200ms，专注仍关闭浮层；切换本插件配置取消旧任务，固定工具栏与快捷键保持不变。
详见 `blockcraft-plugins-formatting.md`。

## 正文块操作按档位配置（未发布）

`BlockControllerPlugin` 通过 `BLOCK_CONTROLLER_INTERACTION` 声明 `plugins.blockController.enabled/hoverMenu`。
专注预设关闭入口；官方轻量档保留点击菜单、关闭自动 hover 菜单，其他档位沿用原行为。
配置不改变固定工具栏、块间光标输入、快捷键和文档数据。详见 `blockcraft-plugins-block.md`；共享浮层的可选自动打开开关见 `blockcraft-toolbar.md`。

## 迷你对象工具栏（未发布）

对象格式、整组、块级图片和内容区域浮动工具栏采用紧凑快捷条与圆形展开/收起按钮。
主入口新增 `FloatingToolbarComponent`、`FloatingToolbarState`、`FloatingToolbarOptions`；
插件创建时可配置 `collapsed`，运行时调用 `setCollapsed()`，同一实例跨选区保留状态。
复用与职责边界见 `blockcraft-toolbar.md`，插件 API 见 `blockcraft-plugins-toolbar.md`。

## 编辑交互模式（未发布）

`DocConfig.interaction` / `doc.interaction` 提供统一策略配置、按原生功能和插件分组的覆盖，以及 `mixed`（默认）、`immersive`、`design`。
混合保留直接编辑和选中操作，悬停不显示对象边框/抓手；沉浸保留文字编辑、收起对象控制点并禁止已有对象拖动；
设计保留直接文字编辑，在文本框、艺术字和带文字形状聚焦时显示八向缩放抓手。
设计模式的内部选区同时显示最近对象的浮动工具栏；组合不继承成员选区，跨对象选区不推定归属。
以上为未覆盖的预设行为。`configure()` 原子替换配置，`setOverrides()` 替换覆盖，`set()` 选择预设并清空覆盖。
`policyChanges$` 通知完整配置，插件与主题消费有效策略；旧 `interactionMode` 保留为兼容别名。
插件通过 `defineInteractionConfig()` + `DocPlugin.interactionConfigs` 注册字段、默认值和校验；
`doc.interaction.get(声明)` 类型化读取，`definitions` 驱动调试表单，`presets` 提供实例完整预设。
框架不维护插件字段名单；接入与生命周期见 `blockcraft-plugin.md`。
配置为本地 UI 状态，不写快照、Yjs 或 Undo，不改变文档布局类型与锁定权限。
宿主接入见 `blockcraft-app.md`，命中/输入边界见 `blockcraft-selection.md`。

## 应用标题的字号与行高（未发布）

`TextToolbarHelper.applyHeading(level, selection?)` / `applyHeadingToBlocks(level, blockIds)`
设置标题级别并清除整段、行内、段落默认字符及待输入格式中的字号／缩放／行高覆盖，
使 1–4 级标题采用现有主题默认样式。其他字符和段落格式保留；取消标题保持原行为。
工具栏、快捷键与块转换入口采用此规则；低层属性更新和旧快照加载不自动清理。
命令合同见 `blockcraft-plugins-formatting.md`，转换入口见 `blockcraft-plugins-block.md`。

表格支持一次性 `fitColumnWidths()`、双击列边界和“适应宽度”菜单；`optimizeColumnWidths()` 按正文宽度预算智能调整整表。范围、合并格、缩放与撤销契约见 `blockcraft-block.md`。

新建表格默认开启持续“自动列宽”（`props.columnSizing: 'auto'`）；已有表格可通过 `setAutoColumnWidths(true)` 开启。
原生表格布局随内容与容器变化，派生列宽不写协同数据；手动拖宽或一次性列宽命令固定当前布局。
旧表格缺省仍使用 `colWidths`，详细边界见 `blockcraft-block.md` 的“持续自动列宽”。
普通 HTML 导入优先采用 `colgroup` 的可解析列宽，否则默认自动；Markdown 导入默认自动。显式 HTML 模式与往返规则见 `blockcraft-adapter.md`。

纯文本 `snapshots2Text()` 默认保留 editable block 的 Tab 缩进与 ordered 编号；传 `{includeBlockFormatting: false}` 可提取原始正文。完整块复制与局部文字复制边界见 `blockcraft-adapter.md`。

填写区侧边工具栏支持固定尺寸／内容自适应双向切换：`toggleSizeMode()` 按当前布局冻结尺寸，`resetHeight()` 保留宽度、清除固定高度。
仅 `wr` 或旧 `width` 的快照保持自然高度；尺寸读取与保存契约见 `blockcraft-block.md` 的“Render-unit 响应式尺寸”。
>
宿主可通过框架公共 `BLOCK_EXPANSION_HOST` / `BlockExpansionHost` 为 Mermaid、表格等块提供内容区展开；合同与接入规则见 `blockcraft-app.md` 的“通用块展开策略”。

> **How to use this pack**:
> 1. Read this file (L0) — get the mental model and find the right sub-skill via the routing table.
> 2. Read the L1 task guide for your task — copy templates, follow checklists.
> 3. Read L2 deep dives only when L1 isn't enough or you're modifying framework internals.
>
> **External users**: this skill pack is bundled with the npm package. AI agents can discover it via `SKILL.md` (frontmatter present); humans see `README.md` for installation and the one-command installer (`install.mjs`).

## 对象轻量选择入口（未发布）

形状保留外框 8px 命中带（外侧 6px、内侧 2px）；整块悬停、内部文字聚焦或键盘聚焦边缘按钮时显示 1px 淡虚线；
点击选择、沿边拖动，整块选中后显示缩放/旋转与有限参数调整点。自由节点通过右键菜单的“编辑顶点”显式进入；
进入后暂时隐藏聚焦框和缩放/旋转控件，Esc 或“完成顶点编辑”退出，已有形状数据保持兼容。正文和空形状双击创建文字沿用原行为。

文本框、艺术字及填写区整块悬停或内部聚焦时，同时显示细边框和顶部浮动抓手，不再显示四个轻量 L 角。
文本框、艺术字、图片及填写区的悬停/内部编辑边框统一为 1px 淡虚线，整体选中后使用同位置的 1px 实线，沿用各类对象原有虚线偏移；填写区自身背景和装饰边框保持不变。
点击顶部抓手或用 Enter/Space 激活可整块选中，随后显示既有缩放与旋转控件；正文继续直接编辑和划选。
顶部抓手可选中整块；文本框、艺术字还可通过抓手或细边直接拖动，填写区仅由顶部抓手启动正文流排序，保留既有缩放与内部文字编辑。详见 `blockcraft-block.md` 的“对象轻量选择入口”。

## 独立区域内容与组合文档（未发布）

`DocumentCompositionSession` 将共享 Yjs 与宿主提供的区域 JSON 组合成独立 `editorDoc`。
`DocConfig.contentComposition` 或 Builder 的 `.contentComposition(session)` 显式启用；默认关闭，普通文档不变。
网络 provider 只连接传入会话的 `sharedDoc`，不能连接 `doc.yDoc` / `session.editorDoc`。
区域以稳定 `id` 和容器 `blockId` 绑定，不解释业务 name/user/tenant；接入示例见 `blockcraft-app.md`，
数据归属、增量同步、撤销和不支持的跨域操作见 `blockcraft-data.md`。

## 图片插入后的光标（未发布）

内置用户插图入口将流式图片的光标放到图片后的 `gap(after)`，浮动图片保持对象选中。
上传完成不会抢回焦点。图片前后 gap 上的 Enter 使用统一输入路径，按 gap 方向插段落；
说明文字和整图选中的快捷键不变。入口及边界见 `blockcraft-plugins-toolbar.md`。

## 可配置对象动画（未发布）

默认浮动动画入口暂时全部移除：对象侧栏不显示“动画”页签，单选、组合及混选不再自动创建独立动画侧栏。
普通编辑工具栏保留；宿主显式装配的设置组件、动画 API、已有数据及播放行为继续支持。
`doc.objectAnimation` 统一管理设置、预览与阅读播放；`props.animation` 是原生 CSS animation 简写，
不另存 effect/duration 等字段。默认无动画；编辑和只读模式均按可视区域播放，编辑对象时暂停。面板调整后自动预览、确定后保存并结束选中编辑。
配置和 CSS keyframes 契约见 `blockcraft-block.md`，宿主与 Snapshot Viewer 见 `blockcraft-app.md`。


## 正文字重（未发布）

固定工具栏的文本设置支持独立字重。正文复用 `s:fontWeight` 字符串保存数值，旧 `a:bold` 保持可读。
设置、加粗快捷命令、格式刷、段落默认格式和 HTML 交换的规则见 `blockcraft-plugins-formatting.md`、`blockcraft-inline.md`、`blockcraft-adapter.md`。

## 文档右键菜单（未发布）

Bundled 装配新增 `ContextMenuPlugin`（`context-menu`）：复制、剪切、粘贴、粘贴为、文本设置、段落设置与全选。
粘贴为支持保留格式、纯文本、按 Markdown 解析；宿主手动装配方式及浏览器限制见
`blockcraft-plugins-util.md`。现有快捷键与粘贴后格式切换保持原行为。

## 文本对象内容自适应（0.11.15）

文本框和横排、非路径艺术字可设置 `textAutoFit: 'resize-shape'`。
固定工具栏选样式后，点击放置默认自适应，拖拽绘制保持固定尺寸；Schema/API 未指定该属性时仍为固定尺寸。
`width/height` 保留用户设定，派生的 `textFit` 保存内容轴测量值。有效尺寸必须通过块的
`normalize*Props()`、`doc.objectFormat.resolve()` 或对象布局读取；不要把原始 height 当作自适应后的高度。
规则、撤销和限制见 `blockcraft-block.md`；设置入口见 `blockcraft-plugins-toolbar.md`。
浮动对象的固定尺寸按需挂载、自适应常驻与虚拟渲染边界见 `blockcraft-perf.md`。


## 表格初始内容（未发布）

`TableBlockSchema.createSnapshot(rows, columns, values?)` 新增可选的 `string[][]` 参数。
有 values 时要求 1–100 行、1–50 列，与声明尺寸完全一致；单元格最多 4000 字符，总计 120000 字符。
内容按纯文本生成原生段落，不解析 HTML。省略 values 保持原有空表行为。
Agent 查询 `blockcraft.block.table` 后可使用 `[rows, columns, values]` 一次生成完整表格，进入宿主的统一修订事务。

## 文档设计入口

单次粘贴／文件导入新增的协同内容默认限制 1.5 MB（1,572,864 字节），使用独立 Yjs
编码计量；超限在写入前整次拒绝。`DocConfig.maxIncomingContentBytes` 可配置上限，
宿主自定义导入在转换前调用 `checkIncomingSourceSize()`，转换后通过
`checkIncomingContentSize()` 接入；明显超限时预检会跳过转换／Yjs 编码。
不是上传文件或整篇文档大小限制；
计量口径与宿主示例见 `blockcraft-app.md`。

制作、美化可编辑文档，读取 [blockcraft-document-design](document-design/SKILL.md)，
按需进入布局/对象、文字/段落、视觉配方或执行验证。它独立于框架开发指南，随本包分发；
编辑器内 `@ccc/blockcraft-agent` 通过 `blockcraft.skill.document-design` 按需暴露同源内容。

## What is BlockCraft?

整体选中的浮动对象支持无修饰键方向键微调，每个事件移动 1 个文档布局像素。
首次立即反馈，重复事件按帧累积写入；一次连续按住方向键合并为一次撤销。
撤销通过 `captureUndoItem(callback, continuation?)` 续接栈顶记录，详见 `blockcraft-data.md`。
单选、多选、整组及组内成员共用 Placement 位置事务和撤销；缩放不改变布局步长。
文本选区、流式块导航和修饰键组合保持原行为，详细边界见 `blockcraft-selection.md`。

通用网页嵌入 `embed` 提供内置 `blockcraft.block.embed` Agent 能力，创建参数为
`[真实 HTTP/HTTPS URL]`。已上传 HTML 使用此块；图片使用 `image`，其他文件使用
`attachment`。文件生成、上传与凭证归宿主，块参数与修订继续走既有 Agent 校验路径。

A block-based rich text editor built on **Angular (standalone components)** + **Yjs (CRDT)**. It provides:
- A tree of typed blocks (paragraph, image, table, callout, etc.)
- Real-time collaboration via Yjs
- Plugin system for extensibility
- Inline editing with a custom Blot tree (not Quill/ProseMirror)
- HTML and Markdown import/export via AST walkers

## 段落对齐速查

`textAlign: 'justify'` 为两端对齐；`textAlign: 'distributed'` 为包括末行的分散对齐。
沿用块属性事务与 Undo，默认左对齐不变。支持范围、CSS 映射和浏览器边界见
`blockcraft-block.md`，工具栏见 `blockcraft-plugins-formatting.md`，HTML 映射见 `blockcraft-adapter.md`。

整体选中容器块时，固定格式工具栏将字体、段落与标题操作应用到内部可编辑文本叶块；
嵌套容器会递归展开，图片和 `plainTextOnly` 叶块跳过。目标与只读限制见
`blockcraft-plugins-formatting.md`。
表格单元格区域选区同样作用于选中可见单元格内的文本块；合并单元格只处理一次。
工具栏悬停导致浏览器恢复表格旧 gap 光标时，模型区域选区保持；编辑区内的新点击仍改变选区。
非可编辑流式块可设置段前、段后间距；没有可编辑文本后代的对象选区只显示这两个字段。

## 贴纸块速查（未发布）

`sticker` 是内置 SVG 预设的独立对象块。快照只存 `presetId`、`presetVersion`、固定 `width/height`、可选的稀疏 `colors` 和定位/旋转；SVG 源码及默认颜色仅在 `STICKER_PRESETS` 中。用 `StickerBlockSchema.createSnapshot('sunburst')` 创建，改色使用 `setStickerColor(preset, props.colors, slot, hex)` 后通过 DocCRUD 写入；恢复默认时把 `colors` 设为 null 删除属性。详细契约见 `blockcraft-block.md`，导入导出见 `blockcraft-adapter.md`。

## 对象交互装配速查

普通容器内的可浮动对象可通过既有布局菜单或 Placement API 移入根层唯一的
`placement-layout`。对象脱离原容器，转换使用根层坐标；切回流式落在根层，
Undo 恢复原归属。组合内部成员仍不能单独切换布局，详见 `blockcraft-block.md`。

`ObjectDragPlugin` 统一块态图片、贴纸、形状本体及文本框/艺术字/组合块移动手柄的选中和拖拽。
手动装配放在 `ObjectFormatToolbarPlugin`、`ImgToolbarPlugin` 之后；bundled 装配已包含。
Schema 的 `objectDrag` 和视图区域标记见 `blockcraft-plugins-block.md`；工具栏保留专属编辑职责。

组合缩放时，日期和天气块保持原宽高比，按两条轴中较小的倍率等比绘制；
文本框继续原生重排。日期、天气组件的只读 `contentScale` 返回当前模型推导的内容倍率，
供预览恢复使用；它不是持久化字段。具体规则见 `blockcraft-block.md` 的 Fixed Object Groups。
组合四角等比缩放同步艺术字字号，四边调整保留字号；文字、路径预览与持久化共享缩放规则，
尺寸和字号共同撤销。普通文本框字号保持不变。

## 宿主链接转块（0.12.4）

LINK_BLOCK_RESOLVER 是链接／书签插件共享的业务扩展点，支持异步解析为已注册块、明确拒绝或回退内置网页。
解析不修改正文，框架统一管理源范围、权限边界、取消与 Undo；Provider 示例和合同见 `blockcraft-app.md`。

## Core Concepts

基础内容契约统一归属 `framework/model/`（DDD Shared Kernel），聚合入口为
`@ccc/blockcraft/framework/model`：包含 Block/Inline 节点类型、基础属性、Delta、
行内属性、持久化排版标识、元数据和通用 `BlockDescriptor` / `BlockSnapshot`，
无 DOM、Angular、Yjs 或编辑器全局注册表依赖。
排版算法、运行时服务、Schema 与 UI 不属于共享模型；编辑器 `IBlockSnapshot` 仍依赖
`BlockCraft.BlockFlavour`，并保留原递归和接口增强语义。已有主入口与旧类型路径继续兼容。
通用快照缺省接受字符串 flavour，可由泛型限定整个子树；它不表示已通过编辑器 Schema 校验。
输入、选区、块和行内运行时是文档编辑上下文的内部模块，不要求每个目录对应独立 npm 入口。

文件、消息、链接预览、天气属于宿主能力契约，统一从
`@ccc/blockcraft/framework/ports` 导入 `DocFilePort`、`DocMessagePort`、
`DocLinkPreviewPort`、`DocWeatherPort` 及相关数据类型。该入口只有类型，不带入 Angular、
DI Token 或默认实现；文件和取消操作仍使用 `File` / `FileList` / `AbortSignal` 浏览器类型。
原服务类与 Token 从主入口导入的方式不变；默认实现和继承兼容说明见 `blockcraft-app.md`。

仅需 `global/utils` 中的文件、函数、Delta、URL、DOM、颜色、文本、比较或图片工具时，
使用独立公共入口 `@ccc/blockcraft/global/utils`，避免加载编辑器主入口。该入口没有第三方运行时依赖，
原主入口继续转导出同一份实现；完整 API 和环境要求见 `blockcraft-app.md`。
`global/env`、`global/logger`、`global/exceptions`、`global/decorators`、
`global/types`、`global/resource-placeholder` 同样提供独立子入口，无第三方运行时依赖。
资源占位器在创建时需要浏览器 DOM 和配套样式；这些子入口不包含 Angular 指令。
需要组合使用多类工具时可从 `@ccc/blockcraft/global` 聚合入口导入；该入口仅转导出
上述七个子入口，同样不加载编辑器或第三方运行时。

轻量排版、对象格式和分页计算也有按源码路径命名的独立入口：
`@ccc/blockcraft/framework/block-std/typography`、
`@ccc/blockcraft/framework/block-std/block/object-format`、
`@ccc/blockcraft/framework/modules/pagination/engine`。
基础 `BlockNodeType` / `IBlockProps` 优先从 `@ccc/blockcraft/framework/model` 导入；
`@ccc/blockcraft/framework/block-std/types/block-base` 保留为兼容入口。
这些入口的运行时及类型声明均无需 Angular、Yjs 或编辑器主入口，原主入口继续兼容；
具体用途和 DOM 边界见 `blockcraft-app.md` 的“轻量领域能力与基础类型入口”。

| Concept | Description | Key Class/File |
|---------|-------------|----------------|
| **Doc** | Central orchestrator; owns all subsystems | `BlockCraftDoc` in `framework/doc/` |
| **View Scale** | Host-controlled 50%–200% visual scale with normalized editor geometry | `DocumentViewScaleManager` at `doc.viewScale` |
| **Model Graph** | DOM-free, read-only Yjs tree queries for mounted or unmounted blocks | `BlockModelGraph` in `framework/doc/model-graph.ts` |
| **Block Readonly** | Owner-aware, inherited write protection resolved from `meta.lock` against the model graph | `BlockReadonlyManager` in `framework/doc/block-readonly-manager.ts` |
| **Mutation Policy** | Optional host-defined guard for structural, instance-meta and undo/redo mutations | `BlockMutationPolicyManager` in `framework/doc/block-mutation-policy.ts` |
| **Revision** | Track-changes domain for non-destructive proposals and undoable decision materialization | `DocumentRevisionManager` at `doc.revisions` |
| **Block** | A node in the document tree; has flavour, nodeType, props | `BaseBlockComponent` / `EditableBlockComponent` |
| **Plugin** | Extends editor behavior; event handlers + hotkeys | `DocPlugin` in `framework/plugin/` |
| **Inline** | Rich text within editable blocks; Blot tree on Y.Text | `InlineRuntime` in `framework/block-std/inline/` |
| **Selection** | Anchor/head selection model over blocks | `SelectionManager` in `framework/modules/selection/` |
| **Input** | Intercepts `beforeInput`, writes to Y.Text directly | `InputTransformer` in `framework/modules/input/` |
| **Table Model** | DOM-free table coordinates, merged-cell closure and stable-ID rectangle targets | package-internal `framework/modules/table/` |
| **Virtualization** | Optional model-first root-child windowing; root placement children virtualize individually | `RootVirtualizationManager` in `framework/modules/virtualization/` |
| **Object Layout** | Word-like inline/top-bottom/under/over states plus fixed-pixel object grouping, projected onto Schema-gated block placement | `BlockPlacementManager` in `framework/modules/object/` |
| **Object Sizing** | Placement-plane-relative `wr/ar` sizing with legacy pixel compatibility | `BlockObjectSizingManager` in `framework/modules/object/` |
| **Object Format** | DOM-free Shape/TextBox/WordArt geometry, paint, line, effects and text-frame normalization plus mixed batch writes | `BlockObjectFormatManager` at `doc.objectFormat` |
| **Resource Placeholder** | Reusable image/video/iframe loading, failure, retry and intrinsic-size coordination | `BcResourcePlaceholderDirective` in `components/resource-placeholder/` |
| **Block Navigation** | Mode-independent stable-ID reveal without changing selection or focus | `BlockCraftDoc.navigateToBlock()` |
| **Pagination** | Pure page layout + reversible live view + print/PDF | `PaginationPlugin` + `framework/modules/pagination/` |
| **Event** | Three-tier event dispatcher (block→flavour→global) | `UIEventDispatcher` in `framework/block-std/event/` |
| **Chain** | Fluent builder for sequencing mutations | `DocChain` in `framework/chain/` |
| **Schema** | Block registration: flavour, component, createSnapshot | `SchemaManager` in `framework/block-std/schema/` |
| **Block Agent Contract** | Optional Block-owned AI semantics plus explicit create/write grants | `blocks/<block>/agent/` + `defineBlockAgentCapability()` |
| **Inline Embed Agent Contract** | Optional Embed-owned AI semantics plus an explicit insert grant | `embeds/<embed-key>/agent/` + `defineInlineEmbedAgentCapability()` |
| **Bundled Capabilities** | Fresh full-editor schemas, embeds, plugins and insert-material projection for each Doc/surface | `createBundledEditorCapabilities()` in `editor/bundled-capabilities.ts` |
| **Adapter** | HTML/Markdown ↔ BlockSnapshot conversion with co-located Block/Embed contributions | `blocks/*/adapter/`, `embeds/*/adapter/`, `adapters/registry/` |

## Block Types Taxonomy

对象格式写入精度由 `storeObject*()` 统一收敛：效果/渐变角度和效果尺寸、
内边距取整，轮廓宽度按 `0.25px`，比例等字段最多两位小数；旧值读取不迁移。
范围与调用约定见 `blockcraft-block.md` 的 Unified Object Format Capability。

Three `nodeType` categories:

| nodeType | Description | Base Class | Examples |
|----------|-------------|------------|----------|
| `editable` | Has inline text (Y.Text), no children | `EditableBlockComponent` | paragraph, code, bullet, ordered, todo, blockquote, caption, mermaid-textarea, word-art |
| `void` | No children, no text | `BaseBlockComponent` | divider, image, bookmark, attachment, formula, video, audio, embed-blocks (embed; legacy figma, juejin), weather, date-card, person-card |
| `block` | Has block children | `BaseBlockComponent` | callout, columns, column, table, table-row, table-cell, frame, shape, text-box, mermaid, render-unit, object-group, placement-layout (infrastructure) |
| `root` | Special — top-level container | `BaseBlockComponent` (root-block) | root |

> **Heading is a prop, not a flavour.** H1/H2/H3 styles live in `props.heading` on `paragraph` blocks. There is no `heading-block` flavour.

仅分页符 `page-divider` 声明 `metadata.rootOnly: true`，只能插入为 root 直属子级；
嵌套位置不提供插入或向 root 回退。相关 Schema 契约见 `blockcraft-block.md`。

人员块 `person-card` 支持边手柄重排与角手柄整体缩放，`sc` 与分样式的
姓名/拼音/部门字号覆盖相互独立。`dept` 统一控制部门/职务显隐和位置：
`off` 关闭，`on` 跟随样式（横排及横排拼音默认右侧，竖排默认下方），
`below/right/above` 为明确位置；缺省关闭。姓名和拼音始终成组，右侧宽度不足时换行。
新快照显式存倍率 `1`；缺省倍率的旧文档沿用旧尺寸
推导。详情及宿主字号控件写法见 `blockcraft-block.md` → 人员块：排版空间与内容尺度。

### Currently Registered Block Schemas (from `editor/bundled-capabilities.ts`)

图片八向抓手支持四角等比、四边独立调宽高，继续使用动态 `wr/ar`；四边拉伸通过
图片专属 `fit: 'fill'` 保留，浮动布局的旋转抓手写入可选 `rotation` 角度属性（流式隐藏抓手），旧图片缺省外观不变，详见 `blockcraft-block.md`。

`paragraph, ordered, bullet, todo, callout, code, divider, page-divider, image, table, table-row, table-cell, attachment, bookmark, embed, figmaEmbed, juejinEmbed, caption, root, mermaid-textarea, mermaid, blockquote, columns, column, formula, video, audio, shape, shape-text, text-box, word-art, object-group, placement-layout, render-unit, weather, date-card, person-card`

形状目录提供 111 种原生几何，包含平直双端内凹缎带 `ribbon-notched`、单侧缎带、
书签、票券、拱形、六瓣花和波边徽章。它们是 `shape` 的种类，不是新 block flavour；
对应 ID、分类与文字区域见 `blockcraft-block.md` 的 Shape 章节。

统一网页嵌入使用 `EmbedBlockSchema`（flavour: `embed`），通过现有链接粘贴弹窗
插入网页或 `.html` 文件 URL。普通网页直接使用原地址；支持的平台会转换为专用嵌入地址。
`figma-embed` / `juejin-embed` 继续注册用于旧文档，但隐藏新插入入口。
完整来源规则、平台范围和沙盒边界见 `blockcraft-block.md` → 统一网页嵌入块。

A host application can register a subset or extend this list — see `blockcraft-app.md`.
Hosts that need the complete reference-editor surface should call
`createBundledEditorCapabilities()` instead of copying this list. The factory
creates new stateful Plugin/converter instances for every Doc and validates
duplicate block flavours, embed names and plugin names. Never reuse one
factory result across multiple documents.

## Project File Structure

```
packages/editor/
├── framework/              # Core engine
│   ├── model/              # 共享内容契约：Block、Inline、Delta、持久化排版标识
│   ├── ports/              # 文件、消息、链接预览、天气的宿主契约（聚合类型入口）
│   ├── host/               # 文件/消息默认基类、转换与块创建契约；保留注册表和继承语义
│   ├── angular/            # 宿主 DI Token 的唯一定义、CDK Overlay
│   ├── doc/                # 文档核心；view/ 管理缩放、排版事实、全屏状态
│   ├── block-std/          # BaseBlockComponent, EditableBlockComponent
│   │   ├── agent/          #   BlockAgentCapabilityDefinition + declaration helper
│   │   ├── block/          #   component base classes
│   │   ├── event/          #   UIEventDispatcher, @EventListen, @BindHotKey
│   │   ├── inline/         #   InlineRuntime, Blot tree, EmbedConverter
│   │   ├── schema/         #   SchemaManager, IBlockSchemaOptions
│   │   └── reactive/       #   proxyMap, YBlock, NativeBlockModel
│   ├── modules/            # selection/input/clipboard/pagination/virtualization/object/drag-drop
│   ├── plugin/             # DocPlugin base class
│   ├── chain/              # DocChain fluent builder
│   └── services/           # 仅旧路径转导出，不再放实现
├── blocks/                 # Block implementations; optional adapter/ and agent/ contracts
├── embeds/                 # Inline Embed converters; co-located adapter/ and optional agent/
├── plugins/                # All plugin implementations (one dir per plugin)
├── components/             # Reusable UI components (toolbar, pickers, optional revision review UI)
├── snapshot-viewer/        # Standalone display-only snapshot renderer
├── adapters/               # AST walker、matcher 契约、registry 与通用 codec；sources/ 为来源集成
├── editor/                 # 公共 Doc/Clipboard/Builder 默认装配、内置能力与默认宿主实现
├── themes/                 # CSS themes (base, light, dark, per-block styles)
├── tools/                  # DocExportManager；export/ 持有 PDF/打印与资源准备流程
└── global/                 # Logger, error codes, decorators, types, utils
```

应用统一位于仓库 `apps/`：`playground`、`docs`、`desktop`；Desktop 保留自己的 Angular/Tauri 工程。
领域核心为 `framework/doc/document.ts` 与 `framework/modules/clipboard/clipboard-manager.ts`，
从构造参数接收内部运行时依赖；公共 `BlockCraftDoc` / `ClipboardManager` 仍从主入口和原路径导出，
在 `editor` 中装配默认 Embed / YNE。不要从领域实现导入兼容聚合入口，避免重新带回产品默认能力。
`block-std` 和 `modules` 是同一编辑上下文的内部组织，不逐目录发布 npm 入口。

转换、只读展示、导出继续使用主入口：转换声明依赖已注册 `IBlockSnapshot`；Markdown 流式展示还依赖
内置 adapter registry；PDF 导出依赖 Doc 生命周期和分页插件。它们有独立职责目录，但不满足当前独立
发布的契约条件。已有轻量入口继续保留；运行时和类型边界由 `build:editor` 检查。

## Task Routing Table

**Read the corresponding sub-skill file before starting the task:**

| Task | Sub-Skill File | Level |
|------|----------------|-------|
| **Embed BlockCraft in a host Angular app** | `blockcraft-app.md` | L1 |
| Configure / use existing plugins | `blockcraft-plugins-ref.md` | L1 |
| Create a new plugin | `blockcraft-plugin.md` | L1 |
| Create a new block | `blockcraft-block.md` | L1 |
| Make a custom/external Block understandable or writable by a document Agent | `blockcraft-block.md` + `blockcraft-app.md` | L1 |
| Create an inline embed (mention, latex, …) | `blockcraft-embed.md` | L1 |
| Make a custom/external Inline Embed understandable or generatable by a document Agent | `blockcraft-embed.md` + `blockcraft-app.md` | L1 |
| Add HTML/Markdown import/export for a block | `blockcraft-adapter.md` | L1 |
| Create/modify toolbars or overlay UI | `blockcraft-toolbar.md` | L1 |
| Customize themes or block styles | `blockcraft-theme.md` | L1 |
| Render a snapshot without creating an editor runtime | `blockcraft-app.md` | L1 |
| Debug data flow, events, or sync issues | `blockcraft-debug.md` | L1 |
| Optimize performance | `blockcraft-perf.md` | L1 |
| Write tests | `blockcraft-test.md` | L1 |
| Understand/modify selection behavior (anchor/head model) | `blockcraft-selection.md` | L2 |
| Understand/modify input/IME behavior | `blockcraft-input.md` | L2 |
| Understand/modify inline blot system | `blockcraft-inline.md` | L2 |
| Understand/modify event system | `blockcraft-event.md` | L2 |
| Understand/modify Yjs data model | `blockcraft-data.md` | L2 |
| Configure or extend Revision / track changes | `blockcraft-app.md` + `blockcraft-input.md` + `blockcraft-data.md` | L1 + L2 |
| **Upgrade `@ccc/blockcraft` and find what changed** | `MIGRATIONS.md` | — |
| **Add a new framework feature and document the version bump** | `MIGRATIONS.md` (mandatory for every architectural change) | — |

### Routing Decision Rules

- **Don't read every file.** Pick one L1 task guide. Only descend to L2 if the L1 doesn't answer your question or you're touching framework internals.
- **Architectural changes** (e.g. modifying `DocPlugin` base, `BaseBlockComponent`, selection model): read the L2 *and* update the L2 file when done — see `CLAUDE.md` "文档同步规则".
- **Plugin/Block creation**: stay at L1. Templates are copy-paste ready.
- **Stuck on a runtime error**: jump to `blockcraft-debug.md` for tracing strategies.

## Quick Reference: Common APIs

代码块使用 `c-line` 作为显示逻辑行容器，行号由 CSS counter 生成；模型仍是一个 `Y.Text`，
选区仍使用块内 UTF-16 offset。宿主通过 `block.runtime` 映射位置，不能依赖 token 是编辑容器的
直接子节点或旧 `data-line-break` 标记。详见 `blockcraft-inline.md` 与 `blockcraft-selection.md`。

### Model-First Document Reads

```typescript
// BlockModelGraph reads the complete reachable Yjs tree. A block does not need
// an Angular component or DOM host to be queried here.
const path = doc.model.getPath(blockId)
const parentId = doc.model.getParentId(blockId)
const childrenIds = doc.model.getChildrenIds(blockId)
const textLength = doc.model.getTextLength(blockId)
const richText = doc.model.getTextDeltas(blockId)
const snapshot = doc.model.toSnapshot(blockId)
const documentSnapshot = doc.exportSnapshot()

// Model-first mutation: writes Yjs and returns stable IDs without requiring a
// parent ComponentRef or resolving inserted child components.
const insertedIds = doc.crud.insertBlockSnapshots(parentId, index, snapshots)
const allowed = doc.canInsertChild(parentId, childFlavour)

// ID/index structural mutations also resolve against the complete model graph.
doc.crud.deleteBlocks(parentId, index, count)
doc.crud.deleteBlockById(blockId)
doc.crud.moveBlocks(parentId, index, count, targetParentId, targetIndex)

// Rendering-mode-independent reveal; preserves model/native selection + focus.
const revealed = await doc.navigateToBlock(blockId)
```

### Selection presentation

通用 `.selected` / `.focused` 由 `SelectionSelectedManager` 统一对账。内置对象工具栏的焦点交接使用内部暂存机制，新的文本或 gap 选区立即使旧暂存失效；插件不可直接写通用选中类。详见 `blockcraft-selection.md`。

同一绝对定位平面的对象多选可同步拖动；`object-group` 整体及其成员对象单选/多选由模型和外框投影维护，避免非编辑组合平面的原生 Range 被浏览器改写。新正文或成员文本手势释放该对象选区的模型归属，继续走正常文本选择路径。

### Revision / Track Changes

```typescript
doc.revisions.setActor({actorId: currentUser.id, displayName: currentUser.name})
doc.revisions.setMode('track')
doc.revisions.setViewMode('markup')

// Project one programmatic change set as a visible Diff without enabling
// tracking for subsequent user input. The callback must be synchronous.
doc.revisions.runAsRevision(
  {actorId: 'document-agent', displayName: 'Document AI'},
  () => doc.crud.replaceText(blockId, from, length, replacement),
  {groupId: requestId},
)

// One AI request = one transaction + one independently addressable Undo item.
const {token} = doc.crud.undoManager.captureUndoItem(() =>
  doc.crud.transact(() => applyAgentBatch()))
if (token) doc.crud.undoManager.undoCapturedItem(token)

const pending = doc.revisions.list({status: 'pending'})
doc.revisions.accept(pending[0].id)       // materialize + consume record
doc.crud.undoManager.undo()               // restore pending revision + content

// Incremental headless projections can refresh only the affected groups.
doc.revisions.change$.subscribe(change => {
  change.groupIds.forEach(groupId =>
    updateReviewGroup(groupId, doc.revisions.listGroup(groupId)))
})

// Optional headless review command/state layer (registered as a DocPlugin).
revisionReview.activateRevision(pending[0].id)
revisionReview.keep()                     // materialize + consume the whole group
revisionReview.revert()                   // reverse proposal + consume the group

const finalRoot = doc.revisions.projectFinalSnapshot()
const complete = doc.exportDocumentSnapshot()
```

Revision v1 covers text insert/delete/replace, inline Embed insert/delete and
semantic replacement, cross-block deletion, same-parent editable block
split/merge, and whole-block insert/delete. An existing Embed attribute update
is normalized to an old-Embed deletion plus new-Embed insertion in one review
group; changing the same author's pending insertion updates that insertion in
place. General text formatting, table row/column operations, object movement
and cross-container structure are not represented as v1 revisions: they
continue through the normal Yjs/Undo path without creating a Diff, and tracking
mode does not disable those features. Original view remains unsupported. `final` is a
readonly projection; a host should mount `projectFinalSnapshot()` in an
isolated readonly `BlockCraftDoc`. Permissions and synchronization admission
remain host responsibilities; BlockCraft only validates the supplied actor and
revision state. A line edit crossing existing inline revisions is split at
their relative-range boundaries and stacked through `dependsOn` while keeping
one review-card group. Destructive structural overlaps still form an explicit
conflict instead of choosing a winner. Repeating a text or whole-block deletion
already proposed by the same author reuses its active pending record; an
extended gesture records only the uncovered remainder. Another author keeps an
independent deletion proposal until a materialized decision makes overlapping
work moot.
Adjacent same-actor text input in the same tracking session keeps one `groupId`
regardless of wall-clock pauses. A new batch begins only at a semantic boundary:
actor/mode/session reset, target block or operation-kind change, non-adjacent
edit, or an explicit `runInGroup()` scope.
When a pending insertion is nested inside a pending deletion range, projection
marks the inserted segment as `insert`; only surrounding baseline content keeps
the `delete` style. Text Revision IDs and presentation attributes exist only on
those exact inline ranges. An editable block host carries Revision IDs only for
whole-block or paragraph-boundary revisions, so clicking unchanged text in the
same paragraph cannot activate an inline review popover.

Typography ownership is layered and compact: root `ff/fs/lh` defines document
defaults; editable block `fs/pfs/lh/psb/psa` defines fixed base px, paragraph scale, line
height and spacing; inline `t:ff/t:px/t:fs/t:ls` defines selection font, fixed base px, relative
multiplier and character spacing. Effective text scale is `pfs × t:fs`.
Complete-block font scaling writes `pfs` so ordered/bullet/todo prefixes inherit
it; partial ranges and collapsed carets keep `t:fs`. This selection/model rule
requires no DOM measurement or resize listener, and old inline-only documents
are not migrated automatically.
`TextToolbarHelper.formatFontSizePixels(px | null)` sets the effective logical
CSS pixels while retaining both multipliers; `formatFontScale(scale | null)`
changes only the targeted multiplier. New pixel fields are additive; legacy
`pfs/t:fs/s:fontSize` documents are not rewritten when opened. Advanced scale
editing is available in the font modal; the fixed toolbar uses actual px only.
The fixed toolbar presents font family and effective pixel size as one adjacent,
iconless Word-style control pair. Character spacing sits immediately before
paragraph line height, while superscript/subscript share a split action whose
main half repeats the active or most recently chosen baseline command. Each
typography menu ends in a CSES **更多设置…** dialog focused on its originating
field. Dialog edits remain draft-only until confirm. The floating text toolbar
keeps its existing compact selection-format surface. Document defaults belong
in a host document-settings/styles surface and mutate through `DocCRUD`.

Ordered blocks optionally persist compact `ms` (marker style), selected from a 12-preset
Word-like marker library (`1.`, `1)`, `(1)`, `1、`, `01.`, alphabetic, Roman,
Chinese and circled forms). Missing / `null` keeps the historical depth cycle.
Preset IDs are stable two-character codes: `n1..n5`, `a1..a2`, `r1..r2`,
`c1..c2`, and `o1`.
Use `resolveOrderedMarker()` for live or custom rendering and
`applyOrderedMarkerStyle()` for a model-first, one-transaction numbering-group
update. A marker group follows the automatic counter's `depth + heading` and
structural-pruning rules: a plain group stops at a same-or-deeper non-ordered
sibling, while an ordered heading group keeps scanning across it whenever the
existing heading/depth boundaries allow. A shallower boundary, relevant heading
boundary, or explicit positive `start` also stops the group. The fixed toolbar exposes a split ordered-list button, and the
live marker toolbar remains limited to continue / restart / recalculate.
When a newly inserted ordered block joins an existing counter group and omits
`ms`, it inherits the group's valid marker preset across any sibling that does
not prune that group. Explicit `start` begins a new group and does not inherit.

The root block exposes optional document appearance props. `background` keeps
the CSS shorthand as one string so color, image, position/size, repeat,
attachment and origin/clip remain CSS-native and compact in Yjs/snapshots.
`color` is applied to the root host and synchronized to its `--bc-color` theme
token, so normal text and headings share the document default; explicit
inline/block colors still win. Hosts own background projection because flow
view and paginated page sheets use different DOM surfaces:

```typescript
doc.crud.updateBlockProps(doc.rootId, {
  background: '#f7f7f7 url("https://cdn.example.com/bg.png") center / cover no-repeat',
  color: '#182230',
})

const appearance = doc.model.getProps(doc.rootId)

// Remove both document appearance overrides.
doc.crud.updateBlockProps(doc.rootId, {background: null, color: null})
```

Every editable block also accepts the common block-surface props `backColor`
and `borderColor`. `BaseBlockComponent` projects them through
`--bc-block-background-color` / `--bc-block-border-color` and
`data-bc-block-background` / `data-bc-block-border`; Snapshot Viewer uses the
same contract. Persist the opaque palette value and use `null` to remove an
override:

```typescript
doc.crud.updateBlockProps(blockId, {
  backColor: '#FBF3DB',
  borderColor: '#DFAB01',
})
doc.crud.updateBlockProps(blockId, {backColor: null, borderColor: null})
```

The bundled `BlockControllerPlugin` exposes these two fields for its current
editable flow block. When a multi-block selection contains one or more eligible,
writable editable flow blocks, the same menu resolves the complete range from
`BlockModelGraph` and writes that eligible subset by stable ID in one Yjs
transaction; non-editable and protected selected blocks remain untouched. Mixed
colors among the targets display with no active swatch until the user chooses a
value. It does not cascade to ancestors, appear for internal leaf blocks, or
reclaim absolute objects from their object-specific toolbars. Concrete
`borderColor` values render as a 1px outline
without changing block geometry, while block-specific focused/selected
highlights retain priority. Every editable block host receives a 4px radius.
Blockquote treats `borderColor` specially as the color of its 1px left accent
bar and draws no rectangular outline.

The bundled non-editable `render-unit` content region persists the same
`backColor` / `borderColor` field names through its block-specific appearance
contract. `CalloutToolbarPlugin` owns selection and overlay lifecycle for both
containers, but creates a separate toolbar component for each: Callout opens
for a cursor in its direct editable child; whole-block `render-unit` selection
opens its own toolbar so an empty region remains configurable.
The region toolbar has separate appearance and text rail buttons. Their popups
contain fill/outline and inner-padding/typography tabs respectively;
uniform four-sided borders persist in `border`, while differing sides use
`borderTop` / `borderRight` / `borderBottom` / `borderLeft`; old `borders` objects
remain readable. Object text formatting shares short catalog IDs in `textFamily`,
while preserving custom CSS stacks. See `blockcraft-block.md` for the contract.
The appearance fields project through
`--bc-render-unit-background-color` / `--bc-render-unit-border-color`, and uses
the same 82% solid-surface composition in the live editor and Snapshot Viewer.

`render-unit` also implements the opt-in `BlockSurfaceProps` contract. Its
persisted keys follow compact CSS-style abbreviations: `p` is a numeric CSS
padding shorthand with one to four layout-pixel values;
`bgi` stores image source, size/fit and position in one CSS background string;
optional `bgo` stores opacity (omitted at 1).
`backOpacity` is the optional 0–1 opacity of the solid `backColor` fill;
omitting it retains the theme's existing solid-surface opacity.
The optional `textFamily`, `textFont`, `textSpacing` and solid `textFill` fields
reuse the text-box compact format. They style the region content as inheritable
defaults, so explicit child block and inline styles keep precedence. Resetting
them restores document inheritance without changing child Y.Text.
Create or update the region through normal Schema/CRUD boundaries:

```typescript
const region = RenderUnitBlockSchema.createSnapshot({}, {
  p: [16, 24], // vertical, horizontal
  bgi: 'url("https://cdn.example.com/paper.png") 50% 50% / cover no-repeat',
})

doc.crud.updateBlockProps(regionId, {p: [16, 32]})
doc.crud.updateBlockProps(regionId, {bgi: null})
```

The live editor and Snapshot Viewer render the image as an actual decorative
`<img>`, allowing existing print/PDF resource waiting to decode it. HTML
round-trips the complete surface in a BlockCraft data envelope; standard
Markdown intentionally retains only readable children. `render-unit` remains a
geometry-neutral content region; use the separate bundled `text-box` Block when
fixed geometry, placement, rotation, resizing and insertion UI are required.

`doc.model` is read-only. Use `DocCRUD` / `DocChain` for every mutation. Model
existence means the YBlock is reachable from the current root; it does not mean
`doc.vm` has mounted a component. `getBlockById()` keeps its mounted-component
semantics and can still throw for an unmounted block. Structure/order/snapshot
queries should prefer `doc.model` when component capabilities are not required.
Use `doc.exportSnapshot()` for full-document persistence/export; it reads the
complete model without mounting virtualized block views.
Use `doc.crud.insertBlockSnapshots()` for imports or bulk/model workflows that
only need inserted IDs. Existing parent views still synchronize through the
normal Yjs observer. Keep `insertBlocks()` for interaction code that needs its
synchronous `BlockComponent[]` compatibility result.

The host may attach the document's visual surface to `doc.viewScale` and keep
its own user preference. The manager applies CSS `zoom`, normalizes
virtualization/placement geometry, and optionally handles Ctrl/Cmd+wheel:

```typescript
doc.viewScale.attach(documentPageElement, {wheel: true})
doc.viewScale.setScale(1.25) // clamped to 0.5–2.0
doc.viewScale.zoomIn()
doc.viewScale.zoomOut()
doc.viewScale.reset()
doc.viewScale.change$.subscribe(({scale, source}) => savePreference(scale, source))
```

Fit-width and fit-page are host layout policies: measure the available viewport,
derive a scale, then call `setScale()`. Do not persist dynamic fitting as a
single percentage if it should react to later viewport changes.

Built-in table rectangle selection and editing use a package-internal
`TableModelGrid` derived from `doc.model`. Coordinates, merged-cell closure,
TSV/snapshot shape and edit targets remain valid when selected middle cells have
no ComponentRef. TableBlock paints only mounted cells; malformed grids fail
closed. This is an internal domain projection, not a public host API.
Column resizing also preserves the committed model and table layout throughout
the gesture: mouse movement updates only an inert active-color viewport guide
outside the clipped table subtree, then mouse release resolves the stable
source-cell ID against the current model grid and writes `colWidths` once.
Escape, window blur, a readonly release and stale model anchors cancel without
a model write. No live `<col>` width or Angular change detection runs on the
mouse-move path.
`deleteBlocks()`, `deleteBlockById()` and `moveBlocks()` likewise operate on
reachable YBlocks and do not require source or target ComponentRefs. Mounted
views receive the same transaction through the normal observer; unmounted
subtrees stay model-only until they are mounted.

`BlockModelGraph` also exposes transaction-coalesced model change facts for
view-independent consumers. `contentChange$` reports reachable text changes
(including inline attribute changes), nested props changes and whole-block
replacement as `"text"` / `"props"` kinds, together with Yjs `origin`, `local`
and `isUndoRedo` context. The existing `textChange$` contract is unchanged.
`structureChange$` adds optional `affectedRootIds`, which current runtimes
always populate with the direct-root render units whose layout content was
affected; a pure direct-root reorder reports an empty array.

### Root Virtualization

```typescript
const doc = new BlockCraftDoc({
  // ...required config
  virtualization: {
    enabled: true,
    idlePrefetch: true, // default false; warm only safe text roots during idle time
    overscanViewports: 1,
    segmentMergeGap: 2,
    retainedViewLimit: 12,
    estimatedHeights: {paragraph: 32, table: 240},
    resolveViewRetention: ({flavour}) =>
      flavour === 'custom-player' ? 'keep-alive' : undefined,
  },
})
```

Pagination/virtualization Phase A introduced the package-internal
`VerticalLayoutProjection` read seam and its continuous `HeightMap` adapter.
Phase B added a stable-ID GeometryIndex, LayoutCoordinator, paginated
Projection and bounded legacy/shadow comparison. These implementation types
remain absent from the public barrel.

Phase C adds an internal exclusive Projection transition to
`RootVirtualizationManager`. The transition captures the old-coordinate scroll
anchor before paginated DOM changes, validates root ID order, pauses continuous
height observation while the custom Projection is active, and restores the
continuous Projection on release or bounded failure. Gap, table-break and
height-lock appliers cache pure layout state but touch only mounted root IDs;
their state is replayed when a root view remounts.

`PaginationPlugin({experimentalSparseView: true})` opts into this Phase C path
when root virtualization is enabled. The paginated Projection drives viewport
range and spacers, mounted roots upgrade from estimated to measured geometry,
and offscreen model text/props changes schedule one animation-frame-coalesced
pure recomputation without DOM lookup. The first implementation still performs
an `O(N)` scan of cached numbers and keeps all lightweight page-frame DOM.
The option defaults to `false`: the product compatibility path continues to
hold an exact full-document view lease until Phase D. Printing/PDF never reuse
a non-exact sparse layout; they fall back to the complete readonly reflow path.

The bundled reference `<block-craft-editor>` accepts the initialization-only
`[virtualizationEnabled]` input (default `true`) and
`[paginationSparseView]` input (default `false`). Recreate that component to
change either construction mode; direct framework integrations configure
`DocConfig.virtualization` and `PaginationPlugin.experimentalSparseView`.

Before a built-in table mounts, continuous virtualization and sparse pagination
use a bounded content-aware model estimate instead of treating the table as one
fixed-height card. The estimator intentionally ignores legacy
`table-row.props.height`: it is not stable geometry in the dual continuous /
paginated layout. It samples at most 96 rows, 24 cells per sampled row and 12
children per sampled cell; `colWidths`, cell padding, visible merge masters,
`colspan` / `rowspan` and child counts participate in the projection. Editable
children use O(1) `Y.Text.length`, with average glyph width derived from the
document `baseFontSize` and line height taken from document layout metrics.
Nested text input does not rescan the table on every keystroke; mounted DOM
measurement remains the exact correction path.

`DocConfig.layoutMetrics` can provide `{baseFontSize, lineHeight}` in resolved
CSS pixels. Otherwise BlockCraft reads root computed typography once during
document initialization. After changing `--bc-fs` / `--bc-lh`, hosts must call
`doc.updateLayoutMetrics(...)` or change CSS and call
`doc.refreshLayoutMetrics()`; the update invalidates virtualization and sparse
pagination estimates without adding computed-style reads to estimator paths.

Custom Schemas can participate in the same DOM-free path through
`metadata.virtualization.estimateHeight(context)`. The context supplies
readonly props, direct child IDs, a cycle-safe child estimator, cached root
width, document `baseFontSize` / `lineHeight`, and the requesting `layoutMode`
(`'flow' | 'paginated'`). Finite
non-negative results are model-driven and refresh while offscreen; invalid
results and thrown errors fall back to object-sizing, built-in rules and
`DocConfig.virtualization.estimatedHeights`. Keep callbacks synchronous and
persist every async layout fact in model props. The built-in `page-divider`
uses this seam to reserve its visual marker in flow layout while remaining a
zero-height manual break in paginated layout.
Built-in Shape and WordArt blocks also use this seam: their normalized,
persisted `props.height` is the O(1) offscreen estimate, so a custom host does
not need a per-flavour fallback merely to preserve their fixed object frame.
Mounted DOM measurement remains the exact correction for surrounding layout
stride and browser projection.

Hosts can opt into idle geometry warm-up with
`DocConfig.virtualization.idlePrefetch: true` (default `false`). The first
release speculatively materializes only direct-root text Schemas that declare
`metadata.virtualization.speculativeMount: 'safe'`: it warms eligible roots
within one projected viewport of the mounted window first, then sweeps more
distant eligible roots across later idle slices. Scheduling uses
`requestIdleCallback` where available and a cancellable compatibility fallback
elsewhere. Tables, media/iframe blocks, asynchronous or stateful views, and
nested container render units are not admitted in this release.
The audited built-ins are `paragraph`, `ordered`, `bullet`, `todo`,
`blockquote`, and `caption`.
The `'safe'` declaration forbids first-mount network/upload work, media
decoding/playback, Yjs/model writes, notifications, and global listeners or
other side effects that normal detach/destroy cannot fully release.

Prefetched geometry remains coordinate-system specific. Continuous flow may
update only its normal layout-stride cache, while experimental sparse pagination
may update only paginated geometry; page gaps, split plans and height locks never
feed the continuous `HeightMap`. Ordinary pagination already holds the exact
full-document view lease, so idle prefetch adds no second warm-up pass there.
Non-exact sparse layouts continue to use complete readonly reflow for print/PDF.

This is opt-in and disabled by default. Direct root children are windowed;
their nested tables/columns/callouts remain complete atomic subtrees. Selection
pins only the direct-root units containing its ordered start/end while it is
active. For `boundary(i) -> boundary(j)`, those are the children adjacent to the
two half-open edges; a collapsed root boundary owns the nearest caret-bearing
unit, while a nested selection owns only its containing root unit. The selected
middle remains virtualized and is represented by the canonical model range;
small endpoint gaps may still be coalesced by `segmentMergeGap`, but only when
their projected height is at most one quarter of the viewport. The default
`overscanViewports: 1` uses a pure height budget: one viewport before and after
the visible viewport, for a three-viewport mounted window. It never expands by
root count, so adjacent oversized tables do not accidentally become a full-DOM
window. Both Snapshot
and YBlock initialization build the complete Yjs/model tree before creating
only the root view. Root-order transactions rebuild root indices and re-evaluate
selection/projection leases from stable endpoint IDs plus root boundary indices,
then restore the first visible block's viewport offset after
insert/delete/move/undo/redo. Undo/redo and `doc.model` continue to cover the
full document. History restoration transiently materializes only its bookmark
endpoints before relative resolution and measures the resolved head before
native Selection replay. A fully visible head leaves the viewport untouched;
an offscreen or unavailable head is replayed and then centered through
`doc.navigateToBlock(head.blockId)`. Verification waits for that
projection instead of restarting and canceling it.
Component-oriented navigation and programmatic Selection helpers
materialize only explicitly targeted root units. Their preflight distinguishes
retained components from mounted DOM through `DocVM.isMounted()`, so a newly
created empty block is mounted before its zero-offset caret is projected. This
transient view does not become a persistent pin unless the resulting Selection
or viewport owns it.
Unmounted component subtrees are kept in a bounded LRU cache
(`retainedViewLimit`, default `12`; use `0` for immediate destruction) and are
rebuilt from current Yjs state after eviction. Do not retain component
references across virtual reconciliation frames.
Stateful schemas can set
`metadata.virtualization.viewRetention: 'keep-alive'`. Once such a
view first materializes, its containing root render unit stays mounted until
block deletion or document disposal; no initial document scan is performed.
Built-in audio, video and iframe embed flavours opt in. Hosts can override a
schema through `virtualization.resolveViewRetention(context)`, including forcing
a built-in block back to `'virtual'`. Policy resolution and lease updates are
cold mount/structure work and add no callback or layout read to scroll frames.
Schemas can independently opt into free block positioning with
`metadata.placement: {modes: ['relative', 'absolute']}`. This is a capability
declaration, not persisted layout state. Placement mode is structural: an
ordinary direct root child is relative flow, while a direct child of the root
`placement-layout` or `object-group` is absolute. Absolute objects persist one atomic
`props.position: "x y"` string in their parent plane's layout pixels (at most two decimal places) and an independent
optional `props.placementLayer: 'under'`; omission means `over`. Relative
objects persist neither field. Root padding is never part of either coordinate.
`doc.placement.setMode()` preserves the current visual position when switching
to absolute. The standard transition is root-only: it lazily moves the object
under one hidden, zero-height `placement-layout` at the end of `root.children`.
`doc.placement.insertAbsoluteSnapshot()` creates a new object directly in that
layout. When materializing the first layout, it inserts the layout and object as
one nested snapshot, so no temporary root-flow object exists.
That infrastructure block is registered by the bundled editor, excluded from
ordinary sibling navigation and BlockController, and removed after its final
object returns to flow. `object-group` is the one bounded nested exception: it
is a fixed-pixel object whose direct children always use local absolute
coordinates. The group as one atomic object can switch between top-bottom flow
and root under/over placement; individual members still cannot switch to
relative/inline layout until the group is dissolved.
整组缩放遇到成员尺寸限制时停在精确边界并提示；组内锁定内容会同步禁用八个抓手，
悬停说明解锁要求，拖拽中锁定会取消预览。参见 `blockcraft-block.md` 的组合缩放说明。
整组手动缩放暂停成员自适应测量，实际提交后将自适应成员改为固定尺寸并提示；
取消保留原模式，单次撤销同时恢复尺寸和自适应模式。
形状、文本框、艺术字的宽高范围统一为 8–20000px，覆盖独立/组合缩放、保存重开与导出；
文本自适应沿用相同范围，图片、人员卡和内容区域维持各自规则。
In paginated live/print views, a direct-root top-bottom `object-group`,
`text-box`, `word-art` or `shape` is CSS-capped to
`--bc-page-content-height`, with interaction chrome allowed to overflow. Local
members of a top-bottom group share the full page-height cap, without subtracting
the external frame offset. Root absolute objects remain uncapped.
When returning an absolute block to relative flow, the manager uses the
block's current visual center to find the nearest mounted ordinary flow sibling
and inserts before/after that sibling's midpoint instead of jumping back to the
old logical position. `resolveFlowAnchor()` and `reanchorToFlow()` expose the
same stable-id operation for atomic conversions such as block image → inline
image. Absolute → inline/wrap always performs that root-flow reanchor before
representation replacement; an overlapping absolute object's editable child
is never used as the conversion target. Within the root placement layout, `under` (`z-index: -1`) and `over` (`z-index: 15`)
each use `placement-layout.children` order from back to front inside the root's
`isolation: isolate` stacking context, with ordinary flow content (`z-index: auto`,
no per-block elevation) acting as the natural boundary between the two tiers.
`canMoveForward()` / `canMoveBackward()` query the total stack, while
`moveForward()` / `moveBackward()` persist one adjacent step. Moving the
highest `under` object forward crosses it to the lowest `over` position;
moving the lowest `over` object backward crosses it to the highest `under`
position. Same-tier movement changes only child order; boundary movement
changes order and `placementLayer` in one Yjs transaction. Same-tier and layer
changes never rewrite `position`. `setLayer()` remains the
low-level direct tier setter, and `startDrag()`
previews with a transform before committing one `updateProps()` write on
pointer release. That write replaces the whole `{x, y}` position object, so
collaborators never observe a torn coordinate pair. Object positioning never
uses native HTML5 drag/drop:
`pointercancel`, Escape and window blur all abort through the same cleanup.
These geometry reads only occur on explicit conversion, not
on drag or render hot paths. A host with its own layout domain can adapt mode transitions
through `DocConfig.placement.transitionMode`; returning `true` means the host
completed the transition. A paginated host `documentHeader` that moves the root
when projected receives a view-only placement-origin correction; it never
rewrites root-relative `position.x/y`. With root virtualization enabled, a model-only
vertical index projects each absolute child's root-relative `position.y` and
estimated height. The zero-height layout mounts when any projected band
intersects the root-relative viewport plus one viewport of pre-rendering, and
can detach when no band or interaction lease owns it. This projection does not
change the normal-flow `HeightMap` and performs no child DOM reads on scroll.
根级浮动层内，固定对象逐个按坐标挂载；自适应文本对象从初始化起常驻。
组合保持原子子树，含自适应成员的组合整体常驻。选区、导航和目标视图租约能显式挂载
离屏固定对象，全量文档租约挂载全部对象。普通流式容器仍保持完整子树。
浮动对象滚出视口后释放组件，不建立额外的离屏组件缓存。
组合块的直接子块白名单为当前支持浮动定位的 `image`、`sticker`、`shape`、`text-box`、
`word-art`、`weather`、`date-card`、`person-card`，以及显式例外填写区 `render-unit`；
填写区不因此新增独立浮动能力。普通正文、布局节点及嵌套组合被 Schema 拒绝。
扩展成员类型需显式更新白名单，详见 `blockcraft-block.md`。
`doc.placement.group(ids)` groups two or more contiguous, same-layer root
absolute objects in one Yjs transaction; `ungroup(groupId)` restores their root
coordinates. The group frame is the rotation-aware union of the members' visual
bounds. Persisted group `width/height` describe the full content plane; the
selection outline and drag edges sit 4 layout pixels outside it and consume
no content width or height. Existing groups use the same semantics without
legacy conversion. A ratio-sized image changes `wr` once when crossing
the boundary, so its pixel size stays stable while its new percentage basis
becomes the fixed group content width. Built-in member move/resize/rotation commits use
`doc.placement.updateObjectGeometry()`: one model-only O(n) pass tightens the
rotation-aware group frame, rebases local positions and converts ratio members
inside the same Yjs transaction. Pointer movement remains an O(1) transform
preview. Each pass logs `[ObjectGroup][performance]` with elapsed milliseconds,
member count, write count and reason through `doc.logger.info`.
整组选中时提供八个抓手：四角等比、四边单轴缩放。文本框字号与内容保留，
按新框体重新排版；旋转成员保持角度并重算包围盒。整组提交通过同一个
`updateObjectGeometry(group, {width, height, position?})` 事务缩放原生成员，
预览按帧更新缓存的成员表面，成本 O(n)，不读取逐帧 DOM 几何。
一次操作对应一次 Undo，取消和只读成员不写数据。
组合旋转和嵌套组合仍不支持。The bundled `ObjectFormatToolbarPlugin` exposes Shift-click
multi-selection, mixed object formatting, rotation-aware object alignment/distribution, 组合/取消组合,
first-click-group/second-click-member interaction and a four-edge move band on
the selected group. Two objects enable left/horizontal-center/right,
top/vertical-center/bottom and combined center alignment. Horizontal and
vertical distribution require three objects. Alignment changes only root-local
`position` in one transaction; responsive/fixed size fields and layers remain
unchanged.
`doc.placement.alignObjectsToPlane(blockIds, alignment)` additionally aligns
one or more root absolute objects against the placement plane itself:
`'left' | 'horizontal-center' | 'right'` snaps each object's rotation-aware
visual bounds to the plane's left edge, horizontal center or right edge
independently, writing only `position.x` in one transaction.
`canAlignObjectsToPlane()` gates on the same placement-layout parent and
readonly rules plus a measured plane width, so group members are excluded. The
TextBox and Shape object toolbars expose it as an inline three-button 页面对齐
group (`BLOCK_OBJECT_PLANE_ALIGNMENT_OPTIONS`) for a single absolute object,
disabled while `canAlignObjectsToPlane()` is false. A selection on any nested
descendant keeps the ancestor group frame visible. After the group or one of
its descendants owns Selection, its document-capture listener no longer
consumes member `pointerdown`, leaving local member dragging to the image,
Shape, TextBox or WordArt Plugin.
Only the group participates in the root placement stack. Direct members cannot
set `placementLayer`, move forward/backward, or change representation/layout.
Their image, Shape and WordArt toolbars omit the complete layout-control set;
the TextBox toolbar omits its entire 布局 rail entry and panel.
The toolbar uses `bc_combination` for 组合 and `bc_quxiaozuhe` for 取消组合.
Object layout UI uses `bc_buju` for the layout entry,
`bc_tuwenraopaiqianrushi` for 嵌入型,
`bc_tuwenraopaishangxiashi` for 上下型, `bc_fuwenben-qianruzuo` for 左环绕, and
`bc_fuwenben-qianruyou` for 右环绕.

Schemas can independently opt into responsive object sizing with
`metadata.objectSizing: {defaultWr, defaultAr}`. Such blocks persist `props.wr`
as a percentage of the nearest sizing plane width and `props.ar` as
width/height. The normal plane is the root children content width; a direct
`object-group` child uses its full fixed `props.width`. `doc.objectSizing`
owns the single root `ResizeObserver`, resolves
live dimensions for mounted blocks, and supplies model-only height estimates to
virtualization and sparse pagination. Built-in image and video blocks opt in;
mounted legacy images migrate pixel `width/height` to `wr/ar` after their first
successful intrinsic-size load while preserving the current capped visual
width. Other object types retain legacy pixels until their own explicit
migration path.
Visual resource loading is composed on top of that stable frame through
`BcResourcePlaceholderDirective`; it is not a `DocConfig`, Schema or
`doc.*` capability. The built-in image/video blocks and Snapshot Viewer show
the same neutral skeleton while loading and preserve the frame on error with
an in-place retry action. Built-in local image creation inserts the block
immediately, preserves the local preview plus upload-progress state, then uses
the first successful preview dimensions to persist `ar` and a placement-plane-
relative `wr` capped by the current parent content width. Remote and legacy images
without stored responsive dimensions start from the Schema default and
backfill complete `wr/ar` on the first successful mounted load without adding
Undo history. HTML/Markdown image import follows the same loading-first
boundary: its Adapter synchronously preserves the safe source URL and creates
the snapshot, while the mounted renderer owns resource loading and state. It
does not fetch or upload a remote image during AST traversal, so the Markdown
Stream can render the frame without waiting for the resource. Continuous virtualization and
sparse pagination share one DOM-free model estimator for `wr/ar` media and
inline-object `width/height`. Wrapped inline images, shapes and WordArt
additionally reserve their contained object-plus-gap height and estimate
constrained text lines. Images read persisted `side/x/gap`; Shape and WordArt
read `x/gap` and always use automatic wrapping geometry. Eligible centered
automatic objects use the combined left-plus-right interval capacity;
sequential wrapped anchors reserve non-overlapping exclusion bands. Ordinary
measured text heights are not overwritten by fallback estimates.
The layout and absolute descendants have no gap-cursor eligibility. A root-flow
`object-group` in top-bottom mode is the bounded exception: it exposes the same
before/after gap cursor and keyboard selection anchor as other flow container
blocks. Stale gaps on absolute objects degrade to whole-object selection, and
normal gaps are restored when an object returns to relative flow. While one
absolute object or a Shift-selected object interval owns Selection, ordinary
typing, IME, Enter, Tab and non-BlockCraft paste are isolated from the document
input path without clearing the selection. Ctrl/Cmd+C then Ctrl/Cmd+V duplicates a native
BlockCraft object snapshot with fresh IDs, stripped locks and a 12px diagonal
offset; Ctrl/Cmd+D performs the same operation without the OS clipboard.
Delete/Backspace deletes the selected object set in one undo step, and object
tools remain available.
Under-content blocks can be selected again from a narrow
visible edge band through model selection. Placement containers use explicit
background / under / flow / over tiers, so under blocks remain visible and
over blocks stay above text, image, video, audio and bookmark blocks regardless
of DOM order. The built-in image Schema opts in.
Ordinary reconciliation also performs only constant-time local
revision/length checks. Detected index/height drift is rebuilt on a cold path;
three consecutive reconciliation failures permanently switch that document to
complete root mounting and issue one host message warning, preserving editing
when sparse rendering cannot recover. The fallback first reconciles canonical
root order, clears all virtual spacers and stops height/scroll window work so a
failed mount cannot leave stale blank geometry behind.
`doc.virtualization.viewChange$` emits only when the mounted root-ID window
actually changes, allowing view plugins to bind and release DOM projections
without subscribing directly to scroll events.
Scroll frames still resolve the projected range, but a frame whose projection,
segments, mounted/retained IDs and absolute-placement visibility are unchanged
skips component, `HeightObserver`, spacer and `viewChange$` reconciliation.
`HeightObserver` retains the last layout stride per `Element` across
detach/reattach and ignores drift of at most `0.5px`; a replacement element or
larger change is measured normally. Sparse pagination applies the same boundary:
a warm retained host performs no pagination measurement, while a recreated host
is verified once and equal canonical geometry stops before full pagination or
scroll-anchor restoration.
Local selection classes consume the same signal: only mounted covered blocks
receive `.selected` / `.focused`, and newly mounted fragments are repainted
from the current model selection without enumerating the complete range. Inline
Embeds additionally use their separate atomic fallback class when their full
one-length model range is covered. A
non-collapsed virtual-root boundary Range anchors inside its adjacent pinned
block edges rather than mutable offsets on the root container, so replacing
intermediate DOM cannot shrink it. The Range is also reasserted from the
canonical model after each changed mounted-ID window as an endpoint-rerender
safety net. The repair preserves
anchor/head direction, touches only endpoint views, and is skipped during
an actual held primary-pointer drag and IME composition. While its bounded
endpoint projection is pending, transient browser `selectionchange` cannot
shrink the canonical model selection; a new pointer intent cancels that retry.
`await doc.navigateToBlock(blockId)` is the public stable-ID navigation API for
both full and virtual rendering. It can be called before document
initialization, waits for the view lifecycle, and resolves `true` only when the
reachable target is mounted and revealed. A newer request supersedes an older
one; missing, stale, or destroyed targets resolve `false`. Navigation never
writes model/native Selection or focus. In virtual mode it delegates to the
lower-level `doc.virtualization.scrollToBlock(blockId)`, which uses the height
index for an estimated jump, mounts only the containing root unit, then measures
the requested nested/root host until its center is stable (or bounded by the
document edge). The operation owns only a bounded transient pin.
Collaboration cursors consume that deduplicated window to reproject only their
mounted `FakeRange` fragments. Remote selections never pin local block views;
scroll coordination is bounded by remote cursor count and mounted root count,
not document or selected-range length.
Temporary view-bound interactions can hold
`doc.virtualization.acquireBlockViewLease(blockIds)`. The lease mounts only the
containing root units, follows stable IDs across structure changes, and must be
released from symmetric teardown. Internal block dragging uses it for sources
after Selection is cleared, without adding work to pointer movement.
Exact whole-document view consumers can hold
`doc.virtualization.acquireFullDocumentViewLease()` and must release the
returned function. The default live-pagination compatibility path manages this
automatically; experimental sparse pagination does not acquire it. Ordinary
model-only capabilities must stay on `doc.model` / `doc.exportSnapshot()`.

### Block-Level Readonly

```typescript
const doc = new BlockCraftDoc({
  // ...
  currentUserId: currentUser.id,
  defaultBlockLockKind: 'user', // optional; template authoring hosts may use 'template'
  canUnlockBlock: ({currentUserId, lockKind}) =>
    lockKind === 'template'
      ? templatePermissions.canEditTemplate(currentUserId)
      : currentUserId !== null && permissions.isAdmin(currentUserId),
})

doc.setBlockReadonly(blockId, true)
doc.setBlockReadonly(templateRegionId, true, {kind: 'template'})

doc.isBlockReadonly(blockId)                  // effective: self / ancestor / document
doc.canUnlockBlock(blockId)                   // resolved owner / host permission
doc.readonlyManager.isExplicitReadonly(blockId)
doc.readonlyManager.resolve(blockId)          // { readonly, source, lockUserId, lockKind }
doc.readonlyManager.containsReadonly(blockId) // locked block anywhere in subtree

doc.setBlockReadonly(blockId, false)
```

`meta.lock?: string` persists the explicit lock owner's non-empty user ID and
is synchronized through Yjs. `meta.lockKind?: 'template'` distinguishes a
template-authored invariant from an ordinary user lock; missing or unknown
values resolve as `'user'` for backward compatibility. `DocConfig.currentUserId`
owns new locks. An ordinary user lock can be removed by the same user or a host
`canUnlockBlock` grant. A template lock always requires that host grant—even
when `currentUserId === lockUserId`—so an instantiated document cannot become
unlockable merely because the template creator later uses it.
`DocConfig.defaultBlockLockKind` changes the kind created by generic editor
lock controls; an explicit `setBlockReadonly(..., {kind})` wins. Without a
current user, unlocked content remains editable but lock control is disabled.
A lock is inherited by every descendant. Text/format/props changes, insertion into the
protected subtree, removal/move of the protected block, and removal/move of an
unlocked ancestor containing a protected descendant are rejected with
`BlockReadonlyError`. Unauthorized lock control throws `BlockLockError`.
Selection, copy, link activation, media preview and download remain available;
copied snapshots deliberately omit both `meta.lock` and `meta.lockKind`. Root
cannot receive a persistent block lock—use
`doc.toggleReadonly(true)` for whole-document mode.

Rendered block hosts expose `data-bc-readonly` plus
`data-bc-lock-kind="user|template"`. The base theme decorates ordinary explicit
locks. Template locks remain visually neutral unless an authoring ancestor has
`data-bc-reveal-template-locks`, while their write guards remain identical.

Legacy `meta.readonly` is not read or migrated.

Rejected user writes (`input`, clipboard, drag, menu and undo/redo triggers)
are forwarded once per second to `DocMessageService.warn` with the built-in
"内容已锁定，无法修改" feedback. Programmatic `api` writes only throw
`BlockReadonlyError` and do not create UI messages.

Readonly is a trusted-client editing policy, not a server authorization
boundary. Every collaborating client must run compatible guards; validate
permissions again on the persistence/server boundary when security matters.

### Pagination Plugin

填写区（`render-unit`）在当前页有安全切点时优先拆分，包括不足整页的内容；高亮块仍优先整体下移，超过整页才从新页拆分。纯分页引擎通过可选 `PaginationItem.splitToFillPage` 表达此策略，默认关闭，屏幕与打印共用。分栏及表格单元格内的独立容器边界不变。

```typescript
const pagination = new PaginationPlugin({
  enabled: false,
  pageSize: 'A4',
  margins: {top: 72, right: 72, bottom: 72, left: 72},
  header: {center: '{page:roman-upper}', distance: 48},
  footer: {right: '第 {page:chinese} 页 共 {total:chinese} 页', distance: 48},
  printShortcut: true,
  experimentalSparseView: true, // Phase C opt-in; requires root virtualization
})

plugins: [pagination]

pagination.enable()
pagination.updateConfig({orientation: 'landscape'})
await pagination.exportToPdf('document.pdf') // browser print dialog; current stable page layout
await pagination.print()
pagination.disable()
```

`PageChrome.distance` 独立表示页眉距纸张顶部、或页脚距纸张底部的像素距离。
`PageChrome.content` 可以为左/中/右区域提供可序列化的图片与文本项；结构化文本项同样支持
`{page}` / `{total}` token，且 live 页框与固定 PDF 页盒使用同一个 DOM 构建器。宿主应先把品牌、
日期等业务参数解析成最终 content，框架不识别业务 token。`separator` 可为页眉/页脚增加通用分隔线。
缺省时继续沿用对应上/下页边距以兼容旧布局；显式距离让页眉/页脚优先占用页边距带，
只有越过正文边界的部分才压缩正文。除 `{page}` / `{total}` 外，数字 token 还支持
`:roman-upper`、`:roman-lower`、`:chinese` 样式，live、打印和 PDF 使用同一套解析。

分页启用状态属于插件，不属于 `DocConfig`；不要使用 `DocConfig.pagination` 或 `doc.pagination`。插件关闭时会移除页框、块间距、表格视图断点和高度锁定，且不会写入 Yjs。`experimentalSparseView` 默认 `false`，默认路径仍持有整文档视图租约以保证实时精确几何；设为 `true` 且开启根虚拟化后，分页 Projection 驱动窗口与 spacer，离屏块允许先用估算几何并在挂载后收敛。该实验路径不会把非 exact 结果交给打印/PDF，而会使用完整只读重排。`exportToPdf()` 使用真实只读 BlockCraft 组件，snapshot-viewer 不参与分页 PDF；浏览器走系统打印，Tauri 等宿主通过 `PaginationPdfHostBackend` 打印当前顶层导出 WebView，正文不经过 DOM 栅格化。

宿主业务块若需要在导出副本中重新取数，应传入
`PaginationPdfOptions.prepareDocument({doc, root, signal})`：该回调只接收由同步快照创建的
readonly 隔离文档，并且必须在所有业务视图达到可测量状态后 resolve。BlockCraft 随后统一等待
图片、字体以及 DOM/块尺寸连续静默，再开始分页计算；不要让回调读取或等待 live doc。

Word 式一致性下，页面稳定布局是唯一分页真相：宿主可在隔离副本上调用
`PaginationPlugin.captureStableLayout()`，并把它原样传给打印面。确定页槽本身已占满一张物理纸，
所以只依靠固定槽高自然分页，严禁再给相邻槽叠加 `break-before` / `break-after`，否则 WebKit 会在
每两个逻辑页之间生成一张空白纸。`@page`、镜像根和页槽共用同一物理 `mm`/`in` 尺寸；宿主原生
后端必须保持 1:1，不能再做 shrink-to-fit。
统一打印面会在资源等待和稳定布局校验前，幂等地给每个 render provider 的根流补入
零尺寸尾哨兵。宿主因此无需自己伪造辅助节点；即使自定义 provider 返回的是关闭分页后的纯文档
root，末个块也不会因重新命中 `:last-child` 而在校验前丢失 `margin-bottom`。

root 尾部的 `placement-layout` 是全局 absolute 平面，导出会按 `sheetHeight + pageGap` 逐页投影，
不作为普通零高 slot 搬到末页。宿主文档头通过 `PrintRenderResult.leadingContent` 传入；BlockCraft 会
先把同一 DOM 挂进最终纸张、最终正文宽度的 staging context，等待资源与尺寸稳定，再与
`firstPageContentHeight` 校验，并以独立 z=2 层放回首页。不要复制成 synthetic block，也不要在宽度
不同的宿主容器里提前测高。打印正文根保留 `data-bc-placement-container` 与 `isolation: isolate`，在正文层（`z-index: 1`）内复用 `under(-1) / flow(auto) / over(15)` 层级契约，确保与实时编辑界面和 `snapshot-viewer` 一致；plane 在 flow、live
分页和打印中都固定以 root content box 的 `0/0` 为原点并占满 content width。固定
`position.x/y` 不包含 root padding，也不存在百分比坐标兼容分支。
非空 placement 快照缺少只读 DOM 时，strict 导出以 `layout-diverged` 失败，不能静默丢对象。
自定义 render provider 若会在分页稳定后关闭分页或改写 root 尺寸，必须先调用
`captureStablePrintPlacementPlanes(root)`，再通过 `PrintRenderResult.placementPlanes` 返回 detached
plane 快照。此后打印只消费这份快照，不回退读取切换后的 root；快照同时保存每个 absolute block
相对 plane content-box、已抵消宿主缩放的可视 bounds。构页仅验收第一页规范投影，strict 漂移失败、
best-effort 记录 warning，复杂度保持 O(objects)。
`PaginationPlugin.captureStableLayout()` 会在同一个同步导出屏障中，直接把分页模型解析出的
content-box 原点和宽度写入 `StablePaginationLayout`：X 来自左页边距，Y 来自正文起点与首页
documentHeader 占位，宽度来自纸宽扣除左右页边距。这里不读取 DOMRect，宿主 padding、CSS zoom
与 WebView transform 不会进入布局数据。打印面仅用该稳定几何验收 content-box 契约；第一页 plane
固定 `top/left=0/0`，后续页只应用连续分页步长的纵向投影。
`PrintRenderResult.placementOriginX/Y/placementWidth` 仅保留为兼容诊断输入。稳定布局已经扣除首页
documentHeader、但只读 provider 无法重建其 DOM 时，固定页盒仍会保留相同的首页正文起点，
不能让 flow 上移而 absolute plane 留在原处。
分页 surface 的 `min-width` 固定为当前纸宽：窄宿主中不能只让绝对定位的 sheet 居中、却让
过宽 flex root 因 Chromium safe alignment 回退到左对齐，否则整个 root content box 会相对纸张
右移半个溢出宽。分页 root、sheet 和外部 document header 统一使用同一包含块内的
`left:50% + translateX(-50%)` 中线公式；root 不再依赖 flex center。超出宿主的纸张通过横向
滚动查看，不压缩或改变模型坐标。

WordArt 的编辑、只读、snapshot 与行内展示统一使用真实 CSS 文字节点；字体几何、填充、渐变、
描边、阴影、艺术变形、caret 与选区不再拆成 HTML/SVG 两套字形。WordArt 是 plain-text block，
其后代 blot 强制继承同一 presentation；该直连规则不依赖 `[data-blockcraft-root]`，所以选中态与
挂到 `document.body` 的拖拽 proxy 也不会恢复黑色行内样式。分页打印保留稳定 clone 的真实文字盒，
不读取 Range/DOMRect。WKWebView 原生 PDF 对 `background-clip:text` 渐变存在整块矩形误绘，
因此打印时只把渐变填充确定性降级为首个 gradient color；solid fill、字体尺寸、描边、阴影和
transform 保持不变。

内置标题段落不再自动与下一块绑定。任一可拆顶层文本块只要自身不高于一张完整正文页，
就始终作为完整 Block 放置：当前页放不下时整块移到下一页，即使当前页剩余空间能容纳
若干视觉行也不会提前拆分。只有文本块自身高过完整正文页时，分页器才惰性解析安全视觉
行首，并以“布局像素切点 + Y.Text offset”计划跨页；屏幕插入零模型长度透明页缝，打印/PDF
消费同一稳定 fragment。若段落含左/右环绕浮动对象，分页器通过方向性 `paginationBoundarySession`
保证锚点前后视觉行与浮动壳体视觉区间不拆散（绝不把段中浮动壳体孤留在上一页底部），而区间前后的安全视觉行仍可跨页。该投影不写 Yjs，也不创建
Undo 历史。

当一个真实表格行因超长单元格而高过页面内容区时，分页器会惰性收集单元格直属 Block 边界和 Editable Block 的视觉行首，在同一逻辑单元格内生成可逆续排。各列可以在不同安全锚点换页，屏幕投影只插入零模型长度页缝，不拆 Yjs 行/单元格，也不创建 Undo 历史。表格的虚拟内容高度、屏幕内部页缝和后续顶层 Block 共同进入同一布局坐标系，因此表格下方内容不会再沿用表格的自然高度而向上漂移。IME composition 期间保留上一版稳定布局，结束后再重排；打印/PDF 消费同一稳定锚点快照。

`DocExportManager` 提供 JSON、HTML、Markdown 与 PDF/打印导出，不再提供 `exportToJpeg()` 或 DOM-to-image 渲染配置。所有干净导出都使用 Revision 最终投影；存在决策或结构冲突时抛出 `RevisionConflictError`。需要位图截图的宿主应在应用层选择并维护独立的截图方案。

### Snapshot Viewer (Display Only)

内置贴纸、天气、日期卡、人员卡、分页符以及行内贴纸由快照路径直接渲染；动态卡复用普通模式的只读展示组件，不建立 `BlockCraftDoc`。天气的定格数据来自快照 `props.frozen`，无定格数据时画占位。独立容器自动附着快照主题类；详见 `blockcraft-app.md`。

```typescript
import { createSnapshotRenderer, SnapshotBlockRenderer } from '@ccc/blockcraft'

const renderer = createSnapshotRenderer({
  resourcePolicy: 'eager',
  // Host extensions (optional): custom block renderers are matched BEFORE the
  // builtin registry; bundled inline Embeds use their live DOM converters by
  // default, while inlineEmbeds maps an embed insert key to an override factory.
  // Full contract: blockcraft-app.md § Extending the snapshot viewer.
  blockRenderers: [myMaterialRenderer satisfies SnapshotBlockRenderer],
  inlineEmbeds: { person: personConverter.toView },
})

renderer.render(containerEl, rootSnapshot)
renderer.update(nextRootSnapshot)
renderer.destroy()
```

```html
<bc-snapshot-viewer [snapshot]="snapshot"></bc-snapshot-viewer>
```

### Markdown Stream Viewer

```typescript
import { createMarkdownStreamViewer } from '@ccc/blockcraft'

const viewer = createMarkdownStreamViewer({
  container: hostEl,
  onError: error => reportMarkdownStreamError(error),
  viewerOptions: {
    resourcePolicy: 'eager',
  },
})

viewer.append('# Hello\\n\\n')
viewer.replace('# Hello world\\n\\nUpdated paragraph\\n')
viewer.finish()
viewer.destroy()
```

Use this path when the source arrives as Markdown chunks or full-text rewrites rather than prebuilt snapshots.
The incremental viewer sends the complete accumulated source through the same
`MarkdownAdapter` and Adapter Registry as one-shot conversion once per
coalesced render. It has no separate Markdown planner; Block/Embed recognition
remains entirely in domain-owned adapter contributions.
Failed parses keep the last successful view and are reported through the
optional `onError` callback; later input retries from the complete source.
The editable `MarkdownStreamRenderer` follows the same adapter boundary and
drops stale in-flight parses before writing through DocCRUD.

Model-facing Markdown production uses the same boundary. Adapter contributions
may declare bounded `markdownSyntax` metadata, and
`AdapterRegistry.createMarkdownManifest(profile)` produces the exact active
grammar for `blockcraft-agent`. Chat output is rendered with the standalone
Markdown Stream Viewer; it reaches the editable document only after an explicit
host action reparses the original Markdown and uses Clipboard paste.

For structured Editor Agent turns, large document scope uses progressive
context disclosure: the initial request contains a bounded ordered outline and
`context.coverage`, document-wide search reads the live model, and exact edits
must retrieve the target block. The host still validates against a separate
complete context baseline. See `blockcraft-app.md` for the Agent adapter and
`BlockCraftEditorAgentOptions.modelContext` contract.

After semantic preflight, `blockcraft-agent` can also run an independent,
read-only quality gate for non-trivial edit candidates. A structured `revise`
verdict is returned to the Master for one bounded correction by default, and
the repaired candidate is validated and reviewed again before delivery. Simple
single text edits stay on the direct path. Uploaded or pasted images remain
available for questions, extraction, summarization and ordinary semantic
content edits, but the Agent does not reconstruct their visual layout or render
a candidate screenshot. User review is provided by the existing Revision Diff
and batch accept/revert path. See `blockcraft-app.md` for
`orchestration.qualityReview` and Transport requirements.

Markdown is an interoperable reading/exchange format, not the exact BlockCraft
document persistence format. Both one-shot and streaming paths prefer native
links, images, thematic breaks, tables and fenced code. Generic custom Block
adapters emit a private directive only after explicitly setting
`markdownDirective: true`. The default `hybrid` profile combines that selective
custom syntax with a portable base; choose `portable` for standard-only output
or `blockcraft` when private Inline Embed directives are also required. Use
Snapshot/`.bcdoc` for exact layout and model recovery. Parameters for a custom
Block directive live in leading YAML front matter delimited by `---`,
not an opaque percent-encoded attribute. Container directives leave one blank
line between each fence and their internal elements; nested containers use a
longer outer colon fence. Built-in Mention uses a readable standard link with the stable
`urn:blockcraft:mention:<type>:<id>` destination; the same Adapter reconstructs
it in one-shot import, clipboard paste and Markdown Stream parsing.

### Default Inline Embeds

Built-in Inline Embed source now has one ownership boundary under
`packages/editor/embeds/<embed-key>/`, aggregated through
`packages/editor/embeds/index.ts` and re-exported from the public
`@ccc/blockcraft` root. The former scattered `*-embed.ts` source modules under
`framework/block-std/inline/` and individual Block directories are removed;
consumers must not deep-import those old paths.

An Embed key names the canonical primitive value plus semantic-attributes data
contract. `DocConfig.embeds` may override a same-key renderer, but that
converter must preserve the contract; a new data shape needs a new key.

Document-library icon deltas are available without explicit registration:

```typescript
const icon = {insert: {icon: 'bc_icon bc_document'}}
```

The default converter preserves the complete iconfont class string on an
`<i data-icon="…">` element. `INLINE_ICON_EMBED_KEY` and
`inlineIconEmbedConverter` are public exports, and an explicit same-key entry
in `DocConfig.embeds` overrides the built-in converter.

Every mounted inline Embed, including host-registered converters, receives the
ephemeral `.bc-inline-embed--selected` class on its outer `c-element` while a
local model selection fully covers that Embed's one-length range. The base
theme paints a background for the otherwise invisible native selection across
`contenteditable=false` content. This also keeps the first Shift+Arrow step
across an Embed visible. The class is presentation state only and is never
serialized into Delta content.

Inline images are also built in:

```typescript
import {createInlineImageDelta} from '@ccc/blockcraft'

const image = createInlineImageDelta(
  'https://cdn.example.com/a.png',
  320,
  180,
  {wrap: true, side: 'auto', x: 0.24, gap: 12},
)
// {
//   insert: { image: url },
//   attributes: {
//     width: 320, height: 180,
//     wrap: true, side: 'auto', x: 0.24, gap: 12,
//   },
// }
```

`image` is available without explicit `DocConfig.embeds` registration. A host
can override the renderer by registering its own same-key converter. Mixed
HTML/Markdown images round-trip as inline embeds; standalone Markdown images
and `<figure><img></figure>` retain image-block semantics.

An optional `embeds/<embed-key>/agent/index.ts` declaration is a separate
document-Agent boundary. Converter registration alone keeps an Embed
renderable and exposes existing raw Delta in context, but does not let the
Agent generate it. For external Embeds, the host must explicitly register a
same-key `InlineEmbedAgentCapabilityDefinition`; its optional `insert`
value/attributes schemas are the write grant. Omitting `insert` is
understanding-only. Built-in `mention`, `shape`, and `word-art` use that mode,
while the built-in `image`, `icon`, `date`, and `latex` declarations allow
validated insertion.

Every Embed consumes one model offset. Agent `retain + attributes` can change
only canonical general text formatting, not Embed semantics; semantic changes
use delete-one plus a separately validated insert. Generic range deletion can
still remove an undeclared or understanding-only Embed. See
`blockcraft-embed.md` for the external package/host registration template.

The optional fourth argument enables square text wrapping for the existing
one-length inline Embed. `side` is `'auto' | 'left' | 'right'`, `x` is the
normalized horizontal start inside the owning editable container, and `gap`
is a non-negative CSS-pixel distance. Missing `wrap` keeps the previous
ordinary inline behavior. HTML preserves these fields as `data-bc-wrap*`;
Markdown intentionally degrades to a normal inline image.

`side: 'auto'` uses Word-like text flow on both sides when both intervals are
at least 96 CSS pixels wide; near an edge it falls back to the wider side.
Explicit `left` and `right` remain single-sided. Multiple anchors are processed
in Delta order, and a later overlapping exclusion band is pushed below the
earlier one without changing either Embed offset.

An inline image reserves its persisted `width/height` immediately. Missing
dimensions reserve `320 × 240` (4:3) until the first successful load, then
`ImgToolbarPlugin` backfills both short delta attributes in an
`ORIGIN_NO_RECORD` transaction. Loading failure keeps that frame visible and
offers the same retry control as block media. Embed teardown destroys the
resource controller both on blot detach and when semantic attributes replace
the embed view. The default renderer marks the real `<img>` non-draggable and
capture-cancels residual native `dragstart`; inline-image movement never relies
on browser `deleteByDrag` / `insertFromDrop` DOM mutation.

With `ImgToolbarPlugin`, clicking the default inline image shows proportional
resize handles, a temporary theme-colored selection outline, plus the shared
object-layout choices: **嵌入型 / 左环绕 / 右环绕 / 上下型 / 衬于文字下方 /
浮于文字上方** (the block `ImageToolbar` `图片布局` popup exposes the same six
choices for both relative flow and absolute floating images). Inline images fill
their explicit `width × height` box 1:1 (`object-fit: fill`), and left/right
wrapping stays inside the same editable block using edge-pinned native CSS
`float: left | right` with horizontal-only text margin (`0px` vertical margin so
an `N`-line tall image wraps strictly `N` lines). Legacy `{ wrap: true, side:
'auto', x }` deltas resolve deterministically on read (`x >= 0.5` → right float,
`< 0.5` → left float) without mutating persisted Yjs attributes, and `toView`
writes static float styles directly so `SnapshotViewer` and print/PDF render
identically without `InlineRuntime`. IME, native pointer selection and image
dragging hold layout-freeze leases on `InlineFloatLayoutController`.
Wrapped-image dragging starts after `5px` pointer movement and moves only an
inert translucent proxy while the committed frame and text layout stay fixed.
Pointerup snaps the proxy horizontal center against the target container
midpoint to `wrap-left` (`side: 'right', x: 0`) or `wrap-right`
(`side: 'left', x: 1`) and maps `y` to a Delta anchor in the same or another
compatible editable block in a single Yjs transaction; no pixel `y` is stored.
Drops on block gaps snap to the nearest compatible editable block, and drops
outside the editor cancel. Inline-image resize also keeps the committed frame
and text layout frozen: an inert body-level outline with a live `width × height`
label follows the target proportional size, and pointerup commits `width` /
`height` once while preserving edge-pinned `x` (`0` or `1`). Escape,
pointercancel, window blur, readonly and stale-anchor teardown cancel without a
model write. Reverse conversion preserves the formatted text on both sides
as separate editable blocks and inserts the image block between them; it does
not create a caption. Choosing under/over creates the block directly at the
inline image's current visual coordinates.

### Bundled Inline Shape and WordArt

`createBundledEditorCapabilities()` includes fresh `shape` and `word-art`
Embed converters. Block-level `ObjectFormatToolbarPlugin` exposes
**嵌入型 / 上下型 / 衬于文字下方 / 浮于文字上方** (`BLOCK_OBJECT_LAYOUT_OPTIONS`),
while `StickerToolbarPlugin` and the inline `InlineObjectToolbarComponent` expose
**嵌入型 / 左环绕 / 右环绕 / 上下型 / 衬于文字下方 / 浮于文字上方**. The conversion
stores normalized object props and text Delta in one primitive JSON Embed value
and keeps compact layout attributes. Shape, WordArt and Sticker use
`width/height/wrap/x/gap` (`x: 0` for 左环绕, `x: 1` for 右环绕, legacy `x >= 0.5`
resolved as 右环绕) and have no persisted `side`. An absolute
object visibly covering editable text enters that covered line directly;
otherwise it uses the nearest visual flow anchor.

Clicking an inline object calls `setInlineRange(offset, 1)`, so the
canonical selection and DOM Range both cover the Embed for copy/cut. The
layout-only toolbar switches between **嵌入型 / 左环绕 / 右环绕** or restores a
top-bottom/under/over block. A click selects and opens the
toolbar without creating a drag proxy; movement must cross `5px` before dragging
starts. Detailed object editing resumes on the restored block. HTML preserves
the payload and wrap metadata, while Markdown degrades to readable text.

The block shape catalog exposes 103 `SHAPE_KINDS` through eight
`SHAPE_CATEGORIES`: rectangles, basic shapes, lines, block arrows, equation
shapes, flowchart, stars/banners and callouts. The fixed insertion toolbar uses
the categorized picker; shape blocks keep fill/outline/effects in the unified
object panel, while text boxes retain the change-shape control. Line/connector appearances are visual, non-filled and
textless. Their endpoints, intermediate nodes and cubic handles use a safe
versioned custom-path overlay that previews locally and commits one atomic Yjs
value on pointerup; they deliberately do not claim semantic attachment to other
shapes. Catalogue shapes continue to omit path data until a user edits one of
these handles. Sixteen common catalogue shapes additionally expose yellow
parameter handles for corners, vertices, skew, arrow proportions or callout
pointers; those gestures persist only flat numeric `adjustments`, not paths.
The other 87 catalogue definitions receive trusted edit-only path projections,
so all 103 built-in Shape kinds expose yellow draggable nodes while untouched
documents remain path-free. `customGeometry` stores a validated
`v1|width height|fill-rule|f:path|s:path` string; runtime nodes remain structured.
No-change gestures do not write, and restoring preset geometry deletes the
override. See `blockcraft-block.md` for encoding and migration boundaries.
The nested `shape-text` child remains manually formattable, while Schema
`metadata.pastePlainTextOnly` makes clipboard ingestion consume only
`text/plain`. This paste-only capability is independent from
`metadata.plainTextOnly`, which disables rich formatting commands entirely.
WordArt
exposes 16 visual presets, 10 safe font families and 19 allowlisted whole-text
transforms without adding raw CSS to the model. Picking a shape or WordArt
preset from the fixed toolbar now arms a one-shot document drawing surface
instead of inserting immediately. This path does not require a focused block or
active Selection. Dragging previews and commits an exact scale-normalized
rectangle within `doc.scrollContainer` on pointer release; clicking without a
drag uses the selected object's default dimensions. Cancel, blur, viewport
movement, readonly and teardown paths leave Yjs unchanged.

Shape, TextBox and WordArt share one compact iconfont rail. Selecting an object
shows only that rail; choosing **布局 / 形状 / 文本** opens one responsive
288px format card or compact 228px layout card, with no redundant title block
and one scroll owner inside the same viewport-clamped connected Overlay. Layout
modes are icon-only and display the common current mode as active. The shell preserves the previous center-first
right/left positions, side flip, theme tokens and focus ownership. The size fields remain in the domain but currently have
no rail entry. Opening or switching a group writes no model data; high-frequency
controls preview through RAF and commit one Yjs write on confirmation.

### DocChain (Fluent Mutations)

```typescript
doc.chain()
  .insertAfter(currentBlock, 'paragraph', 'Hello')
  .setCursorAtBlock(newBlock)
  .run()
```

### Collaboration Cursor Lifecycle

```typescript
import { BlockCraftAwareness } from '@ccc/blockcraft'

const cursorAwareness = new BlockCraftAwareness(doc, provider.awareness, {
  shouldRenderRemoteCursor: state => state['status'] !== 'viewing',
  labelAutoHideMs: 3000, // default 3000ms; pass false / <= 0 to keep labels always visible
})
cursorAwareness.setLocalUser({
  id: currentUser.id,
  name: currentUser.name,
  color: currentUser.profileColor, // optional concrete CSS color
})
cursorAwareness.setLocalCursorEnabled(canEdit)

// With root virtualization, offscreen remote selections remain model-only and
// reappear automatically when their root units enter this client's view.

// Required when leaving a room without destroying the document.
cursorAwareness.destroy()
```

`setLocalCursorEnabled(false)` clears only this client's broadcast cursor;
remote cursor projection and the Awareness connection stay active. Re-enabling
publishes the current canonical BlockCraft selection immediately, so host
presence layers can model editing/viewing without forking the cursor runtime.

When `color` is omitted or invalid, the user ID maps deterministically to the
built-in collaboration palette. The same user therefore keeps the same color
across clients and reconnects. Labels and collapsed carets use the solid color;
remote ranges use the same color at 18% opacity. Color resolution is cold
user-state work and never runs from selection, scroll, or view refresh paths.

### Doc Services Index

Key services accessible on `doc.*` (see `blockcraft-app.md` for full API details):

| Service | Description | Source file |
|---------|-------------|-------------|
| `doc.dragController` | 内部 block 拖拽（PointerEvents） | `framework/modules/drag-drop/internal-drag.controller.ts` |
| `doc.dndService`     | 外部文件拖入 + commit 类方法分发  | `framework/modules/drag-drop/dnd.service.ts` |
| `doc.objectSizing`   | root 相对对象尺寸解析与宽度观测 | `framework/modules/object/block-object-sizing.manager.ts` |
| `doc.viewScale`      | 文档视觉缩放、快捷滚轮与布局/视觉坐标换算 | `framework/doc/view/document-view-scale.manager.ts` |
| `doc.overlayService` | CDK Overlay wrapper | `framework/angular/overlay.service.ts` |
| `doc.clipboard`      | ClipboardManager | `framework/modules/clipboard/` |
| `doc.selection`      | SelectionManager (anchor/head model) | `framework/modules/selection/` |
| `doc.event`          | UIEventDispatcher | `framework/block-std/event/` |

- 复制过滤：`DocConfig.copyFilter` / `doc.clipboard.registerCopyFilter()`（按 flavour/属性过滤 + transform 逃生舱；详见 blockcraft-app.md / blockcraft-plugin.md）
- 粘贴优先级：internal / web snapshot → 来源私有格式 → HTML 内部 marker → 来源 HTML → 通用 HTML → 纯文本。来源接口为 `ClipboardSourceAdapter`；默认 YNE 实现归属 `adapters/sources/yne/`，由 `editor/clipboard-source-adapters.ts` 组合。旧构造入口通过 `editor/clipboard-manager.ts` 保持缺省行为，细节见 `blockcraft-adapter.md`。

### Block Property Updates

```typescript
// Inside a block component
this.updateProps({ color: '#ff0000' })  // Creates undo history
this.setInitProps({ color: '#ff0000' }) // No undo history

// From outside
block.updateProps({ style: 'dashed' })
```

### Selection (anchor/head model)

```typescript
// Read
doc.selection.value                     // BlockSelection | null; ids missing from BlockModelGraph read back as null
doc.selection.selectionChange$          // BehaviorSubject<BlockSelection | null>; stale ids cleared; semantic duplicates suppressed
doc.selection.getSelectedText()         // string

// A BlockSelection has:
//   .anchor / .head        — discriminated ISelectionPoint (text | selected | gap | boundary | table-cell)
//   .start / .end          — same points but document-ordered
//   .firstBlockId / .lastBlockId — model-safe content edge IDs
//   .firstBlock / .lastBlock     — mounted component compatibility accessors
//   .collapsed / .isInSameBlock / .isAllSelected / .isStartOfBlock / .isEndOfBlock
//   .direction             — 'forward' | 'backward'
//   .isAllSelected         — true only when both endpoints are whole-block selected points
// changeObserve()/nextChangeObserve() notify only on changed endpoints, type,
// commonParent or direction. Same-model writes still repair DOM projection.
// Native clipboard boundaries compare model-projected endpoints first;
// isNativeSelectionSynchronized(nativeSelection) is an internal read-only check.
// Programmatic writes (`setSelection`, `setCursorAt`, `extendTo`, block cursor
// helpers, block/gap/table selection, replay) synchronously publish this model
// before deriving the native DOM Range. Cross-block order/common ancestry comes
// from BlockModelGraph parentId/childrenIds, not mounted components, DOM
// compareDocumentPosition or layout reads. Liveness, boundary coverage and text
// edge predicates also stay valid while endpoint components are virtualized.
// Before broadcasting, SelectionManager checks only endpoint IDs plus
// boundary-adjacent children and synchronously materializes that neighborhood
// when a view is missing. This keeps firstBlock/lastBlock safe for synchronous
// observers without mounting the full selected range on the input hot path.
// If a live selection cannot be projected because its DOM is still mounting,
// the model remains canonical. An optional SelectionProjectionMountAdapter can
// mount only endpoint IDs plus boundary-adjacent children before SelectionManager
// performs its bounded, version-guarded projection retry. Root virtualization
// additionally leases only the root render units containing the two endpoints.
// Root boundary pairs keep [start, end) model semantics while their middle can
// unmount; a collapsed root boundary leases the adjacent caret unit. Selection
// changes or blur release units no longer owned. Copy, selected-text reads and
// toolbar formatting resolve covered middle blocks from BlockModelGraph/Yjs.
// Deduplicated mounted-window changes reassert non-collapsed cross-root DOM
// anchor/focus from the model without scanning the selected middle or running
// on every raw scroll event.
// Explicit blur/stale endpoints still clear the canonical selection.
// A revisioned internal Relative Selection Bookmark maps the current local
// selection through relevant remote Yjs text/children changes before DOM is
// considered. Text/boundary endpoints use Y.RelativePosition; ancestor-only
// changes replay only when the endpoint parent path or sibling index moved.
// Successful mapping calls replay() once. recalculate() is a guarded failure
// fallback only when the editor still owns both native Range endpoints.
// DocCRUD only publishes before/after remote view-sync facts; Selection owns
// bookmark capture/reconciliation. Undo bookmarks live on Yjs StackItem.meta,
// and SelectionHistoryRestorer owns focus + bounded DOM/model verification.
// Native Selection, focus, frame scheduling, Range creation and geometry are
// centralized behind the internal zero-cache SelectionSurfaceAdapter.
// Non-collapsed container-boundary DOM endpoints normalize to boundary points:
//   { blockId: container.id, type: 'boundary', index: childBoundaryIndex }
// Programmatic boundary ranges project to adjacent child text/gap edges so a
// nested editable container paints a visible native selection; exact DOM
// resampling retains the canonical boundary model.
// Same-container boundary ranges in paragraph-capable renderUnit containers
// support Yjs-owned replace/delete/IME materialization.
// Shift+Arrow over void/container gap blocks, and Shift+Arrow leaving a
// container from its first/last child, use parent boundary endpoints; the
// derived DOM Range prefers the block's leading/trailing gap text anchors.
// Native drags crossing a closed selection scope publish the repaired model
// and stabilize native anchor/focus on those gap-backed boundaries while
// preserving forward/backward direction.
// DOM sampling validates both native endpoints against root before normalize;
// a WebKit range leaked outside a focused editor is cleared, while a current
// model-owned table-cell rectangle remains canonical.
// Existing non-collapsed text anchors stay text points; InputTransformer safely
// replaces supported mixed text+boundary ranges without falling back to DOM input.
// Table rectangular selection can be model-owned as table-cell anchor/head:
//   { blockId: cell.id, type: 'table-cell', tableId: table.id }
// Read the rectangle intent via selection.getTableCellSelection(). Empty native
// selectionchange events do not clear it while the editor host keeps focus.
// Rectangle coordinates/merged-cell closure and data commands resolve against
// doc.model stable IDs; unmounted middle cell components are not required.
// TableBlock only paints mounted cells, and malformed model grids fail closed.
// getSelectionRect()/getSelectionRects() return null for table-cell selections
// because they are model-only and do not expose a derived DOM Range.
// Gap cursor is model-owned as a gap point; the derived DOM Range anchors inside
// the gap filler's zero-width text node for Safari/WebKit native caret painting.
// Non-collapsed boundary ranges that use a child block's gap text anchor or
// void/container chrome round-trip back to parent boundary points; same-block
// leading→trailing gap/chrome ranges stay selected.
// Recalculated cross-parent DOM ranges are accepted only inside the same
// semantic scope. Scopes come from schema `metadata.selectionScope`: either a
// static value (`document`, `table`, `columns`, `container`, `transparent`) or
// `{ relative, absolute }`. Omitted/currently transparent Blocks inherit the
// nearest ancestor scope. root.id is the commonParent used to address top-level
// children and is the topmost document scope.
// When native drag crosses a closed scope, the internal endpoint is projected
// to the scope block's parent boundary instead of collapsing the whole range.
// Input/IME behavior reads SelectionScopePolicy; columns preserves
// cross-column text tails. Native-backed ranges do not reuse generic
// selected/focused interaction classes for their covered blocks.
// `metadata.selectionInteraction` is independent from scope.
// `frame: 'selectable'` makes a direct frame click select the Block;
// descendant-rendered borders mark their hit region with
// `data-bc-selection-interaction-frame`, while editable descendants stay native;
// `editingBoundary: 'always' | 'absolute'` controls Enter/direct-frame
// double-click entry. `escapeToFrame: 'always' | 'absolute'` independently
// controls Escape from a direct editable child back to whole-frame selection.
// When omitted, Escape follows `editingBoundary` for backward compatibility.
// The built-in text box keeps ordinary relative-flow entry but always exposes
// Escape as a reliable keyboard path to its object frame. Editable WordArt
// declares `always` for both fields: core Selection owns Enter/Escape while
// direct text clicks remain native.

// Type-narrowing example
const sel = doc.selection.value
if (sel && sel.start.type === 'text') {
  const blockId = sel.firstBlockId             // safe even when component is unmounted
  const offset = sel.start.offset              // number
}
// point.block / firstBlock / lastBlock require a mounted block component and
// may throw outside the rendered viewport. Use them only in view/DOM code.
if (sel && sel.start.type === 'gap') {
  const voidBlock = sel.start.block            // BaseBlockComponent (void/container)
  const side = sel.start.side                  // 'before' | 'after'
}
if (sel && sel.start.type === 'boundary') {
  const container = sel.start.block            // BaseBlockComponent (block/root)
  const index = sel.start.index                // child boundary index
}
if (sel && sel.start.type === 'table-cell') {
  const cell = sel.start.block                 // table-cell block
  const tableId = sel.start.tableId
  const rectangle = sel.getTableCellSelection()
}

// Write
doc.selection.setCursorAt(editableBlock, offset)
doc.selection.setCursorAtBlock(block, atStart, scrollIntoView?)
doc.selection.selectBlock(block)               // whole-block selection; updates value synchronously
doc.selection.setGapCursor(block, 'before' | 'after', scrollIntoView?)  // gap cursor; updates value synchronously
doc.selection.setTableCellSelection(table, anchorCell, headCell?, scrollIntoView?) // model-owned table rectangle
doc.selection.extendTo(editableBlock, offset)  // shift+click
doc.selection.selectAllChildren(block)         // editable text range; container/root boundary range
// Ctrl+A boundary: inside a resolved container scope (absolute text-box or
// callout), the first press selects the container's complete child boundary
// range. A closed container whose only direct child is the active editable
// block first selects that child's complete text, keeping Delete/Paste textual;
// a repeated press may then promote to the container boundary. A relative
// text-box is transparent, so it starts by selecting the active editable child
// like Mermaid and then follows the parent/root ladder.
doc.selection.blur()                           // clear

// Optional virtual-renderer bridge. The disposer and AbortSignal cancel stale
// work on renderer teardown, newer selection intent, or document destruction.
const unregisterProjectionMount = doc.selection.registerProjectionMountAdapter({
  ensureMounted(blockIds, signal) {
    return virtualRenderer.ensureBlocksMounted(blockIds, {signal})
  },
})

// Persist & restore
doc.selection.value?.toJSON()                  // ISelectionJSON
doc.selection.replay(savedJSON)                // sync model commit; DOM projection may catch up asynchronously

// Explicit browser DOM -> model sampling. Use only at native event/mutation
// boundaries, never to confirm a programmatic selection write.
doc.selection.recalculate()

// DOM adapter: prefer the exported pure normalizer and endpoint points.
const endpoints = normalizeRange(staticRange, id => doc.getBlockById(id))
// doc.selection.normalizeRange(staticRange) returns legacy INormalizedRange
// and is deprecated compatibility only.
```

> The legacy `selection.from / selection.to / selection.from.index` shape is **deprecated** but still parsed for backward compat. New code MUST use `anchor / head / start / end` and narrow on `point.type` before reading `offset`. See `blockcraft-selection.md` for details.

### Input (model-native edit planning)

`InputTransformer` adapts a live `BlockSelection` (or normalized native target endpoints) into one pure, short-lived `SelectionEditPlan`, then executes that plan through Yjs. `beforeInput`, printable fallback, Backspace/Delete, Enter, and IME composition share this planner/executor boundary. `deleteByRange()` accepts only `BlockSelection`; browser `StaticRange` adapters use the pure `normalizeRange()` function and `INormalizedEndpoints`. Post-edit cursor recipes commit through model-first selection APIs without a confirming DOM `recalculate()`. Unsupported or stale plans fail closed before native DOM mutation. See `blockcraft-input.md` for the plan kinds, IME ordering, undo grouping, and virtualization constraints.

Input 内部的 `TypingFormatState` 统一维护当前用户的持续输入格式：连续输入、删除、
删空后续写和段落续写保留格式；真正导航时继承落点格式。普通输入、IME 和工具栏共用，
相对锚点跟随协同变更，Undo/Redo 恢复本地格式状态。本地状态与段落持久化的
`props.textDefaults` 分开：空段落在导航、保存重开后继承段落标记的字符外观。
`props.nextParagraphStyle` 支持 `same` / `body`；缺省正文、列表延续，标题、引用段尾回正文，
段中拆分保留原样式。普通编辑与修订模式共用规则。
兼容名称 `setNextInsertAttrs()` 的属性不再是一次性消费。详见 `blockcraft-input.md`。

### Event Handling (in Plugin or Block)

```typescript
@EventListen('click', { flavour: 'image' })
onClick(ctx: UIEventStateContext) {
  ctx.preventDefault()
  return true // consumed
}

@BindHotKey({ key: 'b', shortKey: true })
onBold(ctx: UIEventStateContext) { ... }
```

## Conventions

- All block components use `ChangeDetectionStrategy.OnPush` under pure Zoneless runtime (no `NgZone` / `zone.js`)
- Angular 20 components/directives/pipes are standalone by default — do NOT declare redundant `standalone: true`; use `host: {}` metadata instead of `@HostBinding` / `@HostListener`, prefer `inject()` and Signal APIs (`input`, `output`, `viewChild`, `computed`, `linkedSignal`, `effect`)
- Host apps register BlockCraft DI tokens via functional `provideBlockCraft(options)` / `provideBlockCraftProviders(options)` alongside `provideZonelessChangeDetection()`
- Block selectors use element+class: `div.my-block`, `p.paragraph-block`
- Void blocks use `contenteditable="false"` on inner content
- Native `input` / `textarea` / `select` inside void or container blocks are treated as isolated "input islands" and bypass editor hotkeys / `beforeInput`; custom widgets can opt in with `data-bc-native-input`
- Container blocks include a `<div class="children-render-container">` for child blocks
- Editable blocks have an empty template; the inline runtime renders into the host element
- All mutations go through Yjs transactions (via `DocCRUD` or `DocChain`)
- Never write `block.props`, `block.meta`, `Y.Text`, or `Y.Map` directly from a
  plugin. The guarded Block/DocChain/DocCRUD APIs enforce block readonly and
  keep local, remote, undo, and rendering paths consistent.
- Full-document transforms must query `BlockModelGraph` and use model-first
  `DocCRUD` mutations. `MarkdownStreamRenderer` follows this boundary so an
  offscreen root block can be patched or replaced without component creation.
- `DocCRUD.deleteBlocks()` does not reposition selection after inserting the fallback paragraph for an emptied `renderUnit`. The owning Input/plugin action explicitly commits the final caret/range through model-first Selection APIs; it must not rely on write-after-`recalculate()` DOM sampling.
- Global type declarations use `declare global { namespace BlockCraft { ... } }`
- Icons use the iconfont class system: `<i class="bc_icon bc_xxx"></i>` (no PNGs,
  no inline SVGs except for multi-color). The built-in shape picker is a narrow
  geometry-preview exception: its exported `ShapeIconComponent` renders the
  same trusted `ShapeDefinition.path` and optional `detailPath` used by the
  actual shape, so it does not maintain duplicate icon resources.
- Generic editor chrome consumes the exact `@cses/ui@4.26.1` peer. Hosts load
  `@cses/ui/styles/cses-ui.scss` for its component styles; standard buttons,
  tooltips, dropdown menus, EmojiPicker, empty states and messages use the
  public API. Editor-owned native text inputs and textareas keep their scoped
  BlockCraft styles so compact overlays retain their intended geometry and
  validation states. BlockCraft theme variables, editor-specific geometry
  controls and existing icon paths remain unchanged.
- Hotkey decorators use `shortKey: true` for cross-platform Cmd/Ctrl — never hardcode `metaKey`/`ctrlKey`
- Empty editable blocks can show placeholder text on focus; `meta.plhMode:
  'always'` makes it persist while the block is empty. Content regions keep
  these fields on an empty editable child rather than on the container.
  Resolution starts at per-block `meta.plh`, then falls back to the Plugin
  flavour override and Schema
  `metadata.placeholder` (see `blockcraft-block.md` → Block Instance Metadata).
- For insertion affordances, query `doc.canInsertChild(parentId, flavour)`.
  It combines the Schema's static child contract with opted-in instance
  `meta.incl` / `meta.excl`; instance metadata can narrow, never widen, the
  Schema.

## Plugins Currently Bundled (from `editor/bundled-capabilities.ts`)

| Plugin | File | Purpose |
|--------|------|---------|
| `FloatTextToolbarPlugin` | `plugins/float-text-toolbar/` | Selection-based formatting toolbar |
| `FixedTextToolbarComponent` | `plugins/fixed-toolbar/` | Top-of-editor toolbar (Angular component, not a DocPlugin) |
| `BlockTransformerPlugin` | `plugins/block-transformer/` | Slash menu / block conversion |
| `BlockControllerPlugin` | `plugins/block-controller/` | Drag handle, block appearance, hover menu, custom block-tool injection |
| `BlockGapCreatorPlugin` | `plugins/block-gap-creator/` | Click between blocks → insert paragraph |
| `ContextMenuPlugin` | `plugins/context-menu/` | 文档右键菜单、复制剪切与粘贴为 |
| `PasteFormatSelectorPlugin` | `plugins/paste-format-selector/` | Choose paste format (HTML / Markdown / plain) |
| `OrderedBlockPlugin` | `plugins/ordered-extension/` | Auto-renumber ordered lists |
| `CodeInlineEditorBinding` | `plugins/codeEditorBinding.ts` | Shiki syntax highlighting binding for code blocks |
| `TableBlockBinding` | `plugins/tableBlockBinding.ts` | Table clipboard, model/explicit cell-range keyboard bindings, merge/split helpers |
| `ImgToolbarPlugin` | `plugins/img-toolbar/` | Block/inline image resize, toolbar actions, and bidirectional conversion |
| `ObjectDragPlugin` | `plugins/object-drag/` | 按 placement 能力选择并拖动普通浮动对象，避让专属对象交互、缩放控件和 gap；注册在对象格式与图片插件之后 |
| `ObjectSelectionPlugin` | `plugins/object-selection/` | 可选无 UI 对象选择、临时模式与可替换 Tab 策略；不自动装配 |
| `ObjectFormatToolbarPlugin` | `plugins/object-format-toolbar/` | Unified Shape/TextBox/WordArt data actions inside the established side-aware 42px rail + responsive 288px secondary card; stable mixed selection, single/multi hierarchy, multi-only align/group commands, CSES segmented format tabs, paint, outline, effects, text frame and searchable font selection |
| `CalloutToolbarPlugin` | `plugins/callout-toolbar/` | Callout and content-region appearance picker |
| `MaterialToolbarPlugin` | `plugins/material-toolbar/` | 日期、天气、人员的块外横向布局、层级和设置工具栏 |
| `WeatherToolbarPlugin` | `plugins/weather-toolbar/` | 兼容仅天气的宿主；不要与 MaterialToolbarPlugin 同时注册 |
| `DividerExtensionPlugin` | `plugins/divider-toolbar/` | Divider hover toolbar (line/tape/colorful edge style, custom line color, independent length/thickness/opacity, optional text label + typography/alignment/color) |
| `AttachmentExtensionPlugin` | `plugins/attachment-extension/` | Attachment preview/download UI |
| `EmbedFrameExtensionPlugin` | `plugins/embed-frame-extension/` | Resize/replace iframe embeds |
| `BookmarkBlockExtensionPlugin` | `plugins/bookmark-frame-extension/` | Bookmark preview fetch |
| `FormulaBlockExtensionPlugin` | `plugins/formula-extension/` | KaTeX edit panel for formula blocks |
| `InlineLinkExtension` | `plugins/inline-link-extension/` | Link hover card + open behavior |
| `BgTagNavigationPlugin` | `plugins/bg-tag-navigation/` (`@ccc/blockcraft/plugins/bg-tag-navigation`) | Opt-in secondary-entrypoint plugin: click background-graphic inline tags (`a:bg`) to jump prev/next with pluggable presenter or headless `state$` |
| `MentionPlugin` | `plugins/mention/` | `@`-trigger with pluggable panel factory |
| `PersonInlineExtensionPlugin` | `plugins/person-inline-extension/` | 行内人员显示格式；人员数据在建档时由宿主固定 |
| `WeatherInlineExtensionPlugin` | `plugins/weather-inline-extension/` | 行内天气显示格式弹窗，保留天气快照与模板意向 |
| `DateInlineExtensionPlugin` | `plugins/date-inline-extension/` | Click-to-edit dialog for the calendar-icon `date` inline chip |
| `FindReplacePlugin` | `plugins/findReplace/` | Cmd+F find & replace |
| `TranslatePlugin` | `plugins/translate/` | Block translation via DI service |
| `PlaceholderPlugin` | `plugins/placeholder/` | Renders focused or persistent placeholders on empty editable blocks; supports per-block `meta.plh` / `meta.plhMode`, per-flavour overrides and Schema defaults |
| `PaginationPlugin` | `plugins/pagination/` | Opt-in live pagination, page settings, print shortcut and WYSIWYG printing |
| `RevisionReviewPlugin` | `plugins/revision-review/` | Headless grouped review state, exact revision-content query, model-only navigation and keep/revert commands over `doc.revisions` |

> A host app can pass any subset of these (plus its own custom plugins) into `DocConfig.plugins`. See `blockcraft-app.md`.
> Hosts that want this exact stack should use
> `createBundledEditorCapabilities()`; manually constructing a subset remains
> supported.

Revision review UI is deliberately separate from that Plugin. Hosts may use
`RevisionReviewPopoverComponent`, `RevisionReviewPanelComponent` and
`RevisionReviewUiController` from `components/revision-review/`, replace them
independently, or render no review UI at all. The controller owns only marker
delegation, connected Overlay lifetime and stable-block navigation; it never
derives roles or acquires a full-document virtualization lease.
The default panel obtains exact type/text fragments through headless
`review.readContent()`, keeps the full review order model-side and projects
compact comment-style cards only for revision anchors currently mounted by the
document virtualization window. Those cards follow `doc.scrollContainer`; their
previous/next and “接收修订 / 拒绝修订” controls are iconfont buttons with tooltips. The
default “待处理” queue contains pending and conflicted items only. Accepting or
rejecting materializes the chosen canonical content and removes the consumed
records in one undoable Yjs transaction, so the card, document marker and
connected popover disappear together. Undo restores both the content and its
pending review records. The legacy “已处理” filter can still display imported
append-only decision snapshots, but new decisions do not accumulate there. The
panel presents one structural overlap at a time and identifies both choices by
actor, revision type, time and exact `readContent()` fragment instead of the
ambiguous “former/latter” wording; “接收此项” emits `resolve-overlap` and the
Revision domain rejects the mutually exclusive side. The
connected popover is deliberately limited to actor identity, revision time and
the same two decision icons. Root `placement-layout` nodes are infrastructure and
never receive whole-block revision presentation; a first absolute-object insert
targets the actual object child.

### 对象格式持久化小组

Shape、TextBox、WordArt 保留结构化运行时格式 API；持久化改用独立紧凑小组。
使用 `storeBlockObjectFormat(format, capability)` 裁剪默认值，使用
`normalizeBlockObjectFormat(props, capability)` 解码。`storeObjectLine/Effects/TextFrame/TextStyle`
返回可展开的 props 片段，禁止再包进 `effects/textFrame/textStyle` 大对象。
关闭默认未启用的效果会删除属性；默认启用的效果用 `none` 明确覆盖。
旧大对象不兼容。默认轮廓宽度为 `1px`。完整编码表见 `blockcraft-block.md`。
上述按需存储、独立小组和字符串 shorthand 是 root、容器与对象共同遵守的规则，详见
`blockcraft-data.md`。`position` 存为两位精度 `"x y"`；所有对象渐变/图片填充使用 CSS
字符串及可选整体透明度。通用容器 `bgi` 合并图片位置和 fit；root 已有 `background`
CSS shorthand 保持，不增加空对象。

## Architecture Docs (Background Reading)

When you need deep historical/design context beyond the L1/L2 sub-skills, read these documents in the project root:

| Document | Path | Content |
|----------|------|---------|
| Full Architecture | `packages/editor/ARCHITECTURE.md` | Complete technical architecture (~1230 lines) |
| Virtual Rendering | `framework/modules/virtualization/` | Current model-first root virtualization implementation |
| Synced Blocks | `packages/editor/SYNCED_BLOCK.md` | Planned shared content design |

> The L2 deep-dive markdowns in this folder (`blockcraft-selection.md`, `blockcraft-input.md`, etc.) are the **current** source of truth for live mechanisms. The above ARCHITECTURE/SYNCED/VIRTUAL files are background and forward-looking design docs.

## Skill Pack File Index

```
packages/editor/ai-skills/         # also shipped at node_modules/@ccc/blockcraft/ai-skills/
├── SKILL.md                # AI discovery entry (Claude/Codex frontmatter)
├── README.md               # Human installation & usage guide
├── MIGRATIONS.md           # Version-by-version breaking changes & migration recipes
├── install.mjs             # One-command installer for ~/.claude/skills/
├── blockcraft.md           # L0: this file (overview + router)
├── blockcraft-app.md       # L1: embed BlockCraft in a host Angular app
├── blockcraft-plugins-ref.md # L1: built-in插件索引 + 路由（按分类指向下方子文件）
├── blockcraft-plugins-formatting.md # L1: 文本格式化插件（FloatTextToolbar, TextMarker, FixedToolbar）
├── blockcraft-plugins-block.md      # L1: 块管理插件（BlockController, GapCreator, Transformer, Ordered）
├── blockcraft-plugins-toolbar.md    # L1: 块工具栏插件（Attachment, Img, Shape, Bookmark, Callout, Divider, Embed, Formula）
├── blockcraft-plugins-inline.md     # L1: 行内扩展 + 键盘绑定（InlineLink, Mention, Code, Table）
├── blockcraft-plugins-util.md       # L1: 工具类插件（Placeholder, FindReplace, PasteFormat, Demo, Translate）
├── blockcraft-plugin.md    # L1: create plugins
├── blockcraft-block.md     # L1: create blocks (void / editable / container)
├── blockcraft-embed.md     # L1: create inline embeds
├── blockcraft-adapter.md   # L1: HTML/Markdown matchers
├── blockcraft-toolbar.md   # L1: overlays & toolbars (CDK Overlay)
├── blockcraft-theme.md     # L1: theming & CSS tokens
├── blockcraft-debug.md     # L1: debugging strategies
├── blockcraft-perf.md      # L1: performance checklist
├── blockcraft-test.md      # L1: testing strategies
├── blockcraft-selection.md # L2: selection mechanism (anchor/head model)
├── blockcraft-input.md     # L2: input / IME pipeline
├── blockcraft-inline.md    # L2: inline blot tree & runtime
├── blockcraft-event.md     # L2: event dispatcher & decorators
└── blockcraft-data.md      # L2: Yjs data model & CRUD
```

## Versioning & Migrations

Canonical dynamic blocks are exported as `WeatherBlockSchema`,
`DateCardBlockSchema`, and `PersonCardBlockSchema`, with flavours `weather`,
`date-card`, and `person-card`. Reusable-template authoring is a host state, not
a second schema family: unresolved values use `draft:*` meta and are projected
only for display. See `blockcraft-block.md` for the materialization boundary and
the Doc-injected `DOC_WEATHER_SERVICE_TOKEN` host boundary.

The skill pack and the framework are versioned together. Whenever the framework refactors or adds public API, three things move in lock-step in the same PR:

1. The source code in `packages/editor/`
2. The L0/L1/L2 markdowns in `packages/editor/ai-skills/`
3. A new entry at the top of `packages/editor/ai-skills/MIGRATIONS.md`

The version in `packages/editor/package.json` is bumped according to the migration severity (patch / minor / major). See `MIGRATIONS.md` for the complete severity reference card and entry format. **Project rule (`CLAUDE.md` "文档同步规则") requires this for every architectural change — no exceptions.**

If you're upgrading `@ccc/blockcraft` from an older version, open `MIGRATIONS.md` and read the entries between your current version and the new one — you'll find before/after code recipes for every breaking change.

## External Usage (Other Apps & AI Tools)

This skill pack is **bundled with `@ccc/blockcraft`** so any project that depends on the package can use it. Three integration paths:

1. **AI agents (Claude Code / Codex)** — run the installer once:
   ```bash
   node node_modules/@ccc/blockcraft/ai-skills/install.mjs               # Claude
   node node_modules/@ccc/blockcraft/ai-skills/install.mjs --target codex # Codex
   ```
   The agent then discovers `SKILL.md` and follows its routing.

2. **Cursor / Windsurf / Aider / generic agents** — add this rule to your project's `CLAUDE.md` / `.cursorrules`:
   > When working with `@ccc/blockcraft`, ALWAYS read `node_modules/@ccc/blockcraft/ai-skills/blockcraft.md` first. It's the router — it tells you which sub-skill to load for the task at hand.

3. **Human developers** — read the files directly from `node_modules/@ccc/blockcraft/ai-skills/` or browse the source repository.

Full installation options (symlink vs copy, custom paths, uninstall) are in `README.md`.

## 有序列表默认跨段续号

`OrderedBlockPlugin` 默认接续同父容器、同缩进和标题级别的前段列表，可跨同层或更深的非有序块。
普通标题不截断；更浅缩进、相关有序标题边界和显式正数 `start` 仍会重启对应计数。
`continuePrevious?: boolean` 保留数据兼容性，缺省/false/true 均采用默认连续策略；
菜单“继续编号”写入 `{start: 0, continuePrevious: true}` 以清除重启值，
“重新编号”写入 `{start: 1, continuePrevious: false}`。要保留某一段从 1 开始，显式设置 `start: 1`。
编号与样式分组使用相同结构边界；新建后继项不继承计数状态。
HTML/Markdown 使用输出编号表达结果，不承诺保留动态接续意图。

## 受宿主授权的文档结构变换

`applyDocumentStructurePlan(doc, plan)` 属于 Document 域，接收目标树、保留子树映射和 root 补丁。通过 `DocConfig.authorizeStructureTransform` 显式授权；详见 `blockcraft-app.md` 与 `blockcraft-data.md`。模板字段名称和匹配规则由宿主管理，内核不解释模板名称。

## 首行缩进与悬挂缩进

非列表富文本段落使用互斥的 `props.fli?: number | null`（首行缩进）与 `props.hi?: number | null`（悬挂缩进）保存特殊缩进字符数（0–20，1 字符 = 1em）；缺省、null、0 均不缩进（若快照同时携带正值则由 `resolveParagraphSpecialIndent()` 以 `hi` 优先收敛）。两者与 `depth` 的整段／列表层级缩进独立，不插入空格或 Tab；`bullet`、`ordered`、`todo` 列表块与纯文本块不参与特殊缩进（统一通过 `supportsParagraphFirstLineIndent(flavour)` 判定），仅使用 `depth` 控制层级缩进。固定工具栏与右键菜单的“段落设置”在“特殊格式”中提供“无 / 首行缩进 / 悬挂缩进”及缩进量。详见 `blockcraft-block.md` 与 `blockcraft-adapter.md`。


段落设置提供对齐、首行缩进／悬挂缩进、行距、段前／段后间距和装饰线，不提供文字方向。段落 `dir` 属性及其规范化函数已移除，旧数据不再投影方向；对象的横排／竖排 `textDirection` 保持独立。
