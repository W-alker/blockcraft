import type { Mock } from "vitest";
import { BlockNodeType } from "../block-std";
import { BlockSelection } from "../modules/selection/blockSelection";
import { TextToolbarHelper } from "./text-toolbar-helper";

async function drainMicrotasks(turns = 4) {
    for (let i = 0; i < turns; i++) {
        await Promise.resolve();
    }
}

describe("TextToolbarHelper boundary selections", () => {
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
            props: {},
        };
        const makeBlock = (id: string, hostElement: HTMLElement, text: string, index: number) => ({
            id,
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            hostElement,
            parentId: "root",
            parentBlock: root,
            props: { depth: 0 },
            plainTextOnly: false,
            textLength: text.length,
            getIndexOfParent: () => index,
            textContent: () => text,
            textDeltas: () => [{ insert: text }],
            formatText: vi.fn().mockName(`formatText:${id}`),
            updateProps: vi.fn().mockName(`updateProps:${id}`),
        });
        const p1 = makeBlock("p1", p1Host, "one", 0);
        const p2 = makeBlock("p2", p2Host, "two", 1);
        const outside = makeBlock("outside", outsideHost, "out", 2);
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
        const getBlockById = (id: string) => blocks[id];
        const doc = {
            getBlockById,
            isEditable: (block: {
                nodeType: BlockNodeType;
            }) => block.nodeType === BlockNodeType.editable,
            queryBlocksBetween,
            crud: {
                transact: (fn: () => void) => fn(),
                replaceWithSnapshots: vi.fn().mockName("replaceWithSnapshots"),
            },
            inputManger: {
                peekNextInsertAttrs: vi.fn().mockName("peekNextInsertAttrs").mockReturnValue(null),
                setNextInsertAttrs: vi.fn().mockName("setNextInsertAttrs"),
            },
            selection: {
                setSelection: vi.fn().mockName("setSelection"),
                setSuppressRecalculate: vi.fn().mockName("setSuppressRecalculate"),
                replay: vi.fn().mockName("replay"),
                recalculate: vi.fn().mockName("recalculate"),
            },
            chain: vi.fn().mockName("chain"),
            schemas: {
                createSnapshot: vi.fn().mockName("createSnapshot"),
            },
        };
        const helper = new TextToolbarHelper(doc as any);
        const selection = (anchor: any, head: any) => new BlockSelection(anchor, head, "root", getBlockById, (a, b) => blocks[a].hostElement.compareDocumentPosition(blocks[b].hostElement));

        return { helper, doc, root, p1, p2, outside, rootHost, selection, queryBlocksBetween };
    };

    it('reads the same font color from semantic fill and legacy color attributes', () => {
        const h = makeHarness();
        h.p1.textDeltas = () => [{ insert: 'one', attributes: { 't:fill': JSON.stringify({ type: 'solid', color: '#E5484D', opacity: 1 }) } }] as any;
        h.p2.textDeltas = () => [{ insert: 'two', attributes: { 's:color': '#E5484D' } }] as any;
        const range = h.selection({ blockId: 'p1', type: 'text', offset: 0, block: h.p1 }, { blockId: 'p2', type: 'text', offset: 3, block: h.p2 });
        expect(h.helper.getCurrentCommonAttrs(range as any).colors['color']).toBe('#E5484D');
        const caret = h.selection({ blockId: 'p1', type: 'text', offset: 1, block: h.p1 }, { blockId: 'p1', type: 'text', offset: 1, block: h.p1 });
        expect(h.helper.getCurrentCommonAttrs(caret as any).colors['color']).toBe('#E5484D');
        h.rootHost.remove();
    });

    it('reads mixed fli/hi paragraph indents and enforces mutual exclusion on updateBlockProps', () => {
        const h = makeHarness();
        h.p1.props = { depth: 0, fli: 2 } as any;
        h.p2.props = { depth: 0, hi: 2.5 } as any;
        const range = h.selection({ blockId: 'p1', type: 'text', offset: 0, block: h.p1 }, { blockId: 'p2', type: 'text', offset: 3, block: h.p2 });
        const mixed = h.helper.getCurrentCommonAttrs(range as any);
        expect(mixed.paragraph?.fli).toBeUndefined();
        expect(mixed.paragraph?.hi).toBeUndefined();

        h.helper.updateBlockProps({ hi: 3 }, range as any);
        expect(h.p1.updateProps).toHaveBeenCalledWith({ hi: 3, fli: null });
        expect(h.p2.updateProps).toHaveBeenCalledWith({ hi: 3 });

        h.p1.updateProps.mockClear();
        h.p2.updateProps.mockClear();
        h.p1.props = { depth: 0, hi: 3 } as any;
        h.p2.props = { depth: 0 } as any;
        h.helper.updateBlockProps({ fli: 2 }, range as any);
        expect(h.p1.updateProps).toHaveBeenCalledWith({ fli: 2, hi: null });
        expect(h.p2.updateProps).toHaveBeenCalledWith({ fli: 2 });
        h.rootHost.remove();
    });

    it('applies headings to complete paragraphs in a partial selection and leaves the outside block alone', () => {
        const h = makeHarness();
        const range = h.selection({ blockId: 'p1', type: 'text', offset: 1, block: h.p1 }, { blockId: 'p2', type: 'text', offset: 2, block: h.p2 });
        h.helper.applyHeading(1, range as any);
        for (const block of [h.p1, h.p2]) {
            expect(block.updateProps).toHaveBeenCalledTimes(1);
            expect(block.updateProps).toHaveBeenCalledWith({ heading: 1, fs: null, pfs: null, lh: null, lhf: null });
            expect(block.formatText).toHaveBeenCalledTimes(1);
            expect(block.formatText).toHaveBeenCalledWith(0, 3, expect.objectContaining({ 't:px': null, 't:fs': null, 's:fontSize': null }));
        }
        expect(h.outside.updateProps).not.toHaveBeenCalled();
        expect(h.outside.formatText).not.toHaveBeenCalled();
        h.rootHost.remove();
    });

    it('keeps plain-text blocks and low-level heading property updates outside the reset command', () => {
        const h = makeHarness();
        h.p1.plainTextOnly = true;
        h.helper.applyHeadingToBlocks(2, ['p1']);
        expect(h.p1.updateProps).not.toHaveBeenCalled();
        expect(h.p1.formatText).not.toHaveBeenCalled();
        const range = h.selection({ blockId: 'p2', type: 'text', offset: 1, block: h.p2 }, { blockId: 'p2', type: 'text', offset: 1, block: h.p2 });
        h.helper.updateBlockProps({ heading: 2 }, range as any);
        expect(h.p2.updateProps).toHaveBeenCalledTimes(1);
        expect(h.p2.updateProps).toHaveBeenCalledWith({ heading: 2 });
        expect(h.p2.formatText).not.toHaveBeenCalled();
        h.rootHost.remove();
    });

    it("reads mixed and numeric weights and clears numeric overrides through bold commands", () => {
        const h = makeHarness();
        const range = h.selection({ blockId: 'p1', type: 'text', offset: 0, block: h.p1 }, { blockId: 'p1', type: 'text', offset: 3, block: h.p1 });
        (h.p1 as any).textDeltas = () => [{ insert: 'one', attributes: { 's:fontWeight': '600' } }];
        expect(h.helper.getCurrentCommonAttrs(range as any).fontWeight).toBe(600);
        expect(h.helper.getCurrentCommonAttrs(range as any).attrs.get('bold')).toBe(true);
        h.helper.formatText({ 'a:bold': null }, range as any);
        expect(h.p1.formatText).toHaveBeenCalledWith(0, 3, { 'a:bold': null, 's:fontWeight': null, 's:font-weight': null });
        (h.p1 as any).textDeltas = () => [{ insert: 'o', attributes: { 's:fontWeight': '600' } }, { insert: 'ne', attributes: { 'a:bold': true } }];
        expect(h.helper.getCurrentCommonAttrs(range as any).fontWeight).toBeUndefined();
        expect(h.helper.getCurrentCommonAttrs(range as any).attrs.get('bold')).toBe(true);
        const caret = h.selection({ blockId: 'p1', type: 'text', offset: 1, block: h.p1 }, { blockId: 'p1', type: 'text', offset: 1, block: h.p1 });
        h.doc.inputManger.peekNextInsertAttrs.mockReturnValue({ 's:fontWeight': '500' });
        h.helper.formatTypography({ attrs: { 'a:bold': true } }, caret as any);
        expect(vi.mocked(h.doc.inputManger.setNextInsertAttrs).mock.lastCall![0]).toEqual({ 'a:bold': true });
        h.rootHost.remove();
    });

    it("reads effective pixels for a heading and mixed inline bases", () => {
        const h = makeHarness();
        (h.p1 as any).props = { depth: 0, heading: 1, pfs: 1.5 };
        const range = h.selection({ blockId: 'p1', type: 'text', offset: 0, block: h.p1 }, { blockId: 'p1', type: 'text', offset: 3, block: h.p1 });
        expect(h.helper.getFontSizePixels(range as any)).toBe(48);
        (h.p1 as any).props.fs = 20;
        expect(h.helper.getFontSizePixels(range as any)).toBe(30);
        (h.p1 as any).textDeltas = () => [
            { insert: 'o', attributes: { 't:px': 16, 't:fs': 1.25 } },
            { insert: 'ne', attributes: { 't:px': 10, 't:fs': 2 } },
        ];
        expect(h.helper.getFontSizePixels(range as any)).toBe(30);
        (h.p1 as any).textDeltas = () => [{ insert: 'o' }, { insert: 'ne', attributes: { 't:fs': 2 } }];
        expect(h.helper.getFontSizePixels(range as any)).toBeUndefined();
        h.rootHost.remove();
    });

    it("sets one actual size for a whole paragraph while retaining every multiplier", () => {
        const h = makeHarness();
        (h.p1 as any).props = { depth: 0, heading: 1, pfs: 1.5 };
        (h.p1 as any).textDeltas = () => [
            { insert: 'o', attributes: { 't:fs': 1.25 } },
            { insert: 'ne', attributes: { 't:fs': 2 } },
        ];
        const range = h.selection({ blockId: 'p1', type: 'text', offset: 0, block: h.p1 }, { blockId: 'p1', type: 'text', offset: 3, block: h.p1 });
        h.helper.formatFontSizePixels(24, range as any);
        expect(h.p1.updateProps).toHaveBeenCalledTimes(1);
        expect(h.p1.updateProps).toHaveBeenCalledWith({ fs: 16 });
        expect(vi.mocked(h.p1.formatText).mock.calls).toEqual([
            [0, 1, { 't:px': 12.8 }], [1, 2, { 't:px': 8 }],
        ]);
        expect(h.p1.props as any).toEqual({ depth: 0, heading: 1, pfs: 1.5 });
        expect(h.p2.formatText).not.toHaveBeenCalled();
        h.rootHost.remove();
    });

    it("keeps pending font scale and bold when changing caret pixels", () => {
        const h = makeHarness();
        (h.p1 as any).props = { depth: 0, pfs: 2 };
        h.doc.inputManger.peekNextInsertAttrs.mockReturnValue({ 't:fs': 1.25, 'a:bold': true });
        const caret = h.selection({ blockId: 'p1', type: 'text', offset: 1, block: h.p1 }, { blockId: 'p1', type: 'text', offset: 1, block: h.p1 });
        expect(h.helper.getFontSizePixels(caret as any)).toBe(40);
        h.helper.formatFontSizePixels(30, caret as any);
        expect(h.doc.inputManger.setNextInsertAttrs).toHaveBeenCalledWith({ 't:fs': 1.25, 'a:bold': true, 't:px': 12 }, { blockId: 'p1', index: 1 });
        expect(h.p1.updateProps).not.toHaveBeenCalled();
        h.rootHost.remove();
    });

    it("canonicalizes selected legacy em sizes without rewriting other runs", () => {
        const h = makeHarness();
        (h.p1 as any).props = { depth: 0, pfs: 2 };
        (h.p1 as any).textDeltas = () => [{ insert: 'one', attributes: { 's:fontSize': '1.25em' } }];
        const range = h.selection({ blockId: 'p1', type: 'text', offset: 1, block: h.p1 }, { blockId: 'p1', type: 'text', offset: 2, block: h.p1 });
        expect(h.helper.getFontSizePixels(range as any)).toBe(40);
        h.helper.formatFontSizePixels(25, range as any);
        expect(h.p1.formatText).toHaveBeenCalledTimes(1);
        expect(h.p1.formatText).toHaveBeenCalledWith(1, 1, { 't:px': 10, 't:fs': 1.25, 's:fontSize': null });
        h.rootHost.remove();
    });

    it("advanced scaling retains fixed bases and the other multiplier", () => {
        const h = makeHarness();
        (h.p1 as any).props = { depth: 0, fs: 20, pfs: 1.5 };
        (h.p1 as any).textDeltas = () => [{ insert: 'one', attributes: { 't:px': 12.8, 't:fs': 1.25 } }];
        const range = h.selection({ blockId: 'p1', type: 'text', offset: 0, block: h.p1 }, { blockId: 'p1', type: 'text', offset: 3, block: h.p1 });
        h.helper.formatFontScale(2, range as any);
        expect(vi.mocked(h.p1.updateProps).mock.calls).toEqual([
            [{ pfs: 2 }], [{ textDefaults: { 't:px': 12.8, 't:fs': 1.25 } }],
        ]);
        expect(h.p1.formatText).not.toHaveBeenCalled();
        h.rootHost.remove();
    });

    it("clears only fixed px and keeps a legacy em multiplier", () => {
        const h = makeHarness();
        (h.p1 as any).props = { depth: 0, fs: 20, pfs: 1.5 };
        (h.p1 as any).textDeltas = () => [{ insert: 'one', attributes: { 's:fontSize': '1.25em' } }];
        const range = h.selection({ blockId: 'p1', type: 'text', offset: 0, block: h.p1 }, { blockId: 'p1', type: 'text', offset: 3, block: h.p1 });
        h.helper.formatFontSizePixels(null, range as any);
        expect(vi.mocked(h.p1.updateProps).mock.calls).toEqual([
            [{ fs: null }], [{ textDefaults: { 's:fontSize': '1.25em' } }],
        ]);
        expect(h.p1.formatText).toHaveBeenCalledTimes(1);
        expect(h.p1.formatText).toHaveBeenCalledWith(0, 3, { 't:px': null });
        h.rootHost.remove();
    });

    it('scales an empty paragraph legacy pixel default through the same retained base', () => {
        const h = makeHarness();
        (h.p1 as any).props = { depth: 0, pfs: 1.5, textDefaults: { 's:fontSize': '24px' } };
        (h.p1 as any).textLength = 0;
        (h.p1 as any).textDeltas = () => [];
        const range = h.selection({ blockId: 'root', type: 'boundary', index: 0, block: h.root }, { blockId: 'root', type: 'boundary', index: 1, block: h.root });
        h.helper.formatFontScale(2, range as any);
        expect(vi.mocked(h.p1.updateProps).mock.calls).toEqual([
            [{ pfs: 2 }], [{ textDefaults: { 't:px': 16 } }],
        ]);
        h.rootHost.remove();
    });

    it("updates only the child blocks covered by a boundary range", () => {
        const { helper, root, p1, p2, outside, rootHost, selection, queryBlocksBetween } = makeHarness();
        const boundarySelection = selection({ blockId: "root", type: "boundary", index: 0, block: root }, { blockId: "root", type: "boundary", index: 2, block: root });

        helper.updateBlockProps({ textAlign: "center" }, boundarySelection as any);

        expect(queryBlocksBetween).not.toHaveBeenCalled();
        expect(p1.updateProps).toHaveBeenCalledTimes(1);
        expect(p1.updateProps).toHaveBeenCalledWith({ textAlign: "center" });
        expect(p2.updateProps).toHaveBeenCalledTimes(1);
        expect(p2.updateProps).toHaveBeenCalledWith({ textAlign: "center" });
        expect(outside.updateProps).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it("reads every block when reporting typography for a boundary range", () => {
        const { helper, root, p1, p2, rootHost, selection } = makeHarness();
        (p1 as any).props = { depth: 0, pfs: 1.5 };
        (p2 as any).props = { depth: 0, pfs: 1.5 };
        (p1 as any).textDeltas = () => [{ insert: "one", attributes: { "t:ff": "kai" } }];
        (p2 as any).textDeltas = () => [{ insert: "two", attributes: { "t:ff": "kai" } }];
        const boundarySelection = selection({ blockId: "root", type: "boundary", index: 0, block: root }, { blockId: "root", type: "boundary", index: 2, block: root });

        const common = helper.getCurrentCommonAttrs(boundarySelection as any);

        expect(common.typography).toEqual({ ff: "kai", fs: 1.5, ls: null });
        rootHost.remove();
    });

    it("updates only editable text blocks in a mixed block range", () => {
        const { helper, root, p1, p2, rootHost, selection } = makeHarness();
        p2.nodeType = BlockNodeType.void;
        const mixedSelection = selection({ blockId: "root", type: "boundary", index: 0, block: root }, { blockId: "root", type: "boundary", index: 2, block: root });

        helper.updateBlockProps({ lh: 1.5 }, mixedSelection as any);

        expect(p1.updateProps).toHaveBeenCalledTimes(1);

        expect(p1.updateProps).toHaveBeenCalledWith({ lh: 1.5 });
        expect(p2.updateProps).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it("updates from the boundary content block through the text endpoint block", () => {
        const { helper, root, p1, p2, outside, rootHost, selection, queryBlocksBetween } = makeHarness();
        const mixedSelection = selection({ blockId: "root", type: "boundary", index: 0, block: root }, { blockId: "p2", type: "text", offset: 2, block: p2 });

        helper.updateBlockProps({ heading: 2 }, mixedSelection as any);

        expect(queryBlocksBetween).toHaveBeenCalledWith(p1, p2, false);
        expect(queryBlocksBetween).toHaveBeenCalledWith(p1, p2, true);
        expect(p1.updateProps).toHaveBeenCalledTimes(1);
        expect(p1.updateProps).toHaveBeenCalledWith({ heading: 2 });
        expect(p2.updateProps).toHaveBeenCalledTimes(1);
        expect(p2.updateProps).toHaveBeenCalledWith({ heading: 2 });
        expect(outside.updateProps).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it("does not update neighbouring blocks for a collapsed boundary cursor", () => {
        const { helper, root, p1, p2, outside, rootHost, selection, queryBlocksBetween } = makeHarness();
        const boundaryCursor = selection({ blockId: "root", type: "boundary", index: 1, block: root }, { blockId: "root", type: "boundary", index: 1, block: root });

        helper.updateBlockProps({ textAlign: "right" }, boundaryCursor as any);

        expect(queryBlocksBetween).not.toHaveBeenCalled();
        expect(p1.updateProps).not.toHaveBeenCalled();
        expect(p2.updateProps).not.toHaveBeenCalled();
        expect(outside.updateProps).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it("returns empty common attrs for a stale selection", () => {
        const { helper, doc, root, p1, rootHost, selection } = makeHarness();
        const textSelection = selection({ blockId: "p1", type: "text", offset: 0, block: p1 }, { blockId: "p1", type: "text", offset: 2, block: p1 });
        (doc.getBlockById as any) = vi.fn().mockName("getBlockById").mockImplementation(() => {
            throw new Error("missing");
        });

        const attrs = helper.getCurrentCommonAttrs(textSelection as any);

        expect(attrs.attrs.size).toBe(0);
        expect(attrs.colors).toEqual({});
        expect(attrs.props).toEqual({});
        expect(attrs.allEditable).toBe(false);
        void root;
        rootHost.remove();
    });

    it("does not format text for a stale selection", () => {
        const { helper, doc, p1, rootHost, selection } = makeHarness();
        const textSelection = selection({ blockId: "p1", type: "text", offset: 0, block: p1 }, { blockId: "p1", type: "text", offset: 2, block: p1 });
        (doc.getBlockById as any) = vi.fn().mockName("getBlockById").mockImplementation(() => {
            throw new Error("missing");
        });

        helper.formatText({ "a:bold": true }, textSelection as any);

        expect(p1.formatText).not.toHaveBeenCalled();
        expect(doc.selection.setSelection).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it("formats an unmounted middle block through model-first CRUD", () => {
        const { helper, doc, root, p1, p2, outside, rootHost, selection } = makeHarness();
        const ids = ["p1", "p2", "outside"];
        const text: Record<string, string> = { p1: "one", p2: "two", outside: "out" };
        (doc as any).model = {
            exists: (id: string) => id === "root" || ids.includes(id),
            getNodeType: (id: string) => id === "root" ? BlockNodeType.root : BlockNodeType.editable,
            getFlavour: (id: string) => id === "root" ? "root" : "paragraph",
            getProps: (id: string) => id === "root" ? {} : { depth: 0 },
            getTextDeltas: (id: string) => id in text ? [{ insert: text[id] }] : undefined,
            getTextLength: (id: string) => text[id]?.length ?? 0,
            getChildrenIds: (id: string) => id === "root" ? ids : [],
            getParentId: (id: string) => ids.includes(id) ? "root" : null,
            getPath: (id: string) => id === "root" ? ["root"] : ["root", id],
            indexInParent: (id: string) => ids.indexOf(id),
        };
        (doc as any).isPlainTextBlock = () => false;
        (doc.crud as any).formatText = vi.fn().mockName("formatText");
        const mountedLookup = doc.getBlockById;
        (doc as any).getBlockById = vi.fn().mockName("getBlockById").mockImplementation((id: string) => {
            if (id === "p2")
                throw new Error("component is unmounted");
            return mountedLookup(id);
        });
        const textSelection = selection({ blockId: "p1", type: "text", offset: 1, block: p1 }, { blockId: "outside", type: "text", offset: 2, block: outside });

        helper.formatText({ "a:bold": true }, textSelection as any);

        expect(vi.mocked((doc.crud as any).formatText).mock.calls).toEqual([
            ["p1", 1, 2, { "a:bold": true, "s:fontWeight": null, "s:font-weight": null }],
            ["p2", 0, 3, { "a:bold": true, "s:fontWeight": null, "s:font-weight": null }],
            ["outside", 0, 2, { "a:bold": true, "s:fontWeight": null, "s:font-weight": null }],
        ]);
        expect(p2.formatText).not.toHaveBeenCalled();
        void root;
        rootHost.remove();
    });

    it("normalizes compact and legacy typography into one common toolbar state", () => {
        const { helper, p1, p2, rootHost, selection } = makeHarness();
        (p1 as any).props = { depth: 0, lh: 1.5, psb: 6, psa: 12 };
        (p2 as any).props = { depth: 0, lh: 1.5, psb: 6, psa: 12 };
        (p1 as any).textDeltas = () => [{ insert: "one", attributes: { "t:ff": "kai", "t:fs": 1.2, "t:ls": 0.1 } }];
        (p2 as any).textDeltas = () => [{ insert: "two", attributes: {
                    "s:fontFamily": '"Kaiti SC", KaiTi, serif',
                    "s:fontSize": "1.2em",
                    "s:letterSpacing": "0.1em",
                } }];
        const textSelection = selection({ blockId: "p1", type: "text", offset: 1, block: p1 }, { blockId: "p2", type: "text", offset: 2, block: p2 });

        const common = helper.getCurrentCommonAttrs(textSelection as any);

        expect(common.typography).toEqual({ ff: "kai", fs: 1.2, ls: 0.1 });
        expect(common.paragraph).toEqual({
            fli: null,
            hi: null,
            pfs: null,
            lh: 1.5,
            lhf: null,
            psb: 6,
            psa: 12,
        });
        rootHost.remove();
    });

    it("reports mixed inline and paragraph typography as undefined", () => {
        const { helper, p1, p2, rootHost, selection } = makeHarness();
        (p1 as any).props = { depth: 0, lh: 1.25, fli: 2 };
        (p2 as any).props = { depth: 0, lh: 2, fli: 3 };
        (p1 as any).textDeltas = () => [{ insert: "one", attributes: { "t:fs": 1.2 } }];
        (p2 as any).textDeltas = () => [{ insert: "two", attributes: { "t:fs": 1.5 } }];
        const textSelection = selection({ blockId: "p1", type: "text", offset: 1, block: p1 }, { blockId: "p2", type: "text", offset: 2, block: p2 });

        const common = helper.getCurrentCommonAttrs(textSelection as any);

        expect(common.typography?.fs).toBeUndefined();
        expect(common.paragraph?.lh).toBeUndefined();
        expect(common.paragraph?.fli).toBeUndefined();
        expect(common.props.fli).toBeUndefined();
        rootHost.remove();
    });

    it("excludes list blocks from first-line indent aggregation and writes", () => {
        const { helper, p1, p2, rootHost, selection } = makeHarness();
        (p1 as any).flavour = "paragraph";
        (p1 as any).props = { depth: 0, lh: 1.5, fli: 2 };
        (p2 as any).flavour = "ordered";
        (p2 as any).props = { depth: 0, lh: 1.5, fli: 4 };

        const mixedSelection = selection({ blockId: "p1", type: "text", offset: 0, block: p1 }, { blockId: "p2", type: "text", offset: 2, block: p2 });
        const mixedCommon = helper.getCurrentCommonAttrs(mixedSelection as any);
        expect(mixedCommon.paragraph?.fli).toBe(2);
        expect(mixedCommon.props.fli).toBe(2);

        helper.updateBlockProps({ lh: 2, fli: 3 }, mixedSelection as any);
        expect(p1.updateProps).toHaveBeenCalledWith({ lh: 2, fli: 3 });
        expect(p2.updateProps).toHaveBeenCalledWith({ lh: 2 });

        p1.updateProps.mockClear();
        p2.updateProps.mockClear();
        helper.updateBlockProps({ fli: 2.5 }, mixedSelection as any);
        expect(p1.updateProps).toHaveBeenCalledTimes(1);
        expect(p1.updateProps).toHaveBeenCalledWith({ fli: 2.5 });
        expect(p2.updateProps).not.toHaveBeenCalled();

        const listOnlySelection = selection({ blockId: "p2", type: "text", offset: 1, block: p2 }, { blockId: "p2", type: "text", offset: 1, block: p2 });
        const listCommon = helper.getCurrentCommonAttrs(listOnlySelection as any);
        expect(listCommon.paragraph?.fli).toBeUndefined();
        expect(listCommon.paragraph?.hi).toBeUndefined();
        expect(listCommon.props.fli).toBeUndefined();
        expect(listCommon.props.hi).toBeUndefined();

        p1.updateProps.mockClear();
        p2.updateProps.mockClear();
        helper.updateBlockProps({ hi: 2.5 }, mixedSelection as any);
        expect(p1.updateProps).toHaveBeenCalledTimes(1);
        expect(p1.updateProps).toHaveBeenCalledWith({ hi: 2.5, fli: null });
        expect(p2.updateProps).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it("promotes a complete text block font scale to pfs and clears inline size", () => {
        const { helper, doc, p1, rootHost, selection } = makeHarness();
        const textSelection = selection({ blockId: "p1", type: "text", offset: 0, block: p1 }, { blockId: "p1", type: "text", offset: 3, block: p1 });

        helper.formatTypography({ fontScale: 1.5 }, textSelection as any);

        expect(p1.updateProps).toHaveBeenCalledTimes(1);

        expect(p1.updateProps).toHaveBeenCalledWith({ pfs: 1.5 });
        expect(p1.formatText).toHaveBeenCalledTimes(1);
        expect(p1.formatText).toHaveBeenCalledWith(0, 3, {
            "t:fs": null,
            "s:fontSize": null,
        });
        expect(doc.selection.setSelection).toHaveBeenCalledWith(textSelection.start, textSelection.end);
        rootHost.remove();
    });

    it("keeps a partial text range as inline font scale", () => {
        const { helper, p1, rootHost, selection } = makeHarness();
        const textSelection = selection({ blockId: "p1", type: "text", offset: 1, block: p1 }, { blockId: "p1", type: "text", offset: 2, block: p1 });

        helper.formatTypography({ fontScale: 1.5 }, textSelection as any);

        expect(p1.updateProps).not.toHaveBeenCalled();
        expect(p1.formatText).toHaveBeenCalledTimes(1);
        expect(p1.formatText).toHaveBeenCalledWith(1, 1, {
            "t:fs": 1.5,
            "s:fontSize": null,
        });
        rootHost.remove();
    });

    it("partitions a cross-block font scale into paragraph and inline targets", () => {
        const { helper, p1, p2, rootHost, selection } = makeHarness();
        const textSelection = selection({ blockId: "p1", type: "text", offset: 0, block: p1 }, { blockId: "p2", type: "text", offset: 2, block: p2 });

        helper.formatTypography({ fontScale: 1.25 }, textSelection as any);

        expect(p1.updateProps).toHaveBeenCalledTimes(1);

        expect(p1.updateProps).toHaveBeenCalledWith({ pfs: 1.25 });
        expect(p1.formatText).toHaveBeenCalledTimes(1);
        expect(p1.formatText).toHaveBeenCalledWith(0, 3, {
            "t:fs": null,
            "s:fontSize": null,
        });
        expect(p2.updateProps).not.toHaveBeenCalled();
        expect(p2.formatText).toHaveBeenCalledTimes(1);
        expect(p2.formatText).toHaveBeenCalledWith(0, 2, {
            "t:fs": 1.25,
            "s:fontSize": null,
        });
        rootHost.remove();
    });

    it("stores a collapsed caret font scale only as next-insert attrs", () => {
        const { helper, doc, p1, rootHost, selection } = makeHarness();
        const caret = selection({ blockId: "p1", type: "text", offset: 1, block: p1 }, { blockId: "p1", type: "text", offset: 1, block: p1 });

        helper.formatTypography({ fontScale: 1.5 }, caret as any);

        expect(doc.inputManger.setNextInsertAttrs).toHaveBeenCalledWith({ "t:fs": 1.5 }, { blockId: "p1", index: 1 });
        expect(p1.updateProps).not.toHaveBeenCalled();
        expect(p1.formatText).toHaveBeenCalledTimes(1);
        expect(p1.formatText).toHaveBeenCalledWith(1, 0, {
            "t:fs": 1.5,
            "s:fontSize": null,
        });
        rootHost.remove();
    });

    it("does not update block props for a stale selection", () => {
        const { helper, doc, p1, p2, rootHost, selection } = makeHarness();
        const boundarySelection = selection({ blockId: "root", type: "boundary", index: 0, block: doc.getBlockById("root") }, { blockId: "root", type: "boundary", index: 2, block: doc.getBlockById("root") });
        (doc.getBlockById as any) = vi.fn().mockName("getBlockById").mockImplementation(() => {
            throw new Error("missing");
        });

        helper.updateBlockProps({ textAlign: "center" }, boundarySelection as any);

        expect(p1.updateProps).not.toHaveBeenCalled();
        expect(p2.updateProps).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it("does not suppress recalculation for stale block transforms", () => {
        const { helper, doc, p1, p2, rootHost, selection } = makeHarness();
        const boundarySelection = selection({ blockId: "root", type: "boundary", index: 0, block: doc.getBlockById("root") }, { blockId: "root", type: "boundary", index: 2, block: doc.getBlockById("root") });
        (doc.getBlockById as any) = vi.fn().mockName("getBlockById").mockImplementation(() => {
            throw new Error("missing");
        });

        helper.transformBlocks("bullet", boundarySelection as any);

        expect(doc.selection.setSuppressRecalculate).not.toHaveBeenCalled();
        expect(doc.chain).not.toHaveBeenCalled();
        expect(p1.updateProps).not.toHaveBeenCalled();
        expect(p2.updateProps).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it("replays transformed blocks without resampling the restored DOM selection", () => {
        const { helper, doc, p1, p2, rootHost, selection } = makeHarness();
        const textSelection = selection({ blockId: "p1", type: "text", offset: 0, block: p1 }, { blockId: "p2", type: "text", offset: 3, block: p2 });
        let nextId = 0;
        doc.schemas.createSnapshot.mockImplementation(() => ({ id: `replacement-${++nextId}` }));

        helper.transformBlocks("ordered", textSelection as any, {
            ms: "a2",
        });

        expect(doc.schemas.createSnapshot).toHaveBeenCalledWith("ordered", expect.arrayContaining([
            expect.any(Array),
            expect.objectContaining({ ms: "a2" }),
        ]));
        expect(vi.mocked(doc.selection.setSuppressRecalculate).mock.calls).toEqual([[true], [false]]);
        expect(doc.selection.replay).toHaveBeenCalledTimes(1);
        expect(doc.selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: "replacement-1", type: "text", offset: 0 },
            head: { blockId: "replacement-2", type: "text", offset: 3 },
            commonParent: "root",
        });
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it("releases selection suppression synchronously even if replay throws", () => {
        const { helper, doc, p1, p2, rootHost, selection } = makeHarness();
        const textSelection = selection({ blockId: "p1", type: "text", offset: 0, block: p1 }, { blockId: "p2", type: "text", offset: 3, block: p2 });
        let nextId = 0;
        doc.schemas.createSnapshot.mockImplementation(() => ({ id: `replacement-${++nextId}` }));
        doc.selection.replay.mockImplementation(() => {
            throw new Error("unmounted");
        });

        helper.transformBlocks("bullet", textSelection as any);

        expect(vi.mocked(doc.selection.setSuppressRecalculate).mock.calls).toEqual([[true], [false]]);
        expect(doc.selection.replay).toHaveBeenCalledTimes(1);
        rootHost.remove();
    });

    it("isolates undo boundaries and replays transformed selection synchronously", () => {
        const { helper, doc, p1, p2, rootHost, selection } = makeHarness();
        const callOrder: string[] = [];
        (doc.crud as any).undoManager = {
            stopCapturing: vi.fn().mockName("stopCapturing").mockImplementation(() => callOrder.push("stopCapturing")),
        };
        doc.crud.replaceWithSnapshots.mockImplementation(() => {
            callOrder.push("replaceWithSnapshots");
            return [];
        });
        doc.selection.replay.mockImplementation(() => {
            callOrder.push("replay");
        });

        const textSelection = selection({ blockId: "p1", type: "text", offset: 1, block: p1 }, { blockId: "p2", type: "text", offset: 2, block: p2 });
        let nextId = 0;
        doc.schemas.createSnapshot.mockImplementation(() => ({ id: `todo-${++nextId}` }));

        helper.transformBlocks("todo", textSelection as any);

        expect(callOrder).toEqual([
            "stopCapturing",
            "replaceWithSnapshots",
            "replaceWithSnapshots",
            "stopCapturing",
            "replay",
        ]);
        expect(doc.selection.replay).toHaveBeenCalledTimes(1);
        expect(doc.selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: "todo-1", type: "text", offset: 1 },
            head: { blockId: "todo-2", type: "text", offset: 2 },
            commonParent: "root",
        });
        rootHost.remove();
    });
});

describe('TextToolbarHelper selected containers', () => {
    const makeHarness = () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const nodes: Record<string, {
            type: BlockNodeType;
            children: string[];
            parent: string | null;
            flavour: string;
            props: any;
            text: string;
        }> = {
            root: { type: BlockNodeType.root, children: ['before', 'group', 'after'], parent: null, flavour: 'root', props: {}, text: '' },
            before: { type: BlockNodeType.editable, children: [], parent: 'root', flavour: 'paragraph', props: { depth: 0 }, text: 'before' },
            group: { type: BlockNodeType.block, children: ['p1', 'nested', 'image', 'code'], parent: 'root', flavour: 'object-group', props: {}, text: '' },
            p1: { type: BlockNodeType.editable, children: [], parent: 'group', flavour: 'paragraph', props: { depth: 0, heading: 1 }, text: 'one' },
            nested: { type: BlockNodeType.block, children: ['p2'], parent: 'group', flavour: 'callout', props: {}, text: '' },
            p2: { type: BlockNodeType.editable, children: [], parent: 'nested', flavour: 'paragraph', props: { depth: 0, heading: 2 }, text: 'two' },
            image: { type: BlockNodeType.void, children: [], parent: 'group', flavour: 'image', props: {}, text: '' },
            code: { type: BlockNodeType.editable, children: [], parent: 'group', flavour: 'code', props: { depth: 0 }, text: 'raw' },
            after: { type: BlockNodeType.editable, children: [], parent: 'root', flavour: 'paragraph', props: { depth: 0 }, text: 'after' },
        };
        const getPath = (id: string): string[] => nodes[id].parent ? [...getPath(nodes[id].parent!), id] : [id];
        const doc: any = {
            model: {
                exists: (id: string) => !!nodes[id],
                getNodeType: (id: string) => nodes[id].type,
                getFlavour: (id: string) => nodes[id].flavour,
                getProps: (id: string) => nodes[id].props,
                getTextDeltas: (id: string) => [{ insert: nodes[id].text }],
                getTextLength: (id: string) => nodes[id].text.length,
                getChildrenIds: (id: string) => nodes[id].children,
                getParentId: (id: string) => nodes[id].parent,
                getPath,
                indexInParent: (id: string) => nodes[nodes[id].parent!].children.indexOf(id),
            },
            getBlockById: (id: string) => ({ id, nodeType: nodes[id].type, flavour: nodes[id].flavour, hostElement: host }),
            isPlainTextBlock: (id: string) => id === 'code',
            crud: {
                transact: (fn: () => void) => fn(),
                formatText: vi.fn().mockName('formatText'),
                updateBlockProps: vi.fn().mockName('updateBlockProps'),
                replaceWithSnapshots: vi.fn().mockName('replaceWithSnapshots'),
            },
            selection: {
                setSelection: vi.fn().mockName('setSelection'),
                setSuppressRecalculate: vi.fn().mockName('setSuppressRecalculate'),
                replay: vi.fn().mockName('replay'),
            },
            inputManger: { peekNextInsertAttrs: () => null },
            schemas: { createSnapshot: vi.fn().mockName('createSnapshot').mockImplementation((flavour: string, [deltas, props]: any[]) => ({ id: `new-${deltas[0].insert}`, flavour, props })) },
        };
        const group = doc.getBlockById('group');
        const selection = new BlockSelection({ blockId: 'group', type: 'selected', block: group } as any, { blockId: 'group', type: 'selected', block: group } as any, 'root', doc.getBlockById, () => 0);
        doc.selection.value = selection;
        return { host, doc, nodes, selection, helper: new TextToolbarHelper(doc) };
    };

    it('applies font and paragraph settings to nested editable descendants only', () => {
        const { host, doc, selection, helper } = makeHarness();
        expect(helper.getFontScaleTargets(selection as any).map(target => target.blockId)).toEqual(['p1', 'p2']);
        expect(helper.getCurrentCommonAttrs(selection as any).props.heading).toBeUndefined();

        helper.formatTypography({ attrs: { 'a:bold': true }, fontScale: 1.5 }, selection as any);
        helper.updateBlockProps({ heading: 3, lh: 1.75 }, selection as any);

        expect(vi.mocked(doc.crud.formatText).mock.calls).toEqual([
            ['p1', 0, 3, { 'a:bold': true, 's:fontWeight': null, 's:font-weight': null }],
            ['p1', 0, 3, { 't:fs': null, 's:fontSize': null }],
            ['p2', 0, 3, { 'a:bold': true, 's:fontWeight': null, 's:font-weight': null }],
            ['p2', 0, 3, { 't:fs': null, 's:fontSize': null }],
        ]);
        expect(vi.mocked(doc.crud.updateBlockProps).mock.calls).toEqual([
            ['p1', { pfs: 1.5 }], ['p2', { pfs: 1.5 }],
            ['p1', { heading: 3, lh: 1.75 }], ['p2', { heading: 3, lh: 1.75 }],
        ]);
        expect(doc.selection.setSelection).toHaveBeenCalledWith(selection.start, selection.end);
        host.remove();
    });

    it('formats inline attributes inside a selected container', () => {
        const { host, doc, selection, helper } = makeHarness();
        helper.formatText({ 's:color': '#123456' }, selection as any);
        expect(vi.mocked(doc.crud.formatText).mock.calls).toEqual([
            ['p1', 0, 3, { 's:color': '#123456', 't:fill': null }],
            ['p2', 0, 3, { 's:color': '#123456', 't:fill': null }],
        ]);
        host.remove();
    });

    it('converts only editable descendants when a selected container becomes a list', async () => {
        const { host, doc, selection, helper } = makeHarness();
        const chain: any = {};
        chain.transact = (run: () => void) => { run(); return chain; };
        chain.run = () => Promise.resolve();
        doc.chain = () => chain;
        const rafSpy = (window.requestAnimationFrame as any).and
            ? window.requestAnimationFrame as Mock
            : vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(undefined as any);
        rafSpy.mockImplementation(callback => { callback(0); return 1; });

        helper.transformBlocks('bullet', selection as any);
        await drainMicrotasks();

        expect(vi.mocked(doc.crud.replaceWithSnapshots).mock.calls).toEqual([
            ['p1', [expect.objectContaining({ id: 'new-one', flavour: 'bullet' })]],
            ['p2', [expect.objectContaining({ id: 'new-two', flavour: 'bullet' })]],
        ]);
        expect(doc.selection.replay).toHaveBeenCalledTimes(1);
        expect(doc.selection.replay).toHaveBeenCalledWith(selection.toJSON());
        host.remove();
    });

    it('formats the complete text of a whole selected editable leaf', () => {
        const { host, doc, helper } = makeHarness();
        const paragraph = doc.getBlockById('before');
        const selection = new BlockSelection({ blockId: 'before', type: 'selected', block: paragraph } as any, { blockId: 'before', type: 'selected', block: paragraph } as any, 'root', doc.getBlockById, () => 0);
        expect(helper.getFontScaleTargets(selection as any)).toEqual([
            { blockId: 'before', kind: 'paragraph', start: 0, length: 6 },
        ]);
        helper.formatText({ 'a:bold': true }, selection as any);
        expect(doc.crud.formatText).toHaveBeenCalledTimes(1);
        expect(doc.crud.formatText).toHaveBeenCalledWith('before', 0, 6, { 'a:bold': true, 's:fontWeight': null, 's:font-weight': null });
        expect(doc.selection.setSelection).toHaveBeenCalledWith(selection.start, selection.end);
        host.remove();
    });

    for (const id of ['image', 'code']) {
        it(`does not format the whole selected ${id} leaf`, () => {
            const { host, doc, helper } = makeHarness();
            const block = doc.getBlockById(id);
            const point = { blockId: id, type: 'selected', block } as any;
            const selection = new BlockSelection(point, point, 'group', doc.getBlockById, () => 0);
            expect(helper.getFontScaleTargets(selection as any)).toEqual([]);
            helper.formatText({ 'a:bold': true }, selection as any);
            expect(doc.crud.formatText).not.toHaveBeenCalled();
            host.remove();
        });
    }
});

describe('TextToolbarHelper table cell selections', () => {
    const makeHarness = () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const facts: Record<string, any> = {
            table: { type: BlockNodeType.block, flavour: 'table', props: { colWidths: [100, 100] }, children: ['r0', 'r1'] },
            r0: { type: BlockNodeType.block, flavour: 'table-row', props: {}, children: ['c00', 'c01'] },
            r1: { type: BlockNodeType.block, flavour: 'table-row', props: {}, children: ['c10', 'c11'] },
            c00: { type: BlockNodeType.block, flavour: 'table-cell', props: { colspan: 2 }, children: ['p00'] },
            c01: { type: BlockNodeType.block, flavour: 'table-cell', props: { display: 'none' }, children: ['p01'] },
            c10: { type: BlockNodeType.block, flavour: 'table-cell', props: {}, children: ['p10'] },
            c11: { type: BlockNodeType.block, flavour: 'table-cell', props: {}, children: ['p11'] },
        };
        for (const id of ['p00', 'p01', 'p10', 'p11']) {
            facts[id] = { type: BlockNodeType.editable, flavour: 'paragraph', props: { depth: 0 }, children: [], text: id };
        }
        const doc: any = {
            model: {
                exists: (id: string) => !!facts[id],
                getNodeType: (id: string) => facts[id].type,
                getFlavour: (id: string) => facts[id].flavour,
                getProps: (id: string) => facts[id].props,
                getChildrenIds: (id: string) => facts[id].children,
                getTextDeltas: (id: string) => [{ insert: facts[id].text ?? '' }],
                getTextLength: (id: string) => facts[id].text?.length ?? 0,
            },
            getBlockById: (id: string) => ({ id, nodeType: facts[id].type, flavour: facts[id].flavour, hostElement: host }),
            isPlainTextBlock: () => false,
            crud: {
                transact: (run: () => void) => run(),
                formatText: vi.fn().mockName('formatText'),
                updateBlockProps: vi.fn().mockName('updateBlockProps'),
            },
            selection: { setSelection: vi.fn().mockName('setSelection') },
        };
        const selection = new BlockSelection({ blockId: 'c01', type: 'table-cell', tableId: 'table' } as any, { blockId: 'c10', type: 'table-cell', tableId: 'table' } as any, 'table', doc.getBlockById, () => 0);
        doc.selection.value = selection;
        return { host, facts, doc, selection, helper: new TextToolbarHelper(doc) };
    };

    it('formats the visible merged-cell rectangle once and leaves hidden cells untouched', () => {
        const { host, doc, selection, helper } = makeHarness();
        expect(helper.getFontScaleTargets(selection as any).map(target => target.blockId)).toEqual(['p00', 'p10', 'p11']);
        helper.formatText({ 'a:bold': true }, selection as any);
        helper.updateBlockProps({ heading: 2 }, selection as any);
        expect(vi.mocked(doc.crud.formatText).mock.calls).toEqual([
            ['p00', 0, 3, { 'a:bold': true, 's:fontWeight': null, 's:font-weight': null }],
            ['p10', 0, 3, { 'a:bold': true, 's:fontWeight': null, 's:font-weight': null }],
            ['p11', 0, 3, { 'a:bold': true, 's:fontWeight': null, 's:font-weight': null }],
        ]);
        expect(doc.selection.setSelection).toHaveBeenCalledTimes(1);
        expect(doc.selection.setSelection).toHaveBeenCalledWith(selection.start, selection.end);
        expect(vi.mocked(doc.crud.updateBlockProps).mock.calls).toEqual([
            ['p00', { heading: 2 }], ['p10', { heading: 2 }], ['p11', { heading: 2 }],
        ]);
        host.remove();
    });

    it('does not format a malformed table rectangle', () => {
        const { host, facts, doc, selection, helper } = makeHarness();
        facts['r1'].children.pop();
        expect(helper.getFontScaleTargets(selection as any)).toEqual([]);
        helper.updateBlockProps({ heading: 2 }, selection as any);
        expect(doc.crud.updateBlockProps).not.toHaveBeenCalled();
        host.remove();
    });

    it('clears conflicting lh/lhf when updating paragraph line height', () => {
        const { host, facts, doc, selection, helper } = makeHarness();
        facts['p00'].props = { lh: 1.5 };
        facts['p10'].props = { lhf: 28 };
        facts['p11'].props = {};

        helper.updateBlockProps({ lhf: 24 }, selection as any);
        expect(vi.mocked(doc.crud.updateBlockProps).mock.calls).toEqual([
            ['p00', { lhf: 24, lh: null }],
            ['p10', { lhf: 24 }],
            ['p11', { lhf: 24 }],
        ]);

        vi.mocked(doc.crud.updateBlockProps).mockClear();
        facts['p00'].props = { lhf: 24 };
        facts['p10'].props = { lhf: 24 };
        facts['p11'].props = {};
        helper.updateBlockProps({ lh: 1.75 }, selection as any);
        expect(vi.mocked(doc.crud.updateBlockProps).mock.calls).toEqual([
            ['p00', { lh: 1.75, lhf: null }],
            ['p10', { lh: 1.75, lhf: null }],
            ['p11', { lh: 1.75 }],
        ]);
        host.remove();
    });
});
