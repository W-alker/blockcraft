import type { Mock } from "vitest";
import { Subject } from 'rxjs';
import * as Y from 'yjs';
import { DOC_FILE_SERVICE_TOKEN } from '../angular/host-service-tokens';
import type { IBlockSnapshot } from '../block-std';
import type { DocAttachmentInfo, DocFilePort } from '../ports/file';
import type { IBlockModelContentChange, IBlockModelStructureChange } from './model-graph';
import { ORIGIN_NO_RECORD } from './origins';
import { DocUploadManager, formatPeerUploadLabel, type DocUploadAwarenessPort, type DocUploadConfig, } from './upload-manager';

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

class MockAwareness implements DocUploadAwarenessPort {
    private readonly states = new Map<number, Record<string, unknown>>();
    private readonly listeners = new Set<(...args: any[]) => void>();
    readonly setLocalCalls: Array<{
        field: string;
        value: unknown;
    }> = [];

    constructor(readonly clientID: number) {
        this.states.set(clientID, {});
    }

    getStates(): Map<number, Record<string, unknown>> {
        return this.states;
    }

    getLocalState(): Record<string, unknown> | null {
        return this.states.get(this.clientID) ?? null;
    }

    setLocalStateField(field: string, value: unknown): void {
        this.setLocalCalls.push({ field, value });
        const current = { ...(this.states.get(this.clientID) ?? {}) };
        if (value === null || value === undefined) {
            delete current[field];
        }
        else {
            current[field] = value;
        }
        this.states.set(this.clientID, current);
        this.emitChange();
    }

    setRemoteState(clientId: number, state: Record<string, unknown> | null): void {
        if (state === null) {
            this.states.delete(clientId);
        }
        else {
            this.states.set(clientId, state);
        }
        this.emitChange();
    }

    on(_event: 'change' | 'update', cb: (...args: any[]) => void): void {
        this.listeners.add(cb);
    }

    off(_event: 'change' | 'update', cb: (...args: any[]) => void): void {
        this.listeners.delete(cb);
    }

    private emitChange(): void {
        for (const cb of this.listeners)
            cb();
    }
}

describe('DocUploadManager', () => {
    function createHarness(config?: DocUploadConfig) {
        const yDoc = new Y.Doc();
        const yBlockMap = yDoc.getMap<Y.Map<unknown>>('blocks');
        const structureChange$ = new Subject<IBlockModelStructureChange>();
        const contentChange$ = new Subject<IBlockModelContentChange>();
        const locked = new Set<string>();
        const localFiles = new Map<string, File>();

        const fileService = {
            uploadImg: vi.fn().mockName('uploadImg'),
            uploadVideo: vi.fn().mockName('uploadVideo'),
            uploadAttachment: vi.fn().mockName('uploadAttachment'),
            previewAttachment: vi.fn().mockName('previewAttachment'),
            downloadAttachment: vi.fn().mockName('downloadAttachment'),
            previewImg: vi.fn().mockName('previewImg'),
            createObjectURL: vi.fn().mockName('createObjectURL').mockImplementation((file: File) => {
                const key = `__blockcraft_local__:blob:${localFiles.size + 1}`;
                localFiles.set(key, file);
                return key;
            }),
            getFileByObjectURL: vi.fn().mockName('getFileByObjectURL').mockImplementation((url: string) => localFiles.get(url)),
            getFilePreviewURLByObjectURL: vi.fn().mockName('getFilePreviewURLByObjectURL').mockImplementation((url: string) => url),
            removeObjectURL: vi.fn().mockName('removeObjectURL').mockImplementation((url: string) => {
                localFiles.delete(url);
            }),
            isLocalObjectURL: vi.fn().mockName('isLocalObjectURL').mockImplementation((url: string) => url.startsWith('__blockcraft_local__:')),
            isOverMaxSize: vi.fn().mockName('isOverMaxSize').mockReturnValue(false),
            inputFiles: vi.fn().mockName('inputFiles'),
        } as unknown as DocFilePort & {
            uploadImg: Mock;
            uploadVideo: Mock;
            uploadAttachment: Mock;
            removeObjectURL: Mock;
        };

        const addBlock = (id: string, flavour: string, props: Record<string, unknown>) => {
            const yProps = new Y.Map<unknown>(Object.entries(props));
            const yBlock = new Y.Map<unknown>([
                ['flavour', flavour],
                ['props', yProps],
            ]);
            yBlockMap.set(id, yBlock);
            return yProps;
        };

        const deleteBlock = (id: string) => {
            yBlockMap.delete(id);
            structureChange$.next({
                revision: 1,
                reachableAddedIds: [],
                reachableRemovedIds: [id],
                affectedParentIds: ['root'],
            });
        };

        const updatePropExternally = (id: string, key: string, value: unknown) => {
            const yProps = yBlockMap.get(id)?.get('props') as Y.Map<unknown> | undefined;
            yProps?.set(key, value);
            contentChange$.next({
                blockIds: [id],
                kinds: ['props'],
                origin: 'remote',
                local: false,
                isUndoRedo: false,
            });
        };

        const doc: any = {
            yDoc,
            yBlockMap,
            isReadonly: false,
            injector: {
                get: (token: unknown) => (token === DOC_FILE_SERVICE_TOKEN ? fileService : null),
            },
            messageService: { warn: vi.fn().mockName('warn') },
            readonlyManager: {
                isReadonly: (id: string) => locked.has(id),
            },
            model: {
                structureChange$,
                contentChange$,
                exists: (id: string) => yBlockMap.has(id),
                getPrimitiveProp: (id: string, key: string) => {
                    const yProps = yBlockMap.get(id)?.get('props') as Y.Map<unknown> | undefined;
                    return yProps?.get(key);
                },
            },
            crud: {
                transact: vi.fn().mockName('transact').mockImplementation((fn: () => void, origin?: unknown) => {
                    yDoc.transact(fn, origin);
                }),
                updateBlockProps: vi.fn().mockName('updateBlockProps').mockImplementation((id: string, patch: Record<string, unknown>) => {
                    const yProps = yBlockMap.get(id)?.get('props') as Y.Map<unknown> | undefined;
                    if (!yProps)
                        throw new Error(`Block not found: ${id}`);
                    for (const [k, v] of Object.entries(patch)) {
                        if (v === null)
                            yProps.delete(k);
                        else
                            yProps.set(k, v);
                    }
                }),
            },
        };

        const manager = new DocUploadManager(doc as BlockCraft.Doc, config);
        doc.uploads = manager;

        return {
            doc,
            yDoc,
            yBlockMap,
            manager,
            fileService,
            locked,
            addBlock,
            deleteBlock,
            updatePropExternally,
            cleanup: () => {
                manager.dispose();
                yDoc.destroy();
            },
        };
    }

    async function flushMicrotasks(rounds = 6) {
        for (let i = 0; i < rounds; i++)
            await Promise.resolve();
    }

    it('strips localObjectURL before Yjs write, publishes Awareness before insert, and writes Yjs before clearing Awareness', async () => {
        const h = createHarness();
        const awareness = new MockAwareness(1);
        h.manager.attachAwareness(awareness, () => ({ id: 'u1', name: '威震天' }));

        const file = new File(['hello'], '方案.pdf', { type: 'application/pdf' });
        const localUrl = h.fileService.createObjectURL(file);
        const snapshot: IBlockSnapshot = {
            id: 'att-1',
            flavour: 'attachment',
            nodeType: 'void' as any,
            props: { url: localUrl, name: '方案.pdf', size: file.size, type: file.type },
            meta: {},
            children: [],
        };

        const uploadDeferred = deferred<DocAttachmentInfo>();
        h.fileService.uploadAttachment.mockReturnValue(uploadDeferred.promise);

        const prepared = h.manager.prepareSnapshotsForInsert([snapshot]);
        expect(prepared).not.toBeNull();
        // 关键不变量 1：写入 Yjs 的快照绝不含 __blockcraft_local__
        expect(prepared!.snapshots[0].props['url']).toBe('');
        // 关键不变量 2：insertBlocks 事务前 Awareness 已提前发布
        const stagedUploads = awareness.getLocalState()?.['uploads'] as Record<string, any>;
        expect(stagedUploads?.['att-1']).toBeDefined();
        expect(stagedUploads['att-1'].un).toBe('威震天');

        // 模拟 Yjs 写入块并 commit
        const yProps = h.addBlock('att-1', 'attachment', prepared!.snapshots[0].props);
        prepared!.commit();
        await flushMicrotasks();

        expect(h.fileService.removeObjectURL).toHaveBeenCalledWith(localUrl);
        expect(h.manager.getBlockState('att-1').phase).toBe('uploading');

        // 关键不变量 3：完成时先写 Yjs 真实 URL，再清除 Awareness
        let urlWhenAwarenessCleared: unknown;
        const origSetLocal = awareness.setLocalStateField.bind(awareness);
        vi.spyOn(awareness, 'setLocalStateField').mockImplementation((field, value) => {
            if (field === 'uploads' && value === null) {
                urlWhenAwarenessCleared = yProps.get('url');
            }
            origSetLocal(field, value);
        });

        uploadDeferred.resolve({
            url: 'https://cdn.test/att-1.pdf',
            name: '方案.pdf',
            size: file.size,
            type: file.type,
        });
        await flushMicrotasks();

        expect(urlWhenAwarenessCleared).toBe('https://cdn.test/att-1.pdf');
        expect(yProps.get('url')).toBe('https://cdn.test/att-1.pdf');
        expect(awareness.getLocalState()?.['uploads']).toBeUndefined();
        expect(h.manager.getBlockState('att-1').phase).toBe('idle');
        expect(h.doc.crud.transact).toHaveBeenCalledWith(expect.any(Function), ORIGIN_NO_RECORD);
        h.cleanup();
    });

    it('caps concurrent uploads and drains queued tasks cleanly without needing mounted views', async () => {
        const h = createHarness({ maxConcurrent: 2 });
        const gates = [deferred<DocAttachmentInfo>(), deferred<DocAttachmentInfo>(), deferred<DocAttachmentInfo>()];
        let callIdx = 0;
        h.fileService.uploadAttachment.mockImplementation(() => gates[callIdx++].promise);

        for (let i = 0; i < 3; i++) {
            h.addBlock(`b-${i}`, 'attachment', { url: '', name: `f${i}.pdf` });
            void h.manager.enqueueBlockUpload({
                blockId: `b-${i}`,
                addressKey: 'url',
                kind: 'attachment',
                file: new File([`data-${i}`], `f${i}.pdf`),
            });
        }
        await flushMicrotasks();

        expect(h.fileService.uploadAttachment).toHaveBeenCalledTimes(2);
        expect(h.manager.getBlockState('b-0').phase).toBe('uploading');
        expect(h.manager.getBlockState('b-1').phase).toBe('uploading');
        expect(h.manager.getBlockState('b-2').phase).toBe('queued');

        gates[0].resolve({ url: 'https://cdn.test/0.pdf', name: 'f0.pdf', size: 6, type: '' });
        await flushMicrotasks();

        expect(h.fileService.uploadAttachment).toHaveBeenCalledTimes(3);
        expect(h.manager.getBlockState('b-2').phase).toBe('uploading');
        expect(h.doc.model.getPrimitiveProp('b-0', 'url')).toBe('https://cdn.test/0.pdf');
        h.cleanup();
    });

    it('immediately aborts upload, clears Awareness, and blocks dirty write-back when block is deleted mid-upload', async () => {
        const h = createHarness();
        const awareness = new MockAwareness(1);
        h.manager.attachAwareness(awareness);
        const yProps = h.addBlock('img-1', 'image', { src: '' });

        let capturedSignal!: AbortSignal;
        const uploadDeferred = deferred<string>();
        h.fileService.uploadImg.mockImplementation((_file, _cb, opts) => {
            capturedSignal = opts.signal;
            return uploadDeferred.promise;
        });

        const pending = h.manager.enqueueBlockUpload({
            blockId: 'img-1',
            addressKey: 'src',
            kind: 'image',
            file: new File(['png'], 'pic.png', { type: 'image/png' }),
        });
        await flushMicrotasks();

        expect(capturedSignal.aborted).toBe(false);
        expect(awareness.getLocalState()?.['uploads']).toBeDefined();

        // 协作者或本机删除块
        h.deleteBlock('img-1');
        expect(capturedSignal.aborted).toBe(true);
        expect(awareness.getLocalState()?.['uploads']).toBeUndefined();
        expect(h.manager.getBlockState('img-1').phase).toBe('idle');

        // 即使上传 Promise 晚到 resolve，也绝不能写入已删块
        uploadDeferred.resolve('https://cdn.test/late.png');
        expect(await pending).toBeNull();
        expect(h.doc.crud.updateBlockProps).not.toHaveBeenCalled();
        expect(h.yBlockMap.has('img-1')).toBe(false);
        expect(yProps.get('src')).not.toBe('https://cdn.test/late.png');
        h.cleanup();
    });

    it('aborts obsolete upload and preserves collaborator replacement via CAS guard', async () => {
        const h = createHarness();
        const yProps = h.addBlock('att-cas', 'attachment', { url: '' });
        let capturedSignal!: AbortSignal;
        const uploadDeferred = deferred<DocAttachmentInfo>();
        h.fileService.uploadAttachment.mockImplementation((_file, _cb, opts) => {
            capturedSignal = opts.signal;
            return uploadDeferred.promise;
        });

        const pending = h.manager.enqueueBlockUpload({
            blockId: 'att-cas',
            addressKey: 'url',
            kind: 'attachment',
            file: new File(['a'], 'old.pdf'),
        });
        await flushMicrotasks();

        h.updatePropExternally('att-cas', 'url', 'https://cdn.test/collaborator-replacement.pdf');
        expect(capturedSignal.aborted).toBe(true);

        uploadDeferred.resolve({ url: 'https://cdn.test/stale.pdf', name: 'old.pdf', size: 1, type: '' });
        expect(await pending).toBeNull();
        expect(yProps.get('url')).toBe('https://cdn.test/collaborator-replacement.pdf');
        h.cleanup();
    });

    it('retains local File on transient failure and retries the exact same File to leverage checkpoint resume', async () => {
        const h = createHarness();
        const awareness = new MockAwareness(1);
        h.manager.attachAwareness(awareness);
        const yProps = h.addBlock('att-retry', 'attachment', { url: '', name: 'big.pdf' });
        const originalFile = new File(['big-payload'], 'big.pdf', { type: 'application/pdf' });

        h.fileService.uploadAttachment.mockReturnValueOnce(Promise.reject(new Error('network timeout'))).mockReturnValueOnce(Promise.resolve({ url: 'https://cdn.test/resumed.pdf', name: 'big.pdf', size: originalFile.size, type: originalFile.type }));

        const first = await h.manager.enqueueBlockUpload({
            blockId: 'att-retry',
            addressKey: 'url',
            kind: 'attachment',
            file: originalFile,
        });
        expect(first).toBeNull();

        const failedState = h.manager.getBlockState('att-retry');
        expect(failedState.phase).toBe('failed');
        expect(failedState.canRetry).toBe(true);
        expect(h.manager.getTaskFile('att-retry')).toBe(originalFile);
        // 失败后从 Awareness 摘除，不让协作者卡死
        expect(awareness.getLocalState()?.['uploads']).toBeUndefined();
        // 失败不清空块元数据
        expect(yProps.get('name')).toBe('big.pdf');

        const retried = await h.manager.retry('att-retry');
        expect(retried?.url).toBe('https://cdn.test/resumed.pdf');
        expect(vi.mocked(h.fileService.uploadAttachment).mock.calls[1][0]).toBe(originalFile);
        expect(yProps.get('url')).toBe('https://cdn.test/resumed.pdf');
        expect(h.manager.getBlockState('att-retry').phase).toBe('idle');
        h.cleanup();
    });

    it('tracks remote peer uploads via Awareness, clears instantly on graceful leave, and sweeps stale peers on silent disconnect', () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date(1700000000000));
            const h = createHarness({ peerStaleTimeoutMs: 10000 });
            const awareness = new MockAwareness(1);
            h.manager.attachAwareness(awareness);

            // 远端协作者 2 开始上传
            awareness.setRemoteState(2, {
                user: { id: 'u2', name: '莉娜' },
                uploads: {
                    'att-peer': { k: 'attachment', p: 42, b: 1, n: '汇报.pdf', s: 1024 },
                },
            });

            const liveState = h.manager.getBlockState('att-peer');
            expect(liveState.phase).toBe('peer-uploading');
            expect(liveState.progress).toBe(42);
            expect(formatPeerUploadLabel(liveState.peer)).toBe('莉娜 正在上传 42%');

            // 8s 后收到新 beat（续租成功），依然保持 peer-uploading
            vi.advanceTimersByTime(8000);
            awareness.setRemoteState(2, {
                user: { id: 'u2', name: '莉娜' },
                uploads: {
                    'att-peer': { k: 'attachment', p: 68, b: 2, n: '汇报.pdf', s: 1024 },
                },
            });
            expect(h.manager.getBlockState('att-peer').phase).toBe('peer-uploading');
            expect(h.manager.getBlockState('att-peer').progress).toBe(68);

            // 远端突然失联不再续租：超过 10s 后自动被本地巡检摘除，不再永久卡死
            vi.advanceTimersByTime(12000);
            expect(h.manager.getBlockState('att-peer').phase).toBe('idle');

            // 远端协作者 3 正常离开（Awareness 立即移除 client 3）→ 毫秒级退出 peer-uploading
            awareness.setRemoteState(3, {
                user: { id: 'u3', name: '张伟' },
                uploads: {
                    'img-peer': { k: 'image', p: 15, b: 1, n: 'a.png' },
                },
            });
            expect(h.manager.getBlockState('img-peer').phase).toBe('peer-uploading');
            awareness.setRemoteState(3, null);
            expect(h.manager.getBlockState('img-peer').phase).toBe('idle');

            h.cleanup();
        }
        finally {
            vi.useRealTimers();
        }
    });

    it('aborts active uploads and clears Awareness immediately on dispose()', async () => {
        const h = createHarness();
        const awareness = new MockAwareness(1);
        h.manager.attachAwareness(awareness);
        h.addBlock('vid-1', 'video', { url: '', name: 'clip.mp4' });

        let capturedSignal!: AbortSignal;
        h.fileService.uploadVideo.mockImplementation((_file, _cb, opts) => {
            capturedSignal = opts.signal;
            return new Promise(() => undefined);
        });

        void h.manager.enqueueBlockUpload({
            blockId: 'vid-1',
            addressKey: 'url',
            kind: 'video',
            file: new File(['mp4'], 'clip.mp4', { type: 'video/mp4' }),
        });
        await flushMicrotasks();

        expect(h.manager.hasActiveLocalUploads()).toBe(true);
        expect(awareness.getLocalState()?.['uploads']).toBeDefined();

        h.manager.dispose();
        expect(capturedSignal.aborted).toBe(true);
        expect(awareness.getLocalState()?.['uploads']).toBeUndefined();
        expect(h.manager.hasActiveLocalUploads()).toBe(false);
        h.yDoc.destroy();
    });

    it('defers queue execution until after an enclosing transaction commits BlockModelGraph updates', async () => {
        const h = createHarness();
        const visibleInModel = new Set<string>();
        h.doc.model.exists = (id: string) => visibleInModel.has(id);

        const file = new File(['png-bytes'], 'paste.png', { type: 'image/png' });
        const localUrl = h.fileService.createObjectURL(file);
        const snapshot: IBlockSnapshot = {
            id: 'img-nested-tx',
            flavour: 'image',
            nodeType: 'void' as any,
            props: { src: localUrl },
            meta: {},
            children: [],
        };
        const uploadDeferred = deferred<string>();
        h.fileService.uploadImg.mockReturnValue(uploadDeferred.promise);

        // 模拟外层 crud.transact 包裹 insertBlocksAfter：
        // commit() 同步执行时外层事务尚未结束，BlockModelGraph 尚未收录该块；
        // 事务结束时 Yjs observer 才同步更新 model.exists(blockId) = true。
        const prepared = h.manager.prepareSnapshotsForInsert([snapshot]);
        expect(prepared).not.toBeNull();
        const yProps = h.addBlock('img-nested-tx', 'image', prepared!.snapshots[0].props);
        prepared!.commit();
        // 此时尚未同步调用 uploadImg，且任务处于 queued 而非被误杀
        expect(h.fileService.uploadImg).not.toHaveBeenCalled();
        expect(h.manager.getBlockState('img-nested-tx').phase).toBe('queued');

        // 外层事务提交完毕，BlockModelGraph 刷新可见性
        visibleInModel.add('img-nested-tx');
        await flushMicrotasks();

        expect(h.fileService.uploadImg).toHaveBeenCalledTimes(1);
        expect(h.manager.getBlockState('img-nested-tx').phase).toBe('uploading');

        uploadDeferred.resolve('https://cdn.test/paste.png');
        await flushMicrotasks();
        expect(yProps.get('src')).toBe('https://cdn.test/paste.png');
        expect(h.manager.getBlockState('img-nested-tx').phase).toBe('idle');

        // 若块在同一外层事务结束前就被撤销/不可达，微任务派发时仍会被安全中止且不调用 uploadImg
        const doomedFile = new File(['x'], 'doomed.png', { type: 'image/png' });
        const doomedUrl = h.fileService.createObjectURL(doomedFile);
        const doomedPrepared = h.manager.prepareSnapshotsForInsert([{
                id: 'img-doomed',
                flavour: 'image',
                nodeType: 'void' as any,
                props: { src: doomedUrl },
                meta: {},
                children: [],
            }]);
        doomedPrepared!.commit();
        await flushMicrotasks();
        expect(h.fileService.uploadImg).toHaveBeenCalledTimes(1);
        expect(h.manager.getBlockState('img-doomed').phase).toBe('idle');

        h.cleanup();
    });
});
