import {BlockNodeType, type BlockSnapshot} from '@ccc/blockcraft/framework/model'
import {createGenericBlockAdapterContribution} from '@ccc/blockcraft/adapters'

export const weatherBlockAdapters = createGenericBlockAdapterContribution({
  flavour: 'weather',
  nodeType: BlockNodeType.void,
  htmlTag: 'figure',
  markdownDirective: true,
  portableText: (_: BlockSnapshot) => '天气',
})
