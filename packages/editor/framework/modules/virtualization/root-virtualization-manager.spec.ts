import type { Mock } from "vitest";
import { storeBlockPosition } from '../object/block-placement/state';
import { BehaviorSubject, Subject } from 'rxjs';
import { BlockNodeType } from '../../block-std/types';
import { HeightMap } from './height-map';
import { ContinuousLayoutProjection } from './layout-projection';
import type { VerticalLayoutProjection } from './layout-projection';
import { prepareRootLayoutProjectionUpdate, registerRootLayoutProjection, reportRootIdlePrefetchMeasurements, RootVirtualizationManager, subscribeRootIdlePrefetchHandoffs, } from './root-virtualization-manager';
import type { VirtualizationConfig } from './types';
import { calculateProjectedViewportRange } from './viewport-range';
import { SelectionManager } from '../selection';

describe('RootVirtualizationManager', () => {
    type CapturedIdlePrefetchTraceEvent = {
        sequence: number;
        timestamp: number;
        phase: string;
        kind: string;
        lane?: string;
        rootId?: string;
        flavour?: string;
        durationMs?: number;
        projectedHeight?: number;
        viewportHeight?: number;
        estimatedHeight?: number;
        measuredHeight?: number;
        reason?: string;
        epoch?: number;
        count?: number;
    };

    type CapturedVirtualDocumentRoot = {
        id: string;
        index: number;
        flavour: string;
        offset: number;
        height: number;
        heightState: 'estimated' | 'measured' | 'stale';
        viewState: 'unmounted' | 'retained' | 'mounted' | 'near' | 'sweep' | 'viewport';
    };

    type CapturedVirtualDocument = {
        revision: number;
        projectionKind: 'continuous' | 'custom';
        projectionRevision: number;
        totalHeight: number;
        viewportTop: number;
        viewportHeight: number;
        roots: CapturedVirtualDocumentRoot[];
    };

    function createHarness(retainedViewLimit = 12, rootBlockCount = 20, config: VirtualizationConfig = {}, ownerDocument: Document = document, realLayout = false) {
        const ids = Array.from({ length: rootBlockCount }, (_, index) => `b${index}`);
        let layoutIds = [...ids];
        const mounted = new Set<string>();
        const refs = new Map<string, any>();
        const rootContainer = ownerDocument.createElement('div');
        const scrollContainer = ownerDocument.createElement('div');
        scrollContainer.append(rootContainer);
        if (realLayout) {
            scrollContainer.style.cssText = 'position:fixed;top:100px;left:100px;height:96px;width:300px;overflow:auto';
            ownerDocument.body.appendChild(scrollContainer);
        }
        else {
            Object.defineProperty(scrollContainer, 'clientHeight', { value: 96 });
            Object.defineProperty(scrollContainer, 'scrollTop', { value: 0, writable: true });
            vi.spyOn(rootContainer, 'getBoundingClientRect').mockImplementation(() => createRect(-scrollContainer.scrollTop, layoutIds.length * 48));
            vi.spyOn(scrollContainer, 'getBoundingClientRect').mockReturnValue({
                top: 0,
                bottom: 96,
                left: 0,
                right: 100,
                width: 100,
                height: 96,
                x: 0,
                y: 0,
                toJSON: () => ({}),
            } as DOMRect);
        }
        const structureChange$ = new Subject<any>();
        const selection$ = new BehaviorSubject<any>(null);
        const compositionSession = { isIdle: true };
        let structureRevision = 0;
        let deferredSparseRootOrder = false;
        let adapter: any = null;

        const ensureRef = (id: string) => {
            let ref = refs.get(id);
            if (ref)
                return ref;
            const hostElement = ownerDocument.createElement('div');
            hostElement.dataset['blockId'] = id;
            if (realLayout)
                hostElement.style.cssText = 'height:48px;box-sizing:border-box';
            else
                vi.spyOn(hostElement, 'getBoundingClientRect').mockImplementation(() => createRect(layoutIds.indexOf(id) * 48 - scrollContainer.scrollTop, 48));
            ref = { instance: { id, hostElement } };
            refs.set(id, ref);
            return ref;
        };
        const syncDom = () => {
            Array.from(rootContainer.children).forEach((node) => node.remove());
            ids.filter((id) => mounted.has(id)).forEach((id) => rootContainer.append(ensureRef(id).instance.hostElement));
        };
        const mountRootChild = (id: string) => {
            mounted.add(id);
            syncDom();
            return ensureRef(id);
        };
        const vm = {
            _mountPlacementChildren: vi.fn().mockName('_mountPlacementChildren').mockReturnValue(false),
            _releaseUnrenderedPlacementChildren: vi.fn().mockName('_releaseUnrenderedPlacementChildren'),
            mountRootChild: vi.fn().mockName('mountRootChild').mockImplementation(mountRootChild),
            retainRootChild: vi.fn().mockName('retainRootChild').mockImplementation((id: string) => {
                mounted.delete(id);
                syncDom();
                return refs.get(id);
            }),
            destroyRetainedRootChild: vi.fn().mockName('destroyRetainedRootChild').mockImplementation((id: string) => {
                if (mounted.has(id))
                    return false;
                return refs.delete(id);
            }),
            getRetainedRootChildIds: () => [...refs.keys()].filter(id => !mounted.has(id)),
            isMounted: vi.fn().mockName('isMounted').mockImplementation((id: string) => mounted.has(id)),
            getMountedRootChildIds: () => ids.filter(id => mounted.has(id)),
            get: (id: string) => refs.get(id),
            get hasDeferredSparseRootOrder() {
                return deferredSparseRootOrder;
            },
            _flushDeferredSparseRootOrder: vi.fn().mockName('_flushDeferredSparseRootOrder').mockImplementation(() => {
                const hadDeferredOrder = deferredSparseRootOrder;
                deferredSparseRootOrder = false;
                return hadDeferredOrder;
            }),
            _reconcileSparseRootChildren: vi.fn().mockName('_reconcileSparseRootChildren'),
        };
        const doc = {
            rootId: 'root',
            root: {
                hostElement: rootContainer,
                childrenRenderRef: { containerElement: rootContainer },
            },
            model: {
                get structureRevision() {
                    return structureRevision;
                },
                getChildrenIds: () => [...ids],
                getFlavour: () => 'paragraph',
                getProps: () => ({}),
                getPath: (id: string) => ['root', id],
                exists: (id: string) => ids.includes(id) || id === 'nested',
                structureChange$,
            },
            vm,
            selection: {
                changeObserve: () => selection$.asObservable(),
                registerProjectionMountAdapter: (value: unknown) => {
                    adapter = value;
                    return () => {
                        adapter = null;
                    };
                },
            },
            ngZone: { runOutsideAngular: (fn: () => void) => fn() },
            event: { status: { isComposing: false } },
            inputManger: { compositionSession },
            logger: { warn: vi.fn().mockName('warn') },
            messageService: { warn: vi.fn().mockName('messageWarn') },
        };
        const manager = new RootVirtualizationManager(doc as any, {
            enabled: true,
            overscanViewports: 1,
            retainedViewLimit,
            ...config,
            estimatedHeights: {
                paragraph: 48,
                ...config.estimatedHeights,
            },
        });
        const replaceRootIds = (nextIds: readonly string[], affectedRootIds?: readonly string[], affectedParentIds?: readonly string[]) => {
            ids.splice(0, ids.length, ...nextIds);
            structureRevision++;
            structureChange$.next({ affectedRootIds, affectedParentIds });
            layoutIds = [...ids];
            syncDom();
        };
        return {
            adapter: () => adapter,
            compositionSession,
            doc,
            ids,
            advanceStructureRevision: () => structureRevision++,
            ensureRef,
            manager,
            mountRootChild,
            mounted,
            refs,
            replaceRootIds,
            setDeferredSparseRootOrder: (value: boolean) => {
                deferredSparseRootOrder = value;
            },
            scrollContainer,
            selection$,
            structureChange$,
            vm,
        };
    }

    function configureModelEstimateHarness(h: ReturnType<typeof createHarness>, initialHeight = 48) {
        const contentChange$ = new Subject<any>();
        const estimates = new Map<string, number | undefined>(h.ids.map(id => [id, initialHeight]));
        const estimateHeight = vi.fn().mockName('estimateHeight').mockImplementation((context: {
            blockId: string;
        }) => estimates.get(context.blockId));
        (h.doc.model as any).contentChange$ = contentChange$;
        (h.doc.model as any).getChildrenIds = (blockId: string) => blockId === 'root' ? [...h.ids] : [];
        (h.doc.model as any).getFlavour = () => 'custom-estimate';
        (h.doc.model as any).getNodeType = () => BlockNodeType.editable;
        (h.doc.model as any).getProps = () => ({});
        (h.doc as any).schemas = {
            get: () => ({
                metadata: { virtualization: { estimateHeight } },
            }),
        };
        const emitContentChange = (blockId: string, kinds: readonly string[] = ['props']) => contentChange$.next({
            blockIds: [blockId],
            kinds,
            origin: null,
            local: true,
            isUndoRedo: false,
        });
        return { contentChange$, emitContentChange, estimateHeight, estimates };
    }

    function configureIdlePrefetchHarness(h: ReturnType<typeof createHarness>) {
        const flavours = new Map(h.ids.map(id => [id, 'paragraph']));
        const nodeTypes = new Map<string, BlockNodeType>(h.ids.map(id => [id, BlockNodeType.editable]));
        const children = new Map(h.ids.map(id => [id, [] as string[]]));
        const deltas = new Map<string, Array<{
            insert: unknown;
        }>>(h.ids.map(id => [id, [{ insert: `idle prefetch ${id}` }]]));
        const schemas = new Map<string, any>([
            ['paragraph', {
                    metadata: { virtualization: { speculativeMount: 'safe' } },
                }],
        ]);
        (h.doc.model as any).getChildrenIds = (blockId: string) => blockId === 'root' ? [...h.ids] : [...(children.get(blockId) ?? [])];
        (h.doc.model as any).getFlavour = (blockId: string) => flavours.get(blockId);
        (h.doc.model as any).getNodeType = (blockId: string) => nodeTypes.get(blockId);
        (h.doc.model as any).getTextDeltas = (blockId: string) => deltas.get(blockId);
        (h.doc.model as any).getProps = () => ({});
        (h.doc as any).schemas = {
            get: (flavour: string) => schemas.get(flavour),
        };

        return { children, deltas, flavours, nodeTypes, schemas };
    }

    function captureIdlePrefetchTrace(h: ReturnType<typeof createHarness>): CapturedIdlePrefetchTraceEvent[] {
        return (h.manager.captureIdlePrefetchDiagnostics() as unknown as {
            trace: CapturedIdlePrefetchTraceEvent[];
        }).trace;
    }

    function captureVirtualDocument(h: ReturnType<typeof createHarness>): CapturedVirtualDocument {
        return (h.manager.captureIdlePrefetchDiagnostics() as unknown as {
            virtualDocument: CapturedVirtualDocument;
        }).virtualDocument;
    }

    it('captures virtual document geometry and ordered view/height ownership without DOM reads', () => {
        const h = createHarness(12, 20, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;
        manager.reconcileFrame();

        manager.idlePrefetch.idlePrefetchNearRootIds.add('b0');
        manager.idlePrefetch.idlePrefetchNearRootIds.add('b10');
        manager.idlePrefetch.idlePrefetchNearRootIds.add('b11');
        manager.idlePrefetch.idlePrefetchEvictRootIds.add('b11');
        h.mountRootChild('b10');
        h.mountRootChild('b11');
        h.mountRootChild('b12');
        h.ensureRef('b13');
        manager.idlePrefetch.idlePrefetchMeasurementEpoch = 3;
        manager.idlePrefetch.idlePrefetchMeasuredEpochByRoot.set('b10', 3);
        manager.idlePrefetch.idlePrefetchMeasuredEpochByRoot.set('b11', 2);
        manager.continuousHeights.continuousHeightProvenance.set('b12', {
            previousModelDriven: false,
            hasMeasuredHeight: true,
            measurementFresh: true,
        });
        manager.continuousHeights.continuousHeightProvenance.set('b13', {
            previousModelDriven: false,
            hasMeasuredHeight: true,
            measurementFresh: false,
        });

        const rootRect = h.doc.root.childrenRenderRef.containerElement
            .getBoundingClientRect as Mock;
        const viewportRect = h.scrollContainer.getBoundingClientRect as Mock;
        rootRect.mockClear();
        viewportRect.mockClear();

        const snapshot = captureVirtualDocument(h);
        const roots = new Map(snapshot.roots.map(root => [root.id, root]));
        expect(snapshot).toEqual(expect.objectContaining({
            revision: 1,
            projectionKind: 'continuous',
            projectionRevision: manager.layoutProjection.revision,
            totalHeight: 20 * 48,
            viewportTop: 0,
            viewportHeight: 96,
        }));
        expect(snapshot.roots.length).toBe(h.ids.length);
        expect(roots.get('b0')?.viewState).toBe('viewport');
        expect(roots.get('b2')?.viewState).toBe('mounted');
        expect(roots.get('b10')).toEqual(expect.objectContaining({
            index: 10,
            flavour: 'paragraph',
            offset: 10 * 48,
            height: 48,
            heightState: 'measured',
            viewState: 'near',
        }));
        expect(roots.get('b11')).toEqual(expect.objectContaining({
            heightState: 'stale',
            viewState: 'sweep',
        }));
        expect(roots.get('b12')).toEqual(expect.objectContaining({
            heightState: 'measured',
            viewState: 'mounted',
        }));
        expect(roots.get('b13')).toEqual(expect.objectContaining({
            heightState: 'stale',
            viewState: 'retained',
        }));
        expect(roots.get('b14')).toEqual(expect.objectContaining({
            heightState: 'estimated',
            viewState: 'unmounted',
        }));
        expect(rootRect).not.toHaveBeenCalled();
        expect(viewportRect).not.toHaveBeenCalled();
        expect(captureVirtualDocument(h).revision).toBe(snapshot.revision);

        manager.heights.update(14, 49);
        const heightChanged = captureVirtualDocument(h);
        expect(heightChanged.revision).toBeGreaterThan(snapshot.revision);
        expect(heightChanged.roots.find(root => root.id === 'b14')?.height).toBe(49);

        manager.continuousHeights.continuousHeightProvenance.set('b14', {
            previousModelDriven: false,
            hasMeasuredHeight: true,
            measurementFresh: true,
        });
        const stateChanged = captureVirtualDocument(h);
        expect(stateChanged.revision).toBeGreaterThan(heightChanged.revision);
        expect(stateChanged.roots.find(root => root.id === 'b14')?.heightState)
            .toBe('measured');
        expect(rootRect).not.toHaveBeenCalled();
        expect(viewportRect).not.toHaveBeenCalled();
        h.manager.dispose();
    });

    it('updates cached layout viewport coordinates when a stable DOM window is skipped', () => {
        const h = createHarness(12, 20);
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;
        manager.reconcileFrame();
        const before = captureVirtualDocument(h);
        h.vm.mountRootChild.mockClear();

        h.scrollContainer.scrollTop = 10;
        manager.reconcileFrame();

        const after = captureVirtualDocument(h);
        expect(after.viewportTop).toBe(10);
        expect(after.viewportHeight).toBe(96);
        expect(after.projectionRevision).toBe(before.projectionRevision);
        expect(after.revision).toBeGreaterThan(before.revision);
        expect(captureVirtualDocument(h).revision).toBe(after.revision);
        expect(h.vm.mountRootChild).not.toHaveBeenCalled();
        h.manager.dispose();
    });

    it('does not invent measured provenance for a custom projection', () => {
        const h = createHarness(12, 6, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 60));
        const projection = new ContinuousLayoutProjection(heights);
        manager.layoutProjection = projection;
        manager.diagnostics.cacheVirtualDocumentViewport(120, 96);
        manager.idlePrefetch.idlePrefetchMeasurementEpoch = 4;
        manager.idlePrefetch.idlePrefetchMeasuredEpochByRoot.set('b2', 4);
        manager.idlePrefetch.idlePrefetchMeasuredEpochByRoot.set('b3', 3);
        manager.idlePrefetch.idlePrefetchInvalidatedRootIds.add('b4');
        manager.continuousHeights.continuousHeightProvenance.set('b5', {
            previousModelDriven: false,
            hasMeasuredHeight: true,
            measurementFresh: true,
        });

        const snapshot = captureVirtualDocument(h);
        const roots = new Map(snapshot.roots.map(root => [root.id, root]));
        expect(snapshot).toEqual(expect.objectContaining({
            projectionKind: 'custom',
            projectionRevision: projection.revision,
            totalHeight: 6 * 60,
            viewportTop: 120,
            viewportHeight: 96,
        }));
        expect(roots.get('b2')?.heightState).toBe('measured');
        expect(roots.get('b3')?.heightState).toBe('stale');
        expect(roots.get('b4')?.heightState).toBe('stale');
        expect(roots.get('b5')?.heightState).toBe('estimated');
        h.manager.dispose();
        projection.dispose();
    });

    it('keeps idle prefetch inactive by default and when explicitly disabled', () => {
        for (const config of [{}, { idlePrefetch: false }]) {
            const h = createHarness(12, 8, config);
            configureIdlePrefetchHarness(h);
            h.manager.init(h.scrollContainer);
            (h.manager as any).idlePrefetch.armIdlePrefetch();

            expect((h.manager as any).idlePrefetch.idlePrefetchScheduler).toBeNull();
            expect(h.manager.captureIdlePrefetchDiagnostics().enabled).toBe(false);
            expect(h.vm.mountRootChild).not.toHaveBeenCalled();
            h.manager.dispose();
        }
    });

    it('prefetches only safe direct editable leaves with string-only deltas', () => {
        const h = createHarness(12, 6, { idlePrefetch: true });
        const idle = configureIdlePrefetchHarness(h);
        idle.flavours.set('b1', 'keep-alive-safe');
        idle.schemas.set('keep-alive-safe', {
            metadata: {
                virtualization: {
                    speculativeMount: 'safe',
                    viewRetention: 'keep-alive',
                },
            },
        });
        idle.children.set('b2', ['nested']);
        idle.deltas.set('b3', [{ insert: { mention: 'u1' } }]);
        idle.flavours.set('b4', 'not-marked-safe');
        idle.schemas.set('not-marked-safe', {
            metadata: { virtualization: {} },
        });
        idle.nodeTypes.set('b5', BlockNodeType.void);
        h.manager.init(h.scrollContainer);

        const isCandidate = (index: number) => (h.manager as any).idlePrefetch.isIdlePrefetchCandidate(index);
        expect(h.ids.map((_, index) => isCandidate(index))).toEqual([
            true,
            false,
            false,
            false,
            false,
            false,
        ]);
        h.manager.dispose();
    });

    it('lets the host retention resolver veto an otherwise safe schema', () => {
        const h = createHarness(12, 4, {
            idlePrefetch: true,
            resolveViewRetention: () => 'keep-alive',
        });
        configureIdlePrefetchHarness(h);
        h.manager.init(h.scrollContainer);

        expect((h.manager as any).idlePrefetch.isIdlePrefetchCandidate(0)).toBe(false);
        h.manager.dispose();
    });

    it('pins at most one projected viewport of near roots in scroll direction', () => {
        const h = createHarness(12, 30, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        h.scrollContainer.scrollTop = 480;
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;
        const viewportHeight = h.scrollContainer.clientHeight;
        const viewport = calculateProjectedViewportRange(manager.layoutProjection, manager.getViewportTop(), viewportHeight, 1);

        manager.idlePrefetch.idlePrefetchDirection = 1;
        const forward = manager.idlePrefetch.resolveIdlePrefetchNearIndices() as number[];
        expect(forward.length).toBeGreaterThan(0);
        expect(forward.every(index => index > viewport[1])).toBe(true);
        expect(forward).toEqual([...forward].sort((left, right) => left - right));
        expect(forward.reduce((height, index) => height + manager.layoutProjection.extentAt(index), 0)).toBeLessThanOrEqual(viewportHeight);
        manager.idlePrefetch.replaceIdlePrefetchNearPin(forward.map(index => h.ids[index]));
        expect([...manager.pins.snapshot()]).toEqual([...forward].sort((a, b) => a - b));

        manager.idlePrefetch.idlePrefetchDirection = -1;
        const backward = manager.idlePrefetch.resolveIdlePrefetchNearIndices() as number[];
        expect(backward.length).toBeGreaterThan(0);
        expect(backward.every(index => index < viewport[0])).toBe(true);
        expect(backward).toEqual([...backward].sort((left, right) => right - left));
        expect(backward.reduce((height, index) => height + manager.layoutProjection.extentAt(index), 0)).toBeLessThanOrEqual(viewportHeight);
        manager.idlePrefetch.replaceIdlePrefetchNearPin(backward.map(index => h.ids[index]));
        expect([...manager.pins.snapshot()]).toEqual([...backward].sort((a, b) => a - b));
        h.manager.dispose();
    });

    it('releases the previous directional near pin immediately on scroll', () => {
        const h = createHarness(12, 30, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;
        const nearIndices = [10, 11];
        manager.idlePrefetch.replaceIdlePrefetchNearPin(nearIndices.map(index => h.ids[index]));
        expect(manager.idlePrefetch.idlePrefetchNearRootIds.size).toBe(2);
        expect(nearIndices.every(index => manager.pins.snapshot().has(index))).toBe(true);

        h.scrollContainer.scrollTop = 48;
        h.scrollContainer.dispatchEvent(new Event('scroll'));

        expect(manager.idlePrefetch.idlePrefetchNearRootIds.size).toBe(0);
        expect(nearIndices.every(index => !manager.pins.snapshot().has(index))).toBe(true);
        h.manager.dispose();
    });

    it('hands off prefetched near roots that enter the viewport on scroll before releasing remaining near pins', () => {
        const h = createHarness(12, 30, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;
        const warmedIndex = 10;
        const warmedId = h.ids[warmedIndex];
        manager.idlePrefetch.replaceIdlePrefetchNearPin([warmedId]);
        h.mountRootChild(warmedId);
        const handoffs: (readonly string[])[] = [];
        const unsubscribe = subscribeRootIdlePrefetchHandoffs(h.manager, rootIds => handoffs.push(rootIds));

        h.scrollContainer.scrollTop = manager.layoutProjection.contentOffsetAt(warmedIndex);
        vi.spyOn(manager, 'getViewportTop').mockReturnValue(h.scrollContainer.scrollTop);
        h.scrollContainer.dispatchEvent(new Event('scroll'));

        expect(manager.idlePrefetch.idlePrefetchNearRootIds.size).toBe(0);
        expect(manager.pins.snapshot().has(warmedIndex)).toBe(false);
        expect(h.manager.captureIdlePrefetchDiagnostics().hits).toBe(1);
        expect(handoffs.at(-1)).toEqual([warmedId]);
        unsubscribe();
        h.manager.dispose();
    });

    it('ignores self-inflicted measurement anchor scroll events without cancelling idle prefetch', () => {
        const h = createHarness(12, 30, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        h.scrollContainer.scrollTop = 200;
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;
        const warmedId = h.ids[18];
        manager.idlePrefetch.idlePrefetchEpisodeActive = true;
        manager.idlePrefetch.replaceIdlePrefetchNearPin([warmedId]);

        // Measure a block above the viewport so restoreContinuousMeasurementAnchor adjusts scrollTop.
        vi.spyOn(manager, 'getViewportTop').mockReturnValue(200);
        manager.applyObservedMeasurements([[h.ids[0], 60]]);
        expect(h.scrollContainer.scrollTop).toBeGreaterThan(200);

        // The browser fires an async scroll event at the compensated scrollTop; idle prefetch must stay intact.
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        expect(manager.idlePrefetch.idlePrefetchNearRootIds.has(warmedId)).toBe(true);
        expect(h.manager.captureIdlePrefetchDiagnostics().cancellations).toBe(0);

        // A subsequent real scroll to a different position still cancels and releases remaining near pins.
        h.scrollContainer.scrollTop += 120;
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        expect(manager.idlePrefetch.idlePrefetchNearRootIds.size).toBe(0);
        expect(h.manager.captureIdlePrefetchDiagnostics().cancellations).toBe(1);
        h.manager.dispose();
    });

    it('orders the far sweep by projected pixel distance with direction as the tie-breaker', () => {
        const h = createHarness(12, 20, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        h.scrollContainer.scrollTop = 480;
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;
        const changes = new Subject<any>();
        const offsets = Array.from({ length: h.ids.length }, (_, index) => index * 50);
        offsets[6] = 0;
        offsets[7] = 350;
        offsets[8] = 400;
        offsets[12] = 600;
        offsets[13] = 650;
        offsets[14] = 700;
        offsets[15] = 750;
        const projection: VerticalLayoutProjection = {
            revision: 0,
            length: h.ids.length,
            totalHeight: 1000,
            change$: changes,
            offsetAt: index => offsets[index],
            contentOffsetAt: index => offsets[index],
            extentAt: index => index === 6 ? 100 : 50,
            rangeHeight: (start, end) => (end - start + 1) * 50,
            indexAtOffset: offset => offset < 600 ? 8 : 12,
        };
        manager.layoutProjection = projection;
        manager.idlePrefetch.idlePrefetchDirection = 1;
        const deadline = {
            didTimeout: false,
            timeRemaining: () => 4,
        } as IdleDeadline;
        const order: number[] = [];

        for (let count = 0; count < 4; count++) {
            const index = manager.idlePrefetch.resolveNextIdlePrefetchSweepIndex(deadline);
            expect(index).not.toBeNull();
            expect(index).not.toBeUndefined();
            order.push(index);
            manager.idlePrefetch.idlePrefetchAttemptedRootIds.add(h.ids[index]);
        }

        expect(order).toEqual([13, 7, 14, 15]);
        changes.complete();
        h.manager.dispose();
    });

    it('yields a far-candidate scan when the idle deadline is exhausted', () => {
        const h = createHarness(12, 50, { idlePrefetch: true });
        const idle = configureIdlePrefetchHarness(h);
        h.ids.forEach(id => idle.deltas.set(id, [{ insert: { mention: id } }]));
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;
        let budgetChecks = 0;

        const result = manager.idlePrefetch.resolveNextIdlePrefetchSweepIndex({
            didTimeout: false,
            timeRemaining: () => ++budgetChecks <= 2 ? 1 : 0,
        } as IdleDeadline);

        expect(result).toBeNull();
        expect(budgetChecks).toBe(3);
        expect(manager.idlePrefetch.idlePrefetchSweepCursor.forwardIndex).toBeLessThan(h.ids.length);
        h.manager.dispose();
    });

    it('starts at most one root per idle slice', () => {
        const h = createHarness(12, 20, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;
        const scheduleContinuation = vi.spyOn(manager.idlePrefetch.idlePrefetchScheduler, 'scheduleContinuation').mockReturnValue(undefined);
        manager.idlePrefetch.idlePrefetchEpisodeActive = true;
        h.vm.mountRootChild.mockClear();

        manager.idlePrefetch.runIdlePrefetchSlice({
            didTimeout: false,
            timeRemaining: () => 4,
        } as IdleDeadline);

        expect(h.vm.mountRootChild).toHaveBeenCalledTimes(1);
        expect(h.mounted.size).toBe(1);
        expect(scheduleContinuation).toHaveBeenCalledTimes(1);
        expect(h.manager.captureIdlePrefetchDiagnostics().nearMounts).toBe(1);
        h.manager.dispose();
    });

    it('captures the ordered near-prefetch lifecycle with bounded key fields', () => {
        const h = createHarness(12, 20, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;
        vi.spyOn(manager.idlePrefetch.idlePrefetchScheduler, 'schedule').mockReturnValue(undefined);
        vi.spyOn(manager.idlePrefetch.idlePrefetchScheduler, 'scheduleContinuation').mockReturnValue(undefined);

        manager.idlePrefetch.armIdlePrefetch();
        manager.idlePrefetch.runIdlePrefetchSlice({
            didTimeout: false,
            timeRemaining: () => 4,
        } as IdleDeadline);
        const [rootId] = manager.idlePrefetch.idlePrefetchNearRootIds as Set<string>;
        expect(rootId).toBeDefined();
        expect(reportRootIdlePrefetchMeasurements(h.manager, [rootId])).toBe(true);
        const index = manager.indexById.get(rootId) as number;
        manager.idlePrefetch.handoffIdlePrefetchToViewport([index, index]);

        const trace = captureIdlePrefetchTrace(h);
        expect(trace.map(event => event.kind)).toEqual([
            'episode-start',
            'slice-start',
            'near-window-calculated',
            'candidate-selected',
            'prefetch-mount-start',
            'component-created',
            'mount-complete',
            'measurement-accepted',
            'viewport-handoff',
        ]);
        expect(trace.map(event => event.sequence)).toEqual(trace.map((_, traceIndex) => traceIndex + 1));
        expect(trace.every((event, traceIndex) => traceIndex === 0 || event.timestamp >= trace[traceIndex - 1].timestamp)).toBe(true);
        expect(trace.find(event => event.kind === 'near-window-calculated'))
            .toEqual(expect.objectContaining({
            phase: 'calculation',
            lane: 'near',
            count: 2,
            projectedHeight: 96,
            viewportHeight: 96,
            epoch: 0,
        }));
        expect(trace.find(event => event.kind === 'candidate-selected'))
            .toEqual(expect.objectContaining({
            lane: 'near',
            rootId,
            flavour: 'paragraph',
            estimatedHeight: 48,
        }));
        expect(trace.find(event => event.kind === 'mount-complete'))
            .toEqual(expect.objectContaining({
            lane: 'near',
            rootId,
            flavour: 'paragraph',
            durationMs: expect.any(Number),
        }));
        expect(trace.find(event => event.kind === 'measurement-accepted'))
            .toEqual(expect.objectContaining({
            lane: 'near',
            rootId,
            measuredHeight: 48,
            epoch: 0,
        }));
        expect(trace.at(-1)).toEqual(expect.objectContaining({
            kind: 'viewport-handoff',
            lane: 'near',
            rootId,
        }));
        h.manager.dispose();
    });

    it('keeps only the newest 256 idle-prefetch trace events', () => {
        const h = createHarness(12, 20, { idlePrefetch: true });
        const manager = h.manager as any;

        for (let index = 0; index < 300; index++) {
            manager.idlePrefetch.recordIdlePrefetchTrace({
                phase: 'slice',
                kind: 'slice-start',
                reason: `synthetic-${index}`,
            });
        }

        const trace = captureIdlePrefetchTrace(h);
        expect(trace.length).toBe(256);
        expect(trace[0]).toEqual(expect.objectContaining({
            sequence: 45,
            reason: 'synthetic-44',
        }));
        expect(trace.at(-1)).toEqual(expect.objectContaining({
            sequence: 300,
            reason: 'synthetic-299',
        }));
        expect(trace.every((event, index) => index === 0 || event.sequence === trace[index - 1].sequence + 1)).toBe(true);
        h.manager.dispose();
    });

    it('continues after a recoverable slice exception', () => {
        const h = createHarness(12, 20, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;
        manager.idlePrefetch.idlePrefetchEpisodeActive = true;
        vi.spyOn(manager.idlePrefetch, 'mountNextIdlePrefetchNearRoot').mockImplementation(() => {
            throw new Error('candidate failure');
        });
        const continuation = vi.spyOn(manager.idlePrefetch.idlePrefetchScheduler, 'scheduleContinuation').mockReturnValue(undefined);

        manager.idlePrefetch.runIdlePrefetchSlice({
            didTimeout: false,
            timeRemaining: () => 4,
        } as IdleDeadline);

        expect(h.manager.captureIdlePrefetchDiagnostics().failures).toBe(1);
        expect(continuation).toHaveBeenCalledTimes(1);
        h.manager.dispose();
    });

    it('recovers pointer gating after window blur and focus', () => {
        const h = createHarness(12, 20, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;
        manager.idlePrefetch.idlePrefetchEpisodeActive = false;
        const schedule = vi.spyOn(manager.idlePrefetch.idlePrefetchScheduler, 'schedule').mockReturnValue(undefined);

        h.doc.root.hostElement.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        expect(manager.idlePrefetch.idlePrefetchPointerActive).toBe(true);
        manager.idlePrefetch.onIdlePrefetchWindowBlur();
        expect(manager.idlePrefetch.idlePrefetchPointerActive).toBe(false);
        manager.idlePrefetch.onIdlePrefetchWindowFocus();

        expect(manager.idlePrefetch.idlePrefetchEpisodeActive).toBe(true);
        expect(schedule).toHaveBeenCalledTimes(1);
        h.manager.dispose();
    });

    it('ignores pointer gestures that start outside the editor root', () => {
        const h = createHarness(12, 20, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;
        manager.idlePrefetch.idlePrefetchEpisodeActive = false;
        const schedule = vi.spyOn(manager.idlePrefetch.idlePrefetchScheduler, 'schedule').mockReturnValue(undefined);
        const externalInScroller = document.createElement('button');
        h.scrollContainer.append(externalInScroller);
        const externalInWindow = document.createElement('button');
        document.body.append(externalInWindow);

        for (const external of [externalInScroller, externalInWindow]) {
            external.dispatchEvent(new Event('pointerdown', { bubbles: true }));
            window.dispatchEvent(new Event('pointerup'));
        }

        expect(manager.idlePrefetch.idlePrefetchPointerActive).toBe(false);
        expect(manager.idlePrefetch.idlePrefetchEpisodeActive).toBe(false);
        expect(schedule).not.toHaveBeenCalled();
        externalInWindow.remove();
        h.manager.dispose();
    });

    it('resumes after an editor-owned pointer gesture ends on window', () => {
        const h = createHarness(12, 20, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;
        manager.idlePrefetch.idlePrefetchEpisodeActive = false;
        const schedule = vi.spyOn(manager.idlePrefetch.idlePrefetchScheduler, 'schedule').mockReturnValue(undefined);

        h.doc.root.hostElement.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        expect(manager.idlePrefetch.idlePrefetchPointerActive).toBe(true);
        window.dispatchEvent(new Event('pointerup'));

        expect(manager.idlePrefetch.idlePrefetchPointerActive).toBe(false);
        expect(manager.idlePrefetch.idlePrefetchEpisodeActive).toBe(true);
        expect(schedule).toHaveBeenCalledTimes(1);
        h.manager.dispose();
    });

    it('does not restart idle prefetch for unchanged external selection emissions', () => {
        const h = createHarness(12, 20, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;
        manager.idlePrefetch.idlePrefetchEpisodeActive = false;
        const schedule = vi.spyOn(manager.idlePrefetch.idlePrefetchScheduler, 'schedule').mockReturnValue(undefined);

        h.selection$.next(null);
        expect(manager.idlePrefetch.idlePrefetchEpisodeActive).toBe(false);
        expect(schedule).not.toHaveBeenCalled();

        const selectionAt = (offset: number) => ({
            toJSON: () => ({
                anchor: { blockId: 'b0', type: 'text', offset },
                head: { blockId: 'b0', type: 'text', offset },
                commonParent: 'b0',
            }),
        });
        h.selection$.next(selectionAt(0));
        manager.idlePrefetch.idlePrefetchEpisodeActive = false;
        schedule.mockClear();

        h.selection$.next(selectionAt(0));
        expect(manager.idlePrefetch.idlePrefetchEpisodeActive).toBe(false);
        expect(schedule).not.toHaveBeenCalled();

        h.selection$.next(selectionAt(1));
        expect(manager.idlePrefetch.idlePrefetchEpisodeActive).toBe(true);
        expect(schedule).toHaveBeenCalledTimes(1);
        h.manager.dispose();
    });

    it('invalidates the measured-root epoch without discarding cached geometry', () => {
        const h = createHarness(12, 20, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;
        const rootId = h.ids[15];

        expect(manager.idlePrefetch.reportIdlePrefetchMeasurements([rootId])).toBe(false);
        const previousEpoch = manager.idlePrefetch.idlePrefetchMeasurementEpoch;
        expect(manager.idlePrefetch.idlePrefetchMeasuredEpochByRoot.get(rootId)).toBe(previousEpoch);

        manager.idlePrefetch.idlePrefetchAttemptedRootIds.add(rootId);
        manager.idlePrefetch.idlePrefetchEpisodeActive = true;
        manager.idlePrefetch.invalidateIdlePrefetch('theme', true);

        expect(manager.idlePrefetch.idlePrefetchMeasurementEpoch).toBe(previousEpoch + 1);
        expect(manager.idlePrefetch.idlePrefetchMeasuredEpochByRoot.get(rootId)).toBe(previousEpoch);
        expect(manager.idlePrefetch.idlePrefetchAttemptedRootIds.has(rootId)).toBe(false);
        expect(captureIdlePrefetchTrace(h).map(event => event.kind)).toEqual([
            'episode-start',
            'cancelled',
            'invalidated',
        ]);
        expect(captureIdlePrefetchTrace(h).at(-1)).toEqual(expect.objectContaining({
            kind: 'invalidated',
            reason: 'theme',
            epoch: previousEpoch + 1,
        }));
        h.manager.dispose();
    });

    it('resumes mounted-root revalidation after a same-root selection update', () => {
        const h = createHarness(12, 20, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        const manager = h.manager as any;
        const callbacks = new Map<number, FrameRequestCallback>();
        let nextFrameId = 0;
        vi.spyOn(manager, 'requestFrame').mockImplementation(((callback: FrameRequestCallback) => {
            const frameId = ++nextFrameId;
            callbacks.set(frameId, callback);
            return frameId;
        }) as any);
        vi.spyOn(manager, 'cancelFrame').mockImplementation(((frameId: number) => {
            callbacks.delete(frameId);
        }) as any);
        const flushFrame = () => {
            const pending = [...callbacks.values()];
            callbacks.clear();
            pending.forEach(callback => callback(performance.now()));
        };

        h.manager.init(h.scrollContainer);
        flushFrame();
        const rootId = h.ids[0];
        expect(h.vm.isMounted(rootId)).toBe(true);

        manager.idlePrefetch.idlePrefetchInvalidatedRootIds.add(rootId);
        manager.idlePrefetch.scheduleIdlePrefetchRevalidation([rootId]);
        expect(callbacks.size).toBe(1);

        // BehaviorSubject emits even though the serialized selection/pin owner is
        // still null. The selection pause cancels the queued measurement, then the
        // explicit recovery schedule must recreate it through reconciliation.
        h.selection$.next(null);
        expect(callbacks.size).toBe(1);
        flushFrame();
        expect(callbacks.size).toBe(1);
        flushFrame();

        expect(manager.idlePrefetch.idlePrefetchInvalidatedRootIds.has(rootId)).toBe(false);
        expect(callbacks.size).toBe(0);
        h.manager.dispose();
    });

    it('hands a warmed near root to the viewport and publishes ownership', () => {
        const h = createHarness(12, 20, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;
        const rootId = h.ids[10];
        manager.idlePrefetch.replaceIdlePrefetchNearPin([rootId]);
        h.mountRootChild(rootId);
        const handoffs: (readonly string[])[] = [];
        const unsubscribe = subscribeRootIdlePrefetchHandoffs(h.manager, rootIds => handoffs.push(rootIds));

        manager.idlePrefetch.handoffIdlePrefetchToViewport([10, 10]);

        expect(manager.idlePrefetch.idlePrefetchNearRootIds.has(rootId)).toBe(false);
        expect(manager.pins.snapshot().has(10)).toBe(false);
        expect(h.manager.captureIdlePrefetchDiagnostics().hits).toBe(1);
        expect(handoffs.at(-1)).toEqual([rootId]);
        unsubscribe();
        h.manager.dispose();
    });

    it('evicts a measured sweep root without adding it to the retained LRU', () => {
        const h = createHarness(12, 20, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        vi.spyOn((h.manager as any) as any, 'requestFrame').mockReturnValue(1);
        vi.spyOn((h.manager as any) as any, 'cancelFrame').mockReturnValue(undefined);
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;

        expect(manager.idlePrefetch.startNextIdlePrefetchSweep()).toBe('started');
        const task = manager.idlePrefetch.idlePrefetchActiveSweep;
        expect(task).not.toBeNull();
        expect(reportRootIdlePrefetchMeasurements(h.manager, [task.blockId])).toBe(true);

        expect(h.vm.retainRootChild).toHaveBeenCalledWith(task.blockId);
        expect(h.vm.destroyRetainedRootChild).toHaveBeenCalledWith(task.blockId);
        expect(manager.retainedRootIds.has(task.blockId)).toBe(false);
        expect(h.refs.has(task.blockId)).toBe(false);
        const trace = captureIdlePrefetchTrace(h).filter(event => event.rootId === task.blockId);
        expect(trace.map(event => event.kind)).toEqual([
            'candidate-selected',
            'prefetch-mount-start',
            'component-created',
            'mount-complete',
            'measurement-accepted',
            'lease-released',
            'component-destroyed',
        ]);
        expect(trace.find(event => event.kind === 'candidate-selected'))
            .toEqual(expect.objectContaining({
            lane: 'sweep',
            flavour: 'paragraph',
            estimatedHeight: 48,
            epoch: 0,
        }));
        expect(trace.find(event => event.kind === 'lease-released'))
            .toEqual(expect.objectContaining({
            lane: 'sweep',
            rootId: task.blockId,
        }));
        expect(trace.at(-1)).toEqual(expect.objectContaining({
            kind: 'component-destroyed',
            lane: 'sweep',
            rootId: task.blockId,
        }));
        h.manager.dispose();
    });

    it('keeps a measured sweep root while another targeted lease still owns it', () => {
        const h = createHarness(12, 20, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        vi.spyOn((h.manager as any) as any, 'requestFrame').mockReturnValue(1);
        vi.spyOn((h.manager as any) as any, 'cancelFrame').mockReturnValue(undefined);
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;

        expect(manager.idlePrefetch.startNextIdlePrefetchSweep()).toBe('started');
        const task = manager.idlePrefetch.idlePrefetchActiveSweep;
        const releaseOwner = h.manager.acquireBlockViewLease([task.blockId]);

        expect(reportRootIdlePrefetchMeasurements(h.manager, [task.blockId])).toBe(true);
        expect(h.refs.has(task.blockId)).toBe(true);
        expect(h.vm.destroyRetainedRootChild).not.toHaveBeenCalledWith(task.blockId);
        expect(captureIdlePrefetchTrace(h)).toContainEqual(expect.objectContaining({
            kind: 'release-deferred',
            lane: 'sweep',
            rootId: task.blockId,
            reason: 'owned-pin',
        }));

        releaseOwner();
        manager.reconcileFrame();
        expect(h.vm.destroyRetainedRootChild).toHaveBeenCalledWith(task.blockId);
        expect(h.refs.has(task.blockId)).toBe(false);
        h.manager.dispose();
    });

    it('acknowledges a near measurement without requiring an active sweep', () => {
        const h = createHarness(12, 20, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;
        manager.idlePrefetch.idlePrefetchEpisodeActive = true;

        expect(manager.idlePrefetch.mountNextIdlePrefetchNearRoot()).toBe(true);
        const [nearId] = manager.idlePrefetch.idlePrefetchNearRootIds as Set<string>;
        expect(nearId).toBeDefined();
        expect(reportRootIdlePrefetchMeasurements(h.manager, [nearId])).toBe(true);
        expect(manager.idlePrefetch.idlePrefetchPendingMeasurementRootIds.has(nearId)).toBe(false);
        h.manager.dispose();
    });

    it('rejects a measurement report from an expired idle-prefetch ticket', () => {
        const h = createHarness(12, 20, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        vi.spyOn((h.manager as any) as any, 'requestFrame').mockReturnValue(1);
        vi.spyOn((h.manager as any) as any, 'cancelFrame').mockReturnValue(undefined);
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;

        expect(manager.idlePrefetch.startNextIdlePrefetchSweep()).toBe('started');
        const task = manager.idlePrefetch.idlePrefetchActiveSweep;
        manager.idlePrefetch.idlePrefetchTicket++;

        expect(reportRootIdlePrefetchMeasurements(h.manager, [task.blockId])).toBe(false);
        expect(manager.idlePrefetch.idlePrefetchActiveSweep).toBe(task);
        expect(captureIdlePrefetchTrace(h).at(-1)).toEqual(expect.objectContaining({
            kind: 'measurement-stale',
            lane: 'sweep',
            rootId: task.blockId,
            flavour: 'paragraph',
            reason: 'expired-ticket',
            epoch: 0,
        }));
        h.manager.dispose();
    });

    it('trips only the idle-prefetch circuit after three consecutive failures', () => {
        const h = createHarness(12, 20, { idlePrefetch: true });
        configureIdlePrefetchHarness(h);
        h.manager.init(h.scrollContainer);
        const manager = h.manager as any;

        manager.idlePrefetch.handleIdlePrefetchFailure('measurement-timeout');
        manager.idlePrefetch.handleIdlePrefetchFailure('mount', new Error('mount failed'), 'paragraph');
        manager.idlePrefetch.handleIdlePrefetchFailure('measurement-timeout');

        const diagnostics = h.manager.captureIdlePrefetchDiagnostics();
        expect(diagnostics.disabled).toBe(true);
        expect(diagnostics.failures).toBe(3);
        expect(diagnostics.failureReasons['measurement-timeout']).toBe(2);
        expect(diagnostics.failureReasons['mount']).toBe(1);
        expect(manager.fullMountFallback).toBe(false);
        expect(manager.reconcileFailureCount).toBe(0);
        expect(h.doc.messageService.warn).not.toHaveBeenCalled();
        expect(h.doc.logger.warn).toHaveBeenCalledWith('virtualizationIdlePrefetchDisabled: ', { failures: 3 });
        const trace = captureIdlePrefetchTrace(h);
        expect(trace.map(event => event.kind)).toEqual([
            'episode-start',
            'failure',
            'failure',
            'failure',
            'disabled',
            'cancelled',
        ]);
        expect(trace.filter(event => event.kind === 'failure').map(event => ({
            reason: event.reason,
            count: event.count,
        }))).toEqual([
            { reason: 'measurement-timeout', count: 1 },
            { reason: 'mount', count: 2 },
            { reason: 'measurement-timeout', count: 3 },
        ]);
        expect(trace.find(event => event.kind === 'disabled'))
            .toEqual(expect.objectContaining({
            kind: 'disabled',
            reason: 'circuit-breaker',
            count: 3,
            epoch: 0,
        }));
        h.manager.dispose();
    });

    it('refreshes offscreen object estimates when root content width changes', () => {
        const h = createHarness(12, 3);
        const width$ = new BehaviorSubject(800);
        let resolvedHeight = 200;
        (h.doc.model as any).getChildrenIds = (blockId: string) => blockId === 'root' ? [...h.ids] : [];
        (h.doc.model as any).getFlavour = () => 'image';
        (h.doc.model as any).getProps = () => ({ wr: 50, ar: 2 });
        (h.doc as any).schemas = {
            get: () => ({
                metadata: {
                    objectSizing: { defaultWr: 100, defaultAr: 4 / 3 },
                },
            }),
        };
        (h.doc as any).objectSizing = {
            widthChange$: width$,
            resolve: () => ({
                width: resolvedHeight * 2,
                height: resolvedHeight,
                wr: 50,
                ar: 2,
                source: 'ratio',
                exact: true,
            }),
        };

        h.manager.init(h.scrollContainer);
        expect((h.manager as any).heights.get(0)).toBe(200);

        resolvedHeight = 250;
        width$.next(1000);
        expect((h.manager as any).heights.get(0)).toBe(250);

        h.manager.dispose();
    });

    it('refreshes table estimates for row structure without rescanning on cell text', () => {
        const h = createHarness(12, 1, {
            estimatedHeights: { table: 240 },
        });
        const contentChange$ = new Subject<any>();
        const tableId = h.ids[0];
        const rowIds = Array.from({ length: 5 }, (_, index) => `row-${index}`);
        const rowHeights = new Map(rowIds.map(id => [id, 60]));
        let tableChildrenReads = 0;
        (h.doc.model as any).contentChange$ = contentChange$;
        (h.doc.model as any).getChildrenIds = (blockId: string) => {
            if (blockId === 'root')
                return [...h.ids];
            if (blockId === tableId) {
                tableChildrenReads++;
                return [...rowIds];
            }
            return [];
        };
        (h.doc.model as any).getFlavour = (blockId: string) => {
            if (blockId === tableId)
                return 'table';
            if (rowHeights.has(blockId))
                return 'table-row';
            return 'paragraph';
        };
        (h.doc.model as any).getNodeType = (blockId: string) => blockId === tableId || rowHeights.has(blockId)
            ? BlockNodeType.block
            : BlockNodeType.editable;
        (h.doc.model as any).getProps = (blockId: string) => rowHeights.has(blockId) ? { height: rowHeights.get(blockId) } : {};
        (h.doc.model as any).getParentId = (blockId: string) => rowHeights.has(blockId) ? tableId : null;
        (h.doc.model as any).getPath = (blockId: string) => {
            if (h.ids.includes(blockId))
                return ['root', blockId];
            if (rowHeights.has(blockId))
                return ['root', tableId, blockId];
            return ['root', tableId, 'row-0', 'cell-0', blockId];
        };

        h.manager.init(h.scrollContainer);
        expect((h.manager as any).heights.get(0)).toBe(300);
        tableChildrenReads = 0;

        contentChange$.next({
            blockIds: ['paragraph'],
            kinds: ['text'],
            origin: null,
            local: true,
            isUndoRedo: false,
        });
        expect(tableChildrenReads).toBe(0);
        expect((h.manager as any).heights.get(0)).toBe(300);

        rowHeights.set('row-0', 100);
        contentChange$.next({
            blockIds: ['row-0'],
            kinds: ['props'],
            origin: null,
            local: true,
            isUndoRedo: false,
        });
        expect(tableChildrenReads).toBe(1);
        expect((h.manager as any).heights.get(0)).toBe(300);

        rowIds.push('row-5');
        rowHeights.set('row-5', 60);
        h.advanceStructureRevision();
        (h.structureChange$ as Subject<any>).next({
            revision: 1,
            reachableAddedIds: ['row-5'],
            reachableRemovedIds: [],
            affectedParentIds: [tableId],
            affectedRootIds: [tableId],
        });
        expect((h.manager as any).heights.get(0)).toBe(360);

        rowIds.push('row-6');
        rowHeights.set('row-6', 60);
        h.ids.push('new-root');
        h.advanceStructureRevision();
        (h.structureChange$ as Subject<any>).next({
            revision: 2,
            reachableAddedIds: ['row-6', 'new-root'],
            reachableRemovedIds: [],
            affectedParentIds: [tableId, 'root'],
            affectedRootIds: [tableId, 'new-root'],
        });
        expect((h.manager as any).heights.get(0)).toBe(420);

        h.manager.dispose();
        contentChange$.complete();
    });

    it('mounts a cold zero-height placement layout from absolute child geometry', async () => {
        const h = createHarness(12, 20);
        const contentChange$ = new Subject<any>();
        const rootIds = [
            ...Array.from({ length: 20 }, (_, index) => `p${index}`),
            'layout',
        ];
        h.replaceRootIds(rootIds);
        let imageY = 40;
        (h.doc.model as any).contentChange$ = contentChange$;
        (h.doc.model as any).getChildrenIds = (blockId: string) => {
            if (blockId === 'root')
                return [...h.ids];
            if (blockId === 'layout')
                return ['image'];
            return [];
        };
        (h.doc.model as any).getFlavour = (blockId: string) => {
            if (blockId === 'layout')
                return 'placement-layout';
            if (blockId === 'image')
                return 'image';
            return 'paragraph';
        };
        (h.doc.model as any).getProps = (blockId: string) => blockId === 'image'
            ? {
                position: storeBlockPosition({ x: 10, y: imageY }),
                wr: 50,
                ar: 2,
            }
            : {};
        (h.doc.model as any).getPath = (blockId: string) => blockId === 'image'
            ? ['root', 'layout', 'image']
            : ['root', blockId];
        (h.doc as any).objectSizing = {
            rootContentWidth: 800,
            resolve: (flavour: string) => flavour === 'image'
                ? {
                    width: 400,
                    height: 200,
                    wr: 50,
                    ar: 2,
                    source: 'ratio',
                    exact: true,
                }
                : null,
        };

        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        expect(h.mounted.has('layout')).toBe(true);

        imageY = 800;
        contentChange$.next({
            blockIds: ['image'],
            kinds: ['props'],
            origin: null,
            local: true,
            isUndoRedo: false,
        });
        await nextAnimationFrame();
        expect(h.mounted.has('layout')).toBe(false);

        imageY = 20;
        contentChange$.next({
            blockIds: ['image'],
            kinds: ['props'],
            origin: null,
            local: true,
            isUndoRedo: false,
        });
        await nextAnimationFrame();
        expect(h.mounted.has('layout')).toBe(true);

        h.manager.dispose();
        contentChange$.complete();
    });

    it('mounts an initially offscreen placement layout when scrolling into its y range', async () => {
        const h = createHarness(12, 20);
        h.replaceRootIds([
            ...Array.from({ length: 20 }, (_, index) => `p${index}`),
            'layout',
        ]);
        (h.doc.model as any).getChildrenIds = (blockId: string) => {
            if (blockId === 'root')
                return [...h.ids];
            if (blockId === 'layout')
                return ['shape'];
            return [];
        };
        (h.doc.model as any).getFlavour = (blockId: string) => {
            if (blockId === 'layout')
                return 'placement-layout';
            if (blockId === 'shape')
                return 'shape';
            return 'paragraph';
        };
        (h.doc.model as any).getProps = (blockId: string) => blockId === 'shape'
            ? {
                position: "10 600",
                width: 180,
                height: 100,
            }
            : {};
        (h.doc.model as any).getPath = (blockId: string) => blockId === 'shape'
            ? ['root', 'layout', 'shape']
            : ['root', blockId];

        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        expect(h.mounted.has('layout')).toBe(false);

        h.scrollContainer.scrollTop = 450;
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrame();

        expect(h.mounted.has('layout')).toBe(true);
        h.manager.dispose();
    });

    it('coalesces initial work and mounts only the estimated viewport window', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness();
        h.manager.init(h.scrollContainer);

        raf(() => {
            expect([...h.mounted]).toEqual(h.ids.slice(0, 7));
            expect(h.vm.mountRootChild).toHaveBeenCalledTimes(7);
            h.manager.dispose();
done();
        });
    }); });

    it('derives the mounted viewport from the active layout projection', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness();
        const projectedHeights = new HeightMap();
        projectedHeights.bulkInit(Array.from({ length: h.ids.length }, () => 200));
        const projection = new ContinuousLayoutProjection(projectedHeights);
        (h.manager as any).layoutProjection = projection;

        h.manager.init(h.scrollContainer);

        raf(() => {
            expect([...h.mounted]).toEqual(h.ids.slice(0, 2));
            h.manager.dispose();
            projection.dispose();
done();
        });
    }); });

    it('atomically registers one custom projection and restores continuous layout on release', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 200));
        const projection = customProjection(h.ids, heights);
        const beforeDeactivate = vi.fn().mockName('beforeDeactivate');
        const release = registerRootLayoutProjection(h.manager, projection, { beforeDeactivate });

        await nextAnimationFrame();
        expect([...h.mounted]).toEqual(h.ids.slice(0, 2));

        release();
        release();
        await nextAnimationFrame();

        expect(beforeDeactivate).toHaveBeenCalledTimes(1);
        expect([...h.mounted]).toEqual(h.ids.slice(0, 7));
        h.manager.dispose();
        projection.dispose();
    });

    it('synchronizes the lazy model index when pagination registers before virtualization init', async () => {
        const h = createHarness();
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 200));
        const projection = customProjection(h.ids, heights);

        const release = registerRootLayoutProjection(h.manager, projection);
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        expect([...h.mounted]).toEqual(h.ids.slice(0, 2));
        release();
        h.manager.dispose();
        projection.dispose();
    });

    it('rolls back when beforeActivate synchronously makes the projection stale', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        const projection = customProjection(h.ids, heights);
        const beforeDeactivate = vi.fn().mockName('beforeDeactivate');

        expect(() => registerRootLayoutProjection(h.manager, projection, {
            beforeActivate: () => {
                expect(h.scrollContainer.style.getPropertyValue('overflow-anchor')).toBe('');
                h.replaceRootIds([...h.ids, 'hook-inserted']);
            },
            beforeDeactivate,
        })).toThrowError(/length mismatch/);

        expect(beforeDeactivate).toHaveBeenCalledTimes(1);
        expect((h.manager as any).layoutProjection)
            .toBe((h.manager as any).continuousLayoutProjection);
        expect((h.manager as any).customLayoutProjection).toBeNull();
        expect((h.manager as any).continuousHeights.continuousEstimateJournalSuspended).toBe(false);
        expect(h.scrollContainer.style.getPropertyValue('overflow-anchor')).toBe('none');
        h.manager.dispose();
        projection.dispose();
    });

    it('validates pre-init root drift on the first initialized custom frame', async () => {
        const h = createHarness();
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        const projection = customProjection(h.ids, heights);
        const onInvalid = vi.fn().mockName('onInvalid');
        const release = registerRootLayoutProjection(h.manager, projection, { onInvalid });

        h.replaceRootIds([...h.ids, 'late-inserted']);
        h.manager.init(h.scrollContainer);
        await nextAnimationFrames(3);

        expect(onInvalid).toHaveBeenCalledTimes(1);
        expect((h.manager as any).layoutProjection)
            .toBe((h.manager as any).continuousLayoutProjection);
        expect((h.manager as any).continuousHeights.continuousEstimateJournalSuspended).toBe(false);
        release();
        h.manager.dispose();
        projection.dispose();
    });

    it('captures the old coordinate anchor before activation side effects', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 100));
        const projection = customProjection(h.ids, heights);
        const order: string[] = [];
        vi.spyOn(h.manager as any, 'captureCurrentStructureAnchor').mockImplementation(() => {
            order.push('capture');
            return null;
        });

        const release = registerRootLayoutProjection(h.manager, projection, {
            beforeActivate: () => order.push('activate'),
        });

        expect(order).toEqual(['capture', 'activate']);
        release();
        h.manager.dispose();
        projection.dispose();
    });

    for (const original of ['', 'auto', 'none']) {
        it(`restores native anchoring ${original || '(unset)'} through projection handoff and disposal`, () => {
            const h = createHarness();
            h.scrollContainer.style.setProperty('overflow-anchor', original, original ? 'important' : '');
            h.manager.init(h.scrollContainer);
            expect(h.scrollContainer.style.getPropertyValue('overflow-anchor')).toBe('none');
            const heights = new HeightMap();
            heights.bulkInit(h.ids.map(() => 100));
            const projection = customProjection(h.ids, heights);
            const release = registerRootLayoutProjection(h.manager, projection, {
                beforeActivate: () => {
                    expect(h.scrollContainer.style.getPropertyValue('overflow-anchor')).toBe(original);
                    expect(h.scrollContainer.style.getPropertyPriority('overflow-anchor')).toBe(original ? 'important' : '');
                },
            });
            expect(h.scrollContainer.style.getPropertyValue('overflow-anchor')).toBe(original);
            release();
            expect(h.scrollContainer.style.getPropertyValue('overflow-anchor')).toBe('none');
            h.manager.dispose();
            expect(h.scrollContainer.style.getPropertyValue('overflow-anchor')).toBe(original);
            expect(h.scrollContainer.style.getPropertyPriority('overflow-anchor')).toBe(original ? 'important' : '');
            projection.dispose();
        });
    }

    it('preserves a host anchoring override made while virtualization is active', () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        h.scrollContainer.style.setProperty('overflow-anchor', 'auto', 'important');
        h.manager.dispose();
        expect(h.scrollContainer.style.getPropertyValue('overflow-anchor')).toBe('auto');
        expect(h.scrollContainer.style.getPropertyPriority('overflow-anchor')).toBe('important');
    });

    it('cleans custom projection view state when the manager disposes first', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 100));
        const projection = customProjection(h.ids, heights);
        const beforeDeactivate = vi.fn().mockName('beforeDeactivate');
        const release = registerRootLayoutProjection(h.manager, projection, { beforeDeactivate });

        h.manager.dispose();
        release();

        expect(beforeDeactivate).toHaveBeenCalledTimes(1);
        projection.dispose();
    });

    it('rejects mismatched and concurrent custom projections', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        const invalidHeights = new HeightMap();
        invalidHeights.bulkInit(h.ids.map(() => 48));
        const invalid = customProjection([...h.ids].reverse(), invalidHeights);
        expect(() => registerRootLayoutProjection(h.manager, invalid))
            .toThrowError(/block order/);

        const firstHeights = new HeightMap();
        firstHeights.bulkInit(h.ids.map(() => 48));
        const first = customProjection(h.ids, firstHeights);
        const release = registerRootLayoutProjection(h.manager, first);
        const second = customProjection(h.ids, firstHeights);
        expect(() => registerRootLayoutProjection(h.manager, second))
            .toThrowError(/already registered/);

        release();
        h.manager.dispose();
        first.dispose();
        second.dispose();
        invalid.dispose();
    });

    it('reconciles projection changes and falls back before an invalid order can mount', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 200));
        let projectedIds = [...h.ids];
        const projection = customProjection(() => projectedIds, heights);
        const beforeDeactivate = vi.fn().mockName('beforeDeactivate');
        const onInvalid = vi.fn().mockName('onInvalid');
        registerRootLayoutProjection(h.manager, projection, { beforeDeactivate, onInvalid });
        await nextAnimationFrame();
        expect([...h.mounted]).toEqual(h.ids.slice(0, 2));

        projectedIds = [...h.ids].reverse();
        projection.notifyChange();
        await nextAnimationFrames(3);

        expect(beforeDeactivate).toHaveBeenCalledTimes(1);
        expect(onInvalid).toHaveBeenCalledTimes(1);
        expect(h.doc.logger.warn).toHaveBeenCalledWith('layoutProjectionInvalid: ', expect.any(Error));
        await nextAnimationFrame();
        expect([...h.mounted]).toEqual(h.ids.slice(0, 7));
        h.manager.dispose();
        projection.dispose();
    });

    it('waits one bounded frame for a structure-driven custom projection update', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        let projectedIds = [...h.ids];
        const projection = customProjection(() => projectedIds, heights);
        const onInvalid = vi.fn().mockName('onInvalid');
        const release = registerRootLayoutProjection(h.manager, projection, { onInvalid });
        await nextAnimationFrame();

        h.replaceRootIds([...h.ids, 'inserted']);
        requestAnimationFrame(() => {
            projectedIds = [...h.ids];
            heights.bulkInit(projectedIds.map(() => 120));
            projection.notifyChange();
        });
        await nextAnimationFrames(3);

        expect(onInvalid).not.toHaveBeenCalled();
        expect(h.doc.logger.warn).not.toHaveBeenCalledWith('layoutProjectionInvalid: ', expect.anything());
        expect(h.mounted.size).toBeLessThan(10);

        release();
        h.manager.dispose();
        projection.dispose();
    });

    it('defers structure-driven custom projection validation for the full IME session', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        let projectedIds = [...h.ids];
        let projectionUpdateDeferred = true;
        const projection = customProjection(() => projectedIds, heights);
        const onInvalid = vi.fn().mockName('onInvalid');
        const release = registerRootLayoutProjection(h.manager, projection, {
            isValidationDeferred: () => projectionUpdateDeferred,
            onInvalid,
        });
        await nextAnimationFrame();

        h.doc.event.status.isComposing = true;
        h.compositionSession.isIdle = false;
        h.replaceRootIds([...h.ids, 'ime-paragraph']);
        await nextAnimationFrames(4);

        expect(onInvalid).not.toHaveBeenCalled();
        expect((h.manager as any).customProjectionFailureCount).toBe(0);

        // Replacing a composition host can release the raw browser flag before the
        // model-owned CompositionSession finishes. Projection validation must stay
        // frozen across that remaining commit window as well.
        h.doc.event.status.isComposing = false;
        h.manager.settleCompositionView();
        await nextAnimationFrames(4);

        expect(onInvalid).not.toHaveBeenCalled();
        expect((h.manager as any).customProjectionFailureCount).toBe(0);

        // The browser/model composition flags can both clear before pagination's
        // trailing recompute commits its new projection. The owner hook keeps that
        // post-composition handoff from consuming the corruption fallback budget.
        h.compositionSession.isIdle = true;
        h.manager.settleCompositionView();
        await nextAnimationFrames(4);

        expect(onInvalid).not.toHaveBeenCalled();
        expect((h.manager as any).customProjectionFailureCount).toBe(0);

        projectedIds = [...h.ids];
        heights.bulkInit(projectedIds.map(() => 120));
        projection.notifyChange();
        projectionUpdateDeferred = false;
        h.manager.settleCompositionView();
        await nextAnimationFrames(2);

        expect(onInvalid).not.toHaveBeenCalled();
        expect((h.manager as any).customProjectionValidationPending).toBe(false);
        expect((h.manager as any).customProjectionFailureCount).toBe(0);

        release();
        h.manager.dispose();
        projection.dispose();
    });

    it('mounts a newly inserted selection target without reading stale projection geometry', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        let projectedIds = [...h.ids];
        const projection = customProjection(() => projectedIds, heights);
        const rangeHeight = vi.spyOn(projection, 'rangeHeight');
        const onInvalid = vi.fn().mockName('onInvalid');
        const release = registerRootLayoutProjection(h.manager, projection, { onInvalid });
        await nextAnimationFrame();
        rangeHeight.mockClear();

        h.replaceRootIds([...h.ids, 'inserted']);

        expect(() => h.manager.ensureViewMounted(['inserted'])).not.toThrow();
        expect(h.mounted.has('inserted')).toBe(true);
        expect(rangeHeight).not.toHaveBeenCalled();

        projectedIds = [...h.ids];
        heights.bulkInit(projectedIds.map(() => 120));
        projection.notifyChange();
        await nextAnimationFrames(2);

        expect(onInvalid).not.toHaveBeenCalled();
        expect(h.doc.logger.warn).not.toHaveBeenCalledWith('layoutProjectionInvalid: ', expect.anything());

        release();
        h.manager.dispose();
        projection.dispose();
    });

    it('does not contaminate continuous heights while a custom projection is active', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const continuous = (h.manager as any)
            .continuousLayoutProjection as ContinuousLayoutProjection;
        const revision = continuous.revision;

        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        const projection = customProjection(h.ids, heights);
        const release = registerRootLayoutProjection(h.manager, projection);
        (h.manager as any).applyObservedMeasurements([['b0', 999]]);

        expect(continuous.revision).toBe(revision);
        release();
        h.manager.dispose();
        projection.dispose();
    });

    it('updates equal DOM and model provenance without publishing geometry changes', async () => {
        const h = createHarness(12, 3, {
            estimatedHeights: { 'custom-estimate': 80 },
        });
        const model = configureModelEstimateHarness(h, 80);
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const continuous = (h.manager as any)
            .continuousLayoutProjection as ContinuousLayoutProjection;
        const revision = continuous.revision;
        (h.manager as any).applyObservedMeasurements([['b0', 80]]);

        expect(continuous.revision).toBe(revision);
        expect((h.manager as any).continuousHeights.continuousHeightProvenance.get('b0')).toEqual({
            previousModelDriven: true,
            hasMeasuredHeight: true,
            measurementFresh: true,
        });

        model.estimates.set('b0', undefined);
        model.emitContentChange('b0', ['text']);

        expect((h.manager as any).heights.get(0)).toBe(80);
        expect(continuous.revision).toBe(revision);
        expect((h.manager as any).continuousHeights.continuousHeightProvenance.get('b0')).toEqual({
            previousModelDriven: false,
            hasMeasuredHeight: false,
            measurementFresh: false,
        });
        h.manager.dispose();
        model.contentChange$.complete();
    });

    it('keeps fallback measured text for ordinary props but invalidates heading semantics', async () => {
        const h = createHarness(12, 3, {
            estimatedHeights: { 'custom-estimate': 48 },
        });
        const model = configureModelEstimateHarness(h);
        model.estimates.set('b0', undefined);
        const props = new Map<string, Record<string, unknown>>(h.ids.map(id => [id, {}]));
        (h.doc.model as any).getProps = (blockId: string) => props.get(blockId) ?? {};
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        (h.manager as any).applyObservedMeasurements([['b0', 120]]);
        const viewportTop = vi.spyOn(h.manager as any, 'getViewportTop');
        model.emitContentChange('b0', ['text']);
        expect(viewportTop).not.toHaveBeenCalled();

        props.set('b0', { align: 'center' });
        model.emitContentChange('b0');

        expect((h.manager as any).heights.get(0)).toBe(120);
        expect((h.manager as any).continuousHeights.continuousHeightProvenance.get('b0'))
            .toEqual({
            previousModelDriven: false,
            hasMeasuredHeight: true,
            measurementFresh: false,
        });

        props.set('b0', { align: 'center', heading: 1 });
        model.emitContentChange('b0');

        expect((h.manager as any).heights.get(0)).toBe(48);
        expect((h.manager as any).continuousHeights.continuousHeightProvenance.get('b0'))
            .toEqual({
            previousModelDriven: false,
            hasMeasuredHeight: false,
            measurementFresh: false,
        });
        (h.manager as any).applyObservedMeasurements([['b0', 130]]);
        props.set('b0', { align: 'center', heading: 2 });
        model.emitContentChange('b0');
        expect((h.manager as any).heights.get(0)).toBe(48);
        (h.manager as any).applyObservedMeasurements([['b0', 140]]);
        props.set('b0', { align: 'center' });
        model.emitContentChange('b0');
        expect((h.manager as any).heights.get(0)).toBe(48);
        h.manager.dispose();
        model.contentChange$.complete();
    });

    it('keeps surviving measurements for root reorder but invalidates nested structure', async () => {
        const h = createHarness(12, 3, {
            estimatedHeights: { 'custom-estimate': 48 },
        });
        const model = configureModelEstimateHarness(h);
        model.estimates.set('b0', undefined);
        const originalGetPath = h.doc.model.getPath;
        (h.doc.model as any).getPath = (blockId: string) => blockId === 'nested'
            ? ['root', 'b0', 'nested']
            : originalGetPath(blockId);
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        (h.manager as any).applyObservedMeasurements([['b0', 120]]);

        h.replaceRootIds([...h.ids].reverse(), ['b0'], ['root']);
        const reorderedIndex = (h.manager as any).indexById.get('b0');
        expect((h.manager as any).heights.get(reorderedIndex)).toBe(120);
        expect((h.manager as any).continuousHeights.continuousHeightProvenance.get('b0')
            .hasMeasuredHeight).toBe(true);

        h.structureChange$.next({
            affectedRootIds: ['b0'],
            affectedParentIds: ['nested'],
        });

        expect((h.manager as any).heights.get(reorderedIndex)).toBe(48);
        expect((h.manager as any).continuousHeights.continuousHeightProvenance.get('b0')
            .hasMeasuredHeight).toBe(false);
        h.manager.dispose();
        model.contentChange$.complete();
    });

    it('ignores residual heading props for plain-text-only editable schemas', async () => {
        const h = createHarness(12, 3, {
            estimatedHeights: { 'custom-estimate': 48 },
        });
        const model = configureModelEstimateHarness(h);
        model.estimates.set('b0', undefined);
        const props = new Map<string, Record<string, unknown>>(h.ids.map(id => [id, { heading: 1 }]));
        (h.doc.model as any).getProps = (blockId: string) => props.get(blockId) ?? {};
        (h.doc as any).schemas = {
            get: () => ({
                metadata: {
                    plainTextOnly: true,
                    virtualization: { estimateHeight: model.estimateHeight },
                },
            }),
        };
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        (h.manager as any).applyObservedMeasurements([['b0', 120]]);

        props.set('b0', { heading: 2 });
        model.emitContentChange('b0');

        expect((h.manager as any).heights.get(0)).toBe(120);
        expect((h.manager as any).continuousHeights.continuousHeightProvenance.get('b0')
            .hasMeasuredHeight).toBe(true);
        h.manager.dispose();
        model.contentChange$.complete();
    });

    it('preserves old semantics across root rebuild until same-transaction content arrives', async () => {
        const h = createHarness(12, 3, {
            estimatedHeights: { 'custom-estimate': 48 },
        });
        const model = configureModelEstimateHarness(h);
        model.estimates.set('b0', undefined);
        const props = new Map<string, Record<string, unknown>>(h.ids.map(id => [id, {}]));
        (h.doc.model as any).getProps = (blockId: string) => props.get(blockId) ?? {};
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        (h.manager as any).applyObservedMeasurements([['b0', 120]]);

        props.set('b0', { heading: 1 });
        h.replaceRootIds([...h.ids].reverse(), ['b0'], ['root']);
        model.emitContentChange('b0');

        const reorderedIndex = (h.manager as any).indexById.get('b0');
        expect((h.manager as any).heights.get(reorderedIndex)).toBe(48);
        expect((h.manager as any).continuousHeights.continuousHeightProvenance.get('b0')
            .hasMeasuredHeight).toBe(false);
        h.manager.dispose();
        model.contentChange$.complete();
    });

    it('replays one deduplicated dirty model estimate on release and drops paginated DOM input', async () => {
        const h = createHarness();
        const model = configureModelEstimateHarness(h, 180);
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const continuous = (h.manager as any)
            .continuousLayoutProjection as ContinuousLayoutProjection;
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        const projection = customProjection(h.ids, heights);
        const release = registerRootLayoutProjection(h.manager, projection);
        const revision = continuous.revision;
        model.estimateHeight.mockClear();

        model.estimates.set('b10', undefined);
        model.emitContentChange('b10');
        model.emitContentChange('b10');
        (h.manager as any).applyObservedMeasurements([['b10', 999]]);

        expect((h.manager as any).heights.get(10)).toBe(180);
        expect((h.manager as any).continuousHeights.dirtyContinuousEstimateRootIds.size).toBe(1);

        release();

        expect((h.manager as any).heights.get(10)).toBe(48);
        expect(model.estimateHeight).toHaveBeenCalledTimes(1);
        expect(continuous.revision).toBe(revision + 1);
        expect((h.manager as any).continuousHeights.dirtyContinuousEstimateRootIds.size).toBe(0);
        h.manager.dispose();
        projection.dispose();
        model.contentChange$.complete();
    });

    it('journals global sizing as O(1) dirty-all and replays current estimates once', async () => {
        const h = createHarness(12, 3, {
            estimatedHeights: { 'custom-estimate': 48 },
        });
        const model = configureModelEstimateHarness(h, 48);
        const widthChange$ = new Subject<void>();
        (h.doc as any).objectSizing = {
            widthChange$,
            rootContentWidth: 100,
            resolve: () => null,
        };
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        model.estimates.set('b2', undefined);
        model.emitContentChange('b2', ['text']);
        (h.manager as any).applyObservedMeasurements([['b2', 150]]);

        const continuous = (h.manager as any)
            .continuousLayoutProjection as ContinuousLayoutProjection;
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        const projection = customProjection(h.ids, heights);
        const release = registerRootLayoutProjection(h.manager, projection);
        const revision = continuous.revision;
        model.estimateHeight.mockClear();
        model.estimates.set('b0', 80);
        model.estimates.set('b1', 90);

        widthChange$.next();

        expect((h.manager as any).continuousHeights.dirtyAllContinuousEstimates).toBe(true);
        expect((h.manager as any).continuousHeights.dirtyContinuousEstimateRootIds.size).toBe(0);
        expect(model.estimateHeight).not.toHaveBeenCalled();

        release();

        expect((h.manager as any).heights.get(0)).toBe(80);
        expect((h.manager as any).heights.get(1)).toBe(90);
        expect((h.manager as any).heights.get(2)).toBe(150);
        expect(model.estimateHeight).toHaveBeenCalledTimes(3);
        expect(continuous.revision).toBe(revision + 1);
        expect((h.manager as any).continuousHeights.dirtyAllContinuousEstimates).toBe(false);
        h.manager.dispose();
        projection.dispose();
        widthChange$.complete();
        model.contentChange$.complete();
    });

    it('limits active global sizing placement refresh to cached placement roots', async () => {
        const h = createHarness(12, 1000, {
            estimatedHeights: { 'custom-estimate': 48 },
        });
        const model = configureModelEstimateHarness(h, 48);
        const widthChange$ = new Subject<void>();
        const getFlavour = vi.fn().mockName('getFlavour').mockImplementation((blockId: string) => blockId === 'b0'
            ? 'placement-layout'
            : 'custom-estimate');
        (h.doc.model as any).getFlavour = getFlavour;
        (h.doc as any).objectSizing = {
            widthChange$,
            rootContentWidth: 100,
            resolve: () => null,
        };
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        const projection = customProjection(h.ids, heights);
        const release = registerRootLayoutProjection(h.manager, projection);
        await nextAnimationFrame();
        getFlavour.mockClear();
        model.estimateHeight.mockClear();

        widthChange$.next();

        expect((h.manager as any).continuousHeights.dirtyAllContinuousEstimates).toBe(true);
        expect(getFlavour).toHaveBeenCalledTimes(1);
        expect(getFlavour).toHaveBeenCalledWith('b0');
        expect(model.estimateHeight).not.toHaveBeenCalled();
        release();
        h.manager.dispose();
        projection.dispose();
        widthChange$.complete();
        model.contentChange$.complete();
    });

    it('updates cached placement membership for stable-id flavour replacement', async () => {
        const h = createHarness(12, 3, {
            estimatedHeights: { 'custom-estimate': 48 },
        });
        const model = configureModelEstimateHarness(h, 48);
        const flavours = new Map(h.ids.map(id => [id, 'custom-estimate']));
        (h.doc.model as any).getFlavour = (blockId: string) => flavours.get(blockId) ?? 'custom-estimate';
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const visibilityRebuild = vi.spyOn(((h.manager as any).absolutePlacementVisibility) as any, 'rebuild');

        flavours.set('b0', 'placement-layout');
        model.emitContentChange('b0', ['props', 'text']);

        expect([...(h.manager as any).absolutePlacementRootIds]).toEqual(['b0']);
        expect(visibilityRebuild).toHaveBeenCalledWith(['b0']);

        visibilityRebuild.mockClear();
        flavours.set('b0', 'custom-estimate');
        model.emitContentChange('b0', ['props', 'text']);

        expect((h.manager as any).absolutePlacementRootIds.size).toBe(0);
        expect(visibilityRebuild).toHaveBeenCalledTimes(1);
        expect(visibilityRebuild).toHaveBeenCalledWith([]);
        h.manager.dispose();
        model.contentChange$.complete();
    });

    it('recomputes pre-init activation changes even when projection releases before init', async () => {
        const h = createHarness(12, 3);
        const model = configureModelEstimateHarness(h, 60);
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        const projection = customProjection(h.ids, heights);
        const release = registerRootLayoutProjection(h.manager, projection, {
            beforeActivate: () => model.estimates.set('b0', 90),
        });
        const heightSync = vi.spyOn(h.manager as any, 'syncHeightObserver');

        release();
        expect(heightSync).not.toHaveBeenCalled();
        (h.manager as any).applyObservedMeasurements([['b0', 999]]);
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        expect((h.manager as any).heights.get(0)).toBe(90);
        expect(heightSync).toHaveBeenCalled();
        expect((h.manager as any).continuousHeights.continuousEstimateJournalSuspended).toBe(false);
        h.manager.dispose();
        projection.dispose();
        model.contentChange$.complete();
    });

    it('prunes deleted dirty roots and replays a surviving structure journal once', async () => {
        const h = createHarness(12, 4);
        const model = configureModelEstimateHarness(h, 48);
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        const projection = customProjection(h.ids, heights);
        const release = registerRootLayoutProjection(h.manager, projection);
        model.estimateHeight.mockClear();

        model.estimates.set('b1', 96);
        model.estimates.set('b2', 144);
        model.emitContentChange('b1', ['text']);
        model.emitContentChange('b2', ['text']);
        h.replaceRootIds(h.ids.filter(id => id !== 'b2'), ['b1', 'b2'], ['root']);

        expect((h.manager as any).continuousHeights.dirtyContinuousEstimateRootIds.has('b2')).toBe(false);
        expect((h.manager as any).continuousHeights.continuousHeightProvenance.has('b2')).toBe(false);

        release();

        expect((h.manager as any).heights.get(1)).toBe(96);
        expect(vi.mocked(model.estimateHeight).mock.calls.map(args => args[0].blockId))
            .toEqual(['b1']);
        h.manager.dispose();
        projection.dispose();
        model.contentChange$.complete();
    });

    it('defers a custom root reorder revision until one continuous handoff publish', async () => {
        const h = createHarness(12, 4);
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const continuous = (h.manager as any)
            .continuousLayoutProjection as ContinuousLayoutProjection;
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        const projection = customProjection(h.ids, heights);
        const release = registerRootLayoutProjection(h.manager, projection);
        const revision = continuous.revision;

        h.replaceRootIds([...h.ids].reverse(), [...h.ids], ['root']);

        expect(continuous.revision).toBe(revision);
        expect((h.manager as any).continuousHeights.continuousProjectionChangePending).toBe(true);

        release();

        expect(continuous.revision).toBe(revision + 1);
        expect((h.manager as any).continuousHeights.continuousProjectionChangePending).toBe(false);
        h.manager.dispose();
        projection.dispose();
    });

    it('replays dirty estimates when invalid projection falls back to continuous layout', async () => {
        const h = createHarness();
        const model = configureModelEstimateHarness(h, 48);
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        let projectedIds = [...h.ids];
        const projection = customProjection(() => projectedIds, heights);
        const onInvalid = vi.fn().mockName('onInvalid');
        const release = registerRootLayoutProjection(h.manager, projection, { onInvalid });

        model.estimates.set('b10', 180);
        model.emitContentChange('b10');
        projectedIds = [...h.ids].reverse();
        projection.notifyChange();
        await nextAnimationFrames(3);

        expect(onInvalid).toHaveBeenCalledTimes(1);
        expect((h.manager as any).layoutProjection)
            .toBe((h.manager as any).continuousLayoutProjection);
        expect((h.manager as any).heights.get(10)).toBe(180);
        expect((h.manager as any).continuousHeights.continuousEstimateJournalSuspended).toBe(false);
        release();
        h.manager.dispose();
        projection.dispose();
        model.contentChange$.complete();
    });

    it('finishes continuous handoff and replays hook dirtiness when cleanup throws', async () => {
        const h = createHarness();
        const model = configureModelEstimateHarness(h, 48);
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        const projection = customProjection(h.ids, heights);
        const release = registerRootLayoutProjection(h.manager, projection, {
            beforeDeactivate: () => {
                model.estimates.set('b10', 180);
                model.emitContentChange('b10');
                throw new Error('cleanup failed');
            },
        });

        expect(() => release()).toThrowError('cleanup failed');

        expect((h.manager as any).layoutProjection)
            .toBe((h.manager as any).continuousLayoutProjection);
        expect((h.manager as any).customLayoutProjection).toBeNull();
        expect((h.manager as any).continuousHeights.continuousEstimateJournalSuspended).toBe(false);
        expect((h.manager as any).heights.get(10)).toBe(180);
        h.manager.dispose();
        projection.dispose();
        model.contentChange$.complete();
    });

    it('finishes continuous handoff when outgoing anchor capture throws', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        const projection = customProjection(h.ids, heights);
        const beforeDeactivate = vi.fn().mockName('beforeDeactivate');
        const release = registerRootLayoutProjection(h.manager, projection, {
            beforeDeactivate,
        });
        await nextAnimationFrame();
        const anchorError = new Error('anchor capture failed');
        vi.spyOn(h.manager as any, 'captureCurrentStructureAnchor').mockImplementation(() => {
            throw anchorError;
        });

        release();

        expect(h.doc.logger.warn).toHaveBeenCalledWith('layoutProjectionAnchorCaptureError: ', anchorError);
        expect(beforeDeactivate).toHaveBeenCalledTimes(1);
        expect((h.manager as any).layoutProjection)
            .toBe((h.manager as any).continuousLayoutProjection);
        expect((h.manager as any).customLayoutProjection).toBeNull();
        expect((h.manager as any).continuousHeights.continuousEstimateJournalSuspended).toBe(false);
        expect((h.manager as any).customProjectionHandoffInProgress).toBe(false);
        h.manager.dispose();
        projection.dispose();
    });

    it('retains a failed release replay for the first continuous reconciliation', async () => {
        const h = createHarness();
        const model = configureModelEstimateHarness(h, 48);
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const continuous = (h.manager as any)
            .continuousLayoutProjection as ContinuousLayoutProjection;
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        const projection = customProjection(h.ids, heights);
        const release = registerRootLayoutProjection(h.manager, projection);
        const revision = continuous.revision;
        model.estimates.set('b10', 180);
        model.emitContentChange('b10');

        const originalResolve = (h.manager as any)
            .continuousHeights.resolveModelHeightEstimate.bind((h.manager as any).continuousHeights);
        let shouldFail = true;
        vi.spyOn(((h.manager as any).continuousHeights) as any, 'resolveModelHeightEstimate').mockImplementation(((blockId: string) => {
            if (shouldFail) {
                shouldFail = false;
                throw new Error('transient replay failure');
            }
            return originalResolve(blockId);
        }) as any);

        release();

        expect(h.doc.logger.warn).toHaveBeenCalledWith('continuousEstimateReplayError: ', expect.any(Error));
        expect((h.manager as any).layoutProjection)
            .toBe((h.manager as any).continuousLayoutProjection);
        expect((h.manager as any).continuousHeights.continuousEstimateJournalSuspended).toBe(false);
        expect((h.manager as any).continuousHeights.dirtyContinuousEstimateRootIds.has('b10')).toBe(true);
        expect(continuous.revision).toBe(revision);

        await nextAnimationFrame();

        expect((h.manager as any).heights.get(10)).toBe(180);
        expect((h.manager as any).continuousHeights.dirtyContinuousEstimateRootIds.size).toBe(0);
        expect(continuous.revision).toBe(revision + 1);
        h.manager.dispose();
        projection.dispose();
        model.contentChange$.complete();
    });

    it('keeps every root unchanged when a later estimate in a replay batch fails', async () => {
        const h = createHarness();
        const model = configureModelEstimateHarness(h, 48);
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const continuous = (h.manager as any)
            .continuousLayoutProjection as ContinuousLayoutProjection;
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        const projection = customProjection(h.ids, heights);
        const release = registerRootLayoutProjection(h.manager, projection);
        const revision = continuous.revision;
        model.estimates.set('b10', 180);
        model.estimates.set('b11', 220);
        model.emitContentChange('b10');
        model.emitContentChange('b11');
        const heightModel = (h.manager as any).continuousHeights;
        const originalResolve = heightModel.resolveModelHeightEstimate.bind(heightModel);
        const previousProvenance = heightModel.continuousHeightProvenance.get('b10');
        let shouldFail = true;
        vi.spyOn(heightModel, 'resolveModelHeightEstimate').mockImplementation(((blockId: string) => {
            if (blockId === 'b11' && shouldFail) {
                shouldFail = false;
                throw new Error('later estimate failed');
            }
            return originalResolve(blockId);
        }) as any);

        release();

        expect(h.doc.logger.warn).toHaveBeenCalledWith('continuousEstimateReplayError: ', expect.any(Error));
        expect((h.manager as any).heights.get(10)).toBe(48);
        expect((h.manager as any).heights.get(11)).toBe(48);
        expect(heightModel.continuousHeightProvenance.get('b10')).toBe(previousProvenance);
        expect([...heightModel.dirtyContinuousEstimateRootIds]).toEqual(['b10', 'b11']);
        expect(continuous.revision).toBe(revision);

        await nextAnimationFrame();

        expect((h.manager as any).heights.get(10)).toBe(180);
        expect((h.manager as any).heights.get(11)).toBe(220);
        expect(heightModel.dirtyContinuousEstimateRootIds.size).toBe(0);
        expect(continuous.revision).toBe(revision + 1);
        h.manager.dispose();
        projection.dispose();
        model.contentChange$.complete();
    });

    it('retries a deferred structure publication when its projection notification fails', async () => {
        const h = createHarness(12, 4);
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const continuous = (h.manager as any)
            .continuousLayoutProjection as ContinuousLayoutProjection;
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        const projection = customProjection(h.ids, heights);
        const release = registerRootLayoutProjection(h.manager, projection);
        const revision = continuous.revision;
        h.replaceRootIds([...h.ids].reverse(), [...h.ids], ['root']);
        const originalNotify = continuous.notifyChange.bind(continuous);
        let shouldFail = true;
        vi.spyOn(continuous, 'notifyChange').mockImplementation(() => {
            if (shouldFail) {
                shouldFail = false;
                throw new Error('projection notification failed');
            }
            originalNotify();
        });

        release();

        expect(h.doc.logger.warn).toHaveBeenCalledWith('continuousEstimateReplayError: ', expect.any(Error));
        expect((h.manager as any).continuousHeights.continuousProjectionChangePending).toBe(true);
        expect((h.manager as any).continuousHeights.continuousEstimateJournalSuspended).toBe(false);
        expect(continuous.revision).toBe(revision);

        await nextAnimationFrame();

        expect((h.manager as any).continuousHeights.continuousProjectionChangePending).toBe(false);
        expect(continuous.revision).toBe(revision + 1);
        h.manager.dispose();
        projection.dispose();
    });

    it('restores the custom anchor once after dirty estimates update continuous geometry', async () => {
        const h = createHarness();
        const model = configureModelEstimateHarness(h, 48);
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        const projection = customProjection(h.ids, heights);
        const release = registerRootLayoutProjection(h.manager, projection, {
            beforeDeactivate: () => {
                h.scrollContainer.scrollTop = 0;
                (h.manager as any).onScroll();
            },
        });
        h.scrollContainer.scrollTop = 600;
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrame();

        const continuous = (h.manager as any)
            .continuousLayoutProjection as ContinuousLayoutProjection;
        const anchorHost = h.ensureRef('b5').instance.hostElement;
        (anchorHost.getBoundingClientRect as Mock).mockImplementation(() => createRect(continuous.contentOffsetAt(5) - h.scrollContainer.scrollTop, continuous.extentAt(5)));
        vi.spyOn(h.manager as any, 'syncHeightObserver').mockImplementation(() => {
        });
        model.estimates.set('b0', 200);
        model.emitContentChange('b0');

        release();

        expect((h.manager as any).pendingStructureAnchor.blockId).toBe('b5');
        expect(h.scrollContainer.scrollTop).toBe(0);
        (h.manager as any).applyObservedMeasurements([['b0', 220]]);
        expect(h.scrollContainer.scrollTop).toBe(0);
        await nextAnimationFrame();
        expect(h.scrollContainer.scrollTop).toBe(772);
        expect((h.manager as any).pendingStructureAnchor).toBeNull();
        h.manager.dispose();
        projection.dispose();
        model.contentChange$.complete();
    });

    it('captures a custom projection anchor on willChange before new geometry commits', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        const projection = customProjection(h.ids, heights);
        const willChange$ = new Subject<{
            revision: number;
        }>();
        Object.defineProperty(projection, 'willChange$', {
            value: willChange$.asObservable(),
        });
        const release = registerRootLayoutProjection(h.manager, projection);
        await nextAnimationFrame();
        const capture = vi.spyOn(h.manager as any, 'captureCurrentStructureAnchor');

        willChange$.next({ revision: projection.revision + 1 });

        expect(capture).toHaveBeenCalledTimes(1);
        release();
        h.manager.dispose();
        projection.dispose();
        willChange$.complete();
    });

    it('captures the published DOM before temporary page gaps disappear', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        const projection = customProjection(h.ids, heights);
        const willChange$ = new Subject<{
            revision: number;
        }>();
        Object.defineProperty(projection, 'willChange$', { value: willChange$.asObservable() });
        const release = registerRootLayoutProjection(h.manager, projection);
        h.scrollContainer.scrollTop = 600;
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrames(2);
        let temporaryGapOffset = 0;
        const anchor = h.ensureRef('b5').instance.hostElement;
        (anchor.getBoundingClientRect as Mock).mockImplementation(() => createRect(600 - h.scrollContainer.scrollTop + temporaryGapOffset, 120));

        const finish = prepareRootLayoutProjectionUpdate(h.manager);
        temporaryGapOffset = -300;
        willChange$.next({ revision: projection.revision + 1 });
        projection.notifyChange();
        expect((h.manager as any).pendingStructureAnchor).toEqual({ blockId: 'b5', relativeOffset: 0 });
        temporaryGapOffset = 0;
        finish();
        finish();
        await nextAnimationFrame();

        expect(h.scrollContainer.scrollTop).toBe(600);
        expect((h.manager as any).pendingStructureAnchor).toBeNull();
        // A later explicit user scroll still supersedes the preserved anchor.
        const finishNext = prepareRootLayoutProjectionUpdate(h.manager);
        projection.notifyChange();
        finishNext();
        h.scrollContainer.scrollTop = 720;
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrame();
        expect(h.scrollContainer.scrollTop).toBe(720);
        release();
        h.manager.dispose();
        projection.dispose();
        willChange$.complete();
    });

    it('leaves continuous layout and equal-geometry measurement without a pending anchor', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const capture = vi.spyOn(h.manager as any, 'captureCurrentStructureAnchor');
        prepareRootLayoutProjectionUpdate(h.manager)();
        expect(capture).not.toHaveBeenCalled();
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        const projection = customProjection(h.ids, heights);
        const release = registerRootLayoutProjection(h.manager, projection);
        await nextAnimationFrames(2);
        const finish = prepareRootLayoutProjectionUpdate(h.manager);
        finish();
        expect((h.manager as any).pendingStructureAnchor).toBeNull();
        expect((h.manager as any).customProjectionHandoffInProgress).toBe(false);
        expect((h.manager as any).frame).toBeNull();
        // A failed publication can deactivate/dispose before its finally runs.
        const finishDisposed = prepareRootLayoutProjectionUpdate(h.manager);
        release();
        h.manager.dispose();
        expect(() => finishDisposed()).not.toThrow();
        projection.dispose();
    });

    it('lets a newer viewport scroll replace a pending projection anchor', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        const projection = customProjection(h.ids, heights);
        const willChange$ = new Subject<{
            revision: number;
        }>();
        Object.defineProperty(projection, 'willChange$', {
            value: willChange$.asObservable(),
        });
        const release = registerRootLayoutProjection(h.manager, projection);
        await nextAnimationFrame();

        willChange$.next({ revision: projection.revision + 1 });
        expect((h.manager as any).pendingStructureAnchor.blockId).toBe('b0');

        h.scrollContainer.scrollTop = 1200;
        h.scrollContainer.dispatchEvent(new Event('scroll'));

        expect((h.manager as any).pendingStructureAnchor.blockId).toBe('b10');
        release();
        h.manager.dispose();
        projection.dispose();
        willChange$.complete();
    });

    it('rebases a pending custom projection anchor before a delayed scroll event', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 48));
        const projection = customProjection(h.ids, heights);
        const willChange$ = new Subject<{
            revision: number;
        }>();
        Object.defineProperty(projection, 'willChange$', { value: willChange$.asObservable() });
        const release = registerRootLayoutProjection(h.manager, projection);
        await nextAnimationFrame();
        willChange$.next({ revision: projection.revision + 1 });
        projection.notifyChange();
        h.scrollContainer.scrollTop = 480;
        await nextAnimationFrame();
        expect(h.scrollContainer.scrollTop).toBe(480);
        expect((h.manager as any).pendingStructureAnchor).toBeNull();
        release();
        h.manager.dispose();
        projection.dispose();
        willChange$.complete();
    });

    it('keeps a 1000-root custom projection mounted window bounded while scrolling', async () => {
        const h = createHarness(4, 1000, { overscanViewports: 1 });
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 160));
        const projection = customProjection(h.ids, heights);
        const release = registerRootLayoutProjection(h.manager, projection);
        await nextAnimationFrame();
        expect(h.mounted.size).toBeLessThan(10);

        h.scrollContainer.scrollTop = 80000;
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrame();

        expect(h.mounted.size).toBeLessThan(10);
        expect([...h.mounted].some(id => Number(id.slice(1)) >= 495)).toBe(true);

        release();
        h.manager.dispose();
        projection.dispose();
    });

    it('does not merge oversized projected gaps between the viewport and a lease', async () => {
        const h = createHarness(12, 8, { segmentMergeGap: 2 });
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 1000));
        const projection = customProjection(h.ids, heights);
        const releaseProjection = registerRootLayoutProjection(h.manager, projection);
        await nextAnimationFrame();

        expect([...h.mounted]).toEqual(['b0']);
        const releaseLease = h.manager.acquireBlockViewLease(['b3']);

        expect(h.mounted.has('b0')).toBe(true);
        expect(h.mounted.has('b1')).toBe(false);
        expect(h.mounted.has('b2')).toBe(false);
        expect(h.mounted.has('b3')).toBe(true);

        releaseLease();
        releaseProjection();
        h.manager.dispose();
        projection.dispose();
    });

    it('keeps a revealed caret visible when the scroll event arrives after reconciliation', async () => {
        const h = createHarness(12, 20, { overscanViewports: 30 }, document, true);
        h.manager.init(h.scrollContainer);
        try {
            await nextAnimationFrames(2);
            h.scrollContainer.scrollTop = 864;
            await nextAnimationFrames(2);
            let revealed = 0;
            // Selection reveal and reconciliation share a frame. Native scroll events
            // can be delivered on the following frame (including in Safari).
            requestAnimationFrame(() => {
                SelectionManager.prototype.scrollSelectionIntoView.call({
                    doc: { scrollContainer: h.scrollContainer },
                    _surface: { getElementRect: (element: Element) => element.getBoundingClientRect() },
                    _getSelectionHeadRect: () => h.ensureRef('new').instance.hostElement.getBoundingClientRect(),
                    _selectionScrollViewports: () => [],
                } as any);
                revealed = h.scrollContainer.scrollTop;
            });
            h.replaceRootIds([...h.ids, 'new'], ['new'], ['root']);
            h.mountRootChild('new');
            await nextAnimationFrames(2);
            expect(revealed).toBeGreaterThan(864);
            expect(h.scrollContainer.scrollTop).toBe(revealed);
            expect(h.ensureRef('new').instance.hostElement.getBoundingClientRect().bottom)
                .toBeLessThanOrEqual(h.scrollContainer.getBoundingClientRect().bottom);
        }
        finally {
            h.manager.dispose();
            h.scrollContainer.remove();
        }
    });

    for (const scale of [1, 1.25]) {
        it(`does not clamp a tail viewport to model height during measurement at scale ${scale}`, async () => {
            const h = createHarness(12, 20, { overscanViewports: 30 }, document, true);
            const root = h.doc.root.hostElement;
            root.style.paddingBottom = '64px';
            root.style.zoom = String(scale);
            (h.doc as any).viewScale = {
                geometryScale: scale,
                visualToLayout: (value: number) => value / scale,
                layoutToVisual: (value: number) => value * scale,
            };
            h.manager.init(h.scrollContainer);
            try {
                await nextAnimationFrames(3);
                h.scrollContainer.scrollTop = h.scrollContainer.scrollHeight;
                await nextAnimationFrames(2);
                const before = h.scrollContainer.scrollTop;
                // Typing grows the last paragraph below the viewport anchor. The root
                // padding remains part of the DOM scroll range, outside the HeightMap.
                h.ensureRef('b19').instance.hostElement.style.height = '72px';
                await nextAnimationFrames(3);
                expect(h.scrollContainer.scrollTop).toBeCloseTo(before, 1);
                // A measured change above the anchor must still preserve its position.
                h.ensureRef('b0').instance.hostElement.style.height = '64px';
                await nextAnimationFrames(3);
                expect(h.scrollContainer.scrollTop).toBeCloseTo(before + 16 * scale, 1);
            }
            finally {
                h.manager.dispose();
                h.scrollContainer.remove();
            }
        });
    }

    it('publishes one continuous-layout revision for a measurement batch', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const projection = (h.manager as any)
            .continuousLayoutProjection as ContinuousLayoutProjection;
        const previousRevision = projection.revision;
        (h.manager as any).applyObservedMeasurements([
            ['b0', 60],
            ['b1', 72],
        ]);

        expect(projection.revision).toBe(previousRevision + 1);
        h.manager.dispose();
    });

    it('ignores subpixel height drift but applies measurements beyond 0.5px', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrames(2);
        const projection = (h.manager as any)
            .continuousLayoutProjection as ContinuousLayoutProjection;
        const notifyChange = vi.spyOn(projection, 'notifyChange');
        const heights = (h.manager as any).heights as HeightMap;
        const previousRevision = projection.revision;
        h.scrollContainer.scrollTop = 480;
        (h.manager as any).applyObservedMeasurements([['b0', 48.5]]);

        expect(heights.get(0)).toBe(48);
        expect(notifyChange).not.toHaveBeenCalled();
        expect(projection.revision).toBe(previousRevision);
        expect(h.scrollContainer.scrollTop).toBe(480);
        (h.manager as any).applyObservedMeasurements([['b0', 48.6]]);

        expect(heights.get(0)).toBe(48.6);
        expect(notifyChange).toHaveBeenCalledTimes(1);
        expect(projection.revision).toBe(previousRevision + 1);
        expect(h.scrollContainer.scrollTop).toBeCloseTo(480.6, 6);
        h.manager.dispose();
    });

    it('skips DOM reconciliation when scrolling stays inside the same projected window', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        // Settle the viewport ResizeObserver's initial delivery so this frame is
        // driven by scroll alone.
        await nextAnimationFrame();
        (h.manager as any).viewportResizeObserver?.disconnect();
        await nextAnimationFrame();
        expect((h.manager as any).reconciledInvalidationRevision)
            .toBe((h.manager as any).reconcileInvalidationRevision);

        const rangeLookup = vi.spyOn((h.manager as any).continuousLayoutProjection, 'indexAtOffset');
        const heightSync = vi.spyOn((h.manager as any).heightObserver, 'sync');
        const spacerSync = vi.spyOn((h.manager as any).spacerLayer, 'sync');
        const publishViewChange = vi.spyOn(h.manager as any, 'publishViewChange');
        h.vm.mountRootChild.mockClear();
        h.vm.retainRootChild.mockClear();

        h.scrollContainer.scrollTop = 1;
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrame();

        expect(rangeLookup).toHaveBeenCalledTimes(2);
        expect(h.vm.mountRootChild).not.toHaveBeenCalled();
        expect(h.vm.retainRootChild).not.toHaveBeenCalled();
        expect(heightSync).not.toHaveBeenCalled();
        expect(spacerSync).not.toHaveBeenCalled();
        expect(publishViewChange).not.toHaveBeenCalled();
        h.manager.dispose();
    });

    it('still reconciles DOM when scrolling enters a different projected window', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        const heightSync = vi.spyOn((h.manager as any).heightObserver, 'sync');
        const spacerSync = vi.spyOn((h.manager as any).spacerLayer, 'sync');
        h.vm.mountRootChild.mockClear();
        h.vm.retainRootChild.mockClear();

        h.scrollContainer.scrollTop = 480;
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrame();

        expect(h.vm.mountRootChild).toHaveBeenCalled();
        expect(h.vm.retainRootChild).toHaveBeenCalled();
        expect(heightSync).toHaveBeenCalledTimes(1);
        expect(spacerSync).toHaveBeenCalledTimes(1);
        h.manager.dispose();
    });

    it('still reconciles DOM when the active projection revision changes inside the same window', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 48));
        const projection = customProjection(h.ids, heights);
        const release = registerRootLayoutProjection(h.manager, projection);
        await nextAnimationFrame();

        const spacerSync = vi.spyOn((h.manager as any).spacerLayer, 'sync');
        h.vm.mountRootChild.mockClear();
        h.vm.retainRootChild.mockClear();

        projection.notifyChange();
        await nextAnimationFrame();

        expect(h.vm.mountRootChild).not.toHaveBeenCalled();
        expect(h.vm.retainRootChild).not.toHaveBeenCalled();
        expect(spacerSync).toHaveBeenCalledTimes(1);

        release();
        h.manager.dispose();
        projection.dispose();
    });

    it('completes the continuous layout projection once on disposal', () => {
        const h = createHarness();
        const complete = vi.fn().mockName('complete');
        (h.manager as any).continuousLayoutProjection.change$.subscribe({ complete });

        h.manager.dispose();
        h.manager.dispose();

        expect(complete).toHaveBeenCalledTimes(1);
    });

    it('settles sparse root ownership once per structure batch, never on scroll-only frames', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        h.vm._reconcileSparseRootChildren.mockClear();

        h.structureChange$.next({});
        h.structureChange$.next({});
        await nextAnimationFrame();

        expect(h.vm._reconcileSparseRootChildren).toHaveBeenCalledTimes(1);

        expect(h.vm._reconcileSparseRootChildren).toHaveBeenCalledWith(h.ids);

        h.vm._reconcileSparseRootChildren.mockClear();
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrame();
        expect(h.vm._reconcileSparseRootChildren).not.toHaveBeenCalled();
        h.manager.dispose();
    });

    it('publishes only real mounted-window changes', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness();
        const windows: string[][] = [];
        h.manager.viewChange$.subscribe(event => windows.push([...event.mountedRootIds]));
        h.manager.init(h.scrollContainer);

        raf(() => {
            expect(windows).toEqual([h.ids.slice(0, 7)]);

            h.manager.ensureViewMounted(['b12']);
            h.manager.ensureViewMounted(['b12']);

            expect(windows).toEqual([
                h.ids.slice(0, 7),
                [...h.ids.slice(0, 7), 'b12'],
            ]);
            h.manager.dispose();
done();
        });
    }); });

    it('skips observer and spacer work when an ensured view is already mounted', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        const heightSync = vi.spyOn((h.manager as any).heightObserver, 'sync');
        const spacerSync = vi.spyOn((h.manager as any).spacerLayer, 'sync');
        h.manager.ensureViewMounted(['b0']);
        h.manager.ensureViewMounted(['b0']);

        expect(heightSync).not.toHaveBeenCalled();
        expect(spacerSync).not.toHaveBeenCalled();
        h.manager.dispose();
    });

    it('publishes mounts completed before a projection request is aborted', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const windows: string[][] = [];
        h.manager.viewChange$.subscribe(event => windows.push([...event.mountedRootIds]));
        const controller = new AbortController();
        h.vm.mountRootChild.mockImplementation((id: string) => {
            const component = h.mountRootChild(id);
            controller.abort();
            return component;
        });

        h.adapter().ensureMounted(['b12', 'b15'], controller.signal);

        expect(h.mounted.has('b12')).toBe(true);
        expect(h.mounted.has('b15')).toBe(false);
        expect(windows).toEqual([[...h.ids.slice(0, 7), 'b12']]);
        h.manager.dispose();
    });

    it('uses the scroll container ResizeObserver without a duplicate window listener', () => {
        const iframe = document.createElement('iframe');
        document.body.append(iframe);
        const ownerDocument = iframe.contentDocument!;
        const ownerWindow = iframe.contentWindow!;
        const addListener = vi.spyOn(ownerWindow, 'addEventListener');
        const removeListener = vi.spyOn(ownerWindow, 'removeEventListener');
        const h = createHarness(12, 20, {}, ownerDocument);

        h.manager.init(h.scrollContainer);
        const viewportObserver = (h.manager as any).viewportResizeObserver as ResizeObserver;
        const disconnect = vi.spyOn(viewportObserver, 'disconnect');
        expect(addListener).not.toHaveBeenCalledWith('resize', expect.any(Function), { passive: true });
        h.manager.dispose();
        expect(removeListener).not.toHaveBeenCalledWith('resize', expect.any(Function));
        expect(disconnect).toHaveBeenCalled();
        iframe.remove();
    });

    it('falls back to the scroll container window when ResizeObserver is unavailable', () => {
        const iframe = document.createElement('iframe');
        document.body.append(iframe);
        const ownerDocument = iframe.contentDocument!;
        const ownerWindow = iframe.contentWindow!;
        const resizeObserver = Object.getOwnPropertyDescriptor(ownerWindow, 'ResizeObserver');
        Object.defineProperty(ownerWindow, 'ResizeObserver', {
            configurable: true,
            value: undefined,
        });
        const addListener = vi.spyOn(ownerWindow, 'addEventListener');
        const removeListener = vi.spyOn(ownerWindow, 'removeEventListener');
        const h = createHarness(12, 20, {}, ownerDocument);

        try {
            h.manager.init(h.scrollContainer);
            expect((h.manager as any).viewportResizeObserver).toBeNull();
            expect(addListener).toHaveBeenCalledWith('resize', expect.any(Function), { passive: true });
            h.manager.dispose();
            expect(removeListener).toHaveBeenCalledWith('resize', expect.any(Function));
        }
        finally {
            if (resizeObserver) {
                Object.defineProperty(ownerWindow, 'ResizeObserver', resizeObserver);
            }
            else {
                delete (ownerWindow as unknown as {
                    ResizeObserver?: typeof ResizeObserver;
                }).ResizeObserver;
            }
            iframe.remove();
        }
    });

    it('repairs local height and index drift before reconciling the next frame', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        (h.manager as any).heights.bulkInit([48]);
        (h.manager as any).indexById.clear();
        h.advanceStructureRevision();
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrames(2);

        expect((h.manager as any).heights.length).toBe(h.ids.length);
        expect((h.manager as any).indexById.size).toBe(h.ids.length);
        expect((h.manager as any).synchronizedStructureRevision).toBe(1);
        expect((h.manager as any).fullMountFallback).toBe(false);
        expect(h.doc.messageService.warn).not.toHaveBeenCalled();
        h.manager.dispose();
    });

    it('retries a transient reconciliation failure without disabling windowing', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        let shouldFail = true;
        h.vm.mountRootChild.mockImplementation((id: string) => {
            if (shouldFail) {
                shouldFail = false;
                throw new Error('transient mount failure');
            }
            return h.mountRootChild(id);
        });
        h.scrollContainer.scrollTop = 480;
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrames(3);

        expect(h.mounted.has('b10')).toBe(true);
        expect((h.manager as any).fullMountFallback).toBe(false);
        expect(h.doc.messageService.warn).not.toHaveBeenCalled();
        h.manager.dispose();
    });

    it('retains canonical sparse-root repair across a failed structure synchronization', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const releaseFullView = h.manager.acquireFullDocumentViewLease();
        h.vm._reconcileSparseRootChildren.mockClear();
        let failInsertedMount = true;
        h.vm.mountRootChild.mockImplementation((id: string) => {
            if (id === 'inserted' && failInsertedMount) {
                failInsertedMount = false;
                throw new Error('inserted mount failed');
            }
            return h.mountRootChild(id);
        });

        h.replaceRootIds(['inserted', ...h.ids]);
        await nextAnimationFrames(3);

        expect(h.vm._reconcileSparseRootChildren).toHaveBeenCalledWith(h.ids);
        expect(h.mounted.has('inserted')).toBe(true);
        expect((h.manager as any).fullMountFallback).toBe(false);
        releaseFullView();
        h.manager.dispose();
    });

    it('routes a deferred composition reorder failure through sparse-root recovery', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        h.vm._reconcileSparseRootChildren.mockClear();
        h.vm._flushDeferredSparseRootOrder.mockImplementation(() => {
            throw new Error('composition DOM move failed');
        });

        expect(() => h.manager.settleCompositionView()).not.toThrow();
        expect(h.doc.logger.warn).toHaveBeenCalledWith('virtualizationReconcileError: ', expect.any(Error));
        await nextAnimationFrame();

        expect(h.vm._reconcileSparseRootChildren).toHaveBeenCalledWith(h.ids);
        expect((h.manager as any).reconcileFailureCount).toBe(0);
        expect((h.manager as any).fullMountFallback).toBe(false);
        h.manager.dispose();
    });

    it('keeps deferred sparse-root order untouched while native composition is active', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        h.vm._flushDeferredSparseRootOrder.mockClear();
        h.setDeferredSparseRootOrder(true);
        h.doc.event.status.isComposing = true;

        h.scrollContainer.scrollTop = 480;
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrame();

        expect(h.vm._flushDeferredSparseRootOrder).not.toHaveBeenCalled();
        expect(h.mounted.has('b10')).toBe(false);
        h.manager.dispose();
    });

    it('settles deferred sparse-root order when native composition ended without compositionend', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        h.vm._flushDeferredSparseRootOrder.mockClear();
        h.setDeferredSparseRootOrder(true);
        h.doc.event.status.isComposing = false;

        h.scrollContainer.scrollTop = 480;
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrame();

        expect(h.vm._flushDeferredSparseRootOrder).toHaveBeenCalledTimes(1);
        expect(h.mounted.has('b10')).toBe(true);
        expect((h.manager as any).reconcileFailureCount).toBe(0);
        h.manager.dispose();
    });

    it('falls back to full mounting once after three consecutive failures', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        let remainingFailures = 3;
        h.vm.mountRootChild.mockImplementation((id: string) => {
            if (remainingFailures > 0) {
                remainingFailures--;
                throw new Error('persistent window failure');
            }
            return h.mountRootChild(id);
        });
        h.scrollContainer.scrollTop = 480;
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrames(5);

        expect((h.manager as any).fullMountFallback).toBe(true);
        expect(h.ids.every(id => h.mounted.has(id))).toBe(true);
        expect(h.scrollContainer.style.getPropertyValue('overflow-anchor')).toBe('');
        expect(h.doc.messageService.warn).toHaveBeenCalledTimes(1);
        expect(h.doc.messageService.warn).toHaveBeenCalledWith('虚拟渲染异常，已切换为完整渲染');

        h.scrollContainer.scrollTop = 0;
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrame();
        expect(h.ids.every(id => h.mounted.has(id))).toBe(true);
        expect(h.doc.messageService.warn).toHaveBeenCalledTimes(1);

        h.replaceRootIds([...h.ids, 'inserted-after-fallback']);
        await nextAnimationFrame();
        expect(h.ids.every(id => h.mounted.has(id))).toBe(true);
        expect(h.doc.messageService.warn).toHaveBeenCalledTimes(1);
        h.manager.dispose();
    });

    it('clears stale spacers before a failing full-mount fallback retry', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const rootContainer = h.doc.root.childrenRenderRef.containerElement as HTMLElement;
        expect(rootContainer.querySelectorAll('.bc-virtual-spacer').length).toBeGreaterThan(0);

        h.vm.mountRootChild.mockImplementation(() => {
            throw new Error('persistent mount failure');
        });
        h.scrollContainer.scrollTop = 480;
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrames(5);

        expect((h.manager as any).fullMountFallback).toBe(true);
        expect(h.vm._reconcileSparseRootChildren).toHaveBeenCalledWith(h.ids);
        expect(rootContainer.querySelector('.bc-virtual-spacer')).toBeNull();
        expect(h.doc.logger.warn).toHaveBeenCalledWith('virtualizationFullMountError: ', expect.any(Error));
        h.manager.dispose();
    });

    it('publishes the sparse render order without scanning every model block', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness(12, 2000);
        const windows: string[][] = [];
        h.manager.viewChange$.subscribe(event => windows.push([...event.mountedRootIds]));
        h.manager.init(h.scrollContainer);

        raf(() => {
            expect(windows).toEqual([h.ids.slice(0, 7)]);
            expect(h.vm.isMounted).not.toHaveBeenCalled();
            h.manager.dispose();
done();
        });
    }); });

    it('mounts the root child of a nested projection target without mounting the middle range', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness();
        h.doc.model.getPath = (id: string) => (id === 'nested' ? ['root', 'b12', 'nested'] : ['root', id]);
        h.manager.init(h.scrollContainer);

        raf(async () => {
            await h.adapter().ensureMounted(['nested'], new AbortController().signal);
            expect(h.mounted.has('b12')).toBe(true);
            expect(h.mounted.has('b11')).toBe(false);
            h.manager.dispose();
done();
        });
    }); });

    it('ignores stale selection and projection IDs during a structure race', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        h.selection$.next({
            toJSON: () => ({
                anchor: { blockId: 'b12', type: 'text', offset: 1 },
                head: { blockId: 'b12', type: 'text', offset: 1 },
            }),
        });
        h.adapter().ensureMounted(['b12'], new AbortController().signal);
        h.doc.model.getPath = (id: string) => {
            if (id === 'b12')
                throw new Error('block removed');
            return ['root', id];
        };

        expect(() => h.replaceRootIds(h.ids.filter(id => id !== 'b12'))).not.toThrow();
        await nextAnimationFrames(2);

        expect((h.manager as any).fullMountFallback).toBe(false);
        expect((h.manager as any).reconcileFailureCount).toBe(0);
        expect(h.doc.logger.warn).not.toHaveBeenCalledWith('virtualizationReconcileError: ', expect.anything());
        expect(h.doc.messageService.warn).not.toHaveBeenCalled();
        h.manager.dispose();
    });

    it('mounts an interaction target immediately without retaining it as a pin', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness();
        h.manager.init(h.scrollContainer);

        raf(() => {
            h.manager.ensureViewMounted(['b12']);

            expect(h.mounted.has('b12')).toBe(true);
            expect(h.mounted.has('b11')).toBe(false);

            h.scrollContainer.dispatchEvent(new Event('scroll'));
            raf(() => {
                expect(h.mounted.has('b12')).toBe(false);
                h.manager.dispose();
done();
            });
        });
    }); });

    it('waits for initialization when block navigation starts before init', async () => {
        const h = createHarness(0);
        let settled = false;
        const pending = h.manager.scrollToBlock('b12').then(result => {
            settled = true;
            return result;
        });

        await Promise.resolve();
        expect(settled).toBe(false);

        h.manager.init(h.scrollContainer);

        expect(await pending).toBe(true);
        expect(h.mounted.has('b12')).toBe(true);
        expect(centerY(h.vm.get('b12').instance.hostElement.getBoundingClientRect()))
            .toBe(centerY(h.scrollContainer.getBoundingClientRect()));
        h.manager.dispose();
    });

    it('lets the newest pre-init block navigation supersede the previous one', async () => {
        const h = createHarness();
        const first = h.manager.scrollToBlock('b12');
        const second = h.manager.scrollToBlock('b15');

        h.manager.init(h.scrollContainer);

        const [firstResult, secondResult] = await Promise.all([first, second]);
        expect(firstResult).toBe(false);
        expect(secondResult).toBe(true);
        expect(centerY(h.vm.get('b15').instance.hostElement.getBoundingClientRect()))
            .toBe(centerY(h.scrollContainer.getBoundingClientRect()));
        h.manager.dispose();
    });

    it('settles a pre-init block navigation when disposed', async () => {
        const h = createHarness();
        const pending = h.manager.scrollToBlock('b12');

        h.manager.dispose();

        expect(await pending).toBe(false);
    });

    it('centers an offscreen block that has no retained component view', async () => {
        const h = createHarness(0);
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        expect(h.refs.has('b12')).toBe(false);

        const result = await h.manager.scrollToBlock('b12');

        expect(result).toBe(true);
        expect(h.mounted.has('b12')).toBe(true);
        expect(centerY(h.vm.get('b12').instance.hostElement.getBoundingClientRect()))
            .toBe(centerY(h.scrollContainer.getBoundingClientRect()));
        h.manager.dispose();
    });

    it('keeps projected gaps out of the estimated block-navigation jump', async () => {
        const h = createHarness(0);
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const changes = new Subject<{
            revision: number;
        }>();
        const extentAt = vi.fn().mockName('extentAt').mockReturnValue(1600);
        const projection: VerticalLayoutProjection = {
            revision: 1,
            length: h.ids.length,
            totalHeight: 10000,
            change$: changes.asObservable(),
            offsetAt: index => index * 100 + 1000,
            contentOffsetAt: index => index * 100,
            extentAt,
            rangeHeight: (start, end) => (end - start + 1) * 100,
            indexAtOffset: offset => Math.max(0, Math.min(h.ids.length - 1, Math.floor(offset / 100))),
        };
        (h.manager as any).layoutProjection = projection;
        let estimatedScrollTop: number | null = null;
        h.vm.mountRootChild.mockImplementation((id: string) => {
            if (id === 'b12')
                estimatedScrollTop = h.scrollContainer.scrollTop;
            return h.mountRootChild(id);
        });

        expect(await h.manager.scrollToBlock('b12')).toBe(true);

        expect(projection.offsetAt(12)).toBe(2200);
        expect(projection.contentOffsetAt(12)).toBe(1200);
        expect(estimatedScrollTop as number | null).toBe(1152);
        expect(extentAt).not.toHaveBeenCalled();
        changes.complete();
        h.manager.dispose();
    });

    it('centers the nested target host rather than only its root render unit', async () => {
        const h = createHarness();
        const rootRef = h.ensureRef('b12');
        const nestedHost = document.createElement('p');
        vi.spyOn(nestedHost, 'getBoundingClientRect').mockImplementation(() => createRect(12 * 48 + 8 - h.scrollContainer.scrollTop, 16));
        rootRef.instance.hostElement.append(nestedHost);
        h.refs.set('nested', { instance: { id: 'nested', hostElement: nestedHost } });
        h.doc.model.getPath = (id: string) => id === 'nested'
            ? ['root', 'b12', 'nested']
            : ['root', id];
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        const result = await h.manager.scrollToBlock('nested');

        expect(result).toBe(true);
        expect(h.mounted.has('b12')).toBe(true);
        expect(centerY(nestedHost.getBoundingClientRect()))
            .toBe(centerY(h.scrollContainer.getBoundingClientRect()));
        h.manager.dispose();
    });

    it('corrects an inaccurate estimated offset with mounted target geometry', async () => {
        const h = createHarness();
        const target = h.ensureRef('b12').instance.hostElement;
        (target.getBoundingClientRect as Mock).mockImplementation(() => createRect(12 * 60 - h.scrollContainer.scrollTop, 60));
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        const result = await h.manager.scrollToBlock('b12');

        expect(result).toBe(true);
        expect(h.scrollContainer.scrollTop).toBe(702);
        expect(centerY(target.getBoundingClientRect()))
            .toBe(centerY(h.scrollContainer.getBoundingClientRect()));
        h.manager.dispose();
    });

    it('re-centers after mounted target geometry settles on a later frame', async () => {
        const h = createHarness();
        const target = h.ensureRef('b12').instance.hostElement;
        let lateLayoutShift = 0;
        (target.getBoundingClientRect as Mock).mockImplementation(() => createRect(12 * 48 + lateLayoutShift - h.scrollContainer.scrollTop, 48));
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        const result = h.manager.scrollToBlock('b12');
        lateLayoutShift = 120;

        expect(await result).toBe(true);
        expect(centerY(target.getBoundingClientRect()))
            .toBe(centerY(h.scrollContainer.getBoundingClientRect()));
        h.manager.dispose();
    });

    it('lets the newest block navigation supersede and settle the previous one', async () => {
        const h = createHarness();
        const firstTarget = h.ensureRef('b12').instance.hostElement;
        (firstTarget.getBoundingClientRect as Mock).mockImplementation(() => createRect(12 * 60 - h.scrollContainer.scrollTop, 60));
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        const first = h.manager.scrollToBlock('b12');
        const second = h.manager.scrollToBlock('b15');
        const [firstResult, secondResult] = await Promise.all([first, second]);

        expect(firstResult).toBe(false);
        expect(secondResult).toBe(true);
        expect(centerY(h.vm.get('b15').instance.hostElement.getBoundingClientRect()))
            .toBe(centerY(h.scrollContainer.getBoundingClientRect()));
        h.manager.dispose();
    });

    it('settles superseded navigation even when frame cancellation and pin release throw', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const navigation = (h.manager as any).navigation;
        const geometry = vi.spyOn(navigation, 'readBlockCenterCorrection').mockReturnValue(0);
        const first = h.manager.scrollToBlock('b12');
        geometry.mockClear();
        const cancel = vi.spyOn(h.manager as any, 'cancelFrame').mockImplementation(() => {
            throw new Error('frame cancel failed');
        });
        const pins = (h.manager as any).pins;
        const unpin = vi.spyOn(pins, 'unpin').mockImplementation(() => {
            throw new Error('pin release failed');
        });

        const second = h.manager.scrollToBlock('b15');

        expect(h.doc.logger.warn).toHaveBeenCalledWith('blockNavigationFrameCancelError: ', expect.any(Error));
        expect(h.doc.logger.warn).toHaveBeenCalledWith('blockNavigationPinReleaseError: ', expect.any(Error));
        expect(pins.snapshot().has(15)).toBe(true);
        cancel.mockRestore();
        unpin.mockRestore();

        expect(await first).toBe(false);
        expect(await second).toBe(true);
        expect(geometry).toHaveBeenCalledWith('b15');
        expect(vi.mocked(geometry).mock.calls.every(args => args[0] === 'b15')).toBe(true);
        expect(pins.snapshot().has(15)).toBe(false);
        h.manager.dispose();
    });

    it('keeps an empty-ID pending navigation active while custom geometry is deferred', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        const heights = new HeightMap();
        heights.bulkInit(h.ids.map(() => 120));
        const projection = customProjection(h.ids, heights);
        registerRootLayoutProjection(h.manager, projection, {
            isValidationDeferred: () => true,
        });
        h.replaceRootIds([...h.ids].reverse(), [...h.ids], ['root']);
        const pending = h.manager.scrollToBlock('');
        const anchor = (h.manager as any).pendingStructureAnchor;
        const captureAnchor = vi.spyOn(h.manager as any, 'captureCurrentStructureAnchor');
        expect(anchor).not.toBeNull();

        h.scrollContainer.scrollTop += 96;
        h.scrollContainer.dispatchEvent(new Event('scroll'));

        expect(captureAnchor).not.toHaveBeenCalled();
        expect((h.manager as any).pendingStructureAnchor).toBe(anchor);
        expect((h.manager as any).idlePrefetch.host.hasBlockNavigation).toBe(true);
        h.manager.dispose();
        expect(await pending).toBe(false);
        projection.dispose();
    });

    for (const blockId of [null, undefined]) {
        it(`keeps a ${String(blockId)}-ID pending navigation active while custom geometry is deferred`, async () => {
            const h = createHarness();
            h.manager.init(h.scrollContainer);
            await nextAnimationFrame();
            const heights = new HeightMap();
            heights.bulkInit(h.ids.map(() => 120));
            const projection = customProjection(h.ids, heights);
            registerRootLayoutProjection(h.manager, projection, {
                isValidationDeferred: () => true,
            });
            h.replaceRootIds([...h.ids].reverse(), [...h.ids], ['root']);
            const pending = h.manager.scrollToBlock(blockId as unknown as string);
            const anchor = (h.manager as any).pendingStructureAnchor;
            const captureAnchor = vi.spyOn(h.manager as any, 'captureCurrentStructureAnchor');
            expect(anchor).not.toBeNull();

            h.scrollContainer.scrollTop += 96;
            h.scrollContainer.dispatchEvent(new Event('scroll'));

            expect(captureAnchor).not.toHaveBeenCalled();
            expect((h.manager as any).pendingStructureAnchor).toBe(anchor);
            expect((h.manager as any).idlePrefetch.host.hasBlockNavigation).toBe(true);
            h.manager.dispose();
            expect(await pending).toBe(false);
            projection.dispose();
        });
    }

    it('fails closed for a missing target and settles pending navigation on dispose', async () => {
        const h = createHarness();
        const target = h.ensureRef('b12').instance.hostElement;
        (target.getBoundingClientRect as Mock).mockImplementation(() => createRect(12 * 60 - h.scrollContainer.scrollTop, 60));
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        expect(await h.manager.scrollToBlock('missing')).toBe(false);

        const pending = h.manager.scrollToBlock('b12');
        h.manager.dispose();

        expect(await pending).toBe(false);
    });

    it('fails closed when a pending navigation target disappears during a structure change', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        const pending = h.manager.scrollToBlock('b12');
        h.doc.model.getPath = (id: string) => {
            if (id === 'b12')
                throw new Error('target removed');
            return ['root', id];
        };

        expect(() => h.replaceRootIds(h.ids.filter(id => id !== 'b12'))).not.toThrow();
        expect(await pending).toBe(false);
        h.manager.dispose();
    });

    it('fails closed and releases navigation ownership when target mounting throws', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        h.vm.mountRootChild.mockImplementation(() => {
            throw new Error('mount failed');
        });

        const result = await h.manager.scrollToBlock('b12');

        expect(result).toBe(false);
        h.vm.mountRootChild.mockImplementation(h.mountRootChild);
        h.scrollContainer.scrollTop = 0;
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrame();
        expect(h.mounted.has('b12')).toBe(false);
        h.manager.dispose();
    });

    it('settles navigation when rebuilding the virtual model throws', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        (h.manager as any).blockIds = [];
        vi.spyOn((h.manager as any) as any, 'rebuildModel').mockImplementation(() => {
            throw new Error('rebuild failed');
        });

        expect(await h.manager.scrollToBlock('b12')).toBe(false);
        expect(h.doc.logger.warn).toHaveBeenCalledWith('blockNavigationError: ', expect.any(Error));
        h.manager.dispose();
    });

    it('settles and releases navigation ownership when a later geometry correction throws', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        let correctionReads = 0;
        vi.spyOn(((h.manager as any).navigation) as any, 'readBlockCenterCorrection').mockImplementation(() => {
            if (correctionReads++ === 0)
                return 0;
            throw new Error('geometry failed');
        });

        expect(await h.manager.scrollToBlock('b12')).toBe(false);
        expect(h.doc.logger.warn).toHaveBeenCalledWith('blockNavigationError: ', expect.any(Error));

        h.scrollContainer.scrollTop = 0;
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrame();
        expect(h.mounted.has('b12')).toBe(false);
        h.manager.dispose();
    });

    it('keeps a leased nested target mounted until idempotent release', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness();
        h.doc.model.getPath = (id: string) => (id === 'nested' ? ['root', 'b12', 'nested'] : ['root', id]);
        h.manager.init(h.scrollContainer);

        raf(() => {
            const release = h.manager.acquireBlockViewLease(['nested']);

            expect(h.mounted.has('b12')).toBe(true);
            expect(h.mounted.has('b11')).toBe(false);

            h.scrollContainer.dispatchEvent(new Event('scroll'));
            raf(() => {
                expect(h.mounted.has('b12')).toBe(true);

                release();
                release();
                raf(() => {
                    expect(h.mounted.has('b12')).toBe(false);
                    h.manager.dispose();
done();
                });
            });
        });
    }); });

    it('keeps a shared block mounted until every independent lease releases', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness();
        h.manager.init(h.scrollContainer);

        raf(() => {
            const releaseFirst = h.manager.acquireBlockViewLease(['b12']);
            const releaseSecond = h.manager.acquireBlockViewLease(['b12']);

            releaseFirst();
            raf(() => {
                expect(h.mounted.has('b12')).toBe(true);

                releaseSecond();
                raf(() => {
                    expect(h.mounted.has('b12')).toBe(false);
                    h.manager.dispose();
done();
                });
            });
        });
    }); });

    it('rolls back a block view lease when mounting fails partway', () => {
        const h = createHarness();
        h.vm.mountRootChild.mockImplementation((id: string) => {
            if (id === 'b7')
                throw new Error('mount failed');
            return h.mountRootChild(id);
        });

        expect(() => h.manager.acquireBlockViewLease(['b5', 'b7']))
            .toThrowError('mount failed');
        expect((h.manager as any).blockViewLeases.size).toBe(0);
        expect((h.manager as any).pins.sources.size).toBe(0);
        expect(h.mounted.size).toBe(0);

        h.vm.mountRootChild.mockImplementation(h.mountRootChild);
        const release = h.manager.acquireBlockViewLease(['b12']);
        expect(h.mounted.has('b12')).toBe(true);
        release();
        expect(h.mounted.size).toBe(0);
        h.manager.dispose();
    });

    it('activates schema keep-alive after the current mount transaction', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        h.manager.ensureViewMounted(['b12']);

        const release = h.manager.bindBlockViewRetention({
            blockId: 'b12',
            flavour: 'video',
            nodeType: BlockNodeType.void,
            schemaRetention: 'keep-alive',
        });

        expect((h.manager as any).blockViewLeases.size).toBe(0);
        await Promise.resolve();
        expect((h.manager as any).blockViewLeases.size).toBe(1);

        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrame();
        expect(h.mounted.has('b12')).toBe(true);

        release();
        await nextAnimationFrame();
        expect(h.mounted.has('b12')).toBe(false);
        h.manager.dispose();
    });

    it('lets the host force a schema keep-alive block back to virtual', async () => {
        const resolveViewRetention = vi.fn().mockName('resolveViewRetention').mockReturnValue('virtual');
        const h = createHarness(12, 20, { resolveViewRetention });
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        h.manager.ensureViewMounted(['b12']);

        h.manager.bindBlockViewRetention({
            blockId: 'b12',
            flavour: 'video',
            nodeType: BlockNodeType.void,
            schemaRetention: 'keep-alive',
        });
        await Promise.resolve();
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrame();

        expect(resolveViewRetention).toHaveBeenCalledTimes(1);

        expect(resolveViewRetention).toHaveBeenCalledWith({
            blockId: 'b12',
            flavour: 'video',
            nodeType: BlockNodeType.void,
            schemaRetention: 'keep-alive',
        });
        expect(h.mounted.has('b12')).toBe(false);
        h.manager.dispose();
    });

    it('uses schema retention when the host resolver returns undefined', async () => {
        const h = createHarness(12, 20, {
            resolveViewRetention: () => undefined,
        });
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        h.manager.ensureViewMounted(['b12']);

        const release = h.manager.bindBlockViewRetention({
            blockId: 'b12',
            flavour: 'video',
            nodeType: BlockNodeType.void,
            schemaRetention: 'keep-alive',
        });
        await Promise.resolve();
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrame();

        expect(h.mounted.has('b12')).toBe(true);
        release();
        h.manager.dispose();
    });

    it('lets the host opt a future custom block into keep-alive', async () => {
        const h = createHarness(12, 20, {
            resolveViewRetention: context => context.flavour === 'custom-player' ? 'keep-alive' : undefined,
        });
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        h.manager.ensureViewMounted(['b12']);

        const release = h.manager.bindBlockViewRetention({
            blockId: 'b12',
            flavour: 'custom-player',
            nodeType: BlockNodeType.void,
            schemaRetention: 'virtual',
        });
        await Promise.resolve();
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrame();

        expect(h.mounted.has('b12')).toBe(true);
        release();
        h.manager.dispose();
    });

    it('cancels pending keep-alive activation when the view is destroyed first', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        h.manager.ensureViewMounted(['b12']);

        const release = h.manager.bindBlockViewRetention({
            blockId: 'b12',
            flavour: 'embed',
            nodeType: BlockNodeType.void,
            schemaRetention: 'keep-alive',
        });
        release();
        await Promise.resolve();
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrame();

        expect((h.manager as any).blockViewLeases.size).toBe(0);
        expect(h.mounted.has('b12')).toBe(false);
        h.manager.dispose();
    });

    it('contains a keep-alive lease activation failure inside its microtask', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        h.manager.ensureViewMounted(['b12']);
        vi.spyOn(h.manager, 'acquireBlockViewLease').mockImplementation(() => {
            throw new Error('lease failed');
        });

        const release = h.manager.bindBlockViewRetention({
            blockId: 'b12',
            flavour: 'video',
            nodeType: BlockNodeType.void,
            schemaRetention: 'keep-alive',
        });
        await Promise.resolve();

        expect(h.doc.logger.warn).toHaveBeenCalledWith('blockViewRetentionLeaseError: ', expect.any(Error));
        release();
        h.manager.dispose();
    });

    it('contains a keep-alive lease release failure inside view destruction', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        h.manager.ensureViewMounted(['b12']);
        vi.spyOn(h.manager, 'acquireBlockViewLease').mockReturnValue(() => {
            throw new Error('release failed');
        });

        const release = h.manager.bindBlockViewRetention({
            blockId: 'b12',
            flavour: 'video',
            nodeType: BlockNodeType.void,
            schemaRetention: 'keep-alive',
        });
        await Promise.resolve();

        expect(() => release()).not.toThrow();
        expect(h.doc.logger.warn).toHaveBeenCalledWith('blockViewRetentionLeaseReleaseError: ', expect.any(Error));
        h.manager.dispose();
    });

    it('falls back to schema retention when the host resolver fails', async () => {
        const h = createHarness(12, 20, {
            resolveViewRetention: () => {
                throw new Error('resolver failed');
            },
        });
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        h.manager.ensureViewMounted(['b12']);

        const release = h.manager.bindBlockViewRetention({
            blockId: 'b12',
            flavour: 'video',
            nodeType: BlockNodeType.void,
            schemaRetention: 'keep-alive',
        });
        await Promise.resolve();

        expect(h.doc.logger.warn).toHaveBeenCalled();
        expect(h.mounted.has('b12')).toBe(true);
        release();
        h.manager.dispose();
    });

    it('aggregates long-lived block leases into one pin-registry source', () => {
        const h = createHarness();

        const releaseFirst = h.manager.acquireBlockViewLease(['b12']);
        const releaseSecond = h.manager.acquireBlockViewLease(['b15']);

        expect((h.manager as any).pins.sources.size).toBe(1);
        expect([...(h.manager as any).pins.snapshot()]).toEqual([12, 15]);

        releaseFirst();
        expect((h.manager as any).pins.sources.size).toBe(1);
        expect([...(h.manager as any).pins.snapshot()]).toEqual([15]);

        releaseSecond();
        expect((h.manager as any).pins.sources.size).toBe(0);
        h.manager.dispose();
    });

    it('makes an outstanding block lease release inert after manager disposal', () => {
        const h = createHarness();
        const release = h.manager.acquireBlockViewLease(['b12']);

        expect(h.mounted.has('b12')).toBe(true);
        h.manager.dispose();
        h.vm.retainRootChild.mockClear();

        release();
        release();

        expect(h.vm.retainRootChild).not.toHaveBeenCalled();
    });

    it('re-resolves active block leases after root ownership changes', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness();
        let ownerId = 'b12';
        h.doc.model.getPath = (id: string) => (id === 'nested' ? ['root', ownerId, 'nested'] : ['root', id]);
        h.manager.init(h.scrollContainer);

        raf(() => {
            const release = h.manager.acquireBlockViewLease(['nested']);
            expect(h.mounted.has('b12')).toBe(true);

            ownerId = 'b15';
            h.replaceRootIds(['inserted', ...h.ids]);
            expect(h.mounted.has('b15')).toBe(true);

            raf(() => {
                expect(h.mounted.has('b12')).toBe(false);
                expect(h.mounted.has('b15')).toBe(true);

                release();
                raf(() => {
                    expect(h.mounted.has('b15')).toBe(false);
                    h.manager.dispose();
done();
                });
            });
        });
    }); });

    it('re-resolves a nested lease when only its root owner changes', async () => {
        const h = createHarness();
        let ownerId = 'b12';
        h.doc.model.getPath = (id: string) => (id === 'nested' ? ['root', ownerId, 'nested'] : ['root', id]);
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        const release = h.manager.acquireBlockViewLease(['nested']);
        expect(h.mounted.has('b12')).toBe(true);

        ownerId = 'b15';
        h.structureChange$.next({});
        expect(h.mounted.has('b15')).toBe(true);
        await nextAnimationFrame();

        expect(h.mounted.has('b12')).toBe(false);
        expect(h.mounted.has('b15')).toBe(true);
        release();
        h.manager.dispose();
    });

    it('re-resolves nested selection and projection pins when only their root owner changes', async () => {
        const h = createHarness();
        let ownerId = 'b12';
        h.doc.model.getPath = (id: string) => (id === 'nested' ? ['root', ownerId, 'nested'] : ['root', id]);
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        h.selection$.next({
            toJSON: () => ({
                anchor: { blockId: 'nested', type: 'text', offset: 1 },
                head: { blockId: 'nested', type: 'text', offset: 1 },
            }),
        });
        h.adapter().ensureMounted(['nested'], new AbortController().signal);
        await nextAnimationFrame();
        expect(h.mounted.has('b12')).toBe(true);

        ownerId = 'b15';
        h.structureChange$.next({});
        await nextAnimationFrame();

        expect(h.mounted.has('b12')).toBe(false);
        expect(h.mounted.has('b15')).toBe(true);
        h.manager.dispose();
    });

    it('ignores a deleted leased ID before its component destroy hook releases', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        const release = h.manager.acquireBlockViewLease(['b12']);
        h.doc.model.getPath = (id: string) => {
            if (id === 'b12')
                throw new Error('block deleted');
            return ['root', id];
        };

        expect(() => h.structureChange$.next({})).not.toThrow();
        await nextAnimationFrame();
        expect(h.mounted.has('b12')).toBe(false);

        release();
        h.manager.dispose();
    });

    it('pins only the endpoint root render units of an active selection while scrolling', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness();
        h.manager.init(h.scrollContainer);

        raf(() => {
            h.selection$.next({
                toJSON: () => ({
                    anchor: { blockId: 'b12', type: 'text', offset: 2 },
                    head: { blockId: 'b3', type: 'text', offset: 1 },
                }),
            });

            raf(() => {
                expect(h.mounted.has('b3')).toBe(true);
                expect(h.mounted.has('b12')).toBe(true);
                expect(h.ids.slice(7, 12).every((id) => !h.mounted.has(id))).toBe(true);
                h.scrollContainer.dispatchEvent(new Event('scroll'));

                raf(() => {
                    expect(h.mounted.has('b3')).toBe(true);
                    expect(h.mounted.has('b12')).toBe(true);
                    expect(h.ids.slice(7, 12).every((id) => !h.mounted.has(id))).toBe(true);
                    h.selection$.next({
                        toJSON: () => ({
                            anchor: { blockId: 'b3', type: 'text', offset: 1 },
                            head: { blockId: 'b3', type: 'text', offset: 1 },
                        }),
                    });

                    raf(() => {
                        expect(h.mounted.has('b3')).toBe(true);
                        expect(h.mounted.has('b12')).toBe(false);
                        h.manager.dispose();
done();
                    });
                });
            });
        });
    }); });

    it('pins the endpoint units of a half-open root boundary selection', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness();
        h.manager.init(h.scrollContainer);

        raf(() => {
            h.selection$.next({
                toJSON: () => ({
                    anchor: { blockId: 'root', type: 'boundary', index: 13 },
                    head: { blockId: 'root', type: 'boundary', index: 3 },
                    commonParent: 'root',
                }),
            });

            raf(() => {
                expect(h.mounted.has('b3')).toBe(true);
                expect(h.mounted.has('b12')).toBe(true);
                expect(h.ids.slice(7, 12).every((id) => !h.mounted.has(id))).toBe(true);
                expect(h.mounted.has('b13')).toBe(false);
                h.scrollContainer.scrollTop = 720;
                h.scrollContainer.dispatchEvent(new Event('scroll'));

                raf(() => {
                    expect(h.mounted.has('b3')).toBe(true);
                    expect(h.mounted.has('b12')).toBe(true);
                    h.manager.dispose();
done();
                });
            });
        });
    }); });

    it('pins the root units adjacent to a boundary and a block endpoint', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness();
        h.manager.init(h.scrollContainer);

        raf(() => {
            h.selection$.next({
                toJSON: () => ({
                    anchor: { blockId: 'root', type: 'boundary', index: 3 },
                    head: { blockId: 'b12', type: 'text', offset: 1 },
                    commonParent: 'root',
                }),
            });

            raf(() => {
                expect(h.mounted.has('b3')).toBe(true);
                expect(h.mounted.has('b12')).toBe(true);
                expect(h.ids.slice(7, 12).every((id) => !h.mounted.has(id))).toBe(true);
                expect(h.mounted.has('b13')).toBe(false);
                h.manager.dispose();
done();
            });
        });
    }); });

    it('pins the nearest root unit for a collapsed root boundary', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness();
        h.manager.init(h.scrollContainer);

        raf(() => {
            h.selection$.next({
                toJSON: () => ({
                    anchor: { blockId: 'root', type: 'boundary', index: 12 },
                    head: { blockId: 'root', type: 'boundary', index: 12 },
                    commonParent: 'root',
                }),
            });

            raf(() => {
                expect(h.mounted.has('b12')).toBe(true);
                h.selection$.next({
                    toJSON: () => ({
                        anchor: { blockId: 'root', type: 'boundary', index: h.ids.length },
                        head: { blockId: 'root', type: 'boundary', index: h.ids.length },
                        commonParent: 'root',
                    }),
                });

                raf(() => {
                    expect(h.mounted.has('b19')).toBe(true);
                    h.manager.dispose();
done();
                });
            });
        });
    }); });

    it('keeps only the first and last root units pinned for a full-document selection', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness();
        h.manager.init(h.scrollContainer);

        raf(() => {
            h.selection$.next({
                toJSON: () => ({
                    anchor: { blockId: 'root', type: 'boundary', index: 0 },
                    head: { blockId: 'root', type: 'boundary', index: h.ids.length },
                    commonParent: 'root',
                }),
            });

            raf(() => {
                expect(h.mounted.has('b0')).toBe(true);
                expect(h.mounted.has('b19')).toBe(true);
                expect(h.ids.slice(7, 19).every((id) => !h.mounted.has(id))).toBe(true);

                h.scrollContainer.scrollTop = 480;
                h.scrollContainer.dispatchEvent(new Event('scroll'));
                raf(() => {
                    expect(h.mounted.has('b0')).toBe(true);
                    expect(h.mounted.has('b19')).toBe(true);
                    expect(h.mounted.has('b10')).toBe(true);
                    expect(h.mounted.has('b5')).toBe(false);
                    h.manager.dispose();
done();
                });
            });
        });
    }); });

    it('pins only the containing root unit for a nested boundary selection', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness();
        h.doc.model.getPath = (id: string) => id === 'nested-container'
            ? ['root', 'b12', 'nested-container']
            : ['root', id];
        h.manager.init(h.scrollContainer);

        raf(() => {
            h.selection$.next({
                toJSON: () => ({
                    anchor: { blockId: 'nested-container', type: 'boundary', index: 0 },
                    head: { blockId: 'nested-container', type: 'boundary', index: 3 },
                    commonParent: 'nested-container',
                }),
            });

            raf(() => {
                expect(h.mounted.has('b12')).toBe(true);
                expect(h.mounted.has('b11')).toBe(false);
                expect(h.mounted.has('b13')).toBe(false);
                h.manager.dispose();
done();
            });
        });
    }); });

    it('keeps the visible root child at the same viewport offset after blocks are inserted above it', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness();
        h.scrollContainer.scrollTop = 480;
        h.manager.init(h.scrollContainer);

        raf(() => {
            expect(h.mounted.has('b10')).toBe(true);
            h.replaceRootIds(['inserted', ...h.ids]);

            raf(() => {
                expect(h.scrollContainer.scrollTop).toBe(528);
                expect(h.vm.get('b10').instance.hostElement.getBoundingClientRect().top).toBe(0);
                h.manager.dispose();
done();
            });
        });
    }); });

    it('keeps the visible root child stable when blocks above it are removed', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness();
        h.scrollContainer.scrollTop = 480;
        h.manager.init(h.scrollContainer);

        raf(() => {
            h.replaceRootIds(h.ids.slice(2));

            raf(() => {
                expect(h.scrollContainer.scrollTop).toBe(384);
                expect(h.vm.get('b10').instance.hostElement.getBoundingClientRect().top).toBe(0);
                h.manager.dispose();
done();
            });
        });
    }); });

    it('preserves the original anchor across multiple root transactions in one frame', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness();
        h.scrollContainer.scrollTop = 480;
        h.manager.init(h.scrollContainer);

        raf(() => {
            h.replaceRootIds(['inserted-1', ...h.ids]);
            h.replaceRootIds(['inserted-2', ...h.ids]);

            raf(() => {
                expect(h.scrollContainer.scrollTop).toBe(576);
                expect(h.vm.get('b10').instance.hostElement.getBoundingClientRect().top).toBe(0);
                h.manager.dispose();
done();
            });
        });
    }); });

    it('remaps an active selection pin by block ID after the root order changes', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness();
        h.manager.init(h.scrollContainer);

        raf(() => {
            h.selection$.next({
                toJSON: () => ({
                    anchor: { blockId: 'b12', type: 'text', offset: 0 },
                    head: { blockId: 'b16', type: 'text', offset: 0 },
                }),
            });

            raf(() => {
                expect(h.mounted.has('b12')).toBe(true);
                expect(h.mounted.has('b14')).toBe(false);
                expect(h.mounted.has('b16')).toBe(true);
                h.replaceRootIds(['inserted', ...h.ids]);

                raf(() => {
                    expect(h.mounted.has('b12')).toBe(true);
                    expect(h.mounted.has('b14')).toBe(false);
                    expect(h.mounted.has('b16')).toBe(true);
                    h.manager.dispose();
done();
                });
            });
        });
    }); });

    it('holds every root view for an exact full-document consumer and releases it', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness();
        h.manager.init(h.scrollContainer);

        raf(() => {
            const release = h.manager.acquireFullDocumentViewLease();
            expect(h.ids.every((id) => h.mounted.has(id))).toBe(true);

            h.scrollContainer.dispatchEvent(new Event('scroll'));
            raf(() => {
                expect(h.ids.every((id) => h.mounted.has(id))).toBe(true);
                release();

                raf(() => {
                    expect([...h.mounted]).toEqual(h.ids.slice(0, 7));
                    h.manager.dispose();
done();
                });
            });
        });
    }); });

    it('mounts root blocks inserted while a full-document lease is active', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness();
        h.manager.init(h.scrollContainer);

        raf(() => {
            const release = h.manager.acquireFullDocumentViewLease();
            h.replaceRootIds([...h.ids, 'inserted']);

            expect(h.mounted.has('inserted')).toBe(true);
            release();
            h.manager.dispose();
done();
        });
    }); });

    it('rolls back a full-document lease when mounting fails partway', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        h.vm.mountRootChild.mockImplementation((id: string) => {
            if (id === 'b7')
                throw new Error('mount failed');
            return h.mountRootChild(id);
        });

        expect(() => h.manager.acquireFullDocumentViewLease()).toThrowError('mount failed');
        expect((h.manager as any).fullDocumentViewLeaseCount).toBe(0);

        h.vm.mountRootChild.mockImplementation(h.mountRootChild);
        await nextAnimationFrame();
        expect([...h.mounted]).toEqual(h.ids.slice(0, 7));

        const release = h.manager.acquireFullDocumentViewLease();
        expect(h.ids.every(id => h.mounted.has(id))).toBe(true);
        release();
        h.manager.dispose();
    });

    it('can acquire exact full-document views before scroll initialization', () => {
        const h = createHarness();

        const release = h.manager.acquireFullDocumentViewLease();

        expect(h.ids.every((id) => h.mounted.has(id))).toBe(true);
        release();
        expect(h.mounted.size).toBe(0);
        h.manager.dispose();
    });

    it('makes an outstanding full-document lease release inert after manager disposal', () => {
        const h = createHarness();
        const release = h.manager.acquireFullDocumentViewLease();

        expect(h.ids.every((id) => h.mounted.has(id))).toBe(true);
        h.manager.dispose();
        h.vm.retainRootChild.mockClear();

        release();
        release();

        expect(h.vm.retainRootChild).not.toHaveBeenCalled();
    });

    it('bounds retained component subtrees while scrolling', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness(2);
        h.manager.init(h.scrollContainer);

        raf(() => {
            h.scrollContainer.scrollTop = 480;
            h.scrollContainer.dispatchEvent(new Event('scroll'));

            raf(() => {
                expect(h.vm.destroyRetainedRootChild).toHaveBeenCalledTimes(5);
                expect(h.refs.has('b0')).toBe(false);
                expect(h.refs.has('b1')).toBe(false);
                expect(h.refs.has('b2')).toBe(false);
                expect(h.refs.has('b3')).toBe(false);
                expect(h.refs.has('b4')).toBe(false);
                expect(h.refs.has('b5')).toBe(true);
                expect(h.refs.has('b6')).toBe(true);
                h.manager.dispose();
done();
            });
        });
    }); });

    it('evicts offscreen views created by a local command outside the manager', async () => { await new Promise<void>((done, reject) => { const raf = (cb: FrameRequestCallback) => requestAnimationFrame(ts => { try { cb(ts); } catch (err) { reject(err); } });
        const h = createHarness(2);
        h.manager.init(h.scrollContainer);

        raf(() => {
            h.ensureRef('b12');
            h.ensureRef('b13');
            h.ensureRef('b14');
            h.scrollContainer.dispatchEvent(new Event('scroll'));

            raf(() => {
                expect(h.refs.has('b12')).toBe(false);
                expect(h.refs.has('b13')).toBe(true);
                expect(h.refs.has('b14')).toBe(true);
                h.manager.dispose();
done();
            });
        });
    }); });

    it('publishes changedRootIds diffs and expands visible multi-endpoint ensureViewMounted spans without mounting offscreen blocks', async () => {
        const h = createHarness(12, 30);
        const changes: Array<{
            mountedRootIds: readonly string[];
            changedRootIds?: readonly string[];
        }> = [];
        h.manager.viewChange$.subscribe(change => changes.push(change));
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        changes.length = 0;
        (h.manager as any).retainRootView('b1');
        (h.manager as any).retainRootView('b2');
        (h.manager as any).publishViewChange();
        expect(changes.at(-1)?.changedRootIds).toEqual(['b1', 'b2']);

        changes.length = 0;
        h.manager.ensureViewMounted(['b0', 'b2']);
        expect(h.mounted.has('b0')).toBe(true);
        expect(h.mounted.has('b1')).toBe(true);
        expect(h.mounted.has('b2')).toBe(true);
        expect(changes.at(-1)?.changedRootIds).toEqual(['b1', 'b2']);

        // Spanning into an offscreen endpoint must not mount intermediate offscreen blocks.
        changes.length = 0;
        h.manager.ensureViewMounted(['b0', 'b29']);
        expect(h.mounted.has('b29')).toBe(true);
        expect(h.mounted.has('b20')).toBe(false);
        expect(changes.at(-1)?.changedRootIds).toEqual(['b29']);
        h.manager.dispose();
    });

    it('does not scroll downward onto b1 when replacing the leading root block b0', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        expect(h.scrollContainer.scrollTop).toBe(0);
        const nextIds = ['b0-todo', ...h.ids.slice(1)];
        h.replaceRootIds(nextIds, ['b0-todo'], ['root']);
        await nextAnimationFrame();

        expect(h.scrollContainer.scrollTop).toBe(0);
        expect((h.manager as any).pendingStructureAnchor).toBeNull();
        h.manager.dispose();
    });

    it('anchors to the surviving block above with its own offset when replacing the viewport-top anchor block', async () => {
        const h = createHarness();
        const model = configureModelEstimateHarness(h, 48);
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        h.scrollContainer.scrollTop = 240;
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrame();

        model.estimates.set('b5-code', 160);
        const nextIds = [...h.ids.slice(0, 5), 'b5-code', ...h.ids.slice(6)];
        h.replaceRootIds(nextIds, ['b5-code'], ['root']);

        expect((h.manager as any).pendingStructureAnchor).toEqual({
            blockId: 'b4',
            relativeOffset: -48,
        });

        const b5CodeHost = h.ensureRef('b5-code').instance.hostElement;
        (b5CodeHost.getBoundingClientRect as Mock).mockImplementation(() => createRect(5 * 48 - h.scrollContainer.scrollTop, 160));
        await nextAnimationFrame();

        expect(h.scrollContainer.scrollTop).toBe(240);
        h.manager.dispose();
        model.contentChange$.complete();
    });

    it('ignores detached retained hosts when capturing or restoring structure anchors', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        h.scrollContainer.scrollTop = 240;
        h.scrollContainer.dispatchEvent(new Event('scroll'));
        await nextAnimationFrame();

        const retainedRef = h.ensureRef('b5');
        (retainedRef.instance.hostElement.getBoundingClientRect as Mock).mockReturnValue(createRect(0, 0));
        h.vm.retainRootChild('b5');

        const snapshot = (h.manager as any).captureCurrentStructureAnchor();
        expect(snapshot).toEqual({ blockId: 'b5', relativeOffset: 0 });
        h.manager.dispose();
    });

    it('preserves leading root container offset when capturing an unmounted top anchor at scrollTop 0', async () => {
        const h = createHarness();
        const leadingOffset = 49;
        const rootContainer = h.doc.root.childrenRenderRef.containerElement;
        (rootContainer.getBoundingClientRect as Mock).mockImplementation(() => createRect(leadingOffset - h.scrollContainer.scrollTop, h.ids.length * 48));
        h.ids.forEach((id, index) => {
            const host = h.ensureRef(id).instance.hostElement;
            (host.getBoundingClientRect as Mock).mockImplementation(() => createRect(leadingOffset + index * 48 - h.scrollContainer.scrollTop, 48));
        });

        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();
        expect(h.scrollContainer.scrollTop).toBe(0);

        const b0TodoHost = h.ensureRef('b0-todo').instance.hostElement;
        (b0TodoHost.getBoundingClientRect as Mock).mockImplementation(() => createRect(leadingOffset - h.scrollContainer.scrollTop, 48));
        const b1TodoHost = h.ensureRef('b1-todo').instance.hostElement;
        (b1TodoHost.getBoundingClientRect as Mock).mockImplementation(() => createRect(leadingOffset + 48 - h.scrollContainer.scrollTop, 48));

        // Compound multi-block replacement starting at index 0: first step clears
        // the leading anchor; second step must keep that leading-replacement
        // suppression instead of latching onto the still-unmounted b0-todo.
        rootContainer.style.paddingTop = '48px';
        (rootContainer.getBoundingClientRect as Mock).mockImplementation(() => createRect(1 - h.scrollContainer.scrollTop, h.ids.length * 48));
        const unmountedCapture = (h.manager as any).getProjectedAnchorVisualOffset(0);
        expect(unmountedCapture).toBe(leadingOffset);

        const step1Ids = ['b0-todo', ...h.ids.slice(1)];
        h.replaceRootIds(step1Ids);
        const step2Ids = ['b0-todo', 'b1-todo', ...h.ids.slice(2)];
        h.replaceRootIds(step2Ids);

        expect((h.manager as any).pendingStructureAnchor).toBeNull();

        await nextAnimationFrame();
        expect(h.scrollContainer.scrollTop).toBe(0);
        h.manager.dispose();
    });

    it('synchronously mounts replacements for mounted root slots without mounting offscreen replacements', async () => {
        const h = createHarness();
        h.manager.init(h.scrollContainer);
        await nextAnimationFrame();

        expect(h.vm.isMounted('b0')).toBe(true);
        expect(h.vm.isMounted('b35')).toBe(false);

        const nextIds = [...h.ids];
        nextIds[0] = 'b0-todo';
        nextIds[35] = 'b35-todo';
        h.replaceRootIds(nextIds, ['b0-todo', 'b35-todo'], ['root']);

        expect(h.vm.isMounted('b0-todo')).toBe(true);
        expect(h.vm.isMounted('b35-todo')).toBe(false);
        h.manager.dispose();
    });
});

function customProjection(blockIds: readonly string[] | (() => readonly string[]), heights: HeightMap): ContinuousLayoutProjection & {
    readonly blockIds: readonly string[];
} {
    const projection = new ContinuousLayoutProjection(heights) as ContinuousLayoutProjection & {
        readonly blockIds: readonly string[];
    };
    Object.defineProperty(projection, 'blockIds', {
        configurable: true,
        get: () => typeof blockIds === 'function' ? blockIds() : blockIds,
    });
    return projection;
}

function createRect(top: number, height: number): DOMRect {
    return {
        top,
        bottom: top + height,
        left: 0,
        right: 100,
        width: 100,
        height,
        x: 0,
        y: top,
        toJSON: () => ({}),
    } as DOMRect;
}

function centerY(rect: DOMRect): number {
    return rect.top + rect.height / 2;
}

function nextAnimationFrame(): Promise<void> {
    return new Promise(resolve => requestAnimationFrame(() => resolve()));
}

async function nextAnimationFrames(count: number): Promise<void> {
    for (let index = 0; index < count; index++)
        await nextAnimationFrame();
}
