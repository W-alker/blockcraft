import { CsModalRef, CsModalService } from '@cses/ui/modal';
import {
  ZERO_IMAGE_CROP,
  areImageCropsEqual,
  normalizeImageCrop,
  type ImageCropInsets,
} from '@ccc/blockcraft/snapshot-viewer/specs';
import { Subscription, filter, merge, take } from 'rxjs';
import { deriveObjectSizeFromPixels } from '../../framework';
import { isAutoWidthTableMedia } from '../../blocks/table-block/table-auto-width-media';
import {
  ImageCropDialogComponent,
  type ImageCropDialogData,
  type ImageCropDialogResult,
  type ImageCropDialogStatus,
} from './widgets/image-crop-dialog.component';

const isPositiveNumber = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

export function computeCroppedImageDimensions(
  rawWidth: number,
  ar: number,
  initialCrop: ImageCropInsets | null | undefined,
  targetCrop: ImageCropInsets | null | undefined,
  basisWidth: number,
  options: {
    isAbsolute: boolean;
    maxFlowWidth?: number | null;
    exactAr?: boolean;
    naturalAr?: number | null;
  },
): { crop: ImageCropInsets | null; wr: number; ar: number } | null {
  if (!isPositiveNumber(rawWidth)) return null;
  const prev = normalizeImageCrop(initialCrop) ?? ZERO_IMAGE_CROP;
  const prevW = 1 - prev.l - prev.r;
  const prevH = 1 - prev.t - prev.b;

  const maxFlowWidth = !options.isAbsolute && isPositiveNumber(options.maxFlowWidth) ? options.maxFlowWidth : null;
  const visibleWidth = maxFlowWidth ? Math.min(rawWidth, maxFlowWidth) : rawWidth;

  let initialAr: number;
  if (options.exactAr !== false) {
    if (!isPositiveNumber(ar)) return null;
    initialAr = ar;
  } else {
    if (!isPositiveNumber(options.naturalAr)) return null;
    initialAr = options.naturalAr * (prevW / prevH);
  }

  const fullWidth = visibleWidth / prevW;
  const fullHeight = visibleWidth / initialAr / prevH;

  const next = normalizeImageCrop(targetCrop);
  const effective = next ?? ZERO_IMAGE_CROP;
  let finalWidth = fullWidth * (1 - effective.l - effective.r);
  let finalHeight = fullHeight * (1 - effective.t - effective.b);

  if (maxFlowWidth && finalWidth > maxFlowWidth) {
    const nextAr = finalWidth / finalHeight;
    finalWidth = maxFlowWidth;
    finalHeight = finalWidth / nextAr;
  }

  const derived = deriveObjectSizeFromPixels(finalWidth, finalHeight, basisWidth, options.isAbsolute);
  return derived ? { crop: next, wr: derived.wr, ar: derived.ar } : null;
}

/** Plugin-level controller that owns the centered image crop modal session. */
export class ImageCropController {
  private modalRef?: CsModalRef<ImageCropDialogComponent, ImageCropDialogResult | null>;
  private sessionCleanup?: () => void;
  private destroyed = false;

  constructor(
    private readonly doc: BlockCraft.Doc,
    private readonly modalService: CsModalService | null | undefined,
  ) {}

  get hasModalService(): boolean {
    return !this.destroyed && !!this.modalService;
  }

  canCrop(block: BlockCraft.IBlockComponents['image']): boolean {
    if (!this.hasModalService || this.doc.isReadonly || this.doc.readonlyManager.isReadonly(block)) {
      return false;
    }
    if (this.doc.placement.isInObjectGroup(block.id)) return false;
    return !!block.props.src && !block.isPeerUploading;
  }

  open(block: BlockCraft.IBlockComponents['image'], onClosed?: () => void): boolean {
    if (!this.canCrop(block)) return false;
    this.close();

    const dimensions = block.objectDimensions;
    if (!dimensions || dimensions.width <= 0 || (dimensions.exact !== false && dimensions.ar <= 0)) return false;

    const blockId = block.id;
    const initialSrc = block.props.src;
    const initialCrop = normalizeImageCrop(block.props.crop);
    const releaseLease = this.doc.virtualization.acquireBlockViewLease([blockId]);
    const subs = new Subscription();

    let ref: CsModalRef<ImageCropDialogComponent, ImageCropDialogResult | null> | undefined;
    let latestStatus: ImageCropDialogStatus = 'loading';
    const syncOkDisabled = (status: ImageCropDialogStatus) => {
      latestStatus = status;
      ref?.updateConfig?.({ okDisabled: status !== 'loaded' });
    };

    ref = this.modalService!.open<ImageCropDialogData, ImageCropDialogResult | null, ImageCropDialogComponent>({
      content: ImageCropDialogComponent,
      data: { src: initialSrc, initialCrop, onStatusChange: syncOkDisabled },
      title: '裁剪图片',
      ariaLabel: '裁剪图片',
      width: 'min(680px, calc(100vw - 32px))',
      centered: true,
      mask: true,
      maskClosable: false,
      keyboard: true,
      okText: '确定',
      cancelText: '取消',
      okDisabled: true,
      onOk: () => {
        const instance = ref?.componentInstance;
        if (instance?.imageStatus() === 'loading') return false;
        return instance?.buildResult() ?? null;
      },
    });
    if (latestStatus !== 'loading') syncOkDisabled(latestStatus);
    this.modalRef = ref;

    const cleanup = () => {
      subs.unsubscribe();
      releaseLease();
      if (this.modalRef === ref) this.modalRef = undefined;
      if (this.sessionCleanup === cleanup) this.sessionCleanup = undefined;
    };
    this.sessionCleanup = cleanup;

    subs.add(
      merge(
        this.doc.readonlySwitch$.pipe(filter(Boolean)),
        this.doc.readonlyManager.stateChange$.pipe(filter(() => this.doc.readonlyManager.isReadonly(blockId))),
        block.onDestroy$,
        this.doc.onDestroy$,
      ).subscribe(() => ref?.close()),
    );
    subs.add(
      block.onPropsChange
        .pipe(
          filter(
            () =>
              block.props.src !== initialSrc ||
              !areImageCropsEqual(block.props.crop, initialCrop) ||
              block.isPeerUploading ||
              this.doc.placement.isInObjectGroup(blockId),
          ),
        )
        .subscribe(() => {
          this.doc.messageService?.info('图片内容已更新，已关闭裁剪');
          ref?.close();
        }),
    );

    ref.afterClose.pipe(take(1)).subscribe(result => {
      cleanup();
      const live = !this.destroyed && result ? this.resolveLiveImage(blockId) : null;
      if (
        !live ||
        !result ||
        !this.canCrop(live) ||
        live.props.src !== initialSrc ||
        areImageCropsEqual(result.crop, live.props.crop)
      ) {
        onClosed?.();
        return;
      }
      const liveDims = live.objectDimensions;
      const canResetStretchedFit = live.props.fit === 'fill' && isPositiveNumber(result.naturalAr);
      const basisWidth = live.referenceWidth;
      const maxFlowWidth = live.isAbsolute
        ? null
        : isAutoWidthTableMedia(live.hostElement)
          ? basisWidth
          : Math.min(basisWidth, live.resizeMaxWidthContainer.clientWidth || basisWidth);
      const nextSize = liveDims
        ? computeCroppedImageDimensions(liveDims.width, liveDims.ar, initialCrop, result.crop, basisWidth, {
            isAbsolute: live.isAbsolute,
            maxFlowWidth,
            exactAr: canResetStretchedFit ? false : liveDims.exact,
            naturalAr: result.naturalAr,
          })
        : null;
      if (nextSize) {
        this.doc.crud.transact(() => {
          this.doc.placement.updateObjectGeometry(live, {
            wr: nextSize.wr,
            ar: nextSize.ar,
            width: null,
            height: null,
            crop: nextSize.crop,
            ...(canResetStretchedFit ? { fit: null } : {}),
          });
        });
      }
      onClosed?.();
    });
    return true;
  }

  close(): void {
    const ref = this.modalRef;
    this.sessionCleanup?.();
    ref?.close();
  }

  destroy(): void {
    this.destroyed = true;
    this.close();
  }

  private resolveLiveImage(blockId: string): BlockCraft.IBlockComponents['image'] | null {
    try {
      const block = this.doc.getBlockById(blockId);
      return block?.flavour === 'image' ? (block as BlockCraft.IBlockComponents['image']) : null;
    } catch {
      return null;
    }
  }
}

export interface CroppedImageRenderResult {
  blob: Blob;
  ext: string;
}

const PNG_FORMAT = { mime: 'image/png', ext: 'png' } as const;
const MIME_TO_EXT: Record<string, { mime: string; ext: string; quality?: number }> = {
  'image/jpeg': { mime: 'image/jpeg', ext: 'jpg', quality: 0.95 },
  'image/webp': { mime: 'image/webp', ext: 'webp', quality: 0.95 },
  'image/png': PNG_FORMAT,
};

function normalizeImageMime(type: string | undefined): string {
  const base = (type ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  return base === 'image/jpg' ? 'image/jpeg' : base;
}

async function decodeImageBlob(
  blob: Blob,
): Promise<{ source: CanvasImageSource; width: number; height: number; release: () => void } | null> {
  if (typeof createImageBitmap === 'function' && normalizeImageMime(blob.type) !== 'image/svg+xml') {
    try {
      const bitmap = await createImageBitmap(blob);
      if (bitmap.width > 0 && bitmap.height > 0) {
        return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
      }
      bitmap.close();
    } catch {
      // Fall back to HTMLImageElement decoding (e.g. SVG or unsupported bitmap formats).
    }
  }
  const objectUrl = URL.createObjectURL(blob);
  return await new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve({
          source: img,
          width: img.naturalWidth,
          height: img.naturalHeight,
          release: () => URL.revokeObjectURL(objectUrl),
        });
      } else {
        URL.revokeObjectURL(objectUrl);
        resolve(null);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(null);
    };
    img.src = objectUrl;
  });
}

/**
 * Renders the cropped pixel region of `src` into a standalone Blob via same-origin
 * fetched bytes (avoiding tainted-canvas errors on CORS-enabled image hosts).
 */
export async function renderCroppedImageBlob(
  src: string,
  crop: ImageCropInsets | null | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<CroppedImageRenderResult | null> {
  const normalized = normalizeImageCrop(crop);
  if (!normalized || !src) return null;
  try {
    // Bypass cached non-CORS responses populated by <img> without crossorigin (e.g. OSS without Vary: Origin).
    const response = /^https?:/i.test(src)
      ? await fetchImpl(src, { mode: 'cors', cache: 'no-store' })
      : await fetchImpl(src);
    if (!response.ok) return null;
    const sourceBlob = await response.blob();
    const decoded = await decodeImageBlob(sourceBlob);
    if (!decoded) return null;
    const canvas = document.createElement('canvas');
    try {
      const sx = Math.min(decoded.width - 1, Math.max(0, Math.round(normalized.l * decoded.width)));
      const sy = Math.min(decoded.height - 1, Math.max(0, Math.round(normalized.t * decoded.height)));
      const sw = Math.max(1, Math.min(decoded.width - sx, Math.round((1 - normalized.l - normalized.r) * decoded.width)));
      const sh = Math.max(1, Math.min(decoded.height - sy, Math.round((1 - normalized.t - normalized.b) * decoded.height)));

      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(decoded.source, sx, sy, sw, sh, 0, 0, sw, sh);

      const target = MIME_TO_EXT[normalizeImageMime(sourceBlob.type)] ?? PNG_FORMAT;
      const blob = await new Promise<Blob | null>(resolve =>
        canvas.toBlob(result => resolve(result), target.mime, target.quality),
      );
      if (!blob) return null;
      const actualExt = MIME_TO_EXT[normalizeImageMime(blob.type)]?.ext ?? target.ext;
      return { blob, ext: actualExt };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
      decoded.release();
    }
  } catch {
    return null;
  }
}
