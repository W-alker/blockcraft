import {
  BlockNodeType,
  IEditableBlockProps,
  ISelectionJSON,
  TextToolbarHelper,
  type TypographyFontFamilyId
} from "../../../framework";
import {
  getSelectionFormatRootIds,
  isSelectedContainer,
} from "../../../framework/utils/selection-format-blocks";
import type { ToolbarColumnsCommands } from "./toolbar-columns.commands";
import { TypographySettingsController } from './typography-settings-controller';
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
interface ToolbarState {
  activeAttrs: Map<string, any>;
  activeColors: Record<string, string | null>;
  activeProps: Partial<IEditableBlockProps>;
  activeTypography: IInlineTypographyState;
  activeParagraphTypography: IParagraphTypographyState;
  activeFontSizePixels: number | undefined;
  activeFontWeight: number | null | undefined;
  activeFlavour: BlockCraft.BlockFlavour;
  allEditable: boolean;
  canSetFontScale: boolean;
  canSetLineHeight: boolean;
  canSetParagraphSpacing: boolean;
  canTransformBlocks: boolean;
  canUseColumns: boolean;
  selectionJSON: ISelectionJSON | null;
  columnPickerCurrent: number;
  isLinkAble: boolean;
  hasTextSelection: boolean;
}
/** @internal 只读计算工具栏回显，并维护受影响的排版上下文 ID。 */
export class ToolbarStateReader {
  private get doc(): BlockCraft.Doc { return this.getDoc(); }
  private readonly typographyContextIds = new Set<string>();
  constructor(
    private readonly getDoc: () => BlockCraft.Doc,
    private readonly getHelper: () => TextToolbarHelper,
    private readonly getTypographySettings: () => TypographySettingsController,
    private readonly getColumns: () => ToolbarColumnsCommands,
  ) { }
  private get toolbarHelper() { return this.getHelper(); }
  private get typographySettings() { return this.getTypographySettings(); }
  private findColumnsAncestor(block: BlockCraft.BlockComponent) { return this.getColumns().findColumnsAncestor(block); }
  private canUseColumnPicker(selection: BlockCraft.Selection) { return this.getColumns().canUseColumnPicker(selection); }
  hasTypographyContext(blockIds: readonly string[]): boolean { return blockIds.some(id => this.typographyContextIds.has(id)); }

  read(selection: BlockCraft.Selection | null): Partial<ToolbarState> {
    const state: Partial<ToolbarState> = {};
    if (!this.typographySettings.isLiveSelection(selection)) {
      this.typographyContextIds.clear();
      state.activeAttrs = new Map<string, any>();
      state.activeColors = {};
      state.activeProps = {};
      state.activeTypography = { ff: null, fs: null, ls: null };
      state.activeFontSizePixels = undefined;
      state.activeFontWeight = null;
      state.activeParagraphTypography = {
        pfs: null,
        lh: null,
        lhf: null,
        psb: null,
        psa: null,
      };
      state.activeFlavour = "paragraph";
      state.allEditable = false;
      state.canSetFontScale = false;
      state.canSetLineHeight = false;
      state.canSetParagraphSpacing = false;
      state.canTransformBlocks = false;
      state.canUseColumns = false;
      state.selectionJSON = null;
      state.columnPickerCurrent = 1;
      state.isLinkAble = false;
      state.hasTextSelection = false;
      return state;
    }

    state.selectionJSON = selection.toJSON();
    // 分栏按钮回显：选区在分栏内显示当前栏数，否则按"单栏"显示
    const columnsBlock = this.findColumnsAncestor(selection.firstBlock);
    state.columnPickerCurrent = columnsBlock ? columnsBlock.childrenLength : 1;
    state.canTransformBlocks = this.canTransformSelection(selection);
    state.canSetFontScale = this.typographySettings.canSetFontScaleForSelection(selection);
    state.canSetLineHeight = this.canSetLineHeightForSelection(selection);
    state.canSetParagraphSpacing = this.typographySettings.canSetParagraphSpacingForSelection(selection);
    state.canUseColumns = this.canUseColumnPicker(selection);
    const canFormatText = this.typographySettings.canFormatTextSelection(selection);
    if (!canFormatText && !state.canSetFontScale && !state.canSetLineHeight && !state.canSetParagraphSpacing) {
      state.activeAttrs = new Map<string, any>();
      state.activeColors = {};
      state.activeProps = {};
      state.activeTypography = { ff: null, fs: null, ls: null };
      state.activeFontSizePixels = undefined;
      state.activeParagraphTypography = {
        pfs: null,
        lh: null,
        lhf: null,
        psb: null,
        psa: null,
      };
      state.activeFlavour = "paragraph";
      state.allEditable = false;
      state.isLinkAble = false;
      state.hasTextSelection = false;
      return state;
    }

    this.typographyContextIds.clear();
    for (const target of this.toolbarHelper.getFontScaleTargets(selection)) {
      let id: string | null = target.blockId;
      while (id && !this.typographyContextIds.has(id)) {
        this.typographyContextIds.add(id);
        id = this.doc.model?.getParentId?.(id) ?? null;
      }
    }
    const common = this.toolbarHelper.getCurrentCommonAttrs(selection);
    state.activeProps = { ...common.props };
    state.activeFontSizePixels = common.fontSize;
    state.activeFontWeight = common.fontWeight;
    state.activeTypography = common.typography
      ? { ...common.typography }
      : { ff: null, fs: null, ls: null };
    state.activeParagraphTypography = common.paragraph
      ? { lhf: null, ...common.paragraph }
      : { pfs: null, lh: null, lhf: null, psb: null, psa: null };
    if (state.canSetParagraphSpacing) {
      const spacing = this.typographySettings.getCommonParagraphSpacing(selection);
      state.activeParagraphTypography.psb = spacing.psb;
      state.activeParagraphTypography.psa = spacing.psa;
    }
    state.activeFlavour = common.flavour || "paragraph";
    state.allEditable = canFormatText;
    state.activeAttrs = state.allEditable
      ? new Map(common.attrs)
      : new Map<string, any>();
    state.activeColors = state.allEditable ? { ...common.colors } : {};
    state.isLinkAble =
      state.allEditable &&
      selection.isInSameBlock &&
      selection.start.type === "text";
    state.hasTextSelection =
      state.allEditable &&
      selection.isInSameBlock &&
      selection.start.type === "text" &&
      !selection.collapsed &&
      !selection.isEmpty;
    return state;

  }

  canTransformSelection(selection: BlockCraft.Selection | null) {
    if (!this.typographySettings.isLiveSelection(selection))
      return false;
    if (this.typographySettings.isReadonlyFormatSelection(selection)) return false;

    let between: string[];
    let formatIds: string[];
    try {
      between = getSelectionFormatRootIds(selection, this.doc);
      formatIds = this.typographySettings.getFormatBlockIds(selection);
    } catch {
      return false;
    }
    if (!between.length || !formatIds.length) return false;
    // 整块段落选区可转换；对象框选仍不借用内部文本开放结构转换。
    if (selection.isAllSelected && !isSelectedContainer(selection, this.doc)) {
      return between.every(id => this.typographySettings.isEditableTextBlockId(id));
    }
    if (between.some(id => this.doc.model?.exists(id)
      ? this.doc.model.getNodeType(id) === BlockNodeType.block
      : this.doc.getBlockById(id)?.nodeType === BlockNodeType.block)) {
      return formatIds.some(id => this.typographySettings.isEditableTextBlockId(id));
    }
    return between.every((id) => this.typographySettings.isEditableTextBlockId(id));
  }

  canSetLineHeightForSelection(selection: BlockCraft.Selection | null) {
    if (!this.typographySettings.isLiveSelection(selection))
      return false;
    if (this.typographySettings.isReadonlyFormatSelection(selection)) return false;

    return this.typographySettings.hasEditableTextTarget(selection);
  }
}
