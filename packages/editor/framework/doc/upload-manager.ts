import {Observable, Subject, Subscription} from 'rxjs';
import {DOC_FILE_SERVICE_TOKEN} from '../angular/host-service-tokens';
import type {IBlockProps, IBlockSnapshot} from '../block-std';
import type {DocAttachmentInfo, DocFilePort} from '@ccc/blockcraft/framework/ports';
import {ORIGIN_NO_RECORD} from './origins';

export type DocUploadMediaKind = 'image' | 'attachment' | 'video' | 'audio';

export type DocUploadAddressKey = 'src' | 'url';

export type DocBlockUploadPhase =
  | 'idle'
  | 'queued'
  | 'uploading'
  | 'failed'
  | 'peer-uploading';

export interface DocPeerUploadState {
  readonly clientId: number;
  readonly blockId: string;
  readonly kind: DocUploadMediaKind;
  readonly ownerId?: string;
  readonly ownerName?: string;
  readonly fileName?: string;
  readonly fileSize?: number;
  readonly progress: number;
  readonly beat: number;
}

export interface DocBlockUploadState {
  readonly phase: DocBlockUploadPhase;
  readonly progress: number;
  readonly previewUrl?: string;
  readonly fileName?: string;
  readonly fileSize?: number;
  readonly error?: string;
  readonly canRetry: boolean;
  readonly canCancel: boolean;
  readonly peer?: DocPeerUploadState;
}

export interface DocUploadAwarenessPort {
  readonly clientID: number;
  getStates(): Map<number, Record<string, unknown>>;
  getLocalState(): Record<string, unknown> | null;
  setLocalStateField(field: string, value: unknown): void;
  on(event: 'change' | 'update', cb: (...args: any[]) => void): void;
  off(event: 'change' | 'update', cb: (...args: any[]) => void): void;
}

export interface DocUploadUserInfo {
  readonly id?: string;
  readonly name?: string;
}

export interface DocUploadConfig {
  /** 单文档最大并行上传数，默认 3。 */
  readonly maxConcurrent?: number;
  /** 活跃上传期间本机 Awareness 心跳刷新间隔（毫秒），默认 5000。 */
  readonly awarenessHeartbeatMs?: number;
  /** 远端上传态失联超时（毫秒，按接收端本机时钟计算，零时钟漂移），默认 15000。 */
  readonly peerStaleTimeoutMs?: number;
  /** Awareness 进度广播节流窗口（毫秒），默认 200。 */
  readonly awarenessProgressThrottleMs?: number;
}

export interface DocUploadedMediaResult extends DocAttachmentInfo {}

export interface DocBlockPostUploadContext {
  readonly doc: BlockCraft.Doc;
  readonly blockId: string;
  readonly kind: DocUploadMediaKind;
  readonly file: File;
  readonly uploaded: DocUploadedMediaResult;
  readonly signal: AbortSignal;
  /** 检查当前块是否仍存活、未只读且未被替换。 */
  readonly isStillValid: () => boolean;
}

export type DocBlockPostUploadHandler = (
  ctx: DocBlockPostUploadContext,
) => Promise<void> | void;

export interface DocBlockUploadRequest {
  readonly blockId: string;
  readonly addressKey: DocUploadAddressKey;
  readonly kind: DocUploadMediaKind;
  readonly file: File;
  /** 期望回写前 Yjs 中该地址字段的值；洁净模式默认 ''，旧数据兼容模式为原 localUrl。 */
  readonly expectedAddress?: string;
  /** 可选：自定义成功回写 props 构造器。 */
  readonly buildSuccessPatch?: (
    uploaded: DocUploadedMediaResult,
    file: File,
  ) => Partial<IBlockProps>;
  /** 可选：远端 URL 写回成功后的后置扩展（如视频提取封面并异步上传）。 */
  readonly postUpload?: DocBlockPostUploadHandler;
  /** 可选：失败文案前缀，不传则按媒体类型默认提示。 */
  readonly failureMessage?: string;
}

export interface DocPreparedUploadBatch {
  readonly snapshots: IBlockSnapshot[];
  commit(): void;
  rollback(): void;
}

interface WireUploadEntry {
  readonly k: DocUploadMediaKind;
  readonly p: number;
  readonly b: number;
  readonly n?: string;
  readonly s?: number;
  readonly u?: string;
  readonly un?: string;
}

interface InternalLocalTask {
  readonly blockId: string;
  readonly addressKey: DocUploadAddressKey;
  readonly kind: DocUploadMediaKind;
  readonly file: File;
  readonly generation: number;
  expectedAddress: string;
  readonly buildSuccessPatch?: DocBlockUploadRequest['buildSuccessPatch'];
  postUpload?: DocBlockPostUploadHandler;
  readonly failureMessage?: string;
  phase: 'queued' | 'uploading' | 'failed';
  progress: number;
  beat: number;
  error?: string;
  previewUrl?: string;
  controller: AbortController;
  staged: boolean;
  settledResolve?: (result: DocUploadedMediaResult | null) => void;
  promise: Promise<DocUploadedMediaResult | null>;
}

interface PeerRecordMeta {
  readonly peer: DocPeerUploadState;
  readonly lastSeenAt: number;
}

export const IDLE_DOC_BLOCK_UPLOAD_STATE: DocBlockUploadState = Object.freeze({
  phase: 'idle',
  progress: 0,
  canRetry: false,
  canCancel: false,
});

const DEFAULT_MAX_CONCURRENT = 3;
const DEFAULT_HEARTBEAT_MS = 5_000;
const DEFAULT_PEER_STALE_MS = 15_000;
const DEFAULT_PROGRESS_THROTTLE_MS = 200;
const PEER_SWEEP_INTERVAL_MS = 3_000;
const MAX_WIRE_FILENAME_LENGTH = 120;

const MEDIA_FLAVOUR_CONFIG: Readonly<
  Record<DocUploadMediaKind, {readonly addressKey: DocUploadAddressKey}>
> = {
  image: {addressKey: 'src'},
  attachment: {addressKey: 'url'},
  video: {addressKey: 'url'},
  audio: {addressKey: 'url'},
};

const DEFAULT_FAILURE_MESSAGES: Readonly<Record<DocUploadMediaKind, string>> = {
  image: '图片上传失败',
  attachment: '上传失败',
  video: '视频上传失败',
  audio: '音频上传失败',
};

export function formatPeerUploadLabel(
  peer: DocPeerUploadState | undefined,
  fallback = '同步中...',
): string {
  if (!peer) return fallback;
  const who = peer.ownerName?.trim();
  const pct = Number.isFinite(peer.progress) && peer.progress > 0 ? ` ${Math.min(99, Math.round(peer.progress))}%` : '';
  return who ? `${who} 正在上传${pct}` : (pct ? `同步中${pct}` : fallback);
}

function isMediaFlavour(flavour: string): flavour is DocUploadMediaKind {
  return flavour === 'image' || flavour === 'attachment' || flavour === 'video' || flavour === 'audio';
}

function normalizeUploadProgress(progress: number): number {
  if (!Number.isFinite(progress)) return 0;
  return Math.min(99, Math.max(0, Math.round(progress)));
}

function createPreviewUrlSafe(file: File): string | undefined {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return undefined;
  try {
    return URL.createObjectURL(file);
  } catch {
    return undefined;
  }
}

function revokePreviewUrlSafe(url: string | undefined): void {
  if (!url) return;
  if (typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') return;
  try {
    URL.revokeObjectURL(url);
  } catch {
    // 忽略浏览器已回收或测试 mock 抛错
  }
}

function truncateWireName(name: string | undefined): string | undefined {
  if (!name) return undefined;
  return name.length > MAX_WIRE_FILENAME_LENGTH
    ? name.slice(0, MAX_WIRE_FILENAME_LENGTH)
    : name;
}

function isWireUploadEntry(value: unknown): value is WireUploadEntry {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate['k'] === 'string' &&
    isMediaFlavour(candidate['k']) &&
    typeof candidate['p'] === 'number' &&
    Number.isFinite(candidate['p']) &&
    typeof candidate['b'] === 'number' &&
    Number.isFinite(candidate['b'])
  );
}

function isAbortError(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true;
  if (!error || typeof error !== 'object') return false;
  const name = (error as {name?: unknown}).name;
  return name === 'AbortError' || name === 'UploadAbortedError';
}

/**
 * 文档级媒体/附件上传管理器（BlockCraft Document 领域聚合根）。
 *
 * 职责：
 * 1. 上传队列与并发调度，彻底与单个 Block 组件视图及虚拟滚动解耦；
 * 2. 失败时保留本机 File 与本地预览，支持原地一键重试（直连底层断点续传）与主动取消；
 * 3. 监听 BlockModelGraph 删除与外部覆写，实时 abort 并阻断脏写回；
 * 4. 回写前执行存在性 + 树可达性 + 只读 + CAS 原子校验，以 ORIGIN_NO_RECORD 写入；
 * 5. 通过 Awareness（单调 beat + 接收端本机时钟超时）精确广播协同上传存活态，Yjs 零 blob: 残留。
 */
export class DocUploadManager {
  private readonly maxConcurrent: number;
  private readonly heartbeatMs: number;
  private readonly peerStaleMs: number;
  private readonly progressThrottleMs: number;

  private readonly tasks = new Map<string, InternalLocalTask>();
  private readonly queue: string[] = [];
  private readonly running = new Set<string>();
  private readonly generationByBlock = new Map<string, number>();

  /** 接收端按 clientId -> blockId 索引的远端上传态（使用接收端本机时钟防时钟漂移）。 */
  private readonly peerByClient = new Map<number, Map<string, PeerRecordMeta>>();
  /** 快速按 blockId 查找当前活跃远端上传态。 */
  private readonly peerByBlock = new Map<string, DocPeerUploadState>();

  private readonly stateChange$ = new Subject<{readonly blockId: string; readonly state: DocBlockUploadState}>();
  private readonly modelSubs = new Subscription();

  private awareness: DocUploadAwarenessPort | null = null;
  private awarenessUserResolver?: () => DocUploadUserInfo | undefined;
  private awarenessChangeHandler?: () => void;
  private awarenessPublished = false;
  private awarenessFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private peerSweepTimer: ReturnType<typeof setInterval> | null = null;

  private internalWriteDepth = 0;
  private queueDrainScheduled = false;
  private disposed = false;

  constructor(
    private readonly doc: BlockCraft.Doc,
    config?: DocUploadConfig,
  ) {
    this.maxConcurrent = Math.max(1, Math.floor(config?.maxConcurrent ?? DEFAULT_MAX_CONCURRENT));
    this.heartbeatMs = Math.max(1_000, Math.floor(config?.awarenessHeartbeatMs ?? DEFAULT_HEARTBEAT_MS));
    this.peerStaleMs = Math.max(3_000, Math.floor(config?.peerStaleTimeoutMs ?? DEFAULT_PEER_STALE_MS));
    this.progressThrottleMs = Math.max(50, Math.floor(config?.awarenessProgressThrottleMs ?? DEFAULT_PROGRESS_THROTTLE_MS));

    this.bindModelObservers();
  }

  /** 是否存在本机排队中或上传中的任务（用于离开前拦截提示）。 */
  hasActiveLocalUploads(): boolean {
    for (const task of this.tasks.values()) {
      if (task.phase === 'queued' || task.phase === 'uploading') return true;
    }
    return false;
  }

  /** 是否存在任意本机任务（含失败待重试）。 */
  hasPendingLocalTasks(): boolean {
    return this.tasks.size > 0;
  }

  /** 读取本机任务当前持有的 File（仅用于本地提帧、本地下载等只读消费）。 */
  getTaskFile(blockId: string): File | undefined {
    return this.tasks.get(blockId)?.file;
  }

  /** 获取某个块当前的聚合上传态（同步、无副作用）。 */
  getBlockState(blockId: string): DocBlockUploadState {
    const local = this.tasks.get(blockId);
    if (local) {
      return {
        phase: local.phase,
        progress: local.progress,
        previewUrl: local.previewUrl,
        fileName: local.file.name,
        fileSize: local.file.size,
        error: local.error,
        canRetry: local.phase === 'failed',
        canCancel: local.phase === 'queued' || local.phase === 'uploading',
      };
    }

    const peer = this.peerByBlock.get(blockId);
    if (peer) {
      return {
        phase: 'peer-uploading',
        progress: peer.progress,
        fileName: peer.fileName,
        fileSize: peer.fileSize,
        canRetry: false,
        canCancel: false,
        peer,
      };
    }

    return IDLE_DOC_BLOCK_UPLOAD_STATE;
  }

  /** 订阅某个块的上传态变化（首帧立即推送当前态，组件销毁自动退订）。 */
  observeBlock(blockId: string): Observable<DocBlockUploadState> {
    return new Observable<DocBlockUploadState>(subscriber => {
      subscriber.next(this.getBlockState(blockId));
      const sub = this.stateChange$.subscribe(event => {
        if (event.blockId === blockId) {
          subscriber.next(event.state);
        }
      });
      return () => sub.unsubscribe();
    });
  }

  /** 订阅全文档任意块上传态变化（供文档工具栏、离开提示等订阅）。 */
  get changes$(): Observable<{readonly blockId: string; readonly state: DocBlockUploadState}> {
    return this.stateChange$.asObservable();
  }

  /**
   * 绑定协同 Awareness 通道。
   * BlockCraftAwareness 会自动调用，宿主亦可手动调用。返回解绑函数。
   */
  attachAwareness(
    awareness: DocUploadAwarenessPort,
    getLocalUser?: () => DocUploadUserInfo | undefined,
  ): () => void {
    if (this.disposed) return () => undefined;
    this.detachAwareness();

    this.awareness = awareness;
    this.awarenessUserResolver = getLocalUser;
    this.awarenessChangeHandler = () => this.reconcilePeerAwareness();
    awareness.on('change', this.awarenessChangeHandler);

    // 立即同步远端已存在的上传态（后进入协作者首帧即见）
    this.reconcilePeerAwareness();
    // 若绑定前已有活跃本机上传，立即广播
    if (this.hasActiveLocalUploads()) {
      this.publishLocalAwarenessNow();
      this.ensureHeartbeatRunning();
    }

    return () => {
      if (this.awareness === awareness) {
        this.detachAwareness(true);
      }
    };
  }

  /**
   * 在 DocCRUD 将快照写入 Yjs 前调用：
   * 递归检查媒体快照中的 localObjectURL，将其剥离为空字符串并移交 DocUploadManager，
   * 且在写入 Yjs 事务之前抢先广播 Awareness（消除协作者首帧闪烁，确保 Yjs 零 blob: 残留）。
   */
  prepareSnapshotsForInsert(snapshots: readonly IBlockSnapshot[]): DocPreparedUploadBatch | null {
    if (this.disposed || !snapshots.length) return null;
    const fileService = this.resolveFileService();
    if (!fileService) return null;

    const stagedTasks: Array<{
      readonly blockId: string;
      readonly generation: number;
      readonly legacyUrl: string;
    }> = [];

    const transformSnapshot = (snapshot: IBlockSnapshot): IBlockSnapshot => {
      let nextSnapshot = snapshot;
      if (isMediaFlavour(snapshot.flavour)) {
        const {addressKey} = MEDIA_FLAVOUR_CONFIG[snapshot.flavour];
        const rawAddr = snapshot.props?.[addressKey];
        if (typeof rawAddr === 'string' && rawAddr && fileService.isLocalObjectURL(rawAddr)) {
          const file = fileService.getFileByObjectURL(rawAddr);
          if (file) {
            const nextProps: IBlockProps = {
              ...snapshot.props,
              [addressKey]: '',
            };
            if (snapshot.flavour !== 'image') {
              if (!nextProps['name']) nextProps['name'] = file.name;
              if (nextProps['size'] == null) nextProps['size'] = file.size;
              if (!nextProps['type'] && snapshot.flavour !== 'audio') nextProps['type'] = file.type;
              if ((snapshot.flavour === 'video' || snapshot.flavour === 'audio') && !nextProps['sourceType']) {
                nextProps['sourceType'] = 'local';
              }
            }
            nextSnapshot = {
              ...snapshot,
              props: nextProps,
            } as IBlockSnapshot;
            const task = this.createAndStoreTask({
              blockId: snapshot.id,
              addressKey,
              kind: snapshot.flavour,
              file,
              expectedAddress: '',
            }, true);
            stagedTasks.push({
              blockId: snapshot.id,
              generation: task.generation,
              legacyUrl: rawAddr,
            });
          }
        }
      }

      if (Array.isArray(nextSnapshot.children) && nextSnapshot.children.length > 0) {
        let childChanged = false;
        const nextChildren = nextSnapshot.children.map(child => {
          if (child && typeof child === 'object' && 'flavour' in child) {
            const transformed = transformSnapshot(child as IBlockSnapshot);
            if (transformed !== child) childChanged = true;
            return transformed;
          }
          return child;
        });
        if (childChanged) {
          nextSnapshot = {
            ...nextSnapshot,
            children: nextChildren,
          } as IBlockSnapshot;
        }
      }

      return nextSnapshot;
    };

    const nextSnapshots = snapshots.map(transformSnapshot);
    if (!stagedTasks.length) return null;

    // 关键不变量：先发 Awareness，再落 Yjs 块，消除协作者先看到“空块”的闪烁
    this.publishLocalAwarenessNow();
    this.ensureHeartbeatRunning();

    let settled = false;
    return {
      snapshots: nextSnapshots,
      commit: () => {
        if (settled) return;
        settled = true;
        for (const item of stagedTasks) {
          try {
            fileService.removeObjectURL(item.legacyUrl);
          } catch {
            // ignore
          }
          const task = this.tasks.get(item.blockId);
          if (task && task.generation === item.generation && task.staged) {
            task.staged = false;
            this.enqueueBlockId(item.blockId);
          }
        }
        this.scheduleQueue();
      },
      rollback: () => {
        if (settled) return;
        settled = true;
        for (const item of stagedTasks) {
          const task = this.tasks.get(item.blockId);
          if (task && task.generation === item.generation) {
            this.terminateTask(item.blockId, false, true);
          }
        }
      },
    };
  }

  /**
   * 对已有块发起上传（如点击空块选文件、或替换上传）。
   * 不会将本地 blob: 写入 Yjs；失败保留 File 支持原地重试。
   */
  enqueueBlockUpload(request: DocBlockUploadRequest): Promise<DocUploadedMediaResult | null> {
    if (this.disposed || this.doc.yDoc?.isDestroyed) {
      return Promise.resolve(null);
    }
    if (this.doc.isReadonly || this.doc.readonlyManager?.isReadonly(request.blockId)) {
      return Promise.resolve(null);
    }

    const task = this.createAndStoreTask(request, false);
    this.publishLocalAwarenessNow();
    this.ensureHeartbeatRunning();
    this.enqueueBlockId(request.blockId);
    this.scheduleQueue();
    return task.promise;
  }

  /**
   * 兼容遗留路径：当块已经带着 localObjectURL 被直接挂载（绕过 insertBlockSnapshots）时，
   * 接管其上传生命周期，确保仍享受统一队列、虚拟滚动免疫、失败重试和删除中止。
   */
  adoptLegacyLocalUpload(request: DocBlockUploadRequest & {readonly legacyUrl: string}): Promise<DocUploadedMediaResult | null> {
    const existing = this.tasks.get(request.blockId);
    if (existing && existing.expectedAddress === request.legacyUrl) {
      if (request.postUpload && !existing.postUpload) {
        existing.postUpload = request.postUpload;
      }
      return existing.promise;
    }
    return this.enqueueBlockUpload({
      ...request,
      expectedAddress: request.legacyUrl,
    });
  }

  /**
   * 为当前活跃/排队中的任务挂接后置回调（如 VideoBlock 挂载后注册封面提帧上传）。
   */
  attachPostUpload(blockId: string, handler: DocBlockPostUploadHandler): void {
    const task = this.tasks.get(blockId);
    if (!task) return;
    task.postUpload = handler;
  }

  /**
   * 原位重试失败的上传任务，直接复用保留的本地 File 句柄（命中底层 IndexedDB 断点续传）。
   */
  retry(blockId: string): Promise<DocUploadedMediaResult | null> {
    const existing = this.tasks.get(blockId);
    if (!existing || existing.phase !== 'failed') {
      return Promise.resolve(null);
    }
    if (this.disposed || this.doc.yDoc?.isDestroyed || this.doc.isReadonly || !this.isBlockReachable(blockId)) {
      this.terminateTask(blockId, false, true);
      return Promise.resolve(null);
    }
    if (this.doc.readonlyManager?.isReadonly(blockId)) {
      return Promise.resolve(null);
    }

    return this.enqueueBlockUpload({
      blockId: existing.blockId,
      addressKey: existing.addressKey,
      kind: existing.kind,
      file: existing.file,
      expectedAddress: existing.expectedAddress,
      buildSuccessPatch: existing.buildSuccessPatch,
      postUpload: existing.postUpload,
      failureMessage: existing.failureMessage,
    });
  }

  /**
   * 用户主动取消某个块的上传或放弃失败任务：
   * 中止传输（底层保留断点）、清理 Awareness、释放本地 previewUrl 与 File；
   * 若块内仍残留遗留 localObjectURL，同步以 ORIGIN_NO_RECORD 置空。
   */
  cancel(blockId: string): void {
    const task = this.tasks.get(blockId);
    if (!task) return;
    const legacyAddress = task.expectedAddress;
    this.terminateTask(blockId, true, true);
    if (legacyAddress) {
      this.clearLegacyAddressIfStillMatched(blockId, task.addressKey, legacyAddress);
    }
  }

  /**
   * 文档销毁前调用（建议早于 provider.destroy / yDoc.destroy）：
   * 1. 中止所有在途上传；
   * 2. 立即清空本地 Awareness uploads 字段并通知协作者；
   * 3. 清理遗留 localObjectURL 占位（若有）；
   * 4. 释放所有 previewUrl 与 File 引用及定时器。
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    const legacyToClear: Array<{readonly blockId: string; readonly addressKey: DocUploadAddressKey; readonly address: string}> = [];
    for (const task of this.tasks.values()) {
      task.controller.abort();
      revokePreviewUrlSafe(task.previewUrl);
      task.previewUrl = undefined;
      if (task.expectedAddress) {
        legacyToClear.push({
          blockId: task.blockId,
          addressKey: task.addressKey,
          address: task.expectedAddress,
        });
      }
      task.settledResolve?.(null);
      task.settledResolve = undefined;
    }

    const clearedIds = [...this.tasks.keys(), ...this.peerByBlock.keys()];
    this.tasks.clear();
    this.queue.length = 0;
    this.running.clear();
    this.peerByClient.clear();
    this.peerByBlock.clear();

    // 趁 WS 尚在线，立即发布 uploads = null 通知所有协作者
    this.detachAwareness(true);

    // 兼容清理可能残留的遗留 localObjectURL
    if (legacyToClear.length && !this.doc.yDoc?.isDestroyed && !this.doc.isReadonly) {
      this.runInternalWrite(() => {
        this.doc.crud?.transact?.(() => {
          for (const item of legacyToClear) {
            if (!this.isBlockReachable(item.blockId)) continue;
            if (this.doc.readonlyManager?.isReadonly(item.blockId)) continue;
            if (this.readAddress(item.blockId, item.addressKey) !== item.address) continue;
            this.doc.crud.updateBlockProps(item.blockId, {[item.addressKey]: ''});
          }
        }, ORIGIN_NO_RECORD);
      });
    }

    this.stopHeartbeat();
    this.stopPeerSweep();
    if (this.awarenessFlushTimer) {
      clearTimeout(this.awarenessFlushTimer);
      this.awarenessFlushTimer = null;
    }
    this.modelSubs.unsubscribe();

    const notified = new Set<string>();
    for (const blockId of clearedIds) {
      if (notified.has(blockId)) continue;
      notified.add(blockId);
      this.emitBlockState(blockId);
    }
    this.stateChange$.complete();
  }

  private bindModelObservers(): void {
    const model = this.doc.model;
    if (!model) return;

    if (model.structureChange$) {
      this.modelSubs.add(
        model.structureChange$.subscribe(change => {
          if (this.disposed || !change.reachableRemovedIds?.length) return;
          for (const removedId of change.reachableRemovedIds) {
            if (this.tasks.has(removedId)) {
              // 块被本机或协作者从文档树删除：立即中止上传并清除 Awareness，绝不回写脏数据
              this.terminateTask(removedId, true, true);
            }
          }
        }),
      );
    }

    if (model.contentChange$) {
      this.modelSubs.add(
        model.contentChange$.subscribe(change => {
          if (this.disposed || this.internalWriteDepth > 0) return;
          if (!change.kinds?.includes('props')) return;
          for (const blockId of change.blockIds) {
            const task = this.tasks.get(blockId);
            if (!task || task.staged) continue;
            const currentAddr = this.readAddress(blockId, task.addressKey);
            if (currentAddr !== task.expectedAddress) {
              // 块地址已被外部（协作者或替换操作）更新，旧上传作废
              this.terminateTask(blockId, true, true);
            }
          }
        }),
      );
    }
  }

  private createAndStoreTask(request: DocBlockUploadRequest, staged: boolean): InternalLocalTask {
    const prev = this.tasks.get(request.blockId);
    let reusablePreviewUrl: string | undefined;
    if (prev) {
      // 同文件原位重试复用 previewUrl 避免本地预览闪烁
      if (prev.file === request.file && prev.previewUrl) {
        reusablePreviewUrl = prev.previewUrl;
        prev.previewUrl = undefined;
      }
      this.terminateTask(request.blockId, true, false);
    }

    const generation = (this.generationByBlock.get(request.blockId) ?? 0) + 1;
    this.generationByBlock.set(request.blockId, generation);

    let settledResolve!: (result: DocUploadedMediaResult | null) => void;
    const promise = new Promise<DocUploadedMediaResult | null>(resolve => {
      settledResolve = resolve;
    });

    const task: InternalLocalTask = {
      blockId: request.blockId,
      addressKey: request.addressKey,
      kind: request.kind,
      file: request.file,
      generation,
      expectedAddress: request.expectedAddress ?? '',
      buildSuccessPatch: request.buildSuccessPatch,
      postUpload: request.postUpload,
      failureMessage: request.failureMessage,
      phase: 'queued',
      progress: 0,
      beat: 1,
      previewUrl: reusablePreviewUrl ?? createPreviewUrlSafe(request.file),
      controller: new AbortController(),
      staged,
      settledResolve,
      promise,
    };

    this.tasks.set(request.blockId, task);
    this.emitBlockState(request.blockId);
    return task;
  }

  private enqueueBlockId(blockId: string): void {
    if (!this.queue.includes(blockId) && !this.running.has(blockId)) {
      this.queue.push(blockId);
    }
  }

  private scheduleQueue(): void {
    if (this.disposed || this.queueDrainScheduled) return;
    if (this.running.size >= this.maxConcurrent || this.queue.length === 0) return;
    // 延迟至微任务统一派发，确保嵌套在外部 crud.transact / yDoc.transact 内的
    // insertBlockSnapshots / replaceBlockSnapshots 在外层事务提交并刷新 BlockModelGraph
    // 后再执行可达性与只读校验，避免未刷新的 model 误杀刚插入块的上传任务。
    this.queueDrainScheduled = true;
    queueMicrotask(() => {
      this.queueDrainScheduled = false;
      this.drainQueue();
    });
  }

  private drainQueue(): void {
    if (this.disposed) return;
    while (this.running.size < this.maxConcurrent && this.queue.length > 0) {
      const blockId = this.queue.shift()!;
      const task = this.tasks.get(blockId);
      if (!task || task.staged || task.phase !== 'queued') continue;
      if (this.running.has(blockId)) continue;
      this.running.add(blockId);
      void this.executeTask(task);
    }
  }

  private async executeTask(task: InternalLocalTask): Promise<void> {
    const {blockId, generation} = task;
    const isCurrent = () =>
      !this.disposed &&
      !task.controller.signal.aborted &&
      this.tasks.get(blockId)?.generation === generation;

    try {
      const fileService = this.resolveFileService();
      if (!fileService) {
        throw new Error('DocFileService unavailable');
      }
      if (!this.canWriteBack(task)) {
        this.terminateTask(blockId, false, true);
        return;
      }

      task.phase = 'uploading';
      task.error = undefined;
      task.beat += 1;
      this.emitBlockState(blockId);
      this.publishLocalAwarenessNow();
      this.ensureHeartbeatRunning();

      const onProgress = (rawProgress: number) => {
        if (!isCurrent()) return;
        const next = normalizeUploadProgress(rawProgress);
        if (next === task.progress) return;
        task.progress = next;
        task.beat += 1;
        this.emitBlockState(blockId);
        this.scheduleAwarenessBroadcast();
      };

      const uploaded = await this.invokeFileUpload(fileService, task, onProgress);
      if (!isCurrent()) return;

      // 原子校验并写回 Yjs（先写 Yjs，再清 Awareness，消除协作者闪态）
      const committed = this.commitUploadedResult(task, uploaded);
      if (!committed) {
        this.terminateTask(blockId, false, true);
        return;
      }

      // 远端 URL 已落入 Yjs：立刻先清 Awareness + 释放主任务槽位，允许后续 postUpload（如视频封面）后台完成
      const postUpload = task.postUpload;
      const previewUrl = task.previewUrl;
      task.previewUrl = undefined;
      const resolve = task.settledResolve;
      task.settledResolve = undefined;
      this.tasks.delete(blockId);
      this.running.delete(blockId);
      this.publishLocalAwarenessNow();
      this.maybeStopHeartbeat();
      this.emitBlockState(blockId);
      revokePreviewUrlSafe(previewUrl);
      resolve?.(uploaded);
      this.scheduleQueue();

      if (postUpload) {
        const postCtx: DocBlockPostUploadContext = {
          doc: this.doc,
          blockId,
          kind: task.kind,
          file: task.file,
          uploaded,
          signal: task.controller.signal,
          isStillValid: () =>
            !this.disposed &&
            !this.doc.yDoc?.isDestroyed &&
            !this.doc.isReadonly &&
            !task.controller.signal.aborted &&
            this.isBlockReachable(blockId) &&
            !this.doc.readonlyManager?.isReadonly(blockId) &&
            this.readAddress(blockId, task.addressKey) === uploaded.url,
        };
        try {
          await postUpload(postCtx);
        } catch {
          // 可选后置任务（如视频封面）失败绝不影响主上传成功态
        }
      }
      return;
    } catch (error) {
      if (!isCurrent() || isAbortError(error, task.controller.signal)) {
        if (this.tasks.get(blockId)?.generation === generation) {
          this.terminateTask(blockId, false, true);
        }
        return;
      }

      // 非中止类真实上传失败：保留 File 与 previewUrl，进入 failed 态等待用户原地重试（复用断点续传）
      const message = task.failureMessage ?? DEFAULT_FAILURE_MESSAGES[task.kind];
      task.phase = 'failed';
      task.error = error instanceof Error && error.message ? error.message : message;
      this.running.delete(blockId);
      // 失败后立即移出 Awareness，避免协作者卡在“正在上传”
      this.publishLocalAwarenessNow();
      this.maybeStopHeartbeat();
      this.emitBlockState(blockId);
      this.doc.messageService?.warn?.(message);
      const resolve = task.settledResolve;
      task.settledResolve = undefined;
      resolve?.(null);
      this.scheduleQueue();
      return;
    } finally {
      if (this.running.has(blockId) && this.tasks.get(blockId)?.generation !== generation) {
        this.running.delete(blockId);
        this.scheduleQueue();
      }
    }
  }

  private async invokeFileUpload(
    fileService: DocFilePort,
    task: InternalLocalTask,
    onProgress: (p: number) => void,
  ): Promise<DocUploadedMediaResult> {
    const options = {signal: task.controller.signal};
    switch (task.kind) {
      case 'image': {
        const url = await fileService.uploadImg(task.file, onProgress, options);
        return {
          url,
          name: task.file.name,
          size: task.file.size,
          type: task.file.type,
        };
      }
      case 'video':
        return await fileService.uploadVideo(task.file, onProgress, options);
      case 'audio':
      case 'attachment':
      default:
        return await fileService.uploadAttachment(task.file, onProgress, options);
    }
  }

  private canWriteBack(task: InternalLocalTask): boolean {
    if (this.disposed || this.doc.yDoc?.isDestroyed || this.doc.isReadonly) return false;
    if (task.controller.signal.aborted) return false;
    if (!this.isBlockReachable(task.blockId)) return false;
    if (this.doc.readonlyManager?.isReadonly(task.blockId)) return false;
    return this.readAddress(task.blockId, task.addressKey) === task.expectedAddress;
  }

  private commitUploadedResult(task: InternalLocalTask, uploaded: DocUploadedMediaResult): boolean {
    if (!uploaded?.url || !this.canWriteBack(task)) return false;

    const patch = task.buildSuccessPatch
      ? task.buildSuccessPatch(uploaded, task.file)
      : this.buildDefaultSuccessPatch(task, uploaded);

    let applied = false;
    this.runInternalWrite(() => {
      this.doc.crud.transact(() => {
        // 事务内再次原子校验（防竞态删块/覆写）
        if (!this.canWriteBack(task)) return;
        this.doc.crud.updateBlockProps(task.blockId, patch);
        applied = true;
      }, ORIGIN_NO_RECORD);
    });
    return applied;
  }

  private buildDefaultSuccessPatch(
    task: InternalLocalTask,
    uploaded: DocUploadedMediaResult,
  ): Partial<IBlockProps> {
    switch (task.kind) {
      case 'image':
        return {src: uploaded.url};
      case 'video':
        return {
          url: uploaded.url,
          name: uploaded.name || task.file.name,
          size: uploaded.size ?? task.file.size,
          type: uploaded.type || task.file.type,
        };
      case 'audio':
        return {
          url: uploaded.url,
          name: uploaded.name || task.file.name,
          size: uploaded.size ?? task.file.size,
        };
      case 'attachment':
      default:
        return {
          url: uploaded.url,
          name: uploaded.name || task.file.name,
          size: uploaded.size ?? task.file.size,
          type: uploaded.type || task.file.type,
        };
    }
  }

  private terminateTask(blockId: string, abort: boolean, broadcastAwareness: boolean): void {
    const task = this.tasks.get(blockId);
    if (!task) return;
    if (abort && !task.controller.signal.aborted) {
      task.controller.abort();
    }
    this.tasks.delete(blockId);
    this.running.delete(blockId);
    const qIdx = this.queue.indexOf(blockId);
    if (qIdx >= 0) this.queue.splice(qIdx, 1);

    revokePreviewUrlSafe(task.previewUrl);
    task.previewUrl = undefined;

    const resolve = task.settledResolve;
    task.settledResolve = undefined;
    resolve?.(null);

    if (broadcastAwareness) {
      this.publishLocalAwarenessNow();
      this.maybeStopHeartbeat();
    }
    this.emitBlockState(blockId);
    this.scheduleQueue();
  }

  private clearLegacyAddressIfStillMatched(
    blockId: string,
    addressKey: DocUploadAddressKey,
    legacyAddress: string,
  ): void {
    if (this.disposed || this.doc.yDoc?.isDestroyed || this.doc.isReadonly) return;
    if (!this.isBlockReachable(blockId) || this.doc.readonlyManager?.isReadonly(blockId)) return;
    if (this.readAddress(blockId, addressKey) !== legacyAddress) return;
    this.runInternalWrite(() => {
      this.doc.crud?.transact?.(() => {
        if (!this.isBlockReachable(blockId) || this.doc.readonlyManager?.isReadonly(blockId)) return;
        if (this.readAddress(blockId, addressKey) !== legacyAddress) return;
        this.doc.crud.updateBlockProps(blockId, {[addressKey]: ''});
      }, ORIGIN_NO_RECORD);
    });
  }

  private isBlockReachable(blockId: string): boolean {
    if (this.doc.model && typeof this.doc.model.exists === 'function') {
      return this.doc.model.exists(blockId);
    }
    return Boolean(this.doc.yBlockMap?.has(blockId));
  }

  private readAddress(blockId: string, addressKey: DocUploadAddressKey): string {
    const raw = this.doc.model?.getPrimitiveProp?.(blockId, addressKey);
    return typeof raw === 'string' ? raw : '';
  }

  private resolveFileService(): DocFilePort | null {
    try {
      return this.doc.injector?.get<DocFilePort | null>(DOC_FILE_SERVICE_TOKEN, null) ?? null;
    } catch {
      return null;
    }
  }

  private runInternalWrite(fn: () => void): void {
    this.internalWriteDepth++;
    try {
      fn();
    } finally {
      this.internalWriteDepth--;
    }
  }

  private emitBlockState(blockId: string): void {
    if (this.stateChange$.closed) return;
    this.stateChange$.next({
      blockId,
      state: this.getBlockState(blockId),
    });
  }

  // ==================== Awareness 同步与防漂移存活判定 ====================

  private detachAwareness(clearLocalField = false): void {
    const awareness = this.awareness;
    if (!awareness) return;
    if (this.awarenessChangeHandler) {
      awareness.off('change', this.awarenessChangeHandler);
      this.awarenessChangeHandler = undefined;
    }
    if (clearLocalField && this.awarenessPublished) {
      try {
        awareness.setLocalStateField('uploads', null);
      } catch {
        // ignore
      }
      this.awarenessPublished = false;
    }
    this.awareness = null;
    this.awarenessUserResolver = undefined;
  }

  private scheduleAwarenessBroadcast(): void {
    if (!this.awareness || this.disposed) return;
    if (this.awarenessFlushTimer) return;
    this.awarenessFlushTimer = setTimeout(() => {
      this.awarenessFlushTimer = null;
      this.publishLocalAwarenessNow();
    }, this.progressThrottleMs);
  }

  private publishLocalAwarenessNow(): void {
    if (this.awarenessFlushTimer) {
      clearTimeout(this.awarenessFlushTimer);
      this.awarenessFlushTimer = null;
    }
    const awareness = this.awareness;
    if (!awareness || this.disposed) return;

    const payload: Record<string, WireUploadEntry> = {};
    const user = this.resolveLocalUser(awareness);
    let count = 0;

    for (const task of this.tasks.values()) {
      if (task.phase !== 'queued' && task.phase !== 'uploading') continue;
      payload[task.blockId] = {
        k: task.kind,
        p: task.progress,
        b: task.beat,
        ...(task.file.name ? {n: truncateWireName(task.file.name)} : {}),
        ...(Number.isFinite(task.file.size) ? {s: task.file.size} : {}),
        ...(user?.id ? {u: user.id} : {}),
        ...(user?.name ? {un: truncateWireName(user.name)} : {}),
      };
      count++;
    }

    try {
      if (count > 0) {
        awareness.setLocalStateField('uploads', payload);
        this.awarenessPublished = true;
      } else if (this.awarenessPublished) {
        awareness.setLocalStateField('uploads', null);
        this.awarenessPublished = false;
      }
    } catch {
      // ignore closed awareness
    }
  }

  private resolveLocalUser(awareness: DocUploadAwarenessPort): DocUploadUserInfo | undefined {
    const fromResolver = this.awarenessUserResolver?.();
    if (fromResolver?.id || fromResolver?.name) return fromResolver;
    const localState = awareness.getLocalState();
    const stateUser = localState?.['user'];
    if (stateUser && typeof stateUser === 'object') {
      const u = stateUser as {id?: unknown; name?: unknown};
      return {
        id: typeof u.id === 'string' ? u.id : undefined,
        name: typeof u.name === 'string' ? u.name : undefined,
      };
    }
    return undefined;
  }

  private ensureHeartbeatRunning(): void {
    if (this.disposed || this.heartbeatTimer || !this.awareness) return;
    this.heartbeatTimer = setInterval(() => {
      if (this.disposed || !this.hasActiveLocalUploads()) {
        this.stopHeartbeat();
        return;
      }
      for (const task of this.tasks.values()) {
        if (task.phase === 'queued' || task.phase === 'uploading') {
          task.beat += 1;
        }
      }
      this.publishLocalAwarenessNow();
    }, this.heartbeatMs);
  }

  private maybeStopHeartbeat(): void {
    if (!this.hasActiveLocalUploads()) {
      this.stopHeartbeat();
    }
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private reconcilePeerAwareness(): void {
    const awareness = this.awareness;
    if (!awareness || this.disposed) return;

    const now = Date.now();
    const states = awareness.getStates();
    const seenClients = new Set<number>();
    const dirtyBlocks = new Set<string>();

    for (const [clientId, state] of states.entries()) {
      if (clientId === awareness.clientID) continue;
      seenClients.add(clientId);

      const rawUploads = state?.['uploads'];
      const prevClientMap = this.peerByClient.get(clientId);

      if (!rawUploads || typeof rawUploads !== 'object' || Array.isArray(rawUploads)) {
        if (prevClientMap) {
          for (const blockId of prevClientMap.keys()) dirtyBlocks.add(blockId);
          this.peerByClient.delete(clientId);
        }
        continue;
      }

      const nextClientMap = new Map<string, PeerRecordMeta>();
      const stateUser = state?.['user'] as {id?: unknown; name?: unknown} | undefined;
      const fallbackOwnerId = typeof stateUser?.id === 'string' ? stateUser.id : undefined;
      const fallbackOwnerName = typeof stateUser?.name === 'string' ? stateUser.name : undefined;

      for (const [blockId, entry] of Object.entries(rawUploads as Record<string, unknown>)) {
        if (!isWireUploadEntry(entry)) continue;
        const prevMeta = prevClientMap?.get(blockId);
        const changed = !prevMeta || prevMeta.peer.beat !== entry.b || prevMeta.peer.progress !== entry.p;
        const lastSeenAt = changed ? now : prevMeta.lastSeenAt;

        if (now - lastSeenAt >= this.peerStaleMs) {
          dirtyBlocks.add(blockId);
          continue;
        }

        const peer: DocPeerUploadState = {
          clientId,
          blockId,
          kind: entry.k,
          ownerId: entry.u ?? fallbackOwnerId,
          ownerName: entry.un ?? fallbackOwnerName,
          fileName: entry.n,
          fileSize: entry.s,
          progress: normalizeUploadProgress(entry.p),
          beat: entry.b,
        };
        nextClientMap.set(blockId, {peer, lastSeenAt});
        if (changed) dirtyBlocks.add(blockId);
      }

      if (prevClientMap) {
        for (const oldBlockId of prevClientMap.keys()) {
          if (!nextClientMap.has(oldBlockId)) dirtyBlocks.add(oldBlockId);
        }
      }

      if (nextClientMap.size > 0) {
        this.peerByClient.set(clientId, nextClientMap);
      } else {
        this.peerByClient.delete(clientId);
      }
    }

    // 已被 Awareness 摘除的离线客户端
    for (const [clientId, prevClientMap] of this.peerByClient.entries()) {
      if (!seenClients.has(clientId)) {
        for (const blockId of prevClientMap.keys()) dirtyBlocks.add(blockId);
        this.peerByClient.delete(clientId);
      }
    }

    this.rebuildPeerBlockIndex(dirtyBlocks);
  }

  private sweepStalePeers(): void {
    if (this.disposed) return;
    const now = Date.now();
    const dirtyBlocks = new Set<string>();

    for (const [clientId, clientMap] of this.peerByClient.entries()) {
      for (const [blockId, meta] of clientMap.entries()) {
        if (now - meta.lastSeenAt >= this.peerStaleMs) {
          clientMap.delete(blockId);
          dirtyBlocks.add(blockId);
        }
      }
      if (clientMap.size === 0) {
        this.peerByClient.delete(clientId);
      }
    }

    if (dirtyBlocks.size > 0) {
      this.rebuildPeerBlockIndex(dirtyBlocks);
    } else if (this.peerByClient.size === 0) {
      this.stopPeerSweep();
    }
  }

  private rebuildPeerBlockIndex(dirtyBlocks: Set<string>): void {
    const nextByBlock = new Map<string, DocPeerUploadState>();
    for (const clientMap of this.peerByClient.values()) {
      for (const [blockId, meta] of clientMap.entries()) {
        const existing = nextByBlock.get(blockId);
        if (!existing || meta.peer.progress >= existing.progress) {
          nextByBlock.set(blockId, meta.peer);
        }
      }
    }

    for (const blockId of this.peerByBlock.keys()) {
      if (!nextByBlock.has(blockId)) dirtyBlocks.add(blockId);
    }
    for (const blockId of nextByBlock.keys()) {
      if (!this.peerByBlock.has(blockId)) dirtyBlocks.add(blockId);
    }

    this.peerByBlock.clear();
    for (const [blockId, peer] of nextByBlock.entries()) {
      this.peerByBlock.set(blockId, peer);
    }

    if (this.peerByBlock.size > 0) {
      this.ensurePeerSweepRunning();
    } else {
      this.stopPeerSweep();
    }

    for (const blockId of dirtyBlocks) {
      this.emitBlockState(blockId);
    }
  }

  private ensurePeerSweepRunning(): void {
    if (this.disposed || this.peerSweepTimer) return;
    this.peerSweepTimer = setInterval(() => this.sweepStalePeers(), PEER_SWEEP_INTERVAL_MS);
  }

  private stopPeerSweep(): void {
    if (this.peerSweepTimer) {
      clearInterval(this.peerSweepTimer);
      this.peerSweepTimer = null;
    }
  }
}
