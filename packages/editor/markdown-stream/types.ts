import type {SnapshotViewerOptions} from "@ccc/blockcraft/snapshot-viewer";
import type {BlockSnapshot} from "@ccc/blockcraft/framework/model";
import type {
  AdapterRegistry,
  MarkdownAdapterProfile,
} from "@ccc/blockcraft/adapters";

export interface MarkdownStreamViewerOptions {
  container?: HTMLElement
  viewerOptions?: SnapshotViewerOptions
  adapterRegistry?: AdapterRegistry
  markdownProfile?: MarkdownAdapterProfile
  onError?: (error: unknown) => void
}

export interface MarkdownStreamViewer {
  append(chunk: string): void
  replace(markdown: string): void
  finish(): void
  destroy(): void
}

export interface MarkdownStreamParseInput {
  markdown: string
}

export interface MarkdownStreamParseResult {
  blocks: BlockSnapshot[]
}
