import {BlockNodeType, type BlockSnapshot} from '@ccc/blockcraft/framework/model'
import {createGenericBlockAdapterContribution} from '@ccc/blockcraft/adapters'

export const personCardBlockAdapters = createGenericBlockAdapterContribution({
  flavour: 'person-card',
  nodeType: BlockNodeType.void,
  htmlTag: 'figure',
  markdownDirective: true,
  portableText: (_: BlockSnapshot) => '人员卡片',
})
