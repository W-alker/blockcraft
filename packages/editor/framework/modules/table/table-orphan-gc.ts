import * as Y from "yjs";
import {ORIGIN_SYSTEM_REPAIR} from "../../doc/origins";
import {isYArray} from "../../utils/yAbstractType";

export interface TableOrphanDiagnostic {
  readonly orphanTableIds: readonly string[];
  readonly orphanRowIds: readonly string[];
  readonly orphanCellIds: readonly string[];
  readonly orphanDescendantIds: readonly string[];
  readonly allOrphanIds: readonly string[];
}

export interface PruneUnreachableTableBlocksOptions {
  /**
   * By default, refuses to prune while Undo/Redo stacks are non-empty so
   * undoable deleted tables are never permanently lost. Pass `true` only during
   * explicit offline/host compaction when history is intentionally discarded.
   */
  readonly force?: boolean;
}

export interface PruneUnreachableTableBlocksResult {
  readonly pruned: boolean;
  readonly skippedReason?: "readonly" | "history-active" | "empty";
  readonly prunedIds: readonly string[];
}

const TABLE_FLAVOURS = new Set(["table", "table-row", "table-cell"]);

function collectRevisionReferencedIds(doc: BlockCraft.Doc, reachable: Set<string>): void {
  const revisions = (doc as any).revisions;
  const yRevisionMap = typeof revisions?.peekRevisionMap === "function"
    ? revisions.peekRevisionMap()
    : revisions?.yRevisionMap;
  if (!(yRevisionMap instanceof Y.Map)) return;
  const visitValue = (value: unknown) => {
    if (typeof value === "string") {
      if (doc.yBlockMap.has(value)) reachable.add(value);
      return;
    }
    if (value instanceof Y.Map) {
      value.forEach(entry => visitValue(entry));
      return;
    }
    if (value instanceof Y.Array) {
      value.forEach(entry => visitValue(entry));
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(entry => visitValue(entry));
      return;
    }
    if (value && typeof value === "object") {
      Object.values(value as Record<string, unknown>).forEach(entry => visitValue(entry));
    }
  };
  yRevisionMap.forEach(entry => visitValue(entry));
}

function collectReachableIds(doc: BlockCraft.Doc): Set<string> {
  const reachable = new Set<string>();
  const stack: string[] = [];

  if (doc.rootId && doc.yBlockMap.has(doc.rootId)) {
    stack.push(doc.rootId);
  }
  collectRevisionReferencedIds(doc, reachable);
  reachable.forEach(id => stack.push(id));

  while (stack.length > 0) {
    const id = stack.pop()!;
    if (reachable.has(id) && id !== doc.rootId && !doc.yBlockMap.has(id)) continue;
    reachable.add(id);
    const yBlock = doc.yBlockMap.get(id);
    if (!(yBlock instanceof Y.Map)) continue;
    const children = yBlock.get("children");
    if (!children || !isYArray(children)) continue;
    for (const childId of children.toArray() as string[]) {
      if (!reachable.has(childId) && doc.yBlockMap.has(childId)) {
        reachable.add(childId);
        stack.push(childId);
      }
    }
  }
  return reachable;
}

/**
 * Pure read-only diagnostic that identifies unreachable `table`, `table-row`,
 * `table-cell` blocks and their unreachable subtrees in the flat `yBlockMap`.
 * Never mutates the document.
 */
export function collectUnreachableTableBlocks(doc: BlockCraft.Doc): TableOrphanDiagnostic {
  const reachable = collectReachableIds(doc);
  const orphanTableIds: string[] = [];
  const orphanRowIds: string[] = [];
  const orphanCellIds: string[] = [];
  const orphanSet = new Set<string>();

  doc.yBlockMap.forEach((yBlock, id) => {
    if (reachable.has(id) || !(yBlock instanceof Y.Map)) return;
    const flavour = yBlock.get("flavour");
    if (!TABLE_FLAVOURS.has(flavour)) return;
    orphanSet.add(id);
    if (flavour === "table") orphanTableIds.push(id);
    else if (flavour === "table-row") orphanRowIds.push(id);
    else if (flavour === "table-cell") orphanCellIds.push(id);
  });

  // Collect unreachable descendants owned by the orphaned table nodes.
  const orphanDescendantIds: string[] = [];
  const stack = [...orphanSet];
  while (stack.length > 0) {
    const id = stack.pop()!;
    const yBlock = doc.yBlockMap.get(id);
    if (!(yBlock instanceof Y.Map)) continue;
    const children = yBlock.get("children");
    if (!children || !isYArray(children)) continue;
    for (const childId of children.toArray() as string[]) {
      if (reachable.has(childId) || orphanSet.has(childId) || !doc.yBlockMap.has(childId)) continue;
      orphanSet.add(childId);
      orphanDescendantIds.push(childId);
      stack.push(childId);
    }
  }

  return {
    orphanTableIds,
    orphanRowIds,
    orphanCellIds,
    orphanDescendantIds,
    allOrphanIds: [...orphanSet],
  };
}

/**
 * Explicit compaction API for host/offline cleanup of unreachable table orphans.
 * Never invoked silently on live collaborative clients.
 */
export function pruneUnreachableTableBlocks(
  doc: BlockCraft.Doc,
  options: PruneUnreachableTableBlocksOptions = {},
): PruneUnreachableTableBlocksResult {
  if (doc.isReadonly || doc.config?.readonly) {
    return {pruned: false, skippedReason: "readonly", prunedIds: []};
  }
  const undoManager = (doc.crud as any)?.undoManager;
  const hasActiveHistory =
    Boolean(
      undoManager?.isCanUndo?.() ||
      undoManager?.isCanRedo?.() ||
      undoManager?.canUndo?.() ||
      undoManager?.canRedo?.() ||
      undoManager?.undoStack?.length ||
      undoManager?.redoStack?.length,
    );
  if (hasActiveHistory && !options.force) {
    return {pruned: false, skippedReason: "history-active", prunedIds: []};
  }

  const diagnostic = collectUnreachableTableBlocks(doc);
  if (!diagnostic.allOrphanIds.length) {
    return {pruned: false, skippedReason: "empty", prunedIds: []};
  }

  doc.crud.transact(() => {
    for (const id of diagnostic.allOrphanIds) {
      doc.yBlockMap.delete(id);
    }
  }, ORIGIN_SYSTEM_REPAIR);

  return {
    pruned: true,
    prunedIds: diagnostic.allOrphanIds,
  };
}
