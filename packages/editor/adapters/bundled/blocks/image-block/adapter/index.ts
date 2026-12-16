import type {BlockAdapterContribution} from '@ccc/blockcraft/adapters'
import {imageBlockHtmlAdapterMatcher} from './html'
import {imageBlockMarkdownAdapterMatcher} from './markdown'

export const imageBlockAdapters: BlockAdapterContribution = {
  id: 'image',
  flavours: ['image'],
  html: [imageBlockHtmlAdapterMatcher],
  markdown: [imageBlockMarkdownAdapterMatcher],
}

export {imageBlockHtmlAdapterMatcher, imageBlockMarkdownAdapterMatcher}
