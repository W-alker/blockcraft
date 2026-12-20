import * as Y from 'yjs';
import { BlockNodeType, type DeltaInsert } from '../../model';
import type { IBlockSnapshot } from '../../block-std/types/block.type';
import { BlockSelection } from '../selection';
import { CoreClipboardManager } from './clipboard-manager';
import { ClipboardDataType, type ClipboardPasteCompletedEvent, type ClipboardPasteOption } from './types';
import { serializeClipboardSnapshot } from './internal-clipboard';
import { MAX_PASTE_INDENT_DEPTH, rebasePasteSnapshotsDepth } from './paste-utils';

const editableSnapshot = (text: string, depth?: number, flavour: BlockCraft.BlockFlavour = 'paragraph', id = 'incoming'): IBlockSnapshot => ({
    id,
    flavour,
    nodeType: BlockNodeType.editable,
    props: depth === undefined ? {} : { depth },
    meta: {},
    children: [{ insert: text }],
});

const rootSnapshot = (children: IBlockSnapshot[]): IBlockSnapshot => ({
    id: 'incoming-root',
    flavour: 'root',
    nodeType: BlockNodeType.root,
    props: {},
    meta: {},
    children,
});

function createHarness(anchorDepth: number, anchorText = 'headtail', cursorOffset = anchorText.length) {
    const yDoc = new Y.Doc();
    const host = document.createElement('div');
    host.setAttribute('contenteditable', 'true');
    document.body.append(host);

    const live = new Map<string, any>();
    const makeLiveEditable = (id: string, text: string, depth: number, flavour: BlockCraft.BlockFlavour = 'paragraph') => {
        const yText = yDoc.getText(id);
        if (text)
            yText.insert(0, text);
        const block: any = {
            id,
            parentId: 'root',
            flavour,
            nodeType: BlockNodeType.editable,
            props: { depth },
            hostElement: host,
            plainTextOnly: false,
            yText,
            get textLength() { return yText.length; },
            textDeltas: () => yText.toDelta(),
            replaceText: (offset: number, count: number, next: string) => {
                yText.delete(offset, count);
                yText.insert(offset, next);
            },
            insertText: (offset: number, next: string, attributes?: any) => yText.insert(offset, next, attributes),
            formatText: (offset: number, count: number, attributes?: any) => yText.format(offset, count, attributes),
            deleteText: (offset: number, count: number) => yText.delete(offset, count),
            applyDeltaOperations: (ops: any[]) => yText.applyDelta(ops),
        };
        live.set(id, block);
        return block;
    };

    const anchor = makeLiveEditable('anchor', anchorText, anchorDepth);
    const order: string[] = [anchor.id];
    const insertBatches: IBlockSnapshot[][] = [];

    const insertSnapshots = (target: {
        id: string;
    }, snapshots: IBlockSnapshot[], side: 'before' | 'after') => {
        insertBatches.push(snapshots);
        const idx = order.indexOf(target.id);
        const insertAt = idx >= 0 ? (side === 'after' ? idx + 1 : idx) : order.length;
        const created = snapshots.map(snapshot => {
            if (snapshot.nodeType === BlockNodeType.editable) {
                const text = (snapshot.children as DeltaInsert[])
                    .map(d => typeof d.insert === 'string' ? d.insert : '')
                    .join('');
                return makeLiveEditable(snapshot.id, text, snapshot.props?.depth ?? 0, snapshot.flavour);
            }
            const block = { ...snapshot, parentId: 'root', hostElement: host };
            live.set(block.id, block);
            return block;
        });
        order.splice(insertAt, 0, ...created.map(b => b.id));
        return created;
    };

    const selection = new BlockSelection({ blockId: anchor.id, type: 'text', offset: cursorOffset, block: anchor } as any, { blockId: anchor.id, type: 'text', offset: cursorOffset, block: anchor } as any, anchor.id, id => live.get(id), () => 0);

    let seq = 0;
    const doc = {
        config: {},
        yDoc,
        event: { add() { }, bindHotkey() { } },
        injector: { get: () => ({ clipboardSourceAdapters: [], getAdapter: () => undefined }) },
        root: { hostElement: host },
        logger: { warn: vi.fn().mockName('warn') },
        messageService: { warn: vi.fn().mockName('warn') },
        readonlyManager: { assertInsertable: vi.fn().mockName('assertInsertable') },
        isEditable: (block: any) => block?.nodeType === BlockNodeType.editable,
        getBlockById: (id: string) => live.get(id),
        vm: { get: (id: string) => live.has(id) ? { instance: live.get(id) } : undefined },
        inputManger: {
            assertSelectionWritable: vi.fn().mockName('assertWritable'),
            deleteByRange: (sel: BlockCraft.Selection) => {
                if (sel.isInSameBlock && sel.start.type === 'text' && sel.end.type === 'text') {
                    const block = live.get(sel.start.blockId);
                    block?.deleteText(sel.start.offset, sel.end.offset - sel.start.offset);
                    return;
                }
                const startIdx = order.indexOf(sel.start.blockId);
                const endIdx = order.indexOf(sel.end.blockId);
                if (sel.start.type === 'text') {
                    const first = live.get(sel.start.blockId);
                    first?.deleteText(sel.start.offset, first.textLength - sel.start.offset);
                }
                if (startIdx >= 0 && endIdx > startIdx) {
                    const removed = order.splice(startIdx + 1, endIdx - startIdx);
                    removed.forEach(id => live.delete(id));
                }
            },
        },
        selection: {
            value: selection,
            blur: vi.fn().mockName('blur'),
            replay() { },
            setCursorAt: vi.fn().mockName('cursor'),
            setSelection() { },
            setCursorAtBlock() { },
            scrollSelectionIntoView() { },
            createSelection: (json: any) => new BlockSelection({ ...json.anchor, block: live.get(json.anchor.blockId) } as any, { ...json.head, block: live.get(json.head.blockId) } as any, json.commonParent, id => live.get(id), (a, b) => order.indexOf(a) - order.indexOf(b)),
        },
        crud: {
            undoManager: { stopCapturing() { }, captureSelectionBeforeChange() { } },
            transact: (fn: () => void) => yDoc.transact(fn),
            insertBlocksAfter: (target: {
                id: string;
            }, snapshots: IBlockSnapshot[]) => insertSnapshots(target, snapshots, 'after'),
            insertBlocksBefore: (target: {
                id: string;
            }, snapshots: IBlockSnapshot[]) => insertSnapshots(target, snapshots, 'before'),
        },
        schemas: {
            createSnapshot: (flavour: string, args: any[]) => {
                if (flavour === 'root')
                    return { ...rootSnapshot(args[1]), id: `root-${++seq}` };
                const rawChildren = args[0];
                const children: DeltaInsert[] = Array.isArray(rawChildren)
                    ? rawChildren
                    : [{ insert: String(rawChildren ?? '') }];
                return {
                    id: `${flavour}-${++seq}`,
                    flavour: flavour as BlockCraft.BlockFlavour,
                    nodeType: BlockNodeType.editable,
                    props: { ...(args[1] || {}) },
                    meta: {},
                    children,
                };
            },
        },
    };

    const manager = new CoreClipboardManager(doc as any);
    const events: ClipboardPasteCompletedEvent[] = [];
    manager.pasteFormatData$.subscribe(event => { if (event)
        events.push(event); });

    const pasteSnapshot = (children: IBlockSnapshot[], opts?: {
        selection?: any;
        plainText?: string;
    }) => {
        const formats: Record<string, string> = {
            [ClipboardDataType.BLOCKCRAFT_SNAPSHOT]: serializeClipboardSnapshot(rootSnapshot(children)),
        };
        if (opts?.plainText !== undefined) {
            formats[ClipboardDataType.TEXT] = opts.plainText;
        }
        const state = {
            selection: opts?.selection ?? selection,
            dataTypes: Object.keys(formats),
            clipboardData: { getData: (type: string) => formats[type] || '' },
            getData: (type: string) => formats[type] || null,
        };
        return manager.onPaste({ preventDefault() { }, get: () => state } as any);
    };

    return {
        manager, doc, anchor, live, order, insertBatches, events,
        makeLiveEditable, pasteSnapshot,
        cleanup: () => { yDoc.destroy(); host.remove(); },
    };
}

describe('rebasePasteSnapshotsDepth', () => {
    it('stacks relative indentation onto targetDepth for regular selections', () => {
        const snapshots = [
            editableSnapshot('a', 0),
            editableSnapshot('b', 1),
            editableSnapshot('c', 2),
        ];
        rebasePasteSnapshotsDepth(snapshots, 2);
        expect(snapshots.map(s => s.props.depth)).toEqual([2, 3, 4]);
    });

    it('normalizes indented subtrees before rebasing instead of summing absolute depths', () => {
        const toSame = [editableSnapshot('a', 2), editableSnapshot('b', 3)];
        rebasePasteSnapshotsDepth(toSame, 2);
        expect(toSame.map(s => s.props.depth)).toEqual([2, 3]);

        const toRoot = [editableSnapshot('a', 2), editableSnapshot('b', 3)];
        rebasePasteSnapshotsDepth(toRoot, 0);
        expect(toRoot.map(s => s.props.depth)).toEqual([0, 1]);
    });

    it('clamps partial cross-level selections at targetDepth so content never escapes left', () => {
        const snapshots = [
            editableSnapshot('a1', 2),
            editableSnapshot('a1-1', 3),
            editableSnapshot('b', 1),
            editableSnapshot('b1', 2),
        ];
        rebasePasteSnapshotsDepth(snapshots, 2);
        expect(snapshots.map(s => s.props.depth)).toEqual([2, 3, 2, 2]);
    });

    it('caps rebased depths at MAX_PASTE_INDENT_DEPTH', () => {
        const snapshots = [
            editableSnapshot('a', 0),
            editableSnapshot('b', 1),
            editableSnapshot('c', 2),
            editableSnapshot('d', 3),
        ];
        rebasePasteSnapshotsDepth(snapshots, 7);
        expect(snapshots.map(s => s.props.depth)).toEqual([
            7,
            MAX_PASTE_INDENT_DEPTH,
            MAX_PASTE_INDENT_DEPTH,
            MAX_PASTE_INDENT_DEPTH,
        ]);
    });

    it('does not pull depths below an already out-of-range targetDepth', () => {
        const snapshots = [editableSnapshot('a', 0), editableSnapshot('b', 1)];
        rebasePasteSnapshotsDepth(snapshots, 10);
        expect(snapshots.map(s => s.props.depth)).toEqual([10, 10]);
    });

    it('rebases only top-level snapshots and leaves nested container children untouched', () => {
        const nestedChildA = editableSnapshot('inside-0', 0);
        const nestedChildB = editableSnapshot('inside-1', 1);
        const container: IBlockSnapshot = {
            id: 'callout-1',
            flavour: 'callout',
            nodeType: BlockNodeType.block,
            props: { depth: 0 },
            meta: {},
            children: [nestedChildA, nestedChildB],
        };
        const sibling = editableSnapshot('after', 1);

        rebasePasteSnapshotsDepth([container, sibling], 2);

        expect(container.props.depth).toBe(2);
        expect(sibling.props.depth).toBe(3);
        expect(nestedChildA.props.depth).toBe(0);
        expect(nestedChildB.props.depth).toBe(1);
    });

    it('keeps undefined depth untouched when rebased depth stays 0 and sanitizes invalid values', () => {
        const implicitZero = editableSnapshot('plain');
        rebasePasteSnapshotsDepth([implicitZero], 0);
        expect('depth' in implicitZero.props).toBe(false);

        const messy = [editableSnapshot('a', -3), editableSnapshot('b', 1.9)];
        rebasePasteSnapshotsDepth(messy, Number.NaN);
        expect(messy.map(s => s.props.depth)).toEqual([0, 1]);
    });
});

describe('ClipboardManager – paste indentation rebasing', () => {
    const cleanups: Array<() => void> = [];
    afterEach(() => { while (cleanups.length)
        cleanups.pop()!(); });

    it('stacks relative depths on onPaste when first paragraph merges into indented target', async () => {
        const h = createHarness(2, 'base', 4);
        cleanups.push(h.cleanup);

        await h.pasteSnapshot([
            editableSnapshot('A', 0),
            editableSnapshot('B', 1),
            editableSnapshot('C', 2),
        ]);

        expect(h.order.map(id => h.live.get(id).props.depth)).toEqual([2, 3, 4]);
        expect(h.anchor.yText.toString()).toBe('baseA');
    });

    it('rebases indented subtrees down to targetDepth=0 without skipping levels', async () => {
        const h = createHarness(0, 'top', 3);
        cleanups.push(h.cleanup);

        await h.pasteSnapshot([
            editableSnapshot('sub1', 2),
            editableSnapshot('sub2', 3),
        ]);

        expect(h.order.map(id => h.live.get(id).props.depth)).toEqual([0, 1]);
    });

    it('preserves split tail depth and stacks middle pasted blocks when pasting mid-paragraph', async () => {
        const h = createHarness(2, 'headtail', 4);
        cleanups.push(h.cleanup);

        await h.pasteSnapshot([
            editableSnapshot('A', 0),
            editableSnapshot('B', 1),
        ]);

        expect(h.order.map(id => [h.live.get(id).yText.toString(), h.live.get(id).props.depth])).toEqual([
            ['headA', 2],
            ['B', 3],
            ['tail', 2],
        ]);
    });

    it('rebases all pasted blocks when the first block does not merge with target flavour', async () => {
        const h = createHarness(2, 'intro', 5);
        cleanups.push(h.cleanup);

        await h.pasteSnapshot([
            editableSnapshot('item 1', 0, 'bullet'),
            editableSnapshot('item 2', 1, 'bullet'),
        ]);

        expect(h.order.map(id => [h.live.get(id).flavour, h.live.get(id).props.depth])).toEqual([
            ['paragraph', 2],
            ['bullet', 2],
            ['bullet', 3],
        ]);
    });

    it('uses the selection start block depth when pasting across blocks', async () => {
        const h = createHarness(2, 'start', 5);
        cleanups.push(h.cleanup);
        const tail = h.makeLiveEditable('tail', 'end', 0);
        h.order.push(tail.id);

        const crossSelection = new BlockSelection({ blockId: h.anchor.id, type: 'text', offset: 2, block: h.anchor } as any, { blockId: tail.id, type: 'text', offset: 2, block: tail } as any, 'root', id => h.live.get(id), (a, b) => h.order.indexOf(a) - h.order.indexOf(b));

        await h.pasteSnapshot([
            editableSnapshot('X', 0),
            editableSnapshot('Y', 1),
        ], { selection: crossSelection });

        expect(h.order.map(id => h.live.get(id).props.depth)).toEqual([2, 3]);
    });

    it('keeps savedHtmlSnapshot raw and stays idempotent across paste format switches', async () => {
        const h = createHarness(2, 'base', 4);
        cleanups.push(h.cleanup);

        await h.pasteSnapshot([
            editableSnapshot('A', 0),
            editableSnapshot('B', 1),
            editableSnapshot('C', 2),
        ], { plainText: 'A\nB\nC' });

        expect(h.order.map(id => h.live.get(id).props.depth)).toEqual([2, 3, 4]);
        const completed = h.events[h.events.length - 1];
        expect(completed?.htmlSnapshot).toBeTruthy();
        expect(completed?.region).toBeTruthy();
        expect((completed!.htmlSnapshot!.children as IBlockSnapshot[]).map(c => c.props.depth)).toEqual([0, 1, 2]);

        const plainOption: ClipboardPasteOption = {
            type: 'plain-text',
            label: '纯文本',
            payload: { kind: 'text', text: 'A\nB\nC' },
        };
        const richOption: ClipboardPasteOption = {
            type: 'html',
            label: '保留格式',
            payload: { kind: 'snapshot', snapshot: completed!.htmlSnapshot! },
        };

        const switchedToPlain = await h.manager.replacePasteRegion(completed!.region!, plainOption, true);
        expect(switchedToPlain?.region).toBeTruthy();
        expect(h.order.map(id => h.live.get(id).props.depth)).toEqual([2, 2, 2]);

        const switchedBackToRich = await h.manager.replacePasteRegion(switchedToPlain!.region!, richOption, true);
        expect(switchedBackToRich?.region).toBeTruthy();
        expect(h.order.map(id => h.live.get(id).props.depth)).toEqual([2, 3, 4]);
    });

    it('rebases structured snapshots onto gapBlock depth during gap paste', async () => {
        const h = createHarness(0, 'anchor', 0);
        cleanups.push(h.cleanup);

        const voidBlock = {
            id: 'divider-1',
            parentId: 'root',
            flavour: 'divider',
            nodeType: BlockNodeType.void,
            props: { depth: 2 },
            hostElement: h.anchor.hostElement,
        };
        h.live.set(voidBlock.id, voidBlock);
        h.order.push(voidBlock.id);

        const gapPoint = { type: 'gap', side: 'after', block: voidBlock, blockId: voidBlock.id };
        const gapSelection = { start: gapPoint, end: gapPoint, firstBlock: voidBlock, collapsed: true };

        await h.pasteSnapshot([
            editableSnapshot('G1', 0),
            editableSnapshot('G2', 1),
        ], { selection: gapSelection });

        expect(h.order.map(id => [id === 'anchor' ? 'anchor' : h.live.get(id).flavour, h.live.get(id).props.depth])).toEqual([
            ['anchor', 0],
            ['divider', 2],
            ['paragraph', 2],
            ['paragraph', 3],
        ]);
        const completed = h.events[h.events.length - 1];
        expect((completed?.htmlSnapshot?.children as IBlockSnapshot[]).map(c => c.props.depth)).toEqual([0, 1]);
    });
});
