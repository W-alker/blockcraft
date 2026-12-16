import {BlockNodeType, type BlockSnapshot} from '@ccc/blockcraft/framework/model'
import {createGenericBlockAdapterContribution} from '@ccc/blockcraft/adapters'

export const dateCardBlockAdapters = createGenericBlockAdapterContribution({
  flavour: 'date-card',
  nodeType: BlockNodeType.void,
  htmlTag: 'figure',
  markdownDirective: true,
  portableText: (_: BlockSnapshot) => '日期卡片',
})
