import * as Y from "yjs";
import {isYArray} from "../../utils/yAbstractType";
import {reconcileTableInTransaction} from "./table-invariant-reconciler";

const TABLE_CELL_STRUCTURAL_PROP_KEYS = new Set(["rowspan", "colspan", "display"]);

/**
 * Local outer-transaction guard for tables (mirroring `ColumnStructureNormalizer`).
 *
 * Runs synchronously inside `DocCRUD.transact()` right before the outer Yjs
 * transaction commits, so any invariant adjustment shares the exact same Undo
 * entry and never emits extra transactions.
 *
 * Performance invariant:
 * - Zero work for non-table blocks or non-structural cell style/text edits;
 * - Tracks only tables whose `table`/`table-row` children changed or whose
 *   `colWidths`/`rowspan`/`colspan`/`display` props changed.
 */
export class TableStructureNormalizer {
  private readonly pendingTableIds = new Set<string>();
  private readonly pendingRowOrCellIds = new Set<string>();
  private flushing = false;

  constructor(private readonly doc: BlockCraft.Doc) {}

  trackChildrenMutation(parentId: string): void {
    if (this.flushing) return;
    const yBlock = this.doc.crud.getYBlock(parentId);
    if (!(yBlock instanceof Y.Map)) return;
    const flavour = yBlock.get("flavour");
    if (flavour === "table") {
      this.pendingTableIds.add(parentId);
    } else if (flavour === "table-row" || flavour === "table-cell") {
      this.pendingRowOrCellIds.add(parentId);
    }
  }

  trackPropsMutation(blockId: string, changedKeys: readonly string[]): void {
    if (this.flushing || !changedKeys.length) return;
    const yBlock = this.doc.crud.getYBlock(blockId);
    if (!(yBlock instanceof Y.Map)) return;
    const flavour = yBlock.get("flavour");
    if (flavour === "table") {
      if (changedKeys.includes("colWidths")) {
        this.pendingTableIds.add(blockId);
      }
      return;
    }
    if (flavour === "table-cell") {
      if (changedKeys.some(key => TABLE_CELL_STRUCTURAL_PROP_KEYS.has(key))) {
        this.pendingRowOrCellIds.add(blockId);
      }
    }
  }

  clear(): void {
    this.pendingTableIds.clear();
    this.pendingRowOrCellIds.clear();
  }

  flush(): void {
    if (this.flushing || (!this.pendingTableIds.size && !this.pendingRowOrCellIds.size)) return;

    this.flushing = true;
    try {
      const tableIds = new Set<string>(this.pendingTableIds);
      const descendants = [...this.pendingRowOrCellIds];
      this.pendingTableIds.clear();
      this.pendingRowOrCellIds.clear();

      for (const blockId of descendants) {
        const tableId = this._resolveOwningTableId(blockId);
        if (tableId) tableIds.add(tableId);
      }

      for (const tableId of tableIds) {
        const yTable = this.doc.crud.getYBlock(tableId);
        if (!(yTable instanceof Y.Map) || yTable.get("flavour") !== "table") continue;
        // Do not touch tables that have been detached/deleted in this transaction.
        if (!this._isLiveTableReachable(tableId)) continue;
        reconcileTableInTransaction(this.doc, tableId, {
          stripLegacyHiddenEmptyChildren: false,
        });
      }
    } finally {
      this.flushing = false;
    }
  }

  private _resolveOwningTableId(blockId: string): string | null {
    const seen = new Set<string>();
    let currentId: string | null = blockId;
    for (let depth = 0; depth < 4 && currentId && !seen.has(currentId); depth++) {
      seen.add(currentId);
      const yBlock = this.doc.crud.getYBlock(currentId);
      const flavour = yBlock instanceof Y.Map
        ? yBlock.get("flavour")
        : this.doc.model?.getFlavour?.(currentId);
      if (flavour === "table") return currentId;
      if (flavour !== "table-row" && flavour !== "table-cell") return null;
      currentId = this._resolveLiveParentId(currentId);
    }
    return null;
  }

  private _resolveLiveParentId(blockId: string): string | null {
    const indexed = this.doc.model?.getParentId?.(blockId);
    if (indexed) {
      const yParent = this.doc.crud.getYBlock(indexed);
      const children = yParent instanceof Y.Map ? yParent.get("children") : null;
      if (children && isYArray(children) && (children.toArray() as string[]).includes(blockId)) {
        return indexed;
      }
    }
    // Cold fallback when the row/cell was created inside the current transaction
    // before BlockModelGraph updates its parent index.
    const yBlockMap = this.doc.yBlockMap;
    if (!yBlockMap) return indexed ?? null;
    for (const [candidateId, candidate] of yBlockMap.entries()) {
      const flavour = candidate.get("flavour");
      if (flavour !== "table" && flavour !== "table-row") continue;
      const children = candidate.get("children");
      if (children && isYArray(children) && (children.toArray() as string[]).includes(blockId)) {
        return candidateId;
      }
    }
    return null;
  }

  private _isLiveTableReachable(tableId: string): boolean {
    if (typeof this.doc.model?.exists === "function" && this.doc.model.exists(tableId)) {
      const parentId = this.doc.model.getParentId(tableId);
      if (parentId) {
        const yParent = this.doc.crud.getYBlock(parentId);
        const children = yParent instanceof Y.Map ? yParent.get("children") : null;
        if (children && isYArray(children) && (children.toArray() as string[]).includes(tableId)) {
          return true;
        }
      }
    }
    const yBlockMap = this.doc.yBlockMap;
    if (!yBlockMap) return false;
    for (const [, candidate] of yBlockMap.entries()) {
      const children = candidate.get("children");
      if (children && isYArray(children) && (children.toArray() as string[]).includes(tableId)) {
        return true;
      }
    }
    return false;
  }
}
