import {
  BlockNodeType,
  IBaseMetadata,
  IBlockSchemaOptions,
  type IBlockSnapshot,
  NoEditableBlockNative,
  resolveBlockSurface,
} from '../../framework'
import {
  createRenderUnitBlockSnapshot,
  RENDER_UNIT_OBJECT_SIZING,
  resolveRenderUnitDimensions,
  type RenderUnitBlockProps,
} from '@ccc/blockcraft/snapshot-viewer/specs'
import {RenderUnitBlockComponent} from './render-unit.block'

export * from './agent'
export * from './borders'
export * from './typography'
export {
  normalizeRenderUnitBlockProps,
  RENDER_UNIT_OBJECT_SIZING,
  resolveRenderUnitDimensions,
  resolveRenderUnitWidth,
  type RenderUnitBlockProps,
} from '@ccc/blockcraft/snapshot-viewer/specs'

export interface RenderUnitBlockModel extends NoEditableBlockNative {
  flavour: 'render-unit'
  nodeType: BlockNodeType.block
  props: RenderUnitBlockProps
}

export const RenderUnitBlockSchema: IBlockSchemaOptions<RenderUnitBlockModel> = {
  flavour: 'render-unit',
  nodeType: BlockNodeType.block,
  component: RenderUnitBlockComponent,
  createSnapshot: (
    meta: IBaseMetadata = {},
    props: Partial<RenderUnitBlockProps> = {},
  ) =>
    createRenderUnitBlockSnapshot(meta, props) as IBlockSnapshot<RenderUnitBlockModel['props'], RenderUnitBlockModel['meta']>,
  metadata: {
    version: 1,
    label: '内容区域',
    description: '可配置提示语和允许添加的内容块',
    icon: 'bc_icon bc_erjidaohang_caogaoxiang',
    hideInInsertMenu: true,
    renderUnit: true,
    includeChildren: ['*'],
    excludeChildren: [
      'root',
      'table-row',
      'table-cell',
      'column',
      'caption',
      'shape-text',
      'mermaid-textarea',
    ],
    selectionScope: 'container',
    objectDrag: 'flow-handles',
    objectSizing: RENDER_UNIT_OBJECT_SIZING,
    virtualization: {
      estimateHeight: context => {
        const dimensions = resolveRenderUnitDimensions(context.props, context.rootContentWidth)
        if (dimensions) return dimensions.height
        const {padding} = resolveBlockSurface(context.props)
        const childrenHeight = context.childIds.reduce(
          (height, childId) => height + context.estimateChildHeight(childId),
          0,
        )
        return Math.max(
          context.fallbackHeight,
          padding.top + childrenHeight + padding.bottom,
        )
      },
    },
    instanceMeta: {
      childConstraints: true,
    },
  },
}

declare global {
  namespace BlockCraft {
    interface IBlockComponents {
      'render-unit': RenderUnitBlockComponent
    }

    interface IBlockCreateParameters {
      'render-unit': [IBaseMetadata?, Partial<RenderUnitBlockProps>?]
    }
  }
}


