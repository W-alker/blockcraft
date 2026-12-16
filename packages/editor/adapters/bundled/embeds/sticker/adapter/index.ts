import type {InlineEmbedAdapterContribution} from '@ccc/blockcraft/adapters'
import {createInlineDirectiveAdapterContribution, createInlineObjectHtmlMatchers} from '@ccc/blockcraft/adapters'
import {type DeltaInsertEmbed} from '@ccc/blockcraft/framework/model'
import {INLINE_STICKER_EMBED_KEY, createInlineStickerDelta, createInlineStickerEmbedConverter, readInlineStickerDelta} from '@ccc/blockcraft/snapshot-viewer/specs'

const html = createInlineObjectHtmlMatchers({
  key: INLINE_STICKER_EMBED_KEY,
  kind: 'sticker',
  read: delta => ({...readInlineStickerDelta(delta), text: []}),
  displayText: () => '贴纸',
  fromPayload: (payload, attributes) => {
    const data = readInlineStickerDelta({
      insert: {[INLINE_STICKER_EMBED_KEY]: payload}, attributes,
    } as DeltaInsertEmbed)
    return createInlineStickerDelta(data.props, data, data)
  },
})

const directive = createInlineDirectiveAdapterContribution({
  key: INLINE_STICKER_EMBED_KEY,
  adapterName: 'inline-object',
  createDomConverter: createInlineStickerEmbedConverter,
  displayText: () => '贴纸',
})

export const stickerEmbedAdapters: InlineEmbedAdapterContribution = {
  ...directive,
  html: {deltaToAst: [html.deltaToAst], astToDelta: [html.astToDelta]},
}
