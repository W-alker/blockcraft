import * as Y from 'yjs';
import { ORIGIN_NO_RECORD } from './origins';
import { clearPendingFileUploads, trackPendingFileUpload } from './pending-file-uploads';

describe('文档销毁时清理本机未完成上传', () => {
    function harness() {
        const yDoc = new Y.Doc();
        const blocks = yDoc.getMap<Y.Map<unknown>>('blocks');
        const locked = new Set<string>();
        const doc = {
            yDoc, isReadonly: false,
            model: { getPrimitiveProp: (id: string, key: string) => blocks.get(id)?.get(key) },
            readonlyManager: { isReadonly: (id: string) => locked.has(id) },
            crud: {
                transact: vi.fn().mockName('transact').mockImplementation((fn: () => void, origin: unknown) => yDoc.transact(fn, origin)),
                updateBlockProps: vi.fn().mockName('updateBlockProps').mockImplementation((id: string, patch: object) => {
                    for (const [key, value] of Object.entries(patch))
                        blocks.get(id)!.set(key, value);
                }),
            },
        };
        const add = (id: string, key: 'src' | 'url', value = `local://${id}`) => {
            const props = new Y.Map<unknown>([[key, value], ['name', `${id}.file`]]);
            blocks.set(id, props);
            return props;
        };
        return { doc: doc as unknown as BlockCraft.Doc, state: doc, yDoc, blocks, locked, add };
    }

    it('一次事务清空所有登记地址，保留文件信息且不新增撤销历史', () => {
        const h = harness();
        const image = h.add('image', 'src');
        const video = h.add('video', 'url');
        const audio = h.add('audio', 'url');
        const attachment = h.add('attachment', 'url');
        const undo = new Y.UndoManager(h.blocks, { trackedOrigins: new Set([null]) });
        const handles = [trackPendingFileUpload(h.doc, 'image', 'src', 'local://image'),
            ...['video', 'audio', 'attachment'].map(id => trackPendingFileUpload(h.doc, id, 'url', `local://${id}`))];
        clearPendingFileUploads(h.doc);
        expect(image.get('src')).toBe('');
        for (const props of [video, audio, attachment])
            expect(props.get('url')).toBe('');
        expect(attachment.get('name')).toBe('attachment.file');
        expect(handles.every(handle => handle.cancelled)).toBe(true);
        expect(handles.every(handle => handle.signal.aborted)).toBe(true);
        expect(h.state.crud.transact).toHaveBeenCalledTimes(1);
        expect(h.state.crud.transact).toHaveBeenCalledWith(expect.any(Function), ORIGIN_NO_RECORD);
        expect(undo.undoStack.length).toBe(0);
        undo.destroy();
        h.yDoc.destroy();
    });

    it('协同端和未登记的地址不被误清理', () => {
        const h = harness();
        const peer = h.add('peer', 'url');
        const ready = h.add('ready', 'src', 'https://cdn.test/image.png');
        clearPendingFileUploads(h.doc);
        expect(peer.get('url')).toBe('local://peer');
        expect(ready.get('src')).toBe('https://cdn.test/image.png');
        expect(h.state.crud.transact).not.toHaveBeenCalled();
        h.yDoc.destroy();
    });

    it('已成功的本地地址也保留，不通过 Blob 协议推断上传状态', () => {
        const h = harness();
        const props = h.add('offline', 'src', 'blob:offline-image');
        const handle = trackPendingFileUpload(h.doc, 'offline', 'src', 'blob:offline-image');
        handle.complete();
        clearPendingFileUploads(h.doc);
        expect(props.get('src')).toBe('blob:offline-image');
        expect(handle.cancelled).toBe(false);
        h.yDoc.destroy();
    });

    it('地址已被远端或新文件替换时不清空新值', () => {
        const h = harness();
        const props = h.add('image', 'src');
        const handle = trackPendingFileUpload(h.doc, 'image', 'src', 'local://image');
        props.set('src', 'https://cdn.test/new.png');
        clearPendingFileUploads(h.doc);
        expect(props.get('src')).toBe('https://cdn.test/new.png');
        expect(handle.cancelled).toBe(true);
        expect(h.state.crud.updateBlockProps).not.toHaveBeenCalled();
        h.yDoc.destroy();
    });

    it('已删除块不会被清理复活，块视图是否挂载不影响清理', () => {
        const h = harness();
        h.add('deleted', 'url');
        const offscreen = h.add('offscreen', 'src');
        trackPendingFileUpload(h.doc, 'deleted', 'url', 'local://deleted');
        trackPendingFileUpload(h.doc, 'offscreen', 'src', 'local://offscreen');
        h.blocks.delete('deleted');
        clearPendingFileUploads(h.doc);
        expect(h.blocks.has('deleted')).toBe(false);
        expect(offscreen.get('src')).toBe('');
        h.yDoc.destroy();
    });

    it('失败但仍保留临时地址的任务继续参与关闭清理', () => {
        const h = harness();
        const props = h.add('failed', 'url');
        const handle = trackPendingFileUpload(h.doc, 'failed', 'url', 'local://failed');
        handle.settle();
        clearPendingFileUploads(h.doc);
        expect(props.get('url')).toBe('');
        h.yDoc.destroy();
    });

    for (const readonly of ['document', 'block']) {
        it(`保留${readonly}只读权限，不将清理当成权限绕过`, () => {
            const h = harness();
            const props = h.add('locked', 'url');
            if (readonly === 'document')
                h.state.isReadonly = true;
            else
                h.locked.add('locked');
            trackPendingFileUpload(h.doc, 'locked', 'url', 'local://locked');
            clearPendingFileUploads(h.doc);
            expect(props.get('url')).toBe('local://locked');
            expect(h.state.crud.updateBlockProps).not.toHaveBeenCalled();
            h.yDoc.destroy();
        });
    }

    it('旧任务完成不注销新任务，重复销毁没有额外写入', () => {
        const h = harness();
        const props = h.add('image', 'src');
        const old = trackPendingFileUpload(h.doc, 'image', 'src', 'local://image');
        props.set('src', 'local://new');
        const current = trackPendingFileUpload(h.doc, 'image', 'src', 'local://new');
        old.complete();
        expect(old.cancelled).toBe(true);
        expect(old.signal.aborted).toBe(true);
        clearPendingFileUploads(h.doc);
        clearPendingFileUploads(h.doc);
        expect(props.get('src')).toBe('');
        expect(current.cancelled).toBe(true);
        expect(h.state.crud.updateBlockProps).toHaveBeenCalledTimes(1);
        h.yDoc.destroy();
    });
});
