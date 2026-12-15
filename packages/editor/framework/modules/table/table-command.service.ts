import * as Y from "yjs";
import {IBlockProps, IBlockSnapshot} from "../../block-std/types/block.type";
import {replaceSnapshotsIdDeeply} from "../../utils/snapshot";
import {isYArray, isYText} from "../../utils/yAbstractType";
import {
  createLiveTableModelReader,
  TableModelCoordinate,
  TableModelGrid,
  TableModelRectangle,
} from "./table-model-grid";
import {
  createDefaultHiddenTableCellSnapshot,
  createDefaultTableParagraphSnapshot,
  normalizeTableColumnWidths,
} from "./table-snapshot-normalizer";

export interface TableCommandResult {
  readonly mutated: boolean;
}

export interface TableMergeResult extends TableCommandResult {
  readonly masterCellId: string | null;
  readonly rectangle: TableModelRectangle | null;
}

export interface TableUnmergeResult extends TableCommandResult {
  readonly rectangle: TableModelRectangle | null;
  readonly lastCellId: string | null;
}

export interface TableClosureRange {
  readonly start: number;
  readonly count: number;
}

const VISUAL_CELL_STYLE_KEYS = ["backColor", "color", "verticalAlign", "textAlign"] as const;

function runStructuralTableMutation<T>(doc: BlockCraft.Doc, callback: () => T): T {
  const revisions = (doc as any).revisions;
  if (revisions?.isTracking && typeof revisions.runWithoutTracking === "function") {
    return revisions.runWithoutTracking(callback);
  }
  return callback();
}

function getLiveYBlock(doc: BlockCraft.Doc, blockId: string): Y.Map<any> | undefined {
  return typeof doc.crud?.getYBlock === "function" ? doc.crud.getYBlock(blockId) : undefined;
}

export function getLiveTableCellChildrenIds(doc: BlockCraft.Doc, cellId: string): string[] {
  const yBlock = getLiveYBlock(doc, cellId);
  if (yBlock instanceof Y.Map) {
    const children = yBlock.get("children");
    return children && isYArray(children) ? (children.toArray() as string[]) : [];
  }
  if (typeof doc.model?.getChildrenIds === "function") {
    return [...doc.model.getChildrenIds(cellId)];
  }
  const comp = typeof doc.getBlockById === "function" ? tryGetBlockById(doc, cellId) : null;
  return comp ? [...comp.childrenIds] : [];
}

export function getLiveTableCellChildrenCount(doc: BlockCraft.Doc, cellId: string): number {
  return getLiveTableCellChildrenIds(doc, cellId).length;
}

export function isLiveTableCellNonEmpty(doc: BlockCraft.Doc, cellId: string): boolean {
  const childIds = getLiveTableCellChildrenIds(doc, cellId);
  if (childIds.length === 0) return false;
  if (childIds.length > 1) return true;
  const firstId = childIds[0];

  const yFirst = getLiveYBlock(doc, firstId);
  if (yFirst instanceof Y.Map) {
    if (yFirst.get("flavour") !== "paragraph") return true;
    const text = yFirst.get("children");
    if (text && isYText(text)) return text.length > 0;
    return false;
  }

  if (typeof doc.model?.getFlavour === "function") {
    const flavour = doc.model.getFlavour(firstId);
    if (flavour !== "paragraph") return true;
    if (typeof doc.model.getTextLength === "function") {
      return (doc.model.getTextLength(firstId) ?? 0) > 0;
    }
    return false;
  }

  const firstComp = tryGetBlockById(doc, firstId);
  if (!firstComp) return false;
  if (firstComp.flavour !== "paragraph") return true;
  return Boolean(firstComp.textContent?.());
}

function tryGetBlockById(doc: BlockCraft.Doc, blockId: string): BlockCraft.BlockComponent | null {
  try {
    return doc.getBlockById?.(blockId) ?? null;
  } catch {
    return null;
  }
}

function createEmptyParagraphForDoc(doc: BlockCraft.Doc): IBlockSnapshot {
  if (typeof doc.schemas?.createSnapshot === "function") {
    return doc.schemas.createSnapshot("paragraph", []);
  }
  return createDefaultTableParagraphSnapshot();
}

export function createHiddenTableCellSnapshotForDoc(doc: BlockCraft.Doc): IBlockSnapshot {
  if (typeof doc.schemas?.createSnapshot === "function") {
    const cell = doc.schemas.createSnapshot("table-cell", []);
    cell.props["display"] = "none";
    delete cell.props["rowspan"];
    delete cell.props["colspan"];
    cell.children = [];
    return cell;
  }
  return createDefaultHiddenTableCellSnapshot();
}

function insertBlockSnapshotsCompat(
  doc: BlockCraft.Doc,
  parentId: string,
  index: number,
  snapshots: IBlockSnapshot[],
): string[] {
  if (!snapshots.length) return [];
  if (typeof doc.crud.insertBlockSnapshots === "function") {
    return doc.crud.insertBlockSnapshots(parentId, index, snapshots);
  }
  doc.crud.insertBlocks(parentId, index, snapshots);
  return snapshots.map(snapshot => snapshot.id);
}

function updateBlockPropsCompat(
  doc: BlockCraft.Doc,
  blockId: string,
  props: Partial<IBlockProps>,
): void {
  if (typeof doc.crud.updateBlockProps === "function") {
    doc.crud.updateBlockProps(blockId, props);
    return;
  }
  const block = tryGetBlockById(doc, blockId) as {updateProps?: (value: Partial<IBlockProps>) => void} | null;
  block?.updateProps?.(props);
}

function getLiveProps(doc: BlockCraft.Doc, blockId: string): Record<string, unknown> {
  const reader = createLiveTableModelReader(doc);
  return reader?.getProps(blockId) ?? {};
}

function extractVisualStyleProps(props: Record<string, unknown>): Partial<IBlockProps> {
  const result: Record<string, unknown> = {};
  for (const key of VISUAL_CELL_STYLE_KEYS) {
    const value = props[key];
    if (value !== undefined && value !== null) {
      result[key] = value;
    }
  }
  return result as Partial<IBlockProps>;
}

function readUsableLiveGrid(doc: BlockCraft.Doc, tableId: string): TableModelGrid | null {
  const grid = TableModelGrid.fromLiveDoc(doc, tableId);
  if (!grid || !grid.isStructurallyUsable) return null;
  return grid;
}

function assertNotReadonlyTable(doc: BlockCraft.Doc, tableId: string): boolean {
  if (doc.isReadonly) return false;
  const manager = doc.readonlyManager;
  if (manager && typeof manager.isReadonly === "function" && manager.isReadonly(tableId)) {
    return false;
  }
  return true;
}

function hasProtectedBlock(doc: BlockCraft.Doc, blockIds: readonly string[]): boolean {
  const manager = doc.readonlyManager;
  if (!manager) return false;
  return blockIds.some(id =>
    (typeof manager.isReadonly === "function" && manager.isReadonly(id)) ||
    (typeof manager.containsReadonly === "function" && manager.containsReadonly(id)),
  );
}

function resolveContiguousAnchorSpan(
  anchorIds: readonly string[],
  liveIds: readonly string[],
): {index: number; count: number} | null {
  if (!anchorIds.length) return null;
  const index = liveIds.indexOf(anchorIds[0]);
  if (index < 0) return null;
  for (let i = 1; i < anchorIds.length; i++) {
    if (liveIds[index + i] !== anchorIds[i]) return null;
  }
  return {index, count: anchorIds.length};
}

function snapshotBlockCompat(doc: BlockCraft.Doc, blockId: string): IBlockSnapshot | null {
  if (typeof doc.model?.toSnapshot === "function") {
    const snapshot = doc.model.toSnapshot(blockId);
    if (snapshot) return snapshot;
  }
  const block = tryGetBlockById(doc, blockId);
  return block ? block.toSnapshot() : null;
}

function stripHiddenCellChildrenInSnapshot(snapshot: IBlockSnapshot): void {
  if (snapshot.flavour === "table-cell" && snapshot.props?.["display"] === "none") {
    snapshot.children = [];
    delete snapshot.props["rowspan"];
    delete snapshot.props["colspan"];
    return;
  }
  if (Array.isArray(snapshot.children)) {
    for (const child of snapshot.children) {
      if (child && typeof child === "object" && "flavour" in child) {
        stripHiddenCellChildrenInSnapshot(child as IBlockSnapshot);
      }
    }
  }
}

export function computeRowClosureFromGrid(
  grid: TableModelGrid,
  fromIndex: number,
  count: number,
): TableClosureRange {
  const rowCount = grid.rowCount;
  const colCount = grid.columnCount;
  if (!rowCount || !colCount) return {start: fromIndex, count};

  let start = Math.max(0, Math.min(fromIndex, rowCount - 1));
  let end = Math.max(start + 1, Math.min(fromIndex + count, rowCount));

  let changed = true;
  while (changed) {
    changed = false;
    for (let r = start; r < end; r++) {
      for (let c = 0; c < colCount; c++) {
        const masterId = grid.getMasterCellIdAt(r, c);
        if (!masterId) continue;
        const master = grid.getMaster(masterId);
        if (!master) continue;
        if (master.span.start[0] < start) {
          start = master.span.start[0];
          changed = true;
        }
        if (master.span.end[0] + 1 > end) {
          end = master.span.end[0] + 1;
          changed = true;
        }
      }
    }
  }
  return {start, count: end - start};
}

export function computeColClosureFromGrid(
  grid: TableModelGrid,
  fromIndex: number,
  count: number,
): TableClosureRange {
  const rowCount = grid.rowCount;
  const colCount = grid.columnCount;
  if (!rowCount || !colCount) return {start: fromIndex, count};

  let start = Math.max(0, Math.min(fromIndex, colCount - 1));
  let end = Math.max(start + 1, Math.min(fromIndex + count, colCount));

  let changed = true;
  while (changed) {
    changed = false;
    for (let c = start; c < end; c++) {
      for (let r = 0; r < rowCount; r++) {
        const masterId = grid.getMasterCellIdAt(r, c);
        if (!masterId) continue;
        const master = grid.getMaster(masterId);
        if (!master) continue;
        if (master.span.start[1] < start) {
          start = master.span.start[1];
          changed = true;
        }
        if (master.span.end[1] + 1 > end) {
          end = master.span.end[1] + 1;
          changed = true;
        }
      }
    }
  }
  return {start, count: end - start};
}

/**
 * Single model-first write gate for all table structural mutations.
 *
 * Every command reads live Yjs state (never stale component `props` caches),
 * plans the full mutation up-front, and commits atomically inside one
 * `doc.crud.transact()`.
 */
export class TableCommandService {
  static addRow(doc: BlockCraft.Doc, tableId: string, index: number): string[] {
    if (!assertNotReadonlyTable(doc, tableId)) return [];
    const grid = readUsableLiveGrid(doc, tableId);
    if (!grid || grid.rowCount === 0 || grid.columnCount === 0) return [];

    const insertIndex = Math.max(0, Math.min(index, grid.rowCount));
    const newRow = doc.schemas.createSnapshot("table-row", [grid.columnCount]);
    const newCells = newRow.children as IBlockSnapshot[];
    const expandedMasters = new Map<string, number>();

    if (insertIndex > 0 && insertIndex < grid.rowCount) {
      for (let col = 0; col < grid.columnCount; col++) {
        const masterId = grid.getMasterCellIdAt(insertIndex - 1, col);
        if (!masterId) continue;
        const master = grid.getMaster(masterId);
        if (!master || master.span.end[0] < insertIndex) continue;

        newCells[col].props["display"] = "none";
        delete newCells[col].props["rowspan"];
        delete newCells[col].props["colspan"];
        newCells[col].children = [];

        if (!expandedMasters.has(masterId)) {
          expandedMasters.set(masterId, master.rowspan + 1);
        }
      }
    }

    let insertedIds: string[] = [];
    runStructuralTableMutation(doc, () => {
      doc.crud.transact(() => {
        expandedMasters.forEach((nextRowspan, masterId) => {
          updateBlockPropsCompat(doc, masterId, {rowspan: nextRowspan});
        });
        insertedIds = insertBlockSnapshotsCompat(doc, tableId, insertIndex, [newRow]);
      });
    });
    return insertedIds;
  }

  static addColumn(doc: BlockCraft.Doc, tableId: string, index: number): boolean {
    if (!assertNotReadonlyTable(doc, tableId)) return false;
    const grid = readUsableLiveGrid(doc, tableId);
    if (!grid || grid.rowCount === 0) return false;

    const insertIndex = Math.max(0, Math.min(index, grid.columnCount));
    const expandedMasters = new Map<string, number>();
    const rowInsertions: Array<{rowId: string; cell: IBlockSnapshot}> = [];

    for (let rowIndex = 0; rowIndex < grid.rowCount; rowIndex++) {
      let isCovered = false;
      if (insertIndex > 0 && insertIndex < grid.columnCount) {
        const masterId = grid.getMasterCellIdAt(rowIndex, insertIndex - 1);
        const master = masterId ? grid.getMaster(masterId) : null;
        if (master && master.span.end[1] >= insertIndex) {
          isCovered = true;
          if (!expandedMasters.has(master.id)) {
            expandedMasters.set(master.id, master.colspan + 1);
          }
        }
      }

      const cell = isCovered
        ? createHiddenTableCellSnapshotForDoc(doc)
        : doc.schemas.createSnapshot("table-cell", []);
      rowInsertions.push({rowId: grid.rowIds[rowIndex], cell});
    }

    const rawWidths = getLiveProps(doc, tableId)["colWidths"];
    const baseWidths = normalizeTableColumnWidths(rawWidths, grid.columnCount, 100);
    const newWidth = baseWidths.length > 0
      ? Math.max(50, Math.floor(baseWidths.reduce((sum, w) => sum + w, 0) / baseWidths.length))
      : 100;
    const nextWidths = [...baseWidths];
    nextWidths.splice(insertIndex, 0, newWidth);

    runStructuralTableMutation(doc, () => {
      doc.crud.transact(() => {
        expandedMasters.forEach((nextColspan, masterId) => {
          updateBlockPropsCompat(doc, masterId, {colspan: nextColspan});
        });
        for (const {rowId, cell} of rowInsertions) {
          insertBlockSnapshotsCompat(doc, rowId, insertIndex, [cell]);
        }
        updateBlockPropsCompat(doc, tableId, {colWidths: nextWidths});
      });
    });
    return true;
  }

  static deleteRows(
    doc: BlockCraft.Doc,
    tableId: string,
    index: number,
    count = 1,
  ): boolean {
    if (!assertNotReadonlyTable(doc, tableId)) return false;
    const grid = readUsableLiveGrid(doc, tableId);
    if (!grid || grid.rowCount === 0) return false;

    const startRow = Math.max(0, Math.min(index, grid.rowCount));
    const deleteCount = Math.min(count, grid.rowCount - startRow);
    if (deleteCount <= 0) return false;

    if (startRow === 0 && deleteCount >= grid.rowCount) {
      if (hasProtectedBlock(doc, [tableId])) return false;
      runStructuralTableMutation(doc, () => {
        doc.crud.deleteBlockById(tableId);
      });
      return true;
    }

    const delEnd = startRow + deleteCount - 1;
    const deletedRowIds = grid.rowIds.slice(startRow, startRow + deleteCount);
    if (hasProtectedBlock(doc, deletedRowIds)) return false;

    type ShrinkOp = {cellId: string; rowspan: number | null};
    type BeheadOp = {
      sourceId: string;
      newHeadId: string;
      nextProps: Partial<IBlockProps>;
      migrateContent: boolean;
      sourceChildCount: number;
    };

    const shrinkOps: ShrinkOp[] = [];
    const beheadOps: BeheadOp[] = [];

    for (const master of grid.getAllMasters()) {
      const mStartRow = master.span.start[0];
      const mEndRow = master.span.end[0];
      const mCol = master.span.start[1];

      const overlapStart = Math.max(mStartRow, startRow);
      const overlapEnd = Math.min(mEndRow, delEnd);
      if (overlapStart > overlapEnd) continue;

      const overlapLen = overlapEnd - overlapStart + 1;
      const remainingRowspan = master.rowspan - overlapLen;
      if (remainingRowspan <= 0) continue;

      if (mStartRow < startRow) {
        shrinkOps.push({
          cellId: master.id,
          rowspan: remainingRowspan > 1 ? remainingRowspan : null,
        });
      } else {
        const newHeadRow = delEnd + 1;
        const newHeadId = grid.getPhysicalCellIdAt(newHeadRow, mCol);
        if (!newHeadId) continue;
        const sourceProps = getLiveProps(doc, master.id);
        beheadOps.push({
          sourceId: master.id,
          newHeadId,
          nextProps: {
            ...extractVisualStyleProps(sourceProps),
            display: null,
            rowspan: remainingRowspan > 1 ? remainingRowspan : null,
            colspan: master.colspan > 1 ? master.colspan : null,
          },
          migrateContent: isLiveTableCellNonEmpty(doc, master.id),
          sourceChildCount: getLiveTableCellChildrenCount(doc, master.id),
        });
      }
    }

    const touchedIds = [
      ...shrinkOps.map(op => op.cellId),
      ...beheadOps.flatMap(op => [op.sourceId, op.newHeadId]),
    ];
    if (hasProtectedBlock(doc, touchedIds)) return false;

    runStructuralTableMutation(doc, () => {
      doc.crud.transact(() => {
        for (const op of shrinkOps) {
          updateBlockPropsCompat(doc, op.cellId, {rowspan: op.rowspan});
        }

        for (const op of beheadOps) {
          const existingHeadChildren = getLiveTableCellChildrenCount(doc, op.newHeadId);
          if (op.migrateContent && op.sourceChildCount > 0 && typeof doc.crud.moveBlocks === "function") {
            if (existingHeadChildren > 0) {
              doc.crud.deleteBlocks(op.newHeadId, 0, existingHeadChildren, true);
            }
            doc.crud.moveBlocks(op.sourceId, 0, op.sourceChildCount, op.newHeadId, 0);
          } else if (existingHeadChildren === 0) {
            insertBlockSnapshotsCompat(doc, op.newHeadId, 0, [createEmptyParagraphForDoc(doc)]);
          }
          updateBlockPropsCompat(doc, op.newHeadId, op.nextProps);
        }

        doc.crud.deleteBlocks(tableId, startRow, deleteCount);
      });
    });

    return true;
  }

  static deleteColumns(
    doc: BlockCraft.Doc,
    tableId: string,
    index: number,
    count = 1,
  ): boolean {
    if (!assertNotReadonlyTable(doc, tableId)) return false;
    const grid = readUsableLiveGrid(doc, tableId);
    if (!grid || grid.rowCount === 0 || grid.columnCount === 0) return false;

    const startCol = Math.max(0, Math.min(index, grid.columnCount));
    const deleteCount = Math.min(count, grid.columnCount - startCol);
    if (deleteCount <= 0) return false;

    if (startCol === 0 && deleteCount >= grid.columnCount) {
      if (hasProtectedBlock(doc, [tableId])) return false;
      runStructuralTableMutation(doc, () => {
        doc.crud.deleteBlockById(tableId);
      });
      return true;
    }

    const delEnd = startCol + deleteCount - 1;
    const deletedCellIds: string[] = [];
    for (let r = 0; r < grid.rowCount; r++) {
      for (let c = startCol; c <= delEnd; c++) {
        const cellId = grid.getPhysicalCellIdAt(r, c);
        if (cellId) deletedCellIds.push(cellId);
      }
    }
    if (hasProtectedBlock(doc, deletedCellIds)) return false;

    type ShrinkOp = {cellId: string; colspan: number | null};
    type BeheadOp = {
      sourceId: string;
      newHeadId: string;
      nextProps: Partial<IBlockProps>;
      migrateContent: boolean;
      sourceChildCount: number;
    };

    const shrinkOps: ShrinkOp[] = [];
    const beheadOps: BeheadOp[] = [];

    for (const master of grid.getAllMasters()) {
      const mRow = master.span.start[0];
      const mStartCol = master.span.start[1];
      const mEndCol = master.span.end[1];

      const overlapStart = Math.max(mStartCol, startCol);
      const overlapEnd = Math.min(mEndCol, delEnd);
      if (overlapStart > overlapEnd) continue;

      const overlapLen = overlapEnd - overlapStart + 1;
      const remainingColspan = master.colspan - overlapLen;
      if (remainingColspan <= 0) continue;

      if (mStartCol < startCol) {
        shrinkOps.push({
          cellId: master.id,
          colspan: remainingColspan > 1 ? remainingColspan : null,
        });
      } else {
        const newHeadCol = delEnd + 1;
        const newHeadId = grid.getPhysicalCellIdAt(mRow, newHeadCol);
        if (!newHeadId) continue;
        const sourceProps = getLiveProps(doc, master.id);
        beheadOps.push({
          sourceId: master.id,
          newHeadId,
          nextProps: {
            ...extractVisualStyleProps(sourceProps),
            display: null,
            rowspan: master.rowspan > 1 ? master.rowspan : null,
            colspan: remainingColspan > 1 ? remainingColspan : null,
          },
          migrateContent: isLiveTableCellNonEmpty(doc, master.id),
          sourceChildCount: getLiveTableCellChildrenCount(doc, master.id),
        });
      }
    }

    const touchedIds = [
      ...shrinkOps.map(op => op.cellId),
      ...beheadOps.flatMap(op => [op.sourceId, op.newHeadId]),
    ];
    if (hasProtectedBlock(doc, touchedIds)) return false;

    const rawWidths = getLiveProps(doc, tableId)["colWidths"];
    const nextWidths = normalizeTableColumnWidths(rawWidths, grid.columnCount, 100);
    nextWidths.splice(startCol, deleteCount);

    runStructuralTableMutation(doc, () => {
      doc.crud.transact(() => {
        for (const op of shrinkOps) {
          updateBlockPropsCompat(doc, op.cellId, {colspan: op.colspan});
        }

        for (const op of beheadOps) {
          const existingHeadChildren = getLiveTableCellChildrenCount(doc, op.newHeadId);
          if (op.migrateContent && op.sourceChildCount > 0 && typeof doc.crud.moveBlocks === "function") {
            if (existingHeadChildren > 0) {
              doc.crud.deleteBlocks(op.newHeadId, 0, existingHeadChildren, true);
            }
            doc.crud.moveBlocks(op.sourceId, 0, op.sourceChildCount, op.newHeadId, 0);
          } else if (existingHeadChildren === 0) {
            insertBlockSnapshotsCompat(doc, op.newHeadId, 0, [createEmptyParagraphForDoc(doc)]);
          }
          updateBlockPropsCompat(doc, op.newHeadId, op.nextProps);
        }

        for (const rowId of grid.rowIds) {
          doc.crud.deleteBlocks(rowId, startCol, deleteCount);
        }

        updateBlockPropsCompat(doc, tableId, {colWidths: nextWidths});
      });
    });

    return true;
  }

  static mergeCells(
    doc: BlockCraft.Doc,
    tableId: string,
    start: TableModelCoordinate,
    end: TableModelCoordinate,
  ): TableMergeResult {
    if (!assertNotReadonlyTable(doc, tableId)) {
      return {mutated: false, masterCellId: null, rectangle: null};
    }
    const grid = readUsableLiveGrid(doc, tableId);
    if (!grid) return {mutated: false, masterCellId: null, rectangle: null};

    const rect = grid.adjustSelection(start, end);
    if (!rect) return {mutated: false, masterCellId: null, rectangle: null};

    const rowspan = rect.end[0] - rect.start[0] + 1;
    const colspan = rect.end[1] - rect.start[1] + 1;
    const firstCellId = grid.getPhysicalCellIdAt(rect.start[0], rect.start[1]);
    if (!firstCellId) return {mutated: false, masterCellId: null, rectangle: null};
    if (rowspan === 1 && colspan === 1) {
      return {mutated: false, masterCellId: firstCellId, rectangle: rect};
    }

    const physicalIds = grid.getPhysicalCellIds(rect).flat();
    if (hasProtectedBlock(doc, physicalIds)) {
      return {mutated: false, masterCellId: null, rectangle: null};
    }

    runStructuralTableMutation(doc, () => {
      doc.crud.transact(() => {
        const firstWasEmpty = !isLiveTableCellNonEmpty(doc, firstCellId);
        const firstInitialCount = getLiveTableCellChildrenCount(doc, firstCellId);
        let movedAnyContent = false;

        for (let r = rect.start[0]; r <= rect.end[0]; r++) {
          for (let c = rect.start[1]; c <= rect.end[1]; c++) {
            const cellId = grid.getPhysicalCellIdAt(r, c);
            if (!cellId || cellId === firstCellId) continue;

            const childCount = getLiveTableCellChildrenCount(doc, cellId);
            if (childCount > 0) {
              if (isLiveTableCellNonEmpty(doc, cellId) && typeof doc.crud.moveBlocks === "function") {
                const targetIndex = getLiveTableCellChildrenCount(doc, firstCellId);
                doc.crud.moveBlocks(cellId, 0, childCount, firstCellId, targetIndex);
                movedAnyContent = true;
              } else {
                doc.crud.deleteBlocks(cellId, 0, childCount, true);
              }
            }

            updateBlockPropsCompat(doc, cellId, {
              display: "none",
              rowspan: null,
              colspan: null,
            });
          }
        }

        if (firstWasEmpty && movedAnyContent && firstInitialCount > 0) {
          doc.crud.deleteBlocks(firstCellId, 0, firstInitialCount, true);
        }

        if (getLiveTableCellChildrenCount(doc, firstCellId) === 0) {
          insertBlockSnapshotsCompat(doc, firstCellId, 0, [createEmptyParagraphForDoc(doc)]);
        }

        updateBlockPropsCompat(doc, firstCellId, {
          display: null,
          rowspan: rowspan > 1 ? rowspan : null,
          colspan: colspan > 1 ? colspan : null,
        });
      });
    });

    return {mutated: true, masterCellId: firstCellId, rectangle: rect};
  }

  static unmergeCell(
    doc: BlockCraft.Doc,
    tableId: string,
    cellId: string,
  ): TableUnmergeResult {
    if (!assertNotReadonlyTable(doc, tableId)) {
      return {mutated: false, rectangle: null, lastCellId: null};
    }
    const grid = readUsableLiveGrid(doc, tableId);
    if (!grid) return {mutated: false, rectangle: null, lastCellId: null};

    const master = grid.getMaster(cellId);
    if (!master) return {mutated: false, rectangle: null, lastCellId: null};

    const rect = master.span;
    const physicalIds = grid.getPhysicalCellIds(rect).flat();
    if (hasProtectedBlock(doc, physicalIds)) {
      return {mutated: false, rectangle: null, lastCellId: null};
    }

    runStructuralTableMutation(doc, () => {
      doc.crud.transact(() => {
        for (let r = rect.start[0]; r <= rect.end[0]; r++) {
          for (let c = rect.start[1]; c <= rect.end[1]; c++) {
            const targetId = grid.getPhysicalCellIdAt(r, c);
            if (!targetId) continue;
            if (getLiveTableCellChildrenCount(doc, targetId) === 0) {
              insertBlockSnapshotsCompat(doc, targetId, 0, [createEmptyParagraphForDoc(doc)]);
            }
            updateBlockPropsCompat(doc, targetId, {
              display: null,
              rowspan: null,
              colspan: null,
            });
          }
        }
      });
    });

    const lastCellId = grid.getPhysicalCellIdAt(rect.end[0], rect.end[1]);
    return {mutated: true, rectangle: rect, lastCellId};
  }

  static duplicateRows(
    doc: BlockCraft.Doc,
    tableId: string,
    anchorRowIds: readonly string[],
  ): boolean {
    if (!assertNotReadonlyTable(doc, tableId)) return false;

    let mutated = false;
    runStructuralTableMutation(doc, () => {
      doc.crud.transact(() => {
        const grid = readUsableLiveGrid(doc, tableId);
        if (!grid) return;
        const liveSpan = resolveContiguousAnchorSpan(anchorRowIds, grid.rowIds);
        if (!liveSpan) return;

        const closure = computeRowClosureFromGrid(grid, liveSpan.index, liveSpan.count);
        const snapshots: IBlockSnapshot[] = [];
        for (let r = closure.start; r < closure.start + closure.count; r++) {
          const snapshot = snapshotBlockCompat(doc, grid.rowIds[r]);
          if (!snapshot) return;
          stripHiddenCellChildrenInSnapshot(snapshot);
          snapshots.push(snapshot);
        }
        replaceSnapshotsIdDeeply(snapshots);
        insertBlockSnapshotsCompat(doc, tableId, closure.start + closure.count, snapshots);
        mutated = true;
      });
    });
    return mutated;
  }

  static duplicateColumns(
    doc: BlockCraft.Doc,
    tableId: string,
    anchorColCellIds: readonly string[],
    anchorRowId?: string,
  ): boolean {
    if (!assertNotReadonlyTable(doc, tableId)) return false;

    let mutated = false;
    runStructuralTableMutation(doc, () => {
      doc.crud.transact(() => {
        const grid = readUsableLiveGrid(doc, tableId);
        if (!grid || grid.rowCount === 0) return;

        const resolvedAnchorRowId =
          anchorRowId && grid.rowIds.includes(anchorRowId) ? anchorRowId : grid.rowIds[0];
        const anchorRowIndex = grid.rowIds.indexOf(resolvedAnchorRowId);
        if (anchorRowIndex < 0) return;
        const anchorRowCellIds = Array.from(
          {length: grid.columnCount},
          (_, col) => grid.getPhysicalCellIdAt(anchorRowIndex, col) ?? "",
        );
        const liveSpan = resolveContiguousAnchorSpan(anchorColCellIds, anchorRowCellIds);
        if (!liveSpan) return;

        const closure = computeColClosureFromGrid(grid, liveSpan.index, liveSpan.count);
        const perRowSnapshots: Array<{rowId: string; cells: IBlockSnapshot[]}> = [];

        for (let r = 0; r < grid.rowCount; r++) {
          const cells: IBlockSnapshot[] = [];
          for (let c = closure.start; c < closure.start + closure.count; c++) {
            const cellId = grid.getPhysicalCellIdAt(r, c);
            if (!cellId) return;
            const snapshot = snapshotBlockCompat(doc, cellId);
            if (!snapshot) return;
            stripHiddenCellChildrenInSnapshot(snapshot);
            cells.push(snapshot);
          }
          replaceSnapshotsIdDeeply(cells);
          perRowSnapshots.push({rowId: grid.rowIds[r], cells});
        }

        const rawWidths = getLiveProps(doc, tableId)["colWidths"];
        const nextWidths = normalizeTableColumnWidths(rawWidths, grid.columnCount, 100);
        nextWidths.splice(
          closure.start + closure.count,
          0,
          ...nextWidths.slice(closure.start, closure.start + closure.count),
        );

        for (const {rowId, cells} of perRowSnapshots) {
          insertBlockSnapshotsCompat(doc, rowId, closure.start + closure.count, cells);
        }
        updateBlockPropsCompat(doc, tableId, {colWidths: nextWidths});
        mutated = true;
      });
    });
    return mutated;
  }

  static reorderRows(
    doc: BlockCraft.Doc,
    tableId: string,
    anchorIds: readonly string[],
    originalFromIndex: number,
    targetIndex: number,
  ): boolean {
    if (!assertNotReadonlyTable(doc, tableId)) return false;

    let mutated = false;
    runStructuralTableMutation(doc, () => {
      doc.crud.transact(() => {
        const grid = readUsableLiveGrid(doc, tableId);
        if (!grid) return;

        const liveSpan = resolveContiguousAnchorSpan(anchorIds, grid.rowIds);
        if (!liveSpan) return;

        const {index: liveFromIndex, count} = liveSpan;
        const drift = liveFromIndex - originalFromIndex;
        const liveTargetIndex = targetIndex + drift;
        if (liveTargetIndex < 0 || liveTargetIndex > grid.rowCount) return;
        if (liveTargetIndex >= liveFromIndex && liveTargetIndex <= liveFromIndex + count) return;

        // Abort if live merges would be split by either the moved segment or drop boundary.
        const closure = computeRowClosureFromGrid(grid, liveFromIndex, count);
        if (closure.start !== liveFromIndex || closure.count !== count) return;
        if (liveTargetIndex > 0 && liveTargetIndex < grid.rowCount) {
          for (let c = 0; c < grid.columnCount; c++) {
            const masterId = grid.getMasterCellIdAt(liveTargetIndex, c);
            const master = masterId ? grid.getMaster(masterId) : null;
            if (master && master.span.start[0] < liveTargetIndex) return;
          }
        }

        const adjustedTarget = liveTargetIndex > liveFromIndex + count
          ? liveTargetIndex - count
          : liveTargetIndex;
        doc.crud.moveBlocks(tableId, liveFromIndex, count, tableId, adjustedTarget);
        mutated = true;
      });
    });
    return mutated;
  }

  static reorderColumns(
    doc: BlockCraft.Doc,
    tableId: string,
    anchorCellIdsByRow: ReadonlyArray<readonly string[]>,
    originalFromIndex: number,
    targetIndex: number,
  ): boolean {
    if (!assertNotReadonlyTable(doc, tableId)) return false;

    let mutated = false;
    runStructuralTableMutation(doc, () => {
      doc.crud.transact(() => {
        const grid = readUsableLiveGrid(doc, tableId);
        if (!grid || grid.rowCount !== anchorCellIdsByRow.length || grid.rowCount === 0) return;

        const liveFromIndices: number[] = [];
        const count = anchorCellIdsByRow[0]?.length ?? 0;
        if (count <= 0) return;

        for (let r = 0; r < grid.rowCount; r++) {
          const anchors = anchorCellIdsByRow[r];
          if (anchors.length !== count) return;
          const rowCellIds = Array.from(
            {length: grid.columnCount},
            (_, col) => grid.getPhysicalCellIdAt(r, col) ?? "",
          );
          const span = resolveContiguousAnchorSpan(anchors, rowCellIds);
          if (!span) return;
          liveFromIndices.push(span.index);
        }

        const baseDrift = liveFromIndices[0] - originalFromIndex;
        if (liveFromIndices.some(index => index - originalFromIndex !== baseDrift)) return;

        const liveFromIndex = liveFromIndices[0];
        const liveTargetIndex = targetIndex + baseDrift;
        if (liveTargetIndex < 0 || liveTargetIndex > grid.columnCount) return;
        if (liveTargetIndex >= liveFromIndex && liveTargetIndex <= liveFromIndex + count) return;

        // Abort if live merges would be split by either the moved segment or drop boundary.
        const closure = computeColClosureFromGrid(grid, liveFromIndex, count);
        if (closure.start !== liveFromIndex || closure.count !== count) return;
        if (liveTargetIndex > 0 && liveTargetIndex < grid.columnCount) {
          for (let r = 0; r < grid.rowCount; r++) {
            const masterId = grid.getMasterCellIdAt(r, liveTargetIndex);
            const master = masterId ? grid.getMaster(masterId) : null;
            if (master && master.span.start[1] < liveTargetIndex) return;
          }
        }

        const adjustedTarget = liveTargetIndex > liveFromIndex + count
          ? liveTargetIndex - count
          : liveTargetIndex;

        const rawWidths = getLiveProps(doc, tableId)["colWidths"];
        const widths = normalizeTableColumnWidths(rawWidths, grid.columnCount, 100);
        const movingWidths = widths.splice(liveFromIndex, count);
        widths.splice(adjustedTarget, 0, ...movingWidths);

        for (let r = 0; r < grid.rowCount; r++) {
          doc.crud.moveBlocks(grid.rowIds[r], liveFromIndices[r], count, grid.rowIds[r], adjustedTarget);
        }
        updateBlockPropsCompat(doc, tableId, {colWidths: widths});
        mutated = true;
      });
    });
    return mutated;
  }

  static clearCellContents(
    doc: BlockCraft.Doc,
    cellIds: readonly string[],
  ): boolean {
    if (!cellIds.length || doc.isReadonly) return false;
    const uniqueVisibleIds: string[] = [];
    const seen = new Set<string>();
    const reader = createLiveTableModelReader(doc);

    for (const cellId of cellIds) {
      if (seen.has(cellId)) continue;
      seen.add(cellId);
      if (reader && reader.getFlavour(cellId) !== "table-cell") continue;
      if (reader?.getProps(cellId)?.["display"] === "none") continue;
      if (!isLiveTableCellNonEmpty(doc, cellId)) continue;
      uniqueVisibleIds.push(cellId);
    }
    if (!uniqueVisibleIds.length) return false;
    if (hasProtectedBlock(doc, uniqueVisibleIds)) return false;

    runStructuralTableMutation(doc, () => {
      doc.crud.transact(() => {
        for (const cellId of uniqueVisibleIds) {
          const oldCount = getLiveTableCellChildrenCount(doc, cellId);
          const paragraph = createEmptyParagraphForDoc(doc);
          insertBlockSnapshotsCompat(doc, cellId, 0, [paragraph]);
          if (oldCount > 0) {
            doc.crud.deleteBlocks(cellId, 1, oldCount, true);
          }
        }
      });
    });
    return true;
  }
}
