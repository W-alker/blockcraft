import { Subject } from 'rxjs';
import type { TableCellSelectionContext } from './table-cell-selection-context';
import { TableCellSelectionController } from './table-cell-selection-controller';
import type { TableCellBlockComponent } from './table-cell.block';

describe('TableCellSelectionController gesture lifecycle', () => {
    function createHarness() {
        const host = document.createElement('table');
        const cellHost = document.createElement('td');
        host.appendChild(cellHost);
        const cell = { id: 'origin', hostElement: cellHost } as unknown as TableCellBlockComponent;
        const onDestroy$ = new Subject<void>();
        const blur = vi.fn().mockName('blur');
        const endSelect = vi.fn().mockName('endSelect');
        const handleNativeMouseOver = vi.fn().mockName('handleNativeMouseOver');
        const context = {
            hostElement: host,
            onDestroy$,
            startSelectingCell: null,
            lastSelectingCell: null,
            activeRowRange: [-1, -1],
            activeColRange: [-1, -1],
            doc: {
                ngZone: { runOutsideAngular: (callback: () => unknown) => callback() },
                selection: { blur },
            },
            getModelGrid: () => null,
            getContinuations: () => undefined,
            closestCellId: () => undefined,
            markForCheck: () => { },
            handleNativeMouseOver,
            endSelect,
        } as unknown as TableCellSelectionContext;
        const controller = new TableCellSelectionController(context);
        context.clearSelected = () => controller.projection.clearSelected();
        context.selectCell = target => controller.projection.selectCell(target);
        function destroy() {
            onDestroy$.next();
            onDestroy$.complete();
            controller.cancelPendingDragSelection();
            controller.releaseGestureOrigins();
        }
        return { controller, context, cell, cellHost, host, blur, endSelect, handleNativeMouseOver, destroy };
    }

    it('keeps same-cell text selection native and paints the origin before blurring on promotion', () => {
        const h = createHarness();
        try {
            const down = new MouseEvent('mousedown', { button: 0, cancelable: true });
            h.controller.beginGesture(down, h.cell, undefined);
            const sameCellSelection = new Event('selectstart', { cancelable: true });
            document.dispatchEvent(sameCellSelection);
            expect(down.defaultPrevented).toBe(false);
            expect(sameCellSelection.defaultPrevented).toBe(false);
            expect(h.blur).not.toHaveBeenCalled();
            expect(h.controller.selectedCount).toBe(0);

            h.blur.mockImplementation(() => {
                expect(h.host.classList.contains('is-selecting-cell')).toBe(true);
                expect(h.cellHost.classList.contains('bc-table-cell-selected')).toBe(true);
            });
            h.cellHost.dispatchEvent(new MouseEvent('mouseleave'));

            expect(h.context.startSelectingCell).toBe(h.cell);
            expect(h.controller.pendingStart).toBeNull();
            expect(h.blur).toHaveBeenCalledTimes(1);
            const crossCellSelection = new Event('selectstart', { cancelable: true });
            document.dispatchEvent(crossCellSelection);
            expect(crossCellSelection.defaultPrevented).toBe(true);
        }
        finally {
            h.destroy();
        }
    });

    it('flushes the last target before ending once and releases the origin listener on mouseup', () => {
        const h = createHarness();
        try {
            h.controller.beginGesture(new MouseEvent('mousedown'), h.cell, undefined);
            // Promotion may also come from the window move / cell-over path,
            // leaving the once-only origin listener armed until release.
            h.controller.startCellSelection(h.cell);
            const order: string[] = [];
            vi.spyOn(h.controller, 'flushPendingDragSelection').mockImplementation(() => order.push('flush'));
            h.endSelect.mockImplementation(() => order.push('end'));
            const promote = vi.spyOn(h.controller, 'startCellSelection');

            window.dispatchEvent(new MouseEvent('mouseup', { button: 2 }));
            expect(order).toEqual([]);
            const release = new MouseEvent('mouseup', { button: 0, cancelable: true });
            window.dispatchEvent(release);
            window.dispatchEvent(new MouseEvent('mouseup', { button: 0 }));
            h.context.startSelectingCell = null;
            h.controller.pendingStart = h.cell;
            h.cellHost.dispatchEvent(new MouseEvent('mouseleave'));

            expect(release.defaultPrevented).toBe(true);
            expect(order).toEqual(['flush', 'end']);
            expect(h.endSelect).toHaveBeenCalledTimes(1);
            expect(promote).not.toHaveBeenCalled();
        }
        finally {
            h.destroy();
        }
    });

    it('removes pending origin and global listeners on destruction without finishing a selection', () => {
        const h = createHarness();
        h.controller.beginGesture(new MouseEvent('mousedown'), h.cell, undefined);
        const promote = vi.spyOn(h.controller, 'startCellSelection');
        h.destroy();
        h.controller.releaseGestureOrigins();

        // The pending cell deliberately remains armed: only listener cleanup can
        // prevent this event from promoting the gesture after the owner is gone.
        expect(h.controller.pendingStart).toBe(h.cell);
        h.cellHost.dispatchEvent(new MouseEvent('mouseleave'));
        const moveEvent = typeof PointerEvent === 'undefined' ? 'mousemove' : 'pointermove';
        window.dispatchEvent(new MouseEvent(moveEvent, { buttons: 1 }));
        h.context.startSelectingCell = h.cell;
        const selectionStart = new Event('selectstart', { cancelable: true });
        document.dispatchEvent(selectionStart);
        window.dispatchEvent(new MouseEvent('mouseup', { button: 0 }));

        expect(promote).not.toHaveBeenCalled();
        expect(h.handleNativeMouseOver).not.toHaveBeenCalled();
        expect(selectionStart.defaultPrevented).toBe(false);
        expect(h.blur).not.toHaveBeenCalled();
        expect(h.endSelect).not.toHaveBeenCalled();
    });

    it('re-projects cell highlights when Undo restores the same table-cell rectangle while edgeMenuOpen is still true', () => {
        const h = createHarness();
        try {
            const cell00 = { id: 'c00', hostElement: document.createElement('td') } as unknown as TableCellBlockComponent;
            const cell01 = { id: 'c01', hostElement: document.createElement('td') } as unknown as TableCellBlockComponent;
            const cell10 = { id: 'c10', hostElement: document.createElement('td') } as unknown as TableCellBlockComponent;
            const cell11 = { id: 'c11', hostElement: document.createElement('td') } as unknown as TableCellBlockComponent;
            const byId = new Map<string, TableCellBlockComponent>([
                ['c00', cell00], ['c01', cell01], ['c10', cell10], ['c11', cell11],
            ]);
            const coords = new Map<string, {
                rowIdx: number;
                colIdx: number;
            }>([
                ['c00', { rowIdx: 0, colIdx: 0 }],
                ['c01', { rowIdx: 0, colIdx: 1 }],
                ['c10', { rowIdx: 1, colIdx: 0 }],
                ['c11', { rowIdx: 1, colIdx: 1 }],
            ]);

            Object.assign(h.context as any, {
                id: 'table-1',
                edgeMenuOpen: true,
                isReadonly: false,
                tableMenu: { selectionKind: 'cells', rowIndex: 0, rowCount: 2, colIndex: 0, colCount: 2 },
                resolveEdgeMenuSpan: () => ({ start: [0, 0] as [
                        number,
                        number
                    ], end: [1, 1] as [
                        number,
                        number
                    ] }),
                closeSubmenu: vi.fn().mockName('closeSubmenu'),
                hideMenu: vi.fn().mockName('hideMenu'),
                showMenu: vi.fn().mockName('showMenu'),
                scheduleEdgeControls: vi.fn().mockName('scheduleEdgeControls'),
                getLiveBlockById: (id: string) => byId.get(id) ?? null,
                isTableCellBlock: (block: unknown) => !!block,
                getCellCoordinate: (target: TableCellBlockComponent) => coords.get(target.id) ?? null,
                confirmSelection: (start: [
                    number,
                    number
                ], end: [
                    number,
                    number
                ]) => ({ start, end }),
                getCellsMatrixByCoordinates: () => [[cell00, cell01], [cell10, cell11]],
            });

            // Simulate post-merge state: highlight was cleared while floating toolbar remained open on [0,0]~[1,1].
            h.controller.projection.clearSelected();
            expect(h.controller.selectedCount).toBe(0);

            // Undo replays the pre-merge table-cell selection for the exact same rectangle [0,0]~[1,1].
            const restoredSelection = {
                anchor: { type: 'table-cell', blockId: 'c00', tableId: 'table-1' },
                head: { type: 'table-cell', blockId: 'c11', tableId: 'table-1' },
                start: { type: 'table-cell', blockId: 'c00', tableId: 'table-1' },
                end: { type: 'table-cell', blockId: 'c11', tableId: 'table-1' },
                firstBlock: cell00,
                collapsed: false,
                getTableCellSelection: () => ({ tableId: 'table-1', anchorCellId: 'c00', headCellId: 'c11' }),
            } as any;

            h.controller.syncTableFocusUi(restoredSelection);

            expect(h.controller.selectedCount).toBe(4);
            expect(cell00.hostElement.classList.contains('bc-table-cell-selected')).toBe(true);
            expect(cell11.hostElement.classList.contains('bc-table-cell-selected')).toBe(true);
            expect((h.context as any).showMenu).toHaveBeenCalled();
        }
        finally {
            h.destroy();
        }
    });

    it('clears stale cell highlights and disposes floating toolbar when non-table-cell selection or Undo null arrives while edgeMenuOpen is true', () => {
        const h = createHarness();
        try {
            const cell00 = { id: 'c00', flavour: 'table-cell', props: {}, hostElement: document.createElement('td'), getIndexOfParent: () => 0 } as unknown as TableCellBlockComponent;
            const cell01 = { id: 'c01', flavour: 'table-cell', props: {}, hostElement: document.createElement('td'), getIndexOfParent: () => 1 } as unknown as TableCellBlockComponent;
            const p0 = { id: 'p0', flavour: 'paragraph', hostElement: document.createElement('div') } as any;
            cell00.hostElement.setAttribute('data-block-id', 'c00');
            cell00.hostElement.appendChild(p0.hostElement);
            h.host.appendChild(cell00.hostElement);
            h.host.appendChild(cell01.hostElement);

            const byId = new Map<string, any>([['c00', cell00], ['c01', cell01], ['p0', p0]]);
            const disposeToolbar = vi.fn().mockName('disposeToolbar');
            const closeSubmenu = vi.fn().mockName('closeSubmenu');
            const hideMenu = vi.fn().mockName('hideMenu').mockImplementation(() => { (h.context as any).edgeMenuOpen = false; });
            const showMenu = vi.fn().mockName('showMenu');
            const undoRedoing$ = { value: false };

            Object.assign(h.context as any, {
                id: 'table-1',
                edgeMenuOpen: true,
                isReadonly: false,
                tableMenu: { selectionKind: 'cells', rowIndex: 0, rowCount: 1, colIndex: 0, colCount: 2 },
                doc: {
                    ...h.context.doc,
                    crud: { undoManager: { undoRedoing$ } },
                },
                resolveEdgeMenuSpan: () => ({ start: [0, 0] as [
                        number,
                        number
                    ], end: [0, 1] as [
                        number,
                        number
                    ] }),
                disposeToolbar,
                closeSubmenu,
                hideMenu,
                showMenu,
                scheduleEdgeControls: vi.fn().mockName('scheduleEdgeControls'),
                getLiveBlockById: (id: string) => byId.get(id) ?? null,
                isTableCellBlock: (block: unknown) => (block as any)?.flavour === 'table-cell',
                getCellCoordinate: (target: TableCellBlockComponent) => target === cell00 ? { rowIdx: 0, colIdx: 0 } : { rowIdx: 0, colIdx: 1 },
            });

            h.controller.projection.selectCell(cell00);
            h.controller.projection.selectCell(cell01);
            expect(h.controller.selectedCount).toBe(2);

            // 1) Redo/navigation restores a collapsed text caret inside c00 while edgeMenuOpen was still true.
            const textSel = {
                anchor: { type: 'text', blockId: 'p0', offset: 0 },
                head: { type: 'text', blockId: 'p0', offset: 0 },
                start: { type: 'text', blockId: 'p0', offset: 0 },
                end: { type: 'text', blockId: 'p0', offset: 0 },
                firstBlock: p0,
                collapsed: true,
                getTableCellSelection: () => null,
            } as any;
            h.controller.syncTableFocusUi(textSel);

            expect(h.controller.selectedCount).toBe(0);
            expect(cell00.hostElement.classList.contains('bc-table-cell-selected')).toBe(false);
            expect(cell01.hostElement.classList.contains('bc-table-cell-selected')).toBe(false);
            expect(h.context.edgeMenuOpen).toBe(false);
            expect(disposeToolbar).toHaveBeenCalledTimes(1);
            expect(showMenu).toHaveBeenCalledWith({ rowIndex: 0, colIndex: 0, selectionKind: 'cell' });

            // 2) Undo transient null while undoRedoing$ is true must also clear edgeMenuOpen & projection.
            h.controller.projection.selectCell(cell00);
            h.context.edgeMenuOpen = true;
            undoRedoing$.value = true;
            h.controller.syncTableFocusUi(null);

            expect(h.controller.selectedCount).toBe(0);
            expect(hideMenu).toHaveBeenCalled();
            expect(h.context.edgeMenuOpen).toBe(false);
        }
        finally {
            h.destroy();
        }
    });

    it('does not mutate startSelectingCell when getSelectedCellsCoordinates reads a selected cell', () => {
        const h = createHarness();
        try {
            const cell00 = {
                id: 'c00',
                flavour: 'table-cell',
                parentId: 'r0',
                props: {},
                hostElement: document.createElement('td'),
                getIndexOfParent: () => 0,
            } as unknown as TableCellBlockComponent;
            h.host.appendChild(cell00.hostElement);
            Object.assign(h.context as any, {
                childrenIds: ['r0'],
                doc: {
                    ...h.context.doc,
                    selection: { value: { firstBlock: cell00 } },
                },
                getLiveBlockById: (id: string) => id === 'c00' ? cell00 : null,
                isTableCellBlock: (block: unknown) => (block as any)?.flavour === 'table-cell',
            });

            const coords = h.controller.getSelectedCellsCoordinates();
            expect(coords).toEqual({ start: [0, 0], end: [0, 0] });
            expect(h.context.startSelectingCell).toBeNull();
            expect(h.context.lastSelectingCell).toBeNull();
        }
        finally {
            h.destroy();
        }
    });

    it('skips hidden merged cells when selecting a row via row bar', () => {
        const h = createHarness();
        try {
            const hidden0 = { id: 'c10', flavour: 'table-cell', props: { display: 'none' }, hostElement: document.createElement('td'), getIndexOfParent: () => 0 } as unknown as TableCellBlockComponent;
            const hidden1 = { id: 'c11', flavour: 'table-cell', props: { display: 'none' }, hostElement: document.createElement('td'), getIndexOfParent: () => 1 } as unknown as TableCellBlockComponent;
            const visible2 = { id: 'c12', flavour: 'table-cell', props: {}, hostElement: document.createElement('td'), getIndexOfParent: () => 2 } as unknown as TableCellBlockComponent;
            const selectBlock = vi.fn().mockName('selectBlock');
            const showMenu = vi.fn().mockName('showMenu');
            const row1 = {
                getChildrenByIndex: (idx: number) => [hidden0, hidden1, visible2][idx],
            };

            Object.assign(h.context as any, {
                rowLength: 2,
                colLength: 3,
                doc: {
                    ...h.context.doc,
                    selection: { blur: h.blur, selectBlock },
                },
                getChildByIndex: () => row1,
                getCellsMatrixByCoordinates: () => [[hidden0, hidden1, visible2]],
                showMenu,
            });

            h.controller.onRowBarSelected([1, 1]);

            expect(selectBlock).toHaveBeenCalledTimes(1);

            expect(selectBlock).toHaveBeenCalledWith(visible2);
            expect(h.controller.selectedCount).toBe(1);
            expect(visible2.hostElement.classList.contains('bc-table-cell-selected')).toBe(true);
            expect(hidden0.hostElement.classList.contains('bc-table-cell-selected')).toBe(false);
            expect(hidden1.hostElement.classList.contains('bc-table-cell-selected')).toBe(false);
        }
        finally {
            h.destroy();
        }
    });
});
