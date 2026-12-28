import { DocOverlayService, getPositionWithOffset, type OverlayPosition } from './overlay.service';
import { setZoomRectCapabilitiesForTest } from '../utils/visual-rect';
import type { ConnectedPosition } from '@angular/cdk/overlay';
import { BehaviorSubject, Subject } from 'rxjs';

class TestOverlayComponent {
}

describe('DocOverlayService', () => {
    function createOverlayHarness(initialReadonly = false) {
        const positionChanges = new Subject<void>();
        const backdropClick$ = new Subject<void>();
        const detachments$ = new Subject<void>();
        const readonlySwitch$ = new BehaviorSubject<boolean>(initialReadonly);
        const docDestroy$ = new Subject<void>();
        const blockDestroy$ = new Subject<void>();
        const close$ = new Subject<void>();
        const scrollContainer = document.createElement('div');
        const targetElement = document.createElement('div');
        const overlayElement = document.createElement('div');
        const overlayHost = document.createElement('div');
        document.body.append(scrollContainer, targetElement, overlayHost);
        overlayHost.appendChild(overlayElement);

        const order: string[] = [];
        let positions: ConnectedPosition[] = [];
        const releaseBlockViewLease = vi.fn().mockName('releaseBlockViewLease');
        const flexiblePosition = {
            get positions() { return positions; },
            positionChanges,
            setOrigin: vi.fn().mockName('setOrigin').mockImplementation(() => flexiblePosition),
            withFlexibleDimensions: vi.fn().mockName('withFlexibleDimensions').mockImplementation(() => flexiblePosition),
            withGrowAfterOpen: vi.fn().mockName('withGrowAfterOpen').mockImplementation(() => flexiblePosition),
            withPush: vi.fn().mockName('withPush').mockImplementation(() => flexiblePosition),
            withViewportMargin: vi.fn().mockName('withViewportMargin').mockImplementation(() => flexiblePosition),
            withPositions: vi.fn().mockName('withPositions').mockImplementation(value => {
                positions = value;
                return flexiblePosition;
            }),
        };
        const globalPosition = {
            centerHorizontally: vi.fn().mockName('centerHorizontally').mockImplementation(() => globalPosition),
            centerVertically: vi.fn().mockName('centerVertically').mockImplementation(() => globalPosition),
            top: vi.fn().mockName('top').mockImplementation(() => globalPosition),
            left: vi.fn().mockName('left').mockImplementation(() => globalPosition),
            right: vi.fn().mockName('right').mockImplementation(() => globalPosition),
            bottom: vi.fn().mockName('bottom').mockImplementation(() => globalPosition),
            start: vi.fn().mockName('start').mockImplementation(() => globalPosition),
            end: vi.fn().mockName('end').mockImplementation(() => globalPosition),
        };
        let attached = true;
        const overlayRef = {
            attach: vi.fn().mockName('attach').mockReturnValue({ instance: {} }),
            hasAttached: vi.fn().mockName('hasAttached').mockImplementation(() => attached),
            backdropClick: () => backdropClick$.asObservable(),
            detachments: () => detachments$.asObservable(),
            updatePosition: vi.fn().mockName('updatePosition'),
            getDirection: vi.fn().mockName('getDirection').mockReturnValue('ltr'),
            updateSize: vi.fn().mockName('updateSize'),
            overlayElement,
            hostElement: overlayHost,
            dispose: vi.fn().mockName('dispose').mockImplementation(() => {
                if (!attached)
                    return;
                attached = false;
                detachments$.next();
                detachments$.complete();
            }),
        };
        const flexibleConnectedTo = vi.fn().mockName('flexibleConnectedTo').mockImplementation(() => {
            order.push('position');
            return flexiblePosition;
        });
        const overlay = {
            position: () => ({
                flexibleConnectedTo,
                global: vi.fn().mockName('global').mockReturnValue(globalPosition),
            }),
            create: vi.fn().mockName('create').mockReturnValue(overlayRef),
        };
        const virtualization = {
            acquireBlockViewLease: vi.fn().mockName('acquireBlockViewLease').mockImplementation(() => {
                order.push('acquire');
                return releaseBlockViewLease;
            }),
        };
        const rootHost = document.createElement('div');
        document.body.appendChild(rootHost);
        const viewScaleChange$ = new BehaviorSubject<{
            scale: number;
            source: 'api' | 'wheel';
        }>({ scale: 1, source: 'api' });
        const doc = {
            injector: { get: () => overlay },
            virtualization,
            logger: { warn: vi.fn().mockName('warn') },
            scrollContainer,
            viewScale: { change$: viewScaleChange$ },
            readonlySwitch$,
            onDestroy$: docDestroy$,
            isInitialized: false,
            root: { hostElement: rootHost },
        };
        const block = {
            id: 'block-1',
            hostElement: targetElement,
            onDestroy$: blockDestroy$,
        };
        const service = new DocOverlayService(doc as any);
        const cleanup = () => {
            close$.next();
            close$.complete();
            positionChanges.complete();
            backdropClick$.complete();
            readonlySwitch$.complete();
            viewScaleChange$.complete();
            docDestroy$.complete();
            blockDestroy$.complete();
            scrollContainer.remove();
            targetElement.remove();
            overlayHost.remove();
            rootHost.remove();
        };

        return {
            block,
            close$,
            cleanup,
            doc,
            docDestroy$,
            blockDestroy$,
            order,
            overlay,
            overlayElement,
            overlayHost,
            overlayRef,
            flexiblePosition,
            flexibleConnectedTo,
            releaseBlockViewLease,
            service,
            scrollContainer,
            targetElement,
            viewScaleChange$,
            virtualization,
        };
    }

    it('limits top-aligned side panels to the space below the anchor', () => {
        const h = createOverlayHarness();
        try {
            h.flexiblePosition.withPositions([getPositionWithOffset('right-top', 8, 0)]);
            const target = new DOMRect(100, 350, 80, 60);
            const panel = new DOMRect(188, 350, 200, 300);
            (h.service as any)._fitConnectedOverlay(h.overlayRef, {
                strategy: h.flexiblePosition,
                origin: h.targetElement,
            }, target, panel, { left: 12, top: 12, right: 600, bottom: 500 });
            expect(h.overlayRef.updateSize).toHaveBeenCalledWith({ maxWidth: '412px', maxHeight: '150px' });
            expect(h.flexiblePosition.positions[0].originY).toBe('top');
            expect(h.flexiblePosition.positions[0].overlayY).toBe('top');
        }
        finally {
            h.cleanup();
        }
    });

    it('still closes ordinary overlays and releases their lease when readonly begins', () => {
        const h = createOverlayHarness();
        h.service.createConnectedOverlay({ target: h.block as any, component: TestOverlayComponent }, h.close$);
        h.doc.readonlySwitch$.next(true);
        expect(h.overlayRef.dispose).toHaveBeenCalledTimes(1);
        expect(h.releaseBlockViewLease).toHaveBeenCalledTimes(1);
        h.cleanup();
    });

    it('allows readonly controls to open and still cleans up when their block is destroyed', () => {
        const h = createOverlayHarness(true);
        h.service.createConnectedOverlay({
            target: h.block as any, component: TestOverlayComponent, allowReadonly: true,
        }, h.close$);
        h.doc.readonlySwitch$.next(true);
        expect(h.overlayRef.dispose).not.toHaveBeenCalled();
        expect(h.releaseBlockViewLease).not.toHaveBeenCalled();
        h.blockDestroy$.next();
        expect(h.overlayRef.dispose).toHaveBeenCalledTimes(1);
        expect(h.releaseBlockViewLease).toHaveBeenCalledTimes(1);
        h.cleanup();
    });

    it('closes readonly controls and releases their lease on document destruction', () => {
        const h = createOverlayHarness(true);
        h.service.createConnectedOverlay({
            target: h.block as any, component: TestOverlayComponent, allowReadonly: true,
        }, h.close$);
        h.docDestroy$.next();
        expect(h.overlayRef.dispose).toHaveBeenCalledTimes(1);
        expect(h.releaseBlockViewLease).toHaveBeenCalledTimes(1);
        h.cleanup();
    });

    it('leases a BlockComponent target before CDK positioning and releases once on close', () => {
        const h = createOverlayHarness();

        h.service.createConnectedOverlay({
            target: h.block as any,
            component: TestOverlayComponent,
        }, h.close$);

        expect(h.order).toEqual(['acquire', 'position']);
        expect(h.virtualization.acquireBlockViewLease).toHaveBeenCalledTimes(1);
        expect(h.virtualization.acquireBlockViewLease).toHaveBeenCalledWith(['block-1']);

        h.close$.next();
        h.close$.next();

        expect(h.releaseBlockViewLease).toHaveBeenCalledTimes(1);
        expect(h.overlayRef.dispose).toHaveBeenCalledTimes(1);
        h.cleanup();
    });

    it('positions against visual chrome while retaining the block owner lease and cleanup', () => {
        const h = createOverlayHarness();
        const chrome = document.createElement('shape-resizer');
        h.targetElement.appendChild(chrome);
        h.service.createConnectedOverlay({
            target: h.block as any,
            origin: chrome,
            component: TestOverlayComponent,
        }, h.close$);
        expect(h.flexibleConnectedTo).toHaveBeenCalledTimes(1);
        expect(h.flexibleConnectedTo).toHaveBeenCalledWith(chrome);
        expect(h.virtualization.acquireBlockViewLease).toHaveBeenCalledTimes(1);
        expect(h.virtualization.acquireBlockViewLease).toHaveBeenCalledWith(['block-1']);
        h.close$.next();
        expect(h.releaseBlockViewLease).toHaveBeenCalledTimes(1);
        expect(h.overlayRef.dispose).toHaveBeenCalledTimes(1);
        h.cleanup();
    });

    it('rechecks the visual origin boundary on explicit updates without a CDK position change', () => {
        const h = createOverlayHarness();
        const chrome = document.createElement('shape-resizer');
        h.targetElement.appendChild(chrome);
        const clamp = vi.spyOn(h.service as any, '_clampConnectedOverlay').mockReturnValue(undefined);
        const toolbar = h.service.createConnectedOverlay({
            target: h.block as any, origin: chrome, component: TestOverlayComponent,
        }, h.close$);
        toolbar.updatePosition();
        expect(h.overlayRef.updatePosition).toHaveBeenCalledTimes(1);
        expect(clamp).toHaveBeenCalledTimes(1);
        expect(clamp).toHaveBeenCalledWith(h.overlayRef, undefined, expect.objectContaining({ origin: chrome, strategy: h.flexiblePosition }));
        h.close$.next();
        toolbar.updatePosition();
        expect(h.overlayRef.updatePosition).toHaveBeenCalledTimes(1);
        h.cleanup();
    });

    it('uses exact dimensions by default and preserves explicit flexible sizing', () => {
        const defaultHarness = createOverlayHarness();

        defaultHarness.service.createConnectedOverlay({
            target: defaultHarness.targetElement,
            component: TestOverlayComponent,
        }, defaultHarness.close$);

        expect(defaultHarness.flexiblePosition.withFlexibleDimensions).toHaveBeenCalledTimes(1);

        expect(defaultHarness.flexiblePosition.withFlexibleDimensions).toHaveBeenCalledWith(false);
        defaultHarness.cleanup();

        const flexibleHarness = createOverlayHarness();

        flexibleHarness.service.createConnectedOverlay({
            target: flexibleHarness.targetElement,
            component: TestOverlayComponent,
            flexibleDimensions: true,
        }, flexibleHarness.close$);

        expect(flexibleHarness.flexiblePosition.withFlexibleDimensions).toHaveBeenCalledTimes(1);

        expect(flexibleHarness.flexiblePosition.withFlexibleDimensions).toHaveBeenCalledWith(true);
        flexibleHarness.cleanup();
    });

    it('uses live origin geometry without changing element ownership or post-close updates', () => {
        const h = createOverlayHarness();
        let rect: DOMRect | null = new DOMRect(120, 220, 1, 24);
        const opened = h.service.createConnectedOverlay({
            target: h.block as any, component: TestOverlayComponent,
            getOriginRect: () => rect,
        }, h.close$);
        expect(h.flexibleConnectedTo).toHaveBeenCalledWith({ x: 120, y: 220, width: 1, height: 24 });
        expect(h.virtualization.acquireBlockViewLease).toHaveBeenCalledTimes(1);
        expect(h.virtualization.acquireBlockViewLease).toHaveBeenCalledWith(['block-1']);
        rect = new DOMRect(160, 260, 1, 24);
        opened.updatePosition();
        expect(h.flexiblePosition.setOrigin).toHaveBeenCalledWith({ x: 160, y: 260, width: 1, height: 24 });
        vi.spyOn(h.targetElement, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 200, 300, 40));
        rect = null;
        opened.updatePosition();
        expect(h.flexiblePosition.setOrigin).toHaveBeenCalledWith({ x: 100, y: 200, width: 300, height: 40 });
        h.close$.next();
        h.flexiblePosition.setOrigin.mockClear();
        opened.updatePosition();
        expect(h.flexiblePosition.setOrigin).not.toHaveBeenCalled();
        h.cleanup();
    });

    for (const scenario of [
        { name: 'short editor chooses the larger lower side', positions: ['top-left', 'bottom-left'],
            target: [200, 220, 1, 24], panel: [380, 360], expected: 1, width: 484, height: 240 },
        { name: 'short editor chooses the larger upper side', positions: ['bottom-left', 'top-left'],
            target: [200, 350, 1, 24], panel: [380, 360], expected: 1, width: 484, height: 234 },
        { name: 'a fitting preferred side retains priority', positions: ['top-left', 'bottom-left'],
            target: [200, 220, 1, 24], panel: [380, 80], expected: 0, width: 484, height: 104 },
        { name: 'a side panel shrinks horizontally', positions: ['left-center', 'right-center'],
            target: [300, 220, 40, 24], panel: [380, 100], expected: 1, width: 244, height: 384 },
        { name: 'RTL side panels use physical coordinates', positions: ['left-center', 'right-center'], rtl: true,
            target: [300, 220, 40, 24], panel: [380, 100], expected: 0, width: 244, height: 384 },
    ]) {
        it(`fits scrollable panels: ${scenario.name}`, () => {
            const h = createOverlayHarness();
            const positions = scenario.positions.map(name => {
                const side = name.startsWith('left') || name.startsWith('right');
                // In RTL the caller's offset follows the physical connection side.
                return getPositionWithOffset(name as OverlayPosition, side ? (scenario.rtl ? -8 : 8) : 0, side ? 0 : 8);
            });
            h.flexiblePosition.withPositions(positions);
            h.flexiblePosition.withPositions.mockClear();
            h.overlayRef.getDirection.mockReturnValue(scenario.rtl ? 'rtl' : 'ltr');
            const [x, y, width, height] = scenario.target;
            const panel = new DOMRect(0, 0, ...scenario.panel as [
                number,
                number
            ]);
            (h.service as any)._fitConnectedOverlay(h.overlayRef, { origin: h.targetElement, strategy: h.flexiblePosition }, new DOMRect(x, y, width, height), panel, { left: 108, top: 108, right: 592, bottom: 492 });
            expect(vi.mocked(h.flexiblePosition.withPositions).mock.calls[0][0]).toEqual([positions[scenario.expected]]);
            expect(h.overlayRef.updateSize).toHaveBeenCalledWith({ maxWidth: `${scenario.width}px`, maxHeight: `${scenario.height}px` });
            expect(h.flexiblePosition.positions).toEqual(positions);
            h.cleanup();
        });
    }

    it('accounts for content-box padding and borders when shrinking a scrollable host', () => {
        const h = createOverlayHarness();
        const content = document.createElement('div');
        content.style.cssText = 'box-sizing:content-box;width:200px;height:300px;padding:10px;border:2px solid;overflow:auto';
        h.overlayElement.append(content);
        const panel = content.getBoundingClientRect();
        const positions = [getPositionWithOffset('top-left', 0, 8)];
        h.flexiblePosition.withPositions(positions);
        (h.service as any)._fitConnectedOverlay(h.overlayRef, { origin: h.targetElement, strategy: h.flexiblePosition, content }, new DOMRect(200, 220, 1, 24), panel, { left: 108, top: 108, right: 592, bottom: 492 });
        expect(content.style.maxHeight).toBe('80px');
        expect(content.getBoundingClientRect().height).toBe(104);
        expect(content.getBoundingClientRect().width).toBe(224);
        h.cleanup();
    });

    it('positions fitToAvailableSpace overlays in a single pass without a positionChanges loop', () => {
        const h = createOverlayHarness();
        vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1000);
        vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(800);
        const content = document.createElement('div');
        content.style.cssText = 'width:320px;max-height:400px;overflow-y:auto';
        const inner = document.createElement('div');
        inner.style.height = '900px';
        content.appendChild(inner);
        h.overlayElement.appendChild(content);
        h.overlayRef.attach.mockReturnValue({ instance: {}, location: { nativeElement: content } });
        vi.spyOn(h.scrollContainer, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 160, 800, 560));

        let lastPair: ConnectedPosition | undefined;
        h.overlayRef.updatePosition.mockImplementation(() => {
            const nextPair = h.flexiblePosition.positions[0];
            if (nextPair && nextPair !== lastPair) {
                lastPair = nextPair;
                (h.flexiblePosition.positionChanges as any).next({ connectionPair: nextPair });
            }
        });

        const queuedFrames: FrameRequestCallback[] = [];
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
            queuedFrames.push(cb);
            return queuedFrames.length;
        });
        vi.spyOn(window, 'cancelAnimationFrame').mockReturnValue(undefined);

        const preferred = [
            getPositionWithOffset('top-left', 0, 8),
            getPositionWithOffset('bottom-left', 0, 8),
        ];
        h.service.createConnectedOverlay({
            target: h.targetElement,
            getOriginRect: () => new DOMRect(120, 410, 2, 24),
            fitToAvailableSpace: true,
            positions: preferred,
            component: TestOverlayComponent,
        }, h.close$);

        expect(queuedFrames.length).toBe(1);
        const firstFrame = queuedFrames.shift()!;
        firstFrame(16);

        expect(h.overlayRef.updatePosition).toHaveBeenCalledTimes(1);
        expect(lastPair).toBe(preferred[1]);
        expect(queuedFrames.length).toBe(0);
        h.cleanup();
    });

    it('measures fitted scrollable overlays non-destructively without clearing maxHeight or losing scrollTop', () => {
        const h = createOverlayHarness();
        vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1000);
        vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(800);
        const content = document.createElement('div');
        content.style.cssText = 'display:block;width:320px;overflow-y:auto';
        const styleSheet = document.createElement('style');
        content.className = 'test-fitted-slash-menu';
        styleSheet.textContent = '.test-fitted-slash-menu { max-height: 400px; }';
        document.head.appendChild(styleSheet);
        const inner = document.createElement('div');
        inner.style.height = '900px';
        content.appendChild(inner);
        h.overlayElement.appendChild(content);
        h.overlayRef.attach.mockReturnValue({ instance: {}, location: { nativeElement: content } });
        vi.spyOn(h.scrollContainer, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 160, 800, 560));

        let originRect = new DOMRect(120, 410, 2, 24);
        const preferred = [
            getPositionWithOffset('top-left', 0, 8),
            getPositionWithOffset('bottom-left', 0, 8),
        ];
        const opened = h.service.createConnectedOverlay({
            target: h.targetElement,
            getOriginRect: () => originRect,
            fitToAvailableSpace: true,
            positions: preferred,
            component: TestOverlayComponent,
        }, h.close$);

        opened.updatePosition();
        expect(content.clientHeight).toBe(270);
        const maxScrollAtFittedHeight = content.scrollHeight - content.clientHeight;
        content.scrollTop = maxScrollAtFittedHeight;
        expect(content.scrollTop).toBe(630);

        // Subsequent updates must never transiently clear inline maxHeight or reset scrollTop.
        const seenMaxHeights: string[] = [];
        const styleDescriptor = Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype, 'maxHeight');
        if (styleDescriptor?.set && styleDescriptor.get) {
            vi.spyOn(content.style, 'maxHeight', 'set').mockImplementation((value: string) => {
                seenMaxHeights.push(value);
                styleDescriptor.set!.call(content.style, value);
            });
            vi.spyOn(content.style, 'maxHeight', 'get').mockImplementation(() => styleDescriptor.get!.call(content.style));
        }

        opened.updatePosition();
        expect(seenMaxHeights).not.toContain('');
        expect(content.scrollTop).toBe(630);

        // Filtering to a short list lets the preferred upper side fit again, and
        // clearing the filter restores the full list height on the larger lower side.
        inner.style.height = '60px';
        h.flexiblePosition.withPositions.mockClear();
        opened.updatePosition();
        expect(vi.mocked(h.flexiblePosition.withPositions).mock.calls[0][0]).toEqual([preferred[0]]);
        expect(content.getBoundingClientRect().height).toBe(60);

        inner.style.height = '900px';
        h.flexiblePosition.withPositions.mockClear();
        opened.updatePosition();
        expect(vi.mocked(h.flexiblePosition.withPositions).mock.calls[0][0]).toEqual([preferred[1]]);
        expect(content.clientHeight).toBe(270);

        // When available space exceeds the CSS 400px cap, inline maxHeight is released.
        originRect = new DOMRect(120, 220, 2, 24);
        opened.updatePosition();
        expect(content.style.maxHeight).toBe('');
        expect(content.clientHeight).toBe(400);

        styleSheet.remove();
        h.cleanup();
    });

    it('releases a BlockComponent target lease when OverlayRef is disposed directly', () => {
        const h = createOverlayHarness();
        const { overlayRef } = h.service.createConnectedOverlay({
            target: h.block as any,
            component: TestOverlayComponent,
        }, h.close$);

        overlayRef.dispose();
        h.close$.next();

        expect(h.releaseBlockViewLease).toHaveBeenCalledTimes(1);
        h.cleanup();
    });

    it('contains a target lease release failure during overlay teardown', () => {
        const h = createOverlayHarness();
        h.releaseBlockViewLease.mockImplementation(() => {
            throw new Error('release failed');
        });
        h.service.createConnectedOverlay({
            target: h.block as any,
            component: TestOverlayComponent,
        }, h.close$);

        expect(() => h.close$.next()).not.toThrow();
        expect(h.doc.logger.warn).toHaveBeenCalledWith('overlayTargetViewLeaseReleaseError: ', expect.any(Error));
        expect(h.releaseBlockViewLease).toHaveBeenCalledTimes(1);
        h.cleanup();
    });

    it('releases a BlockComponent target lease when document destruction closes the overlay', () => {
        const h = createOverlayHarness();
        h.service.createConnectedOverlay({
            target: h.block as any,
            component: TestOverlayComponent,
        }, h.close$);

        h.docDestroy$.next();

        expect(h.releaseBlockViewLease).toHaveBeenCalledTimes(1);
        expect(h.overlayRef.dispose).toHaveBeenCalledTimes(1);
        h.cleanup();
    });

    it('releases the BlockComponent target lease when overlay creation throws', () => {
        const h = createOverlayHarness();
        h.overlay.create.mockImplementation(() => {
            throw new Error('overlay create failed');
        });

        expect(() => h.service.createConnectedOverlay({
            target: h.block as any,
            component: TestOverlayComponent,
        }, h.close$)).toThrowError('overlay create failed');

        expect(h.releaseBlockViewLease).toHaveBeenCalledTimes(1);
        h.cleanup();
    });

    it('does not lease HTMLElement or global overlay targets', () => {
        const h = createOverlayHarness();
        h.service.createConnectedOverlay({
            target: h.targetElement,
            component: TestOverlayComponent,
        }, h.close$);

        expect(h.virtualization.acquireBlockViewLease).not.toHaveBeenCalled();
        h.close$.next();

        const globalClose$ = new Subject<void>();
        h.service.createGlobalOverlay({ component: TestOverlayComponent } as any, globalClose$);
        expect(h.virtualization.acquireBlockViewLease).not.toHaveBeenCalled();
        globalClose$.next();
        globalClose$.complete();
        h.cleanup();
    });

    it('ignores a delayed clamp after the overlay has been disposed', () => {
        const scrollContainer = document.createElement('div');
        document.body.append(scrollContainer);
        vi.spyOn(scrollContainer, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            right: 200,
            top: 0,
            bottom: 100,
            width: 200,
            height: 100,
        } as DOMRect);
        const service = new DocOverlayService({
            injector: { get: () => ({}) },
            scrollContainer,
        } as any);
        const overlayRef = {
            hasAttached: () => false,
            hostElement: null,
            overlayElement: null,
            updateSize: vi.fn().mockName('updateSize'),
        };

        expect(() => (service as any)._clampConnectedOverlay(overlayRef)).not.toThrow();
        expect(overlayRef.updateSize).not.toHaveBeenCalled();

        scrollContainer.remove();
    });

    for (const scenario of [
        { name: '上方不足时切到下方', positions: ['top-center', 'bottom-center'],
            origin: [250, 110, 40, 30], before: [170, 62, 200, 40], after: [170, 148, 200, 40] },
        { name: '下方不足时切到上方', positions: ['bottom-center', 'top-center'],
            origin: [250, 360, 40, 30], before: [170, 398, 200, 40], after: [170, 312, 200, 40] },
        { name: '右侧不足时切到左侧', positions: ['right-center', 'left-center'],
            origin: [450, 220, 40, 30], before: [498, 215, 140, 40], after: [302, 215, 140, 40] },
        { name: 'RTL 仍按逻辑起止边选择候选', positions: ['top-left', 'bottom-right'], rtl: true,
            origin: [250, 110, 40, 30], before: [90, 62, 200, 40], after: [250, 148, 200, 40] },
    ]) {
        it(`按编辑器边界${scenario.name}，并保留调用方的原始候选顺序`, () => {
            const h = createOverlayHarness();
            const preferred = scenario.positions.map(name => getPositionWithOffset(name as OverlayPosition, name.includes('center') && (name.startsWith('left') || name.startsWith('right')) ? 8 : 0, name.startsWith('top') || name.startsWith('bottom') ? 8 : 0));
            h.flexiblePosition.withPositions(preferred);
            h.flexiblePosition.withPositions.mockClear();
            h.overlayRef.getDirection.mockReturnValue(scenario.rtl ? 'rtl' : 'ltr');
            const toRect = ([x, y, width, height]: number[]) => new DOMRect(x, y, width, height);
            vi.spyOn(h.scrollContainer, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 400, 300));
            vi.spyOn(h.targetElement, 'getBoundingClientRect').mockReturnValue(toRect(scenario.origin));
            let rect = toRect(scenario.before);
            vi.spyOn(h.overlayElement, 'getBoundingClientRect').mockImplementation(() => rect);
            h.overlayRef.updatePosition.mockImplementation(() => { rect = toRect(scenario.after); });
            (h.service as any)._clampConnectedOverlay(h.overlayRef, undefined, { origin: h.targetElement, strategy: h.flexiblePosition });

            expect(vi.mocked(h.flexiblePosition.withPositions).mock.calls[0][0]).toEqual([preferred[1]]);
            expect(h.flexiblePosition.positions).toEqual(preferred);
            expect(h.overlayRef.updatePosition).toHaveBeenCalledTimes(1);
            expect(h.overlayHost.style.transform).toBe('');
            h.cleanup();
        });
    }

    it('caller-owned template overlays use the intersection of the editor and browser viewport', () => {
        const h = createOverlayHarness();
        vi.spyOn(h.scrollContainer, 'getBoundingClientRect').mockReturnValue(new DOMRect(-100, -100, 300, 300));
        vi.spyOn(h.targetElement, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 20, 20, 20));
        vi.spyOn(h.overlayElement, 'getBoundingClientRect').mockReturnValue(new DOMRect(-50, -50, 100, 100));
        h.service.constrainConnectedOverlay(h.overlayRef as any, h.targetElement, h.flexiblePosition as any);
        expect(h.overlayRef.updateSize).toHaveBeenCalledWith({ maxWidth: '184px', maxHeight: '184px' });
        expect(h.overlayHost.style.transform).toBe('translate(58px, 58px)');
        expect(h.overlayRef.dispose).not.toHaveBeenCalled();
        h.cleanup();
    });

    it('所有候选均放不下时保留平移兜底，不反复重定位', () => {
        const h = createOverlayHarness();
        const preferred = ['top-center', 'bottom-center'].map(name => getPositionWithOffset(name as OverlayPosition, 0, 8));
        h.flexiblePosition.withPositions(preferred);
        vi.spyOn(h.scrollContainer, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 400, 100));
        vi.spyOn(h.targetElement, 'getBoundingClientRect').mockReturnValue(new DOMRect(250, 110, 40, 80));
        vi.spyOn(h.overlayElement, 'getBoundingClientRect').mockReturnValue(new DOMRect(170, 62, 200, 40));
        (h.service as any)._clampConnectedOverlay(h.overlayRef, undefined, { origin: h.targetElement, strategy: h.flexiblePosition });

        expect(h.overlayRef.updatePosition).not.toHaveBeenCalled();
        expect(h.flexiblePosition.positions).toEqual(preferred);
        expect(h.overlayHost.style.transform).toBe('translate(0px, 46px)');
        h.cleanup();
    });

    it('treats an explicit clamp owner as authoritative over the document scroller', () => {
        const h = createOverlayHarness();
        const fullscreenHost = document.createElement('div');
        document.body.appendChild(fullscreenHost);
        vi.spyOn(h.scrollContainer, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            right: 100,
            top: 0,
            bottom: 100,
            width: 100,
            height: 100,
        } as DOMRect);
        vi.spyOn(fullscreenHost, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            right: 500,
            top: 0,
            bottom: 300,
            width: 500,
            height: 300,
        } as DOMRect);
        vi.spyOn(h.overlayElement, 'getBoundingClientRect').mockReturnValue({
            left: 400,
            right: 480,
            top: 100,
            bottom: 160,
            width: 80,
            height: 60,
        } as DOMRect);

        const service = h.service as any;
        service._clampConnectedOverlay(h.overlayRef, fullscreenHost);

        expect(h.overlayRef.updateSize).toHaveBeenCalledTimes(1);

        expect(h.overlayRef.updateSize).toHaveBeenCalledWith({
            maxWidth: '484px',
            maxHeight: '284px',
        });
        expect(h.overlayHost.style.transform).toBe('');

        fullscreenHost.remove();
        h.cleanup();
    });

    it('uses a live visual origin under pre-17.4 WebKit zoom and repositions on viewScale change', () => {
        const h = createOverlayHarness();
        const surface = document.createElement('div');
        surface.style.zoom = '1.5';
        surface.appendChild(h.targetElement);
        document.body.appendChild(surface);
        const queuedFrames: FrameRequestCallback[] = [];
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
            queuedFrames.push(cb);
            return queuedFrames.length;
        });
        vi.spyOn(window, 'cancelAnimationFrame').mockReturnValue(undefined);

        try {
            setZoomRectCapabilitiesForTest(document, {
                cssZoomSupported: true,
                computedZoomInherits: false,
                elementBcrDividedByZoom: true,
                rangeBcrDividedByZoom: true,
                rangeClientRectsDividedByZoom: true,
            });
            vi.spyOn(h.targetElement, 'getBoundingClientRect').mockReturnValue(new DOMRect(200, 120, 80, 20));

            h.service.createConnectedOverlay({
                target: h.targetElement,
                component: TestOverlayComponent,
            }, h.close$);

            const originArg = vi.mocked(h.flexibleConnectedTo).mock.lastCall![0] as {
                x: number;
                y: number;
                width: number;
                height: number;
            };
            expect(originArg).not.toBe(h.targetElement as any);
            expect(originArg.x).toBeCloseTo(300, 4);
            expect(originArg.y).toBeCloseTo(180, 4);
            expect(originArg.width).toBeCloseTo(120, 4);
            expect(originArg.height).toBeCloseTo(30, 4);

            // Drain initial clamp frame.
            while (queuedFrames.length)
                queuedFrames.shift()!(16);
            h.overlayRef.updatePosition.mockClear();

            // Changing viewScale schedules a full reposition and clears stale host transform before CDK updates.
            h.overlayHost.style.transform = 'translate(12px, -8px)';
            let transformDuringUpdate = 'unset';
            h.overlayRef.updatePosition.mockImplementation(() => {
                transformDuringUpdate = h.overlayHost.style.transform;
            });
            h.viewScaleChange$.next({ scale: 1.8, source: 'api' });
            expect(queuedFrames.length).toBe(1);
            queuedFrames.shift()!(32);
            expect(h.overlayRef.updatePosition).toHaveBeenCalledTimes(1);
            expect(transformDuringUpdate).toBe('');
        }
        finally {
            setZoomRectCapabilitiesForTest(document, null);
            surface.remove();
            h.cleanup();
        }
    });

    it('defers reading overlay geometry until positioned and still repositions on subsequent resize', () => {
        const h = createOverlayHarness();
        let widthReads = 0;
        let heightReads = 0;
        let currentWidth = 28;
        let currentHeight = 28;
        Object.defineProperty(h.overlayElement, 'offsetWidth', {
            configurable: true,
            get: () => {
                widthReads++;
                return currentWidth;
            },
        });
        Object.defineProperty(h.overlayElement, 'offsetHeight', {
            configurable: true,
            get: () => {
                heightReads++;
                return currentHeight;
            },
        });

        const observed: Element[] = [];
        let roCallback: ResizeObserverCallback | null = null;
        const OriginalResizeObserver = window.ResizeObserver;
        class FakeResizeObserver {
            constructor(cb: ResizeObserverCallback) {
                roCallback = cb;
            }
            observe(el: Element) {
                observed.push(el);
            }
            unobserve() { }
            disconnect() { }
        }

        const queuedFrames: FrameRequestCallback[] = [];
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
            queuedFrames.push(cb);
            return queuedFrames.length;
        });
        vi.spyOn(window, 'cancelAnimationFrame').mockReturnValue(undefined);
        (window as any).ResizeObserver = FakeResizeObserver;
        try {
            h.service.createConnectedOverlay({
                target: h.targetElement,
                component: TestOverlayComponent,
            }, h.close$);

            // No synchronous layout read on overlayElement during attach before first CD.
            expect(widthReads).toBe(0);
            expect(heightReads).toBe(0);
            expect(observed).toContain(h.overlayElement);

            // Drain initial clamp frame (clamp only, no forced updatePosition).
            while (queuedFrames.length)
                queuedFrames.shift()!(16);
            expect(h.overlayRef.updatePosition).not.toHaveBeenCalled();

            // First ResizeObserver delivery establishes baseline without triggering a spurious reposition.
            roCallback!([{ target: h.overlayElement } as unknown as ResizeObserverEntry], {} as ResizeObserver);
            while (queuedFrames.length)
                queuedFrames.shift()!(32);
            expect(h.overlayRef.updatePosition).not.toHaveBeenCalled();

            // A genuine later resize schedules a full reposition.
            currentWidth = 500;
            roCallback!([{ target: h.overlayElement } as unknown as ResizeObserverEntry], {} as ResizeObserver);
            expect(queuedFrames.length).toBe(1);
            queuedFrames.shift()!(48);
            expect(h.overlayRef.updatePosition).toHaveBeenCalledTimes(1);
        }
        finally {
            ;
            (window as any).ResizeObserver = OriginalResizeObserver;
            h.cleanup();
        }
    });

    it('repositions when overlay grows between initial positionChanges and first ResizeObserver delivery', () => {
        const h = createOverlayHarness();
        let currentWidth = 300;
        let currentHeight = 200;
        Object.defineProperty(h.overlayElement, 'offsetWidth', {
            configurable: true,
            get: () => currentWidth,
        });
        Object.defineProperty(h.overlayElement, 'offsetHeight', {
            configurable: true,
            get: () => currentHeight,
        });

        let roCallback: ResizeObserverCallback | null = null;
        const OriginalResizeObserver = window.ResizeObserver;
        class FakeResizeObserver {
            constructor(cb: ResizeObserverCallback) {
                roCallback = cb;
            }
            observe() { }
            unobserve() { }
            disconnect() { }
        }

        const queuedFrames: FrameRequestCallback[] = [];
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
            queuedFrames.push(cb);
            return queuedFrames.length;
        });
        vi.spyOn(window, 'cancelAnimationFrame').mockReturnValue(undefined);
        (window as any).ResizeObserver = FakeResizeObserver;
        try {
            h.service.createConnectedOverlay({
                target: h.targetElement,
                component: TestOverlayComponent,
            }, h.close$);
            (h.flexiblePosition.positionChanges as Subject<any>).next({ connectionPair: { originX: 'start' } });
            while (queuedFrames.length)
                queuedFrames.shift()!(16);
            h.overlayRef.updatePosition.mockClear();

            // Overlay expands before first ResizeObserver tick -> triggers reposition.
            currentWidth = 500;
            roCallback!([{ target: h.overlayElement } as unknown as ResizeObserverEntry], {} as ResizeObserver);
            expect(queuedFrames.length).toBe(1);
            queuedFrames.shift()!(32);
            expect(h.overlayRef.updatePosition).toHaveBeenCalledTimes(1);
        }
        finally {
            ;
            (window as any).ResizeObserver = OriginalResizeObserver;
            h.cleanup();
        }
    });

    it('disables CDK push only for fitToAvailableSpace overlays and never translates them back across the anchor', () => {
        const h = createOverlayHarness();
        try {
            vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1000);
            vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(700);
            vi.spyOn(h.scrollContainer, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 800, 560));

            const preferred = [
                getPositionWithOffset('bottom-left', 0, 8),
                getPositionWithOffset('top-left', 0, 8),
            ];
            const targetRect = new DOMRect(120, 350, 10, 22);
            const opened = h.service.createConnectedOverlay({
                target: h.targetElement,
                getOriginRect: () => targetRect,
                fitToAvailableSpace: true,
                positions: preferred,
                component: TestOverlayComponent,
            }, h.close$);

            expect(h.flexiblePosition.withPush).toHaveBeenCalledWith(false);

            // Simulate a panel whose rendered bottom slightly exceeds maxBottom
            // (e.g. min-height or subpixel rounding) while placed at bottom-left.
            vi.spyOn(h.overlayElement, 'getBoundingClientRect').mockReturnValue(new DOMRect(120, 380, 400, 310));
            opened.updatePosition();
            // Must NOT translate upward into the anchor line [350, 372] + 8px gap.
            expect(h.overlayHost.style.transform).toBe('');

            // Horizontal clamping to stay inside the right bound is still allowed.
            vi.spyOn(h.overlayElement, 'getBoundingClientRect').mockReturnValue(new DOMRect(600, 380, 400, 310));
            opened.updatePosition();
            expect(h.overlayHost.style.transform).toBe('translate(-208px, 0px)');
        }
        finally {
            h.cleanup();
        }
    });

    it('measures [data-bc-overlay-scroll-host] inner scroll containers even when mounted after initial open', () => {
        const h = createOverlayHarness();
        const styleSheet = document.createElement('style');
        styleSheet.textContent = `
            .test-mention-card { display: flex; flex-direction: column; width: 400px; box-sizing: border-box; }
            .test-mention-header { flex: 0 0 auto; height: 44px; }
            .test-mention-list { flex: 0 1 auto; min-height: 0; max-height: 300px; overflow-y: auto; }
            .test-mention-footer { flex: 0 0 auto; height: 40px; }
        `;
        document.head.appendChild(styleSheet);
        try {
            vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1000);
            vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(800);
            vi.spyOn(h.scrollContainer, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 800, 560));

            const content = document.createElement('div');
            content.className = 'test-mention-card';
            const header = document.createElement('div');
            header.className = 'test-mention-header';
            const loading = document.createElement('div');
            loading.style.height = '120px';
            const footer = document.createElement('div');
            footer.className = 'test-mention-footer';
            content.append(header, loading, footer);
            h.overlayElement.appendChild(content);
            h.overlayRef.attach.mockReturnValue({ instance: {}, location: { nativeElement: content } });

            const preferred = [
                getPositionWithOffset('bottom-left', 0, 8),
                getPositionWithOffset('top-left', 0, 8),
            ];
            let originRect = new DOMRect(120, 360, 10, 22);
            const opened = h.service.createConnectedOverlay({
                target: h.targetElement,
                getOriginRect: () => originRect,
                fitToAvailableSpace: true,
                positions: preferred,
                component: TestOverlayComponent,
            }, h.close$);

            // Initial pass while loading (no inner scroll host yet): capped to available 262px without clipping 204px loading content.
            opened.updatePosition();
            expect(content.clientHeight).toBe(204);
            expect(content.style.maxHeight).toBe('262px');

            // Replace loading placeholder with inner scrollable list exceeding available space below (262px).
            const list = document.createElement('div');
            list.className = 'test-mention-list';
            list.setAttribute('data-bc-overlay-scroll-host', '');
            const rows = document.createElement('div');
            rows.style.height = '800px';
            list.appendChild(rows);
            loading.replaceWith(list);

            opened.updatePosition();
            // Lower available height: 652 - 382 - 8 = 262px; upper: 360 - 8 - 108 = 244px -> fits below with 262px cap.
            expect(h.overlayRef.updateSize).toHaveBeenLastCalledWith({ maxWidth: '784px', maxHeight: '262px' });
            expect(content.style.maxHeight).toBe('262px');
            expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);

            // Moving anchor near the top gives >384px below -> releases maxHeight cleanly once scroll host CSS cap (300px + 84px) fits.
            originRect = new DOMRect(120, 140, 10, 22);
            opened.updatePosition();
            expect(content.style.maxHeight).toBe('');
            expect(content.clientHeight).toBe(384);
        }
        finally {
            styleSheet.remove();
            h.cleanup();
        }
    });

    it('dismisses active float-toolbar overlays when a context-menu overlay opens and tracks channel liveness', () => {
        const h = createOverlayHarness();
        const toolbarClose$ = new Subject<void>();
        const unrelatedClose$ = new Subject<void>();
        const menuClose$ = new Subject<void>();
        const toolbarDestroy = vi.fn().mockName('toolbarDestroy');
        const unrelatedDestroy = vi.fn().mockName('unrelatedDestroy');
        const dismissedChannels: string[] = [];
        const dismissedSub = h.service.channelDismissed$.subscribe(channel => dismissedChannels.push(channel));

        const makeOverlayRef = () => {
            const detachments$ = new Subject<void>();
            let attached = true;
            return {
                attach: vi.fn().mockReturnValue({ instance: {} }),
                hasAttached: vi.fn().mockImplementation(() => attached),
                backdropClick: () => new Subject<void>().asObservable(),
                detachments: () => detachments$.asObservable(),
                updatePosition: vi.fn(),
                getDirection: vi.fn().mockReturnValue('ltr'),
                updateSize: vi.fn(),
                overlayElement: document.createElement('div'),
                hostElement: document.createElement('div'),
                dispose: vi.fn().mockImplementation(() => {
                    if (!attached) return;
                    attached = false;
                    detachments$.next();
                    detachments$.complete();
                }),
            };
        };

        const toolbarRef = makeOverlayRef();
        const unrelatedRef = makeOverlayRef();
        const menuRef = makeOverlayRef();
        h.overlay.create
            .mockReturnValueOnce(toolbarRef)
            .mockReturnValueOnce(unrelatedRef)
            .mockReturnValueOnce(menuRef);

        try {
            h.service.createConnectedOverlay({
                target: h.targetElement,
                component: TestOverlayComponent,
                channel: 'float-toolbar',
            }, toolbarClose$, toolbarDestroy);
            h.service.createConnectedOverlay({
                target: h.targetElement,
                component: TestOverlayComponent,
            }, unrelatedClose$, unrelatedDestroy);

            expect(h.service.hasActiveChannel('float-toolbar')).toBe(true);
            expect(h.service.hasActiveChannel('context-menu')).toBe(false);

            h.service.createGlobalOverlay({
                component: TestOverlayComponent,
                channel: 'context-menu',
                allowReadonly: true,
            }, menuClose$);

            expect(toolbarDestroy).toHaveBeenCalledTimes(1);
            expect(toolbarRef.dispose).toHaveBeenCalledTimes(1);
            expect(unrelatedDestroy).not.toHaveBeenCalled();
            expect(unrelatedRef.dispose).not.toHaveBeenCalled();
            expect(dismissedChannels).toEqual(['float-toolbar']);
            expect(h.service.hasActiveChannel('float-toolbar')).toBe(false);
            expect(h.service.hasActiveChannel('context-menu')).toBe(true);

            menuClose$.next();
            expect(menuRef.dispose).toHaveBeenCalledTimes(1);
            expect(h.service.hasActiveChannel('context-menu')).toBe(false);
        }
        finally {
            dismissedSub.unsubscribe();
            toolbarClose$.complete();
            unrelatedClose$.next();
            unrelatedClose$.complete();
            menuClose$.complete();
            h.cleanup();
        }
    });

    it('emits channelDismissed$ even without mounted overlays, isolates channels per document, and never leaks failed attaches', () => {
        const docA = createOverlayHarness();
        const docB = createOverlayHarness();
        const dismissedA: string[] = [];
        const dismissedB: string[] = [];
        const subA = docA.service.channelDismissed$.subscribe(c => dismissedA.push(c));
        const subB = docB.service.channelDismissed$.subscribe(c => dismissedB.push(c));
        const menuCloseA$ = new Subject<void>();
        const toolbarCloseB$ = new Subject<void>();
        const failedCloseA$ = new Subject<void>();
        const toolbarDestroyB = vi.fn().mockName('toolbarDestroyB');

        try {
            // Dismissing with no active overlay still notifies listeners to cancel pending timers.
            docA.service.dismissChannel('float-toolbar');
            expect(dismissedA).toEqual(['float-toolbar']);
            expect(dismissedB).toEqual([]);

            // Another document's float-toolbar is untouched when docA opens a context-menu.
            docB.service.createConnectedOverlay({
                target: docB.targetElement,
                component: TestOverlayComponent,
                channel: 'float-toolbar',
            }, toolbarCloseB$, toolbarDestroyB);
            docA.service.createGlobalOverlay({
                component: TestOverlayComponent,
                channel: 'context-menu',
            }, menuCloseA$);

            expect(docA.service.hasActiveChannel('context-menu')).toBe(true);
            expect(docB.service.hasActiveChannel('context-menu')).toBe(false);
            expect(docB.service.hasActiveChannel('float-toolbar')).toBe(true);
            expect(toolbarDestroyB).not.toHaveBeenCalled();

            // External detach (without close$.next) releases channel state.
            docA.overlayRef.dispose();
            expect(docA.service.hasActiveChannel('context-menu')).toBe(false);

            // A failed attach must not leave the channel stuck active.
            docA.overlayRef.attach.mockImplementationOnce(() => {
                throw new Error('attach failed');
            });
            expect(() => docA.service.createGlobalOverlay({
                component: TestOverlayComponent,
                channel: 'context-menu',
            }, failedCloseA$)).toThrow('attach failed');
            expect(docA.service.hasActiveChannel('context-menu')).toBe(false);
        }
        finally {
            subA.unsubscribe();
            subB.unsubscribe();
            menuCloseA$.complete();
            toolbarCloseB$.next();
            toolbarCloseB$.complete();
            failedCloseA$.complete();
            docA.cleanup();
            docB.cleanup();
        }
    });
});
