// 有道云来源适配： editor clipboard runtime adapter composition.
import type {IBlockSnapshot} from '../../../framework/block-std/types/block.type';
import {DOC_FILE_SERVICE_TOKEN} from '../../../framework/angular/host-service-tokens';
import {
  YNE_IMAGE_JSON_MIME,
  YNE_JSON_MIME,
  parseYneJson,
} from '@ccc/blockcraft/adapters/yne';

export {rehostYneAttachments} from './resource';
export {
  collectAndStripRehostMarkers,
  parseYneJson,
  parseYneImageMap,
  parseYoudaoHtml,
  isYoudaoHtml,
  ynedbg,
  YNE_JSON_MIME,
  YNE_IMAGE_JSON_MIME,
  type ParseYneJsonOptions,
  type YneDeferredAttachment,
} from '@ccc/blockcraft/adapters/yne';

interface YneClipboardState {
  dataTypes: readonly string[];
  getData: (type: string) => string | null;
}

/**
 * Parse 有道云's `text/yne-json` clipboard payload into a root snapshot using
 * the active editor document's file service.
 */
export function parseYneClipboard(
  state: YneClipboardState,
  doc: BlockCraft.Doc,
): IBlockSnapshot | null {
  return parseYneJson(state.getData(YNE_JSON_MIME), {
    imageMap: state.getData(YNE_IMAGE_JSON_MIME),
    fileService: doc.injector.get(DOC_FILE_SERVICE_TOKEN),
    onWarn: (message, error) => doc.logger?.warn?.(message, error),
  }) as IBlockSnapshot | null;
}
