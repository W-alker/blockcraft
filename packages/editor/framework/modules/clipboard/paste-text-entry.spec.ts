import * as Y from 'yjs';
import { BlockNodeType, type DeltaInsert } from '../../model';
import type { IBlockSnapshot } from '../../block-std/types/block.type';
import { BlockSelection } from '../selection';
import { CoreClipboardManager } from './clipboard-manager';
import { ClipboardDataType, type ClipboardPasteCompletedEvent } from './types';
import { buildClipboardSnapshotMarkerHtml, serializeClipboardSnapshot } from './internal-clipboard';
import { BlockReadonlyError, BlockReadonlyOperation } from '../../doc/block-readonly.types';

const stacked = '我' + '\u0300'.repeat(12) + '你';
const paragraph = (children: DeltaInsert[]): IBlockSnapshot => ({
    id: 'incoming', flavour: 'paragraph', nodeType: BlockNodeType.editable, props: {}, meta: {}, children
});
const root = (children: IBlockSnapshot[]): IBlockSnapshot => ({
    id: 'incoming-root', flavour: 'root', nodeType: BlockNodeType.root, props: {}, meta: {}, children
});

function harness(plainTextOnly = false) {
    const yDoc = new Y.Doc();
    const host = document.createElement('div');
    host.setAttribute('contenteditable', 'true');
    document.body.append(host);
    const yText = yDoc.getText('anchor');
    yText.insert(0, 'headtail');
    const anchor = {
        id: 'anchor', parentId: 'root', flavour: 'paragraph', nodeType: BlockNodeType.editable,
        props: { depth: 0 }, hostElement: host, plainTextOnly, yText,
        get textLength() { return yText.length; },
        replaceText: vi.fn().mockName('replaceText').mockImplementation((offset: number, count: number, text: string) => {
            yText.delete(offset, count);
            yText.insert(offset, text);
        }),
        insertText: (offset: number, text: string, attributes: any) => yText.insert(offset, text, attributes),
        formatText: (offset: number, count: number, attributes: any) => yText.format(offset, count, attributes),
        deleteText: (offset: number, count: number) => yText.delete(offset, count),
        applyDeltaOperations: (ops: any[]) => yText.applyDelta(ops)
    };
    const live = new Map<string, any>([[anchor.id, anchor]]);
    const selection = new BlockSelection({ blockId: anchor.id, type: 'text', offset: 4, block: anchor } as any, { blockId: anchor.id, type: 'text', offset: 4, block: anchor } as any, anchor.id, id => live.get(id), () => 0);
    const adapter = { clipboardSourceAdapters: [] as any[], getAdapter: vi.fn().mockName('getAdapter') };
    const inserted: IBlockSnapshot[] = [];
    const insert = (_anchor: unknown, snapshots: IBlockSnapshot[]) => snapshots.map(snapshot => {
        inserted.push(snapshot);
        const block = { ...snapshot, textLength: 0, hostElement: host };
        live.set(block.id, block);
        return block;
    });
    let seq = 0;
    const doc = {
        config: { maxIncomingContentBytes: undefined as number | undefined, pasteTextPolicy: 'remove-stacked-marks' as 'preserve' | 'remove-stacked-marks' | undefined }, yDoc, event: { add() { }, bindHotkey() { } },
        injector: { get: () => adapter }, root: { hostElement: host },
        logger: { warn: vi.fn().mockName('warn') },
        messageService: { warn: vi.fn().mockName('warn') },
        isEditable: (block: any) => block.nodeType === BlockNodeType.editable,
        getBlockById: (id: string) => live.get(id),
        vm: { get: (id: string) => live.has(id) ? { instance: live.get(id) } : undefined },
        inputManger: { assertSelectionWritable: vi.fn().mockName('assertWritable') },
        selection: { value: selection, blur: vi.fn().mockName('blur'), replay() { }, setCursorAt: vi.fn().mockName('cursor'),
            setSelection() { }, setCursorAtBlock() { }, scrollSelectionIntoView() { } },
        crud: { transact: (fn: () => void) => yDoc.transact(fn), insertBlocksAfter: insert, insertBlocksBefore: insert },
        schemas: { createSnapshot: (flavour: string, args: any[]) => flavour === 'root'
                ? { ...root(args[1]), id: 'root-' + ++seq }
                : { ...paragraph(args[0]), id: 'p-' + ++seq, props: args[1] || {} } }
    };
    const manager = new CoreClipboardManager(doc as any);
    const events: ClipboardPasteCompletedEvent[] = [];
    manager.pasteFormatData$.subscribe(event => { if (event)
        events.push(event); });
    const paste = (formats: Record<string, string>, gap = false, textSelection = selection) => {
        const point = { type: 'gap', side: 'after', block: anchor, blockId: anchor.id };
        const state = {
            selection: gap ? { start: point, end: point, firstBlock: anchor, collapsed: true } : textSelection,
            dataTypes: Object.keys(formats),
            clipboardData: { getData: (type: string) => formats[type] || '' },
            getData: (type: string) => formats[type] || null
        };
        return manager.onPaste({ preventDefault() { }, get: () => state } as any);
    };
    return { manager, doc, anchor, adapter, events, paste, selection, inserted, host, yDoc };
}

describe('clipboard paste text safety at the write boundary', () => {
    const cleanups: Array<() => void> = [];
    const create = (plainTextOnly = false) => {
        const result = harness(plainTextOnly);
        cleanups.push(() => { result.yDoc.destroy(); result.host.remove(); });
        return result;
    };
    afterEach(() => { while (cleanups.length)
        cleanups.pop()!(); });

    for (const collapsed of [true, false]) {
        it(`keeps URL paste ${collapsed ? 'insertion' : 'formatting over selected text'} in ordinary text`, async () => {
            const { paste, anchor, selection } = create();
            const url = 'http://example.com/path';
            const range = new BlockSelection(selection.anchor, { ...selection.head, offset: collapsed ? 4 : 8 } as any, anchor.id, () => anchor as any, () => 0);
            await paste({ 'text/plain': url }, false, range);
            expect(anchor.yText.toDelta()).toEqual([
                { insert: 'head' },
                { insert: collapsed ? url : 'tail', attributes: { 'a:link': url } },
                ...(collapsed ? [{ insert: 'tail' }] : []),
            ]);
        });
    }

    const url = 'https://example.com/path';
    const link = { insert: url, attributes: { 'a:link': url } };
    const mixedCases: {
        text: string;
        lines: DeltaInsert[][];
    }[] = [
        { text: '复制链接，' + url, lines: [[{ insert: '复制链接，' }, link]] },
        { text: '复制链接，' + url + '，然后继续正文', lines: [[{ insert: '复制链接，' }, link, { insert: '，然后继续正文' }]] },
        { text: '前文\n' + url, lines: [[{ insert: '前文' }], [link]] },
        { text: url + '\n正文https://example.com/other', lines: [[link], [
                    { insert: '正文' }, { insert: 'https://example.com/other', attributes: { 'a:link': 'https://example.com/other' } },
                ]] },
    ];
    for (const { text, lines } of mixedCases) {
        it(`links only the URL spans in mixed plain text: ${JSON.stringify(text)}`, async () => {
            const { paste, anchor, inserted } = create();
            await paste({ 'text/plain': text });
            const expected = new Y.Doc();
            expected.getText('text').applyDelta([{ insert: 'head' }, ...lines[0], { insert: 'tail' }]);
            expect(anchor.yText.toDelta()).toEqual(expected.getText('text').toDelta());
            expected.destroy();
            expect(inserted.map(snapshot => snapshot.children)).toEqual(lines.slice(1));
        });
    }

    it('replaces selected text with a mixed message instead of using the message as a link target', async () => {
        const { paste, anchor, selection } = create();
        const range = new BlockSelection(selection.anchor, { ...selection.head, offset: 8 } as any, anchor.id, () => anchor as any, () => 0);
        const text = '复制链接，' + url;
        await paste({ 'text/plain': text }, false, range);
        expect(anchor.yText.toDelta()).toEqual([{ insert: 'head复制链接，' }, link]);
    });

    it('keeps URLs plain in plain-only blocks and explicit plain-text paste options', async () => {
        const plain = create(true);
        await plain.paste({ 'text/plain': '前文 ' + url });
        expect(plain.anchor.yText.toDelta()).toEqual([{ insert: 'head前文 ' + url + 'tail' }]);
        const rich = create();
        await rich.manager.applyPasteOption({ type: 'plain-text', label: '纯文本',
            payload: { kind: 'text', text: '前文 ' + url } }, rich.selection);
        expect(rich.anchor.yText.toDelta()).toEqual([{ insert: 'head前文 ' + url + 'tail' }]);
    });

    for (const plainOnly of [false, true]) {
        it(`rejects oversized ${plainOnly ? 'plain-only' : 'ordinary'} text without a live Yjs update`, async () => {
            const { paste, anchor, doc, yDoc } = create(plainOnly);
            doc.config.maxIncomingContentBytes = 100;
            const snapshots = vi.spyOn(doc.schemas, 'createSnapshot');
            const update = vi.fn().mockName('update');
            yDoc.on('update', update);
            await paste({ 'text/plain': '中'.repeat(100) });
            expect(anchor.yText.toString()).toBe('headtail');
            expect(update).not.toHaveBeenCalled();
            expect(doc.selection.blur).not.toHaveBeenCalled();
            expect(doc.messageService.warn).toHaveBeenCalledTimes(1);
            expect(snapshots).not.toHaveBeenCalled();
        });
    }

    it('rejects plain text at a gap before allocating paragraph snapshots', async () => {
        const { paste, doc, inserted } = create();
        doc.config.maxIncomingContentBytes = 100;
        const snapshots = vi.spyOn(doc.schemas, 'createSnapshot');
        await paste({ 'text/plain': '中'.repeat(100) }, true);
        expect(snapshots).not.toHaveBeenCalled();
        expect(inserted).toEqual([]);
        expect(doc.messageService.warn).toHaveBeenCalledTimes(1);
    });

    it('rejects excessive short lines before creating snapshots, but preserves trailing-line trimming', async () => {
        const { paste, doc, anchor } = create();
        doc.config.maxIncomingContentBytes = 500;
        const snapshots = vi.spyOn(doc.schemas, 'createSnapshot');
        await paste({ 'text/plain': 'x\n'.repeat(100) });
        expect(snapshots).not.toHaveBeenCalled();
        expect(anchor.yText.toString()).toBe('headtail');
        await paste({ 'text/plain': 'ok' + '\n'.repeat(1000) });
        expect(anchor.yText.toString()).toBe('headoktail');
    });

    for (const gap of [false, true]) {
        it(`uses the selected HTML adapter preflight before ${gap ? 'gap' : 'text'} conversion`, async () => {
            const { paste, doc, adapter, anchor, inserted } = create();
            const toSnapshot = vi.fn().mockName('toSnapshot');
            adapter.getAdapter.mockReturnValue({ toSnapshot, exceedsIncomingContentLimit: () => true });
            await paste({ 'text/html': '<p>large</p>', 'text/plain': 'fallback' }, gap);
            expect(toSnapshot).not.toHaveBeenCalled();
            expect(anchor.yText.toString()).toBe('headtail');
            expect(inserted).toEqual([]);
            expect(doc.selection.blur).not.toHaveBeenCalled();
            expect(doc.messageService.warn).toHaveBeenCalledTimes(1);
        });
    }

    for (const gap of [false, true]) {
        it(`rejects rich content before ${gap ? 'gap' : 'text'} insertion and source callbacks`, async () => {
            const { paste, doc, adapter, anchor, inserted } = create();
            doc.config.maxIncomingContentBytes = 100;
            const afterInsert = vi.fn().mockName('afterInsert');
            adapter.clipboardSourceAdapters.push({ prepareSnapshot: () => afterInsert });
            await paste({ [ClipboardDataType.BLOCKCRAFT_SNAPSHOT]: serializeClipboardSnapshot(root([paragraph([{ insert: 'x'.repeat(200) }])])) }, gap);
            await Promise.resolve();
            expect(inserted).toEqual([]);
            expect(anchor.yText.toString()).toBe('headtail');
            expect(afterInsert).not.toHaveBeenCalled();
        });
    }

    it('rejects parsed HTML payload, rather than measuring the HTML wrapper', async () => {
        const { paste, doc, adapter, anchor } = create();
        doc.config.maxIncomingContentBytes = 500;
        adapter.getAdapter.mockReturnValue({ toSnapshot: async () => root([paragraph([{ insert: 'x'.repeat(600) }])]) });
        await paste({ 'text/html': '<p>x</p>' });
        expect(anchor.yText.toString()).toBe('headtail');
        expect(doc.messageService.warn).toHaveBeenCalledTimes(1);
    });

    it('allows large source markup when conversion produces small collaborative content', async () => {
        const { paste, doc, adapter, anchor } = create();
        doc.config.maxIncomingContentBytes = 500;
        adapter.getAdapter.mockReturnValue({ toSnapshot: async () => root([paragraph([{ insert: 'ok' }])]) });
        await paste({ 'text/html': '<!--' + 'x'.repeat(2000) + '--><p>ok</p>' });
        expect(anchor.yText.toString()).toBe('headoktail');
        expect(doc.messageService.warn).not.toHaveBeenCalled();
    });

    it('rejects an imported snapshot option before blur and preserves the reusable payload', async () => {
        const { doc, manager, selection, anchor } = create();
        doc.config.maxIncomingContentBytes = 100;
        const snapshot = root([paragraph([{ insert: 'x'.repeat(200) }])]);
        const before = JSON.stringify(snapshot);
        expect(await manager.applyPasteOption({ type: 'markdown', label: 'Markdown', payload: { kind: 'snapshot', snapshot } }, selection)).toBeNull();
        expect(JSON.stringify(snapshot)).toBe(before);
        expect(doc.selection.blur).not.toHaveBeenCalled();
        expect(anchor.yText.toString()).toBe('headtail');
    });

    it('rejects a format switch before changing the selection or capturing undo', async () => {
        const { doc, manager, selection } = create();
        doc.config.maxIncomingContentBytes = 100;
        const stop = vi.fn().mockName('stopCapturing');
        (doc.crud as any).undoManager = { stopCapturing: stop, captureSelectionBeforeChange: vi.fn().mockName('capture') };
        vi.spyOn(manager as any, '_resolveRegionToSelection').mockReturnValue(selection);
        const caret = vi.spyOn(manager as any, '_placeCaretAtRegionStart').mockReturnValue(undefined);
        expect(await manager.replacePasteRegion({} as any, { type: 'plain-text', label: 'text', payload: { kind: 'text', text: 'x'.repeat(200) } }, true)).toBeNull();
        expect(stop).not.toHaveBeenCalled();
        expect(caret).not.toHaveBeenCalled();
    });

    for (const policy of [undefined, 'preserve'] as const) {
        it(`keeps original paste content when policy is ${String(policy)}`, async () => {
            const { paste, anchor, doc, manager, selection } = create();
            doc.config.pasteTextPolicy = policy;
            await paste({ 'text/plain': stacked });
            expect(anchor.yText.toString()).toBe('head' + stacked + 'tail');
            const snapshot = root([paragraph([{ insert: stacked }])]);
            await manager.applyPasteOption({ type: 'html', label: '格式', payload: { kind: 'snapshot', snapshot } }, selection);
            expect(anchor.yText.toString()).toBe('head' + stacked.repeat(2) + 'tail');
        });
    }

    for (const plainTextOnly of [false, true]) {
        it(`normalizes before the first model write in ${plainTextOnly ? 'plain-only' : 'ordinary'} blocks`, async () => {
            const { paste, anchor } = create(plainTextOnly);
            await paste({ 'text/plain': stacked });
            expect(anchor.replaceText).toHaveBeenCalledWith(4, 0, '我你');
            expect(anchor.yText.toString()).toBe('head我你tail');
        });
    }

    it('does not erase a target when plain text normalizes to empty', async () => {
        const { paste, anchor } = create();
        expect(await paste({ 'text/plain': '\u0300'.repeat(12) })).toBe(false);
        expect(anchor.replaceText).not.toHaveBeenCalled();
        expect(anchor.yText.toString()).toBe('headtail');
    });

    for (const format of ['internal', 'web-internal', 'html-marker']) {
        it(`normalizes ${format} snapshots across formatting before merge and alternative caching`, async () => {
            const { paste, anchor, events } = create();
            const snapshot = root([paragraph([
                    { insert: '我' + '\u0300'.repeat(5), attributes: { 'a:bold': true } },
                    { insert: '\u0300'.repeat(7) + '你', attributes: { 'a:italic': true } }
                ])]);
            const formats: Record<string, string> = format === 'html-marker'
                ? { 'text/html': buildClipboardSnapshotMarkerHtml(snapshot) }
                : { [format === 'internal' ? ClipboardDataType.BLOCKCRAFT_SNAPSHOT
                        : `web ${ClipboardDataType.BLOCKCRAFT_SNAPSHOT}`]: serializeClipboardSnapshot(snapshot) };
            await paste({ ...formats, 'text/plain': stacked, 'text/markdown': '# ' + stacked });
            expect(anchor.yText.toString()).toBe('head我你tail');
            expect(anchor.yText.toDelta().filter((op: any) => op.attributes)).toEqual([
                { insert: '我', attributes: { 'a:bold': true } }, { insert: '你', attributes: { 'a:italic': true } }
            ]);
            expect(events[0].plainText).toBe('我你');
            expect(events[0].markdownText).toBe('# 我你');
            expect((events[0].htmlSnapshot!.children as IBlockSnapshot[])[0].children).toEqual([
                { insert: '我', attributes: { 'a:bold': true } }, { insert: '你', attributes: { 'a:italic': true } }
            ]);
        });
    }

    it('normalizes an asynchronously parsed HTML snapshot before its first write', async () => {
        const { paste, anchor, adapter } = create();
        adapter.getAdapter.mockReturnValue({ toSnapshot: async () => root([paragraph([{ insert: stacked }])]) });
        await paste({ 'text/html': '<p>' + stacked + '</p>' });
        expect(anchor.yText.toString()).toBe('head我你tail');
    });

    it('normalizes after source preparation so a source hook cannot reintroduce a run', async () => {
        const { paste, anchor, adapter } = create();
        adapter.clipboardSourceAdapters = [{
                parseStructured: () => root([paragraph([{ insert: 'before' }])]),
                prepareSnapshot: (snapshot: IBlockSnapshot) => {
                    (snapshot.children as IBlockSnapshot[])[0].children = [{ insert: stacked }];
                }
            }];
        await paste({ 'application/custom': 'source' });
        expect(anchor.yText.toString()).toBe('head我你tail');
    });

    it('lets a gap source hook shrink plain text before the content budget is checked', async () => {
        const { paste, adapter, doc, inserted } = create();
        doc.config.maxIncomingContentBytes = 500;
        adapter.clipboardSourceAdapters = [{ prepareSnapshot: (snapshot: IBlockSnapshot) => {
                    snapshot.children = [paragraph([{ insert: 'small' }])];
                } }];
        await paste({ 'text/plain': '中'.repeat(1000) }, true);
        expect(inserted[0].children).toEqual([{ insert: 'small' }]);
        expect(doc.messageService.warn).not.toHaveBeenCalled();
    });

    it('normalizes gap paste paragraphs before structural insertion', async () => {
        const { paste, inserted } = create();
        await paste({ 'text/plain': stacked + '\n普通 cafe\u0301' }, true);
        expect(inserted.map(block => block.children)).toEqual([[{ insert: '我你' }], [{ insert: '普通 cafe\u0301' }]]);
    });

    it('normalizes text and snapshot format options while keeping reusable options unchanged', async () => {
        const { manager, selection, anchor } = create();
        const snapshot = root([paragraph([{ insert: stacked, attributes: { 'a:bold': true } }])]);
        await manager.applyPasteOption({ type: 'html', label: '格式', payload: { kind: 'snapshot', snapshot } }, selection);
        expect(anchor.yText.toString()).toBe('head我你tail');
        expect((snapshot.children as IBlockSnapshot[])[0].children).toEqual([{ insert: stacked, attributes: { 'a:bold': true } }]);
        await manager.applyPasteOption({ type: 'plain-text', label: '文本', payload: { kind: 'text', text: stacked } }, selection);
        expect(anchor.yText.toString()).toBe('head我你我你tail');
    });

    it('respects existing readonly rejection before a paste write', async () => {
        const { paste, anchor, doc } = create();
        doc.inputManger.assertSelectionWritable.mockImplementation(() => {
            throw new BlockReadonlyError({ operation: BlockReadonlyOperation.Paste, blockIds: ['anchor'], source: { kind: 'document' } });
        });
        expect(await paste({ 'text/plain': stacked })).toBe(false);
        expect(anchor.yText.toString()).toBe('headtail');
    });
});
