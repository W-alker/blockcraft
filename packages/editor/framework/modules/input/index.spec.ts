import { InputTransformer } from "./index";
import { BlockNodeType, BlockSelectionScopeMetadata, EditableBlockComponent, INLINE_ELEMENT_TAG, INLINE_END_BREAK_CLASS, } from "../../block-std";
import { BlockSelection, SelectionManager } from "../selection";
import { UIEventDispatcher } from "../../block-std/event/dispatcher";
import { CompositionEventState } from "../../block-std/event/state/compositionState";
import { BlockReadonlyError, BlockReadonlyOperation } from "../../doc";
import { ScrollBlot } from '../../block-std/inline/blot/scroll-blot';
import { TextBlot } from '../../block-std/inline/blot/text-blot';
import { InlinePositionMapper } from '../../block-std/inline/position/inline-position-mapper';
import { Subject } from 'rxjs';
import * as Y from 'yjs';
import { DocUndoManger } from '../../doc/undoManger';
import { resolveRelativeSelectionBookmark, type RelativeSelectionBookmark } from '../selection/relative-bookmark';
import type { ISelectionJSON } from '../selection/types';

// `@DocEventRegister` validates `doc.event` and registers listeners in the
// constructor, so every mock doc must expose a minimal event dispatcher stub.
const eventStub = () => ({
    add() { },
    bindHotkey() { },
    status: { isComposing: false },
});

const setSelectionScope = <T extends Record<string, any>>(block: T, selectionScope: BlockSelectionScopeMetadata): T & {
    doc: any;
} => {
    return Object.assign(block, {
        doc: {
            schemas: {
                get: () => ({
                    metadata: {
                        selectionScope,
                    },
                }),
            },
        },
    });
};

const makeBoundarySelection = (host: any, from = 0, to = 2) => new BlockSelection({ blockId: host.id, type: 'boundary', index: from, block: host } as any, { blockId: host.id, type: 'boundary', index: to, block: host } as any, host.id, () => host, () => 0);

const createBoundaryEditingHarness = (childrenIds = ['p1', 'p2']) => {
    const host = {
        id: 'callout-1',
        flavour: 'callout',
        childrenIds: [...childrenIds],
        get childrenLength() {
            return this.childrenIds.length;
        },
    };
    const paragraphSnapshot = {
        id: 'new-p',
        flavour: 'paragraph',
        nodeType: BlockNodeType.editable,
        props: {},
        meta: {},
        children: [],
    };
    const paragraph = {
        id: 'new-p',
        flavour: 'paragraph',
        textLength: 0,
    };
    const blocks: Record<string, any> = {
        'callout-1': host,
        'new-p': paragraph,
    };
    childrenIds.forEach(id => {
        blocks[id] = { id, flavour: 'paragraph', textLength: 0 };
    });

    const doc = {
        event: eventStub(),
        schemas: {
            get: vi.fn().mockName('get').mockReturnValue({ metadata: { renderUnit: true } }),
            isValidChildren: vi.fn().mockName('isValidChildren').mockReturnValue(true),
            createSnapshot: vi.fn().mockName('createSnapshot').mockImplementation((_flavour: string, params: any[]) => ({
                ...paragraphSnapshot,
                children: typeof params?.[0] === 'string' ? [{ insert: params[0] }] : [],
            })),
        },
        crud: {
            undoManager: {
                captureSelectionBeforeChange: vi.fn().mockName('captureSelectionBeforeChange'),
            },
            transact: vi.fn().mockName('transact').mockImplementation((cb: () => void) => cb()),
            deleteBlocks: vi.fn().mockName('deleteBlocks').mockImplementation((_parentId: string, index: number, count: number) => {
                host.childrenIds.splice(index, count);
                return [{ index, length: count }];
            }),
            insertBlocks: vi.fn().mockName('insertBlocks').mockImplementation((_parentId: string, index: number, snapshots: any[]) => {
                paragraph.textLength = snapshots[0]?.children
                    ?.map((op: any) => op.insert || '')
                    .join('').length ?? 0;
                host.childrenIds.splice(index, 0, paragraph.id);
                blocks[paragraph.id] = paragraph;
                return [paragraph];
            }),
        },
        selection: {
            value: null as any,
            replay: vi.fn().mockName('replay'),
            setCursorAt: vi.fn().mockName('setCursorAt'),
            setCursorAtBlock: vi.fn().mockName('setCursorAtBlock'),
            selectOrSetCursorAtBlock: vi.fn().mockName('selectOrSetCursorAtBlock'),
            setGapCursor: vi.fn().mockName('setGapCursor'),
            selectBlock: vi.fn().mockName('selectBlock'),
            recalculate: vi.fn().mockName('recalculate'),
            blur: vi.fn().mockName('blur'),
        },
        getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => blocks[id]),
        isEditable: vi.fn().mockName('isEditable').mockImplementation((block: any) => block?.flavour === 'paragraph'),
    };

    const selection = makeBoundarySelection(host, 0, Math.min(2, childrenIds.length));
    doc.selection.value = selection;

    return {
        doc,
        host,
        blocks,
        paragraph,
        selection,
        transformer: new InputTransformer(doc as any) as any,
    };
};

describe('InputTransformer virtual text cursor recovery', () => {
    it('publishes the model cursor before an inserted block view is available', () => {
        const hostElement = document.createElement('div');
        hostElement.tabIndex = 0;
        document.body.append(hostElement);
        const selection: any = {
            value: null,
            replay: vi.fn().mockName('replay').mockImplementation((json: any) => {
                selection.value = { toJSON: () => json };
            }),
        };
        const doc = {
            event: eventStub(),
            root: { hostElement },
            model: { exists: () => true },
            selection,
            getBlockById: () => null,
            isEditable: () => false,
            logger: { warn: vi.fn().mockName('warn') },
        };
        const transformer = new InputTransformer(doc as any) as any;

        transformer['_setTextSelectionWhenReady']('inserted-paragraph', 2);

        expect(selection.replay).toHaveBeenCalledTimes(1);

        expect(selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: 'inserted-paragraph', type: 'text', offset: 2 },
            head: { blockId: 'inserted-paragraph', type: 'text', offset: 2 },
            commonParent: 'inserted-paragraph',
        });
        expect(selection.value.toJSON().anchor.blockId).toBe('inserted-paragraph');
        expect(document.activeElement).toBe(hostElement);
        expect(doc.logger.warn).not.toHaveBeenCalled();

        hostElement.remove();
    });
});

const createMixedBoundaryEditingHarness = () => {
    const root = {
        id: 'root',
        flavour: 'root',
        childrenIds: ['callout-1', 'p1'],
        get childrenLength() {
            return this.childrenIds.length;
        },
    };
    const callout = {
        id: 'callout-1',
        flavour: 'callout',
        nodeType: BlockNodeType.block,
        parentId: root.id,
        parentBlock: root,
        getIndexOfParent: () => 0,
    };
    const paragraph = {
        id: 'p1',
        flavour: 'paragraph',
        nodeType: BlockNodeType.editable,
        textLength: 16,
        parentId: root.id,
        parentBlock: root,
        getIndexOfParent: () => 1,
        textDeltas: vi.fn().mockName('textDeltas').mockReturnValue([{ insert: 'abcdefghijklmnop' }]),
        replaceText: vi.fn().mockName('replaceText'),
    };
    const blocks: Record<string, any> = {
        root,
        'callout-1': callout,
        p1: paragraph,
    };
    const selection = new BlockSelection({ blockId: paragraph.id, type: 'text', offset: 11, block: paragraph } as any, { blockId: root.id, type: 'boundary', index: 0, block: root } as any, root.id, id => blocks[id], (a, b) => {
        const aIndex = root.childrenIds.indexOf(a);
        const bIndex = root.childrenIds.indexOf(b);
        if (aIndex < bIndex)
            return Node.DOCUMENT_POSITION_FOLLOWING;
        if (aIndex > bIndex)
            return Node.DOCUMENT_POSITION_PRECEDING;
        return 0;
    });
    const doc = {
        event: eventStub(),
        selection: {
            value: selection,
            replay: vi.fn().mockName('replay'),
            setCursorAt: vi.fn().mockName('setCursorAt'),
            setSelection: vi.fn().mockName('setSelection'),
            recalculate: vi.fn().mockName('recalculate'),
            blur: vi.fn().mockName('blur'),
        },
        crud: {
            undoManager: {
                captureSelectionBeforeChange: vi.fn().mockName('captureSelectionBeforeChange'),
            },
            transact: vi.fn().mockName('transact').mockImplementation((cb: () => void) => cb()),
            deleteBlockById: vi.fn().mockName('deleteBlockById'),
            deleteBlocks: vi.fn().mockName('deleteBlocks'),
        },
        getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => blocks[id]),
        isEditable: vi.fn().mockName('isEditable').mockImplementation((block: any) => block?.flavour === 'paragraph'),
        queryBlocksThroughPathDeeply: vi.fn().mockName('queryBlocksThroughPathDeeply').mockReturnValue([]),
    };

    return {
        doc,
        root,
        callout,
        paragraph,
        selection,
        transformer: new InputTransformer(doc as any) as any,
    };
};

const createMixedTextBoundaryEditingHarness = () => {
    const root = {
        id: 'root',
        flavour: 'root',
        childrenIds: ['p1', 'callout-1'],
        get childrenLength() {
            return this.childrenIds.length;
        },
    };
    const paragraph = {
        id: 'p1',
        flavour: 'paragraph',
        nodeType: BlockNodeType.editable,
        textLength: 16,
        parentId: root.id,
        parentBlock: root,
        getIndexOfParent: () => 0,
        textDeltas: vi.fn().mockName('textDeltas').mockReturnValue([{ insert: 'abcdefghijklmnop' }]),
        yText: {
            delete: vi.fn().mockName('delete'),
            insert: vi.fn().mockName('insert'),
        },
    };
    const callout = {
        id: 'callout-1',
        flavour: 'callout',
        nodeType: BlockNodeType.block,
        parentId: root.id,
        parentBlock: root,
        getIndexOfParent: () => 1,
    };
    const blocks: Record<string, any> = {
        root,
        p1: paragraph,
        'callout-1': callout,
    };
    const selection = new BlockSelection({ blockId: paragraph.id, type: 'text', offset: 11, block: paragraph } as any, { blockId: root.id, type: 'boundary', index: 2, block: root } as any, root.id, id => blocks[id], (a, b) => {
        const aIndex = root.childrenIds.indexOf(a);
        const bIndex = root.childrenIds.indexOf(b);
        if (aIndex < bIndex)
            return Node.DOCUMENT_POSITION_FOLLOWING;
        if (aIndex > bIndex)
            return Node.DOCUMENT_POSITION_PRECEDING;
        return 0;
    });
    const doc = {
        event: eventStub(),
        selection: {
            value: selection,
            replay: vi.fn().mockName('replay'),
            setCursorAt: vi.fn().mockName('setCursorAt'),
            setSelection: vi.fn().mockName('setSelection'),
            recalculate: vi.fn().mockName('recalculate'),
            blur: vi.fn().mockName('blur'),
        },
        crud: {
            undoManager: {
                captureSelectionBeforeChange: vi.fn().mockName('captureSelectionBeforeChange'),
            },
            transact: vi.fn().mockName('transact').mockImplementation((cb: () => void) => cb()),
            deleteBlockById: vi.fn().mockName('deleteBlockById'),
            deleteBlocks: vi.fn().mockName('deleteBlocks'),
        },
        getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => blocks[id]),
        isEditable: vi.fn().mockName('isEditable').mockImplementation((block: any) => block?.flavour === 'paragraph'),
        queryBlocksThroughPathDeeply: vi.fn().mockName('queryBlocksThroughPathDeeply').mockReturnValue([]),
    };

    return {
        doc,
        root,
        callout,
        paragraph,
        selection,
        transformer: new InputTransformer(doc as any) as any,
    };
};

const createTableCellEditingHarness = (selectionCells: {
    anchor: string;
    head: string;
} = { anchor: 'cell-1', head: 'cell-4' }, options: {
    missingBlocks?: string[];
    unmountedBlocks?: string[];
} = {}) => {
    let paragraphSeq = 0;
    const blocks: Record<string, any> = {};

    const makeParagraph = (id: string, text = ''): any => {
        const paragraph = {
            id,
            flavour: 'paragraph',
            props: {},
            textLength: text.length,
            textContent: () => text,
            yText: {
                insert: vi.fn().mockName(`${id}.insert`),
            },
        };
        blocks[id] = paragraph;
        return paragraph;
    };

    const makeCell = (id: string, parentId: string, index: number) => {
        const firstParagraph = makeParagraph(`${id}-p0`);
        const cell = {
            id,
            flavour: 'table-cell',
            props: {},
            parentId,
            children: [firstParagraph],
            get childrenLength() {
                return this.children.length;
            },
            get firstChildren() {
                return this.children[0] ?? null;
            },
            get childrenIds() {
                return this.children.map((child: any) => child.id);
            },
            getIndexOfParent: () => index,
        };
        firstParagraph.parentId = id;
        firstParagraph.parentBlock = cell;
        blocks[id] = cell;
        return cell;
    };

    const row1 = { id: 'row-1', flavour: 'table-row', props: {}, parentId: 'table-1', childrenIds: ['cell-1', 'cell-2'] };
    const row2 = { id: 'row-2', flavour: 'table-row', props: {}, parentId: 'table-1', childrenIds: ['cell-3', 'cell-4'] };
    const cell1 = makeCell('cell-1', 'row-1', 0);
    const cell2 = makeCell('cell-2', 'row-1', 1);
    const cell3 = makeCell('cell-3', 'row-2', 0);
    const cell4 = makeCell('cell-4', 'row-2', 1);
    const rows = [[cell1, cell2], [cell3, cell4]];
    const table = {
        id: 'table-1',
        flavour: 'table',
        props: { colWidths: [100, 100] },
        childrenIds: ['row-1', 'row-2'],
        confirmSelection: vi.fn().mockName('confirmSelection').mockImplementation((start: number[], end: number[]) => ({ start, end })),
        getCellsMatrixByCoordinates: vi.fn().mockName('getCellsMatrixByCoordinates').mockImplementation((start: number[], end: number[]) => rows.slice(start[0], end[0] + 1).map(row => row.slice(start[1], end[1] + 1))),
    };
    blocks['table-1'] = table;
    blocks['row-1'] = row1;
    blocks['row-2'] = row2;

    const selection = new BlockSelection({ blockId: selectionCells.anchor, type: 'table-cell', tableId: 'table-1', block: blocks[selectionCells.anchor] } as any, { blockId: selectionCells.head, type: 'table-cell', tableId: 'table-1', block: blocks[selectionCells.head] } as any, 'table-1', id => blocks[id], () => 0);

    const isModelBlock = (id: string) => !!blocks[id] && !options.missingBlocks?.includes(id);
    const insertSnapshots = (parentId: string, index: number, snapshots: any[]) => {
        const cell = blocks[parentId];
        const inserted = snapshots.map(snapshot => {
            const text = snapshot.children?.map((op: any) => op.insert || '').join('') || '';
            const paragraph = makeParagraph(snapshot.id, text);
            paragraph.parentId = parentId;
            paragraph.parentBlock = cell;
            return paragraph;
        });
        cell.children.splice(index, 0, ...inserted);
        return inserted;
    };

    const doc = {
        event: eventStub(),
        getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => options.missingBlocks?.includes(id) || options.unmountedBlocks?.includes(id)
            ? null
            : blocks[id]),
        model: {
            exists: vi.fn().mockName('model.exists').mockImplementation(isModelBlock),
            getFlavour: vi.fn().mockName('model.getFlavour').mockImplementation((id: string) => isModelBlock(id) ? blocks[id]?.flavour : undefined),
            getProps: vi.fn().mockName('model.getProps').mockImplementation((id: string) => isModelBlock(id) ? blocks[id]?.props ?? {} : undefined),
            getChildrenIds: vi.fn().mockName('model.getChildrenIds').mockImplementation((id: string) => isModelBlock(id) ? [...(blocks[id]?.childrenIds ?? [])] : []),
            getParentId: vi.fn().mockName('model.getParentId').mockImplementation((id: string) => isModelBlock(id) ? blocks[id]?.parentId ?? null : null),
            getTextLength: vi.fn().mockName('model.getTextLength').mockImplementation((id: string) => isModelBlock(id) ? blocks[id]?.textLength ?? 0 : 0),
        },
        isEditable: vi.fn().mockName('isEditable').mockImplementation((block: any) => block?.flavour === 'paragraph'),
        schemas: {
            createSnapshot: vi.fn().mockName('createSnapshot').mockImplementation((_flavour: string, params: any[] = []) => {
                const children = typeof params?.[0] === 'string'
                    ? [{ insert: params[0] }]
                    : [];
                return {
                    id: `new-p-${++paragraphSeq}`,
                    flavour: 'paragraph',
                    children,
                };
            }),
        },
        crud: {
            undoManager: {
                captureSelectionBeforeChange: vi.fn().mockName('captureSelectionBeforeChange'),
            },
            transact: vi.fn().mockName('transact').mockImplementation((cb: () => void) => cb()),
            deleteBlocks: vi.fn().mockName('deleteBlocks').mockImplementation((parentId: string, _index: number, count: number) => {
                const cell = blocks[parentId];
                if (cell?.flavour === 'table-cell') {
                    const removed = cell.children.splice(_index, count);
                    removed.forEach((child: any) => delete blocks[child.id]);
                }
                return [{ index: 0, length: count }];
            }),
            insertBlocks: vi.fn().mockName('insertBlocks').mockImplementation(insertSnapshots),
            insertBlockSnapshots: vi.fn().mockName('insertBlockSnapshots').mockImplementation((parentId: string, index: number, snapshots: any[]) => insertSnapshots(parentId, index, snapshots).map(block => block.id)),
        },
        selection: {
            value: selection,
            normalizeRange: vi.fn().mockName('normalizeRange'),
            setSelection: vi.fn().mockName('setSelection'),
            setTableCellSelection: vi.fn().mockName('setTableCellSelection'),
            setCursorAt: vi.fn().mockName('setCursorAt'),
            setCursorAtBlock: vi.fn().mockName('setCursorAtBlock'),
            recalculate: vi.fn().mockName('recalculate'),
            blur: vi.fn().mockName('blur'),
        },
        logger: {
            warn: vi.fn().mockName('warn'),
        },
    };

    return {
        doc,
        selection,
        table,
        cells: [cell1, cell2, cell3, cell4],
        get anchorParagraph() {
            return cell1.firstChildren;
        },
        transformer: new InputTransformer(doc as any) as any,
    };
};

const createWholeTableSelectionHarness = () => {
    const root = {
        id: 'root',
        flavour: 'root',
    };
    const table = {
        id: 'table-1',
        flavour: 'table',
        parentBlock: root,
        confirmSelection: vi.fn().mockName('confirmSelection'),
        getCellsMatrixByCoordinates: vi.fn().mockName('getCellsMatrixByCoordinates'),
    };
    const paragraph = {
        id: 'new-p',
        flavour: 'paragraph',
        textLength: 0,
        yText: { insert: vi.fn().mockName('insert') },
        rerender: vi.fn().mockName('rerender'),
        setInlineRange: vi.fn().mockName('setInlineRange'),
    };
    const selection = new BlockSelection({ blockId: table.id, type: 'selected', block: table } as any, { blockId: table.id, type: 'selected', block: table } as any, root.id, () => table as any, () => 0);
    const doc = {
        event: eventStub(),
        selection: {
            value: selection,
            normalizeRange: vi.fn().mockName('normalizeRange'),
            setCursorAtBlock: vi.fn().mockName('setCursorAtBlock'),
            setCursorAt: vi.fn().mockName('setCursorAt'),
            setSelection: vi.fn().mockName('setSelection'),
            recalculate: vi.fn().mockName('recalculate'),
            blur: vi.fn().mockName('blur'),
        },
        schemas: {
            get: vi.fn().mockName('get').mockImplementation((flavour: string) => flavour === 'root' ? { metadata: { renderUnit: true } } : undefined),
            isValidChildren: vi.fn().mockName('isValidChildren').mockImplementation((child: string, parent: string) => child === 'paragraph' && parent === 'root'),
            createSnapshot: vi.fn().mockName('createSnapshot').mockImplementation((_flavour: string, params: any[] = []) => {
                paragraph.textLength = typeof params[0] === 'string' ? params[0].length : 0;
                return paragraph;
            }),
        },
        crud: {
            undoManager: {
                captureSelectionBeforeChange: vi.fn().mockName('captureSelectionBeforeChange'),
                beginCaptureGroup: vi.fn().mockName('beginCaptureGroup'),
                endCaptureGroup: vi.fn().mockName('endCaptureGroup'),
            },
            transact: vi.fn().mockName('transact').mockImplementation((cb: () => void) => cb()),
            insertBlocksAfter: vi.fn().mockName('insertBlocksAfter'),
            deleteBlockById: vi.fn().mockName('deleteBlockById'),
        },
        yDoc: {
            transact: vi.fn().mockName('yDoc.transact').mockImplementation((cb: () => void) => cb()),
        },
        prevSibling: vi.fn().mockName('prevSibling').mockReturnValue(null),
        nextSibling: vi.fn().mockName('nextSibling').mockReturnValue(null),
        queryBlocksThroughPathDeeply: vi.fn().mockName('queryBlocksThroughPathDeeply').mockReturnValue([]),
        getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => {
            if (id === table.id)
                return table;
            if (id === paragraph.id)
                return paragraph;
            if (id === root.id)
                return root;
            throw new Error(`Block not found: ${id}`);
        }),
        isEditable: vi.fn().mockName('isEditable').mockImplementation((block: any) => block?.flavour === 'paragraph'),
        logger: {
            warn: vi.fn().mockName('warn'),
        },
    };

    return {
        doc,
        table,
        paragraph,
        selection,
        transformer: new InputTransformer(doc as any) as any,
    };
};

describe('InputTransformer beforeInput range resolution', () => {
    const resolveRange = (selection: any, targetRange: any, blocks: Record<string, any> = {}) => {
        const transformer = new InputTransformer({
            event: eventStub(),
            getBlockById: (id: string) => blocks[id],
        } as any) as any;
        return transformer['_resolveBeforeInputRange'](selection, targetRange);
    };

    const createTransformer = (selection: any) => {
        const commonParent = {
            id: selection.commonParent,
            flavour: selection.commonParent === 'root' ? 'root' : 'columns',
            childrenIds: [selection.start.blockId, selection.end.blockId],
        };
        const blocks: Record<string, any> = {
            [commonParent.id]: commonParent,
        };
        const makeBlock = (point: any) => {
            if (blocks[point.blockId])
                return blocks[point.blockId];
            const block = point.type === 'text'
                ? {
                    id: point.blockId,
                    flavour: 'paragraph',
                    parentId: commonParent.id,
                    parentBlock: commonParent,
                    textLength: 5,
                    textDeltas: vi.fn().mockName(`${point.blockId}.textDeltas`).mockReturnValue([{ insert: 'abcde' }]),
                    replaceText: vi.fn().mockName(`${point.blockId}.replaceText`),
                    yText: {
                        delete: vi.fn().mockName(`${point.blockId}.delete`),
                        insert: vi.fn().mockName(`${point.blockId}.insert`),
                    },
                }
                : {
                    id: point.blockId,
                    flavour: 'image',
                    parentId: commonParent.id,
                    parentBlock: commonParent,
                };
            blocks[point.blockId] = block;
            return block;
        };
        makeBlock(selection.start);
        makeBlock(selection.end);
        const modelSelection = new BlockSelection({ ...selection.start, block: blocks[selection.start.blockId] }, { ...selection.end, block: blocks[selection.end.blockId] }, selection.commonParent, id => blocks[id], () => Node.DOCUMENT_POSITION_FOLLOWING);
        const doc = {
            rootId: 'root',
            event: eventStub(),
            selection: {
                value: modelSelection,
                setCursorAt: vi.fn().mockName('setCursorAt'),
                setSelection: vi.fn().mockName('setSelection'),
                replay: vi.fn().mockName('replay'),
                recalculate: vi.fn().mockName('recalculate'),
                blur: vi.fn().mockName('blur')
            },
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => blocks[id]),
            isEditable: vi.fn().mockName('isEditable').mockImplementation((block: any) => block?.flavour === 'paragraph'),
            queryBlocksThroughPathDeeply: vi.fn().mockName('queryBlocksThroughPathDeeply').mockReturnValue([]),
            crud: {
                undoManager: {
                    captureSelectionBeforeChange: vi.fn().mockName('captureSelectionBeforeChange'),
                },
                transact: vi.fn().mockName('transact').mockImplementation((cb: () => void) => cb()),
                deleteBlockById: vi.fn().mockName('deleteBlockById'),
                deleteBlocks: vi.fn().mockName('deleteBlocks'),
            },
            schemas: {
                get: vi.fn().mockName('get').mockReturnValue({ metadata: { renderUnit: true } }),
                isValidChildren: vi.fn().mockName('isValidChildren').mockReturnValue(true)
            }
        };
        return {
            doc,
            blocks,
            selection: modelSelection,
            transformer: new InputTransformer(doc as any) as any
        };
    };

    it('prefers the model selection when selected block endpoints are present', () => {
        const selection = {
            start: { type: 'selected', blockId: 'void-1' },
            end: { type: 'text', blockId: 'paragraph-1', offset: 4 }
        };
        const targetRange = {
            from: { type: 'text', blockId: 'paragraph-1', index: 0, length: 0 },
            to: null,
            collapsed: true
        };

        expect(resolveRange(selection, targetRange)).toBe(selection);
    });

    it('prefers the model selection when boundary endpoints are present', () => {
        const selection = {
            start: { type: 'boundary', blockId: 'callout-1', index: 0 },
            end: { type: 'boundary', blockId: 'callout-1', index: 2 },
        };
        const targetRange = {
            from: { type: 'text', blockId: 'paragraph-1', index: 0, length: 0 },
            to: null,
            collapsed: true
        };

        expect(resolveRange(selection, targetRange)).toBe(selection);
    });

    it('prefers the model selection when table-cell endpoints are present', () => {
        const selection = {
            start: { type: 'table-cell', blockId: 'cell-1', tableId: 'table-1' },
            end: { type: 'table-cell', blockId: 'cell-4', tableId: 'table-1' },
            getTableCellSelection: () => ({ tableId: 'table-1', anchorCellId: 'cell-1', headCellId: 'cell-4' }),
        };
        const targetRange = {
            from: { type: 'text', blockId: 'cell-1-p', index: 0, length: 0 },
            to: null,
            collapsed: true,
        };

        expect(resolveRange(selection, targetRange)).toBe(selection);
    });

    it('uses the DOM target range for plain text selections', () => {
        const selection = {
            start: { type: 'text', blockId: 'paragraph-1', offset: 0 },
            end: { type: 'text', blockId: 'paragraph-1', offset: 3 }
        };
        const targetRange = {
            start: { type: 'text', blockId: 'paragraph-1', offset: 0 },
            end: { type: 'text', blockId: 'paragraph-1', offset: 3 },
        };

        expect(resolveRange(selection, targetRange)).toBe(targetRange);
    });

    it('prefers the model selection for cross-column text ranges', () => {
        const selection = {
            collapsed: false,
            commonParent: 'columns-1',
            start: { type: 'text', blockId: 'left-p', offset: 2 },
            end: { type: 'text', blockId: 'right-p', offset: 3 },
        };
        const targetRange = {
            from: { type: 'text', blockId: 'left-p', index: 2, length: 4 },
            to: { type: 'text', blockId: 'right-p', index: 0, length: 3 },
            collapsed: false,
        };

        expect(resolveRange(selection, targetRange, {
            'columns-1': setSelectionScope({ id: 'columns-1', flavour: 'columns' }, 'columns'),
        })).toBe(selection);
    });

    it('prevents uncontrolled beforeInput when no model or DOM target range can be resolved', () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const blur = vi.fn().mockName('blur');
        const warn = vi.fn().mockName('warn');
        const event = {
            target: null,
            inputType: 'insertText',
            data: 'x',
            isComposing: false,
            defaultPrevented: false,
            getTargetRanges: () => [{}],
            preventDefault,
        };
        const doc = {
            event: eventStub(),
            logger: { warn },
            selection: {
                value: null,
                normalizeRange: vi.fn().mockName('normalizeRange').mockImplementation(() => {
                    throw new Error('bad range');
                }),
                blur,
            },
        };
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer.compositionSession, 'updateAnchorFromInputEvent').mockReturnValue(undefined);

        const result = transformer['_handleBeforeInput']({
            get: () => ({ event }),
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(blur).toHaveBeenCalled();
        expect(warn).toHaveBeenCalled();
    });

    it('prevents composing beforeInput when no composition session owns it', () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const event = {
            target: null,
            inputType: 'insertCompositionText',
            data: '拼',
            isComposing: true,
            defaultPrevented: false,
            preventDefault,
        };
        const doc = {
            event: eventStub(),
            selection: { value: null },
        };
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer.compositionSession, 'updateAnchorFromInputEvent').mockReturnValue(undefined);

        transformer['_handleBeforeInput']({
            get: () => ({ event }),
        } as any);

        expect(preventDefault).toHaveBeenCalled();
    });

    it('resets an orphaned composition session before normal input', () => {
        const transformer = new InputTransformer({ event: eventStub() } as any) as any;
        vi.spyOn(transformer.compositionSession, 'isIdle', 'get').mockReturnValue(false);
        const resetSession = vi.spyOn(transformer.compositionSession, 'reset').mockReturnValue(undefined);
        const endUndoGroup = vi.spyOn(transformer, '_endCompositionUndoGroup').mockReturnValue(undefined);
        const resetOrphaned = transformer['_resetOrphanedCompositionSession'] as ((event: Pick<InputEvent, 'isComposing'>) => void) | undefined;

        expect(resetOrphaned).toBeDefined();
        if (!resetOrphaned)
            return;
        resetOrphaned.call(transformer, { isComposing: false });

        expect(resetSession).toHaveBeenCalled();
        expect(endUndoGroup).toHaveBeenCalled();
    });

    it('keeps the composition session while either event layer is composing', () => {
        const doc = { event: eventStub() };
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer.compositionSession, 'isIdle', 'get').mockReturnValue(false);
        const resetSession = vi.spyOn(transformer.compositionSession, 'reset').mockReturnValue(undefined);
        const resetOrphaned = transformer['_resetOrphanedCompositionSession'] as ((event: Pick<InputEvent, 'isComposing'>) => void) | undefined;

        expect(resetOrphaned).toBeDefined();
        if (!resetOrphaned)
            return;
        resetOrphaned.call(transformer, { isComposing: true });
        doc.event.status.isComposing = true;
        resetOrphaned.call(transformer, { isComposing: false });

        expect(resetSession).not.toHaveBeenCalled();
    });

    it('prevents composing beforeInput without an active session even when a model selection exists', () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const event = {
            target: null,
            inputType: 'insertCompositionText',
            data: '拼',
            isComposing: true,
            defaultPrevented: false,
            preventDefault,
        };
        const doc = {
            event: eventStub(),
            selection: { value: { start: { type: 'text' } } },
        };
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer.compositionSession, 'updateAnchorFromInputEvent').mockReturnValue(undefined);

        transformer['_handleBeforeInput']({
            get: () => ({ event }),
        } as any);

        expect(transformer.compositionSession.updateAnchorFromInputEvent).not.toHaveBeenCalled();
        expect(preventDefault).toHaveBeenCalled();
    });

    it('does not retarget an active composition anchor from composing beforeInput target ranges', () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const event = {
            target: null,
            inputType: 'insertCompositionText',
            data: '拼',
            isComposing: true,
            defaultPrevented: false,
            getTargetRanges: () => [{}],
            preventDefault,
        };
        const doc = {
            event: eventStub(),
            selection: { value: { start: { type: 'text' } } },
        };
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer.compositionSession, 'isActive', 'get').mockReturnValue(true);
        vi.spyOn(transformer.compositionSession, 'updateAnchorFromInputEvent').mockReturnValue(undefined);

        transformer['_handleBeforeInput']({
            get: () => ({ event }),
        } as any);

        expect(transformer.compositionSession.updateAnchorFromInputEvent).not.toHaveBeenCalled();
        expect(preventDefault).not.toHaveBeenCalled();
    });

    it('keeps an unflagged terminal insertText in the active composition session', () => {
        const event = {
            target: null,
            inputType: 'insertText',
            data: 'd',
            isComposing: false,
            defaultPrevented: false,
            getTargetRanges: vi.fn().mockName('getTargetRanges').mockReturnValue([{}]),
            preventDefault: vi.fn().mockName('preventDefault'),
        };
        const doc = {
            event: { ...eventStub(), status: { isComposing: true } },
            logger: { warn: vi.fn().mockName('warn') },
            selection: {
                value: null,
                normalizeRange: vi.fn().mockName('normalizeRange').mockImplementation(() => {
                    throw new Error('transient IME range');
                }),
                blur: vi.fn().mockName('blur'),
            },
        };
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer.compositionSession, 'isActive', 'get').mockReturnValue(true);
        vi.spyOn(transformer.compositionSession, 'updateAnchorFromInputEvent').mockReturnValue(undefined);

        transformer['_handleBeforeInput']({ get: () => ({ event }) } as any);

        expect(event.preventDefault).not.toHaveBeenCalled();
        expect(doc.selection.blur).not.toHaveBeenCalled();
        expect(event.getTargetRanges).not.toHaveBeenCalled();
        expect(transformer.compositionSession.updateAnchorFromInputEvent).not.toHaveBeenCalled();
    });

    it('still rejects unowned insertText while the event layer reports composing', () => {
        const event = {
            target: null,
            inputType: 'insertText',
            data: 'd',
            isComposing: false,
            defaultPrevented: false,
            getTargetRanges: () => [],
            preventDefault: vi.fn().mockName('preventDefault'),
        };
        const doc = {
            event: { ...eventStub(), status: { isComposing: true } },
            selection: { value: null, blur: vi.fn().mockName('blur') },
        };
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer.compositionSession, 'updateAnchorFromInputEvent').mockReturnValue(undefined);

        transformer['_handleBeforeInput']({ get: () => ({ event }) } as any);

        expect(event.preventDefault).toHaveBeenCalled();
        expect(doc.selection.blur).toHaveBeenCalled();
    });

    it('replaces a model boundary selection from beforeInput', () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const { doc, transformer, selection, paragraph } = createBoundaryEditingHarness();
        const event = {
            target: null,
            inputType: 'insertText',
            data: 'x',
            isComposing: false,
            defaultPrevented: false,
            getTargetRanges: () => [],
            preventDefault,
        };
        vi.spyOn(transformer.compositionSession, 'updateAnchorFromInputEvent').mockReturnValue(undefined);

        const result = transformer['_handleBeforeInput']({
            get: () => ({ event }),
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.undoManager.captureSelectionBeforeChange).toHaveBeenCalled();
        expect(doc.crud.deleteBlocks).toHaveBeenCalledWith('callout-1', 0, 2, true);
        expect(doc.crud.insertBlocks).toHaveBeenCalledWith('callout-1', 0, [expect.objectContaining({ id: 'new-p', children: [{ insert: 'x' }] })]);
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(paragraph, 1);
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
        expect(doc.selection.blur).not.toHaveBeenCalled();
    });

    it('keeps Backspace object deletion available for an absolute object selection', () => {
        const shape = {
            id: 'shape-absolute',
            flavour: 'shape',
            nodeType: BlockNodeType.block,
            parentId: 'placement-layout',
            props: { position: "20 40" },
            childrenIds: [],
        };
        const selection = new BlockSelection({ blockId: shape.id, type: 'selected', block: shape } as any, { blockId: shape.id, type: 'selected', block: shape } as any, shape.id, () => shape as any, () => 0);
        const preventDefault = vi.fn().mockName('preventDefault');
        const doc = {
            event: eventStub(),
            selection: { value: selection },
            placement: {
                isAbsoluteObjectSelection: vi.fn().mockName('isAbsoluteObjectSelection').mockReturnValue(true),
            },
        };
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer, '_handleModelDeleteSelection').mockReturnValue(true);

        const result = transformer['_handleBackspace']({
            preventDefault,
            get: () => ({ selection }),
        } as any);

        expect(result).toBe(true);
        expect(transformer['_handleModelDeleteSelection']).toHaveBeenCalledTimes(1);
        expect(transformer['_handleModelDeleteSelection']).toHaveBeenCalledWith(selection, 'after');
        expect(preventDefault).toHaveBeenCalled();
    });

    it('replaces a mixed boundary-to-text model selection from beforeInput', () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const { doc, transformer, callout, paragraph } = createMixedBoundaryEditingHarness();
        const event = {
            target: null,
            inputType: 'insertText',
            data: 'x',
            isComposing: false,
            defaultPrevented: false,
            getTargetRanges: () => [],
            preventDefault,
        };
        vi.spyOn(transformer.compositionSession, 'updateAnchorFromInputEvent').mockReturnValue(undefined);

        const result = transformer['_handleBeforeInput']({
            get: () => ({ event }),
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.undoManager.captureSelectionBeforeChange).toHaveBeenCalled();
        expect(doc.crud.deleteBlockById).toHaveBeenCalledWith(callout.id);
        expect(paragraph.replaceText).toHaveBeenCalledWith(0, 11, 'x', undefined);
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(paragraph, 1);
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
        expect(doc.selection.blur).not.toHaveBeenCalled();
    });

    it('replaces a mixed text-to-boundary model selection from beforeInput', () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const { doc, transformer, callout, paragraph } = createMixedTextBoundaryEditingHarness();
        const event = {
            target: null,
            inputType: 'insertText',
            data: 'x',
            isComposing: false,
            defaultPrevented: false,
            getTargetRanges: () => [],
            preventDefault,
        };
        vi.spyOn(transformer.compositionSession, 'updateAnchorFromInputEvent').mockReturnValue(undefined);

        const result = transformer['_handleBeforeInput']({
            get: () => ({ event }),
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.undoManager.captureSelectionBeforeChange).toHaveBeenCalled();
        expect(doc.selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: paragraph.id, type: 'text', offset: 11 },
            head: { blockId: paragraph.id, type: 'text', offset: 11 },
            commonParent: paragraph.id,
        });
        expect(paragraph.yText.delete).toHaveBeenCalledWith(11, 5);
        expect(paragraph.yText.insert).toHaveBeenCalledWith(11, 'x', undefined);
        expect(doc.crud.deleteBlockById).toHaveBeenCalledWith(callout.id);
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(paragraph, 12);
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
        expect(doc.selection.blur).not.toHaveBeenCalled();
    });

    it('prevents compositionStart when no model selection can be recovered', () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const next = vi.fn().mockName('next');
        const blur = vi.fn().mockName('blur');
        const doc = {
            event: eventStub(),
            selection: { value: null, blur },
        };
        const transformer = new InputTransformer(doc as any) as any;

        const result = transformer['_handleCompositionStart']({
            preventDefault,
            has: (type: string) => type === 'compositionState',
            get: () => ({ selectionResult: { value: null, next } }),
        } as any);

        expect(result).toBe(true);
        expect(next).toHaveBeenCalled();
        expect(preventDefault).toHaveBeenCalled();
        expect(blur).toHaveBeenCalled();
    });

    it('recalculates and clears a stale model selection before starting composition', () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const next = vi.fn().mockName('next');
        const staleBlock = {
            id: 'gone',
            flavour: 'table',
        };
        const staleSelection = new BlockSelection({ blockId: staleBlock.id, type: 'selected', block: staleBlock } as any, { blockId: staleBlock.id, type: 'selected', block: staleBlock } as any, staleBlock.id, () => staleBlock as any, () => 0);
        const doc = {
            event: eventStub(),
            selection: {
                value: staleSelection,
                recalculate: vi.fn().mockName('recalculate').mockReturnValue({ value: null, next }),
                blur: vi.fn().mockName('blur'),
            },
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation(() => {
                throw new Error('Block not found: gone');
            }),
        };
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer.compositionSession, 'start').mockReturnValue(undefined);

        const result = transformer['_handleCompositionStart']({
            preventDefault,
            has: () => false,
        } as any);

        expect(result).toBe(true);
        expect(doc.selection.recalculate).toHaveBeenCalledWith(false, { isComposing: true });
        expect(next).toHaveBeenCalled();
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.selection.blur).toHaveBeenCalled();
        expect(transformer.compositionSession.start).not.toHaveBeenCalled();
    });

    it('normalizes compositionState recalculate errors to a null selection result', () => {
        const doc = {
            selection: {
                recalculate: vi.fn().mockName('recalculate').mockImplementation(() => {
                    throw new Error('normalize failed');
                }),
            },
        };
        const state = new CompositionEventState(doc as any, new CompositionEvent('compositionstart', { data: '中' }));

        expect(state.selectionResult.value).toBeNull();
        expect(state.selection).toBeNull();
        expect(() => state.getFallbackPoint()).not.toThrow();
    });

    it('aborts compositionStart when stale selection recovery throws', () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const staleBlock = {
            id: 'gone',
            flavour: 'table',
        };
        const staleSelection = new BlockSelection({ blockId: staleBlock.id, type: 'selected', block: staleBlock } as any, { blockId: staleBlock.id, type: 'selected', block: staleBlock } as any, staleBlock.id, () => staleBlock as any, () => 0);
        const doc = {
            event: eventStub(),
            selection: {
                value: staleSelection,
                recalculate: vi.fn().mockName('recalculate').mockImplementation(() => {
                    throw new Error('normalize failed');
                }),
                blur: vi.fn().mockName('blur'),
            },
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation(() => {
                throw new Error('Block not found: gone');
            }),
        };
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer.compositionSession, 'start').mockReturnValue(undefined);
        vi.spyOn(transformer.compositionSession, 'abortPendingCommit');

        const result = transformer['_handleCompositionStart']({
            preventDefault,
            has: () => false,
        } as any);

        expect(result).toBe(true);
        expect(doc.selection.recalculate).toHaveBeenCalledWith(false, { isComposing: true });
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.selection.blur).toHaveBeenCalled();
        expect(transformer.compositionSession.abortPendingCommit).toHaveBeenCalled();
        expect(transformer.compositionSession.start).not.toHaveBeenCalled();
    });

    it('materializes an empty paragraph before starting composition on a boundary selection', () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const { doc, transformer, paragraph } = createBoundaryEditingHarness();
        doc.selection.recalculate.mockReturnValue({ value: null });
        vi.spyOn(transformer.compositionSession, 'start').mockReturnValue(undefined);

        const result = transformer['_handleCompositionStart']({
            preventDefault,
            has: () => false,
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.deleteBlocks).toHaveBeenCalledWith('callout-1', 0, 2, true);
        expect(doc.crud.insertBlocks).toHaveBeenCalledWith('callout-1', 0, [expect.objectContaining({ id: 'new-p', children: [] })]);
        expect(doc.selection.setCursorAtBlock).toHaveBeenCalledWith(paragraph.id, true);
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
        expect(transformer.compositionSession.start).toHaveBeenCalledWith(paragraph, 0);
        expect(doc.selection.blur).not.toHaveBeenCalled();
    });

    it('starts collapsed text composition from the model selection without recalculating', () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const block = {
            id: 'p1',
            flavour: 'paragraph',
            textLength: 5,
        };
        const selection = new BlockSelection({ blockId: block.id, type: 'text', offset: 2, block } as any, { blockId: block.id, type: 'text', offset: 2, block } as any, block.id, () => block as any, () => 0);
        const doc = {
            event: eventStub(),
            selection: {
                value: selection,
                setCursorAt: vi.fn().mockName('setCursorAt'),
                recalculate: vi.fn().mockName('recalculate').mockReturnValue({ value: null }),
                blur: vi.fn().mockName('blur'),
            },
            getBlockById: vi.fn().mockName('getBlockById').mockReturnValue(block),
            isEditable: vi.fn().mockName('isEditable').mockReturnValue(true),
        };
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer.compositionSession, 'start').mockReturnValue(undefined);

        const result = transformer['_handleCompositionStart']({
            preventDefault,
            has: () => false,
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
        expect(transformer.compositionSession.start).toHaveBeenCalledWith(block, 2);
        expect(doc.selection.blur).not.toHaveBeenCalled();
    });

    it('focuses the editor host and parks the DOM cursor before starting text composition', () => {
        const rootHost = document.createElement('div');
        const blockHost = document.createElement('p');
        const outside = document.createElement('button');
        rootHost.setAttribute('contenteditable', 'true');
        rootHost.appendChild(blockHost);
        document.body.append(rootHost, outside);
        outside.focus();
        const preventDefault = vi.fn().mockName('preventDefault');
        const block = {
            id: 'p1',
            flavour: 'paragraph',
            textLength: 5,
            hostElement: blockHost,
        };
        const selection = new BlockSelection({ blockId: block.id, type: 'text', offset: 2, block } as any, { blockId: block.id, type: 'text', offset: 2, block } as any, block.id, () => block as any, () => 0);
        const doc = {
            event: eventStub(),
            root: { hostElement: rootHost },
            selection: {
                value: selection,
                setCursorAt: vi.fn().mockName('setCursorAt'),
                recalculate: vi.fn().mockName('recalculate').mockReturnValue({ value: null }),
                blur: vi.fn().mockName('blur'),
            },
            getBlockById: vi.fn().mockName('getBlockById').mockReturnValue(block),
            isEditable: vi.fn().mockName('isEditable').mockReturnValue(true),
        };
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer.compositionSession, 'start').mockReturnValue(undefined);

        const result = transformer['_handleCompositionStart']({
            preventDefault,
            has: () => false,
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(rootHost);
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(block as any, 2);
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
        expect(transformer.compositionSession.start).toHaveBeenCalledWith(block, 2);
        rootHost.remove();
        outside.remove();
    });

    it('does not refocus an editing host already active in its ownerDocument', () => {
        const iframe = document.createElement('iframe');
        document.body.appendChild(iframe);
        const ownerDocument = iframe.contentDocument!;
        const rootHost = ownerDocument.createElement('div');
        const blockHost = ownerDocument.createElement('p');
        rootHost.setAttribute('contenteditable', 'true');
        rootHost.appendChild(blockHost);
        ownerDocument.body.appendChild(rootHost);
        rootHost.focus();
        expect(ownerDocument.activeElement).toBe(rootHost);
        const focusSpy = vi.spyOn(rootHost, 'focus').mockReturnValue(undefined);
        const preventDefault = vi.fn().mockName('preventDefault');
        const block = {
            id: 'p1',
            flavour: 'paragraph',
            textLength: 5,
            hostElement: blockHost,
        };
        const selection = new BlockSelection({ blockId: block.id, type: 'text', offset: 2, block } as any, { blockId: block.id, type: 'text', offset: 2, block } as any, block.id, () => block as any, () => 0);
        const doc = {
            event: eventStub(),
            root: { hostElement: rootHost },
            selection: {
                value: selection,
                setCursorAt: vi.fn().mockName('setCursorAt'),
                recalculate: vi.fn().mockName('recalculate').mockReturnValue({ value: null }),
                blur: vi.fn().mockName('blur'),
            },
            getBlockById: vi.fn().mockName('getBlockById').mockReturnValue(block),
            isEditable: vi.fn().mockName('isEditable').mockReturnValue(true),
        };
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer.compositionSession, 'start').mockReturnValue(undefined);

        try {
            const result = transformer['_handleCompositionStart']({
                preventDefault,
                has: () => false,
            } as any);

            expect(result).toBe(true);
            expect(focusSpy).not.toHaveBeenCalled();
            expect(doc.selection.setCursorAt).toHaveBeenCalledTimes(1);
        }
        finally {
            iframe.remove();
        }
    });

    for (const previousKind of ['non-text', 'editable-text', 'missing'] as const) {
        it(`materializes iframe end-break input with ${previousKind} previous sibling`, () => {
            const iframe = document.createElement('iframe');
            document.body.appendChild(iframe);
            const ownerDocument = iframe.contentDocument!;
            const host = ownerDocument.createElement('div');
            const container = ownerDocument.createElement('div');
            const previous = ownerDocument.createElement(INLINE_ELEMENT_TAG);
            const endBreak = ownerDocument.createElement('span');
            host.dataset['blockId'] = 'p1';
            host.dataset['nodeType'] = BlockNodeType.editable;
            container.className = 'edit-container';
            endBreak.className = INLINE_END_BREAK_CLASS;
            if (previousKind === 'editable-text') {
                const text = ownerDocument.createElement('c-text');
                text.contentEditable = 'true';
                text.textContent = 'base';
                previous.appendChild(text);
            }
            if (previousKind === 'missing') {
                // A source ending in LF has an empty canonical final line containing
                // only the end-break, which browsers use as the beforeinput target.
                const line = ownerDocument.createElement('c-line');
                line.appendChild(endBreak);
                container.appendChild(line);
            }
            else {
                container.append(previous, endBreak);
            }
            host.appendChild(container);
            ownerDocument.body.appendChild(host);

            const insert = vi.fn().mockName('insert');
            const rerender = vi.fn().mockName('rerender');
            const setInlineRange = vi.fn().mockName('setInlineRange');
            const block = Object.create(EditableBlockComponent.prototype);
            Object.defineProperties(block, {
                id: { value: 'p1' },
                flavour: { value: 'paragraph' },
                nodeType: { value: BlockNodeType.editable },
                hostElement: { value: host },
                containerElement: { value: container },
                textLength: { value: 4 },
                parentId: { value: null },
                childrenIds: { value: [] },
                yText: { value: { insert } },
                runtime: { value: { mapper: { domPointToModelPoint: vi.fn().mockName('domPointToModelPoint').mockReturnValue(4) } } },
                rerender: { value: rerender },
                setInlineRange: { value: setInlineRange },
            });
            const selection = {
                value: null,
                setCursorAt: vi.fn().mockName('setCursorAt'),
                blur: vi.fn().mockName('blur'),
            };
            const doc = {
                event: eventStub(),
                selection,
                getBlockById: vi.fn().mockName('getBlockById').mockReturnValue(block),
                isEditable: vi.fn().mockName('isEditable').mockReturnValue(true),
                crud: { transact: vi.fn().mockName('transact').mockImplementation((callback: () => void) => callback()) },
            };
            const preventDefault = vi.fn().mockName('preventDefault');
            const event = {
                target: endBreak,
                inputType: 'insertText',
                data: 'x',
                isComposing: false,
                defaultPrevented: false,
                getTargetRanges: () => [new StaticRange({
                        startContainer: endBreak,
                        startOffset: 0,
                        endContainer: endBreak,
                        endOffset: 0,
                    })],
                preventDefault,
            };
            const transformer = new InputTransformer(doc as any) as any;

            try {
                transformer['_handleBeforeInput']({ get: () => ({ event }) } as any);

                const materialized = endBreak.previousElementSibling as HTMLElement;
                expect(materialized.localName).toBe(INLINE_ELEMENT_TAG);
                if (previousKind === 'editable-text')
                    expect(materialized).toBe(previous);
                else
                    expect(materialized).not.toBe(previous);
                expect(materialized.ownerDocument).toBe(ownerDocument);
                expect(materialized.textContent).toBe(previousKind === 'editable-text' ? 'basex' : 'x');
                expect(insert).toHaveBeenCalledWith(4, 'x');
                expect(rerender).toHaveBeenCalled();
                expect(setInlineRange).toHaveBeenCalledWith(5);
            }
            finally {
                iframe.remove();
            }
        });
    }

    it('materializes a selected-to-text IME range without blurring the composition target', () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const selectedBlock = {
            id: 'callout-1',
            flavour: 'callout',
        };
        const textBlock = {
            id: 'paragraph-1',
            flavour: 'paragraph',
            textLength: 120,
            textDeltas: vi.fn().mockName('textDeltas'),
            replaceText: vi.fn().mockName('replaceText'),
        };
        const selection = new BlockSelection({ blockId: selectedBlock.id, type: 'selected', block: selectedBlock } as any, { blockId: textBlock.id, type: 'text', offset: 89, block: textBlock } as any, 'root', id => id === selectedBlock.id ? selectedBlock as any : textBlock as any, () => Node.DOCUMENT_POSITION_FOLLOWING);
        const captureSelectionBeforeChange = vi.fn().mockName('captureSelectionBeforeChange');
        const blur = vi.fn().mockName('blur');
        const replay = vi.fn().mockName('replay');
        const transact = vi.fn().mockName('transact').mockImplementation((cb: () => void) => cb());
        const doc = {
            event: eventStub(),
            selection: {
                value: selection,
                blur,
                replay,
                setCursorAt: vi.fn().mockName('setCursorAt'),
            },
            crud: {
                undoManager: { captureSelectionBeforeChange },
                transact,
                deleteBlocks: vi.fn().mockName('deleteBlocks'),
                deleteBlockById: vi.fn().mockName('deleteBlockById'),
            },
            queryBlocksThroughPathDeeply: vi.fn().mockName('queryBlocksThroughPathDeeply').mockReturnValue([
                { parent: 'root', index: 1, length: 1 },
            ]),
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => id === selectedBlock.id ? selectedBlock : textBlock),
            isEditable: vi.fn().mockName('isEditable').mockImplementation((block: any) => block?.flavour === 'paragraph'),
        };
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer.compositionSession, 'start').mockReturnValue(undefined);

        const result = transformer['_handleCompositionStart']({
            preventDefault,
            has: () => false,
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(captureSelectionBeforeChange).toHaveBeenCalled();
        expect(replay).toHaveBeenCalledWith({
            anchor: { blockId: textBlock.id, type: 'text', offset: 0 },
            head: { blockId: textBlock.id, type: 'text', offset: 0 },
            commonParent: textBlock.id,
        });
        expect(blur).not.toHaveBeenCalled();
        expect(vi.mocked(captureSelectionBeforeChange).mock.invocationCallOrder.at(-1)!)
            .toBeLessThan(vi.mocked(replay).mock.invocationCallOrder.at(-1)!);
        expect(vi.mocked(replay).mock.invocationCallOrder.at(-1)!)
            .toBeLessThan(vi.mocked(transact).mock.invocationCallOrder.at(-1)!);
        expect(doc.crud.deleteBlocks).toHaveBeenCalledWith('root', 1, 1);
        expect(doc.crud.deleteBlockById).toHaveBeenCalledWith(selectedBlock.id);
        expect(textBlock.replaceText).toHaveBeenCalledWith(0, 89, null, undefined);
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(textBlock as any, 0);
        expect(transformer.compositionSession.start).toHaveBeenCalledWith(textBlock, 0);
    });

    it('materializes a cross-block text IME range across a container block', () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const root = { id: 'root', flavour: 'root' };
        const upperText = {
            id: 'upper',
            flavour: 'paragraph',
            textLength: 5,
            textDeltas: vi.fn().mockName('upperTextDeltas').mockReturnValue([{ insert: 'UPPER' }]),
            yText: {
                length: 5,
                delete: vi.fn().mockName('upperDelete'),
                applyDelta: vi.fn().mockName('upperApplyDelta'),
            },
            rerender: vi.fn().mockName('upperRerender'),
        };
        const callout = {
            id: 'callout-1',
            flavour: 'callout',
        };
        const lowerText = {
            id: 'lower',
            flavour: 'paragraph',
            textLength: 16,
            textDeltas: vi.fn().mockName('lowerTextDeltas').mockReturnValue([{ insert: 'abcdefghijklmnop' }]),
            yText: {
                delete: vi.fn().mockName('lowerDelete'),
            },
        };
        const blocks: Record<string, any> = {
            root,
            upper: upperText,
            'callout-1': callout,
            lower: lowerText,
        };
        const selection = new BlockSelection({ blockId: lowerText.id, type: 'text', offset: 11, block: lowerText } as any, { blockId: upperText.id, type: 'text', offset: 0, block: upperText } as any, root.id, id => blocks[id], (a, b) => {
            const order = ['upper', 'callout-1', 'lower'];
            return order.indexOf(a) < order.indexOf(b)
                ? Node.DOCUMENT_POSITION_FOLLOWING
                : Node.DOCUMENT_POSITION_PRECEDING;
        });
        const captureSelectionBeforeChange = vi.fn().mockName('captureSelectionBeforeChange');
        const replay = vi.fn().mockName('replay');
        const transact = vi.fn().mockName('transact').mockImplementation((cb: () => void) => cb());
        const doc = {
            event: eventStub(),
            selection: {
                value: selection,
                blur: vi.fn().mockName('blur'),
                replay,
                setCursorAt: vi.fn().mockName('setCursorAt'),
            },
            crud: {
                undoManager: { captureSelectionBeforeChange },
                transact,
                deleteBlocks: vi.fn().mockName('deleteBlocks'),
                deleteBlockById: vi.fn().mockName('deleteBlockById'),
            },
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => blocks[id]),
            isEditable: vi.fn().mockName('isEditable').mockImplementation((block: any) => block?.flavour === 'paragraph'),
            queryBlocksThroughPathDeeply: vi.fn().mockName('queryBlocksThroughPathDeeply').mockReturnValue([
                { parent: root.id, index: 1, length: 1 },
            ]),
        };
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer.compositionSession, 'start').mockReturnValue(undefined);

        const result = transformer['_handleCompositionStart']({
            preventDefault,
            has: () => false,
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(captureSelectionBeforeChange).toHaveBeenCalled();
        expect(replay).toHaveBeenCalledWith({
            anchor: { blockId: upperText.id, type: 'text', offset: 0 },
            head: { blockId: upperText.id, type: 'text', offset: 0 },
            commonParent: upperText.id,
        });
        expect(vi.mocked(captureSelectionBeforeChange).mock.invocationCallOrder.at(-1)!)
            .toBeLessThan(vi.mocked(replay).mock.invocationCallOrder.at(-1)!);
        expect(vi.mocked(replay).mock.invocationCallOrder.at(-1)!)
            .toBeLessThan(vi.mocked(transact).mock.invocationCallOrder.at(-1)!);
        expect(doc.crud.deleteBlocks).toHaveBeenCalledWith(root.id, 1, 1);
        expect(upperText.yText.delete).toHaveBeenCalledWith(0, 5);
        expect(doc.crud.deleteBlockById).toHaveBeenCalledWith(lowerText.id);
        expect(upperText.yText.applyDelta).toHaveBeenCalled();
        expect(upperText.rerender).toHaveBeenCalled();
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(upperText as any, 0);
        expect(transformer.compositionSession.start).toHaveBeenCalledWith(upperText, 0);
    });

    it('materializes a mixed boundary-to-text IME range without blurring', () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const { doc, transformer, callout, paragraph } = createMixedBoundaryEditingHarness();
        vi.spyOn(transformer.compositionSession, 'start').mockReturnValue(undefined);

        const result = transformer['_handleCompositionStart']({
            preventDefault,
            has: () => false,
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.undoManager.captureSelectionBeforeChange).toHaveBeenCalled();
        expect(doc.crud.deleteBlockById).toHaveBeenCalledWith(callout.id);
        expect(paragraph.replaceText).toHaveBeenCalledWith(0, 11, null, undefined);
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(paragraph, 0);
        expect(doc.selection.blur).not.toHaveBeenCalled();
        expect(transformer.compositionSession.start).toHaveBeenCalledWith(paragraph, 0);
    });

    it('materializes a mixed text-to-boundary IME range without blurring', () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const { doc, transformer, callout, paragraph } = createMixedTextBoundaryEditingHarness();
        vi.spyOn(transformer.compositionSession, 'start').mockReturnValue(undefined);

        const result = transformer['_handleCompositionStart']({
            preventDefault,
            has: () => false,
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.undoManager.captureSelectionBeforeChange).toHaveBeenCalled();
        expect(doc.selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: paragraph.id, type: 'text', offset: 11 },
            head: { blockId: paragraph.id, type: 'text', offset: 11 },
            commonParent: paragraph.id,
        });
        expect(paragraph.yText.delete).toHaveBeenCalledWith(11, 5);
        expect(paragraph.yText.insert).not.toHaveBeenCalled();
        expect(doc.crud.deleteBlockById).toHaveBeenCalledWith(callout.id);
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(paragraph, 11);
        expect(doc.selection.blur).not.toHaveBeenCalled();
        expect(transformer.compositionSession.start).toHaveBeenCalledWith(paragraph, 11);
    });

    it('ignores compositionEnd when compositionStart was not accepted', () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const transformer = new InputTransformer({ event: eventStub() } as any) as any;

        transformer['_handleCompositionEnd']({
            getDefaultEvent: () => ({ preventDefault }),
        } as any);

        expect(preventDefault).toHaveBeenCalled();
    });

    it('falls back to keydown insertion when selection starts with a selected block', () => {
        const selection = {
            collapsed: false,
            commonParent: 'root',
            start: { type: 'selected', blockId: 'void-1' },
            end: { type: 'text', blockId: 'paragraph-1', offset: 3 }
        };
        const { doc, transformer, blocks } = createTransformer(selection);
        const preventDefault = vi.fn().mockName('preventDefault');

        const result = transformer['_handleSelectedStartPrintableFallback']({
            getDefaultEvent: () => ({
                key: 'a',
                metaKey: false,
                ctrlKey: false,
                altKey: false,
                preventDefault
            })
        });

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.deleteBlockById).toHaveBeenCalledWith('void-1');
        expect(blocks['paragraph-1'].replaceText).toHaveBeenCalledWith(0, 3, 'a', undefined);
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(blocks['paragraph-1'], 1);
    });

    it('isolates an absolute object selection from printable input, Enter and IME', async () => {
        const shape = {
            id: 'shape-absolute',
            flavour: 'shape',
            nodeType: BlockNodeType.block,
            parentId: 'placement-layout',
            props: { position: "20 40" },
            childrenIds: [],
        };
        const selection = new BlockSelection({ blockId: shape.id, type: 'selected', block: shape } as any, { blockId: shape.id, type: 'selected', block: shape } as any, shape.id, () => shape as any, () => 0);
        const preventPrintable = vi.fn().mockName('preventPrintable');
        const preventEnter = vi.fn().mockName('preventEnter');
        const preventComposition = vi.fn().mockName('preventComposition');
        const doc = {
            event: eventStub(),
            selection: {
                value: selection,
                recalculate: vi.fn().mockName('recalculate').mockReturnValue({ value: selection }),
                blur: vi.fn().mockName('blur'),
            },
            placement: {
                isAbsoluteObjectSelection: vi.fn().mockName('isAbsoluteObjectSelection').mockReturnValue(true),
            },
            getBlockById: () => shape,
        };
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer.compositionSession, 'start').mockReturnValue(undefined);
        vi.spyOn(transformer, '_planSelectionEdit');

        const printableResult = transformer['_handleSelectedStartPrintableFallback']({
            getDefaultEvent: () => ({
                key: 'a',
                metaKey: false,
                ctrlKey: false,
                altKey: false,
                preventDefault: preventPrintable,
            }),
        });
        const enterResult = await transformer['_handlerEnter']({
            preventDefault: preventEnter,
            get: () => ({ selection, raw: { shiftKey: false, ctrlKey: false } }),
        } as any);
        const compositionResult = transformer['_handleCompositionStart']({
            preventDefault: preventComposition,
            has: () => false,
        } as any);

        expect(printableResult).toBe(true);
        expect(enterResult).toBe(true);
        expect(compositionResult).toBe(true);
        expect(preventPrintable).toHaveBeenCalled();
        expect(preventEnter).toHaveBeenCalled();
        expect(preventComposition).toHaveBeenCalled();
        expect(transformer['_planSelectionEdit']).not.toHaveBeenCalled();
        expect(transformer.compositionSession.start).not.toHaveBeenCalled();
        expect(doc.selection.blur).not.toHaveBeenCalled();
    });

    it('keeps ordinary text keydown and delete fallback off the structural planner hot path', () => {
        const block = { id: 'paragraph-1', flavour: 'paragraph', textLength: 5 };
        const selection = new BlockSelection({ blockId: block.id, type: 'text', offset: 2, block } as any, { blockId: block.id, type: 'text', offset: 2, block } as any, block.id, () => block as any, () => 0);
        const doc = {
            event: eventStub(),
            selection: { value: selection },
        };
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer, '_planSelectionEdit');

        const keydownResult = transformer['_handleSelectedStartPrintableFallback']({
            getDefaultEvent: () => ({
                key: 'a',
                metaKey: false,
                ctrlKey: false,
                altKey: false,
            }),
        });
        const deleteResult = transformer['_handleModelDeleteSelection'](selection, 'after');

        expect(keydownResult).toBeUndefined();
        expect(deleteResult).toBeNull();
        expect(transformer['_planSelectionEdit']).not.toHaveBeenCalled();
    });

    // The `commonParent !== rootId` gate was intentionally removed in 551b10c
    // ("fix: 带selected选区2"), so the keydown fallback now fires for selected-start
    // ranges regardless of their common parent (e.g. inside columns).
    it('falls back on keydown for non-root selected block ranges', () => {
        const selection = {
            collapsed: false,
            commonParent: 'columns-1',
            start: { type: 'selected', blockId: 'image-1' },
            end: { type: 'text', blockId: 'paragraph-1', offset: 3 }
        };
        const { doc, transformer, blocks } = createTransformer(selection);
        const preventDefault = vi.fn().mockName('preventDefault');

        const result = transformer['_handleSelectedStartPrintableFallback']({
            getDefaultEvent: () => ({
                key: 'a',
                metaKey: false,
                ctrlKey: false,
                altKey: false,
                preventDefault
            })
        });

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.deleteBlockById).toHaveBeenCalledWith('image-1');
        expect(blocks['paragraph-1'].replaceText).toHaveBeenCalledWith(0, 3, 'a', undefined);
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(blocks['paragraph-1'], 1);
    });

    it('falls back on keydown when a range ends with a selected block', () => {
        const selection = {
            collapsed: false,
            commonParent: 'root',
            start: { type: 'text', blockId: 'paragraph-1', offset: 2 },
            end: { type: 'selected', blockId: 'image-1' }
        };
        const { doc, transformer, blocks } = createTransformer(selection);
        const preventDefault = vi.fn().mockName('preventDefault');

        const result = transformer['_handleSelectedStartPrintableFallback']({
            getDefaultEvent: () => ({
                key: 'a',
                metaKey: false,
                ctrlKey: false,
                altKey: false,
                preventDefault
            })
        });

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(blocks['paragraph-1'].yText.delete).toHaveBeenCalledWith(2, 3);
        expect(blocks['paragraph-1'].yText.insert).toHaveBeenCalledWith(2, 'a', undefined);
        expect(doc.crud.deleteBlockById).toHaveBeenCalledWith('image-1');
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(blocks['paragraph-1'], 3);
    });
});

describe('InputTransformer readonly preflight', () => {
    it('aborts native IME composition when its write footprint is readonly', () => {
        const readonlyError = new BlockReadonlyError({
            operation: BlockReadonlyOperation.Replace,
            blockIds: ['locked'],
            source: { kind: 'self', blockId: 'locked' },
        });
        const blur = vi.fn().mockName('blur');
        const preventDefault = vi.fn().mockName('preventDefault');
        const doc = {
            event: eventStub(),
            readonlyManager: {
                assertTextWritable: vi.fn().mockName('assertTextWritable').mockImplementation(() => {
                    throw readonlyError;
                }),
                assertRemovable: vi.fn().mockName('assertRemovable'),
                assertInsertable: vi.fn().mockName('assertInsertable'),
            },
            selection: {
                value: {
                    start: { type: 'text', blockId: 'locked', offset: 1 },
                    end: { type: 'text', blockId: 'locked', offset: 1 },
                },
                blur,
            },
        };
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer, '_planSelectionEdit').mockReturnValue({
            kind: 'text-cursor',
            blockId: 'locked',
            offset: 1,
        });

        const result = transformer['_handleCompositionStart']({
            preventDefault,
            has: () => false,
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(blur).toHaveBeenCalled();
        expect(transformer.compositionSession.isIdle).toBe(true);
        expect(transformer.compositionSession.consumeAbort()).toBe(true);
    });

    it('consumes readonly text-range deletion keys before native browser behavior', () => {
        const readonlyError = new BlockReadonlyError({
            operation: BlockReadonlyOperation.Delete,
            blockIds: ['locked'],
            source: { kind: 'self', blockId: 'locked' },
        });
        const selection = {
            collapsed: false,
            isInSameBlock: true,
            start: { type: 'text', blockId: 'locked', offset: 0 },
            end: { type: 'text', blockId: 'locked', offset: 4 },
        };
        const plan = {
            kind: 'range',
            start: { kind: 'text', blockId: 'locked', from: 0, to: 4 },
            insertAt: { blockId: 'locked', offset: 0 },
            stabilizeAt: { blockId: 'locked', offset: 0 },
            tailMode: 'merge',
        };
        const readonlyManager = {
            isSelectionReadonly: vi.fn().mockName('isSelectionReadonly').mockReturnValue(true),
        };
        const transformer = new InputTransformer({
            event: eventStub(),
            isReadonly: false,
            readonlyManager,
        } as any) as any;
        vi.spyOn(transformer, '_planSelectionEdit').mockReturnValue(plan);
        vi.spyOn(transformer, '_assertPlanWritable').mockImplementation(() => {
            throw readonlyError;
        });
        const preventDefault = vi.fn().mockName('preventDefault');
        const context = {
            get: () => ({ selection }),
            preventDefault,
        };

        expect(transformer['_handleBackspace'](context as any)).toBe(true);
        expect(transformer['_handleDelete'](context as any)).toBe(true);
        expect(preventDefault).toHaveBeenCalledTimes(2);
        expect(readonlyManager.isSelectionReadonly).toHaveBeenCalledTimes(2);
        expect(vi.mocked(transformer['_assertPlanWritable']).mock.calls).toEqual([
            [plan, BlockReadonlyOperation.Delete],
            [plan, BlockReadonlyOperation.Delete],
        ]);
    });

    it('rejects the complete model footprint before mutation and preserves selection', () => {
        const children: Record<string, string[]> = {
            root: ['start', 'middle', 'end'],
        };
        const parents: Record<string, string | null> = {
            root: null,
            start: 'root',
            middle: 'root',
            end: 'root',
        };
        const readonlyError = new BlockReadonlyError({
            operation: BlockReadonlyOperation.Replace,
            blockIds: ['middle'],
            source: { kind: 'self', blockId: 'middle' },
        });
        const readonlyManager = {
            assertTextWritable: vi.fn().mockName('assertTextWritable'),
            assertRemovable: vi.fn().mockName('assertRemovable').mockImplementation(() => {
                throw readonlyError;
            }),
            assertInsertable: vi.fn().mockName('assertInsertable'),
        };
        const blur = vi.fn().mockName('blur');
        const transformer = new InputTransformer({
            event: eventStub(),
            readonlyManager,
            model: {
                exists: (id: string) => Object.prototype.hasOwnProperty.call(parents, id),
                getParentId: (id: string) => parents[id],
                getChildrenIds: (id: string) => children[id] ?? [],
                getTextLength: () => 10,
            },
            selection: { blur },
        } as any) as any;
        const preventDefault = vi.fn().mockName('preventDefault');
        const plan = {
            kind: 'range',
            start: { kind: 'text', blockId: 'start', from: 2, to: 10 },
            end: { kind: 'text', blockId: 'end', from: 0, to: 3 },
            insertAt: { blockId: 'start', offset: 2 },
            stabilizeAt: { blockId: 'start', offset: 2 },
            tailMode: 'merge',
        };

        expect(transformer['_tryAssertInputPlan']({ preventDefault }, plan, BlockReadonlyOperation.Replace)).toBe(false);
        expect(vi.mocked(readonlyManager.assertTextWritable).mock.calls).toEqual([
            ['start', BlockReadonlyOperation.Replace, 'input'],
            ['end', BlockReadonlyOperation.Replace, 'input'],
        ]);
        expect(readonlyManager.assertRemovable).toHaveBeenCalledWith(['middle', 'end'], BlockReadonlyOperation.Replace, 'input');
        expect(preventDefault).toHaveBeenCalled();
        expect(blur).not.toHaveBeenCalled();
    });
});

describe('InputTransformer typed-over-selection format inheritance', () => {
    // Builds a beforeInput context for a non-composing `insertText`.
    const makeContext = (data: string) => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const event = {
            target: null,
            inputType: 'insertText',
            data,
            isComposing: false,
            defaultPrevented: false,
            getTargetRanges: () => [{}],
            preventDefault
        };
        return {
            preventDefault,
            context: { get: () => ({ event }) } as any
        };
    };

    const createCrossColumnTextRangeHarness = (throughPath: any[] = []) => {
        const leftDelete = vi.fn().mockName('leftDelete');
        const leftInsert = vi.fn().mockName('leftInsert');
        const leftApplyDelta = vi.fn().mockName('leftApplyDelta');
        const rightDelete = vi.fn().mockName('rightDelete');
        const columns = setSelectionScope({ id: 'columns-1', flavour: 'columns' }, 'columns');
        const leftColumn = {
            id: 'column-left',
            flavour: 'column',
            parentBlock: columns,
            parentId: columns.id,
            childrenIds: ['left-p', 'left-tail-a', 'left-tail-b'],
        };
        const middleColumn = {
            id: 'column-middle',
            flavour: 'column',
            parentBlock: columns,
            parentId: columns.id,
            childrenIds: ['middle-p'],
        };
        const rightColumn = {
            id: 'column-right',
            flavour: 'column',
            parentBlock: columns,
            parentId: columns.id,
            childrenIds: ['right-prefix', 'right-p'],
        };
        const leftBlock = {
            id: 'left-p',
            blockId: 'left-p',
            flavour: 'paragraph',
            textLength: 8,
            parentBlock: leftColumn,
            parentId: leftColumn.id,
            textDeltas: () => [{ insert: 'ABCDEFGH' }],
            yText: { insert: leftInsert, delete: leftDelete, length: 8 },
            applyDeltaOperations: leftApplyDelta,
        };
        const rightBlock = {
            id: 'right-p',
            blockId: 'right-p',
            flavour: 'paragraph',
            textLength: 10,
            parentBlock: rightColumn,
            parentId: rightColumn.id,
            textDeltas: () => [{ insert: '0123456789' }],
            yText: { delete: rightDelete },
        };
        const blocks: Record<string, any> = {
            'columns-1': columns,
            'column-left': leftColumn,
            'column-middle': middleColumn,
            'column-right': rightColumn,
            'left-p': leftBlock,
            'left-tail-a': { id: 'left-tail-a', flavour: 'paragraph' },
            'left-tail-b': { id: 'left-tail-b', flavour: 'paragraph' },
            'middle-p': { id: 'middle-p', flavour: 'paragraph' },
            'right-prefix': { id: 'right-prefix', flavour: 'paragraph' },
            'right-p': rightBlock,
        };
        const order = ['left-p', 'left-tail-a', 'left-tail-b', 'column-middle', 'right-prefix', 'right-p'];
        const selection = new BlockSelection({ blockId: leftBlock.id, type: 'text', offset: 3, block: leftBlock } as any, { blockId: rightBlock.id, type: 'text', offset: 4, block: rightBlock } as any, columns.id, id => blocks[id], (a, b) => {
            const aIndex = order.indexOf(a);
            const bIndex = order.indexOf(b);
            if (aIndex < bIndex)
                return Node.DOCUMENT_POSITION_FOLLOWING;
            if (aIndex > bIndex)
                return Node.DOCUMENT_POSITION_PRECEDING;
            return 0;
        });
        const captureSelectionBeforeChange = vi.fn().mockName('captureSelectionBeforeChange');
        const transact = vi.fn().mockName('transact').mockImplementation((cb: () => void) => cb());
        const doc = {
            event: eventStub(),
            selection: {
                value: selection,
                replay: vi.fn().mockName('replay'),
                setSelection: vi.fn().mockName('setSelection'),
                setCursorAt: vi.fn().mockName('setCursorAt'),
                recalculate: vi.fn().mockName('recalculate'),
                blur: vi.fn().mockName('blur'),
            },
            crud: {
                undoManager: {
                    captureSelectionBeforeChange,
                    beginCaptureGroup: vi.fn().mockName('beginCaptureGroup'),
                    endCaptureGroup: vi.fn().mockName('endCaptureGroup'),
                },
                transact,
                deleteBlocks: vi.fn().mockName('deleteBlocks'),
                deleteBlockById: vi.fn().mockName('deleteBlockById'),
            },
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => blocks[id]),
            isEditable: vi.fn().mockName('isEditable').mockImplementation((block: any) => block?.flavour === 'paragraph'),
            queryBlocksThroughPathDeeply: vi.fn().mockName('queryBlocksThroughPathDeeply').mockReturnValue(throughPath),
        };
        return {
            doc,
            transformer: new InputTransformer(doc as any) as any,
            selection,
            leftBlock,
            rightBlock,
            leftDelete,
            leftInsert,
            leftApplyDelta,
            rightDelete,
            captureSelectionBeforeChange,
            transact,
        };
    };

    it('_inheritedReplaceAttrs returns common attrs of a uniformly formatted range', () => {
        const transformer = new InputTransformer({ event: eventStub() } as any) as any;
        const block = {
            textDeltas: () => [{ insert: 'ABCDE', attributes: { 'a:bold': true } }]
        };
        // select "BC" in the middle of the bold run
        expect(transformer['_inheritedReplaceAttrs'](block, 1, 2)).toEqual({ 'a:bold': true });
    });

    it('_inheritedReplaceAttrs returns undefined for mixed or empty ranges', () => {
        const transformer = new InputTransformer({ event: eventStub() } as any) as any;
        const block = {
            textDeltas: () => [
                { insert: 'A', attributes: { 'a:bold': true } },
                { insert: 'B' }
            ]
        };
        // mixed (bold + plain) => no common attrs
        expect(transformer['_inheritedReplaceAttrs'](block, 0, 2)).toBeUndefined();
        // zero-length range => nothing to inherit
        expect(transformer['_inheritedReplaceAttrs'](block, 0, 0)).toBeUndefined();
        // single bold char => inherits bold
        expect(transformer['_inheritedReplaceAttrs'](block, 0, 1)).toEqual({ 'a:bold': true });
    });

    it('carries the selected range format when typing over a same-block range', () => {
        const insert = vi.fn().mockName('insert');
        const del = vi.fn().mockName('delete');
        const block = {
            id: 'p1',
            flavour: 'paragraph',
            textLength: 5,
            textDeltas: () => [{ insert: 'ABCDE', attributes: { 'a:bold': true } }],
            yText: { insert, delete: del, length: 5 },
        };
        const endpoints = {
            start: { blockId: block.id, type: 'text', offset: 1, block },
            end: { blockId: block.id, type: 'text', offset: 3, block },
        };

        const setCursorAt = vi.fn().mockName('setCursorAt');
        const doc = {
            event: eventStub(),
            getBlockById: vi.fn().mockName('getBlockById').mockReturnValue(block),
            isEditable: vi.fn().mockName('isEditable').mockReturnValue(true),
            selection: {
                value: null,
                setCursorAt,
                blur: vi.fn().mockName('blur'),
            },
            crud: {
                undoManager: { captureSelectionBeforeChange: vi.fn().mockName('cap') },
                transact: vi.fn().mockName('transact').mockImplementation((cb: () => void) => cb()),
            },
        };
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer.compositionSession, 'updateAnchorFromInputEvent').mockReturnValue(undefined);
        vi.spyOn(transformer, '_resolveBeforeInputRange').mockReturnValue(endpoints);

        const { context } = makeContext('X');
        transformer['_handleBeforeInput'](context);

        expect(del).toHaveBeenCalledWith(1, 2);
        expect(insert).toHaveBeenCalledWith(1, 'X', { 'a:bold': true });
        expect(setCursorAt).toHaveBeenCalledWith(block, 2);
    });

    it('carries the from-block range format when typing over a cross-block range', () => {
        const insert = vi.fn().mockName('insert');
        const del = vi.fn().mockName('delete');
        const fromBlock = {
            id: 'b1',
            textLength: 5,
            textDeltas: () => [{ insert: 'HELLO', attributes: { 'a:italic': true } }],
            yText: { insert, delete: del, length: 5 }
        };
        const toBlock = {
            id: 'b2',
            textLength: 3,
            textDeltas: () => [{ insert: 'XYZ' }],
            yText: { insert: vi.fn().mockName('toInsert'), delete: vi.fn().mockName('toDelete') }
        };
        const plan = {
            kind: 'range',
            start: { kind: 'text', blockId: 'b1', from: 2, to: 5 },
            end: { kind: 'text', blockId: 'b2', from: 0, to: 3 },
            insertAt: { blockId: 'b1', offset: 2 },
            stabilizeAt: { blockId: 'b1', offset: 2 },
            tailMode: 'merge',
        };

        const doc = {
            event: eventStub(),
            getBlockById: (id: string) => id === 'b1' ? fromBlock : toBlock,
            isEditable: () => true,
            selection: {
                replay: vi.fn().mockName('replay'),
                blur: vi.fn().mockName('blur'),
            },
            crud: {
                undoManager: { captureSelectionBeforeChange: vi.fn().mockName('cap') },
                transact: (cb: () => void) => cb(),
                deleteBlockById: vi.fn().mockName('deleteBlockById')
            },
            queryBlocksThroughPathDeeply: () => []
        };
        const transformer = new InputTransformer(doc as any) as any;
        transformer['_replacePlannedRange'](plan, 'Z', true);

        expect(del).toHaveBeenCalledWith(2, 3);
        expect(insert).toHaveBeenCalledWith(2, 'Z', { 'a:italic': true });
    });

    it('does not append the end block tail when replacing a cross-column text range', () => {
        const { doc, transformer, selection, leftDelete, leftInsert, leftApplyDelta, rightDelete, } = createCrossColumnTextRangeHarness();

        const plan = transformer['_planSelectionEdit'](selection);
        expect(plan.kind).toBe('range');
        transformer['_replacePlannedRange'](plan, 'Z', true);

        expect(leftDelete).toHaveBeenCalledWith(3, 5);
        expect(leftInsert).toHaveBeenCalledWith(3, 'Z', undefined);
        expect(rightDelete).toHaveBeenCalledWith(0, 4);
        expect(leftApplyDelta).not.toHaveBeenCalled();
        expect(doc.crud.deleteBlockById).not.toHaveBeenCalled();
    });

    it('executes a cross-container replacement normally without a Diff while tracking', () => {
        const { doc, transformer, selection, leftDelete, leftInsert, rightDelete, } = createCrossColumnTextRangeHarness();
        let bypassDepth = 0;
        const runWithoutTracking = vi.fn().mockName('runWithoutTracking').mockImplementation((callback: () => unknown) => {
            bypassDepth += 1;
            try {
                return callback();
            }
            finally {
                bypassDepth -= 1;
            }
        });
        const revisions = {
            get isTracking() {
                return bypassDepth === 0;
            },
            runWithoutTracking,
            deleteText: vi.fn().mockName('revision.deleteText'),
            insertText: vi.fn().mockName('revision.insertText'),
            recordBoundary: vi.fn().mockName('revision.recordBoundary'),
        };
        (doc as any).revisions = revisions;

        const plan = transformer['_planSelectionEdit'](selection);
        expect(plan.kind).toBe('range');
        expect(transformer['_replacePlannedRange'](plan, 'Z', true)).toBe(true);

        expect(runWithoutTracking).toHaveBeenCalledTimes(1);
        expect(leftDelete).toHaveBeenCalledWith(3, 5);
        expect(leftInsert).toHaveBeenCalledWith(3, 'Z', undefined);
        expect(rightDelete).toHaveBeenCalledWith(0, 4);
        expect(revisions.deleteText).not.toHaveBeenCalled();
        expect(revisions.insertText).not.toHaveBeenCalled();
        expect(revisions.recordBoundary).not.toHaveBeenCalled();
    });

    it('executes a model range without reading block refs from selection endpoints', () => {
        const { transformer, selection, leftDelete, leftInsert, rightDelete, } = createCrossColumnTextRangeHarness();
        const lazyPoint = (blockId: string, offset: number) => {
            const value = { blockId, type: 'text', offset } as any;
            Object.defineProperty(value, 'block', {
                get: () => {
                    throw new Error('selection endpoint block ref must not drive input execution');
                },
            });
            return value;
        };
        const modelSelection = new BlockSelection(lazyPoint(selection.start.blockId, 3), lazyPoint(selection.end.blockId, 4), selection.commonParent, (id: string) => (transformer.doc as any).getBlockById(id), () => Node.DOCUMENT_POSITION_FOLLOWING);

        expect(() => {
            const plan = transformer['_planSelectionEdit'](modelSelection);
            expect(plan.kind).toBe('range');
            transformer['_replacePlannedRange'](plan, 'Z', true);
        }).not.toThrow();
        expect(leftDelete).toHaveBeenCalledWith(3, 5);
        expect(leftInsert).toHaveBeenCalledWith(3, 'Z', undefined);
        expect(rightDelete).toHaveBeenCalledWith(0, 4);
    });

    it('routes deleteByRange through the model plan', () => {
        const { transformer, selection, leftDelete, rightDelete, } = createCrossColumnTextRangeHarness();

        expect(transformer.deleteByRange(selection)).toBe(true);
        expect(leftDelete).toHaveBeenCalledWith(3, 5);
        expect(rightDelete).toHaveBeenCalledWith(0, 4);
    });

    it('routes Enter over a cross-column text selection through the model plan', async () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const { doc, transformer, selection, leftBlock, leftDelete, rightDelete, } = createCrossColumnTextRangeHarness();

        const result = await transformer['_handlerEnter']({
            preventDefault,
            get: () => ({ selection, raw: { shiftKey: false, ctrlKey: false } }),
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(leftDelete).toHaveBeenCalledWith(3, 5);
        expect(rightDelete).toHaveBeenCalledWith(0, 4);
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(leftBlock, 3);
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
        expect(doc.selection.blur).not.toHaveBeenCalled();
    });

    it('adjusts a zero-space delete to the preceding model character', () => {
        const transformer = new InputTransformer({ event: eventStub() } as any) as any;

        expect(transformer['_adjustZeroSpaceDeletePlan']({
            kind: 'text-cursor',
            blockId: 'p1',
            offset: 3,
        })).toEqual({
            kind: 'range',
            start: { kind: 'text', blockId: 'p1', from: 2, to: 3 },
            end: null,
            insertAt: { blockId: 'p1', offset: 2 },
            stabilizeAt: null,
            tailMode: 'merge',
        });
    });

    describe('canonical line Backspace target ranges', () => {
        function createHarness(options: {
            flat?: boolean;
            hiddenLf?: boolean;
        } = {}) {
            const host = document.createElement('div');
            host.dataset['blockId'] = 'code1';
            host.dataset['nodeType'] = BlockNodeType.editable;
            const container = document.createElement('div');
            container.className = 'edit-container';
            host.appendChild(container);
            const scrollBlot = new ScrollBlot(container, new Map(), options.flat ? undefined : { lineContainerTag: 'c-line' });
            scrollBlot.build([
                { insert: 'a' },
                { insert: '\n', attributes: options.hiddenLf ? { 's:display': 'none' } : undefined },
                { insert: 'bc' },
            ]);
            const mapper = new InlinePositionMapper();
            mapper.setScrollBlot(scrollBlot);
            const previous = scrollBlot.leaves[1] as TextBlot;
            const next = scrollBlot.leaves[2] as TextBlot;
            const block = Object.create(EditableBlockComponent.prototype);
            Object.defineProperties(block, {
                id: { value: 'code1' },
                flavour: { value: options.flat ? 'paragraph' : 'code' },
                nodeType: { value: BlockNodeType.editable },
                hostElement: { value: host },
                containerElement: { value: container },
                textLength: { value: 4 },
                parentId: { value: null },
                runtime: { value: { scrollBlot, mapper } },
            });
            const transformer = new InputTransformer({
                event: eventStub(),
                getBlockById: () => block,
                isEditable: () => true,
                selection: { value: null, blur: vi.fn().mockName('blur') },
            } as any) as any;
            const range = new StaticRange({
                startContainer: previous.textNode, startOffset: 1,
                endContainer: next.textNode, endOffset: 0,
            });
            const plan = { kind: 'text-cursor', blockId: 'code1', offset: 2 };
            const event = {
                inputType: 'deleteContentBackward',
                isComposing: false,
                getTargetRanges: () => [range],
                preventDefault: vi.fn().mockName('preventDefault'),
            };
            return { transformer, container, scrollBlot, previous, next, plan, event, range };
        }

        it('deletes the visible LF when native endpoints straddle the same model offset', () => {
            const { transformer, plan, event, range } = createHarness();

            expect(transformer['_adjustCanonicalLineBackspacePlan'](plan, event, range)).toEqual({
                kind: 'range',
                start: { kind: 'text', blockId: 'code1', from: 1, to: 2 },
                end: null,
                insertAt: { blockId: 'code1', offset: 1 },
                stabilizeAt: null,
                tailMode: 'merge',
            });
        });

        it('validates the adjusted range before executing the existing deletion path', () => {
            const { transformer, event } = createHarness();
            vi.spyOn(transformer.compositionSession, 'updateAnchorFromInputEvent').mockReturnValue(undefined);
            const assertPlan = vi.spyOn(transformer, '_tryAssertInputPlan').mockReturnValue(false);
            const replace = vi.spyOn(transformer, '_replacePlannedRange').mockReturnValue(undefined);

            transformer['_handleBeforeInput']({ get: () => ({ event }) });

            expect(assertPlan).toHaveBeenCalledWith(event, expect.objectContaining({
                kind: 'range', start: { kind: 'text', blockId: 'code1', from: 1, to: 2 },
            }), BlockReadonlyOperation.Delete);
            expect(replace).not.toHaveBeenCalled();
        });

        for (const options of [{ flat: true }, { hiddenLf: true }]) {
            it(`does not adjust ${JSON.stringify(options)} input`, () => {
                const { transformer, plan, event, range } = createHarness(options);
                expect(transformer['_adjustCanonicalLineBackspacePlan'](plan, event, range)).toBe(plan);
            });
        }

        for (const inputType of ['deleteContentForward', 'deleteWordBackward', 'deleteSoftLineBackward']) {
            it(`does not adjust ${inputType}`, () => {
                const { transformer, plan, event, range } = createHarness();
                expect(transformer['_adjustCanonicalLineBackspacePlan'](plan, { ...event, inputType }, range)).toBe(plan);
            });
        }

        it('does not adjust a native range extending inside the next line', () => {
            const { transformer, plan, event, range, next } = createHarness();
            const insideRange = new StaticRange({
                startContainer: range.startContainer, startOffset: range.startOffset,
                endContainer: next.textNode, endOffset: 1,
            });
            expect(transformer['_adjustCanonicalLineBackspacePlan'](plan, event, insideRange)).toBe(plan);
        });

        it('does not adjust a native collapsed caret', () => {
            const { transformer, plan, event, next } = createHarness();
            const collapsed = new StaticRange({
                startContainer: next.textNode, startOffset: 0,
                endContainer: next.textNode, endOffset: 0,
            });
            expect(transformer['_adjustCanonicalLineBackspacePlan'](plan, event, collapsed)).toBe(plan);
        });

        it('leaves a model-only block without a line runtime unchanged', () => {
            const { transformer, plan, event, range } = createHarness();
            transformer.doc.getBlockById = () => ({ id: 'code1' });
            expect(transformer['_adjustCanonicalLineBackspacePlan'](plan, event, range)).toBe(plan);
        });

        it('rejects an unregistered c-line between the native endpoints', () => {
            const { transformer, plan, event, range, container, next } = createHarness();
            const foreignLine = document.createElement('c-line');
            foreignLine.appendChild(next.domNode);
            container.appendChild(foreignLine);
            expect(transformer['_adjustCanonicalLineBackspacePlan'](plan, event, range)).toBe(plan);
        });
    });

    it('deletes covered structural groups when replacing a cross-column text range', () => {
        const throughPath = [
            { parent: 'column-left', index: 1, length: 2 },
            { parent: 'column-right', index: 0, length: 1 },
            { parent: 'columns-1', index: 1, length: 1 },
        ];
        const { doc, transformer, selection, leftBlock, rightBlock, captureSelectionBeforeChange, transact, } = createCrossColumnTextRangeHarness(throughPath);

        const plan = transformer['_planSelectionEdit'](selection);
        expect(plan.kind).toBe('range');
        transformer['_replacePlannedRange'](plan, 'Z', true);

        expect(doc.queryBlocksThroughPathDeeply).toHaveBeenCalledWith(leftBlock, rightBlock);
        expect(vi.mocked(doc.crud.deleteBlocks).mock.calls).toEqual([
            ['column-left', 1, 2],
            ['column-right', 0, 1],
            ['columns-1', 1, 1],
        ]);
        expect(doc.selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: leftBlock.id, type: 'text', offset: 3 },
            head: { blockId: leftBlock.id, type: 'text', offset: 3 },
            commonParent: leftBlock.id,
        });
        expect(captureSelectionBeforeChange).toHaveBeenCalled();
        expect(vi.mocked(captureSelectionBeforeChange).mock.invocationCallOrder.at(-1)!)
            .toBeLessThan(vi.mocked(doc.selection.replay).mock.invocationCallOrder.at(-1)!);
        expect(vi.mocked(doc.selection.replay).mock.invocationCallOrder.at(-1)!)
            .toBeLessThan(vi.mocked(transact).mock.invocationCallOrder.at(-1)!);
    });

    it('does not delete an end block twice when a structural range already removed it', () => {
        const { doc, transformer, selection, rightBlock, rightDelete, transact, } = createCrossColumnTextRangeHarness([
            { parent: 'columns-1', index: 1, length: 2 },
        ]);
        let currentTransaction = 0;
        let structuralTransaction = -1;
        transact.mockImplementation((cb: () => void) => {
            currentTransaction += 1;
            cb();
        });
        doc.crud.deleteBlocks.mockImplementation(() => {
            structuralTransaction = currentTransaction;
        });
        doc.crud.deleteBlockById.mockImplementation((blockId: string) => {
            if (blockId === rightBlock.id && currentTransaction === structuralTransaction) {
                throw new Error(`Block not found: ${blockId}`);
            }
        });
        const plan = {
            ...transformer['_planSelectionEdit'](selection),
            tailMode: 'merge',
        };

        expect(() => transformer['_replacePlannedRange'](plan, 'Z', true)).not.toThrow();
        expect(doc.crud.deleteBlockById).toHaveBeenCalledTimes(1);
        expect(doc.crud.deleteBlockById).toHaveBeenCalledWith(rightBlock.id);
        expect(transact).toHaveBeenCalledTimes(2);
        expect(rightDelete).not.toHaveBeenCalled();
    });

    it('starts cross-column text IME without merging the end block tail', () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const { doc, transformer, leftBlock, rightBlock, leftDelete, rightDelete, } = createCrossColumnTextRangeHarness();
        vi.spyOn(transformer.compositionSession, 'start').mockReturnValue(undefined);

        const result = transformer['_handleCompositionStart']({
            preventDefault,
            has: () => false,
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.undoManager.beginCaptureGroup).toHaveBeenCalled();
        expect(leftDelete).toHaveBeenCalledWith(3, 5);
        expect(rightDelete).toHaveBeenCalledWith(0, 4);
        expect(doc.crud.deleteBlockById).not.toHaveBeenCalledWith(rightBlock.id);
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(leftBlock, 3);
        expect(transformer.compositionSession.start).toHaveBeenCalledWith(leftBlock, 3);
    });
});

describe('InputTransformer table-cell selection editing', () => {
    const makeBeforeInputContext = (event: any) => ({
        get: () => ({ event }),
    }) as any;

    it('replaces a table-cell selection with typed text in the anchor cell', () => {
        const harness = createTableCellEditingHarness(undefined, {
            unmountedBlocks: ['cell-2', 'cell-3'],
        });
        const { doc, transformer } = harness;
        vi.spyOn(transformer.compositionSession, 'updateAnchorFromInputEvent').mockReturnValue(undefined);
        const preventDefault = vi.fn().mockName('preventDefault');
        const event = {
            target: null,
            inputType: 'insertText',
            data: '你',
            isComposing: false,
            defaultPrevented: false,
            getTargetRanges: () => [],
            preventDefault,
        };

        const result = transformer['_handleBeforeInput'](makeBeforeInputContext(event));
        const anchorParagraph = harness.anchorParagraph;

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.undoManager.captureSelectionBeforeChange).toHaveBeenCalled();
        expect(doc.crud.deleteBlocks).toHaveBeenCalledTimes(4);
        expect(doc.crud.insertBlockSnapshots).toHaveBeenCalledTimes(4);
        expect(doc.getBlockById).not.toHaveBeenCalledWith('cell-2');
        expect(doc.getBlockById).not.toHaveBeenCalledWith('cell-3');
        expect(anchorParagraph.textContent()).toBe('你');
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(anchorParagraph, 1);
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
        expect(doc.selection.setTableCellSelection).not.toHaveBeenCalled();
        expect(doc.selection.blur).not.toHaveBeenCalled();
    });

    it('keeps table-cell replacement available without a Diff while tracking', () => {
        const harness = createTableCellEditingHarness();
        const { doc, transformer } = harness;
        let bypassDepth = 0;
        const runWithoutTracking = vi.fn().mockName('runWithoutTracking').mockImplementation((callback: () => unknown) => {
            bypassDepth += 1;
            try {
                return callback();
            }
            finally {
                bypassDepth -= 1;
            }
        });
        (doc as any).revisions = {
            get isTracking() {
                return bypassDepth === 0;
            },
            runWithoutTracking,
        };
        vi.spyOn(transformer.compositionSession, 'updateAnchorFromInputEvent').mockReturnValue(undefined);
        const preventDefault = vi.fn().mockName('preventDefault');
        const event = {
            target: null,
            inputType: 'insertText',
            data: '你',
            isComposing: false,
            defaultPrevented: false,
            getTargetRanges: () => [],
            preventDefault,
        };

        const result = transformer['_handleBeforeInput'](makeBeforeInputContext(event));

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(runWithoutTracking).toHaveBeenCalledTimes(1);
        expect(doc.crud.deleteBlocks).toHaveBeenCalledTimes(4);
        expect(doc.crud.insertBlockSnapshots).toHaveBeenCalledTimes(4);
        expect(harness.anchorParagraph.textContent()).toBe('你');
    });

    it('aborts table-cell typing when a model endpoint is stale', () => {
        const { doc, transformer } = createTableCellEditingHarness(undefined, {
            missingBlocks: ['cell-1'],
        });
        vi.spyOn(transformer.compositionSession, 'updateAnchorFromInputEvent').mockReturnValue(undefined);
        const preventDefault = vi.fn().mockName('preventDefault');
        const event = {
            target: null,
            inputType: 'insertText',
            data: '你',
            isComposing: false,
            defaultPrevented: false,
            getTargetRanges: () => [],
            preventDefault,
        };

        const result = transformer['_handleBeforeInput'](makeBeforeInputContext(event));

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.undoManager.captureSelectionBeforeChange).not.toHaveBeenCalled();
        expect(doc.crud.deleteBlocks).not.toHaveBeenCalled();
        expect(doc.crud.insertBlockSnapshots).not.toHaveBeenCalled();
        expect(doc.selection.blur).toHaveBeenCalled();
    });

    it('clears a table-cell selection for delete beforeInput and keeps the rectangle selected', () => {
        const { doc, transformer } = createTableCellEditingHarness(undefined, {
            unmountedBlocks: ['cell-2', 'cell-3'],
        });
        vi.spyOn(transformer.compositionSession, 'updateAnchorFromInputEvent').mockReturnValue(undefined);
        const preventDefault = vi.fn().mockName('preventDefault');
        const event = {
            target: null,
            inputType: 'deleteContentBackward',
            data: null,
            isComposing: false,
            defaultPrevented: false,
            getTargetRanges: () => [],
            preventDefault,
        };

        const result = transformer['_handleBeforeInput'](makeBeforeInputContext(event));

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.deleteBlocks).toHaveBeenCalledTimes(4);
        expect(doc.selection.setTableCellSelection).toHaveBeenCalledWith('table-1', 'cell-1', 'cell-4');
        expect(doc.getBlockById).not.toHaveBeenCalledWith('cell-2');
        expect(doc.getBlockById).not.toHaveBeenCalledWith('cell-3');
        expect(doc.selection.setCursorAt).not.toHaveBeenCalled();
        expect(doc.selection.blur).not.toHaveBeenCalled();
    });

    it('aborts table-cell delete beforeInput when a model endpoint is stale', () => {
        const { doc, transformer } = createTableCellEditingHarness(undefined, {
            missingBlocks: ['cell-4'],
        });
        vi.spyOn(transformer.compositionSession, 'updateAnchorFromInputEvent').mockReturnValue(undefined);
        const preventDefault = vi.fn().mockName('preventDefault');
        const event = {
            target: null,
            inputType: 'deleteContentBackward',
            data: null,
            isComposing: false,
            defaultPrevented: false,
            getTargetRanges: () => [],
            preventDefault,
        };

        const result = transformer['_handleBeforeInput'](makeBeforeInputContext(event));

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.undoManager.captureSelectionBeforeChange).not.toHaveBeenCalled();
        expect(doc.crud.deleteBlocks).not.toHaveBeenCalled();
        expect(doc.selection.setTableCellSelection).not.toHaveBeenCalled();
        expect(doc.selection.blur).toHaveBeenCalled();
    });

    it('materializes the anchor cell before starting IME composition', () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const harness = createTableCellEditingHarness();
        const { doc, transformer } = harness;
        doc.selection.recalculate.mockReturnValue({ value: null });
        vi.spyOn(transformer.compositionSession, 'start').mockReturnValue(undefined);

        const result = transformer['_handleCompositionStart']({
            preventDefault,
            has: () => false,
        } as any);
        const anchorParagraph = harness.anchorParagraph;

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.deleteBlocks).toHaveBeenCalledTimes(4);
        expect(doc.selection.setCursorAtBlock).toHaveBeenCalledWith(anchorParagraph.id, true);
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
        expect(transformer.compositionSession.start).toHaveBeenCalledWith(anchorParagraph, 0);
        expect(doc.selection.blur).not.toHaveBeenCalled();
    });

    it('aborts table-cell IME composition when a model endpoint is stale', () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const { doc, transformer } = createTableCellEditingHarness(undefined, {
            missingBlocks: ['cell-1'],
        });
        vi.spyOn(transformer.compositionSession, 'start').mockReturnValue(undefined);

        const result = transformer['_handleCompositionStart']({
            preventDefault,
            has: () => false,
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.undoManager.captureSelectionBeforeChange).not.toHaveBeenCalled();
        expect(doc.crud.deleteBlocks).not.toHaveBeenCalled();
        expect(doc.selection.blur).toHaveBeenCalled();
        expect(transformer.compositionSession.start).not.toHaveBeenCalled();
    });

    it('replaces a table-cell selection from printable keydown fallback', () => {
        const harness = createTableCellEditingHarness();
        const { doc, transformer } = harness;
        const preventDefault = vi.fn().mockName('preventDefault');

        const result = transformer['_handleSelectedStartPrintableFallback']({
            getDefaultEvent: () => ({
                key: 'a',
                metaKey: false,
                ctrlKey: false,
                altKey: false,
                preventDefault,
            }),
        } as any);
        const anchorParagraph = harness.anchorParagraph;

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(anchorParagraph.textContent()).toBe('a');
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(anchorParagraph, 1);
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
    });

    it('replaces a collapsed single-cell selection from printable keydown fallback', () => {
        const harness = createTableCellEditingHarness({ anchor: 'cell-1', head: 'cell-1' });
        const { doc, transformer } = harness;
        const preventDefault = vi.fn().mockName('preventDefault');

        expect(doc.selection.value.collapsed).toBe(true);

        const result = transformer['_handleSelectedStartPrintableFallback']({
            getDefaultEvent: () => ({
                key: 'b',
                metaKey: false,
                ctrlKey: false,
                altKey: false,
                preventDefault,
            }),
        } as any);
        const anchorParagraph = harness.anchorParagraph;

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.deleteBlocks).toHaveBeenCalledTimes(1);
        expect(anchorParagraph.textContent()).toBe('b');
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(anchorParagraph, 1);
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
        expect(doc.selection.blur).not.toHaveBeenCalled();
    });

    it('Enter clears selected cells and places the caret in the anchor cell', async () => {
        const harness = createTableCellEditingHarness();
        const { doc, transformer, selection } = harness;
        const preventDefault = vi.fn().mockName('preventDefault');

        const result = await transformer['_handlerEnter']({
            preventDefault,
            get: () => ({ selection, raw: { ctrlKey: false, shiftKey: false } }),
        } as any);
        const anchorParagraph = harness.anchorParagraph;

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.deleteBlocks).toHaveBeenCalledTimes(4);
        expect(doc.selection.setCursorAtBlock).toHaveBeenCalledWith(anchorParagraph.id, true);
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
        expect(doc.selection.blur).not.toHaveBeenCalled();
    });
});

describe('InputTransformer whole-table block selection editing', () => {
    const makeBeforeInputContext = (event: any) => ({
        get: () => ({ event }),
    }) as any;

    it('replaces a selected table block with a paragraph when typing', () => {
        const { doc, transformer, table, paragraph } = createWholeTableSelectionHarness();
        vi.spyOn(transformer.compositionSession, 'updateAnchorFromInputEvent').mockReturnValue(undefined);
        const preventDefault = vi.fn().mockName('preventDefault');
        const event = {
            target: null,
            inputType: 'insertText',
            data: 'x',
            isComposing: false,
            defaultPrevented: false,
            getTargetRanges: () => [],
            preventDefault,
        };

        const result = transformer['_handleBeforeInput'](makeBeforeInputContext(event));

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.undoManager.captureSelectionBeforeChange).toHaveBeenCalled();
        expect(doc.schemas.createSnapshot).toHaveBeenCalledWith('paragraph', ['x']);
        expect(doc.crud.insertBlocksAfter).toHaveBeenCalledWith(table.id, [paragraph]);
        expect(doc.crud.deleteBlockById).toHaveBeenCalledWith(table.id);
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(paragraph, 1);
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
        expect(doc.selection.setCursorAtBlock).not.toHaveBeenCalled();
        expect(table.confirmSelection).not.toHaveBeenCalled();
        expect(table.getCellsMatrixByCoordinates).not.toHaveBeenCalled();
        expect(doc.selection.blur).not.toHaveBeenCalled();
    });

    it('replaces a selected table block from printable keydown fallback without losing the text cursor', () => {
        const { doc, transformer, table, paragraph } = createWholeTableSelectionHarness();
        const preventDefault = vi.fn().mockName('preventDefault');

        const result = transformer['_handleSelectedStartPrintableFallback']({
            getDefaultEvent: () => ({
                key: 'y',
                metaKey: false,
                ctrlKey: false,
                altKey: false,
                preventDefault,
            }),
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.schemas.createSnapshot).toHaveBeenCalledWith('paragraph', ['y']);
        expect(doc.crud.insertBlocksAfter).toHaveBeenCalledWith(table.id, [paragraph]);
        expect(doc.crud.deleteBlockById).toHaveBeenCalledWith(table.id);
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(paragraph, 1);
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
        expect(doc.selection.blur).not.toHaveBeenCalled();
    });

    it('keeps selected-block IME materialization and commit in one undo capture group', () => {
        const { doc, transformer, table, paragraph } = createWholeTableSelectionHarness();
        const preventDefault = vi.fn().mockName('preventDefault');
        const commitPoint = { block: paragraph, index: 0 };
        const compositionState = {
            text: '中',
            getFallbackPoint: vi.fn().mockName('getFallbackPoint').mockImplementation(() => {
                throw new Error('fallback should not be read');
            }),
            resolveCommitPoint: vi.fn().mockName('resolveCommitPoint').mockReturnValue(commitPoint),
        };
        vi.spyOn(transformer.compositionSession, 'start').mockReturnValue(undefined);
        vi.spyOn(transformer.compositionSession, 'isIdle', 'get').mockReturnValue(false);
        vi.spyOn(transformer.compositionSession, 'resolveInsertionPoint').mockReturnValue(commitPoint as any);
        vi.spyOn(transformer.compositionSession, 'drainDeferredPatches').mockReturnValue([]);

        const started = transformer['_handleCompositionStart']({
            preventDefault,
            has: () => false,
        } as any);

        expect(started).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.undoManager.beginCaptureGroup).toHaveBeenCalled();
        expect(doc.crud.undoManager.captureSelectionBeforeChange).toHaveBeenCalled();
        expect(vi.mocked(doc.crud.undoManager.beginCaptureGroup).mock.invocationCallOrder.at(-1)!)
            .toBeLessThan(vi.mocked(doc.crud.undoManager.captureSelectionBeforeChange).mock.invocationCallOrder[0]);
        expect(doc.crud.insertBlocksAfter).toHaveBeenCalledWith(table.id, [paragraph]);
        expect(doc.crud.deleteBlockById).toHaveBeenCalledWith(table.id);
        expect(transformer.compositionSession.start).toHaveBeenCalledWith(paragraph, 0);
        expect(doc.crud.undoManager.endCaptureGroup).not.toHaveBeenCalled();

        transformer['_handleCompositionEnd']({
            getDefaultEvent: () => ({ preventDefault: vi.fn().mockName('compositionEndPreventDefault') }),
            get: () => compositionState,
        } as any);

        expect(transformer.compositionSession.resolveInsertionPoint).toHaveBeenCalledWith(null);
        expect(compositionState.getFallbackPoint).not.toHaveBeenCalled();
        expect(compositionState.resolveCommitPoint).toHaveBeenCalledWith(commitPoint);
        expect(paragraph.yText.insert).toHaveBeenCalledWith(0, '中', undefined);
        expect(paragraph.rerender).toHaveBeenCalled();
        expect(doc.crud.undoManager.endCaptureGroup).toHaveBeenCalled();
        expect(vi.mocked(doc.crud.undoManager.captureSelectionBeforeChange).mock.invocationCallOrder.at(-1)!)
            .toBeLessThan(vi.mocked(doc.crud.undoManager.endCaptureGroup).mock.invocationCallOrder.at(-1)!);
    });

    it('deletes a selected table block instead of clearing cells', () => {
        const { doc, transformer, table, selection } = createWholeTableSelectionHarness();
        const preventDefault = vi.fn().mockName('preventDefault');
        const event = {
            target: null,
            inputType: 'deleteContentBackward',
            data: null,
            isComposing: false,
            defaultPrevented: false,
            getTargetRanges: () => [],
            preventDefault,
        };

        const result = transformer['_handleBeforeInput'](makeBeforeInputContext(event));

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.undoManager.captureSelectionBeforeChange).toHaveBeenCalled();
        expect(doc.crud.transact).toHaveBeenCalled();
        expect(doc.crud.deleteBlockById).toHaveBeenCalledWith(table.id);
        expect(doc.crud.insertBlocksAfter).not.toHaveBeenCalled();
        expect(doc.selection.normalizeRange).not.toHaveBeenCalled();
        expect(table.confirmSelection).not.toHaveBeenCalled();
        expect(table.getCellsMatrixByCoordinates).not.toHaveBeenCalled();
        expect(selection.getTableCellSelection()).toBeNull();
    });
});

describe('InputTransformer block-selection paragraph host resolution', () => {
    // Schema lookup driven by a per-flavour map: renderUnit flag + whether the
    // flavour accepts a paragraph child. Mirrors the two schema reads in
    // _resolveBlockSelectionHost.
    const makeDoc = (schemaMap: Record<string, {
        renderUnit?: boolean;
        acceptsParagraph?: boolean;
    }>) => ({
        event: eventStub(),
        schemas: {
            get: (flavour: string) => schemaMap[flavour]
                ? { metadata: { renderUnit: !!schemaMap[flavour].renderUnit } }
                : undefined,
            isValidChildren: (_child: string, parentFlavour: string) => !!schemaMap[parentFlavour]?.acceptsParagraph,
        },
    });
    const mkBlock = (flavour: string, id: string, parentBlock: any = null) => ({
        flavour,
        id,
        parentBlock,
    });

    it('routes a block-selected table-cell to inside-mode (parent row cannot host a paragraph)', () => {
        const doc = makeDoc({
            'table-cell': { renderUnit: true, acceptsParagraph: true },
            'table-row': { renderUnit: false, acceptsParagraph: false },
        });
        const cell = mkBlock('table-cell', 'cell-1', mkBlock('table-row', 'row-1'));
        const transformer = new InputTransformer(doc as any) as any;
        expect(transformer['_resolveBlockSelectionHost'](cell)).toEqual({ host: cell, mode: 'inside' });
    });

    it('routes a block-selected column to inside-mode (parent columns cannot host a paragraph)', () => {
        const doc = makeDoc({
            column: { renderUnit: true, acceptsParagraph: true },
            columns: { renderUnit: false, acceptsParagraph: false },
        });
        const column = mkBlock('column', 'column-1', mkBlock('columns', 'columns-1'));
        const transformer = new InputTransformer(doc as any) as any;
        expect(transformer['_resolveBlockSelectionHost'](column)).toEqual({ host: column, mode: 'inside' });
    });

    it('keeps a block-selected callout on sibling-mode (parent can host a paragraph)', () => {
        const doc = makeDoc({
            callout: { renderUnit: true, acceptsParagraph: true },
            root: { renderUnit: true, acceptsParagraph: true },
        });
        const root = mkBlock('root', 'root');
        const callout = mkBlock('callout', 'callout-1', root);
        const transformer = new InputTransformer(doc as any) as any;
        expect(transformer['_resolveBlockSelectionHost'](callout)).toEqual({ host: root, mode: 'sibling' });
    });

    it('routes a block-selected paragraph inside a cell to sibling-mode', () => {
        const doc = makeDoc({
            paragraph: { renderUnit: false, acceptsParagraph: false },
            'table-cell': { renderUnit: true, acceptsParagraph: true },
        });
        const cell = mkBlock('table-cell', 'cell-1');
        const paragraph = mkBlock('paragraph', 'p-1', cell);
        const transformer = new InputTransformer(doc as any) as any;
        expect(transformer['_resolveBlockSelectionHost'](paragraph)).toEqual({ host: cell, mode: 'sibling' });
    });

    it('returns null when neither the block nor its parent can host a paragraph', () => {
        const doc = makeDoc({
            divider: { renderUnit: false, acceptsParagraph: false },
            'table-row': { renderUnit: false, acceptsParagraph: false },
        });
        const divider = mkBlock('divider', 'divider-1', mkBlock('table-row', 'row-1'));
        const transformer = new InputTransformer(doc as any) as any;
        expect(transformer['_resolveBlockSelectionHost'](divider)).toBeNull();
    });
});

describe('InputTransformer cancelled composition undo selection', () => {
    let ydoc: Y.Doc;
    let yText: Y.Text;
    let manager: DocUndoManger;
    let transformer: any;
    let doc: any;
    let block: any;

    const cursor = (offset: number): ISelectionJSON => ({
        anchor: { blockId: 'paragraph', type: 'text', offset },
        head: { blockId: 'paragraph', type: 'text', offset },
        commonParent: 'paragraph',
    });

    beforeEach(() => {
        ydoc = new Y.Doc();
        const blocks = ydoc.getMap('blocks');
        const yBlock = new Y.Map();
        yText = new Y.Text();
        yBlock.set('children', yText);
        blocks.set('paragraph', yBlock);
        yText.insert(0, 'abcdefghi');
        const host = document.createElement('p');
        host.textContent = yText.toString();
        block = {
            id: 'paragraph', flavour: 'paragraph', nodeType: BlockNodeType.editable,
            yText, hostElement: host,
            get textLength() { return yText.length; },
            rerender: vi.fn().mockName('rerender').mockImplementation(() => {
                host.textContent = yText.toString();
            }),
        };
        const replay = vi.fn().mockName('replay').mockImplementation((value: ISelectionJSON | null) => {
            doc.selection.value = value ? new BlockSelection({ ...value.anchor, block } as any, { ...value.head, block } as any, value.commonParent, () => block, () => 0) : null;
        });
        doc = {
            event: eventStub(), yDoc: ydoc,
            isEditable: (target: any) => target === block,
            getBlockById: (id: string) => id === block.id ? block : null,
            crud: {
                transact: (callback: () => void, origin: unknown) => ydoc.transact(callback, origin),
            },
            selection: {
                value: null,
                replay,
                setCursorAt: vi.fn().mockName('setCursorAt').mockImplementation((_block: unknown, offset: number) => replay(cursor(offset))),
                restoreBookmark: vi.fn().mockName('restoreBookmark').mockImplementation((bookmark: RelativeSelectionBookmark | null) => {
                    replay(bookmark ? resolveRelativeSelectionBookmark(bookmark, doc) : null);
                }),
                blur: () => replay(null),
                recalculate: vi.fn().mockName('recalculate').mockImplementation(() => {
                    throw new Error('canonical IME cursor must not read native selection');
                }),
            },
        };
        manager = new DocUndoManger(doc, blocks);
        doc.crud.undoManager = manager;
        transformer = new InputTransformer(doc);
        vi.spyOn(manager, 'captureSelectionBeforeChange');
        vi.spyOn(manager, 'beginCaptureGroup');
        vi.spyOn(manager, 'endCaptureGroup');
    });

    afterEach(() => {
        transformer.compositionSession.reset();
        ydoc.destroy();
    });

    const compose = (offset: number, text: string) => {
        // Explicit test boundaries isolate each edit; normal collapsed IME keeps
        // the existing 500ms capture policy in production.
        manager.stopCapturing();
        doc.selection.setCursorAt(block, offset);
        transformer['_handleCompositionStart']({
            preventDefault: vi.fn().mockName('compositionStartPreventDefault'),
            has: () => false,
        });
        expect(transformer.compositionSession.isActive).toBe(true);
        block.hostElement.append(document.createTextNode('uncommitted candidate'));
        transformer.compositionSession.deferPatch(block.id, [{ retain: yText.length }]);
        const getFallbackPoint = vi.fn().mockName('getFallbackPoint').mockImplementation(() => {
            throw new Error('session anchor should resolve');
        });
        transformer['_handleCompositionEnd']({
            getDefaultEvent: () => ({ preventDefault: vi.fn().mockName('compositionEndPreventDefault') }),
            get: () => ({ text, getFallbackPoint, resolveCommitPoint: (point: unknown) => point }),
        });
        expect(getFallbackPoint).not.toHaveBeenCalled();
        expect(block.hostElement.textContent).toBe(yText.toString());
        expect(doc.selection.value?.toJSON()).toEqual(cursor(offset + text.length));
        expect(transformer.compositionSession.isIdle).toBe(true);
        expect(transformer.compositionSession.hasDeferredPatches).toBe(false);
        expect(manager.beginCaptureGroup).not.toHaveBeenCalled();
        expect(manager.endCaptureGroup).not.toHaveBeenCalled();
        manager.stopCapturing();
    };

    for (const cancelledOffsets of [[1], [1, 6, 3]]) {
        it(`keeps the next paragraph commit's undo cursor after ${cancelledOffsets.length} cancellation(s)`, () => {
            for (const offset of cancelledOffsets) {
                compose(offset, '');
                expect(yText.toString()).toBe('abcdefghi');
                expect(manager.isCanUndo()).toBe(false);
                expect(manager.captureSelectionBeforeChange).not.toHaveBeenCalled();
                expect((manager as any)._pendingUndoSnapshot).toBeUndefined();
            }

            compose(7, '中文🙂');
            expect(yText.toString()).toBe('abcdefg中文🙂hi');
            expect(manager.captureSelectionBeforeChange).toHaveBeenCalledTimes(1);
            expect((manager as any)._pendingUndoSnapshot).toBeUndefined();
            expect(block.rerender).toHaveBeenCalledTimes(cancelledOffsets.length + 1);

            manager.undo();
            expect(yText.toString()).toBe('abcdefghi');
            expect(doc.selection.value?.toJSON()).toEqual(cursor(7));
            expect(manager.isCanUndo()).toBe(false);
            const undoBookmark = vi.mocked(doc.selection.restoreBookmark).mock.lastCall![0] as RelativeSelectionBookmark;
            expect(undoBookmark.source).toEqual(cursor(7));

            manager.redo();
            expect(yText.toString()).toBe('abcdefg中文🙂hi');
            expect(doc.selection.value?.toJSON()).toEqual(cursor(11));
        });
    }
});

describe('InputTransformer composition selection safety', () => {
    it('aborts compositionStart when the current selection points at a missing block', () => {
        const staleSelection = {
            start: { blockId: 'missing-block', type: 'selected' },
            end: { blockId: 'missing-block', type: 'selected' },
            anchor: { blockId: 'missing-block', type: 'selected' },
            head: { blockId: 'missing-block', type: 'selected' },
            commonParent: 'root',
            get firstBlock() {
                throw new Error('Block not found');
            },
        };
        const next = vi.fn().mockName('next');
        const doc = {
            event: eventStub(),
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation(() => {
                throw new Error('Block not found');
            }),
            queryBlocksBetween: vi.fn().mockName('queryBlocksBetween'),
            selection: {
                value: staleSelection,
                recalculate: vi.fn().mockName('recalculate').mockReturnValue({ value: null, next }),
                blur: vi.fn().mockName('blur'),
            },
        };
        const transformer = new InputTransformer(doc as any) as any;
        const preventDefault = vi.fn().mockName('preventDefault');

        const result = transformer['_handleCompositionStart']({
            preventDefault,
            has: () => false,
        } as any);

        expect(result).toBe(true);
        expect(doc.selection.recalculate).toHaveBeenCalledWith(false, { isComposing: true });
        expect(next).toHaveBeenCalled();
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.selection.blur).toHaveBeenCalled();
        expect(transformer.compositionSession.consumeAbort()).toBe(true);
    });

    it('consumes compositionEnd after an aborted compositionStart without reading compositionState', () => {
        const transformer = new InputTransformer({ event: eventStub() } as any) as any;
        transformer.compositionSession.abortPendingCommit();
        const preventDefault = vi.fn().mockName('preventDefault');
        const get = vi.fn().mockName('get').mockImplementation(() => {
            throw new Error('compositionState should not be read');
        });

        const result = transformer['_handleCompositionEnd']({
            getDefaultEvent: () => ({ preventDefault }),
            get,
        } as any);

        expect(result).toBeUndefined();
        expect(preventDefault).toHaveBeenCalled();
        expect(get).not.toHaveBeenCalled();
        expect(transformer.compositionSession.consumeAbort()).toBe(false);
    });

    it('commits compositionEnd from the session anchor without reading the DOM fallback', () => {
        const preventDefault = vi.fn().mockName('preventDefault');
        const insert = vi.fn().mockName('insert');
        const rerender = vi.fn().mockName('rerender');
        const setCursorAt = vi.fn().mockName('setCursorAt');
        const captureSelectionBeforeChange = vi.fn().mockName('captureSelectionBeforeChange');
        const replay = vi.fn().mockName('replay');
        const block = {
            id: 'p1',
            textLength: 3,
            yText: { insert },
            rerender,
        };
        const anchorPoint = { block, index: 2 };
        const compositionState = {
            text: '中',
            getFallbackPoint: vi.fn().mockName('getFallbackPoint').mockImplementation(() => {
                throw new Error('fallback should not be read');
            }),
            resolveCommitPoint: vi.fn().mockName('resolveCommitPoint').mockReturnValue(anchorPoint),
        };
        const doc = {
            event: eventStub(),
            crud: {
                undoManager: { captureSelectionBeforeChange },
                transact: vi.fn().mockName('transact').mockImplementation((cb: () => void) => cb()),
            },
            selection: {
                replay,
                setCursorAt,
                recalculate: vi.fn().mockName('recalculate'),
                blur: vi.fn().mockName('blur'),
            },
        };
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer.compositionSession, 'isIdle', 'get').mockReturnValue(false);
        vi.spyOn(transformer.compositionSession, 'resolveInsertionPoint').mockReturnValue(anchorPoint as any);
        vi.spyOn(transformer.compositionSession, 'drainDeferredPatches').mockReturnValue([]);

        transformer['_handleCompositionEnd']({
            getDefaultEvent: () => ({ preventDefault }),
            get: () => compositionState,
        } as any);

        expect(preventDefault).toHaveBeenCalled();
        expect(transformer.compositionSession.resolveInsertionPoint).toHaveBeenCalledWith(null);
        expect(compositionState.getFallbackPoint).not.toHaveBeenCalled();
        expect(compositionState.resolveCommitPoint).toHaveBeenCalledWith(anchorPoint);
        expect(replay).toHaveBeenCalledWith({
            anchor: { blockId: block.id, type: 'text', offset: 2 },
            head: { blockId: block.id, type: 'text', offset: 2 },
            commonParent: block.id,
        });
        expect(captureSelectionBeforeChange).toHaveBeenCalled();
        expect(vi.mocked(replay).mock.invocationCallOrder.at(-1)!)
            .toBeLessThan(vi.mocked(captureSelectionBeforeChange).mock.invocationCallOrder.at(-1)!);
        expect(vi.mocked(captureSelectionBeforeChange).mock.invocationCallOrder.at(-1)!)
            .toBeLessThan(vi.mocked(doc.crud.transact).mock.invocationCallOrder.at(-1)!);
        expect(insert).toHaveBeenCalledWith(2, '中', undefined);
        expect(rerender).toHaveBeenCalled();
        expect(setCursorAt).toHaveBeenCalledWith(block, 3);
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
    });

    it('refocuses and reapplies the committed IME cursor if the browser drops focus', () => {
        const rootHost = document.createElement('div');
        const blockHost = document.createElement('p');
        const outside = document.createElement('button');
        rootHost.setAttribute('contenteditable', 'true');
        rootHost.appendChild(blockHost);
        document.body.append(rootHost, outside);
        const preventDefault = vi.fn().mockName('preventDefault');
        const insert = vi.fn().mockName('insert');
        const rerender = vi.fn().mockName('rerender');
        const captureSelectionBeforeChange = vi.fn().mockName('captureSelectionBeforeChange');
        const setCursorAt = vi.fn().mockName('setCursorAt').mockImplementation(() => {
            if (vi.mocked(setCursorAt).mock.calls.length === 1)
                outside.focus();
        });
        const block = {
            id: 'p1',
            hostElement: blockHost,
            textLength: 3,
            yText: { insert },
            rerender,
        };
        const anchorPoint = { block, index: 2 };
        const compositionState = {
            text: '中',
            getFallbackPoint: vi.fn().mockName('getFallbackPoint').mockImplementation(() => {
                throw new Error('fallback should not be read');
            }),
            resolveCommitPoint: vi.fn().mockName('resolveCommitPoint').mockReturnValue(anchorPoint),
        };
        const doc = {
            event: eventStub(),
            root: { hostElement: rootHost },
            crud: {
                undoManager: { captureSelectionBeforeChange },
                transact: vi.fn().mockName('transact').mockImplementation((cb: () => void) => cb()),
            },
            selection: {
                replay: vi.fn().mockName('replay'),
                setCursorAt,
                recalculate: vi.fn().mockName('recalculate'),
                blur: vi.fn().mockName('blur'),
            },
        };
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer.compositionSession, 'isIdle', 'get').mockReturnValue(false);
        vi.spyOn(transformer.compositionSession, 'resolveInsertionPoint').mockReturnValue(anchorPoint as any);
        vi.spyOn(transformer.compositionSession, 'drainDeferredPatches').mockReturnValue([]);

        transformer['_handleCompositionEnd']({
            getDefaultEvent: () => ({ preventDefault }),
            get: () => compositionState,
        } as any);

        expect(preventDefault).toHaveBeenCalled();
        expect(captureSelectionBeforeChange).toHaveBeenCalled();
        expect(setCursorAt).toHaveBeenCalledTimes(2);
        expect(setCursorAt).toHaveBeenCalledWith(block, 3);
        expect(document.activeElement).toBe(rootHost);
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
        rootHost.remove();
        outside.remove();
    });

    it('returns a null composition fallback point when the recalculated selection is stale', () => {
        const selection = {
            start: { type: 'text', offset: 2 },
            get firstBlock() {
                throw new Error('Block not found');
            },
        };
        const doc = {
            selection: {
                recalculate: vi.fn().mockName('recalculate').mockReturnValue({ value: selection }),
            },
            inputManger: {
                compositionSession: {
                    prepareCommit: vi.fn().mockName('prepareCommit').mockReturnValue(null),
                },
            },
        };
        const state = new CompositionEventState(doc as any, { data: '中' } as CompositionEvent);

        expect(state.getFallbackPoint()).toBeNull();
    });
});

describe('InputTransformer._insertParagraphAtGap', () => {
    const createTestDoc = (indexOfParent: number) => {
        const mockVoidBlock = {
            id: 'void-1',
            parentId: 'parent-1',
            props: { depth: 2, backColor: '#ffe6cd', wr: 25 },
            getIndexOfParent: vi.fn().mockName('getIndexOfParent').mockReturnValue(indexOfParent),
            nodeType: 'void',
        };
        const mockNewParagraph = { id: 'paragraph-new', textLength: 0 };
        const snapshot = { id: mockNewParagraph.id };
        const doc = {
            event: eventStub(),
            schemas: {
                createSnapshot: vi.fn().mockName('createSnapshot').mockReturnValue(snapshot),
            },
            selection: {
                value: null,
                blur: vi.fn().mockName('blur'),
                setCursorAt: vi.fn().mockName('setCursorAt'),
                setCursorAtBlock: vi.fn().mockName('setCursorAtBlock'),
            },
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => {
                if (id === mockVoidBlock.id)
                    return mockVoidBlock;
                if (id === mockNewParagraph.id)
                    return mockNewParagraph;
                return null;
            }),
            isEditable: vi.fn().mockName('isEditable').mockImplementation((block: any) => block?.id === mockNewParagraph.id),
            crud: {
                insertNewParagraph: vi.fn().mockName('insertNewParagraph').mockReturnValue(mockNewParagraph),
                insertBlocks: vi.fn().mockName('insertBlocks').mockReturnValue([mockNewParagraph]),
                deleteBlockById: vi.fn().mockName('deleteBlockById'),
            },
        };
        return { doc, mockVoidBlock, mockNewParagraph };
    };

    const makeGap = (side: 'before' | 'after', block: any) => ({
        blockId: 'void-1',
        type: 'gap' as const,
        side,
        block,
    });

    it('inserts paragraph BEFORE the void at the block index when side=before', () => {
        const { doc, mockVoidBlock } = createTestDoc(2);
        const transformer = new InputTransformer(doc as any) as any;

        transformer['_insertParagraphAtGap'](makeGap('before', mockVoidBlock), 'hello');

        // before => index unchanged (= getIndexOfParent())
        expect(doc.crud.insertNewParagraph).toHaveBeenCalledWith('parent-1', 2, [{ insert: 'hello' }]);
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(vi.mocked(doc.crud.insertNewParagraph).mock.results.at(-1)?.value, 5);
    });

    it('inserts paragraph AFTER the void at index+1 when side=after', () => {
        const { doc, mockVoidBlock } = createTestDoc(2);
        const transformer = new InputTransformer(doc as any) as any;

        transformer['_insertParagraphAtGap'](makeGap('after', mockVoidBlock), 'world');

        // after => index + 1
        expect(doc.crud.insertNewParagraph).toHaveBeenCalledWith('parent-1', 3, [{ insert: 'world' }]);
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(vi.mocked(doc.crud.insertNewParagraph).mock.results.at(-1)?.value, 5);
    });

    it('inserts an empty paragraph (empty op) and places the caret at 0 for empty text', () => {
        const { doc, mockVoidBlock } = createTestDoc(0);
        const transformer = new InputTransformer(doc as any) as any;

        transformer['_insertParagraphAtGap'](makeGap('before', mockVoidBlock), '');

        expect(doc.crud.insertNewParagraph).toHaveBeenCalledWith('parent-1', 0, []);
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(vi.mocked(doc.crud.insertNewParagraph).mock.results.at(-1)?.value, 0);
    });

    for (const side of ['before', 'after'] as const) {
        it(`reveals the new paragraph on Enter at the ${side} gap`, async () => {
            const { doc, mockVoidBlock, mockNewParagraph } = createTestDoc(1);
            const gap = makeGap(side, mockVoidBlock);
            const selection = new BlockSelection(gap as any, gap as any, mockVoidBlock.id, () => mockVoidBlock as any, () => 0);
            const transformer = new InputTransformer(doc as any) as any;
            const preventDefault = vi.fn().mockName('preventDefault');

            await transformer['_handlerEnter']({
                preventDefault,
                get: () => ({ selection, raw: {} }),
            });

            expect(preventDefault).toHaveBeenCalled();
            expect(doc.schemas.createSnapshot).toHaveBeenCalledWith('paragraph', [[], { depth: 2 }]);
            expect(doc.crud.insertBlocks).toHaveBeenCalledWith('parent-1', side === 'after' ? 2 : 1, [{ id: mockNewParagraph.id }]);
            expect(doc.crud.insertNewParagraph).not.toHaveBeenCalled();
            expect(doc.selection.setCursorAtBlock).toHaveBeenCalledWith(mockNewParagraph, false);
            expect(doc.selection.setCursorAt).not.toHaveBeenCalled();
            expect(doc.crud.deleteBlockById).not.toHaveBeenCalled();
        });
    }

    for (const depth of [undefined, 0, 10]) {
        it(`preserves gap Enter indentation without clamping depth ${depth}`, () => {
            const { doc, mockVoidBlock } = createTestDoc(1);
            mockVoidBlock.props.depth = depth as any;
            const transformer = new InputTransformer(doc as any) as any;

            transformer['_insertParagraphAtGap'](makeGap('after', mockVoidBlock), '', { inheritIndent: true });

            expect(doc.schemas.createSnapshot).toHaveBeenCalledWith('paragraph', [[], { depth: depth ?? 0 }]);
        });
    }

    it('keeps the original void block — never calls deleteBlockById', () => {
        const { doc, mockVoidBlock } = createTestDoc(1);
        const transformer = new InputTransformer(doc as any) as any;

        transformer['_insertParagraphAtGap'](makeGap('after', mockVoidBlock), 'x');

        // after => getIndexOfParent() (=1) + 1 = 2
        expect(doc.crud.insertNewParagraph).toHaveBeenCalledWith('parent-1', 2, [{ insert: 'x' }]);
        expect(doc.crud.deleteBlockById).not.toHaveBeenCalled();
    });

    it('does not materialize a gap paragraph from printable keydown', () => {
        const { doc, mockVoidBlock } = createTestDoc(1);
        const gap = makeGap('after', mockVoidBlock);
        const selection = new BlockSelection(gap as any, gap as any, mockVoidBlock.id, () => mockVoidBlock as any, () => 0);
        (doc.selection as any).value = selection;
        const transformer = new InputTransformer(doc as any) as any;
        const preventDefault = vi.fn().mockName('preventDefault');

        const result = transformer['_handleSelectedStartPrintableFallback']({
            getDefaultEvent: () => ({
                key: 'n',
                metaKey: false,
                ctrlKey: false,
                altKey: false,
                preventDefault,
            }),
        });

        expect(result).toBeUndefined();
        expect(preventDefault).not.toHaveBeenCalled();
        expect(doc.crud.insertNewParagraph).not.toHaveBeenCalled();
    });

    it('still materializes a gap paragraph from non-composing beforeinput', () => {
        const { doc, mockVoidBlock } = createTestDoc(1);
        (doc as any).getBlockById = (id: string) => id === mockVoidBlock.id ? mockVoidBlock : null;
        const gap = makeGap('after', mockVoidBlock);
        const selection = new BlockSelection(gap as any, gap as any, mockVoidBlock.id, () => mockVoidBlock as any, () => 0);
        (doc.selection as any).value = selection;
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer.compositionSession, 'updateAnchorFromInputEvent').mockReturnValue(undefined);
        const preventDefault = vi.fn().mockName('preventDefault');
        const event = {
            target: null,
            inputType: 'insertText',
            data: 'a',
            isComposing: false,
            defaultPrevented: false,
            preventDefault,
        };

        transformer['_handleBeforeInput']({
            get: () => ({ event }),
        } as any);

        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.insertNewParagraph).toHaveBeenCalledWith('parent-1', 2, [{ insert: 'a' }]);
        expect(doc.schemas.createSnapshot).not.toHaveBeenCalled();
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(vi.mocked(doc.crud.insertNewParagraph).mock.results.at(-1)?.value, 1);
    });

    it('starts gap IME composition from the materialized paragraph without recalculating', () => {
        const { doc, mockVoidBlock, mockNewParagraph } = createTestDoc(1);
        const gap = makeGap('after', mockVoidBlock);
        const selection = new BlockSelection(gap as any, gap as any, mockVoidBlock.id, () => mockVoidBlock as any, () => 0);
        (doc.selection as any).value = selection;
        (doc.selection as any).recalculate = vi.fn().mockName('recalculate').mockReturnValue({ value: null });
        const transformer = new InputTransformer(doc as any) as any;
        vi.spyOn(transformer.compositionSession, 'start').mockReturnValue(undefined);
        const preventDefault = vi.fn().mockName('preventDefault');

        const result = transformer['_handleCompositionStart']({
            preventDefault,
            has: () => false,
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.insertNewParagraph).toHaveBeenCalledWith('parent-1', 2, []);
        expect(doc.schemas.createSnapshot).not.toHaveBeenCalled();
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(mockNewParagraph, 0);
        expect(transformer.compositionSession.start).toHaveBeenCalledWith(mockNewParagraph, 0);
        expect(doc.selection.blur).not.toHaveBeenCalled();
        expect((doc.selection as any).recalculate).not.toHaveBeenCalled();
    });
});

describe('InputTransformer empty blockquote indentation', () => {
    for (const depth of [0, 2]) {
        for (const nextParagraphStyle of [undefined, 'body']) {
            it(`exits an empty quote at depth ${depth} with ${nextParagraphStyle ?? 'default'} style and captures its cursor`, async () => {
                const block = {
                    id: 'quote', flavour: 'blockquote', parentId: 'root', textLength: 0,
                    props: { depth, nextParagraphStyle }, updateProps: vi.fn().mockName('updateProps'),
                };
                const point = { blockId: block.id, type: 'text', offset: 0, block } as any;
                const selection = new BlockSelection(point, point, 'root', () => block as any, () => 0);
                const snapshot = { id: 'body' };
                const captureSelectionBeforeChange = vi.fn().mockName('captureSelectionBeforeChange');
                const chain: any = {
                    replaceWithSnapshots: vi.fn().mockName('replaceWithSnapshots').mockImplementation(() => {
                        expect(captureSelectionBeforeChange).toHaveBeenCalled();
                        return chain;
                    }),
                    tap: () => chain,
                    selectOrSetCursorAtBlock: vi.fn().mockName('selectOrSetCursorAtBlock').mockImplementation(() => chain),
                    run: () => Promise.resolve(),
                };
                const doc = {
                    event: eventStub(),
                    getBlockById: () => block,
                    isEditable: () => true,
                    schemas: { createSnapshot: vi.fn().mockName('createSnapshot').mockReturnValue(snapshot) },
                    crud: { undoManager: { captureSelectionBeforeChange } },
                    chain: () => chain,
                };
                const transformer = new InputTransformer(doc as any) as any;
                vi.spyOn(transformer, 'peekNextInsertAttrs').mockReturnValue(undefined);

                await transformer['_handlerEnter']({
                    preventDefault() { },
                    get: () => ({ selection, raw: {} }),
                });

                expect(block.updateProps).not.toHaveBeenCalled();
                expect(doc.schemas.createSnapshot).toHaveBeenCalledWith('paragraph', [[], { depth, textDefaults: undefined }]);
                expect(chain.replaceWithSnapshots).toHaveBeenCalledWith(block.id, [snapshot]);
                expect(chain.selectOrSetCursorAtBlock).toHaveBeenCalledWith(snapshot.id, true);
            });
        }
    }
});

describe('InputTransformer boundary selection editing', () => {
    it('Backspace deletes covered boundary children and moves selection to the next child', () => {
        const { doc, transformer, selection, host } = createBoundaryEditingHarness(['p1', 'p2', 'p3']);
        const preventDefault = vi.fn().mockName('preventDefault');

        const result = transformer['_handleBackspace']({
            preventDefault,
            get: () => ({ selection }),
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.undoManager.captureSelectionBeforeChange).toHaveBeenCalled();
        expect(doc.crud.deleteBlocks).toHaveBeenCalledWith('callout-1', 0, 2);
        expect(host.childrenIds).toEqual(['p3']);
        expect(doc.selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: 'p3', type: 'text', offset: 0 },
            head: { blockId: 'p3', type: 'text', offset: 0 },
            commonParent: 'p3',
        });
    });

    it('Delete deletes covered boundary children and moves selection to the previous child at the end', () => {
        const { doc, transformer, host } = createBoundaryEditingHarness(['p1', 'p2', 'p3']);
        const selection = makeBoundarySelection(host, 1, 3);
        const preventDefault = vi.fn().mockName('preventDefault');

        const result = transformer['_handleDelete']({
            preventDefault,
            get: () => ({ selection }),
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.deleteBlocks).toHaveBeenCalledWith('callout-1', 1, 2);
        expect(host.childrenIds).toEqual(['p1']);
        expect(doc.selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: 'p1', type: 'text', offset: 0 },
            head: { blockId: 'p1', type: 'text', offset: 0 },
            commonParent: 'p1',
        });
    });

    it('deletes covered boundary children and moves selection to a remaining non-editable child gap', () => {
        const { doc, transformer, host, blocks } = createBoundaryEditingHarness(['p1', 'p2', 'table-1']);
        blocks['table-1'] = {
            id: 'table-1',
            flavour: 'table',
            nodeType: BlockNodeType.block,
        };
        const preventDefault = vi.fn().mockName('preventDefault');

        const result = transformer['_handleBackspace']({
            preventDefault,
            get: () => ({ selection: makeBoundarySelection(host, 0, 2) }),
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(host.childrenIds).toEqual(['table-1']);
        expect(doc.selection.setGapCursor).toHaveBeenCalledTimes(1);
        expect(doc.selection.setGapCursor).toHaveBeenCalledWith(blocks['table-1'], 'before');
        expect(doc.selection.replay).not.toHaveBeenCalled();
    });

    it('replaces boundary selection from printable keydown fallback', () => {
        const { doc, transformer, selection, paragraph } = createBoundaryEditingHarness();
        const preventDefault = vi.fn().mockName('preventDefault');
        expect(selection.getBoundarySelectedChildIds()).toEqual(['p1', 'p2']);

        const result = transformer['_handleSelectedStartPrintableFallback']({
            getDefaultEvent: () => ({
                key: 'n',
                metaKey: false,
                ctrlKey: false,
                altKey: false,
                preventDefault,
            }),
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.deleteBlocks).toHaveBeenCalledWith('callout-1', 0, 2, true);
        expect(doc.crud.insertBlocks).toHaveBeenCalled();
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(paragraph, 1);
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
    });

    it('materializes a collapsed boundary cursor from printable keydown fallback', () => {
        const { doc, transformer, host, paragraph } = createBoundaryEditingHarness(['p1']);
        const selection = makeBoundarySelection(host, 1, 1);
        doc.selection.value = selection;
        const preventDefault = vi.fn().mockName('preventDefault');

        const result = transformer['_handleSelectedStartPrintableFallback']({
            getDefaultEvent: () => ({
                key: 'n',
                metaKey: false,
                ctrlKey: false,
                altKey: false,
                preventDefault,
            }),
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.deleteBlocks).not.toHaveBeenCalled();
        expect(doc.crud.insertBlocks).toHaveBeenCalledWith('callout-1', 1, [expect.any(Object)]);
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(paragraph, 1);
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
    });

    it('Enter replaces boundary selection with an empty paragraph', async () => {
        const { doc, transformer, selection, paragraph } = createBoundaryEditingHarness();
        const preventDefault = vi.fn().mockName('preventDefault');

        const result = await transformer['_handlerEnter']({
            preventDefault,
            get: () => ({ selection, raw: { ctrlKey: false, shiftKey: false } }),
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.deleteBlocks).toHaveBeenCalledWith('callout-1', 0, 2, true);
        expect(doc.crud.insertBlocks).toHaveBeenCalledWith('callout-1', 0, [expect.objectContaining({ id: 'new-p', children: [] })]);
        expect(doc.selection.setCursorAt).toHaveBeenCalledWith(paragraph, 0);
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
    });
});

describe('InputTransformer whole-block selection delete restore', () => {
    it('deletes a whole-block selection and restores to the previous non-editable trailing gap', () => {
        const parent = {
            id: 'root',
            childrenIds: ['prev-table', 'selected-table', 'next-p'],
            get childrenLength() {
                return this.childrenIds.length;
            },
        };
        const prevBlock = {
            id: 'prev-table',
            nodeType: BlockNodeType.block,
            parentBlock: parent,
        };
        const selectedBlock = {
            id: 'selected-table',
            nodeType: BlockNodeType.block,
            parentBlock: parent,
            getIndexOfParent: () => parent.childrenIds.indexOf(selectedBlock.id),
        };
        const nextBlock = {
            id: 'next-p',
            flavour: 'paragraph',
            nodeType: BlockNodeType.editable,
            textLength: 3,
            parentBlock: parent,
        };
        const blocks: Record<string, any> = {
            [parent.id]: parent,
            [prevBlock.id]: prevBlock,
            [selectedBlock.id]: selectedBlock,
            [nextBlock.id]: nextBlock,
        };
        const doc = {
            event: eventStub(),
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => blocks[id]),
            isEditable: vi.fn().mockName('isEditable').mockImplementation((block: any) => block?.nodeType === BlockNodeType.editable),
            prevSibling: vi.fn().mockName('prevSibling').mockReturnValue(prevBlock),
            nextSibling: vi.fn().mockName('nextSibling').mockReturnValue(nextBlock),
            queryBlocksThroughPathDeeply: vi.fn().mockName('queryBlocksThroughPathDeeply').mockReturnValue([]),
            yDoc: {
                transact: vi.fn().mockName('transact').mockImplementation((cb: () => void) => cb()),
            },
            crud: {
                transact: vi.fn().mockName('crud.transact').mockImplementation((cb: () => void) => cb()),
                undoManager: {
                    captureSelectionBeforeChange: vi.fn().mockName('captureSelectionBeforeChange'),
                },
                deleteBlockById: vi.fn().mockName('deleteBlockById').mockImplementation((id: string) => {
                    parent.childrenIds = parent.childrenIds.filter(childId => childId !== id);
                }),
            },
            selection: {
                replay: vi.fn().mockName('replay'),
                setGapCursor: vi.fn().mockName('setGapCursor'),
                selectBlock: vi.fn().mockName('selectBlock'),
                blur: vi.fn().mockName('blur'),
            },
        };
        const transformer = new InputTransformer(doc as any) as any;
        const selectedPoint = { blockId: selectedBlock.id, type: 'selected' } as any;
        Object.defineProperty(selectedPoint, 'block', {
            get: () => {
                throw new Error('model whole-block execution must resolve by id');
            },
        });
        const selection = new BlockSelection(selectedPoint, selectedPoint, parent.id, (id: string) => blocks[id], () => 0);

        const result = transformer['_deleteAllSelected'](selection);

        expect(result).toBe(true);
        expect(doc.crud.undoManager.captureSelectionBeforeChange).toHaveBeenCalled();
        expect(doc.crud.transact).toHaveBeenCalled();
        expect(doc.crud.deleteBlockById).toHaveBeenCalledTimes(1);
        expect(doc.crud.deleteBlockById).toHaveBeenCalledWith(selectedBlock.id);
        expect(parent.childrenIds).toEqual(['prev-table', 'next-p']);
        expect(doc.selection.setGapCursor).toHaveBeenCalledTimes(1);
        expect(doc.selection.setGapCursor).toHaveBeenCalledWith(prevBlock, 'after');
        expect(doc.selection.replay).not.toHaveBeenCalled();
    });
});

describe('InputTransformer text boundary adjacent non-editable blocks', () => {
    const createTransformer = (options: {
        textLength?: number;
        offset?: number;
        prevBlock?: any;
        nextBlock?: any;
    } = {}) => {
        const parent = { id: 'root', nodeType: BlockNodeType.root };
        const paragraph = {
            id: 'p1',
            flavour: 'paragraph',
            nodeType: BlockNodeType.editable,
            textLength: options.textLength ?? 3,
            props: {},
            parentBlock: parent,
        };
        const blocks: Record<string, any> = {
            [paragraph.id]: paragraph,
        };
        if (options.prevBlock)
            blocks[options.prevBlock.id] = options.prevBlock;
        if (options.nextBlock)
            blocks[options.nextBlock.id] = options.nextBlock;
        const offset = options.offset ?? 0;
        const selection = new BlockSelection({ blockId: paragraph.id, type: 'text', offset, block: paragraph } as any, { blockId: paragraph.id, type: 'text', offset, block: paragraph } as any, paragraph.id, id => blocks[id], () => 0);
        const doc = {
            event: eventStub(),
            isEditable: vi.fn().mockName('isEditable').mockImplementation((candidate: any) => candidate?.nodeType === BlockNodeType.editable),
            prevSibling: vi.fn().mockName('prevSibling').mockReturnValue(options.prevBlock ?? null),
            nextSibling: vi.fn().mockName('nextSibling').mockReturnValue(options.nextBlock ?? null),
            selection: {
                replay: vi.fn().mockName('replay'),
                setGapCursor: vi.fn().mockName('setGapCursor'),
                selectBlock: vi.fn().mockName('selectBlock'),
                recalculate: vi.fn().mockName('recalculate'),
            },
            crud: {
                deleteBlockById: vi.fn().mockName('deleteBlockById'),
            },
        };
        const preventDefault = vi.fn().mockName('preventDefault');
        const context = {
            preventDefault,
            get: () => ({ selection }),
        };
        return {
            doc,
            paragraph,
            preventDefault,
            context,
            transformer: new InputTransformer(doc as any) as any,
        };
    };

    for (const textLength of [0, 3]) {
        it(`consumes Delete at root flow end with text length ${textLength}`, () => {
            const { transformer, context, doc, preventDefault } = createTransformer({
                textLength,
                offset: textLength,
            });

            expect(transformer['_handleDelete'](context)).toBe(true);
            expect(preventDefault).toHaveBeenCalled();
            expect(doc.crud.deleteBlockById).not.toHaveBeenCalled();
            expect(doc.selection.selectBlock).not.toHaveBeenCalled();
            expect(doc.selection.recalculate).not.toHaveBeenCalled();
        });
    }

    it('leaves Delete inside paragraph text to beforeinput', () => {
        const { transformer, context, preventDefault } = createTransformer({ offset: 1 });

        expect(transformer['_handleDelete'](context)).toBe(false);
        expect(preventDefault).not.toHaveBeenCalled();
    });

    it('Delete at nested container end still selects the parent', () => {
        const { transformer, context, paragraph, doc, preventDefault } = createTransformer({ offset: 3 });
        paragraph.parentBlock.nodeType = BlockNodeType.block;

        expect(transformer['_handleDelete'](context)).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.selection.selectBlock).toHaveBeenCalledTimes(1);
        expect(doc.selection.selectBlock).toHaveBeenCalledWith(paragraph.parentBlock);
        expect(doc.crud.deleteBlockById).not.toHaveBeenCalled();
    });

    it('Backspace at text start moves to the previous non-editable trailing gap', () => {
        const prevBlock = { id: 'prev-table', nodeType: BlockNodeType.block };
        const { transformer, context, doc, preventDefault } = createTransformer({ prevBlock });

        const result = transformer['_handleBackspace'](context);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.selection.setGapCursor).toHaveBeenCalledTimes(1);
        expect(doc.selection.setGapCursor).toHaveBeenCalledWith(prevBlock, 'after');
        expect(doc.selection.selectBlock).not.toHaveBeenCalled();
        expect(doc.crud.deleteBlockById).not.toHaveBeenCalled();
    });

    it('Backspace at an empty text start removes the paragraph and keeps the previous trailing gap', () => {
        const prevBlock = { id: 'prev-table', nodeType: BlockNodeType.block };
        const { transformer, context, doc, paragraph } = createTransformer({ prevBlock, textLength: 0 });

        const result = transformer['_handleBackspace'](context);

        expect(result).toBe(true);
        expect(doc.selection.setGapCursor).toHaveBeenCalledTimes(1);
        expect(doc.selection.setGapCursor).toHaveBeenCalledWith(prevBlock, 'after');
        expect(doc.crud.deleteBlockById).toHaveBeenCalledTimes(1);
        expect(doc.crud.deleteBlockById).toHaveBeenCalledWith(paragraph.id);
    });

    it('Delete at text end moves to the next non-editable leading gap', () => {
        const nextBlock = { id: 'next-table', nodeType: BlockNodeType.block };
        const { transformer, context, doc, preventDefault } = createTransformer({
            nextBlock,
            textLength: 3,
            offset: 3,
        });

        const result = transformer['_handleDelete'](context);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.selection.setGapCursor).toHaveBeenCalledTimes(1);
        expect(doc.selection.setGapCursor).toHaveBeenCalledWith(nextBlock, 'before');
        expect(doc.selection.selectBlock).not.toHaveBeenCalled();
    });

    it('Backspace on the last empty root paragraph beside absolute objects restores the fallback text caret', () => {
        const parent = {
            id: 'root',
            nodeType: BlockNodeType.root,
            childrenIds: ['p1', 'placement-layout-1'],
            get childrenLength() {
                return this.childrenIds.length;
            },
            getChildrenByIndex(index: number) {
                return blocks[this.childrenIds[index]];
            },
        };
        const paragraph = {
            id: 'p1',
            flavour: 'paragraph',
            nodeType: BlockNodeType.editable,
            textLength: 0,
            props: {},
            parentBlock: parent,
        };
        const layout = {
            id: 'placement-layout-1',
            flavour: 'placement-layout',
            nodeType: BlockNodeType.block,
            parentBlock: parent,
        };
        const fallback = {
            id: 'fallback-p',
            flavour: 'paragraph',
            nodeType: BlockNodeType.editable,
            textLength: 0,
            props: {},
            parentBlock: parent,
        };
        const blocks: Record<string, any> = {
            [paragraph.id]: paragraph,
            [layout.id]: layout,
            [fallback.id]: fallback,
        };
        const selection = new BlockSelection({ blockId: paragraph.id, type: 'text', offset: 0, block: paragraph } as any, { blockId: paragraph.id, type: 'text', offset: 0, block: paragraph } as any, paragraph.id, id => blocks[id], () => 0);
        const doc = {
            event: eventStub(),
            isReadonly: false,
            isEditable: (block: any) => block?.nodeType === BlockNodeType.editable,
            getBlockById: (id: string) => blocks[id],
            prevSibling: vi.fn().mockName('prevSibling').mockReturnValue(null),
            selection: {
                replay: vi.fn().mockName('replay'),
                setGapCursor: vi.fn().mockName('setGapCursor'),
                selectBlock: vi.fn().mockName('selectBlock'),
                selectOrSetCursorAtBlock: vi.fn().mockName('selectOrSetCursorAtBlock'),
                blur: vi.fn().mockName('blur'),
            },
            crud: {
                deleteBlockById: vi.fn().mockName('deleteBlockById').mockImplementation(() => {
                    parent.childrenIds = [fallback.id, layout.id];
                }),
            },
        };
        const preventDefault = vi.fn().mockName('preventDefault');
        const transformer = new InputTransformer(doc as any) as any;

        const result = transformer['_handleBackspace']({
            preventDefault,
            get: () => ({ selection }),
        });

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.deleteBlockById).toHaveBeenCalledTimes(1);
        expect(doc.crud.deleteBlockById).toHaveBeenCalledWith(paragraph.id);
        expect(doc.selection.selectOrSetCursorAtBlock).not.toHaveBeenCalled();
        expect(doc.selection.setGapCursor).not.toHaveBeenCalled();
        expect(doc.selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: fallback.id, type: 'text', offset: 0 },
            head: { blockId: fallback.id, type: 'text', offset: 0 },
            commonParent: fallback.id,
        });
    });
});

describe('InputTransformer gap deletion', () => {
    const createTransformer = (side: 'before' | 'after', nodeType: BlockNodeType, options: {
        prevBlock?: any;
        nextBlock?: any;
        fallbackBlock?: any;
    } = {}) => {
        const parent = {
            id: 'root',
            childrenIds: [] as string[],
            get childrenLength() {
                return this.childrenIds.length;
            },
        };
        const block = {
            id: 'container-1',
            nodeType,
            parentBlock: parent,
            parentId: parent.id,
            getIndexOfParent: () => parent.childrenIds.indexOf(block.id),
        };
        const blocks: Record<string, any> = {
            root: parent,
            [block.id]: block,
        };
        const prevBlock = options.prevBlock ?? null;
        const nextBlock = options.nextBlock ?? null;
        const fallbackBlock = options.fallbackBlock ?? null;
        if (prevBlock) {
            prevBlock.parentBlock = parent;
            prevBlock.parentId = parent.id;
            blocks[prevBlock.id] = prevBlock;
            parent.childrenIds.push(prevBlock.id);
        }
        parent.childrenIds.push(block.id);
        if (nextBlock) {
            nextBlock.parentBlock = parent;
            nextBlock.parentId = parent.id;
            blocks[nextBlock.id] = nextBlock;
            parent.childrenIds.push(nextBlock.id);
        }
        if (fallbackBlock) {
            fallbackBlock.parentBlock = parent;
            fallbackBlock.parentId = parent.id;
            blocks[fallbackBlock.id] = fallbackBlock;
        }
        const gapPoint = {
            blockId: block.id,
            type: 'gap' as const,
            side,
            block,
        };
        const selection = new BlockSelection(gapPoint as any, gapPoint as any, parent.id, id => blocks[id], () => 0);
        const doc = {
            event: eventStub(),
            isEditable: vi.fn().mockName('isEditable').mockImplementation((candidate: any) => candidate?.nodeType === BlockNodeType.editable),
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => blocks[id]),
            prevSibling: vi.fn().mockName('prevSibling').mockReturnValue(prevBlock),
            nextSibling: vi.fn().mockName('nextSibling').mockReturnValue(nextBlock),
            selection: {
                recalculate: vi.fn().mockName('recalculate'),
                replay: vi.fn().mockName('replay'),
                setGapCursor: vi.fn().mockName('setGapCursor'),
                selectBlock: vi.fn().mockName('selectBlock'),
                blur: vi.fn().mockName('blur'),
            },
            crud: {
                undoManager: {
                    captureSelectionBeforeChange: vi.fn().mockName('captureSelectionBeforeChange'),
                },
                deleteBlockById: vi.fn().mockName('deleteBlockById').mockImplementation((id: string) => {
                    parent.childrenIds = parent.childrenIds.filter(childId => childId !== id);
                    delete blocks[id];
                    if (fallbackBlock && !parent.childrenIds.length) {
                        parent.childrenIds.push(fallbackBlock.id);
                    }
                }),
            },
        };
        const preventDefault = vi.fn().mockName('preventDefault');
        const context = {
            preventDefault,
            get: () => ({ selection }),
        };
        return {
            doc,
            preventDefault,
            context,
            transformer: new InputTransformer(doc as any) as any,
        };
    };

    it('Backspace deletes a container block from gap-after and lands on the next block start', () => {
        const nextBlock = { id: 'next-p', nodeType: BlockNodeType.editable, textLength: 6 };
        const { transformer, context, doc, preventDefault } = createTransformer('after', BlockNodeType.block, { nextBlock });

        const result = transformer['_handleBackspace'](context);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.undoManager.captureSelectionBeforeChange).toHaveBeenCalled();
        expect(doc.crud.deleteBlockById).toHaveBeenCalledTimes(1);
        expect(doc.crud.deleteBlockById).toHaveBeenCalledWith('container-1');
        expect(doc.selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: nextBlock.id, type: 'text', offset: 0 },
            head: { blockId: nextBlock.id, type: 'text', offset: 0 },
            commonParent: nextBlock.id,
        });
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
    });

    it('Backspace deletes a trailing gap block and lands at the previous editable end when there is no next block', () => {
        const prevBlock = { id: 'prev-p', nodeType: BlockNodeType.editable, textLength: 4 };
        const { transformer, context, doc, preventDefault } = createTransformer('after', BlockNodeType.block, { prevBlock });

        const result = transformer['_handleBackspace'](context);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.deleteBlockById).toHaveBeenCalledTimes(1);
        expect(doc.crud.deleteBlockById).toHaveBeenCalledWith('container-1');
        expect(doc.selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: prevBlock.id, type: 'text', offset: prevBlock.textLength },
            head: { blockId: prevBlock.id, type: 'text', offset: prevBlock.textLength },
            commonParent: prevBlock.id,
        });
        expect(doc.selection.setGapCursor).not.toHaveBeenCalled();
    });

    it('Backspace deletes a trailing gap block and lands on the previous non-editable trailing gap', () => {
        const prevBlock = { id: 'prev-table', nodeType: BlockNodeType.block };
        const { transformer, context, doc, preventDefault } = createTransformer('after', BlockNodeType.block, { prevBlock });

        const result = transformer['_handleBackspace'](context);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.deleteBlockById).toHaveBeenCalledTimes(1);
        expect(doc.crud.deleteBlockById).toHaveBeenCalledWith('container-1');
        expect(doc.selection.setGapCursor).toHaveBeenCalledWith(prevBlock, 'after');
        expect(doc.selection.replay).not.toHaveBeenCalled();
    });

    it('Backspace from gap-before moves to the previous editable end without deleting the gap block', () => {
        const prevBlock = { id: 'prev-p', nodeType: BlockNodeType.editable, textLength: 4 };
        const nextBlock = { id: 'next-p', nodeType: BlockNodeType.editable, textLength: 6 };
        const { transformer, context, doc, preventDefault } = createTransformer('before', BlockNodeType.block, { prevBlock, nextBlock });

        const result = transformer['_handleBackspace'](context);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.deleteBlockById).not.toHaveBeenCalled();
        expect(doc.selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: prevBlock.id, type: 'text', offset: prevBlock.textLength },
            head: { blockId: prevBlock.id, type: 'text', offset: prevBlock.textLength },
            commonParent: prevBlock.id,
        });
    });

    it('Backspace from gap-before moves to the previous non-editable trailing gap', () => {
        const prevBlock = { id: 'prev-table', nodeType: BlockNodeType.block };
        const nextBlock = { id: 'next-p', nodeType: BlockNodeType.editable, textLength: 6 };
        const { transformer, context, doc, preventDefault } = createTransformer('before', BlockNodeType.block, { prevBlock, nextBlock });

        const result = transformer['_handleBackspace'](context);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.deleteBlockById).not.toHaveBeenCalled();
        expect(doc.selection.setGapCursor).toHaveBeenCalledWith(prevBlock, 'after');
        expect(doc.selection.replay).not.toHaveBeenCalled();
    });

    it('Delete deletes a container block from gap-before and uses the same adjacent restore policy', () => {
        const nextBlock = { id: 'next-p', nodeType: BlockNodeType.editable, textLength: 6 };
        const { transformer, context, doc, preventDefault } = createTransformer('before', BlockNodeType.block, { nextBlock });

        const result = transformer['_handleDelete'](context);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.deleteBlockById).toHaveBeenCalledTimes(1);
        expect(doc.crud.deleteBlockById).toHaveBeenCalledWith('container-1');
        expect(doc.selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: nextBlock.id, type: 'text', offset: 0 },
            head: { blockId: nextBlock.id, type: 'text', offset: 0 },
            commonParent: nextBlock.id,
        });
    });

    it('Delete from gap-after moves to the next editable start without deleting the gap block', () => {
        const prevBlock = { id: 'prev-p', nodeType: BlockNodeType.editable, textLength: 4 };
        const nextBlock = { id: 'next-p', nodeType: BlockNodeType.editable, textLength: 6 };
        const { transformer, context, doc, preventDefault } = createTransformer('after', BlockNodeType.block, { prevBlock, nextBlock });

        const result = transformer['_handleDelete'](context);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.deleteBlockById).not.toHaveBeenCalled();
        expect(doc.selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: nextBlock.id, type: 'text', offset: 0 },
            head: { blockId: nextBlock.id, type: 'text', offset: 0 },
            commonParent: nextBlock.id,
        });
    });

    it('Delete from gap-after moves to the next non-editable leading gap', () => {
        const prevBlock = { id: 'prev-table', nodeType: BlockNodeType.block };
        const nextBlock = { id: 'next-table', nodeType: BlockNodeType.block };
        const { transformer, context, doc, preventDefault } = createTransformer('after', BlockNodeType.block, { prevBlock, nextBlock });

        const result = transformer['_handleDelete'](context);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.crud.deleteBlockById).not.toHaveBeenCalled();
        expect(doc.selection.setGapCursor).toHaveBeenCalledWith(nextBlock, 'before');
        expect(doc.selection.replay).not.toHaveBeenCalled();
    });

    it('focuses the auto-created fallback paragraph when deleting the only renderUnit child', () => {
        const fallbackBlock = { id: 'fallback-p', nodeType: BlockNodeType.editable, textLength: 0 };
        const { transformer, context, doc } = createTransformer('after', BlockNodeType.block, { fallbackBlock });

        const result = transformer['_handleBackspace'](context);

        expect(result).toBe(true);
        expect(doc.selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: fallbackBlock.id, type: 'text', offset: 0 },
            head: { blockId: fallbackBlock.id, type: 'text', offset: 0 },
            commonParent: fallbackBlock.id,
        });
        expect(doc.selection.blur).not.toHaveBeenCalled();
    });
});

describe('IME paired-bracket auto-completion caret sync (end-to-end pipeline)', () => {
    for (const dispatchSelectionChange of [true, false]) {
        it(`commits IME text inside auto-paired brackets (${dispatchSelectionChange ? 'with immediate selectionchange' : 'before async selectionchange'})`, () => {
            const yDoc = new Y.Doc();
            const yText = yDoc.getText('p1');
            const rootHost = document.createElement('div');
            rootHost.setAttribute('data-block-id', 'root');
            rootHost.setAttribute('contenteditable', 'true');
            const pHost = document.createElement('p');
            pHost.setAttribute('data-block-id', 'p1');
            pHost.setAttribute('data-node-type', BlockNodeType.editable);
            const textNode = document.createTextNode('');
            pHost.appendChild(textNode);
            rootHost.appendChild(pHost);
            document.body.appendChild(rootHost);
            rootHost.focus();

            const afterInitCbs: Array<(root: any) => void> = [];
            const realDestroy$ = new Subject<void>();
            const rootBlock: any = {
                id: 'root',
                flavour: 'root',
                nodeType: BlockNodeType.root,
                hostElement: rootHost,
                childrenIds: ['p1'],
                childrenLength: 1,
                onDestroy$: realDestroy$,
            };

            const paragraphBlock: any = Object.setPrototypeOf({
                id: 'p1',
                flavour: 'paragraph',
                nodeType: BlockNodeType.editable,
                hostElement: pHost,
                containerElement: pHost,
                parentId: 'root',
                parentBlock: rootBlock,
                yText,
                get textLength() {
                    return yText.length;
                },
                textDeltas: () => yText.toDelta(),
                rerender: () => {
                    textNode.textContent = yText.toString();
                },
                runtime: {
                    mapper: {
                        modelPointToDomPoint: (_c: HTMLElement, offset: number) => ({
                            node: textNode,
                            offset: Math.max(0, Math.min(offset, textNode.length)),
                        }),
                        domPointToModelPoint: (_c: HTMLElement, _node: Node, offset: number) => Math.max(0, Math.min(offset, yText.length)),
                    },
                },
            }, EditableBlockComponent.prototype);

            const blocks: Record<string, any> = { root: rootBlock, p1: paragraphBlock };
            const doc: any = {
                yDoc,
                rootId: 'root',
                root: rootBlock,
                onDestroy$: realDestroy$,
                isReadonly: false,
                afterInit: (cb: (root: any) => void) => afterInitCbs.push(cb),
                onDestroy: (cb: () => void) => realDestroy$.subscribe(cb),
                getBlockById: (id: string) => {
                    if (!blocks[id])
                        throw new Error(`Missing block: ${id}`);
                    return blocks[id];
                },
                isEditable: (b: any) => b?.nodeType === BlockNodeType.editable,
                crud: {
                    transact: (fn: () => void) => {
                        yDoc.transact(fn);
                        textNode.textContent = yText.toString();
                    },
                    undoManager: {
                        captureSelectionBeforeChange: vi.fn().mockName('captureSelectionBeforeChange'),
                        undoRedoing$: { value: false, subscribe: () => ({ unsubscribe() { } }) },
                        on() { },
                        off() { },
                    },
                },
                logger: { warn: vi.fn().mockName('warn') },
            };

            doc.event = new UIEventDispatcher(doc);
            doc.selection = new SelectionManager(doc);
            doc.inputManger = new InputTransformer(doc);
            afterInitCbs.forEach(cb => cb(rootBlock));

            try {
                // 1. IME inserts paired brackets "（）" and places caret at offset 2 ("（）|").
                yDoc.transact(() => yText.insert(0, '（）'));
                textNode.textContent = yText.toString();
                doc.selection.setCursorAt(paragraphBlock, 2);
                expect(doc.selection.value?.start).toEqual(expect.objectContaining({ type: 'text', offset: 2 }));

                // 2. Immediately (<80ms), IME moves the native caret left into the middle ("（|）").
                const middleRange = document.createRange();
                middleRange.setStart(textNode, 1);
                middleRange.collapse(true);
                const native = document.getSelection()!;
                native.removeAllRanges();
                native.addRange(middleRange);
                if (dispatchSelectionChange) {
                    document.dispatchEvent(new Event('selectionchange'));
                    expect(doc.selection.value?.start).toEqual(expect.objectContaining({ type: 'text', offset: 1 }));
                }

                // 3. User starts typing Chinese inside the brackets: must stay at offset 1, not jump to offset 2.
                pHost.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
                expect(doc.selection.value?.start).toEqual(expect.objectContaining({ type: 'text', offset: 1 }));
                expect(document.getSelection()!.anchorOffset).toBe(1);

                pHost.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '测试' }));
                expect(yText.toString()).toBe('（测试）');
                expect(doc.selection.value?.start).toEqual(expect.objectContaining({ type: 'text', offset: 3 }));
                expect(document.getSelection()!.anchorOffset).toBe(3);
            }
            finally {
                realDestroy$.next();
                realDestroy$.complete();
                document.getSelection()?.removeAllRanges();
                rootHost.remove();
                yDoc.destroy();
            }
        });
    }

    it('inserts a tracked block-insert instead of block-split at offset 0 while preserving original block identity', () => {
        const insertBlocksBefore = vi.fn().mockName('insertBlocksBefore');
        const recordBoundary = vi.fn().mockName('recordBoundary');
        const runInGroup = vi.fn().mockName('runInGroup').mockImplementation((fn: () => unknown) => fn());
        const runWithoutTracking = vi.fn().mockName('runWithoutTracking').mockImplementation((fn: () => unknown) => fn());
        const doc: any = {
            yDoc: new Y.Doc(),
            rootId: 'root',
            schemas: {
                createSnapshot: vi.fn().mockName('createSnapshot').mockImplementation((flavour: string, args: any[]) => ({
                    id: 'inserted-before',
                    flavour,
                    nodeType: BlockNodeType.editable,
                    props: { ...(args[1] ?? {}) },
                    meta: {},
                    children: args[0] ?? [],
                })),
            },
            crud: {
                insertBlocksBefore,
                transact: (fn: () => void) => fn(),
                undoManager: { captureSelectionBeforeChange: vi.fn().mockName('captureSelectionBeforeChange') },
            },
            revisions: {
                isTracking: true,
                runInGroup,
                runWithoutTracking,
                recordBoundary,
            },
            selection: {
                blur: vi.fn().mockName('blur'),
                setCursorAtBlock: vi.fn().mockName('setCursorAtBlock'),
            },
            vm: { get: () => undefined },
            logger: { warn: vi.fn().mockName('warn') },
        };
        const transformer = Object.create(InputTransformer.prototype) as any;
        transformer.doc = doc;
        transformer._setTextSelectionWhenReady = vi.fn().mockName('_setTextSelectionWhenReady');

        const headingBlock: any = {
            id: 'heading-1',
            parentId: 'root',
            flavour: 'paragraph',
            props: { heading: 2 },
            textLength: 5,
            textDeltas: () => [{ insert: 'Title' }],
        };

        expect(transformer._trackParagraphSplit(headingBlock, 0)).toBe(true);
        expect(insertBlocksBefore).toHaveBeenCalledTimes(1);
        expect(vi.mocked(insertBlocksBefore).mock.lastCall![1][0].props).toEqual({ heading: 2 });
        expect(runWithoutTracking).not.toHaveBeenCalled();
        expect(recordBoundary).not.toHaveBeenCalled();
        expect(transformer._setTextSelectionWhenReady).toHaveBeenCalledWith('heading-1', 0);
        doc.yDoc.destroy();
    });

    it('does not record heterogeneous block-merge between plainTextOnly and rich editable blocks on Backspace', () => {
        const recordBoundary = vi.fn().mockName('recordBoundary');
        const deleteBlockById = vi.fn().mockName('deleteBlockById');
        const prevCodeBlock: any = {
            id: 'code-1',
            parentId: 'root',
            flavour: 'code',
            plainTextOnly: true,
            textLength: 10,
            setInlineRange: vi.fn().mockName('setInlineRange'),
        };
        const paraBlock: any = {
            id: 'para-1',
            parentId: 'root',
            flavour: 'paragraph',
            plainTextOnly: false,
            props: {},
            textLength: 4,
            parentBlock: { nodeType: BlockNodeType.root, childrenLength: 2 },
        };
        const doc: any = {
            prevSibling: () => prevCodeBlock,
            isEditable: () => true,
            readonlyManager: {
                assertTextWritable: () => undefined,
                assertRemovable: () => undefined,
            },
            revisions: {
                isTracking: true,
                runInGroup: (fn: () => unknown) => fn(),
                recordBoundary,
            },
            crud: { deleteBlockById },
            schemas: { get: () => ({ metadata: { isLeaf: false } }) },
        };
        const transformer = Object.create(InputTransformer.prototype) as any;
        transformer.doc = doc;
        transformer._consumeReadonlyTextDeleteKey = () => false;
        transformer._handleModelDeleteSelection = () => null;

        const preventDefault = vi.fn().mockName('preventDefault');
        const context: any = {
            preventDefault,
            get: () => ({
                selection: {
                    collapsed: true,
                    firstBlock: paraBlock,
                    start: { type: 'text', blockId: paraBlock.id, offset: 0 },
                    end: { type: 'text', blockId: paraBlock.id, offset: 0 },
                },
            }),
        };

        expect(transformer._handleBackspace(context)).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(prevCodeBlock.setInlineRange).toHaveBeenCalledWith(10);
        expect(recordBoundary).not.toHaveBeenCalled();
        expect(deleteBlockById).not.toHaveBeenCalled();
    });
});
