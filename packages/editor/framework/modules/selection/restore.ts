import {BlockNodeType, EditableBlockComponent} from "../../block-std";

export type SelectionRestorePreference = "next" | "previous";

export function focusBlockSelectionEdge(
  doc: BlockCraft.Doc,
  block: BlockCraft.BlockComponent,
  atStart: boolean,
): boolean {
  try {
    // The root placement plane is internal absolute-object infrastructure. It
    // is intentionally excluded from ordinary sibling navigation and cannot
    // provide a text/gap caret for continued document input.
    if (block.flavour === "placement-layout") return false;

    if (doc.isEditable(block)) {
      const offset = atStart ? 0 : (block as EditableBlockComponent).textLength;
      doc.selection.replay({
        anchor: {blockId: block.id, type: "text", offset},
        head: {blockId: block.id, type: "text", offset},
        commonParent: block.id,
      });
      return true;
    }

    if (block.nodeType === BlockNodeType.void || block.nodeType === BlockNodeType.block) {
      doc.selection.setGapCursor(block, atStart ? "before" : "after");
      return true;
    }

    doc.selection.selectBlock(block);
    return true;
  } catch {
    return false;
  }
}

export function restoreSelectionAfterBlockDelete(
  doc: BlockCraft.Doc,
  parent: BlockCraft.BlockComponent | null | undefined,
  deletedIndex: number,
  prevBlock: BlockCraft.BlockComponent | null | undefined,
  nextBlock: BlockCraft.BlockComponent | null | undefined,
  preference: SelectionRestorePreference = "next",
): void {
  if (preference === "previous") {
    if (prevBlock && focusBlockSelectionEdge(doc, prevBlock, false)) return;
    if (nextBlock && focusBlockSelectionEdge(doc, nextBlock, true)) return;
  } else {
    if (nextBlock && focusBlockSelectionEdge(doc, nextBlock, true)) return;
    if (prevBlock && focusBlockSelectionEdge(doc, prevBlock, false)) return;
  }

  const fallback = childAt(doc, parent, deletedIndex);
  if (fallback && focusBlockSelectionEdge(doc, fallback, true)) return;
  if (focusUnmountedEditableFallback(doc, parent, deletedIndex)) return;

  doc.selection.blur();
}

export function moveGapCaretAway(
  doc: BlockCraft.Doc,
  selection: BlockCraft.Selection,
  side: "before" | "after",
): boolean {
  if (
    !selection.collapsed ||
    selection.start.type !== "gap" ||
    selection.start.side !== side
  ) {
    return false;
  }

  const block = selection.start.block;
  const sibling = side === "before"
    ? doc.prevSibling(block)
    : doc.nextSibling(block);

  if (sibling) {
    focusBlockSelectionEdge(doc, sibling, side === "after");
  }
  return true;
}

function candidateChildIds(
  parent: BlockCraft.BlockComponent | null | undefined,
  preferredIndex: number,
): string[] {
  const childrenIds = parent?.childrenIds;
  if (!childrenIds?.length) return [];
  const clamped = Math.max(0, Math.min(preferredIndex, childrenIds.length - 1));
  const ordered: string[] = [childrenIds[clamped]];
  for (let distance = 1; distance < childrenIds.length; distance++) {
    const previous = clamped - distance;
    if (previous >= 0) ordered.push(childrenIds[previous]);
    const next = clamped + distance;
    if (next < childrenIds.length) ordered.push(childrenIds[next]);
  }
  return ordered;
}

function isPlacementLayoutChild(doc: BlockCraft.Doc, childId: string): boolean {
  if (doc.model?.exists?.(childId)) {
    return doc.model.getFlavour(childId) === "placement-layout";
  }
  return doc.vm?.get?.(childId)?.instance.flavour === "placement-layout";
}

function childAt(
  doc: BlockCraft.Doc,
  parent: BlockCraft.BlockComponent | null | undefined,
  preferredIndex: number,
): BlockCraft.BlockComponent | null {
  for (const childId of candidateChildIds(parent, preferredIndex)) {
    if (!childId || isPlacementLayoutChild(doc, childId)) continue;

    try {
      const existing = doc.getBlockById(childId);
      if (existing && existing.flavour !== "placement-layout") return existing;
    } catch {
      // Sparse virtualization can leave a newly inserted fallback landing block
      // unmounted until the next frame; mount it synchronously before blurring.
    }

    if (doc.model?.exists?.(childId)) {
      try {
        doc.virtualization?.ensureViewMounted?.([childId]);
        const mounted = doc.getBlockById(childId);
        if (mounted && mounted.flavour !== "placement-layout") return mounted;
      } catch {
        // Fall through to model-backed editable fallback or next sibling.
      }
    }
  }
  return null;
}

function focusUnmountedEditableFallback(
  doc: BlockCraft.Doc,
  parent: BlockCraft.BlockComponent | null | undefined,
  preferredIndex: number,
): boolean {
  if (!doc.model?.exists || !doc.schemas?.get) return false;
  for (const childId of candidateChildIds(parent, preferredIndex)) {
    if (!childId || !doc.model.exists(childId)) continue;
    const flavour = doc.model.getFlavour(childId);
    if (!flavour || flavour === "placement-layout") continue;
    const schema = doc.schemas.get(flavour as BlockCraft.BlockFlavour, false);
    if (schema?.nodeType !== BlockNodeType.editable) continue;
    try {
      doc.selection.replay({
        anchor: {blockId: childId, type: "text", offset: 0},
        head: {blockId: childId, type: "text", offset: 0},
        commonParent: childId,
      });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}
