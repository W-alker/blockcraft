import { Subject } from "rxjs";
import { CompositionControl } from "./composition";

describe("CompositionControl stale session recovery", () => {
    function createHarness(ownerDocument: Document = document) {
        const root = ownerDocument.createElement("div");
        const blockA = ownerDocument.createElement("p");
        const blockB = ownerDocument.createElement("p");
        const editA = ownerDocument.createElement("span");
        const editB = ownerDocument.createElement("span");
        const nativeInput = ownerDocument.createElement("input");
        const outside = ownerDocument.createElement("button");
        const onDestroy$ = new Subject<void>();

        blockA.dataset["blockId"] = "a";
        blockB.dataset["blockId"] = "b";
        editA.textContent = "alpha";
        editB.textContent = "beta";
        blockA.append(editA, nativeInput);
        blockB.append(editB);
        root.append(blockA, blockB);
        ownerDocument.body.append(root, outside);

        const dispatcher = {
            doc: {},
            run: vi.fn().mockName("run"),
        };
        const control = new CompositionControl(dispatcher as any);
        control.listen({ hostElement: root, onDestroy$ } as any);

        const setNativeCursor = (element: HTMLElement, offset = 0) => {
            const text = element.firstChild!;
            const range = ownerDocument.createRange();
            range.setStart(text, offset);
            range.collapse(true);
            const selection = ownerDocument.getSelection()!;
            selection.removeAllRanges();
            selection.addRange(range);
        };
        const start = () => {
            editA.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
            expect(control.isComposing).toBe(true);
        };
        const destroy = () => {
            onDestroy$.next();
            onDestroy$.complete();
            ownerDocument.getSelection()?.removeAllRanges();
            root.remove();
            outside.remove();
        };

        return {
            root,
            blockA,
            editA,
            editB,
            nativeInput,
            outside,
            control,
            dispatcher,
            setNativeCursor,
            start,
            destroy,
        };
    }

    it("keeps composition active while the native cursor stays in the source block", () => {
        const h = createHarness();
        h.start();

        h.setNativeCursor(h.editA, 2);
        document.dispatchEvent(new Event("selectionchange"));

        expect(h.control.isComposing).toBe(true);
        h.destroy();
    });

    it("tracks selectionchange in the root ownerDocument", async () => {
        const iframe = document.createElement("iframe");
        document.body.append(iframe);
        const ownerDocument = iframe.contentDocument!;
        const h = createHarness(ownerDocument);

        try {
            h.start();
            expect((h.control as any)._compositionBlockId).toBe("a");
            h.setNativeCursor(h.editB, 1);
            ownerDocument.dispatchEvent(new Event("selectionchange"));

            await new Promise(resolve => setTimeout(resolve, 10));
            expect(h.control.isComposing).toBe(false);
        }
        finally {
            h.destroy();
            iframe.remove();
        }
    });

    it("recovers after every listener observes the composing state for the selectionchange", async () => {
        const h = createHarness();
        h.start();
        const observedStates: boolean[] = [];
        const observeState = () => observedStates.push(h.control.isComposing);
        document.addEventListener("selectionchange", observeState);

        h.setNativeCursor(h.editB, 1);
        document.dispatchEvent(new Event("selectionchange"));

        expect(observedStates).toEqual([true]);
        expect(h.control.isComposing).toBe(true);
        await new Promise(resolve => setTimeout(resolve, 10));
        expect(h.control.isComposing).toBe(false);
        document.removeEventListener("selectionchange", observeState);
        h.destroy();
    });

    it("keeps composition active when the native caret is restored before reset", async () => {
        const h = createHarness();
        h.start();

        h.setNativeCursor(h.editB, 1);
        document.dispatchEvent(new Event("selectionchange"));
        h.setNativeCursor(h.editA, 2);
        document.dispatchEvent(new Event("selectionchange"));

        await new Promise(resolve => setTimeout(resolve, 10));
        expect(h.control.isComposing).toBe(true);
        h.destroy();
    });

    it("rechecks the restored native caret before a queued reset runs", async () => {
        const h = createHarness();
        h.start();

        h.setNativeCursor(h.editB, 1);
        document.dispatchEvent(new Event("selectionchange"));
        h.setNativeCursor(h.editA, 2);

        await new Promise(resolve => setTimeout(resolve, 10));
        expect(h.control.isComposing).toBe(true);
        h.destroy();
    });

    it("does not treat a different host with the same block id as restored", async () => {
        const h = createHarness();
        h.start();
        const clonedHost = document.createElement("p");
        clonedHost.dataset["blockId"] = "a";
        const clonedEdit = document.createElement("span");
        clonedEdit.textContent = "clone";
        clonedHost.appendChild(clonedEdit);
        h.root.appendChild(clonedHost);

        h.setNativeCursor(clonedEdit, 2);
        document.dispatchEvent(new Event("selectionchange"));

        await new Promise(resolve => setTimeout(resolve, 10));
        expect(h.control.isComposing).toBe(false);
        h.destroy();
    });

    it("recovers on a new primary pointer intent", () => {
        const h = createHarness();
        h.start();

        h.editB.dispatchEvent(new PointerEvent("pointerdown", {
            bubbles: true,
            button: 0,
            isPrimary: true,
            pointerId: 2,
        }));

        expect(h.control.isComposing).toBe(false);
        h.destroy();
    });

    it("clears the old state when compositionend lands in a native input", () => {
        const h = createHarness();
        h.start();

        h.nativeInput.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));

        expect(h.control.isComposing).toBe(false);
        expect(h.dispatcher.run).toHaveBeenCalledTimes(1);
        h.destroy();
    });

    it("syncs pending native selection before dispatching compositionStart", () => {
        const h = createHarness();
        const callOrder: string[] = [];
        (h.dispatcher.doc as any).selection = {
            syncPendingNativeSelection: vi.fn().mockName("syncPendingNativeSelection").mockImplementation((opts: any) => {
                callOrder.push(`sync:${opts?.isComposing}`);
                return null;
            }),
        };
        h.dispatcher.run.mockImplementation((name: string) => callOrder.push(`run:${name}`));

        h.start();

        expect(callOrder).toEqual(["sync:true", "run:compositionStart"]);
        h.destroy();
    });

    it("recovers when focus leaves the editor root", () => {
        const h = createHarness();
        h.start();

        h.editA.dispatchEvent(new FocusEvent("focusout", {
            bubbles: true,
            relatedTarget: h.outside,
        }));

        expect(h.control.isComposing).toBe(false);
        h.destroy();
    });
});
