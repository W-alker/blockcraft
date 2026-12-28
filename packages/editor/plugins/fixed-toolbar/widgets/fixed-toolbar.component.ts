import {
  AfterViewInit,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  Input,
  OnDestroy,
  OnInit,
  signal,
  Type,
  inject,
  output,
  viewChild,
} from "@angular/core";
import { outputToObservable } from '@angular/core/rxjs-interop';
import { CsColorPickerPanelComponent } from "@cses/ui/color-picker";
import { CsDropdownDirective, CsDropdownMenuComponent } from "@cses/ui/dropdown";
import { CsIconComponent } from "@cses/ui/icon";
import { CsMenuDirective, CsMenuItemComponent, CsSubmenuComponent } from "@cses/ui/menu";
import { CsModalService } from "@cses/ui/modal";
import { CsTooltipDirective } from "@cses/ui/tooltip";
import {
  debounceTime,
  filter,
  fromEvent,
  Subject,
  Subscription,
  take,
  takeUntil,
} from "rxjs";
import {
  applyOrderedMarkerStyle,
  isOrderedMarkerStyleId,
  OrderedMarkerStyleId,
} from "../../../blocks/ordered-block";
import {
  type ShapeKind
} from "../../../blocks/shape-block";
import {
  type TextBoxPresetId
} from "../../../blocks/text-box-block";
import {
  type WordArtPresetId
} from "../../../blocks/word-art-block";
import {
  BcColumnCountPickerComponent,
  BcFloatToolbarComponent,
  BcFloatToolbarItemComponent,
  BcOrderedMarkerPickerComponent,
  BcTableSizePickerComponent,
  IColumnCountPickedEvent,
  ITableSizePickedEvent,
} from "../../../components";
import { ShapePickerComponent } from "../../../components/shape-picker";
import { TextBoxPresetPickerComponent } from "../../../components/text-box-preset-picker";
import {
  createInlineTypographyPatch,
  DeltaInsert,
  getPositionWithOffset,
  getTypographyFontFamily,
  IBlockProps,
  IEditableBlockProps,
  IInlineNodeAttrs,
  ISelectionJSON,
  normalizeTypographyLineHeight,
  PARAGRAPH_LINE_HEIGHT_PRESETS,
  TextToolbarHelper,
  TYPOGRAPHY_FONT_FAMILIES,
  type TypographyFontFamilyId
} from "../../../framework";
import { debounce, IS_MAC, sliceDelta } from "../../../global";
import { LinkInputPad } from "../../float-text-toolbar/widgets/link-input-pad";
import { FormulaBlockToolbar } from "../../formula-extension/widgets/formula-toolbar";
import { PARAGRAPH_ALIGNMENT_OPTIONS } from "../../paragraph-alignment-options";
import { FixedToolbarLayoutController } from "./fixed-toolbar-layout.controller";
import { FormatBrushController } from "./format-brush.controller";
import { ToolbarColumnsCommands } from "./toolbar-columns.commands";
import { ToolbarInsertController } from "./toolbar-insert.controller";
import { ToolbarSelectionSession } from "./toolbar-selection-session";
import { ToolbarStateReader } from "./toolbar-state.reader";
import { TypographySettingsController } from './typography-settings-controller';
import type {
  FontSettingsTarget,
  ParagraphSettingsTarget,
} from "./typography-settings-dialog.types";
import { WordArtPresetPickerComponent } from "./word-art-preset-picker.component";

type TInlineToggle =
  | "bold"
  | "italic"
  | "underline"
  | "strike"
  | "code"
  | "sup"
  | "sub";
type TScriptToggle = Extract<TInlineToggle, "sup" | "sub">;
type TAlignValue = NonNullable<IEditableBlockProps["textAlign"]> | "left";
type TListFlavour = "ordered" | "bullet" | "todo";
interface IStyleMenuItem {
  name: string;
  value: any;
  intro: string;
  icon: string;
}

interface IToolbarIconAction<T extends string = string> {
  value: T;
  icon: string;
  title: string;
}

interface IToolbarPopupController {
  close(restoreFocus?: boolean): void;
}

interface IInlineTypographyState {
  ff: TypographyFontFamilyId | null | undefined;
  fs: number | null | undefined;
  ls: number | null | undefined;
}

interface IParagraphTypographyState {
  pfs: number | null | undefined;
  lh: number | null | undefined;
  lhf?: number | null;
  psb: number | null | undefined;
  psa: number | null | undefined;
}

type InsertPlacement =
  | { kind: "before"; anchor: BlockCraft.BlockComponent; }
  | { kind: "after"; anchor: BlockCraft.BlockComponent; }
  | { kind: "index"; parentId: string; index: number; };

export interface IFixedToolbarExtensionAction {
  key: string;
  icon: string;
  title: string;
  active?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
}

export interface IFixedToolbarExtensionActionContext {
  action: IFixedToolbarExtensionAction;
  selection: ISelectionJSON | null;
  doc: BlockCraft.Doc;
}

const HEADING_MENU_LIST: IStyleMenuItem[] = [
  { name: "heading", intro: "正文", value: null, icon: "bc_wenben" },
  {
    name: "heading",
    value: 1,
    intro: "一级标题",
    icon: "bc_biaoti_1",
  },
  {
    name: "heading",
    value: 2,
    intro: "二级标题",
    icon: "bc_biaoti_2",
  },
  {
    name: "heading",
    value: 3,
    intro: "三级标题",
    icon: "bc_biaoti_3",
  },
  {
    name: "heading",
    value: 4,
    intro: "四级标题",
    icon: "bc_biaoti_4",
  },
];

const INLINE_TOGGLE_ACTIONS: IToolbarIconAction<TInlineToggle>[] = [
  { value: "bold", icon: "bc_jiacu", title: "加粗" },
  { value: "italic", icon: "bc_xieti", title: "斜体" },
  { value: "underline", icon: "bc_xiahuaxian", title: "下划线" },
  { value: "strike", icon: "bc_shanchuxian", title: "删除线" },
  { value: "code", icon: "bc_daimakuai", title: "行内代码" },
];

const SCRIPT_ACTIONS: IToolbarIconAction<TScriptToggle>[] = [
  { value: "sup", icon: "bc_shangbiao", title: "上标" },
  { value: "sub", icon: "bc_xiabiao", title: "下标" },
];

const NARROW_INLINE_ACTIONS: IToolbarIconAction<TInlineToggle>[] = [
  ...INLINE_TOGGLE_ACTIONS,
  ...SCRIPT_ACTIONS,
];

const LIST_ACTIONS: IToolbarIconAction<TListFlavour>[] = [
  { value: "todo", icon: "bc_gongzuoshixiang", title: "待办事项" },
  { value: "bullet", icon: "bc_wuxuliebiao", title: "无序列表" },
  { value: "ordered", icon: "bc_youxuliebiao", title: "有序列表" },
];

/** 高频快捷档位；完整范围由“更多设置”中的数值控件承接。 */
const FIXED_TOOLBAR_FONT_SIZE_PRESETS = [
  12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 64, 72,
];

const FIXED_TOOLBAR_LETTER_SPACING_PRESETS = [
  -0.05, -0.025, 0.025, 0.05, 0.1,
] as const;

const ALIGN_ACTIONS: IToolbarIconAction<TAlignValue>[] =
  PARAGRAPH_ALIGNMENT_OPTIONS;

const BG_GRAPH_LIST: Array<{ attr: string | null; class: string; title: string; }> = [
  {
    attr: null,
    class: "none",
    title: "无背景图形",
  },
  {
    attr: "r1",
    class: "radius-1",
    title: "圆角背景",
  },
  {
    attr: "rb",
    class: "right-border",
    title: "侧边强调背景",
  },
];

@Component({
  selector: "bc-fixed-toolbar",
  templateUrl: "./fixed-toolbar.component.html",
  styleUrl: "./fixed-toolbar.component.scss",
  imports: [
    CsDropdownDirective,
    CsDropdownMenuComponent,
    CsMenuDirective,
    CsMenuItemComponent,
    CsSubmenuComponent,
    CsTooltipDirective,
    BcFloatToolbarComponent,
    BcFloatToolbarItemComponent,
    CsColorPickerPanelComponent,
    CsIconComponent,
    BcTableSizePickerComponent,
    BcColumnCountPickerComponent,
    BcOrderedMarkerPickerComponent,
    ShapePickerComponent,
    TextBoxPresetPickerComponent,
    WordArtPresetPickerComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    contenteditable: "false",
    "[class.readonly]": "readonly",
    "[class.hidden]": "!visible",
    "[class.toolbar-mode--full]": "toolbarMode === 'full'",
    "[class.toolbar-layout--wide]": "toolbarLayout === 'wide'",
    "[class.toolbar-layout--balanced]": "toolbarLayout === 'balanced'",
    "[class.toolbar-layout--compact]": "toolbarLayout === 'compact'",
    "[class.toolbar-layout--narrow]": "toolbarLayout === 'narrow'",
    "[style.--bc-fixed-toolbar-top.px]": "stickyTop",
    "(mousedown)": "onToolbarMouseDown($event)",
  },
})
export class FixedTextToolbarComponent implements OnInit, AfterViewInit, OnDestroy {
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef, { optional: true }) ?? undefined;
  private readonly modalService = inject(CsModalService, { optional: true }) ?? undefined;


  private readonly layoutController = new FixedToolbarLayoutController(this.cdr, this.hostRef);

  protected get toolbarLayout() { return this.layoutController.toolbarLayout; }
  protected set toolbarLayout(value: "wide" | "balanced" | "compact" | "narrow") { this.layoutController.toolbarLayout = value; }
  protected get overflowedGroups() { return this.layoutController.overflowedGroups; }
  protected set overflowedGroups(value: Set<string>) { this.layoutController.overflowedGroups = value; }

  private readonly _sub = new Subscription();
  private _toolbarHelper?: TextToolbarHelper;
  private _stateReader?: ToolbarStateReader;
  private get stateReader(): ToolbarStateReader {
    return this._stateReader ??= new ToolbarStateReader(() => this.doc, () => this.toolbarHelper, () => this.typographySettings, () => this.columnsCommands);
  }
  private _insertCommands?: ToolbarInsertController;
  private _columnsCommands?: ToolbarColumnsCommands;
  private readonly commandContext = {
    isReadonly: () => this.readonly,
    isDestroyed: () => this._destroyed,
    getSelectionJSON: () => this.selectionJSON,
    restoreSelection: () => this.restoreSelection(),
    isLiveSelection: (selection: BlockCraft.Selection | null | undefined): selection is BlockCraft.Selection => this.isLiveSelection(selection),
    isReadonlySelection: (selection: BlockCraft.Selection) => this.isReadonlySelection(selection),
    getSelectedBlockIds: (selection: BlockCraft.Selection) => this.getSelectedBlockIds(selection),
    syncToolbarState: (selection: BlockCraft.Selection | null) => this.syncToolbarState(selection),
    markForCheck: () => this.cdr.markForCheck(),
  };

  private get insertCommands(): ToolbarInsertController {
    return this._insertCommands ??= new ToolbarInsertController(() => this.doc, this.commandContext);
  }

  private get columnsCommands(): ToolbarColumnsCommands {
    return this._columnsCommands ??= new ToolbarColumnsCommands(() => this.doc, this.commandContext);
  }
  private _formatBrush?: FormatBrushController;
  protected get formatBrushActive() { return this.formatBrush.formatBrushActive; }
  protected set formatBrushActive(value: boolean) { this.formatBrush.formatBrushActive = value; }

  private get formatBrush(): FormatBrushController {
    return this._formatBrush ??= new FormatBrushController(() => this.doc, {
      getHelper: () => this.toolbarHelper,
      canFormatTextSelection: selection => this.canFormatTextSelection(selection),
      getHost: () => this.hostRef?.nativeElement,
      isDestroyed: () => this._destroyed,
      syncToolbarState: selection => this.syncToolbarState(selection),
      markForCheck: () => this.cdr.markForCheck(),
    });
  }
  private _typographySettings?: TypographySettingsController;

  @Input()
  get toolbarMode(): "simple" | "full" { return this.layoutController.toolbarMode; }
  set toolbarMode(mode: "simple" | "full") { this.layoutController.toolbarMode = mode; }

  /** 仅用户点击切换时发出；宿主负责保存个人偏好。 */
  readonly toolbarModeChange = output<"simple" | "full">();
  // Keep two-row tooltips outside the command rows, including after modal focus restoration.
  protected get fontActionsTooltipPlacement(): "top" | "bottom" {
    return this.toolbarMode === "full" &&
      (this.toolbarLayout === "wide" || this.toolbarLayout === "balanced")
      ? "bottom"
      : "top";
  }

  protected orderedMarkerDropdownOpen = false;
  protected scriptDropdownOpen = false;
  private preferredScriptValue: TScriptToggle = "sup";


  @Input({ required: true })
  doc!: BlockCraft.Doc;

  @Input()
  utils?: TextToolbarHelper;

  @Input()
  readonly = false;

  @Input()
  stickyTop = 0;

  @Input()
  visible = true;

  @Input()
  activeAttrs = new Map<string, any>();

  @Input()
  activeColors: Record<string, string | null> = {};

  @Input()
  activeProps: Partial<IEditableBlockProps> = {};

  protected activeTypography: IInlineTypographyState = {
    ff: null,
    fs: null,
    ls: null,
  };

  protected activeParagraphTypography: IParagraphTypographyState = {
    pfs: null,
    lh: null,
    lhf: null,
    psb: null,
    psa: null,
  };

  protected readonly fontFamilies = TYPOGRAPHY_FONT_FAMILIES;
  protected readonly quickFontSizePresets = FIXED_TOOLBAR_FONT_SIZE_PRESETS;
  protected readonly fontSizeDropdownStyle = { width: "min-content" };
  protected activeFontWeight: number | null | undefined = null;
  protected activeFontSizePixels: number | undefined = undefined;
  protected readonly quickLetterSpacingPresets =
    FIXED_TOOLBAR_LETTER_SPACING_PRESETS;
  protected readonly lineHeightPresets = PARAGRAPH_LINE_HEIGHT_PRESETS;
  @Input()
  activeFlavour: BlockCraft.BlockFlavour = "paragraph";

  @Input()
  allEditable = false;

  /** 行间距属于块属性；混合选区中存在一个可编辑文本块即可执行。 */
  canSetLineHeight = false;
  canSetParagraphSpacing = false;

  /** 字体缩放支持完整段落、局部文字与光标三种目标。 */
  canSetFontScale = false;

  canTransformBlocks = false;

  canUseColumns = false;

  /** 分栏按钮回显的栏数：选区在分栏内为当前栏数，否则为 1（单栏） */
  columnPickerCurrent = 1;

  @Input()
  isLinkAble = false;
  protected formulaActive = false;
  private closeReferencePad?: () => void;
  private colorSelection?: ToolbarSelectionSession;
  private restoreColorOnClose = false;

  private _hasTextSelection = false;

  @Input()
  set hasTextSelection(value: boolean) {
    this._hasTextSelection = value;
  }

  get hasTextSelection() {
    return this._hasTextSelection;
  }

  @Input()
  selectionJSON: ISelectionJSON | null = null;

  @Input()
  extensionActions: IFixedToolbarExtensionAction[] = [];

  readonly extensionAction = output<IFixedToolbarExtensionActionContext>();

  protected readonly headingMenuList = HEADING_MENU_LIST;
  protected readonly inlineToggleActions = INLINE_TOGGLE_ACTIONS;
  protected readonly narrowInlineActions = NARROW_INLINE_ACTIONS;
  protected readonly scriptActions = SCRIPT_ACTIONS;
  protected readonly listActions = LIST_ACTIONS;
  protected readonly alignActions = ALIGN_ACTIONS;
  protected readonly bgGraphList = BG_GRAPH_LIST;
  private _destroyed = false;

  protected get formatBrushTitle() {
    const modifier = IS_MAC ? "⌘+Option" : "Ctrl+Alt";
    return `格式刷${this.formatBrush.locked ? "（连续）" : ""}：单击刷一次，双击连续刷；Esc 或再次单击退出；${modifier}+C 复制格式，${modifier}+V 应用格式`;
  }

  ngOnInit() {
    this._destroyed = false;
    this.syncToolbarState(this.doc.selection.value);
    if (this.doc.interaction) {
      this._sub.add(this.doc.interaction.policyChanges$.subscribe(() => {
        this._insertCommands?.cancelDrawing();
        this.cdr.markForCheck();
      }));
    }

    this._sub.add(
      this.doc.selection.changeObserve().subscribe(
        debounce((sel) => {
          this.handleSelectionChange(sel);
        }, 40),
      ),
    );

    if (this.doc.model?.contentChange$) {
      this._sub.add(this.doc.model.contentChange$.pipe(
        filter(change => this.stateReader.hasTypographyContext(change.blockIds)),
        debounceTime(40),
      ).subscribe(() => this.syncToolbarState(this.doc.selection.value)));
    }

    this._sub.add(
      this.doc.event.add("selectEnd", () => {
        void this.formatBrush.tryApplyFormatBrush(this.doc.selection.value);
      }),
    );

    this._sub.add(
      this.doc.readonlySwitch$.subscribe((readonly) => {
        this.readonly = readonly;
        if (readonly) {
          this._typographySettings?.close();
          this.colorSelection?.dispose();
          this.textColorTrigger()?.close();
          this.backgroundColorTrigger()?.close();
          this.formatBrush.clearFormatBrush();
          this._insertCommands?.cancelDrawing();
        }
        this.cdr.markForCheck();
      }),
    );

    let undoBound = false;
    const bindUndoManager = () => {
      if (this._destroyed || undoBound) return;
      const undoManager = this.doc.crud?.undoManager;
      if (!undoManager?.on || !undoManager?.off) return;
      undoBound = true;
      const onUndoStackChange = () => {
        if (this._destroyed) return;
        this._undoStackRevision.update((v) => v + 1);
        this.cdr.markForCheck();
      };
      const undoEvents = [
        "stack-item-added",
        "stack-item-updated",
        "stack-item-popped",
        "stack-cleared",
      ] as const;
      undoEvents.forEach((eventName) => undoManager.on(eventName, onUndoStackChange));
      this._sub.add(() => {
        undoEvents.forEach((eventName) => undoManager.off(eventName, onUndoStackChange));
      });
    };
    bindUndoManager();
    if (!undoBound && typeof this.doc.afterInit === "function") {
      this.doc.afterInit(() => bindUndoManager());
    }

    this._sub.add(
      fromEvent<KeyboardEvent>(document, "keydown", { capture: true }).subscribe((evt) => {
        if (evt.key === "Escape" && this.colorPanelOpen) {
          const trigger = this.activeColorPanel === 'color' ? this.textColorTrigger() : this.backgroundColorTrigger();
          this.restoreColorOnClose = true;
          trigger?.close();
          evt.preventDefault();
          evt.stopPropagation();
          return;
        }
        this.formatBrush.handleFormatBrushKeydown(evt);
      }),
    );
  }

  ngAfterViewInit(): void {
    this.layoutController.observeToolbarWidth();
  }

  ngOnDestroy() {
    this._destroyed = true;
    this._typographySettings?.close();
    this.colorSelection?.dispose();
    this.closeReferencePad?.();
    this.layoutController.destroy();
    this._typographySettings?.destroy();
    this._formatBrush?.destroy();
    this._insertCommands?.destroy();
    this._sub.unsubscribe();
  }

  protected setToolbarMode(mode: "simple" | "full"): void {
    if (mode === this.toolbarMode) return;
    this.toolbarMode = mode;
    this.toolbarModeChange.emit(mode);
  }

  protected nextToolbarLayout(
    layout: "wide" | "balanced" | "compact" | "narrow",
  ): "balanced" | "compact" | "narrow" | null {
    return this.layoutController.nextToolbarLayout(layout);
  }

  protected get activeStyleItem(): IStyleMenuItem {
    const heading = this.activeProps.heading;
    if (typeof heading === "number" && heading > 0 && heading <= 4) {
      return (
        HEADING_MENU_LIST.find((item) => item.value === heading) ||
        HEADING_MENU_LIST[0]
      );
    }
    return HEADING_MENU_LIST[0];
  }

  protected onToolbarMouseDown(evt: MouseEvent) {
    const target = evt.target as HTMLElement | null;
    if (!target) return;
    if (target.closest("input,select,textarea")) return;
    evt.preventDefault();
    evt.stopPropagation();
  }

  protected onActionMouseDown(evt: MouseEvent) {
    evt.preventDefault();
    evt.stopPropagation();
  }

  private readonly _undoStackRevision = signal(0);

  protected get canUndo(): boolean {
    this._undoStackRevision();
    return Boolean(this.doc?.crud?.undoManager?.isCanUndo());
  }

  protected get canRedo(): boolean {
    this._undoStackRevision();
    return Boolean(this.doc?.crud?.undoManager?.isCanRedo());
  }

  protected undo() {
    if (this.readonly) return;
    this.doc.crud.undoManager.undo();
  }

  protected redo() {
    if (this.readonly) return;
    this.doc.crud.undoManager.redo();
  }

  protected isHeadingItemActive(item: IStyleMenuItem): boolean {
    if (item.value === null) {
      return !this.activeProps.heading;
    }
    return this.activeProps.heading === item.value;
  }

  protected onStyleItemClicked(
    item: BcFloatToolbarItemComponent,
    trigger: IToolbarPopupController,
  ) {
    trigger.close();
    this.runWithSelection(
      () => {
        this.toolbarHelper.applyHeading((item.value || null) as number | null);
      },
      { allowBlockTransform: true },
    );
  }

  protected isAttrActive(name: string) {
    return this.activeAttrs.has(name) && this.activeAttrs.get(name) !== null;
  }

  protected toggleInlineAttr(name: TInlineToggle) {
    const active = this.isAttrActive(name);
    this.runWithSelection(() => {
      this.toolbarHelper.formatText({
        [`a:${name}`]: active ? null : true,
      } as IInlineNodeAttrs);
    });
  }

  protected onNarrowInlineItemClicked(
    item: BcFloatToolbarItemComponent,
    trigger: IToolbarPopupController,
  ) {
    trigger.close();
    const value = item.value as TInlineToggle;
    if (value === "sup" || value === "sub") {
      this.toggleScriptAttr(value);
      return;
    }
    this.toggleInlineAttr(value);
  }

  protected get activeScriptAction(): IToolbarIconAction<TScriptToggle> {
    const selectedValue = this.isAttrActive("sub")
      ? "sub"
      : this.isAttrActive("sup")
        ? "sup"
        : this.preferredScriptValue;
    return SCRIPT_ACTIONS.find((item) => item.value === selectedValue)!;
  }

  protected toggleScriptAttr(value: TScriptToggle) {
    const active = this.isAttrActive(value);
    const other: TScriptToggle = value === "sup" ? "sub" : "sup";
    this.preferredScriptValue = value;
    this.runWithSelection(() => {
      this.toolbarHelper.formatText({
        [`a:${value}`]: active ? null : true,
        [`a:${other}`]: null,
      } as IInlineNodeAttrs);
    });
  }

  protected onScriptItemClicked(
    item: BcFloatToolbarItemComponent,
    trigger: IToolbarPopupController,
  ) {
    trigger.close();
    this.toggleScriptAttr(item.value as TScriptToggle);
  }

  protected setList(flavour: TListFlavour) {
    this.runWithSelection(
      () => {
        this.toolbarHelper.transformBlocks(
          this.activeFlavour === flavour ? "paragraph" : flavour,
        );
      },
      { allowBlockTransform: true },
    );
  }

  /** Common marker preset for the selected ordered blocks; undefined means mixed/not applicable. */
  protected get activeOrderedMarkerStyle():
    | OrderedMarkerStyleId
    | null
    | undefined {
    const selection = this.doc?.selection?.value;
    if (this.activeFlavour !== "ordered" || !selection) return undefined;
    let initialized = false;
    let common: OrderedMarkerStyleId | null = null;
    let selectedIds: string[];
    try {
      selectedIds = this.getSelectedBlockIds(selection);
    } catch {
      return undefined;
    }
    for (const blockId of selectedIds) {
      if (this.doc.model.getFlavour(blockId) !== "ordered") continue;
      const props = this.doc.model.getProps(blockId) as IBlockProps | null;
      const current = isOrderedMarkerStyleId(props?.["ms"])
        ? (props!["ms"] as OrderedMarkerStyleId)
        : null;
      if (!initialized) {
        initialized = true;
        common = current;
      } else if (common !== current) {
        return undefined;
      }
    }
    return initialized ? common : undefined;
  }

  protected applyOrderedMarker(
    style: OrderedMarkerStyleId | null,
    trigger: IToolbarPopupController,
  ) {
    trigger.close();
    this.runWithSelection(
      () => {
        const selection = this.doc.selection.value;
        if (!selection) return;
        const selectedIds = this.getSelectedBlockIds(selection);
        const orderedIds = selectedIds.filter(
          (id) => this.doc.model.getFlavour(id) === "ordered",
        );
        applyOrderedMarkerStyle(this.doc, orderedIds, style);

        if (orderedIds.length !== selectedIds.length) {
          this.toolbarHelper.transformBlocks("ordered", selection, {
            ms: style,
          });
        }
      },
      { allowBlockTransform: true },
    );
  }

  protected isAlignActive(align: TAlignValue) {
    if (align === "left") return !this.activeProps.textAlign;
    return this.activeProps.textAlign === align;
  }

  protected get activeAlignAction(): IToolbarIconAction<TAlignValue> {
    return (
      ALIGN_ACTIONS.find((item) => this.isAlignActive(item.value)) ??
      ALIGN_ACTIONS[0]
    );
  }

  protected onAlignItemClicked(
    item: BcFloatToolbarItemComponent,
    trigger: IToolbarPopupController,
  ) {
    if (item.name === "more-paragraph-settings") {
      this.closePopupBeforeSettings(trigger);
      this.openParagraphSettings(item.value as ParagraphSettingsTarget);
      return;
    }
    trigger.close();
    const align = ALIGN_ACTIONS.find((action) => action.value === item.value);
    if (align) this.setAlign(align.value);
  }

  protected setAlign(align: TAlignValue) {
    this.runWithSelection(() => {
      this.toolbarHelper.updateBlockProps({
        textAlign: align === "left" ? undefined : align,
      });
    });
  }

  protected onColorPicked(evt: {
    type: string;
    color: string | null;
  }) {
    this.colorSelection?.run(() => {
      switch (evt.type) {
        case "color":
          this.toolbarHelper.formatText({ "s:color": evt.color });
          break;
        case "backColor":
          this.toolbarHelper.formatText({
            "s:background": evt.color === "transparent" ? null : evt.color,
          });
          break;
      }
    });
  }

  protected activeColorPanel: 'color' | 'backColor' | null = null;
  protected get colorPanelOpen(): boolean {
    return this.activeColorPanel !== null;
  }
  protected recentTextColors: readonly string[] = [];
  protected recentBackgroundColors: readonly string[] = [];
  private readonly textColorTrigger = viewChild<CsDropdownDirective>("textColorTrigger");
  private readonly backgroundColorTrigger = viewChild<CsDropdownDirective>("backgroundColorTrigger");

  protected onColorTriggerMouseDown(event: MouseEvent): void {
    event.stopPropagation();
    // Let a focused colour field blur and confirm before switching panels.
    if (!this.colorPanelOpen) event.preventDefault();
  }

  protected onColorPanelOpenChange(type: 'color' | 'backColor', open: boolean): void {
    if (open) {
      if (!this.colorSelection && this.selectionJSON) {
        this.colorSelection = new ToolbarSelectionSession(this.doc, this.selectionJSON, () => {
          this.textColorTrigger()?.close();
          this.backgroundColorTrigger()?.close();
        });
      }
      this.activeColorPanel = type;
      (type === 'color' ? this.backgroundColorTrigger() : this.textColorTrigger())?.close();
    } else if (this.activeColorPanel === type) {
      this.activeColorPanel = null;
      // An outside click can close the old panel before the other trigger opens.
      // Reconcile after that click, so a switch retains the saved text range.
      queueMicrotask(() => {
        if (this._destroyed || this.colorPanelOpen) return;
        const focused = this.hostRef?.nativeElement.ownerDocument.activeElement;
        const returnToEditor = this.restoreColorOnClose || !!focused && !!this.hostRef?.nativeElement.contains(focused);
        this.restoreColorOnClose = false;
        this.colorSelection?.finish(returnToEditor && !this._destroyed && !this.readonly);
        this.colorSelection = undefined;
        this.syncToolbarState(this.doc.selection.value);
        this.cdr.markForCheck();
      });
    }
  }

  protected onBgGraphPicked(bg: string | null) {
    this.colorSelection?.run(() => {
      this.toolbarHelper.formatText({ "a:bg": bg });
    });
  }

  protected get activeFontSizeLabel(): string {
    return this.activeFontSizePixels === undefined
      ? "混合"
      : `${Math.round(this.activeFontSizePixels * 10) / 10}`;
  }

  private applyFontSize(value: number | null): void {
    this.runWithSelection(
      () => this.toolbarHelper.formatFontSizePixels(value),
      { allowFontScaleTargets: true },
    );
  }

  protected get activeLineHeightLabel(): string {
    const fixed = this.activeParagraphTypography.lhf;
    const value = this.activeParagraphTypography.lh;
    if (value === undefined || fixed === undefined) return "混合";
    if (fixed !== null) return `${Math.round(fixed * 10) / 10}pt`;
    if (value === null) return "默认";
    return `${Math.round(value * 100) / 100}×`;
  }

  protected get activeLetterSpacingLabel(): string {
    const value = this.activeTypography.ls;
    if (value === undefined) return "混合";
    return this.letterSpacingOptionLabel(value ?? 0);
  }

  protected get activeFontFamilyLabel(): string {
    const family = this.activeTypography.ff;
    if (family === undefined) return "多种字体";
    if (family === null) return "默认字体";
    return getTypographyFontFamily(family)?.label ?? "默认字体";
  }

  private applyInlineTypography(key: "ff" | "ls", value: unknown) {
    this.runWithSelection(() => {
      this.toolbarHelper.formatText(
        createInlineTypographyPatch(key, value) as IInlineNodeAttrs,
      );
    });
  }

  protected onFontFamilyItemClicked(
    item: BcFloatToolbarItemComponent,
    trigger: IToolbarPopupController,
    parentTrigger?: IToolbarPopupController,
  ) {
    if (item.name === "more-font-settings") {
      this.closePopupBeforeSettings(trigger, parentTrigger);
      this.openFontSettings(item.value as FontSettingsTarget);
      return;
    }
    trigger.close();
    parentTrigger?.close();
    this.applyInlineTypography("ff", item.value);
  }

  protected onFontSizeItemClicked(
    item: BcFloatToolbarItemComponent,
    trigger: IToolbarPopupController,
    parentTrigger?: IToolbarPopupController,
  ) {
    if (item.name === "more-font-settings") {
      this.closePopupBeforeSettings(trigger, parentTrigger);
      this.openFontSettings(item.value as FontSettingsTarget);
      return;
    }
    trigger.close();
    parentTrigger?.close();
    this.applyFontSize(item.value);
  }

  protected onLetterSpacingItemClicked(
    item: BcFloatToolbarItemComponent,
    trigger: IToolbarPopupController,
    parentTrigger?: IToolbarPopupController,
  ) {
    if (item.name === "more-font-settings") {
      this.closePopupBeforeSettings(trigger, parentTrigger);
      this.openFontSettings(item.value as FontSettingsTarget);
      return;
    }
    trigger.close();
    parentTrigger?.close();
    this.applyInlineTypography("ls", item.value);
  }

  protected onLineHeightItemClicked(
    item: BcFloatToolbarItemComponent,
    trigger: IToolbarPopupController,
    parentTrigger?: IToolbarPopupController,
  ) {
    if (item.name === "fixed-line-height") {
      this.closePopupBeforeSettings(trigger, parentTrigger);
      this.openParagraphSettings("line-height-amount", { initialLineHeightMode: "fixed" });
      return;
    }
    if (item.name === "more-paragraph-settings") {
      this.closePopupBeforeSettings(trigger, parentTrigger);
      this.openParagraphSettings(item.value as ParagraphSettingsTarget);
      return;
    }
    trigger.close();
    parentTrigger?.close();
    const value = normalizeTypographyLineHeight(item.value);
    this.runWithSelection(
      () => {
        this.toolbarHelper.updateBlockProps(value === null ? { lh: null, lhf: null } : { lh: value });
      },
      { allowPartialEditableBlocks: true },
    );
  }

  private closePopupBeforeSettings(
    trigger: IToolbarPopupController,
    parentTrigger?: IToolbarPopupController,
  ): void {
    // The modal restores its previously focused element on close. Hand focus
    // back to the toolbar button so focusing the editor root cannot scroll it.
    trigger.close(!parentTrigger);
    parentTrigger?.close(true);
  }

  protected letterSpacingOptionLabel(value: number): string {
    return `${Math.round(value * 1000) / 1000}em`;
  }

  protected onMenuAction(
    event: { originalEvent: Event; },
    trigger: IToolbarPopupController,
  ): void {
    const target = event.originalEvent.target;
    if (!(target instanceof Element)) return;
    const item = target.closest<HTMLElement>("[data-toolbar-command]");
    if (!item || item.getAttribute("aria-disabled") === "true") return;
    const command = item.dataset["toolbarCommand"];
    trigger.close();
    switch (command) {
      case "undo":
        this.undo();
        break;
      case "redo":
        this.redo();
        break;
      case "clear-format":
        this.clearFormat();
        break;
      case "format-brush":
        this.toggleFormatBrush();
        break;
      case "link":
        this.onLinkAction();
        break;
      case "formula":
        this.insertFormula();
        break;
      case "insert-image":
        this.insertSchemaBlock("image");
        break;
      case "insert-video":
        this.insertSchemaBlock("video");
        break;
      case "insert-audio":
        this.insertSchemaBlock("audio");
        break;
      case "extension": {
        const action = this.extensionActions.find(
          (action) => action.key === item.dataset["extensionKey"],
        );
        if (action) this.onExtensionAction(action);
        break;
      }
    }
  }

  protected openSettings(kind: "text" | "paragraph", event: Event): void {
    // The modal must restore focus to its trigger, not scroll the editor root into view.
    (event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
    if (kind === "text") this.openFontSettings("font-size");
    else this.openParagraphSettings("paragraph-align");
  }

  protected openFontSettings(target: FontSettingsTarget): void {
    if (this.readonly || !this.selectionJSON) return;
    this.typographySettings.openFontSettings(target, this.selectionJSON);
  }

  protected openParagraphSettings(
    target: ParagraphSettingsTarget,
    options?: { initialLineHeightMode?: "fixed" },
  ): void {
    if (this.readonly || !this.selectionJSON) return;
    this.typographySettings.openParagraphSettings(target, this.selectionJSON, options);
  }

  protected insertQuickTable(
    evt: ITableSizePickedEvent,
    trigger: IToolbarPopupController,
  ) {
    return this.insertCommands.insertQuickTable(evt, trigger);
  }

  protected insertColumnsBlock(
    evt: IColumnCountPickedEvent,
    trigger: IToolbarPopupController,
  ) {
    return this.columnsCommands.insertColumnsBlock(evt, trigger);
  }

  protected onMediaTypePicked(
    item: BcFloatToolbarItemComponent,
    trigger: IToolbarPopupController,
  ) {
    trigger.close();
    const value = item.value;
    if (value === "video" || value === "audio") {
      void this.insertSchemaBlock(value);
    }
  }

  protected insertShape(
    shapeType: ShapeKind,
    trigger: IToolbarPopupController,
  ) {
    return this.insertCommands.insertShape(shapeType, trigger);
  }

  protected insertTextBox(
    presetId: TextBoxPresetId,
    trigger: IToolbarPopupController,
  ): void {
    return this.insertCommands.insertTextBox(presetId, trigger);
  }

  protected insertWordArt(
    presetId: WordArtPresetId,
    trigger: IToolbarPopupController,
  ) {
    return this.insertCommands.insertWordArt(presetId, trigger);
  }

  protected onLinkAction() {
    if (this.readonly || !this.allEditable || !this.isLinkAble) return;
    if (this.isAttrActive("link")) {
      this.runWithSelection(() => this.toolbarHelper.formatText({ "a:link": null }));
    } else {
      this.openLinkPad();
    }
  }

  protected openLinkPad() {
    this.openReferencePad(LinkInputPad, (pad, selection, confirm, close$) => {
      pad.setInput("showTextInput", selection.collapsed);
      outputToObservable(pad.instance.onCancel).pipe(takeUntil(close$)).subscribe(() => close$.next());
      outputToObservable(pad.instance.onConfirm).pipe(takeUntil(close$)).subscribe(url => {
        const text = pad.instance.textValue;
        confirm(live => {
          if (live.collapsed) {
            if (!text.trim()) return;
            this.replaceReference(live, {
              insert: text, attributes: {
                ...this.referenceInsertAttrs(live), "a:link": url,
              }
            });
          } else {
            this.toolbarHelper.formatText({ "a:link": url }, live);
          }
        });
      });
    });
  }

  protected insertFormula() {
    if (this.readonly || !this.allEditable || !this.isLinkAble) return;
    this.runWithSelection(() => {
      const selection = this.doc.selection.value!;
      const formula = this.selectedFormula(selection);
      if (formula && typeof formula.insert === 'object') {
        this.replaceReference(selection, { insert: String(formula.insert['latex']), attributes: formula.attributes });
      } else if (!selection.collapsed) {
        // Keep the existing selected-text-to-formula shortcut.
        this.replaceReference(selection, { insert: { latex: this.doc.selection.getSelectedText() } });
      } else {
        this.openReferencePad(FormulaBlockToolbar, (pad, _selection, confirm, close$) => {
          pad.setInput("doc", this.doc);
          outputToObservable(pad.instance.confirm).pipe(takeUntil(close$)).subscribe(latex => {
            if (!latex.trim()) return;
            confirm(live => this.replaceReference(live, { insert: { latex } }));
          });
        });
      }
    });
  }

  /** Only an explicitly selected formula is active; a caret beside it is plain text. */
  private selectedFormula(selection: BlockCraft.Selection | null) {
    if (!selection || !selection.isInSameBlock || selection.start.type !== "text" ||
      selection.end.type !== "text" || selection.end.offset - selection.start.offset !== 1) return null;
    const runs = sliceDelta(this.doc.model.getTextDeltas(selection.start.blockId) ?? [],
      selection.start.offset, selection.end.offset);
    const run = runs[0];
    return runs.length === 1 && run && typeof run.insert === "object" && 'latex' in run.insert ? run : null;
  }

  private referenceInsertAttrs(selection: BlockCraft.Selection): IInlineNodeAttrs {
    if (selection.start.type !== "text") return {};
    const { blockId, offset } = selection.start;
    const pending = this.doc.inputManger.peekNextInsertAttrs({ blockId, index: offset });
    if (pending) return { ...pending };
    const index = Math.max(0, offset - (selection.collapsed ? 1 : 0));
    return { ...sliceDelta(this.doc.model.getTextDeltas(blockId) ?? [], index, index + 1)[0]?.attributes };
  }

  private replaceReference(selection: BlockCraft.Selection, run: DeltaInsert): void {
    if (selection.start.type !== "text" || selection.end.type !== "text") return;
    const { blockId, offset } = selection.start;
    const attrs = this.referenceInsertAttrs(selection);
    delete attrs['a:link'];
    this.doc.crud.undoManager.stopCapturing();
    this.doc.crud.applyTextDelta(blockId, [
      ...(offset ? [{ retain: offset }] : []),
      ...(selection.end.offset > offset ? [{ delete: selection.end.offset - offset }] : []),
      run,
    ]);
    const end = offset + (typeof run.insert === 'string' ? run.insert.length : 1);
    this.doc.selection.setSelection({ blockId, type: 'text', index: end, length: 0 });
    // Links and formulas are explicit insertions; following text starts outside them.
    this.doc.inputManger.setNextInsertAttrs(attrs, { blockId, index: end });
    this.doc.crud.undoManager.stopCapturing();
  }

  private openReferencePad<T>(component: Type<T>, setup: (
    pad: import('@angular/core').ComponentRef<T>, selection: BlockCraft.Selection,
    confirm: (apply: (selection: BlockCraft.Selection) => void) => void, close$: Subject<void>,
  ) => void): void {
    this.restoreSelection();
    const selection = this.doc.selection.value;
    if (!this.canFormatTextSelection(selection) || !selection?.isInSameBlock ||
      selection.start.type !== 'text' || selection.end.type !== 'text') return;
    this.closeReferencePad?.();
    const close$ = new Subject<void>();
    const close = () => close$.next();
    const session = new ToolbarSelectionSession(this.doc, selection.toJSON(), close);
    if (!session.resolve()) return;
    this.closeReferencePad = close;
    const { componentRef, overlayRef } = this.doc.overlayService.createConnectedOverlay<T>({
      target: selection.firstBlock,
      // These input panels belong to the fixed toolbar, including hosts whose
      // document canvas is wider than the visible viewport.
      clampTo: this.doc.root.hostElement.ownerDocument.documentElement,
      component,
      backdrop: true,
      positions: [getPositionWithOffset('bottom-left', 0, 8), getPositionWithOffset('top-left', 0, 8)],
    }, close$);
    close$.pipe(take(1)).subscribe(() => {
      if (this.closeReferencePad === close) this.closeReferencePad = undefined;
      if (session.finish(!this._destroyed && !this.readonly)) {
        this.syncToolbarState(this.doc.selection.value);
        this.cdr.markForCheck();
      }
    });
    overlayRef.keydownEvents().pipe(takeUntil(close$)).subscribe(event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    });
    setup(componentRef, selection, apply => {
      const saved = session.resolve();
      close();
      const live = this.doc.selection.value;
      if (this.readonly || !this.canFormatTextSelection(live) || !live?.isInSameBlock ||
        live.start.type !== 'text' || live.end.type !== 'text') return;
      // A removed source block must never redirect confirmation to another selection.
      if (!saved) return;
      apply(live);
      this.syncToolbarState(this.doc.selection.value);
      this.cdr.markForCheck();
    }, close$);
  }

  protected clearFormat() {
    this.runWithSelection(() => {
      this.toolbarHelper.formatText({
        "a:bold": null,
        "a:italic": null,
        "a:underline": null,
        "a:strike": null,
        "a:code": null,
        "a:sub": null,
        "a:sup": null,
        "a:bg": null,
        "a:link": null,
        "s:color": null,
        "s:background": null,
        "t:ff": null,
        "t:fs": null,
        "t:ls": null,
        "s:fontSize": null,
        "s:fontFamily": null,
        "s:letterSpacing": null,
      } as unknown as IInlineNodeAttrs);
      // if (this.activeFlavour !== 'paragraph') {
      //   this.toolbarHelper.transformBlocks('paragraph')
      // }
      this.toolbarHelper.updateBlockProps({
        heading: undefined,
        textAlign: undefined,
        pfs: null,
        lh: null,
        lhf: null,
      });
    });
  }

  protected toggleFormatBrush(event?: MouseEvent) {
    return this.formatBrush.toggleFormatBrush(event);
  }

  protected activateFormatBrush(locked = false) {
    return this.formatBrush.activateFormatBrush(locked);
  }

  protected onExtensionAction(action: IFixedToolbarExtensionAction) {
    if (this.readonly || action.disabled) return;

    const resolvedSelection = this.resolveExtensionActionSelection();
    const selection = this.doc.selection.value;
    if (this.isLiveSelection(selection) && this.isReadonlySelection(selection))
      return;

    this.extensionAction.emit({
      action,
      selection: resolvedSelection,
      doc: this.doc,
    });
  }

  private handleSelectionChange(selection: BlockCraft.Selection | null) {
    this.syncToolbarState(selection);
  }

  private runWithSelection(
    run: () => void,
    options?: {
      allowBlockTransform?: boolean;
      allowPartialEditableBlocks?: boolean;
      allowParagraphSpacingTargets?: boolean;
      allowFontScaleTargets?: boolean;
    },
  ) {
    if (this.readonly) return;
    this.restoreSelection();

    const selection = this.doc.selection.value;
    const canRun = options?.allowFontScaleTargets
      ? this.canSetFontScaleForSelection(selection)
      : options?.allowParagraphSpacingTargets
        ? this.canSetParagraphSpacingForSelection(selection)
        : options?.allowPartialEditableBlocks
          ? this.canSetLineHeightForSelection(selection)
          : options?.allowBlockTransform
            ? this.canTransformSelection(selection)
            : this.canFormatTextSelection(selection);
    if (!canRun) return;
    run();

    const current = this.doc.selection.value;
    this.syncToolbarState(current);
    this.cdr.markForCheck();
  }

  private restoreSelection() {
    if (!this.selectionJSON) return;
    this.replaySelection(this.selectionJSON);
  }

  private replaySelection(selectionJSON: ISelectionJSON | null) {
    if (this._destroyed || !selectionJSON) return false;
    try {
      this.doc.selection.replay(selectionJSON);
      return this.isLiveSelection(this.doc.selection.value);
    } catch {
      return false;
    }
  }

  private resolveExtensionActionSelection() {
    if (!this.selectionJSON) return null;
    if (!this.replaySelection(this.selectionJSON)) {
      this.syncToolbarState(this.doc.selection.value);
      return null;
    }
    return this.doc.selection.value?.toJSON() ?? null;
  }

  protected canInsertBlock(
    flavour: BlockCraft.BlockFlavour,
    selection: BlockCraft.Selection | null = this.doc.selection.value,
  ) {
    return this.insertCommands.canInsertBlock(flavour, selection);
  }

  protected canCaptureFormatBrush(
    selection: BlockCraft.Selection | null = this.doc.selection.value,
  ) {
    return this.formatBrush.canCaptureFormatBrush(selection);
  }

  protected insertSchemaBlock(flavour: "image" | "video" | "audio") {
    return this.insertCommands.insertSchemaBlock(flavour);
  }

  private syncToolbarState(selection: BlockCraft.Selection | null) {
    // 弹窗暂时持有焦点时，继续保留已有选区书签与按钮状态。
    if (!selection && (this.colorPanelOpen || this.closeReferencePad || this._typographySettings?.isOpen)) return;
    this.formulaActive = this.isLiveSelection(selection) && !!this.selectedFormula(selection);
    Object.assign(this, this.stateReader.read(selection));
    this.cdr.markForCheck();
  }

  private canTransformSelection(selection: BlockCraft.Selection | null) {
    return this.stateReader.canTransformSelection(selection);
  }

  private getSelectedBlockIds(selection: BlockCraft.Selection) {
    return this.typographySettings.getSelectedBlockIds(selection);
  }

  private canFormatTextSelection(selection: BlockCraft.Selection | null) {
    return this.typographySettings.canFormatTextSelection(selection);
  }

  private canSetLineHeightForSelection(selection: BlockCraft.Selection | null) {
    return this.stateReader.canSetLineHeightForSelection(selection);
  }

  private canSetParagraphSpacingForSelection(selection: BlockCraft.Selection | null) {
    return this.typographySettings.canSetParagraphSpacingForSelection(selection);
  }

  private canSetFontScaleForSelection(selection: BlockCraft.Selection | null) {
    return this.typographySettings.canSetFontScaleForSelection(selection);
  }

  private isLiveSelection(
    selection: BlockCraft.Selection | null | undefined,
  ): selection is BlockCraft.Selection {
    return this.typographySettings.isLiveSelection(selection);
  }

  private isReadonlySelection(selection: BlockCraft.Selection) {
    return this.typographySettings.isReadonlySelection(selection);
  }

  private get typographySettings(): TypographySettingsController {
    return this._typographySettings ||= new TypographySettingsController(this.doc, this.modalService, this.toolbarHelper, () => {
      if (this._destroyed) return;
      this.syncToolbarState(this.doc.selection.value);
      this.cdr.markForCheck();
    });
  }

  private get toolbarHelper() {
    return (
      this.utils || (this._toolbarHelper ||= new TextToolbarHelper(this.doc))
    );
  }
}
