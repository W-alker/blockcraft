import {ChangeDetectorRef, ElementRef} from '@angular/core';
import {FixedToolbarLayoutController} from './fixed-toolbar-layout.controller';

describe('FixedToolbarLayoutController lifecycle', () => {
  it('coalesces resize notifications and cancels the pending fit on destroy', () => {
    const host = document.createElement('div');
    host.innerHTML = '<div class="toolbar-body"><div class="toolbar-section"></div></div>';
    const body = host.querySelector('.toolbar-body')!;
    Object.defineProperty(body, 'clientWidth', {value: 320});
    Object.defineProperty(body, 'scrollWidth', {value: 600});
    const queued = new Map<number, FrameRequestCallback>();
    let frameId = 0;
    spyOn(window, 'requestAnimationFrame').and.callFake(callback => {
      queued.set(++frameId, callback);
      return frameId;
    });
    const cancel = spyOn(window, 'cancelAnimationFrame');
    const observe = jasmine.createSpy('observe');
    const disconnect = jasmine.createSpy('disconnect');
    let notify!: ResizeObserverCallback;
    spyOn(window, 'ResizeObserver').and.callFake(function (callback: ResizeObserverCallback) {
      notify = callback;
      return {observe, disconnect, unobserve() {}} as unknown as ResizeObserver;
    });
    const cdr = jasmine.createSpyObj<ChangeDetectorRef>('cdr', ['markForCheck']);
    const controller = new FixedToolbarLayoutController(cdr, new ElementRef(host));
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
    expect(controller.overflowedGroups.has('spacing')).toBeTrue();
    expect(controller.overflowedGroups.has('formula')).toBeTrue();
    expect(frameId).toBe(2);
    controller.destroy();
    expect(cancel).toHaveBeenCalledOnceWith(2);
    expect(disconnect).toHaveBeenCalledTimes(1);
    const checks = cdr.markForCheck.calls.count();
    queued.get(2)!(0);
    expect(cdr.markForCheck.calls.count()).toBe(checks);
    expect(frameId).toBe(2);
  });
});
