import {DocAttachmentInfo, NoEditableBlockNative, BlockNodeType, IBlockSchemaOptions, type IBlockSnapshot} from "../../framework";
import {createAttachmentBlockSnapshot} from '@ccc/blockcraft/framework/block-std/primitives';
import {AttachmentBlockComponent} from "./attachment.block";

export * from './agent'

export interface AttachmentBlockModel extends NoEditableBlockNative {
  flavour: 'attachment',
  nodeType: BlockNodeType.void,
  props: {
    name: string
    url: string
    type: string
    size: number
    icon: string
  }
}

export const AttachmentBlockSchema: IBlockSchemaOptions<AttachmentBlockModel> = {
  flavour: 'attachment',
  nodeType: BlockNodeType.void,
  component: AttachmentBlockComponent,
  createSnapshot: (params) =>
    createAttachmentBlockSnapshot(params) as IBlockSnapshot<AttachmentBlockModel['props'], AttachmentBlockModel['meta']>,
  metadata: {
    version: 1,
    label: '附件',
    description: '上传并展示可下载的文件',
    svgIcon: 'bc_wenjian-color',
    icon: 'bc_wenjian-color'
  }
}

declare global {
  namespace BlockCraft {
    interface IBlockComponents {
      attachment: AttachmentBlockComponent
    }

    interface IBlockCreateParameters {
      attachment: [DocAttachmentInfo]
    }
  }
}
