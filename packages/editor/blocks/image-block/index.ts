import {
  BlockNodeType,
  BlockObjectSizeProps,
  DeltaInsert,
  IBlockSchemaOptions,
  type IBlockSnapshot,
  NoEditableBlockNative,
} from "../../framework";
import {
  createImageBlockSnapshot,
  type ImageBlockCreateInput,
} from '@ccc/blockcraft/framework/block-std/primitives';
import type { ImageCropInsets } from '@ccc/blockcraft/snapshot-viewer/specs';
import {ImageBlockComponent} from "./image.block";

export * from './agent'
export type {ImageBlockCreateInput} from '@ccc/blockcraft/framework/block-std/primitives'

export interface ImageBlockModel extends NoEditableBlockNative {
  flavour: 'image',
  props: BlockObjectSizeProps & {
    src: string;
    rotation?: number;
    /** 四边拉伸后的填充意图；缺省保留原图 contain 显示。 */
    fit?: 'fill';
    /** 非破坏性归一化裁剪边距（0..1）；缺省或全 0 表示未裁剪。 */
    crop?: ImageCropInsets | null;
    align?: 'center' | 'right'
  }
}

export const ImageBlockSchema: IBlockSchemaOptions<ImageBlockModel> = {
  flavour: "image",
  nodeType: BlockNodeType.block,
  component: ImageBlockComponent,
  createSnapshot: (source, w, h, title) =>
    createImageBlockSnapshot(source, w, h, title) as IBlockSnapshot<ImageBlockModel['props'], ImageBlockModel['meta']>,
  metadata: {
    version: 1,
    label: "图片",
    description: "上传或通过链接插入图片",
    includeChildren: ['caption'],
    icon: 'bc_icon bc_tupian-color',
    svgIcon: 'bc_tupian-color',
    objectSizing: {
      defaultWr: 100,
      defaultAr: 4 / 3,
    },
    objectDrag: 'body',
    flowMediaInteraction: true,
    placement: {modes: ['relative', 'absolute']}
  }
}

declare global {
  namespace BlockCraft {
    interface IBlockComponents {
      image: ImageBlockComponent
    }

    interface IBlockCreateParameters {
      image: [string | ImageBlockCreateInput, number?, number?, (string | DeltaInsert[])?]
    }
  }
}
