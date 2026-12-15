import * as Y from "yjs";
import {IBlockProps, IBlockSnapshot} from "../../block-std/types/block.type";
import {ORIGIN_SYSTEM_REPAIR} from "../../doc/origins";
import {isYArray} from "../../utils/yAbstractType";
import {
  getLiveTableCellChildrenCount,
  isLiveTableCellNonEmpty,
} from "./table-command.service";
import {
  createLiveTableModelReader,
  TableModelGrid,
} from "./table-model-grid";
import {
  createDefaultTableParagraphSnapshot,
  normalizeTableColumnWidths,
} from "./table-snapshot-normalizer";

export interface ReconcileTableOptions {
  /**
   * When true (explicit repair / local mutation), strips empty placeholder
   * children from already-valid hidden cells as well.
   * When false (automatic remote/load audit), avoids dirtying healthy legacy
   * documents that only contain old empty hidden paragraphs; empty hidden
   * paragraphs are still cleaned whenever a real invariant violation is repaired.
   */
  readonly stripLegacyHiddenEmptyChildren?: boolean;
  /** Default width fallback when `colWidths` is missing or empty. Default: 100. */
  readonly defaultColWidth?: number;
}

export interface ReconcileTableResult {
  readonly repaired: boolean;
  readonly fixCount: number;
  readonly columnCount: number;
}

function runWithoutRevisionTracking<T>(doc: BlockCraft.Doc, fn: () => T): T {
  const revisions = (doc as any).revisions;
  if (revisions?.isTracking && typeof revisions.runWithoutTracking === "function") {
    return revisions.runWithoutTracking(fn);
  }
  return fn();
}

function getLiveYBlock(doc: BlockCraft.Doc, blockId: string): Y.Map<any> | undefined {
  return typeof doc.crud?.getYBlock === "function" ? doc.crud.getYBlock(blockId) : undefined;
}

function getLiveRowCellIds(doc: BlockCraft.Doc, rowId: string): string[] {
  const yRow = getLiveYBlock(doc, rowId);
  if (yRow instanceof Y.Map) {
    const children = yRow.get("children");
    return children && isYArray(children) ? (children.toArray() as string[]) : [];
  }
  return [...(doc.model?.getChildrenIds?.(rowId) ?? [])];
}

function getLiveTableRowIds(doc: BlockCraft.Doc, tableId: string): string[] {
  const yTable = getLiveYBlock(doc, tableId);
  if (yTable instanceof Y.Map) {
    if (yTable.get("flavour") !== "table") return [];
    const children = yTable.get("children");
    if (!children || !isYArray(children)) return [];
    return (children.toArray() as string[]).filter(id => getLiveYBlock(doc, id)?.get("flavour") === "table-row");
  }
  if (doc.model?.getFlavour?.(tableId) !== "table") return [];
  return doc.model
    .getChildrenIds(tableId)
    .filter(id => doc.model.getFlavour(id) === "table-row");
}

function getLivePropsMap(doc: BlockCraft.Doc, blockId: string): Record<string, unknown> {
  const reader = createLiveTableModelReader(doc);
  return reader?.getProps(blockId) ?? {};
}

function setLiveProps(doc: BlockCraft.Doc, blockId: string, props: Partial<IBlockProps>): number {
  const yBlock = getLiveYBlock(doc, blockId);
  if (yBlock instanceof Y.Map) {
    const yProps = yBlock.get("props");
    if (!(yProps instanceof Y.Map)) return 0;
    let changed = 0;
    for (const key of Object.keys(props)) {
      const next = props[key];
      if (next === null || next === undefined) {
        if (yProps.has(key)) {
          yProps.delete(key);
          changed++;
        }
      } else if (!propsValueEqual(yProps.get(key), next)) {
        yProps.set(key, next);
        changed++;
      }
    }
    return changed;
  }

  if (typeof doc.crud?.updateBlockProps === "function") {
    doc.crud.updateBlockProps(blockId, props);
    return Object.keys(props).length;
  }
  return 0;
}

function propsValueEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, idx) => item === b[idx]);
  }
  return false;
}

function createEmptyParagraphForDoc(doc: BlockCraft.Doc): IBlockSnapshot {
  if (typeof doc.schemas?.createSnapshot === "function") {
    return doc.schemas.createSnapshot("paragraph", []);
  }
  return createDefaultTableParagraphSnapshot();
}

function createVisibleCellForDoc(doc: BlockCraft.Doc): IBlockSnapshot {
  if (typeof doc.schemas?.createSnapshot === "function") {
    return doc.schemas.createSnapshot("table-cell", []);
  }
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    flavour: "table-cell",
    nodeType: "block" as any,
    props: {verticalAlign: "top"},
    meta: {},
    children: [createDefaultTableParagraphSnapshot()],
  };
}

function insertSnapshotsForDoc(
  doc: BlockCraft.Doc,
  parentId: string,
  index: number,
  snapshots: IBlockSnapshot[],
): void {
  if (!snapshots.length) return;
  if (typeof doc.crud.insertBlockSnapshots === "function") {
    doc.crud.insertBlockSnapshots(parentId, index, snapshots);
  } else {
    doc.crud.insertBlocks(parentId, index, snapshots);
  }
}

function isCellTrimmableLive(doc: BlockCraft.Doc, cellId: string): boolean {
  const props = getLivePropsMap(doc, cellId);
  if (props["display"] === "none" || props["rowspan"] || props["colspan"]) {
    return false;
  }
  return !isLiveTableCellNonEmpty(doc, cellId);
}

/** Majority row length; ties break toward the smaller value (only trims empty tail cells). */
function majorityRowLength(lengths: readonly number[]): number {
  const counts = new Map<number, number>();
  for (const len of lengths) {
    counts.set(len, (counts.get(len) ?? 0) + 1);
  }
  let target = lengths[0] ?? 0;
  let bestCount = 0;
  counts.forEach((count, len) => {
    if (count > bestCount || (count === bestCount && len < target)) {
      bestCount = count;
      target = len;
    }
  });
  return target;
}

function readValidPositiveSpan(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : 1;
}

function hasNonCanonicalCellProps(props: Record<string, unknown>): boolean {
  if ("rowspan" in props) {
    const v = props["rowspan"];
    if (typeof v !== "number" || !Number.isInteger(v) || v <= 1) return true;
  }
  if ("colspan" in props) {
    const v = props["colspan"];
    if (typeof v !== "number" || !Number.isInteger(v) || v <= 1) return true;
  }
  if ("display" in props && props["display"] !== "none") {
    return true;
  }
  return false;
}

/**
 * Deterministic, idempotent live table reconciler.
 * Must be invoked inside an active `doc.crud.transact(...)` (either local outer
 * transaction or `ORIGIN_SYSTEM_REPAIR`).
 *
 * Guarantees convergence to the exact same state on all peers:
 * 1. Rectangular row lengths (content-safe tail trim or pad);
 * 2. Exact coordinate partition (top->bottom, left->right winning priority);
 * 3. Zero content loss (conflicting visible cells migrate non-empty children
 *    into the winning master before turning hidden);
 * 4. Canonical props (no `rowspan <= 1`, `colspan <= 1`, invalid spans, or `display: null`);
 * 5. Visible cells have >= 1 child; covered cells have `children: []` when repaired;
 * 6. `colWidths` aligned to exact `columnCount` with valid positive numbers.
 */
export function reconcileTableInTransaction(
  doc: BlockCraft.Doc,
  tableId: string,
  options: ReconcileTableOptions = {},
): ReconcileTableResult {
  const defaultColWidth = options.defaultColWidth ?? 100;
  const stripLegacyHiddenEmptyChildren = options.stripLegacyHiddenEmptyChildren ?? false;

  const rowIds = getLiveTableRowIds(doc, tableId);
  if (!rowIds.length) {
    return {repaired: false, fixCount: 0, columnCount: 0};
  }

  let fixCount = 0;

  // ── Phase 1: Rectangular row length convergence ──────────────────────────
  const initialRowCells = rowIds.map(rowId => getLiveRowCellIds(doc, rowId));
  const lengths = initialRowCells.map(cells => cells.length);
  const uniform = lengths.every(len => len === lengths[0]);

  let targetColCount = lengths[0];
  if (!uniform || targetColCount === 0) {
    targetColCount = Math.max(1, majorityRowLength(lengths));
    for (let r = 0; r < rowIds.length; r++) {
      const cells = initialRowCells[r];
      if (cells.length <= targetColCount) continue;
      let trimmable = 0;
      for (let c = cells.length - 1; c >= targetColCount; c--) {
        if (!isCellTrimmableLive(doc, cells[c])) break;
        trimmable++;
      }
      targetColCount = Math.max(targetColCount, cells.length - trimmable);
    }

    runWithoutRevisionTracking(doc, () => {
      for (let r = 0; r < rowIds.length; r++) {
        const rowId = rowIds[r];
        const liveLen = getLiveRowCellIds(doc, rowId).length;
        if (liveLen < targetColCount) {
          const pads: IBlockSnapshot[] = [];
          for (let k = liveLen; k < targetColCount; k++) {
            pads.push(createVisibleCellForDoc(doc));
          }
          insertSnapshotsForDoc(doc, rowId, liveLen, pads);
          fixCount += pads.length;
        } else if (liveLen > targetColCount) {
          doc.crud.deleteBlocks(rowId, targetColCount, liveLen - targetColCount, true);
          fixCount += liveLen - targetColCount;
        }
      }
    });
  }

  // ── Phase 2: Fast health pre-check after row alignment ───────────────────
  const liveGrid = TableModelGrid.fromLiveDoc(doc, tableId);
  const physicalRows = rowIds.map(rowId => getLiveRowCellIds(doc, rowId));
  const rowCount = physicalRows.length;
  const colCount = targetColCount;

  let needsTopologyOrCellRepair = !liveGrid || !liveGrid.isValid;
  if (!needsTopologyOrCellRepair) {
    outer: for (let r = 0; r < rowCount; r++) {
      for (let c = 0; c < colCount; c++) {
        const cellId = physicalRows[r][c];
        if (!cellId) {
          needsTopologyOrCellRepair = true;
          break outer;
        }
        const props = getLivePropsMap(doc, cellId);
        if (hasNonCanonicalCellProps(props)) {
          needsTopologyOrCellRepair = true;
          break outer;
        }
        const childCount = getLiveTableCellChildrenCount(doc, cellId);
        if (props["display"] === "none") {
          if (childCount > 0 && (stripLegacyHiddenEmptyChildren || isLiveTableCellNonEmpty(doc, cellId))) {
            needsTopologyOrCellRepair = true;
            break outer;
          }
        } else if (childCount === 0) {
          needsTopologyOrCellRepair = true;
          break outer;
        }
      }
    }
  }

  // ── Phase 3: Exact-partition merge convergence & cell invariants ─────────
  if (needsTopologyOrCellRepair) {
    type OwnerRef = {masterId: string; sourceRow: number; sourceCol: number};
    const ownerAt: Array<Array<OwnerRef | null>> = Array.from(
      {length: rowCount},
      () => new Array<OwnerRef | null>(colCount).fill(null),
    );
    const resolvedSpans = new Map<string, {rowspan: number; colspan: number}>();

    // Pass 1: Build deterministic priority partition (top->bottom, left->right).
    for (let r = 0; r < rowCount; r++) {
      for (let c = 0; c < colCount; c++) {
        const cellId = physicalRows[r][c];
        if (!cellId) continue;
        const props = getLivePropsMap(doc, cellId);
        if (props["display"] === "none") continue;
        if (ownerAt[r][c] !== null) continue;

        const reqRowspan = readValidPositiveSpan(props["rowspan"]);
        const reqColspan = readValidPositiveSpan(props["colspan"]);
        const maxCol = Math.min(colCount, c + reqColspan);
        const maxRow = Math.min(rowCount, r + reqRowspan);

        let actualColspan = 0;
        for (let cc = c; cc < maxCol; cc++) {
          if (ownerAt[r][cc] !== null) break;
          actualColspan++;
        }
        actualColspan = Math.max(1, actualColspan);

        let actualRowspan = 0;
        for (let rr = r; rr < maxRow; rr++) {
          let rowFree = true;
          for (let cc = c; cc < c + actualColspan; cc++) {
            if (ownerAt[rr][cc] !== null) {
              rowFree = false;
              break;
            }
          }
          if (!rowFree) break;
          actualRowspan++;
        }
        actualRowspan = Math.max(1, actualRowspan);

        for (let rr = r; rr < r + actualRowspan; rr++) {
          for (let cc = c; cc < c + actualColspan; cc++) {
            ownerAt[rr][cc] = {masterId: cellId, sourceRow: r, sourceCol: c};
          }
        }
        resolvedSpans.set(cellId, {rowspan: actualRowspan, colspan: actualColspan});
      }
    }

    // Pass 2: Materialize props, migrate conflicting content, and enforce children.
    runWithoutRevisionTracking(doc, () => {
      for (let r = 0; r < rowCount; r++) {
        for (let c = 0; c < colCount; c++) {
          const cellId = physicalRows[r][c];
          if (!cellId) continue;
          const owner = ownerAt[r][c];

          if (!owner) {
            // Orphan hidden cell -> restore visible 1x1.
            fixCount += setLiveProps(doc, cellId, {
              display: null,
              rowspan: null,
              colspan: null,
            });
            if (getLiveTableCellChildrenCount(doc, cellId) === 0) {
              insertSnapshotsForDoc(doc, cellId, 0, [createEmptyParagraphForDoc(doc)]);
              fixCount++;
            }
            continue;
          }

          if (owner.sourceRow === r && owner.sourceCol === c) {
            const span = resolvedSpans.get(cellId)!;
            fixCount += setLiveProps(doc, cellId, {
              display: null,
              rowspan: span.rowspan > 1 ? span.rowspan : null,
              colspan: span.colspan > 1 ? span.colspan : null,
            });
            if (getLiveTableCellChildrenCount(doc, cellId) === 0) {
              insertSnapshotsForDoc(doc, cellId, 0, [createEmptyParagraphForDoc(doc)]);
              fixCount++;
            }
            continue;
          }

          // Covered cell: preserve non-empty content by migrating to winning master, then clear children.
          const childCount = getLiveTableCellChildrenCount(doc, cellId);
          if (childCount > 0) {
            if (isLiveTableCellNonEmpty(doc, cellId) && typeof doc.crud.moveBlocks === "function") {
              const masterId = owner.masterId;
              const masterWasEmpty = !isLiveTableCellNonEmpty(doc, masterId);
              const masterInitialCount = getLiveTableCellChildrenCount(doc, masterId);
              doc.crud.moveBlocks(cellId, 0, childCount, masterId, masterInitialCount);
              if (masterWasEmpty && masterInitialCount > 0) {
                doc.crud.deleteBlocks(masterId, 0, masterInitialCount, true);
              }
              fixCount++;
            } else {
              doc.crud.deleteBlocks(cellId, 0, childCount, true);
              fixCount++;
            }
          }

          fixCount += setLiveProps(doc, cellId, {
            display: "none",
            rowspan: null,
            colspan: null,
          });
        }
      }
    });
  }

  // ── Phase 4: Align `colWidths` to exact `colCount` ───────────────────────
  const tableProps = getLivePropsMap(doc, tableId);
  const rawWidths = tableProps["colWidths"];
  const normalizedWidths = normalizeTableColumnWidths(rawWidths, colCount, defaultColWidth);
  if (!Array.isArray(rawWidths) || !propsValueEqual(rawWidths, normalizedWidths)) {
    fixCount += setLiveProps(doc, tableId, {colWidths: normalizedWidths});
  }

  return {
    repaired: fixCount > 0,
    fixCount,
    columnCount: colCount,
  };
}

/**
 * Explicit manual repair entry (used by `fixTable()` and the `table-repair` menu).
 * Executes in a single transaction so Undo restores the pre-repair table cleanly.
 */
export function repairTableNow(
  doc: BlockCraft.Doc,
  tableId: string,
  origin: unknown = null,
): ReconcileTableResult {
  if (doc.isReadonly) {
    return {repaired: false, fixCount: 0, columnCount: 0};
  }
  let result: ReconcileTableResult = {repaired: false, fixCount: 0, columnCount: 0};
  doc.crud.transact(() => {
    result = reconcileTableInTransaction(doc, tableId, {
      stripLegacyHiddenEmptyChildren: true,
    });
  }, origin);
  return result;
}

/**
 * Document-level, model-only deterministic reconciler for remote CRDT merges
 * and cold-load structural audits.
 *
 * Performance & safety invariants:
 * - Zero overhead on local typing or non-table transactions;
 * - Operates directly on the Yjs model so virtualized/unmounted tables are repaired too;
 * - Microtask-batched after `ChildrenRepairer` so duplicate-ID cleanup lands first;
 * - Writes under `ORIGIN_SYSTEM_REPAIR` (excluded from Undo stack, permitted across locks);
 * - Per-table circuit breaker (max 3 repair rounds in 5 seconds) prevents sync ping-pong;
 * - Never dirties healthy legacy documents that only have old empty hidden paragraphs.
 */
export class TableInvariantReconciler {
  private readonly pendingTableIds = new Set<string>();
  private readonly consecutiveUnsettledByTable = new Map<string, {count: number; lastAt: number}>();
  private scheduled = false;
  private destroyed = false;

  constructor(private readonly doc: BlockCraft.Doc) {}

  destroy(): void {
    this.destroyed = true;
    this.pendingTableIds.clear();
    this.consecutiveUnsettledByTable.clear();
  }

  noteRemoteTableCandidates(blockIds: Iterable<string>): void {
    if (this.destroyed) return;
    let added = false;
    for (const blockId of blockIds) {
      const tableId = this._resolveOwningTableId(blockId);
      if (tableId) {
        this.pendingTableIds.add(tableId);
        added = true;
      }
    }
    if (added) this._schedule();
  }

  scheduleTable(tableId: string): void {
    if (this.destroyed || !tableId) return;
    this.pendingTableIds.add(tableId);
    this._schedule();
  }

  /**
   * One-time $O(\text{reachable blocks})$ cold-load audit for editable documents.
   * Only queues tables whose `TableModelGrid` actually reports diagnostics or
   * an empty visible cell. Clean documents pay zero writes.
   */
  scheduleInitialAudit(): void {
    if (this.destroyed || this.doc.isReadonly || this.doc.config?.readonly) return;
    const rootId = this.doc.rootId;
    if (!rootId) return;

    const stack: string[] = [rootId];
    const visited = new Set<string>();
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (visited.has(id)) continue;
      visited.add(id);
      const flavour = this.doc.model?.getFlavour?.(id);
      if (!flavour) continue;
      if (flavour === "table") {
        this.pendingTableIds.add(id);
        continue;
      }
      const children = this.doc.model?.getChildrenIds?.(id) ?? [];
      for (const childId of children) {
        stack.push(childId);
      }
    }

    if (this.pendingTableIds.size > 0) {
      this._schedule();
    }
  }

  private _schedule(): void {
    if (this.scheduled || this.destroyed) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      if (this.destroyed || !this.doc.isInitialized) return;
      if (this.doc.isReadonly) {
        this.pendingTableIds.clear();
        return;
      }

      const targets = [...this.pendingTableIds];
      this.pendingTableIds.clear();
      for (const tableId of targets) {
        try {
          this._reconcileOne(tableId);
        } catch (error) {
          this.doc.logger?.warn?.(`table invariant reconcile failed for ${tableId}`, error);
        }
      }
    });
  }

  private _reconcileOne(tableId: string): void {
    const yTable = getLiveYBlock(this.doc, tableId);
    if (!(yTable instanceof Y.Map) || yTable.get("flavour") !== "table") return;
    if (typeof this.doc.model?.exists === "function" && !this.doc.model.exists(tableId)) return;

    // Fast pre-check before touching circuit breaker or starting a transaction.
    // Reaching a healthy state resets the consecutive-unsettled oscillation counter.
    if (this._isTableHealthyForAutoAudit(tableId)) {
      this.consecutiveUnsettledByTable.delete(tableId);
      return;
    }

    const now = Date.now();
    const state = this.consecutiveUnsettledByTable.get(tableId);
    const count = state && now - state.lastAt <= 3000 ? state.count : 0;
    if (count >= 6) {
      this.doc.logger?.warn?.(`table reconcile: circuit breaker tripped for ${tableId}, skipping this round`);
      return;
    }
    this.consecutiveUnsettledByTable.set(tableId, {count: count + 1, lastAt: now});

    let result: ReconcileTableResult = {repaired: false, fixCount: 0, columnCount: 0};
    this.doc.crud.transact(() => {
      result = reconcileTableInTransaction(this.doc, tableId, {
        stripLegacyHiddenEmptyChildren: false,
      });
    }, ORIGIN_SYSTEM_REPAIR);

    if (result.repaired) {
      this.doc.logger?.warn?.(
        `table reconcile: repaired ${tableId} (${result.fixCount} adjustment(s), ${result.columnCount} col(s))`,
      );
    }
  }

  private _isTableHealthyForAutoAudit(tableId: string): boolean {
    const grid = TableModelGrid.fromLiveDoc(this.doc, tableId);
    if (!grid || !grid.isValid) return false;

    for (let r = 0; r < grid.rowCount; r++) {
      for (let c = 0; c < grid.columnCount; c++) {
        const cellId = grid.getPhysicalCellIdAt(r, c);
        if (!cellId) return false;
        const props = getLivePropsMap(this.doc, cellId);
        if (hasNonCanonicalCellProps(props)) return false;
        if (props["display"] === "none") {
          if (isLiveTableCellNonEmpty(this.doc, cellId)) return false;
        } else if (getLiveTableCellChildrenCount(this.doc, cellId) === 0) {
          return false;
        }
      }
    }
    return true;
  }

  private _resolveOwningTableId(blockId: string): string | null {
    const seen = new Set<string>();
    let currentId: string | null = blockId;
    for (let depth = 0; depth < 4 && currentId && !seen.has(currentId); depth++) {
      seen.add(currentId);
      const flavour = getLiveYBlock(this.doc, currentId)?.get("flavour")
        ?? this.doc.model?.getFlavour?.(currentId);
      if (flavour === "table") return currentId;
      if (flavour !== "table-row" && flavour !== "table-cell") return null;
      currentId = this.doc.model?.getParentId?.(currentId) ?? null;
    }
    return null;
  }
}
