# BlockCraft: Creating Blocks

> **Level 1: Task Guide** — Read `blockcraft.md` first for context.
>
> For inline system internals, see L2: `blockcraft-inline.md`
> For Yjs data model, see L2: `blockcraft-data.md`
>
> Last updated: 2026-12-30

## 图片块非破坏性裁剪投影（未发布）

- `ImageBlockModel['props']` 新增可选字段 `crop?: ImageCropInsets | null`（归一化四边裁切比例 `{ t, r, b, l }`，范围 `[0, 1)`，剩余可见宽高比下限 `MIN_CROP_SPAN_RATIO = 0.05`）；归一化与视口投影公式位于零框架依赖子入口 `@ccc/blockcraft/snapshot-viewer/specs`（`image/image-crop.ts`：`normalizeImageCrop`、`isImageCropped`、`areImageCropsEqual`、`computeCroppedImgCss`）。
- `ImageBlockComponent` 与 `SnapshotViewer` 的图片渲染器仅做纯视图投影：当 `props.crop` 有效时在 `.img-wrapper[data-bc-image-cropped]` 内包裹 `.img-crop-viewport > img` 并应用百分比定位缩放；`ImageBlockComponent` 不持有任何裁剪交互逻辑，重新选择本地文件替换图片时自动清空 `crop: null`。

## 表格结构完整性、单写口与数据瘦身（未发布）

表格结构写入统一收口至包内 `framework/modules/table/table-command.service.ts`（`TableCommandService`），覆盖增删行/列、合并/拆分、复制、行列重排与清空内容：

- **Model-First 单事务提交**：所有结构命令基于 `TableModelGrid.fromLiveDoc()` 与实时 `Y.Map` / `Y.Array` 先做纯计划再在单次 `DocCRUD.transact()` 内落盘，不依赖组件实例或滞后的响应式 `cell.props`；修订追踪开启时，表格结构变更通过 `doc.revisions.runWithoutTracking()` 整体跳过追踪，避免产生“结构被删但幽灵块残留”的错位。
- **断头删行/列内容迁移**：删除跨行/跨列合并单元格的首行或首列时，原主格的非空子块与视觉样式（背景色、字色、垂直对齐）自动迁移到缩减后的新头部单元格，且保证新头部至少包含 1 个段落，不留 0 子块死格。
- **隐藏合并格零子块**：被合并覆盖的占位单元格（`display: 'none'`）在新合并、导入与显式/自愈修复时统一收敛为 `children: []`，不再保留冗余空段落与 `Y.Text`；存量旧文档（隐藏格仍含空段落）保持零改写兼容读取，不在打开时标脏。取消合并或恢复孤立隐藏格时自动补齐 1 个空段落。
- **规范属性与列数真源**：`TableRowBlockModel.props.height` 为可选字段，新建表格与 Markdown/HTML 导入不再写入无用的默认 `height: 60`（保留 YNE 等显式源行高）；持久化时不再写入冗余 `rowspan: 1`、`colspan: 1`、`display: null`。`TableBlockComponent.colLength` 以实时物理列数为真源，`colWidths` 保留字段并由事务尾守卫自动对齐列数。
- **统一输入防腐层**：HTML、Markdown、YNE 转换器及剪贴板粘贴统一经过 `TableSnapshotNormalizer`（支持稀疏二维占用表展开、锯齿行对齐、越界/重叠合并裁剪与子块 Schema 预校验）；异步剪贴板粘贴按稳定 `startCellId` 重定位，不依赖滞后的行列下标。
- **显式修复入口**：右键菜单“修复表格”（`table-repair` / `fixTable`）委托模型层 `repairTableNow()` 执行单事务可撤销修复，解决重叠合并时先将让位可见格的非空内容追加到胜出主格末尾，做到内容零丢失。

## 文件块的文档关闭清理（0.12.26）

内置图片、视频、音频、附件在取得本机 File 后登记当前上传地址；成功落到文档后注销登记。
文档销毁前统一取消未完成任务并清空仍匹配的地址，保留其他属性，不新增 Undo 历史；不根据 URL 协议猜测成功与否。
登记独立于块视图，因此块虚拟化回收不清空地址，已经回收的视图也不妨碍文档关闭清理。
协同端没有本机 File 的上传不登记；已替换地址、成功资源、只读与锁定数据不清空。
上传调用通过文件服务的可选 `DocFileUploadOptions.signal` 取消底层请求，完成/失败回调须检查任务取消状态和地址身份。
宿主的销毁顺序与取消能力兼容规则见 `blockcraft-app.md`。

## 表格坐标换算内部职责（0.12.25）

`blocks/table-block/table-coordinate-space.ts` 的 `TableCoordinateSpace` 统一处理 BCR、visual、layout 和 inline style 之间的位置及尺寸换算。浏览器的 BCR 缩放、style position 缩放和 style size 缩放分别探测，继续使用原有的模块级惰性缓存，所有表格实例共享；构造实例时不探测 DOM，无 DOM 时的兜底不写入浏览器探测缓存。

普通态实时读取文档 view scale，展开/全屏态实时读取表格局部 zoom；不缓存实例的缩放值，不把 position 和 size 合并成单一除数。组件保留原换算委托入口，列宽、分页、边缘 UI 与拖排继续沿用原调用路径。内部模块不从公共 barrel 导出，不新增布局读取、监听、订阅或公共扩展点；公共/受保护成员、模板、样式、模型、Undo 与协同契约不变。

## 表格行列拖排内部职责（0.12.25）

`blocks/table-block/table-reorder-controller.ts` 的 `TableReorderController` 统一处理行列拖排、菜单移动、合并闭包、落点吸附、预览几何与提交校验。通过 `table-reorder-context.ts` 读取实时模型、复用组件坐标换算和原命令入口；内部模块不从公共 barrel 导出。复制操作继续通过组件原有入口复用同一合并闭包规则。

组件保留全部公共方法，以及供模板与子类使用的 `_rowReorder`、`_colReorder` 受保护字段形式。控制器通过适配器管理同一份会话记录，不另存副本；菜单移动仍经过组件的可覆盖拖排入口。行列栏继续持有原有的指针阈值、键盘取消和事件监听，控制器不新增订阅、观察器、帧调度或测量入口。

提交仍在单次事务内按稳定行/单元格 ID 重新定位并校验源段连续性；列移动要求各行漂移一致，并在修改任何单元格之前校验列宽长度。取消与源区间内落点保持原有无操作语义；成功提交后的高亮、行列栏和菜单清理顺序不变。保留独立的 position/size 缩放换算、分页占位行排除及合并格安全边界；模板、样式、文档格式、Undo 和协同契约不变。

## 表格单元格选区内部职责（0.12.25）

`blocks/table-block/table-cell-selection-controller.ts` 的 `TableCellSelectionController` 管理单元格手势、矩形扩展、行列栏选择及模型选区同步；`table-cell-selection-projection.ts` 的 `TableCellSelectionProjection` 只维护已挂载单元格与分页续片的高亮差分。通过 `table-cell-selection-context.ts` 连接原组件入口；内部模块不从公共 barrel 导出。

`SelectionManager` 仍是模型选区的唯一权威。手势坐标、矩形和高亮集合只是局部缓存与视图投影，不另建模型选区。组件保留原公共方法、受保护字段及 `selectCell` 箭头属性形式；适配器读写同一份兼容字段，模型写入和工具栏继续绑定原 `TableBlockComponent` 实例。

同格文字选择仍由原生路径处理，跨格后先高亮再清除原生 Range；续页片段映射到 master cell。保留列宽命中优先权、每帧只消费最后一个拖选目标、mouseup 先刷新目标再提交的顺序，以及只处理矩形变化边条的预算。销毁时取消拖选帧、解除手势监听及原点 mouseleave 监听，不提交未完成选区。模板、样式、Undo、数据格式及选择公共契约不变。

## 表格边缘 UI 内部职责（0.12.25）

`blocks/table-block/table-edge-ui-controller.ts` 的 `TableEdgeUiController` 统一管理边缘抓手和结构工具栏的 Overlay、悬停/焦点状态、刷新帧、延迟动作及菜单 ID 锚点。通过 `table-edge-ui-context.ts` 读取模型、当前选区投影和分页续片，并调用组件原有的选择与拖排入口；不另建模型选区或拖排会话，不从公共 barrel 导出。

组件保留全部公共方法、受保护的 `_tableMenu` 字段及公开行/列栏引用。控制器通过适配器管理原菜单记录、设置与释放栏引用，浮层和工具栏仍绑定原 `TableBlockComponent` 实例，命令、键盘及焦点路径不变。菜单动作仍在执行瞬间按稳定行/列 ID 校验连续性；续片定位只查询边界单元格，不扫描整表。

原有单帧合并、Angular zone 边界、浮层关闭顺序、滚动可见范围、全屏切换、detach/reattach 和销毁顺序保持；释放边缘层时取消悬停定时器和待执行帧，并通过原关闭流释放监听。模板、样式、交互偏好及文档格式不变。

## 表格列宽内部职责（0.12.25）

`blocks/table-block/table-column-sizing-controller.ts` 的 `TableColumnSizingController` 统一持有自动列宽快照、列宽观察器、异步测量序号、拖宽会话和手柄锚点。通过 `table-column-sizing-context.ts` 读取当前模型与 DOM、复用组件坐标换算，并沿用组件的 props/Undo 写入入口，不从公共 barrel 导出。

拖动期间只移动 body 级预览线，松手时按稳定 cell ID 重新解析列边界并提交；分页续片仍映射到 master cell。内容测量保留分批预算、编辑/协同失效、只读与 IME 守卫，租约和监听在 `finally` 中释放。组件继续按原顺序处理缩放取消、detach/reattach 观察及销毁；原生 mousedown 的列宽优先权仍先于分页遮罩和矩形选区。

`TableBlockComponent` 的列宽公共方法、受保护的 `layoutColumnWidths` getter 和 `resizingCol$` 字段保持原形；Angular QueryList 和 ViewChild 留在组件。模板、样式、默认尺寸模式、选择模型、Undo 与协同格式不变，选区和分页状态不迁入列宽控制器。

## 表格分页内部职责（0.12.25）

表格分页实现位于 `blocks/table-block/` 的内部模块，不从公共 barrel 导出：

- `TablePaginationMeasurer` 计算自然行几何、内容合并覆盖与超长单元格安全锚点；按 `TableModelGrid` 身份缓存 rowspan 事实，保留原有测量预算、缩放换算及整行溢出兜底。只有超页候选行请求局部锁高，几何变化后最多额外测量一次。
- `TablePaginationController` 统一管理页缝、合并格续片、行内间隙、遮罩、临时样式、局部锁高及全屏普通流几何快照。页缝沿用组件受保护的 `_pageBreakGaps` 字段，通过适配器读写同一份记录，兼容子类字段覆盖；其余投影和恢复状态由控制器持有。自然测量前临时清除已有投影，并在 `finally` 中恢复；全屏期间记录最新断点，退出时重放。销毁时还原 DOM、释放行内投影和单元格覆盖。
- `table-pagination-context.ts` 只提供表格模型查询、坐标换算及视图通知能力；`table-pagination-dom.ts` 复用原有分页节点构造、视图行识别与代理标记。组件通过续片和遮罩查询维持选择、命中及抓手定位，不另建分页状态。

`TableBlockComponent.getPaginationGeometry()`、`applyPaginationBreaks()`、`clearPaginationBreaks()`、受保护的 `_pageBreakGaps` 入口及既有分页访问注册保持兼容；模板、样式、模型、Undo 与协同数据不变。保留原有同签名健康检查和缓存早退，不新增订阅、观察器、帧调度或测量路径。续页表头克隆继续保持原来的禁用状态。

## 缩放选框样式归属（未发布）

`ShapeResizerComponent` 自身绘制 1px 选框，负责八向抓手和旋转按钮的偏移计算，不依赖对象父级的几何样式覆盖。新增可选输入 `frameOffset: number = 2`（CSS 布局像素，可为负）和 `frameRadius: number = 0`。
内置形状传 `0`；文本框、艺术字、填写区传 `-1`；组合传 `groupPadding`；媒体沿用默认 `2`，网页嵌入额外传 `frameRadius=4`。例如 `<shape-resizer [target]="surface" [frameOffset]="0" />`。
组件挂到块内或经 `DomPortal` 移入衬底浮层时均使用同一输入和组件样式，不复制计算样式。主题继续控制模式显隐、内部编辑虚线、选中实线、拖动提示及顶点编辑状态；缩放/旋转事务与模型不变。组件内部 `--_bc-resizer-frame-offset` 是输入投影，不作为宿主主题扩展接口。

## 表格边缘操作与交互策略（未发布）

表格使用贴近目标的紧凑图标工具栏，普通文字聚焦只提供圆点入口，区域拖选完成或 Shift 扩选后直接显示图标条。行、列抓手仅渲染当前悬停目标，点击打开对应菜单，拖动继续使用原有合并闭包、协作 ID 锚点和一次 Undo 的行列重排。
单格文字焦点保留细边框，不加选区底色；矩形拖选保持区域高亮，已有单元格选区可用 Shift 点击扩展。悬停抓手和文字焦点/单元格选区独立。
单格右边缘的圆点显式打开图标工具栏，区域选中后自动显示：合并/拆分、插入行/列、颜色、对齐；行列菜单另含直接插入、复制、移动和删除。单格及区域的“插入行/列”按钮通过 hover、点击或 ArrowDown 打开二级面板，包含上方/下方插入行、左侧/右侧插入列；执行后关闭面板，复用现有 ID 锚点、合并跨度、权限与 Undo 路径。展开态已有四向直接按钮，不重复显示此入口。颜色、对齐 hover 展开独立面板，对齐为两排图标。整表入口在 hover 或内部聚焦时出现，通过 BlockControllerPlugin 复用完整块菜单、选择和拖拽，列宽/全屏/标题行列归入该入口；controller 右侧另有横排全屏与自动列宽快捷图标，复用已有命令和状态。通用自动抓手跳过表格，内部内容菜单不携带整表项。图标提供 Tooltip，面板展开时禁用提示；不带顶部标题行，不提供清空内容项。

表格边缘入口和格式面板通过文档所属 CDK Overlay 创建，使用可见视口坐标，避免表格 overflow 裁剪；只测当前悬停与选区边界，按 rAF 合并。滚动暂隐悬停入口，菜单跟随有效目标；目标不可见或 ID 锚点失效时关闭。菜单会话冻结目标，操作前按 ID 重新解析，不能按缓存索引写入。
普通态与展开态复用菜单组件与命令；展开态显示在顶部，并保留底部缩放栏，末尾加号隐藏。支持键盘打开、方向键/Home/End 导航、设置图标 ArrowDown 打开面板和 Escape 关闭，以及 `prefers-reduced-motion`。

`TableBlockBinding` 注册 `TABLE_TOOLBAR_INTERACTION`，表格消费 `plugins.tableToolbar.enabled/textFocus`。
`enabled` 所有档位默认 true，控制表格基础快捷按钮、行列/单元格入口及图标条；`textFocus` 默认 true，在专注与轻量档为 false，控制普通文字光标的右侧圆点。专注模式继续保留全屏、自动列宽与行列抓手，完整 controller 沿用全局开关；显式行列/单元格区域操作保持可用。未安装该插件时使用默认策略。只读始终优先，配置切换不改变数据、选区、键盘/剪贴板或列宽拖动。

## 媒体块选中边框与八向抓手（0.12.3）

视频与图片、网页嵌入（含旧 Figma／掘金块）、人员卡片、贴纸共用 `ShapeResizerComponent` 的 8px 圆形八向抓手。
统一为 1px 边框、2px 外偏移，悬停／内部聚焦为淡虚线，整块选中为实线，位置保持不变。
mixed 预设不显示未选中对象的悬停控件；design 显示，immersive、只读与打印继续隐藏。
视频的八个抓手均保持原始比例，复用原 `wr/ar` 写入与播放 DOM，取消不写入、完成支持 Undo；
网页嵌入保留四角等比、四边独立调宽高以及 iframe 防抢事件和状态保持逻辑；人员卡片的角缩放内容、边调整排版规则保留。
视频和网页嵌入不新增旋转能力。网页卡片可编辑时只由抓手画选中框，保留原透明边框尺寸；
无抓手的只读卡片保留原选中提示。

## 表格：持续自动列宽（未发布）

`TableBlockModel.props.columnSizing?: 'auto' | null` 显式启用浏览器原生自动表格布局。
`TableBlockSchema.createSnapshot()` 新建表格默认写入 `columnSizing: 'auto'`，包括带初始内容的表格。
旧快照省略/null 仍使用保存的 `colWidths`，不在读取时迁移。需要用固定列宽创建的调用方，应在插入前
将 `snapshot.props.columnSizing` 设为 null 或删除该字段，并设置 `colWidths`。
`TableBlockComponent.isAutoColumnWidth` 读取模式，`setAutoColumnWidths(enabled: boolean): void`
在一次可撤销事务中切换；只读表格不允许切换，但自动模式仍随本地容器和内容排版。

自动表格优先占满正文直接父容器宽度，列宽按真实内容由浏览器分配；每列至少 50px，
不可压缩的内容或列下限超过预算时保留横向滚动。浏览器之间不保证逐像素相同。
全屏及文档缩放只改变视图，仍使用正文父容器的布局宽度作为预算。

直接放在自动表格单元格中的图片、视频和网页嵌入，编辑时以媒体请求的宽度参与原生列布局；
拖宽会实时撑开所在列，缩小后重新分配空间，仍保留自动模式。媒体 `wr` 继续以原正文宽度为基准，
不以单元格宽度计算，避免尺寸循环依赖。拖拽预览不写 Yjs，松手沿用媒体自身的单次尺寸提交及撤销。
同一编辑器的只读模式保留该布局；嵌套手动表格、分栏和其他固定容器仍遵守各自限宽。
独立 Snapshot Viewer 仍沿用原有媒体百分比投影，此处不改变它的尺寸基准。

`colWidths` 在自动模式中保留列数量及手动回退值，不代表当前几何。编辑器以零高度、
不可交互的 `tfoot.bc-table-column-metrics` 观察实际列轨道，包含合并格时也无需扫描正文。
ResizeObserver 通知按帧合并，只同步列控制条；不运行一次性自然宽/换行优化器，
不回写 Yjs、不创建自动尺寸的 Undo 项，离屏卸载/销毁时释放观察。

关闭自动模式、实际拖动列边界、执行 `fitColumnWidths()` / `optimizeColumnWidths()` /
`setEqualColumnWidths()` 会在同一次操作中保存固定列宽并清除模式；撤销同时恢复模式与原属性。
拖拽取消或未移动不切换模式。增删/重排列及合并/拆分仍保留自动模式。
快照、只读预览和默认打印渲染保留此模式；HTML 交换标记见 `blockcraft-adapter.md`。

## 表格：一次性适应宽度

`TableBlockComponent.fitColumnWidths(start = 0, count = this.colLength): Promise<boolean>`
按目标列中单元格的自然内容宽度更新既有 `props.colWidths`；返回值表示是否实际写入。
`menuFitColumnWidths()` 使用当前表格菜单锚定的列范围。双击列右边界调整左侧列；
若该列属于显式多列选区，则调整该选区。普通拖动和均分列宽保持原有语义。

测量保留富文本样式、显式换行、单元格内边距和媒体当前布局宽度，忽略当前列宽造成的软换行。
单列下限为 50px，上限为文档中直接父容器的内容宽度；全屏和视图缩放不改变这一上限。
表格总宽允许超过容器并横向滚动，不按容器宽度再次等比压缩。
跨列合并格不参与独立列宽计算，跨行主格仅计算一次；没有独立单元格的列保持原宽。

该操作按模型定位全部目标行，以隔离 DOM 分批测量，分页装饰不参与测量。
只读、IME 组词、无效网格、视图不可用时不写入；测量期间文档内容变更、再次请求或组件销毁会取消旧请求。
最终一次事务写入，支持单步撤销。它不会持续观察内容或增加快照字段；字体或媒体后续改变后需再次执行。
自定义块应在正常文档流中提供可测量内容；绝对定位装饰不用于撑宽。

### 智能调整整表

`TableBlockComponent.optimizeColumnWidths(): Promise<boolean>` 使用正文父容器内容宽度减去表格边框/间距
作为整表预算，优化所有列；结构工具栏和块菜单均明确作用于整表，双击仍执行原有适应宽度。
该操作复用上述异步取消、只读/IME、一次撤销和 `colWidths` 持久化路径。

测量层为每个主单元格提供自然宽、最小内容宽以及最多 17 个宽度下的换行高度样本；
分配层 `table-smart-width.ts` 为纯计算，不访问 DOM/Yjs。优先容纳自然宽不超过 128px 的短内容，
每列至少 50px；其余空间按降低行高的收益分配。跨列合并格约束跨列总宽，跨行主格去重，
高度均摊到覆盖行用于估计。边框从 CSS 布局值计算，避免全屏缩放影响预算。

最多 64 轮分配，不进行逐像素搜索；这是有界的排版启发式，不承诺全局最优。
内容已经全部容纳时不强制铺满正文；最小内容宽之和超过预算时保留横向溢出。
不新增自动布局模式、内容分类标签或快照字段；再次编辑后不会自动重排。

## 对象动画：CSS 数据与本地播放

支持 absolute placement 能力的对象（包括仍处于流式布局的对象）可设置可选 `props.animation`。
它是单条原生 CSS `animation` 简写，关闭时通过 CRUD 写入 null 删除字段，不存空配置或播放进度。

```typescript
// 可以直接赋给 HTMLElement.style.animation；预设 keyframes 随 themes/base.scss 发布。
const animation = 'bc-fade-in 600ms ease-out 200ms 1 normal both';
doc.objectAnimation.update([block.id], animation);
doc.objectAnimation.preview([block.id]); // 编辑时由用户主动触发
doc.objectAnimation.stop();
```

预设分为进入和强调，`OBJECT_ANIMATION_EFFECTS` 的 `category` 为 `entrance | emphasis`，分类不持久化。

- 进入：`bc-fade-in`、`bc-slide-in-up/down/left/right`、`bc-zoom-in`、`bc-bounce-in`、`bc-flip-in`、`bc-rotate-in`、`bc-roll-in`、`bc-drop-in`。
- 强调：`bc-pulse`、`bc-swing`、`bc-heartbeat`、`bc-shake`、`bc-hop`、`bc-float`、`bc-wobble`、`bc-spin`。

飞入名称指移动方向。CSS 独立 translate/scale/rotate 属性与对象原有
transform 组合；不写位置、尺寸、旋转或虚拟化测量值。首次无配置的块保持原行为。

`normalizeObjectAnimation(value)` 返回面板使用的 `ObjectAnimationConfig | null`，
`storeObjectAnimation(value)` 输出 CSS 简写或 null；配置对象只用于运行时输入，不作为第二份持久数据。
支持 ms/s 时间单位、单动画的常规简写顺序、标准 easing/cubic-bezier/steps、normal/reverse/alternate/
alternate-reverse 和 none/forwards/backwards/both。时长约束 100–10000ms，延迟 0–10000ms，次数为
1–10 或 infinite；不支持任意 keyframes 名、多动画列表或 paused。无法识别的旧值显示为无动画，读取不迁移。

`doc.objectAnimation` 的公开入口：`supports(id)`、`getSelectionIds(selection?)`、`read(id)`、
`update(ids, value)`、`preview(ids, draft?)`、`stopPreview()`、`stop()`、`acquireEditingLease(ids)` 与只读 `reducedMotion`。批量设置使用一个 DocCRUD
事务，目标失效、无定位能力或任一目标只读时整次不写；支持 Undo/Redo、原生快照保存和协同。
`preview(ids, draft)` 可预览临时 CSS/配置对象，省略 draft 时读取已保存配置；预览不写模型，不产生 Undo，
不会将草稿交给阅读播放器。预览仅操作已挂载的可编辑对象，不强制全篇挂载；整篇只读时拒绝手动预览。设置面板跳过锁定目标，
保持对象格式工具栏原有的多选权限语义；独立动画侧栏持有选中目标的视图租约。

有限次数动画在一次编辑/阅读会话内首次进入可视区域时播放，虚拟卸载/重挂载不重复入场；
循环效果离开视口或卸载时停止，重新进入后播放。切换编辑/阅读重置本地播放历史。
编辑预览中的 infinite 临时按两次播放，存储值不变；开始拖动、缩放、输入或关闭面板时停止。
编辑模式选中对象、编辑其内部文字或组合成员时暂停相关对象；暂停时恢复原始几何，进度仅保存在当前视图中，取消选中后继续。
工具栏 `acquireEditingLease(ids)` 返回幂等 release，跨原生焦点转移保持暂停；关闭时释放。手动预览可覆盖编辑暂停，但不覆盖持久配置。
`stopPreview()` 结束临时预览并恢复未被选中或租约暂停的已保存动画；`stop()` 结束当前全部播放。
动画结束/取消恢复原有 inline animation 样式。系统减少动态效果、打印和不支持动画的环境保持静态。

BaseBlockComponent 仅在已有 placement 能力分支注册动画视图，detach/reattach/destroy 对称清理；
普通段落、表格单元格等不接入该路径。播放器使用共享 IntersectionObserver，不在 scroll 或动画帧中
读取布局，不向 Yjs 写入播放帧；文档销毁清理观察器、媒体查询和事件监听。


## 段落标记与下一段样式

`IEditableBlockProps.textDefaults?: IInlineNodeAttrs | null` 保存空段落的字符外观，
包括字体、字号、字距、颜色和字样；不包含链接、业务属性和修订归属。
文字仍以 `Y.Text` 为唯一数据源；该字段不覆盖已有文字，只在空段落输入时作为默认值。
通过 `DocCRUD` / `TextToolbarHelper` 更新，参与既有 Yjs 事务、撤销及快照。

`nextParagraphStyle?: 'same' | 'body' | null` 决定段尾 Enter：缺省正文／列表延续，
标题／引用转正文；段中拆分保持样式。`same` 可明确让标题继续标题。
共享快照工厂保留 `fs/pfs/lh/psb/psa/fli/textDefaults/nextParagraphStyle` 及段落底色／边框色，不丢换段排版。
虚拟滚动和表格的空段落高度估算读取默认字符字号，不遍历占位文本或查询 DOM 几何。
空段落的零长光标锚使用 `data-bc-paragraph-defaults` 投影字样，不改变行内模型长度。
纯计算 API 从 `@ccc/blockcraft/framework/block-std/typography` 导入：
`normalizeParagraphTextDefaults()`、`normalizeParagraphNextStyle()`、`resolveNextParagraphStyle()`。

通用数据描述和快照位于 `@ccc/blockcraft/framework/model`，类型为
`BlockDescriptor<P, M, F>` / `BlockSnapshot<P, M, F>`，默认不依赖组件注册表。
创建编辑器 Block 时仍使用原 `BaseBlockDesc`、`IBlockSnapshot` 与 Schema API；
`declare global { namespace BlockCraft { interface IBlockComponents { ... } } }`
继续限定编辑器快照的 flavour 和后代节点。新增通用快照类型不替代组件注册或 Schema 校验。

## 文本对象内容自适应（0.11.15）

`TextBoxBlockSchema` 和 `WordArtBlockSchema` 支持 `textAutoFit: 'resize-shape'`。
缺省/`none` 保持固定尺寸。横排按内容增减高度，竖排文本框按内容增减宽度；字号与另一轴尺寸保持。
固定工具栏在点击放置时显式传入 `resize-shape`，拖拽绘制时传入 `none`；Schema/API 的缺省值不变。
旋转 90°/270° 的文字方向，以及弧形、圆形、波浪等路径艺术字暂不启用自适应。
对象整体 rotation 不影响测量轴。内容轴统一限制为 8–20000px，与形状、文本框和艺术字的框体尺寸范围一致。

- `width/height` 是用户设定的尺寸；新增可选数值 `textFit` 是最后一次测量出的内容轴尺寸。
  缓存通过普通 Yjs 同步，使用不计入 Undo 的事务。切换回固定尺寸恢复原设定，撤销/重做文字后重新测量。
- 读取有效尺寸使用 `normalizeTextBoxProps()` / `normalizeWordArtProps()` 或 `doc.objectFormat.resolve()`。
  Schema 快照归一化保留原尺寸与有效缓存；组合边界、虚拟高度估算和只读快照使用有效尺寸。
- 改内容、字号、边距、字体加载完成和容器宽度变化都会合并到动画帧测量。固定尺寸对象不注册内容/尺寸观察器。尺寸缓存自身变化不触发重复测量，避免跨端字体差异造成回写循环。
  DOM 测量不在 Angular 渲染 getter 内执行；使用未变换的布局像素，计入形状百分比留白、像素边距与字形溢出。
- 拖动自适应轴的尺寸手柄，或在尺寸面板明确修改该轴，切回固定尺寸；拖动另一轴继续重排；锁定比例时，明确调整任一轴都会退出自适应。
  拖拽期间暂停测量，预览不回写模型。组合缩放清掉旧测量缓存，随后按新宽度重新测量。
- 只读组件不写模型，预览/打印采用已保存的测量值；缺缓存时采用用户设定尺寸，首次挂载可编辑对象时测量。
  自动撑高不会自动移动其他绝对定位对象。

```typescript
TextBoxBlockSchema.createSnapshot('随内容增减高度', {
  width: 320, height: 120, textAutoFit: 'resize-shape',
});
// textFit 由编辑器维护；宿主修改内容时无需自行测量或同步它。
```

艺术字表面内部标记 `data-bc-content-auto-fit` 使文字层容纳测量后的字形边界；静态快照使用同一投影。


## 表格初始内容（未发布）

`TableBlockSchema.createSnapshot(rows, columns, values?)` 新增可选的 `string[][]` 参数。
有 values 时要求 1–100 行、1–50 列，与声明尺寸完全一致；单元格最多 4000 字符，总计 120000 字符。
内容按纯文本生成原生段落，不解析 HTML。省略 values 保持原有空表行为。
Agent 查询 `blockcraft.block.table` 后可使用 `[rows, columns, values]` 一次生成完整表格，进入宿主的统一修订事务。

## 内置 SVG 贴纸（未发布）

`StickerBlockSchema` 注册 flavour `sticker`；`STICKER_PRESETS` 提供不可变的内置预设。每个预设由 `id/version` 固定几何、色槽默认值和 SVG 生成函数。实例使用 `presetId`、`presetVersion`、固定 `width/height`、可选 `colors`、`position`、`rotation`。`StickerBlockSchema.createSnapshot(id, colors?, version?)` 可指定预设版本，省略版本用 1。`normalizeStickerColors` 只接受已定义的槽位和六位十六进制色，默认值不存；`setStickerColor` 返回新的稀疏覆盖值。`renderStickerDataUrl` 以受控预设生成并缓存 `<img>` 的 SVG data URL，不把 SVG 字符串、绘制节点或预览图写入快照。缺失版本显示不可用提示，不默默采用其他版本。贴纸采用固定宽高，初始值取预设；正文宽度或聚焦变化不改变模型尺寸。缩放提交写入 `width/height`，宽高及 `rotation` 最多保留两位小数；拖拽预览保留计算精度，位置继续复用两位小数坐标编码。HTML/Markdown、行内转换及尺寸初始化遵循同一精度，组合内编辑复用固定对象几何。贴纸不支持 `wr/ar`，缺少有效固定宽高时使用预设尺寸。新贴纸不订阅正文宽度变化。

新预设须提供新的版本并保留既有版本，才能保证旧文档重开后外观稳定。当前能力仅承载内置预设；用户上传的任意 SVG 不进入该目录，也不直接插入 DOM。文字、日期等动态内容仍作为原生块与贴纸组合。playground `/template` 的「可编辑贴纸 · 演示」可插入、改色和查看实例数据；贴纸复用对象尺寸、相对/绝对定位、组合及旋转链路。
流式贴纸块的外框按图形宽度收缩，图标使用 `bc_tiezhi`；固定宽高不随正文伸缩，空间不足时仅由容器的 CSS 限宽约束显示，不回写模型尺寸。
`StickerToolbarPlugin` 同时拥有块态布局菜单和贴纸的行内交互控制器；块态与行内态菜单均直接提供 **左环绕**（`wrap-left`）/ **右环绕**（`wrap-right`），复用一次事务的块转行内转换。贴纸工具栏只显示布局图标与提示，不显示类型文案。

## 子栏抓手与单栏退化

分栏子栏在编辑态悬停时显示底部 mini 抓手，使用既有内部拖拽控制器移动整栏。
仅允许在当前分栏组内换位，栏宽跟随子栏；组外正文和其他分栏组不响应落点。
拖动使用与表格相近的半透明整栏预览和插入线。`columns.removeColumn()` 可删除任意有效子栏索引。
本地 CRUD 减栏后只剩一栏时，在外层事务尾部自动展开。不要在 `onChildrenChange`
或定时器里补做删除；时序与历史规则见 `blockcraft-data.md` 的 Undo/Redo 小节。
分栏的加号使用就地入口，不再自动弹出结构菜单；取消分栏使用顶部固定入口。末尾加号的整个命中区域
必须收在分栏右边界内，不能增加填写区 `scrollWidth`；入口、只读及 8 栏上限见
`blockcraft-toolbar.md` 的 Existing Reusable Components。

## 段落边缘装饰与内容区域边框（未发布）

段落的 `props.decoration` 是显示属性，文字仍由原生 InlineRuntime / Y.Text 编辑。此能力仅绘制段前、段后、两侧、上方、下方的边缘线，不包含笔记横格或文本下划线。

```typescript
const title = ParagraphBlockSchema.createSnapshot('感悟', {
  decoration: {position: 'after', color: '#D4C2A7', width: 1, gap: 12},
});
const region = RenderUnitBlockSchema.createSnapshot({}, {
  border: '1px solid #9A7654', borderLeft: 'none',
});
```

`ParagraphDecoration` 配置：`position` 必填；`style` 为 solid/dashed/dotted/double；`color` 默认 currentColor；`width` 为 0.5–12 px，`opacity` 为 0–1，`gap` 为 0–120 px。左右线的 `before` / `after` 分别支持 auto、像素字符串和百分比字符串；`align` 为 first/center/last。上下线 `span` 为 text/paragraph。`overflow: hide` 在段落可用宽度不超过 240 px 时隐藏线条，默认 shrink 优先收短线条。设置为 null 关闭装饰。

段落 DOM 现在稳定使用 `p.paragraph-block > span.bc-paragraph-text.edit-container`；不要假设文本直接挂在段落宿主上。装饰是宿主伪元素，不参与选区、复制或富文本长度。预览使用同一装饰投影；HTML adapter 用 `data-bc-decoration` 保存配置。

`render-unit.props.border` 用单个 CSS 边框简写字符串设置四边；`borderTop`、`borderRight`、`borderBottom`、`borderLeft` 仅在对应边与统一值不同的情况下保存。支持 none 或 `0..24px solid|dashed|dotted|double 色值`。四边重新一致时清除单边属性，只保留 `border`。旧 `borders` 稀疏对象仍可读取：未配置的边视为 none，Schema/HTML 导入会转换为新属性；新快照不再写 `borders`。新边框属性优先于旧 `borderColor` 统一轮廓；清除全部边框属性恢复旧外观。HTML adapter 分别使用 `data-bc-border` 和四个 `data-bc-border-*` 属性。该能力属于所有 render-unit，不要求模板填写区 meta 标记。

分割线仅呈现纯线条、胶带或花边。旧 text/align/color/fontSize/fontWeight/fontStyle/letterSpacing 字段忽略，HTML 导出也不再携带这些字段，不进行旧数据转换。要制作带文字的分隔标题，使用可编辑段落及 decoration。

## Block Types

| nodeType   | Base Class               | Has Inline Text? | Has Children? | Template Pattern                                |
| ---------- | ------------------------ | ---------------- | ------------- | ----------------------------------------------- |
| `void`     | `BaseBlockComponent`     | No               | No            | Custom template with `contenteditable="false"`  |
| `editable` | `EditableBlockComponent` | Yes (Y.Text)     | No            | Empty template, host has `edit-container` class |
| `block`    | `BaseBlockComponent`     | No               | Yes           | Template with `children-render-container` div   |

## 仅限 root 直属子级的块

`IBlockSchemaOptions.metadata.rootOnly?: boolean` 由子块声明父级限制，省略时保持原行为。
`PageDividerBlockSchema` 设置 `rootOnly: true`，分页符只允许作为 `root` 的直属子级。
表格和填写区块（内容区域）不启用此限制，继续按父容器 Schema 和实例约束决定能否插入。
该限制优先于父容器的通配白名单和实例 `meta.incl`；root 自身的排除规则仍然生效。
插入菜单、转换、移动与 CRUD 使用同一 Schema 校验；插入的嵌套快照也会检查此限制。
固定工具栏和模板物料面板在嵌套块上不得向上寻找 root 插入分页符。旧文档加载不自动迁移或删除已有节点。

## Choosing Between Editable Text and Native Inputs

- Use `EditableBlockComponent` when the text is part of the document body and must participate in Yjs sync, undo/redo, IME, inline formatting, and cursor navigation.
- Use a native `input` / `textarea` only for **block-local property editing** inside `void` or `block` nodes.
- Native form controls now bypass the editor's input/hotkey/selection pipeline automatically.
- For non-form custom widgets that should behave the same way, add `data-bc-native-input` to the widget root.
- When a native field changes, commit through `updateProps()`, `setInitProps()`, or `DocChain` rather than trying to wire it into `InputTransformer`.

## File Structure

Each block needs at least 2 files in its own directory under `blocks/`. Add the
optional `agent/` directory only when a document Agent should understand this
flavour's business meaning or receive explicit create/write permissions:

```
blocks/
└── my-block/
    ├── index.ts          # Model interface + Schema + global type declarations
    ├── my.block.ts       # Angular component
    └── agent/            # Optional, declarative Agent contract
        └── index.ts
```

### Agent contract (optional, explicit opt-in)

内置网页块 `embed` 已声明 `EMBED_BLOCK_AGENT_CAPABILITY`，并进入默认内置能力目录；
只有宿主注册了 `EmbedBlockSchema` 时才可发现和创建。参数为 `[HTTP/HTTPS URL]`，
适合已上传 HTML 文件的网页嵌入；HTML 源码、`data:`、`blob:` 和 `javascript:`
不是可用创建参数。资源生成/上传由 Host 工具负责，不能在 Block Schema 中调用业务接口。

Schema registration alone never authorizes AI creation or writes. If an
external Block should participate in `blockcraft-agent`, keep its declarative
contract beside the Block and export it from the Block package:

```typescript
// blocks/my-block/agent/index.ts
import {defineBlockAgentCapability} from '@ccc/blockcraft'

export const MY_BLOCK_AGENT_CAPABILITY = defineBlockAgentCapability({
  id: 'acme.block.my-block',
  kind: 'block',
  flavour: 'my-block',
  schemaVersion: 1, // must match MyBlockSchema.metadata.version
  title: 'My Block',
  description: 'Displays one host-owned resource by URL.',
  domains: ['document', 'acme'],
  semanticRoles: ['resource-card'],
  createParameters: {
    type: 'array',
    minItems: 1,
    maxItems: 1,
    prefixItems: [{type: 'string', minLength: 1}],
    items: false,
  },
  writableProps: {
    type: 'object',
    properties: {caption: {type: ['string', 'null']}},
    additionalProperties: false,
  },
  examples: [{flavour: 'my-block', params: ['https://example.com/item']}],
})
```

```typescript
// blocks/my-block/index.ts
export * from './agent'
```

The host must then register that exported capability in a
`DocumentAgentHostExtension`; see `blockcraft-app.md`. The fields are separate
grants:

- omit `createParameters` to make the Block non-creatable by the Agent;
- omit `writableProps` to prohibit Agent property updates;
- list structured values such as `position`, `fill`, or an application-owned
  configuration record in `atomicProps` when they must be replaced as one Yjs
  value;
- keep `flavour`, the existing Schema `nodeType`, create parameters and
  `schemaVersion` aligned with the actual Schema. Do not invent another Block
  discriminator for the Agent;
- do not provide or register an `agent/` contract when the Block needs no
  AI-specific understanding. It remains visible as generic document data, but
  the Agent must not guess how to create it or which props are writable.

---

## Template: Void Block

**`blocks/my-block/index.ts`**

```typescript
import { generateId, NoEditableBlockNative } from "../../framework";
import { BlockNodeType, IBlockSchemaOptions } from "../../framework";
import { MyBlockComponent } from "./my.block";

// 1. Define the model interface
export interface MyBlockModel extends NoEditableBlockNative {
  flavour: "my-block";
  nodeType: BlockNodeType.void;
  props: {
    src?: string;
    caption?: string;
  };
}

// 2. Define the schema
export const MyBlockSchema: IBlockSchemaOptions<MyBlockModel> = {
  flavour: "my-block",
  nodeType: BlockNodeType.void,
  component: MyBlockComponent,
  createSnapshot: (src?: string) => ({
    id: generateId(),
    flavour: "my-block",
    nodeType: BlockNodeType.void,
    props: { src },
    meta: {},
    children: [],
  }),
  metadata: {
    version: 1,
    label: "My Block",
    description: "Short plain-language introduction shown in insertion menus",
    icon: "bc_icon bc_my-block",
    // virtualization: {
    //   viewRetention: 'keep-alive', // preserve DOM-owned state after first mount
    // },
    // svgIcon: "bc_my-block-color",  // optional colored icon
  },
};

// 3. Declare global types
declare global {
  namespace BlockCraft {
    interface IBlockComponents {
      "my-block": MyBlockComponent;
    }
    interface IBlockCreateParameters {
      "my-block": [string?]; // matches createSnapshot params
    }
  }
}
```

**`blocks/my-block/my.block.ts`**

```typescript
import { ChangeDetectionStrategy, Component } from "@angular/core";
import { BaseBlockComponent } from "../../framework";
import { MyBlockModel } from "./index";

@Component({
  selector: "div.my-block",
  template: `
    <div class="my-block-content" contenteditable="false">
      @if (props.src) {
        <img [src]="props.src" [alt]="props.caption || ''" />
      } @else {
        <div class="placeholder">Click to add content</div>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MyBlockComponent extends BaseBlockComponent<MyBlockModel> {
  onClickPlaceholder() {
    if (this.isReadonly) return;
    // Handle interaction...
    this.updateProps({ src: "new-value" });
  }
}
```

### Void / Block Node With Native Input

```typescript
@Component({
  selector: "div.embed-config-block",
  template: `
    <div class="embed-config" contenteditable="false">
      <input
        type="text"
        [value]="props.url || ''"
        placeholder="Paste URL"
        (input)="onUrlInput($event)"
      />
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EmbedConfigBlockComponent extends BaseBlockComponent<any> {
  onUrlInput(event: Event) {
    const value = (event.target as HTMLInputElement).value;
    this.updateProps({ url: value });
  }
}
```

Use `data-bc-native-input` when the editable surface is not literally an `input` / `textarea` / `select`:

```html
<div class="custom-editor-shell" contenteditable="false" data-bc-native-input>
  <!-- third-party widget mounts here -->
</div>
```

---

## Template: Editable Block

**`blocks/my-editable/index.ts`**

```typescript
import { EditableBlockNative, BlockNodeType } from "../../framework";
import {
  IBlockSchemaOptions,
  editableBlockCreateSnapShotFn,
  EditableBlockCreateSnapshotParams,
} from "../../framework/block-std/schema/block-schema";
import { MyEditableBlockComponent } from "./my-editable.block";

export interface MyEditableBlockModel extends EditableBlockNative {
  flavour: "my-editable";
  nodeType: BlockNodeType.editable;
  // Add custom props if needed:
  // props: EditableBlockNative['props'] & { level?: number };
}

export const MyEditableBlockSchema: IBlockSchemaOptions<MyEditableBlockModel> =
  {
    flavour: "my-editable",
    nodeType: BlockNodeType.editable,
    component: MyEditableBlockComponent,
    createSnapshot:
      editableBlockCreateSnapShotFn<MyEditableBlockModel>("my-editable"),
    metadata: {
      version: 1,
      label: "My Editable Block",
      description: "Short plain-language introduction shown in insertion menus",
      icon: "bc_icon bc_my-editable",
    },
  };

declare global {
  namespace BlockCraft {
    interface IBlockComponents {
      "my-editable": MyEditableBlockComponent;
    }
    interface IBlockCreateParameters {
      "my-editable": EditableBlockCreateSnapshotParams;
    }
  }
}
```

**`blocks/my-editable/my-editable.block.ts`**

```typescript
import { ChangeDetectionStrategy, Component } from "@angular/core";
import { EditableBlockComponent } from "../../framework";
import { MyEditableBlockModel } from "./index";

@Component({
  selector: "div.my-editable-block",
  template: ``, // Empty! InlineRuntime renders into host element
  standalone: true,
  host: {
    "[class.edit-container]": "true", // REQUIRED for InlineRuntime
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MyEditableBlockComponent extends EditableBlockComponent<MyEditableBlockModel> {
  // Access inline content:
  //   this.yText          — Y.Text
  //   this.textDeltas()   — DeltaInsert[]
  //   this.insertText(index, text, attributes?)
  //   this.deleteText(index, length)
  //   this.formatText(index, length, attributes)
  //   this.setInlineRange(index, length?)
  //   this.plainTextOnly  — runtime view flag for disabling rich formatting
}
```

When an editable flavour is intrinsically plain text, also declare
`metadata.plainTextOnly: true` in its schema. The component flag controls its
mounted view; schema metadata lets model-first selection/toolbar commands make
the same decision while the component is virtualized. Built-in `code` and
`mermaid-textarea` declare both.

---

## Template: Container Block

**`blocks/my-container/index.ts`**

```typescript
import { generateId, NoEditableBlockNative } from "../../framework";
import { BlockNodeType, IBlockSchemaOptions } from "../../framework";
import { ParagraphBlockSchema } from "../paragraph-block";
import { MyContainerComponent } from "./my-container.block";

export interface MyContainerModel extends NoEditableBlockNative {
  flavour: "my-container";
  nodeType: BlockNodeType.block;
  props: {
    backgroundColor?: string;
    icon?: string;
  };
}

export const MyContainerSchema: IBlockSchemaOptions<MyContainerModel> = {
  flavour: "my-container",
  nodeType: BlockNodeType.block,
  component: MyContainerComponent,
  createSnapshot: () => ({
    id: generateId(),
    flavour: "my-container",
    nodeType: BlockNodeType.block,
    props: {
      backgroundColor: "#f5f5f5",
      icon: "📌",
    },
    meta: {},
    children: [ParagraphBlockSchema.createSnapshot()], // Pre-seed with a paragraph
  }),
  metadata: {
    version: 1,
    label: "My Container",
    description: "Short plain-language introduction shown in insertion menus",
    icon: "bc_icon bc_my-container",
    renderUnit: true, // Standalone render unit
    includeChildren: ["paragraph", "divider", "bullet", "ordered", "todo"],
    // excludeChildren: ['table'],  // Takes priority over includeChildren
  },
};

declare global {
  namespace BlockCraft {
    interface IBlockComponents {
      "my-container": MyContainerComponent;
    }
    interface IBlockCreateParameters {
      "my-container": [];
    }
  }
}
```

**`blocks/my-container/my-container.block.ts`**

```typescript
import { ChangeDetectionStrategy, Component } from "@angular/core";
import { BaseBlockComponent } from "../../framework";
import { MyContainerModel } from "./index";

@Component({
  selector: "div.my-container-block",
  template: `
    <span class="container-icon" contenteditable="false">{{ props.icon }}</span>
    <div class="container-content children-render-container">
      <!-- Framework renders children here automatically -->
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    "[style.background-color]": "props.backgroundColor",
  },
})
export class MyContainerComponent extends BaseBlockComponent<MyContainerModel> {
  // Optional callback hook: called whenever the Y.Array<string> children list mutates.
  // Receives the YEvent delta describing what was added/removed.
  override onChildrenChange = (
    delta: Y.YEvent<Y.Array<string>>["changes"]["delta"],
  ) => {
    // Called when children array changes
  };
}
```

---

## Registration Steps

### 1. Export from `blocks/index.ts`

```typescript
export { MyBlockSchema, MyBlockComponent } from "./my-block";
```

### 2. Add schema to SchemaManager

```typescript
// Where schemas are constructed (usually in editor.ts)
const schemas = new SchemaManager([
  ParagraphBlockSchema,
  MyBlockSchema, // Add here
  // ...
]);
```

### 3. Add styles (optional)

Create `themes/blocks/_my-block.scss` and import in the theme entry.

---

## Insertion Menu Introduction (Schema field)

Use `metadata.description` for a short, plain-language introduction to the
block. Insertion surfaces such as `BlockTransformerPlugin` read this field
without modifying it:

```typescript
metadata: {
  version: 1,
  label: '高亮块',
  description: '突出展示重要信息',
}
```

Do not place keyboard shortcuts, Markdown syntax, slash aliases, or line breaks
in `description`. Those are interaction hints owned by the plugin configuration
and are rendered separately from the introduction. All bundled Block Schemas,
including internal leaf/container Schemas, provide a description so other
host-owned insertion surfaces can reuse the same catalogue without inventing
copy. A host can override only the slash-menu introduction through the matching
`IBlockTransformConfig.description`; the Schema metadata remains unchanged.

---

## BaseBlockComponent Key API

```typescript
// ── Identity ──
this.id                 // string
this.flavour            // 'paragraph' | 'image' | ...
this.nodeType           // BlockNodeType.editable | void | block | root
this.doc                // BlockCraftDoc

// ── Data (proxied through Yjs; treat as readonly from extensions) ──
this.props              // Typed current props
this.meta               // Current metadata
this.yBlock             // Raw Y.Map<...>
this._native            // Underlying NativeBlockModel (protected)

// ── Mutations ──
this.updateProps({ key: value })       // Creates undo history; respects readonly
this.setInitProps({ key: value })      // No undo history; still respects readonly
this.updateMeta({ key: value })        // Yjs meta mutation; null deletes a key

// ── Effective readonly ──
this.isReadonly                         // self, ancestor, or document lock
this.isExplicitReadonly                 // only this block's meta.lock
this.readonlySource                     // document | self | ancestor | null

// ── Tree navigation ──
this.parentId                          // string | null
this.parentBlock                       // BaseBlockComponent | null
this.childrenIds                       // string[] (throws on editable blocks)
this.childrenLength                    // number
this.getChildrenBlocks()               // BaseBlockComponent[]
this.getChildrenByIndex(index)         // BaseBlockComponent
this.getChildrenIdByIndex(index)       // string
this.firstChildren                     // BaseBlockComponent | null
this.lastChildren                      // BaseBlockComponent | null
this.getPath()                         // string[] — block id path from root
this.getIndexOfParent()                // number — index within parent's childrenIds

// ── Serialization ──
this.toSnapshot(deep?)                 // IBlockSnapshot
this.textContent()                     // Plain text (recursive)

// ── Event binding (scoped to this block) ──
this.bindEvent('click', handler, { flavour?, global? })

// ── Lifecycle ──
this.onViewInit$                       // Subject<boolean> — fires after ngAfterViewInit
this.onDetach$                         // Subject<void> — fires when a mounted view becomes retained
this.onReattach$                       // Subject<void> — fires after a retained view is remounted
this.onDestroy$                        // Subject<boolean> — fires only in permanent ngOnDestroy
this.viewState                         // 'mounted' | 'retained' | 'destroyed'
this.isAttached                        // true only while viewState === 'mounted'
this.onPropsChange                     // EventEmitter<Map> — props mutation events
this.onChildrenChange?                 // Optional callback assigned by subclasses

// ── DOM & Angular handles ──
this.hostElement                       // HTMLElement (root of the component)
this.changeDetectorRef                 // ChangeDetectorRef (use markForCheck())
this.destroyRef                        // DestroyRef (for takeUntilDestroyed)

// ── Detach / reattach (used by virtual rendering) ──
this.detach()                          // Idempotently enter retained state; does not destroy the component
this.reattach()                        // Idempotently re-init from current Yjs state and remount
```

### Common Block Appearance Props

`IBlockProps` declares two optional surface props, but the common live/viewer
projection applies them only to editable blocks:

```typescript
block.updateProps({
  backColor: "#FBF3DB",
  borderColor: "#DFAB01",
});

// `null` deletes the persisted override.
block.updateProps({ backColor: null, borderColor: null });
```

`BaseBlockComponent` binds the opaque values to
`--bc-block-background-color` / `--bc-block-border-color` and toggles the
public `data-bc-block-background` / `data-bc-block-border` host attributes.
The base theme owns the actual fill and 1px outline, and gives every editable
block host a 4px radius. Do not duplicate inline
`background-color` or outline projection in a custom block component. The fill
uses `--bc-solid-block-background-opacity`; `transparent`, empty and missing
values render as no override. Block-specific focused/selected highlights keep
their existing priority over the persisted outline. The built-in Blockquote
consumes `borderColor` as the color of its
1px left accent bar instead of drawing the common rectangular outline.
Non-editable blocks ignore both props in the common projection; a block such as
Callout may still own and document a legacy block-specific appearance contract.
The bundled `render-unit` is another deliberate block-specific surface: it
persists optional `backColor` / `borderColor`, projects them through
`--bc-render-unit-background-color` / `--bc-render-unit-border-color`, and
draws a geometry-neutral 1px inner outline. `CalloutToolbarPlugin` exposes
background and border controls for this region. Optional `backOpacity` stores
the solid background's 0–1 opacity, projected through
`--bc-render-unit-background-opacity`; omission retains the theme default
(`--bc-solid-block-background-opacity`, falling back to 82%). It does not
change the independent `bgo` picture opacity. Its second rail button edits
existing `p` inner padding and optional `textFamily`, `textFont`, `textSpacing`
and solid `textFill` text defaults. Text defaults inherit into children, while
explicit child block and inline formats remain authoritative. The live editor,
Snapshot Viewer and HTML adapter project/round-trip the same fields.

### Opt-in Block Surface Props

Do not infer padding or background-image semantics from `IBlockProps` or
`nodeType`. Container-like Blocks explicitly opt into the exported
`BlockSurfaceProps` interface. The bundled `render-unit` is the first consumer:

```typescript
interface BlockSurfaceProps extends IBlockProps {
  // CSS arity in layout px: all | vertical/horizontal | top/horizontal/bottom
  // | top/right/bottom/left
  p?:
    | number
    | [number]
    | [number, number]
    | [number, number, number]
    | [number, number, number, number]
    | null;
  bgi?: string | null; // url("paper.png") 50% 50% / cover no-repeat
  bgo?: number | null; // background layer opacity, 0..1
}
```

背景图片以一个 CSS shorthand 原子值保存：`bgi: 'url("paper.png") 50% 50% / cover no-repeat'`。
`stretch` 编码为 `/ 100% 100%`。不再保存 `bgs/bgx/bgy`；`bgo` 是独立透明度，
默认 1 时省略，缺少有效图片时也省略。旧裸 URL 和旧分散参数不兼容。
`normalizeBlockSurfaceProps()` 负责创建/导入时的校验与裁剪，`resolveBlockSurface()`
解码给渲染器；图片位置和透明度保留最多两位小数。`p` 仍是有界的运行时数值 shorthand，
与文字框边距模型一致，不把尺寸约束改成任意 CSS。`null` 表示通过 CRUD 删除属性。

The surface image is presentation-only, sits behind children and must be an
actual non-interactive `<img>` rather than raw `background: url(...)`. That
keeps URL handling typed and lets the pagination print-resource barrier wait
for image decoding. `stretch` maps to CSS `object-fit: fill`.

`BlockSurfaceProps` is reusable but opt-in: ordinary editable blocks, tables,
Shape geometry and root page margins do not consume it automatically. The
bundled `render-unit` supplies an arbitrary-child content region; the separate
`text-box` Block combines the same surface contract with fixed geometry,
placement and object transforms.

`detach()` and `reattach()` describe a reversible view lifecycle. Permanent
subscriptions and document-owned resources should still use `onDestroy$` or
`DestroyRef`. View-only resources that must stop while virtualized should use
`onDetach$`, and recreate themselves from current Yjs state on `onReattach$`.
Custom block subclasses can override the protected `beforeDetach()` and
`afterReattach()` hooks for the same purpose. `beforeDetach()` also runs once
when a still-mounted component is permanently destroyed, so view resources use
one cleanup path regardless of whether deletion happens onscreen or offscreen.
Both operations are idempotent; `reattach()` after permanent destruction is
ignored. A retained root subtree is an LRU cache entry, not a durable component
handle: root virtualization may evict it according to `retainedViewLimit` and
then emit permanent `ngOnDestroy` / `onDestroy$`. Store stable block IDs for
work that outlives the current event or reconciliation frame, and reacquire the
component when a mounted view is required.

### Stateful View Retention

Blocks whose state is owned by browser DOM rather than Yjs can opt out of
root-view eviction after their first materialization:

```typescript
metadata: {
  version: 1,
  label: 'Custom player',
  virtualization: {
    viewRetention: 'keep-alive',
  },
}
```

Custom schema assemblies that use the standard absolute path must register
`PlacementLayoutBlockSchema` once alongside their positionable blocks. The
bundled editor already includes it.

`metadata.virtualization.viewRetention` accepts `'virtual'` (the default) or
`'keep-alive'`. A
keep-alive block pins its containing direct-root render unit for the remaining
component lifetime, including when the block is nested. It does not force an
initial full-document mount: the lease begins only after that block first enters
the virtual window. Deletion or document disposal releases it automatically.

Use this only for state that would be lost by DOM removal, such as iframe
browsing contexts or active media playback. Ordinary blocks should remain
virtual. Built-in `audio`, `video`, `embed`, `figma-embed`, and `juejin-embed`
schemas opt in. A host can override any schema policy through
`DocConfig.virtualization.resolveViewRetention`; see `blockcraft-app.md`.

### Model-Only Virtual Height Estimation

Custom Schemas can own their offscreen height rule instead of relying on one
fixed `DocConfig.virtualization.estimatedHeights[flavour]` value:

```typescript
metadata: {
  version: 1,
  label: 'Task list',
  virtualization: {
    estimateHeight: ({props, layoutMode}) =>
      layoutMode === 'paginated' ? 0 : props.height ?? 600,
  },
}
```

`estimateHeight(context)` receives only model/layout facts: `blockId`,
`flavour`, `nodeType`, readonly `props`, direct `childIds`, `layoutMode`
(`'flow' | 'paginated'`), `fallbackHeight`, cached `rootContentWidth`, and a
cycle-safe `estimateChildHeight(childId)` helper. Return a finite non-negative
CSS-pixel height; zero is valid. Invalid results and thrown errors fall through
to framework object-sizing/built-in/flavour fallback rules. A successful value
is marked model-driven, so offscreen props/content/structure changes can update
continuous virtualization and sparse pagination before the view mounts.

The estimator can run many times during model reconciliation. Keep it
deterministic, synchronous and DOM/network free. If remote or asynchronous
business data changes the visual height, persist a compact layout fact such as
`height`, `rowCount`, collapsed state or aspect ratio in block props. Do not
query a service or cache owned only by the Angular component. Use
`estimateChildHeight()` only for children that contribute to vertical extent;
large custom containers should avoid an unconditional deep traversal.

The built-in `page-divider` demonstrates layout-specific geometry: it reserves
a compact marker height in flow layout and returns zero in paginated layout,
where the same model node acts as a manual break.

`viewRetention` and `estimateHeight` intentionally share the same
`metadata.virtualization` capability object: the former owns the materialized
view lifecycle, while the latter owns model-only geometry before or between
materializations. Document-wide windowing, LRU limits and host overrides remain
under `DocConfig.virtualization`.

### Idle Speculative Mount Safety

A direct-root text Schema can explicitly declare that its view is safe to
construct during idle prefetch:

```typescript
metadata: {
  version: 1,
  label: 'Plain note',
  virtualization: {
    speculativeMount: 'safe',
  },
}
```

`speculativeMount?: 'safe'` is a safety capability, not a request to mount the
Block. It is considered only when the host also sets
`DocConfig.virtualization.idlePrefetch: true`; the document option defaults to
`false`. The first release accepts safe text Blocks only when they are direct
root render units. It warms eligible roots within one projected viewport of the
current window before sweeping farther roots during later idle slices.
The audited built-ins are `paragraph`, `ordered`, `bullet`, `todo`,
`blockquote`, and `caption`.

Declaring `'safe'` promises that speculative construction is deterministic and
idempotent. Component initialization must not start network/upload work or media
decoding/playback, write Yjs/model state, emit notifications, change focus, or
register a global listener or other side effect that normal detach/destroy cannot
fully release. The speculative mount may be cancelled immediately, so
construction must be repeatable and reversible. Do not declare it for
tables, media/iframe/resource Blocks, asynchronous widgets, `keep-alive` views,
or container render units in this release. Those Blocks continue to use
model-only `estimateHeight()` until ordinary mounting supplies authoritative DOM
geometry.

Use `estimateHeight()` whenever model facts can provide a useful answer; reserve
`speculativeMount: 'safe'` for text layout whose final browser wrapping is worth
warming. The runtime keeps continuous-flow and sparse-pagination measurements
separate, and normal pagination already mounts the complete document through its
full-document lease.

### Object Layout and Placement

Positioning is an opt-in Schema capability. Extend the common block props and
declare the supported modes:

```typescript
import type {IBlockProps} from '@ccc/blockcraft'

interface MyVisualBlockProps extends IBlockProps {
  // block-specific props...
}

metadata: {
  version: 1,
  label: 'My visual block',
  placement: {modes: ['relative', 'absolute']},
}
```

本体拖拽通过可选的 `metadata.objectDrag` 声明职责：省略或 `'placement'` 保留默认
浮动拾取/移动；`'body'` 接入标记表面和手柄的移动；`'handles'` 仅接入标记手柄；
`'flow-handles'` 仅从标记抓手进行正文流排序，无需 `placement` 能力，绝对定位平面内不响应；
`'custom'` 交给宿主专属交互。`'body'` / `'handles'` 均支持按当前位置进行正文排序或浮动移动。
它独立于 `placement`，不授予任何定位权限，也不写入快照。自定义对象可按需要声明，
需要在视图中标记 `data-bc-object-drag-surface` / `data-bc-object-drag-handle`，
无需修改 `ObjectDragPlugin` 的类型判断。完整交互与忽略标记见
`blockcraft-plugins-block.md` 的 ObjectDragPlugin。
正文内容媒体块可通过可选的 `metadata.flowMediaInteraction: true`（内置为 `image`、`video`、`embed`、`figma-embed`、`juejin-embed`）声明其非浮动/非组合流式实例的缩放与拖拽归属 `native.flowMediaControls`（流式视图在 `<shape-resizer>` 投影 `data-bc-flow-media-control`），专注模式下仍可调整大小与拖拽排序；绝对定位浮动或组合内实例仍由 `layoutControls` / `moveExistingBlocks` 约束。公共判定 helper 为 `isFlowMediaBlock(doc, block)`。

The Schema metadata declares capability only. Layout mode is structural: a
direct root child is relative flow, and a direct child of `placement-layout` or
`object-group` is absolute. An absolute child persists one atomic
`position: "x y"` string in its parent plane's layout pixels.
`storeBlockPosition({x, y})` quantizes coordinates to at most two decimals,
removes trailing zeros and negative zero; `resolveBlockPosition(value)` returns
runtime numeric coordinates and `parseBlockPosition(value)` returns null for
malformed/retired values. Drag previews retain full precision; commit, resize,
alignment, grouping, duplicate and HTML paths share the codec. Its optional
`placementLayer: 'under'` is stored
separately; omission means `over`. A relative child persists neither field.
There is no persisted `mode` or `unit`. The base block host applies
`position/left/top` only to structurally absolute, Schema-capable children.
流式对象（包括普通容器内的文本框、组合块等）切换 `under` / `over` 时，
管理器将对象从原父容器移入根层唯一的 `placement-layout`，坐标转换为根层坐标。
对象不再随原容器移动；组合内部成员保持原局部坐标与布局限制。
切回 `top-bottom` 使用根层视觉锚点，不恢复旧容器归属；Undo 恢复原父级及布局。
The manager keeps one hidden `placement-layout` at the end of `root.children`:

```text
root
├─ paragraph
├─ image                 # relative / top-bottom
├─ object-group          # relative / top-bottom, fixed width/height
└─ placement-layout      # infrastructure, zero height
   ├─ image              # absolute, root-local position
   └─ object-group       # absolute under/over, fixed width/height
      ├─ image           # absolute, group-local position and wr basis
      └─ shape           # absolute, group-local position
```

绝对定位层仍然保持零高度，不参与正文断行。`BlockPlacementManager.surface`
是内部视图协调器：用模型尺寸、旋转后的包围盒和绝对对象可见范围索引计算文档
下沿；流式根容器取正文自然高度与对象下沿加 padding 的较大值，移动或删除后可收缩。

对象保持 scrollContainer 内自由拖动，不限制到正文内容区，也不吸附纸张边缘或页缝。
Host 的 `left/top` 始终使用原始 `position`；切换视图不改变坐标。根级组合按外框估算范围，
成员保持组内坐标。分页屏幕和打印都把对象所需的额外页面纳入页数，不插入正文占位块。
拖动预览使用原始位移，只有松手时写入一次坐标事务；拖到新增页面时扩展预览纸面，
取消则撤销预览。打印保留对象坐标，纸张外的部分遵循现有分页裁切规则，不自动搬移对象。

尺寸和范围按模型/结构/宽度/修订可见性事件失效；已挂载根级对象使用单个共享
ResizeObserver 校正完整块的宽高（含 Caption），按内部 surface revision 更新可见范围。
调用方不应读取 `surface` 的内部状态作为持久数据或自行修改 root 的高度。

The renderer relies on the root's `isolation: isolate` stacking context and uses
`under` (`-1`), ordinary flow children (`auto`, with no per-block `position` /
`z-index: 1` promotion), then `over` (`15`) — with root-level chrome (`trigger-btn`,
drag drop lines) at `20` and fullscreen blocks at `--bc-table-fullscreen-z` (`800`).
This keeps an under block above the root/page background and below flow content,
while keeping an over block above text, media, non-isolated block controls (`<= 10`),
and inline `.blockcraft-cursor` overlays (`14`) without creating extra RenderLayers
on flow blocks. Hosts must not override `[data-blockcraft-root="true"] { isolation: isolate; }`
(only `BlockFullscreenController` temporarily neutralizes it via
`.bc-table-fullscreen-isolation-container` while hiding sibling placement planes).
The layout creates no stacking context and does not intercept pointers.
Stale position props on a flow-only Schema are cleared. `object-group` is the
only standard nested absolute plane; other nested containers do not imply
absolute layout. The infrastructure Schema accepts
future custom positionable flavours; normalization keeps a child there only
when its own Schema declares absolute capability. A transient direct-root
snapshot with `position` (for example, an import or representation conversion)
is normalized into the placement layout; stable mode still comes only from
structure.
Live pagination moves the placement-layout to the root's effective content
origin through the runtime `--bc-placement-content-origin-y` value. The same
deterministic value is used by pointer geometry and virtual visibility; it is
derived from page margins/header bands rather than DOM displacement and is
never stored in `position.y`.

Use the user-facing object-layout API rather than exposing positioning modes:

```typescript
doc.placement.setObjectLayout(block, "under"); // lifts to absolute + under
doc.placement.insertAbsoluteSnapshot(snapshot, {
  anchorRect: doc.selection.getSelectionRect(),
  layer: "over",
});
doc.placement.updateAbsolute(block, { x: 25, y: 120 });
doc.placement.startDrag(pointerEvent, block);
doc.placement.setObjectLayout(block, "over");
doc.placement.setObjectLayout(block, "top-bottom"); // returns to relative flow
```

`insertAbsoluteSnapshot()` is the direct-creation path for new positionable
objects. It normalizes the snapshot position and returns the inserted block
ID. The normalized landing point is bounded by the **padding box** of
the placement container, not by its content box: `position.x/y` still measure
from the content origin, but an object may sit on the editor padding (page
margins under pagination), so the plane's own lower bounds are negative.
`resolvePlacementPlaneBounds(box)` turns any `PlacementBox` into that
`{minX, maxX, minY}` triple — `minX = -contentInsetLeft`,
`maxX = width + contentInsetRight`, `minY = -contentInsetTop` — so
`maxX - minX === container.clientWidth`. Pointer-driven object drawing uses the
same bounds, so drawing and insertion agree on where the editor ends.

**Object width contract** (shared, capability-driven): while an object floats
(`absolute` placement) its width belongs entirely to the user — resizing has no
cap and rendering never clamps it. Back in the flow (top-bottom), the rendered
width collapses to the content column (editor minus padding) while the stored
`width` prop is preserved. The contract is enforced by `themes/base.scss` on an
attribute pair: `BaseBlockComponent` stamps `data-bc-object` on every block
whose Schema declares the `absolute` placement mode, and the block template
marks the element carrying the inline `width` with `data-bc-object-surface`.
Do not add your own `max-width` to these elements, and do not gate any of this
on flavour. For resizers, bind `BaseBlockComponent.objectMaxWidthResolver` into
`ShapeResizerComponent.maxWidthResolver` — it returns `null` (uncapped) while
floating and the content-column width in flow, evaluated once per gesture.

If the root layout already exists, it appends the object there. If no
layout exists yet, it inserts one nested snapshot whose initial child is the
object; it does not create the parent and then try to look it up during the
same Yjs transaction. The object therefore never appears as a temporary
ordinary root-flow child.

`startDrag()` accepts the initiating `PointerEvent`. It uses
`pointermove / pointerup / pointercancel` on the capture path, previews movement
with a transform and performs one Yjs props write on release. The write replaces
the whole `{x, y}` object; it does not issue separate coordinate writes. Do not add native
`draggable`, `dragstart`, `dragover`, or `drop` handling for object positioning.

The shared UI descriptors are exported as `BLOCK_OBJECT_LAYOUT_OPTIONS`:

| State        | Label        | Icon                        |
| ------------ | ------------ | --------------------------- |
| `inline`     | 嵌入型       | `bc_tuwenraopaiqianrushi`   |
| `top-bottom` | 上下型       | `bc_tuwenraopaishangxiashi` |
| `under`      | 衬于文字下方 | `bc_cengji-xia`             |
| `over`       | 浮于文字上方 | `bc_cengji-shang`           |

The manager can apply the three block states directly. A plugin that owns an
inline representation registers `BlockObjectLayoutAdapter.toInline()` for its
flavour; this is how image blocks and future custom shapes expose the same
**嵌入型** action without putting flavour-specific conversion logic in
BlockController.

Position/layer props pass through `BlockComponent.updateProps()` and structural
moves pass through `DocCRUD`, so readonly enforcement, Yjs collaboration and
undo/redo use the normal data path.
On absolute → top-bottom, `setObjectLayout()` uses `setMode()` to read the
current visual center once,
chooses the nearest mounted ordinary root-flow sibling, inserts before
or after that sibling's midpoint, and clears `position` plus `placementLayer`
in one transaction.
It falls back to the end of root flow, before the layout, when no valid geometry
exists. It does not persist or restore the object's old logical position.
`resolveFlowAnchor()` returns a transient stable-ID
`{parentId, anchorBlockId, side}` descriptor and `reanchorToFlow()` lets
conversion code reuse the same move without clearing props; call both only on
explicit conversion paths because anchor resolution reads DOM geometry.
Absolute → inline/wrap conversion always reanchors the source from
`placement-layout` into the root flow before replacing its representation. It
never inserts into editable descendants of a nearby absolute object, even when
their visual boxes overlap.
`getRootFlowChildIds()`, `getAbsoluteBlockIds()`, `isPlacementLayout()` and
`isInAbsoluteLayout()` expose model-first classification for integrations.
`isObjectGroup()` and `isInObjectGroup()` distinguish the local plane.
`allowsGapCursor()` is the shared eligibility policy used by block hosts,
selection keyboard handling and `BlockGapCreatorPlugin`; it rejects both the
layout and absolute objects. `isAbsoluteObjectSelection()` recognizes the
whole-object selection that Input must isolate from ordinary text entry.
Under root virtualization, the zero-height `placement-layout` is not
keep-alive. The virtualizer builds a model-only vertical index from each
child's root-relative `position.y` and estimated height, including `wr/ar`
media dimensions and rotated fixed-size shape bounds. If any band intersects
the viewport plus one viewport of pre-rendering, the layout root unit mounts;
otherwise it may detach unless Selection, drag, resize or another interaction
owns a lease. The normal-flow height map is unchanged and scrolling performs
no child DOM measurements. Because the layout is one root render unit, one
visible child currently materializes all absolute siblings. 普通正文指针事件不再遍历已挂载的 `under` 对象，也不通过坐标边缘带恢复选中被覆盖的对象。
可见对象及专用入口仍按实际 DOM 目标处理；已有模型选区继续使用原抓手进行拖动、缩放和旋转。
完全被正文覆盖的对象需要调用既有 `SelectionManager.selectBlock()` 显式选择；本轮未新增选择窗格或对象选择模式。

### 形状边缘选择入口

形状的 `bc-object-edge-controls` 提供四条 8px 边缘命中带：外侧 6px、内侧 2px。
整块悬停、内部文字聚焦或键盘聚焦边缘按钮时显示 1px 淡虚线；整体选中后使用同位置的 1px 实线缩放框；形状的虚实线均为 `outline-offset: 0px`。
边缘带使用 `data-bc-object-entry-edge` 与 `data-bc-object-drag-handle`，由既有 ObjectDragPlugin 处理点击选择和拖动。
Enter/Space 激活仅选择。整块选中/拖动时隐藏入口，沿用原有缩放、旋转、路径编辑和调整点。
普通选中只显示缩放、旋转与有范围限制的参数调整点；自由端点与曲线控制点由显式“编辑顶点”模式提供。尺寸抓手保持原边框位置；顶点模式临时隐藏聚焦框和尺寸/旋转/沿边拖动控件，退出后恢复。
文字点击、划选、输入及空形状双击创建文字保持原有语义；只读不创建入口，打印排除入口。
不修改文字边距、对象层级或持久化数据；嵌套形状优先于外层容器的悬停入口。

### 对象轻量选择入口

文本框、艺术字和填写区共享 `bc-object-corner-controls`：整块悬停或内部聚焦时同步显示
低对比细边框与顶部 24×14px 浮动抓手；不再渲染四个轻量 L 角及角按钮命中区。
抓手悬停/键盘聚焦显示活跃色淡底和轻阴影，按下加深；遵循 reduced-motion。
CSES Tooltip 按 `movable` 提示“点击选中…，拖拽移动”或仅“点击选中…”，同步 `aria-description`；离开、按键和点击后关闭。
`edgeMovable`（默认 true）控制四边是否可移动；填写区设 false，仅顶部可拖。布局控件开启且移动关闭时，填写区四边提供仅选中的透明命中带，不启动排序，也不遮挡缩放抓手；其他模式保持原有边缘行为。
文本框、艺术字和填写区复用同一套悬停/内部编辑边框：1px、35% 活跃色的淡虚线，整体选中为 1px 实线，两态沿用原虚线位置（`outline-offset: -1px`）。填写区整体选中保留内容自身的背景填充和装饰边框。
默认 DOM 不再创建 `[data-bc-object-corner]`。通过顶部抓手点击或 Enter/Space 激活选择整个对象，
正文点击、划选和输入仍走原有编辑路径。组件名 `bc-object-corner-controls` 保留，便于宿主兼容现有装配。
整块选中后隐藏轻量入口，显示既有缩放、旋转和对象工具栏；只读状态不提供该入口。

文本框和艺术字的四边由 `data-bc-object-entry-edge` 的 `north/east/south/west` 值标记，
复用 `data-bc-object-drag-handle` 及既有对象拖动路径，支持流式排序和浮动移动。
顶部抓手以 `data-bc-object-floating-handle` 标记，文本框和艺术字复用同一对象拖动路径，点击选择、拖动移动；Enter/Space 只选择。
抓手沿用顶边位置，不改变对象层叠顺序；紧邻或重叠排布时，文本框和艺术字仍可通过既有边缘入口选择。
填写区声明 `objectDrag: 'flow-handles'`，仅顶部抓手启动正文流排序，沿用既有八向缩放；不开放对象定位或四边/正文移动面。
入口层和顶部抓手不进入正文数据；快照、HTML/Markdown、撤销、权限与 Schema 选区契约不变。

图片的悬停和说明文字聚焦采用同样的 1px 淡虚线，整图选中使用同位置的 1px 实线缩放框；空图片/同步中没有抓手时由图片容器提供提示。
上述对象均只调整选择提示，保留已有抓手显隐、命中带、拖拽、正文编辑及只读/打印行为；设计模式内部编辑时已显示的缩放框同样使用淡虚线。

### Render-unit 响应式尺寸

`render-unit` 原生支持可选 `wr/ar`：宽度是正文内容区宽度的百分比，高度为宽度除以宽高比，与流式图片共用 `deriveObjectSizeFromPixels()`。
`RenderUnitBlockComponent.setSize(width, height)` 接收布局像素，在一个事务内换算比例并清理旧 `width/height`；`objectDimensions` 只提供完整固定尺寸，内容自适应时返回 null。
`resetHeight()` 在一个属性事务内清除 `ar/height`，保留 `wr` 或旧 `width`、正文与外观；只读或已经自然高度时不写入。`toggleSizeMode()` 在固定尺寸时调用 `resetHeight()`，自适应时读取未受视图缩放影响的布局宽高并调用 `setSize()`。侧栏按钮始终支持双向切换，图标表示当前模式；再次拖动尺寸沿用 `setSize()` 恢复固定尺寸。
仅设置有效 `wr` 或旧 `width` 时保留宽度、高度随内容增减；`objectWidth` / `resolveRenderUnitWidth(props, referenceWidth)` 独立解析宽度，无显式宽度时返回 null。Schema、HTML 和只读快照都保留此状态，虚拟估高继续使用子内容。未设置完整有效尺寸时不套用默认宽高比；不自动把旧容器变成固定尺寸。显式尺寸包含内边距，超出内容可滚动。
分页和打印中的根级填写区及旧快照中已存在的直接嵌套填写区按内容自然展开，超过一页时按子块边界或长文本安全行锚点拆分过页。能放下一页的填写区和短子块仍保持整体；普通表格沿用行边界与内容合并保护。分页只临时覆盖高度与内部滚动，保留宽度、边框、内边距和原始 `wr/ar` 或旧像素尺寸；关闭分页后恢复手动尺寸。页缝不写入 Yjs，不拆出新填写区，也不新增撤销记录。填写区与 Callout 的直接顺序嵌套共享拆分路径；分栏、表格单元格中的填写区仍受外层容器约束。不可拆的超页子对象沿用原有原子策略，不会按文字切点裁开。
整块悬停或内部编辑时显示共享细边框与顶部浮动抓手，点击或键盘激活顶部抓手后整块选中并显示八向手柄（无旋转）；整块选中后隐藏轻量入口，只读时不创建该入口。CalloutToolbarPlugin 提供填充、轮廓、内边距和字体入口，不显示宽高输入。
HTML 通过 `data-bc-wr/ar`（以及旧 `data-bc-width/height`）保留尺寸；私有 Markdown 保留 props。只读、协同、撤销和虚拟估高沿用框架路径。
背景默认仍透明，业务填写区的白底由宿主传入 `backColor`；框架不识别 `tplRegion` 等业务标记。

### Callout 分页

高亮块在当前页容不下时优先整体下移；仅当自然高度超过一整页正文容量时，从新页开始按子块边界或超页文本的安全行锚点拆分。Emoji 只显示在起始片段，续页保留背景、文本缩进和编辑能力，分页占位带透明显示纸张及页眉页脚。分页不拆分模型、不增加撤销历史，关闭分页恢复连续布局。复用填写区的顺序流投影，支持旧快照中直接嵌套的填写区/高亮块；不改变 Schema 允许的子块类型，也不赋予分栏或表格单元格递归拆分能力。短高亮块不进行内部文本行测量。

### Placement-Plane-Relative Object Sizing

Use Schema `objectSizing` for image-, video- or iframe-like blocks whose width
must follow their containing sizing plane:

```typescript
interface PreviewModel extends NoEditableBlockNative {
  flavour: "preview";
  props: BlockObjectSizeProps & { url: string };
}

const PreviewSchema: IBlockSchemaOptions<PreviewModel> = {
  // flavour, nodeType, component and createSnapshot omitted
  metadata: {
    version: 1,
    label: "Preview",
    objectSizing: {
      defaultWr: 100,
      defaultAr: 16 / 9,
    },
  },
} as IBlockSchemaOptions<PreviewModel>;
```

`wr` is the percentage of the nearest sizing plane width; `ar` is
`width / height`. The plane is normally the root children content box. For a
direct `object-group` child it is the group's full `props.width`; the external
selection frame does not reduce this sizing plane. Resolve live block
dimensions through the document-owned manager:

```typescript
const dimensions = this.doc.objectSizing.resolveForBlock(
  this.id,
  this.flavour,
  this.props,
);
// null until a responsive root width is measurable
```

`getReferenceWidth(blockId)` exposes the same basis. The lower-level
`resolve(flavour, props)` remains explicitly root-relative for model projections
that operate on root objects rather than one known block ID.

The exported pure helpers `normalizeObjectSize()`,
`resolveObjectDimensions()` and `deriveObjectSizeFromPixels()` are available to
model-only renderers and adapters. Their optional final `allowOverflow` argument defaults to `false`.
They normally clamp `wr` to `[1, 100]`, reject invalid
ratios and report whether dimensions came from `ratio`, `legacy` or `default`.
组合内的换算与 `resolveForBlock()` 使用 `allowOverflow: true`，允许 `wr > 100`：
宽图旋转后，其未旋转宽度可能大于组合的可见包围盒宽度。该比例仍随组合宽度变化；
普通流式/浮动对象保留原有上限。读取组合成员几何的模型投影也必须使用同一策略。
Do not add a `ResizeObserver` per block or read root geometry during change
detection.

### Fixed Object Groups

`ObjectGroupBlockSchema` is an internal fixed-size container with persisted
pixel `width` and `height`. The complete group can be a relative root-flow
object or an absolute root under/over object. Those dimensions describe the
content plane. `BLOCK_OBJECT_GROUP_PADDING` (4 layout pixels) is only the
outward offset of the selection outline and drag edges, with zero host padding.
The full content box is always the member placement plane. Direct members keep
content-plane-local absolute `position`
and no independent under/over tier in either outer layout. `setLayer()`,
`moveForward()` and `moveBackward()` reject members, and their object toolbars
omit both representation/layout and independent stack controls. Nested groups
are rejected.

组合创建、整体缩放与边界重算时，外框 `width/height` 以及整体缩放写入的固定成员
像素尺寸最多保留两位小数，`position` 继续使用两位小数坐标编码。拖动预览保留计算
精度，仅在提交边界取整；组合边界端点先统一精度，再推导尺寸与局部坐标，避免重算和
撤销/重做时外框漂移。最小/最大尺寸附近的取整误差归回合法边界。四角等比缩放的
文字缩放与图片填充语义按原始请求判断，不因宽高分别取整而变成非等比操作。
图片等原生比例成员的 `wr/ar` 继续保留四位/六位精度，不随像素尺寸规则降为两位。
旧快照仍可读取，下一次组合几何写入使用上述精度，无需数据迁移。

```typescript
const groupId = doc.placement.group(["image-id", "shape-id"]);
if (groupId) {
  const memberIds = doc.placement.ungroup(groupId);
}
```

The selected group toolbar applies `top-bottom`, `under` or `over` only to the
atomic outer frame. Returning to flow preserves member-local positions and
dimensions; absolute frame-edge drag regions are hidden so ordinary block
reorder owns movement. Later member geometry tightening resizes and rebases the
local plane without recreating a root `position`, so the group stays in flow.
`ungroup()` projects members back to the root absolute
plane and is therefore available while the group is under/over.
Paginated live/print themes cap a top-bottom group frame, text box, WordArt or
Shape at `--bc-page-content-height` with a direct-root CSS selector. When the
outer group is top-bottom, the same cap applies to its local image, text-box,
WordArt and Shape member frames even though those members remain locally
absolute. Their available cap is the full page content height; the external
selection frame consumes no page space. Root absolute placement objects remain
unaffected.

`ObjectGroupBlockSchema` 的直接子块白名单限定为当前支持浮动定位的 8 类内置块，
以及填写区这一显式例外：`image`、`sticker`、`shape`、`text-box`、`word-art`、
`weather`、`date-card`、`person-card`、`render-unit`。
填写区的 Schema 放行不新增独立浮动能力；`canGroup()` 仍要求成员声明绝对定位能力。
普通正文、表格、布局节点及嵌套组合不允许直接插入或移动到组合中；
图片标题、形状文字等成员内部子树继续遵循各自 Schema。新增成员类型时需显式更新白名单，
仅声明 `placement.modes` 包含 `absolute` 不会自动扩展组合成员范围。

`canGroup(ids)` requires at least two contiguous direct children of the root
`placement-layout`, all in the same `under`/`over` layer and all Schema-capable
for absolute placement. Grouping computes a rotation-aware visual union,
rebases every member into local coordinates and moves the existing block IDs;
it does not clone content. Ratio-sized images preserve their resolved pixel
frame by converting `wr` from root width to group width. `ungroup()` performs
the inverse conversion and restores root coordinates in one transaction. Here
"group width" means the full persisted `width`; the visual frame never changes
a responsive member's resolved pixel size. Existing snapshots use this same
semantics without a version marker or automatic legacy conversion, so old
groups may change their member size/position when rendered or reflowed.

Root absolute objects can be aligned without first creating a group:

```typescript
doc.placement.alignObjects(ids, "left");
doc.placement.alignObjects(ids, "center");
doc.placement.alignObjects(ids, "horizontal-distribute");
```

`BlockObjectAlignment` contains the six single-axis edge/center commands,
combined `center`, and horizontal/vertical distribution. `canAlignObjects()`
requires at least two same-plane objects; distribution requires three. It does
not require the same placement layer and treats an existing `object-group` as
one fixed object. The command resolves responsive and rotated visual geometry
from the model, then writes only each changed `position` in one Yjs
transaction. It never freezes `wr/ar`, changes fixed `width/height`, or stores
a persistent alignment constraint.

Built-in member geometry commits must use the block-aware write path:

```typescript
doc.placement.updateObjectGeometry(block, {
  width: nextWidth,
  height: nextHeight,
  position: nextLocalPosition,
});
```

For a grouped member, this applies the requested patch and recomputes the
rotation-aware union in the same Yjs transaction. If the union origin changes,
the group root position and every local member position are rebased without a
visual jump. Ratio-sized members receive a new `wr` against the new group
content width so their resolved pixels remain stable. Remote geometry changes, Undo/Redo and
structure changes are transaction-coalesced repair triggers; no DOM bounds or
per-group observer participates. Every recomputation emits an info-level
`[ObjectGroup][performance]` timing record containing `members`, `writes`,
`changed` and `reason`.

组合成员删除由 `DocCRUD.deleteBlocks()` 在原删除事务内调用内部的
`reflowAfterMemberDeletion()`，同时记录组合尺寸、原点、剩余成员局部坐标及
图片 `wr/ar` 的调整。键盘、工具栏及模型删除入口因此共享一次 Undo/Redo；
删除最后一个成员仍保留空组合。该内部桥接不要求宿主额外调用，也不依赖组件挂载。

整组选中时显示八个缩放抓手：四角等比缩放，四边只改变对应轴。
成员中心、局部尺寸和间距同步调整；文本框保留字号与富文本内容，按新框体原生换行。
艺术字随组合四角等比缩放同步字号，四边或非等比调整保持字号；沿用字号 4–512px、
字重、斜体与存储精度。角点预览同时更新文字方向布局、SVG 路径与坐标范围，避免路径文字重复缩放。
日期、天气块保持原宽高比，以成员两条局部轴中较小的倍率同步缩放外框、字号和间距；
中心坐标仍跟随组合调整。人员卡保留其独立内容倍率与重排规则。
浮动组合固定对角/对边，左侧或顶部抓手同步调整组合 `position`；正文组合保持排版起点。
成员单选继续使用自身缩放能力，整组缩放不需要额外 Plugin。

对 `object-group` 调用 `doc.placement.updateObjectGeometry(group, {width, height, position?})`
会在一个 Yjs transaction 中缩放所有直接成员，并重算实际旋转包围盒。
等比几何调整也同步写入艺术字 `textFont`，与尺寸、自适应转固定状态合并为一次 Undo。
比例成员保留 `wr/ar` 数据格式；图片非等比拉伸写入 `fit: 'fill'`。
形状、文本框和艺术字统一最小 8×8、最大 20000×20000；
独立抓手、锁定宽高比、整组缩放、格式归一化、快照、HTML/Markdown 与只读投影使用同一范围。
艺术字角点缩放仍同步字号，尺寸、位置和字号归入同一次可撤销事务。
共享 `ShapeResizerComponent` 的默认计算器仍为 48×32 下限，供人员卡和内容区域等原有调用方使用；
三类原生对象显式绑定自身计算器。图片与纯图片组合的尺寸下限保持原样。
组合或任一成员（含子内容）只读时拒绝缩放。
整组抓手拖拽会沿本次手势精确截断到第一个成员尺寸边界；快速跨越边界也不会停在上一帧。
缩放限制按成员旋转后的局部轴求交，保留四角等比和对边/对角锚点；反向拖动可立即离开边界。
达到成员最小/最大尺寸或正文可用宽度时，使用 `doc.messageService.info()` 给出原因，
持续顶住同一边界时不重复提示；退回有效范围后再次碰到边界会重新提示，每次新手势也会重新提示。组内存在锁定成员或锁定子内容时，八个抓手原生禁用，
显示灰色与禁止光标，并通过 CSES Tooltip 提示先解锁。锁定状态变化同步更新；
拖拽期间锁定会取消预览，不生成尺寸历史。直接调用几何 API 的越界拒绝语义不变。
旋转成员保留角度，非等比倍率投影到成员局部轴，不持久化倾斜矩阵，
因此外框尺寸可能与指针请求不同。空组合只调整自身宽高。
预览按帧写入缓存的原生成员表面，不修改模型；文本框字号保持，日期/天气同步内部绘制尺度。
预览期间暂停成员的自适应测量，避免测量回写使手势失效。整组实际改变尺寸后，
自适应成员以当前可见框体参与缩放，并在同一事务中改为 `textAutoFit: 'none'`、清除 `textFit`，
界面提示已改为固定尺寸。一次撤销同时恢复尺寸和自适应模式；取消或未改变尺寸时保留原模式，
并恢复测量。只创建/移动组合及单独编辑成员不触发此转换。
`DateCardRenderComponent.contentScale` 与 `WeatherBlockComponent.contentScale` 是只读、模型推导的
当前内容倍率；预览结束读取实时值恢复，包含手势期间的尺寸或样式变化，不新增快照字段。
提交生成一次 Undo，Escape、失焦、pointercancel 或手势期间模型变化会放弃写入。
组合宽度改变会刷新成员的比例基准，包含远程变更与 Undo/Redo。
组合旋转和嵌套组合仍不支持。
HTML and Snapshot preserve the structural container and original sizing fields;
Markdown remains a semantic, non-placement projection.

Remote built-in images and new videos start at `wr: 100`; intrinsic metadata
fills a missing `ar`. A mounted legacy image that lacks `wr` uses its existing
pixel width when available, otherwise its intrinsic width, and writes complete
`wr/ar` on the first successful resource load. The write uses
`ORIGIN_NO_RECORD`, removes legacy `width/height`, and caps the migrated visual
width by the current parent so the mounted image does not jump during migration.
An offscreen image remains on model-only legacy/default estimates until it first
mounts, and readonly images are never rewritten. A built-in local image is
inserted immediately with its Object URL and upload-progress preview. On the
first successful preview load it sets `ar` from the intrinsic dimensions and
sets `wr` from
`min(intrinsicWidth, parentAvailableWidth) / rootContentWidth`, so small images
are not enlarged and nested images do not exceed their parent. For any legacy
object type that has not migrated on load, the first completed Pointer Events
resize writes `wr/ar` once and clears the old fields in the same
`updateProps()` transaction. The gesture captures the root-width basis for
persistence but uses the current parent content width as its visual maximum, so
a concurrent container resize cannot change the committed ratio.

### 图片八向抓手、旋转与动态尺寸

图片块使用 `ShapeResizerComponent` 的八向抓手：四角保持当前宽高比，四边仅调整对应轴。
浮动图片显示顶部旋转抓手，围绕图片中心旋转，Shift 按 15° 吸附，Escape 取消；
流式（上下型）图片隐藏旋转抓手，八向缩放和已有旋转角度保留；只读时不创建抓手。
图片工具栏保持原有定位方式。
`ImageBlockModel.props.rotation` 与 `ImageBlockCreateInput.rotation` 是可选顺时针角度（度），
缺省为 0，创建与显示时归一化到 `[0, 360)`。例如 `createSnapshot({src, wr: 50, ar: 2, rotation: 30})`。
旋转经 `placement.updateObjectGeometry()` 保存，组合重算与角度写入属于同一次撤销。
仅图片视觉面旋转，说明文字保持排版方向；尺寸继续表达旋转前的宽高。
HTML 用 `data-bc-image-rotation` 保留角度，快照预览同步旋转；标准 Markdown 不保存旋转布局。
流式图片保持排版锚点；浮动图片从北侧/西侧调整时，在同一事务里提交位置与尺寸。
继续以 `wr/ar` 保存动态尺寸，组合内先提交请求像素再由组合事务归一化；松手清除
临时像素高度，避免破坏容器宽度变化后的响应式高度。拖动开始捕获参考宽度。
四边实际改变比例时追加图片专属 `props.fit: 'fill'`，使图像本身随框拉伸；缺省仍为
原有 contain，旧文档无需迁移。快照与 HTML 保留此意图（HTML 使用 `data-bc-image-fit`）；
标准 Markdown 继续只表达图片内容，不保留拉伸布局。原 `onResized(BlockResizeCommit)`
入口仍按等比规则处理；八向 UI 由图片组件内部适配，不改变视频或行内图片。

### Visual Resource Placeholder Extension

Use the standalone `BcResourcePlaceholderDirective` when a custom block has an
image-, video- or iframe-like resource. It composes with the stable frame and
`block-resizer`; it does not add a Schema field or document service:

```typescript
import {
  BaseBlockComponent,
  BcResourcePlaceholderDirective,
  ResourceIntrinsicSize,
  ResizeContainerComponent,
} from "@ccc/blockcraft";

@Component({
  // ...
  imports: [BcResourcePlaceholderDirective, ResizeContainerComponent],
  template: `
    <div
      #frame
      bcResourcePlaceholder
      [resourceElement]="media"
      [resourceKey]="props.url"
      (resourceIntrinsicSize)="onIntrinsicSize($event)"
    >
      <img #media [src]="props.url" />
      <block-resizer [container]="frame" />
    </div>
  `,
})
export class PreviewBlockComponent extends BaseBlockComponent<PreviewModel> {
  onIntrinsicSize(size: ResourceIntrinsicSize) {
    if (this.props.ar == null) this.setInitProps({ ar: size.ar });
  }
}
```

The default adapter is inferred from `img`, `video` or `iframe`. Hosts can pass
`resourceAdapter` for another element contract and `resourceTimeoutMs` for a
bounded load. `resourceStateChange` emits `idle | loading | ready | error`;
the directive exposes `retry()` for custom UI. The exported
`imageResourcePlaceholderAdapter`, `videoResourcePlaceholderAdapter` and
`iframeResourcePlaceholderAdapter` can also be composed by non-Angular
surfaces. Always keep the frame's size in model/CSS state—the directive owns
loading presentation, not geometry.

For the built-in image block, create the local Object URL and Snapshot
immediately. The mounted preview initializes `wr/ar` without adding Undo
history:

```typescript
const localUrl = fileService.createObjectURL(file);
const snapshot = ImageBlockSchema.createSnapshot({
  src: localUrl,
});
```

`ImageBlockCreateInput` is the short object form `{src, wr?, ar?}`. The legacy
positional `createSnapshot(src, width?, height?, caption?)` form remains
supported. `readImageIntrinsicSize()` remains available to hosts that require
a fully sized Snapshot before any view mounts; it prefers `createImageBitmap`
for `Blob/File` and falls back to temporary Object URL + `HTMLImageElement` for
WebKit compatibility. Do not put that await in an interactive built-in image
insertion path because it delays the upload-preview state.

### Unified Object Format Capability

Fixed visual objects opt in through Schema metadata. Capability defaults remain
readable semantic objects, while snapshots persist compact independent groups:

```typescript
const schema: IBlockSchemaOptions<MyObjectModel> = {
  // ...
  metadata: {
    objectFormat: {
      kind: "shape",
      features: {
        geometry: true,
        shape: true,
        pictureFill: true,
        lineArrows: false,
        textFrame: true,
        textStyle: "rich-default",
      },
      defaults: {
        width: 240,
        height: 120,
        rotation: 0,
        lockAspectRatio: false,
        shapeType: "rectangle",
        shapeFill: DEFAULT_OBJECT_PAINT,
        shapeOutline: DEFAULT_OBJECT_LINE,
        shapeEffects: DEFAULT_OBJECT_EFFECTS,
        textFrame: DEFAULT_OBJECT_TEXT_FRAME,
        textStyle: DEFAULT_OBJECT_TEXT_STYLE,
      },
      shapeTypes: ["rectangle"],
    },
  },
};
```

`BlockObjectFormatProps` 保留数值几何 `width/height/rotation`、`lockRatio`、`shape`，
外观按独立功能保存为顶层小组，不再保存 `effects/textFrame/textStyle` 大对象：

| 属性 | 编码示例 |
| --- | --- |
| `fill` / `textFill` | `"#FFFFFF"`、`"#FFFFFF / 0.5"` 或 `"none"`；渐变为 `linear-gradient(135deg, #fff 0%, #000 100%)`；图片为 `url("paper.png") 50% 50% / cover no-repeat` |
| `fillOpacity` / `textFillOpacity` | 渐变/图片整体透明度；默认 1 时省略，单个色标透明度使用 CSS `color-mix()` 保留独立控制 |
| `outline` | `"1px solid #333333 / 0.8"` 或 `"none"` |
| `lineEnds` / `arrows` | `"round bevel"` / `"none triangle"` |
| `shadow` / `textShadow` | `"45deg 2px 6px #000000 / 0.25"`，依次为角度、距离、模糊、颜色、透明度 |
| `glow` / `textGlow` | `"4px #4857E2 / 0.35"` |
| `textPadding` | `"18 22"`，布局 px，支持 CSS 顺序的一到四个值 |
| `textAlignment` | `"left top"`；不与段落 `textAlign` 混用 |
| `textDirection/textWrap/textAutoFit/textRotate` | 独立枚举/布尔值 |
| `textFamily` | 通用对象文字属性：目录字体存短 ID（如 `arial`、`cjk-hei`），自定义安全字体栈保持原值 |
| `textFont` / `textSpacing` | `"24px 700 italic"` / `"0.1em 1.5"` |
| `textOutline` / `textTransform` | `"1px #000000"` 或 `"none"` / 独立变形枚举 |

运行时 `ObjectFormatPatch`、`ObjectTextStyle`、`ObjectTextFrame` 等仍使用结构化参数。
`storeObjectLine/Effects/TextFrame/TextStyle()` 返回可展开到 props 的小组片段，
`storeObjectPaint()` 仅返回 CSS paint token；渐变/图片整体透明度由同组属性保存，
手工构造 props 必须展开 `storeObjectFormatSection("shapeFill", paint)`。最终持久化必须使用
`storeBlockObjectFormat(format, capability)`，或各块的 `normalize*SnapshotProps()`，
以所属块 Schema 的默认值裁剪小组。不要直接将完整 helper 结果作为最终快照。

未启用效果不保存颜色、模糊等参数；等于 Schema 默认值的小组省略。缺省表示继承，
`none` 表示明确关闭（例如 WordArt 默认启用阴影，关闭时必须保存 `textShadow: "none"`）。
关闭轮廓同时清除其端点与箭头组。Shape、TextBox 默认轮廓及 WordArt 默认文字轮廓宽度
统一为 `1px`；显式样式/预设宽度仍有效，允许范围仍为 `0..100px`。

所有实时、Snapshot Viewer、行内和导出投影统一用
`normalizeBlockObjectFormat(props, capability)` 解码。HTML 小组直接保存字符串，不再 JSON 编码填充。旧 `effects/textFrame/textStyle` record 不迁移、不兼容。
缺失或不合法的小组安全回落至所属块默认值，不写回文档。

数值写入精度不变：渐变/阴影角度、阴影模糊与距离、发光半径及内边距取整；
轮廓宽度按 `0.25px` 收敛；字号、字距、行高、透明度、停点及图片位置保留两位。
定位使用 `storeBlockPosition()` 保留两位；通用对象格式的宽高、旋转及比例保持原精度，文本框旋转在其块级快照和手柄提交边界取整并省略 0°。只读行内解码可用 `{preservePrecision: true}`，
它保留新格式中的合法精度，不是旧格式兼容开关。`OBJECT_FORMAT_SECTION_KEYS` 描述
每项结构化操作拥有的小组；manager 只写变化的小组，并用 `null` 删除默认组。

`ObjectTextFrame.margins` is `[top, right, bottom, left]` in layout pixels.
文字区域采用 Word/DrawingML 的两层模型：先由形状几何确定文字矩形，再向内
叠加用户四边 margins。`0` 表示不增加用户边距，不表示取消形状文字矩形；
它与外部文字环绕距离无关。

普通目录形状通过 `resolveAdjustedShapeTextInsets(shapeType, adjustments,
definition.textInsets)` 计算比例边界：矩形为零；圆角随 `radius` 变化；
椭圆、剪角矩形、三角形、平行四边形、梯形、单向/双向箭头和矩形/圆角气泡
使用对应的文字矩形。气泡按尾部方向避开尾部。其余目录形状回退到已有
`definition.textInsets`；自定义路径保留原有目录文字矩形，装饰文本框优先使用
artwork 登记的文字矩形。Live TextBox/Shape、Snapshot Viewer 和 Inline Shape
使用同一计算规则。公式适配现有 1000 单位路径，不改变已有形状轮廓、默认圆角
或尺寸缩放规则，不等同于 Word 的完整预设几何实现。

### Built-in Word-like Text Box

> The block and interaction model below remain relevant, but any flat style
> props or `TextBoxToolbarPlugin` examples are historical. Use the unified
> object-format capability and `ObjectFormatToolbarPlugin` above.

The bundled `text-box` flavour is a fixed-size container whose text remains in
ordinary paragraph/list/blockquote child Blocks. Register the Schema and its
object toolbar together with the placement infrastructure and the child
schemas your document allows:

```typescript
import {
  ParagraphBlockSchema,
  ObjectFormatToolbarPlugin,
  ObjectDragPlugin,
  PlacementLayoutBlockSchema,
  TextBoxBlockSchema,
} from "@ccc/blockcraft";

const schemas = new SchemaManager([
  ParagraphBlockSchema,
  PlacementLayoutBlockSchema,
  TextBoxBlockSchema,
]);
const plugins = [new ObjectFormatToolbarPlugin(), new ObjectDragPlugin()];
```

`TextBoxBlockSchema.createSnapshot(text?, props?)` always starts with a normal
paragraph, so Enter, IME, Y.Text collaboration and Undo use the same path as
document prose. Its exact child allowlist is `paragraph`, `bullet`, `ordered`,
`todo` and `blockquote`; nested media, tables and drawing objects are rejected.
Deleting the last child restores the framework's normal fallback paragraph.

`TextBoxBlockProps` uses fixed `width`, `height`, optional `rotation` plus the unified
`lockRatio/shape` 以及上述独立外观和文字小组。 It also
accepts the same optional flat numeric `adjustments` record as catalog Shape
geometry. Callout presets use `tailX` / `tailY` in the normalized `0..1000`
shape coordinate plane; the nearest frame edge determines whether the tail is
top, right, bottom or left. The names
stay concise by omitting redundant domain prefixes while remaining readable.
每个小组为独立原子值； old surface aliases such as `fo/bw/wm/wa/backColor/borderColor`
must not be used for new snapshots. `position` and `placementLayer` remain
independent and are present only while the text box is structurally absolute.
Defaults are `240 × 120`, rectangle, rotation `0`,
`textFrame.margins: [8, 12, 8, 12]`, a white fill and a black outline. Text box
snapshots omit `rotation` at 0°; nonzero angles are normalized to `[0, 360)`
and stored as whole degrees. Existing snapshots with `rotation: 0`
remain readable. Text direction is `textFrame.direction: 'horizontal' | 'vertical-rl' |
'rotate-90' | 'rotate-270'`; the former compact `wm` field is not persisted.

`TEXT_BOX_PRESETS` is the 58-style gallery grouped into `office`, `quote`,
`sidebar`, `editorial`, `shape`, `bubble`, `note`, `culture`, `material` and
`vertical`. The source module uses compact authoring data internally, but
`TEXT_BOX_PRESETS` and `getTextBoxPreset()` expose only canonical
上述经过默认值裁剪的独立小组。 Preset IDs and catalog authoring keys never enter
snapshots.
`getTextBoxPreset()` falls back to `office-simple` for unknown ids. The former
`classic`, `no-fill`, `outline-r-*`, `rect-r-*` and `bubble-r-*` IDs are not
retained. Decorated entries store their artwork registry reference
in the separate `artwork` prop because hand-drawn borders, ribbons and multi-color
ornament are catalog decoration, not a user picture fill. Query the catalog with
`getTextBoxPresetsFor()` / `getTextBoxPresetCategoriesFor()`.

Those drawings live in a registry, not in the document. `artwork` holds the
`bc:<id>` reference; `getTextBoxArtwork()` / `resolveTextBoxArtworkSrc()` turn it
into inline SVG at render time. A URL returned by the host upload service lives
only in the user picture `fill`. The registry is the same idea as the Shape
catalog: `shape` names geometry plus `textInsets`, while `artwork` names a drawing plus
its own `textInsets`. Two
consequences follow. The drawing
never travels in a snapshot, a Yjs sync, an undo entry or an export, which is
worth 0.3–1.6 KB per frame. And the frame's text-safe area is a _fraction_ of the
frame, so it tracks whatever size the author drags. Canonical
`textFrame.margins` remain optical padding in layout px and stack inward from
that proportional safe area.

Decorated entries split work between catalog artwork and the editable
`outline`. Ordinary gallery ornament is surface paint with zero geometry inset;
`textFrame.margins` owns its editable safe area. A drawing that owns silhouette
geometry, such as a leader-line callout, provides proportional `textInsets` in
the artwork registry. Other bubble entries use real `ShapeKind`
callout/cloud/explosion geometry plus canonical `adjustments`, so they remain
one editable TextBox object rather than a visual composition. Live Block,
picker and Snapshot Viewer all resolve the same adjusted path and directional
text-safe area.

Two consequences are worth knowing before adding entries. The surface image is
clipped to the shape and the outline paints above it, so ornament can neither
bleed past the frame nor interrupt the border; picking a shape whose
`detailPath` already breaks the outline (`folded-corner`) is the only way to get
that reading. 非矩形形状先按几何及 adjustments 求得文字矩形，再叠加
`textFrame.margins`；不要直接把目录默认 `textInsets` 当作最终边距。
普通矩形的形状内缩为零。

Child spacing inside a frame uses `margin-block-end`, which resolves to the
document's usual `margin-bottom` under `horizontal-tb`. A caret that leaves the
fixed frame is **not** scrolled into view in either direction —
`SelectionManager.scrollSelectionIntoView()` only scrolls the document-level
container on its vertical axis. Use `normalizeTextBoxProps()` at render
boundaries and `normalizeTextBoxSnapshotProps()` at creation/import boundaries;
there is no second text-box-specific padding or image record.

The live Block and Snapshot Viewer render the selected Shape geometry as SVG.
A real decorative `<img>` is clipped by that geometry behind a padded child
viewport; non-rectangular shapes also contribute their resolved text rectangle.
Optional WordArt values style the ordinary child text without changing
its Y.Text ownership. The frame stays fixed-size: editing may scroll overflowing
content, while readonly/print output clips it. Eight resize
handles and the rotation handle reuse `ShapeResizerComponent`; preview runs in
an animation frame and pointerup writes one props transaction. The fixed toolbar
opens `TEXT_BOX_PRESETS`, inserts the chosen concrete appearance into
`placement-layout`, then enters the first paragraph. Preset IDs are never
persisted, so changing a future catalog does not drift existing documents.

The Schema declares a placement-aware Selection contract. Its frame remains
selectable in either layout, but relative `top-bottom` flow uses a transparent
selection scope just like Mermaid: descendant caret, double-click, IME, arrows
and Ctrl/Cmd+A follow the surrounding document, and Enter is not repurposed.
`escapeToFrame: 'always'` independently lets Escape from a direct editable child
select the whole frame in either layout. In absolute placement the same Block
resolves to a closed `container` scope: Enter or a direct-frame double-click
enters text, edge arrows cannot escape the object plane, and repeated Ctrl/Cmd+A
is capped there. Core Selection owns these rules; `TextBoxToolbarPlugin` only
observes the resulting state and owns the toolbar plus the explicit top-handle,
resize and reorder gestures. Its object
toolbar is semantic and preset-first: **样式**, **形状** and
**文字效果**, followed by **上下型**, **衬于文字下方** and
**浮于文字上方** plus absolute stack order. Raw padding and background-image
URL fields remain available through Schema/CRUD APIs but are not exposed as
primary toolbar inputs. There is no inline/wrap adapter for a multi-Block
container. HTML round-trips the complete frame, Shape, WordArt and compact
surface fields; Markdown deliberately flattens to readable ordinary children.

`text-box` is a new flavour, and live editors do not have an unknown-flavour
fallback. Collaborative rooms must ensure every writer/reader has registered
the Schema before any client persists one.

### Built-in Word-like Shape Block

> Flat Shape style props and `ShapeToolbarPlugin` examples in this historical
> subsection were removed; use the unified object-format fields above.

The built-in shape feature is a `shape` container block with zero or one
collaborative `shape-text` editable child. Register both schemas together:

```typescript
import {
  ShapeBlockSchema,
  ShapeTextBlockSchema,
  ObjectFormatToolbarPlugin,
  ObjectDragPlugin,
} from "@ccc/blockcraft";

const schemas = new SchemaManager([
  // ...
  ShapeBlockSchema,
  ShapeTextBlockSchema,
]);

const plugins = [
  // ...
  new ObjectFormatToolbarPlugin(),
  new ObjectDragPlugin(),
];
```

`ShapeBlockSchema.createSnapshot(shapeType?, text?)` accepts one of the 111
exported `SHAPE_KINDS`. `SHAPE_CATEGORIES` groups the same canonical
`SHAPE_DEFINITIONS` into the Word-like **矩形 / 基本形状 / 线条 / 箭头总汇 /
公式形状 / 流程图 / 星与旗帜 / 标注** catalog. `ShapeBlockProps` persists
width/height, `shapeType`, the unified paint/line/effects/text sections,
optional `rotation` in degrees and optional absolute `position` /
`placementLayer`. Fill supports explicit none, solid, linear-gradient and
picture modes through the CSS `fill` string and optional `fillOpacity`. Gradients
render as per-block SVG `<linearGradient>` defs in both the block component and
the inline shape Embed; `SHAPE_FILL_GRADIENT_PRESETS` ships the Word-like
built-in gallery and preset IDs are never persisted.
新增模板装饰形状：`ribbon-notched`（双端内凹缎带）、
`ribbon-notched-left` / `ribbon-notched-right`（单侧内凹缎带）、
`flower-6`（六瓣花）、`scalloped-seal`（波边徽章）位于“星与旗帜”；
`bookmark`（书签形状，与 bookmark 块不同）、`ticket`（票券）、`arch`（拱形）
位于“基本形状”。平直标题缎带应选 `ribbon-notched`，原 `ribbon` / `ribbon-2`
仍是上凸 / 下凸弯带。新形状复用形状块、文本框形状、行内形状、快照渲染及
HTML / BlockCraft Markdown 往返能力；文字内缩避开缺口及花瓣边缘。

Catalogue SVG paths and categories are never written into Yjs or snapshots.
Parameterised catalogue shapes may additionally persist one flat numeric
`adjustments` record. Editable line/freeform geometry persists as one validated,
versioned compact path string in `customGeometry`; it is an atomic top-level Yjs prop,
not arbitrary SVG markup or a nested node-level CRDT. `normalizeShapeProps()`
validates these optional values and returns a finite rotation normalized into
`[0, 360)`.

`ShapeDefinition` stores the trusted main `path`, optional stroke-only
`detailPath`, `textInsets`, and optional `fillable` / `supportsText` /
`fillRule` rendering capabilities. The eight built-in line and connector
appearances are non-filled and do not expose a shape-text editor. Only in explicit
point-editing mode are their nodes and cubic control points exposed through an overlay;
pointer movement previews outside Angular and pointerup stores one complete
`customGeometry` value through the ordinary placement/Undo transaction. They
remain visual objects rather than auto-snapping semantic connectors.
`ShapeIconComponent` renders the same main and detail
geometry as the inserted object. The fixed **插入形状** action uses the shared
categorized picker; shape blocks expose fill/outline/effects in the unified
object panel, while text boxes retain the change-shape control. Its dense icon-only cells expose names through CSES Tooltip and
`aria-label`; compact category headings keep the 111 entries navigable. Other
toolbar/menu glyphs continue to use iconfont classes.

An empty shape snapshot has no child block. Passing non-empty text or deltas
creates the single `shape-text` child; double-clicking an empty shape creates
that child through `DocChain` and focuses it. This keeps insertion snapshots
free of placeholder paragraphs while preserving normal Y.Text collaboration
once the user starts editing.

The block supports eight-direction resizing, drag rotation and only the three
block object layouts: **上下型**, **衬于文字下方**, and **浮于文字上方**.
Under/over enter absolute placement; top-bottom returns to relative flow.
Selecting an unlocked shape shows one rotation handle above the resize outline.
It uses Pointer Events, previews outside Angular through one animation frame,
snaps to 15° while Shift is held, and commits one `updateProps()` write on
pointerup. Rotated resize deltas are converted into the shape's local axes and
west/north compensation is converted back to page coordinates before absolute
placement is updated. Shape text remains a normal Y.Text editing surface and
therefore participates in collaboration and undo/redo while rotating visually
with its parent shape. Users can apply the normal inline font, size, color and
other character formatting. Its separate `pastePlainTextOnly` capability keeps
clipboard input textual: shape creation/import retains formatting attributes on
text inserts but drops non-break inline embeds, and paste consumes `text/plain`
before HTML, Markdown, internal-snapshot or file parsing.

持久化语法：`v1|width height|nonzero或evenodd|f:M…L…C…A…Z|s:M…L…`。
`f:` 表示填充路径，`s:` 表示只描边；每条路径必须显式以 `M` 开始，只接受绝对
`M/L/C/A/Z` 命令。它是经过验证的路径数据，不接受 SVG/XML 元素。运行时
`CustomShapeGeometry` 仍为节点对象，坐标继续保留最多三位小数；圆弧不会因存储而
转成贝塞尔近似。旧 JSON 字符串不再读取，也不做自动迁移。

无位移点击或拖回起点不提交，避免生成无效 Undo。`onGeometryCommit()` 与
`normalizeShapeSnapshotProps()` 会省略和当前预设（含 adjustments）一致的覆盖；
恢复预设时通过原有 placement/CRUD 事务写 `customGeometry: null` 删除属性，
撤销可恢复完整路径。预设比较只发生在提交/快照边界，不进入 pointermove。

The exported `CustomShapeGeometry` format owns a separate finite `width/height`
coordinate space and one to eight safe paths. A path accepts only `move`,
`line`, `cubic`, `arc` and `close`, with at most 512 commands and a 64 KiB serialized
ceiling. Use `serializeCustomShapeGeometry()` before writing and
`normalizeCustomShapeGeometry()` when reading external data. Built-in line,
elbow, curved-connector and scribble definitions use
`createDefaultEditableShapeGeometry()` only as an edit projection; old
snapshots stay catalogue-only until a handle gesture actually changes geometry.

The built-in adjustment projection currently covers rounded/single-rounded/
same-side-rounded rectangles, triangle, parallelogram, trapezoid, four
single-direction and two bidirectional block arrows, plus rectangular/rounded
speech bubbles and wedge callouts. These shapes expose one or two yellow round
handles and persist only their named finite numbers (`radius`, `apexX`, `inset`,
`headLength`, `shaftThickness`, `tailX`, `tailY`). Pointer movement is a local
path preview; pointerup writes the complete flat record once. Explicit
`customGeometry` has precedence and suppresses catalogue adjustment handles.
Every remaining built-in Shape definition receives an edit-only projection
from its trusted catalogue path after explicitly entering point-editing mode. The internal converter accepts only the
catalogue's absolute `M/L/H/V/C/S/Q/T/A/Z` subset, converts quadratic and
smooth commands and catalogue arcs to explicit cubic controls, and retains
`evenodd` compound-path fill. The projection is not persisted until the first
changed yellow-node gesture, so untouched snapshots remain path-free. Across
the parameter and explicit path modes, all built-in Shape kinds remain editable.

### 显式顶点编辑与有限参数（未发布）

`ShapeBlockComponent.canEditPoints` 判断当前形状是否可进入顶点模式，
`isEditingPoints` 读取本地模式，`setPointEditing(boolean): boolean` 开关模式并返回是否接受。
只读/锁定形状拒绝进入；退出、切换对象或文字选区、形状类型变化、锁定、销毁均清理活动订阅与未完成预览。
模式不写 Yjs、快照或 Undo；已有 `customGeometry` 始终照常渲染。普通参数点、顶点及曲线控制点在悬停、拖动时使用 `crosshair` 十字准星光标。
参数形状以当前调整后的路径进入顶点编辑，只有实际改变路径后才写原有原子 `customGeometry`。
普通选中不再自动把所有 SVG 节点变为抓点；基础矩形/椭圆没有参数点，复杂形状保留命名参数。

新增有限参数保持目录原始默认轮廓：星形/爆炸形/太阳 `innerRadius`（50 至外半径减 20）；
剪角矩形 `snip`（0–500），剪角加圆角另有 `radius`（0–500）；框架/L 形 `thickness`（40–450）；
圆环 `innerRadius`（60–450）；书签与三种内凹缎带 `notch`（0–450）；
V 形/燕尾/五边形箭头 `headLength`（100–600），前两者另有 `notch`（0 至 min(450, 900-headLength)）。
这些形状一次显示 1–2 个受限调整点，通过原有 `adjustments` 属性、适配器与撤销事务保存。
圆角、三角形、梯形、平行四边形、方向箭头和标注的原参数范围保持。

`ShapeRotateCommit`, `calculateShapeRotation()`, `rotateShapeVector()` and
`normalizeShapeRotation()` are exported for custom shape UI and testing.
Pointer cancel, Escape, window blur and component destruction restore the
pre-gesture transform without writing props.

`ShapeResizerComponent` also accepts optional `resizeCalculator`,
`previewMirror`, `rotationLabel`, `rotatable`, `borderDraggable` and `scaleVariable` inputs. The defaults
preserve shape behavior. Fixed-size editable objects such as WordArt can reuse
the same handles while supplying their own resize policy; enabling
`borderDraggable` adds four invisible edge hit regions without covering the
object's editable interior.

轻编等关闭移动的场景中，`borderDraggable: false` 的共享选框也提供透明的仅选中边缘，复用 `data-bc-object-select-handle`，不授予定位或移动能力；其他模式仍不启用这些命中面。八向缩放抓手始终位于边缘命中层之上，形状顶点编辑会同时隐藏这些边缘与缩放按钮。

`rotatable` 默认 `true`；图片按 `isAbsolute` 绑定，流式布局仅显示八向缩放。
形状、文本框与艺术字的旋转抓手不变。
`resizeStart` 输出本次 `ShapeResizeHandle`，`resizeEnd` 在缩放提交前或取消/销毁时输出一次，
供宿主清理临时外观；两者不覆盖旋转手势，原有 `resizeCommit` 数据不变。

The bundled fixed toolbar creates a shape through
`insertAbsoluteSnapshot()`, so the first persisted state is a direct child of
the root `placement-layout` with the default `over` tier. The nested
`shape-text` editing surface is visually part of the shape: it has no separate
border, outline, shadow, background or block margin.

`scaleVariable` 缺省为 `null`，原有形状/文本框/艺术字路径不变。显式传入无单位 CSS
倍率变量名（如 `--pc-scale`）时，手势开始读取一次基值；角手柄预览按宽度比更新倍率，
边手柄不改变倍率；取消、Escape、失焦和销毁恢复原内联值。调用方负责在
`resizeCommit` 中将尺度与几何写入同一事务。它不代替 `resizeCalculator` 的比例约束。

`ShapeResizerComponent.resizeDisabledReason` 为可选字符串，缺省 `''`；非空时原生禁用
八个尺寸抓手，并将原因写入 `aria-description`，立即取消正在进行的尺寸预览。
清空后恢复调整。它不影响旋转或移动能力；调用方负责呈现原因 Tooltip，组合块已内置。

### 人员块：排版空间与内容尺度

`person-card` 使用形状块同款八向手柄。边手柄独立调整 `width/height`，字号、头像和
间距不变；四角通过 `calculatePersonCardResize` 保持宽高比，并同步修改整体倍率。
几何在 `doc.crud.transact()` 用户事务内交给 `doc.placement.updateObjectGeometry()`，
浮动位置、组合边界和 Undo 跟随同一操作。
天气、日期卡继续使用原有缩放，不继承人员块的排版策略。

`PersonCardModel.props` 新增紧凑的 `PersonCardTypographyProps`：

| 字段 | 含义 | 默认 |
| --- | --- | --- |
| `sc` | 无单位整体倍率，最多两位小数 | 新快照显式存 `1`；缺省代表旧版按宽度推导 |
| `fsr` | 横排字号：`"姓名 部门"` | `15 12` |
| `fsp` | 横排拼音字号：`"姓名 拼音 部门"` | `15 9.5 11` |
| `fsc` | 竖排字号：`"姓名 部门"` | `14 11` |

字号 shorthand 只保留非默认值，`-` 表示该位置使用默认，省略尾部默认项；例如 `fsr:"20"`
只覆盖姓名，`fsr:"- 14"` 只覆盖部门。全部默认时不存该字段，恢复默认通过 `null` 删除。
不存空对象或三种样式完整的默认配置。设计字号最多两位小数；实际字号为设计字号乘 `sc`。
宽高提交取整；面板字号最多一位小数，缩放百分比取整。内部手势保留浮点计算，松手才归一化。

`personCardFonts(style, props)` 返回当前样式的分组字段名、文字角色、默认值和生效值；
`storePersonCardFont(style, props, role, size)` 返回经过默认裁剪与精度收敛的字号更新。
`personCardContentScale(props, legacyScale)` 处理旧数据回退，
`PersonCardRenderComponent.contentScale` 提供当前生效倍率（只读 getter，非持久字段）。

`PersonCardModel.props.dept` 同时控制部门/职务显隐和相对姓名与拼音的位置：
`off` 关闭、`on` 跟随排版（横排及横排拼音默认右侧，竖排默认下方），
`below/right/above` 明确选择下方/右侧/上方。缺省或未知值关闭；没有新增独立位置属性。
旧 `on` 现在按样式使用新默认，需固定原下方外观时显式设置 `below`。没有部门时不留空行。
姓名和拼音始终作为一组；右侧模式空间不足时部门整组移到下一行，长文本自然换行，
长英文必要时断词。三种样式及占位预览共用此规则，不自动改变外框尺寸或字号。
`DEPT_DISPLAY` 新增 `Below` / `Right` / `Above`；`showsDept()` 识别自动及三种明确位置。
`viewOf(person, display?, style?)` 接受 dept 字符串与样式，兼容旧 boolean 参数（true 仍下方，false 关闭），
返回可选 `PersonCardView.dept` 解析后的展示方式。未提供该字段的旧 view 仍将已有 desc 放在下方。
宿主模板配置继续使用 `draft:dept`，建档时物化为同名 props；关闭后不单独保存之前的位置。
高度由用户设置。
卡片不显示溢出提示。切换样式保留倍率与各样式字号覆盖，恢复该样式默认外框（乘倍率并取整）。
恢复字号只删除当前样式的覆盖字段，不重置倍率。

`width/height` 是最终外框尺寸；除以 `sc` 可得缩放前的排版空间。新卡片不再从宽度反推
字号；旧快照缺少 `sc` 时仍按原宽度推导，首次通过手柄或配置面板编辑时固定倍率，不在读取时
批量迁移。新快照的 `sc:1` 具有格式标记含义，不能当冗余默认值删除。

宿主字号控件显示最终字号，写回时除以当前倍率：

```ts
const scale = block.contentScale;
block.updateProps({
  sc: Math.round(scale * 100) / 100,
  ...storePersonCardFont(block.props.style, block.props, 'name', displayedFontSize / scale),
});
// 恢复当前样式字号；不清除其他样式
const key = personCardFonts(block.props.style, block.props)[0].key;
block.updateProps({[key]: null});
```

调试台左侧“人员块排版”提供真实块示例及宽高、倍率、头像、分角色字号控件，直接操作 Yjs
文档。人员样式共用 SCSS 仅用于此块；正文由 `--pc-layout-width:100%` 接收外框宽度，
缩略图未设置此变量时仍使用设计宽度。

### Built-in Editable WordArt Block

> Flat WordArt style props and `WordArtToolbarPlugin` examples in this
> historical subsection were removed; use `textFrame`/`textStyle` and
> `ObjectFormatToolbarPlugin`.

The built-in `word-art` flavour is an `editable` block, not a container. Its
text is stored directly in the block's Y.Text and participates in the normal
Input/IME, collaboration and undo path; it never creates a `shape-text` child.
Register the Schema and object toolbar together:

```typescript
import { ObjectFormatToolbarPlugin, WordArtBlockSchema } from "@ccc/blockcraft";

const schemas = new SchemaManager([
  // ...
  WordArtBlockSchema,
  PlacementLayoutBlockSchema,
]);

const plugins = [
  // ...
  new ObjectFormatToolbarPlugin(),
  new ObjectDragPlugin(),
];
```

`WordArtBlockSchema.createSnapshot(text?, props?)` defaults to `艺术字`.
`WordArtBlockProps` 保存固定几何及上述独立文字小组；不持久化结构化 `textFrame/textStyle`。
`normalizeWordArtProps()` clamps external values and
`resolveWordArtPresentation()` resolves portable CSS without accepting raw CSS
expressions. The bundled catalog contains 16 `WORD_ART_PRESETS`, 10 safe
`WORD_ART_FONT_OPTIONS` and 19 allowlisted `ObjectTextTransform` values;
`getWordArtPreset()` and `wordArtPresentationToInlineStyle()` are public.

The interaction is object/edit dual-state. Clicking text or blank space enters
its direct text surface; normal clicks inside an active editor keep native
caret placement. `selectionInteraction` declares `editingBoundary: 'always'`
and `escapeToFrame: 'always'`, so core Selection owns Enter into editing and
Escape back to whole-object selection. Whole-object hover or internal focus
reveals the shared thin frame and lightweight corner buttons; clicking or
keyboard-activating a corner selects the object, while the entry edges retain
object movement without intercepting the editable text surface. Whole-object
selection applies the existing `.word-art-block--object-selected` chrome hook,
which alone exposes the
resizer and object toolbar; text editing shows neither. Object movement also
remains available from the four invisible selected-border hit regions. The
bundled fixed toolbar inserts an absolute `over` WordArt near the saved
selection. Its **插入艺术字** control is a scrollable 16-card visual preset dropdown;
choosing a card applies that preset while creating the default `艺术字`,
navigates to its mounted view and selects all text. The unified object rail
exposes layout, size, text fill/outline/effects, typography, Transform, stack
order and deletion. Its range controls
share the shape toolbar's track, thumb and keyboard-focus treatment.

The eight handles and rotation control reuse `ShapeResizerComponent`. Corners
scale width, height and font size proportionally; left/right handles change
width for text reflow; top/bottom handles change height. Pointer preview stays
DOM-only and one `updateProps()` write is committed on release. WordArt
supports the same **上下型 / 衬于文字下方 / 浮于文字上方** placement states
as shapes and has no inline representation.

Do not assign `this.props.foo = ...`, mutate `this.meta`, or write raw
`Y.Text`/`Y.Map` from a custom Block/Plugin. Use `updateProps()`, guarded inline
methods, `DocChain`, or `DocCRUD`; these are the enforcement boundary for block
readonly. To control the persistent lock itself, call
`doc.setBlockReadonly(blockOrId, boolean)` rather than `updateMeta()`.
The explicit lock owner is persisted as `meta.lock?: string`; the host supplies
`DocConfig.currentUserId`, and only that owner or `canUnlockBlock` override can
remove it. Legacy `meta.readonly` is not interpreted.

Block readonly is inherited. A locked container protects all descendants, and
an unlocked ancestor containing a locked descendant cannot be deleted or moved.
Readonly blocks remain selectable/copyable and may keep read-only interactions
such as links, previews and downloads. Root cannot be persistently locked.

> **Gap-space behavior**: Eligible non-leaf void/container blocks dynamically
> receive direct before/after zero-width gap spaces so a caret can land beside
> them. The root `placement-layout` and its structurally absolute children
> never receive those gaps. A mounted object removes them when it
> enters absolute placement and restores them when it returns to relative flow.
> `SelectionManager` also degrades stale disallowed gap snapshots to a
> whole-block selection. See `createBlockGapSpace()` in `framework/utils/` and
> `BlockPlacementManager.allowsGapCursor()`.

## EditableBlockComponent Additional API

```typescript
// ── Inline state ──
this.yText                                       // Y.Text (canonical inline content)
this.runtime                                     // InlineRuntime (Blot tree + mapper)
this.containerElement                            // HTMLElement (.bc-inline-container)
this.textLength                                  // number (yText.length)
this.textDeltas()                                // DeltaInsert[] (yText.toDelta())

// ── Inline mutations (write directly to yText) ──
this.insertText(index, text, attrs?)              // throws on effective readonly
this.deleteText(index, length?)                   // throws on effective readonly
this.replaceText(index, length, text?, attrs?)    // throws on effective readonly
this.formatText(index, length, attrs)             // throws on effective readonly
this.applyDeltaOperations(delta)                  // throws on effective readonly

// ── Render ──
this.rerender()                                  // Force runtime.render(textDeltas())

// ── Cursor / selection inside this block ──
this.setInlineRange(index, length = 0): Range    // Returns the DOM Range applied

// ── Config ──
this.plainTextOnly = true                        // Disables rich formatting (for code blocks)

// ── Events ──
this.onTextChange  // Subject<{ op: DeltaOperation[]; tr: Y.Transaction }>
```

> **Heading is a prop, not a block type**. The "heading" levels (h1, h2, h3) are stored as `props.heading` on `paragraph` blocks and exposed via the `[attr.data-heading]` host binding on `EditableBlockComponent`. There is no separate `heading` flavour. To toggle: `paragraphBlock.updateProps({ heading: 1 })`.

## DocChain: Block Operations

### Template-authoring draft props

BlockCraft ships `weather`, `date-card`, and `person-card` as canonical void
blocks. Do not create parallel `template-*` schemas. A host that edits reusable
templates stores unresolved author choices under namespaced instance meta with
`draftPropMetaKey(key)` (for example `draft:style`) and may pass those values in
`InternalDragData` as `initMeta`. The built-in dynamic blocks project declared
draft keys for presentation without mutating their real props.

When a host creates a normal document from a template it owns the materializing
transition: resolve every draft value, write the result to the corresponding
real prop, and remove the consumed `draft:*` meta. Geometry and placement remain
real props in both states. Normal documents should never retain template draft
meta.

Use `DOC_WEATHER_SERVICE_TOKEN` to provide a host `DocWeatherService` without
coupling BlockCraft to application weather clients. The block resolves this
service from `doc.injector`, matching the bookmark block's link-preview service
boundary. `query()` receives no argument for the live anchor and
`{ date: 'YYYY-MM-DD' }` for a fixed document-day anchor. Fixed-date results are
asynchronously written to `props.frozen` through a no-Undo Yjs transaction when
the block is writable; live results are never persisted.

### 天气布局与色调

`WeatherModel.props` 新增可选展示属性，`date/frozen` 和宿主天气查询契约保持不变。
旧数据省略 `style/palette` 时仍显示 160×42 的经典紧凑样式及原近黑字色。
`WEATHER_STYLES` 通过现有 `MaterialStyleSet` 注册 `classic / inline / ruled / sidebar / card / stack / ledger`；
新布局默认跟随文档字色、透明底色，换布局会重置为该档固定宽高，等比缩放仍只写几何属性。

| 属性 | 值与语义 |
|---|---|
| `style` | `classic`（默认）、`inline` 行内组合、`ruled` 双线横栏、`sidebar` 侧线标记、`card` 基础信息卡、`stack` 纵向组合、`ledger` 气象分栏 |
| `palette` | `document / ink / blue / green / clay / dark`；省略保留旧经典配色，新布局跟随文档 |
| `fg / accent / line / bg` | 文字、强调、线条、背景 CSS 色；显式值覆盖色调，`null` 清除覆盖，`transparent` 是有效背景值 |
| `iconMode` | `original`（默认）/ `mono`（随强调色）；保留原有天气图形 |
| `range` | `on`（默认）/ `off`；经典紧凑始终不显示高低温，其他布局隐藏时保持固定框 |
| `bw / bc` | 既有外框线型与颜色，保持原契约；`line` 控制新增布局内部线条 |

渲染变量在 `.tpl-weather-chip` 及其内层使用 `--wt-fg / --wt-accent / --wt-line / --wt-bg`；
`--u` 仍由固定宽度推导。天气展示组件没有请求与模型写入；色调、高低温或图标变化不重设尺寸。
默认编辑器通过 `MaterialToolbarPlugin` 在天气块选中时提供块外工具栏；自定义 Doc 可按需注册。仅需天气的宿主仍可使用 `WeatherToolbarPlugin`，两者不要重复装配。
宿主可复用 `WEATHER_DISPLAY_CONFIGS` 作为物料 `displayConfigs`，或嵌入
`WeatherSettingsComponent` 并传入 `block`。面板先本地预览，点应用时把改过的字段作为一次事务提交，
模板态写入 `draft:*`（清空使用空串覆盖），普通文档写 props；取消不写入。组件发出 `apply/cancel`
供浮层宿主关闭，并在提交前检查只读和块存活状态。使用 `weatherPalettePatch(id)` 可在同一事务中
切换色调并清除 `fg/accent/line/bg` 覆盖；随后可单独设置透明底色。只改 `palette` 则保留显式覆盖。

```typescript
// 原有天气块无需迁移。主动启用新样式：
block.doc.crud.transact(() => block.updateProps({style: 'ledger', ...weatherPalettePatch('blue')}));
// 宿主面板原来的 fg/bw/bc 配置可替换成完整清单：
displayConfigs: WEATHER_DISPLAY_CONFIGS
```

模型快照与私有 HTML/Markdown 适配继续保留展示 props；通用可移植导出仍遵循原有天气文本占位契约。
导出完整视觉时使用已渲染的只读文档/打印路径。宿主升级包与接入其专属物料面板是独立步骤。

`DocChain` is the fluent transaction builder. Each method enqueues a step; `run()` commits everything in a single Yjs transaction. Async tasks can be interleaved with `.task()`.

```typescript
// Insert relative to an existing block (parent inferred)
doc
  .chain()
  .insertAfter(existingBlock, "my-block", ...params)
  .run();
doc.chain().insertBefore(existingBlock, "paragraph", "Hello").run();

// Insert at a specific child index inside a parent
doc
  .chain()
  .insert(parentId, index, "my-block", ...params)
  .run();

// Insert pre-built snapshots (no schema params)
doc.chain().insertSnapshots(parentId, index, [snapshotA, snapshotB]).run();

// Replace a block
doc
  .chain()
  .replaceWith(blockId, "my-block", ...params)
  .run();

// Delete
doc.chain().deleteById(blockId).run();

// Cursor positioning (queued, runs after the mutations land)
doc
  .chain()
  .insertAfter(block, "paragraph", "New paragraph")
  .setCursorAtBlock(newBlockId, true) // atStart
  .run();

// Custom async work between steps
doc
  .chain()
  .insertAfter(block, "paragraph", "New paragraph")
  .task(async (ctx) => {
    await fetchSomething();
  })
  .setCursorAtBlock(newBlockId, false)
  .run();
```

> Always prefer `DocChain` over calling `doc.crud` directly. The chain handles transaction grouping, undo history boundaries, and cursor restoration in one place.

## 表格展开视图（未发布）

表格与 Mermaid 共同接入 `BLOCK_EXPANSION_HOST`；宿主可统一内容区边界、顶层投影、Esc/输入法守卫及焦点恢复。未配置时继续使用原有视口全屏控制器，原 `toggleFullscreen/setFullscreen/isFullscreen/isFullscreen$` 与缩放方法兼容。

表格展开后保留顶部结构工具栏（行列插入/删除、合并、颜色/对齐、列宽）与底部缩放栏（缩小、百分比重置、放大、适合宽度、收起），由表格内容区同时承载横纵滚动；小表格安全居中，大表格可从起点滚动。适合宽度按实际展开内容区计算。整表 controller 与末尾添加行/列的加号入口暂时隐藏，行列抓手与原权限继续生效。顶部结构工具栏复用普通态的命令和设置组件，展开态仅渲染这一份，普通态仍按选区定位 CDK 浮层。进入前保留普通流分页几何，展开期间暂停分页投影；退出恢复。视图状态不写 Yjs、不进历史；活动块持有虚拟化 lease，宿主投影在 detach/destroy 时释放。进入表格展开时清理落在原文外部的选区与浮动工具，保留表内有效选区。普通态与展开态均不再使用衬底坐标回捞；内部对象仍可通过真实命中或已有显式模型选区操作。

## Built-in Mermaid Fullscreen View

The built-in `mermaid` container always shows a fullscreen button in its header.
Its Schema creates one `mermaid-textarea` editable child from the Mermaid source
and declares `metadata.includeChildren: ['mermaid-textarea']`; hosts and
model-first operations should create the outer `mermaid` block rather than
inserting `mermaid-textarea` directly under the document root.
Fullscreen is an in-place viewport projection: the Mermaid host stays in its
Angular-owned DOM tree, and the `mermaid-textarea` child remains the same Y.Text
editing surface. Source input, IME, selection, collaboration, Undo/Redo, mode
switching, SVG export and preview rendering therefore continue through their
normal paths.

- The `text`, `graph` and side-by-side `default` modes all fill the available
  fullscreen content area; each visible pane owns its own scrolling.
- Escape exits fullscreen, except while an IME composition is active. The
  header button changes to an explicit exit action while fullscreen is active.
- Readonly Mermaid blocks can enter fullscreen for preview, while their source
  remains protected by the existing readonly policy.
- Fullscreen state is local view state. It is not written to Yjs, does not enter
  Undo history, and is not restored after reopening a document.
- Table and Mermaid blocks share one internal fullscreen owner, so entering one
  exits any other active fullscreen block. The active block holds a targeted
  virtualization view lease until exit.
- The controller temporarily locks every scrollable ancestor on the active
  block's DOM path, including host-app containers outside BlockCraft, and
  restores their exact overflow declarations and scroll offsets on exit. This
  prevents Safari from painting an outer scrollbar above the fixed surface.
- Mermaid keeps its existing graph-only `+` / `-` controls. In fullscreen it
  consumes Ctrl/Cmd + wheel without changing graph scale, preventing the host
  document zoom shortcut from running underneath the active block.
- Clicking the rendered graph does not open the separate image-preview viewer
  while Mermaid is already fullscreen; normal-flow preview behavior is unchanged.

The implementation reuses the existing `is-fullscreen` host class and the
compatibility body/isolation classes used by table fullscreen. These classes
are BlockCraft-owned implementation details; integrations should invoke the
built-in button rather than persisting or toggling them directly.

## Selection Scope (Schema field)

Container-like blocks can declare how their descendants participate in
cross-parent selection via `metadata.selectionScope`. Use one static scope when
placement does not affect the editing domain:

```typescript
metadata: {
  // ...
  selectionScope: 'container',
}
```

Placement-capable Blocks can instead resolve the scope structurally:

```typescript
metadata: {
  selectionScope: {
    relative: 'transparent',
    absolute: 'container',
  },
}
```

Supported values:

| Value                   | Meaning                                                                             |
| ----------------------- | ----------------------------------------------------------------------------------- |
| `document`              | Top-level document scope; normally only `root` declares this.                       |
| `table`                 | Closed table scope. Descendants share one table selection domain.                   |
| `columns`               | Layout scope whose child columns are transparent to text selection.                 |
| `container`             | Closed generic container scope such as callout/highlight or an absolute text box.   |
| `transparent` / omitted | This block does not create a scope; descendants inherit the nearest ancestor scope. |

Built-in declarations:

| Flavour                        | `selectionScope`                             |
| ------------------------------ | -------------------------------------------- |
| `root`                         | `document`                                   |
| `table`                        | `table`                                      |
| `columns`                      | `columns`                                    |
| `callout`                      | `container`                                  |
| `text-box`                     | relative `transparent`; absolute `container` |
| `mermaid` / `mermaid-textarea` | `transparent`                                |

`SelectionManager` reads this field through the registered schema. Do not add
flavour-specific checks in input, toolbar, or selection-class code; derive
behavior from the resolved scope / `SelectionScopePolicy` instead.
Cmd/Ctrl+A follows the resolved scope. In a `container` scope the first press
selects the scope block's complete child boundary range; repeated presses stay
there when it is an absolute object. A relative text box resolves as
`transparent`, so the first press selects the active editable child and later
presses follow the ordinary parent/document ladder, exactly like Mermaid text.

## Selection Interaction (Schema field)

`selectionScope` defines a text range domain; it does not make the container
frame an object-selection target. A Block that needs a selectable frame around
otherwise normal editable descendants declares the independent interaction:

```typescript
metadata: {
  selectionInteraction: {
    frame: 'selectable',
    escapeToFrame: 'always',
    editingBoundary: 'absolute',
  },
}
```

`frame: 'selectable'` makes the Block host itself selectable. A frame whose
visible border is rendered by a descendant (for example an SVG path) marks the
precise hit region with `data-bc-selection-interaction-frame`; unmarked wrapper
and editable descendants remain native. `editingBoundary` independently enables
Enter/direct-frame double-click entry either `always` or only in `absolute`
placement. `escapeToFrame` uses the same values but controls only Escape from a
direct editable child back to whole-frame selection. When omitted, Escape keeps
following `editingBoundary` for backward compatibility:

- direct non-descendant frame click → whole-block selection;
- while the editing boundary is active, Enter or direct-frame double-click →
  first editable descendant;
- while `escapeToFrame` is active, Escape from a direct editable child →
  whole-block selection;
- descendant pointer/text/IME/Ctrl/Cmd+A → normal Selection/Input handling.

```html
<path data-bc-selection-interaction-frame></path>
```

The framework resolves all placement-aware capabilities through the Placement
domain; Selection and plugins must not inspect flavour. Relative text boxes use
the same transparent entry/editing behavior as Mermaid, while
`escapeToFrame: 'always'` still provides a direct object-selection path.
Absolute text boxes are closed and capped. Interactive frame controls can add
`data-bc-selection-interaction-ignore` so Selection does not consume their
pointer gesture. The shared `bc-object-corner-controls` uses that opt-out:
corner buttons select through the model, while the marked entry edges delegate
movement to the existing object-drag path. `text-box` declares the
placement-aware capability; `callout`
deliberately has no selectable-frame interaction even though it uses a static
`selectionScope: 'container'`.

## Plain-Text Formatting Capability (Schema field)

Editable flavours that prohibit rich formatting must declare the capability in
both their view class and schema:

```typescript
export class MySourceBlock extends EditableBlockComponent<MySourceModel> {
  override plainTextOnly = true;
}

export const MySourceSchema: IBlockSchemaOptions<MySourceModel> = {
  // ...
  metadata: {
    version: 1,
    label: "Source",
    plainTextOnly: true,
  },
};
```

The component property governs mounted rendering. The optional
`metadata.plainTextOnly` field is the model-only capability used by
`doc.isPlainTextBlock(blockId)`, fixed/floating toolbar eligibility, and
`TextToolbarHelper` while the block is outside the virtual viewport. Formatting
writes use readonly-guarded `doc.crud.formatText(blockId, index, length, attrs)`;
do not resolve a ComponentRef solely to mutate an offscreen `Y.Text`.

When a block should remain manually formattable but paste must never import
HTML, Markdown, internal snapshots, files or their inline attributes, declare
the independent Schema capability:

```typescript
metadata: {
  pastePlainTextOnly: true,
}
```

`pastePlainTextOnly` affects only clipboard ingestion. It does not make the
block `plainTextOnly`, so fixed/floating formatting commands remain available.
The built-in `shape-text` block uses this split contract.

富文本段落对齐持久化为 `textAlign?: 'center' | 'right' | 'justify' | 'distributed'`；缺省保持原有左对齐。
`justify` 两端对齐，段末及软换行前的行不拉伸；`distributed` 包括末行也拉伸。
`paragraphAlignmentStyles()` 从 `framework/block-std/typography` 导出，统一映射
`textAlign/textAlignLast/textJustify`；不要把 `distributed` 直接写为 CSS `text-align`。
EditableBlockComponent 通过 `data-bc-text-align` 标记两种新模式；列表只在新模式下让文字区占满剩余宽度。
行内嵌入节点保持原子内容和尺寸，代码／Mermaid／WordArt 的专属排版不启用段落新模式。
分散对齐以原生 CSS 实现：不支持 `text-justify: inter-character` 的引擎仍撑满末行，
但英文可能按词而不是逐字符分配空隙。普通左／中／右对齐不变。

Editable rich-text blocks accept compact text typography props; flow blocks of
any node type can store the spacing props:

| Prop  | Unit / range     | Meaning                                                |
| ----- | ---------------- | ------------------------------------------------------ |
| `fs` | CSS px, `0.1..4096` | Fixed paragraph base; missing/null inherits semantic defaults |
| `pfs` | ratio, `0.5..3`  | Paragraph base font scale; missing/`null` inherits `1` |
| `lh`  | unitless, `1..3` | Paragraph line-height ratio; missing inherits the root |
| `psb` | pt, `0..240`     | Space before a flow block                              |
| `psa` | pt, `0..240`     | Space after a flow block; missing inherits `--bc-segments-gap` |

Adjacent block spacing is one physical gap: `max(previous.psa,
next.psb)`. The first child's `psb` becomes leading block padding and an
explicit final `psa` remains visible. Absolute objects do not use flow spacing.
This avoids margin collapse differences and keeps
pagination's `border-box + margin-bottom` stride authoritative. Use the shared
`normalizeParagraphSpacing()` and `paragraphPointsToCss/Pixels()` rather than
writing unbounded values or assuming `1pt === 1px`.

`pfs` scales the editable host rather than only its inline text container, so
ordered markers, bullet prefixes and todo controls inherit the same size. The
effective text scale is `pfs × t:fs`; heading scale multiplies that paragraph
base. Use `normalizeParagraphFontScale()` and omit neutral `1` as `null`.
`TextToolbarHelper.formatTypography({fontScale}, selection)` decides ownership
from model offsets: complete blocks write `pfs` and clear their stale inline
size, partial ranges write `t:fs`, and a collapsed caret updates pending insert
attrs only. Existing inline-only documents are not migrated automatically.

固定 px 与倍率独立存储：段落 `fs` 为基础 px、`pfs` 为段落倍率；行内 `t:px`
覆盖基础 px、`t:fs` 为行内倍率。固定字号不自动移除倍率。未设置固定 px 时，
文档默认、标题与 caption 的原有字号语义继续生效；显式段落 `fs` 覆盖标题默认字号，
但保留 `heading` 语义。有效字号为 `(t:px ?? 段落基础字号) × pfs × t:fs`。

- `TextToolbarHelper.getFontSizePixels(selection?)`：返回所选文字的实际逻辑 CSS px；
  大小不同返回 `undefined`，包含 caret 的 pending attrs。
- `formatFontSizePixels(px | null, selection?)`：产品输入范围 `1..512px`；反算基础值以
  保留 `pfs/t:fs`。整段设置 `fs`，不同倍率的 run 以 `t:px` 补偿；局部写入 `t:px`，
  caret 仅更新待输入属性。`null` 清除固定 px 并保留倍率。基础值允许六位小数，
  用 `normalizeFontSizePixels()` 校验；不要将旧 `t:fs` 重新解释为 px。
- `formatFontScale(scale | null, selection?)`：高级设置仅修改本层倍率，保留固定 px
  和另一层倍率。整段写 `pfs`，局部／caret 写 `t:fs`。
- 原 `formatTypography({fontScale})` 兼容保留整段清除行内倍率的旧规则；新高级 UI
  使用 `formatFontScale()`，外部调用方自行选择所需语义。

领域职责：模型只声明数字字段；typography 负责校验和共享计算／CSS 投影；
`TextToolbarHelper` 按 Selection 模型划分目标并经 DocCRUD 事务写入；编辑器、
Snapshot Viewer、HTML Adapter 和高度估算复用规则，不从 DOM 回写字号。
Agent 的 editable Block capability 允许创建／更新基础 `fs`，行内 Delta 校验接受 `t:px`；
直接字段操作写的是基础 px，实际字号需求仍须按倍率反算。
工具栏在选区或相关模型事实变更后刷新；不扫描无关内容，也不在渲染 getter 中测量布局。
虚拟表格保持原有有界采样和不物化行内 Delta 的估算路径。

`TextToolbarHelper.updateBlockProps({...})` applies these props across the
model-owned covered block IDs in one Yjs transaction, including unmounted
middle blocks; plain-text-only/non-editable blocks are skipped. Changes to a
following paragraph's `psb` also invalidate the preceding mounted sibling,
because that sibling owns the effective physical gap.
When a container is selected as a whole block, `TextToolbarHelper` expands its
nested children before applying text and paragraph formatting. Only eligible
editable descendants receive heading, alignment, line-height, typography and
inline style changes; the container's own props are left intact. Non-text
descendants do not receive text styles; the paragraph dialog's separate
before/after spacing rule targets directly covered flow blocks, including a
selected non-editable container itself. A pure object selection exposes only
before/after spacing. Font scale
on a complete editable descendant writes its paragraph `pfs`.
Table-cell rectangle selections use the table model's visible master cells as
format roots, so merged cells are handled once and unselected/hidden cells do
not receive formatting.

## Ordered Block Marker Library

The built-in `ordered` block separates counter state from marker presentation:

```typescript
interface OrderedBlockModel {
  props: {
    order: number;
    start?: number | null;
    ms?: OrderedMarkerStyleId | null;
  } & IEditableBlockProps;
}
```

`order` / `start` remain owned by `OrderedBlockPlugin`. Compact `ms` is only a
presentation preset. Missing, `null`, or an unknown value renders through the
legacy `depth` cycle, so stored documents retain their old appearance. New
list items inherit a valid marker preset from the source props or the existing
automatic-numbering group, but never inherit `order` or `start`.

The exported `ORDERED_MARKER_STYLES` catalog contains 12 presets. Render with
`resolveOrderedMarker(order, depth, ms)`; it returns `{text,
enclosure}`. `ms` persists a stable two-character ID (`n1..n5`, `a1..a2`,
`r1..r2`, `c1..c2`, or `o1`). `o1` returns a plain number plus `enclosure:
'circle'`, and the theme owns the circle geometry. Do not substitute Unicode
circled-number glyphs because their coverage ends early and varies by font.

`resolveOrderedMarkerGroupIds()` and `applyOrderedMarkerStyle()` operate only
on stable IDs through `BlockModelGraph` / `DocCRUD`. A marker group is the same
counter segment used by automatic numbering: it matches the anchor
`depth + heading`, crosses same-level ordinary paragraphs, and stops at the
counter's structural-pruning boundary or the next explicit positive `start`.

## Block Instance Metadata

BlockCraft exposes a small, generic instance-metadata contract for editable
placeholders and container direct-child constraints:

```typescript
interface IBaseMetadata {
  plh?: string;
  plhMode?: "focused" | "always";
  incl?: string[];
  excl?: string[];
}
```

`incl` / `excl` are intentionally abbreviated persistent keys. A Schema must
explicitly opt a non-editable container into instance child constraints:

```typescript
metadata: {
  // The Schema remains the immutable upper bound.
  includeChildren: ['paragraph', 'image', 'callout'],
  excludeChildren: ['table-*'],
  instanceMeta: {
    childConstraints: true,
  },
  allowEmptyChildren: true,
}
```

- Editable blocks support `plh` and `plhMode` without a Schema opt-in.
- Non-editable containers do not render placeholder metadata. A content region
  should persist `plh` / `plhMode` on an empty editable child.
- `incl` / `excl` are interpreted only when
  `instanceMeta.childConstraints: true`.
- `allowEmptyChildren: true` preserves an empty container when its final child
  is deleted.
- Persisted `incl` / `excl` on a Schema that did not opt in are inert. The
  built-in `table-cell`, `column`, and `callout` Schemas do not opt in.

Instance metadata can narrow but never widen the Schema contract. `excl` wins
over `incl`; an explicitly empty `incl` allows no direct child. Patterns use
the existing Schema syntax (`*`, `table-*`, `*-embed`), and malformed rules
fail closed.

Use `doc.canInsertChild(parentId, childFlavour)` for menus and drag/drop.
`DocCRUD` enforces the same rule for insert, move and replace. The bundled
`render-unit` block is the generic container for host-defined content regions;
it opts into child constraints and uses the iconfont class
`bc_icon bc_erjidaohang_caogaoxiang`. Template hosts should create it together
with an empty editable child that owns any persistent placeholder. Its optional
`backColor` / `borderColor` and `BlockSurfaceProps` style the region shell and
inset its content; child blocks keep their own appearance props.

## Editable Block Placeholder (Schema and instance fields)

Editable blocks declare a placeholder via `metadata.placeholder` on their
schema. The text is rendered by `PlaceholderPlugin` at runtime — see
`blockcraft-plugins-util.md` → "PlaceholderPlugin" for the rendering /
override APIs. A particular block can override the flavour-level configuration
with persistent `meta.plh`.

```typescript
import { BlockPlaceholderConfig } from "../../framework";

// String form — one placeholder for all states:
metadata: {
  // ...
  placeholder: '列表项',
}

// Object form — separate text per heading level on paragraph:
metadata: {
  // ...
  placeholder: {
    default: '输入"/"呼出菜单',
    heading: { 1: '一级标题', 2: '二级标题', 3: '三级标题' },
  },
}
```

### Per-block override

`IBaseMetadata.plh?: string` is the instance-level field. It persists through
Yjs and Snapshot import/export:

```typescript
// Set before insertion.
const snapshot = ParagraphBlockSchema.createSnapshot();
snapshot.meta.plh = "请输入摘要";
snapshot.meta.plhMode = "always";

// Update an existing mounted block.
block.updateMeta({ plh: "请输入摘要" });
block.updateMeta({ plhMode: "always" });
block.updateMeta({ plhMode: "focused" });
block.updateMeta({ plh: "" }); // Explicitly disable this block's placeholder.
block.updateMeta({ plh: null }); // Delete the key and restore fallback resolution.
```

`updateMeta()` accepts `null` as a deletion command for any metadata key; it
does not persist the null value. Once a Snapshot has been inserted, do not
assign `block.meta.plh` directly.

`meta.plh` deliberately accepts only a string. It does not duplicate the
Schema's heading map: when `plh` is absent, the existing Schema configuration
still resolves against `props.heading`.

**Plugin resolution order**:

1. Valid string `block.meta.plh` (`''` explicitly disables).
2. `PlaceholderPluginOptions.overrides[flavour]`.
3. `schema.metadata.placeholder`.
4. No placeholder.

Malformed persisted non-string `plh` values are ignored and fall through
without throwing or rewriting the document.

`plhMode` omitted (or `'focused'`) preserves focused-only behavior.
`'always'` 在块语义为空且未获得同块文本选区时显示非空的实例 `plh`；
聚焦该块时隐藏，失焦后仍为空则恢复。只读模式和无编辑焦点的快照预览仍可显示提示。

**Resolution rules** (`resolvePlaceholderText` pure helper, exported from
`framework/block-std/schema/block-schema.ts`):

| Config                                   | `props.heading` | Result                            |
| ---------------------------------------- | --------------- | --------------------------------- |
| `undefined`                              | any             | `''` (not rendered)               |
| `'foo'`                                  | any             | `'foo'`                           |
| `{ default: 'A' }`                       | undefined       | `'A'`                             |
| `{ default: 'A' }`                       | 1               | `'A'` (no matching heading entry) |
| `{ default: 'A', heading: { 1: 'H1' } }` | 1               | `'H1'`                            |
| `{ default: 'A', heading: { 1: 'H1' } }` | 2               | `'A'` (fallback to default)       |
| `{ heading: { 1: 'H1' } }`               | undefined       | `''` (no default)                 |

**Built-in defaults** (configured on shipped schemas):

| Flavour              | placeholder                                                                                |
| -------------------- | ------------------------------------------------------------------------------------------ |
| `paragraph`          | `{ default: '输入"/"呼出菜单', heading: { 1: '一级标题', 2: '二级标题', 3: '三级标题' } }` |
| `bullet` / `ordered` | `'列表项'`                                                                                 |
| `todo`               | `'待办事项'`                                                                               |
| `blockquote`         | _none_ by default; an instance `meta.plh` can show a placeholder alongside its left rule   |

`PlaceholderPlugin` targets `.bc-placeholder-target::before` on editable
blocks. Do not claim `::before` on the same target; place decorative chrome on
the host or a sibling.

> Without `PlaceholderPlugin` in the `DocConfig.plugins` array, the schema
> field is inert — nothing is rendered. The plugin is part of the default
> editor preset, so host apps usually do not need to wire it manually.

## Checklist

- [ ] Model interface extends `EditableBlockNative` or `NoEditableBlockNative`
- [ ] Schema has correct `flavour`, `nodeType`, `component`, `createSnapshot`
- [ ] Component extends correct base class
- [ ] Component uses `ChangeDetectionStrategy.OnPush`, omits redundant `standalone: true`, uses `host: {}` (no `@HostBinding`/`@HostListener`), and prefers `inject()` + Signal APIs (`input`, `output`, `viewChild`)
- [ ] Selector follows pattern: `elementTag.flavour-name-block`
- [ ] Void blocks: `contenteditable="false"` on content
- [ ] Editable blocks: empty template + `[class.edit-container]` host binding
- [ ] Container blocks: `children-render-container` div in template
- [ ] Global type declarations in `declare global { namespace BlockCraft { ... } }`
- [ ] Schema exported from `blocks/index.ts`
- [ ] Schema added to `SchemaManager` constructor
- [ ] Visual blocks that need free positioning extend `IBlockProps` and declare `metadata.placement`
- [ ] Styles added in `themes/blocks/` if needed

## Mermaid 全屏双向编辑

Mermaid 保持 `mermaid` 容器与 `mermaid-textarea` 子块结构。源码仍是唯一持久数据；普通模式使用现有 SVG 预览，全屏可写模式才动态加载 `@visimer/core` / `@visimer/dom` 1.1.2。

- `mermaid-visual-session.ts` 是块内部适配层，不是公开包 API。图形操作按文本区间增量修改，通过 `replaceText` 与同一个 DocCRUD 事务写入；撤销/重做归 DocUndoManager。
- 退出全屏前提交未到防抖时间的标签输入，并销毁交互实例。只读、销毁或源码外部更新不回写过期输入；外部更新会取消旧的图形标签会话。
- 原源码编辑器、快照结构和 Markdown 导入导出保持原样。可视化编辑能力取决于上游支持的图表类型；不支持的语法仍可从源码编辑。
- 适配层使用文档已有 Mermaid 配置，禁止画布重新初始化全局 Mermaid 配置。普通预览与全屏画布不能同时负责渲染。

全屏交接保留上一次成功 SVG：普通渲染不向 Mermaid 提供可见容器，只有成功且源码仍匹配时才替换。全屏画布首次成功前保留普通预览；退出先转移原始 SVG，再释放实例。可见性恢复即重新检查预览，不依赖显示模式变化。

协同边界：没有节点锁，同一标签同时修改按 Yjs 文本合并；远端更新到来时取消旧的未提交标签输入并提示。销毁后的异步渲染结果必须按 mount 代次拒绝，避免上游重新创建 Observer。

## 有序列表默认跨段续号

`OrderedBlockPlugin` 默认让同父容器、同缩进和标题级别的列表连续编号，可跨同层或更深的非有序块。
普通标题不截断；更浅缩进、相关有序标题边界和显式正数 `start` 仍划分计数。
`OrderedBlockModel.props.continuePrevious?: boolean` 保留存储兼容性；缺省/false/true 均不阻止默认续号。
菜单“继续编号”写入 `{start: 0, continuePrevious: true}` 以清除重启值，
“重新编号”写入 `{start: 1, continuePrevious: false}`。要保留某段从 1 开始，显式设置 `start: 1`。
编号样式分组沿用同一边界；新建后继项不继承计数状态。
HTML/Markdown 使用输出编号表达结果，不承诺保留动态跨段接续意图。


## 日期卡片：字体与分样式字号

`DateCardModel.props.ff` 使用公共 `TYPOGRAPHY_FONT_FAMILIES` 的字体 ID；缺省跟随文档。
`DateCardTypographyProps` 的可选字段 `fsCalendar/fsSquare/fsBanner/fsMinibar/fsTicket/fsStamp/fsFlip`
与 `fsMasthead/fsBookmark/fsSplit/fsPill/fsRail`
分别保存对应样式的三个字号，顺序为日号、主行、副行。单位是未缩放的设计像素；
`DateCardRenderComponent.contentScale` 用于显示字号与设计字号之间的换算。

- `dateCardFonts(style, props, format?)` 返回 `role/key/label/size/fallback/visible`。
  `visible` 仅用于面板显隐，格式切换不删除隐藏行设置。
- `storeDateCardFont(style, props, role, size)` 生成 `updateProps()` 补丁；默认值用 `-` 占位，
  删除尾部默认值，整档恢复默认返回 `{[key]: null}`。不跨样式覆写。
- `DATE_CARD_FONT_KEYS` 列出全部字段，宿主的模板配置目录应声明为内部、可省略默认值的配置。
- 普通文档通过 transaction + `updateProps()` 写入；模板宿主写 `draft:ff` / `draft:<字号字段>`，
  建档时转为正式 props。若已有正式字号，恢复模板默认须写空字符串覆盖，避免移除 draft 后重新继承旧值。
- 日期卡模板负责将字体和 `--dc-font-day/primary/secondary` 投影到内壳；全部样式复用原 `--u`
  等比缩放。未设置的文档保持原字号、字重、几何与颜色。

```ts
const patch = storeDateCardFont(block.props.style, block.props, 'day', displaySize / block.contentScale)
doc.crud.transact(() => block.updateProps(patch))
```

`DATE_CARD_STYLES` 在原七种之后追加 `masthead`（报头）、`bookmark`（页边签）、
`split`（对开日期）、`pill`（胶囊）、`rail`（双轨）。样式顺序及默认 `calendar` 不变。
新增五档保留固定轮廓，`full/noWeek/min` 控制文字显隐，不改变轮廓尺寸；尺寸分别为
206×136、81×157、210×128、214×74、221×96 设计像素（不含公共外壳内边距）。
对开日期的 primary 是大月份；报头、对开的 secondary 同时控制固定辅助标签，极简时仍显示字号控件。
页边签的自定义边框位于外框，内部色纸保留 V 形切口。胶囊的日号圆底与字色同源，圆内数字取背景色。
宿主应直接消费 `DATE_CARD_STYLES.config` 与 `DATE_CARD_FONT_KEYS`，无需维护第二份样式目录。


### 日期卡片独立设置（无需宿主侧栏）

`DateCardRenderComponent` 只负责卡片展示，不再包含设置按钮。`MaterialToolbarPlugin` 在整块选中后于块外显示横向工具栏，合并布局、层级和“日期设置”入口；也负责双击日期卡片打开设置。默认编辑器已装配，自定义 Doc 需注册该插件。
支持样式、显示内容、字体、分层字号、文字/主色 `fg`、背景 `bg`、边框色 `bc` 和线型 `bw`。
取色器支持预设、自定义色和透明度；清空颜色恢复样式默认（与显式透明不同）。
浮层先本地预览，点击应用以单个 Yjs 事务提交修改字段；取消/Esc 不写模型。

普通文档写 props；已处于 draft 投影的模板写对应 `draft:*`，恢复默认时按原始 props 决定删除或用空字符串覆盖。
不更改 `date` 和日期来源，颜色/字体修改不重置固定宽高；切换样式/显示内容沿用既有几何规则。
浮层由 MaterialToolbarPlugin 管理只读、删除、卸载和关闭生命周期；打印/只读渲染没有设置按钮。
宿主已有独立面板可继续使用原字段；需要内置入口或双击设置时注册 MaterialToolbarPlugin。

### 天气手动刷新

天气块支持 `refreshWeather()`、`canRefreshWeather` 与 `weatherStatus`。手动刷新保留日期及旧值，请求成功后实时值仅更新显示，固定值经 `updateProps` 写入并支持撤销；自动初始化仍使用无 Undo 写入。模板投影和只读块不能手动刷新。内部 `WeatherChip.refresh()` 强制重查，`reload()` 仍为幂等挂载重试。

`WeatherChipSource.onRefreshResult` 仅报告主动刷新的成功/失败，天气块经 `doc.messageService` 展示结果；自动加载、取消及过期响应不弹消息。


## 统一网页嵌入块

`EmbedBlockSchema`、`EmbedBlockComponent` 从 `@ccc/blockcraft` 导出，flavour 为
`embed`，属于 `void`。与行内 `EmbedConverter` 无关，不需要注册 `DocConfig.embeds`。
默认 bundled schemas 已包含此块，插入菜单仅显示一个“嵌入”入口。

```typescript
const snapshot = doc.schemas.createSnapshot('embed', ['https://example.com/report.html']);
// props: {url, wr: 100, ar: 16 / 9}
doc.crud.insertBlockSnapshots(doc.rootId, 0, [snapshot]);
doc.crud.updateBlockProps(snapshot.id, {url: 'https://youtu.be/M7lc1UVf-VE'});
```

来源始终是 `props.url`：只接受 HTTP/HTTPS 链接（含 `.html` 文件链接），
不接受 HTML 源码、`srcdoc`、`data:`、`javascript:`、`file:` 或带用户名密码的 URL。
`normalizeEmbedUrl(value: unknown): string | null` 进行有界校验与规范化，
`resolveEmbedUrl(value: unknown): ResolvedEmbedUrl | null` 返回 `{url, iframeUrl, platform}`。
原链接持久化；平台转换结果只由当前 URL 推导，不另存副本，不请求远程元数据。
编辑器与 snapshot-viewer 共享此纯函数。来源变化重新加载，尺寸变化保留 iframe 状态。

自动转换覆盖 Figma（design/file/board/proto）、哔哩哔哩（BV/av）、YouTube
（watch/短链接/shorts/live/playlist）、Vimeo（含 unlisted hash）、Loom、Miro、
CodePen、JSFiddle、Spotify、SoundCloud、Google Drive、Google 文档/表格/幻灯片、
Google 表单。专用 player/embed 地址可直接粘贴，访问参数保留；掘金与其他网页使用原 URL。
Google 的“发布到网页”ID 不从私有文件 ID 猜测，私有内容仍受目标平台权限限制。

规则依据包括 [Figma Embed Kit](https://developers.figma.com/docs/embeds/embed-figma-file/)、
[哔哩哔哩播放器](https://player.bilibili.com/)、
[YouTube Player Parameters](https://developers.google.com/youtube/player_parameters)、
[Miro Live Embed](https://developers.miro.com/docs/miro-live-embed-with-a-direct-link)、
[CodePen Embeds](https://blog.codepen.io/docs/embeds/)、
[JSFiddle Embedding](https://docs.jsfiddle.net/embedding-fiddles)、
[Spotify Embeds](https://developer.spotify.com/documentation/embeds/tutorials/creating-an-embed)、
[Google 发布与嵌入](https://support.google.com/docs/answer/183965?hl=en)。

iframe 保持懒加载与既有 Safari 可见性策略。同宿主源的网页使用不含
`allow-same-origin` 的静态沙盒分支，防止文件脚本访问编辑器；外部页面沿用既有权限。
HTML 文件需通过 HTTP(S) 返回页面内容（`text/html`），下载附件响应不保证能预览。
目标页面的 CSP / X-Frame-Options、登录、网络与浏览器限制仍然生效。块内仅显示网页内容，
不显示品牌与来源地址；浮动工具栏提供“外部打开”图标按钮。
浏览器不会可靠上报跨域 iframe 拒绝原因，不以 load 事件宣称页面已成功显示。

新建三类嵌入均使用图片同款 `BlockObjectSizeProps`：`wr` 表示相对正文内容宽度的百分比，
`ar` 表示外框宽高比，默认 `wr: 100, ar: 16 / 9`。八向抓手复用
`ShapeResizerComponent` 和图片缩放算法：四角等比、四边独立调轴，流式嵌入不提供旋转。
提交前将布局像素宽高取整数，再换算为保留精度的 `wr/ar`；一次事务清除旧 `width/height`，
拖拽预览不写模型，一次撤销恢复。容器缩放、指针取消与 Escape 沿用共享抓手能力。
旧像素快照（包括 `width: null, height: 424`）在读取时保持原尺寸，首次有效拖拽才迁移；
只点击抓手或取消操作不迁移。只读隐藏抓手，切换只读和销毁会取消未提交拖拽。
三类 Schema 声明 `selectionInteraction: {frame: 'selectable'}`，卡片标记所属 frame 区域，
边框点击与开始缩放使用框架整块选区，避免浏览器原生文本光标使抓手或菜单消失。
编辑器依赖文档级正文宽度通知，快照使用百分比与 aspect-ratio，Schema 纯模型估高保持同步。
选中轮廓与抓手由实际卡片绘制，不在占满整行的块宿主上另画选中框。
悬停仅保留阴影提示，选中后显示八向抓手。
分页模式约束 iframe 卡片的可视高度到正文页高，抓手留在裁剪层外；拖拽同时受页高限制。
切换分页只改变视图，不改写 `wr/ar` 或旧宽高，返回连续模式恢复自然尺寸。
自定义使用 `IframeCardComponent` 时，可选 `[block]` 传入三类嵌入块实例以启用抓手和正文尺寸基准；
不传仍可只读渲染。手动尺寸输入与尺寸弹窗入口已移除。

旧 `FigmaEmbedBlockSchema` / `JueJinEmbedBlockSchema` 与旧快照类型仍可使用，
无需自动改写持久化文档。手动装配宿主应保留旧 schemas，再添加新 schema。
旧块也可从浮动菜单修改对应平台的链接，保留原块 ID 与尺寸；URL 修改、撤销与重做会更新 iframe 预览。

## 固定值行距（未发布）

`IEditableBlockProps.lhf?: number | null` 表示段落固定值行距，单位为排版磅值 `pt`（归一化范围 `1 ~ 240`，弹窗输入 `6 ~ 240`），与既有无单位倍率 `IEditableBlockProps.lh?: number | null`（`1 ~ 3`）严格互斥。`normalizeParagraphFixedLineHeight()` 规范化数值，`resolveParagraphLineHeight(props)` 给出唯一解析结果（同存时 `lhf` 优先）。编辑态（`BaseBlockComponent`）与只读快照（`SnapshotViewer`）统一将固定行距投影到独立 CSS 变量 `--bc-block-lh-fixed`（保持 `--bc-lh` 与 `--bc-block-lh` 永远无单位），避免 `todo-block` / `bullet-block` 首行前缀 `calc(1em * ...)` 失效。`model-height-estimator` 对固定行距直接使用 `paragraphPointsToPixels(lhf)` 估算，不乘字号缩放倍率。

## 首行缩进与悬挂缩进

`IEditableBlockProps.fli?: number | null`（首行缩进）与 `IEditableBlockProps.hi?: number | null`（悬挂缩进）均为字符单位（0–20，支持小数，1 字符 = 1em），两者语义互斥：`normalizeParagraphFirstLineIndent()` 与 `normalizeParagraphHangingIndent()` 分别规范化数值（非法值返回 `null`），`resolveParagraphSpecialIndent(props, flavour?)` 给出唯一解析结果（同存正值时以 `hi` 优先），`supportsParagraphFirstLineIndent(flavour)` 统一判断块类型是否支持段落特殊缩进。缺省、`null`、`0` 表示无缩进。`doc.schemas.createSnapshot('paragraph', ['正文', {hi: 2}])` 可创建悬挂缩进两字符的段落（同时自动剔除冲突的 `fli`）。

渲染由 `projectParagraphSpecialIndent(element, props, flavour)` 统一投影到支持特殊缩进的富文本 `containerElement`：首行缩进投影 `text-indent: <fli>em`；悬挂缩进投影 `text-indent: -<hi>em`、`--bc-hanging-indent: <hi>em` 与 `data-bc-hanging-indent=""`（样式层通过逻辑属性 `padding-inline-start` 生效，引用块叠加其固有 `10px` 内边距，空块 placeholder `::before` 自动重置 `text-indent: 0` 对齐首行光标，跨页分页续片重置 `text-indent: 0px` 保持折行缩进；含行内左环绕对象时通过负起始外边距贴齐段落左外沿，并对占据首行的左环绕对象自动补偿首行负 `text-indent` 防止文字压图，底部绕过浮动后的折行继续保持悬挂缩进），不改变 `depth`，不修改 `Y.Text`。`bullet`、`ordered`、`todo` 列表块（层级缩进由 `depth` 管理）以及代码、Mermaid 源码、艺术字等 `plainTextOnly` 块均不参与特殊缩进：编辑态、只读快照预览、快照工厂和换段继承统一排除列表块的 `fli` / `hi`。正文 Enter 和段中拆分沿用下一段样式策略继承；标题／引用在段尾回正文时仍清除原样式。


## 段落方向能力移除（未发布）

`IEditableBlockProps` 不再声明 `dir`，公共导出 `normalizeParagraphDirection()` 已移除。快照工厂不再接收该段落字段，编辑态及只读快照均不再从旧字段投影 DOM 方向和双向隔离样式；不自动改写已有 Yjs 数据。首行缩进、段落对齐和对象 `textDirection` 沿用各自契约。
