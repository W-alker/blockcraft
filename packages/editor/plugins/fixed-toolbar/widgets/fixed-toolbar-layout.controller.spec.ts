import { ChangeDetectorRef, ElementRef } from '@angular/core';
import { FixedToolbarLayoutController } from './fixed-toolbar-layout.controller';

describe('FixedToolbarLayoutController lifecycle', () => {
    it('coalesces resize notifications and cancels the pending fit on destroy', () => {
        const host = document.createElement('div');
        host.innerHTML = '<div class="toolbar-body"><div class="toolbar-section"></div></div>';
        const body = host.querySelector('.toolbar-body')!;
        Object.defineProperty(body, 'clientWidth', { value: 320 });
        Object.defineProperty(body, 'scrollWidth', { value: 600 });
        const queued = new Map<number, FrameRequestCallback>();
        let frameId = 0;
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
            queued.set(++frameId, callback);
            return frameId;
        });
        const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockReturnValue(undefined);
        const observe = vi.fn().mockName('observe');
        const disconnect = vi.fn().mockName('disconnect');
        let notify!: ResizeObserverCallback;
        vi.spyOn(window, 'ResizeObserver').mockImplementation(function (callback: ResizeObserverCallback) {
            notify = callback;
            return { observe, disconnect, unobserve() { } } as unknown as ResizeObserver;
        });
        const cdr = {
            markForCheck: vi.fn().mockName("cdr.markForCheck")
        };
        const controller = new FixedToolbarLayoutController(cdr as any, new ElementRef(host));
        controller.observeToolbarWidth();
        const entries: ResizeObserverEntry[] = [{
                target: host,
                contentRect: new DOMRect(0, 0, 320, 0),
                borderBoxSize: [],
                contentBoxSize: [],
                devicePixelContentBoxSize: [],
            }];
        notify(entries, {} as ResizeObserver);
        notify(entries, {} as ResizeObserver);
        expect(observe).toHaveBeenCalledTimes(2);
        expect(queued.size).toBe(1);
        queued.get(1)!(0);
        expect(controller.overflowedGroups.has('spacing')).toBe(true);
        expect(controller.overflowedGroups.has('formula')).toBe(true);
        expect(frameId).toBe(2);
        controller.destroy();
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(cancel).toHaveBeenCalledWith(2);
        expect(disconnect).toHaveBeenCalledTimes(1);
        const checks = vi.mocked(cdr.markForCheck).mock.calls.length;
        queued.get(2)!(0);
        expect(vi.mocked(cdr.markForCheck).mock.calls.length).toBe(checks);
        expect(frameId).toBe(2);
    });
});
