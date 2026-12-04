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
    const blur = jasmine.createSpy('blur');
    const endSelect = jasmine.createSpy('endSelect');
    const handleNativeMouseOver = jasmine.createSpy('handleNativeMouseOver');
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
      markForCheck: () => {},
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
      expect(down.defaultPrevented).toBeFalse();
      expect(sameCellSelection.defaultPrevented).toBeFalse();
      expect(h.blur).not.toHaveBeenCalled();
      expect(h.controller.selectedCount).toBe(0);

      h.blur.and.callFake(() => {
        expect(h.host.classList.contains('is-selecting-cell')).toBeTrue();
        expect(h.cellHost.classList.contains('bc-table-cell-selected')).toBeTrue();
      });
      h.cellHost.dispatchEvent(new MouseEvent('mouseleave'));

      expect(h.context.startSelectingCell).toBe(h.cell);
      expect(h.controller.pendingStart).toBeNull();
      expect(h.blur).toHaveBeenCalledTimes(1);
      const crossCellSelection = new Event('selectstart', { cancelable: true });
      document.dispatchEvent(crossCellSelection);
      expect(crossCellSelection.defaultPrevented).toBeTrue();
    } finally {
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
      spyOn(h.controller, 'flushPendingDragSelection').and.callFake(() => order.push('flush'));
      h.endSelect.and.callFake(() => order.push('end'));
      const promote = spyOn(h.controller, 'startCellSelection').and.callThrough();

      window.dispatchEvent(new MouseEvent('mouseup', { button: 2 }));
      expect(order).toEqual([]);
      const release = new MouseEvent('mouseup', { button: 0, cancelable: true });
      window.dispatchEvent(release);
      window.dispatchEvent(new MouseEvent('mouseup', { button: 0 }));
      h.context.startSelectingCell = null;
      h.controller.pendingStart = h.cell;
      h.cellHost.dispatchEvent(new MouseEvent('mouseleave'));

      expect(release.defaultPrevented).toBeTrue();
      expect(order).toEqual(['flush', 'end']);
      expect(h.endSelect).toHaveBeenCalledTimes(1);
      expect(promote).not.toHaveBeenCalled();
    } finally {
      h.destroy();
    }
  });

  it('removes pending origin and global listeners on destruction without finishing a selection', () => {
    const h = createHarness();
    h.controller.beginGesture(new MouseEvent('mousedown'), h.cell, undefined);
    const promote = spyOn(h.controller, 'startCellSelection').and.callThrough();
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
    expect(selectionStart.defaultPrevented).toBeFalse();
    expect(h.blur).not.toHaveBeenCalled();
    expect(h.endSelect).not.toHaveBeenCalled();
  });
});
