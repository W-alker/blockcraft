# BlockCraft: Utility Plugins

> **Level 1: Plugin Reference** — Read `blockcraft-plugins-ref.md` for the full index.
>
> Last updated: 2026-12-22

## ContextMenuPlugin

> `plugins/context-menu/` — 文档内容区域右键菜单。

```typescript
new ContextMenuPlugin() // name: context-menu；bundled 已包含，不要重复注册
```

提供复制、剪切、粘贴、粘贴为（保留格式、纯文本、按 Markdown 解析）和全选。
表格整块选区增加列宽、自动列宽、全屏与删除；模型单元格区域增加合并/拆分、插入行列、对齐和删除覆盖行列。格内光标、同一单元格内的文字范围及无光标时右键命中的单元格留白也提供四向插入行列、删除行/列；光标状态使用右键命中的格，文字范围保留其所属格，已有区域或整表选区仍优先。合并格按完整模型跨度操作；键盘菜单从当前选区解析目标。打开菜单保持文字剪贴板语义和选区，不额外显示合并、对齐或标题设置；跨格文字范围不推断为单格。标题动作仅对完整单一首行/首列区域选区显示。区域浮动条同步提供删除行/列专用图标。`EditorContextMenuComponent` 的可选 `tableItems` 及 `table-*` 动作只作呈现；内部 `TableContextMenuController` 执行前按稳定 table/cell ID 重解合并闭包、只读/锁定状态，复用既有命令和 Undo，不依赖浮动条是否启用。整表 controller 的常驻标题开关与这些选区动作区分。
对象整块选区增加 **复制副本、文字环绕、排列、对齐与分布、组合／解除组合、删除对象**；
布局与排列直接使用二级菜单，不再追加“打开布局弹窗”入口。不适用的项按能力交集隐藏：
流式对象不显示层级、页面对齐或分布；分布至少需要三个对象；不可解除组合时不显示该项。
嵌入型转换只在单对象菜单提供；多选排列要求对象处于同一文字层，执行后按稳定 ID 重建对象选区。
浮动对象的“复制副本”显示现有快捷键提示（macOS `⌘D`，其他平台 `Ctrl+D`）；流式对象没有该快捷键，不显示提示。
右键提供“段落设置…”入口，与固定工具栏复用同一段落弹窗（对齐、首行缩进、行距、段间距与适用的装饰线）。目标范围和显示条件沿用段落控制器：只读、锁定或无合法流式目标时隐藏；非文本流式块只显示段间距。布局、外观、文字选项和文本设置仍使用原有工具栏。
整块对象菜单隐藏文本“粘贴为”；对象内已有文字范围保留原剪贴板与全选操作，不提供整块删除或复制副本。
右键未选中的图片、形状、文本框或艺术字表面会选中该对象；已有跨块范围和对象多选不替换。
未进入组合时右键成员选择整组，已选整组继续保留整组；已进入成员／成员文字时保留该局部范围。
所有命令在执行时重解相对选区和稳定对象 ID，并复查存活、锁定、布局与父容器约束；
副本不读取系统剪贴板，浮动副本复用既有偏移与 ID 克隆规则，流式副本插到原块后，
删除、布局、排列和组合均复用原领域命令与 Undo。菜单打开后失效的命令给出可见提示。
`EditorContextMenuComponent` 增加可选 `objectItems` / `objectSelection` Inputs 和 `object-*` 动作；
这些输入只投影菜单，不授予修改权限。单个块锁定或整篇只读不显示对象修改入口，仍保留复制／全选。
“粘贴为”悬停后展开二级菜单，右侧空间不足向左回退。鼠标操作不抢编辑器焦点；
键盘导航时使用共享选区呈现，Escape 恢复原范围。右键及菜单的 `mousedown` 阻止默认行为与传播，
保留已有光标或选区；没有选区时定位右键目标。对象表面的目标切换规则见上文，
跨块范围和多选保持原选区；形状内文字范围继续支持原文本菜单操作，同时提供该形状的顶点编辑入口。全选直接建立整篇范围，不排队恢复旧选区。菜单支持方向键、Enter、Escape，
点击外部、外部滚动、窗口失焦、只读切换或文档销毁时关闭。原生输入框、按钮、链接不接管。
段落设置按需从 doc.injector 解析 `CsModalService`，与固定工具栏共用内部 `TypographySettingsController` 和 `ToolbarSelectionSession`；不依赖固定工具栏组件存在或显示。缺少弹窗服务时隐藏入口。打开与执行时均检查原相对选区，取消不写入；只读切换、选区失效或插件销毁时关闭弹窗并清理会话。`EditorContextMenuComponent.paragraphSettingsEnabled` 默认 false，动作新增 `paragraph-settings`。
单个可编辑形状菜单提供 **编辑顶点**／**完成顶点编辑**；进入后隐藏聚焦框与缩放旋转抓手，
参数形状保留当前轮廓直到实际拖动顶点。执行时通过保存的相对选区重新解析形状并检查锁定；
形状外的普通文字、混选、锁定与只读不显示此项。`EditorContextMenuComponent` 新增可选
`shapePointsEnabled` / `shapePointsEditing` Inputs，动作新增 `edit-shape-points` / `finish-shape-points`。
手动创建 `BlockCraftDoc` 的宿主必须显式注册 `new ContextMenuPlugin()`；仅升级依赖不会自动注入插件。
只读可复制/全选，剪切/粘贴禁用，对象修改项隐藏；执行前再次检查块锁和写入权限。

复制调用全部配置的 adapter 及 `copyFilter`，优先通过同步 `copy` 事件写入 HTML、Markdown 等 MIME；
命令不可用时回退到浏览器异步剪贴板 API，该回退受浏览器支持的 MIME 类型限制。剪切仅在写入成功后删除，
等待写入期间文档发生任何数据变更时保守取消删除，已复制内容保留。
粘贴只在用户点击时读取系统剪贴板，不在菜单打开时读取；使用协同相对位置锚定目标，
解析后仍走既有 paste 事件、来源适配、纯文本块限制、内容上限与 Undo 路径。
Markdown 需要宿主 Markdown adapter；普通粘贴的文件/图片仍交由原插件处理。
浏览器拒绝剪贴板权限或 API 不可用时提示用户使用系统快捷键；WebView 权限由宿主决定。
`PasteFormatSelectorPlugin` 的粘贴后格式切换继续可用。

---

## PlaceholderPlugin

> `plugins/placeholder/index.ts` — Renders focused and opt-in persistent placeholders on empty editable blocks.

Resolves per-block `meta.plh`, Plugin flavour overrides and
`IBlockSchemaOptions.metadata.placeholder` (see `blockcraft-block.md` →
"Block Instance Metadata") and renders the result via the generic
`.bc-placeholder-target::before` contract.

The plugin holds a constant set of doc-wide subscriptions regardless of block
count. Persistent mode maintains only a `Set` of opted-in mounted block IDs;
text, props, meta, structure and virtualization events fan into those IDs. It
does not allocate one observer per document block.

### Resolution order

1. `block.meta.plh` when it is a string.
2. `overrides[block.flavour]`.
3. `schema.metadata.placeholder`.
4. Nothing rendered.

An empty `meta.plh` explicitly disables the current block's placeholder.
Deleting the key restores flavour/Schema fallback. Malformed persisted
non-string values are ignored safely.

### Configuration

```typescript
new PlaceholderPlugin(options?: PlaceholderPluginOptions)
```

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `overrides` | `PlaceholderOverrides` | `{}` | Per-flavour placeholder overrides applied at render time **without mutating the Schema** |

```typescript
export type PlaceholderOverrides = Record<string, BlockPlaceholderConfig | null>
```

- key present, value = `string` or `{ default, heading }` → override the schema's placeholder
- key present, value = `null` → explicitly disable placeholder for that flavour (even if the schema declares one)
- key absent → fall back to `schema.metadata.placeholder`

### Public API

| Method | Description |
|--------|-------------|
| `setOverrides(overrides: PlaceholderOverrides)` | Replace the whole override map (e.g. on i18n locale change) and immediately re-render the active block |
| `setOverrideFor(flavour, config)` | Patch a single flavour. Pass `null` to disable, `undefined` to revert to the schema default |

### Usage Examples

```typescript
// Default — picks up every schema's metadata.placeholder
new PlaceholderPlugin()

// Override built-in text (e.g. English UI)
new PlaceholderPlugin({
  overrides: {
    paragraph: { default: "Type '/' for commands", heading: { 1: 'Heading 1', 2: 'Heading 2', 3: 'Heading 3' } },
    bullet:   'List item',
    ordered:  'List item',
    todo:     'To-do',
    callout:  null, // explicitly disabled
  },
})

// Runtime locale switch
const ph = new PlaceholderPlugin({ overrides: getOverridesForLocale('en') })
// ... later ...
ph.setOverrides(getOverridesForLocale('zh'))

// Per-flavour patch
ph.setOverrideFor('paragraph', { default: 'Write something…' })
ph.setOverrideFor('callout', null)         // disable
ph.setOverrideFor('callout', undefined)    // revert to schema default

// Per-block persistent override
const snapshot = ParagraphBlockSchema.createSnapshot()
snapshot.meta.plh = '请输入摘要'
snapshot.meta.plhMode = 'always'

block.updateMeta({plh: '请输入摘要'})
block.updateMeta({plhMode: 'always'}) // 空块未聚焦时常驻显示
block.updateMeta({plhMode: 'focused'})
block.updateMeta({plh: ''})    // disable only this block
block.updateMeta({plh: null})  // delete instance override and restore fallback

```

### Display Contract

- Focused mode is visible only when the current selection is a same-block text
  selection in an empty editable block and that block is writable.
- Persistent mode requires `meta.plhMode === 'always'` plus a non-empty string
  `meta.plh` on an editable block. Non-editable containers do not render
  placeholders; content regions should put these fields on their empty
  editable child.
- 常驻提示在该块获得同块文本选区时隐藏；焦点移到其他块或清除选区后，若仍为空则恢复。
  普通 focused 模式继续在聚焦时显示，不回退到常驻提示的 Schema 文案。
- Persistent hints remain available in readonly mode and hide for the focused block. Both modes hide during IME
  composition.
- Emptiness is model-first and checks the editable block's `Y.Text` length,
  including while its view is outside the virtualized window.
- `meta.plh`, `meta.plhMode`, text, relevant props, structure and root
  mount/unmount changes refresh affected placeholders.
- Hidden during IME composition — plugin listens to native `compositionstart` / `compositionend` on the root host in capture phase (bypassing the framework dispatcher because `InputTransformer._handleCompositionStart` is a global handler that stops propagation).
- DOM state: `data-placeholder` and `.bc-placeholder-target` on the editable
  container;
  `.bc-placeholder-empty` and compatibility `.empty` on the block host.

### Notes

- Bundled in the default editor preset (`editor/editor.ts`). To disable, omit it from `DocConfig.plugins`.
- Instance metadata, runtime flavour overrides and Schema defaults are
  decoupled; neither higher-priority layer mutates the lower-priority source.
- Avoid using `::before` for other decoration on the same
  `.bc-placeholder-target`; put block chrome on the host or a sibling element.

---

## FindReplacePlugin

> `plugins/findReplace/findReplace.ts` — Find and replace dialog.

Binds `Cmd/Ctrl+F` to open a global overlay find-and-replace dialog. Also exposes a `FindReplaceHelper` for programmatic use.

Search indexes the complete `BlockModelGraph`, including virtualized blocks
without Angular components. In virtual mode only the active result and matched
blocks inside mounted windows receive `FakeRange` DOM highlights. Navigation
materializes the active root unit; replacement writes through block-ID based
`DocCRUD` methods, so replace-all does not mount the document.

Model text updates are coalesced and rescan only affected block IDs. Structural
changes are a cold path and rebuild model order without DOM traversal. A
`FindReplaceMatch` created by the helper always includes stable `blockId`;
reading its compatibility `block` property materializes and resolves the view,
so model-only integrations should use `blockId`.

Mention 的 `insert.mention` 名称参与字面搜索（含部分匹配及忽略大小写），
每个命中的 mention 计一条结果并高亮整个节点；不跨 Embed 边界拼接匹配。
其 `FindReplaceMatch.replaceable` 为 `false`，`index/length` 仍为模型偏移/长度（长度为 1）；
可写普通文本结果为 `true`，只读/锁定内容为 `false`，兼容旧调用方省略此字段。`replaceOne()` 对 mention 无操作，
`replaceAll()` 跳过 mention 并保留其搜索结果；替换入口还会检查当前模型，禁止删除任何 Embed。
宿主面板可用当前结果的 `replaceable !== false` 控制单项替换，
用 `helper.hasReplaceableMatches` 控制全部替换。
`helper.nonReplaceableCount` 为不可替换结果数，`helper.nonReplaceableTooltip` 汇总每种原因及数量；
`match.replaceDisabledReason` 为单个结果的原因。默认对话框显示“其中 N 项无法替换”及 tooltip，
宿主面板直接绑定这些字段。统计在结果/权限变化时更新，读取不遍历全文；只读/锁定状态变化后会同步刷新。

`helper.stateChange$: Observable<void>` 在匹配列表、当前索引、查找选项或替换权限更新后通知视图；
同一同步更新合并为一次微任务通知，订阅回调读取的是完整更新后的状态。它不重放初始值，
不会把模型更新搬进 Angular zone，也不因滚动重绘高亮而持续通知。`destroy()` 会完成该流并取消待发通知。
默认对话框已订阅；自定义 Angular 面板应订阅后 `cdr.markForCheck()`（包含 OnPush 祖先），
并在面板销毁时退订。不要用模型原始事件或定时轮询猜测搜索异步刷新何时完成。

### Configuration

```typescript
new FindReplacePlugin()

// Host supplies its own panel and delegates behavior to plugin.helper.
new FindReplacePlugin({defaultDialog: false})
```

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `defaultDialog` | `boolean` | `true` | Whether Cmd/Ctrl+F is consumed to open BlockCraft's bundled dialog. Set `false` for a host-rendered UI; the plugin still owns and exposes the fully initialized `helper`. |

### Built-in Hotkeys

| Shortcut | Action |
|----------|--------|
| `Cmd/Ctrl+F` | Open find & replace dialog |

### Public API

| Property | Type | Description |
|----------|------|-------------|
| `helper` | `FindReplaceHelper` | Programmatic find/replace without UI |

The bundled dialog and host-rendered panels should reuse `plugin.helper`; do
not create another helper for the same document. The plugin owns
`listen()` / `destroy()`. A host panel may call `clearAll()` when it closes, but
must not destroy the shared helper.

---

## PasteFormatSelectorPlugin

> `plugins/paste-format-selector/` — Post-paste format switcher and spreadsheet paste.

After a paste that produces multiple format options (HTML, plain text, Markdown), shows a selector overlay so the user can switch formats. Also handles spreadsheet file paste (`.xls`, `.xlsx`, `.ods`, `.csv`) by converting to table blocks.

### Configuration

No configuration options.

```typescript
new PasteFormatSelectorPlugin()
```

### Dependencies

- Uses `DOC_ADAPTER_SERVICE_TOKEN` for Markdown adapter access
- Dynamically imports `xlsx` library for spreadsheet conversion

---

## DemoPresentationPlugin

> `plugins/demo-presentation/demo-presentation.plugin.ts` — Presentation/demo mode.

Extends the `doc` object at runtime with `enterDemoMode()` and `exitDemoMode()` methods. Delegates to an internal `PresentationController`.

Hosts that own their presentation menu can instantiate `PresentationController`
directly. `start()` always begins from the first page; after the user exits the
fullscreen surface, `canResume` remains true and `resume()` recreates the
isolated readonly runtime at the last flow slide or paginated paper sheet.
`destroy()` permanently discards that session and resets its saved position.

```typescript
const presentation = new PresentationController(doc, config)
presentation.start()

// Later, after the user exits presentation:
if (presentation.canResume) presentation.resume()

// Use only when the host is discarding/replacing the complete session.
presentation.destroy()
```

### Configuration

No constructor options, but `enterDemoMode` accepts an optional config:

```typescript
new DemoPresentationPlugin()

// After init, on the doc instance:
doc.enterDemoMode(config?: Partial<DemoConfig>)
doc.exitDemoMode()
```

| Config Field | Type | Default | Description |
|-------------|------|---------|-------------|
| `preview.showToolbar` | `boolean` | `true` | Whether to show the control toolbar in presentation mode |
| `cover` | `DemoCoverBlockModel['props']` | `undefined` | Optional cover page props for **flow presentation**. Ignored in paginated presentation so source page breaks remain unchanged |
| `viewScale` | `number` | `1.5` | Uniform visual scale for the complete **flow presentation** root through `demoDoc.viewScale`; clamped to `0.5–2`. Paginated presentation uses automatic fit-page scale |
| `fontScale` | `number` | `undefined` | **Deprecated alias** for `viewScale`, used only when `viewScale` is absent. It no longer rewrites `--bc-fs` |
| `lineHeightScale` | `number` | `undefined` | **Deprecated compatibility correction** applied only when explicitly provided. Prefer changing the document line height |
| `segmentsGapScale` | `number` | `undefined` | **Deprecated compatibility correction** applied only when explicitly provided. Prefer changing the document spacing |

### Layout selection and scaling behavior

Demo mode follows the source document's active layout:

- **Flow layout** — 使用演示页分析器、可选合成 `cover` 和手动 `viewScale`。
  标题与 callout 开启新页；相邻块的 `flavour` 与 `props.heading` 均一致时合并一页，
  不限定为 `paragraph`。两个及以上连续块组成的合并组独占一页，后续普通内容另起一页；
  单个标题或 callout 仍带后续普通内容。未设置标题的连续 callout 也合并并独占一页；
  标题属性按原值比较，缺省与显式 `0` 不视为同值。遇到内容型分页块时，类型或标题
  属性变化会开启新页；普通内容中断标题的连续性。显式 `page-divider` 始终结束当前页，
  自身不进入页面。
  封面背景由未缩放的舞台层绘制，四边贴合舞台并铺满视口，图片按 `object-fit: cover`
  居中裁切，保留底部渐白遮罩。标题、作者和时间仍使用原来的文档缩放；封面块内不再
  绘制图片，也不再通过负 margin 抵消舞台留白。无图时保留白底；翻到正文后隐藏该层并
  恢复源文档背景，返回封面时复用，退出与销毁时随演示容器清理。不新增宿主配置或持久数据。
- **Paginated layout** — selected only when the source Doc contains an enabled
  `PaginationPlugin`. Demo mode creates a complete isolated readonly Doc with a
  fresh pagination plugin, copies the source pagination config, and renders the
  same real page-sheet model. Its viewport fills the complete presentation
  stage and fits one sheet proportionally against the full viewport, then
  translates between sheets; Snapshot content is not split or rewritten. The
  fit-page transform does not participate in layout, so percentage media and
  table geometry are not reflowed by presentation scaling.

The paginated copy disables sparse rendering so every page is present for
stable navigation. If the source opted into experimental sparse pagination and
its current result still contains estimates, presentation intentionally uses
the complete exact readonly result rather than copying that transient estimate;
the presentation controller waits for the isolated pagination runtime, forces
an exact recompute, and verifies that the current page plus the following two
pages have both page sheets and mounted top-level Block DOM before entering or
turning a page. Each displayed page immediately warms the next two-page window;
resource/font changes invalidate that readiness and force the next navigation
to revalidate it. The exact page count may therefore settle beyond the
currently mounted sparse viewport before controls become available. A
configured `documentHeader` is deep-cloned into the readonly surface rather
than moving the live host element. The clone is
visual-only and has IDs/reference attributes removed. `cover` is ignored in
this path because inserting it would alter the source break model and first-page
header geometry. Likewise, paginated mode derives its scale from the actual
sheet and viewport dimensions instead of applying `DemoConfig.viewScale`.

Paginated presentation adds zoom-out, current-percentage/fit-page, and zoom-in
controls to the presentation control bar. Clicking the percentage restores
fit-page mode. `Ctrl/Cmd + +`, `Ctrl/Cmd + -`, `Ctrl/Cmd + 0`, and
`Ctrl/Cmd + wheel` provide the same actions. Manual zoom remains local to the
transient presentation surface and never changes pagination, Snapshot data or
the source Doc's view scale. Resizing stays in fit-page mode until the user
chooses a manual zoom; manual scale is then preserved across viewport resizes.
When a manually zoomed sheet exceeds the viewport, the current sheet owns an
explicit page-sized scroll canvas and can be panned horizontally and vertically.
Other sheets remain clipped outside that canvas, so scrolling never changes the
current presentation page. Zoom preserves the current viewport center; page
navigation resets the new sheet to its top-center position.

For flow layout, the demo container copies the source Doc's resolved `--bc-fs`,
`--bc-lh` and `--bc-segments-gap` values unchanged. Root `ff/fs/lh/color` props
use the same normalization and projection as the authoring root. After the
readonly demo Doc mounts, `viewScale` attaches to `.demo-root` and applies one
CSS `zoom` to the complete page. The flow root continues to fill the
presentation stage's content width instead of inheriting the narrower authoring
editor host width. CSS zoom resolves that `100%` surface against the available
stage, so the visible slide width and the stage's `10vw` safe margins remain the
same as the previous flow presentation. Text, tables, media, shapes and
fixed-pixel geometry share one coordinate scale; Snapshot geometry is no longer
changed by a presentation-only typography rewrite. Table `colWidths` and every
other Snapshot prop are inserted unchanged. Screen chrome such as the control
bar stays outside the scaled root.

The deprecated `lineHeightScale` and `segmentsGapScale` remain only for callers
that explicitly requested presentation-specific spacing. Their pre-zoom
correction preserves the old effective visual factor without changing
`--bc-fs`; new integrations should express typography in document props and use
only `viewScale` for presentation magnification.

```typescript
// Default: uniform 1.5× whole-page scale
doc.enterDemoMode();

// Uniform 1.8× scale; layout proportions stay unchanged
doc.enterDemoMode({ viewScale: 1.8 });

// Legacy alias; equivalent to viewScale: 1.8
doc.enterDemoMode({ fontScale: 1.8 });

// No magnification
doc.enterDemoMode({ viewScale: 1 });
```

---

## RevisionReviewPlugin

> `plugins/revision-review/index.ts` — Headless review state and commands over
> the document-owned Revision domain.

This Plugin creates no Angular component, DOM node or Overlay. It builds its
initial group index once, then consumes `doc.revisions.change$` and refreshes
only affected `groupId` values. Text-target anchor rewrites that do not change
review semantics do not republish `state$`. It preserves a stable active item
and exposes explicit keep/revert commands. Authentication, authorization and
the decision to render or call controls remain host-owned.

```typescript
const review = new RevisionReviewPlugin()
const doc = new BlockCraftDoc({...config, plugins: [review]})

review.state$.subscribe(({items, activeItem, pendingItemCount, conflicts}) => {
  renderWithAnyHostUI({items, activeItem, pendingItemCount, conflicts})
})

review.activateRevision(revisionId)
review.readContent()     // exact type/text segments for the active group
review.keep()            // doc.revisions.acceptGroup(activeItem.id)
review.revert()          // doc.revisions.rejectGroup(activeItem.id)
review.next()
```

### Public API

| Member | Description |
|--------|-------------|
| `state$` | `RevisionReviewState` with grouped items, active item/index, pending atom/group counts, conflicts, mode/view/epoch |
| `list(query?)` | Filter groups by status, kind, actor or affected block ID without scanning DOM |
| `readContent(itemId?)` | Read exact atomic type/text segments for one group without mounting a block view or scanning unrelated document content |
| `activate(itemId)` / `activateRevision(revisionId)` | Set the model-only active review item; does not scroll or change Selection |
| `next(options?)` / `previous(options?)` | Navigate all or filtered groups; wrapping is enabled by default |
| `keep(itemId?)` / `revert(itemId?)` | Accept/reject the whole group. Existing opposite heads are superseded through the normal append-only Revision decision path |
| `keepAll(query?)` / `revertAll(query?)` | Batch group commands; omitted query targets pending groups only |
| `resolveOverlap(conflictId, keepRevisionIds)` | Forward an explicit structural-overlap decision to `doc.revisions` |

`RevisionReviewItem` contains only domain facts: `revisionIds`, `kinds`, actor
snapshots, time bounds, merged status, affected stable block IDs, dependencies,
active decision IDs and structural conflict IDs. It intentionally contains no
labels, icons, geometry, permission flags or component references.

`keep()` and `keepAll()` fail closed with `RevisionOverlapError` when a target
belongs to a structural overlap; accepting every side cannot resolve that
conflict. Use `resolveOverlap()` explicitly. `revert()` remains valid because
rejecting one side removes it from the active structural conflict set.

The bundled capability factory registers a fresh instance and returns it as
`capabilities.revisionReviewPlugin`. Manual hosts can omit it and call
`doc.revisions` directly.

The Plugin does not subscribe to the full `doc.revisions.state$` snapshot on
the hot path. `DocumentRevisionManager.listGroup()` and its incremental
`change$` contract keep repeated typing and decision updates proportional to
the affected review groups; structural conflict changes remain an explicit
cold-path conflict refresh.

### Optional default review UI

The package exports a separate default UI layer without changing the headless
Plugin contract:

| Export | Responsibility |
|--------|----------------|
| `RevisionReviewPopoverComponent` | Present actor identity, revision time and iconfont “接收修订 / 拒绝修订” controls with tooltips for the active group; intents remain `keep` / `revert` |
| `RevisionReviewPanelComponent` | Default pending/conflict review queue plus explicit processed history; accepted/rejected cards leave the current projection immediately, mounted cards follow document anchors, and one focused structural conflict exposes exact choices |
| `RevisionReviewUiController` | Delegate marker clicks, reveal stable block IDs, hold the active block view lease and own connected Overlay cleanup |
| `RevisionReviewIntent` / `RevisionReviewPopoverIntent` | UI intent values; they contain no role decision or Yjs mutation |

The panel calls headless `readContent()` instead of deriving a paragraph
preview from a block snapshot. Text revisions therefore show only their exact
relative-position range; whole-block revisions show the targeted block text;
split/merge boundaries show a structural placeholder. It indexes item IDs by
block and refreshes only cards affected by `contentChange$.blockIds`. The full
review order remains model-only; on document scroll, resize or virtualization
`viewChange$`, one animation-frame pass measures only revision markers mounted
under the current root view and lays out the corresponding cards without a
horizontal scrollbar. Wheel input over the panel scrolls `doc.scrollContainer`,
so the cards and document remain one viewport. Activating an offscreen card calls
`BlockCraftDoc.navigateToBlock()` and holds only
`virtualization.acquireBlockViewLease([blockId])` while the popover is open.
Do not replace this with a full-document view lease.

`canReview` is a host-provided snapshot used only to disable the default
controls. The host remains responsible for whether to render the components
and whether to forward an intent to `handleIntent()`.

---

## PaginationPlugin

> `plugins/pagination/` — Optional Word-style live pagination, page settings and print/PDF coordination.

### Configuration

```typescript
new PaginationPlugin(options?: PaginationPluginOptions)
```

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `enabled` | `boolean` | `false` | Initial live-layout state; held by the plugin, not `DocConfig` |
| `pageSize` | `PageSizeName \| {width, height}` | `'A4'` | Named PDF-point size or custom CSS-pixel dimensions |
| `orientation` | `'portrait' \| 'landscape'` | `'portrait'` | Page orientation |
| `margins` | `Partial<PageMargins>` | `72px` each side | Page margins |
| `pageGap` | `number` | `24` | Screen gap between sheets |
| `header` / `footer` | `PageChrome` | none | Left/center/right text, independent edge `distance`, and styled page-number tokens |
| `documentHeader` | `PaginationDocumentHeaderOptions` | none | Live host element projected into and measured on the first page |
| `widowOrphanLines` | `number` | `2` | Minimum rows/lines on both sides of a safe split |
| `printShortcut` | `boolean` | `false` | Route Cmd/Ctrl+P to plugin printing only while enabled |
| `experimentalSparseView` | `boolean` | `false` | Phase C opt-in: let paginated Projection drive root virtualization instead of acquiring the full-document view lease |

### Public API

| Member | Description |
|--------|-------------|
| `enabled` | Current live-layout state |
| `config` | Current pagination config (without enabled state) |
| `documentHeader` | Configured readonly `PaginationDocumentHeaderOptions`, when present; isolated renderers must clone its element rather than reuse the live node |
| `enable()` / `disable()` | Apply or fully remove the reversible pagination view |
| `updateConfig(partial)` | Merge config and schedule one frame-coalesced recompute |
| `recompute()` | Request a manual recompute while enabled |
| `captureStableLayout()` | Synchronously publish and return the current exact live page layout when available, including markup-view Revision geometry; print/PDF independently reject that geometry for a clean final projection |
| `print()` | Build clean final-projection print pages; reuses live measurements only when no revision records remain |
| `exportToPdf(name, options?)` | Browser print or host-native PDF; revision conflicts throw, and revision records force a readonly final-projection reflow |

```typescript
const pagination = new PaginationPlugin({
  enabled: false,
  printShortcut: true,
  experimentalSparseView: true,
})
const doc = new BlockCraftDoc({/* ... */ plugins: [pagination]})

pagination.enable()
pagination.updateConfig({
  pageSize: 'A4',
  margins: {top: 72, right: 72, bottom: 72, left: 72},
  header: {center: '{page:roman-upper}', distance: 48},
  footer: {center: '第 {page:chinese} 页 共 {total:chinese} 页', distance: 48},
})
await pagination.exportToPdf('document.pdf')
pagination.disable()
```

Async business blocks can prepare the isolated export copy before measurement:

```typescript
await pagination.exportToPdf('document.pdf', {
  prepareDocument: async ({doc, root, signal}) => {
    await businessExportCoordinator.reloadAndWait(doc, {root, signal})
  },
  stability: {quietFrames: 2, timeoutMs: 10000},
})
```

`prepareDocument` never receives the live collaborative document. It runs only
after the readonly snapshot copy has initialized and must resolve when business
views are semantically ready to measure. Business blocks may fetch fresh data;
they do not need to freeze their payload. BlockCraft then prepares images/fonts
and waits for DOM plus block-size quiet frames before pagination. Rejecting the
hook fails export with `layout-not-ready`; `resourcePolicy: 'best-effort'` only
converts the final generic stability timeout to a warning and does not swallow a
business preparation failure.

The plugin changes only local DOM/CSS view state. It never writes Yjs and produces no Undo item. `print()` and `exportToPdf()` obtain the complete clean document through `doc.revisions.projectFinalSnapshot()`, so virtualized offscreen blocks are included without mounting editor views merely to serialize them. Pending revisions project as accepted, rejected revisions are reversed, and active decision or structural conflicts throw `RevisionConflictError`. Markup geometry is never reused while revision records remain.

Live pagination supports a configured scroll container that is an outer
ancestor rather than the root's direct parent. The actual scroll container
continues to drive viewport observation and virtualization; the root's direct
parent becomes the page-frame layout surface. This keeps page sheets aligned
with content even when host-owned headers or wrappers precede the editor.

Built-in heading paragraphs are independent pagination items; heading styling
does not implicitly keep the following Block on the same page. A breakable
top-level text Block whose natural stride is at most one regular content page
always stays whole and moves to the next page when the current remainder is too
small. Only a text Block that is itself taller than one regular content page is
split at safe visual-line boundaries. Live layout pairs every pixel boundary
with its Y.Text UTF-16 anchor and applies reversible zero-model-length gaps;
stable printing consumes the same pixel fragments. If the mounted Runtime cannot
apply every anchor, the screen uses an atomic fallback and printing rejects that
snapshot so its readonly document can remeasure all lines. Short text Blocks
never pay the Range line-measurement cost. In an oversized paragraph containing
a wrapped inline object, the object and its complete exclusion band (including
single-side wrap gap or dual-side fragment group) stay together, but safe visual
lines outside the band continue across pages. Live and readonly print paths use
the same exclusion-band rule. During pointer/IME/object-layout leases, the
controller retains the previous stable projection and recomputes after the
wrapped layout refresh finishes.

根级 `render-unit`（填写区）及旧快照中已存在的直接嵌套填写区在分页时展开完整内容，手动高度保留在模型中，退出分页恢复。填写区优先利用当前页剩余空间：即使自身不足一页，也按子块边界或内部文本的安全行锚点拆分；当前页没有可用安全切点时才整体下移。普通表格子块仍仅在超页时提供可拆行边界。纯引擎的 `PaginationItem.splitToFillPage?: boolean` 显式启用该规则，默认关闭；普通段落、表格与高亮块不启用。复合锚点保留填写区 ID 与目标子块 ID，沿用 Inline 的零模型长度页缝和表格行投影。分页占位带统一透明裁切，透出纸张、页眉页脚、页边距和原有阴影，不额外计算或填充剩余正文高度。`--bc-region-pagination-clip` 是内部投影状态，不作为宿主配置使用。重测、关闭分页、虚拟化卸载与回滚统一撤销视图投影；稳定打印直接消费同一组像素片段。高亮块（`callout`）复用这一顺序流投影：当前页剩余容量不足时优先整体下移，只有超过整页正文容量才从新页开始拆分；Emoji 仅在首片段出现。填写区与高亮块可沿旧快照中的直接顺序嵌套继续拆分；不改变 Schema 子块白名单。分栏、表格单元格等其他容器仍保持原有边界。

`header` / `footer` customize fixed-height page chrome through the
`left` / `center` / `right` text segments. `{page}` / `{total}` render decimal
numbers; `:roman-upper`, `:roman-lower` and `:chinese` modifiers provide Word-like
number styles (for example `{page:roman-upper}`). `distance` measures a header
from the top sheet edge and a footer from the bottom edge, independently of body
margins. Chrome inside the margin band does not consume extra body capacity;
only the part crossing the body boundary is deducted. Omitting `distance`
falls back to the matching top/bottom margin and preserves the previous
margin-plus-height layout. Runtime `updateConfig()` immediately updates both
the root padding and pagination geometry. Non-finite or negative heights fall
back to the 24px default instead of corrupting the layout. Page chrome is intentionally non-wrapping. Arbitrary
Angular/DOM content that belongs only to the first page uses the separate
`documentHeader` option. The plugin temporarily projects that original element
into the root pagination surface, constrains it to content width and tracks its
border-box with one `ResizeObserver`; measured height plus the configured gap
participates in first-page capacity and page-gap projection. Disable/destroy
restores the element exactly.

An actual table row taller than `contentHeight` is no longer treated as one overflowing fragment. The live measurement path derives safe continuation anchors from direct child-Block boundaries and complete visual text lines, then runs every logical cell as a parallel flow. Block/cell-start anchors use reversible margin offsets on existing Block hosts; only text-line anchors need transparent zero-model-length Inline markers. One table-level mask paints every sheet/background band in the shared table coordinate system. The stable print layout installs a readonly compressed projection and uses the same fragment offsets. The table's virtual flow height and every internal sheet gap are included in sparse Projection extents, so blocks after the table start at the same sheet coordinate in exact live, sparse live and print layouts. Composition keeps the previous stable projection until `compositionend`.

This cell-flow path is activated only when one physical `<tr>` is itself oversized. Ordinary rowspan/colspan tables keep the existing row-boundary policy; a content-bearing rowspan spanning several otherwise normal-height rows remains keep-together at the covered row boundaries. An irreducible nested atomic block is capped locally to `--bc-page-content-height` with clipping and no cell-level scroll container.

The default `experimentalSparseView: false` path preserves the existing exact live behavior: `enable()` acquires a full-document virtualization lease and `disable()` releases it after view cleanup. With `experimentalSparseView: true` and root virtualization enabled, the paginated Projection drives viewport/spacer geometry without that lease. Mounted roots are measured; offscreen roots use configured flavour estimates until mounted. Gap, table-break and height-lock state is cached as pure layout data and replayed only for mounted roots. Model text/props/structure updates are frame-coalesced; the current pagination engine still performs an `O(N)` scan of cached numbers.

The sparse option is a Phase C rollout switch, not yet the default exact live-pagination mode. A non-exact sparse result is not reused for `print()` or `exportToPdf()`; those operations use the complete readonly reflow path. A host that creates its own isolated readonly export copy should wait until that copy is exact and call `captureStableLayout()` synchronously with its snapshot capture. That stable layout—not a second print-time measurement—is the authoritative page model. `exportToPdf()` opens a browser print dialog by default, or invokes a `PaginationPdfHostBackend` while the current top-level WebView print mirror is mounted. It does not return PDF bytes. The readonly path uses BlockCraft block components, not snapshot-viewer or DOM rasterization. Explicit `options.pagination` means a new reflow. Register `PageDividerBlockSchema` to expose manual page breaks. The package intentionally does not publish a settings component: host UI reads `plugin.config` and sends changes through `plugin.updateConfig(...)`; the playground keeps its own debug-only panel as an integration example.

For a host-managed readonly copy whose pagination projection is already active,
finish business preparation plus image/font preparation first, then perform one
synchronous `captureStableLayout()` immediately followed by snapshot capture.
Do not add a generic DOM-silence wait on the active paginated root: oversized
cell-flow measurement temporarily clears and restores its own projection, so
observer callbacks do not mean the final break model is invalid. Fixed-page
assembly performs its own final stability gate. That gate keeps full subtree DOM
mutation coverage, but observes resize only for physical pages, direct page
layers and top-level slots/fragments, avoiding one observer target per deeply
cloned table cell/text block.

Atomic block height follows painted overflow, not raw internal scroll geometry. When the top-level host's effective vertical overflow is `visible`, pagination includes `max(offsetHeight, scrollHeight)` so Safari iframe/embed cards that paint beyond their host remain intact. For `hidden`, `clip`, `auto` or `scroll`, pagination uses `offsetHeight` because the excess is clipped or contained. Live measurement, export fallback measurement and stable-layout validation all use this same rule; hosts should express intentional clipping/scrolling on the block host instead of compensating with export-only margins.

Stable `PaginationItem.height` also includes the block's captured tail spacing in
`trailingSpacing`. Paginated printing freezes this value before adding flow
sentinels or reparenting blocks into page boxes. Do not recompute a stable item's
margin from the print DOM: `:last-child` can change even when content geometry is
unchanged, especially after an oversized table followed by a terminal paragraph.

The mounted mirror already owns exact physical paper geometry. Each fixed-height
slot naturally occupies one physical page; never add an adjacent-slot forced
page break, because a browser that has already advanced at the slot boundary will
emit an empty page for the second break. A native `PaginationPdfHostBackend` must
print it at `1:1` and disable horizontal shrink-to-fit; otherwise page width
fitting also rescales slot height and breaks the captured page boundaries. The
root `placement-layout` is projected as a global absolute plane on every print
page rather than moved with its zero-height tail slot. Pass a real host document
header through `PrintRenderResult.leadingContent`. BlockCraft stages that exact
DOM inside the final paper/content width, waits for it to stabilize, validates it
against the captured first-page geometry, and mounts it at z=2 above body z=1;
do not synthesize a replacement block or measure the header in a wider host.
Keep `data-bc-placement-container` and `isolation: isolate` on `.bc-print-content`
(and do not override `[data-blockcraft-root="true"] { isolation: isolate; }`) so
`under (-1) / flow (auto) / over (15)` stacking remains identical across editor,
snapshot-viewer, and print. In flow, live pagination, and print,
the plane starts at `0/0` inside the root content box and fills its width.
Fixed-page assembly uses a fresh canonical wrapper around the captured placement
content, requires that wrapper's `offsetParent` to be `.bc-print-content`, and
lays out the hidden build surface at viewport `0/0` for WebKit-safe geometry.
Root padding is not encoded into fixed `position.x/y`. Strict mode reports `layout-diverged`
if a non-empty plane has no readonly DOM.
`captureStableLayout()` publishes the canonical placement content-box origin and
width from the same resolved pagination geometry as the page breaks. It never
converts a live DOMRect back into layout data, so host padding, CSS zoom, WebView
scale and transforms cannot change fixed placement coordinates. The projector
applies only the later-page vertical stride.
`PrintRenderResult.placementOriginX/Y` and `placementWidth` remain compatibility
diagnostics for older host-managed stable layouts. If stable
first-page geometry includes an external document header but a generic readonly
provider cannot render that element, the body still keeps the same leading
offset; otherwise normal flow and every absolute object would diverge by the
header height.
The pagination surface is never narrower than its sheet. This prevents Chromium
from safe-aligning an overflowing flex root to the start while the absolute page
backdrop remains centered. Root, backdrop, and external header use the same
`left:50% + translateX(-50%)` centerline; narrow hosts scroll horizontally.
WordArt uses the real CSS text node in editable, readonly, snapshot and inline
rendering. Font, fill, gradient, outline, shadow and effect transform are all
projected onto that same node, so the caret, selection and drag proxy cannot
diverge from a second SVG glyph layer. Fixed-page assembly keeps the cloned text
box and only freezes deterministic CSS props; it never reads Range/DOMRect.
Because WKWebView native PDF can paint `background-clip:text` gradients as a
full rectangle, print degrades gradient fill to its first configured color.
Solid fill, font metrics, stroke, shadow and transform remain unchanged.

---

## TranslatePlugin

> `plugins/translate/translate.plugin.ts` — Paragraph-level translation.

Integrates with `BlockControllerPlugin` to add a "翻译段落" menu item. Calls a consumer-provided translation service, shows an inline preview below the paragraph, and lets the user apply (replace) or append the translated text.

### Configuration

```typescript
new TranslatePlugin(options?: TranslatePluginOptions)
```

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `service` | `TranslatePluginService` | `null` | **Required to activate.** Consumer provides `translate()` and `getSupportedLanguages()` |
| `sourceLang` | `string` | `'auto'` | Source language code |
| `defaultTargetLang` | `string` | `'chinese_simplified'` | Default target language |
| `targetLangWhenSourceIsChinese` | `string` | `'chinese_simplified'` | Fallback when source is Chinese |
| `menuSectionTitle` | `string` | `'翻译'` | Block-controller menu section heading |
| `menuLabel` | `string` | `'翻译段落'` | Menu item label |
| `menuIcon` | `string` | `'bc_fanyi'` | Menu item icon class |
| `persistLastTargetLang` | `boolean` | `true` | Persist selected language to localStorage |
| `targetLangStorageKey` | `string` | `'blockcraft.translate.lastTargetLang'` | localStorage key |

### Consumer-Provided Service Interface

```typescript
interface TranslatePluginService {
  translate(text: string, options: DocTranslateOptions): Promise<string>;
  getSupportedLanguages(): Promise<TranslateLanguageOption[]>;
}
```

### Public API

| Method | Description |
|--------|-------------|
| `setService(service)` | Replace the translation service at runtime |
| `createBlockControllerOptions()` | Returns `{ blockMenuResolver, blockMenuActionHandler }` to spread into `BlockControllerPlugin` options |

### Usage Example

```typescript
const translatePlugin = new TranslatePlugin({
  service: myTranslateService,
  defaultTargetLang: 'english',
});

// Compose with BlockControllerPlugin
new BlockControllerPlugin({
  ...translatePlugin.createBlockControllerOptions(),
})
```

### Notes

- Requires `BlockControllerPlugin` for the menu integration; use `createBlockControllerOptions()` to compose
- Shows `TranslationPreviewComponent` inline with loading/error states
- Supports multi-language selection with localStorage persistence
