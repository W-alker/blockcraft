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

export type UpdateEmbedView = (
  element: HTMLElement,
  delta: DeltaInsertEmbed,
  prevDelta: DeltaInsertEmbed,
) => boolean

const embedViewUpdaters = new WeakMap<EmbedConverter, UpdateEmbedView>()

export function registerEmbedViewUpdater<T extends EmbedConverter>(
  converter: T,
  updater: UpdateEmbedView,
): T {
  embedViewUpdaters.set(converter, updater)
  return converter
}

export function tryUpdateEmbedView(
  converter: EmbedConverter | null | undefined,
  element: HTMLElement,
  delta: DeltaInsertEmbed,
  prevDelta: DeltaInsertEmbed,
): boolean {
  const updater = converter ? embedViewUpdaters.get(converter) : undefined
  return updater ? updater(element, delta, prevDelta) : false
}

export const IFRAME_SANDBOX_FLAGS =
  'allow-scripts allow-same-origin allow-forms allow-popups allow-downloads allow-storage-access-by-user-activation'
