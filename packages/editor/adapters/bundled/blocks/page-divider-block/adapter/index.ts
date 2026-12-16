import {BlockNodeType} from '@ccc/blockcraft/framework/model'
import {createGenericBlockAdapterContribution} from '@ccc/blockcraft/adapters'

export const pageDividerBlockAdapters = createGenericBlockAdapterContribution({
  flavour: 'page-divider',
  nodeType: BlockNodeType.void,
  htmlTag: 'hr',
  markdownDirective: true,
  portableText: () => '分页符',
})
