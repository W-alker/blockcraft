import { MentionPlugin } from "./index";

async function flushMicrotasks(turns = 4): Promise<void> {
    for (let i = 0; i < turns; i++) {
        await Promise.resolve();
    }
}

describe("MentionPlugin async cursor restore", () => {
    let originalScheduler: unknown;

    const createPlugin = (block: any) => {
        const plugin = new MentionPlugin({ panel: null as any });
        const doc = {
            vm: {
                get: vi.fn().mockName("get").mockReturnValue(block),
            },
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(block),
            selection: {
                setCursorAt: vi.fn().mockName("setCursorAt"),
            },
        };
        (plugin as any).doc = doc;
        return { plugin, doc };
    };

    beforeEach(() => {
        originalScheduler = (window as any).scheduler;
        (window as any).scheduler = {
            yield: vi.fn().mockName("yield").mockResolvedValue(undefined),
        };
    });

    afterEach(() => {
        if (originalScheduler === undefined) {
            delete (window as any).scheduler;
        }
        else {
            (window as any).scheduler = originalScheduler;
        }
    });

    it("restores the cursor when the mention block is still alive", async () => {
        const block = { id: "p1" };
        const { plugin, doc } = createPlugin(block);

        (plugin as any)._setCursorAtWhenBlockAlive(block, 2);
        await flushMicrotasks();

        expect(doc.selection.setCursorAt).toHaveBeenCalledTimes(1);

        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(block, 2);
    });

    it("skips cursor restore when the mention block was deleted", async () => {
        const block = { id: "p1" };
        const { plugin, doc } = createPlugin(block);
        doc.vm.get.mockReturnValue(undefined);

        (plugin as any)._setCursorAtWhenBlockAlive(block, 2);
        await flushMicrotasks();

        expect(doc.selection.setCursorAt).not.toHaveBeenCalled();
    });
});

describe("MentionPlugin selection liveness", () => {
    it("measures the trigger by model range across a Revision c-element boundary", () => {
        const rect = new DOMRect(20, 30, 8, 18);
        const modelRangeToClientRects = vi.fn().mockName("modelRangeToClientRects").mockReturnValue([rect]);
        const findBlotByOffset = vi.fn().mockName("findBlotByOffset");
        const plugin = new MentionPlugin({ panel: vi.fn().mockName("panel") });
        const block = {
            runtime: { modelRangeToClientRects, findBlotByOffset },
        };

        expect((plugin as any)._getCharRect(block, 4)).toBe(rect);
        expect(modelRangeToClientRects).toHaveBeenCalledTimes(1);
        expect(modelRangeToClientRects).toHaveBeenCalledWith(4, 5);
        expect(findBlotByOffset).not.toHaveBeenCalled();
    });

    it("skips leading zero-width boundary rects emitted before the '@' glyph after an inline embed", () => {
        const leadingZeroWidth = new DOMRect(10, 12, 0, 18);
        const atGlyphRect = new DOMRect(24, 34, 10, 18);
        const modelRangeToClientRects = vi.fn().mockName("modelRangeToClientRects").mockReturnValue([
            leadingZeroWidth,
            atGlyphRect,
        ]);
        const findBlotByOffset = vi.fn().mockName("findBlotByOffset");
        const plugin = new MentionPlugin({ panel: vi.fn().mockName("panel") });
        const block = {
            runtime: { modelRangeToClientRects, findBlotByOffset },
        };

        expect((plugin as any)._getCharRect(block, 1)).toBe(atGlyphRect);
        expect(findBlotByOffset).not.toHaveBeenCalled();
    });

    it("opens after an atomic inline embed such as a date", () => {
        const block = {
            id: "p1",
            plainTextOnly: false,
            textDeltas: vi.fn().mockName("textDeltas").mockReturnValue([
                { insert: { date: "2026-08-17T18:00" } },
            ]),
        };
        const selection = {
            anchor: { blockId: "p1", type: "text", offset: 1 },
            head: { blockId: "p1", type: "text", offset: 1 },
            start: { blockId: "p1", type: "text", offset: 1 },
            end: { blockId: "p1", type: "text", offset: 1 },
            commonParent: "root",
            collapsed: true,
            firstBlock: block,
            lastBlock: block,
        };
        const plugin = new MentionPlugin({ panel: vi.fn().mockName("panel") });
        const doc = {
            model: { exists: vi.fn().mockName("exists").mockReturnValue(true) },
            isReadonly: false,
            selection: { value: selection },
        };
        (plugin as any).doc = doc;
        vi.spyOn(plugin, "openAt").mockReturnValue(true);
        const preventDefault = vi.fn().mockName("preventDefault");

        expect(plugin.onBindingInput({
            getDefaultEvent: () => ({
                data: "@",
                isComposing: false,
                preventDefault,
            }),
        } as any)).toBe(true);

        expect(preventDefault).toHaveBeenCalled();
        expect(plugin.openAt).toHaveBeenCalledTimes(1);
        expect(plugin.openAt).toHaveBeenCalledWith(block as any, 1);
    });

    it("opens after an inline embed preceded by ordinary text", () => {
        const block = {
            id: "p1",
            plainTextOnly: false,
            textDeltas: vi.fn().mockName("textDeltas").mockReturnValue([
                { insert: "新版前端UI框架 " },
                { insert: { mention: "程旭" } },
            ]),
        };
        const selection = {
            anchor: { blockId: "p1", type: "text", offset: 10 },
            head: { blockId: "p1", type: "text", offset: 10 },
            start: { blockId: "p1", type: "text", offset: 10 },
            end: { blockId: "p1", type: "text", offset: 10 },
            commonParent: "root",
            collapsed: true,
            firstBlock: block,
            lastBlock: block,
        };
        const plugin = new MentionPlugin({ panel: vi.fn().mockName("panel") });
        const doc = {
            model: { exists: vi.fn().mockName("exists").mockReturnValue(true) },
            isReadonly: false,
            selection: { value: selection },
        };
        (plugin as any).doc = doc;
        vi.spyOn(plugin, "openAt").mockReturnValue(true);
        const preventDefault = vi.fn().mockName("preventDefault");

        expect(plugin.onBindingInput({
            getDefaultEvent: () => ({
                data: "@",
                isComposing: false,
                preventDefault,
            }),
        } as any)).toBe(true);

        expect(preventDefault).toHaveBeenCalled();
        expect(plugin.openAt).toHaveBeenCalledTimes(1);
        expect(plugin.openAt).toHaveBeenCalledWith(block as any, 10);
    });

    it("does not open a mention session from a stale text cursor", () => {
        const block = {
            id: "p1",
            plainTextOnly: false,
            textDeltas: vi.fn().mockName("textDeltas").mockReturnValue([{ insert: "" }]),
            yText: {
                insert: vi.fn().mockName("insert"),
            },
        };
        const selection = {
            anchor: { blockId: "p1", type: "text", offset: 0 },
            head: { blockId: "p1", type: "text", offset: 0 },
            start: { blockId: "p1", type: "text", offset: 0 },
            end: { blockId: "p1", type: "text", offset: 0 },
            commonParent: "root",
            collapsed: true,
            firstBlock: block,
            lastBlock: block,
        };
        const panel = vi.fn().mockName("panel");
        const plugin = new MentionPlugin({ panel });
        const doc = {
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation(() => {
                throw new Error("missing");
            }),
            selection: {
                value: selection,
                setSelection: vi.fn().mockName("setSelection"),
            },
            crud: {
                transact: vi.fn().mockName("transact"),
            },
        };
        (plugin as any).doc = doc;
        const preventDefault = vi.fn().mockName("preventDefault");

        plugin.onBindingInput({
            getDefaultEvent: () => ({
                data: "@",
                isComposing: false,
                preventDefault,
            }),
        } as any);

        expect(preventDefault).not.toHaveBeenCalled();
        expect(doc.crud.transact).not.toHaveBeenCalled();
        expect(doc.selection.setSelection).not.toHaveBeenCalled();
        expect(panel).not.toHaveBeenCalled();
    });

    it("atomically replaces a slash query when opened from another command surface", () => {
        const block = {
            id: "p1",
            textLength: 12,
            plainTextOnly: false,
            applyDeltaOperations: vi.fn().mockName("applyDeltaOperations"),
        };
        const panel = vi.fn().mockName("panel");
        const plugin = new MentionPlugin({ panel });
        const doc = {
            vm: { get: vi.fn().mockName("get").mockReturnValue(block) },
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(block),
            isReadonly: false,
            selection: { setSelection: vi.fn().mockName("setSelection") },
        };
        (plugin as any).doc = doc;
        vi.spyOn(plugin as any, "_openSession").mockReturnValue(undefined);

        expect(plugin.openAt(block as any, 3, 6)).toBe(true);

        expect(block.applyDeltaOperations).toHaveBeenCalledTimes(1);

        expect(block.applyDeltaOperations).toHaveBeenCalledWith([
            { retain: 3 },
            { delete: 6 },
            { insert: "@" },
        ]);
        expect(doc.selection.setSelection).toHaveBeenCalledTimes(1);
        expect(doc.selection.setSelection).toHaveBeenCalledWith({
            blockId: "p1",
            type: "text",
            index: 4,
            length: 0,
        });
        expect((plugin as any)._openSession).toHaveBeenCalledTimes(1);
        expect((plugin as any)._openSession).toHaveBeenCalledWith(block, 3);
    });
});
