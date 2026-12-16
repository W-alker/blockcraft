// 有道云来源适配： editor runtime post-insertion attachment re-host.
import {DOC_FILE_SERVICE_TOKEN} from '../../../framework/angular/host-service-tokens';
import {
  inferMimeType,
  type YneDeferredAttachment,
} from '@ccc/blockcraft/adapters/yne';

export {
  inferMimeType,
  dataUriToFile,
  buildImageSnapshot,
  YNE_REHOST_META,
  buildAttachmentSnapshot,
  collectAndStripRehostMarkers,
  yneImageToSnapshot,
  yneAttachmentToSnapshot,
} from '@ccc/blockcraft/adapters/yne';

/**
 * Post-insertion async re-host: fetch the 有道云 URL, re-upload via the file
 * service, and swap the block's url. Best-effort — keeps the 有道云 URL on any
 * failure (CORS/auth). Guards against the block being removed during the await.
 */
export async function rehostYneAttachments(
  doc: BlockCraft.Doc,
  deferred: YneDeferredAttachment[],
): Promise<void> {
  if (!deferred.length) return;
  const fileService = doc.injector.get(DOC_FILE_SERVICE_TOKEN);

  await Promise.all(
    deferred.map(async d => {
      if (!doc.vm.get(d.snapshot.id)) return; // block removed before re-host
      try {
        const resp = await fetch(d.url);
        if (!resp.ok) return;
        const blob = await resp.blob();
        const type = inferMimeType(d.fileName);
        const file = new File([blob], d.fileName, {type});
        const info = await fileService.uploadAttachment(file);
        if (!info?.url || !/^https?:/i.test(info.url)) return;
        const ref = doc.vm.get(d.snapshot.id);
        if (!ref) return; // removed during upload
        (ref.instance as unknown as {setInitProps(p: Record<string, unknown>): void})
          .setInitProps({url: info.url, size: info.size, name: info.name});
      } catch (e) {
        doc.logger?.warn?.('yne attachment re-host failed', e);
      }
    }),
  );
}
