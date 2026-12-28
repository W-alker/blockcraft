# BlockCraft: Inline & Keyboard Binding Plugins

> **Level 1: Plugin Reference** — Read `blockcraft-plugins-ref.md` for the full index.
>
> Last updated: 2026-12-28

## Inline Extensions

### InlineLinkExtension

> `plugins/inline-link-extension/` — Hyperlink interactions and editing.

宿主可在 Doc 注入器提供 `LINK_BLOCK_RESOLVER`，将业务链接解析为注册块（flavour、params、label），
或明确 blocked / unhandled；只有 unhandled 回退为内置网页。菜单和执行共享合同，支持 Promise 和 AbortSignal，
执行重新解析并以相对范围校验源链接。链接打开、编辑、解除和转卡片仍沿用原规则。
`switchView('embed')` 现在异步解析宿主目标，返回 Promise<void>；无 resolver 时保留原转换结果。
完整 Provider 和异步边界见 `blockcraft-app.md`。

Handles inline link clicks (编辑模式单击显示工具栏、双击导航；整篇文档只读时单击直接导航，拖选文字和右键不导航，双击只导航一次；单个块锁定仍保留原工具栏行为), provides link editing/unbinding/copying, and supports direct conversion to card or embed views.

#### Configuration

```typescript
new InlineLinkExtension(openLink?: (link: string) => void)
```

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `openLink` | `(link: string) => void` | `(link) => window.open(link, '_blank')` | Custom link navigation handler |

#### Toolbar Actions

| Action | Behavior |
|--------|----------|
| `open-link` | Navigate to URL via `openLink` callback |
| `edit-link` | Open `LinkEditFloatDialog` for editing |
| `unbind-link` | Remove the link format, keep text |
| `copy-link` | Copy URL to clipboard |
| `switch-view` | `card` 转网页卡片，`embed` 直接转嵌入；与卡片、嵌入工具栏形成三种视图互转 |

#### Public API

| Method | Description |
|--------|-------------|
| `openToolbar(target, link, block)` | Show the link toolbar for a specific link element |
| `closeToolbar()` | Dismiss the toolbar |
| `onEditLink(target, block)` | Open the link edit dialog |
| `switchView(view?: 'card' \| 'embed')` | 转换当前链接；默认 `card` 保持旧调用方式 |
| `tryGetLink(target)` | Get the `href` from a link element |
| `getLinkInfo(target)` | Get `{ textRange, text }` for a link element |

独立链接直接替换整块，不留下空段落；正文中的链接转换为独立卡片/嵌入块，
两侧文字保留原格式与段落属性。转换经过一次 DocChain/DocCRUD 事务，并选中新目标。
转换捕获源选区并建立独立撤销边界；撤销/重做恢复对应视图的光标或块选中状态。
提交前重查实例存活、只读和父容器插入限制，禁止先删除文字再发现目标不能插入。
嵌入优先使用 `embed`；只装配旧平台 schemas 的宿主继续回退到 Figma/掘金，
其他网页、HTML 文件链接和平台地址需注册 `EmbedBlockSchema`。非 HTTP/HTTPS 链接不提供嵌入入口。

#### Usage Example

```typescript
// Custom link handler: open internal links in the same tab
new InlineLinkExtension((link) => {
  if (link.startsWith('/internal')) {
    router.navigate([link]);
  } else {
    window.open(link, '_blank');
  }
})
```

---

### BgTagNavigationPlugin

> `plugins/bg-tag-navigation/` — Secondary entrypoint **`@ccc/blockcraft/plugins/bg-tag-navigation`** (opt-in, not bundled in root). Headless-first navigation plugin for background-graphic inline tags (`a:bg`) with a pluggable presentation layer.

运行时 ID 为 `bg-tag-navigation`，作为独立二级子包 `@ccc/blockcraft/plugins/bg-tag-navigation` 按需导入（不在 `createBundledEditorCapabilities()` 默认装配中，不增加 `@ccc/blockcraft` 主包体积）。
核心层仅负责标签点击识别、按块增量模型索引、虚拟滚动块揭示与租约、同步瞬时居中滚动、编辑态折叠光标同步、临时脉冲高亮环以及响应式状态流 `state$` / `tagClick$`；展示层通过 `options.presenter` 完全可替换：

- **默认内置悬浮条**（省略 `presenter`）：由 `createDefaultBgTagNavigationPresenter` 挂载单个常驻 CDK Connected Overlay（`BgTagNavigationToolbarComponent`，`allowReadonly: true`），展示 `同名 / 全部` 切换、`当前 / 总数` 与首尾循环 `上一个 / 下一个`。
- **宿主替换自定义浮层/面板**（`presenter: BgTagNavigationPresenterFactory`）：宿主接收 `BgTagNavigationPresenterContext`（`doc`、`rootHost`、`state$`、`getAnchorRect()`、`navigate()`、`navigateTo()`、`setScope()`、`close()`），返回 `{ update, updatePosition?, containsTarget?, dispose }`，即可完全自定义外观与交互而复用全部底层跳转能力。
- **纯无头模式**（`presenter: false`）：不创建任何内置浮层，默认 `autoDismiss: false`，宿主通过侧边栏/底栏订阅 `plugin.state$` / `plugin.tagClick$` 并直接调用 `open()` / `navigate()` / `navigateTo()` / `setScope()` / `close()`。

- **双态与共存边界**：编辑态与只读态均可用；同时具备 `a:link` 与 `a:bg` 的片段由 `InlineLinkExtension` 优先接管点击；拖选文本、双击、IME 组词与拖拽期间不弹出；跳转时同步瞬时居中滚动、在编辑态将折叠光标移至目标标签末尾（同步刷新顶部工具栏，只读态不改写选区，不产生范围选区以避免误触发 `FloatTextToolbarPlugin`），并以 `FakeRange` 绘制临时外环高亮（`.bc-bg-tag-jump-highlight`）。
- **增量缓存与虚拟滚动**：会话期间按块缓存 `doc.model` 扫描结果（跳过 `display: 'none'` 的合并表格单元格），`textChange$` 仅增量重扫变更块，连续上下跳转零 `Y.Text.toDelta()` 开销；连续相同 `a:bg` + `s:background` 合并为单个逻辑标签，跨换行或行内 Embed 拆分；虚拟滚动下目标块未挂载或离屏时自动调用 `doc.virtualization.scrollToBlock(blockId)` 揭示并做次帧位置稳定校正。
- **动态同步与清理**：仅在会话打开期间挂载相关交互与模型变更监听；根宿主投影 `data-bc-bg-tag-nav="true"` 启用指针手势，关闭与销毁时释放全部租约、定时器与展示层实例。

#### Configuration

```typescript
new BgTagNavigationPlugin(options?: BgTagNavigationPluginOptions)
```

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `defaultScope` | `'same-text' \| 'all'` | `'same-text'` | 打开会话时的默认跳转范围 |
| `highlightDurationMs` | `number` | `1500` | 跳转后临时高亮环持续时长（毫秒）；传 `0` 关闭高亮 |
| `presenter` | `BgTagNavigationPresenterFactory \| false` | `createDefaultBgTagNavigationPresenter` | 传工厂函数替换展示层，传 `false` 进入纯无头模式 |
| `syncSelection` | `boolean` | `true` | 编辑态跳转后是否将折叠光标移至目标标签末尾（只读态永不改写选区） |
| `autoDismiss` | `boolean` | 有 presenter 时 `true`，无头模式 `false` | 外部点击 / Escape / 输入 / 选区移开时是否自动关闭会话 |
| `onTagClick` | `(ctx: BgTagClickContext) => boolean \| void` | — | 点击拦截回调；返回 `true` 跳过默认打开逻辑 |

#### Public API

| Member | Description |
|--------|-------------|
| `state$` / `state` | 响应式只读导航状态快照（`open`、`scope`、`activeEntry`、`currentIndex`、`total`、`sameTextCount`、`allCount`、`entries`、`allEntries`） |
| `tagClick$` | 每次有效点击非链接背景图形标签时触发 `{ entry, block, event }` |
| `isOpen` / `scope` / `activeEntry` | 当前会话状态、匹配范围与锚定标签快捷读取 |
| `getEntries(scope?)` | 扫描/读取文档内全部或当前同名背景图形标签列表 |
| `getAnchorRect()` | 读取当前锚定标签的实时视口矩形（供宿主自定位浮层使用） |
| `open(entry, options?)` | 编程式打开并跳转到指定标签（支持自定义 `scope` / `scroll` / `highlight` / `syncSelection`） |
| `navigate(direction, options?)` | 按 `'prev' \| 'next'` 首尾循环跳转（无头态未打开时亦可直接从首/尾启动） |
| `navigateTo(entry, options?)` | 直接跳转到文档内任意指定标签 |
| `setScope(scope)` | 在 `'same-text'` 与 `'all'` 之间切换匹配范围（关闭态亦可预设） |
| `close()` | 关闭会话、释放展示层与临时高亮及会话监听 |

#### Host Customization Example

```typescript
import { createBundledEditorCapabilities } from '@ccc/blockcraft';
import { BgTagNavigationPlugin } from '@ccc/blockcraft/plugins/bg-tag-navigation';

const capabilities = createBundledEditorCapabilities();

// 方式 1：默认开箱悬浮条
const defaultPlugin = new BgTagNavigationPlugin();

// 方式 2：替换浮层展现（沿用点击触发与自动关闭生命周期）
const customPlugin = new BgTagNavigationPlugin({
  presenter: (ctx) => {
    const panel = mountHostTagPopover(ctx);
    return {
      update: (state) => panel.setState(state),
      updatePosition: () => panel.reposition(ctx.getAnchorRect()),
      containsTarget: (node) => panel.el.contains(node),
      dispose: () => panel.destroy(),
    };
  },
});

// 方式 3：纯无头模式，由宿主侧边栏/底栏接管展现
const headlessPlugin = new BgTagNavigationPlugin({ presenter: false });
headlessPlugin.state$.subscribe((state) => {
  hostSidebar.renderTags(state);
});

const plugins = [...capabilities.plugins, headlessPlugin];
```

---

### MentionPlugin

> `plugins/mention/` — `@`-mention with pluggable panel.

Detects the trigger character (`@` by default), inserts it into `Y.Text`, opens a consumer-provided panel for search/selection, and on confirmation replaces the `@keyword` span with a `{mention}` embed delta.

#### Configuration

```typescript
new MentionPlugin(config: MentionPluginConfig)
```

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `panel` | `MentionPanelFactory` | **required** | `(ctx: { doc, rect, block?, getOriginRect?, getKeyword? }) => IMentionPanel` — provides all UI and search logic |
| `trigger` | `string` | `'@'` | Character that opens the mention panel |
| `onMentionClick` | `(id, type, event) => void` | — | Callback when a rendered mention embed is clicked |
| `onConfirm` | `(data, { block }) => boolean \| void` | — | Host opt-out, called after the `@keyword` range is resolved but **before** the embed is inserted. Return `true` to claim the confirm: the plugin removes the `@keyword` and inserts **no** embed (no node, no trailing space) — the host applies its own side-effect instead. Falsy → default embed insertion |

#### Consumer-Provided Panel Interface

The `panel` factory must return an object implementing `IMentionPanel`:

| Method / Property | Type | Purpose |
|-------------------|------|---------|
| `onKeywordChange(keyword)` | `(string) => void` | 普通输入防抖通知；转交 Tab 前同步最新模型关键词，相同关键词不重复通知 |
| `onKeydown(e)` | `(KeyboardEvent) => boolean` | Plugin forwards nav/confirm keys; return `true` to consume |
| `onConfirm` | `Observable<IMentionData>` | Panel emits confirmed selection |
| `updatePosition(rect)` | `(DOMRect) => void` | Plugin calls on scroll to reposition |
| `dispose()` | `() => void` | Plugin calls when session closes |

面板工厂的 `ctx.getKeyword?.()` 可在鼠标切换数据源时直接读取当前模型关键词，
不触发请求，也不等待普通输入的 300ms 防抖。返回 `null` 表示会话、触发符或光标范围失效；
旧运行时可能不提供此方法，兼容面板可回退到最后收到的关键词。
键盘 Tab（含 Shift+Tab）转交给 `onKeydown` 前，框架会先同步一次最新关键词；
IME 组词期间不转交，提交后使用最终模型文本。面板无需解析 DOM 或复制提取逻辑。

默认 `createDefaultMentionPanel({request})` 的键盘和鼠标切换均使用上述最新关键词，
同一轮关键词同步与 Tab 切换合并为一次请求，旧请求响应和销毁后响应不会覆盖新结果；
同时优先以 `ctx.block` + `ctx.getOriginRect` 接入 `fitToAvailableSpace: true` 与 8px 间距（优先下方 `bottom-left` → `top-left`），
避免在编辑区空间不足或异步列表撑高时向上平移遮盖正在输入的 `@keyword`。
自定义完整面板应同样开启 `fitToAvailableSpace: true`、传入 `target: ctx.block` 与 `getOriginRect: ctx.getOriginRect`（兼容旧运行时时回退临时锚点），并在内部滚动容器上标注 `data-bc-overlay-scroll-host`、通过 `createConnectedOverlay` 返回的 `updatePosition()` 刷新定位。
自定义完整面板的鼠标 Tab 处理应先读 `ctx.getKeyword?.()` 再切换数据源；
只替换默认面板的 `request` 数据源无需额外适配，普通输入请求频率保持原有防抖节奏。
插件在输入文本、IME 组词更新/提交及块祖先容器滚动时按动画帧合并更新位置，`_getCharRect` 优先选取非零宽高字形矩形以跳过行内 Embed / 跨 `c-element` 边界的前驱零宽矩形。

#### Public API

```typescript
mentionPlugin.openAt(block, index, replaceLength = 0): boolean
```

`openAt()` opens the same mention session at an explicit model position. A
non-zero `replaceLength` atomically replaces that range with the configured
mention trigger before the panel opens; this is how the built-in slash menu
turns `/mention` into `@`. It returns `false` for stale, plain-text-only, or
effectively readonly blocks. Command surfaces must use this API instead of
writing an `@` into contenteditable DOM.

#### Usage Example

```typescript
new MentionPlugin({
  trigger: '@',
  panel: ({ doc, rect }) => {
    const panel = new MyMentionPanel(rect);
    return {
      onKeywordChange: (keyword) => panel.search(keyword),
      onKeydown: (e) => panel.handleKeydown(e),
      onConfirm: panel.confirmed$,
      updatePosition: (rect) => panel.reposition(rect),
      dispose: () => panel.destroy(),
    };
  },
  onMentionClick: (id, type, event) => {
    // navigate to user profile, etc.
  },
})
```

#### Notes

- Uses `OneShotCursorAnchor` for collaboration-safe cursor tracking during the mention session
- `openAt()` is the public bridge for slash menus and other model-owned command surfaces
- A preceding atomic inline Embed is a valid trigger boundary, like a space or
  line break; typing `@` immediately after a date, formula, image or other Embed
  opens Mention rather than treating the Embed as part of a word
- The trigger character is physically inserted into `Y.Text` and removed/replaced on confirm or cancel
- `onConfirm` lets a host block turn a mention into a **side-effect that runs only on the acting client** rather than a CRDT-synced embed node. Use it when every collaborator observing the node would otherwise re-run the effect (e.g. a synced todo adding a task collaborator from `@user` — only the picker should write; others learn via that domain's own realtime channel)

---

### DateInlineExtensionPlugin

> `plugins/date-inline-extension/` — Click-to-edit for the bundled `date` inline embed.
> Runtime plugin ID: `date-inline-extension`.

Clicking a `.bc-inline-date` embed opens a connected overlay holding a
`cs-date-time-picker` and the format list. The list previews each format
against the currently drafted moment rather than showing token strings, so the
author picks by appearance.

#### Configuration

```typescript
new DateInlineExtensionPlugin()   // zero-config
```

#### Behavior

| Aspect | Behavior |
|--------|----------|
| Insertion | Owned by the `/日期` slash command (`inline:date`), not by this plugin |
| Value semantics | **Frozen.** The plugin never subscribes to a clock and never recomputes at render time — see the `date` embed in `blockcraft-embed.md` |
| Commit | Only on 确定. The write replaces the embed, which recreates the DOM node the overlay is anchored to, so live-applying each keystroke would strand the anchor |
| Write path | `applyDeltaOperations([{retain: i}, {delete: 1}, {insert, attributes}])`, with `i` resolved from a live DOM range so a concurrent edit upstream can't misplace it |
| Readonly | Closes on `subscribeReadonlyChange` and on block-level `readonlyManager.stateChange$` |

#### Notes

- The embed's logical length is always 1, so the update is a `delete: 1` +
  re-insert rather than an in-place DOM mutation
- The cursor is restored to `embedIndex + 1` on the next frame, matching
  `FormulaBlockExtensionPlugin`'s inline path

---

## Keyboard Bindings

### CodeInlineEditorBinding

> `plugins/codeEditorBinding.ts` — Keyboard bindings for code and mermaid blocks.
> Runtime plugin ID: `code-inline-editor-binding`.

Handles Enter (newline with indent preservation or block splitting with Shift), Tab/Shift+Tab (insert/remove tabs), and IME composition end for `code` and `mermaid-textarea` blocks.

#### Configuration

No configuration options.

```typescript
new CodeInlineEditorBinding()
```

#### Registered Bindings

| Event | Flavour | Behavior |
|-------|---------|----------|
| `compositionEnd` | `code`, `mermaid-textarea` | Write composed text to Y.Text |
| `Enter` | `code`, `mermaid-textarea` | Insert newline (preserving indent) or split block (with Shift) |
| `Tab` | `code`, `mermaid-textarea` | Insert/remove tab characters (supports multi-line) |

---

### TableBlockBinding

> `plugins/tableBlockBinding.ts` — Keyboard and clipboard bindings for table blocks.
> Runtime plugin ID: `table-block-binding`.

Handles copy/cut of selected cell ranges, table-shaped paste into existing cells, Arrow/Shift+Arrow movement for model-owned cell rectangles, Delete/Backspace to clear cells, and Cmd+A to select entire table.

Table rectangular selection is model-owned when possible: drag-selected cells are written as `table-cell` anchor/head points via `SelectionManager.setTableCellSelection(table, anchorCell, headCell)`. `TableBlockBinding` resolves that intent through the package-internal `TableModelGrid`, so copy/cut/paste/delete/Arrow/Tab use stable cell IDs and model snapshots even when intermediate cell components are not mounted. `TableBlockComponent` only projects the resolved rectangle onto currently mounted master cells with its private `.bc-table-cell-selected` class; it does not build a Component-owned full-table master map. Row ranges, column ranges, and older transient paths still live as explicit table coordinates, so nonstandard documents without a usable model graph retain the bounded component fallback. Malformed real model grids fail closed. Plain Arrow moves/collapses to the adjacent visible source cell, while Shift+Arrow keeps the anchor and extends the head. Delete/Backspace therefore clears every selected master cell instead of only the anchor cell, while ordinary text deletion inside a cell is still left to `InputTransformer`.

The built-in `TableBlockComponent` previews column resizing with an inert blue
viewport guide outside the clipped table subtree instead of changing live
`<col>` widths. Dragging therefore leaves cell content, row heights and
pagination geometry unchanged. Mouse release resolves
the stable source-cell anchor through the current model grid and writes
`colWidths` once; Escape, window blur, a readonly release or
a stale anchor cancel without a write. This behavior has no configuration
option and does not change the `TableBlockBinding` constructor or public API.
The resize handle is a `data-bc-native-input` UI island, so root mouse and
selection controls do not arm a competing text/rectangle-selection gesture
before the table starts resizing. The table capture boundary gives that handle
priority over pagination flow masks and rectangle-selection arming, then stops
the mousedown from reaching later selection handlers. Idle cell `mousemove`
repairs the handle's actual DOM ownership after pagination/Angular projection;
same-cell movement exits through identity checks without reading layout.
At capture time the built-in table also recognizes the narrow right-edge cell
geometry as resize ownership. This covers Safari/WebKit table-cell hit testing,
where a painted absolute handle may still be reported as its `td` or content.

#### Configuration

构造参数保持不变。插件声明并导出 `TABLE_TOOLBAR_INTERACTION`（namespace `tableToolbar`）：
`enabled` 控制表格基础快捷按钮、行列抓手、圆点及格式图标条，所有档位默认 true；`textFocus` 控制单格文字光标的操作圆点，默认 true，专注（immersive/focus）与轻量档为 false。专注保留全屏、自动列宽与显式行列操作，不重新开启全局 controller 或对象布局控件。显式 `enabled: false` 仍关闭这些表格入口。
官方轻量档声明 `textFocus: false`，仍可悬停内部线型行列抓手打开图标条，明确选择单元格区域后直接显示图标条。
单格及区域图标条提供“插入行/列”，hover、点击或 ArrowDown 打开四向插入面板，执行后关闭；行/列与展开态仍用已有直接插入按钮。颜色、对齐 hover 显示独立面板，对齐为两排图标。整表菜单独立由 BlockControllerPlugin 的自有抓手承载。普通文字聚焦只显示圆点；区域拖选完成或 Shift 扩选后直接显示图标工具栏；非折叠文字选区继续由文字工具栏处理，结构菜单互斥。
普通态使用按选区定位的 CDK 菜单；展开/全屏时复用该组件的命令与面板，恢复顶部结构工具栏和底部缩放栏，不重复渲染跟随选区的浮动条。末尾加号隐藏，行列抓手保留。开关与原权限规则仍生效，不影响键盘、剪贴板、列宽拖动或文档数据。
切换相关配置关闭已打开菜单，再按当前选区同步入口；无关插件配置不触发刷新。未安装此插件的表格使用默认策略。

```typescript
new TableBlockBinding()
doc.interaction.configure({preset: 'mixed', overrides: {plugins: {tableToolbar: {textFocus: false}}}})
```

#### Registered Bindings

| Event / Key | Flavour | Behavior |
|-------------|---------|----------|
| `copy` | `table` | Copy selected cells as table snapshot |
| `cut` | `table` | Copy + clear selected cells |
| `paste` | `table` | When clipboard content is a BlockCraft/HTML/Markdown/TSV table, fill existing table cells one-to-one from the focused cell or selected top-left cell; oversized source rows/columns are clipped to the current table, then the range selection UI is cleared |
| `Arrow` | `table-cell` | Move/collapse a model table-cell selection to the adjacent visible cell; boundary arrows are consumed and keep the selection unchanged |
| `Shift+Arrow` | `table-cell` | Extend the model table-cell selection by moving the head cell and keeping the anchor cell fixed |
| `Delete` / `Backspace` | `table` | Clear content of the explicit selected cell rectangle; if there is no rectangle, only a whole-cell block selection falls back to clearing the single selected cell. Plain text deletion inside a cell is left to `InputTransformer` |
| `Cmd/Ctrl+A` | `table-cell` | Select entire table after the current cell content is already fully selected |

#### Public API

| Method | Description |
|--------|-------------|
| `clearCellContent(cells)` | Clear content of given mounted table-cell components; built-in model commands use a private stable-ID write path |

#### Related Table Component API

| Method | Description |
|--------|-------------|
| `table.getExplicitSelectedCoordinates()` | Return the active cell/row/column rectangle only. Unlike `getSelectedCoordinates()`, it never falls back to the current selection's first cell |
| `doc.selection.setTableCellSelection(table, anchorCell, headCell?)` | Store a model-owned rectangular table-cell selection. The browser native Range is cleared and the table component paints the selected rectangle |

### WeatherInlineExtensionPlugin

`plugins/weather-inline-extension/`，运行时 ID `weather-inline-extension`，零配置。
点击行内天气（含 SVG 图标）打开显示格式选择：完整、温度+天气、仅温度、仅天气，均带图标。
已有天气在菜单中显示实际结果；模板显示字段组合，不写入模拟天气。
取消不修改；确定通过 Block 公开 Delta API 替换一个位置，保留天气快照与模板来源，支持 Undo/Redo。
只读文档/冻结块禁止修改，转只读时关闭弹层，协同删除或重渲染使原锚点失效后放弃提交。
`createBundledEditorCapabilities()` 默认包含此插件。

### PersonInlineExtensionPlugin

`plugins/person-inline-extension/`，运行时 ID `person-inline-extension`，零配置。
点击 `person` 原生行内素材打开“行内人员格式”：仅姓名、头像＋姓名、姓名＋部门/职务、头像＋姓名＋部门/职务。
不改变已定格人员或模板来源，字号继承段落；默认蓝色，悬停加同色下划线，显式文字颜色可覆盖。原生 Delta 替换支持撤销重做。
文档/块只读、协同删除及锚点失效时禁止写入；进入只读关闭配置，销毁释放监听。
创建人由宿主建档时传给 `materializeInlinePersonSnapshots()`，插件不访问业务人员服务。

### 天气手动刷新

行内天气弹窗右上角提供“刷新天气”单图标按钮（悬停提示，加载时显示单个转圈图标），沿用 `weatherDate`，旧快照无日期时查实时值；模板创建意向不提供刷新入口。成功通过公开 Delta API 替换快照并保留其他属性及当前显示格式、支持撤销，随后关闭；失败保留旧值并允许重试。取消或销毁弹窗中止等待，协同锚点失效及只读时不写入。

主动刷新成功/失败通过 `doc.messageService`（`DocMessageService`）提示，弹窗不额外渲染结果文案；取消或失效请求不提示。
