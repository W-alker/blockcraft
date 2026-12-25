import { Subject } from "rxjs";
import { BlockNodeType } from "../../framework";
import { ImgToolbarPlugin } from "./index";
import { ObjectDragPlugin } from "../object-drag";
import { ImageBlockSchema } from "../../blocks/image-block";

async function flushMicrotasks(turns = 4): Promise<void> {
    for (let i = 0; i < turns; i++) {
        await Promise.resolve();
    }
}

function withClock(run: () => void): void {
    vi.useFakeTimers();
    vi.setSystemTime(new Date());
    try {
        run();
    }
    finally {
        vi.useRealTimers();
    }
}

describe('ImgToolbarPlugin Enter ownership', () => {
    for (const side of ['before', 'after']) {
        it(`leaves a collapsed ${side} gap to InputTransformer`, () => {
            const plugin = new ImgToolbarPlugin();
            const chain = vi.fn().mockName('chain');
            (plugin as any).doc = { isReadonly: false, chain };
            const preventDefault = vi.fn().mockName('preventDefault');
            const selection = { collapsed: true, anchor: { type: 'gap', side } };
            const result = plugin.onImageTitleEnter({ get: () => ({ selection }), preventDefault } as any);
            expect(result).toBe(false);
            expect(preventDefault).not.toHaveBeenCalled();
            expect(chain).not.toHaveBeenCalled();
        });
    }

    for (const caption of [false, true]) {
        for (const ctrlKey of [false, true]) {
            it(`preserves ${caption ? 'caption' : 'selected image'} ${ctrlKey ? 'Ctrl+Enter' : 'Enter'}`, () => {
                const plugin = new ImgToolbarPlugin();
                const image = { id: 'image', flavour: 'image', parentId: 'cell', getIndexOfParent: () => 2 };
                const block = caption ? { id: 'caption', flavour: 'caption', parentBlock: image } : image;
                const paragraph = { id: 'new-paragraph' };
                const chain = {
                    insertSnapshots: vi.fn().mockName('insertSnapshots'),
                    selectOrSetCursorAtBlock: vi.fn().mockName('selectOrSetCursorAtBlock'),
                    run: vi.fn().mockName('run').mockResolvedValue(undefined),
                };
                chain.insertSnapshots.mockReturnValue(chain);
                chain.selectOrSetCursorAtBlock.mockReturnValue(chain);
                (plugin as any).doc = {
                    isReadonly: false, getBlockById: () => block,
                    schemas: { createSnapshot: () => paragraph },
                    readonlyManager: { isReadonly: () => false }, chain: () => chain,
                };
                const preventDefault = vi.fn().mockName('preventDefault');
                const selection = { collapsed: true, anchor: { type: caption ? 'text' : 'selected' }, commonParent: block.id };
                expect(plugin.onImageTitleEnter({ get: () => ({ selection, raw: { ctrlKey } }), preventDefault } as any)).toBe(true);
                expect(preventDefault).toHaveBeenCalled();
                expect(chain.insertSnapshots).toHaveBeenCalledTimes(1);
                expect(chain.insertSnapshots).toHaveBeenCalledWith('cell', ctrlKey ? 2 : 3, [paragraph]);
            });
        }
    }
});

describe("ImgToolbarPlugin lifecycle", () => {
    const sharedPlugins: ObjectDragPlugin[] = [];
    const imagePlugins: ImgToolbarPlugin[] = [];
    afterEach(() => {
        sharedPlugins.splice(0).forEach(plugin => plugin.destroy());
        imagePlugins.splice(0).forEach(plugin => plugin.destroy());
    });
    const makeHarness = (withSharedDrag = false) => {
        const rootHost = document.createElement("div");
        const imageHost = document.createElement("div");
        const wrapper = document.createElement("div");
        const img = document.createElement("img");
        imageHost.setAttribute("data-block-id", "img-1");
        imageHost.className = "image-block";
        wrapper.className = "img-wrapper";
        wrapper.setAttribute("data-bc-object-drag-surface", "");
        wrapper.appendChild(img);
        imageHost.appendChild(wrapper);
        rootHost.appendChild(imageHost);
        document.body.appendChild(rootHost);

        const selection$ = new Subject<any>();
        const nextSelection$ = new Subject<any>();
        const onDestroy$ = new Subject<void>();
        const readonlyState$ = new Subject<void>();
        const readonlySub = {
            unsubscribe: vi.fn().mockName("unsubscribeReadonly"),
        };
        const imageBlock = {
            id: "img-1",
            flavour: "image",
            nodeType: BlockNodeType.void,
            hostElement: imageHost,
            props: { src: "https://example.com/a.png" },
            childrenLength: 0,
            updateProps: vi.fn().mockName("updateProps"),
            onPropsChange: new Subject<void>(),
            onDestroy$: new Subject<void>(),
        };
        const selectionValue = { current: null as any };
        const imageSelection = {
            isInSameBlock: true,
            anchor: { type: "selected" },
            head: { type: "selected" },
            firstBlock: imageBlock,
            firstBlockId: imageBlock.id,
            commonParent: "img-1",
        };
        const imageGapSelection = {
            isInSameBlock: true,
            anchor: { type: "gap", side: "after" },
            head: { type: "gap", side: "after" },
            firstBlock: imageBlock,
            commonParent: "img-1",
        };
        const dragState$ = new Subject<string>();
        const dragState = { current: "idle" };
        const placementState$ = new Subject<string>();
        const placementDragState = { current: "idle" };
        const placementMode = { current: "relative" as "relative" | "absolute" };
        let objectLayoutAdapter: any;
        const toolbarClicks = new Subject<any>();
        const fileService = {
            previewImg: vi.fn().mockName("previewImg"),
            downloadAttachment: vi.fn().mockName("downloadAttachment"),
            isLocalObjectURL: vi.fn().mockName("isLocalObjectURL").mockImplementation((url: string) => url.startsWith("__blockcraft_local__:")),
        };
        const run = vi.fn().mockName("run").mockResolvedValue({ lastResult: undefined, results: [] });
        const nextTick = vi.fn().mockName("nextTick");
        const selectOrSetCursorAtBlock = vi.fn().mockName("selectOrSetCursorAtBlock");
        const setSelection = vi.fn().mockName("setSelection");
        const replaceWithSnapshots = vi.fn().mockName("replaceWithSnapshots");
        const applyTextDelta = vi.fn().mockName("applyTextDelta");
        const deleteBlocks = vi.fn().mockName("deleteBlocks");
        const crudTransact = vi.fn().mockName("crudTransact").mockImplementation((executor: () => unknown) => executor());
        let doc: any;
        const transact = vi.fn().mockName("transact").mockImplementation((executor: (doc: any) => unknown) => {
            executor(doc);
            return chain;
        });
        const chain: any = {
            transact,
            nextTick,
            selectOrSetCursorAtBlock,
            setSelection,
            run,
        };
        nextTick.mockReturnValue(chain);
        selectOrSetCursorAtBlock.mockReturnValue(chain);
        setSelection.mockReturnValue(chain);
        doc = {
            isReadonly: false,
            event: { status: { isComposing: false } },
            schemas: { get: () => ImageBlockSchema },
            onDestroy$,
            root: { hostElement: rootHost },
            messageService: {
                warn: vi.fn().mockName("warn"),
                success: vi.fn().mockName("success"),
            },
            model: {
                toSnapshot: vi.fn().mockName("toSnapshot"),
                getParentId: vi.fn().mockName("getParentId").mockReturnValue("placement-layout"),
                indexInParent: vi.fn().mockName("indexInParent").mockReturnValue(0),
                getPath: vi.fn().mockName("getPath").mockReturnValue(["root", "paragraph-1"]),
            },
            crud: {
                transact: crudTransact,
                replaceWithSnapshots,
                applyTextDelta,
                deleteBlocks,
            },
            chain: vi.fn().mockName("chain").mockReturnValue(chain),
            injector: {
                get: vi.fn().mockName("get").mockReturnValue(fileService),
            },
            selection: {
                selectionChange$: selection$,
                get value() {
                    return selectionValue.current;
                },
                blur: vi.fn().mockName("blur"),
                selectBlock: vi.fn().mockName("selectBlock"),
                afterNextChange: vi.fn().mockName("afterNextChange"),
                nextChangeObserve: vi.fn().mockName("nextChangeObserve").mockReturnValue(nextSelection$),
            },
            dragController: {
                state$: dragState$,
                get state() {
                    return dragState.current;
                },
                get isDragging() {
                    return dragState.current === "dragging" || dragState.current === "dropping";
                },
                startDrag: vi.fn().mockName("startDrag"),
            },
            placement: {
                supports: () => true,
                getAbsoluteObjectSelectionIds: () => null,
                supportsObjectLayout: vi.fn().mockName('supportsObjectLayout').mockReturnValue(true),
                state$: placementState$,
                get state() {
                    return placementDragState.current;
                },
                get isDragging() {
                    return placementDragState.current === "dragging";
                },
                getState: vi.fn().mockName("getPlacementState").mockImplementation(() => ({
                    mode: placementMode.current,
                    x: 0,
                    y: 0,
                    layer: "over",
                })),
                startDrag: vi.fn().mockName("startPlacementDrag"),
                registerObjectLayoutAdapter: vi.fn().mockName("registerObjectLayoutAdapter").mockImplementation((_flavour: string, adapter: any) => {
                    objectLayoutAdapter = adapter;
                    return () => {
                        if (objectLayoutAdapter === adapter)
                            objectLayoutAdapter = undefined;
                    };
                }),
                getObjectLayout: vi.fn().mockName("getObjectLayout").mockImplementation(() => placementMode.current === "relative" ? "top-bottom" : "over"),
                setObjectLayout: vi.fn().mockName("setObjectLayout").mockImplementation((block: any, layout: string) => {
                    if (layout === "inline") {
                        return objectLayoutAdapter?.toInline({ doc, block }) ?? false;
                    }
                    placementMode.current =
                        layout === "top-bottom" ? "relative" : "absolute";
                    return true;
                }),
                setMode: vi.fn().mockName("setPlacementMode").mockReturnValue(true),
                setLayer: vi.fn().mockName("setPlacementLayer").mockReturnValue(true),
                canMoveForward: vi.fn().mockName("canMoveForward").mockReturnValue(true),
                canMoveBackward: vi.fn().mockName("canMoveBackward").mockReturnValue(true),
                moveForward: vi.fn().mockName("moveForward").mockReturnValue(true),
                moveBackward: vi.fn().mockName("moveBackward").mockReturnValue(true),
                resolveFlowAnchor: vi.fn().mockName("resolveFlowAnchor").mockReturnValue({
                    parentId: "root",
                    anchorBlockId: "paragraph-1",
                    side: "after",
                }),
                reanchorToFlow: vi.fn().mockName("reanchorToFlow").mockReturnValue(true),
            },
            overlayService: {
                createConnectedOverlay: vi.fn().mockName("createConnectedOverlay").mockReturnValue({
                    updatePosition: vi.fn().mockName("updatePositionAndClamp"),
                    componentRef: {
                        setInput: vi.fn().mockName("setInput"),
                        instance: {
                            cdr: {
                                markForCheck: vi.fn().mockName("markForCheck"),
                            },
                            onItemClicked: toolbarClicks,
                            panelChange: new Subject<void>(),
                        },
                    },
                    overlayRef: {
                        overlayElement: document.createElement("div"),
                        getConfig: () => ({}),
                        dispose: vi.fn().mockName("dispose"),
                        updatePosition: vi.fn().mockName("updatePosition"),
                    },
                }),
            },
            subscribeReadonlyChange: vi.fn().mockName("subscribeReadonlyChange").mockReturnValue(readonlySub),
            readonlyManager: {
                isReadonly: vi.fn().mockName("isReadonly").mockReturnValue(false),
                stateChange$: readonlyState$,
            },
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(imageBlock),
        };
        const plugin = new ImgToolbarPlugin();
        (plugin as any).doc = doc;
        imagePlugins.push(plugin);
        if (withSharedDrag) {
            const shared = new ObjectDragPlugin();
            (shared as any).doc = doc;
            shared.init();
            sharedPlugins.push(shared);
        }

        return {
            plugin,
            doc,
            fileService,
            rootHost,
            wrapper,
            imageHost,
            imageBlock,
            selection$,
            nextSelection$,
            selectionValue,
            imageSelection,
            imageGapSelection,
            readonlySub,
            readonlyState$,
            dragState$,
            dragState,
            placementState$,
            placementDragState,
            placementMode,
            toolbarClicks,
            transact,
            crudTransact,
            nextTick,
            replaceWithSnapshots,
            applyTextDelta,
            deleteBlocks,
            selectOrSetCursorAtBlock,
            setSelection,
            run,
        };
    };

    for (const layout of ['relative', 'absolute'] as const) {
        it(`previews a focused ${layout} image after a click without a toolbar`, () => {
            const h = makeHarness(true);
            h.placementMode.current = layout;
            h.doc.interaction = { get: () => ({ enabled: false }), policy: { native: {} }, policyChanges$: new Subject<void>() };
            // Reproduce the real shared drag listener's synchronous blur/reselection.
            h.doc.selection.blur.mockImplementation(() => {
                h.selectionValue.current = null;
                h.selection$.next(null);
            });
            h.doc.selection.selectBlock.mockImplementation(() => {
                h.selectionValue.current = h.imageSelection;
                h.selection$.next(h.imageSelection);
            });
            h.plugin.init();
            const pointer = (type: string) => h.wrapper.dispatchEvent(new PointerEvent(type, {
                pointerId: 7, isPrimary: true, button: 0, clientX: 20, clientY: 20, bubbles: true,
            }));
            pointer('pointerdown');
            pointer('pointerup');
            h.wrapper.click();
            expect(h.fileService.previewImg).not.toHaveBeenCalled();
            pointer('pointerdown');
            expect(h.fileService.previewImg).not.toHaveBeenCalled();
            pointer('pointerup');
            h.wrapper.click();
            expect(h.fileService.previewImg).toHaveBeenCalledTimes(1);
            expect(h.fileService.previewImg).toHaveBeenCalledWith({ el: h.wrapper.querySelector('img') });
            expect(h.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
            const dblclick = new MouseEvent('dblclick');
            Object.defineProperty(dblclick, 'target', { value: h.wrapper });
            h.plugin.onImageMouseDown({ getDefaultEvent: () => dblclick } as any);
            expect(h.fileService.previewImg).toHaveBeenCalledTimes(1);
            h.plugin.destroy();
            h.rootHost.remove();
        });
    }

    for (const cancel of ['move', 'drag', 'placement-drag', 'pointercancel', 'escape', 'blur', 'destroy', 'delete', 'selection']) {
        it(`does not preview a focused image after ${cancel}`, () => {
            const h = makeHarness();
            h.doc.interaction = { get: () => ({ enabled: false }), policy: { native: {} }, policyChanges$: new Subject<void>() };
            h.selectionValue.current = h.imageSelection;
            h.plugin.init();
            h.wrapper.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, isPrimary: true, button: 0, bubbles: true }));
            if (cancel === 'move') {
                h.wrapper.dispatchEvent(new PointerEvent('pointermove', { pointerId: 7, clientX: 20, bubbles: true }));
            }
            else if (cancel === 'drag' || cancel === 'placement-drag') {
                const state = cancel === 'drag' ? h.dragState$ : h.placementState$;
                state.next('dragging');
                state.next('idle');
            }
            else if (cancel === 'pointercancel') {
                h.wrapper.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 7, bubbles: true }));
            }
            else if (cancel === 'escape') {
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
            }
            else if (cancel === 'blur')
                window.dispatchEvent(new Event('blur'));
            else if (cancel === 'destroy')
                h.plugin.destroy();
            else if (cancel === 'delete')
                h.doc.getBlockById.mockReturnValue(null);
            else
                h.selectionValue.current = null;
            h.wrapper.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, button: 0, bubbles: true }));
            h.wrapper.click();
            expect(h.fileService.previewImg).not.toHaveBeenCalled();
            h.plugin.destroy();
            h.rootHost.remove();
        });
    }

    for (const selector of ['shape-resizer', 'block-resizer', '.upload-hint', '.bc-resource-placeholder', '.caption-block']) {
        it(`does not start click preview from ${selector}`, () => {
            const h = makeHarness();
            h.doc.interaction = { get: () => ({ enabled: false }), policy: { native: {} }, policyChanges$: new Subject<void>() };
            h.selectionValue.current = h.imageSelection;
            const target = document.createElement(selector.startsWith('.') ? 'div' : selector);
            if (selector.startsWith('.'))
                target.className = selector.slice(1);
            (selector === '.caption-block' ? h.imageHost : h.wrapper).append(target);
            h.plugin.init();
            target.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, isPrimary: true, button: 0, bubbles: true }));
            target.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, button: 0, bubbles: true }));
            target.click();
            expect(h.fileService.previewImg).not.toHaveBeenCalled();
            h.plugin.destroy();
            h.rootHost.remove();
        });
    }

    it("keeps image preview available for a readonly block", () => {
        const { plugin, doc, fileService, rootHost, wrapper } = makeHarness();
        doc.readonlyManager.isReadonly.mockReturnValue(true);
        const event = new MouseEvent("dblclick", { bubbles: true });
        Object.defineProperty(event, "target", { value: wrapper });

        expect(plugin.onImageMouseDown({
            getDefaultEvent: () => event,
        } as any)).toBe(true);
        expect(fileService.previewImg).toHaveBeenCalled();
        rootHost.remove();
    });

    it("rejects stale flow alignment after an image becomes floating", () => withClock(() => {
        const h = makeHarness();
        try {
            h.plugin.init();
            h.selectionValue.current = h.imageSelection;
            h.selection$.next(h.imageSelection);
            vi.advanceTimersByTime(250);
            h.placementMode.current = 'absolute';
            h.toolbarClicks.next({ name: 'align', value: 'center' });
            expect(h.imageBlock.updateProps).not.toHaveBeenCalled();
            h.placementMode.current = 'relative';
            h.toolbarClicks.next({ name: 'align', value: 'right' });
            expect(h.imageBlock.updateProps).toHaveBeenCalledTimes(1);
            expect(h.imageBlock.updateProps).toHaveBeenCalledWith({ align: 'right' });
        }
        finally {
            h.plugin.destroy();
            h.rootHost.remove();
        }
    }));

    it("rechecks placement before caption changes and keeps flow captions working", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date());
        const h = makeHarness();
        try {
            const title = { id: 'caption-new' };
            h.doc.schemas = { createSnapshot: vi.fn().mockName('createSnapshot').mockReturnValue(title) };
            const chain = h.doc.chain();
            chain.insertSnapshots = vi.fn().mockName('insertSnapshots').mockReturnValue(chain);
            h.plugin.init();
            h.selectionValue.current = h.imageSelection;
            h.selection$.next(h.imageSelection);
            vi.advanceTimersByTime(250);

            // A toolbar opened in flow can receive a stale action after layout changes.
            h.placementMode.current = 'absolute';
            h.toolbarClicks.next({ name: 'caption' });
            expect(h.doc.schemas.createSnapshot).not.toHaveBeenCalled();
            expect(chain.insertSnapshots).not.toHaveBeenCalled();
            h.imageBlock.childrenLength = 1;
            h.toolbarClicks.next({ name: 'caption' });
            expect(h.deleteBlocks).not.toHaveBeenCalled();

            h.placementMode.current = 'relative';
            h.toolbarClicks.next({ name: 'caption' });
            expect(h.deleteBlocks).toHaveBeenCalledTimes(1);
            expect(h.deleteBlocks).toHaveBeenCalledWith('img-1', 0, 1, true);
            h.imageBlock.childrenLength = 0;
            h.toolbarClicks.next({ name: 'caption' });
            expect(chain.insertSnapshots).toHaveBeenCalledTimes(1);
            expect(chain.insertSnapshots).toHaveBeenCalledWith('img-1', 0, [title]);
            expect(h.selectOrSetCursorAtBlock).toHaveBeenCalledTimes(1);
            expect(h.selectOrSetCursorAtBlock).toHaveBeenCalledWith(title.id, true);
            expect(h.run).toHaveBeenCalledTimes(1);

            vi.advanceTimersByTime(0);
            await flushMicrotasks();
        }
        finally {
            h.plugin.destroy();
            h.rootHost.remove();
            vi.useRealTimers();
        }
    });

    it("opens preview when an editable selected image receives the double click", () => {
        const { plugin, fileService, rootHost, imageHost, } = makeHarness();
        const img = imageHost.querySelector("img")!;
        imageHost.classList.add("selected");
        const event = new MouseEvent("dblclick", { bubbles: true });
        Object.defineProperty(event, "target", { value: img });

        expect(plugin.onImageMouseDown({
            getDefaultEvent: () => event,
        } as any)).toBe(true);
        expect(fileService.previewImg).toHaveBeenCalledTimes(1);
        expect(fileService.previewImg).toHaveBeenCalledWith({ el: img });
        rootHost.remove();
    });

    it("opens preview when pointer capture retargets an absolute image double click to its host", () => {
        const { plugin, fileService, rootHost, imageHost, placementMode, } = makeHarness();
        placementMode.current = "absolute";
        const img = imageHost.querySelector("img")!;
        const event = new MouseEvent("dblclick", { bubbles: true });
        Object.defineProperty(event, "target", { value: imageHost });

        expect(plugin.onImageMouseDown({
            getDefaultEvent: () => event,
        } as any)).toBe(true);
        expect(fileService.previewImg).toHaveBeenCalledTimes(1);
        expect(fileService.previewImg).toHaveBeenCalledWith({ el: img });
        rootHost.remove();
    });

    it("does not treat a flow image host or caption as the image surface", () => {
        const { plugin, fileService, rootHost, imageHost } = makeHarness();
        const caption = document.createElement("div");
        imageHost.append(caption);
        for (const target of [imageHost, caption]) {
            const event = new MouseEvent("dblclick", { bubbles: true });
            Object.defineProperty(event, "target", { value: target });
            expect(plugin.onImageMouseDown({ getDefaultEvent: () => event } as any)).toBeUndefined();
        }
        expect(fileService.previewImg).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it("does not preview from resize and resource action controls", () => {
        const { plugin, fileService, rootHost, wrapper } = makeHarness();
        const resizer = document.createElement("block-resizer");
        const shapeResizer = document.createElement("shape-resizer");
        const resourcePlaceholder = document.createElement("div");
        const retry = document.createElement("button");
        resourcePlaceholder.className = "bc-resource-placeholder";
        resourcePlaceholder.append(retry);
        wrapper.append(resizer, shapeResizer, resourcePlaceholder);

        for (const target of [resizer, shapeResizer, retry]) {
            const event = new MouseEvent("dblclick", { bubbles: true });
            Object.defineProperty(event, "target", { value: target });
            expect(plugin.onImageMouseDown({
                getDefaultEvent: () => event,
            } as any)).toBeUndefined();
        }

        expect(fileService.previewImg).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it("toolbar plugin alone does not take ownership of block body gestures", () => {
        const { plugin, doc, rootHost, wrapper } = makeHarness();
        plugin.init();
        wrapper.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
        expect(doc.selection.selectBlock).not.toHaveBeenCalled();
        expect(doc.dragController.startDrag).not.toHaveBeenCalled();
        plugin.destroy();
        rootHost.remove();
    });

    it("selects an image through the shared object pointerdown path", () => {
        const { plugin, doc, rootHost, wrapper, imageBlock } = makeHarness(true);
        plugin.init();

        wrapper.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));

        expect(doc.selection.selectBlock).toHaveBeenCalledWith(imageBlock as any);
        expect(doc.dragController.startDrag).toHaveBeenCalledWith(expect.any(PointerEvent), { kind: "origin-block", blockId: "img-1" }, { ghostLabel: "图片" });
        plugin.destroy();
        rootHost.remove();
    });

    it("free-drags an absolute image instead of reordering it", () => {
        const { plugin, doc, rootHost, wrapper, imageBlock, placementMode } = makeHarness(true);
        placementMode.current = "absolute";
        plugin.init();

        wrapper.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));

        expect(doc.selection.selectBlock).toHaveBeenCalledWith(imageBlock as any);
        expect(doc.placement.startDrag).toHaveBeenCalledWith(expect.any(PointerEvent), imageBlock as any);
        expect(doc.dragController.startDrag).not.toHaveBeenCalled();
        plugin.destroy();
        rootHost.remove();
    });

    it("does not start image dragging or replace selection from eight-way handles", () => {
        const { plugin, doc, rootHost, wrapper } = makeHarness(true);
        const resizer = document.createElement('shape-resizer');
        resizer.setAttribute('data-bc-placement-pick-ignore', '');
        const handle = document.createElement('button');
        resizer.append(handle);
        wrapper.append(resizer);
        plugin.init();
        handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
        expect(doc.selection.selectBlock).not.toHaveBeenCalled();
        expect(doc.dragController.startDrag).not.toHaveBeenCalled();
        expect(doc.placement.startDrag).not.toHaveBeenCalled();
        plugin.destroy();
        rootHost.remove();
    });

    it("re-publishes an already-selected image when its toolbar was closed", () => {
        const { plugin, doc, rootHost, wrapper, imageBlock, imageSelection, selectionValue, placementMode, } = makeHarness(true);
        placementMode.current = "absolute";
        selectionValue.current = imageSelection;
        plugin.init();

        wrapper.dispatchEvent(new PointerEvent("pointerdown", {
            bubbles: true,
            button: 0,
        }));

        expect(doc.selection.blur).toHaveBeenCalledTimes(1);
        expect(doc.selection.selectBlock).toHaveBeenCalledWith(imageBlock as any);
        plugin.destroy();
        rootHost.remove();
    });

    it("ignores image block whitespace so gap selection can handle it", () => {
        const { plugin, doc, rootHost, imageHost } = makeHarness(true);
        plugin.init();

        imageHost.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));

        expect(doc.selection.selectBlock).not.toHaveBeenCalled();
        expect(doc.dragController.startDrag).not.toHaveBeenCalled();
        plugin.destroy();
        rootHost.remove();
    });

    it("confirms image selection after a click that never enters dragging", () => {
        const { plugin, doc, rootHost, wrapper, imageBlock } = makeHarness(true);
        plugin.init();

        wrapper.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
        window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 }));

        expect(doc.selection.selectBlock).toHaveBeenCalledTimes(2);
        expect(doc.selection.selectBlock).toHaveBeenCalledWith(imageBlock as any);
        plugin.destroy();
        rootHost.remove();
    });

    it("does not confirm image selection after a real image drag", () => {
        const { plugin, doc, rootHost, wrapper, dragState$, dragState } = makeHarness(true);
        plugin.init();

        wrapper.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
        dragState.current = "dragging";
        dragState$.next("dragging");
        window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 }));

        expect(doc.selection.selectBlock).toHaveBeenCalledTimes(1);
        plugin.destroy();
        rootHost.remove();
    });

    it("confirms an absolute image selection when the pointer never starts dragging", () => {
        const { plugin, doc, rootHost, wrapper, imageBlock, placementMode } = makeHarness(true);
        placementMode.current = "absolute";
        plugin.init();

        wrapper.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
        window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 }));

        expect(doc.selection.selectBlock).toHaveBeenCalledTimes(2);
        expect(doc.selection.selectBlock).toHaveBeenCalledWith(imageBlock as any);
        plugin.destroy();
        rootHost.remove();
    });

    it("does not reconfirm an absolute image selection after free dragging", () => {
        const { plugin, doc, rootHost, wrapper, placementMode, placementDragState, placementState$, } = makeHarness(true);
        placementMode.current = "absolute";
        plugin.init();

        wrapper.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
        placementDragState.current = "dragging";
        placementState$.next("dragging");
        window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 }));

        expect(doc.selection.selectBlock).toHaveBeenCalledTimes(1);
        plugin.destroy();
        rootHost.remove();
    });

    for (const layout of ['over', 'under', 'inline', 'wrap', 'top-bottom']) {
        it(`rechecks layout capability before executing ${layout}`, () => withClock(() => {
            const { plugin, doc, rootHost, selection$, selectionValue, imageSelection, toolbarClicks } = makeHarness();
            try {
                plugin.init();
                selectionValue.current = imageSelection;
                selection$.next(imageSelection);
                vi.advanceTimersByTime(250);
                doc.placement.supportsObjectLayout.mockReturnValue(false);
                toolbarClicks.next({ name: 'object-layout', value: layout });
                expect(doc.placement.setObjectLayout).not.toHaveBeenCalled();
                expect(doc.crud.replaceWithSnapshots).not.toHaveBeenCalled();
            }
            finally {
                plugin.destroy();
                rootHost.remove();
            }
        }));
    }

    it("cancels delayed toolbar open when image selection is cleared", () => withClock(() => {
        const { plugin, doc, rootHost, selection$, selectionValue, imageSelection } = makeHarness();
        try {
            plugin.init();

            selectionValue.current = imageSelection;
            selection$.next(imageSelection);
            vi.advanceTimersByTime(50);
            selectionValue.current = null;
            selection$.next(null);
            vi.advanceTimersByTime(250);

            expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        }
        finally {
            plugin.destroy();
            rootHost.remove();
        }
    }));

    it("opens toolbar for selected image blocks", () => withClock(() => {
        const { plugin, doc, rootHost, selection$, selectionValue, imageSelection } = makeHarness();
        try {
            plugin.init();

            selectionValue.current = imageSelection;
            selection$.next(imageSelection);
            vi.advanceTimersByTime(250);

            expect(doc.overlayService.createConnectedOverlay).toHaveBeenCalled();
        }
        finally {
            plugin.destroy();
            rootHost.remove();
        }
    }));

    it("anchors the toolbar to the resize chrome instead of the image body", () => withClock(() => {
        const h = makeHarness();
        try {
            const chrome = document.createElement("shape-resizer");
            h.wrapper.appendChild(chrome);
            h.plugin.init();
            h.selectionValue.current = h.imageSelection;
            h.selection$.next(h.imageSelection);
            vi.advanceTimersByTime(250);
            const options = vi.mocked(h.doc.overlayService.createConnectedOverlay).mock.lastCall![0];
            expect(options.origin).toBe(chrome);
            expect(options.target).toBe(h.wrapper.querySelector("img"));
        }
        finally {
            h.plugin.destroy();
            h.rootHost.remove();
        }
    }));

    it("positions beside visible controls while aligning to the frame rather than the paint reserve", () => withClock(() => {
        const h = makeHarness();
        try {
            const chrome = document.createElement('shape-resizer');
            const frame = document.createElement('div');
            frame.className = 'shape-resizer__frame';
            const handle = document.createElement('button');
            handle.className = 'shape-resizer__handle';
            frame.append(handle);
            chrome.append(frame);
            h.wrapper.append(chrome);
            vi.spyOn(chrome, 'getBoundingClientRect').mockReturnValue(new DOMRect(88, 152, 184, 140));
            vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 200, 160, 80));
            const controlRect = vi.spyOn(handle, 'getBoundingClientRect').mockReturnValue(new DOMRect(256, 236, 8, 8));
            h.plugin.init();
            h.selectionValue.current = h.imageSelection;
            h.selection$.next(h.imageSelection);
            vi.advanceTimersByTime(250);
            const options = vi.mocked(h.doc.overlayService.createConnectedOverlay).mock.lastCall![0];
            const initial = options.getOriginRect();
            expect([initial.left, initial.top, initial.right, initial.bottom]).toEqual([100, 200, 264, 280]);
            // A rotated knob can extend past the image; remeasurement clears its real edge.
            controlRect.mockReturnValue(new DOMRect(286, 236, 8, 8));
            expect(options.getOriginRect().right).toBe(294);
            expect(options.getOriginRect().top).toBe(200);
            frame.remove();
            const image = h.wrapper.querySelector('img')!;
            vi.spyOn(image, 'getBoundingClientRect').mockReturnValue(new DOMRect(120, 220, 160, 80));
            expect(options.getOriginRect().top).toBe(220);
        }
        finally {
            h.plugin.destroy();
            h.rootHost.remove();
        }
    }));

    it("rebinds the toolbar and actions when another image is selected", () => withClock(() => {
        const h = makeHarness();
        try {
            const secondHost = document.createElement("div");
            const secondWrapper = document.createElement("div");
            const secondImage = document.createElement("img");
            secondHost.setAttribute("data-block-id", "img-2");
            secondWrapper.className = "img-wrapper";
            secondWrapper.appendChild(secondImage);
            secondHost.appendChild(secondWrapper);
            h.rootHost.appendChild(secondHost);
            const secondBlock = {
                id: "img-2",
                flavour: "image",
                nodeType: BlockNodeType.void,
                hostElement: secondHost,
                props: { src: "https://example.com/b.png" },
                childrenLength: 0,
                updateProps: vi.fn().mockName("secondImage.updateProps"),
                onPropsChange: new Subject<void>(),
                onDestroy$: new Subject<void>(),
            };
            const secondSelection = {
                isInSameBlock: true,
                anchor: { type: "selected" },
                head: { type: "selected" },
                firstBlock: secondBlock,
                firstBlockId: secondBlock.id,
                commonParent: secondBlock.id,
            };
            h.doc.getBlockById.mockImplementation((id: string) => id === secondBlock.id ? secondBlock : h.imageBlock);
            h.plugin.init();

            h.selectionValue.current = h.imageSelection;
            h.selection$.next(h.imageSelection);
            vi.advanceTimersByTime(250);
            h.selectionValue.current = secondSelection;
            h.selection$.next(secondSelection);
            vi.advanceTimersByTime(250);

            expect(h.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(2);
            expect(vi.mocked(h.doc.overlayService.createConnectedOverlay).mock.calls[0][0].target)
                .toBe(h.imageHost.querySelector("img"));
            expect(vi.mocked(h.doc.overlayService.createConnectedOverlay).mock.calls[1][0].target)
                .toBe(secondImage);

            h.toolbarClicks.next({ name: "align", value: "right" });
            expect(h.imageBlock.updateProps).not.toHaveBeenCalled();
            expect(secondBlock.updateProps).toHaveBeenCalledTimes(1);
            expect(secondBlock.updateProps).toHaveBeenCalledWith({ align: "right" });
        }
        finally {
            h.plugin.destroy();
            h.rootHost.remove();
        }
    }));

    it("does not open toolbar for readonly image blocks", () => withClock(() => {
        const { plugin, doc, rootHost, selection$, selectionValue, imageSelection } = makeHarness();
        try {
            doc.readonlyManager.isReadonly.mockReturnValue(true);
            plugin.init();

            selectionValue.current = imageSelection;
            selection$.next(imageSelection);
            vi.advanceTimersByTime(250);

            expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        }
        finally {
            plugin.destroy();
            rootHost.remove();
        }
    }));

    it("does not open the delayed toolbar when the selected image block is stale", () => withClock(() => {
        const { plugin, doc, rootHost, selection$, selectionValue, imageSelection } = makeHarness();
        try {
            plugin.init();

            selectionValue.current = imageSelection;
            selection$.next(imageSelection);
            doc.getBlockById.mockImplementation(() => {
                throw new Error("missing");
            });
            vi.advanceTimersByTime(250);

            expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        }
        finally {
            plugin.destroy();
            rootHost.remove();
        }
    }));

    it("does not run toolbar actions when the image block becomes stale", () => withClock(() => {
        const { plugin, doc, rootHost, selection$, selectionValue, imageSelection, imageBlock } = makeHarness();
        try {
            plugin.init();

            selectionValue.current = imageSelection;
            selection$.next(imageSelection);
            vi.advanceTimersByTime(250);
            const onItemClicked = (vi.mocked(doc.overlayService.createConnectedOverlay).mock.results.at(-1)?.value).componentRef.instance.onItemClicked as Subject<any>;

            doc.getBlockById.mockImplementation(() => {
                throw new Error("missing");
            });
            onItemClicked.next({ name: "align", value: "center" });

            expect(imageBlock.updateProps).not.toHaveBeenCalled();
        }
        finally {
            plugin.destroy();
            rootHost.remove();
        }
    }));

    it("switches image layout through the document manager", () => withClock(() => {
        const h = makeHarness();
        try {
            h.plugin.init();

            h.selectionValue.current = h.imageSelection;
            h.selection$.next(h.imageSelection);
            vi.advanceTimersByTime(250);
            h.toolbarClicks.next({ name: "object-layout", value: "over" });

            expect(h.doc.placement.setObjectLayout).toHaveBeenCalledTimes(1);

            expect(h.doc.placement.setObjectLayout).toHaveBeenCalledWith(h.imageBlock as any, "over");
        }
        finally {
            h.plugin.destroy();
            h.rootHost.remove();
        }
    }));

    it("switches a floating image layout through the document manager", () => withClock(() => {
        const h = makeHarness();
        try {
            h.placementMode.current = "absolute";
            h.plugin.init();

            h.selectionValue.current = h.imageSelection;
            h.selection$.next(h.imageSelection);
            vi.advanceTimersByTime(250);
            h.toolbarClicks.next({ name: "object-layout", value: "under" });

            expect(h.doc.placement.setObjectLayout).toHaveBeenCalledWith(h.imageBlock as any, "under");
            expect(h.doc.placement.setObjectLayout).toHaveBeenCalledTimes(1);
        }
        finally {
            h.plugin.destroy();
            h.rootHost.remove();
        }
    }));

    it("moves a floating image one stack step through the document manager", () => withClock(() => {
        const h = makeHarness();
        try {
            h.placementMode.current = "absolute";
            h.plugin.init();

            h.selectionValue.current = h.imageSelection;
            h.selection$.next(h.imageSelection);
            vi.advanceTimersByTime(250);
            h.toolbarClicks.next({ name: "move-forward" });
            h.toolbarClicks.next({ name: "move-backward" });

            expect(h.doc.placement.moveForward).toHaveBeenCalledTimes(1);

            expect(h.doc.placement.moveForward).toHaveBeenCalledWith(h.imageBlock as any);
            expect(h.doc.placement.moveBackward).toHaveBeenCalledTimes(1);
            expect(h.doc.placement.moveBackward).toHaveBeenCalledWith(h.imageBlock as any);
            expect(h.imageBlock.updateProps).not.toHaveBeenCalled();
        }
        finally {
            h.plugin.destroy();
            h.rootHost.remove();
        }
    }));

    it("ignores a disabled stack toolbar item", () => withClock(() => {
        const h = makeHarness();
        try {
            h.placementMode.current = "absolute";
            h.plugin.init();

            h.selectionValue.current = h.imageSelection;
            h.selection$.next(h.imageSelection);
            vi.advanceTimersByTime(250);
            h.toolbarClicks.next({ name: "move-forward", disabled: true });

            expect(h.doc.placement.moveForward).not.toHaveBeenCalled();
        }
        finally {
            h.plugin.destroy();
            h.rootHost.remove();
        }
    }));

    it("replaces a relative image in place without reanchoring it", () => withClock(() => {
        const h = makeHarness();
        try {
            h.doc.model.toSnapshot.mockReturnValue({
                id: "img-1",
                flavour: "image",
                nodeType: BlockNodeType.block,
                props: { src: "https://example.com/a.png", width: 320, height: 180 },
                meta: {},
                children: [],
            });
            h.plugin.init();

            h.selectionValue.current = h.imageSelection;
            h.selection$.next(h.imageSelection);
            vi.advanceTimersByTime(250);
            h.toolbarClicks.next({ name: "object-layout", value: "inline" });

            const paragraph = vi.mocked(h.replaceWithSnapshots).mock.lastCall![1][0];
            expect(h.doc.placement.resolveFlowAnchor).not.toHaveBeenCalled();
            expect(h.doc.placement.reanchorToFlow).not.toHaveBeenCalled();
            expect(h.crudTransact).toHaveBeenCalledTimes(1);
            expect(h.replaceWithSnapshots).toHaveBeenCalledTimes(1);
            expect(h.replaceWithSnapshots).toHaveBeenCalledWith("img-1", [paragraph]);
            expect(paragraph.children[0]).toEqual({
                insert: { image: "https://example.com/a.png" },
                attributes: { width: 320, height: 180 },
            });
            expect(h.nextTick).toHaveBeenCalledTimes(1);
            expect(h.selectOrSetCursorAtBlock).toHaveBeenCalledTimes(1);
            expect(h.selectOrSetCursorAtBlock).toHaveBeenCalledWith(paragraph.id, false);
            expect(h.run).toHaveBeenCalledTimes(1);
        }
        finally {
            h.plugin.destroy();
            h.rootHost.remove();
        }
    }));

    it("converts a relative image directly to wrap-left or wrap-right from the layout popup", () => withClock(() => {
        for (const [value, expected] of [
            ["wrap-left", { side: "right", x: 0 }],
            ["wrap-right", { side: "left", x: 1 }],
        ] as const) {
            const h = makeHarness();
            try {
                h.doc.model.toSnapshot.mockReturnValue({
                    id: "img-1",
                    flavour: "image",
                    nodeType: BlockNodeType.block,
                    props: { src: "https://example.com/a.png", width: 320, height: 180 },
                    meta: {},
                    children: [],
                });
                h.plugin.init();

                h.selectionValue.current = h.imageSelection;
                h.selection$.next(h.imageSelection);
                vi.advanceTimersByTime(250);
                h.toolbarClicks.next({ name: "object-layout", value });

                const paragraph = vi.mocked(h.replaceWithSnapshots).mock.lastCall![1][0];
                expect(h.doc.placement.resolveFlowAnchor).not.toHaveBeenCalled();
                expect(h.doc.placement.reanchorToFlow).not.toHaveBeenCalled();
                expect(h.replaceWithSnapshots).toHaveBeenCalledTimes(1);
                expect(h.replaceWithSnapshots).toHaveBeenCalledWith("img-1", [paragraph]);
                expect(paragraph.children[0]).toEqual({
                    insert: { image: "https://example.com/a.png" },
                    attributes: {
                        width: 320,
                        height: 180,
                        wrap: true,
                        side: expected.side,
                        x: expected.x,
                        gap: 12,
                    },
                });
            }
            finally {
                h.plugin.destroy();
                h.rootHost.remove();
            }
        }
    }));

    it("reanchors an absolute image before replacing it with an inline paragraph", () => withClock(() => {
        const h = makeHarness();
        try {
            h.placementMode.current = "absolute";
            h.doc.model.toSnapshot.mockReturnValue({
                id: "img-1",
                flavour: "image",
                nodeType: BlockNodeType.block,
                props: {
                    src: "https://example.com/a.png",
                    position: "24 32",
                },
                meta: {},
                children: [],
            });
            h.plugin.init();

            h.selectionValue.current = h.imageSelection;
            h.selection$.next(h.imageSelection);
            vi.advanceTimersByTime(250);
            h.toolbarClicks.next({ name: "object-layout", value: "inline" });

            expect(h.doc.placement.resolveFlowAnchor).toHaveBeenCalledTimes(1);

            expect(h.doc.placement.resolveFlowAnchor).toHaveBeenCalledWith(h.imageBlock);
            expect(h.doc.placement.reanchorToFlow).toHaveBeenCalledTimes(1);
            expect(h.doc.placement.reanchorToFlow).toHaveBeenCalledWith(h.imageBlock, {
                parentId: "root",
                anchorBlockId: "paragraph-1",
                side: "after",
            });
            expect(h.replaceWithSnapshots).toHaveBeenCalledTimes(1);
            expect(h.selectOrSetCursorAtBlock).toHaveBeenCalledTimes(1);
        }
        finally {
            h.plugin.destroy();
            h.rootHost.remove();
        }
    }));

    it("falls back to a wrapped paragraph when an absolute image covers no text", () => withClock(() => {
        const h = makeHarness();
        try {
            h.placementMode.current = "absolute";
            h.doc.placement.getState.mockReturnValue({
                mode: "absolute",
                x: 36,
                y: 32,
                layer: "over",
            });
            h.doc.model.toSnapshot.mockReturnValue({
                id: "img-1",
                flavour: "image",
                nodeType: BlockNodeType.block,
                props: { src: "https://example.com/a.png", width: 320, height: 180 },
                meta: {},
                children: [],
            });
            h.plugin.init();

            h.selectionValue.current = h.imageSelection;
            h.selection$.next(h.imageSelection);
            vi.advanceTimersByTime(250);
            h.toolbarClicks.next({ name: "object-layout", value: "wrap" });

            const paragraph = vi.mocked(h.replaceWithSnapshots).mock.lastCall![1][0];
            expect(paragraph.children[0]).toEqual({
                insert: { image: "https://example.com/a.png" },
                attributes: {
                    width: 320,
                    height: 180,
                    wrap: true,
                    side: "right",
                    x: 0,
                    gap: 12,
                },
            });
            expect(h.doc.placement.resolveFlowAnchor).toHaveBeenCalledTimes(1);
            expect(h.doc.placement.resolveFlowAnchor).toHaveBeenCalledWith(h.imageBlock);
            expect(h.doc.placement.reanchorToFlow).toHaveBeenCalledTimes(1);
            expect(h.doc.placement.setObjectLayout).not.toHaveBeenCalled();
        }
        finally {
            h.plugin.destroy();
            h.rootHost.remove();
        }
    }));

    it("reanchors an absolute image to root flow before enabling wrapping", () => withClock(() => {
        const h = makeHarness();
        try {
            h.placementMode.current = "absolute";
            h.doc.placement.getState.mockReturnValue({
                mode: "absolute",
                x: 36,
                y: 32,
                layer: "over",
            });
            h.doc.model.toSnapshot.mockReturnValue({
                id: "img-1",
                flavour: "image",
                nodeType: BlockNodeType.block,
                props: { src: "https://example.com/a.png", width: 320, height: 180 },
                meta: {},
                children: [{
                        id: "caption-1",
                        flavour: "caption",
                        nodeType: BlockNodeType.editable,
                        props: {},
                        meta: {},
                        children: [{ insert: "说明", attributes: { bold: true } }],
                    }],
            });
            h.plugin.init();

            h.selectionValue.current = h.imageSelection;
            h.selection$.next(h.imageSelection);
            vi.advanceTimersByTime(250);
            h.toolbarClicks.next({ name: "object-layout", value: "wrap" });

            expect(h.doc.placement.resolveFlowAnchor).toHaveBeenCalledTimes(1);

            expect(h.doc.placement.resolveFlowAnchor).toHaveBeenCalledWith(h.imageBlock);
            expect(h.doc.placement.reanchorToFlow).toHaveBeenCalledTimes(1);
            expect(h.doc.placement.reanchorToFlow).toHaveBeenCalledWith(h.imageBlock, expect.anything());
            expect(h.replaceWithSnapshots).toHaveBeenCalledTimes(1);
            expect(h.applyTextDelta).not.toHaveBeenCalled();
            expect(h.deleteBlocks).not.toHaveBeenCalled();
            expect(h.setSelection).not.toHaveBeenCalled();
        }
        finally {
            h.plugin.destroy();
            h.rootHost.remove();
        }
    }));

    it("keeps an absolute image when it cannot be reanchored", () => withClock(() => {
        const h = makeHarness();
        try {
            h.placementMode.current = "absolute";
            h.doc.placement.reanchorToFlow.mockReturnValue(false);
            h.doc.model.toSnapshot.mockReturnValue({
                id: "img-1",
                flavour: "image",
                nodeType: BlockNodeType.block,
                props: {
                    src: "https://example.com/a.png",
                    position: "24 32",
                },
                meta: {},
                children: [],
            });
            h.plugin.init();

            h.selectionValue.current = h.imageSelection;
            h.selection$.next(h.imageSelection);
            vi.advanceTimersByTime(250);
            h.toolbarClicks.next({ name: "object-layout", value: "inline" });

            expect(h.replaceWithSnapshots).not.toHaveBeenCalled();
            expect(h.selectOrSetCursorAtBlock).not.toHaveBeenCalled();
            expect(h.doc.messageService.warn).toHaveBeenCalledTimes(1);
            expect(h.doc.messageService.warn).toHaveBeenCalledWith("图片无法回到正文位置，未转换为嵌入型");
        }
        finally {
            h.plugin.destroy();
            h.rootHost.remove();
        }
    }));

    it("waits for a local image upload before converting it to inline", () => withClock(() => {
        const h = makeHarness();
        try {
            const localSrc = "__blockcraft_local__:blob:test";
            h.imageBlock.props.src = localSrc;
            h.doc.model.toSnapshot.mockImplementation(() => ({
                id: "img-1",
                flavour: "image",
                nodeType: BlockNodeType.block,
                props: { src: h.imageBlock.props.src, width: 320, height: 180 },
                meta: {},
                children: [],
            }));
            h.plugin.init();

            h.selectionValue.current = h.imageSelection;
            h.selection$.next(h.imageSelection);
            vi.advanceTimersByTime(250);
            h.toolbarClicks.next({ name: "object-layout", value: "inline" });

            expect(h.replaceWithSnapshots).not.toHaveBeenCalled();
            expect(h.doc.messageService.warn).toHaveBeenCalledTimes(1);
            expect(h.doc.messageService.warn).toHaveBeenCalledWith("图片正在上传，完成后将自动转为嵌入型");

            h.imageBlock.props.src = "https://example.com/uploaded.png";
            h.imageBlock.onPropsChange.next();

            const paragraph = vi.mocked(h.replaceWithSnapshots).mock.lastCall![1][0];
            expect(h.replaceWithSnapshots).toHaveBeenCalledTimes(1);
            expect(paragraph.children[0].insert).toEqual({
                image: "https://example.com/uploaded.png",
            });
        }
        finally {
            h.plugin.destroy();
            h.rootHost.remove();
        }
    }));

    it("keeps the image block when a deferred inline conversion upload fails", () => withClock(() => {
        const h = makeHarness();
        try {
            h.imageBlock.props.src = "__blockcraft_local__:blob:test";
            h.doc.model.toSnapshot.mockImplementation(() => ({
                id: "img-1",
                flavour: "image",
                nodeType: BlockNodeType.block,
                props: { src: h.imageBlock.props.src },
                meta: {},
                children: [],
            }));
            h.plugin.init();

            h.selectionValue.current = h.imageSelection;
            h.selection$.next(h.imageSelection);
            vi.advanceTimersByTime(250);
            h.toolbarClicks.next({ name: "object-layout", value: "inline" });

            h.imageBlock.props.src = "";
            h.imageBlock.onPropsChange.next();

            expect(h.replaceWithSnapshots).not.toHaveBeenCalled();
            expect(h.doc.messageService.warn).toHaveBeenCalledWith("图片上传失败，未转换为嵌入型");
        }
        finally {
            h.plugin.destroy();
            h.rootHost.remove();
        }
    }));

    it("keeps an empty-src image block unchanged", () => withClock(() => {
        const h = makeHarness();
        try {
            h.doc.model.toSnapshot.mockReturnValue({
                id: "img-1",
                flavour: "image",
                nodeType: BlockNodeType.block,
                props: { src: "" },
                meta: {},
                children: [],
            });
            h.plugin.init();

            h.selectionValue.current = h.imageSelection;
            h.selection$.next(h.imageSelection);
            vi.advanceTimersByTime(250);
            h.toolbarClicks.next({ name: "object-layout", value: "inline" });

            expect(h.replaceWithSnapshots).not.toHaveBeenCalled();
            expect(h.doc.messageService.warn).toHaveBeenCalledTimes(1);
            expect(h.doc.messageService.warn).toHaveBeenCalledWith("图片地址为空，无法转换为嵌入型");
        }
        finally {
            h.plugin.destroy();
            h.rootHost.remove();
        }
    }));

    it("ignores readonly state changes while the live selection is stale", () => {
        const { plugin, doc, rootHost, selectionValue, readonlyState$ } = makeHarness();
        const staleSelection = {
            anchor: { blockId: "missing", type: "selected" },
            head: { blockId: "missing", type: "selected" },
            commonParent: "missing",
        } as any;
        Object.defineProperty(staleSelection, "firstBlock", {
            get: () => {
                throw new Error("Block not found: missing");
            },
        });
        selectionValue.current = staleSelection;
        plugin.init();

        expect(() => readonlyState$.next()).not.toThrow();

        plugin.destroy();
        rootHost.remove();
    });

    it("does not open toolbar for image gap cursor", () => withClock(() => {
        const { plugin, doc, rootHost, selection$, selectionValue, imageGapSelection } = makeHarness();
        try {
            plugin.init();

            selectionValue.current = imageGapSelection;
            selection$.next(imageGapSelection);
            vi.advanceTimersByTime(250);

            expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        }
        finally {
            plugin.destroy();
            rootHost.remove();
        }
    }));

    it("keeps image toolbar available for flow images when layoutControls is false, while hiding it for floating or grouped images", () => withClock(() => {
        const h = makeHarness();
        const policyChanges$ = new Subject<void>();
        const policy = { native: { layoutControls: false, flowMediaControls: true }, imageEnabled: true };
        let grouped = false;
        h.doc.placement.isInObjectGroup = () => grouped;
        h.doc.interaction = {
            get: () => ({ enabled: policy.imageEnabled, contentSelection: false }),
            policy: { get native() { return policy.native; } },
            policyChanges$,
        };
        try {
            h.plugin.init();
            // Flow image in focus mode: toolbar opens
            h.placementMode.current = "relative";
            h.selectionValue.current = h.imageSelection;
            h.selection$.next(h.imageSelection);
            vi.advanceTimersByTime(250);
            expect(h.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);

            // Absolute floating image in focus mode: toolbar does not open
            h.plugin.closeToolbar();
            h.doc.overlayService.createConnectedOverlay.mockClear();
            h.placementMode.current = "absolute";
            h.selection$.next(h.imageSelection);
            vi.advanceTimersByTime(250);
            expect(h.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();

            // Switching floating image into mixed mode opens toolbar, then switching back to focus closes it
            policy.native = { layoutControls: true, flowMediaControls: true };
            policyChanges$.next();
            vi.advanceTimersByTime(250);
            expect(h.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
            policy.native = { layoutControls: false, flowMediaControls: true };
            policyChanges$.next();
            expect(h.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);

            // Grouped image in focus mode: toolbar does not open
            h.doc.overlayService.createConnectedOverlay.mockClear();
            h.placementMode.current = "relative";
            grouped = true;
            h.selection$.next(h.imageSelection);
            vi.advanceTimersByTime(250);
            expect(h.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();

            // Explicit imageToolbar.enabled=false hides flow image toolbar too
            grouped = false;
            policy.imageEnabled = false;
            policyChanges$.next();
            h.selection$.next(h.imageSelection);
            vi.advanceTimersByTime(250);
            expect(h.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        }
        finally {
            h.plugin.destroy();
            h.rootHost.remove();
        }
    }));

    it("tears down document pointer and readonly observers on destroy", () => withClock(() => {
        const { plugin, doc, rootHost, wrapper, selection$, selectionValue, imageSelection, readonlySub } = makeHarness();
        try {
            plugin.init();

            selectionValue.current = imageSelection;
            selection$.next(imageSelection);
            plugin.destroy();
            vi.advanceTimersByTime(250);
            wrapper.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));

            expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
            expect(doc.selection.selectBlock).not.toHaveBeenCalled();
            expect(doc.dragController.startDrag).not.toHaveBeenCalled();
            expect(readonlySub.unsubscribe).toHaveBeenCalledTimes(1);
        }
        finally {
            plugin.destroy();
            rootHost.remove();
        }
    }));
});
