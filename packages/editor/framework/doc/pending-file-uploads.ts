import {ORIGIN_NO_RECORD} from './origins';

interface PendingFileUpload {
  readonly blockId: string;
  readonly addressKey: 'src' | 'url';
  readonly address: string;
  cancelled: boolean;
  readonly controller: AbortController;
  readonly handle: PendingFileUploadHandle;
}

/** 包内部的本机上传登记，不写入快照，也不推断协同端的上传归属。 */
interface PendingFileUploadHandle {
  readonly cancelled: boolean;
  readonly signal: AbortSignal;
  complete(): void;
  settle(): void;
}

const pending = new WeakMap<BlockCraft.Doc, Map<string, PendingFileUpload>>();

/** 仅在已取得本机 File 后调用；登记跨块视图销毁保留，直到上传落地或整篇文档销毁。 */
export function trackPendingFileUpload(
  doc: BlockCraft.Doc,
  blockId: string,
  addressKey: 'src' | 'url',
  address: string,
): PendingFileUploadHandle {
  const uploads = pending.get(doc) ?? new Map<string, PendingFileUpload>();
  pending.set(doc, uploads);
  const key = `${blockId}\0${addressKey}`;
  const previous = uploads.get(key);
  if (previous?.address === address) return previous.handle;
  if (previous) {
    previous.cancelled = true;
    previous.controller.abort();
  }

  const remove = () => {
    if (uploads.get(key) !== entry) return;
    uploads.delete(key);
    if (!uploads.size && pending.get(doc) === uploads) pending.delete(doc);
  };
  const handle: PendingFileUploadHandle = {
    get cancelled() { return entry.cancelled; },
    get signal() { return entry.controller.signal; },
    complete: remove,
    settle: () => {
      if (entry.cancelled || doc.model.getPrimitiveProp(blockId, addressKey) !== address) remove();
      // 失败但仍保留临时地址的附件，也要在文档销毁时清理。
    },
  };
  const entry: PendingFileUpload = {blockId, addressKey, address, cancelled: false, controller: new AbortController(), handle};
  uploads.set(key, entry);
  return handle;
}

/** 在模型、CRUD、协同与本地持久化仍存活时执行；不用于单块回收或虚拟化卸载。 */
export function clearPendingFileUploads(doc: BlockCraft.Doc): void {
  const uploads = pending.get(doc);
  if (!uploads) return;
  pending.delete(doc);
  for (const upload of uploads.values()) upload.cancelled = true;
  for (const upload of uploads.values()) upload.controller.abort();
  if (doc.yDoc.isDestroyed || doc.isReadonly) return;

  doc.crud.transact(() => {
    for (const {blockId, addressKey, address} of uploads.values()) {
      if (doc.model.getPrimitiveProp(blockId, addressKey) !== address ||
        doc.readonlyManager.isReadonly(blockId)) continue;
      doc.crud.updateBlockProps(blockId, {[addressKey]: ''});
    }
  }, ORIGIN_NO_RECORD);
}
