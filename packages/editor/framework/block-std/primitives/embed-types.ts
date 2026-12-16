import type {DeltaInsertEmbed} from '@ccc/blockcraft/framework/model'

export const INLINE_ELEMENT_TAG = 'c-element'
export const INLINE_TEXT_NODE_TAG = 'c-text'
export const STR_LINE_BREAK = '\n'

export type CreateEmbedView = (delta: DeltaInsertEmbed) => HTMLElement
export type EmbedViewToDelta = (ele: HTMLElement) => DeltaInsertEmbed
export type EmbedConverter = {
  toDelta: EmbedViewToDelta
  toView: CreateEmbedView
  onDestroy?: (element: HTMLElement, delta: DeltaInsertEmbed) => void
}

export const IFRAME_SANDBOX_FLAGS =
  'allow-scripts allow-same-origin allow-forms allow-popups allow-downloads allow-storage-access-by-user-activation'
