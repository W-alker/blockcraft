# BlockCraft: Text Formatting Plugins

> **Level 1: Plugin Reference** — Read `blockcraft-plugins-ref.md` for the full index.
>
> Last updated: 2026-12-28

## 段落固定值行距（未发布）

“段落设置 → 间距 → 行距”新增“固定值”（`fixed`）模式，右侧“设置值”输入框自动切换为 `pt` 单位（范围 `6 ~ 240 pt`，步进 `1`，精度 `1`，首次切入按当前有效行高换算预填），右侧迷你预览实时反映固定行高；固定工具栏行距下拉按钮回显 `<n>pt`，并新增「固定值…」快捷入口直达弹窗并聚焦输入框。`ITextCommonAttrs.paragraph`、`ParagraphSettingsDialogData.paragraph`、`ParagraphSettingsDialogResult.patch` 与格式刷 `FormatBrushController` 均新增可选 `lhf?: number | null`，`TextToolbarHelper.updateBlockProps()` 在写入 `lhf` 与 `lh` 时自动互斥清理对端字段；清除格式、套用标题与空标题回车同步重置 `lhf`。

## 段落悬挂缩进（未发布）

“段落设置 → 缩进 → 特殊格式”新增“悬挂缩进”（`hanging`），与“无”（`none`）、“首行缩进”（`first-line`）三选一互斥，共用 0–20 字符（步长 0.5）缩进量输入与右侧多行实时预览。`ITextCommonAttrs.paragraph`、`ParagraphSettingsDialogData.paragraph` 与 `ParagraphSettingsDialogResult.patch` 均新增可选 `hi?: number | null`（`undefined` 表示多选混合），`TextToolbarHelper.updateBlockProps()` 在写入正值 `hi` 时自动清理目标块已有的 `fli`（反之亦然），并对不支持特殊缩进的列表块自动跳过。

## 段落方向能力移除（未发布）

段落设置和格式刷不再提供或写入文字方向，`ITextCommonAttrs.paragraph` 不再包含 `dir`。首行缩进、对齐、行距和段前／段后间距保持原有事务及混合值规则。对象 `textDirection` 不受影响。

## 编辑交互模式与工具栏（未发布）

模式入口位于 Playground 左侧调试台，由宿主调用 `doc.interactionMode.set()`；
`bc-fixed-toolbar` 不提供模式切换，simple/full 仍仅控制工具栏密度。
固定工具栏监听模式变化并取消未完成的绘制插入，订阅随工具栏销毁。

`FloatTextToolbarPlugin` 声明 `textToolbar.enabled`，`TextMarkerPlugin` 声明 `textMarker.enabled`，默认开启，immersive 预设关闭。策略变化立即关闭已有浮层，后续选区／selectEnd 不再打开；原有 `FloatTextToolbarPlugin({enabled})` 和 `setEnabled()` 与文档策略取 AND，不会被模式切换覆盖。加粗等格式快捷键保持可用，关闭浮层不卸载命令插件。

## 文字浮动工具栏的选区停留时间（未发布）

`TEXT_TOOLBAR_INTERACTION` 新增 `textToolbar.openDelay`：0–2000 的整数毫秒，默认 200。
官方轻量、混排、布局和设计档统一使用默认 200ms；专注仍通过 `enabled: false` 关闭。显式延迟覆盖仍然优先。
选区继续变化时重新计时；切换本插件的开关或延迟取消旧任务并关闭当前浮层，等待下一次选区变化。
`setEnabled(false)` 也取消旧任务；其他插件配置变化不会打断计时。销毁时清理订阅与计时。
显式 `openToolbar()` 不等待延迟，仍遵守启用、选区与权限检查；固定工具栏、格式快捷键、
只读自定义动作的授权规则和代码块标记工具栏均不改变。
文字浮层内容采用 180ms 淡入、轻微上移和缩放入场；减少动态效果时使用 80ms 纯淡入。动画不改变 CDK 定位宿主，也不增加显示等待。

```typescript
doc.interaction.configure({preset: 'mixed', overrides: {plugins: {textToolbar: {openDelay: 650}}}});
```

## 只读动作的显示策略（0.12.28）

`FloatTextToolbarPlugin({readonlyDisplayPolicy})` 默认使用 `'follow-editing'`，保留原来的 AND 开关语义。
显式选择 `'independent'` 时，仅只读文档或锁定选区上的 `readonlyExtraItems` 独立于 `enabled`、
`setEnabled()` 和 `textToolbar.enabled`；切换编辑档位或浮层偏好不会关闭这些只读动作或取消其等待。
可编辑选区仍服从原有编辑开关，宿主不需要覆盖 `doc.interaction` 或在读写切换时同步开关。
两种策略共用 `textToolbar.openDelay`、选区校验、权限 visible、浮层定位与销毁；改变等待时间仍取消旧任务。
只读动作没有内置业务授权，显示前和点击前仍检查 `visible`；不会放开格式快捷键或文档写入。

```typescript
new FloatTextToolbarPlugin({
  enabled: false,
  readonlyDisplayPolicy: 'independent',
  readonlyExtraItems: [{name: 'comment', value: 'comment', label: '添加评论', visible: () => canComment()}]
});
```

## 应用标题时恢复默认字号与行高

固定／浮动工具栏通过 `TextToolbarHelper.applyHeading(level, selection?)` 应用标题，
对选区覆盖的完整可编辑段落生效，即使只选中其中几个字。`level` 为 1–4；
`applyHeadingToBlocks(level, blockIds)` 提供同一命令的稳定 ID 入口，支持未挂载段落。
命令设置 `heading`，删除段落 `fs / pfs / lh`，清除全文及 `textDefaults` 中的
`t:px / t:fs / s:fontSize / s:font-size / s:lineHeight / s:line-height`，
并清除当前光标待输入格式中的对应覆盖。字体族、字重、颜色、链接、段落间距等保留。
重新应用同一级标题也执行清理；随后仍可通过原字号／行高命令建立局部覆盖。

`null` 表示取消标题，保留原有直接格式，不执行上述清理。代码等纯文本块跳过；
写入前检查全部目标的属性及文字格式权限，在一个事务中修改，不挂载全文或读取布局。
默认标题字号与行高继续由现有主题定义，本次不增加文档样式配置。
底层 `updateBlockProps({heading: ...})` / `DocCRUD` 保持原行为，不隐式清除格式；
自定义 UI 要获得“应用标题”语义，应显式调用新命令。

## 文本与段落设置入口

右键“段落设置…”与固定工具栏共用内部 `TypographySettingsController`，复用已有段落弹窗与
`ToolbarSelectionSession`。设置目标、只读检查、字体/段落事务和取消恢复统一处理；
右键入口无需固定工具栏组件。字体、段落数据格式与原工具栏入口保持兼容。
浮动文字工具栏默认延迟 200ms，可通过 `textToolbar.openDelay` 覆盖。

## 独立字重

“文本设置 → 字体”新增字重下拉框，提供文档默认和 100–900 预设，预览随草稿变化，确认后才写入正文。
混合选区显示“多种字重”，未编辑字重时不改写原值；只改倾斜也不重置已有的 500/600 等字重。
字形的加粗／常规选项与字重同步；工具栏 B 和 Cmd/Ctrl+B 通过共享格式化路径清除数值覆盖并切换旧加粗属性。
格式刷复制统一字重，混合字重不覆盖目标；清除格式移除字重。光标设置仅影响后续输入，完整段落设置也更新段落标记。
`FontSettingsDialogData.fontWeight` 可选，number 表示字重、null 继承、显式 undefined 表示混合；结果写入 `attrs['s:fontWeight']`。

## 当前输入格式

文字工具栏通过 `TextToolbarHelper` 与 Input 的持续格式状态交互。
光标处的字号、字体及字样命令持续作用于后续输入、删除和续写，直到用户修改格式或移动光标。
局部文本选区命令只修改所选文字；完整段落的命令同时更新 `props.textDefaults`。
空段落命令更新段落标记和本地输入状态，回显、导航和保存重开都继承该格式。
编辑后的续写保留选区公共格式；标题／引用段尾回正文按下一段样式规则重置覆盖。
自定义工具栏继续使用 `formatText()` / `formatTypography()` / `formatFontSizePixels()`，
无需自行保存最后一次格式。状态生命周期和兼容方法见 `blockcraft-input.md`。

## 段落对齐

固定工具栏、浮动文字工具栏、块菜单和段落设置均提供左／中／右／两端／分散对齐。
持久化新值为 `justify` 和 `distributed`，通过既有 Block/DocCRUD 写入，保持协同、撤销与只读保护。
段落设置使用下拉框容纳五种选项，预览同时投影末行与字符分配规则。
外部工具栏若维护对齐白名单，应接受这两个新值；无需迁移旧文档。

## FloatTextToolbarPlugin

> `plugins/float-text-toolbar/rich-text-toolbar.ts` — Floating rich-text formatting toolbar shown on text selection.

Shows a formatting toolbar after a non-collapsed text selection settles (200ms by default; configurable through `textToolbar.openDelay`). Provides bold/italic/underline/strikethrough/code shortcuts and extensible custom buttons. Model-owned table-cell rectangle selections do not open this toolbar, and text-shaped selections that cross different table cells are also ignored so table rectangle UI cannot be mistaken for a rich-text range. Normal text selection inside a single table cell still opens the toolbar.

### Configuration

```typescript
new FloatTextToolbarPlugin(options?: FloatTextToolbarPluginOptions)
```

| Option             | Type                     | Default | Description                       |
| ------------------ | ------------------------ | ------- | --------------------------------- |
| `enabled`          | `boolean`               | `true`  | 编辑浮层开关；默认同时约束只读动作 |
| `readonlyExtraItems` | `IToolbarMenuItem[]`   | `[]`    | 只读选区的显式动作 |
| `readonlyDisplayPolicy` | `'follow-editing' \| 'independent'` | `'follow-editing'` | 只读动作是否跟随编辑显示开关 |
| `extraItems`       | `IToolbarMenuItem[]`     | `[]`    | Extra buttons appended to toolbar |
| `onExtraItemClick` | `(item, doc) => boolean` | —       | Handler for custom button clicks  |

Each `IToolbarMenuItem` supports an optional `visible` predicate:

```typescript
interface IToolbarMenuItem {
  name: string;
  icon: string;
  label: string;
  visible?: (selection: BlockCraft.Selection) => boolean;
}
```

### Built-in Hotkeys

| Shortcut     | Action        |
| ------------ | ------------- |
| `Cmd/Ctrl+B` | Bold          |
| `Cmd/Ctrl+I` | Italic        |
| `Cmd/Ctrl+U` | Underline     |
| `Cmd/Ctrl+D` | Strikethrough |
| `Cmd/Ctrl+E` | Inline Code   |

### Public API

| Method                            | Description                                            |
| --------------------------------- | ------------------------------------------------------ |
| `openToolbar()`                   | Programmatically open the toolbar at current selection |
| `closeToolbar()`                  | Dismiss the toolbar                                    |
| `toggleFormatAttr(ctx, attrName)` | Toggle an inline format attribute                      |

### Usage Example

```typescript
new FloatTextToolbarPlugin({
  extraItems: [
    {
      name: "ai-rewrite",
      icon: "bc_icon bc_ai",
      label: "AI 改写",
      visible: (sel) => sel.isInSameBlock && !sel.collapsed,
    },
  ],
  onExtraItemClick: (item, doc) => {
    if (item.name === "ai-rewrite") {
      const text = doc.selection.getSelectedText();
      // call AI service...
      return true;
    }
    return false;
  },
});
```

---

## TextMarkerPlugin

> `plugins/float-text-toolbar/text-marker-toolbar.ts` — Lightweight text marker/highlighter toolbar for specific block types.

A simpler read-only-friendly toolbar shown after text selection on specified block flavours. Provides text color/highlight controls without full rich-text editing features.

### Configuration

```typescript
new TextMarkerPlugin(markTextBlockFlavours: BlockCraft.BlockFlavour[])
```

| Parameter               | Type             | Description                                             |
| ----------------------- | ---------------- | ------------------------------------------------------- |
| `markTextBlockFlavours` | `BlockFlavour[]` | **Required.** Block flavours that activate this toolbar |

### Public API

| Method           | Description             |
| ---------------- | ----------------------- |
| `openToolbar()`  | Open the marker toolbar |
| `closeToolbar()` | Dismiss the toolbar     |

### Usage Example

```typescript
// Show marker toolbar only for paragraph and blockquote blocks
new TextMarkerPlugin(["paragraph", "blockquote"]);
```

---

## FixedTextToolbarComponent

> `plugins/fixed-toolbar/widgets/fixed-toolbar.component.ts` — Fixed-position toolbar embedded in host app template.

**Not a `DocPlugin`** — this is an Angular standalone component (`<bc-fixed-toolbar>`) meant to be placed directly in the host application's template. Provides heading selection, inline formatting, font/actual-pixel-size/character-spacing dropdowns, paragraph line-height and consolidated alignment dropdowns, color pickers, list conversion, shape/text-box/table/column insertion, image insertion, video/audio insertion, and link editing.

选择文本框/艺术字预设后，点击文档放置默认开启内容自适应，拖拽绘制则保持固定尺寸。
使用现有 4px 屏幕距离阈值区分手势；横排点击创建保留预设宽度，按内容调整高度。
普通形状、已有对象和 Schema/API 的固定尺寸缺省值不变；自适应支持范围见 `blockcraft-block.md`。

### 链接与行内公式

固定工具栏和“更多格式”中的链接、公式操作支持同一可编辑文本块内的收缩光标。
链接在空光标处显示“显示文本”与“链接地址”输入，确认后插入并将光标放到末尾；
已有非空选区仍只输入地址，对选中文字应用链接。光标处链接按钮根据当前输入格式高亮，
再次点击只退出后续输入的链接格式，保留既有链接与其他字样；范围选区则移除所选文字的链接。

公式在空光标处复用 `FormulaBlockToolbar` 的 LaTeX 输入与预览；选中文字仍直接转换为
`{insert: {latex}}`。精确选中一个公式时按钮高亮，再次点击还原为 LaTeX 普通文本。
公式是单字符行内对象，光标在其前后不视为公式选中。新插入链接／公式后，后续文字不带链接。
所有插入和公式转换独立记录撤销；弹窗用相对选区书签保留位置，取消不写文档，
只读切换、源块删除或工具栏销毁后不能继续提交。

### Typography groups

- The fixed toolbar presents font family and effective CSS pixel size as one
  adjacent, iconless Word-style control pair. Character spacing and paragraph
  line height remain independent dropdowns, with character spacing immediately
  before line height. The floating text toolbar keeps its previous compact
  formatting actions and does not add these typography controls. Neither
  surface owns document defaults.
- Font, scale, character spacing, alignment and line-height menus reuse the same
  `BcFloatToolbarComponent` / `BcFloatToolbarItemComponent` vertical menu chrome
  as the heading dropdown; typography does not introduce a parallel picker UI.
- Every fixed-toolbar dropdown is hosted by `CsDropdownDirective` and
  `CsDropdownMenuComponent`; the compact **更多格式** branches use
  `CsSubmenuComponent`. All first-level dropdowns and nested submenus open on
  hover, while CSES retains click/touch and keyboard activation. The inner
  BlockCraft picker/menu components remain the content surface. Tooltip overlays
  opened from a menu item therefore do not dismiss the owning dropdown merely
  because the pointer enters the Tooltip. Open first-level triggers retain the
  same background as their hover state; nested picker wrappers become
  backgroundless content so the CSES submenu draws the only popup card.
  Responsive second-level pickers add no extra host gap; the CSES panel and the
  inner 4px content padding are the only spacing owners.
- 顶部字体族触发框宽 104px，下拉框按内容展开以完整显示字体名称；字号触发框及
  下拉框保持严格等宽；触发框最小宽 56px，随数值展开。字体族菜单保留完整 title／aria-label。其他 first-level overlays
  use the trigger width as their minimum and expand only when menu content needs more room. Pixel-size quick choices are
  `12/14/16/18/20/24/28/32/36/48/64/72`, without an inherited-size action; custom `1..512px` input is available in **更多设置…**; character-spacing quick choices are
  `-0.05/-0.025/0.025/0.05/0.1em` plus default. The complete numeric range
  remains available through **更多设置…**.
- Split controls use one hover surface across their main action and caret. The
  caret adds a second local highlight on hover/open so its separate dropdown
  action remains discoverable. Ordered-list style and superscript/subscript use
  this pattern; the baseline main action repeats the active or most recently
  chosen command, and choosing one baseline clears the other.
- Each corresponding menu ends with **更多设置…** and the
  `bc_version_settings` icon. The narrow top size menu uses the icon alone with a full title/aria-label. Font family, actual pixel size and character spacing
  open the CSES font modal at that field; alignment and line height open the
  CSES paragraph modal at that field. Modal, tabs, selects, numeric inputs,
  segmented controls, color pickers and buttons come from `@cses/ui`.
- Font settings include family, actual px size, advanced relative scale, bold/italic style, text and
  highlight colors, underline/strike/code and character spacing. The **高级**
  tab contains scale, spacing and preview; it does not duplicate
  baseline effects or preset buttons. Paragraph settings include alignment,
  space before/after and line height. Paragraph values persist as `psb/psa/lh`;
  adjacent spacing is
  `max(previous.psa, next.psb)` and is not stored as a redundant third value.
- Dialog edits are drafts: preview changes immediately, but Yjs changes only
  after **确定**. **取消**, Escape, mask policy and readonly transitions do not
  commit. A saved model Selection is replayed before applying the result, and
  every confirm uses one transaction. Paragraph settings always target the
  complete eligible selection.
- Mixed fields remain untouched until the user changes that field. This keeps
  a single known setting from flattening unrelated mixed formatting across the
  selection. Individual fields expose document-default values where applicable;
  the dialogs do not expose a whole-dialog reset action.
- Paragraph style keeps its current heading icon. The paired font-family and
  pixel-size fields intentionally omit leading icons; responsive
  **更多格式** uses `bc_zihao` for the pixel-size submenu. Character spacing uses
  `bc_zijianju` and stays adjacent to paragraph line height.
- 顶部字号触发框和预设仅显示数字，不追加 px 文案；实际字号回显最多一位小数，
  整数不补零，仅格式化展示，不改变模型精度；菜单不附加原生数值输入行，
  自定义字号通过字体设置弹窗调整。触发框最小宽 56px，按完整数字自然展开，字号菜单保持等宽并采用更小的内容边距；
  窄屏字号子菜单用 `bc-fixed-toolbar-font-size-submenu` 单独取消 CSES 默认最小宽度。
  顶部字号菜单只操作实际 px；整段、局部和光标均回显实际大小，不同大小显示“混合”。
  `formatFontSizePixels()` 反算段落 `fs`／行内 `t:px`，保留 `pfs/t:fs`。
  字号菜单不再提供“继承字号”；`formatFontSizePixels(null)` 的继承 API 保持兼容。高级缩放在字体弹窗 **高级** 标签中以 `50%..300%`
  编辑，调用 `formatFontScale()` 保留基础字号和另一层倍率。
  例如基础 20px、倍率 1.5 显示 30px；顶部选择 24 后基础为 16px、倍率仍 1.5。
  标题的 `heading` 语义保留，显式固定字号覆盖默认标题大小。相关段落或祖先的模型
  字号变更也会按 40ms 合并刷新回显，不仅依赖光标移动。
  Family and letter spacing use `t:ff` / `t:ls`; paragraph line height uses block prop `lh`.
- Relative font scale stays available in advanced font settings. Character
  spacing exposes `-0.1em` through `0.5em`; menu items and toolbar state show
  the real numeric `em` value rather than descriptive names. The neutral item
  is shown as `默认（0em）` and is still omitted from persisted Delta attrs.
- Mixed selections display a mixed state; inherited/default values are `null`.
  Picker mousedown preserves the live editor selection. A collapsed caret writes
  pending insert attrs, so subsequent input inherits selection typography.
- Line-height is enabled when a multi-block selection contains at least one
  editable rich-text block. Applying it updates every eligible editable block
  in one transaction and skips container, void and plain-text-only blocks;
  other inline-format controls retain their all-blocks-editable requirement.
- 固定工具栏默认采用双层模式，用户可通过右侧展开／收起箭头切换简略／双层；模式是组件本地展示状态，
  不写入文档或修改选区。简略的命令区保持一行，双层保持两行，不显示分组说明行。
- 简略模式隐藏独立的文本／段落设置按钮，优先保留链接按钮，行内公式与间距快捷项在空间不足时先收纳；高级设置仍从字体、字号、对齐等菜单的“更多设置…”进入。
  双层模式保留组内设置图标、tooltip、无障碍名称及原有响应式收起策略，复用现有设置弹窗、选区恢复和权限判断。
  字号、加粗在最窄档位仍可直接操作；完整文字格式、编号样式、样式／列表、
  格式刷及扩展命令可从“更多格式”进入。
- 文字颜色和背景颜色为两个独立按钮，分别带当前颜色指示，直接复用组件库 `CsColorPickerPanelComponent` 的 palette 模式，保留“更多颜色”、HEX/RGB、调色板及最近使用色。
  输入期间保留原格式选区，仅在 `csChangeComplete` 时走原有选区有效性、只读判断和格式化事务。
  背景图形仅放在背景颜色面板，文字色和背景色的最近使用记录独立保存；旧的共享 `ColorPickerComponent` 不受此面板调整影响。
- 工具栏按实际内容宽度整体居中。双层模式将标题并入字体行，插入项按上下行均衡排列。
  ResizeObserver 观察组件自身宽度；轻微溢出时先收起字符间距、行距和行内公式，再逐组收起低频插入项等（双层的链接晚于公式收起），
  每一步重新测量，能放下就停止；更窄时才进入字体／历史／段落快捷项的紧凑布局，
  最窄档位保留核心操作，简略保留链接，双层保留设置入口。宽度扩大或模式切换时重新尝试完整布局。
  测量在合并的 RAF 中完成；观察器在 Angular zone 外注册，档位变更才触发检查，
  销毁时取消 RAF 并断开观察器。菜单模板不参与宽度测量。
- `extensionActions` 在宽屏仍直接展示，窄屏通过“更多格式”访问，保留原来的
  disabled、事件和选区恢复语义。宿主投影插槽保留；宿主应允许工具栏自然增高，
  不要固定为 40px。对于宿主提供的超宽投影内容，命令区保留横向滚动兜底。

### Insertion Actions

- 图片、表格等快捷项随可用宽度逐级收起，“插入”菜单始终保留全部已注册功能。
  形状、文本框、艺术字、表格、分栏沿用原选择器和命令；菜单与快捷项共用
  Schema、选区和只读限制。未注册的形状／文本框／艺术字不展示入口。
- When the document registers `ShapeBlockSchema`, the toolbar shows a Shape
  action using the existing `bc_tuxing` iconfont glyph. Click or keyboard
  activation opens the bounded categorized shape picker. Its 103
  entries come from eight `SHAPE_CATEGORIES` backed by the shared
  `SHAPE_DEFINITIONS`; each compact icon-only item renders its actual
  main/detail geometry through `ShapeIconComponent` and exposes its label by
  Tooltip plus `aria-label` instead of visible per-cell text.
- When the document registers `TextBoxBlockSchema`, **插入文本框** opens the
  58-style Word-inspired catalog directly. Its `cs-tabs` categories are 办公
  经典 / 引言 / 侧边栏 / 杂志 / 异形 / 气泡 / 纸张 / 文化风格 / 材质效果 /
  竖排. Only the tab strip scrolls horizontally; the card content expands and
  is not placed in a nested vertical scroller. Vertical presets carry their
  own `vertical-rl` frame direction.
- Picking a shape, WordArt or text-box preset arms a one-shot drawing surface
  bounded by `doc.scrollContainer` rather than the root block, without requiring
  a focused block, active Selection or saved selection snapshot; it does not
  write Yjs or create a block yet. A
  primary-pointer drag shows a theme-colored rectangle preview and commits that
  rectangle's scale-normalized width, height and absolute position only on
  pointer release. A press/release without a drag commits the selected type at
  its normal default size.
- The inserted shape is whole-block selected. A text box is selected and
  revealed, staying whole-object selected so its resize handles and settings
  rail are visible; entering its text is one content click or Enter away.
  Inserted WordArt is selected,
  revealed and enters text editing with its default text selected. Escape,
  pointer cancellation, window blur, scrolling, readonly transitions and
  toolbar destruction cancel an armed or active drawing gesture without a
  model mutation. Shape/text-box/WordArt entries remain hidden when their Schema is not
  registered and are disabled only while the document is readonly; a missing
  or detached drawing surface fails safely when the preset is picked.
- Table and column actions open their existing picker overlays directly.
- Image insertion remains a direct action and supports either a direct image
  URL or local image upload.
- Video and audio remain grouped under their own dropdown and reuse the shared
  media-creator flow.

### Format Brush

- The fixed toolbar includes a one-shot format-brush action.
- Activating it can use either a collapsed text caret or a normal text selection as the source format.
- After activation, the brush waits for the user to finish a later non-collapsed target text selection before applying formatting, then automatically exits.
- The brush copies common inline text styling — including compact font family
  and letter spacing — plus context-sensitive font scale and paragraph `lh`.
  A complete target block receives `pfs`; a partial target receives `t:fs`.
  It does not copy document
  defaults, heading, list flavour, alignment, links, inline formulas, or
  non-text block contents.
- `Cmd/Ctrl+Shift+C` can be used to quickly enable the brush; cancellation still uses the toolbar button or `Escape`.

### Selection Behavior

- A whole selected container exposes font, paragraph and heading commands when
  its subtree contains editable rich-text blocks. Commands walk nested children
  in model order, apply to eligible editable leaves, and skip void and
  `plainTextOnly` leaves. Mixed values reflect the eligible descendants.
  A locked descendant disables the batch command. A model-owned table-cell
  rectangle uses its selected visible master cells (including merged-cell
  closure) as roots, then applies the same commands to their editable
  descendants. Ordinary whole-leaf selections keep their existing behavior.
- Paragraph settings expose before/after spacing for a selected non-editable
  flow block. The dialog hides alignment and line height for a whole selected
  non-editable flow block or a selection without eligible rich-text descendants.
  In mixed selections, spacing updates covered
  flow blocks while text-only fields update eligible editable descendants in
  the same transaction. Absolute objects and structural row/cell/column blocks
  are excluded from flow spacing. A whole selected image or other eligible
  container owns its own spacing; an editable caption does not receive that value.
- Heading and list transforms work on cross-block text selections as long as every covered block is editable and not `plainTextOnly`.
- The ordered-list control is a split button: its main area toggles the list, while the caret opens the ordered marker library. Picking a marker updates each automatic-numbering group reached by the selection; same-level ordinary paragraphs do not split that group.
- Link and inline-formula actions remain restricted to same-block text selections; on cross-block selections the buttons stay visible but disabled.
- Inline-format buttons still follow text-range availability; block-level transforms are more permissive than inline text formatting.

`TextToolbarHelper.transformBlocks()` accepts an optional third `props` argument
and forwards it to the target Schema snapshot. This lets one command transform
the block flavour and initialize semantic props atomically:

```typescript
helper.transformBlocks("ordered", selection, { ms: "r2" });
```

For font scale, use `TextToolbarHelper.formatTypography()` instead of writing
an inline patch directly. `getFontScaleTargets()` is model-only and partitions
cross-block selections into complete paragraph targets and partial inline
targets; it does not read DOM geometry or install observers.

### Component Inputs

| Input              | Type                             | Default      | Description                            |
| ------------------ | -------------------------------- | ------------ | -------------------------------------- |
| `doc`              | `BlockCraft.Doc`                 | **required** | Document instance                      |
| `utils`            | `TextToolbarHelper`              | —            | Optional external toolbar helper       |
| `readonly`         | `boolean`                        | `false`      | Disable toolbar in readonly mode       |
| `stickyTop`        | `number`                         | `0`          | Top offset for sticky positioning (px) |
| `visible`          | `boolean`                        | `true`       | Show/hide the toolbar                  |
| `extensionActions` | `IFixedToolbarExtensionAction[]` | `[]`         | Custom action buttons                  |

### Component Outputs

| Output            | Type                                                | Description                           |
| ----------------- | --------------------------------------------------- | ------------------------------------- |
| `extensionAction` | `EventEmitter<IFixedToolbarExtensionActionContext>` | Fired when a custom action is clicked |

### Extension Action Interface

```typescript
interface IFixedToolbarExtensionAction {
  key: string;
  icon: string;
  title: string;
  active?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
}
```

### Usage Example

```html
<bc-fixed-toolbar
  [doc]="doc"
  [stickyTop]="48"
  [extensionActions]="customActions"
  (extensionAction)="onExtensionAction($event)"
>
</bc-fixed-toolbar>
```

```typescript
customActions: IFixedToolbarExtensionAction[] = [
  { key: 'export-pdf', icon: 'bc_icon bc_pdf', title: '导出 PDF' },
];

onExtensionAction(ctx: IFixedToolbarExtensionActionContext) {
  if (ctx.action.key === 'export-pdf') { /* ... */ }
}
```
