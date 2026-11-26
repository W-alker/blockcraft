import {
  DEFAULT_SHAPE_PROPS,
  type ShapeKind,
} from "../../../blocks/shape-block";
import {
  getTextBoxPreset,
  type TextBoxBlockProps,
  type TextBoxPresetId,
} from "../../../blocks/text-box-block";
import {
  DEFAULT_WORD_ART_PROPS,
  getWordArtPreset,
  type WordArtBlockProps,
  type WordArtPresetId,
} from "../../../blocks/word-art-block";
import {
  ITableSizePickedEvent
} from "../../../components";
import {
  BLOCK_CREATOR_SERVICE_TOKEN,
  IBlockSnapshot
} from "../../../framework";
import { focusAfterImageInsertion } from '../../../framework/modules/selection/after-insertion';
import {
  ObjectDrawInsertController,
  type ObjectDrawInsertGeometry,
  type ObjectDrawInsertRequest,
} from "./object-draw-insert.controller";
import type { ToolbarCommandContext } from "./toolbar-command-context";
type InsertPlacement =
  | { kind: "before"; anchor: BlockCraft.BlockComponent; }
  | { kind: "after"; anchor: BlockCraft.BlockComponent; }
  | { kind: "index"; parentId: string; index: number; };
interface IToolbarPopupController {
  close(restoreFocus?: boolean): void;
}
/** @internal 编排固定工具栏的插入命令，沿用现有选区和事务入口。 */
export class ToolbarInsertController {
  private get doc(): BlockCraft.Doc { return this.getDoc(); }
  private _objectDrawInsert?: ObjectDrawInsertController;
  constructor(private readonly getDoc: () => BlockCraft.Doc, private readonly context: Omit<ToolbarCommandContext, 'getSelectedBlockIds'>) { }

  async insertQuickTable(
    evt: ITableSizePickedEvent,
    trigger: IToolbarPopupController,
  ) {
    if (this.context.isReadonly() || !this.context.getSelectionJSON()) return;
    this.context.restoreSelection();
    const selection = this.doc.selection.value;
    if (!this.context.isLiveSelection(selection)) return;

    const inserted = await this.insertTable(evt.rows, evt.cols, selection);
    if (!inserted) return;
    trigger.close();
    this.context.syncToolbarState(this.doc.selection.value);
    this.context.markForCheck();
  }

  async insertShape(
    shapeType: ShapeKind,
    trigger: IToolbarPopupController,
  ) {
    trigger.close();
    if (this.context.isReadonly()) return;

    const schema = this.doc.schemas.get("shape", false);
    if (!schema) return;

    const armed = this.armObjectDrawing({
      defaultWidth: DEFAULT_SHAPE_PROPS.width,
      defaultHeight: DEFAULT_SHAPE_PROPS.height,
      commit: (geometry) =>
        this.commitShape(shapeType, schema.metadata.label, geometry),
    });
    if (!armed) {
      this.doc.messageService.warn(
        `无法在当前视图绘制${schema.metadata.label}`,
      );
    }
  }

  private commitShape(
    shapeType: ShapeKind,
    label: string,
    geometry: ObjectDrawInsertGeometry,
  ): void {
    if (this.context.isDestroyed() || this.context.isReadonly()) return;
    const baseSnapshot = this.doc.schemas.createSnapshot("shape", [shapeType]);
    const snapshot: IBlockSnapshot = {
      ...baseSnapshot,
      props: {
        ...baseSnapshot.props,
        width: geometry.width,
        height: geometry.height,
      },
    };
    const insertedId = this.doc.placement.insertAbsoluteSnapshot(snapshot, {
      anchorRect: geometry.anchorRect,
      layer: "over",
    });
    if (!insertedId) {
      this.doc.messageService.warn(`此处不能添加${label}`);
      return;
    }
    this.doc.selection.selectOrSetCursorAtBlock(insertedId, true);
    this.context.syncToolbarState(this.doc.selection.value);
    this.context.markForCheck();
  }

  insertTextBox(
    presetId: TextBoxPresetId,
    trigger: IToolbarPopupController,
  ): void {
    trigger.close();
    if (this.context.isReadonly()) return;

    const schema = this.doc.schemas.get("text-box", false);
    if (!schema) return;
    const preset = getTextBoxPreset(presetId);

    // Catalog picks are horizontal because decorated surfaces are stretched,
    // not rotated. Writing direction can be changed from the selected text
    // box's text settings after insertion.
    const armed = this.armObjectDrawing({
      defaultWidth: preset.defaultWidth,
      defaultHeight: preset.defaultHeight,
      commit: (geometry) =>
        this.commitTextBox(preset.props, schema.metadata.label, geometry),
    });
    if (!armed) {
      this.doc.messageService.warn(
        `无法在当前视图绘制${schema.metadata.label}`,
      );
    }
  }

  /** Shared insertion tail. Callers decide the appearance; geometry wins. */
  private async commitTextBox(
    props: Readonly<Partial<TextBoxBlockProps>>,
    label: string,
    geometry: ObjectDrawInsertGeometry,
  ): Promise<void> {
    if (this.context.isDestroyed() || this.context.isReadonly()) return;
    const snapshot = this.doc.schemas.createSnapshot("text-box", [
      "",
      {
        ...props,
        width: geometry.width,
        height: geometry.height,
        textAutoFit: geometry.gesture === "click" ? "resize-shape" : "none",
      },
    ]);
    const insertedId = this.doc.placement.insertAbsoluteSnapshot(snapshot, {
      anchorRect: geometry.anchorRect,
      layer: "over",
    });
    if (!insertedId) {
      this.doc.messageService.warn(`此处不能添加${label}`);
      return;
    }

    // Stay whole-object selected. Text editing shows no frame chrome, so
    // entering the initial paragraph here would hide the handles and the
    // settings rail right after insertion; typing is one content click or
    // Enter away, matching a click on an existing frame.
    this.doc.selection.selectOrSetCursorAtBlock(insertedId, true);
    await this.doc.navigateToBlock(insertedId);
    this.context.syncToolbarState(this.doc.selection.value);
    this.context.markForCheck();
  }

  async insertWordArt(
    presetId: WordArtPresetId,
    trigger: IToolbarPopupController,
  ) {
    trigger.close();
    if (this.context.isReadonly()) return;

    const schema = this.doc.schemas.get("word-art", false);
    if (!schema) return;

    const armed = this.armObjectDrawing({
      defaultWidth: DEFAULT_WORD_ART_PROPS.width,
      defaultHeight: DEFAULT_WORD_ART_PROPS.height,
      commit: (geometry) =>
        this.commitWordArt(presetId, schema.metadata.label, geometry),
    });
    if (!armed) {
      this.doc.messageService.warn(
        `无法在当前视图绘制${schema.metadata.label}`,
      );
    }
  }

  private async commitWordArt(
    presetId: WordArtPresetId,
    label: string,
    geometry: ObjectDrawInsertGeometry,
  ): Promise<void> {
    if (this.context.isDestroyed() || this.context.isReadonly()) return;
    const preset = getWordArtPreset(presetId);
    const presetProps: Partial<WordArtBlockProps> = {
      ...preset.props,
      width: geometry.width,
      height: geometry.height,
      textAutoFit: geometry.gesture === "click" ? "resize-shape" : "none",
    };
    const snapshot = this.doc.schemas.createSnapshot("word-art", [
      "艺术字",
      presetProps,
    ]);
    const insertedId = this.doc.placement.insertAbsoluteSnapshot(snapshot, {
      anchorRect: geometry.anchorRect,
      layer: "over",
    });
    if (!insertedId) {
      this.doc.messageService.warn(`此处不能添加${label}`);
      return;
    }

    this.doc.selection.selectOrSetCursorAtBlock(insertedId, true);
    const revealed = await this.doc.navigateToBlock(insertedId);
    if (revealed) {
      try {
        const block = this.doc.getBlockById(insertedId);
        if (block.flavour === "word-art") {
          (block as BlockCraft.IBlockComponents["word-art"]).enterEditing(true);
        }
      } catch {
        // 视图可能在协同更新中被移除；保留已建立的对象选区即可。
      }
    }
    this.context.syncToolbarState(this.doc.selection.value);
    this.context.markForCheck();
  }

  private armObjectDrawing(request: ObjectDrawInsertRequest): boolean {
    this._objectDrawInsert ??= new ObjectDrawInsertController(this.doc);
    return this._objectDrawInsert.arm(request);
  }

  canInsertBlock(
    flavour: BlockCraft.BlockFlavour,
    selection: BlockCraft.Selection | null = this.doc.selection.value,
  ) {
    if (!this.context.isLiveSelection(selection)) return false;
    if (this.context.isReadonlySelection(selection)) return false;
    return !!this.resolveInsertPlacement(flavour, selection);
  }

  private resolveInsertPlacement(
    flavour: BlockCraft.BlockFlavour,
    selection: BlockCraft.Selection,
  ): InsertPlacement | null {
    if (!this.context.isLiveSelection(selection)) return null;
    if (selection.getTableCellSelection?.()) return null;

    const start = selection.start;
    const end = selection.end;
    if (
      start.type === "boundary" &&
      end.type === "boundary" &&
      start.blockId === end.blockId
    ) {
      return this.resolveContainerInsertPlacement(
        flavour,
        start.block,
        Math.max(start.index, end.index),
      );
    }

    if (selection.collapsed && start.type === "gap") {
      return this.resolveBlockInsertPlacement(
        flavour,
        start.block,
        start.side === "before" ? "before" : "after",
      );
    }

    return this.resolveBlockInsertPlacement(
      flavour,
      selection.lastBlock,
      "after",
    );
  }

  private resolveContainerInsertPlacement(
    flavour: BlockCraft.BlockFlavour,
    container: BlockCraft.BlockComponent,
    index: number,
  ): InsertPlacement | null {
    if (!this.doc.canInsertChild(container.id, flavour)) return null;
    return {
      kind: "index",
      parentId: container.id,
      index: Math.max(0, Math.min(container.childrenLength, index)),
    };
  }

  private resolveBlockInsertPlacement(
    flavour: BlockCraft.BlockFlavour,
    block: BlockCraft.BlockComponent,
    side: "before" | "after",
  ): InsertPlacement | null {
    let anchor: BlockCraft.BlockComponent | null = block;
    if (
      this.doc.schemas.get(flavour)?.metadata.rootOnly &&
      block.parentId !== this.doc.rootId
    ) return null;
    while (
      anchor?.parentBlock &&
      !this.doc.canInsertChild(anchor.parentBlock.id, flavour)
    ) {
      anchor = anchor.parentBlock;
    }
    if (
      !anchor ||
      !anchor.parentBlock ||
      !this.doc.canInsertChild(anchor.parentBlock.id, flavour)
    ) {
      return null;
    }
    return { kind: side, anchor };
  }

  private insertSnapshotsAtPlacement(
    placement: InsertPlacement,
    snapshots: IBlockSnapshot[],
  ) {
    if (placement.kind === "index") {
      return this.doc
        .chain()
        .insertSnapshots(placement.parentId, placement.index, snapshots)
        .run();
    }
    if (placement.kind === "before") {
      return this.doc
        .chain()
        .insertBeforeSnapshots(placement.anchor, snapshots)
        .run();
    }
    return this.doc
      .chain()
      .insertAfterSnapshots(placement.anchor, snapshots)
      .run();
  }

  async insertSchemaBlock(flavour: "image" | "video" | "audio") {
    if (this.context.isReadonly() || !this.context.getSelectionJSON()) return;
    this.context.restoreSelection();
    const selection = this.doc.selection.value;
    if (!this.context.isLiveSelection(selection)) return;

    const schema = this.doc.schemas.get(flavour);
    if (!schema) return;

    const placement = this.resolveInsertPlacement(flavour, selection);
    if (!placement) {
      this.doc.messageService.warn(`此处不能添加${schema.metadata.label}`);
      return;
    }

    const blockCreator = this.doc.injector.get(BLOCK_CREATOR_SERVICE_TOKEN);

    try {
      const params = await blockCreator.getParamsByScheme(schema as any);
      if (!params) return;

      const snapshot = this.doc.schemas.createSnapshot(flavour, params as any);
      await this.insertSnapshotsAtPlacement(placement, [snapshot]);
      if (!focusAfterImageInsertion(this.doc, snapshot)) {
        this.doc.selection.selectOrSetCursorAtBlock(snapshot.id, true);
      }
      this.context.syncToolbarState(this.doc.selection.value);
      this.context.markForCheck();
    } catch { }
  }

  private async insertTable(
    rows: number,
    cols: number,
    selection: BlockCraft.Selection,
  ) {
    const safeRows = Math.max(1, Math.min(12, Math.floor(rows) || 0));
    const safeCols = Math.max(1, Math.min(12, Math.floor(cols) || 0));
    const placement = this.resolveInsertPlacement("table", selection);
    if (!placement) return null;

    const tableSnapshot = this.doc.schemas.createSnapshot("table", [
      safeRows,
      safeCols,
    ]);
    await this.insertSnapshotsAtPlacement(placement, [tableSnapshot]);

    const firstParagraphId = (tableSnapshot as any).children?.[0]?.children?.[0]
      ?.children?.[0]?.id as string | undefined;
    if (firstParagraphId) {
      this.doc.selection.setCursorAtBlock(firstParagraphId, true);
    } else {
      this.doc.selection.selectOrSetCursorAtBlock(tableSnapshot.id, true);
    }
    return tableSnapshot;
  }

  cancelDrawing(): void { this._objectDrawInsert?.cancel(); }
  destroy(): void {
    this._objectDrawInsert?.destroy();
    this._objectDrawInsert = undefined;
  }
}
