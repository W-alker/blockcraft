import { BlockNodeType } from "../../block-std";
import { focusBlockSelectionEdge, moveGapCaretAway, restoreSelectionAfterBlockDelete, } from "./restore";

describe("selection restore helpers", () => {
    function makeDoc(blocks: Record<string, any> = {}) {
        return {
            isEditable: vi.fn().mockName("isEditable").mockImplementation((block: any) => block?.nodeType === BlockNodeType.editable),
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation((id: string) => blocks[id]),
            prevSibling: vi.fn().mockName("prevSibling"),
            nextSibling: vi.fn().mockName("nextSibling"),
            selection: {
                replay: vi.fn().mockName("replay"),
                setGapCursor: vi.fn().mockName("setGapCursor"),
                selectBlock: vi.fn().mockName("selectBlock"),
                blur: vi.fn().mockName("blur"),
            },
        };
    }

    it("focuses editable block edges with a text cursor", () => {
        const block = { id: "p1", nodeType: BlockNodeType.editable, textLength: 5 };
        const doc = makeDoc();

        const result = focusBlockSelectionEdge(doc as any, block as any, false);

        expect(result).toBe(true);
        expect(doc.selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: "p1", type: "text", offset: 5 },
            head: { blockId: "p1", type: "text", offset: 5 },
            commonParent: "p1",
        });
    });

    it("focuses non-editable block edges with a gap cursor", () => {
        const block = { id: "table-1", nodeType: BlockNodeType.block };
        const doc = makeDoc();

        const result = focusBlockSelectionEdge(doc as any, block as any, true);

        expect(result).toBe(true);
        expect(doc.selection.setGapCursor).toHaveBeenCalledTimes(1);
        expect(doc.selection.setGapCursor).toHaveBeenCalledWith(block, "before");
    });

    it("restores after deletion to the next block before the previous block", () => {
        const nextBlock = { id: "next-p", nodeType: BlockNodeType.editable, textLength: 3 };
        const prevBlock = { id: "prev-p", nodeType: BlockNodeType.editable, textLength: 6 };
        const doc = makeDoc();

        restoreSelectionAfterBlockDelete(doc as any, null, 0, prevBlock as any, nextBlock as any);

        expect(doc.selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: "next-p", type: "text", offset: 0 },
            head: { blockId: "next-p", type: "text", offset: 0 },
            commonParent: "next-p",
        });
    });

    it("can restore after deletion to the previous block first", () => {
        const nextBlock = { id: "next-p", nodeType: BlockNodeType.editable, textLength: 3 };
        const prevBlock = { id: "prev-table", nodeType: BlockNodeType.block };
        const doc = makeDoc();

        restoreSelectionAfterBlockDelete(doc as any, null, 0, prevBlock as any, nextBlock as any, "previous");

        expect(doc.selection.setGapCursor).toHaveBeenCalledTimes(1);

        expect(doc.selection.setGapCursor).toHaveBeenCalledWith(prevBlock, "after");
        expect(doc.selection.replay).not.toHaveBeenCalled();
    });

    it("restores after deletion to a parent fallback child", () => {
        const fallback = { id: "fallback-p", nodeType: BlockNodeType.editable, textLength: 0 };
        const parent = {
            id: "root",
            childrenLength: 1,
            childrenIds: [fallback.id],
        };
        const doc = makeDoc({ [fallback.id]: fallback });

        restoreSelectionAfterBlockDelete(doc as any, parent as any, 2, null, null);

        expect(doc.getBlockById).toHaveBeenCalledTimes(1);

        expect(doc.getBlockById).toHaveBeenCalledWith(fallback.id);
        expect(doc.selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: fallback.id, type: "text", offset: 0 },
            head: { blockId: fallback.id, type: "text", offset: 0 },
            commonParent: fallback.id,
        });
    });

    it("skips the absolute placement plane and restores to the fallback paragraph", () => {
        const layout = {
            id: "placement-layout-1",
            flavour: "placement-layout",
            nodeType: BlockNodeType.block,
        };
        const fallback = {
            id: "fallback-p",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            textLength: 0,
        };
        const parent = {
            id: "root",
            childrenLength: 2,
            childrenIds: [fallback.id, layout.id],
        };
        const doc = makeDoc({ [fallback.id]: fallback, [layout.id]: layout });

        restoreSelectionAfterBlockDelete(doc as any, parent as any, 0, null, layout as any);

        expect(doc.selection.setGapCursor).not.toHaveBeenCalled();
        expect(doc.selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: fallback.id, type: "text", offset: 0 },
            head: { blockId: fallback.id, type: "text", offset: 0 },
            commonParent: fallback.id,
        });
    });

    it("mounts an unmounted fallback paragraph beside placement-layout even when deletedIndex points at placement-layout", () => {
        const layout = {
            id: "placement-layout-1",
            flavour: "placement-layout",
            nodeType: BlockNodeType.block,
        };
        const fallback = {
            id: "fallback-p",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            textLength: 0,
        };
        const parent = {
            id: "root",
            childrenLength: 2,
            childrenIds: [fallback.id, layout.id],
        };
        const mounted: Record<string, any> = { [layout.id]: layout };
        const ensureViewMounted = vi.fn().mockName("ensureViewMounted").mockImplementation((ids: string[]) => {
            if (ids.includes(fallback.id))
                mounted[fallback.id] = fallback;
        });
        const doc = {
            ...makeDoc(),
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation((id: string) => {
                if (!mounted[id])
                    throw new Error(`Block not mounted: ${id}`);
                return mounted[id];
            }),
            model: {
                exists: (id: string) => id === fallback.id || id === layout.id,
                getFlavour: (id: string) => id === layout.id ? "placement-layout" : "paragraph",
            },
            virtualization: { ensureViewMounted },
        };

        restoreSelectionAfterBlockDelete(doc as any, parent as any, 1, layout as any, null);

        expect(ensureViewMounted).toHaveBeenCalledTimes(1);

        expect(ensureViewMounted).toHaveBeenCalledWith([fallback.id]);
        expect(doc.selection.blur).not.toHaveBeenCalled();
        expect(doc.selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: fallback.id, type: "text", offset: 0 },
            head: { blockId: fallback.id, type: "text", offset: 0 },
            commonParent: fallback.id,
        });
    });

    it("moves an outer gap caret to the adjacent block edge without deleting anything", () => {
        const gapBlock = { id: "table-1", nodeType: BlockNodeType.block };
        const prevBlock = { id: "prev-p", nodeType: BlockNodeType.editable, textLength: 4 };
        const doc = makeDoc();
        doc.prevSibling.mockReturnValue(prevBlock);
        const selection = {
            collapsed: true,
            start: { type: "gap", side: "before", block: gapBlock },
        };

        const result = moveGapCaretAway(doc as any, selection as any, "before");

        expect(result).toBe(true);
        expect(doc.prevSibling).toHaveBeenCalledTimes(1);
        expect(doc.prevSibling).toHaveBeenCalledWith(gapBlock);
        expect(doc.selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: prevBlock.id, type: "text", offset: prevBlock.textLength },
            head: { blockId: prevBlock.id, type: "text", offset: prevBlock.textLength },
            commonParent: prevBlock.id,
        });
    });
});
