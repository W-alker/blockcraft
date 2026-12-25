import {sanitizeHyperlinkUrl} from './rels-parser';
import type {DocxExternalImageRef, DocxImportWarning, DocxMediaAsset, DocxParseOptions} from './types';
import type {ZipArchive} from './zip-reader';

const SUPPORTED_IMAGE_MIMES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  avif: 'image/avif',
};

const UNSUPPORTED_VECTOR_EXTS = new Set(['emf', 'wmf', 'tif', 'tiff', 'eps', 'pict']);

export const DEFAULT_PAGE_CONTENT_WIDTH_PX = 680;
export const EMU_PER_PIXEL = 9525;

export function emuToPx(emu: number | undefined): number | undefined {
  if (emu === undefined || !Number.isFinite(emu) || emu <= 0) return undefined;
  return Math.max(1, Math.round(emu / EMU_PER_PIXEL));
}

export function inferDocxImageMime(entryPath: string): {mime: string; supported: boolean; ext: string} {
  const fileName = entryPath.split('/').pop() ?? '';
  const ext = fileName.includes('.') ? fileName.split('.').pop()!.toLowerCase() : '';
  if (ext in SUPPORTED_IMAGE_MIMES) {
    return {mime: SUPPORTED_IMAGE_MIMES[ext]!, supported: true, ext};
  }
  if (UNSUPPORTED_VECTOR_EXTS.has(ext)) {
    return {mime: `image/${ext}`, supported: false, ext};
  }
  return {mime: 'application/octet-stream', supported: false, ext};
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    let binary = '';
    for (let j = 0; j < slice.length; j++) {
      binary += String.fromCharCode(slice[j]!);
    }
    parts.push(binary);
  }
  return btoa(parts.join(''));
}

export interface ResolvedImageInfo {
  readonly src: string;
  readonly widthPx?: number;
  readonly heightPx?: number;
  readonly alt?: string;
}

interface PendingImageTask {
  readonly run: () => Promise<string | null> | string | null;
  readonly fileName: string;
  readonly resolve: (url: string | null) => void;
}

/**
 * Deduplicates and resolves embedded `word/media/*` images with bounded concurrency.
 */
export class DocxMediaResolver {
  private readonly cache = new Map<string, Promise<string | null>>();
  private readonly queue: PendingImageTask[] = [];
  private activeCount = 0;
  private readonly concurrency: number;

  constructor(
    private readonly archive: ZipArchive,
    private readonly options: DocxParseOptions,
    private readonly warnings: DocxImportWarning[],
  ) {
    this.concurrency = Math.max(1, Math.min(16, options.imageConcurrency ?? 4));
  }

  async resolveMedia(params: {
    relId: string;
    entryPath: string;
    widthPx?: number;
    heightPx?: number;
    alt?: string;
    usage?: 'block' | 'inline';
  }): Promise<ResolvedImageInfo | null> {
    const usage = params.usage ?? 'block';
    const {mime, supported, ext} = inferDocxImageMime(params.entryPath);
    const fileName = params.entryPath.split('/').pop() || `${params.relId}.${ext || 'bin'}`;

    if (!supported) {
      this.warnings.push({
        code: 'unsupported-image-format',
        message: `跳过浏览器不支持的图片格式：${fileName} (${ext || 'unknown'})`,
      });
      return null;
    }

    const cacheKey = `${usage}:${params.entryPath}`;
    let promise = this.cache.get(cacheKey);
    if (!promise) {
      promise = this.loadAndResolve(
        params.relId,
        params.entryPath,
        fileName,
        mime,
        usage,
        params.widthPx,
        params.heightPx,
        params.alt,
      );
      this.cache.set(cacheKey, promise);
    }

    const src = await promise;
    if (!src) return null;
    return {
      src,
      widthPx: params.widthPx,
      heightPx: params.heightPx,
      alt: params.alt,
    };
  }

  async resolveExternalMedia(ref: DocxExternalImageRef): Promise<ResolvedImageInfo | null> {
    if (!this.options.resolveExternalImage) {
      const safeUrl = sanitizeHyperlinkUrl(ref.target);
      if (!safeUrl || !/^https?:/i.test(safeUrl)) return null;
      return {
        src: safeUrl,
        widthPx: ref.widthPx,
        heightPx: ref.heightPx,
        alt: ref.alt,
      };
    }

    const cacheKey = `external:${ref.usage}:${ref.target}`;
    let promise = this.cache.get(cacheKey);
    if (!promise) {
      promise = this.enqueueResolve(() => this.options.resolveExternalImage!(ref), ref.target);
      this.cache.set(cacheKey, promise);
    }

    const src = await promise;
    if (!src) return null;
    return {
      src,
      widthPx: ref.widthPx,
      heightPx: ref.heightPx,
      alt: ref.alt,
    };
  }

  private async loadAndResolve(
    relId: string,
    entryPath: string,
    fileName: string,
    mimeType: string,
    usage: 'block' | 'inline',
    widthPx?: number,
    heightPx?: number,
    alt?: string,
  ): Promise<string | null> {
    const data = await this.archive.readBytes(entryPath);
    if (!data || data.byteLength === 0) {
      this.warnings.push({
        code: 'image-resolve-failed',
        message: `未在 DOCX 中找到图片资源：${entryPath}`,
      });
      return null;
    }

    const asset: DocxMediaAsset = {
      relId,
      entryPath,
      fileName,
      mimeType,
      data,
      widthPx,
      heightPx,
      alt,
    };

    if (this.options.resolveImage) {
      return this.enqueueResolve(() => this.options.resolveImage!(asset), fileName);
    }

    if (this.options.fileService && typeof File !== 'undefined') {
      try {
        const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
        const file = new File([buffer], fileName, {type: mimeType});

        // Inline / wrapped images bypass DocUploadManager, so never pass a `__blockcraft_local__:` URL directly.
        if (usage === 'inline') {
          if (typeof this.options.fileService.uploadImg === 'function') {
            const uploaded = await this.enqueueResolve(
              () => this.options.fileService!.uploadImg!(file),
              fileName,
            );
            if (uploaded) return uploaded;
          }
          const localUrl = this.options.fileService.createObjectURL(file);
          if (localUrl) {
            const isLocal = this.options.fileService.isLocalObjectURL?.(localUrl)
              ?? localUrl.startsWith('__blockcraft_local__:');
            if (!isLocal) return localUrl;
            const previewUrl = this.options.fileService.getFilePreviewURLByObjectURL?.(localUrl);
            if (previewUrl && !previewUrl.startsWith('__blockcraft_local__:')) {
              return previewUrl;
            }
          }
        } else {
          const url = this.options.fileService.createObjectURL(file);
          if (url) return url;
        }
      } catch {
        // Fall through to data URI if permitted
      }
    }

    if (this.options.fallbackDataUri !== false) {
      return `data:${mimeType};base64,${bytesToBase64(data)}`;
    }

    return null;
  }

  private enqueueResolve(
    fn: () => Promise<string | null> | string | null,
    fileName: string,
  ): Promise<string | null> {
    return new Promise<string | null>(resolve => {
      this.queue.push({run: fn, fileName, resolve});
      this.pumpQueue();
    });
  }

  private pumpQueue(): void {
    while (this.activeCount < this.concurrency && this.queue.length > 0) {
      const task = this.queue.shift()!;
      this.activeCount++;
      Promise.resolve()
        .then(() => task.run())
        .then(
          url => {
            if (!url) {
              this.warnings.push({
                code: 'image-resolve-failed',
                message: `图片资源未能解析或上传：${task.fileName}`,
              });
            }
            task.resolve(url || null);
          },
          () => {
            this.warnings.push({
              code: 'image-resolve-failed',
              message: `图片资源上传失败：${task.fileName}`,
            });
            task.resolve(null);
          },
        )
        .finally(() => {
          this.activeCount--;
          this.pumpQueue();
        });
    }
  }
}

/**
 * Compute BlockCraft `wr` (width ratio 1..100) and `ar` (aspect ratio) for a block image,
 * preserving natural visual proportions instead of stretching small images full-width.
 */
export function computeImageBlockDimensions(
  widthPx?: number,
  heightPx?: number,
): {wr: number; ar?: number} {
  if (!widthPx || widthPx <= 0) {
    return {wr: 100};
  }
  const wr = Math.max(10, Math.min(100, Math.round((widthPx / DEFAULT_PAGE_CONTENT_WIDTH_PX) * 100)));
  const ar = heightPx && heightPx > 0 ? Math.round((widthPx / heightPx) * 10000) / 10000 : undefined;
  return {wr, ar};
}
