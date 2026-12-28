import * as Y from 'yjs';
import { BehaviorSubject, Subject } from 'rxjs';
import { DocOverlayService } from '../../framework/angular/overlay.service';
import { FloatTextToolbarPlugin } from '../float-text-toolbar/rich-text-toolbar';
import { ContextMenuPlugin } from './index';

describe('ContextMenuPlugin shape point mode', () => {
    function harness(flavour = 'shape', editing = true) {
        const plugin = new ContextMenuPlugin();
        const shape = { id: 'shape', flavour: 'shape', isEditingPoints: editing,
            setPointEditing: vi.fn().mockName('setPointEditing') };
        const text = { id: 'text', flavour };
        const block = flavour === 'shape' ? shape : text;
        (plugin as any).doc = { vm: { get: (id: string) => ({ instance: id === 'shape' ? shape : block }) },
            model: { getParentId: () => 'shape' } };
        const selection = { isInSameBlock: true, firstBlock: { id: flavour === 'shape' ? 'shape' : 'text' } };
        const ctx = { get: () => ({ selection }), preventDefault: vi.fn().mockName('preventDefault') };
        return { plugin, shape, ctx };
    }

    it('resolves the live shape and handles Escape without a floating toolbar', () => {
        const { plugin, shape, ctx } = harness();
        expect(plugin.onShapePointsEscape(ctx as any)).toBe(true);
        expect(shape.setPointEditing).toHaveBeenCalledTimes(1);
        expect(shape.setPointEditing).toHaveBeenCalledWith(false);
        expect(ctx.preventDefault).toHaveBeenCalled();
    });

    for (const flavour of ['paragraph', 'text-box']) {
        it(`keeps Escape unchanged for ${flavour}`, () => {
            const { plugin, shape, ctx } = harness(flavour);
            expect(plugin.onShapePointsEscape(ctx as any)).toBeUndefined();
            expect(shape.setPointEditing).not.toHaveBeenCalled();
            expect(ctx.preventDefault).not.toHaveBeenCalled();
        });
    }

    it('keeps Escape unchanged outside point mode', () => {
        const { plugin, ctx } = harness('shape', false);
        expect(plugin.onShapePointsEscape(ctx as any)).toBeUndefined();
        expect(ctx.preventDefault).not.toHaveBeenCalled();
    });

    it('finds a shape from its internal text without changing the text selection', () => {
        const { plugin, shape, ctx } = harness('shape-text', false);
        expect((plugin as any).resolvePointShape(ctx.get().selection)).toBe(shape);
        expect(shape.setPointEditing).not.toHaveBeenCalled();
    });
});

describe('ContextMenuPlugin scroll dismissal boundary', () => {
    it('closes on editor ancestor/descendant/document scroll but ignores unrelated sibling scroll containers', () => {
        const plugin = new ContextMenuPlugin() as any;
        const hostWrapper = document.createElement('div');
        const sidebar = document.createElement('aside');
        const scrollContainer = document.createElement('div');
        const rootElement = document.createElement('div');
        const innerScroll = document.createElement('div');
        rootElement.appendChild(innerScroll);
        scrollContainer.appendChild(rootElement);
        hostWrapper.append(sidebar, scrollContainer);
        document.body.appendChild(hostWrapper);
        try {
            expect(plugin.shouldCloseOnScroll(sidebar, document, rootElement)).toBe(false);
            expect(plugin.shouldCloseOnScroll(scrollContainer, document, rootElement)).toBe(true);
            expect(plugin.shouldCloseOnScroll(rootElement, document, rootElement)).toBe(true);
            expect(plugin.shouldCloseOnScroll(innerScroll, document, rootElement)).toBe(true);
            expect(plugin.shouldCloseOnScroll(document, document, rootElement)).toBe(true);
            expect(plugin.shouldCloseOnScroll(window, document, rootElement)).toBe(true);
            expect(plugin.shouldCloseOnScroll(null, document, rootElement)).toBe(false);
        }
        finally {
            hostWrapper.remove();
        }
    });
});

describe('ContextMenuPlugin overlay channel coordination', () => {
    it('dismisses float-toolbar via DocOverlayService on right-click and suppresses reopening until menu closes', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date());

        const selectionChanges$ = new Subject<any>();
        const readonlySwitch$ = new BehaviorSubject<boolean>(false);
        const onDestroy$ = new Subject<void>();
        const contextMenuEvents$ = new Subject<MouseEvent>();
        const scrollContainer = document.createElement('div');
        const rootHost = document.createElement('div');
        const targetBlockEl = document.createElement('div');
        targetBlockEl.dataset['blockId'] = 'p1';
        rootHost.appendChild(targetBlockEl);
        scrollContainer.appendChild(rootHost);
        document.body.appendChild(scrollContainer);

        const createdOverlays: Array<{ dispose: ReturnType<typeof vi.fn>; detachments$: Subject<void> }> = [];
        const makeFlexibleStrategy = () => {
            const strategy: any = {
                positionChanges: new Subject<void>(),
                setOrigin: () => strategy,
                withFlexibleDimensions: () => strategy,
                withGrowAfterOpen: () => strategy,
                withPush: () => strategy,
                withViewportMargin: () => strategy,
                withPositions: () => strategy,
            };
            return strategy;
        };
        const makeGlobalStrategy = () => {
            const strategy: any = {
                centerHorizontally: () => strategy,
                centerVertically: () => strategy,
                top: () => strategy,
                left: () => strategy,
                bottom: () => strategy,
                right: () => strategy,
                start: () => strategy,
                end: () => strategy,
            };
            return strategy;
        };
        const overlayMock = {
            position: () => ({
                flexibleConnectedTo: makeFlexibleStrategy,
                global: makeGlobalStrategy,
            }),
            create: vi.fn().mockImplementation(() => {
                const detachments$ = new Subject<void>();
                let attached = true;
                const dispose = vi.fn().mockImplementation(() => {
                    if (!attached) return;
                    attached = false;
                    detachments$.next();
                    detachments$.complete();
                });
                const overlayElement = document.createElement('div');
                const hostElement = document.createElement('div');
                hostElement.appendChild(overlayElement);
                const ref = {
                    attach: vi.fn().mockReturnValue({
                        setInput: vi.fn(),
                        changeDetectorRef: { detectChanges: vi.fn() },
                        instance: {
                            action: new Subject<any>(),
                            dismiss: new Subject<void>(),
                            onExtraItemClick: new Subject<any>(),
                            containsTarget: () => false,
                            focus: vi.fn(),
                        },
                    }),
                    hasAttached: vi.fn().mockImplementation(() => attached),
                    backdropClick: () => new Subject<void>().asObservable(),
                    detachments: () => detachments$.asObservable(),
                    updatePosition: vi.fn(),
                    updatePositionStrategy: vi.fn(),
                    getDirection: () => 'ltr',
                    updateSize: vi.fn(),
                    overlayElement,
                    hostElement,
                    dispose,
                };
                createdOverlays.push({ dispose, detachments$ });
                return ref;
            }),
        };

        const yDoc = new Y.Doc();
        const yText = yDoc.getText('p1');
        yText.insert(0, 'hello');
        const block = {
            id: 'p1',
            flavour: 'paragraph',
            nodeType: 'editable',
            plainTextOnly: false,
            hostElement: targetBlockEl,
            yText,
            textLength: 5,
            parentId: 'root',
        };
        const anchor = { type: 'text', blockId: 'p1', offset: 0, block };
        const head = { type: 'text', blockId: 'p1', offset: 4, block };
        const selection: any = {
            collapsed: false,
            isInSameBlock: true,
            commonParent: 'root',
            anchor,
            head,
            start: anchor,
            end: head,
            firstBlock: block,
            lastBlock: block,
            getTableCellSelection: () => null,
            toJSON: () => ({
                anchor: { blockId: 'p1', type: 'text', offset: 0 },
                head: { blockId: 'p1', type: 'text', offset: 4 },
                commonParent: 'root',
            }),
        };
        const policy = { enabled: true, openDelay: 200 };
        const doc: any = {
            isReadonly: false,
            isInitialized: false,
            rootId: 'root',
            scrollContainer,
            root: { hostElement: rootHost },
            injector: { get: (token: unknown) => token === undefined ? null : overlayMock },
            virtualization: { acquireBlockViewLease: () => () => undefined },
            logger: { warn: vi.fn() },
            readonlySwitch$,
            onDestroy$,
            subscribeReadonlyChange: (cb: any) => readonlySwitch$.subscribe(cb),
            readonlyManager: { isSelectionReadonly: () => false, stateChange$: new Subject<void>() },
            dragController: { state$: new Subject<string>() },
            viewScale: { change$: new BehaviorSubject({ scale: 1, source: 'api' }) },
            interaction: { get: () => ({ ...policy }), policyChanges$: new Subject<void>() },
            schemas: { get: () => ({ metadata: {} }) },
            event: {
                status: { isComposing: false },
                customListen: () => contextMenuEvents$,
            },
            afterInit: (cb: (root: any) => void) => cb({ hostElement: rootHost }),
            getBlockById: () => block,
            isEditable: () => true,
            vm: { get: (id: string) => id === 'p1' ? { instance: block } : undefined },
            model: {
                getParentId: (id: string) => id === 'p1' ? 'root' : null,
                getFlavour: (id: string) => id === 'p1' ? 'paragraph' : 'root',
                getBlock: () => ({ flavour: 'paragraph', nodeType: 'editable' }),
                getChildrenIds: () => ['p1'],
                exists: () => true,
            },
            placement: {
                getAbsoluteObjectSelectionIds: () => [],
                isAbsoluteObjectSelection: () => false,
                isObjectGroup: () => false,
            },
            selection: {
                value: selection,
                changeObserve: () => selectionChanges$,
                nextChangeObserve: () => selectionChanges$,
                replay: vi.fn().mockImplementation(() => selectionChanges$.next({ ...selection })),
                restoreBookmark: vi.fn(),
            },
        };
        const overlayService = new DocOverlayService(doc);
        doc.overlayService = overlayService;
        // Ensure injector returns null for CsModalService while returning overlayMock for Overlay.
        doc.injector = { get: (_token: unknown, fallback?: unknown) => fallback === null ? null : overlayMock };

        const toolbar = new FloatTextToolbarPlugin() as any;
        toolbar.doc = doc;
        toolbar.init();
        vi.spyOn(toolbar, '_calcPosition').mockReturnValue({ connectElement: targetBlockEl, connectPositions: [] });
        vi.spyOn(toolbar.utils, 'getCurrentCommonAttrs').mockReturnValue({ attrs: new Map(), colors: {}, props: {} });

        const contextMenu = new ContextMenuPlugin() as any;
        contextMenu.doc = doc;
        contextMenu.init();

        try {
            // 1. Open toolbar, then right-click mousedown dismisses it immediately despite stopPropagation.
            toolbar.openToolbar();
            expect(overlayService.hasActiveChannel('float-toolbar')).toBe(true);
            const firstToolbarOverlay = createdOverlays[0];
            targetBlockEl.dispatchEvent(new MouseEvent('mousedown', { button: 2, bubbles: true, cancelable: true }));
            expect(firstToolbarOverlay.dispose).toHaveBeenCalledTimes(1);
            expect(overlayService.hasActiveChannel('float-toolbar')).toBe(false);

            // 2. Pending openDelay is cancelled when right-click mousedown arrives.
            selectionChanges$.next(selection);
            vi.advanceTimersByTime(100);
            targetBlockEl.dispatchEvent(new MouseEvent('mousedown', { button: 2, bubbles: true, cancelable: true }));
            vi.advanceTimersByTime(500);
            expect(createdOverlays.length).toBe(1);

            // 3. Opening context menu via contextmenu event (even when selection.replay fires) keeps toolbar hidden.
            selectionChanges$.next(selection);
            vi.advanceTimersByTime(100);
            const contextMenuEvent = new MouseEvent('contextmenu', { clientX: 20, clientY: 20, bubbles: true, cancelable: true });
            Object.defineProperty(contextMenuEvent, 'target', { value: targetBlockEl });
            contextMenuEvents$.next(contextMenuEvent);
            expect(doc.selection.replay).toHaveBeenCalledTimes(1);
            expect(overlayService.hasActiveChannel('context-menu')).toBe(true);
            expect(overlayService.hasActiveChannel('float-toolbar')).toBe(false);
            const countWithMenuOpen = createdOverlays.length;
            vi.advanceTimersByTime(500);
            expect(createdOverlays.length).toBe(countWithMenuOpen);

            // 4. Closing context menu releases the channel so subsequent selections reopen the toolbar.
            contextMenu.close();
            expect(overlayService.hasActiveChannel('context-menu')).toBe(false);
            selectionChanges$.next(selection);
            vi.advanceTimersByTime(policy.openDelay);
            expect(overlayService.hasActiveChannel('float-toolbar')).toBe(true);
            expect(createdOverlays.length).toBe(countWithMenuOpen + 1);
        }
        finally {
            contextMenu.destroy();
            toolbar.destroy();
            scrollContainer.remove();
            vi.useRealTimers();
        }
    });
});
