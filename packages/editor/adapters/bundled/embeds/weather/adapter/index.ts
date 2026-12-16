import {createInlineDirectiveAdapterContribution} from '@ccc/blockcraft/adapters'
import {INLINE_WEATHER_EMBED_KEY, createInlineWeatherEmbedConverter, formatInlineWeatherDelta} from '@ccc/blockcraft/snapshot-viewer/specs'

export const weatherEmbedAdapters = createInlineDirectiveAdapterContribution({
  key: INLINE_WEATHER_EMBED_KEY,
  createDomConverter: createInlineWeatherEmbedConverter,
  displayText: formatInlineWeatherDelta,
})
