import * as Y from "yjs";
import { BehaviorSubject, Subject } from "rxjs";
import { ParagraphBlockSchema, RootBlockSchema, TableBlockSchema, TableCellBlockSchema, TableRowBlockSchema, } from "../../../blocks";
import { BlockNodeType, IBlockSnapshot, native2YBlock, NativeBlockModel, YBlock } from "../../block-std";
import { SchemaManager } from "../../block-std/schema";
import { DocCRUD } from "../../doc/crud";
import { BlockModelGraph } from "../../doc/model-graph";
import { writeSnapshotsToYBlockMap } from "../../doc/snapshot-yblock";
import { isYArray, isYText } from "../../utils/yAbstractType";
import { TableCommandService } from "./table-command.service";
import { repairTableNow } from "./table-invariant-reconciler";
import { TableModelGrid } from "./table-model-grid";
import { collectUnreachableTableBlocks, pruneUnreachableTableBlocks, } from "./table-orphan-gc";

interface RealTableDocHarness {
    readonly yDoc: Y.Doc;
    readonly yBlockMap: Y.Map<YBlock>;
    readonly doc: BlockCraft.Doc;
    readonly crud: DocCRUD;
    readonly model: BlockModelGraph;
    readonly destroy: () => void;
}

function createRealTableDocHarness(initialRootSnapshot?: IBlockSnapshot, options: {
    readonly?: boolean;
    initialStateUpdate?: Uint8Array;
} = {}): RealTableDocHarness {
    const yDoc = new Y.Doc();
    const yBlockMap = yDoc.getMap<YBlock>("blocks");
    const schemas = new SchemaManager([
        RootBlockSchema,
        ParagraphBlockSchema,
        TableBlockSchema,
        TableRowBlockSchema,
        TableCellBlockSchema,
    ]);

    if (options.initialStateUpdate) {
        Y.applyUpdate(yDoc, options.initialStateUpdate, "remote-init");
    }
    else {
        const rootSnap: IBlockSnapshot = initialRootSnapshot ?? {
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            props: {},
            meta: {},
            children: [],
        };
        yDoc.transact(() => {
            writeSnapshotsToYBlockMap(yBlockMap, [rootSnap]);
        });
    }

    const afterInit$ = new Subject<any>();
    const onDestroy$ = new Subject<any>();
    const readonlySwitch$ = new BehaviorSubject<boolean>(options.readonly ?? false);

    const vm = {
        usesSparseRoot: false,
        _isSparsePlacementParent: () => false,
        isMounted: () => false,
        get: () => undefined,
        deleteByIds: () => { },
        destroy: () => { },
        insert: () => { },
        createComponentByYBlocks: () => ({}),
        retainComponentSubtree: () => { },
        retainRootChild: () => undefined,
        ensureRootChildComponent: () => undefined,
        applySparseRootChildrenDelta: () => { },
        _reconcileSparseRootChildren: () => { },
        _retainPlacementChild: () => { },
        _ensurePlacementChildComponent: () => { },
        _reconcileSparsePlacementChildren: () => { },
    };

    const doc: any = {
        rootId: "root",
        yDoc,
        yBlockMap,
        schemas,
        vm,
        config: { readonly: options.readonly ?? false },
        isInitialized: true,
        readonlySwitch$,
        get isReadonly() {
            return readonlySwitch$.value;
        },
        afterInit$,
        onDestroy$,
        afterInit: (fn: () => void) => {
            afterInit$.subscribe(fn);
        },
        onDestroy: (fn: () => void) => {
            onDestroy$.subscribe(fn);
        },
        ngZone: {
            run: <T>(fn: () => T) => fn(),
            runOutsideAngular: <T>(fn: () => T) => fn(),
        },
        logger: {
            warn: () => { },
            error: () => { },
            info: () => { },
            debug: () => { },
        },
        messageService: {
            warn: () => { },
            info: () => { },
            success: () => { },
            error: () => { },
        },
        readonlyManager: {
            isReadonly: () => false,
            containsReadonly: () => false,
            assertPropsWritable: () => { },
            assertInsertable: () => { },
            assertRemovable: () => { },
            assertMovable: () => { },
            assertTextWritable: () => { },
            assertUndoRedoWritable: () => { },
            runSystemRepair: <T>(fn: () => T) => fn(),
        },
        selection: {
            value: null,
            replay: () => { },
            selectOrSetCursorAtBlock: () => { },
            afterNextChange: () => { },
            restoreBookmark: () => { },
            createBookmark: () => null,
            recalculate: () => { },
            blur: () => { },
        },
        inputManger: {
            compositionSession: {
                isActive: false,
                shouldDeferPatch: () => false,
                deferPatch: () => { },
                handleBlocksDeleted: () => { },
            },
        },
        event: { status: { isComposing: false } },
        isEditable: () => false,
        getBlockById: () => {
            throw new Error("unmounted");
        },
    };

    const model = new BlockModelGraph(doc);
    doc.model = model;
    model.build("root");

    const crud = new DocCRUD(doc);
    doc.crud = crud;

    afterInit$.next({});

    return {
        yDoc,
        yBlockMap,
        doc,
        crud,
        model,
        destroy: () => {
            onDestroy$.next(true);
            onDestroy$.complete();
            afterInit$.complete();
            model.destroy();
            yDoc.destroy();
        },
    };
}

function flushMicrotasks(rounds = 4): Promise<void> {
    let chain = Promise.resolve();
    for (let i = 0; i < rounds; i++) {
        chain = chain.then(() => Promise.resolve());
    }
    return chain;
}

function createPopulatedTable(rows: number, cols: number): IBlockSnapshot {
    const values = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => `r${r}c${c}`));
    return TableBlockSchema.createSnapshot(rows, cols, values);
}

function getLiveCellText(doc: BlockCraft.Doc, cellId: string): string {
    const yCell = doc.crud.getYBlock(cellId);
    if (!(yCell instanceof Y.Map))
        return "";
    const children = yCell.get("children");
    if (!children || !isYArray(children))
        return "";
    return (children.toArray() as string[])
        .map(childId => {
        const yChild = doc.crud.getYBlock(childId);
        const yText = yChild instanceof Y.Map ? yChild.get("children") : null;
        return yText && isYText(yText) ? yText.toString() : "";
    })
        .join("|");
}

function collectAllVisibleTextTokens(doc: BlockCraft.Doc, tableId: string): string[] {
    const grid = TableModelGrid.fromLiveDoc(doc, tableId)!;
    const tokens: string[] = [];
    for (const master of grid.getAllMasters()) {
        const text = getLiveCellText(doc, master.id);
        if (text) {
            tokens.push(...text.split("|").filter(Boolean));
        }
    }
    return tokens.sort();
}

function assertAllTableInvariants(doc: BlockCraft.Doc, tableId: string, options: {
    requireZeroChildHidden?: boolean;
} = {}): TableModelGrid {
    const grid = TableModelGrid.fromLiveDoc(doc, tableId);
    expect(grid).not.toBeNull();
    expect(grid!.diagnostics).toEqual([]);
    expect(grid!.isValid).toBe(true);
    expect(grid!.rowCount).toBeGreaterThan(0);
    expect(grid!.columnCount).toBeGreaterThan(0);

    const yTable = doc.crud.getYBlock(tableId)!;
    const colWidths = (yTable.get("props") as Y.Map<any>).get("colWidths");
    expect(Array.isArray(colWidths)).toBe(true);
    expect(colWidths.length).toBe(grid!.columnCount);
    for (const width of colWidths) {
        expect(typeof width === "number" && Number.isFinite(width) && width > 0).toBe(true);
    }

    for (let r = 0; r < grid!.rowCount; r++) {
        for (let c = 0; c < grid!.columnCount; c++) {
            const cellId = grid!.getPhysicalCellIdAt(r, c)!;
            expect(cellId).toBeTruthy();
            const yCell = doc.crud.getYBlock(cellId)!;
            const yProps = yCell.get("props") as Y.Map<any>;
            const yChildren = yCell.get("children") as Y.Array<string>;

            if (yProps.has("rowspan")) {
                const rs = yProps.get("rowspan");
                expect(Number.isInteger(rs) && rs > 1).toBe(true);
            }
            if (yProps.has("colspan")) {
                const cs = yProps.get("colspan");
                expect(Number.isInteger(cs) && cs > 1).toBe(true);
            }

            if (yProps.get("display") === "none") {
                expect(yProps.has("rowspan")).toBe(false);
                expect(yProps.has("colspan")).toBe(false);
                if (options.requireZeroChildHidden !== false) {
                    expect(yChildren.length).toBe(0);
                }
            }
            else {
                expect(yProps.has("display")).toBe(false);
                expect(yChildren.length).toBeGreaterThanOrEqual(1);
            }
        }
    }
    return grid!;
}

function createSeededRandom(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 0x100000000;
    };
}

describe("Table Integrity (Commands, Normalizer, Reconciler, Orphan GC & Fuzz)", () => {
    it("deleteColumns on middle of colspan=3 never hides the adjacent visible column", () => {
        const tableSnap = createPopulatedTable(2, 4);
        const h = createRealTableDocHarness({
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            props: {},
            meta: {},
            children: [tableSnap],
        });
        try {
            TableCommandService.mergeCells(h.doc, tableSnap.id, [0, 0], [0, 2]);
            TableCommandService.deleteColumns(h.doc, tableSnap.id, 1, 1);

            const grid = assertAllTableInvariants(h.doc, tableSnap.id);
            expect(grid.columnCount).toBe(3);
            // Rightmost cell (originally r0c3, now at (0,2)) MUST remain visible with its text intact!
            const rightCellId = grid.getVisibleSourceCellIdAt(0, 2);
            expect(rightCellId).toBeTruthy();
            expect(getLiveCellText(h.doc, rightCellId!)).toBe("r0c3");

            const masterId = grid.getVisibleSourceCellIdAt(0, 0)!;
            expect(grid.getMaster(masterId)?.colspan).toBe(2);
        }
        finally {
            h.destroy();
        }
    });

    it("beheaded deleteColumns & deleteRows preserve master content and never leave 0-child heads", () => {
        const tableSnap = createPopulatedTable(3, 3);
        const h = createRealTableDocHarness({
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            props: {},
            meta: {},
            children: [tableSnap],
        });
        try {
            // Merge 2x2 at (0,0) covering (0,0)-(1,1)
            TableCommandService.mergeCells(h.doc, tableSnap.id, [0, 0], [1, 1]);
            assertAllTableInvariants(h.doc, tableSnap.id);

            // Delete column 0 (beheads the 2x2 merge -> surviving 2x1 merge at new (0,0))
            TableCommandService.deleteColumns(h.doc, tableSnap.id, 0, 1);
            let grid = assertAllTableInvariants(h.doc, tableSnap.id);
            expect(grid.columnCount).toBe(2);
            const colHeadId = grid.getVisibleSourceCellIdAt(0, 0)!;
            expect(grid.getMaster(colHeadId)?.rowspan).toBe(2);
            expect(grid.getMaster(colHeadId)?.colspan).toBe(1);
            expect(getLiveCellText(h.doc, colHeadId)).toContain("r0c0");
            expect(getLiveCellText(h.doc, colHeadId)).toContain("r1c1");

            // Delete row 0 (beheads the surviving 2x1 merge -> surviving 1x1 cell at new (0,0))
            TableCommandService.deleteRows(h.doc, tableSnap.id, 0, 1);
            grid = assertAllTableInvariants(h.doc, tableSnap.id);
            expect(grid.rowCount).toBe(2);
            const rowHeadId = grid.getVisibleSourceCellIdAt(0, 0)!;
            expect(grid.getMaster(rowHeadId)?.rowspan).toBe(1);
            expect(getLiveCellText(h.doc, rowHeadId)).toContain("r0c0");
            expect(getLiveCellText(h.doc, rowHeadId)).toContain("r1c1");
        }
        finally {
            h.destroy();
        }
    });

    it("mergeCells eliminates hidden placeholder paragraphs and drops redundant empty leading paragraph", () => {
        const tableSnap = TableBlockSchema.createSnapshot(2, 2, [
            ["", "B1"],
            ["", ""],
        ]);
        const h = createRealTableDocHarness({
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            props: {},
            meta: {},
            children: [tableSnap],
        });
        try {
            TableCommandService.mergeCells(h.doc, tableSnap.id, [0, 0], [1, 1]);
            const grid = assertAllTableInvariants(h.doc, tableSnap.id);
            const masterId = grid.getVisibleSourceCellIdAt(0, 0)!;
            expect(getLiveCellText(h.doc, masterId)).toBe("B1");
            expect((h.crud.getYBlock(masterId)!.get("children") as Y.Array<string>).length).toBe(1);

            // Unmerging restores visible cells with 1 paragraph each.
            TableCommandService.unmergeCell(h.doc, tableSnap.id, masterId);
            assertAllTableInvariants(h.doc, tableSnap.id);
        }
        finally {
            h.destroy();
        }
    });

    it("addColumn commits cells and colWidths in a single Undo step", () => {
        const tableSnap = createPopulatedTable(2, 2);
        const h = createRealTableDocHarness({
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            props: {},
            meta: {},
            children: [tableSnap],
        });
        try {
            h.crud.undoManager.stopCapturing();
            TableCommandService.addColumn(h.doc, tableSnap.id, 1);
            expect(assertAllTableInvariants(h.doc, tableSnap.id).columnCount).toBe(3);

            h.crud.undoManager.undo();
            const gridAfterUndo = assertAllTableInvariants(h.doc, tableSnap.id);
            expect(gridAfterUndo.columnCount).toBe(2);
        }
        finally {
            h.destroy();
        }
    });

    it("TableStructureNormalizer automatically repairs malformed local colWidths and non-canonical spans in same Undo item", () => {
        const tableSnap = createPopulatedTable(2, 3);
        const h = createRealTableDocHarness({
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            props: {},
            meta: {},
            children: [tableSnap],
        });
        try {
            // Simulate an external caller / Agent writing mismatched colWidths and rowspan: 1.
            const gridBefore = TableModelGrid.fromLiveDoc(h.doc, tableSnap.id)!;
            const cellId = gridBefore.getPhysicalCellIdAt(0, 0)!;

            h.crud.undoManager.stopCapturing();
            h.crud.transact(() => {
                h.crud.updateBlockProps(tableSnap.id, { colWidths: [200] });
                h.crud.updateBlockProps(cellId, { rowspan: 1, colspan: 99 });
            });

            const gridAfter = assertAllTableInvariants(h.doc, tableSnap.id);
            expect(gridAfter.columnCount).toBe(3);
            expect((h.crud.getYBlock(tableSnap.id)!.get("props") as Y.Map<any>).get("colWidths")).toEqual([200, 200, 200]);

            h.crud.undoManager.undo();
            const gridRestored = assertAllTableInvariants(h.doc, tableSnap.id);
            expect((h.crud.getYBlock(tableSnap.id)!.get("props") as Y.Map<any>).get("colWidths")).toEqual([100, 100, 100]);
            expect(gridRestored.getMaster(cellId)?.colspan).toBe(1);
        }
        finally {
            h.destroy();
        }
    });

    it("structural table commands bypass revision tracking ghosts when revisions are active", () => {
        const tableSnap = createPopulatedTable(2, 3);
        const h = createRealTableDocHarness({
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            props: {},
            meta: {},
            children: [tableSnap],
        });
        try {
            let tracking = true;
            const runWithoutTracking = vi.fn().mockName("runWithoutTracking").mockImplementation((fn: () => any) => {
                const prev = tracking;
                tracking = false;
                try {
                    return fn();
                }
                finally {
                    tracking = prev;
                }
            });
            (h.doc as any).revisions = {
                get isTracking() {
                    return tracking;
                },
                runWithoutTracking,
                recordBlockDeletion: vi.fn().mockName("recordBlockDeletion"),
                recordBlockInsertion: vi.fn().mockName("recordBlockInsertion"),
            };

            TableCommandService.deleteColumns(h.doc, tableSnap.id, 1, 1);
            expect(runWithoutTracking).toHaveBeenCalled();
            expect(assertAllTableInvariants(h.doc, tableSnap.id).columnCount).toBe(2);
        }
        finally {
            h.destroy();
        }
    });

    it("reconciles two peers deterministically after concurrent addRow x addColumn and overlapping merges without data loss", async () => {
        const tableSnap = createPopulatedTable(3, 3);
        const peerA = createRealTableDocHarness({
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            props: {},
            meta: {},
            children: [tableSnap],
        });
        const peerB = createRealTableDocHarness(undefined, {
            initialStateUpdate: Y.encodeStateAsUpdate(peerA.yDoc),
        });

        const syncPeers = async () => {
            for (let round = 0; round < 3; round++) {
                const updateA = Y.encodeStateAsUpdate(peerA.yDoc);
                const updateB = Y.encodeStateAsUpdate(peerB.yDoc);
                Y.applyUpdate(peerB.yDoc, updateA, "remote");
                Y.applyUpdate(peerA.yDoc, updateB, "remote");
                await flushMicrotasks(4);
            }
        };

        try {
            // Scenario 1: Concurrent addRow on Peer A x addColumn on Peer B
            TableCommandService.addRow(peerA.doc, tableSnap.id, 3);
            TableCommandService.addColumn(peerB.doc, tableSnap.id, 3);
            await syncPeers();

            const gridA1 = assertAllTableInvariants(peerA.doc, tableSnap.id);
            const gridB1 = assertAllTableInvariants(peerB.doc, tableSnap.id);
            expect(gridA1.rowCount).toBe(4);
            expect(gridB1.rowCount).toBe(4);
            expect(gridA1.columnCount).toBe(4);
            expect(gridB1.columnCount).toBe(4);

            // Scenario 2: Concurrent overlapping merges: A merges (0,0)-(0,1), B merges (0,1)-(1,1)
            TableCommandService.mergeCells(peerA.doc, tableSnap.id, [0, 0], [0, 1]);
            TableCommandService.mergeCells(peerB.doc, tableSnap.id, [0, 1], [1, 1]);
            await syncPeers();

            const gridA2 = assertAllTableInvariants(peerA.doc, tableSnap.id);
            const gridB2 = assertAllTableInvariants(peerB.doc, tableSnap.id);
            expect(gridA2.rowCount).toBe(gridB2.rowCount);
            expect(gridA2.columnCount).toBe(gridB2.columnCount);
            // Every non-empty token from r0c0, r0c1, r1c1 must survive on both peers!
            const tokensA = collectAllVisibleTextTokens(peerA.doc, tableSnap.id);
            const tokensB = collectAllVisibleTextTokens(peerB.doc, tableSnap.id);
            expect(tokensA).toEqual(tokensB);
            expect(tokensA).toContain("r0c0");
            expect(tokensA).toContain("r0c1");
            expect(tokensA).toContain("r1c1");
        }
        finally {
            peerA.destroy();
            peerB.destroy();
        }
    });

    it("does not dirty healthy legacy tables on cold load, while explicit repairTableNow strips legacy hidden empty paragraphs", async () => {
        const legacyTable = createPopulatedTable(2, 2);
        const rows = legacyTable.children as IBlockSnapshot[];
        const r0 = rows[0].children as IBlockSnapshot[];
        r0[0].props["colspan"] = 2;
        // Legacy hidden cell still carries an empty paragraph.
        r0[1].props["display"] = "none";
        r0[1].children = [{
                id: "legacy-empty-p",
                flavour: "paragraph",
                nodeType: BlockNodeType.editable,
                props: {},
                meta: {},
                children: [],
            }];

        const h = createRealTableDocHarness({
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            props: {},
            meta: {},
            children: [legacyTable],
        });
        try {
            let writeCount = 0;
            const onUpdate = () => { writeCount++; };
            h.yDoc.on("update", onUpdate);
            await flushMicrotasks(4);
            h.yDoc.off("update", onUpdate);

            // Healthy legacy doc must NOT be dirtied automatically on open.
            expect(writeCount).toBe(0);
            expect((h.crud.getYBlock(r0[1].id)!.get("children") as Y.Array<string>).length).toBe(1);

            // Explicit repair strips the redundant empty paragraph from the hidden cell.
            const res = repairTableNow(h.doc, legacyTable.id);
            expect(res.repaired).toBe(true);
            assertAllTableInvariants(h.doc, legacyTable.id, { requireZeroChildHidden: true });
        }
        finally {
            h.destroy();
        }
    });

    it("collects and explicitly prunes unreachable table orphans while protecting active undo history", () => {
        const tableSnap = createPopulatedTable(2, 2);
        const h = createRealTableDocHarness({
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            props: {},
            meta: {},
            children: [tableSnap],
        });
        try {
            // Inject an unreachable orphan cell + paragraph directly into yBlockMap (simulating concurrent delete x insert).
            const orphanParagraph = ParagraphBlockSchema.createSnapshot("ghost");
            const orphanCell = TableCellBlockSchema.createSnapshot();
            orphanCell.children = [orphanParagraph];
            h.yDoc.transact(() => {
                writeSnapshotsToYBlockMap(h.yBlockMap, [orphanCell]);
            }, "remote");

            const diag = collectUnreachableTableBlocks(h.doc);
            expect(diag.orphanCellIds).toEqual([orphanCell.id]);
            expect(diag.orphanDescendantIds).toEqual([orphanParagraph.id]);

            // Add a local edit so Undo stack is active -> default prune refuses.
            TableCommandService.addRow(h.doc, tableSnap.id, 2);
            const refused = pruneUnreachableTableBlocks(h.doc);
            expect(refused.pruned).toBe(false);
            expect(refused.skippedReason).toBe("history-active");
            expect(h.yBlockMap.has(orphanCell.id)).toBe(true);

            // Explicit force compaction prunes the unreachable orphans without harming live table.
            const pruned = pruneUnreachableTableBlocks(h.doc, { force: true });
            expect(pruned.pruned).toBe(true);
            expect(h.yBlockMap.has(orphanCell.id)).toBe(false);
            expect(h.yBlockMap.has(orphanParagraph.id)).toBe(false);
            assertAllTableInvariants(h.doc, tableSnap.id);
        }
        finally {
            h.destroy();
        }
    });

    it("preserves all 6 table invariants across a 1000-step deterministic Fuzz sequence with Undo/Redo", () => {
        const rand = createSeededRandom(20261215);
        const tableSnap = createPopulatedTable(4, 4);
        const h = createRealTableDocHarness({
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            props: {},
            meta: {},
            children: [tableSnap],
        });

        const randInt = (max: number) => Math.floor(rand() * max);

        try {
            for (let step = 0; step < 1000; step++) {
                const grid = TableModelGrid.fromLiveDoc(h.doc, tableSnap.id)!;
                const rCount = grid.rowCount;
                const cCount = grid.columnCount;
                const op = rand();

                h.crud.undoManager.stopCapturing();

                if (op < 0.14 && rCount < 10) {
                    TableCommandService.addRow(h.doc, tableSnap.id, randInt(rCount + 1));
                }
                else if (op < 0.28 && cCount < 8) {
                    TableCommandService.addColumn(h.doc, tableSnap.id, randInt(cCount + 1));
                }
                else if (op < 0.40 && rCount > 2) {
                    const start = randInt(rCount);
                    const count = 1 + randInt(Math.min(2, rCount - start));
                    if (count < rCount) {
                        TableCommandService.deleteRows(h.doc, tableSnap.id, start, count);
                    }
                }
                else if (op < 0.52 && cCount > 2) {
                    const start = randInt(cCount);
                    const count = 1 + randInt(Math.min(2, cCount - start));
                    if (count < cCount) {
                        TableCommandService.deleteColumns(h.doc, tableSnap.id, start, count);
                    }
                }
                else if (op < 0.68) {
                    const r1 = randInt(rCount);
                    const c1 = randInt(cCount);
                    const r2 = Math.min(rCount - 1, r1 + randInt(3));
                    const c2 = Math.min(cCount - 1, c1 + randInt(3));
                    TableCommandService.mergeCells(h.doc, tableSnap.id, [r1, c1], [r2, c2]);
                }
                else if (op < 0.78) {
                    const masters = grid.getAllMasters().filter(m => m.rowspan > 1 || m.colspan > 1);
                    if (masters.length > 0) {
                        const target = masters[randInt(masters.length)];
                        TableCommandService.unmergeCell(h.doc, tableSnap.id, target.id);
                    }
                }
                else if (op < 0.84 && rCount < 10) {
                    const rowIdx = randInt(rCount);
                    TableCommandService.duplicateRows(h.doc, tableSnap.id, [grid.rowIds[rowIdx]]);
                }
                else if (op < 0.90 && cCount < 8) {
                    const colIdx = randInt(cCount);
                    const cellId = grid.getPhysicalCellIdAt(0, colIdx);
                    if (cellId) {
                        TableCommandService.duplicateColumns(h.doc, tableSnap.id, [cellId], grid.rowIds[0]);
                    }
                }
                else if (op < 0.95) {
                    // Adversarial local raw prop corruption caught by TableStructureNormalizer.
                    const cellId = grid.getPhysicalCellIdAt(randInt(rCount), randInt(cCount));
                    if (cellId) {
                        h.crud.transact(() => {
                            h.crud.updateBlockProps(tableSnap.id, { colWidths: [90] });
                            h.crud.updateBlockProps(cellId, { rowspan: 1 });
                        });
                    }
                }
                else {
                    if (rand() < 0.65 && h.crud.undoManager.isCanUndo()) {
                        h.crud.undoManager.undo();
                    }
                    else if (h.crud.undoManager.isCanRedo()) {
                        h.crud.undoManager.redo();
                    }
                }

                assertAllTableInvariants(h.doc, tableSnap.id);
            }
        }
        finally {
            h.destroy();
        }
    });

    it("converges two peers to identical valid table grids across 30 rounds of concurrent CRDT mutations", async () => {
        const rand = createSeededRandom(987654321);
        const randInt = (max: number) => Math.floor(rand() * max);

        const tableSnap = createPopulatedTable(4, 4);
        const peerA = createRealTableDocHarness({
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            props: {},
            meta: {},
            children: [tableSnap],
        });
        const peerB = createRealTableDocHarness(undefined, {
            initialStateUpdate: Y.encodeStateAsUpdate(peerA.yDoc),
        });

        const randomOp = (doc: BlockCraft.Doc) => {
            const grid = TableModelGrid.fromLiveDoc(doc, tableSnap.id);
            if (!grid || !grid.isStructurallyUsable || !grid.rowCount || !grid.columnCount)
                return;
            const choice = rand();
            if (choice < 0.22 && grid.rowCount < 8) {
                TableCommandService.addRow(doc, tableSnap.id, randInt(grid.rowCount + 1));
            }
            else if (choice < 0.44 && grid.columnCount < 7) {
                TableCommandService.addColumn(doc, tableSnap.id, randInt(grid.columnCount + 1));
            }
            else if (choice < 0.62 && grid.rowCount > 2) {
                TableCommandService.deleteRows(doc, tableSnap.id, randInt(grid.rowCount), 1);
            }
            else if (choice < 0.80 && grid.columnCount > 2) {
                TableCommandService.deleteColumns(doc, tableSnap.id, randInt(grid.columnCount), 1);
            }
            else if (choice < 0.92) {
                const r1 = randInt(grid.rowCount);
                const c1 = randInt(grid.columnCount);
                const r2 = Math.min(grid.rowCount - 1, r1 + randInt(2));
                const c2 = Math.min(grid.columnCount - 1, c1 + randInt(2));
                TableCommandService.mergeCells(doc, tableSnap.id, [r1, c1], [r2, c2]);
            }
            else {
                const masters = grid.getAllMasters().filter(m => m.rowspan > 1 || m.colspan > 1);
                if (masters.length > 0) {
                    TableCommandService.unmergeCell(doc, tableSnap.id, masters[randInt(masters.length)].id);
                }
            }
        };

        try {
            for (let round = 0; round < 30; round++) {
                randomOp(peerA.doc);
                randomOp(peerB.doc);

                // Exchange updates & allow microtask reconcilers to converge.
                for (let sync = 0; sync < 4; sync++) {
                    const uA = Y.encodeStateAsUpdate(peerA.yDoc);
                    const uB = Y.encodeStateAsUpdate(peerB.yDoc);
                    Y.applyUpdate(peerB.yDoc, uA, "remote");
                    Y.applyUpdate(peerA.yDoc, uB, "remote");
                    await flushMicrotasks(4);
                }

                const gridA = assertAllTableInvariants(peerA.doc, tableSnap.id, {
                    requireZeroChildHidden: false,
                });
                const gridB = assertAllTableInvariants(peerB.doc, tableSnap.id, {
                    requireZeroChildHidden: false,
                });
                expect(gridA.rowCount).toBe(gridB.rowCount);
                expect(gridA.columnCount).toBe(gridB.columnCount);
                expect(gridA.getAllMasters().map(m => [m.coordinate, m.rowspan, m.colspan])).toEqual(gridB.getAllMasters().map(m => [m.coordinate, m.rowspan, m.colspan]));
            }
        }
        finally {
            peerA.destroy();
            peerB.destroy();
        }
    });
});
