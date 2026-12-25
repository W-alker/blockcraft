import type {BlockSnapshot} from '@ccc/blockcraft/framework/model';
import {
  createCaptionBlockSnapshot,
  createParagraphBlockSnapshot,
} from '@ccc/blockcraft/framework/block-std/primitives';
import {
  classifyImportResourceSource,
  decodeDataImageUriToFile,
  formatMissingImportResourceLabel,
  IMPORT_ALT_META_KEY,
  type ImportLocalImageResolver,
} from './import-resources';

const DEFAULT_IMAGE_CONCURRENCY = 4;
const INTERNAL_FILE_TOKEN_PREFIX = '__bc_import_file__:';

const MEDIA_KIND_LABELS: Readonly<Record<'video' | 'audio' | 'attachment', '视频' | '音频' | '附件'>> = {
  video: '视频',
  audio: '音频',
  attachment: '附件',
};

export interface PendingImportedImageUpload {
  readonly blockId: string;
  readonly file: File;
}

export interface EmbeddedImportAssetLike {
  toFile(): File;
}

export interface FinalizeImportedResourcesOptions {
  /** Pre-collected files keyed by synthetic tokens already stored in block/inline image sources (e.g. DOCX media). */
  readonly collectedFiles?: ReadonlyMap<string, File>;
  /** Upload callback used for inline image embeds and non-deferred block images. */
  readonly uploadImage?: (file: File) => Promise<string>;
  /**
   * When true, resolved block-level images clear `props.src` and return `{ blockId, file }`
   * in `pendingImageUploads` so the mounted editor uploads them asynchronously via `DocUploadManager`.
   */
  readonly deferBlockImages?: boolean;
  /** Optional archive/MHTML embedded asset lookup (checked before `localResourceResolver`). */
  readonly lookupEmbeddedAsset?: (rawSrc: string) => EmbeddedImportAssetLike | null;
  /** Optional host-supplied local relative-image resolver (e.g. `createLocalImageResolver`). */
  readonly localResourceResolver?: ImportLocalImageResolver;
  /** Optional raw reference table (e.g. for DOCX external linked images with alt text). */
  readonly externalRefs?: ReadonlyMap<string, {readonly rawSrc: string; readonly alt?: string}>;
  /** Max concurrent image resolutions / uploads (default `4`). */
  readonly concurrency?: number;
}

export interface FinalizeImportedResourcesResult {
  readonly children: BlockSnapshot[];
  readonly pendingImageUploads: PendingImportedImageUpload[];
  readonly resolvedLocalImageCount: number;
  readonly missingImageCount: number;
  readonly warnings: string[];
}

interface BlockImageRef {
  readonly block: BlockSnapshot;
  readonly parentList: BlockSnapshot[];
  readonly token: string;
  readonly file: File;
}

interface InlineImageRef {
  readonly block: BlockSnapshot;
  readonly op: Record<string, unknown>;
  readonly token: string;
  readonly file: File;
}

interface PendingLocalBlockImage {
  readonly block: BlockSnapshot;
  readonly parentList: BlockSnapshot[];
  readonly rawSrc: string;
  readonly alt?: string;
}

interface PendingLocalInlineImage {
  readonly block: BlockSnapshot;
  readonly op: Record<string, unknown>;
  readonly rawSrc: string;
  readonly alt?: string;
}

interface LocalMediaDegradeTarget {
  readonly block: BlockSnapshot;
  readonly parentList: BlockSnapshot[];
  readonly kindLabel: '视频' | '音频' | '附件';
  readonly rawUrl: string;
  readonly name?: string;
}

/**
 * Post-process an imported BlockCraft snapshot tree so no dead relative/local paths or
 * oversized base64 Data URIs ever leak into persisted collaborative documents:
 * - Decodes `data:image/...` URIs into uploadable `File`s;
 * - Resolves embedded (MHTML/archive) and local relative/同目录 images with deduplication;
 * - Converts unresolvable block images to interactive empty placeholders (`src: ''`) + `caption`;
 * - Converts unresolvable inline images & local media blocks to readable text notes;
 * - Strips temporary import metadata (`__bcImportAlt`) and ensures a non-empty children array.
 */
export async function finalizeImportedBlockResources(
  children: BlockSnapshot[],
  options: FinalizeImportedResourcesOptions = {},
): Promise<FinalizeImportedResourcesResult> {
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_IMAGE_CONCURRENCY);
  const warnings: string[] = [];
  const blockImageRefs: BlockImageRef[] = [];
  const inlineImageRefs: InlineImageRef[] = [];
  const localBlockImages: PendingLocalBlockImage[] = [];
  const localInlineImages: PendingLocalInlineImage[] = [];
  const missingBlockImages: Array<{block: BlockSnapshot; rawSrc: string; alt?: string}> = [];
  const localMediaDegrades: LocalMediaDegradeTarget[] = [];
  const collectedFiles = options.collectedFiles;
  let internalSeq = 0;
  let dataUriSeq = 0;
  let resolvedLocalImageCount = 0;
  let missingImageCount = 0;

  const nextInternalToken = () => `${INTERNAL_FILE_TOKEN_PREFIX}${internalSeq++}`;

  const takeImportAlt = (block: BlockSnapshot): string | undefined => {
    const meta = block.meta as Record<string, unknown> | undefined;
    if (!meta || !(IMPORT_ALT_META_KEY in meta)) return undefined;
    const raw = meta[IMPORT_ALT_META_KEY];
    delete meta[IMPORT_ALT_META_KEY];
    return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
  };

  const unwrapExternalRef = (raw: string, fallbackAlt?: string): {rawSrc: string; alt?: string} => {
    const ref = options.externalRefs?.get(raw);
    if (ref) {
      return {rawSrc: ref.rawSrc, alt: ref.alt ?? fallbackAlt};
    }
    return {rawSrc: raw, alt: fallbackAlt};
  };

  const visitList = (list: BlockSnapshot[]) => {
    for (const block of list) {
      const props = block.props as Record<string, unknown> | undefined;
      const importAlt = takeImportAlt(block);

      if (block.flavour === 'image') {
        const src = props?.['src'];
        if (typeof src === 'string' && src) {
          const precollected = collectedFiles?.get(src);
          if (precollected) {
            blockImageRefs.push({block, parentList: list, token: src, file: precollected});
          } else {
            const {rawSrc, alt} = unwrapExternalRef(src, importAlt);
            const classified = classifyImportResourceSource(rawSrc);
            if (classified.kind === 'remote') {
              if (classified.url !== src) {
                block.props = {...block.props, src: classified.url} as BlockSnapshot['props'];
              }
            } else if (classified.kind === 'data-uri') {
              const decoded = decodeDataImageUriToFile(classified.uri, dataUriSeq++);
              if (decoded) {
                blockImageRefs.push({block, parentList: list, token: nextInternalToken(), file: decoded});
              } else {
                missingBlockImages.push({block, rawSrc: '内嵌图片数据', alt});
                missingImageCount++;
                warnings.push('内嵌图片数据格式不支持或体积超限，已保留占位');
              }
            } else if (classified.kind === 'local') {
              localBlockImages.push({block, parentList: list, rawSrc: classified.rawSrc, alt});
            }
          }
        }
      } else if (block.flavour === 'video' || block.flavour === 'audio' || block.flavour === 'attachment') {
        if (block.flavour === 'video' && classifyImportResourceSource(props?.['poster']).kind === 'local') {
          const nextProps = {...props};
          delete nextProps['poster'];
          block.props = nextProps as BlockSnapshot['props'];
        }
        const rawUrl = typeof props?.['url'] === 'string' ? props['url'] : '';
        const urlClassified = classifyImportResourceSource(rawUrl);
        if (urlClassified.kind === 'remote' && urlClassified.url !== rawUrl) {
          block.props = {...block.props, url: urlClassified.url} as BlockSnapshot['props'];
        } else if (urlClassified.kind === 'local') {
          localMediaDegrades.push({
            block,
            parentList: list,
            kindLabel: MEDIA_KIND_LABELS[block.flavour],
            rawUrl: urlClassified.rawSrc,
            name: typeof props?.['name'] === 'string' ? props['name'].trim() || undefined : undefined,
          });
        }
      }

      if (block.nodeType === 'editable' && Array.isArray(block.children)) {
        for (const op of block.children as unknown as Array<Record<string, unknown>>) {
          const insert = op?.['insert'];
          if (!insert || typeof insert !== 'object') continue;
          const imageSrc = (insert as Record<string, unknown>)['image'];
          if (typeof imageSrc !== 'string' || !imageSrc) continue;

          const precollected = collectedFiles?.get(imageSrc);
          if (precollected) {
            inlineImageRefs.push({block, op, token: imageSrc, file: precollected});
          } else {
            const attrs = op['attributes'] as Record<string, unknown> | undefined;
            const inlineAlt = typeof attrs?.['alt'] === 'string' && attrs['alt'].trim()
              ? attrs['alt'].trim()
              : undefined;
            const {rawSrc, alt} = unwrapExternalRef(imageSrc, inlineAlt);
            const classified = classifyImportResourceSource(rawSrc);
            if (classified.kind === 'remote') {
              if (classified.url !== imageSrc) {
                op['insert'] = {...(insert as Record<string, unknown>), image: classified.url};
              }
            } else if (classified.kind === 'data-uri') {
              const decoded = decodeDataImageUriToFile(classified.uri, dataUriSeq++);
              if (decoded) {
                inlineImageRefs.push({block, op, token: nextInternalToken(), file: decoded});
              } else {
                degradeInlineImageOp(op, '内嵌图片数据', alt);
                missingImageCount++;
                warnings.push('行内内嵌图片格式不支持或体积超限，已转为文本提示');
              }
            } else if (classified.kind === 'local') {
              localInlineImages.push({block, op, rawSrc: classified.rawSrc, alt});
            }
          }
        }
      } else if (Array.isArray(block.children)) {
        visitList(block.children as BlockSnapshot[]);
      }
    }
  };
  visitList(children);

  // 1. Resolve embedded / local relative images with per-path deduplication
  if (localBlockImages.length > 0 || localInlineImages.length > 0) {
    const uniqueRawSrcs = Array.from(new Set([
      ...localBlockImages.map(item => item.rawSrc),
      ...localInlineImages.map(item => item.rawSrc),
    ]));
    const resolvedBySrc = new Map<string, {file: File; source: 'embedded' | 'local'} | null>();

    await runWithConcurrency(uniqueRawSrcs, concurrency, async rawSrc => {
      const embedded = options.lookupEmbeddedAsset?.(rawSrc) ?? null;
      if (embedded) {
        resolvedBySrc.set(rawSrc, {file: embedded.toFile(), source: 'embedded'});
        return;
      }
      const localFile = options.localResourceResolver
        ? await options.localResourceResolver.resolveImage(rawSrc).catch(() => null)
        : null;
      resolvedBySrc.set(rawSrc, localFile ? {file: localFile, source: 'local'} : null);
    });

    for (const item of localBlockImages) {
      const hit = resolvedBySrc.get(item.rawSrc);
      if (hit) {
        blockImageRefs.push({block: item.block, parentList: item.parentList, token: nextInternalToken(), file: hit.file});
        if (hit.source === 'local') resolvedLocalImageCount++;
      } else {
        missingBlockImages.push({block: item.block, rawSrc: item.rawSrc, alt: item.alt});
        missingImageCount++;
        warnings.push(`本地图片未找到，已保留占位：${item.rawSrc}`);
      }
    }

    for (const item of localInlineImages) {
      const hit = resolvedBySrc.get(item.rawSrc);
      if (hit) {
        inlineImageRefs.push({block: item.block, op: item.op, token: nextInternalToken(), file: hit.file});
        if (hit.source === 'local') resolvedLocalImageCount++;
      } else {
        degradeInlineImageOp(item.op, item.rawSrc, item.alt);
        missingImageCount++;
        warnings.push(`行内本地图片未找到，已转为文本提示：${item.rawSrc}`);
      }
    }
  }

  // 2. Apply missing-image placeholders and degrade unreachable local media blocks
  for (const item of missingBlockImages) {
    markBlockImageMissing(item.block, item.rawSrc, item.alt);
  }
  for (const target of localMediaDegrades) {
    const index = target.parentList.indexOf(target.block);
    if (index < 0) continue;
    const label = formatMissingImportResourceLabel(target.rawUrl, target.name);
    target.parentList[index] = createParagraphBlockSnapshot(`[本地${target.kindLabel}未导入：${label}]`);
    warnings.push(`本地${target.kindLabel}未导入，已转为文本提示：${target.rawUrl}`);
  }

  // 3. Hand off deferred block images or upload inline / immediate images concurrently
  const pendingImageUploads: PendingImportedImageUpload[] = [];
  const tokensToUploadNow = new Map<string, File>();

  for (const ref of blockImageRefs) {
    if (options.deferBlockImages) {
      ref.block.props = {...ref.block.props, src: ''} as BlockSnapshot['props'];
      pendingImageUploads.push({blockId: ref.block.id, file: ref.file});
    } else {
      tokensToUploadNow.set(ref.token, ref.file);
    }
  }
  for (const ref of inlineImageRefs) {
    tokensToUploadNow.set(ref.token, ref.file);
  }

  const uploadedUrls = new Map<string, string | null>();
  if (tokensToUploadNow.size > 0) {
    await runWithConcurrency([...tokensToUploadNow.entries()], concurrency, async ([token, imageFile]) => {
      if (!options.uploadImage) {
        uploadedUrls.set(token, null);
        warnings.push(`图片「${imageFile.name}」暂无法上传，已跳过`);
        return;
      }
      try {
        const url = await options.uploadImage(imageFile);
        uploadedUrls.set(token, url || null);
        if (!url) warnings.push(`图片「${imageFile.name}」上传失败，已跳过`);
      } catch {
        uploadedUrls.set(token, null);
        warnings.push(`图片「${imageFile.name}」上传失败，已跳过`);
      }
    });
  }

  if (!options.deferBlockImages && blockImageRefs.length > 0) {
    const failedBlocks = new Set<BlockSnapshot>();
    for (const ref of blockImageRefs) {
      const url = uploadedUrls.get(ref.token);
      if (url) {
        ref.block.props = {...ref.block.props, src: url} as BlockSnapshot['props'];
      } else {
        failedBlocks.add(ref.block);
      }
    }
    if (failedBlocks.size > 0) {
      for (const parentList of new Set(blockImageRefs.filter(r => failedBlocks.has(r.block)).map(r => r.parentList))) {
        for (let i = parentList.length - 1; i >= 0; i--) {
          if (failedBlocks.has(parentList[i]!)) parentList.splice(i, 1);
        }
      }
    }
  }

  if (inlineImageRefs.length > 0) {
    const failedInlineOpsByBlock = new Map<BlockSnapshot, Set<Record<string, unknown>>>();
    for (const ref of inlineImageRefs) {
      const url = uploadedUrls.get(ref.token);
      if (url) {
        ref.op['insert'] = {...(ref.op['insert'] as Record<string, unknown>), image: url};
      } else {
        let set = failedInlineOpsByBlock.get(ref.block);
        if (!set) {
          set = new Set();
          failedInlineOpsByBlock.set(ref.block, set);
        }
        set.add(ref.op);
      }
    }
    for (const [block, failedOps] of failedInlineOpsByBlock) {
      block.children = (block.children as unknown[]).filter(
        op => !failedOps.has(op as Record<string, unknown>),
      ) as BlockSnapshot['children'];
    }
  }

  return {
    children: children.length > 0 ? children : [createParagraphBlockSnapshot()],
    pendingImageUploads,
    resolvedLocalImageCount,
    missingImageCount,
    warnings,
  };
}

function markBlockImageMissing(block: BlockSnapshot, rawSrc: string, alt?: string): void {
  block.props = {...block.props, src: ''} as BlockSnapshot['props'];

  const existingChildren = Array.isArray(block.children) ? (block.children as BlockSnapshot[]) : [];
  const existingCaption = existingChildren.find(child => child?.flavour === 'caption');

  if (existingCaption && Array.isArray(existingCaption.children)) {
    const hasText = existingCaption.children.some(
      op => op && typeof op === 'object'
        && typeof (op as Record<string, unknown>)['insert'] === 'string'
        && ((op as Record<string, unknown>)['insert'] as string).trim().length > 0,
    );
    if (hasText) {
      (existingCaption.children as unknown[]).push({
        insert: `（未找到本地图片：${formatMissingImportResourceLabel(rawSrc)}，点击上方占位区重新上传）`,
      });
      return;
    }
  }

  const captionBlock = createCaptionBlockSnapshot(
    `未找到本地图片：${formatMissingImportResourceLabel(rawSrc, alt)}（点击上方占位区重新上传）`,
  );
  if (existingCaption) {
    existingChildren[existingChildren.indexOf(existingCaption)] = captionBlock;
  } else {
    block.children = [...existingChildren, captionBlock] as BlockSnapshot['children'];
  }
}

function degradeInlineImageOp(op: Record<string, unknown>, rawSrc: string, alt?: string): void {
  op['insert'] = `[图片缺失：${formatMissingImportResourceLabel(rawSrc, alt)}]`;
  delete op['attributes'];
}

async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({length: workerCount}, async () => {
    while (cursor < items.length) {
      await worker(items[cursor++]!);
    }
  }));
}
