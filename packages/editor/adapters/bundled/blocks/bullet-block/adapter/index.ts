import type {BlockAdapterContribution} from '@ccc/blockcraft/adapters'
import {
  listBlockAdapterMatcher,
  listBlockMarkdownAdapterMatcher,
} from '../../ordered-block/adapter'

export const bulletBlockAdapters: BlockAdapterContribution = {
  id: 'bullet',
  flavours: ['bullet'],
  html: [listBlockAdapterMatcher],
  markdown: [listBlockMarkdownAdapterMatcher],
}
