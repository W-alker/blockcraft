import type { Mock } from "vitest";
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Injector, provideZonelessChangeDetection, runInInjectionContext, signal } from "@angular/core";

function createFixedToolbar(cdr: ChangeDetectorRef): FixedTextToolbarComponent {
    const injector = Injector.create({
        providers: [{ provide: ChangeDetectorRef, useValue: cdr }],
    });
    return runInInjectionContext(injector, () => new FixedTextToolbarComponent());
}
import { TestBed } from "@angular/core/testing";
import { Subject } from "rxjs";
import { CsDropdownDirective } from "@cses/ui/dropdown";
import { BlockNodeType } from "../../../framework";
import { BlockSelection } from "../../../framework/modules/selection/blockSelection";
import { getWordArtPreset } from "../../../blocks/word-art-block";
import { getTextBoxPreset } from "../../../blocks/text-box-block";
import { SHAPE_CATEGORIES, SHAPE_DEFINITIONS, } from "../../../blocks/shape-block";
import { FixedTextToolbarComponent } from "./fixed-toolbar.component";
import { IS_MAC } from "../../../global";

describe("FixedTextToolbarComponent responsive layout", () => {
    const makeComponent = () => {
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck")
        };
        return createFixedToolbar(cdr as any);
    };

    it("accepts a host mode without echoing it and emits only user changes", () => {
        const component = makeComponent();
        const emit = vi.spyOn(component.toolbarModeChange, 'emit').mockReturnValue(undefined);
        component.toolbarMode = 'simple';
        expect(component.toolbarMode).toBe('simple');
        expect(emit).not.toHaveBeenCalled();
        (component as any).setToolbarMode('full');
        (component as any).setToolbarMode('full');
        expect(emit).toHaveBeenCalledTimes(1);
        expect(emit).toHaveBeenCalledWith('full');
    });

    it("degrades container layouts one tier at a time when content overflows", () => {
        const component = makeComponent();

        expect((component as any).nextToolbarLayout("wide")).toBe("balanced");
        expect((component as any).nextToolbarLayout("balanced")).toBe("compact");
        expect((component as any).nextToolbarLayout("compact")).toBe("narrow");
        expect((component as any).nextToolbarLayout("narrow")).toBeNull();
    });

    it("keeps the complete inline command set in the overflow menu", () => {
        const component = makeComponent();

        expect((component as any).narrowInlineActions.map((item: {
            value: string;
        }) => item.value)).toEqual(["bold", "italic", "underline", "strike", "code", "sup", "sub"]);
    });

    it("keeps superscript and subscript mutually exclusive from the narrow menu", () => {
        const component = makeComponent();
        const trigger = { close: vi.fn().mockName("close") };
        const toggleScript = vi.spyOn(component as any, "toggleScriptAttr").mockReturnValue(undefined);
        const toggleInline = vi.spyOn(component as any, "toggleInlineAttr").mockReturnValue(undefined);

        (component as any).onNarrowInlineItemClicked({ value: "sup" }, trigger);

        expect(trigger.close).toHaveBeenCalled();
        expect(toggleScript).toHaveBeenCalledTimes(1);
        expect(toggleScript).toHaveBeenCalledWith("sup");
        expect(toggleInline).not.toHaveBeenCalled();
    });

    it("measures the command body without including popup template hosts", () => {
        const component = makeComponent();
        const host = document.createElement("div");
        const body = document.createElement("div");
        body.className = "toolbar-body";
        host.append(body, document.createElement("cs-dropdown-menu"));
        Object.defineProperty(body, "clientWidth", { value: 500 });
        Object.defineProperty(body, "scrollWidth", { value: 500, configurable: true });
        expect((component as any).layoutController.hasVisibleToolbarOverflow(host)).toBe(false);
        Object.defineProperty(body, "scrollWidth", { value: 540 });
        expect((component as any).layoutController.hasVisibleToolbarOverflow(host)).toBe(true);
    });

    it("keeps only frequent typography values in quick dropdowns", () => {
        const component = makeComponent();

        expect((component as any).quickFontSizePresets).toEqual([
            12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 64, 72,
        ]);
        expect((component as any).quickLetterSpacingPresets).toEqual([
            -0.05, -0.025, 0.025, 0.05, 0.1,
        ]);
    });

    it("keeps superscript and subscript in one mutually exclusive split action", () => {
        const component = makeComponent();
        const formatText = vi.fn().mockName("formatText");
        component.utils = { formatText } as any;
        component.activeAttrs = new Map([["sup", true]]);
        vi.spyOn(component as any, "runWithSelection").mockImplementation(((run: () => void) => run()) as any);

        (component as any).toggleScriptAttr("sub");

        expect(formatText).toHaveBeenCalledWith({
            "a:sub": true,
            "a:sup": null,
        });
    });

    it("uses the active baseline action as the split-button main action", () => {
        const component = makeComponent();
        component.activeAttrs = new Map([["sub", true]]);

        expect((component as any).activeScriptAction.value).toBe("sub");
        expect((component as any).activeScriptAction.icon).toBe("bc_xiabiao");
    });
});

describe("FixedTextToolbarComponent boundary selections", () => {
    const makeHarness = () => {
        const rootHost = document.createElement("div");
        const p1Host = document.createElement("p");
        const p2Host = document.createElement("p");
        const p3Host = document.createElement("p");
        rootHost.append(p1Host, p2Host, p3Host);
        document.body.appendChild(rootHost);

        const root = {
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            hostElement: rootHost,
            childrenIds: ["p1", "p2", "p3"],
            childrenLength: 3,
        };
        const makeBlock = (id: string, hostElement: HTMLElement, index: number) => ({
            id,
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            hostElement,
            parentId: "root",
            parentBlock: root,
            props: {},
            plainTextOnly: false,
            textLength: 1,
            getIndexOfParent: () => index,
        });
        const p1 = makeBlock("p1", p1Host, 0);
        const p2 = makeBlock("p2", p2Host, 1);
        const p3 = makeBlock("p3", p3Host, 2);
        const blocks: Record<string, any> = { root, p1, p2, p3 };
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
            schemas: { get: () => null },
            isEditable: (block: {
                nodeType: BlockNodeType;
            }) => block.nodeType === BlockNodeType.editable,
            queryBlocksBetween,
        };
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck")
        };
        const component = createFixedToolbar(cdr as any);
        component.doc = doc as any;
        const selection = (from: number, to: number) => new BlockSelection({ blockId: "root", type: "boundary", index: from, block: root } as any, { blockId: "root", type: "boundary", index: to, block: root } as any, "root", getBlockById, (a, b) => blocks[a].hostElement.compareDocumentPosition(blocks[b].hostElement));

        return { component, p1, p2, p3, rootHost, selection, queryBlocksBetween };
    };

    for (const multi of [false, true]) {
        it(`enables text, size, line-height and heading controls for ${multi ? 'multiple' : 'one'} whole selected paragraphs`, () => {
            const { component, p1, p2, rootHost } = makeHarness();
            const range = new BlockSelection({ blockId: p1.id, type: 'selected', block: p1 } as any, { blockId: multi ? p2.id : p1.id, type: 'selected', block: multi ? p2 : p1 } as any, 'root', id => component.doc.getBlockById(id) as any, (a, b) => component.doc.getBlockById(a).hostElement.compareDocumentPosition(component.doc.getBlockById(b).hostElement));
            (component as any).syncToolbarState(range);
            expect(component.allEditable).toBe(true);
            expect(component.canSetFontScale).toBe(true);
            expect(component.canSetLineHeight).toBe(true);
            expect(component.canTransformBlocks).toBe(true);
            (component.doc as any).readonlyManager = { isSelectionReadonly: () => true };
            (component as any).syncToolbarState(range);
            expect(component.allEditable).toBe(false);
            expect(component.canSetFontScale).toBe(false);
            expect(component.canSetLineHeight).toBe(false);
            expect(component.canTransformBlocks).toBe(false);
            rootHost.remove();
        });
    }

    it('keeps a whole selected paragraph and image range formattable without enabling structural transforms', () => {
        const { component, p1, p2, rootHost } = makeHarness();
        p2.nodeType = BlockNodeType.void;
        const range = new BlockSelection({ blockId: p1.id, type: 'selected', block: p1 } as any, { blockId: p2.id, type: 'selected', block: p2 } as any, 'root', id => component.doc.getBlockById(id) as any, (a, b) => component.doc.getBlockById(a).hostElement.compareDocumentPosition(component.doc.getBlockById(b).hostElement));
        (component as any).syncToolbarState(range);
        expect(component.allEditable).toBe(true);
        expect(component.canSetFontScale).toBe(true);
        expect(component.canSetLineHeight).toBe(true);
        expect(component.canTransformBlocks).toBe(false);
        p1.plainTextOnly = true;
        (component as any).syncToolbarState(range);
        expect(component.allEditable).toBe(false);
        expect(component.canSetFontScale).toBe(false);
        expect(component.canSetLineHeight).toBe(false);
        rootHost.remove();
    });

    it("does not treat a collapsed boundary cursor as a transformable block range", () => {
        const { component, rootHost, selection, queryBlocksBetween } = makeHarness();
        const boundaryCursor = selection(1, 1);

        expect((component as any).canTransformSelection(boundaryCursor)).toBe(false);
        expect(queryBlocksBetween).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it("treats a boundary range covering one block as transformable", () => {
        const { component, rootHost, selection, queryBlocksBetween } = makeHarness();
        const boundaryRange = selection(0, 1);

        expect((component as any).canTransformSelection(boundaryRange)).toBe(true);
        expect(queryBlocksBetween).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it("enables paragraph-aware font scaling for a boundary block range", () => {
        const { component, rootHost, selection } = makeHarness();
        const boundaryRange = selection(0, 2);

        expect((component as any).canSetFontScaleForSelection(boundaryRange)).toBe(true);
        rootHost.remove();
    });

    it("resolves the exact child ids for a multi-block boundary range", () => {
        const { component, p1, p2, rootHost, selection } = makeHarness();
        const boundaryRange = selection(0, 2);

        expect((component as any).getSelectedBlockIds(boundaryRange)).toEqual([
            p1.id,
            p2.id,
        ]);
        rootHost.remove();
    });

    it("enables line height when a mixed block range contains one editable text block", () => {
        const { component, p2, rootHost, selection } = makeHarness();
        p2.nodeType = BlockNodeType.void;
        const mixedRange = selection(0, 2);

        expect((component as any).canTransformSelection(mixedRange)).toBe(false);
        expect((component as any).canFormatTextSelection(mixedRange)).toBe(true);
        expect((component as any).canSetLineHeightForSelection(mixedRange)).toBe(true);
        (component as any).syncToolbarState(mixedRange);
        expect(component.canTransformBlocks).toBe(false);
        expect(component.allEditable).toBe(true);
        rootHost.remove();
    });

    it("keeps text formatting enabled when editable endpoints span a non-editable block", () => {
        const { component, p1, p2, p3, rootHost } = makeHarness();
        p2.nodeType = BlockNodeType.void;
        const blocks = { p1, p2, p3 } as Record<string, any>;
        const mixedTextRange = new BlockSelection({ blockId: "p1", type: "text", offset: 0, block: p1 } as any, { blockId: "p3", type: "text", offset: 1, block: p3 } as any, "root", (id) => blocks[id], (a, b) => blocks[a].hostElement.compareDocumentPosition(blocks[b].hostElement));

        expect((component as any).canTransformSelection(mixedTextRange)).toBe(false);
        expect((component as any).canFormatTextSelection(mixedTextRange)).toBe(true);
        (component as any).syncToolbarState(mixedTextRange);
        expect(component.canTransformBlocks).toBe(false);
        expect(component.allEditable).toBe(true);
        rootHost.remove();
    });

    it("disables line height when a block range has no editable text block", () => {
        const { component, p1, p2, rootHost, selection } = makeHarness();
        p1.nodeType = BlockNodeType.void;
        p2.nodeType = BlockNodeType.block;
        const nonEditableRange = selection(0, 2);

        expect((component as any).canSetLineHeightForSelection(nonEditableRange)).toBe(false);
        expect((component as any).canFormatTextSelection(nonEditableRange)).toBe(false);
        rootHost.remove();
    });

    it("allows spacing on a non-editable block while keeping line height unavailable", () => {
        const { component, p1, rootHost, selection } = makeHarness();
        p1.nodeType = BlockNodeType.void;
        p1.flavour = 'divider';
        p1.props = { psb: 6, psa: 12 };
        const range = selection(0, 1);

        expect((component as any).canSetParagraphSpacingForSelection(range)).toBe(true);
        expect((component as any).canSetLineHeightForSelection(range)).toBe(false);
        expect((component as any).typographySettings.getCommonParagraphSpacing(range)).toEqual({ psb: 6, psa: 12 });
        rootHost.remove();
    });

    it("writes spacing to editable and non-editable blocks in one transaction", () => {
        const { component, p2, rootHost, selection } = makeHarness();
        p2.nodeType = BlockNodeType.void;
        p2.flavour = 'divider';
        const range = selection(0, 2);
        const transact = vi.fn().mockName('transact').mockImplementation((run: () => void) => run());
        const updateBlockProps = vi.fn().mockName('updateBlockProps');
        const updateTextProps = vi.fn().mockName('updateTextProps');
        component.doc = {
            ...component.doc,
            selection: { value: range, createSelection: () => range, replay: vi.fn().mockName("replay") },
            crud: { transact, updateBlockProps },
        } as any;
        component.utils = { updateBlockProps: updateTextProps } as any;

        (component as any).typographySettings.applyParagraphSettingsResult(range.toJSON(), {
            patch: { lh: 1.5, psb: 6, psa: 12 },
        });

        expect(transact).toHaveBeenCalledTimes(1);
        expect(updateTextProps).toHaveBeenCalledTimes(1);
        expect(updateTextProps).toHaveBeenCalledWith({ lh: 1.5 }, range);
        expect(updateBlockProps).toHaveBeenCalledTimes(2);
        expect(updateBlockProps).toHaveBeenCalledWith('p1', { psb: 6, psa: 12 });
        expect(updateBlockProps).toHaveBeenCalledWith('p2', { psb: 6, psa: 12 });
        rootHost.remove();
    });

    it("writes spacing to a selected image instead of its editable caption", () => {
        const { component, p1, rootHost } = makeHarness();
        p1.nodeType = BlockNodeType.block;
        p1.flavour = 'image';
        (p1 as any).childrenIds = ['caption'];
        const caption = {
            id: 'caption', flavour: 'paragraph', nodeType: BlockNodeType.editable,
            parentId: p1.id, parentBlock: p1, childrenIds: [], props: {},
            hostElement: document.createElement('p'),
        };
        p1.hostElement.appendChild(caption.hostElement);
        const getBlockById = component.doc.getBlockById.bind(component.doc);
        const resolveBlock = (id: string) => id === caption.id ? caption : getBlockById(id);
        const selectedImage = new BlockSelection({ blockId: p1.id, type: 'selected', block: p1 } as any, { blockId: p1.id, type: 'selected', block: p1 } as any, 'root', resolveBlock as any, () => 0);
        const updateBlockProps = vi.fn().mockName('updateBlockProps');
        component.doc = {
            ...component.doc,
            getBlockById: resolveBlock,
            selection: { value: selectedImage, createSelection: () => selectedImage, replay: vi.fn().mockName("replay") },
            crud: { transact: (run: () => void) => run(), updateBlockProps },
        } as any;

        expect((component as any).typographySettings.getSelectedSpacingOwnerId(selectedImage)).toBe(p1.id);
        expect((component as any).typographySettings.getParagraphSpacingTargetIds(selectedImage)).toEqual([p1.id]);
        (component as any).typographySettings.applyParagraphSettingsResult(selectedImage.toJSON(), {
            patch: { psb: 12, psa: 6 },
        });
        expect(updateBlockProps).toHaveBeenCalledTimes(1);
        expect(updateBlockProps).toHaveBeenCalledWith(p1.id, { psb: 12, psa: 6 });
        rootHost.remove();
    });
});

describe('FixedTextToolbarComponent selected containers', () => {
    it('enables font, paragraph, and heading commands for editable descendants', () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const nodes: Record<string, any> = {
            root: { id: 'root', flavour: 'root', nodeType: BlockNodeType.root, childrenIds: ['group'], parentId: null, props: {} },
            group: { id: 'group', flavour: 'object-group', nodeType: BlockNodeType.block, childrenIds: ['p1', 'nested', 'image'], parentId: 'root', props: {} },
            p1: { id: 'p1', flavour: 'paragraph', nodeType: BlockNodeType.editable, childrenIds: [], parentId: 'group', props: { depth: 0 }, text: 'one' },
            nested: { id: 'nested', flavour: 'callout', nodeType: BlockNodeType.block, childrenIds: ['p2'], parentId: 'group', props: {} },
            p2: { id: 'p2', flavour: 'paragraph', nodeType: BlockNodeType.editable, childrenIds: [], parentId: 'nested', props: { depth: 0 }, text: 'two' },
            image: { id: 'image', flavour: 'image', nodeType: BlockNodeType.void, childrenIds: [], parentId: 'group', props: {} },
        };
        for (const node of Object.values(nodes)) {
            node.hostElement = host;
            node.parentBlock = node.parentId ? nodes[node.parentId] : null;
        }
        const doc: any = {
            model: {
                exists: (id: string) => !!nodes[id],
                getNodeType: (id: string) => nodes[id].nodeType,
                getFlavour: (id: string) => nodes[id].flavour,
                getProps: (id: string) => nodes[id].props,
                getChildrenIds: (id: string) => nodes[id].childrenIds,
                getTextDeltas: (id: string) => [{ insert: nodes[id].text ?? '' }],
                getTextLength: (id: string) => nodes[id].text?.length ?? 0,
            },
            getBlockById: (id: string) => nodes[id],
            isPlainTextBlock: () => false,
            schemas: { get: () => null },
            selection: {},
        };
        const selection = new BlockSelection({ blockId: 'group', type: 'selected', block: nodes['group'] } as any, { blockId: 'group', type: 'selected', block: nodes['group'] } as any, 'root', doc.getBlockById, () => 0);
        doc.selection.value = selection;
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck")
        };
        const component = createFixedToolbar(cdr as any);
        component.doc = doc;

        expect((component as any).canTransformSelection(selection)).toBe(true);
        expect((component as any).canFormatTextSelection(selection)).toBe(true);
        expect((component as any).canSetLineHeightForSelection(selection)).toBe(true);
        expect((component as any).canSetFontScaleForSelection(selection)).toBe(true);
        expect((component as any).canSetParagraphSpacingForSelection(selection)).toBe(true);
        (component as any).syncToolbarState(selection);
        expect(component.allEditable).toBe(true);
        expect(component.canTransformBlocks).toBe(true);
        expect(component.canSetFontScale).toBe(true);
        expect(component.canSetLineHeight).toBe(true);
        expect(component.canSetParagraphSpacing).toBe(true);
        host.remove();
    });

    it('enables text and paragraph controls for a model table-cell selection', () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const nodes: Record<string, any> = {
            table: { id: 'table', flavour: 'table', nodeType: BlockNodeType.block, childrenIds: ['row'], props: { colWidths: [100] } },
            row: { id: 'row', flavour: 'table-row', nodeType: BlockNodeType.block, childrenIds: ['cell'], parentId: 'table', props: {} },
            cell: { id: 'cell', flavour: 'table-cell', nodeType: BlockNodeType.block, childrenIds: ['text'], parentId: 'row', props: {} },
            text: { id: 'text', flavour: 'paragraph', nodeType: BlockNodeType.editable, childrenIds: [], parentId: 'cell', props: { depth: 0 }, text: 'cell text' },
        };
        for (const node of Object.values(nodes)) {
            node.hostElement = host;
            node.parentBlock = node.parentId ? nodes[node.parentId] : null;
        }
        const doc: any = {
            model: {
                exists: (id: string) => !!nodes[id],
                getNodeType: (id: string) => nodes[id].nodeType,
                getFlavour: (id: string) => nodes[id].flavour,
                getProps: (id: string) => nodes[id].props,
                getChildrenIds: (id: string) => nodes[id].childrenIds,
                getTextDeltas: (id: string) => [{ insert: nodes[id].text ?? '' }],
                getTextLength: (id: string) => nodes[id].text?.length ?? 0,
            },
            getBlockById: (id: string) => nodes[id],
            isPlainTextBlock: () => false,
            schemas: { get: () => null },
            selection: {},
        };
        const point = { blockId: 'cell', type: 'table-cell', tableId: 'table', block: nodes['cell'] } as any;
        const selection = new BlockSelection(point, point, 'table', doc.getBlockById, () => 0);
        doc.selection.value = selection;
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck")
        };
        const component = createFixedToolbar(cdr as any);
        component.doc = doc;

        expect((component as any).canFormatTextSelection(selection)).toBe(true);
        expect((component as any).canTransformSelection(selection)).toBe(true);
        expect((component as any).canSetFontScaleForSelection(selection)).toBe(true);
        expect((component as any).canSetLineHeightForSelection(selection)).toBe(true);
        expect((component as any).canSetParagraphSpacingForSelection(selection)).toBe(true);
        (component as any).syncToolbarState(selection);
        expect(component.allEditable).toBe(true);
        expect(component.canTransformBlocks).toBe(true);
        host.remove();
    });
});

describe("FixedTextToolbarComponent block insertion placement", () => {
    const makeHarness = () => {
        const rootHost = document.createElement("div");
        const beforeHost = document.createElement("p");
        const tableHost = document.createElement("div");
        const cellHost = document.createElement("td");
        const columnsHost = document.createElement("div");
        const columnHost = document.createElement("div");
        const columnParagraphHost = document.createElement("p");
        rootHost.append(beforeHost, tableHost, columnsHost);
        tableHost.appendChild(cellHost);
        columnsHost.appendChild(columnHost);
        columnHost.appendChild(columnParagraphHost);
        document.body.appendChild(rootHost);

        const root = {
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            hostElement: rootHost,
            childrenIds: ["p1", "table-1", "columns-1"],
            childrenLength: 3,
        };
        const paragraph = {
            id: "p1",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            hostElement: beforeHost,
            parentId: "root",
            parentBlock: root,
            props: {},
            plainTextOnly: false,
            textLength: 1,
            getIndexOfParent: () => 0,
        };
        const table = {
            id: "table-1",
            flavour: "table",
            nodeType: BlockNodeType.block,
            hostElement: tableHost,
            parentId: "root",
            parentBlock: root,
            childrenIds: ["row-1"],
            childrenLength: 1,
            getIndexOfParent: () => 1,
        };
        const cell = {
            id: "cell-1",
            flavour: "table-cell",
            nodeType: BlockNodeType.block,
            hostElement: cellHost,
            parentId: "row-1",
            parentBlock: null,
            childrenIds: [],
            childrenLength: 0,
            getIndexOfParent: () => 0,
        };
        const columns = {
            id: "columns-1",
            flavour: "columns",
            nodeType: BlockNodeType.block,
            hostElement: columnsHost,
            parentId: "root",
            parentBlock: root,
            childrenIds: ["column-1"],
            childrenLength: 1,
            getIndexOfParent: () => 2,
        };
        const column = {
            id: "column-1",
            flavour: "column",
            nodeType: BlockNodeType.block,
            hostElement: columnHost,
            parentId: "columns-1",
            parentBlock: columns,
            childrenIds: ["p-col"],
            childrenLength: 1,
            getIndexOfParent: () => 0,
        };
        const columnParagraph = {
            id: "p-col",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            hostElement: columnParagraphHost,
            parentId: "column-1",
            parentBlock: column,
            props: {},
            plainTextOnly: false,
            textLength: 1,
            getIndexOfParent: () => 0,
        };
        const blocks: Record<string, any> = {
            root,
            p1: paragraph,
            "table-1": table,
            "cell-1": cell,
            "columns-1": columns,
            "column-1": column,
            "p-col": columnParagraph,
        };
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck")
        };
        const component = createFixedToolbar(cdr as any);
        let currentSelection: BlockCraft.Selection | null = null;
        const tableSnapshot = {
            id: "new-table",
            flavour: "table",
            nodeType: BlockNodeType.block,
            props: {},
            meta: {},
            children: [],
        };
        const shapeSnapshot = {
            id: "new-shape",
            flavour: "shape",
            nodeType: BlockNodeType.block,
            props: { shapeType: "diamond" },
            meta: {},
            children: [],
        };
        const wordArtSnapshot = {
            id: "new-word-art",
            flavour: "word-art",
            nodeType: BlockNodeType.editable,
            props: {},
            meta: {},
            children: [{ insert: "艺术字" }],
        };
        const textBoxSnapshot = {
            id: "new-text-box",
            flavour: "text-box",
            nodeType: BlockNodeType.block,
            props: {},
            meta: {},
            children: [],
        };
        const enterEditing = vi.fn().mockName("enterEditing");
        const textBoxEnterEditing = vi.fn().mockName("textBoxEnterEditing");
        const wordArtBlock = {
            id: wordArtSnapshot.id,
            flavour: "word-art",
            enterEditing,
        };
        const textBoxBlock = {
            id: textBoxSnapshot.id,
            flavour: "text-box",
            enterEditing: textBoxEnterEditing,
        };
        const createSnapshot = vi.fn().mockName("createSnapshot").mockImplementation((flavour: string, _args?: unknown[]) => flavour === "shape"
            ? shapeSnapshot
            : flavour === "text-box"
                ? textBoxSnapshot
                : flavour === "word-art"
                    ? wordArtSnapshot
                    : tableSnapshot);
        const chain = {
            insertBeforeSnapshots: vi.fn().mockName("insertBeforeSnapshots").mockReturnValue(null),
            insertAfterSnapshots: vi.fn().mockName("insertAfterSnapshots").mockReturnValue(null),
            insertSnapshots: vi.fn().mockName("insertSnapshots").mockReturnValue(null),
            run: vi.fn().mockName("run").mockResolvedValue(undefined),
        };
        chain.insertBeforeSnapshots.mockReturnValue(chain);
        chain.insertAfterSnapshots.mockReturnValue(chain);
        chain.insertSnapshots.mockReturnValue(chain);
        const insertAbsoluteSnapshot = vi.fn().mockName("insertAbsoluteSnapshot").mockImplementation((snapshot: {
            id: string;
        }) => snapshot.id);
        component.doc = {
            schemas: {
                has: vi.fn().mockName("has").mockReturnValue(true),
                get: vi.fn().mockName("get").mockImplementation((flavour: string) => ({
                    flavour,
                    metadata: {
                        label: flavour === "shape"
                            ? "形状"
                            : flavour === "text-box"
                                ? "文本框"
                                : "表格",
                    },
                })),
                isValidChildren: vi.fn().mockName("isValidChildren").mockImplementation((flavour: string, parent: string | {
                    flavour: string;
                }) => parent === "root" ||
                    (typeof parent === "object" && parent.flavour === "column" &&
                        ["paragraph", "text-box"].includes(flavour))),
                createSnapshot,
            },
            getBlockById: (id: string) => id === wordArtSnapshot.id
                ? wordArtBlock
                : id === textBoxSnapshot.id
                    ? textBoxBlock
                    : blocks[id],
            navigateToBlock: vi.fn().mockName("navigateToBlock").mockResolvedValue(true),
            canInsertChild: vi.fn().mockName("canInsertChild").mockReturnValue(true),
            isEditable: (block: {
                nodeType: BlockNodeType;
            }) => block.nodeType === BlockNodeType.editable,
            queryBlocksBetween: vi.fn().mockName("queryBlocksBetween").mockImplementation((from: {
                id: string;
            }, to: {
                id: string;
            }, contain = false) => {
                const fromIndex = root.childrenIds.indexOf(from.id);
                const toIndex = root.childrenIds.indexOf(to.id);
                return root.childrenIds.slice(Math.min(fromIndex, toIndex) + (contain ? 0 : 1), Math.max(fromIndex, toIndex) + (contain ? 1 : 0));
            }),
            chain: vi.fn().mockName("chain").mockReturnValue(chain),
            placement: { insertAbsoluteSnapshot },
            messageService: { warn: vi.fn().mockName("warn") },
            selection: {
                get value() {
                    return currentSelection;
                },
                replay: vi.fn().mockName("replay"),
                setCursorAtBlock: vi.fn().mockName("setCursorAtBlock"),
                selectOrSetCursorAtBlock: vi.fn().mockName("selectOrSetCursorAtBlock"),
                getSelectionRect: vi.fn().mockName("getSelectionRect").mockReturnValue(new DOMRect(120, 80, 0, 24)),
            },
        } as any;

        const selection = (anchor: any, head = anchor) => new BlockSelection(anchor, head, "root", (id) => blocks[id], (a, b) => blocks[a].hostElement.compareDocumentPosition(blocks[b].hostElement));
        const setSelection = (next: BlockCraft.Selection | null) => {
            currentSelection = next;
        };

        return {
            component,
            blocks,
            rootHost,
            root,
            paragraph,
            table,
            cell,
            columns,
            columnParagraph,
            selection,
            setSelection,
            chain,
            tableSnapshot,
            shapeSnapshot,
            wordArtSnapshot,
            textBoxSnapshot,
            wordArtBlock,
            enterEditing,
            textBoxEnterEditing,
            createSnapshot,
            insertAbsoluteSnapshot,
        };
    };

    it("嵌套位置不能向 root 回退插入顶层块，其他块保持回退", () => {
        const { component, rootHost, root, paragraph, columnParagraph } = makeHarness();
        (component.doc as any).rootId = root.id;
        (component.doc.schemas.get as Mock).mockImplementation((flavour: string) => ({
            metadata: { rootOnly: flavour === "page-divider" },
        }));
        (component.doc.canInsertChild as Mock).mockImplementation((parentId: string) => parentId === root.id);
        const resolve = (block: unknown, flavour = "page-divider") => (component as any).insertCommands.resolveBlockInsertPlacement(flavour, block, "after");
        for (const flavour of ["page-divider"]) {
            expect(resolve(columnParagraph, flavour)).toBeNull();
            expect(resolve(paragraph, flavour)).toEqual({ kind: "after", anchor: paragraph });
        }
        for (const flavour of ["image", "table", "render-unit"]) {
            expect(resolve(columnParagraph, flavour).anchor.parentBlock).toBe(root);
        }
        rootHost.remove();
    });

    it("inserts before the block for a leading gap cursor", async () => {
        const { component, rootHost, table, selection, chain, tableSnapshot } = makeHarness();
        const gapBeforeTable = selection({
            blockId: "table-1",
            type: "gap",
            side: "before",
            block: table,
        } as any);

        const inserted = await (component as any).insertCommands.insertTable(2, 2, gapBeforeTable);

        expect(inserted).toBe(tableSnapshot);
        expect(chain.insertBeforeSnapshots).toHaveBeenCalledTimes(1);
        expect(chain.insertBeforeSnapshots).toHaveBeenCalledWith(table, [
            tableSnapshot,
        ]);
        expect(chain.insertAfterSnapshots).not.toHaveBeenCalled();
        expect(chain.insertSnapshots).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it("inserts at the structural index for a collapsed boundary cursor", async () => {
        const { component, rootHost, root, selection, chain, tableSnapshot } = makeHarness();
        const boundaryCursor = selection({
            blockId: "root",
            type: "boundary",
            index: 1,
            block: root,
        } as any);

        const inserted = await (component as any).insertCommands.insertTable(2, 2, boundaryCursor);

        expect(inserted).toBe(tableSnapshot);
        expect(chain.insertSnapshots).toHaveBeenCalledTimes(1);
        expect(chain.insertSnapshots).toHaveBeenCalledWith("root", 1, [
            tableSnapshot,
        ]);
        expect(chain.insertBeforeSnapshots).not.toHaveBeenCalled();
        expect(chain.insertAfterSnapshots).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it("arms shape drawing without an editor selection and commits only after release", async () => {
        const { component, rootHost, shapeSnapshot, createSnapshot, insertAbsoluteSnapshot, } = makeHarness();
        vi.spyOn(component as any, "syncToolbarState").mockReturnValue(undefined);
        let drawRequest: any;
        vi.spyOn(((component as any).insertCommands) as any, "armObjectDrawing").mockImplementation(((request: any) => {
            drawRequest = request;
            return true;
        }) as any);
        const trigger = {
            close: vi.fn().mockName("CsDropdownDirective.close")
        };

        await (component as any).insertShape("diamond", trigger);

        expect(trigger.close).toHaveBeenCalled();
        expect(drawRequest.defaultWidth).toBe(180);
        expect(drawRequest.defaultHeight).toBe(100);
        expect(createSnapshot).not.toHaveBeenCalled();
        expect(insertAbsoluteSnapshot).not.toHaveBeenCalled();

        const anchorRect = new DOMRect(120, 80, 480, 280);
        await drawRequest.commit({ anchorRect, width: 240, height: 140, gesture: "drag" });

        expect(createSnapshot).toHaveBeenCalledTimes(1);

        expect(createSnapshot).toHaveBeenCalledWith("shape", ["diamond"]);
        expect(insertAbsoluteSnapshot).toHaveBeenCalledTimes(1);
        expect(insertAbsoluteSnapshot).toHaveBeenCalledWith({
            ...shapeSnapshot,
            props: {
                ...shapeSnapshot.props,
                width: 240,
                height: 140,
            },
        }, expect.objectContaining({
            anchorRect,
            layer: "over",
        }));
        expect((component.doc as any).chain).not.toHaveBeenCalled();
        expect(component.doc.selection.selectOrSetCursorAtBlock).toHaveBeenCalledTimes(1);
        expect(component.doc.selection.selectOrSetCursorAtBlock).toHaveBeenCalledWith("new-shape", true);
        rootHost.remove();
    });

    for (const gesture of ["click", "drag"] as const) {
        it(`creates a text box by ${gesture} and keeps the whole-object selection after commit`, async () => {
            const { component, rootHost, textBoxSnapshot, textBoxEnterEditing, createSnapshot, insertAbsoluteSnapshot, } = makeHarness();
            vi.spyOn(component as any, "syncToolbarState").mockReturnValue(undefined);
            let drawRequest: any;
            vi.spyOn(((component as any).insertCommands) as any, "armObjectDrawing").mockImplementation(((request: any) => {
                drawRequest = request;
                return true;
            }) as any);

            const trigger = {
                close: vi.fn().mockName("CsDropdownDirective.close")
            };
            (component as any).insertTextBox("office-simple", trigger);

            expect(trigger.close).toHaveBeenCalledTimes(1);
            expect(drawRequest.defaultWidth).toBe(390);
            expect(drawRequest.defaultHeight).toBe(178);
            expect(createSnapshot).not.toHaveBeenCalled();
            expect(textBoxEnterEditing).not.toHaveBeenCalled();

            const anchorRect = new DOMRect(140, 90, 300, 180);
            await drawRequest.commit({ anchorRect, width: 300, height: 180, gesture });

            expect(createSnapshot).toHaveBeenCalledTimes(1);

            expect(createSnapshot).toHaveBeenCalledWith("text-box", [
                "",
                {
                    ...getTextBoxPreset("office-simple").props,
                    width: 300,
                    height: 180,
                    textAutoFit: gesture === "click" ? "resize-shape" : "none",
                },
            ]);
            expect(insertAbsoluteSnapshot).toHaveBeenCalledTimes(1);
            expect(insertAbsoluteSnapshot).toHaveBeenCalledWith(textBoxSnapshot, expect.objectContaining({ anchorRect, layer: "over" }));
            expect(component.doc.selection.selectOrSetCursorAtBlock).toHaveBeenCalledTimes(1);
            expect(component.doc.selection.selectOrSetCursorAtBlock).toHaveBeenCalledWith("new-text-box", true);
            expect((component.doc as any).navigateToBlock).toHaveBeenCalledTimes(1);
            expect((component.doc as any).navigateToBlock).toHaveBeenCalledWith("new-text-box");
            // Text editing shows no frame chrome; the insertion tail must stay at the
            // whole-object selection so handles and the settings rail remain visible.
            expect(textBoxEnterEditing).not.toHaveBeenCalled();
            rootHost.remove();
        });
    }

    it("keeps catalog picks horizontal at the preset's own proportion", async () => {
        const { component, rootHost, createSnapshot } = makeHarness();
        vi.spyOn(component as any, "syncToolbarState").mockReturnValue(undefined);
        let drawRequest: any;
        vi.spyOn(((component as any).insertCommands) as any, "armObjectDrawing").mockImplementation(((request: any) => {
            drawRequest = request;
            return true;
        }) as any);
        const trigger = {
            close: vi.fn().mockName("CsDropdownDirective.close")
        };

        (component as any).insertTextBox("office-simple", trigger);

        // Fixed-toolbar catalog insertion keeps the chosen style's own horizontal
        // proportion; text direction can be changed after insertion.
        const preset = getTextBoxPreset("office-simple");
        expect(drawRequest.defaultWidth).toBe(preset.defaultWidth);
        expect(drawRequest.defaultHeight).toBe(preset.defaultHeight);

        await drawRequest.commit({
            anchorRect: new DOMRect(0, 0, 280, 140),
            width: 280,
            height: 140,
            gesture: "drag",
        });

        expect(createSnapshot).toHaveBeenCalledTimes(1);

        expect(createSnapshot).toHaveBeenCalledWith("text-box", [
            "",
            { ...preset.props, width: 280, height: 140, textAutoFit: "none" },
        ]);
        rootHost.remove();
    });

    for (const gesture of ["click", "drag"] as const) {
        it(`creates WordArt by ${gesture} without an editor selection and edits after commit`, async () => {
            const { component, rootHost, wordArtSnapshot, createSnapshot, insertAbsoluteSnapshot, enterEditing, } = makeHarness();
            vi.spyOn(component as any, "syncToolbarState").mockReturnValue(undefined);
            let drawRequest: any;
            vi.spyOn(((component as any).insertCommands) as any, "armObjectDrawing").mockImplementation(((request: any) => {
                drawRequest = request;
                return true;
            }) as any);
            const trigger = {
                close: vi.fn().mockName("CsDropdownDirective.close")
            };
            const preset = getWordArtPreset("ocean");

            await (component as any).insertWordArt("ocean", trigger);

            expect(trigger.close).toHaveBeenCalled();
            expect(drawRequest.defaultWidth).toBe(320);
            expect(drawRequest.defaultHeight).toBe(96);
            expect(createSnapshot).not.toHaveBeenCalled();
            expect(insertAbsoluteSnapshot).not.toHaveBeenCalled();
            expect(enterEditing).not.toHaveBeenCalled();

            const anchorRect = new DOMRect(160, 96, 420, 140);
            await drawRequest.commit({ anchorRect, width: 420, height: 140, gesture });

            expect(createSnapshot).toHaveBeenCalledTimes(1);

            expect(createSnapshot).toHaveBeenCalledWith("word-art", [
                "艺术字",
                {
                    ...preset.props,
                    width: 420,
                    height: 140,
                    textAutoFit: gesture === "click" ? "resize-shape" : "none",
                },
            ]);
            const insertedProps = vi.mocked(createSnapshot).mock.lastCall![1][1];
            expect(insertedProps.textFill).toEqual(preset.props.textFill);
            expect(insertAbsoluteSnapshot).toHaveBeenCalledTimes(1);
            expect(insertAbsoluteSnapshot).toHaveBeenCalledWith(wordArtSnapshot, expect.objectContaining({
                anchorRect,
                layer: "over",
            }));
            expect(component.doc.selection.selectOrSetCursorAtBlock).toHaveBeenCalledTimes(1);
            expect(component.doc.selection.selectOrSetCursorAtBlock).toHaveBeenCalledWith("new-word-art", true);
            expect((component.doc as any).navigateToBlock).toHaveBeenCalledTimes(1);
            expect((component.doc as any).navigateToBlock).toHaveBeenCalledWith("new-word-art");
            expect(enterEditing).toHaveBeenCalledTimes(1);
            expect(enterEditing).toHaveBeenCalledWith(true);
            rootHost.remove();
        });
    }

    it("delegates the complete catalog to the shared categorized picker", () => {
        expect(SHAPE_DEFINITIONS.length).toBe(111);
        expect(SHAPE_CATEGORIES.flatMap((category) => category.definitions)).toEqual(SHAPE_DEFINITIONS);
        expect(SHAPE_DEFINITIONS.map((item) => item.type)).toContain("notched-right-arrow");
        expect(SHAPE_DEFINITIONS.every((item) => typeof item.path === "string" && !("icon" in item))).toBe(true);
    });

    it("disables generic block insertion for model table-cell selections", () => {
        const { component, rootHost, cell, selection } = makeHarness();
        const tableCellSelection = selection({
            blockId: "cell-1",
            type: "table-cell",
            tableId: "table-1",
            block: cell,
        } as any);

        expect((component as any).canInsertBlock("image", tableCellSelection)).toBe(false);
        rootHost.remove();
    });

    it("disables the column picker for model table-cell selections", () => {
        const { component, rootHost, cell, selection } = makeHarness();
        const tableCellSelection = selection({
            blockId: "cell-1",
            type: "table-cell",
            tableId: "table-1",
            block: cell,
        } as any);

        expect((component as any).columnsCommands.canUseColumnPicker(tableCellSelection)).toBe(false);
        rootHost.remove();
    });

    it("does not run the columns command for a stale table-cell selection", async () => {
        const { component, rootHost, cell, selection, setSelection } = makeHarness();
        const tableCellSelection = selection({
            blockId: "cell-1",
            type: "table-cell",
            tableId: "table-1",
            block: cell,
        } as any);
        setSelection(tableCellSelection);
        component.selectionJSON = tableCellSelection.toJSON();
        const insertColumns = vi.spyOn(((component as any).columnsCommands) as any, "insertColumns").mockResolvedValue({});
        const trigger = {
            close: vi.fn().mockName("CsDropdownDirective.close")
        };

        await (component as any).insertColumnsBlock({ count: 2 }, trigger);

        expect(trigger.close).toHaveBeenCalled();
        expect(insertColumns).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it("disables the column picker for a collapsed boundary cursor", () => {
        const { component, rootHost, root, selection } = makeHarness();
        const boundaryCursor = selection({
            blockId: "root",
            type: "boundary",
            index: 1,
            block: root,
        } as any);

        expect((component as any).columnsCommands.canUseColumnPicker(boundaryCursor)).toBe(false);
        rootHost.remove();
    });

    it("enables the column picker for a boundary range covering an editable block", () => {
        const { component, rootHost, root, selection } = makeHarness();
        const boundaryRange = selection({ blockId: "root", type: "boundary", index: 0, block: root } as any, { blockId: "root", type: "boundary", index: 1, block: root } as any);

        expect((component as any).columnsCommands.canUseColumnPicker(boundaryRange)).toBe(true);
        rootHost.remove();
    });

    it("enables the column picker from a text cursor inside an existing columns block", () => {
        const { component, rootHost, columnParagraph, selection } = makeHarness();
        const textCursor = selection({
            blockId: "p-col",
            type: "text",
            offset: 0,
            block: columnParagraph,
        } as any);

        expect((component as any).columnsCommands.canUseColumnPicker(textCursor)).toBe(true);
        rootHost.remove();
    });

    const makeTextBoxRange = (boundary = false) => {
        const harness = makeHarness();
        const { root, rootHost, blocks, selection } = harness;
        const boxes = [0, 1].map((index) => {
            const hostElement = document.createElement("div");
            rootHost.appendChild(hostElement);
            const block = {
                id: `text-box-${index}`,
                flavour: "text-box",
                nodeType: BlockNodeType.block,
                parentId: root.id,
                parentBlock: root,
                hostElement,
                getIndexOfParent: () => root.childrenIds.indexOf(block.id),
            };
            blocks[block.id] = block;
            return block;
        });
        root.childrenIds = boxes.map((block) => block.id);
        root.childrenLength = 2;
        const range = boundary
            ? selection({ blockId: root.id, type: "boundary", index: 0, block: root } as any, { blockId: root.id, type: "boundary", index: 2, block: root } as any)
            : selection({ blockId: boxes[0].id, type: "selected", block: boxes[0] } as any, { blockId: boxes[1].id, type: "selected", block: boxes[1] } as any);
        return { ...harness, boxes, range };
    };

    for (const boundary of [false, true]) {
        it(`enables columns for two flow text boxes selected by ${boundary ? "boundaries" : "frames"} without enabling text transforms`, () => {
            const { component, rootHost, range } = makeTextBoxRange(boundary);
            try {
                (component as any).syncToolbarState(range);
                expect((component as any).canUseColumns).toBe(true);
                expect((component as any).canTransformBlocks).toBe(false);
            }
            finally {
                rootHost.remove();
            }
        });
    }

    for (const missingView of ["throw", "undefined"] as const) {
        it(`disables columns when an intermediate model block has a ${missingView} view, then resolves the complete remounted range`, () => {
            const { component, rootHost, root, blocks, boxes, range, createSnapshot } = makeTextBoxRange();
            const middle = {
                ...boxes[0],
                id: "pending-middle",
                hostElement: document.createElement("div"),
            };
            blocks[middle.id] = middle;
            root.childrenIds = [boxes[0].id, middle.id, boxes[1].id];
            root.childrenLength = 3;
            // Model coverage is complete after undo; only the intermediate view is
            // pending. Endpoint liveness must remain independent of that view.
            (component.doc as any).model = {
                exists: (id: string) => !!blocks[id],
                getParentId: (id: string) => blocks[id]?.parentId ?? null,
                getChildrenIds: (id: string) => blocks[id]?.childrenIds ?? [],
                getPath: (id: string) => id === root.id ? [root.id] : [root.id, id],
                indexInParent: (id: string) => root.childrenIds.indexOf(id),
            };
            let mounted = false;
            (component.doc as any).getBlockById = (id: string) => {
                if (id === middle.id && !mounted) {
                    if (missingView === "throw")
                        throw new Error(`Block not found: ${id}`);
                    return undefined;
                }
                return blocks[id];
            };
            try {
                expect((component as any).isLiveSelection(range)).toBe(true);
                expect((component as any).columnsCommands.canUseColumnPicker(range)).toBe(false);
                expect((component as any).columnsCommands.resolveColumnConversionTargets(range)).toBeNull();
                expect((component as any).columnsCommands.convertSelectedBlocksToColumns(2, range)).toBeNull();
                expect(createSnapshot).not.toHaveBeenCalled();

                mounted = true;
                expect((component as any).columnsCommands.canUseColumnPicker(range)).toBe(true);
                const targets = (component as any).columnsCommands.resolveColumnConversionTargets(range);
                expect(targets?.blocks).toEqual([boxes[0], middle, boxes[1]]);
                expect(targets?.parent).toBe(root);

                middle.parentId = "different-parent";
                expect((component as any).columnsCommands.canUseColumnPicker(range)).toBe(false);
                middle.parentId = root.id;
                vi.spyOn(component as any, "getSelectedBlockIds").mockReturnValue([boxes[0].id, boxes[1].id]);
                expect((component as any).columnsCommands.resolveColumnConversionTargets(range)).toBeNull();
            }
            finally {
                rootHost.remove();
            }
        });
    }

    it("keeps readonly text boxes and schema-rejected column contents disabled", () => {
        const { component, rootHost, range } = makeTextBoxRange();
        try {
            const readonly = vi.fn().mockName("isSelectionReadonly").mockReturnValue(true);
            (component.doc as any).readonlyManager = { isSelectionReadonly: readonly };
            expect((component as any).columnsCommands.canUseColumnPicker(range)).toBe(false);
            readonly.mockReturnValue(false);
            (component.doc.schemas.isValidChildren as Mock).mockReturnValue(false);
            expect((component as any).columnsCommands.canUseColumnPicker(range)).toBe(false);
            expect((component as any).columnsCommands.convertSelectedBlocksToColumns(2, range)).toBeNull();
        }
        finally {
            rootHost.remove();
        }
    });

    it("requires a common parent that accepts columns for text-box conversion", () => {
        const { component, rootHost, range, boxes } = makeTextBoxRange();
        try {
            (component.doc.canInsertChild as Mock).mockReturnValue(false);
            expect((component as any).columnsCommands.canUseColumnPicker(range)).toBe(false);
            (component.doc.canInsertChild as Mock).mockReturnValue(true);
            boxes[1].parentId = "other-parent";
            expect((component as any).columnsCommands.canUseColumnPicker(range)).toBe(false);
            expect((component as any).columnsCommands.convertSelectedBlocksToColumns(2, range)).toBeNull();
        }
        finally {
            rootHost.remove();
        }
    });

    it("deletes the shifted empty columns container after adding a landing paragraph", () => {
        const { component, root, rootHost, columns, columnParagraph } = makeHarness();
        root.childrenIds = [columns.id];
        root.childrenLength = 1;
        columns.getIndexOfParent = () => 0;
        columnParagraph.textLength = 0;
        const deleteBlocks = vi.fn().mockName("deleteBlocks");
        (component.doc as any).crud = {
            transact: (run: () => void) => run(),
            insertBlocks: vi.fn().mockName("insertBlocks"),
            deleteBlocks,
        };
        try {
            (component as any).columnsCommands.dissolveColumns(columns);
            expect(deleteBlocks).toHaveBeenCalledTimes(1);
            expect(deleteBlocks).toHaveBeenCalledWith(root.id, 1, 1);
            expect(component.doc.crud.insertBlocks).toHaveBeenCalled();
        }
        finally {
            rootHost.remove();
        }
    });
});

describe("FixedTextToolbarComponent link pad", () => {
    it("does not replay a saved selection after destroy", () => {
        const replay = vi.fn().mockName("replay");
        const doc = {
            selection: {
                value: null,
                replay,
            },
        };
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck")
        };
        const component = createFixedToolbar(cdr as any);
        component.doc = doc as any;
        component.ngOnDestroy();

        const result = (component as any).replaySelection({
            anchor: { blockId: "p1", type: "text", offset: 0 },
            head: { blockId: "p1", type: "text", offset: 1 },
            commonParent: "root",
        });

        expect(result).toBe(false);
        expect(replay).not.toHaveBeenCalled();
    });

    it("reports replay failure when the restored selection is cleared as stale", () => {
        const replay = vi.fn().mockName("replay");
        const doc = {
            selection: {
                value: null,
                replay,
            },
        };
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck")
        };
        const component = createFixedToolbar(cdr as any);
        component.doc = doc as any;

        const result = (component as any).replaySelection({
            anchor: { blockId: "deleted", type: "text", offset: 0 },
            head: { blockId: "deleted", type: "text", offset: 1 },
            commonParent: "root",
        });

        expect(result).toBe(false);
        expect(replay).toHaveBeenCalled();
    });

    it("reports replay failure when the restored selection points at missing blocks", () => {
        const hostElement = document.createElement("p");
        document.body.appendChild(hostElement);
        const block = {
            id: "deleted",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            hostElement,
        };
        const selection = new BlockSelection({ blockId: "deleted", type: "text", offset: 0, block } as any, { blockId: "deleted", type: "text", offset: 1, block } as any, "root", () => block as any, () => 0);
        const replay = vi.fn().mockName("replay");
        const doc = {
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation(() => {
                throw new Error("missing");
            }),
            selection: {
                value: selection,
                replay,
            },
        };
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck")
        };
        const component = createFixedToolbar(cdr as any);
        component.doc = doc as any;

        const result = (component as any).replaySelection(selection.toJSON());

        expect(result).toBe(false);
        expect(replay).toHaveBeenCalled();
        hostElement.remove();
    });

    it("does not open reference input when the saved selection cannot be formatted", () => {
        const hostElement = document.createElement("p");
        document.body.appendChild(hostElement);

        const block = {
            id: "p1",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            hostElement,
            props: {},
            plainTextOnly: false,
            textLength: 5,
        };
        const blocks: Record<string, any> = { p1: block };
        const selection = new BlockSelection({ blockId: "p1", type: "text", offset: 0, block } as any, { blockId: "p1", type: "text", offset: 2, block } as any, "root", (id) => blocks[id], () => 0);
        const selectionJSON = selection.toJSON();
        const getSelectionRect = vi.fn().mockName("getSelectionRect").mockReturnValue(null);
        const createFakeRange = vi.fn().mockName("createFakeRange");
        const replay = vi.fn().mockName("replay");
        const doc = {
            selection: {
                get value() {
                    return selection;
                },
                replay,
                getSelectionRect,
                createFakeRange,
            },
        };
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck")
        };
        const component = createFixedToolbar(cdr as any);
        component.doc = doc as any;
        component.selectionJSON = selectionJSON;
        component.hasTextSelection = true;

        vi.spyOn(component as any, "canFormatTextSelection").mockReturnValue(false);
        (component as any).openLinkPad();

        expect(replay).toHaveBeenCalledTimes(1);

        expect(replay).toHaveBeenCalledWith(selectionJSON);
        expect(getSelectionRect).not.toHaveBeenCalled();
        expect(createFakeRange).not.toHaveBeenCalled();
        hostElement.remove();
    });
});

describe("FixedTextToolbarComponent model-owned commands", () => {
    it("syncs toolbar state after a command without resampling the native selection", () => {
        const selection = { anchor: { blockId: "p1" } } as any;
        const recalculate = vi.fn().mockName("recalculate");
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck")
        };
        const component = createFixedToolbar(cdr as any);
        component.doc = {
            selection: {
                value: selection,
                recalculate,
            },
        } as any;
        vi.spyOn(component as any, "restoreSelection").mockReturnValue(undefined);
        vi.spyOn(component as any, "canFormatTextSelection").mockReturnValue(true);
        const syncToolbarState = vi.spyOn(component as any, "syncToolbarState").mockReturnValue(undefined);
        const run = vi.fn().mockName("run");

        (component as any).runWithSelection(run);

        expect(run).toHaveBeenCalled();
        expect(recalculate).not.toHaveBeenCalled();
        expect(syncToolbarState).toHaveBeenCalledTimes(1);
        expect(syncToolbarState).toHaveBeenCalledWith(selection);
        expect(cdr.markForCheck).toHaveBeenCalled();
    });

    it("syncs a columns command without resampling the native selection", async () => {
        const selection = { anchor: { blockId: "p1" } } as any;
        const recalculate = vi.fn().mockName("recalculate");
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck")
        };
        const component = createFixedToolbar(cdr as any);
        component.selectionJSON = {} as any;
        component.doc = {
            selection: {
                value: selection,
                recalculate,
            },
        } as any;
        vi.spyOn(component as any, "restoreSelection").mockReturnValue(undefined);
        vi.spyOn(component as any, "isLiveSelection").mockReturnValue(true);
        vi.spyOn(((component as any).columnsCommands) as any, "canUseColumnPicker").mockReturnValue(true);
        vi.spyOn(((component as any).columnsCommands) as any, "insertColumns").mockResolvedValue({ id: "columns-1" });
        const syncToolbarState = vi.spyOn(component as any, "syncToolbarState").mockReturnValue(undefined);
        const trigger = {
            close: vi.fn().mockName("CsDropdownDirective.close")
        };

        await (component as any).insertColumnsBlock({ count: 2 }, trigger);

        expect(trigger.close).toHaveBeenCalled();
        expect(recalculate).not.toHaveBeenCalled();
        expect(syncToolbarState).toHaveBeenCalledTimes(1);
        expect(syncToolbarState).toHaveBeenCalledWith(selection);
        expect(cdr.markForCheck).toHaveBeenCalled();
    });

    it("re-resolves selection ancestry after shrinking columns", () => {
        const setSelection = vi.fn().mockName("setSelection");
        const setCursorAtBlock = vi.fn().mockName("setCursorAtBlock");
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck")
        };
        const component = createFixedToolbar(cdr as any);
        const selection = {
            anchor: { blockId: "p1", type: "text", offset: 1 },
            head: { blockId: "p2", type: "text", offset: 2 },
        } as any;
        component.doc = {
            selection: { setSelection, setCursorAtBlock },
        } as any;

        (component as any).columnsCommands.restoreSelectionAfterColumnShrink(selection, "column-keep");

        expect(setSelection).toHaveBeenCalledTimes(1);

        expect(setSelection).toHaveBeenCalledWith(selection.anchor, selection.head);
        expect(setCursorAtBlock).not.toHaveBeenCalled();
    });

    it("falls back to the last retained column when a shrunk endpoint was deleted", () => {
        const setSelection = vi.fn().mockName("setSelection").mockImplementation(() => {
            throw new Error("missing endpoint");
        });
        const setCursorAtBlock = vi.fn().mockName("setCursorAtBlock");
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck")
        };
        const component = createFixedToolbar(cdr as any);
        const selection = {
            anchor: { blockId: "deleted", type: "text", offset: 0 },
            head: { blockId: "deleted", type: "text", offset: 0 },
        } as any;
        component.doc = {
            selection: { setSelection, setCursorAtBlock },
        } as any;

        (component as any).columnsCommands.restoreSelectionAfterColumnShrink(selection, "column-keep");

        expect(setCursorAtBlock).toHaveBeenCalledTimes(1);

        expect(setCursorAtBlock).toHaveBeenCalledWith("column-keep", true);
    });
});

describe("FixedTextToolbarComponent typography ownership", () => {
    const createComponent = () => {
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck")
        };
        return createFixedToolbar(cdr as any);
    };

    for (const [handler, target] of [
        ["onFontFamilyItemClicked", "font-family"],
        ["onFontSizeItemClicked", "font-size"],
        ["onLetterSpacingItemClicked", "letter-spacing"],
    ] as const) {
        it(`returns focus to the toolbar button before opening ${target} settings`, () => {
            const component = createComponent();
            const close = vi.fn().mockName("close");
            const openFontSettings = vi.spyOn(component as any, "openFontSettings").mockReturnValue(undefined);

            (component as any)[handler]({ name: "more-font-settings", value: target }, { close });

            expect(close).toHaveBeenCalledTimes(1);

            expect(close).toHaveBeenCalledWith(true);
            expect(Math.min(...vi.mocked(close).mock.invocationCallOrder)).toBeLessThan(Math.min(...vi.mocked(openFontSettings).mock.invocationCallOrder));
            expect(openFontSettings).toHaveBeenCalledTimes(1);
            expect(openFontSettings).toHaveBeenCalledWith(target);
        });
    }

    it("returns focus to the outer button before opening font settings from a submenu", () => {
        const component = createComponent();
        const closeSubmenu = vi.fn().mockName("closeSubmenu");
        const closeParent = vi.fn().mockName("closeParent");
        const openFontSettings = vi.spyOn(component as any, "openFontSettings").mockReturnValue(undefined);

        (component as any).onFontSizeItemClicked({ name: "more-font-settings", value: "font-scale" }, { close: closeSubmenu }, { close: closeParent });

        expect(closeSubmenu).toHaveBeenCalledTimes(1);

        expect(closeSubmenu).toHaveBeenCalledWith(false);
        expect(closeParent).toHaveBeenCalledTimes(1);
        expect(closeParent).toHaveBeenCalledWith(true);
        expect(Math.min(...vi.mocked(closeParent).mock.invocationCallOrder)).toBeLessThan(Math.min(...vi.mocked(openFontSettings).mock.invocationCallOrder));
        expect(openFontSettings).toHaveBeenCalledTimes(1);
        expect(openFontSettings).toHaveBeenCalledWith("font-scale");
    });

    it("writes compact inline typography through the selection helper", () => {
        const component = createComponent();
        const formatText = vi.fn().mockName("formatText");
        component.utils = { formatText } as any;
        vi.spyOn(component as any, "runWithSelection").mockImplementation(((run: () => void) => run()) as any);

        const close = vi.fn().mockName("close");
        (component as any).onFontFamilyItemClicked({ value: "kai" }, { close });

        expect(close).toHaveBeenCalled();
        expect(formatText).toHaveBeenCalledTimes(1);
        expect(formatText).toHaveBeenCalledWith({
            "t:ff": "kai",
            "s:fontFamily": null,
        });
    });

    it("sets actual pixels through the selection helper", () => {
        const component = createComponent();
        const formatFontSizePixels = vi.fn().mockName("formatFontSizePixels");
        component.utils = { formatFontSizePixels } as any;
        vi.spyOn(component as any, "runWithSelection").mockImplementation(((run: () => void) => run()) as any);

        const close = vi.fn().mockName("close");
        (component as any).onFontSizeItemClicked({ value: 24 }, { close });

        expect(close).toHaveBeenCalled();
        expect(formatFontSizePixels).toHaveBeenCalledTimes(1);
        expect(formatFontSizePixels).toHaveBeenCalledWith(24);
    });

    it("shows letter spacing as the persisted em value", () => {
        const component = createComponent();
        (component as any).activeTypography = { ff: null, fs: null, ls: 0.075 };

        expect((component as any).activeLetterSpacingLabel).toBe("0.075em");
        expect((component as any).letterSpacingOptionLabel(-0.05)).toBe("-0.05em");
    });

    it("keeps the paragraph-style leading icon in sync", () => {
        const component = createComponent();

        (component as any).activeProps = {};
        expect((component as any).activeStyleItem.icon).toBe("bc_wenben");

        (component as any).activeProps = { heading: 2 };
        expect((component as any).activeStyleItem.icon).toBe("bc_biaoti_2");
    });

    it("uses one alignment menu and reflects the current alignment", () => {
        const component = createComponent();
        const updateBlockProps = vi.fn().mockName("updateBlockProps");
        component.utils = { updateBlockProps } as any;
        (component as any).activeProps = { textAlign: "center" };
        vi.spyOn(component as any, "runWithSelection").mockImplementation(((run: () => void) => run()) as any);

        expect((component as any).activeAlignAction.value).toBe("center");

        const close = vi.fn().mockName("close");
        (component as any).onAlignItemClicked({ value: "right" }, { close });

        expect(close).toHaveBeenCalled();
        expect(updateBlockProps).toHaveBeenCalledTimes(1);
        expect(updateBlockProps).toHaveBeenCalledWith({ textAlign: "right" });
    });

    it("returns focus to the alignment button before opening paragraph settings", () => {
        const component = createComponent();
        const close = vi.fn().mockName("close");
        const openParagraphSettings = vi.spyOn(component as any, "openParagraphSettings").mockReturnValue(undefined);

        (component as any).onAlignItemClicked({ name: "more-paragraph-settings", value: "paragraph-spacing" }, { close });

        expect(close).toHaveBeenCalledTimes(1);

        expect(close).toHaveBeenCalledWith(true);
        expect(Math.min(...vi.mocked(close).mock.invocationCallOrder)).toBeLessThan(Math.min(...vi.mocked(openParagraphSettings).mock.invocationCallOrder));
        expect(openParagraphSettings).toHaveBeenCalledTimes(1);
        expect(openParagraphSettings).toHaveBeenCalledWith("paragraph-spacing");
    });

    it("returns focus to the outer toolbar button from the line-height submenu", () => {
        const component = createComponent();
        const closeSubmenu = vi.fn().mockName("closeSubmenu");
        const closeParent = vi.fn().mockName("closeParent");
        const openParagraphSettings = vi.spyOn(component as any, "openParagraphSettings").mockReturnValue(undefined);

        (component as any).onLineHeightItemClicked({ name: "more-paragraph-settings", value: "paragraph-spacing" }, { close: closeSubmenu }, { close: closeParent });

        expect(closeSubmenu).toHaveBeenCalledTimes(1);

        expect(closeSubmenu).toHaveBeenCalledWith(false);
        expect(closeParent).toHaveBeenCalledTimes(1);
        expect(closeParent).toHaveBeenCalledWith(true);
        expect(Math.min(...vi.mocked(closeParent).mock.invocationCallOrder)).toBeLessThan(Math.min(...vi.mocked(openParagraphSettings).mock.invocationCallOrder));
        expect(openParagraphSettings).toHaveBeenCalledTimes(1);
        expect(openParagraphSettings).toHaveBeenCalledWith("paragraph-spacing");
    });

    it("returns focus to the line-height button when it has no parent menu", () => {
        const component = createComponent();
        const close = vi.fn().mockName("close");
        const openParagraphSettings = vi.spyOn(component as any, "openParagraphSettings").mockReturnValue(undefined);

        (component as any).onLineHeightItemClicked({ name: "more-paragraph-settings", value: "paragraph-line-height" }, { close });

        expect(close).toHaveBeenCalledTimes(1);

        expect(close).toHaveBeenCalledWith(true);
        expect(Math.min(...vi.mocked(close).mock.invocationCallOrder)).toBeLessThan(Math.min(...vi.mocked(openParagraphSettings).mock.invocationCallOrder));
        expect(openParagraphSettings).toHaveBeenCalledTimes(1);
        expect(openParagraphSettings).toHaveBeenCalledWith("paragraph-line-height");
    });

    it("writes line height as a paragraph property", () => {
        const component = createComponent();
        const updateBlockProps = vi.fn().mockName("updateBlockProps");
        component.utils = { updateBlockProps } as any;
        vi.spyOn(component as any, "runWithSelection").mockImplementation(((run: () => void) => run()) as any);

        const close = vi.fn().mockName("close");
        (component as any).onLineHeightItemClicked({ value: 1.5 }, { close });

        expect(close).toHaveBeenCalled();
        expect(updateBlockProps).toHaveBeenCalledTimes(1);
        expect(updateBlockProps).toHaveBeenCalledWith({ lh: 1.5 });
    });

    it("formats fixed line-height label, clears lhf on default, and opens fixed dialog shortcut", () => {
        const component = createComponent();
        (component as any).activeParagraphTypography = { pfs: null, lh: null, lhf: 28, psb: null, psa: null };
        expect((component as any).activeLineHeightLabel).toBe("28pt");

        (component as any).activeParagraphTypography = { pfs: null, lh: undefined, lhf: undefined, psb: null, psa: null };
        expect((component as any).activeLineHeightLabel).toBe("混合");

        const updateBlockProps = vi.fn().mockName("updateBlockProps");
        component.utils = { updateBlockProps } as any;
        vi.spyOn(component as any, "runWithSelection").mockImplementation(((run: () => void) => run()) as any);
        const close = vi.fn().mockName("close");
        (component as any).onLineHeightItemClicked({ name: "line-height", value: null }, { close });
        expect(updateBlockProps).toHaveBeenCalledWith({ lh: null, lhf: null });

        const openParagraphSettings = vi.spyOn(component as any, "openParagraphSettings").mockReturnValue(undefined);
        (component as any).onLineHeightItemClicked({ name: "fixed-line-height", value: "line-height-amount" }, { close });
        expect(openParagraphSettings).toHaveBeenCalledWith("line-height-amount", { initialLineHeightMode: "fixed" });

        const formatText = vi.fn();
        component.utils = { formatText, updateBlockProps } as any;
        updateBlockProps.mockClear();
        (component as any).clearFormat();
        expect(updateBlockProps).toHaveBeenCalledWith(expect.objectContaining({ lh: null, lhf: null }));
    });
});

describe("FixedTextToolbarComponent extension actions", () => {
    const makeTextSelection = (id = "p1", offset = 0) => {
        const hostElement = document.createElement("p");
        document.body.appendChild(hostElement);
        const block = {
            id,
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            hostElement,
            props: {},
            plainTextOnly: false,
            textLength: 5,
        };
        const blocks: Record<string, any> = { [id]: block };
        const selection = new BlockSelection({ blockId: id, type: "text", offset, block } as any, { blockId: id, type: "text", offset, block } as any, "root", (blockId) => blocks[blockId], () => 0);
        return { block, hostElement, selection };
    };

    it("emits the live replayed selection instead of the saved snapshot", () => {
        const { hostElement, selection } = makeTextSelection("p1", 2);
        let currentSelection: BlockCraft.Selection | null = null;
        const replay = vi.fn().mockName("replay").mockImplementation(() => {
            currentSelection = selection;
        });
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck")
        };
        const component = createFixedToolbar(cdr as any);
        component.doc = {
            selection: {
                get value() {
                    return currentSelection;
                },
                replay,
            },
        } as any;
        component.selectionJSON = {
            anchor: { blockId: "stale", type: "text", offset: 0 },
            head: { blockId: "stale", type: "text", offset: 0 },
            commonParent: "root",
        };
        const emitted: any[] = [];
        component.extensionAction.subscribe((ctx) => emitted.push(ctx));

        (component as any).onExtensionAction({
            key: "custom",
            icon: "bc_test",
            title: "Custom",
        });

        expect(replay).toHaveBeenCalledTimes(1);

        expect(replay).toHaveBeenCalledWith(component.selectionJSON);
        expect(emitted.length).toBe(1);
        expect(emitted[0].selection).toEqual(selection.toJSON());
        hostElement.remove();
    });

    it("emits null selection when replay clears a stale saved selection", () => {
        let currentSelection: BlockCraft.Selection | null = null;
        const replay = vi.fn().mockName("replay");
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck")
        };
        const component = createFixedToolbar(cdr as any);
        component.doc = {
            selection: {
                get value() {
                    return currentSelection;
                },
                replay,
            },
        } as any;
        component.selectionJSON = {
            anchor: { blockId: "deleted", type: "text", offset: 0 },
            head: { blockId: "deleted", type: "text", offset: 0 },
            commonParent: "root",
        };
        const emitted: any[] = [];
        component.extensionAction.subscribe((ctx) => emitted.push(ctx));

        (component as any).onExtensionAction({
            key: "custom",
            icon: "bc_test",
            title: "Custom",
        });

        expect(replay).toHaveBeenCalled();
        expect(emitted.length).toBe(1);
        expect(emitted[0].selection).toBeNull();
        expect(component.selectionJSON).toBeNull();
    });

    it("does not emit disabled or readonly extension actions", () => {
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck")
        };
        const component = createFixedToolbar(cdr as any);
        component.doc = {
            selection: { value: null, replay: vi.fn().mockName("replay") },
        } as any;
        const emit = vi.spyOn(component.extensionAction, "emit").mockReturnValue(undefined);

        (component as any).onExtensionAction({
            key: "disabled",
            icon: "bc_test",
            title: "Disabled",
            disabled: true,
        });
        component.readonly = true;
        (component as any).onExtensionAction({
            key: "readonly",
            icon: "bc_test",
            title: "Readonly",
        });

        expect(emit).not.toHaveBeenCalled();
    });

    it("marks toolbar for check when undoManager is initialized via afterInit and stack changes", () => {
        const listeners = new Map<string, Set<() => void>>();
        const afterInitCallbacks: Array<() => void> = [];
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck")
        };
        const component = createFixedToolbar(cdr as any);
        const crud: any = {};
        component.doc = {
            selection: {
                value: null,
                changeObserve: () => new Subject<any>(),
            },
            event: { add: () => () => { } },
            readonlySwitch$: new Subject<boolean>(),
            afterInit: (cb: () => void) => { afterInitCallbacks.push(cb); },
            crud,
        } as any;

        component.ngOnInit();
        crud.undoManager = {
            on: (event: string, fn: () => void) => {
                if (!listeners.has(event))
                    listeners.set(event, new Set());
                listeners.get(event)!.add(fn);
            },
            off: (event: string, fn: () => void) => {
                listeners.get(event)?.delete(fn);
            },
        };
        afterInitCallbacks.forEach((cb) => cb());
        cdr.markForCheck.mockClear();

        listeners.get("stack-item-added")?.forEach((fn) => fn());
        expect(cdr.markForCheck).toHaveBeenCalledTimes(1);

        component.ngOnDestroy();
        expect(listeners.get("stack-item-added")?.size).toBe(0);
    });

    it("updates undo/redo buttons reactively under OnPush + Zoneless without ngZone.run", async () => {
        await TestBed.configureTestingModule({
            imports: [FixedTextToolbarComponent],
            providers: [provideZonelessChangeDetection()],
        }).compileComponents();

        const listeners = new Map<string, Set<() => void>>();
        let canUndoState = false;
        let canRedoState = false;
        const undoManager = {
            isCanUndo: () => canUndoState,
            isCanRedo: () => canRedoState,
            undo: vi.fn().mockName("undo"),
            redo: vi.fn().mockName("redo"),
            on: (event: string, fn: () => void) => {
                if (!listeners.has(event))
                    listeners.set(event, new Set());
                listeners.get(event)!.add(fn);
            },
            off: (event: string, fn: () => void) => {
                listeners.get(event)?.delete(fn);
            },
        };
        const doc: any = {
            schemas: { has: () => false },
            selection: {
                value: null,
                changeObserve: () => new Subject<any>(),
            },
            event: { add: () => () => { } },
            readonlySwitch$: new Subject<boolean>(),
            crud: { undoManager },
        };

        const fixture = TestBed.createComponent(FixedTextToolbarComponent);
        fixture.componentRef.setInput("doc", doc);
        await fixture.whenStable();

        const host = fixture.nativeElement as HTMLElement;
        const undoBtn = host.querySelector<HTMLButtonElement>('button[aria-label="撤销"]')!;
        const redoBtn = host.querySelector<HTMLButtonElement>('button[aria-label="重做"]')!;
        expect(undoBtn).not.toBeNull();
        expect(redoBtn).not.toBeNull();
        expect(undoBtn.disabled).toBe(true);
        expect(redoBtn.disabled).toBe(true);

        canUndoState = true;
        listeners.get("stack-item-added")?.forEach((fn) => fn());
        await fixture.whenStable();
        expect(undoBtn.disabled).toBe(false);
        expect(redoBtn.disabled).toBe(true);

        canUndoState = false;
        canRedoState = true;
        listeners.get("stack-item-popped")?.forEach((fn) => fn());
        await fixture.whenStable();
        expect(undoBtn.disabled).toBe(true);
        expect(redoBtn.disabled).toBe(false);

        fixture.destroy();
        expect(listeners.get("stack-item-added")?.size).toBe(0);
    });
});

describe("FixedTextToolbarComponent compact/narrow projected tail layout", () => {
    const createDocStub = () => ({
        schemas: { has: () => false },
        selection: {
            value: null,
            changeObserve: () => new Subject<any>(),
        },
        event: { add: () => () => { } },
        readonlySwitch$: new Subject<boolean>(),
        crud: {
            undoManager: {
                isCanUndo: () => false,
                isCanRedo: () => false,
                undo: vi.fn(),
                redo: vi.fn(),
                on: () => { },
                off: () => { },
            },
        },
    });

    async function waitForLayoutFrames(count = 6): Promise<void> {
        for (let i = 0; i < count; i++) {
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
    }

    it("keeps projected tail actions on row 2 without distorting row 1 in full compact/narrow modes", async () => {
        @Component({
            selector: "test-projected-fixed-toolbar-host",
            changeDetection: ChangeDetectionStrategy.OnPush,
            imports: [FixedTextToolbarComponent],
            template: `
                <div class="host-box" [style.width.px]="width()">
                    <bc-fixed-toolbar [doc]="doc" [toolbarMode]="mode()">
                        @if (showProjected()) {
                            <div class="projected-collab"
                                 [style.width.px]="projectedWidth()"
                                 style="display:inline-flex;align-items:center;height:28px;padding-inline-start:6px;margin-inline-start:6px;border-inline-start:1px solid #ddd;box-sizing:border-box;white-space:nowrap;">
                                协作
                            </div>
                        }
                    </bc-fixed-toolbar>
                </div>
            `,
        })
        class ProjectedToolbarHostComponent {
            doc: any = createDocStub();
            readonly mode = signal<"simple" | "full">("full");
            readonly width = signal(420);
            readonly showProjected = signal(true);
            readonly projectedWidth = signal(60);
        }

        await TestBed.configureTestingModule({
            imports: [ProjectedToolbarHostComponent],
            providers: [provideZonelessChangeDetection()],
        }).compileComponents();

        const fixture = TestBed.createComponent(ProjectedToolbarHostComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        await waitForLayoutFrames();

        const toolbar = fixture.nativeElement.querySelector("bc-fixed-toolbar") as HTMLElement;
        const body = toolbar.querySelector(".toolbar-body") as HTMLElement;
        const surface = toolbar.querySelector(".toolbar-surface") as HTMLElement;
        const insertMenu = toolbar.querySelector(".toolbar-insert-menu") as HTMLElement;
        const textSettings = toolbar.querySelector(".toolbar-settings-entry--text") as HTMLElement;
        const paragraphSettings = toolbar.querySelector(".toolbar-settings-entry--paragraph") as HTMLElement;
        const fontCombo = toolbar.querySelector(".toolbar-font-combo") as HTMLElement;

        for (const width of [420, 320]) {
            fixture.componentInstance.width.set(width);
            fixture.detectChanges();
            await fixture.whenStable();
            await waitForLayoutFrames(8);

            const projected = toolbar.querySelector(".projected-collab") as HTMLElement;
            expect(Math.round(toolbar.getBoundingClientRect().width)).toBe(width);
            expect(
                toolbar.classList.contains("toolbar-layout--compact") ||
                toolbar.classList.contains("toolbar-layout--narrow"),
            ).toBe(true);

            // 严格保持双行高度，投影不掉到第 3 行且不横向溢出
            expect(body.getBoundingClientRect().height).toBeLessThanOrEqual(62);
            expect(body.scrollWidth - body.clientWidth).toBeLessThanOrEqual(1);

            // .toolbar-surface 保持水平居中
            const hostRect = toolbar.getBoundingClientRect();
            const surfaceRect = surface.getBoundingClientRect();
            const centerOffset = Math.abs((surfaceRect.left + surfaceRect.right - hostRect.left - hostRect.right) / 2);
            expect(centerOffset).toBeLessThanOrEqual(1);

            // 第 1 行 6 个格式控件同一水平行、互不重叠且 B/I/U/A/Bg 间距均匀
            const row1 = [
                fontCombo,
                toolbar.querySelector('[data-inline-action="bold"]') as HTMLElement,
                toolbar.querySelector('[data-inline-action="italic"]') as HTMLElement,
                toolbar.querySelector('[data-inline-action="underline"]') as HTMLElement,
                toolbar.querySelector(".toolbar-color-control--text") as HTMLElement,
                toolbar.querySelector(".toolbar-color-control--background") as HTMLElement,
            ].map((el) => el.getBoundingClientRect());
            expect(new Set(row1.map((r) => Math.round(r.top))).size).toBe(1);
            for (let i = 1; i < row1.length; i++) {
                expect(row1[i].left).toBeGreaterThanOrEqual(row1[i - 1].right - 0.5);
            }
            const iconGaps = [2, 3, 4, 5].map((i) => Math.round(row1[i].left - row1[i - 1].right));
            expect(new Set(iconGaps).size).toBe(1);

            // 第 2 行：文本设置、段落设置、插入菜单、投影协作同行且依次不重叠
            const row2 = [textSettings, paragraphSettings, insertMenu, projected].map((el) => el.getBoundingClientRect());
            expect(new Set(row2.map((r) => Math.round(r.top))).size).toBe(1);
            expect(row2[0].top).toBeGreaterThan(row1[0].top);
            for (let i = 1; i < row2.length; i++) {
                expect(row2[i].left).toBeGreaterThanOrEqual(row2[i - 1].right - 0.5);
            }
            // 文本设置按钮保持 28px 方块且与字号左缘齐平
            expect(row2[0].width).toBeLessThanOrEqual(30);
            expect(Math.abs(row2[0].left - row1[0].left)).toBeLessThanOrEqual(1);
        }

        // 超宽投影（170px > 156px）也应留在第 2 行，且第 1 行 B/I/U/A/Bg 间距不被撑歪
        fixture.componentInstance.width.set(420);
        fixture.componentInstance.projectedWidth.set(170);
        fixture.detectChanges();
        await fixture.whenStable();
        await waitForLayoutFrames(8);

        const wideProjected = toolbar.querySelector(".projected-collab") as HTMLElement;
        expect(Math.round(wideProjected.getBoundingClientRect().width)).toBe(170);
        expect(body.getBoundingClientRect().height).toBeLessThanOrEqual(62);
        const wideProjectedRect = wideProjected.getBoundingClientRect();
        const wideInsertRect = insertMenu.getBoundingClientRect();
        expect(Math.round(wideProjectedRect.top)).toBe(Math.round(wideInsertRect.top));
        expect(wideProjectedRect.left).toBeGreaterThanOrEqual(wideInsertRect.right - 0.5);

        const row1AfterWide = [
            toolbar.querySelector('[data-inline-action="bold"]') as HTMLElement,
            toolbar.querySelector('[data-inline-action="italic"]') as HTMLElement,
            toolbar.querySelector('[data-inline-action="underline"]') as HTMLElement,
            toolbar.querySelector(".toolbar-color-control--text") as HTMLElement,
            toolbar.querySelector(".toolbar-color-control--background") as HTMLElement,
        ].map((el) => el.getBoundingClientRect());
        const wideIconGaps = [1, 2, 3, 4].map((i) => Math.round(row1AfterWide[i].left - row1AfterWide[i - 1].right));
        expect(new Set(wideIconGaps).size).toBe(1);

        // 无投影场景（如模板编辑页）保持紧凑居中双行，不留多余空列
        fixture.componentInstance.showProjected.set(false);
        fixture.detectChanges();
        await fixture.whenStable();
        await waitForLayoutFrames(8);

        expect(toolbar.querySelector(".projected-collab")).toBeNull();
        expect(body.getBoundingClientRect().height).toBeLessThanOrEqual(62);
        expect(surface.getBoundingClientRect().width).toBeLessThan(300);

        // 切换到简略模式时保持紧凑居中单行，不强行拉宽 .toolbar-surface
        fixture.componentInstance.showProjected.set(true);
        fixture.componentInstance.projectedWidth.set(60);
        fixture.componentInstance.mode.set("simple");
        fixture.detectChanges();
        await fixture.whenStable();
        await waitForLayoutFrames(8);

        expect(toolbar.classList.contains("toolbar-mode--full")).toBe(false);
        expect(body.getBoundingClientRect().height).toBeLessThanOrEqual(30);
        const simpleHeadRect = toolbar.querySelector(".toolbar-head")!.getBoundingClientRect();
        const simpleBodyRect = body.getBoundingClientRect();
        expect(simpleHeadRect.left - simpleBodyRect.right).toBeLessThanOrEqual(12);

        fixture.destroy();
    });
});
