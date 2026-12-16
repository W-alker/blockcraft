import {BlockNodeType} from '@ccc/blockcraft/framework/model'
import {createGenericBlockAdapterContribution} from '@ccc/blockcraft/adapters'

export const calloutBlockAdapters = createGenericBlockAdapterContribution({
  flavour: 'callout',
  nodeType: BlockNodeType.block,
  htmlTag: 'aside',
  markdownDirective: true,
  defaultProps: {
    backColor: '#FFE6CD',
    color: '#333',
    borderColor: 'transparent',
    prefix: '📢',
  },
})
