import { BehaviorSubject, Subject } from 'rxjs';
import { BlockCraftAwareness } from './awa';
import { setZoomRectCapabilitiesForTest } from '../framework/utils/visual-rect';
import { ISelectionJSON } from '../framework';

class PerfAwarenessHarness {
    readonly states = new Map<number, any>();
    readonly setLocalStateField = vi.fn().mockName('setLocalStateField');
    private changeHandler: ((changes: any, origin: any) => void) | null = null;

    getStates() {
        return this.states;
    }

    on(eventName: string, handler: (changes: any, origin: any) => void) {
        if (eventName === 'change')
            this.changeHandler = handler;
    }

    off(eventName: string, handler: (changes: any, origin: any) => void) {
        if (eventName === 'change' && this.changeHandler === handler)
            this.changeHandler = null;
    }

    emitChange(changes: any, origin = 'remote') {
        this.changeHandler?.(changes, origin);
    }
}

describe('BlockCraftAwareness performance & scaling benchmarks', () => {
    it('caches hit-boxes across 60 pointermove frames (30 cursors, 60 spans) under pre-17.4 WebKit zoom with 0 extra DOM reads on cache hits', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(2026, 0, 1, 0, 0, 0));

        const selectionChange$ = new BehaviorSubject<any>(null);
        const onTextUpdate$ = new Subject<any>();
        const onDestroy$ = new Subject<void>();
        const scrollContainer = document.createElement('div');
        scrollContainer.style.cssText = 'position:relative;width:1000px;height:700px;overflow:auto;';
        const surface = document.createElement('div');
        surface.style.zoom = '1.5';
        const rootHost = document.createElement('div');
        surface.appendChild(rootHost);
        scrollContainer.appendChild(surface);
        document.body.appendChild(scrollContainer);
        Object.defineProperty(scrollContainer, 'clientWidth', { configurable: true, value: 1000 });
        Object.defineProperty(scrollContainer, 'clientHeight', { configurable: true, value: 700 });
        vi.spyOn(scrollContainer, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 700));

        const CURSOR_COUNT = 30;
        const SPANS_PER_CURSOR = 2;
        let spanBcrReads = 0;
        const blocks = new Map<string, any>();
        for (let i = 0; i < CURSOR_COUNT; i++) {
            const id = `p${i}`;
            blocks.set(id, { id, textLength: 40, runtime: { textLength: 40 } });
        }

        const createFakeRange = vi.fn().mockName('createFakeRange').mockImplementation((selection: any) => {
            const idx = Number(String(selection.firstBlockId).slice(1));
            const overlay = document.createElement('span');
            for (let s = 0; s < SPANS_PER_CURSOR; s++) {
                const part = document.createElement('span');
                // Raw coords divided by 1.5 zoom -> visual y = 30 + idx * 18 + s * 6
                const rawRect = new DOMRect(100 + s * 60, 20 + idx * 12, 40, 10);
                vi.spyOn(part, 'getBoundingClientRect').mockImplementation(() => {
                    spanBcrReads++;
                    return rawRect;
                });
                overlay.appendChild(part);
            }
            rootHost.appendChild(overlay);
            return {
                fakeSpans: [overlay],
                hasLostRenderedSpans: false,
                destroy: () => overlay.remove(),
            };
        });

        const doc = {
            selection: {
                selectionChange$,
                value: null,
                createSelection: (sel: ISelectionJSON) => {
                    const block = blocks.get(sel.anchor.blockId);
                    return {
                        ...sel,
                        start: { ...sel.anchor, block },
                        end: { ...sel.head, block },
                        firstBlockId: sel.anchor.blockId,
                        lastBlockId: sel.head.blockId,
                        isInSameBlock: true,
                        collapsed: false,
                    };
                },
                createFakeRange,
            },
            crud: { onTextUpdate$ },
            onDestroy$,
            afterInit: (callback: (root: any) => void) => callback({ hostElement: rootHost }),
            scrollContainer,
            config: {},
            model: { getTextLength: () => 40 },
            getBlockById: (id: string) => blocks.get(id),
            isEditable: () => true,
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        };

        const queuedFrames: FrameRequestCallback[] = [];
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
            queuedFrames.push(cb);
            return queuedFrames.length;
        });
        vi.spyOn(window, 'cancelAnimationFrame').mockReturnValue(undefined);

        const origGetComputedStyle = window.getComputedStyle.bind(window);
        let computedStyleCalls = 0;
        const computedStyleSpy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
            computedStyleCalls++;
            return origGetComputedStyle(el, pseudo);
        });

        const awareness = new PerfAwarenessHarness();
        let manager: BlockCraftAwareness | undefined;

        try {
            setZoomRectCapabilitiesForTest(document, {
                cssZoomSupported: true,
                computedZoomInherits: false,
                elementBcrDividedByZoom: true,
                rangeBcrDividedByZoom: true,
                rangeClientRectsDividedByZoom: true,
            });

            manager = new BlockCraftAwareness(doc as any, awareness as any);
            manager.setLocalUser({ id: 'local', name: 'Local' });

            const added: number[] = [];
            for (let i = 0; i < CURSOR_COUNT; i++) {
                const clientId = 100 + i;
                added.push(clientId);
                awareness.states.set(clientId, {
                    user: { id: `u-${i}`, name: `User ${i}` },
                    cursor: {
                        anchor: { blockId: `p${i}`, type: 'text', offset: 1 },
                        head: { blockId: `p${i}`, type: 'text', offset: 15 },
                        commonParent: `p${i}`,
                    },
                });
            }
            awareness.emitChange({ added, updated: [], removed: [] });

            // Auto-hide all 30 labels and finish fade-out.
            vi.advanceTimersByTime(3200);

            // Reset counters before measuring 60 frames × 5 burst pointermove events = 300 events.
            spanBcrReads = 0;
            computedStyleCalls = 0;
            const start = performance.now();

            for (let frame = 0; frame < 60; frame++) {
                // 5 events coalesced into 1 rAF per frame; sweep blank area (x = 20..70, misses all cursors at x >= 150).
                for (let burst = 0; burst < 5; burst++) {
                    scrollContainer.dispatchEvent(new PointerEvent('pointermove', {
                        clientX: 20 + ((frame + burst) % 50),
                        clientY: 20 + frame * 8,
                        pointerType: 'mouse',
                        buttons: 0,
                    }));
                }
                expect(queuedFrames.length).toBe(1);
                queuedFrames.shift()!(frame * 16);
            }

            const elapsedMs = performance.now() - start;
            const firstPassExpectedBcr = CURSOR_COUNT * SPANS_PER_CURSOR;

            // Frame 0 builds the hit-box cache once (60 BCR reads + 1 shared ancestor zoom walk);
            // frames 1..59 hit the numeric AABB cache with 0 BCR reads and 0 getComputedStyle calls.
            expect(spanBcrReads).toBe(firstPassExpectedBcr);
            // Ancestor depth is ~5 nodes (span -> span -> rootHost -> surface -> scrollContainer -> body -> html).
            // Without shared zoom context this would be 60 frames * 60 spans * 7 = 25,200 calls!
            expect(computedStyleCalls).toBeLessThanOrEqual(12);
            expect(elapsedMs).toBeLessThan(100);
            // eslint-disable-next-line no-console
            console.info(`[awa-perf] pointermove 60f (300 events, 30 cursors, pre-17.4 WebKit zoom): ` +
                `elapsed=${elapsedMs.toFixed(2)}ms, spanBcrReads=${spanBcrReads}, getComputedStyle=${computedStyleCalls}`);
            expect(computedStyleSpy).toHaveBeenCalled();
        }
        finally {
            setZoomRectCapabilitiesForTest(document, null);
            manager?.destroy();
            scrollContainer.remove();
            selectionChange$.complete();
            onTextUpdate$.complete();
            onDestroy$.complete();
            vi.useRealTimers();
        }
    });

    it('skips all rAF and geometry reads on 300 scroll events while 30 labels are hidden, and shares 1 zoom walk per frame while visible', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(2026, 0, 1, 0, 0, 0));

        const selectionChange$ = new BehaviorSubject<any>(null);
        const onTextUpdate$ = new Subject<any>();
        const onDestroy$ = new Subject<void>();
        const scrollContainer = document.createElement('div');
        const surface = document.createElement('div');
        surface.style.zoom = '1.5';
        const rootHost = document.createElement('div');
        surface.appendChild(rootHost);
        scrollContainer.appendChild(surface);
        document.body.appendChild(scrollContainer);
        Object.defineProperty(scrollContainer, 'clientWidth', { configurable: true, value: 900 });
        Object.defineProperty(scrollContainer, 'clientHeight', { configurable: true, value: 600 });
        const scrollRectSpy = vi.spyOn(scrollContainer, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 900, 600));

        const CURSOR_COUNT = 30;
        let anchorBcrReads = 0;
        const blocks = new Map<string, any>();
        for (let i = 0; i < CURSOR_COUNT; i++) {
            blocks.set(`p${i}`, { id: `p${i}`, textLength: 20, runtime: { textLength: 20 } });
        }

        const createFakeRange = vi.fn().mockName('createFakeRange').mockImplementation((selection: any) => {
            const idx = Number(String(selection.firstBlockId).slice(1));
            const overlay = document.createElement('span');
            const caret = document.createElement('span');
            const rect = new DOMRect(120, 40 + idx * 14, 2, 16);
            vi.spyOn(caret, 'getBoundingClientRect').mockImplementation(() => {
                anchorBcrReads++;
                return rect;
            });
            overlay.appendChild(caret);
            rootHost.appendChild(overlay);
            return {
                fakeSpans: [overlay],
                hasLostRenderedSpans: false,
                destroy: () => overlay.remove(),
            };
        });

        const doc = {
            selection: {
                selectionChange$,
                value: null,
                createSelection: (sel: ISelectionJSON) => {
                    const block = blocks.get(sel.anchor.blockId);
                    return {
                        ...sel,
                        start: { ...sel.anchor, block },
                        end: { ...sel.head, block },
                        firstBlockId: sel.anchor.blockId,
                        lastBlockId: sel.head.blockId,
                        isInSameBlock: true,
                        collapsed: true,
                    };
                },
                createFakeRange,
            },
            crud: { onTextUpdate$ },
            onDestroy$,
            afterInit: (callback: (root: any) => void) => callback({ hostElement: rootHost }),
            scrollContainer,
            config: {},
            model: { getTextLength: () => 20 },
            getBlockById: (id: string) => blocks.get(id),
            isEditable: () => true,
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        };

        const queuedFrames: FrameRequestCallback[] = [];
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
            queuedFrames.push(cb);
            return queuedFrames.length;
        });
        vi.spyOn(window, 'cancelAnimationFrame').mockReturnValue(undefined);

        const origGetComputedStyle = window.getComputedStyle.bind(window);
        let computedStyleCalls = 0;
        vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
            computedStyleCalls++;
            return origGetComputedStyle(el, pseudo);
        });

        const awareness = new PerfAwarenessHarness();
        let manager: BlockCraftAwareness | undefined;

        try {
            setZoomRectCapabilitiesForTest(document, {
                cssZoomSupported: true,
                computedZoomInherits: false,
                elementBcrDividedByZoom: true,
                rangeBcrDividedByZoom: true,
                rangeClientRectsDividedByZoom: true,
            });

            manager = new BlockCraftAwareness(doc as any, awareness as any);
            manager.setLocalUser({ id: 'local', name: 'Local' });
            const added: number[] = [];
            for (let i = 0; i < CURSOR_COUNT; i++) {
                const id = 200 + i;
                added.push(id);
                awareness.states.set(id, {
                    user: { id: `u-${i}`, name: `User ${i}` },
                    cursor: {
                        anchor: { blockId: `p${i}`, type: 'text', offset: 2 },
                        head: { blockId: `p${i}`, type: 'text', offset: 2 },
                        commonParent: `p${i}`,
                    },
                });
            }
            awareness.emitChange({ added, updated: [], removed: [] });

            // Phase A: 60 visible scroll frames under pre-17.4 WebKit zoom.
            anchorBcrReads = 0;
            computedStyleCalls = 0;
            const scrollReadsBefore = vi.mocked(scrollRectSpy).mock.calls.length;
            const visibleStart = performance.now();
            for (let f = 0; f < 60; f++) {
                scrollContainer.dispatchEvent(new Event('scroll'));
                scrollContainer.dispatchEvent(new Event('scroll'));
                expect(queuedFrames.length).toBe(1);
                queuedFrames.shift()!(f * 16);
            }
            const visibleElapsed = performance.now() - visibleStart;
            const visibleComputedStyleCalls = computedStyleCalls;
            expect(anchorBcrReads).toBe(60 * CURSOR_COUNT);
            expect(vi.mocked(scrollRectSpy).mock.calls.length).toBe(scrollReadsBefore);
            // At most 1 ancestor walk per frame (~7 nodes * 60 = 420), NOT 30 * 7 * 60 = 12,600.
            expect(visibleComputedStyleCalls).toBeGreaterThan(0);
            expect(visibleComputedStyleCalls).toBeLessThanOrEqual(60 * 10);

            // Phase B: After 3s auto-hide + 180ms fade, 300 scroll events do ZERO work.
            vi.advanceTimersByTime(3200);
            anchorBcrReads = 0;
            computedStyleCalls = 0;
            const hiddenStart = performance.now();
            for (let i = 0; i < 300; i++) {
                scrollContainer.dispatchEvent(new Event('scroll'));
            }
            const hiddenElapsed = performance.now() - hiddenStart;

            expect(queuedFrames.length).toBe(0);
            expect(anchorBcrReads).toBe(0);
            expect(computedStyleCalls).toBe(0);
            expect(hiddenElapsed).toBeLessThan(20);
            // eslint-disable-next-line no-console
            console.info(`[awa-perf] scroll (30 cursors, pre-17.4 WebKit zoom): ` +
                `visible60f=${visibleElapsed.toFixed(2)}ms (getComputedStyle=${visibleComputedStyleCalls}), ` +
                `hidden300ev=${hiddenElapsed.toFixed(2)}ms (rAF=0, bcr=0, getComputedStyle=${computedStyleCalls})`);
        }
        finally {
            setZoomRectCapabilitiesForTest(document, null);
            manager?.destroy();
            scrollContainer.remove();
            selectionChange$.complete();
            onTextUpdate$.complete();
            onDestroy$.complete();
            vi.useRealTimers();
        }
    });

    it('batches 10 simultaneous overlapping hover reveals with strictly 1 viewport bounds read and 0 heartbeats rebuilds', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(2026, 0, 1, 0, 0, 0));

        const selectionChange$ = new BehaviorSubject<any>(null);
        const onTextUpdate$ = new Subject<any>();
        const onDestroy$ = new Subject<void>();
        const scrollContainer = document.createElement('div');
        const rootHost = document.createElement('div');
        scrollContainer.appendChild(rootHost);
        document.body.appendChild(scrollContainer);
        Object.defineProperty(scrollContainer, 'clientWidth', { configurable: true, value: 800 });
        Object.defineProperty(scrollContainer, 'clientHeight', { configurable: true, value: 600 });
        const scrollRectSpy = vi.spyOn(scrollContainer, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 800, 600));

        const OVERLAP_COUNT = 10;
        let anchorBcrReads = 0;
        const block = { id: 'p0', textLength: 30, runtime: { textLength: 30 } };
        const createFakeRange = vi.fn().mockName('createFakeRange').mockImplementation(() => {
            const overlay = document.createElement('span');
            const caret = document.createElement('span');
            vi.spyOn(caret, 'getBoundingClientRect').mockImplementation(() => {
                anchorBcrReads++;
                return new DOMRect(200, 150, 2, 18);
            });
            overlay.appendChild(caret);
            rootHost.appendChild(overlay);
            return {
                fakeSpans: [overlay],
                hasLostRenderedSpans: false,
                destroy: () => overlay.remove(),
            };
        });
        const doc = {
            selection: {
                selectionChange$,
                value: null,
                createSelection: (sel: ISelectionJSON) => ({
                    ...sel,
                    start: { ...sel.anchor, block },
                    end: { ...sel.head, block },
                    firstBlockId: 'p0',
                    lastBlockId: 'p0',
                    isInSameBlock: true,
                    collapsed: true,
                }),
                createFakeRange,
            },
            crud: { onTextUpdate$ },
            onDestroy$,
            afterInit: (callback: (root: any) => void) => callback({ hostElement: rootHost }),
            scrollContainer,
            config: {},
            model: { getTextLength: () => 30 },
            getBlockById: () => block,
            isEditable: () => true,
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        };

        const queuedFrames: FrameRequestCallback[] = [];
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
            queuedFrames.push(cb);
            return queuedFrames.length;
        });
        vi.spyOn(window, 'cancelAnimationFrame').mockReturnValue(undefined);

        const awareness = new PerfAwarenessHarness();
        const manager = new BlockCraftAwareness(doc as any, awareness as any);
        manager.setLocalUser({ id: 'local', name: 'Local' });

        try {
            const ids: number[] = [];
            for (let i = 0; i < OVERLAP_COUNT; i++) {
                const id = 300 + i;
                ids.push(id);
                awareness.states.set(id, {
                    user: { id: `overlap-${i}`, name: `Overlap ${i}` },
                    cursor: {
                        anchor: { blockId: 'p0', type: 'text', offset: 5 },
                        head: { blockId: 'p0', type: 'text', offset: 5 },
                        commonParent: 'p0',
                    },
                });
            }
            awareness.emitChange({ added: ids, updated: [], removed: [] });
            expect(createFakeRange).toHaveBeenCalledTimes(OVERLAP_COUNT);

            // Hide all 10 labels.
            vi.advanceTimersByTime(3200);

            // Test 100 awareness heartbeats × 10 cursors = 1,000 updates -> 0 FakeRange rebuilds, 0 BCR reads!
            createFakeRange.mockClear();
            anchorBcrReads = 0;
            const hbStart = performance.now();
            for (let round = 0; round < 100; round++) {
                awareness.emitChange({ added: [], updated: ids, removed: [] });
            }
            const hbElapsed = performance.now() - hbStart;
            expect(createFakeRange).not.toHaveBeenCalled();
            expect(anchorBcrReads).toBe(0);
            expect(hbElapsed).toBeLessThan(40);

            // Hover over the overlapping point -> all 10 labels reveal in ONE batched pass:
            // 1 viewport bounds read (not 10!), and 10 anchor BCR reads total (reused from hitTest, not 20!).
            scrollRectSpy.mockClear();
            anchorBcrReads = 0;
            scrollContainer.dispatchEvent(new PointerEvent('pointermove', {
                clientX: 201,
                clientY: 158,
                pointerType: 'mouse',
                buttons: 0,
            }));
            queuedFrames.shift()!(16);

            const visibleTags = document.querySelectorAll('[data-blockcraft-cursor-label-layer="true"] .blockcraft-cursor-tag[data-visible="true"]');
            expect(visibleTags.length).toBe(OVERLAP_COUNT);
            expect(vi.mocked(scrollRectSpy).mock.calls.length).toBe(1);
            expect(anchorBcrReads).toBe(OVERLAP_COUNT);
            // eslint-disable-next-line no-console
            console.info(`[awa-perf] 1000 heartbeats=${hbElapsed.toFixed(2)}ms (rebuilds=0), ` +
                `10-overlap simultaneous reveal: viewportReads=${vi.mocked(scrollRectSpy).mock.calls.length}, anchorReads=${anchorBcrReads}`);
        }
        finally {
            manager.destroy();
            scrollContainer.remove();
            selectionChange$.complete();
            onTextUpdate$.complete();
            onDestroy$.complete();
            vi.useRealTimers();
        }
    });

    it('handles 500-block virtual scroll × 30 cursors × 120 window shifts + 200 churn cycles without leaks', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(2026, 0, 1, 0, 0, 0));

        const selectionChange$ = new Subject<any>();
        const onTextUpdate$ = new Subject<any>();
        const onDestroy$ = new Subject<void>();
        const viewChange$ = new Subject<{
            mountedRootIds: readonly string[];
        }>();
        const structureChange$ = new Subject<void>();
        const scrollContainer = document.createElement('div');
        const rootHost = document.createElement('div');
        scrollContainer.appendChild(rootHost);
        document.body.appendChild(scrollContainer);

        const TOTAL_BLOCKS = 500;
        const WINDOW_SIZE = 20;
        const CURSOR_COUNT = 30;
        let mountedSet = new Set<string>();
        let mountedRootIds: string[] = [];
        const setWindow = (startIdx: number) => {
            mountedRootIds = [];
            mountedSet = new Set<string>();
            for (let i = startIdx; i < Math.min(TOTAL_BLOCKS, startIdx + WINDOW_SIZE); i++) {
                const id = `b${i}`;
                mountedRootIds.push(id);
                mountedSet.add(id);
            }
        };
        setWindow(0);

        const blocks = new Map<string, any>();
        for (let i = 0; i < TOTAL_BLOCKS; i++) {
            blocks.set(`b${i}`, { id: `b${i}`, textLength: 10, runtime: { textLength: 10 } });
        }

        const createFakeRange = vi.fn().mockName('createFakeRange').mockImplementation(() => {
            const overlay = document.createElement('span');
            overlay.classList.add('blockcraft-cursor');
            overlay.appendChild(document.createElement('span'));
            rootHost.appendChild(overlay);
            return {
                fakeSpans: [overlay],
                hasLostRenderedSpans: false,
                destroy: () => overlay.remove(),
            };
        });
        const doc = {
            rootId: 'root',
            isInitialized: true,
            selection: {
                selectionChange$,
                createFakeRange,
                createSelection: (sel: ISelectionJSON) => {
                    const block = blocks.get(sel.anchor.blockId);
                    return {
                        ...sel,
                        start: { ...sel.anchor, block },
                        end: { ...sel.head, block },
                        firstBlockId: sel.anchor.blockId,
                        lastBlockId: sel.head.blockId,
                        isInSameBlock: true,
                        collapsed: true,
                        contains: (id: string) => id === sel.anchor.blockId,
                    };
                },
            },
            crud: { onTextUpdate$ },
            onDestroy$,
            afterInit: (callback: (root: any) => void) => callback({ hostElement: rootHost }),
            scrollContainer,
            config: {},
            virtualization: { enabled: true, viewChange$ },
            vm: {
                getMountedRootChildIds: () => [...mountedRootIds],
                isMounted: (id: string) => mountedSet.has(id),
            },
            model: {
                structureChange$,
                getTextLength: () => 10,
                getPath: (id: string) => ['root', id],
            },
            getBlockById: (id: string) => blocks.get(id),
            isEditable: () => true,
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        };

        const awareness = new PerfAwarenessHarness();
        const manager = new BlockCraftAwareness(doc as any, awareness as any);
        manager.setLocalUser({ id: 'local', name: 'Local' });

        try {
            const ids: number[] = [];
            for (let i = 0; i < CURSOR_COUNT; i++) {
                const id = 400 + i;
                const blockId = `b${Math.floor((i * TOTAL_BLOCKS) / CURSOR_COUNT)}`;
                ids.push(id);
                awareness.states.set(id, {
                    user: { id: `v-${i}`, name: `Virtual ${i}` },
                    cursor: {
                        anchor: { blockId, type: 'text', offset: 2 },
                        head: { blockId, type: 'text', offset: 2 },
                        commonParent: blockId,
                    },
                });
            }
            awareness.emitChange({ added: ids, updated: [], removed: [] });

            const start = performance.now();
            // 120 sliding window updates across 500 blocks (down and back up).
            for (let step = 0; step < 60; step++) {
                setWindow(step * 8);
                viewChange$.next({ mountedRootIds });
            }
            for (let step = 59; step >= 0; step--) {
                setWindow(step * 8);
                viewChange$.next({ mountedRootIds });
            }
            // 200 join/leave churn cycles.
            for (let c = 0; c < 200; c++) {
                const tempId = 1000 + c;
                awareness.states.set(tempId, {
                    user: { id: `temp-${c}`, name: `Temp ${c}` },
                    cursor: {
                        anchor: { blockId: 'b2', type: 'text', offset: 1 },
                        head: { blockId: 'b2', type: 'text', offset: 1 },
                        commonParent: 'b2',
                    },
                });
                awareness.emitChange({ added: [tempId], updated: [], removed: [] });
                awareness.states.delete(tempId);
                awareness.emitChange({ added: [], updated: [], removed: [tempId] });
            }
            const elapsedMs = performance.now() - start;

            expect(elapsedMs).toBeLessThan(200);

            manager.destroy();
            // Advance fake clock past any potential leaked timers and assert zero DOM residue.
            vi.advanceTimersByTime(10000);
            expect(rootHost.querySelectorAll('.blockcraft-cursor').length).toBe(0);
            expect(document.querySelectorAll('[data-blockcraft-cursor-label-layer="true"]').length).toBe(0);
            expect(document.querySelectorAll('.blockcraft-cursor-tag').length).toBe(0);
            // eslint-disable-next-line no-console
            console.info(`[awa-perf] virtual scroll 120 shifts (500 blocks × 30 cursors) + 200 churn cycles: ` +
                `elapsed=${elapsedMs.toFixed(2)}ms, leaks=0`);
        }
        finally {
            manager.destroy();
            scrollContainer.remove();
            selectionChange$.complete();
            onTextUpdate$.complete();
            onDestroy$.complete();
            viewChange$.complete();
            structureChange$.complete();
            vi.useRealTimers();
        }
    });
});
