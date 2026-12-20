import { EditableBlockComponent } from "../../framework";
import { registerInlinePaginationAccess } from "../../framework/block-std/inline/runtime/inline-pagination-access";
import { InlineRuntime } from "../../framework/block-std/inline/runtime/inline-runtime";
import { TableCellBlockComponent } from "./table-cell.block";
import type { TablePaginationContext } from "./table-pagination-context";
import { TablePaginationController } from "./table-pagination-controller";

function makeHarness() {
    const state: any = {
        hostElement: document.createElement('div'),
        tableBody: undefined,
        tableWrapper: undefined,
        props: { rowHead: false },
        colLength: 0,
        fullscreenController: { isFullscreen: false },
    };
    const context: TablePaginationContext = {
        get doc() { return state.doc; },
        get hostElement() { return state.hostElement; },
        get tableBody() { return state.tableBody; },
        get tableWrapper() { return state.tableWrapper.nativeElement; },
        get rowHead() { return state.props.rowHead; },
        get colLength() { return state.colLength; },
        get isFullscreen() { return state.fullscreenController.isFullscreen; },
        pageBreakGaps: {},
        getRows: () => [],
        getModelGrid: () => null,
        getLiveBlockById: () => null,
        isTableCellBlock: (block: unknown): block is TableCellBlockComponent => block instanceof TableCellBlockComponent,
        layoutDistanceFromBcr: value => value,
        stylePositionFromBcrDistance: value => value,
        invalidateColumnResizeHandle() { },
        isCellSelected: () => false,
        markRowBarForCheck() { },
    };
    const controller = new TablePaginationController(context);
    return { state, context: context as any, controller: controller as any, measurer: (controller as any).measurer };
}

describe("TablePaginationController and TablePaginationMeasurer", () => {
    it("restores the last break snapshot when natural measurement throws", () => {
        const { state, context, controller, measurer } = makeHarness();
        state.tableBody = document.createElement('tbody');
        const transact = vi.fn().mockName('transact');
        state.doc = { crud: { transact } };
        const breaks = [{ beforeRowId: 'row-1', gap: 40 }];
        controller.applyBreaks(breaks);
        const mask = document.createElement('div');
        state.hostElement.appendChild(mask);
        controller._cellFlowMasks.add(mask);
        const apply = vi.spyOn(controller, 'applyBreaks');
        vi.spyOn(measurer, 'measureNaturalGeometry').mockImplementation(() => {
            throw new Error('measurement interrupted');
        });

        expect(() => controller.getGeometry()).toThrowError('measurement interrupted');

        expect(vi.mocked(apply).mock.calls).toEqual([[[]], [breaks]]);
        expect(controller._lastPaginationBreaks).toEqual(breaks);
        expect(controller._lastPaginationBreaks).not.toBe(breaks);
        expect(transact).not.toHaveBeenCalled();
        controller.destroy();
    });

    it("restores projected DOM, cell proxies and local locks when destroyed", () => {
        const { state, context, controller } = makeHarness();
        const root = document.createElement('div');
        root.innerHTML = '<table><tbody><tr><td><div class="table-cell__children-wrapper"><p>content</p></div></td></tr></tbody></table>';
        const tableElement = root.querySelector('table')!;
        const cellHost = root.querySelector('td')!;
        const paragraph = root.querySelector('p')!;
        paragraph.style.setProperty('margin-top', '7px', 'important');
        tableElement.style.setProperty('clip-path', 'none', 'important');
        document.body.appendChild(root);
        state.hostElement = root;
        state.tableWrapper = { nativeElement: root };
        state.tableBody = root.querySelector('tbody')!;
        const cell = Object.create(TableCellBlockComponent.prototype);
        Object.defineProperties(cell, {
            id: { value: 'cell-1' },
            hostElement: { value: cellHost },
        });
        cell.getChildrenBlocks = () => [{ id: 'paragraph-1', hostElement: paragraph }];
        const setPaginationRender = cell.setPaginationRender = vi.fn().mockName('setPaginationRender');
        context.getRows = () => [{ id: 'row-1', getChildrenBlocks: () => [cell] }];
        try {
            controller._applyCellFlowProjection([{
                    kind: 'cell-flow', rowId: 'row-1',
                    cells: [{ cellId: 'cell-1', anchor: { kind: 'block', blockId: 'paragraph-1' }, gap: 40, backdropOffset: 10, backdropHeight: 20 }],
                    mask: { top: 20, height: 40, backdropOffset: 10, backdropHeight: 20 },
                }]);
            controller._setCellOverride(cell, { display: '', rowspan: 2 }, 'master');
            const spacer = document.createElement('tr');
            spacer.className = 'bc-pagination-spacer';
            state.tableBody.appendChild(spacer);
            paragraph.classList.add('bc-page-nested-height-locked');
            controller._nestedAtomicLocks.add(paragraph);
            expect(root.querySelectorAll('.bc-pagination-table-flow-mask').length).toBe(1);
            expect(tableElement.style.clipPath).toContain('polygon(evenodd,');
            expect(cellHost.getAttribute('contenteditable')).toBe('false');

            controller.destroy();

            expect(root.querySelectorAll('.bc-pagination-table-flow-mask, .bc-pagination-spacer').length).toBe(0);
            expect(paragraph.style.marginTop).toBe('7px');
            expect(paragraph.style.getPropertyPriority('margin-top')).toBe('important');
            expect(tableElement.style.clipPath).toBe('none');
            expect(tableElement.style.getPropertyPriority('clip-path')).toBe('important');
            expect(paragraph.classList.contains('bc-page-nested-height-locked')).toBe(false);
            expect(cellHost.hasAttribute('contenteditable')).toBe(false);
            expect(cellHost.hasAttribute('data-bc-pagination-master-cell-id')).toBe(false);
            expect(setPaginationRender).toHaveBeenCalledWith(null);
            const renders = vi.mocked(setPaginationRender).mock.calls.length;
            controller.destroy();
            expect(vi.mocked(setPaginationRender).mock.calls.length).toBe(renders);
        }
        finally {
            controller.destroy();
            root.remove();
        }
    });

    it("rechecks cell-flow health before returning from the table break cache", () => {
        const { state, context, controller, measurer } = makeHarness();
        const grid = {};
        const breaks = [{
                kind: "cell-flow" as const,
                rowId: "row-1",
                cells: [{
                        cellId: "cell-1",
                        anchor: { kind: "cell-end" as const },
                        gap: 40,
                        backdropOffset: 20,
                        backdropHeight: 10,
                    }],
                mask: { top: 80, height: 40, backdropOffset: 20, backdropHeight: 10 },
            }];
        state.tableBody = document.createElement("tbody");
        Object.defineProperty(state, "props", { value: { rowHead: false } });
        context.getModelGrid = () => grid;
        controller._appliedPaginationBreakSig = JSON.stringify(breaks);
        controller._appliedPaginationGrid = grid;
        const applyCellFlow = vi.spyOn(controller, "_applyCellFlowProjection").mockReturnValue(undefined);

        controller._renderPaginationBreaks(breaks);

        expect(applyCellFlow).toHaveBeenCalledTimes(1);

        expect(applyCellFlow).toHaveBeenCalledWith(breaks);
    });

    it("suspends table-local pagination DOM in fullscreen and replays the latest breaks on exit", () => {
        const { state, context, controller, measurer } = makeHarness();
        const initialBreaks = [{ beforeRowId: "row-1", gap: 40 }];
        const latestBreaks = [{ beforeRowId: "row-2", gap: 60 }];
        state.tableBody = document.createElement("tbody");
        controller._paginationProjectionSuspended = false;
        controller._lastPaginationBreaks = initialBreaks;
        const render = vi.spyOn(controller, "_renderPaginationBreaks").mockReturnValue(undefined);

        controller.setProjectionSuspended(true);

        expect(controller._paginationProjectionSuspended).toBe(true);
        expect(render).toHaveBeenCalledTimes(1);
        expect(render).toHaveBeenCalledWith([]);
        expect(controller._lastPaginationBreaks).toEqual(initialBreaks);

        controller.setProjectionSuspended(true);
        expect(render).toHaveBeenCalledTimes(1);

        controller.applyBreaks(latestBreaks);

        expect(controller._lastPaginationBreaks).toEqual(latestBreaks);
        expect(controller._lastPaginationBreaks).not.toBe(latestBreaks);
        expect(render).toHaveBeenCalledTimes(1);

        controller.setProjectionSuspended(false);

        expect(controller._paginationProjectionSuspended).toBe(false);
        expect(render).toHaveBeenCalledTimes(2);
        expect(vi.mocked(render).mock.lastCall![0]).toEqual(latestBreaks);
    });

    it("keeps normal-flow pagination geometry stable while fullscreen is active", () => {
        const { state, context, controller, measurer } = makeHarness();
        const normalGeometry = {
            naturalHeight: 1200,
            headerHeight: 0,
            rows: [{ id: "row-0", top: 0, bottom: 1200, coveredFromAbove: false }],
        };
        const fullscreenGeometry = {
            naturalHeight: 600,
            headerHeight: 0,
            rows: [{ id: "row-0", top: 0, bottom: 600, coveredFromAbove: false }],
        };
        let fullscreen = false;
        state.fullscreenController = { get isFullscreen() { return fullscreen; } };
        controller._normalFlowPaginationGeometry = null;
        controller._splitCells = new Set();
        controller._cellFlowBlockOffsets = new Map();
        controller._cellFlowMasks = new Set();
        const measure = vi.spyOn(controller, "_measurePaginationGeometryWithoutFullscreen").mockReturnValueOnce(normalGeometry).mockReturnValueOnce(fullscreenGeometry);

        expect(controller.getGeometry({ contentHeight: 800, widowOrphanLines: 2 }))
            .toBe(normalGeometry);
        fullscreen = true;
        expect(controller.getGeometry({ contentHeight: 800, widowOrphanLines: 2 }))
            .toBe(normalGeometry);
        expect(measure).toHaveBeenCalledTimes(1);

        fullscreen = false;
        expect(controller.getGeometry({ contentHeight: 800, widowOrphanLines: 2 }))
            .toBe(fullscreenGeometry);
        expect(measure).toHaveBeenCalledTimes(2);
    });

    it("reuses model rowspan facts and ignores hidden continuation cells", () => {
        const { state, context, controller, measurer } = makeHarness();
        const master = {
            id: "master",
            flavour: "table-cell",
            hasContent: true,
            getIndexOfParent: () => 0,
        };
        const getSpan = vi.fn().mockName("getSpan").mockReturnValue({
            start: [0, 0],
            end: [1, 1],
        });
        const grid = {
            rowCount: 2,
            rowIds: ["row-0", "row-1"],
            getMasterCellId: (id: string) => id === "master" ? "master" : "master",
            getSpan,
        };
        measurer._paginationRowspanCache = null;
        context.getModelGrid = () => grid;
        state.doc = {
            model: {
                getChildrenIds: (rowId: string) => rowId === "row-0"
                    ? ["master", "hidden-0"]
                    : ["hidden-1", "hidden-2"],
            },
            getBlockById: (id: string) => id === "master" ? master : null,
        };

        context.getLiveBlockById = (id: string) => state.doc.getBlockById(id);
        context.isTableCellBlock = (block: unknown) => block === master;

        const first = measurer._getPaginationRowCoverage([{}, {}]);
        const second = measurer._getPaginationRowCoverage([{}, {}]);

        expect(first.covered).toEqual([false, true]);
        expect(first.coveredByContent).toEqual([false, true]);
        expect(second).toEqual(first);
        expect(getSpan).toHaveBeenCalledTimes(1);

        context.getModelGrid = () => ({ ...grid });
        expect(measurer._getPaginationRowCoverage([{}, {}])).toEqual(first);
        expect(getSpan).toHaveBeenCalledTimes(2);
    });

    it("allows a rowspan boundary after the merged cell content has ended", () => {
        const { state, context, controller, measurer } = makeHarness();
        context.layoutDistanceFromBcr = (distance: number) => distance;
        const grid = {};
        const content = document.createElement("div");
        content.getBoundingClientRect = () => new DOMRect(0, 20, 100, 130);
        const master = {
            id: "master",
            hasContent: true,
            getChildrenBlocks: () => [{ hostElement: content }],
        };
        measurer._paginationRowspanCache = {
            grid,
            spans: [{ cellId: "master", startRow: 0, endRow: 2 }],
        };
        context.getModelGrid = () => grid;
        context.getLiveBlockById = () => master;
        context.isTableCellBlock = () => true;

        const coverage = measurer._refinePaginationContentMergeCoverage([{ top: 0 }, { top: 100 }, { top: 200 }], [false, true, true], 0);

        // 内容底 150px：100px 边界仍会腰斩内容；200px 边界已在内容之后，可安全拆分。
        expect(coverage).toEqual([false, true, false]);
    });

    it("does not inspect cell subtrees when there are no oversized candidate rows", () => {
        const { state, context, controller, measurer } = makeHarness();
        controller._nestedAtomicLocks = new Set();

        expect(controller._syncNestedAtomicLocks(800, [])).toBe(false);
        expect(controller._nestedAtomicLocks.size).toBe(0);
    });

    it("fails closed before measuring a rich row beyond the continuation budget", () => {
        const { state, context, controller, measurer } = makeHarness();
        const cells = Array.from({ length: 9 }, (_, index) => {
            const cell = Object.create(TableCellBlockComponent.prototype);
            Object.defineProperties(cell, {
                props: { value: { display: "table-cell" } },
                hostElement: { value: document.createElement("td") },
                id: { value: `cell-${index}` },
            });
            return cell;
        });
        const row = { getChildrenBlocks: () => cells };
        const measure = vi.spyOn(measurer, "_measureSingleCellFlow").mockReturnValue(undefined);
        const budget = { continuations: 0, safeAnchors: 0 };

        const result = measurer._measureCellFlowInputs(row, 0, 50000, 0, 100, 2, budget);

        expect(result).toEqual([]);
        expect(measure).not.toHaveBeenCalled();
        expect(budget.continuations).toBe(0);
    });

    it("keeps the first Block boundary for a vertically aligned short cell", () => {
        const { state, context, controller, measurer } = makeHarness();
        context.layoutDistanceFromBcr = (distance: number) => distance / 1.25;
        const childElement = document.createElement("div");
        childElement.getBoundingClientRect = () => new DOMRect(0, 1875, 125, 62.5);
        const cell = {
            id: "cell-short",
            getChildrenBlocks: () => [{ id: "first-child", hostElement: childElement }],
        };
        const budget = { continuations: 0, safeAnchors: 0 };

        const input = measurer._measureSingleCellFlow(cell, 0, 2000, 0, 979, 2, budget);

        expect(input).toEqual({
            cellId: "cell-short",
            points: [
                { offset: 1500, anchor: { kind: "block", blockId: "first-child" } },
                { offset: 1550, anchor: { kind: "cell-end" } },
            ],
        });
    });

    it("converts the measured visual line guard into table layout pixels", () => {
        const { state, context, controller, measurer } = makeHarness();
        context.layoutDistanceFromBcr = (distance: number) => distance / 1.25;
        const childHost = document.createElement("div");
        const container = document.createElement("div");
        childHost.appendChild(container);
        childHost.getBoundingClientRect = () => new DOMRect(0, 0, 125, 200);
        container.getBoundingClientRect = () => new DOMRect(0, 0, 125, 200);
        const runtime = {};
        const release = registerInlinePaginationAccess(runtime, {
            apply: () => true,
            clear: () => undefined,
            measureLineStarts: () => [{
                    offset: 5,
                    top: 50,
                    visualGuardHeight: 25,
                }],
        });
        const child = Object.create(EditableBlockComponent.prototype);
        Object.defineProperties(child, {
            id: { value: "paragraph-1" },
            hostElement: { value: childHost },
            containerElement: { value: container },
            runtime: { value: runtime },
        });
        const cell = {
            id: "cell-1",
            getChildrenBlocks: () => [child],
        };

        try {
            const input = measurer._measureSingleCellFlow(cell, 0, 160, 0, 100, 1, { continuations: 0, safeAnchors: 0 });

            expect(input?.points[0]).toEqual({
                offset: 40,
                anchor: { kind: "text", blockId: "paragraph-1", offset: 5 },
                requiredTail: 20,
            });
        }
        finally {
            release();
        }
    });

    it("finishes an empty visible cell without reserving the oversized row stride", () => {
        const { state, context, controller, measurer } = makeHarness();
        const budget = { continuations: 0, safeAnchors: 0 };

        const input = measurer._measureSingleCellFlow({ id: "empty-cell", getChildrenBlocks: () => [] }, 0, 2000, 0, 979, 2, budget);

        expect(input).toEqual({
            cellId: "empty-cell",
            points: [{ offset: 1, anchor: { kind: "cell-end" } }],
        });
        expect(budget.safeAnchors).toBe(1);
    });

    it("projects repeated block-anchor gaps as one reversible offset without injecting cell DOM", () => {
        const { state, context, controller, measurer } = makeHarness();
        const wrapper = document.createElement("div");
        wrapper.className = "table-cell__children-wrapper";
        wrapper.style.paddingTop = "1px";
        const previous = document.createElement("div");
        previous.textContent = "previous";
        previous.style.marginBottom = "12px";
        const paragraph = document.createElement("p");
        paragraph.textContent = "paragraph";
        paragraph.style.setProperty("margin-top", "7px", "important");
        const next = document.createElement("p");
        next.textContent = "next";
        next.style.marginTop = "5px";
        wrapper.append(previous, paragraph, next);
        const cellHost = document.createElement("div");
        cellHost.appendChild(wrapper);
        document.body.appendChild(cellHost);
        const cell = Object.create(TableCellBlockComponent.prototype);
        Object.defineProperties(cell, {
            id: { value: "cell-1" },
            hostElement: { value: cellHost },
        });
        cell.getChildrenBlocks = () => [
            { id: "previous", hostElement: previous },
            { id: "paragraph-1", hostElement: paragraph },
            { id: "paragraph-2", hostElement: next },
        ];
        context.getRows = () => [{ id: "row-1", getChildrenBlocks: () => [cell] }];
        controller._cellFlowSig = "";
        controller._cellFlowBlockOffsets = new Map();
        controller._cellFlowMasks = new Set();
        controller._cellFlowRuntimes = new Set();
        controller._cellFlowRuntimeGaps = new Map();
        controller._cellFlowAnchorOwners = new Map();
        const tableWrapper = document.createElement("div");
        tableWrapper.appendChild(document.createElement("table"));
        document.body.appendChild(tableWrapper);
        state.hostElement = tableWrapper;
        context.stylePositionFromBcrDistance = (distance: number) => distance;
        state.tableWrapper = { nativeElement: tableWrapper };

        const naturalTop = paragraph.getBoundingClientRect().top;
        const naturalNextTop = next.getBoundingClientRect().top;
        controller._applyCellFlowProjection([
            {
                kind: "cell-flow",
                rowId: "row-1",
                cells: [{
                        cellId: "cell-1",
                        anchor: { kind: "block", blockId: "paragraph-1" },
                        gap: 60,
                        backdropOffset: 30,
                        backdropHeight: 20,
                    }],
                mask: { top: 0, height: 60, backdropOffset: 30, backdropHeight: 20 },
            },
            {
                kind: "cell-flow",
                rowId: "row-1",
                cells: [{
                        cellId: "cell-1",
                        anchor: { kind: "block", blockId: "paragraph-1" },
                        gap: 60,
                        backdropOffset: 30,
                        backdropHeight: 20,
                    }],
                mask: { top: 120, height: 60, backdropOffset: 30, backdropHeight: 20 },
            },
            {
                kind: "cell-flow",
                rowId: "row-1",
                cells: [{
                        cellId: "cell-1",
                        anchor: { kind: "block", blockId: "paragraph-1" },
                        gap: 60,
                        backdropOffset: 30,
                        backdropHeight: 20,
                    }],
                mask: { top: 240, height: 60, backdropOffset: 30, backdropHeight: 20 },
            },
            {
                kind: "cell-flow",
                rowId: "row-1",
                cells: [{
                        cellId: "cell-1",
                        anchor: { kind: "block", blockId: "paragraph-2" },
                        gap: 60,
                        backdropOffset: 30,
                        backdropHeight: 20,
                    }],
                mask: { top: 360, height: 60, backdropOffset: 30, backdropHeight: 20 },
            },
        ]);

        expect(wrapper.children.length).toBe(3);
        expect(wrapper.lastElementChild).toBe(next);
        expect(paragraph.getBoundingClientRect().top - naturalTop).toBeCloseTo(180, 1);
        expect(next.getBoundingClientRect().top - naturalNextTop).toBeCloseTo(240, 1);
        expect(paragraph.style.getPropertyPriority("margin-top")).toBe("important");

        controller._clearCellFlowProjection();
        expect(wrapper.children.length).toBe(3);
        expect(paragraph.style.marginTop).toBe("7px");
        expect(paragraph.style.getPropertyPriority("margin-top")).toBe("important");
        expect(next.style.marginTop).toBe("5px");
        expect(paragraph.getBoundingClientRect().top).toBeCloseTo(naturalTop, 1);
        expect(next.getBoundingClientRect().top).toBeCloseTo(naturalNextTop, 1);
        cellHost.remove();
        tableWrapper.remove();
    });

    it("restores a revoked text gap before reusing the same cell-flow mask", () => {
        const { state, context, controller, measurer } = makeHarness();
        const wrapperHost = document.createElement("div");
        const tableElement = document.createElement("table");
        tableElement.style.setProperty("clip-path", "none", "important");
        const body = document.createElement("tbody");
        const rowElement = document.createElement("tr");
        const cellHost = document.createElement("td");
        const childrenWrapper = document.createElement("div");
        const paragraphHost = document.createElement("p");
        const editContainer = document.createElement("span");
        childrenWrapper.className = "table-cell__children-wrapper";
        paragraphHost.appendChild(editContainer);
        childrenWrapper.appendChild(paragraphHost);
        cellHost.appendChild(childrenWrapper);
        rowElement.appendChild(cellHost);
        body.appendChild(rowElement);
        tableElement.appendChild(body);
        wrapperHost.appendChild(tableElement);
        document.body.appendChild(wrapperHost);

        const runtime = new InlineRuntime(editContainer, new Map());
        runtime.render([{ insert: "abcdef" }]);
        const editable = Object.create(EditableBlockComponent.prototype);
        Object.defineProperties(editable, {
            id: { value: "paragraph-1" },
            hostElement: { value: paragraphHost },
            containerElement: { value: editContainer },
            runtime: { value: runtime },
        });
        const cell = Object.create(TableCellBlockComponent.prototype);
        Object.defineProperties(cell, {
            id: { value: "cell-1" },
            hostElement: { value: cellHost },
        });
        cell.getChildrenBlocks = () => [editable];
        context.getRows = () => [{ id: "row-1", getChildrenBlocks: () => [cell] }];
        state.hostElement = wrapperHost;
        state.tableWrapper = { nativeElement: wrapperHost };
        context.stylePositionFromBcrDistance = (distance: number) => distance;
        controller._cellFlowSig = "";
        controller._cellFlowBlockOffsets = new Map();
        controller._cellFlowMasks = new Set();
        controller._cellFlowRuntimes = new Set();
        controller._cellFlowRuntimeGaps = new Map();
        controller._cellFlowAnchorOwners = new Map();
        const breaks = [{
                kind: "cell-flow" as const,
                rowId: "row-1",
                cells: [{
                        cellId: "cell-1",
                        anchor: { kind: "text" as const, blockId: "paragraph-1", offset: 3 },
                        gap: 60,
                        backdropOffset: 30,
                        backdropHeight: 20,
                    }],
                mask: { top: 0, height: 60, backdropOffset: 30, backdropHeight: 20 },
            }];

        controller._applyCellFlowProjection(breaks);
        expect(editContainer.querySelector("[data-bc-inline-pagination-gap]")).not.toBeNull();
        expect(wrapperHost.querySelectorAll(".bc-pagination-table-flow-mask").length).toBe(1);
        expect(tableElement.style.clipPath).toContain("polygon(evenodd,");
        const mask = wrapperHost.querySelector<HTMLElement>(".bc-pagination-table-flow-mask")!;
        expect(getComputedStyle(mask).backgroundColor).toBe("rgba(0, 0, 0, 0)");
        expect(getComputedStyle(mask).backgroundImage).toBe("none");

        // Inline model updates deliberately revoke view-only markers first. The
        // table must not let the unchanged break signature leave only its mask.
        runtime.applyDelta([{ retain: 6 }, { insert: "!" }]);
        expect(editContainer.querySelector("[data-bc-inline-pagination-gap]")).toBeNull();

        controller._applyCellFlowProjection(breaks);
        expect(editContainer.querySelector("[data-bc-inline-pagination-gap]")).not.toBeNull();
        expect(wrapperHost.querySelectorAll(".bc-pagination-table-flow-mask").length).toBe(1);

        runtime.destroy();
        controller._applyCellFlowProjection(breaks);
        expect(wrapperHost.querySelector(".bc-pagination-table-flow-mask")).toBeNull();
        expect(tableElement.style.clipPath).toBe("none");
        expect(tableElement.style.getPropertyPriority("clip-path")).toBe("important");

        wrapperHost.remove();
    });
});
