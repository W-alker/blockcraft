import type {BlockAdapterContribution} from '@ccc/blockcraft/adapters'
import {createTransparentBlockAdapterContribution} from '@ccc/blockcraft/adapters'
import {rootBlockHtmlAdapterMatcher} from './html'

export const rootBlockAdapters: BlockAdapterContribution = {
  id: 'root',
  flavours: ['root'],
  html: [rootBlockHtmlAdapterMatcher],
  markdown: createTransparentBlockAdapterContribution(
    'root-markdown',
    ['root'],
  ).markdown,
}

export {rootBlockHtmlAdapterMatcher}
