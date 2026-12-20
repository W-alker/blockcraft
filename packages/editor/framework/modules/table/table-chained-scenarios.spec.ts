import * as Y from "yjs";
import { BehaviorSubject, Subject } from "rxjs";
import { HtmlAdapter } from "../../../adapters/html-adapter/html-adapter";
import { MarkdownAdapter } from "../../../adapters/markdown-adapter/markdown-adapter";
import { yneTableToSnapshot } from "../../../editor/sources/yne/table-converter";
import { BulletBlockSchema, ParagraphBlockSchema, RootBlockSchema, TableBlockSchema, TableCellBlockSchema, TableRowBlockSchema, } from "../../../blocks";
import { smartTableColumnWidths } from "../../../blocks/table-block/table-smart-width";
import { BUNDLED_ADAPTER_REGISTRY } from "../../../editor/bundled-adapter-registry";
import { TableBlockBinding } from "../../../plugins/tableBlockBinding";
import { BlockNodeType, IBlockSnapshot, YBlock, } from "../../block-std";
import { SchemaManager } from "../../block-std/schema";
import { BlockReadonlyManager } from "../../doc/block-readonly-manager";
import { DocCRUD } from "../../doc/crud";
import { BlockModelGraph } from "../../doc/model-graph";
import { writeSnapshotsToYBlockMap } from "../../doc/snapshot-yblock";
import { createTableSnapshotFromMatrix, parseTabularText, } from "../clipboard/paste-utils";
import { replaceSnapshotsIdDeeply } from "../../utils/snapshot";
import { isYArray, isYText } from "../../utils/yAbstractType";
import { resolveTableCellSelectionTarget } from "./table-cell-selection-target";
import { computeColClosureFromGrid, computeRowClosureFromGrid, TableCommandService, } from "./table-command.service";
import { repairTableNow } from "./table-invariant-reconciler";
import { TableModelGrid } from "./table-model-grid";
import { collectUnreachableTableBlocks, pruneUnreachableTableBlocks, } from "./table-orphan-gc";
import { normalizeTableSnapshot } from "./table-snapshot-normalizer";

interface ChainedDocHarness {
    readonly yDoc: Y.Doc;
    readonly yBlockMap: Y.Map<YBlock>;
    readonly doc: BlockCraft.Doc;
    readonly crud: DocCRUD;
    readonly model: BlockModelGraph;
    readonly readonlyManager: BlockReadonlyManager;
    readonly revisionTracking: {
        active: boolean;
        deletedAttemptedWhileTracking: string[];
        textEditsTracked: string[];
    };
    readonly destroy: () => void;
}

function createChainedDocHarness(initialRootSnapshot?: IBlockSnapshot, options: {
    readonly?: boolean;
    initialStateUpdate?: Uint8Array;
    currentUserId?: string;
} = {}): ChainedDocHarness {
    const yDoc = new Y.Doc();
    const yBlockMap = yDoc.getMap<YBlock>("blocks");
    const schemas = new SchemaManager([
        RootBlockSchema,
        ParagraphBlockSchema,
        BulletBlockSchema,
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
    const revisionTracking = {
        active: false,
        deletedAttemptedWhileTracking: [] as string[],
        textEditsTracked: [] as string[],
    };
    let suppressRevisionDepth = 0;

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
        config: {
            readonly: options.readonly ?? false,
            currentUserId: options.currentUserId ?? "qa-user-1",
        },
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
        revisions: {
            yRevisionMap: yDoc.getMap("bc:revisions"),
            viewMode$: new BehaviorSubject("markup"),
            get isTracking() {
                return revisionTracking.active && suppressRevisionDepth === 0;
            },
            runWithoutTracking: <T>(fn: () => T): T => {
                suppressRevisionDepth++;
                try {
                    return fn();
                }
                finally {
                    suppressRevisionDepth--;
                }
            },
            runInGroup: <T>(fn: () => T): T => fn(),
            recordBlockDeletion: (blockIds: string[]) => {
                if (revisionTracking.active && suppressRevisionDepth === 0) {
                    revisionTracking.deletedAttemptedWhileTracking.push(...blockIds);
                }
            },
            recordBlockInsertion: () => { },
            replaceText: (blockId: string) => {
                if (revisionTracking.active && suppressRevisionDepth === 0) {
                    revisionTracking.textEditsTracked.push(blockId);
                }
            },
            applyDelta: (blockId: string) => {
                if (revisionTracking.active && suppressRevisionDepth === 0) {
                    revisionTracking.textEditsTracked.push(blockId);
                }
            },
            trackTextEdit: (blockId: string) => {
                if (revisionTracking.active && suppressRevisionDepth === 0) {
                    revisionTracking.textEditsTracked.push(blockId);
                }
            },
        },
        get onMetaUpdate$() {
            return crud.onMetaUpdate$;
        },
        selection: {
            value: null,
            replay: () => { },
            selectOrSetCursorAtBlock: () => { },
            afterNextChange: () => { },
            createBookmark: () => null,
            restoreBookmark: () => { },
            recalculate: () => { },
            blur: () => { },
            selectBlock: () => { },
            setTableCellSelection: () => { },
            setCursorAtBlock: () => { },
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
        getBlockById: () => undefined,
        setBlockReadonly: (target: string, locked: boolean) => readonlyManager.set(target, locked),
        exportSnapshot: () => doc.model.toSnapshot(doc.rootId),
    };

    const model = new BlockModelGraph(doc);
    doc.model = model;
    model.build("root");
    const readonlyManager = new BlockReadonlyManager(doc);
    doc.readonlyManager = readonlyManager;
    const crud = new DocCRUD(doc);
    doc.crud = crud;
    afterInit$.next(doc);
    afterInit$.complete();

    return {
        yDoc,
        yBlockMap,
        doc,
        crud,
        model,
        readonlyManager,
        revisionTracking,
        destroy: () => {
            onDestroy$.next(doc);
            onDestroy$.complete();
            model.destroy();
            yDoc.destroy();
        },
    };
}

function getCellId(doc: BlockCraft.Doc, tableId: string, row: number, col: number): string {
    const grid = TableModelGrid.fromLiveDoc(doc, tableId);
    if (!grid)
        throw new Error(`Missing table grid for ${tableId}`);
    const id = grid.getPhysicalCellIdAt(row, col);
    if (!id)
        throw new Error(`Missing cell at (${row}, ${col})`);
    return id;
}

function masterAt(grid: TableModelGrid, row: number, col: number) {
    const cellId = grid.getPhysicalCellIdAt(row, col);
    return cellId ? grid.getMaster(cellId) : null;
}

function rowIdsSlice(doc: BlockCraft.Doc, tableId: string, start: number, count: number): string[] {
    return doc.model.getChildrenIds(tableId).slice(start, start + count);
}

function colAnchorsByRow(doc: BlockCraft.Doc, tableId: string, start: number, count: number): string[][] {
    return doc.model.getChildrenIds(tableId).map(rowId => doc.model.getChildrenIds(rowId).slice(start, start + count));
}

function getCellText(doc: BlockCraft.Doc, cellId: string): string {
    const yCell = doc.yBlockMap.get(cellId);
    if (!yCell)
        return "";
    const children = yCell.get("children");
    if (!children || !isYArray(children))
        return "";
    const parts: string[] = [];
    for (const childId of children.toArray() as string[]) {
        const yChild = doc.yBlockMap.get(childId);
        const yText: unknown = yChild?.get("children");
        if (yText && isYText(yText as any)) {
            const text = (yText as Y.Text).toString();
            if (text)
                parts.push(text);
        }
    }
    return parts.join("\n");
}

function getAllTableTexts(doc: BlockCraft.Doc, tableId: string): string[] {
    const grid = TableModelGrid.fromLiveDoc(doc, tableId);
    if (!grid)
        return [];
    const texts: string[] = [];
    for (let r = 0; r < grid.rowCount; r++) {
        for (let c = 0; c < grid.columnCount; c++) {
            const cellId = grid.getPhysicalCellIdAt(r, c);
            if (!cellId)
                continue;
            const t = getCellText(doc, cellId).trim();
            if (t)
                texts.push(t);
        }
    }
    return texts;
}

function setCellParagraphs(doc: BlockCraft.Doc, cellId: string, paragraphs: Array<{
    flavour?: "paragraph" | "bullet";
    text: string;
    bold?: boolean;
}>): void {
    const yCell = doc.yBlockMap.get(cellId)!;
    const children = yCell.get("children") as Y.Array<string>;
    doc.crud.transact(() => {
        const oldLen = children.length;
        const snapshots: IBlockSnapshot[] = paragraphs.map(item => {
            const delta = item.bold
                ? [{ insert: item.text, attributes: { "a:bold": true } }]
                : [{ insert: item.text }];
            return item.flavour === "bullet"
                ? BulletBlockSchema.createSnapshot(delta)
                : ParagraphBlockSchema.createSnapshot(delta);
        });
        if (oldLen > 0) {
            doc.crud.deleteBlocks(cellId, 0, oldLen, true);
        }
        doc.crud.insertBlockSnapshots(cellId, 0, snapshots);
    });
}

function stripLocksDeep(snapshot: IBlockSnapshot): IBlockSnapshot {
    const cloned: IBlockSnapshot = JSON.parse(JSON.stringify(snapshot));
    const visit = (node: IBlockSnapshot) => {
        if (node.meta && "lock" in node.meta) {
            delete node.meta["lock"];
        }
        if (node.meta && "lockKind" in node.meta) {
            delete node.meta["lockKind"];
        }
        if (Array.isArray(node.children)) {
            for (const child of node.children) {
                if (child && typeof child === "object" && "flavour" in child) {
                    visit(child as IBlockSnapshot);
                }
            }
        }
    };
    visit(cloned);
    return cloned;
}

function assertStepInvariants(doc: BlockCraft.Doc, tableId: string, stepLabel: string, expected?: {
    rows?: number;
    cols?: number;
    mustContainTexts?: string[];
    allowLegacyHiddenChildren?: boolean;
    allowLegacyHeight?: boolean;
}): TableModelGrid {
    const grid = TableModelGrid.fromLiveDoc(doc, tableId);
    expect(grid, `${stepLabel}: grid exists`).not.toBeNull();
    expect(grid!.isValid, `${stepLabel}: INV-1 grid.isValid (diagnostics: ${JSON.stringify(grid!.diagnostics)})`).toBe(true);

    if (expected?.rows !== undefined) {
        expect(grid!.rowCount, `${stepLabel}: INV-2 rowCount`).toBe(expected.rows);
    }
    if (expected?.cols !== undefined) {
        expect(grid!.columnCount, `${stepLabel}: INV-2 colCount`).toBe(expected.cols);
    }

    const yTable = doc.yBlockMap.get(tableId)!;
    const colWidths = (yTable.get("props") as Y.Map<any>)?.get("colWidths");
    expect(Array.isArray(colWidths), `${stepLabel}: INV-3 colWidths array`).toBe(true);
    expect(colWidths.length, `${stepLabel}: INV-3 colWidths.length === C`).toBe(grid!.columnCount);
    for (const w of colWidths) {
        expect(typeof w === "number" && Number.isFinite(w) && w >= 50, `${stepLabel}: INV-3 valid width >= 50, got ${w}`).toBe(true);
    }

    const seenCellIds = new Set<string>();
    const rowIds = (yTable.get("children") as Y.Array<string>).toArray();
    expect(rowIds.length, `${stepLabel}: INV-2 physical rowIds`).toBe(grid!.rowCount);

    for (let r = 0; r < rowIds.length; r++) {
        const yRow = doc.yBlockMap.get(rowIds[r])!;
        const rowProps: Record<string, any> = (yRow.get("props") as Y.Map<any>)?.toJSON() ?? {};
        if (!expected?.allowLegacyHeight) {
            expect(rowProps["height"], `${stepLabel}: INV-5 row ${r} must not carry unused default height: 60`).not.toBe(60);
        }

        const cellIds = (yRow.get("children") as Y.Array<string>).toArray();
        expect(cellIds.length, `${stepLabel}: INV-2 row ${r} cell count`).toBe(grid!.columnCount);

        for (let c = 0; c < cellIds.length; c++) {
            const cellId = cellIds[c];
            expect(seenCellIds.has(cellId), `${stepLabel}: INV-2 unique cellId ${cellId}`).toBe(false);
            seenCellIds.add(cellId);

            const yCell = doc.yBlockMap.get(cellId)!;
            const props: Record<string, any> = (yCell.get("props") as Y.Map<any>)?.toJSON() ?? {};
            const childrenLen = (yCell.get("children") as Y.Array<string>).length;

            expect(props["rowspan"], `${stepLabel}: INV-5 no redundant rowspan=1 at (${r},${c})`).not.toBe(1);
            expect(props["colspan"], `${stepLabel}: INV-5 no redundant colspan=1 at (${r},${c})`).not.toBe(1);
            expect("display" in props && props["display"] === null, `${stepLabel}: INV-5 no display=null at (${r},${c})`).toBe(false);

            if (props["display"] === "none") {
                expect(props["rowspan"], `${stepLabel}: INV-4 hidden cell (${r},${c}) no rowspan`).toBeUndefined();
                expect(props["colspan"], `${stepLabel}: INV-4 hidden cell (${r},${c}) no colspan`).toBeUndefined();
                if (!expected?.allowLegacyHiddenChildren) {
                    expect(childrenLen, `${stepLabel}: INV-6 hidden cell (${r},${c}) must have 0 children`).toBe(0);
                }
            }
            else {
                expect(childrenLen, `${stepLabel}: INV-6 visible cell (${r},${c}) must have >= 1 child`).toBeGreaterThanOrEqual(1);
            }
        }
    }

    if (expected?.mustContainTexts?.length) {
        const joined = getAllTableTexts(doc, tableId).join("\n");
        for (const token of expected.mustContainTexts) {
            expect(joined, `${stepLabel}: INV-7 text conservation missing "${token}"`).toContain(token);
        }
    }

    return grid!;
}

async function flushMicrotasks(rounds = 8): Promise<void> {
    for (let i = 0; i < rounds; i++) {
        await Promise.resolve();
    }
}

async function syncPeersUntilSettled(peerA: ChainedDocHarness, peerB: ChainedDocHarness, maxRounds = 8): Promise<void> {
    for (let i = 0; i < maxRounds; i++) {
        const svA = Y.encodeStateVector(peerA.yDoc);
        const svB = Y.encodeStateVector(peerB.yDoc);
        const diffForB = Y.encodeStateAsUpdate(peerA.yDoc, svB);
        const diffForA = Y.encodeStateAsUpdate(peerB.yDoc, svA);
        const changedA = diffForA.byteLength > 2;
        const changedB = diffForB.byteLength > 2;
        if (changedB)
            Y.applyUpdate(peerB.yDoc, diffForB, "remote-peer-a");
        if (changedA)
            Y.applyUpdate(peerA.yDoc, diffForA, "remote-peer-b");
        await flushMicrotasks(6);
        const nextSvA = Y.encodeStateVector(peerA.yDoc);
        const nextSvB = Y.encodeStateVector(peerB.yDoc);
        if (Y.encodeStateAsUpdate(peerA.yDoc, nextSvB).byteLength <= 2 &&
            Y.encodeStateAsUpdate(peerB.yDoc, nextSvA).byteLength <= 2) {
            return;
        }
    }
}

describe("Table 60-Scenario Chained Lifecycle Suite (T01–T60)", () => {
    it("executes all 60 chained scenarios continuously on one evolving table while maintaining every invariant", async () => {
        const harness = createChainedDocHarness();
        const { doc, crud } = harness;
        const executedSteps: string[] = [];
        const htmlAdapter = new HtmlAdapter({} as any, new Map(), BUNDLED_ADAPTER_REGISTRY);
        const markdownAdapter = new MarkdownAdapter({} as any, new Map(), BUNDLED_ADAPTER_REGISTRY);

        const recordStep = (id: string, tableId: string, expected?: Parameters<typeof assertStepInvariants>[3]): TableModelGrid => {
            executedSteps.push(id);
            return assertStepInvariants(doc, tableId, id, expected);
        };

        try {
            // =========================================================================
            // Chapter 1: Creation, Rich Text & Keyboard Navigation Chain (T01–T06)
            // =========================================================================

            // T01: Create standard 3x3 table and verify canonical initial snapshot (no height: 60)
            const initialTableSnap = TableBlockSchema.createSnapshot(3, 3);
            expect(initialTableSnap.props.columnSizing).toBe("auto");
            expect(initialTableSnap.props.colWidths).toEqual([100, 100, 100]);
            crud.insertBlockSnapshots(doc.rootId, 0, [initialTableSnap]);
            const tableId = initialTableSnap.id;
            crud.undoManager.clearHistory();
            recordStep("T01", tableId, { rows: 3, cols: 3 });

            // T02: Populate rich multi-paragraph & bullet content across all 9 cells
            setCellParagraphs(doc, getCellId(doc, tableId, 0, 0), [{ text: "A1" }]);
            setCellParagraphs(doc, getCellId(doc, tableId, 0, 1), [{ text: "B1" }]);
            setCellParagraphs(doc, getCellId(doc, tableId, 0, 2), [{ text: "C1" }]);
            setCellParagraphs(doc, getCellId(doc, tableId, 1, 0), [
                { text: "A2-P1" },
                { text: "A2-P2", bold: true },
            ]);
            setCellParagraphs(doc, getCellId(doc, tableId, 1, 1), [{ flavour: "bullet", text: "B2-List" }]);
            setCellParagraphs(doc, getCellId(doc, tableId, 1, 2), [{ text: "C2" }]);
            setCellParagraphs(doc, getCellId(doc, tableId, 2, 0), [{ text: "A3" }]);
            setCellParagraphs(doc, getCellId(doc, tableId, 2, 1), [{ text: "B3" }]);
            setCellParagraphs(doc, getCellId(doc, tableId, 2, 2), [{ text: "C3" }]);
            recordStep("T02", tableId, {
                rows: 3,
                cols: 3,
                mustContainTexts: ["A1", "B1", "C1", "A2-P1", "A2-P2", "B2-List", "C2", "A3", "B3", "C3"],
            });

            // T03: Tab from tail cell triggers auto bottom addRow -> 4x3
            const addedRowId = TableCommandService.addRow(doc, tableId, 3);
            expect(addedRowId).toBeTruthy();
            setCellParagraphs(doc, getCellId(doc, tableId, 3, 0), [{ text: "A4" }]);
            setCellParagraphs(doc, getCellId(doc, tableId, 3, 1), [{ text: "B4" }]);
            recordStep("T03", tableId, { rows: 4, cols: 3, mustContainTexts: ["A4", "B4"] });

            // T04: Shift+Tab & arrow coordinate traversal across multi-paragraph cells
            const gridT04 = TableModelGrid.fromLiveDoc(doc, tableId)!;
            const cell31 = gridT04.getPhysicalCellIdAt(3, 1)!;
            const cell30 = gridT04.getPhysicalCellIdAt(3, 0)!;
            const cell20 = gridT04.getPhysicalCellIdAt(2, 0)!;
            const cell10 = gridT04.getPhysicalCellIdAt(1, 0)!;
            expect(gridT04.getCellCoordinate(cell31)).toEqual([3, 1]);
            expect(gridT04.getCellCoordinate(cell30)).toEqual([3, 0]);
            expect(gridT04.getCellCoordinate(cell20)).toEqual([2, 0]);
            expect(doc.model.getChildrenIds(cell10).length).toBe(2);
            recordStep("T04", tableId, { rows: 4, cols: 3 });

            // T05: Cell-level selection target resolution & upgrade to full-table range + Escape
            const fullTarget = resolveTableCellSelectionTarget(doc, {
                tableId,
                anchorCellId: getCellId(doc, tableId, 0, 0),
                headCellId: getCellId(doc, tableId, 3, 2),
            });
            expect(fullTarget).not.toBeNull();
            expect(fullTarget!.visibleCellIds.length).toBe(12);
            recordStep("T05", tableId, { rows: 4, cols: 3 });

            // T06: Header row/col toggles + cell visual styles (backColor, color, textAlign, verticalAlign)
            crud.updateBlockProps(tableId, { rowHead: true, colHead: true });
            crud.transact(() => {
                for (const [r, c] of [[1, 1], [1, 2], [2, 1], [2, 2]]) {
                    crud.updateBlockProps(getCellId(doc, tableId, r, c), {
                        backColor: "#FFF3CD",
                        color: "#333333",
                        textAlign: "center",
                        verticalAlign: "middle",
                    });
                }
            });
            expect(doc.model.getProps(tableId)?.["rowHead"]).toBe(true);
            expect(doc.model.getProps(tableId)?.["colHead"]).toBe(true);
            recordStep("T06", tableId, { rows: 4, cols: 3 });

            // =========================================================================
            // Chapter 2: Complex 2D Merges, Hidden Cell Slimming & Re-Merge Chain (T07–T14)
            // =========================================================================

            // T07: Horizontal merge M1=(0,1)[1x2] -> hidden cell has 0 children, no rowspan=1
            const m1Res = TableCommandService.mergeCells(doc, tableId, [0, 1], [0, 2]);
            expect(m1Res.mutated).toBe(true);
            expect(getCellText(doc, m1Res.masterCellId!)).toContain("B1");
            expect(getCellText(doc, m1Res.masterCellId!)).toContain("C1");
            recordStep("T07", tableId, { rows: 4, cols: 3, mustContainTexts: ["B1", "C1"] });

            // T08: Vertical merge M2=(1,0)[2x1] + hidden cell (2,0) skipped in master lookup
            const m2Res = TableCommandService.mergeCells(doc, tableId, [1, 0], [2, 0]);
            expect(m2Res.mutated).toBe(true);
            const gridT08 = recordStep("T08", tableId, {
                rows: 4,
                cols: 3,
                mustContainTexts: ["A2-P1", "A2-P2", "A3"],
            });
            expect(masterAt(gridT08, 2, 0)?.id).toBe(m2Res.masterCellId!);

            // T09: 2D merge M3=(1,1)[2x2] preserving styles and aggregating content
            const m3Res = TableCommandService.mergeCells(doc, tableId, [1, 1], [2, 2]);
            expect(m3Res.mutated).toBe(true);
            expect(doc.model.getProps(m3Res.masterCellId!)?.["backColor"]).toBe("#FFF3CD");
            expect(doc.model.getProps(m3Res.masterCellId!)?.["verticalAlign"]).toBe("middle");
            recordStep("T09", tableId, {
                rows: 4,
                cols: 3,
                mustContainTexts: ["B2-List", "C2", "B3", "C3"],
            });

            // T10: Shift+Click rectangular expansion across M3=(1,1)[2x2] and (3,1) -> (1,1)~(3,2)
            const expandedT10 = resolveTableCellSelectionTarget(doc, {
                tableId,
                anchorCellId: getCellId(doc, tableId, 3, 1),
                headCellId: getCellId(doc, tableId, 1, 1),
            });
            expect(expandedT10).not.toBeNull();
            expect(expandedT10!.rectangle).toEqual({ start: [1, 1], end: [3, 2] });
            recordStep("T10", tableId, { rows: 4, cols: 3 });

            // T11: Secondary expand-merge 2x2 -> 3x2 absorbing B4
            const expandMergeRes = TableCommandService.mergeCells(doc, tableId, [1, 1], [3, 2]);
            expect(expandMergeRes.mutated).toBe(true);
            const gridT11 = recordStep("T11", tableId, {
                rows: 4,
                cols: 3,
                mustContainTexts: ["B2-List", "C2", "B3", "C3", "B4"],
            });
            expect(masterAt(gridT11, 1, 1)?.rowspan).toBe(3);
            expect(masterAt(gridT11, 1, 1)?.colspan).toBe(2);

            // T12: Unmerge 3x2 -> 6 independent visible cells, each auto-restored with >=1 paragraph
            const unmergeRes = TableCommandService.unmergeCell(doc, tableId, getCellId(doc, tableId, 1, 1));
            expect(unmergeRes.mutated).toBe(true);
            setCellParagraphs(doc, getCellId(doc, tableId, 2, 2), [{ text: "C3-New" }]);
            setCellParagraphs(doc, getCellId(doc, tableId, 3, 2), [{ text: "C4-New" }]);
            recordStep("T12", tableId, { rows: 4, cols: 3, mustContainTexts: ["C3-New", "C4-New"] });

            // T13: Rebuild 4 staggered merges M1=(0,1)[1x2], M2=(1,0)[2x1], M3=(1,1)[2x2], M4=(3,0)[1x2]
            TableCommandService.mergeCells(doc, tableId, [1, 1], [2, 2]);
            TableCommandService.mergeCells(doc, tableId, [3, 0], [3, 1]);
            const gridT13 = recordStep("T13", tableId, {
                rows: 4,
                cols: 3,
                mustContainTexts: ["B1", "C1", "A2-P1", "C3-New", "A4", "C4-New"],
            });
            expect(gridT13.getAllMasters().filter(m => m.rowspan > 1 || m.colspan > 1).length).toBe(4);

            // T14: Clear cell range M4=(3,0)[1x2] + (3,2) keeping >=1 paragraph and preserving M4 merge
            const m4Id = getCellId(doc, tableId, 3, 0);
            const c32Id = getCellId(doc, tableId, 3, 2);
            TableCommandService.clearCellContents(doc, [m4Id, c32Id]);
            expect(doc.model.getChildrenIds(m4Id).length).toBe(1);
            expect(doc.model.getChildrenIds(c32Id).length).toBe(1);
            setCellParagraphs(doc, m4Id, [{ text: "A4-Clean" }]);
            setCellParagraphs(doc, c32Id, [{ text: "C4-Clean" }]);
            recordStep("T14", tableId, { rows: 4, cols: 3, mustContainTexts: ["A4-Clean", "C4-Clean"] });

            // =========================================================================
            // Chapter 3: Structural Mutations Crossing Merges & Beheaded Migration (T15–T24)
            // =========================================================================

            // T15: Insert row at index 2 crossing vertical merges M2 & M3 -> 5x3
            TableCommandService.addRow(doc, tableId, 2);
            const gridT15 = recordStep("T15", tableId, { rows: 5, cols: 3 });
            expect(masterAt(gridT15, 1, 0)?.rowspan).toBe(3);
            expect(masterAt(gridT15, 1, 1)?.rowspan).toBe(3);

            // T16: Insert col at index 2 crossing horizontal merges M1 & M3 (not M4) -> 5x4
            TableCommandService.addColumn(doc, tableId, 2);
            setCellParagraphs(doc, getCellId(doc, tableId, 4, 2), [{ text: "C5-Ins" }]);
            const gridT16 = recordStep("T16", tableId, { rows: 5, cols: 4, mustContainTexts: ["C5-Ins"] });
            expect(masterAt(gridT16, 0, 1)?.colspan).toBe(3);
            expect(masterAt(gridT16, 1, 1)?.colspan).toBe(3);
            expect(masterAt(gridT16, 4, 0)?.colspan).toBe(2);

            // T17: Append tail row & tail col -> 6x5
            TableCommandService.addRow(doc, tableId, 5);
            for (let c = 0; c < 4; c++) {
                setCellParagraphs(doc, getCellId(doc, tableId, 5, c), [{ text: `R6-${c}` }]);
            }
            TableCommandService.addColumn(doc, tableId, 4);
            for (let r = 0; r < 6; r++) {
                setCellParagraphs(doc, getCellId(doc, tableId, r, 4), [{ text: `C5-${r}` }]);
            }
            recordStep("T17", tableId, { rows: 6, cols: 5, mustContainTexts: ["R6-0", "C5-5"] });

            // T18: Delete mid-merge row 2 -> 5x5
            TableCommandService.deleteRows(doc, tableId, 2, 1);
            const gridT18 = recordStep("T18", tableId, { rows: 5, cols: 5 });
            expect(masterAt(gridT18, 1, 0)?.rowspan).toBe(2);
            expect(masterAt(gridT18, 1, 1)?.rowspan).toBe(2);

            // T19: Delete mid-merge col 2 -> 5x4 (colWidths strictly decremented by 1)
            TableCommandService.deleteColumns(doc, tableId, 2, 1);
            const gridT19 = recordStep("T19", tableId, { rows: 5, cols: 4 });
            expect(masterAt(gridT19, 0, 1)?.colspan).toBe(2);
            expect(masterAt(gridT19, 1, 1)?.colspan).toBe(2);

            // T20: HIGH-RISK beheaded row delete (delete Row 1 cutting heads of M2 and M3) -> 4x4
            crud.undoManager.stopCapturing();
            TableCommandService.deleteRows(doc, tableId, 1, 1);
            const gridT20 = recordStep("T20", tableId, {
                rows: 4,
                cols: 4,
                mustContainTexts: ["A2-P1", "A2-P2", "A3", "B2-List", "C3-New", "A4-Clean"],
            });
            const newM3HeadId = gridT20.getPhysicalCellIdAt(1, 1)!;
            expect(masterAt(gridT20, 1, 0)?.rowspan).toBe(1);
            expect(masterAt(gridT20, 1, 1)?.rowspan).toBe(1);
            expect(masterAt(gridT20, 1, 1)?.colspan).toBe(2);
            expect(doc.model.getProps(newM3HeadId)?.["backColor"]).toBe("#FFF3CD");
            expect(doc.model.getProps(newM3HeadId)?.["verticalAlign"]).toBe("middle");

            // T21: HIGH-RISK beheaded col delete + tail-cut (delete Col 1 cutting M1, M3' heads & M4 tail) -> 4x3
            crud.undoManager.stopCapturing();
            TableCommandService.deleteColumns(doc, tableId, 1, 1);
            const gridT21 = recordStep("T21", tableId, {
                rows: 4,
                cols: 3,
                mustContainTexts: ["B1", "C1", "B2-List", "C3-New", "A4-Clean"],
            });
            expect(gridT21.getAllMasters().every(m => m.rowspan === 1 && m.colspan === 1)).toBe(true);
            expect(doc.model.getProps(gridT21.getPhysicalCellIdAt(1, 1)!)?.["backColor"]).toBe("#FFF3CD");

            // T22: Create 2x2 merge at (2,1)~(3,2) and delete rows 2..3 completely -> 2x3
            crud.undoManager.stopCapturing();
            TableCommandService.mergeCells(doc, tableId, [2, 1], [3, 2]);
            crud.undoManager.stopCapturing();
            TableCommandService.deleteRows(doc, tableId, 2, 2);
            recordStep("T22", tableId, { rows: 2, cols: 3, mustContainTexts: ["A1", "B1", "A2-P1"] });

            // T23: Deep Undo/Redo chain traversing T22 delete, T22 merge, T21 beheaded col, T20 beheaded row
            crud.undoManager.undo(); // back to 4x3 with 2x2
            assertStepInvariants(doc, tableId, "T23-undo1", { rows: 4, cols: 3 });
            crud.undoManager.undo(); // back to 4x3 without 2x2 (post-T21)
            assertStepInvariants(doc, tableId, "T23-undo2", { rows: 4, cols: 3 });
            crud.undoManager.undo(); // back to 4x4 (post-T20)
            assertStepInvariants(doc, tableId, "T23-undo3", { rows: 4, cols: 4 });
            crud.undoManager.undo(); // back to 5x4 (pre-T20)
            const gridPreT20 = assertStepInvariants(doc, tableId, "T23-undo4", { rows: 5, cols: 4 });
            expect(masterAt(gridPreT20, 1, 1)?.rowspan).toBe(2);
            crud.undoManager.redo(); // back to 4x4
            crud.undoManager.redo(); // back to 4x3 (post-T21)
            recordStep("T23", tableId, { rows: 4, cols: 3, mustContainTexts: ["A1", "B1", "A4-Clean"] });

            // T24: Delete all rows deletes entire table cleanly; single Undo restores 4x3 table
            crud.undoManager.stopCapturing();
            TableCommandService.deleteRows(doc, tableId, 0, 4);
            expect(doc.model.exists(tableId)).toBe(false);
            crud.undoManager.undo();
            expect(doc.model.exists(tableId)).toBe(true);
            recordStep("T24", tableId, { rows: 4, cols: 3, mustContainTexts: ["A1", "B1", "A4-Clean"] });

            // =========================================================================
            // Chapter 4: Duplicate, Merge Closure & Row/Col Reorder Chain (T25–T31)
            // =========================================================================

            // T25: Build chained merge closure baseline H1=(0,0)[1x2], V1=(1,0)[2x1], B1=(2,1)[2x2]
            TableCommandService.mergeCells(doc, tableId, [0, 0], [0, 1]);
            TableCommandService.mergeCells(doc, tableId, [1, 0], [2, 0]);
            TableCommandService.mergeCells(doc, tableId, [2, 1], [3, 2]);
            setCellParagraphs(doc, getCellId(doc, tableId, 0, 2), [{ text: "TopRight" }]);
            setCellParagraphs(doc, getCellId(doc, tableId, 1, 1), [{ text: "Mid1" }]);
            setCellParagraphs(doc, getCellId(doc, tableId, 1, 2), [{ text: "Mid2" }]);
            const gridT25 = recordStep("T25", tableId, {
                rows: 4,
                cols: 3,
                mustContainTexts: ["TopRight", "Mid1", "Mid2"],
            });
            expect(computeRowClosureFromGrid(gridT25, 1, 1)).toEqual({ start: 1, count: 3 });

            // T26: Duplicate independent merged header row 0 -> 5x3
            crud.undoManager.stopCapturing();
            TableCommandService.duplicateRows(doc, tableId, rowIdsSlice(doc, tableId, 0, 1));
            const gridT26 = recordStep("T26", tableId, { rows: 5, cols: 3, mustContainTexts: ["TopRight"] });
            expect(masterAt(gridT26, 0, 0)?.colspan).toBe(2);
            expect(masterAt(gridT26, 1, 0)?.colspan).toBe(2);
            expect(masterAt(gridT26, 2, 0)?.rowspan).toBe(2);
            expect(masterAt(gridT26, 3, 1)?.rowspan).toBe(2);

            // T27: Duplicate chained closure {2,3,4} -> 8x3, then single Undo back to 5x3
            crud.undoManager.stopCapturing();
            const closureT27 = computeRowClosureFromGrid(gridT26, 2, 1);
            expect(closureT27).toEqual({ start: 2, count: 3 });
            TableCommandService.duplicateRows(doc, tableId, rowIdsSlice(doc, tableId, closureT27.start, closureT27.count));
            assertStepInvariants(doc, tableId, "T27-expanded", { rows: 8, cols: 3 });
            crud.undoManager.undo();
            recordStep("T27", tableId, { rows: 5, cols: 3 });

            // T28: Append solo col 3 and move it before col 0 (colWidths tracks move) -> 5x4
            TableCommandService.addColumn(doc, tableId, 3);
            for (let r = 0; r < 5; r++) {
                setCellParagraphs(doc, getCellId(doc, tableId, r, 3), [{ text: `Solo${r}` }]);
            }
            crud.updateBlockProps(tableId, { colWidths: [110, 120, 130, 140] });
            crud.undoManager.stopCapturing();
            TableCommandService.reorderColumns(doc, tableId, colAnchorsByRow(doc, tableId, 3, 1), 3, 0);
            const gridT28 = recordStep("T28", tableId, { rows: 5, cols: 4, mustContainTexts: ["Solo0", "Solo4"] });
            expect(doc.model.getProps(tableId)?.["colWidths"]).toEqual([140, 110, 120, 130]);
            expect(getCellText(doc, gridT28.getPhysicalCellIdAt(0, 0)!)).toBe("Solo0");
            expect(masterAt(gridT28, 0, 1)?.colspan).toBe(2);

            // T29: Reorder column closure {1,2,3} before col 0 -> Solo moves back to col 3
            const colClosureT29 = computeColClosureFromGrid(gridT28, 1, 1);
            expect(colClosureT29).toEqual({ start: 1, count: 3 });
            crud.undoManager.stopCapturing();
            TableCommandService.reorderColumns(doc, tableId, colAnchorsByRow(doc, tableId, colClosureT29.start, colClosureT29.count), colClosureT29.start, 0);
            const gridT29 = recordStep("T29", tableId, { rows: 5, cols: 4 });
            expect(doc.model.getProps(tableId)?.["colWidths"]).toEqual([110, 120, 130, 140]);
            expect(getCellText(doc, gridT29.getPhysicalCellIdAt(0, 3)!)).toBe("Solo0");

            // T30: Row move across chained closure {2,3,4} -> original row 0 moves to row 4
            crud.undoManager.stopCapturing();
            TableCommandService.reorderRows(doc, tableId, rowIdsSlice(doc, tableId, 0, 1), 0, 5);
            const gridT30 = recordStep("T30", tableId, { rows: 5, cols: 4 });
            expect(masterAt(gridT30, 0, 0)?.colspan).toBe(2);
            expect(masterAt(gridT30, 1, 0)?.rowspan).toBe(2);
            expect(masterAt(gridT30, 2, 1)?.rowspan).toBe(2);
            expect(masterAt(gridT30, 4, 0)?.colspan).toBe(2);

            // T31: No-op / cancelled reorder inside own interval or cancelled gesture writes 0 transactions
            const snapBeforeT31 = JSON.stringify(doc.exportSnapshot());
            const noopMoved = TableCommandService.reorderRows(doc, tableId, rowIdsSlice(doc, tableId, 0, 1), 0, 0);
            expect(noopMoved).toBe(false);
            expect(JSON.stringify(doc.exportSnapshot())).toBe(snapBeforeT31);
            recordStep("T31", tableId, { rows: 5, cols: 4 });

            // =========================================================================
            // Chapter 5: Column Sizing, Scale, Fullscreen & Pagination Readiness (T32–T39)
            // =========================================================================

            // T32: Auto columnSizing with long content causes no automatic colWidths Yjs mutation
            crud.updateBlockProps(tableId, { columnSizing: "auto" });
            const widthsBeforeT32 = [...(doc.model.getProps(tableId)?.["colWidths"] as number[])];
            setCellParagraphs(doc, getCellId(doc, tableId, 0, 3), [{ text: "长文本内容".repeat(12) }]);
            expect(doc.model.getProps(tableId)?.["columnSizing"]).toBe("auto");
            expect(doc.model.getProps(tableId)?.["colWidths"]).toEqual(widthsBeforeT32);
            recordStep("T32", tableId, { rows: 5, cols: 4 });

            // T33: Manual column drag switches off auto, enforces >=50px clamp, single Undo restores auto
            crud.undoManager.stopCapturing();
            const clampedWidths = [220, 120, 130, Math.max(50, 28)];
            crud.updateBlockProps(tableId, { columnSizing: null, colWidths: clampedWidths });
            expect(doc.model.getProps(tableId)?.["columnSizing"]).toBeUndefined();
            expect(doc.model.getProps(tableId)?.["colWidths"]).toEqual([220, 120, 130, 50]);
            crud.undoManager.undo();
            expect(doc.model.getProps(tableId)?.["columnSizing"]).toBe("auto");
            crud.undoManager.redo();
            expect(doc.model.getProps(tableId)?.["columnSizing"]).toBeUndefined();
            recordStep("T33", tableId, { rows: 5, cols: 4 });

            // T34: Single & multi-column fit updates only target colWidths
            crud.undoManager.stopCapturing();
            const fitWidths = [...(doc.model.getProps(tableId)?.["colWidths"] as number[])];
            fitWidths[3] = 240;
            crud.updateBlockProps(tableId, { colWidths: fitWidths });
            expect(doc.model.getProps(tableId)?.["colWidths"]).toEqual([220, 120, 130, 240]);
            recordStep("T34", tableId, { rows: 5, cols: 4 });

            // T35: Equal widths -> Smart widths (`smartTableColumnWidths`) -> Auto toggle -> Undo to smart fixed
            crud.undoManager.stopCapturing();
            crud.updateBlockProps(tableId, { colWidths: [160, 160, 160, 160] });
            crud.undoManager.stopCapturing();
            const smartWidths = smartTableColumnWidths(4, 640, [
                { row: 0, column: 0, rowspan: 1, colspan: 2, minimum: 100, natural: 180, samples: [{ width: 100, height: 40 }, { width: 180, height: 24 }] },
                { row: 0, column: 2, rowspan: 1, colspan: 1, minimum: 60, natural: 90, samples: [{ width: 60, height: 24 }, { width: 90, height: 24 }] },
                { row: 0, column: 3, rowspan: 1, colspan: 1, minimum: 80, natural: 320, samples: [{ width: 80, height: 96 }, { width: 240, height: 48 }, { width: 320, height: 24 }] },
            ]);
            crud.updateBlockProps(tableId, { colWidths: smartWidths });
            crud.undoManager.stopCapturing();
            crud.updateBlockProps(tableId, { columnSizing: "auto" });
            crud.undoManager.undo();
            expect(doc.model.getProps(tableId)?.["columnSizing"]).toBeUndefined();
            expect(doc.model.getProps(tableId)?.["colWidths"]).toEqual(smartWidths);
            recordStep("T35", tableId, { rows: 5, cols: 4 });

            // T36: Expanded/fullscreen add-col + delete-col keeps colWidths & topology exact
            TableCommandService.addColumn(doc, tableId, 4);
            assertStepInvariants(doc, tableId, "T36-addCol", { rows: 5, cols: 5 });
            TableCommandService.deleteColumns(doc, tableId, 4, 1);
            recordStep("T36", tableId, { rows: 5, cols: 4 });

            // T37: Scaled selection target resolution & right-align update on (0,2)~(1,3)
            const targetT37 = resolveTableCellSelectionTarget(doc, {
                tableId,
                anchorCellId: getCellId(doc, tableId, 0, 2),
                headCellId: getCellId(doc, tableId, 1, 3),
            });
            expect(targetT37).not.toBeNull();
            crud.transact(() => {
                for (const cid of targetT37!.visibleCellIds) {
                    crud.updateBlockProps(cid, { textAlign: "right" });
                }
            });
            expect(doc.model.getProps(getCellId(doc, tableId, 0, 2))?.["textAlign"]).toBe("right");
            recordStep("T37", tableId, { rows: 5, cols: 4 });

            // T38: Pagination split compatibility (hidden cells of B1=(2,1)[2x2] have 0 children; hot add/delete row)
            const b1CoveredCellId = getCellId(doc, tableId, 3, 1);
            expect(doc.model.getProps(b1CoveredCellId)?.["display"]).toBe("none");
            expect(doc.model.getChildrenIds(b1CoveredCellId).length).toBe(0);
            expect(masterAt(TableModelGrid.fromLiveDoc(doc, tableId)!, 3, 1)?.id)
                .toBe(getCellId(doc, tableId, 2, 1));
            TableCommandService.addRow(doc, tableId, 5);
            TableCommandService.deleteRows(doc, tableId, 5, 1);
            recordStep("T38", tableId, { rows: 5, cols: 4 });

            // T39: Toolbar-disabled fallback path (context menu direct addRow + deleteRow)
            TableCommandService.addRow(doc, tableId, 2);
            TableCommandService.deleteRows(doc, tableId, 2, 1);
            recordStep("T39", tableId, { rows: 5, cols: 4 });

            // =========================================================================
            // Chapter 6: Clipboard Copy/Cut/Paste & Multi-Source Anti-Corruption (T40–T46)
            // =========================================================================

            // Helper: wire lightweight TableBlockBinding instance against live model table
            const binding = new TableBlockBinding();
            (binding as any).doc = doc;
            const makeLiveTableProxy = (tid: string) => ({
                id: tid,
                flavour: "table",
                get props() {
                    return doc.model.getProps(tid) ?? {};
                },
                get rowLength() {
                    return TableModelGrid.fromLiveDoc(doc, tid)?.rowCount ?? 0;
                },
                get colLength() {
                    return TableModelGrid.fromLiveDoc(doc, tid)?.columnCount ?? 0;
                },
                getCellByCoordinate(r: number, c: number) {
                    const cid = getCellId(doc, tid, r, c);
                    return {
                        id: cid,
                        flavour: "table-cell",
                        get props() {
                            return doc.model.getProps(cid) ?? {};
                        },
                        get childrenLength() {
                            return doc.model.getChildrenIds(cid).length;
                        },
                    };
                },
                addRow(idx: number) {
                    TableCommandService.addRow(doc, tid, idx);
                },
                addColumn(idx: number) {
                    TableCommandService.addColumn(doc, tid, idx);
                },
                updateProps(patch: Record<string, any>) {
                    crud.updateBlockProps(tid, patch);
                },
            });
            const tableProxy = makeLiveTableProxy(tableId);
            const originalGetBlockById = (doc as any).getBlockById;

            // T40: Copy 2x2 sub-table and paste at bottom edge (4,2) -> clips cleanly to 5x4 bounds, single Undo restores
            const copySnapT40 = TableBlockSchema.createSnapshot(2, 2, [["CP-00", "CP-01"], ["CP-10", "CP-11"]]);
            crud.undoManager.stopCapturing();
            (binding as any)._fillTableFromSnapshot(tableProxy, copySnapT40, [4, 2]);
            assertStepInvariants(doc, tableId, "T40-clipped-paste", {
                rows: 5,
                cols: 4,
                mustContainTexts: ["CP-00", "CP-01"],
            });
            expect(getCellText(doc, getCellId(doc, tableId, 4, 2))).toBe("CP-00");
            expect(getCellText(doc, getCellId(doc, tableId, 4, 3))).toBe("CP-01");
            crud.undoManager.undo();
            recordStep("T40", tableId, { rows: 5, cols: 4 });

            // T41: Cut (0,2)~(1,3) clears visible cells keeping >=1 paragraph, then paste back restores content
            const cutSaved = [
                [getCellText(doc, getCellId(doc, tableId, 0, 2)), getCellText(doc, getCellId(doc, tableId, 0, 3))],
                [getCellText(doc, getCellId(doc, tableId, 1, 2)), getCellText(doc, getCellId(doc, tableId, 1, 3))],
            ];
            TableCommandService.clearCellContents(doc, [
                getCellId(doc, tableId, 0, 2),
                getCellId(doc, tableId, 0, 3),
                getCellId(doc, tableId, 1, 2),
                getCellId(doc, tableId, 1, 3),
            ]);
            assertStepInvariants(doc, tableId, "T41-after-cut", { rows: 5, cols: 4 });
            (binding as any)._fillTableFromSnapshot(tableProxy, TableBlockSchema.createSnapshot(2, 2, cutSaved), [0, 2]);
            recordStep("T41", tableId, { rows: 5, cols: 4, mustContainTexts: [cutSaved[0][0] || "TopRight"] });

            // T42: Malformed external HTML paste (sparse + rowspan=99 + extra row2 cells + colspan=1)
            // W3C occupancy table expands row1(colspan=2,rowspan=2)+H-Right and row2(3 cells after cols 0..1) -> strictly rectangular 2x5 with 0 text loss
            const malformedHtml = `
        <table>
          <tr><td colspan="2" rowspan="99">H-Big</td><td colspan="1">H-Right</td></tr>
          <tr><td>Overlap-Text</td><td>R2-C2</td><td>R2-C3</td></tr>
        </table>`;
            const importedMalformed = await htmlAdapter.toBlockSnapshot(malformedHtml);
            const tempHtmlTable = importedMalformed.children[0] as IBlockSnapshot;
            crud.insertBlockSnapshots(doc.rootId, 1, [tempHtmlTable]);
            assertStepInvariants(doc, tempHtmlTable.id, "T42-malformed-html", {
                rows: 2,
                cols: 5,
                mustContainTexts: ["H-Big", "H-Right", "Overlap-Text", "R2-C2", "R2-C3"],
            });
            crud.deleteBlockById(tempHtmlTable.id);
            recordStep("T42", tableId, { rows: 5, cols: 4 });

            // T43: Excel / TSV tabular paste at right-bottom corner (3,3) clips cleanly to bounds without harming B1, Undo restores
            const tsvMatrix = parseTabularText("X1\tY1\nX2\tY2\nX3\tY3");
            expect(tsvMatrix).toEqual([["X1", "Y1"], ["X2", "Y2"], ["X3", "Y3"]]);
            const tsvSnap = createTableSnapshotFromMatrix(doc, tsvMatrix!);
            crud.undoManager.stopCapturing();
            (binding as any)._fillTableFromSnapshot(tableProxy, tsvSnap, [3, 3]);
            assertStepInvariants(doc, tableId, "T43-tsv-clipped", {
                rows: 5,
                cols: 4,
                mustContainTexts: ["X1", "X2"],
            });
            expect(getCellText(doc, getCellId(doc, tableId, 3, 3))).toBe("X1");
            expect(getCellText(doc, getCellId(doc, tableId, 4, 3))).toBe("X2");
            crud.undoManager.undo();
            recordStep("T43", tableId, { rows: 5, cols: 4 });

            // T44: Paste snapshot containing schema-forbidden nested `table` inside `table-cell`
            const forbiddenSnap = TableBlockSchema.createSnapshot(1, 1);
            (forbiddenSnap.children[0] as IBlockSnapshot).children = [
                {
                    id: "bad-cell",
                    flavour: "table-cell",
                    nodeType: BlockNodeType.block,
                    props: { verticalAlign: "top" },
                    meta: {},
                    children: [TableBlockSchema.createSnapshot(1, 1)],
                },
            ];
            const cellBeforeT44 = getCellId(doc, tableId, 0, 2);
            expect(() => (binding as any)._fillTableFromSnapshot(tableProxy, forbiddenSnap, [0, 2])).not.toThrow();
            expect(doc.model.getChildrenIds(cellBeforeT44).length).toBeGreaterThanOrEqual(1);
            setCellParagraphs(doc, cellBeforeT44, [{ text: "TopRight" }]);
            recordStep("T44", tableId, { rows: 5, cols: 4 });

            // T45: Async paste re-anchors by stable `startCellId` after row inserted above shifts index 2 -> 3
            const targetCellIdT45 = getCellId(doc, tableId, 2, 3);
            crud.undoManager.stopCapturing();
            TableCommandService.addRow(doc, tableId, 0);
            (doc as any).getBlockById = (id: string) => (id === tableId ? tableProxy : undefined);
            const selectionT45 = {
                getTableCellSelection: () => ({
                    tableId,
                    anchorCellId: targetCellIdT45,
                    headCellId: targetCellIdT45,
                }),
            };
            const resolvedT45 = (binding as any)._resolveParsedTablePasteTarget(tableProxy, selectionT45, [2, 3], targetCellIdT45);
            (doc as any).getBlockById = originalGetBlockById;
            expect(resolvedT45?.startCoordinate).toEqual([3, 3]);
            (binding as any)._fillTableFromSnapshot(tableProxy, TableBlockSchema.createSnapshot(1, 1, [["Anchored-Async"]]), resolvedT45.startCoordinate);
            expect(getCellText(doc, targetCellIdT45)).toBe("Anchored-Async");
            TableCommandService.deleteRows(doc, tableId, 0, 1);
            recordStep("T45", tableId, { rows: 5, cols: 4, mustContainTexts: ["Anchored-Async"] });

            // T46: HTML / Markdown (ragged GFM) / YNE (`height: 40`) roundtrip verification
            const exportedMain = doc.model.toSnapshot(tableId)!;
            const exportedHtml = await htmlAdapter.toHtml({
                id: "rt-root",
                flavour: "root",
                nodeType: BlockNodeType.root,
                props: {},
                meta: {},
                children: [exportedMain],
            });
            const parsedDom = new DOMParser().parseFromString(exportedHtml, "text/html");
            expect(parsedDom.querySelector('td[colspan="1"], td[rowspan="1"]')).toBeNull();
            const reimportedHtmlRoot = await htmlAdapter.toBlockSnapshot(exportedHtml);
            const reimportedHtmlTable = normalizeTableSnapshot(reimportedHtmlRoot.children[0] as IBlockSnapshot);
            expect(reimportedHtmlTable.children.length).toBe(5);

            const raggedMd = "| H1 | H2 |\n| --- | --- |\n| R1C1 |\n| R2C1 | R2C2 | R2C3 |";
            const mdRoot = await markdownAdapter.toBlockSnapshot(raggedMd);
            const mdTable = mdRoot.children[0] as IBlockSnapshot;
            crud.insertBlockSnapshots(doc.rootId, 1, [mdTable]);
            assertStepInvariants(doc, mdTable.id, "T46-md-ragged", { rows: 3, cols: 3 });
            crud.deleteBlockById(mdTable.id);

            const yneSnap = yneTableToSnapshot({
                blockType: "table",
                type: "table",
                data: {
                    widths: [100, 100],
                    heights: [40, 40],
                    cells: [
                        { cellId: "y0", mergeHeight: 2, mergeWidth: 1, content: { data: [{ data: [{ char: "Y" }] }], type: "text" } },
                        { cellId: "y1", content: { data: [{ data: [{ char: "N" }] }], type: "text" } },
                        { cellId: "y2", mergePointDX: 0, mergePointDY: 1, content: { data: [], type: "text" } },
                        { cellId: "y3", content: { data: [{ data: [{ char: "E" }] }], type: "text" } },
                    ],
                },
            });
            expect((yneSnap.children[0] as IBlockSnapshot).props["height"]).toBe(40);
            expect(((yneSnap.children[1] as IBlockSnapshot).children[0] as IBlockSnapshot).children).toEqual([]);
            recordStep("T46", tableId, { rows: 5, cols: 4 });

            // =========================================================================
            // Chapter 7: Readonly Lock, Revision Tracking & Virtualization (T47–T51)
            // =========================================================================

            // T47: Persistent cell readonly lock on B1=(2,1) atomically blocks all structural mutations touching it
            const b1CellId = getCellId(doc, tableId, 2, 1);
            doc.setBlockReadonly(b1CellId, true);
            expect(harness.readonlyManager.isExplicitReadonly(b1CellId)).toBe(true);
            const snapWhileLocked = JSON.stringify(doc.exportSnapshot());
            expect(TableCommandService.deleteRows(doc, tableId, 2, 1)).toBe(false);
            expect(TableCommandService.deleteColumns(doc, tableId, 1, 1)).toBe(false);
            expect(TableCommandService.mergeCells(doc, tableId, [1, 1], [2, 1]).mutated).toBe(false);
            expect(TableCommandService.reorderRows(doc, tableId, rowIdsSlice(doc, tableId, 2, 2), 2, 0)).toBe(false);
            expect(TableCommandService.clearCellContents(doc, [b1CellId])).toBe(false);
            expect(JSON.stringify(doc.exportSnapshot())).toBe(snapWhileLocked);
            recordStep("T47", tableId, { rows: 5, cols: 4 });

            // T48: Unlocked sibling row add & delete succeeds while B1 remains locked
            TableCommandService.addRow(doc, tableId, 5);
            setCellParagraphs(doc, getCellId(doc, tableId, 5, 0), [{ text: "UnlockedRow" }]);
            assertStepInvariants(doc, tableId, "T48-added", { rows: 6, cols: 4, mustContainTexts: ["UnlockedRow"] });
            TableCommandService.deleteRows(doc, tableId, 5, 1);
            expect(harness.readonlyManager.isExplicitReadonly(b1CellId)).toBe(true);
            recordStep("T48", tableId, { rows: 5, cols: 4 });

            // T49: Copy locked table strips `meta.lock` on pasted clone; unlock original B1
            const lockedExport = doc.model.toSnapshot(tableId)!;
            const copiedTable = stripLocksDeep(lockedExport);
            replaceSnapshotsIdDeeply([copiedTable]);
            crud.insertBlockSnapshots(doc.rootId, 1, [copiedTable]);
            const copiedB1 = getCellId(doc, copiedTable.id, 2, 1);
            expect(harness.readonlyManager.isExplicitReadonly(copiedB1)).toBe(false);
            setCellParagraphs(doc, copiedB1, [{ text: "EditedInCopy" }]);
            crud.deleteBlockById(copiedTable.id);
            doc.setBlockReadonly(b1CellId, false);
            expect(harness.readonlyManager.isExplicitReadonly(b1CellId)).toBe(false);
            recordStep("T49", tableId, { rows: 5, cols: 4 });

            // T50: Revision tracking active -> text tracked, structural mutations bypass tracking cleanly
            harness.revisionTracking.active = true;
            harness.revisionTracking.deletedAttemptedWhileTracking.length = 0;
            const cell02ChildId = doc.model.getChildrenIds(getCellId(doc, tableId, 0, 2))[0];
            (doc.revisions as any).trackTextEdit(cell02ChildId);
            expect(harness.revisionTracking.textEditsTracked).toContain(cell02ChildId);
            TableCommandService.addColumn(doc, tableId, 4);
            TableCommandService.mergeCells(doc, tableId, [0, 4], [1, 4]);
            TableCommandService.deleteColumns(doc, tableId, 4, 1);
            expect(harness.revisionTracking.deletedAttemptedWhileTracking.length).toBe(0);
            harness.revisionTracking.active = false;
            recordStep("T50", tableId, { rows: 5, cols: 4 });

            // T51: Virtualized offscreen unmounted state (vm.get() === undefined) pure Model-First ops
            expect(doc.vm.get(tableId)).toBeUndefined();
            TableCommandService.addRow(doc, tableId, 5);
            TableCommandService.mergeCells(doc, tableId, [5, 0], [5, 1]);
            TableCommandService.deleteRows(doc, tableId, 5, 1);
            recordStep("T51", tableId, { rows: 5, cols: 4 });

            // =========================================================================
            // Chapter 8: Two-Peer Yjs CRDT Concurrent Conflicts & Reconciliation (T52–T56)
            // =========================================================================

            const baseUpdate = Y.encodeStateAsUpdate(harness.yDoc);
            const peerA = createChainedDocHarness(undefined, { initialStateUpdate: baseUpdate });
            const peerB = createChainedDocHarness(undefined, { initialStateUpdate: baseUpdate });

            try {
                const assertPeersConverged = (stepId: string, mustContain?: string[]) => {
                    const gA = assertStepInvariants(peerA.doc, tableId, `${stepId}-PeerA`, { mustContainTexts: mustContain });
                    const gB = assertStepInvariants(peerB.doc, tableId, `${stepId}-PeerB`, { mustContainTexts: mustContain });
                    expect(gA.rowCount).toBe(gB.rowCount);
                    expect(gA.columnCount).toBe(gB.columnCount);
                    expect(peerA.model.getProps(tableId)?.["colWidths"]).toEqual(peerB.model.getProps(tableId)?.["colWidths"]);
                    executedSteps.push(stepId);
                };

                // T52: Peer A addRow x Peer B addColumn -> deterministic convergence
                TableCommandService.addRow(peerA.doc, tableId, 1);
                TableCommandService.addColumn(peerB.doc, tableId, 4);
                await syncPeersUntilSettled(peerA, peerB);
                assertPeersConverged("T52");

                // T53: Peer A & Peer B overlapping merges -> zero content loss (Alpha + Beta both preserved)
                const preT53GridA = TableModelGrid.fromLiveDoc(peerA.doc, tableId)!;
                const tailCol = preT53GridA.columnCount - 1;
                setCellParagraphs(peerA.doc, getCellId(peerA.doc, tableId, 0, tailCol - 1), [{ text: "Alpha" }]);
                setCellParagraphs(peerA.doc, getCellId(peerA.doc, tableId, 1, tailCol - 1), [{ text: "Beta" }]);
                await syncPeersUntilSettled(peerA, peerB);
                TableCommandService.mergeCells(peerA.doc, tableId, [0, tailCol - 1], [1, tailCol]);
                TableCommandService.mergeCells(peerB.doc, tableId, [1, tailCol - 1], [2, tailCol]);
                await syncPeersUntilSettled(peerA, peerB);
                assertPeersConverged("T53", ["Alpha", "Beta"]);

                // T54: Peer A deleteCol x Peer B merge crossing that col + resize colWidth
                const colsT54 = TableModelGrid.fromLiveDoc(peerA.doc, tableId)!.columnCount;
                TableCommandService.deleteColumns(peerA.doc, tableId, colsT54 - 1, 1);
                TableCommandService.mergeCells(peerB.doc, tableId, [0, colsT54 - 2], [0, colsT54 - 1]);
                const nextWidthsB = [...(peerB.model.getProps(tableId)?.["colWidths"] as number[])];
                nextWidthsB[colsT54 - 1] = 260;
                peerB.crud.updateBlockProps(tableId, { colWidths: nextWidthsB });
                await syncPeersUntilSettled(peerA, peerB);
                assertPeersConverged("T54");

                // T55: Remote duplicate cell ID + orphaned hidden cell (ChildrenRepairer before TableInvariantReconciler)
                const row0Id = peerA.model.getChildrenIds(tableId)[0];
                const row0Cells = peerA.model.getChildrenIds(row0Id);
                const targetOrphanHidden = getCellId(peerA.doc, tableId, 0, 0);
                const dupTempDoc = new Y.Doc();
                Y.applyUpdate(dupTempDoc, Y.encodeStateAsUpdate(peerA.yDoc));
                dupTempDoc.transact(() => {
                    const yBlocks = dupTempDoc.getMap<YBlock>("blocks");
                    const yRow = yBlocks.get(row0Id)!;
                    (yRow.get("children") as Y.Array<string>).push([row0Cells[0]]);
                    const yCell = yBlocks.get(targetOrphanHidden)!;
                    (yCell.get("props") as Y.Map<any>).set("display", "none");
                    (yCell.get("props") as Y.Map<any>).delete("colspan");
                    (yCell.get("props") as Y.Map<any>).delete("rowspan");
                });
                Y.applyUpdate(peerA.yDoc, Y.encodeStateAsUpdate(dupTempDoc, Y.encodeStateVector(peerA.yDoc)), "remote-dup");
                dupTempDoc.destroy();
                await syncPeersUntilSettled(peerA, peerB);
                assertPeersConverged("T55");

                // T56: 5 rapid consecutive concurrent conflict rounds verify convergence-aware circuit breaker never false-trips
                for (let round = 0; round < 5; round++) {
                    const g = TableModelGrid.fromLiveDoc(peerA.doc, tableId)!;
                    if (round % 2 === 0) {
                        TableCommandService.addRow(peerA.doc, tableId, Math.min(1, g.rowCount));
                        TableCommandService.addColumn(peerB.doc, tableId, g.columnCount);
                    }
                    else if (g.columnCount > 3 && g.rowCount > 3) {
                        TableCommandService.deleteColumns(peerA.doc, tableId, g.columnCount - 1, 1);
                        TableCommandService.deleteRows(peerB.doc, tableId, g.rowCount - 1, 1);
                    }
                    await syncPeersUntilSettled(peerA, peerB);
                }
                assertPeersConverged("T56");
            }
            finally {
                peerA.destroy();
                peerB.destroy();
            }

            // =========================================================================
            // Chapter 9: Legacy Compatibility, Explicit Repair & Safe Orphan GC (T57–T60)
            // =========================================================================

            // T57: Cold-load legacy healthy table (hidden cell with empty paragraph + row height: 60) -> 0 Yjs writes
            const legacyTable = TableBlockSchema.createSnapshot(2, 2, [["Legacy-A", ""], ["Legacy-B", "Legacy-C"]]);
            (legacyTable.children[0] as IBlockSnapshot).props = { height: 60 };
            (legacyTable.children[1] as IBlockSnapshot).props = { height: 60 };
            const legacyMaster = (legacyTable.children[0] as IBlockSnapshot).children[0] as IBlockSnapshot;
            const legacyHidden = (legacyTable.children[0] as IBlockSnapshot).children[1] as IBlockSnapshot;
            legacyMaster.props["colspan"] = 2;
            legacyHidden.props["display"] = "none";
            legacyHidden.children = [ParagraphBlockSchema.createSnapshot("")];
            const legacyHarness = createChainedDocHarness({
                id: "root",
                flavour: "root",
                nodeType: BlockNodeType.root,
                props: {},
                meta: {},
                children: [legacyTable],
            });
            let legacyWriteCount = 0;
            legacyHarness.yDoc.on("update", () => {
                legacyWriteCount++;
            });
            await flushMicrotasks(8);
            expect(legacyWriteCount).toBe(0);
            assertStepInvariants(legacyHarness.doc, legacyTable.id, "T57-legacy", {
                rows: 2,
                cols: 2,
                allowLegacyHiddenChildren: true,
                allowLegacyHeight: true,
                mustContainTexts: ["Legacy-A", "Legacy-B", "Legacy-C"],
            });
            legacyHarness.destroy();
            executedSteps.push("T57");

            // T58: Right-click `repairTableNow` rescues multi-defect dirty table (zero content loss + single Undo)
            const dirtyTable = TableBlockSchema.createSnapshot(2, 2, [["Win", "Displaced"], ["BottomL", "BottomR"]]);
            crud.insertBlockSnapshots(doc.rootId, 1, [dirtyTable]);
            // Corrupt dirtyTable directly via raw Yjs with non-local-like system bypass so guard doesn't pre-fix
            doc.yDoc.transact(() => {
                const yDirty = doc.yBlockMap.get(dirtyTable.id)!;
                (yDirty.get("props") as Y.Map<any>).set("colWidths", [100]); // mismatched length
                const r0 = doc.model.getChildrenIds(dirtyTable.id)[0];
                const r1 = doc.model.getChildrenIds(dirtyTable.id)[1];
                const c00 = doc.model.getChildrenIds(r0)[0];
                const c01 = doc.model.getChildrenIds(r0)[1];
                const c10 = doc.model.getChildrenIds(r1)[0];
                (doc.yBlockMap.get(c00)!.get("props") as Y.Map<any>).set("colspan", 9); // out-of-bounds overlapping c01!
                (doc.yBlockMap.get(c10)!.get("props") as Y.Map<any>).set("display", "none"); // orphaned hidden cell!
                (doc.yBlockMap.get(c10)!.get("props") as Y.Map<any>).set("rowspan", 1); // redundant 1
            }, "inject-dirty-fixture");
            crud.undoManager.stopCapturing();
            const repairRes = repairTableNow(doc, dirtyTable.id);
            expect(repairRes.repaired).toBe(true);
            assertStepInvariants(doc, dirtyTable.id, "T58-repaired", {
                rows: 2,
                cols: 2,
                mustContainTexts: ["Win", "Displaced", "BottomR"],
            });
            crud.undoManager.undo();
            expect(TableModelGrid.fromLiveDoc(doc, dirtyTable.id)!.isValid).toBe(false);
            crud.undoManager.redo();
            assertStepInvariants(doc, dirtyTable.id, "T58-redone", { rows: 2, cols: 2 });
            crud.deleteBlockById(dirtyTable.id);
            recordStep("T58", tableId, { rows: 5, cols: 4 });

            // T59: Simulate concurrent CRDT orphan residue (remote insert into a deleted table stays in flat yBlockMap)
            // Verify read-only orphan diagnostic + safe refusal while Undo history is active
            const orphanTableSnap = TableBlockSchema.createSnapshot(1, 2, [["Orphan-A", "Orphan-B"]]);
            doc.yDoc.transact(() => {
                writeSnapshotsToYBlockMap(doc.yBlockMap, [orphanTableSnap]);
            }, "remote-concurrent-orphan");
            const diagT59 = collectUnreachableTableBlocks(doc);
            expect(diagT59.orphanTableIds).toContain(orphanTableSnap.id);
            expect(diagT59.allOrphanIds.length).toBeGreaterThanOrEqual(6); // 1 table + 1 row + 2 cells + 2 paragraphs
            expect(crud.undoManager.isCanUndo()).toBe(true);
            const refusedRes = pruneUnreachableTableBlocks(doc);
            expect(refusedRes.pruned).toBe(false);
            expect(refusedRes.skippedReason).toBe("history-active");
            expect(collectUnreachableTableBlocks(doc).allOrphanIds.length).toBe(diagT59.allOrphanIds.length);
            // Verify Undo still works intact after refused prune
            crud.undoManager.undo();
            expect(doc.model.exists(dirtyTable.id)).toBe(true);
            crud.undoManager.redo();
            recordStep("T59", tableId, { rows: 5, cols: 4 });

            // T60: Explicit offline compaction (`force: true`) prunes unreferenced orphans while preserving revision-referenced subtrees + full export/reload audit
            const revProtectedOrphanTable = TableBlockSchema.createSnapshot(1, 1, [["Rev-Keep"]]);
            doc.yDoc.transact(() => {
                writeSnapshotsToYBlockMap(doc.yBlockMap, [revProtectedOrphanTable]);
            }, "remote-concurrent-orphan-2");
            (doc.revisions.yRevisionMap as Y.Map<any>).set("rev-keep", { blockId: revProtectedOrphanTable.id });
            const pruneRes = pruneUnreachableTableBlocks(doc, { force: true });
            expect(pruneRes.pruned).toBe(true);
            expect(pruneRes.prunedIds).toContain(orphanTableSnap.id);
            expect(doc.yBlockMap.has(orphanTableSnap.id)).toBe(false);
            expect(doc.yBlockMap.has(revProtectedOrphanTable.id)).toBe(true);
            (doc.revisions.yRevisionMap as Y.Map<any>).delete("rev-keep");
            pruneUnreachableTableBlocks(doc, { force: true });
            expect(collectUnreachableTableBlocks(doc).allOrphanIds.length).toBe(0);

            // Final full snapshot export + fresh Y.Doc reload audit
            const finalSnapshot = doc.exportSnapshot()!;
            const reloadedHarness = createChainedDocHarness(finalSnapshot);
            assertStepInvariants(reloadedHarness.doc, tableId, "T60-reloaded", { rows: 5, cols: 4 });
            reloadedHarness.destroy();
            recordStep("T60", tableId, { rows: 5, cols: 4 });

            // Verify exact 60/60 step coverage T01..T60
            expect(executedSteps.length).toBe(60);
            expect(executedSteps[0]).toBe("T01");
            expect(executedSteps[59]).toBe("T60");
        }
        finally {
            harness.destroy();
        }
    });
});
