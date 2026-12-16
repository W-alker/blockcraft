import type {ParagraphDecoration} from './decoration'
import {EditableBlockNative, BlockNodeType, type IBlockSnapshot} from "../../framework";
import {
  IBlockSchemaOptions,
  EditableBlockCreateSnapshotParams
} from "../../framework/block-std/schema/block-schema";
import {createParagraphBlockSnapshot} from '@ccc/blockcraft/framework/block-std/primitives';
import {ParagraphBlockComponent} from "./paragraph.block";

export * from './agent'
export * from './decoration'

export interface ParagraphBlockModel extends EditableBlockNative {
  flavour: 'paragraph',
  nodeType: BlockNodeType.editable
  props: EditableBlockNative['props'] & {decoration?: ParagraphDecoration | null}
}

export const ParagraphBlockSchema: IBlockSchemaOptions<ParagraphBlockModel> = {
  flavour: 'paragraph',
  nodeType: BlockNodeType.editable,
  component: ParagraphBlockComponent,
  createSnapshot: (...args) =>
    createParagraphBlockSnapshot(args[0], args[1]) as IBlockSnapshot<ParagraphBlockModel['props'], ParagraphBlockModel['meta']>,
  metadata: {
    version: 1,
    label: "基础段落",
    description: "输入普通正文内容",
    icon: "bc_icon bc_wenben",
    placeholder: {
      default: '输入"/"呼出菜单',
      heading: { 1: '一级标题', 2: '二级标题', 3: '三级标题' },
    },
    virtualization: {
      speculativeMount: 'safe',
    },
  }
}

declare global {
  namespace BlockCraft {
    interface IBlockComponents {
      paragraph: ParagraphBlockComponent
    }

    interface IBlockCreateParameters {
      paragraph: EditableBlockCreateSnapshotParams
    }
  }
}
