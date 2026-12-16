import {ClipboardDataType, DOC_FILE_SERVICE_TOKEN, DocAdapterService, IAdapter, IBlockSnapshot} from "../../framework";
import {
  HtmlAdapter,
  MarkdownAdapter,
} from "@ccc/blockcraft/adapters";
import {BUNDLED_ADAPTER_REGISTRY} from '../bundled-adapter-registry'
import {AdapterRegistry} from '@ccc/blockcraft/adapters'
import {inject, Injectable, InjectionToken} from "@angular/core";
import {BUNDLED_CLIPBOARD_SOURCE_ADAPTERS} from '../clipboard-source-adapters';
import {exceedsLiteralMarkdownBudget, exceedsSimpleHtmlBudget} from './incoming-source-preflight';

/**
 * Registry used by the editor-level HTML/Markdown service.
 *
 * Hosts that register custom Schemas or Inline Embeds override this token with
 * `createBundledAdapterRegistry({additionalBlocks, additionalInlineEmbeds})`.
 */
export const EDITOR_ADAPTER_REGISTRY_TOKEN =
  new InjectionToken<AdapterRegistry>('EDITOR_ADAPTER_REGISTRY_TOKEN', {
    providedIn: 'root',
    factory: () => BUNDLED_ADAPTER_REGISTRY,
  })

@Injectable()
export class AdapterService extends DocAdapterService {
  override readonly clipboardSourceAdapters = BUNDLED_CLIPBOARD_SOURCE_ADAPTERS

  fileService = inject(DOC_FILE_SERVICE_TOKEN)
  registry = inject(EDITOR_ADAPTER_REGISTRY_TOKEN)
  htmlAdapter = new HtmlAdapter(
    this.fileService,
    new Map(),
    this.registry,
  )
  markdownAdapter = new MarkdownAdapter(
    this.fileService,
    new Map(),
    this.registry,
  )

  supportedAdapters: IAdapter[] = [
    {
      type: ClipboardDataType.HTML,
      exceedsIncomingContentLimit: (html, limit) => this.registry === BUNDLED_ADAPTER_REGISTRY
        && this.clipboardSourceAdapters === BUNDLED_CLIPBOARD_SOURCE_ADAPTERS
        && exceedsSimpleHtmlBudget(html, limit),
      toSnapshot: (html: string) => this.htmlAdapter.toBlockSnapshot(html) as Promise<IBlockSnapshot>,
      fromSnapshot: (snapshot: IBlockSnapshot) => this.htmlAdapter.toHtml(snapshot)
    },
    {
      type: ClipboardDataType.MARKDOWN,
      exceedsIncomingContentLimit: (markdown, limit) => this.registry === BUNDLED_ADAPTER_REGISTRY
        && this.clipboardSourceAdapters === BUNDLED_CLIPBOARD_SOURCE_ADAPTERS
        && exceedsLiteralMarkdownBudget(markdown, limit),
      toSnapshot: (markdown: string) => this.markdownAdapter.toBlockSnapshot(markdown) as Promise<IBlockSnapshot>,
      fromSnapshot: (snapshot: IBlockSnapshot) => this.markdownAdapter.toMarkdown(snapshot)
    }
  ]
}
