import type { Mock } from "vitest";
import { ChangeDetectorRef, DestroyRef, ElementRef, Injector, runInInjectionContext } from "@angular/core";
import * as Y from "yjs";
import { BlockNodeType, OneShotRangeAnchor } from "../../../framework";
import { BlockTransformContextMenu } from "./contextmenu";

async function drainMicrotasks(turns = 4) {
    for (let i = 0; i < turns; i++) {
        await Promise.resolve();
    }
}

describe("BlockTransformContextMenu keyboard navigation", () => {
    function createComponent(selection: any, recalculatedSelection = selection, hostElement = document.createElement("div")) {
        // A detached <div> clamps scrollTop/scrollLeft to 0, so back them with
        // plain in-memory accessors to test scrollToActive's math deterministically.
        let scrollTop = 0;
        let scrollLeft = 0;
        Object.defineProperty(hostElement, "scrollTop", {
            configurable: true,
            get: () => scrollTop,
            set: (v: number) => (scrollTop = v),
        });
        Object.defineProperty(hostElement, "scrollLeft", {
            configurable: true,
            get: () => scrollLeft,
            set: (v: number) => (scrollLeft = v),
        });

        const cdr = {
            detectChanges: vi.fn().mockName("detectChanges"),
            markForCheck: vi.fn().mockName("markForCheck"),
        };
        const destroyRef = {
            onDestroy: vi.fn().mockName("onDestroy"),
        };
        const injector = Injector.create({
            providers: [
                { provide: ChangeDetectorRef, useValue: cdr },
                { provide: ElementRef, useValue: new ElementRef(hostElement) },
                { provide: DestroyRef, useValue: destroyRef },
            ],
        });
        const component = runInInjectionContext(injector, () => new BlockTransformContextMenu());

        component.list = [
            {
                id: "block:paragraph",
                kind: "block",
                group: "basic",
                groupLabel: "基础内容",
                flavour: "paragraph",
                label: "Paragraph",
            },
        ] as any;
        const activeBlockContainer = document.createElement("div");
        component.activeBlock = {
            id: "block-1",
            nodeType: BlockNodeType.editable,
            plainTextOnly: false,
            flavour: "paragraph",
            textLength: 5,
            textDeltas: () => [{ insert: "/icon" }],
            containerElement: activeBlockContainer,
            runtime: {
                domPointToModel: vi.fn().mockName("domPointToModel").mockReturnValue(-1),
            },
            setInlineRange: vi.fn().mockName("setInlineRange"),
        } as any;
        component.doc = {
            event: {
                status: { isComposing: false },
            },
            selection: {
                value: selection,
                recalculate: vi.fn().mockName("recalculate").mockImplementation(() => ({ value: recalculatedSelection })),
                setSuppressRecalculate: vi.fn().mockName("setSuppressRecalculate"),
            },
        } as any;

        return { component, cdr, activeBlockContainer };
    }

    function createRect(top: number, bottom: number): DOMRect {
        return {
            top,
            bottom,
            left: 0,
            right: 0,
            width: 0,
            height: bottom - top,
            x: 0,
            y: top,
            toJSON: () => ({}),
        } as DOMRect;
    }

    it("handles ArrowDown while the selection stays on the active block", () => {
        const { component } = createComponent({
            collapsed: true,
            start: { type: "text" },
            firstBlock: { id: "block-1" },
        });
        vi.spyOn(component, "selectDown").mockReturnValue(undefined);

        const preventDefault = vi.fn().mockName("preventDefault");
        const stopPropagation = vi.fn().mockName("stopPropagation");

        (component as any).handleRootKeydown({
            key: "ArrowDown",
            preventDefault,
            stopPropagation,
        } as unknown as KeyboardEvent);

        expect(preventDefault).toHaveBeenCalled();
        expect(stopPropagation).toHaveBeenCalled();
        expect(component.selectDown).toHaveBeenCalled();
    });

    it("keeps ArrowDown navigation when Safari recalculation drifts off the active block", () => {
        const { component } = createComponent({
            collapsed: true,
            start: { type: "text" },
            firstBlock: { id: "block-1" },
        }, {
            collapsed: true,
            start: { type: "text" },
            firstBlock: { id: "block-2" },
        });
        vi.spyOn(component, "selectDown").mockReturnValue(undefined);

        const preventDefault = vi.fn().mockName("preventDefault");
        const stopPropagation = vi.fn().mockName("stopPropagation");

        (component as any).handleRootKeydown({
            key: "ArrowDown",
            preventDefault,
            stopPropagation,
        } as unknown as KeyboardEvent);

        expect(preventDefault).toHaveBeenCalled();
        expect(stopPropagation).toHaveBeenCalled();
        expect(component.selectDown).toHaveBeenCalled();
    });

    it("normalizes a legacy WebKit ArrowDown key before consuming it", () => {
        const { component } = createComponent({
            collapsed: true,
            start: { type: "text" },
            firstBlock: { id: "block-1" },
        });
        vi.spyOn(component, "selectDown").mockReturnValue(undefined);
        const preventDefault = vi.fn().mockName("preventDefault");

        (component as any).handleRootKeydown({
            key: "Unidentified",
            keyCode: 40,
            preventDefault,
            stopPropagation: vi.fn().mockName("stopPropagation"),
            stopImmediatePropagation: vi.fn().mockName("stopImmediatePropagation"),
        } as unknown as KeyboardEvent);

        expect(preventDefault).toHaveBeenCalledTimes(1);
        expect(component.selectDown).toHaveBeenCalledTimes(1);
    });

    it("ignores immediate selection drift right after keyboard navigation", () => {
        const { component } = createComponent({
            collapsed: true,
            start: { type: "text" },
            firstBlock: { id: "block-1" },
        });
        vi.spyOn(component, "selectDown").mockReturnValue(undefined);

        (component as any).handleRootKeydown({
            key: "ArrowDown",
            preventDefault: vi.fn().mockName("preventDefault"),
            stopPropagation: vi.fn().mockName("stopPropagation"),
        } as unknown as KeyboardEvent);

        expect(component.selectDown).toHaveBeenCalled();
        expect(component.shouldIgnoreSelectionChange()).toBe(true);
    });

    it("suppresses native selectionchange recalculate during arrow navigation", () => {
        const { component } = createComponent({
            collapsed: true,
            start: { type: "text" },
            firstBlock: { id: "block-1" },
        });
        vi.spyOn(component, "selectDown").mockReturnValue(undefined);

        (component as any).handleRootKeydown({
            key: "ArrowDown",
            preventDefault: vi.fn().mockName("preventDefault"),
            stopPropagation: vi.fn().mockName("stopPropagation"),
        } as unknown as KeyboardEvent);

        expect(component.doc.selection.setSuppressRecalculate).toHaveBeenCalledWith(true);
    });

    it("scrolls vertically without changing horizontal offset", () => {
        const hostElement = document.createElement("div");
        const { component } = createComponent({
            collapsed: true,
            start: { type: "text" },
            firstBlock: { id: "block-1" },
        }, undefined, hostElement);
        const activeItem = document.createElement("li");

        hostElement.scrollTop = 20;
        hostElement.scrollLeft = 18;
        vi.spyOn(hostElement, "querySelector").mockReturnValue(activeItem);
        vi.spyOn(hostElement, "getBoundingClientRect").mockReturnValue(createRect(100, 220));
        vi.spyOn(activeItem, "getBoundingClientRect").mockReturnValue(createRect(200, 244));

        component.scrollToActive();

        expect(hostElement.scrollTop).toBe(44);
        expect(hostElement.scrollLeft).toBe(18);
    });

    it("does not scroll when active item is already visible", () => {
        const hostElement = document.createElement("div");
        const { component } = createComponent({
            collapsed: true,
            start: { type: "text" },
            firstBlock: { id: "block-1" },
        }, undefined, hostElement);
        const activeItem = document.createElement("li");

        hostElement.scrollTop = 20;
        hostElement.scrollLeft = 18;
        vi.spyOn(hostElement, "querySelector").mockReturnValue(activeItem);
        vi.spyOn(hostElement, "getBoundingClientRect").mockReturnValue(createRect(100, 220));
        vi.spyOn(activeItem, "getBoundingClientRect").mockReturnValue(createRect(140, 176));

        component.scrollToActive();

        expect(hostElement.scrollTop).toBe(20);
        expect(hostElement.scrollLeft).toBe(18);
    });

    it("exposes ArrowDown routing for the editor event fallback path", () => {
        const { component } = createComponent({
            collapsed: true,
            start: { type: "text" },
            firstBlock: { id: "block-1" },
        });
        vi.spyOn(component, "selectDown").mockReturnValue(undefined);

        const handled = component.handleEditorKey("ArrowDown");

        expect(handled).toBe(true);
        expect(component.selectDown).toHaveBeenCalled();
    });

    it("starts keyboard navigation from the first result after an empty filter", () => {
        const { component } = createComponent(null, null);
        (component as any).activeIdx = -1;

        component.selectDown();

        expect((component as any).activeIdx).toBe(0);
    });

    it("still handles ArrowDown when the native selection snapshot is lost", () => {
        const { component } = createComponent(null, null);
        vi.spyOn(component, "selectDown").mockReturnValue(undefined);

        const preventDefault = vi.fn().mockName("preventDefault");
        const stopPropagation = vi.fn().mockName("stopPropagation");

        (component as any).handleRootKeydown({
            key: "ArrowDown",
            preventDefault,
            stopPropagation,
        } as unknown as KeyboardEvent);

        expect(preventDefault).toHaveBeenCalled();
        expect(stopPropagation).toHaveBeenCalled();
        expect(component.selectDown).toHaveBeenCalled();
    });

    it("ignores ArrowDown while composing", () => {
        const { component } = createComponent(null, null);
        component.doc.event.status.isComposing = true;
        vi.spyOn(component, "selectDown").mockReturnValue(undefined);

        const preventDefault = vi.fn().mockName("preventDefault");
        const stopPropagation = vi.fn().mockName("stopPropagation");

        (component as any).handleRootKeydown({
            key: "ArrowDown",
            preventDefault,
            stopPropagation,
        } as unknown as KeyboardEvent);

        expect(preventDefault).not.toHaveBeenCalled();
        expect(stopPropagation).not.toHaveBeenCalled();
        expect(component.selectDown).not.toHaveBeenCalled();
    });

    it("re-pins the caret on a delayed selectionchange that drifts off the block (Tauri/WKWebView)", () => {
        const { component, activeBlockContainer } = createComponent({
            collapsed: true,
            start: { type: "text", offset: 3 },
            firstBlock: { id: "block-1" },
        });
        vi.spyOn(component, "selectDown").mockReturnValue(undefined);

        // Arrow press arms the caret guard and runs the immediate (pre-move)
        // restore. activeBlockContainer is intentionally empty.
        void activeBlockContainer;
        (component as any).handleRootKeydown({
            key: "ArrowDown",
            preventDefault: vi.fn().mockName("preventDefault"),
            stopPropagation: vi.fn().mockName("stopPropagation"),
        } as unknown as KeyboardEvent);

        // Ignore the synchronous restore; we are testing the *delayed* native move
        // that lands after every old sync/microtask/rAF shot would have fired.
        (component.activeBlock.setInlineRange as Mock).mockClear();

        // Simulate WKWebView moving the DOM caret into a sibling block.
        const drift = document.createElement("div");
        const driftText = document.createTextNode("next block");
        drift.appendChild(driftText);
        document.body.appendChild(drift);
        const domSel = document.getSelection()!;
        domSel.removeAllRanges();
        const range = document.createRange();
        range.setStart(driftText, 2);
        range.collapse(true);
        domSel.addRange(range);

        document.dispatchEvent(new Event("selectionchange"));

        expect(component.activeBlock.setInlineRange).toHaveBeenCalledWith(3);

        (component as any)._disarmCaretGuard();
        domSel.removeAllRanges();
        document.body.removeChild(drift);
    });

    it("stops re-pinning once the user types a filter character", () => {
        const { component } = createComponent({
            collapsed: true,
            start: { type: "text", offset: 3 },
            firstBlock: { id: "block-1" },
        });
        vi.spyOn(component, "selectDown").mockReturnValue(undefined);

        (component as any).handleRootKeydown({
            key: "ArrowDown",
            preventDefault: vi.fn().mockName("preventDefault"),
            stopPropagation: vi.fn().mockName("stopPropagation"),
        } as unknown as KeyboardEvent);

        (component.activeBlock.setInlineRange as Mock).mockClear();

        // User typed → block text grew. A subsequent drift event must NOT yank the
        // caret back (that would eat the just-typed character's advance).
        (component.activeBlock as any).textLength = 6;
        document.dispatchEvent(new Event("selectionchange"));

        expect(component.activeBlock.setInlineRange).not.toHaveBeenCalled();

        (component as any)._disarmCaretGuard();
    });

    for (const flavour of ['paragraph', 'todo', 'ordered', 'bullet', 'blockquote', 'caption', 'shape-text']) {
        it(`keeps filtering in rich-text ${flavour} and rejects a plain-text target`, () => {
            const { component } = createComponent({
                collapsed: true, start: { type: 'text', offset: 5 }, firstBlock: { id: 'block-1' },
            });
            (component.activeBlock as any).flavour = flavour;
            component.triggerIndex = 0;
            expect(component.currentQuery()).toBe('icon');
            component.activeBlock.plainTextOnly = true;
            expect(component.currentQuery()).toBeNull();
            component.activeBlock.plainTextOnly = false;
            (component.activeBlock as any).nodeType = BlockNodeType.block;
            expect(component.currentQuery()).toBeNull();
        });
    }

    it("keeps filtering when Y.Text updates before the canonical selection offset", () => {
        const block = { id: "block-1" };
        const { component } = createComponent({
            collapsed: true,
            // InputTransformer has committed `/icon`, but selection projection may
            // still report the offset immediately after the original slash.
            start: { type: "text", offset: 1 },
            firstBlock: block,
        });
        component.triggerIndex = 0;
        (component.activeBlock as any).textLength = 5;
        component.activeBlock.textDeltas = () => [{ insert: "/icon" }];

        expect(component.currentQuery()).toBe("icon");
    });

    it("tracks query input and collaborative prefix edits without consuming the existing suffix", () => {
        const selection = {
            collapsed: true,
            start: { type: "text", offset: 1 },
            firstBlock: { id: "block-1" },
        };
        const { component } = createComponent(selection);
        const yDoc = new Y.Doc();
        const yText = yDoc.getText("paragraph");
        yText.insert(0, "/原有正文");
        const block = component.activeBlock;
        Object.defineProperty(block, "textLength", { get: () => yText.length });
        (block as any).yText = yText;
        block.textDeltas = () => yText.toDelta();
        const doc = component.doc as any;
        doc.yDoc = yDoc;
        doc.getBlockById = () => block;
        doc.isEditable = (candidate: unknown) => candidate === block;
        const range = new OneShotRangeAnchor(doc);
        range.capture(block, 0, 1);
        component.queryRange = range;

        expect(component.currentQuery()).toBe("");
        yText.insert(1, "icon");
        // Query updates must not depend on selection projection catching up.
        expect(component.currentQuery()).toBe("icon");
        yText.insert(0, "前文");
        selection.start.offset = 7;
        expect(component.currentQuery()).toBe("icon");
        selection.start.offset = 8;
        expect(component.currentQuery()).toBeNull();
        selection.start.offset = 7;
        yText.delete(2, 1);
        expect(component.currentQuery()).toBeNull();
        range.reset();
        yDoc.destroy();
    });

    it("reads only the slash query in the middle of existing paragraph text", () => {
        const block = { id: "block-1" };
        const { component } = createComponent({
            collapsed: true,
            start: { type: "text", offset: 12 },
            firstBlock: block,
        });
        component.triggerIndex = 7;
        (component.activeBlock as any).textLength = 18;
        component.activeBlock.textDeltas = () => [{ insert: "before /icon after" }];

        expect(component.currentQuery()).toBe("icon");
    });

    async function createQuerySession() {
        const selection = {
            collapsed: true,
            start: { type: "text", offset: 1 },
            firstBlock: { id: "block-1" },
        };
        const { component, cdr } = createComponent(selection);
        const yDoc = new Y.Doc();
        const yText = yDoc.getText("paragraph");
        yText.insert(0, "/原有正文withoutSpaces");
        const block = component.activeBlock;
        Object.defineProperty(block, "textLength", { get: () => yText.length });
        Object.assign(block, { yText, parentBlock: { id: "root" } });
        block.textDeltas = () => yText.toDelta();
        const doc = component.doc as any;
        Object.assign(doc, {
            yDoc,
            getBlockById: () => block,
            isEditable: (candidate: unknown) => candidate === block,
        });
        const range = new OneShotRangeAnchor(doc);
        range.capture(block, 0, 1);
        component.queryRange = range;
        component.items = [...component.list, {
                id: "inline:icon", kind: "command", group: "inline",
                groupLabel: "行内内容", label: "Icon",
            }];
        const destroyCallbacks: (() => void)[] = [];
        vi.spyOn(component.destroyRef, "onDestroy").mockImplementation((callback: () => void) => {
            destroyCallbacks.push(callback);
            return () => { };
        });
        const closed = vi.fn().mockName("closed");
        component.close$.subscribe(closed);
        component.ngOnInit();
        await drainMicrotasks();
        return {
            component, cdr, yText, selection, closed, doc,
            destroy: () => {
                destroyCallbacks.forEach(callback => callback());
                range.reset();
                yDoc.destroy();
            },
        };
    }

    it("checks deletion after the resulting caret and keeps an empty query open", async () => {
        const h = await createQuerySession();
        try {
            h.yText.insert(1, "icon");
            h.selection.start.offset = 5;
            await drainMicrotasks();
            expect(h.component.list.map(item => item.id)).toEqual(["inline:icon"]);

            h.yText.delete(4, 1);
            // Y.Text observers see the shortened token before the caret moves left.
            expect(h.closed).not.toHaveBeenCalled();
            h.selection.start.offset = 4;
            await drainMicrotasks();
            expect(h.closed).not.toHaveBeenCalled();
            expect(h.component.currentQuery()).toBe("ico");

            h.yText.delete(1, 3);
            h.selection.start.offset = 1;
            await drainMicrotasks();
            expect(h.closed).not.toHaveBeenCalled();
            expect(h.component.list.length).toBe(2);
            expect(h.yText.toString()).toBe("/原有正文withoutSpaces");

            h.yText.delete(0, 1);
            h.selection.start.offset = 0;
            await drainMicrotasks();
            expect(h.closed).toHaveBeenCalledTimes(1);
        }
        finally {
            h.destroy();
        }
    });

    it("checks committed composition length and cancels queued refreshes on destruction", async () => {
        const h = await createQuerySession();
        let destroyed = false;
        try {
            h.doc.event.status.isComposing = true;
            h.yText.insert(1, "一二三四五六七八");
            h.selection.start.offset = 9;
            await drainMicrotasks();
            expect(h.closed).not.toHaveBeenCalled();

            h.doc.event.status.isComposing = false;
            h.component.refreshQuery();
            await drainMicrotasks();
            expect(h.closed).toHaveBeenCalledTimes(1);
            expect(h.yText.toString()).toBe("/一二三四五六七八原有正文withoutSpaces");

            h.component.refreshQuery();
            h.destroy();
            destroyed = true;
            await drainMicrotasks();
            expect(h.closed).toHaveBeenCalledTimes(1);
        }
        finally {
            if (!destroyed)
                h.destroy();
        }
    });

    it("preserves the active item when a selection refresh keeps the same query", async () => {
        const h = await createQuerySession();
        try {
            h.component.selectDown();
            expect((h.component as any).activeIdx).toBe(1);
            h.component.refreshQuery();
            await drainMicrotasks();
            expect((h.component as any).activeIdx).toBe(1);
            expect(h.closed).not.toHaveBeenCalled();
        }
        finally {
            h.destroy();
        }
    });

    it("rejects a middle slash query after the caret leaves its token", () => {
        const block = { id: "block-1" };
        const { component } = createComponent({
            collapsed: true,
            start: { type: "text", offset: 18 },
            firstBlock: block,
        });
        component.triggerIndex = 7;
        (component.activeBlock as any).textLength = 18;
        component.activeBlock.textDeltas = () => [{ insert: "before /icon after" }];

        expect(component.currentQuery()).toBeNull();
    });

    it("emits the selected unified slash item", () => {
        const { component } = createComponent(null, null);
        const item = component.list[0];
        const selected = vi.fn().mockName("selected");
        component.commandSelected.subscribe(selected);

        component.select();

        expect(selected).toHaveBeenCalledTimes(1);

        expect(selected).toHaveBeenCalledWith(item);
    });

    it("selects the item directly pressed by pointer instead of a stale hover index", () => {
        const { component } = createComponent(null, null);
        component.list.push({
            id: "inline:icon",
            kind: "command",
            group: "inline",
            groupLabel: "行内内容",
            label: "Icon",
        } as any);
        const itemElement = document.createElement("li");
        itemElement.className = "list__item";
        itemElement.dataset["index"] = "1";
        const child = document.createElement("span");
        itemElement.appendChild(child);
        const selected = vi.fn().mockName("selected");
        component.commandSelected.subscribe(selected);

        component.onMouseDown({
            target: child,
            preventDefault: vi.fn().mockName("preventDefault"),
        } as unknown as MouseEvent);

        expect(selected).toHaveBeenCalledTimes(1);

        expect(selected).toHaveBeenCalledWith(component.list[1]);
    });
});
