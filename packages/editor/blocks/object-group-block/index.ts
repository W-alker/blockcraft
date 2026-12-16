import {
  BLOCK_OBJECT_GROUP_FLAVOUR,
  BlockNodeType,
  type BlockObjectGroupProps,
  type IBlockSchemaOptions,
  type IBlockSnapshot,
  type NoEditableBlockNative,
} from '../../framework'
import {
  createObjectGroupBlockSnapshot,
  normalizeBlockObjectGroupProps,
} from '@ccc/blockcraft/framework/block-std/primitives'
import {ObjectGroupBlockComponent} from './object-group.block'


export {ObjectGroupBlockComponent} from './object-group.block'

export interface ObjectGroupBlockModel extends NoEditableBlockNative {
  flavour: typeof BLOCK_OBJECT_GROUP_FLAVOUR
  nodeType: BlockNodeType.block
  props: BlockObjectGroupProps
}

export const ObjectGroupBlockSchema:
IBlockSchemaOptions<ObjectGroupBlockModel> = {
  flavour: BLOCK_OBJECT_GROUP_FLAVOUR,
  nodeType: BlockNodeType.block,
  component: ObjectGroupBlockComponent,
  createSnapshot: (
    props: Partial<BlockObjectGroupProps> = {},
    children: IBlockSnapshot[] = [],
  ) =>
    createObjectGroupBlockSnapshot(props, children) as IBlockSnapshot<ObjectGroupBlockModel['props'], ObjectGroupBlockModel['meta']>,
  metadata: {
    version: 1,
    label: '组合',
    description: '固定像素的局部绝对定位组合',
    icon: 'bc_icon bc_combination',
    hideInInsertMenu: true,
    renderUnit: true,
    includeChildren: [
      'image',
      'sticker',
      'shape',
      'text-box',
      'word-art',
      'weather',
      'date-card',
      'person-card',
      'render-unit',
    ],
    allowEmptyChildren: true,
    selectionScope: 'container',
    objectDrag: 'handles',
    placement: {modes: ['relative', 'absolute']},
    virtualization: {
      estimateHeight: ({props}) => normalizeBlockObjectGroupProps(props).height,
    },
  },
}

declare global {
  namespace BlockCraft {
    interface IBlockComponents {
      'object-group': ObjectGroupBlockComponent
    }

    interface IBlockCreateParameters {
      'object-group': [
        Partial<BlockObjectGroupProps>?,
        IBlockSnapshot[]?,
      ]
    }
  }
}
