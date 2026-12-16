import {BlockNodeType} from '@ccc/blockcraft/framework/model'
import {createGenericBlockAdapterContribution} from '@ccc/blockcraft/adapters'

export const frameBlockAdapters = createGenericBlockAdapterContribution({
  flavour: 'frame',
  nodeType: BlockNodeType.block,
  htmlTag: 'section',
  markdownDirective: true,
})
