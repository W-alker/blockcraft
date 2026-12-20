import { Subject } from "rxjs";
import { SelectionControl } from "./selection";

describe("SelectionControl exceptional termination", () => {
    const makeHarness = (ownerDocument: Document = document) => {
        const rootHost = ownerDocument.createElement("div");
        const blockHost = ownerDocument.createElement("p");
        rootHost.appendChild(blockHost);
        ownerDocument.body.appendChild(rootHost);
        const onDestroy$ = new Subject<void>();
        const dispatcher = {
            rootElement: rootHost,
            run: vi.fn().mockName("run"),
        };
        const control = new SelectionControl(dispatcher as any);
        control.listen({ hostElement: rootHost, onDestroy$ } as any);

        const startSelection = () => {
            blockHost.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
            blockHost.dispatchEvent(new Event("selectstart", { bubbles: true }));
            expect(dispatcher.run).toHaveBeenCalledWith("selectStart", expect.anything());
        };
        const destroy = () => {
            onDestroy$.next();
            onDestroy$.complete();
            control.dispose();
            rootHost.remove();
        };

        return { control, dispatcher, startSelection, destroy };
    };

    it("finishes an active selection when its pointer is cancelled", () => {
        const { dispatcher, startSelection, destroy } = makeHarness();
        startSelection();

        window.dispatchEvent(new PointerEvent("pointercancel"));

        expect(vi.mocked(dispatcher.run).mock.calls.filter(([name]) => name === "selectEnd").length).toBe(1);
        destroy();
    });

    it("finishes an active selection when the window loses focus", () => {
        const { dispatcher, startSelection, destroy } = makeHarness();
        startSelection();

        window.dispatchEvent(new Event("blur"));

        expect(vi.mocked(dispatcher.run).mock.calls.filter(([name]) => name === "selectEnd").length).toBe(1);
        destroy();
    });

    it("finishes an embedded selection from its owner window", () => {
        const iframe = document.createElement("iframe");
        document.body.appendChild(iframe);
        const ownerDocument = iframe.contentDocument!;
        const ownerWindow = iframe.contentWindow!;
        const { dispatcher, startSelection, destroy } = makeHarness(ownerDocument);

        try {
            startSelection();
            ownerWindow.dispatchEvent(new (ownerWindow as any).PointerEvent("pointercancel"));

            expect(vi.mocked(dispatcher.run).mock.calls.filter(([name]) => name === "selectEnd").length).toBe(1);
        }
        finally {
            destroy();
            iframe.remove();
        }
    });

    it("finishes an embedded keyboard selection from its owner window", () => {
        const iframe = document.createElement("iframe");
        document.body.appendChild(iframe);
        const ownerDocument = iframe.contentDocument!;
        const ownerWindow = iframe.contentWindow!;
        const { dispatcher, destroy } = makeHarness(ownerDocument);
        const KeyboardEventCtor = (ownerWindow as any).KeyboardEvent;

        try {
            ownerWindow.dispatchEvent(new KeyboardEventCtor("keydown", { key: "Shift", shiftKey: true }));
            dispatcher.rootElement.firstElementChild!.dispatchEvent(new Event("selectstart", { bubbles: true }));
            ownerWindow.dispatchEvent(new KeyboardEventCtor("keyup", { key: "Shift", shiftKey: false }));

            expect(vi.mocked(dispatcher.run).mock.calls.filter(([name]) => name === "selectEnd").length).toBe(1);
        }
        finally {
            destroy();
            iframe.remove();
        }
    });

    it("finishes an active mouse selection when pointermove reports buttons === 0 after a missed mouseup", () => {
        const { control, dispatcher, startSelection, destroy } = makeHarness();
        try {
            startSelection();

            window.dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse", buttons: 1 }));
            window.dispatchEvent(new PointerEvent("pointermove", { pointerType: "touch", buttons: 0 }));
            expect(control.isSelecting).toBe(true);
            expect(vi.mocked(dispatcher.run).mock.calls.filter(([name]) => name === "selectEnd").length).toBe(0);

            window.dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse", buttons: 0 }));
            expect(control.isSelecting).toBe(false);
            expect((control as any)._mouseDown).toBe(false);
            expect(vi.mocked(dispatcher.run).mock.calls.filter(([name]) => name === "selectEnd").length).toBe(1);
        }
        finally {
            destroy();
        }
    });

    it("resets mouseDown state on blur and pointercancel even without pointerup", () => {
        const { control, dispatcher, destroy } = makeHarness();
        try {
            dispatcher.rootElement.firstElementChild!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
            expect((control as any)._mouseDown).toBe(true);

            window.dispatchEvent(new Event("blur"));
            expect((control as any)._mouseDown).toBe(false);

            dispatcher.rootElement.firstElementChild!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
            expect((control as any)._mouseDown).toBe(true);

            window.dispatchEvent(new PointerEvent("pointercancel"));
            expect((control as any)._mouseDown).toBe(false);
        }
        finally {
            destroy();
        }
    });

    it("ignores child element blur when focusing from an external button into a drag selection", () => {
        const { control, dispatcher, destroy } = makeHarness();
        const externalButton = document.createElement("button");
        document.body.appendChild(externalButton);
        try {
            dispatcher.rootElement.firstElementChild!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
            // Non-bubbling element blur reaches window only in capture phase.
            externalButton.dispatchEvent(new FocusEvent("blur", { bubbles: false }));
            expect((control as any)._mouseDown).toBe(true);

            dispatcher.rootElement.firstElementChild!.dispatchEvent(new Event("selectstart", { bubbles: true }));
            expect(control.isSelecting).toBe(true);

            externalButton.dispatchEvent(new FocusEvent("blur", { bubbles: false }));
            expect(control.isSelecting).toBe(true);

            window.dispatchEvent(new PointerEvent("pointerup"));
            expect(control.isSelecting).toBe(false);
            expect(vi.mocked(dispatcher.run).mock.calls.filter(([name]) => name === "selectEnd").length).toBe(1);
        }
        finally {
            externalButton.remove();
            destroy();
        }
    });
});
