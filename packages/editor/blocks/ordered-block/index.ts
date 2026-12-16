import {EditableBlockNative, IEditableBlockProps, type IBlockSnapshot} from "../../framework";
import {
  BlockNodeType,
  IBlockSchemaOptions,
  EditableBlockCreateSnapshotParams
} from "../../framework";
import {createOrderedBlockSnapshot} from '@ccc/blockcraft/framework/block-std/primitives';
import {OrderedBlockComponent} from "./ordered.block";

export * from './agent'
import type {OrderedMarkerStyleId} from "./utils";
export * from './utils'

export interface OrderedBlockModel extends EditableBlockNative {
  flavour: 'ordered',
  props: {
    order: number
    start?: number | null
    /** Continue the nearest preceding compatible list across non-ordered siblings. */
    continuePrevious?: boolean
    /** Word-like marker preset. Missing/null keeps the historical depth cycle. */
    ms?: OrderedMarkerStyleId | null
  } & IEditableBlockProps
}

const createOrderedSnapshot = (...args: EditableBlockCreateSnapshotParams) =>
  createOrderedBlockSnapshot(args[0], args[1]) as IBlockSnapshot<OrderedBlockModel['props'], OrderedBlockModel['meta']>

export const OrderedBlockSchema: IBlockSchemaOptions<OrderedBlockModel> = {
  flavour: 'ordered',
  nodeType: BlockNodeType.editable,
  component: OrderedBlockComponent,
  createSnapshot: createOrderedSnapshot,
  metadata: {
    version: 1,
    label: "有序列表",
    description: "创建按顺序编号的列表",
    icon: 'bc_icon bc_youxuliebiao-color',
    svgIcon: 'bc_youxuliebiao-color',
    placeholder: '列表项',
    virtualization: {
      speculativeMount: 'safe',
    },
  }
}


declare global {
  namespace BlockCraft {
    interface IBlockComponents {
      'ordered': OrderedBlockComponent
    }

    interface IBlockCreateParameters {
      'ordered': EditableBlockCreateSnapshotParams
    }
  }
}
