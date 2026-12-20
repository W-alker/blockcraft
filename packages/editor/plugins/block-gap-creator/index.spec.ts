import { fromEvent } from "rxjs";
import { BlockNodeType } from "../../framework";
import { BlockGapCreatorPlugin } from "./index";

describe("BlockGapCreatorPlugin", () => {
    const caretRangeDescriptor = Object.getOwnPropertyDescriptor(document, "caretRangeFromPoint");

    afterEach(() => {
        document.getSelection()?.removeAllRanges();
        document.querySelectorAll('[data-block-id="root"]').forEach(element => element.remove());
        if (caretRangeDescriptor) {
            Object.defineProperty(document, "caretRangeFromPoint", caretRangeDescriptor);
        }
        else {
            delete (document as any).caretRangeFromPoint;
        }
    });

    const rect = (left: number, top: number, right: number, bottom: number): DOMRect => ({
        left,
        top,
        right,
        bottom,
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
        toJSON: () => ({}),
    } as DOMRect);

    function createHarness() {
        const host = document.createElement("div");
        host.setAttribute("data-block-id", "root");
        host.setAttribute("data-node-type", BlockNodeType.root);

        const rootBlock = {
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            hostElement: host,
        };
        const voidHost = document.createElement("div");
        voidHost.setAttribute("data-block-id", "void-1");
        voidHost.setAttribute("data-node-type", BlockNodeType.void);
        voidHost.getBoundingClientRect = () => rect(100, 100, 300, 200);
        const voidContent = document.createElement("div");
        voidContent.className = "bc-block-content";
        voidContent.getBoundingClientRect = () => rect(120, 120, 280, 180);
        voidHost.appendChild(voidContent);
        host.appendChild(voidHost);

        const voidBlock = {
            id: "void-1",
            flavour: "image",
            nodeType: BlockNodeType.void,
            hostElement: voidHost,
            parentBlock: rootBlock,
        };

        const lastHost = document.createElement("p");
        lastHost.setAttribute("data-block-id", "last");
        lastHost.setAttribute("data-node-type", BlockNodeType.editable);
        lastHost.getBoundingClientRect = () => rect(100, 300, 300, 340);
        host.appendChild(lastHost);

        const lastEditable = {
            id: "last",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            hostElement: lastHost,
            parentBlock: rootBlock,
        };

        const selection = {
            setGapCursor: vi.fn().mockName("setGapCursor"),
            setCursorAtBlock: vi.fn().mockName("setCursorAtBlock"),
            recalculate: vi.fn().mockName("recalculate"),
        };
        const mountedBlocks = new Map([
            ["void-1", voidBlock],
            ["last", lastEditable],
        ]);
        const getChildrenBlocks = vi.fn().mockName("getChildrenBlocks").mockReturnValue([voidBlock, lastEditable]);
        const doc = {
            isReadonly: false,
            root: {
                hostElement: host,
                lastChildren: lastEditable,
                getChildrenBlocks,
            },
            vm: {
                getMountedRootChildIds: () => [...mountedBlocks.keys()],
                get: (id: string) => {
                    const instance = mountedBlocks.get(id);
                    return instance ? { instance } : undefined;
                },
            },
            event: {
                customListen: (target: EventTarget, eventName: string) => fromEvent(target, eventName),
            },
            schemas: {
                get: () => ({ metadata: { isLeaf: false } }),
            },
            placement: {
                allowsGapCursor: vi.fn().mockName("allowsGapCursor").mockReturnValue(true),
            },
            getBlockById: (id: string) => {
                if (id === "root")
                    return rootBlock;
                if (id === "void-1")
                    return voidBlock;
                if (id === "last")
                    return lastEditable;
                throw new Error(`Unknown block ${id}`);
            },
            isEditable: (block: any) => block.nodeType === BlockNodeType.editable,
            selection,
            onDestroy$: { subscribe: () => ({ unsubscribe: () => { } }) },
        };
        const plugin = new BlockGapCreatorPlugin();
        (plugin as any).doc = doc;

        return {
            plugin: plugin as any,
            doc,
            host,
            voidHost,
            voidBlock,
            lastEditable,
            mountedBlocks,
            selection,
            getChildrenBlocks,
        };
    }

    it("does not read block children when clicking editable text", () => {
        const h = createHarness();
        const paragraph = h.doc.getBlockById('last');
        Object.defineProperty(paragraph, 'childrenIds', {
            get: () => { throw new Error('editable block has no children'); },
        });
        const event = new MouseEvent('mousedown', { clientX: 160, clientY: 320 });
        Object.defineProperty(event, 'target', { value: paragraph.hostElement });
        expect(() => (h.plugin as any)._shouldResolveOnMouseDown(event)).not.toThrow();
        expect((h.plugin as any)._shouldResolveOnMouseDown(event)).toBe(false);
        expect(h.selection.setGapCursor).not.toHaveBeenCalled();
    });

    it("resolves root side gutter by row before falling back to the last child", () => {
        const { plugin, voidBlock, selection } = createHarness();

        const handled = plugin._resolveBlankAreaSelection(50, 150);

        expect(handled).toBe(true);
        expect(selection.setGapCursor).toHaveBeenCalledTimes(1);
        expect(selection.setGapCursor).toHaveBeenCalledWith(voidBlock, "before");
        expect(selection.setCursorAtBlock).not.toHaveBeenCalled();
    });

    for (const flavour of ['column', 'callout', 'render-unit', 'table-cell']) {
        it(`resolves blank space beside a flow child to its gap within ${flavour}`, () => {
            const { plugin, doc, host, mountedBlocks, selection } = createHarness();
            const columnHost = document.createElement('div');
            columnHost.setAttribute('data-block-id', 'column-1');
            columnHost.setAttribute('data-node-type', BlockNodeType.block);
            const content = document.createElement('div');
            content.className = 'children-render-container';
            content.getBoundingClientRect = () => rect(400, 100, 740, 300);
            const stickerHost = document.createElement('div');
            stickerHost.setAttribute('data-block-id', 'sticker-1');
            stickerHost.setAttribute('data-node-type', BlockNodeType.void);
            stickerHost.getBoundingClientRect = () => rect(410, 120, 570, 280);
            content.appendChild(stickerHost);
            columnHost.appendChild(content);
            host.appendChild(columnHost);

            const column = {
                id: 'column-1', flavour, nodeType: BlockNodeType.block,
                hostElement: columnHost,
                childrenIds: [...Array.from({ length: 2000 }, (_, index) => `virtual-${index}`), 'sticker-1'],
                childrenRenderRef: { containerElement: content },
            };
            const sticker = {
                id: 'sticker-1', flavour: flavour === 'callout' ? 'divider' : 'sticker', nodeType: BlockNodeType.void,
                hostElement: stickerHost, parentBlock: column,
            };
            mountedBlocks.set(sticker.id, sticker);
            const originalGetBlockById = doc.getBlockById;
            vi.spyOn(doc, 'getBlockById').mockImplementation((id: string) => id === column.id ? column : id === sticker.id ? sticker : originalGetBlockById(id));
            const getMounted = vi.spyOn(doc.vm, 'get');
            vi.spyOn(document, 'elementFromPoint').mockReturnValue(content);

            const shouldResolve = plugin._shouldResolveOnMouseDown({
                button: 0, detail: 1, clientX: 650, clientY: 200, target: content,
            } as unknown as MouseEvent);
            const handled = plugin._resolveBlankAreaSelection(650, 200);

            expect(shouldResolve).toBe(true);
            expect(handled).toBe(true);
            expect(selection.setGapCursor).toHaveBeenCalledTimes(1);
            expect(selection.setGapCursor).toHaveBeenCalledWith(sticker, 'after');
            expect(getMounted).toHaveBeenCalledTimes(1);
            expect(getMounted).toHaveBeenCalledWith(sticker.id);

            doc.placement.allowsGapCursor.mockImplementation((block: {
                id: string;
            }) => block.id !== sticker.id);
            expect(plugin._shouldResolveOnMouseDown({
                button: 0, detail: 1, clientX: 650, clientY: 200, target: content,
            } as unknown as MouseEvent)).toBe(false);
        });
    }

    it("does not create a gap cursor for an absolute object", () => {
        const { plugin, doc, voidBlock, selection } = createHarness();
        doc.placement.allowsGapCursor.mockImplementation((block: {
            id: string;
        }) => block.id !== voidBlock.id);

        const handled = plugin._resolveBlankAreaSelection(50, 150);

        expect(handled).toBe(true);
        expect(selection.setGapCursor).not.toHaveBeenCalled();
    });

    it("does not create a gap cursor for placement-layout", () => {
        const { plugin, doc, voidBlock, selection } = createHarness();
        voidBlock.flavour = "placement-layout";
        voidBlock.nodeType = BlockNodeType.block;
        doc.placement.allowsGapCursor.mockImplementation((block: {
            flavour: string;
        }) => block.flavour !== "placement-layout");

        plugin._resolveBlankAreaSelection(50, 150);

        expect(selection.setGapCursor).not.toHaveBeenCalled();
        expect(doc.placement.allowsGapCursor).toHaveBeenCalledWith(voidBlock);
    });

    it("hit-tests only mounted root views when virtual siblings are absent", () => {
        const { plugin, voidBlock, selection, getChildrenBlocks } = createHarness();
        getChildrenBlocks.mockImplementation(() => {
            throw new Error("unmounted sibling resolved");
        });

        const handled = plugin._resolveBlankAreaSelection(50, 150);

        expect(handled).toBe(true);
        expect(selection.setGapCursor).toHaveBeenCalledTimes(1);
        expect(selection.setGapCursor).toHaveBeenCalledWith(voidBlock, "before");
        expect(getChildrenBlocks).not.toHaveBeenCalled();
    });

    it("ignores a far offscreen pinned view when resolving root space below visible content", () => {
        const { plugin, host, lastEditable, mountedBlocks, selection } = createHarness();
        const pinnedHost = document.createElement("p");
        pinnedHost.setAttribute("data-block-id", "pinned-far");
        pinnedHost.setAttribute("data-node-type", BlockNodeType.editable);
        pinnedHost.getBoundingClientRect = () => rect(100, 2000, 300, 2040);
        host.appendChild(pinnedHost);
        mountedBlocks.set("pinned-far", {
            id: "pinned-far",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            hostElement: pinnedHost,
            parentBlock: lastEditable.parentBlock,
        });

        const handled = plugin._resolveBlankAreaSelection(50, 400);

        expect(handled).toBe(true);
        expect(selection.setCursorAtBlock).toHaveBeenCalledTimes(1);
        expect(selection.setCursorAtBlock).toHaveBeenCalledWith(lastEditable, false, false);
    });

    it("sets a gap cursor on root-padding mousedown before native selection can land", () => {
        const { plugin, host, voidBlock, selection } = createHarness();
        plugin.init();

        const down = new MouseEvent("mousedown", {
            bubbles: true,
            cancelable: true,
            clientX: 50,
            clientY: 150,
        });
        host.dispatchEvent(down);

        expect(down.defaultPrevented).toBe(true);
        expect(selection.setGapCursor).toHaveBeenCalledTimes(1);
        expect(selection.setGapCursor).toHaveBeenCalledWith(voidBlock, "before");
        expect(selection.recalculate).not.toHaveBeenCalled();

        const click = new MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            clientX: 50,
            clientY: 150,
        });
        host.dispatchEvent(click);

        expect(click.defaultPrevented).toBe(true);
        expect(selection.setGapCursor).toHaveBeenCalledTimes(1);
        expect(selection.setCursorAtBlock).not.toHaveBeenCalled();

        plugin.destroy();
    });

    it("recalculates once after caretRangeFromPoint installs a native text caret", () => {
        const { plugin, host, lastEditable, selection } = createHarness();
        document.body.appendChild(host);
        const text = document.createTextNode("hello");
        lastEditable.hostElement.appendChild(text);
        const range = document.createRange();
        range.setStart(text, 3);
        range.collapse(true);
        Object.defineProperty(document, "caretRangeFromPoint", {
            value: vi.fn().mockName("caretRangeFromPoint").mockReturnValue(range),
            configurable: true,
            writable: true,
        });

        const handled = plugin._tryTextLineEndCaret(200, 320);

        expect(handled).toBe(true);
        expect(selection.recalculate).toHaveBeenCalledTimes(1);
        const nativeRange = document.getSelection()!.getRangeAt(0);
        expect(nativeRange.startContainer).toBe(text);
        expect(nativeRange.startOffset).toBe(3);
    });

    it("resolves block blank-area hits using the content rect", () => {
        const { plugin, voidHost, voidBlock, selection } = createHarness();
        vi.spyOn(document, "elementFromPoint").mockReturnValue(voidHost);

        const shouldResolve = plugin._shouldResolveOnMouseDown({
            button: 0,
            detail: 1,
            clientX: 110,
            clientY: 150,
            target: voidHost,
        } as unknown as MouseEvent);
        const handled = plugin._resolveBlankAreaSelection(110, 150);

        expect(shouldResolve).toBe(true);
        expect(handled).toBe(true);
        expect(selection.setGapCursor).toHaveBeenCalledTimes(1);
        expect(selection.setGapCursor).toHaveBeenCalledWith(voidBlock, "before");
    });

    it("treats image right-side blank area as a gap instead of native editable DOM", () => {
        const { plugin, voidHost, voidBlock, selection } = createHarness();
        voidHost.setAttribute("data-node-type", BlockNodeType.block);
        voidBlock.nodeType = BlockNodeType.block;
        const content = voidHost.querySelector(".bc-block-content") as HTMLElement;
        content.className = "image-block__container";
        vi.spyOn(document, "elementFromPoint").mockReturnValue(voidHost);

        const shouldResolve = plugin._shouldResolveOnMouseDown({
            button: 0,
            detail: 1,
            clientX: 290,
            clientY: 150,
            target: voidHost,
        } as unknown as MouseEvent);
        const handled = plugin._resolveBlankAreaSelection(290, 150);

        expect(shouldResolve).toBe(true);
        expect(handled).toBe(true);
        expect(selection.setGapCursor).toHaveBeenCalledTimes(1);
        expect(selection.setGapCursor).toHaveBeenCalledWith(voidBlock, "after");
    });

    it("treats attachment host whitespace as a gap after content-hit plugins decline it", () => {
        const { plugin, voidHost, voidBlock, selection } = createHarness();
        voidBlock.flavour = "attachment";
        voidHost.getBoundingClientRect = () => rect(100, 100, 420, 180);
        voidHost.replaceChildren();
        const prefix = document.createElement("div");
        prefix.className = "attachment-block__icon-wrapper";
        prefix.getBoundingClientRect = () => rect(120, 120, 150, 160);
        const info = document.createElement("div");
        info.className = "attachment-block__info";
        info.getBoundingClientRect = () => rect(160, 115, 330, 165);
        const icon = document.createElement("div");
        icon.className = "attachment-block__size";
        icon.getBoundingClientRect = () => rect(340, 120, 390, 160);
        voidHost.append(prefix, info, icon);
        vi.spyOn(document, "elementFromPoint").mockReturnValue(voidHost);

        const shouldResolve = plugin._shouldResolveOnMouseDown({
            button: 0,
            detail: 1,
            clientX: 410,
            clientY: 140,
            target: voidHost,
        } as unknown as MouseEvent);
        const handled = plugin._resolveBlankAreaSelection(410, 140);

        expect(shouldResolve).toBe(true);
        expect(handled).toBe(true);
        expect(selection.setGapCursor).toHaveBeenCalledTimes(1);
        expect(selection.setGapCursor).toHaveBeenCalledWith(voidBlock, "after");
    });

    it("treats formula host whitespace as a gap after formula content clicks are filtered", () => {
        const { plugin, voidHost, voidBlock, selection } = createHarness();
        voidBlock.flavour = "formula";
        voidHost.getBoundingClientRect = () => rect(100, 100, 360, 190);
        voidHost.replaceChildren();
        const content = document.createElement("div");
        content.className = "formula-block-container";
        content.getBoundingClientRect = () => rect(130, 120, 330, 170);
        voidHost.appendChild(content);
        vi.spyOn(document, "elementFromPoint").mockReturnValue(voidHost);

        const shouldResolve = plugin._shouldResolveOnMouseDown({
            button: 0,
            detail: 1,
            clientX: 110,
            clientY: 145,
            target: voidHost,
        } as unknown as MouseEvent);
        const handled = plugin._resolveBlankAreaSelection(110, 145);

        expect(shouldResolve).toBe(true);
        expect(handled).toBe(true);
        expect(selection.setGapCursor).toHaveBeenCalledTimes(1);
        expect(selection.setGapCursor).toHaveBeenCalledWith(voidBlock, "before");
    });

    it("prevents native mousedown selection on image right-side blank area", () => {
        const { plugin, voidHost, voidBlock, selection } = createHarness();
        voidHost.setAttribute("data-node-type", BlockNodeType.block);
        voidBlock.nodeType = BlockNodeType.block;
        const content = voidHost.querySelector(".bc-block-content") as HTMLElement;
        content.className = "image-block__container";
        vi.spyOn(document, "elementFromPoint").mockReturnValue(voidHost);
        plugin.init();

        const down = new MouseEvent("mousedown", {
            bubbles: true,
            cancelable: true,
            clientX: 290,
            clientY: 150,
        });
        voidHost.dispatchEvent(down);

        expect(down.defaultPrevented).toBe(true);
        expect(selection.setGapCursor).toHaveBeenCalledTimes(1);
        expect(selection.setGapCursor).toHaveBeenCalledWith(voidBlock, "after");
        expect(selection.recalculate).not.toHaveBeenCalled();

        plugin.destroy();
    });

    it("extends the selection manually when a drag starts from root padding", () => {
        const { plugin, host } = createHarness();
        plugin.init();
        plugin._extendSelectionToPoint = vi.fn().mockName("_extendSelectionToPoint").mockReturnValue(true);

        host.dispatchEvent(new MouseEvent("mousedown", {
            bubbles: true,
            cancelable: true,
            clientX: 50,
            clientY: 150,
        }));

        const move = new MouseEvent("mousemove", {
            bubbles: true,
            cancelable: true,
            clientX: 80,
            clientY: 150,
        });
        window.dispatchEvent(move);

        expect(move.defaultPrevented).toBe(true);
        expect(plugin._extendSelectionToPoint).toHaveBeenCalledTimes(1);
        expect(plugin._extendSelectionToPoint).toHaveBeenCalledWith(80, 150);

        plugin.destroy();
    });

    it("does not run the click fallback after a handled root-padding mousedown", () => {
        const { plugin, host, voidBlock, selection } = createHarness();
        plugin.init();

        host.dispatchEvent(new MouseEvent("mousedown", {
            bubbles: true,
            cancelable: true,
            clientX: 50,
            clientY: 150,
        }));

        const click = new MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            clientX: 80,
            clientY: 150,
        });
        host.dispatchEvent(click);

        expect(click.defaultPrevented).toBe(true);
        expect(selection.setGapCursor).toHaveBeenCalledTimes(1);
        expect(selection.setGapCursor).toHaveBeenCalledWith(voidBlock, "before");
        expect(selection.setCursorAtBlock).not.toHaveBeenCalled();

        plugin.destroy();
    });
});
