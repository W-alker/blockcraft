import { TableBlockComponent } from "./table.block";
import { TableCellBlockComponent } from "./table-cell.block";
import { EditableBlockComponent } from "../../framework";
import { InlineRuntime } from "../../framework/block-std/inline/runtime/inline-runtime";
import { registerInlinePaginationAccess } from "../../framework/block-std/inline/runtime/inline-pagination-access";
import { BlockSelection } from "../../framework/modules/selection/blockSelection";
import { BehaviorSubject, Subject } from "rxjs";
import { isNativeInputTarget } from "../../framework/utils/node-search";

describe('TableBlockComponent interaction policy', () => {
    function setup(policy: Record<string, boolean>, readonly = false) {
        const table = Object.create(TableBlockComponent.prototype) as any;
        table.doc = { interaction: { policy: { plugins: { tableToolbar: policy } } } };
        Object.defineProperty(table, 'isReadonly', { value: readonly });
        table.edgeUi.isUiLive = () => true;
        table.edgeUi.hideMenu = vi.fn().mockName('hide');
        table.edgeUi.disposeToolbar = vi.fn().mockName('dispose');
        table._tableWrapperQuery = () => ({ nativeElement: { querySelector: vi.fn().mockName('measureTarget').mockReturnValue(null) } });
        Object.defineProperty(table, 'childrenIds', { value: ['row-1'] });
        Object.defineProperty(table, 'firstChildren', { value: { childrenIds: ['cell-1'] } });
        table.hostElement = document.createElement('div');
        table.edgeUi.scheduleRefresh = vi.fn().mockName('schedule');
        return table;
    }

    it('suppresses text-focus UI before querying geometry but allows explicit structural selections', () => {
        const table = setup({ enabled: true, textFocus: false });
        table._showTableMenu({ rowIndex: 0, colIndex: 0, selectionKind: 'cell' });
        expect(table.tableWrapper.nativeElement.querySelector).not.toHaveBeenCalled();
        expect(table.edgeUi.hideMenu).toHaveBeenCalledTimes(1);
        for (const selectionKind of ['cells', 'row', 'col']) {
            table._showTableMenu({ rowIndex: 0, colIndex: 0, selectionKind });
        }
        expect(table.tableWrapper.nativeElement.querySelector).not.toHaveBeenCalled();
        expect(table.edgeUi.scheduleRefresh).toHaveBeenCalledTimes(3);
    });

    for (const readonly of [false, true]) {
        it(`blocks all structure UI with the master switch or readonly (readonly=${readonly})`, () => {
            const table = setup({ enabled: readonly, textFocus: true }, readonly);
            for (const selectionKind of ['cell', 'cells', 'row', 'col']) {
                table._showTableMenu({ rowIndex: 0, colIndex: 0, selectionKind });
            }
            expect(table.tableWrapper.nativeElement.querySelector).not.toHaveBeenCalled();
            expect(table.edgeUi.hideMenu).toHaveBeenCalledTimes(4);
        });
    }

    it('rechecks policy before delayed overlay creation', () => {
        const table = setup({ enabled: false });
        table._tableMenu = { visible: true, selectionKind: 'row' };
        table.edgeUi.showMenuOverlay();
        expect(table.edgeUi.disposeToolbar).toHaveBeenCalledTimes(1);
    });
});

describe("TableBlockComponent selection UI sync", () => {
    it("clears a stale rectangle when selection moves into anchor cell text", () => {
        const table = Object.create(TableBlockComponent.prototype) as TableBlockComponent & any;
        const tableHost = document.createElement("div");
        const cell1Host = document.createElement("td");
        const cell2Host = document.createElement("td");
        const paragraphHost = document.createElement("div");

        cell1Host.setAttribute("data-block-id", "cell-1");
        cell2Host.setAttribute("data-block-id", "cell-2");
        cell1Host.classList.add("bc-table-cell-selected");
        cell2Host.classList.add("bc-table-cell-selected");
        cell1Host.appendChild(paragraphHost);
        tableHost.append(cell1Host, cell2Host);

        const cell1 = {
            id: "cell-1",
            flavour: "table-cell",
            parentId: "row-1",
            hostElement: cell1Host,
            getIndexOfParent: () => 0,
        };
        const cell2 = {
            id: "cell-2",
            flavour: "table-cell",
            parentId: "row-1",
            hostElement: cell2Host,
            getIndexOfParent: () => 1,
        };
        const paragraph = {
            id: "p-1",
            flavour: "paragraph",
            parentId: "cell-1",
            hostElement: paragraphHost,
            textLength: 1,
        };
        const blocks: Record<string, any> = {
            "cell-1": cell1,
            "cell-2": cell2,
            "p-1": paragraph,
        };

        table.hostElement = tableHost;
        Object.defineProperties(table, {
            id: { value: "table-1" },
            childrenIds: { value: ["row-1"] },
        });
        table.doc = {
            isReadonly: false,
            getBlockById: (id: string) => blocks[id],
        };
        table.changeDetectorRef = {
            markForCheck: vi.fn().mockName("markForCheck"),
        };
        table.cellSelection.projection._selectedCellSet = new Set([cell1, cell2]);
        table.cellSelection.activeCellsRange = {
            start: [0, 0],
            end: [0, 1],
            anchorId: "cell-1",
        };
        table._activeColRange = [-1, -1];
        table._activeRowRange = [-1, -1];
        table._showTableMenu = vi.fn().mockName("_showTableMenu");

        const selection = new BlockSelection({ blockId: "p-1", type: "text", offset: 1, block: paragraph } as any, { blockId: "p-1", type: "text", offset: 1, block: paragraph } as any, "p-1", id => blocks[id], () => 0);

        table.cellSelection.syncTableFocusUi(selection);

        expect(table.cellSelection.activeCellsRange).toBeNull();
        expect(table.cellSelection.projection._selectedCellSet.size).toBe(0);
        expect(cell1Host.classList.contains("bc-table-cell-selected")).toBe(false);
        expect(cell2Host.classList.contains("bc-table-cell-selected")).toBe(false);
        expect(table._showTableMenu).toHaveBeenCalledWith({
            rowIndex: 0,
            colIndex: 0,
            selectionKind: "cell",
        });
    });

    it("clears table focus UI when a model table-cell selection endpoint is stale", () => {
        const table = Object.create(TableBlockComponent.prototype) as TableBlockComponent & any;
        const tableHost = document.createElement("div");
        const staleCellHost = document.createElement("td");
        tableHost.appendChild(staleCellHost);

        const staleCell = {
            id: "cell-1",
            flavour: "table-cell",
            parentId: "row-1",
            hostElement: staleCellHost,
            getIndexOfParent: () => 0,
        };

        table.hostElement = tableHost;
        Object.defineProperties(table, {
            id: { value: "table-1" },
            childrenIds: { value: ["row-1"] },
        });
        table.doc = {
            isReadonly: false,
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(null),
        };
        table.cellSelection._suppressFocusSync = false;
        table._startSelectingCell = false;
        table.edgeUi.hideMenu = vi.fn().mockName("_hideTableMenu");
        table._clearSelected = vi.fn().mockName("_clearSelected");
        table.cellSelection.clearActiveRanges = vi.fn().mockName("_clearActiveRanges");
        table.cellSelection.activeCellsRange = {
            start: [0, 0],
            end: [0, 0],
            anchorId: "cell-1",
        };

        const selection = new BlockSelection({ blockId: "cell-1", type: "table-cell", tableId: "table-1", block: staleCell } as any, { blockId: "cell-1", type: "table-cell", tableId: "table-1", block: staleCell } as any, "table-1", () => staleCell as any, () => 0);

        table.cellSelection.syncTableFocusUi(selection);

        expect(table.edgeUi.hideMenu).toHaveBeenCalled();
        expect(table._clearSelected).toHaveBeenCalled();
        expect(table.cellSelection.clearActiveRanges).toHaveBeenCalled();
        expect(table.cellSelection.activeCellsRange).toBeNull();
    });

    it("syncs a model rectangle while painting only mounted cell components", () => {
        const table = Object.create(TableBlockComponent.prototype) as TableBlockComponent & any;
        const tableHost = document.createElement("div");
        const cells: Record<string, any> = {};
        const rows: Record<string, any> = {};
        const blocks: Record<string, any> = {};

        for (let r = 0; r < 2; r++) {
            const rowId = `row-${r}`;
            const rowChildren: string[] = [];
            rows[rowId] = {
                id: rowId,
                flavour: "table-row",
                childrenIds: rowChildren,
            };
            blocks[rowId] = rows[rowId];

            for (let c = 0; c < 3; c++) {
                const cellId = `cell-${r}-${c}`;
                const hostElement = document.createElement("td");
                hostElement.setAttribute("data-block-id", cellId);
                tableHost.appendChild(hostElement);
                rowChildren.push(cellId);
                cells[cellId] = {
                    id: cellId,
                    flavour: "table-cell",
                    parentId: rowId,
                    hostElement,
                    getIndexOfParent: () => c,
                };
                blocks[cellId] = cells[cellId];
            }
        }

        table.hostElement = tableHost;
        Object.defineProperties(table, {
            id: { value: "table-1" },
            childrenIds: { value: ["row-0", "row-1"] },
        });
        const parentIds: Record<string, string | null> = {
            "table-1": null,
            "row-0": "table-1",
            "row-1": "table-1",
        };
        Object.values(rows).forEach((row: any) => {
            row.childrenIds.forEach((cellId: string) => {
                parentIds[cellId] = row.id;
            });
        });
        table.doc = {
            isReadonly: false,
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation((id: string) => id === "cell-0-1" ? null : blocks[id]),
            vm: {
                isMounted: (id: string) => id !== "cell-0-1",
            },
            model: {
                getFlavour: (id: string) => {
                    if (id === "table-1")
                        return "table";
                    if (rows[id])
                        return "table-row";
                    return cells[id] ? "table-cell" : undefined;
                },
                getProps: (id: string) => id === "table-1"
                    ? { colWidths: [100, 100, 100] }
                    : {},
                getChildrenIds: (id: string) => {
                    if (id === "table-1")
                        return ["row-0", "row-1"];
                    return [...(rows[id]?.childrenIds ?? [])];
                },
                getParentId: (id: string) => parentIds[id] ?? null,
            },
        };
        table.changeDetectorRef = {
            markForCheck: vi.fn().mockName("markForCheck"),
        };
        table.cellSelection.projection._selectedCellSet = new Set();
        table.cellSelection.activeCellsRange = null;
        table._activeColRange = [-1, -1];
        table._activeRowRange = [-1, -1];
        table._showTableMenu = vi.fn().mockName("_showTableMenu");
        table.confirmSelection = vi.fn().mockName("confirmSelection").mockImplementation((start: number[], end: number[]) => ({
            start,
            end,
        }));

        const selection = new BlockSelection({ blockId: "cell-0-0", type: "table-cell", tableId: "table-1", block: cells["cell-0-0"] } as any, { blockId: "cell-1-2", type: "table-cell", tableId: "table-1", block: cells["cell-1-2"] } as any, "table-1", id => blocks[id], (a, b) => blocks[a].hostElement.compareDocumentPosition(blocks[b].hostElement));

        table.cellSelection.syncTableFocusUi(selection);

        expect(table.confirmSelection).not.toHaveBeenCalled();
        expect(table.cellSelection.activeCellsRange).toEqual({
            start: [0, 0],
            end: [1, 2],
            anchorId: "cell-0-0",
        });
        expect(table.cellSelection.projection._selectedCellSet.size).toBe(5);
        expect(table.doc.getBlockById).not.toHaveBeenCalledWith("cell-0-1");
        expect(table._showTableMenu).toHaveBeenCalledWith({
            rowIndex: 0,
            rowCount: 2,
            colIndex: 0,
            colCount: 3,
            selectionKind: "cells",
        });
    });

    it("keeps column-bar selection model-owned without resampling the DOM", () => {
        const table = Object.create(TableBlockComponent.prototype) as TableBlockComponent & any;
        const firstCell = { id: "cell-0-1", props: {} };
        const selectedCells = [firstCell, { id: "cell-1-1", props: {} }];
        const selection = { anchor: { blockId: firstCell.id } };

        Object.defineProperties(table, {
            firstChildren: {
                value: {
                    getChildrenByIndex: vi.fn().mockName("getChildrenByIndex").mockReturnValue(firstCell),
                },
            },
            rowLength: { value: 2 },
            colLength: { value: 3 },
        });
        table._activeRowRange = [-1, -1];
        table._activeColRange = [-1, -1];
        table._clearSelected = vi.fn().mockName("_clearSelected");
        table._showTableMenu = vi.fn().mockName("_showTableMenu");
        table.selectCell = vi.fn().mockName("selectCell");
        table.getCellsMatrixByCoordinates = vi.fn().mockName("getCellsMatrixByCoordinates").mockReturnValue([
            [selectedCells[0]],
            [selectedCells[1]],
        ]);
        table.rowBarComponent = {
            selectedRange: [-1, -1],
            visibleHandleIndex: null,
            changeDetectionRef: { markForCheck: vi.fn().mockName("rowMarkForCheck") },
        };
        table.colBarComponent = {
            selectedRange: [-1, -1],
            visibleHandleIndex: null,
            changeDetectionRef: { markForCheck: vi.fn().mockName("colMarkForCheck") },
        };
        table.doc = {
            selection: {
                value: selection,
                selectBlock: vi.fn().mockName("selectBlock"),
                recalculate: vi.fn().mockName("recalculate"),
            },
        };

        table.onColBarSelected([1, 1]);

        expect(table.doc.selection.selectBlock).toHaveBeenCalledTimes(1);

        expect(table.doc.selection.selectBlock).toHaveBeenCalledWith(firstCell);
        expect(table.doc.selection.recalculate).not.toHaveBeenCalled();
        expect(table.selectCell).toHaveBeenCalledTimes(2);
        expect(table._showTableMenu).toHaveBeenCalledWith({
            rowIndex: 0,
            rowCount: 2,
            colIndex: 1,
            colCount: 1,
            selectionKind: "col",
        });
    });

    it("keeps row-bar selection model-owned without resampling the DOM", () => {
        const table = Object.create(TableBlockComponent.prototype) as TableBlockComponent & any;
        const firstCell = { id: "cell-1-0", props: {} };
        const selectedCells = [firstCell, { id: "cell-1-1", props: {} }, { id: "cell-1-2", props: {} }];
        const row = {
            getChildrenByIndex: vi.fn().mockName("getChildrenByIndex").mockReturnValue(firstCell),
        };

        table.getChildrenByIndex = vi.fn().mockName("getChildrenByIndex").mockReturnValue(row);
        Object.defineProperties(table, {
            rowLength: { value: 3 },
            colLength: { value: 3 },
        });
        table._activeRowRange = [-1, -1];
        table._activeColRange = [-1, -1];
        table._clearSelected = vi.fn().mockName("_clearSelected");
        table._showTableMenu = vi.fn().mockName("_showTableMenu");
        table.selectCell = vi.fn().mockName("selectCell");
        table.getCellsMatrixByCoordinates = vi.fn().mockName("getCellsMatrixByCoordinates").mockReturnValue([
            selectedCells,
        ]);
        table.rowBarComponent = {
            selectedRange: [-1, -1],
            visibleHandleIndex: null,
            changeDetectionRef: { markForCheck: vi.fn().mockName("rowMarkForCheck") },
        };
        table.colBarComponent = {
            selectedRange: [-1, -1],
            visibleHandleIndex: null,
            changeDetectionRef: { markForCheck: vi.fn().mockName("colMarkForCheck") },
        };
        table.doc = {
            selection: {
                selectBlock: vi.fn().mockName("selectBlock"),
                recalculate: vi.fn().mockName("recalculate"),
            },
        };

        table.onRowBarSelected([1, 1]);

        expect(table.doc.selection.selectBlock).toHaveBeenCalledTimes(1);

        expect(table.doc.selection.selectBlock).toHaveBeenCalledWith(firstCell);
        expect(table.doc.selection.recalculate).not.toHaveBeenCalled();
        expect(table.selectCell).toHaveBeenCalledTimes(3);
        expect(table._showTableMenu).toHaveBeenCalledWith({
            rowIndex: 1,
            rowCount: 1,
            colIndex: 0,
            colCount: 3,
            selectionKind: "row",
        });
    });

    it("refreshes table menu state from the canonical model selection", () => {
        const table = Object.create(TableBlockComponent.prototype) as TableBlockComponent & any;
        const selection = { anchor: { blockId: "cell-1" } };
        table.doc = {
            selection: {
                value: selection,
                recalculate: vi.fn().mockName("recalculate"),
            },
        };
        table._isGone = () => false;
        table.cellSelection.syncTableFocusUi = vi.fn().mockName("_syncTableFocusUi");

        table.refreshTableMenuFromSelection();

        expect(table.cellSelection.syncTableFocusUi).toHaveBeenCalledTimes(1);

        expect(table.cellSelection.syncTableFocusUi).toHaveBeenCalledWith(selection);
        expect(table.doc.selection.recalculate).not.toHaveBeenCalled();
    });

    it("ignores a delayed table menu refresh after the component is gone", () => {
        const table = Object.create(TableBlockComponent.prototype) as TableBlockComponent & any;
        table.doc = { selection: { value: { anchor: { blockId: "cell-1" } } } };
        table._isGone = () => true;
        table.cellSelection.syncTableFocusUi = vi.fn().mockName("_syncTableFocusUi");

        table.refreshTableMenuFromSelection();

        expect(table.cellSelection.syncTableFocusUi).not.toHaveBeenCalled();
    });

    it("drops a delayed table menu overlay after the table leaves the model graph", () => {
        const table = Object.create(TableBlockComponent.prototype) as TableBlockComponent & any;
        const host = document.createElement("div");
        document.body.appendChild(host);
        table.hostElement = host;
        Object.defineProperty(table, "id", { value: "table-1" });
        const readonlyLookup = vi.fn().mockName("isReadonly").mockImplementation(() => {
            throw new Error("stale readonly lookup");
        });
        table.doc = {
            model: { exists: vi.fn().mockName("exists").mockReturnValue(false) },
            readonlyManager: { isReadonly: readonlyLookup },
        };
        table.edgeUi.disposeToolbar = vi.fn().mockName("_disposeToolbar");

        table.edgeUi.showMenuOverlay();

        expect(table.doc.model.exists).toHaveBeenCalledTimes(1);

        expect(table.doc.model.exists).toHaveBeenCalledWith("table-1");
        expect(readonlyLookup).not.toHaveBeenCalled();
        expect(table.edgeUi.disposeToolbar).toHaveBeenCalledTimes(1);
        host.remove();
    });
});

describe("TableBlockComponent edge UI frame lifecycle", () => {
    it('coalesces geometry refreshes and cancels pending work on disposal', () => {
        const table = Object.create(TableBlockComponent.prototype) as any;
        table.doc = { overlayService: {} };
        table._isGone = () => false;
        table.edgeUi._edgeFrame = null;
        table.edgeUi._closeEdges$ = new Subject<void>();
        table._refreshEdgeControls = vi.fn().mockName('refresh');
        const request = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(42);
        const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockReturnValue(undefined);
        table._scheduleEdgeControls();
        table._scheduleEdgeControls();
        expect(request).toHaveBeenCalledTimes(1);
        const callback = vi.mocked(request).mock.lastCall![0];
        callback(1);
        expect(table._refreshEdgeControls).toHaveBeenCalledTimes(1);
        table._scheduleEdgeControls();
        table._disposeEdges();
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(cancel).toHaveBeenCalledWith(42);
        expect(table.edgeUi._edgeFrame).toBeNull();
    });
});

describe("TableBlockComponent column resize", () => {
    function createResizeHarness(colWidths = [120, 140]) {
        const table = Object.create(TableBlockComponent.prototype) as TableBlockComponent & any;
        const host = document.createElement("div");
        const wrapper = document.createElement("div");
        const nativeTable = document.createElement("table");
        const colGroup = document.createElement("colgroup");
        const cols = colWidths.map(() => document.createElement("col"));
        const tbody = document.createElement("tbody");
        const row = document.createElement("tr");
        const cell = document.createElement("td");
        const resizeBar = document.createElement("div");
        const resizeGuide = document.createElement("div");
        resizeGuide.className = "bar";
        resizeBar.appendChild(resizeGuide);
        resizeBar.setAttribute("data-bc-native-input", "");
        cell.dataset["blockId"] = "cell-1";
        row.appendChild(cell);
        tbody.appendChild(row);
        cols.forEach(col => colGroup.appendChild(col));
        nativeTable.append(colGroup, tbody);
        wrapper.append(nativeTable, resizeBar);
        host.appendChild(wrapper);
        document.body.appendChild(host);

        wrapper.getBoundingClientRect = () => new DOMRect(10, 20, 300, 220);
        nativeTable.getBoundingClientRect = () => new DOMRect(10, 30, 260, 200);
        cell.getBoundingClientRect = () => new DOMRect(10, 30, 120, 60);

        const onDestroy$ = new Subject<void>();
        table.hostElement = host;
        table.doc = {
            readonlyManager: {
                isReadonly: vi.fn().mockName("isReadonly").mockReturnValue(false),
            },
            ngZone: { runOutsideAngular: (run: () => void) => run() },
        };
        table.hoveringCell = {
            id: "cell-1",
            hostElement: cell,
            props: { colspan: 1 },
            getIndexOfParent: () => 0,
        };
        table._tableWrapperQuery = () => ({ nativeElement: wrapper });
        table._colResizeBarQuery = () => ({ nativeElement: resizeBar });
        table.columnSizing._columnResizeHandleAnchor = {
            cellId: "cell-1",
            boundaryCell: cell,
        };
        table.resizingCol$ = new BehaviorSubject(false);
        table.onDestroy$ = onDestroy$;
        table.colBarComponent = {
            colWidths: [...colWidths],
            changeDetectionRef: { markForCheck: vi.fn().mockName("markForCheck") },
        };
        Object.defineProperty(table, "props", { value: { colWidths: [...colWidths] } });
        table.updateProps = vi.fn().mockName("updateProps");
        table.columnSizing.normalizeHorizontalScroll = vi.fn().mockName("_normalizeHorizontalScroll");

        return {
            table,
            host,
            cell,
            resizeBar,
            cols,
            onDestroy$,
            destroy: () => {
                table._finishColumnResize(false);
                onDestroy$.next();
                onDestroy$.complete();
                host.remove();
            },
        };
    }

    it("does not start a column resize for a readonly table", () => {
        const table = Object.create(TableBlockComponent.prototype) as TableBlockComponent & any;
        const host = document.createElement("div");
        const nativeTable = document.createElement("table");
        const colGroup = document.createElement("colgroup");
        const col = document.createElement("col");
        colGroup.appendChild(col);
        nativeTable.appendChild(colGroup);
        host.appendChild(nativeTable);

        table.hostElement = host;
        table.doc = {
            readonlyManager: {
                isReadonly: vi.fn().mockName("isReadonly").mockReturnValue(true),
            },
        };
        table.hoveringCell = {
            props: { colspan: 1 },
            getIndexOfParent: () => 0,
        };
        Object.defineProperty(table, "props", { value: { colWidths: [120] } });
        table.resizingCol$ = new BehaviorSubject(false);
        const resizeState = vi.spyOn(table.resizingCol$, "next");
        table.colBarComponent = {
            colWidths: [120],
            changeDetectionRef: { markForCheck: vi.fn().mockName("markForCheck") },
        };
        table.updateProps = vi.fn().mockName("updateProps");
        table.columnSizing.normalizeHorizontalScroll = vi.fn().mockName("_normalizeHorizontalScroll");

        const event = new MouseEvent("mousedown", {
            bubbles: true,
            cancelable: true,
            clientX: 120,
        });
        const stopPropagation = vi.spyOn(event, "stopPropagation");

        table.onColResizerMousedown(event);
        document.dispatchEvent(new MouseEvent("mouseup", {
            button: 0,
            bubbles: true,
        }));

        expect(event.defaultPrevented).toBe(true);
        expect(stopPropagation).toHaveBeenCalled();
        expect(resizeState).not.toHaveBeenCalled();
        expect(table.updateProps).not.toHaveBeenCalled();
        expect(col.style.width).toBe("");
    });

    it("isolates the resize handle from root selection and mouse controls", () => {
        const harness = createResizeHarness();
        harness.table.cellSelection.clearSelectionUiState = vi.fn().mockName("_clearSelectionUiState");
        harness.table._isInsideCellFlowMask = vi.fn().mockName("_isInsideCellFlowMask").mockReturnValue(true);
        harness.table._getTableModelGrid = vi.fn().mockName("_getTableModelGrid").mockReturnValue({ getSpan: () => ({ start: [0, 0], end: [0, 0] }) });

        try {
            expect(isNativeInputTarget(harness.resizeBar)).toBe(true);
            harness.host.addEventListener("mousedown", event => {
                harness.table._handleNativeMouseDown(event);
            }, { capture: true, once: true });
            harness.resizeBar.dispatchEvent(new MouseEvent("mousedown", {
                button: 0,
                bubbles: true,
                cancelable: true,
            }));

            expect(harness.table.cellSelection.clearSelectionUiState).not.toHaveBeenCalled();
            expect(harness.table.cellSelection.pendingStart).toBeFalsy();
            expect(harness.table._isInsideCellFlowMask).not.toHaveBeenCalled();
            expect(document.body.querySelector("[data-bc-table-col-resize-preview]")).not.toBeNull();
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        }
        finally {
            harness.destroy();
        }
    });

    it("starts resize when Safari hit-tests the boundary as the table cell", () => {
        const harness = createResizeHarness();
        harness.table.cellSelection.clearSelectionUiState = vi.fn().mockName("_clearSelectionUiState");
        harness.table._isInsideCellFlowMask = vi.fn().mockName("_isInsideCellFlowMask").mockReturnValue(true);
        harness.table._getTableModelGrid = vi.fn().mockName("_getTableModelGrid").mockReturnValue({ getSpan: () => ({ start: [0, 0], end: [0, 0] }) });

        try {
            harness.host.addEventListener("mousedown", event => {
                harness.table._handleNativeMouseDown(event);
            }, { capture: true, once: true });
            // The handle owns x=118..130, but WebKit reports the td as event.target.
            harness.cell.dispatchEvent(new MouseEvent("mousedown", {
                button: 0,
                bubbles: true,
                cancelable: true,
                clientX: 128,
                clientY: 40,
            }));

            expect(harness.table.cellSelection.clearSelectionUiState).not.toHaveBeenCalled();
            expect(harness.table.cellSelection.pendingStart).toBeFalsy();
            expect(harness.table._isInsideCellFlowMask).not.toHaveBeenCalled();
            expect(document.body.querySelector("[data-bc-table-col-resize-preview]")).not.toBeNull();
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        }
        finally {
            harness.destroy();
        }
    });

    it("resolves Safari's exact boundary hit back to the cell on the left", () => {
        const harness = createResizeHarness();
        const rightCell = document.createElement("td");
        rightCell.dataset["blockId"] = "cell-2";
        rightCell.getBoundingClientRect = () => new DOMRect(130, 30, 120, 60);
        harness.cell.parentElement!.appendChild(rightCell);
        // Reproduce a cold/fallback hit before the overlay anchor has been
        // positioned: the exact separator pixel was assigned to the right cell.
        harness.table.columnSizing._columnResizeHandleAnchor = null;
        const elementFromPoint = vi.spyOn(document, "elementFromPoint").mockImplementation((x: number) => x < 130 ? harness.cell : rightCell);

        try {
            const anchor = harness.table._resolveColumnResizePointerAnchor({
                target: rightCell,
                button: 0,
                clientX: 130,
                clientY: 40,
            } as unknown as MouseEvent);

            expect(elementFromPoint).toHaveBeenCalledWith(126, 40);
            expect(anchor).toEqual({ cellId: "cell-1", boundaryCell: harness.cell });
        }
        finally {
            harness.destroy();
        }
    });

    it("starts from the handle DOM anchor without hover state and commits one width", () => {
        const harness = createResizeHarness();
        const gridAtStart = { getSpan: () => ({ start: [0, 0], end: [0, 0] }) };
        const gridAtCommit = { getSpan: () => ({ start: [0, 1], end: [0, 1] }) };
        harness.table._getTableModelGrid = vi.fn().mockName("_getTableModelGrid").mockReturnValueOnce(gridAtStart).mockReturnValueOnce(gridAtCommit);
        // Pagination/Angular projection can reset transient hover state before
        // mousedown. The handle's actual cell DOM remains the gesture source.
        harness.table.hoveringCell = null;

        try {
            harness.table.onColResizerMousedown(new MouseEvent("mousedown", {
                button: 0,
                bubbles: true,
                cancelable: true,
                clientX: 130,
            }));

            const previewLine = document.body.querySelector<HTMLElement>("[data-bc-table-col-resize-preview]");
            expect(previewLine).not.toBeNull();
            expect(previewLine!.style.transform).toBe("translate3d(129px, 0px, 0px)");
            expect(harness.host.contains(previewLine)).toBe(false);

            // Move past wrapper.right (310px). A wrapper-local guide would be
            // clipped here, which made rightward last-column resize look inert.
            document.dispatchEvent(new MouseEvent("mousemove", {
                bubbles: true,
                cancelable: true,
                clientX: 360,
            }));

            expect(previewLine!.style.transform).toBe("translate3d(359px, 0px, 0px)");
            expect(harness.cols.every(col => col.style.width === "")).toBe(true);
            expect(harness.table.colBarComponent.colWidths).toEqual([120, 140]);
            expect(harness.table.updateProps).not.toHaveBeenCalled();

            document.dispatchEvent(new MouseEvent("mouseup", {
                button: 0,
                bubbles: true,
                cancelable: true,
                clientX: 360,
            }));

            // The stable cell anchor moved to column 1 during the gesture, so the
            // one final write follows that model column instead of the stale index 0.
            expect(harness.table.updateProps).toHaveBeenCalledTimes(1);

            // The stable cell anchor moved to column 1 during the gesture, so the
            // one final write follows that model column instead of the stale index 0.
            expect(harness.table.updateProps).toHaveBeenCalledWith({
                colWidths: [120, 350],
            });
            expect(harness.table.columnSizing.normalizeHorizontalScroll).toHaveBeenCalledTimes(1);
            expect(previewLine!.isConnected).toBe(false);
            expect(harness.table.resizingCol$.value).toBe(false);
        }
        finally {
            harness.destroy();
        }
    });

    it("repairs a stale overlay anchor on idle mousemove when hover id did not change", () => {
        const harness = createResizeHarness();
        const hoveringCell = harness.table.hoveringCell;
        harness.table.columnSizing._columnResizeHandleAnchor = null;
        harness.resizeBar.classList.remove("is-visible");
        harness.table._isInsideCellFlowMask = vi.fn().mockName("_isInsideCellFlowMask").mockReturnValue(false);

        try {
            const move = {
                target: harness.cell,
                clientX: 129,
                clientY: 40,
                buttons: 0,
            } as unknown as MouseEvent;
            harness.table._handleIdleCellMouseMove(move);

            expect(harness.table.hoveringCell).toBe(hoveringCell);
            expect(harness.resizeBar.parentElement).toBe(harness.table.tableWrapper.nativeElement);
            expect(harness.table.columnSizing._columnResizeHandleAnchor).toEqual({
                cellId: "cell-1",
                boundaryCell: harness.cell,
            });
            expect(harness.resizeBar.classList.contains("is-visible")).toBe(true);
            expect(harness.resizeBar.style.left).toBe("114px");

            // Same-cell movement stays on the layout-free identity fast path.
            harness.table._isInsideCellFlowMask.mockClear();
            harness.table._handleIdleCellMouseMove(move);
            expect(harness.table._isInsideCellFlowMask).not.toHaveBeenCalled();
        }
        finally {
            harness.destroy();
        }
    });

    it("keeps the last-column resize hit target inside the table wrapper", () => {
        const harness = createResizeHarness();
        // wrapper: x=10..310; the hovered cell ends exactly at the wrapper's
        // right edge. Centring a 12px hit target there used to place it at x=304
        // and expand the scroller by the remaining 6px.
        harness.cell.getBoundingClientRect = () => new DOMRect(190, 30, 120, 60);

        try {
            harness.table._positionColumnResizeHandle("cell-1", harness.cell);

            expect(harness.resizeBar.style.left).toBe("288px");
            expect(Number.parseFloat(harness.resizeBar.style.left) + 12).toBe(300);
            expect((harness.resizeBar.firstElementChild as HTMLElement).style.left)
                .toBe("100%");
            expect((harness.resizeBar.firstElementChild as HTMLElement).style.transform)
                .toBe("translateX(-100%)");
            expect(harness.resizeBar.classList.contains("is-visible")).toBe(true);
            expect(harness.table.columnSizing._columnResizeHandleAnchor).toEqual({
                cellId: "cell-1",
                boundaryCell: harness.cell,
            });

            harness.cell.getBoundingClientRect = () => new DOMRect(10, 30, 120, 60);
            harness.table._positionColumnResizeHandle("cell-1", harness.cell);
            expect((harness.resizeBar.firstElementChild as HTMLElement).style.left)
                .toBe("");
            expect((harness.resizeBar.firstElementChild as HTMLElement).style.transform)
                .toBe("");
        }
        finally {
            harness.destroy();
        }
    });

    it("maps a paginated continuation handle back to the master model cell", () => {
        const harness = createResizeHarness();
        harness.cell.setAttribute("data-bc-pagination-master-cell-id", "master-cell");
        harness.table._positionColumnResizeHandle("master-cell", harness.cell);
        const grid = {
            getSpan: vi.fn().mockName("getSpan").mockImplementation((id: string) => id === "master-cell"
                ? { start: [0, 0], end: [0, 0] }
                : null),
        };
        harness.table._getTableModelGrid = vi.fn().mockName("_getTableModelGrid").mockReturnValue(grid);

        try {
            harness.table.onColResizerMousedown(new MouseEvent("mousedown", {
                button: 0,
                cancelable: true,
                clientX: 130,
            }));

            expect(grid.getSpan).toHaveBeenCalledWith("master-cell");
            expect(document.body.querySelector("[data-bc-table-col-resize-preview]")).not.toBeNull();

            window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
            expect(harness.table.updateProps).not.toHaveBeenCalled();
        }
        finally {
            harness.destroy();
        }
    });

    it("resolves a merged-cell resize boundary without building the full table grid", () => {
        const harness = createResizeHarness([120, 140, 160]);
        Object.defineProperty(harness.table, "id", { value: "table-1" });
        harness.table.doc.model = {
            getParentId: (id: string) => ({
                "cell-1": "row-1",
                "row-1": "table-1",
            } as Record<string, string>)[id] ?? null,
            getChildrenIds: (id: string) => id === "row-1"
                ? ["cell-1", "cell-covered", "cell-3"]
                : [],
            getFlavour: (id: string) => id === "row-1"
                ? "table-row"
                : id === "cell-1"
                    ? "table-cell"
                    : undefined,
            getProps: (id: string) => id === "cell-1" ? { colspan: 2 } : {},
        };
        harness.table._getTableModelGrid = vi.fn().mockName("_getTableModelGrid").mockImplementation(() => {
            throw new Error("a distant legacy merge makes the strict grid invalid");
        });

        try {
            harness.table.onColResizerMousedown(new MouseEvent("mousedown", {
                button: 0,
                cancelable: true,
                clientX: 130,
            }));

            expect(harness.table._getTableModelGrid).not.toHaveBeenCalled();
            expect(document.body.querySelector("[data-bc-table-col-resize-preview]")).not.toBeNull();

            document.dispatchEvent(new MouseEvent("mousemove", {
                cancelable: true,
                clientX: 170,
            }));
            document.dispatchEvent(new MouseEvent("mouseup", {
                button: 0,
                cancelable: true,
                clientX: 170,
            }));

            expect(harness.table.updateProps).toHaveBeenCalledTimes(1);

            expect(harness.table.updateProps).toHaveBeenCalledWith({
                colWidths: [120, 180, 160],
            });
        }
        finally {
            harness.destroy();
        }
    });

    it("uses a diagnostic projection when a collaborative parent edge is unavailable", () => {
        const harness = createResizeHarness([120, 140]);
        Object.defineProperty(harness.table, "id", { value: "table-1" });
        const facts: Record<string, {
            flavour: string;
            props: Record<string, unknown>;
            children: string[];
        }> = {
            "table-1": {
                flavour: "table",
                props: { colWidths: [120, 140] },
                children: ["row-1", "row-2"],
            },
            "row-1": {
                flavour: "table-row",
                props: {},
                children: ["cell-1", "cell-2"],
            },
            "row-2": {
                flavour: "table-row",
                props: {},
                children: ["orphan-hidden", "cell-4"],
            },
            "cell-1": { flavour: "table-cell", props: {}, children: [] },
            "cell-2": { flavour: "table-cell", props: {}, children: [] },
            "orphan-hidden": {
                flavour: "table-cell",
                props: { display: "none" },
                children: [],
            },
            "cell-4": { flavour: "table-cell", props: {}, children: [] },
        };
        harness.table.doc.model = {
            getParentId: () => null,
            getChildrenIds: (id: string) => [...(facts[id]?.children ?? [])],
            getFlavour: (id: string) => facts[id]?.flavour,
            getProps: (id: string) => facts[id]?.props,
        };
        harness.table._getTableModelGrid = vi.fn().mockName("_getTableModelGrid").mockReturnValue(null);

        try {
            harness.table.onColResizerMousedown(new MouseEvent("mousedown", {
                button: 0,
                cancelable: true,
                clientX: 130,
            }));

            expect(document.body.querySelector("[data-bc-table-col-resize-preview]")).not.toBeNull();
            expect(harness.table._getTableModelGrid).not.toHaveBeenCalled();
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        }
        finally {
            harness.destroy();
        }
    });

    it("cancels the guide without a model write on Escape", () => {
        const harness = createResizeHarness();
        harness.table._getTableModelGrid = vi.fn().mockName("_getTableModelGrid").mockReturnValue({ getSpan: () => ({ start: [0, 0], end: [0, 0] }) });

        try {
            harness.table.onColResizerMousedown(new MouseEvent("mousedown", {
                button: 0,
                cancelable: true,
                clientX: 130,
            }));
            const previewLine = document.body.querySelector<HTMLElement>("[data-bc-table-col-resize-preview]");
            expect(previewLine).not.toBeNull();
            document.dispatchEvent(new MouseEvent("mousemove", {
                cancelable: true,
                clientX: -100,
            }));
            expect(previewLine!.style.transform).toBe("translate3d(59px, 0px, 0px)");

            window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
            document.dispatchEvent(new MouseEvent("mouseup", {
                button: 0,
            }));

            expect(harness.table.updateProps).not.toHaveBeenCalled();
            expect(previewLine!.isConnected).toBe(false);
            expect(harness.host.classList.contains("is-resizing-col")).toBe(false);
            expect(harness.table.resizingCol$.value).toBe(false);
        }
        finally {
            harness.destroy();
        }
    });
});

describe("TableBlockComponent equal column widths", () => {
    function createHarness({ columns, parentClientWidth, paddingLeft = 0, paddingRight = 0, tableClientWidth = 180, overhead = 0, }: {
        columns: number;
        parentClientWidth: number;
        paddingLeft?: number;
        paddingRight?: number;
        tableClientWidth?: number;
        overhead?: number;
    }) {
        const table = Object.create(TableBlockComponent.prototype) as TableBlockComponent & any;
        const parentHost = document.createElement("div");
        const parentContent = document.createElement("div");
        const tableHost = document.createElement("div");
        const tableScroller = document.createElement("div");

        parentContent.style.paddingLeft = `${paddingLeft}px`;
        parentContent.style.paddingRight = `${paddingRight}px`;
        Object.defineProperty(parentContent, "clientWidth", {
            configurable: true,
            value: parentClientWidth,
        });
        Object.defineProperty(tableScroller, "clientWidth", {
            configurable: true,
            value: tableClientWidth,
        });
        parentContent.appendChild(tableHost);
        parentHost.appendChild(parentContent);
        document.body.appendChild(parentHost);

        const parent = {
            hostElement: parentHost,
            childrenRenderRef: { containerElement: parentContent },
        };
        table.hostElement = tableHost;
        table.parentId = "parent-1";
        table.doc = {
            getBlockById: (id: string) => id === "parent-1" ? parent : null,
        };
        table._tableScrollableQuery = () => ({ nativeElement: tableScroller });
        Object.defineProperty(table, "props", {
            value: { colWidths: Array.from({ length: columns }, () => 100) },
        });
        table.updateProps = vi.fn().mockName("updateProps");
        table._clearColInlineWidths = vi.fn().mockName("_clearColInlineWidths");
        table.columnSizing.normalizeHorizontalScroll = vi.fn().mockName("_normalizeHorizontalScroll");
        vi.spyOn(table.columnSizing, "getTableHorizontalOverhead").mockReturnValue(overhead);

        return {
            table,
            dispose: () => parentHost.remove(),
        };
    }

    it("fills the direct parent children content box instead of the current table width", () => {
        const { table, dispose } = createHarness({
            columns: 3,
            parentClientWidth: 630,
            paddingLeft: 10,
            paddingRight: 20,
            tableClientWidth: 180,
            overhead: 3,
        });

        table.setEqualColumnWidths();

        expect(table.updateProps).toHaveBeenCalledTimes(1);

        expect(table.updateProps).toHaveBeenCalledWith({
            colWidths: [199, 199, 199],
        });
        expect(table.columnSizing.normalizeHorizontalScroll).toHaveBeenCalledTimes(1);
        expect(table.columnSizing.normalizeHorizontalScroll).toHaveBeenCalledWith(true);
        dispose();
    });

    it("distributes an indivisible pixel remainder without shrinking the table", () => {
        const { table, dispose } = createHarness({
            columns: 3,
            parentClientWidth: 604,
            paddingLeft: 2,
            paddingRight: 2,
            overhead: 1,
        });

        table.setEqualColumnWidths();

        expect(table.updateProps).toHaveBeenCalledTimes(1);

        expect(table.updateProps).toHaveBeenCalledWith({
            colWidths: [200, 200, 199],
        });
        dispose();
    });

    it("keeps the minimum column width when the parent content box is narrower", () => {
        const { table, dispose } = createHarness({
            columns: 3,
            parentClientWidth: 120,
            overhead: 1,
        });

        table.setEqualColumnWidths();

        expect(table.updateProps).toHaveBeenCalledTimes(1);

        expect(table.updateProps).toHaveBeenCalledWith({
            colWidths: [50, 50, 50],
        });
        dispose();
    });

    it("measures table overhead without relying on col bounding boxes", () => {
        const component = Object.create(TableBlockComponent.prototype) as TableBlockComponent & any;
        const host = document.createElement("div");
        const table = document.createElement("table");
        const colgroup = document.createElement("colgroup");
        const cols = Array.from({ length: 7 }, () => document.createElement("col"));
        colgroup.append(...cols);
        table.appendChild(colgroup);
        host.appendChild(table);
        component.hostElement = host;
        Object.defineProperty(component, "props", {
            value: { colWidths: Array.from({ length: 7 }, () => 100) },
        });
        vi.spyOn(table, "getBoundingClientRect").mockReturnValue({ width: 701 } as DOMRect);
        const colRectSpies = cols.map(col => vi.spyOn(col, "getBoundingClientRect").mockReturnValue({ width: 0 } as DOMRect));
        component._layoutDistanceFromBcr = vi.fn().mockName("_layoutDistanceFromBcr").mockImplementation((distance: number) => distance);

        expect(component._getTableHorizontalOverhead()).toBe(1);
        expect(colRectSpies.every(spy => !(vi.mocked(spy).mock.calls.length > 0))).toBe(true);
    });
});

describe("TableBlockComponent cell drag native-selection handoff", () => {
    it("cancels native range growth after a document move promotes the model drag", () => {
        const table = Object.create(TableBlockComponent.prototype) as TableBlockComponent & any;
        table._startSelectingCell = null;
        table._handleNativeMouseOver = vi.fn().mockName("_handleNativeMouseOver").mockImplementation(() => {
            table._startSelectingCell = { id: "cell-0-0" };
        });
        table.cellSelection.clearNativeSelectionWhileCellDragging = vi.fn().mockName("_clearNativeSelectionWhileCellDragging");
        const event = new MouseEvent("pointermove", {
            buttons: 1,
            cancelable: true,
        });

        table.cellSelection.handleNativeCellDragMove(event);

        expect(table._handleNativeMouseOver).toHaveBeenCalledTimes(1);

        expect(table._handleNativeMouseOver).toHaveBeenCalledWith(event);
        expect(event.defaultPrevented).toBe(true);
        expect(table.cellSelection.clearNativeSelectionWhileCellDragging).toHaveBeenCalled();
    });

    it("leaves ordinary same-cell text selection native before drag promotion", () => {
        const table = Object.create(TableBlockComponent.prototype) as TableBlockComponent & any;
        table._startSelectingCell = null;
        table._handleNativeMouseOver = vi.fn().mockName("_handleNativeMouseOver");
        table.cellSelection.clearNativeSelectionWhileCellDragging = vi.fn().mockName("_clearNativeSelectionWhileCellDragging");
        const event = new MouseEvent("pointermove", {
            buttons: 1,
            cancelable: true,
        });

        table.cellSelection.handleNativeCellDragMove(event);

        expect(event.defaultPrevented).toBe(false);
        expect(table.cellSelection.clearNativeSelectionWhileCellDragging).not.toHaveBeenCalled();
    });

    it("does not read pagination masks again while pointermove stays in the same cell", () => {
        const table = Object.create(TableBlockComponent.prototype) as TableBlockComponent & any;
        table.hoveringCell = { id: "cell-0-0" };
        table._startSelectingCell = { id: "cell-0-0" };
        table._closetCell = vi.fn().mockName("_closetCell").mockReturnValue("cell-0-0");
        table._handleNativeMouseOver = vi.fn().mockName("_handleNativeMouseOver");
        table.cellSelection.clearNativeSelectionWhileCellDragging = vi.fn().mockName("_clearNativeSelectionWhileCellDragging");
        const event = new MouseEvent("pointermove", { buttons: 1, cancelable: true });

        table.cellSelection.handleNativeCellDragMove(event);

        expect(table._handleNativeMouseOver).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(true);
    });

    it("coalesces crossed cells to the last target in one animation frame", () => {
        const table = Object.create(TableBlockComponent.prototype) as TableBlockComponent & any;
        table.hostElement = document.createElement("div");
        table._startSelectingCell = { id: "cell-0-0" };
        table._lastSelectingCell = null;
        table.cellSelection._pendingDragCell = null;
        table.cellSelection._dragSelectionFrame = null;
        table._setRectangleSelected = vi.fn().mockName("_setRectangleSelected");
        let frame: FrameRequestCallback | null = null;
        vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => {
            frame = callback;
            return 17;
        });

        table.cellSelection.queueDragSelection({ id: "cell-0-1" });
        table.cellSelection.queueDragSelection({ id: "cell-0-2" });

        expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
        expect(table._setRectangleSelected).not.toHaveBeenCalled();
        frame!(0);
        expect(table._lastSelectingCell.id).toBe("cell-0-2");
        expect(table._setRectangleSelected).toHaveBeenCalledTimes(1);
    });

    it("keeps the native-selection guard alive through pointerup until mouseup", () => {
        const table = Object.create(TableBlockComponent.prototype) as TableBlockComponent & any;
        const host = document.createElement("table");
        const cellHost = document.createElement("td");
        cellHost.setAttribute("data-block-id", "cell-0-0");
        host.appendChild(cellHost);
        document.body.appendChild(host);
        const cell = { id: "cell-0-0", hostElement: cellHost };
        table.hostElement = host;
        table._startSelectingCell = null;
        table.cellSelection._pendingDragCell = null;
        table.cellSelection._dragSelectionFrame = null;
        table.cellSelection.clearSelectionUiState = vi.fn().mockName("_clearSelectionUiState");
        table._isInsideCellFlowMask = vi.fn().mockName("_isInsideCellFlowMask").mockReturnValue(false);
        table._getTableModelGrid = vi.fn().mockName("_getTableModelGrid").mockReturnValue(null);
        table.cellSelection.clearNativeSelectionWhileCellDragging = vi.fn().mockName("_clearNativeSelectionWhileCellDragging");
        table.onEndSelect = vi.fn().mockName("onEndSelect");
        table.onDestroy$ = new Subject<void>();
        table.doc = {
            ngZone: { runOutsideAngular: (callback: () => unknown) => callback() },
            getBlockById: () => cell,
        };
        host.addEventListener("mousedown", event => table._handleNativeMouseDown(event), { once: true });
        cellHost.dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true }));
        expect(table.cellSelection.clearSelectionUiState).toHaveBeenCalledTimes(1);
        expect(table.cellSelection.pendingStart).toBe(cell);
        table._startSelectingCell = cell;

        window.dispatchEvent(new PointerEvent("pointerup", { button: 0 }));
        expect(table.onEndSelect).not.toHaveBeenCalled();

        window.dispatchEvent(new MouseEvent("mouseup", { button: 0 }));
        expect(table.onEndSelect).toHaveBeenCalledTimes(1);
        host.remove();
    });

    it("routes a paginated rowspan continuation drag to its master cell", () => {
        const table = Object.create(TableBlockComponent.prototype) as TableBlockComponent & any;
        const host = document.createElement("table");
        const masterHost = document.createElement("td");
        const continuationHost = document.createElement("td");
        masterHost.setAttribute("data-block-id", "master");
        continuationHost.setAttribute("data-block-id", "continuation");
        host.append(masterHost, continuationHost);
        document.body.appendChild(host);

        const master = { id: "master", hostElement: masterHost };
        const continuation = {
            id: "continuation",
            hostElement: continuationHost,
            setPaginationRender: vi.fn().mockName("setPaginationRender"),
        };
        table.hostElement = host;
        table.pagination._splitCells = new Set();
        table.pagination._continuationsOf = new Map([[master, [continuation]]]);
        table.cellSelection.projection._selectedCellSet = new Set();
        table.selectCell = (cell: any) => {
            table.cellSelection.projection._selectedCellSet.add(cell);
            table.cellSelection.projection.toggleCellSelected(cell, true);
        };
        table._startSelectingCell = null;
        table._lastSelectingCell = null;
        table.cellSelection._pendingDragCell = null;
        table.cellSelection._dragSelectionFrame = null;
        table.cellSelection.clearSelectionUiState = vi.fn().mockName("_clearSelectionUiState");
        table._isInsideCellFlowMask = vi.fn().mockName("_isInsideCellFlowMask").mockReturnValue(false);
        table._getTableModelGrid = vi.fn().mockName("_getTableModelGrid").mockReturnValue({
            getCellCoordinate: (id: string) => id === "master" ? [0, 0] : null,
        });
        table.cellSelection.clearNativeSelectionWhileCellDragging = vi.fn().mockName("_clearNativeSelectionWhileCellDragging");
        table.cellSelection.flushPendingDragSelection = vi.fn().mockName("_flushPendingDragSelection");
        table.onEndSelect = vi.fn().mockName("onEndSelect");
        table.onDestroy$ = new Subject<void>();
        table.doc = {
            ngZone: { runOutsideAngular: (callback: () => unknown) => callback() },
            getBlockById: (id: string) => id === "master" ? master : null,
            selection: { blur: vi.fn().mockName("blur") },
        };

        table.pagination._setCellOverride(continuation, { display: "", rowspan: 2 }, master.id);
        host.addEventListener("mousedown", event => table._handleNativeMouseDown(event), { once: true });
        const down = new MouseEvent("mousedown", {
            button: 0,
            bubbles: true,
            cancelable: true,
        });
        continuationHost.dispatchEvent(down);

        expect(down.defaultPrevented).toBe(true);
        expect(continuationHost.style.pointerEvents).toBe("auto");
        expect(continuationHost.getAttribute("contenteditable")).toBe("false");
        expect(table._closetCell({ target: continuationHost } as unknown as Event)).toBe("master");
        expect(table._startSelectingCell).toBe(master);
        expect(table.cellSelection.projection._selectedCellSet.has(master)).toBe(true);
        expect(masterHost.classList.contains("bc-table-cell-selected")).toBe(true);
        expect(continuationHost.classList.contains("bc-table-cell-selected")).toBe(true);

        const selectStart = new Event("selectstart", { bubbles: true, cancelable: true });
        continuationHost.dispatchEvent(selectStart);
        expect(selectStart.defaultPrevented).toBe(true);
        expect(table.cellSelection.clearNativeSelectionWhileCellDragging).toHaveBeenCalled();

        window.dispatchEvent(new MouseEvent("mouseup", { button: 0, cancelable: true }));
        expect(table.onEndSelect).toHaveBeenCalledTimes(1);

        table.pagination._clearCellOverrides();
        expect(continuationHost.style.pointerEvents).toBe("");
        expect(continuationHost.hasAttribute("contenteditable")).toBe(false);
        host.remove();
    });

    it("clears a Safari native range through SelectionManager without losing sync guards", () => {
        const table = Object.create(TableBlockComponent.prototype) as TableBlockComponent & any;
        const host = document.createElement("div");
        const text = document.createTextNode("native table range");
        host.appendChild(text);
        document.body.appendChild(host);
        const nativeSelection = document.getSelection()!;
        const range = document.createRange();
        range.selectNodeContents(text);
        nativeSelection.removeAllRanges();
        nativeSelection.addRange(range);

        table.hostElement = host;
        table._startSelectingCell = { id: "cell-0-0" };
        table.cellSelection._suppressFocusSync = false;
        table.doc = {
            selection: {
                blur: vi.fn().mockName("blur").mockImplementation(() => nativeSelection.removeAllRanges()),
            },
        };

        table.cellSelection.clearNativeSelectionWhileCellDragging();

        expect(table.doc.selection.blur).toHaveBeenCalledTimes(1);
        expect(table.cellSelection._suppressFocusSync).toBe(false);
        expect(nativeSelection.rangeCount).toBe(0);
        host.remove();
    });

    it("expands a 100-row rectangle by one column using only the new edge", () => {
        const table = Object.create(TableBlockComponent.prototype) as TableBlockComponent & any;
        const cells = new Map<string, any>();
        for (let row = 0; row < 100; row++) {
            const id = `cell-${row}-99`;
            cells.set(id, {
                id,
                flavour: "table-cell",
                hostElement: document.createElement("td"),
                getIndexOfParent: () => 99,
            });
        }
        const getMasterCellIdAt = vi.fn().mockName("getMasterCellIdAt").mockImplementation((row: number, col: number) => `cell-${row}-${col}`);
        table.doc = {
            vm: { isMounted: () => true },
            getBlockById: (id: string) => cells.get(id) ?? null,
        };
        table.cellSelection.projection._selectedCellSet = new Set();
        table.pagination._continuationsOf = new Map();

        table.cellSelection.projection.applyRectangleSelectionDiff({ getMasterCellIdAt } as any, { start: [0, 0], end: [99, 98] }, { start: [0, 0], end: [99, 99] });

        expect(getMasterCellIdAt).toHaveBeenCalledTimes(100);
        expect(table.cellSelection.projection._selectedCellSet.size).toBe(100);
    });
});
