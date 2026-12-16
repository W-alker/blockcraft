import {createInlineDirectiveAdapterContribution} from '@ccc/blockcraft/adapters'
import {INLINE_ICON_EMBED_KEY, inlineIconEmbedConverter} from '@ccc/blockcraft/snapshot-viewer/specs'

export const iconEmbedAdapters = createInlineDirectiveAdapterContribution({
  key: INLINE_ICON_EMBED_KEY,
  createDomConverter: () => inlineIconEmbedConverter,
})
