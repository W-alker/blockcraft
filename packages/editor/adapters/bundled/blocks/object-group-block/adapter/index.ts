import {BlockNodeType} from '@ccc/blockcraft/framework/model'
import type {BlockAdapterContribution} from '@ccc/blockcraft/adapters'
import {
  createGenericMarkdownBlockMatcher,
  createGenericMarkdownSyntaxDescriptor,
} from '@ccc/blockcraft/adapters'
import {objectGroupBlockHtmlAdapterMatcher} from './html'

const markdownOptions = {
  flavour: 'object-group' as const,
  nodeType: BlockNodeType.block,
  markdownDirective: true,
}

export const objectGroupBlockAdapters: BlockAdapterContribution = {
  id: 'object-group',
  flavours: ['object-group'],
  html: [objectGroupBlockHtmlAdapterMatcher],
  markdown: [createGenericMarkdownBlockMatcher(markdownOptions)],
  markdownSyntax: [createGenericMarkdownSyntaxDescriptor(markdownOptions)!],
}

export {objectGroupBlockHtmlAdapterMatcher}
