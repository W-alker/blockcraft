import { CodeInlineEditorBinding } from "./codeEditorBinding";

describe("CodeInlineEditorBinding selection liveness", () => {
    const makeStaleTextSelection = (block: any) => ({
        anchor: { blockId: block.id, type: "text", offset: 0 },
        head: { blockId: block.id, type: "text", offset: 0 },
        start: { blockId: block.id, type: "text", offset: 0 },
        end: { blockId: block.id, type: "text", offset: 0 },
        commonParent: "root",
        isInSameBlock: true,
        firstBlock: block,
        lastBlock: block,
    });

    const makeHarness = () => {
        const block = {
            id: "code-1",
            flavour: "code",
            props: {},
            textLength: 4,
            textContent: vi.fn().mockName("textContent").mockReturnValue("code"),
            deleteText: vi.fn().mockName("deleteText"),
            applyDeltaOperations: vi.fn().mockName("applyDeltaOperations"),
            insertText: vi.fn().mockName("insertText"),
            setInlineRange: vi.fn().mockName("setInlineRange"),
        };
        const selection = makeStaleTextSelection(block);
        const doc = {
            isReadonly: false,
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation(() => {
                throw new Error("missing");
            }),
            selection: {
                recalculate: vi.fn().mockName("recalculate"),
            },
        };
        const context = {
            preventDefault: vi.fn().mockName("preventDefault"),
            get: (name: string) => {
                if (name === "keyboardState") {
                    return {
                        selection,
                        raw: { shiftKey: false },
                    };
                }
                throw new Error(`Unexpected state ${name}`);
            },
        };
        const plugin = new CodeInlineEditorBinding();
        (plugin as any).doc = doc;
        return { plugin, doc, block, context };
    };

    it("does not handle Enter when the code selection points at a removed block", () => {
        const { plugin, block, context } = makeHarness();

        const handled = plugin.handleEnterKey(context as any);

        expect(handled).toBe(false);
        expect(context.preventDefault).not.toHaveBeenCalled();
        expect(block.textContent).not.toHaveBeenCalled();
        expect(block.applyDeltaOperations).not.toHaveBeenCalled();
    });

    it("does not handle Tab when the code selection points at a removed block", () => {
        const { plugin, block, context } = makeHarness();

        const handled = plugin.handleTabKey(context as any);

        expect(handled).toBe(false);
        expect(context.preventDefault).not.toHaveBeenCalled();
        expect(block.insertText).not.toHaveBeenCalled();
        expect(block.applyDeltaOperations).not.toHaveBeenCalled();
    });

    it("consumes Tab without writing when the code block is readonly", () => {
        const { plugin, doc, block, context } = makeHarness();
        doc.getBlockById.mockReturnValue(block);
        (doc as any).readonlyManager = {
            isReadonly: vi.fn().mockName("isReadonly").mockReturnValue(true),
        };

        const handled = plugin.handleTabKey(context as any);

        expect(handled).toBe(true);
        expect(context.preventDefault).toHaveBeenCalled();
        expect(block.insertText).not.toHaveBeenCalled();
        expect(block.applyDeltaOperations).not.toHaveBeenCalled();
    });

    it("keeps multiline Tab selection model-owned after applying deltas", () => {
        const block = {
            id: "code-1",
            flavour: "code",
            props: {},
            textLength: 3,
            textContent: vi.fn().mockName("textContent").mockReturnValue("a\nb"),
            applyDeltaOperations: vi.fn().mockName("applyDeltaOperations"),
        };
        const selection = {
            anchor: { blockId: block.id, type: "text", offset: 0 },
            head: { blockId: block.id, type: "text", offset: 3 },
            start: { blockId: block.id, type: "text", offset: 0 },
            end: { blockId: block.id, type: "text", offset: 3 },
            commonParent: block.id,
            isInSameBlock: true,
            collapsed: false,
            firstBlock: block,
            lastBlock: block,
        };
        const doc = {
            isReadonly: false,
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(block),
            selection: {
                recalculate: vi.fn().mockName("recalculate"),
            },
        };
        const context = {
            preventDefault: vi.fn().mockName("preventDefault"),
            get: (name: string) => {
                if (name === "keyboardState") {
                    return {
                        selection,
                        raw: { shiftKey: false },
                    };
                }
                throw new Error(`Unexpected state ${name}`);
            },
        };
        const plugin = new CodeInlineEditorBinding();
        (plugin as any).doc = doc;

        const handled = plugin.handleTabKey(context as any);

        expect(handled).toBe(true);
        expect(context.preventDefault).toHaveBeenCalled();
        expect(block.applyDeltaOperations).toHaveBeenCalledTimes(1);
        expect(block.applyDeltaOperations).toHaveBeenCalledWith([
            { retain: 0 },
            { insert: "\t" },
            { retain: 2 },
            { insert: "\t" },
        ]);
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
    });

    it("delegates tracked IME commits to InputTransformer", () => {
        const plugin = new CodeInlineEditorBinding();
        (plugin as any).doc = {
            revisions: { isTracking: true },
        };
        const context = {
            getDefaultEvent: vi.fn().mockName("getDefaultEvent"),
            get: vi.fn().mockName("get"),
        };

        const handled = (plugin as any)._handleCompositionEnd(context);

        expect(handled).toBe(false);
        expect(context.getDefaultEvent).not.toHaveBeenCalled();
        expect(context.get).not.toHaveBeenCalled();
    });
});
