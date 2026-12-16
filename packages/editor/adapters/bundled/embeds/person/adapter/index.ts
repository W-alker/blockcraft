import {createInlineDirectiveAdapterContribution} from '@ccc/blockcraft/adapters'
import {INLINE_PERSON_EMBED_KEY, createInlinePersonEmbedConverter, formatInlinePersonDelta} from '@ccc/blockcraft/snapshot-viewer/specs'

export const personEmbedAdapters = createInlineDirectiveAdapterContribution({
  key: INLINE_PERSON_EMBED_KEY,
  createDomConverter: createInlinePersonEmbedConverter,
  displayText: formatInlinePersonDelta,
})
