import type { Mock } from "vitest";
import { BlockNodeType, EditableBlockComponent, INLINE_ELEMENT_TAG, INLINE_TEXT_NODE_TAG, } from "../../framework";
import { nextTick } from "../../global";
import { InlineLinkExtension } from "./index";
import * as Y from "yjs";
import { Subject } from "rxjs";

async function flushMicrotasks(turns = 4): Promise<void> {
    for (let i = 0; i < turns; i++) {
        await Promise.resolve();
    }
}

describe("InlineLinkExtension range handling", () => {
    const createLinkRun = (texts: string[], link = "https://example.com") => {
        const host = document.createElement("div");
        const elements = texts.map(text => {
            const cElement = document.createElement(INLINE_ELEMENT_TAG);
            cElement.setAttribute("link", link);
            const cText = document.createElement(INLINE_TEXT_NODE_TAG);
            cText.textContent = text;
            cElement.appendChild(cText);
            host.appendChild(cElement);
            return { cElement, cText };
        });
        document.body.appendChild(host);
        return { host, elements, link };
    };

    afterEach(() => {
        document.body.querySelectorAll("[data-inline-link-extension-test]").forEach(el => el.remove());
    });

    it("expands adjacent text nodes that share the same link", () => {
        const { host, elements, link } = createLinkRun(["foo", "bar"]);
        host.setAttribute("data-inline-link-extension-test", "true");
        host.setAttribute("data-block-id", "p1");
        const block = Object.create(EditableBlockComponent.prototype) as EditableBlockComponent;
        Object.assign(block as any, {
            _native: { id: "p1", flavour: "paragraph", nodeType: BlockNodeType.editable },
            _containerElement: host,
            _runtime: {
                mapper: {
                    domPointToModelPoint: vi.fn().mockName("domPointToModelPoint").mockImplementation((_root: Node, node: Node, offset: number) => node === elements[0].cText.firstChild ? offset : 3 + offset),
                },
            },
            hostElement: host,
        });
        const legacyNormalize = vi.fn().mockName("normalizeRange").mockImplementation(() => {
            throw new Error("legacy facade used");
        });
        const plugin = new InlineLinkExtension();
        (plugin as any).doc = {
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(block),
            selection: { normalizeRange: legacyNormalize },
        };

        const info = plugin.getLinkInfo(elements[1].cText);

        expect(info.text).toBe("foobar");
        expect(info.textRange.block).toBe(block);
        expect(info.textRange.blockId).toBe("p1");
        expect(info.textRange.index).toBe(0);
        expect(info.textRange.length).toBe(6);
        expect(legacyNormalize).not.toHaveBeenCalled();
        expect(plugin.tryGetLink(elements[0].cText)).toBe(link);
    });

    it("does not open the edit dialog when the link DOM range cannot normalize", () => {
        const { host, elements } = createLinkRun(["foo"]);
        host.setAttribute("data-inline-link-extension-test", "true");
        const block = {
            id: "p1",
            yText: {
                observe: vi.fn().mockName("observe"),
                unobserve: vi.fn().mockName("unobserve"),
            },
        };
        const plugin = new InlineLinkExtension();
        (plugin as any).doc = {
            isEditable: vi.fn().mockName("isEditable").mockReturnValue(true),
            selection: {
                createFakeRange: vi.fn().mockName("createFakeRange"),
            },
            overlayService: {
                createConnectedOverlay: vi.fn().mockName("createConnectedOverlay"),
            },
        };
        vi.spyOn(plugin, "getLinkInfo").mockImplementation(() => {
            throw new Error("stale inline node");
        });

        plugin.onEditLink(elements[0].cText, block as any);

        expect((plugin as any).doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        expect(block.yText.observe).not.toHaveBeenCalled();
    });

    it("does not open toolbar when the clicked link block is stale", () => {
        const { host, elements } = createLinkRun(["foo"]);
        host.setAttribute("data-inline-link-extension-test", "true");
        host.setAttribute("data-block-id", "p1");
        const plugin = new InlineLinkExtension();
        (plugin as any).doc = {
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation(() => {
                throw new Error("missing");
            }),
        };
        const openToolbar = vi.spyOn(plugin, "openToolbar").mockReturnValue(undefined);
        const ctx = {
            getDefaultEvent: () => ({
                target: elements[0].cText,
            }),
        };

        expect(() => plugin.onClick(ctx as any)).not.toThrow();

        expect(openToolbar).not.toHaveBeenCalled();
    });

    it("does not create a queued fake range after the edit dialog closes", async () => {
        const { host, elements } = createLinkRun(["foo"]);
        host.setAttribute("data-inline-link-extension-test", "true");
        const yDoc = new Y.Doc();
        const yText = yDoc.getText("p1");
        yText.insert(0, "foo");
        let textObserver: (() => void) | null = null;
        vi.spyOn(yText, "observe").mockImplementation((fn: any) => {
            textObserver = fn;
        });
        vi.spyOn(yText, "unobserve").mockReturnValue(undefined);
        const block = {
            id: "p1",
            yText,
            textLength: 3,
            textContent: () => "foo",
        };
        const componentRef = {
            setInput: vi.fn().mockName("setInput"),
            instance: {
                focus: vi.fn().mockName("focus"),
                close: new Subject<void>(),
                update: new Subject<{
                    text: string;
                    href: string;
                }>(),
            },
        };
        let overlayClose: (() => void) | null = null;
        const doc = {
            yDoc,
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(block),
            isEditable: vi.fn().mockName("isEditable").mockReturnValue(true),
            selection: {
                createFakeRange: vi.fn().mockName("createFakeRange"),
            },
            overlayService: {
                createConnectedOverlay: vi.fn().mockName("createConnectedOverlay").mockImplementation((_config: unknown, _close$: Subject<void>, close: () => void) => {
                    overlayClose = close;
                    return { componentRef };
                }),
            },
        };
        vi.spyOn(window, "requestAnimationFrame").mockReturnValue(0);
        const plugin = new InlineLinkExtension();
        (plugin as any).doc = doc;
        vi.spyOn(plugin, "getLinkInfo").mockReturnValue({
            textRange: { block: block as any, blockId: "p1", index: 0, length: 3 },
            text: "foo",
        });

        plugin.onEditLink(elements[0].cText, block as any);
        expect(textObserver).toBeTruthy();

        textObserver!();
        overlayClose!();
        await nextTick();
        await flushMicrotasks();

        expect(doc.selection.createFakeRange).not.toHaveBeenCalled();
        expect(yText.unobserve).toHaveBeenCalled();
    });

    it("does not update a link when the anchored block became stale", () => {
        const { host, elements } = createLinkRun(["foo"]);
        host.setAttribute("data-inline-link-extension-test", "true");
        const yDoc = new Y.Doc();
        const yText = yDoc.getText("p1");
        yText.insert(0, "foo");
        vi.spyOn(yText, "observe").mockReturnValue(undefined);
        vi.spyOn(yText, "unobserve").mockReturnValue(undefined);
        const block = {
            id: "p1",
            yText,
            textLength: 3,
            textContent: vi.fn().mockName("textContent").mockReturnValue("foo"),
            replaceText: vi.fn().mockName("replaceText"),
            formatText: vi.fn().mockName("formatText"),
            setInlineRange: vi.fn().mockName("setInlineRange"),
        };
        const update = new Subject<{
            text: string;
            href: string;
        }>();
        const componentRef = {
            setInput: vi.fn().mockName("setInput"),
            instance: {
                focus: vi.fn().mockName("focus"),
                close: new Subject<void>(),
                update,
            },
        };
        const doc = {
            yDoc,
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(block),
            isEditable: vi.fn().mockName("isEditable").mockReturnValue(true),
            selection: {
                createFakeRange: vi.fn().mockName("createFakeRange"),
            },
            overlayService: {
                createConnectedOverlay: vi.fn().mockName("createConnectedOverlay").mockReturnValue({ componentRef }),
            },
        };
        vi.spyOn(window, "requestAnimationFrame").mockReturnValue(0);
        const plugin = new InlineLinkExtension();
        (plugin as any).doc = doc;
        vi.spyOn(plugin, "getLinkInfo").mockReturnValue({
            textRange: { block: block as any, blockId: "p1", index: 0, length: 3 },
            text: "foo",
        });

        plugin.onEditLink(elements[0].cText, block as any);
        doc.getBlockById.mockImplementation(() => {
            throw new Error("missing");
        });
        update.next({ text: "bar", href: "https://next.example" });

        expect(block.replaceText).not.toHaveBeenCalled();
        expect(block.formatText).not.toHaveBeenCalled();
        expect(block.setInlineRange).not.toHaveBeenCalled();
    });

    it("does not switch to bookmark view when the link DOM range cannot normalize", () => {
        const { host, elements } = createLinkRun(["foo"]);
        host.setAttribute("data-inline-link-extension-test", "true");
        const plugin = new InlineLinkExtension();
        (plugin as any)._linkNode = elements[0].cText;
        (plugin as any).doc = {
            schemas: {
                createSnapshot: vi.fn().mockName("createSnapshot"),
            },
            chain: vi.fn().mockName("chain"),
        };
        vi.spyOn(plugin, "getLinkInfo").mockImplementation(() => {
            throw new Error("stale inline node");
        });

        plugin.switchView();

        expect((plugin as any).doc.schemas.createSnapshot).not.toHaveBeenCalled();
        expect((plugin as any).doc.chain).not.toHaveBeenCalled();
    });

    it("tears down readonly observer on destroy", () => {
        const readonlySub = {
            unsubscribe: vi.fn().mockName("unsubscribe"),
        };
        const plugin = new InlineLinkExtension();
        (plugin as any).doc = {
            afterInit: vi.fn().mockName("afterInit"),
            subscribeReadonlyChange: vi.fn().mockName("subscribeReadonlyChange").mockReturnValue(readonlySub),
        };

        plugin.init();
        plugin.destroy();

        expect(readonlySub.unsubscribe).toHaveBeenCalledTimes(1);
    });

    it("closes the toolbar before querying readonly state for a removed link block", () => {
        const readonlyStateChange$ = new Subject<void>();
        const block = { id: "p1" };
        const componentRef = {
            setInput: vi.fn().mockName("setInput"),
        };
        const readonlyManager = {
            stateChange$: readonlyStateChange$,
            isReadonly: vi.fn().mockName("isReadonly").mockReturnValue(false),
        };
        const doc = {
            isReadonly: false,
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(block),
            readonlyManager,
            afterInit: vi.fn().mockName("afterInit"),
            subscribeReadonlyChange: vi.fn().mockName("subscribeReadonlyChange"),
        };
        const plugin = new InlineLinkExtension();
        (plugin as any).doc = doc;
        (plugin as any)._activeBlock = block;
        (plugin as any)._cpr = componentRef;
        plugin.init();

        doc.getBlockById.mockImplementation(() => {
            throw new Error("Block not found: p1");
        });
        readonlyManager.isReadonly.mockImplementation(() => {
            throw new Error("readonly lookup received a removed block");
        });

        expect(() => readonlyStateChange$.next()).not.toThrow();
        expect(readonlyManager.isReadonly).not.toHaveBeenCalled();
        expect((plugin as any)._cpr).toBeNull();
        plugin.destroy();
    });
});

describe('InlineLinkExtension readonly navigation', () => {
    let host: HTMLElement;
    let target: HTMLElement;
    let plugin: InlineLinkExtension;
    let openLink: Mock;
    let doc: any;

    beforeEach(() => {
        host = document.createElement('div');
        host.dataset['blockId'] = 'p1';
        const element = document.createElement(INLINE_ELEMENT_TAG);
        element.setAttribute('link', 'https://example.com');
        target = document.createElement(INLINE_TEXT_NODE_TAG);
        target.textContent = 'link text';
        element.appendChild(target);
        host.appendChild(element);
        document.body.appendChild(host);
        const block = { id: 'p1' };
        doc = {
            isReadonly: true,
            root: { hostElement: host },
            afterInit: (callback: () => void) => callback(),
            subscribeReadonlyChange: () => new Subject().subscribe(),
            getBlockById: vi.fn().mockName('getBlockById').mockReturnValue(block),
        };
        openLink = vi.fn().mockName('openLink');
        plugin = new InlineLinkExtension(openLink);
        (plugin as any).doc = doc;
        plugin.init();
        document.getSelection()?.removeAllRanges();
    });

    afterEach(() => {
        plugin.destroy();
        host.remove();
        document.getSelection()?.removeAllRanges();
    });

    const click = () => new MouseEvent('click', { bubbles: true, button: 0, detail: 1 });

    it('only navigates for a live readonly document and removes the listener on destroy', () => {
        target.dispatchEvent(click());
        expect(openLink).toHaveBeenCalledTimes(1);
        expect(openLink).toHaveBeenCalledWith('https://example.com');
        openLink.mockClear();
        doc.isReadonly = false;
        target.dispatchEvent(click());
        doc.isReadonly = true;
        doc.getBlockById.mockImplementation(() => {
            throw new Error('removed block');
        });
        target.dispatchEvent(click());
        expect(openLink).not.toHaveBeenCalled();
        doc.getBlockById.mockReturnValue({ id: 'p1' });
        plugin.destroy();
        target.dispatchEvent(click());
        expect(openLink).not.toHaveBeenCalled();
    });

    it('preserves a selected text range and ignores subsequent double-click events', () => {
        const range = document.createRange();
        range.selectNodeContents(target);
        document.getSelection()!.addRange(range);
        target.dispatchEvent(click());
        expect(document.getSelection()!.toString()).toBe('link text');
        document.getSelection()!.removeAllRanges();
        target.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
        plugin.onDoubleClick({ getDefaultEvent: () => ({ target }) } as any);
        expect(openLink).not.toHaveBeenCalled();
    });
});
