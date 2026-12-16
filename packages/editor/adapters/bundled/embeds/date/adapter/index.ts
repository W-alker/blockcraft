import {createInlineDirectiveAdapterContribution} from '@ccc/blockcraft/adapters'
import {type DeltaInsertEmbed} from '@ccc/blockcraft/framework/model'
import {INLINE_DATE_EMBED_KEY, createInlineDateEmbedConverter, formatInlineDateValue, readInlineDateDelta} from '@ccc/blockcraft/snapshot-viewer/specs'

export const dateEmbedAdapters = createInlineDirectiveAdapterContribution({
  key: INLINE_DATE_EMBED_KEY,
  createDomConverter: createInlineDateEmbedConverter,
  displayText: (delta: DeltaInsertEmbed) => {
    const value = readInlineDateDelta(delta)
    return formatInlineDateValue(value.value, value.format)
  },
})
