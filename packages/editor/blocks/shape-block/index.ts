import {
  BlockNodeType,
  EditableBlockNative,
  type DeltaInsert,
  type IBlockSchemaOptions,
  type IBlockSnapshot,
  NoEditableBlockNative,
} from '../../framework'
import {
  createShapeBlockSnapshot,
  createShapeTextBlockSnapshot,
} from '@ccc/blockcraft/snapshot-viewer/specs'
import {ShapeBlockComponent} from './shape.block'
import {ShapeTextBlockComponent} from './shape-text.block'
import {
  DEFAULT_SHAPE_PROPS,
  SHAPE_OBJECT_FORMAT_CAPABILITY,
  normalizeShapeProps,
  type ShapeBlockProps,
  type ShapeKind,
} from './shape.types'

export * from './shape-definitions'
export * from './agent'
export * from './shape-geometry'
export * from './shape-icon.component'
export * from './shape-resizer.component'
export * from './shape.types'
export {ShapeBlockComponent} from './shape.block'
export {ShapeTextBlockComponent} from './shape-text.block'

export interface ShapeTextBlockModel extends EditableBlockNative {
  flavour: 'shape-text'
}

export const ShapeTextBlockSchema:
  IBlockSchemaOptions<ShapeTextBlockModel> = {
    flavour: 'shape-text',
    nodeType: BlockNodeType.editable,
    component: ShapeTextBlockComponent,
    createSnapshot: (text?: string | DeltaInsert[]) =>
      createShapeTextBlockSnapshot(text) as IBlockSnapshot<ShapeTextBlockModel['props'], ShapeTextBlockModel['meta']>,
    metadata: {
      version: 1,
      label: '形状文字',
      description: '编辑形状内部的文字内容',
      isLeaf: true,
      hideInInsertMenu: true,
      pastePlainTextOnly: true,
    },
  }

export interface ShapeBlockModel extends NoEditableBlockNative {
  flavour: 'shape'
  nodeType: BlockNodeType.block
  props: ShapeBlockProps
}

export const ShapeBlockSchema: IBlockSchemaOptions<ShapeBlockModel> = {
  flavour: 'shape',
  nodeType: BlockNodeType.block,
  component: ShapeBlockComponent,
  createSnapshot: (
    shapeType: ShapeKind = DEFAULT_SHAPE_PROPS.shapeType,
    text?: string | DeltaInsert[],
  ) =>
    createShapeBlockSnapshot(shapeType, text) as IBlockSnapshot<ShapeBlockModel['props'], ShapeBlockModel['meta']>,
  metadata: {
    version: 2,
    label: '形状',
    description: '插入可编辑和自由放置的形状',
    icon: 'bc_icon bc_tuxing',
    includeChildren: ['shape-text'],
    selectionScope: 'container',
    objectDrag: 'body',
    placement: {modes: ['relative', 'absolute']},
    objectFormat: SHAPE_OBJECT_FORMAT_CAPABILITY,
    virtualization: {
      estimateHeight: ({props}) => normalizeShapeProps(props).height,
    },
  },
}

declare global {
  namespace BlockCraft {
    interface IBlockComponents {
      shape: ShapeBlockComponent
      'shape-text': ShapeTextBlockComponent
    }

    interface IBlockCreateParameters {
      shape: [ShapeKind?, (string | DeltaInsert[])?]
      'shape-text': [(string | DeltaInsert[])?]
    }
  }
}
