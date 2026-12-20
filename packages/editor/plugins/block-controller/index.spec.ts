import { BehaviorSubject, Subject } from "rxjs";
import { BlockNodeType } from "../../framework";
import { BlockSelection } from "../../framework/modules/selection/blockSelection";
import { BlockControllerPlugin } from "./index";

describe("BlockControllerPlugin selection range handling", () => {
    const makeDragHarness = () => {
        const plugin = new BlockControllerPlugin();
        const host = document.createElement("button");
        const block = { id: "p1", isReadonly: false };
        const state$ = new BehaviorSubject<string>("idle");
        const trigger = {
            menuDisabled: false,
            openPinnedMenu: vi.fn().mockName('openPinnedMenu').mockImplementation((select: () => void) => select()),
            cdr: { detectChanges: vi.fn().mockName("detectChanges") },
        };
        const dragController = {
            get state() { return state$.value; },
            state$,
            startDrag: vi.fn().mockName("startDrag").mockImplementation(() => state$.next("armed")),
        };
        (plugin as any).doc = {
            onDestroy$: new Subject<void>(),
            getBlockById: () => block,
            selection: { value: null, selectBlock: vi.fn().mockName('selectBlock') },
            dragController,
        };
        (plugin as any)._activeBlock = block;
        (plugin as any)._cpr = { location: { nativeElement: host }, instance: trigger, setInput: vi.fn().mockName('setInput') };
        plugin.addDraggable();
        return { plugin, host, trigger, state$, dragController, block, doc: (plugin as any).doc };
    };

    it("keeps the hovered menu enabled for a press and release without dragging", () => {
        const { plugin, host, trigger, state$ } = makeDragHarness();
        host.dispatchEvent(new PointerEvent("pointerdown", { button: 0 }));
        expect(state$.value).toBe("armed");
        expect(trigger.menuDisabled).toBe(false);
        state$.next("idle");
        host.dispatchEvent(new MouseEvent("click"));
        expect(trigger.menuDisabled).toBe(false);
        expect(trigger.cdr.detectChanges).not.toHaveBeenCalled();
        (plugin as any)._sub.unsubscribe();
    });

    it('skips the table-owned handle without arming a generic drag or click selection', () => {
        const { plugin, host, block, doc, dragController } = makeDragHarness();
        (block as any).flavour = 'table';
        document.body.appendChild(host);
        host.dispatchEvent(new PointerEvent('pointerdown', { button: 0, pointerId: 1, bubbles: true }));
        host.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, bubbles: true }));
        expect(dragController.startDrag).not.toHaveBeenCalled();
        expect(doc.selection.selectBlock).not.toHaveBeenCalled();
        expect((plugin as any)._activeBlock).toBeNull();
        (plugin as any)._sub.unsubscribe();
        host.remove();
    });

    it("disables the menu only during a real drag and restores it on cancel", () => {
        const { plugin, host, trigger, state$ } = makeDragHarness();
        host.dispatchEvent(new PointerEvent("pointerdown", { button: 0 }));
        state$.next("dragging");
        expect(trigger.menuDisabled).toBe(true);
        state$.next("dropping");
        expect(trigger.cdr.detectChanges).toHaveBeenCalledTimes(1);
        state$.next("idle");
        expect(trigger.menuDisabled).toBe(false);
        expect(trigger.cdr.detectChanges).toHaveBeenCalledTimes(2);
        state$.next("dragging");
        expect(trigger.menuDisabled).toBe(false);
        (plugin as any)._sub.unsubscribe();
    });

    it("does not disable the menu when drag start is rejected", () => {
        const { plugin, host, trigger, state$, dragController } = makeDragHarness();
        dragController.startDrag.mockImplementation(() => {
        });
        host.dispatchEvent(new PointerEvent("pointerdown", { button: 0 }));
        expect(dragController.startDrag).toHaveBeenCalledTimes(1);
        expect(trigger.menuDisabled).toBe(false);
        state$.next("dragging");
        expect(trigger.menuDisabled).toBe(false);
        (plugin as any)._sub.unsubscribe();
    });

    it('selects the whole block only after releasing the handle without dragging', () => {
        const { plugin, host, block, doc, state$, trigger } = makeDragHarness();
        document.body.appendChild(host);
        const down = new PointerEvent('pointerdown', { button: 0, pointerId: 1, bubbles: true, cancelable: true });
        host.dispatchEvent(down);
        expect(down.defaultPrevented).toBe(true);
        expect(doc.selection.selectBlock).not.toHaveBeenCalled();
        state$.next('idle');
        host.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, bubbles: true }));
        expect(doc.selection.selectBlock).toHaveBeenCalledTimes(1);
        expect(doc.selection.selectBlock).toHaveBeenCalledWith(block as any);
        expect(trigger.openPinnedMenu).toHaveBeenCalledTimes(1);
        expect((plugin as any)._handleClick).toBeUndefined();
        (plugin as any)._sub.unsubscribe();
        host.remove();
    });

    it('allows whole-block selection when a locked block cannot be dragged', () => {
        const { plugin, host, block, doc, dragController } = makeDragHarness();
        block.isReadonly = true;
        document.body.appendChild(host);
        host.dispatchEvent(new PointerEvent('pointerdown', { button: 0, pointerId: 1, bubbles: true }));
        host.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, bubbles: true }));
        expect(dragController.startDrag).not.toHaveBeenCalled();
        expect(doc.selection.selectBlock).toHaveBeenCalledTimes(1);
        expect(doc.selection.selectBlock).toHaveBeenCalledWith(block as any);
        (plugin as any)._sub.unsubscribe();
        host.remove();
    });

    for (const reason of ['drag', 'escape', 'cancel', 'blur', 'destroy', 'outside'] as const) {
        it(`does not select the pressed block after ${reason}`, () => {
            const { plugin, host, doc, state$, trigger } = makeDragHarness();
            document.body.appendChild(host);
            host.dispatchEvent(new PointerEvent('pointerdown', { button: 0, pointerId: 1, bubbles: true }));
            if (reason === 'drag')
                state$.next('dragging');
            if (reason === 'escape')
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
            if (reason === 'cancel')
                window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1 }));
            if (reason === 'blur')
                window.dispatchEvent(new Event('blur'));
            if (reason === 'destroy')
                (plugin as any)._sub.unsubscribe();
            const target = reason === 'outside' ? document.body : host;
            target.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, bubbles: true }));
            expect(doc.selection.selectBlock).not.toHaveBeenCalled();
            expect(trigger.openPinnedMenu).not.toHaveBeenCalled();
            expect((plugin as any)._handleClick).toBeUndefined();
            (plugin as any)._sub.unsubscribe();
            host.remove();
        });
    }

    it("adds the built-in appearance section only for an editable non-leaf block", () => {
        const plugin = new BlockControllerPlugin();
        const block = { id: "p1", flavour: "paragraph", nodeType: BlockNodeType.editable };
        const doc = {
            selection: { value: null },
            schemas: {
                get: vi.fn().mockName("getSchema").mockReturnValue({ metadata: { isLeaf: false } }),
            },
        };
        (plugin as any).doc = doc;

        const sections = (plugin as any).resolveAppearanceMenu({
            activeBlock: block,
            doc,
        });

        expect(sections.length).toBe(1);
        expect(sections[0].key).toBe("block-appearance");
        expect(sections[0].items[0].type).toBe("dropdown");
        expect(sections[0].items[0].label).toBe("颜色");
        expect(sections[0].items[0].menuWidth).toBe(240);
        expect(sections[0].items[0].items[0].componentInputs).toEqual({
            block,
            doc,
            targetBlockIds: ["p1"],
            selectionBlockIds: ["p1"],
        });

        doc.schemas.get.mockReturnValue({ metadata: { isLeaf: true } });
        expect((plugin as any).resolveAppearanceMenu({ activeBlock: block, doc })).toEqual([]);

        doc.schemas.get.mockReturnValue({ metadata: { isLeaf: false } });
        expect((plugin as any).resolveAppearanceMenu({
            activeBlock: { ...block, nodeType: BlockNodeType.void },
            doc,
        })).toEqual([]);
    });

    const makeHarness = () => {
        const rootHost = document.createElement("div");
        const p1Host = document.createElement("p");
        const p2Host = document.createElement("p");
        const outsideHost = document.createElement("p");
        rootHost.append(p1Host, p2Host, outsideHost);
        document.body.appendChild(rootHost);

        const root = {
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            hostElement: rootHost,
            childrenIds: ["p1", "p2", "outside"],
            childrenLength: 3,
        };
        const makeBlock = (id: string, hostElement: HTMLElement, index: number) => ({
            id,
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            hostElement,
            parentId: "root",
            parentBlock: root,
            props: { depth: 0 },
            textLength: 1,
            getIndexOfParent: () => index,
        });
        const p1 = makeBlock("p1", p1Host, 0);
        const p2 = makeBlock("p2", p2Host, 1);
        const outside = makeBlock("outside", outsideHost, 2);
        const blocks: Record<string, any> = { root, p1, p2, outside };
        const queryBlocksBetween = vi.fn().mockName("queryBlocksBetween").mockImplementation((from: {
            id: string;
        }, to: {
            id: string;
        }, contain = false) => {
            const fromIndex = root.childrenIds.indexOf(from.id);
            const toIndex = root.childrenIds.indexOf(to.id);
            return root.childrenIds.slice(Math.min(fromIndex, toIndex) + (contain ? 0 : 1), Math.max(fromIndex, toIndex) + (contain ? 1 : 0));
        });
        const selection = (from: number, to: number) => new BlockSelection({ blockId: "root", type: "boundary", index: from, block: root } as any, { blockId: "root", type: "boundary", index: to, block: root } as any, "root", id => blocks[id], (a, b) => blocks[a].hostElement.compareDocumentPosition(blocks[b].hostElement));
        const doc = {
            selection: { value: null as BlockSelection | null },
            queryBlocksBetween,
            getBlockById: (id: string) => blocks[id],
        };
        const plugin = new BlockControllerPlugin();
        (plugin as any).doc = doc;

        return { plugin, doc, p1, p2, outside, rootHost, selection, queryBlocksBetween };
    };

    it("does not resolve an active range block for a boundary range covering one block", () => {
        const { plugin, rootHost, selection, queryBlocksBetween } = makeHarness();
        const sel = selection(0, 1);

        expect((plugin as any).resolveSelectionActiveBlock(sel)).toBeNull();
        expect(queryBlocksBetween).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it("resolves the first selected block for a boundary range covering multiple blocks", () => {
        const { plugin, p1, rootHost, selection, queryBlocksBetween } = makeHarness();
        const sel = selection(0, 2);

        expect((plugin as any).resolveSelectionActiveBlock(sel)).toBe(p1);
        expect(queryBlocksBetween).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it("targets the writable editable subset of a mixed multi-block range", () => {
        const { plugin, doc, p1, p2, rootHost, selection } = makeHarness();
        doc.selection.value = selection(0, 2);
        (doc as any).isReadonly = false;
        (doc as any).schemas = {
            get: vi.fn().mockName("getSchema").mockReturnValue({ metadata: { isLeaf: false } }),
        };
        (doc as any).readonlyManager = {
            isReadonly: vi.fn().mockName("isReadonly").mockReturnValue(false),
            containsReadonly: vi.fn().mockName("containsReadonly").mockReturnValue(false),
        };

        const sections = (plugin as any).resolveAppearanceMenu({ activeBlock: p1, doc });

        const picker = sections[0].items[0].items[0];
        expect(picker.componentInputs.targetBlockIds).toEqual(["p1", "p2"]);
        expect(picker.componentInputs.selectionBlockIds).toEqual(["p1", "p2"]);
        expect(sections[0].items[0].readonlyBehavior).toBe("allow");

        (doc as any).readonlyManager.isReadonly.mockImplementation((id: string) => id === "p2");
        expect((plugin as any).resolveAppearanceMenu({ activeBlock: p1, doc })[0]
            .items[0].items[0].componentInputs.targetBlockIds).toEqual(["p1"]);

        (doc as any).readonlyManager.isReadonly.mockReturnValue(false);
        p2.nodeType = BlockNodeType.void;
        expect((plugin as any).resolveAppearanceMenu({ activeBlock: p1, doc })[0]
            .items[0].items[0].componentInputs.targetBlockIds).toEqual(["p1"]);

        p1.nodeType = BlockNodeType.void;
        p2.nodeType = BlockNodeType.editable;
        expect((plugin as any).resolveAppearanceMenu({ activeBlock: p1, doc })[0]
            .items[0].items[0].componentInputs.targetBlockIds).toEqual(["p2"]);
        rootHost.remove();
    });

    it("does not activate a whole-block selected absolute block", () => {
        const { plugin, doc, p1, rootHost } = makeHarness();
        (doc as any).placement = {
            getState: vi.fn().mockName("getState").mockReturnValue({
                mode: "absolute",
                x: 0,
                y: 0,
                layer: "under",
            }),
        };
        const selected = new BlockSelection({ blockId: p1.id, type: "selected", block: p1 } as any, { blockId: p1.id, type: "selected", block: p1 } as any, "root", id => ({ root: p1.parentBlock, [p1.id]: p1 } as Record<string, any>)[id], () => 0);

        expect((plugin as any).resolveSelectionActiveBlock(selected)).toBeNull();
        rootHost.remove();
    });

    it("exposes and handles the Word-like object layouts", () => {
        const { plugin, doc, p1, rootHost } = makeHarness();
        const setObjectLayout = vi.fn().mockName("setObjectLayout").mockReturnValue(true);
        (doc as any).placement = {
            supportsObjectLayout: vi.fn().mockName("supportsObjectLayout").mockImplementation((_block: any, layout: string) => layout !== "inline"),
            getObjectLayout: vi.fn().mockName("getObjectLayout").mockReturnValue("over"),
            setObjectLayout,
        };
        const ctx = { activeBlock: p1 } as any;

        const sections = (plugin as any).resolvePlacementMenu(ctx);
        const layoutMenu = sections[0].items.find((item: {
            name: string;
        }) => item.name === "block-object-layout");
        expect(layoutMenu.items.map((item: {
            label: string;
        }) => item.label))
            .toEqual(["上下型", "衬于文字下方", "浮于文字上方"]);
        expect(layoutMenu.items.map((item: {
            icon: string;
        }) => item.icon))
            .toEqual(["bc_tuwenraopaishangxiashi", "bc_cengji-xia", "bc_cengji-shang"]);
        expect(layoutMenu.items[2].active).toBe(true);

        expect((plugin as any).handlePlacementMenuAction({
            item: { name: "block-object-layout-under" },
        }, ctx)).toBe(true);
        expect(setObjectLayout).toHaveBeenCalledTimes(1);
        expect(setObjectLayout).toHaveBeenCalledWith(p1, "under");

        expect((plugin as any).handlePlacementMenuAction({
            item: { name: "block-object-layout-over" },
        }, ctx)).toBe(true);
        expect(setObjectLayout).toHaveBeenCalledWith(p1, "over");
        rootHost.remove();
    });

    it("ignores stale selection range blocks that were deleted", () => {
        const { plugin, rootHost, selection, queryBlocksBetween } = makeHarness();
        const sel = selection(0, 2);
        (plugin as any).doc.getBlockById = vi.fn().mockName("getBlockById").mockImplementation(() => {
            throw new Error("missing");
        });

        expect((plugin as any).resolveSelectionActiveBlock(sel)).toBeNull();
        expect(queryBlocksBetween).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it("keeps drag data single-block for a boundary range covering one block", () => {
        const { plugin, doc, p1, rootHost, selection } = makeHarness();
        doc.selection.value = selection(0, 1);

        expect((plugin as any).resolveDragData(p1)).toEqual({ kind: "origin-block", blockId: "p1" });
        rootHost.remove();
    });

    it("uses multi-block drag data only when the active block is inside a multi-block range", () => {
        const { plugin, doc, p1, outside, rootHost, selection } = makeHarness();
        doc.selection.value = selection(0, 2);

        expect((plugin as any).resolveDragData(p1)).toEqual({ kind: "origin-blocks", blockIds: ["p1", "p2"] });
        expect((plugin as any).resolveDragData(outside)).toEqual({ kind: "origin-block", blockId: "outside" });
        rootHost.remove();
    });

    it("tears down selection and hover observers on destroy", () => {
        vi.useFakeTimers();
        const rootHost = document.createElement("div");
        const p1Host = document.createElement("p");
        const triggerHost = document.createElement("button");
        rootHost.append(p1Host);
        document.body.appendChild(rootHost);
        p1Host.setAttribute("data-block-id", "p1");
        p1Host.contentEditable = "true";

        const root = {
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            hostElement: rootHost,
            childrenIds: ["p1"],
            childrenLength: 1,
        };
        const p1 = {
            id: "p1",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            hostElement: p1Host,
            parentId: "root",
            parentBlock: root,
            props: { depth: 0 },
            getIndexOfParent: () => 0,
        };
        const selection$ = new Subject<BlockSelection | null>();
        const onDestroy$ = new Subject<void>();
        const readonlySub = {
            unsubscribe: vi.fn().mockName("unsubscribeReadonly"),
        };
        const cpr = {
            location: { nativeElement: triggerHost },
            instance: {
                closed: new Subject<void>(),
                menuDisabled: false,
                cdr: { detectChanges: vi.fn().mockName("detectChanges") },
            },
            setInput: vi.fn().mockName("setInput"),
            destroy: vi.fn().mockName("destroy"),
        };
        const vcr = {
            createComponent: vi.fn().mockName("createComponent").mockReturnValue(cpr),
        };
        const doc = {
            isReadonly: false,
            onDestroy$,
            injector: { get: vi.fn().mockName("get").mockReturnValue(vcr) },
            root,
            schemas: {
                get: vi.fn().mockName("get").mockReturnValue({ metadata: { isLeaf: false } }),
            },
            selection: {
                value: null,
                selectionChange$: selection$,
            },
            dragController: {
                state$: new Subject<string>(),
                startDrag: vi.fn().mockName("startDrag"),
            },
            subscribeReadonlyChange: vi.fn().mockName("subscribeReadonlyChange").mockReturnValue(readonlySub),
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(p1),
            queryBlocksBetween: vi.fn().mockName("queryBlocksBetween").mockReturnValue([]),
        };
        const plugin = new BlockControllerPlugin();
        (plugin as any).doc = doc;
        const selection = new BlockSelection({ blockId: "root", type: "boundary", index: 0, block: root } as any, { blockId: "root", type: "boundary", index: 1, block: root } as any, "root", id => ({ root, p1 } as Record<string, any>)[id], () => 0);

        let destroyed = false;
        try {
            plugin.init();
            const callsAfterInit = vi.mocked(cpr.setInput).mock.calls.length;
            plugin.destroy();
            destroyed = true;

            selection$.next(selection);
            p1Host.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
            vi.advanceTimersByTime(1);

            expect(vi.mocked(cpr.setInput).mock.calls.length).toBe(callsAfterInit);
            expect(readonlySub.unsubscribe).toHaveBeenCalledTimes(1);
            expect(cpr.destroy).toHaveBeenCalledTimes(1);
        }
        finally {
            if (!destroyed)
                plugin.destroy();
            vi.useRealTimers();
            rootHost.remove();
        }
    });

    it("does not activate a hover block deleted before the hover timer fires", () => {
        vi.useFakeTimers();
        const rootHost = document.createElement("div");
        const p1Host = document.createElement("p");
        const triggerHost = document.createElement("button");
        rootHost.append(p1Host);
        document.body.appendChild(rootHost);
        p1Host.setAttribute("data-block-id", "p1");
        p1Host.contentEditable = "true";

        const root = {
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            hostElement: rootHost,
            childrenIds: ["p1"],
            childrenLength: 1,
        };
        const p1 = {
            id: "p1",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            hostElement: p1Host,
            parentId: "root",
            parentBlock: root,
            props: { depth: 0 },
            getIndexOfParent: () => 0,
        };
        const cpr = {
            location: { nativeElement: triggerHost },
            instance: {
                closed: new Subject<void>(),
                menuDisabled: false,
                cdr: { detectChanges: vi.fn().mockName("detectChanges") },
            },
            setInput: vi.fn().mockName("setInput"),
            destroy: vi.fn().mockName("destroy"),
        };
        const vcr = {
            createComponent: vi.fn().mockName("createComponent").mockReturnValue(cpr),
        };
        const doc = {
            isReadonly: false,
            onDestroy$: new Subject<void>(),
            injector: { get: vi.fn().mockName("get").mockReturnValue(vcr) },
            root,
            schemas: {
                get: vi.fn().mockName("get").mockReturnValue({ metadata: { isLeaf: false } }),
            },
            selection: {
                value: null,
                selectionChange$: new Subject<BlockSelection | null>(),
            },
            dragController: {
                state$: new Subject<string>(),
                startDrag: vi.fn().mockName("startDrag"),
            },
            subscribeReadonlyChange: vi.fn().mockName("subscribeReadonlyChange").mockReturnValue({
                unsubscribe: vi.fn().mockName("unsubscribeReadonly"),
            }),
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(p1),
            queryBlocksBetween: vi.fn().mockName("queryBlocksBetween").mockReturnValue([]),
        };
        const plugin = new BlockControllerPlugin();
        (plugin as any).doc = doc;

        try {
            plugin.init();
            p1Host.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
            doc.getBlockById.mockImplementation(() => {
                throw new Error("missing");
            });
            vi.advanceTimersByTime(1);

            expect(cpr.setInput).not.toHaveBeenCalledWith("activeBlock", p1);
        }
        finally {
            plugin.destroy();
            vi.useRealTimers();
            rootHost.remove();
        }
    });

    it("clears a stale active block on selection changes", () => {
        const rootHost = document.createElement("div");
        const p1Host = document.createElement("p");
        const triggerHost = document.createElement("button");
        rootHost.append(p1Host);
        document.body.appendChild(rootHost);

        const root = {
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            hostElement: rootHost,
            childrenIds: ["p1"],
            childrenLength: 1,
        };
        const p1 = {
            id: "p1",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            hostElement: p1Host,
            parentId: "root",
            parentBlock: root,
            props: { depth: 0 },
            getIndexOfParent: () => 0,
        };
        const selection$ = new Subject<BlockSelection | null>();
        const cpr = {
            location: { nativeElement: triggerHost },
            instance: {
                closed: new Subject<void>(),
                menuDisabled: false,
                cdr: { detectChanges: vi.fn().mockName("detectChanges") },
            },
            setInput: vi.fn().mockName("setInput"),
            destroy: vi.fn().mockName("destroy"),
        };
        const doc = {
            isReadonly: false,
            onDestroy$: new Subject<void>(),
            injector: { get: vi.fn().mockName("get").mockReturnValue({
                    createComponent: vi.fn().mockName("createComponent").mockReturnValue(cpr),
                }) },
            root,
            schemas: {
                get: vi.fn().mockName("get").mockReturnValue({ metadata: { isLeaf: false } }),
            },
            selection: {
                value: null,
                selectionChange$: selection$,
            },
            dragController: {
                state$: new Subject<string>(),
                startDrag: vi.fn().mockName("startDrag"),
            },
            subscribeReadonlyChange: vi.fn().mockName("subscribeReadonlyChange").mockReturnValue({
                unsubscribe: vi.fn().mockName("unsubscribeReadonly"),
            }),
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(p1),
            queryBlocksBetween: vi.fn().mockName("queryBlocksBetween").mockReturnValue([]),
        };
        const plugin = new BlockControllerPlugin();
        (plugin as any).doc = doc;
        plugin.init();
        (plugin as any)._activeBlock = p1;

        doc.getBlockById.mockImplementation(() => {
            throw new Error("missing");
        });
        selection$.next(null);

        expect(cpr.setInput).toHaveBeenCalledWith("activeBlock", null);
        plugin.destroy();
        rootHost.remove();
    });

    it("does not start dragging when the active block became stale or protected", () => {
        const rootHost = document.createElement("div");
        const p1Host = document.createElement("p");
        const triggerHost = document.createElement("button");
        rootHost.append(p1Host);
        document.body.appendChild(rootHost);

        const root = {
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            hostElement: rootHost,
            childrenIds: ["p1"],
            childrenLength: 1,
        };
        const p1 = {
            id: "p1",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            hostElement: p1Host,
            parentId: "root",
            parentBlock: root,
            props: { depth: 0 },
            getIndexOfParent: () => 0,
        };
        const cpr = {
            location: { nativeElement: triggerHost },
            instance: {
                closed: new Subject<void>(),
                menuDisabled: false,
                cdr: { detectChanges: vi.fn().mockName("detectChanges") },
            },
            setInput: vi.fn().mockName("setInput"),
            destroy: vi.fn().mockName("destroy"),
        };
        const doc = {
            isReadonly: false,
            onDestroy$: new Subject<void>(),
            injector: { get: vi.fn().mockName("get").mockReturnValue({
                    createComponent: vi.fn().mockName("createComponent").mockReturnValue(cpr),
                }) },
            root,
            schemas: {
                get: vi.fn().mockName("get").mockReturnValue({ metadata: { isLeaf: false } }),
            },
            selection: {
                value: null,
                selectionChange$: new Subject<BlockSelection | null>(),
            },
            dragController: {
                state$: new Subject<string>(),
                startDrag: vi.fn().mockName("startDrag"),
            },
            subscribeReadonlyChange: vi.fn().mockName("subscribeReadonlyChange").mockReturnValue({
                unsubscribe: vi.fn().mockName("unsubscribeReadonly"),
            }),
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(p1),
            queryBlocksBetween: vi.fn().mockName("queryBlocksBetween").mockReturnValue([]),
        };
        const plugin = new BlockControllerPlugin();
        (plugin as any).doc = doc;
        plugin.init();
        (plugin as any)._activeBlock = p1;

        doc.getBlockById.mockReturnValue({ ...p1 });
        triggerHost.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true }));

        expect(doc.dragController.startDrag).not.toHaveBeenCalled();
        expect(cpr.setInput).toHaveBeenCalledWith("activeBlock", null);

        doc.getBlockById.mockReturnValue(p1);
        (doc as any).readonlyManager = {
            isReadonly: vi.fn().mockName("isReadonly").mockReturnValue(true),
            containsReadonly: vi.fn().mockName("containsReadonly").mockReturnValue(false),
        };
        (plugin as any)._activeBlock = p1;
        triggerHost.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true }));

        expect(doc.dragController.startDrag).not.toHaveBeenCalled();
        plugin.destroy();
        rootHost.remove();
    });

    it("reactivates the same hovered block after the trigger closes itself", () => {
        vi.useFakeTimers();
        const rootHost = document.createElement("div");
        const p1Host = document.createElement("p");
        const triggerHost = document.createElement("button");
        rootHost.appendChild(p1Host);
        document.body.appendChild(rootHost);
        p1Host.setAttribute("data-block-id", "p1");
        p1Host.contentEditable = "true";

        const root = {
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            hostElement: rootHost,
            childrenIds: ["p1"],
            childrenLength: 1,
        };
        const p1 = {
            id: "p1",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            hostElement: p1Host,
            parentId: "root",
            parentBlock: root,
            props: { depth: 0 },
            getIndexOfParent: () => 0,
        };
        const closed = new Subject<void>();
        const cpr = {
            location: { nativeElement: triggerHost },
            instance: {
                closed,
                menuDisabled: false,
                cdr: { detectChanges: vi.fn().mockName("detectChanges") },
            },
            setInput: vi.fn().mockName("setInput"),
            destroy: vi.fn().mockName("destroy"),
        };
        const doc = {
            isReadonly: false,
            onDestroy$: new Subject<void>(),
            injector: { get: vi.fn().mockName("get").mockReturnValue({
                    createComponent: vi.fn().mockName("createComponent").mockReturnValue(cpr),
                }) },
            root,
            schemas: {
                get: vi.fn().mockName("get").mockReturnValue({ metadata: { isLeaf: false } }),
            },
            selection: {
                value: null,
                selectionChange$: new Subject<BlockSelection | null>(),
            },
            dragController: {
                state$: new Subject<string>(),
                startDrag: vi.fn().mockName("startDrag"),
            },
            subscribeReadonlyChange: vi.fn().mockName("subscribeReadonlyChange").mockReturnValue({
                unsubscribe: vi.fn().mockName("unsubscribeReadonly"),
            }),
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(p1),
            queryBlocksBetween: vi.fn().mockName("queryBlocksBetween").mockReturnValue([]),
        };
        const plugin = new BlockControllerPlugin();
        (plugin as any).doc = doc;
        try {
            plugin.init();

            p1Host.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
            vi.advanceTimersByTime(1);
            expect((plugin as any)._activeBlock).toBe(p1);

            closed.next();
            expect((plugin as any)._activeBlock).toBeNull();
            expect(cpr.setInput).toHaveBeenCalledWith("activeBlock", null);

            cpr.setInput.mockClear();
            p1Host.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
            vi.advanceTimersByTime(1);
            expect(cpr.setInput).toHaveBeenCalledWith("activeBlock", p1);
        }
        finally {
            plugin.destroy();
            vi.useRealTimers();
            rootHost.remove();
        }
    });
});
