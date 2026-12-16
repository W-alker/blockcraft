import type {DocLinkPreviewPort, LinkPreviewData} from '@ccc/blockcraft/framework/ports';
import {
  isAbortError,
  queryDefaultLinkPreview,
  type LinkPreviewResponseData,
} from '@ccc/blockcraft/snapshot-viewer/specs';

export {isAbortError, type LinkPreviewResponseData};

export class DocLinkPreviewerService implements DocLinkPreviewPort {
  private _endpoint = 'https://affine-worker.toeverything.workers.dev/api/worker/link-preview';

  query = async (
    url: string,
    signal?: AbortSignal
  ): Promise<Partial<LinkPreviewData>> => {
    return queryDefaultLinkPreview(url, signal, this._endpoint);
  };

  protected _getStringFromHTML(html: string) {
    const div = document.createElement('div');
    div.innerHTML = html;
    return div.textContent;
  }
}
