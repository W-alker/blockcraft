import type {BlockSnapshot} from '@ccc/blockcraft/framework/model';
import type {DocFilePort} from '@ccc/blockcraft/framework/ports';
import {
  createRootBlockSnapshot,
  generateId,
} from '@ccc/blockcraft/framework/block-std/primitives';
import {convertBlock} from './block-converters';
import type {YneBlock, YneConvertContext, YneImageMap} from './types';

export interface ParseYneJsonOptions {
  /** Raw `text/yne-image-json` payload or pre-parsed URL -> base64 data URI map. */
  imageMap?: Map<string, string> | string | null;
  fileService: DocFilePort;
  onWarn?: (message: string, error: unknown) => void;
}

export function parseYneImageMap(raw: string | null | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!raw) return map;
  try {
    const parsed = JSON.parse(raw) as YneImageMap;
    const data = parsed?.data ?? {};
    for (const [url, val] of Object.entries(data)) {
      if (val?.base64) map.set(url, val.base64);
    }
  } catch {
    // image bytes are best-effort; images fall back to their source URL
  }
  return map;
}

/**
 * Pure parser for 有道云's `text/yne-json` payload. Zero editor runtime or
 * Angular dependency; can run standalone in Node or browser environments.
 */
export function parseYneJson(
  raw: string | null | undefined,
  options: ParseYneJsonOptions,
): BlockSnapshot | null {
  if (!raw) return null;

  try {
    const blocks = JSON.parse(raw) as YneBlock[];
    if (!Array.isArray(blocks) || !blocks.length) return null;

    const imageMap = options.imageMap instanceof Map
      ? options.imageMap
      : parseYneImageMap(options.imageMap);

    const ctx: YneConvertContext = {
      imageMap,
      fileService: options.fileService,
    };

    const children: BlockSnapshot[] = [];
    for (const block of blocks) {
      children.push(...convertBlock(block, ctx));
    }
    if (!children.length) return null;

    return createRootBlockSnapshot(generateId(), children);
  } catch (e) {
    options.onWarn?.('parseYneJson failed', e);
    return null;
  }
}
