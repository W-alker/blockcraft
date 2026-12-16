import {BlockNodeType} from '@ccc/blockcraft/framework/model'
import type {BlockAdapterContribution} from '@ccc/blockcraft/adapters'
import {createGenericMarkdownBlockMatcher} from '@ccc/blockcraft/adapters'
import {renderUnitBlockHtmlAdapterMatcher} from './html'

export const renderUnitBlockAdapters: BlockAdapterContribution = {
  id: 'render-unit',
  flavours: ['render-unit'],
  html: [renderUnitBlockHtmlAdapterMatcher],
  markdown: [createGenericMarkdownBlockMatcher({
    flavour: 'render-unit',
    nodeType: BlockNodeType.block,
    markdownDirective: true,
  })],
}

export {renderUnitBlockHtmlAdapterMatcher}
