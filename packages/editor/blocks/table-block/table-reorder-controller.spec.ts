import type { TableReorderContext } from './table-reorder-context';
import { TableReorderController } from './table-reorder-controller';

describe('TableReorderController', () => {
    function createHarness(rowCount = 4, colCount = 4) {
        const cells = Array.from({ length: rowCount }, (_, r) => Array.from({ length: colCount }, (_, c) => ({
            id: `r${r}c${c}`,
            props: { display: '', rowspan: 1, colspan: 1 },
        })));
        const rows = cells.map((row, r) => ({
            id: `row-${r}`,
            get childrenIds() { return row.map(cell => cell.id); },
            getChildrenByIndex: (index: number) => row[index],
        }));
        const tops = Array.from({ length: rowCount }, (_, r) => 120 + r * 20);
        const rowElements = rows.map((_, r) => {
            const element = document.createElement('tr');
            element.getBoundingClientRect = () => new DOMRect(110, tops[r], 400, 20);
            return element;
        });
        const wrapper = document.createElement('div');
        wrapper.getBoundingClientRect = () => new DOMRect(100, 100, 400, 400);
        const body = document.createElement('tbody');
        body.getBoundingClientRect = () => new DOMRect(110, 120, 400, 80);
        const widths = Array(colCount).fill(100) as number[];
        const flags = { readonly: false, zoom: 1 };
        const geometry = { bcrToVisual: 1, positionZoom: 1, sizeZoom: 1, layoutFromBcr: 1 };
        const transaction = { active: false, before: () => { } };
        const transact = vi.fn().mockName('transact').mockImplementation((callback: () => void) => {
            transaction.before();
            transaction.active = true;
            try {
                callback();
            }
            finally {
                transaction.active = false;
            }
        });
        const moveBlocks = vi.fn().mockName('moveBlocks').mockImplementation(() => expect(transaction.active).toBe(true));
        const updateProps = vi.fn().mockName('updateProps').mockImplementation((props: {
            colWidths: number[];
        }) => {
            expect(transaction.active).toBe(true);
            widths.splice(0, widths.length, ...props.colWidths);
        });
        const context: TableReorderContext = {
            doc: { crud: { transact, moveBlocks } } as unknown as BlockCraft.Doc,
            id: 'table',
            get isReadonly() { return flags.readonly; },
            colLength: colCount,
            get childrenIds() { return rows.map(row => row.id); },
            colWidths: widths,
            layoutColumnWidths: widths,
            get fullscreenZoom() { return flags.zoom; },
            wrapperElement: wrapper,
            bodyElement: body,
            rowState: null,
            colState: null,
            activeRowRange: [1, 2],
            activeColRange: [1, 2],
            hoverVisible: true,
            getChildrenBlocks: () => rows as unknown as BlockCraft.BlockComponent[],
            getRowElements: () => rowElements,
            readLayoutColumnWidths: () => widths,
            resolveMenuRowSpan: () => ({ index: 1, count: 1 }),
            resolveMenuColSpan: () => ({ index: 1, count: 1 }),
            updateProps,
            hideMenu: vi.fn().mockName('hideMenu'),
            scheduleEdgeControls: vi.fn().mockName('scheduleEdgeControls'),
            markForCheck: vi.fn().mockName('markForCheck'),
            clearSelected: vi.fn().mockName('clearSelected'),
            clearActiveRanges: vi.fn().mockName('clearActiveRanges'),
            clearActiveCellsRange: vi.fn().mockName('clearActiveCellsRange'),
            stylePositionFromBcrDistance: d => d * geometry.bcrToVisual / geometry.positionZoom,
            stylePositionFromVisualDistance: d => d / geometry.positionZoom,
            styleSizeFromBcrDistance: d => d * geometry.bcrToVisual / geometry.sizeZoom,
            styleSizeFromVisualDistance: d => d / geometry.sizeZoom,
            visualDistanceFromBcr: d => d * geometry.bcrToVisual,
            layoutDistanceFromBcr: d => d * geometry.layoutFromBcr,
            zoomFactorForBcr: () => geometry.positionZoom / geometry.bcrToVisual,
            onRowReorderStart: vi.fn().mockName('onRowReorderStart'),
            onRowReorderMove: vi.fn().mockName('onRowReorderMove'),
            onRowReorderEnd: vi.fn().mockName('onRowReorderEnd'),
            onColReorderStart: vi.fn().mockName('onColReorderStart'),
            onColReorderMove: vi.fn().mockName('onColReorderMove'),
            onColReorderEnd: vi.fn().mockName('onColReorderEnd'),
        };
        const controller = new TableReorderController(context);
        function merge(r: number, c: number, rowspan: number, colspan: number) {
            cells[r][c].props.rowspan = rowspan;
            cells[r][c].props.colspan = colspan;
            for (let rr = r; rr < r + rowspan; rr++) {
                for (let cc = c; cc < c + colspan; cc++) {
                    if (rr !== r || cc !== c)
                        cells[rr][cc].props.display = 'none';
                }
            }
        }
        return { controller, context, rows, cells, widths, flags, geometry, transaction, tops, merge, transact, moveBlocks, updateProps };
    }

    it('expands a row source through transitive merges above and below it', () => {
        const h = createHarness();
        h.merge(0, 0, 2, 1);
        h.merge(1, 1, 2, 1);
        h.merge(2, 0, 2, 1);
        h.controller.onRowReorderStart({ fromIndex: 1, count: 1 });
        expect(h.context.rowState?.anchorIds).toEqual(['row-0', 'row-1', 'row-2', 'row-3']);
        expect(h.context.rowState?.count).toBe(4);
        expect(h.moveBlocks).not.toHaveBeenCalled();
    });

    it('expands a column source through transitive merges and snapshots every row', () => {
        const h = createHarness();
        h.merge(0, 0, 1, 2);
        h.merge(1, 1, 1, 2);
        h.merge(0, 2, 1, 2);
        h.controller.onColReorderStart({ fromIndex: 1, count: 1 });
        expect(h.context.colState?.count).toBe(4);
        expect(h.context.colState?.anchorCellIdsByRow).toEqual(h.cells.map(row => row.map(cell => cell.id)));
        expect(h.updateProps).not.toHaveBeenCalled();
    });

    it('uses visual cursor centering independently from size scaling for row previews', () => {
        const h = createHarness();
        h.flags.zoom = 2;
        Object.assign(h.geometry, { bcrToVisual: 2, positionZoom: 1, sizeZoom: 2 });
        h.tops.splice(0, 4, 120, 160, 180, 200);
        h.controller.onRowReorderStart({ fromIndex: 0, count: 1 });
        h.controller.onRowReorderMove({ cursorY: 250 });
        expect(h.context.rowState).toEqual(expect.objectContaining({
            targetIndex: 2, dropLineTop: 160, previewTop: 130, previewHeight: 20, previewVisualHeight: 40,
        }));
    });

    it('keeps column hit-testing in layout coordinates when BCR and CSS zoom differ', () => {
        const h = createHarness();
        h.flags.zoom = 2;
        Object.assign(h.geometry, { bcrToVisual: 2, positionZoom: 1, sizeZoom: 2 });
        h.controller.onColReorderStart({ fromIndex: 0, count: 1 });
        h.controller.onColReorderMove({ cursorX: 560 });
        expect(h.context.colState).toEqual(expect.objectContaining({
            targetIndex: 2, dropLineLeft: 420, previewLeft: 360, previewWidth: 100, previewVisualWidth: 200,
        }));
    });

    it('snaps row and column drops to the nearest boundary outside merged cells', () => {
        const h = createHarness();
        h.merge(0, 0, 2, 1);
        h.controller.onRowReorderStart({ fromIndex: 3, count: 1 });
        h.controller.onRowReorderMove({ cursorY: 135 });
        expect(h.context.rowState?.targetIndex).toBe(0);
        h.merge(2, 0, 1, 2);
        h.controller.onColReorderStart({ fromIndex: 3, count: 1 });
        h.controller.onColReorderMove({ cursorX: 245 });
        expect(h.context.colState?.targetIndex).toBe(2);
    });

    for (const kind of ['row', 'col'] as const) {
        it(`leaves ${kind} data and selection untouched on cancellation or a source-boundary drop`, () => {
            for (const commit of [false, true]) {
                const h = createHarness();
                if (kind === 'row') {
                    h.controller.onRowReorderStart({ fromIndex: 1, count: 1 });
                    h.context.rowState!.targetIndex = commit ? 2 : 4;
                    h.controller.onRowReorderEnd({ commit });
                    expect(h.context.rowState).toBeNull();
                }
                else {
                    h.controller.onColReorderStart({ fromIndex: 1, count: 1 });
                    h.context.colState!.targetIndex = commit ? 2 : 4;
                    h.controller.onColReorderEnd({ commit });
                    expect(h.context.colState).toBeNull();
                }
                expect(h.transact).not.toHaveBeenCalled();
                expect(h.context.clearSelected).not.toHaveBeenCalled();
                expect(h.context.clearActiveCellsRange).not.toHaveBeenCalled();
            }
        });

        it(`does not arm a ${kind} reorder in readonly mode`, () => {
            const h = createHarness();
            h.flags.readonly = true;
            if (kind === 'row')
                h.controller.onRowReorderStart({ fromIndex: 0, count: 1 });
            else
                h.controller.onColReorderStart({ fromIndex: 0, count: 1 });
            expect(h.context.rowState).toBeNull();
            expect(h.context.colState).toBeNull();
            expect(h.context.hideMenu).not.toHaveBeenCalled();
        });
    }

    it('resolves row anchors and compensates preceding insertions inside the transaction', () => {
        const h = createHarness();
        h.controller.onRowReorderStart({ fromIndex: 1, count: 1 });
        h.context.rowState!.targetIndex = 4;
        h.transaction.before = () => h.rows.unshift({ ...h.rows[0], id: 'remote' });
        h.controller.onRowReorderEnd({ commit: true });
        expect(h.transact).toHaveBeenCalledTimes(1);
        expect(h.moveBlocks).toHaveBeenCalledTimes(1);
        expect(h.moveBlocks).toHaveBeenCalledWith('table', 2, 1, 'table', 4);
        expect(h.context.activeRowRange).toEqual([-1, -1]);
        expect(h.context.clearSelected).toHaveBeenCalledTimes(1);
        expect(h.context.clearActiveCellsRange).toHaveBeenCalledTimes(1);
    });

    for (const change of ['deleted', 'split'] as const) {
        it(`aborts when the row source is ${change} by collaboration`, () => {
            const h = createHarness(5);
            h.controller.onRowReorderStart({ fromIndex: 1, count: 2 });
            h.context.rowState!.targetIndex = 5;
            h.transaction.before = () => {
                if (change === 'deleted')
                    h.rows.splice(1, 1);
                else
                    h.rows.splice(2, 0, { ...h.rows[0], id: 'remote' });
            };
            h.controller.onRowReorderEnd({ commit: true });
            expect(h.moveBlocks).not.toHaveBeenCalled();
            expect(h.context.rowState).toBeNull();
        });
    }

    it('moves every row and its widths in one transaction after a coherent column drift', () => {
        const h = createHarness();
        h.widths.splice(0, 4, 10, 20, 30, 40);
        h.controller.onColReorderStart({ fromIndex: 1, count: 1 });
        h.context.colState!.targetIndex = 4;
        h.transaction.before = () => {
            h.cells.forEach((row, r) => row.unshift({ ...row[0], id: `remote-${r}` }));
            h.widths.unshift(5);
        };
        h.controller.onColReorderEnd({ commit: true });
        expect(h.transact).toHaveBeenCalledTimes(1);
        expect(vi.mocked(h.moveBlocks).mock.calls).toEqual(h.rows.map(row => [row.id, 2, 1, row.id, 4]));
        expect(h.updateProps).toHaveBeenCalledTimes(1);
        expect(h.updateProps).toHaveBeenCalledWith({ colWidths: [5, 10, 30, 40, 20] });
        expect(h.context.activeColRange).toEqual([-1, -1]);
        expect(h.context.clearActiveCellsRange).toHaveBeenCalledTimes(1);
    });

    for (const change of ['row-count', 'uneven-drift', 'deleted', 'split', 'missing-width'] as const) {
        it(`validates ${change} before moving any column or updating widths`, () => {
            const h = createHarness(4, 5);
            h.controller.onColReorderStart({ fromIndex: 1, count: 2 });
            h.context.colState!.targetIndex = 5;
            h.transaction.before = () => {
                if (change === 'row-count')
                    h.rows.pop();
                else if (change === 'uneven-drift')
                    h.cells[0].unshift({ ...h.cells[0][0], id: 'remote' });
                else if (change === 'deleted')
                    h.cells[0].splice(1, 1);
                else if (change === 'split')
                    h.cells[0].splice(2, 0, { ...h.cells[0][0], id: 'remote' });
                else
                    h.widths.splice(0, h.widths.length, 100);
            };
            h.controller.onColReorderEnd({ commit: true });
            expect(h.moveBlocks).not.toHaveBeenCalled();
            expect(h.updateProps).not.toHaveBeenCalled();
            expect(h.context.colState).toBeNull();
        });
    }

    it('keeps menu moves dispatched through the original row and column entrypoints', () => {
        const h = createHarness();
        h.controller.menuMove('row', 1);
        expect(h.context.onRowReorderStart).toHaveBeenCalledTimes(1);
        expect(h.context.onRowReorderStart).toHaveBeenCalledWith({ fromIndex: 1, count: 1 });
        expect(h.context.onRowReorderMove).toHaveBeenCalledTimes(1);
        expect(h.context.onRowReorderMove).toHaveBeenCalledWith({ cursorY: 181 });
        expect(h.context.onRowReorderEnd).toHaveBeenCalledTimes(1);
        expect(h.context.onRowReorderEnd).toHaveBeenCalledWith({ commit: true });
        h.controller.menuMove('col', 1);
        expect(h.context.onColReorderStart).toHaveBeenCalledTimes(1);
        expect(h.context.onColReorderStart).toHaveBeenCalledWith({ fromIndex: 1, count: 1 });
        expect(h.context.onColReorderMove).toHaveBeenCalledTimes(1);
        expect(h.context.onColReorderMove).toHaveBeenCalledWith({ cursorX: 401 });
        expect(h.context.onColReorderEnd).toHaveBeenCalledTimes(1);
        expect(h.context.onColReorderEnd).toHaveBeenCalledWith({ commit: true });
        expect(h.context.rowState).toBeNull();
        expect(h.context.colState).toBeNull();
    });
});
