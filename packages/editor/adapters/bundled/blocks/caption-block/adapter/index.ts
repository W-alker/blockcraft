import {BlockNodeType} from '@ccc/blockcraft/framework/model'
import {createGenericBlockAdapterContribution} from '@ccc/blockcraft/adapters'

export const captionBlockAdapters = createGenericBlockAdapterContribution({
  flavour: 'caption',
  nodeType: BlockNodeType.editable,
  htmlTag: 'figcaption',
})
