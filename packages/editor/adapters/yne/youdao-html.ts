// 有道云来源适配： HTML fallback.
//
// 有道云 HTML paste path. WKWebView (Tauri) and some browsers strip 有道云's
// custom clipboard MIME types (text/yne-json, text/yne-image-json), leaving only
// text/html. But the full high-fidelity structure survives inside that HTML as
// `<article data-content="[…bulb JSON…]">` (an HTML attribute), and image bytes
// survive as visible `<img data-media-type="image" src="data:…">`.
//
// 来源识别由 clipboard-source-adapter.ts 接入剪贴板，优先于通用 HTML codec。
// 转换阶段只生成快照；附件标记在插入前剥离，重传由剪贴板安排到下一 tick。

import type {DocFilePort} from '@ccc/blockcraft/framework/ports';
import type {BlockSnapshot} from '@ccc/blockcraft/framework/model';
import {generateId} from '@ccc/blockcraft/framework/block-std/primitives';
import {
  createRootBlockSnapshot,
} from '@ccc/blockcraft/framework/block-std/primitives';
import { BulbConvertContext, BulbNode, convertBulbBlock } from "./bulb-converter";

/**
 * Diagnostic log, gated behind `window.__BC_PASTE_LOG__` (same flag as the paste
 * inspector). Lets us see — in a real WKWebview — exactly which stage of the
 * 有道云 parse failed, without adding console noise to production.
 */
export function ynedbg(...args: unknown[]): void {
  if (typeof window === 'undefined') return;
  if (!(window as unknown as Record<string, unknown>)['__BC_PASTE_LOG__']) return;
  // eslint-disable-next-line no-console
  console.warn('[YNE]', ...args);
}

/** Cheap marker check before paying for DOMParser. */
export function isYoudaoHtml(html: string): boolean {
  return html.includes('yne-bulb-block') || /<article[^>]*\bdata-content=/.test(html);
}

export function parseYoudaoHtml(html: string, fileService: DocFilePort): BlockSnapshot | null {
  if (typeof DOMParser === 'undefined') { ynedbg('no DOMParser in this environment'); return null; }
  try {
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const article = parsed.querySelector('article[data-content]');
    const raw = article?.getAttribute('data-content'); // DOM already entity-decodes &quot; etc.
    if (!raw) { ynedbg('no <article data-content> found; article=', !!article); return null; }

    const blocks = JSON.parse(raw) as BulbNode[];
    if (!Array.isArray(blocks) || !blocks.length) { ynedbg('data-content parsed but empty/non-array'); return null; }

    // Image bytes live in the visible <img data-media-type="image" src="data:…">,
    // in document order — the bulb image blocks are traversed in the same order.
    const imageDataUris = Array.from(parsed.querySelectorAll('img[data-media-type="image"]'))
      .map(img => img.getAttribute('src') || '')
      .filter(src => src.startsWith('data:'));

    const ctx: BulbConvertContext = {
      imageDataUris,
      imageCursor: { i: 0 },
      fileService,
    };

    const children: BlockSnapshot[] = [];
    for (const block of blocks) {
      children.push(...convertBulbBlock(block, ctx));
    }
    if (!children.length) { ynedbg('converted 0 children from', blocks.length, 'blocks'); return null; }

    ynedbg('ok →', children.length, 'blocks from', blocks.length, 'bulb blocks');
    return createRootBlockSnapshot(generateId(), children);
  } catch (e) {
    ynedbg('parse threw:', e);
    return null;
  }
}
