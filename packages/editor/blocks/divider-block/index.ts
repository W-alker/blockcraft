import {NoEditableBlockNative, BlockNodeType, IBlockSchemaOptions, type IBlockSnapshot} from "../../framework";
import {createDividerBlockSnapshot} from '@ccc/blockcraft/framework/block-std/primitives';
import {DividerBlockComponent} from "./divider.block";

export * from './agent'

import type {DividerBlockProps} from '@ccc/blockcraft/snapshot-viewer/specs'
export type {DividerBlockProps, DividerLength, DividerThickness} from '@ccc/blockcraft/snapshot-viewer/specs'

export interface DividerBlockModel extends NoEditableBlockNative {
  flavour: 'divider',
  nodeType: BlockNodeType.void,
  props: DividerBlockProps
}

export const DividerBlockSchema: IBlockSchemaOptions<DividerBlockModel> = {
  flavour: 'divider',
  nodeType: BlockNodeType.void,
  component: DividerBlockComponent,
  createSnapshot: () =>
    createDividerBlockSnapshot() as IBlockSnapshot<DividerBlockModel['props'], DividerBlockModel['meta']>,
  metadata: {
    version: 1,
    label: "分割线",
    description: "分隔上下内容区域",
    svgIcon: "bc_fengexian-color",
    icon: "bc_icon bc_fengexian-color"
  }
}

declare global {
  namespace BlockCraft {
    interface IBlockComponents {
      divider: DividerBlockComponent
    }

    interface IBlockCreateParameters {
      divider: []
    }
  }
}
