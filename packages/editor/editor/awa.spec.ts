import type { Mock } from "vitest";
import { BehaviorSubject, Subject } from 'rxjs';
import { BlockCraftAwareness } from './awa';
import { setZoomRectCapabilitiesForTest } from '../framework/utils/visual-rect';
import { ISelectionJSON } from '../framework';

class AwarenessHarness {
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

describe('BlockCraftAwareness cursor view reconciliation', () => {
    it('defers virtual window reads until a pre-init document finishes initialization', () => {
        const selectionChange$ = new Subject<any>();
        const onTextUpdate$ = new Subject<any>();
        const onDestroy$ = new Subject<void>();
        const viewChange$ = new Subject<{
            mountedRootIds: readonly string[];
        }>();
        const structureChange$ = new Subject<void>();
        const afterInitCallbacks: Array<(root: any) => void> = [];
        const scrollContainer = document.createElement('div');
        const rootHost = document.createElement('div');
        scrollContainer.appendChild(rootHost);
        document.body.appendChild(scrollContainer);

        let initialized = false;
        let mountedRootIds: readonly string[] = [];
        const getMountedRootChildIds = vi.fn().mockName('getMountedRootChildIds').mockImplementation(() => {
            if (!initialized)
                throw new Error('Doc not init yet');
            return [...mountedRootIds];
        });
        const editableBlock = {
            id: 'a-child',
            textLength: 2,
            runtime: { textLength: 2 },
        };
        const createSelection = vi.fn().mockName('createSelection').mockReturnValue({
            start: { blockId: 'a-child', type: 'text', offset: 2, block: editableBlock },
            end: { blockId: 'a-child', type: 'text', offset: 2, block: editableBlock },
            firstBlockId: 'a-child',
            lastBlockId: 'a-child',
            isInSameBlock: true,
            contains: (blockId: string) => blockId === 'a' || blockId === 'a-child',
        });
        const createFakeRange = vi.fn().mockName('createFakeRange').mockImplementation(() => {
            const overlay = document.createElement('span');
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
            get isInitialized() {
                return initialized;
            },
            selection: { selectionChange$, createSelection, createFakeRange },
            crud: { onTextUpdate$ },
            onDestroy$,
            afterInit: (callback: (root: any) => void) => afterInitCallbacks.push(callback),
            scrollContainer,
            config: {},
            virtualization: { enabled: true, viewChange$ },
            vm: {
                getMountedRootChildIds,
                isMounted: (id: string) => id === 'a-child' && mountedRootIds.includes('a'),
            },
            model: {
                structureChange$,
                getTextLength: () => 2,
                getPath: (id: string) => {
                    if (id === 'a' || id === 'a-child')
                        return ['root', 'a', ...(id === 'a-child' ? ['a-child'] : [])];
                    return null;
                },
            },
            getBlockById: () => editableBlock,
            isEditable: () => true,
            queryBlocksBetween: vi.fn().mockName('queryBlocksBetween').mockReturnValue([]),
            logger: { warn: vi.fn().mockName('warn') },
        };
        const awareness = new AwarenessHarness();
        let manager: BlockCraftAwareness | null = null;

        try {
            expect(() => {
                manager = new BlockCraftAwareness(doc as any, awareness as any);
            }).not.toThrow();
            expect(getMountedRootChildIds).not.toHaveBeenCalled();

            manager!.setLocalUser({ id: 'local', name: 'Local' });
            const cursor: ISelectionJSON = {
                anchor: { blockId: 'a-child', type: 'text', offset: 2 },
                head: { blockId: 'a-child', type: 'text', offset: 2 },
                commonParent: 'a-child',
            };
            awareness.states.set(7, {
                user: { id: 'remote', name: 'Remote' },
                cursor,
            });
            awareness.emitChange({ added: [7], updated: [], removed: [] });
            expect(createSelection).not.toHaveBeenCalled();

            initialized = true;
            afterInitCallbacks.forEach(callback => callback({ hostElement: rootHost }));
            expect(createSelection).toHaveBeenCalledTimes(1);
            expect(createFakeRange).not.toHaveBeenCalled();

            mountedRootIds = ['a'];
            viewChange$.next({ mountedRootIds });
            expect(createFakeRange).toHaveBeenCalledTimes(1);
        }
        finally {
            const managerToDestroy = manager as BlockCraftAwareness | null;
            managerToDestroy?.destroy();
            scrollContainer.remove();
            selectionChange$.complete();
            onTextUpdate$.complete();
            onDestroy$.complete();
            viewChange$.complete();
            structureChange$.complete();
        }
    });

    it('rebuilds a related remote cursor only when an inline rerender detached it', async () => {
        const selectionChange$ = new Subject<any>();
        const onTextUpdate$ = new Subject<any>();
        const onDestroy$ = new Subject<void>();
        const overlays: HTMLElement[] = [];
        const renderedSelections: ISelectionJSON[] = [];
        const caretRectSpies: Mock[] = [];
        let textLength = 3;
        const scrollContainer = document.createElement('div');
        scrollContainer.style.position = 'relative';
        scrollContainer.style.overflow = 'auto';
        const rootHost = document.createElement('div');
        rootHost.setAttribute('data-blockcraft-root', 'true');
        rootHost.style.position = 'relative';
        Object.defineProperty(scrollContainer, 'clientWidth', { configurable: true, value: 300 });
        Object.defineProperty(scrollContainer, 'clientHeight', { configurable: true, value: 200 });
        const scrollRectSpy = vi.spyOn(scrollContainer, 'getBoundingClientRect').mockReturnValue({
            left: 10,
            top: 20,
            right: 310,
            bottom: 220,
            width: 300,
            height: 200,
        } as DOMRect);
        const clippedBlock = document.createElement('div');
        clippedBlock.style.position = 'relative';
        clippedBlock.style.overflow = 'hidden';
        rootHost.appendChild(clippedBlock);
        scrollContainer.appendChild(rootHost);
        document.body.appendChild(scrollContainer);
        const editableBlock = {
            id: 'p1',
            get textLength() {
                return textLength;
            },
            runtime: {
                get textLength() {
                    return textLength;
                },
            },
        };
        const createSelection = vi.fn().mockName('createSelection').mockImplementation((selection: ISelectionJSON) => ({
            ...selection,
            start: { ...selection.anchor, block: editableBlock },
            end: { ...selection.head, block: editableBlock },
            firstBlockId: 'p1',
            lastBlockId: 'p1',
            isInSameBlock: true,
        }));
        const createFakeRange = vi.fn().mockName('createFakeRange').mockImplementation((selection: any) => {
            renderedSelections.push(selection);
            const overlay = document.createElement('span');
            const caret = document.createElement('span');
            overlay.appendChild(caret);
            clippedBlock.appendChild(overlay);
            const caretRectSpy = vi.spyOn(caret, 'getBoundingClientRect').mockReturnValue({
                left: 50,
                top: 60,
                right: 52,
                bottom: 78,
                width: 2,
                height: 18,
            } as DOMRect);
            caretRectSpies.push(caretRectSpy);
            overlays.push(overlay);
            return {
                fakeSpans: [overlay],
                get hasLostRenderedSpans() {
                    return !overlay.isConnected;
                },
                destroy: () => overlay.remove(),
            };
        });
        const doc = {
            selection: { selectionChange$, createSelection, createFakeRange },
            crud: { onTextUpdate$ },
            onDestroy$,
            afterInit: (callback: (root: any) => void) => callback({ hostElement: rootHost }),
            onDestroy: (callback: () => void) => onDestroy$.subscribe(callback),
            scrollContainer: null,
            config: {},
            model: {
                getTextLength: () => textLength,
            },
            getBlockById: () => editableBlock,
            isEditable: () => true,
            queryBlocksBetween: vi.fn().mockName('queryBlocksBetween').mockReturnValue([]),
            logger: { warn: vi.fn().mockName('warn') },
        };
        const awareness = new AwarenessHarness();
        const manager = new BlockCraftAwareness(doc as any, awareness as any);
        manager.setLocalUser({ id: 'local', name: 'Local' });

        const cursor: ISelectionJSON = {
            anchor: { blockId: 'p1', type: 'text', offset: 2 },
            head: { blockId: 'p1', type: 'text', offset: 2 },
            commonParent: 'p1',
        };
        awareness.states.set(7, {
            user: { id: 'remote', name: 'Remote' },
            cursor,
        });
        awareness.emitChange({ added: [7], updated: [], removed: [] });
        expect(createFakeRange).toHaveBeenCalledTimes(1);
        const labelLayer = document.body.querySelector<HTMLElement>('[data-blockcraft-cursor-label-layer="true"]');
        const label = labelLayer?.querySelector('.blockcraft-cursor-tag') as HTMLElement | null;
        expect(labelLayer).not.toBeNull();
        expect(label).not.toBeNull();
        expect(clippedBlock.contains(label)).toBe(false);
        expect(labelLayer!.contains(label)).toBe(true);
        expect(label!.style.left).toBe('40px');
        expect(label!.style.top).toBe('40px');
        expect(labelLayer!.style.left).toBe('10px');
        expect(labelLayer!.style.top).toBe('20px');
        expect(labelLayer!.style.width).toBe('300px');
        expect(labelLayer!.style.height).toBe('200px');

        const readsBeforeScroll = vi.mocked(caretRectSpies[0]).mock.calls.length;
        const boundaryReadsBeforeScroll = vi.mocked(scrollRectSpy).mock.calls.length;
        scrollContainer.dispatchEvent(new Event('scroll'));
        scrollContainer.dispatchEvent(new Event('scroll'));
        scrollContainer.dispatchEvent(new Event('scroll'));
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        expect(vi.mocked(caretRectSpies[0]).mock.calls.length).toBe(readsBeforeScroll + 1);
        expect(vi.mocked(scrollRectSpy).mock.calls.length).toBe(boundaryReadsBeforeScroll);

        onTextUpdate$.next({ transactions: [{ block: { id: 'p1' } }] });
        await Promise.resolve();
        expect(createFakeRange).toHaveBeenCalledTimes(1);

        overlays[0].remove();
        textLength = 1;
        onTextUpdate$.next({ transactions: [{ block: { id: 'other' } }] });
        await Promise.resolve();
        expect(createFakeRange).toHaveBeenCalledTimes(1);

        onTextUpdate$.next({ transactions: [{ block: { id: 'p1' } }] });
        await Promise.resolve();
        expect(createFakeRange).toHaveBeenCalledTimes(2);
        expect(renderedSelections[1].anchor).toEqual({ blockId: 'p1', type: 'text', offset: 1 });
        expect(renderedSelections[1].head).toEqual({ blockId: 'p1', type: 'text', offset: 1 });
        expect(doc.logger.warn).not.toHaveBeenCalled();
        expect(overlays[1].isConnected).toBe(true);

        onDestroy$.next();
        expect(document.body.querySelector('[data-blockcraft-cursor-label-layer="true"]')).toBeNull();
        overlays.forEach(overlay => overlay.remove());
        scrollContainer.remove();
        selectionChange$.complete();
        onTextUpdate$.complete();
        onDestroy$.complete();
    });

    it('defers an unmappable cross-block cursor and retries after view sync', async () => {
        const selectionChange$ = new Subject<any>();
        const onTextUpdate$ = new Subject<any>();
        const onDestroy$ = new Subject<void>();
        const rootHost = document.createElement('div');
        document.body.appendChild(rootHost);
        let renderedTextLength = 9;
        const blocks: Record<string, any> = {
            p1: {
                id: 'p1',
                textLength: 11,
                runtime: {
                    get textLength() {
                        return renderedTextLength;
                    },
                },
            },
            p2: {
                id: 'p2',
                textLength: 5,
                runtime: { textLength: 5 },
            },
        };
        const normalizedSelection = {
            start: { blockId: 'p1', type: 'text', offset: 2, block: blocks['p1'] },
            end: { blockId: 'p2', type: 'text', offset: 3, block: blocks['p2'] },
            firstBlockId: 'p1',
            lastBlockId: 'p2',
            isInSameBlock: false,
        };
        const createSelection = vi.fn().mockName('createSelection').mockReturnValue(normalizedSelection);
        const createFakeRange = vi.fn().mockName('createFakeRange').mockImplementation((selection: any) => {
            expect(selection).toBe(normalizedSelection);
            const overlay = document.createElement('span');
            overlay.appendChild(document.createElement('span'));
            rootHost.appendChild(overlay);
            return {
                fakeSpans: [overlay],
                hasLostRenderedSpans: false,
                destroy: () => overlay.remove(),
            };
        });
        const doc = {
            selection: { selectionChange$, createSelection, createFakeRange },
            crud: { onTextUpdate$ },
            onDestroy$,
            afterInit: (callback: (root: any) => void) => callback({ hostElement: rootHost }),
            scrollContainer: null,
            config: {},
            model: {
                getTextLength: (id: string) => blocks[id].textLength,
            },
            getBlockById: (id: string) => blocks[id],
            isEditable: () => true,
            queryBlocksBetween: vi.fn().mockName('queryBlocksBetween').mockReturnValue([]),
            logger: { warn: vi.fn().mockName('warn') },
        };
        const awareness = new AwarenessHarness();
        const manager = new BlockCraftAwareness(doc as any, awareness as any);
        manager.setLocalUser({ id: 'local', name: 'Local' });

        try {
            const cursor: ISelectionJSON = {
                anchor: { blockId: 'p1', type: 'text', offset: 2 },
                head: { blockId: 'p2', type: 'text', offset: 3 },
                commonParent: 'root',
            };
            awareness.states.set(7, {
                user: { id: 'remote', name: 'Remote' },
                cursor,
            });
            awareness.emitChange({ added: [7], updated: [], removed: [] });

            expect(createFakeRange).not.toHaveBeenCalled();

            renderedTextLength = 11;
            onTextUpdate$.next({ transactions: [{ block: { id: 'p1' } }] });
            await Promise.resolve();

            expect(createFakeRange).toHaveBeenCalledTimes(1);
            expect(doc.logger.warn).not.toHaveBeenCalled();
        }
        finally {
            manager.destroy();
            rootHost.remove();
            selectionChange$.complete();
            onTextUpdate$.complete();
            onDestroy$.complete();
        }
    });

    it('keeps an in-range collapsed cursor visible while its composing view is stale', () => {
        const selectionChange$ = new Subject<any>();
        const onTextUpdate$ = new Subject<any>();
        const onDestroy$ = new Subject<void>();
        const rootHost = document.createElement('div');
        document.body.appendChild(rootHost);
        const editableBlock = {
            id: 'p1',
            textLength: 11,
            runtime: {
                textLength: 9,
            },
        };
        const normalizedSelection = {
            start: { blockId: 'p1', type: 'text', offset: 4, block: editableBlock },
            end: { blockId: 'p1', type: 'text', offset: 4, block: editableBlock },
            firstBlockId: 'p1',
            lastBlockId: 'p1',
            isInSameBlock: true,
        };
        const createSelection = vi.fn().mockName('createSelection').mockReturnValue(normalizedSelection);
        const createFakeRange = vi.fn().mockName('createFakeRange').mockImplementation(() => {
            const overlay = document.createElement('span');
            overlay.appendChild(document.createElement('span'));
            rootHost.appendChild(overlay);
            return {
                fakeSpans: [overlay],
                hasLostRenderedSpans: false,
                destroy: () => overlay.remove(),
            };
        });
        const doc = {
            selection: { selectionChange$, createSelection, createFakeRange },
            crud: { onTextUpdate$ },
            onDestroy$,
            afterInit: (callback: (root: any) => void) => callback({ hostElement: rootHost }),
            scrollContainer: null,
            config: {},
            model: {
                getTextLength: () => 11,
            },
            getBlockById: () => editableBlock,
            isEditable: () => true,
            queryBlocksBetween: vi.fn().mockName('queryBlocksBetween').mockReturnValue([]),
            logger: { warn: vi.fn().mockName('warn') },
        };
        const awareness = new AwarenessHarness();
        const manager = new BlockCraftAwareness(doc as any, awareness as any);
        manager.setLocalUser({ id: 'local', name: 'Local' });

        try {
            const cursor: ISelectionJSON = {
                anchor: { blockId: 'p1', type: 'text', offset: 4 },
                head: { blockId: 'p1', type: 'text', offset: 4 },
                commonParent: 'p1',
            };
            awareness.states.set(7, {
                user: { id: 'remote', name: 'Remote' },
                cursor,
            });
            awareness.emitChange({ added: [7], updated: [], removed: [] });

            expect(createFakeRange).toHaveBeenCalledTimes(1);
            expect(doc.logger.warn).not.toHaveBeenCalled();
        }
        finally {
            manager.destroy();
            rootHost.remove();
            selectionChange$.complete();
            onTextUpdate$.complete();
            onDestroy$.complete();
        }
    });

    it('projects remote cursors only while their virtual root unit is mounted', () => {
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

        let mountedRootIds: readonly string[] = ['other'];
        const destroyedRanges: Mock[] = [];
        const createFakeRange = vi.fn().mockName('createFakeRange').mockImplementation(() => {
            const overlay = document.createElement('span');
            const caret = document.createElement('span');
            overlay.appendChild(caret);
            rootHost.appendChild(overlay);
            const destroy = vi.fn().mockName('destroy').mockImplementation(() => overlay.remove());
            destroyedRanges.push(destroy);
            return {
                fakeSpans: [overlay],
                hasLostRenderedSpans: false,
                destroy,
            };
        });
        const normalizedSelection = {
            start: {
                blockId: 'a-child',
                type: 'text',
                offset: 2,
                block: { id: 'a-child', textLength: 2, runtime: { textLength: 2 } },
            },
            end: {
                blockId: 'a-child',
                type: 'text',
                offset: 2,
                block: { id: 'a-child', textLength: 2, runtime: { textLength: 2 } },
            },
            firstBlockId: 'a-child',
            lastBlockId: 'a-child',
            isInSameBlock: true,
            contains: (blockId: string) => blockId === 'a' || blockId === 'a-child',
        };
        const createSelection = vi.fn().mockName('createSelection').mockReturnValue(normalizedSelection);
        const doc = {
            rootId: 'root',
            selection: { selectionChange$, createFakeRange, createSelection },
            crud: { onTextUpdate$ },
            onDestroy$,
            afterInit: (callback: (root: any) => void) => callback({ hostElement: rootHost }),
            scrollContainer,
            config: {},
            virtualization: {
                enabled: true,
                viewChange$,
            },
            vm: {
                getMountedRootChildIds: () => [...mountedRootIds],
                isMounted: (id: string) => id === 'a-child' && mountedRootIds.includes('a'),
            },
            model: {
                structureChange$,
                getTextLength: () => 2,
                getPath: (id: string) => {
                    if (id === 'a' || id === 'a-child')
                        return ['root', 'a', ...(id === 'a-child' ? ['a-child'] : [])];
                    if (id === 'other')
                        return ['root', 'other'];
                    return null;
                },
            },
            getBlockById: () => normalizedSelection.start.block,
            isEditable: () => true,
            queryBlocksBetween: vi.fn().mockName('queryBlocksBetween').mockReturnValue([]),
            logger: { warn: vi.fn().mockName('warn') },
        };
        const awareness = new AwarenessHarness();
        const manager = new BlockCraftAwareness(doc as any, awareness as any);
        manager.setLocalUser({ id: 'local', name: 'Local' });

        try {
            const cursor: ISelectionJSON = {
                anchor: { blockId: 'a-child', type: 'text', offset: 2 },
                head: { blockId: 'a-child', type: 'text', offset: 2 },
                commonParent: 'a-child',
            };
            awareness.states.set(7, {
                user: { id: 'remote', name: 'Remote' },
                cursor,
            });
            awareness.emitChange({ added: [7], updated: [], removed: [] });

            expect(createSelection).toHaveBeenCalledTimes(1);
            expect(createFakeRange).not.toHaveBeenCalled();

            mountedRootIds = ['a'];
            viewChange$.next({ mountedRootIds });
            expect(createFakeRange).toHaveBeenCalledTimes(1);

            mountedRootIds = ['a', 'other'];
            viewChange$.next({ mountedRootIds });
            expect(createFakeRange).toHaveBeenCalledTimes(1);

            mountedRootIds = ['other'];
            viewChange$.next({ mountedRootIds });
            expect(createFakeRange).toHaveBeenCalledTimes(1);
            expect(destroyedRanges[0]).toHaveBeenCalledTimes(1);

            mountedRootIds = ['a'];
            viewChange$.next({ mountedRootIds });
            expect(createFakeRange).toHaveBeenCalledTimes(2);

            structureChange$.next();
            expect(createSelection).toHaveBeenCalledTimes(2);
            expect(createFakeRange).toHaveBeenCalledTimes(3);
            expect(vi.mocked(destroyedRanges[1]).mock.calls.length).toBe(1);

            manager.destroy();
            viewChange$.next({ mountedRootIds: ['a'] });
            structureChange$.next();
            expect(createFakeRange).toHaveBeenCalledTimes(3);
            expect(createSelection).toHaveBeenCalledTimes(2);
        }
        finally {
            manager.destroy();
            scrollContainer.remove();
            selectionChange$.complete();
            onTextUpdate$.complete();
            onDestroy$.complete();
            viewChange$.complete();
            structureChange$.complete();
        }
    });

    it('uses stable solid cursor chrome and a translucent remote range', () => {
        const selectionChange$ = new Subject<any>();
        const onTextUpdate$ = new Subject<any>();
        const onDestroy$ = new Subject<void>();
        const rootHost = document.createElement('div');
        document.body.appendChild(rootHost);
        const editableBlock = {
            id: 'p1',
            textLength: 4,
            runtime: { textLength: 4 },
        };
        const createSelection = vi.fn().mockName('createSelection').mockImplementation((selection: ISelectionJSON) => ({
            ...selection,
            start: { ...selection.anchor, block: editableBlock },
            end: { ...selection.head, block: editableBlock },
            firstBlockId: 'p1',
            lastBlockId: 'p1',
            isInSameBlock: true,
            collapsed: selection.anchor.type === 'text' &&
                selection.head.type === 'text' &&
                selection.anchor.offset === selection.head.offset,
        }));
        const rangeColors: Mock[] = [];
        const createFakeRange = vi.fn().mockName('createFakeRange').mockImplementation((_selection: any, _config: any) => {
            const overlay = document.createElement('span');
            overlay.appendChild(document.createElement('span'));
            rootHost.appendChild(overlay);
            const setColor = vi.fn().mockName('setColor');
            rangeColors.push(setColor);
            return {
                fakeSpans: [overlay],
                hasLostRenderedSpans: false,
                setColor,
                destroy: () => overlay.remove(),
            };
        });
        const doc = {
            selection: { selectionChange$, createSelection, createFakeRange },
            crud: { onTextUpdate$ },
            onDestroy$,
            afterInit: (callback: (root: any) => void) => callback({ hostElement: rootHost }),
            scrollContainer: null,
            config: {},
            model: {
                getTextLength: () => 4,
            },
            getBlockById: () => editableBlock,
            isEditable: () => true,
            queryBlocksBetween: vi.fn().mockName('queryBlocksBetween').mockReturnValue([]),
            logger: { warn: vi.fn().mockName('warn') },
        };
        const awareness = new AwarenessHarness();
        const manager = new BlockCraftAwareness(doc as any, awareness as any);
        manager.setLocalUser({ id: 'local', name: 'Local' });

        try {
            awareness.states.set(7, {
                user: { id: 'remote', name: 'Remote', color: '#2563EB' },
                cursor: {
                    anchor: { blockId: 'p1', type: 'text', offset: 2 },
                    head: { blockId: 'p1', type: 'text', offset: 2 },
                    commonParent: 'p1',
                },
            });
            awareness.emitChange({ added: [7], updated: [], removed: [] });

            expect(vi.mocked(createFakeRange).mock.lastCall![1]).toEqual({
                bgColor: '#2563EB',
                minCursorWidth: 2,
            });
            const label = document.body.querySelector<HTMLElement>('.blockcraft-cursor-tag');
            expect(label?.innerText).toBe('Remote');
            expect(label?.style.backgroundColor).toBe('rgb(37, 99, 235)');
            expect(label?.style.color).toBe('rgb(255, 255, 255)');

            awareness.states.set(7, {
                user: { id: 'remote', name: 'Remote', color: '#2563EB' },
                cursor: {
                    anchor: { blockId: 'p1', type: 'text', offset: 1 },
                    head: { blockId: 'p1', type: 'text', offset: 3 },
                    commonParent: 'p1',
                },
            });
            awareness.emitChange({ added: [], updated: [7], removed: [] });
            expect(vi.mocked(createFakeRange).mock.lastCall![1].bgColor)
                .toBe('rgba(37, 99, 235, 0.18)');

            awareness.states.set(7, {
                user: { id: 'remote', name: 'Remote renamed', color: '#0F766E' },
                cursor: {
                    anchor: { blockId: 'p1', type: 'text', offset: 1 },
                    head: { blockId: 'p1', type: 'text', offset: 3 },
                    commonParent: 'p1',
                },
            });
            awareness.emitChange({ added: [], updated: [7], removed: [] });

            expect(rangeColors[1]).toHaveBeenCalledTimes(1);

            expect(rangeColors[1]).toHaveBeenCalledWith({
                bgColor: 'rgba(15, 118, 110, 0.18)',
            });
            expect(vi.mocked(createFakeRange).mock.lastCall![1].bgColor)
                .toBe('rgba(15, 118, 110, 0.18)');
            expect(label?.innerText).toBe('Remote renamed');
            expect(label?.style.backgroundColor).toBe('rgb(15, 118, 110)');
        }
        finally {
            manager.destroy();
            rootHost.remove();
            selectionChange$.complete();
            onTextUpdate$.complete();
            onDestroy$.complete();
        }
    });

    it('positions remote cursor labels in visual viewport pixels under pre-17.4 WebKit zoom and refreshes on viewScale change', () => {
        const selectionChange$ = new BehaviorSubject<any>(null);
        const onTextUpdate$ = new Subject<any>();
        const onDestroy$ = new Subject<void>();
        const viewScaleChange$ = new BehaviorSubject<{
            scale: number;
            source: 'api' | 'wheel';
        }>({ scale: 1.5, source: 'api' });
        const scrollContainer = document.createElement('div');
        const surface = document.createElement('div');
        const rootHost = document.createElement('div');
        surface.style.zoom = '1.5';
        scrollContainer.appendChild(surface);
        surface.appendChild(rootHost);
        document.body.appendChild(scrollContainer);
        vi.spyOn(scrollContainer, 'getBoundingClientRect').mockReturnValue(new DOMRect(40, 60, 800, 600));

        let anchorRect = new DOMRect(200, 140, 2, 18);
        const createFakeRange = vi.fn().mockName('createFakeRange').mockImplementation(() => {
            const overlay = document.createElement('span');
            const part = document.createElement('span');
            vi.spyOn(part, 'getBoundingClientRect').mockImplementation(() => anchorRect);
            overlay.appendChild(part);
            rootHost.appendChild(overlay);
            return {
                fakeSpans: [overlay],
                hasLostRenderedSpans: false,
                destroy: () => overlay.remove(),
            };
        });
        const point = { blockId: 'p1', type: 'selected' };
        const doc = {
            selection: {
                selectionChange$,
                value: null,
                createSelection: () => ({
                    start: point,
                    end: point,
                    firstBlockId: 'p1',
                    lastBlockId: 'p1',
                    isInSameBlock: true,
                    collapsed: true,
                }),
                createFakeRange,
            },
            crud: { onTextUpdate$ },
            viewScale: { change$: viewScaleChange$ },
            onDestroy$,
            afterInit: (callback: (root: any) => void) => callback({ hostElement: rootHost }),
            scrollContainer,
            config: {},
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        };
        const queuedFrames: FrameRequestCallback[] = [];
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
            queuedFrames.push(cb);
            return queuedFrames.length;
        });
        vi.spyOn(window, 'cancelAnimationFrame').mockReturnValue(undefined);

        const awareness = new AwarenessHarness();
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
            awareness.states.set(9, {
                user: { id: 'remote', name: 'Alice' },
                cursor: { anchor: point, head: point, commonParent: 'root' },
            });
            awareness.emitChange({ added: [9], updated: [], removed: [] });

            const label = document.querySelector<HTMLElement>('.blockcraft-cursor-label-layer .blockcraft-cursor-tag')!;
            // Visual anchor = (200 * 1.5, 140 * 1.5) = (300, 210); relative to scrollContainer (40, 60) => (260, 150).
            expect(label.style.left).toBe('260px');
            expect(label.style.top).toBe('150px');

            surface.style.zoom = '2';
            anchorRect = new DOMRect(180, 125, 2, 18);
            viewScaleChange$.next({ scale: 2, source: 'api' });
            expect(queuedFrames.length).toBe(1);
            queuedFrames.shift()!(16);

            // Visual anchor = (180 * 2, 125 * 2) = (360, 250); relative to scrollContainer (40, 60) => (320, 190).
            expect(label.style.left).toBe('320px');
            expect(label.style.top).toBe('190px');
        }
        finally {
            setZoomRectCapabilitiesForTest(document, null);
            manager?.destroy();
            scrollContainer.remove();
            selectionChange$.complete();
            onTextUpdate$.complete();
            viewScaleChange$.complete();
            onDestroy$.complete();
        }
    });

    it('mounts cursor label layer inside the scrollContainer stacking context and compensates fixed containing-block offset', () => {
        const selectionChange$ = new BehaviorSubject<any>(null);
        const onTextUpdate$ = new Subject<any>();
        const onDestroy$ = new Subject<void>();

        // Simulate a host shell with its own stacking context (like .content { z-index: 0 })
        // and a transformed drawer/container that establishes a fixed containing block.
        const hostContent = document.createElement('div');
        hostContent.style.cssText = 'position:relative;z-index:0;transform:translateX(120px);width:600px;height:400px;';
        const pageMainShell = document.createElement('div');
        pageMainShell.className = 'page-main-shell';
        const scrollContainer = document.createElement('div');
        scrollContainer.style.cssText = 'position:relative;width:500px;height:300px;margin-left:30px;margin-top:40px;overflow:auto;';
        const rootHost = document.createElement('div');
        scrollContainer.appendChild(rootHost);
        pageMainShell.appendChild(scrollContainer);
        hostContent.appendChild(pageMainShell);
        document.body.appendChild(hostContent);

        const createFakeRange = vi.fn().mockName('createFakeRange').mockImplementation(() => {
            const overlay = document.createElement('span');
            const part = document.createElement('span');
            const containerRect = scrollContainer.getBoundingClientRect();
            vi.spyOn(part, 'getBoundingClientRect').mockReturnValue(new DOMRect(containerRect.left + 80, containerRect.top + 50, 2, 18));
            overlay.appendChild(part);
            rootHost.appendChild(overlay);
            return {
                fakeSpans: [overlay],
                hasLostRenderedSpans: false,
                destroy: () => overlay.remove(),
            };
        });
        const point = { blockId: 'p1', type: 'selected' };
        const doc = {
            selection: {
                selectionChange$,
                value: null,
                createSelection: () => ({
                    start: point,
                    end: point,
                    firstBlockId: 'p1',
                    lastBlockId: 'p1',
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
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        };

        const awareness = new AwarenessHarness();
        let manager: BlockCraftAwareness | undefined;
        try {
            manager = new BlockCraftAwareness(doc as any, awareness as any);
            manager.setLocalUser({ id: 'local', name: 'Local' });
            const layer = pageMainShell.querySelector<HTMLElement>('[data-blockcraft-cursor-label-layer="true"]');
            expect(layer).not.toBeNull();
            expect(layer!.parentElement).toBe(pageMainShell);
            expect(document.body.querySelector(':scope > [data-blockcraft-cursor-label-layer="true"]')).toBeNull();

            // Apply the fixed positioning from base.scss to verify containing-block origin compensation.
            layer!.style.position = 'fixed';

            awareness.states.set(11, {
                user: { id: 'remote', name: 'Bob' },
                cursor: { anchor: point, head: point, commonParent: 'root' },
            });
            awareness.emitChange({ added: [11], updated: [], removed: [] });

            const expectedContainerRect = scrollContainer.getBoundingClientRect();
            const actualLayerRect = layer!.getBoundingClientRect();
            expect(actualLayerRect.left).toBeCloseTo(expectedContainerRect.left, 1);
            expect(actualLayerRect.top).toBeCloseTo(expectedContainerRect.top, 1);

            const label = layer!.querySelector<HTMLElement>('.blockcraft-cursor-tag')!;
            expect(label.style.left).toBe('80px');
            expect(label.style.top).toBe('50px');

            manager.destroy();
            expect(pageMainShell.querySelector('[data-blockcraft-cursor-label-layer="true"]')).toBeNull();
        }
        finally {
            manager?.destroy();
            hostContent.remove();
            selectionChange$.complete();
            onTextUpdate$.complete();
            onDestroy$.complete();
        }
    });
});

describe('BlockCraftAwareness local cursor broadcast control', () => {
    it('clears the local cursor while disabled and restores the current selection when enabled', () => {
        vi.useFakeTimers();
        const selectionChange$ = new BehaviorSubject<any>(null);
        const onTextUpdate$ = new Subject<any>();
        const onDestroy$ = new Subject<void>();
        const rootHost = document.createElement('div');
        document.body.appendChild(rootHost);
        const doc = {
            selection: {
                selectionChange$,
                get value() {
                    return selectionChange$.value;
                },
            },
            crud: { onTextUpdate$ },
            onDestroy$,
            afterInit: (callback: (root: any) => void) => callback({ hostElement: rootHost }),
            scrollContainer: null,
            config: {},
            logger: { warn: vi.fn().mockName('warn') },
        };
        const awareness = new AwarenessHarness();
        const manager = new BlockCraftAwareness(doc as any, awareness as any);
        const first = {
            anchor: { blockId: 'p1', type: 'text', offset: 1 },
            head: { blockId: 'p1', type: 'text', offset: 1 },
            commonParent: 'p1',
        };
        const second = {
            anchor: { blockId: 'p2', type: 'text', offset: 2 },
            head: { blockId: 'p2', type: 'text', offset: 2 },
            commonParent: 'p2',
        };

        try {
            vi.advanceTimersByTime(100);
            awareness.setLocalStateField.mockClear();

            selectionChange$.next({ toJSON: () => first });
            vi.advanceTimersByTime(100);
            expect(awareness.setLocalStateField).toHaveBeenCalledWith('cursor', first);

            manager.setLocalCursorEnabled(false);
            expect(manager.localCursorEnabled).toBe(false);
            expect(awareness.setLocalStateField).toHaveBeenCalledWith('cursor', null);

            awareness.setLocalStateField.mockClear();
            selectionChange$.next({ toJSON: () => second });
            vi.advanceTimersByTime(100);
            expect(awareness.setLocalStateField).toHaveBeenCalledTimes(1);
            expect(awareness.setLocalStateField).toHaveBeenCalledWith('cursor', null);

            manager.setLocalCursorEnabled(true);
            expect(manager.localCursorEnabled).toBe(true);
            expect(awareness.setLocalStateField).toHaveBeenCalledWith('cursor', second);
        }
        finally {
            manager.destroy();
            rootHost.remove();
            selectionChange$.complete();
            onTextUpdate$.complete();
            onDestroy$.complete();
            vi.useRealTimers();
        }
    });

    it('keeps filtered presence states connected without rendering their remote cursor', () => {
        const selectionChange$ = new BehaviorSubject<any>(null);
        const onTextUpdate$ = new Subject<any>();
        const onDestroy$ = new Subject<void>();
        const rootHost = document.createElement('div');
        document.body.appendChild(rootHost);
        const destroyRange = vi.fn().mockName('destroyRange');
        const createFakeRange = vi.fn().mockName('createFakeRange').mockImplementation(() => {
            const overlay = document.createElement('span');
            overlay.appendChild(document.createElement('span'));
            rootHost.appendChild(overlay);
            return {
                fakeSpans: [overlay],
                hasLostRenderedSpans: false,
                destroy: () => {
                    destroyRange();
                    overlay.remove();
                },
            };
        });
        const point = { blockId: 'p1', type: 'selected' };
        const doc = {
            selection: {
                selectionChange$,
                value: null,
                createSelection: () => ({
                    start: point,
                    end: point,
                    firstBlockId: 'p1',
                    lastBlockId: 'p1',
                    isInSameBlock: true,
                    collapsed: true,
                }),
                createFakeRange,
            },
            crud: { onTextUpdate$ },
            onDestroy$,
            afterInit: (callback: (root: any) => void) => callback({ hostElement: rootHost }),
            scrollContainer: null,
            config: {},
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        };
        const awareness = new AwarenessHarness();
        const manager = new BlockCraftAwareness(doc as any, awareness as any, {
            shouldRenderRemoteCursor: state => state['status'] !== 'viewing',
        });
        const cursor = { anchor: point, head: point, commonParent: 'root' };

        try {
            manager.setLocalUser({ id: 'local', name: 'Local' });
            awareness.states.set(7, {
                user: { id: 'remote', name: 'Remote' },
                status: 'viewing',
                cursor,
            });
            awareness.emitChange({ added: [7], updated: [], removed: [] });
            expect(createFakeRange).not.toHaveBeenCalled();

            awareness.states.set(7, {
                user: { id: 'remote', name: 'Remote' },
                status: 'editing',
                cursor,
            });
            awareness.emitChange({ added: [], updated: [7], removed: [] });
            expect(createFakeRange).toHaveBeenCalledTimes(1);

            awareness.states.set(7, {
                user: { id: 'remote', name: 'Remote' },
                status: 'viewing',
                cursor,
            });
            awareness.emitChange({ added: [], updated: [7], removed: [] });
            expect(destroyRange).toHaveBeenCalledTimes(1);
        }
        finally {
            manager.destroy();
            rootHost.remove();
            selectionChange$.complete();
            onTextUpdate$.complete();
            onDestroy$.complete();
        }
    });
});

describe('BlockCraftAwareness cursor label auto-hide and hover reveal', () => {
    it('shows label on enter, auto-hides after 3000ms, skips scroll reads while hidden, and reveals on caret hover with hit slop', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(2026, 0, 1, 0, 0, 0));
        const selectionChange$ = new BehaviorSubject<any>(null);
        const onTextUpdate$ = new Subject<any>();
        const onDestroy$ = new Subject<void>();
        const scrollContainer = document.createElement('div');
        scrollContainer.style.cssText = 'position:relative;width:500px;height:300px;overflow:auto;';
        const rootHost = document.createElement('div');
        scrollContainer.appendChild(rootHost);
        document.body.appendChild(scrollContainer);
        Object.defineProperty(scrollContainer, 'clientWidth', { configurable: true, value: 500 });
        Object.defineProperty(scrollContainer, 'clientHeight', { configurable: true, value: 300 });
        vi.spyOn(scrollContainer, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 30, 500, 300));

        let caretRect = new DOMRect(120, 100, 2, 18);
        let caretRectSpy!: Mock;
        const createFakeRange = vi.fn().mockName('createFakeRange').mockImplementation(() => {
            const overlay = document.createElement('span');
            const part = document.createElement('span');
            caretRectSpy = vi.spyOn(part, 'getBoundingClientRect').mockImplementation(() => caretRect);
            overlay.appendChild(part);
            rootHost.appendChild(overlay);
            return {
                fakeSpans: [overlay],
                hasLostRenderedSpans: false,
                destroy: () => overlay.remove(),
            };
        });
        const point = { blockId: 'p1', type: 'text' as const, offset: 2 };
        const editableBlock = { id: 'p1', textLength: 10, runtime: { textLength: 10 } };
        const doc = {
            selection: {
                selectionChange$,
                value: null,
                createSelection: (sel: ISelectionJSON) => ({
                    ...sel,
                    start: { ...sel.anchor, block: editableBlock },
                    end: { ...sel.head, block: editableBlock },
                    firstBlockId: 'p1',
                    lastBlockId: 'p1',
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
            model: { getTextLength: () => 10 },
            getBlockById: () => editableBlock,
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

        const awareness = new AwarenessHarness();
        let manager: BlockCraftAwareness | undefined;
        try {
            manager = new BlockCraftAwareness(doc as any, awareness as any);
            manager.setLocalUser({ id: 'local', name: 'Local' });

            awareness.states.set(15, {
                user: { id: 'remote', name: 'Alice' },
                cursor: { anchor: point, head: point, commonParent: 'p1' },
            });
            awareness.emitChange({ added: [15], updated: [], removed: [] });

            const label = document.querySelector<HTMLElement>('[data-blockcraft-cursor-label-layer="true"] .blockcraft-cursor-tag')!;
            expect(label.getAttribute('data-visible')).toBe('true');
            expect(label.style.left).toBe('100px');
            expect(label.style.top).toBe('70px');

            // Still visible just before 3000ms, then hides at 3000ms.
            vi.advanceTimersByTime(2999);
            expect(label.getAttribute('data-visible')).toBe('true');
            vi.advanceTimersByTime(1);
            expect(label.getAttribute('data-visible')).toBe('false');

            // After fade-out completes, scroll does not schedule rAF or read caret geometry.
            vi.advanceTimersByTime(200);
            const readsWhileHidden = vi.mocked(caretRectSpy).mock.calls.length;
            scrollContainer.dispatchEvent(new Event('scroll'));
            expect(queuedFrames.length).toBe(0);
            expect(vi.mocked(caretRectSpy).mock.calls.length).toBe(readsWhileHidden);

            // Move caret (simulating scroll) and hover within ±8px hit slop of the 2px caret.
            caretRect = new DOMRect(120, 160, 2, 18);
            scrollContainer.dispatchEvent(new PointerEvent('pointermove', {
                clientX: 127,
                clientY: 168,
                pointerType: 'mouse',
                buttons: 0,
            }));
            expect(queuedFrames.length).toBe(1);
            queuedFrames.shift()!(16);

            expect(label.getAttribute('data-visible')).toBe('true');
            expect(label.getAttribute('data-hovered')).toBe('true');
            // Coordinates refreshed immediately upon reveal.
            expect(label.style.left).toBe('100px');
            expect(label.style.top).toBe('130px');

            // Active drag (buttons !== 0) suppresses hover.
            scrollContainer.dispatchEvent(new PointerEvent('pointermove', {
                clientX: 121,
                clientY: 168,
                pointerType: 'mouse',
                buttons: 1,
            }));
            expect(label.getAttribute('data-visible')).toBe('false');
            expect(label.hasAttribute('data-hovered')).toBe(false);

            // Hover again, then leave container -> hides immediately.
            scrollContainer.dispatchEvent(new PointerEvent('pointermove', {
                clientX: 114,
                clientY: 165,
                pointerType: 'mouse',
                buttons: 0,
            }));
            queuedFrames.shift()!(16);
            expect(label.getAttribute('data-visible')).toBe('true');

            scrollContainer.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
            expect(label.getAttribute('data-visible')).toBe('false');
            expect(label.hasAttribute('data-hovered')).toBe(false);
        }
        finally {
            manager?.destroy();
            scrollContainer.remove();
            selectionChange$.complete();
            onTextUpdate$.complete();
            onDestroy$.complete();
            vi.useRealTimers();
        }
    });

    it('re-shows label when virtual scroll mounts or remounts a cursor, without re-flashing on partial window growth', () => {
        vi.useFakeTimers();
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

        let mountedRootIds: readonly string[] = ['other'];
        const createFakeRange = vi.fn().mockName('createFakeRange').mockImplementation(() => {
            const overlay = document.createElement('span');
            const caret = document.createElement('span');
            overlay.appendChild(caret);
            rootHost.appendChild(overlay);
            return {
                fakeSpans: [overlay],
                hasLostRenderedSpans: false,
                destroy: () => overlay.remove(),
            };
        });
        const blockA = { id: 'a', textLength: 5, runtime: { textLength: 5 } };
        const blockB = { id: 'b', textLength: 5, runtime: { textLength: 5 } };
        const normalizedSelection = {
            start: { blockId: 'a', type: 'text', offset: 1, block: blockA },
            end: { blockId: 'b', type: 'text', offset: 3, block: blockB },
            firstBlockId: 'a',
            lastBlockId: 'b',
            isInSameBlock: false,
            collapsed: false,
            contains: (blockId: string) => blockId === 'a' || blockId === 'b',
        };
        const doc = {
            rootId: 'root',
            isInitialized: true,
            selection: {
                selectionChange$,
                createFakeRange,
                createSelection: () => normalizedSelection,
            },
            crud: { onTextUpdate$ },
            onDestroy$,
            afterInit: (callback: (root: any) => void) => callback({ hostElement: rootHost }),
            scrollContainer,
            config: {},
            virtualization: { enabled: true, viewChange$ },
            vm: {
                getMountedRootChildIds: () => [...mountedRootIds],
                isMounted: (id: string) => mountedRootIds.includes(id),
            },
            model: {
                structureChange$,
                getTextLength: () => 5,
                getPath: (id: string) => ['root', id],
            },
            getBlockById: (id: string) => (id === 'a' ? blockA : blockB),
            isEditable: () => true,
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        };
        const awareness = new AwarenessHarness();
        const manager = new BlockCraftAwareness(doc as any, awareness as any);
        manager.setLocalUser({ id: 'local', name: 'Local' });

        try {
            awareness.states.set(21, {
                user: { id: 'remote', name: 'Bob' },
                cursor: {
                    anchor: { blockId: 'a', type: 'text', offset: 1 },
                    head: { blockId: 'b', type: 'text', offset: 3 },
                    commonParent: 'root',
                },
            });
            awareness.emitChange({ added: [21], updated: [], removed: [] });

            // Offscreen initially: nothing mounted yet, timer does not fire prematurely.
            vi.advanceTimersByTime(5000);
            expect(document.querySelector('[data-blockcraft-cursor-label-layer="true"] .blockcraft-cursor-tag')).toBeNull();

            // First virtual mount: label appears immediately and auto-hides after 3000ms.
            mountedRootIds = ['a'];
            viewChange$.next({ mountedRootIds });
            const label = document.querySelector<HTMLElement>('[data-blockcraft-cursor-label-layer="true"] .blockcraft-cursor-tag')!;
            expect(label).not.toBeNull();
            expect(label.getAttribute('data-visible')).toBe('true');

            vi.advanceTimersByTime(3000);
            expect(label.getAttribute('data-visible')).toBe('false');

            // Partial window growth on an already-mounted multi-block cursor must NOT re-flash the label.
            mountedRootIds = ['a', 'b'];
            viewChange$.next({ mountedRootIds });
            expect(label.getAttribute('data-visible')).toBe('false');

            // Unmount completely, then scroll back into view -> re-shows for 3000ms.
            mountedRootIds = ['other'];
            viewChange$.next({ mountedRootIds });
            expect(label.isConnected).toBe(false);

            mountedRootIds = ['a'];
            viewChange$.next({ mountedRootIds });
            expect(label.isConnected).toBe(true);
            expect(label.getAttribute('data-visible')).toBe('true');

            vi.advanceTimersByTime(3000);
            expect(label.getAttribute('data-visible')).toBe('false');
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

    it('ignores awareness heartbeats and local redraws, re-shows on remote move, keeps hovered labels open across timer expiry, and supports multi-span ranges under zoom', async () => {
        vi.useFakeTimers();
        const selectionChange$ = new BehaviorSubject<any>(null);
        const onTextUpdate$ = new Subject<any>();
        const onDestroy$ = new Subject<void>();
        const scrollContainer = document.createElement('div');
        const surface = document.createElement('div');
        const rootHost = document.createElement('div');
        surface.style.zoom = '1.5';
        surface.appendChild(rootHost);
        scrollContainer.appendChild(surface);
        document.body.appendChild(scrollContainer);
        Object.defineProperty(scrollContainer, 'clientWidth', { configurable: true, value: 800 });
        Object.defineProperty(scrollContainer, 'clientHeight', { configurable: true, value: 600 });
        vi.spyOn(scrollContainer, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));

        const overlays: HTMLElement[] = [];
        const createFakeRange = vi.fn().mockName('createFakeRange').mockImplementation(() => {
            const overlay = document.createElement('span');
            const line1 = document.createElement('span');
            const line2 = document.createElement('span');
            // Raw pre-17.4 WebKit rects divided by zoom 1.5 -> visual: (150, 90, 120, 24) and (150, 120, 90, 24)
            vi.spyOn(line1, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 60, 80, 16));
            vi.spyOn(line2, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 80, 60, 16));
            overlay.appendChild(line1);
            overlay.appendChild(line2);
            rootHost.appendChild(overlay);
            overlays.push(overlay);
            return {
                fakeSpans: [overlay],
                get hasLostRenderedSpans() {
                    return !overlay.isConnected;
                },
                destroy: () => overlay.remove(),
            };
        });
        const editableBlock = { id: 'p1', textLength: 20, runtime: { textLength: 20 } };
        const doc = {
            selection: {
                selectionChange$,
                value: null,
                createSelection: (sel: ISelectionJSON) => ({
                    ...sel,
                    start: { ...sel.anchor, block: editableBlock },
                    end: { ...sel.head, block: editableBlock },
                    firstBlockId: 'p1',
                    lastBlockId: 'p1',
                    isInSameBlock: true,
                    collapsed: sel.anchor.offset === sel.head.offset,
                }),
                createFakeRange,
            },
            crud: { onTextUpdate$ },
            onDestroy$,
            afterInit: (callback: (root: any) => void) => callback({ hostElement: rootHost }),
            scrollContainer,
            config: {},
            model: { getTextLength: () => 20 },
            getBlockById: () => editableBlock,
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

        const awareness = new AwarenessHarness();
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

            const initialCursor: ISelectionJSON = {
                anchor: { blockId: 'p1', type: 'text', offset: 1 },
                head: { blockId: 'p1', type: 'text', offset: 10 },
                commonParent: 'p1',
            };
            awareness.states.set(31, {
                user: { id: 'remote', name: 'Carol' },
                cursor: initialCursor,
            });
            awareness.emitChange({ added: [31], updated: [], removed: [] });
            const label = document.querySelector<HTMLElement>('[data-blockcraft-cursor-label-layer="true"] .blockcraft-cursor-tag')!;
            expect(label.getAttribute('data-visible')).toBe('true');

            vi.advanceTimersByTime(3000);
            expect(label.getAttribute('data-visible')).toBe('false');

            // Awareness heartbeat with identical selection must NOT re-show the label.
            awareness.states.set(31, {
                user: { id: 'remote', name: 'Carol' },
                cursor: {
                    anchor: { blockId: 'p1', type: 'text', offset: 1 },
                    head: { blockId: 'p1', type: 'text', offset: 10 },
                    commonParent: 'p1',
                },
            });
            awareness.emitChange({ added: [], updated: [31], removed: [] });
            expect(label.getAttribute('data-visible')).toBe('false');

            // Local inline rerender detaching fake span must NOT re-show the hidden label.
            overlays[overlays.length - 1].remove();
            onTextUpdate$.next({ transactions: [{ block: { id: 'p1' } }] });
            await Promise.resolve();
            expect(label.getAttribute('data-visible')).toBe('false');

            // Remote cursor move re-shows label and starts a fresh 3000ms timer.
            awareness.states.set(31, {
                user: { id: 'remote', name: 'Carol' },
                cursor: {
                    anchor: { blockId: 'p1', type: 'text', offset: 2 },
                    head: { blockId: 'p1', type: 'text', offset: 12 },
                    commonParent: 'p1',
                },
            });
            awareness.emitChange({ added: [], updated: [31], removed: [] });
            expect(label.getAttribute('data-visible')).toBe('true');

            // Hover over the second span of the range in visual (zoomed) coordinates before timer expires.
            // Visual rect of line2 is (150, 120, 90, 24) => point (200, 130) hits it.
            scrollContainer.dispatchEvent(new PointerEvent('pointermove', {
                clientX: 200,
                clientY: 130,
                pointerType: 'mouse',
                buttons: 0,
            }));
            queuedFrames.shift()!(16);
            expect(label.getAttribute('data-hovered')).toBe('true');

            // Auto-hide timer expires while hovered -> label stays visible.
            vi.advanceTimersByTime(3500);
            expect(label.getAttribute('data-visible')).toBe('true');

            // Move pointer away -> hides immediately.
            scrollContainer.dispatchEvent(new PointerEvent('pointermove', {
                clientX: 50,
                clientY: 50,
                pointerType: 'mouse',
                buttons: 0,
            }));
            queuedFrames.shift()!(16);
            expect(label.getAttribute('data-visible')).toBe('false');
            expect(label.hasAttribute('data-hovered')).toBe(false);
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

    it('keeps labels permanently visible when labelAutoHideMs is false', () => {
        vi.useFakeTimers();
        const selectionChange$ = new BehaviorSubject<any>(null);
        const onTextUpdate$ = new Subject<any>();
        const onDestroy$ = new Subject<void>();
        const rootHost = document.createElement('div');
        document.body.appendChild(rootHost);
        const createFakeRange = vi.fn().mockName('createFakeRange').mockImplementation(() => {
            const overlay = document.createElement('span');
            overlay.appendChild(document.createElement('span'));
            rootHost.appendChild(overlay);
            return {
                fakeSpans: [overlay],
                hasLostRenderedSpans: false,
                destroy: () => overlay.remove(),
            };
        });
        const point = { blockId: 'p1', type: 'selected' as const };
        const doc = {
            selection: {
                selectionChange$,
                value: null,
                createSelection: () => ({
                    start: point,
                    end: point,
                    firstBlockId: 'p1',
                    lastBlockId: 'p1',
                    isInSameBlock: true,
                    collapsed: true,
                }),
                createFakeRange,
            },
            crud: { onTextUpdate$ },
            onDestroy$,
            afterInit: (callback: (root: any) => void) => callback({ hostElement: rootHost }),
            scrollContainer: null,
            config: {},
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        };
        const awareness = new AwarenessHarness();
        const manager = new BlockCraftAwareness(doc as any, awareness as any, {
            labelAutoHideMs: false,
        });

        try {
            manager.setLocalUser({ id: 'local', name: 'Local' });
            awareness.states.set(41, {
                user: { id: 'remote', name: 'Dave' },
                cursor: { anchor: point, head: point, commonParent: 'root' },
            });
            awareness.emitChange({ added: [41], updated: [], removed: [] });

            const label = document.querySelector<HTMLElement>('[data-blockcraft-cursor-label-layer="true"] .blockcraft-cursor-tag')!;
            expect(label.getAttribute('data-visible')).toBe('true');
            vi.advanceTimersByTime(10000);
            expect(label.getAttribute('data-visible')).toBe('true');
        }
        finally {
            manager.destroy();
            rootHost.remove();
            selectionChange$.complete();
            onTextUpdate$.complete();
            onDestroy$.complete();
            vi.useRealTimers();
        }
    });
});
