import { Subject } from 'rxjs';
import type { TableEdgeUiContext } from './table-edge-ui-context';
import { TableEdgeUiController } from './table-edge-ui-controller';

describe('TableEdgeUiController lifecycle and model anchors', () => {
    it('binds the original table and releases listeners before recreating an edge overlay', () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const table = Object.create(null) as BlockCraft.IBlockComponents['table'];
        const onDestroy$ = new Subject<void>();
        const rowBar = {}, colBar = {};
        const ref = {
            setInput: vi.fn().mockName('setInput'),
            instance: { rowBar, colBar },
            changeDetectorRef: { detectChanges: vi.fn().mockName('detectChanges') },
        };
        let close: () => void = () => undefined;
        const overlay = {
            hostElement: document.createElement('div'),
            overlayElement: document.createElement('div'),
            dispose: vi.fn().mockName('dispose').mockImplementation(() => close()),
        };
        const create = vi.fn().mockName('createGlobalOverlay').mockImplementation((options, signal, onClose) => {
            close = onClose;
            return { componentRef: ref, overlayRef: overlay };
        });
        const context = {
            table, hostElement: host, onDestroy$,
            doc: { overlayService: { createGlobalOverlay: create }, ngZone: { runOutsideAngular: (run: () => void) => run() } },
            rowReordering: false, colReordering: false,
            keepEdgeHover: () => controller.keepEdgeHover(),
        } as unknown as TableEdgeUiContext;
        const controller = new TableEdgeUiController(context);
        const schedule = vi.spyOn(controller, 'scheduleRefresh').mockReturnValue(undefined);
        try {
            controller.ensureEdges();
            controller.ensureEdges();
            expect(create).toHaveBeenCalledTimes(1);
            expect(ref.setInput).toHaveBeenCalledTimes(1);
            expect(ref.setInput).toHaveBeenCalledWith('table', table);
            expect(context.rowBarComponent).toBe(rowBar as typeof context.rowBarComponent);
            expect(context.colBarComponent).toBe(colBar as typeof context.colBarComponent);
            window.dispatchEvent(new Event('resize'));
            expect(schedule).toHaveBeenCalledTimes(1);

            controller.disposeEdges();
            schedule.mockClear();
            window.dispatchEvent(new Event('resize'));
            document.dispatchEvent(new Event('scroll'));
            expect(schedule).not.toHaveBeenCalled();
            expect(context.rowBarComponent).toBeUndefined();
            expect(context.colBarComponent).toBeUndefined();

            controller.ensureEdges();
            expect(create).toHaveBeenCalledTimes(2);
            window.dispatchEvent(new Event('resize'));
            expect(schedule).toHaveBeenCalledTimes(1);
            controller.disposeEdges();
            controller.disposeEdges();
            expect(overlay.dispose).toHaveBeenCalledTimes(2);
        }
        finally {
            controller.disposeEdges();
            onDestroy$.next();
            onDestroy$.complete();
            host.remove();
        }
    });

    it('coalesces delayed actions and cancels action and hover work during disposal', () => {
        vi.useFakeTimers();
        let gone = false;
        const finish = vi.fn().mockName('finishCellAction');
        const context = {
            isGone: () => gone,
            finishCellAction: finish,
            rowReordering: false, colReordering: false,
            keepEdgeHover: () => controller.keepEdgeHover(),
        } as unknown as TableEdgeUiContext;
        const controller = new TableEdgeUiController(context);
        const schedule = vi.spyOn(controller, 'scheduleRefresh').mockReturnValue(undefined);
        try {
            controller.finishEdgeCellAction();
            controller.finishEdgeCellAction();
            vi.advanceTimersByTime(0);
            expect(finish).toHaveBeenCalledTimes(1);

            controller.finishEdgeCellAction();
            controller.cancelPendingAction();
            controller.tableHovered = controller.hoverVisible = true;
            controller.releaseEdgeHover();
            controller.disposeEdges();
            vi.advanceTimersByTime(1000);
            expect(finish).toHaveBeenCalledTimes(1);
            expect(controller.tableHovered).toBe(true);
            expect(controller.hoverVisible).toBe(true);
            expect(schedule).not.toHaveBeenCalled();

            gone = true;
            controller.finishEdgeCellAction();
            vi.advanceTimersByTime(0);
            expect(finish).toHaveBeenCalledTimes(1);
        }
        finally {
            controller.cancelPendingAction();
            controller.keepEdgeHover();
            vi.useRealTimers();
        }
    });

    it('resolves the captured row and column IDs after insertions and first-row changes', () => {
        const state = { rows: ['r0', 'r1', 'r2'], cells: ['c0', 'c1', 'c2'], firstCells: ['c0', 'c1', 'c2'], anchorRowExists: true };
        const context = {
            hostElement: document.createElement('div'),
            get childrenIds() { return state.rows; },
            get firstRow() { return { childrenIds: state.firstCells }; },
            doc: {
                model: {
                    exists: (id: string) => id === 'r0' && state.anchorRowExists,
                    getChildrenIds: () => state.cells,
                }
            },
            isReadonly: false, isFullscreen: false, isSelectingCell: false,
            menu: { visible: false },
        } as unknown as TableEdgeUiContext;
        const controller = new TableEdgeUiController(context);
        vi.spyOn(controller, 'isUiLive').mockReturnValue(true);
        vi.spyOn(controller, 'canShowToolbar').mockReturnValue(true);
        vi.spyOn(controller, 'scheduleRefresh').mockReturnValue(undefined);
        controller.showMenu({ rowIndex: 1, colIndex: 1, colCount: 2, selectionKind: 'cells' });

        state.rows = ['new-row', 'r0', 'r1', 'r2'];
        state.firstCells = ['foreign-cell'];
        state.cells = ['new-cell', 'c0', 'c1', 'c2'];
        expect(controller.resolveMenuSpan()).toEqual({ start: [2, 2], end: [2, 3] });

        // 列锚点绑定原首行 ID，不能改用当前首行重新解释列索引。
        state.anchorRowExists = false;
        expect(controller.resolveMenuColSpan()).toBeNull();
        expect(controller.resolveMenuSpan()).toBeNull();
        state.anchorRowExists = true;
        state.rows = ['new-row', 'r0', 'r2'];
        expect(controller.resolveMenuRowSpan()).toBeNull();
        expect(controller.resolveEdgeMenuTarget()).toBeNull();
    });

    it('keeps the controller handle mounted while its dropdown menu is open, and cleans up after it closes', () => {
        const host = document.createElement('div');
        const scroller = document.createElement('div');
        const tableEl = document.createElement('table');
        scroller.appendChild(tableEl);
        host.appendChild(scroller);
        document.body.appendChild(host);
        const rect = new DOMRect(100, 100, 400, 200);
        vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(rect);
        vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(rect);
        vi.spyOn(tableEl, 'getBoundingClientRect').mockReturnValue(rect);

        const onDestroy$ = new Subject<void>();
        const controllerMenuOpenChange = new Subject<boolean>();
        const rowBar = {}, colBar = {};
        const update = vi.fn().mockName('update');
        const ref = {
            setInput: vi.fn().mockName('setInput'),
            instance: {
                rowBar,
                colBar,
                isControllerMenuOpen: false,
                controllerMenuOpenChange,
                update,
            },
            changeDetectorRef: { detectChanges: vi.fn().mockName('detectChanges') },
        };
        let close: () => void = () => undefined;
        const overlay = {
            hostElement: document.createElement('div'),
            overlayElement: document.createElement('div'),
            dispose: vi.fn().mockName('dispose').mockImplementation(() => {
                ref.instance.isControllerMenuOpen = false;
                controllerMenuOpenChange.next(false);
                close();
            }),
        };
        const create = vi.fn().mockName('createGlobalOverlay').mockImplementation((_options, _signal, onClose) => {
            close = onClose;
            return { componentRef: ref, overlayRef: overlay };
        });
        const context = {
            id: 'table-1',
            table: Object.create(null),
            hostElement: host,
            scroller,
            onDestroy$,
            isReadonly: false,
            isFullscreen: false,
            isSelectingCell: false,
            rowReordering: false,
            colReordering: false,
            resizingColumn: false,
            activeRowRange: [-1, -1] as [
                number,
                number
            ],
            activeColRange: [-1, -1] as [
                number,
                number
            ],
            pageBreakGaps: {},
            menu: { visible: false, left: 0, top: 0, width: 0, height: 0, rowIndex: 0, rowCount: 1, colIndex: 0, colCount: 1, selectionKind: 'cell' as const },
            doc: {
                isReadonly: false,
                scrollContainer: host,
                model: { exists: () => true },
                overlayService: { createGlobalOverlay: create },
                ngZone: { runOutsideAngular: (run: () => void) => run() },
                selection: { value: null },
            },
            keepEdgeHover: () => controller.keepEdgeHover(),
            isGone: () => false,
            markForCheck: () => undefined,
            markLocalForCheck: () => undefined,
            refreshProjection: () => controller.refresh(),
        } as unknown as TableEdgeUiContext;

        const controller = new TableEdgeUiController(context);
        const schedule = vi.spyOn(controller, 'scheduleRefresh').mockReturnValue(undefined);
        try {
            controller.tableHovered = true;
            controller.refresh();
            expect(update).toHaveBeenCalledTimes(1);
            expect(vi.mocked(update).mock.lastCall![0].controller).not.toBeNull();

            // Hover-opened menu stays open after leaving edge controls (tableHovered=false, hasFocus=false).
            ref.instance.isControllerMenuOpen = true;
            controllerMenuOpenChange.next(true);
            controller.tableHovered = false;
            controller.hasFocus = false;
            controller.menuOpen = false;
            controller.refresh();
            expect(overlay.dispose).not.toHaveBeenCalled();
            expect(vi.mocked(update).mock.lastCall![0].controller).not.toBeNull();

            // Closing the dropdown menu triggers a refresh and disposes the edge overlay.
            ref.instance.isControllerMenuOpen = false;
            controllerMenuOpenChange.next(false);
            expect(schedule).toHaveBeenCalledTimes(1);
            schedule.mockClear();
            controller.refresh();
            expect(overlay.dispose).toHaveBeenCalledTimes(1);
            expect(schedule).not.toHaveBeenCalled();
        }
        finally {
            controller.disposeEdges();
            onDestroy$.next();
            onDestroy$.complete();
            host.remove();
        }
    });
});
